"""New protocol tests use only temporary synthetic storage; historical fixtures stay legacy."""
import json
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import test_reviews as fixtures
from unified_tasks import Tasks
from task_progress import Progress
from reviews import Reviews,ReviewError
from research import Research,ResearchError
from planning_projects import Projects,ProjectError
from project_content import blank_content

class UnifiedTaskTests(unittest.TestCase):
    factory=fixtures.ReviewsStorageTests.factory
    info=fixtures.ReviewsStorageTests.info
    submit=fixtures.ReviewsStorageTests.submit
    minutes=fixtures.ReviewsStorageTests.minutes
    decide=fixtures.ReviewsStorageTests.decide
    na=fixtures.ReviewsStorageTests.na
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.data=Path(self.tmp.name)
        self.reviews=Reviews(self.data);self.tasks=Tasks(self.reviews);self.progress=Progress(self.reviews)
        self.research=Research(self.data/'research.sqlite3');self.projects=Projects(self.data/'planning-projects.sqlite3')
        self.samples={f'DIM-{i:02}':json.loads((fixtures.ROOT/f'baseline/samples/dim{i:02}.json').read_text()) for i in range(1,13)}
        self.pid=self.create('research');self.nid=self.research.get('owner',self.pid)['nodes'][0]['id'];self.write('初始正文')
    def create(self,kind):return self.tasks.create('owner',{'name':'合成独立'+kind,'type':'single','kind':kind},self.factory)['project']
    def write(self,text):
        n=self.research.get('owner',self.pid)['nodes'][0]
        return self.research.write('owner',n['id'],{'revision':n['revision'],'key':secrets.token_hex(16),'title':n['title'],'content':{'type':'doc','content':[{'type':'paragraph','content':[{'type':'text','text':text}]}]}})
    def manage(self,action,pid=None,**kwargs):
        pid=pid or self.pid
        return self.tasks.manage('owner',pid,{'action':action,'revision':self.info(pid)['revision'],**kwargs})
    def final(self):
        self.manage('artifact',artifact='document');r=self.submit();self.decide(r);return self.reviews.get('owner',self.info()['reviews'][0]['id'])
    def complete(self):return self.decide(self.final(),disposition='end')
    def test_independent_creation_and_owner_boundary(self):
        pid=self.create('planning');self.assertEqual(self.info(pid)['version'],'V1.0');self.assertEqual(self.info(pid)['entries'],['internal'])
        self.assertEqual(len(self.progress.listing('owner')),2);self.assertEqual(self.progress.listing('stranger'),[])
        self.assertIsNone(self.info(pid)['task']['link']);self.assertEqual(self.projects.get('owner',pid)['name'],'合成独立planning')
        with self.assertRaises(ReviewError):self.tasks.manage('stranger',pid,{'action':'pause','revision':0})
    def test_review_remains_live_and_withdraw_does_not_bump_version(self):
        r=self.submit();self.assertEqual(r['material'],'');self.write('评审时修改')
        self.assertIn('评审时修改',json.dumps(self.reviews.get('owner',r['id'])['snapshot'],ensure_ascii=False))
        self.reviews.act('owner',r['id'],{'action':'withdraw','revision':r['revision']})
        self.assertEqual(self.info()['state'],'content');self.assertEqual(self.info()['version'],'V1.0')
    def test_failed_versions_are_immutable_and_final_must_restart_internal(self):
        r=self.submit();self.decide(r,'fail');self.write('下一次内容')
        old=self.reviews.get('owner',r['id']);self.assertIn('初始正文',json.dumps(old['snapshot'],ensure_ascii=False));self.assertFalse(old['liveMaterial'])
        f=self.final();self.decide(f,'fail');self.assertEqual(self.info()['version'],'V3.0');self.assertEqual(self.info()['entries'],['internal'])
        with self.assertRaises(ReviewError):self.submit('final')
    def test_rejection_without_remediation_keeps_version_rules(self):
        for level,version in [('internal','V2.0'),('final','V3.0')]:
            r=self.submit() if level=='internal' else self.final()
            minutes=self.minutes('fail');minutes.pop('remediation')
            done=self.reviews.act('owner',r['id'],{'action':'confirm','revision':r['revision'],'minutes':minutes})
            self.assertEqual(done['minutes']['remediation'],'');self.assertEqual(self.info()['version'],version)
            self.assertEqual(self.info()['state'],'content')
            self.assertFalse(self.reviews.get('owner',r['id'])['liveMaterial'])
    def test_research_default_output_advances_without_extra_save(self):
        self.assertEqual(self.info()['task']['artifact'],'document')
        r=self.submit();self.decide(r)
        self.assertEqual(self.info()['state'],'final')
        self.assertEqual(self.info()['version'],'V1.0')
        with self.assertRaises(ReviewError):self.manage('artifact',artifact='document')
        with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'withdraw','revision':0})

    def test_planning_still_requires_explicit_output(self):
        pid=self.create('planning');self.na(pid);r=self.submit(pid=pid)
        with self.assertRaises(ReviewError):self.decide(r)
        self.assertEqual(self.info(pid)['state'],'internal')
        self.manage('artifact',pid,artifact='document');self.decide(r)
        self.assertEqual(self.info(pid)['state'],'final')

    def test_publish_then_reopen_preserves_output_and_locks_old_minutes(self):
        r=self.complete();pub=self.tasks.publications('owner')[0]
        self.assertEqual(self.info()['state'],'ended')
        for action in ('delete','reopen'):
            with self.assertRaises(ReviewError):self.manage(action,confirmation=self.pid)
        with self.assertRaises(ResearchError):self.write('不能改')
        with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':{**r['minutes'],'body':'不能改'}})
        self.manage('reopen_request',reason='市场变化');self.assertEqual(self.info()['version'],'V1.0')
        request=self.tasks.requests()[0];self.tasks.decide('admin',request['id'],{'decision':'approved'})
        self.assertEqual(self.info()['version'],'V2.0');self.write('新轮正文')
        self.assertEqual(self.tasks.publications('owner')[0],pub)
        with self.reviews.db() as db:self.assertIn('初始正文',db.execute('SELECT content FROM wf_materials WHERE id=?',(pub['material'],)).fetchone()[0])
        with self.assertRaises(ReviewError):self.reviews.act('owner',r['id'],{'action':'edit','revision':r['revision'],'minutes':{**r['minutes'],'body':'旧轮不可改'}})
        self.assertEqual(self.info()['task']['round'],2)
    def test_research_transfer_does_not_create_planning(self):
        self.decide(self.final(),disposition='planning');self.assertEqual(self.projects.listing('owner'),[])
        self.assertEqual(len(self.tasks.publications('owner')),1);self.assertEqual(len(self.progress.listing('owner')),1)
    def test_pause_readonly_and_restore_exact_review_and_version(self):
        r=self.submit();self.manage('pause');self.assertEqual(self.info()['state'],'internal')
        for action in (lambda:self.write('暂停写入'),lambda:self.reviews.act('owner',r['id'],{'action':'draft','revision':0,'minutes':{}})):
            with self.assertRaises((ResearchError,ReviewError)):action()
        self.manage('resume');self.assertEqual(self.info()['version'],'V1.0');self.assertEqual(self.info()['state'],'internal');self.assertEqual(len(self.info()['reviews']),1)
    def test_unpublished_delete_recycles_all_history_and_owner_checks(self):
        self.submit();self.manage('pause')
        tables=('wf_subjects','wf_reviews','wf_tasks','research_projects','research_nodes','wf_events','wf_materials')
        with self.reviews.db() as db:before={table:db.execute('SELECT count(*) FROM '+table).fetchone()[0] for table in tables}
        self.manage('delete',confirmation=self.pid)
        self.assertEqual(self.progress.listing('owner'),[])
        with self.reviews.db() as db:
            for table in tables:self.assertEqual(db.execute('SELECT count(*) FROM '+table).fetchone()[0],before[table]+(1 if table=='wf_events' else 0))
            self.assertEqual(db.execute('SELECT project FROM dc_trash').fetchone()[0],self.pid)
    def test_filtered_sort_hidden_slots_preserved_and_conflicts_rejected(self):
        ids=[self.create('research') for _ in range(3)]
        full=self.progress.listing('owner');before=[r['id'] for r in full];tokens=[r['id']+':'+r['placement'] for r in full]
        subset=[before[-1],before[0]]
        result=self.progress.reorder('owner',{'column':'research','ids':subset,'expected':tokens})
        self.assertEqual([r['id'] for r in result],[before[-1],*before[1:-1],before[0]])
        with self.assertRaises(ReviewError):self.progress.reorder('owner',{'column':'research','ids':subset,'expected':tokens})
        self.assertTrue(all(self.info(i)['state']=='content' for i in ids))
    def test_published_link_is_optional_fixed_and_does_not_fill_dimensions(self):
        self.complete();pub=self.tasks.publications('owner')[0];pid=self.create('planning')
        self.manage('link',pid,publication=pub['id']);self.assertEqual(self.info(pid)['task']['link'],pub['id'])
        p=self.projects.get('owner',pid);self.assertTrue(all(d['applied'] is None for d in p['dimensions'].values()))
        with self.assertRaises(ReviewError):self.manage('link',pid,publication='not-published')
    def test_planning_na_count_live_edit_and_complete(self):
        pid=self.create('planning');self.na(pid);self.assertEqual(self.progress.detail('owner',pid)['ready'],12)
        self.manage('artifact',pid,artifact='document');r=self.submit(pid=pid)
        lease=self.projects.lease('owner',pid,'DIM-03',{'action':'acquire','window':'window-test'});self.assertTrue(lease['token'])
        self.projects.lease('owner',pid,'DIM-03',{'action':'release','window':'window-test','token':lease['token'],'revision':0})
        self.decide(r);f=self.reviews.get('owner',self.info(pid)['reviews'][0]['id']);self.decide(f,disposition='end')
        self.assertEqual(len(self.tasks.publications('owner')),1);self.assertEqual(self.progress.group(self.progress.detail('owner',pid)),'done')
    def test_upload_alone_is_valid_research_material(self):
        p=self.create('research');n=self.research.get('owner',p)['nodes'][0]
        with self.assertRaises(ReviewError):self.submit(pid=p)
        self.research.upload('owner',n['id'],'成果.txt','text/plain',b'nonempty artifact');self.submit(pid=p)
    def test_wait_days_exclude_paused_calendar_days(self):
        self.submit();
        with self.reviews.db() as db:
            db.execute("UPDATE wf_events SET created='2026-11-17T16:00:00+00:00' WHERE project=? AND action='created'",(self.pid,))
            db.execute("UPDATE wf_events SET created='2026-11-18T16:00:00+00:00' WHERE project=? AND action='submit'",(self.pid,))
            db.execute("INSERT INTO wf_events VALUES('pause',?,'pause','{}','2026-11-19T16:00:00+00:00')",(self.pid,))
            db.execute("INSERT INTO wf_events VALUES('resume',?,'resume','{}','2026-11-21T16:00:00+00:00')",(self.pid,))
        from datetime import datetime,timezone
        class Now(datetime):
            @classmethod
            def now(cls,tz=None):return datetime(2026,11,23,1,tzinfo=timezone.utc).astimezone(tz)
        with patch('task_progress.datetime',Now):self.assertEqual(self.progress.detail('owner',self.pid)['waitDays'],2)
    def test_rejected_and_duplicate_audit_do_not_create_versions(self):
        self.complete();self.manage('reopen_request',reason='拒绝测试');r=self.tasks.requests()[0]
        self.tasks.decide('admin',r['id'],{'decision':'rejected'})
        with self.assertRaises(ReviewError):self.tasks.decide('admin',r['id'],{'decision':'approved'})
        self.assertEqual(self.info()['version'],'V1.0');self.assertEqual(self.info()['state'],'ended')
    def test_uploaded_final_file_is_frozen_and_owner_protected(self):
        file=self.research.upload('owner',self.nid,'正式成果.txt','text/plain',b'publication bytes')
        self.manage('artifact',artifact=file['id']);r=self.submit();self.decide(r);f=self.reviews.get('owner',self.info()['reviews'][0]['id']);self.decide(f,disposition='end')
        pub=self.tasks.publications('owner')[0]
        self.assertEqual(self.reviews.file('owner',pub['material'],file['id'])['payload'],b'publication bytes')
        with self.assertRaises(ReviewError):self.reviews.file('other',pub['material'],file['id'])
    def test_empty_final_document_rejected_without_partial_publication(self):
        f=self.final();self.write(' ')
        with self.assertRaises(ReviewError):self.decide(f,disposition='end')
        self.assertEqual(self.tasks.publications('owner'),[]);self.assertEqual(self.info()['state'],'final')
        self.assertEqual(self.reviews.get('owner',f['id'])['status'],'pending')
    def test_research_historical_minutes_readonly_immediately_after_rejection(self):
        r=self.decide(self.submit(),'fail')
        for action in ('edit','correct'):
            with self.assertRaises(ReviewError):
                self.reviews.act('owner',r['id'],{'action':action,'revision':r['revision'],'minutes':{**r['minutes'],'body':'历史不可改'},'text':'不可更正'})
        self.assertEqual(self.info()['version'],'V2.0')
        self.assertEqual(self.info()['task']['artifact'],'document')
        self.assertFalse(self.reviews.get('owner',r['id'])['minutesEditable'])
