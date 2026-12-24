"""Actual isolated SQLite/HTTP lifecycle invariants, no production data."""
import base64
import http.client
import json
import secrets
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from identity import Identity
from data_control import DataControl
from reviews import ReviewError
from research import ResearchError
from task_progress import Progress


class DataControlTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='data-control-test-')
        self.data=Path(self.tmp.name)
        self.identity=Identity(self.data/'identity.sqlite3')
        password='TemporaryAdmin#20261214';salt=secrets.token_hex(16)
        self.identity.bootstrap('admin','临时管理员',salt,self.identity.password_hash(password,salt),'temp-admin')
        token,_=self.identity.login('admin',password,False)
        self.identity.change_password(token,password,password+'New')
        self.token,_=self.identity.login('admin',password+'New',False)
        self.actor=self.identity.current(self.token)
        for login in ('alice','bob'):
            self.identity.create_account(self.token,{'login':login,'name':'临时'+login,'password':'TemporaryUser#20261214','role':'user','tags':['企划']},lambda login,name,prev:prev or 'temp-'+login)
        self.accounts={a['id']:a for a in self.identity.list_accounts(self.token)}
        self.alice=next(a['id'] for a in self.accounts.values() if a['login']=='alice')
        self.bob=next(a['id'] for a in self.accounts.values() if a['login']=='bob')
        self.svc=DataControl(self.data,self.identity)

    def tearDown(self):
        if hasattr(self,'server'):self.server.shutdown();self.server.server_close()
        self.svc.maintenance.close();self.tmp.cleanup()

    def request(self,method,path,body=None,cookie=None,extra_headers=None):
        if not hasattr(self,'server'):
            from types import SimpleNamespace
            from http_server import Server
            self.server=Server(SimpleNamespace(port=0,data=self.data,provision_account=lambda login,name,old:old or 'temp-'+login),self.identity,None)
            self.server.data_control=self.svc
            self.server.research=self.svc.research;self.server.reviews=self.svc.store;self.server.planning_center=self.svc.store.pc
            threading.Thread(target=self.server.serve_forever,daemon=True).start()
        port=self.server.server_port;conn=http.client.HTTPConnection('127.0.0.1',port,timeout=20)
        headers={'Host':f'127.0.0.1:{port}','Origin':f'http://127.0.0.1:{port}'}
        if cookie is not False:headers['Cookie']='bg_platform_session='+(cookie or self.token)
        if extra_headers:headers.update(extra_headers)
        raw=None
        if body is not None:raw=json.dumps(body).encode();headers['Content-Type']='application/json'
        conn.request(method,path,raw,headers);response=conn.getresponse();data=response.read();status=response.status
        value=json.loads(data) if method!='HEAD' and 'application/json' in response.getheader('Content-Type','') else data
        conn.close();return status,value

    def create(self,kind='research'):
        return self.svc.create(self.actor,self.accounts,{'title':'合成任务','kind':kind,'category':'single','ownerId':self.alice,'preset':'blank'})['taskId']

    def operation(self,pid,action,params=None,reason='合成验证'):
        pf=self.svc.preflight(self.actor,self.accounts,{'action':action,'targetIds':[pid],'params':params or {}})
        rid=secrets.token_hex(16)
        self.svc.submit(self.actor,{'requestId':rid,'preflightId':pf['preflightId'],'reason':reason})
        self.svc.execute(rid)
        with self.svc.store.db() as db:
            row=db.execute('SELECT * FROM dc_operations WHERE id=?',(rid,)).fetchone()
            self.assertEqual(row['status'],'completed',row['result'])
        return rid

    def write(self,pid,words='原始合成正文'):
        project=self.svc.research.get(self.alice,pid);node=project['nodes'][0]
        return self.svc.research.write(self.alice,node['id'],{'title':node['title'],'revision':node['revision'],'content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':words}]}]},'key':secrets.token_hex(16)})

    def test_inventory_and_owner_isolation(self):
        pid=self.create();snap=self.svc.snapshot(self.actor,self.accounts)
        self.assertEqual(snap['tasks'][0]['id'],pid)
        with self.assertRaises(ResearchError):self.svc.research.get(self.bob,pid)
        self.assertEqual(snap['tasks'][0]['creatorName'],self.actor['name'])

    def test_real_planning_creation_and_full_restore(self):
        pid=self.create('planning')
        with self.svc.store.db() as db:before=[dict(r) for r in db.execute('SELECT * FROM pc_sections WHERE project_id=?',(pid,))]
        self.operation(pid,'move_to_trash');self.assertEqual(self.svc.snapshot(self.actor,self.accounts)['tasks'],[])
        with self.assertRaises(Exception):self.svc.store.pc.get_project({'id':self.alice,'role':'user'},pid)
        self.operation(pid,'restore_from_trash')
        with self.svc.store.db() as db:after=[dict(r) for r in db.execute('SELECT * FROM pc_sections WHERE project_id=?',(pid,))]
        self.assertEqual(before,after)

    def test_recycle_keeps_content_and_version(self):
        pid=self.create();self.write(pid);before=self.svc.research.get(self.alice,pid)
        self.operation(pid,'move_to_trash')
        with self.assertRaises(ResearchError):self.svc.research.get(self.alice,pid)
        with self.assertRaises(ResearchError):self.write(pid,'旧窗口不能写')
        self.operation(pid,'restore_from_trash');after=self.svc.research.get(self.alice,pid)
        self.assertEqual(before['nodes'],after['nodes'])
        self.assertEqual(self.svc.store.info(self.alice,pid)['version'],'V1.0')

    def test_transfer_revokes_old_owner_and_preserves_material(self):
        pid=self.create();self.write(pid)
        self.operation(pid,'transfer',{'recipientId':self.bob})
        with self.assertRaises(ResearchError):self.svc.research.get(self.alice,pid)
        self.assertIn('原始合成正文',json.dumps(self.svc.research.get(self.bob,pid),ensure_ascii=False))
        self.assertEqual(self.svc.snapshot(self.actor,self.accounts)['tasks'][0]['originalOwnerName'],'临时alice')

    def test_stale_preflight_and_idempotence(self):
        pid=self.create();pf=self.svc.preflight(self.actor,self.accounts,{'action':'move_to_trash','targetIds':[pid]})
        self.write(pid);rid=secrets.token_hex(16)
        body={'requestId':rid,'preflightId':pf['preflightId'],'reason':'合成验证'}
        self.svc.submit(self.actor,body);self.svc.submit(self.actor,body);self.svc.execute(rid)
        with self.svc.store.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM dc_trash').fetchone()[0],0)
            self.assertEqual(db.execute('SELECT status FROM dc_operations WHERE id=?',(rid,)).fetchone()[0],'failed')
        with self.assertRaises(ReviewError):self.svc.submit(self.actor,body|{'reason':'不同内容'})

    def test_user_delete_uses_same_recycle(self):
        pid=self.create();info=self.svc.store.info(self.alice,pid)
        self.svc.tasks.manage(self.alice,pid,{'action':'delete','revision':info['revision'],'confirmation':info['flow']['id']})
        self.assertEqual(len(self.svc.snapshot(self.actor,self.accounts)['trash']),1)
        with self.svc.store.db() as db:self.assertEqual(db.execute('SELECT count(*) FROM research_nodes WHERE project=?',(pid,)).fetchone()[0]>0,True)

    def test_purge_and_mixed_backup_keep_other_task(self):
        pid=self.create();other=self.create();self.write(pid)
        backups=self.data/'backups';backups.mkdir()
        backup=backups/'mixed.sqlite3'
        with sqlite3.connect(self.svc.store.path) as src,sqlite3.connect(backup) as dst:src.backup(dst)
        self.operation(pid,'move_to_trash');self.operation(pid,'purge_now');self.svc.maintenance.tick()
        with self.svc.store.db() as db:
            self.assertIsNone(db.execute('SELECT id FROM research_projects WHERE id=?',(pid,)).fetchone())
            self.assertIsNotNone(db.execute('SELECT id FROM research_projects WHERE id=?',(other,)).fetchone())
            self.assertEqual(db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone()[0],'completed')
        with sqlite3.connect(backup) as db:
            self.assertIsNone(db.execute('SELECT id FROM research_projects WHERE id=?',(pid,)).fetchone())
            self.assertIsNotNone(db.execute('SELECT id FROM research_projects WHERE id=?',(other,)).fetchone())
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0],'ok')

    def test_package_real_bytes_and_revoked_download(self):
        pid=self.create();self.write(pid)
        with self.svc.scope(self.actor,[pid]) as db:
            eid=self.svc.maintenance.export(db,self.actor,[pid],{})
            path=self.svc.maintenance.download(db,self.actor,eid)
        import zipfile
        with zipfile.ZipFile(path) as z:self.assertIn(pid+'/current.json',z.namelist());self.assertIsNone(z.testzip())
        self.operation(pid,'move_to_trash')
        with self.svc.store.db() as db:
            with self.assertRaises(ReviewError):self.svc.maintenance.download(db,self.actor,eid)

    def complete(self,pid):
        self.write(pid)
        self.operation(pid,'submit_review')
        self.operation(pid,'review_decision',{'minutes':{'date':'2026-12-14','attendees':'临时评审员','body':'合成内审','outcome':'pass','disposition':'final'}})
        self.operation(pid,'review_decision',{'minutes':{'date':'2026-12-14','attendees':'临时评审员','body':'合成终审','outcome':'pass','disposition':'end'}})
        with self.svc.store.db() as db:return dict(db.execute('SELECT * FROM wf_publications WHERE project=?',(pid,)).fetchone())

    def test_real_review_publication_and_admin_restart(self):
        pid=self.create();pub=self.complete(pid)
        self.assertEqual(self.svc.store.info(self.alice,pid)['state'],'ended')
        self.operation(pid,'reopen')
        info=self.svc.store.info(self.alice,pid)
        self.assertEqual((info['version'],info['task']['round']),('V2.0',2))
        self.assertEqual(self.svc.tasks.publications(self.alice)[0]['id'],pub['id'])

    def test_live_override_rejects_and_preserves_old_published_material(self):
        pid=self.create();pub=self.complete(pid)
        self.operation(pub['review'],'review_correction',{'scope':'live_override','newStatus':'failed','newDisposition':None,'contentChoice':'latest_edit','minutesText':'管理员改判'})
        info=self.svc.store.info(self.alice,pid)
        self.assertEqual((info['state'],info['version'],info['task']['round']),('content','V2.0',1))
        self.assertEqual(self.svc.tasks.publications(self.alice),[])
        with self.svc.store.db() as db:self.assertIn('原始合成正文',db.execute('SELECT content FROM wf_materials WHERE id=?',(pub['material'],)).fetchone()[0])

    def test_history_correction_does_not_change_current_flow(self):
        pid=self.create();pub=self.complete(pid);before=self.svc.store.info(self.alice,pid)
        self.operation(pub['review'],'review_correction',{'scope':'history_only','newStatus':'failed','newDisposition':None,'minutesText':'仅更正记录'})
        after=self.svc.store.info(self.alice,pid)
        self.assertEqual((before['state'],before['version']),(after['state'],after['version']))

    def test_output_replacement_has_real_bytes_and_keeps_original(self):
        pid=self.create();pub=self.complete(pid)
        payload=b'%PDF-1.7 synthetic output bytes'
        self.operation(pub['id'],'output_replace',{'file':{'name':'synthetic.pdf','base64':base64.b64encode(payload).decode()},'note':'修正文件'})
        with self.svc.store.db() as db:
            p,revision,raw=self.svc.material(db,pub['id'])
            self.assertEqual(revision['number'],2);self.assertEqual(revision['reviewed'],0)
            binary=db.execute('SELECT payload FROM wf_files WHERE material=?',(revision['material'],)).fetchone()[0]
            self.assertEqual(binary,payload);self.assertEqual(p['material'],pub['material'])

    def test_admin_permission_revoked_before_commit_execution(self):
        pid=self.create();pf=self.svc.preflight(self.actor,self.accounts,{'action':'move_to_trash','targetIds':[pid]})
        rid=secrets.token_hex(16);self.svc.submit(self.actor,{'requestId':rid,'preflightId':pf['preflightId'],'reason':'合成验证'})
        with self.identity.db() as db:db.execute("UPDATE account SET role='user' WHERE id=?",(self.actor['id'],))
        self.svc.execute(rid)
        with self.svc.store.db() as db:self.assertEqual(db.execute('SELECT count(*) FROM dc_trash').fetchone()[0],0)

    def test_independent_project_adopts_without_replacing_content(self):
        raw=self.svc.research.create(self.alice,{'name':'独立调研'})
        pid=raw['id'];self.assertTrue(next(t for t in self.svc.snapshot(self.actor,self.accounts)['tasks'] if t['id']==pid)['unlinked'])
        self.operation(pid,'adopt')
        info=self.svc.store.info(self.alice,pid);self.assertEqual(info['version'],'V1.0');self.assertTrue(info['unified'])

    def test_http_admin_identity_gate_and_real_inventory(self):
        pid=self.create()
        self.assertEqual(self.request('GET','/platform/v2/data-control/snapshot',cookie=False)[0],401)
        token,_=self.identity.login('alice','TemporaryUser#20261214',False)
        self.assertEqual(self.request('GET','/platform/v2/data-control/snapshot',cookie=token)[0],403)
        status,data=self.request('GET','/platform/v2/data-control/tasks?q='+pid)
        self.assertEqual(status,200);self.assertEqual(data['total'],1);self.assertEqual(data['items'][0]['id'],pid)

    def test_http_workbench_keeps_actor_and_does_not_change_session(self):
        from urllib.parse import quote
        pid=self.create();self.write(pid)
        resource='/platform/v2/research/projects/'+pid
        url='/platform/v2/data-control/workbench/'+pid+'/proxy?path='+quote(resource,safe='')
        status,project=self.request('GET',url)
        self.assertEqual(status,200,project);self.assertEqual(project['owner'],self.alice)
        node=project['nodes'][0]
        save='/platform/v2/research/nodes/'+node['id']
        status,saved=self.request('POST','/platform/v2/data-control/workbench/'+pid+'/proxy?path='+quote(save,safe=''),{'title':node['title'],'revision':node['revision'],'key':secrets.token_hex(16),'content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'管理员真实保存'}]}]}})
        self.assertEqual(status,200,saved)
        self.assertEqual(self.identity.current(self.token)['id'],self.actor['id'])
        with self.svc.store.db() as db:self.assertEqual(db.execute("SELECT actor FROM dc_events WHERE project=? AND action='edit_meta'",(pid,)).fetchone()[0],self.actor['id'])
        other=self.create()
        forbidden='/platform/v2/research/projects/'+other
        self.assertEqual(self.request('GET','/platform/v2/data-control/workbench/'+pid+'/proxy?path='+quote(forbidden,safe=''))[0],403)

    def test_http_deduplicated_task_creation(self):
        body={'requestId':secrets.token_hex(16),'title':'幂等创建','kind':'research','category':'single','ownerId':self.alice,'actorId':'forged'}
        s1,r1=self.request('POST','/platform/v2/data-control/tasks',body)
        s2,r2=self.request('POST','/platform/v2/data-control/tasks',body)
        self.assertEqual((s1,s2),(201,201));self.assertEqual(r1['taskId'],r2['taskId'])
        with self.svc.store.db() as db:self.assertEqual(db.execute('SELECT count(*) FROM wf_tasks').fetchone()[0],1)

    def test_http_formal_download_uses_replacement_bytes(self):
        pid=self.create();pub=self.complete(pid);payload=b'%PDF-1.7 actual bytes'
        self.operation(pub['id'],'output_replace',{'file':{'name':'real.pdf','base64':base64.b64encode(payload).decode()},'note':'字节测试'})
        status,data=self.request('GET','/platform/v2/data-control/outputs/'+pub['id']+'/download')
        self.assertEqual(status,200);self.assertEqual(data,payload)

    def test_cleanup_failure_is_not_completed(self):
        pid=self.create();backup=self.data/'backups';backup.mkdir();(backup/'opaque.log').write_text('unresolved project '+pid)
        self.operation(pid,'move_to_trash');self.operation(pid,'purge_now');self.svc.maintenance.tick()
        with self.svc.store.db() as db:self.assertEqual(db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone()[0],'failed')
        self.assertTrue((backup/'opaque.log').exists())

    def test_history_editor_writes_only_selected_business_version(self):
        from urllib.parse import quote
        pid=self.create();self.complete(pid);self.operation(pid,'reopen');self.write(pid,'当前轮次内容必须保留')
        base='/platform/v2/data-control/workbench/'+pid+'/proxy?versionId='+pid+':1.0&path='
        status,project=self.request('GET',base+quote('/platform/v2/research/projects/'+pid,safe=''))
        self.assertEqual(status,200,project)
        node=project['nodes'][0]
        save_url=base+quote('/platform/v2/research/nodes/'+node['id'],safe='')
        body={'title':node['title'],'revision':node['revision'],'key':secrets.token_hex(16),'content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'只修改历史版本'}]}]}}
        headers={'X-Management-Reason':quote('历史修订验证')}
        status,saved=self.request('POST',save_url,body,extra_headers=headers)
        self.assertEqual(status,200,saved)
        self.assertEqual(self.request('POST',save_url,body,extra_headers=headers),(200,saved))
        self.assertEqual(self.request('POST',save_url,body|{'title':'同标识不同内容'},extra_headers=headers)[0],409)
        # The actual browser sends its explicitly entered reason as an encoded header.
        with self.svc.scope(self.actor,[pid]) as db:
            from data_control_http import overlay_version
            raw=json.loads(db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=1',(pid,)).fetchone()[0])
            db.execute('SAVEPOINT verify_history_editor');overlay_version(self.svc,db,self.svc.source(db,pid)[0],raw)
            virtual=self.svc.research.get(self.alice,pid)
            self.assertIn('只修改历史版本',json.dumps(virtual,ensure_ascii=False))
            db.execute('ROLLBACK TO verify_history_editor');db.execute('RELEASE verify_history_editor')
        self.assertIn('当前轮次内容必须保留',json.dumps(self.svc.research.get(self.alice,pid),ensure_ascii=False))

    def test_scoped_workbench_rejects_encoded_traversal(self):
        from urllib.parse import quote
        pid=self.create();base='/platform/v2/data-control/workbench/'+pid+'/proxy?path='
        for path in ('/platform/v2/research/projects/'+pid+'/../foreign','/platform/v2/research/projects/'+pid+'/%252e%252e/foreign','/platform/v2/research/projects/'+pid+'/%2fforeign'):
            self.assertEqual(self.request('GET',base+quote(path,safe=''))[0],422,path)

    def test_waiting_days_union_pause_and_recycle(self):
        from datetime import datetime,timezone
        from task_progress import waiting_days
        events=[{'action':a,'created':'2026-12-'+str(d).zfill(2)+'T00:00:00+08:00'} for a,d in [('pause',2),('trash',3),('restore',5),('resume',8)]]
        self.assertEqual(waiting_days('2026-12-01T00:00:00+08:00',events,datetime.fromisoformat('2026-12-11T00:00:00+08:00')),4)
        self.assertEqual(waiting_days('2026-12-04T00:00:00+08:00',events,datetime.fromisoformat('2026-12-11T00:00:00+08:00')),3)

    def test_independent_research_delete_restores_via_admin(self):
        project=self.svc.research.create(self.alice,{'name':'独立资料删除'})
        result=self.svc.research.manage(self.alice,project['id'],{'action':'delete','revision':project['revision']})
        self.assertTrue(result['recycled'])
        self.assertEqual(self.svc.research.listing(self.alice),[])
        self.operation(project['id'],'restore_from_trash')
        self.assertEqual(self.svc.research.get(self.alice,project['id'])['nodes'],project['nodes'])

    def test_independent_planning_delete_restores_via_admin(self):
        account={'id':self.alice,'role':'user'}
        project=self.svc.store.pc.create_project(account,{'name':'独立企划删除','preset':'blank'})
        result=self.svc.store.pc.manage_project(account,project['id'],{'action':'delete','revision':project['revision']})
        self.assertTrue(result['recycled'])
        self.assertEqual(self.svc.store.pc.list_projects(account),[])
        self.operation(project['id'],'restore_from_trash')
        self.assertEqual(self.svc.store.pc.get_project(account,project['id'])['sections'],project['sections'])

    def completed_planning(self):
        pid=self.create('planning');account={'id':self.alice,'role':'user'}
        project=self.svc.store.pc.get_project(account,pid)
        if not project['sections']:project=self.svc.store.pc.mutate_sections(account,pid,{'action':'create','title':'原企划页','revision':project['revision']})
        page=project['sections'][0]
        self.svc.store.pc.save_section(account,pid,page['id'],{'revision':page['revision'],'title':'原企划页'})
        self.operation(pid,'submit_review')
        for disposition in ('final','end'):
            self.operation(pid,'review_decision',{'minutes':{'date':'2026-12-14','attendees':'临时评审','body':'企划合成评审','outcome':'pass','disposition':disposition}})
        return pid,account

    def test_history_reads_do_not_replace_live_workbench(self):
        from urllib.parse import quote
        for kind in ('planning','research'):
            if kind=='planning':
                pid,account=self.completed_planning()
                self.operation(pid,'reopen')
                page=self.svc.store.pc.get_project(account,pid)['sections'][0]
                self.svc.store.pc.save_section(account,pid,page['id'],{'revision':page['revision'],'title':'当前企划稿'})
            else:
                pid=self.create();self.complete(pid);self.operation(pid,'reopen');self.write(pid,'当前调研稿')
            def snapshot():
                with self.svc.scope(self.actor,[pid]) as db:
                    subject=self.svc.source(db,pid)[0]
                    return dict(subject),self.svc.content(db,subject)
            before=snapshot()
            base='/platform/v2/data-control/workbench/'+pid+'/proxy?versionId='+pid+':1.0&path='
            collection='/platform/v2/'+('planning-center' if kind=='planning' else kind)+'/projects'
            for path,expected in [(collection,200),(collection+'/'+pid,200),('/platform/v2/reviews/subjects/'+pid,409),('/platform/v2/reviews',200)]:
                for method in ('GET','HEAD'):
                    with self.subTest(kind=kind,path=path,method=method):
                        status,value=self.request(method,base+quote(path,safe=''))
                        self.assertEqual(status,expected)
                        if method=='HEAD':self.assertEqual(value,b'')
                        elif path=='/platform/v2/reviews':self.assertIn('items',value)
                        self.assertEqual(snapshot(),before)

    def test_planning_formal_revision_regenerates_pptx_and_keeps_live_pages(self):
        import copy,io,zipfile
        pid,account=self.completed_planning()
        with self.svc.store.db() as db:
            pub=db.execute('SELECT id FROM wf_publications WHERE project=?',(pid,)).fetchone()[0]
            _,rev,raw=self.svc.material(db,pub);original=bytes(db.execute('SELECT payload FROM wf_files WHERE material=? AND id=?',(rev['material'],raw['pptxFile']['id'])).fetchone()[0])
        after=copy.deepcopy(raw);after['sections'][0]['title']='管理员修订后的真实企划页'
        model=after['sections'][0].setdefault('contentModel',{})
        model['title']='管理员修订后的真实企划页'
        for item in model.get('freeItems',[]):
            if item.get('id')=='cover-title':item['text']='管理员修订后的真实企划页'
        self.operation(pub,'output_replace',{'content':after,'note':'核对生成文件'})
        with self.svc.store.db() as db:
            _,rev,revised=self.svc.material(db,pub)
            payload=bytes(db.execute('SELECT payload FROM wf_files WHERE material=? AND id=?',(rev['material'],revised['pptxFile']['id'])).fetchone()[0])
            self.assertEqual(rev['number'],2);self.assertFalse(rev['reviewed'])
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            xml=''.join(archive.read(name).decode() for name in archive.namelist() if name.startswith('ppt/slides/slide') and name.endswith('.xml'))
            self.assertIn('管理员修订后的真实企划页',xml)
        self.assertNotEqual(payload,original)
        self.assertEqual(self.svc.store.pc.get_project(account,pid)['sections'][0]['title'],'原企划页')

    def test_reviewed_research_restore_recovers_title_structure_and_search(self):
        pid=self.create();self.complete(pid);self.operation(pid,'reopen')
        project=self.svc.research.get(self.alice,pid);node=project['nodes'][0]
        self.svc.research.write(self.alice,node['id'],{'title':'当前轮次的新标题','content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'当前轮次检索词'}]}]},'key':secrets.token_hex(16),'revision':node['revision']})
        with self.svc.scope(self.actor,[pid]) as db:
            frozen=json.loads(db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=1',(pid,)).fetchone()[0])
            self.svc.restore_content(db,self.svc.source(db,pid)[0],frozen)
        restored=self.svc.research.get(self.alice,pid)
        self.assertEqual(restored['nodes'][0]['title'],frozen['nodes'][0]['title'])
        self.assertEqual(self.svc.research.search(self.alice,pid,'当前轮次检索词'),[])

    def test_old_backup_restore_cannot_revive_irreversibly_deleted_task(self):
        pid=self.create();other=self.create()
        historical=self.data/'old-source.sqlite3'
        with sqlite3.connect(self.svc.store.path) as src,sqlite3.connect(historical) as dst:src.backup(dst)
        self.operation(pid,'move_to_trash');self.operation(pid,'purge_now');self.svc.maintenance.tick()
        with sqlite3.connect(historical) as src,sqlite3.connect(self.svc.store.path) as dst:src.backup(dst)
        with self.assertRaises(ResearchError):self.svc.research.get(self.alice,pid)
        self.assertNotIn(pid,[p['id'] for p in self.svc.research.listing(self.alice)])
        self.svc.maintenance.tick()
        with self.svc.store.db() as db:
            self.assertIsNone(db.execute('SELECT id FROM research_projects WHERE id=?',(pid,)).fetchone())
            self.assertIsNotNone(db.execute('SELECT id FROM research_projects WHERE id=?',(other,)).fetchone())
        sys.path.insert(0,str(ROOT/'scripts'))
        from research_backup import copy_database
        filtered=self.data/'controlled-restore.sqlite3'
        copy_database(historical,filtered,self.svc.maintenance.ledger)
        with sqlite3.connect(filtered) as db:
            self.assertIsNone(db.execute('SELECT id FROM research_projects WHERE id=?',(pid,)).fetchone())
            self.assertIsNotNone(db.execute('SELECT id FROM research_projects WHERE id=?',(other,)).fetchone())

    def test_expired_recycle_purges_without_original_admin_permission(self):
        pid=self.create();self.operation(pid,'move_to_trash')
        with self.svc.store.db() as db:db.execute("UPDATE dc_trash SET purge='2000-01-01T00:00:00+00:00' WHERE project=?",(pid,))
        with self.identity.db() as db:db.execute("UPDATE account SET role='user' WHERE id=?",(self.actor['id'],))
        self.svc.maintenance.tick()
        with self.svc.store.db() as db:
            self.assertEqual(db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone()[0],'completed')
            self.assertIsNone(db.execute('SELECT id FROM research_projects WHERE id=?',(pid,)).fetchone())

    def test_legacy_purge_preserves_current_projects_and_shared_flow(self):
        from planning_projects import Projects,DIMS
        current=self.create();planning=self.create('planning')
        old=Projects(self.data/'planning-projects.sqlite3').create(self.alice,'旧十二维合成资料','single','synthetic',{dim:{} for dim in DIMS})['id']
        with self.svc.store.db() as db:
            db.execute("INSERT INTO wf_subjects(project,flow,owner,kind,state,updated) VALUES(?,?,?,'planning','content','2026-12-14T00:00:00+00:00')",(old,current,self.alice))
            db.execute('UPDATE wf_flows SET planning=? WHERE id=?',(old,current))
        body={'requestId':secrets.token_hex(16),'reason':'仅清理旧引擎合成数据'}
        status,result=self.request('POST','/platform/v2/data-control/legacy-12dim/purge',body)
        self.assertEqual(status,202,result);self.assertEqual(result['taskIds'],[old])
        self.svc.maintenance.close()
        self.svc.maintenance.tick()
        self.assertEqual(self.request('POST','/platform/v2/data-control/legacy-12dim/purge',body)[1]['executionId'],result['executionId'])
        self.assertEqual(self.svc.research.get(self.alice,current)['id'],current)
        self.assertEqual(self.svc.store.pc.get_project({'id':self.alice,'role':'user'},planning)['id'],planning)
        with self.svc.store.db() as db:
            cleanup=db.execute('SELECT status,detail FROM dc_cleanup WHERE project=?',(old,)).fetchone()
            self.assertEqual(cleanup['status'],'completed',cleanup['detail'])
            self.assertIsNone(db.execute('SELECT id FROM planning.projects WHERE id=?',(old,)).fetchone())
            self.assertIsNotNone(db.execute('SELECT id FROM wf_flows WHERE id=?',(current,)).fetchone())

    def test_table_export_preserves_selected_columns_order_and_formula_escape(self):
        import csv,io
        first=self.create();second=self.create()
        self.operation(second,'edit_meta',{'title':'=SUM(1,2)'})
        pf=self.svc.preflight(self.actor,self.accounts,{'action':'export_table','targetIds':[second,first],'params':{'view':'tasks','columns':[{'id':'title','title':'名称'},{'id':'id','title':'标识'}]}})
        rid=secrets.token_hex(16);self.svc.submit(self.actor,{'preflightId':pf['preflightId'],'requestId':rid});self.svc.execute(rid)
        with self.svc.store.db() as db:
            row=db.execute('SELECT * FROM dc_operations WHERE id=?',(rid,)).fetchone();self.assertEqual(row['status'],'completed',row['result'])
            eid=json.loads(row['result'])['downloadUrl'].split('/')[-2]
            rows=list(csv.reader(io.StringIO(self.svc.maintenance.download(db,self.actor,eid).read_text(encoding='utf-8-sig'))))
        self.assertEqual(rows[0],['名称','标识'])
        self.assertEqual(rows[1],["'=SUM(1,2)",second]);self.assertEqual(rows[2][1],first)

    def test_failed_purge_retries_from_original_execution_after_carrier_conversion(self):
        pid=self.create();folder=self.data/'backups';folder.mkdir();carrier=folder/'opaque.log';carrier.write_text('unrecognized synthetic format')
        self.operation(pid,'move_to_trash');rid=self.operation(pid,'purge_now');self.svc.maintenance.tick()
        with self.svc.store.db() as db:self.assertEqual(db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone()[0],'failed')
        carrier.write_text(json.dumps({'format':'qihbg-data-control-package-v1','tasks':[{'id':pid,'content':'待清理正文'}],'files':[]}))
        self.assertEqual(self.request('POST','/platform/v2/data-control/carriers',{'path':str(carrier),'kind':'json','reason':'转换为可核验的原生资料清单'})[0],200)
        status,result=self.request('POST','/platform/v2/data-control/executions/'+rid+'/retry',{})
        self.assertEqual(status,202,result);self.svc.maintenance.tick()
        with self.svc.store.db() as db:self.assertEqual(db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone()[0],'completed')
        self.assertEqual(json.loads(carrier.read_text())['tasks'],[])

    def test_pinned_reference_survives_transfer_and_source_purge(self):
        pid=self.create();pub=self.complete(pid)
        planning=self.svc.create(self.actor,self.accounts,{'title':'关联企划','kind':'planning','category':'single','ownerId':self.alice,'preset':'blank','link':pub['id']})['taskId']
        self.operation(planning,'transfer',{'recipientId':self.bob})
        self.assertTrue(self.svc.store.pc.research_snippets({'id':self.bob,'role':'user'},planning)['items'])
        from unified_tasks import _linked_pub
        with self.svc.store.db() as db:
            pinned=_linked_pub(db,self.bob,pub['id'],planning)
            self.assertIn('原始合成正文',json.dumps(pinned,ensure_ascii=False))
        self.operation(pid,'move_to_trash');self.operation(pid,'purge_now');self.svc.maintenance.tick()
        with self.svc.store.db() as db:
            pinned=_linked_pub(db,self.bob,None,planning)
            self.assertTrue(pinned['sourceDeleted'])
            self.assertIn('原始合成正文',json.dumps(pinned,ensure_ascii=False))
        self.assertEqual(self.svc.store.pc.get_project({'id':self.bob,'role':'user'},planning)['owner'],self.bob)
        snippets=self.svc.store.pc.research_snippets({'id':self.bob,'role':'user'},planning)
        self.assertTrue(snippets['sourceDeleted']);self.assertTrue(snippets['items'])

    def test_client_receipts_keep_offline_separate_from_server(self):
        pid=self.create();self.write(pid);node=self.svc.research.get(self.alice,pid)['nodes'][0]
        status,data=self.request('POST','/platform/v2/data-control/clients/sync',{'clientId':'temporary-client','objectIds':[pid,node['id']]})
        self.assertEqual(status,200,data)
        self.operation(pid,'move_to_trash');self.operation(pid,'purge_now');self.svc.maintenance.tick()
        status,data=self.request('POST','/platform/v2/data-control/clients/sync',{'clientId':'temporary-client','objectIds':[pid,node['id']]})
        self.assertEqual(status,200,data);self.assertIn(node['id'],data['purgedObjectIds'])
        executions=self.svc.snapshot(self.actor,self.accounts)['executions']
        cleanup=next(e for e in executions if e['id']=='cleanup:'+pid)
        self.assertEqual(cleanup['clientCarriers'][0]['status'],'waiting_online')
        self.request('POST','/platform/v2/data-control/clients/sync',{'clientId':'temporary-client','objectIds':[],'cleanedProjects':[pid]})
        cleanup=next(e for e in self.svc.snapshot(self.actor,self.accounts)['executions'] if e['id']=='cleanup:'+pid)
        self.assertEqual(cleanup['clientCarriers'][0]['status'],'completed')

    def test_package_contains_all_selected_tasks_and_expires(self):
        first=self.create();second=self.create()
        pf=self.svc.preflight(self.actor,self.accounts,{'action':'export_package','targetIds':[first,second]})
        rid=secrets.token_hex(16);self.svc.submit(self.actor,{'preflightId':pf['preflightId'],'requestId':rid});self.svc.execute(rid)
        with self.svc.store.db() as db:
            result=json.loads(db.execute('SELECT result FROM dc_operations WHERE id=?',(rid,)).fetchone()[0]);identifier=result['downloadUrl'].split('/')[-2]
            path=self.svc.maintenance.download(db,self.actor,identifier)
        import zipfile
        with zipfile.ZipFile(path) as z:
            manifest=json.loads(z.read('manifest.json'));self.assertEqual(len(manifest['tasks']),2)
            self.assertEqual(len(manifest['files']),len(z.namelist())-1)
        with self.svc.store.db() as db:db.execute("UPDATE dc_exports SET expires='2000-01-01T00:00:00+00:00' WHERE id=?",(identifier,))
        self.svc.maintenance.tick();self.assertFalse(path.exists())

    def test_purge_scrubs_creation_receipt_and_unique_title(self):
        title='删除后不得残留的独有标题'
        status,result=self.request('POST','/platform/v2/data-control/tasks',{'requestId':secrets.token_hex(16),'title':title,'kind':'research','category':'single','ownerId':self.alice})
        self.assertEqual(status,201,result);pid=result['taskId']
        self.operation(pid,'move_to_trash');self.operation(pid,'purge_now');self.svc.maintenance.tick()
        with self.svc.store.db() as db:
            for row in db.execute('SELECT payload,result FROM dc_operations'):self.assertNotIn(title,str(tuple(row)))
        self.assertNotIn(title.encode(),self.svc.store.path.read_bytes())


if __name__=='__main__':unittest.main()
