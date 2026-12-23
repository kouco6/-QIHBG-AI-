"""Formal owner workbench, dispatched after the live /reviews session check."""
import re
from urllib.parse import unquote

from research_v2 import BODY, IMAGE, DossierError, decode, require
from task_dossiers import TASK_ERRORS, TaskDossiers


def handle_dossiers(h, reviews, account, cookie, parts):
    owner = account['id']
    store = TaskDossiers(reviews)
    read = h.command in ('GET', 'HEAD')

    def payload(limit=8192):
        try:
            length = h._length(limit)
        except ValueError as exc:
            if str(exc) == '请求内容过大。':
                message = {BODY: f'调研正文请求不能超过 {BODY // 1024**2} MiB。',
                           IMAGE: f'单张图片不能超过 {IMAGE // 1024**2} MiB。'}
                raise DossierError(message.get(limit, str(exc)), 413) from exc
            raise DossierError(str(exc), 400) from exc
        raw = h.rfile.read(length)
        require(len(raw) == length, '请求不完整。')
        current = h.server.identity.current(cookie)
        require(current and current['id'] == owner and not current['must_change_password']
                and 'bg' in current['modules'], '会话已变化，请刷新后重试。', 403)
        return raw

    try:
        if parts and not re.fullmatch('[a-f0-9]{32}', parts[0]):
            return h._error(404, '调研不存在。')
        # A stale tab must not create a new task for whoever signed in afterwards.
        if not read or len(parts) < 3:
            require(h.headers.get('X-Account-Id') == owner, '账号已切换，请刷新页面。', 403)
        match parts:
            case [] if read:
                return h._json(200, {'items': store.listing(owner)})
            case [] if h.command == 'POST':
                return h._json(201, store.create(owner, decode(payload()), account['name']))
            case [pid] if read:
                return h._json(200, store.read(owner, pid))
            case [pid] if h.command == 'PATCH':
                return h._json(200, store.save(owner, pid, decode(payload(BODY))))
            case [pid, 'name'] if h.command == 'PATCH':
                return h._json(200, store.rename(owner, pid, decode(payload())))
            case [pid, 'assets'] if h.command == 'POST':
                revision = h.headers.get('If-Match', '')
                require(re.fullmatch('[1-9][0-9]{0,15}', revision), '缺少有效的正文版本。', 409)
                filename = unquote(h.headers.get('X-Filename', 'image'))
                item = store.upload(owner, pid, int(revision), filename, h.headers.get_content_type(), payload(IMAGE))
                return h._json(201, item)
            case [pid, 'assets', aid] if read:
                meta, data = store.binary(owner, pid, aid)
                h._headers(200, meta['mime'], len(data), [('Content-Disposition', 'inline'),
                           ('Content-Security-Policy', "default-src 'none'; sandbox")])
                if h.command != 'HEAD':
                    h.wfile.write(data)
                return
        return h._error(404, '调研操作不存在。')
    except TASK_ERRORS as exc:
        return h._error(exc.status, str(exc))
