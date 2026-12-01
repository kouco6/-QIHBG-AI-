"""Independent unit tests for 1:1 Visual Fidelity + Elastic Layout Engine (.pc-elastic.zip)."""
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))

from PIL import Image, ImageDraw  # noqa: E402
from planning_center import PlanningCenter  # noqa: E402
from ppt_ooxml import (  # noqa: E402
    DEFAULT_THEME_COLORS,
    build_elastic_zip,
    compile_pptx_slide_to_elastic,
    compose_presentation,
    validate_pptx_package,
)


def make_png_bytes(w=64, h=64, color=(37, 99, 235, 255)):
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([6, 6, w - 6, h - 6], radius=10, fill=color)
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    return buf.getvalue()


SAMPLE_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">'
    '<circle cx="160" cy="100" r="64" fill="none" stroke="{{accent1}}" stroke-width="10"/>'
    '<circle cx="160" cy="36" r="14" fill="{{accent2}}"/>'
    '<rect x="120" y="84" width="80" height="32" rx="8" fill="{{dk1}}"/>'
    '</svg>'
)


def sample_elastic_spec():
    return {
        'engine': 'smart-elastic-v3',
        'preset': 'custom',
        'summary': '1:1 渐变三柱箭头流程卡 + 锁定矢量拓扑区',
        'style': {'density': 'normal', 'cardVariant': 'top-bar'},
        'rows': [
            {
                'id': 'r_banner',
                'grow': False,
                'cols': [{
                    'id': 'c_b',
                    'weight': 1.0,
                    'block': {
                        'id': 'b_banner',
                        'type': 'banner',
                        'variant': 'soft',
                        'text': '围绕核心政企场景打造 1:1 视觉与弹性自适应闭环。',
                        'skin': {'bg': 'soft', 'radiusCqw': 0.9, 'accentBar': {'pos': 'left', 'color': 'accent1', 'thicknessCqw': 0.45}},
                    },
                }],
            },
            {
                'id': 'r_main',
                'grow': True,
                'cols': [
                    {
                        'id': 'c_cards',
                        'weight': 0.65,
                        'block': {
                            'id': 'b_cards',
                            'type': 'cards',
                            'variant': 'top-bar',
                            'columns': 3,
                            'skin': {
                                'gradient': {'from': 'soft', 'to': 'card', 'angle': 155},
                                'radiusCqw': 1.15,
                                'borderColor': 'border',
                                'borderWidthPx': 1,
                                'shadow': 'md',
                                'accentBar': {'pos': 'top', 'color': 'auto', 'thicknessCqw': 0.42},
                                'connector': 'arrow',
                                'titlePt': 12.5,
                                'bodyPt': 10.0,
                            },
                            'items': [
                                {'title': '底座架构', 'metric': '100% 自主', 'desc': '全栈信创与高可用底层能力。', 'tone': 'accent1', 'iconAsset': 'icon_01.png', 'iconTint': 'accent1'},
                                {'title': '协同体验', 'metric': '效率 +45%', 'desc': '毫秒级多端同步与极简操作动线。', 'tone': 'accent2', 'iconAsset': 'icon_01.png', 'iconTint': 'accent2'},
                                {'title': '安全闭环', 'metric': '零故障', 'desc': '全链路加密留痕与审计归档。', 'tone': 'accent1', 'iconAsset': 'icon_01.png', 'iconTint': 'accent1'},
                            ],
                        },
                    },
                    {
                        'id': 'c_graphic',
                        'weight': 0.35,
                        'block': {
                            'id': 'b_graphic',
                            'type': 'graphic',
                            'assetPath': 'graphic_01.svg',
                            'caption': '核心架构闭环图',
                            'tintWithTheme': True,
                        },
                    },
                ],
            },
        ],
    }


class TestElasticLayoutEngine(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = PlanningCenter(Path(self.tmp.name))
        self.admin = {'id': 'u-admin', 'role': 'admin', 'modules': ['bg']}

    def tearDown(self):
        self.tmp.cleanup()

    def test_single_and_batch_elastic_zip_roundtrip_and_asset_tinting(self):
        icon_png = make_png_bytes(64, 64, (43, 96, 255, 255))
        preview_png = make_png_bytes(320, 180, (240, 245, 255, 255))
        manifest = {
            'schema': 'qihbg-pc-elastic/v1',
            'name': '1:1 弹性 · 渐变箭头卡片与拓扑',
            'recommendedSections': ['overview', 'tech-advanced'],
            'structureKind': 'process',
        }
        pkg_bytes = build_elastic_zip(
            manifest,
            sample_elastic_spec(),
            assets={'icon_01.png': icon_png, 'graphic_01.svg': SAMPLE_SVG.encode('utf-8')},
            preview_bytes=preview_png,
            preview_ext='png',
        )

        # Single import (always draft)
        lay = self.store.import_layout_zip(self.admin, 'demo.pc-elastic.zip', pkg_bytes, scope='personal')
        self.assertEqual(lay['status'], 'draft')
        self.assertTrue(lay['isSmart'])
        self.assertTrue(lay['isElastic'])
        self.assertTrue(lay['hasPreview'])
        self.assertIn('icon_01.png', lay['elasticAssets'])
        self.assertIn('graphic_01.svg', lay['elasticAssets'])

        # Theme-tinted SVG & PNG asset serving
        svg_res = self.store.get_layout_elastic_asset(
            self.admin, lay['id'], 'graphic_01.svg', tint='C00000', accent2='EBA64B', dark='1A1A1A'
        )
        svg_txt = svg_res['payload'].decode('utf-8')
        self.assertIn('#C00000', svg_txt)
        self.assertIn('#EBA64B', svg_txt)
        self.assertIn('#1A1A1A', svg_txt)

        png_res = self.store.get_layout_elastic_asset(self.admin, lay['id'], 'icon_01.png', tint='C00000')
        self.assertEqual(png_res['mime'], 'image/png')
        self.assertGreater(len(png_res['payload']), 100)

        # Export back as .pc-elastic.zip
        exported = self.store.export_layout_zip(self.admin, lay['id'])
        self.assertTrue(exported['filename'].endswith('.pc-elastic.zip'))
        with zipfile.ZipFile(io.BytesIO(exported['payload']), 'r') as zf:
            names = set(zf.namelist())
            self.assertIn('manifest.json', names)
            self.assertIn('elastic.json', names)
            self.assertIn('assets/icon_01.png', names)
            self.assertIn('assets/graphic_01.svg', names)
            self.assertIn('preview.png', names)

        # Multi-folder batch .zip bundle import
        bundle_buf = io.BytesIO()
        with zipfile.ZipFile(bundle_buf, 'w', compression=zipfile.ZIP_DEFLATED) as bz:
            for idx in (1, 2):
                m_i = dict(manifest, name=f'合集弹性版式 {idx}')
                bz.writestr(f'slide-0{idx}/manifest.json', json.dumps(m_i, ensure_ascii=False))
                bz.writestr(f'slide-0{idx}/elastic.json', json.dumps(sample_elastic_spec(), ensure_ascii=False))
                bz.writestr(f'slide-0{idx}/assets/icon_01.png', icon_png)
                bz.writestr(f'slide-0{idx}/assets/graphic_01.svg', SAMPLE_SVG)
                bz.writestr(f'slide-0{idx}/preview.png', preview_png)
        batch_res = self.store.import_layout_zip(self.admin, 'deck-bundle.zip', bundle_buf.getvalue(), scope='personal')
        self.assertTrue(batch_res['bundle'])
        self.assertEqual(batch_res['count'], 2)
        self.assertTrue(all(it['status'] == 'draft' and it['isElastic'] for it in batch_res['items']))

    def test_ooxml_export_visual_skin_9pt_autofit_and_pptx_auto_compiler(self):
        icon_png = make_png_bytes(64, 64, (43, 96, 255, 255))
        # Stress-test with long text to exercise 9pt-floor auto-fit + VisualSkin + connectors + graphic SVG + icon PNG
        long_desc = '支持全栈国产化信创底座与高并发低延迟多端协同，覆盖会前筹备、会中表决与会后归档闭环。' * 4
        spec = sample_elastic_spec()
        cm = {
            'headline': '本页通过 1:1 视觉皮肤与两级自适应缩放验证，长文案自动扩展且不低于 9pt。',
            'items': [
                {'title': '能力一', 'metric': '100% 自主', 'desc': long_desc, 'tone': 'accent1'},
                {'title': '能力二', 'metric': '效率 +45%', 'desc': long_desc, 'tone': 'accent2'},
                {'title': '能力三', 'metric': '零故障', 'desc': long_desc, 'tone': 'accent1'},
            ],
        }
        pptx_bytes, audit = compose_presentation(
            {
                'title': '1:1 弹性导出验证',
                'footer': '企划中心',
                'slides': [{
                    'kind': 'smart',
                    'smartSpec': spec,
                    'elasticAssets': {'icon_01.png': icon_png, 'graphic_01.svg': SAMPLE_SVG.encode('utf-8')},
                    'chapter': '01',
                    'title': '项目概述与核心能力',
                    'contentModel': cm,
                }],
            },
            theme_colors=DEFAULT_THEME_COLORS,
        )
        self.assertEqual(audit['slideCount'], 1)
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as zf:
            s_xml = zf.read('ppt/slides/slide1.xml').decode('utf-8')
            self.assertIn('<a:gradFill>', s_xml)
            self.assertIn('<a:outerShdw', s_xml)
            self.assertIn('prst="rightArrow"', s_xml)
            # Verify >= 9pt (sz >= 900) readability floor on all text runs
            import re
            sizes = [int(m) for m in re.findall(r'sz="(\d+)"', s_xml)]
            self.assertTrue(sizes and min(sizes) >= 900, f'Font size dropped below 9pt: min={min(sizes) if sizes else None}')

        # Auto-compile the exported .pptx slide back into a 1:1 elastic layout!
        compiled = compile_pptx_slide_to_elastic(pptx_bytes, slide_no=1)
        self.assertEqual(compiled['smartSpec']['engine'], 'smart-elastic-v3')
        self.assertTrue(compiled['smartSpec']['rows'])

        # Test staging extract with mode='elastic'
        staged = self.store.inspect_pptx_for_layouts(self.admin, 'designer.pptx', pptx_bytes)
        res = self.store.extract_layouts_from_staging(self.admin, {
            'stagingId': staged['stagingId'],
            'scope': 'personal',
            'mode': 'elastic',
            'selections': [{'slideNo': 1, 'name': '自动编译 1:1 弹性页', 'targetSections': ['overview']}],
        })
        self.assertEqual(res['count'], 1)
        self.assertTrue(res['items'][0]['isElastic'])
        self.assertEqual(res['items'][0]['status'], 'draft')

    def test_split_section_continuation_preserves_layout_and_splits_items(self):
        proj = self.store.create_project(self.admin, {'name': '续页测试项目', 'preset': 'system-v4'})
        sec0 = next(s for s in proj['sections'] if s['code'] == 'overview')
        self.store.save_section(self.admin, proj['id'], sec0['id'], {
            'layoutId': 'smart-three-cols',
            'contentModel': {
                'headline': '超载演示页',
                'items': [
                    {'title': f'卡片 {i}', 'metric': f'{i*10}%', 'desc': '详细说明' * 12, 'tone': 'auto'}
                    for i in range(1, 6)
                ],
            },
        })
        split_res = self.store.split_section_continuation(self.admin, proj['id'], sec0['id'], {})
        updated_proj = split_res['project']
        cur = next(s for s in updated_proj['sections'] if s['id'] == sec0['id'])
        cont = next(s for s in updated_proj['sections'] if s['id'] == split_res['continuationSectionId'])
        self.assertEqual(cont['position'], cur['position'] + 1)
        self.assertEqual(cont['layout_id'], 'smart-three-cols')
        self.assertTrue(cont['title'].endswith('（续）'))
        self.assertEqual(len(cur['contentModel']['items']), 3)
        self.assertEqual(len(cont['contentModel']['items']), 2)

    def test_auto_bound_sections_personalized_svg_graphic_and_block_skins_export(self):
        # 1. Verify 9th built-in graphic-slot layout is seeded & new projects auto-bind non-cover pages
        lays = self.store.list_layouts(self.admin)
        self.assertTrue(any(l['id'] == 'smart-graphic-split' for l in lays))
        proj = self.store.create_project(self.admin, {'name': '个性化矢量与格式验收', 'preset': 'system-v4'})
        cover_sec = next(s for s in proj['sections'] if s['code'] == 'cover')
        arch_sec = next(s for s in proj['sections'] if s['code'] == 'func-arch')
        self.assertEqual(cover_sec['layout_id'], '')
        self.assertTrue(bool(arch_sec['layout_id']))

        # 2. Upload project-scoped personalized SVG vector graphic & verify live theme tinting
        media = self.store.upload_project_media(self.admin, proj['id'], 'my-topology.svg', SAMPLE_SVG.encode('utf-8'))
        self.assertEqual(media['ext'], 'svg')
        served = self.store.get_project_media(self.admin, proj['id'], media['mediaId'], tint='C00000', accent2='EBA64B', dark='1A1A1A')
        self.assertIn('#C00000', served['payload'].decode('utf-8'))
        self.assertIn('#EBA64B', served['payload'].decode('utf-8'))

        # 3. Bind smart-graphic-split + per-page Top Format Bar blockSkins override + personalized SVG graphic -> export PPTX!
        self.store.save_section(self.admin, proj['id'], arch_sec['id'], {
            'layoutId': 'smart-graphic-split',
            'contentModel': {
                'headline': '专属矢量图与顶部格式栏单页覆写导出验证',
                'blockSkins': {
                    'b_g_steps': {
                        'gradient': {'from': 'soft', 'to': 'card', 'angle': 135},
                        'radiusCqw': 1.4,
                        'shadow': 'md',
                        'bodyPt': 11.5,
                        'bold': True,
                        'lineHeight': 1.72,
                    },
                },
                'images': {
                    'graphic': {'mediaId': media['mediaId'], 'filename': media['filename'], 'url': media['url'], 'tint': True},
                },
            },
        })
        exp = self.store.export_pptx(self.admin, proj['id'], {'themePackId': 'builtin-gov-red'})
        dl = self.store.get_export_file(self.admin, proj['id'], exp['id'])
        audit = validate_pptx_package(dl['payload'])
        self.assertEqual(audit['brokenRels'], 0)
        self.assertGreaterEqual(audit['slideCount'], 1)

    def test_smart_box_v4_nested_tree_delete_card_reflow_and_ooxml_export(self):
        v4_spec = {
            'engine': 'smart-box-v4',
            'preset': 'custom',
            'summary': '递归嵌套弹性树测试',
            'root': {
                'id': 'r0',
                'type': 'vstack',
                'gapCqw': 0.8,
                'children': [
                    {
                        'id': 'b_def',
                        'type': 'split-bar',
                        'label': '项目定义',
                        'semanticRole': 'summary',
                        'heightMode': 'hug',
                        'title': '项目定义',
                        'text': '面向政企高频场景打造三档差异化产品。',
                    },
                    {
                        'id': 'h_mid',
                        'type': 'hstack',
                        'heightMode': 'fill',
                        'children': [
                            {
                                'id': 'g_left',
                                'type': 'group',
                                'weight': 0.62,
                                'title': '产品组成',
                                'children': [{
                                    'id': 'b_tiers',
                                    'type': 'tier-cards',
                                    'semanticRole': 'primary-list',
                                    'heightMode': 'fill',
                                    'thumbPosition': 'left',
                                    'items': [
                                        {'badge': '入门款', 'title': '轻量场景', 'desc': 'USB\n即插即用', 'showThumb': True, 'thumbAsset': 'thumb_01.png'},
                                        {'badge': '主力款', 'title': '主流场景', 'desc': '双模\n无线便携', 'showThumb': True, 'thumbAsset': 'thumb_01.png'},
                                        {'badge': '旗舰款', 'title': '专业场景', 'desc': '全接口\n旗舰音质', 'showThumb': True, 'thumbAsset': 'thumb_01.png'},
                                    ],
                                }],
                            },
                            {
                                'id': 'g_right',
                                'type': 'group',
                                'weight': 0.38,
                                'title': '核心亮点',
                                'children': [{
                                    'id': 'b_hl',
                                    'type': 'icon-list',
                                    'heightMode': 'fill',
                                    'iconAsset': 'icon_01.png',
                                    'items': [
                                        {'title': '即插即用'},
                                        {'title': '智能降噪'},
                                    ],
                                }],
                            },
                        ],
                    },
                    {
                        'id': 'b_stages',
                        'type': 'stage-flow',
                        'heightMode': 'hug',
                        'connector': 'triple-chevron',
                        'items': [
                            {'title': '会前', 'desc': '分发\n管控'},
                            {'title': '会中', 'desc': '签到\n表决'},
                        ],
                    },
                    {
                        'id': 'b_tags',
                        'type': 'tag-bar',
                        'heightMode': 'hug',
                        'title': '应用场景',
                        'tags': ['场景A', '场景B', '场景C'],
                    },
                    {
                        'id': 'b_photo',
                        'type': 'photo',
                        'heightMode': 'fill',
                        'defaultPhotoAsset': 'photo_sample.png',
                    },
                ],
            },
        }
        z = build_elastic_zip(
            {'schema': 'qihbg-pc-elastic/v1', 'name': '嵌套树 1:1 版式', 'recommendedSections': ['overview']},
            v4_spec,
            assets={
                'icon_01.png': make_png_bytes(32, 32, (90, 163, 38, 255)),
                'thumb_01.png': make_png_bytes(48, 48, (30, 64, 175, 255)),
                'photo_sample.png': make_png_bytes(160, 90, (16, 185, 129, 255)),
            },
        )
        imp = self.store.import_layout_zip(self.admin, 'nested.pc-elastic.zip', z, scope='personal')
        self.assertEqual(imp['smartSpec']['engine'], 'smart-box-v4')
        self.assertTrue(imp['isElastic'])
        self.assertEqual(imp['smartSpec']['root']['children'][1]['children'][0]['children'][0]['items'][0]['thumbAsset'], 'thumb_01.png')
        self.assertEqual(imp['smartSpec']['root']['children'][4]['defaultPhotoAsset'], 'photo_sample.png')
        act = self.store.manage_layout(self.admin, imp['id'], 'activate', imp['revision'])

        proj = self.store.create_project(self.admin, {'name': '嵌套树导出验收', 'preset': 'system-v4'})
        ov = next(s for s in proj['sections'] if s['code'] == 'overview')
        # Upload a per-card thumbnail & delete 1 card (3 -> 2 cards!) + custom hex per-card & sub-element skins!
        thumb = self.store.upload_project_media(self.admin, proj['id'], 'mic.png', make_png_bytes(48, 48, (30, 41, 59, 255)))
        self.store.save_section(self.admin, proj['id'], ov['id'], {
            'layoutId': act['id'],
            'contentModel': {
                'blockSkins': {
                    'item:b_tiers:0': {'bg': '#FEF2F2', 'lineHeight': 1.85},
                    'sub:b_tiers:0:badge': {'bg': '#7C3AED', 'textColor': '#FFFFFF'},
                    'sub:b_tiers:0:desc': {'textColor': '#C00000'},
                },
                'blocks': {
                    'b_tiers': {
                        'items': [
                            {'badge': '主力款', 'title': '主流场景', 'desc': '双模\n无线便携', 'showThumb': True, 'thumbAsset': 'thumb_01.png'},
                            {'badge': '旗舰款', 'title': '专业场景', 'desc': '全接口\n旗舰音质', 'showThumb': True, 'thumbAsset': 'thumb_01.png'},
                        ],
                    },
                },
                'images': {
                    'card:b_tiers:0': {'mediaId': thumb['mediaId'], 'filename': thumb['filename'], 'url': thumb['url']},
                },
            },
        })
        exp = self.store.export_pptx(self.admin, proj['id'], {'themePackId': 'builtin-gov-red'})
        dl = self.store.get_export_file(self.admin, proj['id'], exp['id'])
        audit = validate_pptx_package(dl['payload'])
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(dl['payload']), 'r') as zf:
            all_xml = ''.join(zf.read(n).decode('utf-8', errors='ignore') for n in zf.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml'))
            self.assertIn('主力款', all_xml)
            self.assertIn('旗舰款', all_xml)
            self.assertNotIn('入门款', all_xml)
            self.assertIn('FEF2F2', all_xml)
            self.assertIn('7C3AED', all_xml)
            self.assertIn('C00000', all_xml)

    def test_smart_box_v4_table_col_widths_grid_cards_and_photo_contain(self):
        v4_spec = {
            'engine': 'smart-box-v4',
            'preset': 'custom',
            'summary': '多行卡片网格 + 比例列宽表格 + contain 截图位',
            'root': {
                'id': 'r_grid',
                'type': 'vstack',
                'gapCqw': 0.8,
                'children': [
                    {
                        'id': 'b_cards',
                        'type': 'tier-cards',
                        'columns': 3,
                        'heightMode': 'hug',
                        'items': [
                            {'title': f'角色{i}', 'desc': f'职责说明 {i}', 'iconAsset': 'ic.png'}
                            for i in range(1, 7)
                        ],
                    },
                    {
                        'id': 'h_bot',
                        'type': 'hstack',
                        'heightMode': 'fill',
                        'children': [
                            {
                                'id': 'b_tbl',
                                'type': 'table',
                                'weight': 0.65,
                                'headers': ['序号', '标准名称', '适用范围说明'],
                                'colWidths': [12, 28, 60],
                                'rows': [[str(i), f'GB/T {28000 + i}', f'覆盖平安校园第 {i} 项核心协议要求'] for i in range(1, 15)],
                            },
                            {
                                'id': 'b_scr',
                                'type': 'photo',
                                'weight': 0.35,
                                'fit': 'contain',
                                'defaultPhotoAsset': 'dash.png',
                            },
                        ],
                    },
                ],
            },
        }
        z = build_elastic_zip(
            {'schema': 'qihbg-pc-elastic/v1', 'name': '网格与比例表格版式', 'recommendedSections': ['design-standards']},
            v4_spec,
            assets={
                'ic.png': make_png_bytes(32, 32, (37, 99, 235, 255)),
                'dash.png': make_png_bytes(160, 90, (15, 23, 42, 255)),
            },
        )
        imp = self.store.import_layout_zip(self.admin, 'grid_tbl.pc-elastic.zip', z, scope='personal')
        tbl = imp['smartSpec']['root']['children'][1]['children'][0]
        scr = imp['smartSpec']['root']['children'][1]['children'][1]
        cards = imp['smartSpec']['root']['children'][0]
        self.assertEqual(tbl['colWidths'], [12.0, 28.0, 60.0])
        self.assertEqual(len(tbl['rows']), 14)
        self.assertEqual(scr['fit'], 'contain')
        self.assertEqual(cards['columns'], 3)
        self.assertEqual(len(cards['items']), 6)

        act = self.store.manage_layout(self.admin, imp['id'], 'activate', imp['revision'])
        proj = self.store.create_project(self.admin, {'name': '比例表格导出验证', 'preset': 'system-v4'})
        sec = next(s for s in proj['sections'] if s['code'] == 'design-standards')
        self.store.save_section(self.admin, proj['id'], sec['id'], {'enabled': True, 'layoutId': act['id'], 'contentModel': {}})
        exp = self.store.export_pptx(self.admin, proj['id'], {'themePackId': 'builtin-tech-blue'})
        dl = self.store.get_export_file(self.admin, proj['id'], exp['id'])
        audit = validate_pptx_package(dl['payload'])
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(dl['payload']), 'r') as zf:
            import re
            target_xml = ''
            for n in zf.namelist():
                if n.startswith('ppt/slides/slide') and n.endswith('.xml'):
                    sxml = zf.read(n).decode('utf-8', errors='ignore')
                    if 'GB/T 28014' in sxml:
                        target_xml = sxml
                        break
            self.assertTrue(target_xml, 'Exported slide with GB/T 28014 not found')
            self.assertIn('角色6', target_xml)
            grid_ws = [int(m) for m in re.findall(r'<a:gridCol w="(\d+)"/>', target_xml)]
            self.assertEqual(len(grid_ws), 3)
            self.assertGreater(grid_ws[2], grid_ws[1] * 1.8)
            self.assertGreater(grid_ws[1], grid_ws[0] * 1.8)

    def test_smart_box_v4_figma_primitives_runs_repeat_96pt_and_photo_overlay(self):
        v4_spec = {
            'engine': 'smart-box-v4',
            'preset': 'custom',
            'summary': 'Figma Auto-Layout 原语 + 72pt 混排 runs + repeat + photo 浮标',
            'root': {
                'id': 'r_fig',
                'type': 'frame',
                'direction': 'v',
                'gapCqw': 1.0,
                'children': [
                    {
                        'id': 'f_hero',
                        'type': 'frame',
                        'direction': 'v',
                        'heightMode': 'hug',
                        'pad': [1.0, 1.5, 1.0, 1.5],
                        'skin': {'bg': 'accent1', 'radiusCqw': 1.0, 'shadow': 'soft'},
                        'children': [
                            {
                                'id': 't_big',
                                'type': 'text',
                                'skin': {'align': 'center', 'lineHeight': 1.15},
                                'runs': [
                                    {'text': '365.6', 'pt': 72.0, 'bold': True, 'color': 'card'},
                                    {'text': ' 万元', 'pt': 28.0, 'bold': False, 'color': 'card'},
                                ],
                            },
                        ],
                    },
                    {
                        'id': 'rep_cards',
                        'type': 'repeat',
                        'direction': 'row',
                        'heightMode': 'fill',
                        'gapCqw': 1.2,
                        'children': [
                            {
                                'id': 'card_1',
                                'type': 'frame',
                                'direction': 'v',
                                'overflow': 'hidden',
                                'skin': {'bg': 'card', 'radiusCqw': 0.8, 'shadow': 'soft'},
                                'children': [
                                    {'id': 'sh_1', 'type': 'shape', 'shapeKind': 'pill', 'text': '公司价值', 'pt': 18.0, 'heightCqw': 3.5, 'skin': {'bg': 'accent1', 'textColor': 'card'}},
                                    {'id': 'ph_1', 'type': 'photo', 'heightCqw': 12.0, 'defaultPhotoAsset': 's1.png', 'overlayTitle': '平安社区出入口', 'overlayPt': 13.0},
                                ],
                            },
                            {
                                'id': 'card_2',
                                'type': 'frame',
                                'direction': 'v',
                                'overflow': 'hidden',
                                'skin': {'bg': 'card', 'radiusCqw': 0.8, 'shadow': 'soft'},
                                'children': [
                                    {'id': 'sh_2', 'type': 'shape', 'shapeKind': 'pill', 'text': '客户价值', 'pt': 18.0, 'heightCqw': 3.5, 'skin': {'bg': 'accent2', 'textColor': 'card'}},
                                    {'id': 't_2', 'type': 'text', 'text': '效率提升 3 倍', 'pt': 20.0, 'bold': True, 'color': 'accent1'},
                                ],
                            },
                        ],
                    },
                ],
            },
        }
        z = build_elastic_zip(
            {'schema': 'qihbg-pc-elastic/v1', 'name': 'Figma 原语验收', 'recommendedSections': ['cost']},
            v4_spec,
            assets={'s1.png': make_png_bytes(160, 90, (37, 99, 235, 255))},
        )
        imp = self.store.import_layout_zip(self.admin, 'figma.pc-elastic.zip', z, scope='personal')
        root = imp['smartSpec']['root']
        self.assertEqual(root['type'], 'frame')
        self.assertEqual(root['children'][0]['children'][0]['runs'][0]['pt'], 72.0)
        self.assertEqual(root['children'][1]['type'], 'repeat')
        self.assertEqual(root['children'][1]['children'][0]['children'][1]['overlayTitle'], '平安社区出入口')

        act = self.store.manage_layout(self.admin, imp['id'], 'activate', imp['revision'])
        proj = self.store.create_project(self.admin, {'name': 'Figma导出测试', 'preset': 'system-v4'})
        sec = next(s for s in proj['sections'] if s['code'] == 'cost')
        self.store.save_section(self.admin, proj['id'], sec['id'], {'enabled': True, 'layoutId': act['id'], 'contentModel': {}})
        exp = self.store.export_pptx(self.admin, proj['id'], {'themePackId': 'builtin-tech-blue'})
        dl = self.store.get_export_file(self.admin, proj['id'], exp['id'])
        audit = validate_pptx_package(dl['payload'])
        self.assertEqual(audit['brokenRels'], 0)
        with zipfile.ZipFile(io.BytesIO(dl['payload']), 'r') as zf:
            target_xml = ''
            for n in zf.namelist():
                if n.startswith('ppt/slides/slide') and n.endswith('.xml'):
                    sxml = zf.read(n).decode('utf-8', errors='ignore')
                    if '365.6' in sxml:
                        target_xml = sxml
                        break
            self.assertTrue(target_xml, 'Exported slide with 365.6 not found')
            self.assertIn('sz="7200"', target_xml)
            self.assertIn('sz="2800"', target_xml)
            self.assertIn('平安社区出入口', target_xml)
            self.assertIn('公司价值', target_xml)


if __name__ == '__main__':
    unittest.main()
