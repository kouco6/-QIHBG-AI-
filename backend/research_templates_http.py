"""Research template endpoints. Identity and admin role are rechecked on every request."""
import json
import sqlite3
from urllib.parse import parse_qs
from research_templates import PREFIX, ResearchTemplates, ResearchTemplateError


def handle(h, parsed, cookie):
    account = h.server.identity.current(cookie)
    if not account:
        return h._error(401, '请登录平台。')
    if account['must_change_password'] or 'bg' not in account['modules']:
        return h._error(403, '当前账号没有企划模块权限。')
    admin = account['role'] == 'admin'
    parts = [p for p in parsed.path[len(PREFIX):].strip('/').split('/') if p != '']
    read = h.command in ('GET', 'HEAD')
    try:
        with h.server.template_lock:
            if not hasattr(h.server, 'research_templates'):
                h.server.research_templates = ResearchTemplates(h.server.settings.data)
        store = h.server.research_templates
        if read:
            if not parts:
                return h._json(200, store.listing(admin, parse_qs(parsed.query).get('selectable') == ['1']))
            if len(parts) == 1:
                return h._json(200, store.detail(parts[0], admin))
            if len(parts) == 3 and parts[1] == 'versions':
                return h._json(200, store.get_version(parts[0], parts[2], admin))
            return h._error(404, '调研模版操作不存在。')
        if not admin:
            return h._error(403, '调研模版仅管理员可维护。')
        length = h._length(20 * 1024 * 1024)
        body = json.loads(h.rfile.read(length)) if length else {}
        if not isinstance(body, dict):
            raise ResearchTemplateError('请求须为对象。', 422)
        actor = account['name']
        if not parts and h.command == 'POST':
            return h._json(201, store.create(body, actor))
        if len(parts) == 1 and h.command == 'PATCH':
            return h._json(200, store.update_meta(parts[0], body, actor))
        if len(parts) == 1 and h.command == 'DELETE':
            revision = body.get('revision')
            if revision is None and (h.headers.get('If-Match') or '').lstrip('-').isdigit():
                revision = int(h.headers['If-Match'])
            return h._json(200, store.delete_template(parts[0], revision))
        if len(parts) == 2 and h.command == 'POST':
            action = {'draft': store.draft_action, 'publish': store.publish, 'apply': store.apply_version, 'status': store.change_status}.get(parts[1])
            if action:
                return h._json(200, action(parts[0], body, actor))
        return h._error(404, '调研模版操作不存在。')
    except ResearchTemplateError as error:
        return h._error(error.status, str(error))
    except (ValueError, TypeError, KeyError, RecursionError):
        return h._error(422, '调研模版请求无效。')
    except (sqlite3.Error, OSError):
        return h._error(503, '调研模版存储暂不可用，请保留修改后重试。')
