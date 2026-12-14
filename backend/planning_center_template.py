"""Built-in planning center section presets aligned with System Planning Template V4.0 (00 卷首 ~ 07 卷尾, 52 canonical pages incl. 6 chapter dividers) and Compact Single-Product Deck."""
import copy

PRESETS = {
    'system-v4': {
        'id': 'system-v4',
        'name': '系统企划 V4.0（完整 6 大章 + 卷首卷尾与过渡页）',
        'description': '严格对齐《系统企划模板 V4.0》00 卷首至 07 卷尾共 52 个标准板块（含 6 大章过渡页，默认启用 35 页、17 页按需勾选），支持动态合拆页与智能排版。',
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
    # ==================== 00 卷首（5 页） ====================
    {
        'chapter': '00 卷首', 'code': 'cover', 'title': '封面页',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P01',
        'editorMode': 'slots', 'layoutType': 'cover',
        'guidance': '自动读取项目名称、汇报部门与年月，可提炼 2~3 个核心亮点标签；支持选择风格版式。',
        'aiFieldSchema': ['project_name', 'subtitle', 'department', 'date', 'highlight_tags'],
    },
    {
        'chapter': '00 卷首', 'code': 'change-plan', 'title': '项目变革规划',
        'enabled': False, 'required': False, 'pageEngine': 'fixed', 'v4SlideRef': 'P02',
        'editorMode': 'rich', 'layoutType': 'hero-summary',
        'guidance': '公司固定宣导参考页，复用固定图，默认关闭，按需开启随稿导出。',
        'aiFieldSchema': ['change_vision', 'key_shifts'],
    },
    {
        'chapter': '00 卷首', 'code': 'standards-ref', 'title': '企划标准（12大维度三阶段说明）',
        'enabled': False, 'required': False, 'pageEngine': 'fixed', 'v4SlideRef': 'P03',
        'editorMode': 'rich', 'layoutType': 'hero-summary',
        'guidance': '公司统一 12 大维度三阶段标准说明参考页，默认关闭，按需开启随稿导出。',
        'aiFieldSchema': ['stage_standards'],
    },
    {
        'chapter': '00 卷首', 'code': 'standards', 'title': '产品竞争力12大维度评定标准',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P04',
        'editorMode': 'table', 'layoutType': 'matrix-ecosystem',
        'guidance': '必填。逐项点选 12 大竞争力维度的目标评级（A / B / C / D / 不适用“/” / 降档“↓” / 升档“↑”），四档标准由模板固化。',
        'defaultTable': {
            'headers': ['维度', '等级评估', '评定等级:D', '评定等级:C', '评定等级:B', '评定等级:A'],
            'rows': [
                ['产品线齐全', 'C', '覆盖核心目标场景的1-2个主力产品型号', '产品系列初具规模，能覆盖主流应用', '产品线丰富，可满足不同行业和定制需求', '产品体系完善、模块化、兼容性强，形成生态布局'],
                ['行业应用场景', 'B', '场景适配性弱，仅适用于单一行业', '具备部分行业适应性，有场景案例', '可灵活应用于多行业，方案成熟', '行业适应性高，可快速部署并形成标杆案例'],
                ['证书资质全', 'C', '/', '拥有1~2项行业认证或通用认证', '具有主流项行业认证及国际认可认证', '拥有全面资质认证及政府/行业荣誉资质'],
                ['技术先进', 'C', '/', '具备自主改进能力，部分技术领先', '拥有核心知识产权或创新专利', '技术国内/国际领先，壁垒强'],
                ['功能强', 'B', '基础功能，满足基本使用', '功能较全，对标一线厂家', '功能丰富且高度集成，可定制', '功能模块化、智能化，支持生态扩展与互联，特色化功能多'],
                ['性能稳', 'B', '/', '/', '稳定性高，支持24H高强度运行', '支持7*24H长期无故障运行，具备冗余与自检能力'],
                ['AI 智慧力', 'C', '/', '具备基础AI功能（如识别、判断）', '具备单一智能体，支持业务场景', '具备多智能体联动，具备自进化，支持精准预测与决策'],
                ['成本优势', 'C', '/', '成本与行业内基本持平(头部)', '成本结构优化，综合性价比高，低10%', '具备规模化成本优势和长期成本控制手段，低20%'],
                ['控标能力强', 'C', '/', '具有少量控标点1~3条', '具有较为丰富控标点，能支持大部分项目控标，不低于10条', '具备完善控标点矩阵，且短期内不易被超越，具备持续控标点优化能力'],
                ['应标能力强', 'C', '/', '具备一定应标能力，支持定制，时间久、费用高', '具备较强应标能力，支持快速响应，定制代价低', '具备完整应标方案，无需开发，支持模块化快速应对，基本无成本'],
                ['外观高档大气', 'B', '/', '/', '设计精良，符合高端市场识别', '工业美学与品牌识别高度统一，彰显高端属性'],
                ['体验感好', 'B', '/', '基本易用，满足场景使用，体验一般', '操作友好、体验舒适流畅', '极致用户体验，支持智能交互与个性化反馈'],
            ],
        },
        'aiFieldSchema': ['dimensions_rating'],
    },
    {
        'chapter': '00 卷首', 'code': 'toc', 'title': '目录页',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P05',
        'editorMode': 'slots', 'layoutType': 'toc',
        'guidance': '按本项目实际启用的章节与页面自动生成目录，支持选择风格版式。',
        'aiFieldSchema': ['chapters_summary'],
    },

    # ==================== 01 项目概述（5 页，含过渡页） ====================
    {
        'chapter': '01 项目概述', 'code': 'divider-01', 'title': '过渡页 — 01 项目概述',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P06',
        'editorMode': 'slots', 'layoutType': 'divider',
        'guidance': '第 01 章过渡页，自动展示章节编号与标题，支持选择风格版式。',
        'aiFieldSchema': ['chapter_title', 'chapter_subtitle'],
    },
    {
        'chapter': '01 项目概述', 'code': 'overview', 'title': '项目概述',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P07',
        'editorMode': 'rich', 'layoutType': 'hero-summary',
        'guidance': '必填。默认含需求来源、一句话综述、系统组成与核心亮点、研发原因及应用场景（内容少时可合并定位与价值同页呈现）。',
        'aiFieldSchema': ['source', 'summary', 'system_composition', 'highlights', 'rationale', 'scenarios'],
    },
    {
        'chapter': '01 项目概述', 'code': 'positioning', 'title': '项目定位',
        'enabled': True, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P08',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '说明目标市场/目标客户、目标用户与目标场景；如有版本细分可分档列出（内容较多时可与项目价值合页或独立成页）。',
        'aiFieldSchema': ['target_market', 'target_customers', 'target_users', 'target_scenes'],
    },
    {
        'chapter': '01 项目概述', 'code': 'value', 'title': '项目价值',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P10',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '必填。分别从对公司、对客户、对用户三个维度阐述核心增量价值。',
        'aiFieldSchema': ['company_value', 'customer_value', 'user_value'],
    },
    {
        'chapter': '01 项目概述', 'code': 'concept', 'title': '项目理念',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P09',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '可选，默认关闭。围绕核心产品理念展开发散阐述（如“极简、极速、集控”）。',
        'aiFieldSchema': ['core_concept', 'pillars'],
    },

    # ==================== 02 政策分析（3 页，含过渡页） ====================
    {
        'chapter': '02 政策分析', 'code': 'divider-02', 'title': '过渡页 — 02 政策分析',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P11',
        'editorMode': 'slots', 'layoutType': 'divider',
        'guidance': '第 02 章过渡页，自动展示章节编号与标题，支持选择风格版式。',
        'aiFieldSchema': ['chapter_title', 'chapter_subtitle'],
    },
    {
        'chapter': '02 政策分析', 'code': 'policy-pos', 'title': '政策分析（积极/消极）',
        'enabled': True, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P12-P13',
        'editorMode': 'rich', 'layoutType': 'split-compare',
        'guidance': '默认积极与消极政策合在一页呈现（无消极政策可删减，内容较多时可启用下方“消极政策分析”拆成两页）；支持引用调研利好/利空政策。',
        'researchKeywords': ['利好政策', '利空政策', '政策背景'],
        'aiFieldSchema': ['policy_conclusion', 'positive_policies', 'negative_policies', 'fiscal_support'],
    },
    {
        'chapter': '02 政策分析', 'code': 'policy-neg', 'title': '消极政策分析（拆页可选）',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P13',
        'editorMode': 'rich', 'layoutType': 'split-compare',
        'guidance': '可选，默认关闭。当积极与消极政策内容较多时启用本页，单独列出限制性/不利政策及合规风险。',
        'researchKeywords': ['利空政策', '政策背景'],
        'aiFieldSchema': ['negative_policies', 'risks', 'mitigation'],
    },

    # ==================== 03 行业调研（7 页，含过渡页） ====================
    {
        'chapter': '03 行业调研', 'code': 'divider-03', 'title': '过渡页 — 03 行业调研',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P14',
        'editorMode': 'slots', 'layoutType': 'divider',
        'guidance': '第 03 章过渡页，自动展示章节编号与标题，支持选择风格版式。',
        'aiFieldSchema': ['chapter_title', 'chapter_subtitle'],
    },
    {
        'chapter': '03 行业调研', 'code': 'swot', 'title': 'SWOT / PEST 分析',
        'enabled': True, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P15',
        'editorMode': 'rich', 'layoutType': 'quadrant',
        'guidance': 'SWOT 与 PEST 二选一，固定四维结构（默认不带总结框，可按需手动增补策略结论）。',
        'researchKeywords': ['总结', '可行性分析'],
        'aiFieldSchema': ['analysis_mode', 'strengths', 'weaknesses', 'opportunities', 'threats'],
    },
    {
        'chapter': '03 行业调研', 'code': 'industry-overview', 'title': '行业概况',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P16',
        'editorMode': 'rich', 'layoutType': 'hero-summary',
        'guidance': '新进入行业必填（熟悉行业可选）。默认含行业现状、普遍痛点、主要公司、前景与趋势 4 字段 + 可选配图（0~2 张）。',
        'researchKeywords': ['行业概况', '行业定义', '发展趋势'],
        'aiFieldSchema': ['status', 'pain_points', 'key_players', 'trends'],
    },
    {
        'chapter': '03 行业调研', 'code': 'market-size', 'title': '市场规模分析 — 大市场分析',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P17-1',
        'editorMode': 'rich', 'layoutType': 'split-compare',
        'guidance': '必填。市场规模默认拆为两页：本页聚焦大市场规模结论、核心数据来源 + 权威数据截图（1~2 张）。',
        'researchKeywords': ['市场规模', '行业规模'],
        'aiFieldSchema': ['market_conclusion', 'market_volume', 'data_source'],
    },
    {
        'chapter': '03 行业调研', 'code': 'market-bids', 'title': '市场规模分析 — 标书与销售分析',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P17-2',
        'editorMode': 'rich', 'layoutType': 'split-compare',
        'guidance': '必填。基于招投标标讯、中标金额与历史销售数据提炼结论 + 数据截图（1~2 张），与大市场分析形成双页互证。',
        'researchKeywords': ['招投标分析', '标讯', '市场规模'],
        'aiFieldSchema': ['bids_conclusion', 'bids_volume', 'sales_reference', 'data_source'],
    },
    {
        'chapter': '03 行业调研', 'code': 'demand', 'title': '需求分析',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P18',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '可选。分析核心用户的高价值待解决痛点、对应功能诉求与业务价值，可配场景图。',
        'researchKeywords': ['需求侧', '市场供求'],
        'aiFieldSchema': ['demand_summary', 'core_users', 'pain_points', 'key_demands'],
    },
    {
        'chapter': '03 行业调研', 'code': 'competitors', 'title': '竞品分析',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P19',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。默认同页横向对比 2~3 家头部竞品（业务/主力产品/优劣势）并总结我司核心竞争力；单家重点竞品支持拆独立页。',
        'researchKeywords': ['龙头企业分析', '竞争态势'],
        'defaultTable': {'headers': ['竞品厂商', '业务与主力产品', '核心优势', '主要劣势', '我司应对与竞争力'], 'rows': []},
        'aiFieldSchema': ['competitor_matrix', 'our_advantage'],
    },

    # ==================== 04 产品竞争力（20 页，含过渡页与 12 维核心） ====================
    {
        'chapter': '04 产品竞争力', 'code': 'divider-04', 'title': '过渡页 — 04 产品竞争力',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P20',
        'editorMode': 'slots', 'layoutType': 'divider',
        'guidance': '第 04 章过渡页，自动展示章节编号与标题，支持选择风格版式。',
        'aiFieldSchema': ['chapter_title', 'chapter_subtitle'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'ecosystem', 'title': '产品线齐全 — 行业生态全景图',
        'enabled': True, 'required': True, 'pageEngine': 'asset-matrix', 'v4SlideRef': 'P21',
        'editorMode': 'table', 'layoutType': 'matrix-ecosystem',
        'guidance': '必填。支持双模式：① 行业×高/中/低端二维矩阵（含场景名、特点、价格带、销量标签、产品形态、核心功能与产品图）；② 直接上传复杂全景整图。',
        'defaultTable': {'headers': ['行业', '定位档位', '典型场景', '价格带', '销量标签', '产品形态与核心功能'], 'rows': []},
        'aiFieldSchema': ['industry_matrix', 'sales_tags'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'similar-products', 'title': '产品线齐全 — 同类产品规划',
        'enabled': True, 'required': True, 'pageEngine': 'asset-matrix', 'v4SlideRef': 'P22',
        'editorMode': 'table', 'layoutType': 'roadmap-gallery',
        'guidance': '必填。多行品类盒子呈现“产品类型 + 产品图/名称 + 4 色状态标（已有/企划中/未来规划/未具备）”；支持跨项目复用旧同类产品规划页并增量追加新品。',
        'defaultTable': {'headers': ['产品品类', '产品名称/型号', '状态（已有/企划中/未来规划/未具备）', '角色（核心/配套）', '关键定位与差异点'], 'rows': []},
        'aiFieldSchema': ['product_categories', 'product_lineup'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'scenarios', 'title': '行业应用场景',
        'enabled': True, 'required': True, 'pageEngine': 'asset-matrix', 'v4SlideRef': 'P23/P48-P51',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '必填（已淘汰旧会议室 B 类）。支持 2 种形态：① A 类行业多场景总览（可套校园/医疗/展馆/法院骨架）；② 新 C 类：上方大场景标注图 + 下方按系统分组的产品清单（带 4 色状态标）。',
        'aiFieldSchema': ['scene_mode', 'industry_attrs', 'scene_zones', 'system_product_groups'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'certs', 'title': '资质要求 — 相关证书资质齐全',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P25',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。默认 6 列表（资质名称/等级/有效期/公司是否拥有/获取难度/行业门槛）+ 默认收起的可选“资质壁垒分析总结”；超长自动续页重复表头。',
        'defaultTable': {'headers': ['资质名称', '资质等级', '有效期', '公司是否拥有', '获取难度', '行业门槛'], 'rows': []},
        'aiFieldSchema': ['certifications', 'barrier_summary'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'design-standards', 'title': '资质要求 — 设计标准',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P26',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '可选。按功能性能类、安全可靠类、地域区域类及能效/跌落等硬件标准分卡罗列，支持勾选标明“产品设计遵照行标”。',
        'defaultTable': {'headers': ['标准类别', '标准编号/名称', '关键指标要求', '遵循等级（企标/行标/国标）'], 'rows': []},
        'aiFieldSchema': ['design_standards', 'follow_industry_standard'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'func-arch', 'title': '功能强 — 功能架构',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P27',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。支持上传架构图/Draw.io 或填写分层模块清单自动成图，并可挂接“功能描述/验收表 Excel 附件”。',
        'defaultTable': {'headers': ['架构层级/模块', '子功能项', '功能描述', '接入端/形态', '竞品对标情况'], 'rows': []},
        'aiFieldSchema': ['function_architecture', 'feature_inventory', 'excel_attachment'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'scorecard', 'title': '产品跑分表',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P28',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填（V4.0 新增）。呈现核心跑分结论摘要 + 跑分表截图，并支持挂接完整跑分 Excel 附件。',
        'defaultTable': {'headers': ['评估维度', '我司规划得分', '头部竞品 A', '头部竞品 B', '差距与领先说明'], 'rows': []},
        'aiFieldSchema': ['scorecard_summary', 'scorecard_matrix'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'tech-advanced', 'title': '技术先进性分析',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P28+',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '可选独立页。列出核心先进技术项、技术成熟度、专利储备与行业领先性壁垒。',
        'defaultTable': {'headers': ['核心技术项', '技术成熟度', '专利情况', '行业领先性对比', '商业价值'], 'rows': []},
        'aiFieldSchema': ['core_technologies'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'bid-control', 'title': '控标能力分析',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P28+',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '可选独立页。罗列独有/强控标技术参数、控标强度、佐证材料及竞品满足度对比。',
        'defaultTable': {'headers': ['控标参数项', '控标强度', '佐证方式', '头部竞品支持情况', '控标壁垒说明'], 'rows': []},
        'aiFieldSchema': ['bid_control_points'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'bid-response', 'title': '应标能力分析',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P28+',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '可选独立页。针对高频招标参数拆解当前应标满足度、定制周期、成本及快速响应策略。',
        'defaultTable': {'headers': ['常见招标参数', '当前满足度', '定制周期/成本', '标品覆盖方案', '应标策略'], 'rows': []},
        'aiFieldSchema': ['bid_response_points'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'cost-advantage', 'title': '成本对比分析',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P28+',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '可选独立页。分析核心 BOM 材料成本、整机综合成本与头部竞品中标价格带对比。',
        'defaultTable': {'headers': ['构成项/竞品型号', '预估成本/市场价', '优势幅度', '降本与性价比手段'], 'rows': []},
        'aiFieldSchema': ['bom_cost', 'price_benchmark'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'performance', 'title': '性能稳 — 性能指标拆解',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P33',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。上方勾选稳定运行时长（24H / 7*24H / 30*24H / 365*24H）+ 完整 9 列性能拆解表（支持 Excel 复制粘贴与超长续页）。',
        'defaultTable': {
            'headers': ['性能分类', '产品', '产品名', '功能', '功能性', '设计指标', '测试指标', '竞品指标', '体验指标'],
            'rows': [],
        },
        'aiFieldSchema': ['uptime_tier', 'performance_specs'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'ai-plan', 'title': 'AI 智慧力强 — AI 功能规划',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P31',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。围绕业务导向与可量化验收填写 AI 场景（默认 4 列可扩展至 5~6 列；≤4 项支持卡片与表格自由切换）。',
        'defaultTable': {'headers': ['业务场景', '智能体应用方式', '解决用户痛点', '预期效果（量化）'], 'rows': []},
        'aiFieldSchema': ['ai_scenarios', 'ai_principles'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'appearance-ui', 'title': '外观高端大气 — 外观设计',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P29',
        'editorMode': 'rich', 'layoutType': 'roadmap-gallery',
        'guidance': '可选（支持标记“企划通过后 1 个月内补交”）。说明工业设计理念、材质工艺、竞品外观对比并上传 1~4 张参考图。',
        'aiFieldSchema': ['industrial_design', 'materials', 'post_approval_deferred'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'ui-design', 'title': '外观高端大气 — UI 设计',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P30',
        'editorMode': 'rich', 'layoutType': 'roadmap-gallery',
        'guidance': '可选（支持标记“企划通过后 1 个月内补交”）。说明 UI 风格定位、主题色与关键界面交互并上传 1~4 张界面示意图。',
        'aiFieldSchema': ['ui_style', 'color_system', 'post_approval_deferred'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'ux-ops', 'title': '体验感好 — 用户体验设计',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P32',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '必填。围绕用户体验五要素（战略/范围/结构/框架/表现层）或核心业务触点拆解交互与易用性体验设计。',
        'aiFieldSchema': ['ux_five_elements', 'user_touchpoints'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'ux-engineering', 'title': '体验感好 — 工程体验设计（安装/施工/生产/售后/产测）',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P32+',
        'editorMode': 'rich', 'layoutType': 'card-grid',
        'guidance': '可选，默认关闭。包含安装、施工、生产、售后运维、产测 5 项按需勾选，内容少可合页、多项可拆独立页。',
        'aiFieldSchema': ['install_design', 'construction_design', 'production_design', 'aftersales_design', 'factory_test_design'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'ops-data', 'title': '体验感好 — 运维数据',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P34',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。支持 19 列多级表头勾选矩阵（按产品行点击切换 √ / × / -）或一键切换为“一句话运维说明模式”。',
        'defaultTable': {
            'headers': ['产品名称', '本地日志', '远程日志', '远程配置', '远程重启', '远程升级', '状态监控', '故障告警', '应用市场/备注'],
            'rows': [],
        },
        'aiFieldSchema': ['ops_mode', 'ops_telemetry_matrix', 'ops_one_liner'],
    },
    {
        'chapter': '04 产品竞争力', 'code': 'localization', 'title': '国产化评估',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P35',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '可选。明确是否需要国产化及原因分析（外部环境/国家政策/其他），并从功能、应用、稳定性、成本、其他 5 维度综合评估。',
        'defaultTable': {
            'headers': ['评估维度', '国产化后综合分析'],
            'rows': [
                ['功能影响', ''],
                ['应用适配', ''],
                ['稳定性评估', ''],
                ['成本变化', ''],
                ['其他说明', ''],
            ],
        },
        'aiFieldSchema': ['need_localization', 'localization_reason', 'localization_assessment'],
    },

    # ==================== 05 营销目标（3 页，含过渡页） ====================
    {
        'chapter': '05 营销目标', 'code': 'divider-05', 'title': '过渡页 — 05 营销目标',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P36',
        'editorMode': 'slots', 'layoutType': 'divider',
        'guidance': '第 05 章过渡页，自动展示章节编号与标题，支持选择风格版式。',
        'aiFieldSchema': ['chapter_title', 'chapter_subtitle'],
    },
    {
        'chapter': '05 营销目标', 'code': 'marketing', 'title': '营销目标',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P38',
        'editorMode': 'table', 'layoutType': 'kpi-dashboard',
        'guidance': '必填（P37 推导公式作为填表旁提示）。含三年总目标大数字、用户画像 4 项、5 项量化动作及备货生产方式表。',
        'defaultTable': {'headers': ['企划产品', '三年营销目标', '最低备货量', '生产方式（自产/外协）'], 'rows': []},
        'aiFieldSchema': ['three_year_target', 'customer_profile', 'quantified_actions', 'stock_production_table'],
    },
    {
        'chapter': '05 营销目标', 'code': 'marketing-strategy', 'title': '营销策略',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P38+',
        'editorMode': 'rich', 'layoutType': 'split-compare',
        'guidance': '可选。从渠道拓展策略与市场推广方式双栏拆解重点行业落地打法。',
        'aiFieldSchema': ['channel_strategy', 'promotion_strategy'],
    },

    # ==================== 06 开发计划（7 页，含过渡页） ====================
    {
        'chapter': '06 开发计划', 'code': 'divider-06', 'title': '过渡页 — 06 开发计划',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P39',
        'editorMode': 'slots', 'layoutType': 'divider',
        'guidance': '第 06 章过渡页，自动展示章节编号与标题，支持选择风格版式。',
        'aiFieldSchema': ['chapter_title', 'chapter_subtitle'],
    },
    {
        'chapter': '06 开发计划', 'code': 'cost', 'title': '研发总成本',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P40',
        'editorMode': 'table', 'layoutType': 'kpi-dashboard',
        'guidance': '必填，固定在开发计划首页。汇总人力成本（支持从人力周期评估一键同步）、样机/模具损耗成本（参考硬件资源）与年度持续投入。',
        'defaultTable': {
            'headers': ['成本科目', '预估金额/数值', '测算明细与口径'],
            'rows': [
                ['研发总成本', '', '人力成本 + 损耗与模具成本'],
                ['人力成本（2000元/人天）', '', '总人数 / 总人天 / 周期（可从人力周期同步）'],
                ['损耗与模具成本', '', '样机材料 / 工具仪器 / 模具（参考硬件资源）'],
                ['年度持续维护投入', '', '维护人员 + 认证/云资源 3 年平均年费'],
            ],
        },
        'aiFieldSchema': ['total_cost', 'manpower_cost', 'loss_cost', 'ongoing_cost'],
    },
    {
        'chapter': '06 开发计划', 'code': 'roi', 'title': '投入与产出',
        'enabled': True, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P41',
        'editorMode': 'table', 'layoutType': 'kpi-dashboard',
        'guidance': '计算单品/系统研发价值与回报周期（核心 6 指标：单品成本/研发底价/研发价值/预估年销量/回报套数/回报周期；研发价值比低于 30% 自动预警）。',
        'defaultTable': {
            'headers': ['产品/系统名称', '单品成本', '研发底价/外购成本', '研发价值（价值比%）', '预估年销量', '回报套数', '回报周期'],
            'rows': [],
        },
        'aiFieldSchema': ['unit_cost', 'floor_price', 'rd_value', 'annual_sales', 'payback_units', 'payback_period'],
    },
    {
        'chapter': '06 开发计划', 'code': 'manpower', 'title': '人力周期评估',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P42',
        'editorMode': 'table', 'layoutType': 'table-multi',
        'guidance': '必填。按企划、开发、收尾三大阶段分模块填写（6 列无主导列），按 2000 元/人天自动汇总总人数、总人天与总人力成本并同步至研发总成本。',
        'defaultTable': {
            'headers': ['项目阶段', '负责部门', '主要负责人', '人员', '人员投入（人天）', '预计周期'],
            'rows': [
                ['企划', '产品企划部', '曾龙斌', '', '', ''],
                ['原型及UI设计、跟进', '产品设计部', '胡俊香', '', '', ''],
                ['外观结构设计', '工业设计部', '陈明亮', '', '', ''],
                ['PCB设计', 'EDA设计部', '龚易彤', '', '', ''],
                ['硬件开发', '', '', '', '', ''],
                ['软件开发', '', '', '', '', ''],
                ['产品测试', '测试部', '庄树坚', '', '', ''],
                ['产品体验', '产品企划部', '曾龙斌', '', '', ''],
                ['试产', '工程部', '毛庭国', '1', '7', '顺延25天'],
                ['产品推广', '事业部', '/', '', '', ''],
                ['项目总结', '', '', '', '', ''],
                ['认证', '', '', '', '', ''],
            ],
        },
        'aiFieldSchema': ['planning_stage', 'dev_stage', 'closing_stage', 'manpower_totals'],
    },
    {
        'chapter': '06 开发计划', 'code': 'resources', 'title': '资源需求 — 技术与人才',
        'enabled': True, 'required': True, 'pageEngine': 'fixed-form', 'v4SlideRef': 'P43',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。完整 9 列技术与人才缺口盘点表，支持一键标注“现有人力可覆盖，无新增缺口”。',
        'defaultTable': {
            'headers': ['序号', '技术需求类别', '人才岗位', '具体技术要求', '人员需求', '现有人才及核心能力技术', '人才缺口', '优先级', '人才分布(去哪里找)'],
            'rows': [],
        },
        'aiFieldSchema': ['talent_gap', 'no_gap_flag'],
    },
    {
        'chapter': '06 开发计划', 'code': 'hardware-resources', 'title': '资源需求 — 硬件资源',
        'enabled': True, 'required': True, 'pageEngine': 'dynamic', 'v4SlideRef': 'P44',
        'editorMode': 'table', 'layoutType': 'table-single',
        'guidance': '必填。盘点外购竞品拆解机、测试仪器、服务器/配套硬件及其他硬件需求，费用可同步参考研发总成本。',
        'defaultTable': {
            'headers': ['硬件类别', '设备/型号名称', '用途说明', '数量', '预估费用（元）', '备注'],
            'rows': [
                ['外购竞品设备', '', '用于拆解研究', '', '', ''],
                ['测试设备/仪器', '', '项目开发测试', '', '', ''],
                ['服务器/配套硬件', '', '开发与联调环境', '', '', ''],
                ['其他硬件', '', '', '', '', ''],
            ],
        },
        'aiFieldSchema': ['hardware_resources', 'estimated_hardware_cost'],
    },
    {
        'chapter': '06 开发计划', 'code': 'roadmap', 'title': '迭代规划',
        'enabled': False, 'required': False, 'pageEngine': 'dynamic', 'v4SlideRef': 'P45',
        'editorMode': 'rich', 'layoutType': 'roadmap-gallery',
        'guidance': '可选。分 2~4 个大版本阶段说明软件迭代、硬件迭代及多行业产品落地规划。',
        'aiFieldSchema': ['iteration_phases'],
    },

    # ==================== 07 卷尾（2 页） ====================
    {
        'chapter': '07 卷尾', 'code': 'page-stats', 'title': '页面统计',
        'enabled': True, 'required': True, 'pageEngine': 'fixed', 'v4SlideRef': 'P46',
        'editorMode': 'table', 'layoutType': 'matrix-ecosystem',
        'guidance': '必填，固定排版。根据本项目已启用/已填写的页面自动勾选“√”，保留人工复核微调。',
        'defaultTable': {'headers': ['企划维度', '包含状态'], 'rows': []},
        'aiFieldSchema': ['page_checklist'],
    },
    {
        'chapter': '07 卷尾', 'code': 'ending', 'title': '封底页',
        'enabled': True, 'required': True, 'pageEngine': 'frame', 'v4SlideRef': 'P47',
        'editorMode': 'slots', 'layoutType': 'ending',
        'guidance': '自动读取公司名称、汇报部门与年月，展示致谢语；支持选择风格版式。',
        'aiFieldSchema': ['closing_title', 'company', 'department', 'date'],
    },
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
