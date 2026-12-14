"""Same-origin research endpoints using the live platform identity on every request."""
import json
import sqlite3
from urllib.parse import parse_qs, quote, unquote
from research import PREFIX, Research, ResearchError


def handle(h, parsed, cookie):
    account = h.server.identity.current(cookie)
    if not account:
        return h._error(401, '请登录平台。')
    # The source offer belongs to the signed-in platform, not a business-project privilege.
    parts = parsed.path[len(PREFIX):].strip('/').split('/')
    read = h.command in ('GET', 'HEAD')
    if parts in (['license'], ['source']) and read:
        from pathlib import Path
        root = Path(__file__).resolve().parents[1]
        source = root/'底层能力/交互组件/src/ui/research/LICENSE' if parts == ['license'] else root/'release/research-corresponding-source.zip'
        if not source.is_file():
            return h._error(503, '本部署尚未提供对应源码包，请维护者执行源码打包后重试。')
        return h._file(source)
    if account['must_change_password'] or 'bg' not in account['modules']:
        return h._error(403, '当前账号没有企划模块权限。')
    owner = account['id']
    management = getattr(h, '_data_control_scope', None)
    if management: owner = management['owner']
    try:
        with h.server.template_lock:
            if not hasattr(h.server, 'research'):
                h.server.research = Research(h.server.settings.data / 'research.sqlite3')
        store = h.server.research
        parts = parsed.path[len(PREFIX):].strip('/').split('/')
        read = h.command in ('GET', 'HEAD')
        query = parse_qs(parsed.query)
        if len(parts) == 3 and parts[0] == 'projects' and parts[2] == 'archive':
            from research_transfer import export_archive, import_archive
            if read:
                payload = export_archive(store, owner, parts[1], query.get('root', [None])[0])
                h._headers(200, 'application/zip', len(payload), (('Content-Disposition', 'attachment; filename="research.zip"'),))
                if h.command != 'HEAD':
                    h.wfile.write(payload)
                return
            if h.command == 'POST':
                payload = h.rfile.read(h._length(128 * 1024 * 1024))
                return h._json(200, import_archive(store, owner, parts[1], h.headers.get('X-Parent-Node') or None, int(h.headers.get('If-Match', '-1')), payload))
        if parts == ['config'] and read:
            import os
            drawio_url = os.environ.get('QIHBG_DRAWIO_URL')
            if not drawio_url:
                from drawio_assets import DrawioAssets, installed
                if not installed():
                    return h._error(503, 'Draw.io离线资源尚未安装，请维护者运行 scripts/build.py。')
                with h.server.template_lock:
                    if not hasattr(h.server, 'drawio_assets'):
                        h.server.drawio_assets = DrawioAssets(h.server.server_port)
                    drawio_url = h.server.drawio_assets.url
            return h._json(200, {'drawioUrl': drawio_url})
        if len(parts) >= 2 and parts[0] == 'files' and read:
            f = store.file(owner, parts[1])
            mime = f['mime'] if f['mime'] in {'image/png','image/jpeg','image/gif','image/webp','image/avif','image/svg+xml','application/pdf','video/mp4','video/webm','audio/mpeg','audio/ogg','audio/wav'} else 'application/octet-stream'
            inline = mime.startswith(('image/','video/','audio/')) and mime != 'image/svg+xml'
            download = query.get('download') == ['1']
            disposition = 'inline' if inline and not download else 'attachment'
            headers = (('Content-Disposition', disposition + "; filename*=UTF-8''" + quote(f['filename'], safe='')), ('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'"))
            h._headers(200, mime, len(f['payload']), headers)
            if h.command != 'HEAD':
                h.wfile.write(f['payload'])
            return
        if len(parts) == 3 and parts[0] == 'nodes' and parts[2] == 'files' and h.command == 'POST':
            payload = h.rfile.read(h._length(50 * 1024 * 1024))
            mime = h.headers.get('Content-Type', 'application/octet-stream').split(';')[0].strip()
            return h._json(201, store.upload(owner, parts[1], unquote(h.headers.get('X-Filename', 'attachment')), mime, payload, h.headers.get('X-Replaces-Attachment')))
        body = {} if read else json.loads(h.rfile.read(h._length(4 * 1024 * 1024)))
        if not isinstance(body, dict):
            raise ResearchError('请求须为对象。', 422)
        if parts == ['projects']:
            if read:
                if query.get('managed')==['1']:
                    from reviews import Reviews
                    from research_management import ResearchManagement
                    return h._json(200,{'items':ResearchManagement(Reviews(h.server.settings.data)).listing(owner)})
                return h._json(200, {'items': store.listing(owner, query.get('deleted') == ['1'])})
            if h.command == 'POST':
                planning = body.get('planningProjectId')
                if planning:
                    from planning_projects import Projects, ProjectError
                    try:
                        Projects(h.server.settings.data / 'planning-projects.sqlite3').get(owner, planning)
                    except ProjectError:
                        raise ResearchError('关联企划项目不可访问。', 404)
                return h._json(201, store.create(owner, {**body, 'standardFlow': True}))
        if len(parts) >= 2 and parts[0] == 'projects':
            pid = parts[1]
            if len(parts) == 2 and read:
                return h._json(200, store.get(owner, pid))
            if parts[2:] == ['manage'] and h.command == 'POST':
                return h._json(200, store.manage(owner, pid, body))
            if parts[2:] == ['tree'] and h.command == 'POST':
                return h._json(200, store.structure(owner, pid, body))
            if parts[2:] == ['search'] and read:
                return h._json(200, {'items': store.search(owner, pid, query.get('q', [''])[0])})
            if parts[2:] == ['timeline'] and read:
                return h._json(200, {'items': store.timeline(owner, pid, query.get('root', [None])[0])})
            if parts[2:] == ['snapshots']:
                if read:
                    return h._json(200, {'items': store.list_snapshots(owner, pid)})
                if h.command == 'POST':
                    return h._json(201, store.create_snapshot(owner, pid, body))
            if len(parts) == 4 and parts[2] == 'snapshots' and read:
                return h._json(200, store.get_snapshot(owner, pid, parts[3], query.get('includeContent') == ['1'], query.get('root', [None])[0]))
            if len(parts) == 5 and parts[2] == 'snapshots' and parts[4] == 'restore' and h.command == 'POST':
                return h._json(200, store.restore_snapshot(owner, pid, parts[3], body))
            if len(parts) == 5 and parts[2] == 'snapshots' and parts[4] == 'delete' and h.command == 'POST':
                return h._json(200, store.delete_snapshot(owner, pid, parts[3]))
            if len(parts) == 5 and parts[2] == 'business-versions' and read:
                return h._json(200, store.get_business_version(owner, pid, int(parts[3]), int(parts[4]), query.get('root', [None])[0]))
            if len(parts) == 6 and parts[2] == 'business-versions' and parts[5] == 'restore' and h.command == 'POST':
                return h._json(200, store.restore_business_version(owner, pid, int(parts[3]), int(parts[4]), body))
            if parts[2:] == ['trash'] and read:
                return h._json(200, {'items': store.trash(owner, pid)})
            if parts[2:] == ['trash', 'restore'] and h.command == 'POST':
                return h._json(200, store.restore_trash(owner, pid, body))
            if parts[2:] == ['trash', 'purge'] and h.command == 'POST':
                return h._json(200, store.purge_trash(owner, pid, body))
        if len(parts) >= 2 and parts[0] == 'nodes':
            nid = parts[1]
            if len(parts) == 2 and h.command == 'POST':
                return h._json(200, store.write(owner, nid, body))
            if len(parts) in (3,4) and parts[2] == 'history' and read:
                result = store.history(owner, nid, parts[3] if len(parts) == 4 else None)
                return h._json(200, {'items': result} if isinstance(result, list) else result)
        return h._error(404, '调研操作不存在。')
    except ResearchError as e:
        return h._error(e.status, str(e))
    except (ValueError, TypeError, KeyError, RecursionError):
        return h._error(422, '调研内容或请求无效。')
    except (sqlite3.Error, OSError):
        return h._error(503, '调研存储暂不可用，请保留本机副本后重试。')
