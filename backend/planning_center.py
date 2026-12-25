"""Independent Planning Center (企划中心) store: Style Packs, 6-chapter projects, sections, exports, and research read-only linkage."""
import base64
import copy
import json
import os
import re
import secrets
import shutil
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from functools import wraps
from data_control_context import authorized


def serialized_workflow(method):
    @wraps(method)
    def serialized(*args, **kwargs):
        from review_schema import LOCK as BUSINESS_LOCK
        with BUSINESS_LOCK:
            return method(*args, **kwargs)
    return serialized

from planning_center_template import PRESETS, SYSTEM_V4_SECTIONS, build_preset_sections
from planning_directory_templates import (
    PlanningDirectoryTemplateError,
    build_dynamic_section_catalog,
    ensure_directory_template_schema,
    resolve_directory_template_for_project,
)
from ppt_ooxml import (
    DEFAULT_THEME_COLORS,
    ELASTIC_ASSET_EXTS,
    PptxError,
    apply_calibration_ops_to_slide,
    build_elastic_zip,
    build_layout_zip,
    clean_hex,
    compile_pptx_slide_to_elastic,
    compose_presentation,
    extract_header_from_pptx,
    extract_single_slide_pptx,
    extract_slide_vector_scene,
    get_slide_media_asset,
    inspect_and_unpack,
    luminance,
    mix_hex,
    parse_elastic_zip,
    parse_layout_zip,
    recolor_icon_png_bytes,
    sanitize_svg_markup,
    tint_svg_bytes,
    validate_body_zone_cleanliness,
    validate_pptx_package,
)

PREFIX = '/platform/v2/planning-center'
LOCK = threading.RLock()
MAX_SECTIONS = 120

BUILTIN_COLOR_PACKS = [
    {
        'id': 'builtin-tech-blue',
        'name': '内置 · 现代商务深蓝',
        'source_filename': '内置克制配色规范',
        'theme': {
            'isDark': False,
            'canvasBg': 'FFFFFF',
            'cardBg': 'F8FAFC',
            'divider': 'E2E8F0',
            'titleText': '0F172A',
            'bodyText': '334155',
            'mutedText': '64748B',
            'accentPrimary': '2B60FF',
            'accentSecondary': '6096E6',
            'accentSoft': 'F0F5FF',
            'tableHeaderBg': '0F1423',
            'tableHeaderText': 'FFFFFF',
            'tableStyle': 'soft-header',
            'fonts': {'major': 'Microsoft YaHei', 'minor': 'Microsoft YaHei'},
            'ooxmlColors': {
                'dk1': '0F172A', 'lt1': 'FFFFFF', 'dk2': '0F1423', 'lt2': 'F4F6FA',
                'accent1': '2B60FF', 'accent2': '6096E6', 'accent3': '1E3A8A',
                'accent4': '64748B', 'accent5': '0EA5E9', 'accent6': '059669',
            },
            'rawSwatches': ['2B60FF', '6096E6', '0F1423', '0EA5E9', '059669'],
            'ratioRule': '85%纯净白底 / 10%极夜深蓝层级 / 5%电光蓝与柔蓝点缀',
        },
    },
    {
        'id': 'builtin-gov-red',
        'name': '内置 · 庄重党政红金',
        'source_filename': '内置克制配色规范',
        'theme': {
            'isDark': False,
            'canvasBg': 'FFFFFF',
            'cardBg': 'FAFAFA',
            'divider': 'E5E7EB',
            'titleText': '1A1A1A',
            'bodyText': '374151',
            'mutedText': '6B7280',
            'accentPrimary': 'C00000',
            'accentSecondary': 'EBA64B',
            'accentSoft': 'FFF5F5',
            'tableHeaderBg': 'B91B21',
            'tableHeaderText': 'FFFFFF',
            'tableStyle': 'soft-header',
            'fonts': {'major': '思源黑体 CN', 'minor': '思源黑体 CN'},
            'ooxmlColors': {
                'dk1': '1A1A1A', 'lt1': 'FFFFFF', 'dk2': 'B91B21', 'lt2': 'FDF8F8',
                'accent1': 'C00000', 'accent2': 'EBA64B', 'accent3': '9F0D18',
                'accent4': '595959', 'accent5': '0A5CBD', 'accent6': '018B33',
            },
            'rawSwatches': ['C00000', 'B91B21', 'EBA64B', '9F0D18', '0A5CBD'],
            'ratioRule': '80%白底留白 / 15%沉稳黑灰层级 / 5%党政红与暖金点缀',
        },
    },
    {
        'id': 'builtin-editorial-warm',
        'name': '内置 · 咨询暖灰琥珀',
        'source_filename': '内置克制配色规范',
        'theme': {
            'isDark': False,
            'canvasBg': 'FAF8F5',
            'cardBg': 'FFFFFF',
            'divider': 'E7E5E4',
            'titleText': '1C1917',
            'bodyText': '44403C',
            'mutedText': '78716C',
            'accentPrimary': 'B45309',
            'accentSecondary': '0F766E',
            'accentSoft': 'FEF7ED',
            'tableHeaderBg': '292524',
            'tableHeaderText': 'FAFAF9',
            'tableStyle': 'clean-line',
            'fonts': {'major': 'Microsoft YaHei', 'minor': 'Microsoft YaHei'},
            'ooxmlColors': {
                'dk1': '1C1917', 'lt1': 'FAF8F5', 'dk2': '292524', 'lt2': 'F5F1EB',
                'accent1': 'B45309', 'accent2': '0F766E', 'accent3': '78350F',
                'accent4': '57534E', 'accent5': '0284C7', 'accent6': '15803D',
            },
            'rawSwatches': ['B45309', '0F766E', '292524', 'D97706'],
            'ratioRule': '85%暖白纸底 / 10%炭黑层级 / 5%琥珀与青绿点缀',
        },
    },
]


BUILTIN_CHROME_ASSETS = [
    # 6 Built-in Vector Top Header Bars (auto-follow theme accent1 / accent2)
    {
        'id': 'builtin-hdr-slant',
        'kind': 'header',
        'name': '斜切几何色块标题条',
        'preset_key': 'slant-ribbon',
        'config': {'heightPct': 14, 'desc': '左侧不规则斜切主色块 + 辅色饰块 + 底细线'},
    },
    {
        'id': 'builtin-hdr-fullbar',
        'kind': 'header',
        'name': '通栏渐变填充标题条',
        'preset_key': 'full-bar',
        'config': {'heightPct': 14, 'desc': '通栏主辅渐变色填充 + 醒目白字标题 + 右侧章标'},
    },
    {
        'id': 'builtin-hdr-badge',
        'kind': 'header',
        'name': '左竖条序号徽章页眉',
        'preset_key': 'left-badge',
        'config': {'heightPct': 14, 'desc': '主色竖条 + 圆角序号徽章 + 深色大标题'},
    },
    {
        'id': 'builtin-hdr-corner',
        'kind': 'header',
        'name': '折角不规则装饰页眉',
        'preset_key': 'corner-cut',
        'config': {'heightPct': 14, 'desc': '斜折角几何渐变主块 + 右侧双色装饰块'},
    },
    {
        'id': 'builtin-hdr-stripe',
        'kind': 'header',
        'name': '顶边双色彩带页眉',
        'preset_key': 'top-stripe',
        'config': {'heightPct': 13, 'desc': '顶部双色纤细彩带 + 编号大标题，最大化正文区'},
    },
    {
        'id': 'builtin-hdr-divider',
        'kind': 'header',
        'name': '底边渐细分割线页眉',
        'preset_key': 'thin-divider',
        'config': {'heightPct': 13, 'desc': '极简咨询风大标题 + 强调短条 + 浅灰通栏线'},
    },
    # 4 Built-in Clean Backgrounds
    {
        'id': 'builtin-bg-clean',
        'kind': 'background',
        'name': '纯净浅白画布',
        'preset_key': 'clean-white',
        'config': {'opacity': 1.0, 'veilOpacity': 0.0, 'tintWithAccent': False, 'desc': '极简纯净浅底，突出数据与图表'},
    },
    {
        'id': 'builtin-bg-glow',
        'kind': 'background',
        'name': '角标极光浅底',
        'preset_key': 'corner-glow',
        'config': {'opacity': 1.0, 'veilOpacity': 0.0, 'tintWithAccent': True, 'desc': '右下角柔和主题色光晕，自动跟随主题配色'},
    },
    {
        'id': 'builtin-bg-grid',
        'kind': 'background',
        'name': '极轻科技网格底',
        'preset_key': 'tech-grid',
        'config': {'opacity': 1.0, 'veilOpacity': 0.0, 'tintWithAccent': True, 'desc': '轻淡点阵与网格底纹，适合技术与方案汇报'},
    },
    {
        'id': 'builtin-bg-footer',
        'kind': 'background',
        'name': '商务底栏装饰底',
        'preset_key': 'footer-bar',
        'config': {'opacity': 1.0, 'veilOpacity': 0.0, 'tintWithAccent': True, 'desc': '纯净浅底 + 底部主题色细装饰条'},
    },
]

SMART_BLOCK_TYPES = ('banner', 'cards', 'hero', 'steps', 'photo', 'table', 'swot', 'graphic')

SMART_PRESET_KEYS = (
    'three-cols', 'split-left-hero', 'h-bands', 'numbered-2x2',
    'swot-4', 'process-photo', 'kpi-table', 'hero-kpi-left', 'custom',
)

BUILTIN_SMART_LAYOUTS = [
    {
        'id': 'smart-three-cols',
        'name': '自适应 · 三柱指标卡片',
        'layout_type': 'three-pillar',
        'structure_kind': 'cards',
        'item_capacity': 3,
        'has_images': 0,
        'position': 1,
        'recommended_sections': ['overview', 'positioning', 'value', 'concept', 'demand', 'tech-advanced', 'ai-plan', 'marketing-strategy', 'ux-engineering', 'roi'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'three-cols',
            'summary': '顶部综述横幅 + 2~5 栏弹性柱卡，字数变多自动伸展，增删条目自动重排',
            'minItems': 2,
            'maxItems': 5,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'headlineTopic': '项目核心定位与一句话价值结论',
            'itemsTopic': '核心亮点 / 产品支柱 / 关键能力拆解',
            'defaultContent': {
                'headline': '聚焦行业高频核心场景，以「平台底座 + 垂直定制 + 软硬协同」构建差异化竞争力。',
                'items': [
                    {'title': '核心能力底座', 'metric': '100% 自主可控', 'desc': '基于成熟通用底座深度定制，覆盖全流程业务闭环，支持国产化信创环境平滑部署。'},
                    {'title': '场景化体验升级', 'metric': '效率提升 45%', 'desc': '针对关键业务节点重构操作动线，减少人工干预环节，保障高并发下的极速响应。'},
                    {'title': '安全合规与交付', 'metric': '零泄密零故障', 'desc': '全链路数据加密、操作留痕与自动归档闭环，满足高标准政企交付与审计要求。'},
                ],
            },
        },
    },
    {
        'id': 'smart-split-left-hero',
        'name': '自适应 · 左深战略卡 + 右弹性行',
        'layout_type': 'hero-summary',
        'structure_kind': 'cards',
        'item_capacity': 4,
        'has_images': 0,
        'position': 2,
        'recommended_sections': ['overview', 'positioning', 'value', 'concept', 'policy-pos', 'policy-neg', 'market-size', 'market-bids', 'marketing', 'marketing-strategy', 'roi'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'split-left-hero',
            'summary': '左侧深色战略主卡 + 右侧交替色条弹性行，长文自动扩展行高不挤压',
            'minItems': 2,
            'maxItems': 6,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': True,
            'headlineTopic': '本页核心判断或战略纲领',
            'itemsTopic': '右侧分项拆解（战略动作 / 政策红利 / 关键卖点）',
            'defaultContent': {
                'headline': '以全栈自主创新为抓手，在 12 个月内完成标杆行业突破与规模化复制。',
                'heroVal': 'TOP 1',
                'heroSub': '细分赛道标杆产品定位，兼顾政企合规与极简交付体验',
                'items': [
                    {'title': '目标客群精准切入', 'metric': '覆盖 30+ 省市', 'desc': '优先切入高预算、强刚需的省级/市级标杆客户，形成可复制样板工程。'},
                    {'title': '产品差异化壁垒', 'metric': '3 项核心专利', 'desc': '围绕核心业务痛点打造独有功能模块，拉开与传统竞品的代际差距。'},
                    {'title': '生态协同与交付闭环', 'metric': '交付周期 -35%', 'desc': '标准化实施工具链与生态伙伴认证体系，显著降低单项目交付成本。'},
                ],
            },
        },
    },
    {
        'id': 'smart-process-photo',
        'name': '自适应 · 综述 + 三阶段流程 + 实拍图',
        'layout_type': 'timeline',
        'structure_kind': 'process',
        'item_capacity': 3,
        'has_images': 1,
        'position': 3,
        'recommended_sections': ['overview', 'scenarios', 'appearance-ui', 'ui-design', 'ux-ops', 'ux-engineering', 'similar-products', 'roadmap'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'process-photo',
            'summary': '顶部综述卡 + 左侧主题色同步三阶段弹性卡片 + 右侧可一键替换实拍大图',
            'minItems': 2,
            'maxItems': 5,
            'hasPhoto': True,
            'hasTable': False,
            'hasHeroMetric': False,
            'headlineTopic': '项目背景与核心业务概述（综述段）',
            'itemsTopic': '分阶段业务流程（如会前 / 会中 / 会后或阶段一二三）',
            'defaultContent': {
                'headline': '本项目基于成熟通用底座深度定制，围绕关键业务场景实现全流程数字化重构与安全闭环管控。',
                'items': [
                    {'title': '会前 · 筹备与分发', 'metric': '智能预审', 'desc': '文件快速分发、涉密文件精准管控、议程规划与排位自动编排。'},
                    {'title': '会中 · 协同与表决', 'metric': '毫秒级同步', 'desc': '多端签到管理、会议服务调度、电子表决与低延迟同屏广播。'},
                    {'title': '会后 · 归档与闭环', 'metric': '100% 留痕', 'desc': '会议结果自动归档存证、履职记录闭环统计及涉密材料安全回收。'},
                ],
            },
        },
    },
    {
        'id': 'smart-h-bands',
        'name': '自适应 · 横向色块指标带',
        'layout_type': 'hero-summary',
        'structure_kind': 'bullets',
        'item_capacity': 4,
        'has_images': 0,
        'position': 4,
        'recommended_sections': ['policy-pos', 'policy-neg', 'demand', 'bid-control', 'bid-response', 'localization', 'cost-advantage', 'ux-engineering'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'h-bands',
            'summary': '横向高辨识度色块胶囊 + 右侧大空间正文带，适合政策解读、痛点拆解与控标要点',
            'minItems': 2,
            'maxItems': 6,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'headlineTopic': '本页核心洞察与行动结论',
            'itemsTopic': '横向分条论述（维度名称 + 量化标签 + 详细展开）',
            'defaultContent': {
                'headline': '国家信创替代与数字化转型政策形成双重驱动，为本产品带来确定性增量窗口。',
                'items': [
                    {'title': '政策合规刚需', 'metric': '强驱动', 'desc': '各级党政机关及国央企明确国产化替代时间表，具备全栈信创资质成为入围硬门槛。'},
                    {'title': '安全保密升级', 'metric': '高权重', 'desc': '涉密会议与核心业务数据严禁外流，本地私有化部署与国密算法加密成为评标加分项。'},
                    {'title': '降本增效诉求', 'metric': 'ROI 清晰', 'desc': '无纸化与智能化工具直接压降耗材与会务人力支出，单年可收回首期软件投入。'},
                ],
            },
        },
    },
    {
        'id': 'smart-numbered-2x2',
        'name': '自适应 · 2×2 编号现代卡',
        'layout_type': 'matrix-quad',
        'structure_kind': 'cards',
        'item_capacity': 4,
        'has_images': 0,
        'position': 5,
        'recommended_sections': ['func-arch', 'tech-advanced', 'ai-plan', 'scenarios', 'ux-ops', 'ux-engineering', 'value', 'change-plan', 'standards-ref'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'numbered-2x2',
            'summary': '2×2 弹性网格编号卡片 + 底部指标高亮条 + 深色总览结论栏',
            'minItems': 2,
            'maxItems': 6,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'headlineTopic': '底部通栏总结论（一句话收口）',
            'itemsTopic': '4 大核心模块 / 功能域 / 应用场景详述',
            'defaultContent': {
                'headline': '四大核心引擎协同运转，形成「采集—分析—决策—归档」端到端智能闭环。',
                'items': [
                    {'title': '智能文档解析引擎', 'metric': '准确率 98.5%', 'desc': '自动识别多格式议案与报表结构，实现秒级要素提取、目录生成与敏感词校验。'},
                    {'title': '高并发协同架构', 'metric': '支持 2000+ 终端', 'desc': '弱网环境下保持画面低延迟同步，支持断线自动重连与毫秒级表决汇总。'},
                    {'title': '全栈信创适配', 'metric': '覆盖主流芯片/OS', 'desc': '原生兼容麒麟、统信、鲲鹏、飞腾及达梦等主流国产软硬件生态。'},
                    {'title': '零信任安全防线', 'metric': '三员分立管控', 'desc': '支持文件水印溯源、阅后即焚、外设管控与全生命周期审计日志。'},
                ],
            },
        },
    },
    {
        'id': 'smart-swot-4',
        'name': '自适应 · 标准四象限 SWOT',
        'layout_type': 'matrix-quad',
        'structure_kind': 'cards',
        'item_capacity': 4,
        'has_images': 0,
        'position': 6,
        'recommended_sections': ['swot', 'competitors', 'bid-control', 'bid-response'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'swot-4',
            'summary': '经典 S/W/O/T 四象限弹性卡片 + 底部深色战略应对结论条',
            'minItems': 4,
            'maxItems': 4,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'headlineTopic': 'SWOT 综合战略对策（SO/ST/WO/WT 收口）',
            'itemsTopic': '优势 S / 劣势 W / 机会 O / 威胁 T 四象限详述',
            'defaultContent': {
                'headline': '扬长避短策略：依托现有政企渠道与信创底座抢占标杆客户，以模块化交付补齐定制成本短板。',
                'items': [
                    {'title': '内部优势 (Strengths)', 'metric': '核心护城河', 'desc': '公司具备多年无纸化底层技术积累、成熟的硬件协同能力与高信任度政企客户基础。'},
                    {'title': '内部短板 (Weaknesses)', 'metric': '待补齐项', 'desc': '垂直细分场景专属模板与行业认证尚需加速沉淀，早期交付依赖核心研发支持。'},
                    {'title': '外部机会 (Opportunities)', 'metric': '增量窗口', 'desc': '国产化替代与智慧政务预算持续向安全可控软件倾斜，老旧系统迎来集中换代潮。'},
                    {'title': '外部威胁 (Threats)', 'metric': '风险预警', 'desc': '头部综合集成商低价捆绑竞争加剧，需通过体验与控标指标建立高壁垒。'},
                ],
            },
        },
    },
    {
        'id': 'smart-kpi-table',
        'name': '自适应 · 顶指标卡 + 规范拆解表',
        'layout_type': 'data-table',
        'structure_kind': 'table',
        'item_capacity': 3,
        'has_images': 0,
        'position': 7,
        'recommended_sections': ['competitors', 'scorecard', 'performance', 'ops-data', 'cost-advantage', 'func-arch', 'certs', 'design-standards', 'bid-control', 'bid-response', 'cost', 'manpower', 'resources', 'hardware-resources'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'kpi-table',
            'summary': '顶部 2~4 枚核心指标卡 + 下方主题同步原生对比/拆解表，适合竞品、性能与预算页',
            'minItems': 2,
            'maxItems': 4,
            'hasPhoto': False,
            'hasTable': True,
            'hasHeroMetric': False,
            'headlineTopic': '本页核心对比结论或指标摘要',
            'itemsTopic': '顶部核心指标卡（维度 + 关键数据 + 简评）',
            'defaultContent': {
                'headline': '在核心性能、国产化适配及综合成本三大关键维度上全面领先主流竞品。',
                'items': [
                    {'title': '综合成本优势', 'metric': '-22%', 'desc': '软硬一体化复用显著降低整机与部署成本'},
                    {'title': '并发响应时延', 'metric': '< 120ms', 'desc': '千人级会议同屏与表决零卡顿'},
                    {'title': '关键指标领先度', 'metric': '9 / 10 项', 'desc': '核心控标技术条款全面占优'},
                ],
                'tableHeaders': ['对比维度', '本方案规划', '主流竞品 A', '差异化优势'],
                'tableRows': [
                    ['国产化适配', '全栈芯片+OS+数据库认证', '仅支持部分国产 OS', '满足一票否决项'],
                    ['涉密文件管控', '动态水印 + 阅后即焚 + 回收', '基础权限控制', '符合高密级审计要求'],
                    ['交付周期', '标准版 7 天部署上线', '平均 25~30 天', '实施人力减半'],
                    ['AI 辅助能力', '议案摘要 + 纪要自动生成', '暂无原生集成', '显著提升代表体验'],
                ],
            },
        },
    },
    {
        'id': 'smart-hero-kpi-left',
        'name': '自适应 · 左大数字 + 阶梯里程碑表',
        'layout_type': 'chart-kpi',
        'structure_kind': 'table',
        'item_capacity': 3,
        'has_images': 0,
        'position': 8,
        'recommended_sections': ['market-size', 'market-bids', 'industry-overview', 'cost', 'roi', 'manpower', 'roadmap', 'marketing', 'standards', 'page-stats'],
        'smart_spec': {
            'engine': 'smart-flex-v1',
            'preset': 'hero-kpi-left',
            'summary': '左侧深色大数字战略卡 + 右侧三阶段里程碑卡 + 底部原生明细表',
            'minItems': 2,
            'maxItems': 3,
            'hasPhoto': False,
            'hasTable': True,
            'hasHeroMetric': True,
            'headlineTopic': '总体规模或阶段性目标摘要',
            'itemsTopic': '三阶段里程碑 / 年度目标卡（阶段 + 目标值 + 动作）',
            'defaultContent': {
                'headline': '三年滚动实现规模化跃升，首年打磨标杆、次年全国复制、三年领跑细分赛道。',
                'heroVal': '¥48.5亿',
                'heroSub': '2026~2028 目标细分市场可触达空间（CAGR 26.4%）',
                'items': [
                    {'title': '第一年 · 标杆验证', 'metric': '15 个样板', 'desc': '完成核心 V1.0 发布与首批省级/市级标杆交付'},
                    {'title': '第二年 · 规模复制', 'metric': '80+ 项目', 'desc': '建立渠道分销与标准化交付体系，营收翻倍'},
                    {'title': '第三年 · 生态领跑', 'metric': '市占率 18%', 'desc': '推出 AI 增强版与软硬全系矩阵，稳居第一梯队'},
                ],
                'tableHeaders': ['阶段周期', '核心里程碑', '关键投入', '预期产出'],
                'tableRows': [
                    ['Q1 - Q2', '完成架构定型与核心功能闭环', '研发 12 人月', '内测版通过标杆客户验收'],
                    ['Q3 - Q4', '完成信创互认证与首批商用交付', '研发+实施 18 人月', '落地 15 个标杆项目'],
                    ['次年全年', '全国渠道铺开与 AI 2.0 升级', '营销+研发协同', '实现正向盈利与规模复购'],
                ],
            },
        },
    },
    {
        'id': 'smart-graphic-split',
        'name': '自适应 · 左要点 + 右矢量图位',
        'layout_type': 'split-visual',
        'structure_kind': 'process',
        'item_capacity': 3,
        'has_images': 1,
        'position': 9,
        'recommended_sections': ['func-arch', 'tech-advanced', 'ecosystem', 'ai-plan', 'localization', 'overview'],
        'smart_spec': {
            'engine': 'smart-elastic-v3',
            'preset': 'custom',
            'summary': '顶部综述 + 左侧弹性要点卡 + 右侧 1:1 矢量图占位（在工作室可上传项目专属 SVG/PNG 架构图并随主题换色）',
            'minItems': 2,
            'maxItems': 5,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'hasGraphic': True,
            'style': {'density': 'normal', 'cardVariant': 'left-bar'},
            'rows': [
                {
                    'id': 'r_g_top',
                    'grow': False,
                    'cols': [{
                        'id': 'c_g_top',
                        'weight': 1.0,
                        'block': {
                            'id': 'b_g_banner',
                            'type': 'banner',
                            'variant': 'soft',
                            'text': '围绕核心架构与业务闭环，左侧文字自由伸展，右侧在企划工作室中可替换为本项目专属 SVG/PNG 矢量架构图。',
                        },
                    }],
                },
                {
                    'id': 'r_g_main',
                    'grow': True,
                    'cols': [
                        {
                            'id': 'c_g_steps',
                            'weight': 0.52,
                            'block': {
                                'id': 'b_g_steps',
                                'type': 'steps',
                                'variant': 'left-bar',
                                'items': [
                                    {'title': '统一平台底座', 'metric': '全栈自主', 'desc': '底层算力、安全加密与多端协同引擎一体化封装。', 'tone': 'accent1'},
                                    {'title': '业务能力中台', 'metric': '模块化编排', 'desc': '支持按行业场景灵活插拔功能组件，降低交付成本。', 'tone': 'accent2'},
                                    {'title': '全生命周期闭环', 'metric': '100% 留痕', 'desc': '数据采集、智能分析到审计归档端到端打通。', 'tone': 'accent1'},
                                ],
                            },
                        },
                        {
                            'id': 'c_g_vis',
                            'weight': 0.48,
                            'block': {
                                'id': 'b_g_graphic',
                                'type': 'graphic',
                                'caption': '项目专属矢量架构图位（工作室可一键上传 SVG/PNG 替换）',
                                'tintWithTheme': True,
                                'svgCode': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 260"><circle cx="180" cy="130" r="88" fill="none" stroke="{{accent1}}" stroke-width="11" stroke-dasharray="130 26"/><circle cx="180" cy="130" r="46" fill="{{accent1}}" opacity="0.14"/><circle cx="180" cy="42" r="17" fill="{{accent1}}"/><circle cx="256" cy="174" r="17" fill="{{accent2}}"/><circle cx="104" cy="174" r="17" fill="{{dk1}}"/><text x="180" y="135" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="700" fill="{{dk1}}">核心架构闭环</text></svg>',
                            },
                        },
                    ],
                },
            ],
            'defaultContent': {
                'headline': '围绕核心架构与业务闭环，左侧文字自由伸展，右侧在企划工作室中可替换为本项目专属 SVG/PNG 矢量架构图。',
                'items': [
                    {'title': '统一平台底座', 'metric': '全栈自主', 'desc': '底层算力、安全加密与多端协同引擎一体化封装。', 'tone': 'accent1'},
                    {'title': '业务能力中台', 'metric': '模块化编排', 'desc': '支持按行业场景灵活插拔功能组件，降低交付成本。', 'tone': 'accent2'},
                    {'title': '全生命周期闭环', 'metric': '100% 留痕', 'desc': '数据采集、智能分析到审计归档端到端打通。', 'tone': 'accent1'},
                ],
            },
        },
    },
    {
        'id': 'smart-divider-dark-gradient',
        'name': '过渡页 · 深色渐变商务大章号',
        'layout_type': 'divider',
        'zone': 'divider',
        'structure_kind': 'cards',
        'item_capacity': 1,
        'has_images': 0,
        'position': 10,
        'recommended_sections': ['divider', 'divider-01', 'divider-02', 'divider-03', 'divider-04', 'divider-05', 'divider-06'],
        'smart_spec': {
            'engine': 'smart-box-v4',
            'preset': 'custom',
            'summary': '全出血深色主题渐变背景 + 巨幅章号 + 竖线分隔 + 高亮章节标题与导语',
            'minItems': 1,
            'maxItems': 4,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'hasGraphic': False,
            'root': {
                'id': 'r_div_dark',
                'type': 'frame',
                'label': '深色商务章节过渡页',
                'direction': 'v',
                'overflow': 'hidden',
                'skin': {'gradient': {'from': 'dark', 'to': 'accent1', 'angle': 135}, 'radiusCqw': 0.0},
                'children': [
                    {
                        'id': 'div_dk_hdr',
                        'type': 'frame',
                        'direction': 'h',
                        'justify': 'between',
                        'align': 'center',
                        'heightCqw': 9.0,
                        'pad': [2.2, 5.0, 1.0, 5.0],
                        'children': [
                            {'id': 'div_corp', 'type': 'text', 'label': '品牌抬头', 'heightMode': 'hug', 'pt': 13.0, 'bold': True, 'color': 'card', 'text': 'PRODUCT PLANNING'},
                            {'id': 'div_tag', 'type': 'text', 'label': '右上章节英文标', 'heightMode': 'hug', 'pt': 11.5, 'color': 'soft', 'skin': {'align': 'right'}, 'text': 'CHAPTER // PROJECT OVERVIEW'},
                        ],
                    },
                    {
                        'id': 'div_dk_mid',
                        'type': 'frame',
                        'weight': 1.0,
                        'heightMode': 'fill',
                        'direction': 'h',
                        'justify': 'start',
                        'align': 'center',
                        'gapCqw': 3.6,
                        'pad': [1.0, 6.0, 2.0, 6.0],
                        'children': [
                            {
                                'id': 'div_dk_num_box',
                                'type': 'frame',
                                'label': '巨幅章号区',
                                'widthCqw': 28.0,
                                'direction': 'v',
                                'justify': 'center',
                                'align': 'center',
                                'pad': [2.0, 1.0, 2.0, 1.0],
                                'skin': {'bg': 'accent2', 'radiusCqw': 1.2, 'shadow': 'md'},
                                'children': [
                                    {'id': 'div_num', 'type': 'text', 'label': '章节序号', 'heightMode': 'hug', 'pt': 136.0, 'lineHeight': 1.08, 'bold': True, 'color': 'card', 'skin': {'align': 'center'}, 'text': '01'},
                                ],
                            },
                            {'id': 'div_dk_vline', 'type': 'shape', 'widthCqw': 0.45, 'heightCqw': 24.0, 'color': 'accent2', 'shapeKind': 'vline'},
                            {
                                'id': 'div_dk_info',
                                'type': 'frame',
                                'label': '章节标题区',
                                'weight': 1.0,
                                'direction': 'v',
                                'justify': 'center',
                                'align': 'start',
                                'gapCqw': 1.3,
                                'children': [
                                    {
                                        'id': 'div_pill',
                                        'type': 'shape',
                                        'label': '章标胶囊',
                                        'widthCqw': 11.5,
                                        'heightCqw': 3.2,
                                        'pt': 13.5,
                                        'bold': True,
                                        'shapeKind': 'rect',
                                        'skin': {'bg': 'card', 'radiusCqw': 0.5, 'textColor': 'accent1'},
                                        'text': '第一章',
                                    },
                                    {'id': 'div_title', 'type': 'text', 'label': '章节大标题', 'heightMode': 'hug', 'pt': 46.0, 'lineHeight': 1.18, 'bold': True, 'color': 'card', 'text': '项目概述'},
                                    {'id': 'div_en', 'type': 'text', 'label': '英文主题标', 'heightMode': 'hug', 'pt': 15.0, 'bold': True, 'color': 'soft', 'text': 'PROJECT OVERVIEW'},
                                    {'id': 'div_sub', 'type': 'text', 'label': '章节导语', 'heightMode': 'hug', 'pt': 15.0, 'lineHeight': 1.55, 'color': 'soft', 'text': '聚焦项目核心目标、系统组成与增量价值，奠定整份企划方案的战略基线。'},
                                ],
                            },
                        ],
                    },
                    {
                        'id': 'div_dk_ftr',
                        'type': 'frame',
                        'direction': 'h',
                        'justify': 'between',
                        'align': 'center',
                        'heightCqw': 6.4,
                        'pad': [0.0, 5.0, 0.0, 5.0],
                        'skin': {'bg': 'dark'},
                        'children': [
                            {'id': 'div_fl', 'type': 'text', 'label': '左下角标', 'heightMode': 'hug', 'pt': 11.0, 'color': 'soft', 'text': 'PRODUCT PLANNING CENTER'},
                            {'id': 'div_fr', 'type': 'text', 'label': '右下角标', 'heightMode': 'hug', 'pt': 11.0, 'color': 'soft', 'skin': {'align': 'right'}, 'text': 'SYSTEM PROPOSAL'},
                        ],
                    },
                ],
            },
        },
    },
    {
        'id': 'smart-divider-minimal-line',
        'name': '过渡页 · 极简留白几何线条',
        'layout_type': 'divider',
        'zone': 'divider',
        'structure_kind': 'cards',
        'item_capacity': 1,
        'has_images': 0,
        'position': 11,
        'recommended_sections': ['divider', 'divider-01', 'divider-02', 'divider-03', 'divider-04', 'divider-05', 'divider-06'],
        'smart_spec': {
            'engine': 'smart-box-v4',
            'preset': 'custom',
            'summary': '高克制咨询风浅底留白 + 顶部细色带 + 巨幅主题色章号 + 极简横线构图',
            'minItems': 1,
            'maxItems': 4,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'hasGraphic': False,
            'root': {
                'id': 'r_div_min',
                'type': 'frame',
                'label': '极简咨询风章节过渡页',
                'direction': 'v',
                'overflow': 'hidden',
                'skin': {'bg': 'card', 'radiusCqw': 0.0},
                'children': [
                    {
                        'id': 'div_min_top_bar',
                        'type': 'frame',
                        'heightCqw': 1.2,
                        'direction': 'h',
                        'skin': {'gradient': {'from': 'accent1', 'to': 'accent2', 'angle': 90}},
                        'children': [],
                    },
                    {
                        'id': 'div_min_hdr',
                        'type': 'frame',
                        'direction': 'h',
                        'justify': 'between',
                        'align': 'center',
                        'heightCqw': 8.5,
                        'pad': [1.8, 6.0, 0.8, 6.0],
                        'children': [
                            {'id': 'div_pill', 'type': 'text', 'label': '章节标签', 'heightMode': 'hug', 'pt': 13.5, 'bold': True, 'color': 'accent1', 'text': '第一章'},
                            {'id': 'div_en', 'type': 'text', 'label': '英文主题标', 'heightMode': 'hug', 'pt': 12.0, 'bold': True, 'color': 'muted', 'skin': {'align': 'right'}, 'text': 'PROJECT OVERVIEW'},
                        ],
                    },
                    {
                        'id': 'div_min_body',
                        'type': 'frame',
                        'weight': 1.0,
                        'heightMode': 'fill',
                        'direction': 'v',
                        'justify': 'center',
                        'align': 'start',
                        'gapCqw': 1.4,
                        'pad': [0.0, 10.0, 3.0, 8.0],
                        'children': [
                            {'id': 'div_num', 'type': 'text', 'label': '章节序号', 'heightMode': 'hug', 'pt': 128.0, 'lineHeight': 1.0, 'bold': True, 'color': 'accent1', 'text': '01'},
                            {'id': 'div_min_rule', 'type': 'shape', 'widthCqw': 16.0, 'heightCqw': 0.6, 'shapeKind': 'rect', 'skin': {'gradient': {'from': 'accent1', 'to': 'accent2', 'angle': 90}, 'radiusCqw': 0.3}},
                            {'id': 'div_title', 'type': 'text', 'label': '章节大标题', 'heightMode': 'hug', 'pt': 46.0, 'lineHeight': 1.18, 'bold': True, 'color': 'dk1', 'text': '项目概述'},
                            {'id': 'div_sub', 'type': 'text', 'label': '章节导语', 'heightMode': 'hug', 'pt': 16.0, 'lineHeight': 1.58, 'color': 'muted', 'text': '聚焦项目核心目标、系统组成与增量价值，奠定整份企划方案的战略基线。'},
                        ],
                    },
                    {
                        'id': 'div_min_ftr',
                        'type': 'frame',
                        'direction': 'h',
                        'justify': 'between',
                        'align': 'center',
                        'heightCqw': 6.0,
                        'pad': [0.0, 6.0, 0.0, 6.0],
                        'skin': {'bg': 'soft'},
                        'children': [
                            {'id': 'div_fl', 'type': 'text', 'label': '左下角标', 'heightMode': 'hug', 'pt': 11.0, 'color': 'muted', 'text': 'PRODUCT PLANNING'},
                            {'id': 'div_fr', 'type': 'text', 'label': '右下角标', 'heightMode': 'hug', 'pt': 11.0, 'color': 'muted', 'skin': {'align': 'right'}, 'text': 'SECTION TRANSITION'},
                        ],
                    },
                ],
            },
        },
    },
    {
        'id': 'smart-divider-agenda-list',
        'name': '过渡页 · 含本章子页目录清单',
        'layout_type': 'divider',
        'zone': 'divider',
        'structure_kind': 'cards',
        'item_capacity': 6,
        'has_images': 0,
        'position': 12,
        'recommended_sections': ['divider', 'divider-01', 'divider-02', 'divider-03', 'divider-04', 'divider-05', 'divider-06'],
        'smart_spec': {
            'engine': 'smart-box-v4',
            'preset': 'custom',
            'summary': '左 42% 主题渐变章号卡 + 右 58% 自动汇总本章已启用子页清单，汇报转场一目了然',
            'minItems': 1,
            'maxItems': 8,
            'hasPhoto': False,
            'hasTable': False,
            'hasHeroMetric': False,
            'hasGraphic': False,
            'root': {
                'id': 'r_div_agenda',
                'type': 'frame',
                'label': '含子目录清单章节过渡页',
                'direction': 'h',
                'overflow': 'hidden',
                'skin': {'bg': 'card', 'radiusCqw': 0.0},
                'children': [
                    {
                        'id': 'div_ag_left',
                        'type': 'frame',
                        'label': '左侧章节主卡',
                        'widthCqw': 42.0,
                        'heightMode': 'fill',
                        'direction': 'v',
                        'justify': 'between',
                        'pad': [4.2, 3.6, 3.6, 4.4],
                        'skin': {'gradient': {'from': 'accent1', 'to': 'accent2', 'angle': 155}},
                        'children': [
                            {
                                'id': 'div_pill',
                                'type': 'shape',
                                'label': '章标胶囊',
                                'widthCqw': 11.5,
                                'heightCqw': 3.2,
                                'pt': 13.0,
                                'bold': True,
                                'shapeKind': 'rect',
                                'skin': {'bg': 'card', 'radiusCqw': 0.5, 'textColor': 'accent1'},
                                'text': '第一章',
                            },
                            {
                                'id': 'div_ag_center',
                                'type': 'frame',
                                'direction': 'v',
                                'justify': 'center',
                                'align': 'start',
                                'gapCqw': 1.2,
                                'children': [
                                    {'id': 'div_num', 'type': 'text', 'label': '章节序号', 'heightMode': 'hug', 'pt': 118.0, 'lineHeight': 1.0, 'bold': True, 'color': 'card', 'text': '01'},
                                    {'id': 'div_title', 'type': 'text', 'label': '章节大标题', 'heightMode': 'hug', 'pt': 36.0, 'lineHeight': 1.18, 'bold': True, 'color': 'card', 'text': '项目概述'},
                                    {'id': 'div_en', 'type': 'text', 'label': '英文主题标', 'heightMode': 'hug', 'pt': 13.0, 'bold': True, 'color': 'soft', 'text': 'PROJECT OVERVIEW'},
                                ],
                            },
                            {'id': 'div_sub', 'type': 'text', 'label': '章节导语', 'heightMode': 'hug', 'pt': 13.5, 'lineHeight': 1.5, 'color': 'soft', 'text': '围绕本章核心议题逐页展开，清晰呈现调研依据与关键决策结论。'},
                        ],
                    },
                    {
                        'id': 'div_ag_right',
                        'type': 'frame',
                        'label': '右侧本章目录清单',
                        'weight': 1.0,
                        'heightMode': 'fill',
                        'direction': 'v',
                        'justify': 'start',
                        'gapCqw': 1.4,
                        'pad': [4.6, 5.2, 4.2, 4.8],
                        'skin': {'bg': 'soft'},
                        'children': [
                            {'id': 'div_ag_head', 'type': 'text', 'label': '目录抬头', 'heightMode': 'hug', 'pt': 16.0, 'bold': True, 'color': 'accent1', 'text': '本章核心议题 · CHAPTER AGENDA'},
                            {
                                'id': 'div_agenda_list',
                                'type': 'icon-list',
                                'label': '本章子页清单',
                                'weight': 1.0,
                                'gapCqw': 0.85,
                                'items': [
                                    {'title': '01 · 项目概述', 'desc': '明确项目背景、核心目标与关键能力特性', 'iconId': 'target-goal', 'tone': 'accent1'},
                                    {'title': '02 · 项目定位', 'desc': '界定目标市场、核心客户群体与典型应用场景', 'iconId': 'compass-dir', 'tone': 'accent2'},
                                    {'title': '03 · 项目价值', 'desc': '量化对公司、客户及终端用户的增量价值', 'iconId': 'trend-up', 'tone': 'accent1'},
                                ],
                            },
                        ],
                    },
                ],
            },
        },
    },
]


def normalize_layout_slots(slots):
    """Ensure every slot has string id ('sp:<spId>'), string spId, sample text, label, and 4-number box."""
    out = []
    for idx, raw in enumerate(slots or []):
        if not isinstance(raw, dict):
            continue
        s = dict(raw)
        sp_raw = s.get('spId')
        if sp_raw is None or str(sp_raw).strip() == '':
            sp_raw = str(s.get('id') or '').replace('sp:', '').strip()
        sp_id = str(sp_raw).strip()
        sid = str(s.get('id') or '').strip()
        if not sid:
            sid = f'sp:{sp_id}' if sp_id else f'sp:idx_{idx}'
        sample = s.get('sample')
        if sample is None:
            sample = s.get('text') or ''
        sample = str(sample)
        box = s.get('box')
        if not isinstance(box, list) or len(box) != 4:
            box = [0.05, 0.2, 0.4, 0.1]
        s['id'] = sid
        s['spId'] = sp_id or sid.replace('sp:', '')
        s['sample'] = sample
        s['label'] = str(s.get('label') or s.get('name') or sid)
        s['name'] = str(s.get('name') or s['label'])
        s['role'] = str(s.get('role') or ('title' if s.get('semanticKey') == 'title' else 'body'))
        s['fontSize'] = float(s.get('fontSize') or 14.0)
        s['maxChars'] = int(s.get('maxChars') or max(12, len(sample)))
        s['box'] = [float(box[0]), float(box[1]), float(box[2]), float(box[3])]
        s['locked'] = bool(s.get('locked', False))
        s['semanticKey'] = str(s.get('semanticKey') or '')
        s['contentTopic'] = str(s.get('contentTopic') or '').strip()[:60]
        s['aiHint'] = str(s.get('aiHint') or '').strip()[:120]
        out.append(s)
    return out


def normalize_layout_images(images):
    """Ensure every image metadata entry has string id ('pic:<picId>'), string picId, label, and 4-number box."""
    out = []
    for idx, raw in enumerate(images or []):
        if not isinstance(raw, dict):
            continue
        im = dict(raw)
        pic_raw = im.get('picId')
        if pic_raw is None or str(pic_raw).strip() == '':
            pic_raw = str(im.get('id') or '').replace('pic:', '').strip()
        pic_id = str(pic_raw).strip()
        iid = str(im.get('id') or '').strip()
        if not iid:
            iid = f'pic:{pic_id}' if pic_id else f'pic:idx_{idx}'
        box = im.get('box')
        if not isinstance(box, list) or len(box) != 4:
            box = [0.05, 0.2, 0.4, 0.4]
        im['id'] = iid
        im['picId'] = pic_id or iid.replace('pic:', '')
        im['embedRid'] = str(im.get('embedRid') or '')
        im['label'] = str(im.get('label') or im.get('name') or '配图')
        im['name'] = str(im.get('name') or im['label'])
        im['role'] = str(im.get('role') or ('replaceable' if im.get('replaceable') else 'decorative'))
        im['replaceable'] = bool(im.get('replaceable', im['role'] == 'replaceable'))
        im['semanticKey'] = str(im.get('semanticKey') or '')
        im['contentTopic'] = str(im.get('contentTopic') or '').strip()[:60]
        tr = str(im.get('tintRole') or 'none')
        im['tintRole'] = tr if tr in ('none', 'accent1', 'accent2', 'dk1', 'lt1') else 'none'
        if im.get('iconId'):
            im['iconId'] = str(im['iconId'])[:48]
        if im.get('badgeStyle') in ('plain', 'soft-circle', 'solid-circle'):
            im['badgeStyle'] = str(im['badgeStyle'])
        im['box'] = [float(box[0]), float(box[1]), float(box[2]), float(box[3])]
        out.append(im)
    return out


def normalize_color_map(cmap):
    """Support both flat {'HEX': {'scheme': 'accent1'}} and structured {'accent1': {'originalSample': ...}, 'mappings': [...]}."""
    if not isinstance(cmap, dict):
        return {}
    out = {}
    for k, v in cmap.items():
        hk = str(k or '').upper().lstrip('#')
        if re.fullmatch(r'[0-9A-F]{6}', hk) and isinstance(v, dict):
            out[hk] = v
    for slot_key in ('accent1', 'accent2'):
        entry = cmap.get(slot_key)
        if isinstance(entry, dict):
            orig = str(entry.get('originalSample') or entry.get('original') or '').upper().lstrip('#')
            tgt = str(entry.get('themeSlot') or slot_key)
            if re.fullmatch(r'[0-9A-F]{6}', orig) and orig not in out:
                out[orig] = {'scheme': tgt}
    for m in cmap.get('mappings') or []:
        if isinstance(m, dict):
            orig = str(m.get('original') or '').upper().lstrip('#')
            tgt = str(m.get('target') or m.get('scheme') or '')
            if re.fullmatch(r'[0-9A-F]{6}', orig) and tgt in ('accent1', 'accent2'):
                out[orig] = {'scheme': tgt}
    return out


class PlanningCenterError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def stamp():
    return datetime.now(timezone.utc).isoformat()


def new_id():
    return secrets.token_hex(16)


def encode_json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def safe_filename(name, fallback='planning-deck.pptx'):
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', '_', str(name or '').strip()).strip('._ ')
    if not cleaned:
        return fallback
    return cleaned[:100]


def tiptap_to_bullets(doc):
    """Extract clean plain-text lines from a Tiptap JSON document."""
    if not isinstance(doc, dict):
        return []
    lines = []

    def walk(node):
        if not isinstance(node, dict):
            return
        ntype = node.get('type')
        attrs = node.get('attrs') or {}
        # Exclude unedited template instruction callouts
        if ntype == 'callout' and attrs.get('researchInstructions') is True:
            txt = ''.join(extract_text(node)).strip()
            if txt == str(attrs.get('researchInstructionSource', '')).strip():
                return
        if ntype in ('paragraph', 'heading'):
            txt = ''.join(extract_text(node)).strip()
            if txt:
                lines.append(txt)
            return
        for ch in node.get('content', []) if isinstance(node.get('content'), list) else []:
            walk(ch)

    def extract_text(node):
        if not isinstance(node, dict):
            return []
        if node.get('type') == 'text':
            return [str(node.get('text', ''))]
        out = []
        for ch in node.get('content', []) if isinstance(node.get('content'), list) else []:
            out.extend(extract_text(ch))
        return out

    walk(doc)
    return lines


def tiptap_extract_first_table(doc):
    """If a rich document contains a Tiptap table, extract {headers, rows}."""
    if not isinstance(doc, dict):
        return None

    def cell_text(node):
        if not isinstance(node, dict):
            return ''
        if node.get('type') == 'text':
            return str(node.get('text', ''))
        parts = []
        for ch in node.get('content', []) if isinstance(node.get('content'), list) else []:
            t = cell_text(ch)
            if t:
                parts.append(t)
        return '\n'.join(parts) if node.get('type') in ('tableCell', 'tableHeader') else ''.join(parts)

    def find_table(node):
        if not isinstance(node, dict):
            return None
        if node.get('type') == 'table':
            rows = []
            for tr in node.get('content', []):
                if tr.get('type') != 'tableRow':
                    continue
                row = [cell_text(tc).strip() for tc in tr.get('content', []) if tc.get('type') in ('tableCell', 'tableHeader')]
                if row:
                    rows.append(row)
            if rows:
                return {'headers': rows[0], 'rows': rows[1:]}
            return None
        for ch in node.get('content', []) if isinstance(node.get('content'), list) else []:
            found = find_table(ch)
            if found:
                return found
        return None

    return find_table(doc)


def empty_tiptap(guidance=''):
    content = []
    if guidance:
        content.append({
            'type': 'callout',
            'attrs': {'type': 'info', 'researchInstructions': True, 'researchInstructionSource': guidance},
            'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': guidance}]}],
        })
    content.append({'type': 'paragraph'})
    return {'type': 'doc', 'content': content}


class PlanningCenter:
    def __init__(self, data_dir):
        self.data_dir = Path(data_dir)
        self.db_path = self.data_dir / 'planning-center.sqlite3'
        self.assets_dir = self.data_dir / 'planning-center-assets'
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'packs').mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'layouts').mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'staging').mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'project-media').mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'chrome').mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'exports').mkdir(parents=True, exist_ok=True)
        (self.assets_dir / 'uploads').mkdir(parents=True, exist_ok=True)

        with self.db() as db:
            db.executescript('''
            CREATE TABLE IF NOT EXISTS pc_style_packs(
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                scope TEXT NOT NULL DEFAULT 'personal',
                status TEXT NOT NULL DEFAULT 'draft',
                name TEXT NOT NULL,
                source_filename TEXT NOT NULL DEFAULT '',
                theme_json TEXT NOT NULL,
                pptx_relpath TEXT NOT NULL DEFAULT '',
                theme_xml_relpath TEXT NOT NULL DEFAULT '',
                layout_count INTEGER NOT NULL DEFAULT 0,
                washed_nodes INTEGER NOT NULL DEFAULT 0,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                revision INTEGER NOT NULL DEFAULT 0,
                created TEXT NOT NULL,
                updated TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS pc_style_layouts(
                id TEXT PRIMARY KEY,
                pack_id TEXT NOT NULL,
                slide_no INTEGER NOT NULL,
                name TEXT NOT NULL,
                layout_type TEXT NOT NULL,
                recommended_sections_json TEXT NOT NULL DEFAULT '[]',
                slot_schema_json TEXT NOT NULL DEFAULT '[]',
                tables_json TEXT NOT NULL DEFAULT '[]',
                skeleton_json TEXT NOT NULL DEFAULT '[]',
                char_count INTEGER NOT NULL DEFAULT 0,
                pic_count INTEGER NOT NULL DEFAULT 0,
                enabled INTEGER NOT NULL DEFAULT 1,
                position INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_pc_layouts_pack ON pc_style_layouts(pack_id, position);

            CREATE TABLE IF NOT EXISTS pc_projects(
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                name TEXT NOT NULL,
                preset TEXT NOT NULL DEFAULT 'system-v4',
                research_project_id TEXT NOT NULL DEFAULT '',
                research_project_name TEXT NOT NULL DEFAULT '',
                theme_pack_id TEXT NOT NULL DEFAULT 'builtin-tech-blue',
                custom_theme_json TEXT NOT NULL DEFAULT '{}',
                archived INTEGER NOT NULL DEFAULT 0,
                deleted INTEGER NOT NULL DEFAULT 0,
                revision INTEGER NOT NULL DEFAULT 0,
                created TEXT NOT NULL,
                updated TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_pc_projects_owner ON pc_projects(owner, deleted, archived, updated);

            CREATE TABLE IF NOT EXISTS pc_sections(
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                chapter TEXT NOT NULL,
                code TEXT NOT NULL,
                title TEXT NOT NULL,
                position INTEGER NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                editor_mode TEXT NOT NULL DEFAULT 'rich',
                layout_type TEXT NOT NULL DEFAULT 'hero-summary',
                layout_id TEXT NOT NULL DEFAULT '',
                guidance TEXT NOT NULL DEFAULT '',
                ai_field_schema_json TEXT NOT NULL DEFAULT '[]',
                slots_json TEXT NOT NULL DEFAULT '{}',
                table_json TEXT NOT NULL DEFAULT '{}',
                rich_content_json TEXT NOT NULL DEFAULT '{}',
                revision INTEGER NOT NULL DEFAULT 0,
                updated TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_pc_sections_project ON pc_sections(project_id, position);

            CREATE TABLE IF NOT EXISTS pc_exports(
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                owner TEXT NOT NULL,
                kind TEXT NOT NULL DEFAULT 'generated',
                filename TEXT NOT NULL,
                theme_name TEXT NOT NULL DEFAULT '',
                slide_count INTEGER NOT NULL DEFAULT 0,
                file_relpath TEXT NOT NULL,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                created TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_pc_exports_project ON pc_exports(project_id, created);

            CREATE TABLE IF NOT EXISTS pc_chrome_assets(
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                scope TEXT NOT NULL DEFAULT 'personal',
                status TEXT NOT NULL DEFAULT 'draft',
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                builtin INTEGER NOT NULL DEFAULT 0,
                preset_key TEXT NOT NULL DEFAULT '',
                config_json TEXT NOT NULL DEFAULT '{}',
                asset_relpath TEXT NOT NULL DEFAULT '',
                preview_relpath TEXT NOT NULL DEFAULT '',
                source_filename TEXT NOT NULL DEFAULT '',
                size_bytes INTEGER NOT NULL DEFAULT 0,
                revision INTEGER NOT NULL DEFAULT 0,
                created TEXT NOT NULL,
                updated TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_pc_chrome_kind ON pc_chrome_assets(kind, status, updated);
            ''')
            self._migrate_layouts_table(db)
            self._seed_builtin_packs(db)
            self._seed_builtin_chrome(db)
            self._seed_builtin_smart_layouts(db)
        if self.db_path.exists():
            os.chmod(self.db_path, 0o600)

    def _migrate_layouts_table(self, db):
        """Safely add standalone single-page layout columns to pc_style_layouts for backward compatibility."""
        cols = {row['name'] for row in db.execute('PRAGMA table_info(pc_style_layouts)').fetchall()}
        additions = [
            ('owner', "TEXT NOT NULL DEFAULT ''"),
            ('scope', "TEXT NOT NULL DEFAULT 'personal'"),
            ('status', "TEXT NOT NULL DEFAULT 'draft'"),
            ('pptx_relpath', "TEXT NOT NULL DEFAULT ''"),
            ('preview_relpath', "TEXT NOT NULL DEFAULT ''"),
            ('color_map_json', "TEXT NOT NULL DEFAULT '{}'"),
            ('source_filename', "TEXT NOT NULL DEFAULT ''"),
            ('washed_nodes', 'INTEGER NOT NULL DEFAULT 0'),
            ('size_bytes', 'INTEGER NOT NULL DEFAULT 0'),
            ('revision', 'INTEGER NOT NULL DEFAULT 0'),
            ('created', "TEXT NOT NULL DEFAULT ''"),
            ('updated', "TEXT NOT NULL DEFAULT ''"),
            ('images_json', "TEXT NOT NULL DEFAULT '[]'"),
            ('structure_kind', "TEXT NOT NULL DEFAULT 'bullets'"),
            ('item_capacity', 'INTEGER NOT NULL DEFAULT 3'),
            ('has_images', 'INTEGER NOT NULL DEFAULT 0'),
            ('fingerprint', "TEXT NOT NULL DEFAULT ''"),
            ('zone', "TEXT NOT NULL DEFAULT 'full'"),
            ('smart_spec_json', "TEXT NOT NULL DEFAULT ''"),
        ]
        for col_name, col_def in additions:
            if col_name not in cols:
                db.execute(f'ALTER TABLE pc_style_layouts ADD COLUMN {col_name} {col_def}')

        proj_cols = {row['name'] for row in db.execute('PRAGMA table_info(pc_projects)').fetchall()}
        for col_name, col_def in (
            ('background_id', "TEXT NOT NULL DEFAULT ''"),
            ('header_id', "TEXT NOT NULL DEFAULT ''"),
            ('template_id', "TEXT NOT NULL DEFAULT ''"),
            ('template_name', "TEXT NOT NULL DEFAULT ''"),
            ('template_version', "TEXT NOT NULL DEFAULT ''"),
            ('research_publication_id', "TEXT NOT NULL DEFAULT ''"),
            ('has_user_edits', 'INTEGER NOT NULL DEFAULT 0'),
        ):
            if col_name not in proj_cols:
                db.execute(f'ALTER TABLE pc_projects ADD COLUMN {col_name} {col_def}')
        ensure_directory_template_schema(db)

        sec_cols = {row['name'] for row in db.execute('PRAGMA table_info(pc_sections)').fetchall()}
        for col_name, col_def in (
            ('content_model_json', "TEXT NOT NULL DEFAULT '{}'"),
            ('layout_locked', 'INTEGER NOT NULL DEFAULT 0'),
            ('chrome_mode', "TEXT NOT NULL DEFAULT 'auto'"),
            ('background_override_id', "TEXT NOT NULL DEFAULT ''"),
            ('header_override_id', "TEXT NOT NULL DEFAULT ''"),
        ):
            if col_name not in sec_cols:
                db.execute(f'ALTER TABLE pc_sections ADD COLUMN {col_name} {col_def}')
        # Per-section default layout pinning (shared admin default + personal user override)
        db.execute('''
            CREATE TABLE IF NOT EXISTS pc_section_layout_defaults(
                section_code TEXT NOT NULL,
                scope TEXT NOT NULL DEFAULT 'personal',
                owner TEXT NOT NULL DEFAULT '',
                layout_id TEXT NOT NULL,
                updated TEXT NOT NULL,
                PRIMARY KEY (section_code, scope, owner)
            )
        ''')
        # Per-section layout display ordering (shared admin order + personal user override)
        db.execute('''
            CREATE TABLE IF NOT EXISTS pc_section_layout_orders(
                section_code TEXT NOT NULL,
                scope TEXT NOT NULL DEFAULT 'personal',
                owner TEXT NOT NULL DEFAULT '',
                layout_ids_json TEXT NOT NULL DEFAULT '[]',
                updated TEXT NOT NULL,
                PRIMARY KEY (section_code, scope, owner)
            )
        ''')
        # Backfill legacy pack-linked layouts
        db.execute('''
            UPDATE pc_style_layouts
            SET owner = COALESCE((SELECT owner FROM pc_style_packs WHERE pc_style_packs.id = pc_style_layouts.pack_id), owner),
                scope = COALESCE((SELECT scope FROM pc_style_packs WHERE pc_style_packs.id = pc_style_layouts.pack_id), scope),
                status = COALESCE((SELECT status FROM pc_style_packs WHERE pc_style_packs.id = pc_style_layouts.pack_id), status),
                source_filename = COALESCE((SELECT source_filename FROM pc_style_packs WHERE pc_style_packs.id = pc_style_layouts.pack_id), source_filename),
                created = COALESCE((SELECT created FROM pc_style_packs WHERE pc_style_packs.id = pc_style_layouts.pack_id), created),
                updated = COALESCE((SELECT updated FROM pc_style_packs WHERE pc_style_packs.id = pc_style_layouts.pack_id), updated)
            WHERE owner = '' AND pack_id != ''
        ''')

    @contextmanager
    def db(self):
        from data_control_context import TRANSACTION, PC_CONNECTION
        from review_schema import LOCK as BUSINESS_LOCK
        active = TRANSACTION.get()
        if active is not None and active[0] == self.data_dir:
            yield active[1]
            return
        native = PC_CONNECTION.get()
        if native is not None and native[0] == self.db_path:
            yield native[1]
            return
        with BUSINESS_LOCK, LOCK:
            conn = sqlite3.connect(self.db_path, timeout=10)
            conn.row_factory = sqlite3.Row
            try:
                research_path = self.data_dir / 'research.sqlite3'
                if research_path.is_file():
                    conn.execute('ATTACH DATABASE ? AS workflow', (str(research_path),))
                conn.execute('BEGIN IMMEDIATE')
                native_token = PC_CONNECTION.set((self.db_path,conn))
                yield conn
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            finally:
                if 'native_token' in locals(): PC_CONNECTION.reset(native_token)
                conn.close()

    def _seed_builtin_packs(self, db):
        now = stamp()
        for pack in BUILTIN_COLOR_PACKS:
            exists = db.execute('SELECT 1 FROM pc_style_packs WHERE id=?', (pack['id'],)).fetchone()
            if not exists:
                db.execute(
                    '''INSERT INTO pc_style_packs(id,owner,scope,status,name,source_filename,theme_json,layout_count,created,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?)''',
                    (pack['id'], 'system', 'shared', 'active', pack['name'], pack['source_filename'], encode_json(pack['theme']), 0, now, now),
                )

    def _seed_builtin_chrome(self, db):
        now = stamp()
        for item in BUILTIN_CHROME_ASSETS:
            exists = db.execute('SELECT 1 FROM pc_chrome_assets WHERE id=?', (item['id'],)).fetchone()
            if not exists:
                db.execute(
                    '''INSERT INTO pc_chrome_assets(id,owner,scope,status,kind,name,builtin,preset_key,config_json,created,updated)
                       VALUES(?,?,?,?,?,?,1,?,?,?,?)''',
                    (item['id'], 'system', 'shared', 'active', item['kind'], item['name'], item['preset_key'], encode_json(item['config']), now, now),
                )

    def _seed_builtin_smart_layouts(self, db):
        now = stamp()
        for item in BUILTIN_SMART_LAYOUTS:
            exists = db.execute('SELECT revision FROM pc_style_layouts WHERE id=?', (item['id'],)).fetchone()
            zone = str(item.get('zone') or 'body')
            if not exists:
                db.execute(
                    '''INSERT INTO pc_style_layouts(
                       id,pack_id,slide_no,name,layout_type,recommended_sections_json,
                       slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
                       owner,scope,status,pptx_relpath,preview_relpath,color_map_json,source_filename,
                       washed_nodes,size_bytes,revision,created,updated,
                       images_json,structure_kind,item_capacity,has_images,fingerprint,zone,smart_spec_json)
                       VALUES(?,'',1,?,?,?,'[]','[]','[]',0,?,1,?,'system','shared','active','','','{}','内置智能自适应版式',
                       0,0,0,?,?,'[]',?,?,?,?,?,?)''',
                    (
                        item['id'], item['name'], item['layout_type'],
                        encode_json(item['recommended_sections']),
                        item['has_images'], item['position'], now, now,
                        item['structure_kind'], item['item_capacity'], item['has_images'],
                        f"smart:{item['smart_spec']['preset']}", zone,
                        encode_json(item['smart_spec']),
                    ),
                )
            elif int(exists['revision'] or 0) == 0:
                db.execute(
                    'UPDATE pc_style_layouts SET recommended_sections_json=?, zone=?, smart_spec_json=? WHERE id=?',
                    (encode_json(item['recommended_sections']), zone, encode_json(item['smart_spec']), item['id']),
                )

    # -------------------- Style Packs --------------------

    def _pack_dict(self, db, row, include_layouts=False):
        item = dict(row)
        item['theme'] = json.loads(item.pop('theme_json'))
        item['builtin'] = item['owner'] == 'system'
        item.pop('pptx_relpath', None)
        item.pop('theme_xml_relpath', None)
        if include_layouts:
            rows = db.execute('SELECT * FROM pc_style_layouts WHERE pack_id=? ORDER BY position ASC, slide_no ASC', (item['id'],)).fetchall()
            item['layouts'] = [self._layout_dict(r) for r in rows]
        return item

    def _layout_dict(self, row, pack_name=''):
        d = dict(row)
        d['recommendedSections'] = json.loads(d.pop('recommended_sections_json') or '[]')
        d['slots'] = normalize_layout_slots(json.loads(d.pop('slot_schema_json') or '[]'))
        d['tables'] = json.loads(d.pop('tables_json') or '[]')
        d['images'] = normalize_layout_images(json.loads(d.pop('images_json', '[]') or '[]'))
        d['skeleton'] = json.loads(d.pop('skeleton_json') or '[]')
        d['colorMap'] = normalize_color_map(json.loads(d.pop('color_map_json', '{}') or '{}'))
        d['structureKind'] = d.pop('structure_kind', 'bullets') or 'bullets'
        d['itemCapacity'] = int(d.pop('item_capacity', 3) or 3)
        d['hasImages'] = bool(d.pop('has_images', 0))
        d['fingerprint'] = d.get('fingerprint') or ''
        d['zone'] = d.get('zone') or 'full'
        raw_smart = d.pop('smart_spec_json', '') or ''
        smart_spec = None
        if raw_smart:
            try:
                parsed_smart = json.loads(raw_smart)
                if isinstance(parsed_smart, dict) and parsed_smart.get('preset'):
                    smart_spec = parsed_smart
            except Exception:
                smart_spec = None
        d['smartSpec'] = smart_spec
        d['isSmart'] = bool(smart_spec)
        d['isElastic'] = bool(smart_spec and (smart_spec.get('engine') in ('smart-elastic-v3', 'smart-box-v4') or smart_spec.get('hasGraphic') or smart_spec.get('root')))
        elastic_dir = self.assets_dir / 'layouts' / d['id'] / 'elastic-assets'
        d['elasticAssets'] = sorted(
            p.name for p in elastic_dir.iterdir() if p.is_file() and p.name.lower().endswith(ELASTIC_ASSET_EXTS)
        ) if elastic_dir.is_dir() else []
        d['builtin'] = d.get('owner') == 'system'
        d['enabled'] = bool(d['enabled'])
        d['standalone'] = bool(d.get('pptx_relpath')) or bool(smart_spec)
        d['hasOriginalBackup'] = bool((self.assets_dir / 'layouts' / d['id'] / 'original.pptx').is_file())
        preview_rel = d.pop('preview_relpath', '')
        d.pop('pptx_relpath', None)
        d['hasPreview'] = bool(preview_rel and (self.assets_dir / preview_rel).is_file())
        d['previewUrl'] = f"{PREFIX}/layouts/{d['id']}/preview?v={d.get('revision', 0)}" if d['hasPreview'] else ''
        if pack_name:
            d['packName'] = pack_name
        elif d['isSmart']:
            d['packName'] = '智能自适应版式库'
        elif not d.get('pack_id'):
            d['packName'] = '内容版式库'
        return d

    def _can_read_layout(self, row, account):
        if row['scope'] == 'shared':
            return row['status'] == 'active' or account['role'] == 'admin'
        return row['owner'] == account['id'] or self._project_asset_grant(account,'layout',row['id'])

    def _project_asset_grant(self, account, kind, asset):
        with self.db() as db:
            aliases={r[1] for r in db.execute('PRAGMA database_list')}
            asset_schema='pc' if 'pc' in aliases else 'main'
            if not db.execute(f"SELECT 1 FROM {asset_schema}.sqlite_master WHERE name='dc_project_assets'").fetchone():
                return False
            row=db.execute('SELECT p.id FROM dc_project_assets g JOIN pc_projects p ON p.id=g.project WHERE g.kind=? AND g.asset=? AND p.owner=? AND p.deleted=0',(kind,asset,account['id'])).fetchone()
            if not row:return False
            from data_control_context import available, TRANSACTION
            active=TRANSACTION.get();alias='main' if active is not None and active[1] is db else 'workflow'
            if alias=='main' or any(r[1]=='workflow' for r in db.execute('PRAGMA database_list')):
                available(db,row[0],PlanningCenterError,alias)
            return True

    def _can_edit_layout(self, row, account):
        """Admins can edit built-in & shared layouts directly; personal layouts are editable by owner."""
        if row['owner'] == 'system':
            return account['role'] == 'admin'
        if row['scope'] == 'shared':
            return account['role'] == 'admin'
        return row['owner'] == account['id']

    def _can_manage_layout(self, row, account):
        if row['owner'] == 'system':
            return False
        if row['scope'] == 'shared':
            return account['role'] == 'admin'
        return row['owner'] == account['id']

    def _can_read_pack(self, row, account):
        if row['scope'] == 'shared':
            return row['status'] == 'active' or account['role'] == 'admin'
        return row['owner'] == account['id']

    def _can_manage_pack(self, row, account):
        if row['owner'] == 'system':
            return False
        if row['scope'] == 'shared':
            return account['role'] == 'admin'
        return row['owner'] == account['id']

    def list_packs(self, account, include_layouts=False):
        with self.db() as db:
            rows = db.execute('SELECT * FROM pc_style_packs ORDER BY CASE WHEN owner="system" THEN 0 ELSE 1 END, updated DESC').fetchall()
            items = [self._pack_dict(db, r, include_layouts=include_layouts) for r in rows if self._can_read_pack(r, account)]
            return items

    def get_pack(self, account, pack_id):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            if not row or not self._can_read_pack(row, account):
                raise PlanningCenterError('素材包不存在或无权访问。', 404)
            return self._pack_dict(db, row, include_layouts=True)

    def unpack_pptx(self, account, filename, pptx_bytes, scope='personal', strip_fonts=True, section_code='', layout_type=''):
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('素材包范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可导入团队公共素材包；您可导入为个人素材包自用。', 403)
        fname = safe_filename(filename, 'uploaded.pptx')
        if not fname.lower().endswith('.pptx'):
            raise PlanningCenterError('请上传标准 .pptx 文件。', 422)

        try:
            unpacked = inspect_and_unpack(pptx_bytes, strip_embedded_fonts=strip_fonts, wash_colors=True)
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None

        pack_id = new_id()
        now = stamp()
        pack_dir = self.assets_dir / 'packs' / pack_id
        pack_dir.mkdir(parents=True, exist_ok=True)
        pptx_rel = f'packs/{pack_id}/slides.pptx'
        theme_rel = f'packs/{pack_id}/theme1.xml'
        (self.assets_dir / pptx_rel).write_bytes(unpacked['cleanedPptx'])
        (self.assets_dir / theme_rel).write_bytes(unpacked['themeXml'])

        clean_title = re.sub(r'\.pptx$', '', fname, flags=re.I)
        clean_title = re.sub(r'^【[^】]+】', '', clean_title).strip() or fname
        sec_code = str(section_code or '').strip()[:40]
        lay_type = str(layout_type or '').strip()[:40]

        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_style_packs(id,owner,scope,status,name,source_filename,theme_json,pptx_relpath,theme_xml_relpath,
                   layout_count,washed_nodes,size_bytes,revision,created,updated)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)''',
                (
                    pack_id, account['id'], scope, 'draft', clean_title[:60], fname,
                    encode_json(unpacked['theme']), pptx_rel, theme_rel,
                    len(unpacked['layouts']), unpacked['washedColorNodes'], unpacked['cleanedBytes'],
                    now, now,
                ),
            )
            for idx, lay in enumerate(unpacked['layouts']):
                lid = new_id()
                default_on = 1 if (sec_code or lay['charCount'] >= 15 or lay['tables'] or lay['layoutType'] == 'cover') else 0
                recs = list(lay['recommendedSections'])
                if sec_code and sec_code not in recs:
                    recs.insert(0, sec_code)
                db.execute(
                    '''INSERT INTO pc_style_layouts(id,pack_id,slide_no,name,layout_type,recommended_sections_json,
                       slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
                       owner,scope,status,color_map_json,source_filename,washed_nodes,size_bytes,revision,created,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)''',
                    (
                        lid, pack_id, lay['slideNo'], lay['name'][:60], lay_type or lay['layoutType'],
                        encode_json(recs[:12]), encode_json(lay['slots']),
                        encode_json(lay['tables']), encode_json(lay['skeleton']),
                        lay['charCount'], lay['picCount'], default_on, idx,
                        account['id'], scope, 'draft', encode_json(unpacked.get('washMap') or {}),
                        fname, unpacked['washedColorNodes'], unpacked['cleanedBytes'], now, now,
                    ),
                )
            row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            result = self._pack_dict(db, row, include_layouts=True)
            result['originalBytes'] = unpacked['originalBytes']
            result['cleanedBytes'] = unpacked['cleanedBytes']
            return result

    def configure_pack(self, account, pack_id, body):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            if not row or not self._can_read_pack(row, account):
                raise PlanningCenterError('素材包不存在或无权访问。', 404)
            if not self._can_manage_pack(row, account):
                raise PlanningCenterError('无权修改该素材包。', 403)
            if 'revision' in body and body['revision'] != row['revision']:
                raise PlanningCenterError('素材包已被更新，请刷新后重试。', 409)

            name = str(body.get('name', row['name'])).strip()
            if not 1 <= len(name) <= 60:
                raise PlanningCenterError('素材包名称须为 1~60 字。', 422)

            theme = json.loads(row['theme_json'])
            if isinstance(body.get('theme'), dict):
                t_in = body['theme']
                p = clean_hex(t_in.get('accentPrimary', theme['accentPrimary']), theme['accentPrimary'])
                s = clean_hex(t_in.get('accentSecondary', theme['accentSecondary']), theme['accentSecondary'])
                h = clean_hex(t_in.get('tableHeaderBg', theme['tableHeaderBg']), theme['tableHeaderBg'])
                is_dark = bool(t_in.get('isDark', theme.get('isDark', False)))
                theme['isDark'] = is_dark
                theme['accentPrimary'] = p
                theme['accentSecondary'] = s
                theme['tableHeaderBg'] = h
                theme['tableHeaderText'] = 'FFFFFF' if luminance(h) < 0.45 else '1A1A1A'
                theme['canvasBg'] = '0B1120' if is_dark else 'FFFFFF'
                theme['cardBg'] = '151F32' if is_dark else 'FAFAFA'
                theme['titleText'] = 'F8FAFC' if is_dark else '1A1A1A'
                theme['bodyText'] = 'CBD5E1' if is_dark else '374151'
                theme['mutedText'] = '94A3B8' if is_dark else '6B7280'
                theme['accentSoft'] = '1E293B' if is_dark else mix_hex(p, 'FFFFFF', 0.08)
                theme['ooxmlColors'] = {
                    **theme.get('ooxmlColors', DEFAULT_THEME_COLORS),
                    'dk1': theme['titleText'],
                    'lt1': theme['canvasBg'],
                    'dk2': h,
                    'lt2': theme['accentSoft'],
                    'accent1': p,
                    'accent2': s,
                    'accent3': mix_hex(p, '0F172A', 0.72),
                }

            if isinstance(body.get('layouts'), list):
                for item in body['layouts']:
                    if not isinstance(item, dict) or not item.get('id'):
                        continue
                    lid = str(item['id'])
                    lrow = db.execute('SELECT * FROM pc_style_layouts WHERE id=? AND pack_id=?', (lid, pack_id)).fetchone()
                    if not lrow:
                        continue
                    lname = str(item.get('name', lrow['name'])).strip()[:60] or lrow['name']
                    ltype = str(item.get('layout_type', item.get('layoutType', lrow['layout_type']))).strip()[:40] or lrow['layout_type']
                    enabled = 1 if item.get('enabled', bool(lrow['enabled'])) else 0
                    recs = item.get('recommendedSections')
                    recs_json = encode_json([str(x) for x in recs[:12]]) if isinstance(recs, list) else lrow['recommended_sections_json']
                    db.execute(
                        'UPDATE pc_style_layouts SET name=?,layout_type=?,recommended_sections_json=?,enabled=? WHERE id=?',
                        (lname, ltype, recs_json, enabled, lid),
                    )

            enabled_cnt = db.execute('SELECT count(*) FROM pc_style_layouts WHERE pack_id=? AND enabled=1', (pack_id,)).fetchone()[0]
            now = stamp()
            db.execute(
                'UPDATE pc_style_packs SET name=?,theme_json=?,layout_count=?,revision=revision+1,updated=? WHERE id=?',
                (name, encode_json(theme), enabled_cnt, now, pack_id),
            )
            updated = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            return self._pack_dict(db, updated, include_layouts=True)

    def manage_pack(self, account, pack_id, action, revision=None):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            if not row or not self._can_read_pack(row, account):
                raise PlanningCenterError('素材包不存在或无权访问。', 404)
            if not self._can_manage_pack(row, account):
                raise PlanningCenterError('无权执行该素材包操作。', 403)
            if revision is not None and revision != row['revision']:
                raise PlanningCenterError('素材包状态已改变，请刷新核对。', 409)
            now = stamp()
            if action == 'activate':
                db.execute('UPDATE pc_style_packs SET status="active",revision=revision+1,updated=? WHERE id=?', (now, pack_id))
                db.execute('UPDATE pc_style_layouts SET status="active",updated=? WHERE pack_id=? AND pptx_relpath=""', (now, pack_id))
            elif action == 'draft':
                db.execute('UPDATE pc_style_packs SET status="draft",revision=revision+1,updated=? WHERE id=?', (now, pack_id))
                db.execute('UPDATE pc_style_layouts SET status="draft",updated=? WHERE pack_id=? AND pptx_relpath=""', (now, pack_id))
            elif action == 'archive':
                db.execute('UPDATE pc_style_packs SET status="archived",revision=revision+1,updated=? WHERE id=?', (now, pack_id))
                db.execute('UPDATE pc_style_layouts SET status="archived",updated=? WHERE pack_id=? AND pptx_relpath=""', (now, pack_id))
            elif action == 'delete':
                db.execute('DELETE FROM pc_style_layouts WHERE pack_id=?', (pack_id,))
                db.execute('DELETE FROM pc_style_packs WHERE id=?', (pack_id,))
                shutil.rmtree(self.assets_dir / 'packs' / pack_id, ignore_errors=True)
                return {'deleted': True}
            else:
                raise PlanningCenterError('不支持的素材包操作。', 422)
            updated = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            return self._pack_dict(db, updated, include_layouts=True)

    def create_color_pack(self, account, body):
        """Create a standalone pure Color Theme Pack manually (starts as draft)."""
        scope = str(body.get('scope') or 'personal')
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('色彩主题范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可创建团队共享色彩主题。', 403)
        name = str(body.get('name') or '').strip()
        if not 1 <= len(name) <= 60:
            raise PlanningCenterError('色彩主题名称须为 1~60 字。', 422)

        p = clean_hex(body.get('accentPrimary'), '2B60FF')
        s = clean_hex(body.get('accentSecondary'), '6096E6')
        h = clean_hex(body.get('tableHeaderBg'), mix_hex(p, '0F172A', 0.45))
        is_dark = bool(body.get('isDark', False))
        cover_bg = clean_hex(body.get('coverBg'), mix_hex(p, '0B1120', 0.30))
        theme = {
            'isDark': is_dark,
            'canvasBg': '0B1120' if is_dark else 'FFFFFF',
            'cardBg': '151F32' if is_dark else 'F8FAFC',
            'divider': '334155' if is_dark else 'E2E8F0',
            'titleText': 'F8FAFC' if is_dark else '0F172A',
            'bodyText': 'CBD5E1' if is_dark else '334155',
            'mutedText': '94A3B8' if is_dark else '64748B',
            'accentPrimary': p,
            'accentSecondary': s,
            'accentSoft': '1E293B' if is_dark else mix_hex(p, 'FFFFFF', 0.08),
            'tableHeaderBg': h,
            'tableHeaderText': 'FFFFFF' if luminance(h) < 0.45 else '1A1A1A',
            'surfaceLight': {
                'canvasBg': 'FFFFFF', 'cardBg': 'F8FAFC', 'divider': 'E2E8F0',
                'titleText': '0F172A', 'bodyText': '334155', 'mutedText': '64748B',
                'accentSoft': mix_hex(p, 'FFFFFF', 0.08),
            },
            'surfaceDark': {
                'coverBg': cover_bg, 'cardBg': mix_hex(cover_bg, 'FFFFFF', 0.90),
                'coverText': 'FFFFFF', 'coverMuted': 'CBD5E1',
                'accentOnDark': s if luminance(s) > 0.35 else mix_hex(s, 'FFFFFF', 0.65),
            },
            'tableStyle': 'soft-header',
            'fonts': {'major': 'Microsoft YaHei', 'minor': 'Microsoft YaHei'},
            'ooxmlColors': {
                'dk1': 'F8FAFC' if is_dark else '0F172A',
                'lt1': '0B1120' if is_dark else 'FFFFFF',
                'dk2': h,
                'lt2': '1E293B' if is_dark else mix_hex(p, 'FFFFFF', 0.06),
                'accent1': p,
                'accent2': s,
                'accent3': mix_hex(p, '0F172A', 0.72),
                'accent4': '64748B',
                'accent5': '0EA5E9',
                'accent6': '059669',
            },
            'rawSwatches': [p, s, h],
            'ratioRule': '80%纯净留白 / 15%中性文字层级 / 5%主辅强调色克制点缀',
        }
        pack_id = new_id()
        now = stamp()
        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_style_packs(id,owner,scope,status,name,source_filename,theme_json,layout_count,washed_nodes,size_bytes,revision,created,updated)
                   VALUES(?,?,?,?,?,?,?,0,0,0,0,?,?)''',
                (pack_id, account['id'], scope, 'draft', name, '手动创建配色主题', encode_json(theme), now, now),
            )
            row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            return self._pack_dict(db, row, include_layouts=False)

    # -------------------- Independent Single-Page Layout Library --------------------

    def list_layouts(self, account, section_code='', status='', scope=''):
        with self.db() as db:
            rows = db.execute('''
                SELECT l.*, COALESCE(pk.name, '') AS _pack_name
                FROM pc_style_layouts l
                LEFT JOIN pc_style_packs pk ON pk.id = l.pack_id
                ORDER BY CASE WHEN l.owner='system' THEN 1 ELSE 0 END, l.updated DESC, l.position ASC
            ''').fetchall()
            out = []
            for r in rows:
                if not self._can_read_layout(r, account):
                    continue
                if status and r['status'] != status:
                    continue
                if scope and r['scope'] != scope:
                    continue
                # For legacy pack-linked layouts, skip disabled placeholders unless admin/owner inspecting
                if r['pack_id'] and not r['pptx_relpath'] and not r['enabled']:
                    continue
                item = self._layout_dict(r, pack_name=r['_pack_name'])
                item.pop('_pack_name', None)
                if section_code and section_code not in item['recommendedSections']:
                    continue
                out.append(item)
            return out

    def _fetch_layout(self, db, account, layout_id):
        row = db.execute('''
            SELECT l.*, COALESCE(pk.name, '') AS _pack_name
            FROM pc_style_layouts l LEFT JOIN pc_style_packs pk ON pk.id = l.pack_id
            WHERE l.id=?
        ''', (layout_id,)).fetchone()
        if not row or not self._can_read_layout(row, account):
            raise PlanningCenterError('单页版式不存在或无权访问。', 404)
        item = self._layout_dict(row, pack_name=row['_pack_name'])
        item.pop('_pack_name', None)
        return item

    def get_layout(self, account, layout_id):
        with self.db() as db:
            return self._fetch_layout(db, account, layout_id)

    def get_layout_preview(self, account, layout_id):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('单页版式不存在或无权访问。', 404)
            rel = row['preview_relpath'] or ''
            fp = self.assets_dir / rel if rel else None
            if not fp or not fp.is_file():
                raise PlanningCenterError('该单页版式暂无视觉预览图。', 404)
            mime = 'image/jpeg' if fp.suffix.lower() in ('.jpg', '.jpeg') else 'image/png'
            return {'payload': fp.read_bytes(), 'mime': mime}

    def _resolve_layout_pptx(self, db, row):
        slide_rel = row['pptx_relpath'] or ''
        if slide_rel:
            fp = self.assets_dir / slide_rel
            if fp.is_file():
                return fp, 1
        pack_id = row['pack_id'] or ''
        if pack_id:
            pk = db.execute('SELECT pptx_relpath FROM pc_style_packs WHERE id=?', (pack_id,)).fetchone()
            if pk and pk['pptx_relpath']:
                fp = self.assets_dir / pk['pptx_relpath']
                if fp.is_file():
                    return fp, int(row['slide_no'] or 1)
        return None, 1

    def get_layout_scene(self, account, layout_id):
        """Return Retina OOXML vector scene graph (cached on disk next to slide.pptx for instant load)."""
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('内容版式不存在或无权访问。', 404)
            fp, slide_no = self._resolve_layout_pptx(db, row)
            color_map = normalize_color_map(json.loads(row['color_map_json'] or '{}')) if 'color_map_json' in row.keys() else {}
            imgs_meta = normalize_layout_images(json.loads(row['images_json'] or '[]')) if 'images_json' in row.keys() else []
            rev = int(row['revision'] or 0)
        if not fp:
            raise PlanningCenterError('该版式缺少底层 .pptx 源文件，无法构建矢量场景。', 404)
        cache_dir = self.assets_dir / 'layouts' / layout_id
        cache_dir.mkdir(parents=True, exist_ok=True)
        cache_file = cache_dir / f'scene-v3-r{rev}.json'
        if cache_file.is_file():
            try:
                return json.loads(cache_file.read_text(encoding='utf-8'))
            except Exception:
                pass
        try:
            scene = extract_slide_vector_scene(fp.read_bytes(), slide_no=slide_no, color_map=color_map)
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None
        img_meta_map = {im['id']: im for im in imgs_meta}
        for n in scene.get('nodes', []):
            if n.get('kind') == 'image' and n['id'] in img_meta_map:
                im = img_meta_map[n['id']]
                if im.get('tintRole') and im['tintRole'] != 'none':
                    n['tintRole'] = im['tintRole']
                if im.get('iconId'):
                    n['iconId'] = im['iconId']
                if im.get('badgeStyle'):
                    n['badgeStyle'] = im['badgeStyle']
        scene['mediaBaseUrl'] = f"{PREFIX}/layouts/{layout_id}/media"
        try:
            cache_file.write_text(encode_json(scene), encoding='utf-8')
        except OSError:
            pass
        return scene

    def get_layout_media(self, account, layout_id, rid):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('内容版式不存在或无权访问。', 404)
            fp, slide_no = self._resolve_layout_pptx(db, row)
        if not fp:
            raise PlanningCenterError('版式源文件不存在。', 404)
        try:
            return get_slide_media_asset(fp.read_bytes(), rid, slide_no=slide_no)
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None

    def get_layout_elastic_asset(self, account, layout_id, asset_name, tint='', accent2='', dark=''):
        """Serve an original icon/SVG/graphic asset belonging to a 1:1 Elastic Layout, with optional live theme tinting."""
        clean_name = Path(str(asset_name or '')).name
        if not re.fullmatch(r'[A-Za-z0-9._-]{1,80}', clean_name) or not clean_name.lower().endswith(ELASTIC_ASSET_EXTS):
            raise PlanningCenterError('资产文件名无效。', 422)
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('内容版式不存在或无权访问。', 404)
        fp = self.assets_dir / 'layouts' / layout_id / 'elastic-assets' / clean_name
        if not fp.is_file():
            raise PlanningCenterError('弹性版式资产不存在。', 404)
        raw = fp.read_bytes()
        lower = clean_name.lower()
        if lower.endswith('.svg'):
            if tint:
                raw = tint_svg_bytes(raw, tint, accent2_hex=accent2 or tint, dark_hex=dark or '0F172A')
            return {'mime': 'image/svg+xml; charset=utf-8', 'payload': raw}
        if lower.endswith('.png') and tint and re.fullmatch(r'[0-9A-Fa-f]{6}', tint.lstrip('#')):
            try:
                raw = recolor_icon_png_bytes(raw, tint.lstrip('#'))
            except Exception:
                pass
        mime = 'image/jpeg' if lower.endswith(('.jpg', '.jpeg')) else 'image/png'
        return {'mime': mime, 'payload': raw}

    def upload_layout_elastic_asset(self, account, layout_id, filename, payload):
        """Upload or replace an original SVG/PNG/JPG graphic or icon asset for a 1:1 Elastic Layout."""
        if not payload or len(payload) < 24 or len(payload) > 8 * 1024 * 1024:
            raise PlanningCenterError('资产文件为空或超过 8MB 上限。', 422)
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('内容版式不存在或无权访问。', 404)
            if not self._can_edit_layout(row, account):
                raise PlanningCenterError('无权修改该版式的资产。', 403)
        ext = Path(str(filename or 'asset.png')).suffix.lower()
        if ext not in ELASTIC_ASSET_EXTS:
            if payload[:8] == b'\x89PNG\r\n\x1a\n':
                ext = '.png'
            elif payload[:3] == b'\xff\xd8\xff':
                ext = '.jpg'
            elif b'<svg' in payload[:512].lower():
                ext = '.svg'
            else:
                raise PlanningCenterError('仅支持上传 PNG / JPG / SVG 矢量或图标文件。', 422)
        if ext == '.svg':
            clean_svg = sanitize_svg_markup(payload.decode('utf-8', errors='ignore'))
            if not clean_svg:
                raise PlanningCenterError('SVG 内容无效。', 422)
            payload = clean_svg.encode('utf-8')
        stem = re.sub(r'[^A-Za-z0-9_-]+', '_', Path(str(filename or 'asset')).stem).strip('_')[:36] or 'asset'
        out_name = f'{stem}_{secrets.token_hex(3)}{ext}'
        adir = self.assets_dir / 'layouts' / layout_id / 'elastic-assets'
        adir.mkdir(parents=True, exist_ok=True)
        (adir / out_name).write_bytes(payload)
        return {
            'assetPath': out_name,
            'url': f'{PREFIX}/layouts/{layout_id}/elastic-asset/{out_name}',
            'sizeBytes': len(payload),
        }

    def _decode_data_url_image(self, data_url):
        m = re.match(r'^data:image/(png|jpeg|jpg|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$', str(data_url or '').strip())
        if not m:
            raise PlanningCenterError('替换图片/图标格式无效（仅支持 PNG/JPG/SVG）。', 422)
        raw = base64.b64decode(m.group(2))
        if not raw or len(raw) > 8 * 1024 * 1024:
            raise PlanningCenterError('替换图片为空或超过 8MB 上限。', 422)
        fmt = m.group(1)
        if fmt == 'png':
            if not raw.startswith(b'\x89PNG\r\n\x1a\n'):
                raise PlanningCenterError('PNG 文件头校验失败。', 422)
            return {'bytes': raw, 'ext': 'png'}
        if fmt in ('jpeg', 'jpg'):
            if not raw.startswith(b'\xff\xd8\xff'):
                raise PlanningCenterError('JPG 文件头校验失败。', 422)
            return {'bytes': raw, 'ext': 'jpg'}
        if b'<svg' not in raw[:512].lower():
            raise PlanningCenterError('SVG 内容校验失败。', 422)
        return {'bytes': raw, 'ext': 'svg'}

    def calibrate_layout_apply(self, account, layout_id, body):
        """Apply visual calibration ops losslessly back into slide.pptx (auto-backing up original.pptx once) and update layout metadata."""
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('内容版式不存在或无权访问。', 404)
            if not self._can_manage_layout(row, account):
                raise PlanningCenterError('无权修改该内容版式。', 403)
            if 'revision' in body and body['revision'] != row['revision']:
                raise PlanningCenterError('该版式已被更新，请刷新后重试。', 409)
            fp, slide_no = self._resolve_layout_pptx(db, row)
            if not fp:
                raise PlanningCenterError('该版式缺少底层 .pptx 源文件，无法回写校准。', 422)

            src_bytes = fp.read_bytes()
            # Ensure standalone layout copy + permanent immutable original.pptx backup before first edit
            lay_dir = self.assets_dir / 'layouts' / layout_id
            lay_dir.mkdir(parents=True, exist_ok=True)
            slide_rel = row['pptx_relpath'] or f'layouts/{layout_id}/slide.pptx'
            slide_fp = self.assets_dir / slide_rel
            orig_fp = lay_dir / 'original.pptx'
            if not row['pptx_relpath']:
                # Promote pack-linked slide into standalone 1-slide pptx before editing
                src_bytes, _ = extract_single_slide_pptx(src_bytes, slide_no, title=row['name'])
                slide_fp.write_bytes(src_bytes)
            if not orig_fp.is_file():
                orig_fp.write_bytes(src_bytes)

            ops = body.get('ops') if isinstance(body.get('ops'), list) else []
            media_map = {}
            clean_ops = []
            deleted_ids = set()
            for idx_op, op in enumerate(ops):
                if not isinstance(op, dict):
                    continue
                op_copy = dict(op)
                if op_copy.get('type') == 'delete' and op_copy.get('nodeId'):
                    deleted_ids.add(str(op_copy['nodeId']))
                if op_copy.get('type') in ('replaceImage', 'addNode') and op_copy.get('dataUrl'):
                    mkey = f'm_{idx_op}'
                    media_map[mkey] = self._decode_data_url_image(op_copy.pop('dataUrl'))
                    op_copy['mediaKey'] = mkey
                clean_ops.append(op_copy)

            new_rids = {}
            updated_bytes = src_bytes
            if clean_ops:
                try:
                    updated_bytes, new_rids, _ = apply_calibration_ops_to_slide(src_bytes, clean_ops, media_map=media_map)
                except PptxError as err:
                    raise PlanningCenterError(str(err), err.status) from None
                slide_fp.write_bytes(updated_bytes)

            # Re-extract vector scene so slot & image boxes stay 100% synced with written slide.pptx
            cmap = normalize_color_map(json.loads(row['color_map_json'] or '{}'))
            scene = extract_slide_vector_scene(updated_bytes, slide_no=1, color_map=cmap)
            scene['mediaBaseUrl'] = f"{PREFIX}/layouts/{layout_id}/media"
            node_by_id = {n['id']: n for n in scene.get('nodes', [])}
            node_box_by_id = {nid: n['box'] for nid, n in node_by_id.items()}

            # Merge slot metadata updates (including newly added/duplicated shapes!)
            existing_slots = normalize_layout_slots(json.loads(row['slot_schema_json'] or '[]'))
            in_slots = {str(s.get('id') or ''): s for s in (body.get('slots') or []) if isinstance(s, dict)}
            merged_slots = []
            seen_slot_ids = set()
            for s in existing_slots:
                if s['id'] in deleted_ids or s['id'] not in node_box_by_id:
                    continue
                upd = in_slots.get(s['id']) or {}
                s['box'] = node_box_by_id[s['id']]
                if 'label' in upd:
                    s['label'] = str(upd['label'] or s['label']).strip()[:40] or s['label']
                if 'locked' in upd:
                    s['locked'] = bool(upd['locked'])
                if 'semanticKey' in upd:
                    s['semanticKey'] = str(upd['semanticKey'] or '').strip()[:32]
                if 'maxChars' in upd:
                    try:
                        s['maxChars'] = max(4, min(600, int(upd['maxChars'])))
                    except (TypeError, ValueError):
                        pass
                if 'sample' in upd and upd['sample'] is not None:
                    s['sample'] = str(upd['sample'])[:400]
                if 'contentTopic' in upd:
                    s['contentTopic'] = str(upd['contentTopic'] or '').strip()[:60]
                if 'aiHint' in upd:
                    s['aiHint'] = str(upd['aiHint'] or '').strip()[:120]
                merged_slots.append(s)
                seen_slot_ids.add(s['id'])
            # Register any newly added/duplicated shapes that carry text or appear in in_slots
            for sid, upd in in_slots.items():
                if sid in seen_slot_ids or sid in deleted_ids or sid not in node_by_id:
                    continue
                nd = node_by_id[sid]
                if nd.get('kind') != 'shape':
                    continue
                txt = ''
                if nd.get('text') and nd['text'].get('paragraphs'):
                    txt = '\n'.join(''.join(r.get('text', '') for r in p.get('runs', [])) for p in nd['text']['paragraphs'])
                merged_slots.append({
                    'id': sid,
                    'spId': nd.get('spId') or sid.replace('sp:', ''),
                    'name': str(upd.get('label') or nd.get('name') or '新增文本框')[:40],
                    'role': str(upd.get('role') or 'body'),
                    'label': str(upd.get('label') or nd.get('name') or '新增文本框')[:40],
                    'sample': str(upd.get('sample') if upd.get('sample') is not None else txt)[:400],
                    'fontSize': float(upd.get('fontSize') or 14.0),
                    'maxChars': max(4, min(600, int(upd.get('maxChars') or max(20, len(txt) * 2)))),
                    'box': nd['box'],
                    'locked': bool(upd.get('locked', False)),
                    'semanticKey': str(upd.get('semanticKey') or '').strip()[:32],
                    'contentTopic': str(upd.get('contentTopic') or '').strip()[:60],
                    'aiHint': str(upd.get('aiHint') or '').strip()[:120],
                })
                seen_slot_ids.add(sid)

            existing_imgs = normalize_layout_images(json.loads(row['images_json'] or '[]'))
            in_imgs = {str(im.get('id') or ''): im for im in (body.get('images') or []) if isinstance(im, dict)}
            merged_imgs = []
            seen_img_ids = set()

            def apply_img_meta(im_obj, upd_obj, nd_obj):
                im_obj['box'] = nd_obj['box']
                if im_obj['picId'] in new_rids:
                    im_obj['embedRid'] = new_rids[im_obj['picId']]
                elif nd_obj.get('rid'):
                    im_obj['embedRid'] = nd_obj['rid']
                if 'label' in upd_obj:
                    im_obj['label'] = str(upd_obj['label'] or im_obj['label']).strip()[:40] or im_obj['label']
                if 'replaceable' in upd_obj:
                    im_obj['replaceable'] = bool(upd_obj['replaceable'])
                    im_obj['role'] = 'replaceable' if im_obj['replaceable'] else 'decorative'
                if 'semanticKey' in upd_obj:
                    im_obj['semanticKey'] = str(upd_obj['semanticKey'] or '').strip()[:32]
                if 'contentTopic' in upd_obj:
                    im_obj['contentTopic'] = str(upd_obj['contentTopic'] or '').strip()[:60]
                if 'tintRole' in upd_obj:
                    tr = str(upd_obj['tintRole'] or 'none')
                    im_obj['tintRole'] = tr if tr in ('none', 'accent1', 'accent2', 'dk1', 'lt1') else 'none'
                if 'iconId' in upd_obj:
                    if upd_obj['iconId']:
                        im_obj['iconId'] = str(upd_obj['iconId'])[:48]
                    else:
                        im_obj.pop('iconId', None)
                if 'badgeStyle' in upd_obj:
                    if upd_obj['badgeStyle'] in ('plain', 'soft-circle', 'solid-circle'):
                        im_obj['badgeStyle'] = str(upd_obj['badgeStyle'])
                    else:
                        im_obj.pop('badgeStyle', None)
                # Mirror tint metadata onto returned scene node!
                if im_obj.get('tintRole') and im_obj['tintRole'] != 'none':
                    nd_obj['tintRole'] = im_obj['tintRole']
                else:
                    nd_obj.pop('tintRole', None)
                if im_obj.get('iconId'):
                    nd_obj['iconId'] = im_obj['iconId']
                else:
                    nd_obj.pop('iconId', None)
                if im_obj.get('badgeStyle'):
                    nd_obj['badgeStyle'] = im_obj['badgeStyle']
                else:
                    nd_obj.pop('badgeStyle', None)

            for im in existing_imgs:
                if im['id'] in deleted_ids or im['id'] not in node_by_id:
                    continue
                apply_img_meta(im, in_imgs.get(im['id']) or {}, node_by_id[im['id']])
                merged_imgs.append(im)
                seen_img_ids.add(im['id'])
            # Register any newly added/duplicated/discovered image nodes
            for nid_k, nd in node_by_id.items():
                if nd.get('kind') != 'image' or nid_k in seen_img_ids or nid_k in deleted_ids:
                    continue
                upd = in_imgs.get(nid_k) or {}
                new_im = {
                    'id': nid_k,
                    'picId': nd.get('picId') or nid_k.replace('pic:', ''),
                    'embedRid': nd.get('rid') or '',
                    'name': str(upd.get('label') or nd.get('name') or '图标'),
                    'label': str(upd.get('label') or nd.get('name') or '图标'),
                    'role': 'replaceable' if upd.get('replaceable') else 'decorative',
                    'replaceable': bool(upd.get('replaceable', False)),
                    'semanticKey': str(upd.get('semanticKey') or ''),
                    'tintRole': 'none',
                    'box': nd['box'],
                }
                apply_img_meta(new_im, upd, nd)
                merged_imgs.append(new_im)
                seen_img_ids.add(nid_k)

            name = str(body.get('name', row['name'])).strip()[:60] or row['name']
            recs = [str(x).strip()[:40] for x in body.get('recommendedSections', json.loads(row['recommended_sections_json'] or '[]')) if str(x).strip()][:12]
            zone = 'body' if str(body.get('zone', row['zone'] if 'zone' in row.keys() else 'full')) == 'body' else 'full'
            next_status = 'active' if body.get('alsoActivate') else row['status']
            has_imgs = 1 if any(im.get('replaceable') for im in merged_imgs) else 0
            new_rev = int(row['revision'] or 0) + 1
            now = stamp()

            db.execute(
                '''UPDATE pc_style_layouts
                   SET name=?,recommended_sections_json=?,zone=?,pptx_relpath=?,slot_schema_json=?,
                       images_json=?,has_images=?,size_bytes=?,status=?,revision=?,updated=?
                   WHERE id=?''',
                (name, encode_json(recs), zone, slide_rel, encode_json(merged_slots),
                 encode_json(merged_imgs), has_imgs, len(updated_bytes), next_status, new_rev, now, layout_id),
            )
            try:
                (lay_dir / f'scene-v3-r{new_rev}.json').write_text(encode_json(scene), encoding='utf-8')
            except OSError:
                pass
            lay_dict = self._fetch_layout(db, account, layout_id)
            return {'layout': lay_dict, 'scene': scene}

    def reset_layout_original(self, account, layout_id, revision=None):
        """Restore slide.pptx back to the immutable original.pptx backup captured prior to manual calibration."""
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('内容版式不存在或无权访问。', 404)
            if not self._can_manage_layout(row, account):
                raise PlanningCenterError('无权还原该内容版式。', 403)
            if revision is not None and revision != row['revision']:
                raise PlanningCenterError('该版式已被更新，请刷新后重试。', 409)
            lay_dir = self.assets_dir / 'layouts' / layout_id
            orig_fp = lay_dir / 'original.pptx'
            if not orig_fp.is_file():
                raise PlanningCenterError('当前版式尚未修改过，无需还原。', 404)
            orig_bytes = orig_fp.read_bytes()
            slide_rel = row['pptx_relpath'] or f'layouts/{layout_id}/slide.pptx'
            (self.assets_dir / slide_rel).write_bytes(orig_bytes)

            unpacked = inspect_and_unpack(orig_bytes, strip_embedded_fonts=True, wash_colors=False)
            lay0 = unpacked['layouts'][0]
            cmap = normalize_color_map(json.loads(row['color_map_json'] or '{}'))
            scene = extract_slide_vector_scene(orig_bytes, slide_no=1, color_map=cmap)
            scene['mediaBaseUrl'] = f"{PREFIX}/layouts/{layout_id}/media"
            new_rev = int(row['revision'] or 0) + 1
            now = stamp()
            db.execute(
                '''UPDATE pc_style_layouts
                   SET slot_schema_json=?,images_json=?,skeleton_json=?,size_bytes=?,revision=?,updated=?
                   WHERE id=?''',
                (encode_json(normalize_layout_slots(lay0['slots'])),
                 encode_json(normalize_layout_images(lay0.get('images', []))),
                 encode_json(lay0['skeleton']), len(orig_bytes), new_rev, now, layout_id),
            )
            try:
                (lay_dir / f'scene-v3-r{new_rev}.json').write_text(encode_json(scene), encoding='utf-8')
            except OSError:
                pass
            return {'layout': self._fetch_layout(db, account, layout_id), 'scene': scene}

    def upload_layout_preview(self, account, layout_id, filename, payload):
        if not payload or len(payload) < 64 or len(payload) > 8 * 1024 * 1024:
            raise PlanningCenterError('预览图为空或超过 8MB 上限。', 422)
        if payload.startswith(b'\x89PNG\r\n\x1a\n'):
            ext = 'png'
        elif payload.startswith(b'\xff\xd8\xff'):
            ext = 'jpg'
        else:
            raise PlanningCenterError('预览图仅支持 PNG 或 JPG 格式。', 422)

        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('单页版式不存在或无权访问。', 404)
            if not self._can_manage_layout(row, account):
                raise PlanningCenterError('无权修改该单页版式。', 403)
            lay_dir = self.assets_dir / 'layouts' / layout_id
            lay_dir.mkdir(parents=True, exist_ok=True)
            rel = f'layouts/{layout_id}/preview.{ext}'
            (self.assets_dir / rel).write_bytes(payload)
            now = stamp()
            db.execute(
                'UPDATE pc_style_layouts SET preview_relpath=?,revision=revision+1,updated=? WHERE id=?',
                (rel, now, layout_id),
            )
            return self._fetch_layout(db, account, layout_id)

    def _insert_standalone_layout(self, db, account, scope, name, source_filename, slide_pptx, lay_meta, wash_map,
                                  washed_nodes, target_sections, layout_type='', preview_bytes=None, preview_ext='png'):
        lid = new_id()
        now = stamp()
        lay_dir = self.assets_dir / 'layouts' / lid
        lay_dir.mkdir(parents=True, exist_ok=True)
        pptx_rel = f'layouts/{lid}/slide.pptx'
        (self.assets_dir / pptx_rel).write_bytes(slide_pptx)
        preview_rel = ''
        if preview_bytes:
            ext = 'jpg' if str(preview_ext).lower() in ('jpg', 'jpeg') else 'png'
            preview_rel = f'layouts/{lid}/preview.{ext}'
            (self.assets_dir / preview_rel).write_bytes(preview_bytes)

        recs = [str(x).strip() for x in (target_sections or lay_meta.get('recommendedSections') or []) if str(x).strip()][:12]
        ltype = str(layout_type or lay_meta.get('layoutType') or 'hero-summary')[:40]
        images_meta = lay_meta.get('images') or []
        has_imgs = 1 if (lay_meta.get('hasImages') or any(im.get('replaceable') for im in images_meta)) else 0
        db.execute(
            '''INSERT INTO pc_style_layouts(id,pack_id,slide_no,name,layout_type,recommended_sections_json,
               slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
               owner,scope,status,pptx_relpath,preview_relpath,color_map_json,source_filename,
               washed_nodes,size_bytes,revision,created,updated,
               images_json,structure_kind,item_capacity,has_images,fingerprint,zone)
               VALUES(?, '', 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)''',
            (
                lid, str(name or lay_meta.get('name') or '单页版式')[:60], ltype,
                encode_json(recs), encode_json(lay_meta.get('slots') or []),
                encode_json(lay_meta.get('tables') or []), encode_json(lay_meta.get('skeleton') or []),
                int(lay_meta.get('charCount', 0)), int(lay_meta.get('picCount', 0)),
                account['id'], scope, pptx_rel, preview_rel, encode_json(wash_map or {}),
                source_filename[:120], int(washed_nodes), len(slide_pptx), now, now,
                encode_json(images_meta), str(lay_meta.get('structureKind') or 'bullets')[:40],
                int(lay_meta.get('itemCapacity', 3) or 3), has_imgs, str(lay_meta.get('fingerprint') or '')[:80],
                'body' if str(lay_meta.get('zone') or 'full') == 'body' else 'full',
            ),
        )
        row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
        return self._layout_dict(row)

    def inspect_pptx_for_layouts(self, account, filename, pptx_bytes):
        """Inspect a 1-slide or multi-slide .pptx into temporary user-owned staging for single-page picking."""
        fname = safe_filename(filename, 'uploaded.pptx')
        if not fname.lower().endswith('.pptx'):
            raise PlanningCenterError('请上传标准 .pptx 文件。', 422)
        try:
            unpacked = inspect_and_unpack(pptx_bytes, strip_embedded_fonts=True, wash_colors=True)
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None

        staging_id = new_id()
        st_dir = self.assets_dir / 'staging' / staging_id
        st_dir.mkdir(parents=True, exist_ok=True)
        (st_dir / 'cleaned.pptx').write_bytes(unpacked['cleanedPptx'])
        meta = {
            'owner': account['id'],
            'sourceFilename': fname,
            'theme': unpacked['theme'],
            'washedColorNodes': unpacked['washedColorNodes'],
            'washMap': unpacked.get('washMap') or {},
            'layouts': unpacked['layouts'],
            'thumbnailExt': unpacked.get('thumbnailExt') or '',
            'created': stamp(),
        }
        (st_dir / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False), encoding='utf-8')
        if unpacked.get('thumbnailBytes'):
            (st_dir / f"thumb.{unpacked['thumbnailExt'] or 'jpg'}").write_bytes(unpacked['thumbnailBytes'])

        return {
            'stagingId': staging_id,
            'sourceFilename': fname,
            'slideCount': len(unpacked['layouts']),
            'isSingleSlide': len(unpacked['layouts']) == 1,
            'theme': unpacked['theme'],
            'washedColorNodes': unpacked['washedColorNodes'],
            'originalBytes': unpacked['originalBytes'],
            'cleanedBytes': unpacked['cleanedBytes'],
            'slides': unpacked['layouts'],
        }

    def extract_layouts_from_staging(self, account, body):
        """Prune each selected slide from staging into its own standalone 1-slide draft layout package."""
        staging_id = str(body.get('stagingId') or '').strip()
        if not re.fullmatch(r'[a-f0-9]{32}', staging_id):
            raise PlanningCenterError('暂存会话无效。', 422)
        st_dir = self.assets_dir / 'staging' / staging_id
        meta_file = st_dir / 'meta.json'
        pptx_file = st_dir / 'cleaned.pptx'
        if not meta_file.is_file() or not pptx_file.is_file():
            raise PlanningCenterError('暂存的 PPTX 已过期，请重新拖入上传。', 404)
        meta = json.loads(meta_file.read_text(encoding='utf-8'))
        if meta.get('owner') != account['id']:
            raise PlanningCenterError('无权操作他人的暂存文件。', 403)

        scope = str(body.get('scope') or 'personal')
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('版式范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可创建团队共享单页版式。', 403)

        selections = body.get('selections')
        if not isinstance(selections, list) or not selections:
            raise PlanningCenterError('请至少选择 1 页进行拆解。', 422)
        if len(selections) > 40:
            raise PlanningCenterError('单次最多拆解 40 页单页版式。', 422)

        cleaned_bytes = pptx_file.read_bytes()
        by_no = {int(lay['slideNo']): lay for lay in meta.get('layouts', [])}
        ooxml_colors = (meta.get('theme') or {}).get('ooxmlColors') or DEFAULT_THEME_COLORS
        thumb_ext = meta.get('thumbnailExt') or ''
        thumb_bytes = None
        if thumb_ext and len(by_no) == 1:
            tf = st_dir / f'thumb.{thumb_ext}'
            if tf.is_file():
                thumb_bytes = tf.read_bytes()

        mode = str(body.get('mode') or 'pptx').strip().lower()
        created = []
        with self.db() as db:
            for sel in selections:
                if not isinstance(sel, dict):
                    continue
                s_no = int(sel.get('slideNo', 0))
                lay_meta = by_no.get(s_no)
                if not lay_meta:
                    continue
                title = str(sel.get('name') or lay_meta.get('name') or f'第 {s_no} 页').strip()[:60]
                targets = sel.get('targetSections') or lay_meta.get('recommendedSections') or []
                ltype = str(sel.get('layoutType') or lay_meta.get('layoutType') or 'hero-summary')
                try:
                    single_pptx, _ = extract_single_slide_pptx(cleaned_bytes, s_no, theme_colors=ooxml_colors, title=title)
                except PptxError as err:
                    raise PlanningCenterError(f'第 {s_no} 页单页裁剪失败：{err}', 422) from None
                if mode == 'elastic':
                    compiled = compile_pptx_slide_to_elastic(single_pptx, slide_no=1, color_map=meta.get('washMap') or {})
                    created.append(self._insert_elastic_layout(
                        db, account, scope, title, meta.get('sourceFilename', 'compiled.pptx'),
                        compiled['smartSpec'], targets, layout_type=ltype,
                        structure_kind=compiled['structureKind'],
                        assets=compiled['assets'],
                        preview_bytes=thumb_bytes, preview_ext=thumb_ext,
                    ))
                else:
                    created.append(self._insert_standalone_layout(
                        db, account, scope, title, meta.get('sourceFilename', ''), single_pptx,
                        lay_meta, meta.get('washMap') or {}, meta.get('washedColorNodes', 0),
                        targets, layout_type=ltype, preview_bytes=thumb_bytes, preview_ext=thumb_ext,
                    ))
        shutil.rmtree(st_dir, ignore_errors=True)
        return {'items': created, 'count': len(created)}

    def _insert_elastic_layout(
        self, db, account, scope, name, source_filename, raw_smart_spec, target_sections,
        layout_type='hero-summary', structure_kind='cards', assets=None,
        preview_bytes=None, preview_ext='png', size_bytes=0,
    ):
        smart_spec = self._normalize_smart_spec(raw_smart_spec)
        if smart_spec.get('engine') not in ('smart-elastic-v3', 'smart-box-v4'):
            smart_spec['engine'] = 'smart-elastic-v3'
        recs = [str(x).strip()[:40] for x in (target_sections if isinstance(target_sections, list) else []) if str(x).strip()][:12]
        if not recs:
            recs = ['overview']
        lid = new_id()
        now = stamp()
        ldir = self.assets_dir / 'layouts' / lid
        total_bytes = int(size_bytes or 0)
        if assets:
            adir = ldir / 'elastic-assets'
            adir.mkdir(parents=True, exist_ok=True)
            for fname, raw in assets.items():
                clean_n = Path(str(fname)).name
                if re.fullmatch(r'[A-Za-z0-9._-]{1,80}', clean_n) and clean_n.lower().endswith(ELASTIC_ASSET_EXTS) and raw:
                    (adir / clean_n).write_bytes(raw)
                    total_bytes += len(raw)
        preview_rel = ''
        if preview_bytes:
            ext = 'jpg' if str(preview_ext or 'png').lower() in ('jpg', 'jpeg') else 'png'
            ldir.mkdir(parents=True, exist_ok=True)
            preview_rel = f'layouts/{lid}/preview.{ext}'
            (self.assets_dir / preview_rel).write_bytes(preview_bytes)
            total_bytes += len(preview_bytes)
        has_img = 1 if (smart_spec.get('hasPhoto') or smart_spec.get('hasGraphic')) else 0
        s_kind = str(structure_kind or ('table' if smart_spec.get('hasTable') else ('process' if has_img else 'cards')))[:32]
        item_cap = len((smart_spec.get('defaultContent') or {}).get('items') or []) or 3
        db.execute(
            '''INSERT INTO pc_style_layouts(
               id,pack_id,slide_no,name,layout_type,recommended_sections_json,
               slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
               owner,scope,status,pptx_relpath,preview_relpath,color_map_json,source_filename,
               washed_nodes,size_bytes,revision,created,updated,
               images_json,structure_kind,item_capacity,has_images,fingerprint,zone,smart_spec_json)
               VALUES(?,'',1,?,?,?,'[]','[]','[]',0,?,1,0,?,?,'draft','',?,'{}',?,
               0,?,0,?,?,'[]',?,?,?,?,'body',?)''',
            (
                lid, str(name or '1:1 弹性版式').strip()[:60], str(layout_type or 'hero-summary')[:40],
                encode_json(recs), has_img, account['id'], scope, preview_rel,
                str(source_filename or 'elastic.pc-elastic.zip')[:120], total_bytes, now, now,
                s_kind, item_cap, has_img, f"elastic:{smart_spec.get('preset', 'custom')}",
                encode_json(smart_spec),
            ),
        )
        return self._fetch_layout(db, account, lid)

    def import_single_pptx_layout(self, account, filename, pptx_bytes, scope='personal', section_code='', layout_type=''):
        """One-shot drag-and-drop for a single-slide .pptx directly into a target section bucket (as draft)."""
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('版式范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可导入团队共享单页版式。', 403)
        fname = safe_filename(filename, 'slide.pptx')
        if not fname.lower().endswith('.pptx'):
            raise PlanningCenterError('请上传标准 .pptx 文件。', 422)
        try:
            unpacked = inspect_and_unpack(pptx_bytes, strip_embedded_fonts=True, wash_colors=True)
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None

        lay0 = unpacked['layouts'][0]
        title = lay0.get('name') or re.sub(r'\.pptx$', '', fname, flags=re.I)
        ooxml_colors = (unpacked.get('theme') or {}).get('ooxmlColors') or DEFAULT_THEME_COLORS
        single_pptx, _ = extract_single_slide_pptx(unpacked['cleanedPptx'], lay0['slideNo'], theme_colors=ooxml_colors, title=title)
        targets = list(lay0.get('recommendedSections') or [])
        sec_code = str(section_code or '').strip()[:40]
        if sec_code and sec_code not in targets:
            targets.insert(0, sec_code)
        with self.db() as db:
            return self._insert_standalone_layout(
                db, account, scope, title, fname, single_pptx, lay0,
                unpacked.get('washMap') or {}, unpacked.get('washedColorNodes', 0),
                targets, layout_type=layout_type or lay0.get('layoutType', 'hero-summary'),
                preview_bytes=unpacked.get('thumbnailBytes'), preview_ext=unpacked.get('thumbnailExt') or 'jpg',
            )

    def _normalize_skin_color(self, val):
        s = str(val or '').strip()
        if s in ('auto', 'accent1', 'accent2', 'dk1', 'dk2', 'lt1', 'lt2', 'soft', 'card', 'dark', 'border', 'muted', 'transparent', 'none'):
            return s
        if re.fullmatch(r'#?[0-9A-Fa-f]{6}', s):
            return '#' + s.lstrip('#').upper()
        return ''

    def _normalize_block_skin(self, raw_skin):
        if not isinstance(raw_skin, dict) or not raw_skin:
            return None
        out = {}
        bg = self._normalize_skin_color(raw_skin.get('bg'))
        if bg:
            out['bg'] = bg
        if raw_skin.get('bgAlpha') is not None:
            try:
                out['bgAlpha'] = round(max(0.05, min(1.0, float(raw_skin['bgAlpha']))), 2)
            except (TypeError, ValueError):
                pass
        grad = raw_skin.get('gradient')
        if isinstance(grad, dict):
            g_from = self._normalize_skin_color(grad.get('from'))
            g_to = self._normalize_skin_color(grad.get('to'))
            if g_from and g_to:
                try:
                    ang = int(round(float(grad.get('angle', 135)))) % 360
                except (TypeError, ValueError):
                    ang = 135
                out['gradient'] = {'from': g_from, 'to': g_to, 'angle': ang}
        if raw_skin.get('radiusCqw') is not None:
            try:
                out['radiusCqw'] = round(max(0.0, min(6.0, float(raw_skin['radiusCqw']))), 2)
            except (TypeError, ValueError):
                pass
        bc = self._normalize_skin_color(raw_skin.get('borderColor'))
        if bc:
            out['borderColor'] = bc
        if raw_skin.get('borderWidthPx') is not None:
            try:
                out['borderWidthPx'] = max(0, min(4, int(round(float(raw_skin['borderWidthPx'])))))
            except (TypeError, ValueError):
                pass
        if raw_skin.get('borderStyle') in ('solid', 'dashed'):
            out['borderStyle'] = raw_skin['borderStyle']
        if raw_skin.get('shadow') in ('none', 'sm', 'md', 'lg', 'soft'):
            out['shadow'] = raw_skin['shadow']
        abar = raw_skin.get('accentBar')
        if isinstance(abar, dict) and abar.get('pos') in ('none', 'top', 'left', 'bottom'):
            ab_out = {'pos': abar['pos']}
            ac = self._normalize_skin_color(abar.get('color'))
            if ac:
                ab_out['color'] = ac
            if abar.get('thicknessCqw') is not None:
                try:
                    ab_out['thicknessCqw'] = round(max(0.15, min(1.2, float(abar['thicknessCqw']))), 2)
                except (TypeError, ValueError):
                    pass
            out['accentBar'] = ab_out
        if raw_skin.get('paddingCqw') is not None:
            try:
                out['paddingCqw'] = round(max(0.0, min(6.0, float(raw_skin['paddingCqw']))), 2)
            except (TypeError, ValueError):
                pass
        for pt_k, lo, hi in (('titlePt', 9.0, 180.0), ('bodyPt', 9.0, 180.0), ('metricPt', 9.0, 180.0)):
            if raw_skin.get(pt_k) is not None:
                try:
                    out[pt_k] = round(max(lo, min(hi, float(raw_skin[pt_k]))), 1)
                except (TypeError, ValueError):
                    pass
        tc = self._normalize_skin_color(raw_skin.get('textColor'))
        if tc:
            out['textColor'] = tc
        if 'bold' in raw_skin and raw_skin['bold'] is not None:
            out['bold'] = bool(raw_skin['bold'])
        if raw_skin.get('lineHeight') is not None:
            try:
                out['lineHeight'] = round(max(1.0, min(2.5, float(raw_skin['lineHeight']))), 2)
            except (TypeError, ValueError):
                pass
        if raw_skin.get('align') in ('left', 'center', 'right'):
            out['align'] = raw_skin['align']
        if raw_skin.get('badgeStyle') in ('pill', 'square', 'circle', 'none'):
            out['badgeStyle'] = raw_skin['badgeStyle']
        if raw_skin.get('connector') in ('none', 'arrow', 'chevron', 'line'):
            out['connector'] = raw_skin['connector']
        for off_k in ('offsetXPct', 'offsetYPct'):
            if raw_skin.get(off_k) is not None:
                try:
                    val = round(max(-95.0, min(95.0, float(raw_skin[off_k]))), 2)
                    if abs(val) > 0.001:
                        out[off_k] = val
                except (TypeError, ValueError):
                    pass
        return out or None

    def _normalize_smart_rows(self, raw_rows):
        if not isinstance(raw_rows, list) or not raw_rows:
            return []
        out_rows = []
        for r_idx, rr in enumerate(raw_rows[:8]):
            if not isinstance(rr, dict):
                continue
            cols_in = rr.get('cols')
            if not isinstance(cols_in, list) or not cols_in:
                continue
            clean_cols = []
            for c_idx, cc in enumerate(cols_in[:3]):
                if not isinstance(cc, dict):
                    continue
                blk = cc.get('block')
                if not isinstance(blk, dict):
                    continue
                btype = str(blk.get('type') or 'cards').strip()
                if btype not in SMART_BLOCK_TYPES:
                    btype = 'cards'
                try:
                    weight = max(0.15, min(6.0, float(cc.get('weight') or 1.0)))
                except (TypeError, ValueError):
                    weight = 1.0
                clean_blk = {
                    'id': str(blk.get('id') or f'b_{r_idx}_{c_idx}')[:40],
                    'type': btype,
                    'variant': str(blk.get('variant') or '')[:32],
                }
                norm_skin = self._normalize_block_skin(blk.get('skin'))
                if norm_skin:
                    clean_blk['skin'] = norm_skin
                if blk.get('columns') is not None:
                    try:
                        clean_blk['columns'] = max(1, min(5, int(blk['columns'])))
                    except (TypeError, ValueError):
                        pass
                if 'text' in blk:
                    clean_blk['text'] = str(blk.get('text') or '')[:400]
                if 'heroVal' in blk:
                    clean_blk['heroVal'] = str(blk.get('heroVal') or '')[:40]
                if 'heroSub' in blk:
                    clean_blk['heroSub'] = str(blk.get('heroSub') or '')[:200]
                if 'caption' in blk:
                    clean_blk['caption'] = str(blk.get('caption') or '')[:120]
                if btype == 'graphic':
                    ap = Path(str(blk.get('assetPath') or '')).name
                    if ap and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ap):
                        clean_blk['assetPath'] = ap
                    if blk.get('svgCode'):
                        sc = sanitize_svg_markup(blk.get('svgCode'))
                        if sc:
                            clean_blk['svgCode'] = sc
                    if blk.get('aspectRatio') in ('auto', '1/1', '4/3', '16/9', '3/4'):
                        clean_blk['aspectRatio'] = blk['aspectRatio']
                    clean_blk['tintWithTheme'] = bool(blk.get('tintWithTheme', True))
                if isinstance(blk.get('items'), list):
                    c_items = []
                    for it in blk['items'][:8]:
                        if isinstance(it, dict):
                            item_obj = {
                                'title': str(it.get('title') or '').strip()[:60],
                                'metric': str(it.get('metric') or '').strip()[:40],
                                'desc': str(it.get('desc') or '').strip()[:400],
                                'tone': str(it.get('tone') or 'auto')[:16],
                                'iconId': str(it.get('iconId') or '')[:32],
                            }
                            ia = Path(str(it.get('iconAsset') or '')).name
                            if ia and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ia):
                                item_obj['iconAsset'] = ia
                            itint = str(it.get('iconTint') or '')
                            if itint in ('none', 'accent1', 'accent2', 'dk1', 'lt1'):
                                item_obj['iconTint'] = itint
                            iskin = self._normalize_block_skin(it.get('skin'))
                            if iskin:
                                item_obj['skin'] = iskin
                            c_items.append(item_obj)
                    clean_blk['items'] = c_items
                if isinstance(blk.get('headers'), list):
                    clean_blk['headers'] = [str(h).strip()[:40] for h in blk['headers'][:8]]
                if isinstance(blk.get('rows'), list):
                    clean_blk['rows'] = [
                        [str(cell).strip()[:120] for cell in (row[:8] if isinstance(row, list) else [])]
                        for row in blk['rows'][:12]
                    ]
                clean_cols.append({
                    'id': str(cc.get('id') or f'c_{r_idx}_{c_idx}')[:40],
                    'weight': round(weight, 3),
                    'block': clean_blk,
                })
            if clean_cols:
                out_rows.append({
                    'id': str(rr.get('id') or f'r_{r_idx}')[:40],
                    'grow': bool(rr.get('grow', False)),
                    'cols': clean_cols,
                })
        return out_rows

    def _normalize_box_node(self, raw_node, depth=0):
        if not isinstance(raw_node, dict) or depth > 10:
            return None
        valid_types = {
            'vstack', 'hstack', 'group', 'split-bar', 'banner',
            'tier-cards', 'stage-flow', 'icon-list', 'tag-bar',
            'photo', 'graphic', 'table',
            'frame', 'text', 'shape', 'repeat',
        }
        nt = str(raw_node.get('type') or '').strip()
        if nt not in valid_types:
            return None
        node = {
            'id': str(raw_node.get('id') or f'n_{new_id()[:8]}')[:40],
            'type': nt,
        }
        if raw_node.get('label'):
            node['label'] = str(raw_node['label']).strip()[:48]
        if raw_node.get('semanticRole') in ('summary', 'source', 'primary-list', 'secondary-list', 'tags', 'photo', 'graphic', 'table'):
            node['semanticRole'] = raw_node['semanticRole']
        if raw_node.get('weight') is not None:
            try:
                node['weight'] = round(max(0.05, min(10.0, float(raw_node['weight']))), 3)
            except (TypeError, ValueError):
                pass
        if raw_node.get('heightMode') in ('hug', 'fill'):
            node['heightMode'] = raw_node['heightMode']
        if raw_node.get('widthPct') is not None:
            try:
                node['widthPct'] = round(max(10.0, min(100.0, float(raw_node['widthPct']))), 1)
            except (TypeError, ValueError):
                pass
        if raw_node.get('direction') in ('v', 'h', 'row', 'col', 'grid'):
            node['direction'] = raw_node['direction']
        if raw_node.get('justify') in ('start', 'center', 'end', 'between'):
            node['justify'] = raw_node['justify']
        if raw_node.get('overflow') in ('hidden', 'visible'):
            node['overflow'] = raw_node['overflow']
        if raw_node.get('align') in ('start', 'center', 'end', 'stretch'):
            node['align'] = raw_node['align']
        for num_k, lo, hi in (
            ('gapCqw', 0.0, 6.0),
            ('paddingCqw', 0.0, 6.0),
            ('titleWidthCqw', 4.0, 36.0),
            ('widthCqw', 0.08, 100.0),
            ('heightCqw', 0.08, 60.0),
            ('pt', 9.0, 180.0),
            ('lineHeight', 1.0, 2.5),
            ('overlayPt', 9.0, 36.0),
        ):
            if raw_node.get(num_k) is not None:
                try:
                    node[num_k] = round(max(lo, min(hi, float(raw_node[num_k]))), 2)
                except (TypeError, ValueError):
                    pass
        if isinstance(raw_node.get('pad'), list) and len(raw_node['pad']) == 4:
            try:
                node['pad'] = [round(max(0.0, min(6.0, float(v))), 2) for v in raw_node['pad']]
            except (TypeError, ValueError):
                pass
        if 'bold' in raw_node and raw_node['bold'] is not None:
            node['bold'] = bool(raw_node['bold'])
        if raw_node.get('color'):
            clr_n = self._normalize_skin_color(raw_node.get('color'))
            if clr_n:
                node['color'] = clr_n
        if raw_node.get('shapeKind') in ('pill', 'circle', 'rect', 'hline', 'vline', 'dot', 'chevron'):
            node['shapeKind'] = raw_node['shapeKind']
        if isinstance(raw_node.get('runs'), list):
            clean_runs = []
            for rr in raw_node['runs'][:40]:
                if not isinstance(rr, dict):
                    continue
                rt = str(rr.get('text') if rr.get('text') is not None else '')[:480]
                if rt == '':
                    continue
                robj = {'text': rt}
                if rr.get('pt') is not None:
                    try:
                        robj['pt'] = round(max(9.0, min(180.0, float(rr['pt']))), 1)
                    except (TypeError, ValueError):
                        pass
                if 'bold' in rr and rr['bold'] is not None:
                    robj['bold'] = bool(rr['bold'])
                if rr.get('italic'):
                    robj['italic'] = True
                if rr.get('underline'):
                    robj['underline'] = True
                if rr.get('color'):
                    rc = self._normalize_skin_color(rr.get('color'))
                    if rc:
                        robj['color'] = rc
                clean_runs.append(robj)
            if clean_runs:
                node['runs'] = clean_runs
        sk = self._normalize_block_skin(raw_node.get('skin'))
        if sk:
            node['skin'] = sk
        for str_k, lim in (('title', 80), ('text', 1200), ('caption', 120), ('iconId', 32), ('aspectRatio', 16), ('overlayTitle', 80), ('overlayBg', 120)):
            if raw_node.get(str_k) is not None:
                node[str_k] = str(raw_node[str_k])[:lim]
        if raw_node.get('overlayPosition') in ('bottom', 'top'):
            node['overlayPosition'] = raw_node['overlayPosition']
        if raw_node.get('iconAsset'):
            ia = Path(str(raw_node['iconAsset'])).name
            if ia and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ia):
                node['iconAsset'] = ia
        if raw_node.get('iconTint') in ('none', 'accent1', 'accent2', 'dk1', 'lt1'):
            node['iconTint'] = raw_node['iconTint']
        if 'showDivider' in raw_node:
            node['showDivider'] = bool(raw_node['showDivider'])
        if raw_node.get('variant') in ('plain', 'soft', 'dark', 'dashed', 'meta'):
            node['variant'] = raw_node['variant']
        if raw_node.get('connector') in ('none', 'arrow', 'chevron', 'triple-chevron', 'line'):
            node['connector'] = raw_node['connector']
        if raw_node.get('pillStyle') in ('outline', 'solid', 'soft'):
            node['pillStyle'] = raw_node['pillStyle']
        if raw_node.get('thumbPosition') in ('left', 'top', 'none'):
            node['thumbPosition'] = raw_node['thumbPosition']
        if raw_node.get('fit') in ('cover', 'contain'):
            node['fit'] = raw_node['fit']
        if raw_node.get('columns') is not None:
            try:
                node['columns'] = max(1, min(6, int(raw_node['columns'])))
            except (TypeError, ValueError):
                pass
        if raw_node.get('assetPath'):
            ap = Path(str(raw_node['assetPath'])).name
            if ap and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ap):
                node['assetPath'] = ap
        if raw_node.get('defaultPhotoAsset'):
            dpa = Path(str(raw_node['defaultPhotoAsset'])).name
            if dpa and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', dpa):
                node['defaultPhotoAsset'] = dpa
        if raw_node.get('svgCode'):
            clean_svg = sanitize_svg_markup(str(raw_node['svgCode']))
            if clean_svg:
                node['svgCode'] = clean_svg[:24000]
        if 'tintWithTheme' in raw_node:
            node['tintWithTheme'] = bool(raw_node['tintWithTheme'])
        if isinstance(raw_node.get('tags'), list):
            node['tags'] = [str(t).strip()[:40] for t in raw_node['tags'][:12] if str(t).strip()]
        if isinstance(raw_node.get('items'), list):
            clean_its = []
            for it in raw_node['items'][:16]:
                if not isinstance(it, dict):
                    continue
                obj = {}
                for k, lim in (('badge', 32), ('title', 80), ('metric', 40), ('desc', 480), ('tone', 16), ('iconId', 32), ('thumbCaption', 40)):
                    if it.get(k) is not None:
                        obj[k] = str(it[k])[:lim]
                if 'showThumb' in it:
                    obj['showThumb'] = bool(it['showThumb'])
                if it.get('iconAsset'):
                    ia = Path(str(it['iconAsset'])).name
                    if ia and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ia):
                        obj['iconAsset'] = ia
                if it.get('thumbAsset'):
                    ta = Path(str(it['thumbAsset'])).name
                    if ta and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ta):
                        obj['thumbAsset'] = ta
                if it.get('iconTint') in ('none', 'accent1', 'accent2', 'dk1', 'lt1'):
                    obj['iconTint'] = it['iconTint']
                it_sk = self._normalize_block_skin(it.get('skin'))
                if it_sk:
                    obj['skin'] = it_sk
                clean_its.append(obj)
            node['items'] = clean_its
        if isinstance(raw_node.get('headers'), list):
            node['headers'] = [str(h).strip()[:60] for h in raw_node['headers'][:10]]
            node['rows'] = [
                [str(c).strip()[:240] for c in (r[:10] if isinstance(r, list) else [])]
                for r in (raw_node.get('rows') or [])[:16]
            ]
            if isinstance(raw_node.get('colWidths'), list) and len(raw_node['colWidths']) == len(node['headers']):
                cw_clean = []
                for wv in raw_node['colWidths']:
                    try:
                        cw_clean.append(round(max(1.0, min(1000.0, float(wv))), 2))
                    except (TypeError, ValueError):
                        cw_clean.append(10.0)
                if cw_clean:
                    node['colWidths'] = cw_clean
        if nt in ('vstack', 'hstack', 'group', 'frame', 'repeat'):
            children = []
            for ch in (raw_node.get('children') or [])[:16]:
                cn = self._normalize_box_node(ch, depth + 1)
                if cn:
                    children.append(cn)
            node['children'] = children
        return node

    def _normalize_smart_spec(self, raw_spec, fallback=None):
        base = dict(fallback or {})
        raw = raw_spec if isinstance(raw_spec, dict) else {}
        raw_root = raw.get('root') if 'root' in raw else base.get('root')
        clean_root = self._normalize_box_node(raw_root) if isinstance(raw_root, dict) else None
        preset = str(raw.get('preset') or base.get('preset') or ('custom' if (raw.get('rows') or clean_root) else 'three-cols')).strip()
        if preset not in SMART_PRESET_KEYS:
            raise PlanningCenterError(f'不支持的智能自适应版式类型：{preset}', 422)
        tpl_item = next((x for x in BUILTIN_SMART_LAYOUTS if x['smart_spec']['preset'] == preset), BUILTIN_SMART_LAYOUTS[0])
        tpl_spec = tpl_item['smart_spec']
        clean_rows = [] if clean_root else self._normalize_smart_rows(raw.get('rows') if 'rows' in raw else base.get('rows'))

        def_content = raw.get('defaultContent') if isinstance(raw.get('defaultContent'), dict) else (base.get('defaultContent') or tpl_spec.get('defaultContent') or {})
        clean_items = []
        for it in (def_content.get('items') or [])[:8]:
            if isinstance(it, dict):
                obj = {
                    'title': str(it.get('title') or '').strip()[:60],
                    'metric': str(it.get('metric') or '').strip()[:40],
                    'desc': str(it.get('desc') or '').strip()[:400],
                    'tone': str(it.get('tone') or 'auto')[:16],
                    'iconId': str(it.get('iconId') or '')[:32],
                }
                ia = Path(str(it.get('iconAsset') or '')).name
                if ia and re.fullmatch(r'[A-Za-z0-9._-]{1,80}', ia):
                    obj['iconAsset'] = ia
                if it.get('iconTint') in ('none', 'accent1', 'accent2', 'dk1', 'lt1'):
                    obj['iconTint'] = it['iconTint']
                clean_items.append(obj)
        clean_def = {
            'headline': str(def_content.get('headline') or '').strip()[:320],
            'heroVal': str(def_content.get('heroVal') or '').strip()[:32],
            'heroSub': str(def_content.get('heroSub') or '').strip()[:160],
            'items': clean_items or (tpl_spec.get('defaultContent') or {}).get('items', []),
        }
        if isinstance(def_content.get('tableHeaders'), list) and def_content.get('tableHeaders'):
            clean_def['tableHeaders'] = [str(h).strip()[:60] for h in def_content['tableHeaders'][:10]]
            clean_def['tableRows'] = [
                [str(c).strip()[:240] for c in (r[:10] if isinstance(r, list) else [])]
                for r in (def_content.get('tableRows') or [])[:16]
            ]
        elif tpl_spec.get('hasTable'):
            clean_def['tableHeaders'] = list((tpl_spec.get('defaultContent') or {}).get('tableHeaders') or [])
            clean_def['tableRows'] = list((tpl_spec.get('defaultContent') or {}).get('tableRows') or [])

        # Derive capabilities & defaultContent automatically from block rows when present
        has_photo = bool(raw.get('hasPhoto') if 'hasPhoto' in raw else tpl_spec.get('hasPhoto', False))
        has_table = bool(raw.get('hasTable') if 'hasTable' in raw else tpl_spec.get('hasTable', False))
        has_hero = bool(raw.get('hasHeroMetric') if 'hasHeroMetric' in raw else tpl_spec.get('hasHeroMetric', False))
        has_graphic = bool(raw.get('hasGraphic') if 'hasGraphic' in raw else base.get('hasGraphic', False))
        has_skin_or_v3 = (raw.get('engine') == 'smart-elastic-v3' or base.get('engine') == 'smart-elastic-v3')
        if clean_rows:
            all_blocks = [c['block'] for r in clean_rows for c in r['cols']]
            has_photo = any(b['type'] == 'photo' for b in all_blocks)
            has_table = any(b['type'] == 'table' for b in all_blocks)
            has_hero = any(b['type'] == 'hero' for b in all_blocks)
            has_graphic = any(b['type'] == 'graphic' for b in all_blocks)
            if has_graphic or any(b.get('skin') for b in all_blocks) or any(it.get('iconAsset') for b in all_blocks for it in (b.get('items') or [])):
                has_skin_or_v3 = True
            first_banner = next((b for b in all_blocks if b['type'] == 'banner'), None)
            if first_banner and first_banner.get('text'):
                clean_def['headline'] = first_banner['text']
            first_hero = next((b for b in all_blocks if b['type'] == 'hero'), None)
            if first_hero:
                if first_hero.get('heroVal'):
                    clean_def['heroVal'] = first_hero['heroVal']
                if first_hero.get('heroSub'):
                    clean_def['heroSub'] = first_hero['heroSub']
            first_list = next((b for b in all_blocks if b['type'] in ('cards', 'steps', 'swot') and b.get('items')), None)
            if first_list:
                clean_def['items'] = first_list['items']
            first_tbl = next((b for b in all_blocks if b['type'] == 'table' and b.get('headers')), None)
            if first_tbl:
                clean_def['tableHeaders'] = first_tbl['headers']
                clean_def['tableRows'] = first_tbl.get('rows') or []

        if clean_root:
            flat_nodes = []
            def _walk_flat(nd):
                flat_nodes.append(nd)
                for ch in (nd.get('children') or []):
                    _walk_flat(ch)
            _walk_flat(clean_root)
            has_photo = any(n['type'] == 'photo' for n in flat_nodes)
            has_table = any(n['type'] == 'table' for n in flat_nodes)
            has_hero = False
            has_graphic = any(n['type'] == 'graphic' for n in flat_nodes)
            sum_node = next((n for n in flat_nodes if n.get('semanticRole') == 'summary' or n['type'] in ('split-bar', 'banner')), None)
            if sum_node and sum_node.get('text'):
                clean_def['headline'] = sum_node['text'][:320]
            list_node = next((n for n in flat_nodes if n.get('semanticRole') == 'primary-list' or n['type'] in ('tier-cards', 'stage-flow', 'icon-list')), None)
            if list_node and list_node.get('items'):
                clean_def['items'] = list_node['items']

        res = {
            'engine': 'smart-box-v4' if clean_root else ('smart-elastic-v3' if has_skin_or_v3 else ('smart-flex-v2' if clean_rows else 'smart-flex-v1')),
            'preset': preset,
            'summary': str(raw.get('summary') or base.get('summary') or tpl_spec.get('summary') or '')[:140],
            'minItems': max(1, min(6, int(raw.get('minItems') or base.get('minItems') or tpl_spec.get('minItems') or 2))),
            'maxItems': max(2, min(8, int(raw.get('maxItems') or base.get('maxItems') or tpl_spec.get('maxItems') or 5))),
            'hasPhoto': has_photo,
            'hasTable': has_table,
            'hasHeroMetric': has_hero,
            'hasGraphic': has_graphic,
            'headlineTopic': str(raw.get('headlineTopic') if 'headlineTopic' in raw else (base.get('headlineTopic') or '')).strip()[:80],
            'itemsTopic': str(raw.get('itemsTopic') if 'itemsTopic' in raw else (base.get('itemsTopic') or '')).strip()[:80],
            'defaultContent': clean_def,
        }
        if clean_root:
            res['root'] = clean_root
        elif clean_rows:
            res['rows'] = clean_rows
        if isinstance(raw.get('style'), dict):
            res['style'] = {
                'density': str(raw['style'].get('density') or 'normal')[:16],
                'cardVariant': str(raw['style'].get('cardVariant') or 'top-bar')[:16],
            }
        elif isinstance(base.get('style'), dict):
            res['style'] = base['style']
        return res

    def create_smart_layout(self, account, body):
        """Create a brand-new Smart Adaptive Layout built in the visual block canvas editor."""
        scope = str(body.get('scope') or 'personal')
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('版式范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可创建团队共享版式；您可创建为个人版式自用。', 403)
        name = str(body.get('name') or '新建自适应版式').strip()[:60]
        if not name:
            raise PlanningCenterError('版式名称不能为空。', 422)
        smart_spec = self._normalize_smart_spec(body.get('smartSpec') or {'preset': 'custom'})
        recs_in = body.get('recommendedSections') or body.get('targetSections') or ['overview']
        recs = [str(x).strip()[:40] for x in (recs_in if isinstance(recs_in, list) else []) if str(x).strip()][:12]
        status = 'active' if body.get('alsoActivate') else 'draft'
        struct_kind = 'table' if smart_spec['hasTable'] else ('process' if smart_spec['hasPhoto'] else 'cards')
        lid = new_id()
        now = stamp()
        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_style_layouts(
                   id,pack_id,slide_no,name,layout_type,recommended_sections_json,
                   slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
                   owner,scope,status,pptx_relpath,preview_relpath,color_map_json,source_filename,
                   washed_nodes,size_bytes,revision,created,updated,
                   images_json,structure_kind,item_capacity,has_images,fingerprint,zone,smart_spec_json)
                   VALUES(?,'',1,?,?,?,'[]','[]','[]',0,?,1,0,?,?,?,'','','{}','弹性画布自建版式',
                   0,0,0,?,?,'[]',?,?,?,?,'body',?)''',
                (
                    lid, name, 'hero-summary', encode_json(recs),
                    1 if smart_spec['hasPhoto'] else 0, account['id'], scope, status,
                    now, now, struct_kind, len(smart_spec['defaultContent'].get('items') or []) or 3,
                    1 if smart_spec['hasPhoto'] else 0, f"smart:{smart_spec['preset']}",
                    encode_json(smart_spec),
                ),
            )
            return self._fetch_layout(db, account, lid)

    def import_smart_layout_json(self, account, filename, raw_bytes, scope='personal', section_code=''):
        """Import a .json / .smart-layout.json Smart Adaptive Layout blueprint as a draft layout."""
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('版式范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可导入团队共享版式；您可导入为个人版式自用。', 403)
        if not raw_bytes or len(raw_bytes) > 4 * 1024 * 1024:
            raise PlanningCenterError('蓝图文件为空或超过 4MB 上限。', 422)
        try:
            doc = json.loads(raw_bytes.decode('utf-8'))
        except Exception as err:
            raise PlanningCenterError(f'智能版式蓝图 JSON 解析失败：{err}', 422) from None
        if not isinstance(doc, dict):
            raise PlanningCenterError('智能版式蓝图必须是 JSON 对象。', 422)

        smart_raw = doc.get('smartSpec') if isinstance(doc.get('smartSpec'), dict) else doc
        smart_spec = self._normalize_smart_spec(smart_raw)
        tpl_item = next((x for x in BUILTIN_SMART_LAYOUTS if x['smart_spec']['preset'] == smart_spec['preset']), BUILTIN_SMART_LAYOUTS[0])

        fname = safe_filename(filename, 'smart-layout.json')
        base_name = str(doc.get('name') or os.path.splitext(fname)[0] or tpl_item['name']).strip()[:60]
        recs_in = doc.get('recommendedSections') or doc.get('targetSections') or ([section_code] if section_code else tpl_item['recommended_sections'])
        recs = [str(x).strip()[:40] for x in (recs_in if isinstance(recs_in, list) else []) if str(x).strip()][:12]
        if section_code and section_code not in recs:
            recs.insert(0, section_code)

        lid = new_id()
        now = stamp()
        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_style_layouts(
                   id,pack_id,slide_no,name,layout_type,recommended_sections_json,
                   slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
                   owner,scope,status,pptx_relpath,preview_relpath,color_map_json,source_filename,
                   washed_nodes,size_bytes,revision,created,updated,
                   images_json,structure_kind,item_capacity,has_images,fingerprint,zone,smart_spec_json)
                   VALUES(?,'',1,?,?,?,'[]','[]','[]',0,?,1,0,?,?,'draft','','','{}',?,
                   0,?,0,?,?,'[]',?,?,?,?,'body',?)''',
                (
                    lid, base_name, str(doc.get('layoutType') or tpl_item['layout_type'])[:40],
                    encode_json(recs), 1 if smart_spec['hasPhoto'] else 0,
                    account['id'], scope, fname[:120], len(raw_bytes), now, now,
                    tpl_item['structure_kind'], len(smart_spec['defaultContent'].get('items') or []) or 3,
                    1 if smart_spec['hasPhoto'] else 0, f"smart:{smart_spec['preset']}",
                    encode_json(smart_spec),
                ),
            )
            return self._fetch_layout(db, account, lid)

    def duplicate_layout(self, account, layout_id, body=None):
        """Clone any readable Smart Adaptive Layout into an editable copy (personal or shared for admin)."""
        body = body or {}
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('单页版式不存在或无权访问。', 404)
            raw_smart = row['smart_spec_json'] if 'smart_spec_json' in row.keys() else ''
            if not raw_smart:
                raise PlanningCenterError('当前仅支持一键复制智能自适应版式。', 422)
            scope = str(body.get('scope') or 'personal')
            if scope not in ('personal', 'shared'):
                scope = 'personal'
            if scope == 'shared' and account['role'] != 'admin':
                scope = 'personal'
            lid = new_id()
            now = stamp()
            new_name = str(body.get('name') or f"{row['name']} · 副本").strip()[:60]
            db.execute(
                '''INSERT INTO pc_style_layouts(
                   id,pack_id,slide_no,name,layout_type,recommended_sections_json,
                   slot_schema_json,tables_json,skeleton_json,char_count,pic_count,enabled,position,
                   owner,scope,status,pptx_relpath,preview_relpath,color_map_json,source_filename,
                   washed_nodes,size_bytes,revision,created,updated,
                   images_json,structure_kind,item_capacity,has_images,fingerprint,zone,smart_spec_json)
                   VALUES(?,'',1,?,?,?,'[]','[]','[]',0,?,1,0,?,?,'active','','','{}',?,
                   0,0,0,?,?,'[]',?,?,?,?,'body',?)''',
                (
                    lid, new_name, row['layout_type'], row['recommended_sections_json'],
                    row['pic_count'], account['id'], scope, f"复制自：{row['name']}"[:120],
                    now, now, row['structure_kind'], row['item_capacity'], row['has_images'],
                    row['fingerprint'], raw_smart,
                ),
            )
            return self._fetch_layout(db, account, lid)

    def configure_layout(self, account, layout_id, body):
        """30-second calibration: rename, assign target sections, rename slots & toggle locked decorative flags."""
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('单页版式不存在或无权访问。', 404)
            if not self._can_edit_layout(row, account):
                raise PlanningCenterError('无权修改该单页版式。', 403)
            if 'revision' in body and body['revision'] != row['revision']:
                raise PlanningCenterError('该单页版式已被更新，请刷新核对。', 409)

            name = str(body.get('name', row['name'])).strip()
            if not 1 <= len(name) <= 60:
                raise PlanningCenterError('版式名称须为 1~60 字。', 422)
            ltype = str(body.get('layoutType', body.get('layout_type', row['layout_type']))).strip()[:40] or row['layout_type']

            recs = body.get('recommendedSections', body.get('targetSections'))
            recs_json = encode_json(list(dict.fromkeys([str(x).strip()[:40] for x in recs[:36] if str(x).strip()]))) if isinstance(recs, list) else row['recommended_sections_json']

            slots_json = row['slot_schema_json']
            if isinstance(body.get('slots'), list):
                existing = {s['id']: s for s in json.loads(row['slot_schema_json'] or '[]') if isinstance(s, dict) and s.get('id')}
                updated_slots = []
                for s_in in body['slots']:
                    if not isinstance(s_in, dict) or s_in.get('id') not in existing:
                        continue
                    base = dict(existing[s_in['id']])
                    base['label'] = str(s_in.get('label', base.get('label', '')))[:40] or base.get('label', '')
                    base['locked'] = bool(s_in.get('locked', base.get('locked', False)))
                    if 'semanticKey' in s_in:
                        base['semanticKey'] = str(s_in.get('semanticKey') or '').strip()[:40]
                    if 'maxChars' in s_in:
                        try:
                            base['maxChars'] = max(4, min(800, int(s_in['maxChars'])))
                        except (TypeError, ValueError):
                            pass
                    updated_slots.append(base)
                if updated_slots:
                    slots_json = encode_json(updated_slots)

            images_json = row['images_json'] if 'images_json' in row.keys() else '[]'
            has_images_val = row['has_images'] if 'has_images' in row.keys() else 0
            if isinstance(body.get('images'), list):
                existing_imgs = {im['id']: im for im in json.loads(images_json or '[]') if isinstance(im, dict) and im.get('id')}
                updated_imgs = []
                for im_in in body['images']:
                    if not isinstance(im_in, dict) or im_in.get('id') not in existing_imgs:
                        continue
                    base_im = dict(existing_imgs[im_in['id']])
                    rep = bool(im_in.get('replaceable', base_im.get('replaceable', False)))
                    base_im['replaceable'] = rep
                    base_im['role'] = 'replaceable' if rep else 'decorative'
                    base_im['label'] = str(im_in.get('label', base_im.get('label', '')))[:40] or base_im.get('label', '')
                    if 'semanticKey' in im_in:
                        base_im['semanticKey'] = str(im_in.get('semanticKey') or '').strip()[:40]
                    updated_imgs.append(base_im)
                if updated_imgs:
                    images_json = encode_json(updated_imgs)
                    has_images_val = 1 if any(im.get('replaceable') for im in updated_imgs) else 0

            smart_spec_json = row['smart_spec_json'] if 'smart_spec_json' in row.keys() else ''
            if isinstance(body.get('smartSpec'), dict):
                prev_smart = {}
                if smart_spec_json:
                    try:
                        prev_smart = json.loads(smart_spec_json)
                    except Exception:
                        prev_smart = {}
                norm_smart = self._normalize_smart_spec(body['smartSpec'], fallback=prev_smart)
                smart_spec_json = encode_json(norm_smart)
                if norm_smart.get('hasPhoto'):
                    has_images_val = 1

            now = stamp()
            db.execute(
                '''UPDATE pc_style_layouts
                   SET name=?,layout_type=?,recommended_sections_json=?,slot_schema_json=?,
                       images_json=?,has_images=?,smart_spec_json=?,revision=revision+1,updated=?
                   WHERE id=?''',
                (name, ltype, recs_json, slots_json, images_json, has_images_val, smart_spec_json, now, layout_id),
            )
            return self._fetch_layout(db, account, layout_id)

    def manage_layout(self, account, layout_id, action, revision=None):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('单页版式不存在或无权访问。', 404)
            if not self._can_manage_layout(row, account):
                raise PlanningCenterError('无权执行该单页版式操作。', 403)
            if revision is not None and revision != row['revision']:
                raise PlanningCenterError('单页版式状态已改变，请刷新核对。', 409)
            now = stamp()
            if action == 'activate':
                db.execute('UPDATE pc_style_layouts SET status="active",enabled=1,revision=revision+1,updated=? WHERE id=?', (now, layout_id))
            elif action == 'draft':
                db.execute('UPDATE pc_style_layouts SET status="draft",revision=revision+1,updated=? WHERE id=?', (now, layout_id))
            elif action == 'archive':
                db.execute('UPDATE pc_style_layouts SET status="archived",enabled=0,revision=revision+1,updated=? WHERE id=?', (now, layout_id))
            elif action == 'delete':
                db.execute('DELETE FROM pc_section_layout_defaults WHERE layout_id=?', (layout_id,))
                db.execute('DELETE FROM pc_style_layouts WHERE id=?', (layout_id,))
                shutil.rmtree(self.assets_dir / 'layouts' / layout_id, ignore_errors=True)
                return {'deleted': True}
            else:
                raise PlanningCenterError('不支持的单页版式操作。', 422)
            return self._fetch_layout(db, account, layout_id)

    def get_section_defaults(self, account, db=None):
        """Resolve per-section default layout IDs (personal override > shared default), filtering unreadable layouts."""
        def _query(conn):
            rows = conn.execute(
                '''SELECT section_code, scope, owner, layout_id
                   FROM pc_section_layout_defaults
                   WHERE (scope='shared' AND owner='') OR (scope='personal' AND owner=?)''',
                (account['id'],),
            ).fetchall()
            if not rows:
                return {}
            # Prioritize shared first, then personal overlay
            ordered = sorted(rows, key=lambda r: 0 if r['scope'] == 'shared' else 1)
            layout_cache = {}
            out = {}
            for r in ordered:
                lid = r['layout_id']
                if lid not in layout_cache:
                    lrow = conn.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                    layout_cache[lid] = bool(lrow and self._can_read_layout(lrow, account) and lrow['status'] != 'archived')
                if layout_cache[lid]:
                    out[r['section_code']] = lid
            return out

        if db is not None:
            return _query(db)
        with self.db() as conn:
            return _query(conn)

    def get_section_orders(self, account, db=None):
        """Resolve per-section custom layout display ordering (personal override > shared order)."""
        def _query(conn):
            rows = conn.execute(
                '''SELECT section_code, scope, owner, layout_ids_json
                   FROM pc_section_layout_orders
                   WHERE (scope='shared' AND owner='') OR (scope='personal' AND owner=?)''',
                (account['id'],),
            ).fetchall()
            if not rows:
                return {}
            ordered = sorted(rows, key=lambda r: 0 if r['scope'] == 'shared' else 1)
            layout_cache = {}
            out = {}
            for r in ordered:
                try:
                    raw_ids = json.loads(r['layout_ids_json'] or '[]')
                except Exception:
                    raw_ids = []
                if not isinstance(raw_ids, list):
                    continue
                valid_ids = []
                for lid in raw_ids:
                    s_lid = str(lid or '').strip()
                    if not s_lid or s_lid in valid_ids:
                        continue
                    if s_lid not in layout_cache:
                        lrow = conn.execute('SELECT * FROM pc_style_layouts WHERE id=?', (s_lid,)).fetchone()
                        layout_cache[s_lid] = bool(lrow and self._can_read_layout(lrow, account) and lrow['status'] != 'archived')
                    if layout_cache[s_lid]:
                        valid_ids.append(s_lid)
                if valid_ids:
                    out[r['section_code']] = valid_ids
            return out

        if db is not None:
            return _query(db)
        with self.db() as conn:
            return _query(conn)

    def manage_section_layouts(self, account, body):
        """Page-centric layout management: bind/unbind layouts to a section code, reorder, or pin/clear the default layout."""
        sec_code = str(body.get('sectionCode') or body.get('section_code') or '').strip()[:40]
        if not sec_code:
            raise PlanningCenterError('请指定目标企划页面代码。', 422)
        action = str(body.get('action') or '').strip()
        if action not in ('bind', 'unbind', 'set-default', 'clear-default', 'reorder'):
            raise PlanningCenterError('不支持的页面版式管理操作。', 422)

        now = stamp()
        is_admin = account.get('role') == 'admin'
        with self.db() as db:
            if action == 'bind':
                raw_ids = body.get('layoutIds')
                if not isinstance(raw_ids, list):
                    single = str(body.get('layoutId') or '').strip()
                    raw_ids = [single] if single else []
                clean_ids = list(dict.fromkeys([str(x).strip() for x in raw_ids if str(x).strip()]))
                if not clean_ids:
                    raise PlanningCenterError('请选择至少一套版式。', 422)
                updated_count = 0
                for lid in clean_ids:
                    row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                    if not row or not self._can_read_layout(row, account):
                        raise PlanningCenterError('所选版式不存在或无权访问。', 404)
                    if not self._can_edit_layout(row, account):
                        raise PlanningCenterError('仅管理员可调整共享/内置版式的绑定页面，您可先复制到自建空间或直接设为默认首推。', 403)
                    recs = list(json.loads(row['recommended_sections_json'] or '[]'))
                    if sec_code not in recs:
                        recs = (recs + [sec_code])[:36]
                        db.execute(
                            'UPDATE pc_style_layouts SET recommended_sections_json=?,revision=revision+1,updated=? WHERE id=?',
                            (encode_json(recs), now, lid),
                        )
                        updated_count += 1
                return {
                    'ok': True,
                    'sectionCode': sec_code,
                    'updated': updated_count,
                    'sectionDefaults': self.get_section_defaults(account, db=db),
                    'sectionOrders': self.get_section_orders(account, db=db),
                }

            if action == 'unbind':
                lid = str(body.get('layoutId') or '').strip()
                if not lid:
                    raise PlanningCenterError('请指定要移出的版式。', 422)
                row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                if not row or not self._can_read_layout(row, account):
                    raise PlanningCenterError('所选版式不存在或无权访问。', 404)
                if not self._can_edit_layout(row, account):
                    raise PlanningCenterError('仅管理员可调整共享/内置版式的绑定页面。', 403)
                recs = [c for c in json.loads(row['recommended_sections_json'] or '[]') if c != sec_code]
                db.execute(
                    'UPDATE pc_style_layouts SET recommended_sections_json=?,revision=revision+1,updated=? WHERE id=?',
                    (encode_json(recs), now, lid),
                )
                db.execute(
                    'DELETE FROM pc_section_layout_defaults WHERE section_code=? AND layout_id=? AND ((scope="personal" AND owner=?) OR (?=1 AND scope="shared"))',
                    (sec_code, lid, account['id'], 1 if is_admin else 0),
                )
                return {
                    'ok': True,
                    'sectionCode': sec_code,
                    'sectionDefaults': self.get_section_defaults(account, db=db),
                    'sectionOrders': self.get_section_orders(account, db=db),
                }

            if action == 'reorder':
                raw_ids = body.get('layoutIds')
                if not isinstance(raw_ids, list):
                    raise PlanningCenterError('请提供有效的版式排序列表。', 422)
                clean_ids = []
                for x in raw_ids:
                    lid = str(x or '').strip()
                    if not lid or lid in clean_ids:
                        continue
                    row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                    if row and self._can_read_layout(row, account) and row['status'] != 'archived':
                        clean_ids.append(lid)
                req_scope = 'shared' if (is_admin and body.get('scope') != 'personal') else 'personal'
                owner_val = '' if req_scope == 'shared' else account['id']
                db.execute(
                    '''INSERT INTO pc_section_layout_orders(section_code, scope, owner, layout_ids_json, updated)
                       VALUES(?,?,?,?,?)
                       ON CONFLICT(section_code, scope, owner)
                       DO UPDATE SET layout_ids_json=excluded.layout_ids_json, updated=excluded.updated''',
                    (sec_code, req_scope, owner_val, encode_json(clean_ids[:60]), now),
                )
                if req_scope == 'shared':
                    db.execute(
                        'DELETE FROM pc_section_layout_orders WHERE section_code=? AND scope="personal" AND owner=?',
                        (sec_code, account['id']),
                    )
                return {
                    'ok': True,
                    'sectionCode': sec_code,
                    'sectionDefaults': self.get_section_defaults(account, db=db),
                    'sectionOrders': self.get_section_orders(account, db=db),
                }

            if action == 'set-default':
                lid = str(body.get('layoutId') or '').strip()
                if not lid:
                    raise PlanningCenterError('请指定要设为默认首推的版式。', 422)
                row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                if not row or not self._can_read_layout(row, account):
                    raise PlanningCenterError('所选版式不存在或无权访问。', 404)
                if row['status'] == 'archived':
                    raise PlanningCenterError('已归档版式不能设为默认首推。', 422)
                # Ensure bound to this section if caller can edit the layout
                if self._can_edit_layout(row, account):
                    recs = list(json.loads(row['recommended_sections_json'] or '[]'))
                    if sec_code not in recs:
                        recs = (recs + [sec_code])[:36]
                        db.execute(
                            'UPDATE pc_style_layouts SET recommended_sections_json=?,revision=revision+1,updated=? WHERE id=?',
                            (encode_json(recs), now, lid),
                        )
                req_scope = 'shared' if (is_admin and body.get('scope') != 'personal') else 'personal'
                owner_val = '' if req_scope == 'shared' else account['id']
                db.execute(
                    '''INSERT INTO pc_section_layout_defaults(section_code, scope, owner, layout_id, updated)
                       VALUES(?,?,?,?,?)
                       ON CONFLICT(section_code, scope, owner)
                       DO UPDATE SET layout_id=excluded.layout_id, updated=excluded.updated''',
                    (sec_code, req_scope, owner_val, lid, now),
                )
                if req_scope == 'shared':
                    db.execute(
                        'DELETE FROM pc_section_layout_defaults WHERE section_code=? AND scope="personal" AND owner=?',
                        (sec_code, account['id']),
                    )
                return {
                    'ok': True,
                    'sectionCode': sec_code,
                    'layoutId': lid,
                    'sectionDefaults': self.get_section_defaults(account, db=db),
                    'sectionOrders': self.get_section_orders(account, db=db),
                }

            # clear-default
            db.execute(
                'DELETE FROM pc_section_layout_defaults WHERE section_code=? AND scope="personal" AND owner=?',
                (sec_code, account['id']),
            )
            if is_admin:
                db.execute(
                    'DELETE FROM pc_section_layout_defaults WHERE section_code=? AND scope="shared" AND owner=""',
                    (sec_code,),
                )
            return {
                'ok': True,
                'sectionCode': sec_code,
                'sectionDefaults': self.get_section_defaults(account, db=db),
                'sectionOrders': self.get_section_orders(account, db=db),
            }

    def export_layout_zip(self, account, layout_id):
        """Export a single-page layout as .pc-elastic.zip (for smart/elastic) or .pc-layout.zip (for fixed .pptx)."""
        with self.db() as db:
            row = db.execute('''
                SELECT l.*, pk.pptx_relpath AS _pack_pptx
                FROM pc_style_layouts l LEFT JOIN pc_style_packs pk ON pk.id = l.pack_id
                WHERE l.id=?
            ''', (layout_id,)).fetchone()
            if not row or not self._can_read_layout(row, account):
                raise PlanningCenterError('单页版式不存在或无权访问。', 404)

            preview_bytes = None
            preview_ext = 'png'
            if row['preview_relpath'] and (self.assets_dir / row['preview_relpath']).is_file():
                fp = self.assets_dir / row['preview_relpath']
                preview_bytes = fp.read_bytes()
                preview_ext = fp.suffix.lstrip('.') or 'png'

            raw_smart = row['smart_spec_json'] if 'smart_spec_json' in row.keys() else ''
            if raw_smart:
                smart_spec = json.loads(raw_smart)
                elastic_dir = self.assets_dir / 'layouts' / row['id'] / 'elastic-assets'
                assets_map = {}
                if elastic_dir.is_dir():
                    for p in sorted(elastic_dir.iterdir()):
                        if p.is_file() and p.name.lower().endswith(ELASTIC_ASSET_EXTS):
                            assets_map[p.name] = p.read_bytes()
                manifest = {
                    'schema': 'qihbg-pc-elastic/v1',
                    'id': row['id'],
                    'name': row['name'],
                    'layoutType': row['layout_type'],
                    'structureKind': row['structure_kind'] if 'structure_kind' in row.keys() else 'cards',
                    'hasImages': bool(row['has_images']) if 'has_images' in row.keys() else False,
                    'recommendedSections': json.loads(row['recommended_sections_json'] or '[]'),
                    'summary': smart_spec.get('summary') or '',
                    'exportedAt': stamp(),
                }
                zip_bytes = build_elastic_zip(
                    manifest, smart_spec, assets=assets_map,
                    preview_bytes=preview_bytes, preview_ext=preview_ext,
                )
                fname = safe_filename(f"{row['name']}.pc-elastic.zip", 'layout.pc-elastic.zip')
                return {'filename': fname, 'payload': zip_bytes}

            if row['pptx_relpath'] and (self.assets_dir / row['pptx_relpath']).is_file():
                slide_pptx = (self.assets_dir / row['pptx_relpath']).read_bytes()
            elif row['_pack_pptx'] and (self.assets_dir / row['_pack_pptx']).is_file():
                slide_pptx, _ = extract_single_slide_pptx(
                    (self.assets_dir / row['_pack_pptx']).read_bytes(), row['slide_no'], title=row['name']
                )
            else:
                raise PlanningCenterError('单页母版文件缺失，无法导出。', 404)

            manifest = {
                'schema': 'qihbg-pc-layout/v1',
                'id': row['id'],
                'name': row['name'],
                'layoutType': row['layout_type'],
                'structureKind': row['structure_kind'] if 'structure_kind' in row.keys() else 'bullets',
                'itemCapacity': row['item_capacity'] if 'item_capacity' in row.keys() else 3,
                'hasImages': bool(row['has_images']) if 'has_images' in row.keys() else False,
                'fingerprint': row['fingerprint'] if 'fingerprint' in row.keys() else '',
                'recommendedSections': json.loads(row['recommended_sections_json'] or '[]'),
                'sourceFilename': row['source_filename'],
                'washedNodes': row['washed_nodes'],
                'exportedAt': stamp(),
            }
            zip_bytes = build_layout_zip(
                manifest,
                slide_pptx,
                json.loads(row['slot_schema_json'] or '[]'),
                json.loads(row['tables_json'] or '[]'),
                json.loads(row['color_map_json'] or '{}'),
                json.loads(row['skeleton_json'] or '[]'),
                preview_bytes=preview_bytes,
                preview_ext=preview_ext,
                images=json.loads(row['images_json'] or '[]') if 'images_json' in row.keys() else [],
            )
            fname = safe_filename(f"{row['name']}.pc-layout.zip", 'layout.pc-layout.zip')
            return {'filename': fname, 'payload': zip_bytes}

    def import_layout_zip(self, account, filename, zip_bytes, scope='personal', section_code=''):
        """Import a single .pc-elastic.zip / .pc-layout.zip OR a multi-slide bundle .zip (all as draft)."""
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('版式范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可导入团队共享单页版式。', 403)
        if not zip_bytes or len(zip_bytes) > 150 * 1024 * 1024:
            raise PlanningCenterError('上传的压缩包为空或超过 150MB 上限。', 422)

        def _insert_one_elastic(db, entry_name, raw_bytes, forced_sec=''):
            parsed = parse_elastic_zip(raw_bytes)
            manifest = parsed['manifest']
            clean_base = re.sub(r'(\.pc-elastic|\.pc-layout)?\.zip$', '', safe_filename(entry_name, 'elastic.zip'), flags=re.I)
            name = str(manifest.get('name') or clean_base or '1:1 弹性版式').strip()[:60]
            targets = list(manifest.get('recommendedSections') or manifest.get('targetSections') or [])
            sc = str(forced_sec or '').strip()[:40]
            if sc and sc not in targets:
                targets.insert(0, sc)
            spec = dict(parsed['elasticSpec'])
            if manifest.get('summary') and not spec.get('summary'):
                spec['summary'] = str(manifest['summary'])[:140]
            return self._insert_elastic_layout(
                db, account, scope, name, str(manifest.get('sourceFilename') or safe_filename(entry_name, 'layout.pc-elastic.zip')),
                spec, targets,
                layout_type=str(manifest.get('layoutType') or 'hero-summary'),
                structure_kind=str(manifest.get('structureKind') or ''),
                assets=parsed['assets'],
                preview_bytes=parsed['previewBytes'],
                preview_ext=parsed['previewExt'] or 'png',
                size_bytes=len(raw_bytes),
            )

        def _insert_one(db, entry_name, raw_bytes, forced_sec=''):
            import io as _io
            import zipfile as _zf2
            with _zf2.ZipFile(_io.BytesIO(raw_bytes), 'r') as zchk:
                znames = [n for n in zchk.namelist() if not n.startswith('__MACOSX/') and not Path(n).name.startswith('._')]
                if 'elastic.json' in znames or any(n.endswith('/elastic.json') and n.count('/') == 1 for n in znames):
                    return _insert_one_elastic(db, entry_name, raw_bytes, forced_sec=forced_sec)
            parsed = parse_layout_zip(raw_bytes)
            manifest = parsed['manifest']
            name = str(manifest.get('name') or re.sub(r'(\.pc-layout)?\.zip$', '', safe_filename(entry_name, 'layout.zip'), flags=re.I)).strip()[:60]
            targets = list(manifest.get('recommendedSections') or [])
            sc = str(forced_sec or '').strip()[:40]
            if sc and sc not in targets:
                targets.insert(0, sc)
            zone = 'body' if str(manifest.get('zone') or 'full') == 'body' else 'full'
            ltype = manifest.get('layoutType') or 'hero-summary'
            is_cover_like = (ltype in ('cover', 'divider', 'ending')) or ('cover' in targets)
            norm_slots = normalize_layout_slots(parsed['slots'])
            norm_images = normalize_layout_images(parsed.get('images', []))
            norm_cmap = normalize_color_map(parsed['colorMap'])
            if zone == 'body' and not is_cover_like:
                conflict_err = validate_body_zone_cleanliness(parsed['slidePptx'], norm_slots, norm_images)
                if conflict_err:
                    raise PptxError(conflict_err, 422)
            lay_meta = {
                'name': name,
                'layoutType': ltype,
                'structureKind': manifest.get('structureKind') or 'bullets',
                'itemCapacity': int(manifest.get('itemCapacity', 3) or 3),
                'hasImages': bool(manifest.get('hasImages') or any(im.get('replaceable') for im in norm_images)),
                'fingerprint': str(manifest.get('fingerprint') or ''),
                'zone': zone,
                'recommendedSections': targets,
                'slots': norm_slots,
                'tables': parsed['tables'],
                'images': norm_images,
                'skeleton': parsed['skeleton'],
                'charCount': sum(len(str(s.get('sample', ''))) for s in norm_slots),
                'picCount': len(norm_images) or sum(1 for b in parsed['skeleton'] if b.get('kind') == 'image'),
            }
            return self._insert_standalone_layout(
                db, account, scope, name, str(manifest.get('sourceFilename') or safe_filename(entry_name, 'layout.zip')),
                parsed['slidePptx'], lay_meta, norm_cmap, int(manifest.get('washedNodes', 0)),
                targets, layout_type=lay_meta['layoutType'],
                preview_bytes=parsed['previewBytes'], preview_ext=parsed['previewExt'] or 'png',
            )

        import io
        import zipfile as _zf
        try:
            with _zf.ZipFile(io.BytesIO(zip_bytes), 'r') as zin:
                names = [n for n in zin.namelist() if not n.startswith('__MACOSX/') and not Path(n).name.startswith('._')]
                is_single_pptx = ('manifest.json' in names and 'slide.pptx' in names)
                is_single_elastic = ('elastic.json' in names)
                folder_elastics = sorted([n for n in names if n.endswith('/elastic.json') and not n.startswith('/')])
                if not is_single_elastic and len(folder_elastics) == 1 and folder_elastics[0].count('/') == 1:
                    is_single_elastic = True
                nested_zips = sorted([
                    n for n in names
                    if not n.endswith('/')
                    and (n.lower().endswith('.pc-elastic.zip') or n.lower().endswith('.pc-layout.zip') or n.lower().endswith('.zip'))
                ])

                # Multi-folder elastic bundle (e.g. slide-01/elastic.json, slide-02/elastic.json)
                if not is_single_pptx and not is_single_elastic and len(folder_elastics) >= 2:
                    if len(folder_elastics) > 60:
                        raise PlanningCenterError('单个合集压缩包最多支持同时导入 60 套版式。', 422)
                    created = []
                    skipped = []
                    with self.db() as db:
                        for ej in folder_elastics:
                            sub_prefix = ej[:-len('elastic.json')]
                            sub_buf = io.BytesIO()
                            with _zf.ZipFile(sub_buf, 'w', compression=_zf.ZIP_DEFLATED) as sub_z:
                                for mn in names:
                                    if mn.startswith(sub_prefix) and not mn.endswith('/'):
                                        sub_z.writestr(mn[len(sub_prefix):], zin.read(mn))
                            try:
                                created.append(_insert_one_elastic(db, sub_prefix.strip('/').split('/')[-1] + '.pc-elastic.zip', sub_buf.getvalue(), forced_sec=section_code))
                            except (PptxError, PlanningCenterError) as err:
                                skipped.append({'filename': sub_prefix.strip('/'), 'reason': str(err)})
                    if not created and skipped:
                        first = skipped[0]
                        raise PlanningCenterError(f"合集内全部 {len(skipped)} 套弹性版式解析失败（如「{first['filename']}」：{first['reason']}）。", 422)
                    return {'bundle': True, 'count': len(created), 'items': created, 'skipped': skipped}

                # Nested .zip bundle (.pc-elastic.zip or .pc-layout.zip)
                if not is_single_pptx and not is_single_elastic and nested_zips:
                    if len(nested_zips) > 60:
                        raise PlanningCenterError('单个合集压缩包最多支持同时导入 60 套版式。', 422)
                    created = []
                    skipped = []
                    with self.db() as db:
                        for nz in nested_zips:
                            try:
                                created.append(_insert_one(db, Path(nz).name, zin.read(nz), forced_sec=''))
                            except (PptxError, PlanningCenterError) as err:
                                skipped.append({'filename': Path(nz).name, 'reason': str(err)})
                    if not created and skipped:
                        first = skipped[0]
                        raise PlanningCenterError(f"合集内全部 {len(skipped)} 套素材均未通过校验（如「{first['filename']}」：{first['reason']}），已全部舍弃。", 422)
                    return {'bundle': True, 'count': len(created), 'items': created, 'skipped': skipped}
        except _zf.BadZipFile:
            raise PlanningCenterError('上传文件不是有效的 .zip 压缩包。', 422) from None

        try:
            with self.db() as db:
                one = _insert_one(db, filename, zip_bytes, forced_sec=section_code)
            return one
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None

    # -------------------- 3-Zone Chrome Assets (Backgrounds & Top Header Bars) --------------------

    def _chrome_dict(self, row):
        d = dict(row)
        d['builtin'] = bool(d.get('builtin'))
        cfg = json.loads(d.pop('config_json') or '{}')
        d['config'] = cfg
        asset_rel = d.pop('asset_relpath', '')
        preview_rel = d.pop('preview_relpath', '')
        d['hasCustomAsset'] = bool(asset_rel and (self.assets_dir / asset_rel).is_file())
        has_media = (
            (d['kind'] == 'background' and d['hasCustomAsset'])
            or (d['kind'] == 'header' and bool(preview_rel and (self.assets_dir / preview_rel).is_file()))
        )
        d['mediaUrl'] = f"{PREFIX}/chrome/{d['id']}/media?v={d.get('revision', 0)}" if has_media else ''
        return d

    def _can_read_chrome(self, row, account):
        if row['builtin'] or row['scope'] == 'shared':
            return row['status'] == 'active' or account['role'] == 'admin'
        return row['owner'] == account['id'] or self._project_asset_grant(account,'chrome',row['id'])

    def _can_manage_chrome(self, row, account):
        if row['builtin'] or row['owner'] == 'system':
            return False
        if row['scope'] == 'shared':
            return account['role'] == 'admin'
        return row['owner'] == account['id']

    def list_chrome_assets(self, account, kind='', status=''):
        with self.db() as db:
            rows = db.execute(
                '''SELECT * FROM pc_chrome_assets
                   ORDER BY builtin DESC, updated DESC'''
            ).fetchall()
            out = []
            for r in rows:
                if not self._can_read_chrome(r, account):
                    continue
                if kind and r['kind'] != kind:
                    continue
                if status and r['status'] != status:
                    continue
                out.append(self._chrome_dict(r))
            return out

    def upload_background_image(self, account, filename, payload, scope='personal', name=''):
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('背景范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可上传团队共享背景图。', 403)
        if not payload or len(payload) < 64 or len(payload) > 16 * 1024 * 1024:
            raise PlanningCenterError('背景图为空或超过 16MB 上限。', 422)
        if payload.startswith(b'\x89PNG\r\n\x1a\n'):
            ext = 'png'
        elif payload.startswith(b'\xff\xd8\xff'):
            ext = 'jpg'
        else:
            raise PlanningCenterError('背景图仅支持 PNG 或 JPG 格式。', 422)
        cid = new_id()
        now = stamp()
        cdir = self.assets_dir / 'chrome' / cid
        cdir.mkdir(parents=True, exist_ok=True)
        rel = f'chrome/{cid}/bg.{ext}'
        (self.assets_dir / rel).write_bytes(payload)
        fname = safe_filename(filename, f'background.{ext}')
        title = str(name or re.sub(r'\.(png|jpe?g)$', '', fname, flags=re.I)).strip()[:60] or '自定义页面背景'
        cfg = {'opacity': 1.0, 'veilOpacity': 0.12, 'tintWithAccent': False, 'ext': ext, 'desc': '自定义上传 16:9 页面背景图'}
        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_chrome_assets(id,owner,scope,status,kind,name,builtin,preset_key,config_json,
                   asset_relpath,preview_relpath,source_filename,size_bytes,revision,created,updated)
                   VALUES(?,?,?,?,?,'',0,'',?,?,?,?,?,0,?,?)'''.replace("VALUES(?,?,?,?,?,'',0,'',?,?,?,?,?,0,?,?)",
                   "VALUES(?,?,?,?,?,?,0,'',?,?,?,?,?,0,?,?)"),
                (cid, account['id'], scope, 'draft', 'background', title, encode_json(cfg), rel, rel, fname, len(payload), now, now),
            )
            row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            return self._chrome_dict(row)

    def extract_header_pptx(self, account, filename, payload, scope='personal', name='', slide_no=1):
        if scope not in ('personal', 'shared'):
            raise PlanningCenterError('页眉范围无效。', 422)
        if scope == 'shared' and account['role'] != 'admin':
            raise PlanningCenterError('仅平台管理员可创建团队共享顶部标题区。', 403)
        fname = safe_filename(filename, 'header.pptx')
        if not fname.lower().endswith('.pptx'):
            raise PlanningCenterError('请上传标准 .pptx 文件以提取顶部标题区。', 422)
        try:
            extracted = extract_header_from_pptx(payload, slide_no=slide_no)
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None
        if extracted['shapeCount'] < 1:
            raise PlanningCenterError('源页顶部 0%~17% 区域未检测到可提取的标题或几何形状，请换一页或调整页码。', 422)

        cid = new_id()
        now = stamp()
        cdir = self.assets_dir / 'chrome' / cid
        cdir.mkdir(parents=True, exist_ok=True)
        pptx_rel = f'chrome/{cid}/header.pptx'
        (self.assets_dir / pptx_rel).write_bytes(extracted['slidePptx'])
        prev_rel = ''
        if extracted.get('previewBytes'):
            pext = 'jpg' if extracted.get('previewExt') in ('jpg', 'jpeg') else 'png'
            prev_rel = f'chrome/{cid}/preview.{pext}'
            (self.assets_dir / prev_rel).write_bytes(extracted['previewBytes'])
        title = str(name or re.sub(r'\.pptx$', '', fname, flags=re.I) + '·顶部标题').strip()[:60]
        cfg = {
            'heightPct': extracted['heightPct'],
            'titleSpId': extracted['titleSpId'],
            'colorMap': extracted['colorMap'],
            'shapeCount': extracted['shapeCount'],
            'desc': f"从 {fname} 第 {slide_no} 页提取的原生矢量顶部标题区（{extracted['shapeCount']} 个形状）",
        }
        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_chrome_assets(id,owner,scope,status,kind,name,builtin,preset_key,config_json,
                   asset_relpath,preview_relpath,source_filename,size_bytes,revision,created,updated)
                   VALUES(?,?,?,?,?,?,0,'',?,?,?,?,?,0,?,?)''',
                (cid, account['id'], scope, 'draft', 'header', title, encode_json(cfg), pptx_rel, prev_rel, fname, len(extracted['slidePptx']), now, now),
            )
            row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            return self._chrome_dict(row)

    def configure_chrome_asset(self, account, cid, body):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            if not row or not self._can_read_chrome(row, account):
                raise PlanningCenterError('背景或页眉素材不存在或无权访问。', 404)
            if not self._can_manage_chrome(row, account):
                raise PlanningCenterError('内置或他人素材不可修改。', 403)
            if 'revision' in body and body['revision'] != row['revision']:
                raise PlanningCenterError('该素材已在另一窗口更新，请刷新重试。', 409)
            name = str(body.get('name', row['name'])).strip()[:60] or row['name']
            cfg = json.loads(row['config_json'] or '{}')
            if isinstance(body.get('config'), dict):
                cin = body['config']
                if 'opacity' in cin:
                    cfg['opacity'] = max(0.1, min(1.0, float(cin['opacity'])))
                if 'veilOpacity' in cin:
                    cfg['veilOpacity'] = max(0.0, min(0.92, float(cin['veilOpacity'])))
                if 'tintWithAccent' in cin:
                    cfg['tintWithAccent'] = bool(cin['tintWithAccent'])
                if 'heightPct' in cin:
                    cfg['heightPct'] = max(10, min(18, int(cin['heightPct'])))
            now = stamp()
            db.execute(
                'UPDATE pc_chrome_assets SET name=?,config_json=?,revision=revision+1,updated=? WHERE id=?',
                (name, encode_json(cfg), now, cid),
            )
            updated = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            return self._chrome_dict(updated)

    def manage_chrome_asset(self, account, cid, action, revision=None):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            if not row or not self._can_read_chrome(row, account):
                raise PlanningCenterError('背景或页眉素材不存在或无权访问。', 404)
            if not self._can_manage_chrome(row, account):
                raise PlanningCenterError('内置或他人素材不可操作。', 403)
            if revision is not None and revision != row['revision']:
                raise PlanningCenterError('该素材已被更新，请刷新重试。', 409)
            now = stamp()
            if action == 'delete':
                db.execute('DELETE FROM pc_chrome_assets WHERE id=?', (cid,))
                cdir = self.assets_dir / 'chrome' / cid
                if cdir.exists():
                    shutil.rmtree(cdir, ignore_errors=True)
                return {'deleted': True}
            status_map = {'activate': 'active', 'draft': 'draft', 'archive': 'archived'}
            if action not in status_map:
                raise PlanningCenterError('不支持的素材状态操作。', 422)
            db.execute(
                'UPDATE pc_chrome_assets SET status=?,revision=revision+1,updated=? WHERE id=?',
                (status_map[action], now, cid),
            )
            updated = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            return self._chrome_dict(updated)

    def get_chrome_media(self, account, cid):
        with self.db() as db:
            row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
            if not row or not self._can_read_chrome(row, account):
                raise PlanningCenterError('背景或页眉图片不存在或无权访问。', 404)
            rel = row['asset_relpath'] if row['kind'] == 'background' else row['preview_relpath']
            fp = self.assets_dir / rel if rel else None
            if not fp or not fp.is_file():
                raise PlanningCenterError('该素材暂无图片文件。', 404)
            mime = 'image/jpeg' if fp.suffix.lower() in ('.jpg', '.jpeg') else 'image/png'
            return {'payload': fp.read_bytes(), 'mime': mime}

    # -------------------- Projects & Sections --------------------

    # -------------------- Unified Workflow Integration Helpers --------------------

    def _handoff_summary(self, conn, pid):
        try:
            from planning_handoff import summary_for_project
            return summary_for_project(conn, pid)
        except Exception:
            return None

    def _workflow_info(self, owner, pid):
        """Read-only lookup of unified workflow metadata for a planning project from research.sqlite3."""
        r_db_path = self.data_dir / 'research.sqlite3'
        if not r_db_path.exists():
            return None
        from data_control_context import TRANSACTION, available
        active = TRANSACTION.get()
        shared = active is not None and active[0] == self.data_dir
        conn = active[1] if shared else sqlite3.connect(f'file:{r_db_path}?mode=ro', uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            available(conn, pid, PlanningCenterError)
            has_wf = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wf_subjects'").fetchone()
            if not has_wf:
                return None
            row = conn.execute('SELECT * FROM wf_subjects WHERE project=? AND owner=?', (pid, owner)).fetchone()
            if not row:
                return None
            s = dict(row)
            has_tasks = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wf_tasks'").fetchone()
            task = conn.execute('SELECT * FROM wf_tasks WHERE project=?', (pid,)).fetchone() if has_tasks else None
            if task:
                engine = task['engine'] if 'engine' in task.keys() else ''
                s.update(unified=True, round=task['round'], engine=engine or '')
            version = f"V{s['major']}.{s['minor']}"
            entries = (
                ['internal'] if s.get('unified') and s['state'] == 'content' and not s['archived']
                else [] if s.get('unified')
                else ['internal', 'final'] if s['state'] == 'content' and s['last_rejection'] == 'final'
                else ['internal'] if s['state'] == 'content'
                else []
            )
            wf_summary = {**s, 'version': version, 'entries': entries}
            rev = conn.execute(
                """SELECT id FROM wf_reviews WHERE project=? AND major=? AND minor=? AND status<>'withdrawn'
                   ORDER BY created DESC, rowid DESC LIMIT 1""",
                (pid, s['major'], s['minor']),
            ).fetchone()
            hist_cnt = 0
            if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wf_business_versions'").fetchone():
                hist_cnt = conn.execute(
                    'SELECT count(*) FROM wf_business_versions WHERE project=? AND (major<>? OR minor<>?)',
                    (pid, s['major'], s['minor']),
                ).fetchone()[0]
            lib_archived = 0
            if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wf_planning_archives'").fetchone():
                lib_archived = 1 if conn.execute('SELECT 1 FROM wf_planning_archives WHERE project=?', (pid,)).fetchone() else 0
            from unified_tasks import _linked_pub
            task_dict = dict(task) if task else None
            linked_pub = _linked_pub(conn, owner, task_dict.get('link') if task_dict else None, pid)
            remediation = ''
            last_rev = conn.execute(
                "SELECT minutes FROM wf_reviews WHERE project=? AND status='submitted' ORDER BY submitted DESC, rowid DESC LIMIT 1",
                (pid,),
            ).fetchone()
            if last_rev and last_rev['minutes']:
                try:
                    remediation = json.loads(last_rev['minutes']).get('remediation', '') or ''
                except Exception:
                    remediation = ''
            wf_summary['remediation'] = remediation
            return {
                'workflow': wf_summary,
                'task': task_dict,
                'review_id': rev['id'] if rev else None,
                'history_count': hist_cnt,
                'library_archived': lib_archived,
                'linkedPublication': linked_pub,
                'handoff': self._handoff_summary(conn, pid),
            }
        except sqlite3.Error as error:
            raise PlanningCenterError('无法校验任务流程状态，请稍后重试。',503) from error
        finally:
            if not shared: conn.close()

    def _workflow_guard(self, owner, pid, *, deletion=False, archive_action=False, rename=False):
        """Block unauthorized writes/deletes/renames on workflow-managed planning projects."""
        info = self._workflow_info(owner, pid)
        from data_control_context import authorized
        if authorized(pid): return info
        if not info:
            return None
        s = info['workflow']
        if deletion:
            raise PlanningCenterError('流程企划不可直接删除，请前往「任务进度」管理删除。', 409)
        if archive_action:
            raise PlanningCenterError('流程企划请前往「任务进度」暂停/恢复，或在完成后通过列表「归档项目」收纳。', 409)
        if rename:
            raise PlanningCenterError('流程企划名称创建后锁定。', 409)
        editable = s['state'] == 'content' or (s.get('unified') and s['state'] in ('internal', 'final'))
        if s['archived'] or not editable:
            raise PlanningCenterError('当前流程内容只读；任务暂停请先恢复，已完成任务须经审核重启后方可修改。', 409)
        return info

    def list_managed_projects(self, account):
        """Return unified-task-backed Planning Center projects for the Planning Center library (excluding paused tasks)."""
        r_db_path = self.data_dir / 'research.sqlite3'
        if not r_db_path.exists():
            return []
        owner = account['id']
        # Collect managed planning_center project workflow rows from research.sqlite3
        wf_map = {}
        conn = sqlite3.connect(f'file:{r_db_path}?mode=ro', uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wf_tasks'").fetchone():
                return []
            task_cols = {r[1] for r in conn.execute('PRAGMA table_info(wf_tasks)')}
            if 'engine' not in task_cols:
                return []
            has_pa = bool(conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wf_planning_archives'").fetchone())
            pa_expr = 'EXISTS(SELECT 1 FROM wf_planning_archives a WHERE a.project=s.project)' if has_pa else '0'
            rows = conn.execute(
                f'''SELECT s.*, t.round AS task_round, t.artifact AS task_artifact, t.link AS task_link, t.engine AS task_engine,
                       f.type AS product_type,
                       {pa_expr} AS library_archived,
                       (SELECT count(*) FROM wf_business_versions v WHERE v.project=s.project
                           AND (v.major<>s.major OR v.minor<>s.minor)) AS history_count
                    FROM wf_subjects s
                    JOIN wf_tasks t ON t.project=s.project
                    JOIN wf_flows f ON f.id=s.flow
                    WHERE s.owner=? AND s.kind='planning' AND t.engine='planning_center' AND s.archived=0 AND NOT EXISTS(SELECT 1 FROM dc_trash d WHERE d.project=s.project)''',
                (owner,),
            ).fetchall()
            for r in rows:
                d = dict(r)
                pid = d['project']
                from data_control_context import available
                try:available(conn,pid,PlanningCenterError)
                except PlanningCenterError as error:
                    if error.status==404:continue
                    raise
                rev = conn.execute(
                    """SELECT id FROM wf_reviews WHERE project=? AND major=? AND minor=? AND status<>'withdrawn'
                       ORDER BY created DESC, rowid DESC LIMIT 1""",
                    (pid, d['major'], d['minor']),
                ).fetchone()
                linked_pub = None
                if d['task_link']:
                    prow = conn.execute(
                        '''SELECT p.id, p.project, p.major, p.minor, p.created, f.name
                           FROM wf_publications p JOIN wf_subjects s2 ON s2.project=p.project
                           JOIN wf_flows f ON f.id=s2.flow
                           WHERE p.id=? AND s2.owner=?''',
                        (d['task_link'], owner),
                    ).fetchone()
                    if prow:
                        linked_pub = dict(prow)
                wf_summary = {
                    'project': pid,
                    'flow': d['flow'],
                    'owner': d['owner'],
                    'kind': d['kind'],
                    'major': d['major'],
                    'minor': d['minor'],
                    'state': d['state'],
                    'last_rejection': d['last_rejection'],
                    'revision': d['revision'],
                    'archived': d['archived'],
                    'updated': d['updated'],
                    'unified': True,
                    'round': d['task_round'],
                    'engine': d['task_engine'],
                    'version': f"V{d['major']}.{d['minor']}",
                    'entries': ['internal'] if d['state'] == 'content' and not d['archived'] else [],
                }
                wf_map[pid] = {
                    'workflow': wf_summary,
                    'task': {
                        'artifact': d['task_artifact'],
                        'link': d['task_link'],
                        'round': d['task_round'],
                        'engine': d['task_engine'],
                    },
                    'product_type': d['product_type'],
                    'review_id': rev['id'] if rev else None,
                    'history_count': d['history_count'],
                    'library_archived': int(d['library_archived'] or 0),
                    'linkedPublication': linked_pub,
                    'handoff': self._handoff_summary(conn, pid),
                    'wf_updated': d['updated'],
                }
        except sqlite3.Error:
            return []
        finally:
            conn.close()

        if not wf_map:
            return []

        with self.db() as db:
            placeholders = ','.join('?' for _ in wf_map)
            p_rows = db.execute(
                f'''SELECT p.*,
                       (SELECT count(*) FROM pc_sections s WHERE s.project_id=p.id AND s.enabled=1) AS enabledCount,
                       (SELECT count(*) FROM pc_sections s WHERE s.project_id=p.id) AS totalCount,
                       (SELECT count(*) FROM pc_exports e WHERE e.project_id=p.id) AS exportCount,
                       (SELECT max(e.created) FROM pc_exports e WHERE e.project_id=p.id) AS latestExportAt
                    FROM pc_projects p
                    WHERE p.owner=? AND p.deleted=0 AND p.id IN ({placeholders})''',
                (owner, *wf_map.keys()),
            ).fetchall()
            out = []
            for r in p_rows:
                d = dict(r)
                latest_exp = d.pop('latestExportAt', None) or ''
                d['customTheme'] = json.loads(d.pop('custom_theme_json') or '{}')
                wf = wf_map[d['id']]
                d['workflow'] = wf['workflow']
                d['task'] = wf['task']
                d['productType'] = wf['product_type']
                d['review_id'] = wf['review_id']
                d['history_count'] = wf['history_count']
                d['library_archived'] = wf['library_archived']
                d['linkedPublication'] = wf['linkedPublication']
                d['handoff'] = wf.get('handoff')
                if wf['linkedPublication']:
                    lp = wf['linkedPublication']
                    d['research_publication_id'] = lp['id']
                    d['research_project_name'] = f"{lp['name']} V{lp['major']}.{lp['minor']}"
                d['updated'] = max(d['updated'] or '', wf['wf_updated'] or '', latest_exp or '')
                out.append(d)
            out.sort(key=lambda item: (item['updated'] or '', item['id']), reverse=True)
            return out

    def list_projects(self, account, archived=False):
        with self.db() as db:
            rows = db.execute(
                '''SELECT p.*,
                   (SELECT count(*) FROM pc_sections s WHERE s.project_id=p.id AND s.enabled=1) AS enabledCount,
                   (SELECT count(*) FROM pc_sections s WHERE s.project_id=p.id) AS totalCount,
                   (SELECT count(*) FROM pc_exports e WHERE e.project_id=p.id) AS exportCount
                   FROM pc_projects p
                   WHERE p.owner=? AND p.deleted=0 AND p.archived=?
                   ORDER BY p.updated DESC''',
                (account['id'], 1 if archived else 0),
            ).fetchall()
            out = []
            for r in rows:
                from data_control_context import available
                if any(entry[1]=='workflow' for entry in db.execute('PRAGMA database_list')):
                    try:available(db,r['id'],PlanningCenterError,'workflow')
                    except PlanningCenterError as error:
                        if error.status==404:continue
                        raise
                d = dict(r)
                d['customTheme'] = json.loads(d.pop('custom_theme_json') or '{}')
                out.append(d)
            return out

    def _owned_project(self, db, account, pid):
        row = db.execute('SELECT * FROM pc_projects WHERE id=? AND owner=? AND deleted=0', (pid, account['id'])).fetchone()
        if not row:
            raise PlanningCenterError('企划项目不存在或无权访问。', 404)
        from data_control_context import available, TRANSACTION
        active = TRANSACTION.get()
        alias = 'main' if active is not None and active[1] is db else 'workflow'
        if alias == 'main' or any(r[1] == 'workflow' for r in db.execute('PRAGMA database_list')):
            available(db,pid,PlanningCenterError,alias)
        return row

    def _section_dict(self, row):
        d = dict(row)
        d['enabled'] = bool(d['enabled'])
        d['aiFieldSchema'] = json.loads(d.pop('ai_field_schema_json') or '[]')
        d['slots'] = json.loads(d.pop('slots_json') or '{}')
        d['table'] = json.loads(d.pop('table_json') or '{}')
        d['richContent'] = json.loads(d.pop('rich_content_json') or '{}')
        d['contentModel'] = json.loads(d.pop('content_model_json', '{}') or '{}')
        d['layoutLocked'] = bool(d.pop('layout_locked', 0))
        d['chromeMode'] = d.pop('chrome_mode', 'auto') or 'auto'
        d['backgroundOverrideId'] = d.pop('background_override_id', '') or ''
        d['headerOverrideId'] = d.pop('header_override_id', '') or ''
        return d

    @staticmethod
    def _is_frame_layout_row(row):
        lt = str(row['layout_type'] or '').strip().lower()
        zn = str(row['zone'] if 'zone' in row.keys() else '').strip().lower()
        if zn in ('cover', 'toc', 'divider', 'ending'):
            return True
        if lt.startswith('cover') or lt in ('toc', 'divider', 'ending'):
            return True
        try:
            recs = json.loads(row['recommended_sections_json'] or '[]')
        except Exception:
            recs = []
        if recs and all(
            r in ('cover', 'toc', 'ending', 'divider') or str(r).startswith('divider-')
            for r in recs
        ):
            return True
        return False

    @staticmethod
    def _derive_divider_meta(sec_chapter, sec_code, sec_title, all_sections=None):
        """Derive canonical chapter number, Chinese badge, title, English subtitle, default intro & chapter agenda items."""
        ch_raw = str(sec_chapter or '').strip()
        code_raw = str(sec_code or '').strip()
        title_raw = str(sec_title or '').strip()

        num_match = re.match(r'^(\d{1,2})\s+(.+)$', ch_raw)
        if num_match:
            num = num_match.group(1).zfill(2)
            ch_title = num_match.group(2).strip()
        else:
            code_match = re.match(r'^divider-(\d{1,2})', code_raw)
            num = code_match.group(1).zfill(2) if code_match else '01'
            ch_title = re.sub(r'^过渡页\s*[—\-·:]\s*(\d{1,2}\s*)?', '', title_raw).strip() or ch_raw or '章节概述'

        cn_map = {
            '01': '第一章', '02': '第二章', '03': '第三章', '04': '第四章', '05': '第五章',
            '06': '第六章', '07': '第七章', '08': '第八章', '09': '第九章', '10': '第十章',
            '11': '第十一章', '12': '第十二章',
        }
        cn_badge = cn_map.get(num, f'第{int(num)}章' if num.isdigit() else '章节篇')

        en_map = {
            '01': ('PROJECT OVERVIEW', '明确项目背景、核心定位与增量价值，奠定整份企划方案的战略基线。'),
            '02': ('POLICY ANALYSIS', '梳理积极政策驱动与合规限制要求，明确市场窗口期与准入门槛。'),
            '03': ('INDUSTRY RESEARCH', '洞察行业趋势、市场规模、客户需求与竞争格局，找准差异化切入点。'),
            '04': ('PRODUCT COMPETITIVENESS', '围绕十二大产品竞争力维度系统拆解架构、功能、性能、体验与成本优势。'),
            '05': ('MARKETING TARGETS', '明确年度销售目标、核心渠道策略与推广打法，确保商业化落地闭环。'),
            '06': ('DEVELOPMENT PLAN', '量化研发总成本、投入产出比、人力周期与关键里程碑，保障项目高效交付。'),
        }
        en_title, default_sub = en_map.get(num, ('CHAPTER SECTION', f'围绕「{ch_title}」核心议题展开系统分析与关键结论汇报。'))

        agenda_items = []
        if all_sections:
            idx = 1
            for s in all_sections:
                s_ch = str(s.get('chapter') or '').strip()
                s_code = str(s.get('code') or '').strip()
                s_lt = str(s.get('layout_type') or '').strip()
                if s_ch != ch_raw:
                    continue
                if s_lt == 'divider' or s_code.startswith('divider-'):
                    continue
                if not s.get('enabled', True):
                    continue
                s_title = str(s.get('title') or '').strip()
                if not s_title:
                    continue
                s_guide = str(s.get('guidance') or '').strip()
                short_desc = (s_guide[:42] + '…') if len(s_guide) > 42 else s_guide
                agenda_items.append({
                    'title': f'{str(idx).zfill(2)} · {s_title}',
                    'desc': short_desc or f'围绕「{s_title}」展开核心分析与结论阐述',
                    'iconId': 'target-goal' if idx % 2 == 1 else 'layers-arch',
                    'tone': 'accent1' if idx % 2 == 1 else 'accent2',
                })
                idx += 1
                if idx > 8:
                    break
        if not agenda_items:
            agenda_items = [
                {'title': f'01 · {ch_title}核心背景', 'desc': '明确本章关键业务背景与分析口径', 'iconId': 'target-goal', 'tone': 'accent1'},
                {'title': f'02 · {ch_title}关键结论', 'desc': '输出核心判断、数据佐证与行动建议', 'iconId': 'layers-arch', 'tone': 'accent2'},
            ]

        return {
            'num': num,
            'cnBadge': cn_badge,
            'title': ch_title,
            'en': en_title,
            'tag': f'PRODUCT PLANNING\n// {en_title}',
            'sub': default_sub,
            'agendaItems': agenda_items,
        }

    @classmethod
    def _apply_divider_auto_blocks(cls, sec, cm, all_sections=None):
        """Non-destructively inject chapter-derived defaults into divider blocks when user has not explicitly overridden them."""
        meta = cls._derive_divider_meta(sec.get('chapter'), sec.get('code'), sec.get('title'), all_sections)
        out = copy.deepcopy(cm) if isinstance(cm, dict) else {}
        blocks = dict(out.get('blocks') or {})
        defaults_map = {
            'p04_num': {'text': meta['num']},
            'div_num': {'text': meta['num']},
            'p04_pill': {'text': meta['cnBadge']},
            'div_pill': {'text': meta['cnBadge']},
            'p04_title': {'text': meta['title']},
            'div_title': {'text': meta['title']},
            'p04_en': {'text': meta['en']},
            'div_en': {'text': meta['en']},
            'p04_tag': {'text': meta['tag']},
            'div_tag': {'text': f"CHAPTER // {meta['en']}"},
            'p04_sub': {'text': meta['sub']},
            'div_sub': {'text': meta['sub']},
            'div_agenda_list': {'items': meta['agendaItems']},
        }
        for nid, val in defaults_map.items():
            cur = blocks.get(nid)
            if not isinstance(cur, dict) or (not cur.get('text') and not cur.get('items') and not cur.get('runs')):
                blocks[nid] = val
        out['blocks'] = blocks
        return out

    def _pick_default_layout_id(self, db, account, sec_code, layout_type=''):
        """Auto-bind a section to the pinned default or best active elastic layout bound to sec_code (cover/toc/divider/ending bind only when explicitly matched)."""
        is_cover = sec_code == 'cover' or str(layout_type or '').startswith('cover')
        is_divider = layout_type == 'divider' or str(sec_code or '').startswith('divider-')
        is_frame_page = is_cover or is_divider or sec_code in ('toc', 'ending') or layout_type in ('toc', 'ending')
        rows = db.execute(
            "SELECT * FROM pc_style_layouts WHERE status='active' AND enabled=1 AND smart_spec_json!='' ORDER BY position ASC, created ASC"
        ).fetchall()
        readable = [r for r in rows if self._can_read_layout(r, account)]
        readable_ids = {r['id'] for r in readable}
        pinned = self.get_section_defaults(account, db=db).get(sec_code)
        if pinned and pinned in readable_ids:
            return pinned
        custom_order = self.get_section_orders(account, db=db).get(sec_code, [])
        for lid in custom_order:
            if lid in readable_ids:
                return lid
        # Prefer custom/user-uploaded layouts over system builtins when both are bound
        readable_sorted = sorted(readable, key=lambda r: 1 if str(r['id']).startswith(('builtin-', 'smart-')) else 0)
        for r in readable_sorted:
            try:
                recs = json.loads(r['recommended_sections_json'] or '[]')
            except Exception:
                recs = []
            if (sec_code and sec_code in recs) or (
                is_divider and ('divider' in recs or str(r['layout_type'] or '') == 'divider')
            ) or (
                is_cover and str(r['layout_type'] or '').startswith('cover')
            ):
                return r['id']
        if is_frame_page:
            return ''
        body_candidates = [r for r in readable_sorted if not self._is_frame_layout_row(r)]
        if not body_candidates:
            body_candidates = readable_sorted
        if layout_type in ('data-table', 'table-single', 'chart-kpi'):
            for r in body_candidates:
                if r['structure_kind'] == 'table':
                    return r['id']
        if layout_type:
            for r in body_candidates:
                if str(r['layout_type'] or '') == layout_type:
                    return r['id']
        return body_candidates[0]['id'] if body_candidates else ''

    def get_dynamic_section_catalog(self):
        with self.db() as db:
            return build_dynamic_section_catalog(db)

    def resolve_project_seed(self, account, body):
        """Resolve directory template, theme pack, and initial section rows (read-only) for atomic project creation."""
        template_id = body.get('templateId')
        preset_arg = body.get('preset')
        theme_pack_id = str(body.get('themePackId') or 'builtin-tech-blue')
        with self.db() as db:
            try:
                resolved = resolve_directory_template_for_project(db, template_id=template_id, preset=preset_arg)
            except PlanningDirectoryTemplateError as err:
                raise PlanningCenterError(str(err), err.status) from None
            sections = resolved['sections']
            t_row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (theme_pack_id,)).fetchone()
            if not t_row or not self._can_read_pack(t_row, account):
                theme_pack_id = 'builtin-tech-blue'
            prepared = []
            for idx, sec in enumerate(sections):
                sid = new_id()
                tbl = copy.deepcopy(sec.get('defaultTable') or {})
                rich = empty_tiptap(sec.get('guidance', ''))
                explicit_lid = str(sec.get('defaultLayoutId') or '').strip()
                default_lid = ''
                if explicit_lid:
                    l_row = db.execute(
                        "SELECT * FROM pc_style_layouts WHERE id=? AND status='active' AND enabled=1 AND smart_spec_json!=''",
                        (explicit_lid,),
                    ).fetchone()
                    if l_row and self._can_read_layout(l_row, account):
                        default_lid = explicit_lid
                if not default_lid:
                    default_lid = self._pick_default_layout_id(db, account, sec['code'], sec.get('layoutType', ''))
                init_cm = {}
                if sec.get('layoutType') == 'divider' or str(sec.get('code', '')).startswith('divider-'):
                    init_cm = self._apply_divider_auto_blocks(
                        {'chapter': sec['chapter'], 'code': sec['code'], 'title': sec['title']},
                        {},
                        sections,
                    )
                prepared.append({
                    'id': sid,
                    'chapter': sec['chapter'],
                    'code': sec['code'],
                    'title': sec['title'],
                    'position': idx,
                    'enabled': 1 if sec.get('enabled', True) else 0,
                    'editor_mode': sec.get('editorMode', 'rich'),
                    'layout_type': sec.get('layoutType', 'hero-summary'),
                    'layout_id': default_lid,
                    'guidance': sec.get('guidance', ''),
                    'ai_field_schema_json': encode_json(sec.get('aiFieldSchema', [])),
                    'table_json': encode_json(tbl),
                    'rich_content_json': encode_json(rich),
                    'content_model_json': encode_json(init_cm),
                })
        return {'resolved': resolved, 'theme_pack_id': theme_pack_id, 'sections': prepared}

    def create_project(self, account, body):
        name = str(body.get('name', '')).strip()
        if not 1 <= len(name) <= 120:
            raise PlanningCenterError('请填写 1~120 字以内的企划名称。', 422)
        research_id = str(body.get('researchProjectId') or '').strip()
        research_name = ''
        if research_id:
            research_name = self._verify_research_owner(account['id'], research_id)

        seed = self.resolve_project_seed(account, body)
        resolved = seed['resolved']
        theme_pack_id = seed['theme_pack_id']
        pid = new_id()
        now = stamp()

        with self.db() as db:
            db.execute(
                '''INSERT INTO pc_projects(id,owner,name,preset,template_id,template_name,template_version,
                   research_project_id,research_project_name,research_publication_id,has_user_edits,
                   theme_pack_id,custom_theme_json,created,updated)
                   VALUES(?,?,?,?,?,?,?,?,?,?,'0',?,'{}',?,?)''',
                (
                    pid, account['id'], name, resolved['preset'],
                    resolved['template_id'], resolved['template_name'], resolved['template_version'],
                    research_id, research_name, '', theme_pack_id, now, now,
                ),
            )
            for sec in seed['sections']:
                db.execute(
                    '''INSERT INTO pc_sections(id,project_id,chapter,code,title,position,enabled,editor_mode,layout_type,
                       layout_id,guidance,ai_field_schema_json,slots_json,table_json,rich_content_json,content_model_json,revision,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,0,?)''',
                    (
                        sec['id'], pid, sec['chapter'], sec['code'], sec['title'], sec['position'],
                        sec['enabled'], sec['editor_mode'], sec['layout_type'], sec['layout_id'], sec['guidance'],
                        sec['ai_field_schema_json'], '{}', sec['table_json'], sec['rich_content_json'],
                        sec['content_model_json'], now,
                    ),
                )
        return self.get_project(account, pid)

    def get_project(self, account, pid):
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            d = dict(p)
            d['customTheme'] = json.loads(d.pop('custom_theme_json') or '{}')
            s_rows = db.execute('SELECT * FROM pc_sections WHERE project_id=? ORDER BY position ASC', (pid,)).fetchall()
            d['sections'] = [self._section_dict(r) for r in s_rows]
            e_rows = db.execute('SELECT id,kind,filename,theme_name,slide_count,size_bytes,note,created FROM pc_exports WHERE project_id=? ORDER BY created DESC LIMIT 30', (pid,)).fetchall()
            d['exports'] = [dict(r) for r in e_rows]
        wf_info = self._workflow_info(account['id'], pid)
        if wf_info:
            d['workflow'] = wf_info['workflow']
            d['task'] = wf_info['task']
            d['review_id'] = wf_info['review_id']
            d['history_count'] = wf_info['history_count']
            d['library_archived'] = wf_info['library_archived']
            d['linkedPublication'] = wf_info['linkedPublication']
            d['handoff'] = wf_info.get('handoff')
            if wf_info['linkedPublication']:
                lp = wf_info['linkedPublication']
                d['research_publication_id'] = lp['id']
                d['research_project_name'] = f"{lp['name']} V{lp['major']}.{lp['minor']}"
        return d

    @serialized_workflow
    def manage_project(self, account, pid, body):
        action = str(body.get('action', ''))
        if action == 'delete':
            self._workflow_guard(account['id'], pid, deletion=True)
        elif action in ('archive', 'unarchive'):
            self._workflow_guard(account['id'], pid, archive_action=True)
        else:
            self._workflow_guard(account['id'], pid)
        if action == 'delete':
            from reviews import Reviews
            from data_control_context import move_to_trash
            with Reviews(self.data_dir).db() as db:
                p=self._owned_project(db,account,pid)
                if 'revision' in body and body['revision']!=p['revision']:
                    raise PlanningCenterError('项目已被更新，请刷新后重试。',409)
                move_to_trash(db,pid,account['id'],'用户删除独立企划','planning_center')
                db.execute('UPDATE pc_projects SET revision=revision+1,updated=? WHERE id=?',(stamp(),pid))
            return {'deleted':True,'recycled':True}
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            if 'revision' in body and body['revision'] != p['revision']:
                raise PlanningCenterError('项目已被更新，请刷新后重试。', 409)
            now = stamp()
            if action == 'update':
                name = str(body.get('name', p['name'])).strip()
                if not 1 <= len(name) <= 120:
                    raise PlanningCenterError('项目名称须为 1~120 字。', 422)
                if name != p['name']:
                    self._workflow_guard(account['id'], pid, rename=True)
                theme_pack_id = str(body.get('themePackId', p['theme_pack_id']))
                t_row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (theme_pack_id,)).fetchone()
                if not t_row or not self._can_read_pack(t_row, account):
                    raise PlanningCenterError('所选配色素材包不可用。', 422)
                research_id = str(body.get('researchProjectId', p['research_project_id']) or '').strip()
                research_name = p['research_project_name']
                if research_id != p['research_project_id']:
                    research_name = self._verify_research_owner(account['id'], research_id) if research_id else ''
                bg_id = str(body.get('backgroundId', p['background_id'] if 'background_id' in p.keys() else '') or '').strip()
                if bg_id:
                    b_row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=? AND kind="background"', (bg_id,)).fetchone()
                    if not b_row or not self._can_read_chrome(b_row, account):
                        raise PlanningCenterError('所选页面背景不可用。', 422)
                hdr_id = str(body.get('headerId', p['header_id'] if 'header_id' in p.keys() else '') or '').strip()
                if hdr_id:
                    h_row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=? AND kind="header"', (hdr_id,)).fetchone()
                    if not h_row or not self._can_read_chrome(h_row, account):
                        raise PlanningCenterError('所选顶部标题区不可用。', 422)
                db.execute(
                    '''UPDATE pc_projects SET name=?,theme_pack_id=?,research_project_id=?,research_project_name=?,
                       background_id=?,header_id=?,revision=revision+1,updated=? WHERE id=?''',
                    (name, theme_pack_id, research_id, research_name, bg_id, hdr_id, now, pid),
                )
            elif action == 'archive':
                db.execute('UPDATE pc_projects SET archived=1,revision=revision+1,updated=? WHERE id=?', (now, pid))
            elif action == 'unarchive':
                db.execute('UPDATE pc_projects SET archived=0,revision=revision+1,updated=? WHERE id=?', (now, pid))
            else:
                raise PlanningCenterError('不支持的项目操作。', 422)
        return self.get_project(account, pid)

    @serialized_workflow
    def mutate_sections(self, account, pid, body):
        self._workflow_guard(account['id'], pid)
        extra_resp = {}
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            if p['archived'] and not authorized(pid):
                raise PlanningCenterError('已归档项目为只读，请先恢复后再编辑。', 409)
            action = str(body.get('action', ''))
            now = stamp()
            if action == 'create':
                cnt = db.execute('SELECT count(*) FROM pc_sections WHERE project_id=?', (pid,)).fetchone()[0]
                if cnt >= MAX_SECTIONS:
                    raise PlanningCenterError(f'单个企划最多包含 {MAX_SECTIONS} 个板块。', 422)
                title = str(body.get('title', '新增企划页')).strip()[:80] or '新增企划页'
                chapter = str(body.get('chapter', '04 产品竞争力')).strip()[:40] or '04 产品竞争力'
                layout_type = str(body.get('layoutType') or '').strip()[:40]
                mode = body.get('editorMode', 'rich')
                if mode not in ('rich', 'table', 'slots'):
                    mode = 'slots' if layout_type == 'divider' else 'rich'
                if not layout_type:
                    layout_type = 'table-single' if mode == 'table' else 'hero-summary'
                sid = new_id()

                # Code: support restoring/cloning a canonical V4.0 code when requested
                req_code = str(body.get('code') or '').strip()[:40]
                existing_codes = {
                    r['code']
                    for r in db.execute('SELECT code FROM pc_sections WHERE project_id=?', (pid,)).fetchall()
                }
                if req_code:
                    if req_code not in existing_codes:
                        sec_code = req_code
                    else:
                        sec_code = f'{req_code}-{sid[:4]}'
                elif layout_type == 'divider':
                    num_m = re.match(r'^(\d{1,2})\b', chapter)
                    base_div = f"divider-{num_m.group(1).zfill(2)}" if num_m else f'divider-{sid[:4]}'
                    sec_code = base_div if base_div not in existing_codes else f'{base_div}-{sid[:4]}'
                else:
                    sec_code = f'custom-{sid[:6]}'

                # Layout binding: respect explicit layoutId if valid, otherwise pick best non-frame default
                req_lid = str(body.get('layoutId') or '').strip()
                chosen_lid = ''
                if req_lid:
                    lrow = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (req_lid,)).fetchone()
                    if lrow and self._can_read_layout(lrow, account):
                        chosen_lid = lrow['id']
                        if not body.get('layoutType') and lrow['layout_type']:
                            layout_type = str(lrow['layout_type'])
                if not chosen_lid:
                    chosen_lid = self._pick_default_layout_id(db, account, sec_code, layout_type)

                # Smart insertion position: inside target chapter (start for divider, end for body)
                insert_strategy = str(body.get('insertStrategy') or ('chapter_start' if layout_type == 'divider' else 'chapter_end'))
                all_pos_rows = db.execute(
                    'SELECT id, chapter, code, position FROM pc_sections WHERE project_id=? ORDER BY position ASC',
                    (pid,),
                ).fetchall()
                same_ch = [r for r in all_pos_rows if str(r['chapter'] or '').strip() == chapter]
                if same_ch and insert_strategy == 'chapter_start':
                    insert_pos = int(same_ch[0]['position'])
                elif same_ch and insert_strategy != 'end':
                    insert_pos = int(same_ch[-1]['position']) + 1
                else:
                    # New chapter: place right before 07 卷尾 / ending if present
                    ending_row = next(
                        (r for r in all_pos_rows if r['code'] == 'ending' or str(r['chapter'] or '').startswith('07')),
                        None,
                    )
                    if ending_row and insert_strategy != 'end':
                        insert_pos = int(ending_row['position'])
                    else:
                        insert_pos = (int(all_pos_rows[-1]['position']) + 1) if all_pos_rows else 0

                db.execute(
                    'UPDATE pc_sections SET position=position+1 WHERE project_id=? AND position>=?',
                    (pid, insert_pos),
                )

                guidance = str(body.get('guidance') or '').strip()[:300]
                raw_tbl = body.get('defaultTable')
                default_tbl = raw_tbl if isinstance(raw_tbl, dict) else ({'headers': ['项目', '说明', '指标'], 'rows': [['', '', '']]} if mode == 'table' else {})
                init_cm = {}
                if layout_type == 'divider' or sec_code.startswith('divider-'):
                    sec_rows_now = [dict(r) for r in db.execute('SELECT * FROM pc_sections WHERE project_id=? ORDER BY position ASC', (pid,)).fetchall()]
                    init_cm = self._apply_divider_auto_blocks(
                        {'chapter': chapter, 'code': sec_code, 'title': title},
                        {},
                        sec_rows_now,
                    )

                db.execute(
                    '''INSERT INTO pc_sections(id,project_id,chapter,code,title,position,enabled,editor_mode,layout_type,
                       layout_id,guidance,ai_field_schema_json,slots_json,table_json,rich_content_json,content_model_json,revision,updated)
                       VALUES(?,?,?,?,?,?,1,?,?,?,?, '[]', '{}', ?, ?, ?, 0, ?)''',
                    (sid, pid, chapter, sec_code, title, insert_pos, mode, layout_type,
                     chosen_lid, guidance, encode_json(default_tbl), encode_json(empty_tiptap(guidance)), encode_json(init_cm), now),
                )
                extra_resp['createdSectionId'] = sid
            elif action == 'duplicate':
                src_id = str(body.get('sectionId', ''))
                src = db.execute('SELECT * FROM pc_sections WHERE id=? AND project_id=?', (src_id, pid)).fetchone()
                if not src:
                    raise PlanningCenterError('原板块不存在。', 404)
                sid = new_id()
                db.execute('UPDATE pc_sections SET position=position+1 WHERE project_id=? AND position>?', (pid, src['position']))
                db.execute(
                    '''INSERT INTO pc_sections(id,project_id,chapter,code,title,position,enabled,editor_mode,layout_type,
                       layout_id,guidance,ai_field_schema_json,slots_json,table_json,rich_content_json,content_model_json,
                       layout_locked,background_override_id,header_override_id,revision,updated)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)''',
                    (sid, pid, src['chapter'], src['code'] + '-copy', (src['title'] + '（副本）')[:80], src['position'] + 1,
                     src['enabled'], src['editor_mode'], src['layout_type'], src['layout_id'], src['guidance'],
                     src['ai_field_schema_json'], src['slots_json'], src['table_json'], src['rich_content_json'],
                     src['content_model_json'] or '{}', src['layout_locked'] or 0,
                     src['background_override_id'] or '', src['header_override_id'] or '', now),
                )
                extra_resp['createdSectionId'] = sid
            elif action == 'delete':
                sid = str(body.get('sectionId', ''))
                row = db.execute('SELECT * FROM pc_sections WHERE id=? AND project_id=?', (sid, pid)).fetchone()
                if row:
                    extra_resp['deletedSections'] = [dict(row)]
                    db.execute('DELETE FROM pc_sections WHERE id=? AND project_id=?', (sid, pid))
            elif action == 'batch_delete':
                raw_ids = body.get('sectionIds')
                if not isinstance(raw_ids, list) or not raw_ids:
                    raise PlanningCenterError('请选择要删减的页面。', 422)
                clean_ids = [str(x).strip() for x in raw_ids if str(x).strip()]
                placeholders = ','.join('?' for _ in clean_ids)
                rows = db.execute(
                    f'SELECT * FROM pc_sections WHERE project_id=? AND id IN ({placeholders}) ORDER BY position ASC',
                    [pid] + clean_ids,
                ).fetchall()
                extra_resp['deletedSections'] = [dict(r) for r in rows]
                if rows:
                    db.execute(
                        f'DELETE FROM pc_sections WHERE project_id=? AND id IN ({placeholders})',
                        [pid] + clean_ids,
                    )
            elif action == 'restore':
                snaps = body.get('sections')
                if not isinstance(snaps, list) or not snaps:
                    raise PlanningCenterError('无可恢复的页面快照。', 422)
                restored_ids = []
                for snap in sorted(snaps, key=lambda x: int(x.get('position') or 0)):
                    if not isinstance(snap, dict):
                        continue
                    orig_id = str(snap.get('id') or '').strip() or new_id()
                    exists = db.execute('SELECT 1 FROM pc_sections WHERE id=?', (orig_id,)).fetchone()
                    sid = new_id() if exists else orig_id
                    pos = max(0, int(snap.get('position') or 0))
                    db.execute('UPDATE pc_sections SET position=position+1 WHERE project_id=? AND position>=?', (pid, pos))
                    db.execute(
                        '''INSERT INTO pc_sections(id,project_id,chapter,code,title,position,enabled,editor_mode,layout_type,
                           layout_id,guidance,ai_field_schema_json,slots_json,table_json,rich_content_json,content_model_json,
                           layout_locked,background_override_id,header_override_id,revision,updated)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)''',
                        (
                            sid, pid,
                            str(snap.get('chapter') or '04 产品竞争力')[:40],
                            str(snap.get('code') or f'custom-{sid[:6]}')[:40],
                            str(snap.get('title') or '恢复的页面')[:80],
                            pos,
                            1 if snap.get('enabled', 1) else 0,
                            str(snap.get('editor_mode') or 'rich'),
                            str(snap.get('layout_type') or 'hero-summary'),
                            str(snap.get('layout_id') or ''),
                            str(snap.get('guidance') or ''),
                            str(snap.get('ai_field_schema_json') or '[]'),
                            str(snap.get('slots_json') or '{}'),
                            str(snap.get('table_json') or '{}'),
                            str(snap.get('rich_content_json') or encode_json(empty_tiptap())),
                            str(snap.get('content_model_json') or '{}'),
                            1 if snap.get('layout_locked') else 0,
                            str(snap.get('background_override_id') or ''),
                            str(snap.get('header_override_id') or ''),
                            now,
                        ),
                    )
                    restored_ids.append(sid)
                extra_resp['restoredSectionIds'] = restored_ids
            elif action == 'sync_divider_layout':
                lid = str(body.get('layoutId') or '').strip()
                if lid:
                    lrow = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                    if not lrow or not self._can_read_layout(lrow, account):
                        raise PlanningCenterError('所选过渡页版式不存在或无权访问。', 404)
                div_rows = db.execute(
                    "SELECT id FROM pc_sections WHERE project_id=? AND (layout_type='divider' OR code LIKE 'divider-%')",
                    (pid,),
                ).fetchall()
                for dr in div_rows:
                    db.execute('UPDATE pc_sections SET layout_id=?, updated=? WHERE id=?', (lid, now, dr['id']))
                extra_resp['syncedDividerCount'] = len(div_rows)
            elif action == 'reorder':
                order = body.get('order')
                actual = [r['id'] for r in db.execute(
                    'SELECT id FROM pc_sections WHERE project_id=? ORDER BY position ASC, id ASC', (pid,)
                ).fetchall()]
                if not isinstance(order, list) or any(not isinstance(sid, str) for sid in order):
                    raise PlanningCenterError('排序列表无效。', 422)
                base_order = body.get('baseOrder')
                if base_order is not None and base_order != actual:
                    raise PlanningCenterError('目录已在其他窗口更新，请刷新后再调整顺序。', 409)
                if len(order) != len(actual) or set(order) != set(actual):
                    raise PlanningCenterError('排序列表须包含项目全部页面，且各页只出现一次。', 422)
                for idx, sid in enumerate(order):
                    db.execute('UPDATE pc_sections SET position=? WHERE id=? AND project_id=?', (idx, str(sid), pid))
            elif action == 'batch_toggle':
                enabled_ids = set(str(x) for x in (body.get('enabledIds') or []))
                rows = db.execute('SELECT id FROM pc_sections WHERE project_id=?', (pid,)).fetchall()
                for r in rows:
                    db.execute('UPDATE pc_sections SET enabled=? WHERE id=?', (1 if r['id'] in enabled_ids else 0, r['id']))
            else:
                raise PlanningCenterError('不支持的板块目录操作。', 422)
            db.execute('UPDATE pc_projects SET updated=?, has_user_edits=1 WHERE id=?', (now, pid))
        out = self.get_project(account, pid)
        out.update(extra_resp)
        return out

    @serialized_workflow
    def save_section(self, account, pid, sid, body):
        self._workflow_guard(account['id'], pid)
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            if p['archived'] and not authorized(pid):
                raise PlanningCenterError('已归档项目为只读，请先恢复后再编辑。', 409)
            row = db.execute('SELECT * FROM pc_sections WHERE id=? AND project_id=?', (sid, pid)).fetchone()
            if not row:
                raise PlanningCenterError('企划板块不存在。', 404)
            if 'revision' in body and body['revision'] != row['revision']:
                raise PlanningCenterError('当前板块已在另一窗口更新，请刷新核对后再保存。', 409)

            title = str(body.get('title', row['title'])).strip()[:80] or row['title']
            enabled = 1 if body.get('enabled', bool(row['enabled'])) else 0
            editor_mode = str(body.get('editorMode', row['editor_mode']))
            if editor_mode not in ('rich', 'table', 'slots'):
                editor_mode = row['editor_mode']
            layout_id = str(body.get('layoutId', row['layout_id']) or '')
            if layout_id:
                lrow = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone()
                if not lrow or not self._can_read_layout(lrow, account):
                    raise PlanningCenterError('所选版式母版不存在或无权访问。', 404)

            slots_json = encode_json(body['slots']) if isinstance(body.get('slots'), dict) else row['slots_json']
            table_json = encode_json(body['table']) if isinstance(body.get('table'), dict) else row['table_json']
            rich_json = encode_json(body['richContent']) if isinstance(body.get('richContent'), dict) else row['rich_content_json']
            cm_existing = row['content_model_json'] if 'content_model_json' in row.keys() else '{}'
            cm_json = encode_json(body['contentModel']) if isinstance(body.get('contentModel'), dict) else cm_existing
            locked_existing = int(row['layout_locked']) if 'layout_locked' in row.keys() else 0
            layout_locked = (1 if body['layoutLocked'] else 0) if 'layoutLocked' in body else locked_existing
            chrome_existing = row['chrome_mode'] if 'chrome_mode' in row.keys() else 'auto'
            chrome_mode = str(body.get('chromeMode', chrome_existing) or 'auto')
            if chrome_mode not in ('auto', 'apply', 'none'):
                chrome_mode = chrome_existing
            bg_ov_existing = row['background_override_id'] if 'background_override_id' in row.keys() else ''
            hdr_ov_existing = row['header_override_id'] if 'header_override_id' in row.keys() else ''
            bg_ov = str(body.get('backgroundOverrideId', bg_ov_existing) or '').strip()
            hdr_ov = str(body.get('headerOverrideId', hdr_ov_existing) or '').strip()
            now = stamp()

            db.execute(
                '''UPDATE pc_sections SET title=?,enabled=?,editor_mode=?,layout_id=?,slots_json=?,table_json=?,
                   rich_content_json=?,content_model_json=?,layout_locked=?,chrome_mode=?,
                   background_override_id=?,header_override_id=?,revision=revision+1,updated=? WHERE id=?''',
                (title, enabled, editor_mode, layout_id, slots_json, table_json, rich_json, cm_json, layout_locked,
                 chrome_mode, bg_ov, hdr_ov, now, sid),
            )
            db.execute('UPDATE pc_projects SET updated=?, has_user_edits=1 WHERE id=?', (now, pid))
            updated = db.execute('SELECT * FROM pc_sections WHERE id=?', (sid,)).fetchone()
            return self._section_dict(updated)

    def convert_section_to_freeform(self, account, pid, sid):
        """Freeze a Smart Adaptive slide into a standalone 1-slide editable .pptx layout bound ONLY to this section."""
        self._workflow_guard(account['id'], pid)
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            if p['archived'] and not authorized(pid):
                raise PlanningCenterError('已归档项目为只读，无法转换。', 409)
            srow = db.execute('SELECT * FROM pc_sections WHERE id=? AND project_id=?', (sid, pid)).fetchone()
            if not srow:
                raise PlanningCenterError('企划板块不存在。', 404)
            sec = self._section_dict(srow)
            layout_id = sec.get('layout_id') or ''
            lrow = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (layout_id,)).fetchone() if layout_id else None
            raw_smart = (lrow['smart_spec_json'] if (lrow and 'smart_spec_json' in lrow.keys()) else '') or ''
            if not raw_smart:
                raise PlanningCenterError('当前页面未绑定智能自适应版式。', 422)
            smart_spec = json.loads(raw_smart)

            t_row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (p['theme_pack_id'] or 'builtin-tech-blue',)).fetchone()
            if not t_row:
                t_row = db.execute('SELECT * FROM pc_style_packs WHERE id="builtin-tech-blue"').fetchone()
            theme_data = json.loads(t_row['theme_json']) if t_row else {}
            ooxml_colors = theme_data.get('ooxmlColors') or DEFAULT_THEME_COLORS

            cm = sec.get('contentModel') or {}
            cm_images = cm.get('images') or {}
            resolved_imgs = {}
            for img_k in ('photo', 'hero', 'image_1'):
                ref = cm_images.get(img_k)
                if isinstance(ref, dict) and ref.get('mediaId') and re.fullmatch(r'[a-f0-9]{32}', str(ref['mediaId'])):
                    mdir = self.assets_dir / 'project-media' / pid
                    for ext in ('png', 'jpg'):
                        fp = mdir / f"{ref['mediaId']}.{ext}"
                        if fp.is_file():
                            resolved_imgs['photo'] = {'bytes': fp.read_bytes(), 'ext': ext}
                            break
                if 'photo' in resolved_imgs:
                    break

            tbl_data = sec.get('table') or {}
            slide_spec = {
                'kind': 'smart',
                'smartSpec': smart_spec,
                'chapter': sec['chapter'].split()[0] if sec['chapter'] else '01',
                'title': sec['title'],
                'subtitle': (sec.get('guidance') or '')[:90],
                'contentModel': cm,
                'images': resolved_imgs,
                'footer': '',
                'chrome': {'header': {'skipBuiltin': True}},  # reserve 0~15% top zone cleanly for global header!
            }
            if tbl_data.get('headers'):
                slide_spec['table'] = {'headers': tbl_data.get('headers', []), 'rows': tbl_data.get('rows', [])}

            slide_pptx, _ = compose_presentation(
                {'title': sec['title'], 'footer': '', 'slides': [slide_spec]},
                theme_colors=ooxml_colors,
            )
            unpacked = inspect_and_unpack(slide_pptx, strip_embedded_fonts=True, wash_colors=False)
            lay0 = dict(unpacked['layouts'][0])
            lay0['zone'] = 'body'
            new_lay = self._insert_standalone_layout(
                db, account, 'personal', f"{sec['title']} · 自由精调版",
                'smart-freeform.pptx', unpacked['cleanedPptx'], lay0,
                unpacked.get('washMap') or {}, 0, [sec['code']],
                layout_type=sec.get('layout_type') or 'hero-summary',
            )
            now = stamp()
            db.execute('UPDATE pc_style_layouts SET status="active",enabled=1,updated=? WHERE id=?', (now, new_lay['id']))
            db.execute(
                'UPDATE pc_sections SET layout_id=?,editor_mode="slots",revision=revision+1,updated=? WHERE id=?',
                (new_lay['id'], now, sid),
            )
            db.execute('UPDATE pc_projects SET updated=? WHERE id=?', (now, pid))
            updated_sec = self._section_dict(db.execute('SELECT * FROM pc_sections WHERE id=?', (sid,)).fetchone())
            updated_lay = self._fetch_layout(db, account, new_lay['id'])
            return {'section': updated_sec, 'layout': updated_lay}

    def split_section_continuation(self, account, pid, sid, body=None):
        """Split an overloaded slide into current slide + continuation slide with the exact same layout."""
        self._workflow_guard(account['id'], pid)
        body = body or {}
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            if p['archived'] and not authorized(pid):
                raise PlanningCenterError('已归档项目为只读，无法拆分续页。', 409)
            cnt = db.execute('SELECT count(*) FROM pc_sections WHERE project_id=?', (pid,)).fetchone()[0]
            if cnt >= MAX_SECTIONS:
                raise PlanningCenterError(f'单个企划最多包含 {MAX_SECTIONS} 个板块。', 422)
            srow = db.execute('SELECT * FROM pc_sections WHERE id=? AND project_id=?', (sid, pid)).fetchone()
            if not srow:
                raise PlanningCenterError('企划板块不存在。', 404)
            sec = self._section_dict(srow)
            cur_title = str(body.get('title') or sec['title']).strip()[:80] or sec['title']
            cur_layout_id = str(body.get('layoutId') if body.get('layoutId') is not None else sec.get('layout_id') or '')
            cm = dict(body.get('contentModel') if isinstance(body.get('contentModel'), dict) else (sec.get('contentModel') or {}))
            tbl = dict(body.get('table') if isinstance(body.get('table'), dict) else (sec.get('table') or {}))

            items = list(cm.get('items') or [])
            # Fall back to layout default items if contentModel.items not yet materialized
            if not items and cur_layout_id:
                lrow = db.execute('SELECT smart_spec_json FROM pc_style_layouts WHERE id=?', (cur_layout_id,)).fetchone()
                if lrow and lrow['smart_spec_json']:
                    try:
                        sp = json.loads(lrow['smart_spec_json'])
                        items = list((sp.get('defaultContent') or {}).get('items') or [])
                    except Exception:
                        pass

            cur_cm = copy.deepcopy(cm)
            cont_cm = copy.deepcopy(cm)
            cont_cm.pop('layoutSnapshots', None)
            cont_cm.pop('layoutDrafts', None)
            cur_tbl = copy.deepcopy(tbl)
            cont_tbl = copy.deepcopy(tbl)

            if len(items) >= 2:
                split_at = max(1, (len(items) + 1) // 2)
                cur_cm['items'] = items[:split_at]
                cont_cm['items'] = items[split_at:]
            elif isinstance(tbl.get('rows'), list) and len(tbl['rows']) >= 4:
                rows_list = tbl['rows']
                split_at = max(2, (len(rows_list) + 1) // 2)
                cur_tbl['rows'] = rows_list[:split_at]
                cont_tbl['rows'] = rows_list[split_at:]
            elif len(items) == 1:
                # Single long card -> split desc paragraphs/sentences cleanly
                it0 = dict(items[0])
                desc = str(it0.get('desc') or '')
                mid = max(1, len(desc) // 2)
                cur_cm['items'] = [{**it0, 'desc': desc[:mid].strip()}]
                cont_cm['items'] = [{**it0, 'title': f"{it0.get('title', '要点')}（续）", 'desc': desc[mid:].strip() or '请补充续页内容。'}]
            else:
                cont_cm['items'] = [{'title': '续页要点', 'metric': '', 'desc': '请补充承接上页的详细说明。', 'tone': 'auto'}]

            cont_title = cur_title if cur_title.endswith('（续）') else f'{cur_title}（续）'
            cont_title = cont_title[:80]
            cont_sid = new_id()
            now = stamp()
            db.execute('UPDATE pc_sections SET position=position+1 WHERE project_id=? AND position>?', (pid, srow['position']))
            db.execute(
                '''UPDATE pc_sections SET title=?,layout_id=?,content_model_json=?,table_json=?,revision=revision+1,updated=? WHERE id=?''',
                (cur_title, cur_layout_id, encode_json(cur_cm), encode_json(cur_tbl), now, sid),
            )
            db.execute(
                '''INSERT INTO pc_sections(id,project_id,chapter,code,title,position,enabled,editor_mode,layout_type,
                   layout_id,guidance,ai_field_schema_json,slots_json,table_json,rich_content_json,
                   content_model_json,layout_locked,chrome_mode,background_override_id,header_override_id,revision,updated)
                   VALUES(?,?,?,?,?,?,1,?,?,?,?,?,'{}',?,?,?,0,?,?,?,0,?)''',
                (
                    cont_sid, pid, srow['chapter'], f"{srow['code']}-cont", cont_title, srow['position'] + 1,
                    srow['editor_mode'], srow['layout_type'], cur_layout_id, srow['guidance'],
                    srow['ai_field_schema_json'], encode_json(cont_tbl), encode_json(empty_tiptap()),
                    encode_json(cont_cm), srow['chrome_mode'] if 'chrome_mode' in srow.keys() else 'auto',
                    srow['background_override_id'] if 'background_override_id' in srow.keys() else '',
                    srow['header_override_id'] if 'header_override_id' in srow.keys() else '',
                    now,
                ),
            )
            db.execute('UPDATE pc_projects SET updated=?, has_user_edits=1 WHERE id=?', (now, pid))
        proj = self.get_project(account, pid)
        return {'project': proj, 'currentSectionId': sid, 'continuationSectionId': cont_sid}

    @serialized_workflow
    def upload_project_media(self, account, pid, filename, payload):
        """Store a replaceable product photo OR personalized SVG/PNG vector graphic scoped to an owned planning project."""
        self._workflow_guard(account['id'], pid)
        if not payload or len(payload) < 24 or len(payload) > 12 * 1024 * 1024:
            raise PlanningCenterError('配图/矢量图文件为空或超过 12MB 上限。', 422)
        if payload.startswith(b'\x89PNG\r\n\x1a\n'):
            ext = 'png'
        elif payload.startswith(b'\xff\xd8\xff'):
            ext = 'jpg'
        elif b'<svg' in payload[:512].lower() or str(filename or '').lower().endswith('.svg'):
            clean_svg = sanitize_svg_markup(payload.decode('utf-8', errors='ignore'))
            if not clean_svg:
                raise PlanningCenterError('SVG 矢量图内容无效。', 422)
            payload = clean_svg.encode('utf-8')
            ext = 'svg'
        else:
            raise PlanningCenterError('仅支持上传 PNG、JPG 或 SVG 格式图片/矢量图。', 422)
        with self.db() as db:
            self._owned_project(db, account, pid)
        mid = new_id()
        mdir = self.assets_dir / 'project-media' / pid
        mdir.mkdir(parents=True, exist_ok=True)
        (mdir / f'{mid}.{ext}').write_bytes(payload)
        return {
            'mediaId': mid,
            'ext': ext,
            'filename': safe_filename(filename, f'image.{ext}'),
            'url': f'{PREFIX}/projects/{pid}/media/{mid}',
            'sizeBytes': len(payload),
        }

    def get_project_media(self, account, pid, media_id, tint='', accent2='', dark=''):
        if not re.fullmatch(r'[a-f0-9]{32}', str(media_id or '')):
            raise PlanningCenterError('配图标识无效。', 422)
        with self.db() as db:
            self._owned_project(db, account, pid)
        mdir = self.assets_dir / 'project-media' / pid
        for ext, mime in (('svg', 'image/svg+xml; charset=utf-8'), ('png', 'image/png'), ('jpg', 'image/jpeg')):
            fp = mdir / f'{media_id}.{ext}'
            if fp.is_file():
                raw = fp.read_bytes()
                if ext == 'svg' and tint:
                    raw = tint_svg_bytes(raw, tint, accent2_hex=accent2 or tint, dark_hex=dark or '0F172A')
                elif ext == 'png' and tint and re.fullmatch(r'[0-9A-Fa-f]{6}', tint.lstrip('#')):
                    try:
                        raw = recolor_icon_png_bytes(raw, tint.lstrip('#'))
                    except Exception:
                        pass
                return {'payload': raw, 'mime': mime, 'ext': ext}
        raise PlanningCenterError('项目配图不存在。', 404)

    # -------------------- Read-only Research Integration --------------------

    @staticmethod
    def _legacy_research_filter(conn):
        if not any(row[1] == 'engine' for row in conn.execute('PRAGMA table_info(wf_tasks)')):
            return ''
        return " AND NOT EXISTS(SELECT 1 FROM wf_tasks t WHERE t.project=research_projects.id AND t.engine='dossier')"

    def _verify_research_owner(self, owner, research_pid):
        r_db_path = self.data_dir / 'research.sqlite3'
        if not r_db_path.exists():
            raise PlanningCenterError('调研库尚未初始化，无法关联调研项目。', 404)
        conn = sqlite3.connect(f'file:{r_db_path}?mode=ro', uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            row = conn.execute('SELECT id,name FROM research_projects WHERE id=? AND owner=? AND COALESCE(deleted,0)=0' + self._legacy_research_filter(conn), (research_pid, owner)).fetchone()
            if not row:
                raise PlanningCenterError('所选调研项目不存在或不属于当前账号。', 404)
            return row['name']
        finally:
            conn.close()

    def list_owned_research(self, account):
        r_db_path = self.data_dir / 'research.sqlite3'
        if not r_db_path.exists():
            return []
        conn = sqlite3.connect(f'file:{r_db_path}?mode=ro', uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            rows = conn.execute(
                'SELECT id,name,updated FROM research_projects WHERE owner=? AND COALESCE(deleted,0)=0'
                + self._legacy_research_filter(conn) + ' ORDER BY updated DESC LIMIT 80',
                (account['id'],),
            ).fetchall()
            return [dict(r) for r in rows]
        except sqlite3.Error:
            return []
        finally:
            conn.close()

    @staticmethod
    def _research_excerpts(snap):
        if snap.get('kind') == 'dossier':
            from dossier_material import chapter_text
            return [dict(id=n['id'], title=n['title'], excerpt=n['content'][:800])
                    for n in chapter_text(snap['dossier']) if n['content']][:60]
        items = []
        for node in snap.get('nodes') or []:
            lines = tiptap_to_bullets(node.get('content') or {})
            if lines:
                items.append({'id': node.get('id') or '', 'title': node.get('title') or '章节',
                              'excerpt': '\n'.join(lines)[:800]})
        return items[:60]

    def research_snippets(self, account, pid):
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            rpid = p['research_project_id']
            pub_id = p['research_publication_id'] if 'research_publication_id' in p.keys() else ''
        wf_info = self._workflow_info(account['id'], pid)
        if wf_info and wf_info.get('task'):
            pub_id = wf_info['task'].get('link') or ''
        if wf_info and wf_info.get('linkedPublication',{}):
            pin=wf_info['linkedPublication'];snap=pin.get('snapshot')
            if isinstance(snap,dict):
                items = self._research_excerpts(snap)
                external = snap.get('outputMode') == 'external' if snap.get('kind') == 'dossier' else snap.get('output') != 'document'
                return {'linked':True,'publicationId':pin['id'],'researchName':pin['name'],'version':f"V{pin['major']}.{pin['minor']}",'publishedAt':pin.get('created'),'isExternalFile':external,'attachments':snap.get('attachments') or [],'items':items[:60],'outputRevision':pin.get('outputRevision'),'sourceDeleted':pin.get('sourceDeleted',False),'sourceInvalidated':pin.get('sourceInvalidated',False),'sourceUnavailable':pin.get('sourceUnavailable',False),'newRevisionAvailable':pin.get('newRevisionAvailable',False)}
        r_db_path = self.data_dir / 'research.sqlite3'
        if pub_id:
            if not r_db_path.exists():
                return {'linked': False, 'items': []}
            conn = sqlite3.connect(f'file:{r_db_path}?mode=ro', uri=True, timeout=5)
            conn.row_factory = sqlite3.Row
            try:
                prow = conn.execute(
                    '''SELECT p.id, p.major, p.minor, p.created, p.artifact, f.name, m.content
                       FROM wf_publications p
                       JOIN wf_subjects s ON s.project=p.project
                       JOIN wf_flows f ON f.id=s.flow
                       JOIN wf_materials m ON m.id=p.material
                       WHERE p.id=? AND s.owner=? AND s.kind='research' ''',
                    (pub_id, account['id']),
                ).fetchone()
                if not prow:
                    return {'linked': False, 'items': []}
                snap = json.loads(prow['content'] or '{}')
                items = self._research_excerpts(snap)
                attachments = snap.get('attachments') or []
                return {
                    'linked': True,
                    'publicationId': prow['id'],
                    'researchName': f"{prow['name']} V{prow['major']}.{prow['minor']}",
                    'version': f"V{prow['major']}.{prow['minor']}",
                    'publishedAt': prow['created'],
                    'isExternalFile': prow['artifact'] != 'document',
                    'attachments': attachments,
                    'items': items[:60],
                }
            finally:
                conn.close()
        if not rpid:
            return {'linked': False, 'items': []}
        if not r_db_path.exists():
            return {'linked': True, 'items': []}
        conn = sqlite3.connect(f'file:{r_db_path}?mode=ro', uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            owned = conn.execute('SELECT name FROM research_projects WHERE id=? AND owner=? AND COALESCE(deleted,0)=0' + self._legacy_research_filter(conn), (rpid, account['id'])).fetchone()
            if not owned:
                return {'linked': False, 'items': []}
            nodes = conn.execute(
                'SELECT id,parent,title,content FROM research_nodes WHERE project=? AND COALESCE(deleted,0)=0 ORDER BY position ASC',
                (rpid,),
            ).fetchall()
            items = []
            for n in nodes:
                try:
                    doc = json.loads(n['content']) if n['content'] else {}
                except ValueError:
                    doc = {}
                lines = tiptap_to_bullets(doc)
                if lines:
                    items.append({'id': n['id'], 'title': n['title'], 'excerpt': '\n'.join(lines)[:800]})
            return {'linked': True, 'researchName': owned['name'], 'items': items[:60]}
        finally:
            conn.close()

    # -------------------- Native .pptx Export & WPS Final Upload --------------------

    def _compose_project_pptx(self, db, account, p, body=None):
        body = body or {}
        pid = p['id']
        theme_pack_id = str(body.get('themePackId') or p['theme_pack_id'] or 'builtin-tech-blue')
        t_row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (theme_pack_id,)).fetchone()
        if not t_row or not self._can_read_pack(t_row, account):
            t_row = db.execute('SELECT * FROM pc_style_packs WHERE id="builtin-tech-blue"').fetchone()
        theme_data = json.loads(t_row['theme_json'])
        theme_name = t_row['name']
        ooxml_colors = theme_data.get('ooxmlColors') or DEFAULT_THEME_COLORS

        s_rows = db.execute('SELECT * FROM pc_sections WHERE project_id=? AND enabled=1 ORDER BY position ASC', (pid,)).fetchall()
        pack_bytes_map = {}
        slides_spec = []
        overflow_warnings = []

        # Preload project-level 3-zone chrome assets (background + top header bar)
        proj_bg_id = p['background_id'] if 'background_id' in p.keys() else ''
        proj_hdr_id = p['header_id'] if 'header_id' in p.keys() else ''
        chrome_cache = {}

        def resolve_chrome_row(cid, expected_kind):
            if not cid:
                return None
            if cid in chrome_cache:
                return chrome_cache[cid]
            crow = db.execute('SELECT * FROM pc_chrome_assets WHERE id=? AND kind=?', (cid, expected_kind)).fetchone()
            val = crow if (crow and self._can_read_chrome(crow, account)) else None
            chrome_cache[cid] = val
            return val

        def build_slide_chrome(sec_dict, layout_row, slide_seq_no):
            # Never overlay content header/background onto cover, divider, toc, or ending slides unless explicitly forced
            sec_code_str = str(sec_dict.get('code') or '')
            is_cover_like = (
                sec_code_str in ('cover', 'toc', 'ending')
                or sec_code_str.startswith('divider-')
                or sec_dict.get('layout_type') in ('cover', 'toc', 'divider', 'ending')
            )
            cmode = sec_dict.get('chromeMode') or 'auto'
            if cmode == 'none':
                return None
            if is_cover_like and cmode != 'apply':
                return None
            bg_row = resolve_chrome_row(sec_dict.get('backgroundOverrideId') or proj_bg_id, 'background')
            hdr_row = resolve_chrome_row(sec_dict.get('headerOverrideId') or proj_hdr_id, 'header')
            if not bg_row and not hdr_row:
                return None
            lay_zone = (layout_row['zone'] if (layout_row and 'zone' in layout_row.keys()) else 'full') if layout_row else 'body'
            # For existing full-page layouts under 'auto', preserve original full slide unless user explicitly toggled 'apply'
            if layout_row and lay_zone == 'full' and cmode != 'apply':
                return None
            bg_spec = {}
            if bg_row:
                bcfg = json.loads(bg_row['config_json'] or '{}')
                bg_spec = {
                    'presetKey': bg_row['preset_key'] or '',
                    'opacity': float(bcfg.get('opacity') if bcfg.get('opacity') is not None else 1.0),
                    'veilOpacity': float(bcfg.get('veilOpacity') or 0.0),
                    'tintWithAccent': bool(bcfg.get('tintWithAccent', False)),
                }
                if bg_row['asset_relpath']:
                    bfp = self.assets_dir / bg_row['asset_relpath']
                    if bfp.is_file():
                        bg_spec['imageBytes'] = bfp.read_bytes()
                        bg_spec['ext'] = bcfg.get('ext') or ('jpg' if bfp.suffix.lower() in ('.jpg', '.jpeg') else 'png')
            hdr_spec = {}
            if hdr_row:
                hcfg = json.loads(hdr_row['config_json'] or '{}')
                hdr_spec = {
                    'presetKey': hdr_row['preset_key'] or '',
                    'title': sec_dict.get('title') or '',
                    'chapter': sec_dict.get('chapter') or '',
                    'sectionNumber': f'{slide_seq_no:02d}',
                    'titleSpId': hcfg.get('titleSpId') or '',
                }
                if hdr_row['asset_relpath']:
                    hfp = self.assets_dir / hdr_row['asset_relpath']
                    if hfp.is_file():
                        hkey = f"hdr:{hdr_row['id']}"
                        if hkey not in pack_bytes_map:
                            pack_bytes_map[hkey] = hfp.read_bytes()
                        hdr_spec['customPptxKey'] = hkey
            return {
                'apply': True,
                'stripOriginalChrome': bool(layout_row and lay_zone == 'full' and cmode == 'apply'),
                'background': bg_spec,
                'header': hdr_spec,
            }

        def build_semantic_lookup(sec_dict):
            cm = sec_dict.get('contentModel') or {}
            out = {}
            if cm.get('title'):
                out['title'] = str(cm['title'])
            if cm.get('headline'):
                out['headline'] = str(cm['headline'])
            if cm.get('coverTags'):
                out['cover_tags'] = str(cm['coverTags'])
            if cm.get('coverMeta'):
                out['cover_meta'] = str(cm['coverMeta'])
            for idx_i, it in enumerate(cm.get('items') or [], 1):
                if isinstance(it, dict):
                    if it.get('title'):
                        out[f'item_{idx_i}_title'] = str(it['title'])
                    if it.get('metric'):
                        out[f'item_{idx_i}_metric'] = str(it['metric'])
                    if it.get('desc'):
                        out[f'item_{idx_i}_desc'] = str(it['desc'])
            for k_ex, v_ex in (cm.get('extra') or {}).items():
                if str(v_ex or '').strip():
                    out[str(k_ex)] = str(v_ex)
            # Fallback from cover slots if stored there
            us = sec_dict.get('slots') or {}
            if us.get('cover_title') and 'title' not in out:
                out['title'] = str(us['cover_title'])
            if us.get('cover_subtitle') and 'headline' not in out:
                out['headline'] = str(us['cover_subtitle'])
            if us.get('cover_meta') and 'cover_meta' not in out:
                out['cover_meta'] = str(us['cover_meta'])
            return out

        for s_idx, srow in enumerate(s_rows, 1):
            sec = self._section_dict(srow)
            layout_id = sec.get('layout_id') or ''
            lrow = None
            if layout_id:
                lrow = db.execute(
                    '''SELECT l.*, pk.pptx_relpath AS _pack_pptx_relpath
                       FROM pc_style_layouts l LEFT JOIN pc_style_packs pk ON pk.id=l.pack_id WHERE l.id=?''',
                    (layout_id,),
                ).fetchone()
                if lrow and not self._can_read_layout(lrow, account):
                    lrow = None

            tbl_data = sec.get('table') or {}
            if not tbl_data.get('headers'):
                extracted_tbl = tiptap_extract_first_table(sec.get('richContent'))
                if extracted_tbl:
                    tbl_data = extracted_tbl

            slide_rel = (lrow['pptx_relpath'] or '') if lrow else ''
            pack_rel = (lrow['_pack_pptx_relpath'] or '') if lrow else ''
            src_rel = slide_rel or pack_rel
            if lrow and src_rel:
                pack_file = self.assets_dir / src_rel
                if pack_file.is_file():
                    pk_key = f"lay:{lrow['id']}" if slide_rel else f"pk:{lrow['pack_id']}"
                    src_slide_no = 1 if slide_rel else lrow['slide_no']
                    if pk_key not in pack_bytes_map:
                        pack_bytes_map[pk_key] = pack_file.read_bytes()
                    slot_schema = normalize_layout_slots(json.loads(lrow['slot_schema_json'] or '[]'))
                    tables_schema = json.loads(lrow['tables_json'] or '[]')
                    images_schema = normalize_layout_images(json.loads(lrow['images_json'] or '[]')) if 'images_json' in lrow.keys() else []
                    user_slots = sec.get('slots') or {}
                    sem_map = build_semantic_lookup(sec)
                    editable_slots = [s for s in slot_schema if not s.get('locked')]
                    title_slot = next((s['spId'] for s in editable_slots if s.get('role') == 'title' or s.get('semanticKey') == 'title'), '')
                    resolved_slots = {}
                    clear_sp_ids = []
                    bullets = tiptap_to_bullets(sec.get('richContent'))
                    body_slots = [s for s in editable_slots if s.get('role') in ('body', 'subtitle') and s.get('spId') != title_slot]

                    has_any_user_input = bool(
                        any(str(v).strip() for v in user_slots.values())
                        or sem_map
                        or bullets
                    )
                    for slot in editable_slots:
                        sp_id = str(slot['spId'])
                        key = slot['id']
                        sem_k = str(slot.get('semanticKey') or '')
                        val = ''
                        if sem_k and sem_k in sem_map and str(sem_map[sem_k]).strip():
                            val = str(sem_map[sem_k])
                        elif key in user_slots and str(user_slots[key]).strip():
                            val = str(user_slots[key])
                        elif sp_id in user_slots and str(user_slots[sp_id]).strip():
                            val = str(user_slots[sp_id])
                        elif sp_id == title_slot and sec['title']:
                            val = sec['title']

                        if val:
                            resolved_slots[sp_id] = val
                            max_c = int(slot.get('maxChars') or 0)
                            if max_c and len(val) > max_c:
                                overflow_warnings.append({
                                    'sectionId': sec['id'],
                                    'sectionTitle': sec['title'],
                                    'slotLabel': slot.get('label') or key,
                                    'length': len(val),
                                    'maxChars': max_c,
                                })
                        elif has_any_user_input:
                            # Clear unfilled editable reference slots so zero old template text leaks!
                            clear_sp_ids.append(sp_id)

                    if bullets and body_slots and not any(str(s['spId']) in resolved_slots for s in body_slots):
                        target_body_sp = str(body_slots[0]['spId'])
                        resolved_slots[target_body_sp] = '\n'.join(bullets[:6])
                        if target_body_sp in clear_sp_ids:
                            clear_sp_ids.remove(target_body_sp)

                    # Resolve replaceable images from contentModel.images + theme-synced icon recoloring!
                    cm_images = (sec.get('contentModel') or {}).get('images') or {}
                    resolved_images = {}
                    for im in images_schema:
                        erid = str(im.get('embedRid') or '')
                        if not erid:
                            continue
                        if im.get('replaceable'):
                            img_ref = cm_images.get(im.get('semanticKey') or '') or cm_images.get(im.get('id') or '')
                            if isinstance(img_ref, dict) and img_ref.get('mediaId'):
                                mid = str(img_ref['mediaId'])
                                if re.fullmatch(r'[a-f0-9]{32}', mid):
                                    mdir = self.assets_dir / 'project-media' / pid
                                    for ext in ('png', 'jpg'):
                                        fp = mdir / f'{mid}.{ext}'
                                        if fp.is_file():
                                            resolved_images[erid] = {'bytes': fp.read_bytes(), 'ext': ext}
                                            break
                        tint_role = str(im.get('tintRole') or 'none')
                        if erid not in resolved_images and tint_role in ('accent1', 'accent2', 'dk1', 'lt1'):
                            target_hex = ooxml_colors.get(tint_role) or ooxml_colors.get('accent1', '2563EB')
                            try:
                                orig_asset = get_slide_media_asset(pack_bytes_map[pk_key], erid, slide_no=src_slide_no)
                                tinted_bytes = recolor_icon_png_bytes(orig_asset['payload'], target_hex)
                                resolved_images[erid] = {'bytes': tinted_bytes, 'ext': 'png'}
                            except PptxError:
                                pass

                    spec_item = {
                        'kind': 'cloned',
                        'packId': pk_key,
                        'slideNo': src_slide_no,
                        'slots': resolved_slots,
                        'clearSpIds': clear_sp_ids,
                        'images': resolved_images,
                        'titleSlotId': title_slot,
                        'chrome': build_slide_chrome(sec, lrow, s_idx),
                    }
                    if tables_schema and tbl_data.get('headers'):
                        spec_item['table'] = {
                            'index': 0,
                            'headers': tbl_data.get('headers', []),
                            'rows': tbl_data.get('rows', []),
                            'maxRowsPerSlide': int(tbl_data.get('maxRowsPerSlide') or 6),
                        }
                    slides_spec.append(spec_item)
                    continue

            # Smart Adaptive Layout (auto-stretching native OOXML slide from ContentModel)
            raw_smart_json = (lrow['smart_spec_json'] if (lrow and 'smart_spec_json' in lrow.keys()) else '') or ''
            cm = sec.get('contentModel') or {}
            default_cover = not lrow and (sec.get('code') == 'cover' or sec.get('layout_type') == 'cover')
            default_free = not lrow and bool(cm.get('freeItems'))
            if raw_smart_json or default_cover or default_free:
                try:
                    smart_spec = json.loads(raw_smart_json) if raw_smart_json else {
                        'preset': 'native-cover' if default_cover else 'native-basic',
                    }
                except (TypeError, ValueError):
                    smart_spec = None
                if isinstance(smart_spec, dict) and smart_spec.get('preset'):
                    if default_cover and not cm.get('defaultCoverObjects'):
                        cover_objects = [
                            {'id': 'cover-title', 'kind': 'text', 'text': cm.get('title') or p['name'],
                             'xPct': 5.5, 'yPct': 38.5, 'wPct': 62, 'hPct': 11,
                             'skin': {'bodyPt': 40, 'bold': True, 'textColor': 'lt1'}},
                            {'id': 'cover-subtitle', 'kind': 'text', 'text': cm.get('headline') or sec.get('guidance') or '',
                             'xPct': 5.5, 'yPct': 49.5, 'wPct': 60, 'hPct': 11,
                             'skin': {'bodyPt': 16, 'textColor': 'lt1'}},
                            {'id': 'cover-meta', 'kind': 'text',
                             'text': cm.get('coverMeta') or '产品企划中心 · 原生 WPS 可编辑演示稿',
                             'xPct': 5.5, 'yPct': 64, 'wPct': 59, 'hPct': 6,
                             'skin': {'bodyPt': 12, 'textColor': 'lt1'}},
                        ]
                        cm = {**cm, 'freeItems': [*cover_objects, *(cm.get('freeItems') or [])]}
                    if smart_spec['preset'] == 'native-basic':
                        smart_spec['bullets'] = tiptap_to_bullets(sec.get('richContent')) or [
                            str(value).strip() for value in (sec.get('slots') or {}).values() if str(value).strip()
                        ]
                    cm_images = cm.get('images') or {}
                    resolved_smart_imgs = {}
                    # Resolve all project-scoped image overrides (photo, graphic, card:<nodeId>:<idx>, photo:<nodeId>)
                    mdir = self.assets_dir / 'project-media' / pid
                    for img_k, ref in cm_images.items():
                        if not isinstance(ref, dict) or not ref.get('mediaId'):
                            continue
                        mid = str(ref['mediaId'])
                        if not re.fullmatch(r'[a-f0-9]{32}', mid):
                            continue
                        exts = ('svg', 'png', 'jpg') if img_k == 'graphic' else ('png', 'jpg')
                        for ext in exts:
                            fp = mdir / f'{mid}.{ext}'
                            if fp.is_file():
                                entry = {'bytes': fp.read_bytes(), 'ext': ext}
                                if img_k == 'graphic':
                                    entry['tint'] = bool(ref.get('tint', True))
                                resolved_smart_imgs[img_k] = entry
                                if img_k in ('photo', 'hero', 'image_1') and 'photo' not in resolved_smart_imgs:
                                    resolved_smart_imgs['photo'] = entry
                                break
                    # Resolve media files referenced by free-floating overlay images
                    for fi in (cm.get('freeItems') or []):
                        if not isinstance(fi, dict) or fi.get('kind') != 'image':
                            continue
                        fid = str(fi.get('id') or '').strip()
                        mid = str(fi.get('mediaId') or '').strip()
                        if not fid or not re.fullmatch(r'[a-f0-9]{32}', mid):
                            continue
                        for ext in ('png', 'jpg', 'jpeg', 'webp'):
                            fp = mdir / f'{mid}.{ext}'
                            if fp.is_file():
                                resolved_smart_imgs[f'free:{fid}'] = {'bytes': fp.read_bytes(), 'ext': ext}
                                break
                    elastic_assets = {}
                    el_dir = self.assets_dir / 'layouts' / lrow['id'] / 'elastic-assets' if lrow else None
                    if el_dir and el_dir.is_dir():
                        for ep in el_dir.iterdir():
                            if ep.is_file() and ep.name.lower().endswith(ELASTIC_ASSET_EXTS):
                                elastic_assets[ep.name] = ep.read_bytes()
                    sec_code_str = str(sec.get('code') or '')
                    lay_type_str = str((lrow['layout_type'] if lrow and 'layout_type' in lrow.keys() else '') or sec.get('layout_type') or '')
                    is_divider_slide = sec_code_str.startswith('divider-') or lay_type_str == 'divider'
                    if is_divider_slide:
                        cm = self._apply_divider_auto_blocks(sec, cm, [dict(r) for r in s_rows])
                    is_full_bleed_slide = (
                        sec_code_str in ('cover', 'toc', 'ending')
                        or is_divider_slide
                        or lay_type_str.startswith('cover')
                        or lay_type_str in ('toc', 'ending')
                    )
                    smart_spec_item = {
                        'kind': 'smart',
                        'smartSpec': smart_spec,
                        'bullets': smart_spec.get('bullets', []),
                        'elasticAssets': elastic_assets,
                        'chapter': sec['chapter'].split()[0] if sec['chapter'] else '01',
                        'title': sec['title'],
                        'subtitle': (sec.get('guidance') or '')[:90],
                        'contentModel': cm,
                        'images': resolved_smart_imgs,
                        'chrome': build_slide_chrome(sec, lrow, s_idx),
                        'fullBleed': is_full_bleed_slide,
                    }
                    if tbl_data.get('headers'):
                        smart_spec_item['table'] = {
                            'headers': tbl_data.get('headers', []),
                            'rows': tbl_data.get('rows', []),
                        }
                    slides_spec.append(smart_spec_item)
                    continue

            # Built-in clean minimalist native OOXML slide
            bullets = tiptap_to_bullets(sec.get('richContent'))
            if not bullets and sec.get('slots'):
                bullets = [str(v).strip() for v in sec['slots'].values() if str(v).strip()]
            spec_item = {
                'kind': 'builtin',
                'chapter': sec['chapter'].split()[0] if sec['chapter'] else '01',
                'title': sec['title'],
                'subtitle': (sec.get('guidance') or '')[:90],
                'bullets': bullets,
                'chrome': build_slide_chrome(sec, None, s_idx),
            }
            if tbl_data.get('headers'):
                spec_item['table'] = {
                    'headers': tbl_data.get('headers', []),
                    'rows': tbl_data.get('rows', []),
                    'maxRowsPerSlide': int(tbl_data.get('maxRowsPerSlide') or 6),
                }
            slides_spec.append(spec_item)

        try:
            pptx_bytes, audit = compose_presentation(
                {'title': p['name'], 'footer': f"{p['name']} · 企划中心", 'slides': slides_spec},
                theme_colors=ooxml_colors,
                pack_bytes_map=pack_bytes_map,
            )
        except PptxError as err:
            raise PlanningCenterError(str(err), err.status) from None

        fname = safe_filename(f"{p['name']}-{theme_name}.pptx", 'planning-deck.pptx')
        if not fname.lower().endswith('.pptx'):
            fname += '.pptx'
        return {
            'pptxBytes': pptx_bytes,
            'audit': audit,
            'themeName': theme_name,
            'filename': fname,
            'overflowWarnings': overflow_warnings,
        }

    def export_pptx(self, account, pid, body=None):
        body = body or {}
        with self.db() as db:
            p = self._owned_project(db, account, pid)
            composed = self._compose_project_pptx(db, account, p, body)
            pptx_bytes = composed['pptxBytes']
            audit = composed['audit']
            theme_name = composed['themeName']
            fname = composed['filename']
            overflow_warnings = composed['overflowWarnings']

            eid = new_id()
            now = stamp()
            out_dir = self.assets_dir / 'exports' / pid
            out_dir.mkdir(parents=True, exist_ok=True)
            relpath = f'exports/{pid}/{eid}.pptx'
            (self.assets_dir / relpath).write_bytes(pptx_bytes)

            db.execute(
                '''INSERT INTO pc_exports(id,project_id,owner,kind,filename,theme_name,slide_count,file_relpath,size_bytes,note,created)
                   VALUES(?,?,?,'generated',?,?,?,?,?,?,?)''',
                (eid, pid, account['id'], fname, theme_name, audit['slideCount'], relpath, len(pptx_bytes),
                 f"自动校验通过（{audit['slideCount']} 页 · {audit['themeCount']} 套主题同步 · 0 断链）", now),
            )
            return {
                'id': eid,
                'kind': 'generated',
                'filename': fname,
                'themeName': theme_name,
                'slideCount': audit['slideCount'],
                'sizeBytes': len(pptx_bytes),
                'audit': audit,
                'overflowWarnings': overflow_warnings,
                'created': now,
            }

    @staticmethod
    def _section_has_user_content(sec):
        """Return True if a section has substantive user-entered text, table, media, or block overrides."""
        cm = sec.get('contentModel') or {}
        if isinstance(cm, dict):
            if str(cm.get('headline') or '').strip():
                return True
            if str(cm.get('heroVal') or '').strip() or str(cm.get('heroSub') or '').strip():
                return True
            if isinstance(cm.get('items'), list) and len(cm['items']) > 0:
                for it in cm['items']:
                    if isinstance(it, dict) and any(str(it.get(k) or '').strip() for k in ('title', 'metric', 'desc')):
                        return True
            if isinstance(cm.get('blocks'), dict):
                for bval in cm['blocks'].values():
                    if not isinstance(bval, dict):
                        continue
                    if str(bval.get('text') or '').strip():
                        return True
                    if isinstance(bval.get('items'), list) and len(bval['items']) > 0:
                        return True
                    if isinstance(bval.get('rows'), list) and len(bval['rows']) > 0:
                        return True
                    if isinstance(bval.get('mediaId'), str) and bval['mediaId']:
                        return True
            if isinstance(cm.get('images'), dict) and len(cm['images']) > 0:
                return True
            if isinstance(cm.get('freeItems'), list) and len(cm['freeItems']) > 0:
                return True
        slots = sec.get('slots') or {}
        if isinstance(slots, dict) and any(str(v or '').strip() for v in slots.values()):
            return True
        tbl = sec.get('table') or {}
        if isinstance(tbl, dict) and isinstance(tbl.get('rows'), list):
            for r in tbl['rows']:
                if isinstance(r, list) and any(str(c or '').strip() for c in r):
                    return True
        return False

    def has_substantive_content(self, account, pid, db=None):
        """Lightweight non-empty check for Planning Center internal review submission."""
        def _check(conn):
            p = self._owned_project(conn, account, pid)
            s_rows = conn.execute('SELECT * FROM pc_sections WHERE project_id=? AND enabled=1 ORDER BY position ASC', (pid,)).fetchall()
            if not s_rows:
                return False, '请至少保留 1 页纳入 PPT 的企划页面，或切换为外部终版文件。'
            if int(p['has_user_edits'] if 'has_user_edits' in p.keys() else 0) == 1:
                return True, ''
            for r in s_rows:
                if int(r['revision'] or 0) > 0:
                    return True, ''
            return False, '请先在企划工作台填写并保存至少一页内容，或切换为外部终版文件后再提交评审。'
        if db is not None:
            return _check(db)
        with self.db() as conn:
            return _check(conn)

    def build_deck_snapshot(self, account, pid, *, include_pptx=False, linked_publication=None, db=None):
        """Build a self-contained 16:9 Planning Center snapshot (+ optional immutable .pptx & referenced assets) for review/history/publication."""
        if db is not None:
            return self._build_deck_snapshot_in_db(db, account, pid, include_pptx=include_pptx, linked_publication=linked_publication)
        with self.db() as conn:
            return self._build_deck_snapshot_in_db(conn, account, pid, include_pptx=include_pptx, linked_publication=linked_publication)

    def _build_deck_snapshot_in_db(self, db, account, pid, *, include_pptx=False, linked_publication=None):
        p = self._owned_project(db, account, pid)
        theme_pack_id = p['theme_pack_id'] or 'builtin-tech-blue'
        t_row = db.execute('SELECT * FROM pc_style_packs WHERE id=?', (theme_pack_id,)).fetchone()
        if not t_row or not self._can_read_pack(t_row, account):
            t_row = db.execute('SELECT * FROM pc_style_packs WHERE id="builtin-tech-blue"').fetchone()
        theme_pack = self._pack_dict(db, t_row) if t_row else None

        proj_bg_id = p['background_id'] if 'background_id' in p.keys() else ''
        proj_hdr_id = p['header_id'] if 'header_id' in p.keys() else ''
        bg_row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=? AND kind="background"', (proj_bg_id,)).fetchone() if proj_bg_id else None
        hdr_row = db.execute('SELECT * FROM pc_chrome_assets WHERE id=? AND kind="header"', (proj_hdr_id,)).fetchone() if proj_hdr_id else None
        bg_asset = self._chrome_dict(bg_row) if (bg_row and self._can_read_chrome(bg_row, account)) else None
        hdr_asset = self._chrome_dict(hdr_row) if (hdr_row and self._can_read_chrome(hdr_row, account)) else None

        s_rows = db.execute('SELECT * FROM pc_sections WHERE project_id=? AND enabled=1 ORDER BY position ASC', (pid,)).fetchall()
        sections_out = []
        layouts_by_id = {}
        chrome_by_id = {}
        if bg_asset:
            chrome_by_id[bg_asset['id']] = bg_asset
        if hdr_asset:
            chrome_by_id[hdr_asset['id']] = hdr_asset

        for r in s_rows:
            sec = self._section_dict(r)
            lid = sec.get('layout_id') or ''
            if lid and lid not in layouts_by_id:
                l_row = db.execute('SELECT * FROM pc_style_layouts WHERE id=?', (lid,)).fetchone()
                if l_row and self._can_read_layout(l_row, account):
                    layouts_by_id[lid] = self._layout_dict(l_row)
            for ov_id, ov_kind in ((sec.get('backgroundOverrideId'), 'background'), (sec.get('headerOverrideId'), 'header')):
                if ov_id and ov_id not in chrome_by_id:
                    cr = db.execute('SELECT * FROM pc_chrome_assets WHERE id=? AND kind=?', (ov_id, ov_kind)).fetchone()
                    if cr and self._can_read_chrome(cr, account):
                        chrome_by_id[ov_id] = self._chrome_dict(cr)
            sections_out.append(sec)

        # Collect referenced binary files so freeze_material can persist immutable copies in wf_files
        freeze_files = {}
        url_rewrites = {}

        def collect_file(url_path, filename, mime, payload_bytes):
            if not payload_bytes:
                return None
            if url_path in url_rewrites:
                return url_rewrites[url_path]
            fid = new_id()
            freeze_files[fid] = {'id': fid, 'filename': filename, 'mime': mime, 'payload': payload_bytes}
            url_rewrites[url_path] = fid
            return fid

        # 1) Project media referenced in sections
        sec_raw = encode_json(sections_out)
        for media_id in sorted(set(re.findall(r'/platform/v2/planning-center/projects/' + re.escape(pid) + r'/media/([a-f0-9]{32})', sec_raw))):
            mdir = self.assets_dir / 'project-media' / pid
            for ext, mime in (('svg', 'image/svg+xml'), ('png', 'image/png'), ('jpg', 'image/jpeg')):
                fp = mdir / f'{media_id}.{ext}'
                if fp.is_file():
                    collect_file(
                        f'{PREFIX}/projects/{pid}/media/{media_id}',
                        f'{media_id}.{ext}',
                        mime,
                        fp.read_bytes(),
                    )
                    break

        # 2) Chrome custom media referenced in chrome_by_id
        for cid, ca in chrome_by_id.items():
            if ca.get('hasCustomAsset') and ca.get('mediaUrl'):
                cr = db.execute('SELECT * FROM pc_chrome_assets WHERE id=?', (cid,)).fetchone()
                if cr and cr['asset_relpath']:
                    fp = self.assets_dir / cr['asset_relpath']
                    if fp.is_file():
                        ext = fp.suffix.lower().lstrip('.')
                        mime = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'webp': 'image/webp', 'svg': 'image/svg+xml'}.get(ext, 'image/png')
                        collect_file(ca['mediaUrl'], fp.name, mime, fp.read_bytes())

        # 3) Layout elastic assets referenced by embedded layouts
        for lid, lay in layouts_by_id.items():
            for asset_name in (lay.get('elasticAssets') or []):
                fp = self.assets_dir / 'layouts' / lid / 'elastic-assets' / asset_name
                if fp.is_file():
                    ext = fp.suffix.lower().lstrip('.')
                    mime = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'webp': 'image/webp', 'svg': 'image/svg+xml'}.get(ext, 'image/png')
                    collect_file(
                        f'{PREFIX}/layouts/{lid}/elastic-asset/{asset_name}',
                        asset_name,
                        mime,
                        fp.read_bytes(),
                    )

        pptx_info = None
        if include_pptx and s_rows:
            composed = self._compose_project_pptx(db, account, p)
            pptx_fid = new_id()
            freeze_files[pptx_fid] = {
                'id': pptx_fid,
                'filename': composed['filename'],
                'mime': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                'payload': composed['pptxBytes'],
            }
            pptx_info = {
                'id': pptx_fid,
                'filename': composed['filename'],
                'mime': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                'slideCount': composed['audit']['slideCount'],
                'sizeBytes': len(composed['pptxBytes']),
            }

        tpl_name = (p['template_name'] if 'template_name' in p.keys() else '') or p['preset']
        tpl_ver = (p['template_version'] if 'template_version' in p.keys() else '') or ''
        snapshot = {
            'kind': 'planning_center',
            'outputMode': 'document',
            'name': p['name'],
            'projectId': pid,
            'templateName': tpl_name,
            'templateVersion': tpl_ver,
            'themePackId': theme_pack['id'] if theme_pack else theme_pack_id,
            'themeName': theme_pack['name'] if theme_pack else '默认配色',
            'themePack': theme_pack,
            'backgroundId': proj_bg_id,
            'headerId': proj_hdr_id,
            'chromeAssets': chrome_by_id,
            'layouts': layouts_by_id,
            'sections': sections_out,
            'slideCount': len(sections_out),
            'linkedPublication': linked_publication,
            'pptxFile': pptx_info,
        }
        return snapshot, freeze_files, url_rewrites

    def cleanup_project_assets(self, pid):
        """Remove project-scoped media/export/upload directories after permanent task deletion."""
        for sub in ('project-media', 'exports', 'uploads'):
            target = self.assets_dir / sub / pid
            if target.exists() and target.is_dir():
                shutil.rmtree(target, ignore_errors=True)

    @serialized_workflow
    def upload_final_pptx(self, account, pid, filename, payload, note=''):
        self._workflow_guard(account['id'], pid)
        fname = safe_filename(filename, 'wps-final.pptx')
        lower = fname.lower()
        if lower.endswith('.pptx'):
            try:
                audit = validate_pptx_package(payload)
            except PptxError as err:
                raise PlanningCenterError(str(err), 422) from None
            except Exception:
                raise PlanningCenterError('上传文件不是有效的 .pptx 文档。', 422) from None
            ext = 'pptx'
            theme_label = 'WPS 精调终版'
            slide_count = audit['slideCount']
        elif lower.endswith('.pdf'):
            if not payload or len(payload) < 16 or not payload[:1024].lstrip().startswith(b'%PDF-'):
                raise PlanningCenterError('上传文件不是有效的 .pdf 文档。', 422)
            if len(payload) > 80 * 1024 * 1024:
                raise PlanningCenterError('PDF 文件超过 80MB 上限。', 422)
            ext = 'pdf'
            theme_label = 'PDF 终版文件'
            slide_count = 0
        else:
            raise PlanningCenterError('请上传 .pptx 或 .pdf 格式的终版文件。', 422)

        with self.db() as db:
            self._owned_project(db, account, pid)
            eid = new_id()
            now = stamp()
            up_dir = self.assets_dir / 'uploads' / pid
            up_dir.mkdir(parents=True, exist_ok=True)
            relpath = f'uploads/{pid}/{eid}.{ext}'
            (self.assets_dir / relpath).write_bytes(payload)
            db.execute(
                '''INSERT INTO pc_exports(id,project_id,owner,kind,filename,theme_name,slide_count,file_relpath,size_bytes,note,created)
                   VALUES(?,?,?,'wps_final',?,?,?,?,?,?,?)''',
                (eid, pid, account['id'], fname, theme_label, slide_count, relpath, len(payload), str(note or '')[:200], now),
            )
            return {
                'id': eid,
                'kind': 'wps_final',
                'filename': fname,
                'themeName': theme_label,
                'slideCount': slide_count,
                'sizeBytes': len(payload),
                'note': str(note or '')[:200],
                'created': now,
            }

    def get_export_file(self, account, pid, eid):
        with self.db() as db:
            self._owned_project(db, account, pid)
            row = db.execute('SELECT * FROM pc_exports WHERE id=? AND project_id=?', (eid, pid)).fetchone()
            if not row:
                raise PlanningCenterError('导出文件不存在。', 404)
            path = self.assets_dir / row['file_relpath']
            if not path.is_file():
                raise PlanningCenterError('导出文件已丢失。', 404)
            fname = row['filename']
            mime = 'application/pdf' if fname.lower().endswith('.pdf') else 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            return {'filename': fname, 'mime': mime, 'payload': path.read_bytes()}
