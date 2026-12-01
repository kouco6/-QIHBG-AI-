import copy
import json
import secrets
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from research import Research, ResearchError
from planning_projects import Projects, ProjectError
from project_content import blank_content
from research_transfer import import_archive, export_archive
from reviews import Reviews, ReviewError
import test_backend

class ReviewsStorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.data=Path(self.tmp.name)
        self.reviews=Reviews(self.data);self.research=Research(self.data/'research.sqlite3');self.projects=Projects(self.data/'planning-projects.sqlite3')
        self.p=self.research.create('owner',{'name':'合成评审产品','type':'single','standardFlow':True});self.pid=self.p['id']
        self.p=self.research.structure('owner',self.pid,{'action':'create','title':'调研结论','parent':None,'revision':0})
        self.nid=self.p['nodes'][0]['id']
        self.research.write('owner',self.nid,{'title':'调研结论','revision':0,'key':'research-save-01','content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'合成调研正文'}]}]}})
        self.samples={f'DIM-{i:02}':json.loads((ROOT/f'baseline/samples/dim{i:02}.json').read_text()) for i in range(1,13)}
    def factory(self,name):return 'synthetic-template',blank_content(self.samples,name)
    def info(self,pid=None):return self.reviews.info('owner',pid or self.pid)
    def submit(self,level='internal',pid=None):
        pid=pid or self.pid;s=self.info(pid)
        if s['kind']=='research':
            p=self.research.get('owner',pid);b={'nodes':{n['id']:n['revision'] for n in p['nodes']},'projectRevision':p['revision']}
        else:
            p=self.projects.get('owner',pid);b={'dimensions':{dim:d['revision'] for dim,d in p['dimensions'].items()},'projectRevision':p['revision']}
        return self.reviews.submit('owner',pid,{'revision':s['revision'],'level':level,'ready':True,**b})
    def minutes(self,outcome='pass',disposition='final'):
        return {'date':'2026-11-23','attendees':'负责人','body':'合成会议纪要','outcome':outcome,'disposition':disposition,'remediation':'补充证据'}
    def decide(self,r,outcome='pass',disposition='final',factory=True):
        return self.reviews.act('owner',r['id'],{'action':'confirm','revision':r['revision'],'minutes':self.minutes(outcome,disposition)},self.factory if factory else None)
    def final(self):
        r=self.submit();self.decide(r);return self.reviews.get('owner',self.info()['reviews'][0]['id'])
    def planning(self):
        self.decide(self.final(),disposition='planning');return self.info()['flow']['planning']
    def na(self,pid):
        for i in range(1,13):self.reviews.manage('owner',pid,{'action':'na','dim':f'DIM-{i:02}','reason':'本产品暂不适用','revision':self.info(pid)['revision']})
    def test_draft_does_not_advance_and_conflict_preserves_minutes(self):
        r=self.submit();updated=self.reviews.act('owner',r['id'],{'action':'draft','revision':0,'minutes':{'body':'未完成草稿'}})
        self.assertEqual(self.info()['state'],'internal');self.assertIsNone(updated['minutes'])
        with self.assertRaises(ReviewError):self.decide(r)
        self.assertEqual(self.reviews.get('owner',r['id'])['draft']['body'],'未完成草稿')
    def test_internal_pass_same_snapshot_and_final_reject_versions(self):
        r=self.submit();done=self.decide(r);f=self.reviews.get('owner',self.info()['reviews'][0]['id'])
        self.assertEqual(done['material'],f['material']);self.assertEqual(done['snapshot'],f['snapshot'])
        self.decide(f,'fail');self.assertEqual(self.info()['version'],'V2.0');self.assertEqual(self.info()['entries'],['internal','final'])
        self.decide(self.submit(),'fail');self.assertEqual(self.info()['version'],'V3.0');self.assertEqual(self.info()['entries'],['internal'])
        self.decide(self.submit(),'fail');self.assertEqual(self.info()['version'],'V4.0')
        self.decide(self.final(),'fail');self.assertEqual(self.info()['version'],'V5.0')
    def test_list_latest_per_project_before_filters_and_history_stays_accessible(self):
        internal=self.submit();self.decide(internal)
        final=self.reviews.get('owner',self.info()['reviews'][0]['id'])
        # Same timestamp must still prefer the newly created final review.
        with self.reviews.db() as db:
            db.execute('UPDATE wf_reviews SET created=? WHERE project=?',('2026-11-25T01:00:00+00:00',self.pid))
        rows=self.reviews.listing('owner')
        self.assertEqual([r['id'] for r in rows],[final['id']])
        self.assertEqual(rows[0]['status'],'pending');self.assertIsNone(rows[0]['outcome'])
        self.assertEqual(len(self.reviews.get('owner',internal['id'])['history']),2)
        self.decide(final,'fail');self.assertEqual(self.reviews.listing('owner')[0]['outcome'],'fail')
        next_review=self.submit()
        self.assertEqual([r['id'] for r in self.reviews.listing('owner')],[next_review['id']])
        self.assertEqual(self.reviews.listing('other'),[])
        # A version-scoped historical entry keeps the latest review of that version.
        self.assertEqual([r['id'] for r in self.reviews.listing('owner',self.pid,(1,0))],[final['id']])
        self.assertEqual(len(self.reviews.get('owner',next_review['id'])['history']),3)
        # Linked research and planning are distinct project identities, even on one flow.
        self.decide(next_review);new_final=self.reviews.get('owner',self.info()['reviews'][0]['id'])
        self.decide(new_final,disposition='planning');pid=self.info()['flow']['planning']
        self.na(pid);planning=self.submit(pid=pid)
        self.assertCountEqual([r['id'] for r in self.reviews.listing('owner')],[new_final['id'],planning['id']])
        self.assertEqual(self.reviews.listing('other',self.pid,(1,0)),[])
        with self.assertRaises(ReviewError):self.reviews.listing('owner',version=(1,0))

    def test_legacy_minor_versions_preserved_next_rejection_advances_major(self):
        with self.reviews.db() as db:
            db.execute('UPDATE wf_subjects SET major=2,minor=7 WHERE project=?',(self.pid,))
        r=self.submit();self.assertEqual((r['major'],r['minor']),(2,7))
        self.decide(r,'fail');self.assertEqual(self.info()['version'],'V3.0')
        self.assertEqual((self.reviews.get('owner',r['id'])['major'],self.reviews.get('owner',r['id'])['minor']),(2,7))
        self.assertEqual((self.submit()['major'],self.info()['minor']),(3,0))

    def test_direct_final_resubmit_and_fresh_snapshot(self):
        old=self.final();self.decide(old,'fail');self.research.write('owner',self.nid,{'title':'更新','revision':1,'key':'research-save-02','content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'第二大版本修改'}]}]}})
        new=self.submit('final');self.assertNotEqual(old['material'],new['material']);self.assertEqual(new['major'],2)
        self.assertEqual(self.reviews.get('owner',old['id'])['snapshot']['nodes'][0]['title'],'调研结论')
    def test_internal_fail_advances_major(self):
        self.decide(self.submit(),'fail');self.assertEqual(self.info()['version'],'V2.0')
        with self.assertRaises(ReviewError):self.submit('final')
    def test_withdraw_is_disabled_without_changing_records_or_version(self):
        r=self.submit();state=self.info()
        with self.assertRaises(ReviewError) as error:
            self.reviews.act('owner',r['id'],{'action':'withdraw','revision':0,'reason':'补充材料','minutes':{'body':'不能写入'}})
        self.assertIn('不支持撤回',str(error.exception));self.assertEqual(self.info(),state)
        self.assertEqual(self.reviews.get('owner',r['id']),r)

    def test_draft_edits_are_audited_without_advancing_workflow(self):
        r=self.submit();state=self.info()
        for value in ['草稿一','草稿二']:
            r=self.reviews.act('owner',r['id'],{'action':'draft','revision':r['revision'],'minutes':{'body':value}},actor_name='合成负责人')
        edits=r['history'][0]['edits'];self.assertEqual(len(edits),2)
        self.assertEqual(edits[0]['before'],{'body':'草稿一'});self.assertEqual(edits[0]['after'],{'body':'草稿二'})
        self.assertEqual(edits[0]['actor_name'],'合成负责人');self.assertTrue(edits[0]['created']);self.assertEqual(self.info(),state)
        same=self.reviews.act('owner',r['id'],{'action':'draft','revision':r['revision'],'minutes':{'body':'草稿二'}})
        self.assertEqual(len(same['history'][0]['edits']),2)

    def test_submitted_minutes_edit_preserves_version_material_and_followup(self):
        r=self.decide(self.submit());state=self.info();old=copy.deepcopy(r)
        value={**r['minutes'],'date':'2026-11-24','attendees':'合成甲、合成乙','body':'补充后的正式会议纪要'}
        r=self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':value},actor_name='负责人')
        self.assertEqual(r['minutes'],value);self.assertEqual(r['revision'],old['revision']+1)
        for field in ['major','minor','status','material','snapshot','submitted']:self.assertEqual(r[field],old[field])
        self.assertEqual(self.info(),state);self.assertEqual(len(self.reviews.listing('owner')),1)
        edits=next(h for h in r['history'] if h['id']==r['id'])['edits']
        self.assertEqual(edits[0]['before'],old['minutes']);self.assertEqual(edits[0]['after'],value)
        self.assertEqual(edits[1]['action'],'confirm')
        with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'edit','revision':old['revision'],'minutes':value})
        with self.assertRaises(ReviewError):self.reviews.act('admin',r['id'],{'action':'edit','revision':r['revision'],'minutes':value})
        for patch in [{'outcome':'fail'},{'disposition':'planning'},{'body':''},{'attendees':''},{'date':'bad'}]:
            with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':{**value,**patch}})
        self.assertEqual(self.reviews.get('owner',r['id']),r)

    def test_ended_planning_minutes_edit_does_not_reopen_or_create_projects(self):
        pid=self.planning();self.na(pid);self.decide(self.submit(pid=pid))
        f=self.reviews.get('owner',self.info(pid)['reviews'][0]['id']);r=self.decide(f,disposition='establish');state=self.info(pid)
        r=self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':{**r['minutes'],'body':'立项会议文字补充'}})
        self.assertEqual(self.info(pid),state);self.assertEqual(self.info(pid)['state'],'established');self.assertEqual(len(self.projects.listing('owner')),1)
        self.assertEqual((r['major'],r['minor']),(1,0))

    def test_legacy_invalid_review_retained_excluded_from_list_and_editable(self):
        r=self.submit()
        with self.reviews.db() as db:
            db.execute("UPDATE wf_reviews SET status='withdrawn',draft=? WHERE id=?",(json.dumps({'body':'旧草稿'}),r['id']))
            db.execute("UPDATE wf_subjects SET state='content',minor=1 WHERE project=?",(self.pid,))
        state=self.info();self.assertEqual(self.reviews.listing('owner'),[])
        r=self.reviews.act('owner',r['id'],{'action':'edit','revision':0,'minutes':{'body':'旧纪要修订'}})
        self.assertEqual(r['status'],'withdrawn');self.assertEqual(self.info(),state);self.assertEqual(self.reviews.listing('owner'),[])
        edit=r['history'][0]['edits'][0];self.assertEqual(edit['before'],{'body':'旧草稿'});self.assertEqual(edit['after'],{'body':'旧纪要修订'})
        self.assertEqual(self.reviews.get('owner',r['id'])['snapshot'],r['snapshot'])

    def test_concurrent_minutes_edits_one_winner_and_one_audit_record(self):
        r=self.decide(self.submit());results=[]
        def work():
            try:self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':{**r['minutes'],'body':'并发修改'}});results.append('ok')
            except ReviewError:results.append('conflict')
        workers=[threading.Thread(target=work) for _ in range(2)]
        for worker in workers:worker.start()
        for worker in workers:worker.join()
        self.assertCountEqual(results,['ok','conflict'])
        current=self.reviews.get('owner',r['id']);edits=next(h for h in current['history'] if h['id']==r['id'])['edits']
        self.assertEqual(len(edits),2);self.assertEqual(edits[0]['after']['body'],'并发修改')

    def test_additive_audit_schema_preserves_existing_rows(self):
        r=self.decide(self.submit())
        with self.reviews.db() as db:
            db.execute('DROP TABLE wf_minutes_edits')
            before={table:[tuple(row) for row in db.execute('SELECT * FROM '+table+' ORDER BY rowid')] for table in ['research_projects','research_nodes','wf_reviews','wf_subjects','wf_events','wf_materials']}
        Reviews(self.data)
        with self.reviews.db() as db:
            for table,rows in before.items():self.assertEqual([tuple(row) for row in db.execute('SELECT * FROM '+table+' ORDER BY rowid')],rows)
            self.assertEqual(db.execute('SELECT count(*) FROM wf_minutes_edits').fetchone()[0],0)
        value={**r['minutes'],'body':'旧纪要首次修改'}
        r=self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':value})
        edits=next(h for h in r['history'] if h['id']==r['id'])['edits'];self.assertEqual(edits[0]['before']['body'],'合成会议纪要')

    def test_minutes_required_and_dispositions_validated(self):
        r=self.submit()
        for field in ('date','attendees','body','outcome','disposition'):
            m=self.minutes();m[field]=''
            with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'confirm','revision':0,'minutes':m})
        for remediation in (None,123,'x'*100001):
            m=self.minutes('fail');m['remediation']=remediation
            with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'confirm','revision':0,'minutes':m})
        with self.assertRaises(ReviewError):self.decide(r,disposition='planning')
        self.assertEqual(self.info()['state'],'internal')
    def test_rejection_needs_no_remediation_and_preserves_legacy_text(self):
        for index,value in enumerate((None,'','历史整改文字'),1):
            r=self.submit();minutes=self.minutes('fail')
            if value is None:minutes.pop('remediation')
            else:minutes['remediation']=value
            done=self.reviews.act('owner',r['id'],{'action':'confirm','revision':r['revision'],'minutes':minutes})
            self.assertEqual(done['status'],'submitted');self.assertEqual(done['minutes']['remediation'],value or '')
            self.assertEqual(self.info()['version'],f'V{index+1}.0')
            self.assertEqual(done['history'][0]['edits'][0]['after']['remediation'],value or '')
        edited=self.reviews.act('owner',done['id'],{'action':'edit','revision':done['revision'],'minutes':{**done['minutes'],'body':'修订纪要'}})
        self.assertEqual(edited['minutes']['remediation'],'历史整改文字')
    def test_corrections_append_without_changing_conclusion(self):
        r=self.decide(self.submit());original=copy.deepcopy(r['minutes'])
        r=self.reviews.act('owner',r['id'],{'action':'correct','revision':r['revision'],'text':'补充参会人员说明','minutes':self.minutes('fail')})
        self.assertEqual(r['minutes'],original);self.assertEqual(len(r['corrections']),1);self.assertEqual(self.info()['state'],'final')
    def test_research_pending_rejects_all_write_paths(self):
        payload=export_archive(self.research,'owner',self.pid);r=self.submit()
        for fn in (lambda:self.research.structure('owner',self.pid,{'action':'delete','nodeId':self.nid,'revision':1}),lambda:self.research.write('owner',self.nid,{'key':'blocked-write','revision':1}),lambda:self.research.upload('owner',self.nid,'test.txt','text/plain',b'blocked'),lambda:import_archive(self.research,'owner',self.pid,None,1,payload),lambda:self.research.manage('owner',self.pid,{'action':'delete','revision':1})):
            with self.assertRaises(ResearchError):fn()
        self.assertEqual(self.reviews.get('owner',r['id'])['snapshot']['nodes'][0]['title'],'调研结论')
    def test_ownership_no_admin_bypass(self):
        r=self.submit()
        self.assertEqual(self.reviews.listing('admin'),[])
        for fn in (lambda:self.reviews.info('admin',self.pid),lambda:self.reviews.get('admin',r['id']),lambda:self.reviews.act('admin',r['id'],{'action':'draft','revision':0,'minutes':{}})):
            with self.assertRaises(ReviewError) as e:fn()
            self.assertEqual(e.exception.status,404)
    def test_transfer_atomic_unique_blank_and_source(self):
        f=self.final()
        with self.assertRaises(ReviewError):self.decide(f,disposition='planning',factory=False)
        self.assertEqual(self.reviews.get('owner',f['id'])['status'],'pending');self.assertEqual(self.projects.listing('owner'),[])
        self.decide(f,disposition='planning');pid=self.info()['flow']['planning']
        p=self.projects.get('owner',pid);self.assertEqual(p['name'],self.p['name']);self.assertEqual(p['workflow']['version'],'V1.0');self.assertEqual(p['workflow']['flow'],self.pid)
        self.assertEqual(sum(d['applied'] is not None for d in p['dimensions'].values()),0)
        with self.assertRaises(ReviewError):self.decide(f,disposition='planning')
        self.assertEqual(len(self.projects.listing('owner')),1)
        with self.assertRaises(ReviewError):self.reviews.manage('owner',self.pid,{'action':'reopen','revision':self.info()['revision'],'reason':'不可重启'})
    def test_planning_completeness_drafts_excluded_na_and_establishment(self):
        pid=self.planning()
        with self.assertRaises(ReviewError):self.submit(pid=pid)
        self.na(pid);r=self.submit(pid=pid)
        self.assertTrue(all(d['applied'] is None for d in r['snapshot']['dimensions'].values()))
        with self.assertRaises(ProjectError):self.projects.lease('owner',pid,'DIM-03',{'action':'acquire','window':'window-test'})
        self.decide(r);f=self.reviews.get('owner',self.info(pid)['reviews'][0]['id']);self.decide(f,disposition='establish')
        self.assertEqual(self.info(pid)['state'],'established')
        with self.assertRaises(ReviewError):self.reviews.manage('owner',pid,{'action':'reopen','revision':self.info(pid)['revision'],'reason':'不可重启'})
    def test_planning_lease_blocks_submit_and_versions(self):
        pid=self.planning();self.na(pid);lease=self.projects.lease('owner',pid,'DIM-03',{'action':'acquire','window':'window-test'})
        with self.assertRaises(ReviewError):self.submit(pid=pid)
        self.projects.lease('owner',pid,'DIM-03',{'action':'release','window':'window-test','token':lease['token'],'revision':0})
        self.decide(self.submit(pid=pid),'fail');self.assertEqual(self.info(pid)['version'],'V2.0')
        r=self.submit(pid=pid);self.decide(r);f=self.reviews.get('owner',self.info(pid)['reviews'][0]['id']);self.decide(f,'fail');self.assertEqual(self.info(pid)['version'],'V3.0')
    def test_end_reopen_archive_retains_history(self):
        f=self.final();self.decide(f,disposition='end');self.assertEqual(self.info()['state'],'ended')
        for action in ('archive','unarchive'):
            self.reviews.manage('owner',self.pid,{'action':action,'revision':self.info()['revision']})
            self.assertEqual(self.info()['state'],'ended')
        self.reviews.manage('owner',self.pid,{'action':'reopen','reason':'补充调研','revision':self.info()['revision']})
        self.assertEqual(self.info()['version'],'V2.0');self.assertEqual(self.info()['entries'],['internal']);self.assertEqual(len(self.info()['reviews']),2)
    def test_snapshot_files_independent_of_source_and_owner_protected(self):
        f=self.research.upload('owner',self.nid,'immutable.txt','text/plain',b'fixed snapshot bytes')
        self.research.write('owner',self.nid,{'title':'附件','revision':1,'key':'research-save-file','content':{'type':'doc','content':[{'type':'attachment','attrs':{'src':f"/api/files/{f['id']}/immutable.txt",'name':'immutable.txt'}}]}})
        r=self.submit();self.assertIn('/reviews/materials/',json.dumps(r['snapshot']))
        self.assertEqual(self.reviews.file('owner',r['material'],f['id'])['payload'],b'fixed snapshot bytes')
        with self.assertRaises(ReviewError):self.reviews.file('admin',r['material'],f['id'])
    def test_stale_material_revisions_and_empty_research(self):
        with self.assertRaises(ReviewError):self.reviews.submit('owner',self.pid,{'revision':0,'level':'internal','ready':True,'projectRevision':1,'nodes':{self.nid:0}})
        p=self.research.create('owner',{'name':'空正文','type':'system','standardFlow':True})
        with self.assertRaises(ReviewError):self.submit(pid=p['id'])
    def test_parallel_confirm_exactly_one_next_review(self):
        r=self.submit();results=[]
        def work():
            try:self.decide(r);results.append('ok')
            except ReviewError:results.append('conflict')
        ts=[threading.Thread(target=work) for _ in range(2)]
        for t in ts:t.start()
        for t in ts:t.join()
        self.assertCountEqual(results,['ok','conflict']);self.assertEqual(len(self.info()['reviews']),2)
    def test_planning_snapshot_uses_applied_not_unapplied_draft(self):
        from project_content import validate
        pid=self.planning();self.na(pid)
        self.reviews.manage('owner',pid,{'action':'na','dim':'DIM-03','reason':'','revision':self.info(pid)['revision']})
        lease=self.projects.lease('owner',pid,'DIM-03',{'action':'acquire','window':'window-test'})
        value={'format':'v5','rows':[{'id':'cert-1','name':'正式资质','grade':'待核实','expiry':'待核实','owned':'待核实','difficulty':'待核实','barrier':'待核实'}]}
        base={'window':'window-test','token':lease['token'],'revision':0,'key':'review-plan-apply','action':'apply','content':value}
        self.projects.write('owner',pid,'DIM-03',base,validate)
        draft=copy.deepcopy(value);draft['rows'][0]['name']='未应用草稿'
        self.projects.write('owner',pid,'DIM-03',{**base,'revision':1,'key':'review-plan-draft','action':'draft','content':draft},validate)
        self.projects.lease('owner',pid,'DIM-03',{'action':'release','window':'window-test','token':lease['token'],'revision':2})
        r=self.submit(pid=pid)
        self.assertEqual(r['snapshot']['dimensions']['DIM-03']['applied'],value)
        self.decide(r);self.decide(self.reviews.get('owner',self.info(pid)['reviews'][0]['id']),disposition='end')
        self.reviews.manage('owner',pid,{'action':'reopen','reason':'新一轮企划','revision':self.info(pid)['revision']})
        self.assertEqual(self.info(pid)['version'],'V2.0');self.assertEqual(self.info(pid)['entries'],['internal'])
        self.assertEqual(self.reviews.get('owner',r['id'])['snapshot']['dimensions']['DIM-03']['applied'],value)

    def test_old_independent_project_not_automatically_enrolled(self):
        old=self.research.create('owner',{'name':'历史独立调研'})
        self.assertIsNone(old['workflow'])
        with self.assertRaises(ReviewError):self.reviews.info('owner',old['id'])
        self.research.manage('owner',old['id'],{'action':'delete','revision':0})

class ReviewHttpTests(unittest.TestCase):
    setUp=test_backend.BackendTests.setUp
    tearDown=test_backend.BackendTests.tearDown
    req=test_backend.BackendTests.req
    def test_live_identity_origin_and_scope(self):
        base='/platform/v2/reviews'
        self.assertEqual(self.req(base,token=False)[0],401)
        self.assertEqual(self.req(base)[0],200)
        self.assertEqual(self.req(base+'/subjects/x/submit','POST',{},origin=False)[0],403)
        current=self.identity.current(self.token)
        with patch.object(self.identity,'current',return_value={**current,'modules':['ai']}):self.assertEqual(self.req(base)[0],403)
        self.assertEqual(self.req('/platform/v2/planning-projects','POST',{'name':'新企划','type':'single'})[0],409)
    def test_new_research_has_flow_and_round_trip_review(self):
        code,raw,_=self.req('/platform/v2/research/projects','POST',{'name':'合成接口调研','type':'system'});self.assertEqual(code,201,raw)
        p=json.loads(raw);self.assertEqual(p['workflow']['version'],'V1.0')
        owner=self.identity.current(self.token)['id'];store=self.server.research
        tree=store.structure(owner,p['id'],{'action':'create','title':'结论','parent':None,'revision':0});n=tree['nodes'][0]
        store.write(owner,n['id'],{'revision':0,'key':'http-node-save','title':'结论','content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':'合成接口正文'}]}]}})
        current=store.get(owner,p['id'])
        code,raw,_=self.req('/platform/v2/reviews/subjects/'+p['id']+'/submit','POST',{'revision':0,'level':'internal','ready':True,'projectRevision':current['revision'],'nodes':{node['id']:node['revision'] for node in current['nodes']}});self.assertEqual(code,201,raw)
        r=json.loads(raw)
        self.assertEqual(self.req('/platform/v2/reviews/'+r['id'])[0],200)
        self.assertEqual(self.req('/platform/v2/research/nodes/'+n['id'],'POST',{'key':'http-blocked-key','revision':1})[0],409)
        code,raw,_=self.req('/platform/v2/reviews/'+r['id'],'POST',{'action':'confirm','revision':0,'minutes':{'date':'2026-11-23','attendees':'负责人','body':'接口纪要','outcome':'pass','disposition':'final'}});self.assertEqual(code,200,raw)
        done=json.loads(raw);self.assertEqual(self.req('/platform/v2/reviews/'+r['id'],'POST',{'action':'withdraw','revision':done['revision']})[0],409)
        value={**done['minutes'],'body':'接口纪要修订'}
        code,raw,_=self.req('/platform/v2/reviews/'+r['id'],'POST',{'action':'edit','revision':done['revision'],'minutes':value});self.assertEqual(code,200,raw)
        updated=json.loads(raw);record=next(h for h in updated['history'] if h['id']==r['id'])['edits'][0]
        self.assertEqual(record['actor_name'],self.identity.current(self.token)['name']);self.assertEqual(record['before'],done['minutes']);self.assertEqual(record['after'],value)
        self.assertEqual(self.req('/platform/v2/reviews/'+r['id'],'POST',{'action':'edit','revision':done['revision'],'minutes':value})[0],409)
        self.assertEqual(self.req('/platform/v2/reviews/'+r['id'],'POST',{'action':'edit','revision':updated['revision'],'minutes':value},origin=False)[0],403)
        self.assertEqual(self.req('/platform/v2/reviews/'+r['id'],'POST',{'action':'edit','revision':updated['revision'],'minutes':value},token=False)[0],401)
        self.assertEqual(len(json.loads(self.req('/platform/v2/reviews')[1])['items']),1)
        scoped='/platform/v2/reviews?project='+p['id']+'&version=1.0'
        code,raw,_=self.req(scoped);self.assertEqual(code,200)
        self.assertEqual(json.loads(raw)['items'][0]['level'],'final')
        self.assertEqual(self.req('/platform/v2/reviews?version=1.0')[0],422)
        self.assertEqual(self.req(scoped.replace('1.0','bad'))[0],422)
        self.assertEqual(self.req(scoped.replace('1.0','1.2.3'))[0],422)
        self.assertEqual(json.loads(self.req(scoped.replace('1.0','9.0'))[1])['items'],[])


if __name__=='__main__':unittest.main()
