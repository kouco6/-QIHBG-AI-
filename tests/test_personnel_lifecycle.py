"""Lifecycle safety with synthetic identities and temporary stores only."""
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from identity import Identity
from dingtalk import Config,DingTalk,DingTalkError
from dingtalk_directory import member,sync,read
import personnel as p

class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='personnel-lifecycle-test-');self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.identity=Identity(self.root/'identity.sqlite3')
        self.provision=lambda login,name,old:old or 'opaque-'+login
        self.identity.bootstrap('admin','隔离管理员','00'*16,'synthetic-unused-hash','opaque-admin')
        with self.identity.db() as db:
            db.execute('UPDATE account SET must_change_password=0');self.admin=db.execute('SELECT id FROM account').fetchone()[0]
        self.cookie=self.identity.issue_session(self.admin)
        self.service=DingTalk(Config('corp','client','synthetic','http://127.0.0.1:8793/api/auth/dingtalk/callback'))
        self.person=member({'userid':'uid1','unionid':'union1','name':'林若晨','title':'产品经理','dept_id_list':[12]})
        self.departments=[{'id':'10','parent_id':'1','name':'业务部'},{'id':'12','parent_id':'10','name':'产品组'}]
        self.person['departments']=[self.departments[1]]
        self.service.directory.personal=lambda subject:self.person|{'subject':subject}
        self.token=self.scan();self.account=self.identity.current(self.token)['id']
        self.snapshot={'departments':self.departments,'members':[self.person]}
        self.service.directory.fetch=lambda:self.snapshot
        sync(self.identity,self.service,self.cookie)
    def scan(self,subject='union1',profile=True):
        return self.identity.dingtalk_login('corp','client',subject,'林若晨','企划',self.provision,profile=self.person|{'subject':subject} if profile else None)
    def public(self,aid=None):
        with self.identity.db() as db:return p.lookup(self.identity,db,aid or self.account)
    def prepare(self,action,ids=None,rid=None):
        people=[self.public(a) for a in (ids or [self.account])]
        return p.prepare(self.identity,self.service,self.cookie,{'request_id':rid or str(uuid4()),'action':action,'targets':[{'id':a['id'],'revision':a['revision']} for a in people]})
    def runop(self,action,ids=None,**kw):
        op=self.prepare(action,ids)
        return p.execute(self.identity,self.cookie,{'request_id':op['request_id'],'reason':'合成操作原因','date':'2026-01-01','acknowledged':True}|kw)
    def test_delete_restore_preserves_identity_hash_and_business(self):
        with self.identity.db() as db:before=dict(db.execute('SELECT * FROM account WHERE id=?',(self.account,)).fetchone())
        store=self.root/'planning-center.sqlite3'
        with sqlite3.connect(store) as db:db.execute('CREATE TABLE pc_projects(owner TEXT,name TEXT,body TEXT)');db.execute('INSERT INTO pc_projects VALUES (?,?,?)',(self.account,'合成项目','不能读取的正文'))
        original=store.read_bytes();preview=self.prepare('delete')
        self.assertNotIn('不能读取的正文',json.dumps(preview,ensure_ascii=False))
        self.assertEqual(preview['targets'][0]['business']['items'][1]['count'],1)
        result=p.execute(self.identity,self.cookie,{'request_id':preview['request_id'],'reason':'删除测试'})
        self.assertEqual(result['results'][0]['status'],'success');self.assertIsNone(self.identity.current(self.token))
        with self.assertRaises(PermissionError):self.scan()
        with self.assertRaises(ValueError):self.identity.update_account(self.cookie,self.account,{'tags':['产品']},self.provision)
        self.runop('restore');after=self.public();self.assertFalse(after['active']);self.assertIsNone(after['deleted_at'])
        with self.identity.db() as db:
            now=dict(db.execute('SELECT * FROM account WHERE id=?',(self.account,)).fetchone())
            self.assertEqual(db.execute('SELECT count(*) FROM external_identity WHERE account=?',(self.account,)).fetchone()[0],1)
        for key in ('id','login','salt','password','experience','role','tags'):self.assertEqual(now[key],before[key])
        self.assertEqual(store.read_bytes(),original)
        self.runop('enable');self.assertTrue(self.identity.current(self.scan())['active']);self.assertIsNone(self.identity.current(self.token))
    def test_leave_delete_restore_return_enable_are_separate(self):
        self.runop('leave');self.runop('delete');self.runop('restore')
        a=self.public();self.assertTrue(a['departed_at']);self.assertFalse(a['active'])
        self.assertFalse(self.prepare('enable')['targets'][0]['eligible'])
        self.runop('return');self.assertIsNone(self.public()['departed_at']);self.assertFalse(self.public()['active'])
        with self.assertRaises(ValueError):self.identity.update_account(self.cookie,self.account,{'active':True},self.provision)
        op=self.prepare('enable')
        with self.assertRaises(ValueError):p.execute(self.identity,self.cookie,{'request_id':op['request_id']})
        self.runop('enable');self.assertTrue(self.public()['active'])
    def test_directory_missing_freeze_reappearance_and_failed_sync(self):
        self.runop('leave');old=self.public()['profile']
        self.snapshot={'departments':[],'members':[]};sync(self.identity,self.service,self.cookie)
        self.assertTrue(self.public()['directory_missing']);self.assertFalse(self.public()['active'])
        self.person=self.person|{'name':'已变化姓名','title':'已变化职位'}
        self.snapshot={'departments':self.departments,'members':[self.person]};sync(self.identity,self.service,self.cookie)
        self.assertFalse(self.public()['directory_missing']);self.assertEqual(self.public()['profile'],old);self.assertNotEqual(self.public()['name'],'已变化姓名')
        with patch.object(self.service.directory,'fetch',side_effect=DingTalkError('provider')):
            with self.assertRaises(DingTalkError):sync(self.identity,self.service,self.cookie)
        directory=read(self.identity,self.service,self.cookie);self.assertTrue(directory['error']);self.assertEqual(len(directory['members']),1)
        self.runop('return');self.assertEqual(self.public()['name'],'已变化姓名');self.assertFalse(self.public()['active'])
    def test_restore_failed_preview_retains_archive_and_marks_missing(self):
        self.runop('delete');before=self.public()
        with patch.object(self.service.directory,'personal',side_effect=DingTalkError('provider')):
            op=self.prepare('restore');self.assertTrue(op['targets'][0]['preview_error'])
        p.execute(self.identity,self.cookie,{'request_id':op['request_id']})
        self.assertEqual(self.public()['profile'],before['profile']);self.assertTrue(self.public()['directory_missing']);self.assertFalse(self.public()['active'])
    def test_ban_and_unban_do_not_create_account_or_reset_on_scope_change(self):
        unopened=member({'userid':'uid2','unionid':'union2','name':'陈思远','dept_id_list':[12]})
        self.snapshot['members'].append(unopened);sync(self.identity,self.service,self.cookie)
        mid=p.member_id('corp','client','uid2','union2');self.runop('ban',[mid])
        with self.assertRaises(PermissionError):self.scan('union2')
        self.snapshot={'departments':[],'members':[]};sync(self.identity,self.service,self.cookie)
        r=read(self.identity,self.service,self.cookie);self.assertTrue(next(m for m in r['members'] if m['member_id']==mid)['banned'])
        self.runop('unban',[mid]);self.assertFalse(self.public(mid)['banned'])
        with self.identity.db() as db:self.assertEqual(db.execute('SELECT count(*) FROM account').fetchone()[0],2)
    def test_first_signup_needs_verified_profile_existing_can_fallback(self):
        with self.assertRaises(DingTalkError):self.scan('new-union',False)
        self.assertEqual(self.identity.current(self.scan(profile=False))['id'],self.account)
        self.assertTrue(self.public()['profile_error'])
        a=self.public();self.assertEqual(self.identity.login(a['login'],'guess',False)[1],401)
        with self.assertRaises(ValueError):self.identity.reset_password(self.cookie,self.account,'synthetic-new-password')
        with self.assertRaises(ValueError):self.identity.change_password(self.token,'guess','new-password')
        with self.identity.db() as db:db.execute('UPDATE account SET must_change_password=1 WHERE id=?',(self.account,))
        self.assertFalse(self.identity.current(self.scan())['must_change_password'])
    def test_reused_userid_cannot_transfer_registration_ban(self):
        unopened=member({'userid':'uid2','unionid':'union2','name':'未开通成员'})
        self.snapshot['members'].append(unopened);sync(self.identity,self.service,self.cookie)
        mid=p.member_id('corp','client','uid2','union2');self.runop('ban',[mid])
        self.snapshot['members']=[unopened|{'userid':'new-uid2'},unopened|{'subject':'union3','name':'另一成员'}]
        sync(self.identity,self.service,self.cookie)
        self.assertTrue(self.public(mid)['banned'])
        self.assertFalse(self.public(p.member_id('corp','client','uid2','union3'))['banned'])
        with self.assertRaises(PermissionError):self.scan('union2')
        self.assertEqual(self.identity.current(self.scan('union3'))['role'],'user')
    def test_owner_labels_require_admin_and_do_not_expose_business(self):
        self.runop('leave')
        labels=self.identity.owner_labels(self.cookie,[self.account,'unknown'])
        self.assertEqual(labels,{self.account:{'name':'林若晨','status':'已离职'}})
        with self.assertRaises(PermissionError):self.identity.owner_labels(self.token,[self.account])
    def test_early_member_schema_upgrade_preserves_ids_records_and_defaults(self):
        with self.identity.db() as db:
            records=[tuple(r) for r in db.execute('SELECT * FROM personnel_member')]
            sql=db.execute("SELECT sql FROM sqlite_master WHERE name='personnel_member'").fetchone()[0]
            db.execute('DROP TABLE personnel_member');db.execute(sql.rstrip()[:-1]+', UNIQUE(corp,client,userid))')
            db.executemany('INSERT INTO personnel_member VALUES ('+','.join('?'*len(records[0]))+')',records)
            db.execute("UPDATE personnel_member SET id='member-original-opaque'")
        Identity(self.identity.path)
        with self.identity.db() as db:self.assertEqual(db.execute('SELECT id FROM personnel_member').fetchone()[0],'member-original-opaque')
        self.snapshot['members'].append(member({'userid':'uid-new','unionid':'union-new','name':'新成员'}))
        sync(self.identity,self.service,self.cookie)
        with self.identity.db() as db:
            row=db.execute("SELECT * FROM personnel_member WHERE subject='union-new'").fetchone()
            self.assertEqual((row['banned'],row['missing'],row['revision']),(0,0,0))
        self.assertEqual(next(m for m in read(self.identity,self.service,self.cookie)['members'] if m['userid']=='uid1')['member_id'],'member-original-opaque')
    def test_version_conflict_partial_results_and_request_idempotency(self):
        op=self.prepare('delete',[self.account,self.admin])
        self.assertFalse(op['targets'][1]['eligible'])
        with self.identity.db() as db:db.execute('UPDATE account SET revision=revision+1 WHERE id=?',(self.account,))
        body={'request_id':op['request_id'],'reason':'合成删除'}
        result=p.execute(self.identity,self.cookie,body);self.assertEqual([r['status'] for r in result['results']],['failed','skipped'])
        self.assertFalse(self.public()['deleted_at']);self.assertEqual(p.execute(self.identity,self.cookie,body),result)
        with self.assertRaises(p.Conflict):p.execute(self.identity,self.cookie,body|{'reason':'不同原因'})
        op=self.prepare('disable');body={'request_id':op['request_id']};p.execute(self.identity,self.cookie,body)
        with self.identity.db() as db:count=db.execute("SELECT count(*) FROM personnel_event WHERE action='停用账号'").fetchone()[0]
        p.execute(self.identity,self.cookie,body)
        with self.identity.db() as db:self.assertEqual(db.execute("SELECT count(*) FROM personnel_event WHERE action='停用账号'").fetchone()[0],count)
    def test_audit_failure_rolls_back_and_same_request_resumes(self):
        second=self.identity.current(self.scan('union-second'))['id'];op=self.prepare('delete',[self.account,second]);real=p.audit
        def failing(db,actor,target,*args,**kwargs):
            if target['id']==second:raise sqlite3.OperationalError('synthetic failure')
            return real(db,actor,target,*args,**kwargs)
        body={'request_id':op['request_id'],'reason':'临时数据库验证'}
        with patch.object(p,'audit',side_effect=failing):
            with self.assertRaises(sqlite3.Error):p.execute(self.identity,self.cookie,body)
        current=p.read_operation(self.identity,self.cookie,op['request_id']);self.assertEqual(current['state'],'running');self.assertEqual(len(current['results']),1)
        self.assertTrue(self.public()['deleted_at']);self.assertFalse(self.public(second)['deleted_at'])
        result=p.execute(self.identity,self.cookie,body);self.assertEqual(len(result['results']),2)
        with self.identity.db() as db:self.assertEqual(db.execute("SELECT count(*) FROM personnel_event WHERE action='删除账号'").fetchone()[0],2)
    def test_request_expiry_and_admin_revocation(self):
        op=self.prepare('disable')
        with self.identity.db() as db:db.execute('UPDATE personnel_operation SET created=1 WHERE id=?',(op['request_id'],))
        with self.assertRaises(p.Conflict):p.execute(self.identity,self.cookie,{'request_id':op['request_id']})
        op=self.prepare('delete');real=p.apply
        def revoke(identity,db,actor,person,*args):
            real(identity,db,actor,person,*args);db.execute("UPDATE account SET role='user' WHERE id=?",(self.admin,))
        second=self.identity.current(self.scan('union-second'))['id'];op=self.prepare('delete',[self.account,second])
        with patch.object(p,'apply',side_effect=revoke):r=p.execute(self.identity,self.cookie,{'request_id':op['request_id'],'reason':'测试权限中止'})
        self.assertTrue(r['stopped']);self.assertEqual(len(r['results']),1);self.assertFalse(self.public(second)['deleted_at'])
        with self.assertRaises(PermissionError):p.events(self.identity,self.cookie,{})
    def test_event_filters_redact_secrets_and_old_timestamps_stay_unknown(self):
        result=p.events(self.identity,self.cookie,{'target':[self.account]});self.assertGreater(result['total'],0)
        text=json.dumps(result,ensure_ascii=False)
        for secret in ('synthetic-unused-hash','synthetic','union1','uid1','"password":','"salt":'):self.assertNotIn(secret,text)
        with self.identity.db() as db:db.execute('UPDATE account SET created_at=NULL WHERE id=?',(self.admin,))
        self.assertTrue(self.public()['created_at']);self.assertTrue(self.public()['last_login_at'])
        before=self.public();Identity(self.identity.path);self.assertEqual(self.public(),before)
        with self.identity.db() as db:self.assertIsNone(db.execute('SELECT created_at FROM account WHERE id=?',(self.admin,)).fetchone()[0])
        summary=p.business_summary(self.root,self.account);self.assertTrue(all(i['count'] is None for i in summary['items']))
        self.assertFalse((self.root/'research.sqlite3').exists())
    def test_http_authorization_origin_conflict_and_result_routes(self):
        import http.client
        import threading
        from types import SimpleNamespace
        from http_server import Server
        server=Server(SimpleNamespace(port=0,data=self.root,provision_account=self.provision),self.identity,None)
        server.dingtalk=self.service;thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        origin=f'http://127.0.0.1:{server.server_port}'
        def req(path,method='GET',body=None,token=None,request_origin=origin):
            conn=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)
            conn.request(method,path,body=json.dumps(body) if body is not None else None,headers={'Content-Type':'application/json','Origin':request_origin,'Cookie':'bg_platform_session='+(token or '')})
            response=conn.getresponse();status=response.status;raw=response.read();conn.close();return status,json.loads(raw)
        try:
            self.assertEqual(req('/platform/accounts/events')[0],401)
            self.assertEqual(req('/platform/accounts/events',token=self.token)[0],403)
            body={'request_id':str(uuid4()),'action':'disable','targets':[{'id':self.account,'revision':self.public()['revision']}]}
            self.assertEqual(req('/platform/accounts/operations/preflight','POST',body,self.cookie,'https://foreign.invalid')[0],403)
            status,op=req('/platform/accounts/operations/preflight','POST',body,self.cookie);self.assertEqual(status,200)
            with patch.object(p,'execute',side_effect=sqlite3.OperationalError('secret-db-detail')):
                status,error=req('/platform/accounts/operations','POST',{'request_id':op['request_id']},self.cookie)
            self.assertEqual(status,503);self.assertNotIn('secret-db-detail',json.dumps(error))
            self.assertEqual(req('/platform/accounts/operations','POST',{'request_id':op['request_id']},self.cookie)[0],200)
            status,result=req('/platform/accounts/operations/'+op['request_id'],token=self.cookie);self.assertEqual(status,200);self.assertEqual(result['state'],'complete')
            self.assertEqual(req('/platform/accounts/events?action='+__import__('urllib.parse',fromlist=['quote']).quote('停用账号'),token=self.cookie)[1]['total'],1)
        finally:server.shutdown();server.server_close();thread.join()

if __name__=='__main__':unittest.main()
