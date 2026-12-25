"""Planning final handoff package for PND (QIHBG owns package and receipts only).

Tables live in ``research.sqlite3`` so the package is created in the same
transaction as the final review decision (disposition=establish).
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import secrets
from datetime import datetime, timezone

from business_contracts import (
    ACCEPTANCE_RULES,
    COST_BANDS,
    COST_DIMENSION_ID,
    DIMENSION_BY_ID,
    DIMENSIONS,
    PLANNING_FORM_FIELDS,
    PLANNING_ITEM_COLUMNS,
    PRIORITIES,
    compute_deviation,
    validate_planning_item,
)

ITEM_STATUSES = ('pending', 'accepted', 'splitting', 'done', 'rejected')
ITEM_STATUS_LABELS = {
    'pending': '待承接',
    'accepted': '已接收',
    'splitting': '拆解中',
    'done': '拆解完成',
    'rejected': '已退回',
}
LOCKED_STATUSES = ('accepted', 'splitting', 'done')
STATUS_LABELS = {
    'empty': '待补充交接项',
    'pending': '待承接',
    'returned': '已退回',
    'partial': '承接中',
    'accepted': '已接收',
    'splitting': '拆解中',
    'done': '拆解完成',
    'invalid': '已失效',
}

HEADER_ALIASES = {
    'project_name': ('项目名称', '项目名'),
    'department': ('所属部门', '部门'),
    'version': ('版本', '版本号'),
    'acceptance_date': ('验收日期', '验收时间', '验收日'),
    'planner': ('企划人员', '企划人', '编制人', '企划负责人'),
    'project_manager': ('项目经理', '项目负责人', '负责人'),
}

ITEM_ALIASES = {
    'product_name': ('产品名称', '产品', '机型'),
    'requirement_category': ('需求分类', '需求类别', '分类', '类别'),
    'module': ('模块', '所属模块', '功能模块'),
    'function_param': ('功能/参数', '功能参数', '功能', '参数', '功能/性能参数'),
    'description': ('需求描述', '需求说明', '描述', '说明'),
    'priority': ('优先级', '级别', '等级'),
    'remark': ('备注', '说明备注'),
    'requirement_sea': ('关联需求海洋', '需求海洋', '需求海洋编号', '关联需求', '需求编号'),
    'dimension': ('关联维度', '竞争力维度', '12维竞争力', '十二维竞争力', '维度', '竞争力目标'),
    'deviated': ('偏离', '是否偏离', '偏离标记', '验收偏离'),
}

COST_WORDS = re.compile(r'成本|报价|毛利|定价|售价|价格|BOM|采购价|底价|折扣', re.I)
COST_KEYWORD_NUMBER = re.compile(
    r'((?:售价|价格|定价|报价|成本|毛利|底价|采购价)\s*[:：]?\s*)[¥￥]?\d[\d,.]*(?:\s*(?:万元|元|万|亿|块))?'
)
COST_NUMBER = re.compile(
    r'(?:¥|￥|RMB|rmb)\s*\d[\d,.]*|\d[\d,.]*\s*(?:万元|元|万|亿|块|折|%|％)(?:/[^\s，,;；]*)?'
)


class HandoffError(Exception):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def _stamp():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def _encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def _decode(value, default=None):
    if not value:
        return default
    try:
        return json.loads(value)
    except Exception:
        return default


def _has_table(db, name):
    return bool(db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)
    ).fetchone())


def _ensure(db):
    db.execute('''CREATE TABLE IF NOT EXISTS planning_handoffs(
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        owner TEXT NOT NULL,
        review TEXT NOT NULL,
        publication TEXT NOT NULL DEFAULT '',
        artifact TEXT NOT NULL DEFAULT '',
        final_material TEXT NOT NULL,
        final_hash TEXT NOT NULL,
        major INTEGER NOT NULL,
        minor INTEGER NOT NULL,
        form_no TEXT NOT NULL,
        header_json TEXT NOT NULL,
        rules_json TEXT NOT NULL,
        source_json TEXT NOT NULL DEFAULT '{}',
        approved_at TEXT NOT NULL DEFAULT '',
        approved_by TEXT NOT NULL DEFAULT '',
        product_type TEXT NOT NULL DEFAULT '',
        dispatch_count INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        UNIQUE(project, final_hash)
    )''')
    db.execute('''CREATE TABLE IF NOT EXISTS planning_handoff_items(
        handoff TEXT NOT NULL,
        item_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        item_hash TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending',
        deviated INTEGER NOT NULL DEFAULT 0,
        dimension_id TEXT NOT NULL DEFAULT '',
        pnd_requirement_id TEXT NOT NULL DEFAULT '',
        receiver TEXT NOT NULL DEFAULT '',
        receipt_at TEXT NOT NULL DEFAULT '',
        reject_reason TEXT NOT NULL DEFAULT '',
        split_progress TEXT NOT NULL DEFAULT '',
        push_count INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL,
        updated TEXT NOT NULL,
        PRIMARY KEY(handoff, item_id)
    )''')
    db.execute('''CREATE TABLE IF NOT EXISTS planning_handoff_receipts(
        id TEXT PRIMARY KEY,
        handoff TEXT NOT NULL,
        item_id TEXT NOT NULL,
        item_version INTEGER NOT NULL DEFAULT 1,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        actor TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL
    )''')


def _norm_header_text(value):
    if value is None:
        return ''
    text = str(value)
    text = re.sub(r'[（(][^）)]*[）)]', '', text)
    return re.sub(r'\s+', '', text).strip()


def _clean_cell(value):
    if value is None:
        return ''
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, bool):
        return '是' if value else ''
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, dict):
        for key in ('text', 'value', 'label', 'content'):
            if key in value and not isinstance(value[key], (dict, list)):
                return _clean_cell(value[key])
    return str(value).strip()


def _map_headers(headers, aliases, *, minimum, required=()):
    keys = [_norm_header_text(h) for h in headers]
    mapping = {}
    used = set()
    pairs = sorted(
        ((alias, field) for field, names in aliases.items() for alias in names),
        key=lambda item: len(item[0]),
        reverse=True,
    )
    for alias, field in pairs:
        alias_n = _norm_header_text(alias)
        if not alias_n or field in mapping:
            continue
        for idx, key in enumerate(keys):
            if idx in used or not key:
                continue
            if key == alias_n:
                mapping[field] = idx
                used.add(idx)
                break
    if len(mapping) < minimum:
        for alias, field in pairs:
            alias_n = _norm_header_text(alias)
            if len(alias_n) < 2 or field in mapping:
                continue
            for idx, key in enumerate(keys):
                if idx in used or not key:
                    continue
                if alias_n in key:
                    mapping[field] = idx
                    used.add(idx)
                    break
    if any(field not in mapping for field in required):
        return None
    return mapping


def _tiptap_rows(rich):
    rows = []
    if not isinstance(rich, dict):
        return rows
    for node in rich.get('content') or []:
        if not isinstance(node, dict) or node.get('type') != 'table':
            continue
        for row in node.get('content') or []:
            if not isinstance(row, dict):
                continue
            cells = []
            for cell in row.get('content') or []:
                if not isinstance(cell, dict):
                    continue
                parts = []
                for child in cell.get('content') or []:
                    if isinstance(child, dict) and child.get('type') == 'text':
                        parts.append(str(child.get('text') or ''))
                    elif isinstance(child, dict) and child.get('content'):
                        parts.extend(_tiptap_text(child))
                cells.append(''.join(parts).strip())
            if cells:
                rows.append(cells)
        if rows:
            break
    return rows


def _tiptap_text(node):
    out = []
    if not isinstance(node, dict):
        return out
    if node.get('type') == 'text':
        out.append(str(node.get('text') or ''))
    for child in node.get('content') or []:
        out.extend(_tiptap_text(child))
    return out


def _content_model_rows(model):
    if not isinstance(model, dict):
        return []
    rows = []
    blocks = model.get('blocks') if isinstance(model.get('blocks'), list) else []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        headers = block.get('headers')
        if isinstance(headers, list) and headers:
            rows.append([_clean_cell(h) for h in headers])
        body = block.get('rows')
        if isinstance(body, list):
            for row in body:
                if isinstance(row, list):
                    rows.append([_clean_cell(c) for c in row])
                elif isinstance(row, dict):
                    rows.append([_clean_cell(v) for v in row.values()])
        if rows:
            break
    return rows


def _table_rows(table):
    if not isinstance(table, dict):
        return [], []
    headers = table.get('headers')
    data = table.get('rows')
    out_h = [_clean_cell(h) for h in headers] if isinstance(headers, list) else []
    out_r = []
    if isinstance(data, list):
        for row in data:
            if isinstance(row, list):
                out_r.append([_clean_cell(c) for c in row])
            elif isinstance(row, dict):
                out_r.append([_clean_cell(v) for v in row.values()])
    return out_h, out_r


def _candidate_tables(snapshot):
    sections = snapshot.get('sections') if isinstance(snapshot.get('sections'), list) else []
    found = []
    for section in sections:
        if not isinstance(section, dict):
            continue
        title = str(section.get('title') or '')
        headers, rows = _table_rows(section.get('table'))
        if rows:
            found.append((title, headers, rows))
        rich_rows = _tiptap_rows(section.get('richContent'))
        if rich_rows:
            found.append((title, [], rich_rows))
        model_rows = _content_model_rows(section.get('contentModel'))
        if model_rows:
            found.append((title, [], model_rows))
    return found


def _header_from_snapshot(snapshot):
    sections = snapshot.get('sections') if isinstance(snapshot.get('sections'), list) else []
    header_values = {}
    full_text = []
    for section in sections:
        if not isinstance(section, dict):
            continue
        for key in ('title', 'guidance'):
            if section.get(key):
                full_text.append(str(section.get(key)))
        for slots in (section.get('slots') or []):
            if isinstance(slots, dict):
                full_text.append(_clean_cell(slots.get('content') or slots.get('text') or slots.get('value')))
        headers, rows = _table_rows(section.get('table'))
        all_rows = ([headers] if headers else []) + rows
        for row_idx, r in enumerate(all_rows):
            mapping = _map_headers(r, HEADER_ALIASES, minimum=4)
            if mapping and row_idx + 1 < len(all_rows):
                values_row = all_rows[row_idx + 1]
                for field, idx in mapping.items():
                    if field not in header_values and idx < len(values_row):
                        value = _clean_cell(values_row[idx])
                        if value:
                            header_values[field] = value
                continue
            for col_idx, cell in enumerate(r):
                norm = _norm_header_text(cell)
                if not norm:
                    continue
                for field, aliases in HEADER_ALIASES.items():
                    if field in header_values:
                        continue
                    if norm in {_norm_header_text(alias) for alias in aliases} and col_idx + 1 < len(r):
                        value = _clean_cell(r[col_idx + 1])
                        if value:
                            header_values[field] = value
                        break
        rich = section.get('richContent')
        if isinstance(rich, dict):
            full_text.append(''.join(_tiptap_text(rich)))
    joined = '\n'.join(full_text)
    for field, aliases in HEADER_ALIASES.items():
        if field in header_values:
            continue
        for alias in aliases:
            match = re.search(re.escape(alias) + r'\s*[:：]\s*([^\n，,；;]{1,40})', joined)
            if match:
                header_values[field] = match.group(1).strip()
                break
    return header_values


def _parse_priority(value):
    raw = str(value or '').strip().upper()
    if raw in PRIORITIES:
        return raw
    if '基本' in raw or 'A' in raw:
        return 'A'
    if '投标' in raw or 'B' in raw:
        return 'B'
    if '可选' in raw or 'C' in raw:
        return 'C'
    return 'A'


def _parse_deviated(value):
    raw = str(value or '').strip().lower()
    if not raw:
        return False
    return raw in {'1', 'true', 'yes', 'y', '是', '偏离', '有偏离', 'x', '✓', '√'}


def _parse_dimension(value):
    raw = str(value or '').strip()
    if not raw:
        return ''
    up = raw.upper().replace(' ', '').replace('_', '-')
    match = re.search(r'DIM-?0?(\d{1,2})', up)
    if match:
        dim_id = f'DIM-{int(match.group(1)):02d}'
        return dim_id if dim_id in DIMENSION_BY_ID else ''
    for dim in DIMENSIONS:
        base = dim['name'].split('（')[0]
        if raw in (dim['id'], dim['name'], dim['key']) or base in raw:
            return dim['id']
    return ''


def _parse_cost_band(text):
    raw = str(text or '').strip()
    if not raw:
        return ''
    if raw in COST_BANDS:
        return COST_BANDS[raw]
    if '优势' in raw and ('显著' in raw or '明显' in raw):
        return '显著优势'
    for label in ('显著优势', '优势', '持平', '劣势'):
        if label in raw:
            return label
    return ''


def _next_sea(used):
    seq = 1001
    while f'HY-{seq:04d}' in used:
        seq += 1
    value = f'HY-{seq:04d}'
    used.add(value)
    return value


def _sanitize_cost(payload):
    text_fields = ('product_name', 'requirement_category', 'module', 'function_param', 'description', 'remark')
    combined = ' '.join(str(payload.get(k) or '') for k in text_fields)
    cost_related = payload.get('dimensionId') == COST_DIMENSION_ID or bool(COST_WORDS.search(combined))
    if not cost_related:
        payload['costBand'] = ''
        return payload, False
    band = _parse_cost_band(payload.get('costBand')) or _parse_cost_band(combined)
    changed = False
    warnings = []
    for key in text_fields:
        before = str(payload.get(key) or '')
        after = COST_KEYWORD_NUMBER.sub(r'\1[已剔除]', before)
        after = COST_NUMBER.sub('[已剔除]', after)
        after = re.sub(r'([，,；;])\s*[，,；;]+', r'\1', after).strip(' ，,;；')
        if after != before:
            changed = True
            warnings.append(f'{payload.get("product_name") or "成本项"}：已剔除成本具体数值')
        limit = 4000 if key == 'description' else 240
        payload[key] = after[:limit]
    payload['costBand'] = band
    if band:
        note = f'市售价等级：{band}'
        remark = str(payload.get('remark') or '')
        if note not in remark:
            payload['remark'] = ((remark + '；') if remark else '') + note
            payload['remark'] = payload['remark'][:240]
    return payload, changed


def _normalize_cost_for_manual(payload):
    cost_related = (
        payload.get('dimensionId') == COST_DIMENSION_ID
        or any(COST_WORDS.search(str(payload.get(k) or '')) for k in (
            'product_name', 'requirement_category', 'module', 'function_param', 'description', 'remark'))
    )
    if cost_related and not payload.get('costBand'):
        band = _parse_cost_band(' '.join(str(payload.get(k) or '') for k in (
            'product_name', 'requirement_category', 'module', 'function_param', 'description', 'remark')))
        if band:
            payload['costBand'] = band
    return _sanitize_cost(payload)


def _extract_items(snapshot):
    tables = _candidate_tables(snapshot)
    sections = snapshot.get('sections') if isinstance(snapshot.get('sections'), list) else []
    rich_fallback = []
    for section in sections:
        if isinstance(section, dict) and section.get('richContent'):
            rich_fallback.append(section['richContent'])
    warnings = []
    matched = 0
    rows_out = []
    used_seas = set()
    for title, headers, rows in tables:
        if not rows:
            continue
        has_header = bool(headers)
        candidate_headers = headers if has_header else rows[0]
        data_rows = rows if has_header else rows[1:]
        mapping = _map_headers(
            candidate_headers, ITEM_ALIASES,
            minimum=5,
            required=('priority',),
        )
        if not mapping or not ('description' in mapping or 'function_param' in mapping):
            continue
        matched += 1
        for row in data_rows:
            if not row or not any(str(c or '').strip() for c in row):
                continue
            def cell(field):
                idx = mapping.get(field)
                return _clean_cell(row[idx]) if idx is not None and idx < len(row) else ''
            base = {key: cell(key) for key, _ in PLANNING_ITEM_COLUMNS}
            if not any(base.values()):
                continue
            if not base['product_name'] and not base['description'] and not base['function_param']:
                continue
            priority_raw = base.get('priority') or ''
            base['priority'] = _parse_priority(priority_raw)
            if not base.get('requirement_category'):
                base['requirement_category'] = title or '产品需求'
            if not base.get('description'):
                base['description'] = base.get('function_param') or base.get('module') or ''
            if not base.get('function_param'):
                base['function_param'] = base.get('description') or base.get('module') or ''
            if not base.get('product_name'):
                base['product_name'] = cell('product_name') or '产品'
            if not base.get('requirement_sea'):
                sea = _next_sea(used_seas)
                base['requirement_sea'] = sea
            else:
                used_seas.add(base['requirement_sea'])
            try:
                base = validate_planning_item(base)
            except ValueError as error:
                warnings.append(f'跳过一行需求：{error}')
                continue
            payload = dict(base)
            dim_id = _parse_dimension(cell('dimension'))
            payload['dimensionId'] = dim_id
            payload['dimensionName'] = DIMENSION_BY_ID[dim_id]['name'] if dim_id else ''
            payload['deviated'] = _parse_deviated(cell('deviated'))
            payload['costBand'] = ''
            payload, _ = _normalize_cost_for_manual(payload)
            if dim_id:
                payload['dimensionName'] = DIMENSION_BY_ID[dim_id]['name']
            rows_out.append(payload)
            if len(rows_out) > 300:
                warnings.append('交接项超过 300 条，已截断。')
                break
        if matched:
            break
    if matched == 0 and rich_fallback:
        for rich in rich_fallback:
            rows = _tiptap_rows(rich)
            if len(rows) < 2:
                continue
            mapping = _map_headers(rows[0], ITEM_ALIASES, minimum=5, required=('priority',))
            if not mapping:
                continue
            matched += 1
            for row in rows[1:]:
                def cell2(field):
                    idx = mapping.get(field)
                    return _clean_cell(row[idx]) if idx is not None and idx < len(row) else ''
                base = {key: cell2(key) for key, _ in PLANNING_ITEM_COLUMNS}
                if not any(base.values()):
                    continue
                base['priority'] = _parse_priority(base.get('priority'))
                if not base.get('requirement_category'):
                    base['requirement_category'] = '产品需求'
                if not base.get('description'):
                    base['description'] = base.get('function_param') or ''
                if not base.get('function_param'):
                    base['function_param'] = base.get('description') or ''
                if not base.get('product_name'):
                    base['product_name'] = '产品'
                if not base.get('requirement_sea'):
                    base['requirement_sea'] = _next_sea(used_seas)
                else:
                    used_seas.add(base['requirement_sea'])
                try:
                    base = validate_planning_item(base)
                except ValueError as error:
                    warnings.append(f'跳过一行需求：{error}')
                    continue
                payload = dict(base)
                dim_id = _parse_dimension(cell2('dimension'))
                payload['dimensionId'] = dim_id
                payload['dimensionName'] = DIMENSION_BY_ID[dim_id]['name'] if dim_id else ''
                payload['deviated'] = _parse_deviated(cell2('deviated'))
                payload['costBand'] = ''
                payload, _ = _normalize_cost_for_manual(payload)
                if dim_id:
                    payload['dimensionName'] = DIMENSION_BY_ID[dim_id]['name']
                rows_out.append(payload)
            if matched:
                break
    if not rows_out:
        warnings.append('未在终版中识别到《项目企划验收功能确认表》格式的需求表；请在交接包中补充或调整需求项。')
    return rows_out, {
        'tablesFound': len(tables),
        'matchedTables': matched,
        'extractedItems': len(rows_out),
        'warnings': warnings,
    }


def _item_hash(payload):
    keys = [key for key, _ in PLANNING_ITEM_COLUMNS] + ['dimensionId', 'deviated', 'costBand']
    source = {key: payload.get(key, '') for key in keys}
    return hashlib.sha256(_encode(source).encode('utf-8')).hexdigest()


def _item_id(handoff_id, index, payload, salt):
    base = f'{handoff_id}:{index}:{_item_hash(payload)}:{salt}'
    return 'HI-' + hashlib.sha256(base.encode('utf-8')).hexdigest()[:12].upper()


def _review_no(review_id, review_row):
    date_part = ''
    if review_row is not None:
        raw = review_row['submitted'] or review_row['created'] or ''
        match = re.match(r'(\d{4})-?(\d{2})-?(\d{2})', str(raw))
        if match:
            date_part = ''.join(match.groups())
    if not date_part:
        date_part = datetime.now(timezone.utc).strftime('%Y%m%d')
    return f'AP-{date_part}-{str(review_id)[:4].upper()}'


def _derive_status(counts, total, invalid):
    if invalid:
        return 'invalid', STATUS_LABELS['invalid']
    if not total:
        return 'empty', STATUS_LABELS['empty']
    if counts['pending'] + counts['rejected'] == 0 and counts['accepted'] + counts['splitting'] + counts['done'] == total:
        if counts['done'] == total:
            return 'done', STATUS_LABELS['done']
        if counts['splitting'] > 0:
            return 'splitting', STATUS_LABELS['splitting']
        return 'accepted', STATUS_LABELS['accepted']
    if counts['pending'] == total:
        return 'pending', STATUS_LABELS['pending']
    if counts['rejected'] > 0 and counts['pending'] == 0 and counts['accepted'] + counts['splitting'] + counts['done'] == 0:
        return 'returned', STATUS_LABELS['returned']
    return 'partial', STATUS_LABELS['partial']


def _invalid_state(db, project, publication=''):
    reason = ''
    if _has_table(db, 'dc_trash'):
        row = db.execute('SELECT 1 FROM dc_trash WHERE project=? LIMIT 1', (project,)).fetchone()
        if row:
            return True, '任务已移入回收站，交接包已失效。'
    if publication and _has_table(db, 'dc_output_state'):
        row = db.execute('SELECT invalid,reason FROM dc_output_state WHERE publication=?', (publication,)).fetchone()
        if row and row['invalid']:
            reason = row['reason'] or '正式成果已失效。'
            return True, f'正式成果已失效：{reason}'
    return False, ''


def _load_receipts(db, handoff_id):
    if not _has_table(db, 'planning_handoff_receipts'):
        return []
    rows = db.execute(
        'SELECT * FROM planning_handoff_receipts WHERE handoff=? ORDER BY created DESC, rowid DESC LIMIT 100',
        (handoff_id,),
    ).fetchall()
    out = []
    for row in rows:
        payload = _decode(row['payload_json'], {}) or {}
        out.append({
            'id': row['id'],
            'itemId': row['item_id'],
            'itemVersion': row['item_version'],
            'action': row['action'],
            'payload': payload,
            'actor': row['actor'],
            'created': row['created'],
        })
    return out


def _view(db, handoff, owner=None):
    if owner is not None and handoff['owner'] != owner:
        raise HandoffError('交接包不存在或不可访问。', 404)
    header = _decode(handoff['header_json'], {}) or {}
    rules = _decode(handoff['rules_json'], {}) or {}
    source = _decode(handoff['source_json'], {}) or {}
    items_rows = db.execute(
        'SELECT * FROM planning_handoff_items WHERE handoff=? ORDER BY seq, rowid', (handoff['id'],),
    ).fetchall()
    items = []
    counts = {status: 0 for status in ITEM_STATUSES}
    deviation_items = []
    for row in items_rows:
        payload = _decode(row['payload_json'], {}) or {}
        status = row['status']
        counts[status] = counts.get(status, 0) + 1
        dim_id = row['dimension_id'] or payload.get('dimensionId') or ''
        item = {key: payload.get(key, '') for key, _ in PLANNING_ITEM_COLUMNS}
        item.update({
            'id': row['item_id'],
            'seq': row['seq'],
            'priorityLabel': PRIORITIES.get(item['priority'], ''),
            'dimensionId': dim_id,
            'dimensionName': DIMENSION_BY_ID[dim_id]['name'] if dim_id in DIMENSION_BY_ID else '',
            'deviated': bool(row['deviated']),
            'costBand': payload.get('costBand', ''),
            'itemHash': row['item_hash'],
            'version': row['version'],
            'status': status,
            'statusLabel': ITEM_STATUS_LABELS.get(status, status),
            'pndRequirementId': row['pnd_requirement_id'],
            'receiver': row['receiver'],
            'receiptAt': row['receipt_at'],
            'rejectReason': row['reject_reason'],
            'splitProgress': row['split_progress'],
            'pushCount': row['push_count'],
            'created': row['created'],
            'updated': row['updated'],
        })
        items.append(item)
        deviation_items.append({'priority': item['priority'], 'deviated': bool(row['deviated'])})
    invalid, invalid_reason = _invalid_state(db, handoff['project'], handoff['publication'])
    for item in items:
        item['editable'] = (not invalid) and item['status'] in ('pending', 'rejected')
    total = len(items)
    status, status_label = _derive_status(counts, total, invalid)
    review_row = None
    if _has_table(db, 'wf_reviews'):
        review_row = db.execute(
            'SELECT id, minutes, submitted, created FROM wf_reviews WHERE id=?', (handoff['review'],),
        ).fetchone()
    minutes = _decode(review_row['minutes'], {}) if review_row is not None else {}
    review_date = (minutes or {}).get('date', '') if isinstance(minutes, dict) else ''
    receipts = _load_receipts(db, handoff['id'])
    deviation = compute_deviation(deviation_items)
    package = {
        'id': handoff['id'],
        'project': handoff['project'],
        'reviewId': handoff['review'],
        'reviewNo': _review_no(handoff['review'], review_row),
        'reviewDate': review_date,
        'publicationId': handoff['publication'],
        'artifact': handoff['artifact'],
        'version': f"V{handoff['major']}.{handoff['minor']}",
        'major': handoff['major'],
        'minor': handoff['minor'],
        'formNo': handoff['form_no'],
        'finalHash': handoff['final_hash'],
        'finalHashShort': f"{handoff['final_hash'][:10]}…{handoff['final_hash'][-6:]}",
        'approvedAt': handoff['approved_at'],
        'approvedBy': handoff['approved_by'] or '终审',
        'disposition': 'establish',
        'dispositionLabel': '正式立项',
        'productType': handoff['product_type'],
        'header': {key: header.get(key, '') for key, _ in PLANNING_FORM_FIELDS},
        'rules': {
            'formNo': rules.get('formNo', handoff['form_no']),
            'priorities': rules.get('priorities', PRIORITIES),
            'acceptance': rules.get('acceptance', ACCEPTANCE_RULES),
        },
        'source': source,
        'deviation': deviation,
        'counts': {**counts, 'total': total},
        'dispatchCount': handoff['dispatch_count'],
        'status': status,
        'statusLabel': status_label,
        'invalid': invalid,
        'invalidReason': invalid_reason,
        'created': handoff['created'],
        'updated': handoff['updated'],
    }
    return {'available': True, 'package': package, 'items': items, 'receipts': receipts}


def enqueue_handoff(db, subject, review_id, mid, artifact='', actor_name='', acceptance_date='', approved_at=''):
    """Create the immutable handoff package for a final review with disposition=establish."""
    if not subject.get('unified') or subject.get('kind') != 'planning':
        return None
    if subject.get('engine') != 'planning_center':
        return None
    project = subject['project']
    material = db.execute(
        'SELECT id, project, content FROM wf_materials WHERE id=? AND project=?', (mid, project),
    ).fetchone()
    if not material:
        return None
    raw_bytes = material['content'] if isinstance(material['content'], bytes) else str(material['content']).encode('utf-8')
    final_hash = hashlib.sha256(raw_bytes).hexdigest()
    _ensure(db)
    existing = db.execute(
        'SELECT id FROM planning_handoffs WHERE project=? AND final_hash=?', (project, final_hash),
    ).fetchone()
    if existing:
        return {'id': existing['id'], 'finalHash': final_hash, 'existing': True}
    snapshot = _decode(raw_bytes.decode('utf-8', errors='replace'), {}) or {}
    if not isinstance(snapshot, dict):
        snapshot = {}
    pub = db.execute(
        'SELECT * FROM wf_publications WHERE review=? ORDER BY created DESC, rowid DESC LIMIT 1', (review_id,),
    ).fetchone()
    if not pub:
        pub = db.execute(
            'SELECT * FROM wf_publications WHERE project=? AND material=? ORDER BY created DESC, rowid DESC LIMIT 1',
            (project, mid),
        ).fetchone()
    publication = pub['id'] if pub else ''
    major = int(subject.get('major') or (pub['major'] if pub else 0) or 0)
    minor = int(subject.get('minor') or (pub['minor'] if pub else 0) or 0)
    flow = db.execute('SELECT * FROM wf_flows WHERE id=?', (subject.get('flow'),)).fetchone() if _has_table(db, 'wf_flows') else None
    product_type = (flow['type'] if flow is not None else '') or ''
    header_snapshot = _header_from_snapshot(snapshot)
    header = {key: '' for key, _ in PLANNING_FORM_FIELDS}
    header['project_name'] = str(header_snapshot.get('project_name') or snapshot.get('name') or (flow['name'] if flow is not None else '') or '')
    header['department'] = str(header_snapshot.get('department') or '')
    header['version'] = str(header_snapshot.get('version') or f'V{major}.{minor}')
    header['acceptance_date'] = str(header_snapshot.get('acceptance_date') or acceptance_date or '')
    header['planner'] = str(header_snapshot.get('planner') or actor_name or '')
    header['project_manager'] = str(header_snapshot.get('project_manager') or '')
    for key in header:
        header[key] = header[key][:240]
    items, extraction = _extract_items(snapshot)
    now = _stamp()
    handoff_id = hashlib.sha256(f'{project}:{final_hash}'.encode('utf-8')).hexdigest()[:32]
    source = {
        'outputMode': 'external' if str(artifact).startswith('export:') else 'document',
        'extraction': extraction,
        'finalMaterial': mid,
    }
    rules = {'formNo': ACCEPTANCE_RULES['form_no'], 'priorities': PRIORITIES, 'acceptance': ACCEPTANCE_RULES}
    db.execute(
        '''INSERT INTO planning_handoffs(
            id, project, owner, review, publication, artifact, final_material, final_hash,
            major, minor, form_no, header_json, rules_json, source_json, approved_at,
            approved_by, product_type, dispatch_count, created, updated
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
        (
            handoff_id, project, subject['owner'], review_id, publication, artifact or '', mid, final_hash,
            major, minor, ACCEPTANCE_RULES['form_no'], _encode(header), _encode(rules), _encode(source),
            approved_at or now, actor_name or '', product_type, 0, now, now,
        ),
    )
    salt = secrets.token_hex(4)
    for index, payload in enumerate(items, start=1):
        item_id = _item_id(handoff_id, index, payload, salt)
        db.execute(
            '''INSERT INTO planning_handoff_items(
                handoff, item_id, seq, payload_json, item_hash, version, status, deviated,
                dimension_id, pnd_requirement_id, receiver, receipt_at, reject_reason,
                split_progress, push_count, created, updated
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
            (
                handoff_id, item_id, index, _encode(payload), _item_hash(payload), 1, 'pending',
                1 if payload.get('deviated') else 0, payload.get('dimensionId') or '',
                '', '', '', '', '', 0, now, now,
            ),
        )
    return {
        'id': handoff_id,
        'finalHash': final_hash,
        'existing': False,
        'items': len(items),
        'extraction': extraction,
    }


def get_handoff(data_dir, owner, pid, db=None):
    """Return the workbench handoff view for one planning project."""
    if db is None:
        from reviews import Reviews
        with Reviews(data_dir).db() as conn:
            return get_handoff(data_dir, owner, pid, db=conn)
    if not _has_table(db, 'planning_handoffs'):
        return {
            'available': False,
            'reason': '仅终审通过并正式立项后生成需求交接包；处置为「任务结束」时不生成。',
        }
    row = db.execute(
        'SELECT * FROM planning_handoffs WHERE project=? ORDER BY created DESC, rowid DESC LIMIT 1', (pid,),
    ).fetchone()
    if not row:
        return {
            'available': False,
            'reason': '仅终审通过并正式立项后生成需求交接包；处置为「任务结束」时不生成。',
        }
    if row['owner'] != owner:
        raise HandoffError('交接包不存在或不可访问。', 404)
    return _view(db, row, owner)


def _normalize_input_item(raw, existing_seas):
    if not isinstance(raw, dict):
        raise HandoffError('交接项格式无效。')
    base = {}
    for key, _ in PLANNING_ITEM_COLUMNS:
        value = raw.get(key, '')
        if value is None:
            value = ''
        if not isinstance(value, str):
            raise HandoffError('交接项字段格式无效。')
        base[key] = value.strip()
    item = validate_planning_item(base)
    if not item.get('requirement_sea'):
        item['requirement_sea'] = _next_sea(existing_seas)
    else:
        existing_seas.add(item['requirement_sea'])
    dim_raw = raw.get('dimensionId') or raw.get('dimension') or ''
    dim_id = ''
    if isinstance(dim_raw, str) and dim_raw.strip():
        dim_id = _parse_dimension(dim_raw)
        if not dim_id:
            raise HandoffError('关联的 12 维竞争力维度无效。')
    deviated_raw = raw.get('deviated', False)
    if not isinstance(deviated_raw, bool):
        raise HandoffError('偏离标记必须为布尔值。')
    cost_band_raw = raw.get('costBand', '')
    if cost_band_raw is None:
        cost_band_raw = ''
    if not isinstance(cost_band_raw, str):
        raise HandoffError('市售价等级格式无效。')
    payload = dict(item)
    payload['dimensionId'] = dim_id
    payload['dimensionName'] = DIMENSION_BY_ID[dim_id]['name'] if dim_id else ''
    payload['deviated'] = deviated_raw
    parsed_band = _parse_cost_band(cost_band_raw)
    if cost_band_raw.strip() and not parsed_band:
        raise HandoffError('市售价等级只能是显著优势/优势/持平/劣势。')
    payload['costBand'] = parsed_band
    payload, _ = _normalize_cost_for_manual(payload)
    payload = validate_planning_item(payload)
    if dim_id:
        payload['dimensionId'] = dim_id
        payload['dimensionName'] = DIMENSION_BY_ID[dim_id]['name']
    payload['deviated'] = deviated_raw
    payload['costBand'] = parsed_band
    return payload


def _normalize_header(raw, existing):
    result = dict(existing or {})
    if not isinstance(raw, dict):
        return result
    labels = dict(PLANNING_FORM_FIELDS)
    for key, _ in PLANNING_FORM_FIELDS:
        if key not in raw:
            continue
        value = raw.get(key)
        if value is None:
            value = ''
        if not isinstance(value, str):
            raise HandoffError(f'{labels[key]}格式无效。')
        value = value.strip()
        if len(value) > 240:
            raise HandoffError(f'{labels[key]}过长。')
        result[key] = value
    if not result.get('project_name'):
        raise HandoffError('请填写项目名称。')
    return {key: result.get(key, '') for key, _ in PLANNING_FORM_FIELDS}


def save_handoff(data_dir, owner, pid, body):
    """Save editable header and pending/rejected items; accepted items are immutable."""
    if not isinstance(body, dict):
        raise HandoffError('请求内容无效。')
    from reviews import Reviews
    with Reviews(data_dir).db() as db:
        if not _has_table(db, 'planning_handoffs'):
            raise HandoffError('尚未生成需求交接包，无法保存。', 404)
        row = db.execute(
            'SELECT * FROM planning_handoffs WHERE project=? ORDER BY created DESC, rowid DESC LIMIT 1', (pid,),
        ).fetchone()
        if not row:
            raise HandoffError('尚未生成需求交接包，无法保存。', 404)
        if row['owner'] != owner:
            raise HandoffError('交接包不存在或不可访问。', 404)
        invalid, reason = _invalid_state(db, pid, row['publication'])
        if invalid:
            raise HandoffError(f'交接包已失效，不能保存：{reason}')
        header = _normalize_header(body.get('header'), _decode(row['header_json'], {}) or {})
        existing_rows = db.execute(
            'SELECT * FROM planning_handoff_items WHERE handoff=? ORDER BY seq, rowid', (row['id'],),
        ).fetchall()
        existing = {r['item_id']: r for r in existing_rows}
        existing_seas = set()
        for r in existing_rows:
            payload = _decode(r['payload_json'], {}) or {}
            if payload.get('requirement_sea'):
                existing_seas.add(payload['requirement_sea'])
        incoming_raw = body.get('items')
        if not isinstance(incoming_raw, list):
            raise HandoffError('交接项必须为列表。')
        if len(incoming_raw) > 300:
            raise HandoffError('交接项不能超过 300 条。', 422)
        now = _stamp()
        seen_ids = set()
        max_seq = max([r['seq'] for r in existing_rows], default=0)
        touched_locked = set()
        normalized = []
        for raw in incoming_raw:
            raw_id = raw.get('id') if isinstance(raw, dict) else None
            if raw_id is not None and not isinstance(raw_id, str):
                raise HandoffError('交接项编号格式无效。')
            raw_id = (raw_id or '').strip()
            if raw_id and raw_id in seen_ids:
                raise HandoffError('交接项编号重复。')
            if raw_id and raw_id not in existing:
                raise HandoffError('交接项不存在或不属于当前交接包。', 404)
            if raw_id and raw_id in existing and existing[raw_id]['status'] in LOCKED_STATUSES:
                old_payload = _decode(existing[raw_id]['payload_json'], {}) or {}
                raw = dict(raw)
                for opt_key in ('dimensionId', 'deviated', 'costBand'):
                    if opt_key not in raw:
                        raw[opt_key] = old_payload.get(opt_key, False if opt_key == 'deviated' else '')
            payload = _normalize_input_item(raw, existing_seas)
            item_hash = _item_hash(payload)
            if raw_id:
                seen_ids.add(raw_id)
                old = existing[raw_id]
                if old['status'] in LOCKED_STATUSES:
                    touched_locked.add(raw_id)
                    old_payload = _decode(old['payload_json'], {}) or {}
                    comparable = [key for key, _ in PLANNING_ITEM_COLUMNS] + ['dimensionId', 'deviated', 'costBand']
                    locked_now = {key: payload.get(key, '') for key in comparable}
                    locked_old = {key: old_payload.get(key, '') for key in comparable}
                    if locked_now != locked_old:
                        raise HandoffError('已承接的交接项不可覆盖；如需调整请走新版本或变更单。', 409)
                    continue
                if item_hash == old['item_hash']:
                    # Keep status/receipt untouched when content is unchanged.
                    normalized.append((raw_id, old, payload, item_hash, False))
                else:
                    normalized.append((raw_id, old, payload, item_hash, True))
            else:
                normalized.append(('', None, payload, item_hash, True))
        for raw_id, old in existing.items():
            if old['status'] in LOCKED_STATUSES and raw_id not in touched_locked:
                raise HandoffError('已承接的交接项不可删除；如需调整请走新版本或变更单。', 409)
        # Any existing editable item omitted from the payload is removed.
        for raw_id, old in existing.items():
            if old['status'] in LOCKED_STATUSES:
                continue
            if raw_id not in seen_ids:
                db.execute('DELETE FROM planning_handoff_items WHERE handoff=? AND item_id=?', (row['id'], raw_id))
        for raw_id, old, payload, item_hash, changed in normalized:
            if raw_id and old is not None:
                if not changed:
                    continue
                version = int(old['version']) + 1
                db.execute(
                    '''UPDATE planning_handoff_items SET payload_json=?, item_hash=?, version=?,
                       status='pending', deviated=?, dimension_id=?, pnd_requirement_id='',
                       receiver='', receipt_at='', reject_reason='', split_progress='',
                       push_count=0, updated=? WHERE handoff=? AND item_id=?''',
                    (
                        _encode(payload), item_hash, version, 1 if payload.get('deviated') else 0,
                        payload.get('dimensionId') or '', now, row['id'], raw_id,
                    ),
                )
            else:
                max_seq += 1
                item_id = _item_id(row['id'], max_seq, payload, secrets.token_hex(4))
                while item_id in existing:
                    item_id = _item_id(row['id'], max_seq, payload, secrets.token_hex(4))
                db.execute(
                    '''INSERT INTO planning_handoff_items(
                        handoff, item_id, seq, payload_json, item_hash, version, status, deviated,
                        dimension_id, pnd_requirement_id, receiver, receipt_at, reject_reason,
                        split_progress, push_count, created, updated
                    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                    (
                        row['id'], item_id, max_seq, _encode(payload), item_hash, 1, 'pending',
                        1 if payload.get('deviated') else 0, payload.get('dimensionId') or '',
                        '', '', '', '', '', 0, now, now,
                    ),
                )
        db.execute(
            'UPDATE planning_handoffs SET header_json=?, updated=? WHERE id=?',
            (_encode(header), now, row['id']),
        )
        refreshed = db.execute('SELECT * FROM planning_handoffs WHERE id=?', (row['id'],)).fetchone()
        view = _view(db, refreshed, owner)
        return view


def repush_handoff(data_dir, owner, pid):
    """Re-push only pending items; accepted/splitting/done items are untouched."""
    from reviews import Reviews
    with Reviews(data_dir).db() as db:
        if not _has_table(db, 'planning_handoffs'):
            raise HandoffError('尚未生成需求交接包。', 404)
        row = db.execute(
            'SELECT * FROM planning_handoffs WHERE project=? ORDER BY created DESC, rowid DESC LIMIT 1', (pid,),
        ).fetchone()
        if not row:
            raise HandoffError('尚未生成需求交接包。', 404)
        if row['owner'] != owner:
            raise HandoffError('交接包不存在或不可访问。', 404)
        invalid, reason = _invalid_state(db, pid, row['publication'])
        if invalid:
            raise HandoffError(f'交接包已失效，不能重新推送：{reason}', 409)
        pending = db.execute(
            "SELECT count(*) FROM planning_handoff_items WHERE handoff=? AND status='pending'", (row['id'],),
        ).fetchone()[0]
        if not pending:
            raise HandoffError('当前没有待承接的交接项。', 409)
        now = _stamp()
        db.execute(
            "UPDATE planning_handoff_items SET push_count=push_count+1, updated=? WHERE handoff=? AND status='pending'",
            (now, row['id']),
        )
        db.execute(
            'UPDATE planning_handoffs SET dispatch_count=dispatch_count+1, updated=? WHERE id=?', (now, row['id']),
        )
        refreshed = db.execute('SELECT * FROM planning_handoffs WHERE id=?', (row['id'],)).fetchone()
        return _view(db, refreshed, owner)


def list_pnd_packages(data_dir, status='pending', limit=100):
    """List handoff packages for PND pull; only pending/rejected items are exposed."""
    from reviews import Reviews
    with Reviews(data_dir).db() as db:
        if not _has_table(db, 'planning_handoffs'):
            return {'packages': [], 'total': 0}
        rows = db.execute(
            'SELECT * FROM planning_handoffs ORDER BY updated DESC, rowid DESC LIMIT ?',
            (max(1, min(int(limit or 100), 200)),),
        ).fetchall()
        packages = []
        for row in rows:
            invalid, _ = _invalid_state(db, row['project'], row['publication'])
            if invalid:
                continue
            view = _view(db, row)
            if status == 'all':
                items = [item for item in view['items'] if item['status'] in ('pending', 'rejected')]
            else:
                items = [item for item in view['items'] if item['status'] == status]
            if not items:
                continue
            packages.append({
                'packageId': view['package']['id'],
                'project': view['package']['project'],
                'reviewId': view['package']['reviewId'],
                'reviewNo': view['package']['reviewNo'],
                'version': view['package']['version'],
                'formNo': view['package']['formNo'],
                'finalHash': view['package']['finalHash'],
                'finalHashShort': view['package']['finalHashShort'],
                'header': view['package']['header'],
                'rules': view['package']['rules'],
                'dispatchCount': view['package']['dispatchCount'],
                'updated': view['package']['updated'],
                'items': items,
            })
        return {'packages': packages, 'total': len(packages)}


def _active_handoff(db, package_id):
    if not _has_table(db, 'planning_handoffs'):
        raise HandoffError('交接包不存在或不可访问。', 404)
    row = db.execute('SELECT * FROM planning_handoffs WHERE id=?', (package_id,)).fetchone()
    if not row:
        raise HandoffError('交接包不存在或不可访问。', 404)
    return row


def _write_receipt(db, handoff_id, item_id, version, action, payload, actor, now):
    db.execute(
        'INSERT INTO planning_handoff_receipts(id, handoff, item_id, item_version, action, payload_json, actor, created) VALUES(?,?,?,?,?,?,?,?)',
        ('HR-' + secrets.token_hex(8), handoff_id, item_id, version, action, _encode(payload), actor or '', now),
    )


def apply_receipt(data_dir, package_id, body, actor=''):
    """Apply one PND receipt (accept/reject/progress) with idempotency."""
    if not isinstance(body, dict):
        raise HandoffError('请求内容无效。')
    item_id = body.get('itemId')
    action = body.get('action')
    if not isinstance(item_id, str) or not item_id.strip():
        raise HandoffError('请提供交接项编号 itemId。')
    if action not in ('accept', 'reject', 'progress'):
        raise HandoffError('回执动作只能是 accept / reject / progress。')
    item_id = item_id.strip()
    from reviews import Reviews
    with Reviews(data_dir).db() as db:
        handoff = _active_handoff(db, package_id)
        invalid, invalid_reason = _invalid_state(db, handoff['project'], handoff['publication'])
        if invalid:
            raise HandoffError(f'交接包已失效，不能回执：{invalid_reason}', 409)
        item = db.execute(
            'SELECT * FROM planning_handoff_items WHERE handoff=? AND item_id=?', (handoff['id'], item_id),
        ).fetchone()
        if not item:
            raise HandoffError('交接项不存在或不属于当前交接包。', 404)
        now = _stamp()
        receiver = body.get('receiver')
        receiver = receiver.strip() if isinstance(receiver, str) else ''
        pnd_id = body.get('pndRequirementId')
        pnd_id = pnd_id.strip() if isinstance(pnd_id, str) else ''
        reason = body.get('reason')
        reason = reason.strip() if isinstance(reason, str) else ''
        status_raw = body.get('status')
        status_raw = status_raw.strip() if isinstance(status_raw, str) else ''
        split_progress = body.get('splitProgress')
        if split_progress is None:
            split_progress = ''
        if not isinstance(split_progress, str):
            raise HandoffError('拆解进度格式无效。')
        split_progress = split_progress.strip()[:240]
        if action == 'accept':
            if not pnd_id or not receiver:
                raise HandoffError('接收回执必须填写 PND 需求编号和接收人。')
            if len(pnd_id) > 120 or len(receiver) > 120:
                raise HandoffError('接收回执字段过长。')
            if item['status'] in LOCKED_STATUSES:
                if item['pnd_requirement_id'] == pnd_id and item['receiver'] == receiver:
                    return _view(db, handoff)
                raise HandoffError('该交接项已被接收，不能重复接收或覆盖。', 409)
            if item['status'] not in ('pending', 'rejected'):
                raise HandoffError('当前状态的交接项不能接收。', 409)
            db.execute(
                '''UPDATE planning_handoff_items SET status='accepted', pnd_requirement_id=?, receiver=?,
                   receipt_at=?, reject_reason='', updated=? WHERE handoff=? AND item_id=?''',
                (pnd_id, receiver, now, now, handoff['id'], item_id),
            )
            payload = {'pndRequirementId': pnd_id, 'receiver': receiver, 'itemVersion': item['version']}
            _write_receipt(db, handoff['id'], item_id, item['version'], 'accept', payload, actor, now)
            db.execute('UPDATE planning_handoffs SET updated=? WHERE id=?', (now, handoff['id']))
            return _view(db, handoff)
        if action == 'reject':
            if not reason:
                raise HandoffError('退回交接项必须填写原因。')
            if len(reason) > 500:
                raise HandoffError('退回原因过长。')
            if item['status'] in LOCKED_STATUSES:
                raise HandoffError('已承接的交接项不可退回；如需调整请走新版本或变更单。', 409)
            if item['status'] == 'rejected':
                if item['reject_reason'] == reason:
                    return _view(db, handoff)
                raise HandoffError('该交接项已被退回，退回原因不可覆盖。', 409)
            if item['status'] != 'pending':
                raise HandoffError('当前状态的交接项不能退回。', 409)
            db.execute(
                '''UPDATE planning_handoff_items SET status='rejected', reject_reason=?, receipt_at=?,
                   receiver=?, pnd_requirement_id='', updated=? WHERE handoff=? AND item_id=?''',
                (reason, now, receiver, now, handoff['id'], item_id),
            )
            payload = {'reason': reason, 'receiver': receiver, 'itemVersion': item['version']}
            _write_receipt(db, handoff['id'], item_id, item['version'], 'reject', payload, actor, now)
            db.execute('UPDATE planning_handoffs SET updated=? WHERE id=?', (now, handoff['id']))
            return _view(db, handoff)
        # progress
        target = status_raw or 'splitting'
        if target not in ('splitting', 'done'):
            raise HandoffError('拆解进度状态只能是 splitting 或 done。')
        if item['status'] not in ('accepted', 'splitting', 'done'):
            raise HandoffError('仅已接收的交接项可以更新拆解进度。', 409)
        if item['status'] == 'done' and target != 'done':
            raise HandoffError('已完成的交接项不能回退拆解状态。', 409)
        if (
            item['status'] == target
            and item['split_progress'] == split_progress
            and item['pnd_requirement_id'] == (pnd_id or item['pnd_requirement_id'] or '')
            and item['receiver'] == (receiver or item['receiver'] or '')
        ):
            return _view(db, handoff)
        new_pnd = pnd_id or item['pnd_requirement_id'] or ''
        new_receiver = receiver or item['receiver'] or ''
        db.execute(
            '''UPDATE planning_handoff_items SET status=?, split_progress=?, pnd_requirement_id=?,
               receiver=?, receipt_at=?, updated=? WHERE handoff=? AND item_id=?''',
            (target, split_progress, new_pnd, new_receiver, now, now, handoff['id'], item_id),
        )
        payload = {
            'status': target,
            'splitProgress': split_progress,
            'pndRequirementId': new_pnd,
            'receiver': new_receiver,
            'itemVersion': item['version'],
        }
        _write_receipt(db, handoff['id'], item_id, item['version'], 'progress', payload, actor, now)
        db.execute('UPDATE planning_handoffs SET updated=? WHERE id=?', (now, handoff['id']))
        return _view(db, handoff)


def summary_for_project(conn, pid):
    """Compact handoff summary attached to project list/detail responses."""
    if not conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='planning_handoffs'"
    ).fetchone():
        return None
    row = conn.execute(
        'SELECT * FROM planning_handoffs WHERE project=? ORDER BY created DESC, rowid DESC LIMIT 1', (pid,),
    ).fetchone()
    if not row:
        return None
    counts = {status: 0 for status in ITEM_STATUSES}
    for item in conn.execute(
        'SELECT status, count(*) AS n FROM planning_handoff_items WHERE handoff=? GROUP BY status', (row['id'],),
    ).fetchall():
        if item['status'] in counts:
            counts[item['status']] = item['n']
    total = sum(counts.values())
    invalid, _ = _invalid_state(conn, pid, row['publication'])
    status, label = _derive_status(counts, total, invalid)
    return {
        'packageId': row['id'],
        'status': status,
        'statusLabel': label,
        'itemCount': total,
        'pendingCount': counts['pending'],
        'acceptedCount': counts['accepted'],
        'splittingCount': counts['splitting'],
        'doneCount': counts['done'],
        'rejectedCount': counts['rejected'],
        'dispatchCount': row['dispatch_count'],
        'finalHashShort': f"{row['final_hash'][:10]}…{row['final_hash'][-6:]}",
        'invalid': invalid,
        'updated': row['updated'],
    }
