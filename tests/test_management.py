"""Management center store, document import, permissions and DingTalk sync."""
import io
import json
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
        created = self.store.save('annual', {'title': '年度目标', 'owner': '张三', 'year': '2026',
                                             'progress': '40', 'status': '进行中'}, ADMIN)
        items = self.store.listing('annual')
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]['progress'], 40)
        self.assertTrue(items[0]['dirty'])
        with self.assertRaises(ManagementError) as conflict:
            self.store.save('annual', {'title': '重复'}, ADMIN, created['id'], 99)
        self.assertEqual(conflict.exception.status, 409)
        self.store.save('annual', {'title': '年度目标', 'owner': '张三', 'year': '2026',
                                   'progress': '60'}, ADMIN, created['id'], created['revision'])
        self.assertEqual(self.store.listing('annual')[0]['progress'], 60)
        self.store.delete('annual', created['id'], 2, ADMIN)
        self.assertEqual(self.store.listing('annual'), [])
        with self.assertRaises(ManagementError):
            validate('annual', {'title': 'x', 'progress': '101'})

    def test_csv_and_xlsx_import(self):
        csv_payload = ('\ufeff任务名称,负责人,年度,状态\n'
                       '预算评审,李四,2026,未开始\n'
                       '预算评审,李四,2026,未开始\n').encode('utf-8')
        result = self.store.import_document(csv_payload, '年度任务.csv', 'annual', ADMIN)
        self.assertEqual((result['added'], result['skipped'], result['failed']), (1, 1, 0))
        xlsx_payload = workbook([['汇报人', '周次', '本周完成'], ['王五', '第49周', '交付管理中心']])
        result = self.store.import_document(xlsx_payload, '周报.xlsx', 'weekly', ADMIN)
        self.assertEqual(result['added'], 1)
        self.assertEqual(self.store.listing('weekly')[0]['reporter'], '王五')

    def test_dingtalk_pull_push_and_dirty_protection(self):
        FakeClient.records = [{'id': 'r1', 'fields': {
            '任务名称': '远程任务', '负责人': '李四', '年度': '2026', '状态': '进行中', '进度': 30}}]
        self.store.update_source({'mode': 'dingtalk', 'dingtalk': {
            'appKey': 'key', 'appSecret': 'secret', 'baseId': 'base',
            'tables': {'annual': 'sheet-annual'}}})
        result = self.store.sync('pull')
        self.assertTrue(result['ok'], result)
        items = self.store.listing('annual')
        self.assertEqual(len(items), 1)
        self.assertTrue(items[0]['remote'])
        record = items[0]
        self.store.save('annual', {**{k: record[k] for k in ('title', 'owner', 'year', 'progress', 'status')},
                                   'status': '已完成'}, ADMIN, record['id'], record['revision'])
        FakeClient.records[0]['fields']['任务名称'] = '远程改名'
        self.store.sync('pull')
        items = self.store.listing('annual')
        self.assertEqual(items[0]['title'], '远程任务')
        self.assertTrue(items[0]['dirty'])
        self.store.sync('push')
        self.assertEqual(FakeClient.updated[0]['id'], 'r1')
        self.assertFalse(self.store.listing('annual')[0]['dirty'])
        self.store.save('annual', {'title': '本地新增', 'owner': '赵六'}, ADMIN)
        self.store.sync('push')
        self.assertEqual(len(FakeClient.created), 1)
        self.assertEqual(len(self.store.listing('annual')), 2)

    def test_sync_requires_dingtalk_configuration(self):
        with self.assertRaises(ManagementError):
            self.store.sync('both')
        self.store.update_source({'mode': 'local'})
        with self.assertRaises(ManagementError):
            self.store.sync('both')


if __name__ == '__main__':
    unittest.main()
