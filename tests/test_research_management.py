"""Real temporary SQLite coverage for nested research versions and output defaults."""
import json
import secrets
import unittest
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
import test_unified_tasks as fixture
from research_management import ResearchManagement
from research import ResearchError
from reviews import ReviewError


class ResearchManagementTests(unittest.TestCase):
    setUp=fixture.UnifiedTaskTests.setUp
    create=fixture.UnifiedTaskTests.create
    write=fixture.UnifiedTaskTests.write
    manage=fixture.UnifiedTaskTests.manage
    info=fixture.UnifiedTaskTests.info
    factory=fixture.UnifiedTaskTests.factory
    submit=fixture.UnifiedTaskTests.submit
    minutes=fixture.UnifiedTaskTests.minutes
    decide=fixture.UnifiedTaskTests.decide
    final=fixture.UnifiedTaskTests.final
    complete=fixture.UnifiedTaskTests.complete
    na=fixture.UnifiedTaskTests.na

    def test_all_attachments_frozen_even_when_not_inserted_into_body(self):
        original=self.research.upload('owner',self.nid,'未插入正文.txt','text/plain',b'original bytes')
        self.manage('artifact',artifact=original['id'])
        r=self.decide(self.submit(),'fail')
        management=ResearchManagement(self.reviews)
        snapshot=management.version('owner',self.pid,1,0)['content']
        self.assertEqual(snapshot['output'],original['id'])
        self.assertEqual([a['id'] for a in snapshot['attachments']],[original['id']])
        self.assertEqual(self.reviews.file('owner',snapshot['material'],original['id'])['payload'],b'original bytes')
        self.research.upload('owner',self.nid,'下一版.txt','text/plain',b'new bytes')
        self.write('新版本独立正文')
        self.assertEqual(management.version('owner',self.pid,1,0)['content'],snapshot)
        self.assertIn('初始正文',json.dumps(self.reviews.get('owner',r['id'])['snapshot'],ensure_ascii=False))
        self.assertEqual(self.info()['task']['artifact'],'document')
        with self.assertRaises(ReviewError):management.version('other',self.pid,1,0)
        with self.assertRaises(ReviewError):self.reviews.file('other',snapshot['material'],original['id'])

    def test_new_tree_edits_do_not_change_historical_tree(self):
        self.decide(self.submit(),'fail');m=ResearchManagement(self.reviews)
        snapshot=m.version('owner',self.pid,1,0)['content']
        p=self.research.get('owner',self.pid)
        self.research.structure('owner',self.pid,{'action':'create','parent':self.nid,'title':'新子目录','revision':p['revision']})
        p=self.research.get('owner',self.pid)
        self.research.structure('owner',self.pid,{'action':'delete','nodeId':self.nid,'revision':p['revision']})
        self.assertEqual(m.version('owner',self.pid,1,0)['content'],snapshot)
        with self.assertRaises(ReviewError):m.version('owner',self.pid,1,1)

    def test_semantic_sort_and_current_excluded(self):
        for _ in range(11):self.decide(self.submit(),'fail')
        m=ResearchManagement(self.reviews);rows=m.versions('owner',self.pid)
        self.assertEqual([v['major'] for v in rows],list(range(11,0,-1)))
        self.assertTrue(all(v['minor']==0 for v in rows))
        self.assertEqual(self.info()['version'],'V12.0')
        self.assertEqual(m.listing('owner')[0]['history_count'],11)
        self.assertEqual(m.listing('other'),[])
        with self.assertRaises(ReviewError):m.versions('other',self.pid)

    def test_latest_review_for_each_version_and_full_records_preserved(self):
        i=self.submit();self.decide(i);f=self.reviews.get('owner',self.info()['reviews'][0]['id']);self.decide(f,'fail')
        history=ResearchManagement(self.reviews).versions('owner',self.pid)
        self.assertEqual(len(history),1);self.assertEqual(history[0]['review']['id'],f['id'])
        self.assertEqual(history[0]['review']['minutes']['outcome'],'fail')
        self.assertEqual(len(self.reviews.get('owner',f['id'])['history']),2)
        self.assertEqual(self.info()['version'],'V2.0')

    def test_paused_and_legacy_records_are_excluded(self):
        legacy=self.research.create('owner',{'name':'未纳管合成资料'})
        self.research.create('owner',{'name':'历史流程合成资料','standardFlow':True,'type':'single'})
        m=ResearchManagement(self.reviews);self.assertEqual([r['id'] for r in m.listing('owner')],[self.pid])
        self.manage('pause');self.assertEqual(m.listing('owner'),[])
        self.manage('resume');self.assertEqual([r['id'] for r in m.listing('owner')],[self.pid])
        self.assertEqual(self.research.get('owner',legacy['id'])['name'],'未纳管合成资料')

    def test_update_time_includes_file_and_stage_not_minutes_or_plan(self):
        m=ResearchManagement(self.reviews);before=m.listing('owner')[0]['updated']
        self.research.upload('owner',self.nid,'资料.txt','text/plain',b'data')
        self.assertGreater(m.listing('owner')[0]['updated'],before)
        r=self.submit();submitted=m.listing('owner')[0]['updated']
        self.reviews.act('owner',r['id'],{'action':'draft','revision':r['revision'],'minutes':{'body':'草稿修改'}})
        self.assertEqual(m.listing('owner')[0]['updated'],submitted)
        detail=self.progress.detail('owner',self.pid)
        self.progress.plan('owner',self.pid,{'revision':detail['subject']['revision'],'stage':detail['stage'],'planRevision':detail['planRevision'],'due':'2026-12-01'},'合成用户')
        self.assertEqual(m.listing('owner')[0]['updated'],submitted)

    def test_default_output_reject_reset_and_completed_readonly(self):
        self.assertEqual(self.info()['task']['artifact'],'document')
        f=self.final();self.decide(f,'fail')
        self.assertEqual(self.info()['version'],'V2.0');self.assertEqual(self.info()['task']['artifact'],'document')
        self.complete();self.assertEqual(self.info()['version'],'V2.0')
        with self.assertRaises(ResearchError):self.write('已完成不能写')
        with self.assertRaises(ReviewError):self.manage('artifact',artifact='document')

    def test_completed_research_filing_is_reversible_and_independent_of_pause(self):
        self.complete()
        m=ResearchManagement(self.reviews)
        original=self.info();publications=self.tasks.publications('owner')
        history=self.reviews.get('owner',original['reviews'][0]['id'])['history']
        self.assertEqual(m.listing('owner')[0]['library_archived'],0)
        self.manage('archive')
        archived=self.info()
        self.assertEqual(m.listing('owner')[0]['library_archived'],1)
        self.assertEqual(archived['state'],original['state'])
        self.assertEqual(archived['version'],original['version'])
        self.assertEqual(archived['archived'],0)
        self.assertEqual(archived['revision'],original['revision']+1)
        self.assertEqual(self.tasks.publications('owner'),publications)
        self.assertEqual(self.reviews.get('owner',original['reviews'][0]['id'])['history'],history)
        self.assertEqual(len(self.progress.listing('owner')),1)
        with self.assertRaises(ReviewError):self.manage('archive')
        with self.assertRaises(ReviewError):self.tasks.manage('owner',self.pid,{'action':'unarchive','revision':original['revision']})
        with self.assertRaises(ReviewError):self.tasks.manage('stranger',self.pid,{'action':'unarchive','revision':archived['revision']})
        with self.assertRaises(ResearchError):self.write('归档后不能更改已完成成果')
        self.manage('unarchive')
        self.assertEqual(m.listing('owner')[0]['library_archived'],0)
        self.assertEqual(self.tasks.publications('owner'),publications)
        with self.reviews.db() as db:
            actions=[r[0] for r in db.execute("SELECT action FROM wf_events WHERE project=? AND action LIKE 'research_%' ORDER BY rowid",(self.pid,))]
        self.assertEqual(actions,['research_archive','research_unarchive'])

    def test_filing_only_completed_research_and_approved_reopen_restores_listing(self):
        with self.assertRaises(ReviewError):self.manage('archive')
        with self.assertRaises(ReviewError):self.manage('unarchive')
        self.submit()
        with self.assertRaises(ReviewError):self.manage('archive')
        planning=self.create('planning')
        with self.assertRaises(ReviewError):self.manage('archive',pid=planning)
        self.decide(self.reviews.get('owner',self.info()['reviews'][0]['id']))
        self.decide(self.reviews.get('owner',self.info()['reviews'][0]['id']),disposition='end')
        self.manage('archive')
        self.manage('reopen_request',reason='合成归档任务重启核对')
        request=self.tasks.requests()[0]
        self.tasks.decide('admin',request['id'],{'decision':'approved'})
        row=next(r for r in ResearchManagement(self.reviews).listing('owner') if r['id']==self.pid)
        self.assertEqual(row['library_archived'],0)
        self.assertEqual(row['workflow']['state'],'content')
        self.assertEqual(row['workflow']['version'],'V2.0')

    def test_missing_history_never_uses_current_content(self):
        r=self.decide(self.submit(),'fail');self.write('新版本内容不能冒充旧版本')
        with self.reviews.db() as db:db.execute('DELETE FROM wf_business_versions WHERE project=?',(self.pid,))
        with self.assertRaises(ReviewError):self.reviews.get('owner',r['id'])

    def test_external_output_validation_and_revision_conflict(self):
        foreign=self.create('research');node=self.research.get('owner',foreign)['nodes'][0]
        file=self.research.upload('owner',node['id'],'其他任务.txt','text/plain',b'data')
        with self.assertRaises(ReviewError):self.manage('artifact',artifact=file['id'])
        revision=self.info()['revision'];self.manage('artifact',artifact='document')
        with self.assertRaises(ReviewError):self.tasks.manage('owner',self.pid,{'action':'artifact','artifact':'document','revision':revision})

if __name__=='__main__':unittest.main()
