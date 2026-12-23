"""Round one: isolated imports, versioned templates, recovery and publication."""
import io
import zipfile
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from test_task_dossiers import Isolated, draft
from dossier_history import historical, timeline
from dossier_library import catalog, create_entry, document, edit_entry, entry, import_empty, manage
from dossier_material import upload_output
from research_backup import prepare_dossier_copy, verify
from research_v2 import DossierError, encode, uid
from reviews import Reviews, ReviewError
from task_dossiers import TaskDossiers
from unified_tasks import Tasks


class RoundTests(Isolated):
    def setUp(self):
        super().setUp()
        prepare_dossier_copy(self.source.path, self.data)
        self.r = Reviews(self.data)
        self.store = TaskDossiers(self.r)
        self.pid = self.create()

    def create(self, **kw):
        return self.store.create('a', dict(name='测试', type='single', key=uid(), **kw))['project']

    def info(self):
        return self.r.info('a', self.pid)

    def save_image(self):
        image = self.store.upload('a', self.pid, 1, 'x.gif', 'image/gif', b'GIF89a')
        self.store.save('a', self.pid, draft(picture=image['id']))
        return image['id']

    def archive(self):
        aid = self.save_image()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('dossier.json', encode(self.store.read('a', self.pid)['project']))
            z.writestr('assets/' + aid, b'GIF89a')
        return buf.getvalue()

    def test_import_is_atomic(self):
        raw = self.archive()
        target = self.create()
        body = dict(key=uid(), revision=1)
        with self.assertRaises(DossierError):
            import_empty(self.store, 'a', target, body, raw[:30])
        result = import_empty(self.store, 'a', target, body, raw)
        self.assertEqual(import_empty(self.store, 'a', target, body, raw), result)
        with self.assertRaises(DossierError):
            import_empty(self.store, 'a', target, dict(key=uid(), revision=2), raw)
        with self.assertRaises(ReviewError):
            import_empty(self.store, 'b', target, body, raw)
        before = self.store.listing('a')
        args = dict(key=uid(), name='导入', type='system')
        with self.assertRaises(DossierError):
            self.store.create('a', args, package=b'broken')
        self.assertEqual(before, self.store.listing('a'))
        pid = self.store.create('a', args, package=raw)['project']
        for project in (target, pid):
            doc = self.store.read('a', project)['project']
            self.assertNotEqual(doc['nodes'][0]['id'], 'n')
            self.assertEqual(self.store.binary('a', project, doc['assets'][0]['id'])[1], b'GIF89a')

    def test_example_is_private_and_not_a_task(self):
        (self.data / 'soundcard.dossier.zip').write_bytes(self.archive())
        body = dict(key=uid(), kind='example')
        pid = create_entry(self.store, 'a', False, body)['project']
        self.assertEqual(create_entry(self.store, 'a', False, body)['project'], pid)
        self.assertEqual(create_entry(self.store, 'a', False, dict(body, key=uid()))['project'], pid)
        with self.assertRaises(DossierError):
            create_entry(self.store, 'a', False, body, b'unexpected')
        self.assertEqual(len(Tasks(self.r).publications('a')), 0)
        self.assertEqual(len(self.store.listing('a')), 1)
        with self.r.db() as db:
            self.assertEqual(catalog(db, 'b', True), [])
            with self.assertRaises(DossierError):
                entry(db, 'b', pid, True)
            edit_entry(db, 'a', False, pid, draft(text='自己编辑'))
            copy = self.create(source=dict(kind='example', id=pid, revision=2))
            manage(db, 'a', False, pid, dict(action='delete', revision=2, state_revision=1))
        self.assertEqual(self.store.read('a', copy)['project']['summary'], '自己编辑')

    def test_template_publish_enable_pin(self):
        self.save_image()
        body = dict(key=uid(), kind='template', name='模板', project=self.pid, revision=2)
        with self.assertRaises(DossierError):
            create_entry(self.store, 'a', False, body)
        pid = create_entry(self.store, 'a', True, body)['project']
        source = dict(kind='template', id=pid, revision=1)
        with self.r.db() as db:
            def action(name, **args):
                row = entry(db, 'a', pid, True)
                manage(db, 'a', True, pid, dict(action=name, revision=row['revision'],
                       state_revision=row['state_revision'], **args))
            action('publish')
            self.assertFalse(catalog(db, 'b', False))
            with self.assertRaises(DossierError):
                action('enable')
            action('apply', version=1)
            action('enable')
            action('default')
            with self.assertRaises(DossierError):
                edit_entry(db, 'b', False, pid, draft())
            target = self.create(source=source)
            edit_entry(db, 'a', True, pid, draft(text='新草稿'))
            self.assertEqual(document(db, entry(db, 'b', pid, False), 'b', False)['summary'], '第一版')
            action('publish', applyNow=True)
            with self.assertRaises(DossierError):
                self.create(source=source)
            with self.assertRaises(DossierError):
                action('disable')
        self.assertEqual(self.store.read('a', target)['project']['summary'], '第一版')
        with self.assertRaisesRegex(ReviewError, '模板引导'):
            self.r.submit('a', target, dict(revision=self.r.info('a', target)['revision'], ready=True, projectRevision=1, level='internal', artifact='document'))
        verify(self.r.path)

    def test_restore_preserves_name_and_history(self):
        aid = self.save_image()
        def mutate(action, rev, **args):
            return timeline(self.store, 'a', self.pid, dict(key=uid(), action=action, revision=rev, **args))
        sid = mutate('manual', 2, label='第一次')['id']
        with self.r.db() as db:
            db.execute('UPDATE research_dossiers SET checkpoint_at=?',
                       ((datetime.now(timezone.utc)-timedelta(minutes=11)).isoformat(),))
        self.store.save('a', self.pid, draft(2, '新稿'))
        self.store.rename('a', self.pid, dict(key=uid(), name='新名称', nameRevision=1))
        with self.assertRaises(DossierError):
            mutate('restore', 2, id=sid)
        mutate('restore', 3, id=sid)
        rows = timeline(self.store, 'a', self.pid)
        self.assertEqual([r['kind'] for r in rows], ['before-restore','auto','manual'])
        preview = historical(self.store, 'a', self.pid, rows[0]['id'], False)
        self.assertFalse(preview['writable'])
        self.assertEqual(preview['project']['summary'], '新稿')
        doc = self.store.read('a', self.pid)['project']
        self.assertEqual((doc['name'], doc['revision'], doc['assets'][0]['id']), ('新名称', 4, aid))
        mutate('delete', 4, id=sid)
        self.assertEqual(len(timeline(self.store, 'a', self.pid)), 2)
        verify(self.r.path)

    def test_automatic_nodes_expire_without_pruning_manual_images(self):
        aid = self.save_image()
        now = datetime.now(timezone.utc)
        manual = dict(action='manual', label='保留', revision=2, key=uid())
        timeline(self.store, 'a', self.pid, manual)
        old = (now - timedelta(days=91)).isoformat()
        with self.r.db() as db:
            db.execute('UPDATE research_dossiers SET checkpoint_at=?', (old,))
        self.store.save('a', self.pid, draft(2, '更新'))
        with self.r.db() as db:
            db.execute('UPDATE research_dossier_history SET created=?', (old,))
            db.execute('UPDATE research_dossier_assets SET created=?', (old,))
        self.assertEqual([r['kind'] for r in timeline(self.store, 'a', self.pid)], ['manual'])
        timeline(self.store, 'a', self.pid, dict(manual, revision=3, key=uid()))
        self.assertEqual(self.store.binary('a', self.pid, aid)[1], b'GIF89a')
        self.assertEqual(verify(self.r.path)['research_dossier_history'], 2)

    def submit(self):
        info = self.info()
        rev = self.store.read('a', self.pid)['project']['revision']
        return self.r.submit('a', self.pid, dict(level='internal', ready=True, revision=info['revision'],
                                                  projectRevision=rev, artifact=info['task']['artifact']))

    def decide(self, review, outcome='pass'):
        minutes = dict(date='2026-12-23', attendees='本人', body='纪要', outcome=outcome,
                       disposition='final' if review['level'] == 'internal' else 'end')
        return self.r.act('a', review['id'], dict(action='confirm', minutes=minutes, revision=review['revision'],
                          subjectRevision=review['subject']['revision'], artifact=review['artifact'],
                          projectRevision=review['snapshot']['dossier']['revision']))

    def test_live_withdraw_reject_publish_reopen(self):
        with self.assertRaises(ReviewError):
            self.submit()
        aid = self.save_image()
        review = self.submit()
        self.r.act('a', review['id'], dict(action='withdraw', revision=review['revision']))
        review = self.submit()
        self.store.save('a', self.pid, draft(2, '评审中', aid))
        with self.assertRaisesRegex(ReviewError, '已更新'):
            self.decide(review)
        with patch('dossier_material.freeze', side_effect=ReviewError('失败')):
            with self.assertRaises(ReviewError):
                self.decide(self.r.get('a', review['id']), 'fail')
        self.assertEqual(self.info()['state'], 'internal')
        self.decide(self.r.get('a', review['id']), 'fail')
        self.store.save('a', self.pid, draft(3, '整改'))
        old = self.r.get('a', review['id'])['snapshot']
        self.assertEqual(old['dossier']['summary'], '评审中')
        self.assertEqual(self.r.file('a', old['material'], aid)['payload'], b'GIF89a')
        self.assertEqual(self.info()['major'], 2)
        copied = self.create(source=dict(kind='version', id=self.pid, revision='1.0'))
        self.assertEqual(self.store.read('a', copied)['project']['summary'], '评审中')
        self.publish()
        self.r.manage('a', self.pid, dict(action='reopen_request', revision=self.info()['revision'], reason='补充'))
        tasks = Tasks(self.r)
        tasks.decide('admin', tasks.requests()[0]['id'], dict(decision='approved'))
        self.assertEqual(self.info()['major'], 3)
        self.assertEqual(historical(self.store, 'a', self.pid, '2.0', True)['project']['summary'], '整改')
        self.assertEqual(len(tasks.publications('a')), 1)
        verify(self.r.path)
        with self.r.db() as db:
            db.execute('DELETE FROM wf_files WHERE material=?', (old['material'],))
        with self.assertRaisesRegex(ValueError, '冻结长卷图片'):
            verify(self.r.path)

    def publish(self):
        self.decide(self.submit())
        final = self.r.get('a', self.info()['reviews'][0]['id'])
        self.assertEqual(final['level'], 'final')
        result = self.decide(final)
        self.assertEqual(result['subject']['state'], 'ended')
        self.assertFalse(self.store.read('a', self.pid)['writable'])
        return result

    def test_file_only_publication(self):
        upload_output(self.store, 'a', self.pid, self.info()['revision'], '报告.pdf', 'application/pdf', b'%PDF-test')
        result = self.publish()
        file = result['snapshot']['attachments'][0]
        self.assertEqual(self.r.file('a', result['material'], file['id'])['payload'], b'%PDF-test')
        with self.assertRaises(ReviewError):
            self.r.file('b', result['material'], file['id'])
        verify(self.r.path)
        with self.r.db() as db:
            db.execute("UPDATE wf_files SET payload=? WHERE material=?", (b'changed', result['material']))
        with self.assertRaisesRegex(ValueError, '冻结成果文件'):
            verify(self.r.path)

    def test_publication_pin_and_readable_content(self):
        import json
        from data_control import summarize_content
        aid = self.save_image()
        result = self.publish()
        tasks = Tasks(self.r)
        pub = tasks.publications('a')[0]['id']
        project = tasks.create('a', dict(kind='planning', type='single', name='企划', preset='blank', link=pub))['project']
        linked = self.r.pc.research_snippets(dict(id='a', role='user'), project)
        self.assertFalse(linked['isExternalFile'])
        self.assertIn('第一版', linked['items'][0]['excerpt'])
        with self.r.db() as db:
            raw = json.loads(db.execute('SELECT snapshot FROM dc_pins WHERE project=?', (project,)).fetchone()[0])
        self.assertNotEqual(raw['material'], result['material'])
        self.assertEqual(self.r.file('a', raw['material'], aid)['payload'], b'GIF89a')
        summary = summarize_content(raw)
        self.assertIn('第一版', summary['summaryText'])
        self.assertNotIn('dossier', summary['searchText'])
        self.assertNotIn(aid, summary['searchText'])

    def test_gc_staging_never_frozen(self):
        from dossier_material import frozen_output
        from task_progress import Progress
        def upload(name):
            upload_output(self.store, 'a', self.pid, self.info()['revision'], name, 'application/pdf', b'%PDF-' + name.encode())
        upload('one.pdf')
        upload('two.pdf')
        self.assertEqual([f['filename'] for f in Progress(self.r).detail('a', self.pid)['files']], ['two.pdf'])
        self.r.manage('a', self.pid, dict(action='artifact', artifact='document', revision=self.info()['revision']))
        upload('three.pdf')
        result = self.submit()
        self.decide(result, 'fail')
        raw = self.r.get('a', result['id'])['snapshot']
        with self.r.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM wf_materials WHERE json_extract(content,'$.kind')='dossier-file'").fetchone()[0], 0)
            self.assertEqual(frozen_output(db, raw['material'], raw, download=True)['payload'], b'%PDF-three.pdf')
            self.assertEqual(frozen_output(db, raw['material'], raw)['sizeBytes'], 14)
            with self.assertRaises(ReviewError):
                frozen_output(db, uid(), raw, download=True)
        verify(self.r.path)

    def test_history_corrupt_restore_is_atomic(self):
        self.save_image()
        sid = timeline(self.store, 'a', self.pid, dict(action='manual', revision=2, label='原稿', key=uid()))['id']
        self.store.save('a', self.pid, draft(2, '新稿'))
        for sql in ("UPDATE research_dossier_assets SET payload=x'00'", "DELETE FROM research_dossier_assets",
                    "UPDATE research_dossier_history SET content='{}'", "UPDATE research_dossier_history SET content='x'"):
            with self.r.db() as db:
                db.execute(sql)
            with self.assertRaisesRegex(DossierError, '不完整'):
                timeline(self.store, 'a', self.pid, dict(action='restore', revision=3, key=uid(), id=sid))
            self.assertEqual(self.store.read('a', self.pid)['project']['revision'], 3)
            self.assertEqual(len(timeline(self.store, 'a', self.pid)), 1)

    def test_library_assets_keep_versions_and_recent_detach(self):
        pid = create_entry(self.store, 'a', True, dict(kind='template', key=uid(), name='图集'), self.archive())['project']
        with self.r.db() as db:
            manage(db, 'a', True, pid, dict(action='publish', revision=1, state_revision=1))
            def image(suffix, rev):
                return edit_entry(db, 'a', True, pid, rev, ('test.gif', 'image/gif', b'GIF89a'+suffix))['id']
            old = image(b'old', 1)
            edit_entry(db, 'a', True, pid, draft(picture=old))
            db.execute("UPDATE dossier_library_assets SET created='2000-01-01'")
            edit_entry(db, 'a', True, pid, draft(2, '删除'))
            self.assertEqual(db.execute('SELECT count(*) FROM dossier_library_assets').fetchone()[0], 2)
            db.execute("UPDATE dossier_library_assets SET created='2000-01-01'")
            image(b'new', 3)
            kept = {r[0] for r in db.execute('SELECT id FROM dossier_library_assets')}
            self.assertNotIn(old, kept)
            self.assertEqual(len(kept), 2)
        verify(self.r.path)

    def test_rename_preserves_frozen_json(self):
        from research_management import ResearchManagement
        self.save_image()
        review = self.submit()
        self.decide(review, 'fail')
        self.store.rename('a', self.pid, dict(name='新名', nameRevision=1, key=uid()))
        value = ResearchManagement(self.r).version('a', self.pid, 1, 0)['content']
        self.assertEqual((value['name'], value['dossier']['name']), ('新名', '新名'))
        with self.r.db() as db:
            self.assertEqual(db.execute("SELECT json_extract(content,'$.name') FROM wf_business_versions").fetchone()[0], '测试')
        verify(self.r.path)

    def test_example_concurrent_requests_and_invalid_flags(self):
        from concurrent.futures import ThreadPoolExecutor
        (self.data / 'soundcard.dossier.zip').write_bytes(self.archive())
        def create(owner):
            return create_entry(self.store, owner, False, dict(key=uid(), kind='example'))['project']
        with ThreadPoolExecutor(max_workers=3) as pool:
            first, second, third = list(pool.map(create, ['a','a','b']))
        self.assertEqual(first, second)
        self.assertNotEqual(first, third)
        with self.r.db() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM dossier_library').fetchone()[0], 2)
            db.execute('UPDATE dossier_library SET enabled=1')
        with self.assertRaisesRegex(ValueError, '个人示例'):
            verify(self.r.path)
        with self.r.db() as db:
            db.execute('UPDATE dossier_library SET enabled=0')
            db.execute('INSERT INTO dossier_library_versions SELECT id,1,content,owner,created FROM dossier_library')
        with self.assertRaisesRegex(ValueError, '个人示例'):
            verify(self.r.path)

    def test_template_upload_authorization_precedes_read(self):
        from unittest.mock import Mock
        from task_dossiers_http import handle_dossiers
        h = Mock(command='POST', headers={'X-Account-Id': 'a'})
        handle_dossiers(h, self.r, dict(id='a', role='user'), None, ['library', 'import'])
        h._error.assert_called_once_with(403, '仅管理员可以导入模板。')
        h._length.assert_not_called()
        h.rfile.read.assert_not_called()

    def test_early_snapshot_uses_existing_project_images_and_current_title(self):
        aid = self.save_image()
        original = self.store.read('a', self.pid)['project']
        review = self.submit()
        self.decide(review, 'fail')
        with self.r.db() as db:
            db.execute('UPDATE wf_business_versions SET content=? WHERE project=?', (encode(original), self.pid))
        self.store.rename('a', self.pid, dict(name='现名', nameRevision=1, key=uid()))
        self.assertEqual(self.r.get('a', review['id'])['snapshot']['name'], '现名')
        old = historical(self.store, 'a', self.pid, '1.0', True)
        self.assertEqual(old['project']['assets'][0]['id'], aid)
        self.assertEqual(old['project']['name'], '现名')
        self.assertFalse(old['material'])
        verify(self.r.path)
