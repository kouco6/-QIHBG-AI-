"""Product 12-dimension competitiveness ledger storage and business rules.

The ledger is an independent module (own SQLite file/API/page). It joins the
planning baseline, PND design/release actuals, operations feedback and planning
review decisions. The cost-advantage dimension only stores a market-price band
(A/B/C/D) and qualitative notes; concrete price/cost numbers are rejected.
"""
from __future__ import annotations

import json
import math
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from business_contracts import (
    COST_BANDS,
    COST_DIMENSION_ID,
    DIMENSION_BY_ID,
    DIMENSIONS,
    PRIORITIES,
    RATINGS,
    RATING_VALUE,
    score_grade,
    score_ratings,
)
from scorecard_document import ScorecardError
from scorecards import Scorecards

FEEDBACK_KINDS = (
    ("customer", "客户反馈"),
    ("competitor", "竞品变化"),
    ("bid", "投标异议"),
    ("sales", "销售异议"),
)
FEEDBACK_KIND_LABELS = dict(FEEDBACK_KINDS)

DECISIONS = (
    ("adopt_now", "立即采纳"),
    ("adopt_pool", "进入需求池（择机升级）"),
    ("defer", "延后"),
    ("reject", "不采纳"),
)
DECISION_LABELS = dict(DECISIONS)

GRADE_THRESHOLDS = (
    {"grade": "A", "min": 85, "label": "领先（85 分及以上）"},
    {"grade": "B", "min": 75, "label": "良好（75–84.9 分）"},
    {"grade": "C", "min": 60, "label": "合格（60–74.9 分）"},
    {"grade": "D", "min": 0, "label": "待提升（60 分以下）"},
)

COST_NUMBER_RE = re.compile(
    r"(?:¥|￥|RMB|rmb)\s*\d[\d,.]*"
    r"|\d[\d,.]*\s*(?:万元|元|万|亿|块|折|%|％)"
    r"|(?:售价|价格|定价|报价|成本|毛利|底价|采购价|折扣|优惠)\s*[:：]?\s*[¥￥]?\d[\d,.]*",
    re.I,
)

PND_ADOPTION_STATUSES = ("pending", "accepted", "rejected")
LIMITS = {"name": 120, "model": 120, "productLine": 120, "version": 40, "baselineSource": 240,
          "benchmark": 240, "rationale": 1000, "note": 500, "content": 2000, "evidence": 500,
          "reason": 1000, "receiver": 120, "pndRequirementId": 120, "gapNote": 1000, "externalId": 120}
DEFAULT_VERSION = "V1.0"
MANUAL_SOURCE = "manual"
OPS_SOURCE = "ops"
OPS_SYNC_BATCH_LIMIT = 200
OPS_FEEDBACK_STATUSES = ("decided", "pending", "all")

AUTO_SCORECARD_DIMENSIONS = ("DIM-05", "DIM-06", "DIM-07", "DIM-09", "DIM-10")
AUTO_SCORECARD_RULES = {
    "DIM-05": {"type": "kind", "value": "功能", "label": "功能类指标"},
    "DIM-06": {"type": "kind", "value": "性能", "label": "性能类指标"},
    "DIM-07": {"type": "kind", "value": "AI智慧力", "label": "AI 智慧力指标"},
    "DIM-09": {"type": "category", "value": "控标", "label": "控标类指标"},
    "DIM-10": {"type": "category", "value": "应标", "label": "应标类指标"},
}
STAGE_FACT_DIMENSIONS = ("DIM-02",)
SCENARIO_RULE_TEXT = "≤1 个行业 D；2–3 个行业且案例≥1 C；4–5 个行业且案例≥1 B；≥6 个行业且案例≥2 A（未达则降一档）"
SCORECARD_GAP_LIMIT = 8
DIMENSION_COLUMN_MIGRATIONS = (
    ("baseline_origin", "TEXT NOT NULL DEFAULT 'manual'"),
    ("baseline_auto_json", "TEXT NOT NULL DEFAULT ''"),
    ("gap_note", "TEXT NOT NULL DEFAULT ''"),
    ("design_origin", "TEXT NOT NULL DEFAULT ''"),
    ("design_facts_json", "TEXT NOT NULL DEFAULT ''"),
    ("design_auto_json", "TEXT NOT NULL DEFAULT ''"),
    ("release_origin", "TEXT NOT NULL DEFAULT ''"),
    ("release_facts_json", "TEXT NOT NULL DEFAULT ''"),
    ("release_auto_json", "TEXT NOT NULL DEFAULT ''"),
)
FEEDBACK_COLUMN_MIGRATIONS = (
    ("source", "TEXT NOT NULL DEFAULT 'manual'"),
    ("external_id", "TEXT NOT NULL DEFAULT ''"),
    ("synced_at", "TEXT NOT NULL DEFAULT ''"),
)

SCHEMA = """
CREATE TABLE IF NOT EXISTS ledger_products(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    product_line TEXT NOT NULL DEFAULT '',
    owner TEXT NOT NULL DEFAULT '',
    owner_name TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    UNIQUE(name, model)
);
CREATE TABLE IF NOT EXISTS ledger_versions(
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES ledger_products(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    baseline_source TEXT NOT NULL DEFAULT '',
    carry_json TEXT NOT NULL DEFAULT '[]',
    created_by TEXT NOT NULL DEFAULT '',
    created_by_name TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    UNIQUE(product_id, version)
);
CREATE TABLE IF NOT EXISTS ledger_dimensions(
    version_id TEXT NOT NULL REFERENCES ledger_versions(id) ON DELETE CASCADE,
    dimension_id TEXT NOT NULL,
    baseline_rating TEXT NOT NULL DEFAULT '',
    baseline_benchmark TEXT NOT NULL DEFAULT '',
    baseline_rationale TEXT NOT NULL DEFAULT '',
    baseline_priority TEXT NOT NULL DEFAULT '',
    baseline_origin TEXT NOT NULL DEFAULT 'manual',
    baseline_auto_json TEXT NOT NULL DEFAULT '',
    gap_note TEXT NOT NULL DEFAULT '',
    design_rating TEXT NOT NULL DEFAULT '',
    design_note TEXT NOT NULL DEFAULT '',
    design_origin TEXT NOT NULL DEFAULT '',
    design_facts_json TEXT NOT NULL DEFAULT '',
    design_auto_json TEXT NOT NULL DEFAULT '',
    release_rating TEXT NOT NULL DEFAULT '',
    release_note TEXT NOT NULL DEFAULT '',
    release_origin TEXT NOT NULL DEFAULT '',
    release_facts_json TEXT NOT NULL DEFAULT '',
    release_auto_json TEXT NOT NULL DEFAULT '',
    baseline_updated TEXT NOT NULL DEFAULT '',
    design_updated TEXT NOT NULL DEFAULT '',
    release_updated TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(version_id, dimension_id)
);
CREATE TABLE IF NOT EXISTS ledger_feedbacks(
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES ledger_products(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL REFERENCES ledger_versions(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    dimension_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '',
    suggested_rating TEXT NOT NULL DEFAULT '',
    submitted_by TEXT NOT NULL,
    submitted_by_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','decided')),
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    external_id TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS ledger_reviews(
    id TEXT PRIMARY KEY,
    feedback_id TEXT NOT NULL UNIQUE REFERENCES ledger_feedbacks(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    dimension_id TEXT NOT NULL,
    decision TEXT NOT NULL,
    reason TEXT NOT NULL,
    reviewer TEXT NOT NULL,
    reviewer_name TEXT NOT NULL,
    carry_version_id TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_pnd_adoptions(
    id TEXT PRIMARY KEY,
    review_id TEXT NOT NULL UNIQUE REFERENCES ledger_reviews(id) ON DELETE CASCADE,
    feedback_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    product_model TEXT NOT NULL DEFAULT '',
    product_line TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL,
    dimension_id TEXT NOT NULL,
    dimension_name TEXT NOT NULL,
    content TEXT NOT NULL,
    reason TEXT NOT NULL,
    suggested_rating TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    pnd_requirement_id TEXT NOT NULL DEFAULT '',
    receiver TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    receipt_at TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_audit(
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    product_id TEXT NOT NULL DEFAULT '',
    detail_json TEXT NOT NULL DEFAULT '{}',
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_scorecard_bindings(
    version_id TEXT PRIMARY KEY REFERENCES ledger_versions(id) ON DELETE CASCADE,
    scorecard_id TEXT NOT NULL,
    scorecard_revision INTEGER NOT NULL DEFAULT 0,
    scorecard_name TEXT NOT NULL DEFAULT '',
    ours_vendor_id TEXT NOT NULL DEFAULT '',
    ours_label TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL DEFAULT '{}',
    linked_by TEXT NOT NULL DEFAULT '',
    linked_by_name TEXT NOT NULL DEFAULT '',
    linked_at TEXT NOT NULL DEFAULT '',
    updated TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ledger_versions_product ON ledger_versions(product_id, created);
CREATE INDEX IF NOT EXISTS ledger_feedbacks_product ON ledger_feedbacks(product_id, created);
CREATE INDEX IF NOT EXISTS ledger_reviews_product ON ledger_reviews(product_id, created);
CREATE INDEX IF NOT EXISTS ledger_pnd_adoptions_status ON ledger_pnd_adoptions(status, created);
CREATE INDEX IF NOT EXISTS ledger_audit_product ON ledger_audit(product_id, created);
"""


class LedgerError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _stamp():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _new_id():
    return secrets.token_hex(16)


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _decode(value, default):
    if not value:
        return default
    try:
        return json.loads(value)
    except Exception:
        return default


def _clean(value, label, limit, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise LedgerError(f"{label}格式无效。", 422)
    value = value.strip()
    if required and not value:
        raise LedgerError(f"请填写{label}。", 422)
    if len(value) > limit:
        raise LedgerError(f"{label}过长。", 422)
    return value


def _rating(value, label):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise LedgerError(f"{label}评级格式无效。", 422)
    rating = value.strip().upper()
    if rating and rating not in RATINGS:
        raise LedgerError(f"{label}评级只能是 A/B/C/D。", 422)
    return rating


def _priority(value):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise LedgerError("优先级格式无效。", 422)
    priority = value.strip().upper()
    if priority and priority not in PRIORITIES:
        raise LedgerError("优先级只能是 A/B/C。", 422)
    return priority


def _check_cost_text(dimension_id, *texts):
    if dimension_id != COST_DIMENSION_ID:
        return
    for text in texts:
        if text and COST_NUMBER_RE.search(text):
            raise LedgerError(
                "成本优势仅记录市售价等级（显著优势/优势/持平/劣势）和定性依据，不得填写具体价格、成本或折扣数值。",
                422,
            )


def _dimension_label(dimension_id):
    return DIMENSION_BY_ID.get(dimension_id, {}).get("name", dimension_id)


def _like(value):
    return "%" + value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _round1(value):
    # Mirrors Math.round((n + Number.EPSILON) * 10) / 10 in web/src/lib/scorecard-math.ts.
    return math.floor((value + 2.220446049250313e-16) * 10 + 0.5) / 10


def _num_text(value):
    if value is None:
        return "未填写"
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return f"{round(value, 2):g}"
    return str(value)


def _vendor_label(vendor):
    return " ".join(part for part in (vendor.get("name"), vendor.get("model")) if part)


def _scorecard_rows(section):
    depths = {}
    rows = []
    for row in section.get("rows") or []:
        parent = row.get("parent")
        depth = ((depths.get(parent) or 0) + 1) if parent else 1
        depths[row["id"]] = depth
        levels = (section.get("levels") or {}).get(row.get("kind"))
        if levels is None or depth in levels:
            rows.append(row)
    return rows


def _scorecard_category(row, vendor_id):
    cell = (row.get("cells") or {}).get(vendor_id) or {}
    return cell.get("category") or row.get("category")


def _scorecard_raw(row, vendor_id):
    cell = (row.get("cells") or {}).get(vendor_id) or {}
    value = cell.get("value")
    if value is None:
        return None if row.get("kind") == "性能" else "不确定"
    return value


def _scorecard_score(row, vendor_id, weights):
    cell = (row.get("cells") or {}).get(vendor_id) or {}
    if cell.get("score") is not None:
        return float(cell["score"])
    value = _scorecard_raw(row, vendor_id)
    if row.get("kind") != "性能":
        maximum = float(weights.get(_scorecard_category(row, vendor_id), 0))
        if value == "具备":
            return maximum
        if value == "部分具备":
            return maximum / 2
        return 0.0
    rule = row.get("rule")
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)) or rule == "手动":
        return 0.0
    low, high = row.get("low"), row.get("high")
    if rule == "≥":
        return 10.0 if value >= low else 0.0
    if rule == "≤":
        return 10.0 if value <= low else 0.0
    offset = value - low if rule == "越大越好" else high - value
    span = high - low
    if not span:
        return 0.0
    return _round1(max(0.0, min(10.0, 10 * offset / span)))


def _scorecard_full(row, vendor_id, weights):
    if row.get("kind") == "性能":
        return 10.0
    return float(weights.get(_scorecard_category(row, vendor_id), 0))


def _scorecard_display(row, vendor_id):
    value = _scorecard_raw(row, vendor_id)
    if value is None:
        return "未填写"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return _num_text(float(value)) + (row.get("unit") or "")
    return str(value)


def _scorecard_gap(row, vendor_id, points, maximum):
    lost = round(maximum - points, 1)
    name = row.get("name") or "未命名指标"
    value = _scorecard_raw(row, vendor_id)
    if row.get("kind") == "性能":
        if value is None:
            return {"kind": "missing", "title": f"未填写：{name}",
                    "detail": f"性能值未填写，按 0 分计入（满分 10 分），失 {_num_text(lost)} 分。", "lost": lost}
        if row.get("rule") == "手动":
            return {"kind": "missing", "title": f"未评分：{name}",
                    "detail": f"性能项采用手动计分且尚未评分，按 0 分计入（满分 10 分），失 {_num_text(lost)} 分。", "lost": lost}
        requirement = f"{row.get('rule')} {_num_text(row.get('low'))}{row.get('unit') or ''}"
        return {"kind": "lost", "title": f"失分：{name}",
                "detail": f"我方 {_scorecard_display(row, vendor_id)}，要求 {requirement}，实得 {_num_text(points)} 分（满分 10 分），失 {_num_text(lost)} 分。",
                "lost": lost}
    category = _scorecard_category(row, vendor_id)
    if value == "不确定":
        return {"kind": "missing", "title": f"未确认：{name}",
                "detail": f"我方评估为「不确定」，按 0 分计入（满分 {_num_text(maximum)} 分），失 {_num_text(lost)} 分。", "lost": lost}
    if value == "不具备":
        return {"kind": "lost", "title": f"不具备：{name}",
                "detail": f"我方「不具备」（{category}类，满分 {_num_text(maximum)} 分），失 {_num_text(lost)} 分。", "lost": lost}
    if value == "部分具备":
        return {"kind": "lost", "title": f"部分具备：{name}",
                "detail": f"我方「部分具备」（{category}类），实得 {_num_text(points)} 分（满分 {_num_text(maximum)} 分），失 {_num_text(lost)} 分。",
                "lost": lost}
    return {"kind": "lost", "title": f"失分：{name}",
            "detail": f"我方「{value}」，手动评分 {_num_text(points)} 分（满分 {_num_text(maximum)} 分），失 {_num_text(lost)} 分。", "lost": lost}


def _evaluate_scorecard_document(doc, now):
    mode = doc.get("mode") if doc.get("mode") in ("single", "system") else "single"
    group = doc.get(mode) or {}
    ours = next((vendor for vendor in group.get("vendors") or [] if vendor.get("ours")), None)
    weights = doc.get("weights") or {}
    rows = [row for section in group.get("sections") or [] for row in _scorecard_rows(section)]
    results = {}
    for dimension_id in AUTO_SCORECARD_DIMENSIONS:
        rule = AUTO_SCORECARD_RULES[dimension_id]
        base = {"source": "scorecard", "dimensionId": dimension_id, "rule": rule["label"], "evaluatedAt": now}
        if not ours:
            results[dimension_id] = dict(
                base, rating="", rate=None, earned=0, full=0, metricCount=0, gapCount=1,
                gaps=[{"kind": "missing", "title": "未指定我方竞品",
                       "detail": "跑分表中尚未选择我方，无法自动评定，请先在跑分表中指定我方并重新评定。", "lost": 0}],
            )
            continue
        vendor_id = ours["id"]
        matched = []
        for row in rows:
            key = "kind" if rule["type"] == "kind" else "category"
            actual = row.get("kind") if key == "kind" else _scorecard_category(row, vendor_id)
            if actual == rule["value"]:
                matched.append(row)
        if not matched:
            results[dimension_id] = dict(
                base, rating="", rate=None, earned=0, full=0, metricCount=0, gapCount=1,
                gaps=[{"kind": "missing", "title": f"暂无{rule['label']}",
                       "detail": f"跑分表计分层级中未包含{rule['label']}，请补充指标后重新评定。", "lost": 0}],
            )
            continue
        earned = 0.0
        full = 0.0
        gaps = []
        for row in matched:
            points = _scorecard_score(row, vendor_id, weights)
            maximum = _scorecard_full(row, vendor_id, weights)
            earned += points
            full += maximum
            if maximum - points > 1e-9:
                gaps.append(_scorecard_gap(row, vendor_id, points, maximum))
        earned = round(earned, 2)
        full = round(full, 2)
        rate = round(earned / full * 100, 1) if full else None
        rating = score_grade(rate) if rate is not None else ""
        gaps.sort(key=lambda item: item["lost"], reverse=True)
        gap_count = len(gaps)
        if gap_count > SCORECARD_GAP_LIMIT:
            rest = gaps[SCORECARD_GAP_LIMIT:]
            gaps = gaps[:SCORECARD_GAP_LIMIT] + [{
                "kind": "summary",
                "title": f"另有 {len(rest)} 项失分指标",
                "detail": f"已按失分大小列出前 {SCORECARD_GAP_LIMIT} 项，其余指标可在跑分表「分析」中查看。",
                "lost": round(sum(item["lost"] for item in rest), 1),
            }]
        results[dimension_id] = dict(
            base, rating=rating, rate=rate, earned=earned, full=full,
            metricCount=len(matched), gaps=gaps, gapCount=gap_count,
        )
    return {
        "oursVendorId": ours["id"] if ours else "",
        "oursLabel": _vendor_label(ours) if ours else "",
        "dimensions": results,
    }


def _normalize_scenario_facts(raw):
    if not isinstance(raw, dict):
        raise LedgerError("请提交阶段事实内容。", 422)
    industries = raw.get("industries")
    if industries is None:
        parts = []
    elif isinstance(industries, str):
        parts = re.split(r"[，,、;；\n\r]+", industries)
    elif isinstance(industries, list):
        parts = []
        for item in industries:
            if not isinstance(item, str):
                raise LedgerError("覆盖行业格式无效。", 422)
            parts.extend(re.split(r"[，,、;；\n\r]+", item))
    else:
        raise LedgerError("覆盖行业格式无效。", 422)
    clean = []
    seen = set()
    for part in parts:
        name = part.strip()
        if not name:
            continue
        if len(name) > 30:
            raise LedgerError("单个行业名称最多 30 个字符。", 422)
        if name not in seen:
            seen.add(name)
            clean.append(name)
    if not clean:
        raise LedgerError("请至少填写 1 个覆盖行业。", 422)
    if len(clean) > 20:
        raise LedgerError("覆盖行业最多填写 20 个。", 422)
    cases = raw.get("cases", 0)
    if cases is None or cases == "":
        cases = 0
    if isinstance(cases, bool) or not isinstance(cases, int) or cases < 0 or cases > 999:
        raise LedgerError("落地案例数须为 0–999 的整数。", 422)
    note = _clean(raw.get("note"), "阶段事实说明", LIMITS["note"])
    return {"industries": clean, "cases": cases, "note": note}


def _grade_scenario_facts(facts):
    count = len(facts["industries"])
    cases = facts["cases"]
    if count <= 1:
        return "D"
    if count <= 3:
        return "C" if cases >= 1 else "D"
    if count <= 5:
        return "B" if cases >= 1 else "C"
    return "A" if cases >= 2 else "B"


def _scenario_gap(facts, rating):
    if rating == "A":
        return []
    count = len(facts["industries"])
    cases = facts["cases"]
    if rating == "D":
        target, need_count, need_cases = "C", 2, 1
    elif rating == "C":
        target, need_count, need_cases = "B", 4, 1
    else:
        target, need_count, need_cases = "A", 6, 2
    additions = []
    if need_count > count:
        additions.append(f"新增 {need_count - count} 个行业")
    if need_cases > cases:
        additions.append(f"新增 {need_cases - cases} 个落地案例")
    detail = (
        f"当前覆盖 {count} 个行业、落地 {cases} 个案例；升至 {target} 级需覆盖 "
        f"{need_count} 个及以上行业并落地 {need_cases} 个及以上案例"
    )
    if additions:
        detail += "，还需" + "、".join(additions)
    detail += "。"
    return [{"kind": "nextLevel", "title": f"距 {target} 级差距", "detail": detail, "lost": 0}]


def _evaluate_scenario_facts(raw, now):
    facts = _normalize_scenario_facts(raw)
    rating = _grade_scenario_facts(facts)
    gaps = _scenario_gap(facts, rating)
    return facts, {
        "source": "scenarioFacts",
        "dimensionId": "DIM-02",
        "rating": rating,
        "industryCount": len(facts["industries"]),
        "caseCount": facts["cases"],
        "rule": SCENARIO_RULE_TEXT,
        "gaps": gaps,
        "gapCount": len(gaps),
        "evaluatedAt": now,
    }


class CompetitivenessStore:
    def __init__(self, data_dir):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "competitiveness.sqlite3"
        with self.db() as db:
            db.executescript(SCHEMA)
            columns = {row["name"] for row in db.execute("PRAGMA table_info(ledger_dimensions)").fetchall()}
            for name, ddl in DIMENSION_COLUMN_MIGRATIONS:
                if name not in columns:
                    db.execute(f"ALTER TABLE ledger_dimensions ADD COLUMN {name} {ddl}")
            columns = {row["name"] for row in db.execute("PRAGMA table_info(ledger_feedbacks)").fetchall()}
            for name, ddl in FEEDBACK_COLUMN_MIGRATIONS:
                if name not in columns:
                    db.execute(f"ALTER TABLE ledger_feedbacks ADD COLUMN {name} {ddl}")
            db.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS ledger_feedbacks_external "
                "ON ledger_feedbacks(source, external_id) WHERE external_id <> ''"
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

    # ---------------- permissions and audit ----------------
    @staticmethod
    def _is_admin(account):
        return bool(account) and account.get("role") == "admin" and not account.get("must_change_password")

    def _can_submit(self, account):
        return self._can_manage(account)

    def _can_manage(self, account):
        if not account or account.get("must_change_password"):
            return False
        return self._is_admin(account) or "bg" in (account.get("modules") or [])

    @staticmethod
    def _actor(account):
        return (account.get("id") or "", account.get("name") or account.get("login") or "")

    def _audit(self, db, actor_id, actor_name, action, target_type, target_id, product_id="", detail=None):
        db.execute(
            '''INSERT INTO ledger_audit(id,actor,actor_name,action,target_type,target_id,product_id,detail_json,created)
               VALUES(?,?,?,?,?,?,?,?,?)''',
            (_new_id(), actor_id, actor_name, action, target_type, target_id, product_id, _json(detail or {}), _stamp()),
        )

    # ---------------- core helpers ----------------
    def _ensure_dimensions(self, db, version_id, now):
        for dim in DIMENSIONS:
            db.execute(
                "INSERT OR IGNORE INTO ledger_dimensions(version_id,dimension_id) VALUES(?,?)",
                (version_id, dim["id"]),
            )
        return now

    def _dimension_rows(self, db, version_id):
        rows = db.execute(
            "SELECT * FROM ledger_dimensions WHERE version_id=?", (version_id,)
        ).fetchall()
        by_id = {row["dimension_id"]: row for row in rows}
        if len(by_id) != len(DIMENSIONS):
            self._ensure_dimensions(db, version_id, _stamp())
            rows = db.execute(
                "SELECT * FROM ledger_dimensions WHERE version_id=?", (version_id,)
            ).fetchall()
            by_id = {row["dimension_id"]: row for row in rows}
        return [by_id[dim["id"]] for dim in DIMENSIONS if dim["id"] in by_id]

    @staticmethod
    def _dimension_view(row):
        dimension = DIMENSION_BY_ID[row["dimension_id"]]
        baseline = row["baseline_rating"]
        design = row["design_rating"]
        release = row["release_rating"]
        baseline_origin = row["baseline_origin"] or "manual"
        baseline_auto = _decode(row["baseline_auto_json"], None)
        design_facts = _decode(row["design_facts_json"], None)
        design_auto = _decode(row["design_auto_json"], None)
        release_facts = _decode(row["release_facts_json"], None)
        release_auto = _decode(row["release_auto_json"], None)
        if release:
            current, stage = release, "release"
        elif design:
            current, stage = design, "design"
        elif baseline:
            current, stage = baseline, "baseline"
        else:
            current, stage = "", ""
        levels = dimension.get("levels", {})
        gaps = []

        def add_gaps(source, auto):
            if not isinstance(auto, dict):
                return
            for gap in auto.get("gaps") or []:
                if not isinstance(gap, dict):
                    continue
                gaps.append({
                    "source": source,
                    "kind": gap.get("kind", "lost"),
                    "title": gap.get("title", ""),
                    "detail": gap.get("detail", ""),
                })

        if isinstance(baseline_auto, dict):
            add_gaps("scorecard", baseline_auto)
        if stage == "design" and row["design_origin"] == "facts":
            add_gaps("stage_design", design_auto)
        if stage == "release" and row["release_origin"] == "facts":
            add_gaps("stage_release", release_auto)
        if current in RATINGS:
            order = list(RATINGS)
            for letter in reversed(order[:order.index(current)]):
                standard = (levels.get(letter) or "").strip()
                if standard and standard not in ("/", "-", "—"):
                    gaps.append({
                        "source": "standard",
                        "kind": "standard",
                        "title": f"距 {letter} 级标准",
                        "detail": standard,
                    })
                    break
        gap_note = row["gap_note"] or ""
        if gap_note:
            gaps.append({"source": "manual", "kind": "note", "title": "企划补充", "detail": gap_note})
        return {
            "dimensionId": dimension["id"],
            "key": dimension["key"],
            "name": dimension["name"],
            "isCost": dimension["id"] == COST_DIMENSION_ID,
            "levels": levels,
            "baseline": {
                "rating": baseline,
                "benchmark": row["baseline_benchmark"],
                "rationale": row["baseline_rationale"],
                "priority": row["baseline_priority"],
                "origin": baseline_origin,
                "auto": baseline_auto if isinstance(baseline_auto, dict) else None,
                "updated": row["baseline_updated"],
            },
            "design": {
                "rating": design,
                "note": row["design_note"],
                "origin": row["design_origin"] or "manual",
                "facts": design_facts if isinstance(design_facts, dict) else None,
                "auto": design_auto if isinstance(design_auto, dict) else None,
                "updated": row["design_updated"],
            },
            "release": {
                "rating": release,
                "note": row["release_note"],
                "origin": row["release_origin"] or "manual",
                "facts": release_facts if isinstance(release_facts, dict) else None,
                "auto": release_auto if isinstance(release_auto, dict) else None,
                "updated": row["release_updated"],
            },
            "gapNote": gap_note,
            "gaps": gaps,
            "current": {
                "rating": current,
                "stage": stage,
                "level": levels.get(current, ""),
                "costBand": COST_BANDS.get(current, "") if dimension["id"] == COST_DIMENSION_ID else "",
            },
        }

    @staticmethod
    def _stage_score(dimensions, key):
        ratings = [item[key]["rating"] for item in dimensions if item[key]["rating"]]
        if not ratings:
            return {"score": None, "grade": "", "ratedCount": 0}
        score = score_ratings(ratings)
        return {"score": score, "grade": score_grade(score), "ratedCount": len(ratings)}

    @classmethod
    def _scores(cls, dimensions):
        return {
            "baseline": cls._stage_score(dimensions, "baseline"),
            "design": cls._stage_score(dimensions, "design"),
            "release": cls._stage_score(dimensions, "release"),
            "current": cls._stage_score(dimensions, "current"),
        }

    def _version_view(self, db, product, version_row, include_feedbacks=False):
        self._ensure_dimensions(db, version_row["id"], _stamp())
        dimensions = [self._dimension_view(row) for row in self._dimension_rows(db, version_row["id"])]
        scores = self._scores(dimensions)
        counts = {
            "baselineCount": sum(1 for item in dimensions if item["baseline"]["rating"]),
            "designCount": sum(1 for item in dimensions if item["design"]["rating"]),
            "releaseCount": sum(1 for item in dimensions if item["release"]["rating"]),
            "currentCount": scores["current"]["ratedCount"],
        }
        pending = db.execute(
            "SELECT count(*) FROM ledger_feedbacks WHERE version_id=? AND status='pending'",
            (version_row["id"],),
        ).fetchone()[0]
        total_feedback = db.execute(
            "SELECT count(*) FROM ledger_feedbacks WHERE version_id=?", (version_row["id"],)
        ).fetchone()[0]
        carry = _decode(version_row["carry_json"], [])
        binding_row = db.execute(
            "SELECT * FROM ledger_scorecard_bindings WHERE version_id=?", (version_row["id"],)
        ).fetchone()
        result = {
            "id": version_row["id"],
            "version": version_row["version"],
            "baselineSource": version_row["baseline_source"],
            "createdBy": version_row["created_by"],
            "createdByName": version_row["created_by_name"],
            "created": version_row["created"],
            "updated": version_row["updated"],
            "score": scores["current"]["score"],
            "grade": scores["current"]["grade"],
            "ratedCount": scores["current"]["ratedCount"],
            "scores": scores,
            "counts": counts,
            "pendingFeedbackCount": pending,
            "feedbackCount": total_feedback,
            "carryForward": carry,
            "scorecard": self._binding_view(binding_row) if binding_row else None,
        }
        if include_feedbacks:
            rows = db.execute(
                "SELECT * FROM ledger_feedbacks WHERE version_id=? ORDER BY created DESC, rowid DESC",
                (version_row["id"],),
            ).fetchall()
            result["dimensions"] = dimensions
            result["feedbacks"] = [self._feedback_view(db, row) for row in rows]
        return result

    def _version_summaries(self, db, product_id):
        rows = db.execute(
            "SELECT * FROM ledger_versions WHERE product_id=? ORDER BY created DESC, rowid DESC",
            (product_id,),
        ).fetchall()
        return [self._version_view(db, None, row) for row in rows]

    @staticmethod
    def _binding_view(row):
        return {
            "id": row["scorecard_id"],
            "name": row["scorecard_name"],
            "revision": row["scorecard_revision"],
            "oursVendorId": row["ours_vendor_id"],
            "oursLabel": row["ours_label"],
            "linkedBy": row["linked_by"],
            "linkedByName": row["linked_by_name"],
            "linkedAt": row["linked_at"],
            "updated": row["updated"],
        }

    def _product_row(self, db, product_id):
        row = db.execute("SELECT * FROM ledger_products WHERE id=?", (product_id,)).fetchone()
        if not row:
            raise LedgerError("产品台账不存在或不可访问。", 404)
        return row

    def _version_row(self, db, product_id, version_id):
        row = db.execute(
            "SELECT * FROM ledger_versions WHERE id=? AND product_id=?", (version_id, product_id)
        ).fetchone()
        if not row:
            raise LedgerError("产品版本不存在或不可访问。", 404)
        return row

    def _latest_version(self, db, product_id):
        row = db.execute(
            "SELECT * FROM ledger_versions WHERE product_id=? ORDER BY created DESC, rowid DESC LIMIT 1",
            (product_id,),
        ).fetchone()
        if not row:
            raise LedgerError("产品版本不存在或不可访问。", 404)
        return row

    def _feedback_view(self, db, row):
        review_row = db.execute(
            "SELECT * FROM ledger_reviews WHERE feedback_id=?", (row["id"],)
        ).fetchone()
        return {
            "id": row["id"],
            "productId": row["product_id"],
            "versionId": row["version_id"],
            "version": row["version"],
            "dimensionId": row["dimension_id"],
            "dimensionName": _dimension_label(row["dimension_id"]),
            "isCost": row["dimension_id"] == COST_DIMENSION_ID,
            "kind": row["kind"],
            "kindLabel": FEEDBACK_KIND_LABELS.get(row["kind"], row["kind"]),
            "content": row["content"],
            "evidence": row["evidence"],
            "suggestedRating": row["suggested_rating"],
            "submittedBy": row["submitted_by"],
            "submittedByName": row["submitted_by_name"],
            "status": row["status"],
            "source": row["source"] or MANUAL_SOURCE,
            "externalId": row["external_id"] or "",
            "syncedAt": row["synced_at"] or "",
            "created": row["created"],
            "updated": row["updated"],
            "review": self._review_view(review_row) if review_row else None,
        }

    @staticmethod
    def _review_view(row):
        return {
            "id": row["id"],
            "feedbackId": row["feedback_id"],
            "productId": row["product_id"],
            "versionId": row["version_id"],
            "dimensionId": row["dimension_id"],
            "decision": row["decision"],
            "decisionLabel": DECISION_LABELS.get(row["decision"], row["decision"]),
            "reason": row["reason"],
            "reviewer": row["reviewer"],
            "reviewerName": row["reviewer_name"],
            "carryVersionId": row["carry_version_id"],
            "carried": bool(row["carry_version_id"]),
            "created": row["created"],
        }

    def _carry_view(self, row):
        return {
            "reviewId": row["id"],
            "feedbackId": row["feedback_id"],
            "dimensionId": row["dimension_id"],
            "dimensionName": _dimension_label(row["dimension_id"]),
            "kindLabel": FEEDBACK_KIND_LABELS.get(row["kind"], row["kind"]),
            "content": row["content"],
            "reason": row["reason"],
            "suggestedRating": row["suggested_rating"],
            "reviewerName": row["reviewer_name"],
            "created": row["created"],
            "carried": bool(row["carry_version_id"]),
        }

    def _pending_carry(self, db, product_id):
        rows = db.execute(
            '''SELECT r.*, f.content AS content, f.kind AS kind, f.suggested_rating AS suggested_rating
               FROM ledger_reviews r JOIN ledger_feedbacks f ON f.id=r.feedback_id
               WHERE r.product_id=? AND r.decision='adopt_now' AND r.carry_version_id=''
               ORDER BY r.created DESC, r.rowid DESC''',
            (product_id,),
        ).fetchall()
        return [self._carry_view(row) for row in rows]

    @staticmethod
    def _adoption_view(row):
        return {
            "id": row["id"],
            "reviewId": row["review_id"],
            "feedbackId": row["feedback_id"],
            "productId": row["product_id"],
            "versionId": row["version_id"],
            "productName": row["product_name"],
            "productModel": row["product_model"],
            "productLine": row["product_line"],
            "version": row["version"],
            "dimensionId": row["dimension_id"],
            "dimensionName": row["dimension_name"],
            "content": row["content"],
            "reason": row["reason"],
            "suggestedRating": row["suggested_rating"],
            "status": row["status"],
            "pndRequirementId": row["pnd_requirement_id"],
            "receiver": row["receiver"],
            "note": row["note"],
            "receiptAt": row["receipt_at"],
            "created": row["created"],
            "updated": row["updated"],
        }

    # ---------------- public API ----------------
    def meta(self, account):
        return {
            "dimensions": [
                {
                    "id": dim["id"],
                    "key": dim["key"],
                    "name": dim["name"],
                    "levels": dim["levels"],
                    "isCost": dim["id"] == COST_DIMENSION_ID,
                }
                for dim in DIMENSIONS
            ],
            "ratingValues": RATING_VALUE,
            "ratings": list(RATINGS),
            "costBands": COST_BANDS,
            "gradeThresholds": list(GRADE_THRESHOLDS),
            "priorities": PRIORITIES,
            "autoScorecardDimensions": list(AUTO_SCORECARD_DIMENSIONS),
            "stageFactDimensions": list(STAGE_FACT_DIMENSIONS),
            "scenarioRuleText": SCENARIO_RULE_TEXT,
            "feedbackKinds": [{"key": key, "label": label} for key, label in FEEDBACK_KINDS],
            "decisions": [
                {"key": key, "label": label} for key, label in DECISIONS
            ],
            "permissions": {
                "canManage": self._can_manage(account),
                "canReview": self._can_manage(account),
                "canSubmitFeedback": self._can_submit(account),
            },
        }

    def export_profiles(self):
        """Read-only snapshot of every product's latest version for derived knowledge profiles."""
        with self.db() as db:
            rows = db.execute(
                "SELECT * FROM ledger_products ORDER BY updated DESC, name ASC"
            ).fetchall()
            profiles = []
            for product in rows:
                try:
                    latest = self._latest_version(db, product["id"])
                except LedgerError:
                    continue
                view = self._version_view(db, None, latest, include_feedbacks=True)
                profiles.append({
                    "product": {
                        "id": product["id"],
                        "name": product["name"],
                        "model": product["model"],
                        "productLine": product["product_line"],
                        "created": product["created"],
                        "updated": product["updated"],
                    },
                    "version": {
                        key: value for key, value in view.items()
                        if key not in ("dimensions", "feedbacks")
                    },
                    "dimensions": view["dimensions"],
                    "feedbacks": view["feedbacks"],
                })
            return profiles

    def list_products(self, account, q="", line=""):
        q = _clean(q, "关键词", 120)
        line = _clean(line, "产品线", 120)
        with self.db() as db:
            rows = db.execute(
                "SELECT * FROM ledger_products ORDER BY updated DESC, rowid DESC"
            ).fetchall()
            all_items = []
            for product in rows:
                try:
                    latest = self._latest_version(db, product["id"])
                except LedgerError:
                    continue
                version = self._version_view(db, product, latest)
                dimension_views = [
                    self._dimension_view(row) for row in self._dimension_rows(db, latest["id"])
                ]
                pending = db.execute(
                    "SELECT count(*) FROM ledger_feedbacks WHERE product_id=? AND status='pending'",
                    (product["id"],),
                ).fetchone()[0]
                carry = db.execute(
                    '''SELECT count(*) FROM ledger_reviews
                       WHERE product_id=? AND decision='adopt_now' AND carry_version_id='' ''',
                    (product["id"],),
                ).fetchone()[0]
                all_items.append({
                    "id": product["id"],
                    "name": product["name"],
                    "model": product["model"],
                    "productLine": product["product_line"],
                    "owner": product["owner"],
                    "ownerName": product["owner_name"],
                    "created": product["created"],
                    "updated": product["updated"],
                    "latestVersion": {
                        "id": version["id"],
                        "version": version["version"],
                        "baselineSource": version["baselineSource"],
                        "created": version["created"],
                        "updated": version["updated"],
                        "score": version["score"],
                        "grade": version["grade"],
                        "ratedCount": version["ratedCount"],
                        "scores": version["scores"],
                        "counts": version["counts"],
                        "ratings": [
                            {
                                "dimensionId": item["dimensionId"],
                                "name": item["name"],
                                "rating": item["current"]["rating"],
                                "stage": item["current"]["stage"],
                                "costBand": item["current"]["costBand"],
                            }
                            for item in dimension_views
                        ],
                    },
                    "pendingFeedbackCount": pending,
                    "carryForwardCount": carry,
                })
            lines = sorted({item["productLine"] for item in all_items if item["productLine"]})
            scoped = [item for item in all_items if not line or item["productLine"] == line]
            if q:
                needle = q.lower()
                scoped = [
                    item for item in scoped
                    if needle in item["name"].lower()
                    or needle in item["model"].lower()
                    or needle in item["productLine"].lower()
                ]
            scored = [item["latestVersion"]["score"] for item in all_items if item["latestVersion"]["score"] is not None]
            stats = {
                "productCount": len(all_items),
                "averageScore": round(sum(scored) / len(scored), 1) if scored else None,
                "aLevelCount": sum(
                    1 for item in all_items if item["latestVersion"].get("grade") == "A"
                ),
                "pendingFeedbacks": sum(item["pendingFeedbackCount"] for item in all_items),
                "carryForwardCount": sum(item["carryForwardCount"] for item in all_items),
            }
            return {
                "items": scoped,
                "lines": lines,
                "stats": stats,
                "permissions": {
                    "canManage": self._can_manage(account),
                    "canSubmitFeedback": self._can_submit(account),
                },
            }

    def create_product(self, account, payload):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可建立产品台账与目标基线。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        name = _clean(payload.get("name"), "产品名称", LIMITS["name"], required=True)
        model = _clean(payload.get("model"), "产品型号", LIMITS["model"])
        product_line = _clean(payload.get("productLine"), "产品线", LIMITS["productLine"])
        version = _clean(payload.get("version") or DEFAULT_VERSION, "版本", LIMITS["version"], required=True)
        baseline_source = _clean(payload.get("baselineSource"), "基线依据", LIMITS["baselineSource"])
        now = _stamp()
        actor_id, actor_name = self._actor(account)
        with self.db() as db:
            conflict = db.execute(
                "SELECT id FROM ledger_products WHERE name=? AND model=?", (name, model)
            ).fetchone()
            if conflict:
                raise LedgerError("同名同型号的产品台账已存在，请直接在其下新建版本或维护目标基线。", 409)
            product_id = _new_id()
            version_id = _new_id()
            db.execute(
                '''INSERT INTO ledger_products(id,name,model,product_line,owner,owner_name,created,updated)
                   VALUES(?,?,?,?,?,?,?,?)''',
                (product_id, name, model, product_line, actor_id, actor_name, now, now),
            )
            db.execute(
                '''INSERT INTO ledger_versions(id,product_id,version,baseline_source,created_by,created_by_name,created,updated)
                   VALUES(?,?,?,?,?,?,?,?)''',
                (version_id, product_id, version, baseline_source, actor_id, actor_name, now, now),
            )
            self._ensure_dimensions(db, version_id, now)
            self._audit(db, actor_id, actor_name, "product_create", "product", product_id, product_id, {
                "name": name, "model": model, "productLine": product_line, "version": version,
            })
        return self.get_product(account, product_id, version_id=version_id)

    def get_product(self, account, product_id, version_id=""):
        with self.db() as db:
            product = self._product_row(db, product_id)
            if version_id:
                selected = self._version_row(db, product_id, version_id)
            else:
                selected = self._latest_version(db, product_id)
            versions = self._version_summaries(db, product_id)
            selected_included = any(item["id"] == selected["id"] for item in versions)
            detail = self._version_view(db, product, selected, include_feedbacks=True)
            if not selected_included:
                versions.insert(0, {k: v for k, v in detail.items() if k not in ("dimensions", "feedbacks")})
            return {
                "product": {
                    "id": product["id"],
                    "name": product["name"],
                    "model": product["model"],
                    "productLine": product["product_line"],
                    "owner": product["owner"],
                    "ownerName": product["owner_name"],
                    "created": product["created"],
                    "updated": product["updated"],
                },
                "versions": versions,
                "version": {
                    key: value for key, value in detail.items() if key not in ("dimensions", "feedbacks")
                },
                "dimensions": detail["dimensions"],
                "feedbacks": detail["feedbacks"],
                "pendingCarryForward": self._pending_carry(db, product_id),
                "permissions": {
                    "canManage": self._can_manage(account),
                    "canReview": self._can_manage(account),
                    "canSubmitFeedback": self._can_submit(account),
                },
            }

    def create_version(self, account, product_id, payload):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可创建新版本。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        version = _clean(payload.get("version"), "版本", LIMITS["version"], required=True)
        baseline_source = _clean(payload.get("baselineSource"), "基线依据", LIMITS["baselineSource"])
        now = _stamp()
        actor_id, actor_name = self._actor(account)
        with self.db() as db:
            product = self._product_row(db, product_id)
            if db.execute(
                "SELECT 1 FROM ledger_versions WHERE product_id=? AND version=?", (product_id, version)
            ).fetchone():
                raise LedgerError("该产品已存在相同版本号。", 409)
            previous = db.execute(
                "SELECT * FROM ledger_versions WHERE product_id=? ORDER BY created DESC, rowid DESC LIMIT 1",
                (product_id,),
            ).fetchone()
            previous_dims = {}
            previous_binding = None
            if previous:
                previous_dims = {
                    row["dimension_id"]: row for row in self._dimension_rows(db, previous["id"])
                }
                previous_binding = db.execute(
                    "SELECT * FROM ledger_scorecard_bindings WHERE version_id=?", (previous["id"],)
                ).fetchone()
            version_id = _new_id()
            db.execute(
                '''INSERT INTO ledger_versions(id,product_id,version,baseline_source,created_by,created_by_name,created,updated)
                   VALUES(?,?,?,?,?,?,?,?)''',
                (version_id, product_id, version, baseline_source, actor_id, actor_name, now, now),
            )
            self._ensure_dimensions(db, version_id, now)
            for dimension in DIMENSIONS:
                prev = previous_dims.get(dimension["id"])
                if prev and prev["baseline_rating"]:
                    db.execute(
                        '''UPDATE ledger_dimensions
                           SET baseline_rating=?, baseline_benchmark=?, baseline_rationale=?, baseline_priority=?,
                               baseline_origin=?, baseline_auto_json=?, gap_note=?, baseline_updated=?
                           WHERE version_id=? AND dimension_id=?''',
                        (prev["baseline_rating"], prev["baseline_benchmark"], prev["baseline_rationale"],
                         prev["baseline_priority"], prev["baseline_origin"] or "manual",
                         prev["baseline_auto_json"], prev["gap_note"], prev["baseline_updated"],
                         version_id, dimension["id"]),
                    )
                elif prev and prev["gap_note"]:
                    db.execute(
                        "UPDATE ledger_dimensions SET gap_note=? WHERE version_id=? AND dimension_id=?",
                        (prev["gap_note"], version_id, dimension["id"]),
                    )
            if previous_binding:
                db.execute(
                    '''INSERT INTO ledger_scorecard_bindings(version_id,scorecard_id,scorecard_revision,scorecard_name,
                           ours_vendor_id,ours_label,snapshot_json,linked_by,linked_by_name,linked_at,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?)''',
                    (version_id, previous_binding["scorecard_id"], previous_binding["scorecard_revision"],
                     previous_binding["scorecard_name"], previous_binding["ours_vendor_id"],
                     previous_binding["ours_label"], previous_binding["snapshot_json"],
                     previous_binding["linked_by"], previous_binding["linked_by_name"], now, now),
                )
            carry_rows = db.execute(
                '''SELECT r.*, f.content AS content, f.kind AS kind, f.suggested_rating AS suggested_rating
                   FROM ledger_reviews r JOIN ledger_feedbacks f ON f.id=r.feedback_id
                   WHERE r.product_id=? AND r.decision='adopt_now' AND r.carry_version_id=''
                   ORDER BY r.created, r.rowid''',
                (product_id,),
            ).fetchall()
            carry = []
            for row in carry_rows:
                db.execute(
                    "UPDATE ledger_reviews SET carry_version_id=? WHERE id=?", (version_id, row["id"])
                )
                carry.append({
                    "reviewId": row["id"],
                    "feedbackId": row["feedback_id"],
                    "dimensionId": row["dimension_id"],
                    "dimensionName": _dimension_label(row["dimension_id"]),
                    "kindLabel": FEEDBACK_KIND_LABELS.get(row["kind"], row["kind"]),
                    "content": row["content"],
                    "reason": row["reason"],
                    "suggestedRating": row["suggested_rating"],
                    "reviewerName": row["reviewer_name"],
                    "created": row["created"],
                })
            db.execute(
                "UPDATE ledger_versions SET carry_json=?, updated=? WHERE id=?",
                (_json(carry), now, version_id),
            )
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_id))
            self._audit(db, actor_id, actor_name, "version_create", "version", version_id, product_id, {
                "version": version,
                "copiedBaselineFrom": previous["version"] if previous else "",
                "scorecardCopied": bool(previous_binding),
                "carriedForward": len(carry),
                "productName": product["name"],
            })
        return self.get_product(account, product_id, version_id=version_id)

    def save_baseline(self, account, product_id, version_id, payload):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可维护目标基线。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        items = payload.get("dimensions")
        if not isinstance(items, list) or not items:
            raise LedgerError("请提交目标基线维度列表。", 422)
        if len(items) > len(DIMENSIONS):
            raise LedgerError("目标基线维度数量超出范围。", 422)
        normalized = {}
        for item in items:
            if not isinstance(item, dict):
                raise LedgerError("目标基线维度格式无效。", 422)
            dimension_id = item.get("dimensionId")
            if dimension_id not in DIMENSION_BY_ID:
                raise LedgerError("目标基线包含未知维度。", 422)
            if dimension_id in normalized:
                raise LedgerError("目标基线包含重复维度。", 422)
            label = _dimension_label(dimension_id)
            rating = _rating(item.get("rating"), label)
            benchmark = _clean(item.get("benchmark"), f"{label}对标竞品", LIMITS["benchmark"])
            rationale = _clean(item.get("rationale"), f"{label}评定依据", LIMITS["rationale"])
            priority = _priority(item.get("priority"))
            gap_note = _clean(item.get("gapNote"), f"{label}不足项补充说明", LIMITS["gapNote"])
            _check_cost_text(dimension_id, benchmark, rationale, gap_note)
            normalized[dimension_id] = {
                "rating": rating,
                "benchmark": benchmark,
                "rationale": rationale,
                "priority": priority,
                "gapNote": gap_note,
            }
        now = _stamp()
        actor_id, actor_name = self._actor(account)
        with self.db() as db:
            self._product_row(db, product_id)
            version_row = self._version_row(db, product_id, version_id)
            self._ensure_dimensions(db, version_id, now)
            if "baselineSource" in payload:
                source = _clean(payload.get("baselineSource"), "基线依据", LIMITS["baselineSource"])
                db.execute(
                    "UPDATE ledger_versions SET baseline_source=?, updated=? WHERE id=?",
                    (source, now, version_id),
                )
            else:
                source = version_row["baseline_source"]
                db.execute("UPDATE ledger_versions SET updated=? WHERE id=?", (now, version_id))
            for dimension_id, item in normalized.items():
                existing = db.execute(
                    "SELECT baseline_origin, baseline_rating FROM ledger_dimensions WHERE version_id=? AND dimension_id=?",
                    (version_id, dimension_id),
                ).fetchone()
                if (
                    existing
                    and (existing["baseline_origin"] or "manual") == "scorecard"
                    and item["rating"] != existing["baseline_rating"]
                ):
                    label = _dimension_label(dimension_id)
                    raise LedgerError(f"「{label}」当前由跑分表自动评定，请通过「重新评定」更新等级。", 409)
                db.execute(
                    '''UPDATE ledger_dimensions
                       SET baseline_rating=?, baseline_benchmark=?, baseline_rationale=?, baseline_priority=?,
                           gap_note=?, baseline_updated=?
                       WHERE version_id=? AND dimension_id=?''',
                    (item["rating"], item["benchmark"], item["rationale"], item["priority"],
                     item["gapNote"], now, version_id, dimension_id),
                )
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_id))
            self._audit(db, actor_id, actor_name, "baseline_save", "version", version_id, product_id, {
                "version": version_row["version"],
                "baselineSource": source,
                "ratings": {key: value["rating"] for key, value in normalized.items()},
            })
        return self.get_product(account, product_id, version_id=version_id)

    def list_scorecards(self, account):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可查看跑分表。", 403)
        path = self.data_dir / "competitor-scorecard.sqlite3"
        if not path.exists():
            return {"items": []}
        try:
            items = Scorecards(path).listing(account["id"])
        except ScorecardError as exc:
            raise LedgerError(str(exc), exc.status) from exc
        return {
            "items": [
                {
                    "id": item["id"],
                    "name": item["name"],
                    "mode": item["mode"],
                    "revision": item["revision"],
                    "vendors": item["vendors"],
                    "metrics": item["metrics"],
                    "updated": item["updated"],
                    "example": item["example"],
                }
                for item in items
            ]
        }

    def bind_scorecard(self, account, product_id, version_id, payload):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可绑定跑分表。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        scorecard_id = payload.get("scorecardId")
        if not isinstance(scorecard_id, str) or not re.fullmatch(r"[a-f0-9]{32}", scorecard_id.strip()):
            raise LedgerError("请选择要绑定的跑分表。", 422)
        scorecard_id = scorecard_id.strip()
        path = self.data_dir / "competitor-scorecard.sqlite3"
        if not path.exists():
            raise LedgerError("尚未创建跑分表，请先在竞品跑分表中新建、导入或使用示例。", 404)
        actor_id, actor_name = self._actor(account)
        try:
            scorecard = Scorecards(path).read(actor_id, scorecard_id)
        except ScorecardError as exc:
            raise LedgerError(str(exc), exc.status) from exc
        doc = scorecard.get("document") or {}
        revision = int(scorecard.get("revision") or 0)
        now = _stamp()
        evaluation = _evaluate_scorecard_document(doc, now)
        with self.db() as db:
            product = self._product_row(db, product_id)
            self._version_row(db, product_id, version_id)
            self._ensure_dimensions(db, version_id, now)
            for dimension_id, result in evaluation["dimensions"].items():
                if result["rating"]:
                    db.execute(
                        '''UPDATE ledger_dimensions
                           SET baseline_rating=?, baseline_origin='scorecard', baseline_auto_json=?, baseline_updated=?
                           WHERE version_id=? AND dimension_id=?''',
                        (result["rating"], _json(result), now, version_id, dimension_id),
                    )
                else:
                    db.execute(
                        '''UPDATE ledger_dimensions
                           SET baseline_origin='manual', baseline_auto_json=?
                           WHERE version_id=? AND dimension_id=?''',
                        (_json(result), version_id, dimension_id),
                    )
            existing = db.execute(
                "SELECT * FROM ledger_scorecard_bindings WHERE version_id=?", (version_id,)
            ).fetchone()
            linked_at = existing["linked_at"] if existing and existing["linked_at"] else now
            mode = doc.get("mode") if doc.get("mode") in ("single", "system") else "single"
            snapshot = {
                "mode": mode,
                "weights": doc.get("weights") or {},
                "vendors": len(((doc.get(mode) or {}).get("vendors") or [])),
                "dimensions": {
                    key: {
                        "rating": value["rating"],
                        "rate": value["rate"],
                        "earned": value["earned"],
                        "full": value["full"],
                        "metricCount": value["metricCount"],
                    }
                    for key, value in evaluation["dimensions"].items()
                },
            }
            db.execute(
                '''INSERT INTO ledger_scorecard_bindings(version_id,scorecard_id,scorecard_revision,scorecard_name,
                       ours_vendor_id,ours_label,snapshot_json,linked_by,linked_by_name,linked_at,updated)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(version_id) DO UPDATE SET
                       scorecard_id=excluded.scorecard_id, scorecard_revision=excluded.scorecard_revision,
                       scorecard_name=excluded.scorecard_name, ours_vendor_id=excluded.ours_vendor_id,
                       ours_label=excluded.ours_label, snapshot_json=excluded.snapshot_json,
                       linked_by=excluded.linked_by, linked_by_name=excluded.linked_by_name,
                       updated=excluded.updated''',
                (version_id, scorecard_id, revision, scorecard.get("name") or "",
                 evaluation["oursVendorId"], evaluation["oursLabel"], _json(snapshot),
                 actor_id, actor_name, linked_at, now),
            )
            db.execute("UPDATE ledger_versions SET updated=? WHERE id=?", (now, version_id))
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_id))
            self._audit(
                db, actor_id, actor_name, "scorecard_evaluate" if existing else "scorecard_bind",
                "version", version_id, product_id,
                {
                    "scorecardId": scorecard_id,
                    "scorecardName": scorecard.get("name") or "",
                    "scorecardRevision": revision,
                    "oursLabel": evaluation["oursLabel"],
                    "ratings": {key: value["rating"] for key, value in evaluation["dimensions"].items()},
                    "rates": {key: value["rate"] for key, value in evaluation["dimensions"].items()},
                    "productName": product["name"],
                },
            )
        return self.get_product(account, product_id, version_id=version_id)

    def unbind_scorecard(self, account, product_id, version_id):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可解绑跑分表。", 403)
        now = _stamp()
        actor_id, actor_name = self._actor(account)
        with self.db() as db:
            product = self._product_row(db, product_id)
            version_row = self._version_row(db, product_id, version_id)
            existing = db.execute(
                "SELECT * FROM ledger_scorecard_bindings WHERE version_id=?", (version_id,)
            ).fetchone()
            if not existing:
                raise LedgerError("当前版本未绑定跑分表。", 409)
            db.execute("DELETE FROM ledger_scorecard_bindings WHERE version_id=?", (version_id,))
            db.execute(
                "UPDATE ledger_dimensions SET baseline_origin='manual', baseline_auto_json='' "
                "WHERE version_id=? AND baseline_origin='scorecard'",
                (version_id,),
            )
            db.execute("UPDATE ledger_versions SET updated=? WHERE id=?", (now, version_id))
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_id))
            self._audit(db, actor_id, actor_name, "scorecard_unbind", "version", version_id, product_id, {
                "scorecardId": existing["scorecard_id"],
                "scorecardName": existing["scorecard_name"],
                "version": version_row["version"],
                "productName": product["name"],
            })
        return self.get_product(account, product_id, version_id=version_id)

    def save_stage_facts(self, account, product_id, version_id, payload):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可补充阶段信息。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        dimension_id = _clean(payload.get("dimensionId"), "竞争力维度", 32, required=True)
        if dimension_id not in STAGE_FACT_DIMENSIONS:
            raise LedgerError("该维度暂未配置阶段事实自动评定规则。", 422)
        stage = _clean(payload.get("stage"), "阶段", 16, required=True)
        if stage not in ("design", "release"):
            raise LedgerError("阶段只能是 design 或 release。", 422)
        now = _stamp()
        facts, auto = _evaluate_scenario_facts(payload.get("facts"), now)
        note = facts["note"]
        actor_id, actor_name = self._actor(account)
        columns = {
            "design": ("design_rating", "design_note", "design_origin", "design_facts_json",
                       "design_auto_json", "design_updated"),
            "release": ("release_rating", "release_note", "release_origin", "release_facts_json",
                        "release_auto_json", "release_updated"),
        }[stage]
        with self.db() as db:
            product = self._product_row(db, product_id)
            version_row = self._version_row(db, product_id, version_id)
            self._ensure_dimensions(db, version_id, now)
            existing = db.execute(
                "SELECT * FROM ledger_dimensions WHERE version_id=? AND dimension_id=?",
                (version_id, dimension_id),
            ).fetchone()
            if not note and existing and existing[columns[1]]:
                note = existing[columns[1]]
            db.execute(
                f"UPDATE ledger_dimensions SET {columns[0]}=?, {columns[1]}=?, {columns[2]}='facts', "
                f"{columns[3]}=?, {columns[4]}=?, {columns[5]}=? WHERE version_id=? AND dimension_id=?",
                (auto["rating"], note, _json(facts), _json(auto), now, version_id, dimension_id),
            )
            db.execute("UPDATE ledger_versions SET updated=? WHERE id=?", (now, version_id))
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_id))
            self._audit(db, actor_id, actor_name, "stage_facts_save", "version", version_id, product_id, {
                "version": version_row["version"],
                "stage": stage,
                "dimensionId": dimension_id,
                "rating": auto["rating"],
                "industryCount": auto["industryCount"],
                "caseCount": auto["caseCount"],
                "productName": product["name"],
            })
        return self.get_product(account, product_id, version_id=version_id)

    def add_feedback(self, account, product_id, payload):
        if not self._can_submit(account):
            raise LedgerError("仅企划人员或管理员可代录运营反馈；常规运营反馈由运营平台同步。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        version_id = _clean(payload.get("versionId"), "版本", 64, required=True)
        dimension_id = _clean(payload.get("dimensionId"), "竞争力维度", 32, required=True)
        if dimension_id not in DIMENSION_BY_ID:
            raise LedgerError("竞争力维度不存在。", 422)
        kind = _clean(payload.get("kind"), "反馈类型", 32, required=True)
        if kind not in FEEDBACK_KIND_LABELS:
            raise LedgerError("反馈类型只能是客户反馈、竞品变化、投标异议或销售异议。", 422)
        content = _clean(payload.get("content"), "反馈内容", LIMITS["content"], required=True)
        evidence = _clean(payload.get("evidence"), "佐证材料", LIMITS["evidence"])
        suggested = _rating(payload.get("suggestedRating"), _dimension_label(dimension_id))
        _check_cost_text(dimension_id, content, evidence)
        now = _stamp()
        actor_id, actor_name = self._actor(account)
        feedback_id = _new_id()
        with self.db() as db:
            product = self._product_row(db, product_id)
            version_row = self._version_row(db, product_id, version_id)
            db.execute(
                '''INSERT INTO ledger_feedbacks(id,product_id,version_id,version,dimension_id,kind,content,evidence,
                       suggested_rating,submitted_by,submitted_by_name,status,created,updated)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)''',
                (feedback_id, product_id, version_id, version_row["version"], dimension_id, kind, content, evidence,
                 suggested, actor_id, actor_name, now, now),
            )
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_id))
            self._audit(db, actor_id, actor_name, "feedback_submit", "feedback", feedback_id, product_id, {
                "version": version_row["version"],
                "dimensionId": dimension_id,
                "kind": kind,
                "productName": product["name"],
            })
            row = db.execute("SELECT * FROM ledger_feedbacks WHERE id=?", (feedback_id,)).fetchone()
            return self._feedback_view(db, row)

    def review_feedback(self, account, feedback_id, payload):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可进行企划研判。", 403)
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        decision = _clean(payload.get("decision"), "研判结论", 32, required=True)
        if decision not in DECISION_LABELS:
            raise LedgerError("研判结论只能是立即采纳、进入需求池、延后或不采纳。", 422)
        reason = _clean(payload.get("reason"), "研判理由", LIMITS["reason"], required=True)
        now = _stamp()
        actor_id, actor_name = self._actor(account)
        with self.db() as db:
            feedback = db.execute("SELECT * FROM ledger_feedbacks WHERE id=?", (feedback_id,)).fetchone()
            if not feedback:
                raise LedgerError("反馈不存在或不可访问。", 404)
            if feedback["status"] != "pending":
                raise LedgerError("该反馈已完成企划研判，如需调整请新增反馈。", 409)
            _check_cost_text(feedback["dimension_id"], reason)
            product = self._product_row(db, feedback["product_id"])
            version_row = self._version_row(db, feedback["product_id"], feedback["version_id"])
            review_id = _new_id()
            db.execute(
                '''INSERT INTO ledger_reviews(id,feedback_id,product_id,version_id,dimension_id,decision,reason,
                       reviewer,reviewer_name,carry_version_id,created)
                   VALUES(?,?,?,?,?,?,?,?,?,'',?)''',
                (review_id, feedback_id, feedback["product_id"], feedback["version_id"],
                 feedback["dimension_id"], decision, reason, actor_id, actor_name, now),
            )
            db.execute(
                "UPDATE ledger_feedbacks SET status='decided', updated=? WHERE id=?", (now, feedback_id)
            )
            adoption = None
            if decision == "adopt_pool":
                adoption_id = _new_id()
                db.execute(
                    '''INSERT INTO ledger_pnd_adoptions(id,review_id,feedback_id,product_id,version_id,product_name,
                           product_model,product_line,version,dimension_id,dimension_name,content,reason,
                           suggested_rating,status,created,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)''',
                    (adoption_id, review_id, feedback_id, feedback["product_id"], feedback["version_id"],
                     product["name"], product["model"], product["product_line"], version_row["version"],
                     feedback["dimension_id"], _dimension_label(feedback["dimension_id"]),
                     feedback["content"], reason, feedback["suggested_rating"], now, now),
                )
                adoption = db.execute(
                    "SELECT * FROM ledger_pnd_adoptions WHERE id=?", (adoption_id,)
                ).fetchone()
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, feedback["product_id"]))
            self._audit(db, actor_id, actor_name, "review_feedback", "feedback", feedback_id,
                        feedback["product_id"], {
                            "decision": decision,
                            "reason": reason,
                            "dimensionId": feedback["dimension_id"],
                            "productName": product["name"],
                            "pndAdoptionId": adoption["id"] if adoption else "",
                        })
            feedback = db.execute("SELECT * FROM ledger_feedbacks WHERE id=?", (feedback_id,)).fetchone()
            review = db.execute("SELECT * FROM ledger_reviews WHERE id=?", (review_id,)).fetchone()
            return {
                "feedback": self._feedback_view(db, feedback),
                "review": self._review_view(review),
                "adoption": self._adoption_view(adoption) if adoption else None,
            }

    def audit(self, account, product_id="", limit=100):
        if not self._can_manage(account):
            raise LedgerError("仅企划人员或管理员可查看台账操作记录。", 403)
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            raise LedgerError("limit 格式无效。", 422)
        if limit < 1 or limit > 200:
            raise LedgerError("limit 需在 1~200 之间。", 422)
        with self.db() as db:
            if product_id:
                rows = db.execute(
                    "SELECT * FROM ledger_audit WHERE product_id=? ORDER BY created DESC, rowid DESC LIMIT ?",
                    (product_id, limit),
                ).fetchall()
            else:
                rows = db.execute(
                    "SELECT * FROM ledger_audit ORDER BY created DESC, rowid DESC LIMIT ?", (limit,)
                ).fetchall()
            return {
                "items": [
                    {
                        "id": row["id"],
                        "actor": row["actor"],
                        "actorName": row["actor_name"],
                        "action": row["action"],
                        "targetType": row["target_type"],
                        "targetId": row["target_id"],
                        "productId": row["product_id"],
                        "detail": _decode(row["detail_json"], {}),
                        "created": row["created"],
                    }
                    for row in rows
                ]
            }

    # ---------------- PND integration ----------------
    def pnd_products(self, q=""):
        q = _clean(q, "关键词", 120)
        with self.db() as db:
            rows = db.execute("SELECT * FROM ledger_products ORDER BY updated DESC, rowid DESC").fetchall()
            items = []
            for product in rows:
                if q:
                    needle = q.lower()
                    if needle not in product["name"].lower() and needle not in product["model"].lower() \
                            and needle not in product["product_line"].lower():
                        continue
                versions = db.execute(
                    "SELECT id,version,created FROM ledger_versions WHERE product_id=? ORDER BY created DESC, rowid DESC",
                    (product["id"],),
                ).fetchall()
                items.append({
                    "id": product["id"],
                    "name": product["name"],
                    "model": product["model"],
                    "productLine": product["product_line"],
                    "versions": [
                        {"id": row["id"], "version": row["version"], "created": row["created"]}
                        for row in versions
                    ],
                })
            return {"items": items}

    def pnd_sync(self, payload, actor):
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        product = payload.get("product")
        if not isinstance(product, dict):
            raise LedgerError("请提交产品与版本信息。", 422)
        name = _clean(product.get("name"), "产品名称", LIMITS["name"], required=True)
        model = _clean(product.get("model"), "产品型号", LIMITS["model"])
        version = _clean(product.get("version"), "版本", LIMITS["version"], required=True)
        stage = _clean(payload.get("stage"), "阶段", 16, required=True)
        if stage not in ("design", "release"):
            raise LedgerError("同步阶段只能是 design 或 release。", 422)
        items = payload.get("items")
        if not isinstance(items, list) or not items:
            raise LedgerError("请提交要同步的竞争力维度。", 422)
        if len(items) > len(DIMENSIONS):
            raise LedgerError("同步的竞争力维度数量超出范围。", 422)
        now = _stamp()
        normalized = {}
        for item in items:
            if not isinstance(item, dict):
                raise LedgerError("竞争力维度格式无效。", 422)
            dimension_id = item.get("dimensionId")
            if dimension_id not in DIMENSION_BY_ID:
                raise LedgerError("包含未知的竞争力维度。", 422)
            if dimension_id in normalized:
                raise LedgerError("包含重复的竞争力维度。", 422)
            label = _dimension_label(dimension_id)
            rating = _rating(item.get("rating"), label)
            note = _clean(item.get("note"), f"{label}说明", LIMITS["note"])
            _check_cost_text(dimension_id, note)
            if item.get("facts") is not None:
                if dimension_id not in STAGE_FACT_DIMENSIONS:
                    raise LedgerError(f"「{label}」暂不支持阶段事实自动评定。", 422)
                facts, auto = _evaluate_scenario_facts(item.get("facts"), now)
                normalized[dimension_id] = {"rating": auto["rating"], "note": note, "facts": facts, "auto": auto}
            else:
                normalized[dimension_id] = {"rating": rating, "note": note, "facts": None, "auto": None}
        with self.db() as db:
            product_row = db.execute(
                "SELECT * FROM ledger_products WHERE name=? AND model=?", (name, model)
            ).fetchone()
            if not product_row:
                raise LedgerError("产品台账不存在，请先由企划建立产品与版本目标基线。", 404)
            version_row = db.execute(
                "SELECT * FROM ledger_versions WHERE product_id=? AND version=?",
                (product_row["id"], version),
            ).fetchone()
            if not version_row:
                raise LedgerError("产品版本不存在，请先由企划建立对应版本。", 404)
            self._ensure_dimensions(db, version_row["id"], now)
            rating_col = "design_rating" if stage == "design" else "release_rating"
            note_col = "design_note" if stage == "design" else "release_note"
            origin_col = "design_origin" if stage == "design" else "release_origin"
            facts_col = "design_facts_json" if stage == "design" else "release_facts_json"
            auto_col = "design_auto_json" if stage == "design" else "release_auto_json"
            stamp_col = "design_updated" if stage == "design" else "release_updated"
            for dimension_id, item in normalized.items():
                if item["facts"] is not None:
                    db.execute(
                        f"UPDATE ledger_dimensions SET {rating_col}=?, {note_col}=?, {origin_col}='facts', "
                        f"{facts_col}=?, {auto_col}=?, {stamp_col}=? WHERE version_id=? AND dimension_id=?",
                        (item["rating"], item["note"] or item["facts"]["note"], _json(item["facts"]),
                         _json(item["auto"]), now, version_row["id"], dimension_id),
                    )
                else:
                    db.execute(
                        f"UPDATE ledger_dimensions SET {rating_col}=?, {note_col}=?, {origin_col}='manual', "
                        f"{facts_col}='', {auto_col}='', {stamp_col}=? WHERE version_id=? AND dimension_id=?",
                        (item["rating"], item["note"], now, version_row["id"], dimension_id),
                    )
            db.execute("UPDATE ledger_versions SET updated=? WHERE id=?", (now, version_row["id"]))
            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product_row["id"]))
            self._audit(db, "pnd", actor or "PND", f"pnd_{stage}_sync", "version", version_row["id"],
                        product_row["id"], {
                            "stage": stage,
                            "version": version,
                            "dimensions": {key: value["rating"] for key, value in normalized.items()},
                            "autoRated": [key for key, value in normalized.items() if value["facts"] is not None],
                        })
            detail = self._version_view(db, product_row, version_row)
            return {
                "productId": product_row["id"],
                "versionId": version_row["id"],
                "productName": product_row["name"],
                "productModel": product_row["model"],
                "version": version,
                "stage": stage,
                "updatedCount": len(normalized),
                "updatedDimensions": list(normalized),
                "score": detail["score"],
                "grade": detail["grade"],
                "updatedAt": now,
            }

    def pnd_list_adoptions(self, status="pending", limit=100):
        status = status or "pending"
        if status not in ("pending", "rejected", "all"):
            raise LedgerError("status 只能是 pending / rejected / all。", 422)
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            raise LedgerError("limit 格式无效。", 422)
        if limit < 1 or limit > 200:
            raise LedgerError("limit 需在 1~200 之间。", 422)
        with self.db() as db:
            if status == "all":
                rows = db.execute(
                    "SELECT * FROM ledger_pnd_adoptions ORDER BY created DESC, rowid DESC LIMIT ?", (limit,)
                ).fetchall()
            else:
                rows = db.execute(
                    "SELECT * FROM ledger_pnd_adoptions WHERE status=? ORDER BY created DESC, rowid DESC LIMIT ?",
                    (status, limit),
                ).fetchall()
            return {"items": [self._adoption_view(row) for row in rows], "status": status}

    def pnd_apply_receipt(self, adoption_id, payload, actor):
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        action = _clean(payload.get("action"), "回执动作", 16, required=True)
        if action not in ("accept", "progress", "reject"):
            raise LedgerError("回执动作只能是 accept / progress / reject。", 422)
        now = _stamp()
        actor_name = actor or "PND"
        with self.db() as db:
            row = db.execute(
                "SELECT * FROM ledger_pnd_adoptions WHERE id=?", (adoption_id,)
            ).fetchone()
            if not row:
                raise LedgerError("待排期需求不存在或不可访问。", 404)
            idempotent = False
            if action == "accept":
                pnd_id = _clean(payload.get("pndRequirementId"), "PND 需求编号", LIMITS["pndRequirementId"], required=True)
                receiver = _clean(payload.get("receiver"), "接收人", LIMITS["receiver"], required=True)
                if row["status"] == "accepted" and row["pnd_requirement_id"] == pnd_id and row["receiver"] == receiver:
                    idempotent = True
                elif row["status"] != "pending":
                    raise LedgerError("该需求已回执或已退回，不能重复接收。", 409)
                else:
                    db.execute(
                        '''UPDATE ledger_pnd_adoptions SET status='accepted', pnd_requirement_id=?, receiver=?,
                               receipt_at=?, updated=? WHERE id=?''',
                        (pnd_id, receiver, now, now, adoption_id),
                    )
            elif action == "progress":
                if row["status"] == "pending":
                    raise LedgerError("请先接收入池后再更新排期进度。", 409)
                if row["status"] == "rejected":
                    raise LedgerError("已退回需求不能更新排期进度。", 409)
                note = _clean(payload.get("note"), "进度说明", LIMITS["note"], required=True)
                if row["status"] == "accepted" and row["note"] == note:
                    idempotent = True
                else:
                    db.execute(
                        "UPDATE ledger_pnd_adoptions SET note=?, updated=? WHERE id=?",
                        (note, now, adoption_id),
                    )
            else:
                reason = _clean(payload.get("reason") or payload.get("note"), "退回原因", LIMITS["note"], required=True)
                receiver = _clean(payload.get("receiver") or actor_name, "退回人", LIMITS["receiver"])
                if row["status"] == "rejected" and row["note"] == reason:
                    idempotent = True
                elif row["status"] != "pending":
                    raise LedgerError("已接收或已回执的需求不能退回，请在 PND 需求池处理。", 409)
                else:
                    db.execute(
                        '''UPDATE ledger_pnd_adoptions SET status='rejected', note=?, receiver=?, receipt_at=?, updated=?
                           WHERE id=?''',
                        (reason, receiver, now, now, adoption_id),
                    )
            if not idempotent:
                self._audit(db, "pnd", actor_name, f"pnd_adoption_{action}", "adoption", adoption_id,
                            row["product_id"], {
                                "action": action,
                                "pndRequirementId": (payload.get("pndRequirementId") or "").strip() if isinstance(payload.get("pndRequirementId"), str) else "",
                                "version": row["version"],
                                "dimensionId": row["dimension_id"],
                            })
            updated = db.execute(
                "SELECT * FROM ledger_pnd_adoptions WHERE id=?", (adoption_id,)
            ).fetchone()
            view = self._adoption_view(updated)
            view["idempotent"] = idempotent
            return view

    # ---------------- OPS integration ----------------
    def _resolve_ops_target(self, db, item):
        raw_product_id = item.get("productId")
        raw_version_id = item.get("versionId")
        has_product = raw_product_id not in (None, "")
        has_version = raw_version_id not in (None, "")
        if has_product or has_version:
            if not (has_product and has_version):
                raise LedgerError("productId 与 versionId 需同时提供。", 422)
            product_id = _clean(raw_product_id, "产品 ID", 64, required=True)
            version_id = _clean(raw_version_id, "版本 ID", 64, required=True)
            product = db.execute("SELECT * FROM ledger_products WHERE id=?", (product_id,)).fetchone()
            if not product:
                raise LedgerError("产品台账不存在，请先由企划建立产品与版本目标基线。", 422)
            version_row = db.execute(
                "SELECT * FROM ledger_versions WHERE id=? AND product_id=?", (version_id, product_id)
            ).fetchone()
            if not version_row:
                raise LedgerError("产品版本不存在，请先由企划建立对应版本。", 422)
            return product, version_row
        info = item.get("product")
        if not isinstance(info, dict):
            raise LedgerError("请提供 productId+versionId，或产品名称、型号、版本。", 422)
        name = _clean(info.get("name"), "产品名称", LIMITS["name"], required=True)
        model = _clean(info.get("model"), "产品型号", LIMITS["model"])
        version = _clean(info.get("version"), "版本", LIMITS["version"], required=True)
        product = db.execute(
            "SELECT * FROM ledger_products WHERE name=? AND model=?", (name, model)
        ).fetchone()
        if not product:
            raise LedgerError("产品台账不存在，请先由企划建立产品与版本目标基线。", 422)
        version_row = db.execute(
            "SELECT * FROM ledger_versions WHERE product_id=? AND version=?",
            (product["id"], version),
        ).fetchone()
        if not version_row:
            raise LedgerError("产品版本不存在，请先由企划建立对应版本。", 422)
        return product, version_row

    def ops_sync_feedbacks(self, actor, payload):
        if not isinstance(payload, dict):
            raise LedgerError("请求内容须为对象。", 422)
        items = payload.get("items")
        if not isinstance(items, list) or not items:
            raise LedgerError("请提交要同步的运营反馈批次。", 422)
        if len(items) > OPS_SYNC_BATCH_LIMIT:
            raise LedgerError(f"单批最多同步 {OPS_SYNC_BATCH_LIMIT} 条运营反馈。", 422)
        seen = set()
        keys = []
        for index, item in enumerate(items, start=1):
            if not isinstance(item, dict):
                raise LedgerError(f"第 {index} 条同步内容格式无效。", 422)
            external_id = item.get("externalId")
            if not isinstance(external_id, str) or not external_id.strip():
                raise LedgerError(f"第 {index} 条缺少外部单号 externalId。", 422)
            external_id = external_id.strip()
            if len(external_id) > LIMITS["externalId"]:
                raise LedgerError(f"第 {index} 条外部单号过长（最多 {LIMITS['externalId']} 字符）。", 422)
            if external_id in seen:
                raise LedgerError(f"批次内存在重复的外部单号：{external_id}。", 422)
            seen.add(external_id)
            keys.append(external_id)

        now = _stamp()
        actor_name = (actor or "OPS").strip()[:120] or "OPS"
        counts = {"created": 0, "updated": 0, "unchanged": 0, "skipped": 0, "failed": 0}
        results = []
        with self.db() as db:
            for external_id, item in zip(keys, items):
                try:
                    dimension_id = _clean(item.get("dimensionId"), "竞争力维度", 32, required=True)
                    if dimension_id not in DIMENSION_BY_ID:
                        raise LedgerError("竞争力维度不存在。", 422)
                    kind = _clean(item.get("kind"), "反馈类型", 32, required=True)
                    if kind not in FEEDBACK_KIND_LABELS:
                        raise LedgerError("反馈类型只能是客户反馈、竞品变化、投标异议或销售异议。", 422)
                    content = _clean(item.get("content"), "反馈内容", LIMITS["content"], required=True)
                    evidence = _clean(item.get("evidence"), "佐证材料", LIMITS["evidence"])
                    suggested = _rating(item.get("suggestedRating"), _dimension_label(dimension_id))
                    _check_cost_text(dimension_id, content, evidence)
                    reporter = _clean(item.get("actor"), "提交人", 120) or actor_name
                    product, version_row = self._resolve_ops_target(db, item)
                except LedgerError as error:
                    counts["failed"] += 1
                    results.append({"externalId": external_id, "status": "failed", "message": str(error)})
                    continue
                existing = db.execute(
                    "SELECT * FROM ledger_feedbacks WHERE source=? AND external_id=?",
                    (OPS_SOURCE, external_id),
                ).fetchone()
                current = (product["id"], version_row["id"], dimension_id, kind, content, evidence, suggested, reporter)
                if existing:
                    previous = (existing["product_id"], existing["version_id"], existing["dimension_id"],
                                existing["kind"], existing["content"], existing["evidence"],
                                existing["suggested_rating"], existing["submitted_by_name"])
                    if previous == current:
                        status, message = "unchanged", "内容一致，已忽略重复推送。"
                    elif existing["status"] != "pending":
                        status, message = "skipped", "该反馈已完成企划研判，上游变更未覆盖。"
                    else:
                        db.execute(
                            '''UPDATE ledger_feedbacks SET product_id=?, version_id=?, version=?, dimension_id=?,
                                   kind=?, content=?, evidence=?, suggested_rating=?, submitted_by_name=?,
                                   synced_at=?, updated=? WHERE id=?''',
                            (product["id"], version_row["id"], version_row["version"], dimension_id, kind,
                             content, evidence, suggested, reporter, now, now, existing["id"]),
                        )
                        db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product["id"]))
                        if product["id"] != existing["product_id"]:
                            db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, existing["product_id"]))
                        self._audit(db, "ops", actor_name, "feedback_ops_sync", "feedback", existing["id"],
                                    product["id"], {
                                        "externalId": external_id, "result": "updated",
                                        "version": version_row["version"], "dimensionId": dimension_id,
                                        "kind": kind, "productName": product["name"], "reporter": reporter,
                                    })
                        status, message = "updated", "待研判反馈内容已更新。"
                    feedback_id = existing["id"]
                else:
                    feedback_id = _new_id()
                    db.execute(
                        '''INSERT INTO ledger_feedbacks(id,product_id,version_id,version,dimension_id,kind,content,evidence,
                               suggested_rating,submitted_by,submitted_by_name,status,created,updated,
                               source,external_id,synced_at)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?,?)''',
                        (feedback_id, product["id"], version_row["id"], version_row["version"], dimension_id,
                         kind, content, evidence, suggested, "ops", reporter, now, now, OPS_SOURCE,
                         external_id, now),
                    )
                    db.execute("UPDATE ledger_products SET updated=? WHERE id=?", (now, product["id"]))
                    self._audit(db, "ops", actor_name, "feedback_ops_sync", "feedback", feedback_id,
                                product["id"], {
                                    "externalId": external_id, "result": "created",
                                    "version": version_row["version"], "dimensionId": dimension_id,
                                    "kind": kind, "productName": product["name"], "reporter": reporter,
                                })
                    status, message = "created", "已创建待研判反馈。"
                counts[status] += 1
                results.append({"externalId": external_id, "status": status, "feedbackId": feedback_id,
                                "message": message})
        return {"total": len(items), **counts, "results": results}

    def ops_list_feedbacks(self, status="decided", since="", limit="100"):
        status = status or "decided"
        if status not in OPS_FEEDBACK_STATUSES:
            raise LedgerError("status 只能是 decided / pending / all。", 422)
        try:
            limit = int(limit)
        except (TypeError, ValueError):
            raise LedgerError("limit 格式无效。", 422)
        if limit < 1 or limit > 200:
            raise LedgerError("limit 需在 1~200 之间。", 422)
        since_raw = _clean(since, "since", 40)
        since_norm = ""
        if since_raw:
            try:
                parsed = datetime.fromisoformat(since_raw.replace("Z", "+00:00"))
            except ValueError:
                raise LedgerError("since 需为 ISO 时间，例如 2026-12-25T10:00:00Z。", 422)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            since_norm = parsed.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        clauses = ["f.source=?"]
        params = [OPS_SOURCE]
        if status != "all":
            clauses.append("f.status=?")
            params.append(status)
        if since_norm:
            clauses.append("f.updated>=?")
            params.append(since_norm)
        sql = (
            "SELECT f.* FROM ledger_feedbacks f WHERE " + " AND ".join(clauses)
            + " ORDER BY f.updated DESC, f.rowid DESC LIMIT ?"
        )
        params.append(limit)
        with self.db() as db:
            rows = db.execute(sql, params).fetchall()
            products = {}
            items = []
            for row in rows:
                product_id = row["product_id"]
                if product_id not in products:
                    products[product_id] = db.execute(
                        "SELECT * FROM ledger_products WHERE id=?", (product_id,)
                    ).fetchone()
                product = products[product_id]
                view = self._feedback_view(db, row)
                view["productName"] = product["name"] if product else ""
                view["productModel"] = product["model"] if product else ""
                items.append(view)
            return {
                "status": status,
                "since": since_norm,
                "count": len(items),
                "serverTime": _stamp(),
                "items": items,
            }

    def _ops_version_summary(self, db, product, row):
        view = self._version_view(db, product, row)
        return {
            "id": row["id"],
            "version": row["version"],
            "updated": row["updated"],
            "score": view["score"],
            "grade": view["grade"],
            "ratedCount": view["ratedCount"],
        }

    def ops_ledger_products(self, q=""):
        q = _clean(q, "关键词", 120)
        with self.db() as db:
            rows = db.execute("SELECT * FROM ledger_products ORDER BY updated DESC, rowid DESC").fetchall()
            items = []
            for product in rows:
                if q:
                    needle = q.lower()
                    if needle not in product["name"].lower() and needle not in product["model"].lower() \
                            and needle not in product["product_line"].lower():
                        continue
                versions = db.execute(
                    "SELECT * FROM ledger_versions WHERE product_id=? ORDER BY created DESC, rowid DESC",
                    (product["id"],),
                ).fetchall()
                items.append({
                    "id": product["id"],
                    "name": product["name"],
                    "model": product["model"],
                    "productLine": product["product_line"],
                    "created": product["created"],
                    "updated": product["updated"],
                    "versions": [self._ops_version_summary(db, product, row) for row in versions],
                })
            return {"items": items}

    def ops_ledger_product(self, product_id, version_id=""):
        with self.db() as db:
            product = self._product_row(db, product_id)
            if version_id:
                version_row = self._version_row(db, product_id, version_id)
            else:
                version_row = self._latest_version(db, product_id)
            version_rows = db.execute(
                "SELECT * FROM ledger_versions WHERE product_id=? ORDER BY created DESC, rowid DESC",
                (product_id,),
            ).fetchall()
            summaries = [self._ops_version_summary(db, product, row) for row in version_rows]
            version = self._version_view(db, product, version_row)
            dimensions = [self._dimension_view(row) for row in self._dimension_rows(db, version["id"])]
            return {
                "product": {
                    "id": product["id"],
                    "name": product["name"],
                    "model": product["model"],
                    "productLine": product["product_line"],
                    "created": product["created"],
                    "updated": product["updated"],
                },
                "version": {
                    "id": version["id"],
                    "version": version["version"],
                    "updated": version["updated"],
                    "score": version["score"],
                    "grade": version["grade"],
                    "ratedCount": version["ratedCount"],
                    "scores": version["scores"],
                    "counts": version["counts"],
                    "scorecard": version["scorecard"],
                },
                "versions": summaries,
                "dimensions": dimensions,
            }
