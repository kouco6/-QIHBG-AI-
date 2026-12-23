import sqlite3
from urllib.parse import unquote

from research_v2 import ARCHIVE, BODY, IMAGE, DossierError, Dossiers, decode, fields, require
from research_v2_import import export_archive, import_archive

PREFIX = '/platform/v2/dossier'


def handle(h, parsed, cookie):
    account = h.server.identity.current(cookie)
    if not account:
        return h._error(401, '请登录平台。')
    if account['must_change_password'] or 'bg' not in account['modules']:
        return h._error(403, '当前账号没有企划模块权限。')
    owner = account['id']
    parts = parsed.path[len(PREFIX):].strip('/').split('/')
    method = h.command
    read = method in ('GET', 'HEAD')

    def payload(limit):
        length = h._length(limit)
        buf = h.rfile.read(length)
        require(len(buf) == length, '请求不完整。')
        current = h.server.identity.current(cookie)
        require(current and current['id'] == owner and 'bg' in current['modules']
                and not current['must_change_password'], '会话已变化。', 403)
        return buf

    def binary(data, mime, disposition):
        h._headers(200, mime, len(data), [('Content-Disposition', disposition),
                    ('Content-Security-Policy', "default-src 'none'; sandbox")])
        if method != 'HEAD':
            h.wfile.write(data)

    try:
        with h.server.template_lock:
            if not hasattr(h.server, 'dossiers'):
                h.server.dossiers = Dossiers(h.server.settings.data / 'research_v2.sqlite3')
        store = h.server.dossiers
        match parts:
            case ['projects'] if read:
                return h._json(200, {'items': store.listing(owner)})
            case ['projects'] if method == 'POST':
                b = decode(payload(8192))
                fields(b, 'name', 'template')
                return h._json(201, store.create(owner, b['name'], b.get('template', 'blank')))
            case ['projects', pid] if read:
                return h._json(200, store.get(owner, pid))
            case ['projects', pid] if method in ('PATCH', 'DELETE'):
                b = decode(payload(BODY if method == 'PATCH' else 8192))
                return h._json(200, store.change(owner, pid, b, method == 'DELETE'))
            case ['projects', pid, 'assets'] if method == 'POST':
                mime = h.headers.get_content_type()
                name = unquote(h.headers.get('X-Filename', 'image'))
                return h._json(201, store.upload(owner, pid, name, mime, payload(IMAGE), h.headers.get('If-Match')))
            case ['assets', aid] if read:
                meta, data = store.binary(owner, aid)
                return binary(data, meta['mime'], 'inline')
            case ['import'] if method == 'POST':
                return h._json(201, import_archive(store, owner, payload(ARCHIVE)))
            case ['projects', pid, 'export'] if read:
                return binary(export_archive(store, owner, pid), 'application/zip', 'attachment; filename="project.dossier.zip"')
        return h._error(404, '调研接口不存在。')
    except DossierError as e:
        return h._error(e.status, str(e))
    except sqlite3.Error:
        return h._error(503, '调研存储暂不可用。')
