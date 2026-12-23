"""Synthetic, offline directory traversal and request budgets."""
import sys
import threading
import time
import unittest
from collections import Counter
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from dingtalk import Config, DingTalk, DingTalkError


class Provider:
    def __init__(self, departments=10, members=100, delay=0):
        self.departments, self.members, self.delay = departments, members, delay
        self.calls = Counter()
        self.lock = threading.Lock()
        self.active = self.peak = 0
        self.scopes = {'authed_dept': [1]}

    def person(self, index):
        return {'userid': f'u{index}', 'unionid': f's{index}', 'name': f'成员{index}',
                'title': '', 'avatar': '', 'dept_id_list': [index % self.departments + 1]}

    def request(self, url, payload=None, token=None):
        path = url.split('?')[0].split('.com/')[1]
        with self.lock:
            self.calls[path] += 1
            self.active += 1
            self.peak = max(self.peak, self.active)
        try:
            if self.delay:
                time.sleep(self.delay)
            if path.endswith('accessToken'):
                return {'accessToken': 'synthetic', 'expireIn': 7200}
            return {'errcode': 0, 'result': self.result(path, payload)}
        finally:
            with self.lock:
                self.active -= 1

    def result(self, path, body):
        if path == 'auth/scopes':
            return {'auth_org_scopes': self.scopes}
        if path.endswith('user/get'):
            return self.person(int(body['userid'][1:]))
        dept = body['dept_id']
        if path.endswith('department/get'):
            return {'dept_id': dept, 'name': f'部门{dept}', 'parent_id': 0 if dept == 1 else 1}
        if path.endswith('department/listsub'):
            return [{'dept_id': d, 'name': f'部门{d}', 'parent_id': 1}
                    for d in range(2, self.departments + 1)] if dept == 1 else []
        if path.endswith('user/list'):
            start, size = body['cursor'], body['size']
            indices = range(dept - 1, self.members, self.departments)
            return {'list': [self.person(i) for i in indices[start:start + size]],
                    'has_more': start + size < len(indices), 'next_cursor': start + size}
        raise AssertionError(path)


def setup_service(provider):
    service = DingTalk(Config('corp', 'client', 'synthetic', 'unused'))
    service.request_json = provider.request
    return service


class FetchTests(unittest.TestCase):
    def test_request_budget_and_parallelism(self):
        for departments, members in [(10, 100), (30, 500), (50, 1000)]:
            provider = Provider(departments, members, delay=.001)
            service = setup_service(provider)
            steps = []
            snapshot = service.directory.fetch(lambda phase, **counts: steps.append((phase, counts)))
            self.assertEqual(len(snapshot['members']), members)
            self.assertEqual(len(snapshot['departments']), departments)
            self.assertEqual(sum(provider.calls.values()), 3 + 2 * departments)
            self.assertEqual(provider.calls['topapi/v2/user/get'], 0)
            self.assertIn(provider.peak, range(2, 5))
            self.assertEqual(steps[-1][1]['members'], members)
            self.assertEqual(snapshot['members'][-1]['departments'][0]['path'], f'部门1 / 部门{departments}')

    def test_explicit_users_missing_fields_and_extra_pages(self):
        provider = Provider(1, 201)
        provider.scopes['authed_user'] = ['u0', 'u201', 'u201']
        original = provider.result
        def result(path, body):
            data = original(path, body)
            if path.endswith('user/list') and not body['cursor']:
                del data['list'][0]['title']
                del data['list'][1]['name']
            return data
        provider.result = result
        people = setup_service(provider).directory.fetch()['members']
        self.assertEqual(len(people), 202)
        self.assertEqual(provider.calls['topapi/v2/user/get'], 3)
        self.assertEqual(provider.calls['topapi/v2/user/list'], 3)

    def test_identity_collisions_and_incomplete_pages_abort(self):
        for fault in ('duplicate_subject', 'inconsistent_user', 'wrong_detail', 'missing_flag',
                      'repeated_cursor', 'malformed_child', 'wrong_parent', 'unsupported_scope'):
            with self.subTest(fault=fault):
                provider = Provider(2, 8)
                original = provider.result
                def result(path, body):
                    data = original(path, body)
                    if fault == 'unsupported_scope' and path == 'auth/scopes':
                        return {'auth_org_scopes': {'authed_role': ['unreadable']}}
                    if path.endswith('department/listsub') and data:
                        if fault == 'malformed_child':
                            return [None]
                        if fault == 'wrong_parent':
                            data[0]['parent_id'] = 55
                    if path.endswith('user/get') and fault == 'wrong_detail':
                        data['unionid'] = 'unrelated'
                    if path.endswith('user/list'):
                        if fault == 'missing_flag':
                            data.pop('has_more')
                        if fault == 'duplicate_subject':
                            data['list'][1]['unionid'] = data['list'][0]['unionid']
                        if fault == 'inconsistent_user':
                            data['list'][1]['userid'] = data['list'][0]['userid']
                        if fault == 'wrong_detail':
                            data['list'][0].pop('avatar')
                        if fault == 'repeated_cursor':
                            return {'has_more': True, 'list': [provider.person(0)], 'next_cursor': 1}
                    return data
                provider.result = result
                with self.assertRaises(DingTalkError):
                    setup_service(provider).directory.fetch()

    def test_temporary_failures_retry_only_twice_and_authorization_never_retries(self):
        for code, expected in [(88, 3), (-1, 3), (50004, 1)]:
            service = setup_service(Provider())
            with patch.object(service, 'request_json', side_effect=[{'accessToken': 'synthetic'}] +
                              [{'errcode': code}] * expected) as network, patch('dingtalk_fetch.time') as clock:
                clock.monotonic.side_effect = range(20)
                with self.assertRaises(DingTalkError):
                    service.directory.fetch()
                self.assertEqual(network.call_count, 1 + expected)
