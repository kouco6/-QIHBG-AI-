"""Read-only derivation of 12-dimension competitiveness profiles into the knowledge base.

The ledger stays the single source of truth: this module only reads ledger snapshots
(``CompetitivenessStore.export_profiles``) and upserts derived published
``product_profile`` documents into the product space for search and AI planning
citations. Cost advantage is represented by its market-price band and qualitative
notes only (no concrete figures); nothing is written back to the ledger.
"""
from __future__ import annotations

from datetime import datetime, timezone

from business_contracts import COST_BANDS, PRIORITIES
from knowledge import KnowledgeError

SPACE_KEY = "product"
DOC_TYPE = "product_profile"
SOURCE_KIND = "ledger"
SOURCE_SYSTEM = "competitiveness"
SYNC_ACTOR = "system:ledger-sync"
STAGE_LABELS = {"baseline": "目标基线", "design": "设计实现", "release": "发布实际"}

_COST_POLICY_NOTE = (
    "成本优势仅呈现市售价等级（显著优势 / 优势 / 持平 / 劣势）与定性依据，不含任何具体数值。"
)


def _stamp():
    return datetime.now(timezone.utc).isoformat()


def _line(value):
    return " ".join(str(value or "").split())


def _rating_text(dim, rating, band=""):
    if not rating:
        return "未评定"
    if dim.get("isCost"):
        return f"{rating} 级（{band or COST_BANDS.get(rating, '')}）"
    return f"{rating} 级"


def _score_text(stage):
    if not stage or stage.get("score") is None:
        return "—"
    grade = f"{stage['grade']} 级" if stage.get("grade") else "未评级"
    return f"{stage['score']:.1f} 分 · {grade}（已评 {stage.get('ratedCount', 0)}/12）"


def _stage_detail(dim, entry):
    rating = entry.get("rating") or ""
    note = _line(entry.get("note"))
    if not rating and not note:
        return ""
    text = _rating_text(dim, rating)
    return f"{text}（说明：{note}）" if note else text


def _feedback_line(feedback):
    dim_id = feedback.get("dimensionId", "")
    dim_name = feedback.get("dimensionName") or dim_id
    kind = feedback.get("kindLabel") or feedback.get("kind") or "反馈"
    content = _line(feedback.get("content"))
    parts = [f"**[{kind}] {dim_name}（{dim_id}）**：{content}"]
    if feedback.get("suggestedRating"):
        parts.append(f"建议评级 {feedback['suggestedRating']}")
    if feedback.get("evidence"):
        parts.append(f"佐证：{_line(feedback['evidence'])}")
    review = feedback.get("review")
    if not review:
        parts.append("状态：待企划研判")
    else:
        parts.append(f"研判：{review.get('decisionLabel') or review.get('decision')}")
        if review.get("reason"):
            parts.append(f"理由：{_line(review['reason'])}")
        decision = review.get("decision")
        if decision == "adopt_now":
            parts.append("去向：已带入新版本" if review.get("carried") else "去向：待带入下次企划")
        elif decision == "adopt_pool":
            parts.append("去向：已写入 PND 需求池待排期")
    return "- " + "；".join(parts)


def render_profile(profile):
    """Render one ledger snapshot to (title, markdown, snapshot)."""
    product = profile["product"]
    version = profile["version"]
    dimensions = profile["dimensions"]
    feedbacks = profile["feedbacks"]
    scores = version.get("scores") or {}
    counts = version.get("counts") or {}
    name_model = " ".join(part for part in (product.get("name"), product.get("model")) if part)
    title = f"产品竞争力档案 · {name_model}"[:200]
    lines = [
        f"# {title}",
        "",
        "> 由产品竞争力台账（12 维）只读同步生成，供知识库检索与 AI 规划引用；台账为唯一事实源，"
        "知识库不反向修改台账。" + _COST_POLICY_NOTE,
        "",
        f"- 产品名称：{_line(product.get('name'))}",
    ]
    if product.get("model"):
        lines.append(f"- 产品型号：{_line(product['model'])}")
    if product.get("productLine"):
        lines.append(f"- 产品线：{_line(product['productLine'])}")
    lines.append(f"- 当前版本：{version.get('version', '')}")
    if version.get("baselineSource"):
        lines.append(f"- 基线依据：{_line(version['baselineSource'])}")
    if version.get("score") is not None:
        lines.append(
            f"- 综合评级：{version['score']:.1f} 分 · {version.get('grade', '')} 级"
            f"（已评 {version.get('ratedCount', 0)}/12 个维度；A=5、B=4、C=3、D=2 等权百分制）"
        )
    else:
        lines.append("- 综合评级：暂无已评定维度")
    lines.append(f"- 台账更新时间：{product.get('updated', '')}")
    lines.append("")
    lines.append("## 阶段得分")
    lines.append("")
    lines.append("| 阶段 | 得分与等级 |")
    lines.append("| --- | --- |")
    for key, label in (("baseline", "目标基线（企划）"), ("design", "设计实现（PND）"),
                       ("release", "发布实际（PND）"), ("current", "当前评级（生效：发布实际 → 设计实现 → 目标基线）")):
        lines.append(f"| {label} | {_score_text(scores.get(key))} |")
    lines.append("")
    lines.append("## 12 维竞争力总览")
    lines.append("")
    lines.append("| 维度 | 目标基线（企划） | 设计实现（PND） | 发布实际（PND） | 当前评级 | 生效阶段 |")
    lines.append("| --- | --- | --- | --- | --- | --- |")
    for dim in dimensions:
        current = dim["current"]
        lines.append(
            f"| {dim['name']}（{dim['dimensionId']}）"
            f" | {_rating_text(dim, dim['baseline'].get('rating'))}"
            f" | {_rating_text(dim, dim['design'].get('rating'))}"
            f" | {_rating_text(dim, dim['release'].get('rating'))}"
            f" | {_rating_text(dim, current.get('rating'), current.get('costBand', ''))}"
            f" | {STAGE_LABELS.get(current.get('stage'), '—')} |"
        )
    lines.append("")
    lines.append("## 目标基线（企划）")
    lines.append("")
    baseline_lines = []
    for dim in dimensions:
        base = dim["baseline"]
        if not any((base.get("rating"), base.get("benchmark"), base.get("rationale"), base.get("priority"))):
            continue
        parts = [f"目标 {_rating_text(dim, base.get('rating'))}"]
        priority = base.get("priority")
        if priority:
            parts.append(f"优先级 {priority}（{PRIORITIES.get(priority, '')}）")
        if base.get("benchmark"):
            parts.append(f"对标：{_line(base['benchmark'])}")
        if base.get("rationale"):
            parts.append(f"依据：{_line(base['rationale'])}")
        baseline_lines.append(f"- **{dim['name']}（{dim['dimensionId']}）**：" + "；".join(parts))
    lines.extend(baseline_lines or ["- 暂无企划目标基线。"])
    lines.append("")
    lines.append("## 设计实现与发布实际（PND）")
    lines.append("")
    pnd_lines = []
    for dim in dimensions:
        design = _stage_detail(dim, dim["design"])
        release = _stage_detail(dim, dim["release"])
        if not design and not release:
            continue
        parts = []
        if design:
            parts.append(f"设计实现 {design}")
        if release:
            parts.append(f"发布实际 {release}")
        pnd_lines.append(f"- **{dim['name']}（{dim['dimensionId']}）**：" + "；".join(parts))
    lines.extend(pnd_lines or ["- 暂无 PND 同步的设计实现或发布实际评级。"])
    lines.append("")
    lines.append("## 运营反馈与企划研判")
    lines.append("")
    lines.extend([_feedback_line(item) for item in feedbacks] or ["- 暂无运营反馈。"])
    lines.append("")
    content = "\n".join(lines)
    snapshot = {
        "product": product,
        "version": {
            "id": version.get("id"), "version": version.get("version"),
            "score": version.get("score"), "grade": version.get("grade"),
            "ratedCount": version.get("ratedCount"),
            "baselineSource": version.get("baselineSource"),
        },
        "dimensions": [
            {
                "dimensionId": dim["dimensionId"], "name": dim["name"],
                "baselineRating": dim["baseline"].get("rating"),
                "designRating": dim["design"].get("rating"),
                "releaseRating": dim["release"].get("rating"),
                "current": dim["current"],
            }
            for dim in dimensions
        ],
        "feedbackCount": len(feedbacks),
        "costPolicy": "band-only",
    }
    return title, content, snapshot


def sync_competitiveness_profiles(knowledge_store, ledger_store, account):
    """Derive knowledge profiles from the ledger (read-only); idempotent by content hash."""
    if not knowledge_store.can_sync_ledger(account):
        raise KnowledgeError("仅企划人员或管理员可同步产品竞争力档案。", 403)
    profiles = ledger_store.export_profiles()
    summary = {"total": len(profiles), "created": 0, "updated": 0, "unchanged": 0}
    items = []
    for profile in profiles:
        title, content, snapshot = render_profile(profile)
        version = profile["version"].get("version", "")
        result = knowledge_store.upsert_derived_document(
            space_key=SPACE_KEY, doc_type=DOC_TYPE, title=title, content=content,
            source_kind=SOURCE_KIND, source_system=SOURCE_SYSTEM,
            source_ref=profile["product"]["id"], source_version=version,
            snapshot=snapshot, actor=SYNC_ACTOR, audit_action="ledger_sync",
        )
        status = result["status"]
        summary[status] += 1
        items.append({
            "documentId": result["id"], "title": title,
            "productId": profile["product"]["id"],
            "productName": profile["product"]["name"],
            "productModel": profile["product"].get("model", ""),
            "sourceVersion": version, "status": status, "kbVersion": result["version"],
        })
    return {"summary": summary, "items": items, "syncedAt": _stamp()}
