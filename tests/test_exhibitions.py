"""Shared catalog persistence, concurrency, Excel import, and live account authorization."""
import concurrent.futures
import http.client
import io
import json
import secrets
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from xml.sax.saxutils import escape
from xml.etree import ElementTree as ET

import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"backend"))
from exhibitions import Exhibitions, ExhibitionError, PREFIX, read_xlsx, scale_fields
from http_server import Server
from identity import Identity

ADMIN = {'id': 'admin', 'name': '管理员', 'role': 'admin'}
MEMBER = {'id': 'member', 'name': '企划同事', 'role': 'user'}
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
MAIN = '{' + NS['m'] + '}'


def patched_workbook(payload, changes=None, empty_shared=None, remove_links=False, sheet_path='xl/worksheets/sheet1.xml'):
    with zipfile.ZipFile(io.BytesIO(payload)) as source:
        root = ET.fromstring(source.read(sheet_path))
        cells = {c.get('r'): c for c in root.findall('.//m:c', NS)}
        for address, value in (changes or {}).items():
            cell = cells.get(address)
            if cell is None:
                rn = ''.join(c for c in address if c.isdigit())
                sheet_data = root.find('m:sheetData', NS)
                row = sheet_data.find('m:row[@r="' + rn + '"]', NS)
                if row is None:
                    row = ET.SubElement(sheet_data, MAIN + 'row', {'r': rn})
                cell = ET.SubElement(row, MAIN + 'c', {'r': address})
            cell.clear(); cell.set('r', address); cell.set('t', 'inlineStr')
            ET.SubElement(ET.SubElement(cell, MAIN + 'is'), MAIN + 't').text = value
        if empty_shared is not None:
            cell = ET.SubElement(root.find('m:sheetData/m:row', NS), MAIN + 'c', {'r': 'Z1', 't': 's'})
            if empty_shared != 'missing':
                ET.SubElement(cell, MAIN + 'v').text = empty_shared
        if remove_links:
            links = root.find('m:hyperlinks', NS)
            if links is not None:
                root.remove(links)
        result = io.BytesIO()
        with zipfile.ZipFile(result, 'w') as target:
            for info in source.infolist():
                target.writestr(info, ET.tostring(root) if info.filename == sheet_path else source.read(info))
        return result.getvalue()


def record(**changes):
    return dict(name='2026测试展会', venue='测试展馆', group='推荐',
                startDate='2026-11-27', endDate='2026-12-06', **changes)


def workbook():
    """Blank cells inside merged groups and hidden hyperlink targets reproduce source quirks."""
    headers = ['分类', '序号', '展会名称', '展会分类', '展会时间', '展会展馆',
               '推荐度', '级别', '主要内容', '展会规模', '参展商', '网站']
    values = [
        headers,
        ['AI机器人展会', 1, '2026机器人展', '科技', '2026年11月27日—12月06日', '展馆甲',
         '★★★★', '国际级', '机器人与养老', '展览面积：30000+㎡；\n参展观众：60000人次\n参展商：490余家', '/', '/'],
        ['', 2, '2027年份待核对展', '科技', '2026年11月19日—11月21日', '展馆乙'],
        ['推荐展会', 3, '无效日期展', '科技', '2026年11月30日—11月02日', '展馆丙'],
    ]
    rows = []
    for rn, vals in enumerate(values, 1):
        cells = ''.join('<c r="'+chr(65+i)+str(rn)+'" t="inlineStr"><is><t>'+escape(str(v))+'</t></is></c>'
                        for i, v in enumerate(vals))
        rows.append('<row r="'+str(rn)+'">'+cells+'</row>')
    root = ('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheetData>'+''.join(rows)+'</sheetData><mergeCells><mergeCell ref="A2:A3"/></mergeCells>'
            '<hyperlinks><hyperlink ref="L2" r:id="web"/></hyperlinks></worksheet>')
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        z.writestr('xl/workbook.xml', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                   '<sheets><sheet name="展会" sheetId="1" r:id="s1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr('xl/worksheets/sheet1.xml', root)
        z.writestr('xl/worksheets/_rels/sheet1.xml.rels', '<Relationships><Relationship Id="web" Target="https://example.org/expo" TargetMode="External"/></Relationships>')
    return out.getvalue()


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Exhibitions(Path(self.tmp.name))

    def tearDown(self):
        self.tmp.cleanup()

    def test_import_merged_categories_hyperlinks_units_and_repeat_skip(self):
        imported = self.store.import_xlsx(workbook(), '调研.xlsx', ADMIN)
        self.assertEqual((imported['added'], imported['skipped'], imported['failed']), (2, 0, 1))
        self.assertEqual(len(imported['warnings']), 1)
        listing = self.store.listing(ADMIN)
        self.assertEqual([t['name'] for t in listing['topics']], ['AI机器人'])
        self.assertTrue(all(i['group'] == '推荐' and len(i['topicIds']) == 1 for i in listing['items']))
        item = next(i for i in listing['items'] if i['name'] == '2026机器人展')
        self.assertEqual(item['endDate'], '2026-12-06')
        self.assertEqual((item['area'], item['visitors'], item['exhibitorCount']), ('30000+㎡', '60000人次', '490余家'))
        self.assertEqual(item['website'], 'https://example.org/expo')
        self.store.save(item | {'reason': '页面手动调整'}, MEMBER, item['id'], item['revision'])
        repeated = self.store.import_xlsx(workbook(), '调研.xlsx', ADMIN)
        self.assertEqual((repeated['added'], repeated['skipped'], repeated['failed']), (0, 2, 1))
        self.assertEqual(next(i for i in self.store.listing(ADMIN)['items'] if i['id'] == item['id'])['reason'], '页面手动调整')

    def test_concurrent_update_prevents_lost_writes_and_survives_restart(self):
        record_id = self.store.save(record(), ADMIN)['id']
        def write(reason):
            try:
                self.store.save(record(reason=reason), MEMBER, record_id, 1)
                return True
            except ExhibitionError as exc:
                self.assertEqual(exc.status, 409)
                return False
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(write, ['修改甲', '修改乙'])), 1)
        item = Exhibitions(Path(self.tmp.name)).listing(ADMIN)['items'][0]
        self.assertEqual(item['revision'], 2)
        self.assertEqual(item['updatedBy'], '企划同事')

    def test_archive_restore_topic_rename_delete_and_stale_edits(self):
        topic_id = self.store.topic({'action': 'create', 'name': '专题甲'}, ADMIN)['id']
        record_id = self.store.save(record(topicIds=[topic_id]), ADMIN)['id']
        self.store.topic({'action': 'rename', 'id': topic_id, 'revision': 1, 'name': '专题乙'}, ADMIN)
        self.assertEqual(self.store.listing(ADMIN)['topics'][0]['name'], '专题乙')
        with self.assertRaises(ExhibitionError):
            self.store.topic({'action': 'delete', 'id': topic_id, 'revision': 1}, ADMIN)
        self.store.topic({'action': 'delete', 'id': topic_id, 'revision': 2}, ADMIN)
        item = self.store.listing(ADMIN)['items'][0]
        self.assertEqual(item['topicIds'], [])
        self.assertEqual(item['revision'], 2)
        with self.assertRaises(ExhibitionError):
            self.store.save(record(topicIds=[topic_id]), ADMIN, record_id, 1)
        self.store.archive(record_id, 2, True, ADMIN)
        self.assertTrue(self.store.listing(ADMIN)['items'][0]['archived'])
        self.store.archive(record_id, 3, False, MEMBER)
        self.assertFalse(self.store.listing(ADMIN)['items'][0]['archived'])
        with self.assertRaises(ExhibitionError):
            self.store.save(record(), ADMIN)

    def test_dates_urls_stars_and_tbd_validation(self):
        invalid = [{'endDate': '2026-11-01'}, {'startDate': ''}, {'website': 'javascript:alert(1)'},
                   {'rating': True}, {'rating': 0}, {'group': '其他'}, {'venue': ''},
                   {'startDate': '2026-02-30'}, {'schedule': 'tbd'}]
        for change in invalid:
            with self.subTest(change=change), self.assertRaises(ExhibitionError):
                raw = record();raw.update(change);self.store.save(raw, ADMIN)
        raw = record();raw.update(startDate='', endDate='', schedule='postponed')
        self.store.save(raw, ADMIN)
        self.assertEqual(self.store.listing(ADMIN)['items'][0]['schedule'], 'postponed')
        with self.assertRaises(ExhibitionError):
            read_xlsx(b'not xlsx')

    def test_empty_shared_cells_are_ignored_but_invalid_indices_are_rejected(self):
        for value in ('missing', '', '   '):
            with self.subTest(value=value):
                self.assertEqual(len(read_xlsx(patched_workbook(workbook(), empty_shared=value))), 3)
        for value in ('-1', '999', 'not-an-index'):
            with self.subTest(value=value), self.assertRaises(ExhibitionError):
                read_xlsx(patched_workbook(workbook(), empty_shared=value))

    def test_original_scale_sequence_and_website_survive_import_and_edit(self):
        payload = patched_workbook(workbook(), {
            'J2': '展览面积20000㎡；预计观众60000+',
            'K2': '超2000家（其中电池储能企业超800家，18万㎡）',
            'L2': 'http:www.example.org/expo'}, remove_links=True)
        result = self.store.import_xlsx(payload, '原始格式.xlsx', ADMIN)
        self.assertEqual((result['added'], result['failed'], result['months']), (2, 1, ['2026-11']))
        item = next(i for i in self.store.listing(ADMIN)['items'] if i['name'] == '2026机器人展')
        self.assertEqual((item['area'], item['visitors'], item['exhibitorCount']), ('20000㎡', '60000+', '超2000家'))
        self.assertEqual(item['scaleRaw'], '展览面积20000㎡；预计观众60000+')
        self.assertEqual((item['sourceNumber'], item['sourceCategory']), ('1', 'AI机器人展会'))
        self.assertEqual(item['websiteRaw'], 'http:www.example.org/expo')
        self.assertEqual(item['website'], 'http://www.example.org/expo')
        self.assertEqual(len(item['warnings']), 1)
        self.store.save(item | {'reason': '手工维护'}, MEMBER, item['id'], item['revision'])
        self.assertEqual(self.store.import_xlsx(payload, '原始格式.xlsx', ADMIN)['skipped'], 2)
        saved = next(i for i in self.store.listing(ADMIN)['items'] if i['id'] == item['id'])
        self.assertEqual((saved['reason'], saved['scaleRaw']), ('手工维护', item['scaleRaw']))

    def test_invalid_import_website_is_plain_text_and_does_not_drop_exhibition(self):
        for value in ('javascript:alert(1)', 'data:text/html,test', '官网 待确认'):
            with self.subTest(value=value):
                parsed = read_xlsx(patched_workbook(workbook(), {'L2': value}, remove_links=True))[0][2]
                self.assertEqual(parsed['website'], '')
                self.assertEqual(parsed['websiteRaw'], value)
                result = self.store.import_xlsx(patched_workbook(workbook(), {'L2': value}, remove_links=True), '网站待核对.xlsx', ADMIN)
                self.assertEqual(result['failed'], 1)  # Only the separate invalid-date fixture fails.

    def test_exhibitor_qualifiers_and_promotional_text(self):
        for text, expected in [('400余家', '400余家'), ('1000+', '1000+'), ('近300家', '近300家'),
                               ('本届约700余家参展企业、860个展位', '本届约700余家参展企业'),
                               ('预计超1200家（官方预计1600+家）', '预计超1200家'),
                               ('10.聚焦健康行业发展，600万的专业经销商数据库', ''),
                               ('CIHIE建立超过50万+条买家数据库', '')]:
            with self.subTest(text=text):
                self.assertEqual(scale_fields('', text)['exhibitorCount'], expected)

    def test_download_template_accepts_user_rows_and_does_not_import_instructions(self):
        template = (Path(__file__).resolve().parents[1] / 'backend/assets/exhibitions-import-template.xlsx').read_bytes()
        with self.assertRaisesRegex(ExhibitionError, '未找到展会记录'):
            read_xlsx(template)
        payload = patched_workbook(template, {'A2': '推荐展会', 'B2': '01', 'C2': '2026模板验收展',
            'D2': '科技', 'E2': '2026年11月30日—12月02日', 'F2': '临时展馆', 'G2': '★★★★',
            'J2': '展览面积20000㎡；预计观众60000+', 'K2': '400余家', 'M2': '上海', 'N2': '合成理由', 'O2': '科技、AI机器人'})
        result = self.store.import_xlsx(payload, '已填写模板.xlsx', ADMIN)
        self.assertEqual((result['added'], result['failed']), (1, 0))
        item = self.store.listing(ADMIN)['items'][0]
        self.assertEqual((item['sourceNumber'], item['endDate'], item['city'], item['reason']), ('01', '2026-12-02', '上海', '合成理由'))
        self.assertEqual(len(item['topicIds']), 2)

    def test_legacy_records_have_optional_field_defaults(self):
        record_id = self.store.save(record(), ADMIN)['id']
        with self.store.db() as db:
            data = json.loads(db.execute('SELECT data FROM exhibition WHERE id=?', (record_id,)).fetchone()[0])
            for key in ('scaleRaw', 'sourceNumber', 'sourceCategory', 'websiteRaw'):
                data.pop(key)
            db.execute('UPDATE exhibition SET data=? WHERE id=?', (json.dumps(data), record_id))
        item = self.store.listing(ADMIN)['items'][0]
        self.assertEqual(item['scaleRaw'], '')
        self.store.save(item, ADMIN, record_id, item['revision'])


class TemplateHTTPTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-exhibition-http-')
        data = Path(self.tmp.name)
        self.identity = Identity(data / 'identity.sqlite3')
        password, salt = secrets.token_urlsafe(20), secrets.token_hex(16)
        self.identity.bootstrap('audit', '合成管理员', salt, self.identity.password_hash(password, salt), 'v2-audit')
        self.token, _ = self.identity.login('audit', password, False)
        self.identity.change_password(self.token, password, password + '-new')
        self.token, _ = self.identity.login('audit', password + '-new', False)
        self.server = Server(SimpleNamespace(port=0, data=data), self.identity, None)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join(); self.tmp.cleanup()

    def request(self, token=None, method='GET'):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=10)
        conn.request(method, PREFIX + '/import-template', headers={'Cookie': 'bg_platform_session=' + token} if token else {})
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        conn.close()
        return result

    def test_template_get_head_and_live_identity_authority(self):
        self.assertEqual(self.request()[0], 401)
        status, headers, body = self.request(self.token)
        self.assertEqual(status, 200)
        self.assertIn('spreadsheetml.sheet', headers['Content-Type'])
        self.assertIn('attachment', headers['Content-Disposition'])
        self.assertTrue(body.startswith(b'PK'))
        self.assertEqual(self.request(self.token, 'HEAD')[2], b'')
        account = self.identity.current(self.token)
        with self.identity.db() as db:
            db.execute('UPDATE account SET active=0 WHERE id=?', (account['id'],))
        self.assertEqual(self.request(self.token)[0], 401)



if __name__ == "__main__": unittest.main()
