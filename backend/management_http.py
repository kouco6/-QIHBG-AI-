"""Admin-only management center endpoints."""
import json
import sqlite3
from urllib.parse import parse_qs, quote, unquote

from management import DATASETS, PREFIX, REPORT_DATASETS, ManagementError

MAX_JSON = 1024 * 1024


def _dataset(query):
    name = query.get('dataset', ['annual'])[0]
    return name if name in DATASETS else 'annual'


def _fields(h, cookie, dataset):
    fields = DATASETS[dataset]['fields']
    if not any(f['kind'] == 'user' for f in fields):
        return fields
    try:
        accounts = h.server.identity.list_accounts(cookie)
    except Exception:
        accounts = []
    names = []
    for account in accounts:
        if account.get('active') and account['name'] not in names:
            names.append(account['name'])
    return [{**f, 'options': names} if f['kind'] == 'user' else f for f in fields]


def handle(h, parsed, account, cookie):
    store = h.server.management
    suffix = parsed.path[len(PREFIX):]
    read = h.command in ('GET', 'HEAD')
    query = parse_qs(parsed.query)
    if not account:
        return h._error(401, '请登录平台。')
    if account['role'] != 'admin' or account['must_change_password']:
        return h._error(403, '管理中心仅向完成密码修改的管理员开放。')
    dataset = _dataset(query)
    try:
        if suffix == '/report-previous' and read:
            return h._json(200, {'previous': store.previous_report(
                dataset, query.get('reporter', [''])[0], query.get('period', [''])[0])})
        if suffix in ('', '/') and read:
            return h._json(200, {
                'dataset': dataset, 'label': DATASETS[dataset]['label'],
                'fields': _fields(h, cookie, dataset), 'items': store.listing(dataset),
                'source': store.public_source(),
            })
        if suffix == '/source':
            if read:
                return h._json(200, store.public_source())
            if h.command != 'POST':
                return h._error(405, '数据源设置仅支持读取或保存。')
            return h._json(200, store.update_source(_json_body(h, 32 * 1024)))
        if suffix == '/templates' and read:
            return h._json(200, store.report_templates())
        if suffix.startswith('/templates/'):
            name = suffix[len('/templates/'):]
            if name not in REPORT_DATASETS:
                return h._error(404, '模板接口不存在。')
            if h.command in ('PUT', 'PATCH', 'POST'):
                body = _json_body(h, MAX_JSON)
                return h._json(200, store.save_report_template(name, body, account))
            if h.command == 'DELETE':
                return h._json(200, store.reset_report_template(name))
            return h._error(405, '模板仅支持保存或恢复默认。')
        if suffix == '/import-template' and read:
            return _csv(h, store.template_csv(dataset), DATASETS[dataset]['label'] + '导入模板.csv')
        if suffix == '/export' and read:
            return _csv(h, store.export_csv(dataset), DATASETS[dataset]['label'] + '.csv')
        if suffix == '/import' and h.command == 'POST':
            filename = unquote(query.get('filename', [''])[0])
            payload = h.rfile.read(h._length(10 * 1024 * 1024))
            return h._json(200, store.import_document(payload, filename, dataset, account))
        if suffix == '/docx-preview' and h.command == 'POST':
            filename = unquote(query.get('filename', [''])[0])
            payload = h.rfile.read(h._length(10 * 1024 * 1024))
            return h._json(200, store.preview_docx(payload, filename, dataset))
        if suffix == '/sync' and h.command == 'POST':
            body = _json_body(h, 4096)
            h.connection.settimeout(300)
            return h._json(200, store.sync(body.get('direction', 'both')))
        if suffix == '/records' and h.command == 'POST':
            body = _json_body(h, MAX_JSON)
            return h._json(201, store.save(dataset, body, account))
        if suffix.startswith('/records/'):
            record_id = suffix[len('/records/'):]
            if not record_id or '/' in record_id:
                return h._error(404, '记录接口不存在。')
            if h.command in ('PUT', 'PATCH', 'POST'):
                body = _json_body(h, MAX_JSON)
                result = store.save(dataset, body, account, record_id, body.get('revision'))
                return h._json(200, result)
            if h.command == 'DELETE':
                body = _json_body(h, 4096)
                return h._json(200, store.delete(dataset, record_id, body.get('revision'), account))
            return h._error(405, '该记录仅支持修改或删除。')
        return h._error(404, '管理中心接口不存在。')
    except ManagementError as error:
        return h._error(error.status, str(error))
    except (ValueError, TypeError):
        return h._error(400, '请求格式无效或内容过大。')
    except (OSError, sqlite3.Error):
        return h._error(503, '管理中心存储暂不可用，请重试。')


def _json_body(h, maximum):
    if h.headers.get('Content-Type', '').split(';')[0].strip().lower() != 'application/json':
        raise ValueError('请使用 JSON 提交。')
    value = json.loads(h.rfile.read(h._length(maximum)))
    if not isinstance(value, dict):
        raise ValueError('请求内容须为对象。')
    return value


def _csv(h, text, name):
    payload = text.encode('utf-8')
    h._headers(200, 'text/csv; charset=utf-8', len(payload),
               [('Content-Disposition', "attachment; filename*=UTF-8''" + quote(name, safe=''))])
    if h.command != 'HEAD':
        h.wfile.write(payload)
