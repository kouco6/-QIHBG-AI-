"""Temporary identities and synthetic directory only; no outbound requests."""
import json
from pathlib import Path
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
import unittest
from unittest.mock import patch
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from account_initials import initials
from identity import Identity
from dingtalk import Config, DingTalk, DingTalkError
from dingtalk_directory import Directory, avatar_url, member, migrate_logins, read, sync


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-org-')
        self.addCleanup(self.tmp.cleanup)
        self.identity = Identity(Path(self.tmp.name) / 'identity.sqlite3')
        self.provision = lambda login, name, old: old or 'opaque-' + login
        self.identity.bootstrap('admin', '管理员', '00'*16, 'not-a-password', 'opaque-admin')
        with self.identity.db() as db:
            db.execute('UPDATE account SET must_change_password=0')
            self.admin = db.execute('SELECT id FROM account').fetchone()[0]
        self.cookie = self.identity.issue_session(self.admin)
        self.service = DingTalk(Config('corp', 'client', 'secret', 'http://127.0.0.1:8793/api/auth/dingtalk/callback'))
        self.person = member({'userid':'uid1', 'unionid':'union1', 'name':'林若晨', 'avatar':'https://example.invalid/photo.png', 'title':'产品经理', 'dept_id_list':[12]})
        self.person['departments'] = [{'id':'12','parent_id':'10','name':'产品组'}]
        self.snapshot = {'departments':[{'id':'10','parent_id':'99','name':'业务部'}, *self.person['departments']], 'members':[self.person]}

    def login(self, subject='union1', name='林若晨', profile=None):
        return self.identity.dingtalk_login('corp','client',subject,name,'企划',self.provision,profile=profile or (self.person | {'subject':subject,'name':name,'userid':subject}))

    def test_initials_surnames_names_and_suffix_exclusion(self):
        for name, expected in [('戚耀中','qyz'),('叶茗茵（设计部）','ymy'),('曾小明','zxm'),('单于明','cym'),('John Smith','js'),('欧阳修','oyx')]:
            self.assertEqual(initials(name), expected)
        self.assertTrue(initials('123','unique').startswith('user'))
        self.assertEqual(avatar_url('javascript:alert(1)'), '')
        self.assertEqual(avatar_url('http://example.invalid/a'), '')
        self.assertEqual(avatar_url('https://user:pass@example.invalid/a'), '')

    def test_concurrent_same_name_accounts_are_distinct_and_never_admin(self):
        with ThreadPoolExecutor(3) as pool:
            tokens = list(pool.map(lambda n:self.login('union'+str(n)),range(3)))
        people = [self.identity.current(t) for t in tokens]
        self.assertEqual({p['login'] for p in people},{'lrc','lrc2','lrc3'})
        self.assertEqual(len({p['id'] for p in people}),3)
        self.assertTrue(all(p['role']=='user' and p['tags']==['企划'] for p in people))

    def test_application_token_concurrent_refresh_expiry_and_config_isolation(self):
        directory = self.service.directory
        replies = [{'accessToken': str(i), 'expireIn': 7200} for i in range(3)]
        with patch.object(self.service, 'request_json', side_effect=replies) as network, \
                patch('dingtalk_directory.time.monotonic', return_value=10) as now:
            with ThreadPoolExecutor(8) as pool:
                self.assertEqual(list(pool.map(lambda _: directory.token(), range(20))), ['0'] * 20)
            self.assertEqual(network.call_count, 1)
            now.return_value = 6909
            self.assertEqual(directory.token(), '0')
            now.return_value = 6910
            self.assertEqual(directory.token(), '1')
            self.service.config = Config('other', 'client', 'rotated', self.service.config.redirect_uri)
            self.assertEqual(directory.token(), '2')

    def test_rejected_token_retried_once_only_and_reused_by_following_requests(self):
        directory = self.service.directory
        old, new = [{'accessToken': token, 'expireIn': 7200} for token in ('old', 'new')]
        success = {'errcode': 0, 'result': {'verified': True}}
        with patch.object(self.service, 'request_json', side_effect=[
                old, {'errcode': 40014}, new, success, success, {'errcode': 50004}]) as network:
            token = directory.token()
            for _ in range(2):
                self.assertTrue(directory.call(token, 'auth/scopes')['verified'])
            self.assertIn('access_token=new', network.call_args.args[0])
            with self.assertRaises(DingTalkError):
                directory.call(token, 'auth/scopes')
            self.assertEqual(network.call_count, 6)
        with patch.object(self.service, 'request_json', side_effect=[
                {'errcode': 42001}, old, {'errcode': 42001}]) as network:
            with self.assertRaises(DingTalkError):
                directory.call(token, 'auth/scopes')
            self.assertEqual(network.call_count, 3)
        with patch.object(self.service, 'request_json', return_value=new) as network:
            self.assertEqual(directory.token(), 'new')
            self.assertEqual(network.call_count, 1)

    def test_personal_checks_both_identifiers_and_preserves_unsupplied_fields(self):
        directory = self.service.directory
        raw = {'userid': 'uid1', 'unionid': 'union1', 'name': '更新', 'title': ''}
        with patch.object(directory, 'token', return_value='test'), patch.object(directory, 'call',
                side_effect=[{'userid': 'uid1'}, raw]) as network:
            person = directory.personal('union1', resolve=False, previous=self.person)
            self.assertEqual(network.call_count, 2)
            self.assertEqual(person['title'], '')
            self.assertEqual(person['avatar'], self.person['avatar'])
            self.assertEqual(person['department_ids'], ['12'])
            known = {d['id']: d for d in self.snapshot['departments']}
            resolved = directory.resolve_departments(person, known=known | {'99': {'id':'99','name':'总部','parent_id':'0'}})
            self.assertEqual(resolved['departments'][0]['path'], '总部 / 业务部 / 产品组')
        for key in ('userid', 'unionid'):
            with patch.object(directory, 'token', return_value='test'), patch.object(directory, 'call',
                    side_effect=[{'userid': 'uid1'}, raw | {key: 'wrong'}]), self.assertRaises(DingTalkError):
                directory.personal('union1', resolve=False)

    def test_partial_scope_keeps_readable_departments_and_normalizes_ids_and_roots(self):
        person = member({'userid': 'uid1', 'unionid': 'union1', 'name': '成员',
                         'dept_id_list': [0, 12, '0', '12', 13, 13]})
        self.assertEqual(person['department_ids'], ['12', '13'])
        directory = self.service.directory
        with patch.object(directory, 'call', side_effect=[{'name': '业务部', 'parent_id': None},
                                                          DingTalkError('provider')]):
            resolved = directory.resolve_departments(person, token='test')
        self.assertEqual(resolved['departments'], [
            {'id': '12', 'name': '业务部', 'parent_id': '', 'path': '业务部', 'incomplete': False}])
        with patch.object(directory, 'token', return_value='test'), patch.object(directory, 'call', side_effect=[
                {'auth_org_type': 1, 'auth_org_scopes': {}}, {'name': '根部门', 'parent_id': None},
                [], {'list': [], 'has_more': False}]):
            self.assertEqual(directory.fetch()['departments'][0]['parent_id'], '')

    def test_token_failure_stops_department_traversal(self):
        directory = self.service.directory
        person = self.person | {'department_ids': ['12', '13', '14']}
        with patch.object(directory, 'token', side_effect=DingTalkError('provider')) as token:
            with self.assertRaises(DingTalkError):
                directory.resolve_departments(person)
            token.assert_called_once_with()
        with patch.object(self.service, 'request_json', side_effect=[
                {'errcode': 40014}, DingTalkError('provider')]) as network:
            with self.assertRaises(DingTalkError):
                directory.resolve_departments(person, token='test')
            self.assertEqual(network.call_count, 2)

    def test_background_keeps_unreadable_path_only_for_current_memberships(self):
        directory = self.service.directory
        old = self.person['departments'][0] | {'path': '业务部 / 产品组', 'incomplete': False}
        left = {'id': '88', 'name': '原部门', 'path': '原部门'}
        token = self.login(profile=self.person | {'department_ids': ['12', '88'], 'departments': [old, left]})
        with self.identity.db() as db:
            db.execute("UPDATE account SET profile=json_set(profile,'$.synced',1) WHERE role='user'")
        with patch.object(directory, 'personal', return_value=self.person | {'name': '新姓名'}), \
                patch.object(directory, 'token', return_value='test'), \
                patch.object(directory, 'call', side_effect=DingTalkError('provider')):
            self.identity.dingtalk_login('corp', 'client', 'union1', '成员', '企划', self.provision, directory=directory)
            self.assertTrue(directory.refresh.wait_idle(2))
        updated = self.identity.current(token)
        self.assertEqual(updated['profile']['departments'], [old])
        self.assertEqual(updated['name'], '新姓名')
        self.assertFalse(updated['profile_error'])

    def test_sync_partial_scope_does_not_force_refresh_on_every_login(self):
        directory = self.service.directory
        token = self.login(profile=self.person)
        snapshot = self.snapshot | {'members': [self.person | {'department_ids': ['12', '13']}]}
        with patch.object(directory, 'fetch', return_value=snapshot):
            sync(self.identity, self.service, self.cookie)
        with patch.object(directory, 'personal', side_effect=DingTalkError('provider')) as lookup:
            self.identity.dingtalk_login('corp', 'client', 'union1', '成员', '企划', self.provision, directory=directory)
            self.assertTrue(directory.refresh.wait_idle(2))
            lookup.assert_not_called()
        self.assertFalse(self.identity.current(token)['profile_error'])

    def test_sync_maps_identity_keeps_grants_and_unopened_members(self):
        token = self.login()
        before = self.identity.current(token)
        other = member({'userid':'uid2','unionid':'union2','name':'林若晨','dept_id_list':[12]})
        with patch.object(self.service.directory,'fetch',return_value=self.snapshot | {'members':[self.person,other]}):
            result = sync(self.identity,self.service,self.cookie)
        after = self.identity.current(token)
        self.assertEqual((before['id'],before['experience'],before['role'],before['tags']), (after['id'],after['experience'],after['role'],after['tags']))
        self.assertEqual(after['profile']['title'],'产品经理')
        self.assertEqual([p['account_id'] for p in result['members']], [before['id'],None])
        self.assertNotIn('subject',json.dumps(result))
        self.assertNotIn('secret',json.dumps(result))
        self.assertNotIn('corp',after['profile'])
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM account').fetchone()[0],2)
        with self.assertRaises(ValueError):
            self.identity.update_account(self.cookie,before['id'],{'name':'伪造姓名'},self.provision)

    def test_failure_and_scope_shrink_preserve_accounts_and_last_good_data(self):
        token = self.login(profile=self.person)
        with patch.object(self.service.directory,'fetch',return_value=self.snapshot):
            sync(self.identity,self.service,self.cookie)
        with patch.object(self.service.directory,'fetch',side_effect=DingTalkError('provider')):
            with self.assertRaises(DingTalkError): sync(self.identity,self.service,self.cookie)
        result = read(self.identity,self.service,self.cookie)
        self.assertEqual(len(result['members']),1)
        self.assertTrue(result['error'])
        with patch.object(self.service.directory,'fetch',return_value={'departments':[],'members':[]}):
            sync(self.identity,self.service,self.cookie)
        self.assertTrue(self.identity.current(token)['active'])
        self.assertEqual(self.identity.current(token)['profile']['title'],'产品经理')

    def test_missing_optional_fields_and_identity_loss_during_bulk_fetch(self):
        token = self.login(profile=self.person)
        directory = self.service.directory
        raw = {'name': '新姓名', 'userid': 'uid1', 'unionid': 'union1', 'dept_id_list': [12], 'avatar': ''}
        def provider(token, endpoint, body=None):
            if endpoint == 'auth/scopes':
                return {'auth_org_scopes': {'authed_user': ['uid1']}}
            self.assertEqual(endpoint, 'topapi/v2/user/get')
            return raw
        with patch.object(directory, 'token', return_value='test'), patch.object(directory, 'call', side_effect=provider):
            result = sync(self.identity, self.service, self.cookie)
            self.assertNotIn('_absent', result['members'][0])
            self.assertEqual(result['members'][0]['title'], '产品经理')
            self.assertEqual(self.identity.current(token)['profile']['avatar'], '')
            raw.pop('unionid')
            with self.assertRaises(DingTalkError):
                sync(self.identity, self.service, self.cookie)
        self.assertFalse(self.identity.current(token)['directory_missing'])
        self.assertEqual(read(self.identity, self.service, self.cookie)['members'], result['members'])

    def test_random_rename_is_idempotent_preserves_sessions_passwords_ownership(self):
        token = self.login(); before = self.identity.current(token)
        with self.identity.db() as db:
            db.execute('UPDATE account SET login=? WHERE id=?',('dt_'+'a'*32,before['id']))
            immutable = tuple(db.execute('SELECT id,salt,password,experience,role,tags,active FROM account WHERE id=?',(before['id'],)).fetchone())
            changes = migrate_logins(db)
            self.assertEqual(changes[0]['current'],'lrc')
            self.assertEqual(migrate_logins(db),[])
            self.assertEqual(tuple(db.execute('SELECT id,salt,password,experience,role,tags,active FROM account WHERE id=?',(before['id'],)).fetchone()),immutable)
        self.assertEqual(self.identity.current(token)['id'],before['id'])

    def test_only_live_platform_admin_can_read_or_sync(self):
        ordinary = self.login()
        with patch.object(self.service.directory,'fetch') as fetch:
            for token in ['',ordinary]:
                with self.assertRaises(PermissionError): read(self.identity,self.service,token)
                with self.assertRaises(PermissionError): sync(self.identity,self.service,token)
            fetch.assert_not_called()
        def revoke():
            with self.identity.db() as db: db.execute("UPDATE account SET role='user' WHERE id=?",(self.admin,))
            return self.snapshot
        with patch.object(self.service.directory,'fetch',side_effect=revoke):
            with self.assertRaises(PermissionError): sync(self.identity,self.service,self.cookie)
        with self.identity.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM dingtalk_directory').fetchone()[0],0)

    def test_account_list_reads_legacy_snapshot_once_per_app_and_preserves_frozen_profiles(self):
        from contextlib import contextmanager
        tokens = [self.login(subject='unique' + str(i)) for i in range(5)]
        ids = [self.identity.current(token)['id'] for token in tokens]
        with self.identity.db() as db:
            db.execute("UPDATE external_identity SET client='other' WHERE account=?", (ids[-1],))
            db.execute('UPDATE account SET departed_at=1 WHERE id=?', (ids[0],))
            for app in ('client', 'other'):
                tree = [{'id':'12', 'parent_id':'0', 'name':app}]
                db.execute("INSERT INTO dingtalk_directory VALUES('corp',?,?,1,'')",
                           (app, json.dumps({'departments':tree,'members':[]})))
        original = self.identity.db
        queries = []
        @contextmanager
        def traced():
            with original() as db:
                db.set_trace_callback(queries.append)
                yield db
        with patch.object(self.identity, 'db', traced):
            rows = self.identity.list_accounts(self.cookie)
        self.assertEqual(sum('SELECT snapshot FROM' in q for q in queries), 2)
        self.assertEqual(sum('FROM external_identity' in q for q in queries), 1)
        self.assertEqual([r['profile']['departments'][0]['path'] for r in rows[1:]],
                         ['产品组', 'client', 'client', 'client', 'other'])
        self.assertNotIn('corp', rows[-1]['profile'])
        with self.identity.db() as db:
            db.execute("UPDATE account SET role='user' WHERE id=?", (self.admin,))
        with self.assertRaises(PermissionError):
            self.identity.list_accounts(self.cookie)

    def test_provider_pagination_multi_roots_dedup_and_cycles(self):
        calls=[]
        def provider(token, endpoint, body=None):
            calls.append((endpoint,body))
            if endpoint=='auth/scopes': return {'auth_org_scopes':{'authed_dept':[10,30],'authed_user':[]}}
            if endpoint=='topapi/v2/user/get': return {'userid':'uid1','unionid':'union1','name':'林若晨','dept_id_list':[12],'avatar':'https://example.invalid/detail.png','title':'详情职位'}
            dept=body['dept_id']
            if endpoint.endswith('department/get'): return {'name':'部门'+str(dept),'parent_id':10 if dept==12 else 99}
            if endpoint.endswith('department/listsub'): return [{'dept_id':12}] if dept==10 else []
            if endpoint.endswith('user/list'):
                raw={'userid':'uid1','unionid':'union1','name':'林若晨','dept_id_list':[dept]}
                return {'list':[raw], 'has_more':dept==10 and body['cursor']==0,'next_cursor':100}
            raise AssertionError(endpoint)
        with patch.object(self.service.directory,'token',return_value='synthetic'), patch.object(self.service.directory,'call',side_effect=provider):
            result=self.service.directory.fetch()
        self.assertEqual(len(result['departments']),3)
        self.assertEqual(len(result['members']),1)
        self.assertEqual(set(result['members'][0]['department_ids']),{'10','12','30'})
        self.assertEqual(result['members'][0]['title'],'详情职位')
        self.assertTrue(result['members'][0]['avatar'])
        self.assertEqual(sum(1 for e,b in calls if e.endswith('user/list')),4)
        def malformed(token,endpoint,body=None):
            if endpoint.endswith('department/get'): return {'name':'循环部门','parent_id':body['dept_id']}
            return provider(token,endpoint,body)
        with patch.object(self.service.directory,'token',return_value='synthetic'), patch.object(self.service.directory,'call',side_effect=malformed):
            with self.assertRaises(DingTalkError): self.service.directory.fetch()


if __name__ == '__main__': unittest.main()
