"""Management center store, document import and permissions."""
import csv
import io
import json
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from datetime import date
from pathlib import Path
from unittest.mock import patch
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import management
from identity import Identity
from management import Management, ManagementError, previous_period, validate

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


def docx_document(body):
    namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    document = ('<?xml version="1.0"?><w:document xmlns:w="%s"><w:body>%s</w:body></w:document>'
                % (namespace, body))
    styles = ('<?xml version="1.0"?><w:styles xmlns:w="%s"><w:style w:styleId="Heading1">'
              '<w:name w:val="heading 1"/></w:style></w:styles>' % namespace)
    numbering = ('<?xml version="1.0"?><w:numbering xmlns:w="%s">'
                 '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0">'
                 '<w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>'
                 '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>' % namespace)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('word/document.xml', document)
        archive.writestr('word/styles.xml', styles)
        archive.writestr('word/numbering.xml', numbering)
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

    def test_multiple_owners_and_report_documents(self):
        self.store.save('annual', {'year': '2026', 'title': '多负责人', 'owner': '张三、李四、张三'}, ADMIN)
        self.assertEqual(self.store.listing('annual')[0]['owner'], '张三、李四')
        self.store.save('weekly', {
            'reporter': '王五', 'week': '第50周', 'title': '第50周工作汇报',
            'content': '<h2 onclick="alert(1)">产品调研</h2><script>alert(1)</script>'
                       '<img src="x" onerror="alert(1)"><p style="text-align:center;color:red">正文</p>'
                       '<p>后续段落</p>',
        }, ADMIN)
        item = self.store.listing('weekly')[0]
        self.assertIn('<h2>产品调研</h2>', item['content'])
        self.assertIn('style="text-align:center"', item['content'])
        self.assertIn('<p>后续段落</p>', item['content'])
        self.assertNotIn('onclick', item['content'])
        self.assertNotIn('<script', item['content'])
        self.assertNotIn('<img', item['content'])
        exported = self.store.export_csv('weekly')
        self.assertIn('正文', exported)
        self.assertNotIn('<h2', exported)
        self.assertNotIn('<p', exported)
        parsed = list(csv.reader(io.StringIO(exported.lstrip('\ufeff'))))
        self.assertIn('周报正文', parsed[0])

    def test_report_templates_are_editable_and_resettable(self):
        templates = self.store.report_templates()
        self.assertFalse(templates['weekly']['customized'])
        self.assertFalse(templates['monthly']['customized'])
        self.assertFalse(templates['others']['customized'])
        self.assertEqual(templates['others']['content'], templates['weekly']['content'])
        self.assertIn('<h2>产品调研企划</h2>', templates['weekly']['content'])
        self.assertIn('<h2>调研企划</h2>', templates['monthly']['content'])
        saved = self.store.save_report_template('weekly', {
            'content': '<h2 onclick="alert(1)">自定义模板</h2><script>alert(1)</script>'
                       '<p style="text-align:center;color:red">正文</p>',
        }, ADMIN)
        self.assertTrue(saved['weekly']['customized'])
        self.assertEqual(saved['weekly']['updatedBy'], '管理员')
        self.assertIn('<h2>自定义模板</h2>', saved['weekly']['content'])
        self.assertIn('style="text-align:center"', saved['weekly']['content'])
        self.assertNotIn('onclick', saved['weekly']['content'])
        self.assertNotIn('<script', saved['weekly']['content'])
        self.assertFalse(saved['monthly']['customized'])
        with self.assertRaises(ManagementError):
            self.store.save_report_template('weekly', {'content': '<p>  </p>'}, ADMIN)
        with self.assertRaises(ManagementError):
            self.store.save_report_template('annual', {'content': '<p>x</p>'}, ADMIN)
        restored = self.store.reset_report_template('weekly')
        self.assertFalse(restored['weekly']['customized'])
        self.assertEqual(restored['weekly']['content'], templates['weekly']['content'])

    def test_report_concurrent_submissions_merge_or_conflict(self):
        base = ('<h2>本周完成</h2><p>原内容一</p>'
                '<h2>下周计划</h2><p>原内容二</p>')
        created = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': base,
        }, ADMIN)
        first = base.replace('原内容一', '完成 A 的内容')
        self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': first,
        }, ADMIN, created['id'], created['revision'])
        second = base.replace('原内容二', '计划 B 的内容')
        merged = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': second,
        }, ADMIN, created['id'], created['revision'])
        self.assertTrue(merged['merged'])
        content = self.store.listing('weekly')[0]['content']
        self.assertIn('完成 A 的内容', content)
        self.assertIn('计划 B 的内容', content)

        conflicting = base.replace('原内容一', '另一个人的内容')
        with self.assertRaises(ManagementError) as conflict:
            self.store.save('weekly', {
                'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报',
                'content': conflicting,
            }, ADMIN, created['id'], created['revision'])
        self.assertEqual(conflict.exception.status, 409)
        self.assertIn('自动合并时检测到同一位置被多人修改', str(conflict.exception))
        self.assertIn('完成 A 的内容', self.store.listing('weekly')[0]['content'])

    def test_report_reminder_compares_previous_period(self):
        self.assertEqual(previous_period('weekly', '2026-01周'), '2025-52周')
        self.assertEqual(previous_period('weekly', '2026-50周'), '2026-49周')
        self.assertEqual(previous_period('monthly', '2026-01'), '2025-12')
        self.assertEqual(previous_period('monthly', '2026-12'), '2026-11')
        self.assertEqual(previous_period('weekly', '随意内容'), '')
        content = ('<h2>一、产品调研</h2><p>本周完成产品调研三项并输出竞品分析。</p>'
                   '<h2>二、产品设计</h2><p>完成设计评审并同步研发跟进。</p>')
        previous = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-49周', 'title': '第49周工作汇报', 'content': content,
        }, ADMIN)
        current = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': content,
        }, ADMIN)
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['previousPeriod'], '2026-49周')
        self.assertEqual(item['reminderSections'], [
            {'heading': '一、产品调研', 'percent': 100.0},
            {'heading': '二、产品设计', 'percent': 100.0},
        ])
        self.assertEqual(item['reminder'],
                         '与上周内容重合超过 50% 的二级标题：一、产品调研 100%、二、产品设计 100%')
        self.assertEqual(item['reminderRecord'], {
            'id': previous['id'], 'title': '第49周工作汇报', 'period': '2026-49周'})
        self.assertTrue(item['unchanged'])
        earlier = self.store.previous_report('weekly', '王五', '2026-50周')
        self.assertEqual(earlier['period'], '2026-49周')
        self.assertEqual(earlier['title'], '第49周工作汇报')
        self.assertIn('本周完成产品调研', earlier['content'])
        self.assertIsNone(self.store.previous_report('weekly', '王五', '2026-49周'))
        self.assertIsNone(self.store.previous_report('annual', '王五', '2026-50周'))
        partial = ('<h2>一、产品调研</h2><p>全部换新的调研结论与行动计划。</p>'
                   '<h2>二、产品设计</h2><p>完成设计评审并同步研发跟进，补充两项优化。</p>')
        updated = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': partial,
        }, ADMIN, current['id'], current['revision'])
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual([section['heading'] for section in item['reminderSections']], ['二、产品设计'])
        self.assertGreater(item['reminderSections'][0]['percent'], 50)
        self.assertIn('二、产品设计', item['reminder'])
        self.assertTrue(item['unchanged'])
        self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报',
            'content': ('<h2>一、产品调研</h2><p>全新的客户走访安排。</p>'
                        '<h2>二、产品设计</h2><p>重新调整交互稿与视觉稿。</p>'),
        }, ADMIN, current['id'], updated['revision'])
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['reminder'], '')
        self.assertEqual(item['reminderSections'], [])
        self.assertFalse(item['unchanged'])
        self.assertIsNone(item['reminderRecord'])
        self.store.save('monthly', {
            'reporter': '王五', 'month': '2026-11', 'title': '11月月报',
            'content': '<h2>调研企划</h2><p>月度调研进展同步。</p>',
        }, ADMIN)
        self.store.save('monthly', {
            'reporter': '王五', 'month': '2026-12', 'title': '12月月报',
            'content': '<h2>调研企划</h2><p>月度调研进展同步。</p>',
        }, ADMIN)
        monthly = next(row for row in self.store.listing('monthly') if row['month'] == '2026-12')
        self.assertEqual(monthly['previousPeriod'], '2026-11')
        self.assertEqual(monthly['reminderSections'], [{'heading': '调研企划', 'percent': 100.0}])
        self.assertEqual(monthly['reminder'], '与上月内容重合超过 50% 的二级标题：调研企划 100%')

    def test_report_reminder_alerts_per_h2_over_fifty_percent(self):
        self.store.save('weekly', {
            'reporter': '赵六', 'week': '2026-49周', 'title': '第49周工作汇报',
            'content': ('<h2>一、产品调研</h2><p>ABCDE12345</p>'
                        '<h2>二、产品设计</h2><p>XXXXXYYYYY</p>'
                        '<h2>三、其他</h2><p>旧内容</p>'),
        }, ADMIN)
        self.store.save('weekly', {
            'reporter': '赵六', 'week': '2026-50周', 'title': '第50周工作汇报',
            'content': ('<h2>一、产品调研</h2><p>ABCDE67890</p>'
                        '<h2>二、产品设计</h2><p>XXXXXYZ123</p>'
                        '<h2>四、新增</h2><p>旧内容</p>'),
        }, ADMIN)
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['reminderSections'], [{'heading': '二、产品设计', 'percent': 60.0}])

    def test_report_reminder_ignores_heading_text(self):
        self.store.save('weekly', {
            'reporter': '孙七', 'week': '2026-49周', 'title': '第49周工作汇报',
            'content': '<h2>一、产品调研</h2><h3>关键指标</h3><h4>完成情况</h4><p>旧数据</p>',
        }, ADMIN)
        self.store.save('weekly', {
            'reporter': '孙七', 'week': '2026-50周', 'title': '第50周工作汇报',
            'content': '<h2>一、产品调研</h2><h3>关键指标</h3><h4>完成情况</h4><p>新指标</p>',
        }, ADMIN)
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['reminderSections'], [])
        self.assertEqual(item['reminder'], '')
        self.assertFalse(item['unchanged'])
        body = '本周完成产品调研三项并输出竞品分析。'
        self.store.save('weekly', {
            'reporter': '孙七', 'week': '2026-51周', 'title': '第51周工作汇报',
            'content': '<h2>一、产品调研</h2><h3>旧的小标题</h3><h4>旧的细项</h4><p>' + body + '</p>',
        }, ADMIN)
        self.store.save('weekly', {
            'reporter': '孙七', 'week': '2026-52周', 'title': '第52周工作汇报',
            'content': '<h2>一、产品调研</h2><h3>新的小标题</h3><h4>新的细项</h4><p>' + body + '</p>',
        }, ADMIN)
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-52周')
        self.assertEqual(item['reminderSections'], [{'heading': '一、产品调研', 'percent': 100.0}])

    def test_report_h4_is_sanitized_and_kept(self):
        self.store.save('weekly', {
            'reporter': '周八', 'week': '2026-50周', 'title': '第50周工作汇报',
            'content': '<h4 onclick="alert(1)" style="text-align:center;color:red">四级标题</h4><p>正文</p>',
        }, ADMIN)
        item = self.store.listing('weekly')[0]
        self.assertIn('<h4 style="text-align:center">四级标题</h4>', item['content'])
        self.assertNotIn('onclick', item['content'])
        self.assertNotIn('color:red', item['content'])

    def test_report_submitted_defaults_to_today(self):
        created = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': '<p>正文</p>',
        }, ADMIN)
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['submitted'], date.today().isoformat())
        saved = self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': '<p>正文</p>',
            'submitted': '2026-01-02',
        }, ADMIN, created['id'], created['revision'])
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['submitted'], '2026-01-02')
        self.store.save('weekly', {
            'reporter': '王五', 'week': '2026-50周', 'title': '第50周工作汇报', 'content': '<p>正文</p>',
            'submitted': '',
        }, ADMIN, created['id'], saved['revision'])
        item = next(row for row in self.store.listing('weekly') if row['week'] == '2026-50周')
        self.assertEqual(item['submitted'], date.today().isoformat())
        csv_payload = '\ufeff汇报人,周次,周报正文,提交日期\n王五,2026-51周,导入正文,\n'.encode('utf-8')
        result = self.store.import_document(csv_payload, '周报.csv', 'weekly', ADMIN)
        self.assertEqual(result['added'], 1)
        imported = next(row for row in self.store.listing('weekly') if row['week'] == '2026-51周')
        self.assertEqual(imported['submitted'], date.today().isoformat())

    def test_docx_preview_imports_headings_lists_and_period(self):
        body = ('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'
                '<w:r><w:t>2026-50周工作汇报</w:t></w:r></w:p>'
                '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'
                '<w:r><w:t>本周完成</w:t></w:r></w:p>'
                '<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr>'
                '<w:r><w:t>三级小节</w:t></w:r></w:p>'
                '<w:p><w:pPr><w:pStyle w:val="Heading4"/></w:pPr>'
                '<w:r><w:t>四级细项</w:t></w:r></w:p>'
                '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>重点事项</w:t></w:r></w:p>'
                '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>'
                '<w:r><w:t>完成 A</w:t></w:r></w:p>')
        preview = self.store.preview_docx(docx_document(body), '2026-50周工作汇报.docx', 'weekly')
        self.assertEqual(preview['title'], '2026-50周工作汇报')
        self.assertEqual(preview['week'], '2026-50周')
        self.assertIn('<h2>本周完成</h2>', preview['content'])
        self.assertIn('<h3>三级小节</h3>', preview['content'])
        self.assertIn('<h4>四级细项</h4>', preview['content'])
        self.assertIn('<strong>重点事项</strong>', preview['content'])
        self.assertIn('<ul><li>完成 A</li></ul>', preview['content'])
        with self.assertRaises(ManagementError):
            self.store.preview_docx(docx_document(body), '周报.docx', 'annual')

    def test_others_reuses_weekly_report_flow(self):
        preview = self.store.preview_docx(
            docx_document('<w:p><w:r><w:t>2026-51周其他工作汇报</w:t></w:r></w:p>'),
            '2026-51周其他工作汇报.docx', 'others')
        self.assertEqual(preview['week'], '2026-51周')
        created = self.store.save('others', {
            'reporter': '王五', 'week': '2026-51周', 'period': preview.get('period', ''),
            'title': '2026-51周其他工作汇报', 'content': '<h2>其他事项</h2><p>原内容一</p><p>原内容二</p>',
        }, ADMIN)
        first = self.store.save('others', {
            'reporter': '王五', 'week': '2026-51周', 'title': '2026-51周其他工作汇报',
            'content': '<h2>其他事项</h2><p>补充内容</p><p>原内容二</p>',
        }, ADMIN, created['id'], created['revision'])
        self.assertFalse(first['merged'])
        merged = self.store.save('others', {
            'reporter': '王五', 'week': '2026-51周', 'title': '2026-51周其他工作汇报',
            'content': '<h2>其他事项</h2><p>原内容一</p><p>协作补充</p>',
        }, ADMIN, created['id'], created['revision'])
        self.assertTrue(merged['merged'])
        content = self.store.listing('others')[0]['content']
        self.assertIn('补充内容', content)
        self.assertIn('协作补充', content)
        self.assertIn('其他工作正文', self.store.export_csv('others'))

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

    def _sync_example(self):
        self.store.update_source({'mode': 'dingtalk', 'dingtalk': {
            'appKey': 'test', 'appSecret': 'test', 'baseId': 'sample', 'tables': {'annual': 'year'}}})
        self.sample = {'year': '2026', 'goal': '增长', 'title': '隔离任务', 'owner': '测试'}
        return self.store.save('annual', self.sample, ADMIN)

    def test_bad_snapshot_never_reconciles_or_pushes(self):
        self._sync_example()
        self.store.sync('push')
        self.store.save('annual', dict(self.sample, title='仍需推送'), ADMIN)
        original = self.store.listing('annual')
        current = FakeClient.records[0]
        partial = {'records': [{'id': 'another', 'fields': current['fields']}], 'hasMore': True}
        with patch.object(management, 'Client', self.original):
            for page in (partial, dict(partial, nextToken='again'), {'records': []},
                         {'records': [], 'hasMore': 'false'}, {'records': [], 'hasMore': False, 'nextToken': 'more'},
                         *({'records': entries, 'hasMore': False} for entries in
                           ([None], [{}], [{'id': ' '}], [{'id': 'x'}], [current, current]))):
                with self.subTest(page=page), patch.object(self.original, '_call', return_value=page) as api:
                    result = self.store.sync('both')
                    self.assertFalse(result['ok'])
                    self.assertTrue(result['errors'])
                    self.assertEqual(self.store.listing('annual'), original)
                    self.assertLessEqual(api.call_count, 2)
                    self.assertTrue(all(call.args[0] == 'GET' for call in api.call_args_list))

    def test_contradictory_empty_tail_vs_confirmed_empty_sheet(self):
        self._sync_example()
        self.store.sync('push')
        before = self.store.listing('annual')
        page = {'records': [{'id': 'another', 'fields': FakeClient.records[0]['fields']}],
                'hasMore': True, 'nextToken': 'last'}
        empty = {'records': [], 'hasMore': False}
        with patch.object(management, 'Client', self.original), patch.object(
                self.original, '_call', side_effect=[page, empty, empty]):
            self.assertFalse(self.store.sync('both')['ok'])
            self.assertEqual(self.store.listing('annual'), before)
            self.assertEqual(self.store.sync('pull')['stats']['annual']['removed'], 1)
            self.assertEqual(self.store.listing('annual'), [])

    def test_complete_pages_and_real_removal(self):
        self._sync_example()
        self.store.sync('push')
        first = FakeClient.records[0]
        second = {'id': 'other', 'fields': dict(first['fields'], **{'任务名称(拆解)': '另一任务'})}
        pages = [{'records': [first], 'hasMore': True, 'nextToken': 'page2'},
                 {'records': [second], 'hasMore': False}, {'records': [second], 'hasMore': False}]
        with patch.object(management, 'Client', self.original), patch.object(self.original, '_call', side_effect=pages) as api:
            self.assertTrue(self.store.sync('pull')['ok'])
            self.assertEqual(len(self.store.listing('annual')), 2)
            self.assertEqual(api.call_args_list[1].kwargs['query']['nextToken'], 'page2')
            self.assertEqual(self.store.sync('pull')['stats']['annual']['removed'], 1)
            self.assertEqual(self.store.listing('annual')[0]['title'], '另一任务')

    def _race(self, creating, remove):
        row = self._sync_example()
        if not creating:
            self.store.sync('push')
            row = self.store.save('annual', dict(self.sample, completed=1), ADMIN, row['id'], 1)
        method = 'create_records' if creating else 'update_records'
        send = getattr(FakeClient, method)

        def during_request(client, *args):
            response = send(client, *args)
            if remove:
                self.store.delete('annual', row['id'], row['revision'], ADMIN)
            else:
                self.store.save('annual', dict(self.sample, completed=2), ADMIN, row['id'], row['revision'])
            return response

        with patch.object(FakeClient, method, during_request):
            result = self.store.sync('push')
        self.assertTrue(result['ok'], result)
        with self.store.db() as db:
            pending = db.execute('SELECT * FROM management_record WHERE id=?', (row['id'],)).fetchone()
            self.assertIsNotNone(pending)
            self.assertEqual((pending['dirty'], pending['deleted'], pending['remote_id']), (1, int(remove), 'remote-1'))
        self.assertTrue(self.store.sync('both')['ok'])
        self.assertEqual(len(FakeClient.created), 1)
        if remove:
            self.assertEqual(FakeClient.deleted, ['remote-1'])
            self.assertEqual(self.store.listing('annual'), [])
        else:
            self.assertEqual(FakeClient.updated[-1]['fields']['已完成数量'], 2)
            self.assertFalse(self.store.listing('annual')[0]['dirty'])

    def test_edit_during_create(self):
        self._race(True, False)

    def test_edit_during_update(self):
        self._race(False, False)

    def test_delete_during_create(self):
        self._race(True, True)

    def test_delete_during_update(self):
        self._race(False, True)

    def test_missing_create_receipt_stays_dirty(self):
        self._sync_example()
        with patch.object(FakeClient, 'create_records', return_value=[{}]):
            self.assertFalse(self.store.sync('push')['ok'])
        self.assertTrue(self.store.listing('annual')[0]['dirty'])

    def test_sync_requires_dingtalk_configuration(self):
        with self.assertRaises(ManagementError):
            self.store.sync('both')
        self.store.update_source({'mode': 'local'})
        with self.assertRaises(ManagementError):
            self.store.sync('both')


if __name__ == '__main__':
    unittest.main()
