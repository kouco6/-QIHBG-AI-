"""AI 能力资源库的 HTTP 入口。

与 reviews_http / exhibitions 同构：身份每次请求实时从平台 identity 校验，
owner 由平台 account id 提供；不引入第二套登录态，也不接受上传的登录参数。

本批（P1 扩展）新增：
- 工具包 500MB 分片上传：/upload/init|chunk|status|merge（流式落盘，不整包进内存）；
- 工作台更新包分发（**平台内唯一一套协议**）：
    GET  /update/latest?channel&current          公开只读，返回元数据 + HMAC 签名下载链接
    GET  /update/download/<version>?channel&exp&sig   验签后流式下载（下架/过期/篡改即失效）
    GET  /update/list                            仅 admin
    POST /update/toggle|delete                   仅 admin
  导入复用分片通道：POST /upload/merge 时 target=update（仅 admin），
  与工具包共用同一条上传链路，不再另立 gateway.json 静态清单或第二套导入协议。
"""
import json
import os
import re
import sqlite3
import time
from urllib.parse import parse_qs, quote

import hub_store as hs
from hub_store import HubStore, HubError

PREFIX = "/platform/hub"
NAME_RE = re.compile(r"^[a-z][a-z0-9-]{2,49}$")
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")

# 分片单片上限：8MB 切片 + 富余，防止单片把内存吃满
CHUNK_REQ_MAX = 9 * 1024 * 1024
READ_BLK = 65536


def _store(h):
    with h.server.template_lock:
        if not hasattr(h.server, "hub_store"):
            h.server.hub_store = HubStore(h.server.settings.data)
    return h.server.hub_store


def _is_admin(current):
    return bool(current) and current.get("role") == "admin"

def _as_int(value, default=0):
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return default


def _require_admin(current):
    """管理类操作统一门禁：必须是完成改密的管理员。"""
    if not _is_admin(current) or current.get("must_change_password"):
        raise HubError("仅管理员可执行此操作", 403)

def _require_reviewer(store, current):
    """发布审核门禁：管理员或被任命的审核员（均须完成改密）。"""
    if current.get("must_change_password") or not store.can_review(current):
        raise HubError("仅管理员或审核员可执行此操作", 403)


def _json_body(h, limit=64 * 1024):
    ctype = h.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
    if ctype != "application/json":
        raise HubError("请使用 JSON 提交", 415)
    raw = h.rfile.read(h._length(limit))
    try:
        body = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise HubError("请求内容不是有效 JSON", 422)
    if not isinstance(body, dict):
        raise HubError("请求内容须为对象", 422)
    return body


def _stream_to(h, dst, limit):
    """把请求体流式写入目标文件（含 .tmp + os.replace 原子替换）。

    大包绝不整包读进内存：分块读、分块写，服务器内存恒定。
    """
    length = h._length(limit)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + ".tmp"
    try:
        with open(tmp, "wb") as fh:
            remaining = length
            while remaining > 0:
                blk = h.rfile.read(min(remaining, READ_BLK))
                if not blk:
                    raise HubError("请求中途断开", 400)
                fh.write(blk)
                remaining -= len(blk)
        os.replace(tmp, dst)
    except Exception:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
        raise
    return os.path.getsize(dst)


def _send_file(h, path, filename, mime="application/octet-stream"):
    size = os.path.getsize(path)
    h._headers(200, mime, size, (
        ("Content-Disposition", "attachment; filename*=UTF-8''" + quote(filename, safe="")),
        ("Cache-Control", "no-store"),
    ))
    if h.command != "HEAD":
        with open(path, "rb") as fh:
            while chunk := fh.read(READ_BLK):
                h.wfile.write(chunk)


def handle(h, parsed, cookie):
    current = h.server.identity.current(cookie)
    # 更新检查/下载是客户端分发协议，允许无登录态（靠签名链接保护）；
    # 其余接口仍要求平台登录且完成改密。
    path_part = parsed.path[len(PREFIX):].strip("/").split("/")
    public = (h.command in ("GET", "HEAD")
              and (path_part == ["update", "latest"]
                   or (len(path_part) == 3 and path_part[:2] == ["update", "download"])))
    if not public:
        if not current:
            return h._error(401, "请登录平台。")
        if current["must_change_password"]:
            return h._error(403, "请先修改初始密码再使用能力资源库。")
    store = _store(h)
    parts = path_part
    read = h.command in ("GET", "HEAD")
    query = parse_qs(parsed.query)

    def arg(key, default=""):
        v = (query.get(key, [default])[0] or default)
        return v.strip() if isinstance(v, str) else v

    try:
        # ---------------- 资源广场（P0/P1 最小闭环，保持既有行为）----------------
        if parts == [""] and read:
            return h._json(200, {"items": store.listing(
                current or {"id": "", "role": ""},
                q=arg("q"), category=arg("category"), sort=arg("sort", "new"), atype=arg("type"),
            )})

        if parts == ["upload"] and h.command == "POST":
            ctype = h.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            if ctype not in ("application/zip", "application/octet-stream"):
                return h._error(415, "请上传 zip 包。")
            raw = h.rfile.read(h._length(hs.MAX_UPLOAD_MB * 1024 * 1024 + 1024))
            hint = {}
            if arg("name"):
                hint["name"] = arg("name")
            if arg("version"):
                hint["version"] = arg("version")
            if arg("changelog"):
                hint["changelog"] = arg("changelog")
            result, errors = store.import_package(raw, current, meta_hint=hint or None)
            if errors:
                return h._json(400, {"ok": False, "errors": errors})
            return h._json(200, {"ok": True, "package": result, "info": result.get("_info", {})})

        if len(parts) == 2 and parts[0] == "package" and read:
            return h._json(200, store.detail(current, parts[1]))

        if parts == ["package", "edit"] and h.command == "POST":
            body = _json_body(h)
            target = str(body.get("name") or "").strip()
            if not target:
                raise HubError("缺少资源名称", 422)
            meta = {k: v for k, v in body.items() if k != "name"}
            return h._json(200, {"ok": True, "package": store.package_edit(current, target, meta)})

        if len(parts) in (2, 3) and parts[0] == "download" and read:
            path, filename = store.download(current, parts[1], parts[2] if len(parts) == 3 else None)
            mime = "application/zip" if filename.lower().endswith(".zip") else "application/octet-stream"
            return _send_file(h, path, filename, mime)

        if parts == ["session"] and read:
            return h._json(200, {
                "id": current["id"], "name": current["name"], "role": current["role"],
                "is_admin": _is_admin(current),
                "can_review": _is_admin(current) or store.can_review(current),
            })

        # ---------------- 工具包 / 更新包共用分片上传通道 ----------------
        # upload_id 形如 <account_id>_<hex>：前缀绑定平台身份，天然防越权与路径穿越。
        if parts == ["upload", "init"] and h.command == "POST":
            return h._json(200, {"ok": True, "upload_id": store.chunk_init(current)})

        if parts == ["upload", "status"] and read:
            uid = arg("upload_id")
            return h._json(200, {"ok": True, "received": store.chunk_received(uid, current)})

        if parts == ["upload", "chunk"] and h.command == "POST":
            uid, index_raw = arg("upload_id"), arg("index", "-1")
            try:
                index = int(index_raw)
            except (TypeError, ValueError):
                raise HubError("分片序号无效", 400)
            dst = store.chunk_target(uid, index, current)
            size = _stream_to(h, dst, CHUNK_REQ_MAX)
            return h._json(200, {"ok": True, "index": index, "size": size})

        if parts == ["upload", "merge"] and h.command == "POST":
            body = _json_body(h)
            uid = str(body.get("upload_id") or "").strip()
            try:
                total = int(body.get("total") or 0)
            except (TypeError, ValueError):
                total = 0
            target = str(body.get("target") or "tool").strip().lower()
            filename = str(body.get("filename") or "")
            meta = body.get("meta") if isinstance(body.get("meta"), dict) else {}
            meta = dict(meta)
            if target == "update":
                _require_admin(current)      # 更新包导入仅管理员
            elif target != "tool":
                raise HubError("未知上传目标", 400)
            tmp = store.chunk_merge(uid, total, current)
            try:
                if target == "update":
                    meta["filename"] = filename
                    result, errors = store.update_import(tmp, current, meta)
                    payload = {"ok": not errors, "update": result, "errors": errors}
                else:
                    meta.setdefault("file_ext", hs.tool_ext(filename))
                    result, errors = store.import_package(
                        None, current, asset_type="tool", meta=meta, raw_path=tmp)
                    payload = {"ok": not errors, "package": result,
                               "info": (result or {}).get("_info", {}), "errors": errors}
            finally:
                if os.path.exists(tmp):
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
            if not errors:
                store.chunk_cleanup(uid, current)   # 入库成功才回收分片
            return h._json(200 if not errors else 400, payload)

        # ---------------- 工作台更新包分发（平台内唯一一套协议）----------------
        # 一份响应同时兼容 V2.1 工作台客户端（data 结构）与调度中心 manifest 契约：
        #   version / url(download_url) / sha256 / size / notes / publishedAt /
        #   minVersion / forceUpdate / channel / needUpdate
        if parts == ["update", "latest"] and read:
            channel = (arg("channel", hs.APP_UPDATE_DEFAULT_CHANNEL) or "").lower()
            if channel not in hs.APP_UPDATE_CHANNELS:
                return h._json(400, {"ok": False, "error": "未知更新通道：%s" % channel})
            row = store.update_latest_row(channel)
            if not row:
                return h._json(404, {"ok": False, "channel": channel,
                                     "error": "该通道暂无可用更新"})
            cur_ver = arg("current")
            cur_key = hs.parse_update_version(cur_ver)
            latest_key = hs.parse_update_version(row["version"])
            need = True if cur_key is None else latest_key > cur_key
            exp = int(time.time()) + hs.APP_UPDATE_URL_TTL
            sig = store.update_sign(row["version"], channel, exp)
            # 内网平台无 APPLICATION_ROOT 挂载歧义，直接用请求 Host 拼同一前缀下的绝对地址
            host = h.headers.get("Host") or ("127.0.0.1:%d" % h.server.server_port)
            download_path = ("%s/update/download/%s?channel=%s&exp=%d&sig=%s"
                             % (PREFIX, quote(row["version"], safe=""), channel, exp, sig))
            data = {
                "version": row["version"], "channel": channel,
                "need_update": need, "needUpdate": need,
                "force_update": bool(row["force_update"]), "forceUpdate": bool(row["force_update"]),
                "min_version": row["min_version"] or "", "minVersion": row["min_version"] or "",
                "notes": row["notes"] or "", "file_name": row["file_name"],
                "file_size": row["file_size"], "size": row["file_size"],
                "sha256": row["sha256"], "published_at": row["created_at"],
                "publishedAt": row["created_at"], "current": cur_ver or None,
                "url": "http://" + host + download_path,
                "download_url": "http://" + host + download_path,
                "download_url_expires_at": exp,
            }
            return h._json(200, {"ok": True, "data": data})

        if len(parts) == 3 and parts[:2] == ["update", "download"] and read:
            version = parts[2]
            channel, sig = arg("channel"), arg("sig")
            try:
                exp = int(arg("exp", "0"))
            except (TypeError, ValueError):
                exp = 0
            path, filename = store.update_download(version, channel, exp, sig)
            return _send_file(h, path, filename)

        if parts == ["update", "list"] and read:
            _require_admin(current)
            return h._json(200, {"items": store.update_list()})

        if parts == ["update", "toggle"] and h.command == "POST":
            _require_admin(current)
            body = _json_body(h, 8192)
            try:
                rid = int(body.get("id") or 0)
            except (TypeError, ValueError):
                rid = 0
            state = store.update_toggle(rid)
            if state is None:
                raise HubError("更新包不存在", 404)
            return h._json(200, {"ok": True, "is_active": state,
                                 "message": "已%s" % ("上架" if state else "下架")})

        if parts == ["update", "delete"] and h.command == "POST":
            _require_admin(current)
            body = _json_body(h, 8192)
            try:
                rid = int(body.get("id") or 0)
            except (TypeError, ValueError):
                rid = 0
            row = store.update_delete(rid)
            if row is None:
                raise HubError("更新包不存在", 404)
            return h._json(200, {"ok": True, "deleted": row["version"]})


        # ---------------- 个人能力仓库 ----------------
        if parts == ["workspace"] and read:
            return h._json(200, {"items": store.workspace(
                current, q=arg("q"), category=arg("category"), status=arg("status"))})

        # ---------------- 发布审核（审核仅 admin）----------------
        if parts == ["publish", "request"] and h.command == "POST":
            body = _json_body(h)
            row = store.publish_request(current, str(body.get("name") or "").strip(), body)
            return h._json(200, {"ok": True, "request": row, "message": "发布申请已提交"})

        if parts == ["publish", "withdraw"] and h.command == "POST":
            body = _json_body(h)
            return h._json(200, store.publish_withdraw(current, str(body.get("name") or "").strip()))

        if parts == ["publish", "pending"] and read:
            _require_reviewer(store, current)
            return h._json(200, {"items": store.publish_pending(), "recent": store.publish_recent()})

        if parts == ["publish", "package"] and read:
            _require_reviewer(store, current)
            rid = _as_int(arg("rid"))
            if rid <= 0:
                raise HubError("缺少审核申请编号", 400)
            return h._json(200, store.publish_review_detail(rid, _as_int(arg("version_id")) if "version_id" in query else None))

        if parts == ["publish", "download"] and read:
            _require_reviewer(store, current)
            rid = _as_int(arg("rid"))
            if rid <= 0:
                raise HubError("缺少审核申请编号", 400)
            path, filename = store.publish_review_download(rid, _as_int(arg("version_id")) if "version_id" in query else None)
            mime = "application/zip" if filename.lower().endswith(".zip") else "application/octet-stream"
            return _send_file(h, path, filename, mime)

        if parts == ["publish", "review"] and h.command == "POST":
            _require_reviewer(store, current)
            body = _json_body(h)
            try:
                rid = int(_as_int(body.get("id")) or 0)
            except (TypeError, ValueError):
                rid = 0
            return h._json(200, store.publish_review(
                current, rid, str(body.get("action") or "").strip(), body.get("note") or "", body.get("version_id")))

        # ------- 审核员任命（仅 admin，账号本体来自平台 identity）-------
        if parts == ["reviewers"] and read:
            _require_admin(current)
            return h._json(200, {"items": store.reviewer_list()})

        if parts == ["reviewers", "appoint"] and h.command == "POST":
            _require_admin(current)
            body = _json_body(h)
            return h._json(200, {"ok": True, "reviewer": store.reviewer_appoint(
                current, body.get("account_id"), body.get("display_name") or "")})

        if parts == ["reviewers", "revoke"] and h.command == "POST":
            _require_admin(current)
            body = _json_body(h, 8192)
            return h._json(200, store.reviewer_revoke(current, body.get("account_id")))

        # ---------------- 站内消息 ----------------
        if parts == ["notifications"] and read:
            return h._json(200, store.notifications(
                current, box=arg("box", "all"), kind=arg("kind"),
                limit=arg("limit", "50"), offset=arg("offset", "0")))

        if parts == ["notifications", "read"] and h.command == "POST":
            body = _json_body(h, 8192)
            return h._json(200, store.notification_mark(current, _as_int(body.get("id"))))

        if parts == ["notifications", "read-all"] and h.command == "POST":
            return h._json(200, store.notification_mark(current, all=True))

        if parts == ["notifications", "delete"] and h.command == "POST":
            body = _json_body(h, 8192)
            return h._json(200, store.notification_delete(current, _as_int(body.get("id"))))

        # ---------------- 评论 / 点赞 ----------------
        if parts == ["comments"] and read:
            return h._json(200, store.social_detail(current, arg("name")))

        if parts == ["comments"] and h.command == "POST":
            body = _json_body(h)
            return h._json(200, {"ok": True, "comment": store.add_comment(
                current, str(body.get("name") or "").strip(), body.get("content") or "")})

        if parts == ["comments", "delete"] and h.command == "POST":
            body = _json_body(h, 8192)
            return h._json(200, store.delete_comment(current, _as_int(body.get("id"))))

        if parts == ["likes", "toggle"] and h.command == "POST":
            body = _json_body(h, 8192)
            return h._json(200, store.toggle_like(current, str(body.get("name") or "").strip()))

        # ---------------- 智能体记忆 ----------------
        if parts == ["memory", "profiles"] and read:
            return h._json(200, {"items": store.memory_profiles(current)})

        if parts == ["memory", "profiles"] and h.command == "POST":
            return h._json(200, {"ok": True, "profile": store.memory_profile_create(current, _json_body(h))})

        if parts == ["memory", "profiles", "edit"] and h.command == "POST":
            body = _json_body(h)
            return h._json(200, {"ok": True, "profile": store.memory_profile_update(
                current, _as_int(body.get("id")), body)})

        if parts == ["memory", "profiles", "delete"] and h.command == "POST":
            body = _json_body(h, 8192)
            return h._json(200, store.memory_profile_delete(current, _as_int(body.get("id"))))

        if parts == ["memory", "entries"] and read:
            return h._json(200, {"items": store.memory_entries(
                current, _as_int(arg("profile")), section=arg("section"), keyword=arg("keyword"))})

        if parts == ["memory", "entries", "add"] and h.command == "POST":
            body = _json_body(h)
            return h._json(200, {"ok": True, "entry": store.memory_entry_add(
                current, _as_int(body.get("profile")), body)})

        if parts == ["memory", "entries", "edit"] and h.command == "POST":
            body = _json_body(h)
            return h._json(200, {"ok": True, "entry": store.memory_entry_update(
                current, _as_int(body.get("profile")), _as_int(body.get("id")), body.get("content") or "")})

        if parts == ["memory", "entries", "delete"] and h.command == "POST":
            body = _json_body(h, 8192)
            return h._json(200, store.memory_entry_delete(
                current, _as_int(body.get("profile")), _as_int(body.get("id"))))

        # ------- 记忆批量导入 / 导出（本人记忆，按平台 account id 隔离）-------
        if parts == ["memory", "import"] and h.command == "POST":
            body = _json_body(h, hs.MEMORY_IMPORT_MAX_MB * hs.MB + 4096)
            pid = _as_int(body.get("profile"))
            items = body.get("items")
            warnings = []
            if not isinstance(items, list):
                items = []
                if body.get("text"):
                    items += store.parse_memory_text(body.get("text"), body.get("filename") or "")
            if not items and body.get("content"):
                items = store.parse_memory_text(body.get("content"), body.get("filename") or "")
            return h._json(200, store.memory_import(current, pid, items))

        if parts == ["memory", "import-zip"] and h.command == "POST":
            ctype = h.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            if ctype not in ("application/zip", "application/octet-stream"):
                raise HubError("请上传 zip 压缩包", 415)
            pid = _as_int(arg("profile"))
            raw = h.rfile.read(h._length(hs.MEMORY_IMPORT_MAX_MB * hs.MB + 1024))
            items, warnings = store.parse_memory_zip(raw)
            result = store.memory_import(current, pid, items) if items else {"ok": False, "imported": 0}
            result["warnings"] = warnings
            return h._json(200, result)

        if parts == ["memory", "export"] and read:
            return h._json(200, store.memory_export(current, _as_int(arg("profile"))))

        if parts == ["memory", "export-all"] and read:
            return h._json(200, store.memory_export_all(current))

        return h._error(404, "能力资源库接口不存在。")
    except HubError as error:
        return h._error(error.status, str(error))
    except (ValueError, TypeError):
        return h._error(422, "请求内容无效。")
    except (OSError, sqlite3.Error):
        return h._error(503, "能力资源库存储暂不可用，请保留修改后重试。")
