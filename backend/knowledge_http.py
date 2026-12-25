"""Same-origin HTTP entry for the department knowledge base."""
from __future__ import annotations

import json
import logging
import re
import sqlite3
import time
from urllib.parse import parse_qs

from competitiveness import CompetitivenessStore
from knowledge import KnowledgeError, KnowledgeStore
import knowledge_ai
from knowledge_ledger import sync_competitiveness_profiles

PREFIX = "/platform/knowledge"
ID_RE = re.compile(r"^[a-f0-9]{32}$")
_LOG = logging.getLogger(__name__)


def _drain(server):
    """Retry approved-final knowledge ingestion left in the business outbox."""
    now = time.monotonic()
    with server.template_lock:
        if now - getattr(server, "_kb_outbox_checked", 0.0) < 5.0:
            return
        server._kb_outbox_checked = now
    try:
        from knowledge_ingest import drain_outbox
        drain_outbox(server.settings.data)
    except Exception:
        _LOG.exception("knowledge outbox drain failed")


def _store(h):
    with h.server.template_lock:
        if not hasattr(h.server, "knowledge_store"):
            h.server.knowledge_store = KnowledgeStore(h.server.settings.data)
    return h.server.knowledge_store


def _ledger_store(h):
    with h.server.template_lock:
        if not hasattr(h.server, "competitiveness_store"):
            h.server.competitiveness_store = CompetitivenessStore(h.server.settings.data)
    return h.server.competitiveness_store


def _json_body(h, limit=1024 * 1024):
    ctype = h.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
    if ctype != "application/json":
        raise KnowledgeError("请使用 JSON 提交。", 415)
    raw = h.rfile.read(h._length(limit))
    try:
        body = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise KnowledgeError("请求内容不是有效 JSON。", 422)
    if not isinstance(body, dict):
        raise KnowledgeError("请求内容须为对象。", 422)
    return body


def _arg(query, key, default=""):
    value = query.get(key, [default])[0] or default
    return value.strip() if isinstance(value, str) else value


def handle(h, parsed, cookie):
    current = h.server.identity.current(cookie)
    if not current:
        return h._error(401, "请登录平台。")
    if current.get("must_change_password"):
        return h._error(403, "请先修改初始密码再使用知识库。")
    store = _store(h)
    _drain(h.server)
    parts = [p for p in parsed.path[len(PREFIX):].strip("/").split("/") if p]
    read = h.command in ("GET", "HEAD")
    query = parse_qs(parsed.query)
    try:
        if parts in (["meta"], ["spaces"]) and read:
            return h._json(200, store.meta(current))

        if parts == ["documents"] and read:
            return h._json(200, store.list_documents(
                current,
                space=_arg(query, "space"),
                q=_arg(query, "q"),
                doc_type=_arg(query, "type"),
                limit=_arg(query, "limit", "50"),
                offset=_arg(query, "offset", "0"),
                include_pending=_arg(query, "pending") in ("1", "true"),
                status=_arg(query, "status"),
            ))

        if parts == ["documents"] and h.command == "POST":
            return h._json(201, store.create_document(current, _json_body(h)))

        if len(parts) == 2 and parts[0] == "documents" and read:
            if not ID_RE.fullmatch(parts[1]):
                raise KnowledgeError("文档不存在或不可访问。", 404)
            return h._json(200, store.get_document(current, parts[1]))

        if len(parts) == 4 and parts[0] == "documents" and parts[2] == "versions" and read:
            if not ID_RE.fullmatch(parts[1]):
                raise KnowledgeError("文档不存在或不可访问。", 404)
            return h._json(200, store.get_version(current, parts[1], parts[3]))

        if len(parts) == 3 and parts[0] == "documents" and h.command == "POST":
            if not ID_RE.fullmatch(parts[1]):
                raise KnowledgeError("文档不存在或不可访问。", 404)
            if parts[2] == "publish":
                return h._json(200, store.publish_document(current, parts[1]))
            if parts[2] == "archive":
                return h._json(200, store.archive_document(current, parts[1]))
            raise KnowledgeError("知识库操作不存在。", 404)

        if len(parts) == 3 and parts[0] == "spaces" and parts[2] == "members":
            if read:
                return h._json(200, store.members(current, parts[1]))
            if h.command == "POST":
                return h._json(200, store.set_member(current, parts[1], _json_body(h)))
            raise KnowledgeError("白名单仅支持读取或保存。", 405)

        if parts in (["ai", "qa"], ["ai", "plan"]) and h.command == "POST":
            return h._json(202, knowledge_ai.submit(store, current, parts[1], _json_body(h)))

        if parts == ["ai", "tasks"] and read:
            return h._json(200, knowledge_ai.list_tasks(store, current, _arg(query, "limit", "20")))

        if len(parts) == 3 and parts[:2] == ["ai", "tasks"] and read:
            return h._json(200, knowledge_ai.get_task(store, current, parts[2]))

        if len(parts) == 4 and parts[:2] == ["ai", "tasks"] and parts[3] == "draft" and h.command == "POST":
            return h._json(201, knowledge_ai.create_draft(store, current, parts[2], _json_body(h)))

        if parts == ["competitiveness", "sync"] and h.command == "POST":
            return h._json(200, sync_competitiveness_profiles(store, _ledger_store(h), current))

        if parts == ["audit"] and read:
            return h._json(200, store.audit(current, _arg(query, "limit", "100")))

        if read:
            raise KnowledgeError("知识库接口不存在。", 404)
        raise KnowledgeError("知识库接口不存在。", 404)
    except KnowledgeError as error:
        return h._error(error.status, str(error))
    except (sqlite3.Error, OSError):
        return h._error(503, "知识库存储暂不可用，请稍后重试。")
