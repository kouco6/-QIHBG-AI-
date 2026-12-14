#!/usr/bin/env python3
"""Official Elastic Bundle Kit for 1:1 smart-box-v4 PPTX -> .pc-elastic.zip workflow.

Subcommands:
  scan <pptx> --out <work_dir>
      Stage 1: Parse OOXML, render crisp Chinese 1280x720 previews + contact sheets,
      cluster duplicate layouts, and output candidate-list.md for human confirmation.

  extract-assets <pptx> --pages 5,6,10 --out <work_dir> [--graphic-pages 25]
      Stage 2 helper: Extract cropped/rotated raster assets (PNG/JPEG) and
      theme-recolorable crisp-text SVG graphics ({{accent1}}/{{accent2}}/{{dk1}})
      for chosen pages.

  verify <layouts_dir> --out <qa_dir> [--no-browser] [--theme-json <file>]
      Stage 2 Hard Gates:
        1) Schema + Section 6 code whitelist + real PlanningCenter.import_layout_zip + native PPTX export (brokenRels==0)
        2) Anti-slicing semantic gate (blocks mechanical banner dumps: banner<=6, totalNodes<=24)
        3) WCAG color contrast gate under Tech Blue & Gov Red themes (contrast >= 3.0)
        4) Real SmartBoxCanvas Chrome render + DOM overflow/placeholder/image/elastic reflow checks
        5) Side-by-side visual diff images (compare/<folder>.png + compare-sheet-*.png)

  pack <layouts_dir> --output <bundle.zip> [--qa-dir <dir>] [--skip-browser-qa]
      Run hard gates and package a clean .pc-elastic.zip bundle (zero __MACOSX / .DS_Store).
"""
from __future__ import annotations

import argparse
import base64
import collections
import hashlib
import html
import io
import json
import math
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / 'backend'))

from ppt_ooxml import extract_slide_vector_scene, _node_text_str, validate_pptx_package
from planning_center import PlanningCenter

NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
}

VALID_BOX_TYPES = {
    'vstack', 'hstack', 'group', 'split-bar', 'banner',
    'tier-cards', 'stage-flow', 'icon-list', 'tag-bar',
    'photo', 'graphic', 'table',
    'frame', 'text', 'shape', 'repeat',
}
SEMANTIC_TYPES = {
    'split-bar', 'tier-cards', 'stage-flow', 'icon-list', 'tag-bar', 'group',
    'photo', 'graphic', 'table', 'frame', 'text', 'shape', 'repeat',
}
VALID_SECS = {
    'cover', 'change-plan', 'standards-ref', 'standards', 'toc',
    'divider', 'divider-01', 'divider-02', 'divider-03', 'divider-04', 'divider-05', 'divider-06',
    'overview', 'positioning', 'concept', 'value',
    'policy-pos', 'policy-neg', 'swot', 'industry-overview', 'market-size', 'market-bids', 'demand',
    'competitors', 'ecosystem', 'similar-products', 'scenarios', 'certs', 'design-standards',
    'tech-advanced', 'func-arch', 'scorecard', 'performance', 'ai-plan', 'cost-advantage',
    'bid-control', 'bid-response', 'appearance-ui', 'ui-design', 'ux-ops', 'ux-engineering',
    'ops-data', 'localization', 'marketing', 'marketing-strategy', 'cost', 'roi', 'manpower',
    'resources', 'hardware-resources', 'roadmap', 'page-stats', 'ending',
}

# Themes used by the WCAG Contrast Gate
AUDIT_THEMES = {
    'tech-blue': {
        'accent1': '#2563EB', 'accent2': '#0EA5E9', 'dk1': '#1E293B', 'dk2': '#0F172A',
        'dark': '#0F172A', 'lt1': '#FFFFFF', 'card': '#FFFFFF', 'lt2': '#EFF6FF',
        'soft': '#EFF6FF', 'border': '#DCE3EC', 'muted': '#64748B',
    },
    'gov-red': {
        'accent1': '#C00000', 'accent2': '#D97706', 'dk1': '#1F2937', 'dk2': '#450A0A',
        'dark': '#450A0A', 'lt1': '#FFFFFF', 'card': '#FFFFFF', 'lt2': '#FEF2F2',
        'soft': '#FEF2F2', 'border': '#F3D2D2', 'muted': '#6B7280',
    },
}


def _find_node_bin() -> str:
    for cand in (
        shutil.which('node'),
        str(Path.home() / 'Documents/Codex/.runtime/node-v22.23.5-darwin-arm64/bin/node'),
        '/opt/homebrew/bin/node',
        '/usr/local/bin/node',
    ):
        if cand and Path(cand).is_file():
            return cand
    raise RuntimeError('未找到 node 可执行文件，无法执行 Chrome 渲染。')


def _load_pil_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for fp in (
        '/System/Library/Fonts/STHeiti Medium.ttc',
        '/System/Library/Fonts/Hiragino Sans GB.ttc',
        '/System/Library/Fonts/STHeiti Light.ttc',
    ):
        if Path(fp).is_file():
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                pass
    return ImageFont.load_default()


def _resolve_ooxml_color_hex(tok: dict | None, theme_colors: dict, fallback: str = '1E293B') -> tuple[str, float]:
    if not isinstance(tok, dict):
        return fallback, 1.0
    alpha = float(tok.get('alpha', 1.0))
    hx = (tok.get('srgb') or tok.get('hex') or '').strip().lstrip('#').upper()
    if not hx:
        sc = (tok.get('scheme') or '').strip()
        if sc:
            hx = str(theme_colors.get(sc) or fallback).lstrip('#').upper()
    if not re.fullmatch(r'[0-9A-Fa-f]{6}', hx):
        hx = fallback
    r, g, b = int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)
    lum_mod = tok.get('lumMod')
    lum_off = tok.get('lumOff')
    tint = tok.get('tint')
    shade = tok.get('shade')
    if isinstance(lum_mod, (int, float)):
        r, g, b = r * lum_mod, g * lum_mod, b * lum_mod
    if isinstance(lum_off, (int, float)):
        r, g, b = r + 255 * lum_off, g + 255 * lum_off, b + 255 * lum_off
    if isinstance(tint, (int, float)) and 0 < tint < 1:
        r = r * tint + 255 * (1 - tint)
        g = g * tint + 255 * (1 - tint)
        b = b * tint + 255 * (1 - tint)
    if isinstance(shade, (int, float)) and 0 < shade < 1:
        r, g, b = r * shade, g * shade, b * shade
    r = max(0, min(255, round(r)))
    g = max(0, min(255, round(g)))
    b = max(0, min(255, round(b)))
    return f'{r:02X}{g:02X}{b:02X}', max(0.0, min(1.0, alpha))


def _rgba_css(tok: dict | None, theme_colors: dict, fallback: str = '1E293B') -> str:
    hx, a = _resolve_ooxml_color_hex(tok, theme_colors, fallback)
    r, g, b = int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)
    if a >= 0.995:
        return f'#{hx}'
    return f'rgba({r},{g},{b},{a:.3f})'


def _read_slide_rels(zf: zipfile.ZipFile, slide_no: int) -> dict[str, str]:
    rp = f'ppt/slides/_rels/slide{slide_no}.xml.rels'
    if rp not in zf.namelist():
        return {}
    out = {}
    for e in ET.fromstring(zf.read(rp)):
        if e.attrib.get('TargetMode') != 'External':
            out[e.attrib['Id']] = posixpath.normpath(posixpath.join('ppt/slides', e.attrib['Target']))
    return out


def _extract_cropped_image_bytes(zf: zipfile.ZipFile, rels: dict[str, str], node: dict) -> tuple[bytes, str] | None:
    rid = node.get('rid')
    if not rid or rid not in rels:
        return None
    target = rels[rid]
    if target not in zf.namelist():
        return None
    raw = zf.read(target)
    ext = Path(target).suffix.lower()
    if ext == '.svg':
        return raw, 'image/svg+xml'
    try:
        im = Image.open(io.BytesIO(raw))
        im.seek(0)
        crop = node.get('crop')
        if crop and len(crop) == 4:
            l, t, r, b = [float(v) for v in crop]
            w, h = im.size
            if l >= 0 and t >= 0 and r >= 0 and b >= 0 and (l + r) < 0.95 and (t + b) < 0.95:
                im = im.crop((round(w * l), round(h * t), round(w * (1 - r)), round(h * (1 - b))))
        if node.get('flipH'):
            im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if node.get('flipV'):
            im = im.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        if node.get('rot'):
            im = im.rotate(-float(node['rot']), expand=True)
        out = io.BytesIO()
        if im.mode in ('RGBA', 'LA', 'P'):
            im.save(out, format='PNG')
            return out.getvalue(), 'image/png'
        im.convert('RGB').save(out, format='JPEG', quality=90)
        return out.getvalue(), 'image/jpeg'
    except Exception:
        mime = 'image/png' if ext == '.png' else 'image/jpeg'
        return raw, mime


def _parse_ooxml_tables(zf: zipfile.ZipFile, slide_no: int, theme_colors: dict) -> list[dict]:
    sp = f'ppt/slides/slide{slide_no}.xml'
    if sp not in zf.namelist():
        return []
    root = ET.fromstring(zf.read(sp))
    out = []
    for tbl in root.findall('.//a:tbl', NS):
        grid = [int(e.attrib.get('w', '0')) for e in tbl.findall('a:tblGrid/a:gridCol', NS)]
        gtot = sum(grid) or 1
        col_pcts = [round(w * 100.0 / gtot, 1) for w in grid]
        rows = []
        merges = 0
        for tr in tbl.findall('a:tr', NS):
            row_cells = []
            for tc in tr.findall('a:tc', NS):
                gs = int(tc.attrib.get('gridSpan', '1'))
                rs = int(tc.attrib.get('rowSpan', '1'))
                hm = tc.attrib.get('hMerge') is not None
                vm = tc.attrib.get('vMerge') is not None
                if gs > 1 or rs > 1 or hm or vm:
                    merges += 1
                paras = []
                for p in tc.findall('a:txBody/a:p', NS):
                    paras.append(''.join(t.text or '' for t in p.findall('.//a:t', NS)))
                txt = '\n'.join(paras).strip()
                bg_css = ''
                tcPr = tc.find('a:tcPr', NS)
                if tcPr is not None:
                    sf = tcPr.find('a:solidFill', NS)
                    if sf is not None:
                        srgb = sf.find('a:srgbClr', NS)
                        sch = sf.find('a:schemeClr', NS)
                        if srgb is not None:
                            bg_css = '#' + srgb.attrib.get('val', 'FFFFFF')
                        elif sch is not None:
                            bg_css = '#' + str(theme_colors.get(sch.attrib.get('val', ''), 'FFFFFF'))
                row_cells.append({
                    'text': txt,
                    'colSpan': gs,
                    'rowSpan': rs,
                    'hMerge': hm,
                    'vMerge': vm,
                    'bg': bg_css,
                })
            rows.append(row_cells)
        max_cell_len = max((len(c['text']) for r in rows for c in r), default=0)
        out.append({
            'rowCount': len(rows),
            'colCount': len(grid) or (len(rows[0]) if rows else 0),
            'colWidthsPct': col_pcts,
            'mergeCount': merges,
            'maxCellChars': max_cell_len,
            'rows': rows,
        })
    return out


def _render_slide_scene_to_html(zf: zipfile.ZipFile, slide_no: int, scene: dict, tables_meta: list[dict]) -> str:
    theme_colors = scene.get('themeColors') or {}
    rels = _read_slide_rels(zf, slide_no)
    bg_css = '#FFFFFF'
    bg = scene.get('background')
    if isinstance(bg, dict):
        if bg.get('kind') == 'solid':
            bg_css = _rgba_css(bg.get('color'), theme_colors, 'FFFFFF')
        elif bg.get('kind') == 'gradient' and bg.get('stops'):
            stops = ', '.join(f"{_rgba_css(st.get('color'), theme_colors, 'FFFFFF')} {st.get('pos', 0)}%" for st in bg['stops'])
            bg_css = f"linear-gradient({round(float(bg.get('angle', 135)))}deg, {stops})"

    parts = []
    for node in scene.get('nodes') or []:
        box = node.get('box') or [0, 0, 0, 0]
        x, y, w, h = [float(v) for v in box]
        if w <= 0.0005 or h <= 0.0005:
            continue
        left, top, width, height = f'{x * 100:.3f}%', f'{y * 100:.3f}%', f'{w * 100:.3f}%', f'{h * 100:.3f}%'
        kind = node.get('kind')

        if kind == 'image':
            res = _extract_cropped_image_bytes(zf, rels, node)
            if not res:
                continue
            raw, mime = res
            b64 = base64.b64encode(raw).decode('ascii')
            parts.append(
                f'<img src="data:{mime};base64,{b64}" style="position:absolute;left:{left};top:{top};width:{width};height:{height};object-fit:fill;display:block;" />'
            )
            continue

        if kind == 'table':
            tidx = int(node.get('tableIndex', 0))
            tmeta = tables_meta[tidx] if tidx < len(tables_meta) else None
            if not tmeta:
                continue
            colgroup = ''.join(f'<col style="width:{p}%"/>' for p in tmeta['colWidthsPct'])
            trs = []
            for ri, row in enumerate(tmeta['rows']):
                tds = []
                for ci, cell in enumerate(row):
                    if cell['hMerge'] or cell['vMerge']:
                        continue
                    cs_attr = f' colspan="{cell["colSpan"]}"' if cell['colSpan'] > 1 else ''
                    rs_attr = f' rowspan="{cell["rowSpan"]}"' if cell['rowSpan'] > 1 else ''
                    bg_c = cell['bg'] or ('#4641D9' if ri == 0 else ('#F5F7FF' if ri % 2 == 1 else '#FFFFFF'))
                    is_hdr = ri == 0 or bg_c.upper() in ('#4641D9', '#2563EB', '#1E3A8A', '#0F172A')
                    fg_c = '#FFFFFF' if is_hdr else '#1E293B'
                    fw = '700' if is_hdr or ci == 0 else '400'
                    tds.append(
                        f'<td{cs_attr}{rs_attr} style="border:1px solid #CBD5E1;padding:3px 5px;background:{bg_c};color:{fg_c};font-weight:{fw};font-size:10.5px;line-height:1.25;vertical-align:middle;word-break:break-word;white-space:pre-wrap;">{html.escape(cell["text"])}</td>'
                    )
                trs.append('<tr>' + ''.join(tds) + '</tr>')
            parts.append(
                f'<div style="position:absolute;left:{left};top:{top};width:{width};height:{height};overflow:hidden;">'
                f'<table style="width:100%;height:100%;border-collapse:collapse;table-layout:fixed;"><colgroup>{colgroup}</colgroup>{"".join(trs)}</table>'
                f'</div>'
            )
            continue

        # Shape
        fill = node.get('fill') or {}
        bg_style = 'background:transparent;'
        if fill.get('kind') == 'solid':
            bg_style = f'background:{_rgba_css(fill.get("color"), theme_colors, "FFFFFF")};'
        elif fill.get('kind') == 'gradient' and fill.get('stops'):
            stops = ', '.join(f"{_rgba_css(st.get('color'), theme_colors, 'FFFFFF')} {st.get('pos', 0)}%" for st in fill['stops'])
            bg_style = f"background:linear-gradient({round(float(fill.get('angle', 135)))}deg, {stops});"

        stroke = node.get('stroke') or {}
        bdr_style = ''
        if stroke:
            bw_px = max(1, min(4, round(float(stroke.get('widthPt', 1.0)) * 1.333)))
            bdr_kind = 'dashed' if stroke.get('dash') not in (None, '', 'solid') else 'solid'
            bdr_style = f'border:{bw_px}px {bdr_kind} {_rgba_css(stroke.get("color"), theme_colors, "CBD5E1")};'

        geom = str(node.get('geom') or '')
        rad_style = ''
        if 'ellipse' in geom.lower() or 'oval' in geom.lower():
            rad_style = 'border-radius:9999px;'
        elif 'round' in geom.lower():
            rad_px = max(4, min(28, round(min(w * 1280, h * 720) * 0.16)))
            rad_style = f'border-radius:{rad_px}px;'

        sh_style = 'box-shadow:0 3px 10px rgba(15,23,42,0.08);' if node.get('shadow') else ''
        rot = float(node.get('rot') or 0.0)
        rot_style = f'transform:rotate({rot:.1f}deg);' if abs(rot) > 0.5 else ''

        text_html = ''
        if node.get('text'):
            paras_html = []
            for p in node['text'].get('paragraphs') or []:
                algn_map = {'ctr': 'center', 'r': 'right', 'just': 'justify'}
                algn = algn_map.get(p.get('align') or 'l', 'left')
                lh = p.get('lineHeight') or 1.25
                runs_html = []
                for r in p.get('runs') or []:
                    rt = r.get('text') or ''
                    if not rt:
                        continue
                    sz_px = max(9.0, float(r.get('sizePt') or 11.0) * 1.333)
                    fw = '700' if r.get('bold') else '400'
                    tc = _rgba_css(r.get('color'), theme_colors, '1E293B')
                    runs_html.append(f'<span style="font-size:{sz_px:.1f}px;font-weight:{fw};color:{tc};">{html.escape(rt)}</span>')
                paras_html.append(f'<div style="text-align:{algn};line-height:{lh:.2f};">{"".join(runs_html) or "&nbsp;"}</div>')
            anchor = (node['text'].get('anchor') or 't')
            jc = 'center' if anchor == 'ctr' else ('flex-end' if anchor == 'b' else 'flex-start')
            text_html = f'<div style="width:100%;height:100%;display:flex;flex-direction:column;justify-content:{jc};padding:2px 5px;overflow:hidden;word-break:break-word;">{"".join(paras_html)}</div>'

        parts.append(
            f'<div style="position:absolute;left:{left};top:{top};width:{width};height:{height};{bg_style}{bdr_style}{rad_style}{sh_style}{rot_style}">{text_html}</div>'
        )

    return f'''<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; }}
  html, body {{ margin:0; padding:0; width:1280px; height:720px; overflow:hidden; font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif; }}
  #canvas {{ position:relative; width:1280px; height:720px; overflow:hidden; background:{bg_css}; }}
</style>
</head>
<body><div id="canvas">{"".join(parts)}</div></body>
</html>'''


def _build_contact_sheets(labeled_images: list[tuple[str, Path]], out_dir: Path, prefix: str = 'contact', cols: int = 4, thumb_w: int = 380) -> list[Path]:
    thumb_h = round(thumb_w * 9 / 16)
    pad = 14
    hdr_h = 26
    per_sheet = cols * 4
    font = _load_pil_font(15)
    written = []
    for si in range(0, len(labeled_images), per_sheet):
        chunk = labeled_images[si:si + per_sheet]
        rows = math.ceil(len(chunk) / cols)
        W = cols * thumb_w + (cols + 1) * pad
        H = rows * (thumb_h + hdr_h) + (rows + 1) * pad
        sheet = Image.new('RGB', (W, H), (241, 245, 249))
        draw = ImageDraw.Draw(sheet)
        for idx, (label, img_path) in enumerate(chunk):
            r, c = divmod(idx, cols)
            x = pad + c * (thumb_w + pad)
            y = pad + r * (thumb_h + hdr_h + pad)
            draw.rectangle([x, y, x + thumb_w, y + hdr_h], fill=(30, 41, 59))
            draw.text((x + 8, y + 5), label[:46], fill=(255, 255, 255), font=font)
            if img_path.is_file():
                im = Image.open(img_path).convert('RGB').resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
                sheet.paste(im, (x, y + hdr_h))
                draw.rectangle([x, y + hdr_h, x + thumb_w, y + hdr_h + thumb_h], outline=(203, 213, 225), width=1)
        out_p = out_dir / f'{prefix}-{si // per_sheet + 1}.png'
        sheet.save(out_p, format='PNG')
        written.append(out_p)
    return written


def _classify_slide(page_no: int, total_pages: int, scene: dict, tables_meta: list[dict]) -> dict:
    nodes = scene.get('nodes') or []
    all_texts = []
    header_texts = []
    body_nodes = []
    for n in nodes:
        x, y, w, h = n.get('box') or [0, 0, 0, 0]
        txt = _node_text_str(n)[0].strip() if n.get('text') else ''
        if txt:
            all_texts.append(txt)
        if y < 0.145 and txt:
            header_texts.append((x, txt))
        if y + h > 0.145 and y < 0.935:
            body_nodes.append(n)

    header_texts.sort(key=lambda t: t[0])
    # Pick cleanest human title from header
    title = ''
    for _, t in header_texts:
        t_clean = re.sub(r'\s+', ' ', t).strip()
        if len(t_clean) >= 2 and not re.fullmatch(r'\d{1,2}', t_clean):
            title = t_clean[:42]
            break
    if not title and all_texts:
        title = re.sub(r'\s+', ' ', all_texts[0]).strip()[:42]

    full_txt = ' '.join(all_texts)
    body_text_shapes = [n for n in body_nodes if n.get('text') and _node_text_str(n)[0].strip()]
    body_images = [n for n in body_nodes if n.get('kind') == 'image' and (n['box'][2] * n['box'][3]) > 0.008]
    body_tables = [n for n in body_nodes if n.get('kind') == 'table']
    body_chars = sum(len(_node_text_str(n)[0].strip()) for n in body_text_shapes)
    tbl_rows_max = max((t['rowCount'] for t in tables_meta), default=0)
    tbl_cols_max = max((t['colCount'] for t in tables_meta), default=0)
    tbl_merges = sum(t['mergeCount'] for t in tables_meta)
    tbl_max_cell = max((t['maxCellChars'] for t in tables_meta), default=0)

    # Structural signature for duplicate layout detection
    img_buckets = tuple(sorted((round(n['box'][0] * 4), round(n['box'][1] * 4), round(n['box'][2] * 4)) for n in body_images[:8]))
    tbl_sig = tuple((t['colCount'], min(4, t['rowCount'] // 4)) for t in tables_meta)
    sig = (
        len(body_tables),
        len(body_images),
        min(8, len(body_text_shapes) // 3),
        img_buckets[:4],
        tbl_sig,
    )

    # 1. Chrome / Cover / TOC / Section Divider / Ending
    if page_no == 1:
        return {'page': page_no, 'title': title or '封面', 'category': 'skip-chrome', 'reason': '封面页（跳过）', 'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars}}
    if page_no == total_pages and (body_chars < 40 or '感谢' in full_txt or 'THANKS' in full_txt.upper() or '谢谢' in full_txt):
        return {'page': page_no, 'title': title or '封底', 'category': 'skip-chrome', 'reason': '封底页（跳过）', 'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars}}
    if ('CONTENTS' in full_txt.upper() or '目录' in title) and body_chars < 220 and not body_tables:
        return {'page': page_no, 'title': title or '目录', 'category': 'skip-chrome', 'reason': '目录页（跳过）', 'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars}}
    if re.search(r'Part\s*(One|Two|Three|Four|Five|Six|\d+)', full_txt, re.I) or (body_chars < 65 and len(body_images) == 0 and len(body_tables) == 0):
        return {'page': page_no, 'title': title or '章节过渡', 'category': 'skip-chrome', 'reason': '章节/分节过渡页（跳过）', 'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars}}

    # 2. Complex architecture / product panorama -> graphic-candidate
    if ('架构' in title or '全景' in title or '拓扑' in title) and (len(body_text_shapes) >= 20 or len(body_images) >= 8):
        return {
            'page': page_no, 'title': title, 'category': 'graphic-candidate',
            'reason': f'复杂架构/全景图（{len(body_text_shapes)} 个文本框、{len(body_images)} 张图）→ 建议转为「综述框架 + 可随主题换色原稿 SVG graphic」',
            'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars},
        }

    # 3. Extreme project-specific dense walls / huge merged tables -> skip-dense
    if len(body_tables) >= 3 or tbl_rows_max > 17 or tbl_cols_max > 10 or (tbl_merges >= 12 and tbl_max_cell > 220):
        return {
            'page': page_no, 'title': title, 'category': 'skip-dense',
            'reason': f'超密项目特化表格（{len(body_tables)} 表、最大 {tbl_rows_max} 行×{tbl_cols_max} 列、合并 {tbl_merges} 格、单格 {tbl_max_cell} 字），不适合作通用弹性版式',
            'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars},
        }
    if len(body_text_shapes) >= 36 and len(body_tables) == 0 and len(body_images) <= 2:
        return {
            'page': page_no, 'title': title, 'category': 'skip-dense',
            'reason': f'超密自由排布文字墙（{len(body_text_shapes)} 个独立文本框 / {body_chars} 字），强转积木易变形，建议跳过或转为 graphic',
            'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars},
        }

    # 4. Otherwise strong elastic candidate!
    archetype = '原生数据表' if body_tables else ('左文右大图/大屏' if (len(body_images) == 1 and body_images[0]['box'][2] > 0.45) else ('图文卡片组' if body_images else '结构化卡片/要点'))
    return {
        'page': page_no, 'title': title, 'category': 'elastic-candidate',
        'archetype': archetype,
        'reason': f'{archetype}（{len(body_text_shapes)} 文本块 / {len(body_images)} 图 / {len(body_tables)} 表）→ 适合 semantic smart-box-v4 1:1 精编',
        'sig': sig, 'stats': {'shapes': len(body_text_shapes), 'images': len(body_images), 'tables': len(body_tables), 'chars': body_chars},
    }


def cmd_scan(args: argparse.Namespace) -> None:
    pptx_path = Path(args.pptx).expanduser().resolve()
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    html_dir = out_dir / '_html'
    prev_dir = out_dir / 'previews'
    scene_dir = out_dir / 'scenes'
    for d in (html_dir, prev_dir, scene_dir):
        d.mkdir(parents=True, exist_ok=True)

    pptx_bytes = pptx_path.read_bytes()
    with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as zf:
        slide_files = sorted(
            [n for n in zf.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml', n)],
            key=lambda s: int(re.search(r'(\d+)', s).group(1)),
        )
        total = len(slide_files)
        jobs = []
        raw_items = []
        for idx, sf in enumerate(slide_files, 1):
            scene = extract_slide_vector_scene(pptx_bytes, idx)
            tables_meta = _parse_ooxml_tables(zf, idx, scene.get('themeColors') or {})
            (scene_dir / f'P{idx:02d}.json').write_text(
                json.dumps({'page': idx, 'scene': scene, 'tables': tables_meta}, ensure_ascii=False, indent=2),
                encoding='utf-8',
            )
            html_doc = _render_slide_scene_to_html(zf, idx, scene, tables_meta)
            hp = html_dir / f'P{idx:02d}.html'
            pp = prev_dir / f'P{idx:02d}.png'
            hp.write_text(html_doc, encoding='utf-8')
            jobs.append({'htmlPath': str(hp), 'pngPath': str(pp)})
            raw_items.append(_classify_slide(idx, total, scene, tables_meta))

    # Render crisp Chinese 1280x720 previews via headless Chrome
    jobs_file = out_dir / '_render_jobs.json'
    jobs_file.write_text(json.dumps(jobs, ensure_ascii=False), encoding='utf-8')
    node_bin = _find_node_bin()
    subprocess.run([node_bin, str(REPO_ROOT / 'scripts/elastic_bundle_render.mjs'), 'html-shots', str(jobs_file)], check=True)

    # Deduplicate similar layouts among elastic-candidates
    seen_sigs: dict[tuple, int] = {}
    # Also group obvious prefix series like "数据大屏-*" / "应用场景-*" / "人力附件*"
    seen_series: dict[str, int] = {}
    for it in raw_items:
        if it['category'] != 'elastic-candidate':
            continue
        title = it['title']
        series_key = None
        for prefix in ('数据大屏', '应用场景', '人力附件', '龙头调研', '平台功能拆解', '校园功能场景'):
            if prefix in title:
                series_key = prefix
                break
        dup_of = None
        if series_key and series_key in seen_series:
            dup_of = seen_series[series_key]
        elif it['sig'] in seen_sigs and (it['stats']['images'] >= 1 or it['stats']['tables'] >= 1):
            dup_of = seen_sigs[it['sig']]
        if dup_of is not None:
            it['category'] = 'skip-duplicate'
            it['duplicateOf'] = dup_of
            it['reason'] = f'与代表页 P{dup_of:02d} 构图同类（去重跳过）'
        else:
            seen_sigs[it['sig']] = it['page']
            if series_key:
                seen_series[series_key] = it['page']

    # Map duplicate lists back to representatives
    reps_dups: dict[int, list[int]] = collections.defaultdict(list)
    for it in raw_items:
        if it['category'] == 'skip-duplicate' and it.get('duplicateOf'):
            reps_dups[it['duplicateOf']].append(it['page'])
    for it in raw_items:
        if it['page'] in reps_dups:
            it['represents'] = [it['page']] + reps_dups[it['page']]

    # Build contact sheets
    labeled = [(f"P{it['page']:02d} [{it['category']}] {it['title']}", prev_dir / f"P{it['page']:02d}.png") for it in raw_items]
    sheets = _build_contact_sheets(labeled, out_dir, prefix='contact')

    # Save JSON report (convert tuple sig to list)
    for it in raw_items:
        it['sig'] = repr(it['sig'])
    report = {
        'source': str(pptx_path),
        'totalSlides': total,
        'summary': dict(collections.Counter(it['category'] for it in raw_items)),
        'contactSheets': [str(s) for s in sheets],
        'slides': raw_items,
    }
    (out_dir / 'scan-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

    # Write clean human-readable Markdown candidate list for Stage 1 confirmation
    md = [
        f'# 阶段一审稿与去重候选清单：{pptx_path.name}',
        '',
        f'- 总页数：**{total} 页**',
        f'- 推荐弹性精编代表页（`elastic-candidate`）：**{report["summary"].get("elastic-candidate", 0)} 套**',
        f'- 推荐架构/全景矢量位（`graphic-candidate`）：**{report["summary"].get("graphic-candidate", 0)} 套**',
        f'- 构图重复去重跳过（`skip-duplicate`）：**{report["summary"].get("skip-duplicate", 0)} 页**',
        f'- 超密特化跳过（`skip-dense`）：**{report["summary"].get("skip-dense", 0)} 页**',
        f'- 封面/目录/过渡/封底跳过（`skip-chrome`）：**{report["summary"].get("skip-chrome", 0)} 页**',
        '',
        '## 一、建议入选的精品版式清单（请确认/增删页码）',
        '',
        '| 页码 | 标题 | 制作策略 | 代表同类页 | 原因说明 |',
        '|---|---|---|---|---|',
    ]
    for it in raw_items:
        if it['category'] in ('elastic-candidate', 'graphic-candidate'):
            strat = '弹性积木 1:1 精编' if it['category'] == 'elastic-candidate' else '框架 + 可换色 SVG graphic'
            reps = ', '.join(f'P{p:02d}' for p in it.get('represents', [it['page']]))
            md.append(f'| P{it["page"]:02d} | {it["title"]} | {strat} | {reps} | {it["reason"]} |')

    md.extend([
        '',
        '## 二、建议跳过页面明细',
        '',
        '| 页码 | 标题 | 分类 | 跳过原因 |',
        '|---|---|---|---|',
    ])
    for it in raw_items:
        if it['category'] not in ('elastic-candidate', 'graphic-candidate'):
            md.append(f'| P{it["page"]:02d} | {it["title"]} | `{it["category"]}` | {it["reason"]} |')

    (out_dir / 'candidate-list.md').write_text('\n'.join(md) + '\n', encoding='utf-8')
    print(f'OK: scanned {total} slides -> {out_dir / "candidate-list.md"}')
    print('Summary:', json.dumps(report['summary'], ensure_ascii=False))


def _map_hex_to_svg_slot(hx: str) -> str:
    hx = hx.upper().lstrip('#')
    if len(hx) != 6:
        return '{{dk1}}'
    r, g, b = int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)
    if min(r, g, b) > 245:
        return '#FFFFFF'
    if min(r, g, b) > 224:
        return '#F4F6FB'
    if b > r * 1.15 and b > g * 1.15:
        return '{{accent1}}' if max(r, g) < 135 else '{{accent2}}'
    if max(r, g, b) < 80:
        return '{{dk1}}'
    return '#' + hx


def _build_theme_svg_for_body(zf: zipfile.ZipFile, slide_no: int, scene: dict) -> str:
    """Synthesize a clean, theme-recolorable 1180x550 SVG graphic from the slide's body zone (14.5%~93.5%)."""
    theme_colors = scene.get('themeColors') or {}
    rels = _read_slide_rels(zf, slide_no)
    W, H = 1180.0, 550.0
    body_nodes = [n for n in (scene.get('nodes') or []) if (n['box'][1] + n['box'][3]) > 0.145 and n['box'][1] < 0.935]
    if not body_nodes:
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1180 550"></svg>'

    min_x = min(n['box'][0] for n in body_nodes)
    min_y = min(max(0.145, n['box'][1]) for n in body_nodes)
    max_x = max(n['box'][0] + n['box'][2] for n in body_nodes)
    max_y = max(min(0.935, n['box'][1] + n['box'][3]) for n in body_nodes)
    span_x = max(0.1, max_x - min_x)
    span_y = max(0.1, max_y - min_y)
    pad = 12.0
    scale_x = (W - pad * 2) / span_x
    scale_y = (H - pad * 2) / span_y

    els = []
    for n in body_nodes:
        x, y, w, h = [float(v) for v in n['box']]
        if w <= 0.001 or h <= 0.001:
            continue
        sx = pad + (x - min_x) * scale_x
        sy = pad + (y - min_y) * scale_y
        sw = w * scale_x
        sh = h * scale_y

        if n.get('kind') == 'image':
            res = _extract_cropped_image_bytes(zf, rels, n)
            if res:
                raw, mime = res
                b64 = base64.b64encode(raw).decode('ascii')
                els.append(f'<image x="{sx:.1f}" y="{sy:.1f}" width="{sw:.1f}" height="{sh:.1f}" preserveAspectRatio="xMidYMid meet" href="data:{mime};base64,{b64}"/>')
            continue

        if n.get('kind') != 'shape':
            continue

        fill = n.get('fill') or {}
        fill_attr = 'none'
        fill_op = ''
        if fill.get('kind') == 'solid':
            hx, a = _resolve_ooxml_color_hex(fill.get('color'), theme_colors, 'FFFFFF')
            fill_attr = _map_hex_to_svg_slot(hx)
            if a < 0.99:
                fill_op = f' fill-opacity="{a:.2f}"'
        elif fill.get('kind') == 'gradient' and fill.get('stops'):
            hx, a = _resolve_ooxml_color_hex(fill['stops'][0].get('color'), theme_colors, '4641D9')
            fill_attr = _map_hex_to_svg_slot(hx)
            if a < 0.99:
                fill_op = f' fill-opacity="{a:.2f}"'

        stroke = n.get('stroke') or {}
        stroke_attr = 'none'
        stroke_w = '0'
        if stroke:
            hx_s, _ = _resolve_ooxml_color_hex(stroke.get('color'), theme_colors, 'CBD5E1')
            stroke_attr = _map_hex_to_svg_slot(hx_s)
            stroke_w = f'{max(1.0, min(3.0, float(stroke.get("widthPt", 1.0)) * 1.2)):.1f}'

        rx = '6' if 'round' in str(n.get('geom') or '').lower() else '2'
        if fill_attr != 'none' or stroke_attr != 'none':
            els.append(f'<rect x="{sx:.1f}" y="{sy:.1f}" width="{sw:.1f}" height="{sh:.1f}" rx="{rx}" fill="{fill_attr}"{fill_op} stroke="{stroke_attr}" stroke-width="{stroke_w}"/>')

        if n.get('text'):
            txt, pt, bold, tc_tok = _node_text_str(n)
            txt = txt.strip()
            if txt:
                hx_t, _ = _resolve_ooxml_color_hex(tc_tok, theme_colors, '1E293B')
                t_col = '#FFFFFF' if fill_attr in ('{{accent1}}', '{{accent2}}') else _map_hex_to_svg_slot(hx_t)
                if fill_attr == '#FFFFFF' and t_col == '#FFFFFF':
                    t_col = '{{dk1}}'
                lines = [ln.strip() for ln in txt.split('\n') if ln.strip()]
                fs = max(9.5, min(18.0, float(pt or 11.0) * 1.15))
                fw = '700' if bold else '500'
                line_h = fs * 1.28
                start_y = sy + sh / 2 - (len(lines) - 1) * line_h / 2 + fs * 0.35
                for li, ln in enumerate(lines):
                    ly = start_y + li * line_h
                    els.append(
                        f'<text x="{sx + sw / 2:.1f}" y="{ly:.1f}" text-anchor="middle" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif" font-size="{fs:.1f}" font-weight="{fw}" fill="{t_col}">{html.escape(ln)}</text>'
                    )

    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {int(W)} {int(H)}">{"".join(els)}</svg>'


def cmd_extract_assets(args: argparse.Namespace) -> None:
    pptx_path = Path(args.pptx).expanduser().resolve()
    out_dir = Path(args.out).resolve()
    pages = [int(p.strip()) for p in args.pages.split(',') if p.strip()]
    graphic_pages = {int(p.strip()) for p in (args.graphic_pages or '').split(',') if p.strip()}
    pptx_bytes = pptx_path.read_bytes()

    with zipfile.ZipFile(io.BytesIO(pptx_bytes), 'r') as zf:
        for pno in pages:
            scene = extract_slide_vector_scene(pptx_bytes, pno)
            rels = _read_slide_rels(zf, pno)
            pdir = out_dir / 'extracted' / f'P{pno:02d}' / 'assets'
            pdir.mkdir(parents=True, exist_ok=True)
            manifest = []
            for idx, n in enumerate(scene.get('nodes') or [], 1):
                if n.get('kind') != 'image':
                    continue
                x, y, w, h = n['box']
                if y + h <= 0.145 or y >= 0.935:
                    continue
                res = _extract_cropped_image_bytes(zf, rels, n)
                if not res:
                    continue
                raw, mime = res
                ext = '.svg' if 'svg' in mime else ('.png' if 'png' in mime else '.jpg')
                kind = 'icon' if (w * h < 0.008) else ('thumb' if w < 0.25 else 'photo')
                fname = f'{kind}_p{pno:02d}_{idx:02d}{ext}'
                (pdir / fname).write_bytes(raw)
                manifest.append({'file': fname, 'box': n['box'], 'kind': kind, 'bytes': len(raw)})
            if pno in graphic_pages:
                svg_str = _build_theme_svg_for_body(zf, pno, scene)
                gname = f'graphic_p{pno:02d}.svg'
                (pdir / gname).write_text(svg_str, encoding='utf-8')
                manifest.append({'file': gname, 'kind': 'graphic-svg', 'bytes': len(svg_str.encode('utf-8'))})
            (pdir.parent / 'assets-index.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
            print(f'P{pno:02d}: extracted {len(manifest)} assets -> {pdir}')


def _hex_to_rgb(hx: str) -> tuple[int, int, int]:
    c = hx.lstrip('#')
    return int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)


def _rel_luminance(hx: str) -> float:
    def ch(v: int) -> float:
        s = v / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4
    r, g, b = _hex_to_rgb(hx)
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def _contrast_ratio(hex1: str, hex2: str) -> float:
    l1, l2 = _rel_luminance(hex1), _rel_luminance(hex2)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def _resolve_theme_color(ref: str | None, theme: dict[str, str], default_hex: str) -> str:
    s = str(ref or '').strip()
    if not s or s in ('auto', 'transparent', 'none'):
        return default_hex
    if s in theme:
        return theme[s]
    if re.fullmatch(r'#?[0-9A-Fa-f]{6}', s):
        return '#' + s.lstrip('#').upper()
    return default_hex


def _audit_box_tree_static(folder: str, root: dict, asset_names: set[str]) -> tuple[list[str], dict]:
    errors = []
    counts = collections.Counter()
    max_pt = [0.0]

    def record_pt(val):
        try:
            v = float(val)
            if v > max_pt[0]:
                max_pt[0] = v
        except (TypeError, ValueError):
            pass

    def walk(node: dict, inherited_bg: dict[str, str], depth: int = 0) -> None:
        if depth > 10:
            errors.append(f'{folder}: 嵌套深度超过 10 层 ({node.get("id")})')
            return
        nt = node.get('type')
        if nt not in VALID_BOX_TYPES:
            errors.append(f'{folder}: 非法节点类型 type={nt}')
            return
        counts[nt] += 1

        for k in ('iconAsset', 'assetPath', 'defaultPhotoAsset'):
            v = node.get(k)
            if v and v not in asset_names:
                errors.append(f'{folder}: 缺失资产 assets/{v}')
        for it in node.get('items') or []:
            for k in ('iconAsset', 'thumbAsset'):
                v = it.get(k)
                if v and v not in asset_names:
                    errors.append(f'{folder}: 缺失条目资产 assets/{v}')

        sk = node.get('skin') or {}
        record_pt(node.get('pt'))
        record_pt(sk.get('titlePt'))
        record_pt(sk.get('bodyPt'))
        record_pt(sk.get('metricPt'))
        for rr in node.get('runs') or []:
            record_pt(rr.get('pt'))

        # Compute effective bg for contrast check under both themes
        node_bg_map = {}
        for tname, tmap in AUDIT_THEMES.items():
            bg_ref = sk.get('bg')
            if not bg_ref and sk.get('gradient'):
                bg_ref = sk['gradient'].get('from')
            if not bg_ref or bg_ref in ('transparent', 'none'):
                if nt == 'banner':
                    v = node.get('variant', 'soft')
                    bg_ref = 'dark' if v == 'dark' else ('card' if v == 'dashed' else ('transparent' if v in ('plain', 'meta') else 'soft'))
                elif nt in ('group', 'split-bar', 'tag-bar', 'tier-cards'):
                    bg_ref = 'card'
                elif nt == 'shape' and node.get('shapeKind') not in ('hline', 'vline', 'dot'):
                    bg_ref = 'accent1'
            node_bg_map[tname] = inherited_bg[tname] if bg_ref in (None, '', 'transparent', 'none') else _resolve_theme_color(bg_ref, tmap, inherited_bg[tname])

        # Check text contrast on text-bearing leaf nodes
        if nt in ('banner', 'split-bar', 'group') and (node.get('text') or node.get('title')):
            for tname, tmap in AUDIT_THEMES.items():
                is_dark_banner = (nt == 'banner' and (node.get('variant') == 'dark' or sk.get('bg') in ('dark', 'dk2')))
                def_fg = '#FFFFFF' if is_dark_banner else (tmap['accent1'] if (nt == 'banner' and node.get('variant') == 'meta') else tmap['dk1'])
                fg_hex = _resolve_theme_color(sk.get('textColor'), tmap, def_fg)
                cr = _contrast_ratio(node_bg_map[tname], fg_hex)
                if cr < 3.0:
                    errors.append(f'{folder}({node.get("id")}): [{tname}] 文字对比度过低 ({cr:.2f} < 3.0, bg={node_bg_map[tname]}, text={fg_hex})')

        if nt == 'text':
            for tname, tmap in AUDIT_THEMES.items():
                base_fg = _resolve_theme_color(sk.get('textColor') or node.get('color'), tmap, tmap['dk1'])
                runs = node.get('runs') or ([{'text': node.get('text') or '', 'color': sk.get('textColor') or node.get('color')}] if node.get('text') else [])
                for ri, rr in enumerate(runs):
                    if not str(rr.get('text') or '').strip():
                        continue
                    fg_hex = _resolve_theme_color(rr.get('color'), tmap, base_fg)
                    cr = _contrast_ratio(node_bg_map[tname], fg_hex)
                    if cr < 3.0:
                        errors.append(f'{folder}({node.get("id")}[r{ri}]): [{tname}] 文本对比度过低 ({cr:.2f} < 3.0, bg={node_bg_map[tname]}, text={fg_hex})')

        if nt == 'shape' and node.get('text') and node.get('shapeKind') not in ('hline', 'vline', 'dot'):
            for tname, tmap in AUDIT_THEMES.items():
                is_dark_s = (sk.get('bg') in ('accent1', 'accent2', 'dark', 'dk2') or bool(sk.get('gradient')) or not sk.get('bg'))
                def_fg = '#FFFFFF' if is_dark_s else tmap['dk1']
                fg_hex = _resolve_theme_color(sk.get('textColor') or node.get('color'), tmap, def_fg)
                cr = _contrast_ratio(node_bg_map[tname], fg_hex)
                if cr < 3.0:
                    errors.append(f'{folder}({node.get("id")}): [{tname}] 图形文字对比度过低 ({cr:.2f} < 3.0, bg={node_bg_map[tname]}, text={fg_hex})')

        if nt == 'tier-cards':
            for idx, it in enumerate(node.get('items') or []):
                isk = {**sk, **(it.get('skin') or {})}
                for tname, tmap in AUDIT_THEMES.items():
                    bg_ref = isk.get('bg') or (isk.get('gradient') or {}).get('from') or 'card'
                    cbg = inherited_bg[tname] if bg_ref in ('transparent', 'none') else _resolve_theme_color(bg_ref, tmap, '#FFFFFF')
                    fg_hex = _resolve_theme_color(isk.get('textColor'), tmap, tmap['dk1'])
                    cr = _contrast_ratio(cbg, fg_hex)
                    if cr < 3.0:
                        errors.append(f'{folder}({node.get("id")}[{idx}]): [{tname}] 卡片文字对比度过低 ({cr:.2f} < 3.0, bg={cbg}, text={fg_hex})')

        for ch in node.get('children') or []:
            walk(ch, node_bg_map, depth + 1)

    walk(root, {k: '#FFFFFF' for k in AUDIT_THEMES}, 0)

    total_nodes = sum(counts.values())
    banner_cnt = counts.get('banner', 0)
    semantic_cnt = sum(counts.get(t, 0) for t in SEMANTIC_TYPES)

    # Anti-slicing hard gate! (Allows structured Figma frame/text/shape/repeat up to 96 nodes, strictly blocks banner dumps)
    if banner_cnt > 6:
        errors.append(f'{folder}: 触发反机械硬切红线——含 {banner_cnt} 个零散 banner（上限 6），请改用 frame / repeat / text / shape / tier-cards 等语义原语')
    if total_nodes > 96:
        errors.append(f'{folder}: 触发反机械硬切红线——总节点数 {total_nodes}（上限 96），请收敛结构为简洁可复用的版式积木树')
    if total_nodes >= 3 and semantic_cnt == 0:
        errors.append(f'{folder}: 缺少语义积木（全由容器与 banner 拼装），请使用语义化组件')

    return errors, {'totalNodes': total_nodes, 'bannerCount': banner_cnt, 'semanticCount': semantic_cnt, 'maxPt': max_pt[0], 'types': dict(counts)}


def _stitch_side_by_side(left_path: Path | None, right_path: Path, out_path: Path, title: str, status_ok: bool) -> None:
    W, H = 640, 360
    hdr = 34
    canvas = Image.new('RGB', (W * 2 + 24, H + hdr + 12), (248, 250, 252))
    draw = ImageDraw.Draw(canvas)
    font = _load_pil_font(16)
    bar_clr = (22, 163, 74) if status_ok else (220, 38, 38)
    draw.rectangle([0, 0, W * 2 + 24, hdr], fill=bar_clr)
    status_lbl = 'PASS' if status_ok else 'FAIL'
    draw.text((12, 7), f'[{status_lbl}] {title}    |    左：原稿 1280x720 参考图    vs    右：平台 SmartBoxCanvas 实机渲染', fill=(255, 255, 255), font=font)
    if left_path and left_path.is_file():
        im_l = Image.open(left_path).convert('RGB').resize((W, H), Image.Resampling.LANCZOS)
        canvas.paste(im_l, (8, hdr + 6))
    else:
        draw.rectangle([8, hdr + 6, 8 + W, hdr + 6 + H], fill=(226, 232, 240))
        draw.text((220, hdr + 170), '缺失 preview.png', fill=(100, 116, 139), font=font)
    if right_path.is_file():
        im_r = Image.open(right_path).convert('RGB').resize((W, H), Image.Resampling.LANCZOS)
        canvas.paste(im_r, (W + 16, hdr + 6))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format='PNG')


def _pack_dir_to_zip_bytes(layouts_dir: Path) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(layouts_dir.rglob('*')):
            if not p.is_file():
                continue
            rel = p.relative_to(layouts_dir)
            if any(part.startswith('.') or part == '__MACOSX' for part in rel.parts):
                continue
            zf.write(p, rel.as_posix())
    return buf.getvalue()


def run_verify(layouts_dir: Path, qa_dir: Path, run_browser: bool = True, theme_json: str | None = None) -> dict:
    layouts_dir = layouts_dir.resolve()
    qa_dir = qa_dir.resolve()
    qa_dir.mkdir(parents=True, exist_ok=True)

    folders = sorted(d.name for d in layouts_dir.iterdir() if d.is_dir() and (d / 'elastic.json').is_file())
    if not folders:
        raise RuntimeError(f'在 {layouts_dir} 下未找到包含 elastic.json 的子目录')

    errors = []
    per_layout = {}

    # Gate 1 + 2 + 3: Static schema, anti-slicing, WCAG contrast
    for folder in folders:
        fdir = layouts_dir / folder
        spec = json.loads((fdir / 'elastic.json').read_text(encoding='utf-8'))
        mj = fdir / 'manifest.json'
        if not mj.is_file():
            errors.append(f'{folder}: 缺少 manifest.json')
            manifest = {}
        else:
            manifest = json.loads(mj.read_text(encoding='utf-8'))
            bad_secs = [s for s in manifest.get('recommendedSections') or [] if s not in VALID_SECS]
            if bad_secs or not manifest.get('recommendedSections'):
                errors.append(f'{folder}: manifest.json 章节代码非法或为空 {bad_secs}')
        prev_p = fdir / 'preview.png'
        if not prev_p.is_file():
            errors.append(f'{folder}: 缺少原稿参考图 preview.png（原稿叠看必需）')
        else:
            with Image.open(prev_p) as im:
                if im.size != (1280, 720):
                    errors.append(f'{folder}: preview.png 尺寸应为 1280x720，实际 {im.size}')

        if spec.get('engine') != 'smart-box-v4' or not isinstance(spec.get('root'), dict):
            errors.append(f'{folder}: engine 必须为 smart-box-v4 且包含 root')
            continue

        asset_dir = fdir / 'assets'
        asset_names = {p.name for p in asset_dir.iterdir() if p.is_file()} if asset_dir.is_dir() else set()
        static_errs, stats = _audit_box_tree_static(folder, spec['root'], asset_names)
        errors.extend(static_errs)
        per_layout[folder] = {'name': manifest.get('name', folder), 'staticErrors': static_errs, 'stats': stats}

    # Gate 1b: Real temporary PlanningCenter.import_layout_zip + native PPTX export round-trip
    zip_bytes = _pack_dir_to_zip_bytes(layouts_dir)
    with tempfile.TemporaryDirectory(prefix='elastic-kit-verify-') as td:
        store = PlanningCenter(td)
        admin = {'id': 'kit-verifier', 'role': 'admin', 'name': 'KitVerifier'}
        imp_res = store.import_layout_zip(admin, 'bundle.pc-elastic.zip', zip_bytes, scope='personal')
        imported_items = imp_res.get('items') if isinstance(imp_res, dict) and 'items' in imp_res else [imp_res]
        skipped = imp_res.get('skipped') or [] if isinstance(imp_res, dict) else []
        if skipped:
            errors.append(f'后端导入跳过 {len(skipped)} 项: {skipped}')
        if len(imported_items) != len(folders):
            errors.append(f'后端导入数量不匹配: 预期 {len(folders)}，实际 {len(imported_items)}')

        # Activate & export a synthetic project containing all imported layouts
        proj = store.create_project(admin, {'name': 'KitNativeExportCheck', 'preset': 'system-v4'})
        sec_pool = [s for s in proj['sections'] if s['code'] != 'cover']
        for idx, item in enumerate(imported_items):
            act = store.manage_layout(admin, item['id'], 'activate', item['revision'])
            if idx < len(sec_pool):
                store.save_section(admin, proj['id'], sec_pool[idx]['id'], {'enabled': True, 'layoutId': act['id'], 'contentModel': {}})
        exp = store.export_pptx(admin, proj['id'], {'themePackId': 'builtin-tech-blue'})
        dl = store.get_export_file(admin, proj['id'], exp['id'])
        pptx_audit = validate_pptx_package(dl['payload'])
        if pptx_audit.get('brokenRels', 0) != 0:
            errors.append(f'原生 PPTX 导出存在损坏关系 brokenRels={pptx_audit["brokenRels"]}')

    # Gate 4 + 5: Real SmartBoxCanvas Chrome render + visual comparison sheets
    browser_report = None
    compare_files = []
    if run_browser:
        node_bin = _find_node_bin()
        cmd = [node_bin, str(REPO_ROOT / 'scripts/elastic_bundle_render.mjs'), 'qa-layouts', str(layouts_dir), str(qa_dir)]
        if theme_json:
            cmd.append(theme_json)
        subprocess.run(cmd, check=True)
        browser_report = json.loads((qa_dir / 'browser-audit.json').read_text(encoding='utf-8'))
        for pe in browser_report.get('pageErrors') or []:
            errors.append(f'浏览器 pageerror: {pe}')
        for r in browser_report.get('results') or []:
            f = r['folder']
            f_errs = []
            if r.get('brokenImages', 0) > 0:
                f_errs.append(f'{f}: 存在 {r["brokenImages"]} 张图片加载失败')
            if r.get('placeholderLeaks'):
                f_errs.append(f'{f}: 露出默认占位字 {r["placeholderLeaks"]}')
            if r.get('overflows'):
                f_errs.append(f'{f}: DOM 溢出/裁切 {r["overflows"]}')
            errors.extend(f_errs)
            if f in per_layout:
                per_layout[f]['browserErrors'] = f_errs
            cmp_p = qa_dir / 'compare' / f'{f}.png'
            ok_flag = not (per_layout.get(f, {}).get('staticErrors') or f_errs)
            _stitch_side_by_side(layouts_dir / f / 'preview.png', Path(r['shotPath']), cmp_p, f, ok_flag)
            compare_files.append((f, cmp_p))
        ec = browser_report.get('elasticCheck')
        if ec and not ec.get('passed'):
            errors.append(f'删卡弹性/红金换肤验收未通过: {ec}')

        # Also build a compact multi-page comparison overview sheet (2 rows per sheet)
        if compare_files:
            for si in range(0, len(compare_files), 4):
                chunk = compare_files[si:si + 4]
                imgs = [Image.open(p).convert('RGB') for _, p in chunk]
                sw = max(im.width for im in imgs)
                sh = sum(im.height + 10 for im in imgs) + 10
                ov = Image.new('RGB', (sw, sh), (226, 232, 240))
                cy = 10
                for im in imgs:
                    ov.paste(im, (0, cy))
                    cy += im.height + 10
                ov.save(qa_dir / f'compare-sheet-{si // 4 + 1}.png', format='PNG')

    summary = {
        'passed': len(errors) == 0,
        'layoutCount': len(folders),
        'errorCount': len(errors),
        'errors': errors,
        'pptxBrokenRels': pptx_audit.get('brokenRels', 0),
        'elasticCheck': (browser_report or {}).get('elasticCheck'),
        'perLayout': per_layout,
    }
    (qa_dir / 'verify-summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    return summary


def cmd_verify(args: argparse.Namespace) -> None:
    res = run_verify(Path(args.layouts_dir), Path(args.out), run_browser=not args.no_browser, theme_json=args.theme_json)
    print(json.dumps({'passed': res['passed'], 'layoutCount': res['layoutCount'], 'errorCount': res['errorCount'], 'pptxBrokenRels': res['pptxBrokenRels']}, ensure_ascii=False))
    if not res['passed']:
        for e in res['errors']:
            print('ERROR:', e, file=sys.stderr)
        sys.exit(1)


def cmd_pack(args: argparse.Namespace) -> None:
    layouts_dir = Path(args.layouts_dir).resolve()
    out_zip = Path(args.output).expanduser().resolve()
    qa_dir = Path(args.qa_dir).resolve() if args.qa_dir else (out_zip.parent / '_qa_pack_check')
    res = run_verify(layouts_dir, qa_dir, run_browser=not args.skip_browser_qa, theme_json=args.theme_json)
    if not res['passed']:
        for e in res['errors']:
            print('ERROR:', e, file=sys.stderr)
        sys.exit(1)
    zip_bytes = _pack_dir_to_zip_bytes(layouts_dir)
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    out_zip.write_bytes(zip_bytes)
    sha = hashlib.sha256(zip_bytes).hexdigest()
    print(f'PACKED OK: {out_zip} ({len(zip_bytes):,} bytes, {res["layoutCount"]} layouts, sha256={sha})')


def main() -> None:
    ap = argparse.ArgumentParser(description='Official Elastic Bundle Kit (smart-box-v4)')
    sub = ap.add_subparsers(dest='cmd', required=True)

    p_scan = sub.add_parser('scan', help='Stage 1: render crisp Chinese previews & generate deduplicated candidate list')
    p_scan.add_argument('pptx', help='Source .pptx path')
    p_scan.add_argument('--out', required=True, help='Working output directory')
    p_scan.set_defaults(func=cmd_scan)

    p_ext = sub.add_parser('extract-assets', help='Extract cropped images and theme-recolorable SVG graphics for selected pages')
    p_ext.add_argument('pptx', help='Source .pptx path')
    p_ext.add_argument('--pages', required=True, help='Comma-separated slide numbers, e.g. 5,6,10,25')
    p_ext.add_argument('--graphic-pages', default='', help='Comma-separated slide numbers to synthesize theme SVG graphics')
    p_ext.add_argument('--out', required=True, help='Working output directory')
    p_ext.set_defaults(func=cmd_extract_assets)

    p_ver = sub.add_parser('verify', help='Run all 5 hard quality gates & build side-by-side visual diff sheets')
    p_ver.add_argument('layouts_dir', help='Directory containing layout subfolders')
    p_ver.add_argument('--out', required=True, help='QA output directory')
    p_ver.add_argument('--no-browser', action='store_true', help='Skip Chrome visual rendering gate')
    p_ver.add_argument('--theme-json', default=None, help='Optional theme override JSON for Chrome QA')
    p_ver.set_defaults(func=cmd_verify)

    p_pack = sub.add_parser('pack', help='Verify hard gates and package clean .pc-elastic.zip')
    p_pack.add_argument('layouts_dir', help='Directory containing layout subfolders')
    p_pack.add_argument('--output', required=True, help='Output .zip path')
    p_pack.add_argument('--qa-dir', default=None, help='QA output directory')
    p_pack.add_argument('--skip-browser-qa', action='store_true', help='Skip Chrome gate during pack')
    p_pack.add_argument('--theme-json', default=None, help='Optional theme override JSON for Chrome QA')
    p_pack.set_defaults(func=cmd_pack)

    args = ap.parse_args()
    args.func(args)


if __name__ == '__main__':
    main()
