"""Synthetic OAuth and HTTP tests; never contact DingTalk or use production data."""
import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from dingtalk import Config, DingTalk, DingTalkError, PREFIX, STATE_COOKIE
from http_server import Server
from identity import Identity


class OAuthTests(unittest.TestCase):
    def setUp(self):
        self.config = Config('corp-test', 'client-test', 'synthetic-secret',
                             'http://127.0.0.1:8793' + PREFIX + '/callback')

    def test_scopes_browser_binding_expiration_and_single_use(self):
        now = [1000]
        service = DingTalk(self.config, lambda: now[0])
        url, cookie = service.begin(True)
        q = parse_qs(urlsplit(url).query)
        self.assertEqual(q['scope'], ['openid corpid'])
        self.assertEqual(q['corpId'], ['corp-test'])
        self.assertNotIn('org_type', q)  # Optional filter; do not send an undocumented value.
        self.assertNotIn('synthetic-secret', url)
        with self.assertRaises(DingTalkError):
            service.consume(q['state'][0], 'other-browser')
        self.assertTrue(service.consume(q['state'][0], cookie))
        with self.assertRaises(DingTalkError):
            service.consume(q['state'][0], cookie)
        url, cookie = service.begin()
        now[0] += 301
        with self.assertRaises(DingTalkError):
            service.consume(parse_qs(urlsplit(url).query)['state'][0], cookie)

    def test_provider_exchange_and_profile(self):
        service = DingTalk(self.config)
        with patch.object(service, 'request_json', side_effect=[
                {'corpId': 'corp-test', 'accessToken': 'synthetic-user-token'},
                {'unionId': 'person-1', 'nick': '测试人员'}]) as network:
            self.assertEqual(service.profile('synthetic-code'), ('person-1', '测试人员'))
            payload = network.call_args_list[0].args[1]
            self.assertEqual(payload['grantType'], 'authorization_code')
            self.assertEqual(payload['clientSecret'], 'synthetic-secret')
            self.assertEqual(network.call_args_list[1].kwargs['token'], 'synthetic-user-token')

    def test_wrong_or_missing_corp_never_fetches_profile(self):
        service = DingTalk(self.config)
        for corp in [None, 'foreign-corp']:
            with self.subTest(corp=corp), patch.object(service, 'request_json', return_value={
                    'corpId': corp, 'accessToken': 'synthetic-user-token'}) as network:
                with self.assertRaises(DingTalkError) as caught:
                    service.profile('code')
                self.assertEqual(caught.exception.code, 'organization')
                self.assertEqual(network.call_count, 1)

    def test_malformed_tokens_and_identity_are_rejected(self):
        service = DingTalk(self.config)
        for token in ['', None, 123]:
            with patch.object(service, 'request_json', return_value={'corpId': 'corp-test', 'accessToken': token}):
                with self.assertRaises(DingTalkError):
                    service.profile('code')
        with patch.object(service, 'request_json', side_effect=[
                {'corpId': 'corp-test', 'accessToken': 'synthetic-token'}, {'nick': '同名人员'}]):
            with self.assertRaises(DingTalkError):
                service.profile('code')

    def test_network_errors_are_redacted_and_redirects_forbidden(self):
        with patch('dingtalk.build_opener') as opener:
            opener.return_value.open.side_effect = OSError('sensitive-provider-response')
            with self.assertRaises(DingTalkError) as caught:
                DingTalk.request_json('https://api.dingtalk.com/test')
            self.assertNotIn('sensitive', str(caught.exception))
            self.assertIsNone(opener.call_args.args[0].redirect_request(None, None, 302, '', {}, 'https://other.test'))

    def test_config_private_file_environment_override_and_validation(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {}, clear=True):
            data = Path(tmp)
            self.assertIsNone(Config.load(data, 8793))
            values = {f'DINGTALK_{k}': v for k, v in [('CORP_ID', 'corp-test'),
                ('CLIENT_ID', 'client-test'), ('CLIENT_SECRET', 'synthetic-secret')]}
            (data / 'dingtalk.local.json').write_text(json.dumps(values))
            loaded = Config.load(data, 8793)
            self.assertEqual(loaded.redirect_uri, self.config.redirect_uri)
            self.assertNotIn('synthetic-secret', repr(loaded))
            with patch.dict(os.environ, {'DINGTALK_CLIENT_ID': 'override'}):
                self.assertEqual(Config.load(data, 8793).client_id, 'override')
            for redirect in ['https://other.test/callback', 'http://127.0.0.1:8794' + PREFIX + '/callback',
                             self.config.redirect_uri + '?bad=1']:
                with patch.dict(os.environ, {'DINGTALK_REDIRECT_URI': redirect}):
                    with self.assertRaises(ValueError):
                        Config.load(data, 8793)


class DingTalkHttpTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-dingtalk-')
        self.addCleanup(self.tmp.cleanup)
        self.env = patch.dict(os.environ, {}, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        data = Path(self.tmp.name)
        self.identity = Identity(data / 'identity.sqlite3')
        settings = SimpleNamespace(port=0, data=data, provision_account=lambda login, name, old: old or 'v2-' + login)
        self.server = Server(settings, self.identity, None)
        self.port = self.server.server_port
        self.config = Config('corp-test', 'client-test', 'synthetic-secret',
                             f'http://127.0.0.1:{self.port}' + PREFIX + '/callback')
        self.server.dingtalk = DingTalk(self.config)
        directory_mock = patch.object(self.server.dingtalk.directory, 'personal', return_value={
            'subject': 'union-test', 'userid': 'uid-test', 'name': '测试人员', 'avatar': '',
            'title': '', 'departments': [], 'department_ids': []})
        directory_mock.start()
        self.addCleanup(directory_mock.stop)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close)

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.assertTrue(self.server.dingtalk.directory.refresh.wait_idle(2))

    def req(self, path, cookie='', method='GET', headers=None, body=None):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=3)
        connection.request(method, path, body=body, headers={'Cookie': cookie, **(headers or {})})
        response = connection.getresponse()
        result = response.status, response.read(), response.getheaders()
        connection.close()
        return result

    def begin(self):
        status, _, headers = self.req(PREFIX + '/login?remember=1')
        self.assertEqual(status, 303)
        h = dict(headers)
        self.assertIn('SameSite=Lax', h['Set-Cookie'])
        self.assertIn('HttpOnly', h['Set-Cookie'])
        self.assertEqual(h['Referrer-Policy'], 'no-referrer')
        state = parse_qs(urlsplit(h['Location']).query)['state'][0]
        return state, h['Set-Cookie'].split(';')[0]

    def callback(self, state, cookie):
        with patch.object(self.server.dingtalk, 'profile', return_value=('union-test', '测试人员')):
            return self.req(PREFIX + '/callback?' + urlencode({'state': state, 'authCode': 'synthetic-code'}), cookie)

    def login(self):
        state, cookie = self.begin()
        status, _, headers = self.callback(state, cookie)
        self.assertEqual(status, 303)
        self.assertEqual(dict(headers)['Location'], '/')
        cookies = [v.split(';')[0] for k, v in headers if k == 'Set-Cookie' and v.startswith('bg_platform_session=')]
        self.assertEqual(len(cookies), 1)
        return cookies[0], headers

    def test_directory_job_http_authorization_and_poll(self):
        path = '/platform/accounts/directory/sync-jobs'
        headers = {'Origin': f'http://127.0.0.1:{self.port}', 'Content-Type': 'application/json'}
        self.assertEqual(self.req(path+'/current')[0], 401)
        cookie, _ = self.login()
        self.assertEqual(self.req(path+'/current', cookie)[0], 403)
        self.assertEqual(self.req(path, cookie, 'POST', headers, '{}')[0], 403)
        with self.identity.db() as db:
            db.execute("UPDATE account SET role='admin'")
        self.assertEqual(self.req(path, cookie, 'POST')[0], 403)
        self.assertIsNone(json.loads(self.req(path+'/current', cookie)[1]))
        with patch.object(self.server.dingtalk.directory, 'fetch', return_value={'members': [], 'departments': []}):
            status, data, _ = self.req(path, cookie, 'POST', headers, '{}')
            self.assertEqual(status, 202)
            key = json.loads(data)['id']
            for _ in range(100):
                job = json.loads(self.req(path+'/'+key, cookie)[1])
                if job['state'] != 'running':
                    break
                time.sleep(.01)
            self.assertEqual(job['state'], 'complete')
            self.assertEqual(job['summary']['members'], 0)

    def test_new_normal_account_uses_platform_session_and_repeated_login_reuses_it(self):
        cookie, headers = self.login()
        self.assertTrue(any('Max-Age=604800' in v for k, v in headers if k == 'Set-Cookie'))
        status, body, _ = self.req('/platform/session', cookie)
        self.assertEqual(status, 200)
        account = json.loads(body)
        self.assertEqual(account['role'], 'user')
        self.assertEqual(account['tags'], ['企划'])
        self.assertFalse(account['must_change_password'])
        self.assertEqual(self.req('/platform/accounts', cookie)[0], 403)
        again, _ = self.login()
        self.assertEqual(json.loads(self.req('/platform/session', again)[1])['id'], account['id'])
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM account').fetchone()[0], 1)
        self.server.dingtalk.directory.personal.assert_called_once_with('union-test', resolve=False)

    def test_returning_user_only_waits_for_two_oauth_calls(self):
        self.login()
        service = self.server.dingtalk
        state, cookie = self.begin()
        with patch.object(service, 'request_json', side_effect=[
                {'corpId': self.config.corp_id, 'accessToken': 'test-user'},
                {'unionId': 'union-test', 'nick': '外部昵称'}]) as network, patch('dingtalk_directory.migrate_logins') as scan:
            _, _, headers = self.req(PREFIX + '/callback?' + urlencode({'state': state, 'authCode': 'test'}), cookie)
            self.assertEqual(dict(headers)['Location'], '/')
            self.assertEqual(network.call_count, 2)
            scan.assert_not_called()
            self.assertRegex(dict(headers)['Server-Timing'], r'^oauth;dur=[\d.]+, verify;dur=[\d.]+, session;dur=[\d.]+$')
        with self.identity.db() as db:
            self.assertEqual(tuple(db.execute('SELECT name,profile_error FROM account').fetchone()), ('测试人员', ''))

    def test_failed_verification_never_provisions(self):
        directory = self.server.dingtalk.directory
        directory.personal.side_effect = DingTalkError('provider')
        self.assertEqual(dict(self.callback(*self.begin())[2])['Location'], '/?dingtalk_error=provider')
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM account').fetchone()[0], 0)

    def test_department_resolution_does_not_hold_up_enrollment_or_duplicate_requests(self):
        directory = self.server.dingtalk.directory
        directory.personal.return_value['department_ids'] = ['17']
        started, release = threading.Event(), threading.Event()

        def delayed(person, **options):
            started.set()
            release.wait(5)
            return person | {'departments': [{'id': '17', 'name': '技术部', 'parent_id': '0'}]}

        with patch.object(directory, 'resolve_departments', side_effect=delayed) as resolve:
            try:
                cookie, _ = self.login()
                self.assertTrue(started.wait(1))
                self.assertEqual(self.req('/platform/session', cookie)[0], 200)
                self.login()
                self.assertEqual(resolve.call_count, 1)
                self.assertEqual(directory.personal.call_count, 1)
            finally:
                release.set()
                self.assertTrue(directory.refresh.wait_idle(2))
        self.assertEqual(json.loads(self.req('/platform/session', cookie)[1])['profile']['departments'][0]['name'], '技术部')

    def expire_profile(self):
        with self.identity.db() as db:
            db.execute("UPDATE account SET profile=json_set(profile,'$.synced',1)")

    def ban_subject(self):
        from personnel import upsert_member
        with self.identity.db() as db:
            mid = upsert_member(db, self.config.corp_id, self.config.client_id,
                                self.server.dingtalk.directory.personal.return_value, 1)
            db.execute('UPDATE personnel_member SET banned=1 WHERE id=?', (mid,))

    def test_banned_before_enrollment_skips_unavailable_provider(self):
        self.ban_subject()
        lookup = self.server.dingtalk.directory.personal
        lookup.side_effect = DingTalkError('provider')
        self.assertEqual(dict(self.callback(*self.begin())[2])['Location'], '/?dingtalk_error=account')
        lookup.assert_not_called()
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM account').fetchone()[0], 0)

    def test_ban_during_enrollment_is_rechecked_before_commit(self):
        def lookup(*args, **kwargs):
            self.ban_subject()
            return directory.personal.return_value

        directory = self.server.dingtalk.directory
        directory.personal.side_effect = lookup
        self.assertEqual(dict(self.callback(*self.begin())[2])['Location'], '/?dingtalk_error=account')
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM session').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM account').fetchone()[0], 0)

    def test_concurrent_first_callbacks_create_one_account_and_keep_first_profile(self):
        service = self.server.dingtalk
        both_started, first_done = threading.Barrier(2), threading.Event()
        def lookup(*args, **kwargs):
            if both_started.wait(3) == 0:
                self.assertTrue(first_done.wait(3))
                return service.directory.personal.return_value | {'name': '延迟返回'}
            return service.directory.personal.return_value
        def callback(pair):
            state, cookie = pair
            result = self.req(PREFIX + '/callback?' + urlencode({'state': state, 'authCode': state}), cookie)
            first_done.set()
            return result
        service.directory.personal.side_effect = lookup
        with patch.object(service, 'profile', return_value=('union-test', '测试人员')), ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(callback, [self.begin(), self.begin()]))
        self.assertEqual([dict(r[2])['Location'] for r in responses], ['/', '/'])
        with self.identity.db() as db:
            self.assertEqual([r['name'] for r in db.execute('SELECT name FROM account')], ['测试人员'])
            self.assertEqual(db.execute('SELECT COUNT(*) FROM external_identity').fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT COUNT(*),COUNT(DISTINCT account) FROM session').fetchone()[:], (2, 1))

    def test_legacy_login_migrates_once_on_repeat_callback(self):
        cookie, _ = self.login()
        old = 'dt_' + 'a' * 32
        with self.identity.db() as db:
            db.execute('UPDATE account SET login=?', (old,))
        self.login()
        self.login()
        account = json.loads(self.req('/platform/session', cookie)[1])
        self.assertNotEqual(account['login'], old)
        with self.identity.db() as db:
            self.assertEqual([tuple(row) for row in db.execute('SELECT previous,current FROM dingtalk_login_rename')],
                             [(old, account['login'])])

    def test_refresh_drops_result_after_ban_or_missing_flag_change(self):
        directory = self.server.dingtalk.directory
        self.login()
        self.expire_profile()
        def update(*args, **kwargs):
            if ban:
                self.ban_subject()
            else:
                with self.identity.db() as db:
                    db.execute('UPDATE account SET directory_missing=1')
            return directory.personal.return_value | {'name': '延迟返回'}
        directory.personal.side_effect = update
        for ban in (False, True):
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            with self.identity.db() as db:
                row = db.execute('SELECT name,directory_missing,profile_error FROM account').fetchone()
                self.assertEqual(tuple(row), ('测试人员', 1, ''))

    def test_configuration_change_skips_queued_lookup_and_blocks_late_write(self):
        service = self.server.dingtalk
        directory = service.directory
        self.login()
        self.expire_profile()
        with self.identity.db() as db:
            row = db.execute('SELECT * FROM account').fetchone()
        service.config = Config('other-corp', 'other-app', 'test', self.config.redirect_uri)
        directory.refresh.schedule(self.identity, self.config.corp_id, self.config.client_id, 'union-test', row, None)
        self.assertTrue(directory.refresh.wait_idle(2))
        self.assertEqual(directory.personal.call_count, 1)
        service.config = self.config
        def switch_config(person, **kwargs):
            service.config = None
            return person | {'name': '延迟返回'}
        with patch.object(directory, 'resolve_departments', side_effect=switch_config):
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
        with self.identity.db() as db:
            self.assertEqual(tuple(db.execute('SELECT name,profile_error FROM account').fetchone()), ('测试人员', ''))

    def test_unexpected_refresh_failure_redacts_details_and_releases_slot(self):
        directory = self.server.dingtalk.directory
        cookie, _ = self.login()
        self.expire_profile()
        directory.personal.side_effect = RuntimeError('private-provider-payload')
        with self.assertLogs(level='WARNING') as captured:
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
        self.assertNotIn('private-provider-payload', repr(captured.output))
        directory.personal.side_effect = None
        directory.personal.return_value['name'] = '重试成功'
        self.login()
        self.assertTrue(directory.refresh.wait_idle(2))
        self.assertEqual(json.loads(self.req('/platform/session', cookie)[1])['name'], '重试成功')

    def test_missing_identity_rechecks_fresh_profile_and_clears_only_on_success(self):
        directory = self.server.dingtalk.directory
        cookie, _ = self.login()
        with self.identity.db() as db:
            db.execute('UPDATE account SET directory_missing=1')
        for failed in (True, False):
            directory.personal.side_effect = DingTalkError('provider') if failed else None
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            account = json.loads(self.req('/platform/session', cookie)[1])
            self.assertEqual(account['directory_missing'], failed)
            self.assertEqual(bool(account['profile_error']), failed)
        self.assertEqual(directory.personal.call_count, 3)

    def test_partial_enrollment_keeps_readable_nodes_and_later_updates_profile(self):
        directory = self.server.dingtalk.directory
        directory.personal.return_value['department_ids'] = ['12', '13']
        with patch.object(directory, 'token', return_value='test'), patch.object(directory, 'call', side_effect=[
                {'name': '设计', 'parent_id': 0}, DingTalkError('provider'),
                {'name': '设计', 'parent_id': 99}, DingTalkError('provider'), DingTalkError('provider')]):
            cookie, _ = self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            account = json.loads(self.req('/platform/session', cookie)[1])
            self.assertFalse(account['profile_error'])
            self.assertEqual([d['path'] for d in account['profile']['departments']], ['设计'])
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            self.assertEqual(directory.personal.call_count, 1)
            self.expire_profile()
            directory.personal.return_value.update(name='新姓名', title='新职位')
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            updated = json.loads(self.req('/platform/session', cookie)[1])
            self.assertEqual(updated['profile']['departments'], account['profile']['departments'])
            self.assertEqual(updated['name'], '新姓名')
            self.assertEqual(updated['profile']['title'], '新职位')
            self.assertFalse(updated['profile_error'])

    def test_six_hour_threshold_does_not_cache_account_authority(self):
        directory = self.server.dingtalk.directory
        self.login()
        with self.identity.db() as db:
            synced = json.loads(db.execute('SELECT profile FROM account').fetchone()[0])['synced']
        with patch('dingtalk_refresh.time') as clock:
            clock.time.return_value = synced + 21599
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            self.assertEqual(directory.personal.call_count, 1)
            clock.time.return_value += 1
            self.login()
            self.assertTrue(directory.refresh.wait_idle(2))
            self.assertEqual(directory.personal.call_count, 2)
        for flag in ('departed_at', 'deleted_at'):
            with self.identity.db() as db:
                db.execute(f'UPDATE account SET {flag}=1')
            self.assertEqual(dict(self.callback(*self.begin())[2])['Location'], '/?dingtalk_error=account')
            with self.identity.db() as db:
                db.execute(f'UPDATE account SET {flag}=NULL')

    def test_stale_refresh_fails_safely_and_recovers(self):
        directory = self.server.dingtalk.directory
        self.login()
        self.expire_profile()
        directory.personal.side_effect = DingTalkError('provider')
        cookie, _ = self.login()
        self.assertTrue(directory.refresh.wait_idle(2))
        account = json.loads(self.req('/platform/session', cookie)[1])
        self.assertTrue(account['profile_error'])
        self.assertEqual(account['name'], '测试人员')
        directory.personal.side_effect = None
        directory.personal.return_value['name'] = '已更新'
        self.login()
        self.assertTrue(directory.refresh.wait_idle(2))
        account = json.loads(self.req('/platform/session', cookie)[1])
        self.assertEqual(account['name'], '已更新')
        self.assertFalse(account['profile_error'])

    def test_background_refresh_cannot_overwrite_newer_data_or_frozen_account(self):
        directory = self.server.dingtalk.directory
        self.login()
        for change in ("profile=json_set(profile,'$.synced',2),name='新资料'", "active=0", "departed_at=1",
                       "deleted_at=1", "revision=revision+1"):
            with self.subTest(change=change):
                self.expire_profile()
                def update(*args, **kwargs):
                    with self.identity.db() as db:
                        db.execute("UPDATE account SET " + change)
                    return directory.personal.return_value | {'name': '延迟返回'}
                directory.personal.side_effect = update
                self.login()
                self.assertTrue(directory.refresh.wait_idle(2))
                with self.identity.db() as db:
                    self.assertEqual(db.execute('SELECT name FROM account').fetchone()[0], '新资料')
                    db.execute('UPDATE account SET active=1,departed_at=NULL,deleted_at=NULL')

    def test_disable_blocks_oauth_but_old_password_flag_does_not(self):
        cookie, _ = self.login()
        account = json.loads(self.req('/platform/session', cookie)[1])
        with self.identity.db() as db:
            db.execute('UPDATE account SET active=0 WHERE id=?', (account['id'],))
        self.assertEqual(self.req('/platform/session', cookie)[0], 401)
        for values in [(0, 0), (0, 1)]:
            with self.identity.db() as db:
                db.execute('UPDATE account SET active=?, must_change_password=?', values)
            state, browser = self.begin()
            response = self.callback(state, browser)
            self.assertEqual(dict(response[2])['Location'], '/?dingtalk_error=account')
        with self.identity.db() as db:
            db.execute('UPDATE account SET active=1,must_change_password=1')
        cookie, _ = self.login()
        self.assertFalse(json.loads(self.req('/platform/session', cookie)[1])['must_change_password'])

    def test_browser_state_mismatch_replay_and_duplicate_queries_do_not_create_accounts(self):
        state, browser = self.begin()
        self.assertEqual(dict(self.callback(state, STATE_COOKIE + '=wrong')[2])['Location'], '/?dingtalk_error=state')
        self.assertEqual(dict(self.callback(state, browser)[2])['Location'], '/')
        self.assertEqual(dict(self.callback(state, browser)[2])['Location'], '/?dingtalk_error=state')
        self.assertEqual(dict(self.req(PREFIX + '/callback?state=a&state=b', browser)[2])['Location'], '/?dingtalk_error=state')

    def test_cancelled_authorization_consumes_state(self):
        state, browser = self.begin()
        path = PREFIX + '/callback?' + urlencode({'state': state, 'error': 'access_denied'})
        self.assertEqual(dict(self.req(path, browser)[2])['Location'], '/?dingtalk_error=cancelled')
        self.assertEqual(dict(self.callback(state, browser)[2])['Location'], '/?dingtalk_error=state')
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM account').fetchone()[0], 0)

    def test_disabled_status_methods_origins_and_callback_host(self):
        status, body, _ = self.req(PREFIX + '/status')
        self.assertEqual(status, 200)
        self.assertNotIn('synthetic-secret', body.decode())
        self.assertEqual(self.req(PREFIX + '/login', method='HEAD')[0], 405)
        self.assertEqual(self.req(PREFIX + '/login', headers={'Sec-Fetch-Site': 'cross-site'})[0], 403)
        self.assertEqual(self.req(PREFIX + '/login', headers={'Host': f'localhost:{self.port}'})[0], 403)
        self.server.dingtalk = DingTalk(None)
        self.assertFalse(json.loads(self.req(PREFIX + '/status')[1])['enabled'])
        self.assertEqual(self.req(PREFIX + '/login')[0], 503)

    def test_same_name_does_not_take_over_existing_user_and_grants_stay_live(self):
        salt = '00' * 16
        self.identity.bootstrap('existing', '测试人员', salt,
                                self.identity.password_hash('synthetic-password', salt), 'existing-admin')
        cookie, _ = self.login()
        account = json.loads(self.req('/platform/session', cookie)[1])
        self.assertNotEqual(account['login'], 'existing')
        with self.identity.db() as db:
            db.execute('UPDATE account SET tags=? WHERE id=?', (json.dumps(['UI']), account['id']))
        session = json.loads(self.req('/platform/session', cookie)[1])
        self.assertNotIn('bg', session['modules'])

    def test_directory_http_admin_and_origin_guards(self):
        cookie, _ = self.login()
        path = '/platform/accounts/directory'
        self.assertEqual(self.req(path)[0], 401)
        self.assertEqual(self.req(path, cookie)[0], 403)
        with self.identity.db() as db:
            db.execute("UPDATE account SET role='admin'")
        self.assertEqual(self.req(path, cookie)[0], 200)
        self.assertEqual(self.req(path + '/sync', cookie, method='POST')[0], 403)
        self.assertEqual(self.req(path + '/sync', cookie)[0], 405)

    def test_login_refreshes_personal_profile_without_granting_provider_admin(self):
        person = {'subject':'union-test', 'userid':'uid', 'name':'资料姓名', 'avatar':'', 'title':'工程师',
                  'departments':[{'id':'20','parent_id':'10','name':'测试组'}], 'department_ids':['20'], 'admin':True}
        state, browser = self.begin()
        with patch.object(self.server.dingtalk.directory,'personal',return_value=person):
            response = self.callback(state,browser)
        cookie = next(v.split(';')[0] for k,v in response[2] if k=='Set-Cookie' and v.startswith('bg_platform_session='))
        account = json.loads(self.req('/platform/session',cookie)[1])
        self.assertEqual(account['name'],'资料姓名')
        self.assertEqual(account['profile']['title'],'工程师')
        self.assertEqual(account['role'],'user')


if __name__ == '__main__':
    unittest.main()
