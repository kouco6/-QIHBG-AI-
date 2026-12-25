"""Same-origin HTTP router for the 12-dimension competitiveness ledger."""
from __future__ import annotations

import json
import logging
import os
import re
import secrets
import sqlite3
from urllib.parse import parse_qs

from competitiveness import CompetitivenessStore, LedgerError

PREFIX = "/platform/v2/competitiveness"
ID_RE = re.compile(r"^[a-f0-9]{32}$")
_LOG = logging.getLogger(__name__)


def _store(h):
    with h.server.template_lock:
        if not hasattr(h.server, "competitiveness_store"):
            h.server.competitiveness_store = CompetitivenessStore(h.server.settings.data)
    return h.server.competitiveness_store


def _json_body(h, limit=1024 * 1024):
    ctype = h.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
    if ctype != "application/json":
        raise LedgerError("请使用 JSON 提交。", 415)
    raw = h.rfile.read(h._length(limit))
    try:
        body = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise LedgerError("请求内容不是有效 JSON。", 422)
    if not isinstance(body, dict):
        raise LedgerError("请求内容须为对象。", 422)
    return body


def _arg(query, key, default=""):
    value = query.get(key, [default])[0] or default
    return value.strip() if isinstance(value, str) else value


def _pnd_actor(h):
    expected = os.environ.get("QIHBG_PND_TOKEN", "").strip()
    provided = (h.headers.get("X-PND-Token") or "").strip()
    if expected:
        if provided and secrets.compare_digest(expected, provided):
            return (h.headers.get("X-PND-Actor") or "PND").strip()[:120] or "PND"
        return None
    account = h.server.identity.current(h._token())
    if (
        account
        and account.get("role") == "admin"
        and not account.get("must_change_password")
        and "bg" in account.get("modules", [])
    ):
        return account.get("name") or "admin"
    return None


def _handle_pnd(h, parts, query, read):
    actor = _pnd_actor(h)
    if not actor:
        return h._error(401, "PND 接口凭据无效。")
    try:
        store = _store(h)
        if parts == ["pnd", "products"] and read:
            return h._json(200, store.pnd_products(_arg(query, "q")))
        if parts == ["pnd", "sync"] and h.command == "POST":
            return h._json(200, store.pnd_sync(_json_body(h), actor))
        if parts == ["pnd", "adoptions"] and read:
            return h._json(200, store.pnd_list_adoptions(
                _arg(query, "status", "pending"), _arg(query, "limit", "100"),
            ))
        if len(parts) == 4 and parts[:2] == ["pnd", "adoptions"] and parts[3] == "receipts" and h.command == "POST":
            if not ID_RE.fullmatch(parts[2]):
                raise LedgerError("待排期需求不存在或不可访问。", 404)
            return h._json(200, store.pnd_apply_receipt(parts[2], _json_body(h), actor))
        return h._error(404, "PND 台账接口不存在。")
    except LedgerError as error:
        return h._error(error.status, str(error))
    except sqlite3.Error:
        return h._error(503, "竞争力台账存储暂不可用，请稍后重试。")
    except Exception:
        _LOG.exception("competitiveness PND request failed")
        return h._error(500, "PND 台账接口处理请求时发生内部异常，请重试。")


def _ops_actor(h):
    expected = os.environ.get("QIHBG_OPS_TOKEN", "").strip()
    provided = (h.headers.get("X-OPS-Token") or "").strip()
    if expected:
        if provided and secrets.compare_digest(expected, provided):
            return (h.headers.get("X-OPS-Actor") or "OPS").strip()[:120] or "OPS"
        return None
    account = h.server.identity.current(h._token())
    if (
        account
        and account.get("role") == "admin"
        and not account.get("must_change_password")
        and "bg" in account.get("modules", [])
    ):
        return account.get("name") or "admin"
    return None


def _handle_ops(h, parts, query, read):
    actor = _ops_actor(h)
    if not actor:
        return h._error(401, "OPS 接口凭据无效。")
    try:
        store = _store(h)
        if parts == ["ops", "feedbacks", "sync"] and h.command == "POST":
            return h._json(200, store.ops_sync_feedbacks(actor, _json_body(h, 4 * 1024 * 1024)))
        if parts == ["ops", "feedbacks"] and read:
            return h._json(200, store.ops_list_feedbacks(
                _arg(query, "status", "decided"), _arg(query, "since"), _arg(query, "limit", "100"),
            ))
        if parts == ["ops", "ledger", "products"] and read:
            return h._json(200, store.ops_ledger_products(_arg(query, "q")))
        if len(parts) == 4 and parts[:3] == ["ops", "ledger", "products"] and read:
            if not ID_RE.fullmatch(parts[3]):
                raise LedgerError("产品台账不存在或不可访问。", 404)
            return h._json(200, store.ops_ledger_product(parts[3], _arg(query, "versionId")))
        return h._error(404, "OPS 台账接口不存在。")
    except LedgerError as error:
        return h._error(error.status, str(error))
    except sqlite3.Error:
        return h._error(503, "竞争力台账存储暂不可用，请稍后重试。")
    except Exception:
        _LOG.exception("competitiveness OPS request failed")
        return h._error(500, "OPS 台账接口处理请求时发生内部异常，请重试。")


def handle(h, parsed, cookie):
    parts = [p for p in parsed.path[len(PREFIX):].strip("/").split("/") if p]
    read = h.command in ("GET", "HEAD")
    query = parse_qs(parsed.query)
    if parts[:1] == ["pnd"]:
        return _handle_pnd(h, parts, query, read)
    if parts[:1] == ["ops"]:
        return _handle_ops(h, parts, query, read)
    account = h.server.identity.current(cookie)
    if not account:
        return h._error(401, "请登录平台。")
    if account.get("must_change_password"):
        return h._error(403, "请先修改初始密码再使用竞争力台账。")
    store = _store(h)
    try:
        if parts == ["meta"] and read:
            return h._json(200, store.meta(account))

        if parts == ["products"] and read:
            return h._json(200, store.list_products(account, _arg(query, "q"), _arg(query, "line")))

        if parts == ["products"] and h.command == "POST":
            return h._json(201, store.create_product(account, _json_body(h)))

        if len(parts) == 2 and parts[0] == "products" and read:
            if not ID_RE.fullmatch(parts[1]):
                raise LedgerError("产品台账不存在或不可访问。", 404)
            return h._json(200, store.get_product(account, parts[1], _arg(query, "versionId")))

        if len(parts) == 3 and parts[0] == "products" and parts[2] == "versions" and h.command == "POST":
            if not ID_RE.fullmatch(parts[1]):
                raise LedgerError("产品台账不存在或不可访问。", 404)
            return h._json(201, store.create_version(account, parts[1], _json_body(h)))

        if (
            len(parts) == 5
            and parts[0] == "products"
            and parts[2] == "versions"
            and parts[4] == "baseline"
            and h.command in ("PUT", "POST")
        ):
            if not ID_RE.fullmatch(parts[1]) or not ID_RE.fullmatch(parts[3]):
                raise LedgerError("产品版本不存在或不可访问。", 404)
            return h._json(200, store.save_baseline(account, parts[1], parts[3], _json_body(h)))

        if parts == ["scorecards"] and read:
            return h._json(200, store.list_scorecards(account))

        if (
            len(parts) == 5
            and parts[0] == "products"
            and parts[2] == "versions"
            and parts[4] == "scorecard"
            and h.command in ("PUT", "POST", "DELETE")
        ):
            if not ID_RE.fullmatch(parts[1]) or not ID_RE.fullmatch(parts[3]):
                raise LedgerError("产品版本不存在或不可访问。", 404)
            if h.command == "DELETE":
                return h._json(200, store.unbind_scorecard(account, parts[1], parts[3]))
            return h._json(200, store.bind_scorecard(account, parts[1], parts[3], _json_body(h)))

        if (
            len(parts) == 5
            and parts[0] == "products"
            and parts[2] == "versions"
            and parts[4] == "stage-facts"
            and h.command in ("PUT", "POST")
        ):
            if not ID_RE.fullmatch(parts[1]) or not ID_RE.fullmatch(parts[3]):
                raise LedgerError("产品版本不存在或不可访问。", 404)
            return h._json(200, store.save_stage_facts(account, parts[1], parts[3], _json_body(h)))

        if len(parts) == 3 and parts[0] == "products" and parts[2] == "feedbacks" and h.command == "POST":
            if not ID_RE.fullmatch(parts[1]):
                raise LedgerError("产品台账不存在或不可访问。", 404)
            return h._json(201, store.add_feedback(account, parts[1], _json_body(h)))

        if len(parts) == 3 and parts[0] == "feedbacks" and parts[2] == "review" and h.command == "POST":
            if not ID_RE.fullmatch(parts[1]):
                raise LedgerError("反馈不存在或不可访问。", 404)
            return h._json(200, store.review_feedback(account, parts[1], _json_body(h)))

        if parts == ["audit"] and read:
            return h._json(200, store.audit(
                account, _arg(query, "productId"), _arg(query, "limit", "100"),
            ))

        raise LedgerError("竞争力台账接口不存在。", 404)
    except LedgerError as error:
        return h._error(error.status, str(error))
    except (sqlite3.Error, OSError):
        return h._error(503, "竞争力台账存储暂不可用，请稍后重试。")
