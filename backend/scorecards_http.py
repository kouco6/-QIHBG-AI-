import re
import sqlite3

from scorecard_document import ScorecardError, check
from scorecards import LIMIT, Scorecards

PREFIX = '/platform/v2/scorecards'
ROUTE = re.compile(r'/([0-9a-f]{32})(?:/(copy|restore|revisions(?:/[1-9][0-9]{0,14}(?:/restore)?)?))?')


def access(handler, token):
    current = handler.server.identity.current(token)
    check(current, '请重新登录平台。', 401)
    check('bg' in current['modules'] and not current['must_change_password'], '没有企划模块权限。', 403)
    return current['id']


def handle(h, parsed, cookie):
    try:
        owner = access(h, cookie)
        suffix = parsed.path[len(PREFIX):]
        match = ROUTE.fullmatch(suffix)
        check(not parsed.query and (not suffix or match), '跑分表路径无效。', 404)
        pid, path = match.groups() if match else (None, None)
        parts = path.split('/') if path else []
        version = int(parts[1]) if len(parts) >= 2 else None
        with h.server.template_lock:
            if not hasattr(h.server, 'scorecards'):
                h.server.scorecards = Scorecards(h.server.settings.data / 'competitor-scorecard.sqlite3')
        store = h.server.scorecards
        if h.command in ('GET', 'HEAD'):
            check(not path or (parts[0] == 'revisions' and len(parts) <= 2), '操作不支持读取。', 405)
            result = store.read(owner, pid, path == 'revisions', version) if pid else dict(items=store.listing(owner))
            return h._json(200, result)

        body = h._body_json(7 * LIMIT if h.command == 'PATCH' or not pid else 8192)
        check(access(h, cookie) == owner, '会话已变化。', 403)
        if h.command == 'POST' and not pid:
            action = body.pop('action', 'create')
            check(action in ('create', 'import', 'example'))
            if action == 'example':
                check(body.pop('accountId', None) == owner, '登录账号已变化，请刷新后再试。', 403)
        elif h.command == 'POST' and path in ('copy', 'restore'):
            action = path
        elif h.command == 'POST' and len(parts) == 3:
            action = 'revert'
        elif h.command == 'PATCH' and pid and not path:
            action = body.pop('action', 'save')
            check(action in ('save', 'snapshot', 'rename', 'import'))
        elif h.command == 'DELETE' and pid and not path:
            action = 'trash'
        else:
            return h._error(405, '跑分表不支持此操作。')
        result = store.write(owner, action, body, pid, version)
        return h._json(201 if not pid or action == 'copy' else 200, result)
    except ScorecardError as exc:
        return h._error(exc.status, str(exc))
    except (ValueError, RecursionError):
        return h._error(400, '请检查请求的格式和大小。')
    except (sqlite3.Error, OSError):
        return h._error(503, '跑分库暂不可用，请保留本页并重试。')
