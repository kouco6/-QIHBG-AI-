"""Same-origin HTTP router for independent Planning Center (企划中心) endpoints."""
import json
import os
import secrets
import sqlite3
from urllib.parse import parse_qs, quote, unquote

from planning_center import LOCK as PC_LOCK, PREFIX, PlanningCenter, PlanningCenterError
from planning_handoff import (
    HandoffError,
    apply_receipt,
    get_handoff,
    list_pnd_packages,
    repush_handoff,
    save_handoff,
)
from planning_center_template import PRESETS
from planning_directory_templates import PlanningDirectoryTemplates

PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
ZIP_MIME = 'application/zip'


def _pnd_actor(h):
    expected = os.environ.get('QIHBG_PND_TOKEN', '').strip()
    provided = (h.headers.get('X-PND-Token') or '').strip()
    if expected:
        if provided and secrets.compare_digest(expected, provided):
            return (h.headers.get('X-PND-Actor') or 'PND').strip()[:120] or 'PND'
        return None
    account = h.server.identity.current(h._token())
    if (
        account
        and account.get('role') == 'admin'
        and not account.get('must_change_password')
        and 'bg' in account.get('modules', [])
    ):
        return account.get('name') or 'admin'
    return None


def _handle_pnd(h, parts, query, read):
    actor = _pnd_actor(h)
    if not actor:
        return h._error(401, 'PND 接口凭据无效。')
    try:
        data = h.server.settings.data
        if parts == ['pnd', 'handoffs'] and read:
            status = (query.get('status') or ['pending'])[0]
            if status not in ('pending', 'rejected', 'all'):
                return h._error(422, 'status 只能是 pending / rejected / all。')
            try:
                limit = int((query.get('limit') or ['100'])[0])
            except ValueError:
                return h._error(422, 'limit 格式无效。')
            return h._json(200, list_pnd_packages(data, status=status, limit=limit))
        if len(parts) == 4 and parts[0] == 'pnd' and parts[1] == 'handoffs' and parts[3] == 'receipts' and h.command == 'POST':
            try:
                body = json.loads(h.rfile.read(h._length(16 * 1024 * 1024)) or b'{}')
            except (ValueError, UnicodeDecodeError):
                return h._error(422, '请求内容格式无效。')
            return h._json(200, apply_receipt(data, parts[2], body, actor))
        return h._error(404, 'PND 接口不存在。')
    except HandoffError as err:
        return h._error(err.status, str(err))
    except sqlite3.Error:
        return h._error(503, '交接包存储暂不可用，请重试。')
    except Exception:
        return h._error(500, 'PND 接口处理请求时发生内部异常，请重试。')


def handle(h, parsed, cookie):
    parts_pre = [p for p in parsed.path[len(PREFIX):].strip('/').split('/') if p]
    if parts_pre[:1] == ['pnd']:
        return _handle_pnd(
            h,
            parts_pre,
            parse_qs(parsed.query),
            h.command in ('GET', 'HEAD'),
        )
    account = h.server.identity.current(cookie)
    if not account:
        return h._error(401, '请登录平台。')
    if account['must_change_password'] or 'bg' not in account['modules']:
        return h._error(403, '当前账号没有企划模块权限。')
    management = getattr(h, '_data_control_scope', None)
    if management:
        account = {**account, 'id': management['owner'], 'role': 'user'}

    try:
        with h.server.template_lock:
            if not hasattr(h.server, 'planning_center'):
                h.server.planning_center = PlanningCenter(h.server.settings.data)
        store = h.server.planning_center
        parts = [p for p in parsed.path[len(PREFIX):].strip('/').split('/') if p]
        read = h.command in ('GET', 'HEAD')
        query = parse_qs(parsed.query)

        # Binary uploads & downloads first
        if parts == ['packs', 'unpack'] and h.command == 'POST':
            payload = h.rfile.read(h._length(200 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['uploaded.pptx'])[0])
            scope = query.get('scope', ['personal'])[0]
            strip_fonts = query.get('stripFonts', ['1'])[0] != '0'
            section_code = query.get('sectionCode', [''])[0]
            layout_type = query.get('layoutType', [''])[0]
            return h._json(201, store.unpack_pptx(
                account, fname, payload, scope=scope, strip_fonts=strip_fonts,
                section_code=section_code, layout_type=layout_type,
            ))

        if parts == ['layouts', 'inspect-pptx'] and h.command == 'POST':
            payload = h.rfile.read(h._length(200 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['uploaded.pptx'])[0])
            return h._json(201, store.inspect_pptx_for_layouts(account, fname, payload))

        if parts == ['layouts', 'import-pptx'] and h.command == 'POST':
            payload = h.rfile.read(h._length(200 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['slide.pptx'])[0])
            scope = query.get('scope', ['personal'])[0]
            section_code = query.get('sectionCode', [''])[0]
            layout_type = query.get('layoutType', [''])[0]
            return h._json(201, store.import_single_pptx_layout(
                account, fname, payload, scope=scope, section_code=section_code, layout_type=layout_type
            ))

        if parts == ['layouts', 'import-zip'] and h.command == 'POST':
            payload = h.rfile.read(h._length(150 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['layout.pc-layout.zip'])[0])
            scope = query.get('scope', ['personal'])[0]
            section_code = query.get('sectionCode', [''])[0]
            return h._json(201, store.import_layout_zip(account, fname, payload, scope=scope, section_code=section_code))

        if parts == ['layouts', 'import-smart'] and h.command == 'POST':
            payload = h.rfile.read(h._length(4 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['smart-layout.json'])[0])
            scope = query.get('scope', ['personal'])[0]
            section_code = query.get('sectionCode', [''])[0]
            return h._json(201, store.import_smart_layout_json(account, fname, payload, scope=scope, section_code=section_code))

        # 3-Zone Chrome Assets (Background images + Extracted PPTX top header bars)
        if parts == ['chrome', 'upload-background'] and h.command == 'POST':
            payload = h.rfile.read(h._length(16 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['background.png'])[0])
            scope = query.get('scope', ['personal'])[0]
            name = unquote(query.get('name', [''])[0])
            return h._json(201, store.upload_background_image(account, fname, payload, scope=scope, name=name))

        if parts == ['chrome', 'extract-header'] and h.command == 'POST':
            payload = h.rfile.read(h._length(200 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['header-source.pptx'])[0])
            scope = query.get('scope', ['personal'])[0]
            name = unquote(query.get('name', [''])[0])
            slide_no = int(query.get('slideNo', ['1'])[0] or 1)
            return h._json(201, store.extract_header_pptx(account, fname, payload, scope=scope, name=name, slide_no=slide_no))

        if len(parts) == 3 and parts[0] == 'chrome' and parts[2] == 'media' and read:
            item = store.get_chrome_media(account, parts[1])
            h._headers(200, item['mime'], len(item['payload']), (('Cache-Control', 'private, max-age=300'),))
            if h.command != 'HEAD':
                h.wfile.write(item['payload'])
            return

        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'scene' and read:
            return h._json(200, store.get_layout_scene(account, parts[1]))

        if len(parts) == 4 and parts[0] == 'layouts' and parts[2] == 'media' and read:
            item = store.get_layout_media(account, parts[1], parts[3])
            h._headers(200, item['mime'], len(item['payload']), (('Cache-Control', 'private, max-age=600'),))
            if h.command != 'HEAD':
                h.wfile.write(item['payload'])
            return

        if len(parts) == 4 and parts[0] == 'layouts' and parts[2] == 'elastic-asset' and read:
            item = store.get_layout_elastic_asset(
                account,
                parts[1],
                unquote(parts[3]),
                tint=query.get('tint', [''])[0],
                accent2=query.get('accent2', [''])[0],
                dark=query.get('dark', [''])[0],
            )
            h._headers(200, item['mime'], len(item['payload']), (('Cache-Control', 'private, max-age=300'),))
            if h.command != 'HEAD':
                h.wfile.write(item['payload'])
            return

        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'elastic-asset' and h.command == 'POST':
            payload = h.rfile.read(h._length(8 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['asset.png'])[0])
            return h._json(201, store.upload_layout_elastic_asset(account, parts[1], fname, payload))

        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'preview':
            if read:
                item = store.get_layout_preview(account, parts[1])
                h._headers(200, item['mime'], len(item['payload']), (('Cache-Control', 'private, max-age=300'),))
                if h.command != 'HEAD':
                    h.wfile.write(item['payload'])
                return
            if h.command == 'POST':
                payload = h.rfile.read(h._length(8 * 1024 * 1024))
                fname = unquote(h.headers.get('X-Filename') or 'preview.png')
                return h._json(200, store.upload_layout_preview(account, parts[1], fname, payload))

        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'export-zip' and read:
            item = store.export_layout_zip(account, parts[1])
            headers = (('Content-Disposition', "attachment; filename*=UTF-8''" + quote(item['filename'], safe='')),)
            h._headers(200, ZIP_MIME, len(item['payload']), headers)
            if h.command != 'HEAD':
                h.wfile.write(item['payload'])
            return

        if len(parts) == 3 and parts[0] == 'projects' and parts[2] == 'media' and h.command == 'POST':
            payload = h.rfile.read(h._length(12 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or 'image.png')
            return h._json(201, store.upload_project_media(account, parts[1], fname, payload))

        if len(parts) == 4 and parts[0] == 'projects' and parts[2] == 'media' and read:
            item = store.get_project_media(
                account,
                parts[1],
                parts[3],
                tint=query.get('tint', [''])[0],
                accent2=query.get('accent2', [''])[0],
                dark=query.get('dark', [''])[0],
            )
            h._headers(200, item['mime'], len(item['payload']), (('Cache-Control', 'private, max-age=300'),))
            if h.command != 'HEAD':
                h.wfile.write(item['payload'])
            return

        if len(parts) == 4 and parts[0] == 'projects' and parts[2] == 'exports' and parts[3] == 'upload-final' and h.command == 'POST':
            payload = h.rfile.read(h._length(200 * 1024 * 1024))
            fname = unquote(h.headers.get('X-Filename') or query.get('filename', ['wps-final.pptx'])[0])
            note = unquote(h.headers.get('X-Note') or query.get('note', [''])[0])
            return h._json(201, store.upload_final_pptx(account, parts[1], fname, payload, note=note))

        if len(parts) == 5 and parts[0] == 'projects' and parts[2] == 'exports' and parts[4] == 'download' and read:
            item = store.get_export_file(account, parts[1], parts[3])
            mime = item.get('mime') or PPTX_MIME
            disp = 'inline' if mime == 'application/pdf' and query.get('inline') == ['1'] else 'attachment'
            headers = (
                ('Content-Disposition', f"{disp}; filename*=UTF-8''" + quote(item['filename'], safe='')),
                ('Content-Security-Policy', "sandbox; default-src 'none'"),
            )
            h._headers(200, mime, len(item['payload']), headers)
            if h.command != 'HEAD':
                h.wfile.write(item['payload'])
            return

        body = {} if read else json.loads(h.rfile.read(h._length(16 * 1024 * 1024)) or b'{}')
        if not isinstance(body, dict):
            raise PlanningCenterError('请求须为 JSON 对象。', 422)

        # Directory templates (managed in 模版管理 → 企划模版), dynamic section catalog & owned research listing
        if parts == ['meta'] and read:
            with h.server.template_lock:
                if not hasattr(h.server, 'planning_directory_templates'):
                    h.server.planning_directory_templates = PlanningDirectoryTemplates(h.server.settings.data, PC_LOCK)
            dir_templates = h.server.planning_directory_templates.listing(account['role'] == 'admin', selectable_only=True)['items']
            dynamic_presets = [
                {
                    'id': item['id'],
                    'name': f"{item['name']}" + ('（默认）' if item['isDefault'] else ''),
                    'description': item['description'] or f"共 {item['chapterCount']} 章 · 默认纳入 {item['enabledCount']}/{item['sectionCount']} 页",
                    'version': item['activeVersion'],
                    'isDefault': item['isDefault'],
                    'sectionCount': item['sectionCount'],
                    'enabledCount': item['enabledCount'],
                    'chapterCount': item['chapterCount'],
                }
                for item in dir_templates
            ]
            dynamic_presets.append(PRESETS['blank'])
            return h._json(200, {
                'presets': dynamic_presets,
                'directoryTemplates': dir_templates,
                'sectionCatalog': store.get_dynamic_section_catalog(),
                'sectionDefaults': store.get_section_defaults(account),
                'sectionOrders': store.get_section_orders(account),
                'researchProjects': store.list_owned_research(account),
                'canManageSharedPacks': account['role'] == 'admin',
            })

        # Color Theme Packs
        if parts == ['packs'] and read:
            include_layouts = query.get('includeLayouts') == ['1']
            return h._json(200, {'items': store.list_packs(account, include_layouts=include_layouts)})
        if parts == ['packs', 'create-color'] and h.command == 'POST':
            return h._json(201, store.create_color_pack(account, body))
        if len(parts) == 2 and parts[0] == 'packs' and read:
            return h._json(200, store.get_pack(account, parts[1]))
        if len(parts) == 3 and parts[0] == 'packs' and parts[2] == 'configure' and h.command == 'POST':
            return h._json(200, store.configure_pack(account, parts[1], body))
        if len(parts) == 3 and parts[0] == 'packs' and parts[2] in ('activate', 'draft', 'archive', 'delete') and h.command == 'POST':
            return h._json(200, store.manage_pack(account, parts[1], parts[2], body.get('revision')))

        # Independent Single-Page Layouts
        if parts == ['layouts'] and read:
            return h._json(200, {
                'items': store.list_layouts(
                    account,
                    section_code=query.get('sectionCode', [''])[0],
                    status=query.get('status', [''])[0],
                    scope=query.get('scope', [''])[0],
                ),
                'sectionDefaults': store.get_section_defaults(account),
                'sectionOrders': store.get_section_orders(account),
            })
        if parts == ['layouts', 'section-manage'] and h.command == 'POST':
            return h._json(200, store.manage_section_layouts(account, body))
        if parts == ['layouts', 'extract-from-staging'] and h.command == 'POST':
            return h._json(201, store.extract_layouts_from_staging(account, body))
        if parts == ['layouts', 'create-smart'] and h.command == 'POST':
            return h._json(201, store.create_smart_layout(account, body))
        if len(parts) == 2 and parts[0] == 'layouts' and read:
            return h._json(200, store.get_layout(account, parts[1]))
        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'configure' and h.command == 'POST':
            return h._json(200, store.configure_layout(account, parts[1], body))
        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'duplicate' and h.command == 'POST':
            return h._json(201, store.duplicate_layout(account, parts[1], body))
        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'calibrate-apply' and h.command == 'POST':
            return h._json(200, store.calibrate_layout_apply(account, parts[1], body))
        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] == 'reset-original' and h.command == 'POST':
            return h._json(200, store.reset_layout_original(account, parts[1], body.get('revision')))
        if len(parts) == 3 and parts[0] == 'layouts' and parts[2] in ('activate', 'draft', 'archive', 'delete') and h.command == 'POST':
            return h._json(200, store.manage_layout(account, parts[1], parts[2], body.get('revision')))

        # 3-Zone Chrome Assets (Backgrounds & Top Header Bars)
        if parts == ['chrome'] and read:
            return h._json(200, {
                'items': store.list_chrome_assets(
                    account,
                    kind=query.get('kind', [''])[0],
                    status=query.get('status', [''])[0],
                ),
            })
        if len(parts) == 3 and parts[0] == 'chrome' and parts[2] == 'configure' and h.command == 'POST':
            return h._json(200, store.configure_chrome_asset(account, parts[1], body))
        if len(parts) == 3 and parts[0] == 'chrome' and parts[2] in ('activate', 'draft', 'archive', 'delete') and h.command == 'POST':
            return h._json(200, store.manage_chrome_asset(account, parts[1], parts[2], body.get('revision')))

        # Projects
        if parts == ['projects']:
            if read:
                if query.get('managed') == ['1']:
                    return h._json(200, {'items': store.list_managed_projects(account)})
                archived = query.get('archived') == ['1']
                return h._json(200, {'items': store.list_projects(account, archived=archived)})
            if h.command == 'POST':
                return h._json(201, store.create_project(account, body))

        if len(parts) >= 2 and parts[0] == 'projects':
            pid = parts[1]
            if len(parts) == 3 and parts[2] == 'handoff' and read:
                store.get_project(account, pid)
                return h._json(200, get_handoff(h.server.settings.data, account['id'], pid))
            if len(parts) == 4 and parts[2] == 'handoff' and parts[3] == 'save' and h.command == 'POST':
                store.get_project(account, pid)
                return h._json(200, save_handoff(h.server.settings.data, account['id'], pid, body))
            if len(parts) == 4 and parts[2] == 'handoff' and parts[3] == 'repush' and h.command == 'POST':
                store.get_project(account, pid)
                return h._json(200, repush_handoff(h.server.settings.data, account['id'], pid))
            if len(parts) == 2 and read:
                return h._json(200, store.get_project(account, pid))
            if parts[2:] == ['manage'] and h.command == 'POST':
                return h._json(200, store.manage_project(account, pid, body))
            if parts[2:] == ['sections'] and h.command == 'POST':
                return h._json(200, store.mutate_sections(account, pid, body))
            if len(parts) == 4 and parts[2] == 'sections' and h.command == 'POST':
                return h._json(200, store.save_section(account, pid, parts[3], body))
            if len(parts) == 5 and parts[2] == 'sections' and parts[4] == 'convert-to-freeform' and h.command == 'POST':
                return h._json(201, store.convert_section_to_freeform(account, pid, parts[3]))
            if len(parts) == 5 and parts[2] == 'sections' and parts[4] == 'split-continuation' and h.command == 'POST':
                return h._json(201, store.split_section_continuation(account, pid, parts[3], body))
            if parts[2:] == ['research-snippets'] and read:
                return h._json(200, store.research_snippets(account, pid))
            if parts[2:] == ['export-pptx'] and h.command == 'POST':
                return h._json(201, store.export_pptx(account, pid, body))

        return h._error(404, '企划中心接口不存在。')
    except HandoffError as err:
        return h._error(err.status, str(err))
    except PlanningCenterError as err:
        return h._error(err.status, str(err))
    except (ValueError, TypeError, KeyError):
        return h._error(422, '请求内容格式无效。')
    except (sqlite3.Error, OSError):
        return h._error(503, '企划中心存储暂不可用，请重试。')
    except Exception:
        return h._error(500, '企划中心处理请求时发生内部异常，请重试。')
