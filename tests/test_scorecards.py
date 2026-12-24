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

    def test_images_atomic_import_copy_history_and_limits(self):
        import base64
        image = 'data:image/png;base64,' + base64.b64encode(
            bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c02'
                          '0000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082')).decode()
        doc = blank('single')
        vid = uuid4().hex
        doc['single']['vendors'] = [dict(id=vid, name='厂商', model='', ours=True, logo=image, width=320)]
        section = doc['single']['sections'][0]
        section.update(profiles={vid: dict(image=image, cost='受限')}, levels={'性能': [1, 3]})
        request = body(name='导入', document=doc)
        result = self.db.write('a', 'import', request)
        self.assertEqual(result, self.db.write('a', 'import', request))
        self.change('import', document=dict(doc, system=self.db.read('a', self.pid)['document']['system']))
        with self.db.connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM scorecard_assets WHERE project=?',
                                        (self.pid,)).fetchone()[0], 1)
        for structure in (False, True):
            pid = self.change('copy', 2, name='副本', structure=structure)['id']
            part = self.db.read('a', pid)['document']['single']
            self.assertEqual(bool(part['sections'][0].get('profiles')), not structure)
            if not structure:
                self.assertEqual(part, doc['single'])
            with self.assertRaises(ScorecardError):
                self.db.read('b', pid)
        with self.assertRaises(ScorecardError):
            self.change('import', 2, document=doc)
        for field, bad in [('profiles', {vid: {'image': 'data:image/png;base64,AAAA'}}),
                           ('levels', {'性能': [6]}), ('levels', {'功能': []}), ('profiles', {'bad': {}})]:
            original = section[field]
            section[field] = bad
            with self.assertRaises(ScorecardError):
                self.change('save', 2, document=doc)
            section[field] = original
        self.change('save', 2, document=blank('system'))
        self.change('revert', 3, 2)
        self.assertEqual(self.db.read('a', self.pid)['document']['single'], doc['single'])

    def test_jpeg_padding_format_and_combined_image_budget(self):
        import base64
        jpeg = b'\xff\xd8\xff\xe0\x00\x02\xff\xd9\0\0'
        logo = 'data:image/jpeg;base64,' + base64.b64encode(jpeg).decode()
        doc = blank('single')
        for mode in ('single', 'system'):
            doc[mode]['vendors'] = [dict(id=uuid4().hex, name=mode, model='', ours=True, logo=logo)]
        with patch('scorecard_assets.TOTAL_LIMIT', 2 * len(jpeg) - 1):
            with self.assertRaises(ScorecardError) as error:
                self.change('save', document=doc)
            self.assertEqual(error.exception.status, 413)
        for bad in (logo.replace('jpeg', 'png'), 'data:image/jpeg;base64,/9j/AA=='):
            doc['single']['vendors'][0]['logo'] = bad
            with self.assertRaises(ScorecardError):
                self.change('save', document=doc)
        doc['single']['vendors'][0]['logo'] = logo
        with patch('scorecard_assets.TOTAL_LIMIT', 2 * len(jpeg)):
            self.change('save', document=doc)
        saved = self.db.read('a', self.pid)
        self.assertEqual(saved['revision'], 2)
        self.assertEqual(saved['document'], doc)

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

    def test_personal_example_concurrency_copy_and_reset(self):
        first = body()
        with ThreadPoolExecutor(max_workers=4) as pool:
            ids = list(pool.map(lambda data: self.db.write('a', 'example', data)['id'],
                                [first, first, body(), body()]))
        self.assertEqual(len(set(ids)), 1)
        pid = ids[0]
        example = self.db.read('a', pid)
        self.assertTrue(example['example'])
        self.assertEqual((example['vendors'], example['metrics']), (5, 70))
        doc = example['document']
        self.assertEqual(len(doc['system']['sections']), 3)
        self.assertEqual(len(doc['single']['sections'][0]['profiles']), 5)
        doc['weights']['控标'] = 7
        self.db.write('a', 'save', body(document=doc, revision=1), pid)
        self.assertEqual(self.db.write('a', 'example', body()), dict(id=pid, revision=2))
        with self.assertRaises(ScorecardError):
            self.db.write('a', 'trash', body(revision=1), pid)
        self.assertEqual(self.db.read('a', pid)['document'], doc)
        copy = self.db.write('a', 'copy', body(name=example['name'], structure=False, revision=2), pid)['id']
        self.assertFalse(self.db.read('a', copy)['example'])
        other = self.db.write('b', 'example', first)['id']
        self.assertNotEqual(pid, other)
        with self.assertRaises(ScorecardError):
            self.db.write('b', 'trash', body(revision=2), pid)
        self.db.write('a', 'trash', body(revision=2), pid)
        self.assertEqual({r['id'] for r in self.db.listing('a')}, {copy, self.pid})
        with self.assertRaises(ScorecardError):
            self.db.write('a', 'restore', body(revision=3), pid)
        with self.assertRaises(ScorecardError):
            self.db.write('a', 'example', first)
        fresh = self.db.write('a', 'example', body())['id']
        self.assertNotEqual(pid, fresh)
        self.assertEqual(self.db.read('a', fresh)['document']['weights']['控标'], 5)
        self.assertEqual(self.db.read('a', copy)['document'], doc)
        self.assertEqual(self.db.read('b', other)['revision'], 1)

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

    def test_example_requires_current_account_and_permission(self):
        owner = self.identity.current(self.token)['id']
        data = body(action='example', accountId=owner)
        self.assertEqual(self.req(PREFIX, 'POST', data, token=False)[0], 401)
        self.assertEqual(self.req(PREFIX, 'POST', dict(data, accountId='other'))[0], 403)
        self.assertEqual(self.req(PREFIX, 'POST', dict(data, document={}))[0], 422)
        with patch.object(self.identity, 'current', return_value=dict(id=owner, modules=[])):
            self.assertEqual(self.req(PREFIX, 'POST', data)[0], 403)
        with patch('scorecards.soundcard', side_effect=OSError):
            self.assertEqual(self.req(PREFIX, 'POST', data)[0], 503)
        self.assertEqual(json.loads(self.req(PREFIX)[1])['items'], [])
        self.assertEqual(self.req(PREFIX, 'POST', data)[0], 201)
        self.assertTrue(json.loads(self.req(PREFIX)[1])['items'][0]['example'])

    def test_scope(self):
        self.assertEqual(self.req(PREFIX, token=False)[0], 401)
        create = body(name='测试', mode='system')
        self.assertEqual(self.req(PREFIX, 'POST', create, origin=False)[0], 403)
        code, raw, _ = self.req(PREFIX, 'POST', create)
        self.assertEqual(code, 201)
        url = PREFIX + '/' + json.loads(raw)['id']
        incoming = body(name='文件', action='import', document=blank('system'))
        code, result, _ = self.req(PREFIX, 'POST', incoming)
        self.assertEqual(code, 201)
        target = PREFIX + '/' + json.loads(result)['id']
        payload = body(revision=1, action='import', document=incoming['document'])
        self.assertEqual(self.req(target, 'PATCH', payload)[0], 200)
        self.assertEqual(self.req(target, 'PATCH', dict(payload, requestId=uuid4().hex))[0], 409)
        other = dict(id='other', role='admin', modules=['bg'], must_change_password=False)
        for account in (dict(other, modules=[]), dict(other, must_change_password=True)):
            with patch.object(self.identity, 'current', return_value=account):
                self.assertEqual(self.req(url)[0], 403)
        with patch.object(self.identity, 'current', return_value=other):
            self.assertEqual(json.loads(self.req(PREFIX)[1])['items'], [])
            for suffix in ('', '/revisions', '/revisions/1'):
                self.assertEqual(self.req(url + suffix)[0], 404)
            self.assertEqual(self.req(url, 'DELETE', body(revision=1))[0], 404)
            self.assertEqual(self.req(target, 'PATCH', dict(payload, requestId=uuid4().hex))[0], 404)
        self.assertEqual(self.req(url, 'PATCH', body(document=blank('single'), revision=True))[0], 409)
        self.assertEqual(self.req(url, 'PATCH', body(document=blank('single'), revision=1))[0], 200)
        self.assertEqual(self.req(url + '/revisions/1/restore', 'POST', body(revision=2))[0], 200)
        self.assertEqual(self.req(url, 'DELETE', body(revision=3))[0], 200)
        self.assertEqual(self.req(url + '/restore', 'POST', body(revision=4))[0], 200)
        self.assertEqual(json.loads(self.req(url)[1])['revision'], 5)
