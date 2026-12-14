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
