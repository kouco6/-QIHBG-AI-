"""Management center: admin-only tasks and reports with optional DingTalk sync.

Records live in a shared SQLite database under the platform data directory.
DingTalk AI table credentials and sheet mapping are stored in
``management-source.json`` (mode 0600) next to it and are never returned to the
browser. XLSX/CSV import uses only the Python standard library.
"""
import csv
import difflib
import io
import json
import posixpath
import re
import secrets
import sqlite3
import threading
import zipfile
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from html import escape as escape_html
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree as ET

from dingtalk_aitable import Client, DingTalkError

PREFIX = '/platform/v2/management'
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
REL = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
STATUS = ('未开始', '进行中', '已完成', '已延期')
PRIORITY = ('高', '中', '低')


def fields(*items):
    return [{'key': key, 'label': label, 'kind': kind, **(extra or {})}
            for key, label, kind, extra in items]


def weekly_dataset(label, body_label):
    return {
        'label': label,
        'signature': ('reporter', 'week'),
        'fields': fields(
            ('reporter', '汇报人', 'user', {'required': True, 'max': 64}),
            ('week', '周次', 'text', {'required': True, 'max': 32}),
            ('period', '周期', 'text', {'max': 64}),
            ('title', '汇报标题', 'text', {'max': 200}),
            ('content', body_label, 'richtext', {'max': 200000}),
            ('submitted', '提交日期', 'date', {}),
        ),
    }


DATASETS = {
    'annual': {
        'label': '年度任务',
        'signature': ('year', 'goal', 'title'),
        'fields': fields(
            ('year', '年度', 'text', {'required': True, 'max': 16}),
            ('goal', '年度目标名称', 'text', {'max': 300}),
            ('title', '任务名称(拆解)', 'text', {'required': True, 'max': 300}),
            ('owner', '负责人', 'user', {'max': 300, 'multiple': True}),
            ('metric', '数据指标', 'number', {'integer': True, 'min': 0}),
            ('completed', '已完成数量', 'number', {'integer': True, 'min': 0}),
            ('ratio', '完成度', 'percent', {'computed': True}),
            ('previousAt', '上次填写时间', 'text', {'computed': True}),
            ('changes', '变化分析', 'text', {'computed': True}),
        ),
    },
    'tasks': {
        'label': '管理任务',
        'signature': ('title', 'owner', 'due'),
        'fields': fields(
            ('title', '任务名称', 'text', {'required': True, 'max': 300}),
            ('owner', '负责人', 'text', {'max': 64}),
            ('collaborators', '协作人', 'text', {'max': 200}),
            ('due', '截止日期', 'date', {}),
            ('status', '状态', 'select', {'options': STATUS}),
            ('priority', '优先级', 'select', {'options': PRIORITY}),
            ('note', '备注', 'textarea', {'max': 4000}),
        ),
    },
    'weekly': weekly_dataset('周报管理', '周报正文'),
    'monthly': {
        'label': '月报管理',
        'signature': ('reporter', 'month'),
        'fields': fields(
            ('reporter', '汇报人', 'user', {'required': True, 'max': 64}),
            ('month', '月份', 'text', {'required': True, 'max': 16}),
            ('title', '简报标题', 'text', {'max': 200}),
            ('content', '月报正文', 'richtext', {'max': 200000}),
            ('submitted', '提交日期', 'date', {}),
        ),
    },
    'others': weekly_dataset('其他管理', '其他工作正文'),
}
MAX_IMPORT = 5000
DOCUMENT_SUFFIXES = ('.xlsx', '.csv')
REPORT_DATASETS = ('weekly', 'monthly', 'others')
REPORT_PERIOD_KEY = {'weekly': 'week', 'monthly': 'month', 'others': 'week'}
REPORT_OVERLAP_THRESHOLD = 0.5
DEFAULT_REPORT_TEMPLATES = {
    'weekly': """
<h2>产品调研企划</h2>
<h3>产品调研</h3>
<p><strong>已完成：</strong></p>
<p><strong>重点调研总结分析：</strong></p>
<p><strong>进行中：</strong></p>
<p><strong>重点调研跟进分析：</strong></p>
<h3>产品企划及其他</h3>
<p><strong>已完成：</strong></p>
<p><strong>重点企划总结分析：</strong></p>
<p><strong>进行中：</strong></p>
<p><strong>重点企划跟进分析：</strong></p>
<p><strong>已立项企划：</strong></p>
<h2>本周总结</h2>
<h2>这周阮总评审纪要</h2>
<h2>产品体验</h2>
<h2>产品设计</h2>
<ul>
<li><p>产品设计：</p></li>
<li><p>开发跟进：</p></li>
<li><p>测试跟进：</p></li>
<li><p>发布跟进：</p></li>
</ul>
<h3>重点项目设计总结分析</h3>
<h3>产品特做跟进分析</h3>
<h2>UI视觉设计</h2>
<h3>设计总结</h3>
<h3>项目UI设计创新点与优化</h3>
<h2>行业资讯关注（AI科技）</h2>
<h2>专家/客户/用户/集成商共创</h2>
<p><strong>主题：</strong></p>
<p><strong>总结分析：</strong></p>
<h2>其他相关事务</h2>
""".strip(),
    'monthly': """
<h2>调研企划</h2>
<h3>产品调研</h3>
<p><strong>已完成：</strong></p>
<p><strong>核心总结：</strong></p>
<h3>产品企划</h3>
<p><strong>已完成：</strong></p>
<p><strong>核心总结：</strong></p>
<p><strong>已立项企划：</strong></p>
<h2>产品设计</h2>
<ul>
<li><p>产品设计：</p></li>
<li><p>开发跟进：</p></li>
<li><p>测试跟进：</p></li>
<li><p>发布跟进：</p></li>
</ul>
<p><strong>核心总结：</strong></p>
<h3>产品特做跟进分析</h3>
<h2>UI视觉设计</h2>
<h3>设计总结</h3>
<h3>项目UI设计创新点与优化</h3>
<h2>产品体验</h2>
<ul>
<li><p>发布体验：</p></li>
<li><p>原型体验：</p></li>
<li><p>可用性测试：</p></li>
<li><p>其他（自主）体验：</p></li>
<li><p>优化建议数：</p></li>
<li><p>采纳率：</p></li>
</ul>
<p><strong>核心总结：</strong></p>
<h2>专家/客户/用户/集成商共创</h2>
<p><strong>主题：</strong></p>
<p><strong>总结分析：</strong></p>
<h2>创新/智能体</h2>
<h2>出差/管理/其他</h2>
""".strip(),
}
DEFAULT_REPORT_TEMPLATES['others'] = DEFAULT_REPORT_TEMPLATES['weekly']
REPORT_BLOCK = re.compile(r'<(h[1-4]|p|ul|ol|blockquote|pre)\b[^>]*>.*?</\1>|<hr\b[^>]*?/?>',
                          re.S | re.I)
W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'


class ManagementError(ValueError):
    def __init__(self, message, status=422):
        super().__init__(message)
        self.status = status


def spec_for(dataset):
    if dataset not in DATASETS:
        raise ManagementError('未知的数据集。', 404)
    return DATASETS[dataset]


def field_map(dataset):
    return {f['key']: f for f in DATASETS[dataset]['fields']}


def editable_fields(dataset):
    return [f for f in DATASETS[dataset]['fields'] if not f.get('computed')]


def completion(metric, completed):
    try:
        metric, completed = int(metric), int(completed)
    except (TypeError, ValueError):
        return ''
    if metric <= 0:
        return ''
    value = round(completed / metric * 100, 1)
    return int(value) if float(value).is_integer() else value


CHANGE_KEYS = ('year', 'goal', 'title', 'owner', 'metric', 'completed')


def _short(value, limit=40):
    text = '' if value is None else str(value).strip()
    if not text:
        return '—'
    return text if len(text) <= limit else text[:limit] + '…'


def change_analysis(previous, current):
    if not previous:
        return '首次填写'
    try:
        prior = json.loads(previous) if isinstance(previous, str) else previous
    except ValueError:
        return '首次填写'
    labels = {f['key']: f['label'] for f in DATASETS['annual']['fields']}
    parts = []
    for key in CHANGE_KEYS:
        old, new = prior.get(key, ''), current.get(key, '')
        if str(old) == str(new):
            continue
        parts.append(f'{labels[key]} {_short(old)}→{_short(new)}')
    old_ratio = completion(prior.get('metric'), prior.get('completed'))
    new_ratio = completion(current.get('metric'), current.get('completed'))
    if old_ratio != '' and new_ratio != '' and old_ratio != new_ratio:
        parts.append(f'完成度 {old_ratio}%→{new_ratio}%')
    return '；'.join(parts) if parts else '本次未修改'


def with_computed(dataset, item, previous='', previous_at='', previous_item=None):
    if dataset == 'annual':
        item = item | {
            'ratio': completion(item.get('metric'), item.get('completed')),
            'previousAt': previous_at,
            'changes': change_analysis(previous, item),
        }
    if dataset in REPORT_DATASETS:
        period = report_period(dataset, item)
        reminder_sections = report_reminder_sections(dataset, item, previous_item)
        reminder = report_reminder_text(dataset, reminder_sections)
        matched = None
        if reminder_sections and isinstance(previous_item, dict):
            matched = {
                'id': str(previous_item.get('id') or ''),
                'title': str(previous_item.get('title') or ''),
                'period': report_period(dataset, previous_item),
            }
        item = item | {
            'previousPeriod': previous_period(dataset, period),
            'reminder': reminder,
            'reminderRecord': matched,
            'unchanged': bool(reminder_sections),
            'reminderSections': reminder_sections,
        }
    return item


def header_map(dataset):
    lookup = {}
    for f in DATASETS[dataset]['fields']:
        lookup[f['label'].strip().casefold()] = f['key']
        lookup[f['key'].strip().casefold()] = f['key']
    return lookup


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def signature(dataset, item):
    keys = DATASETS[dataset]['signature']
    return json.dumps([str(item.get(key, '')).strip().casefold() for key in keys], ensure_ascii=False)


def clean(value, limit=2000):
    value = '' if value is None else str(value)
    value = value.strip()
    if len(value) > limit:
        raise ManagementError('字段内容超过 ' + str(limit) + ' 个字符。')
    return value


REPORT_TAGS = {'h1', 'h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 's',
               'strike', 'del', 'br', 'hr', 'blockquote', 'a', 'code', 'pre'}
REPORT_DROP = {'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template',
               'noscript', 'form', 'input', 'button', 'textarea', 'select', 'img', 'video',
               'audio', 'source', 'link', 'meta'}
REPORT_VOID = {'embed', 'input', 'img', 'source', 'link', 'meta'}
REPORT_ALIGN = {'left', 'center', 'right', 'justify'}


class _ReportHTML(HTMLParser):
    """Whitelist sanitizer for report documents edited in the browser."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.stack = []
        self.drop = 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if self.drop:
            if tag in REPORT_DROP and tag not in REPORT_VOID:
                self.drop += 1
            return
        if tag in REPORT_DROP:
            if tag not in REPORT_VOID:
                self.drop = 1
            return
        if tag not in REPORT_TAGS:
            return
        self.parts.append('<' + tag + self._attributes(tag, attrs) + '>')
        if tag not in ('br', 'hr'):
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        tag = tag.lower()
        if tag in REPORT_DROP:
            return
        self.handle_starttag(tag, attrs)
        if tag in REPORT_TAGS and tag not in ('br', 'hr'):
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        tag = tag.lower()
        if self.drop:
            if tag in REPORT_DROP and tag not in REPORT_VOID:
                self.drop -= 1
            return
        if tag not in REPORT_TAGS or tag in ('br', 'hr'):
            return
        while self.stack:
            current = self.stack.pop()
            self.parts.append('</' + current + '>')
            if current == tag:
                break

    def handle_data(self, data):
        if not self.drop:
            self.parts.append(escape_html(data))

    @staticmethod
    def _attributes(tag, attrs):
        href = ''
        align = ''
        for name, value in attrs:
            name, value = (name or '').lower(), value or ''
            if tag == 'a' and name == 'href':
                href = value.strip()
            elif tag in ('p', 'h1', 'h2', 'h3', 'h4') and name == 'align':
                align = value.strip().lower()
            elif tag in ('p', 'h1', 'h2', 'h3', 'h4') and name == 'style':
                for part in value.split(';'):
                    key, _, declared = part.partition(':')
                    if key.strip().lower() == 'text-align':
                        align = declared.strip().lower()
        output = ''
        if href and re.match(r'^(?:https?://|mailto:|#|/)', href, re.I):
            output += ' href="' + escape_html(href, quote=True) + '"'
        if align in REPORT_ALIGN:
            output += ' style="text-align:' + align + '"'
        return output


class _ReportText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in ('p', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre'):
            self.parts.append('\n')
        elif tag in ('br', 'hr'):
            self.parts.append('\n')
        elif tag == 'li':
            self.parts.append('\n• ')

    def handle_endtag(self, tag):
        if tag in ('p', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre', 'li'):
            self.parts.append('\n')

    def handle_data(self, data):
        self.parts.append(data)


def report_html(value):
    """Normalize plain text or editor HTML into a small, safe HTML subset."""
    value = '' if value is None else str(value)
    if not re.search(r'<\s*/?\s*[a-zA-Z][^>]*>', value):
        lines = value.replace('\r\n', '\n').replace('\r', '\n').split('\n')
        return ''.join('<p>' + escape_html(line) + '</p>' for line in lines if line.strip())
    parser = _ReportHTML()
    parser.feed(value)
    parser.close()
    tail = ''.join('</' + tag + '>' for tag in reversed(parser.stack))
    return (''.join(parser.parts) + tail).strip()


def report_text(value):
    value = '' if value is None else str(value)
    if not re.search(r'<\s*/?\s*[a-zA-Z][^>]*>', value):
        return value.strip()
    parser = _ReportText()
    parser.feed(report_html(value))
    parser.close()
    return re.sub(r'\n{3,}', '\n\n', ''.join(parser.parts)).strip()


def report_blocks(value):
    """Split sanitized report HTML into top-level editable blocks."""
    return [match.group(0) for match in REPORT_BLOCK.finditer(value or '')]


def report_period(dataset, item):
    key = REPORT_PERIOD_KEY.get(dataset)
    return str((item or {}).get(key, '') or '').strip() if key else ''


def _week_start(label):
    match = re.search(r'(?:(\d{4})\D{0,3})?(\d{1,2})\s*周', label or '')
    if not match:
        return None
    year = int(match.group(1) or date.today().isocalendar().year)
    try:
        return date.fromisocalendar(year, int(match.group(2)), 1)
    except ValueError:
        return None


def previous_period(dataset, period):
    if dataset not in REPORT_DATASETS or not period:
        return ''
    if dataset == 'monthly':
        match = re.fullmatch(r'\s*(\d{4})\D{0,3}(\d{1,2})\D{0,3}\s*', period)
        if not match:
            return ''
        year, month = int(match.group(1)), int(match.group(2))
        if not 1 <= month <= 12:
            return ''
        year, month = (year - 1, 12) if month == 1 else (year, month - 1)
        return '%04d-%02d' % (year, month)
    start = _week_start(period)
    if not start:
        return ''
    previous = start - timedelta(days=7)
    year, week, _ = previous.isocalendar()
    return '%04d-%02d周' % (year, week)


def _normalized_report_text(value):
    return re.sub(r'\s+', '', report_text(report_html(value)))


def _report_h2_sections(value):
    sections = []
    current = None
    for block in report_blocks(report_html(value)):
        if re.match(r'<h2\b', block, re.I):
            heading = re.sub(r'\s+', '', report_text(block))
            current = {'heading': heading, 'blocks': []}
            sections.append(current)
        elif re.match(r'<h[1-4]\b', block, re.I):
            continue
        elif current is not None:
            current['blocks'].append(block)
    result = []
    for section in sections:
        if not section['heading']:
            continue
        result.append({
            'heading': section['heading'],
            'text': _normalized_report_text(''.join(section['blocks'])),
        })
    return result


def _section_overlap_ratio(current, previous):
    if not current or not previous:
        return 0.0
    matcher = difflib.SequenceMatcher(None, current, previous, autojunk=False)
    matched = sum(block.size for block in matcher.get_matching_blocks())
    return matched / len(current)


def report_reminder_sections(dataset, item, previous_item):
    if dataset not in REPORT_DATASETS or not isinstance(previous_item, dict):
        return []
    previous = {}
    for section in _report_h2_sections(previous_item.get('content')):
        key = section['heading'].casefold()
        previous[key] = previous.get(key, '') + section['text']
    alerts = []
    for section in _report_h2_sections(item.get('content')):
        ratio = _section_overlap_ratio(section['text'], previous.get(section['heading'].casefold(), ''))
        if ratio > REPORT_OVERLAP_THRESHOLD:
            alerts.append({'heading': section['heading'], 'percent': round(ratio * 100, 1)})
    return alerts


def report_reminder_text(dataset, sections):
    if not sections:
        return ''
    prefix = '与上月' if dataset == 'monthly' else '与上周'
    parts = []
    for section in sections:
        percent = section['percent']
        shown = str(int(percent)) if float(percent).is_integer() else str(percent)
        parts.append(f"{section['heading']} {shown}%")
    return prefix + '内容重合超过 50% 的二级标题：' + '、'.join(parts)


def ensure_submitted(dataset, item):
    if dataset in REPORT_DATASETS and not item.get('submitted'):
        item['submitted'] = date.today().isoformat()
    return item


def report_diff(base, incoming):
    base_blocks = report_blocks(report_html(base))
    incoming_blocks = report_blocks(report_html(incoming))
    matcher = difflib.SequenceMatcher(None, base_blocks, incoming_blocks, autojunk=False)
    changes = []
    for tag, first, second, start, end in matcher.get_opcodes():
        if tag == 'equal':
            continue
        changes.append({
            'type': tag,
            'before': report_text(''.join(base_blocks[first:second]))[:800],
            'after': report_text(''.join(incoming_blocks[start:end]))[:800],
        })
    return changes


def _diff_hunks(base, side):
    matcher = difflib.SequenceMatcher(None, base, side, autojunk=False)
    return [(i1, i2, tuple(side[j1:j2]))
            for tag, i1, i2, j1, j2 in matcher.get_opcodes() if tag != 'equal']


def _hunks_conflict(first, second):
    if first == second:
        return False
    a1, a2, _ = first
    b1, b2, _ = second
    if a1 == a2 and b1 == b2:
        return a1 == b1
    if a1 == a2:
        return b1 < a1 < b2
    if b1 == b2:
        return a1 < b1 < a2
    return max(a1, b1) < min(a2, b2)


def merge_report_blocks(base, current, incoming):
    """Three-way merge over top-level blocks; return (blocks, conflict indexes)."""
    if current == incoming:
        return current, []
    if base == current:
        return incoming, []
    if base == incoming:
        return current, []
    changes = []
    for change in _diff_hunks(base, current) + _diff_hunks(base, incoming):
        if change not in changes:
            changes.append(change)
    conflicts = sorted({min(first[0], second[0])
                        for index, first in enumerate(changes)
                        for second in changes[index + 1:]
                        if _hunks_conflict(first, second)})
    if conflicts:
        return [], conflicts
    merged, cursor = [], 0
    for start, end, replacement in sorted(changes, key=lambda item: (item[0], item[1])):
        if start < cursor:
            return [], [start]
        merged.extend(base[cursor:start])
        merged.extend(replacement)
        cursor = end
    merged.extend(base[cursor:])
    return merged, []


def merge_report(dataset, base, current, incoming):
    """Merge one report field by field; return (merged, conflict labels)."""
    merged, conflicts = {}, []
    for field in editable_fields(dataset):
        key, kind, label = field['key'], field['kind'], field['label']
        base_value = str(base.get(key, '') or '')
        current_value = str(current.get(key, '') or '')
        incoming_value = str(incoming.get(key, '') or '')
        if current_value == incoming_value:
            merged[key] = current_value
        elif base_value == current_value:
            merged[key] = incoming_value
        elif base_value == incoming_value:
            merged[key] = current_value
        elif kind == 'richtext':
            blocks, positions = merge_report_blocks(report_blocks(base_value),
                                                    report_blocks(current_value),
                                                    report_blocks(incoming_value))
            if positions:
                conflicts.extend(label + '第 ' + str(position + 1) + ' 段' for position in positions)
            else:
                merged[key] = ''.join(blocks)
        else:
            conflicts.append(label)
    return (None, conflicts) if conflicts else (merged, [])


def merge_conflict_message(conflicts):
    unique = list(dict.fromkeys(conflicts))
    shown = '、'.join(unique[:6]) + ('等' if len(unique) > 6 else '')
    return '自动合并时检测到同一位置被多人修改：' + shown + '。请刷新后重新编辑。'


def validate(dataset, raw):
    if not isinstance(raw, dict):
        raise ManagementError('记录内容须为对象。')
    result = {}
    for f in editable_fields(dataset):
        key, kind = f['key'], f['kind']
        value = raw.get(key, '')
        if kind == 'number':
            if value in ('', None):
                result[key] = ''
                continue
            try:
                number = float(value)
            except (TypeError, ValueError):
                raise ManagementError(f['label'] + '须为数字。')
            if not 0 <= number <= 10 ** 12:
                raise ManagementError(f['label'] + '须为非负数字。')
            # Quantities are whole numbers; round half up so 12.6 becomes 13.
            result[key] = int(number + 0.5)
            continue
        if kind == 'richtext':
            limit = f.get('max', 200000)
            value = report_html(clean(value, limit))
            if len(value) > limit:
                raise ManagementError(f['label'] + '内容超过 ' + str(limit) + ' 个字符。')
            if f.get('required') and not report_text(value):
                raise ManagementError('请填写' + f['label'] + '。')
            result[key] = value
            continue
        value = clean(value, f.get('max', 2000))
        if f.get('multiple'):
            parts = [part.strip() for part in re.split(r'[、,，;；\n]', value) if part.strip()]
            value = '、'.join(dict.fromkeys(parts))
        if kind == 'date' and value:
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
                raise ManagementError(f['label'] + '须为 YYYY-MM-DD 日期。')
            try:
                date.fromisoformat(value)
            except ValueError:
                raise ManagementError(f['label'] + '不是有效日期。')
        if kind == 'select' and value and value not in f.get('options', ()):
            raise ManagementError(f['label'] + '取值无效。')
        if f.get('required') and not value:
            raise ManagementError('请填写' + f['label'] + '。')
        result[key] = value
    return result


def _excel_date(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return ''
    if not 1 <= number <= 2958465:
        return ''
    return (date(1899, 12, 30) + timedelta(days=int(number))).isoformat()


def _text(value):
    if value is None:
        return ''
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, bool):
        return '是' if value else '否'
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, list):
        parts = [_text(item if not isinstance(item, dict) else
                       (item.get('name') or item.get('text') or item.get('id') or '')) for item in value]
        return '、'.join(part for part in parts if part)
    if isinstance(value, dict):
        return _text(value.get('name') or value.get('text') or value.get('value') or '')
    return str(value)


def _date_text(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        seconds = value / 1000 if value > 10 ** 11 else value
        try:
            return datetime.fromtimestamp(seconds, timezone.utc).date().isoformat()
        except (OverflowError, OSError, ValueError):
            return _text(value)
    text = _text(value)
    if text[:10].count('-') == 2:
        try:
            return date.fromisoformat(text[:10]).isoformat()
        except ValueError:
            return text
    return text


def remote_text(kind, value):
    if kind == 'date':
        return _date_text(value)
    if kind == 'number':
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return int(value) if float(value).is_integer() else value
        text = _text(value)
        try:
            number = float(text)
            return int(number) if number.is_integer() else number
        except ValueError:
            return text
    return _text(value)


def remote_value(kind, value):
    if value in ('', None):
        return None
    if kind == 'number':
        return int(value) if isinstance(value, int) else value
    if kind == 'date':
        try:
            return int(datetime.combine(date.fromisoformat(str(value)[:10]),
                                        datetime.min.time(), tzinfo=timezone.utc).timestamp() * 1000)
        except ValueError:
            return None
    if kind == 'richtext':
        return report_text(value)
    return str(value)


class Management:
    def __init__(self, data_dir):
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        self.path = data_dir / 'management.sqlite3'
        self.config_path = data_dir / 'management-source.json'
        self.lock = threading.RLock()
        self._creating = set()
        with self.db() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS management_record (
                    id TEXT PRIMARY KEY,
                    dataset TEXT NOT NULL,
                    remote_id TEXT,
                    data TEXT NOT NULL,
                    signature TEXT NOT NULL,
                    revision INTEGER NOT NULL DEFAULT 1,
                    dirty INTEGER NOT NULL DEFAULT 0,
                    deleted INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL,
                    updated_by TEXT NOT NULL DEFAULT '',
                    remote_updated_at TEXT,
                    previous TEXT NOT NULL DEFAULT '',
                    previous_at TEXT NOT NULL DEFAULT ''
                );
                CREATE UNIQUE INDEX IF NOT EXISTS management_remote
                    ON management_record(dataset, remote_id) WHERE remote_id IS NOT NULL;
                CREATE INDEX IF NOT EXISTS management_dataset ON management_record(dataset);
                CREATE TABLE IF NOT EXISTS management_version (
                    record_id TEXT NOT NULL,
                    dataset TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    data TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    created_by TEXT NOT NULL DEFAULT '',
                    PRIMARY KEY (record_id, revision)
                );
                CREATE INDEX IF NOT EXISTS management_version_record ON management_version(record_id);
                CREATE TABLE IF NOT EXISTS management_template (
                    dataset TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    updated_by TEXT NOT NULL DEFAULT ''
                );
            """)
            db.execute('INSERT OR IGNORE INTO management_version '
                       '(record_id,dataset,revision,data,created_at,created_by) '
                       'SELECT id,dataset,revision,data,updated_at,updated_by FROM management_record')
            columns = {r[1] for r in db.execute('PRAGMA table_info(management_record)')}
            for column, definition in [('previous', "TEXT NOT NULL DEFAULT ''"),
                                       ('previous_at', "TEXT NOT NULL DEFAULT ''")]:
                if column not in columns:
                    db.execute(f'ALTER TABLE management_record ADD COLUMN {column} {definition}')

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.path, timeout=30)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    # ---- source configuration -------------------------------------------------

    @staticmethod
    def _defaults():
        return {
            'mode': 'local',
            'dingtalk': {
                'appKey': '', 'appSecret': '', 'baseId': '',
                'tables': {name: '' for name in DATASETS},
                'fieldMap': {}, 'autoSync': False, 'intervalMinutes': 30,
            },
            'lastSync': {},
            'lastError': '',
        }

    def _config(self):
        defaults = self._defaults()
        try:
            stored = json.loads(self.config_path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            stored = {}
        if not isinstance(stored, dict):
            stored = {}
        merged = defaults | stored
        stored_dingtalk = stored.get('dingtalk') if isinstance(stored.get('dingtalk'), dict) else {}
        stored_dingtalk = {key: value for key, value in stored_dingtalk.items()
                           if key not in ('oauthRedirect', 'docs', 'docsOperatorId')}
        merged['dingtalk'] = defaults['dingtalk'] | stored_dingtalk
        merged['dingtalk']['tables'] = defaults['dingtalk']['tables'] | (
            merged['dingtalk'].get('tables') if isinstance(merged['dingtalk'].get('tables'), dict) else {})
        merged['dingtalk']['tables'] = {name: merged['dingtalk']['tables'].get(name) or '' for name in DATASETS}
        return merged

    def _write_config(self, config):
        temporary = self.config_path.with_suffix('.tmp')
        temporary.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf-8')
        temporary.chmod(0o600)
        temporary.replace(self.config_path)

    def public_source(self):
        config = self._config()
        dingtalk = config['dingtalk']
        return {
            'mode': config['mode'], 'appKey': dingtalk['appKey'], 'baseId': dingtalk['baseId'],
            'tables': dingtalk['tables'], 'hasSecret': bool(dingtalk['appSecret']),
            'autoSync': dingtalk['autoSync'], 'intervalMinutes': dingtalk['intervalMinutes'],
            'lastSync': config.get('lastSync') or {}, 'lastError': config.get('lastError') or '',
            'configured': bool(dingtalk['appKey'] and dingtalk['appSecret'] and dingtalk['baseId']),
        }

    def app_credentials(self):
        dingtalk = self._config()['dingtalk']
        return dingtalk['appKey'], dingtalk['appSecret']

    def update_source(self, raw):
        if not isinstance(raw, dict):
            raise ManagementError('设置内容须为对象。')
        config = self._config()
        mode = raw.get('mode', config['mode'])
        if mode not in ('local', 'dingtalk'):
            raise ManagementError('数据源只能为本地文档或钉钉多维表。')
        incoming = raw.get('dingtalk', {})
        if not isinstance(incoming, dict):
            raise ManagementError('钉钉设置须为对象。')
        dingtalk = config['dingtalk']
        for key in ('appKey', 'baseId'):
            if key in incoming:
                dingtalk[key] = clean(incoming[key], 200)
        if incoming.get('clearSecret'):
            dingtalk['appSecret'] = ''
        elif str(incoming.get('appSecret') or '').strip():
            dingtalk['appSecret'] = clean(incoming['appSecret'], 400)
        if 'tables' in incoming:
            tables = incoming['tables']
            if not isinstance(tables, dict):
                raise ManagementError('数据表映射无效。')
            dingtalk['tables'] = {name: clean(tables.get(name, ''), 200) for name in DATASETS}
        if 'fieldMap' in incoming:
            mapping = incoming['fieldMap']
            if not isinstance(mapping, dict):
                raise ManagementError('字段映射无效。')
            cleaned = {}
            for dataset, pairs in mapping.items():
                if dataset not in DATASETS or not isinstance(pairs, dict):
                    continue
                known = field_map(dataset)
                cleaned[dataset] = {key: clean(name, 200) for key, name in pairs.items()
                                    if key in known and str(name or '').strip()}
            dingtalk['fieldMap'] = cleaned
        if 'autoSync' in incoming:
            if type(incoming['autoSync']) is not bool:
                raise ManagementError('自动同步开关无效。')
            dingtalk['autoSync'] = incoming['autoSync']
        if 'intervalMinutes' in incoming:
            try:
                interval = int(incoming['intervalMinutes'])
            except (TypeError, ValueError):
                raise ManagementError('自动同步间隔无效。')
            if not 5 <= interval <= 1440:
                raise ManagementError('自动同步间隔须为 5–1440 分钟。')
            dingtalk['intervalMinutes'] = interval
        config['mode'] = mode
        self._write_config(config)
        return self.public_source()

    # ---- report templates -----------------------------------------------------

    def report_templates(self):
        with self.db() as db:
            rows = db.execute('SELECT dataset,content,updated_at,updated_by '
                              'FROM management_template').fetchall()
        stored = {row['dataset']: row for row in rows}
        result = {}
        for dataset in REPORT_DATASETS:
            row = stored.get(dataset)
            result[dataset] = {
                'content': row['content'] if row else DEFAULT_REPORT_TEMPLATES[dataset],
                'customized': row is not None,
                'updatedAt': row['updated_at'] if row else '',
                'updatedBy': row['updated_by'] if row else '',
            }
        return result

    def save_report_template(self, dataset, raw, account):
        if dataset not in REPORT_DATASETS:
            raise ManagementError('仅汇报类数据支持模板设置。', 404)
        content = report_html(clean(raw.get('content'), 200000))
        if not report_text(content):
            raise ManagementError('模板内容不能为空。')
        with self.db() as db:
            db.execute('INSERT INTO management_template (dataset,content,updated_at,updated_by) '
                       'VALUES (?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET '
                       'content=excluded.content,updated_at=excluded.updated_at,'
                       'updated_by=excluded.updated_by',
                       (dataset, content, now(), account['name']))
        return self.report_templates()

    def reset_report_template(self, dataset):
        if dataset not in REPORT_DATASETS:
            raise ManagementError('仅汇报类数据支持模板设置。', 404)
        with self.db() as db:
            db.execute('DELETE FROM management_template WHERE dataset=?', (dataset,))
        return self.report_templates()

    # ---- records --------------------------------------------------------------

    def _record(self, row):
        data = json.loads(row['data'])
        return data | {
            'id': row['id'], 'revision': row['revision'], 'dirty': bool(row['dirty']),
            'remote': bool(row['remote_id']), 'updatedAt': row['updated_at'],
            'updatedBy': row['updated_by'],
        }

    def listing(self, dataset):
        spec = spec_for(dataset)
        blank = {f['key']: '' for f in spec['fields']}
        with self.db() as db:
            rows = db.execute('SELECT * FROM management_record WHERE dataset=? AND deleted=0 '
                              'ORDER BY updated_at DESC, rowid DESC', (dataset,)).fetchall()
        records = [{**blank, **self._record(row)} for row in rows]
        previous_lookup = {}
        if dataset in REPORT_DATASETS:
            for record in records:
                key = (str(record.get('reporter', '')).strip().casefold(),
                       report_period(dataset, record))
                previous_lookup[key] = record
        result = []
        for row, record in zip(rows, records):
            previous_item = None
            if dataset in REPORT_DATASETS:
                previous_item = previous_lookup.get((str(record.get('reporter', '')).strip().casefold(),
                                                     previous_period(dataset, report_period(dataset, record))))
            result.append(with_computed(dataset, record, row['previous'], row['previous_at'], previous_item))
        return result

    def previous_report(self, dataset, reporter, period):
        if dataset not in REPORT_DATASETS:
            return None
        reporter = str(reporter or '').strip()
        period = str(period or '').strip()
        if not reporter or not period:
            return None
        previous = previous_period(dataset, period)
        item = self._find_report(dataset, reporter, previous)
        if not item:
            return None
        return {'title': str(item['data'].get('title') or ''), 'period': previous,
                'content': item['content']}

    def _find_report(self, dataset, reporter, period):
        key = REPORT_PERIOD_KEY[dataset]
        sig = signature(dataset, {'reporter': reporter, key: period})
        with self.db() as db:
            row = db.execute('SELECT * FROM management_record WHERE dataset=? AND signature=? '
                             'AND deleted=0', (dataset, sig)).fetchone()
        if not row:
            return None
        data = json.loads(row['data'])
        return {'row': row, 'data': data, 'content': str(data.get('content') or '')}

    @staticmethod
    def _snapshot(db, record_id, revision):
        row = db.execute('SELECT data FROM management_version WHERE record_id=? AND revision=?',
                         (record_id, revision)).fetchone()
        return json.loads(row['data']) if row else None

    @staticmethod
    def _save_version(db, record_id, dataset, revision, data, account_name, stamp):
        db.execute('INSERT OR REPLACE INTO management_version '
                   '(record_id,dataset,revision,data,created_at,created_by) VALUES (?,?,?,?,?,?)',
                   (record_id, dataset, revision, json.dumps(data, ensure_ascii=False),
                    stamp, account_name))

    def save(self, dataset, raw, account, record_id=None, revision=None):
        spec_for(dataset)
        item = validate(dataset, raw)
        if not record_id:
            item = ensure_submitted(dataset, item)
        stamp = now()
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            merged = False
            if record_id:
                prior = db.execute('SELECT * FROM management_record WHERE id=?', (record_id,)).fetchone()
                if not prior or prior['dataset'] != dataset or prior['deleted']:
                    raise ManagementError('记录不存在。', 404)
                if type(revision) is not int or prior['revision'] != revision:
                    if type(revision) is not int or dataset not in REPORT_DATASETS:
                        raise ManagementError('记录已被其他操作更新，请刷新后重试。', 409)
                    base = self._snapshot(db, record_id, revision)
                    if base is None:
                        raise ManagementError('记录已被其他操作更新，请刷新后重试。', 409)
                    merged_item, conflicts = merge_report(
                        dataset, base, json.loads(prior['data']), item)
                    if merged_item is None:
                        raise ManagementError(merge_conflict_message(conflicts), 409)
                    item = validate(dataset, merged_item)
                    merged = True
                item = ensure_submitted(dataset, item)
                sig = signature(dataset, item)
                duplicate = db.execute('SELECT id FROM management_record WHERE dataset=? AND signature=? '
                                       'AND deleted=0 AND id<>?', (dataset, sig, record_id)).fetchone()
                if duplicate:
                    raise ManagementError('已存在相同的关键字段记录。', 409)
                new_revision = prior['revision'] + 1
                db.execute('UPDATE management_record SET data=?,signature=?,previous=?,previous_at=?,'
                           'revision=?,dirty=1,updated_at=?,updated_by=? WHERE id=?',
                           (json.dumps(item, ensure_ascii=False), sig, prior['data'], prior['updated_at'],
                            new_revision, stamp, account['name'], record_id))
                self._save_version(db, record_id, dataset, new_revision, item, account['name'], stamp)
                return {'id': record_id, 'revision': new_revision, 'merged': merged}
            sig = signature(dataset, item)
            duplicate = db.execute('SELECT id FROM management_record WHERE dataset=? AND signature=? '
                                   'AND deleted=0', (dataset, sig)).fetchone()
            if duplicate:
                raise ManagementError('已存在相同的关键字段记录。', 409)
            record_id = secrets.token_hex(16)
            db.execute('INSERT INTO management_record (id,dataset,remote_id,data,signature,revision,dirty,'
                       'deleted,updated_at,updated_by) VALUES (?,?,NULL,?,?,1,1,0,?,?)',
                       (record_id, dataset, json.dumps(item, ensure_ascii=False), sig, stamp, account['name']))
            self._save_version(db, record_id, dataset, 1, item, account['name'], stamp)
        return {'id': record_id, 'revision': 1, 'merged': False}

    def delete(self, dataset, record_id, revision, account):
        spec_for(dataset)
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            prior = db.execute('SELECT * FROM management_record WHERE id=?', (record_id,)).fetchone()
            if not prior or prior['dataset'] != dataset or prior['deleted']:
                raise ManagementError('记录不存在。', 404)
            if type(revision) is not int or prior['revision'] != revision:
                raise ManagementError('记录已被其他操作更新，请刷新后重试。', 409)
            if prior['remote_id'] or record_id in self._creating:
                db.execute('UPDATE management_record SET deleted=1,dirty=1,revision=revision+1,'
                           'updated_at=?,updated_by=? WHERE id=?', (now(), account['name'], record_id))
            else:
                db.execute('DELETE FROM management_record WHERE id=?', (record_id,))
        return {'status': 'ok'}

    # ---- document import ------------------------------------------------------

    def preview_docx(self, payload, filename, dataset):
        spec_for(dataset)
        if dataset not in REPORT_DATASETS:
            raise ManagementError('仅汇报类数据支持 Word 文档导入。')
        if not payload or len(payload) > 10 * 1024 * 1024:
            raise ManagementError('请上传 10 MB 以内的 .docx 文件。', 413)
        name = (filename or '').strip()
        if not name.lower().endswith('.docx'):
            raise ManagementError('请上传 .docx 文件。')
        title, content = read_docx(payload, name)
        preview = {'title': title, 'content': content}
        preview.update(_docx_period(dataset, name + ' ' + title))
        return preview

    def import_document(self, payload, filename, dataset, account):
        spec = spec_for(dataset)
        if not payload or len(payload) > 10 * 1024 * 1024:
            raise ManagementError('请上传 10 MB 以内的 .xlsx 或 .csv 文件。', 413)
        name = (filename or '').strip()
        if not name.lower().endswith(DOCUMENT_SUFFIXES):
            raise ManagementError('请上传 .xlsx 或 .csv 文件。')
        rows = read_rows(payload, name, dataset)
        if not rows:
            raise ManagementError('未找到可导入的记录，请保留表头：' + '、'.join(f['label'] for f in spec['fields'][:3]))
        result = {'added': 0, 'skipped': 0, 'failed': 0, 'errors': []}
        stamp = now()
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            for row_number, raw in rows:
                locator = name[:120] + ' 第 ' + str(row_number) + ' 行'
                try:
                    item = ensure_submitted(dataset, validate(dataset, raw))
                    sig = signature(dataset, item)
                    if db.execute('SELECT 1 FROM management_record WHERE dataset=? AND signature=? AND deleted=0',
                                  (dataset, sig)).fetchone():
                        result['skipped'] += 1
                        continue
                    record_id = secrets.token_hex(16)
                    db.execute('INSERT INTO management_record (id,dataset,remote_id,data,signature,revision,'
                               'dirty,deleted,updated_at,updated_by) VALUES (?,?,NULL,?,?,1,1,0,?,?)',
                               (record_id, dataset, json.dumps(item, ensure_ascii=False), sig,
                                stamp, account['name']))
                    self._save_version(db, record_id, dataset, 1, item, account['name'], stamp)
                    result['added'] += 1
                except ManagementError as error:
                    result['failed'] += 1
                    if len(result['errors']) < 50:
                        result['errors'].append({'row': locator, 'message': str(error)})
        return result

    def export_csv(self, dataset):
        spec = spec_for(dataset)
        buffer = io.StringIO()
        buffer.write('\ufeff')
        writer = csv.writer(buffer)
        writer.writerow([f['label'] for f in spec['fields']])
        with self.db() as db:
            rows = db.execute('SELECT * FROM management_record WHERE dataset=? AND deleted=0 ORDER BY rowid',
                              (dataset,)).fetchall()
        for row in rows:
            data = with_computed(dataset, json.loads(row['data']), row['previous'], row['previous_at'])
            writer.writerow([report_text(data.get(f['key'], '')) if f['kind'] == 'richtext'
                             else data.get(f['key'], '') for f in spec['fields']])
        return buffer.getvalue()

    def template_csv(self, dataset):
        spec_for(dataset)
        buffer = io.StringIO()
        buffer.write('\ufeff')
        csv.writer(buffer).writerow([f['label'] for f in editable_fields(dataset)])
        return buffer.getvalue()

    # ---- DingTalk sync --------------------------------------------------------

    def _remote_mapping(self, dataset, config):
        overrides = (config['dingtalk'].get('fieldMap') or {}).get(dataset) or {}
        return {f['key']: (overrides.get(f['key']) or f['label']) for f in editable_fields(dataset)}

    @staticmethod
    def _pick(fields, name):
        if name in fields:
            return fields[name]
        folded = name.strip().casefold()
        for key, value in fields.items():
            if str(key).strip().casefold() == folded:
                return value
        return None

    def _remote_record(self, dataset, remote, mapping):
        fields = remote.get('fields') if isinstance(remote.get('fields'), dict) else {}
        raw = {f['key']: remote_text(f['kind'], self._pick(fields, mapping[f['key']]))
               for f in editable_fields(dataset)}
        return validate(dataset, raw)

    def _payload(self, dataset, data, mapping):
        payload = {}
        for f in editable_fields(dataset):
            value = remote_value(f['kind'], data.get(f['key'], ''))
            if value not in ('', None):
                payload[mapping[f['key']]] = value
        return payload

    def _pull(self, dataset, client, config, stats):
        mapping = self._remote_mapping(dataset, config)
        base_id, sheet = config['dingtalk']['baseId'], config['dingtalk']['tables'][dataset]
        remote = client.list_records(base_id, sheet)
        stamp = now()
        seen = set()
        # Validate the entire snapshot before reconciling missing remote IDs.
        for record in remote:
            remote_id = record.get('id') if isinstance(record, dict) else None
            if (not isinstance(remote_id, str) or not remote_id.strip() or remote_id != remote_id.strip()
                    or remote_id in seen or not isinstance(record.get('fields'), dict)):
                raise DingTalkError('钉钉多维表记录缺失或重复，已停止该表同步。')
            seen.add(remote_id)
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            for record in remote:
                remote_id = record['id']
                try:
                    item = self._remote_record(dataset, record, mapping)
                except ManagementError:
                    stats['invalid'] += 1
                    continue
                sig = signature(dataset, item)
                existing = db.execute('SELECT * FROM management_record WHERE dataset=? AND remote_id=?',
                                      (dataset, remote_id)).fetchone()
                if existing:
                    if existing['dirty']:
                        stats['kept'] += 1
                        continue
                    if json.loads(existing['data']) != item:
                        new_revision = existing['revision'] + 1
                        db.execute('UPDATE management_record SET data=?,signature=?,previous=?,previous_at=?,'
                                   'revision=?,remote_updated_at=? WHERE id=?',
                                   (json.dumps(item, ensure_ascii=False), sig, existing['data'],
                                    existing['updated_at'], new_revision, stamp, existing['id']))
                        self._save_version(db, existing['id'], dataset, new_revision, item,
                                           '钉钉多维表', stamp)
                        stats['pulled'] += 1
                    continue
                local = db.execute('SELECT * FROM management_record WHERE dataset=? AND signature=? '
                                   'AND remote_id IS NULL AND deleted=0', (dataset, sig)).fetchone()
                if local:
                    if local['dirty']:
                        stats['kept'] += 1
                    else:
                        db.execute('UPDATE management_record SET remote_id=?,data=?,previous=?,previous_at=?,'
                                   'remote_updated_at=? WHERE id=?',
                                   (remote_id, json.dumps(item, ensure_ascii=False), local['data'],
                                    local['updated_at'], stamp, local['id']))
                        self._save_version(db, local['id'], dataset, local['revision'], item,
                                           '钉钉多维表', stamp)
                        stats['pulled'] += 1
                    continue
                record_id = secrets.token_hex(16)
                db.execute('INSERT INTO management_record (id,dataset,remote_id,data,signature,revision,'
                           'dirty,deleted,updated_at,updated_by,remote_updated_at) '
                           'VALUES (?,?,?,?,?,1,0,0,?,?,?)',
                           (record_id, dataset, remote_id, json.dumps(item, ensure_ascii=False),
                            sig, stamp, '钉钉多维表', stamp))
                self._save_version(db, record_id, dataset, 1, item, '钉钉多维表', stamp)
                stats['pulled'] += 1
            stale = db.execute('SELECT id,remote_id FROM management_record WHERE dataset=? AND remote_id IS NOT NULL '
                               'AND deleted=0 AND dirty=0', (dataset,)).fetchall()
            for row in stale:
                if row['remote_id'] not in seen:
                    db.execute('DELETE FROM management_record WHERE id=?', (row['id'],))
                    stats['removed'] += 1

    def _push(self, dataset, client, config, stats):
        mapping = self._remote_mapping(dataset, config)
        base_id, sheet = config['dingtalk']['baseId'], config['dingtalk']['tables'][dataset]
        with self.db() as db:
            rows = db.execute('SELECT * FROM management_record WHERE dataset=? AND dirty=1',
                              (dataset,)).fetchall()
        for row in rows:
            key = (row['id'], row['revision'], row['deleted'], row['remote_id'])
            # A queued row may have changed while an earlier request was in flight.
            with self.db() as db:
                db.execute('BEGIN IMMEDIATE')
                if not db.execute('SELECT 1 FROM management_record WHERE id=? AND revision=? '
                                  'AND deleted=? AND remote_id IS ? AND dirty=1', key).fetchone():
                    stats['kept'] += 1
                    continue
                if not row['remote_id'] and not row['deleted']:
                    # Keep concurrent deletes as tombstones until the new remote ID is known.
                    self._creating.add(row['id'])
            try:
                sent = self._send_record(client, base_id, sheet, dataset, mapping, row, key)
                stats['pushed' if sent else 'kept'] += 1
            finally:
                self._creating.discard(row['id'])

    def _send_record(self, client, base_id, sheet, dataset, mapping, row, key):
        # Never hold the SQLite write lock across a network request.
        match = ' WHERE id=? AND revision=? AND deleted=? AND remote_id IS ? AND dirty=1'
        if row['deleted']:
            if row['remote_id']:
                client.delete_records(base_id, sheet, [row['remote_id']])
            with self.db() as db:
                return db.execute('DELETE FROM management_record' + match, key).rowcount

        fields = self._payload(dataset, json.loads(row['data']), mapping)
        if row['remote_id']:
            client.update_records(base_id, sheet, [{'id': row['remote_id'], 'fields': fields}])
            with self.db() as db:
                return db.execute('UPDATE management_record SET dirty=0' + match, key).rowcount

        created = client.create_records(base_id, sheet, [{'fields': fields}])
        if not isinstance(created, list) or len(created) != 1 or not isinstance(created[0], dict):
            raise DingTalkError('钉钉新增回执不完整，请核对多维表。')
        remote_id = created[0].get('id')
        if not isinstance(remote_id, str) or not remote_id.strip() or remote_id != remote_id.strip():
            raise DingTalkError('钉钉新增回执缺少有效记录标识，请核对多维表。')
        with self.db() as db:
            # Attach the ID even when a later edit/delete has superseded the sent revision.
            if db.execute('UPDATE management_record SET dirty=0,remote_id=?' + match, (remote_id, *key)).rowcount:
                return True
            db.execute('UPDATE management_record SET remote_id=? WHERE id=? AND remote_id IS NULL AND dirty=1',
                       (remote_id, row['id']))
            return False

    def sync(self, direction='both'):
        if direction not in ('both', 'pull', 'push'):
            raise ManagementError('同步方向无效。')
        config = self._config()
        dingtalk = config['dingtalk']
        if config['mode'] != 'dingtalk':
            raise ManagementError('当前数据源为本地文档；请先在设置中接入钉钉多维表。', 409)
        if not (dingtalk['appKey'] and dingtalk['appSecret'] and dingtalk['baseId']):
            raise ManagementError('请先补全钉钉 AppKey、AppSecret 与多维表 Base ID。', 409)
        tables = {name: sheet for name, sheet in dingtalk['tables'].items() if sheet}
        if not tables:
            raise ManagementError('请至少为一个数据集填写钉钉数据表标识。', 409)
        client = Client(dingtalk['appKey'], dingtalk['appSecret'])
        stats = {name: {'pulled': 0, 'pushed': 0, 'kept': 0, 'removed': 0, 'invalid': 0} for name in tables}
        errors = []
        with self.lock:
            for dataset, sheet in tables.items():
                try:
                    if direction in ('both', 'pull'):
                        self._pull(dataset, client, config, stats[dataset])
                    if direction in ('both', 'push'):
                        self._push(dataset, client, config, stats[dataset])
                except (DingTalkError, ManagementError, sqlite3.Error, OSError) as error:
                    errors.append({'dataset': dataset, 'message': str(error)[:300]})
            result = {'at': now(), 'direction': direction, 'stats': stats, 'errors': errors,
                      'ok': not errors}
            config = self._config()
            config['lastSync'] = result
            config['lastError'] = '；'.join(e['message'] for e in errors[:3])
            self._write_config(config)
        return result

    def autosync_due(self):
        with self.lock:
            config = self._config()
            dingtalk = config['dingtalk']
            if config['mode'] != 'dingtalk' or not dingtalk['autoSync']:
                return False
            if not (dingtalk['appKey'] and dingtalk['appSecret'] and dingtalk['baseId']):
                return False
            last = (config.get('lastSync') or {}).get('at') or ''
            try:
                elapsed = (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds()
            except ValueError:
                elapsed = 10 ** 9
            if elapsed < dingtalk['intervalMinutes'] * 60:
                return False
            try:
                self.sync('both')
            except (ManagementError, DingTalkError, sqlite3.Error, OSError) as error:
                config = self._config()
                config['lastError'] = str(error)[:300]
                config['lastSync'] = {'at': now(), 'direction': 'auto', 'stats': {},
                                      'errors': [{'dataset': '', 'message': str(error)[:300]}], 'ok': False}
                self._write_config(config)
            return True


# ---- document readers ---------------------------------------------------------

def read_rows(payload, filename, dataset):
    if filename.lower().endswith('.csv'):
        return read_csv(payload, dataset)
    return read_xlsx(payload, dataset)


def read_csv(payload, dataset):
    text = None
    for encoding in ('utf-8-sig', 'gb18030'):
        try:
            text = payload.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise ManagementError('无法识别 CSV 编码，请另存为 UTF-8。')
    lookup = header_map(dataset)
    rows, header = [], None
    for line_number, cells in enumerate(csv.reader(io.StringIO(text)), 1):
        if line_number > MAX_IMPORT + 20:
            raise ManagementError('单次最多导入 5000 条记录。', 413)
        if header is None:
            matched = {lookup.get(str(cell).strip().casefold()) for cell in cells} - {None}
            if len(matched) >= 2:
                header = {index: lookup[str(cell).strip().casefold()]
                          for index, cell in enumerate(cells) if str(cell).strip().casefold() in lookup}
            continue
        raw = {key: (cells[index] if index < len(cells) else '') for index, key in header.items()}
        if any(str(value).strip() for value in raw.values()):
            rows.append((line_number, raw))
    return rows


def _xml(archive, name):
    data = archive.read(name)
    if b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper():
        raise ManagementError('工作簿 XML 格式无效。')
    return ET.fromstring(data)


def read_xlsx(payload, dataset):
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            infos = archive.infolist()
            if len(infos) > 3000 or sum(item.file_size for item in infos) > 64 * 1024 * 1024:
                raise ManagementError('工作簿解压内容过大。', 413)
            strings = []
            if 'xl/sharedStrings.xml' in archive.namelist():
                strings = [''.join(node.text or '' for node in item.findall('.//m:t', NS))
                           for item in _xml(archive, 'xl/sharedStrings.xml')]
            workbook = _xml(archive, 'xl/workbook.xml')
            rels = {}
            if 'xl/_rels/workbook.xml.rels' in archive.namelist():
                rels = {item.attrib['Id']: item.attrib for item in _xml(archive, 'xl/_rels/workbook.xml.rels')}
            sheets = workbook.findall('m:sheets/m:sheet', NS)
            if not sheets:
                raise ManagementError('工作簿中没有工作表。')
            sheet = sheets[0]
            rel = rels.get(sheet.attrib[REL], {})
            if rel.get('TargetMode') == 'External':
                raise ManagementError('工作簿不支持外部工作表。')
            target = rel.get('Target', 'worksheets/sheet1.xml')
            path = posixpath.normpath(target.lstrip('/') if target.startswith('/') else 'xl/' + target)
            if not path.startswith('xl/'):
                raise ManagementError('工作表路径无效。')
            root = _xml(archive, path)
    except ManagementError:
        raise
    except (zipfile.BadZipFile, ET.ParseError, KeyError, IndexError, ValueError):
        raise ManagementError('无法读取工作簿，请上传有效的 .xlsx 文件。')
    lookup = header_map(dataset)
    matrix = {}
    for row in root.findall('m:sheetData/m:row', NS):
        try:
            number = int(row.attrib.get('r', '0'))
        except ValueError:
            continue
        cells = {}
        for cell in row.findall('m:c', NS):
            column = re.match(r'[A-Z]+', cell.attrib.get('r', ''))
            if not column:
                continue
            value = cell.find('m:v', NS)
            value = (value.text or '') if value is not None else ''
            if cell.get('t') == 's' and value.strip():
                try:
                    value = strings[int(value)]
                except (ValueError, IndexError):
                    raise ManagementError('工作簿共享字符串索引无效。')
            elif cell.get('t') == 'inlineStr':
                value = ''.join(node.text or '' for node in cell.findall('.//m:t', NS))
            cells[column.group()] = value
        matrix[number] = cells
    header, header_row = None, None
    for number in sorted(matrix)[:12]:
        row = matrix[number]
        matched = {lookup.get(str(value).strip().casefold()) for value in row.values()} - {None}
        if len(matched) >= 2:
            header = {column: lookup[str(value).strip().casefold()] for column, value in row.items()
                      if str(value).strip().casefold() in lookup}
            header_row = number
            break
    if not header:
        raise ManagementError('未找到表头，请使用以下列名：' + '、'.join(f['label'] for f in DATASETS[dataset]['fields']))
    kinds = {f['key']: f['kind'] for f in DATASETS[dataset]['fields']}
    rows = []
    for number in sorted(matrix):
        if number <= header_row:
            continue
        if len(rows) >= MAX_IMPORT:
            raise ManagementError('单次最多导入 5000 条记录。', 413)
        cells = matrix[number]
        raw = {}
        for column, key in header.items():
            value = str(cells.get(column, '') or '')
            if kinds[key] == 'date' and re.fullmatch(r'\d+(?:\.\d+)?', value.strip()):
                value = _excel_date(value)
            raw[key] = value
        if any(str(value).strip() for value in raw.values()):
            rows.append((number, raw))
    return rows


# ---- DOCX report import -------------------------------------------------------

def _local(tag):
    return tag.rsplit('}', 1)[-1] if isinstance(tag, str) else ''


def _wattr(node, name):
    if node is None:
        return None
    for key, value in node.attrib.items():
        if _local(key) == name:
            return value
    return None


def _docx_child(node, name):
    if node is None:
        return None
    return next((child for child in node if _local(child.tag) == name), None)


def _docx_styles(archive):
    if 'word/styles.xml' not in archive.namelist():
        return {}
    root = _xml(archive, 'word/styles.xml')
    styles = {}
    for node in root.iter():
        if _local(node.tag) != 'style':
            continue
        style_id = _wattr(node, 'styleId')
        if not style_id:
            continue
        name = _docx_child(node, 'name')
        styles[style_id] = _wattr(name, 'val') or style_id
    return styles


def _docx_numbering(archive):
    if 'word/numbering.xml' not in archive.namelist():
        return {}
    root = _xml(archive, 'word/numbering.xml')
    abstracts = {}
    for node in root.iter():
        if _local(node.tag) != 'abstractNum':
            continue
        abstract_id = _wattr(node, 'abstractNumId')
        fmt = 'bullet'
        for level in node:
            if _local(level.tag) != 'lvl' or _wattr(level, 'ilvl') not in (None, '0'):
                continue
            number_format = _docx_child(level, 'numFmt')
            fmt = _wattr(number_format, 'val') or fmt
            break
        if abstract_id is not None:
            abstracts[abstract_id] = 'ul' if fmt == 'bullet' else 'ol'
    numbers = {}
    for node in root.iter():
        if _local(node.tag) != 'num':
            continue
        number_id = _wattr(node, 'numId')
        abstract = _docx_child(node, 'abstractNumId')
        if number_id is not None:
            numbers[number_id] = abstracts.get(_wattr(abstract, 'val'), 'ol')
    return numbers


def _docx_toggle(properties, name):
    if properties is None:
        return False
    for child in properties:
        if _local(child.tag) == name:
            return _wattr(child, 'val') not in ('0', 'false', 'off', 'none')
    return False


def _docx_runs(paragraph):
    parts = []
    for run in paragraph.iter():
        if _local(run.tag) != 'r':
            continue
        properties = _docx_child(run, 'rPr')
        fragments = []
        for child in run:
            name = _local(child.tag)
            if name == 't':
                fragments.append(escape_html(child.text or ''))
            elif name == 'tab':
                fragments.append(' ')
            elif name == 'br':
                fragments.append('<hr>' if _wattr(child, 'type') == 'page' else '<br>')
            elif name == 'cr':
                fragments.append('<br>')
        text = ''.join(fragments)
        if not text:
            continue
        if _docx_toggle(properties, 'u'):
            text = '<u>' + text + '</u>'
        if _docx_toggle(properties, 'strike'):
            text = '<s>' + text + '</s>'
        if _docx_toggle(properties, 'i'):
            text = '<em>' + text + '</em>'
        if _docx_toggle(properties, 'b'):
            text = '<strong>' + text + '</strong>'
        parts.append(text)
    return ''.join(parts)


def _docx_heading(style_id, style_name, paragraph_properties):
    normalized = re.sub(r'[\s\-_]+', '', style_name or style_id or '').casefold()
    match = re.search(r'(?:heading|标题|標題)(\d+)', normalized)
    if match:
        level = int(match.group(1))
        return 2 if level <= 2 else min(level, 4)
    if normalized in ('title', '标题', '標題'):
        return 2
    outline = _docx_child(paragraph_properties, 'outlineLvl')
    level = _wattr(outline, 'val')
    if level and level.isdigit():
        depth = int(level)
        return 2 if depth <= 1 else min(depth + 1, 4)
    return 0


def _docx_alignment(paragraph_properties):
    align = _wattr(_docx_child(paragraph_properties, 'jc'), 'val')
    align = {'both': 'justify', 'start': 'left', 'end': 'right'}.get(align, align)
    return ' style="text-align:' + align + '"' if align in ('center', 'right', 'justify') else ''


def _docx_paragraph(paragraph, styles, numbering):
    properties = _docx_child(paragraph, 'pPr')
    style_id = _wattr(_docx_child(properties, 'pStyle'), 'val')
    heading = _docx_heading(style_id, styles.get(style_id, ''), properties)
    body = _docx_runs(paragraph)
    if not report_text(body):
        return '', None
    number_properties = _docx_child(properties, 'numPr')
    num_id = _wattr(_docx_child(number_properties, 'numId'), 'val')
    list_tag = numbering.get(num_id, 'ol') if num_id else None
    if heading:
        tag = 'h' + str(heading)
        return '<' + tag + _docx_alignment(properties) + '>' + body + '</' + tag + '>', None
    if list_tag:
        return '<li>' + body + '</li>', list_tag
    return '<p' + _docx_alignment(properties) + '>' + body + '</p>', None


def _docx_table(table):
    blocks = []
    for row in table:
        if _local(row.tag) != 'tr':
            continue
        cells = []
        for cell in row:
            if _local(cell.tag) != 'tc':
                continue
            text = ' '.join(report_text(_docx_runs(paragraph))
                            for paragraph in cell if _local(paragraph.tag) == 'p')
            if text.strip():
                cells.append(text.strip())
        if cells:
            blocks.append('<p>' + escape_html(' | '.join(cells)) + '</p>')
    return blocks


def _docx_blocks(body, styles, numbering):
    blocks, list_tag, items = [], None, []
    def flush_list():
        nonlocal list_tag, items
        if list_tag and items:
            blocks.append('<' + list_tag + '>' + ''.join(items) + '</' + list_tag + '>')
        list_tag, items = None, []
    for child in body:
        name = _local(child.tag)
        if name == 'p':
            html, item_tag = _docx_paragraph(child, styles, numbering)
            if item_tag:
                if list_tag != item_tag:
                    flush_list()
                    list_tag = item_tag
                items.append(html)
            else:
                flush_list()
                if html:
                    blocks.append(html)
        elif name == 'tbl':
            flush_list()
            blocks.extend(_docx_table(child))
    flush_list()
    return blocks


def _docx_title(blocks, filename):
    for index, block in enumerate(blocks):
        if re.match(r'<h[23]\b', block, re.I):
            text = re.sub(r'\s+', ' ', report_text(block)).strip()
            if any(word in text for word in ('周报', '月报', '汇报', '简报')):
                return text[:200], blocks[:index] + blocks[index + 1:]
            break
    stem = re.sub(r'\s+', ' ', Path(filename or '').stem).strip()
    return (stem or 'Word 导入')[:200], blocks


def _docx_period(dataset, source):
    if dataset in ('weekly', 'others'):
        match = re.search(r'(20\d{2})\D{0,4}(\d{1,2})\s*周', source)
        if match and 1 <= int(match.group(2)) <= 53:
            return {'week': match.group(1) + '-' + str(int(match.group(2))) + '周'}
    else:
        match = re.search(r'(20\d{2})\D{0,4}(\d{1,2})\s*月', source)
        if match and 1 <= int(match.group(2)) <= 12:
            return {'month': match.group(1) + '-' + str(int(match.group(2))).zfill(2)}
    return {}


def read_docx(payload, filename):
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            infos = archive.infolist()
            if len(infos) > 3000 or sum(item.file_size for item in infos) > 64 * 1024 * 1024:
                raise ManagementError('Word 文档解压内容过大。', 413)
            if 'word/document.xml' not in archive.namelist():
                raise ManagementError('请上传有效的 .docx 文件。')
            root = _xml(archive, 'word/document.xml')
            styles = _docx_styles(archive)
            numbering = _docx_numbering(archive)
    except ManagementError:
        raise
    except (zipfile.BadZipFile, ET.ParseError, KeyError, ValueError, RuntimeError):
        raise ManagementError('无法读取 Word 文档，请确认文件未加密且格式有效。')
    body = next((node for node in root.iter() if _local(node.tag) == 'body'), None)
    if body is None:
        raise ManagementError('Word 文档缺少正文。')
    blocks = _docx_blocks(body, styles, numbering)
    if not any(report_text(block).strip() for block in blocks):
        raise ManagementError('Word 文档正文为空。')
    title, blocks = _docx_title(blocks, filename)
    content = report_html(''.join(blocks))
    if not report_text(content):
        raise ManagementError('Word 文档正文为空。')
    if len(content) > 200000:
        raise ManagementError('Word 正文超过 200000 个字符，请拆分后再导入。', 413)
    return title, content
