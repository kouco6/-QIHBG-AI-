"""Synthetic read-only retrospective coverage; never touches live data."""
import hashlib
import json
import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
import test_unified_tasks as fixtures
import test_backend
from work_overview import work_overview, replay


class OverviewTests(unittest.TestCase):
    setUp = fixtures.UnifiedTaskTests.setUp
    factory = fixtures.UnifiedTaskTests.factory
    info = fixtures.UnifiedTaskTests.info
    create = fixtures.UnifiedTaskTests.create
    write = fixtures.UnifiedTaskTests.write
    manage = fixtures.UnifiedTaskTests.manage
    submit = fixtures.UnifiedTaskTests.submit
    minutes = fixtures.UnifiedTaskTests.minutes
    decide = fixtures.UnifiedTaskTests.decide
    final = fixtures.UnifiedTaskTests.final
    complete = fixtures.UnifiedTaskTests.complete

    def test_owner_isolation_publication_versions_and_read_only(self):
        self.complete()
        self.tasks.manage('owner', self.pid, {'action':'reopen_request', 'revision':self.info()['revision'], 'reason':'合成测试重启'})
        rid = self.tasks.requests()[0]['id']
        self.tasks.decide('synthetic-admin', rid, {'decision':'approved'})
        self.complete()
        before = hashlib.sha256((self.data/'research.sqlite3').read_bytes()).hexdigest()
        facts = work_overview(self.data, 'owner')
        self.assertEqual(len(facts['tasks']), 1)
        self.assertEqual([p['version'] for p in facts['publications']], ['V2.0','V1.0'])
        self.assertEqual(facts['tasks'][0]['history'][-1]['stage'], 'done')
        self.assertEqual(facts['tasks'][0]['history'][-1]['version'], 'V2.0')
        self.assertNotIn('初始正文', json.dumps(facts, ensure_ascii=False))
        foreign = work_overview(self.data, 'foreign')
        self.assertEqual(foreign['tasks'], [])
        self.assertEqual(foreign['publications'], [])
        self.assertEqual(before, hashlib.sha256((self.data/'research.sqlite3').read_bytes()).hexdigest())
        self.assertNotIn('owner', facts['tasks'][0])

    def test_real_internal_order_withdraw_rejection_and_pause(self):
        r = self.submit()
        self.reviews.act('owner', r['id'], {'action':'withdraw','revision':r['revision']})
        self.assertEqual(work_overview(self.data,'owner')['tasks'][0]['history'][-1]['stage'], 'research')
        self.assertEqual(work_overview(self.data,'owner')['tasks'][0]['history'][-1]['version'], 'V1.0')
        r = self.submit()
        self.decide(r)
        h = work_overview(self.data,'owner')['tasks'][0]['history']
        self.assertEqual(h[-1]['action'], 'decision')
        self.assertEqual(h[-1]['stage'], 'final')
        self.assertFalse(any(e['stage']=='done' for e in h))
        final = self.reviews.get('owner', self.info()['reviews'][0]['id'])
        self.decide(final,'fail')
        self.manage('pause')
        self.assertEqual(work_overview(self.data,'owner')['tasks'][0]['history'][-1]['stage'],'paused')
        self.manage('resume')
        h = work_overview(self.data,'owner')['tasks'][0]['history']
        self.assertEqual(h[-1]['stage'], 'research')
        self.assertEqual(h[-1]['version'], 'V2.0')
        self.assertFalse(next(x for x in h if x['action']=='pause')['key'])
        self.assertTrue(h[-1]['key'])

    def test_plan_history_and_shanghai_midnight(self):
        events = []
        def event(i, action, body, at):
            events.append({'id':i,'action':action,'body':json.dumps(body),'created':at})
        event('a','created',{'version':'V1.0'},'2026-10-01T15:59:00+00:00')
        event('p','plan',{'stage':'a','before':None,'after':'2026-10-04'},'2026-10-01T16:01:00+00:00')
        event('q','plan',{'stage':'a','before':'2026-10-04','after':'2026-10-08'},'2026-10-05T00:00:00+00:00')
        event('s','submit',{'level':'internal','version':'V1.0'},'2026-10-07T00:00:00+00:00')
        event('z','plan',{'stage':'s','before':None,'after':None},'2026-10-08T00:00:00+00:00')
        h = replay('research', events, {})
        self.assertEqual([e['date'] for e in h[:2]], ['2026-10-01','2026-10-02'])
        self.assertEqual([e['due'] for e in h], [None,'2026-10-04','2026-10-08',None,None])
        self.assertEqual([e['stage'] for e in h],['research','research','research','internal','internal'])

    def test_production_is_separate_and_checks_both_owners(self):
        with sqlite3.connect(self.data/'planning-center.sqlite3') as db:
            db.executemany("INSERT INTO pc_projects(id,name,owner,created,updated) VALUES(?,?,?,'2026-10-01T00:00:00Z','2026-10-01T00:00:00Z')",[('mine','本人成品','owner'),('other','他人成品','foreign')])
            db.executemany("INSERT INTO pc_exports(id,project_id,owner,kind,filename,slide_count,created,file_relpath,size_bytes) VALUES(?,?,?,?,?,?,?,'synthetic/test.pptx',0)",[
                ('e1','mine','owner','generated','test.pptx',12,'2026-10-01T16:00:00Z'),
                ('e2','other','foreign','wps_final','secret.pptx',13,'2026-10-02T16:00:00Z'),
                ('e3','other','owner','generated','mismatch.pptx',14,'2026-10-03T16:00:00Z')])
        facts = work_overview(self.data,'owner')
        self.assertEqual([e['id'] for e in facts['production']],['e1'])
        self.assertEqual(facts['production'][0]['date'],'2026-10-02')
        self.assertEqual(facts['publications'],[])
        self.assertNotIn('file_relpath', facts['production'][0])

    def test_empty_and_incomplete_database(self):
        with tempfile.TemporaryDirectory() as folder:
            data=Path(folder)
            self.assertEqual(work_overview(data,'owner')['tasks'],[])
            self.assertEqual(list(data.iterdir()),[])
            sqlite3.connect(data/'research.sqlite3').close()
            with self.assertRaises(sqlite3.DatabaseError): work_overview(data,'owner')
        facts=work_overview(self.data,'owner',datetime(2026,11,26,16,0,tzinfo=timezone.utc))
        self.assertEqual(facts['today'],'2026-11-27')


class OverviewHTTPTests(unittest.TestCase):
    setUp=test_backend.BackendTests.setUp
    tearDown=test_backend.BackendTests.tearDown
    req=test_backend.BackendTests.req

    def test_live_authority_readonly_and_no_initialization(self):
        path='/platform/v2/work-overview'
        self.assertEqual(self.req(path,token=False)[0],401)
        self.assertEqual(self.req(path,'POST',{})[0],405)
        status,body,_=self.req(path+'?owner=somebody-else')
        self.assertEqual(status,200)
        self.assertEqual(json.loads(body)['tasks'],[])
        self.assertFalse((self.server.settings.data/'research.sqlite3').exists())
        self.assertEqual(self.req(path,'HEAD')[0],200)
        with self.identity.db() as db:
            db.execute("UPDATE account SET role='user',tags='[]' WHERE login='test-admin'")
        self.assertEqual(self.req(path)[0],403)
        with self.identity.db() as db:
            db.execute("UPDATE account SET active=0 WHERE login='test-admin'")
        self.assertEqual(self.req(path)[0],401)
