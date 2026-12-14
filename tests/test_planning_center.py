import io
import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))

from ppt_ooxml import (
    NS,
    compose_presentation,
    create_minimal_base_pptx,
    inspect_and_unpack,
    validate_pptx_package,
)
from planning_center import PlanningCenter, PlanningCenterError
from research import Research
from identity import Identity
from http_server import Server


def make_synthetic_pptx(brand_hex='C00000', accent2_hex='EBA64B', title='示例标题', body='示例正文', include_fake_font=True, include_table=True):
    """Build a synthetic multi-theme .pptx with hardcoded brand colors, optional embedded font, and optional native table."""
    base = create_minimal_base_pptx({'accent1': brand_hex, 'accent2': accent2_hex})
    buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(base), 'r') as zin, zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == '[Content_Types].xml':
                txt = data.decode('utf-8')
                extra = '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
                extra += '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
                if include_fake_font:
                    extra += '<Override PartName="/ppt/fonts/font1.fntdata" ContentType="application/x-fontdata"/>'
                txt = txt.replace('</Types>', extra + '</Types>')
                data = txt.encode('utf-8')
            elif item.filename == 'ppt/presentation.xml':
                txt = data.decode('utf-8')
                txt = txt.replace('<p:sldIdLst/>', '<p:sldIdLst><p:sldId id="256" r:id="rId10"/></p:sldIdLst>')
                if include_fake_font:
                    txt = txt.replace('</p:presentation>', '<p:embeddedFontLst><p:embeddedFont><p:font typeface="FakeCJK"/><p:regular r:id="rId11"/></p:embeddedFont></p:embeddedFontLst></p:presentation>')
                data = txt.encode('utf-8')
            elif item.filename == 'ppt/_rels/presentation.xml.rels':
                txt = data.decode('utf-8')
                rel_extra = '<Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>'
                rel_extra += '<Relationship Id="rId12" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme2.xml"/>'
                if include_fake_font:
                    rel_extra += '<Relationship Id="rId11" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font1.fntdata"/>'
                txt = txt.replace('</Relationships>', rel_extra + '</Relationships>')
                data = txt.encode('utf-8')
            zout.writestr(item.filename, data)

        # Secondary theme2.xml (tests multi-theme color sync!)
        zout.writestr('ppt/theme/theme2.xml', zin.read('ppt/theme/theme1.xml'))
        if include_fake_font:
            zout.writestr('ppt/fonts/font1.fntdata', b'F' * 204800)

        tbl_xml = ''
        if include_table:
            tbl_xml = f'''<p:graphicFrame>
              <p:nvGraphicFramePr><p:cNvPr id="30" name="Table 1"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
              <p:xfrm><a:off x="500000" y="3400000"/><a:ext cx="11000000" cy="2400000"/></p:xfrm>
              <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
                <a:tbl><a:tblPr firstRow="1"/><a:tblGrid><a:gridCol w="5500000"/><a:gridCol w="5500000"/></a:tblGrid>
                  <a:tr h="420000">
                    <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1200" b="1"/><a:t>列A</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="{brand_hex}"/></a:solidFill></a:tcPr></a:tc>
                    <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1200" b="1"/><a:t>列B</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="{brand_hex}"/></a:solidFill></a:tcPr></a:tc>
                  </a:tr>
                  <a:tr h="420000">
                    <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1100"/><a:t>示例1</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:tcPr></a:tc>
                    <a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1100"/><a:t>说明1</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:tcPr></a:tc>
                  </a:tr>
                </a:tbl>
              </a:graphicData></a:graphic>
            </p:graphicFrame>'''

        slide_xml = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="{NS['a']}" xmlns:r="{NS['r']}" xmlns:p="{NS['p']}">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="10" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="500000" y="300000"/><a:ext cx="9000000" cy="600000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{brand_hex}"/></a:solidFill></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="2400" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>{title}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="11" name="Body"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="500000" y="1200000"/><a:ext cx="9000000" cy="1800000"/></a:xfrm>
          <a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{accent2_hex}"/></a:solidFill></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1400"><a:solidFill><a:srgbClr val="1A1A1A"/></a:solidFill></a:rPr><a:t>{body}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      {tbl_xml}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>'''
        zout.writestr('ppt/slides/slide1.xml', slide_xml.encode('utf-8'))
        zout.writestr(
            'ppt/slides/_rels/slide1.xml.rels',
            f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="{NS['rel']}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>'''.encode('utf-8'),
        )
    return buf.getvalue()


class PptOoxmlTest(unittest.TestCase):
    def test_unpack_wash_strip_fonts_and_cross_pack_compose(self):
        red_pptx = make_synthetic_pptx('C00000', 'EBA64B', '人大原页标题', '人大原页正文', include_fake_font=True, include_table=True)
        blue_pptx = make_synthetic_pptx('2B60FF', '6096E6', '语音转写封面', '语音转写副标题', include_fake_font=False, include_table=False)

        unpacked_red = inspect_and_unpack(red_pptx, strip_embedded_fonts=True, wash_colors=True)
        self.assertGreater(unpacked_red['washedColorNodes'], 0)
        self.assertLess(unpacked_red['cleanedBytes'], unpacked_red['originalBytes'])
        self.assertEqual(len(unpacked_red['layouts']), 1)
        self.assertEqual(len(unpacked_red['layouts'][0]['tables']), 1)
        with zipfile.ZipFile(io.BytesIO(unpacked_red['cleanedPptx'])) as z:
            self.assertFalse(any(n.startswith('ppt/fonts/') for n in z.namelist()))
            s1 = ET.fromstring(z.read('ppt/slides/slide1.xml'))
            scheme_vals = [el.attrib.get('val') for el in s1.findall('.//a:schemeClr', NS)]
            self.assertIn('accent1', scheme_vals)

        unpacked_blue = inspect_and_unpack(blue_pptx, strip_embedded_fonts=True, wash_colors=True)

        # Compose deck combining Pack Blue slide 1 + Pack Red slide 1 (with 7-row auto-paginated table) + Built-in slide
        composed, audit = compose_presentation(
            {
                'title': '跨包合成验证企划',
                'slides': [
                    {'kind': 'cloned', 'packId': 'blue', 'slideNo': 1, 'slots': {'10': '新封面标题', '11': '新副标题'}},
                    {
                        'kind': 'cloned',
                        'packId': 'red',
                        'slideNo': 1,
                        'slots': {'10': '跨包资质清单', '11': '全新说明'},
                        'titleSlotId': '10',
                        'table': {
                            'index': 0,
                            'headers': ['资质名称', '状态'],
                            'rows': [[f'认证-{i}', '已具备'] for i in range(1, 8)],
                            'maxRowsPerSlide': 4,
                        },
                    },
                    {
                        'kind': 'builtin',
                        'chapter': '06',
                        'title': '内置动态表验证',
                        'subtitle': '自动分页',
                        'table': {'headers': ['阶段', '人天'], 'rows': [['阶段1', '10'], ['阶段2', '20']], 'maxRowsPerSlide': 6},
                    },
                ],
            },
            theme_colors={'accent1': '059669', 'accent2': '0284C7', 'dk1': '1A1A1A', 'lt1': 'FFFFFF', 'dk2': '064E3B', 'lt2': 'ECFDF5'},
            pack_bytes_map={'red': unpacked_red['cleanedPptx'], 'blue': unpacked_blue['cleanedPptx']},
        )
        # 1 (blue) + 2 (red 7 rows @ 4/slide) + 1 (builtin) = 4 slides!
        self.assertEqual(audit['slideCount'], 4)
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(composed)) as z:
            # Verify ALL theme XMLs were synced to target accent1=059669!
            theme_files = [n for n in z.namelist() if n.startswith('ppt/theme/') and n.endswith('.xml')]
            self.assertGreaterEqual(len(theme_files), 2)
            for tf in theme_files:
                troot = ET.fromstring(z.read(tf))
                a1 = troot.find('.//a:clrScheme/a:accent1/a:srgbClr', NS)
                self.assertEqual(a1.attrib['val'], '059669', tf)
            # Verify pagination title and text replacement
            s2_txt = ''.join(t.text for t in ET.fromstring(z.read('ppt/slides/slide2.xml')).findall('.//a:t', NS) if t.text)
            s3_txt = ''.join(t.text for t in ET.fromstring(z.read('ppt/slides/slide3.xml')).findall('.//a:t', NS) if t.text)
            self.assertIn('跨包资质清单（1/2）', s2_txt)
            self.assertIn('跨包资质清单（2/2）', s3_txt)
            self.assertNotIn('人大原页标题', s2_txt)


class PlanningCenterStoreAndHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data_dir = Path(self.tmp.name)
        self.store = PlanningCenter(self.data_dir)
        self.alice = {'id': 'u_alice', 'name': 'Alice', 'role': 'user', 'modules': ['bg']}
        self.admin = {'id': 'u_admin', 'name': 'Admin', 'role': 'admin', 'modules': ['bg']}

    def test_pack_permissions_and_import_activation_separation(self):
        raw = make_synthetic_pptx('C00000', 'EBA64B', '测试页', '内容')
        # Normal user cannot import shared pack
        with self.assertRaises(PlanningCenterError) as ctx:
            self.store.unpack_pptx(self.alice, 'a.pptx', raw, scope='shared')
        self.assertEqual(ctx.exception.status, 403)

        # Admin imports shared pack -> starts as draft, invisible to normal user until activated
        shared = self.store.unpack_pptx(self.admin, '公共素材.pptx', raw, scope='shared')
        self.assertEqual(shared['status'], 'draft')
        self.assertNotIn(shared['id'], [p['id'] for p in self.store.list_packs(self.alice)])

        # Admin activates -> now visible to normal user, still unmanageable by normal user
        shared = self.store.manage_pack(self.admin, shared['id'], 'activate', shared['revision'])
        self.assertEqual(shared['status'], 'active')
        self.assertIn(shared['id'], [p['id'] for p in self.store.list_packs(self.alice)])
        with self.assertRaises(PlanningCenterError) as ctx2:
            self.store.manage_pack(self.alice, shared['id'], 'delete')
        self.assertEqual(ctx2.exception.status, 403)

        # Normal user imports personal pack -> admin cannot see or touch it
        personal = self.store.unpack_pptx(self.alice, '个人素材.pptx', raw, scope='personal')
        self.assertNotIn(personal['id'], [p['id'] for p in self.store.list_packs(self.admin)])

    def test_project_isolation_conflict_research_and_exports(self):
        # Create an owned research project to test read-only linkage
        res_store = Research(self.data_dir / 'research.sqlite3')
        rproj = res_store.create(self.alice['id'], {'name': '测试行业调研'})
        created_tree = res_store.structure(self.alice['id'], rproj['id'], {'action': 'create', 'title': '利好政策', 'revision': rproj['revision']})
        first_node = created_tree['nodes'][0]
        res_store.write(self.alice['id'], first_node['id'], {
            'key': 'req-seed-0001',
            'revision': first_node['revision'],
            'title': '利好政策',
            'content': {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': '国家信创专项资金扶持政策'}]}]},
        })

        # Alice creates a System V4 planning project linked to her research
        proj = self.store.create_project(self.alice, {
            'name': '智慧会议新企划',
            'preset': 'system-v4',
            'themePackId': 'builtin-gov-red',
            'researchProjectId': rproj['id'],
        })
        self.assertGreaterEqual(len(proj['sections']), 25)
        self.assertEqual(proj['research_project_name'], '测试行业调研')

        # Admin CANNOT access Alice's project
        self.assertEqual(self.store.list_projects(self.admin), [])
        with self.assertRaises(PlanningCenterError) as ctx:
            self.store.get_project(self.admin, proj['id'])
        self.assertEqual(ctx.exception.status, 404)

        # Read-only research snippet extraction
        snippets = self.store.research_snippets(self.alice, proj['id'])
        self.assertTrue(snippets['linked'])
        self.assertTrue(any('信创专项资金' in s['excerpt'] for s in snippets['items']))

        # Section save + optimistic revision conflict
        sec = proj['sections'][0]
        saved = self.store.save_section(self.alice, proj['id'], sec['id'], {
            'revision': sec['revision'],
            'title': '修改后的封面页',
            'slots': {'sp:10': '修改后的封面页'},
        })
        self.assertEqual(saved['revision'], sec['revision'] + 1)
        with self.assertRaises(PlanningCenterError) as c_err:
            self.store.save_section(self.alice, proj['id'], sec['id'], {'revision': sec['revision'], 'title': '过期写入'})
        self.assertEqual(c_err.exception.status, 409)

        # Export native .pptx and verify ZIP/OOXML
        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-tech-blue'})
        self.assertGreater(exp['slideCount'], 0)
        file_obj = self.store.get_export_file(self.alice, proj['id'], exp['id'])
        audit = validate_pptx_package(file_obj['payload'])
        self.assertEqual(audit['brokenRels'], 0)

        # Upload WPS final .pptx and download it back
        wps_bytes = make_synthetic_pptx('2B60FF', '6096E6', 'WPS精调终版', '已人工排版完成', include_fake_font=False)
        final_rec = self.store.upload_final_pptx(self.alice, proj['id'], '终版汇报.pptx', wps_bytes, note='已完成WPS精调')
        self.assertEqual(final_rec['kind'], 'wps_final')
        got = self.store.get_export_file(self.alice, proj['id'], final_rec['id'])
        self.assertEqual(got['payload'], wps_bytes)

    def test_http_end_to_end_and_legacy_projects_untouched(self):
        import secrets
        identity = Identity(self.data_dir / 'identity.sqlite3')
        admin_pw = secrets.token_urlsafe(16)
        salt = secrets.token_hex(16)
        identity.bootstrap('admin', '测试管理员', salt, identity.password_hash(admin_pw, salt), 'v2-admin')
        token, status = identity.login('admin', admin_pw, False)
        self.assertEqual(status, 200)
        identity.change_password(token, admin_pw, 'NewStrongPass123!')
        token, status = identity.login('admin', 'NewStrongPass123!', False)
        self.assertEqual(status, 200)

        class DummySettings:
            port = 0
            data = self.data_dir
            def provision_account(self, *args, **kwargs):
                pass

        server = Server(DummySettings(), identity, modules=None)
        port = server.server_port
        th = threading.Thread(target=server.serve_forever, daemon=True)
        th.start()
        self.addCleanup(lambda: (server.shutdown(), server.server_close()))

        origin = f'http://127.0.0.1:{port}'
        headers = {'Cookie': f'bg_platform_session={token}', 'Origin': origin, 'Content-Type': 'application/json'}

        def req(method, path, body=None, raw_bytes=None, extra_headers=None):
            h = dict(headers)
            if extra_headers:
                h.update(extra_headers)
            data = raw_bytes if raw_bytes is not None else (json.dumps(body).encode() if body is not None else None)
            r = urllib.request.Request(origin + path, data=data, headers=h, method=method)
            with urllib.request.urlopen(r) as resp:
                return resp.status, resp.read()

        # 1. Legacy planning-projects still works
        st, raw = req('GET', '/platform/v2/planning-projects')
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(raw)['items'], [])

        # 2. Planning Center meta + pack unpack + activate
        st, raw = req('GET', '/platform/v2/planning-center/meta')
        self.assertEqual(st, 200)
        self.assertTrue(json.loads(raw)['canManageSharedPacks'])

        pptx_raw = make_synthetic_pptx('C00000', 'EBA64B', 'HTTP真页', 'HTTP正文')
        st, raw = req(
            'POST',
            '/platform/v2/planning-center/packs/unpack?scope=shared&stripFonts=1',
            raw_bytes=pptx_raw,
            extra_headers={'Content-Type': 'application/octet-stream', 'X-Filename': 'http-sample.pptx'},
        )
        self.assertEqual(st, 201)
        pack = json.loads(raw)
        layout_id = pack['layouts'][0]['id']
        req('POST', f"/platform/v2/planning-center/packs/{pack['id']}/activate", {'revision': pack['revision']})

        # 3. Create project, bind true-slide layout, export & download
        st, raw = req('POST', '/platform/v2/planning-center/projects', {'name': 'HTTP企划验证', 'preset': 'blank', 'themePackId': 'builtin-tech-blue'})
        self.assertEqual(st, 201)
        proj = json.loads(raw)
        sec = proj['sections'][0]
        req('POST', f"/platform/v2/planning-center/projects/{proj['id']}/sections/{sec['id']}", {
            'revision': sec['revision'],
            'layoutId': layout_id,
            'editorMode': 'slots',
            'slots': {'sp:10': 'HTTP替换后的标题', 'sp:11': 'HTTP替换后的正文'},
        })
        st, raw = req('POST', f"/platform/v2/planning-center/projects/{proj['id']}/export-pptx", {'themePackId': 'builtin-tech-blue'})
        self.assertEqual(st, 201)
        exp = json.loads(raw)
        st, dl_bytes = req('GET', f"/platform/v2/planning-center/projects/{proj['id']}/exports/{exp['id']}/download")
        self.assertEqual(st, 200)
        audit = validate_pptx_package(dl_bytes)
        self.assertEqual(audit['brokenRels'], 0)
        self.assertGreaterEqual(audit['slideCount'], 2)

    def test_independent_color_and_single_page_layout_zip_lifecycle(self):
        # 1. Manual pure Color Theme creation (non-admin blocked from shared; personal draft -> activate)
        with self.assertRaises(PlanningCenterError) as err:
            self.store.create_color_pack(self.alice, {'name': '禁止共享色', 'scope': 'shared', 'accentPrimary': 'C8232C'})
        self.assertEqual(err.exception.status, 403)

        color_draft = self.store.create_color_pack(self.alice, {
            'name': '个人深翠色', 'scope': 'personal', 'accentPrimary': '0F766E', 'accentSecondary': '14B8A6',
        })
        self.assertEqual(color_draft['status'], 'draft')
        color_active = self.store.manage_pack(self.alice, color_draft['id'], 'activate', color_draft['revision'])
        self.assertEqual(color_active['status'], 'active')

        # 2. Multi-slide staging inspect -> single-page pruned extraction
        raw_pptx = make_synthetic_pptx('C00000', 'EBA64B', '单页母版标题', '单页装饰保留文')
        staged = self.store.inspect_pptx_for_layouts(self.admin, 'multi-source.pptx', raw_pptx)
        self.assertEqual(staged['slideCount'], 1)
        extracted = self.store.extract_layouts_from_staging(self.admin, {
            'stagingId': staged['stagingId'],
            'scope': 'shared',
            'selections': [{'slideNo': 1, 'name': 'AI功能单页版', 'targetSections': ['ai-plan', 'cover']}],
        })
        self.assertEqual(extracted['count'], 1)
        lay = extracted['items'][0]
        self.assertEqual(lay['status'], 'draft')
        self.assertTrue(lay['standalone'])
        self.assertNotIn(lay['id'], [x['id'] for x in self.store.list_layouts(self.alice)])

        # 3. 30-second slot calibration: lock the body slot as decorative, rename title slot
        slots_payload = []
        for s in lay['slots']:
            if s['spId'] == '11':
                slots_payload.append({'id': s['id'], 'label': '锁定装饰', 'locked': True, 'maxChars': s['maxChars']})
            else:
                slots_payload.append({'id': s['id'], 'label': '主标题业务槽', 'locked': False, 'maxChars': 40})
        lay = self.store.configure_layout(self.admin, lay['id'], {
            'revision': lay['revision'],
            'name': 'AI功能单页版-校准',
            'recommendedSections': ['cover', 'ai-plan'],
            'slots': slots_payload,
        })
        tiny_png = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
            b'\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        lay = self.store.upload_layout_preview(self.admin, lay['id'], 'wps-shot.png', tiny_png)
        self.assertTrue(lay['hasPreview'])
        self.assertEqual(self.store.get_layout_preview(self.admin, lay['id'])['payload'], tiny_png)

        lay = self.store.manage_layout(self.admin, lay['id'], 'activate', lay['revision'])
        alice_ai_layouts = self.store.list_layouts(self.alice, section_code='ai-plan', status='active')
        self.assertIn(lay['id'], [x['id'] for x in alice_ai_layouts])

        # 4. Bind standalone layout & verify locked decorative slot is NOT overwritten during export
        proj = self.store.create_project(self.alice, {'name': '单页版式验证', 'preset': 'blank', 'themePackId': color_active['id']})
        sec = proj['sections'][0]
        self.store.save_section(self.alice, proj['id'], sec['id'], {
            'revision': sec['revision'],
            'layoutId': lay['id'],
            'editorMode': 'slots',
            'slots': {'sp:10': '全新单页标题', 'sp:11': '绝不应覆盖锁定装饰'},
        })
        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': color_active['id']})
        exported_bytes = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
        self.assertEqual(validate_pptx_package(exported_bytes)['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(exported_bytes), 'r') as z:
            s1_txt = ''.join(t.text for t in ET.fromstring(z.read('ppt/slides/slide1.xml')).findall('.//a:t', NS) if t.text)
            self.assertIn('全新单页标题', s1_txt)
            self.assertIn('单页装饰保留文', s1_txt)
            self.assertNotIn('绝不应覆盖锁定装饰', s1_txt)

        # 5. Export standard .pc-layout.zip and re-import as Alice's personal draft layout
        exported_zip = self.store.export_layout_zip(self.alice, lay['id'])
        self.assertTrue(exported_zip['filename'].endswith('.zip'))
        reimported = self.store.import_layout_zip(self.alice, exported_zip['filename'], exported_zip['payload'], scope='personal')
        self.assertEqual(reimported['status'], 'draft')
        self.assertTrue(reimported['hasPreview'])
        self.assertIn('ai-plan', reimported['recommendedSections'])
        self.assertTrue(any(s.get('locked') for s in reimported['slots']))

        # 6. Outer bundle .zip containing multiple nested .pc-layout.zip files (e.g. Codex batch export)
        bundle_buf = io.BytesIO()
        with zipfile.ZipFile(bundle_buf, 'w', zipfile.ZIP_DEFLATED) as zb:
            zb.writestr('packages/01-cover.pc-layout.zip', exported_zip['payload'])
            zb.writestr('packages/02-ai.pc-layout.zip', exported_zip['payload'])
            zb.writestr('README.md', '# bundle docs')
            zb.writestr('__MACOSX/packages/._01-cover.pc-layout.zip', b'junk')
        batch_res = self.store.import_layout_zip(self.alice, '素材-版式包合集.zip', bundle_buf.getvalue(), scope='personal')
        self.assertTrue(batch_res['bundle'])
        self.assertEqual(batch_res['count'], 2)
        self.assertEqual(len(batch_res['items']), 2)
        for item in batch_res['items']:
            self.assertEqual(item['status'], 'draft')
            self.assertTrue(item['hasPreview'])
            self.assertIn('ai-plan', item['recommendedSections'])

    def test_semantic_a_to_b_to_a_lossless_swap_zero_leaks_and_overflow_warning(self):
        # Create Layout A and Layout B with completely different reference sample texts
        pptx_a = make_synthetic_pptx('C8232C', 'D97706', '参考稿A旧标题', '参考稿A旧说明')
        pptx_b = make_synthetic_pptx('2B60FF', '6096E6', '参考稿B旧标题', '参考稿B旧说明')
        lay_a = self.store.import_single_pptx_layout(self.admin, 'layout-a.pptx', pptx_a, scope='shared', section_code='value')
        lay_b = self.store.import_single_pptx_layout(self.admin, 'layout-b.pptx', pptx_b, scope='shared', section_code='value')
        lay_a = self.store.manage_layout(self.admin, lay_a['id'], 'activate', lay_a['revision'])
        lay_b = self.store.manage_layout(self.admin, lay_b['id'], 'activate', lay_b['revision'])

        # Confirm both auto-assigned canonical semantic keys (title + headline/item)
        self.assertTrue(any(s.get('semanticKey') == 'title' for s in lay_a['slots']))
        self.assertTrue(any(s.get('semanticKey') == 'title' for s in lay_b['slots']))

        # Create project & upload replaceable product image
        proj = self.store.create_project(self.alice, {'name': '语义换版盲测', 'preset': 'blank', 'themePackId': 'builtin-gov-red'})
        tiny_png = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
            b'\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        media = self.store.upload_project_media(self.alice, proj['id'], 'product.png', tiny_png)
        self.assertEqual(self.store.get_project_media(self.alice, proj['id'], media['mediaId'])['payload'], tiny_png)

        sec = proj['sections'][0]
        long_title = '超长核心标题1234567890_绝不擅自截断文案_指标98.5%_三年1.85亿元'
        cm = {
            'title': long_title,
            'headline': '核心结论：端云协同降本 65%',
            'items': [{'desc': '核心要点数据 300 终端 ≤180ms'}],
            'images': {'image_1': {'mediaId': media['mediaId'], 'filename': 'product.png', 'url': media['url']}},
        }

        # Execute Layout A -> B -> A round-trip using semantic contentModel only (empty slots map!)
        for target_lay, old_leak in ((lay_a, '参考稿A旧标题'), (lay_b, '参考稿B旧标题'), (lay_a, '参考稿A旧标题')):
            saved = self.store.save_section(self.alice, proj['id'], sec['id'], {
                'revision': sec['revision'],
                'layoutId': target_lay['id'],
                'editorMode': 'slots',
                'slots': {},
                'contentModel': cm,
                'layoutLocked': target_lay['id'] == lay_b['id'],
            })
            sec = saved
            self.assertEqual(sec['layoutLocked'], target_lay['id'] == lay_b['id'])
            exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-tech-blue'})
            # Overflow warning must be emitted without truncating text
            self.assertTrue(len(exp.get('overflowWarnings') or []) >= 1)
            dl = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
            self.assertEqual(validate_pptx_package(dl)['brokenRels'], 0)
            with zipfile.ZipFile(io.BytesIO(dl), 'r') as z:
                s1_txt = ''.join(t.text for t in ET.fromstring(z.read('ppt/slides/slide1.xml')).findall('.//a:t', NS) if t.text)
                self.assertIn(long_title, s1_txt)
                self.assertNotIn(old_leak, s1_txt)

    def test_three_zone_chrome_assets_and_ooxml_composition(self):
        # 1. Seeded builtin chrome assets (6 headers + 4 backgrounds) are visible and read-only
        all_chrome = self.store.list_chrome_assets(self.alice)
        self.assertGreaterEqual(len([c for c in all_chrome if c['kind'] == 'header' and c['builtin']]), 6)
        self.assertGreaterEqual(len([c for c in all_chrome if c['kind'] == 'background' and c['builtin']]), 4)
        with self.assertRaises(PlanningCenterError) as err:
            self.store.manage_chrome_asset(self.admin, 'builtin-hdr-slant', 'delete')
        self.assertEqual(err.exception.status, 403)

        # 2. Upload custom background image (draft -> configure -> activate; non-admin blocked from shared)
        tiny_png = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
            b'\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        with self.assertRaises(PlanningCenterError) as err2:
            self.store.upload_background_image(self.alice, 'bg.png', tiny_png, scope='shared')
        self.assertEqual(err2.exception.status, 403)

        bg = self.store.upload_background_image(self.alice, 'tech-wave.png', tiny_png, scope='personal')
        self.assertEqual(bg['status'], 'draft')
        self.assertTrue(bg['mediaUrl'])
        bg = self.store.configure_chrome_asset(self.alice, bg['id'], {
            'revision': bg['revision'], 'name': '科技浅波纹底图', 'config': {'veilOpacity': 0.25, 'tintWithAccent': True},
        })
        bg = self.store.manage_chrome_asset(self.alice, bg['id'], 'activate', bg['revision'])
        self.assertEqual(bg['status'], 'active')
        self.assertEqual(self.store.get_chrome_media(self.alice, bg['id'])['payload'], tiny_png)

        # 3. Extract custom top header from a real synthetic .pptx (draft -> activate)
        src_pptx = make_synthetic_pptx('FF7A00', 'A8ECFC', '原页顶栏主标题', '下方正文区域')
        hdr = self.store.extract_header_pptx(self.admin, 'brand-header.pptx', src_pptx, scope='shared', slide_no=1)
        self.assertEqual(hdr['status'], 'draft')
        self.assertGreaterEqual(hdr['config']['shapeCount'], 1)
        hdr = self.store.manage_chrome_asset(self.admin, hdr['id'], 'activate', hdr['revision'])

        # 4. Bind project global background + header, bind a full-page layout with chromeMode='apply' (strip original chrome), export & audit!
        lay = self.store.import_single_pptx_layout(self.admin, 'full-slide.pptx', src_pptx, scope='shared', section_code='overview')
        lay = self.store.manage_layout(self.admin, lay['id'], 'activate', lay['revision'])
        proj = self.store.create_project(self.alice, {'name': '三分区导出验证', 'preset': 'system-v4', 'themePackId': 'builtin-gov-red'})
        proj = self.store.manage_project(self.alice, proj['id'], {
            'action': 'update', 'revision': proj['revision'],
            'backgroundId': bg['id'], 'headerId': 'builtin-hdr-slant',
        })
        self.assertEqual(proj['background_id'], bg['id'])
        self.assertEqual(proj['header_id'], 'builtin-hdr-slant')

        overview_sec = next(s for s in proj['sections'] if s['code'] == 'overview')
        self.store.save_section(self.alice, proj['id'], overview_sec['id'], {
            'revision': overview_sec['revision'],
            'layoutId': lay['id'],
            'editorMode': 'slots',
            'chromeMode': 'apply',
            'slots': {'sp:11': '三分区新正文内容'},
        })
        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-gov-red'})
        dl = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
        audit = validate_pptx_package(dl)
        self.assertEqual(audit['brokenRels'], 0)
        self.assertGreaterEqual(audit['slideCount'], 2)

        # Also test exporting with custom extracted .pptx header
        proj = self.store.manage_project(self.alice, proj['id'], {
            'action': 'update', 'revision': proj['revision'],
            'backgroundId': 'builtin-bg-footer', 'headerId': hdr['id'],
        })
        exp2 = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-tech-blue'})
        dl2 = self.store.get_export_file(self.alice, proj['id'], exp2['id'])['payload']
        self.assertEqual(validate_pptx_package(dl2)['brokenRels'], 0)

        # 5. Strict zone cleanliness rejection gate: dirty zone='body' layout intruding into top header (y<14%) MUST be rejected!
        from ppt_ooxml import build_layout_zip
        dirty_zip = build_layout_zip(
            {'schema': 'qihbg-pc-layout/v1', 'zone': 'body', 'name': '脏内容包', 'layoutType': 'hero-summary', 'recommendedSections': ['overview']},
            src_pptx,
            [{'id': 'sp:10', 'spId': '10', 'role': 'title', 'label': '侵入页眉的标题', 'box': [0.05, 0.04, 0.6, 0.08], 'locked': False, 'sample': '脏标题'}],
            [], {}, [],
        )
        with self.assertRaises(PlanningCenterError) as err_dirty:
            self.store.import_layout_zip(self.admin, 'dirty-body.pc-layout.zip', dirty_zip, scope='shared')
        self.assertEqual(err_dirty.exception.status, 422)
        self.assertIn('区域冲突', str(err_dirty.exception))

        # 6. Clean zone='body' package (shifted cleanly into y >= 0.22) imports OK; mixed bundle auto-discards dirty & keeps clean!
        import re as _re
        clean_body_pptx = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(src_pptx), 'r') as zin:
            with zipfile.ZipFile(clean_body_pptx, 'w', zipfile.ZIP_DEFLATED) as zout:
                for it in zin.infolist():
                    raw = zin.read(it.filename)
                    if it.filename == 'ppt/slides/slide1.xml':
                        s_xml = _re.sub(r'y="\d+"', 'y="1600000"', raw.decode('utf-8'))
                        s_xml = _re.sub(r'cy="\d+"', 'cy="500000"', s_xml)
                        raw = s_xml.encode('utf-8')
                    zout.writestr(it, raw)
        clean_zip = build_layout_zip(
            {'schema': 'qihbg-pc-layout/v1', 'zone': 'body', 'name': '干净内容区', 'layoutType': 'hero-summary', 'recommendedSections': ['overview']},
            clean_body_pptx.getvalue(),
            [{'id': 'sp:11', 'spId': '11', 'role': 'body', 'label': '正文', 'box': [0.06, 0.24, 0.86, 0.4], 'locked': False, 'sample': '干净正文'}],
            [], {}, [],
        )
        mixed_bundle = io.BytesIO()
        with zipfile.ZipFile(mixed_bundle, 'w', zipfile.ZIP_DEFLATED) as zb:
            zb.writestr('01-dirty.pc-layout.zip', dirty_zip)
            zb.writestr('02-clean.pc-layout.zip', clean_zip)
        mixed_res = self.store.import_layout_zip(self.admin, 'mixed.zip', mixed_bundle.getvalue(), scope='shared')
        self.assertTrue(mixed_res['bundle'])
        self.assertEqual(mixed_res['count'], 1)
        self.assertEqual(mixed_res['items'][0]['zone'], 'body')
        self.assertEqual(len(mixed_res['skipped']), 1)

        # 7. Header extraction rejects source slides with a tall shape bridging header (y<14%) into body (y+h>20%)
        bridging_pptx = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(src_pptx), 'r') as zin:
            with zipfile.ZipFile(bridging_pptx, 'w', zipfile.ZIP_DEFLATED) as zout:
                for it in zin.infolist():
                    raw = zin.read(it.filename)
                    if it.filename == 'ppt/slides/slide1.xml':
                        raw = _re.sub(r'cy="\d+"', 'cy="4200000"', raw.decode('utf-8'), count=1).encode('utf-8')
                    zout.writestr(it, raw)
        with self.assertRaises(PlanningCenterError) as err_bridge:
            self.store.extract_header_pptx(self.admin, 'bridging.pptx', bridging_pptx.getvalue(), scope='shared', slide_no=1)
        self.assertEqual(err_bridge.exception.status, 422)
        self.assertIn('冲突元素', str(err_bridge.exception))

        # 8. Retina OOXML Vector Scene Graph endpoint returns exact vector shapes & mediaBaseUrl
        scene = self.store.get_layout_scene(self.alice, lay['id'])
        self.assertEqual(scene['version'], 1)
        self.assertGreaterEqual(len(scene['nodes']), 2)
        self.assertIn(f"/layouts/{lay['id']}/media", scene['mediaBaseUrl'])
        self.assertTrue(any(n['kind'] == 'shape' and n.get('text') for n in scene['nodes']))

        # 9. Normalize Codex-variant slots (int spId, missing id, text instead of sample) & nested colorMap without crashing!
        codex_variant_zip = build_layout_zip(
            {'schema': 'qihbg-pc-layout/v1', 'zone': 'body', 'name': '变体格式兼容包', 'layoutType': 'hero-summary', 'recommendedSections': ['overview']},
            clean_body_pptx.getvalue(),
            [{'spId': 11, 'box': [0.06, 0.24, 0.86, 0.4], 'text': '变体示例文字', 'label': '正文', 'locked': False, 'maxChars': 80, 'semanticKey': 'headline'}],
            [],
            {'schema': 'qihbg-pc-color-map/v1', 'accent1': {'originalSample': 'DF3139', 'themeSlot': 'accent1'}},
            [],
            images=[{'picId': 6, 'embedRid': 'rId2', 'box': [0.5, 0.2, 0.4, 0.5], 'role': 'replaceable', 'replaceable': True, 'semanticKey': 'image_1'}],
        )
        imp_var = self.store.import_layout_zip(self.admin, 'variant.pc-layout.zip', codex_variant_zip, scope='shared')
        self.assertEqual(imp_var['slots'][0]['id'], 'sp:11')
        self.assertEqual(imp_var['slots'][0]['spId'], '11')
        self.assertEqual(imp_var['slots'][0]['sample'], '变体示例文字')
        self.assertEqual(imp_var['images'][0]['id'], 'pic:6')
        self.assertEqual(imp_var['colorMap']['DF3139']['scheme'], 'accent1')

    def test_visual_calibration_apply_and_reset_original(self):
        import base64
        tiny_png_1 = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
            b'\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        tiny_png_2 = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde'
            b'\x00\x00\x00\x0cIDATx\x9cc\xf8\x0f\x04\x00\x00\x01\x01\x01\x00\x1a\x8e\x6d\x41\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        src_pptx = make_synthetic_pptx('FF7A00', 'A8ECFC', '校准原标题', '校准原正文')
        # Inject an embedded picture node into slide1 so we can also test replaceImage + delete
        from ppt_ooxml import NS as _NS
        buf = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(src_pptx), 'r') as zin:
            with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as zout:
                for it in zin.infolist():
                    raw = zin.read(it.filename)
                    if it.filename == 'ppt/slides/slide1.xml':
                        txt = raw.decode('utf-8')
                        pic_xml = (
                            '<p:pic xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
                            ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
                            ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                            '<p:nvPicPr><p:cNvPr id="30" name="图标 30"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>'
                            '<p:blipFill><a:blip r:embed="rId9"/><a:srcRect l="10000" t="10000" r="10000" b="10000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
                            '<p:spPr><a:xfrm><a:off x="600000" y="2200000"/><a:ext cx="600000" cy="600000"/></a:xfrm>'
                            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
                        )
                        txt = txt.replace('</p:spTree>', pic_xml + '</p:spTree>')
                        raw = txt.encode('utf-8')
                    elif it.filename == 'ppt/slides/_rels/slide1.xml.rels':
                        txt = raw.decode('utf-8')
                        rel = '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/icon30.png"/>'
                        txt = txt.replace('</Relationships>', rel + '</Relationships>')
                        raw = txt.encode('utf-8')
                    elif it.filename == '[Content_Types].xml':
                        txt = raw.decode('utf-8')
                        if 'Extension="png"' not in txt:
                            txt = txt.replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>')
                        raw = txt.encode('utf-8')
                    zout.writestr(it, raw)
                zout.writestr('ppt/media/icon30.png', tiny_png_1)

        lay = self.store.import_single_pptx_layout(self.admin, 'cal-test.pptx', buf.getvalue(), scope='shared', section_code='overview')
        self.assertFalse(lay['hasOriginalBackup'])
        scene0 = self.store.get_layout_scene(self.admin, lay['id'])
        shape_nodes = [n for n in scene0['nodes'] if n['kind'] == 'shape']
        pic_nodes = [n for n in scene0['nodes'] if n['kind'] == 'image']
        self.assertGreaterEqual(len(shape_nodes), 2)
        self.assertEqual(len(pic_nodes), 1)

        s_first = shape_nodes[0]
        s_second = shape_nodes[1]
        p_first = pic_nodes[0]
        b64_png2 = 'data:image/png;base64,' + base64.b64encode(tiny_png_2).decode('ascii')

        res = self.store.calibrate_layout_apply(self.admin, lay['id'], {
            'revision': lay['revision'],
            'name': '精调后的项目概述版式',
            'zone': 'body',
            'recommendedSections': ['overview', 'value'],
            'alsoActivate': True,
            'ops': [
                {'type': 'move', 'nodeId': s_first['id'], 'box': [0.08, 0.22, 0.42, 0.14]},
                {'type': 'text', 'nodeId': s_first['id'], 'text': '校准后新标题', 'fontSize': 18, 'bold': True, 'align': 'ctr'},
                {'type': 'color', 'nodeId': s_first['id'], 'target': 'fill', 'role': 'accent1'},
                {'type': 'color', 'nodeId': s_first['id'], 'target': 'stroke', 'role': 'accent2'},
                {'type': 'replaceImage', 'nodeId': p_first['id'], 'dataUrl': b64_png2},
                {'type': 'delete', 'nodeId': s_second['id']},
                {'type': 'reflowSafeZone'},
            ],
        })
        updated_lay = res['layout']
        scene1 = res['scene']
        self.assertEqual(updated_lay['name'], '精调后的项目概述版式')
        self.assertEqual(updated_lay['zone'], 'body')
        self.assertEqual(updated_lay['status'], 'active')
        self.assertTrue(updated_lay['hasOriginalBackup'])

        # Deleted node is gone; moved/recolored/edited shape and replaced image are updated natively in OOXML!
        ids1 = {n['id'] for n in scene1['nodes']}
        self.assertNotIn(s_second['id'], ids1)
        n_first1 = next(n for n in scene1['nodes'] if n['id'] == s_first['id'])
        self.assertEqual(n_first1['fill']['kind'], 'solid')
        self.assertEqual(n_first1['fill']['color']['scheme'], 'accent1')
        self.assertEqual(n_first1['stroke']['color']['scheme'], 'accent2')
        txt1 = ''.join(r['text'] for p in n_first1['text']['paragraphs'] for r in p['runs'])
        self.assertEqual(txt1, '校准后新标题')
        self.assertEqual(n_first1['text']['paragraphs'][0]['align'], 'ctr')
        n_pic1 = next(n for n in scene1['nodes'] if n['id'] == p_first['id'])
        self.assertNotEqual(n_pic1['rid'], p_first['rid'])
        self.assertIsNone(n_pic1.get('crop'))
        # Media endpoint serves the newly embedded PNG bytes!
        media_got = self.store.get_layout_media(self.admin, lay['id'], n_pic1['rid'])
        self.assertEqual(media_got['payload'], tiny_png_2)

        # Exporting a project with the calibrated layout yields a 100% valid PPTX (brokenRels == 0)
        proj = self.store.create_project(self.alice, {'name': '校准导出验证', 'preset': 'system-v4', 'themePackId': 'builtin-tech-blue'})
        ov = next(s for s in proj['sections'] if s['code'] == 'overview')
        self.store.save_section(self.alice, proj['id'], ov['id'], {
            'revision': ov['revision'], 'layoutId': lay['id'], 'editorMode': 'slots', 'slots': {},
        })
        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-tech-blue'})
        dl = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
        self.assertEqual(validate_pptx_package(dl)['brokenRels'], 0)

        # Reset to immutable original backup restores deleted node & original image rid!
        reset_res = self.store.reset_layout_original(self.admin, lay['id'], updated_lay['revision'])
        scene_restored = reset_res['scene']
        ids_restored = {n['id'] for n in scene_restored['nodes']}
        self.assertIn(s_second['id'], ids_restored)
        n_pic_restored = next(n for n in scene_restored['nodes'] if n['id'] == p_first['id'])
        self.assertEqual(n_pic_restored['rid'], p_first['rid'])

    def test_calibration_v2_rich_text_style_add_duplicate_zorder_and_icon_theme_sync_export(self):
        import base64
        from PIL import Image
        # Generate a real 16x16 blue (#2563EB) icon PNG with transparent corners & a white center pixel
        img = Image.new('RGBA', (16, 16), (0, 0, 0, 0))
        for x in range(2, 14):
            for y in range(2, 14):
                img.putpixel((x, y), (37, 99, 235, 255))
        img.putpixel((8, 8), (255, 255, 255, 255))
        ibuf = io.BytesIO()
        img.save(ibuf, format='PNG')
        blue_icon_png = ibuf.getvalue()
        blue_icon_b64 = 'data:image/png;base64,' + base64.b64encode(blue_icon_png).decode('ascii')

        src_pptx = make_synthetic_pptx('2563EB', '6096E6', '原稿标题', '原稿正文')
        lay = self.store.import_single_pptx_layout(self.admin, 'cal-v2.pptx', src_pptx, scope='shared', section_code='overview')
        scene0 = self.store.get_layout_scene(self.admin, lay['id'])
        s0 = next(n for n in scene0['nodes'] if n['kind'] == 'shape')

        res = self.store.calibrate_layout_apply(self.admin, lay['id'], {
            'revision': lay['revision'],
            'name': 'V2 精调版式',
            'zone': 'body',
            'recommendedSections': ['overview'],
            'alsoActivate': True,
            'ops': [
                # 1. Partial inline rich-text highlight (like "低端款、中端款、高端款" in accent1 + bold + underline!)
                {
                    'type': 'richText',
                    'nodeId': s0['id'],
                    'anchor': 't',
                    'paragraphs': [{
                        'align': 'l',
                        'lineHeight': 1.5,
                        'spaceAfterPt': 8,
                        'bullet': '•',
                        'bulletColor': {'scheme': 'accent1'},
                        'runs': [
                            {'text': '规划', 'sizePt': 14, 'bold': False, 'color': {'scheme': 'dk1'}, 'fontFamily': 'Microsoft YaHei'},
                            {'text': '低端款、中端款、高端款', 'sizePt': 14, 'bold': True, 'underline': True, 'color': {'scheme': 'accent1'}, 'fontFamily': 'Microsoft YaHei', 'letterSpacingPt': 1.5},
                            {'text': '三档产品。', 'sizePt': 14, 'bold': False, 'color': {'scheme': 'dk1'}},
                        ],
                    }],
                },
                # 2. Full shape appearance: 2-stop gradient + alpha + pill radius + dashed stroke + elevated shadow
                {
                    'type': 'style',
                    'nodeId': s0['id'],
                    'fillMode': 'gradient',
                    'fillRole': 'accent1',
                    'gradRole2': 'accent2',
                    'gradAngle': 90,
                    'fillAlpha': 0.2,
                    'geom': 'roundRect',
                    'adj': 30000,
                    'strokeRole': 'accent1',
                    'strokeWidthPt': 2.0,
                    'strokeDash': 'dash',
                    'shadow': 'elevated',
                },
                # 3. Add new pill, divider line, and blue icon bound to tintRole='accent1'
                {'type': 'addNode', 'nodeId': 'sp:9101', 'kind': 'pill', 'box': [0.1, 0.72, 0.18, 0.06], 'name': '新增胶囊', 'text': '高亮卖点'},
                {'type': 'addNode', 'nodeId': 'cxn:9102', 'kind': 'line', 'box': [0.1, 0.66, 0.8, 0.004], 'name': '分割线'},
                {'type': 'addNode', 'nodeId': 'pic:9103', 'kind': 'icon', 'box': [0.76, 0.24, 0.08, 0.14], 'name': 'AI图标', 'dataUrl': blue_icon_b64},
                # 4. Duplicate pill & bring to front
                {'type': 'duplicate', 'nodeId': 'sp:9101', 'newNodeId': 'sp:9104', 'offset': [0.2, 0.0]},
                {'type': 'zOrder', 'nodeId': 'sp:9104', 'direction': 'front'},
            ],
            'slots': [
                {'id': 'sp:9101', 'label': '新增胶囊', 'locked': False, 'sample': '高亮卖点', 'fontSize': 12, 'contentTopic': '核心亮点卖点', 'aiHint': '4~6字短标签'},
                {'id': 'sp:9104', 'label': '新增胶囊副本', 'locked': False, 'sample': '高亮卖点', 'fontSize': 12, 'contentTopic': '次级卖点'},
            ],
            'images': [
                {'id': 'pic:9103', 'label': 'AI图标', 'replaceable': False, 'tintRole': 'accent1', 'iconId': 'ai-sparkles', 'badgeStyle': 'soft-circle', 'contentTopic': 'AI能力图标'},
            ],
        })
        sc1 = res['scene']
        lay1 = res['layout']
        n_s0 = next(n for n in sc1['nodes'] if n['id'] == s0['id'])
        # Assert multi-run inline rich text & style persisted natively in slide1.xml!
        p0 = n_s0['text']['paragraphs'][0]
        self.assertEqual(len(p0['runs']), 3)
        self.assertEqual(p0['runs'][1]['text'], '低端款、中端款、高端款')
        self.assertTrue(p0['runs'][1]['bold'])
        self.assertTrue(p0['runs'][1].get('underline'))
        self.assertEqual(p0['runs'][1]['color']['scheme'], 'accent1')
        self.assertEqual(p0['runs'][1].get('fontFamily'), 'Microsoft YaHei')
        self.assertEqual(p0['lineHeight'], 1.5)
        self.assertEqual(p0['bullet'], '•')
        self.assertEqual(n_s0['fill']['kind'], 'gradient')
        self.assertEqual(n_s0['geom'], 'roundRect')
        self.assertEqual(n_s0['adj'], 30000)
        self.assertEqual(n_s0['stroke']['dash'], 'dash')
        self.assertIsNotNone(n_s0['shadow'])

        # Assert added pill, duplicated pill, line, and theme-synced icon all exist & last node is sp:9104 (front)
        node_ids = [n['id'] for n in sc1['nodes']]
        self.assertIn('sp:9101', node_ids)
        self.assertIn('sp:9104', node_ids)
        self.assertIn('cxn:9102', node_ids)
        self.assertIn('pic:9103', node_ids)
        self.assertEqual(node_ids[-1], 'sp:9104')
        n_ic = next(n for n in sc1['nodes'] if n['id'] == 'pic:9103')
        self.assertEqual(n_ic.get('tintRole'), 'accent1')
        self.assertEqual(n_ic.get('iconId'), 'ai-sparkles')
        # Assert AI Content Topic & Hint persisted cleanly on slots & images
        sl_9101 = next(s for s in lay1['slots'] if s['id'] == 'sp:9101')
        self.assertEqual(sl_9101['contentTopic'], '核心亮点卖点')
        self.assertEqual(sl_9101['aiHint'], '4~6字短标签')
        im_9103 = next(im for im in lay1['images'] if im['id'] == 'pic:9103')
        self.assertEqual(im_9103['contentTopic'], 'AI能力图标')

        # Export project under RED theme (builtin-gov-red #C00000) -> verify blue icon PNG was pixel-recolored to RED while white center stayed white!
        proj = self.store.create_project(self.alice, {'name': '图标换色导出验收', 'preset': 'system-v4', 'themePackId': 'builtin-gov-red'})
        ov = next(s for s in proj['sections'] if s['code'] == 'overview')
        self.store.save_section(self.alice, proj['id'], ov['id'], {
            'revision': ov['revision'], 'layoutId': lay1['id'], 'editorMode': 'slots', 'slots': {},
        })
        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-gov-red'})
        dl = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
        self.assertEqual(validate_pptx_package(dl)['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(dl), 'r') as zf:
            png_names = [m for m in zf.namelist() if m.startswith('ppt/media/') and m.endswith('.png')]
            self.assertTrue(len(png_names) >= 1)
            found_recolored = False
            for pn in png_names:
                im_out = Image.open(io.BytesIO(zf.read(pn))).convert('RGBA')
                if im_out.size == (16, 16):
                    r, g, b, a = im_out.getpixel((4, 4))
                    wr, wg, wb, wa = im_out.getpixel((8, 8))
                    # Original blue (37, 99, 235) must now be deep red (R >> B), and white center (255,255,255) stays pure white!
                    self.assertGreater(r, 150)
                    self.assertLess(b, 50)
                    self.assertEqual((wr, wg, wb, wa), (255, 255, 255, 255))
                    found_recolored = True
            self.assertTrue(found_recolored, 'Expected tinted 16x16 icon PNG in exported PPTX')

    def test_smart_adaptive_layouts_seed_blueprint_import_and_dynamic_ooxml_export(self):
        # 1. Verify all 12 built-in Smart Adaptive Layouts (9 body + 3 divider) are auto-seeded as active system layouts
        all_lays = self.store.list_layouts(self.alice, status='active')
        smart_lays = [l for l in all_lays if l.get('isSmart') and l.get('builtin')]
        self.assertEqual(len(smart_lays), 12)
        presets = {l['smartSpec']['preset'] for l in smart_lays}
        self.assertEqual(presets, {
            'three-cols', 'split-left-hero', 'h-bands', 'numbered-2x2',
            'swot-4', 'process-photo', 'kpi-table', 'hero-kpi-left', 'custom',
        })
        # Built-in smart layouts are protected from deletion/modification even by admin
        with self.assertRaises(PlanningCenterError) as ctx_del:
            self.store.manage_layout(self.admin, 'smart-three-cols', 'delete', 0)
        self.assertEqual(ctx_del.exception.status, 403)

        # 2. Import custom .smart-layout.json blueprint -> must enter as draft (import/activation separated)
        bp = {
            'name': '自定义四柱自适应蓝图',
            'preset': 'three-cols',
            'recommendedSections': ['overview', 'value'],
            'headlineTopic': '一句话价值主张',
            'itemsTopic': '四大核心优势',
            'defaultContent': {
                'headline': '自定义弹性蓝图测试综述',
                'items': [
                    {'title': '优势一', 'metric': '99.9%', 'desc': '高可用架构保障关键会议稳定运行。'},
                    {'title': '优势二', 'metric': '-30%', 'desc': '综合交付成本显著下降。'},
                ],
            },
        }
        imported = self.store.import_smart_layout_json(
            self.alice, 'custom-pillars.smart-layout.json',
            json.dumps(bp, ensure_ascii=False).encode('utf-8'),
            scope='personal', section_code='overview',
        )
        self.assertEqual(imported['status'], 'draft')
        self.assertTrue(imported['isSmart'])
        self.assertFalse(imported['builtin'])
        configured = self.store.configure_layout(self.alice, imported['id'], {
            'revision': imported['revision'],
            'name': '自定义四柱自适应蓝图-已校准',
            'recommendedSections': ['overview', 'positioning'],
            'smartSpec': {**imported['smartSpec'], 'preset': 'h-bands', 'headlineTopic': '更新后主题'},
        })
        self.assertEqual(configured['smartSpec']['preset'], 'h-bands')
        activated = self.store.manage_layout(self.alice, configured['id'], 'activate', configured['revision'])
        self.assertEqual(activated['status'], 'active')

        # 3. Bind ALL 8 smart layouts across sections (with long wrapping text, 4 dynamic cards, photo & table) + 3-Zone Chrome & export under RED theme
        proj = self.store.create_project(self.alice, {
            'name': '智能自适应导出全量验收',
            'preset': 'system-v4',
            'themePackId': 'builtin-gov-red',
        })
        proj = self.store.manage_project(self.alice, proj['id'], {
            'action': 'update',
            'revision': proj['revision'],
            'headerId': 'builtin-hdr-slant',
            'backgroundId': 'builtin-bg-glow',
        })
        # Upload a real PNG photo for process-photo slide
        tiny_png = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x02\x00\x00\x00\x02\x08\x02\x00\x00\x00\xfd\xd4\x9as'
            b'\x00\x00\x00\x12IDATx\x9cc\xf8\xcf\xc0\xc0\xc0\xf0\x9f\x81\x81\x01\x00\x0b\x19\x01\xff\xae\xfa\xa0\xa7'
            b'\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        photo_meta = self.store.upload_project_media(self.alice, proj['id'], 'scene-photo.png', tiny_png)

        smart_ids = [
            'smart-three-cols', 'smart-split-left-hero', 'smart-process-photo', 'smart-h-bands',
            'smart-numbered-2x2', 'smart-swot-4', 'smart-kpi-table', 'smart-hero-kpi-left',
        ]
        target_secs = [s for s in proj['sections'] if s['code'] != 'cover'][:8]
        for idx, (sec, slid) in enumerate(zip(target_secs, smart_ids)):
            cm = {
                'headline': f'第{idx + 1}页长文自适应测试综述：本项目面向政企核心场景进行全流程重构，通过模块化弹性卡片自动伸展避免文字溢出截断。',
                'heroVal': '¥96.8亿',
                'heroSub': '三年目标行业可触达市场总空间',
                'items': [
                    {'title': '动态卡片一', 'metric': '+45% 效率', 'desc': '这是一段较长的业务描述，用于验证后端动态行高估算与前端弹性容器自动伸展，确保多行文字清晰可读不重叠。'},
                    {'title': '动态卡片二', 'metric': '100% 信创', 'desc': '全面兼容国产芯片与操作系统，满足涉密级会议与数据本地闭环安全审计。'},
                    {'title': '动态卡片三', 'metric': '7 天交付', 'desc': '标准化实施工具链与模板中心大幅缩短现场实施周期。'},
                    {'title': '动态卡片四（新增）', 'metric': '零故障', 'desc': '新增第四张卡片自动重排栅格列宽，绝不挤压变形。'},
                ],
            }
            if slid == 'smart-process-photo':
                cm['images'] = {'photo': {'mediaId': photo_meta['mediaId'], 'filename': 'scene-photo.png', 'url': photo_meta['url']}}
            tbl = {'headers': ['维度', '本方案', '竞品'], 'rows': [['信创', '全栈', '部分'], ['交付', '7天', '30天']]} if slid in ('smart-kpi-table', 'smart-hero-kpi-left') else {}
            self.store.save_section(self.alice, proj['id'], sec['id'], {
                'revision': sec['revision'],
                'enabled': True,
                'layoutId': slid,
                'editorMode': 'slots',
                'contentModel': cm,
                'table': tbl,
            })

        # Keep only these 8 sections enabled so we inspect all 8 smart slides cleanly
        self.store.mutate_sections(self.alice, proj['id'], {
            'action': 'batch_toggle',
            'enabledIds': [s['id'] for s in target_secs],
        })
        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-gov-red'})
        self.assertEqual(exp['slideCount'], 8)
        exported_bytes = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
        audit = validate_pptx_package(exported_bytes)
        self.assertEqual(audit['slideCount'], 8)
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(exported_bytes), 'r') as zf:
            all_slide_txt = ''
            for i in range(1, 9):
                all_slide_txt += ''.join(t.text for t in ET.fromstring(zf.read(f'ppt/slides/slide{i}.xml')).findall('.//a:t', NS) if t.text)
            self.assertIn('动态卡片四（新增）', all_slide_txt)
            self.assertIn('¥96.8亿', all_slide_txt)
            self.assertIn('全栈', all_slide_txt)
            # Embedded real photo on process-photo slide exists in ppt/media/
            self.assertTrue(any('smart_img_' in m for m in zf.namelist()))

        # 4. Verify all Smart Layouts (including built-in) are editable by admin, duplicatable by any user,
        # and convert_section_to_freeform freezes a single slide into an editable standalone .pptx layout!
        edited_builtin = self.store.configure_layout(self.admin, 'smart-three-cols', {
            'revision': 0,
            'name': '自适应 · 三柱指标卡片（已调优）',
            'recommendedSections': ['overview', 'value'],
            'smartSpec': {**smart_lays[0]['smartSpec'], 'headlineTopic': '定制化核心价值结论'},
        })
        self.assertEqual(edited_builtin['name'], '自适应 · 三柱指标卡片（已调优）')
        cloned_smart = self.store.duplicate_layout(self.alice, 'smart-three-cols', {'scope': 'personal'})
        self.assertEqual(cloned_smart['owner'], self.alice['id'])
        self.assertFalse(cloned_smart['builtin'])
        self.assertTrue(cloned_smart['isSmart'])

        # Save style + per-card tone on target_secs[0], export with style, then convert to freeform standalone .pptx!
        s0_fresh = next(s for s in self.store.get_project(self.alice, proj['id'])['sections'] if s['id'] == target_secs[0]['id'])
        cm_styled = dict(s0_fresh['contentModel'])
        cm_styled['style'] = {'hideHeadline': True, 'density': 'spacious', 'cardVariant': 'left-bar'}
        cm_styled['items'] = [
            {**it, 'tone': 'dark' if i == 0 else ('accent2' if i == 1 else 'auto')}
            for i, it in enumerate(cm_styled['items'])
        ]
        self.store.save_section(self.alice, proj['id'], s0_fresh['id'], {
            'revision': s0_fresh['revision'],
            'contentModel': cm_styled,
        })
        conv = self.store.convert_section_to_freeform(self.alice, proj['id'], s0_fresh['id'])
        self.assertFalse(conv['layout']['isSmart'])
        self.assertTrue(conv['layout']['standalone'])
        self.assertEqual(conv['layout']['zone'], 'body')
        self.assertEqual(conv['section']['layout_id'], conv['layout']['id'])
        sc_free = self.store.get_layout_scene(self.alice, conv['layout']['id'])
        self.assertGreater(len(sc_free['nodes']), 3)

        # 5. Create brand-new custom multi-row / multi-column block-tree adaptive layout & export to native OOXML
        custom_tree = {
            'name': '自建双行混合弹性版式',
            'scope': 'personal',
            'alsoActivate': True,
            'recommendedSections': ['overview'],
            'smartSpec': {
                'preset': 'custom',
                'rows': [
                    {
                        'id': 'r1',
                        'grow': False,
                        'cols': [
                            {'id': 'c1', 'weight': 0.38, 'block': {'id': 'b1', 'type': 'hero', 'heroVal': '¥88亿', 'heroSub': '自建大指标卡'}},
                            {'id': 'c2', 'weight': 0.62, 'block': {'id': 'b2', 'type': 'photo', 'caption': '产品现场实拍'}},
                        ],
                    },
                    {
                        'id': 'r2',
                        'grow': True,
                        'cols': [
                            {
                                'id': 'c3',
                                'weight': 1.0,
                                'block': {
                                    'id': 'b3',
                                    'type': 'cards',
                                    'variant': 'left-bar',
                                    'columns': 3,
                                    'items': [
                                        {'title': '积木卡A', 'metric': '99%', 'desc': '自建多行积木树动态排版导出校验。', 'tone': 'dark'},
                                        {'title': '积木卡B', 'metric': '+50%', 'desc': '支持任意行列组合与权重比例分配。', 'tone': 'accent1'},
                                        {'title': '积木卡C', 'metric': '零断链', 'desc': '原生可编辑形状与主题色联动。', 'tone': 'accent2'},
                                    ],
                                },
                            },
                        ],
                    },
                ],
            },
        }
        created_custom = self.store.create_smart_layout(self.alice, custom_tree)
        self.assertEqual(created_custom['status'], 'active')
        self.assertEqual(created_custom['smartSpec']['engine'], 'smart-flex-v2')
        self.assertTrue(created_custom['smartSpec']['hasPhoto'])
        self.assertTrue(created_custom['smartSpec']['hasHeroMetric'])
        s1_fresh = next(s for s in self.store.get_project(self.alice, proj['id'])['sections'] if s['id'] == target_secs[1]['id'])
        self.store.save_section(self.alice, proj['id'], s1_fresh['id'], {
            'revision': s1_fresh['revision'],
            'layoutId': created_custom['id'],
            'editorMode': 'slots',
            'contentModel': {
                'heroVal': '¥128亿',
                'heroSub': '项目实时覆盖大指标',
                'items': [{'title': '实填卡一', 'metric': 'TOP 1', 'desc': '修改版式结构不丢项目正文。'}],
                'images': {'photo': {'mediaId': photo_meta['mediaId'], 'filename': 'scene-photo.png', 'url': photo_meta['url']}},
            },
        })
        exp2 = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-tech-blue'})
        dl2 = self.store.get_export_file(self.alice, proj['id'], exp2['id'])['payload']
        self.assertEqual(validate_pptx_package(dl2)['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(dl2), 'r') as zf2:
            txt_all2 = ''.join(
                ''.join(t.text for t in ET.fromstring(zf2.read(m)).findall('.//a:t', NS) if t.text)
                for m in zf2.namelist() if m.startswith('ppt/slides/slide') and m.endswith('.xml')
            )
            self.assertIn('¥128亿', txt_all2)
            self.assertIn('实填卡一', txt_all2)

    def test_v4_catalog_52_sections_with_dividers_and_export(self):
        from planning_center_template import SYSTEM_V4_SECTIONS

        self.assertEqual(len(SYSTEM_V4_SECTIONS), 52)
        codes = [s['code'] for s in SYSTEM_V4_SECTIONS]
        self.assertEqual(len(codes), len(set(codes)))
        self.assertEqual(codes[0], 'cover')
        self.assertEqual(codes[-1], 'ending')

        chapters = []
        for s in SYSTEM_V4_SECTIONS:
            if not chapters or chapters[-1] != s['chapter']:
                chapters.append(s['chapter'])
        self.assertEqual(chapters, [
            '00 卷首', '01 项目概述', '02 政策分析', '03 行业调研',
            '04 产品竞争力', '05 营销目标', '06 开发计划', '07 卷尾',
        ])

        expected_dividers = ['divider-01', 'divider-02', 'divider-03', 'divider-04', 'divider-05', 'divider-06']
        for dcode in expected_dividers:
            self.assertIn(dcode, codes)

        expected_new = {
            'standards-ref', 'toc', 'market-bids', 'scorecard', 'bid-response',
            'ui-design', 'ux-engineering', 'ops-data', 'marketing-strategy',
            'roi', 'hardware-resources', 'page-stats', 'ending', *expected_dividers,
        }
        self.assertTrue(expected_new.issubset(set(codes)))

        proj = self.store.create_project(self.alice, {'name': 'V4目录52页含过渡页验收项目', 'preset': 'system-v4'})
        self.assertEqual(len(proj['sections']), 52)
        enabled = [s for s in proj['sections'] if s['enabled']]
        self.assertEqual(len(enabled), 35)

        by_code = {s['code']: s for s in proj['sections']}
        self.assertEqual(len(by_code['standards']['table']['rows']), 12)
        self.assertEqual(len(by_code['performance']['table']['headers']), 9)
        self.assertEqual(len(by_code['resources']['table']['headers']), 9)
        self.assertEqual(by_code['manpower']['table']['headers'], ['项目阶段', '负责部门', '主要负责人', '人员', '人员投入（人天）', '预计周期'])
        self.assertNotIn('主导', ''.join(by_code['manpower']['table']['headers']))
        self.assertEqual(by_code['toc']['layout_id'], '')
        self.assertEqual(by_code['ending']['layout_id'], '')
        for dcode in expected_dividers:
            self.assertEqual(by_code[dcode]['layout_type'], 'divider')
            self.assertIn(by_code[dcode]['layout_id'], ('smart-divider-dark-gradient', 'smart-divider-minimal-line', 'smart-divider-agenda-list'))
            self.assertTrue(by_code[dcode]['enabled'])
            blocks = (by_code[dcode].get('contentModel') or {}).get('blocks') or {}
            expected_num = dcode.split('-')[1]
            self.assertEqual((blocks.get('div_num') or {}).get('text'), expected_num)

        exp = self.store.export_pptx(self.alice, proj['id'], {'themePackId': 'builtin-tech-blue'})
        self.assertEqual(exp['slideCount'], 35)
        dl = self.store.get_export_file(self.alice, proj['id'], exp['id'])['payload']
        audit = validate_pptx_package(dl)
        self.assertEqual(audit['slideCount'], 35)
        self.assertEqual(audit['brokenRels'], 0)

    def test_three_column_export_keeps_five_cards_on_two_rows(self):
        items = [{'title': f'要点 {index + 1}', 'desc': '版面一致性'} for index in range(5)]
        payload, audit = compose_presentation({'slides': [{
            'kind': 'smart',
            'smartSpec': {'preset': 'three-cols'},
            'contentModel': {'items': items},
            'title': '五张卡片',
        }]})
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            slide = ET.fromstring(archive.read('ppt/slides/slide1.xml'))
            coordinates = []
            for shape in slide.findall('.//p:sp', NS):
                definition = shape.find('p:nvSpPr/p:cNvPr', NS)
                if definition is not None and definition.get('name', '').startswith('ColCard'):
                    offset = shape.find('p:spPr/a:xfrm/a:off', NS)
                    coordinates.append((int(offset.get('x')), int(offset.get('y'))))
            self.assertEqual(len(coordinates), 5)
            first, second, third, fourth, fifth = coordinates
            self.assertEqual(first[1], second[1])
            self.assertEqual(first[1], third[1])
            self.assertLess(first[1], fourth[1])
            self.assertEqual(fourth[1], fifth[1])
            self.assertEqual(first[0], fourth[0])
            self.assertEqual(second[0], fifth[0])

    def test_content_objects_keep_native_group_table_line_and_cover_during_export(self):
        project = self.store.create_project(self.alice, {'name': '原生封面与对象', 'preset': 'system-v4'})
        pid = project['id']
        cover = next(section for section in project['sections'] if section['code'] == 'cover')
        baseline_order = [section['id'] for section in project['sections']]
        revised_order = [baseline_order[0], baseline_order[2], baseline_order[1], *baseline_order[3:]]
        updated = self.store.mutate_sections(self.alice, pid, {
            'action': 'reorder', 'order': revised_order, 'baseOrder': baseline_order,
        })
        self.assertEqual([section['id'] for section in updated['sections']], revised_order)
        with self.assertRaises(PlanningCenterError) as conflict:
            self.store.mutate_sections(self.alice, pid, {
                'action': 'reorder', 'order': baseline_order, 'baseOrder': baseline_order,
            })
        self.assertEqual(conflict.exception.status, 409)

        self.store.save_section(self.alice, pid, cover['id'], {
            'revision': cover['revision'],
            'contentModel': {
                'defaultCoverObjects': True,
                'freeItems': [
                    {'id': 'cover-title', 'kind': 'text', 'xPct': 6, 'yPct': 38, 'wPct': 58, 'hPct': 10,
                     'runs': [{'text': '已编辑标题', 'bold': True, 'color': '#DC2626'}]},
                    {'id': 'shape', 'kind': 'shape', 'shape': 'ellipse', 'xPct': 6, 'yPct': 52, 'wPct': 14,
                     'hPct': 12, 'text': '成员形状'},
                    {'id': 'line', 'kind': 'line', 'xPct': 28, 'yPct': 52, 'wPct': 16, 'hPct': 2, 'rotation': 30},
                    {'id': 'table', 'kind': 'table', 'xPct': 6, 'yPct': 73, 'wPct': 50, 'hPct': 16,
                     'cells': [['投入', '费用'], ['10', '3.4']]},
                ],
                'groups': {'group': ['free:shape', 'free:line']},
            },
        })
        record = self.store.export_pptx(self.alice, pid)
        payload = self.store.get_export_file(self.alice, pid, record['id'])['payload']
        self.assertEqual(validate_pptx_package(payload)['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            slide = ET.fromstring(archive.read('ppt/slides/slide1.xml'))
            group = slide.find('.//p:spTree/p:grpSp', NS)
            self.assertIsNotNone(group)
            self.assertEqual(group.find('.//p:sp/p:spPr/a:prstGeom', NS).get('prst'), 'ellipse')
            self.assertEqual(group.find('p:cxnSp/p:spPr/a:xfrm', NS).get('rot'), '1800000')
            self.assertLess(int(group.find('p:grpSpPr/a:xfrm/a:ext', NS).get('cx')), 8_000_000)
            self.assertEqual([node.text for node in slide.findall('.//a:tbl//a:t', NS)], ['投入', '费用', '10', '3.4'])
            runs = {run.find('a:t', NS).text: run for run in slide.findall('.//a:r', NS)}
            self.assertEqual(runs['已编辑标题'].find('a:rPr/a:solidFill/a:srgbClr', NS).get('val'), 'DC2626')

    def test_page_batch_delete_restore_smart_create_and_divider_sync(self):
        proj = self.store.create_project(self.alice, {'name': '删页加页过渡页专项验证', 'preset': 'system-v4'})
        pid = proj['id']
        orig_count = len(proj['sections'])

        # 1. Create custom body page in chapter 01 with explicit layout -> must insert at end of chapter 01 and NEVER bind cover
        created = self.store.mutate_sections(self.alice, pid, {
            'action': 'create',
            'chapter': '01 项目概述',
            'title': '核心客户案例背书',
            'layoutId': 'smart-three-cols',
        })
        new_sid = created.get('createdSectionId')
        self.assertTrue(new_sid)
        secs = created['sections']
        self.assertEqual(len(secs), orig_count + 1)
        idx_new = next(i for i, s in enumerate(secs) if s['id'] == new_sid)
        self.assertEqual(secs[idx_new]['chapter'], '01 项目概述')
        self.assertEqual(secs[idx_new]['layout_id'], 'smart-three-cols')
        # Next section should be chapter 02 divider (proves inserted at end of chapter 01, not end of deck)
        self.assertEqual(secs[idx_new + 1]['chapter'], '02 政策分析')

        # 2. Batch delete 2 sections and restore them via undo snapshot
        target_ids = [new_sid, next(s['id'] for s in secs if s['code'] == 'concept')]
        deleted_res = self.store.mutate_sections(self.alice, pid, {
            'action': 'batch_delete',
            'sectionIds': target_ids,
        })
        self.assertEqual(len(deleted_res['sections']), orig_count - 1)
        snaps = deleted_res.get('deletedSections') or []
        self.assertEqual(len(snaps), 2)

        restored_res = self.store.mutate_sections(self.alice, pid, {
            'action': 'restore',
            'sections': snaps,
        })
        self.assertEqual(len(restored_res['sections']), orig_count + 1)
        self.assertTrue(any(s['title'] == '核心客户案例背书' for s in restored_res['sections']))

        # 3. Sync all 6 dividers to agenda-list style and verify 1:1 native PPTX export
        sync_res = self.store.mutate_sections(self.alice, pid, {
            'action': 'sync_divider_layout',
            'layoutId': 'smart-divider-agenda-list',
        })
        self.assertEqual(sync_res.get('syncedDividerCount'), 6)
        for s in sync_res['sections']:
            if s['code'].startswith('divider-'):
                self.assertEqual(s['layout_id'], 'smart-divider-agenda-list')

        exp = self.store.export_pptx(self.alice, pid, {'themePackId': 'builtin-tech-blue'})
        dl = self.store.get_export_file(self.alice, pid, exp['id'])['payload']
        audit = validate_pptx_package(dl)
        self.assertEqual(audit['brokenRels'], 0)
        self.assertGreaterEqual(audit['slideCount'], 35)


if __name__ == '__main__':
    unittest.main()
