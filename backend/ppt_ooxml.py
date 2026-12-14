"""Pure Python standard-library OOXML (.pptx) Style Pack unpacker, color washer, and cross-pack composer.

Zero third-party dependencies. Supports:
1. 1:1 slide extraction, brand accent color washing (srgbClr -> schemeClr), embedded font stripping,
   slot/table/character-budget indexing, and normalized 16:9 skeleton extraction.
2. Cross-pack slide cloning & merging, all-theme*.xml global color synchronization,
   format-preserving text & native table replacement with automatic header-repeating pagination,
   and clean minimalist built-in slides for unmapped sections.
3. Strict ZIP/XML/relationship integrity validation (broken_rels == 0).
"""
import colorsys
import copy
import io
import json
import math
import os
import posixpath
import re
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter

NS = {
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
    'ct': 'http://schemas.openxmlformats.org/package/2006/content-types',
}

A_NS = f"{{{NS['a']}}}"
P_NS = f"{{{NS['p']}}}"
R_NS = f"{{{NS['r']}}}"
REL_NS = f"{{{NS['rel']}}}"
CT_NS = f"{{{NS['ct']}}}"

MAX_PPTX_BYTES = 200 * 1024 * 1024
MAX_UNPACK_ENTRIES = 4000
MAX_SLIDES_IN_PACK = 120
SLIDE_W_EMU = 12192000  # 13.333 in (16:9 widescreen)
SLIDE_H_EMU = 6858000   # 7.5 in

REL_TYPE_SLIDE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide'
REL_TYPE_LAYOUT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout'
REL_TYPE_MASTER = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster'
REL_TYPE_THEME = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme'
REL_TYPE_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
CT_SLIDE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'
CT_LAYOUT = 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml'
CT_MASTER = 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml'
CT_THEME = 'application/vnd.openxmlformats-officedocument.theme+xml'

DEFAULT_THEME_COLORS = {
    'dk1': '1A1A1A',
    'lt1': 'FFFFFF',
    'dk2': '1E293B',
    'lt2': 'F4F6FA',
    'accent1': '2563EB',
    'accent2': '0EA5E9',
    'accent3': '10B981',
    'accent4': 'F59E0B',
    'accent5': '6366F1',
    'accent6': 'DC2626',
}


class PptxError(ValueError):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


# -------------------- Color Math Helpers --------------------

def clean_hex(val, fallback='2563EB'):
    s = str(val or '').strip().lstrip('#').upper()
    return s if re.fullmatch(r'[0-9A-F]{6}', s) else fallback


def hex_to_rgb(h):
    h = clean_hex(h, '000000')
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def rgb_to_hex(r, g, b):
    clamp = lambda v: max(0, min(255, int(round(v))))
    return f'{clamp(r):02X}{clamp(g):02X}{clamp(b):02X}'


def luminance(h):
    r, g, b = hex_to_rgb(h)
    def lin(v):
        s = v / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def hex_to_hls(h):
    r, g, b = hex_to_rgb(h)
    hue, light, sat = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
    return hue * 360.0, light, sat


def is_chromatic(h):
    _, light, sat = hex_to_hls(h)
    return sat >= 0.22 and 0.12 <= light <= 0.86


def hue_distance(h1, h2):
    a, _, _ = hex_to_hls(h1)
    b, _, _ = hex_to_hls(h2)
    d = abs(a - b)
    return min(d, 360.0 - d)


def color_distance(h1, h2):
    r1, g1, b1 = hex_to_rgb(h1)
    r2, g2, b2 = hex_to_rgb(h2)
    return math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2)


def mix_hex(h1, h2, ratio1):
    r1, g1, b1 = hex_to_rgb(h1)
    r2, g2, b2 = hex_to_rgb(h2)
    r = 1.0 - ratio1
    return rgb_to_hex(r1 * ratio1 + r2 * r, g1 * ratio1 + g2 * r, b1 * ratio1 + b2 * r)


# -------------------- XML Helpers --------------------

def register_xml_namespaces(raw_bytes):
    text = raw_bytes.decode('utf-8', errors='ignore')
    for prefix, uri in re.findall(r'xmlns:([A-Za-z0-9_.-]+)="([^"]+)"', text):
        ET.register_namespace(prefix, uri)
    m = re.search(r'<[A-Za-z0-9_:-]+[^>]*\sxmlns="([^"]+)"', text[:1000])
    if m:
        ET.register_namespace('', m.group(1))


def serialize_xml(root, original_bytes=None):
    if original_bytes:
        register_xml_namespaces(original_bytes)
    else:
        ET.register_namespace('a', NS['a'])
        ET.register_namespace('p', NS['p'])
        ET.register_namespace('r', NS['r'])
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def parse_theme_xml(raw_bytes):
    root = ET.fromstring(raw_bytes)
    colors = {}
    cs = root.find('.//a:clrScheme', NS)
    if cs is not None:
        for ch in cs:
            tag = ch.tag.split('}')[-1]
            srgb = ch.find('.//a:srgbClr', NS)
            sys_c = ch.find('.//a:sysClr', NS)
            if srgb is not None and srgb.attrib.get('val'):
                colors[tag] = clean_hex(srgb.attrib['val'])
            elif sys_c is not None:
                val = sys_c.attrib.get('lastClr') or sys_c.attrib.get('val') or ''
                if re.fullmatch(r'[0-9A-Fa-f]{6}', val):
                    colors[tag] = val.upper()
    fonts = {'major': '', 'minor': ''}
    fs = root.find('.//a:fontScheme', NS)
    if fs is not None:
        for key, tag in (('major', 'majorFont'), ('minor', 'minorFont')):
            el = fs.find(f'a:{tag}', NS)
            if el is not None:
                ea = el.find('a:ea', NS)
                lat = el.find('a:latin', NS)
                tf = (ea.attrib.get('typeface') if ea is not None else '') or (lat.attrib.get('typeface') if lat is not None else '')
                fonts[key] = tf
    return colors, fonts


def apply_theme_colors_xml(theme_bytes, clr_map):
    root = ET.fromstring(theme_bytes)
    cs = root.find('.//a:clrScheme', NS)
    if cs is not None:
        for ch in cs:
            tag = ch.tag.split('}')[-1]
            if tag in clr_map and clr_map[tag]:
                for sub in list(ch):
                    ch.remove(sub)
                ET.SubElement(ch, f'{A_NS}srgbClr', {'val': clean_hex(clr_map[tag])})
    return serialize_xml(root, theme_bytes)


def resolve_fill_color(solid_fill, scheme):
    if solid_fill is None:
        return None
    srgb = solid_fill.find('a:srgbClr', NS)
    if srgb is not None and srgb.attrib.get('val'):
        val = srgb.attrib['val'].upper()
        return val if re.fullmatch(r'[0-9A-F]{6}', val) else None
    sch = solid_fill.find('a:schemeClr', NS)
    if sch is not None and sch.attrib.get('val'):
        key = sch.attrib['val']
        alias = {'tx1': 'dk1', 'bg1': 'lt1', 'tx2': 'dk2', 'bg2': 'lt2'}.get(key, key)
        val = scheme.get(alias, '')
        return val if re.fullmatch(r'[0-9A-F]{6}', val) else None
    return None


def ordered_slide_parts(zin):
    """Return ordered list of (slide_num, 'ppt/slides/slideN.xml', rId) according to presentation.xml."""
    if 'ppt/presentation.xml' not in zin.namelist() or 'ppt/_rels/presentation.xml.rels' not in zin.namelist():
        raise PptxError('不是有效的 .pptx 文件（缺少 presentation.xml）。', 422)
    pres = ET.fromstring(zin.read('ppt/presentation.xml'))
    rels = ET.fromstring(zin.read('ppt/_rels/presentation.xml.rels'))
    rid_map = {}
    for rel in rels:
        tgt = rel.attrib.get('Target', '')
        resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join('ppt', tgt))
        rid_map[rel.attrib.get('Id', '')] = resolved
    out = []
    sld_list = pres.find('p:sldIdLst', NS)
    if sld_list is not None:
        for idx, sld_id in enumerate(sld_list, 1):
            rid = sld_id.attrib.get(f'{R_NS}id', '')
            part = rid_map.get(rid, '')
            if part in zin.namelist():
                out.append((idx, part, rid))
    return out


def shape_box(el, cx, cy):
    xfrm = el.find('./p:spPr/a:xfrm', NS)
    if xfrm is None:
        xfrm = el.find('./p:grpSpPr/a:xfrm', NS)
    if xfrm is None:
        xfrm = el.find('./p:xfrm', NS)
    if xfrm is None:
        return None
    off = xfrm.find('a:off', NS)
    ext = xfrm.find('a:ext', NS)
    if off is None or ext is None:
        return None
    x = max(0.0, min(1.0, int(off.attrib.get('x', 0)) / max(1, cx)))
    y = max(0.0, min(1.0, int(off.attrib.get('y', 0)) / max(1, cy)))
    w = max(0.0, min(1.0, int(ext.attrib.get('cx', 0)) / max(1, cx)))
    h = max(0.0, min(1.0, int(ext.attrib.get('cy', 0)) / max(1, cy)))
    return [round(x, 3), round(y, 3), round(w, 3), round(h, 3)]


def classify_layout_and_sections(slide_idx, total_slides, title, text_all, tbl_count, pic_count, grp_count, sp_count, slots):
    t = (title + ' ' + text_all[:160]).upper()
    if slide_idx == 1:
        return 'cover', ['cover']
    if slide_idx == total_slides and ('感谢' in t or 'THE END' in t or 'THANKS' in t or len(text_all) < 70):
        return 'ending', ['ending']
    if '目录' in title or 'CONTENTS' in t:
        return 'toc', ['toc']
    if len(text_all) < 28 and tbl_count == 0 and pic_count <= 2:
        return 'divider', ['divider-01', 'divider-02', 'divider-03', 'divider-04', 'divider-05', 'divider-06']
    if 'SWOT' in t or 'PEST' in t:
        return 'quadrant', ['swot']
    if '生态全景' in t or '行业生态' in t or '十二大维度' in t or '12大维度' in t:
        return 'matrix-ecosystem', ['ecosystem', 'standards']
    if '研发总成本' in t or '营销目标' in t or '投入产出' in t or '投入与产出' in t:
        return 'kpi-dashboard', ['cost', 'marketing', 'roi']
    if '迭代' in t or '同类产品' in t:
        return 'roadmap-gallery', ['roadmap', 'similar-products']
    if tbl_count >= 2:
        return 'table-multi', ['manpower', 'certs', 'design-standards']
    if tbl_count == 1:
        secs = ['certs', 'ai-plan', 'performance', 'scorecard', 'ops-data']
        if '资质' in t or '证书' in t:
            secs = ['certs', 'design-standards']
        elif 'AI' in t or '智能' in t:
            secs = ['ai-plan']
        elif '性能' in t:
            secs = ['performance']
        elif '人力' in t or '周期' in t:
            secs = ['manpower']
        elif '竞品' in t or '跑分' in t:
            secs = ['competitors', 'scorecard']
        return 'table-single', secs
    if '概述' in title:
        return 'hero-summary', ['overview']
    if '定位' in title or '价值' in title or '理念' in title:
        return 'card-grid', ['value', 'positioning', 'concept']
    if '政策' in title or '市场' in title or '竞品' in title or '需求' in title:
        return 'split-compare', ['policy-pos', 'market-size', 'demand', 'competitors']
    if '场景' in title:
        return 'card-grid', ['scenarios']
    if 'AI' in title:
        return 'card-grid', ['ai-plan']
    if grp_count >= 3 or len(slots) >= 6 or sp_count >= 18:
        return 'card-grid', ['value', 'scenarios', 'ai-plan', 'policy-pos']
    return 'hero-summary', ['overview', 'positioning']


def build_wash_map(primary, secondary, fill_counts, table_counts):
    """Build automatic color wash map converting dominant brand hues to native schemeClr."""
    wash = {}
    all_colors = Counter()
    all_colors.update(fill_counts)
    all_colors.update(table_counts)
    p_hue, p_light, _ = hex_to_hls(primary)
    s_hue, _, _ = hex_to_hls(secondary)

    for hex_c, _ in all_colors.most_common(60):
        if hex_c in ('FFFFFF', '000000') or not re.fullmatch(r'[0-9A-F]{6}', hex_c):
            continue
        h, l, s = hex_to_hls(hex_c)
        if s < 0.14:
            continue
        d_p = min(abs(h - p_hue), 360.0 - abs(h - p_hue))
        d_s = min(abs(h - s_hue), 360.0 - abs(h - s_hue))
        if d_p <= 24.0:
            if l >= 0.88:
                wash[hex_c] = {'scheme': 'accent1', 'lumMod': 10000, 'lumOff': 90000}
            elif l < p_light - 0.08:
                wash[hex_c] = {'scheme': 'accent1', 'lumMod': 82000}
            else:
                wash[hex_c] = {'scheme': 'accent1'}
        elif d_s <= 22.0 and hue_distance(primary, secondary) >= 24.0:
            if l >= 0.88:
                wash[hex_c] = {'scheme': 'accent2', 'lumMod': 12000, 'lumOff': 88000}
            else:
                wash[hex_c] = {'scheme': 'accent2'}
    return wash


def wash_colors_in_root(root, wash_map):
    if not wash_map:
        return 0
    parent_map = {child: parent for parent in root.iter() for child in parent}
    washed = 0
    for node in list(root.findall('.//a:srgbClr', NS)):
        val = node.attrib.get('val', '').upper()
        if val not in wash_map:
            continue
        spec = wash_map[val]
        parent = parent_map.get(node)
        if parent is None:
            continue
        idx = list(parent).index(node)
        sch = ET.Element(f'{A_NS}schemeClr', {'val': spec['scheme']})
        for ch in list(node):
            sch.append(ch)
        if 'lumMod' in spec:
            ET.SubElement(sch, f'{A_NS}lumMod', {'val': str(spec['lumMod'])})
        if 'lumOff' in spec:
            ET.SubElement(sch, f'{A_NS}lumOff', {'val': str(spec['lumOff'])})
        parent.remove(node)
        parent.insert(idx, sch)
        washed += 1
    return washed


def synthesize_theme(scheme, fill_counts, table_counts, bg_counts, fonts):
    score = Counter()
    for c, n in fill_counts.items():
        score[c] += n
    for c, n in table_counts.items():
        score[c] += int(n * 1.4)
    for idx, k in enumerate(('accent1', 'accent2', 'accent3', 'accent4')):
        if scheme.get(k):
            score[scheme[k]] += max(4, 14 - idx * 3)

    ranked = score.most_common()
    raw_swatches = []
    for c, _ in ranked:
        if c in ('FFFFFF', '000000'):
            continue
        if all(color_distance(x, c) > 26 for x in raw_swatches):
            raw_swatches.append(c)
        if len(raw_swatches) >= 12:
            break

    dark_bg = sum(n for c, n in bg_counts.items() if luminance(c) < 0.22)
    light_bg = sum(n for c, n in bg_counts.items() if luminance(c) >= 0.22)
    is_dark = dark_bg > light_bg and dark_bg >= 3

    chromatic = [c for c, _ in ranked if is_chromatic(c)]
    primary = chromatic[0] if chromatic else scheme.get('accent1', '2563EB')
    if luminance(primary) > 0.78 and len(chromatic) > 1:
        alt = next((c for c in chromatic if luminance(c) <= 0.72), None)
        if alt:
            primary = alt

    secondary = next((c for c in chromatic if c != primary and hue_distance(c, primary) >= 26 and luminance(c) <= 0.78), None)
    if not secondary:
        secondary = mix_hex(primary, '0EA5E9' if not is_dark else 'F59E0B', 0.35)

    dark_tbl = [c for c, _ in table_counts.most_common() if c != 'FFFFFF' and luminance(c) < 0.55]
    table_header_bg = dark_tbl[0] if dark_tbl else (mix_hex(primary, '0F172A', 0.55) if not is_dark else '1E293B')

    ooxml_colors = {
        'dk1': 'F8FAFC' if is_dark else '1A1A1A',
        'lt1': '0B1120' if is_dark else 'FFFFFF',
        'dk2': 'E2E8F0' if is_dark else table_header_bg,
        'lt2': '1E293B' if is_dark else mix_hex(primary, 'FFFFFF', 0.06),
        'accent1': primary,
        'accent2': secondary,
        'accent3': mix_hex(primary, '0F172A', 0.72),
        'accent4': '595959',
        'accent5': '0EA5E9',
        'accent6': '059669',
    }
    cover_bg = mix_hex(primary, '0B1120', 0.30) if not is_dark else '0B1120'
    theme_json = {
        'isDark': is_dark,
        'canvasBg': '0B1120' if is_dark else 'FFFFFF',
        'cardBg': '151F32' if is_dark else 'FAFAFA',
        'divider': '334155' if is_dark else 'E2E8F0',
        'titleText': 'F8FAFC' if is_dark else '1A1A1A',
        'bodyText': 'CBD5E1' if is_dark else '374151',
        'mutedText': '94A3B8' if is_dark else '6B7280',
        'accentPrimary': primary,
        'accentSecondary': secondary,
        'accentSoft': '1E293B' if is_dark else mix_hex(primary, 'FFFFFF', 0.08),
        'tableHeaderBg': table_header_bg,
        'tableHeaderText': 'FFFFFF' if luminance(table_header_bg) < 0.45 else '1A1A1A',
        'surfaceLight': {
            'canvasBg': 'FFFFFF',
            'cardBg': 'F8FAFC',
            'divider': 'E2E8F0',
            'titleText': '0F172A',
            'bodyText': '334155',
            'mutedText': '64748B',
            'accentSoft': mix_hex(primary, 'FFFFFF', 0.08),
        },
        'surfaceDark': {
            'coverBg': cover_bg,
            'cardBg': mix_hex(cover_bg, 'FFFFFF', 0.90),
            'coverText': 'FFFFFF',
            'coverMuted': 'CBD5E1',
            'accentOnDark': secondary if luminance(secondary) > 0.35 else mix_hex(secondary, 'FFFFFF', 0.65),
        },
        'tableStyle': 'soft-header',
        'fonts': {'major': fonts.get('major') or 'Microsoft YaHei', 'minor': fonts.get('minor') or 'Microsoft YaHei'},
        'ooxmlColors': ooxml_colors,
        'rawSwatches': raw_swatches,
        'ratioRule': '80%纯净留白 / 15%中性文字层级 / 5%主辅强调色克制点缀',
    }
    return theme_json


def assign_semantic_keys(slots, layout_type='hero-summary'):
    """Assign canonical semantic keys (title, headline, item_N_title/desc/metric) for lossless A->B->A layout swaps."""
    editable = [s for s in slots if not s.get('locked')]
    used = set()
    # 1. Title slot
    title_s = next((s for s in editable if s.get('role') == 'title'), editable[0] if editable else None)
    if title_s is not None:
        title_s['semanticKey'] = 'title'
        used.add(title_s['id'])
    # 2. Headline / subtitle slot
    head_s = next((s for s in editable if s['id'] not in used and s.get('role') == 'subtitle'), None)
    if head_s is not None:
        head_s['semanticKey'] = 'headline'
        used.add(head_s['id'])
    # 3. Remaining editable slots -> structured item fields
    rem = [s for s in editable if s['id'] not in used]
    if layout_type == 'cover':
        cover_keys = ['headline', 'cover_tags', 'cover_meta', 'item_1_desc']
        for idx, s in enumerate(rem):
            s['semanticKey'] = cover_keys[idx] if idx < len(cover_keys) else f'item_{idx + 1}_desc'
    else:
        item_idx = 0
        for s in rem:
            role = s.get('role', 'body')
            txt = str(s.get('sample', ''))
            has_num = bool(re.search(r'\d+(?:\.\d+)?\s*(?:%|万|亿|ms|秒|倍|家|套|人天)', txt))
            if role == 'label' and has_num and item_idx > 0:
                s['semanticKey'] = f'item_{item_idx}_metric'
            elif role == 'label':
                item_idx += 1
                s['semanticKey'] = f'item_{item_idx}_title'
            else:
                if item_idx == 0:
                    item_idx = 1
                elif any(x.get('semanticKey') == f'item_{item_idx}_desc' for x in editable):
                    item_idx += 1
                s['semanticKey'] = f'item_{item_idx}_desc'
    for s in slots:
        if s.get('locked'):
            s.setdefault('semanticKey', '')
    return slots


def compute_structure_contract(layout_type, slots, tables_meta, images_meta):
    """Derive technical structure contract (kind, itemCapacity, hasReplaceableImages, dedup fingerprint)."""
    editable = [s for s in slots if not s.get('locked')]
    rep_images = [im for im in images_meta if im.get('replaceable')]
    item_nums = set()
    for s in editable:
        m = re.match(r'^item_(\d+)_', str(s.get('semanticKey', '')))
        if m:
            item_nums.add(int(m.group(1)))
    if tables_meta:
        kind = 'table'
        cap = max(4, sum(max(1, t.get('rows', 4) - 1) for t in tables_meta))
    elif layout_type == 'cover':
        kind = 'cover'
        cap = max(1, len(editable))
    elif layout_type == 'quadrant':
        kind = 'quadrant-4'
        cap = 4
    elif layout_type == 'kpi-dashboard':
        kind = 'kpi-data'
        cap = max(3, len(item_nums))
    elif rep_images and len(editable) <= 6:
        kind = 'split-image'
        cap = max(1, len(item_nums) or len(editable))
    elif len(item_nums) >= 4:
        kind = 'card-4'
        cap = len(item_nums)
    elif len(item_nums) == 3:
        kind = 'card-3'
        cap = 3
    elif len(item_nums) == 2:
        kind = 'card-2'
        cap = 2
    else:
        kind = 'bullets'
        cap = max(3, len(editable))

    # Fingerprint buckets similar slides (same structure + table presence + image presence + rough slot tier)
    slot_tier = min(6, max(1, (len(editable) + 1) // 2))
    fp = f"{kind}|t{min(2, len(tables_meta))}|i{1 if rep_images else 0}|s{slot_tier}"
    return {
        'structureKind': kind,
        'itemCapacity': cap,
        'hasImages': bool(rep_images),
        'fingerprint': fp,
    }


def _strip_embedded_fonts_in_pres(pres_root, pres_rels_root, drop_parts):
    ef = pres_root.find('p:embeddedFontLst', NS)
    if ef is not None:
        pres_root.remove(ef)
    for rel in list(pres_rels_root):
        tgt = rel.attrib.get('Target', '')
        rtype = rel.attrib.get('Type', '')
        if 'fonts/' in tgt or rtype.endswith('/font'):
            resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join('ppt', tgt))
            drop_parts.add(resolved)
            pres_rels_root.remove(rel)


def inspect_and_unpack(pptx_bytes, strip_embedded_fonts=True, wash_colors=True):
    """Unpack an uploaded .pptx into a clean standardized Style Pack (theme + washed slides.pptx + catalog)."""
    if not pptx_bytes or len(pptx_bytes) > MAX_PPTX_BYTES:
        raise PptxError('上传的 .pptx 文件为空或超过 200MB 上限。', 422)
    try:
        zin = zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r')
    except zipfile.BadZipFile:
        raise PptxError('文件不是有效的 .pptx 压缩包。', 422)

    with zin:
        names = zin.namelist()
        if len(names) > MAX_UNPACK_ENTRIES:
            raise PptxError('文件内部条目过多，暂不支持解析。', 422)
        ordered = ordered_slide_parts(zin)
        if not ordered:
            raise PptxError('PPT 中未找到有效幻灯片页面。', 422)
        if len(ordered) > MAX_SLIDES_IN_PACK:
            ordered = ordered[:MAX_SLIDES_IN_PACK]

        pres_root = ET.fromstring(zin.read('ppt/presentation.xml'))
        sld_sz = pres_root.find('.//p:sldSz', NS)
        cx = int(sld_sz.attrib['cx']) if sld_sz is not None else SLIDE_W_EMU
        cy = int(sld_sz.attrib['cy']) if sld_sz is not None else SLIDE_H_EMU

        # Collect theme schemes (check all theme*.xml)
        theme_parts = sorted([n for n in names if re.fullmatch(r'ppt/theme/theme\d+\.xml', n)])
        scheme = dict(DEFAULT_THEME_COLORS)
        fonts = {'major': '', 'minor': ''}
        for tp in theme_parts:
            c_map, f_map = parse_theme_xml(zin.read(tp))
            if c_map:
                scheme.update(c_map)
            if f_map.get('major') and not fonts['major']:
                fonts['major'] = f_map['major']
            if f_map.get('minor') and not fonts['minor']:
                fonts['minor'] = f_map['minor']

        fill_counts = Counter()
        table_counts = Counter()
        bg_counts = Counter()
        slide_catalog = []

        for slide_no, spart, _ in ordered:
            root = ET.fromstring(zin.read(spart))
            bg_fill = root.find('.//p:bg//a:solidFill', NS)
            bg_c = resolve_fill_color(bg_fill, scheme)
            if bg_c:
                bg_counts[bg_c] += 1

            slots = []
            skeleton = []
            all_lines = []
            title_candidates = []

            for sp in root.findall('.//p:sp', NS):
                sf = sp.find('./p:spPr/a:solidFill', NS)
                fc = resolve_fill_color(sf, scheme)
                if fc:
                    fill_counts[fc] += 1
                box = shape_box(sp, cx, cy)
                nv = sp.find('.//p:cNvPr', NS)
                sp_id = nv.attrib.get('id', '') if nv is not None else ''
                sp_name = nv.attrib.get('name', '') if nv is not None else ''
                lines = []
                max_sz = 12.0
                for p_el in sp.findall('.//a:p', NS):
                    line = ''.join(t.text for t in p_el.findall('.//a:t', NS) if t.text).strip()
                    if line:
                        lines.append(line)
                for rpr in sp.findall('.//a:rPr', NS):
                    if 'sz' in rpr.attrib:
                        try:
                            max_sz = max(max_sz, int(rpr.attrib['sz']) / 100.0)
                        except ValueError:
                            pass
                if lines:
                    sample_text = '\n'.join(lines)
                    all_lines.extend(lines)
                    w_in = (box[2] * cx / 914400.0) if box else 4.0
                    h_in = (box[3] * cy / 914400.0) if box else 0.8
                    chars_per_line = max(4, int((w_in * 0.92) / max(0.11, max_sz / 72.0)))
                    max_lines = max(1, int((h_in * 0.95) / max(0.16, max_sz * 1.35 / 72.0)))
                    max_chars = max(8, min(600, max(len(sample_text) + 12, chars_per_line * max_lines)))
                    role = 'body'
                    if box and box[1] < 0.20 and max_sz >= 18:
                        role = 'title'
                        title_candidates.append((max_sz, box[1], lines[0]))
                    elif box and box[1] < 0.25 and len(sample_text) <= 50:
                        role = 'subtitle'
                        title_candidates.append((max_sz * 0.9, box[1], lines[0]))
                    elif len(sample_text) <= 18:
                        role = 'label'
                    # Auto-lock obvious decorative elements (page numbers, 01/02 step badges, tiny corner marks)
                    stripped_txt = sample_text.strip()
                    is_page_num = bool(re.fullmatch(r'\d{1,3}(?:\s*/\s*\d{1,3})?', stripped_txt)) and bool(box and box[1] >= 0.84)
                    is_badge_num = bool(re.fullmatch(r'0?[1-9]|1[0-2]|①|②|③|④|⑤|⑥|⑦|⑧', stripped_txt))
                    is_tiny_deco = bool(max_sz <= 9.5 and len(stripped_txt) <= 14 and re.fullmatch(r'[A-Za-z0-9\s._/|-]+', stripped_txt))
                    auto_locked = is_page_num or is_badge_num or is_tiny_deco
                    slots.append({
                        'id': f'sp:{sp_id}',
                        'spId': sp_id,
                        'name': sp_name[:40],
                        'role': role,
                        'label': lines[0][:24] if role in ('title', 'label') else (sp_name[:20] or f'文本槽 {sp_id}'),
                        'sample': sample_text[:300],
                        'fontSize': round(max_sz, 1),
                        'maxChars': max_chars,
                        'box': box or [0.05, 0.1, 0.4, 0.1],
                        'locked': auto_locked,
                    })
                    if box and box[2] >= 0.04 and box[3] >= 0.025:
                        skeleton.append({'kind': 'title' if role == 'title' else 'text', 'box': box, 'accent': bool(fc and is_chromatic(fc))})
                elif box and box[2] >= 0.06 and box[3] >= 0.04 and fc and fc != 'FFFFFF':
                    skeleton.append({'kind': 'card', 'box': box, 'accent': is_chromatic(fc)})

            tables_meta = []
            for t_idx, gf in enumerate(root.findall('.//p:graphicFrame', NS)):
                tbl = gf.find('.//a:tbl', NS)
                if tbl is None:
                    continue
                t_box = shape_box(gf, cx, cy)
                for tp in tbl.findall('.//a:tcPr/a:solidFill', NS):
                    tc_c = resolve_fill_color(tp, scheme)
                    if tc_c:
                        table_counts[tc_c] += 1
                trs = tbl.findall('.//a:tr', NS)
                rows_txt = []
                for tr in trs:
                    row = [''.join(t.text for t in tc.findall('.//a:t', NS) if t.text).strip() for tc in tr.findall('.//a:tc', NS)]
                    rows_txt.append(row)
                headers = rows_txt[0] if rows_txt else []
                tables_meta.append({
                    'index': t_idx,
                    'rows': len(rows_txt),
                    'cols': len(headers),
                    'headers': headers[:12],
                    'sampleRows': rows_txt[1:4],
                })
                if t_box:
                    skeleton.append({'kind': 'table', 'box': t_box, 'accent': True})

            pics = root.findall('.//p:pic', NS)
            images_meta = []
            rep_img_idx = 0
            for p_idx, pic in enumerate(pics[:12]):
                pb = shape_box(pic, cx, cy)
                nv_pic = pic.find('.//p:cNvPr', NS)
                pic_id = nv_pic.attrib.get('id', str(p_idx + 1)) if nv_pic is not None else str(p_idx + 1)
                pic_name = nv_pic.attrib.get('name', f'图片 {p_idx + 1}') if nv_pic is not None else f'图片 {p_idx + 1}'
                blip = pic.find('.//a:blip', NS)
                embed_rid = blip.attrib.get(f'{R_NS}embed', '') if blip is not None else ''
                is_bg_or_tiny = bool(
                    not pb
                    or (pb[2] >= 0.90 and pb[3] >= 0.86)
                    or (pb[2] <= 0.06 and pb[3] <= 0.06)
                )
                replaceable = not is_bg_or_tiny
                if replaceable:
                    rep_img_idx += 1
                images_meta.append({
                    'id': f'pic:{pic_id}',
                    'picId': str(pic_id),
                    'embedRid': embed_rid,
                    'name': pic_name[:40],
                    'label': (f'产品/内容配图 {rep_img_idx}' if replaceable else f'装饰图案 ({pic_name[:14]})'),
                    'role': 'replaceable' if replaceable else 'decorative',
                    'replaceable': replaceable,
                    'semanticKey': f'image_{rep_img_idx}' if replaceable else '',
                    'box': pb or [0.0, 0.0, 0.2, 0.2],
                })
                if pb and pb[2] >= 0.08 and pb[3] >= 0.08:
                    skeleton.append({'kind': 'image', 'box': pb, 'accent': replaceable})

            title_candidates.sort(key=lambda item: (-item[0], item[1]))
            title = title_candidates[0][2][:42] if title_candidates else (all_lines[0][:42] if all_lines else f'第 {slide_no} 页')
            slots.sort(key=lambda item: (round(item['box'][1], 2), round(item['box'][0], 2)))
            full_text = ' '.join(all_lines)
            layout_type, rec_sections = classify_layout_and_sections(
                slide_no, len(ordered), title, full_text, len(tables_meta), len(pics),
                len(root.findall('.//p:grpSp', NS)), len(root.findall('.//p:sp', NS)), slots
            )
            assign_semantic_keys(slots, layout_type)
            contract = compute_structure_contract(layout_type, slots, tables_meta, images_meta)

            slide_catalog.append({
                'slideNo': slide_no,
                'origPart': spart,
                'name': title,
                'layoutType': layout_type,
                'recommendedSections': rec_sections,
                'slots': slots[:40],
                'tables': tables_meta,
                'images': images_meta,
                'structureKind': contract['structureKind'],
                'itemCapacity': contract['itemCapacity'],
                'hasImages': contract['hasImages'],
                'fingerprint': contract['fingerprint'],
                'picCount': len(pics),
                'charCount': len(full_text),
                'skeleton': skeleton[:36],
            })

        theme_json = synthesize_theme(scheme, fill_counts, table_counts, bg_counts, fonts)
        wash_map = build_wash_map(theme_json['accentPrimary'], theme_json['accentSecondary'], fill_counts, table_counts) if wash_colors else {}

        # Produce slimmed & washed slides.pptx
        drop_parts = set()
        for n in names:
            if re.match(r'^ppt/notesSlides/(?:_rels/)?notesSlide\d+\.xml(?:\.rels)?$', n):
                drop_parts.add(n)
            if strip_embedded_fonts and n.startswith('ppt/fonts/'):
                drop_parts.add(n)

        pres_raw = zin.read('ppt/presentation.xml')
        pres_out = ET.fromstring(pres_raw)
        pres_rels_raw = zin.read('ppt/_rels/presentation.xml.rels')
        pres_rels_out = ET.fromstring(pres_rels_raw)
        if strip_embedded_fonts:
            _strip_embedded_fonts_in_pres(pres_out, pres_rels_out, drop_parts)

        modified = {}
        referenced_media = set()
        washed_nodes = 0

        for n in names:
            if n in drop_parts:
                continue
            if n == 'ppt/presentation.xml':
                modified[n] = serialize_xml(pres_out, pres_raw)
            elif n == 'ppt/_rels/presentation.xml.rels':
                modified[n] = serialize_xml(pres_rels_out, pres_rels_raw)
            elif re.fullmatch(r'ppt/slides/slide\d+\.xml', n) and wash_map:
                raw_s = zin.read(n)
                s_root = ET.fromstring(raw_s)
                washed_nodes += wash_colors_in_root(s_root, wash_map)
                modified[n] = serialize_xml(s_root, raw_s)
            elif re.fullmatch(r'ppt/slides/_rels/slide\d+\.xml\.rels', n):
                raw_r = zin.read(n)
                r_root = ET.fromstring(raw_r)
                for rel in list(r_root):
                    tgt = rel.attrib.get('Target', '')
                    if 'notesSlide' in tgt:
                        r_root.remove(rel)
                    elif tgt:
                        referenced_media.add(os.path.basename(tgt))
                modified[n] = serialize_xml(r_root, raw_r)
            elif n.endswith('.rels'):
                raw_r = zin.read(n)
                r_root = ET.fromstring(raw_r)
                for rel in r_root:
                    tgt = rel.attrib.get('Target', '')
                    if tgt:
                        referenced_media.add(os.path.basename(tgt))
            elif re.fullmatch(r'ppt/theme/theme\d+\.xml', n):
                modified[n] = apply_theme_colors_xml(zin.read(n), theme_json['ooxmlColors'])

        for n in names:
            if n.startswith('ppt/media/') and os.path.basename(n) not in referenced_media:
                drop_parts.add(n)

        ct_raw = zin.read('[Content_Types].xml')
        ct_root = ET.fromstring(ct_raw)
        for ov in list(ct_root):
            pn = ov.attrib.get('PartName', '').lstrip('/')
            if pn in drop_parts:
                ct_root.remove(ov)
        modified['[Content_Types].xml'] = serialize_xml(ct_root, ct_raw)

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                if item.filename in drop_parts:
                    continue
                zout.writestr(item.filename, modified.get(item.filename, zin.read(item.filename)))

        cleaned_bytes = buf.getvalue()
        validate_pptx_package(cleaned_bytes)
        theme_xml = zin.read(theme_parts[0]) if theme_parts else _minimal_theme_xml(theme_json['ooxmlColors'])
        theme_xml = apply_theme_colors_xml(theme_xml, theme_json['ooxmlColors'])

        # Extract embedded WPS/PowerPoint thumbnail if present (most useful for 1-slide uploads)
        thumb_bytes = None
        thumb_ext = ''
        for cand, ext in (('docProps/thumbnail.jpeg', 'jpg'), ('docProps/thumbnail.jpg', 'jpg'), ('docProps/thumbnail.png', 'png')):
            if cand in names:
                raw_t = zin.read(cand)
                if 200 <= len(raw_t) <= 8 * 1024 * 1024:
                    thumb_bytes = raw_t
                    thumb_ext = ext
                    break

        return {
            'theme': theme_json,
            'themeXml': theme_xml,
            'layouts': slide_catalog,
            'cleanedPptx': cleaned_bytes,
            'washedColorNodes': washed_nodes,
            'washMap': wash_map,
            'thumbnailBytes': thumb_bytes if len(ordered) == 1 else None,
            'thumbnailExt': thumb_ext if len(ordered) == 1 else '',
            'originalBytes': len(pptx_bytes),
            'cleanedBytes': len(cleaned_bytes),
        }


# -------------------- Format-Preserving Text & Table Injection --------------------

def replace_shape_text(root, sp_id, new_text):
    target_sp = None
    for sp in root.findall('.//p:sp', NS):
        nv = sp.find('.//p:cNvPr', NS)
        if nv is not None and nv.attrib.get('id') == str(sp_id):
            target_sp = sp
            break
    if target_sp is None:
        return False
    tx_body = target_sp.find('p:txBody', NS)
    if tx_body is None:
        return False
    paras = tx_body.findall('a:p', NS)
    if not paras:
        return False
    tpl_p = paras[0]
    tpl_r = None
    for p in paras:
        runs = p.findall('a:r', NS)
        if runs:
            tpl_p, tpl_r = p, runs[0]
            break
    tpl_ppr = copy.deepcopy(tpl_p.find('a:pPr', NS))
    tpl_rpr = copy.deepcopy(tpl_r.find('a:rPr', NS)) if tpl_r is not None else None
    tpl_end = copy.deepcopy(tpl_p.find('a:endParaRPr', NS))
    for p in paras:
        tx_body.remove(p)
    lines = str(new_text).split('\n')
    for line in lines:
        p = ET.Element(f'{A_NS}p')
        if tpl_ppr is not None:
            p.append(copy.deepcopy(tpl_ppr))
        r = ET.Element(f'{A_NS}r')
        if tpl_rpr is not None:
            r.append(copy.deepcopy(tpl_rpr))
        t = ET.Element(f'{A_NS}t')
        t.text = line
        r.append(t)
        p.append(r)
        if tpl_end is not None:
            p.append(copy.deepcopy(tpl_end))
        tx_body.append(p)
    return True


def _set_cell_text(tc, text_val):
    tx_body = tc.find('a:txBody', NS)
    if tx_body is None:
        return
    paras = tx_body.findall('a:p', NS)
    if not paras:
        return
    tpl_p = paras[0]
    runs = tpl_p.findall('a:r', NS)
    tpl_ppr = copy.deepcopy(tpl_p.find('a:pPr', NS))
    tpl_rpr = copy.deepcopy(runs[0].find('a:rPr', NS)) if runs else None
    tpl_end = copy.deepcopy(tpl_p.find('a:endParaRPr', NS))
    for p in paras:
        tx_body.remove(p)
    for line in str(text_val).split('\n'):
        p = ET.Element(f'{A_NS}p')
        if tpl_ppr is not None:
            p.append(copy.deepcopy(tpl_ppr))
        r = ET.Element(f'{A_NS}r')
        if tpl_rpr is not None:
            r.append(copy.deepcopy(tpl_rpr))
        t = ET.Element(f'{A_NS}t')
        t.text = line
        r.append(t)
        p.append(r)
        if tpl_end is not None:
            p.append(copy.deepcopy(tpl_end))
        tx_body.append(p)


def replace_table_data(root, table_index, headers, rows):
    tbls = root.findall('.//a:tbl', NS)
    if table_index >= len(tbls):
        return False
    tbl = tbls[table_index]
    trs = tbl.findall('a:tr', NS)
    if not trs:
        return False
    hdr_tr = trs[0]
    tpl_row_even = copy.deepcopy(trs[1]) if len(trs) > 1 else copy.deepcopy(hdr_tr)
    tpl_row_odd = copy.deepcopy(trs[2]) if len(trs) > 2 else copy.deepcopy(tpl_row_even)
    orig_cols = len(hdr_tr.findall('a:tc', NS))

    if headers:
        hdr_cells = hdr_tr.findall('a:tc', NS)
        for ci, cell in enumerate(hdr_cells):
            if ci < len(headers):
                _set_cell_text(cell, headers[ci])

    for old_tr in trs[1:]:
        tbl.remove(old_tr)

    for r_idx, row_vals in enumerate(rows):
        tr = copy.deepcopy(tpl_row_odd if r_idx % 2 == 1 else tpl_row_even)
        cells = tr.findall('a:tc', NS)
        for ci in range(min(orig_cols, len(cells))):
            val = row_vals[ci] if ci < len(row_vals) else ''
            _set_cell_text(cells[ci], val)
        tbl.append(tr)
    return True


# -------------------- Built-in Clean Minimalist OOXML Deck & Slide Builders --------------------

def _minimal_theme_xml(clr_map):
    c = {**DEFAULT_THEME_COLORS, **(clr_map or {})}
    return f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="{NS['a']}" name="PlanningCenterTheme">
  <a:themeElements>
    <a:clrScheme name="PlanningCenter">
      <a:dk1><a:srgbClr val="{clean_hex(c['dk1'])}"/></a:dk1>
      <a:lt1><a:srgbClr val="{clean_hex(c['lt1'])}"/></a:lt1>
      <a:dk2><a:srgbClr val="{clean_hex(c['dk2'])}"/></a:dk2>
      <a:lt2><a:srgbClr val="{clean_hex(c['lt2'])}"/></a:lt2>
      <a:accent1><a:srgbClr val="{clean_hex(c['accent1'])}"/></a:accent1>
      <a:accent2><a:srgbClr val="{clean_hex(c['accent2'])}"/></a:accent2>
      <a:accent3><a:srgbClr val="{clean_hex(c['accent3'])}"/></a:accent3>
      <a:accent4><a:srgbClr val="{clean_hex(c['accent4'])}"/></a:accent4>
      <a:accent5><a:srgbClr val="{clean_hex(c['accent5'])}"/></a:accent5>
      <a:accent6><a:srgbClr val="{clean_hex(c['accent6'])}"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink>
      <a:folHlink><a:srgbClr val="954D72"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="PlanningFonts">
      <a:majorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Office">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>'''.encode('utf-8')


def _xml_esc(s):
    return (str(s or '').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;'))


def _build_builtin_slide_xml(title, chapter, subtitle, bullets=None, table_headers=None, table_rows=None, footer=''):
    """Generate a restrained, clean 80/15/5 native OOXML slide bound strictly to schemeClr."""
    bullets = bullets or []
    table_headers = table_headers or []
    table_rows = table_rows or []

    shapes_xml = [
        # Top ultra-thin accent line
        f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="2" name="TopAccent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{SLIDE_W_EMU}" cy="45720"/></a:xfrm>
            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            <a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>
        </p:sp>''',
        # Chapter badge
        f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="3" name="ChapterBadge"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="502920" y="292608"/><a:ext cx="512064" cy="310896"/></a:xfrm>
            <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 18000"/></a:avLst></a:prstGeom>
            <a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>
          <p:txBody><a:bodyPr anchor="ctr" lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/>
            <a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="zh-CN" sz="1200" b="1"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(chapter or "01")}</a:t></a:r></a:p>
          </p:txBody>
        </p:sp>''',
        # Title
        f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="4" name="SlideTitle"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="1120000" y="240000"/><a:ext cx="10400000" cy="420000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
          <p:txBody><a:bodyPr anchor="ctr" lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/>
            <a:p><a:r><a:rPr lang="zh-CN" sz="2200" b="1"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(title)}</a:t></a:r></a:p>
          </p:txBody>
        </p:sp>''',
        # Thin header divider
        f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="5" name="Divider"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="502920" y="960000"/><a:ext cx="11186160" cy="12700"/></a:xfrm>
            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            <a:solidFill><a:schemeClr val="dk1"><a:alpha val="14000"/></a:schemeClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>
        </p:sp>''',
    ]
    if subtitle:
        shapes_xml.append(f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="6" name="SlideSubtitle"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="1120000" y="645000"/><a:ext cx="10500000" cy="270000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
          <p:txBody><a:bodyPr anchor="ctr" lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/>
            <a:p><a:r><a:rPr lang="zh-CN" sz="1100"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="62000"/></a:schemeClr></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(subtitle)}</a:t></a:r></a:p>
          </p:txBody>
        </p:sp>''')

    if table_headers:
        cols = max(1, len(table_headers))
        tbl_w = 11186160
        col_w = tbl_w // cols
        grid_cols = ''.join(f'<a:gridCol w="{col_w}"/>' for _ in range(cols))
        hdr_cells = ''.join(f'''<a:tc>
          <a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="1100" b="1"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(h)}</a:t></a:r></a:p></a:txBody>
          <a:tcPr marL="91440" marR="91440" marT="68580" marB="68580" anchor="ctr">
            <a:lnL w="6350"><a:noFill/></a:lnL><a:lnR w="6350"><a:noFill/></a:lnR>
            <a:lnT w="12700"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:lnT>
            <a:lnB w="12700"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:lnB>
            <a:solidFill><a:schemeClr val="dk2"/></a:solidFill>
          </a:tcPr>
        </a:tc>''' for h in table_headers)
        row_h = min(780000, max(440000, int(4600000 / max(1, len(table_rows)))))
        body_trs = []
        for ri, row in enumerate(table_rows):
            fill_xml = '<a:solidFill><a:schemeClr val="lt2"/></a:solidFill>' if ri % 2 == 1 else '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>'
            tcs = []
            for ci in range(cols):
                val = row[ci] if ci < len(row) else ''
                bold_attr = ' b="1"' if ci == 0 else ''
                tcs.append(f'''<a:tc>
                  <a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="1050"{bold_attr}><a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(val)}</a:t></a:r></a:p></a:txBody>
                  <a:tcPr marL="91440" marR="91440" marT="54864" marB="54864" anchor="ctr">
                    <a:lnL w="6350"><a:noFill/></a:lnL><a:lnR w="6350"><a:noFill/></a:lnR>
                    <a:lnT w="6350"><a:noFill/></a:lnT>
                    <a:lnB w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="16000"/></a:schemeClr></a:solidFill></a:lnB>
                    {fill_xml}
                  </a:tcPr>
                </a:tc>''')
            body_trs.append(f'<a:tr h="{row_h}">{"".join(tcs)}</a:tr>')
        shapes_xml.append(f'''<p:graphicFrame>
          <p:nvGraphicFramePr><p:cNvPr id="7" name="NativeTable"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
          <p:xfrm><a:off x="502920" y="1160000"/><a:ext cx="{tbl_w}" cy="5100000"/></p:xfrm>
          <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
            <a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>{grid_cols}</a:tblGrid>
              <a:tr h="460000">{hdr_cells}</a:tr>{"".join(body_trs)}
            </a:tbl>
          </a:graphicData></a:graphic>
        </p:graphicFrame>''')
    elif bullets:
        paras_xml = ''.join(f'''<a:p><a:pPr marL="228600" indent="-228600" spcAft="12000"><a:buChar char="▪"/></a:pPr>
          <a:r><a:rPr lang="zh-CN" sz="1350"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(b)}</a:t></a:r>
        </a:p>''' for b in bullets[:14])
        shapes_xml.append(f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="8" name="BodyContent"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="580000" y="1220000"/><a:ext cx="11000000" cy="5000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
          <p:txBody><a:bodyPr wrap="square" lIns="91440" rIns="91440" tIns="91440" bIns="91440"/><a:lstStyle/>{paras_xml}</p:txBody>
        </p:sp>''')

    if footer:
        shapes_xml.append(f'''<p:sp>
          <p:nvSpPr><p:cNvPr id="9" name="Footer"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="502920" y="6460000"/><a:ext cx="11186160" cy="240000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
          <p:txBody><a:bodyPr anchor="ctr" lIns="0" rIns="0" tIns="0" bIns="0"/><a:lstStyle/>
            <a:p><a:r><a:rPr lang="zh-CN" sz="900"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="45000"/></a:schemeClr></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>{_xml_esc(footer)}</a:t></a:r></a:p>
          </p:txBody>
        </p:sp>''')

    return f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="{NS['a']}" xmlns:r="{NS['r']}" xmlns:p="{NS['p']}">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      {"".join(shapes_xml)}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>'''.encode('utf-8')


def _smart_estimate_lines(text, width_emu, font_pt):
    """Estimate wrapped visual line count for mixed CJK/ASCII text inside width_emu."""
    s = str(text or '').strip()
    if not s:
        return 1
    usable_pt = max(30.0, (width_emu / 12700.0) - 2.5)
    total_lines = 0
    for para in s.split('\n'):
        if not para.strip():
            total_lines += 1
            continue
        units = 0.0
        for ch in para:
            units += 1.01 if ord(ch) > 127 else 0.55
        chars_per_line = max(4.0, usable_pt / max(7.0, float(font_pt)))
        total_lines += max(1, int((units / chars_per_line) + 0.999))
    return max(1, total_lines)


def _shape_rotation_attribute(angle):
    try:
        rotation = round((float(angle or 0) % 360) * 60000) % 21600000
    except (TypeError, ValueError, OverflowError):
        rotation = 0
    return f' rot="{rotation}"' if rotation else ''


def _smart_line_xml(sid, name, x, y, width, line_xml, rotation):
    return f"""<p:cxnSp>
      <p:nvCxnSpPr><p:cNvPr id="{sid}" name="{_xml_esc(name)}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
      <p:spPr><a:xfrm{_shape_rotation_attribute(rotation)}><a:off x="{int(x)}" y="{int(y)}"/><a:ext cx="{int(width)}" cy="0"/></a:xfrm>
        <a:prstGeom prst="line"><a:avLst/></a:prstGeom>{line_xml}</p:spPr>
    </p:cxnSp>"""


def _smart_group_xml(sid, objects):
    namespace = ' '.join(f'xmlns:{prefix}="{uri}"' for prefix, uri in NS.items())
    children = ET.fromstring(f'<objects {namespace}>{objects}</objects>')
    bounds = []
    for child in children:
        transform = child.find('./p:spPr/a:xfrm', NS)
        if transform is None:
            transform = child.find('./p:xfrm', NS)
        if transform is None:
            continue
        offset, extent = transform.find('a:off', NS), transform.find('a:ext', NS)
        if offset is not None and extent is not None:
            x, y = int(offset.get('x', 0)), int(offset.get('y', 0))
            w, h = int(extent.get('cx', 0)), int(extent.get('cy', 0))
            angle = math.radians(int(transform.get('rot', 0)) / 60000)
            half_w = (abs(math.cos(angle)) * w + abs(math.sin(angle)) * h) / 2
            half_h = (abs(math.sin(angle)) * w + abs(math.cos(angle)) * h) / 2
            bounds.append((x + w / 2 - half_w, y + h / 2 - half_h,
                           x + w / 2 + half_w, y + h / 2 + half_h))
    x = math.floor(min((rect[0] for rect in bounds), default=0))
    y = math.floor(min((rect[1] for rect in bounds), default=0))
    width = max(1, math.ceil(max((rect[2] for rect in bounds), default=SLIDE_W_EMU)) - x)
    height = max(1, math.ceil(max((rect[3] for rect in bounds), default=SLIDE_H_EMU)) - y)
    return f"""<p:grpSp>
      <p:nvGrpSpPr><p:cNvPr id="{sid}" name="画布组合 {sid}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{width}" cy="{height}"/>
        <a:chOff x="{x}" y="{y}"/><a:chExt cx="{width}" cy="{height}"/></a:xfrm></p:grpSpPr>
      {objects}
    </p:grpSp>"""


def _smart_sp_box(sid, name, x, y, cx, cy, fill_xml='', ln_xml='<a:ln><a:noFill/></a:ln>',
                  prst='roundRect', adj=5500, paragraphs_xml='', anchor='t',
                  ins=(100000, 100000, 82000, 82000), effect_xml='', rotation=0):
    av_xml = f'<a:gd name="adj" fmla="val {adj}"/>' if prst == 'roundRect' else ''
    fill_tag = fill_xml or '<a:noFill/>'
    tx_xml = ''
    if paragraphs_xml:
        l_ins, r_ins, t_ins, b_ins = ins
        tx_xml = f'''<p:txBody>
          <a:bodyPr wrap="square" anchor="{anchor}" lIns="{l_ins}" rIns="{r_ins}" tIns="{t_ins}" bIns="{b_ins}"/>
          <a:lstStyle/>{paragraphs_xml}
        </p:txBody>'''
    tx_box_attr = ' txBox="1"' if (not fill_xml and paragraphs_xml) else ''
    return f'''<p:sp>
      <p:nvSpPr><p:cNvPr id="{sid}" name="{_xml_esc(name)}"/><p:cNvSpPr{tx_box_attr}/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm{_shape_rotation_attribute(rotation)}><a:off x="{int(x)}" y="{int(y)}"/><a:ext cx="{max(12700, int(cx))}" cy="{max(12700, int(cy))}"/></a:xfrm>
        <a:prstGeom prst="{prst}"><a:avLst>{av_xml}</a:avLst></a:prstGeom>
        {fill_tag}{ln_xml}{effect_xml}</p:spPr>
      {tx_xml}
    </p:sp>'''


def _skin_color_xml(ref, fallback_scheme='lt1', alpha_val=None):
    alpha_tag = f'<a:alpha val="{int(alpha_val)}"/>' if alpha_val is not None else ''
    s = str(ref or '').strip()
    if s.startswith('#') and re.fullmatch(r'#[0-9A-Fa-f]{6}', s):
        return f'<a:srgbClr val="{s[1:].upper()}">{alpha_tag}</a:srgbClr>'
    mapping = {
        'accent1': 'accent1', 'accent2': 'accent2', 'dk1': 'dk1', 'dk2': 'dk2',
        'dark': 'dk2', 'lt1': 'lt1', 'card': 'lt1', 'lt2': 'lt2', 'soft': 'lt2',
        'muted': 'accent4', 'border': 'dk1',
    }
    scheme = mapping.get(s, fallback_scheme)
    if s == 'border' and alpha_val is None:
        alpha_tag = '<a:alpha val="18000"/>'
    return f'<a:schemeClr val="{scheme}">{alpha_tag}</a:schemeClr>'


def _skin_fill_xml(skin, fallback_fill):
    if not isinstance(skin, dict) or not skin:
        return fallback_fill
    grad = skin.get('gradient')
    if isinstance(grad, dict) and grad.get('from') and grad.get('to'):
        # CSS linear-gradient angles (0=up, 90=right, 135=down-right) map to OOXML (0=right, 45=down-right, 90=down) via -90 deg
        ooxml_deg = (int(grad.get('angle', 135)) - 90) % 360
        ang = ooxml_deg * 60000
        c1 = _skin_color_xml(grad['from'], 'accent1')
        c2 = _skin_color_xml(grad['to'], 'accent2')
        return f'<a:gradFill><a:gsLst><a:gs pos="0">{c1}</a:gs><a:gs pos="100000">{c2}</a:gs></a:gsLst><a:lin ang="{ang}" scaled="1"/></a:gradFill>'
    bg = str(skin.get('bg') or '').strip()
    if not bg:
        return fallback_fill
    if bg in ('transparent', 'none'):
        return '<a:noFill/>'
    alpha_v = int(round(float(skin['bgAlpha']) * 100000)) if skin.get('bgAlpha') is not None else None
    return f'<a:solidFill>{_skin_color_xml(bg, "lt1", alpha_val=alpha_v)}</a:solidFill>'


def _skin_ln_xml(skin, fallback_ln):
    if not isinstance(skin, dict) or not skin:
        return fallback_ln
    bc = str(skin.get('borderColor') or '').strip()
    bw = skin.get('borderWidthPx')
    if bc == 'none' or bw == 0:
        return '<a:ln><a:noFill/></a:ln>'
    if not bc and bw is None:
        return fallback_ln
    w_emu = max(6350, int(round((float(bw if bw is not None else 1) * 9525))))
    dash_xml = '<a:prstDash val="dash"/>' if skin.get('borderStyle') == 'dashed' else ''
    return f'<a:ln w="{w_emu}"><a:solidFill>{_skin_color_xml(bc or "border", "dk1")}</a:solidFill>{dash_xml}</a:ln>'


def _skin_effect_xml(skin):
    if not isinstance(skin, dict):
        return ''
    sh = str(skin.get('shadow') or 'none')
    if sh in ('sm', 'soft'):
        return '<a:effectLst><a:outerShdw blurRad="38100" dist="19050" dir="5400000" algn="ctr"><a:srgbClr val="0F172A"><a:alpha val="10000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    if sh == 'md':
        return '<a:effectLst><a:outerShdw blurRad="76200" dist="38100" dir="5400000" algn="ctr"><a:srgbClr val="0F172A"><a:alpha val="15000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    if sh == 'lg':
        return '<a:effectLst><a:outerShdw blurRad="127000" dist="57150" dir="5400000" algn="ctr"><a:srgbClr val="0F172A"><a:alpha val="20000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    return ''


def _render_business_icon_png(icon_id, color_hex='FFFFFF', size=128):
    """Render a crisp 4x-supersampled transparent RGBA PNG for built-in business iconIds."""
    try:
        from PIL import Image, ImageDraw
    except Exception:
        return None
    h = clean_hex(color_hex, 'FFFFFF')
    rgb = (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)
    S = max(128, int(size) * 2)
    img = Image.new('RGBA', (S, S), (255, 255, 255, 0))
    d = ImageDraw.Draw(img)
    u = S / 24.0
    sw = max(2, int(round(2.15 * u)))

    def p(x, y):
        return (x * u, y * u)

    def line(x1, y1, x2, y2, w=None):
        d.line([p(x1, y1), p(x2, y2)], fill=rgb, width=w or sw)

    def poly(pts, close=False, fill=False):
        q = [p(x, y) for x, y in pts]
        if fill:
            d.polygon(q, fill=rgb)
        else:
            if close and len(q) >= 2:
                q = q + [q[0]]
            d.line(q, fill=rgb, width=sw, joint='curve')

    def circ(cx, cy, r, fill=False):
        box = [(cx - r) * u, (cy - r) * u, (cx + r) * u, (cy + r) * u]
        if fill:
            d.ellipse(box, fill=rgb)
        else:
            d.ellipse(box, outline=rgb, width=sw)

    def rrect(x1, y1, x2, y2, rad=2.0):
        d.rounded_rectangle([x1 * u, y1 * u, x2 * u, y2 * u], radius=rad * u, outline=rgb, width=sw)

    ic = str(icon_id or '').strip().lower()
    if ic in ('layers-arch', 'layers'):
        poly([(12, 3), (21, 7.5), (12, 12), (3, 7.5)], close=True)
        poly([(3, 12.2), (12, 16.7), (21, 12.2)])
        poly([(3, 16.8), (12, 21.3), (21, 16.8)])
    elif ic in ('zap-perf', 'zap'):
        poly([(13, 2.5), (4.5, 13.5), (11.5, 13.5), (10.5, 21.5), (19.5, 10.5), (12.5, 10.5)], close=True)
    elif ic in ('shield-sec', 'shield', 'shield-check'):
        poly([(12, 2.5), (19.5, 5.5), (19.5, 12.0), (16.5, 17.5), (12, 21.5), (7.5, 17.5), (4.5, 12.0), (4.5, 5.5)], close=True)
        poly([(8.8, 12.0), (11.1, 14.3), (15.5, 9.6)])
    elif ic in ('trend-up', 'trending-up'):
        poly([(3.5, 17.5), (9.5, 11.5), (13.5, 15.0), (20.5, 7.0)])
        poly([(15.0, 7.0), (20.5, 7.0), (20.5, 12.5)])
    elif ic in ('check-circle', 'check'):
        circ(12, 12, 9.0)
        poly([(8.2, 12.2), (10.9, 14.9), (16.0, 9.5)])
    elif ic in ('target-goal', 'target'):
        circ(12, 12, 9.0)
        circ(12, 12, 5.4)
        circ(12, 12, 2.0, fill=True)
    elif ic in ('users-team', 'users'):
        circ(9.2, 8.2, 3.3)
        d.arc([3.2 * u, 13.5 * u, 15.2 * u, 22.5 * u], start=180, end=360, fill=rgb, width=sw)
        circ(16.5, 9.2, 2.4)
        d.arc([13.2 * u, 14.5 * u, 21.2 * u, 21.5 * u], start=210, end=355, fill=rgb, width=sw)
    elif ic in ('award-cert', 'award'):
        circ(12, 9.0, 5.5)
        poly([(8.8, 13.8), (7.5, 21.2), (12, 18.8), (16.5, 21.2), (15.2, 13.8)])
    elif ic in ('building-gov', 'building'):
        rrect(4.5, 3.5, 19.5, 20.5, 1.5)
        for rx in (8.5, 12.0, 15.5):
            for ry in (7.5, 11.5):
                circ(rx, ry, 0.9, fill=True)
        rrect(10.0, 15.5, 14.0, 20.5, 0.5)
    elif ic in ('compass-dir', 'compass'):
        circ(12, 12, 9.0)
        poly([(15.8, 8.2), (13.4, 13.4), (8.2, 15.8), (10.6, 10.6)], close=True)
    elif ic in ('diamond-value', 'diamond'):
        poly([(6.5, 4.0), (17.5, 4.0), (21.0, 9.5), (12.0, 20.5), (3.0, 9.5)], close=True)
        line(3.2, 9.5, 20.8, 9.5)
    elif ic in ('flag-milestone', 'flag'):
        line(5.5, 3.5, 5.5, 21.0)
        poly([(5.5, 4.2), (18.8, 4.2), (16.2, 8.8), (18.8, 13.5), (5.5, 13.5)])
    elif ic in ('lightbulb-idea', 'lightbulb'):
        circ(12, 9.2, 5.5)
        line(9.5, 17.5, 14.5, 17.5)
        line(10.2, 20.2, 13.8, 20.2)
    elif ic in ('mic-audio', 'mic'):
        rrect(9.0, 3.0, 15.0, 13.0, 3.0)
        d.arc([6.0 * u, 8.0 * u, 18.0 * u, 17.0 * u], start=0, end=180, fill=rgb, width=sw)
        line(12, 17.0, 12, 20.8)
        line(8.8, 20.8, 15.2, 20.8)
    elif ic in ('monitor-ui', 'monitor'):
        rrect(3.0, 4.0, 21.0, 16.0, 1.8)
        line(12, 16.0, 12, 20.0)
        line(8.0, 20.0, 16.0, 20.0)
    elif ic in ('network-nodes', 'network'):
        circ(12, 5.5, 2.5)
        circ(6.0, 17.5, 2.5)
        circ(18.0, 17.5, 2.5)
        line(10.8, 7.8, 7.2, 15.2)
        line(13.2, 7.8, 16.8, 15.2)
        line(8.5, 17.5, 15.5, 17.5)
    elif ic in ('refresh-loop', 'refresh'):
        d.arc([4.0 * u, 4.0 * u, 20.0 * u, 20.0 * u], start=35, end=325, fill=rgb, width=sw)
        poly([(16.0, 4.5), (20.0, 4.5), (20.0, 8.5)])
    elif ic in ('rocket-launch', 'rocket'):
        poly([(12, 3.0), (16.5, 8.5), (15.5, 15.5), (8.5, 15.5), (7.5, 8.5)], close=True)
        circ(12, 9.8, 1.7)
        line(9.0, 18.0, 7.0, 20.5)
        line(15.0, 18.0, 17.0, 20.5)
    elif ic in ('star-highlight', 'star'):
        pts = []
        for k in range(10):
            ang = math.radians(-90 + k * 36)
            rad = 9.2 if k % 2 == 0 else 4.1
            pts.append((12 + rad * math.cos(ang), 12 + rad * math.sin(ang)))
        poly(pts, close=True)
    else:
        # Clean generic diamond/sparkle badge
        poly([(12, 3.5), (14.6, 9.4), (20.5, 12), (14.6, 14.6), (12, 20.5), (9.4, 14.6), (3.5, 12), (9.4, 9.4)], close=True)

    img = img.resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    return buf.getvalue()


def _skin_adj(skin, w_emu, h_emu, default_adj=5500):
    if not isinstance(skin, dict) or skin.get('radiusCqw') is None:
        return default_adj
    try:
        r_emu = float(skin['radiusCqw']) * (SLIDE_W_EMU / 100.0)
        min_side = max(12700.0, float(min(w_emu, h_emu)))
        return max(0, min(50000, int(round((r_emu / (min_side * 0.5)) * 100000.0))))
    except Exception:
        return default_adj


def _load_cjk_font(px_size, bold=False):
    from PIL import ImageFont
    px = max(8, int(round(px_size)))
    candidates = (
        [
            '/System/Library/Fonts/STHeiti Medium.ttc',
            '/System/Library/Fonts/Hiragino Sans GB.ttc',
            '/Library/Fonts/Arial Unicode.ttf',
        ]
        if bold
        else [
            '/System/Library/Fonts/Hiragino Sans GB.ttc',
            '/System/Library/Fonts/STHeiti Medium.ttc',
            '/Library/Fonts/Arial Unicode.ttf',
        ]
    )
    for fp in candidates:
        if os.path.isfile(fp):
            try:
                return ImageFont.truetype(fp, px)
            except Exception:
                pass
    return ImageFont.load_default()


def _svg_to_clean_png_bytes(svg_bytes, width=1600, height=1100):
    """Pure-Pillow HiDPI SVG rasterizer supporting shapes and Chinese <text> labels so PPTX/WPS renders crisp vector diagrams."""
    try:
        from PIL import Image, ImageDraw
    except Exception:
        return None
    try:
        root = ET.fromstring(svg_bytes)
    except Exception:
        return None
    vb = str(root.attrib.get('viewBox') or '').replace(',', ' ').split()
    if len(vb) == 4:
        vx, vy, vw, vh = [float(x) for x in vb]
    else:
        vx, vy = 0.0, 0.0
        vw = float(re.sub(r'[^0-9.]', '', str(root.attrib.get('width') or width)) or width)
        vh = float(re.sub(r'[^0-9.]', '', str(root.attrib.get('height') or height)) or height)
    vw = max(1.0, vw)
    vh = max(1.0, vh)
    scale = min(width / vw, height / vh)
    ow = max(64, int(round(vw * scale)))
    oh = max(64, int(round(vh * scale)))
    img = Image.new('RGBA', (ow, oh), (255, 255, 255, 0))
    draw = ImageDraw.Draw(img)

    def parse_rgb(c, opacity=1.0):
        s = str(c or '').strip()
        if not s or s.lower() == 'none':
            return None
        a = max(0, min(255, int(round(255 * float(opacity)))))
        if s.startswith('#') and len(s) == 7:
            return (int(s[1:3], 16), int(s[3:5], 16), int(s[5:7], 16), a)
        if s.startswith('#') and len(s) == 4:
            return (int(s[1]*2, 16), int(s[2]*2, 16), int(s[3]*2, 16), a)
        named = {'white': (255, 255, 255, a), 'black': (15, 23, 42, a)}
        return named.get(s.lower())

    font_cache = {}
    def get_font(sz, is_b):
        key = (max(8, int(round(sz))), bool(is_b))
        if key not in font_cache:
            font_cache[key] = _load_cjk_font(key[0], key[1])
        return font_cache[key]

    for el in root.iter():
        tag = el.tag.split('}')[-1].lower()
        op = float(el.attrib.get('opacity') or 1.0)
        f_op = float(el.attrib.get('fill-opacity') or 1.0) * op
        s_op = float(el.attrib.get('stroke-opacity') or 1.0) * op
        fill_c = parse_rgb(el.attrib.get('fill'), f_op)
        stroke_c = parse_rgb(el.attrib.get('stroke'), s_op)
        sw = max(1, int(round(float(el.attrib.get('stroke-width') or 1.5) * scale))) if stroke_c else 0
        try:
            if tag == 'rect':
                x = (float(el.attrib.get('x', 0)) - vx) * scale
                y = (float(el.attrib.get('y', 0)) - vy) * scale
                w = float(el.attrib.get('width', 0)) * scale
                h = float(el.attrib.get('height', 0)) * scale
                rad = float(el.attrib.get('rx', 0)) * scale
                draw.rounded_rectangle([x, y, x + w, y + h], radius=max(0, rad), fill=fill_c, outline=stroke_c, width=sw)
            elif tag == 'circle':
                cx = (float(el.attrib.get('cx', 0)) - vx) * scale
                cy = (float(el.attrib.get('cy', 0)) - vy) * scale
                r = float(el.attrib.get('r', 0)) * scale
                draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill_c, outline=stroke_c, width=sw)
            elif tag == 'ellipse':
                cx = (float(el.attrib.get('cx', 0)) - vx) * scale
                cy = (float(el.attrib.get('cy', 0)) - vy) * scale
                rx = float(el.attrib.get('rx', 0)) * scale
                ry = float(el.attrib.get('ry', 0)) * scale
                draw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=fill_c, outline=stroke_c, width=sw)
            elif tag == 'line' and stroke_c:
                x1 = (float(el.attrib.get('x1', 0)) - vx) * scale
                y1 = (float(el.attrib.get('y1', 0)) - vy) * scale
                x2 = (float(el.attrib.get('x2', 0)) - vx) * scale
                y2 = (float(el.attrib.get('y2', 0)) - vy) * scale
                draw.line([x1, y1, x2, y2], fill=stroke_c, width=sw)
            elif tag in ('polygon', 'polyline'):
                pts_raw = [float(p) for p in re.findall(r'-?\d+(?:\.\d+)?', el.attrib.get('points', ''))]
                pts = [((pts_raw[i] - vx) * scale, (pts_raw[i + 1] - vy) * scale) for i in range(0, len(pts_raw) - 1, 2)]
                if len(pts) >= 2:
                    if tag == 'polygon':
                        draw.polygon(pts, fill=fill_c, outline=stroke_c)
                    elif stroke_c:
                        draw.line(pts, fill=stroke_c, width=sw)
            elif tag == 'text':
                txt = ''.join(el.itertext()).strip()
                if not txt:
                    continue
                tx = (float(el.attrib.get('x', 0)) - vx) * scale
                ty = (float(el.attrib.get('y', 0)) - vy) * scale
                fs_raw = re.sub(r'[^0-9.]', '', str(el.attrib.get('font-size') or '12'))
                fs_px = max(9.0, float(fs_raw or 12) * scale)
                fw_s = str(el.attrib.get('font-weight') or '').lower()
                is_b = fw_s in ('bold', '600', '700', '800', '900')
                fnt = get_font(fs_px, is_b)
                t_clr = fill_c or (15, 23, 42, 255)
                ta = str(el.attrib.get('text-anchor') or 'start').lower()
                db_al = str(el.attrib.get('dominant-baseline') or '').lower()
                h_a = 'm' if ta == 'middle' else ('r' if ta == 'end' else 'l')
                v_a = 'm' if db_al in ('central', 'middle') else 's'
                try:
                    draw.text((tx, ty), txt, fill=t_clr, font=fnt, anchor=f'{h_a}{v_a}')
                except Exception:
                    bbox = draw.textbbox((0, 0), txt, font=fnt)
                    tw_px = bbox[2] - bbox[0]
                    th_px = bbox[3] - bbox[1]
                    dx = tx - (tw_px / 2.0 if h_a == 'm' else (tw_px if h_a == 'r' else 0))
                    dy = ty - (th_px / 2.0 if v_a == 'm' else th_px * 0.85)
                    draw.text((dx, dy), txt, fill=t_clr, font=fnt)
        except Exception:
            pass
    out = io.BytesIO()
    img.save(out, format='PNG')
    return out.getvalue()


def _smart_para(text, sz_pt=12, bold=False, clr='dk1', alpha=None, align='l', spc_aft=4000, ln_spc=122000, underline=False, italic=False):
    sz = max(750, int(round(float(sz_pt) * 100)))
    b_attr = ' b="1"' if bold else ''
    i_attr = ' i="1"' if italic else ''
    u_attr = ' u="sng"' if underline else ''
    alpha_xml = f'<a:alpha val="{int(alpha)}"/>' if alpha is not None else ''
    if str(clr).startswith('#'):
        clr_xml = f'<a:srgbClr val="{str(clr).lstrip("#").upper()[:6]}">{alpha_xml}</a:srgbClr>'
    else:
        clr_xml = f'<a:schemeClr val="{clr}">{alpha_xml}</a:schemeClr>'
    lines = str(text or '').split('\n')
    out = []
    for ln in lines:
        out.append(
            f'<a:p><a:pPr algn="{align}" spcAft="{spc_aft}"><a:lnSpc><a:spcPct val="{ln_spc}"/></a:lnSpc></a:pPr>'
            f'<a:r><a:rPr lang="zh-CN" sz="{sz}"{b_attr}{i_attr}{u_attr}><a:solidFill>{clr_xml}</a:solidFill>'
            f'<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:rPr>'
            f'<a:t>{_xml_esc(ln)}</a:t></a:r></a:p>'
        )
    return ''.join(out)


def _smart_table_xml(sid, x, y, cx, cy, headers, rows, col_widths=None, body_pt=None, header_scheme='accent1', highlight_cells=None, plain=False):
    cols = max(1, len(headers))
    if isinstance(col_widths, list) and len(col_widths) == cols:
        ws = [max(1.0, float(v)) for v in col_widths]
        wtot = sum(ws) or 1.0
        col_ws = [max(180000, int(int(cx) * (w / wtot))) for w in ws]
        diff = int(cx) - sum(col_ws)
        if col_ws:
            col_ws[-1] = max(180000, col_ws[-1] + diff)
    else:
        col_w = max(200000, int(cx) // cols)
        col_ws = [col_w] * cols
    grid_cols = ''.join(f'<a:gridCol w="{cw}"/>' for cw in col_ws)
    dense = len(rows) > 8
    very_dense = len(rows) > 18
    if body_pt:
        base_pt = float(body_pt)
        if very_dense:
            base_pt = max(7.5, min(base_pt, 8.2))
    else:
        base_pt = 7.8 if very_dense else (9.0 if dense else 9.8)
    hdr_sz = max(750, int(round(max(base_pt, 8.0) * 100)))
    body_sz = max(750, int(round(base_pt * 100)))
    max_hdr_lines = max((len(str(h or '').split('\n')) for h in headers), default=1)
    hdr_h = min(460000, max(200000 if very_dense else 240000, int(max_hdr_lines * (hdr_sz / 100.0) * 1.45 * 12700 + 80000)))
    if len(rows) > 0:
        hdr_h = min(hdr_h, max(180000 if very_dense else 220000, int(cy * 0.28)))
    rem_h = max(220000, int(cy) - hdr_h)
    row_h_floor = 95000 if very_dense else 180000
    row_h = max(row_h_floor, rem_h // max(1, len(rows)))
    if plain:
        hdr_h = row_h = max(12700, int(cy) // max(1, len(rows) + 1))
    hl_map = highlight_cells if isinstance(highlight_cells, dict) else {}
    has_hl = bool(hl_map)
    badge_col = next((int(k.split(':')[1]) for k, v in hl_map.items() if v == 'badge' and ':' in k), -1)

    def _cell_paras(txt_val, sz_v, is_b, clr_scheme, align='l'):
        lines = str(txt_val or '').split('\n')
        b_attr = ' b="1"' if is_b else ''
        return ''.join(
            f'<a:p><a:pPr algn="{align}"/><a:r><a:rPr lang="zh-CN" sz="{sz_v}"{b_attr}>'
            f'<a:solidFill><a:schemeClr val="{clr_scheme}"/></a:solidFill>'
            f'<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:rPr>'
            f'<a:t>{_xml_esc(ln)}</a:t></a:r></a:p>'
            for ln in lines
        )

    grid_line = '<a:solidFill><a:schemeClr val="dk1"><a:alpha val="18000"/></a:schemeClr></a:solidFill>'

    def _plain_cell(value):
        lines = ''.join(f'<a:ln{side} w="9525">{grid_line}</a:ln{side}>' for side in ('L', 'R', 'T', 'B'))
        return f'''<a:tc>
          <a:txBody><a:bodyPr wrap="square"/><a:lstStyle/>{_cell_paras(value, body_sz, False, 'dk1')}</a:txBody>
          <a:tcPr marL="34000" marR="34000" marT="16000" marB="16000" anchor="ctr">
            {lines}<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>
          </a:tcPr>
        </a:tc>'''

    hdr_cells = ''.join(f'''<a:tc>
      <a:txBody><a:bodyPr wrap="square"/><a:lstStyle/>{_cell_paras(h, hdr_sz, True, 'lt1', 'ctr' if (badge_col >= 0 and hi == badge_col) else 'l')}</a:txBody>
      <a:tcPr marL="34000" marR="34000" marT="18000" marB="18000" anchor="ctr">
        <a:lnL w="6350"><a:solidFill><a:schemeClr val="lt1"><a:alpha val="22000"/></a:schemeClr></a:solidFill></a:lnL>
        <a:lnR w="6350"><a:solidFill><a:schemeClr val="lt1"><a:alpha val="22000"/></a:schemeClr></a:solidFill></a:lnR>
        <a:lnT w="9525"><a:solidFill><a:schemeClr val="{header_scheme}"/></a:solidFill></a:lnT>
        <a:lnB w="9525"><a:solidFill><a:schemeClr val="{header_scheme}"/></a:solidFill></a:lnB>
        <a:solidFill><a:schemeClr val="{header_scheme}"/></a:solidFill>
      </a:tcPr>
    </a:tc>''' for hi, h in enumerate(headers))
    if plain:
        hdr_cells = ''.join(_plain_cell(value) for value in headers)
    body_trs = []
    for ri, row in enumerate(rows):
        base_fill = '<a:solidFill><a:schemeClr val="lt2"/></a:solidFill>' if ri % 2 == 1 else '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>'
        tcs = []
        for ci in range(cols):
            val = row[ci] if ci < len(row) else ''
            if plain:
                tcs.append(_plain_cell(val))
                continue
            hl = hl_map.get(f'{ri}:{ci}', '')
            if hl == 'accent':
                # Restrained, low-glare consulting highlight: 7.5% theme tint + crisp left accent stripe + dark bold text
                cell_fill = '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="7500"/><a:lumOff val="92500"/></a:schemeClr></a:solidFill>'
                cell_ln = (
                    '<a:lnL w="28575"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="72000"/></a:schemeClr></a:solidFill></a:lnL>'
                    '<a:lnR w="9525"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="22000"/></a:schemeClr></a:solidFill></a:lnR>'
                    '<a:lnT w="9525"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="22000"/></a:schemeClr></a:solidFill></a:lnT>'
                    '<a:lnB w="9525"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="22000"/></a:schemeClr></a:solidFill></a:lnB>'
                )
                cell_paras = _cell_paras(val, body_sz, True, 'dk1', 'l')
            elif hl == 'badge':
                is_grade = str(val or '').strip() in ('A', 'B', 'C', 'D')
                cell_fill = '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="11000"/><a:lumOff val="89000"/></a:schemeClr></a:solidFill>' if is_grade else '<a:solidFill><a:schemeClr val="lt2"/></a:solidFill>'
                cell_ln = (
                    '<a:lnL w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="10000"/></a:schemeClr></a:solidFill></a:lnL>'
                    '<a:lnR w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="10000"/></a:schemeClr></a:solidFill></a:lnR>'
                    '<a:lnT w="6350"><a:noFill/></a:lnT>'
                    '<a:lnB w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="15000"/></a:schemeClr></a:solidFill></a:lnB>'
                )
                cell_paras = _cell_paras(val, max(body_sz, 950), True, 'accent1' if is_grade else 'accent4', 'ctr')
            else:
                cell_fill = base_fill
                cell_ln = (
                    '<a:lnL w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="10000"/></a:schemeClr></a:solidFill></a:lnL>'
                    '<a:lnR w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="10000"/></a:schemeClr></a:solidFill></a:lnR>'
                    '<a:lnT w="6350"><a:noFill/></a:lnT>'
                    '<a:lnB w="6350"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="15000"/></a:schemeClr></a:solidFill></a:lnB>'
                )
                txt_clr = 'dk1' if ci == 0 else ('accent4' if has_hl else 'dk1')
                cell_paras = _cell_paras(val, body_sz, ci == 0, txt_clr, 'l')
            tcs.append(f'''<a:tc>
              <a:txBody><a:bodyPr wrap="square"/><a:lstStyle/>{cell_paras}</a:txBody>
              <a:tcPr marL="34000" marR="34000" marT="16000" marB="16000" anchor="ctr">
                {cell_ln}
                {cell_fill}
              </a:tcPr>
            </a:tc>''')
        body_trs.append(f'<a:tr h="{row_h}">{"".join(tcs)}</a:tr>')
    locks = '' if plain else '<a:graphicFrameLocks noGrp="1"/>'
    table_flags = '0' if plain else '1'
    return f'''<p:graphicFrame>
      <p:nvGraphicFramePr><p:cNvPr id="{sid}" name="SmartTable"/><p:cNvGraphicFramePr>{locks}</p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
      <p:xfrm><a:off x="{int(x)}" y="{int(y)}"/><a:ext cx="{int(cx)}" cy="{int(cy)}"/></p:xfrm>
      <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
        <a:tbl><a:tblPr firstRow="{table_flags}" bandRow="{table_flags}"/><a:tblGrid>{grid_cols}</a:tblGrid>
          <a:tr h="{hdr_h}">{hdr_cells}</a:tr>{"".join(body_trs)}
        </a:tbl>
      </a:graphicData></a:graphic>
    </p:graphicFrame>'''


def _build_smart_layout_slide(spec, colors, parts, alloc_seq, ensure_default_ext):
    """Build an elastic, auto-stretching native OOXML slide from a Smart Adaptive Layout spec + ContentModel."""
    smart = spec.get('smartSpec') or {}
    preset = str(smart.get('preset') or 'three-cols')
    cm = spec.get('contentModel') or {}
    defaults = smart.get('defaultContent') or {}
    st = cm.get('style') if isinstance(cm.get('style'), dict) else {}
    hide_headline = bool(st.get('hideHeadline'))
    density = str(st.get('density') or 'normal')
    font_scale = 0.92 if density == 'compact' else (1.06 if density == 'spacious' else 1.0)
    split_pct = st.get('splitPct')
    try:
        split_ratio = max(0.26, min(0.62, float(split_pct) / 100.0)) if split_pct is not None else None
    except (TypeError, ValueError):
        split_ratio = None
    card_variant = str(st.get('cardVariant') or 'top-bar')

    title = str(spec.get('title') or cm.get('title') or '企划内容页').strip()
    chapter = str(spec.get('chapter') or '01').strip()
    footer = str(spec.get('footer') or '').strip()
    headline = '' if hide_headline else str(cm.get('headline') or defaults.get('headline') or '').strip()
    hero_val = str(cm.get('heroVal') or defaults.get('heroVal') or '').strip()
    hero_sub = str(cm.get('heroSub') or defaults.get('heroSub') or '').strip()

    raw_items = cm.get('items') if isinstance(cm.get('items'), list) and cm.get('items') else (defaults.get('items') or [])
    items = []
    for it in raw_items:
        if isinstance(it, dict):
            t = str(it.get('title') or '').strip()
            m = str(it.get('metric') or '').strip()
            d = str(it.get('desc') or '').strip()
            tone = str(it.get('tone') or 'auto').strip()
            if t or m or d:
                items.append({**it, 'title': t or '核心要点', 'metric': m, 'desc': d, 'tone': tone})
    if not items:
        items = [{'title': '要点 01', 'metric': '', 'desc': str(spec.get('subtitle') or '请补充具体业务要点。'), 'tone': 'auto'}]

    def resolve_item_acc(it, idx, default_alt=True):
        tone = it.get('tone') or 'auto'
        if tone in ('accent1', 'accent2'):
            return tone
        if tone == 'dark':
            return 'dk2'
        if tone == 'muted':
            return 'accent4'
        return 'accent1' if (idx % 2 == 0 or not default_alt) else 'accent2'

    tbl = spec.get('table') or {}
    t_headers = list(tbl.get('headers') or defaults.get('tableHeaders') or [])
    t_rows = list(tbl.get('rows') or defaults.get('tableRows') or [])
    has_chrome_header = bool((spec.get('chrome') or {}).get('header'))
    is_full_bleed = bool(spec.get('fullBleed'))

    shapes = []
    extra_rels = []
    sid = [20]

    def next_id():
        sid[0] += 1
        return sid[0]

    if is_full_bleed:
        safe_x = 0
        safe_w = SLIDE_W_EMU
        body_y = 0
        body_bottom = SLIDE_H_EMU
        body_h = SLIDE_H_EMU
        footer = ''
    else:
        # Safe margins (aligned with 3-Zone Architecture: 16.5% ~ 93.5% when chrome header is active)
        safe_x = 200000 if isinstance(smart.get('root'), dict) else 502920
        safe_w = SLIDE_W_EMU - safe_x * 2
        if not has_chrome_header:
            # Clean built-in top title bar
            shapes.append(_smart_sp_box(
                next_id(), 'ChapterPill', safe_x, 280000, 560000, 320000,
                fill_xml='<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>',
                prst='roundRect', adj=22000, anchor='ctr', ins=(40000, 40000, 20000, 20000),
                paragraphs_xml=_smart_para(chapter[:4], sz_pt=10.5, bold=True, clr='lt1', align='ctr', spc_aft=0),
            ))
            shapes.append(_smart_sp_box(
                next_id(), 'SlideTitle', safe_x + 640000, 240000, safe_w - 640000, 420000,
                anchor='ctr', ins=(0, 0, 0, 0),
                paragraphs_xml=_smart_para(title, sz_pt=21, bold=True, clr='dk1', spc_aft=0),
            ))
            shapes.append(_smart_sp_box(
                next_id(), 'HeaderDivider', safe_x, 760000, safe_w, 12700,
                fill_xml='<a:solidFill><a:schemeClr val="dk1"><a:alpha val="14000"/></a:schemeClr></a:solidFill>',
                prst='rect',
            ))
            body_y = 920000
        else:
            body_y = 1040000

        body_bottom = 6460000 if footer else 6560000
        body_h = max(3200000, body_bottom - body_y)

    card_fill = '<a:solidFill><a:schemeClr val="lt2"/></a:solidFill>' if card_variant == 'soft' else '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>'
    soft_fill = '<a:solidFill><a:schemeClr val="lt2"/></a:solidFill>'
    dark_fill = '<a:solidFill><a:schemeClr val="dk2"/></a:solidFill>'
    card_ln = '<a:ln w="9525"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="14000"/></a:schemeClr></a:solidFill></a:ln>'
    accent_ln = '<a:ln w="12700"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="26000"/></a:schemeClr></a:solidFill></a:ln>'

    def box_txt_clr(sk, default_clr='dk1'):
        tc = str(sk.get('textColor') or '').strip()
        if not tc or tc == 'auto':
            return default_clr
        if tc.startswith('#') and re.fullmatch(r'#[0-9A-Fa-f]{6}', tc):
            return tc
        return {
            'dk1': 'dk1', 'dk2': 'dk2', 'dark': 'dk2',
            'lt1': 'lt1', 'card': 'lt1', 'lt2': 'lt2', 'soft': 'lt2',
            'accent1': 'accent1', 'accent2': 'accent2', 'muted': 'accent4',
        }.get(tc, default_clr)

    def box_runs_paras(runs_list, def_pt=12.0, def_bold=False, def_clr='dk1', align='l', ln_spc=135000, def_underline=False):
        # Split multi-line runs cleanly into OOXML <a:p> paragraphs with per-run <a:r>
        para_buckets = [[]]
        for rr in runs_list or []:
            txt_r = str(rr.get('text') or '')
            if not txt_r:
                continue
            parts_ln = txt_r.split('\n')
            for pi, seg in enumerate(parts_ln):
                if pi > 0:
                    para_buckets.append([])
                if seg:
                    para_buckets[-1].append({**rr, 'text': seg})
        out_ps = []
        for bucket in para_buckets:
            if not bucket:
                out_ps.append(f'<a:p><a:pPr algn="{align}"/><a:endParaRPr lang="zh-CN" sz="{int(max(9.0, def_pt) * 100)}"/></a:p>')
                continue
            r_xmls = []
            for rr in bucket:
                r_pt = max(9.0, min(180.0, float(rr.get('pt') or def_pt)))
                r_b = ' b="1"' if (rr['bold'] if 'bold' in rr else def_bold) else ''
                r_i = ' i="1"' if rr.get('italic') else ''
                r_u = ' u="sng"' if (rr['underline'] if 'underline' in rr else def_underline) else ''
                c_ref = rr.get('color') or def_clr
                resolved_c = box_txt_clr({'textColor': c_ref}, 'dk1')
                if isinstance(resolved_c, str) and resolved_c.startswith('#') and len(resolved_c) == 7:
                    clr_xml = f'<a:srgbClr val="{resolved_c[1:].upper()}"/>'
                else:
                    clr_xml = f'<a:schemeClr val="{resolved_c}"/>'
                r_xmls.append(
                    f'<a:r><a:rPr lang="zh-CN" sz="{int(round(r_pt * 100))}"{r_b}{r_i}{r_u}>'
                    f'<a:solidFill>{clr_xml}</a:solidFill>'
                    f'<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:rPr>'
                    f'<a:t>{_xml_esc(rr["text"])}</a:t></a:r>'
                )
            out_ps.append(f'<a:p><a:pPr algn="{align}" spcAft="2500"><a:lnSpc><a:spcPct val="{int(ln_spc)}"/></a:lnSpc></a:pPr>{"".join(r_xmls)}</a:p>')
        return ''.join(out_ps)

    object_shapes = {}

    def track(key, start):
        if key:
            object_shapes[key] = tuple(range(start, len(shapes)))

    block_styles = cm.get('blockSkins') if isinstance(cm.get('blockSkins'), dict) else {}

    def matching_runs(runs, text, **style):
        if isinstance(runs, list) and all(isinstance(run, dict) for run in runs):
            if ''.join(str(run.get('text') or '') for run in runs) == text and runs:
                return box_runs_paras(runs, **style)
        return _smart_para(text, sz_pt=style['def_pt'], bold=style.get('def_bold', False),
                           clr=style.get('def_clr', 'dk1'), align=style.get('align', 'l'),
                           ln_spc=style.get('ln_spc', 135000), spc_aft=0)

    def add_headline_banner(y_top, max_h=980000):
        if not headline or (cm.get('hiddenBlocks') or {}).get('b_hl'):
            return y_top
        start = len(shapes)
        style = block_styles.get('b_hl') or {}
        x = safe_x + int(SLIDE_W_EMU * float(style.get('offsetXPct') or 0) / 100)
        y = y_top + int(SLIDE_H_EMU * float(style.get('offsetYPct') or 0) / 100)
        w = int(SLIDE_W_EMU * float(style['widthPct']) / 100) if style.get('widthPct') else safe_w
        hl_pt = 12.5 if len(headline) <= 95 else (11.0 if len(headline) <= 170 else 9.8)
        est_lines = _smart_estimate_lines(headline, safe_w - 360000, hl_pt)
        h_box = min(max_h, max(470000, int(est_lines * hl_pt * 1.48 * 12700 + 210000)))
        if style.get('heightPct'):
            h_box = int(SLIDE_H_EMU * float(style['heightPct']) / 100)
        shapes.append(_smart_sp_box(
            next_id(), 'HeadlineBanner', x, y, w, h_box,
            fill_xml=soft_fill, ln_xml=accent_ln, prst='roundRect', adj=5500,
        ))
        shapes.append(_smart_sp_box(
            next_id(), 'HeadlineBar', x, y + 60000, 68000, h_box - 120000,
            fill_xml='<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>', prst='roundRect', adj=40000,
        ))
        shapes.append(_smart_sp_box(
            next_id(), 'HeadlineText', x + 150000, y + 30000, w - 240000, h_box - 60000,
            anchor='ctr', ins=(40000, 40000, 20000, 20000),
            paragraphs_xml=matching_runs(cm.get('headlineRuns'), headline, def_pt=hl_pt, def_bold=True, def_clr='dk1'),
        ))
        track('b_hl', start)
        return y_top + h_box + 150000

    def add_bottom_conclusion(text, y_bot, h_bar=520000):
        if not text:
            return y_bot
        pt = 11.0 if len(text) <= 90 else 9.8
        shapes.append(_smart_sp_box(
            next_id(), 'ConclusionBar', safe_x, y_bot - h_bar, safe_w, h_bar,
            fill_xml=dark_fill, prst='roundRect', adj=7000, anchor='ctr', ins=(180000, 180000, 60000, 60000),
            paragraphs_xml=_smart_para(f'核心结论  |  {text}', sz_pt=pt, bold=True, clr='lt1', spc_aft=0),
        ))
        return y_bot - h_bar - 140000

    def embed_picture(x, y, cx, cy, img_info, object_fit='contain', radius_adj=0, ln_xml='', crop=None, rotation=0):
        crop_values = {}
        if isinstance(crop, dict):
            for edge, attr in (('left', 'l'), ('right', 'r'), ('top', 't'), ('bottom', 'b')):
                try:
                    value = float(crop.get(edge) or 0)
                    if 0 < value < 0.96:
                        crop_values[attr] = round(100000 * value)
                except (TypeError, ValueError, OverflowError):
                    pass
        if crop_values.get('l', 0) + crop_values.get('r', 0) >= 100000 or crop_values.get('t', 0) + crop_values.get('b', 0) >= 100000:
            crop_values = {}
        seq = alloc_seq()
        ext = 'jpg' if str(img_info.get('ext') or 'png').lower() in ('jpg', 'jpeg') else 'png'
        media_part = f'ppt/media/smart_img_{seq}.{ext}'
        raw_bytes = img_info['bytes']
        if str(img_info.get('ext') or '').lower() == 'webp':
            from PIL import Image
            converted = io.BytesIO()
            with Image.open(io.BytesIO(raw_bytes)) as original:
                original.convert('RGBA').save(converted, format='PNG')
            raw_bytes = converted.getvalue()
        parts[media_part] = raw_bytes
        ensure_default_ext(media_part, {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg'})
        rid = f'rIdSmartImg{seq}'
        extra_rels.append(f'<Relationship Id="{rid}" Type="{REL_TYPE_IMAGE}" Target="../media/smart_img_{seq}.{ext}"/>')
        px, py, pw, ph = int(x), int(y), max(12700, int(cx)), max(12700, int(cy))
        src_rect_xml = ''
        try:
            from PIL import Image
            with Image.open(io.BytesIO(raw_bytes)) as im_probe:
                iw_px, ih_px = im_probe.size
            if not crop_values and iw_px > 0 and ih_px > 0 and pw > 0 and ph > 0:
                img_ar = iw_px / float(ih_px)
                box_ar = pw / float(ph)
                if object_fit == 'cover':
                    if img_ar > box_ar * 1.01:
                        crop_lr = int(round(((1.0 - box_ar / img_ar) * 0.5) * 100000))
                        src_rect_xml = f'<a:srcRect l="{crop_lr}" r="{crop_lr}"/>'
                    elif box_ar > img_ar * 1.01:
                        crop_tb = int(round(((1.0 - img_ar / box_ar) * 0.5) * 100000))
                        src_rect_xml = f'<a:srcRect t="{crop_tb}" b="{crop_tb}"/>'
                else:
                    # Preserve natural aspect ratio (object-fit: contain) centered in box
                    if img_ar > box_ar * 1.01:
                        new_h = max(12700, int(round(pw / img_ar)))
                        py = py + (ph - new_h) // 2
                        ph = new_h
                    elif box_ar > img_ar * 1.01:
                        new_w = max(12700, int(round(ph * img_ar)))
                        px = px + (pw - new_w) // 2
                        pw = new_w
        except Exception:
            pass
        if crop_values:
            attrs = ' '.join(f'{attr}="{val}"' for attr, val in crop_values.items())
            src_rect_xml = f'<a:srcRect {attrs}/>'
        rotation_xml = _shape_rotation_attribute(rotation)
        geom_xml = f'<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val {int(radius_adj)}"/></a:avLst></a:prstGeom>' if radius_adj else '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        shapes.append(f'''<p:pic>
          <p:nvPicPr><p:cNvPr id="{next_id()}" name="SmartPhoto"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
          <p:blipFill><a:blip r:embed="{rid}"/>{src_rect_xml}<a:stretch><a:fillRect/></a:stretch></p:blipFill>
          <p:spPr><a:xfrm{rotation_xml}><a:off x="{px}" y="{py}"/><a:ext cx="{pw}" cy="{ph}"/></a:xfrm>
            {geom_xml}{ln_xml}
          </p:spPr>
        </p:pic>''')

    hidden_blocks = cm.get('hiddenBlocks') if isinstance(cm.get('hiddenBlocks'), dict) else {}

    def _skin_offset_emu(sk_obj):
        if not isinstance(sk_obj, dict):
            return 0, 0
        try:
            ox = max(-95.0, min(95.0, float(sk_obj.get('offsetXPct') or 0)))
        except (TypeError, ValueError):
            ox = 0.0
        try:
            oy = max(-95.0, min(95.0, float(sk_obj.get('offsetYPct') or 0)))
        except (TypeError, ValueError):
            oy = 0.0
        return int(round(SLIDE_W_EMU * ox / 100.0)), int(round(SLIDE_H_EMU * oy / 100.0))

    if preset == 'native-cover':
        def cover_box(name, x, y, width, height, fill, text='', pt=13, geometry='roundRect'):
            shapes.append(_smart_sp_box(
                next_id(), name, SLIDE_W_EMU * x / 100, SLIDE_H_EMU * y / 100,
                SLIDE_W_EMU * width / 100, SLIDE_H_EMU * height / 100, fill_xml=fill,
                prst=geometry, anchor='ctr', ins=(0, 0, 0, 0),
                paragraphs_xml=_smart_para(text, sz_pt=pt, bold=True, clr='lt1', align='ctr', spc_aft=0) if text else '',
            ))
        cover_box('Cover background', 0, 0, 100, 100, dark_fill, geometry='rect')
        cover_box('Cover panel', 70, 0, 30, 100, '<a:solidFill><a:schemeClr val="lt1"><a:alpha val="6000"/></a:schemeClr></a:solidFill>', geometry='rect')
        cover_box('Cover emblem', 76.5, 16, 18, 32, '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>', 'PLAN\nV4.0', 24)
        cover_box('Cover accent', 85.5, 68, 11, 19.55, '<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>')
        cover_box('Cover deck label', 6, 31, 18, 5, '<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>', 'SYSTEM PLANNING DECK', 10)
    elif preset == 'native-basic':
        for idx, bullet in enumerate(spec.get('bullets') or []):
            shapes.append(_smart_sp_box(next_id(), f'Paragraph {idx + 1}', safe_x, body_y + idx * 540000, safe_w, 500000,
                            paragraphs_xml=_smart_para(str(bullet), sz_pt=14), anchor='ctr'))
        if t_headers:
            shapes.append(_smart_table_xml(next_id(), safe_x, body_y, safe_w, body_h, t_headers, t_rows))
    elif isinstance(smart.get('root'), dict):
        # Recursive Auto-Layout Box Tree OOXML Composer (smart-box-v4)
        elastic_assets = spec.get('elasticAssets') if isinstance(spec.get('elasticAssets'), dict) else {}
        block_skins_ov = cm.get('blockSkins') if isinstance(cm.get('blockSkins'), dict) else {}
        blocks_ov = cm.get('blocks') if isinstance(cm.get('blocks'), dict) else {}
        imgs_map = spec.get('images') if isinstance(spec.get('images'), dict) else {}
        cqw_emu = SLIDE_W_EMU / 100.0

        def _prune_hidden(n, is_root=False):
            if not is_root and hidden_blocks.get(n.get('id')):
                return None
            override = blocks_ov.get(n.get('id')) or {}
            children = override.get('children', n.get('children')) if n.get('type') in ('frame', 'repeat') else n.get('children')
            if children is None:
                return n
            kept = []
            for ch_item in children:
                pruned = _prune_hidden(ch_item, False)
                if pruned is not None:
                    kept.append(pruned)
            out_n = dict(n)
            out_n['children'] = kept
            return out_n

        def cqw(val, default=0.8):
            try:
                return int(round(float(val if val is not None else default) * cqw_emu))
            except (TypeError, ValueError):
                return int(round(default * cqw_emu))

        def box_skin(node):
            base = dict(node.get('skin') or {}) if isinstance(node.get('skin'), dict) else {}
            ov = block_skins_ov.get(node.get('id') or '')
            if isinstance(ov, dict):
                base.update(ov)
            return base

        def box_ov(node):
            v = blocks_ov.get(node.get('id') or '')
            if not isinstance(v, dict):
                return {}
            if 'children' in v:
                # Consume the same effective/pruned tree as the canvas, including explicit empty arrays.
                return {**v, 'children': node.get('children') or []}
            return v

        def box_fill_ln_eff(sk, def_bg='lt1', def_bdr='border', def_bw=1, def_dash='solid', def_sh='none'):
            bg_ref = sk.get('bg', def_bg)
            grad = sk.get('gradient') if isinstance(sk.get('gradient'), dict) else None
            if grad:
                fill_x = _skin_fill_xml(sk, '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>')
            elif bg_ref in ('transparent', 'none', ''):
                fill_x = ''
            else:
                fill_x = f'<a:solidFill>{_skin_color_xml(bg_ref, "lt1")}</a:solidFill>'
            bdr_ref = sk.get('borderColor', def_bdr)
            bw = sk.get('borderWidthPx', def_bw)
            if bdr_ref in ('none', '') or not bw:
                ln_x = ''
            else:
                dash_str = sk.get('borderStyle') or def_dash
                dash_xml = '<a:prstDash val="sysDash"/>' if dash_str == 'dashed' else ''
                w_emu = max(9525, int(round(float(bw) * 12700)))
                if bdr_ref == 'border':
                    ln_x = f'<a:ln w="{w_emu}"><a:solidFill><a:schemeClr val="dk1"><a:alpha val="16000"/></a:schemeClr></a:solidFill>{dash_xml}</a:ln>'
                else:
                    ln_x = f'<a:ln w="{w_emu}"><a:solidFill>{_skin_color_xml(bdr_ref, "accent1")}</a:solidFill>{dash_xml}</a:ln>'
            eff_x = _skin_effect_xml({'shadow': sk.get('shadow', def_sh)})
            return fill_x, ln_x, eff_x

        def box_adj(sk, bw, bh, def_cqw=0.65):
            r_emu = cqw(sk.get('radiusCqw'), def_cqw)
            ms = max(12700, min(bw, bh))
            return max(0, min(50000, int(round((r_emu / (float(ms) * 0.5)) * 100000.0))))

        def box_ln_spc(sk, default_lh=1.45):
            lh = sk.get('lineHeight') or default_lh
            try:
                return max(105000, min(195000, int(round(float(lh) * 84000))))
            except (TypeError, ValueError):
                return 122000

        def box_skin_for(target_key, base_sk=None):
            merged = dict(base_sk or {})
            ov = block_skins_ov.get(target_key)
            if isinstance(ov, dict):
                merged.update(ov)
            return merged

        def resolve_hex_color(clr_ref, fallback='FFFFFF'):
            c = str(clr_ref or '').strip()
            if c.startswith('#') and re.fullmatch(r'#[0-9A-Fa-f]{6}', c):
                return c[1:].upper()
            mapped = box_txt_clr({'textColor': c}, c or 'dk1')
            if mapped.startswith('#'):
                return mapped[1:].upper()
            return clean_hex(colors.get(mapped) or fallback, fallback)

        def embed_box_asset(ax, ay, aw, ah, asset_name, tint_role='accent1', fallback_svg='', object_fit='contain', radius_adj=0, ln_xml=''):
            raw_b = elastic_assets.get(asset_name) if asset_name else None
            is_svg = (asset_name.lower().endswith('.svg') if asset_name else False) or (not raw_b and bool(fallback_svg))
            if not raw_b and fallback_svg:
                raw_b = fallback_svg.encode('utf-8')
            if not raw_b:
                return False
            if is_svg:
                tinted = tint_svg_bytes(raw_b, colors.get('accent1', '2563EB'), accent2_hex=colors.get('accent2', '0EA5E9'), dark_hex=colors.get('dk1', '0F172A'))
                png_b = _svg_to_clean_png_bytes(tinted or raw_b, width=1600, height=1100)
                if not png_b:
                    return False
                embed_picture(ax, ay, aw, ah, {'bytes': png_b, 'ext': 'png'}, object_fit=object_fit, radius_adj=radius_adj, ln_xml=ln_xml)
                return True
            ext = 'jpg' if asset_name.lower().endswith(('.jpg', '.jpeg')) else 'png'
            out_b = raw_b
            if ext == 'png' and tint_role in ('accent1', 'accent2', 'dk1', 'lt1'):
                try:
                    out_b = recolor_icon_png_bytes(raw_b, colors.get(tint_role, colors.get('accent1', '2563EB')))
                except Exception:
                    out_b = raw_b
            embed_picture(ax, ay, aw, ah, {'bytes': out_b, 'ext': ext}, object_fit=object_fit, radius_adj=radius_adj, ln_xml=ln_xml)
            return True


        def estimate_node_h(node, bw):
            nt = node.get('type')
            sk = box_skin(node)
            ov = box_ov(node)
            if node.get('heightCqw'):
                return max(40000, cqw(node['heightCqw']))
            if nt == 'text':
                runs = ov.get('runs') if ov.get('runs') is not None else (None if ov.get('text') is not None else node.get('runs'))
                orig_runs = node.get('runs') or []
                prim_run = next((r for r in orig_runs if not r.get('bold') and (r.get('pt') or r.get('color'))), orig_runs[0] if orig_runs else {})
                base_pt = float(sk.get('bodyPt') or node.get('pt') or prim_run.get('pt') or (orig_runs[0].get('pt') if orig_runs else None) or 12.0)
                lh = float(sk.get('lineHeight') or node.get('lineHeight') or 1.38)
                pad_v = cqw(node['pad'][0] + node['pad'][2]) if isinstance(node.get('pad'), list) and len(node['pad']) == 4 else cqw(node.get('paddingCqw', 0)) * 2
                pad_h = cqw(node['pad'][1] + node['pad'][3]) if isinstance(node.get('pad'), list) and len(node['pad']) == 4 else cqw(node.get('paddingCqw', 0)) * 2
                usable_pt = max(30.0, ((bw - pad_h) / 12700.0) - 2.0)
                if runs:
                    # Exact per-run width & per-line max-pt height (prevents giant single-letter run inflating whole string!)
                    line_pts = []
                    cur_w = 0.0
                    cur_max_pt = 0.0
                    for rr in runs:
                        r_pt = max(8.0, float(rr.get('pt') or base_pt))
                        r_txt = str(rr.get('text') or '')
                        for pi, seg in enumerate(r_txt.split('\n')):
                            if pi > 0:
                                line_pts.append(cur_max_pt or base_pt)
                                cur_w = 0.0
                                cur_max_pt = 0.0
                            for ch_c in seg:
                                cw_pt = (1.01 if ord(ch_c) > 127 else 0.55) * r_pt
                                if cur_w > 0 and cur_w + cw_pt > usable_pt:
                                    line_pts.append(cur_max_pt or r_pt)
                                    cur_w = cw_pt
                                    cur_max_pt = r_pt
                                else:
                                    cur_w += cw_pt
                                    cur_max_pt = max(cur_max_pt, r_pt)
                    line_pts.append(cur_max_pt or base_pt)
                    tot_h_pt = sum(lp * lh for lp in line_pts)
                    return max(140000, int(tot_h_pt * 12700 + pad_v + 24000))
                txt = str(ov.get('text') if ov.get('text') is not None else (node.get('text') or ''))
                lines = _smart_estimate_lines(txt, max(120000, bw - pad_h), base_pt)
                return max(140000, int(lines * base_pt * lh * 12700 + pad_v + 24000))
            if nt == 'table':
                rws_t = ov.get('rows') if isinstance(ov.get('rows'), list) else (node.get('rows') or [])
                n_rows = max(1, len(rws_t))
                b_pt = float(sk.get('bodyPt') or (8.6 if n_rows > 8 else 9.6))
                hdrs_t = ov.get('headers') if isinstance(ov.get('headers'), list) else (node.get('headers') or [])
                max_hl = max((len(str(h or '').split('\n')) for h in hdrs_t), default=1)
                hdr_h = max(210000, int(max_hl * b_pt * 1.45 * 12700 + 60000))
                row_h = max(180000, int(b_pt * 1.75 * 12700 + 50000))
                return max(360000, hdr_h + n_rows * row_h)
            if nt == 'shape':
                kind = node.get('shapeKind') or 'pill'
                if kind == 'hline':
                    return max(18000, cqw(node.get('heightCqw'), 0.14))
                if kind == 'dot':
                    return cqw(node.get('heightCqw') or node.get('widthCqw'), 0.72)
                pt = float(sk.get('bodyPt') or node.get('pt') or 12.0)
                return max(260000, int(pt * 1.45 * 12700 + 140000))
            if nt == 'frame':
                ch = ov.get('children', node.get('children')) or []
                gp = cqw(node.get('gapCqw'), 0)
                pad_v = cqw(node['pad'][0] + node['pad'][2]) if isinstance(node.get('pad'), list) and len(node['pad']) == 4 else cqw(node.get('paddingCqw', sk.get('paddingCqw', 0))) * 2
                pad_h = cqw(node['pad'][1] + node['pad'][3]) if isinstance(node.get('pad'), list) and len(node['pad']) == 4 else cqw(node.get('paddingCqw', sk.get('paddingCqw', 0))) * 2
                in_w = max(200000, bw - pad_h)
                if node.get('direction') == 'h':
                    fixed_sum = 0
                    flex_w_sum = 0.0
                    for c in ch:
                        if c.get('widthCqw'):
                            fixed_sum += cqw(c['widthCqw'])
                        elif c.get('widthPct'):
                            fixed_sum += int(in_w * max(0.05, min(1.0, float(c['widthPct']) / 100.0)))
                        elif c.get('shapeKind') == 'dot':
                            fixed_sum += cqw(c.get('widthCqw'), 0.72)
                        elif c.get('shapeKind') == 'vline':
                            fixed_sum += cqw(c.get('widthCqw'), 0.16)
                        else:
                            flex_w_sum += float(c.get('weight') or 1.0)
                    rem_in_w = max(160000, in_w - fixed_sum - gp * max(0, len(ch) - 1))
                    hs_c = []
                    for c in ch:
                        if c.get('widthCqw'):
                            cw_i = cqw(c['widthCqw'])
                        elif c.get('widthPct'):
                            cw_i = int(in_w * max(0.05, min(1.0, float(c['widthPct']) / 100.0)))
                        elif c.get('shapeKind') in ('dot', 'vline'):
                            cw_i = cqw(c.get('widthCqw'), 0.72)
                        else:
                            cw_i = max(120000, int(rem_in_w * (float(c.get('weight') or 1.0) / max(0.1, flex_w_sum))))
                        hs_c.append(estimate_node_h(c, cw_i))
                    return pad_v + max(hs_c or [240000])
                return pad_v + sum(estimate_node_h(c, in_w) for c in ch) + gp * max(0, len(ch) - 1)
            if nt == 'repeat':
                ch = ov.get('children', node.get('children')) or []
                if not ch:
                    return 1200000
                gp = cqw(node.get('gapCqw'), 1.1)
                if node.get('direction') == 'col':
                    return sum(estimate_node_h(c, bw) for c in ch) + gp * max(0, len(ch) - 1)
                cols = min(int(node.get('columns') or len(ch)), len(ch))
                rows_n = max(1, (len(ch) + cols - 1) // cols)
                cw_e = max(240000, (bw - gp * max(0, cols - 1)) // max(1, cols))
                row_max = max(estimate_node_h(c, cw_e) for c in ch)
                return row_max * rows_n + gp * max(0, rows_n - 1)
            if nt == 'split-bar':
                txt = (ov['text'] if 'text' in ov else (headline if node.get('semanticRole') == 'summary' else node.get('text'))) or ''
                pt = max(9.0, float(sk.get('bodyPt') or 10.5))
                tw = cqw(node.get('titleWidthCqw'), 10.5)
                lines = _smart_estimate_lines(txt, max(400000, bw - tw - 480000), pt)
                return max(430000, int(lines * pt * 1.48 * 12700 + 180000))
            if nt == 'banner':
                txt = (ov['text'] if 'text' in ov else (headline if node.get('semanticRole') == 'summary' else node.get('text'))) or ''
                v = node.get('variant') or 'soft'
                pt = max(9.0, float(sk.get('bodyPt') or (12.5 if v == 'plain' else 11.0)))
                lines = _smart_estimate_lines(txt, max(400000, bw - 320000), pt)
                pad_h = 120000 if v in ('plain', 'meta') else 200000
                return max(320000 if v == 'meta' else 430000, int(lines * pt * 1.52 * 12700 + pad_h))
            if nt == 'tag-bar':
                return 490000
            if nt == 'stage-flow':
                its = ov.get('items', node.get('items')) or []
                n = max(1, len(its))
                cw = max(500000, bw // n)
                max_ln = max([_smart_estimate_lines(str(it.get('desc') or ''), cw - 120000, 10.5) for it in its] or [4])
                return int(380000 + max_ln * 10.5 * 1.58 * 12700 + 160000)
            if nt == 'icon-list':
                its = ov.get('items', node.get('items')) or []
                return max(900000, len(its) * 390000 + max(0, len(its) - 1) * 70000)
            if nt == 'tier-cards':
                return 1900000
            if nt == 'vstack':
                ch = node.get('children') or []
                gp = cqw(node.get('gapCqw'), 0.9)
                return sum(estimate_node_h(c, bw) for c in ch) + gp * max(0, len(ch) - 1)
            if nt == 'group':
                ch = node.get('children') or []
                gp = cqw(node.get('gapCqw'), 0.7)
                return 340000 + sum(estimate_node_h(c, bw - 220000) for c in ch) + gp * max(0, len(ch) - 1)
            if nt == 'hstack':
                ch = node.get('children') or []
                tot_w = sum(float(c.get('weight') or 1.0) for c in ch) or 1.0
                return max([estimate_node_h(c, int(bw * (float(c.get('weight') or 1.0) / tot_w))) for c in ch] or [1200000])
            return 1800000

        used_box_tbl = [False]

        def render_box_node(node, bx, by, bw, bh, parent_dir='v', text_valign='t'):
            start = len(shapes)
            render_box_node_content(node, bx, by, bw, bh, parent_dir, text_valign)
            track(node.get('id'), start)

        def render_box_node_content(node, bx, by, bw, bh, parent_dir='v', text_valign='t'):
            nt = node.get('type')
            allocated_bounds = (bx, by, bw, bh)
            sk = box_skin(node)
            ov = box_ov(node)
            off_src = dict(sk)
            if 'offsetXPct' not in off_src and node.get('offsetXPct') is not None:
                off_src['offsetXPct'] = node.get('offsetXPct')
            if 'offsetYPct' not in off_src and node.get('offsetYPct') is not None:
                off_src['offsetYPct'] = node.get('offsetYPct')
            n_odx, n_ody = _skin_offset_emu(off_src)
            bx += n_odx
            by += n_ody
            # Explicit WPS 8-handle width/height overrides (slide percentage 0..100)
            if sk.get('widthPct'):
                try:
                    w_ov = max(4.0, min(96.0, float(sk['widthPct'])))
                    bw = max(240000, int(round(SLIDE_W_EMU * w_ov / 100.0)))
                except Exception:
                    pass
            if sk.get('heightPct'):
                try:
                    h_ov = max(4.0, min(94.0, float(sk['heightPct'])))
                    bh = max(180000, int(round(SLIDE_H_EMU * h_ov / 100.0)))
                except Exception:
                    pass
            if parent_dir != 'h':
                if node.get('widthCqw'):
                    nw = min(bw, cqw(node['widthCqw']))
                    al_n = node.get('align') or 'center'
                    if al_n == 'center':
                        bx = bx + (bw - nw) // 2
                    elif al_n == 'end':
                        bx = bx + (bw - nw)
                    bw = nw
                elif node.get('widthPct'):
                    pct = max(0.08, min(1.0, float(node['widthPct']) / 100.0))
                    nw = int(bw * pct)
                    al_n = node.get('align') or 'center'
                    if al_n == 'center':
                        bx = bx + (bw - nw) // 2
                    elif al_n == 'end':
                        bx = bx + (bw - nw)
                    bw = nw

            if nt == 'frame':
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='transparent', def_bdr='none', def_bw=0, def_sh='none')
                if fill_x or ln_x or eff_x:
                    shapes.append(_smart_sp_box(next_id(), f"Frame_{node['id']}", bx, by, bw, bh, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.0), effect_xml=eff_x))
                if isinstance(node.get('pad'), list) and len(node['pad']) == 4:
                    pt_p, pr_p, pb_p, pl_p = [cqw(v) for v in node['pad']]
                else:
                    pv = cqw(node.get('paddingCqw', sk.get('paddingCqw', 0)))
                    pt_p = pr_p = pb_p = pl_p = pv
                ix, iy = bx + pl_p, by + pt_p
                iw, ih = max(120000, bw - pl_p - pr_p), max(80000, bh - pt_p - pb_p)
                ch = ov.get('children', node.get('children')) or []
                if not ch:
                    return
                j_mode = node.get('justify') or 'start'
                a_mode = node.get('align') or ('stretch' if node.get('direction') == 'h' else 'stretch')
                if node.get('direction') == 'h':
                    gp = cqw(node.get('gapCqw'), 0)
                    fixed_w = []
                    flex_idxs = []
                    for i_c, c in enumerate(ch):
                        if c.get('widthCqw'):
                            fixed_w.append(cqw(c['widthCqw']))
                        elif c.get('widthPct'):
                            fixed_w.append(max(80000, int(iw * max(0.05, min(1.0, float(c['widthPct']) / 100.0)))))
                        elif c.get('shapeKind') == 'vline':
                            fixed_w.append(max(20000, cqw(c.get('widthCqw'), 0.16)))
                        elif c.get('shapeKind') == 'dot':
                            fixed_w.append(cqw(c.get('widthCqw'), 0.72))
                        else:
                            fixed_w.append(None)
                            flex_idxs.append(i_c)
                    used_w = sum(w for w in fixed_w if w is not None) + gp * max(0, len(ch) - 1)
                    if flex_idxs:
                        rem_w = max(200000, iw - used_w)
                        w_sum = sum(float(ch[fi].get('weight') or 1.0) for fi in flex_idxs) or 1.0
                        alloc_w = 0
                        for idx_f, fi in enumerate(flex_idxs):
                            if idx_f < len(flex_idxs) - 1:
                                cw = max(120000, int(rem_w * (float(ch[fi].get('weight') or 1.0) / w_sum)))
                                fixed_w[fi] = cw
                                alloc_w += cw
                            else:
                                fixed_w[fi] = max(120000, rem_w - alloc_w)
                        cx = ix
                        eff_gp = gp
                    else:
                        slack_w = max(0, iw - used_w)
                        eff_gp = gp
                        if j_mode == 'center':
                            cx = ix + slack_w // 2
                        elif j_mode == 'end':
                            cx = ix + slack_w
                        elif j_mode == 'between' and len(ch) > 1:
                            cx = ix
                            eff_gp = gp + slack_w // (len(ch) - 1)
                        else:
                            cx = ix
                    for c, cw in zip(ch, fixed_w):
                        if c.get('heightCqw'):
                            c_h = min(ih, cqw(c['heightCqw']))
                        elif a_mode in ('center', 'start', 'end') and c.get('heightMode') != 'fill' and c.get('type') in ('text', 'shape'):
                            c_h = min(ih, estimate_node_h(c, cw))
                        else:
                            c_h = ih
                        if a_mode == 'center':
                            cy_c = iy + (ih - c_h) // 2
                        elif a_mode == 'end':
                            cy_c = iy + (ih - c_h)
                        else:
                            cy_c = iy
                        render_box_node(c, cx, cy_c, cw, c_h, parent_dir='h', text_valign='ctr' if a_mode == 'center' else 't')
                        cx += cw + eff_gp
                else:
                    gp = cqw(node.get('gapCqw'), 0)
                    avail_v = max(180000, ih - gp * max(0, len(ch) - 1))
                    fixed_h = []
                    fill_idxs = []
                    for i_c, c in enumerate(ch):
                        if c.get('heightCqw'):
                            fixed_h.append(cqw(c['heightCqw']))
                        elif c.get('heightMode') == 'fill':
                            fixed_h.append(None)
                            fill_idxs.append(i_c)
                        else:
                            fixed_h.append(estimate_node_h(c, iw))
                    used_f = sum(h for h in fixed_h if h is not None)
                    eff_gp = gp
                    if fill_idxs:
                        rem = max(200000, avail_v - used_f)
                        if used_f > avail_v * 0.90:
                            ratio = (avail_v * 0.78) / max(1, used_f)
                            fixed_h = [int(h * ratio) if h is not None else None for h in fixed_h]
                            rem = max(200000, avail_v - sum(h for h in fixed_h if h is not None))
                        w_sum = sum(float(ch[fi].get('weight') or 1.0) for fi in fill_idxs) or 1.0
                        alloc = 0
                        for idx_f, fi in enumerate(fill_idxs):
                            if idx_f < len(fill_idxs) - 1:
                                fh = max(140000, int(rem * (float(ch[fi].get('weight') or 1.0) / w_sum)))
                                fixed_h[fi] = fh
                                alloc += fh
                            else:
                                fixed_h[fi] = max(140000, rem - alloc)
                        cy = iy
                    else:
                        if used_f > avail_v:
                            ratio = avail_v / float(used_f)
                            fixed_h = [max(100000, int(h * ratio)) for h in fixed_h]
                            used_f = sum(fixed_h)
                        slack_h = max(0, avail_v - used_f)
                        if j_mode == 'center':
                            cy = iy + slack_h // 2
                        elif j_mode == 'end':
                            cy = iy + slack_h
                        elif j_mode == 'between' and len(ch) > 1:
                            cy = iy
                            eff_gp = gp + slack_h // (len(ch) - 1)
                        else:
                            cy = iy
                    for c, ch_h in zip(ch, fixed_h):
                        c_x, c_w = ix, iw
                        if not c.get('widthCqw') and not c.get('widthPct'):
                            pass
                        elif a_mode in ('start', 'center', 'end') and not c.get('align'):
                            c = {**c, 'align': a_mode}
                        render_box_node(c, c_x, cy, c_w, ch_h, parent_dir='v', text_valign='ctr' if j_mode == 'center' else 't')
                        cy += ch_h + eff_gp
                return

            if nt == 'text':
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='transparent', def_bdr='none', def_bw=0, def_sh='none')
                al_map = {'center': 'ctr', 'right': 'r', 'left': 'l'}
                algn = al_map.get(sk.get('align') or 'left', 'l')
                orig_runs = node.get('runs') or []
                prim_run = next((r for r in orig_runs if not r.get('bold') and (r.get('pt') or r.get('color'))), orig_runs[0] if orig_runs else {})
                runs_all_bold = bool(orig_runs and all((not str(r.get('text') or '').strip()) or r.get('bold') for r in orig_runs))
                b_pt = max(9.0, min(180.0, float(sk.get('bodyPt') or node.get('pt') or prim_run.get('pt') or (orig_runs[0].get('pt') if orig_runs else None) or 12.0)))
                is_b = bool(sk['bold']) if 'bold' in sk else (bool(node['bold']) if 'bold' in node else runs_all_bold)
                is_u = bool(sk.get('underline'))
                def_c = sk.get('textColor') or node.get('color') or prim_run.get('color') or (orig_runs[0].get('color') if orig_runs else None) or 'dk1'
                ln_s = box_ln_spc(sk, float(node.get('lineHeight') or 1.38))
                eff_runs = ov.get('runs') if ov.get('runs') is not None else (None if ov.get('text') is not None else node.get('runs'))
                if eff_runs:
                    p_xml = box_runs_paras(eff_runs, def_pt=b_pt, def_bold=is_b, def_clr=def_c, align=algn, ln_spc=ln_s, def_underline=is_u)
                else:
                    txt = str(ov.get('text') if ov.get('text') is not None else (node.get('text') or ''))
                    p_xml = ''.join(_smart_para(ln_t, sz_pt=b_pt, bold=is_b, clr=box_txt_clr({'textColor': def_c}, 'dk1'), align=algn, spc_aft=2500, ln_spc=ln_s, underline=is_u) for ln_t in txt.split('\n'))
                if isinstance(node.get('pad'), list) and len(node['pad']) == 4:
                    pt_t, pr_t, pb_t, pl_t = [cqw(v) for v in node['pad']]
                else:
                    pv_t = cqw(node.get('paddingCqw', 0))
                    pt_t = pr_t = pb_t = pl_t = pv_t
                shapes.append(_smart_sp_box(
                    next_id(), f"Text_{node['id']}", bx, by, bw, bh,
                    fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.0), effect_xml=eff_x,
                    anchor=text_valign, ins=(pl_t + 4000, pr_t + 4000, pt_t + 4000, pb_t + 4000), paragraphs_xml=p_xml,
                ))
                return

            if nt == 'shape':
                kind = node.get('shapeKind') or 'pill'
                if kind in ('hline', 'vline', 'dot'):
                    clr_ref = sk.get('bg') or node.get('color') or ('border' if kind == 'hline' else 'accent1')
                    s_fill = _skin_fill_xml({'bg': clr_ref}, f'<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>')
                    s_ln = ''
                    if sk.get('borderColor') and sk.get('borderColor') != 'none':
                        bw_px = float(sk.get('borderWidthPx') or 1.5)
                        s_ln = f'<a:ln w="{max(9525, int(round(bw_px * 12700)))}"><a:solidFill>{_skin_color_xml(sk["borderColor"], "accent1")}</a:solidFill></a:ln>'
                    prst = 'ellipse' if kind == 'dot' else 'rect'
                    sh_w = cqw(node.get('widthCqw'), 0.16) if kind == 'vline' else (cqw(node.get('widthCqw'), 0.72) if kind == 'dot' else bw)
                    sh_h = cqw(node.get('heightCqw'), 0.14) if kind == 'hline' else (cqw(node.get('heightCqw') or node.get('widthCqw'), 0.72) if kind == 'dot' else bh)
                    shapes.append(_smart_sp_box(next_id(), f"Shape_{node['id']}", bx + (bw - sh_w) // 2, by + (bh - sh_h) // 2, sh_w, sh_h, fill_xml=s_fill, ln_xml=s_ln, prst=prst))
                    return
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='accent1', def_bdr='none', def_bw=0, def_sh='none')
                prst = 'ellipse' if kind == 'circle' else 'roundRect'
                adj_v = 50000 if kind == 'pill' else box_adj(sk, bw, bh, 0.65)
                eff_txt = str(ov.get('text') if ov.get('text') is not None else (node.get('text') or '')).strip()
                bg_s = str(sk.get('bg') or '')
                is_dark_s = (bg_s in ('accent1', 'accent2', 'dark', 'dk2') or bool(sk.get('gradient')) or not bg_s or (bg_s.startswith('#') and len(bg_s) == 7 and luminance(bg_s) < 0.36))
                t_clr = box_txt_clr({'textColor': sk.get('textColor') or node.get('color')}, 'lt1' if is_dark_s else 'dk1')
                eff_icon_id = str(ov.get('iconId') or node.get('iconId') or '').strip()
                has_asset_ic = bool(node.get('iconAsset') and not str(ov.get('iconId') or '').strip())
                has_any_ic = has_asset_ic or bool(eff_icon_id)
                l_pad = 30000
                ic_s = min(int(bw * 0.62), int(bh * 0.62), cqw(2.2))
                if has_any_ic and eff_txt:
                    l_pad = ic_s + 110000
                p_xml = _smart_para(eff_txt, sz_pt=max(9.0, min(180.0, float(sk.get('bodyPt') or node.get('pt') or 12.0))), bold=bool(sk.get('bold', node.get('bold', True))), clr=t_clr, align='l' if (has_any_ic and eff_txt) else 'ctr', spc_aft=0) if eff_txt else ''
                shapes.append(_smart_sp_box(
                    next_id(), f"Shape_{node['id']}", bx, by, bw, bh,
                    fill_xml=fill_x, ln_xml=ln_x, prst=prst, adj=adj_v, effect_xml=eff_x,
                    anchor='ctr', ins=(l_pad, 30000, 10000, 10000), paragraphs_xml=p_xml,
                ))
                ic_x = (bx + 65000) if eff_txt else (bx + (bw - ic_s) // 2)
                ic_y = by + (bh - ic_s) // 2
                if has_asset_ic:
                    embed_box_asset(ic_x, ic_y, ic_s, ic_s, node['iconAsset'], node.get('iconTint') or 'accent1')
                elif eff_icon_id:
                    ic_hex = resolve_hex_color(t_clr, 'FFFFFF' if is_dark_s else '2563EB')
                    ic_png = _render_business_icon_png(eff_icon_id, color_hex=ic_hex, size=128)
                    if ic_png:
                        embed_picture(ic_x, ic_y, ic_s, ic_s, {'bytes': ic_png, 'ext': 'png'}, object_fit='contain')
                return

            if nt == 'repeat':
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='transparent', def_bdr='none', def_bw=0, def_sh='none')
                if fill_x or ln_x or eff_x:
                    shapes.append(_smart_sp_box(next_id(), f"Repeat_{node['id']}", bx, by, bw, bh, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.0), effect_xml=eff_x))
                if isinstance(node.get('pad'), list) and len(node['pad']) == 4:
                    pt_p, pr_p, pb_p, pl_p = [cqw(v) for v in node['pad']]
                else:
                    pv = cqw(node.get('paddingCqw', sk.get('paddingCqw', 0)))
                    pt_p = pr_p = pb_p = pl_p = pv
                rx0, ry0 = bx + pl_p, by + pt_p
                rw0, rh0 = max(120000, bw - pl_p - pr_p), max(80000, bh - pt_p - pb_p)
                ch = ov.get('children', node.get('children')) or []
                if not ch:
                    return
                gp = cqw(node.get('gapCqw'), 1.1)
                if node.get('direction') == 'col':
                    n_c = len(ch)
                    avail_c = max(200000, rh0 - gp * max(0, n_c - 1))
                    rh_c = max(140000, avail_c // max(1, n_c))
                    cy_c = ry0
                    for idx_r, child in enumerate(ch):
                        r_odx, r_ody = _skin_offset_emu(block_skins_ov.get(f"item:{node['id']}:{idx_r}"))
                        h_this = rh_c if idx_r < n_c - 1 else max(140000, ry0 + rh0 - cy_c)
                        render_box_node(child, rx0 + r_odx, cy_c + r_ody, rw0, h_this, parent_dir='v')
                        cy_c += h_this + gp
                    return
                n = len(ch)
                req_cols = int(node.get('columns') or 0)
                col_cnt = min(req_cols, max(1, n)) if req_cols > 0 else max(1, n)
                row_cnt = max(1, (n + col_cnt - 1) // col_cnt)
                cw = (rw0 - gp * max(0, col_cnt - 1)) // max(1, col_cnt)
                ch_h = (rh0 - gp * max(0, row_cnt - 1)) // max(1, row_cnt)
                for idx_r, child in enumerate(ch):
                    ri, ci = divmod(idx_r, col_cnt)
                    r_odx, r_ody = _skin_offset_emu(block_skins_ov.get(f"item:{node['id']}:{idx_r}"))
                    render_box_node(child, rx0 + ci * (cw + gp) + r_odx, ry0 + ri * (ch_h + gp) + r_ody, cw, ch_h, parent_dir='h')
                return

            if nt == 'vstack':
                ch = node.get('children') or []
                if not ch:
                    return
                gp = cqw(node.get('gapCqw'), 0.9)
                avail = max(300000, bh - gp * max(0, len(ch) - 1))
                fixed_h = []
                fill_idxs = []
                for idx_c, c in enumerate(ch):
                    if c.get('heightMode') == 'fill':
                        fixed_h.append(None)
                        fill_idxs.append(idx_c)
                    else:
                        fixed_h.append(estimate_node_h(c, bw))
                used_f = sum(h for h in fixed_h if h is not None)
                if fill_idxs:
                    rem = max(420000, avail - used_f)
                    if used_f > avail * 0.85:
                        ratio = (avail * 0.72) / max(1, used_f)
                        fixed_h = [int(h * ratio) if h is not None else None for h in fixed_h]
                        rem = max(420000, avail - sum(h for h in fixed_h if h is not None))
                    w_sum = sum(float(ch[fi].get('weight') or 1.0) for fi in fill_idxs) or 1.0
                    alloc = 0
                    for idx_f, fi in enumerate(fill_idxs):
                        if idx_f < len(fill_idxs) - 1:
                            fh = max(320000, int(rem * (float(ch[fi].get('weight') or 1.0) / w_sum)))
                            fixed_h[fi] = fh
                            alloc += fh
                        else:
                            fixed_h[fi] = max(320000, rem - alloc)
                elif used_f > avail:
                    ratio = avail / float(used_f)
                    fixed_h = [max(240000, int(h * ratio)) for h in fixed_h]
                cy = by
                for c, ch_h in zip(ch, fixed_h):
                    render_box_node(c, bx, cy, bw, ch_h)
                    cy += ch_h + gp
                return

            if nt == 'hstack':
                ch = node.get('children') or []
                if not ch:
                    return
                gp = cqw(node.get('gapCqw'), 1.1)
                avail_w = max(400000, bw - gp * max(0, len(ch) - 1))
                w_sum = sum(float(c.get('weight') or 1.0) for c in ch) or 1.0
                cx = bx
                for idx_c, c in enumerate(ch):
                    cw = int(avail_w * (float(c.get('weight') or 1.0) / w_sum)) if idx_c < len(ch) - 1 else (bx + bw - cx)
                    render_box_node(c, cx, by, max(200000, cw), bh)
                    cx += cw + gp
                return

            if nt == 'group':
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='lt1', def_bdr='border', def_bw=1, def_sh='sm')
                shapes.append(_smart_sp_box(next_id(), f"Group_{node['id']}", bx, by, bw, bh, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.7), effect_xml=eff_x))
                pad = cqw(node.get('paddingCqw'), 0.95)
                inner_x, inner_w = bx + pad, max(240000, bw - pad * 2)
                inner_y = by + pad
                g_title = str(ov.get('title') or node.get('title') or '').strip()
                if g_title:
                    tx0 = inner_x
                    if node.get('iconAsset') and not str(ov.get('iconId') or '').strip():
                        ic_s = cqw(1.75)
                        if embed_box_asset(inner_x, inner_y, ic_s, ic_s, node['iconAsset'], node.get('iconTint') or 'accent1'):
                            tx0 += ic_s + cqw(0.5)
                    t_pt = max(9.5, float(sk.get('titlePt') or 13.0))
                    shapes.append(_smart_sp_box(
                        next_id(), f"GroupTitle_{node['id']}", tx0, inner_y - 15000, max(200000, inner_x + inner_w - tx0), 280000,
                        anchor='ctr', ins=(0, 0, 0, 0),
                        paragraphs_xml=_smart_para(g_title, sz_pt=t_pt, bold=True, clr='accent1', spc_aft=0),
                    ))
                    inner_y += 300000
                rem_h = max(240000, (by + bh - pad) - inner_y)
                sub = {'id': f"{node['id']}_in", 'type': 'vstack', 'gapCqw': node.get('gapCqw', 0.7), 'children': node.get('children') or []}
                render_box_node(sub, inner_x, inner_y, inner_w, rem_h)
                return

            if nt == 'split-bar':
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='lt1', def_bdr='border', def_bw=1, def_sh='sm')
                shapes.append(_smart_sp_box(next_id(), f"SplitBar_{node['id']}", bx, by, bw, bh, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.7), effect_xml=eff_x))
                pad = cqw(node.get('paddingCqw'), 0.85)
                lbl = str(ov.get('title') or node.get('title') or '').strip()
                txt = str((ov['text'] if 'text' in ov else (headline if node.get('semanticRole') == 'summary' else node.get('text'))) or '').strip()
                lx = bx + pad
                if node.get('iconAsset') and not str(ov.get('iconId') or '').strip():
                    ic_s = min(cqw(2.0), max(160000, bh - 120000))
                    if embed_box_asset(lx, by + (bh - ic_s) // 2, ic_s, ic_s, node['iconAsset'], node.get('iconTint') or 'accent1'):
                        lx += ic_s + cqw(0.55)
                lbl_w = cqw(node.get('titleWidthCqw'), 8.8)
                t_pt = max(9.5, float(sk.get('titlePt') or 13.0))
                sb_tdx, sb_tdy = _skin_offset_emu(block_skins_ov.get(f"sub:{node['id']}:title"))
                shapes.append(_smart_sp_box(
                    next_id(), f"SplitLbl_{node['id']}", lx + sb_tdx, by + 20000 + sb_tdy, lbl_w, max(200000, bh - 40000),
                    anchor='ctr', ins=(10000, 10000, 10000, 10000),
                    paragraphs_xml=_smart_para(lbl, sz_pt=t_pt, bold=True, clr='accent1', spc_aft=0),
                ))
                div_x = lx + lbl_w + 55000
                if node.get('showDivider', True):
                    shapes.append(_smart_sp_box(
                        next_id(), f"SplitDiv_{node['id']}", div_x, by + int(bh * 0.22), 14000, max(120000, int(bh * 0.56)),
                        fill_xml='<a:solidFill><a:schemeClr val="accent1"><a:alpha val="60000"/></a:schemeClr></a:solidFill>', prst='rect',
                    ))
                b_pt = max(9.0, float(sk.get('bodyPt') or 10.5))
                shapes.append(_smart_sp_box(
                    next_id(), f"SplitTxt_{node['id']}", div_x + 95000, by + 25000, max(300000, (bx + bw - pad) - (div_x + 95000)), max(200000, bh - 50000),
                    anchor='ctr', ins=(15000, 15000, 10000, 10000),
                    paragraphs_xml=_smart_para(txt, sz_pt=b_pt, bold=bool(sk.get('bold')), clr=box_txt_clr(sk, 'dk1'), align='ctr' if sk.get('align') == 'center' else 'l', spc_aft=0, ln_spc=box_ln_spc(sk)),
                ))
                return

            if nt == 'banner':
                v = node.get('variant') or 'soft'
                txt = str((ov['text'] if 'text' in ov else (headline if node.get('semanticRole') == 'summary' else node.get('text'))) or '').strip()
                def_bg = 'lt1' if v == 'dashed' else ('transparent' if v in ('plain', 'meta') else ('dk2' if v == 'dark' else 'lt2'))
                def_bdr = 'accent1' if v == 'dashed' else ('none' if v in ('plain', 'meta', 'dark') else 'border')
                def_bw = 1.5 if v == 'dashed' else (0 if v in ('plain', 'meta', 'dark') else 1)
                def_dash = 'dashed' if v == 'dashed' else 'solid'
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg=def_bg, def_bdr=def_bdr, def_bw=def_bw, def_dash=def_dash, def_sh='none')
                b_pt = max(9.0, float(sk.get('bodyPt') or (12.5 if v == 'plain' else 11.0)))
                def_clr = 'lt1' if v == 'dark' else ('accent1' if v == 'meta' else 'dk1')
                algn = 'ctr' if (sk.get('align') == 'center' or (v == 'dashed' and not sk.get('align'))) else 'l'
                is_b = bool(sk.get('bold')) if 'bold' in sk else (v in ('dashed', 'dark'))
                shapes.append(_smart_sp_box(
                    next_id(), f"Banner_{node['id']}", bx, by, bw, bh,
                    fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.55), effect_xml=eff_x,
                    anchor='ctr', ins=(110000, 110000, 40000, 40000),
                    paragraphs_xml=_smart_para(txt, sz_pt=b_pt, bold=is_b, clr=box_txt_clr(sk, def_clr), align=algn, spc_aft=0, ln_spc=box_ln_spc(sk)),
                ))
                return

            if nt == 'tier-cards':
                its = ov.get('items', (cm.get('items') if (node.get('semanticRole') == 'primary-list' and cm.get('items')) else node.get('items'))) or []
                if not its:
                    return
                n = len(its)
                gp = cqw(node.get('gapCqw'), 0.9)
                req_cols = int(node.get('columns') or 0)
                col_cnt = min(req_cols, max(1, n)) if req_cols > 0 else max(1, n)
                row_cnt = max(1, (n + col_cnt - 1) // col_cnt)
                cw = (bw - gp * max(0, col_cnt - 1)) // max(1, col_cnt)
                ch_card = (bh - gp * max(0, row_cnt - 1)) // max(1, row_cnt)
                for idx_c, it in enumerate(its):
                    r_idx = idx_c // col_cnt
                    c_idx = idx_c % col_cnt
                    c_odx, c_ody = _skin_offset_emu(block_skins_ov.get(f"item:{node['id']}:{idx_c}"))
                    cx = bx + c_idx * (cw + gp) + c_odx
                    cy_card = by + r_idx * (ch_card + gp) + c_ody
                    csk = dict(sk)
                    if isinstance(it.get('skin'), dict):
                        csk.update(it['skin'])
                    csk = box_skin_for(f"item:{node['id']}:{idx_c}", csk)
                    b_sk = box_skin_for(f"sub:{node['id']}:{idx_c}:badge", {})
                    t_sk = box_skin_for(f"sub:{node['id']}:{idx_c}:title", csk)
                    d_sk = box_skin_for(f"sub:{node['id']}:{idx_c}:desc", csk)
                    fill_x, ln_x, eff_x = box_fill_ln_eff(csk, def_bg='lt1', def_bdr='border', def_bw=1, def_sh='sm')
                    shapes.append(_smart_sp_box(next_id(), f"TierCard_{idx_c + 1}", cx, cy_card, cw, ch_card, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(csk, cw, ch_card, 0.65), effect_xml=eff_x))
                    acc = 'accent2' if it.get('tone') == 'accent2' else 'accent1'
                    cur_y = cy_card + 55000
                    badge = str(it.get('badge') or '').strip()
                    if badge:
                        bw_p = min(cw - 140000, max(540000, len(badge) * 145000 + 180000))
                        b_fill = _skin_fill_xml(b_sk, f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>')
                        b_clr = box_txt_clr(b_sk, 'lt1')
                        b_odx, b_ody = _skin_offset_emu(block_skins_ov.get(f"sub:{node['id']}:{idx_c}:badge"))
                        shapes.append(_smart_sp_box(
                            next_id(), f"TierBadge_{idx_c + 1}", cx + 45000 + b_odx, cy_card + 45000 + b_ody, bw_p, 240000,
                            fill_xml=b_fill, prst='roundRect', adj=22000,
                            anchor='ctr', ins=(25000, 25000, 10000, 10000),
                            paragraphs_xml=_smart_para(badge, sz_pt=max(9.0, float(b_sk.get('bodyPt') or csk.get('metricPt') or 10.5)), bold=b_sk.get('bold', True), clr=b_clr, align='ctr', spc_aft=0),
                        ))
                        cur_y = cy_card + 330000
                    ic_asset = str(it.get('iconAsset') or '').strip()
                    ttl = str(it.get('title') or '').strip()
                    if ttl or ic_asset:
                        tx_off = cx + 70000
                        tw_ttl = cw - 140000
                        if ic_asset:
                            ic_sz = 200000
                            embed_box_asset(tx_off, cur_y + 35000, ic_sz, ic_sz, ic_asset, it.get('iconTint') or 'accent1')
                            tx_off += ic_sz + 55000
                            tw_ttl = max(240000, tw_ttl - ic_sz - 55000)
                        if ttl:
                            t_odx, t_ody = _skin_offset_emu(block_skins_ov.get(f"sub:{node['id']}:{idx_c}:title"))
                            shapes.append(_smart_sp_box(
                                next_id(), f"TierTitle_{idx_c + 1}", tx_off + t_odx, cur_y + t_ody, tw_ttl, 270000,
                                anchor='ctr', ins=(10000, 10000, 10000, 10000),
                                paragraphs_xml=matching_runs(it.get('titleRuns'), ttl, def_pt=max(9.5, float(t_sk.get('bodyPt') or t_sk.get('titlePt') or 11.2)), def_bold=t_sk.get('bold', True), def_clr=box_txt_clr(t_sk, 'dk1'), align='l' if (ic_asset or t_sk.get('align') == 'left') else 'ctr'),
                            ))
                        cur_y += 290000
                    rem_h = max(260000, (cy_card + ch_card - 65000) - cur_y)
                    card_img_key = f"card:{node['id']}:{idx_c}"
                    card_img = imgs_map.get(card_img_key)
                    thumb_asset = str(it.get('thumbAsset') or '').strip()
                    show_thumb = (it.get('showThumb') is not False) and (bool(it.get('showThumb')) or node.get('thumbPosition') in ('left', 'top') or bool(card_img) or bool(thumb_asset))
                    is_top_thumb = show_thumb and node.get('thumbPosition') == 'top'
                    body_x = cx + 80000
                    body_w = cw - 160000
                    desc = str(it.get('desc') or '').strip()
                    if show_thumb:
                        if is_top_thumb:
                            th_h = int(rem_h * 0.44) if desc else rem_h
                            if card_img and card_img.get('bytes'):
                                embed_picture(body_x, cur_y, body_w, th_h, card_img)
                            elif thumb_asset and embed_box_asset(body_x, cur_y, body_w, th_h, thumb_asset, tint_role='none'):
                                pass
                            cur_y += th_h + 55000
                            rem_h = max(180000, (cy_card + ch_card - 65000) - cur_y)
                        else:
                            th_w = int(body_w * 0.40)
                            if card_img and card_img.get('bytes'):
                                embed_picture(body_x, cur_y, th_w, rem_h, card_img)
                            elif thumb_asset and embed_box_asset(body_x, cur_y, th_w, rem_h, thumb_asset, tint_role='none'):
                                pass
                            else:
                                shapes.append(_smart_sp_box(
                                    next_id(), f"TierThumbPh_{idx_c + 1}", body_x, cur_y, th_w, rem_h,
                                    fill_xml=soft_fill, ln_xml='<a:ln w="9525"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="35000"/></a:schemeClr></a:solidFill><a:prstDash val="sysDash"/></a:ln>',
                                    prst='roundRect', adj=8000, anchor='ctr', ins=(20000, 20000, 20000, 20000),
                                    paragraphs_xml=_smart_para(str(it.get('thumbCaption') or '产品图位'), sz_pt=9.0, clr='dk1', alpha=55000, align='ctr', spc_aft=0),
                                ))
                            body_x += th_w + 70000
                            body_w = max(240000, body_w - th_w - 70000)
                    if desc:
                        d_pt = max(9.0, float(d_sk.get('bodyPt') or 10.5))
                        d_odx, d_ody = _skin_offset_emu(block_skins_ov.get(f"sub:{node['id']}:{idx_c}:desc"))
                        p_xml = matching_runs(it.get('descRuns'), desc, def_pt=d_pt, def_bold=bool(d_sk.get('bold')), def_clr=box_txt_clr(d_sk, 'dk1'), ln_spc=box_ln_spc(d_sk, 1.55))
                        shapes.append(_smart_sp_box(
                            next_id(), f"TierDesc_{idx_c + 1}", body_x + d_odx, cur_y + d_ody, body_w, rem_h,
                            anchor='t' if is_top_thumb else 'ctr', ins=(10000, 10000, 10000, 10000), paragraphs_xml=p_xml,
                        ))
                return

            if nt == 'stage-flow':
                its = ov.get('items', (cm.get('items') if (node.get('semanticRole') == 'primary-list' and cm.get('items')) else node.get('items'))) or []
                if not its:
                    return
                n = len(its)
                conn = node.get('connector') or 'triple-chevron'
                conn_w = 340000 if conn != 'none' else 150000
                sw_item = max(420000, (bw - conn_w * max(0, n - 1)) // max(1, n))
                hdr_h = 330000
                pill_mode = node.get('pillStyle') or 'outline'
                for idx_s, it in enumerate(its):
                    sx = bx + idx_s * (sw_item + conn_w)
                    sp_dx, sp_dy = _skin_offset_emu(block_skins_ov.get(f"item:{node['id']}:{idx_s}"))
                    acc = 'accent2' if it.get('tone') == 'accent2' else 'accent1'
                    p_fill = f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>' if pill_mode == 'solid' else (soft_fill if pill_mode == 'soft' else '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>')
                    p_ln = '' if pill_mode == 'solid' else f'<a:ln w="15875"><a:solidFill><a:schemeClr val="{acc}"/></a:solidFill></a:ln>'
                    p_clr = 'lt1' if pill_mode == 'solid' else ('accent1' if pill_mode == 'soft' else 'dk1')
                    shapes.append(_smart_sp_box(
                        next_id(), f"StagePill_{idx_s + 1}", sx + sp_dx, by + sp_dy, sw_item, hdr_h,
                        fill_xml=p_fill, ln_xml=p_ln, prst='roundRect', adj=18000, anchor='ctr', ins=(30000, 30000, 15000, 15000),
                        paragraphs_xml=_smart_para(str(it.get('title') or it.get('badge') or f'阶段 {idx_s + 1}'), sz_pt=max(9.5, float(sk.get('titlePt') or 12.5)), bold=True, clr=p_clr, align='ctr', spc_aft=0),
                    ))
                    if conn != 'none' and idx_s < n - 1:
                        cx0 = sx + sw_item + 35000
                        cy0 = by + (hdr_h - 160000) // 2
                        if conn == 'triple-chevron':
                            for ci_k in range(3):
                                shapes.append(_smart_sp_box(
                                    next_id(), f"TriChev_{idx_s}_{ci_k}", cx0 + ci_k * 85000, cy0, 95000, 160000,
                                    fill_xml='<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>', prst='chevron',
                                ))
                        else:
                            shapes.append(_smart_sp_box(
                                next_id(), f"StageConn_{idx_s}", cx0 + 40000, cy0, 180000, 160000,
                                fill_xml='<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>', prst='chevron' if conn == 'chevron' else 'rightArrow',
                            ))
                    desc = str(it.get('desc') or '').strip()
                    if desc:
                        b_pt = max(9.0, float(sk.get('bodyPt') or 11.0))
                        sd_dx, sd_dy = _skin_offset_emu(block_skins_ov.get(f"sub:{node['id']}:{idx_s}:desc"))
                        p_xml = ''.join(_smart_para(ln_s, sz_pt=b_pt, bold=bool(sk.get('bold')), clr=box_txt_clr(sk, 'dk1'), alpha=85000, spc_aft=3200, ln_spc=box_ln_spc(sk, 1.6)) for ln_s in desc.split('\n') if ln_s.strip())
                        shapes.append(_smart_sp_box(
                            next_id(), f"StageDesc_{idx_s + 1}", sx + sd_dx, by + hdr_h + 110000 + sd_dy, sw_item + 60000, max(300000, bh - hdr_h - 110000),
                            anchor='t', ins=(15000, 15000, 10000, 10000), paragraphs_xml=p_xml,
                        ))
                return

            if nt == 'icon-list':
                its = ov.get('items', node.get('items')) or []
                if not its:
                    return
                n = len(its)
                gp = cqw(node.get('gapCqw'), 0.5)
                rh = max(240000, (bh - gp * max(0, n - 1)) // max(1, n))
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='lt1', def_bdr='border', def_bw=1, def_sh='none')
                for idx_r, it in enumerate(its):
                    ir_dx, ir_dy = _skin_offset_emu(block_skins_ov.get(f"item:{node['id']}:{idx_r}"))
                    rx = bx + ir_dx
                    ry = by + idx_r * (rh + gp) + ir_dy
                    shapes.append(_smart_sp_box(next_id(), f"IconRow_{idx_r + 1}", rx, ry, bw, rh, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, rh, 0.45), effect_xml=eff_x))
                    sq_w = min(cqw(3.2), max(280000, rh))
                    shapes.append(_smart_sp_box(next_id(), f"IconSq_{idx_r + 1}", rx, ry, sq_w, rh, fill_xml=soft_fill, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, sq_w, rh, 0.45)))
                    ic_asset = it.get('iconAsset') or node.get('iconAsset')
                    if ic_asset:
                        ic_s = min(cqw(1.6), max(130000, int(rh * 0.62)))
                        embed_box_asset(rx + (sq_w - ic_s) // 2, ry + (rh - ic_s) // 2, ic_s, ic_s, ic_asset, it.get('iconTint') or node.get('iconTint') or 'accent1')
                    b_pt = max(9.0, float(sk.get('bodyPt') or 10.0))
                    is_b = sk.get('bold', True)
                    shapes.append(_smart_sp_box(
                        next_id(), f"IconRowTxt_{idx_r + 1}", rx + sq_w + 85000, ry + 15000, max(240000, bw - sq_w - 130000), max(180000, rh - 30000),
                        anchor='ctr', ins=(10000, 10000, 10000, 10000),
                        paragraphs_xml=_smart_para(str(it.get('title') or ''), sz_pt=b_pt, bold=bool(is_b), clr=box_txt_clr(sk, 'dk1'), spc_aft=0, ln_spc=box_ln_spc(sk, 1.32)),
                    ))
                return

            if nt == 'tag-bar':
                fill_x, ln_x, eff_x = box_fill_ln_eff(sk, def_bg='lt1', def_bdr='border', def_bw=1, def_sh='sm')
                shapes.append(_smart_sp_box(next_id(), f"TagBar_{node['id']}", bx, by, bw, bh, fill_xml=fill_x, ln_xml=ln_x, prst='roundRect', adj=box_adj(sk, bw, bh, 0.7), effect_xml=eff_x))
                lbl = str(ov.get('title') or node.get('title') or '核心应用场景').strip()
                tags = ov.get('tags', node.get('tags')) or []
                pad = cqw(node.get('paddingCqw'), 0.75)
                lbl_w = max(1200000, cqw(11.5))
                shapes.append(_smart_sp_box(
                    next_id(), f"TagBarLbl_{node['id']}", bx + pad, by + 20000, lbl_w, max(200000, bh - 40000),
                    anchor='ctr', ins=(10000, 10000, 10000, 10000),
                    paragraphs_xml=_smart_para(lbl, sz_pt=max(9.5, float(sk.get('titlePt') or 12.5)), bold=True, clr='accent1', spc_aft=0),
                ))
                if tags:
                    tx0 = bx + pad + lbl_w + 80000
                    tw_tot = max(400000, (bx + bw - pad) - tx0)
                    tg_gap = 85000
                    tw_each = max(240000, (tw_tot - tg_gap * max(0, len(tags) - 1)) // len(tags))
                    th_pill = max(240000, bh - 150000)
                    ty_pill = by + (bh - th_pill) // 2
                    for idx_t, tg in enumerate(tags):
                        tg_dx, tg_dy = _skin_offset_emu(block_skins_ov.get(f"item:{node['id']}:{idx_t}"))
                        shapes.append(_smart_sp_box(
                            next_id(), f"TagPill_{idx_t + 1}", tx0 + idx_t * (tw_each + tg_gap) + tg_dx, ty_pill + tg_dy, tw_each, th_pill,
                            fill_xml=soft_fill, ln_xml=card_ln, prst='roundRect', adj=14000, anchor='ctr', ins=(25000, 25000, 10000, 10000),
                            paragraphs_xml=_smart_para(str(tg), sz_pt=max(9.0, float(sk.get('bodyPt') or 10.0)), bold=True, clr='dk1', align='ctr', spc_aft=0),
                        ))
                return

            if nt == 'photo':
                pk = 'photo' if node['id'] == 'b_photo' else f"photo:{node['id']}"
                def_photo_asset = str(node.get('defaultPhotoAsset') or '').strip()
                is_tiny_logo = bool(node.get('heightCqw') and float(node['heightCqw']) < 5.0 and '替换' not in str(node.get('label') or ''))
                img_obj = imgs_map.get(pk)
                if not img_obj and (node['id'] == 'b_photo' or (not def_photo_asset and not is_tiny_logo)):
                    img_obj = imgs_map.get('photo')
                obj_fit = str(node.get('fit') or node.get('objectFit') or sk.get('objectFit') or 'cover').strip()
                p_rad = box_adj(sk, bw, bh, 0.0) if sk.get('radiusCqw') else 0
                _, p_ln, _ = box_fill_ln_eff(sk, def_bg='transparent', def_bdr='none', def_bw=0, def_sh='none')
                rendered_pic = False
                if img_obj and img_obj.get('bytes'):
                    embed_picture(bx, by, bw, bh, img_obj, object_fit=obj_fit, radius_adj=p_rad, ln_xml=p_ln)
                    rendered_pic = True
                elif def_photo_asset and embed_box_asset(bx, by, bw, bh, def_photo_asset, tint_role='none', object_fit=obj_fit, radius_adj=p_rad, ln_xml=p_ln):
                    rendered_pic = True
                else:
                    shapes.append(_smart_sp_box(
                        next_id(), f"BoxPhotoPh_{node['id']}", bx, by, bw, bh,
                        fill_xml=soft_fill, ln_xml=accent_ln, prst='roundRect', adj=box_adj(sk, bw, bh, 0.75),
                        anchor='ctr', ins=(160000, 160000, 160000, 160000),
                        paragraphs_xml=_smart_para(str(node.get('caption') or '实拍 / 效果图位'), sz_pt=10.5, clr='dk1', alpha=55000, align='ctr', spc_aft=0),
                    ))
                ov_title = str(ov.get('overlayTitle') or node.get('overlayTitle') or '').strip()
                if rendered_pic and ov_title:
                    ov_h = min(int(bh * 0.32), 340000)
                    ov_y = by if node.get('overlayPosition') == 'top' else (by + bh - ov_h)
                    shapes.append(_smart_sp_box(
                        next_id(), f"BoxPhotoOverlay_{node['id']}", bx, ov_y, bw, ov_h,
                        fill_xml='<a:solidFill><a:srgbClr val="0F172A"><a:alpha val="68000"/></a:srgbClr></a:solidFill>',
                        prst='rect', anchor='ctr', ins=(40000, 40000, 15000, 15000),
                        paragraphs_xml=_smart_para(ov_title, sz_pt=max(9.5, float(node.get('overlayPt') or 12.5)), bold=True, clr='lt1', align='ctr', spc_aft=0),
                    ))
                return

            if nt == 'graphic':
                g_img = imgs_map.get('graphic')
                if g_img and g_img.get('bytes'):
                    if g_img.get('ext') == 'svg':
                        raw_s = tint_svg_bytes(g_img['bytes'], colors.get('accent1', '2563EB'), accent2_hex=colors.get('accent2', '0EA5E9'), dark_hex=colors.get('dk1', '0F172A')) if g_img.get('tint', True) else g_img['bytes']
                        png_b = _svg_to_clean_png_bytes(raw_s or g_img['bytes'], width=1600, height=1100)
                        if png_b:
                            embed_picture(bx, by, bw, bh, {'bytes': png_b, 'ext': 'png'}, object_fit='contain')
                            return
                    else:
                        embed_picture(bx, by, bw, bh, g_img, object_fit='contain')
                        return
                if not embed_box_asset(bx, by, bw, bh, node.get('assetPath') or '', 'accent1' if node.get('tintWithTheme', True) else 'none', fallback_svg=node.get('svgCode') or '', object_fit='contain'):
                    shapes.append(_smart_sp_box(
                        next_id(), f"BoxGraphicPh_{node['id']}", bx, by, bw, bh,
                        fill_xml=soft_fill, ln_xml=accent_ln, prst='roundRect', adj=5500,
                        anchor='ctr', ins=(140000, 140000, 140000, 140000),
                        paragraphs_xml=_smart_para(str(node.get('caption') or '项目专属矢量图位'), sz_pt=10.5, clr='dk1', alpha=55000, align='ctr', spc_aft=0),
                    ))
                return

            if nt == 'table':
                def _find_rating_cols(h_list):
                    hs = [str(h or '').strip() for h in (h_list or [])]
                    d_i = next((i for i, h in enumerate(hs) if re.search(r'(^|[:：\s])D($|\s|级)', h, re.I)), -1)
                    c_i = next((i for i, h in enumerate(hs) if re.search(r'(^|[:：\s])C($|\s|级)', h, re.I)), -1)
                    b_i = next((i for i, h in enumerate(hs) if re.search(r'(^|[:：\s])B($|\s|级)', h, re.I)), -1)
                    a_i = next((i for i, h in enumerate(hs) if re.search(r'(^|[:：\s])A($|\s|级)', h, re.I)), -1)
                    if d_i > 0 and c_i > 0 and b_i > 0 and a_i > 0:
                        eval_i = next((i for i in range(1, len(hs)) if i not in (d_i, c_i, b_i, a_i)), -1)
                        return {'D': d_i, 'C': c_i, 'B': b_i, 'A': a_i, 'eval': eval_i}
                    return None

                node_hdrs = list(node.get('headers') or [])
                node_rws = list(node.get('rows') or [])
                eff_col_widths = list(node.get('colWidths')) if isinstance(node.get('colWidths'), list) else None
                v4_form = cm.get('v4Form') if isinstance(cm.get('v4Form'), dict) else {}
                std_ratings = v4_form.get('ratings') if (v4_form.get('sectionCode') == 'standards' and isinstance(v4_form.get('ratings'), dict)) else None
                node_rcols = _find_rating_cols(node_hdrs)
                rating_matrix = bool(node_rcols and len(node_rws) >= 6)
                ov_h = list(ov.get('headers') or []) if isinstance(ov.get('headers'), list) else []
                ov_r = list(ov.get('rows') or []) if isinstance(ov.get('rows'), list) else []
                proj_rcols = _find_rating_cols(tbl.get('headers'))
                if not std_ratings and node_rcols and tbl.get('headers') and tbl.get('rows') and not _find_rating_cols(tbl.get('headers')):
                    th0 = str(tbl['headers'][0] or '')
                    th1 = str(tbl['headers'][1] or '') if len(tbl['headers']) > 1 else ''
                    if '维度' in th0 and ('等级' in th1 or '评估' in th1):
                        leg_map = {str(r[0]).strip(): str(r[1]).strip() for r in tbl['rows'] if isinstance(r, list) and len(r) >= 2 and str(r[0]).strip() and str(r[1]).strip()}
                        if len(leg_map) >= 6:
                            std_ratings = leg_map
                hl_cells = {}

                if rating_matrix and not (ov_h or ov_r or proj_rcols) and (std_ratings or node_rcols['eval'] < 0):
                    # Place「等级评估」right beside「维度」: [维度, 等级评估, D, C, B, A]
                    eval_hdr = node_hdrs[node_rcols['eval']] if node_rcols['eval'] >= 0 else '等级评估'
                    hdrs = [node_hdrs[0], eval_hdr, node_hdrs[node_rcols['D']], node_hdrs[node_rcols['C']], node_hdrs[node_rcols['B']], node_hdrs[node_rcols['A']]]
                    rws = []
                    for ri_s, nr in enumerate(node_rws):
                        dim_name = str(nr[0] if nr else '').strip()
                        grade = str((std_ratings or {}).get(dim_name) or (nr[node_rcols['eval']] if node_rcols['eval'] >= 0 and node_rcols['eval'] < len(nr) else 'B')).strip()
                        rws.append([
                            nr[0] if len(nr) > 0 else '',
                            grade,
                            nr[node_rcols['D']] if node_rcols['D'] < len(nr) else '',
                            nr[node_rcols['C']] if node_rcols['C'] < len(nr) else '',
                            nr[node_rcols['B']] if node_rcols['B'] < len(nr) else '',
                            nr[node_rcols['A']] if node_rcols['A'] < len(nr) else '',
                        ])
                        col_for_grade = {'D': 2, 'C': 3, 'B': 4, 'A': 5}.get(grade, -1)
                        if col_for_grade >= 0:
                            hl_cells[f'{ri_s}:{col_for_grade}'] = 'accent'
                        hl_cells[f'{ri_s}:1'] = 'badge'
                else:
                    if ov_h or ov_r:
                        hdrs = ov_h or node_hdrs
                        rws = ov_r
                    else:
                        proj_tbl_h = list(tbl.get('headers') or [])
                        proj_tbl_r = list(tbl.get('rows') or [])
                        has_proj_rows = any(any(str(c or '').strip() for c in (r if isinstance(r, list) else [])) for r in proj_tbl_r)
                        if not used_box_tbl[0] and proj_tbl_h and has_proj_rows and (node.get('semanticRole') == 'table' or len(proj_tbl_h) == len(node_hdrs or proj_tbl_h)):
                            used_box_tbl[0] = True
                            hdrs = proj_tbl_h
                            rws = proj_tbl_r
                        else:
                            hdrs = node_hdrs or proj_tbl_h
                            rws = node_rws
                    hl_cells = dict(ov.get('highlightCells')) if isinstance(ov.get('highlightCells'), dict) else {}
                    rcols = _find_rating_cols(hdrs)
                    if rcols and rcols['eval'] >= 0:
                        if rcols['eval'] != 1:
                            hdrs = [hdrs[0], hdrs[rcols['eval']], hdrs[rcols['D']], hdrs[rcols['C']], hdrs[rcols['B']], hdrs[rcols['A']]]
                            rws = [
                                [rr[0] if len(rr) > 0 else '', rr[rcols['eval']] if rcols['eval'] < len(rr) else '', rr[rcols['D']] if rcols['D'] < len(rr) else '', rr[rcols['C']] if rcols['C'] < len(rr) else '', rr[rcols['B']] if rcols['B'] < len(rr) else '', rr[rcols['A']] if rcols['A'] < len(rr) else '']
                                for rr in rws
                            ]
                            if not rating_matrix and eff_col_widths and len(eff_col_widths) >= 6:
                                eff_col_widths = [eff_col_widths[0], eff_col_widths[rcols['eval']], eff_col_widths[rcols['D']], eff_col_widths[rcols['C']], eff_col_widths[rcols['B']], eff_col_widths[rcols['A']]]
                            elif not rating_matrix:
                                eff_col_widths = [11.0, 8.0, 16.0, 19.0, 21.0, 25.0]
                            hl_cells = {}
                        if not hl_cells:
                            for ri_s, rr in enumerate(rws):
                                dim_name = str(rr[0] if rr else '').strip()
                                g_val = str((std_ratings.get(dim_name) if std_ratings else '') or (rr[1] if len(rr) > 1 else '')).strip()
                                col_g = {'D': 2, 'C': 3, 'B': 4, 'A': 5}.get(g_val, -1)
                                if col_g >= 0:
                                    hl_cells[f'{ri_s}:{col_g}'] = 'accent'
                                if g_val:
                                    hl_cells[f'{ri_s}:1'] = 'badge'
                if rating_matrix:
                    if len(hdrs) == 6:
                        if eff_col_widths and len(eff_col_widths) == len(node_hdrs) and node_rcols['eval'] >= 0:
                            eff_col_widths = [eff_col_widths[i] for i in (0, node_rcols['eval'], node_rcols['D'], node_rcols['C'], node_rcols['B'], node_rcols['A'])]
                        else:
                            eff_col_widths = [11.0, 8.0, 16.0, 19.0, 21.0, 25.0]
                    ax, ay, aw, ah = allocated_bounds
                    bw, bh = min(bw, aw), min(bh, ah)
                    bx = max(ax, min(bx, ax + aw - bw))
                    by = max(ay, min(by, ay + ah - bh))
                # Respect user-adjusted column widths (ov.colWidths) when matching dynamic header count
                ov_col_widths = ov.get('colWidths')
                if isinstance(ov_col_widths, list) and len(ov_col_widths) == len(hdrs):
                    try:
                        parsed_ov_w = [float(v) for v in ov_col_widths]
                        if all(v > 0 for v in parsed_ov_w):
                            eff_col_widths = parsed_ov_w
                    except (TypeError, ValueError):
                        pass
                elif eff_col_widths is not None and len(eff_col_widths) != len(hdrs):
                    eff_col_widths = None
                if hdrs:
                    shapes.append(_smart_table_xml(
                        next_id(), bx, by, bw, bh, hdrs, rws,
                        col_widths=eff_col_widths,
                        body_pt=sk.get('bodyPt'),
                        header_scheme='accent1',
                        highlight_cells=hl_cells,
                    ))

        pruned_root = _prune_hidden(smart['root'], True)
        if pruned_root is not None:
            box_safe_x = 0 if is_full_bleed else 200000
            box_safe_w = SLIDE_W_EMU - box_safe_x * 2
            render_box_node(pruned_root, box_safe_x, body_y, box_safe_w, body_h)

    elif isinstance(smart.get('rows'), list) and smart.get('rows'):
        # Universal 1:1 VisualSkin + Elastic Auto-Layout Row/Col Block-Tree OOXML Composer
        rows_tree = smart['rows']
        elastic_assets = spec.get('elasticAssets') if isinstance(spec.get('elasticAssets'), dict) else {}
        row_gap = 145000
        col_gap = 165000

        # Resolve each block's live data (binding first semantic match to project ContentModel so user edits never get lost!)
        used_banner = [False]
        used_hero = [False]
        used_list = [False]
        used_tbl = [False]

        def resolve_block(blk):
            b = dict(blk)
            bt = b.get('type', 'cards')
            if bt == 'banner':
                if not used_banner[0]:
                    used_banner[0] = True
                    b['_text'] = '' if hide_headline else (str(cm.get('headline') or '').strip() or str(b.get('text') or '').strip())
                else:
                    b['_text'] = str(b.get('text') or '').strip()
            elif bt == 'hero':
                if not used_hero[0]:
                    used_hero[0] = True
                    b['_heroVal'] = str(cm.get('heroVal') or '').strip() or str(b.get('heroVal') or '').strip() or 'TOP 1'
                    b['_heroSub'] = str(cm.get('heroSub') or '').strip() or str(b.get('heroSub') or '').strip()
                else:
                    b['_heroVal'] = str(b.get('heroVal') or 'TOP 1').strip()
                    b['_heroSub'] = str(b.get('heroSub') or '').strip()
            elif bt in ('cards', 'steps', 'swot'):
                tpl_its = b.get('items') or []
                src_its = cm.get('items') if (not used_list[0] and isinstance(cm.get('items'), list) and cm.get('items')) else tpl_its
                if not used_list[0]:
                    used_list[0] = True
                clean_its = []
                for idx_it, it in enumerate(src_its):
                    if isinstance(it, dict):
                        t = str(it.get('title') or '').strip()
                        m = str(it.get('metric') or '').strip()
                        d = str(it.get('desc') or '').strip()
                        tpl_ref = tpl_its[idx_it] if idx_it < len(tpl_its) and isinstance(tpl_its[idx_it], dict) else {}
                        if t or m or d:
                            clean_its.append({
                                'title': t or '核心要点',
                                'metric': m,
                                'desc': d,
                                'tone': str(it.get('tone') or tpl_ref.get('tone') or 'auto'),
                                'iconAsset': str(it.get('iconAsset') or tpl_ref.get('iconAsset') or ''),
                                'iconTint': str(it.get('iconTint') or tpl_ref.get('iconTint') or 'accent1'),
                                'skin': it.get('skin') if isinstance(it.get('skin'), dict) else tpl_ref.get('skin'),
                            })
                b['_items'] = clean_its or [{'title': '模块 01', 'metric': '', 'desc': '', 'tone': 'auto', 'iconAsset': '', 'iconTint': 'none', 'skin': None}]
            elif bt == 'table':
                if not used_tbl[0] and t_headers:
                    used_tbl[0] = True
                    b['_headers'] = t_headers
                    b['_rows'] = t_rows
                else:
                    b['_headers'] = list(b.get('headers') or [])
                    b['_rows'] = list(b.get('rows') or [])
            return b

        resolved_rows = []
        for rr in rows_tree:
            cols_r = []
            for cc in (rr.get('cols') or []):
                raw_blk = cc.get('block') or {}
                if hidden_blocks.get(raw_blk.get('id')):
                    continue
                rb = resolve_block(raw_blk)
                if rb.get('type') == 'banner' and not rb.get('_text'):
                    continue
                cols_r.append({'weight': max(0.15, float(cc.get('weight') or 1.0)), 'block': rb})
            if cols_r:
                resolved_rows.append({'grow': bool(rr.get('grow', False)), 'cols': cols_r})

        # Two-Stage 9pt-floor Auto-Fit: estimate natural demand across all rows; gently scale down if overflowing 16:9!
        total_gaps = row_gap * max(0, len(resolved_rows) - 1)
        avail_h = max(1800000, (body_bottom - body_y) - total_gaps)
        est_row_needs = []
        for rr in resolved_rows:
            row_need = 480000
            total_w_r = sum(c['weight'] for c in rr['cols']) or 1.0
            for cc in rr['cols']:
                blk = cc['block']
                bt = blk['type']
                bw_est = int(safe_w * (cc['weight'] / total_w_r))
                if bt == 'banner':
                    ln = _smart_estimate_lines(blk.get('_text', ''), max(400000, bw_est - 320000), 11.5 * font_scale)
                    row_need = max(row_need, int(ln * 11.5 * 1.48 * 12700 + 210000))
                elif bt in ('cards', 'swot'):
                    its = blk.get('_items') or []
                    cn = 2 if (bt == 'swot' or blk.get('variant') == 'grid-2') else max(1, min(5, int(blk.get('columns') or len(its) or 3)))
                    rn = max(1, (len(its) + cn - 1) // cn)
                    cw_e = max(600000, bw_est // max(1, cn))
                    max_card_h = 900000
                    for it in its:
                        dl = _smart_estimate_lines(it.get('desc', ''), max(350000, cw_e - 260000), 10.2 * font_scale)
                        max_card_h = max(max_card_h, int((dl * 10.2 * 1.45 + 52) * 12700))
                    row_need = max(row_need, max_card_h * rn + 120000 * max(0, rn - 1))
                elif bt == 'steps':
                    its = blk.get('_items') or []
                    tot_s = 0
                    for it in its:
                        dl = _smart_estimate_lines(it.get('desc', ''), max(450000, bw_est - 620000), 10.0 * font_scale)
                        tot_s += max(560000, int((dl * 10.0 * 1.45 + 32) * 12700))
                    row_need = max(row_need, tot_s + 100000 * max(0, len(its) - 1))
                elif bt == 'table':
                    row_need = max(row_need, 420000 + len(blk.get('_rows') or []) * 360000)
                else:
                    row_need = max(row_need, 1800000)
            est_row_needs.append(row_need)

        total_est_need = sum(est_row_needs) or 1
        auto_fit_scale = 1.0
        if total_est_need > avail_h * 1.04:
            auto_fit_scale = max(0.76, min(1.0, (avail_h * 1.02) / float(total_est_need)))
        eff_scale = font_scale * auto_fit_scale

        def pt_floor(base_pt, floor=9.0):
            return max(floor, round(float(base_pt) * eff_scale, 1))

        if auto_fit_scale < 0.99:
            row_gap = int(row_gap * max(0.72, auto_fit_scale))
            total_gaps = row_gap * max(0, len(resolved_rows) - 1)
            avail_h = max(1800000, (body_bottom - body_y) - total_gaps)

        fixed_heights = []
        grow_indices = []
        for r_i, rr in enumerate(resolved_rows):
            types = [c['block']['type'] for c in rr['cols']]
            is_banner_only = all(t == 'banner' for t in types)
            if is_banner_only and not rr['grow']:
                txt = rr['cols'][0]['block'].get('_text', '')
                pt = pt_floor(12.0 if len(txt) <= 100 else 10.2)
                ln_cnt = _smart_estimate_lines(txt, safe_w - 340000, pt)
                fh = min(980000, max(440000, int(ln_cnt * pt * 1.45 * 12700 + 190000)))
                fixed_heights.append(fh)
            elif not rr['grow'] and len(resolved_rows) > 1 and all(t in ('hero', 'cards') for t in types) and any(t == 'table' for r2 in resolved_rows for c2 in r2['cols'] for t in [c2['block']['type']]):
                fixed_heights.append(min(1700000, int(avail_h * 0.36)))
            else:
                fixed_heights.append(None)
                grow_indices.append(r_i)

        fixed_sum = sum(h for h in fixed_heights if h is not None)
        rem_for_grow = max(900000, avail_h - fixed_sum)
        if grow_indices:
            grow_need_sum = sum(est_row_needs[gi] for gi in grow_indices) or 1
            alloc_used = 0
            for idx_g, gi in enumerate(grow_indices):
                if idx_g < len(grow_indices) - 1:
                    h_g = max(480000, int(rem_for_grow * (est_row_needs[gi] / grow_need_sum)))
                    fixed_heights[gi] = h_g
                    alloc_used += h_g
                else:
                    fixed_heights[gi] = max(480000, rem_for_grow - alloc_used)
        elif fixed_heights:
            fixed_heights[-1] = max(fixed_heights[-1], avail_h - sum(fixed_heights[:-1]))

        def embed_elastic_asset_img(x, y, cx, cy, asset_name, tint_role='none', fallback_svg=''):
            raw_b = elastic_assets.get(asset_name) if asset_name else None
            is_svg = (asset_name.lower().endswith('.svg') if asset_name else False) or (not raw_b and bool(fallback_svg))
            if not raw_b and fallback_svg:
                raw_b = fallback_svg.encode('utf-8')
            if not raw_b:
                return False
            if is_svg:
                a1 = colors.get('accent1', '2563EB')
                a2 = colors.get('accent2', '0EA5E9')
                dk = colors.get('dk1', '0F172A')
                tinted_svg = tint_svg_bytes(raw_b, a1, accent2_hex=a2, dark_hex=dk)
                png_b = _svg_to_clean_png_bytes(tinted_svg or raw_b, width=720, height=520)
                if not png_b:
                    return False
                embed_picture(x, y, cx, cy, {'bytes': png_b, 'ext': 'png'})
                return True
            ext = 'jpg' if asset_name.lower().endswith(('.jpg', '.jpeg')) else 'png'
            out_b = raw_b
            if ext == 'png' and tint_role in ('accent1', 'accent2', 'dk1', 'lt1'):
                try:
                    out_b = recolor_icon_png_bytes(raw_b, colors.get(tint_role, colors.get('accent1', '2563EB')))
                except Exception:
                    out_b = raw_b
            embed_picture(x, y, cx, cy, {'bytes': out_b, 'ext': ext})
            return True

        def add_accent_bar(skin_obj, x, y, w, h, default_pos, acc_scheme, is_dk):
            abar = (skin_obj or {}).get('accentBar') if isinstance(skin_obj, dict) else None
            pos = abar.get('pos') if isinstance(abar, dict) else default_pos
            if not pos or pos == 'none' or (is_dk and not isinstance(abar, dict)):
                return
            bar_clr_ref = (abar.get('color') if isinstance(abar, dict) else None) or acc_scheme
            if bar_clr_ref == 'auto':
                bar_clr_ref = acc_scheme
            bar_fill = f'<a:solidFill>{_skin_color_xml(bar_clr_ref, acc_scheme)}</a:solidFill>'
            thick_cqw = float(abar.get('thicknessCqw', 0.42)) if isinstance(abar, dict) else 0.42
            thick_emu = max(32000, int(round(thick_cqw * (SLIDE_W_EMU / 100.0))))
            if pos == 'left':
                shapes.append(_smart_sp_box(next_id(), 'SkinAccentLeft', x, y + 55000, thick_emu, max(120000, h - 110000), fill_xml=bar_fill, prst='roundRect', adj=40000))
            elif pos == 'bottom':
                shapes.append(_smart_sp_box(next_id(), 'SkinAccentBot', x, y + h - thick_emu, w, thick_emu, fill_xml=bar_fill, prst='rect'))
            else:
                shapes.append(_smart_sp_box(next_id(), 'SkinAccentTop', x, y, w, thick_emu, fill_xml=bar_fill, prst='rect'))

        block_skins_override = cm.get('blockSkins') if isinstance(cm.get('blockSkins'), dict) else {}

        def _skin_text_clr(skin_obj, default_clr):
            tc = str((skin_obj or {}).get('textColor') or '').strip()
            if not tc or tc == 'auto':
                return default_clr
            if tc.startswith('#') and re.fullmatch(r'#[0-9A-Fa-f]{6}', tc):
                return tc
            return {'dk1': 'dk1', 'lt1': 'lt1', 'accent1': 'accent1', 'accent2': 'accent2', 'muted': 'accent4'}.get(tc, default_clr)

        def _skin_ln_spc(skin_obj, default_spc=122000):
            lh = (skin_obj or {}).get('lineHeight')
            if lh is not None:
                try:
                    return max(100000, min(190000, int(round(float(lh) * 84000))))
                except (TypeError, ValueError):
                    pass
            return default_spc

        def render_block_ooxml(blk, bx, by, bw, bh):
            bt = blk.get('type', 'cards')
            bv = str(blk.get('variant') or '')
            base_skin = blk.get('skin') if isinstance(blk.get('skin'), dict) else {}
            ov_skin = block_skins_override.get(blk.get('id') or '') if isinstance(block_skins_override.get(blk.get('id') or ''), dict) else {}
            bskin = {**base_skin, **ov_skin} if (base_skin or ov_skin) else None
            b_odx, b_ody = _skin_offset_emu(bskin)
            bx += b_odx
            by += b_ody
            if bt == 'banner':
                txt = blk.get('_text', '')
                if not txt:
                    return
                b_align = 'ctr' if (bskin or {}).get('align') == 'center' else 'l'
                b_bold = bool((bskin or {}).get('bold', True))
                b_ln = _skin_ln_spc(bskin, 125000)
                if bv == 'dark':
                    pt = pt_floor((bskin or {}).get('bodyPt') or (11.0 if len(txt) <= 95 else 9.6))
                    shapes.append(_smart_sp_box(
                        next_id(), 'BlockConclusion', bx, by, bw, bh,
                        fill_xml=_skin_fill_xml(bskin, dark_fill),
                        ln_xml=_skin_ln_xml(bskin, '<a:ln><a:noFill/></a:ln>'),
                        prst='roundRect', adj=_skin_adj(bskin, bw, bh, 6500),
                        anchor='ctr', ins=(160000, 160000, 50000, 50000),
                        paragraphs_xml=_smart_para(f'核心结论  |  {txt}', sz_pt=pt, bold=b_bold, clr=_skin_text_clr(bskin, 'lt1'), align=b_align, spc_aft=0, ln_spc=b_ln),
                        effect_xml=_skin_effect_xml(bskin),
                    ))
                else:
                    pt = pt_floor((bskin or {}).get('bodyPt') or (12.0 if len(txt) <= 100 else 10.2))
                    shapes.append(_smart_sp_box(
                        next_id(), 'BlockBanner', bx, by, bw, bh,
                        fill_xml=_skin_fill_xml(bskin, soft_fill),
                        ln_xml=_skin_ln_xml(bskin, accent_ln),
                        prst='roundRect', adj=_skin_adj(bskin, bw, bh, 5500),
                        effect_xml=_skin_effect_xml(bskin),
                    ))
                    add_accent_bar(bskin, bx, by, bw, bh, 'left', 'accent1', False)
                    shapes.append(_smart_sp_box(
                        next_id(), 'BlockBannerText', bx + 140000, by + 25000, max(400000, bw - 220000), max(200000, bh - 50000),
                        anchor='ctr', ins=(30000, 30000, 15000, 15000),
                        paragraphs_xml=_smart_para(txt, sz_pt=pt, bold=b_bold, clr=_skin_text_clr(bskin, 'dk1'), align=b_align, spc_aft=0, ln_spc=b_ln),
                    ))
            elif bt == 'hero':
                hv = blk.get('_heroVal', 'TOP 1')
                hs = blk.get('_heroSub', '')
                hero_grad_default = (
                    '<a:gradFill><a:gsLst>'
                    '<a:gs pos="0"><a:schemeClr val="dk2"/></a:gs>'
                    '<a:gs pos="100000"><a:schemeClr val="accent1"><a:lumMod val="65000"/></a:schemeClr></a:gs>'
                    '</a:gsLst><a:lin ang="9300000" scaled="1"/></a:gradFill>'
                )
                shapes.append(_smart_sp_box(
                    next_id(), 'BlockHeroBg', bx, by, bw, bh,
                    fill_xml=_skin_fill_xml(bskin, hero_grad_default),
                    ln_xml=_skin_ln_xml(bskin, '<a:ln><a:noFill/></a:ln>'),
                    prst='roundRect', adj=_skin_adj(bskin, bw, bh, 5500),
                    effect_xml=_skin_effect_xml(bskin),
                ))
                shapes.append(_smart_sp_box(
                    next_id(), 'BlockHeroBar', bx + 160000, by + 160000, min(460000, max(180000, bw // 4)), 52000,
                    fill_xml='<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>', prst='roundRect', adj=45000,
                ))
                h_align = 'ctr' if (bskin or {}).get('align') == 'center' else 'l'
                h_clr = _skin_text_clr(bskin, 'lt1')
                h_paras = (
                    _smart_para(hv, sz_pt=pt_floor((bskin or {}).get('metricPt') or (26 if len(hv) <= 8 else 18), 14.0), bold=True, clr=h_clr, align=h_align, spc_aft=8000)
                    + (_smart_para(hs, sz_pt=pt_floor((bskin or {}).get('bodyPt') or 10.8), bold=bool((bskin or {}).get('bold', False)), clr=h_clr, alpha=84000, align=h_align, spc_aft=0, ln_spc=_skin_ln_spc(bskin, 128000)) if hs else '')
                )
                shapes.append(_smart_sp_box(
                    next_id(), 'BlockHeroBody', bx + 150000, by + 270000, max(300000, bw - 300000), max(300000, bh - 380000),
                    anchor='t', ins=(20000, 20000, 15000, 15000), paragraphs_xml=h_paras,
                ))
            elif bt == 'photo':
                photo_img = (spec.get('images') or {}).get('photo')
                if photo_img and photo_img.get('bytes'):
                    embed_picture(bx, by, bw, bh, photo_img)
                else:
                    cap = str(blk.get('caption') or '现场实拍 / 产品效果图位\n（可在工作室点击直接替换真实图片）')
                    shapes.append(_smart_sp_box(
                        next_id(), 'BlockPhotoPlaceholder', bx, by, bw, bh,
                        fill_xml=_skin_fill_xml(bskin, soft_fill),
                        ln_xml=_skin_ln_xml(bskin, accent_ln),
                        prst='roundRect', adj=_skin_adj(bskin, bw, bh, 4500),
                        anchor='ctr', ins=(160000, 160000, 120000, 120000),
                        paragraphs_xml=_smart_para(cap, sz_pt=pt_floor(10.5), clr='dk1', alpha=55000, align='ctr', spc_aft=0),
                    ))
            elif bt == 'graphic':
                proj_g = (spec.get('images') or {}).get('graphic')
                embedded = False
                if proj_g and proj_g.get('bytes'):
                    g_ext = str(proj_g.get('ext') or 'png').lower()
                    g_tint = bool(proj_g.get('tint', True))
                    if g_ext == 'svg':
                        raw_g = proj_g['bytes']
                        if g_tint:
                            raw_g = tint_svg_bytes(raw_g, colors.get('accent1', '2563EB'), accent2_hex=colors.get('accent2', '0EA5E9'), dark_hex=colors.get('dk1', '0F172A')) or raw_g
                        png_b = _svg_to_clean_png_bytes(raw_g, width=720, height=520)
                        if png_b:
                            embed_picture(bx, by, bw, bh, {'bytes': png_b, 'ext': 'png'})
                            embedded = True
                    else:
                        out_b = proj_g['bytes']
                        if g_ext == 'png' and g_tint:
                            try:
                                out_b = recolor_icon_png_bytes(out_b, colors.get('accent1', '2563EB'))
                            except Exception:
                                out_b = proj_g['bytes']
                        embed_picture(bx, by, bw, bh, {'bytes': out_b, 'ext': g_ext})
                        embedded = True
                if not embedded:
                    ap = str(blk.get('assetPath') or '')
                    svg_inline = str(blk.get('svgCode') or '')
                    tint_r = 'accent1' if blk.get('tintWithTheme', True) else 'none'
                    embedded = embed_elastic_asset_img(bx, by, bw, bh, ap, tint_role=tint_r, fallback_svg=svg_inline)
                if not embedded:
                    cap = str(blk.get('caption') or '1:1 锁定矢量 / 原图插图区')
                    shapes.append(_smart_sp_box(
                        next_id(), 'BlockGraphicPlaceholder', bx, by, bw, bh,
                        fill_xml=_skin_fill_xml(bskin, soft_fill),
                        ln_xml=_skin_ln_xml(bskin, accent_ln),
                        prst='roundRect', adj=_skin_adj(bskin, bw, bh, 5000),
                        anchor='ctr', ins=(140000, 140000, 100000, 100000),
                        paragraphs_xml=_smart_para(cap, sz_pt=pt_floor(10.5), clr='dk1', alpha=60000, align='ctr', spc_aft=0),
                    ))
            elif bt == 'table':
                th = blk.get('_headers') or []
                tr = blk.get('_rows') or []
                if th:
                    shapes.append(_smart_table_xml(next_id(), bx, by, bw, bh, th, tr))
            elif bt == 'steps':
                s_its = blk.get('_items') or []
                sn = max(1, len(s_its))
                sgap = int(110000 * max(0.75, auto_fit_scale))
                sh_avail = max(400000, bh - sgap * max(0, sn - 1))
                weights = [max(2.0, 1.2 + _smart_estimate_lines(it['desc'], max(600000, bw - 560000), 10.2)) for it in s_its]
                tw = sum(weights) or 1.0
                sy = by
                is_band = bv == 'h-band'
                for idx_s, it in enumerate(s_its):
                    sh_i = int(sh_avail * (weights[idx_s] / tw)) if idx_s < sn - 1 else max(380000, by + bh - sy)
                    acc = resolve_item_acc(it, idx_s)
                    item_ov_sk = block_skins_override.get(f"item:{blk.get('id') or ''}:{idx_s}") or {}
                    it_skin = {**(bskin or {}), **(it.get('skin') or {}), **(item_ov_sk if isinstance(item_ov_sk, dict) else {})} or None
                    is_dk = it.get('tone') == 'dark'
                    st_dx, st_dy = _skin_offset_emu(item_ov_sk)
                    sbx, ssy = bx + st_dx, sy + st_dy
                    shapes.append(_smart_sp_box(
                        next_id(), f'StepCard{idx_s + 1}', sbx, ssy, bw, sh_i,
                        fill_xml=_skin_fill_xml(it_skin, dark_fill if is_dk else card_fill),
                        ln_xml=_skin_ln_xml(it_skin, card_ln),
                        prst='roundRect', adj=_skin_adj(it_skin, bw, sh_i, 5500),
                        effect_xml=_skin_effect_xml(it_skin),
                    ))
                    if is_band:
                        badge_w = int(bw * 0.25)
                        shapes.append(_smart_sp_box(
                            next_id(), f'StepBand{idx_s + 1}', sbx, ssy, badge_w, sh_i,
                            fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=5500,
                            anchor='ctr', ins=(80000, 80000, 40000, 40000),
                            paragraphs_xml=_smart_para(it['title'], sz_pt=pt_floor((it_skin or {}).get('titlePt') or 11.5), bold=True, clr='lt1', spc_aft=2500)
                            + (_smart_para(it['metric'], sz_pt=pt_floor(9.5), clr='lt1', alpha=88000, spc_aft=0) if it['metric'] else ''),
                        ))
                        shapes.append(_smart_sp_box(
                            next_id(), f'StepBandDesc{idx_s + 1}', sbx + badge_w + 110000, ssy + 25000, max(300000, bw - badge_w - 180000), max(260000, sh_i - 50000),
                            anchor='ctr', ins=(30000, 30000, 15000, 15000),
                            paragraphs_xml=_smart_para(it['desc'] or it['title'], sz_pt=pt_floor((it_skin or {}).get('bodyPt') or 10.4), clr='dk1', alpha=84000, spc_aft=0, ln_spc=122000),
                        ))
                    else:
                        if bv == 'left-bar' or (it_skin and it_skin.get('accentBar')):
                            add_accent_bar(it_skin, sbx, ssy, bw, sh_i, 'left' if bv == 'left-bar' else 'none', acc, is_dk)
                        icon_sz = min(360000, max(220000, sh_i - 80000))
                        drew_icon = False
                        if it.get('iconAsset'):
                            drew_icon = embed_elastic_asset_img(
                                sbx + 110000, ssy + max(30000, (sh_i - icon_sz) // 2), icon_sz, icon_sz,
                                it['iconAsset'], tint_role=it.get('iconTint', 'accent1'),
                            )
                        if not drew_icon:
                            shapes.append(_smart_sp_box(
                                next_id(), f'StepNum{idx_s + 1}', sbx + 110000, ssy + max(30000, (sh_i - 360000) // 2), 380000, min(360000, max(220000, sh_i - 60000)),
                                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=22000,
                                anchor='ctr', ins=(15000, 15000, 10000, 10000),
                                paragraphs_xml=_smart_para(f'0{idx_s + 1}', sz_pt=pt_floor(11.0), bold=True, clr='lt1', align='ctr', spc_aft=0),
                            ))
                        ttl = f"{it['title']}  ·  {it['metric']}" if it['metric'] else it['title']
                        txt_clr = 'lt1' if is_dk else 'dk1'
                        shapes.append(_smart_sp_box(
                            next_id(), f'StepTxt{idx_s + 1}', sbx + 560000, ssy + 25000, max(300000, bw - 640000), max(260000, sh_i - 50000),
                            anchor='ctr', ins=(20000, 20000, 10000, 10000),
                            paragraphs_xml=_smart_para(ttl, sz_pt=pt_floor((it_skin or {}).get('titlePt') or 11.5), bold=True, clr=txt_clr, spc_aft=2500)
                            + (_smart_para(it['desc'], sz_pt=pt_floor((it_skin or {}).get('bodyPt') or 9.8), clr=txt_clr, alpha=84000 if is_dk else 80000, spc_aft=0, ln_spc=120000) if it['desc'] else ''),
                        ))
                    sy += sh_i + sgap
            else:
                # cards or swot
                c_its = (blk.get('_items') or [])[:6]
                is_swot = bt == 'swot'
                cols_n = 2 if (is_swot or bv == 'grid-2') else max(1, min(5, int(blk.get('columns') or len(c_its) or 3)))
                if cols_n > len(c_its) and not is_swot:
                    cols_n = max(1, len(c_its))
                rows_n = max(1, (len(c_its) + cols_n - 1) // cols_n)
                conn = str((bskin or {}).get('connector') or 'none')
                has_conn = conn in ('arrow', 'chevron', 'line') and rows_n == 1 and cols_n >= 2
                gx = 240000 if has_conn else (140000 if cols_n <= 3 else 100000)
                gy = int(130000 * max(0.75, auto_fit_scale))
                cw_i = (bw - gx * max(0, cols_n - 1)) // cols_n
                ch_i = (bh - gy * max(0, rows_n - 1)) // rows_n
                eff_var = bv if bv in ('top-bar', 'left-bar', 'soft', 'minimal') else card_variant
                swot_tags = [('S · 优势', 'accent1'), ('W · 短板', 'accent4'), ('O · 机会', 'accent2'), ('T · 威胁', 'dk2')]
                for idx_c, it in enumerate(c_its):
                    ri = idx_c // cols_n
                    ci = idx_c % cols_n
                    item_ov_sk = block_skins_override.get(f"item:{blk.get('id') or ''}:{idx_c}") or {}
                    c_dx, c_dy = _skin_offset_emu(item_ov_sk)
                    cx_p = bx + ci * (cw_i + gx) + c_dx
                    cy_p = by + ri * (ch_i + gy) + c_dy
                    it_skin = {**(bskin or {}), **(it.get('skin') or {}), **(item_ov_sk if isinstance(item_ov_sk, dict) else {})} or None
                    is_dk = it.get('tone') == 'dark' or (it_skin or {}).get('bg') in ('dark', 'dk2', 'accent1')
                    acc = swot_tags[idx_c % 4][1] if (is_swot and it.get('tone') in ('', 'auto')) else resolve_item_acc(it, idx_c)
                    c_bg_default = dark_fill if is_dk else (soft_fill if eff_var == 'soft' else card_fill)
                    shapes.append(_smart_sp_box(
                        next_id(), f'BlkCard{idx_c + 1}', cx_p, cy_p, cw_i, ch_i,
                        fill_xml=_skin_fill_xml(it_skin, c_bg_default),
                        ln_xml=_skin_ln_xml(it_skin, card_ln),
                        prst='roundRect', adj=_skin_adj(it_skin, cw_i, ch_i, 5000),
                        effect_xml=_skin_effect_xml(it_skin),
                    ))
                    def_bar_pos = 'none' if eff_var == 'minimal' else ('left' if eff_var == 'left-bar' else 'top')
                    add_accent_bar(it_skin, cx_p, cy_p, cw_i, ch_i, def_bar_pos, acc, is_dk)

                    b_txt = swot_tags[idx_c % 4][0] if is_swot else f'0{idx_c + 1}'
                    b_w = 1150000 if is_swot else 420000
                    drew_ic = False
                    if it.get('iconAsset'):
                        drew_ic = embed_elastic_asset_img(
                            cx_p + 125000, cy_p + 110000, 320000, 320000,
                            it['iconAsset'], tint_role=it.get('iconTint', 'lt1' if is_dk else 'accent1'),
                        )
                    badge_st = (it_skin or {}).get('badgeStyle') or 'pill'
                    if not drew_ic and badge_st != 'none':
                        shapes.append(_smart_sp_box(
                            next_id(), f'BlkTag{idx_c + 1}', cx_p + 125000, cy_p + 115000, min(b_w, max(300000, cw_i - 250000)), 270000,
                            fill_xml=f'<a:solidFill><a:schemeClr val="{"accent2" if is_dk else acc}"/></a:solidFill>',
                            prst='ellipse' if badge_st == 'circle' else 'roundRect',
                            adj=22000,
                            anchor='ctr', ins=(20000, 20000, 10000, 10000),
                            paragraphs_xml=_smart_para(b_txt, sz_pt=pt_floor(9.6), bold=True, clr='lt1', align='ctr', spc_aft=0),
                        ))
                    txt_align = 'ctr' if (it_skin or {}).get('align') == 'center' else 'l'
                    t_pt = pt_floor((it_skin or {}).get('titlePt') or (12.5 if cols_n <= 3 else 11.0))
                    m_pt = pt_floor((it_skin or {}).get('metricPt') or 10.2)
                    b_pt = pt_floor((it_skin or {}).get('bodyPt') or (10.2 if cols_n <= 3 else 9.0))
                    c_paras = _smart_para(it['title'], sz_pt=t_pt, bold=True, clr='lt1' if is_dk else 'dk1', align=txt_align, spc_aft=3500)
                    if it['metric']:
                        c_paras += _smart_para(it['metric'], sz_pt=m_pt, bold=True, clr='lt1' if is_dk else acc, align=txt_align, spc_aft=3500)
                    if it['desc']:
                        c_paras += _smart_para(it['desc'], sz_pt=b_pt, clr='lt1' if is_dk else 'dk1', alpha=85000 if is_dk else 80000, align=txt_align, spc_aft=0, ln_spc=122000)
                    top_off = 460000 if (drew_ic or badge_st != 'none') else 150000
                    shapes.append(_smart_sp_box(
                        next_id(), f'BlkBody{idx_c + 1}', cx_p + 125000, cy_p + top_off, max(300000, cw_i - 250000), max(300000, ch_i - top_off - 80000),
                        anchor='t', ins=(10000, 10000, 10000, 10000), paragraphs_xml=c_paras,
                    ))
                    # Native OOXML connector arrow/chevron between adjacent horizontal cards!
                    if has_conn and ci < cols_n - 1:
                        conn_w = int(gx * 0.62)
                        conn_h = 220000 if conn != 'line' else 28000
                        conn_x = cx_p + cw_i + (gx - conn_w) // 2
                        conn_y = cy_p + (ch_i - conn_h) // 2
                        c_prst = 'chevron' if conn == 'chevron' else ('rect' if conn == 'line' else 'rightArrow')
                        shapes.append(_smart_sp_box(
                            next_id(), f'BlkConn{idx_c + 1}', conn_x, conn_y, conn_w, conn_h,
                            fill_xml='<a:solidFill><a:schemeClr val="accent1"><a:alpha val="65000"/></a:schemeClr></a:solidFill>',
                            prst=c_prst,
                        ))

        cur_y = body_y
        for r_i, rr in enumerate(resolved_rows):
            rh = fixed_heights[r_i]
            cols_r = rr['cols']
            total_w = sum(c['weight'] for c in cols_r) or 1.0
            usable_w = safe_w - col_gap * max(0, len(cols_r) - 1)
            cx_cur = safe_x
            for c_i, cc in enumerate(cols_r):
                cw = int(usable_w * (cc['weight'] / total_w)) if c_i < len(cols_r) - 1 else (safe_x + safe_w - cx_cur)
                render_block_ooxml(cc['block'], cx_cur, cur_y, max(600000, cw), max(360000, rh))
                cx_cur += cw + col_gap
            cur_y += rh + row_gap

    elif preset == 'split-left-hero':
        cur_y = add_headline_banner(body_y, max_h=820000)
        rem_h = max(2400000, body_bottom - cur_y)
        gap = 180000
        left_w = int(safe_w * (split_ratio if split_ratio is not None else 0.34))
        right_x = safe_x + left_w + gap
        right_w = safe_w - left_w - gap

        # Left dark strategy hero card
        shapes.append(_smart_sp_box(
            next_id(), 'HeroCardBg', safe_x, cur_y, left_w, rem_h,
            fill_xml=dark_fill, prst='roundRect', adj=5500,
        ))
        shapes.append(_smart_sp_box(
            next_id(), 'HeroCardAccent', safe_x + 180000, cur_y + 180000, 480000, 54000,
            fill_xml='<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>', prst='roundRect', adj=45000,
        ))
        hero_paras = (
            _smart_para(hero_val or (items[0]['metric'] if items and items[0]['metric'] else title[:8]), sz_pt=28 if len(hero_val or '') <= 8 else 20, bold=True, clr='lt1', spc_aft=10000)
            + _smart_para(hero_sub or (headline[:52] if headline else '核心战略抓手与业务闭环'), sz_pt=11.5, bold=False, clr='lt1', alpha=82000, spc_aft=12000, ln_spc=132000)
        )
        shapes.append(_smart_sp_box(
            next_id(), 'HeroCardBody', safe_x + 160000, cur_y + 300000, left_w - 320000, rem_h - 460000,
            anchor='t', ins=(20000, 20000, 20000, 20000), paragraphs_xml=hero_paras,
        ))

        # Right elastic stacked rows (weighted by text lines so long copy gets extra room)
        row_items = items[:6]
        n = len(row_items)
        row_gap = 120000
        usable_h = rem_h - row_gap * max(0, n - 1)
        weights = [max(2.0, 1.4 + _smart_estimate_lines(it['desc'], right_w - 320000, 10.5)) for it in row_items]
        total_w = sum(weights) or 1.0
        ry = cur_y
        for idx, it in enumerate(row_items):
            rh = int(usable_h * (weights[idx] / total_w)) if idx < n - 1 else (cur_y + rem_h - ry)
            rh = max(460000, rh)
            acc = 'accent1' if idx % 2 == 0 else 'accent2'
            shapes.append(_smart_sp_box(
                next_id(), f'RowCard{idx + 1}', right_x, ry, right_w, rh,
                fill_xml=card_fill, ln_xml=card_ln, prst='roundRect', adj=5500,
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'RowBar{idx + 1}', right_x, ry + 70000, 62000, max(160000, rh - 140000),
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=40000,
            ))
            hdr_line = f"{it['title']}    {it['metric']}" if it['metric'] else it['title']
            d_pt = 10.5 if len(it['desc']) <= 85 else 9.2
            row_paras = (
                _smart_para(hdr_line, sz_pt=12.0, bold=True, clr='dk1', spc_aft=4000)
                + (_smart_para(it['desc'], sz_pt=d_pt, clr='dk1', alpha=78000, spc_aft=0, ln_spc=122000) if it['desc'] else '')
            )
            shapes.append(_smart_sp_box(
                next_id(), f'RowText{idx + 1}', right_x + 140000, ry + 35000, right_w - 220000, max(300000, rh - 70000),
                anchor='ctr', ins=(30000, 30000, 20000, 20000), paragraphs_xml=row_paras,
            ))
            ry += rh + row_gap

    elif preset == 'h-bands':
        cur_y = add_headline_banner(body_y, max_h=800000)
        rem_h = max(2400000, body_bottom - cur_y)
        band_items = items[:6]
        n = len(band_items)
        gap = 130000
        usable_h = rem_h - gap * max(0, n - 1)
        badge_w = int(safe_w * 0.24)
        desc_w = safe_w - badge_w - 240000
        weights = [max(2.0, 1.2 + _smart_estimate_lines(it['desc'], desc_w, 11.0)) for it in band_items]
        total_w = sum(weights) or 1.0
        ry = cur_y
        for idx, it in enumerate(band_items):
            rh = int(usable_h * (weights[idx] / total_w)) if idx < n - 1 else (cur_y + rem_h - ry)
            rh = max(480000, rh)
            acc = 'accent1' if idx % 2 == 0 else 'accent2'
            shapes.append(_smart_sp_box(
                next_id(), f'BandBg{idx + 1}', safe_x, ry, safe_w, rh,
                fill_xml=card_fill, ln_xml=card_ln, prst='roundRect', adj=5500,
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'BandBadge{idx + 1}', safe_x, ry, badge_w, rh,
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=5500,
                anchor='ctr', ins=(100000, 100000, 50000, 50000),
                paragraphs_xml=(
                    _smart_para(it['title'], sz_pt=12.5, bold=True, clr='lt1', spc_aft=3000)
                    + (_smart_para(it['metric'], sz_pt=10.0, bold=False, clr='lt1', alpha=88000, spc_aft=0) if it['metric'] else '')
                ),
            ))
            d_pt = 11.0 if len(it['desc']) <= 110 else 9.6
            shapes.append(_smart_sp_box(
                next_id(), f'BandDesc{idx + 1}', safe_x + badge_w + 130000, ry + 30000, desc_w, max(320000, rh - 60000),
                anchor='ctr', ins=(40000, 40000, 20000, 20000),
                paragraphs_xml=_smart_para(it['desc'] or it['title'], sz_pt=d_pt, clr='dk1', alpha=84000, spc_aft=0, ln_spc=125000),
            ))
            ry += rh + gap

    elif preset in ('numbered-2x2', 'swot-4'):
        eff_bottom = add_bottom_conclusion(headline, body_bottom, h_bar=500000)
        rem_h = max(2400000, eff_bottom - body_y)
        grid_items = items[:6]
        cols = 2
        rows_cnt = max(1, (len(grid_items) + 1) // 2)
        gap_x = 180000
        gap_y = 160000
        cw = (safe_w - gap_x) // cols
        ch = (rem_h - gap_y * max(0, rows_cnt - 1)) // rows_cnt
        swot_tags = [
            ('S · 内部优势', 'accent1'),
            ('W · 内部短板', 'accent4'),
            ('O · 外部机会', 'accent2'),
            ('T · 外部威胁', 'dk2'),
        ]
        for idx, it in enumerate(grid_items):
            r = idx // cols
            c = idx % cols
            cx_pos = safe_x + c * (cw + gap_x)
            cy_pos = body_y + r * (ch + gap_y)
            acc = swot_tags[idx % 4][1] if preset == 'swot-4' else ('accent1' if idx % 2 == 0 else 'accent2')
            badge_txt = swot_tags[idx % 4][0] if preset == 'swot-4' else f'0{idx + 1}'
            shapes.append(_smart_sp_box(
                next_id(), f'GridCard{idx + 1}', cx_pos, cy_pos, cw, ch,
                fill_xml=card_fill, ln_xml=card_ln, prst='roundRect', adj=5500,
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'GridTopBar{idx + 1}', cx_pos, cy_pos, cw, 56000,
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='rect',
            ))
            badge_w = 1350000 if preset == 'swot-4' else 480000
            shapes.append(_smart_sp_box(
                next_id(), f'GridBadge{idx + 1}', cx_pos + 150000, cy_pos + 140000, badge_w, 300000,
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=22000,
                anchor='ctr', ins=(40000, 40000, 15000, 15000),
                paragraphs_xml=_smart_para(badge_txt, sz_pt=10.0, bold=True, clr='lt1', align='ctr', spc_aft=0),
            ))
            title_x = cx_pos + 150000 + badge_w + 100000
            title_w = cw - (title_x - cx_pos) - 140000
            shapes.append(_smart_sp_box(
                next_id(), f'GridTitle{idx + 1}', title_x, cy_pos + 130000, max(800000, title_w), 320000,
                anchor='ctr', ins=(0, 0, 0, 0),
                paragraphs_xml=_smart_para(it['title'], sz_pt=13.0, bold=True, clr='dk1', spc_aft=0),
            ))
            desc_h = max(450000, ch - 520000 - (340000 if it['metric'] else 110000))
            d_pt = 10.5 if len(it['desc']) <= 105 else 9.2
            shapes.append(_smart_sp_box(
                next_id(), f'GridDesc{idx + 1}', cx_pos + 150000, cy_pos + 490000, cw - 300000, desc_h,
                anchor='t', ins=(10000, 10000, 10000, 10000),
                paragraphs_xml=_smart_para(it['desc'], sz_pt=d_pt, clr='dk1', alpha=80000, spc_aft=0, ln_spc=125000),
            ))
            if it['metric']:
                shapes.append(_smart_sp_box(
                    next_id(), f'GridMetric{idx + 1}', cx_pos + 150000, cy_pos + ch - 350000, cw - 300000, 260000,
                    fill_xml=soft_fill, prst='roundRect', adj=18000, anchor='ctr', ins=(80000, 80000, 15000, 15000),
                    paragraphs_xml=_smart_para(it['metric'], sz_pt=9.8, bold=True, clr=acc, spc_aft=0),
                ))

    elif preset == 'process-photo':
        cur_y = add_headline_banner(body_y, max_h=1150000)
        rem_h = max(2300000, body_bottom - cur_y)
        gap = 200000
        left_w = int(safe_w * (split_ratio if split_ratio is not None else 0.56))
        right_x = safe_x + left_w + gap
        right_w = safe_w - left_w - gap

        stage_items = items[:5]
        n = len(stage_items)
        s_gap = 120000
        usable_h = rem_h - s_gap * max(0, n - 1)
        weights = [max(2.0, 1.3 + _smart_estimate_lines(it['desc'], left_w - 420000, 10.5)) for it in stage_items]
        total_w = sum(weights) or 1.0
        sy = cur_y
        for idx, it in enumerate(stage_items):
            sh = int(usable_h * (weights[idx] / total_w)) if idx < n - 1 else (cur_y + rem_h - sy)
            sh = max(500000, sh)
            acc = 'accent1' if idx % 2 == 0 else 'accent2'
            shapes.append(_smart_sp_box(
                next_id(), f'StageCard{idx + 1}', safe_x, sy, left_w, sh,
                fill_xml=card_fill, ln_xml=card_ln, prst='roundRect', adj=5500,
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'StageBadge{idx + 1}', safe_x + 120000, sy + (sh - 400000) // 2, 420000, 400000,
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=22000,
                anchor='ctr', ins=(20000, 20000, 10000, 10000),
                paragraphs_xml=_smart_para(f'0{idx + 1}', sz_pt=12.0, bold=True, clr='lt1', align='ctr', spc_aft=0),
            ))
            ttl_line = f"{it['title']}  ·  {it['metric']}" if it['metric'] else it['title']
            d_pt = 10.2 if len(it['desc']) <= 85 else 9.0
            shapes.append(_smart_sp_box(
                next_id(), f'StageBody{idx + 1}', safe_x + 620000, sy + 35000, left_w - 720000, max(340000, sh - 70000),
                anchor='ctr', ins=(20000, 20000, 15000, 15000),
                paragraphs_xml=(
                    _smart_para(ttl_line, sz_pt=12.0, bold=True, clr='dk1', spc_aft=3000)
                    + (_smart_para(it['desc'], sz_pt=d_pt, clr='dk1', alpha=80000, spc_aft=0, ln_spc=122000) if it['desc'] else '')
                ),
            ))
            sy += sh + s_gap

        # Right photo card
        photo_img = (spec.get('images') or {}).get('photo')
        if photo_img and photo_img.get('bytes'):
            embed_picture(right_x, cur_y, right_w, rem_h, photo_img)
        else:
            shapes.append(_smart_sp_box(
                next_id(), 'PhotoPlaceholder', right_x, cur_y, right_w, rem_h,
                fill_xml=soft_fill, ln_xml=accent_ln, prst='roundRect', adj=4500,
                anchor='ctr', ins=(200000, 200000, 200000, 200000),
                paragraphs_xml=_smart_para('现场实拍 / 产品效果图位\n（可在工作室点击直接替换真实图片）', sz_pt=11.0, bold=False, clr='dk1', alpha=55000, align='ctr', spc_aft=0),
            ))

    elif preset == 'kpi-table':
        cur_y = add_headline_banner(body_y, max_h=720000)
        kpi_items = items[:4]
        kpi_h = 1180000
        gap = 150000
        kw = (safe_w - gap * max(0, len(kpi_items) - 1)) // max(1, len(kpi_items))
        for idx, it in enumerate(kpi_items):
            kx = safe_x + idx * (kw + gap)
            acc = 'accent1' if idx % 2 == 0 else 'accent2'
            shapes.append(_smart_sp_box(
                next_id(), f'KpiCard{idx + 1}', kx, cur_y, kw, kpi_h,
                fill_xml=card_fill, ln_xml=card_ln, prst='roundRect', adj=5500,
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'KpiTop{idx + 1}', kx, cur_y, kw, 52000,
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='rect',
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'KpiText{idx + 1}', kx + 110000, cur_y + 90000, kw - 220000, kpi_h - 150000,
                anchor='ctr', ins=(20000, 20000, 15000, 15000),
                paragraphs_xml=(
                    _smart_para(it['title'], sz_pt=10.5, bold=True, clr='dk1', alpha=68000, spc_aft=2500)
                    + _smart_para(it['metric'] or '—', sz_pt=18.0 if len(it['metric'] or '') <= 10 else 13.5, bold=True, clr=acc, spc_aft=2500)
                    + (_smart_para(it['desc'], sz_pt=9.2, clr='dk1', alpha=72000, spc_aft=0) if it['desc'] else '')
                ),
            ))
        tbl_y = cur_y + kpi_h + 180000
        tbl_h = max(1400000, body_bottom - tbl_y)
        if t_headers:
            shapes.append(_smart_table_xml(next_id(), safe_x, tbl_y, safe_w, tbl_h, t_headers, t_rows))

    elif preset == 'hero-kpi-left':
        top_h = 1850000
        gap = 160000
        hero_w = int(safe_w * (split_ratio if split_ratio is not None else 0.30))
        shapes.append(_smart_sp_box(
            next_id(), 'HeroLeftCard', safe_x, body_y, hero_w, top_h,
            fill_xml=dark_fill, prst='roundRect', adj=5500, anchor='ctr', ins=(150000, 150000, 100000, 100000),
            paragraphs_xml=(
                _smart_para(hero_val or '¥120亿+', sz_pt=26, bold=True, clr='lt1', spc_aft=6000)
                + _smart_para(hero_sub or headline or '核心目标与规模测算', sz_pt=10.5, clr='lt1', alpha=82000, spc_aft=0, ln_spc=125000)
            ),
        ))
        mile_items = items[:3]
        mx0 = safe_x + hero_w + gap
        mw_total = safe_w - hero_w - gap
        mw = (mw_total - gap * max(0, len(mile_items) - 1)) // max(1, len(mile_items))
        for idx, it in enumerate(mile_items):
            mx = mx0 + idx * (mw + gap)
            acc = 'accent1' if idx % 2 == 0 else 'accent2'
            shapes.append(_smart_sp_box(
                next_id(), f'MileCard{idx + 1}', mx, body_y, mw, top_h,
                fill_xml=card_fill, ln_xml=card_ln, prst='roundRect', adj=5500,
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'MileBar{idx + 1}', mx, body_y, mw, 56000,
                fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='rect',
            ))
            shapes.append(_smart_sp_box(
                next_id(), f'MileText{idx + 1}', mx + 110000, body_y + 110000, mw - 220000, top_h - 190000,
                anchor='t', ins=(20000, 20000, 15000, 15000),
                paragraphs_xml=(
                    _smart_para(it['title'], sz_pt=11.0, bold=True, clr='dk1', alpha=72000, spc_aft=4000)
                    + _smart_para(it['metric'] or '—', sz_pt=17.0, bold=True, clr=acc, spc_aft=5000)
                    + (_smart_para(it['desc'], sz_pt=9.6, clr='dk1', alpha=78000, spc_aft=0, ln_spc=122000) if it['desc'] else '')
                ),
            ))
        tbl_y = body_y + top_h + 180000
        tbl_h = max(1400000, body_bottom - tbl_y)
        if t_headers:
            shapes.append(_smart_table_xml(next_id(), safe_x, tbl_y, safe_w, tbl_h, t_headers, t_rows))

    else:
        # Default: three-cols (elastic 2~5 pillar cards)
        cur_y = add_headline_banner(body_y, max_h=920000)
        grid_top = cur_y
        col_items = items[:6]
        n = len(col_items)
        columns = min(3, max(1, n))
        gap = 120000
        row_count = max(1, (n + columns - 1) // columns)
        card_width = (safe_w - gap * (columns - 1)) // columns
        card_height = (body_bottom - grid_top - gap * (row_count - 1)) // row_count
        list_start = len(shapes)
        group_dx, group_dy = _skin_offset_emu(block_styles.get('b_cols'))
        for idx, it in enumerate(col_items):
            key = f'item:b_cols:{idx}'
            if (cm.get('hiddenBlocks') or {}).get(key):
                continue
            start = len(shapes)
            card_style = block_styles.get(key) or {}
            dx, dy = _skin_offset_emu(card_style)
            cx_pos = safe_x + (idx % columns) * (card_width + gap) + group_dx + dx
            cur_y = grid_top + (idx // columns) * (card_height + gap) + group_dy + dy
            cw = int(SLIDE_W_EMU * float(card_style['widthPct']) / 100) if card_style.get('widthPct') else card_width
            rem_h = int(SLIDE_H_EMU * float(card_style['heightPct']) / 100) if card_style.get('heightPct') else card_height
            acc = resolve_item_acc(it, idx)
            is_dark_card = it.get('tone') == 'dark'
            shapes.append(_smart_sp_box(
                next_id(), f'ColCard{idx + 1}', cx_pos, cur_y, cw, rem_h,
                fill_xml=dark_fill if is_dark_card else card_fill, ln_xml=card_ln, prst='roundRect', adj=5000,
            ))
            if card_variant != 'minimal' and not is_dark_card:
                if card_variant == 'left-bar':
                    shapes.append(_smart_sp_box(
                        next_id(), f'ColLeftBar{idx + 1}', cx_pos, cur_y + 80000, 60000, max(200000, rem_h - 160000),
                        fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='roundRect', adj=40000,
                    ))
                else:
                    shapes.append(_smart_sp_box(
                        next_id(), f'ColTopBar{idx + 1}', cx_pos, cur_y, cw, 64000,
                        fill_xml=f'<a:solidFill><a:schemeClr val="{acc}"/></a:solidFill>', prst='rect',
                    ))
            shapes.append(_smart_sp_box(
                next_id(), f'ColNum{idx + 1}', cx_pos + 140000, cur_y + 160000, 460000, 310000,
                fill_xml=f'<a:solidFill><a:schemeClr val="{"accent2" if is_dark_card else acc}"/></a:solidFill>', prst='roundRect', adj=22000,
                anchor='ctr', ins=(20000, 20000, 10000, 10000),
                paragraphs_xml=_smart_para(f'0{idx + 1}', sz_pt=11.0 * font_scale, bold=True, clr='lt1', align='ctr', spc_aft=0),
            ))
            body_top = cur_y + 540000
            if it['metric'] and not (cm.get('hiddenBlocks') or {}).get(f'sub:b_cols:{idx}:metric'):
                sub_start = len(shapes)
                mdx, mdy = _skin_offset_emu(block_styles.get(f'sub:b_cols:{idx}:metric'))
                shapes.append(_smart_sp_box(
                    next_id(), f'ColMetric{idx + 1}', cx_pos + 140000 + mdx, cur_y + 530000 + mdy, cw - 280000, 290000,
                    fill_xml='<a:solidFill><a:schemeClr val="lt1"><a:alpha val="16000"/></a:schemeClr></a:solidFill>' if is_dark_card else soft_fill,
                    prst='roundRect', adj=18000, anchor='ctr', ins=(70000, 70000, 15000, 15000),
                    paragraphs_xml=matching_runs(it.get('metricRuns'), it['metric'], def_pt=10.5 * font_scale, def_bold=True, def_clr='lt1' if is_dark_card else acc),
                ))
                track(f'sub:b_cols:{idx}:metric', sub_start)
                body_top = cur_y + 880000
            title_h = 460000
            t_pt = (14.0 if n <= 3 else 12.2) * font_scale
            sub_start = len(shapes)
            tdx, tdy = _skin_offset_emu(block_styles.get(f'sub:b_cols:{idx}:title'))
            title_text = '' if (cm.get('hiddenBlocks') or {}).get(f'sub:b_cols:{idx}:title') else it['title']
            shapes.append(_smart_sp_box(
                next_id(), f'ColTitle{idx + 1}', cx_pos + 140000 + tdx, body_top + tdy, cw - 280000, title_h,
                anchor='t', ins=(10000, 10000, 10000, 10000),
                paragraphs_xml=matching_runs(it.get('titleRuns'), title_text, def_pt=t_pt, def_bold=True, def_clr='lt1' if is_dark_card else 'dk1'),
            ))
            track(f'sub:b_cols:{idx}:title', sub_start)
            d_pt = (11.0 if (n <= 3 and len(it['desc']) <= 110) else (9.6 if len(it['desc']) <= 180 else 8.8)) * font_scale
            desc_y = body_top + title_h + 40000
            sub_start = len(shapes)
            ddx, ddy = _skin_offset_emu(block_styles.get(f'sub:b_cols:{idx}:desc'))
            desc_text = '' if (cm.get('hiddenBlocks') or {}).get(f'sub:b_cols:{idx}:desc') else it['desc']
            shapes.append(_smart_sp_box(
                next_id(), f'ColDesc{idx + 1}', cx_pos + 140000 + ddx, desc_y + ddy, cw - 280000, max(200000, cur_y + rem_h - desc_y - 120000),
                anchor='t', ins=(10000, 10000, 10000, 10000),
                paragraphs_xml=matching_runs(it.get('descRuns'), desc_text, def_pt=d_pt, def_clr='lt1' if is_dark_card else 'dk1'),
            ))
            track(f'sub:b_cols:{idx}:desc', sub_start)
            track(key, start)
        track('b_cols', list_start)

    # Free-Floating Overlay Layer (自由浮层三件套: text / pill / image) rendered 1:1 on top of slide
    raw_free_items = cm.get('freeItems') if isinstance(cm.get('freeItems'), list) else []
    if raw_free_items:
        free_imgs_map = spec.get('images') if isinstance(spec.get('images'), dict) else {}
        sorted_free = sorted(
            [fi for fi in raw_free_items if isinstance(fi, dict) and fi.get('id')],
            key=lambda x: float(x.get('zIndex') or 10),
        )
        for fi in sorted_free:
            fid = str(fi.get('id') or '')
            start = len(shapes)
            fkind = str(fi.get('kind') or 'text')
            try:
                xp = max(-100.0, min(200.0, float(fi.get('xPct') or 0.0)))
                yp = max(-100.0, min(200.0, float(fi.get('yPct') or 0.0)))
                wp = max(0.25, min(100.0, float(fi.get('wPct') or 32.0)))
            except Exception:
                continue
            fx = int(round(SLIDE_W_EMU * xp / 100.0))
            fy = int(round(SLIDE_H_EMU * yp / 100.0))
            fw = max(12700, int(round(SLIDE_W_EMU * wp / 100.0)))

            if fkind == 'image':
                img_entry = free_imgs_map.get(f'free:{fid}')
                if img_entry and img_entry.get('bytes'):
                    try:
                        hp = max(0.25, min(100.0, float(fi.get('hPct') or 36.0)))
                    except Exception:
                        hp = 36.0
                    fh = max(12700, int(round(SLIDE_H_EMU * hp / 100.0)))
                    embed_picture(fx, fy, fw, fh, img_entry, object_fit=fi.get('fit') or 'contain', crop=fi.get('crop'), rotation=fi.get('rotation'))
                    track(f'free:{fid}', start)
                continue

            if fkind == 'table':
                raw_cells = fi.get('cells')
                if isinstance(raw_cells, list) and raw_cells and isinstance(raw_cells[0], list) and raw_cells[0]:
                    cells = [row[:12] for row in raw_cells[:20] if isinstance(row, list)]
                    fh = max(12700, int(SLIDE_H_EMU * float(fi.get('hPct') or 24) / 100))
                    shapes.append(_smart_table_xml(next_id(), fx, fy, fw, fh, cells[0], cells[1:], body_pt=13, plain=True))
                    track(f'free:{fid}', start)
                continue
            if fkind == 'line':
                fh = max(12700, int(SLIDE_H_EMU * float(fi.get('hPct') or 2) / 100))
                style = fi.get('skin') or {}
                color = _skin_color_xml(style.get('borderColor'), 'accent1')
                ln = f'<a:ln w="{int(float(style.get("borderWidthPx") or 2) * 9525)}"><a:solidFill>{color}</a:solidFill></a:ln>'
                shapes.append(_smart_line_xml(next_id(), f'Free_{fid}', fx, fy + fh // 2, fw, ln, fi.get('rotation')))
                track(f'free:{fid}', start)
                continue
            if fkind not in ('text', 'pill', 'shape'):
                continue
            fi_runs = fi.get('runs') if isinstance(fi.get('runs'), list) and len(fi.get('runs')) > 0 else None
            ftxt = (''.join(str(r.get('text') or '') for r in fi_runs) if fi_runs else str(fi.get('text') or '')).strip()
            if not ftxt and fkind != 'shape':
                continue
            fsk = fi.get('skin') if isinstance(fi.get('skin'), dict) else {}
            def_bg = 'accent1' if fkind == 'pill' else ('soft' if fkind == 'shape' else 'transparent')
            def_fill = (
                '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>'
                if fkind == 'pill'
                else ('<a:solidFill><a:schemeClr val="lt2"/></a:solidFill>' if fkind == 'shape' else '<a:noFill/>')
            )
            def_ln = '<a:ln w="12700"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln>' if fkind == 'shape' else '<a:ln><a:noFill/></a:ln>'
            fill_x = _skin_fill_xml(fsk, def_fill)
            ln_x = _skin_ln_xml(fsk, def_ln)
            eff_x = _skin_effect_xml(fsk)
            try:
                f_pt = max(9.0, min(96.0, float(fsk.get('bodyPt') or (12.0 if fkind == 'pill' else 14.0))))
            except Exception:
                f_pt = 12.0 if fkind == 'pill' else 14.0
            try:
                f_lh = max(1.0, min(2.5, float(fsk.get('lineHeight') or (1.25 if fkind == 'pill' else 1.45))))
            except Exception:
                f_lh = 1.4
            f_bold = bool(fsk.get('bold', fkind == 'pill'))
            f_under = bool(fsk.get('underline', False))
            f_align_raw = str(fsk.get('align') or ('center' if fkind in ('pill', 'shape') else 'left'))
            f_align = 'ctr' if f_align_raw == 'center' else ('r' if f_align_raw == 'right' else 'l')
            bg_tok = str(fsk.get('bg') or def_bg)
            is_dk = bg_tok in ('accent1', 'accent2', 'dark', 'dk2') or bool(fsk.get('gradient'))
            raw_tc = str(fsk.get('textColor') or 'auto').strip()
            if raw_tc in ('', 'auto'):
                f_clr = 'lt1' if (is_dk or fkind == 'pill') else 'dk1'
            elif raw_tc == 'muted':
                f_clr = 'dk1'
            else:
                f_clr = raw_tc

            if fi.get('hPct'):
                try:
                    fh = max(12700, int(round(SLIDE_H_EMU * max(0.25, min(100.0, float(fi['hPct']))) / 100.0)))
                except Exception:
                    fh = 480000
            else:
                est_lines = max(1, _smart_estimate_lines(ftxt or ' ', max(320000, fw - 140000), f_pt))
                fh = max(320000 if fkind == 'pill' else (680000 if fkind == 'shape' else 360000), int(est_lines * f_pt * f_lh * 12700 + 160000))
            adj_v = 50000 if fkind == 'pill' else _skin_adj(fsk, fw, fh, default_adj=8000 if fkind == 'shape' else 4500)
            if fi_runs:
                # Render per-run rich text inside free/cloned item 1:1
                para_b = [[]]
                for rr in fi_runs:
                    t_r = str(rr.get('text') or '')
                    if not t_r:
                        continue
                    for pi_r, seg_r in enumerate(t_r.split('\n')):
                        if pi_r > 0:
                            para_b.append([])
                        if seg_r:
                            para_b[-1].append({**rr, 'text': seg_r})
                p_list = []
                for bkt in para_b:
                    if not bkt:
                        p_list.append(f'<a:p><a:pPr algn="{f_align}"/><a:endParaRPr lang="zh-CN" sz="{int(round(f_pt * 100))}"/></a:p>')
                        continue
                    rx = []
                    for rr in bkt:
                        r_pt = max(9.0, min(180.0, float(rr.get('pt') or f_pt)))
                        r_b = ' b="1"' if (rr['bold'] if 'bold' in rr else f_bold) else ''
                        r_i = ' i="1"' if rr.get('italic') else ''
                        r_u = ' u="sng"' if (rr['underline'] if 'underline' in rr else f_under) else ''
                        rc = str(rr.get('color') or f_clr).strip()
                        if rc.startswith('#') and len(rc) >= 7:
                            c_xml = f'<a:srgbClr val="{rc[1:7].upper()}"/>'
                        elif rc in ('accent1', 'accent2', 'dk1', 'dk2', 'lt1', 'lt2'):
                            c_xml = f'<a:schemeClr val="{rc}"/>'
                        elif rc == 'muted':
                            c_xml = '<a:schemeClr val="dk1"><a:alpha val="65000"/></a:schemeClr>'
                        else:
                            c_xml = f'<a:schemeClr val="{f_clr if f_clr in ("accent1","accent2","dk1","dk2","lt1","lt2") else "dk1"}"/>'
                        rx.append(
                            f'<a:r><a:rPr lang="zh-CN" sz="{int(round(r_pt * 100))}"{r_b}{r_i}{r_u}>'
                            f'<a:solidFill>{c_xml}</a:solidFill>'
                            f'<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:rPr>'
                            f'<a:t>{_xml_esc(rr["text"])}</a:t></a:r>'
                        )
                    p_list.append(f'<a:p><a:pPr algn="{f_align}" spcAft="2000"><a:lnSpc><a:spcPct val="{int(round(f_lh * 100000))}"/></a:lnSpc></a:pPr>{"".join(rx)}</a:p>')
                p_xml = ''.join(p_list)
            else:
                p_xml = ''.join(
                    _smart_para(line or ' ', sz_pt=f_pt, bold=f_bold, clr=f_clr, align=f_align, spc_aft=2000, ln_spc=int(round(f_lh * 100000)), underline=f_under)
                    for line in (ftxt.splitlines() if ftxt else [''])
                )
            preset_geometry = fi.get('shape')
            if preset_geometry not in ('rect', 'roundRect', 'ellipse', 'triangle', 'diamond'):
                preset_geometry = 'roundRect'
            shapes.append(_smart_sp_box(
                next_id(), f'Free_{fid}', fx, fy, fw, fh,
                fill_xml=fill_x, ln_xml=ln_x, prst=preset_geometry, adj=adj_v, effect_xml=eff_x, rotation=fi.get('rotation'),
                anchor='ctr' if fkind in ('pill', 'shape') else 't',
                ins=(70000, 70000, 45000, 45000),
                paragraphs_xml=p_xml,
            ))
            track(f'free:{fid}', start)

    grouped_indices = set()
    for members in (cm.get('groups') or {}).values():
        if not isinstance(members, list):
            continue
        parts_by_member = [set(object_shapes.get(key, ())) - grouped_indices for key in members if isinstance(key, str)]
        present = [member for member in parts_by_member if member]
        if len(present) < 2:
            continue
        indices = sorted(set.union(*present))
        inner = ''.join(shapes[index] for index in indices)
        for index in indices:
            shapes[index] = ''
        shapes[indices[-1]] = _smart_group_xml(next_id(), inner)
        grouped_indices.update(indices)

    if footer:
        has_footer_bar = ((spec.get('chrome') or {}).get('background') or {}).get('presetKey') == 'footer-bar'
        footer_y = 6390000 if has_footer_bar else 6540000
        shapes.append(_smart_sp_box(
            next_id(), 'Footer', safe_x, footer_y, safe_w, 220000,
            anchor='ctr', ins=(0, 0, 0, 0),
            paragraphs_xml=_smart_para(footer, sz_pt=9.0, clr='dk1', alpha=45000, spc_aft=0),
        ))

    slide_bytes = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="{NS['a']}" xmlns:r="{NS['r']}" xmlns:p="{NS['p']}">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      {"".join(shapes)}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>'''.encode('utf-8')
    rels_bytes = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<Relationships xmlns="{NS["rel"]}">'
        f'<Relationship Id="rId1" Type="{REL_TYPE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>'
        f'{"".join(extra_rels)}'
        f'</Relationships>'
    ).encode('utf-8')
    return slide_bytes, rels_bytes


def create_minimal_base_pptx(clr_map=None):
    """Create a minimal valid 0-slide OOXML base presentation (with 1 master, 1 blank layout, 1 theme)."""
    c = {**DEFAULT_THEME_COLORS, **(clr_map or {})}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="{NS['ct']}">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Default Extension="svg" ContentType="image/svg+xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="{CT_MASTER}"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="{CT_LAYOUT}"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="{CT_THEME}"/>
</Types>''')
        z.writestr('_rels/.rels', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="{NS['rel']}">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>''')
        z.writestr('ppt/presentation.xml', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="{NS['a']}" xmlns:r="{NS['r']}" xmlns:p="{NS['p']}">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst/>
  <p:sldSz cx="{SLIDE_W_EMU}" cy="{SLIDE_H_EMU}"/>
  <p:notesSz cx="{SLIDE_H_EMU}" cy="{SLIDE_W_EMU}"/>
</p:presentation>''')
        z.writestr('ppt/_rels/presentation.xml.rels', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="{NS['rel']}">
  <Relationship Id="rId1" Type="{REL_TYPE_MASTER}" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="{REL_TYPE_THEME}" Target="theme/theme1.xml"/>
</Relationships>''')
        z.writestr('ppt/slideMasters/slideMaster1.xml', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="{NS['a']}" xmlns:r="{NS['r']}" xmlns:p="{NS['p']}">
  <p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>''')
        z.writestr('ppt/slideMasters/_rels/slideMaster1.xml.rels', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="{NS['rel']}">
  <Relationship Id="rId1" Type="{REL_TYPE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="{REL_TYPE_THEME}" Target="../theme/theme1.xml"/>
</Relationships>''')
        z.writestr('ppt/slideLayouts/slideLayout1.xml', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="{NS['a']}" xmlns:r="{NS['r']}" xmlns:p="{NS['p']}" type="blank">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>''')
        z.writestr('ppt/slideLayouts/_rels/slideLayout1.xml.rels', f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="{NS['rel']}">
  <Relationship Id="rId1" Type="{REL_TYPE_MASTER}" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>''')
        z.writestr('ppt/theme/theme1.xml', _minimal_theme_xml(c))
    return buf.getvalue()


# -------------------- Cross-Pack 1:1 Composer --------------------

def compose_presentation(deck_spec, theme_colors=None, pack_bytes_map=None):
    """Assemble slides from zero, one, or multiple Style Packs + built-in slides into one clean .pptx.

    Every slide item in deck_spec['slides'] is a dict:
      - {'kind': 'cloned', 'packId': str, 'slideNo': int, 'slots': {spId: text},
         'table': {'headers': [...], 'rows': [[...]], 'maxRowsPerSlide': int}, 'titleSlotId': str}
      - {'kind': 'builtin', 'title': str, 'chapter': str, 'subtitle': str,
         'bullets': [...], 'table': {'headers': [...], 'rows': [[...]], 'maxRowsPerSlide': int}}
    """
    pack_bytes_map = pack_bytes_map or {}
    colors = {**DEFAULT_THEME_COLORS, **(theme_colors or {})}
    footer_base = deck_spec.get('footer') or deck_spec.get('title') or ''

    # Build clean base archive (always clean 0-slide base, then cleanly import each needed slide & its deps!)
    base_bytes = create_minimal_base_pptx(colors)
    parts = {}
    with zipfile.ZipFile(io.BytesIO(base_bytes), 'r') as zb:
        for name in zb.namelist():
            parts[name] = zb.read(name)

    pres_raw = parts['ppt/presentation.xml']
    pres_root = ET.fromstring(pres_raw)
    pres_rels_raw = parts['ppt/_rels/presentation.xml.rels']
    pres_rels_root = ET.fromstring(pres_rels_raw)
    ct_raw = parts['[Content_Types].xml']
    ct_root = ET.fromstring(ct_raw)
    sld_id_lst = pres_root.find('p:sldIdLst', NS)
    master_id_lst = pres_root.find('p:sldMasterIdLst', NS)

    next_rid = 10
    next_sld_id = 256
    next_master_id = 2147483700
    next_slide_num = 1
    next_asset_seq = 1
    chrome_bg_cache = {}
    added_overrides = {ov.attrib.get('PartName', '') for ov in ct_root if ov.tag.endswith('Override')}
    added_defaults = {df.attrib.get('Extension', '').lower() for df in ct_root if df.tag.endswith('Default')}
    imported_part_map = {}  # (pack_id, src_part) -> dst_part

    def alloc_rid():
        nonlocal next_rid
        next_rid += 1
        return f'rId{next_rid}'

    def ensure_override(part_name, content_type):
        pn = '/' + part_name.lstrip('/')
        if pn not in added_overrides:
            ET.SubElement(ct_root, f'{CT_NS}Override', {'PartName': pn, 'ContentType': content_type})
            added_overrides.add(pn)

    def ensure_default_ext(part_name, src_ct_map):
        ext = os.path.splitext(part_name)[1].lstrip('.').lower()
        if ext and ext not in added_defaults:
            ct_val = src_ct_map.get(ext, 'application/octet-stream')
            ET.SubElement(ct_root, f'{CT_NS}Default', {'Extension': ext, 'ContentType': ct_val})
            added_defaults.add(ext)

    pack_zips = {}
    pack_ordered = {}
    pack_ct_overrides = {}
    pack_ct_defaults = {}
    try:
        for pid, pbytes in pack_bytes_map.items():
            zf = zipfile.ZipFile(io.BytesIO(pbytes), 'r')
            pack_zips[pid] = zf
            pack_ordered[pid] = {no: part for no, part, _ in ordered_slide_parts(zf)}
            src_ct = ET.fromstring(zf.read('[Content_Types].xml'))
            pack_ct_overrides[pid] = {ov.attrib.get('PartName', '').lstrip('/'): ov.attrib.get('ContentType', '') for ov in src_ct if ov.tag.endswith('Override')}
            pack_ct_defaults[pid] = {df.attrib.get('Extension', '').lower(): df.attrib.get('ContentType', '') for df in src_ct if df.tag.endswith('Default')}

        def import_dep_part(pid, src_part):
            """Recursively import a non-slide dependency part (layout, master, theme, media, chart) with collision-free naming."""
            nonlocal next_asset_seq, next_master_id
            key = (pid, src_part)
            if key in imported_part_map:
                return imported_part_map[key]
            zf = pack_zips[pid]
            if src_part not in zf.namelist():
                return None

            ext = os.path.splitext(src_part)[1]
            directory = posixpath.dirname(src_part)
            next_asset_seq += 1
            if directory == 'ppt/slideLayouts':
                dst_part = f'ppt/slideLayouts/slideLayout_i{next_asset_seq}{ext}'
            elif directory == 'ppt/slideMasters':
                dst_part = f'ppt/slideMasters/slideMaster_i{next_asset_seq}{ext}'
            elif directory == 'ppt/theme':
                dst_part = f'ppt/theme/theme_i{next_asset_seq}{ext}'
            elif directory == 'ppt/media':
                dst_part = f'ppt/media/media_i{next_asset_seq}{ext}'
            else:
                dst_part = f'{directory}/asset_i{next_asset_seq}{ext}' if directory else f'asset_i{next_asset_seq}{ext}'

            imported_part_map[key] = dst_part
            raw = zf.read(src_part)
            if re.fullmatch(r'ppt/theme/.*\.xml', dst_part):
                raw = apply_theme_colors_xml(raw, colors)
            parts[dst_part] = raw

            if src_part in pack_ct_overrides[pid]:
                ensure_override(dst_part, pack_ct_overrides[pid][src_part])
            else:
                ensure_default_ext(dst_part, pack_ct_defaults[pid])

            # Import nested .rels of this dependency (skip circular notes/slide backrefs)
            src_rels_path = posixpath.join(posixpath.dirname(src_part), '_rels', posixpath.basename(src_part) + '.rels')
            if src_rels_path in zf.namelist():
                r_raw = zf.read(src_rels_path)
                r_root = ET.fromstring(r_raw)
                src_dir = posixpath.dirname(src_part)
                dst_dir = posixpath.dirname(dst_part)
                for rel in list(r_root):
                    if rel.attrib.get('TargetMode') == 'External':
                        continue
                    tgt = rel.attrib.get('Target', '')
                    if 'notes' in tgt or 'slideLayouts' in tgt and directory == 'ppt/slideMasters':
                        # For slideMaster -> slideLayouts, keep only layouts we actually import later?
                        # Actually importing referenced layouts guarantees master consistency.
                        pass
                    if 'notesSlide' in tgt or 'notesMaster' in tgt:
                        r_root.remove(rel)
                        continue
                    resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join(src_dir, tgt))
                    if resolved not in zf.namelist():
                        r_root.remove(rel)
                        continue
                    # Avoid master importing all 40 unused layouts — handle slideMaster's layout list cleanly
                    if directory == 'ppt/slideMasters' and resolved.startswith('ppt/slideLayouts/'):
                        dep_dst = imported_part_map.get((pid, resolved))
                        if not dep_dst:
                            dep_dst = import_dep_part(pid, resolved)
                        rel.attrib['Target'] = posixpath.relpath(dep_dst, dst_dir)
                    else:
                        dep_dst = import_dep_part(pid, resolved)
                        if dep_dst:
                            rel.attrib['Target'] = posixpath.relpath(dep_dst, dst_dir)
                        else:
                            r_root.remove(rel)
                dst_rels_path = posixpath.join(dst_dir, '_rels', posixpath.basename(dst_part) + '.rels')
                parts[dst_rels_path] = serialize_xml(r_root, r_raw)

            if directory == 'ppt/slideMasters':
                m_rid = alloc_rid()
                ET.SubElement(pres_rels_root, f'{REL_NS}Relationship', {'Id': m_rid, 'Type': REL_TYPE_MASTER, 'Target': posixpath.relpath(dst_part, 'ppt')})
                next_master_id += 1
                ET.SubElement(master_id_lst, f'{P_NS}sldMasterId', {'id': str(next_master_id), f'{R_NS}id': m_rid})

            return dst_part

        def append_slide(slide_bytes, slide_rels_bytes):
            nonlocal next_slide_num, next_sld_id
            s_part = f'ppt/slides/slide{next_slide_num}.xml'
            r_part = f'ppt/slides/_rels/slide{next_slide_num}.xml.rels'
            parts[s_part] = slide_bytes
            parts[r_part] = slide_rels_bytes
            ensure_override(s_part, CT_SLIDE)
            rid = alloc_rid()
            ET.SubElement(pres_rels_root, f'{REL_NS}Relationship', {'Id': rid, 'Type': REL_TYPE_SLIDE, 'Target': f'slides/slide{next_slide_num}.xml'})
            next_sld_id += 1
            ET.SubElement(sld_id_lst, f'{P_NS}sldId', {'id': str(next_sld_id), f'{R_NS}id': rid})
            next_slide_num += 1

        # Assemble slides in order
        for spec in deck_spec.get('slides', []):
            kind = spec.get('kind', 'builtin')
            if kind == 'cloned':
                pid = spec.get('packId', '')
                s_no = int(spec.get('slideNo', 1))
                if pid not in pack_zips or s_no not in pack_ordered[pid]:
                    continue
                zf = pack_zips[pid]
                src_spart = pack_ordered[pid][s_no]
                src_raw = zf.read(src_spart)

                # Prepare slide rels by importing all referenced deps (+ optional user image replacements)
                img_replacements = spec.get('images') or {}
                src_rpath = posixpath.join('ppt/slides/_rels', posixpath.basename(src_spart) + '.rels')
                if src_rpath in zf.namelist():
                    r_raw = zf.read(src_rpath)
                    r_root = ET.fromstring(r_raw)
                    has_layout = False
                    for rel in list(r_root):
                        if rel.attrib.get('TargetMode') == 'External':
                            continue
                        rel_id = rel.attrib.get('Id', '')
                        tgt = rel.attrib.get('Target', '')
                        if 'notesSlide' in tgt:
                            r_root.remove(rel)
                            continue
                        if rel_id and rel_id in img_replacements:
                            rep = img_replacements[rel_id]
                            ext = 'jpg' if str(rep.get('ext', 'png')).lower() in ('jpg', 'jpeg') else 'png'
                            next_asset_seq += 1
                            dst_img = f'ppt/media/media_u{next_asset_seq}.{ext}'
                            parts[dst_img] = rep['bytes']
                            ensure_default_ext(dst_img, {'png': 'image/png', 'jpg': 'image/jpeg'})
                            rel.attrib['Target'] = posixpath.relpath(dst_img, 'ppt/slides')
                            continue
                        resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join('ppt/slides', tgt))
                        if resolved not in zf.namelist():
                            r_root.remove(rel)
                            continue
                        dep_dst = import_dep_part(pid, resolved)
                        if dep_dst:
                            rel.attrib['Target'] = posixpath.relpath(dep_dst, 'ppt/slides')
                            if rel.attrib.get('Type') == REL_TYPE_LAYOUT:
                                has_layout = True
                        else:
                            r_root.remove(rel)
                    if not has_layout:
                        ET.SubElement(r_root, f'{REL_NS}Relationship', {'Id': 'rId999', 'Type': REL_TYPE_LAYOUT, 'Target': '../slideLayouts/slideLayout1.xml'})
                    slide_rels_bytes = serialize_xml(r_root, r_raw)
                else:
                    slide_rels_bytes = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NS['rel']}"><Relationship Id="rId1" Type="{REL_TYPE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/></Relationships>'''.encode('utf-8')

                table_spec = spec.get('table')
                rows = (table_spec or {}).get('rows') or []
                headers = (table_spec or {}).get('headers') or []
                max_rows = max(1, int((table_spec or {}).get('maxRowsPerSlide') or 6))
                chunks = [rows[i:i + max_rows] for i in range(0, len(rows), max_rows)] if (table_spec and rows) else [None]

                for c_idx, chunk in enumerate(chunks):
                    s_root = ET.fromstring(src_raw)
                    r_iter_root = ET.fromstring(slide_rels_bytes)
                    for sp_id in (spec.get('clearSpIds') or []):
                        replace_shape_text(s_root, sp_id, '')
                    for sp_id, new_txt in (spec.get('slots') or {}).items():
                        val = new_txt
                        if len(chunks) > 1 and str(sp_id) == str(spec.get('titleSlotId', '')):
                            val = f'{new_txt}（{c_idx + 1}/{len(chunks)}）'
                        replace_shape_text(s_root, sp_id, val)
                    if chunk is not None:
                        replace_table_data(s_root, int(table_spec.get('index', 0)), headers, chunk)
                    if spec.get('chrome'):
                        def _alloc_seq():
                            nonlocal next_asset_seq
                            next_asset_seq += 1
                            return next_asset_seq
                        _apply_slide_chrome_to_xml(
                            s_root, r_iter_root, spec['chrome'], parts, _alloc_seq, ensure_default_ext, pack_zips, import_dep_part,
                            colors=colors, bg_media_cache=chrome_bg_cache,
                        )
                    append_slide(serialize_xml(s_root, src_raw), serialize_xml(r_iter_root, slide_rels_bytes))
            elif spec.get('kind') == 'smart':
                def _alloc_smart_seq():
                    nonlocal next_asset_seq
                    next_asset_seq += 1
                    return next_asset_seq
                s_bytes, r_bytes = _build_smart_layout_slide(
                    {**spec, 'footer': spec.get('footer', footer_base)},
                    colors, parts, _alloc_smart_seq, ensure_default_ext,
                )
                if spec.get('chrome') and not (spec['chrome'].get('header') or {}).get('skipBuiltin'):
                    s_root = ET.fromstring(s_bytes)
                    r_iter_root = ET.fromstring(r_bytes)
                    smart_chrome = {**spec['chrome'], 'skipReflow': True, 'stripOriginalChrome': False}
                    _apply_slide_chrome_to_xml(
                        s_root, r_iter_root, smart_chrome, parts, _alloc_smart_seq, ensure_default_ext, pack_zips, import_dep_part,
                        colors=colors, bg_media_cache=chrome_bg_cache,
                    )
                    s_bytes = serialize_xml(s_root, s_bytes)
                    r_bytes = serialize_xml(r_iter_root, r_bytes)
                append_slide(s_bytes, r_bytes)
            else:
                table_spec = spec.get('table')
                headers = (table_spec or {}).get('headers') or []
                rows = (table_spec or {}).get('rows') or []
                max_rows = max(1, int((table_spec or {}).get('maxRowsPerSlide') or 6))
                builtin_rels = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NS['rel']}"><Relationship Id="rId1" Type="{REL_TYPE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/></Relationships>'''.encode('utf-8')
                def _apply_builtin_chrome(s_bytes):
                    if not spec.get('chrome'):
                        return s_bytes, builtin_rels
                    s_root = ET.fromstring(s_bytes)
                    r_iter_root = ET.fromstring(builtin_rels)
                    def _alloc_seq():
                        nonlocal next_asset_seq
                        next_asset_seq += 1
                        return next_asset_seq
                    _apply_slide_chrome_to_xml(
                        s_root, r_iter_root, spec['chrome'], parts, _alloc_seq, ensure_default_ext, pack_zips, import_dep_part,
                        colors=colors, bg_media_cache=chrome_bg_cache,
                    )
                    return serialize_xml(s_root, s_bytes), serialize_xml(r_iter_root, builtin_rels)

                if headers:
                    chunks = [rows[i:i + max_rows] for i in range(0, len(rows), max_rows)] or [[]]
                    for c_idx, chunk in enumerate(chunks):
                        t_str = f"{spec.get('title', '')}（{c_idx + 1}/{len(chunks)}）" if len(chunks) > 1 else spec.get('title', '')
                        s_xml = _build_builtin_slide_xml(
                            t_str, spec.get('chapter', '01'), spec.get('subtitle', ''),
                            table_headers=headers, table_rows=chunk, footer=footer_base
                        )
                        s_out, r_out = _apply_builtin_chrome(s_xml)
                        append_slide(s_out, r_out)
                else:
                    s_xml = _build_builtin_slide_xml(
                        spec.get('title', '未命名页面'), spec.get('chapter', '01'), spec.get('subtitle', ''),
                        bullets=spec.get('bullets') or [], footer=footer_base
                    )
                    s_out, r_out = _apply_builtin_chrome(s_xml)
                    append_slide(s_out, r_out)

        # Ensure at least 1 slide exists
        if next_slide_num == 1:
            builtin_rels = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NS['rel']}"><Relationship Id="rId1" Type="{REL_TYPE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/></Relationships>'''.encode('utf-8')
            append_slide(_build_builtin_slide_xml(deck_spec.get('title', '企划报告'), '00', '暂无已勾选页面', footer=footer_base), builtin_rels)

        # Finalize root metadata & enforce ALL theme*.xml sync
        parts['ppt/presentation.xml'] = serialize_xml(pres_root, pres_raw)
        parts['ppt/_rels/presentation.xml.rels'] = serialize_xml(pres_rels_root, pres_rels_raw)
        parts['[Content_Types].xml'] = serialize_xml(ct_root, ct_raw)
        for pname in list(parts.keys()):
            if re.fullmatch(r'ppt/theme/.*\.xml', pname):
                parts[pname] = apply_theme_colors_xml(parts[pname], colors)

        out_buf = io.BytesIO()
        with zipfile.ZipFile(out_buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
            for pname, pdata in parts.items():
                zout.writestr(pname, pdata)
        result_bytes = out_buf.getvalue()
        audit = validate_pptx_package(result_bytes)
        return result_bytes, audit
    finally:
        for zf in pack_zips.values():
            zf.close()


def validate_pptx_package(pptx_bytes):
    """Verify ZIP integrity, XML well-formedness, and zero broken internal relationships."""
    with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as z:
        if z.testzip() is not None:
            raise PptxError('生成的 .pptx 压缩校验失败。', 500)
        names = set(z.namelist())
        for m in names:
            if m.endswith('.xml') or m.endswith('.rels'):
                ET.fromstring(z.read(m))
        broken = []
        for m in names:
            if not m.endswith('.rels'):
                continue
            r_root = ET.fromstring(z.read(m))
            owner_dir = posixpath.dirname(posixpath.dirname(m)) if '/_rels/' in m else ''
            for rel in r_root:
                if rel.attrib.get('TargetMode') == 'External':
                    continue
                tgt = rel.attrib.get('Target', '')
                if not tgt or tgt.startswith('http'):
                    continue
                resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join(owner_dir, tgt))
                if resolved not in names:
                    broken.append((m, tgt, resolved))
        if broken:
            raise PptxError(f'生成的 .pptx 存在 {len(broken)} 处无效内部引用：{broken[0]}', 500)
        pres = ET.fromstring(z.read('ppt/presentation.xml'))
        slide_count = len(pres.findall('.//p:sldIdLst/p:sldId', NS))
        theme_count = len([m for m in names if re.fullmatch(r'ppt/theme/.*\.xml', m)])
        return {'slideCount': slide_count, 'themeCount': theme_count, 'brokenRels': 0, 'bytes': len(pptx_bytes)}


# -------------------- Standalone Single-Slide Extraction & .pc-layout.zip Standard Package --------------------

def extract_single_slide_pptx(cleaned_pptx_bytes, slide_no, theme_colors=None, title='单页版式'):
    """Prune a multi-slide cleaned .pptx down to a standalone 1-slide .pptx (slide1.xml + only its deps)."""
    pptx_bytes, audit = compose_presentation(
        {
            'title': title,
            'slides': [{'kind': 'cloned', 'packId': 'src', 'slideNo': int(slide_no), 'slots': {}}],
        },
        theme_colors=theme_colors or DEFAULT_THEME_COLORS,
        pack_bytes_map={'src': cleaned_pptx_bytes},
    )
    return pptx_bytes, audit


def build_layout_zip(manifest, slide_pptx_bytes, slots, tables, color_map, skeleton, preview_bytes=None, preview_ext='png', images=None):
    """Serialize a standardized single-page layout package (.pc-layout.zip)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
        zout.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8'))
        zout.writestr('slide.pptx', slide_pptx_bytes)
        zout.writestr('slots.json', json.dumps(slots or [], ensure_ascii=False, indent=2).encode('utf-8'))
        zout.writestr('tables.json', json.dumps(tables or [], ensure_ascii=False, indent=2).encode('utf-8'))
        zout.writestr('images.json', json.dumps(images or [], ensure_ascii=False, indent=2).encode('utf-8'))
        zout.writestr('colorMap.json', json.dumps(color_map or {}, ensure_ascii=False, indent=2).encode('utf-8'))
        zout.writestr('skeleton.json', json.dumps(skeleton or [], ensure_ascii=False, indent=2).encode('utf-8'))
        if preview_bytes:
            ext = 'jpg' if str(preview_ext).lower() in ('jpg', 'jpeg') else 'png'
            zout.writestr(f'preview.{ext}', preview_bytes)
    return buf.getvalue()


def parse_layout_zip(zip_bytes):
    """Validate and parse an uploaded .pc-layout.zip standard single-page layout package."""
    if not zip_bytes or len(zip_bytes) > 50 * 1024 * 1024:
        raise PptxError('单页版式包为空或超过 50MB 上限。', 422)
    try:
        zin = zipfile.ZipFile(io.BytesIO(zip_bytes), 'r')
    except zipfile.BadZipFile:
        raise PptxError('上传文件不是有效的 .zip 单页版式包。', 422)

    with zin:
        names = zin.namelist()
        if len(names) > 64:
            raise PptxError('单页版式包内部文件过多。', 422)
        for n in names:
            if n.startswith('/') or '..' in n.split('/'):
                raise PptxError('单页版式包包含非法路径。', 422)
        if 'manifest.json' not in names or 'slide.pptx' not in names:
            raise PptxError('单页版式包缺少必需的 manifest.json 或 slide.pptx。', 422)
        try:
            manifest = json.loads(zin.read('manifest.json').decode('utf-8'))
        except Exception as err:
            raise PptxError(f'manifest.json 解析失败：{err}', 422) from err
        if not isinstance(manifest, dict):
            raise PptxError('manifest.json 格式无效。', 422)

        slide_pptx = zin.read('slide.pptx')
        audit = validate_pptx_package(slide_pptx)
        if audit['slideCount'] < 1:
            raise PptxError('slide.pptx 中不含有效幻灯片。', 422)

        def read_json(name, default):
            if name not in names:
                return default
            try:
                return json.loads(zin.read(name).decode('utf-8'))
            except Exception:
                return default

        slots = read_json('slots.json', None)
        tables = read_json('tables.json', None)
        images = read_json('images.json', None)
        color_map = read_json('colorMap.json', {})
        skeleton = read_json('skeleton.json', None)

        if slots is None or skeleton is None or tables is None or images is None:
            unpacked = inspect_and_unpack(slide_pptx, strip_embedded_fonts=True, wash_colors=False)
            lay0 = unpacked['layouts'][0]
            if slots is None:
                slots = lay0['slots']
            if tables is None:
                tables = lay0['tables']
            if images is None:
                images = lay0.get('images', [])
            if skeleton is None:
                skeleton = lay0['skeleton']

        preview_bytes = None
        preview_ext = ''
        for cand, ext in (('preview.png', 'png'), ('preview.jpg', 'jpg'), ('preview.jpeg', 'jpg')):
            if cand in names:
                raw_p = zin.read(cand)
                if 64 <= len(raw_p) <= 10 * 1024 * 1024:
                    preview_bytes = raw_p
                    preview_ext = ext
                    break

        return {
            'manifest': manifest,
            'slidePptx': slide_pptx,
            'slots': slots if isinstance(slots, list) else [],
            'tables': tables if isinstance(tables, list) else [],
            'images': images if isinstance(images, list) else [],
            'colorMap': color_map if isinstance(color_map, dict) else {},
            'skeleton': skeleton if isinstance(skeleton, list) else [],
            'previewBytes': preview_bytes,
            'previewExt': preview_ext,
        }


# -------------------- 3-Zone Chrome (Background + Top Header Bar) OOXML Engine --------------------

def _node_box_emu(el):
    xfrm = el.find('.//a:xfrm', NS)
    if xfrm is None:
        return None
    off = xfrm.find('a:off', NS)
    ext = xfrm.find('a:ext', NS)
    if off is None or ext is None:
        return None
    try:
        return (int(off.attrib.get('x', 0)), int(off.attrib.get('y', 0)), int(ext.attrib.get('cx', 0)), int(ext.attrib.get('cy', 0)))
    except ValueError:
        return None


def _strip_original_chrome_from_slide(s_root, sw=SLIDE_W_EMU, sh=SLIDE_H_EMU):
    """Strip full-bleed background images, top header bar shapes (0%~16.5%), and bottom thin footer bars."""
    sp_tree = s_root.find('.//p:cSld/p:spTree', NS)
    if sp_tree is None:
        return
    for child in list(sp_tree):
        tag = child.tag
        if not tag.startswith(P_NS):
            continue
        local = tag[len(P_NS):]
        if local not in ('sp', 'pic', 'grpSp', 'cxnSp'):
            continue
        box = _node_box_emu(child)
        if not box:
            continue
        x, y, cx, cy = box
        nx, ny, nw, nh = x / sw, y / sh, cx / sw, cy / sh
        # Remove full-bleed background pics/rects
        if nw >= 0.85 and nh >= 0.85:
            sp_tree.remove(child)
            continue
        # Remove top header band shapes/titles (inside 0%~18.5% height)
        if ny < 0.145 and (ny + nh) <= 0.185 and nh < 0.165:
            sp_tree.remove(child)
            continue
        # Remove decorative top-edge vertical translucent ribbons (no text)
        if local == 'sp' and ny <= 0.065 and nw < 0.12 and not ''.join(t.text for t in child.findall('.//a:t', NS) if t.text).strip():
            sp_tree.remove(child)
            continue
        # Remove thin decorative top stripe or bottom footer accent bar
        if (ny <= 0.03 and nh <= 0.04) or (ny >= 0.91 and nh <= 0.09):
            sp_tree.remove(child)
            continue


def _xml_el(xml_str):
    return ET.fromstring(xml_str.strip())


def _esc_xml(text):
    return (
        str(text or '')
        .replace('&', '&amp;')
        .replace('<', '&lt;')
        .replace('>', '&gt;')
        .replace('"', '&quot;')
    )


def _next_slide_rid(r_root):
    used = {rel.attrib.get('Id', '') for rel in r_root}
    n = 1
    while f'rId{n}' in used:
        n += 1
    return f'rId{n}'


def _max_shape_id(s_root):
    mx = 100
    for cnv in s_root.findall('.//p:cNvPr', NS):
        try:
            mx = max(mx, int(cnv.attrib.get('id', 0)))
        except ValueError:
            pass
    return mx


def _build_builtin_header_shapes(preset_key, title_text, sec_no, chapter_text, alloc_id):
    """Build native editable OOXML header shapes (0% ~ 14% top band) matching SlideChromeHeaderLayer 1:1."""
    sw, sh = SLIDE_W_EMU, SLIDE_H_EMU
    t_esc = _esc_xml(title_text or '企划页面')
    num_esc = _esc_xml(sec_no or '01')
    ch_esc = _esc_xml(chapter_text or '')
    nodes = []

    def rect_sp(x, y, cx, cy, fill_xml, geom='rect', name='HeaderShape', adj=None):
        sid = alloc_id()
        av_lst = f'<a:avLst><a:gd name="adj" fmla="val {int(adj)}"/></a:avLst>' if adj is not None else '<a:avLst/>'
        return _xml_el(f'''
        <p:sp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}">
          <p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="{int(round(x))}" y="{int(round(y))}"/><a:ext cx="{max(1, int(round(cx)))}" cy="{max(1, int(round(cy)))}"/></a:xfrm>
            <a:prstGeom prst="{geom}">{av_lst}</a:prstGeom>
            {fill_xml}
            <a:ln><a:noFill/></a:ln>
          </p:spPr>
        </p:sp>''')

    def poly_sp(x, y, cx, cy, path_w, path_h, pts, fill_xml, name='HeaderPoly'):
        """Build an exact native editable OOXML custom-geometry polygon matching frontend SVG coordinates 1:1."""
        sid = alloc_id()
        segs = [f'<a:moveTo><a:pt x="{int(pts[0][0])}" y="{int(pts[0][1])}"/></a:moveTo>']
        for px, py in pts[1:]:
            segs.append(f'<a:lnTo><a:pt x="{int(px)}" y="{int(py)}"/></a:lnTo>')
        segs.append('<a:close/>')
        return _xml_el(f'''
        <p:sp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}">
          <p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="{int(round(x))}" y="{int(round(y))}"/><a:ext cx="{max(1, int(round(cx)))}" cy="{max(1, int(round(cy)))}"/></a:xfrm>
            <a:custGeom>
              <a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/>
              <a:rect l="l" t="t" r="r" b="b"/>
              <a:pathLst>
                <a:path w="{int(path_w)}" h="{int(path_h)}">{"".join(segs)}</a:path>
              </a:pathLst>
            </a:custGeom>
            {fill_xml}
            <a:ln><a:noFill/></a:ln>
          </p:spPr>
        </p:sp>''')

    def rich_text_sp(x, y, cx, cy, runs, align='l', name='HeaderTitle', ins=(0, 0, 0, 0)):
        """Build multi-run header text box with exact Microsoft YaHei latin+ea typeface & per-run alpha."""
        sid = alloc_id()
        r_xml_parts = []
        for r_item in runs:
            r_txt = r_item.get('text', '')
            if not r_txt:
                continue
            r_sz = int(round(float(r_item.get('sz', 20.0)) * 100))
            r_b = ' b="1"' if r_item.get('bold', True) else ''
            r_clr = r_item.get('color', 'dk1')
            r_alpha = r_item.get('alpha')
            alpha_tag = f'<a:alpha val="{int(r_alpha)}"/>' if r_alpha is not None else ''
            r_xml_parts.append(
                f'<a:r><a:rPr lang="zh-CN" sz="{r_sz}"{r_b}>'
                f'<a:solidFill><a:schemeClr val="{r_clr}">{alpha_tag}</a:schemeClr></a:solidFill>'
                f'<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/>'
                f'</a:rPr><a:t xml:space="preserve">{r_txt}</a:t></a:r>'
            )
        l_ins, r_ins, t_ins, b_ins = ins
        return _xml_el(f'''
        <p:sp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}">
          <p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="{int(round(x))}" y="{int(round(y))}"/><a:ext cx="{max(1, int(round(cx)))}" cy="{max(1, int(round(cy)))}"/></a:xfrm>
            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            <a:noFill/><a:ln><a:noFill/></a:ln>
          </p:spPr>
          <p:txBody>
            <a:bodyPr wrap="square" anchor="ctr" lIns="{l_ins}" rIns="{r_ins}" tIns="{t_ins}" bIns="{b_ins}"/>
            <a:lstStyle/>
            <a:p>
              <a:pPr algn="{align}"/>
              {"".join(r_xml_parts)}
            </a:p>
          </p:txBody>
        </p:sp>''')

    a1_fill = '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>'
    a2_fill = '<a:solidFill><a:schemeClr val="accent2"/></a:solidFill>'
    a1_70_fill = '<a:solidFill><a:schemeClr val="accent1"><a:alpha val="70000"/></a:schemeClr></a:solidFill>'
    a2_90_fill = '<a:solidFill><a:schemeClr val="accent2"><a:alpha val="90000"/></a:schemeClr></a:solidFill>'
    grad_fill = '''<a:gradFill><a:gsLst>
      <a:gs pos="0"><a:schemeClr val="accent1"/></a:gs>
      <a:gs pos="100000"><a:schemeClr val="accent2"/></a:gs>
    </a:gsLst><a:lin ang="0" scaled="1"/></a:gradFill>'''
    soft_line = '<a:solidFill><a:schemeClr val="accent1"><a:alpha val="22000"/></a:schemeClr></a:solidFill>'
    fade_line = '''<a:gradFill><a:gsLst>
      <a:gs pos="0"><a:schemeClr val="accent1"><a:alpha val="35000"/></a:schemeClr></a:gs>
      <a:gs pos="100000"><a:schemeClr val="accent1"><a:alpha val="0"/></a:schemeClr></a:gs>
    </a:gsLst><a:lin ang="0" scaled="1"/></a:gradFill>'''

    if preset_key == 'full-bar':
        # 通栏渐变填充标题条 (height 13.5%: top 92% grad + bottom 8% accent2)
        bar_h = sh * 0.135 * 0.92
        stripe_h = sh * 0.135 * 0.08
        nodes.append(rect_sp(0, 0, sw, bar_h, grad_fill, 'rect', 'HeaderFullBar'))
        nodes.append(rect_sp(0, bar_h, sw, stripe_h, a2_fill, 'rect', 'HeaderFullAccent'))
        nodes.append(rich_text_sp(
            sw * 0.04, 0, sw * 0.68, bar_h,
            [
                {'text': f'{num_esc}  ', 'sz': 21.6, 'bold': True, 'color': 'lt1', 'alpha': 82000},
                {'text': t_esc, 'sz': 21.6, 'bold': True, 'color': 'lt1'},
            ],
            align='l', name='HeaderTitle',
        ))
        if ch_esc:
            nodes.append(rich_text_sp(
                sw * 0.72, 0, sw * 0.24, bar_h,
                [{'text': ch_esc, 'sz': 10.6, 'bold': False, 'color': 'lt1', 'alpha': 82000}],
                align='r', name='HeaderChapter',
            ))
    elif preset_key == 'left-badge':
        # 左竖条 + 圆角序号徽章 + 深色大标题 + 右侧章节 + 通栏底细线 (height 13.5%)
        hdr_h = sh * 0.135
        bar_h = sh * (3.6 * 16.0 / 9.0 / 100.0)
        nodes.append(rect_sp(sw * 0.036, (hdr_h - bar_h) / 2.0, sw * 0.0075, bar_h, a1_fill, 'roundRect', 'HeaderLeftBar', adj=20000))
        pill_w = sw * 0.034
        pill_h = sh * 0.046
        pill_x = sw * 0.0525
        pill_y = (hdr_h - pill_h) / 2.0
        nodes.append(rect_sp(pill_x, pill_y, pill_w, pill_h, a1_fill, 'roundRect', 'HeaderNumPill', adj=18000))
        nodes.append(rich_text_sp(
            pill_x, pill_y, pill_w, pill_h,
            [{'text': num_esc, 'sz': 13.0, 'bold': True, 'color': 'lt1'}],
            align='ctr', name='HeaderNumText',
        ))
        nodes.append(rich_text_sp(
            sw * 0.096, sh * 0.015, sw * 0.64, sh * 0.105,
            [{'text': t_esc, 'sz': 22.1, 'bold': True, 'color': 'dk1'}],
            align='l', name='HeaderTitle',
        ))
        if ch_esc:
            nodes.append(rich_text_sp(
                sw * 0.724, sh * 0.035, sw * 0.24, sh * 0.065,
                [{'text': ch_esc, 'sz': 10.6, 'bold': False, 'color': 'accent4'}],
                align='r', name='HeaderChapter',
            ))
        nodes.append(rect_sp(0, sh * 0.1335, sw, sh * 0.0018, soft_line, 'rect', 'HeaderBottomLine'))
    elif preset_key == 'corner-cut':
        # 折角不规则装饰色块 (SVG viewBox 0 0 1000 135, height 13.5% => 1 unit = 0.001*sw / 0.001*sh)
        # Main: (0,0)-(500,0)-(455,112)-(0,112)
        nodes.append(poly_sp(0, 0, sw * 0.500, sh * 0.112, 500, 112, [(0, 0), (500, 0), (455, 112), (0, 112)], grad_fill, 'HeaderCornerPoly'))
        # Chip1: (518,45)-(582,45)-(568,72)-(504,72) opacity 0.9
        nodes.append(poly_sp(sw * 0.504, sh * 0.045, sw * 0.078, sh * 0.027, 78, 27, [(14, 0), (78, 0), (64, 27), (0, 27)], a2_90_fill, 'HeaderAccentChip1'))
        # Chip2: (596,45)-(628,45)-(614,72)-(582,72) opacity 0.7
        nodes.append(poly_sp(sw * 0.582, sh * 0.045, sw * 0.046, sh * 0.027, 46, 27, [(14, 0), (46, 0), (32, 27), (0, 27)], a1_70_fill, 'HeaderAccentChip2'))
        nodes.append(rich_text_sp(
            sw * 0.036, sh * 0.0108, sw * 0.41, sh * 0.0972,
            [
                {'text': f'{num_esc}  ', 'sz': 19.7, 'bold': True, 'color': 'lt1', 'alpha': 85000},
                {'text': t_esc, 'sz': 19.7, 'bold': True, 'color': 'lt1'},
            ],
            align='l', name='HeaderTitle',
        ))
        if ch_esc:
            nodes.append(rich_text_sp(
                sw * 0.684, sh * 0.036, sw * 0.28, sh * 0.044,
                [{'text': ch_esc, 'sz': 10.6, 'bold': True, 'color': 'accent1'}],
                align='r', name='HeaderChapter',
            ))
    elif preset_key == 'top-stripe':
        # 顶边双色彩带 (12% of 13.5% = 1.62%) + 编号大标题 (22%~100% of 13.5%)
        stripe_h = sh * 0.135 * 0.12
        row_y = sh * 0.135 * 0.22
        row_h = sh * 0.135 * 0.78
        nodes.append(rect_sp(0, 0, sw * 0.72, stripe_h, a1_fill, 'rect', 'HeaderTopStripe1'))
        nodes.append(rect_sp(sw * 0.72, 0, sw * 0.28, stripe_h, a2_fill, 'rect', 'HeaderTopStripe2'))
        nodes.append(rich_text_sp(
            sw * 0.036, row_y, sw * 0.68, row_h,
            [
                {'text': f'{num_esc}  ', 'sz': 22.6, 'bold': True, 'color': 'accent1'},
                {'text': t_esc, 'sz': 22.6, 'bold': True, 'color': 'dk1'},
            ],
            align='l', name='HeaderTitle',
        ))
        if ch_esc:
            nodes.append(rich_text_sp(
                sw * 0.724, row_y, sw * 0.24, row_h,
                [{'text': ch_esc, 'sz': 10.6, 'bold': False, 'color': 'accent4'}],
                align='r', name='HeaderChapter',
            ))
    elif preset_key == 'thin-divider':
        # 底边渐细分割线极简页眉 (height 13.2%, padding 0 3.8%)
        nodes.append(rich_text_sp(
            sw * 0.038, sh * 0.022, sw * 0.68, sh * 0.070,
            [{'text': t_esc, 'sz': 22.6, 'bold': True, 'color': 'dk1'}],
            align='l', name='HeaderTitle',
        ))
        if ch_esc:
            nodes.append(rich_text_sp(
                sw * 0.722, sh * 0.028, sw * 0.24, sh * 0.056,
                [{'text': ch_esc, 'sz': 10.6, 'bold': True, 'color': 'accent1'}],
                align='r', name='HeaderChapter',
            ))
        line_w_total = sw * 0.924
        accent_w = line_w_total * 0.14
        nodes.append(rect_sp(sw * 0.038, sh * 0.104, accent_w, sh * 0.008, a1_fill, 'roundRect', 'HeaderUnderlineAccent', adj=25000))
        nodes.append(rect_sp(sw * 0.038 + accent_w, sh * 0.1064, line_w_total - accent_w, sh * 0.0032, fade_line, 'rect', 'HeaderUnderlineRest'))
    else:
        # Default 'slant-ribbon': SVG viewBox 0 0 1000 140, height 14% => 1 unit = 0.001*sw / 0.001*sh
        # Main: (0,18)-(468,18)-(432,116)-(0,116) — left edge flush vertical at x=0, right edge slants cleanly!
        nodes.append(poly_sp(0, sh * 0.018, sw * 0.468, sh * 0.098, 468, 98, [(0, 0), (468, 0), (432, 98), (0, 98)], a1_fill, 'HeaderSlantMain'))
        # Tail: (476,18)-(516,18)-(480,116)-(440,116) — parallel 8-unit gap & identical slant angle!
        nodes.append(poly_sp(sw * 0.440, sh * 0.018, sw * 0.076, sh * 0.098, 76, 98, [(36, 0), (76, 0), (40, 98), (0, 98)], a2_fill, 'HeaderSlantTail'))
        # Bottom fine rule: x=36, y=130, w=928, h=4, opacity=0.22
        nodes.append(rect_sp(sw * 0.036, sh * 0.130, sw * 0.928, sh * 0.004, soft_line, 'rect', 'HeaderSlantLine'))
        # Title: left 3.4%, top 14% of 14% (1.96%), width 39%, height 68% of 14% (9.52%)
        nodes.append(rich_text_sp(
            sw * 0.034, sh * 0.0196, sw * 0.39, sh * 0.0952,
            [
                {'text': f'{num_esc}  ', 'sz': 19.7, 'bold': True, 'color': 'lt1', 'alpha': 85000},
                {'text': t_esc, 'sz': 19.7, 'bold': True, 'color': 'lt1'},
            ],
            align='l', name='HeaderTitle',
        ))
        if ch_esc:
            # Chapter: right 3.6%, top 34% of 14% (4.76%)
            nodes.append(rich_text_sp(
                sw * 0.684, sh * 0.038, sw * 0.28, sh * 0.044,
                [{'text': ch_esc, 'sz': 10.6, 'bold': False, 'color': 'accent4'}],
                align='r', name='HeaderChapter',
            ))
    return nodes


def _hex_to_rgb_tuple(h, fallback=(255, 255, 255)):
    s = str(h or '').strip().lstrip('#')
    if len(s) == 6:
        try:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except ValueError:
            pass
    return fallback


def _render_chrome_bg_image(bg_spec, colors):
    """Render 1:1 CSS-exact slide background PNG/JPEG for corner-glow, tech-grid, and custom images."""
    c = {**DEFAULT_THEME_COLORS, **(colors or {})}
    bg_rgb = _hex_to_rgb_tuple(c.get('lt1'), (255, 255, 255))
    a1_rgb = _hex_to_rgb_tuple(c.get('accent1'), (37, 99, 235))
    a2_rgb = _hex_to_rgb_tuple(c.get('accent2'), (14, 165, 233))

    try:
        from PIL import Image
        import numpy as np
    except Exception:
        return None, 'png'

    if bg_spec.get('imageBytes'):
        try:
            with Image.open(io.BytesIO(bg_spec['imageBytes'])) as im_src:
                im = im_src.convert('RGB')
            iw, ih = im.size
            # Center-crop to exact 16:9 (CSS object-fit: cover)
            target_ar = 16.0 / 9.0
            cur_ar = iw / float(max(1, ih))
            if cur_ar > target_ar * 1.005:
                new_w = max(1, int(round(ih * target_ar)))
                left = (iw - new_w) // 2
                im = im.crop((left, 0, left + new_w, ih))
            elif cur_ar < target_ar * 0.995:
                new_h = max(1, int(round(iw / target_ar)))
                top = (ih - new_h) // 2
                im = im.crop((0, top, iw, top + new_h))
            out_w = min(1920, max(960, im.size[0]))
            out_h = max(540, int(round(out_w * 9.0 / 16.0)))
            if im.size != (out_w, out_h):
                im = im.resize((out_w, out_h), Image.Resampling.LANCZOS)
            arr = np.asarray(im, dtype=np.float32)
            bg_arr = np.array(bg_rgb, dtype=np.float32).reshape(1, 1, 3)
            opacity = max(0.0, min(1.0, float(bg_spec.get('opacity') if bg_spec.get('opacity') is not None else 1.0)))
            if opacity < 0.999:
                arr = bg_arr * (1.0 - opacity) + arr * opacity
            if bg_spec.get('tintWithAccent'):
                # W3C CSS mix-blend-mode: color at 42% opacity (SetLum(primary, Lum(backdrop)))
                lum = (0.30 * arr[:, :, 0] + 0.59 * arr[:, :, 1] + 0.11 * arr[:, :, 2]) / 255.0
                pr = np.array(a1_rgb, dtype=np.float32) / 255.0
                pr_lum = 0.30 * pr[0] + 0.59 * pr[1] + 0.11 * pr[2]
                d = lum[:, :, None] - pr_lum
                tinted = pr.reshape(1, 1, 3) + d
                # ClipColor per W3C Compositing spec
                c_min = np.min(tinted, axis=2, keepdims=True)
                c_max = np.max(tinted, axis=2, keepdims=True)
                l3 = lum[:, :, None]
                low_mask = c_min < 0.0
                denom_lo = np.maximum(1e-5, l3 - c_min)
                tinted = np.where(low_mask, l3 + ((tinted - l3) * l3) / denom_lo, tinted)
                high_mask = c_max > 1.0
                denom_hi = np.maximum(1e-5, c_max - l3)
                tinted = np.where(high_mask, l3 + ((tinted - l3) * (1.0 - l3)) / denom_hi, tinted)
                tinted_255 = np.clip(tinted, 0.0, 1.0) * 255.0
                arr = arr * 0.58 + tinted_255 * 0.42
            veil = max(0.0, min(0.95, float(bg_spec.get('veilOpacity') or 0.0)))
            if veil > 0.005:
                arr = arr * (1.0 - veil) + bg_arr * veil
            out_im = Image.fromarray(np.clip(np.rint(arr), 0, 255).astype(np.uint8), mode='RGB')
            buf = io.BytesIO()
            out_im.save(buf, format='JPEG', quality=90, optimize=True)
            return buf.getvalue(), 'jpg'
        except Exception:
            return None, 'png'

    pk = bg_spec.get('presetKey') or ''
    if pk == 'corner-glow':
        # Exact CSS:
        # radial-gradient(circle at 92% 94%, color-mix(primary 16%, transparent) 0%, transparent 44%),
        # radial-gradient(circle at 6% 12%, color-mix(secondary 10%, transparent) 0%, transparent 36%), bg
        w, h = 1280, 720
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        out = np.empty((h, w, 3), dtype=np.float32)
        out[:, :, 0] = bg_rgb[0]
        out[:, :, 1] = bg_rgb[1]
        out[:, :, 2] = bg_rgb[2]

        # Layer 2 (top-left secondary glow, farthest-corner circle)
        cx2, cy2 = 0.06 * w, 0.12 * h
        R2 = max(
            math.hypot(cx2, cy2),
            math.hypot(w - cx2, cy2),
            math.hypot(cx2, h - cy2),
            math.hypot(w - cx2, h - cy2),
        )
        r2 = max(1.0, 0.36 * R2)
        d2 = np.hypot(xx - cx2, yy - cy2)
        a2 = np.clip(1.0 - d2 / r2, 0.0, 1.0) * 0.10
        a2_3 = a2[:, :, None]
        out = out * (1.0 - a2_3) + np.array(a2_rgb, dtype=np.float32).reshape(1, 1, 3) * a2_3

        # Layer 1 (bottom-right primary glow, farthest-corner circle)
        cx1, cy1 = 0.92 * w, 0.94 * h
        R1 = max(
            math.hypot(cx1, cy1),
            math.hypot(w - cx1, cy1),
            math.hypot(cx1, h - cy1),
            math.hypot(w - cx1, h - cy1),
        )
        r1 = max(1.0, 0.44 * R1)
        d1 = np.hypot(xx - cx1, yy - cy1)
        a1 = np.clip(1.0 - d1 / r1, 0.0, 1.0) * 0.16
        a1_3 = a1[:, :, None]
        out = out * (1.0 - a1_3) + np.array(a1_rgb, dtype=np.float32).reshape(1, 1, 3) * a1_3

        out_im = Image.fromarray(np.clip(np.rint(out), 0, 255).astype(np.uint8), mode='RGB')
        buf = io.BytesIO()
        out_im.save(buf, format='PNG', optimize=True)
        return buf.getvalue(), 'png'

    if pk == 'tech-grid':
        # Exact CSS: radial-gradient(color-mix(primary 16%, transparent) 1px, transparent 1px), size 2.2cqw x 2.2cqw
        w, h = 1920, 1080
        pitch = 0.022 * w  # 42.24px
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dx = np.mod(xx, pitch) - (pitch * 0.5)
        dy = np.mod(yy, pitch) - (pitch * 0.5)
        dist = np.hypot(dx, dy)
        # 1px radius at 960px stage => 2.0px radius at 1920px HiDPI, soft anti-aliased edge
        dot_mask = np.clip((2.4 - dist) / 0.9, 0.0, 1.0) * 0.16
        m3 = dot_mask[:, :, None]
        bg_arr = np.array(bg_rgb, dtype=np.float32).reshape(1, 1, 3)
        a1_arr = np.array(a1_rgb, dtype=np.float32).reshape(1, 1, 3)
        out = bg_arr * (1.0 - m3) + a1_arr * m3
        out_im = Image.fromarray(np.clip(np.rint(out), 0, 255).astype(np.uint8), mode='RGB')
        buf = io.BytesIO()
        out_im.save(buf, format='PNG', optimize=True)
        return buf.getvalue(), 'png'

    return None, 'png'


def _set_slide_bg_picture(s_root, r_root, media_part):
    """Apply a true OOXML slide background <p:bg><p:bgPr><a:blipFill> referencing media_part."""
    c_sld = s_root.find('./p:cSld', NS)
    if c_sld is None:
        return
    rid = _next_slide_rid(r_root)
    ET.SubElement(r_root, f'{REL_NS}Relationship', {
        'Id': rid, 'Type': REL_TYPE_IMAGE, 'Target': posixpath.relpath(media_part, 'ppt/slides'),
    })
    old_bg = c_sld.find('./p:bg', NS)
    if old_bg is not None:
        c_sld.remove(old_bg)
    bg_el = _xml_el(f'''
    <p:bg xmlns:p="{NS['p']}" xmlns:a="{NS['a']}" xmlns:r="{NS['r']}">
      <p:bgPr>
        <a:blipFill dpi="0" rotWithShape="1">
          <a:blip r:embed="{rid}"/>
          <a:stretch><a:fillRect/></a:stretch>
        </a:blipFill>
        <a:effectLst/>
      </p:bgPr>
    </p:bg>''')
    c_sld.insert(0, bg_el)


def _apply_slide_chrome_to_xml(s_root, r_root, chrome_spec, parts, alloc_asset_seq, ensure_default_ext, pack_zips, import_dep_part, colors=None, bg_media_cache=None):
    """Apply 3-zone slide chrome (background + top header bar) directly onto a slide XML + rels tree."""
    if not chrome_spec or not chrome_spec.get('apply'):
        return
    sp_tree = s_root.find('.//p:cSld/p:spTree', NS)
    if sp_tree is None:
        return
    sw, sh = SLIDE_W_EMU, SLIDE_H_EMU

    if chrome_spec.get('stripOriginalChrome'):
        _strip_original_chrome_from_slide(s_root, sw, sh)

    # Auto-align content zone vertically to sit snugly below 0%~14% top header (legacy cloned slides only; smart slides already honor exact body_y..body_bottom!)
    if not chrome_spec.get('skipReflow') and ((chrome_spec.get('header') or {}).get('presetKey') or (chrome_spec.get('header') or {}).get('customPptxKey')):
        _reflow_body_vertical_emu(sp_tree, sw, sh, target_top=0.165, target_bot=0.935)

    next_id_box = [_max_shape_id(s_root) + 1]
    def alloc_id():
        val = next_id_box[0]
        next_id_box[0] += 1
        return val

    # Find insert index right after <p:nvGrpSpPr> and <p:grpSpPr>
    bg_insert_idx = 0
    for idx, ch in enumerate(list(sp_tree)):
        if ch.tag in (f'{P_NS}nvGrpSpPr', f'{P_NS}grpSpPr'):
            bg_insert_idx = idx + 1

    # Layer 1: Background Zone (true <p:bg> picture for CSS-exact corner-glow / tech-grid / custom cover+tint+veil, shared across slides!)
    bg = chrome_spec.get('background') or {}
    bg_pk = bg.get('presetKey') or ''
    if bg.get('imageBytes') or bg_pk in ('corner-glow', 'tech-grid'):
        c = {**DEFAULT_THEME_COLORS, **(colors or {})}
        if bg.get('imageBytes'):
            import hashlib
            img_digest = hashlib.sha256(bg['imageBytes']).hexdigest()[:16]
            cache_key = ('img', img_digest, round(float(bg.get('opacity') if bg.get('opacity') is not None else 1.0), 3), round(float(bg.get('veilOpacity') or 0.0), 3), bool(bg.get('tintWithAccent')), c.get('lt1'), c.get('accent1'))
        else:
            cache_key = (bg_pk, c.get('lt1'), c.get('accent1'), c.get('accent2'))

        dst_img = bg_media_cache.get(cache_key) if isinstance(bg_media_cache, dict) else None
        if not dst_img:
            rendered_bytes, ext = _render_chrome_bg_image(bg, c)
            if rendered_bytes:
                seq = alloc_asset_seq()
                dst_img = f'ppt/media/bg_c{seq}.{ext}'
                parts[dst_img] = rendered_bytes
                ensure_default_ext(dst_img, {'png': 'image/png', 'jpg': 'image/jpeg'})
                if isinstance(bg_media_cache, dict):
                    bg_media_cache[cache_key] = dst_img
        if dst_img:
            _set_slide_bg_picture(s_root, r_root, dst_img)
        elif bg.get('imageBytes'):
            # Fallback if Pillow unavailable: embed raw image directly in <p:bg>
            ext = 'jpg' if str(bg.get('ext', 'png')).lower() in ('jpg', 'jpeg') else 'png'
            seq = alloc_asset_seq()
            dst_img = f'ppt/media/bg_c{seq}.{ext}'
            parts[dst_img] = bg['imageBytes']
            ensure_default_ext(dst_img, {'png': 'image/png', 'jpg': 'image/jpeg'})
            _set_slide_bg_picture(s_root, r_root, dst_img)
    elif bg_pk == 'footer-bar':
        fid = alloc_id()
        fbar_grad = '''<a:gradFill><a:gsLst>
          <a:gs pos="0"><a:schemeClr val="accent1"/></a:gs>
          <a:gs pos="100000"><a:schemeClr val="accent2"/></a:gs>
        </a:gsLst><a:lin ang="0" scaled="1"/></a:gradFill>'''
        fbar_el = _xml_el(f'''
        <p:sp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}">
          <p:nvSpPr><p:cNvPr id="{fid}" name="ChromeFooterBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="0" y="{int(round(sh * 0.968))}"/><a:ext cx="{sw}" cy="{int(round(sh * 0.032))}"/></a:xfrm>
            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            {fbar_grad}
            <a:ln><a:noFill/></a:ln>
          </p:spPr>
        </p:sp>''')
        sp_tree.insert(bg_insert_idx, fbar_el)
        bg_insert_idx += 1

    # Layer 2: Top Header Bar Zone (0% ~ 14%)
    hdr = chrome_spec.get('header') or {}
    custom_key = hdr.get('customPptxKey') or ''
    if custom_key and custom_key in pack_zips:
        hzf = pack_zips[custom_key]
        h_slides = ordered_slide_parts(hzf)
        if h_slides:
            h_spart = h_slides[0][1]
            h_root = ET.fromstring(hzf.read(h_spart))
            if hdr.get('titleSpId') and hdr.get('title'):
                replace_shape_text(h_root, hdr['titleSpId'], hdr['title'])
            # Map header slide rels -> current slide rels
            h_rpath = posixpath.join('ppt/slides/_rels', posixpath.basename(h_spart) + '.rels')
            rid_remap = {}
            if h_rpath in hzf.namelist():
                hr_root = ET.fromstring(hzf.read(h_rpath))
                for rel in hr_root:
                    if rel.attrib.get('TargetMode') == 'External':
                        continue
                    tgt = rel.attrib.get('Target', '')
                    if 'slideLayout' in tgt or 'notesSlide' in tgt:
                        continue
                    resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join('ppt/slides', tgt))
                    dep_dst = import_dep_part(custom_key, resolved)
                    if dep_dst:
                        new_rid = _next_slide_rid(r_root)
                        ET.SubElement(r_root, f'{REL_NS}Relationship', {
                            'Id': new_rid, 'Type': rel.attrib.get('Type', REL_TYPE_IMAGE),
                            'Target': posixpath.relpath(dep_dst, 'ppt/slides'),
                        })
                        rid_remap[rel.attrib.get('Id', '')] = new_rid
            h_tree = h_root.find('.//p:cSld/p:spTree', NS)
            if h_tree is not None:
                for node in list(h_tree):
                    if node.tag in (f'{P_NS}nvGrpSpPr', f'{P_NS}grpSpPr'):
                        continue
                    cloned = copy.deepcopy(node)
                    for cnv in cloned.findall('.//p:cNvPr', NS):
                        cnv.attrib['id'] = str(alloc_id())
                    for el in cloned.iter():
                        for attr_k, attr_v in list(el.attrib.items()):
                            if attr_k.startswith(R_NS) and attr_v in rid_remap:
                                el.attrib[attr_k] = rid_remap[attr_v]
                    sp_tree.append(cloned)
    elif hdr.get('presetKey'):
        hdr_nodes = _build_builtin_header_shapes(
            hdr['presetKey'], hdr.get('title', ''), hdr.get('sectionNumber', '01'), hdr.get('chapter', ''), alloc_id
        )
        for hn in hdr_nodes:
            sp_tree.append(hn)


def validate_body_zone_cleanliness(slide_pptx_bytes, slots=None, images=None):
    """Strictly verify a zone='body' content layout does not intrude into Top Header (0%~14%), Footer (94.5%~100%), or carry full-bleed background."""
    sw, sh = SLIDE_W_EMU, SLIDE_H_EMU
    try:
        with zipfile.ZipFile(io.BytesIO(slide_pptx_bytes), 'r') as zf:
            ordered = ordered_slide_parts(zf)
            if not ordered:
                return 'slide.pptx 中不含有效幻灯片。'
            s_root = ET.fromstring(zf.read(ordered[0][1]))
            pres = ET.fromstring(zf.read('ppt/presentation.xml'))
            sz = pres.find('.//p:sldSz', NS)
            if sz is not None:
                sw = max(1, int(sz.attrib.get('cx', sw)))
                sh = max(1, int(sz.attrib.get('cy', sh)))
    except Exception as err:
        return f'slide.pptx 解析失败：{err}'

    sp_tree = s_root.find('.//p:cSld/p:spTree', NS)
    if sp_tree is not None:
        for child in list(sp_tree):
            if child.tag in (f'{P_NS}nvGrpSpPr', f'{P_NS}grpSpPr'):
                continue
            box = _node_box_emu(child)
            if not box:
                continue
            x, y, cx, cy = box
            ny, nw, nh = y / sh, cx / sw, cy / sh
            cnv = child.find('.//p:cNvPr', NS)
            cname = (cnv.attrib.get('name') if cnv is not None else '') or '未命名元素'
            if nw >= 0.85 and nh >= 0.85:
                return f'检测到全幅背景元素「{cname}」({round(nw*100)}%×{round(nh*100)}%)，纯内容区版式严禁夹带整页背景图，已拒绝入库。'
            if ny < 0.135:
                return f'元素「{cname}」顶部位于 y={round(ny*100,1)}%（侵入 0%~14% 顶部标题区），与标题区发生区域冲突，已舍弃该素材。'
            if ny >= 0.945 and nh <= 0.06:
                return f'元素「{cname}」位于底部 y={round(ny*100,1)}%（残留页脚装饰条），请保持内容区干净后再入库。'

    for s in (slots or []):
        if s.get('locked'):
            continue
        box = s.get('box')
        if isinstance(box, list) and len(box) == 4:
            ny = float(box[1])
            if ny < 0.135:
                return f"文字槽「{s.get('label') or s.get('id')}」位于 y={round(ny*100,1)}%（侵入顶部标题区 0%~14%），存在区域冲突，已舍弃该素材。"

    for im in (images or []):
        box = im.get('box')
        if isinstance(box, list) and len(box) == 4:
            ny, nw, nh = float(box[1]), float(box[2]), float(box[3])
            if nw >= 0.85 and nh >= 0.85:
                return f"图片「{im.get('label') or im.get('id')}」为全幅背景图，纯内容区版式严禁包含整页背景，已舍弃该素材。"
            if ny < 0.135:
                return f"图片「{im.get('label') or im.get('id')}」位于 y={round(ny*100,1)}%（侵入顶部标题区 0%~14%），存在区域冲突，已舍弃该素材。"
    return None


def extract_header_from_pptx(raw_pptx_bytes, slide_no=1):
    """Extract only the top header zone (0%~17.5%) from a source .pptx, strictly rejecting slides with header-body crossing conflicts."""
    unpacked = inspect_and_unpack(raw_pptx_bytes, strip_embedded_fonts=True, wash_colors=True)
    layouts = unpacked.get('layouts') or []
    if not layouts:
        raise PptxError('上传的 .pptx 中没有有效幻灯片。', 422)
    target_no = max(1, min(len(layouts), int(slide_no or 1)))
    ooxml_colors = (unpacked.get('theme') or {}).get('ooxmlColors') or DEFAULT_THEME_COLORS
    single_bytes, _ = extract_single_slide_pptx(unpacked['cleanedPptx'], target_no, theme_colors=ooxml_colors, title='提取顶部标题区')

    # Strictly check for header-body crossing conflicts & keep ONLY clean shapes inside 0%~17.5%
    sw, sh = SLIDE_W_EMU, SLIDE_H_EMU
    title_sp_id = ''
    best_title_score = -1
    kept_shapes = 0
    buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(single_bytes), 'r') as zin:
        pres = ET.fromstring(zin.read('ppt/presentation.xml'))
        sz = pres.find('.//p:sldSz', NS)
        if sz is not None:
            sw = max(1, int(sz.attrib.get('cx', sw)))
            sh = max(1, int(sz.attrib.get('cy', sh)))
        with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                data = zin.read(item.filename)
                if item.filename == 'ppt/slides/slide1.xml':
                    root = ET.fromstring(data)
                    sp_tree = root.find('.//p:cSld/p:spTree', NS)
                    if sp_tree is not None:
                        for child in list(sp_tree):
                            if child.tag in (f'{P_NS}nvGrpSpPr', f'{P_NS}grpSpPr'):
                                continue
                            box = _node_box_emu(child)
                            if not box:
                                sp_tree.remove(child)
                                continue
                            x, y, cx, cy = box
                            ny, nw, nh = y / sh, cx / sw, cy / sh
                            if nw >= 0.85 and nh >= 0.85:
                                sp_tree.remove(child)
                                continue
                            # Hard conflict gate: reject if a non-background element bridges header (y<0.14) into body (y+h>0.20)
                            if ny < 0.14 and (ny + nh) > 0.20:
                                cnv = child.find('.//p:cNvPr', NS)
                                cname = (cnv.attrib.get('name') if cnv is not None else '') or '跨区图形'
                                raise PptxError(
                                    f'第 {target_no} 页存在横跨顶部标题区与下方内容区的冲突元素「{cname}」（y={round(ny*100,1)}%～{round((ny+nh)*100,1)}%），无法干净拆解，已舍弃该素材。',
                                    422,
                                )
                            # Keep only elements strictly contained inside the clean header band (0%~17.5%)
                            if ny >= 0.165 or (ny + nh) > 0.175:
                                sp_tree.remove(child)
                                continue
                            kept_shapes += 1
                            txt = ''.join(t.text for t in child.findall('.//a:t', NS) if t.text).strip()
                            if txt and child.tag == f'{P_NS}sp':
                                cnv = child.find('.//p:cNvPr', NS)
                                sp_id = cnv.attrib.get('id', '') if cnv is not None else ''
                                score = len(txt) + (50 if ny < 0.12 else 0)
                                if sp_id and score > best_title_score:
                                    best_title_score = score
                                    title_sp_id = sp_id
                    data = serialize_xml(root, data)
                zout.writestr(item, data)
    header_pptx = buf.getvalue()
    audit = validate_pptx_package(header_pptx)
    return {
        'slidePptx': header_pptx,
        'titleSpId': title_sp_id,
        'colorMap': unpacked.get('washMap') or {},
        'heightPct': 14,
        'shapeCount': kept_shapes,
        'previewBytes': unpacked.get('thumbnailBytes'),
        'previewExt': unpacked.get('thumbnailExt') or 'jpg',
        'audit': audit,
    }


# -------------------- OOXML Retina Vector Scene Graph Extractor & Safe-Zone Reflow --------------------

def _reflow_body_vertical_emu(sp_tree, sw=SLIDE_W_EMU, sh=SLIDE_H_EMU, target_top=0.165, target_bot=0.935):
    """Shift (and gently scale only if overflowing) content nodes cleanly into [target_top, target_bot] below the top header."""
    body_nodes = []
    min_y = 1.0
    max_y = 0.0
    for child in list(sp_tree):
        if child.tag in (f'{P_NS}nvGrpSpPr', f'{P_NS}grpSpPr'):
            continue
        box = _node_box_emu(child)
        if not box:
            continue
        x, y, cx, cy = box
        ny, nw, nh = y / sh, cx / sw, cy / sh
        if nw >= 0.85 and nh >= 0.85:
            continue
        if nw <= 0.001 and nh <= 0.001:
            continue
        body_nodes.append((child, x, y, cx, cy))
        min_y = min(min_y, ny)
        max_y = max(max_y, ny + nh)

    if not body_nodes or max_y <= min_y:
        return
    if 0.15 <= min_y <= 0.195 and max_y <= 0.945:
        return

    avail = target_bot - target_top
    span = max_y - min_y
    if span <= avail:
        sy = 1.0
        new_top = target_top + min(0.025, (avail - span) * 0.22)
    else:
        sy = avail / span
        new_top = target_top

    for child, x, y, cx, cy in body_nodes:
        xfrm = child.find('./p:spPr/a:xfrm', NS)
        if xfrm is None:
            xfrm = child.find('./p:grpSpPr/a:xfrm', NS)
        if xfrm is None:
            xfrm = child.find('./p:xfrm', NS)
        if xfrm is None:
            continue
        off = xfrm.find('a:off', NS)
        ext = xfrm.find('a:ext', NS)
        if off is None or ext is None:
            continue
        ny = y / sh
        nh = cy / sh
        mapped_y = new_top + (ny - min_y) * sy
        mapped_h = nh * sy
        off.attrib['y'] = str(int(round(mapped_y * sh)))
        if sy != 1.0:
            ext.attrib['cy'] = str(max(12700, int(round(mapped_h * sh))))


def _extract_color_token(el, color_map=None):
    """Parse an OOXML color child (<a:schemeClr> / <a:srgbClr> / <a:sysClr>) with tint/shade/lumMod/lumOff/alpha."""
    if el is None:
        return None
    cmap = {str(k).upper().lstrip('#'): v for k, v in (color_map or {}).items() if isinstance(v, dict)}

    def _mods(node, base):
        for tag_name, key in (
            ('lumMod', 'lumMod'), ('lumOff', 'lumOff'),
            ('alpha', 'alpha'), ('tint', 'tint'), ('shade', 'shade'),
        ):
            m = node.find(f'a:{tag_name}', NS)
            if m is not None and m.attrib.get('val'):
                try:
                    base[key] = round(int(m.attrib['val']) / 100000.0, 4)
                except ValueError:
                    pass
        return base

    sch = el.find('a:schemeClr', NS)
    if sch is not None and sch.attrib.get('val'):
        alias = {'tx1': 'dk1', 'bg1': 'lt1', 'tx2': 'dk2', 'bg2': 'lt2'}.get(sch.attrib['val'], sch.attrib['val'])
        return _mods(sch, {'scheme': alias})

    srgb = el.find('a:srgbClr', NS)
    if srgb is not None and srgb.attrib.get('val'):
        val = srgb.attrib['val'].upper()
        if re.fullmatch(r'[0-9A-F]{6}', val):
            if val in cmap and cmap[val].get('scheme'):
                tok = {'scheme': cmap[val]['scheme']}
                if 'lumMod' in cmap[val]:
                    tok['lumMod'] = round(float(cmap[val]['lumMod']) / 100000.0, 4) if float(cmap[val]['lumMod']) > 2 else float(cmap[val]['lumMod'])
                if 'lumOff' in cmap[val]:
                    tok['lumOff'] = round(float(cmap[val]['lumOff']) / 100000.0, 4) if float(cmap[val]['lumOff']) > 2 else float(cmap[val]['lumOff'])
                return _mods(srgb, tok)
            return _mods(srgb, {'srgb': val})

    sys_c = el.find('a:sysClr', NS)
    if sys_c is not None and sys_c.attrib.get('lastClr'):
        val = sys_c.attrib['lastClr'].upper()
        if re.fullmatch(r'[0-9A-F]{6}', val):
            return _mods(sys_c, {'srgb': val})
    return None


def _extract_fill(sp_pr, style_el, color_map=None):
    if sp_pr is not None:
        if sp_pr.find('a:noFill', NS) is not None:
            return {'kind': 'none'}
        sf = sp_pr.find('a:solidFill', NS)
        if sf is not None:
            tok = _extract_color_token(sf, color_map)
            return {'kind': 'solid', 'color': tok} if tok else {'kind': 'none'}
        gf = sp_pr.find('a:gradFill', NS)
        if gf is not None:
            stops = []
            for gs in gf.findall('./a:gsLst/a:gs', NS):
                pos = 0.0
                try:
                    pos = round(int(gs.attrib.get('pos', 0)) / 1000.0, 1)
                except ValueError:
                    pass
                tok = _extract_color_token(gs, color_map)
                if tok:
                    stops.append({'pos': pos, 'color': tok})
            lin = gf.find('a:lin', NS)
            # OOXML angle: 0 = left-to-right (CSS 90deg), 5400000 = 90deg top-to-bottom (CSS 180deg)
            css_angle = 135
            if lin is not None and lin.attrib.get('ang'):
                try:
                    ooxml_deg = int(lin.attrib['ang']) / 60000.0
                    css_angle = round((ooxml_deg + 90.0) % 360.0, 1)
                except ValueError:
                    pass
            if stops:
                stops.sort(key=lambda s: s['pos'])
                return {'kind': 'gradient', 'angle': css_angle, 'stops': stops}
    if style_el is not None:
        fref = style_el.find('a:fillRef', NS)
        if fref is not None and int(fref.attrib.get('idx', '0') or 0) > 0:
            tok = _extract_color_token(fref, color_map)
            if tok:
                return {'kind': 'solid', 'color': tok}
    return {'kind': 'none'}


def _extract_stroke(sp_pr, style_el, color_map=None):
    ln = sp_pr.find('a:ln', NS) if sp_pr is not None else None
    if ln is not None:
        if ln.find('a:noFill', NS) is not None:
            return None
        sf = ln.find('a:solidFill', NS)
        tok = _extract_color_token(sf, color_map) if sf is not None else None
        if not tok:
            gf = ln.find('a:gradFill', NS)
            if gf is not None:
                gs0 = gf.find('./a:gsLst/a:gs', NS)
                tok = _extract_color_token(gs0, color_map) if gs0 is not None else None
        if tok:
            w_emu = int(ln.attrib.get('w', 12700) or 12700)
            dash_el = ln.find('a:prstDash', NS)
            dash_val = dash_el.attrib.get('val', 'solid') if dash_el is not None else 'solid'
            dash = 'dot' if 'dot' in dash_val else ('dash' if 'dash' in dash_val else 'solid')
            return {'color': tok, 'widthPt': round(max(0.5, w_emu / 12700.0), 2), 'dash': dash}
    if style_el is not None and ln is None:
        lref = style_el.find('a:lnRef', NS)
        if lref is not None and int(lref.attrib.get('idx', '0') or 0) > 0:
            tok = _extract_color_token(lref, color_map)
            if tok:
                return {'color': tok, 'widthPt': 1.0, 'dash': 'solid'}
    return None


def _extract_shadow(sp_pr, color_map=None):
    if sp_pr is None:
        return None
    shdw = sp_pr.find('./a:effectLst/a:outerShdw', NS)
    if shdw is None:
        return None
    tok = _extract_color_token(shdw, color_map) or {'srgb': '0F172A', 'alpha': 0.12}
    blur = round(int(shdw.attrib.get('blurRad', 50800) or 50800) / 12700.0, 2)
    dist = round(int(shdw.attrib.get('dist', 25400) or 25400) / 12700.0, 2)
    ang = round(int(shdw.attrib.get('dir', 5400000) or 5400000) / 60000.0, 1)
    return {'blurPt': min(16.0, blur), 'distPt': min(10.0, dist), 'angle': ang, 'color': tok}


def _extract_cust_geom(sp_pr, w_emu, h_emu):
    cg = sp_pr.find('a:custGeom', NS) if sp_pr is not None else None
    if cg is None:
        return None, None
    path_el = cg.find('./a:pathLst/a:path', NS)
    if path_el is None:
        return None, None
    pw = int(path_el.attrib.get('w', 0) or 0) or max(1, int(w_emu))
    ph = int(path_el.attrib.get('h', 0) or 0) or max(1, int(h_emu))
    cmds = []
    for cmd in path_el:
        tag = cmd.tag.split('}')[-1]
        if tag == 'moveTo':
            pt = cmd.find('a:pt', NS)
            if pt is not None:
                cmds.append(f"M {pt.attrib.get('x', 0)} {pt.attrib.get('y', 0)}")
        elif tag == 'lnTo':
            pt = cmd.find('a:pt', NS)
            if pt is not None:
                cmds.append(f"L {pt.attrib.get('x', 0)} {pt.attrib.get('y', 0)}")
        elif tag == 'cubicBezTo':
            pts = cmd.findall('a:pt', NS)
            if len(pts) == 3:
                cmds.append(
                    f"C {pts[0].attrib.get('x', 0)} {pts[0].attrib.get('y', 0)} "
                    f"{pts[1].attrib.get('x', 0)} {pts[1].attrib.get('y', 0)} "
                    f"{pts[2].attrib.get('x', 0)} {pts[2].attrib.get('y', 0)}"
                )
        elif tag == 'quadBezTo':
            pts = cmd.findall('a:pt', NS)
            if len(pts) == 2:
                cmds.append(
                    f"Q {pts[0].attrib.get('x', 0)} {pts[0].attrib.get('y', 0)} "
                    f"{pts[1].attrib.get('x', 0)} {pts[1].attrib.get('y', 0)}"
                )
        elif tag == 'close':
            cmds.append('Z')
    if not cmds:
        return None, None
    return ' '.join(cmds), [pw, ph]


def _extract_text_body(sp_el, style_el, color_map=None):
    tx = sp_el.find('p:txBody', NS)
    if tx is None:
        return None
    body_pr = tx.find('a:bodyPr', NS)
    anchor = (body_pr.attrib.get('anchor', 't') if body_pr is not None else 't') or 't'
    insets = [
        round(int(body_pr.attrib.get('lIns', 91440) or 91440) / 12700.0, 2) if body_pr is not None else 7.2,
        round(int(body_pr.attrib.get('tIns', 45720) or 45720) / 12700.0, 2) if body_pr is not None else 3.6,
        round(int(body_pr.attrib.get('rIns', 91440) or 91440) / 12700.0, 2) if body_pr is not None else 7.2,
        round(int(body_pr.attrib.get('bIns', 45720) or 45720) / 12700.0, 2) if body_pr is not None else 3.6,
    ]
    # Default font color from <p:style><a:fontRef>
    default_color = None
    if style_el is not None:
        fref = style_el.find('a:fontRef', NS)
        if fref is not None:
            default_color = _extract_color_token(fref, color_map)

    lst_def_sz = None
    lst_def_clr = None
    lst = tx.find('a:lstStyle', NS)
    if lst is not None:
        lvl1 = lst.find('./a:lvl1pPr/a:defRPr', NS)
        if lvl1 is not None:
            if lvl1.attrib.get('sz'):
                try:
                    lst_def_sz = round(int(lvl1.attrib['sz']) / 100.0, 1)
                except ValueError:
                    pass
            sf = lvl1.find('a:solidFill', NS)
            if sf is not None:
                lst_def_clr = _extract_color_token(sf, color_map)

    paragraphs = []
    has_any_text = False
    for p_el in tx.findall('a:p', NS):
        ppr = p_el.find('a:pPr', NS)
        align = (ppr.attrib.get('algn', 'l') if ppr is not None else 'l') or 'l'
        bullet = None
        bullet_color = None
        p_def_sz = lst_def_sz
        p_def_clr = lst_def_clr or default_color
        p_def_bold = False
        space_after = 0.0
        line_height = 1.28

        if ppr is not None:
            if ppr.find('a:buNone', NS) is None:
                bch = ppr.find('a:buChar', NS)
                if bch is not None and bch.attrib.get('char'):
                    ch_val = bch.attrib['char']
                    bullet = '•' if ord(ch_val[0]) in (0xF06C, 0xF0A7, 0xF0B7, 0x2022, 0x25CF, 0x25AA) else ch_val
                elif ppr.find('a:buAutoNum', NS) is not None:
                    bullet = '•'
                bclr = ppr.find('a:buClr', NS)
                if bclr is not None:
                    bullet_color = _extract_color_token(bclr, color_map)
            def_rpr = ppr.find('a:defRPr', NS)
            if def_rpr is not None:
                if def_rpr.attrib.get('sz'):
                    try:
                        p_def_sz = round(int(def_rpr.attrib['sz']) / 100.0, 1)
                    except ValueError:
                        pass
                if def_rpr.attrib.get('b') == '1':
                    p_def_bold = True
                sf = def_rpr.find('a:solidFill', NS)
                if sf is not None:
                    p_def_clr = _extract_color_token(sf, color_map) or p_def_clr
            spc_aft = ppr.find('./a:spcAft/a:spcPts', NS)
            if spc_aft is not None and spc_aft.attrib.get('val'):
                try:
                    space_after = round(int(spc_aft.attrib['val']) / 100.0, 1)
                except ValueError:
                    pass
            ln_spc = ppr.find('./a:lnSpc/a:spcPct', NS)
            if ln_spc is not None and ln_spc.attrib.get('val'):
                try:
                    line_height = round(max(1.0, min(2.2, int(ln_spc.attrib['val']) / 100000.0)), 2)
                except ValueError:
                    pass

        runs = []
        for ch in p_el:
            tag = ch.tag.split('}')[-1]
            if tag == 'r':
                t_el = ch.find('a:t', NS)
                txt = t_el.text if (t_el is not None and t_el.text) else ''
                if not txt:
                    continue
                has_any_text = True
                rpr = ch.find('a:rPr', NS)
                sz = p_def_sz or 14.0
                bold = p_def_bold
                italic = False
                underline = False
                font_family = ''
                letter_spacing_pt = 0.0
                clr = p_def_clr
                if rpr is not None:
                    if rpr.attrib.get('sz'):
                        try:
                            sz = round(int(rpr.attrib['sz']) / 100.0, 1)
                        except ValueError:
                            pass
                    if 'b' in rpr.attrib:
                        bold = rpr.attrib.get('b') == '1'
                    if 'i' in rpr.attrib:
                        italic = rpr.attrib.get('i') == '1'
                    if rpr.attrib.get('u') not in (None, '', 'none'):
                        underline = True
                    if rpr.attrib.get('spc'):
                        try:
                            letter_spacing_pt = round(int(rpr.attrib['spc']) / 100.0, 2)
                        except ValueError:
                            pass
                    ea_el = rpr.find('a:ea', NS)
                    lat_el = rpr.find('a:latin', NS)
                    tf = (ea_el.attrib.get('typeface', '') if ea_el is not None else '') or (lat_el.attrib.get('typeface', '') if lat_el is not None else '')
                    if tf and not tf.startswith('+'):
                        font_family = tf
                    sf = rpr.find('a:solidFill', NS)
                    if sf is not None:
                        clr = _extract_color_token(sf, color_map) or clr
                    else:
                        gf = rpr.find('a:gradFill', NS)
                        if gf is not None:
                            gs0 = gf.find('./a:gsLst/a:gs', NS)
                            if gs0 is not None:
                                clr = _extract_color_token(gs0, color_map) or clr
                run_obj = {'text': txt, 'sizePt': sz, 'bold': bold, 'italic': italic, 'color': clr}
                if underline:
                    run_obj['underline'] = True
                if font_family:
                    run_obj['fontFamily'] = font_family
                if letter_spacing_pt:
                    run_obj['letterSpacingPt'] = letter_spacing_pt
                runs.append(run_obj)
            elif tag == 'br':
                runs.append({'text': '\n', 'sizePt': p_def_sz or 14.0, 'bold': False, 'italic': False, 'color': p_def_clr})
            elif tag == 'fld':
                t_el = ch.find('a:t', NS)
                txt = t_el.text if (t_el is not None and t_el.text) else ''
                if txt:
                    has_any_text = True
                    runs.append({'text': txt, 'sizePt': p_def_sz or 12.0, 'bold': p_def_bold, 'italic': False, 'color': p_def_clr})

        paragraphs.append({
            'align': align,
            'bullet': bullet,
            'bulletColor': bullet_color,
            'spaceAfterPt': space_after,
            'lineHeight': line_height,
            'runs': runs,
        })

    if not has_any_text:
        return None
    return {'anchor': anchor, 'insetsPt': insets, 'paragraphs': paragraphs}


def extract_slide_vector_scene(pptx_bytes, slide_no=1, color_map=None):
    """Extract an exact Retina-ready OOXML Vector Scene Graph (shapes, gradients, borders, shadows, text runs, images, tables) from a slide."""
    with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as zf:
        ordered = ordered_slide_parts(zf)
        if not ordered:
            return {'version': 1, 'slideWidthPt': 960.0, 'slideHeightPt': 540.0, 'themeColors': dict(DEFAULT_THEME_COLORS), 'background': None, 'nodes': []}
        target_part = ordered[0][1]
        for sno, part, _ in ordered:
            if sno == int(slide_no or 1):
                target_part = part
                break

        sw, sh = SLIDE_W_EMU, SLIDE_H_EMU
        pres = ET.fromstring(zf.read('ppt/presentation.xml'))
        sz = pres.find('.//p:sldSz', NS)
        if sz is not None:
            sw = max(1, int(sz.attrib.get('cx', sw)))
            sh = max(1, int(sz.attrib.get('cy', sh)))

        # Read theme colors for non-accent scheme resolution
        theme_colors = dict(DEFAULT_THEME_COLORS)
        for m in sorted(zf.namelist()):
            if re.fullmatch(r'ppt/theme/theme\d*\.xml', m):
                try:
                    t_clrs, _ = parse_theme_colors(zf.read(m))
                    theme_colors.update(t_clrs)
                    break
                except Exception:
                    pass

        # Map slide rels so we know which image rIds are browser-renderable
        rpath = posixpath.join('ppt/slides/_rels', posixpath.basename(target_part) + '.rels')
        rel_targets = {}
        if rpath in zf.namelist():
            r_root = ET.fromstring(zf.read(rpath))
            for rel in r_root:
                rid = rel.attrib.get('Id', '')
                tgt = rel.attrib.get('Target', '')
                if rid and tgt:
                    rel_targets[rid] = tgt.lower()

        s_root = ET.fromstring(zf.read(target_part))
        bg_el = s_root.find('./p:cSld/p:bg/p:bgPr', NS)
        bg_fill = _extract_fill(bg_el, None, color_map) if bg_el is not None else None
        if bg_fill and bg_fill.get('kind') == 'none':
            bg_fill = None

        sp_tree = s_root.find('./p:cSld/p:spTree', NS)
        nodes = []
        table_idx_box = [0]

        def map_box(xfrm_el, tx, ty, sx, sy):
            if xfrm_el is None:
                return None, 0.0, False, False, 0, 0
            off = xfrm_el.find('a:off', NS)
            ext = xfrm_el.find('a:ext', NS)
            if off is None or ext is None:
                return None, 0.0, False, False, 0, 0
            x = tx + int(off.attrib.get('x', 0)) * sx
            y = ty + int(off.attrib.get('y', 0)) * sy
            cx = int(ext.attrib.get('cx', 0)) * sx
            cy = int(ext.attrib.get('cy', 0)) * sy
            rot = round(int(xfrm_el.attrib.get('rot', 0) or 0) / 60000.0, 1)
            fh = xfrm_el.attrib.get('flipH') == '1'
            fv = xfrm_el.attrib.get('flipV') == '1'
            return [round(x / sw, 5), round(y / sh, 5), round(cx / sw, 5), round(cy / sh, 5)], rot, fh, fv, cx, cy

        def walk_tree(container, tx, ty, sx, sy):
            if container is None:
                return
            for child in list(container):
                if not child.tag.startswith(P_NS):
                    continue
                local = child.tag[len(P_NS):]
                if local == 'grpSp':
                    gxfrm = child.find('./p:grpSpPr/a:xfrm', NS)
                    if gxfrm is None:
                        walk_tree(child, tx, ty, sx, sy)
                        continue
                    goff = gxfrm.find('a:off', NS)
                    gext = gxfrm.find('a:ext', NS)
                    choff = gxfrm.find('a:chOff', NS)
                    chext = gxfrm.find('a:chExt', NS)
                    if None in (goff, gext, choff, chext):
                        walk_tree(child, tx, ty, sx, sy)
                        continue
                    gx = int(goff.attrib.get('x', 0))
                    gy = int(goff.attrib.get('y', 0))
                    gcx = max(1, int(gext.attrib.get('cx', 1)))
                    gcy = max(1, int(gext.attrib.get('cy', 1)))
                    chx = int(choff.attrib.get('x', 0))
                    chy = int(choff.attrib.get('y', 0))
                    chcx = max(1, int(chext.attrib.get('cx', 1)))
                    chcy = max(1, int(chext.attrib.get('cy', 1)))
                    nsx = sx * (gcx / chcx)
                    nsy = sy * (gcy / chcy)
                    ntx = tx + gx * sx - chx * nsx
                    nty = ty + gy * sy - chy * nsy
                    walk_tree(child, ntx, nty, nsx, nsy)
                elif local == 'sp':
                    cnv = child.find('./p:nvSpPr/p:cNvPr', NS)
                    if cnv is not None and cnv.attrib.get('hidden') == '1':
                        continue
                    sp_id = cnv.attrib.get('id', '') if cnv is not None else ''
                    name = cnv.attrib.get('name', '') if cnv is not None else ''
                    sp_pr = child.find('p:spPr', NS)
                    style_el = child.find('p:style', NS)
                    box, rot, fh, fv, cx_emu, cy_emu = map_box(sp_pr.find('a:xfrm', NS) if sp_pr is not None else None, tx, ty, sx, sy)
                    if not box or (box[2] <= 0.0005 and box[3] <= 0.0005):
                        continue
                    fill = _extract_fill(sp_pr, style_el, color_map)
                    stroke = _extract_stroke(sp_pr, style_el, color_map)
                    shadow = _extract_shadow(sp_pr, color_map)
                    text = _extract_text_body(child, style_el, color_map)
                    prst_el = sp_pr.find('a:prstGeom', NS) if sp_pr is not None else None
                    geom = prst_el.attrib.get('prst', 'rect') if prst_el is not None else 'rect'
                    adj = None
                    if prst_el is not None:
                        gd = prst_el.find('./a:avLst/a:gd', NS)
                        if gd is not None and gd.attrib.get('fmla', '').startswith('val '):
                            try:
                                adj = int(gd.attrib['fmla'].split()[-1])
                            except ValueError:
                                pass
                    svg_path, svg_vb = (None, None)
                    if prst_el is None:
                        svg_path, svg_vb = _extract_cust_geom(sp_pr, cx_emu, cy_emu)
                        if svg_path:
                            geom = 'custom'
                    if fill.get('kind') == 'none' and not stroke and not text:
                        continue
                    nodes.append({
                        'kind': 'shape',
                        'id': f'sp:{sp_id}' if sp_id else f'sp:anon_{len(nodes)}',
                        'spId': sp_id,
                        'name': name,
                        'box': box,
                        'rot': rot,
                        'flipH': fh,
                        'flipV': fv,
                        'geom': geom,
                        'adj': adj,
                        'svgPath': svg_path,
                        'svgViewBox': svg_vb,
                        'fill': fill,
                        'stroke': stroke,
                        'shadow': shadow,
                        'text': text,
                    })
                elif local == 'cxnSp':
                    cnv = child.find('./p:nvCxnSpPr/p:cNvPr', NS)
                    cxn_id = cnv.attrib.get('id', '') if cnv is not None else ''
                    sp_pr = child.find('p:spPr', NS)
                    style_el = child.find('p:style', NS)
                    box, rot, fh, fv, _, _ = map_box(sp_pr.find('a:xfrm', NS) if sp_pr is not None else None, tx, ty, sx, sy)
                    stroke = _extract_stroke(sp_pr, style_el, color_map)
                    if box and stroke:
                        nodes.append({'kind': 'line', 'id': f'cxn:{cxn_id}' if cxn_id else f'cxn:{len(nodes)}', 'box': box, 'rot': rot, 'flipH': fh, 'flipV': fv, 'stroke': stroke})
                elif local == 'pic':
                    cnv = child.find('./p:nvPicPr/p:cNvPr', NS)
                    if cnv is not None and cnv.attrib.get('hidden') == '1':
                        continue
                    pic_id = cnv.attrib.get('id', '') if cnv is not None else ''
                    name = cnv.attrib.get('name', '') if cnv is not None else ''
                    blip = child.find('./p:blipFill/a:blip', NS)
                    rid = blip.attrib.get(f'{R_NS}embed', '') if blip is not None else ''
                    if not rid or rid not in rel_targets:
                        continue
                    tgt_lower = rel_targets[rid]
                    if tgt_lower.endswith(('.emf', '.wmf')):
                        continue
                    sp_pr = child.find('p:spPr', NS)
                    box, rot, fh, fv, _, _ = map_box(sp_pr.find('a:xfrm', NS) if sp_pr is not None else None, tx, ty, sx, sy)
                    if not box or box[2] <= 0.001 or box[3] <= 0.001:
                        continue
                    prst_el = sp_pr.find('a:prstGeom', NS) if sp_pr is not None else None
                    geom = prst_el.attrib.get('prst', 'rect') if prst_el is not None else 'rect'
                    adj = None
                    if prst_el is not None:
                        gd = prst_el.find('./a:avLst/a:gd', NS)
                        if gd is not None and gd.attrib.get('fmla', '').startswith('val '):
                            try:
                                adj = int(gd.attrib['fmla'].split()[-1])
                            except ValueError:
                                pass
                    crop = None
                    sr = child.find('./p:blipFill/a:srcRect', NS)
                    if sr is not None and any(k in sr.attrib for k in ('l', 't', 'r', 'b')):
                        try:
                            crop = [
                                round(int(sr.attrib.get('l', 0)) / 100000.0, 4),
                                round(int(sr.attrib.get('t', 0)) / 100000.0, 4),
                                round(int(sr.attrib.get('r', 0)) / 100000.0, 4),
                                round(int(sr.attrib.get('b', 0)) / 100000.0, 4),
                            ]
                        except ValueError:
                            pass
                    nodes.append({
                        'kind': 'image',
                        'id': f'pic:{pic_id}' if pic_id else f'pic:{len(nodes)}',
                        'picId': pic_id,
                        'rid': rid,
                        'name': name,
                        'box': box,
                        'rot': rot,
                        'geom': geom,
                        'adj': adj,
                        'crop': crop,
                    })
                elif local == 'graphicFrame':
                    tbl = child.find('.//a:tbl', NS)
                    if tbl is None:
                        continue
                    box, _, _, _, _, _ = map_box(child.find('p:xfrm', NS), tx, ty, sx, sy)
                    if not box:
                        continue
                    cols = [max(1, int(gc.attrib.get('w', 1))) for gc in tbl.findall('./a:tblGrid/a:gridCol', NS)]
                    col_sum = sum(cols) or 1
                    col_w = [round(c / col_sum, 4) for c in cols]
                    rows_out = []
                    for tr in tbl.findall('a:tr', NS):
                        r_cells = []
                        for tc in tr.findall('a:tc', NS):
                            if tc.attrib.get('hMerge') == '1' or tc.attrib.get('vMerge') == '1':
                                continue
                            txt = ''.join(t.text for t in tc.findall('.//a:t', NS) if t.text).strip()
                            tc_pr = tc.find('a:tcPr', NS)
                            fill_tok = _extract_color_token(tc_pr.find('a:solidFill', NS), color_map) if tc_pr is not None else None
                            rpr = tc.find('.//a:rPr', NS)
                            txt_clr = _extract_color_token(rpr.find('a:solidFill', NS), color_map) if rpr is not None else None
                            sz_pt = round(int(rpr.attrib['sz']) / 100.0, 1) if (rpr is not None and rpr.attrib.get('sz')) else 11.0
                            bold = bool(rpr is not None and rpr.attrib.get('b') == '1')
                            ppr = tc.find('.//a:pPr', NS)
                            algn = (ppr.attrib.get('algn', 'l') if ppr is not None else 'l') or 'l'
                            r_cells.append({
                                'text': txt,
                                'fill': fill_tok,
                                'color': txt_clr,
                                'sizePt': sz_pt,
                                'bold': bold,
                                'align': algn,
                                'colSpan': int(tc.attrib.get('gridSpan', 1) or 1),
                                'rowSpan': int(tc.attrib.get('rowSpan', 1) or 1),
                            })
                        rows_out.append(r_cells)
                    nodes.append({
                        'kind': 'table',
                        'id': f'tbl:{table_idx_box[0]}',
                        'tableIndex': table_idx_box[0],
                        'box': box,
                        'colWidths': col_w,
                        'rows': rows_out,
                    })
                    table_idx_box[0] += 1

        walk_tree(sp_tree, 0.0, 0.0, 1.0, 1.0)
        return {
            'version': 1,
            'slideWidthPt': round(sw / 12700.0, 1),
            'slideHeightPt': round(sh / 12700.0, 1),
            'themeColors': theme_colors,
            'background': bg_fill,
            'nodes': nodes,
        }


def get_slide_media_asset(pptx_bytes, rid, slide_no=1):
    """Return raw image bytes and MIME type for a slide's embedded image relationship rId."""
    if not re.fullmatch(r'rId\d{1,6}', str(rid or '')):
        raise PptxError('无效的媒体关系标识。', 422)
    with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as zf:
        ordered = ordered_slide_parts(zf)
        if not ordered:
            raise PptxError('幻灯片不存在。', 404)
        target_part = ordered[0][1]
        for sno, part, _ in ordered:
            if sno == int(slide_no or 1):
                target_part = part
                break
        rpath = posixpath.join('ppt/slides/_rels', posixpath.basename(target_part) + '.rels')
        if rpath not in zf.namelist():
            raise PptxError('幻灯片媒体关系不存在。', 404)
        r_root = ET.fromstring(zf.read(rpath))
        for rel in r_root:
            if rel.attrib.get('Id') == rid and rel.attrib.get('TargetMode') != 'External':
                tgt = rel.attrib.get('Target', '')
                resolved = tgt.lstrip('/') if tgt.startswith('/') else posixpath.normpath(posixpath.join('ppt/slides', tgt))
                if resolved not in zf.namelist():
                    raise PptxError('嵌入图片资源缺失。', 404)
                ext = posixpath.splitext(resolved)[1].lower()
                mime_map = {
                    '.png': 'image/png',
                    '.jpg': 'image/jpeg',
                    '.jpeg': 'image/jpeg',
                    '.svg': 'image/svg+xml',
                    '.gif': 'image/gif',
                    '.webp': 'image/webp',
                }
                mime = mime_map.get(ext, 'application/octet-stream')
                return {'payload': zf.read(resolved), 'mime': mime}
        raise PptxError('指定的嵌入图片不存在。', 404)


# -------------------- Bidirectional Lossless OOXML Calibration Writer --------------------

def recolor_icon_png_bytes(raw_bytes, target_hex):
    """Recolor a raster PNG/JPG icon smoothly to target_hex while preserving transparency, shading, and white interior glyphs."""
    t_clean = clean_hex(target_hex)
    if not t_clean:
        return raw_bytes
    try:
        from PIL import Image
        import colorsys
    except ImportError:
        return raw_bytes
    try:
        img = Image.open(io.BytesIO(raw_bytes)).convert('RGBA')
    except Exception:
        return raw_bytes
    tr = int(t_clean[0:2], 16)
    tg = int(t_clean[2:4], 16)
    tb = int(t_clean[4:6], 16)
    th, tl, ts = colorsys.rgb_to_hls(tr / 255.0, tg / 255.0, tb / 255.0)
    px = list(img.get_flattened_data() if hasattr(img, 'get_flattened_data') else img.getdata())
    out = []
    for r, g, b, a in px:
        if a == 0:
            out.append((0, 0, 0, 0))
            continue
        h, l, s = colorsys.rgb_to_hls(r / 255.0, g / 255.0, b / 255.0)
        # Keep pure-white interior glyphs (e.g. white icon inside solid badge) crisp white!
        if s < 0.08 and l >= 0.90:
            out.append((r, g, b, a))
        elif s >= 0.12:
            # Colored icon strokes, solid badges, and soft pastel circles -> remap hue to target_hex cleanly
            ns = min(1.0, ts * min(1.2, s / 0.55))
            if l <= 0.62:
                nl = max(0.08, min(0.92, tl + (l - 0.50) * 0.45))
            else:
                nl = l
            nr, ng, nb = colorsys.hls_to_rgb(th, nl, ns)
            out.append((int(round(nr * 255)), int(round(ng * 255)), int(round(nb * 255)), a))
        else:
            # Dark/gray monochrome icon -> map black (l=0) to target_rgb and white (l=0.9) to white
            t = min(1.0, l / 0.90)
            nr = int(round(tr + (255 - tr) * t))
            ng = int(round(tg + (255 - tg) * t))
            nb = int(round(tb + (255 - tb) * t))
            out.append((nr, ng, nb, a))
    img.putdata(out)
    buf = io.BytesIO()
    img.save(buf, format='PNG', optimize=True)
    return buf.getvalue()


def _make_ooxml_color_el(role='', custom_hex='', alpha=None, lum_mod=None, lum_off=None):
    """Create <a:schemeClr> or <a:srgbClr> with optional alpha / lumMod / lumOff child modifiers."""
    if role in ('accent1', 'accent2', 'dk1', 'dk2', 'lt1', 'lt2'):
        el = ET.Element(f'{A_NS}schemeClr', {'val': role})
    elif custom_hex and re.fullmatch(r'[0-9A-Fa-f]{6}', str(custom_hex).lstrip('#')):
        el = ET.Element(f'{A_NS}srgbClr', {'val': str(custom_hex).lstrip('#').upper()})
    else:
        el = ET.Element(f'{A_NS}schemeClr', {'val': 'accent1'})
    if lum_mod is not None:
        ET.SubElement(el, f'{A_NS}lumMod', {'val': str(int(round(float(lum_mod) * 100000)))})
    if lum_off is not None:
        ET.SubElement(el, f'{A_NS}lumOff', {'val': str(int(round(float(lum_off) * 100000)))})
    if alpha is not None and float(alpha) < 0.999:
        a_val = max(1000, min(100000, int(round(float(alpha) * 100000))))
        ET.SubElement(el, f'{A_NS}alpha', {'val': str(a_val)})
    return el


def _clear_fill_children(parent_el):
    for child in list(parent_el):
        if child.tag.split('}')[-1] in ('noFill', 'solidFill', 'gradFill', 'pattFill'):
            parent_el.remove(child)


def _insert_fill_before_ln(parent_el, fill_el):
    """Insert fill element in OOXML schema order (before <a:ln> / <a:effectLst>)."""
    idx = len(list(parent_el))
    for i, ch in enumerate(list(parent_el)):
        if ch.tag.split('}')[-1] in ('ln', 'effectLst', 'scene3d', 'sp3d', 'extLst'):
            idx = i
            break
    parent_el.insert(idx, fill_el)


def _apply_rich_text_to_shape(node, op):
    """Write full PPT-grade rich text (anchor, multi-paragraph align/lineHeight/spaceAfter/bullets, multi-run font/size/bold/italic/underline/spacing/color) to <p:txBody>."""
    tx_body = node.find('p:txBody', NS)
    if tx_body is None:
        tx_body = ET.SubElement(node, f'{P_NS}txBody')
        ET.SubElement(tx_body, f'{A_NS}bodyPr', {'wrap': 'square', 'anchor': 'ctr', 'lIns': '45720', 'rIns': '45720', 'tIns': '22860', 'bIns': '22860'})
        ET.SubElement(tx_body, f'{A_NS}lstStyle')
    body_pr = tx_body.find('a:bodyPr', NS)
    if body_pr is None:
        body_pr = ET.Element(f'{A_NS}bodyPr', {'wrap': 'square'})
        tx_body.insert(0, body_pr)
    if op.get('anchor') in ('t', 'ctr', 'b'):
        body_pr.attrib['anchor'] = op['anchor']

    paragraphs = op.get('paragraphs')
    if not isinstance(paragraphs, list) or not paragraphs:
        return

    for old_p in list(tx_body.findall('a:p', NS)):
        tx_body.remove(old_p)

    for para in paragraphs:
        if not isinstance(para, dict):
            continue
        p_el = ET.SubElement(tx_body, f'{A_NS}p')
        ppr = ET.SubElement(p_el, f'{A_NS}pPr')
        algn = para.get('align')
        if algn in ('l', 'ctr', 'r', 'just'):
            ppr.attrib['algn'] = algn
        lh = para.get('lineHeight')
        if lh is not None:
            try:
                pct = max(90000, min(250000, int(round(float(lh) * 100000))))
                ln_spc = ET.SubElement(ppr, f'{A_NS}lnSpc')
                ET.SubElement(ln_spc, f'{A_NS}spcPct', {'val': str(pct)})
            except (TypeError, ValueError):
                pass
        sa = para.get('spaceAfterPt')
        if sa is not None:
            try:
                pts = max(0, min(6000, int(round(float(sa) * 100))))
                spc_aft = ET.SubElement(ppr, f'{A_NS}spcAft')
                ET.SubElement(spc_aft, f'{A_NS}spcPts', {'val': str(pts)})
            except (TypeError, ValueError):
                pass
        bullet = para.get('bullet')
        b_clr = para.get('bulletColor')
        if bullet == 'num':
            if isinstance(b_clr, dict):
                bc_el = ET.SubElement(ppr, f'{A_NS}buClr')
                bc_el.append(_make_ooxml_color_el(b_clr.get('scheme', ''), b_clr.get('srgb', '')))
            ET.SubElement(ppr, f'{A_NS}buAutoNum', {'type': 'arabicPeriod'})
        elif bullet and str(bullet) != 'none':
            if isinstance(b_clr, dict):
                bc_el = ET.SubElement(ppr, f'{A_NS}buClr')
                bc_el.append(_make_ooxml_color_el(b_clr.get('scheme', ''), b_clr.get('srgb', '')))
            ET.SubElement(ppr, f'{A_NS}buChar', {'char': str(bullet)[:2]})
        else:
            ET.SubElement(ppr, f'{A_NS}buNone')

        runs = para.get('runs') if isinstance(para.get('runs'), list) else []
        if not runs:
            runs = [{'text': '', 'sizePt': 14}]
        for run in runs:
            if not isinstance(run, dict):
                continue
            r_el = ET.SubElement(p_el, f'{A_NS}r')
            rpr_attrs = {'lang': 'zh-CN'}
            try:
                sz_pt = max(6.0, min(96.0, float(run.get('sizePt') or 14.0)))
                rpr_attrs['sz'] = str(int(round(sz_pt * 100)))
            except (TypeError, ValueError):
                rpr_attrs['sz'] = '1400'
            rpr_attrs['b'] = '1' if run.get('bold') else '0'
            rpr_attrs['i'] = '1' if run.get('italic') else '0'
            if run.get('underline'):
                rpr_attrs['u'] = 'sng'
            if run.get('letterSpacingPt'):
                try:
                    rpr_attrs['spc'] = str(int(round(max(-2.0, min(24.0, float(run['letterSpacingPt']))) * 100)))
                except (TypeError, ValueError):
                    pass
            rpr = ET.SubElement(r_el, f'{A_NS}rPr', rpr_attrs)
            clr = run.get('color')
            if isinstance(clr, dict) and (clr.get('scheme') or clr.get('srgb')):
                sf = ET.SubElement(rpr, f'{A_NS}solidFill')
                sf.append(_make_ooxml_color_el(
                    clr.get('scheme', ''),
                    clr.get('srgb', ''),
                    alpha=clr.get('alpha'),
                    lum_mod=clr.get('lumMod'),
                    lum_off=clr.get('lumOff'),
                ))
            ff = str(run.get('fontFamily') or '').strip()
            if ff:
                ET.SubElement(rpr, f'{A_NS}latin', {'typeface': ff})
                ET.SubElement(rpr, f'{A_NS}ea', {'typeface': ff})
            t_el = ET.SubElement(r_el, f'{A_NS}t')
            t_el.text = str(run.get('text') or '')


def _apply_shape_style(node, op):
    """Apply PPT-grade shape styling: solid/gradient fill + alpha opacity, roundRect radius, stroke width/dash, shadow preset."""
    sp_pr = node.find('p:spPr', NS)
    if sp_pr is None:
        return

    # 1. Geometry & corner radius adj (0..50000)
    if 'geom' in op or 'adj' in op:
        prst_el = sp_pr.find('a:prstGeom', NS)
        geom_val = str(op.get('geom') or (prst_el.attrib.get('prst', 'roundRect') if prst_el is not None else 'roundRect'))
        if prst_el is None:
            prst_el = ET.Element(f'{A_NS}prstGeom', {'prst': geom_val})
            xfrm = sp_pr.find('a:xfrm', NS)
            insert_at = list(sp_pr).index(xfrm) + 1 if xfrm is not None else 0
            sp_pr.insert(insert_at, prst_el)
        else:
            prst_el.attrib['prst'] = geom_val
        if op.get('adj') is not None:
            av = prst_el.find('a:avLst', NS)
            if av is None:
                av = ET.SubElement(prst_el, f'{A_NS}avLst')
            for g in list(av):
                av.remove(g)
            adj_int = max(0, min(50000, int(round(float(op['adj'])))))
            ET.SubElement(av, f'{A_NS}gd', {'name': 'adj', 'fmla': f'val {adj_int}'})

    # 2. Fill (none / solid + alpha / 2-stop linear gradient + angle + alpha)
    fill_mode = op.get('fillMode')
    if fill_mode == 'none':
        _clear_fill_children(sp_pr)
        _insert_fill_before_ln(sp_pr, ET.Element(f'{A_NS}noFill'))
    elif fill_mode == 'solid':
        _clear_fill_children(sp_pr)
        sf = ET.Element(f'{A_NS}solidFill')
        sf.append(_make_ooxml_color_el(
            str(op.get('fillRole') or ''),
            str(op.get('fillHex') or ''),
            alpha=op.get('fillAlpha'),
        ))
        _insert_fill_before_ln(sp_pr, sf)
    elif fill_mode == 'gradient':
        _clear_fill_children(sp_pr)
        gf = ET.Element(f'{A_NS}gradFill')
        gs_lst = ET.SubElement(gf, f'{A_NS}gsLst')
        gs1 = ET.SubElement(gs_lst, f'{A_NS}gs', {'pos': '0'})
        gs1.append(_make_ooxml_color_el(str(op.get('fillRole') or 'accent1'), str(op.get('fillHex') or ''), alpha=op.get('fillAlpha')))
        gs2 = ET.SubElement(gs_lst, f'{A_NS}gs', {'pos': '100000'})
        gs2.append(_make_ooxml_color_el(str(op.get('gradRole2') or 'accent2'), str(op.get('gradHex2') or ''), alpha=op.get('fillAlpha')))
        ang = int(round((float(op.get('gradAngle') if op.get('gradAngle') is not None else 135) % 360) * 60000))
        ET.SubElement(gf, f'{A_NS}lin', {'ang': str(ang), 'scaled': '1'})
        _insert_fill_before_ln(sp_pr, gf)

    # 3. Stroke (role/hex + widthPt + dash)
    if any(k in op for k in ('strokeRole', 'strokeHex', 'strokeWidthPt', 'strokeDash')):
        s_role = str(op.get('strokeRole') or '')
        s_hex = str(op.get('strokeHex') or '')
        ln = sp_pr.find('a:ln', NS)
        if s_role == 'none':
            if ln is not None:
                _clear_fill_children(ln)
                ET.SubElement(ln, f'{A_NS}noFill')
        else:
            if ln is None:
                ln = ET.SubElement(sp_pr, f'{A_NS}ln', {'w': '12700'})
            if op.get('strokeWidthPt') is not None:
                try:
                    w_emu = max(3175, min(127000, int(round(float(op['strokeWidthPt']) * 12700))))
                    ln.attrib['w'] = str(w_emu)
                except (TypeError, ValueError):
                    pass
            if s_role or s_hex:
                _clear_fill_children(ln)
                sf = ET.Element(f'{A_NS}solidFill')
                sf.append(_make_ooxml_color_el(s_role, s_hex))
                ln.insert(0, sf)
            if op.get('strokeDash') in ('solid', 'dash', 'dot'):
                for pd in list(ln.findall('a:prstDash', NS)):
                    ln.remove(pd)
                d_map = {'solid': 'solid', 'dash': 'dash', 'dot': 'sysDot'}
                ET.SubElement(ln, f'{A_NS}prstDash', {'val': d_map[op['strokeDash']]})

    # 4. Outer shadow preset (none / soft / elevated)
    if 'shadow' in op:
        for old_eff in list(sp_pr.findall('a:effectLst', NS)):
            sp_pr.remove(old_eff)
        sh_mode = str(op.get('shadow') or 'none')
        if sh_mode in ('soft', 'elevated'):
            eff = ET.SubElement(sp_pr, f'{A_NS}effectLst')
            blur = '76200' if sh_mode == 'soft' else '152400'
            dist = '25400' if sh_mode == 'soft' else '63500'
            alpha_v = '14000' if sh_mode == 'soft' else '24000'
            shdw = ET.SubElement(eff, f'{A_NS}outerShdw', {'blurRad': blur, 'dist': dist, 'dir': '5400000', 'algn': 'ctr'})
            sc = ET.SubElement(shdw, f'{A_NS}srgbClr', {'val': '0F172A'})
            ET.SubElement(sc, f'{A_NS}alpha', {'val': alpha_v})

def _set_color_on_solid_fill(parent_el, role='', custom_hex=''):
    """Replace or create <a:solidFill> on parent_el with a theme schemeClr or srgbClr, preserving lumMod/lumOff/alpha."""
    existing_mods = []
    for child in list(parent_el):
        tag = child.tag.split('}')[-1]
        if tag in ('noFill', 'solidFill', 'gradFill', 'pattFill'):
            if tag == 'solidFill':
                clr = child.find('a:schemeClr', NS)
                if clr is None:
                    clr = child.find('a:srgbClr', NS)
                if clr is not None:
                    for mod in list(clr):
                        if mod.tag.split('}')[-1] in ('lumMod', 'lumOff', 'alpha'):
                            existing_mods.append(copy.deepcopy(mod))
            parent_el.remove(child)

    if role == 'none':
        ET.SubElement(parent_el, f'{A_NS}noFill')
        return

    sf = ET.SubElement(parent_el, f'{A_NS}solidFill')
    if role in ('accent1', 'accent2', 'dk1', 'dk2', 'lt1', 'lt2'):
        clr_el = ET.SubElement(sf, f'{A_NS}schemeClr', {'val': role})
    elif custom_hex and re.fullmatch(r'[0-9A-Fa-f]{6}', str(custom_hex).lstrip('#')):
        clr_el = ET.SubElement(sf, f'{A_NS}srgbClr', {'val': str(custom_hex).lstrip('#').upper()})
    else:
        clr_el = ET.SubElement(sf, f'{A_NS}schemeClr', {'val': 'accent1'})
    for m in existing_mods:
        clr_el.append(m)


def _rebind_fill_element(container_el, role='', custom_hex=''):
    """Rebind fill on a <p:spPr> or <a:ln>: updates gradient stops if gradFill exists, else sets solidFill."""
    if role == 'none':
        _set_color_on_solid_fill(container_el, role='none')
        return
    gf = container_el.find('a:gradFill', NS)
    if gf is not None and role in ('accent1', 'accent2', 'dk1', 'dk2', 'lt1', 'lt2'):
        for gs in gf.findall('./a:gsLst/a:gs', NS):
            old_clr = gs.find('a:schemeClr', NS)
            if old_clr is None:
                old_clr = gs.find('a:srgbClr', NS)
            mods = []
            if old_clr is not None:
                for m in list(old_clr):
                    if m.tag.split('}')[-1] in ('lumMod', 'lumOff', 'alpha', 'tint', 'shade'):
                        mods.append(copy.deepcopy(m))
                gs.remove(old_clr)
            new_clr = ET.SubElement(gs, f'{A_NS}schemeClr', {'val': role})
            for m in mods:
                new_clr.append(m)
        return
    _set_color_on_solid_fill(container_el, role=role, custom_hex=custom_hex)


def apply_calibration_ops_to_slide(pptx_bytes, ops=None, media_map=None):
    """Apply lossless visual calibration operations (move/resize, delete, text/font/align, color rebind, icon/image swap, reflow) directly into slide1.xml."""
    ops = ops or []
    media_map = media_map or {}
    with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as zin:
        ordered = ordered_slide_parts(zin)
        if not ordered:
            raise PptxError('版式 .pptx 中缺少有效幻灯片。', 422)
        target_part = ordered[0][1]
        rpath = posixpath.join('ppt/slides/_rels', posixpath.basename(target_part) + '.rels')
        all_files = {name: zin.read(name) for name in zin.namelist()}

    pres_root = ET.fromstring(all_files['ppt/presentation.xml'])
    sz = pres_root.find('.//p:sldSz', NS)
    sw = max(1, int(sz.attrib.get('cx', SLIDE_W_EMU))) if sz is not None else SLIDE_W_EMU
    sh = max(1, int(sz.attrib.get('cy', SLIDE_H_EMU))) if sz is not None else SLIDE_H_EMU

    s_raw = all_files[target_part]
    s_root = ET.fromstring(s_raw)
    r_raw = all_files.get(rpath)
    r_root = ET.fromstring(r_raw) if r_raw else ET.fromstring(
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="{NS["rel"]}"></Relationships>'.encode('utf-8')
    )
    ct_raw = all_files['[Content_Types].xml']
    ct_root = ET.fromstring(ct_raw)

    sp_tree = s_root.find('./p:cSld/p:spTree', NS)
    if sp_tree is None:
        raise PptxError('幻灯片结构缺失 spTree。', 422)

    # Index every shape/pic with its parent element and exact group affine transform (tx, ty, sx, sy)
    node_index = {}  # key 'sp:<id>' or 'pic:<id>' -> (node, parent, tx, ty, sx, sy)

    def index_tree(container, tx, ty, sx, sy):
        for child in list(container):
            if not child.tag.startswith(P_NS):
                continue
            local = child.tag[len(P_NS):]
            if local == 'grpSp':
                gxfrm = child.find('./p:grpSpPr/a:xfrm', NS)
                if gxfrm is not None:
                    goff = gxfrm.find('a:off', NS)
                    gext = gxfrm.find('a:ext', NS)
                    choff = gxfrm.find('a:chOff', NS)
                    chext = gxfrm.find('a:chExt', NS)
                    if None not in (goff, gext, choff, chext):
                        gx = int(goff.attrib.get('x', 0))
                        gy = int(goff.attrib.get('y', 0))
                        gcx = max(1, int(gext.attrib.get('cx', 1)))
                        gcy = max(1, int(gext.attrib.get('cy', 1)))
                        chx = int(choff.attrib.get('x', 0))
                        chy = int(choff.attrib.get('y', 0))
                        chcx = max(1, int(chext.attrib.get('cx', 1)))
                        chcy = max(1, int(chext.attrib.get('cy', 1)))
                        nsx = sx * (gcx / chcx)
                        nsy = sy * (gcy / chcy)
                        ntx = tx + gx * sx - chx * nsx
                        nty = ty + gy * sy - chy * nsy
                        index_tree(child, ntx, nty, nsx, nsy)
                        continue
                index_tree(child, tx, ty, sx, sy)
            elif local == 'sp':
                cnv = child.find('./p:nvSpPr/p:cNvPr', NS)
                sid = cnv.attrib.get('id', '') if cnv is not None else ''
                if sid:
                    node_index[f'sp:{sid}'] = (child, container, tx, ty, sx, sy)
            elif local == 'pic':
                cnv = child.find('./p:nvPicPr/p:cNvPr', NS)
                pid = cnv.attrib.get('id', '') if cnv is not None else ''
                if pid:
                    node_index[f'pic:{pid}'] = (child, container, tx, ty, sx, sy)
            elif local == 'cxnSp':
                cnv = child.find('./p:nvCxnSpPr/p:cNvPr', NS)
                cid = cnv.attrib.get('id', '') if cnv is not None else ''
                if cid:
                    node_index[f'cxn:{cid}'] = (child, container, tx, ty, sx, sy)

    index_tree(sp_tree, 0.0, 0.0, 1.0, 1.0)

    def ensure_ct_ext(ext, mime):
        existing = {el.attrib.get('Extension', '').lower() for el in ct_root if el.tag.endswith('Default')}
        if ext.lower() not in existing:
            ET.SubElement(ct_root, f'{CT_NS}Default', {'Extension': ext.lower(), 'ContentType': mime})

    used_numeric_ids = set()
    for cnv in s_root.findall('.//p:cNvPr', NS):
        try:
            used_numeric_ids.add(int(cnv.attrib.get('id', 0)))
        except ValueError:
            pass

    def alloc_numeric_id(preferred=''):
        raw = str(preferred or '').split(':')[-1]
        if raw.isdigit() and int(raw) not in used_numeric_ids:
            val = int(raw)
            used_numeric_ids.add(val)
            return str(val)
        nxt = max(used_numeric_ids or {100}) + 1
        while nxt in used_numeric_ids:
            nxt += 1
        used_numeric_ids.add(nxt)
        return str(nxt)

    def embed_media_asset(m_info):
        nonlocal media_seq
        ext = m_info.get('ext', 'png').lower()
        mime = 'image/svg+xml' if ext == 'svg' else ('image/jpeg' if ext in ('jpg', 'jpeg') else 'image/png')
        while f'ppt/media/cal_{media_seq}.{ext}' in all_files:
            media_seq += 1
        dst_part = f'ppt/media/cal_{media_seq}.{ext}'
        media_seq += 1
        all_files[dst_part] = m_info['bytes']
        ensure_ct_ext(ext, mime)
        fresh_rid = _next_slide_rid(r_root)
        ET.SubElement(r_root, f'{REL_NS}Relationship', {
            'Id': fresh_rid, 'Type': REL_TYPE_IMAGE, 'Target': posixpath.relpath(dst_part, 'ppt/slides'),
        })
        return fresh_rid

    new_rids = {}  # picId -> new embedRid
    media_seq = 1

    for op in ops:
        if not isinstance(op, dict):
            continue
        otype = str(op.get('type') or op.get('op') or '')
        nid = str(op.get('nodeId') or '')

        if otype == 'reflowSafeZone':
            _reflow_body_vertical_emu(sp_tree, sw, sh, target_top=0.165, target_bot=0.935)
            node_index.clear()
            index_tree(sp_tree, 0.0, 0.0, 1.0, 1.0)
            continue

        if otype == 'addNode':
            kind = str(op.get('kind') or 'textbox')
            box = op.get('box') if isinstance(op.get('box'), list) and len(op.get('box')) == 4 else [0.1, 0.24, 0.3, 0.1]
            nx, ny, nw, nh = [float(v) for v in box]
            x_emu, y_emu = int(round(nx * sw)), int(round(ny * sh))
            cx_emu, cy_emu = max(12700, int(round(nw * sw))), max(12700, int(round(nh * sh)))
            new_num = alloc_numeric_id(nid)
            label_esc = _esc_xml(op.get('name') or op.get('label') or kind)

            if kind == 'line':
                cxn_el = _xml_el(f'''
                <p:cxnSp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}">
                  <p:nvCxnSpPr><p:cNvPr id="{new_num}" name="{label_esc}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
                  <p:spPr>
                    <a:xfrm><a:off x="{x_emu}" y="{y_emu}"/><a:ext cx="{cx_emu}" cy="{max(12700, cy_emu)}"/></a:xfrm>
                    <a:prstGeom prst="line"><a:avLst/></a:prstGeom>
                    <a:ln w="19050"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln>
                  </p:spPr>
                </p:cxnSp>''')
                sp_tree.append(cxn_el)
                key = f'cxn:{new_num}'
                node_index[key] = (cxn_el, sp_tree, 0.0, 0.0, 1.0, 1.0)
                if nid and nid != key:
                    node_index[nid] = node_index[key]
                continue

            if kind == 'icon':
                mkey = str(op.get('mediaKey') or '')
                m_info = media_map.get(mkey)
                if m_info and m_info.get('bytes'):
                    fresh_rid = embed_media_asset(m_info)
                    pic_el = _xml_el(f'''
                    <p:pic xmlns:p="{NS['p']}" xmlns:a="{NS['a']}" xmlns:r="{NS['r']}">
                      <p:nvPicPr><p:cNvPr id="{new_num}" name="{label_esc}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
                      <p:blipFill><a:blip r:embed="{fresh_rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
                      <p:spPr>
                        <a:xfrm><a:off x="{x_emu}" y="{y_emu}"/><a:ext cx="{cx_emu}" cy="{cy_emu}"/></a:xfrm>
                        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                      </p:spPr>
                    </p:pic>''')
                    sp_tree.append(pic_el)
                    key = f'pic:{new_num}'
                    node_index[key] = (pic_el, sp_tree, 0.0, 0.0, 1.0, 1.0)
                    if nid and nid != key:
                        node_index[nid] = node_index[key]
                    new_rids[new_num] = fresh_rid
                continue

            # textbox / card / pill
            if kind == 'card':
                geom_xml = '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 8000"/></a:avLst></a:prstGeom>'
                fill_xml = '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>'
                ln_xml = '<a:ln w="12700"><a:solidFill><a:schemeClr val="accent1"><a:alpha val="35000"/></a:schemeClr></a:solidFill></a:ln>'
                eff_xml = '<a:effectLst><a:outerShdw blurRad="76200" dist="25400" dir="5400000" algn="ctr"><a:srgbClr val="0F172A"><a:alpha val="14000"/></a:srgbClr></a:outerShdw></a:effectLst>'
                def_txt = _esc_xml(op.get('text') or '模块标题\n点击编辑正文内容')
                txt_clr, txt_sz, txt_bold, txt_algn, txt_anchor = 'dk1', '1400', '0', 'l', 't'
            elif kind == 'pill':
                geom_xml = '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst></a:prstGeom>'
                fill_xml = '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>'
                ln_xml = '<a:ln><a:noFill/></a:ln>'
                eff_xml = ''
                def_txt = _esc_xml(op.get('text') or '核心亮点标签')
                txt_clr, txt_sz, txt_bold, txt_algn, txt_anchor = 'lt1', '1200', '1', 'ctr', 'ctr'
            else:
                geom_xml = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
                fill_xml = '<a:noFill/>'
                ln_xml = '<a:ln><a:noFill/></a:ln>'
                eff_xml = ''
                def_txt = _esc_xml(op.get('text') or '点击输入标题或正文')
                txt_clr, txt_sz, txt_bold, txt_algn, txt_anchor = 'dk1', '1500', '0', 'l', 'ctr'

            sp_el = _xml_el(f'''
            <p:sp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}">
              <p:nvSpPr><p:cNvPr id="{new_num}" name="{label_esc}"/><p:cNvSpPr txBox="{'1' if kind == 'textbox' else '0'}"/><p:nvPr/></p:nvSpPr>
              <p:spPr>
                <a:xfrm><a:off x="{x_emu}" y="{y_emu}"/><a:ext cx="{cx_emu}" cy="{cy_emu}"/></a:xfrm>
                {geom_xml}
                {fill_xml}
                {ln_xml}
                {eff_xml}
              </p:spPr>
              <p:txBody>
                <a:bodyPr wrap="square" anchor="{txt_anchor}" lIns="68580" rIns="68580" tIns="45720" bIns="45720"/>
                <a:lstStyle/>
                <a:p>
                  <a:pPr algn="{txt_algn}"/>
                  <a:r>
                    <a:rPr lang="zh-CN" sz="{txt_sz}" b="{txt_bold}"><a:solidFill><a:schemeClr val="{txt_clr}"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr>
                    <a:t>{def_txt}</a:t>
                  </a:r>
                </a:p>
              </p:txBody>
            </p:sp>''')
            sp_tree.append(sp_el)
            key = f'sp:{new_num}'
            node_index[key] = (sp_el, sp_tree, 0.0, 0.0, 1.0, 1.0)
            if nid and nid != key:
                node_index[nid] = node_index[key]
            continue

        entry = node_index.get(nid)
        if not entry:
            continue
        node, parent, tx, ty, sx, sy = entry

        if otype == 'delete':
            if node in list(parent):
                parent.remove(node)
            node_index.pop(nid, None)

        elif otype == 'duplicate':
            new_nid = str(op.get('newNodeId') or '')
            cloned = copy.deepcopy(node)
            prefix = nid.split(':', 1)[0] if ':' in nid else 'sp'
            new_num = alloc_numeric_id(new_nid)
            cnv = cloned.find('./p:nvSpPr/p:cNvPr', NS)
            if cnv is None:
                cnv = cloned.find('./p:nvPicPr/p:cNvPr', NS)
            if cnv is None:
                cnv = cloned.find('./p:nvCxnSpPr/p:cNvPr', NS)
            if cnv is not None:
                cnv.attrib['id'] = new_num
            off_d = op.get('offset') if isinstance(op.get('offset'), list) and len(op.get('offset')) == 2 else [0.025, 0.025]
            sp_pr = cloned.find('p:spPr', NS)
            xfrm = sp_pr.find('a:xfrm', NS) if sp_pr is not None else None
            off_el = xfrm.find('a:off', NS) if xfrm is not None else None
            if off_el is not None and sx != 0 and sy != 0:
                off_el.attrib['x'] = str(int(round(int(off_el.attrib.get('x', 0)) + (float(off_d[0]) * sw) / sx)))
                off_el.attrib['y'] = str(int(round(int(off_el.attrib.get('y', 0)) + (float(off_d[1]) * sh) / sy)))
            siblings = list(parent)
            ins_idx = siblings.index(node) + 1 if node in siblings else len(siblings)
            parent.insert(ins_idx, cloned)
            real_key = f'{prefix}:{new_num}'
            node_index[real_key] = (cloned, parent, tx, ty, sx, sy)
            if new_nid and new_nid != real_key:
                node_index[new_nid] = node_index[real_key]

        elif otype == 'zOrder':
            direction = str(op.get('direction') or '')
            siblings = list(parent)
            if node in siblings:
                # Keep nvGrpSpPr / grpSpPr header elements untouched at top of spTree/grpSp
                min_idx = 0
                for idx_ch, ch in enumerate(siblings):
                    if ch.tag.split('}')[-1] in ('nvGrpSpPr', 'grpSpPr'):
                        min_idx = idx_ch + 1
                cur_idx = siblings.index(node)
                parent.remove(node)
                if direction == 'front':
                    parent.append(node)
                elif direction == 'back':
                    parent.insert(min_idx, node)
                elif direction == 'forward':
                    parent.insert(min(len(list(parent)), cur_idx + 1), node)
                elif direction == 'backward':
                    parent.insert(max(min_idx, cur_idx - 1), node)
                else:
                    parent.insert(cur_idx, node)

        elif otype == 'style' and (nid.startswith('sp:') or nid.startswith('cxn:')):
            _apply_shape_style(node, op)

        elif otype == 'richText' and nid.startswith('sp:'):
            _apply_rich_text_to_shape(node, op)

        elif otype == 'move':
            box = op.get('box')
            if isinstance(box, list) and len(box) == 4:
                nx, ny, nw, nh = [float(v) for v in box]
                sp_pr = node.find('p:spPr', NS)
                xfrm = sp_pr.find('a:xfrm', NS) if sp_pr is not None else None
                if xfrm is not None:
                    off = xfrm.find('a:off', NS)
                    ext = xfrm.find('a:ext', NS)
                    if off is not None and ext is not None and sx != 0 and sy != 0:
                        local_x = (nx * sw - tx) / sx
                        local_y = (ny * sh - ty) / sy
                        local_cx = max(12700.0, (nw * sw) / sx)
                        local_cy = max(12700.0, (nh * sh) / sy)
                        off.attrib['x'] = str(int(round(local_x)))
                        off.attrib['y'] = str(int(round(local_y)))
                        ext.attrib['cx'] = str(int(round(local_cx)))
                        ext.attrib['cy'] = str(int(round(local_cy)))

        elif otype == 'text' and nid.startswith('sp:'):
            sp_id = nid.split(':', 1)[1]
            if 'text' in op and op['text'] is not None:
                replace_shape_text(s_root, sp_id, str(op['text']))
            tx_body = node.find('p:txBody', NS)
            if tx_body is not None:
                for p_el in tx_body.findall('a:p', NS):
                    if op.get('align') in ('l', 'ctr', 'r', 'just'):
                        ppr = p_el.find('a:pPr', NS)
                        if ppr is None:
                            ppr = ET.Element(f'{A_NS}pPr')
                            p_el.insert(0, ppr)
                        ppr.attrib['algn'] = op['align']
                    for r_el in p_el.findall('a:r', NS):
                        rpr = r_el.find('a:rPr', NS)
                        if rpr is None:
                            rpr = ET.Element(f'{A_NS}rPr', {'lang': 'zh-CN'})
                            r_el.insert(0, rpr)
                        if op.get('fontSize'):
                            try:
                                rpr.attrib['sz'] = str(int(round(max(6.0, min(96.0, float(op['fontSize']))) * 100)))
                            except ValueError:
                                pass
                        if 'bold' in op and op['bold'] is not None:
                            rpr.attrib['b'] = '1' if op['bold'] else '0'

        elif otype == 'color' and nid.startswith('sp:'):
            target = str(op.get('target') or 'fill')
            role = str(op.get('role') or '')
            chex = str(op.get('hex') or '').lstrip('#')
            sp_pr = node.find('p:spPr', NS)
            if target == 'fill' and sp_pr is not None:
                _rebind_fill_element(sp_pr, role=role, custom_hex=chex)
            elif target == 'stroke' and sp_pr is not None:
                ln = sp_pr.find('a:ln', NS)
                if ln is None and role != 'none':
                    ln = ET.SubElement(sp_pr, f'{A_NS}ln', {'w': '12700'})
                if ln is not None:
                    _rebind_fill_element(ln, role=role, custom_hex=chex)
            elif target == 'text':
                tx_body = node.find('p:txBody', NS)
                if tx_body is not None:
                    for r_el in tx_body.findall('.//a:r', NS):
                        rpr = r_el.find('a:rPr', NS)
                        if rpr is None:
                            rpr = ET.Element(f'{A_NS}rPr', {'lang': 'zh-CN'})
                            r_el.insert(0, rpr)
                        _rebind_fill_element(rpr, role=role, custom_hex=chex)

        elif otype == 'replaceImage' and nid.startswith('pic:'):
            mkey = str(op.get('mediaKey') or '')
            m_info = media_map.get(mkey)
            if m_info and m_info.get('bytes'):
                ext = m_info.get('ext', 'png').lower()
                mime = 'image/svg+xml' if ext == 'svg' else ('image/jpeg' if ext in ('jpg', 'jpeg') else 'image/png')
                while f'ppt/media/cal_{media_seq}.{ext}' in all_files:
                    media_seq += 1
                dst_part = f'ppt/media/cal_{media_seq}.{ext}'
                media_seq += 1
                all_files[dst_part] = m_info['bytes']
                ensure_ct_ext(ext, mime)
                fresh_rid = _next_slide_rid(r_root)
                ET.SubElement(r_root, f'{REL_NS}Relationship', {
                    'Id': fresh_rid, 'Type': REL_TYPE_IMAGE, 'Target': posixpath.relpath(dst_part, 'ppt/slides'),
                })
                blip = node.find('./p:blipFill/a:blip', NS)
                if blip is not None:
                    blip.attrib[f'{R_NS}embed'] = fresh_rid
                # Clear srcRect crop when replacing with a fresh icon/image so the replacement is never clipped!
                bf = node.find('p:blipFill', NS)
                if bf is not None:
                    sr = bf.find('a:srcRect', NS)
                    if sr is not None:
                        bf.remove(sr)
                new_rids[nid.split(':', 1)[1]] = fresh_rid

    all_files[target_part] = serialize_xml(s_root, s_raw)
    all_files[rpath] = serialize_xml(r_root, r_raw or b'')
    all_files['[Content_Types].xml'] = serialize_xml(ct_root, ct_raw)

    out_buf = io.BytesIO()
    with zipfile.ZipFile(out_buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
        for pname, pdata in all_files.items():
            zout.writestr(pname, pdata)
    updated_bytes = out_buf.getvalue()
    audit = validate_pptx_package(updated_bytes)
    return updated_bytes, new_rids, audit


# -------------------- 1:1 Visual Fidelity + Elastic Layout Engine (.pc-elastic.zip) --------------------

ELASTIC_ASSET_EXTS = ('.png', '.jpg', '.jpeg', '.svg')


def sanitize_svg_markup(svg_text):
    """Strip scripts, event handlers, foreignObject, and unsafe URIs from an SVG string."""
    txt = str(svg_text or '').strip()
    if not txt or '<svg' not in txt.lower():
        return ''
    txt = re.sub(r'<\s*(script|foreignObject|iframe|object|embed)[^>]*>.*?</\s*\1\s*>', '', txt, flags=re.I | re.S)
    txt = re.sub(r'<\s*(script|foreignObject|iframe|object|embed)[^>]*/?\s*>', '', txt, flags=re.I)
    txt = re.sub(r'\son[a-zA-Z]+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)', '', txt, flags=re.I)
    txt = re.sub(r'(href|xlink:href)\s*=\s*["\']\s*(javascript:|data:text/html|https?://)[^"\']*["\']', '', txt, flags=re.I)
    return txt[:240000]


def tint_svg_bytes(raw_svg_bytes, accent1_hex, accent2_hex=None, dark_hex=None):
    """Replace theme color placeholders inside a sanitized SVG with active deck theme hex colors."""
    try:
        txt = raw_svg_bytes.decode('utf-8', errors='ignore')
    except Exception:
        return raw_svg_bytes
    txt = sanitize_svg_markup(txt)
    if not txt:
        return b''
    a1 = '#' + clean_hex(accent1_hex, '2563EB')
    a2 = '#' + clean_hex(accent2_hex or accent1_hex, '0EA5E9')
    dk = '#' + clean_hex(dark_hex, '0F172A')
    for tok, val in (
        ('{{accent1}}', a1), ('{{ACCENT1}}', a1), ('var(--accent1)', a1), ('currentColor', a1),
        ('{{accent2}}', a2), ('{{ACCENT2}}', a2), ('var(--accent2)', a2),
        ('{{dk1}}', dk), ('{{DK1}}', dk), ('var(--dk1)', dk),
    ):
        txt = txt.replace(tok, val)
    return txt.encode('utf-8')


def build_elastic_zip(manifest, elastic_spec, assets=None, preview_bytes=None, preview_ext='png'):
    """Serialize a standardized 1:1 Elastic Layout package (.pc-elastic.zip)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
        zout.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8'))
        zout.writestr('elastic.json', json.dumps(elastic_spec, ensure_ascii=False, indent=2).encode('utf-8'))
        for fname, raw in (assets or {}).items():
            clean_name = posixpath.basename(str(fname or '').strip())
            if not clean_name or not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', clean_name):
                continue
            if not clean_name.lower().endswith(ELASTIC_ASSET_EXTS) or not raw:
                continue
            zout.writestr(f'assets/{clean_name}', raw)
        if preview_bytes:
            ext = 'jpg' if str(preview_ext).lower() in ('jpg', 'jpeg') else 'png'
            zout.writestr(f'preview.{ext}', preview_bytes)
    return buf.getvalue()


def parse_elastic_zip(zip_bytes):
    """Validate and parse a single .pc-elastic.zip package (manifest.json + elastic.json + assets/* + preview.*)."""
    if not zip_bytes or len(zip_bytes) > 50 * 1024 * 1024:
        raise PptxError('弹性版式包为空或超过 50MB 上限。', 422)
    try:
        zin = zipfile.ZipFile(io.BytesIO(zip_bytes), 'r')
    except zipfile.BadZipFile:
        raise PptxError('上传文件不是有效的 .zip 压缩包。', 422)

    with zin:
        names = [n for n in zin.namelist() if not n.startswith('__MACOSX/') and not posixpath.basename(n).startswith('._')]
        if len(names) > 96:
            raise PptxError('弹性版式包内部文件过多。', 422)
        for n in names:
            if n.startswith('/') or '..' in n.split('/'):
                raise PptxError('弹性版式包包含非法路径。', 422)

        # Support either root-level manifest.json/elastic.json OR single top folder wrapper
        prefix = ''
        if 'elastic.json' not in names:
            cands = [n for n in names if n.endswith('/elastic.json') and n.count('/') == 1]
            if len(cands) == 1:
                prefix = cands[0][:-len('elastic.json')]
        if f'{prefix}elastic.json' not in names:
            raise PptxError('弹性版式包缺少必需的 elastic.json。', 422)

        manifest = {}
        if f'{prefix}manifest.json' in names:
            try:
                manifest = json.loads(zin.read(f'{prefix}manifest.json').decode('utf-8'))
            except Exception as err:
                raise PptxError(f'manifest.json 解析失败：{err}', 422) from err
        if not isinstance(manifest, dict):
            manifest = {}

        try:
            elastic_spec = json.loads(zin.read(f'{prefix}elastic.json').decode('utf-8'))
        except Exception as err:
            raise PptxError(f'elastic.json 解析失败：{err}', 422) from err
        if not isinstance(elastic_spec, dict):
            raise PptxError('elastic.json 必须是 JSON 对象。', 422)
        if isinstance(elastic_spec.get('smartSpec'), dict):
            if not manifest.get('name') and elastic_spec.get('name'):
                manifest['name'] = elastic_spec['name']
            if not manifest.get('recommendedSections') and elastic_spec.get('recommendedSections'):
                manifest['recommendedSections'] = elastic_spec['recommendedSections']
            elastic_spec = elastic_spec['smartSpec']

        assets = {}
        asset_prefix = f'{prefix}assets/'
        for n in names:
            if n.startswith(asset_prefix) and not n.endswith('/'):
                rel = n[len(asset_prefix):]
                if '/' in rel:
                    continue
                if not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', rel):
                    continue
                if not rel.lower().endswith(ELASTIC_ASSET_EXTS):
                    continue
                raw = zin.read(n)
                if not raw or len(raw) > 8 * 1024 * 1024:
                    continue
                if rel.lower().endswith('.svg'):
                    clean_svg = sanitize_svg_markup(raw.decode('utf-8', errors='ignore'))
                    if not clean_svg:
                        continue
                    raw = clean_svg.encode('utf-8')
                assets[rel] = raw
                if len(assets) >= 48:
                    break

        preview_bytes = None
        preview_ext = ''
        for cand, ext in ((f'{prefix}preview.png', 'png'), (f'{prefix}preview.jpg', 'jpg'), (f'{prefix}preview.jpeg', 'jpg')):
            if cand in names:
                raw_p = zin.read(cand)
                if 64 <= len(raw_p) <= 10 * 1024 * 1024:
                    preview_bytes = raw_p
                    preview_ext = ext
                    break

        return {
            'manifest': manifest,
            'elasticSpec': elastic_spec,
            'assets': assets,
            'previewBytes': preview_bytes,
            'previewExt': preview_ext,
        }


def _token_to_skin_color(tok, fallback='card'):
    """Map an extracted OOXML color token into a theme-synced skin color ref or #RRGGBB."""
    if not isinstance(tok, dict):
        return fallback
    scheme = str(tok.get('scheme') or '').strip()
    if scheme in ('accent1', 'accent2', 'dk1', 'dk2', 'lt1', 'lt2'):
        if scheme == 'lt1':
            return 'card'
        if scheme == 'lt2':
            return 'soft'
        if scheme == 'dk2':
            return 'dark'
        return scheme
    hx = str(tok.get('hex') or '').lstrip('#').strip()
    if re.fullmatch(r'[0-9A-Fa-f]{6}', hx):
        lum = luminance(hx)
        if lum > 0.94:
            return 'card'
        if lum > 0.87 and not is_chromatic(hx):
            return 'soft'
        return f'#{hx.upper()}'
    return fallback


def _node_text_str(node):
    """Extract concatenated text and dominant font metrics from a vector scene shape node."""
    tb = node.get('text')
    if not isinstance(tb, dict):
        return '', 11.0, False, None
    lines = []
    max_sz = 0.0
    any_bold = False
    first_clr = None
    for p in tb.get('paragraphs') or []:
        runs = p.get('runs') or []
        p_txt = ''.join(str(r.get('text') or '') for r in runs).strip()
        if p_txt:
            lines.append(p_txt)
        for r in runs:
            sz = float(r.get('sizePt') or 0)
            if sz > max_sz:
                max_sz = sz
            if r.get('bold'):
                any_bold = True
            if first_clr is None and r.get('color'):
                first_clr = r.get('color')
    return '\n'.join(lines).strip(), (max_sz or 11.0), any_bold, first_clr


def _extract_skin_from_shape(node):
    """Build a 1:1 VisualSkin dict from a vector scene card container shape."""
    skin = {}
    fill = node.get('fill') or {}
    fkind = fill.get('kind')
    if fkind == 'gradient' and isinstance(fill.get('stops'), list) and len(fill['stops']) >= 2:
        s0 = fill['stops'][0].get('color')
        s1 = fill['stops'][-1].get('color')
        skin['gradient'] = {
            'from': _token_to_skin_color(s0, 'accent1'),
            'to': _token_to_skin_color(s1, 'accent2'),
            'angle': int(round(float(fill.get('angle') or 135))) % 360,
        }
    elif fkind == 'solid' and fill.get('color'):
        skin['bg'] = _token_to_skin_color(fill['color'], 'card')
        if fill['color'].get('alpha') is not None and float(fill['color']['alpha']) < 0.98:
            skin['bgAlpha'] = round(max(0.08, min(1.0, float(fill['color']['alpha']))), 2)
    else:
        skin['bg'] = 'transparent'

    geom = str(node.get('geom') or 'rect')
    if geom in ('roundRect', 'snip2SameRect', 'round2SameRect', 'round1Rect'):
        adj = node.get('adj')
        if adj is not None:
            # Estimate cqw corner radius from OOXML adj (100000 = half of min side)
            bw, bh = node['box'][2], node['box'][3]
            min_side_cqw = min(bw * 100.0, bh * 56.25)
            r_cqw = max(0.35, min(2.4, (float(adj) / 100000.0) * min_side_cqw * 0.5))
            skin['radiusCqw'] = round(r_cqw, 2)
        else:
            skin['radiusCqw'] = 0.85
    elif geom == 'rect':
        skin['radiusCqw'] = 0.25

    stroke = node.get('stroke')
    if isinstance(stroke, dict) and stroke.get('color'):
        skin['borderColor'] = _token_to_skin_color(stroke['color'], 'border')
        skin['borderWidthPx'] = max(1, min(3, int(round(float(stroke.get('widthPt') or 1.0)))))
        if stroke.get('dash') and stroke['dash'] != 'solid':
            skin['borderStyle'] = 'dashed'
    else:
        skin['borderColor'] = 'none'
        skin['borderWidthPx'] = 0

    sh = node.get('shadow')
    if isinstance(sh, dict):
        blur = float(sh.get('blurPt') or 4.0)
        skin['shadow'] = 'lg' if blur >= 10 else ('md' if blur >= 5 else 'sm')
    else:
        skin['shadow'] = 'none'

    return skin


def _box_center(b):
    return (b[0] + b[2] * 0.5, b[1] + b[3] * 0.5)


def _point_in_box(px, py, b, pad=0.012):
    return (b[0] - pad) <= px <= (b[0] + b[2] + pad) and (b[1] - pad) <= py <= (b[1] + b[3] + pad)


def _synthesize_vector_cluster_svg(cluster_nodes, bbox, theme_colors):
    """Render a cluster of non-rectangular vector shapes into a clean, theme-synced 1:1 SVG graphic."""
    bx, by, bw, bh = bbox
    vw = max(100.0, round(bw * 960.0, 1))
    vh = max(100.0, round(bh * 540.0, 1))
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw} {vh}" width="{vw}" height="{vh}">']

    def clr_to_svg(tok, default_val='{{accent1}}'):
        if not isinstance(tok, dict):
            return default_val
        sc = str(tok.get('scheme') or '')
        if sc == 'accent1':
            return '{{accent1}}'
        if sc == 'accent2':
            return '{{accent2}}'
        if sc in ('dk1', 'dk2'):
            return '{{dk1}}'
        if sc in ('lt1', 'lt2'):
            return '#FFFFFF'
        hx = str(tok.get('hex') or '').lstrip('#')
        return f'#{hx}' if re.fullmatch(r'[0-9A-Fa-f]{6}', hx) else default_val

    for nd in cluster_nodes:
        if nd.get('kind') != 'shape':
            continue
        nx, ny, nw, nh = nd['box']
        rx = round((nx - bx) * 960.0, 1)
        ry = round((ny - by) * 540.0, 1)
        rw = max(2.0, round(nw * 960.0, 1))
        rh = max(2.0, round(nh * 540.0, 1))
        fill_info = nd.get('fill') or {}
        fill_val = 'none'
        if fill_info.get('kind') == 'solid':
            fill_val = clr_to_svg(fill_info.get('color'), '{{accent1}}')
        elif fill_info.get('kind') == 'gradient' and fill_info.get('stops'):
            fill_val = clr_to_svg(fill_info['stops'][0].get('color'), '{{accent1}}')
        stroke_info = nd.get('stroke')
        stroke_attr = ''
        if isinstance(stroke_info, dict) and stroke_info.get('color'):
            sc_v = clr_to_svg(stroke_info['color'], '{{dk1}}')
            sw_v = round(max(1.0, float(stroke_info.get('widthPt') or 1.2)), 1)
            stroke_attr = f' stroke="{sc_v}" stroke-width="{sw_v}"'

        geom = nd.get('geom', 'rect')
        if geom == 'custom' and nd.get('svgPath') and nd.get('svgViewBox'):
            vb = nd['svgViewBox']
            sx = rw / max(1.0, float(vb[0]))
            sy = rh / max(1.0, float(vb[1]))
            parts.append(f'<g transform="translate({rx},{ry}) scale({sx:.4f},{sy:.4f})"><path d="{_xml_esc(nd["svgPath"])}" fill="{fill_val}"{stroke_attr}/></g>')
        elif geom in ('ellipse', 'donut', 'pie'):
            parts.append(f'<ellipse cx="{rx + rw / 2:.1f}" cy="{ry + rh / 2:.1f}" rx="{rw / 2:.1f}" ry="{rh / 2:.1f}" fill="{fill_val}"{stroke_attr}/>')
        else:
            rad = round(min(rw, rh) * 0.14, 1) if 'round' in geom else 0
            parts.append(f'<rect x="{rx}" y="{ry}" width="{rw}" height="{rh}" rx="{rad}" fill="{fill_val}"{stroke_attr}/>')

        txt_s, sz_pt, bold, tclr = _node_text_str(nd)
        if txt_s:
            tc = clr_to_svg(tclr, '#FFFFFF' if fill_val != 'none' else '{{dk1}}')
            fs = round(max(9.0, min(18.0, sz_pt)), 1)
            fw = '700' if bold else '500'
            first_line = _xml_esc(txt_s.splitlines()[0][:18])
            parts.append(
                f'<text x="{rx + rw / 2:.1f}" y="{ry + rh / 2 + fs * 0.35:.1f}" text-anchor="middle" '
                f'font-family="sans-serif" font-size="{fs}" font-weight="{fw}" fill="{tc}">{first_line}</text>'
            )
    parts.append('</svg>')
    return ''.join(parts)


def compile_pptx_slide_to_elastic(pptx_bytes, slide_no=1, color_map=None):
    """Auto-compile a designer PPTX slide into a 1:1 VisualSkin Elastic Layout spec + extracted original assets."""
    scene = extract_slide_vector_scene(pptx_bytes, slide_no=slide_no, color_map=color_map)
    nodes = scene.get('nodes') or []
    theme_colors = scene.get('themeColors') or dict(DEFAULT_THEME_COLORS)

    # Filter out 0~14.5% global top header chrome & >=94% page-number footers & full-bleed background rects
    body_nodes = []
    for nd in nodes:
        bx, by, bw, bh = nd.get('box') or [0, 0, 0, 0]
        if bw >= 0.92 and bh >= 0.84:
            continue
        if by + bh <= 0.145:
            continue
        if by >= 0.935 and bh <= 0.065:
            continue
        body_nodes.append(nd)

    tables = [n for n in body_nodes if n.get('kind') == 'table']
    images = [n for n in body_nodes if n.get('kind') == 'image']
    shapes = [n for n in body_nodes if n.get('kind') == 'shape']

    # Detect arrow / chevron connectors between cards
    connector_style = 'none'
    for s in shapes:
        g = str(s.get('geom') or '')
        if g in ('rightArrow', 'chevron', 'homePlate', 'triangle', 'stripedRightArrow', 'notchedRightArrow') and s['box'][2] < 0.09:
            connector_style = 'chevron' if g in ('chevron', 'homePlate') else 'arrow'
            break

    # Identify card-like container shapes vs pure text shapes vs non-rectangular complex vector diagrams
    containers = []
    text_shapes = []
    deco_vectors = []
    for s in shapes:
        bx, by, bw, bh = s['box']
        txt, sz_pt, bold, tclr = _node_text_str(s)
        fill = s.get('fill') or {}
        has_bg = fill.get('kind') in ('solid', 'gradient') or bool(s.get('stroke'))
        geom = str(s.get('geom') or 'rect')
        if geom in ('rightArrow', 'chevron', 'homePlate', 'triangle') and bw < 0.09 and not txt:
            continue
        if geom in ('custom', 'donut', 'pie', 'arc', 'blockArc', 'star5', 'hexagon', 'octagon') and bw >= 0.05 and bh >= 0.05:
            deco_vectors.append(s)
            continue
        if has_bg and bw >= 0.14 and bh >= 0.08:
            containers.append(s)
        elif txt:
            text_shapes.append(s)
        elif has_bg and (bw <= 0.025 or bh <= 0.025):
            # Accent bar / divider decoration
            deco_vectors.append(s)

    # Extract original small icons vs large photos
    assets = {}
    small_icons = []
    large_photos = []
    icon_seq = 0
    for im in images:
        bw, bh = im['box'][2], im['box'][3]
        if bw <= 0.13 and bh <= 0.18:
            try:
                media = get_slide_media_asset(pptx_bytes, im['rid'], slide_no=slide_no)
                ext = 'jpg' if 'jpeg' in media['mime'] else ('svg' if 'svg' in media['mime'] else 'png')
                icon_seq += 1
                fname = f'icon_{icon_seq:02d}.{ext}'
                assets[fname] = media['payload']
                small_icons.append({'box': im['box'], 'asset': fname})
            except Exception:
                pass
        elif bw >= 0.18 and bh >= 0.18:
            large_photos.append(im)

    # Bind text shapes, accent bars & small icons into their enclosing container cards
    used_text_ids = set()
    used_icon_idxs = set()
    cards_data = []
    # Sort containers smallest-area first? Actually largest first for outer card, skip inner tiny badges
    containers_sorted = sorted(containers, key=lambda n: n['box'][2] * n['box'][3], reverse=True)
    outer_containers = []
    for c in containers_sorted:
        cx, cy = _box_center(c['box'])
        # Skip if strictly nested inside an already-accepted outer container
        if any(_point_in_box(cx, cy, oc['box'], pad=-0.005) and (c['box'][2] * c['box'][3] < oc['box'][2] * oc['box'][3] * 0.65) for oc in outer_containers):
            continue
        outer_containers.append(c)

    for c in outer_containers:
        cb = c['box']
        skin = _extract_skin_from_shape(c)
        # Detect accent bar attached to top/left/bottom edge of this card
        for dv in deco_vectors:
            db = dv['box']
            dcx, dcy = _box_center(db)
            if _point_in_box(dcx, dcy, cb, pad=0.015):
                bar_clr = _token_to_skin_color((dv.get('fill') or {}).get('color'), 'accent1')
                if db[2] >= cb[2] * 0.45 and db[3] <= 0.024:
                    pos = 'top' if dcy < cb[1] + cb[3] * 0.35 else 'bottom'
                    skin['accentBar'] = {'pos': pos, 'color': bar_clr, 'thicknessCqw': round(max(0.25, min(0.8, db[3] * 56.25)), 2)}
                elif db[3] >= cb[3] * 0.45 and db[2] <= 0.022:
                    skin['accentBar'] = {'pos': 'left', 'color': bar_clr, 'thicknessCqw': round(max(0.25, min(0.8, db[2] * 100.0)), 2)}

        # Collect texts inside container (including text on the container shape itself)
        in_texts = []
        own_txt, own_sz, own_bold, own_clr = _node_text_str(c)
        if own_txt:
            for ln in own_txt.splitlines():
                if ln.strip():
                    in_texts.append((cb[1], own_sz, own_bold, ln.strip(), own_clr))
        for ts in text_shapes:
            if ts['id'] in used_text_ids:
                continue
            tcx, tcy = _box_center(ts['box'])
            if _point_in_box(tcx, tcy, cb):
                tt, tsz, tbd, tclr = _node_text_str(ts)
                if tt:
                    in_texts.append((ts['box'][1], tsz, tbd, tt, tclr))
                    used_text_ids.add(ts['id'])
        # Also pick up text inside nested child shapes
        for inner in containers:
            if inner is c or inner in outer_containers:
                continue
            icx, icy = _box_center(inner['box'])
            if _point_in_box(icx, icy, cb):
                tt, tsz, tbd, tclr = _node_text_str(inner)
                if tt and not re.fullmatch(r'0?[1-9]', tt.strip()):
                    in_texts.append((inner['box'][1], tsz, tbd, tt, tclr))

        icon_asset = ''
        for idx_ic, ic in enumerate(small_icons):
            if idx_ic in used_icon_idxs:
                continue
            icx, icy = _box_center(ic['box'])
            if _point_in_box(icx, icy, cb, pad=0.025):
                icon_asset = ic['asset']
                used_icon_idxs.add(idx_ic)
                break

        if not in_texts and not icon_asset:
            continue
        in_texts.sort(key=lambda x: x[0])
        title_str = ''
        metric_str = ''
        desc_parts = []
        title_pt = 13.0
        body_pt = 10.5
        for idx_t, (_, sz, bd, txt_v, _) in enumerate(in_texts):
            if idx_t == 0 and len(txt_v) <= 28:
                title_str = txt_v
                title_pt = round(max(10.0, min(20.0, sz)), 1)
            elif not metric_str and (re.search(r'\d+%|\d+\+|TOP\s*\d|¥|\$', txt_v) and len(txt_v) <= 22):
                metric_str = txt_v
            elif not title_str and len(txt_v) <= 30:
                title_str = txt_v
                title_pt = round(max(10.0, min(20.0, sz)), 1)
            else:
                desc_parts.append(txt_v)
                body_pt = round(max(9.0, min(14.0, sz)), 1)

        skin['titlePt'] = title_pt
        skin['bodyPt'] = body_pt
        # Detect dark background card
        is_dark = skin.get('bg') in ('dark', 'accent1', 'dk1', 'dk2') or (
            isinstance(skin.get('bg'), str) and skin['bg'].startswith('#') and luminance(skin['bg']) < 0.32
        ) or (
            isinstance(skin.get('gradient'), dict) and skin['gradient'].get('from') in ('dark', 'accent1', 'dk2')
        )
        cards_data.append({
            'box': cb,
            'title': title_str or (desc_parts[0][:24] if desc_parts else '核心模块'),
            'metric': metric_str,
            'desc': '\n'.join(desc_parts) if desc_parts else '',
            'tone': 'dark' if is_dark else 'auto',
            'iconAsset': icon_asset,
            'skin': skin,
            'rawText': ' '.join(x[3] for x in in_texts),
        })

    # Convert leftover standalone text shapes into banner/card candidates
    for ts in text_shapes:
        if ts['id'] in used_text_ids:
            continue
        tt, tsz, tbd, _ = _node_text_str(ts)
        if not tt or len(tt) < 3:
            continue
        lines = [ln.strip() for ln in tt.splitlines() if ln.strip()]
        cards_data.append({
            'box': ts['box'],
            'title': lines[0][:40] if lines else tt[:40],
            'metric': '',
            'desc': '\n'.join(lines[1:]) if len(lines) > 1 else ('' if len(lines[0]) <= 36 else lines[0]),
            'tone': 'auto',
            'iconAsset': '',
            'skin': {'bg': 'transparent', 'borderColor': 'none', 'shadow': 'none', 'titlePt': round(max(10.0, min(18.0, tsz)), 1)},
            'rawText': tt,
        })

    # Check if there is a cluster of >= 3 complex non-rectangular vector shapes -> locked 1:1 SVG graphic block!
    graphic_block_info = None
    complex_shapes = [dv for dv in deco_vectors if dv['box'][2] >= 0.04 and dv['box'][3] >= 0.04]
    if len(complex_shapes) >= 3:
        min_x = min(s['box'][0] for s in complex_shapes)
        min_y = min(s['box'][1] for s in complex_shapes)
        max_x = max(s['box'][0] + s['box'][2] for s in complex_shapes)
        max_y = max(s['box'][1] + s['box'][3] for s in complex_shapes)
        if (max_x - min_x) >= 0.18 and (max_y - min_y) >= 0.22:
            svg_code = _synthesize_vector_cluster_svg(complex_shapes, [min_x, min_y, max_x - min_x, max_y - min_y], theme_colors)
            assets['graphic_01.svg'] = svg_code.encode('utf-8')
            graphic_block_info = {'box': [min_x, min_y, max_x - min_x, max_y - min_y], 'assetPath': 'graphic_01.svg'}

    # Assemble visual entities into vertical bands (SmartRows)
    rows_out = []
    # 1. Check top wide banner (y < 0.30, w >= 0.62, h <= 0.19)
    top_banners = [c for c in cards_data if c['box'][1] < 0.30 and c['box'][2] >= 0.62 and c['box'][3] <= 0.20]
    bot_banners = [c for c in cards_data if c['box'][1] >= 0.74 and c['box'][2] >= 0.62 and c['box'][3] <= 0.20]
    used_cards = set()
    if top_banners:
        tb = sorted(top_banners, key=lambda c: c['box'][1])[0]
        used_cards.add(id(tb))
        rows_out.append({
            'id': 'r_banner_top',
            'grow': False,
            'cols': [{
                'id': 'c_banner_top',
                'weight': 1.0,
                'block': {
                    'id': 'b_banner_top',
                    'type': 'banner',
                    'variant': 'dark' if tb['tone'] == 'dark' else 'soft',
                    'text': tb['rawText'][:360],
                    'skin': tb['skin'],
                },
            }],
        })

    bot_banner_obj = None
    if bot_banners:
        bb = sorted(bot_banners, key=lambda c: c['box'][1], reverse=True)[0]
        if id(bb) not in used_cards:
            used_cards.add(id(bb))
            bot_banner_obj = bb

    rem_cards = [c for c in cards_data if id(c) not in used_cards]

    # Build main row(s)
    main_cols = []
    # Check if there is a left dark hero + right stacked cards
    left_heroes = [c for c in rem_cards if c['box'][0] < 0.22 and 0.20 <= c['box'][2] <= 0.44 and c['box'][3] >= 0.38 and c['tone'] == 'dark']
    if left_heroes and len(rem_cards) >= 3:
        lh = left_heroes[0]
        right_cards = sorted([c for c in rem_cards if c is not lh], key=lambda c: (round(c['box'][1] * 10), c['box'][0]))
        w_left = round(max(0.24, min(0.45, lh['box'][2] / 0.90)), 3)
        main_cols.append({
            'id': 'c_hero',
            'weight': w_left,
            'block': {
                'id': 'b_hero',
                'type': 'hero',
                'variant': 'dark',
                'heroVal': (lh['metric'] or lh['title'])[:32],
                'heroSub': (lh['desc'] or lh['title'])[:180],
                'skin': lh['skin'],
            },
        })
        right_skin = dict(right_cards[0]['skin']) if right_cards else {}
        if connector_style != 'none':
            right_skin['connector'] = connector_style
        main_cols.append({
            'id': 'c_steps',
            'weight': round(1.0 - w_left, 3),
            'block': {
                'id': 'b_steps',
                'type': 'steps',
                'variant': 'left-bar',
                'skin': right_skin,
                'items': [
                    {
                        'title': rc['title'][:60],
                        'metric': rc['metric'][:40],
                        'desc': rc['desc'][:360],
                        'tone': rc['tone'],
                        'iconAsset': rc['iconAsset'],
                        'iconTint': 'accent1' if rc['iconAsset'] else 'none',
                    }
                    for rc in right_cards[:6]
                ],
            },
        })
        rows_out.append({'id': 'r_main', 'grow': True, 'cols': main_cols})
    else:
        # Check side-by-side photo or locked SVG graphic alongside cards
        side_visual = None
        if graphic_block_info:
            side_visual = ('graphic', graphic_block_info['box'], graphic_block_info['assetPath'])
        elif large_photos:
            lp = sorted(large_photos, key=lambda p: p['box'][2] * p['box'][3], reverse=True)[0]
            side_visual = ('photo', lp['box'], '')

        if side_visual and rem_cards:
            vis_type, vbox, vasset = side_visual
            vis_on_left = vbox[0] < 0.35
            vis_w = round(max(0.28, min(0.55, vbox[2] / 0.90)), 3)
            txt_w = round(1.0 - vis_w, 3)
            sorted_rc = sorted(rem_cards, key=lambda c: (round(c['box'][1] * 8), c['box'][0]))
            skin0 = dict(sorted_rc[0]['skin']) if sorted_rc else {}
            if connector_style != 'none':
                skin0['connector'] = connector_style
            txt_col = {
                'id': 'c_steps',
                'weight': txt_w,
                'block': {
                    'id': 'b_steps',
                    'type': 'steps',
                    'variant': 'icon-card',
                    'skin': skin0,
                    'items': [
                        {
                            'title': rc['title'][:60],
                            'metric': rc['metric'][:40],
                            'desc': rc['desc'][:360],
                            'tone': rc['tone'],
                            'iconAsset': rc['iconAsset'],
                            'iconTint': 'accent1' if rc['iconAsset'] else 'none',
                        }
                        for rc in sorted_rc[:6]
                    ],
                },
            }
            vis_col = {
                'id': 'c_vis',
                'weight': vis_w,
                'block': (
                    {'id': 'b_graphic', 'type': 'graphic', 'assetPath': vasset, 'caption': '1:1 原稿锁定矢量图', 'tintWithTheme': True}
                    if vis_type == 'graphic'
                    else {'id': 'b_photo', 'type': 'photo', 'caption': '现场实拍 / 产品效果图位'}
                ),
            }
            rows_out.append({'id': 'r_main', 'grow': True, 'cols': [vis_col, txt_col] if vis_on_left else [txt_col, vis_col]})
        elif rem_cards:
            # Cluster into horizontal grid or vertical steps based on x-spread
            xs = [round(c['box'][0], 2) for c in rem_cards]
            ys = [round(c['box'][1], 2) for c in rem_cards]
            distinct_x = len(set(int(x * 6) for x in xs))
            distinct_y = len(set(int(y * 6) for y in ys))
            sorted_rc = sorted(rem_cards, key=lambda c: (int(c['box'][1] * 5), c['box'][0]))
            skin0 = dict(sorted_rc[0]['skin'])
            if connector_style != 'none':
                skin0['connector'] = connector_style
            is_vertical_bands = distinct_x == 1 and distinct_y >= 2 and all(c['box'][2] >= 0.48 for c in sorted_rc)
            if is_vertical_bands:
                rows_out.append({
                    'id': 'r_steps',
                    'grow': True,
                    'cols': [{
                        'id': 'c_steps',
                        'weight': 1.0,
                        'block': {
                            'id': 'b_steps',
                            'type': 'steps',
                            'variant': 'left-bar',
                            'skin': skin0,
                            'items': [
                                {
                                    'title': rc['title'][:60],
                                    'metric': rc['metric'][:40],
                                    'desc': rc['desc'][:360],
                                    'tone': rc['tone'],
                                    'iconAsset': rc['iconAsset'],
                                    'iconTint': 'accent1' if rc['iconAsset'] else 'none',
                                }
                                for rc in sorted_rc[:6]
                            ],
                        },
                    }],
                })
            else:
                cols_n = 2 if (len(sorted_rc) == 4 and distinct_y >= 2) else max(1, min(5, distinct_x or len(sorted_rc)))
                variant = 'grid-2' if (cols_n == 2 and len(sorted_rc) >= 4) else 'top-bar'
                rows_out.append({
                    'id': 'r_cards',
                    'grow': not bool(tables),
                    'cols': [{
                        'id': 'c_cards',
                        'weight': 1.0,
                        'block': {
                            'id': 'b_cards',
                            'type': 'cards',
                            'variant': variant,
                            'columns': cols_n,
                            'skin': skin0,
                            'items': [
                                {
                                    'title': rc['title'][:60],
                                    'metric': rc['metric'][:40],
                                    'desc': rc['desc'][:360],
                                    'tone': rc['tone'],
                                    'iconAsset': rc['iconAsset'],
                                    'iconTint': 'accent1' if rc['iconAsset'] else 'none',
                                }
                                for rc in sorted_rc[:6]
                            ],
                        },
                    }],
                })
        elif graphic_block_info:
            rows_out.append({
                'id': 'r_graphic',
                'grow': True,
                'cols': [{
                    'id': 'c_graphic',
                    'weight': 1.0,
                    'block': {'id': 'b_graphic', 'type': 'graphic', 'assetPath': graphic_block_info['assetPath'], 'caption': '1:1 原稿锁定矢量图', 'tintWithTheme': True},
                }],
            })

    if tables:
        t0 = tables[0]
        t_rows_raw = t0.get('rows') or []
        headers = [c.get('text', '') for c in t_rows_raw[0]] if t_rows_raw else ['维度', '说明', '优势']
        body_rows = [[c.get('text', '') for c in rr] for rr in t_rows_raw[1:9]] if len(t_rows_raw) > 1 else []
        rows_out.append({
            'id': 'r_table',
            'grow': True,
            'cols': [{
                'id': 'c_table',
                'weight': 1.0,
                'block': {'id': 'b_table', 'type': 'table', 'headers': headers[:8], 'rows': body_rows},
            }],
        })

    if bot_banner_obj:
        rows_out.append({
            'id': 'r_banner_bot',
            'grow': False,
            'cols': [{
                'id': 'c_banner_bot',
                'weight': 1.0,
                'block': {
                    'id': 'b_banner_bot',
                    'type': 'banner',
                    'variant': 'dark' if bot_banner_obj['tone'] == 'dark' else 'soft',
                    'text': bot_banner_obj['rawText'][:360],
                    'skin': bot_banner_obj['skin'],
                },
            }],
        })

    if not rows_out:
        rows_out = [{
            'id': 'r_cards',
            'grow': True,
            'cols': [{
                'id': 'c_cards',
                'weight': 1.0,
                'block': {
                    'id': 'b_cards',
                    'type': 'cards',
                    'variant': 'top-bar',
                    'columns': 3,
                    'items': [
                        {'title': '核心亮点 01', 'metric': '', 'desc': '由原稿自动编译生成，可直接在画布调整样式与文案。', 'tone': 'auto'},
                        {'title': '核心亮点 02', 'metric': '', 'desc': '文字增多时卡片自动向下伸展，不重叠不裁切。', 'tone': 'auto'},
                        {'title': '核心亮点 03', 'metric': '', 'desc': '支持全稿主题换色，导出原生可编辑 PPTX。', 'tone': 'auto'},
                    ],
                },
            }],
        }]

    has_photo = any(c['block']['type'] == 'photo' for r in rows_out for c in r['cols'])
    has_table = any(c['block']['type'] == 'table' for r in rows_out for c in r['cols'])
    has_graphic = any(c['block']['type'] == 'graphic' for r in rows_out for c in r['cols'])
    smart_spec = {
        'engine': 'smart-elastic-v3',
        'preset': 'custom',
        'summary': f'1:1 弹性编译（{len(rows_out)} 行积木' + (f' · 含 {len(assets)} 项原稿资产' if assets else '') + '），文字变多自动伸展',
        'hasPhoto': has_photo,
        'hasTable': has_table,
        'hasGraphic': has_graphic,
        'style': {'density': 'normal', 'cardVariant': 'top-bar'},
        'rows': rows_out,
    }
    struct_kind = 'table' if has_table else ('process' if (has_photo or has_graphic) else 'cards')
    return {
        'smartSpec': smart_spec,
        'assets': assets,
        'structureKind': struct_kind,
        'hasImages': has_photo or has_graphic,
    }
