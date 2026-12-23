"""Formal storage and HTTP boundaries on synthetic SQLite copies."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'backend'), str(ROOT / 'scripts')]

from data_control_context import ADMIN, move_to_trash
from research import Research, ResearchError
from research_backup import copy_database, prepare_dossier_copy, verify
from research_management import ResearchManagement
from research_v2 import DossierError, uid, validate
from reviews import ReviewError, Reviews
from task_dossier_schema import TABLES, install
from task_dossiers import TaskDossiers
from task_progress import Progress
from unified_tasks import Tasks


def draft(revision=1, text='第一版', picture=None):
    blocks = [dict(id='p', type='paragraph', text=text)]
    if picture:
        blocks.append(dict(id='g', type='gallery', items=[dict(assetId=picture)]))
    node = dict(id='n', title='总结', parent=None, position=0, flag=False,
                tags=[], sources=[], blocks=blocks)
    return dict(key=uid(), revision=revision, nodes=[node], summary=text)


class Isolated(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.source = Reviews(self.base / 'old')
        self.data = self.base / 'copy'


class UpgradeTests(Isolated):
    def test_no_startup_migration_legacy_backup_and_repetition(self):
        args = dict(key=uid(), type='single', name='新任务')
        with self.assertRaises(ReviewError) as error:
            TaskDossiers(self.source).create('owner', args)
        self.assertEqual(error.exception.status, 503)
        old = Tasks(self.source).create('owner', dict(kind='research', type='single', name='旧任务'))
        legacy = Research(self.source.path)
        nodes = legacy.get('owner', old['project'])['nodes']
        file = legacy.upload('owner', nodes[0]['id'], 'sample.txt', 'text/plain', b'old')
        before = sha256(self.source.path.read_bytes()).digest()
        result = prepare_dossier_copy(self.source.path, self.data)
        self.assertEqual(before, sha256(self.source.path.read_bytes()).digest())
        with self.assertRaises(FileExistsError):
            prepare_dossier_copy(self.source.path, self.data)
        self.assertEqual(verify(self.data / 'before.sqlite3'), verify(self.source.path))
        restored = Reviews(self.data)
        with restored.db() as db:
            install(db)
        self.assertEqual(verify(restored.path), result['counts'])
        self.assertEqual(Research(restored.path).file('owner', file['id'])['payload'], b'old')
        self.assertEqual(Research(restored.path).get('owner', old['project'])['nodes'], nodes)
        with self.assertRaises(ReviewError):
            TaskDossiers(restored).read('owner', old['project'])

    def test_failure_after_first_ddl_leaves_no_partial_upgrade(self):
        import task_dossier_schema as schema
        with patch.object(schema, 'DDL', (schema.DDL[0], 'CREATE TABLE broken(INVALID')):
            with self.assertRaises(sqlite3.Error):
                prepare_dossier_copy(self.source.path, self.data)
            with self.assertRaises(sqlite3.Error):
                with self.source.db() as db:
                    install(db)
        self.assertFalse((self.data / 'research.sqlite3').exists())
        self.assertEqual(verify(self.source.path), verify(self.data / 'before.sqlite3'))
        self.assertNotIn('research_dossiers', verify(self.source.path))


class TaskStorageTests(Isolated):
    def setUp(self):
        super().setUp()
        prepare_dossier_copy(self.source.path, self.data)
        self.reviews = Reviews(self.data)
        self.store = TaskDossiers(self.reviews)
        self.args = dict(type='system', name='正式长卷', key=uid())
        self.pid = self.store.create('owner', self.args)['project']

    def test_library_isolated_from_legacy_paused_and_other_owners(self):
        Tasks(self.reviews).create('owner', dict(kind='research', name='旧任务', type='single'))
        self.store.create('other', self.args)
        legacy = ResearchManagement(self.reviews).listing('owner')
        self.assertEqual([row['name'] for row in legacy], ['旧任务'])
        self.assertEqual([r['id'] for r in self.store.listing('owner')], [self.pid])
        row = self.store.listing('owner')[0]
        self.assertEqual(row['workflow']['engine'], 'dossier')
        self.store.rename('owner', self.pid, dict(key=uid(), name='改名', nameRevision=row['nameRevision']))
        self.assertEqual(self.store.listing('owner')[0]['nameRevision'], row['nameRevision'] + 1)
        Tasks(self.reviews).manage('owner', self.pid, dict(action='pause', revision=row['workflow']['revision']))
        self.assertEqual(self.store.listing('owner'), [])
        self.assertFalse(self.store.read('owner', self.pid)['writable'])

    def test_payload_rejected_before_reading_or_writing(self):
        from http.client import HTTPMessage
        from http_server import Handler
        from research_v2 import BODY, IMAGE
        from task_dossiers_http import handle_dossiers
        from unittest.mock import Mock

        for suffix, header, value, status, hint in (
            ([], 'Content-Length', str(BODY + 1), 413, '8 MiB'),
            (['assets'], 'Content-Length', str(IMAGE + 1), 413, '50 MiB'),
            (['name'], 'Content-Length', '8193', 413, '过大'),
            ([], 'Content-Length', 'invalid', 400, '长度无效'),
            ([], 'Transfer-Encoding', 'chunked', 400, '传输格式'),
        ):
            with self.subTest(header=header, value=value):
                h = Handler.__new__(Handler)
                h.command = 'POST' if suffix == ['assets'] else 'PATCH'
                h.headers = HTTPMessage()
                h.headers['X-Account-Id'] = 'owner'
                h.headers['If-Match'] = '1'
                h.headers[header] = value
                h._error = Mock()
                h.rfile = Mock()
                handle_dossiers(h, self.reviews, {'id': 'owner'}, None, [self.pid, *suffix])
                h.rfile.read.assert_not_called()
                code, message = h._error.call_args.args
                self.assertEqual(code, status)
                self.assertIn(hint, message)
        self.assertEqual(self.current()['revision'], 1)

    def test_plan_is_atomic_and_not_reapplied_on_retry(self):
        request = dict(self.args, key=uid(), due='2027-02-29')
        with self.assertRaises(ReviewError):
            self.store.create('owner', request)
        self.assertEqual(len(self.store.listing('owner')), 1)
        request['due'] = '2027-02-28'
        result = self.store.create('owner', request, '负责人')
        self.assertEqual(result, self.store.create('owner', request))
        row = Progress(self.reviews).detail('owner', result['project'])
        self.assertEqual((row['due'], row['planRevision']), (request['due'], 1))
        self.assertEqual([e['action'] for e in row['events']], ['plan', 'created'])

    def picture(self):
        return self.store.upload('owner', self.pid, 1, 'a.png', 'image/png', b'\x89PNG\r\n\x1a\nbytes')

    def current(self):
        return self.store.read('owner', self.pid)['project']

    def test_one_identity_no_legacy_seed_or_backdoor(self):
        self.assertEqual(self.pid, self.store.create('owner', self.args)['project'])
        with self.assertRaises(DossierError):
            self.store.create('owner', {**self.args, 'type': 'single'})
        rows = Progress(self.reviews).listing('owner')
        self.assertEqual([row['id'] for row in rows], [self.pid])
        self.assertEqual(rows[0]['subject']['engine'], 'dossier')
        self.assertEqual(rows[0]['subject']['version'], 'V1.0')
        self.assertEqual(rows[0]['type'], 'system')
        self.assertEqual(self.current()['nodes'], [])
        validate(self.current())
        old = Research(self.reviews.path)
        self.assertEqual(old.listing('owner'), [])
        with self.assertRaises(ResearchError):
            old.structure('owner', self.pid, dict(action='create', title='旧入口', revision=1))
        self.assertEqual(verify(self.reviews.path)['research_nodes'], 0)
        self.assertFalse((self.data / 'research_v2.sqlite3').exists())

    def test_exception_before_receipt_rolls_back_creation_and_save(self):
        with patch('task_dossiers._record', side_effect=sqlite3.OperationalError):
            with self.assertRaises(sqlite3.OperationalError):
                self.store.create('owner', dict(self.args, key=uid()))
            with self.assertRaises(sqlite3.OperationalError):
                self.store.save('owner', self.pid, draft())
        self.assertEqual(len(Progress(self.reviews).listing('owner')), 1)
        self.assertEqual(self.current()['revision'], 1)
        self.assertEqual(self.current()['nodes'], [])
        self.assertEqual(verify(self.reviews.path)['research_dossier_receipts'], 1)

    def test_two_tabs_exact_retry_and_noop(self):
        def write(item):
            try:
                return self.store.save('owner', self.pid, item)
            except DossierError as exc:
                return exc.status
        changes = [draft(text='甲'), draft(text='乙')]
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(write, changes))
        self.assertEqual(results.count(409), 1)
        index = 1 - results.index(409)
        saved = changes[index]
        self.assertEqual(write(saved), results[index])
        self.assertEqual(write(dict(saved, summary='换内容')), 409)
        self.assertEqual(write(dict(saved, key=uid(), revision=2))['revision'], 2)
        self.assertEqual(self.current()['summary'], saved['summary'])
        self.assertEqual(Progress(self.reviews).listing('owner')[0]['contentUpdated'], self.current()['updated_at'])
        with self.assertRaises(DossierError):
            self.store.save('owner', self.pid, dict(draft(2), name='旧窗口题名'))

    def test_rename_independent_of_content_and_formal_versions(self):
        before = self.current()
        for size in (0, 121):
            with self.assertRaises(ReviewError):
                self.store.rename('owner', self.pid, dict(key=uid(), name='字'*size, nameRevision=1))
        change = dict(key=uid(), name='新'*120, nameRevision=1)
        self.assertEqual(self.store.rename('owner', self.pid, change)['nameRevision'], 2)
        self.assertEqual(self.store.rename('owner', self.pid, change)['nameRevision'], 2)
        self.assertEqual(self.current(), dict(before, name=change['name']))
        with self.assertRaises(DossierError):
            self.store.rename('owner', self.pid, dict(change, key=uid(), name='过时'))
        self.store.save('owner', self.pid, draft())
        self.assertEqual(self.current()['name'], change['name'])
        self.assertEqual(self.store.listing('owner')[0]['name'], change['name'])
        info = self.reviews.info('owner', self.pid)
        self.assertEqual(info['flow']['name'], change['name'])
        self.assertEqual((info['version'], info['revision']), ('V1.0', 0))
        with self.reviews.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM wf_events WHERE action='rename'").fetchone()[0], 1)

    def test_cross_user_cross_project_and_scoped_admin(self):
        image = self.picture()
        other = self.store.create('owner', dict(self.args, key=uid()))['project']
        with self.assertRaises(DossierError):
            self.store.save('owner', other, draft(picture=image['id']))
        with self.assertRaises(DossierError):
            self.store.binary('owner', other, image['id'])
        for operation in (lambda: self.store.read('other', self.pid),
                          lambda: self.store.binary('other', self.pid, image['id']),
                          lambda: self.store.save('other', self.pid, draft()),
                          lambda: self.store.rename('other', self.pid, dict(name='越权', nameRevision=1, key=uid()))):
            with self.assertRaises(ReviewError) as error:
                operation()
            self.assertEqual(error.exception.status, 404)
        token = ADMIN.set(dict(projects=[other]))
        try:
            with self.assertRaises(ReviewError):
                self.current()
        finally:
            ADMIN.reset(token)

    def test_malformed_and_stale_inputs_cannot_overwrite_valid_content(self):
        self.store.save('owner', self.pid, draft())
        previous = self.current()
        invalid = draft(2)
        invalid['nodes'][0]['flag'] = 0
        for body in (invalid, draft(2.0), draft(True), draft('2'), dict(draft(2), owner='new')):
            with self.assertRaises(DossierError):
                self.store.save('owner', self.pid, body)
        with self.assertRaises(DossierError):
            self.picture()
        self.assertEqual(self.current(), previous)

    def test_schema_drift_and_incomplete_backups_are_rejected(self):
        with self.reviews.db() as db:
            db.execute('DROP INDEX research_dossier_timeline')
            db.execute('CREATE INDEX research_dossier_timeline ON research_dossier_history(project)')
        with self.assertRaises(ValueError):
            with self.reviews.db() as db:
                install(db)
        with self.reviews.db() as db:
            db.execute('DROP TABLE research_dossier_history')
        with self.assertRaises(ValueError):
            copy_database(self.reviews.path, self.base / 'bad.sqlite3')
        self.assertFalse((self.base / 'bad.sqlite3').exists())

    def test_pause_review_completion_trash_and_old_requests(self):
        task = Tasks(self.reviews)
        task.manage('owner', self.pid, dict(action='pause', revision=0))
        self.assertFalse(self.store.read('owner', self.pid)['writable'])
        with self.assertRaises(ReviewError):
            self.picture()
        self.store.rename('owner', self.pid, dict(name='暂停改名', key=uid(), nameRevision=1))
        task.manage('owner', self.pid, dict(action='resume', revision=1))
        # Synthetic states test the write gate only. Review transitions have their own suite.
        for revision, state in enumerate(('internal', 'final', 'ended'), start=1):
            with self.reviews.db() as db:
                db.execute('UPDATE wf_subjects SET state=? WHERE project=?', (state, self.pid))
            body = draft(revision, state)
            if state == 'ended':
                with self.assertRaises(ReviewError):
                    self.store.save('owner', self.pid, body)
            else:
                self.store.save('owner', self.pid, body)
        self.store.rename('owner', self.pid, dict(name='完成改名', key=uid(), nameRevision=2))
        with self.reviews.db() as db:
            move_to_trash(db, self.pid, 'owner')
        with self.assertRaises(ReviewError):
            self.current()
        with self.assertRaises(ReviewError):
            self.store.create('owner', self.args)

    def test_asset_backup_history_integrity_and_ledger_filter(self):
        image = self.picture()
        self.assertEqual(self.picture(), image)
        self.assertEqual(self.current()['assets'], [])
        self.store.save('owner', self.pid, draft(picture=image['id']))
        with self.reviews.db() as db:
            db.execute("""INSERT INTO research_dossier_history
                          SELECT project,?,2,'manual','保留',content,checkpoint_at FROM research_dossiers""", (uid(),))
        self.store.save('owner', self.pid, draft(2))
        self.assertEqual(self.current()['assets'], [])
        backup = self.base / 'snapshot.sqlite3'
        copy_database(self.reviews.path, backup)
        counts = verify(backup)
        self.assertEqual(counts['research_dossier_history'], 1)
        restored = self.base / 'restore'
        copy_database(backup, restored / 'research.sqlite3')
        recovered = TaskDossiers(Reviews(restored))
        self.assertEqual(recovered.binary('owner', self.pid, image['id']),
                         self.store.binary('owner', self.pid, image['id']))
        self.assertEqual(recovered.read('owner', self.pid)['project'], self.current())
        with self.reviews.db() as db:
            db.execute('DELETE FROM research_dossier_assets WHERE project=?', (self.pid,))
        with self.assertRaises(ValueError):
            verify(self.reviews.path)
        ledger = self.base / 'ledger.sqlite3'
        with closing(sqlite3.connect(ledger)) as db, db:
            db.execute('CREATE TABLE receipts(project TEXT)')
            db.execute('INSERT INTO receipts VALUES(?)', (self.pid,))
        filtered = self.base / 'filtered.sqlite3'
        copy_database(backup, filtered, ledger)
        after = verify(filtered)
        for table in TABLES:
            self.assertEqual(after[table], 0)
        self.assertEqual(verify(backup), counts)


    def test_sqlite_foreign_keys_and_missing_parent_progress(self):
        with self.reviews.db() as db:
            self.assertEqual(db.execute('PRAGMA foreign_keys').fetchone()[0], 1)
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute('DELETE FROM research_projects WHERE id=?', (self.pid,))
        with closing(sqlite3.connect(self.reviews.path)) as db, db:
            db.execute('PRAGMA foreign_keys=OFF')
            db.execute('DELETE FROM research_projects WHERE id=?', (self.pid,))
        row = Progress(self.reviews).listing('owner')[0]
        self.assertEqual(row['contentUpdated'], row['created'])
        with self.assertRaises(ValueError):
            verify(self.reviews.path)

    def test_legacy_readers_reject_dossier_and_recycle_still_works(self):
        from complete_research_outline import plan, TEMPLATE_ID
        from planning_center import PlanningCenterError
        from unified_tasks import live, freeze_version
        self.store.save('owner', self.pid, draft())
        with self.reviews.db() as db:
            s = self.reviews.owned(db, 'owner', self.pid)
            for call in (lambda: live(self.reviews, db, s), lambda: freeze_version(self.reviews, db, s),
                         lambda: self.reviews.material(db, s, {'ready': True}),
                         lambda: self.reviews.freeze_material(db, s, {}),
                         lambda: Tasks(self.reviews).delete(db, s)):
                with self.assertRaisesRegex(ReviewError, '正式长卷'):
                    call()
            db.execute('UPDATE research_projects SET template_id=? WHERE id=?', (TEMPLATE_ID, self.pid))
            with self.assertRaisesRegex(ValueError, '正式长卷'):
                plan(db, self.pid)
            for table in ('research_nodes', 'wf_materials', 'wf_business_versions'):
                self.assertEqual(db.execute(f'SELECT count(*) FROM {table}').fetchone()[0], 0)
        pc = self.reviews.pc
        with self.assertRaises(PlanningCenterError):
            pc._verify_research_owner('owner', self.pid)
        self.assertEqual(pc.list_owned_research({'id': 'owner'}), [])
        result = Tasks(self.reviews).manage('owner', self.pid, dict(action='delete', revision=0, confirmation=self.pid))
        self.assertTrue(result['recycled'])
        with self.assertRaises(ReviewError):
            self.current()
        self.assertEqual(verify(self.reviews.path)['research_dossiers'], 1)

    def test_project_budget_includes_uncommitted_and_detached_payloads(self):
        data = b'GIF89a' + b'x' * 2048
        def upload(suffix):
            return self.store.upload('owner', self.pid, self.current()['revision'], 'pic.gif', 'image/gif', data + suffix)
        with patch('task_dossiers.TOTAL', 4096):
            first = upload(b'1')
            self.assertEqual(first, upload(b'1'))
            with self.assertRaises(DossierError) as error:
                upload(b'2')
            self.assertEqual(error.exception.status, 413)
            self.store.save('owner', self.pid, draft(picture=first['id']))
            self.store.save('owner', self.pid, draft(2))
            with self.assertRaises(DossierError):
                upload(b'3')
            with self.assertRaises(DossierError):
                self.store.save('owner', self.pid, draft(3, text='字' * 500))
        self.assertEqual(self.current()['revision'], 3)
        self.assertEqual(verify(self.reviews.path)['research_dossier_assets'], 1)

    def test_budget_checks_current_json_and_filename_before_insert(self):
        from research_v2 import asset
        for name in ('../a', 'x\\file', 'z\x00', 'q\r\n', 'a\t.png'):
            with self.assertRaises(DossierError):
                asset(name, 'image/gif', b'GIF89a')
        with self.assertRaises(DossierError):
            asset('test.gif', 'image/gif', b' GIF89a')
        self.assertEqual(asset('test.svg', 'image/svg+xml', b' <svg/>')['size'], 7)
        with patch('task_dossiers.TOTAL', 128), self.assertRaises(DossierError):
            self.picture()
        self.assertEqual(verify(self.reviews.path)['research_dossier_assets'], 0)

    def test_receipts_bounded_and_creation_retry_survives(self):
        with patch('task_dossiers.RECENT_RECEIPTS', 3):
            for i in range(10):
                last = draft(1 if i == 0 else 2)
                result = self.store.save('owner', self.pid, last)
            self.assertEqual(verify(self.reviews.path)['research_dossier_receipts'], 4)
            self.assertEqual(self.store.save('owner', self.pid, last), result)
            self.assertEqual(self.store.create('owner', self.args)['project'], self.pid)

    def test_strict_json_and_chart_numeric_type(self):
        body = draft()
        body['nodes'][0]['blocks'] = [dict(id='c', type='chart', chartType='bar', title='测试',
            xKey='year', series=[dict(key='value', label='数量')], data=[dict(year='2026', value=1)])]
        self.store.save('owner', self.pid, body)
        cell = body['nodes'][0]['blocks'][0]['data'][0]
        for bad in (float('nan'), float('inf'), object()):
            cell['value'] = bad
            with self.assertRaises(DossierError):
                self.store.save('owner', self.pid, dict(body, key=uid(), revision=2))
        cell['value'] = 1.0
        result = self.store.save('owner', self.pid, dict(body, key=uid(), revision=2))
        self.assertEqual(result['revision'], 3)
        self.assertIs(type(self.current()['nodes'][0]['blocks'][0]['data'][0]['value']), float)

    def test_archived_rename_preserves_frozen_record_and_boundary_backup(self):
        from research_v2 import encode
        self.store.save('owner', self.pid, draft())
        before = self.current()
        with self.reviews.db() as db:
            db.execute("""INSERT INTO research_dossier_history
                          SELECT project,?,2,'manual','留存',content,checkpoint_at FROM research_dossiers""", (uid(),))
            db.execute("UPDATE wf_subjects SET state='ended' WHERE project=?", (self.pid,))
            db.execute('INSERT INTO wf_business_versions VALUES(?,1,0,1,?,?)',
                       (self.pid, encode(before), before['updated_at']))
        Tasks(self.reviews).manage('owner', self.pid, dict(action='archive', revision=0))
        with patch('research_v2.BODY', len(encode(before).encode())):
            self.store.rename('owner', self.pid, dict(key=uid(), nameRevision=1, name='新'*120))
            with self.assertRaises(ReviewError):
                self.store.save('owner', self.pid, draft(2))
            copy_database(self.reviews.path, self.base / 'renamed.sqlite3')
        with self.reviews.db() as db:
            frozen = db.execute('SELECT content FROM wf_business_versions WHERE project=?', (self.pid,)).fetchone()
        self.assertEqual(frozen[0], encode(before))
        self.assertEqual(self.current(), dict(before, name='新'*120))

    def test_invalid_source_leaves_destination_available_and_drift_fails(self):
        target = self.base / 'retry'
        with self.assertRaises(ValueError):
            prepare_dossier_copy(self.base / 'absent', target)
        self.assertFalse(target.exists())
        for sql in ('UPDATE research_projects SET deleted=1', 'UPDATE research_dossiers SET name_revision=0',
                    'UPDATE research_dossiers SET checkpoint_revision=0', 'DROP INDEX research_dossier_requests',
                    'DROP TABLE wf_tasks', 'DROP TABLE wf_flows', 'DROP TABLE wf_subjects'):
            with self.subTest(sql=sql):
                broken = self.base / uid()
                copy_database(self.reviews.path, broken)
                with closing(sqlite3.connect(broken)) as db, db:
                    db.execute(sql)
                with self.assertRaises(ValueError):
                    prepare_dossier_copy(broken, target)
                self.assertFalse(target.exists())
        prepare_dossier_copy(self.reviews.path, target)


class TransferTests(unittest.TestCase):
    def setUp(self):
        from test_data_control import DataControlTest
        control = DataControlTest()
        control.setUp()
        self.addCleanup(control.tearDown)
        prepare_dossier_copy(control.svc.store.path, control.data / 'prepared')
        from data_control import DataControl
        control.svc.maintenance.close()
        control.svc = DataControl(control.data / 'prepared', control.identity)
        service = TaskDossiers(control.svc.store)
        creation = dict(key=uid(), type='single', name='转交演练')
        pid = service.create(control.alice, creation)['project']
        self.control, self.service, self.creation, self.pid = control, service, creation, pid

    def test_admin_title_uses_independent_version_and_preflight(self):
        control, service, pid = self.control, self.service, self.pid
        before = service.read(control.alice, pid)['project']
        control.operation(pid, 'edit_meta', {'title': '管理员修订'})
        after = service.read(control.alice, pid)
        self.assertEqual(after['nameRevision'], 2)
        self.assertEqual(after['project'], dict(before, name='管理员修订'))
        with self.assertRaises(DossierError):
            service.rename(control.alice, pid, dict(name='过期修改', key=uid(), nameRevision=1))
        service.save(control.alice, pid, draft())
        with control.svc.store.db() as db:
            version = control.svc.revision(db, pid)
            event = db.execute("SELECT body FROM wf_events WHERE action='rename'").fetchone()
            self.assertIn(control.actor['id'], event[0])
        for revision, title in [(2, '临时名称'), (3, '管理员修订')]:
            service.rename(control.alice, pid, dict(key=uid(), name=title, nameRevision=revision))
        with control.svc.store.db() as db:
            self.assertNotEqual(control.svc.revision(db, pid), version)

    def test_unsupported_management_operations_fail_before_writing(self):
        from data_control_http import workbench_proxy
        control, pid = self.control, self.pid
        self.service.save(control.alice, pid, draft())
        for action in ('export_package', 'submit_review', 'reopen', 'revision_edit', 'output_replace'):
            pre = control.svc.preflight(control.actor, control.accounts, dict(action=action, targetIds=[pid]))
            self.assertFalse(pre['targets'][0]['eligible'])
        with self.assertRaisesRegex(ReviewError, '正式长卷'):
            workbench_proxy(None, control.svc, control.actor, pid, {'path':['/platform/v2/research/projects']}, None)
        with control.svc.scope(control.actor, [pid]) as db:
            with self.assertRaisesRegex(ReviewError, '正式长卷'):
                control.svc.maintenance.export(db, control.actor, [pid], {})
            self.assertEqual(db.execute('SELECT count(*) FROM dc_exports').fetchone()[0], 0)
            record = control.svc.task_record(db, pid, control.accounts)
            self.assertIn('第一版', record['bodyExcerpt'])
            self.assertNotIn('open_workbench', record['allowedActions'])

    def test_transfer_through_control_revokes_old_window_and_preserves_media(self):
        control, service, pid, creation = self.control, self.service, self.pid, self.creation
        item = service.upload(control.alice, pid, 1, 'x.gif', 'image/gif', b'GIF89a')
        payload = draft(picture=item['id'])
        service.save(control.alice, pid, payload)
        control.operation(pid, 'transfer', {'recipientId': control.bob})
        with self.assertRaises(ReviewError):
            service.save(control.alice, pid, payload)
        with self.assertRaises(ReviewError):
            service.create(control.alice, creation)
        with self.assertRaises(ReviewError):
            service.binary(control.alice, pid, item['id'])
        self.assertEqual(service.read(control.bob, pid)['project']['owner'], control.bob)
        self.assertEqual(service.binary(control.bob, pid, item['id'])[1], b'GIF89a')
        verify(control.svc.store.path)
