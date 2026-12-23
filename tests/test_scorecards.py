import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import test_backend
from scorecards import Scorecards, blank
from scorecard_document import ScorecardError
from scorecards_http import PREFIX


def body(**data):
    return dict(requestId=uuid4().hex, **data)


class ScorecardTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'competitor-scorecard.sqlite3'
        self.db = Scorecards(self.path)
        self.create = body(name='隔离样本', mode='single')
        self.pid = self.db.write('a', 'create', self.create)['id']

    def change(self, action, revision=1, version=None, **fields):
        return self.db.write('a', action, body(revision=revision, **fields), self.pid, version)

    def test_retry_and_concurrency(self):
        self.assertEqual(self.db.write('a', 'create', self.create)['id'], self.pid)
        with self.assertRaises(ScorecardError):
            self.db.write('a', 'create', dict(self.create, name='其他'))
        def submit(i):
            try:
                return self.change('rename', name=str(i))['revision']
            except ScorecardError as e:
                return e.status
        with ThreadPoolExecutor(2) as executor:
            self.assertCountEqual(executor.map(submit, range(2)), [2, 409])
        self.assertEqual(len(self.db.read('a', self.pid, True)['items']), 2)

    def test_reader_snapshot_does_not_block_writer(self):
        with self.db.connection() as reader:
            self.assertEqual(reader.execute("PRAGMA journal_mode").fetchone()[0], "wal")
            self.assertGreaterEqual(reader.execute("PRAGMA busy_timeout").fetchone()[0], 15000)
            self.assertEqual(self.db.project(reader, "a", self.pid)["revision"], 1)
            self.change("rename", name="并发更新")
            self.assertEqual(self.db.project(reader, "a", self.pid)["revision"], 1)
        self.assertEqual(self.db.read("a", self.pid)["revision"], 2)

    def test_validation_and_rollback(self):
        doc = blank('system')
        doc['system']['sections'][0]['rows'] = [dict(id='x')]
        for data in (dict(document=doc), dict(document=blank('other')), dict(document={}, owner='other')):
            with self.assertRaises(ScorecardError):
                self.change('save', **data)
        with self.db.connection(True) as db:
            db.execute("CREATE TRIGGER fail BEFORE INSERT ON scorecard_operations BEGIN SELECT RAISE(ABORT,'rollback'); END")
        with self.assertRaises(sqlite3.Error):
            self.change('rename', name='不能写入')
        self.assertEqual(self.db.read('a', self.pid)['revision'], 1)

    def test_history_copy_recycle_and_backup(self):
        doc = blank('system')
        vendor = uuid4().hex
        doc['system']['vendors'].append(dict(id=vendor, name='我方', model='', ours=True))
        doc['system']['sections'][0]['rows'].append(dict(
            id=uuid4().hex, name='通道', kind='性能', unit='路', category='控标', parent=None,
            rule='越大越好', low=0, high=16, cells={vendor:dict(value=0, score=None, note='样本')}))
        self.change('snapshot', document=doc)
        for structure in (True, False):
            pid = self.change('copy', 2, name='副本', structure=structure)['id']
            group = self.db.read('a', pid)['document']['system']
            self.assertEqual(len(group['vendors']), int(not structure))
            self.assertEqual(bool(group['sections'][0]['rows'][0]['cells']), not structure)
        self.change('trash', 2)
        with self.assertRaises(ScorecardError):
            self.db.read('a', self.pid)
        self.change('restore', 3)
        self.change('revert', 4, 1)
        self.assertEqual(self.db.read('a', self.pid)['mode'], 'single')
        with self.db.connection() as source, sqlite3.connect(self.path.with_suffix('.bak')) as target:
            source.backup(target)
            self.assertEqual(target.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
            self.assertFalse(target.execute('PRAGMA foreign_key_check').fetchall())
        target.close()
        reopened = Scorecards(self.path.with_suffix('.bak'))
        self.assertEqual(reopened.read('a', self.pid, version=2)['document'], doc)
        self.assertEqual(reopened.read('a', self.pid)['revision'], 5)


class ScorecardHttpTests(unittest.TestCase):
    setUp = test_backend.BackendTests.setUp
    tearDown = test_backend.BackendTests.tearDown
    req = test_backend.BackendTests.req

    def test_scope(self):
        self.assertEqual(self.req(PREFIX, token=False)[0], 401)
        create = body(name='测试', mode='system')
        self.assertEqual(self.req(PREFIX, 'POST', create, origin=False)[0], 403)
        code, raw, _ = self.req(PREFIX, 'POST', create)
        self.assertEqual(code, 201)
        url = PREFIX + '/' + json.loads(raw)['id']
        other = dict(id='other', role='admin', modules=['bg'], must_change_password=False)
        for account in (dict(other, modules=[]), dict(other, must_change_password=True)):
            with patch.object(self.identity, 'current', return_value=account):
                self.assertEqual(self.req(url)[0], 403)
        with patch.object(self.identity, 'current', return_value=other):
            self.assertEqual(json.loads(self.req(PREFIX)[1])['items'], [])
            for suffix in ('', '/revisions', '/revisions/1'):
                self.assertEqual(self.req(url + suffix)[0], 404)
            self.assertEqual(self.req(url, 'DELETE', body(revision=1))[0], 404)
        self.assertEqual(self.req(url, 'PATCH', body(document=blank('single'), revision=True))[0], 409)
        self.assertEqual(self.req(url, 'PATCH', body(document=blank('single'), revision=1))[0], 200)
        self.assertEqual(self.req(url + '/revisions/1/restore', 'POST', body(revision=2))[0], 200)
        self.assertEqual(self.req(url, 'DELETE', body(revision=3))[0], 200)
        self.assertEqual(self.req(url + '/restore', 'POST', body(revision=4))[0], 200)
        self.assertEqual(json.loads(self.req(url)[1])['revision'], 5)
