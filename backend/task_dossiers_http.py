"""Formal owner workbench, dispatched after the live /reviews session check."""
import json
import re
from urllib.parse import unquote

from research_v2 import ARCHIVE, BODY, IMAGE, DossierError, decode, require
from task_dossiers import TASK_ERRORS, TaskDossiers


def handle_dossiers(h, reviews, account, cookie, parts):
    owner = account['id']
    store = TaskDossiers(reviews)
    from dossier_history import historical, timeline
    from dossier_library import catalog, create_entry, document, edit_entry, entry, import_empty, manage
    admin = account.get('role') == 'admin'
    read = h.command in ('GET', 'HEAD')

    def payload(limit=8192):
        try:
            length = h._length(limit)
        except ValueError as exc:
            if str(exc) == '请求内容过大。':
                message = {ARCHIVE: '压缩包不能超过 128 MiB。', BODY: f'调研正文请求不能超过 {BODY // 1024**2} MiB。',
                           IMAGE: ('成果文件' if parts[-1:] == ['output'] else '单张图片') + f'不能超过 {IMAGE // 1024**2} MiB。'}
                raise DossierError(message.get(limit, str(exc)), 413) from exc
            raise DossierError(str(exc), 400) from exc
        raw = h.rfile.read(length)
        require(len(raw) == length, '请求不完整。')
        current = h.server.identity.current(cookie)
        require(current and current['id'] == owner and not current['must_change_password']
                and 'bg' in current['modules'] and (not admin or current['role'] == 'admin'), '会话已变化，请刷新后重试。', 403)
        return raw

    def revision(allow_zero=False):
        value = h.headers.get('If-Match', '')
        require((allow_zero and value == '0') or re.fullmatch('[1-9][0-9]{0,15}', value), '缺少有效的版本。', 409)
        return int(value)

    def image():
        return unquote(h.headers.get('X-Filename', 'image')), h.headers.get_content_type(), payload(IMAGE)

    def send(meta, data):
        h._headers(200, meta['mime'], len(data), [('Content-Disposition', 'inline'),
                   ('Content-Security-Policy', "default-src 'none'; sandbox")])
        if h.command != 'HEAD':
            h.wfile.write(data)

    try:
        if parts and parts[0] not in ('library', 'import') and not re.fullmatch('[a-f0-9]{32}', parts[0]):
            return h._error(404, '调研不存在。')
        # A stale tab must not create a new task for whoever signed in afterwards.
        if not read or 'assets' not in parts:
            require(h.headers.get('X-Account-Id') == owner, '账号已切换，请刷新页面。', 403)
        if h.command == 'POST' and parts and parts[-1] == 'import':
            if parts[0] == 'library' and (not admin or len(parts) != 2):
                h.close_connection = True
                raise DossierError('仅管理员可以导入模板。', 403)
            require(len(parts) <= 2, '调研操作不存在。', 404)
            options = decode(unquote(h.headers.get('X-Import', '')).encode())
            if parts == ['library', 'import']:
                require(isinstance(options, dict) and options.get('kind') == 'template')
            package = payload(ARCHIVE)
            if parts == ['import']:
                return h._json(201, store.create(owner, options, account['name'], package))
            if parts == ['library', 'import']:
                return h._json(201, create_entry(store, owner, admin, options, package))
            if len(parts) == 2:
                return h._json(200, import_empty(store, owner, parts[0], options, package))
        if parts and parts[0] == 'library':
            if len(parts) == 1 and h.command == 'POST':
                return h._json(201, create_entry(store, owner, admin, decode(payload())))
            if len(parts) == 3 and parts[2] == 'assets' and h.command == 'POST':
                rev, pic = revision(), image()
                with reviews.db() as db:
                    item = edit_entry(db, owner, admin, parts[1], rev, pic)
                return h._json(201, item)
            if len(parts) == 2 and h.command in ('PATCH', 'POST'):
                operation = edit_entry if h.command == 'PATCH' else manage
                body = decode(payload(BODY if h.command == 'PATCH' else 8192))
                with reviews.db() as db:
                    result = operation(db, owner, admin, parts[1], body)
                return h._json(200, result)
            if not read:
                return h._error(404, '模板操作不存在。')
            with reviews.db() as db:
                if len(parts) == 1:
                    return h._json(200, catalog(db, owner, admin))
                pid = parts[1]
                row = entry(db, owner, pid, admin)
                draft = parts[2:3] == ['draft']
                if draft:
                    entry(db, owner, pid, admin, True)
                tail = parts[3:] if draft else parts[2:]
                number = None
                if not draft and tail[:1] == ['versions'] and len(tail) >= 2:
                    require(admin and re.fullmatch('[1-9][0-9]{0,8}', tail[1]), '版本不可访问。', 403)
                    number, tail = int(tail[1]), tail[2:]
                doc = document(db, row, owner, draft, number)
                if not tail:
                    return h._json(200, dict(project=doc, kind=row['kind'], nameRevision=row['state_revision'],
                                              writable=draft or row['kind'] == 'example'))
                if len(tail) == 2 and tail[0] == 'assets':
                    require(draft or row['kind'] == 'example' or any(a['id'] == tail[1] for a in doc['assets']),
                            '此版本没有该图片。', 404)
                    image_row = db.execute('SELECT metadata,payload FROM dossier_library_assets WHERE project=? AND id=?',
                                           (pid, tail[1])).fetchone()
                    require(image_row, '图片不存在。', 404)
                    return send(json.loads(image_row[0]), image_row[1])
                return h._error(404, '模板操作不存在。')
        match parts:
            case [pid, 'history'] if read:
                return h._json(200, timeline(store, owner, pid))
            case [pid, 'history'] if h.command == 'POST':
                return h._json(200, timeline(store, owner, pid, decode(payload())))
            case [pid, section, key] if read and section in ('history', 'versions'):
                return h._json(200, historical(store, owner, pid, key, section == 'versions'))
            case [pid, 'output'] if h.command == 'POST':
                from dossier_material import upload_output
                return h._json(201, upload_output(store, owner, pid, revision(allow_zero=True), *image()))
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
                return h._json(201, store.upload(owner, pid, revision(), *image()))
            case [pid, 'assets', aid] if read:
                return send(*store.binary(owner, pid, aid))
        return h._error(404, '调研操作不存在。')
    except TASK_ERRORS as exc:
        return h._error(exc.status, str(exc))
