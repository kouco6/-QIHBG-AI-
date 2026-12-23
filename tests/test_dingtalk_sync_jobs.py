"""Isolated directory jobs with deterministic pauses, no network calls."""
import copy
import threading
import time
import unittest

if __package__:
    from . import test_dingtalk_directory as fixtures, test_dingtalk_fetch as network
else:
    import test_dingtalk_directory as fixtures
    import test_dingtalk_fetch as network
from dingtalk_directory import read, sync
from personnel import Conflict


class JobTests(unittest.TestCase):
    def setUp(self):
        self.case = case = fixtures.DirectoryTests()
        case.setUp()
        self.addCleanup(case.doCleanups)
        self.identity, self.service, self.cookie = case.identity, case.service, case.cookie
        self.directory = self.service.directory
        self.jobs = self.directory.jobs
        self.directory.fetch = lambda progress=None: copy.deepcopy(case.snapshot)

    def start(self, **data):
        return self.jobs.start(self.identity, self.cookie, data)

    def get(self, key='current'):
        return self.jobs.get(self.identity, self.cookie, key)

    def wait(self, state, key='current'):
        end = time.monotonic() + 3
        while (job := self.get(key))['state'] == 'running' and time.monotonic() < end:
            time.sleep(0.01)
        self.assertEqual(job['state'], state, job)
        self.assertGreaterEqual(job['finishedAt'], job['startedAt'])
        return job

    def hold(self):
        ready, resume = threading.Event(), threading.Event()
        def fetch(progress):
            progress('members', departments=2, members=1)
            ready.set()
            if not resume.wait(3):
                raise RuntimeError('test timeout')
            return copy.deepcopy(self.case.snapshot)
        self.directory.fetch = fetch
        self.addCleanup(resume.set)
        job = self.start()
        self.assertTrue(ready.wait(2))
        return job['id'], resume

    def test_join_poll_idempotency_and_shared_lock(self):
        self.assertIsNone(self.get())
        key, resume = self.hold()
        self.assertEqual(self.start()['id'], key)
        self.assertEqual(self.get()['phase'], 'members')
        self.assertEqual(self.get(key)['members'], 1)
        with self.assertRaises(ValueError):
            sync(self.identity, self.service, self.cookie)
        with self.assertRaises(PermissionError):
            self.jobs.get(self.identity, self.case.login(), key)
        resume.set()
        done = self.wait('complete', key)
        self.assertEqual(self.start(request_id=key), done)
        self.assertEqual(done['summary']['members'], 1)
        for private in ['uid1', 'union1', '林若晨', self.cookie, 'secret']:
            self.assertNotIn(private, str(done))
        with self.assertRaises(LookupError):
            self.get('absent')
        with self.assertRaises(ValueError):
            self.start(request_id='../bad')

    def test_join_lost_response_recovers_by_original_request_id(self):
        key, resume = self.hold()
        joined = 'b' * 32
        self.assertEqual(self.start(request_id=joined)['id'], key)
        self.assertEqual(self.get(joined)['id'], key)
        resume.set()
        done = self.wait('complete', key)
        self.assertEqual(self.get(joined), done)
        self.assertEqual(self.start(request_id=joined), done)

    def test_promised_page_empty_preserves_directory_accounts_and_summary(self):
        provider = network.Provider(1, 150)
        self.service = network.setup_service(provider)
        self.jobs = self.service.directory.jobs
        token = self.case.login('s149')
        self.start()
        self.wait('complete')
        saved = read(self.identity, self.service, self.cookie)
        account = self.identity.current(token)
        original = provider.result
        def truncated(path, body):
            if path.endswith('user/list') and body['cursor']:
                return {'list': [], 'has_more': False}
            return original(path, body)
        provider.result = truncated
        self.start()
        self.wait('failed')
        after = read(self.identity, self.service, self.cookie)
        for field in ('members', 'synced', 'summary', 'departments'):
            self.assertEqual(saved[field], after[field])
        self.assertTrue(after['error'])
        self.assertEqual(self.identity.current(token), account)

    def test_newer_profile_and_new_enrollment_survive_late_batch(self):
        token = self.case.login(profile=self.case.person)
        key, resume = self.hold()
        self.case.login(profile=self.case.person | {'title': '刚更新的职位'})
        def stored_profile():
            with self.identity.db() as db:
                account = self.identity.dingtalk_account(db, 'corp', 'client', 'union1')
                return account['profile'], account['revision']
        newer = stored_profile()
        second = self.case.login('new-union')
        resume.set()
        self.wait('complete', key)
        self.assertEqual(stored_profile(), newer)
        self.assertEqual(self.identity.current(token)['profile']['title'], '刚更新的职位')
        self.assertFalse(self.identity.current(second)['directory_missing'])

    def test_session_revocation_before_commit(self):
        key, resume = self.hold()
        self.identity.logout(self.cookie)
        with self.assertRaises(PermissionError):
            self.get(key)
        self.cookie = self.identity.issue_session(self.case.admin)
        resume.set()
        self.assertIn('权限', self.wait('failed', key)['message'])
        self.assertIsNone(read(self.identity, self.service, self.cookie)['synced'])

    def test_review_rechecks_identity_sets_and_preserves_previous_snapshot(self):
        self.start()
        self.wait('complete')
        self.case.snapshot['members'] = []
        with self.assertRaises(Conflict):
            sync(self.identity, self.service, self.cookie, protect_scope=True)
        self.start()
        review = self.wait('review')
        self.assertEqual(read(self.identity, self.service, self.cookie)['summary']['members'], 1)
        self.case.snapshot['departments'][0]['id'] = '11'
        self.start(confirm=review['id'])
        changed = self.wait('review')
        self.assertIn('再次变化', changed['message'])
        with self.assertRaises(Conflict):
            self.start(confirm=review['id'])
        self.start(confirm=changed['id'])
        self.assertEqual(self.wait('complete')['summary']['missing_members'], 1)
        self.assertTrue(read(self.identity, self.service, self.cookie)['members'][0]['directory_missing'])

    def test_root_replacement_and_provider_failure_preserve_data(self):
        self.start()
        self.wait('complete')
        self.case.snapshot['departments'][0]['id'] = '23'
        self.start()
        self.wait('review')
        def fail(progress):
            raise RuntimeError('secret-token')
        self.directory.fetch = fail
        self.start()
        self.assertNotIn('secret-token', str(self.wait('failed')))
        self.assertEqual(read(self.identity, self.service, self.cookie)['departments'][0]['id'], '10')
        self.assertFalse(self.directory.lock.locked())
