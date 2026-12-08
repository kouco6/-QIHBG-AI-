"""Management center store, document import, permissions and DingTalk sync."""
import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import management
from identity import Identity
from management import Management, ManagementError, validate

ADMIN = {'id': 'admin', 'name': '管理员', 'role': 'admin'}


class FakeClient:
    records = {}
    created = []
    updated = []
    deleted = []

    def __init__(self, app_key, app_secret):
        if not app_key or not app_secret:
            raise AssertionError('credentials required')

    def list_records(self, base_id, sheet):
        return json.loads(json.dumps(self.records))

    def create_records(self, base_id, sheet, records):
        result = []
        for record in records:
            record_id = 'remote-' + str(len(self.records) + 1)
            self.records.append({'id': record_id, 'fields': record['fields']})
            self.created.append(record)
            result.append({'id': record_id})
        return result

    def update_records(self, base_id, sheet, records):
        for record in records:
            self.updated.append(record)
            for stored in self.records:
                if stored['id'] == record['id']:
                    stored['fields'] = record['fields']
        return {}

    def delete_records(self, base_id, sheet, record_ids):
        self.deleted.extend(record_ids)
        self.records = [r for r in self.records if r['id'] not in record_ids]
        return {}


def workbook(rows, sheet_name='Sheet1'):
    def cell(column, number, value):
        return ('<c r="%s%d" t="inlineStr"><is><t>%s</t></is></c>'
                % (column, number, escape(str(value))))
    sheet = ['<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>']
    for number, row in enumerate(rows, 1):
        sheet.append('<row r="%d">' % number)
        for index, value in enumerate(row):
            sheet.append(cell(chr(65 + index), number, value))
        sheet.append('</row>')
    sheet.append('</sheetData></worksheet>')
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('[Content_Types].xml',
                         '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                         '<Default Extension="xml" ContentType="application/xml"/></Types>')
        archive.writestr('xl/workbook.xml',
                         '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                         'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
                         '<sheet name="%s" sheetId="1" r:id="rId1"/></sheets></workbook>' % sheet_name)
        archive.writestr('xl/_rels/workbook.xml.rels',
                         '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                         '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
                         'relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        archive.writestr('xl/worksheets/sheet1.xml', ''.join(sheet))
    return buffer.getvalue()


class ManagementTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = Management(self.temp.name)
        self.original = management.Client
        management.Client = FakeClient
        FakeClient.records, FakeClient.created, FakeClient.updated, FakeClient.deleted = [], [], [], []

    def tearDown(self):
        management.Client = self.original
        self.temp.cleanup()

    def test_permissions_keep_management_admin_only(self):
        self.assertIn('management', Identity.modules_for('admin', []))
        self.assertNotIn('management', Identity.modules_for('user', ['企划', '体验', '产品', 'UI']))

    def test_crud_and_revision_conflict(self):
        created = self.store.save('annual', {'year': '2026', 'goal': '年度目标', 'title': '任务A',
                                             'owner': '张三', 'metric': '40.6', 'completed': '10'}, ADMIN)
        items = self.store.listing('annual')
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]['metric'], 41)
        self.assertEqual(items[0]['completed'], 10)
        self.assertEqual(items[0]['ratio'], 24.4)
        self.assertEqual(items[0]['previousAt'], '')
        self.assertEqual(items[0]['changes'], '首次填写')
        self.assertTrue(items[0]['dirty'])
        before = items[0]
        with self.assertRaises(ManagementError) as conflict:
            self.store.save('annual', {'year': '2026', 'goal': '年度目标', 'title': '任务A'},
                            ADMIN, created['id'], 99)
        self.assertEqual(conflict.exception.status, 409)
        self.store.save('annual', {'year': '2026', 'goal': '年度目标', 'title': '任务A',
                                   'owner': '张三', 'metric': '60', 'completed': '30'},
                        ADMIN, created['id'], created['revision'])
        updated = self.store.listing('annual')[0]
        self.assertEqual((updated['metric'], updated['completed'], updated['ratio']), (60, 30, 50))
        self.assertEqual(updated['previousAt'], before['updatedAt'])
        self.assertIn('数据指标 41→60', updated['changes'])
        self.assertIn('已完成数量 10→30', updated['changes'])
        self.assertIn('完成度 24.4%→50%', updated['changes'])
        self.store.delete('annual', created['id'], 2, ADMIN)
        self.assertEqual(self.store.listing('annual'), [])
        with self.assertRaises(ManagementError):
            validate('annual', {'year': '2026', 'title': 'x', 'metric': '-1'})
        with self.assertRaises(ManagementError):
            validate('annual', {'year': '2026', 'title': 'x', 'completed': 'abc'})

    def test_legacy_database_gains_change_columns(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'management.sqlite3'
            db = sqlite3.connect(path)
            db.executescript('''
                CREATE TABLE management_record (
                    id TEXT PRIMARY KEY, dataset TEXT NOT NULL, remote_id TEXT,
                    data TEXT NOT NULL, signature TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
                    dirty INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT '',
                    remote_updated_at TEXT);
            ''')
            db.execute("INSERT INTO management_record VALUES "
                       "('a','annual',NULL,?,'sig',1,0,0,'2026-12-01T00:00:00+00:00','t',NULL)",
                       (json.dumps({'year': '2026', 'title': '旧任务'}),))
            db.commit()
            db.close()
            item = Management(folder).listing('annual')[0]
            self.assertEqual(item['changes'], '首次填写')
            self.assertEqual(item['previousAt'], '')

    def test_csv_and_xlsx_import(self):
        csv_payload = ('\ufeff年度,年度目标名称,任务名称(拆解),负责人,数据指标,已完成数量,完成度\n'
                       '2026,增长,预算评审,李四,100,40,40\n'
                       '2026,增长,预算评审,李四,100,40,40\n').encode('utf-8')
        result = self.store.import_document(csv_payload, '年度任务.csv', 'annual', ADMIN)
        self.assertEqual((result['added'], result['skipped'], result['failed']), (1, 1, 0))
        imported = self.store.listing('annual')[0]
        self.assertEqual((imported['metric'], imported['completed'], imported['ratio']), (100, 40, 40))
        xlsx_payload = workbook([['汇报人', '周次', '本周完成'], ['王五', '第49周', '交付管理中心']])
        result = self.store.import_document(xlsx_payload, '周报.xlsx', 'weekly', ADMIN)
        self.assertEqual(result['added'], 1)
        self.assertEqual(self.store.listing('weekly')[0]['reporter'], '王五')

    def test_dingtalk_pull_push_and_dirty_protection(self):
        FakeClient.records = [{'id': 'r1', 'fields': {
            '年度': '2026', '年度目标名称': '增长', '任务名称(拆解)': '远程任务',
            '负责人': '李四', '数据指标': 100, '已完成数量': 30, '完成度': 30}}]
        self.store.update_source({'mode': 'dingtalk', 'dingtalk': {
            'appKey': 'key', 'appSecret': 'secret', 'baseId': 'base',
            'tables': {'annual': 'sheet-annual'}}})
        result = self.store.sync('pull')
        self.assertTrue(result['ok'], result)
        items = self.store.listing('annual')
        self.assertEqual(len(items), 1)
        self.assertTrue(items[0]['remote'])
        record = items[0]
        self.assertEqual((record['metric'], record['completed'], record['ratio']), (100, 30, 30))
        self.assertEqual(record['changes'], '首次填写')
        self.store.save('annual', {**{k: record[k] for k in ('year', 'goal', 'title', 'owner', 'metric')},
                                   'completed': 50}, ADMIN, record['id'], record['revision'])
        edited = self.store.listing('annual')[0]
        self.assertEqual(edited['previousAt'], record['updatedAt'])
        self.assertIn('已完成数量 30→50', edited['changes'])
        FakeClient.records[0]['fields']['任务名称(拆解)'] = '远程改名'
        self.store.sync('pull')
        items = self.store.listing('annual')
        self.assertEqual(items[0]['title'], '远程任务')
        self.assertTrue(items[0]['dirty'])
        self.store.sync('push')
        self.assertEqual(FakeClient.updated[0]['id'], 'r1')
        self.assertNotIn('完成度', FakeClient.updated[0]['fields'])
        self.assertEqual(FakeClient.updated[0]['fields']['已完成数量'], 50)
        self.assertFalse(self.store.listing('annual')[0]['dirty'])
        self.store.save('annual', {'year': '2026', 'goal': '增长', 'title': '本地新增', 'owner': '赵六'},
                        ADMIN)
        self.store.sync('push')
        self.assertEqual(len(FakeClient.created), 1)
        self.assertNotIn('完成度', FakeClient.created[0]['fields'])
        self.assertEqual(len(self.store.listing('annual')), 2)

    def test_sync_requires_dingtalk_configuration(self):
        with self.assertRaises(ManagementError):
            self.store.sync('both')
        self.store.update_source({'mode': 'local'})
        with self.assertRaises(ManagementError):
            self.store.sync('both')


if __name__ == '__main__':
    unittest.main()
