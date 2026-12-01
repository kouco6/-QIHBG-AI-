"""Built-in planning center section presets aligned with System Planning Template V4.0 (6 chapters) and Compact Single-Product Deck."""
import copy

PRESETS = {
    'system-v4': {
        'id': 'system-v4',
        'name': '系统企划 V4.0（完整 6 大章）',
        'description': '对齐《系统企划模板 V4.0》完整 6 大章 32 个标准 PPT 板块，支持按需勾选裁剪与跨素材包排版。',
    },
    'compact-single': {
        'id': 'compact-single',
        'name': '精简单品快报（12 页核心干货）',
        'description': '参考《便携式语音转写》精简结构，聚焦概述、市场、竞品、功能、性能、场景、营销与研发成本。',
    },
    'blank': {
        'id': 'blank',
        'name': '空白企划（自定义板块）',
        'description': '仅预置封面与项目概述，自由按需新增和编排 PPT 板块。',
    },
}

SYSTEM_V4_SECTIONS = [
    # 00 卷首
    {'chapter': '00 卷首', 'code': 'cover', 'title': '封面页', 'enabled': True, 'editorMode': 'slots', 'layoutType': 'cover',
     'guidance': '明确项目/系统名称、汇报部门与日期，并提炼 2~3 个核心亮点标签。',
     'aiFieldSchema': ['project_name', 'subtitle', 'department', 'date', 'highlight_tags']},
    {'chapter': '00 卷首', 'code': 'change-plan', 'title': '项目变革规划', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'hero-summary',
     'guidance': '可选。阐述本次企划相对于现有方案的战略变革方向。', 'aiFieldSchema': ['change_vision', 'key_shifts']},
    {'chapter': '00 卷首', 'code': 'standards', 'title': '企划标准（12大维度评定）', 'enabled': True, 'editorMode': 'table', 'layoutType': 'matrix-ecosystem',
     'guidance': '明确本次企划在 12 大竞争力维度的目标评级（A/B/C/D 或不适用“/”）。',
     'defaultTable': {'headers': ['竞争力维度', '目标等级', '当前基线', '核心达标措施'], 'rows': [
         ['产品线齐全', 'B', 'C', '补齐高中低三档梯度'],
         ['行业应用场景', 'B', 'C', '覆盖核心目标行业标杆场景'],
         ['功能强', 'A', 'B', '补齐核心业务功能与差异化亮点'],
         ['性能稳', 'A', 'B', '满足 7×24H 稳定运行与低延迟要求'],
         ['AI 智慧力强', 'A', 'C', '落地可量化业务场景智能体'],
         ['证书资质全', 'B', 'B', '补齐强制准入与行业高门槛认证'],
     ]}, 'aiFieldSchema': ['dimensions_rating']},

    # 01 项目概述
    {'chapter': '01 项目概述', 'code': 'overview', 'title': '项目概述', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'hero-summary',
     'guidance': '明确需求来源、系统组成、核心亮点、研发原因与应用场景（必填）。',
     'aiFieldSchema': ['source', 'system_composition', 'highlights', 'rationale', 'scenarios']},
    {'chapter': '01 项目概述', 'code': 'positioning', 'title': '项目定位', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'card-grid',
     'guidance': '说明目标市场/目标客户、目标用户与目标场景；如有版本细分可分档列出。',
     'aiFieldSchema': ['target_market', 'target_customers', 'target_users', 'target_scenes']},
    {'chapter': '01 项目概述', 'code': 'concept', 'title': '项目理念', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'card-grid',
     'guidance': '可选。围绕核心产品理念展开发散阐述（如“极简、极速、集控”）。',
     'aiFieldSchema': ['core_concept', 'pillars']},
    {'chapter': '01 项目概述', 'code': 'value', 'title': '项目价值', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'card-grid',
     'guidance': '必填。分别从对公司、对客户、对用户三个维度阐述核心增量价值。',
     'aiFieldSchema': ['company_value', 'customer_value', 'user_value']},

    # 02 政策分析
    {'chapter': '02 政策分析', 'code': 'policy-pos', 'title': '积极政策分析', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'split-compare',
     'guidance': '罗列行业相关积极政策与财政扶持方向（可一键引用关联调研的“利好政策”）。',
     'researchKeywords': ['利好政策', '政策背景'], 'aiFieldSchema': ['positive_policies', 'fiscal_support']},
    {'chapter': '02 政策分析', 'code': 'policy-neg', 'title': '消极政策分析', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'split-compare',
     'guidance': '可选。罗列行业限制性/不利政策及合规风险。',
     'researchKeywords': ['利空政策', '政策背景'], 'aiFieldSchema': ['negative_policies', 'risks']},

    # 03 行业调研
    {'chapter': '03 行业调研', 'code': 'swot', 'title': 'SWOT / PEST 分析', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'quadrant',
     'guidance': '从内部优势/劣势与外部机会/威胁总结项目战略背景与破局策略。',
     'researchKeywords': ['总结', '可行性分析'], 'aiFieldSchema': ['strengths', 'weaknesses', 'opportunities', 'threats', 'strategy']},
    {'chapter': '03 行业调研', 'code': 'industry-overview', 'title': '行业概况', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'hero-summary',
     'guidance': '简要介绍行业现状、普遍痛点、主要玩家与发展趋势。',
     'researchKeywords': ['行业概况', '行业定义', '发展趋势'], 'aiFieldSchema': ['status', 'pain_points', 'trends']},
    {'chapter': '03 行业调研', 'code': 'market-size', 'title': '市场规模分析', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'split-compare',
     'guidance': '结合销量/销额/渗透率或招投标标讯推导市场规模，务必标明数据来源。',
     'researchKeywords': ['市场规模', '招投标分析'], 'aiFieldSchema': ['market_volume', 'derivation', 'data_source']},
    {'chapter': '03 行业调研', 'code': 'demand', 'title': '需求分析', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'card-grid',
     'guidance': '分析核心用户的高价值待解决痛点与功能诉求。',
     'researchKeywords': ['需求侧', '市场供求'], 'aiFieldSchema': ['core_users', 'pain_points', 'key_demands']},
    {'chapter': '03 行业调研', 'code': 'competitors', 'title': '竞品分析', 'enabled': True, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '必填。列举 2~3 家头部竞品业务布局、核心产品与优劣势，并总结我司核心竞争力。',
     'researchKeywords': ['龙头企业分析', '竞争态势'],
     'defaultTable': {'headers': ['竞品厂商', '主力型号/方案', '核心优势', '主要劣势', '我司应对策略'], 'rows': []},
     'aiFieldSchema': ['competitor_matrix', 'our_advantage']},

    # 04 产品竞争力（12 维核心）
    {'chapter': '04 产品竞争力', 'code': 'ecosystem', 'title': '产品线齐全 — 行业生态全景图', 'enabled': True, 'editorMode': 'table', 'layoutType': 'matrix-ecosystem',
     'guidance': '按行业场景 × 高/中/入门定位梳理需求特点、产品形态、价格带与核心功能。',
     'defaultTable': {'headers': ['行业', '定位档位', '典型场景', '价格带', '产品形态', '核心功能'], 'rows': []},
     'aiFieldSchema': ['industry_matrix']},
    {'chapter': '04 产品竞争力', 'code': 'similar-products', 'title': '产品线齐全 — 同类产品规划', 'enabled': True, 'editorMode': 'table', 'layoutType': 'roadmap-gallery',
     'guidance': '列出系统涉及的现有产品、本次企划产品及未来迭代产品，标注核心/配套属性。',
     'defaultTable': {'headers': ['产品名称/型号', '产品阶段（现有/本次/规划）', '角色（核心/配套）', '目标定位', '关键参数与差异点'], 'rows': []},
     'aiFieldSchema': ['product_lineup']},
    {'chapter': '04 产品竞争力', 'code': 'scenarios', 'title': '行业应用场景', 'enabled': True, 'editorMode': 'rich', 'layoutType': 'card-grid',
     'guidance': '拆解场景特点、用户痛点、关键功能设计目标、场景价值及生态拓扑图（支持 Draw.io 绘图）。',
     'aiFieldSchema': ['scene_traits', 'design_goals', 'scene_value', 'topology']},
    {'chapter': '04 产品竞争力', 'code': 'certs', 'title': '资质要求 — 相关证书资质齐全', 'enabled': True, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '列出国内/出口准入资质及公司储备情况；长表格导出时自动分页并重复表头。',
     'defaultTable': {'headers': ['资质名称', '资质等级', '有效期', '公司是否拥有', '获取难度', '行业门槛'], 'rows': []},
     'aiFieldSchema': ['certifications']},
    {'chapter': '04 产品竞争力', 'code': 'design-standards', 'title': '资质要求 — 设计标准', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '罗列功能性能类、安全可靠类、地域区域类及能效设计标准。',
     'defaultTable': {'headers': ['标准类别', '标准编号/名称', '关键指标要求', '遵循等级（企标/行标）'], 'rows': []},
     'aiFieldSchema': ['design_standards']},
    {'chapter': '04 产品竞争力', 'code': 'tech-advanced', 'title': '技术先进 — 核心技术评估', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '列出先进技术项、专利状态、领先性与技术壁垒。',
     'defaultTable': {'headers': ['核心技术项', '技术成熟度', '专利情况', '行业领先性对比', '商业价值'], 'rows': []},
     'aiFieldSchema': ['core_technologies']},
    {'chapter': '04 产品竞争力', 'code': 'func-arch', 'title': '功能强 — 功能架构与清单', 'enabled': True, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '呈现核心功能模块、终端构成及与头部竞品的功能对标。',
     'defaultTable': {'headers': ['功能模块', '子功能项', '功能描述', '优先级', '竞品对标情况'], 'rows': []},
     'aiFieldSchema': ['function_architecture', 'feature_inventory']},
    {'chapter': '04 产品竞争力', 'code': 'performance', 'title': '性能稳 — 性能指标拆解', 'enabled': True, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '按核心业务/编解码/通信/交互/底层/安全拆解可测量、可复现、可判定的量化性能指标。',
     'defaultTable': {'headers': ['性能分类', '功能点', '设计指标', '测试验收值', '竞品水平'], 'rows': []},
     'aiFieldSchema': ['performance_specs']},
    {'chapter': '04 产品竞争力', 'code': 'ai-plan', 'title': 'AI 智慧力强 — AI 功能规划', 'enabled': True, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '围绕业务导向与可量化验收列出 AI 场景与智能体应用方式（可切换表格版或编号卡片版）。',
     'defaultTable': {'headers': ['业务场景', '智能体应用方式', '解决用户痛点', '预期效果（量化）'], 'rows': []},
     'aiFieldSchema': ['ai_scenarios', 'ai_principles']},
    {'chapter': '04 产品竞争力', 'code': 'cost-advantage', 'title': '成本优势 — 成本与价格对标', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '分析核心材料 BOM 成本及头部竞品中标价格带对比。',
     'defaultTable': {'headers': ['构成项/竞品', '预估成本/市场价', '优势幅度', '降本手段'], 'rows': []},
     'aiFieldSchema': ['bom_cost', 'price_benchmark']},
    {'chapter': '04 产品竞争力', 'code': 'bid-control', 'title': '控标与应标能力分析', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '列出独有/强控标参数、佐证方式及核心招标参数应标满足度。',
     'defaultTable': {'headers': ['控标/招标参数', '控标强度', '佐证方式', '头部竞品支持情况', '应标策略'], 'rows': []},
     'aiFieldSchema': ['bid_control_points', 'bid_response']},
    {'chapter': '04 产品竞争力', 'code': 'appearance-ui', 'title': '外观高端大气 — 外观与 UI 设计', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'roadmap-gallery',
     'guidance': '说明设计风格定位、材质语言、竞品外观对比及 UI 参考图。',
     'aiFieldSchema': ['industrial_design', 'ui_style']},
    {'chapter': '04 产品竞争力', 'code': 'ux-ops', 'title': '体验感好 — 用户体验与运维数据', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '结合用户体验五要素与远程日志/配置/升级运维数据规划。',
     'defaultTable': {'headers': ['体验/运维维度', '具体规划项', '目标体验指标', '落地方式'], 'rows': []},
     'aiFieldSchema': ['ux_five_elements', 'ops_telemetry']},
    {'chapter': '04 产品竞争力', 'code': 'localization', 'title': '国产化评估', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '评估国产化替代必要性、功能稳定性影响及成本变化。',
     'defaultTable': {'headers': ['评估维度', '国产化后综合分析'], 'rows': []},
     'aiFieldSchema': ['localization_assessment']},

    # 05 营销目标
    {'chapter': '05 营销目标', 'code': 'marketing', 'title': '营销目标与动作拆解', 'enabled': True, 'editorMode': 'table', 'layoutType': 'kpi-dashboard',
     'guidance': '必填。明确三年营销额与销量目标，拆解目标渠道、备货量、推广与销售培训动作。',
     'defaultTable': {'headers': ['企划产品/阶段', '三年营销目标', '最低备货量', '渠道与落地动作'], 'rows': []},
     'aiFieldSchema': ['three_year_target', 'yearly_breakdown', 'marketing_actions']},

    # 06 开发计划
    {'chapter': '06 开发计划', 'code': 'cost', 'title': '研发总成本与投入产出', 'enabled': True, 'editorMode': 'table', 'layoutType': 'kpi-dashboard',
     'guidance': '必填，固定在开发计划首页。汇总人力成本、样机/模具损耗成本、持续投入与回报周期。',
     'defaultTable': {'headers': ['成本/效益科目', '预估金额/数值', '测算明细与口径'], 'rows': [
         ['研发总成本', '', '人力成本 + 损耗与模具成本'],
         ['人力成本（2000元/人天）', '', '参与人数 / 总人天 / 周期'],
         ['样机与模具损耗成本', '', '样机数量 / 试产数量 / 模具'],
         ['年度持续维护投入', '', '维护人员 + 认证/云资源年均'],
     ]}, 'aiFieldSchema': ['total_cost', 'manpower_cost', 'loss_cost', 'roi_payback']},
    {'chapter': '06 开发计划', 'code': 'manpower', 'title': '人力周期评估', 'enabled': True, 'editorMode': 'table', 'layoutType': 'table-multi',
     'guidance': '必填。按企划、开发、收尾阶段拆分负责部门、投入人天与预计周期（按 2000 元/人天计算）。',
     'defaultTable': {'headers': ['项目阶段', '负责部门', '主要负责人', '投入人数', '人员投入（人天）', '预计周期'], 'rows': []},
     'aiFieldSchema': ['manpower_schedule']},
    {'chapter': '06 开发计划', 'code': 'resources', 'title': '资源需求（技术人才与硬件）', 'enabled': False, 'editorMode': 'table', 'layoutType': 'table-single',
     'guidance': '评估关键技术人才缺口以及外购竞品拆解机、测试仪器与服务器等硬件资源。',
     'defaultTable': {'headers': ['资源类别', '岗位/设备名称', '具体技术规格要求', '需求数量', '缺口与优先级'], 'rows': []},
     'aiFieldSchema': ['talent_gap', 'hardware_resources']},
    {'chapter': '06 开发计划', 'code': 'roadmap', 'title': '迭代规划', 'enabled': False, 'editorMode': 'rich', 'layoutType': 'roadmap-gallery',
     'guidance': '可选。分大版本说明软硬件后续迭代节奏与多行业落地路线。',
     'aiFieldSchema': ['iteration_phases']},
]

COMPACT_CODES = {
    'cover', 'overview', 'value', 'market-size', 'competitors',
    'func-arch', 'performance', 'ai-plan', 'scenarios',
    'marketing', 'cost', 'manpower',
}

BLANK_CODES = {'cover', 'overview'}


def build_preset_sections(preset_id):
    preset_id = preset_id if preset_id in PRESETS else 'system-v4'
    result = []
    for item in SYSTEM_V4_SECTIONS:
        if preset_id == 'compact-single' and item['code'] not in COMPACT_CODES:
            continue
        if preset_id == 'blank' and item['code'] not in BLANK_CODES:
            continue
        sec = copy.deepcopy(item)
        if preset_id in ('compact-single', 'blank'):
            sec['enabled'] = True
        result.append(sec)
    return result
