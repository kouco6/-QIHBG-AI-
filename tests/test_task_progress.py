"""Synthetic workflow tests; no real users or model execution."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import test_reviews as fixtures
from task_progress import Progress
from reviews import ReviewError

class ProgressTests(fixtures.ReviewsStorageTests):
    def setUp(self):
        super().setUp();self.progress=Progress(self.reviews)
    def row(self):return self.progress.detail('owner',self.pid)
    def plan(self,due,row=None):
        r=row or self.row()
        return self.progress.plan('owner',self.pid,{'revision':r['subject']['revision'],'stage':r['stage'],'planRevision':r['planRevision'],'due':due},'合成人员')
    def test_plan_is_audited_and_does_not_change_workflow(self):
        before=self.info();r=self.plan('2026-01-01');self.assertEqual(r['timing'],'overdue');self.assertEqual(self.info(),before)
        self.assertEqual(r['events'][0]['body']['actorName'],'合成人员');self.assertEqual(self.plan('2026-01-01')['planRevision'],1)
        self.assertIsNone(self.plan(None)['due'])
    def test_old_plan_conflict_and_bad_dates(self):
        old=self.row();self.plan('2026-01-01')
        with self.assertRaises(ReviewError):self.plan(None,old)
        for value in ('2026-02-30','2026-1-01','bad',123):
            with self.assertRaises(ReviewError):self.plan(value)
    def test_stage_change_clears_current_plan_and_rejects_stale_write(self):
        old=self.plan('2026-01-01');r=self.submit();current=self.row()
        self.assertIsNone(current['due']);self.assertNotEqual(current['stage'],old['stage'])
        with self.assertRaises(ReviewError):self.plan(None,old)
        self.reviews.act('owner',r['id'],{'action':'draft','revision':r['revision'],'minutes':{'body':'纪要草稿'}})
        self.assertEqual(self.row()['since'],current['since'])
    def test_flow_uses_unique_planning_subject_and_keeps_research_history(self):
        self.plan('2026-01-01');pid=self.planning();r=self.row()
        self.assertEqual(r['subject']['project'],pid);self.assertEqual(len(r['subjects']),2)
        self.assertEqual(len(self.progress.listing('owner')),1);self.assertEqual(r['ready'],0)
        self.assertTrue(any(e['action']=='plan' for e in r['events']))
    def test_foreign_owner_and_independent_records_excluded(self):
        self.research.create('owner',{'name':'历史独立调研','standardFlow':False})
        self.assertEqual(self.progress.listing('other'),[])
        with self.assertRaises(ReviewError):self.progress.detail('other',self.pid)
        self.assertEqual(len(self.progress.listing('owner')),1)
    def test_ended_and_archived_plan_protection(self):
        r=self.final();self.decide(r,disposition='end');self.assertEqual(self.row()['timing'],'finished')
        with self.assertRaises(ReviewError):self.plan('2026-01-01')
        self.reviews.manage('owner',self.pid,{'action':'reopen','reason':'合成重启','revision':self.info()['revision']})
        self.assertEqual(self.row()['timing'],'unset')
        self.reviews.manage('owner',self.pid,{'action':'archive','revision':self.info()['revision']})
        with self.assertRaises(ReviewError):self.plan('2026-01-01')
