"""Management center: admin-only tasks and reports with optional DingTalk sync.

Records live in a shared SQLite database under the platform data directory.
DingTalk AI table credentials and sheet mapping are stored in
``management-source.json`` (mode 0600) next to it and are never returned to the
browser. XLSX/CSV import uses only the Python standard library.
"""
import csv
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


DATASETS = {
    'annual': {
        'label': '年度任务',
        'signature': ('year', 'goal', 'title'),
        'fields': fields(
            ('year', '年度', 'text', {'required': True, 'max': 16}),
            ('goal', '年度目标名称', 'text', {'max': 300}),
            ('title', '任务名称(拆解)', 'text', {'required': True, 'max': 300}),
            ('owner', '负责人', 'user', {'max': 64}),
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
    'weekly': {
        'label': '周报管理',
        'signature': ('reporter', 'week'),
        'fields': fields(
            ('reporter', '汇报人', 'text', {'required': True, 'max': 64}),
            ('week', '周次', 'text', {'max': 32}),
            ('period', '周期', 'text', {'max': 64}),
            ('done', '本周完成', 'textarea', {'max': 8000}),
            ('plan', '下周计划', 'textarea', {'max': 8000}),
            ('risks', '风险与求助', 'textarea', {'max': 4000}),
            ('submitted', '提交日期', 'date', {}),
        ),
    },
    'monthly': {
        'label': '月报管理',
        'signature': ('reporter', 'month'),
        'fields': fields(
            ('reporter', '汇报人', 'text', {'required': True, 'max': 64}),
            ('month', '月份', 'text', {'max': 16}),
            ('summary', '本月总结', 'textarea', {'max': 8000}),
            ('plan', '下月计划', 'textarea', {'max': 8000}),
            ('metrics', '关键指标', 'textarea', {'max': 4000}),
            ('submitted', '提交日期', 'date', {}),
        ),
    },
}
MAX_IMPORT = 5000
DOCUMENT_SUFFIXES = ('.xlsx', '.csv')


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


def with_computed(dataset, item, previous='', previous_at=''):
    if dataset == 'annual':
        item = item | {
            'ratio': completion(item.get('metric'), item.get('completed')),
            'previousAt': previous_at,
            'changes': change_analysis(previous, item),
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
        value = clean(value, f.get('max', 2000))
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
    return str(value)


class Management:
    def __init__(self, data_dir):
        data_dir = Path(data_dir)
        data_dir.mkdir(parents=True, exist_ok=True)
        self.path = data_dir / 'management.sqlite3'
        self.config_path = data_dir / 'management-source.json'
        self.lock = threading.RLock()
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
            """)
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
        merged['dingtalk'] = defaults['dingtalk'] | (stored.get('dingtalk') if isinstance(stored.get('dingtalk'), dict) else {})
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
        return [with_computed(dataset, {**blank, **self._record(row)}, row['previous'], row['previous_at'])
                for row in rows]

    def save(self, dataset, raw, account, record_id=None, revision=None):
        spec_for(dataset)
        item = validate(dataset, raw)
        sig = signature(dataset, item)
        stamp = now()
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            duplicate = db.execute('SELECT id FROM management_record WHERE dataset=? AND signature=? '
                                   'AND deleted=0 AND id<>?', (dataset, sig, record_id or '')).fetchone()
            if duplicate:
                raise ManagementError('已存在相同的关键字段记录。', 409)
            if record_id:
                prior = db.execute('SELECT * FROM management_record WHERE id=?', (record_id,)).fetchone()
                if not prior or prior['dataset'] != dataset or prior['deleted']:
                    raise ManagementError('记录不存在。', 404)
                if type(revision) is not int or prior['revision'] != revision:
                    raise ManagementError('记录已被其他操作更新，请刷新后重试。', 409)
                db.execute('UPDATE management_record SET data=?,signature=?,previous=?,previous_at=?,'
                           'revision=revision+1,dirty=1,updated_at=?,updated_by=? WHERE id=?',
                           (json.dumps(item, ensure_ascii=False), sig, prior['data'], prior['updated_at'],
                            stamp, account['name'], record_id))
                return {'id': record_id, 'revision': prior['revision'] + 1}
            record_id = secrets.token_hex(16)
            db.execute('INSERT INTO management_record (id,dataset,remote_id,data,signature,revision,dirty,'
                       'deleted,updated_at,updated_by) VALUES (?,?,NULL,?,?,1,1,0,?,?)',
                       (record_id, dataset, json.dumps(item, ensure_ascii=False), sig, stamp, account['name']))
        return {'id': record_id, 'revision': 1}

    def delete(self, dataset, record_id, revision, account):
        spec_for(dataset)
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            prior = db.execute('SELECT * FROM management_record WHERE id=?', (record_id,)).fetchone()
            if not prior or prior['dataset'] != dataset or prior['deleted']:
                raise ManagementError('记录不存在。', 404)
            if type(revision) is not int or prior['revision'] != revision:
                raise ManagementError('记录已被其他操作更新，请刷新后重试。', 409)
            if prior['remote_id']:
                db.execute('UPDATE management_record SET deleted=1,dirty=1,revision=revision+1,'
                           'updated_at=?,updated_by=? WHERE id=?', (now(), account['name'], record_id))
            else:
                db.execute('DELETE FROM management_record WHERE id=?', (record_id,))
        return {'status': 'ok'}

    # ---- document import ------------------------------------------------------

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
                    item = validate(dataset, raw)
                    sig = signature(dataset, item)
                    if db.execute('SELECT 1 FROM management_record WHERE dataset=? AND signature=? AND deleted=0',
                                  (dataset, sig)).fetchone():
                        result['skipped'] += 1
                        continue
                    db.execute('INSERT INTO management_record (id,dataset,remote_id,data,signature,revision,'
                               'dirty,deleted,updated_at,updated_by) VALUES (?,?,NULL,?,?,1,1,0,?,?)',
                               (secrets.token_hex(16), dataset, json.dumps(item, ensure_ascii=False), sig,
                                stamp, account['name']))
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
            writer.writerow([data.get(f['key'], '') for f in spec['fields']])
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
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            for record in remote:
                remote_id = record.get('id')
                if not isinstance(remote_id, str) or not remote_id:
                    continue
                seen.add(remote_id)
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
                        db.execute('UPDATE management_record SET data=?,signature=?,previous=?,previous_at=?,'
                                   'revision=revision+1,remote_updated_at=? WHERE id=?',
                                   (json.dumps(item, ensure_ascii=False), sig, existing['data'],
                                    existing['updated_at'], stamp, existing['id']))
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
                        stats['pulled'] += 1
                    continue
                db.execute('INSERT INTO management_record (id,dataset,remote_id,data,signature,revision,'
                           'dirty,deleted,updated_at,updated_by,remote_updated_at) '
                           'VALUES (?,?,?,?,?,1,0,0,?,?,?)',
                           (secrets.token_hex(16), dataset, remote_id, json.dumps(item, ensure_ascii=False),
                            sig, stamp, '钉钉多维表', stamp))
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
            data = json.loads(row['data'])
            if row['deleted']:
                if row['remote_id']:
                    client.delete_records(base_id, sheet, [row['remote_id']])
                with self.db() as db:
                    db.execute('DELETE FROM management_record WHERE id=?', (row['id'],))
                stats['pushed'] += 1
            elif row['remote_id']:
                client.update_records(base_id, sheet, [{'id': row['remote_id'],
                                                       'fields': self._payload(dataset, data, mapping)}])
                with self.db() as db:
                    db.execute('UPDATE management_record SET dirty=0 WHERE id=?', (row['id'],))
                stats['pushed'] += 1
            else:
                created = client.create_records(base_id, sheet, [{'fields': self._payload(dataset, data, mapping)}])
                remote_id = created[0].get('id') if created and isinstance(created[0], dict) else None
                with self.db() as db:
                    db.execute('UPDATE management_record SET dirty=0,remote_id=? WHERE id=?',
                               (remote_id, row['id']))
                stats['pushed'] += 1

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
