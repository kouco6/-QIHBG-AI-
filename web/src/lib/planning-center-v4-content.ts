import {
  collectEffectiveBoxNodes,
  type SmartBoxBlockOverride,
  type SmartBoxNode,
  type SmartLayoutSpec,
} from '@capability-ui/ppt-slide-skeleton'
import { applyCanvasElementAction, collectCanvasElements, resolveCanvasFieldKey } from './planning-center-elements'
import type { PcContentModel, PcSection, PcStyleLayout, PcTableData } from './planning-center'

export type PcV4FieldFormat = 'paragraph' | 'points' | 'table' | 'tags' | 'image'

export type PcV4PointItem = {
  id: string
  title: string
  metric?: string
  desc: string
}

export type PcV4FieldImage = {
  mediaId?: string
  filename?: string
  url?: string
  caption?: string
}

export type PcV4Field = {
  id: string
  key: string
  label: string
  format: PcV4FieldFormat
  required?: boolean
  hint?: string
  placeholder?: string
  sourceNodeId?: string
  freeItemId?: string
  groupLabel?: string
  compact?: boolean
  preserveEmptyItems?: boolean
  sampleValue?: {
    text?: string
    items?: PcV4PointItem[]
    headers?: string[]
    rows?: string[][]
    tags?: string[]
  }
  deleted?: boolean
  text?: string
  items?: PcV4PointItem[]
  headers?: string[]
  rows?: string[][]
  tags?: string[]
  image?: PcV4FieldImage
}

export type PcV4ManpowerModule = {
  id: string
  stage: '企划' | '开发' | '收尾' | string
  title: string
  headers: string[]
  rows: string[][]
}

export type PcV4Rating = 'A' | 'B' | 'C' | 'D' | '/' | '↓' | '↑'

export type PcV4PageForm = {
  version: 1
  sectionCode: string
  schemaSource?: 'v4-default' | 'layout'
  sourceLayoutId?: string
  sourceLayoutName?: string
  mergeMode?: 'default' | 'merged' | 'split'
  swotMode?: 'SWOT' | 'PEST'
  fields: PcV4Field[]
  ratings?: Record<string, PcV4Rating>
  manpowerModules?: PcV4ManpowerModule[]
  costSyncMeta?: {
    totalPeople: number
    totalDays: number
    manpowerCost: number
    syncedAt?: string
  }
  updatedAt?: string
}

export type V4StandardRow = {
  dim: string
  grade?: PcV4Rating
  D: string
  C: string
  B: string
  A: string
}

export const V4_STANDARDS_12: V4StandardRow[] = [
  {
    dim: '产品线齐全',
    D: '覆盖核心目标场景的1-2个主力产品型号',
    C: '产品系列初具规模，能覆盖主流应用',
    B: '产品线丰富，可满足不同行业和定制需求',
    A: '产品体系完善、模块化、兼容性强，形成生态布局',
  },
  {
    dim: '功能强',
    D: '基础功能，满足基本使用',
    C: '功能较全，对标一线厂家',
    B: '功能丰富且高度集成，可定制',
    A: '功能模块化、智能化，支持生态扩展与互联，特色化功能多',
  },
  {
    dim: '性能稳',
    D: '稳定性高，支持24H高强度运行',
    C: '支持7*24H长期无故障运行，具备冗余与自检能力',
    B: '支持30*24H长期无故障运行，具备冗余与自检能力',
    A: '支持365*24H长期无故障运行，具备冗余与自检能力',
  },
  {
    dim: '控标能力强',
    D: '/',
    C: '具有少量控标点1~3条',
    B: '具有较为丰富控标点，能支持大部分项目控标，不低于10条',
    A: '具备完善控标点矩阵，且短期内不易被超越，具备持续控标点优化能力',
  },
  {
    dim: '应标能力强',
    D: '/',
    C: '具备一定应标能力，支持定制，时间久、费用高',
    B: '具备一定应标能力，支持快速定制，响应快、费用低',
    A: '具备全面、高效、低成本应标能力，主流标书参数均可标品满足',
  },
  {
    dim: '技术先进',
    D: '满足基本技术要求，成熟通用方案',
    C: '采用行业主流先进技术，具备局部优化',
    B: '核心技术领先行业1-2年，拥有多项核心专利',
    A: '掌握行业前沿关键技术，形成高技术壁垒与标准话语权',
  },
  {
    dim: '体验感好',
    D: '基本可用，操作链路清晰无重大阻塞',
    C: '交互友好，满足主流用户习惯与基础工程维护需求',
    B: '用户体验五要素完善，安装/运维/交互显著优于竞品',
    A: '极简零学习成本，全生命周期体验成为行业标杆',
  },
  {
    dim: '外观高档大气',
    D: '公模或基础外观，满足基本结构需求',
    C: '自主外观设计，整体协调耐看',
    B: '家族化工业设计与高质感材质，UI风格统一高端',
    A: '行业标杆级工业设计与界面美学，具备强品牌辨识度',
  },
  {
    dim: '成本优势',
    D: '相比同行业同配置基础款产品，成本不高于行业平均水平',
    C: '核心零部件采购成本降低10%-15%；综合成本低于行业均值5%-10%',
    B: '综合成本低于行业均值10%-15%，具备显著性价比竞争力',
    A: '综合成本远低于行业均值(15%以上)，高端领域实现绝对性价比优势',
  },
  {
    dim: '证书资质全',
    D: '具备产品上市所需的基础资质证书，无上市障碍',
    C: '资质覆盖产品全场景使用需求，具备检测报告与专利',
    B: '具备行业准入与高门槛专项认证，覆盖重点标杆行业',
    A: '具备国内外全场景顶级认证，无任何市场准入壁垒',
  },
  {
    dim: 'AI 智慧力',
    D: '具备基础AI辅助功能，实现核心场景基础智能交互',
    C: '实现智能分析与场景辅助，可量化提升部分环节效率',
    B: '实现智能分析与智能决策进阶功能，可自主适配不同场景',
    A: 'AI能力达行业顶尖水平，联动多设备构建完整AI智慧生态',
  },
  {
    dim: '行业应用场景',
    D: '具备基础单一行业应用，能够满足核心行业应用场景',
    C: '覆盖主攻行业60%以上典型子场景并有样板案例',
    B: '完善当前行业应用所有场景，覆盖率不低于90%',
    A: '成为行业应用标杆，扩展多行业应用且完成规模化落地',
  },
]

export const V4_RATING_OPTIONS: PcV4Rating[] = ['A', 'B', 'C', 'D', '/', '↓', '↑']

export function findStandardsTable(layout?: PcStyleLayout | null): SmartBoxNode | undefined {
  const root = layout?.smartSpec?.root
  if (!root) return
  return collectEffectiveBoxNodes(root).find(n =>
    n.type === 'table' && (n.headers?.length || 0) >= 5 && (n.rows?.length || 0) >= 6,
  )
}

export function resolveStandardsRows(layout?: PcStyleLayout | null, savedTable?: PcTableData): {
  headers: string[]
  rows: V4StandardRow[]
  colMap: { evalCol: number; d: number; c: number; b: number; a: number }
} {
  for (const tbl of [savedTable, findStandardsTable(layout)]) {
    if (tbl?.headers && tbl.rows) {
      const hdrs = tbl.headers.map(h => String(h || '').trim())
      const dIdx = hdrs.findIndex(h => /(^|[:：\s])D($|\s|级)/i.test(h))
      const cIdx = hdrs.findIndex(h => /(^|[:：\s])C($|\s|级)/i.test(h))
      const bIdx = hdrs.findIndex(h => /(^|[:：\s])B($|\s|级)/i.test(h))
      const aIdx = hdrs.findIndex(h => /(^|[:：\s])A($|\s|级)/i.test(h))
      if (dIdx > 0 && cIdx > 0 && bIdx > 0 && aIdx > 0) {
        const rawEvalIdx = hdrs.findIndex((_, idx) => idx > 0 && idx !== dIdx && idx !== cIdx && idx !== bIdx && idx !== aIdx)
        const evalHdr = rawEvalIdx >= 0 ? hdrs[rawEvalIdx] : '等级评估'
        const rows = tbl.rows
          .map(r => {
            const grade = String(r[rawEvalIdx] ?? '').trim() as PcV4Rating
            return {
              dim: String(r[0] || '').trim(),
              grade: V4_RATING_OPTIONS.includes(grade) ? grade : undefined,
              D: String(r[dIdx] ?? '/'),
              C: String(r[cIdx] ?? '/'),
              B: String(r[bIdx] ?? '/'),
              A: String(r[aIdx] ?? '/'),
            }
          })
          .filter(r => tbl === savedTable || r.dim)
        if (rows.length >= 6) {
          // Always place「等级评估」right beside「维度」: [维度, 等级评估, D, C, B, A]
          return {
            headers: [hdrs[0] || '维度', evalHdr, hdrs[dIdx], hdrs[cIdx], hdrs[bIdx], hdrs[aIdx]],
            rows,
            colMap: { evalCol: 1, d: 2, c: 3, b: 4, a: 5 },
          }
        }
      }
    }
  }
  return {
    headers: ['维度', '等级评估', '评定等级:D', '评定等级:C', '评定等级:B', '评定等级:A'],
    rows: V4_STANDARDS_12,
    colMap: { evalCol: 1, d: 2, c: 3, b: 4, a: 5 },
  }
}

export function buildStandardsFullTable(
  ratings: Record<string, PcV4Rating>,
  layout?: PcStyleLayout | null,
  savedTable?: PcTableData,
): PcTableData {
  const { headers, rows: stdRows, colMap } = resolveStandardsRows(layout, savedTable)
  const highlightCells: Record<string, 'accent' | 'badge'> = {}
  const rows = stdRows.map((r, ri) => {
    const grade = ratings?.[r.dim] || r.grade || 'B'
    const rowArr = [r.dim, grade, r.D, r.C, r.B, r.A]
    const targetCol =
      grade === 'D' ? colMap.d : grade === 'C' ? colMap.c : grade === 'B' ? colMap.b : grade === 'A' ? colMap.a : -1
    if (targetCol >= 0) {
      highlightCells[`${ri}:${targetCol}`] = 'accent'
    }
    highlightCells[`${ri}:${colMap.evalCol}`] = 'badge'
    return rowArr
  })
  return { headers, rows, highlightCells }
}

export const V4_FIELD_FORMAT_LABELS: Record<PcV4FieldFormat, string> = {
  paragraph: '自由段落',
  points: '要点列表',
  table: '小表格',
  tags: '标签条',
  image: '配图位',
}

export const MANPOWER_RATE_PER_DAY = 2000

const MANPOWER_HEADERS = ['项目阶段', '负责部门', '主要负责人', '人员', '人员投入（人天）', '预计周期']

function uid(prefix = 'f'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

export function buildDefaultManpowerModules(existingTable?: PcTableData | null): PcV4ManpowerModule[] {
  const rows = existingTable?.rows || []
  const isLegacySeeded = rows.length >= 10
  if (isLegacySeeded) {
    const planRows = rows.filter(r => String(r[0] || '').includes('企划'))
    const closeRows = rows.filter(r => ['产品推广', '项目总结', '认证'].some(k => String(r[0] || '').includes(k)))
    const used = new Set([...planRows, ...closeRows])
    const devRows = rows.filter(r => !used.has(r))
    return [
      {
        id: 'mp-plan',
        stage: '企划',
        title: '项目阶段（企划）',
        headers: [...MANPOWER_HEADERS],
        rows: planRows.length ? deepClone(planRows) : [['企划', '产品企划部', '曾龙斌', '', '', '']],
      },
      {
        id: 'mp-dev',
        stage: '开发',
        title: '项目阶段（开发）',
        headers: [...MANPOWER_HEADERS],
        rows: devRows.length
          ? deepClone(devRows)
          : [
              ['原型及UI设计、跟进', '产品设计部', '胡俊香', '', '', ''],
              ['外观结构设计', '工业设计部', '陈明亮', '', '', ''],
              ['PCB设计', 'EDA设计部', '龚易彤', '', '', ''],
              ['硬件开发', '', '', '', '', ''],
              ['软件开发', '', '', '', '', ''],
              ['产品测试', '测试部', '庄树坚', '', '', ''],
              ['产品体验', '产品企划部', '曾龙斌', '', '', ''],
              ['试产', '工程部', '毛庭国', '1', '7', '顺延25天'],
            ],
      },
      {
        id: 'mp-close',
        stage: '收尾',
        title: '项目阶段（收尾）',
        headers: [...MANPOWER_HEADERS],
        rows: closeRows.length
          ? deepClone(closeRows)
          : [
              ['产品推广', '事业部', '/', '', '', ''],
              ['项目总结', '', '', '', '', ''],
              ['认证', '', '', '', '', ''],
            ],
      },
    ]
  }
  return [
    {
      id: 'mp-plan',
      stage: '企划',
      title: '项目阶段（企划）',
      headers: [...MANPOWER_HEADERS],
      rows: [['企划', '产品企划部', '曾龙斌', '', '', '']],
    },
    {
      id: 'mp-dev',
      stage: '开发',
      title: '项目阶段（开发）',
      headers: [...MANPOWER_HEADERS],
      rows: [
        ['原型及UI设计、跟进', '产品设计部', '胡俊香', '', '', ''],
        ['外观结构设计', '工业设计部', '陈明亮', '', '', ''],
        ['PCB设计', 'EDA设计部', '龚易彤', '', '', ''],
        ['硬件开发', '', '', '', '', ''],
        ['软件开发', '', '', '', '', ''],
        ['产品测试', '测试部', '庄树坚', '', '', ''],
        ['产品体验', '产品企划部', '曾龙斌', '', '', ''],
        ['试产', '工程部', '毛庭国', '1', '7', '顺延25天'],
      ],
    },
    {
      id: 'mp-close',
      stage: '收尾',
      title: '项目阶段（收尾）',
      headers: [...MANPOWER_HEADERS],
      rows: [
        ['产品推广', '事业部', '/', '', '', ''],
        ['项目总结', '', '', '', '', ''],
        ['认证', '', '', '', '', ''],
      ],
    },
  ]
}

export function parseNumericValue(raw: string | undefined): number {
  const s = String(raw || '').trim()
  if (!s) return 0
  const m = s.replace(/,/g, '').match(/-?\d+(\.\d+)?/)
  return m ? Number(m[0]) || 0 : 0
}

export function computeManpowerSummary(modules: PcV4ManpowerModule[] = []): {
  totalPeople: number
  totalDays: number
  manpowerCost: number
  stageBreakdown: { stage: string; people: number; days: number; cost: number }[]
} {
  let totalPeople = 0
  let totalDays = 0
  const stageBreakdown: { stage: string; people: number; days: number; cost: number }[] = []
  for (const mod of modules) {
    let sp = 0
    let sd = 0
    for (const row of mod.rows || []) {
      sp += parseNumericValue(row[3])
      sd += parseNumericValue(row[4])
    }
    totalPeople += sp
    totalDays += sd
    stageBreakdown.push({
      stage: mod.stage,
      people: sp,
      days: sd,
      cost: sd * MANPOWER_RATE_PER_DAY,
    })
  }
  return {
    totalPeople,
    totalDays,
    manpowerCost: totalDays * MANPOWER_RATE_PER_DAY,
    stageBreakdown,
  }
}

export function formatYuanWan(yuan: number): string {
  if (!yuan) return '0 元'
  if (yuan >= 10000) {
    const wan = yuan / 10000
    return `${Number.isInteger(wan) ? wan : wan.toFixed(2)} 万元（¥${yuan.toLocaleString('zh-CN')}）`
  }
  return `¥${yuan.toLocaleString('zh-CN')}`
}

function hydrateItemsFromCm(cm?: PcContentModel | null): PcV4PointItem[] {
  const src = cm?.items || []
  return src
    .filter(it => (it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim())
    .map((it, idx) => ({
      id: `pt_${idx + 1}`,
      title: it.title || '',
      metric: it.metric || '',
      desc: it.desc || '',
    }))
}

function hydrateFirstPhotoFromCm(cm?: PcContentModel | null): PcV4FieldImage | undefined {
  const imgs = cm?.images || {}
  const hit = imgs.photo || Object.values(imgs)[0]
  if (!hit?.url) return undefined
  return {
    mediaId: hit.mediaId,
    filename: hit.filename,
    url: hit.url,
  }
}

/**
 * Build an initialized V4.0 structured form for ANY of the 46 sections,
 * preserving any existing user content in `contentModel` / `table` cleanly.
 */
export function buildInitialV4Form(sec: PcSection, boundLayout?: PcStyleLayout | null): PcV4PageForm {
  const cm = sec.contentModel || {}
  if (cm.v4Form && Array.isArray(cm.v4Form.fields)) {
    return deepClone(cm.v4Form)
  }
  const tbl = sec.table || {}
  const existingItems = hydrateItemsFromCm(cm)
  const existingPhoto = hydrateFirstPhotoFromCm(cm)
  const headline = (cm.headline || '').trim()

  if (sec.code === 'standards') {
    const ratings: Record<string, PcV4Rating> = {}
    const nodeId = findStandardsTable(boundLayout)?.id
    const saved = (nodeId && cm.blocks?.[nodeId]) || tbl
    const tblRows = saved.rows || []
    const stdRows = resolveStandardsRows(boundLayout, saved).rows
    for (const row of stdRows) {
      const hit = tblRows.find(r => String(r[0] || '').trim() === row.dim)
      const c1 = hit ? (String(hit[1] || '').trim() as PcV4Rating) : ('B' as PcV4Rating)
      const cLast = hit ? (String(hit[hit.length - 1] || '').trim() as PcV4Rating) : ('B' as PcV4Rating)
      ratings[row.dim] = V4_RATING_OPTIONS.includes(c1)
        ? c1
        : (V4_RATING_OPTIONS.includes(cLast) ? cLast : 'B')
    }
    return {
      version: 1,
      sectionCode: 'standards',
      ratings,
      fields: [
        {
          id: 'std-note',
          key: 'summary',
          label: '评定说明（可选）',
          format: 'paragraph',
          hint: '如需补充本次企划整体对标阶段说明，可在此简述。',
          text: headline,
        },
      ],
    }
  }

  if (sec.code === 'manpower') {
    return {
      version: 1,
      sectionCode: 'manpower',
      manpowerModules: buildDefaultManpowerModules(tbl),
      fields: [
        {
          id: 'mp-note',
          key: 'manpower_note',
          label: '周期与倒推说明（可选）',
          format: 'paragraph',
          hint: '如：按主导发布节点倒推各部门里程碑，人力成本按 2000 元/人天测算。',
          text: headline,
        },
      ],
    }
  }

  if (sec.code === 'cost') {
    const defaultRows = tbl.rows?.length
      ? deepClone(tbl.rows)
      : [
          ['研发总成本', '', '人力成本 + 损耗与模具成本'],
          ['人力成本（2000元/人天）', '', '总人数 / 总人天 / 周期（可从人力周期同步）'],
          ['损耗与模具成本', '', '样机材料 / 工具仪器 / 模具（参考硬件资源）'],
          ['年度持续维护投入', '', '维护人员 + 认证/云资源 3 年平均年费'],
        ]
    return {
      version: 1,
      sectionCode: 'cost',
      fields: [
        {
          id: 'cost-summary',
          key: 'cost_conclusion',
          label: '成本测算结论',
          format: 'paragraph',
          required: true,
          hint: '一句话概括研发总预算、人力与损耗占比以及成本可控性判断。',
          text: headline,
        },
        {
          id: 'cost-table',
          key: 'cost_breakdown',
          label: '研发总成本明细表',
          format: 'table',
          required: true,
          headers: tbl.headers?.length ? [...tbl.headers] : ['成本科目', '预估金额/数值', '测算明细与口径'],
          rows: defaultRows,
        },
      ],
    }
  }

  if (sec.code === 'overview') {
    return {
      version: 1,
      sectionCode: 'overview',
      mergeMode: 'default',
      fields: [
        {
          id: 'ov-source',
          key: 'source',
          label: '需求来源与一句话综述',
          format: 'paragraph',
          required: true,
          hint: '说明需求来源（市场/大客户/战略补齐）并用一句话概括本系统解决的核心问题。',
          text: headline,
        },
        {
          id: 'ov-highlights',
          key: 'composition_highlights',
          label: '系统组成与核心亮点',
          format: 'points',
          required: true,
          hint: '支持拆分为要点列表，也可一键切换为「自由段落」或「小表格」自由发挥。',
          items: existingItems.length
            ? existingItems
            : [
                { id: 'pt_1', title: '系统组成', metric: '', desc: '' },
                { id: 'pt_2', title: '核心亮点', metric: '', desc: '' },
                { id: 'pt_3', title: '研发原因', metric: '', desc: '' },
              ],
        },
        {
          id: 'ov-scenes',
          key: 'scenarios',
          label: '典型应用场景',
          format: 'tags',
          hint: '回车或逗号分隔添加核心落地场景标签。',
          tags: [],
        },
        {
          id: 'ov-photo',
          key: 'photo',
          label: '系统示意图 / 产品实拍（可选）',
          format: 'image',
          image: existingPhoto,
        },
      ],
    }
  }

  if (sec.code === 'positioning') {
    return {
      version: 1,
      sectionCode: 'positioning',
      fields: [
        {
          id: 'pos-summary',
          key: 'positioning_summary',
          label: '总体定位判断',
          format: 'paragraph',
          text: headline,
          hint: '一句话定位产品在目标市场中的位置与核心差异化。',
        },
        {
          id: 'pos-dims',
          key: 'positioning_dims',
          label: '市场 / 客户 / 用户 / 场景定位',
          format: 'points',
          required: true,
          items: existingItems.length
            ? existingItems
            : [
                { id: 'pt_1', title: '目标市场与客户', metric: '', desc: '' },
                { id: 'pt_2', title: '核心目标用户', metric: '', desc: '' },
                { id: 'pt_3', title: '高频目标场景', metric: '', desc: '' },
              ],
        },
      ],
    }
  }

  if (sec.code === 'value') {
    return {
      version: 1,
      sectionCode: 'value',
      fields: [
        {
          id: 'val-summary',
          key: 'value_summary',
          label: '核心价值总述（可选）',
          format: 'paragraph',
          text: headline,
        },
        {
          id: 'val-three',
          key: 'three_values',
          label: '三维度增量价值',
          format: 'points',
          required: true,
          items: existingItems.length
            ? existingItems
            : [
                { id: 'pt_1', title: '对公司价值', metric: '', desc: '' },
                { id: 'pt_2', title: '对客户价值', metric: '', desc: '' },
                { id: 'pt_3', title: '对用户价值', metric: '', desc: '' },
              ],
        },
      ],
    }
  }

  if (sec.code === 'policy-pos' || sec.code === 'policy-neg') {
    const isNeg = sec.code === 'policy-neg'
    return {
      version: 1,
      sectionCode: sec.code,
      mergeMode: isNeg ? 'split' : 'merged',
      fields: [
        {
          id: 'pol-conclusion',
          key: 'policy_conclusion',
          label: '政策核心结论（可选）',
          format: 'paragraph',
          text: headline,
          hint: '提炼政策导向对本项目立项的核心利好或合规要求。',
        },
        ...(isNeg
          ? []
          : [
              {
                id: 'pol-pos',
                key: 'positive_policies',
                label: '积极政策与财政扶持',
                format: 'points' as PcV4FieldFormat,
                required: true,
                items: existingItems.length
                  ? existingItems
                  : [
                      { id: 'pt_1', title: '国家级/部委政策', metric: '强利好', desc: '' },
                      { id: 'pt_2', title: '行业专项与财政资金', metric: '预算支持', desc: '' },
                    ],
              },
            ]),
        {
          id: 'pol-neg',
          key: 'negative_policies',
          label: isNeg ? '消极政策与合规风险' : '消极政策 / 限制要求（无项可删除）',
          format: 'points',
          items: isNeg && existingItems.length
            ? existingItems
            : [{ id: 'pt_neg_1', title: '限制性政策与合规门槛', metric: '需关注', desc: '' }],
        },
      ],
    }
  }

  if (sec.code === 'swot') {
    return {
      version: 1,
      sectionCode: 'swot',
      swotMode: 'SWOT',
      fields: [
        {
          id: 'swot-quad',
          key: 'swot_matrix',
          label: 'SWOT 四维分析（默认不带总结框）',
          format: 'points',
          required: true,
          items: existingItems.length === 4
            ? existingItems
            : [
                { id: 's', title: 'S · 内部优势', metric: '优势', desc: '' },
                { id: 'w', title: 'W · 内部劣势', metric: '短板', desc: '' },
                { id: 'o', title: 'O · 外部机会', metric: '机会', desc: '' },
                { id: 't', title: 'T · 外部威胁', metric: '威胁', desc: '' },
              ],
        },
      ],
    }
  }

  if (sec.code === 'market-size' || sec.code === 'market-bids') {
    const isBids = sec.code === 'market-bids'
    return {
      version: 1,
      sectionCode: sec.code,
      fields: [
        {
          id: 'mkt-conclusion',
          key: isBids ? 'bids_conclusion' : 'market_conclusion',
          label: isBids ? '标书与销售核心结论' : '大市场规模核心结论',
          format: 'paragraph',
          required: true,
          hint: isBids
            ? '提炼招投标总数量、中标金额区间、主流单价及历史销售参考。'
            : '提炼行业总规模、年复合增长率（CAGR）与我司可触达细分空间，标明数据来源。',
          text: headline,
        },
        {
          id: 'mkt-metrics',
          key: 'key_figures',
          label: '关键规模数据',
          format: 'points',
          items: existingItems.length
            ? existingItems
            : isBids
              ? [
                  { id: 'pt_1', title: '年度标讯总量', metric: '', desc: '' },
                  { id: 'pt_2', title: '平均中标金额', metric: '', desc: '' },
                ]
              : [
                  { id: 'pt_1', title: '行业总体规模', metric: '', desc: '' },
                  { id: 'pt_2', title: '可触达细分空间', metric: '', desc: '' },
                ],
        },
        {
          id: 'mkt-chart',
          key: 'data_screenshot',
          label: '数据截图 / 图表（1~2 张）',
          format: 'image',
          image: existingPhoto,
        },
      ],
    }
  }

  // Universal smart initialization for all other 52 V4.0 pages
  const isDividerPage = sec.layout_type === 'divider' || sec.code.startsWith('divider-')
  const isFramePage = isDividerPage || sec.code === 'cover' || sec.code === 'toc' || sec.code === 'ending'
  const fields: PcV4Field[] = []
  if (!isFramePage) {
    fields.push({
      id: 'gen-summary',
      key: 'summary',
      label: '本页核心结论',
      format: 'paragraph',
      hint: sec.guidance || '用一句话概括本页要表达的核心结论。',
      text: headline,
    })
  } else {
    fields.push({
      id: 'frame-sub',
      key: 'subtitle',
      label:
        sec.code === 'cover'
          ? '副标题 / 项目定位'
          : sec.code === 'ending'
            ? '致谢语'
            : isDividerPage
              ? '本章导语 / 副标题（可选）'
              : '目录导语',
      format: 'paragraph',
      text: headline || (sec.code === 'ending' ? '感谢您观看' : ''),
    })
    if (sec.code === 'cover' || sec.code === 'ending') {
      fields.push({
        id: 'frame-meta',
        key: 'cover_meta',
        label: '汇报部门与年月',
        format: 'paragraph',
        text: cm.coverMeta || '',
      })
    }
  }

  if (tbl.headers && tbl.headers.length > 0) {
    fields.push({
      id: 'gen-table',
      key: 'main_table',
      label: `${sec.title} · 明细表`,
      format: 'table',
      required: true,
      headers: [...tbl.headers],
      rows: tbl.rows?.length ? deepClone(tbl.rows) : [tbl.headers.map(() => '')],
    })
  } else if (!isFramePage) {
    fields.push({
      id: 'gen-points',
      key: 'main_points',
      label: '核心内容拆解',
      format: 'points',
      items: existingItems.length
        ? existingItems
        : [
            { id: 'pt_1', title: '要点一', metric: '', desc: '' },
            { id: 'pt_2', title: '要点二', metric: '', desc: '' },
            { id: 'pt_3', title: '要点三', metric: '', desc: '' },
          ],
    })
  }

  if (existingPhoto) {
    fields.push({
      id: 'gen-photo',
      key: 'photo',
      label: '配图 / 示意图',
      format: 'image',
      image: existingPhoto,
    })
  }

  return {
    version: 1,
    sectionCode: sec.code,
    fields,
  }
}

/** Lossless format conversion: paragraph <-> points <-> table <-> tags without dropping user text! */
export function convertV4FieldFormat(field: PcV4Field, nextFormat: PcV4FieldFormat): PcV4Field {
  if (field.format === nextFormat) return field
  const next: PcV4Field = { ...deepClone(field), format: nextFormat }

  // Extract normalized text lines / pairs from current format
  let plainLines: string[] = []
  let pairs: { title: string; metric: string; desc: string }[] = []

  if (field.format === 'paragraph') {
    plainLines = String(field.text || '')
      .split(/\n+/)
      .map(s => s.trim())
      .filter(Boolean)
    pairs = plainLines.map((line, i) => {
      const m = line.match(/^([^：:]{1,20})[：:]\s*(.+)$/)
      if (m) return { title: m[1].trim(), metric: '', desc: m[2].trim() }
      return { title: `要点 ${i + 1}`, metric: '', desc: line }
    })
  } else if (field.format === 'points') {
    pairs = (field.items || []).map(it => ({
      title: (it.title || '').trim(),
      metric: (it.metric || '').trim(),
      desc: (it.desc || '').trim(),
    }))
    plainLines = pairs
      .filter(p => p.title || p.desc)
      .map(p => (p.title && p.desc ? `${p.title}：${p.desc}` : p.title || p.desc))
  } else if (field.format === 'table') {
    const rows = (field.rows || []).filter(r => r.some(c => String(c || '').trim()))
    pairs = rows.map(r => ({
      title: String(r[0] || '').trim(),
      metric: r.length >= 3 ? String(r[1] || '').trim() : '',
      desc: r.slice(r.length >= 3 ? 2 : 1).map(c => String(c || '').trim()).filter(Boolean).join(' · '),
    }))
    plainLines = rows.map(r => r.map(c => String(c || '').trim()).filter(Boolean).join('｜'))
  } else if (field.format === 'tags') {
    plainLines = (field.tags || []).map(t => t.trim()).filter(Boolean)
    pairs = plainLines.map(t => ({ title: t, metric: '', desc: '' }))
  }

  if (nextFormat === 'paragraph') {
    next.text = plainLines.join('\n')
  } else if (nextFormat === 'points') {
    next.items = pairs.length
      ? pairs.map((p, i) => ({ id: uid(`pt${i}`), title: p.title || `要点 ${i + 1}`, metric: p.metric, desc: p.desc }))
      : [{ id: uid('pt'), title: '核心要点', metric: '', desc: '' }]
  } else if (nextFormat === 'table') {
    next.headers = field.headers?.length ? field.headers : ['项目 / 维度', '亮点指标', '详细说明']
    next.rows = pairs.length
      ? pairs.map(p => [p.title, p.metric, p.desc])
      : [['', '', '']]
  } else if (nextFormat === 'tags') {
    next.tags = plainLines.length
      ? plainLines.flatMap(l => l.split(/[、,，;；/｜|]+/)).map(s => s.trim()).filter(Boolean)
      : []
  } else if (nextFormat === 'image') {
    next.image = field.image || { caption: plainLines[0] || '' }
  }
  return next
}

/** Check whether a field has any meaningful non-empty user content. */
export function isV4FieldFilled(f: PcV4Field): boolean {
  if (f.deleted) return false
  if (f.format === 'paragraph') return Boolean((f.text || '').trim())
  if (f.format === 'points') {
    return (f.items || []).some(it => Boolean((it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim()))
  }
  if (f.format === 'table') {
    return (f.rows || []).some(r => r.some(c => String(c || '').trim().length > 0))
  }
  if (f.format === 'tags') return (f.tags || []).some(t => t.trim().length > 0)
  if (f.format === 'image') return Boolean(f.image?.url)
  return false
}

function replaceFreeTextRuns<T extends { text: string }>(runs: T[], before: string, after: string): T[] {
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
  let suffix = 0
  while (suffix < before.length - prefix && suffix < after.length - prefix &&
    before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++

  let offset = 0
  const head: T[] = []
  const tail: T[] = []
  for (const run of runs) {
    const end = offset + run.text.length
    if (offset < prefix) head.push({ ...run, text: run.text.slice(0, prefix - offset) })
    if (end > before.length - suffix) tail.push({ ...run, text: run.text.slice(Math.max(0, before.length - suffix - offset)) })
    offset = end
  }
  const inserted = after.slice(prefix, after.length - suffix)
  return [...head, ...(inserted ? [{ ...(head.at(-1) || tail[0] || runs[0]), text: inserted }] : []), ...tail]
}

/**
 * Real-time projection from V4.0 structured content form -> Slide ContentModel + TableData.
 * Guarantees both `🎨 排版` live canvas AND native `.pptx` export stay 100% synchronized.
 */
export function projectV4FormToSlide(
  form: PcV4PageForm,
  prevCm: PcContentModel,
  prevTable: PcTableData,
  targetLayout?: PcStyleLayout | null,
  updateLinkedObjectsOnly = false,
): { nextCm: PcContentModel; nextTable: PcTableData } {
  let nextCm: PcContentModel = deepClone(prevCm || {})
  for (const field of form.fields || []) {
    const targetKey = resolveCanvasFieldKey(field, nextCm, targetLayout)
    if (!targetKey) continue
    const key = 'field:' + field.id
    if (field.deleted) nextCm = applyCanvasElementAction(nextCm, { type: 'remove', key, label: field.label, keys: [targetKey] }, targetLayout)
    else if (nextCm.elementRemovals?.[key]) nextCm = applyCanvasElementAction(nextCm, { type: 'restore', key }, targetLayout)
  }
  nextCm.v4Form = deepClone({ ...form, updatedAt: new Date().toISOString() })
  let nextTable: PcTableData = deepClone(prevTable || {})

  // Sync V4 fields linked to canvas free/cloned items (bidirectional with Ctrl+C/V & Insert!)
  if (Array.isArray(nextCm.freeItems) && nextCm.freeItems.length > 0) {
    const linkedByFreeId = new Map<string, PcV4Field>()
    for (const f of form.fields || []) {
      if (f.freeItemId) linkedByFreeId.set(f.freeItemId, f)
    }
    if (linkedByFreeId.size > 0) {
      nextCm.freeItems = nextCm.freeItems
        .filter(fi => {
          const lf = linkedByFreeId.get(fi.id)
          return !(lf && lf.deleted)
        })
        .map(fi => {
          const lf = linkedByFreeId.get(fi.id)
          if (!lf) return fi
          if (fi.kind === 'table') {
            if (lf.format !== 'table' || !lf.headers?.length) return fi
            const columns = lf.headers.length
            return { ...fi, cells: [lf.headers, ...(lf.rows || [])].map(row => Array.from({ length: columns }, (_, i) => row[i] || '')) }
          }
          if (fi.kind === 'image') {
            if (lf.image?.url) {
              return { ...fi, mediaId: lf.image.mediaId, filename: lf.image.filename, url: lf.image.url }
            }
            return fi
          }
          const nextTxt = lf.text ?? ''
          const prevTxt = fi.runs?.length ? fi.runs.map(r => r.text || '').join('') : (fi.text ?? '')
          if (nextTxt !== prevTxt) {
            const runs = fi.runs?.length ? replaceFreeTextRuns(fi.runs, prevTxt, nextTxt) : undefined
            return { ...fi, text: nextTxt, runs }
          }
          return fi
        })
    }
  }

  if (updateLinkedObjectsOnly) return { nextCm, nextTable }

  const activeFields = (form.fields || []).filter(f => !f.deleted && !f.freeItemId)

  // Special case: P02/P04 12-dimension standards matrix (preserve ALL rating levels D/C/B/A + highlight target cell!)
  if (form.sectionCode === 'standards' && form.ratings) {
    const summaryField = activeFields.find(f => f.format === 'paragraph')
    if (summaryField?.text !== undefined) nextCm.headline = summaryField.text.trim()
    const nodeId = findStandardsTable(targetLayout)?.id
    const saved = (nodeId && prevCm.blocks?.[nodeId]) || prevTable
    nextTable = buildStandardsFullTable(form.ratings, targetLayout, saved)
    const stdRows = resolveStandardsRows(targetLayout, nextTable).rows
    const aCount = stdRows.filter(r => form.ratings?.[r.dim] === 'A').length
    const bCount = stdRows.filter(r => form.ratings?.[r.dim] === 'B').length
    nextCm.heroVal = `${aCount}A · ${bCount}B`
    nextCm.heroSub = '产品竞争力 12 大维度目标定级汇总'
    nextCm.items = [
      { title: 'A 级标杆维度', metric: `${aCount} 项`, desc: stdRows.filter(r => form.ratings?.[r.dim] === 'A').map(r => r.dim).join('、') || '暂无' },
      { title: 'B 级领先维度', metric: `${bCount} 项`, desc: stdRows.filter(r => form.ratings?.[r.dim] === 'B').map(r => r.dim).join('、') || '暂无' },
      { title: '基础/其他维度', metric: `${stdRows.length - aCount - bCount} 项`, desc: stdRows.filter(r => !['A', 'B'].includes(form.ratings?.[r.dim] || '')).map(r => r.dim).join('、') || '全部高标达成' },
    ]
    return applyV4BlocksToBoxLayout(nextCm, nextTable, targetLayout)
  }

  // Special case: P42 3-module Manpower table
  if (form.sectionCode === 'manpower' && form.manpowerModules?.length) {
    const summary = computeManpowerSummary(form.manpowerModules)
    const noteField = activeFields.find(f => f.format === 'paragraph')
    nextCm.headline =
      noteField?.text?.trim() ||
      `本项目预计总投入 ${summary.totalPeople} 人、共 ${summary.totalDays} 人天，按 2000 元/人天核算总人力成本 ${formatYuanWan(summary.manpowerCost)}。`
    nextCm.heroVal = formatYuanWan(summary.manpowerCost).split('（')[0]
    nextCm.heroSub = `共 ${summary.totalPeople} 人 · ${summary.totalDays} 人天（2000 元/人天）`
    nextCm.items = summary.stageBreakdown.map(st => ({
      title: `${st.stage}阶段`,
      metric: `${st.days} 人天`,
      desc: `投入 ${st.people} 人，预计人力成本 ${formatYuanWan(st.cost).split('（')[0]}`,
    }))
    const flatRows: string[][] = []
    for (const mod of form.manpowerModules) {
      for (const r of mod.rows || []) {
        if (r.some(c => String(c || '').trim())) {
          flatRows.push([`[${mod.stage}] ${r[0] || ''}`.trim(), r[1] || '', r[2] || '', r[3] || '', r[4] || '', r[5] || ''])
        }
      }
    }
    if (flatRows.length) {
      flatRows.push(['合计', '-', '-', String(summary.totalPeople), String(summary.totalDays), formatYuanWan(summary.manpowerCost).split('（')[0]])
    }
    nextTable = {
      headers: [...MANPOWER_HEADERS],
      rows: flatRows,
    }
    return applyV4BlocksToBoxLayout(nextCm, nextTable, targetLayout)
  }

  // Built-in Cover / Divider / Ending special handling (when NO custom smartSpec layout is bound)
  if (
    !targetLayout?.smartSpec &&
    (form.sectionCode === 'cover' || form.sectionCode === 'ending' || form.sectionCode.startsWith('divider-'))
  ) {
    const sub = activeFields.find(f => f.key === 'subtitle' || f.format === 'paragraph')
    const meta = activeFields.find(f => f.key === 'cover_meta')
    if (sub) nextCm.headline = (sub.text || '').trim()
    if (meta) nextCm.coverMeta = (meta.text || '').trim()
    if (nextCm.defaultCoverObjects && nextCm.freeItems) {
      const linked = new Set((form.fields || []).filter(field => field.freeItemId).map(field => field.freeItemId))
      nextCm.freeItems = nextCm.freeItems.map(item => {
        const text = item.id === 'cover-subtitle' ? nextCm.headline : item.id === 'cover-meta' ? nextCm.coverMeta : undefined
        return text === undefined || linked.has(item.id) ? item : { ...item, text }
      })
    }
    return { nextCm, nextTable }
  }

  // General dynamic field projection
  const paragraphs = activeFields.filter(f => f.format === 'paragraph' && (f.text || '').trim())
  const pointFields = activeFields.filter(f => f.format === 'points')
  const tagFields = activeFields.filter(f => f.format === 'tags' && (f.tags || []).length > 0)
  const tableFields = activeFields.filter(f => f.format === 'table')
  const imageFields = activeFields.filter(f => f.format === 'image' && f.image?.url)

  // 1) Headline from first paragraph (or synthesized)
  if (paragraphs.length > 0) {
    const headline = paragraphs[0].text!.trim()
    if (nextCm.headlineRuns?.length && headline !== nextCm.headline) {
      nextCm.headlineRuns = replaceFreeTextRuns(nextCm.headlineRuns, nextCm.headlineRuns.map(run => run.text).join(''), headline)
    }
    nextCm.headline = headline
  } else if (form.sectionCode === 'swot') {
    nextCm.headline = ''
  }

  // 2) Items from points + extra paragraphs + tags
  const mergedItems: NonNullable<PcContentModel['items']> = []
  for (const pf of pointFields) {
    for (const it of pf.items || []) {
      if (pf.preserveEmptyItems || (it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim()) {
        mergedItems.push({
          title: (it.title || (pf.preserveEmptyItems ? '' : pf.label)).trim(),
          metric: (it.metric || '').trim() || undefined,
          desc: (it.desc || '').trim(),
        })
      }
    }
  }
  // Additional paragraphs beyond the first become clean cards so nothing is dropped
  for (const extraP of paragraphs.slice(1)) {
    mergedItems.push({
      title: extraP.label,
      desc: extraP.text!.trim(),
    })
  }
  for (const tf of tagFields) {
    const cleaned = (tf.tags || []).map(t => t.trim()).filter(Boolean)
    if (cleaned.length) {
      mergedItems.push({
        title: tf.label,
        metric: `${cleaned.length} 项`,
        desc: cleaned.join(' · '),
      })
    }
  }
  if (mergedItems.length > 0) {
    nextCm.items = mergedItems.map((item, index) => {
      const previous = nextCm.items?.[index]
      if (!previous) return item
      return {
        ...previous,
        ...item,
        titleRuns: previous.titleRuns?.length ? replaceFreeTextRuns(previous.titleRuns, previous.titleRuns.map(run => run.text).join(''), item.title || '') : undefined,
        metricRuns: previous.metricRuns?.length ? replaceFreeTextRuns(previous.metricRuns, previous.metricRuns.map(run => run.text).join(''), item.metric || '') : undefined,
        descRuns: previous.descRuns?.length ? replaceFreeTextRuns(previous.descRuns, previous.descRuns.map(run => run.text).join(''), item.desc || '') : undefined,
      }
    })
  } else if (paragraphs.length > 0 && !tableFields.length) {
    // Pure paragraph page: keep single summary item so card layouts never show placeholder dummy text
    nextCm.items = [{ title: paragraphs[0].label, desc: paragraphs[0].text!.trim() }]
  }

  const explicitSummary = activeFields.find(field => field.sourceNodeId === 'headline' && field.format === 'paragraph')
  if (explicitSummary) {
    nextCm.headline = explicitSummary.text || ''
    if (!nextCm.headline) nextCm.headlineRuns = []
  }

  // 3) Hero metric (e.g. cost total or first point metric)
  if (form.sectionCode === 'cost' && tableFields[0]?.rows?.length) {
    const firstVal = String(tableFields[0].rows[0]?.[1] || '').trim()
    if (firstVal) {
      nextCm.heroVal = firstVal
      nextCm.heroSub = String(tableFields[0].rows[0]?.[2] || '研发总成本预估').trim()
    }
  } else if (mergedItems[0]?.metric) {
    nextCm.heroVal = mergedItems[0].metric
    nextCm.heroSub = mergedItems[0].title
  }

  // 4) Table projection
  if (tableFields.length > 0) {
    const tf = tableFields[0]
    nextTable = {
      headers: [...(tf.headers || [])],
      rows: deepClone(tf.rows || []),
    }
  }

  // 5) Image projection (skip global `images.photo` when bound to an explicit smart-box-v4 node ID so logos/other photo slots aren't overwritten)
  const genericImageField = imageFields.find(
    f => !targetLayout?.smartSpec?.root || !f.sourceNodeId || f.sourceNodeId === 'photo' || f.sourceNodeId === 'b_photo',
  )
  if (genericImageField?.image?.url) {
    const im = genericImageField.image
    nextCm.images = {
      ...(nextCm.images || {}),
      photo: {
        mediaId: im.mediaId || '',
        filename: im.filename || 'image.png',
        url: im.url!,
      },
    }
  } else if (!targetLayout?.smartSpec?.root) {
    const anyActiveGenericImg = activeFields.some(f => f.format === 'image' && (!f.sourceNodeId || f.sourceNodeId === 'photo'))
    if (anyActiveGenericImg && imageFields.length === 0 && nextCm.images?.photo) {
      const nextImgs = { ...nextCm.images }
      delete nextImgs.photo
      nextCm.images = Object.keys(nextImgs).length ? nextImgs : undefined
    }
  }

  return applyV4BlocksToBoxLayout(nextCm, nextTable, targetLayout)
}

/**
 * If the active layout is a `smart-box-v4` block tree (custom uploaded or auto-composed),
 * also map `headline` / `items` / `table` / `photo` / deleted-field visibility into its block overrides cleanly.
 */
function applyV4BlocksToBoxLayout(
  nextCm: PcContentModel,
  nextTable: PcTableData,
  targetLayout?: PcStyleLayout | null,
): { nextCm: PcContentModel; nextTable: PcTableData } {
  const root = targetLayout?.smartSpec?.root
  if (!root) return { nextCm, nextTable }

  const nodes = collectEffectiveBoxNodes(root, nextCm.blocks)
  const nodeById = new Map(nodes.map(n => [n.id, n]))
  const blocks: Record<string, SmartBoxBlockOverride> = deepClone(nextCm.blocks || {})
  const hiddenBlocks: Record<string, boolean> = { ...(nextCm.hiddenBlocks || {}) }
  const allFields = nextCm.v4Form?.fields || []

  // 1) Direct 1:1 projection for fields bound to explicit SmartBoxNode IDs (canvas-synced or migrated!)
  let matchedDirectNode = false
  for (const field of allFields) {
    const nid = field.sourceNodeId
    if (!nid || !nodeById.has(nid)) continue
    const node = nodeById.get(nid)!
    matchedDirectNode = true

    // Sync deleted <-> hiddenBlocks so deleting a field in Content mode immediately hides it on canvas & .pptx export!
    if (field.deleted) {
      hiddenBlocks[nid] = true
      continue
    } else if (hiddenBlocks[nid]) {
      delete hiddenBlocks[nid]
    }

    if (field.format === 'paragraph') {
      const val = (field.text || '').trim()
      if (val) {
        const nextOv: SmartBoxBlockOverride = { ...(blocks[nid] || {}), text: val }
        const runs = blocks[nid]?.runs ?? (blocks[nid]?.text === undefined ? node.runs : undefined)
        if (runs?.length) nextOv.runs = replaceFreeTextRuns(runs, runs.map(run => run.text).join(''), val)
        blocks[nid] = nextOv
      } else {
        blocks[nid] = { ...(blocks[nid] || {}), text: '', runs: [] }
      }
    } else if (field.format === 'points') {
      const valid = (field.items || []).filter(it => field.preserveEmptyItems || (it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim())
      if (valid.length > 0) {
        if (node.type === 'tier-cards' || node.type === 'stage-flow' || node.type === 'icon-list') {
          blocks[nid] = {
            ...(blocks[nid] || {}),
            items: valid.map((it, index) => ({
              ...(blocks[nid]?.items?.[index] || node.items?.[index] || {}),
              ...(field.preserveEmptyItems ? { titleRuns: [], metricRuns: [], descRuns: [] } : {}),
              title: it.title || '',
              badge: it.metric || '',
              metric: it.metric || '',
              desc: it.desc || '',
            })),
          }
        } else if (node.type === 'frame' && node.children?.length) {
          const origKids = node.children
          const isBulletFrame = origKids.every(ch => ch.type === 'frame' && ch.direction === 'h' && (ch.children || []).some(x => x.type === 'text'))
          const isPolicyBody = origKids.length >= 2 && origKids.every(ch => ch.type === 'text')

          if (isBulletFrame) {
            // Dynamic SWOT/PEST bullet rows: clone row template [icon shape, text] for any number of items (1..10)
            const tplRow = origKids[0]
            for (const oldRow of origKids) {
              for (const sub of oldRow.children || []) {
                if (blocks[sub.id]?.text !== undefined || blocks[sub.id]?.runs !== undefined) {
                  const cleaned = { ...blocks[sub.id] }
                  delete cleaned.text
                  delete cleaned.runs
                  if (Object.keys(cleaned).length === 0) delete blocks[sub.id]
                  else blocks[sub.id] = cleaned
                }
              }
            }
            const nextRows = valid.map((it, idx) => {
              const rowClone = deepClone(origKids[idx] || tplRow)
              rowClone.id = origKids[idx]?.id || `${nid}_r_${idx + 1}`
              const txtVal = it.title && it.desc ? `${it.title}：${it.desc}` : (it.title || it.desc || '').trim()
              rowClone.children = (rowClone.children || []).map((sub, sIdx) => {
                const subClone = { ...sub, id: origKids[idx]?.children?.[sIdx]?.id || `${rowClone.id}_c_${sIdx + 1}` }
                if (subClone.type === 'text') {
                  delete subClone.runs
                  subClone.text = txtVal
                }
                return subClone
              })
              return rowClone
            })
            blocks[nid] = { ...(blocks[nid] || {}), children: nextRows }
          } else if (isPolicyBody) {
            // Policy card body frame: preserve child[0] (政策名称) + dynamically render 1..N summary paragraphs
            const titleNode = deepClone(origKids[0])
            const titleField = allFields.find(f => !f.deleted && f.sourceNodeId === titleNode.id)
            if (titleField && typeof titleField.text === 'string' && titleField.text.trim()) {
              delete titleNode.runs
              titleNode.text = titleField.text.trim()
            } else if (blocks[titleNode.id]?.text) {
              delete titleNode.runs
              titleNode.text = blocks[titleNode.id].text
            }
            const tplPara = origKids[1]
            const headRunTpl = tplPara.runs?.[0]
            const bodyRunTpl = tplPara.runs?.[1] || tplPara.runs?.[0]
            for (const oldPara of origKids.slice(1)) {
              if (blocks[oldPara.id]?.text !== undefined || blocks[oldPara.id]?.runs !== undefined) {
                const cleaned = { ...blocks[oldPara.id] }
                delete cleaned.text
                delete cleaned.runs
                if (Object.keys(cleaned).length === 0) delete blocks[oldPara.id]
                else blocks[oldPara.id] = cleaned
              }
            }
            const summaryNodes = valid.map((it, idx) => {
              const pClone = deepClone(origKids[idx + 1] || tplPara)
              pClone.id = origKids[idx + 1]?.id || `${nid}_p_${idx + 1}`
              const tTitle = (it.title || '').trim()
              const tDesc = (it.desc || '').trim()
              if (tTitle && tDesc) {
                pClone.runs = [
                  {
                    text: `${tTitle}\n`,
                    pt: headRunTpl?.pt || 13.0,
                    bold: headRunTpl?.bold !== false,
                    color: headRunTpl?.color || 'accent1',
                  },
                  {
                    text: tDesc,
                    pt: bodyRunTpl?.pt || 12.6,
                    color: bodyRunTpl?.color || 'dk1',
                  },
                ]
                delete pClone.text
              } else {
                const singleTxt = tDesc || tTitle
                pClone.runs = [
                  {
                    text: singleTxt,
                    pt: bodyRunTpl?.pt || 12.6,
                    color: bodyRunTpl?.color || 'dk1',
                  },
                ]
                delete pClone.text
              }
              return pClone
            })
            blocks[nid] = { ...(blocks[nid] || {}), children: [titleNode, ...summaryNodes] }
          }
        } else if (node.type === 'text' || node.type === 'banner' || node.type === 'shape') {
          const nextOv: SmartBoxBlockOverride = {
            ...(blocks[nid] || {}),
            text: valid.map(it => (it.title && it.desc ? `${it.title}：${it.desc}` : it.title || it.desc)).join('\n'),
          }
          delete nextOv.runs
          blocks[nid] = nextOv
        }
      } else {
        blocks[nid] = { ...(blocks[nid] || {}), items: [], ...(node.type === 'frame' ? { children: [] } : {}), text: '', runs: [] }
      }
    } else if (field.format === 'tags') {
      const cleaned = (field.tags || []).map(t => t.trim()).filter(Boolean)
      if (cleaned.length > 0) {
        if (node.type === 'tag-bar') {
          blocks[nid] = { ...(blocks[nid] || {}), tags: cleaned }
        } else if (node.type === 'repeat' && node.children?.length) {
          const templateChild = node.children[0]
          // Clear any stale per-child text overrides so repeat children render the updated tags cleanly
          for (const origCh of node.children) {
            if (blocks[origCh.id]?.text !== undefined) {
              const cOv = { ...blocks[origCh.id] }
              delete cOv.text
              delete cOv.runs
              if (Object.keys(cOv).length === 0) delete blocks[origCh.id]
              else blocks[origCh.id] = cOv
            }
          }
          blocks[nid] = {
            ...(blocks[nid] || {}),
            children: cleaned.map((tg, idx) => ({
              ...deepClone(node.children?.[idx] || templateChild),
              id: node.children?.[idx]?.id || `${nid}_item_${idx + 1}`,
              text: tg,
            })),
          }
        } else if (node.type === 'text' || node.type === 'shape' || node.type === 'banner') {
          const nextOv: SmartBoxBlockOverride = { ...(blocks[nid] || {}), text: cleaned.join(' · ') }
          delete nextOv.runs
          blocks[nid] = nextOv
        }
      } else {
        blocks[nid] = { ...(blocks[nid] || {}), tags: [], ...(node.type === 'repeat' ? { children: [] } : {}), text: '', runs: [] }
      }
    } else if (field.format === 'table') {
      if (node.type === 'table') {
        const hdrs = field.headers?.length ? [...field.headers] : (node.headers ? [...node.headers] : [])
        const rws = deepClone(field.rows || [])
        blocks[nid] = { ...(blocks[nid] || {}), headers: hdrs, rows: rws }
        if (!nextTable.headers?.length) {
          nextTable = { headers: hdrs, rows: rws }
        }
      }
    } else if (field.format === 'image') {
      const key = nid === 'b_photo' ? 'photo' : `photo:${nid}`
      if (field.image?.url) {
        nextCm.images = {
          ...(nextCm.images || {}),
          [key]: {
            mediaId: field.image.mediaId || '',
            filename: field.image.filename || 'image.png',
            url: field.image.url,
          },
        }
      } else if (nextCm.images?.[key]) {
        const nextImgs = { ...nextCm.images }
        delete nextImgs[key]
        nextCm.images = Object.keys(nextImgs).length ? nextImgs : undefined
      }
    }
  }

  // 1b) Special multi-table sync for P42 Manpower (3 modules + totals bar -> 4 stacked tables on P34)
  if (nextCm.v4Form?.sectionCode === 'manpower' && nextCm.v4Form.manpowerModules?.length) {
    const tblNodes = nodes.filter(n => n.type === 'table')
    if (tblNodes.length >= nextCm.v4Form.manpowerModules.length) {
      nextCm.v4Form.manpowerModules.forEach((mod, idx) => {
        const tn = tblNodes[idx]
        if (!tn) return
        blocks[tn.id] = {
          ...(blocks[tn.id] || {}),
          headers: [...mod.headers],
          rows: deepClone(mod.rows),
        }
      })
      const totTbl = tblNodes[nextCm.v4Form.manpowerModules.length]
      if (totTbl) {
        const ms = computeManpowerSummary(nextCm.v4Form.manpowerModules)
        blocks[totTbl.id] = {
          ...(blocks[totTbl.id] || {}),
          headers: totTbl.headers?.length ? [...totTbl.headers] : ['合计', '预计完成时间', '投入人员总数(人)', '总人员投入(人天)', '总人力成本'],
          rows: [['总计', '待定', String(ms.totalPeople), String(ms.totalDays), formatYuanWan(ms.manpowerCost).split('（')[0]]],
        }
      }
      matchedDirectNode = true
    }
  }

  // 1c) Special full-matrix + target-grade cell highlight sync for P02 Standards 12-dimension table
  if (nextCm.v4Form?.sectionCode === 'standards' && nextCm.v4Form.ratings) {
    const stdTblNode = findStandardsTable(targetLayout)
    if (stdTblNode) {
      const fullTbl = buildStandardsFullTable(nextCm.v4Form.ratings, targetLayout, nextTable)
      blocks[stdTblNode.id] = {
        ...(blocks[stdTblNode.id] || {}),
        headers: fullTbl.headers,
        rows: fullTbl.rows,
        highlightCells: fullTbl.highlightCells,
      }
      nextTable = fullTbl
      matchedDirectNode = true
    }
  }

  if (matchedDirectNode) {
    nextCm.blocks = Object.keys(blocks).length ? blocks : undefined
    nextCm.hiddenBlocks = Object.keys(hiddenBlocks).length ? hiddenBlocks : undefined
    return { nextCm, nextTable }
  }

  // 2) Fallback semantic projection for generic V4.0 forms -> smart-box-v4 layouts
  const textNodes = nodes.filter(n => (n.type === 'text' || n.type === 'banner') && (n.pt || 12) >= 11)
  if (textNodes[0] && nextCm.headline) {
    const nextOv: SmartBoxBlockOverride = { ...(blocks[textNodes[0].id] || {}), text: nextCm.headline }
    delete nextOv.runs
    blocks[textNodes[0].id] = nextOv
  }

  const listNode = nodes.find(n =>
    n.type === 'tier-cards' || n.type === 'stage-flow' || n.type === 'icon-list',
  )
  if (listNode && nextCm.items?.length) {
    blocks[listNode.id] = {
      ...(blocks[listNode.id] || {}),
      items: nextCm.items.map(it => ({
        title: it.title || '',
        badge: it.metric || '',
        metric: it.metric || '',
        desc: it.desc || '',
      })),
    }
  }

  const tagNode = nodes.find(n => n.type === 'tag-bar')
  const firstTagField = nextCm.v4Form?.fields?.find(f => !f.deleted && f.format === 'tags' && (f.tags || []).length > 0)
  if (tagNode && firstTagField?.tags?.length) {
    blocks[tagNode.id] = { ...(blocks[tagNode.id] || {}), tags: [...firstTagField.tags] }
  }

  const photoNode = nodes.find(n => n.type === 'photo' && !(n.heightCqw && n.heightCqw < 5))
  if (photoNode && nextCm.images?.photo?.url) {
    nextCm.images = {
      ...(nextCm.images || {}),
      [`photo:${photoNode.id}`]: deepClone(nextCm.images.photo),
    }
  }

  nextCm.blocks = Object.keys(blocks).length ? blocks : undefined
  nextCm.hiddenBlocks = Object.keys(hiddenBlocks).length ? hiddenBlocks : undefined
  return { nextCm, nextTable }
}

/**
 * Bidirectional sync: when user edits text/tags/images/visibility directly on the 16:9 canvas in `排版画布` mode,
 * reflect ALL edits (including `smart-box-v4` `cm.blocks`, `cm.images`, and `cm.hiddenBlocks`) back into `v4Form`
 * so switching to `内容填写` is always 100% consistent with what is shown on the canvas.
 */
export function syncCanvasEditsBackToV4Form(
  cm: PcContentModel,
  table: PcTableData,
  boundLayout?: PcStyleLayout | null,
  baseFormOverride?: PcV4PageForm | null,
): PcV4PageForm | undefined {
  const sourceForm = baseFormOverride || cm.v4Form
  if (!sourceForm) return undefined
  const form = deepClone(sourceForm)
  const root = boundLayout?.smartSpec?.root
  const boxNodes = root ? collectEffectiveBoxNodes(root, cm.blocks) : []
  const nodeById = new Map(boxNodes.map(n => [n.id, n]))

  if (!['standards', 'manpower'].includes(form.sectionCode)) {
    const inventory = collectCanvasElements(cm, boundLayout)
    const byId = new Map(inventory.map(element => [element.key, element]))
    const bound = new Set(form.fields.map(field => field.sourceNodeId).filter(Boolean))
    for (const element of inventory) {
      const node = element.node
      if (!node || bound.has(node.id) || !['text', 'banner'].includes(node.type)) continue
      let parent = element.parent
      let covered = false
      while (parent) {
        if (bound.has(parent)) { covered = true; break }
        parent = byId.get(parent)?.parent
      }
      if (covered) continue
      const ov = cm.blocks?.[node.id]
      const text = ov?.text ?? (ov?.runs ?? node.runs)?.map(run => run.text).join('') ?? node.text ?? ''
      form.fields.push({ id: 'canvas_' + node.id, key: 'canvas_' + node.id, label: node.label || '画布文字', sourceNodeId: node.id, format: 'paragraph', text, sampleValue: { text }, deleted: element.hidden })
    }
  }
  const hiddenNodes = new Set(collectCanvasElements(cm, boundLayout).filter(e => e.hidden).map(e => e.key))
  for (const field of form.fields) if (hiddenNodes.has(resolveCanvasFieldKey(field, cm, boundLayout) || '')) field.deleted = true
  let syncedDirectBox = false
  if (root && boxNodes.length > 0) {
    for (const field of form.fields) {
      const nid = field.sourceNodeId
      if (!nid || !nodeById.has(nid)) continue
      const node = nodeById.get(nid)!
      syncedDirectBox = true

      // Sync canvas hidden state -> deleted field
      if (hiddenNodes.has(nid)) {
        field.deleted = true
      }

      const ov = cm.blocks?.[nid]
      if (field.format === 'paragraph') {
        if (ov?.runs && ov.runs.length > 0) {
          field.text = ov.runs.map(r => r.text || '').join('')
        } else if (ov?.text !== undefined) {
          field.text = ov.text
        } else if (node.semanticRole === 'summary' && typeof cm.headline === 'string' && cm.headline.trim()) {
          field.text = cm.headline
        }
      } else if (field.format === 'points') {
        if (ov?.items && ov.items.length > 0) {
          field.items = ov.items.map((it, idx) => ({
            id: field.items?.[idx]?.id || `pt_${idx + 1}`,
            title: it.title || it.badge || '',
            metric: it.metric || it.badge || '',
            desc: it.desc || '',
          }))
        } else if (node.type === 'frame' && (ov?.children?.length || node.children?.length)) {
          const kids = ov?.children ?? node.children ?? []
          const isBulletFrame = kids.length > 0 && kids.every(ch => ch.type === 'frame' && ch.direction === 'h' && (ch.children || []).some(x => x.type === 'text'))
          const isPolicyBody = kids.length >= 2 && kids.every(ch => ch.type === 'text')
          const readNodeTxt = (n: SmartBoxNode) => {
            const cOv = cm.blocks?.[n.id]
            if (cOv?.runs?.length) return cOv.runs.map(r => r.text || '').join('').trim()
            if (cOv?.text !== undefined) return cOv.text.trim()
            if (n.runs?.length) return n.runs.map(r => r.text || '').join('').trim()
            return String(n.text || '').trim()
          }
          if (isBulletFrame && (ov?.children?.length || kids.some(ch => (ch.children || []).some(sub => cm.blocks?.[sub.id]?.text !== undefined || cm.blocks?.[sub.id]?.runs?.length)))) {
            field.items = kids.map((ch, idx) => {
              const txNode = (ch.children || []).find(x => x.type === 'text')
              return {
                id: field.items?.[idx]?.id || `pt_${idx + 1}`,
                title: txNode ? readNodeTxt(txNode) : '',
                metric: '',
                desc: '',
              }
            })
          } else if (isPolicyBody && (ov?.children?.length || kids.slice(1).some(sn => cm.blocks?.[sn.id]?.text !== undefined || cm.blocks?.[sn.id]?.runs?.length))) {
            field.items = kids.slice(1).map((sn, idx) => {
              const cOv = cm.blocks?.[sn.id]
              const effRuns = cOv?.runs ?? sn.runs
              if (effRuns && effRuns.length >= 2 && (String(effRuns[0].text || '').includes('\n') || effRuns[0].bold)) {
                return {
                  id: field.items?.[idx]?.id || `pol_${idx + 1}`,
                  title: String(effRuns[0].text || '').replace(/\n+$/, '').trim(),
                  metric: '',
                  desc: effRuns.slice(1).map(r => r.text || '').join('').trim(),
                }
              }
              const raw = readNodeTxt(sn)
              const nl = raw.indexOf('\n')
              if (nl > 0 && nl <= 28) {
                return {
                  id: field.items?.[idx]?.id || `pol_${idx + 1}`,
                  title: raw.slice(0, nl).trim(),
                  metric: '',
                  desc: raw.slice(nl + 1).trim(),
                }
              }
              return {
                id: field.items?.[idx]?.id || `pol_${idx + 1}`,
                title: '',
                metric: '',
                desc: raw,
              }
            })
          }
        } else if (node.semanticRole === 'primary-list' && Array.isArray(cm.items) && cm.items.length > 0) {
          field.items = cm.items.map((it, idx) => ({
            id: field.items?.[idx]?.id || `pt_${idx + 1}`,
            title: it.title || '',
            metric: it.metric || '',
            desc: it.desc || '',
          }))
        }
      } else if (field.format === 'tags') {
        if (ov?.tags && ov.tags.length > 0) {
          field.tags = [...ov.tags]
        } else if (node.type === 'repeat') {
          const kids = ov?.children ?? node.children ?? []
          const anyChildEdited = Boolean(ov?.children?.length) || kids.some(ch => cm.blocks?.[ch.id]?.text !== undefined || cm.blocks?.[ch.id]?.runs?.length)
          if (anyChildEdited) {
            field.tags = kids
              .map(ch => {
                const chOv = cm.blocks?.[ch.id]
                if (chOv?.runs?.length) return chOv.runs.map(r => r.text || '').join('').trim()
                if (chOv?.text !== undefined) return chOv.text.trim()
                if (ch.runs?.length) return ch.runs.map(r => r.text || '').join('').trim()
                return String(ch.text || '').trim()
              })
              .filter(Boolean)
          }
        } else if (ov?.text !== undefined) {
          field.tags = ov.text.split(/[·、,，;；/｜|\n]+/).map(s => s.trim()).filter(Boolean)
        }
      } else if (field.format === 'table') {
        if (ov?.headers?.length || ov?.rows?.length) {
          if (ov.headers?.length) field.headers = [...ov.headers]
          if (ov.rows?.length) field.rows = deepClone(ov.rows)
        }
      } else if (field.format === 'image') {
        const photoKey = nid === 'b_photo' ? 'photo' : `photo:${nid}`
        const imgRef = cm.images?.[photoKey]
        if (imgRef?.url) {
          field.image = {
            mediaId: imgRef.mediaId,
            filename: imgRef.filename,
            url: imgRef.url,
          }
        } else if (field.image?.url && !imgRef) {
          field.image = {}
        }
      }
    }
  }

  const active = form.fields.filter(f => !f.deleted && !f.freeItemId)

  if (!syncedDirectBox) {
    if (typeof cm.headline === 'string') {
      const firstPara = active.find(f => f.format === 'paragraph' && f.key !== 'cover_meta')
      if (firstPara && cm.headline.trim() && firstPara.text !== cm.headline) {
        firstPara.text = cm.headline
      }
    }

    if (typeof cm.coverMeta === 'string' && cm.coverMeta.trim()) {
      const metaField = active.find(f => f.key === 'cover_meta')
      if (metaField && metaField.text !== cm.coverMeta) {
        metaField.text = cm.coverMeta
      }
    }

    if (cm.images?.photo?.url) {
      const imgField = active.find(f => f.format === 'image')
      if (imgField) {
        imgField.image = {
          mediaId: cm.images.photo.mediaId,
          filename: cm.images.photo.filename,
          url: cm.images.photo.url,
        }
      }
    }

    if (Array.isArray(cm.items) && cm.items.length > 0 && form.sectionCode !== 'standards' && form.sectionCode !== 'manpower') {
      const firstPoints = active.find(f => f.format === 'points')
      if (firstPoints && firstPoints.items) {
        firstPoints.items = cm.items.slice(0, Math.max(firstPoints.items.length, cm.items.length)).map((it, idx) => ({
          id: firstPoints.items?.[idx]?.id || `pt_${idx + 1}`,
          title: it.title || '',
          metric: it.metric || '',
          desc: it.desc || '',
        }))
      }
    }
  }

  if (table?.headers?.length && table.rows?.length && form.sectionCode !== 'standards' && form.sectionCode !== 'manpower') {
    const firstTbl = active.find(f => f.format === 'table')
    if (firstTbl) {
      firstTbl.headers = [...table.headers]
      firstTbl.rows = deepClone(table.rows)
    }
  }

  // Bidirectional sync for canvas free/cloned elements (Ctrl+C/V, Ctrl+D, Insert) -> V4 Content Filling form
  const liveFreeItems = Array.isArray(cm.freeItems) ? cm.freeItems : []
  const liveFreeIds = new Set(liveFreeItems.map(fi => fi.id))
  const archivedFreeIds = new Set(Object.values(cm.elementRemovals || {}).flatMap(entry => entry.freeItems.map(e => e.item.id)))
  form.fields = (form.fields || []).filter(f => !f.freeItemId || liveFreeIds.has(f.freeItemId) || archivedFreeIds.has(f.freeItemId))
  for (const field of form.fields) if (field.freeItemId && !liveFreeIds.has(field.freeItemId)) field.deleted = true
  for (let i = 0; i < liveFreeItems.length; i++) {
    const fi = liveFreeItems[i]
    if (fi.kind === 'line' || (fi.kind === 'shape' && !fi.text && !fi.runs?.length)) continue
    const existingField = form.fields.find(f => f.freeItemId === fi.id)
    const liveTxt = fi.runs?.length ? fi.runs.map(r => r.text || '').join('') : (fi.text || '')
    if (existingField) {
      existingField.deleted = false
      if (fi.kind === 'table') {
        existingField.format = 'table'
        existingField.headers = deepClone(fi.cells?.[0] || [''])
        existingField.rows = deepClone(fi.cells?.slice(1) || [])
      } else if (fi.kind === 'image') {
        existingField.image = fi.url
          ? { mediaId: fi.mediaId, filename: fi.filename, url: fi.url }
          : existingField.image
      } else {
        existingField.text = liveTxt
      }
      if (fi.label?.trim()) existingField.label = `${fi.label.trim()} · ${i + 1}`
    } else {
      const defaultLbl =
        (fi.label?.trim() ? `${fi.label.trim()} · ${i + 1}` : '') ||
        (fi.kind === 'image'
          ? `画布图片 ${i + 1}`
          : fi.kind === 'pill'
            ? `重点胶囊 ${i + 1}`
            : fi.kind === 'shape'
              ? `形状内容框 ${i + 1}`
              : `画布内容框 ${i + 1}`)
      form.fields.push(
        fi.kind === 'image'
          ? {
              id: `v4f_free_${fi.id}`,
              key: `free_${fi.id}`,
              label: defaultLbl,
              format: 'image',
              freeItemId: fi.id,
              groupLabel: '画布新增 / 复制元素',
              image: fi.url ? { mediaId: fi.mediaId, filename: fi.filename, url: fi.url } : {},
            }
          : fi.kind === 'table'
            ? {
              id: 'v4f_free_' + fi.id, key: 'free_' + fi.id, label: defaultLbl, format: 'table', freeItemId: fi.id,
              groupLabel: '画布新增 / 复制元素', headers: deepClone(fi.cells?.[0] || ['']), rows: deepClone(fi.cells?.slice(1) || []),
            }
          : {
              id: `v4f_free_${fi.id}`,
              key: `free_${fi.id}`,
              label: defaultLbl,
              format: 'paragraph',
              freeItemId: fi.id,
              groupLabel: '画布新增 / 复制元素',
              compact: liveTxt.length <= 28 && !liveTxt.includes('\n'),
              text: liveTxt,
            },
      )
    }
  }

  form.updatedAt = new Date().toISOString()
  return form
}

/** Sync P42 Manpower totals directly into P40 Cost form. */
export function applyManpowerSyncToCostForm(
  costForm: PcV4PageForm,
  summary: { totalPeople: number; totalDays: number; manpowerCost: number },
): PcV4PageForm {
  const next = deepClone(costForm)
  next.costSyncMeta = {
    totalPeople: summary.totalPeople,
    totalDays: summary.totalDays,
    manpowerCost: summary.manpowerCost,
    syncedAt: new Date().toISOString(),
  }
  const costTbl = next.fields.find(f => !f.deleted && f.format === 'table')
  if (costTbl && costTbl.rows) {
    const mpCostStr = formatYuanWan(summary.manpowerCost).split('（')[0]
    let mpRowIdx = costTbl.rows.findIndex(r => String(r[0] || '').includes('人力成本'))
    if (mpRowIdx < 0) {
      costTbl.rows.push(['人力成本（2000元/人天）', mpCostStr, ''])
      mpRowIdx = costTbl.rows.length - 1
    }
    costTbl.rows[mpRowIdx][1] = mpCostStr
    costTbl.rows[mpRowIdx][2] = `共 ${summary.totalPeople} 人 / ${summary.totalDays} 人天（来自人力周期评估实时同步）`

    // Recompute total cost if loss row has numeric value
    const lossRow = costTbl.rows.find(r => String(r[0] || '').includes('损耗') || String(r[0] || '').includes('模具'))
    const lossRaw = String(lossRow?.[1] || '')
    const lossYuan = lossRaw.includes('万') ? parseNumericValue(lossRaw) * 10000 : parseNumericValue(lossRaw)
    const totalYuan = summary.manpowerCost + lossYuan
    const totalRowIdx = costTbl.rows.findIndex(r => String(r[0] || '').includes('研发总成本'))
    if (totalRowIdx >= 0) {
      costTbl.rows[totalRowIdx][1] = formatYuanWan(totalYuan).split('（')[0]
      costTbl.rows[totalRowIdx][2] = lossYuan > 0
        ? `人力 ${mpCostStr} + 损耗模具 ${formatYuanWan(lossYuan).split('（')[0]}`
        : `当前含人力 ${mpCostStr}（损耗模具待补充）`
    }
  }
  return next
}

type GptSlotConstraint = {
  roleLabel: string
  displayLabel: string
  sampleText: string
  maxChars: number
  strictShort: boolean
  isEnglish?: boolean
  example: string
  rule: string
}

const FIXED_HEADING_SAMPLES = new Set([
  '项目背景', '项目概述', '核心优势', '核心亮点', '痛点分析', '产品定位',
  '目标场景', '项目价值', '市场规模', '竞品分析', '功能规划', '技术架构',
  '研发计划', '商业模式', '总结', '结论', '需求来源', '应用场景', '系统组成',
])

function extractBoxNodePlainText(node?: SmartBoxNode | null): string {
  if (!node) return ''
  if (node.runs && node.runs.length > 0) {
    return node.runs.map(r => r.text || '').join('').trim()
  }
  return String(node.text || '').trim()
}

function getLayoutNodeMap(layout?: PcStyleLayout | null): Map<string, SmartBoxNode> {
  const root = layout?.smartSpec?.root
  if (!root) return new Map()
  return new Map(collectEffectiveBoxNodes(root).map(n => [n.id, n]))
}

function resolveParagraphGptConstraint(field: PcV4Field, node?: SmartBoxNode | null): GptSlotConstraint {
  const placeholderSample = field.placeholder?.startsWith('版式原文：')
    ? field.placeholder.slice('版式原文：'.length).trim()
    : ''
  const sample = extractBoxNodePlainText(node) || (field.sampleValue?.text || '').trim() || placeholderSample
  const hasNewline = sample.includes('\n')
  const sampleLen = sample.length

  const isAsciiEnglish =
    sampleLen > 0 &&
    sampleLen <= 48 &&
    !hasNewline &&
    /^[A-Za-z0-9\s\-_./|&:+()]+$/.test(sample) &&
    /[A-Za-z]/.test(sample)

  if (isAsciiEnglish) {
    const maxChars = Math.max(24, Math.round(sampleLen * 1.45))
    const displayLabel = field.label === '副标题 / 导语' || field.label.startsWith('文本内容')
      ? '英文标题 / 副标'
      : field.label
    return {
      roleLabel: '英文短副标',
      displayLabel,
      sampleText: sample,
      maxChars,
      strictShort: true,
      isEnglish: true,
      example: sample,
      rule: `英文短副标（建议保持原英文或 2~5 个英文单词，如「${sample}」，严禁改写为中文长句或正文段落）。`,
    }
  }

  const isNumeric =
    sampleLen > 0 &&
    sampleLen <= 12 &&
    !hasNewline &&
    /^[0-9¥$€%+\-.,/~万亿元人天个月周年A-Za-z\s]+$/.test(sample) &&
    /\d/.test(sample)

  if (isNumeric) {
    const maxChars = Math.max(8, sampleLen + 4)
    return {
      roleLabel: '序号 / 核心数字',
      displayLabel: field.label,
      sampleText: sample,
      maxChars,
      strictShort: true,
      example: sample,
      rule: `极短序号或指标数字（严格 ≤ ${maxChars} 字符，如「${sample}」，不可写解释句子）。`,
    }
  }

  const prefixMatch = sample.match(/^([^：:]{2,8})[：:]/)
  const isSmallBadge =
    sampleLen > 0 &&
    !hasNewline &&
    (node?.type === 'shape' ||
      Boolean(node?.widthCqw && node.widthCqw <= 26) ||
      (Boolean(prefixMatch) && sampleLen <= 18))

  if (isSmallBadge) {
    const maxChars = Math.max(10, Math.min(18, sampleLen + 4))
    const displayLabel = field.label.startsWith('文本内容')
      ? (prefixMatch ? `${prefixMatch[1]}标签` : '角标 / 短标签')
      : field.label
    const example = prefixMatch ? `${prefixMatch[1]}：市场/自研` : (sampleLen <= 8 ? sample : sample.slice(0, 8))
    return {
      roleLabel: '短角标 / 小标签',
      displayLabel,
      sampleText: sample,
      maxChars,
      strictShort: true,
      example,
      rule: prefixMatch
        ? `单行小角标（严格 ≤ ${maxChars} 字，保持「${prefixMatch[1]}：简短值」格式，参考原版式「${sample}」，严禁写长句）。`
        : `单行小角标/胶囊标签（严格 ≤ ${maxChars} 字，参考原版式「${sample}」，严禁写长句）。`,
    }
  }

  if (sampleLen > 0 && sampleLen <= 6 && !hasNewline) {
    const isFixedHeading =
      FIXED_HEADING_SAMPLES.has(sample) ||
      field.label.includes('背景标题') ||
      field.label.includes('区标题')
    const maxChars = isFixedHeading ? 8 : Math.max(5, Math.min(8, sampleLen + 2))
    if (isFixedHeading) {
      return {
        roleLabel: '固定/短小标题',
        displayLabel: field.label,
        sampleText: sample,
        maxChars,
        strictShort: true,
        example: sample,
        rule: `区块短小标题（严格 2~6 字，建议保留「${sample}」或同类 4 字短题，严禁写成正文句子）。`,
      }
    }
    return {
      roleLabel: '极短关键词 / 彩块词',
      displayLabel: field.label,
      sampleText: sample,
      maxChars,
      strictShort: true,
      example: `（2~${maxChars}字短词，如：${sample}）`,
      rule: `极短关键词/彩块标题（严格 2~${maxChars} 字纯短词，参考原版式「${sample}」，严禁加冒号或写解释长句，否则会撑爆色块）。`,
    }
  }

  if (sampleLen >= 7 && sampleLen <= 22 && !hasNewline) {
    const minChars = Math.max(4, Math.round(sampleLen * 0.6))
    const maxChars = Math.min(28, Math.max(sampleLen + 4, Math.round(sampleLen * 1.35)))
    return {
      roleLabel: '单行短语 / 副标题',
      displayLabel: field.label,
      sampleText: sample,
      maxChars,
      strictShort: true,
      example: `（${minChars}~${maxChars}字单行短句，参考：${sample}）`,
      rule: `单行短标题/短语（严格 ${minChars}~${maxChars} 字，单行不换行，参考原版式「${sample}」）。`,
    }
  }

  if (sampleLen > 22) {
    const minChars = Math.max(25, Math.round(sampleLen * 0.65))
    const maxChars = Math.min(180, Math.max(minChars + 25, Math.round(sampleLen * 1.15)))
    const snippet = sample.length > 44 ? `${sample.slice(0, 44)}…` : sample
    return {
      roleLabel: '正文段落',
      displayLabel: field.label,
      sampleText: sample,
      maxChars,
      strictShort: false,
      example: `（请填写「${field.label}」正文，严格控制在 ${minChars}~${maxChars} 字）`,
      rule: `正文段落（建议 ${minChars}~${maxChars} 字，言简意赅，参考原版式篇幅与风格：「${snippet}」）。`,
    }
  }

  if (field.compact) {
    return {
      roleLabel: '单行短文本',
      displayLabel: field.label,
      sampleText: '',
      maxChars: 24,
      strictShort: true,
      example: `（请填写「${field.label}」短文本，4~18字）`,
      rule: `单行短文本（严格 ≤ 24 字，不可写长段落）。`,
    }
  }

  return {
    roleLabel: '自由段落',
    displayLabel: field.label,
    sampleText: '',
    maxChars: 110,
    strictShort: false,
    example: `（请填写「${field.label}」精炼结论，35~85字）`,
    rule: `字符串，35~85 字左右，言简意赅适合 PPT 展示。`,
  }
}

function compileV4FormGptSpec(
  form: PcV4PageForm,
  boundLayout?: PcStyleLayout | null,
): { schemaExample: Record<string, unknown>; fieldRules: string[] } {
  const activeFields = (form.fields || []).filter(f => !f.deleted && f.format !== 'image')
  const nodeMap = getLayoutNodeMap(boundLayout)

  const schemaExample: Record<string, unknown> = {}
  const fieldRules: string[] = []

  if (form.sectionCode === 'manpower' && form.manpowerModules?.length) {
    schemaExample.manpowerModules = form.manpowerModules.map(m => ({
      stage: m.stage,
      rows: m.rows.slice(0, 2).map(r => [r[0] || '事项', r[1] || '负责部门', r[2] || '负责人', '1', '10', '2周']),
    }))
    fieldRules.push(
      '- `manpowerModules`：必须按 `企划`、`开发`、`收尾` 三段输出，每行严格 6 列 `[项目阶段, 负责部门, 主要负责人, 人员(纯数字), 人员投入人天(纯数字), 预计周期]`，不要添加「主导」列。',
    )
  } else if (form.sectionCode === 'standards') {
    const stdRows = resolveStandardsRows(boundLayout).rows
    schemaExample.ratings = Object.fromEntries(stdRows.map(r => [r.dim, 'B']))
    fieldRules.push('- `ratings`：12 个竞争力维度逐项给出等级，取值仅限 `A` / `B` / `C` / `D` / `/` / `↓` / `↑`。')
  }

  for (const f of activeFields) {
    const node = f.sourceNodeId ? nodeMap.get(f.sourceNodeId) : undefined
    if (f.format === 'paragraph') {
      const c = resolveParagraphGptConstraint(f, node)
      schemaExample[f.key] = c.example
      fieldRules.push(`- \`${f.key}\`（${c.displayLabel} · ${c.roleLabel}）：${c.rule}`)
    } else if (f.format === 'points') {
      const sampleCount = f.sampleValue?.items?.length || node?.items?.length || f.items?.length || 3
      const sampleItem = f.sampleValue?.items?.[0] || node?.items?.[0]
      const sampleTitleLen = (sampleItem?.title || '').trim().length
      const sampleDescLen = (sampleItem?.desc || '').trim().length
      const titleHint = sampleTitleLen > 0 && sampleTitleLen <= 8 ? `要点标题(2~${Math.max(6, sampleTitleLen + 2)}字)` : '要点标题(4~10字)'
      const descHint = sampleDescLen > 0 ? `核心说明(${Math.max(15, Math.round(sampleDescLen * 0.7))}~${Math.min(75, Math.round(sampleDescLen * 1.2))}字)` : '核心说明(20~50字)'
      schemaExample[f.key] = [
        { title: titleHint, metric: '量化指标/标签(可选)', desc: descHint },
      ]
      fieldRules.push(
        `- \`${f.key}\`（${f.label}，要点列表）：数组（建议 ${sampleCount} 项，严格匹配版式卡片数），每项含 \`title\`、\`metric\`(可选)、\`desc\`。`,
      )
    } else if (f.format === 'table') {
      const headers = f.headers?.length ? f.headers : ['维度', '指标', '说明']
      const sampleRowCount = f.sampleValue?.rows?.length || f.rows?.length || 3
      schemaExample[f.key] = {
        headers,
        rows: [headers.map(h => `示例${h}`)],
      }
      fieldRules.push(
        `- \`${f.key}\`（${f.label}，表格）：对象 \`{ headers, rows }\`，列顺序严格对齐：${headers.join(' | ')}（建议 ${Math.min(8, Math.max(2, sampleRowCount))} 行，每格简短精炼）。`,
      )
    } else if (f.format === 'tags') {
      const sampleTags = f.sampleValue?.tags?.length ? f.sampleValue.tags : (f.tags || [])
      const sampleCount = sampleTags.length || 3
      schemaExample[f.key] = sampleTags.length ? sampleTags.slice(0, 4) : ['标签1', '标签2', '标签3']
      fieldRules.push(
        `- \`${f.key}\`（${f.label}，标签条）：简短字符串数组（建议 ${sampleCount} 项，每项严格 2~6 字）。`,
      )
    }
  }

  return { schemaExample, fieldRules }
}

/** Generate a dynamic, layout-aware schema-locked GPT Prompt matching the exact active fields and visual slot sizes! */
export function buildGptPromptForV4Form(
  projectName: string,
  sectionTitle: string,
  sectionGuidance: string,
  form: PcV4PageForm,
  rawDraft = '',
  boundLayout?: PcStyleLayout | null,
): string {
  const { schemaExample, fieldRules } = compileV4FormGptSpec(form, boundLayout)

  const layoutTitle = boundLayout?.name ? boundLayout.name.replace(/^自适应\s*·\s*/, '').trim() : ''
  const layoutSummary = boundLayout?.smartSpec?.summary || ''

  const lines = [
    `你是一位资深硬件/软件系统产品企划专家。请为企划项目《${projectName}》撰写「${sectionTitle}」页面的结构化 PPT 内容。`,
    sectionGuidance ? `【本页规范】${sectionGuidance}` : '',
    layoutTitle ? `【当前绑定 PPT 版式】${layoutTitle}${layoutSummary ? `（${layoutSummary}）` : ''}` : '',
    '【版式字数铁律（非常重要）】每个字段对应 PPT 上的固定视觉区域：英文副标、短角标、彩块关键词、区块小标题必须严格遵守下方字数与格式要求，绝对不可把短词/小标签写成长句子，否则会撑爆 PPT 版面！',
    '',
    '【输出字段要求（严格按当前页面字段结构与字数限制输出）】',
    ...fieldRules,
    '',
    rawDraft.trim()
      ? `【我提供的原始素材/草稿（请优先基于此提炼整理）】\n${rawDraft.trim()}\n`
      : '【提示】请结合产品企划专业逻辑补全高质量、可量化的业务内容，避免空话套话。\n',
    '【严格输出格式】请只输出一个合法 JSON 代码块，不要附加多余解释：',
    '```json',
    JSON.stringify(schemaExample, null, 2),
    '```',
  ]
  return lines.filter(l => l !== undefined).join('\n')
}

export type GptBatchPageSpec = {
  sectionId: string
  pageKey: string
  pageNo: number
  chapter: string
  code: string
  title: string
  guidance: string
  isFramePage: boolean
  filled: boolean
  form: PcV4PageForm
  boundLayout?: PcStyleLayout | null
}

/**
 * Compile a single unified, layout-aware GPT prompt covering ALL selected/enabled pages in the project.
 * Every page retains its exact bound-layout slot constraints so GPT outputs a batch JSON that fits 1:1.
 */
export function buildGptPromptForSelectedPages(
  projectName: string,
  pages: GptBatchPageSpec[],
  rawDraft = '',
): string {
  if (!pages.length) {
    return `当前未选中任何可生成页面，请先在左侧目录勾选需要生成的企划页面。`
  }

  const pagesSchema: Record<string, Record<string, unknown>> = {}
  const pageSpecBlocks: string[] = []

  pages.forEach((p, idx) => {
    const { schemaExample, fieldRules } = compileV4FormGptSpec(p.form, p.boundLayout)
    if (Object.keys(schemaExample).length === 0) return
    pagesSchema[p.pageKey] = schemaExample

    const layoutTitle = p.boundLayout?.name ? p.boundLayout.name.replace(/^自适应\s*·\s*/, '').trim() : ''
    const headerLine = `### 第 ${String(idx + 1).padStart(2, '0')} 页 · \`${p.pageKey}\`｜${p.title}${p.chapter ? `（${p.chapter}）` : ''}`
    const metaLines = [
      headerLine,
      layoutTitle ? `- 绑定版式：${layoutTitle}` : '',
      p.guidance ? `- 业务规范：${p.guidance}` : '',
      ...fieldRules,
    ].filter(Boolean)
    pageSpecBlocks.push(metaLines.join('\n'))
  })

  const pageCount = Object.keys(pagesSchema).length
  const lines = [
    `你是一位资深硬件/软件系统产品企划专家。请为企划项目《${projectName}》一次性撰写以下共 ${pageCount} 个已选 PPT 页面的结构化内容规格与填充文案。`,
    '【版式字数铁律（非常重要）】每个字段都绑定到 PPT 页面上的固定视觉区块：英文副标、序号数字、单行小角标、2~6 字彩块关键词、区块短小标题必须严格遵守标注字数与格式，严禁把短词/小标签写成长段落，否则会撑爆版面！各页之间请保持产品定位、核心卖点、数据口径前后一致。',
    '',
    rawDraft.trim()
      ? `【项目原始资料 / 需求背景（请全面基于以下资料提炼各页内容）】\n${rawDraft.trim()}\n`
      : '【提示】请围绕该企划项目主题输出专业、量化、逻辑连贯的整套内容，避免空话套话。\n',
    `【各页内容规格与字段约束（共 ${pageCount} 页，按目录顺序）】`,
    pageSpecBlocks.join('\n\n'),
    '',
    '【严格输出格式】请只输出一个合法 JSON 代码块，外层键为 `pages`，内层键严格使用每页标注的 pageKey（如上方反引号内键名），不要遗漏页面，不要附加多余解释：',
    '```json',
    JSON.stringify({ pages: pagesSchema }, null, 2),
    '```',
  ]
  return lines.join('\n')
}

export type GptBatchApplyPageResult = {
  sectionId: string
  pageKey: string
  title: string
  nextForm: PcV4PageForm
  appliedCount: number
  appliedLabels: string[]
  warnings: string[]
}

/**
 * Tolerant multi-page JSON parser for batch GPT replies:
 * Supports `{ pages: { [pageKey]: {...} } }`, top-level `{ [pageKey]: {...} }`,
 * `{ pages: [ { pageKey/code/title, fields? } ] }`, or raw array `[ { pageKey/code/title, ... } ]`.
 */
export function parseBatchGptJson(
  pages: GptBatchPageSpec[],
  rawText: string,
):
  | {
      ok: true
      results: GptBatchApplyPageResult[]
      totalFields: number
      warnings: { pageTitle: string; message: string }[]
    }
  | { ok: false; error: string } {
  const txt = String(rawText || '').trim()
  if (!txt) return { ok: false, error: '请先粘贴 GPT 返回的多页 JSON 内容。' }

  const fenceMatch = txt.match(/```(?:json)?\s*([\s\S]*?)```/i)
  let jsonCandidate = fenceMatch ? fenceMatch[1].trim() : txt
  const firstObj = jsonCandidate.indexOf('{')
  const firstArr = jsonCandidate.indexOf('[')
  if (firstArr >= 0 && (firstObj < 0 || firstArr < firstObj)) {
    const lastArr = jsonCandidate.lastIndexOf(']')
    if (lastArr > firstArr) jsonCandidate = jsonCandidate.slice(firstArr, lastArr + 1)
  } else if (firstObj >= 0) {
    const lastObj = jsonCandidate.lastIndexOf('}')
    if (lastObj > firstObj) jsonCandidate = jsonCandidate.slice(firstObj, lastObj + 1)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonCandidate)
  } catch (e) {
    return { ok: false, error: `JSON 格式有误：${e instanceof Error ? e.message : '无法解析'}` }
  }

  // Normalize incoming payload into Map<key, pageObject>
  const entriesByKey = new Map<string, Record<string, unknown>>()
  const registerEntry = (rawKey: string, val: unknown) => {
    if (!rawKey || !val || typeof val !== 'object' || Array.isArray(val)) return
    const obj = val as Record<string, unknown>
    const body = obj.fields && typeof obj.fields === 'object' && !Array.isArray(obj.fields)
      ? (obj.fields as Record<string, unknown>)
      : obj
    entriesByKey.set(rawKey.trim(), body)
    entriesByKey.set(rawKey.trim().toLowerCase(), body)
  }

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const o = item as Record<string, unknown>
      const k = String(o.pageKey || o.code || o.sectionId || o.title || '').trim()
      if (k) registerEntry(k, o)
    }
  } else if (parsed && typeof parsed === 'object') {
    const rootObj = parsed as Record<string, unknown>
    const pagesNode = rootObj.pages
    if (Array.isArray(pagesNode)) {
      for (const item of pagesNode) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const o = item as Record<string, unknown>
        const k = String(o.pageKey || o.code || o.sectionId || o.title || '').trim()
        if (k) registerEntry(k, o)
      }
    } else if (pagesNode && typeof pagesNode === 'object') {
      for (const [k, v] of Object.entries(pagesNode as Record<string, unknown>)) {
        registerEntry(k, v)
      }
    } else {
      for (const [k, v] of Object.entries(rootObj)) {
        registerEntry(k, v)
      }
    }
  } else {
    return { ok: false, error: '解析结果不是合法的多页 JSON 对象或数组，请检查 GPT 输出。' }
  }

  const results: GptBatchApplyPageResult[] = []
  const allWarnings: { pageTitle: string; message: string }[] = []
  let totalFields = 0

  for (const page of pages) {
    const candidates = [
      page.pageKey,
      page.pageKey.toLowerCase(),
      page.sectionId,
      page.code,
      page.code.toLowerCase(),
      page.title,
      page.title.toLowerCase(),
    ]
    let payload: Record<string, unknown> | undefined
    for (const c of candidates) {
      if (entriesByKey.has(c)) {
        payload = entriesByKey.get(c)
        break
      }
    }
    if (!payload) continue

    const res = parseAndApplyGptJson(page.form, JSON.stringify(payload), page.boundLayout)
    if (!res.ok) continue
    results.push({
      sectionId: page.sectionId,
      pageKey: page.pageKey,
      title: page.title,
      nextForm: res.nextForm,
      appliedCount: res.appliedCount,
      appliedLabels: res.appliedLabels,
      warnings: res.warnings,
    })
    totalFields += res.appliedCount
    for (const w of res.warnings) {
      allWarnings.push({ pageTitle: page.title, message: w })
    }
  }

  if (results.length === 0) {
    return {
      ok: false,
      error: 'JSON 解析成功，但未匹配到任何已选页面键名（如 pages.overview）。请使用上方「多页规格指令」让 GPT 生成。',
    }
  }

  return { ok: true, results, totalFields, warnings: allWarnings }
}

/** Tolerant JSON extractor + field-by-field backfill into PcV4PageForm, with layout-slot overflow detection. */
export function parseAndApplyGptJson(
  form: PcV4PageForm,
  rawText: string,
  boundLayout?: PcStyleLayout | null,
):
  | { ok: true; nextForm: PcV4PageForm; appliedCount: number; appliedLabels: string[]; warnings: string[] }
  | { ok: false; error: string } {
  const txt = String(rawText || '').trim()
  if (!txt) return { ok: false, error: '请先粘贴 GPT 返回的 JSON 内容。' }

  const fenceMatch = txt.match(/```(?:json)?\s*([\s\S]*?)```/i)
  let jsonCandidate = fenceMatch ? fenceMatch[1].trim() : txt
  const firstBrace = jsonCandidate.indexOf('{')
  const lastBrace = jsonCandidate.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    jsonCandidate = jsonCandidate.slice(firstBrace, lastBrace + 1)
  }

  let parsed: Record<string, unknown>
  try {
    const obj = JSON.parse(jsonCandidate)
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, error: '解析结果不是 JSON 对象，请检查 GPT 输出。' }
    }
    parsed = obj as Record<string, unknown>
  } catch (e) {
    return { ok: false, error: `JSON 格式有误：${e instanceof Error ? e.message : '无法解析'}` }
  }

  const next = deepClone(form)
  const appliedLabels: string[] = []
  const warnings: string[] = []
  const nodeMap = getLayoutNodeMap(boundLayout)

  // Handle standards ratings
  if (next.sectionCode === 'standards' && parsed.ratings && typeof parsed.ratings === 'object') {
    const rMap = parsed.ratings as Record<string, unknown>
    next.ratings = next.ratings || {}
    let hits = 0
    for (const row of resolveStandardsRows(boundLayout).rows) {
      const val = String(rMap[row.dim] || '').trim() as PcV4Rating
      if (V4_RATING_OPTIONS.includes(val)) {
        next.ratings[row.dim] = val
        hits += 1
      }
    }
    if (hits > 0) appliedLabels.push(`12大维度评定 (${hits}项)`)
  }

  // Handle 3-module manpower
  if (next.sectionCode === 'manpower' && Array.isArray(parsed.manpowerModules) && next.manpowerModules) {
    let modHits = 0
    for (const incoming of parsed.manpowerModules) {
      if (!incoming || typeof incoming !== 'object') continue
      const inc = incoming as { stage?: string; rows?: unknown[] }
      const target = next.manpowerModules.find(m => m.stage === inc.stage || m.title.includes(String(inc.stage || '')))
      if (target && Array.isArray(inc.rows)) {
        target.rows = inc.rows
          .filter(r => Array.isArray(r))
          .map(r => {
            const arr = (r as unknown[]).map(c => String(c ?? '').trim())
            while (arr.length < 6) arr.push('')
            return arr.slice(0, 6)
          })
        modHits += 1
      }
    }
    if (modHits > 0) appliedLabels.push(`人力三阶段表 (${modHits}段)`)
  }

  // Handle regular fields by key OR by label match
  for (const f of next.fields) {
    if (f.deleted || f.format === 'image') continue
    const val = parsed[f.key] !== undefined ? parsed[f.key] : parsed[f.label]
    if (val === undefined || val === null) continue

    if (f.format === 'paragraph') {
      const nextText = typeof val === 'string' ? val.trim() : JSON.stringify(val)
      f.text = nextText
      appliedLabels.push(f.label)
      const node = f.sourceNodeId ? nodeMap.get(f.sourceNodeId) : undefined
      const constraint = resolveParagraphGptConstraint(f, node)
      if (constraint.strictShort) {
        const hasCjk = /[\u4e00-\u9fff]/.test(nextText)
        if (constraint.isEnglish && hasCjk && nextText.length > 14) {
          warnings.push(`「${constraint.displayLabel}」为英文短副标位（参考「${constraint.sampleText}」），当前填入了 ${nextText.length} 字中文长句`)
        } else if (nextText.length > Math.max(constraint.maxChars + 4, Math.round(constraint.maxChars * 1.5))) {
          warnings.push(`「${constraint.displayLabel}」为${constraint.roleLabel}（建议 ≤${constraint.maxChars} 字），当前 ${nextText.length} 字可能撑爆版式`)
        }
      }
    } else if (f.format === 'points') {
      if (Array.isArray(val)) {
        f.items = val.map((item, idx) => {
          if (typeof item === 'string') {
            return { id: uid(`pt${idx}`), title: `要点 ${idx + 1}`, metric: '', desc: item }
          }
          const o = item as Record<string, unknown>
          return {
            id: uid(`pt${idx}`),
            title: String(o.title || o.name || `要点 ${idx + 1}`).trim(),
            metric: String(o.metric || o.tag || o.value || '').trim(),
            desc: String(o.desc || o.content || o.detail || '').trim(),
          }
        })
        appliedLabels.push(f.label)
      } else if (typeof val === 'string') {
        f.items = val.split(/\n+/).filter(Boolean).map((line, idx) => ({
          id: uid(`pt${idx}`),
          title: `要点 ${idx + 1}`,
          metric: '',
          desc: line.trim(),
        }))
        appliedLabels.push(f.label)
      }
    } else if (f.format === 'table') {
      if (typeof val === 'object' && !Array.isArray(val)) {
        const o = val as { headers?: unknown[]; rows?: unknown[] }
        if (Array.isArray(o.headers) && o.headers.length) {
          f.headers = o.headers.map(h => String(h ?? '').trim())
        }
        if (Array.isArray(o.rows)) {
          const cols = Math.max(1, f.headers?.length || 3)
          f.rows = o.rows
            .filter(r => Array.isArray(r))
            .map(r => {
              const arr = (r as unknown[]).map(c => String(c ?? '').trim())
              while (arr.length < cols) arr.push('')
              return arr.slice(0, cols)
            })
          appliedLabels.push(f.label)
        }
      } else if (Array.isArray(val)) {
        const cols = Math.max(1, f.headers?.length || 3)
        f.rows = val
          .filter(r => Array.isArray(r))
          .map(r => {
            const arr = (r as unknown[]).map(c => String(c ?? '').trim())
            while (arr.length < cols) arr.push('')
            return arr.slice(0, cols)
          })
        appliedLabels.push(f.label)
      }
    } else if (f.format === 'tags') {
      if (Array.isArray(val)) {
        f.tags = val.map(x => String(x ?? '').trim()).filter(Boolean)
        appliedLabels.push(f.label)
      } else if (typeof val === 'string') {
        f.tags = val.split(/[、,，;；\n]+/).map(s => s.trim()).filter(Boolean)
        appliedLabels.push(f.label)
      }
    }
  }

  if (appliedLabels.length === 0) {
    return { ok: false, error: 'JSON 解析成功，但未匹配到本页任何字段键名。请直接复制本弹窗生成的指令给 GPT。' }
  }

  return { ok: true, nextForm: next, appliedCount: appliedLabels.length, appliedLabels, warnings }
}

/** Check whether a layout spec has a specific capability. */
export function inspectLayoutCapabilities(spec?: SmartLayoutSpec | null): {
  hasTable: boolean
  hasPhoto: boolean
  hasHero: boolean
  isSwot: boolean
  minItems: number
  maxItems: number
} {
  if (!spec) {
    return { hasTable: false, hasPhoto: false, hasHero: false, isSwot: false, minItems: 0, maxItems: 6 }
  }
  if (spec.root) {
    const nodes = collectEffectiveBoxNodes(spec.root)
    const hasTable = nodes.some(n => n.type === 'table')
    const hasPhoto = nodes.some(n => n.type === 'photo')
    const hasHero = Boolean(spec.hasHeroMetric) || nodes.some(n => n.type === 'banner' && n.variant === 'dark')
    const listNode = nodes.find(n =>
      n.type === 'tier-cards' || n.type === 'stage-flow' || n.type === 'icon-list' || n.type === 'repeat',
    )
    return {
      hasTable,
      hasPhoto,
      hasHero,
      isSwot: false,
      minItems: listNode ? 1 : 0,
      maxItems: listNode ? 8 : 6,
    }
  }
  return {
    hasTable: Boolean(spec.hasTable || spec.preset === 'kpi-table' || spec.preset === 'hero-kpi-left'),
    hasPhoto: Boolean(spec.hasPhoto || spec.preset === 'process-photo'),
    hasHero: Boolean(spec.hasHeroMetric || spec.preset === 'split-left-hero' || spec.preset === 'hero-kpi-left'),
    isSwot: spec.preset === 'swot-4',
    minItems: Number(spec.minItems ?? 1),
    maxItems: Number(spec.maxItems ?? 6),
  }
}
