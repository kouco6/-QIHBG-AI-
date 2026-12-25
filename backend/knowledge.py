"""Department knowledge base storage: spaces, ACL, approved-final ingest, search and audit.

SQLite is the single source of truth. Only approved final versions are published;
cost & pricing lives in an isolated restricted space with an explicit whitelist.
Administrators do not implicitly gain access to cost content.
"""
from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

COST_SPACE = "cost-pricing"
DEFAULT_SPACES = (
    ("product", "产品资料", "normal", "产品档案、PRD/需求规格、功能/性能/UI 设计、使用文档、规范模板"),
    ("competitor", "竞品情报", "normal", "竞品与龙头企业信息"),
    ("market", "市场资讯", "normal", "市场、行业、招投标资讯"),
    ("policy", "政策法规", "normal", "政策与法规"),
    ("planning", "企划沉淀", "normal", "规划、评审、复盘与企划终版沉淀"),
    (COST_SPACE, "成本与定价", "cost", "受限空间：成本、报价、毛利与定价数据"),
)

_NORMAL_SPACES = {key for key, _, kind, _ in DEFAULT_SPACES if kind == "normal"}
_SPACE_KINDS = {key: kind for key, _, kind, _ in DEFAULT_SPACES}
VALID_DOC_TYPES = {
    "document", "product_profile", "prd", "functional_design", "performance_design",
    "ui_design", "user_manual", "standard_template", "requirement_archive",
    "competitor_intel", "market_info", "policy", "planning_archive", "cost_pricing",
}

COST_KEYWORDS = ("成本", "bom", "报价", "毛利", "定价", "价格", "售价")


def _stamp():
    return datetime.now(timezone.utc).isoformat()


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _clean(value, label, limit, required=True):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise KnowledgeError(f"{label}格式无效。", 422)
    value = value.strip()
    if required and not value:
        raise KnowledgeError(f"请填写{label}。", 422)
    if len(value) > limit:
        raise KnowledgeError(f"{label}过长。", 422)
    return value


def route_space(*texts):
    """Route a research/planning section to a space; cost keywords win."""
    merged = " ".join(t for t in texts if isinstance(t, str)).lower()
    if any(keyword in merged for keyword in COST_KEYWORDS):
        return COST_SPACE
    if any(keyword in merged for keyword in ("政策", "法规")):
        return "policy"
    if any(keyword in merged for keyword in ("竞品", "龙头", "竞争")):
        return "competitor"
    if any(keyword in merged for keyword in ("市场", "行业", "招标", "招投标", "资讯")):
        return "market"
    if any(keyword in merged for keyword in ("规划", "评审", "复盘", "企划")):
        return "planning"
    return "product"


class KnowledgeError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


SCHEMA = """
CREATE TABLE IF NOT EXISTS kb_spaces(
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('normal','cost')),
    description TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kb_space_members(
    space_key TEXT NOT NULL REFERENCES kb_spaces(key) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    permission TEXT NOT NULL CHECK(permission IN ('read','write')),
    created_by TEXT NOT NULL,
    created TEXT NOT NULL,
    PRIMARY KEY(space_key, account_id)
);
CREATE TABLE IF NOT EXISTS kb_documents(
    id TEXT PRIMARY KEY,
    space_key TEXT NOT NULL REFERENCES kb_spaces(key),
    title TEXT NOT NULL,
    doc_type TEXT NOT NULL DEFAULT 'document',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','archived')),
    source_kind TEXT NOT NULL DEFAULT 'upload',
    source_system TEXT NOT NULL DEFAULT '',
    source_ref TEXT NOT NULL DEFAULT '',
    source_version TEXT NOT NULL DEFAULT '',
    source_hash TEXT NOT NULL DEFAULT '',
    approval_ref TEXT NOT NULL DEFAULT '',
    approved_by TEXT NOT NULL DEFAULT '',
    approved_at TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    current_version INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS kb_documents_idempotency
    ON kb_documents(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS kb_documents_space_status
    ON kb_documents(space_key, status, updated);
CREATE INDEX IF NOT EXISTS kb_documents_source
    ON kb_documents(source_system, source_ref, space_key);
CREATE TABLE IF NOT EXISTS kb_document_versions(
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    content_format TEXT NOT NULL DEFAULT 'markdown',
    file_name TEXT NOT NULL DEFAULT '',
    file_mime TEXT NOT NULL DEFAULT '',
    file_hash TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL DEFAULT '{}',
    approval_ref TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created TEXT NOT NULL,
    UNIQUE(document_id, version)
);
CREATE TABLE IF NOT EXISTS kb_ingest_receipts(
    idempotency_key TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    source_system TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    approval_ref TEXT NOT NULL,
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kb_audit(
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    space_key TEXT NOT NULL DEFAULT '',
    cost_flag INTEGER NOT NULL DEFAULT 0,
    detail_json TEXT NOT NULL DEFAULT '{}',
    created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kb_audit_created ON kb_audit(created);
CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(
    document_id UNINDEXED,
    title,
    content,
    space_key UNINDEXED,
    tokenize='trigram'
);
"""


class KnowledgeStore:
    def __init__(self, data_dir):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "knowledge.sqlite3"
        with self.db() as db:
            db.executescript(SCHEMA)
            now = _stamp()
            for key, name, kind, description in DEFAULT_SPACES:
                db.execute(
                    "INSERT OR IGNORE INTO kb_spaces(key,name,kind,description,created) VALUES(?,?,?,?,?)",
                    (key, name, kind, description, now),
                )

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.db_path, timeout=30)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA busy_timeout=15000")
        try:
            with db:
                yield db
        finally:
            db.close()

    # ---------------- permission helpers ----------------
    @staticmethod
    def _is_admin(account):
        return bool(account) and account.get("role") == "admin" and not account.get("must_change_password")

    @staticmethod
    def can_sync_ledger(account):
        if not account or not account.get("id") or account.get("must_change_password"):
            return False
        return account.get("role") == "admin" or "bg" in (account.get("modules") or [])

    def _member_permission(self, db, space_key, account_id):
        if not account_id:
            return ""
        row = db.execute(
            "SELECT permission FROM kb_space_members WHERE space_key=? AND account_id=?",
            (space_key, account_id),
        ).fetchone()
        return row["permission"] if row else ""

    def _can_read_space(self, db, account, space_key):
        if not account or not account.get("id"):
            return False
        kind = _SPACE_KINDS.get(space_key)
        if kind is None:
            return False
        if kind == "normal":
            return True
        if kind == "cost":
            return bool(self._member_permission(db, space_key, account["id"]))
        return False

    def _can_write_space(self, db, account, space_key):
        if not account or not account.get("id"):
            return False
        kind = _SPACE_KINDS.get(space_key)
        if kind == "normal":
            return True
        if kind == "cost":
            return self._member_permission(db, space_key, account["id"]) == "write"
        return False

    def _visible_space_keys(self, db, account):
        keys = []
        for key, _, kind, _ in DEFAULT_SPACES:
            if kind == "normal":
                keys.append(key)
            elif self._member_permission(db, key, account.get("id")):
                keys.append(key)
        return keys

    def _audit(self, db, actor, action, target_type, target_id, space_key="", detail=None):
        cost_flag = 1 if _SPACE_KINDS.get(space_key) == "cost" else 0
        db.execute(
            "INSERT INTO kb_audit(id,actor,action,target_type,target_id,space_key,cost_flag,detail_json,created)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (secrets.token_hex(16), actor, action, target_type, target_id, space_key,
             cost_flag, _json(detail or {}), _stamp()),
        )

    def _space_summary(self, db, row):
        return {k: row[k] for k in ("key", "name", "kind", "description")}

    # ---------------- read/query ----------------
    def meta(self, account, db=None):
        if not account:
            raise KnowledgeError("请登录平台。", 401)
        own = db is None
        if own:
            with self.db() as conn:
                return self.meta(account, db=conn)
        spaces = []
        for key, name, kind, description in DEFAULT_SPACES:
            if not self._can_read_space(db, account, key):
                continue
            count = db.execute(
                "SELECT count(*) FROM kb_documents WHERE space_key=? AND status='published'", (key,)
            ).fetchone()[0]
            spaces.append({"key": key, "name": name, "kind": kind, "description": description,
                           "documentCount": count,
                           "access": "write" if self._can_write_space(db, account, key) else "read"})
        result = {"visible": True, "isAdmin": self._is_admin(account), "spaces": spaces,
                  "canSyncLedger": self.can_sync_ledger(account)}
        if result["isAdmin"]:
            # Space existence only, for whitelist administration; no counts or content.
            result["adminSpaceOptions"] = [
                {"key": key, "name": name, "kind": kind} for key, name, kind, _ in DEFAULT_SPACES
            ]
        return result

    def list_spaces(self, account):
        return {"items": self.meta(account)["spaces"]}

    def _doc_row(self, db, doc_id):
        return db.execute("SELECT * FROM kb_documents WHERE id=?", (doc_id,)).fetchone()

    def _visible_doc(self, db, account, doc_id, *, allow_pending=False):
        row = self._doc_row(db, doc_id)
        if not row:
            return None
        if not self._can_read_space(db, account, row["space_key"]):
            return None
        if row["status"] == "pending" and not (allow_pending and self._is_admin(account)):
            return None
        return row

    def _card(self, db, row, *, excerpt="", include_content=False):
        result = {
            "id": row["id"], "spaceKey": row["space_key"], "title": row["title"],
            "docType": row["doc_type"], "status": row["status"],
            "sourceKind": row["source_kind"], "sourceSystem": row["source_system"],
            "sourceRef": row["source_ref"], "sourceVersion": row["source_version"],
            "approvalRef": row["approval_ref"], "approvedBy": row["approved_by"],
            "approvedAt": row["approved_at"], "currentVersion": row["current_version"],
            "createdBy": row["created_by"], "created": row["created"], "updated": row["updated"],
        }
        if excerpt:
            result["excerpt"] = excerpt
        if include_content:
            v = db.execute(
                "SELECT * FROM kb_document_versions WHERE document_id=? AND version=?",
                (row["id"], row["current_version"]),
            ).fetchone()
            if v:
                result["content"] = v["content"]
                result["contentFormat"] = v["content_format"]
                result["fileHash"] = v["file_hash"]
                result["snapshot"] = json.loads(v["snapshot_json"] or "{}")
        return result

    def list_documents(self, account, space="", q="", doc_type="", limit=50, offset=0,
                       include_pending=False, status="", db=None):
        if not account:
            raise KnowledgeError("请登录平台。", 401)
        if include_pending and not self._is_admin(account):
            raise KnowledgeError("仅管理员可查看待发布文档。", 403)
        if status not in ("", "published", "pending", "archived"):
            raise KnowledgeError("文档状态无效。", 422)
        if status in ("pending", "archived") and not self._is_admin(account):
            raise KnowledgeError("仅管理员可查看待发布文档。", 403)
        own = db is None
        if own:
            with self.db() as conn:
                return self.list_documents(account, space, q, doc_type, limit, offset,
                                           include_pending, status, db=conn)
        try:
            limit = max(1, min(int(limit), 100))
            offset = max(0, int(offset))
        except (TypeError, ValueError):
            raise KnowledgeError("分页参数无效。", 422)
        visible = self._visible_space_keys(db, account)
        if space:
            if space not in _SPACE_KINDS:
                return {"items": [], "total": 0, "limit": limit, "offset": offset}
            visible = [s for s in visible if s == space]
        if not visible:
            return {"items": [], "total": 0, "limit": limit, "offset": offset}
        marks = ",".join("?" for _ in visible)
        if status == "pending":
            statuses = "('pending')"
        elif status == "archived":
            statuses = "('archived')"
        elif include_pending:
            statuses = "('published','pending')"
        else:
            statuses = "('published')"
        params = [*visible]
        q = (q or "").strip()
        base_where = f"d.space_key IN ({marks}) AND d.status IN {statuses}"
        if doc_type:
            if doc_type not in VALID_DOC_TYPES:
                return {"items": [], "total": 0, "limit": limit, "offset": offset}
            base_where += " AND d.doc_type=?"
            params.append(doc_type)
        if q:
            fts_q = " ".join(q.replace('"', " ").split())
            if len(fts_q) >= 3 and not include_pending and status in ("", "published"):
                match = '"' + fts_q + '"'
                sql_params = [match, *visible]
                sql_where = f"kb_fts MATCH ? AND d.space_key IN ({marks}) AND d.status IN {statuses}"
                if doc_type:
                    sql_where += " AND d.doc_type=?"
                    sql_params.append(doc_type)
                try:
                    total = db.execute(
                        "SELECT count(*) FROM kb_fts JOIN kb_documents d ON d.id=kb_fts.document_id WHERE " + sql_where,
                        sql_params,
                    ).fetchone()[0]
                    rows = db.execute(
                        "SELECT d.*, snippet(kb_fts, 2, '', '', '…', 32) AS excerpt FROM kb_fts "
                        "JOIN kb_documents d ON d.id=kb_fts.document_id WHERE " + sql_where +
                        " ORDER BY bm25(kb_fts), d.updated DESC LIMIT ? OFFSET ?",
                        [*sql_params, limit, offset],
                    ).fetchall()
                except sqlite3.OperationalError:
                    rows, total = self._like_search(db, base_where, params, q, limit, offset)
            else:
                rows, total = self._like_search(db, base_where, params, q, limit, offset)
            items = []
            for row in rows:
                excerpt = row["excerpt"] if "excerpt" in row.keys() and row["excerpt"] else self._plain_excerpt(row)
                items.append(self._card(db, row, excerpt=excerpt))
            return {"items": items, "total": total, "limit": limit, "offset": offset}
        total = db.execute("SELECT count(*) FROM kb_documents d WHERE " + base_where, params).fetchone()[0]
        rows = db.execute(
            "SELECT d.*, (SELECT substr(v.content,1,160) FROM kb_document_versions v"
            " WHERE v.document_id=d.id AND v.version=d.current_version) AS excerpt"
            " FROM kb_documents d WHERE " + base_where +
            " ORDER BY d.updated DESC, d.created DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
        items = [self._card(db, row, excerpt=self._plain_excerpt(row)) for row in rows]
        return {"items": items, "total": total, "limit": limit, "offset": offset}

    @staticmethod
    def _escape_like(value):
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

    def _like_search(self, db, base_where, params, q, limit, offset):
        pattern = "%" + self._escape_like(q) + "%"
        join = (" FROM kb_documents d JOIN kb_document_versions v"
                " ON v.document_id=d.id AND v.version=d.current_version"
                " WHERE " + base_where + " AND (d.title LIKE ? ESCAPE '\\' OR v.content LIKE ? ESCAPE '\\')")
        sql_params = [*params, pattern, pattern]
        total = db.execute("SELECT count(*)" + join, sql_params).fetchone()[0]
        rows = db.execute(
            "SELECT d.*, substr(v.content,1,160) AS excerpt FROM kb_documents d"
            " JOIN kb_document_versions v ON v.document_id=d.id AND v.version=d.current_version"
            " WHERE " + base_where + " AND (d.title LIKE ? ESCAPE '\\' OR v.content LIKE ? ESCAPE '\\')"
            " ORDER BY d.updated DESC LIMIT ? OFFSET ?",
            [*sql_params, limit, offset],
        ).fetchall()
        return rows, total

    def _plain_excerpt(self, row):
        return (row["excerpt"] or "") if "excerpt" in row.keys() else ""

    def get_document(self, account, doc_id):
        if not account:
            raise KnowledgeError("请登录平台。", 401)
        with self.db() as db:
            row = self._visible_doc(db, account, doc_id, allow_pending=True)
            if not row:
                raise KnowledgeError("文档不存在或不可访问。", 404)
            card = self._card(db, row, include_content=True)
            versions = db.execute(
                "SELECT version,content_format,file_name,file_hash,approval_ref,created_by,created"
                " FROM kb_document_versions WHERE document_id=? ORDER BY version DESC", (doc_id,)
            ).fetchall()
            card["versions"] = [dict(v) for v in versions]
            return card

    def get_version(self, account, doc_id, version):
        if not account:
            raise KnowledgeError("请登录平台。", 401)
        try:
            version = int(version)
        except (TypeError, ValueError):
            raise KnowledgeError("版本号无效。", 422)
        with self.db() as db:
            row = self._visible_doc(db, account, doc_id, allow_pending=True)
            if not row:
                raise KnowledgeError("文档不存在或不可访问。", 404)
            v = db.execute(
                "SELECT * FROM kb_document_versions WHERE document_id=? AND version=?", (doc_id, version)
            ).fetchone()
            if not v:
                raise KnowledgeError("版本不存在或不可访问。", 404)
            return {
                "documentId": doc_id, "version": v["version"], "content": v["content"],
                "contentFormat": v["content_format"], "fileName": v["file_name"],
                "fileHash": v["file_hash"], "approvalRef": v["approval_ref"],
                "snapshot": json.loads(v["snapshot_json"] or "{}"), "created": v["created"],
            }

    # ---------------- external upload / publish ----------------
    def create_document(self, account, payload):
        if not account:
            raise KnowledgeError("请登录平台。", 401)
        if account.get("must_change_password"):
            raise KnowledgeError("请先修改初始密码再使用知识库。", 403)
        if not isinstance(payload, dict):
            raise KnowledgeError("请求内容须为对象。", 422)
        space_key = _clean(payload.get("spaceKey"), "所属空间", 40, required=False) or "product"
        if space_key not in _SPACE_KINDS:
            raise KnowledgeError("所属空间无效。", 422)
        title = _clean(payload.get("title"), "标题", 200)
        content = _clean(payload.get("content"), "正文", 500000)
        doc_type = _clean(payload.get("docType"), "文档类型", 40, required=False) or (
            "cost_pricing" if space_key == COST_SPACE else "document")
        if doc_type not in VALID_DOC_TYPES:
            raise KnowledgeError("文档类型无效。", 422)
        content_format = _clean(payload.get("contentFormat"), "正文格式", 20, required=False) or "markdown"
        if content_format not in ("markdown", "text"):
            raise KnowledgeError("正文格式无效。", 422)
        file_name = _clean(payload.get("fileName"), "文件名", 200, required=False)
        idem = _clean(payload.get("idempotencyKey"), "幂等键", 200, required=False) or None
        with self.db() as db:
            if not self._can_read_space(db, account, space_key) or not self._can_write_space(db, account, space_key):
                # Do not reveal whether a restricted space exists.
                raise KnowledgeError("文档不存在或不可访问。", 404)
            if idem:
                existing = db.execute("SELECT * FROM kb_documents WHERE idempotency_key=?", (idem,)).fetchone()
                if existing:
                    if not self._can_read_space(db, account, existing["space_key"]):
                        raise KnowledgeError("文档不存在或不可访问。", 404)
                    return {"idempotent": True, **self._card(db, existing, include_content=True)}
            now = _stamp()
            doc_id = secrets.token_hex(16)
            snapshot = {"spaceKey": space_key, "docType": doc_type, "uploadedBy": account["id"]}
            hash_value = hashlib.sha256(content.encode("utf-8")).hexdigest()
            db.execute(
                "INSERT INTO kb_documents(id,space_key,title,doc_type,status,source_kind,source_system,"
                "created_by,created,updated,current_version,idempotency_key)"
                " VALUES(?,?,?,?,'pending','upload','qihbg',?,?,?,1,?)",
                (doc_id, space_key, title, doc_type, account["id"], now, now, idem),
            )
            db.execute(
                "INSERT INTO kb_document_versions(id,document_id,version,content,content_format,file_name,"
                "file_hash,snapshot_json,created_by,created) VALUES(?,?,1,?,?,?,?,?,?,?)",
                (secrets.token_hex(16), doc_id, content, content_format, file_name, hash_value,
                 _json(snapshot), account["id"], now),
            )
            self._audit(db, account["id"], "upload", "document", doc_id, space_key,
                        {"title": title, "docType": doc_type})
            row = self._doc_row(db, doc_id)
            return {"idempotent": False, **self._card(db, row, include_content=True)}

    def _reindex(self, db, doc_id):
        db.execute("DELETE FROM kb_fts WHERE document_id=?", (doc_id,))
        row = db.execute(
            "SELECT d.id,d.title,d.status,v.content,d.space_key FROM kb_documents d"
            " JOIN kb_document_versions v ON v.document_id=d.id AND v.version=d.current_version"
            " WHERE d.id=?", (doc_id,)
        ).fetchone()
        if row and row["status"] == "published":
            db.execute(
                "INSERT INTO kb_fts(document_id,title,content,space_key) VALUES(?,?,?,?)",
                (row["id"], row["title"], row["content"], row["space_key"]),
            )

    def publish_document(self, account, doc_id):
        if not self._is_admin(account):
            raise KnowledgeError("仅管理员可审核发布知识文档。", 403)
        with self.db() as db:
            row = self._doc_row(db, doc_id)
            if not row or not self._can_read_space(db, account, row["space_key"]):
                raise KnowledgeError("文档不存在或不可访问。", 404)
            if row["status"] == "published":
                raise KnowledgeError("文档已发布。", 409)
            if row["status"] != "pending":
                raise KnowledgeError("仅待审核文档可发布。", 409)
            now = _stamp()
            db.execute(
                "UPDATE kb_documents SET status='published',approved_by=?,approved_at=?,"
                "approval_ref=CASE WHEN approval_ref='' THEN ? ELSE approval_ref END,updated=?"
                " WHERE id=?",
                (account.get("name") or account["id"], now, f"kb-publish:{doc_id}", now, doc_id),
            )
            self._reindex(db, doc_id)
            self._audit(db, account["id"], "publish", "document", doc_id, row["space_key"],
                        {"title": row["title"]})
            return self._card(db, self._doc_row(db, doc_id), include_content=True)

    def archive_document(self, account, doc_id):
        if not self._is_admin(account):
            raise KnowledgeError("仅管理员可归档知识文档。", 403)
        with self.db() as db:
            row = self._doc_row(db, doc_id)
            if not row or not self._can_read_space(db, account, row["space_key"]):
                raise KnowledgeError("文档不存在或不可访问。", 404)
            if row["status"] == "archived":
                raise KnowledgeError("文档已归档。", 409)
            db.execute("UPDATE kb_documents SET status='archived',updated=? WHERE id=?", (_stamp(), doc_id))
            db.execute("DELETE FROM kb_fts WHERE document_id=?", (doc_id,))
            self._audit(db, account["id"], "archive", "document", doc_id, row["space_key"],
                        {"title": row["title"]})
            return self._card(db, self._doc_row(db, doc_id))

    # ---------------- approved-final ingest ----------------
    def ingest_approved_final(self, payload):
        """Ingest an approved final version. Trusted platform pipeline only.

        Idempotency key: approval_ref + source_hash (+ space when a mixed final is split).
        A later approved version of the same source creates a new KB version; old versions stay.
        """
        if not isinstance(payload, dict):
            raise KnowledgeError("请求内容须为对象。", 422)
        source_system = _clean(payload.get("sourceSystem"), "来源系统", 40)
        source_ref = _clean(payload.get("sourceRef"), "来源对象", 120)
        source_version = _clean(payload.get("sourceVersion"), "来源版本", 80)
        source_hash = _clean(payload.get("sourceHash"), "终版 hash", 128)
        approval_ref = _clean(payload.get("approvalRef"), "审批单", 120)
        approved_by = _clean(payload.get("approvedBy"), "审核人", 120)
        approved_at = _clean(payload.get("approvedAt"), "通过时间", 40)
        title = _clean(payload.get("title"), "标题", 200)
        default_doc_type = _clean(payload.get("docType"), "文档类型", 40, required=False) or "document"
        if default_doc_type not in VALID_DOC_TYPES:
            raise KnowledgeError("文档类型无效。", 422)
        sections = payload.get("sections")
        parts = []
        if sections is None:
            content = _clean(payload.get("content"), "正文", 1000000)
            explicit = _clean(payload.get("spaceKey"), "所属空间", 40, required=False)
            if explicit and explicit not in _SPACE_KINDS:
                raise KnowledgeError("所属空间无效。", 422)
            space_key = explicit or route_space(payload.get("domain", ""), payload.get("category", ""), title)
            doc_type = default_doc_type if default_doc_type != "document" else (
                "cost_pricing" if space_key == COST_SPACE else "document")
            parts.append({"space_key": space_key, "doc_type": doc_type, "title": title, "content": content})
        else:
            if not isinstance(sections, list) or not sections or len(sections) > 200:
                raise KnowledgeError("章节结构无效。", 422)
            groups = {}
            for index, section in enumerate(sections):
                if not isinstance(section, dict):
                    raise KnowledgeError("章节格式无效。", 422)
                sec_title = _clean(section.get("title"), f"第 {index + 1} 节标题", 200, required=False)
                sec_content = _clean(section.get("content"), f"第 {index + 1} 节正文", 500000)
                explicit = _clean(section.get("spaceKey"), "所属空间", 40, required=False)
                if explicit and explicit not in _SPACE_KINDS:
                    raise KnowledgeError("所属空间无效。", 422)
                space_key = explicit or route_space(section.get("category", ""), sec_title, sec_content[:200])
                group = groups.setdefault(space_key, {"space_key": space_key, "sections": []})
                group["sections"].append({"title": sec_title, "content": sec_content,
                                          "category": section.get("category", "")})
            for space_key, group in groups.items():
                if len(groups) == 1:
                    part_title = title
                else:
                    suffix = next(name for key, name, _, _ in DEFAULT_SPACES if key == space_key)
                    part_title = f"{title} · {suffix}"
                blocks = []
                for sec in group["sections"]:
                    blocks.append(f"## {sec['title']}\n\n{sec['content']}" if sec["title"] else sec["content"])
                content = "\n\n".join(blocks)
                if space_key == COST_SPACE:
                    doc_type = "cost_pricing"
                elif default_doc_type != "document":
                    doc_type = default_doc_type
                else:
                    doc_type = "document"
                parts.append({"space_key": space_key, "doc_type": doc_type, "title": part_title,
                              "content": content, "sections": group["sections"]})

        results = []
        with self.db() as db:
            for part in parts:
                key = f"{approval_ref}:{source_hash}" + (f":{part['space_key']}" if len(parts) > 1 else "")
                existing_receipt = db.execute(
                    "SELECT * FROM kb_ingest_receipts WHERE idempotency_key=?", (key,)
                ).fetchone()
                if existing_receipt:
                    row = self._doc_row(db, existing_receipt["document_id"])
                    results.append({"idempotent": True, **self._card(db, row, include_content=False)})
                    continue
                now = _stamp()
                existing_doc = db.execute(
                    "SELECT * FROM kb_documents WHERE source_system=? AND source_ref=? AND space_key=?"
                    " AND source_kind='ingest' ORDER BY updated DESC, rowid DESC LIMIT 1",
                    (source_system, source_ref, part["space_key"]),
                ).fetchone()
                content_hash = hashlib.sha256(part["content"].encode("utf-8")).hexdigest()
                snapshot = {
                    "spaceKey": part["space_key"], "docType": part["doc_type"],
                    "sourceSystem": source_system, "sourceRef": source_ref,
                    "sourceVersion": source_version, "sourceHash": source_hash,
                    "approvalRef": approval_ref, "approvedBy": approved_by, "approvedAt": approved_at,
                    "sections": part.get("sections", []), "title": part["title"],
                }
                if existing_doc:
                    doc_id = existing_doc["id"]
                    version = existing_doc["current_version"] + 1
                    db.execute(
                        "UPDATE kb_documents SET title=?,doc_type=?,status='published',source_version=?,"
                        "source_hash=?,approval_ref=?,approved_by=?,approved_at=?,updated=?,"
                        "current_version=? WHERE id=?",
                        (part["title"], part["doc_type"], source_version, source_hash, approval_ref,
                         approved_by, approved_at, now, version, doc_id),
                    )
                else:
                    doc_id = secrets.token_hex(16)
                    version = 1
                    db.execute(
                        "INSERT INTO kb_documents(id,space_key,title,doc_type,status,source_kind,"
                        "source_system,source_ref,source_version,source_hash,approval_ref,approved_by,"
                        "approved_at,created_by,created,updated,current_version)"
                        " VALUES(?,?,?,?,'published','ingest',?,?,?,?,?,?,?,'system:ingest',?,?,1)",
                        (doc_id, part["space_key"], part["title"], part["doc_type"], source_system,
                         source_ref, source_version, source_hash, approval_ref, approved_by, approved_at,
                         now, now),
                    )
                db.execute(
                    "INSERT INTO kb_document_versions(id,document_id,version,content,content_format,"
                    "file_hash,snapshot_json,approval_ref,created_by,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (secrets.token_hex(16), doc_id, version, part["content"], "markdown", content_hash,
                     _json(snapshot), approval_ref, "system:ingest", now),
                )
                db.execute(
                    "INSERT INTO kb_ingest_receipts(idempotency_key,document_id,version,source_system,"
                    "source_ref,source_hash,approval_ref,created) VALUES(?,?,?,?,?,?,?,?)",
                    (key, doc_id, version, source_system, source_ref, source_hash, approval_ref, now),
                )
                self._reindex(db, doc_id)
                self._audit(
                    db, "system:ingest", "ingest", "document", doc_id, part["space_key"],
                    {"approvalRef": approval_ref, "sourceSystem": source_system,
                     "sourceRef": source_ref, "sourceVersion": source_version},
                )
                results.append({"idempotent": False, "version": version,
                                **self._card(db, self._doc_row(db, doc_id), include_content=False)})
        return {"documents": results, "count": len(results)}

    # ---------------- system-derived documents ----------------
    def upsert_derived_document(self, *, space_key, doc_type, title, content, source_kind,
                                source_system, source_ref, source_version, snapshot=None,
                                actor="system:derived", audit_action="derived_sync", db=None):
        """Create or version a system-derived published document (no manual approval gate).

        Used by read-only consumers such as the competitiveness ledger profiles; unchanged
        content is idempotent and changed content appends a new KB version instead of editing.
        """
        if space_key not in _SPACE_KINDS:
            raise KnowledgeError("所属空间无效。", 422)
        if doc_type not in VALID_DOC_TYPES:
            raise KnowledgeError("文档类型无效。", 422)
        title = _clean(title, "标题", 200)
        content = _clean(content, "正文", 1000000)
        source_kind = _clean(source_kind, "来源类型", 40)
        source_system = _clean(source_system, "来源系统", 40)
        source_ref = _clean(source_ref, "来源对象", 120)
        source_version = _clean(source_version, "来源版本", 80)
        content_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
        if db is None:
            with self.db() as conn:
                return self.upsert_derived_document(
                    space_key=space_key, doc_type=doc_type, title=title, content=content,
                    source_kind=source_kind, source_system=source_system, source_ref=source_ref,
                    source_version=source_version, snapshot=snapshot, actor=actor,
                    audit_action=audit_action, db=conn,
                )
        existing = db.execute(
            "SELECT * FROM kb_documents WHERE source_kind=? AND source_system=? AND source_ref=?"
            " AND space_key=? ORDER BY updated DESC, rowid DESC LIMIT 1",
            (source_kind, source_system, source_ref, space_key),
        ).fetchone()
        now = _stamp()
        snap = dict(snapshot or {})
        snap.update({
            "spaceKey": space_key, "docType": doc_type, "sourceKind": source_kind,
            "sourceSystem": source_system, "sourceRef": source_ref,
            "sourceVersion": source_version, "sourceHash": content_hash, "title": title,
        })
        if existing:
            doc_id = existing["id"]
            latest = db.execute(
                "SELECT * FROM kb_document_versions WHERE document_id=? AND version=?",
                (doc_id, existing["current_version"]),
            ).fetchone()
            if (latest and latest["file_hash"] == content_hash
                    and existing["title"] == title and existing["source_version"] == source_version):
                card = self._card(db, existing, include_content=False)
                return {**card, "status": "unchanged", "idempotent": True,
                        "version": existing["current_version"]}
            version = existing["current_version"] + 1
            status = "published" if existing["status"] == "pending" else existing["status"]
            db.execute(
                "UPDATE kb_documents SET title=?,doc_type=?,status=?,source_version=?,source_hash=?,"
                "updated=?,current_version=? WHERE id=?",
                (title, doc_type, status, source_version, content_hash, now, version, doc_id),
            )
            status = "updated"
        else:
            doc_id = secrets.token_hex(16)
            version = 1
            db.execute(
                "INSERT INTO kb_documents(id,space_key,title,doc_type,status,source_kind,source_system,"
                "source_ref,source_version,source_hash,created_by,created,updated,current_version)"
                " VALUES(?,?,?,?,'published',?,?,?,?,?,?,?,?,1)",
                (doc_id, space_key, title, doc_type, source_kind, source_system, source_ref,
                 source_version, content_hash, actor, now, now),
            )
            status = "created"
        db.execute(
            "INSERT INTO kb_document_versions(id,document_id,version,content,content_format,file_hash,"
            "snapshot_json,approval_ref,created_by,created) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (secrets.token_hex(16), doc_id, version, content, "markdown", content_hash,
             _json(snap), "", actor, now),
        )
        self._reindex(db, doc_id)
        self._audit(db, actor, audit_action, "document", doc_id, space_key,
                    {"sourceSystem": source_system, "sourceRef": source_ref,
                     "sourceVersion": source_version, "version": version})
        card = self._card(db, self._doc_row(db, doc_id), include_content=False)
        return {**card, "status": status, "idempotent": False, "version": version}

    # ---------------- cost whitelist / audit ----------------
    def set_member(self, account, space_key, payload):
        if not self._is_admin(account):
            raise KnowledgeError("仅管理员可维护知识库白名单。", 403)
        if space_key not in _SPACE_KINDS:
            raise KnowledgeError("空间不存在。", 404)
        if not isinstance(payload, dict):
            raise KnowledgeError("请求内容须为对象。", 422)
        target = _clean(payload.get("accountId"), "账号", 64)
        action = payload.get("action")
        if action not in ("grant", "revoke"):
            raise KnowledgeError("操作只能是 grant 或 revoke。", 422)
        permission = payload.get("permission") or "read"
        if permission not in ("read", "write"):
            raise KnowledgeError("权限只能是 read 或 write。", 422)
        with self.db() as db:
            now = _stamp()
            if action == "grant":
                db.execute(
                    "INSERT INTO kb_space_members(space_key,account_id,permission,created_by,created)"
                    " VALUES(?,?,?,?,?) ON CONFLICT(space_key,account_id) DO UPDATE SET"
                    " permission=excluded.permission,created_by=excluded.created_by,created=excluded.created",
                    (space_key, target, permission, account["id"], now),
                )
            else:
                db.execute("DELETE FROM kb_space_members WHERE space_key=? AND account_id=?",
                           (space_key, target))
            self._audit(db, account["id"], f"member_{action}", "space", space_key, space_key,
                        {"accountId": target, "permission": permission})
            members = [
                {"accountId": r["account_id"], "permission": r["permission"], "created": r["created"]}
                for r in db.execute(
                    "SELECT account_id,permission,created FROM kb_space_members WHERE space_key=?"
                    " ORDER BY created", (space_key,)
                )
            ]
            return {"spaceKey": space_key, "members": members}

    def members(self, account, space_key):
        if not self._is_admin(account):
            raise KnowledgeError("仅管理员可维护知识库白名单。", 403)
        if space_key not in _SPACE_KINDS:
            raise KnowledgeError("空间不存在。", 404)
        with self.db() as db:
            return {"spaceKey": space_key, "members": [
                {"accountId": r["account_id"], "permission": r["permission"], "created": r["created"]}
                for r in db.execute(
                    "SELECT account_id,permission,created FROM kb_space_members WHERE space_key=?"
                    " ORDER BY created", (space_key,)
                )
            ]}

    def audit(self, account, limit=100):
        if not self._is_admin(account):
            raise KnowledgeError("仅管理员可查看知识库审计日志。", 403)
        try:
            limit = max(1, min(int(limit), 500))
        except (TypeError, ValueError):
            raise KnowledgeError("数量参数无效。", 422)
        with self.db() as db:
            cost_allowed = bool(self._member_permission(db, COST_SPACE, account["id"]))
            where = "" if cost_allowed else " WHERE cost_flag=0"
            rows = db.execute(
                "SELECT * FROM kb_audit" + where + " ORDER BY created DESC, rowid DESC LIMIT ?", (limit,)
            ).fetchall()
            items = []
            for row in rows:
                items.append({
                    "id": row["id"], "actor": row["actor"], "action": row["action"],
                    "targetType": row["target_type"], "targetId": row["target_id"],
                    "spaceKey": row["space_key"], "detail": json.loads(row["detail_json"] or "{}"),
                    "created": row["created"],
                })
            return {"items": items}
