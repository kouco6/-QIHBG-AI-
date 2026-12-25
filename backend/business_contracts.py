"""Frozen business contracts shared by knowledge, ledger and planning handoff.

These definitions mirror the aligned design baseline (2026-12-25):
- 12 competitiveness dimensions, equal-weight 5-point scoring;
- cost advantage is a market-price band only (no concrete figures);
- Project Planning Acceptance Confirmation Form (FM-RDC094-A/0) fields and rules.
"""
from __future__ import annotations

from fractions import Fraction

RATINGS = ("A", "B", "C", "D")
RATING_VALUE = {"A": 5, "B": 4, "C": 3, "D": 2}

DIMENSIONS = (
    {"id": "DIM-01", "key": "portfolio", "name": "产品线齐全", "levels": {
        "D": "覆盖核心目标场景的1-2个主力产品型号",
        "C": "产品系列初具规模，能覆盖主流应用",
        "B": "产品线丰富，可满足不同行业和定制需求",
        "A": "产品体系完善、模块化、兼容性强，形成生态布局",
    }},
    {"id": "DIM-02", "key": "scenarios", "name": "行业应用场景", "levels": {
        "D": "场景适配性弱，仅适用于单一行业",
        "C": "具备部分行业适应性，有场景案例",
        "B": "可灵活应用于多行业，方案成熟",
        "A": "行业适应性高，可快速部署并形成标杆案例",
    }},
    {"id": "DIM-03", "key": "certificates", "name": "证书资质全", "levels": {
        "D": "/",
        "C": "拥有1~2项行业认证或通用认证",
        "B": "具有主流项行业认证及国际认可认证",
        "A": "拥有全面资质认证及政府/行业荣誉资质",
    }},
    {"id": "DIM-04", "key": "technology", "name": "技术先进", "levels": {
        "D": "/",
        "C": "具备自主改进能力，部分技术领先",
        "B": "拥有核心知识产权或创新专利",
        "A": "技术国内/国际领先，壁垒强",
    }},
    {"id": "DIM-05", "key": "functions", "name": "功能强", "levels": {
        "D": "基础功能，满足基本使用",
        "C": "功能较全，对标一线厂家",
        "B": "功能丰富且高度集成，可定制",
        "A": "功能模块化、智能化，支持生态扩展与互联，特色化功能多",
    }},
    {"id": "DIM-06", "key": "stability", "name": "性能稳", "levels": {
        "D": "/",
        "C": "/",
        "B": "稳定性高，支持24H高强度运行",
        "A": "支持7*24H长期无故障运行，具备冗余与自检能力",
    }},
    {"id": "DIM-07", "key": "ai", "name": "AI 智慧力", "levels": {
        "D": "/",
        "C": "具备基础AI功能（如识别、判断）",
        "B": "具备单一智能体，支持业务场景",
        "A": "具备多智能体联动，具备自进化，支持精准预测与决策",
    }},
    {"id": "DIM-08", "key": "cost", "name": "成本优势（市售价）", "levels": {
        "D": "劣势：市场卖价高于主流竞品",
        "C": "持平：市场卖价与行业头部基本持平",
        "B": "优势：市场卖价具备竞争力，综合性价比高",
        "A": "显著优势：具备规模化价格优势与长期价格控制力",
    }},
    {"id": "DIM-09", "key": "bid_control", "name": "控标能力强", "levels": {
        "D": "/",
        "C": "具有少量控标点1~3条",
        "B": "具有较为丰富控标点，能支持大部分项目控标，不低于10条",
        "A": "具备完善控标点矩阵，且短期内不易被超越，具备持续控标点优化能力",
    }},
    {"id": "DIM-10", "key": "bid_response", "name": "应标能力强", "levels": {
        "D": "/",
        "C": "具备一定应标能力，支持定制，时间长、费用高",
        "B": "具备较强应标能力，支持快速响应，定制代价低",
        "A": "具备完成应标方案，无需开发，支持模块化快速应对，基本无成本",
    }},
    {"id": "DIM-11", "key": "appearance", "name": "外观高档大气", "levels": {
        "D": "/",
        "C": "/",
        "B": "设计精良，符合高端市场识别",
        "A": "工业美学与品牌识别高度统一，彰显高端属性",
    }},
    {"id": "DIM-12", "key": "experience", "name": "体验感好", "levels": {
        "D": "/",
        "C": "基本易用，满足场景使用，体验一般",
        "B": "操作友好、体验舒适流畅",
        "A": "极致用户体验，支持智能交互与个性化反馈",
    }},
)

COST_DIMENSION_ID = "DIM-08"
COST_BANDS = {
    "A": "显著优势",
    "B": "优势",
    "C": "持平",
    "D": "劣势",
}

DIMENSION_BY_ID = {d["id"]: d for d in DIMENSIONS}


def score_ratings(ratings):
    """Equal-weight percentage score from A/B/C/D; empty input scores 0."""
    if not ratings:
        return 0.0
    total = 0
    for rating in ratings:
        if rating not in RATING_VALUE:
            raise ValueError("评级只能是 A/B/C/D。")
        total += RATING_VALUE[rating]
    return round((total / len(ratings)) / 5 * 100, 1)


def score_grade(score):
    if score >= 85:
        return "A"
    if score >= 75:
        return "B"
    if score >= 60:
        return "C"
    return "D"


PRIORITIES = {
    "A": "基本功能",
    "B": "投标功能",
    "C": "可选功能",
}

PLANNING_FORM_FIELDS = (
    ("project_name", "项目名称"),
    ("department", "所属部门"),
    ("version", "版本"),
    ("acceptance_date", "验收日期"),
    ("planner", "企划人员"),
    ("project_manager", "项目经理"),
)

PLANNING_ITEM_COLUMNS = (
    ("product_name", "产品名称"),
    ("requirement_category", "需求分类"),
    ("module", "模块"),
    ("function_param", "功能/参数"),
    ("description", "需求描述"),
    ("priority", "优先级"),
    ("remark", "备注"),
    ("requirement_sea", "关联需求海洋"),
)

ACCEPTANCE_RULES = {
    "form_no": "FM-RDC094-A/0",
    "overall_max_deviation": 0.10,
    "level_rules": {
        "A": {"max_deviation": 0.0, "description": "A 级功能有一项偏离即不予通过"},
        "B": {"max_deviation": 0.30, "description": "B 级偏离超过 30% 不予通过"},
        "C": {"max_deviation": 0.50, "description": "C 级偏离超过 50% 不予通过"},
    },
    "weights": {"A": 0.70, "B": 0.20, "C": 0.10},
}

_WEIGHT_FRACTIONS = {
    "A": Fraction(7, 10),
    "B": Fraction(2, 10),
    "C": Fraction(1, 10),
}


def compute_deviation(items):
    """Calculate planning acceptance deviation.

    Each item: {"priority": "A"|"B"|"C", "deviated": bool}.
    Returns per-level counts/rates, weighted overall ratio, pass flag and failure reasons.
    """
    if not isinstance(items, (list, tuple)):
        raise ValueError("需求项必须为列表。")
    totals = {p: 0 for p in PRIORITIES}
    deviated = {p: 0 for p in PRIORITIES}
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("需求项格式无效。")
        priority = item.get("priority")
        if priority not in PRIORITIES:
            raise ValueError("优先级只能是 A/B/C。")
        flag = item.get("deviated", False)
        if not isinstance(flag, bool):
            raise ValueError("偏离标记必须为布尔值。")
        totals[priority] += 1
        if flag:
            deviated[priority] += 1
    rates = {}
    for priority in PRIORITIES:
        rates[priority] = (Fraction(deviated[priority], totals[priority])
                           if totals[priority] else Fraction(0))
    overall = sum((rates[p] * _WEIGHT_FRACTIONS[p] for p in PRIORITIES), Fraction(0))
    reasons = []
    for priority in PRIORITIES:
        limit = Fraction(str(ACCEPTANCE_RULES["level_rules"][priority]["max_deviation"]))
        if rates[priority] > limit:
            if priority == "A":
                reasons.append("A 级功能存在偏离，不予通过")
            else:
                reasons.append(f"{priority} 级偏离 {float(rates[priority]) * 100:.1f}% 超过 {float(limit) * 100:.0f}%")
    if overall > Fraction(str(ACCEPTANCE_RULES["overall_max_deviation"])):
        reasons.append(f"综合功能偏离度 {float(overall) * 100:.1f}% 超过 10%")
    return {
        "totals": totals,
        "deviated": deviated,
        "rates": {p: round(float(rates[p]), 4) for p in PRIORITIES},
        "overall": round(float(overall), 4),
        "passed": not reasons,
        "reasons": reasons,
    }


def validate_planning_item(item):
    """Validate one confirmation-form row; returns normalized dict."""
    if not isinstance(item, dict):
        raise ValueError("需求项格式无效。")
    required = ("product_name", "requirement_category", "module", "function_param", "description", "priority")
    result = {}
    for key, label in PLANNING_ITEM_COLUMNS:
        value = item.get(key, "")
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise ValueError(f"{label}格式无效。")
        value = value.strip()
        limit = 4000 if key == "description" else 240
        if len(value) > limit:
            raise ValueError(f"{label}过长。")
        result[key] = value
    for key in required:
        if not result[key]:
            label = dict(PLANNING_ITEM_COLUMNS)[key]
            raise ValueError(f"请填写{label}。")
    if result["priority"] not in PRIORITIES:
        raise ValueError("优先级只能是 A/B/C。")
    return result
