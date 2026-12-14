/**
 * Universal Auto-Layout Smart Adaptive Block-Tree Renderer (Flex/Grid + cqw).
 * Powers BOTH:
 * 1) Live 16:9 Studio Stage / Thumbnails / Library Previews (auto-stretching on long text & live ContentModel binding)
 * 2) Full-Screen Visual Adaptive Layout Canvas Editor (select blocks, inline text edit, insert/split rows, drag column ratios)
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { BUSINESS_ICONS } from './ppt-business-icons'
import { BoxInlineRichText } from './ppt-inline-rich-text'
import { PptCanvasTable } from './ppt-canvas-table'
import {
  SmartBoxCanvas,
  collectBoxNodes,
  type SmartBoxBlockOverride,
  type SmartBoxNode,
  type SmartTextRun,
} from './ppt-box-tree'
import type { FreeSlideItem } from './ppt-free-layer'
import type { SlideThemeTokens } from './ppt-slide-skeleton'

export type SmartLayoutPreset =
  | 'three-cols'
  | 'split-left-hero'
  | 'h-bands'
  | 'numbered-2x2'
  | 'swot-4'
  | 'process-photo'
  | 'kpi-table'
  | 'hero-kpi-left'
  | 'custom'

export type SmartBlockType = 'banner' | 'cards' | 'hero' | 'steps' | 'photo' | 'table' | 'swot' | 'graphic'
export type SmartCardTone = 'auto' | 'accent1' | 'accent2' | 'dark' | 'muted'
export type SmartLayoutDensity = 'compact' | 'normal' | 'spacious'
export type SmartCardVariant = 'top-bar' | 'left-bar' | 'soft' | 'minimal'

export type SmartBlockSkin = {
  rotation?: number
  textRuns?: import('./ppt-box-tree').SmartTextRun[]
  bg?: string
  bgAlpha?: number
  gradient?: { from: string; to: string; angle?: number }
  radiusCqw?: number
  borderColor?: string
  borderWidthPx?: number
  borderStyle?: 'solid' | 'dashed'
  shadow?: 'none' | 'sm' | 'md' | 'lg' | 'soft'
  accentBar?: { pos: 'none' | 'top' | 'left' | 'bottom'; color?: string; thicknessCqw?: number }
  paddingCqw?: number
  titlePt?: number
  bodyPt?: number
  metricPt?: number
  textColor?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  lineHeight?: number
  align?: 'left' | 'center' | 'right'
  badgeStyle?: 'pill' | 'square' | 'circle' | 'none'
  connector?: 'none' | 'arrow' | 'chevron' | 'line'
  offsetXPct?: number
  offsetYPct?: number
  widthPct?: number
  heightPct?: number
  zIndex?: number
}

export type SmartLayoutItem = {
  title?: string
  titleRuns?: SmartTextRun[]
  metricRuns?: SmartTextRun[]
  descRuns?: SmartTextRun[]
  badge?: string
  showThumb?: boolean
  thumbCaption?: string
  metric?: string
  desc?: string
  tone?: SmartCardTone
  iconId?: string
  iconAsset?: string
  iconTint?: 'none' | 'accent1' | 'accent2' | 'dk1' | 'lt1'
  skin?: SmartBlockSkin
}

export type SmartBlock = {
  id: string
  type: SmartBlockType
  variant?: string
  columns?: number
  text?: string
  heroVal?: string
  heroSub?: string
  caption?: string
  assetPath?: string
  svgCode?: string
  aspectRatio?: 'auto' | '1/1' | '4/3' | '16/9' | '3/4'
  tintWithTheme?: boolean
  skin?: SmartBlockSkin
  items?: SmartLayoutItem[]
  headers?: string[]
  rows?: string[][]
}

export type SmartRowCol = {
  id: string
  weight: number
  block: SmartBlock
}

export type SmartRow = {
  id: string
  grow?: boolean
  cols: SmartRowCol[]
}

export type SmartLayoutStyle = {
  hideHeadline?: boolean
  density?: SmartLayoutDensity
  splitPct?: number
  cardVariant?: SmartCardVariant
}

export type SmartLayoutContentModel = {
  title?: string
  headline?: string
  headlineRuns?: SmartTextRun[]
  heroVal?: string
  heroSub?: string
  items?: SmartLayoutItem[]
  style?: SmartLayoutStyle
  blockSkins?: Record<string, SmartBlockSkin>
  blocks?: Record<string, SmartBoxBlockOverride>
  images?: Record<string, { mediaId: string; filename: string; url: string; tint?: boolean }>
  freeItems?: FreeSlideItem[]
  defaultCoverObjects?: boolean
  groups?: Record<string, string[]>
  hiddenBlocks?: Record<string, boolean>
}

export type SmartLayoutSpec = {
  engine?: string
  preset: SmartLayoutPreset
  summary?: string
  minItems?: number
  maxItems?: number
  hasPhoto?: boolean
  hasTable?: boolean
  hasHeroMetric?: boolean
  headlineTopic?: string
  itemsTopic?: string
  style?: SmartLayoutStyle
  rows?: SmartRow[]
  root?: SmartBoxNode
  defaultContent?: {
    headline?: string
    heroVal?: string
    heroSub?: string
    items?: SmartLayoutItem[]
    tableHeaders?: string[]
    tableRows?: string[][]
  }
}

export type SmartCanvasEditorProps = {
  selectedBlockId: string | null
  onSelectBlock: (blockId: string | null) => void
  onUpdateBlock: (blockId: string, patch: Partial<SmartBlock>) => void
  onInsertRowAt: (rowIndex: number, blockType: SmartBlockType) => void
  onSplitRow: (rowId: string, colCount: 1 | 2 | 3) => void
  onResizeRowCols: (rowId: string, weights: number[]) => void
  onMoveRow: (rowId: string, delta: -1 | 1) => void
  onDeleteBlock: (blockId: string) => void
}

export const SMART_PRESET_LABELS: Record<SmartLayoutPreset, string> = {
  'three-cols': '三柱指标卡片',
  'split-left-hero': '左深战略卡 + 右弹性行',
  'process-photo': '综述 + 三阶段流程 + 实拍图',
  'h-bands': '横向色块指标带',
  'numbered-2x2': '2×2 编号现代卡',
  'swot-4': '标准四象限 SWOT',
  'kpi-table': '顶指标卡 + 规范拆解表',
  'hero-kpi-left': '左大数字 + 阶梯里程碑表',
  custom: '弹性积木自定义版式',
}

export const SMART_BLOCK_CATALOG: {
  type: SmartBlockType
  label: string
  shortDesc: string
  iconId: string
}[] = [
  { type: 'banner', label: '综述 / 结论条', shortDesc: '顶部左竖条浅底综述，或深色结论通栏', iconId: 'file-text' },
  { type: 'cards', label: '弹性卡片组', shortDesc: '1~5 列横排或 2×2 网格，字多自动伸展', iconId: 'layout-grid' },
  { type: 'hero', label: '深色大数字卡', shortDesc: '深色渐变战略主卡 + 醒目大指标', iconId: 'trending-up' },
  { type: 'steps', label: '流程 / 横向色带', shortDesc: '主题图标阶段条或左侧色块正文带', iconId: 'rocket' },
  { type: 'photo', label: '实拍配图位', shortDesc: '可一键上传替换现场图/产品效果图', iconId: 'sparkles' },
  { type: 'graphic', label: '锁定矢量/原图区', shortDesc: '保留原稿拓扑/环形图 1:1 矢量，文字区自由伸展', iconId: 'layers' },
  { type: 'table', label: '原生数据表', shortDesc: '主题同步表头与斑马纹，支持 Excel 粘贴', iconId: 'bar-chart' },
  { type: 'swot', label: 'SWOT 四象限', shortDesc: 'S / W / O / T 经典四象限弹性卡片', iconId: 'target' },
]

let _uidSeq = 1
export function makeSmartId(prefix: string): string {
  _uidSeq += 1
  return `${prefix}_${Date.now().toString(36)}_${_uidSeq}`
}

export function createDefaultSmartBlock(type: SmartBlockType): SmartBlock {
  const id = makeSmartId('blk')
  if (type === 'banner') {
    return {
      id,
      type: 'banner',
      variant: 'soft',
      text: '一句话概括本页核心结论，文字增多时横幅自动增高伸展。',
    }
  }
  if (type === 'hero') {
    return {
      id,
      type: 'hero',
      variant: 'dark',
      heroVal: 'TOP 1',
      heroSub: '核心战略抓手与阶段性目标摘要说明',
    }
  }
  if (type === 'photo') {
    return {
      id,
      type: 'photo',
      caption: '现场实拍 / 产品效果图位',
    }
  }
  if (type === 'graphic') {
    return {
      id,
      type: 'graphic',
      caption: '1:1 锁定矢量 / 拓扑插图区',
      aspectRatio: 'auto',
      tintWithTheme: true,
      svgCode:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220">'
        + '<circle cx="160" cy="110" r="74" fill="none" stroke="{{accent1}}" stroke-width="10" stroke-dasharray="110 24"/>'
        + '<circle cx="160" cy="110" r="40" fill="{{accent1}}" opacity="0.14"/>'
        + '<circle cx="160" cy="36" r="16" fill="{{accent1}}"/><circle cx="224" cy="147" r="16" fill="{{accent2}}"/><circle cx="96" cy="147" r="16" fill="{{dk1}}"/>'
        + '<text x="160" y="114" text-anchor="middle" font-size="14" font-weight="700" fill="{{dk1}}">核心闭环</text></svg>',
    }
  }
  if (type === 'table') {
    return {
      id,
      type: 'table',
      headers: ['对比维度', '本方案规划', '主流竞品', '差异化优势'],
      rows: [
        ['核心能力', '全栈自主可控', '部分模块依赖外部', '满足硬性准入'],
        ['交付周期', '7 天标准化部署', '25~30 天定制实施', '实施成本减半'],
        ['体验升级', '低延迟多端协同', '单端传统交互', '效率提升 45%'],
      ],
    }
  }
  if (type === 'steps') {
    return {
      id,
      type: 'steps',
      variant: 'icon-card',
      items: [
        { title: '第一阶段 · 筹备与分发', metric: '智能预审', desc: '快速梳理核心要点，建立标准化分发与权限管控流程。' },
        { title: '第二阶段 · 协同与执行', metric: '毫秒级同步', desc: '关键节点实时联动，减少人工干预并保障高并发稳定运行。' },
        { title: '第三阶段 · 归档与闭环', metric: '100% 留痕', desc: '结果自动沉淀存证，形成可追溯、可复用的业务闭环。' },
      ],
    }
  }
  if (type === 'swot') {
    return {
      id,
      type: 'swot',
      variant: 'top-bar',
      items: [
        { title: '内部优势 (S)', metric: '核心护城河', desc: '成熟底层技术积累与高信任度政企客户基础。' },
        { title: '内部短板 (W)', metric: '待补齐项', desc: '细分行业专属模板与认证尚需加速沉淀。' },
        { title: '外部机会 (O)', metric: '增量窗口', desc: '国产化替代与智慧升级带来确定性换代需求。' },
        { title: '外部威胁 (T)', metric: '风险预警', desc: '头部集成商低价捆绑竞争加剧，需强化差异壁垒。' },
      ],
    }
  }
  return {
    id,
    type: 'cards',
    variant: 'top-bar',
    columns: 3,
    items: [
      { title: '核心能力底座', metric: '100% 自主可控', desc: '基于成熟通用底座深度定制，覆盖全流程业务闭环。' },
      { title: '场景体验升级', metric: '效率 +45%', desc: '重构高频业务动线，保障高并发下的极速响应体验。' },
      { title: '安全合规交付', metric: '零故障运行', desc: '全链路数据加密、操作留痕与自动归档闭环。' },
    ],
  }
}

/** Convert any legacy preset SmartLayoutSpec into an explicit editable SmartRow[] block tree. */
export function presetToBlockRows(spec: SmartLayoutSpec): SmartRow[] {
  if (spec.rows && spec.rows.length > 0) {
    return spec.rows.map(r => ({
      ...r,
      cols: r.cols.map(c => ({ ...c, block: { ...c.block, items: c.block.items?.map(x => ({ ...x })) } })),
    }))
  }
  const preset = spec.preset || 'three-cols'
  const def = spec.defaultContent || {}
  const hl = def.headline || ''
  const hv = def.heroVal || 'TOP 1'
  const hs = def.heroSub || ''
  const items = (def.items && def.items.length > 0 ? def.items : createDefaultSmartBlock('cards').items!).map(x => ({ ...x }))
  const headers = def.tableHeaders && def.tableHeaders.length > 0 ? [...def.tableHeaders] : ['维度', '本方案', '竞品', '优势']
  const rows = def.tableRows && def.tableRows.length > 0 ? def.tableRows.map(r => [...r]) : [['指标一', '领先', '一般', '核心亮点']]

  if (preset === 'split-left-hero') {
    const out: SmartRow[] = []
    if (hl) out.push({ id: 'r_hl', grow: false, cols: [{ id: 'c_hl', weight: 1, block: { id: 'b_hl', type: 'banner', variant: 'soft', text: hl } }] })
    out.push({
      id: 'r_main',
      grow: true,
      cols: [
        { id: 'c_hero', weight: 0.34, block: { id: 'b_hero', type: 'hero', variant: 'dark', heroVal: hv, heroSub: hs } },
        { id: 'c_steps', weight: 0.66, block: { id: 'b_steps', type: 'steps', variant: 'left-bar', items } },
      ],
    })
    return out
  }

  if (preset === 'process-photo') {
    const out: SmartRow[] = []
    if (hl) out.push({ id: 'r_hl', grow: false, cols: [{ id: 'c_hl', weight: 1, block: { id: 'b_hl', type: 'banner', variant: 'soft', text: hl } }] })
    out.push({
      id: 'r_main',
      grow: true,
      cols: [
        { id: 'c_steps', weight: 0.57, block: { id: 'b_steps', type: 'steps', variant: 'icon-card', items } },
        { id: 'c_photo', weight: 0.43, block: { id: 'b_photo', type: 'photo', caption: '现场实拍 / 产品效果图位' } },
      ],
    })
    return out
  }

  if (preset === 'h-bands') {
    const out: SmartRow[] = []
    if (hl) out.push({ id: 'r_hl', grow: false, cols: [{ id: 'c_hl', weight: 1, block: { id: 'b_hl', type: 'banner', variant: 'soft', text: hl } }] })
    out.push({
      id: 'r_bands',
      grow: true,
      cols: [{ id: 'c_bands', weight: 1, block: { id: 'b_bands', type: 'steps', variant: 'h-band', items } }],
    })
    return out
  }

  if (preset === 'numbered-2x2' || preset === 'swot-4') {
    const out: SmartRow[] = [
      {
        id: 'r_grid',
        grow: true,
        cols: [
          {
            id: 'c_grid',
            weight: 1,
            block: {
              id: 'b_grid',
              type: preset === 'swot-4' ? 'swot' : 'cards',
              variant: preset === 'swot-4' ? 'top-bar' : 'grid-2',
              columns: 2,
              items,
            },
          },
        ],
      },
    ]
    if (hl) out.push({ id: 'r_concl', grow: false, cols: [{ id: 'c_concl', weight: 1, block: { id: 'b_concl', type: 'banner', variant: 'dark', text: hl } }] })
    return out
  }

  if (preset === 'kpi-table') {
    const out: SmartRow[] = []
    if (hl) out.push({ id: 'r_hl', grow: false, cols: [{ id: 'c_hl', weight: 1, block: { id: 'b_hl', type: 'banner', variant: 'soft', text: hl } }] })
    out.push({ id: 'r_kpi', grow: false, cols: [{ id: 'c_kpi', weight: 1, block: { id: 'b_kpi', type: 'cards', variant: 'kpi', columns: Math.min(4, items.length || 3), items } }] })
    out.push({ id: 'r_tbl', grow: true, cols: [{ id: 'c_tbl', weight: 1, block: { id: 'b_tbl', type: 'table', headers, rows } }] })
    return out
  }

  if (preset === 'hero-kpi-left') {
    return [
      {
        id: 'r_top',
        grow: false,
        cols: [
          { id: 'c_hero', weight: 0.3, block: { id: 'b_hero', type: 'hero', variant: 'dark', heroVal: hv, heroSub: hs || hl } },
          { id: 'c_miles', weight: 0.7, block: { id: 'b_miles', type: 'cards', variant: 'kpi', columns: Math.min(3, items.length || 3), items } },
        ],
      },
      { id: 'r_tbl', grow: true, cols: [{ id: 'c_tbl', weight: 1, block: { id: 'b_tbl', type: 'table', headers, rows } }] },
    ]
  }

  // Default: three-cols
  const out: SmartRow[] = []
  if (hl) out.push({ id: 'r_hl', grow: false, cols: [{ id: 'c_hl', weight: 1, block: { id: 'b_hl', type: 'banner', variant: 'soft', text: hl } }] })
  out.push({
    id: 'r_cols',
    grow: true,
    cols: [{ id: 'c_cols', weight: 1, block: { id: 'b_cols', type: 'cards', variant: 'top-bar', columns: 3, items } }],
  })
  return out
}

export function deriveSmartCapabilities(spec: SmartLayoutSpec | null | undefined) {
  if (!spec) {
    return {
      hasBanner: false,
      bannerIsConclusion: false,
      hasHero: false,
      hasItems: false,
      hasPhoto: false,
      hasGraphic: false,
      hasTable: false,
      hasSplitRow: false,
      defaultSplitPct: 36,
      minItems: 1,
      maxItems: 6,
    }
  }
  if (spec.root) {
    const nodes = collectBoxNodes(spec.root)
    return {
      hasBanner: nodes.some(n => n.type === 'banner' || n.type === 'split-bar'),
      bannerIsConclusion: false,
      hasHero: false,
      hasItems: nodes.some(n => n.type === 'tier-cards' || n.type === 'stage-flow' || n.type === 'icon-list'),
      hasPhoto: nodes.some(n => n.type === 'photo'),
      hasGraphic: nodes.some(n => n.type === 'graphic'),
      hasTable: nodes.some(n => n.type === 'table'),
      hasSplitRow: false,
      defaultSplitPct: 50,
      minItems: 1,
      maxItems: 8,
    }
  }
  const rows = presetToBlockRows(spec)
  const blocks = rows.flatMap(r => r.cols.map(c => c.block))
  const firstBanner = blocks.find(b => b.type === 'banner')
  const splitRow = rows.find(r => r.cols.length === 2)
  const splitTotal = splitRow ? (splitRow.cols[0].weight + splitRow.cols[1].weight) || 1 : 1
  return {
    hasBanner: Boolean(firstBanner),
    bannerIsConclusion: firstBanner?.variant === 'dark',
    hasHero: blocks.some(b => b.type === 'hero'),
    hasItems: blocks.some(b => b.type === 'cards' || b.type === 'steps' || b.type === 'swot'),
    hasPhoto: blocks.some(b => b.type === 'photo'),
    hasGraphic: blocks.some(b => b.type === 'graphic'),
    hasTable: blocks.some(b => b.type === 'table'),
    hasSplitRow: Boolean(splitRow),
    defaultSplitPct: splitRow ? Math.round((splitRow.cols[0].weight / splitTotal) * 100) : 36,
    minItems: spec.minItems || 1,
    maxItems: spec.maxItems || 6,
  }
}

const hex = (c: string | undefined, fallback: string) => {
  const clean = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `#${clean}` : fallback
}

const STAGE_ICONS = ['file-text', 'users', 'shield-check', 'rocket', 'target']

function ThemeIcon({
  iconId,
  color,
  sizeCqw = 1.65,
}: {
  iconId: string
  color: string
  sizeCqw?: number
}) {
  const def = BUSINESS_ICONS.find(x => x.id === iconId) || BUSINESS_ICONS[0]
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.95}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{
        display: 'block',
        width: `${sizeCqw}cqw`,
        height: `${sizeCqw}cqw`,
        flexShrink: 0,
      }}
      dangerouslySetInnerHTML={{ __html: def.paths }}
    />
  )
}

function InlineText({
  value,
  placeholder,
  editable,
  multiline = false,
  isSelected = false,
  accentColor,
  style,
  ariaLabel,
  onSelect,
  onEditingChange,
  onCommit,
}: {
  value: string
  placeholder?: string
  editable: boolean
  multiline?: boolean
  isSelected?: boolean
  accentColor: string
  style?: CSSProperties
  ariaLabel: string
  onSelect?: (shiftKey: boolean) => void
  onEditingChange?: (editing: boolean) => void
  onCommit?: (next: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const spanRef = useRef<HTMLSpanElement | null>(null)

  const beginEdit = () => {
    setEditing(true)
    onEditingChange?.(true)
    requestAnimationFrame(() => {
      const el = spanRef.current
      if (!el) return
      el.focus()
      const sel = window.getSelection()
      if (sel) {
        const range = document.createRange()
        range.selectNodeContents(el)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    })
  }

  const finishEdit = () => {
    if (!editing) return
    const nextVal = (spanRef.current?.innerText ?? value).replace(/\r\n/g, '\n')
    setEditing(false)
    onEditingChange?.(false)
    if (nextVal !== value) onCommit?.(nextVal)
  }

  if (!editable || !onCommit) {
    return <span style={style}>{value || placeholder || ''}</span>
  }

  return (
    <span
      ref={spanRef}
      role="textbox"
      tabIndex={0}
      contentEditable={editing}
      suppressContentEditableWarning
      aria-label={`${ariaLabel}（单击选中 · 双击或再点编辑）`}
      title={editing ? '输入中 · Esc 或点击空白处完成' : '单击选中调样式 · 双击原地改字'}
      onClick={e => {
        if (editing) {
          e.stopPropagation()
          return
        }
        if (e.shiftKey) {
          e.stopPropagation()
          onSelect?.(true)
          return
        }
        if (isSelected) {
          e.stopPropagation()
          beginEdit()
          return
        }
        if (onSelect) {
          e.stopPropagation()
          onSelect(false)
        }
      }}
      onDoubleClick={e => {
        e.stopPropagation()
        if (!editing) {
          onSelect?.(false)
          beginEdit()
        }
      }}
      onBlur={finishEdit}
      onKeyDown={e => {
        if (editing) {
          if (e.key === 'Escape' || (!multiline && e.key === 'Enter')) {
            e.preventDefault()
            e.stopPropagation()
            spanRef.current?.blur()
            return
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation()
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          beginEdit()
        }
      }}
      style={{
        ...style,
        display: editing && multiline ? 'block' : style?.display,
        cursor: editing ? 'text' : 'pointer',
        borderRadius: '0.28cqw',
        outline: editing ? `2px solid ${accentColor}` : undefined,
        outlineOffset: editing ? 2 : undefined,
        backgroundColor: editing ? 'rgba(14, 165, 233, 0.08)' : undefined,
        userSelect: editing ? 'text' : undefined,
      }}
    >
      {value || (editing ? '' : placeholder || '')}
    </span>
  )
}

export type SmartLayoutCanvasProps = {
  smartSpec: SmartLayoutSpec
  theme: SlideThemeTokens
  layoutId?: string
  assetBaseUrl?: string
  contentModel?: SmartLayoutContentModel | null
  tableHeaders?: string[]
  tableRows?: string[][]
  imageOverrides?: Record<string, { url: string; filename?: string; tint?: boolean }>
  activeItemIndex?: number | null
  selectedBlockId?: string | null
  selectedBlockIds?: string[]
  onSelectBlock?: (blockId: string | null, opts?: { shift?: boolean }) => void
  onIconClick?: (targetKey: string) => void
  onEditingChange?: (editing: boolean) => void
  onTextSelectionChange?: (state: import('./ppt-inline-rich-text').CanvasTextSelectionState | null) => void
  onItemClick?: (idx: number) => void
  onHeadlineClick?: () => void
  onPhotoClick?: (imageKey: string) => void
  onGraphicClick?: () => void
  onHeadlineChange?: (nextHeadline: string, runs?: SmartTextRun[]) => void
  onHeroChange?: (patch: { heroVal?: string; heroSub?: string }) => void
  onItemChange?: (idx: number, patch: Partial<SmartLayoutItem>) => void
  onBoxOverrideChange?: (nodeId: string, patch: Partial<SmartBoxBlockOverride>) => void
  onEditorBoxPatch?: (nodeId: string, patch: Partial<SmartBoxNode>) => void
  onExpandTable?: (nodeId: string) => void
  onTableNotice?: (message: string) => void
  onLegacyTableChange?: (patch: { headers: string[]; rows: string[][]; colWidths?: number[] }) => void
  onSplitContinuation?: () => void
  editorProps?: SmartCanvasEditorProps
  compact?: boolean
  readOnly?: boolean
  fullBleed?: boolean
}

export function SmartLayoutCanvas(props: SmartLayoutCanvasProps) {
  if (props.smartSpec.root) {
    return (
      <SmartBoxCanvas
        root={props.smartSpec.root}
        theme={props.theme}
        layoutId={props.layoutId}
        assetBaseUrl={props.assetBaseUrl}
        contentModel={props.contentModel}
        tableHeaders={props.tableHeaders}
        tableRows={props.tableRows}
        imageOverrides={props.imageOverrides}
        selectedBlockId={props.editorProps ? props.editorProps.selectedBlockId : props.selectedBlockId}
        selectedBlockIds={props.editorProps ? undefined : props.selectedBlockIds}
        onSelectBlock={props.editorProps ? props.editorProps.onSelectBlock : props.onSelectBlock}
        onIconClick={props.onIconClick}
        onEditingChange={props.onEditingChange}
        onTextSelectionChange={props.onTextSelectionChange}
        onBlockOverrideChange={props.onBoxOverrideChange}
        onPhotoClick={props.onPhotoClick}
        onGraphicClick={props.onGraphicClick}
        onExpandTable={props.onExpandTable}
        onTableNotice={props.onTableNotice}
        onSplitContinuation={props.onSplitContinuation}
        isEditor={Boolean(props.editorProps)}
        onEditorNodePatch={props.onEditorBoxPatch}
        compact={props.compact}
        readOnly={props.readOnly}
        fullBleed={props.fullBleed}
      />
    )
  }
  return <LegacySmartLayoutCanvas {...props} />
}

function LegacySmartLayoutCanvas({
  smartSpec,
  theme,
  layoutId,
  assetBaseUrl = '/platform/v2/planning-center',
  contentModel,
  tableHeaders,
  tableRows,
  imageOverrides,
  activeItemIndex,
  selectedBlockId,
  selectedBlockIds,
  onSelectBlock,
  onIconClick,
  onEditingChange,
  onTextSelectionChange,
  onItemClick,
  onHeadlineClick,
  onPhotoClick,
  onGraphicClick,
  onHeadlineChange,
  onHeroChange,
  onItemChange,
  onExpandTable,
  onTableNotice,
  onLegacyTableChange,
  onSplitContinuation,
  editorProps,
  compact = false,
  readOnly = false,
}: SmartLayoutCanvasProps) {
  const [insertPickerIdx, setInsertPickerIdx] = useState<number | null>(null)
  const [dragRatioLabel, setDragRatioLabel] = useState<string>('')
  const [autoFitStep, setAutoFitStep] = useState(0)
  const [overloaded, setOverloaded] = useState(false)
  const rowsRef = useRef<HTMLDivElement | null>(null)

  const FIT_STEPS = [1.0, 0.94, 0.88, 0.82, 0.76]
  const autoFitScale = (!compact && !editorProps) ? FIT_STEPS[Math.min(4, autoFitStep)] : 1.0

  const st = { ...(smartSpec.style || {}), ...(contentModel?.style || {}) }
  const hideHeadline = !editorProps && Boolean(st.hideHeadline)
  const density: SmartLayoutDensity = st.density || 'normal'
  const scale = (density === 'compact' ? 0.91 : density === 'spacious' ? 1.07 : 1) * autoFitScale
  const padScale = (density === 'compact' ? 0.78 : density === 'spacious' ? 1.15 : 1) * (0.5 + 0.5 * autoFitScale)
  const globalCardVariant: SmartCardVariant = st.cardVariant || 'top-bar'
  // Enforce >= 9pt readability floor (0.9375cqw on 960pt 16:9 canvas) when auto-fitting!
  const sz = (v: number, allowBelowFloor = false) => {
    const val = v * scale
    const clamped = (!compact && !allowBelowFloor) ? Math.max(0.9375, val) : val
    return `${clamped.toFixed(3)}cqw`
  }
  const szPt = (pt: number | undefined, fallbackCqw: number) => {
    if (pt && Number.isFinite(pt)) {
      const cqw = (pt / 9.6) * autoFitScale
      return `${Math.max(compact ? 0.75 : 0.9375, cqw).toFixed(3)}cqw`
    }
    return sz(fallbackCqw)
  }
  const sp = (v: number) => `${(v * padScale).toFixed(3)}cqw`

  const primary = hex(theme.accentPrimary, '#2563EB')
  const secondary = hex(theme.accentSecondary, '#0EA5E9')
  const bg = hex(theme.canvasBg, '#FFFFFF')
  const card = hex(theme.cardBg, '#FFFFFF')
  const border = hex(theme.divider, '#E2E8F0')
  const fg = hex(theme.titleText, '#0F172A')
  const body = hex(theme.bodyText, '#334155')
  const muted = hex(theme.mutedText, '#64748B')
  const soft = hex(theme.accentSoft, '#EFF6FF')
  const darkBg = hex(theme.tableHeaderBg, '#0F172A')
  const darkFg = hex(theme.tableHeaderText, '#FFFFFF')

  const resolveSkinColor = (ref: string | undefined, fallback: string): string => {
    const s = String(ref || '').trim()
    if (!s || s === 'auto') return fallback
    if (s === 'transparent' || s === 'none') return 'transparent'
    if (s === 'accent1') return primary
    if (s === 'accent2') return secondary
    if (s === 'dk1') return fg
    if (s === 'dk2' || s === 'dark') return darkBg
    if (s === 'lt1' || s === 'card') return card
    if (s === 'lt2' || s === 'soft') return soft
    if (s === 'border') return border
    if (s === 'muted') return muted
    return hex(s, fallback)
  }

  const _isEd = Boolean(editorProps)
  const _isInt = !compact && !readOnly
  const activeSelIds = _isEd
    ? (editorProps?.selectedBlockId ? [editorProps.selectedBlockId] : [])
    : (selectedBlockIds && selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : []))
  const isKeySingleSel = (k: string) => !compact && !_isEd && activeSelIds.length === 1 && activeSelIds[0] === k
  const isKeyMultiSel = (k: string) => !compact && !_isEd && activeSelIds.length > 1 && activeSelIds.includes(k)
  const selAttrs = (k: string, label: string) =>
    !compact && !_isEd && _isInt
      ? {
          'data-sel-key': k,
          'data-sel-label': label,
          'data-sel-active': isKeySingleSel(k) ? 'true' : undefined,
          'data-sel-multi': isKeyMultiSel(k) ? 'true' : undefined,
        }
      : {}
  const selectSub = (k: string, shift = false) => {
    if (!compact && !_isEd && _isInt) onSelectBlock?.(k, { shift })
  }

  const elasticAssetUrl = (assetPath: string, tintRole?: string): string => {
    if (!layoutId || !assetPath) return ''
    const p1 = primary.replace(/^#/, '')
    const p2 = secondary.replace(/^#/, '')
    const dk = fg.replace(/^#/, '')
    const qs = new URLSearchParams()
    if (tintRole && tintRole !== 'none') {
      const targetHex = tintRole === 'accent2' ? p2 : tintRole === 'dk1' ? dk : tintRole === 'lt1' ? 'FFFFFF' : p1
      qs.set('tint', targetHex)
      qs.set('accent2', p2)
      qs.set('dark', dk)
    }
    const qstr = qs.toString()
    return `${assetBaseUrl}/layouts/${encodeURIComponent(layoutId)}/elastic-asset/${encodeURIComponent(assetPath)}${qstr ? `?${qstr}` : ''}`
  }

  const renderInlineThemedSvg = (rawSvg: string): string => {
    return rawSvg
      .replace(/\{\{accent1\}\}|\{\{ACCENT1\}\}|var\(--accent1\)/g, primary)
      .replace(/\{\{accent2\}\}|\{\{ACCENT2\}\}|var\(--accent2\)/g, secondary)
      .replace(/\{\{dk1\}\}|\{\{DK1\}\}|var\(--dk1\)/g, fg)
      .replace(/currentColor/g, primary)
  }

  const skinShadow = (sh: SmartBlockSkin['shadow'] | undefined, isActive: boolean): string => {
    if (isActive) return `0 0 0 2px ${primary}, 0 6px 18px color-mix(in srgb, ${primary} 16%, transparent)`
    if (sh === 'none') return 'none'
    if (sh === 'md') return '0 6px 16px rgba(15, 23, 42, 0.08)'
    if (sh === 'lg') return '0 10px 26px rgba(15, 23, 42, 0.14)'
    return '0 1px 3px rgba(15, 23, 42, 0.05)'
  }

  const offsetCss = (sk?: SmartBlockSkin | null): CSSProperties => {
    if (!sk) return {}
    const dx = sk.offsetXPct || 0
    const dy = sk.offsetYPct || 0
    const w = sk.widthPct === undefined ? undefined : `${sk.widthPct}cqw`
    const h = sk.heightPct === undefined ? undefined : `${sk.heightPct * 0.5625}cqw`
    return {
      ...(dx || dy || sk.rotation ? {
        transform: `translate(${dx}cqw, ${dy * 0.5625}cqw) rotate(${sk.rotation || 0}deg)`,
      } : {}),
      ...(dx || dy || sk.zIndex !== undefined ? { position: 'relative', zIndex: sk.zIndex ?? 12 } : {}),
      ...(w ? { width: w, minWidth: w, maxWidth: w, flex: '0 0 auto' } : {}),
      ...(h ? { height: h, minHeight: h, flexShrink: 0, alignSelf: 'flex-start' } : {}),
    }
  }

  const photoRef =
    imageOverrides?.photo ||
    imageOverrides?.hero ||
    imageOverrides?.image_1 ||
    contentModel?.images?.photo ||
    contentModel?.images?.hero ||
    contentModel?.images?.image_1

  const isEditor = Boolean(editorProps)
  const interactive = !compact && !readOnly

  const baseRows = presetToBlockRows(smartSpec)

  // Two-stage 16:9 overflow detection & 9pt-floor auto-fit
  const contentSig = JSON.stringify({
    p: smartSpec.preset,
    h: contentModel?.headline || '',
    hv: contentModel?.heroVal || '',
    hs: contentModel?.heroSub || '',
    its: (contentModel?.items || []).map(x => `${x.title || ''}|${x.metric || ''}|${x.desc || ''}`),
    tr: (tableRows || []).length,
    d: density,
    rows: baseRows.length,
  })

  useEffect(() => {
    setAutoFitStep(0)
    setOverloaded(false)
  }, [contentSig])

  useLayoutEffect(() => {
    if (compact || isEditor) {
      setOverloaded(false)
      return
    }
    const el = rowsRef.current
    if (!el || el.clientHeight < 40) return
    const check = () => {
      if (!rowsRef.current || rowsRef.current.clientHeight < 40) return
      const diff = rowsRef.current.scrollHeight - rowsRef.current.clientHeight
      if (diff > 4) {
        if (autoFitStep < 4) {
          setAutoFitStep(s => Math.min(4, s + 1))
        } else {
          setOverloaded(true)
        }
      } else {
        setOverloaded(false)
      }
    }
    check()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => check())
      ro.observe(el)
      return () => ro.disconnect()
    }
  }, [contentSig, autoFitStep, compact, isEditor])

  // Identify primary semantic block IDs so project ContentModel binds cleanly to the first matching block
  const allBlocks = baseRows.flatMap(r => r.cols.map(c => c.block))
  const primaryBannerId = allBlocks.find(b => b.type === 'banner')?.id || ''
  const primaryHeroId = allBlocks.find(b => b.type === 'hero')?.id || ''
  const primaryListId = allBlocks.find(b => b.type === 'cards' || b.type === 'steps' || b.type === 'swot')?.id || ''
  const primaryTableId = allBlocks.find(b => b.type === 'table')?.id || ''

  const resolveToneColor = (tone: SmartCardTone | undefined, idx: number, fallbackColor?: string) => {
    if (tone === 'accent1') return primary
    if (tone === 'accent2') return secondary
    if (tone === 'dark') return darkBg
    if (tone === 'muted') return muted
    return fallbackColor || (idx % 2 === 0 ? primary : secondary)
  }

  const cardSurface = (
    acc: string,
    tone: SmartCardTone | undefined,
    idx: number,
    effVariant: string,
    isPrimaryList: boolean,
    skin?: SmartBlockSkin,
  ): CSSProperties => {
    const isDarkCard = tone === 'dark' || skin?.bg === 'dark' || skin?.bg === 'dk2' || skin?.bg === 'accent1'
    const isActive = !isEditor && interactive && isPrimaryList && activeItemIndex === idx
    const baseBg = isDarkCard ? darkBg : effVariant === 'soft' ? soft : card
    const bgResolved = skin?.bg ? resolveSkinColor(skin.bg, baseBg) : baseBg
    const bgProp: CSSProperties = skin?.gradient
      ? {
          backgroundImage: `linear-gradient(${skin.gradient.angle ?? 135}deg, ${resolveSkinColor(skin.gradient.from, primary)} 0%, ${resolveSkinColor(skin.gradient.to, secondary)} 100%)`,
        }
      : {
          backgroundColor:
            skin?.bgAlpha !== undefined && skin.bgAlpha < 0.99 && bgResolved !== 'transparent'
              ? `color-mix(in srgb, ${bgResolved} ${Math.round(skin.bgAlpha * 100)}%, transparent)`
              : bgResolved,
        }
    const borderCol =
      skin?.borderColor === 'none' || skin?.borderWidthPx === 0
        ? 'transparent'
        : skin?.borderColor
          ? resolveSkinColor(skin.borderColor, border)
          : isDarkCard
            ? 'rgba(255,255,255,0.12)'
            : border
    const borderW = skin?.borderWidthPx ?? (skin?.borderColor === 'none' ? 0 : 1)
    const borderSt = skin?.borderStyle || 'solid'

    const abar = skin?.accentBar
    const barPos = abar ? abar.pos : (isDarkCard || effVariant === 'minimal' ? 'none' : effVariant === 'left-bar' ? 'left' : 'top')
    const barClr = abar?.color ? resolveSkinColor(abar.color, acc) : acc
    const barThick = `${(abar?.thicknessCqw ?? 0.42).toFixed(2)}cqw`
    const accentBorder: CSSProperties =
      barPos === 'left'
        ? { borderLeft: `${barThick} solid ${barClr}` }
        : barPos === 'bottom'
          ? { borderBottom: `${barThick} solid ${barClr}` }
          : barPos === 'top'
            ? { borderTop: `${barThick} solid ${barClr}` }
            : {}

    return {
      ...bgProp,
      color: skin?.textColor ? resolveSkinColor(skin.textColor, isDarkCard ? darkFg : fg) : (isDarkCard ? darkFg : fg),
      border: borderW > 0 ? `${borderW}px ${borderSt} ${borderCol}` : 'none',
      ...accentBorder,
      borderRadius: skin?.radiusCqw !== undefined ? `${skin.radiusCqw}cqw` : '0.88cqw',
      cursor: !isEditor && interactive && isPrimaryList && onItemClick ? 'pointer' : undefined,
      boxShadow: skinShadow(skin?.shadow, isActive),
      transition: 'box-shadow 140ms ease',
    }
  }

  const startColDrag = (e: React.PointerEvent, row: SmartRow, leftIdx: number) => {
    if (!editorProps) return
    e.preventDefault()
    e.stopPropagation()
    const rowEl = (e.currentTarget as HTMLElement).parentElement
    if (!rowEl) return
    const rect = rowEl.getBoundingClientRect()
    if (rect.width <= 40) return
    const startX = e.clientX
    const origWeights = row.cols.map(c => c.weight)
    const totalW = origWeights.reduce((a, b) => a + b, 0) || 1
    const pairSum = origWeights[leftIdx] + origWeights[leftIdx + 1]

    const onMove = (mv: PointerEvent) => {
      const dxPct = (mv.clientX - startX) / rect.width
      const deltaW = dxPct * totalW
      const minW = totalW * 0.2
      const nextLeft = Math.max(minW, Math.min(pairSum - minW, origWeights[leftIdx] + deltaW))
      const nextRight = pairSum - nextLeft
      const nextWeights = origWeights.map((w, i) => (i === leftIdx ? nextLeft : i === leftIdx + 1 ? nextRight : w))
      const lp = Math.round((nextLeft / totalW) * 100)
      const rp = Math.round((nextRight / totalW) * 100)
      setDragRatioLabel(`${lp}% / ${rp}%`)
      editorProps.onResizeRowCols(row.id, nextWeights.map(w => Number(w.toFixed(3))))
    }
    const onUp = () => {
      setDragRatioLabel('')
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const renderInsertTrigger = (insertIdx: number, alwaysShow = false) => {
    if (!editorProps) return null
    const isOpen = insertPickerIdx === insertIdx
    return (
      <div
        className="group/ins"
        style={{
          position: 'relative',
          height: alwaysShow ? '28px' : '0px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          zIndex: isOpen ? 30 : 12,
        }}
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          aria-label={`在第 ${insertIdx + 1} 处插入积木行`}
          onClick={() => setInsertPickerIdx(isOpen ? null : insertIdx)}
          className={alwaysShow || isOpen ? 'opacity-100' : 'opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity'}
          style={{
            padding: alwaysShow ? '3px 12px' : '1px 9px',
            borderRadius: '999px',
            border: `1px dashed ${primary}`,
            background: isOpen ? primary : '#FFFFFF',
            color: isOpen ? '#FFFFFF' : primary,
            fontSize: '11px',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 1px 4px rgba(15,23,42,0.08)',
          }}
        >
          + 插入区块
        </button>
        {isOpen ? (
          <div
            role="menu"
            aria-label="选择要插入的弹性积木"
            style={{
              position: 'absolute',
              top: '100%',
              left: '50%',
              transform: 'translateX(-50%)',
              marginTop: 6,
              width: 340,
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 12,
              boxShadow: '0 12px 32px rgba(15,23,42,0.16)',
              padding: 8,
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              zIndex: 50,
            }}
          >
            {SMART_BLOCK_CATALOG.map(def => (
              <button
                key={def.type}
                type="button"
                onClick={() => {
                  editorProps.onInsertRowAt(insertIdx, def.type)
                  setInsertPickerIdx(null)
                }}
                style={{
                  textAlign: 'left',
                  padding: '7px 9px',
                  borderRadius: 8,
                  border: '1px solid #E2E8F0',
                  background: '#F8FAFC',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 700, color: '#0F172A' }}>{def.label}</span>
                <span style={{ fontSize: 10.5, color: '#64748B', lineHeight: 1.3 }}>{def.shortDesc}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  const renderRichObjectText = (
    key: string, label: string, text: string, runs: SmartTextRun[] | undefined,
    basePt: number, baseColor: string, baseBold: boolean,
    commit?: (text: string, runs?: SmartTextRun[]) => void,
  ) => (
    <BoxInlineRichText
      targetKey={key}
      ariaLabel={label}
      plainText={text}
      runs={runs?.map(run => run.text).join('') === text ? runs : undefined}
      editable={interactive && !isEditor && Boolean(commit)}
      isSelected={isKeySingleSel(key)}
      basePt={basePt}
      baseColor={baseColor}
      baseBold={baseBold}
      baseUnderline={false}
      resolveColor={resolveSkinColor}
      szPt={(pt, fallback) => szPt(pt, fallback / 9.6)}
      onSelect={shift => selectSub(key, shift)}
      onEditingChange={onEditingChange}
      onTextSelectionChange={onTextSelectionChange}
      onCommit={commit ? next => commit(next.text, next.runs) : undefined}
    />
  )

  const renderBlockContent = (blk: SmartBlock) => {
    const bt = blk.type
    const bv = blk.variant || ''
    const pageSkinOv = !isEditor ? contentModel?.blockSkins?.[blk.id] : undefined
    const bskin: SmartBlockSkin | undefined = (blk.skin || pageSkinOv) ? { ...(blk.skin || {}), ...(pageSkinOv || {}) } : undefined
    const isPrimaryBanner = blk.id === primaryBannerId
    const isPrimaryHero = blk.id === primaryHeroId
    const isPrimaryList = blk.id === primaryListId
    const isPrimaryTable = blk.id === primaryTableId

    if (bt === 'banner') {
      const txt = isEditor
        ? (blk.text ?? '')
        : isPrimaryBanner
          ? ((contentModel?.headline ?? '').trim() || blk.text || '')
          : (blk.text || '')
      if (!isEditor && !txt) return null
      const commitTxt = isEditor
        ? (v: string) => editorProps?.onUpdateBlock(blk.id, { text: v })
        : isPrimaryBanner && onHeadlineChange
          ? onHeadlineChange
          : undefined

      if (bv === 'dark') {
        const bgStyle: CSSProperties = bskin?.gradient
          ? { backgroundImage: `linear-gradient(${bskin.gradient.angle ?? 135}deg, ${resolveSkinColor(bskin.gradient.from, darkBg)}, ${resolveSkinColor(bskin.gradient.to, primary)})` }
          : { backgroundColor: bskin?.bg ? resolveSkinColor(bskin.bg, darkBg) : darkBg }
        return (
          <div
            onClick={!isEditor && interactive && onHeadlineClick ? () => onHeadlineClick() : undefined}
            style={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: '1cqw',
              padding: bskin?.paddingCqw ? `${bskin.paddingCqw}cqw` : `${sp(0.75)} ${sp(1.25)}`,
              borderRadius: bskin?.radiusCqw !== undefined ? `${bskin.radiusCqw}cqw` : '0.8cqw',
              ...bgStyle,
              color: bskin?.textColor ? resolveSkinColor(bskin.textColor, darkFg) : darkFg,
              boxShadow: bskin?.shadow ? skinShadow(bskin.shadow, false) : undefined,
              textAlign: bskin?.align || 'left',
              boxSizing: 'border-box',
            }}
          >
            <span
              style={{
                padding: '0.24cqw 0.7cqw',
                borderRadius: '0.45cqw',
                backgroundColor: primary,
                color: '#FFFFFF',
                fontSize: sz(0.9),
                fontWeight: 800,
                flexShrink: 0,
              }}
            >
              核心结论
            </span>
            <div style={{ flex: 1, minWidth: 0, fontSize: szPt(bskin?.bodyPt, txt.length > 85 ? 1.0 : 1.12), fontWeight: bskin?.bold === false ? 500 : 700, lineHeight: bskin?.lineHeight ?? 1.42, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {!isEditor && isPrimaryBanner ? renderRichObjectText(blk.id, "编辑核心结论", txt, contentModel?.headlineRuns, bskin?.bodyPt ?? 12, darkFg, bskin?.bold !== false, onHeadlineChange) : (<InlineText
                value={txt}
                placeholder="输入核心结论…"
                editable={interactive && Boolean(commitTxt)}
                multiline
                accentColor={secondary}
                ariaLabel="编辑核心结论"
                onCommit={commitTxt}
              />)}
            </div>
          </div>
        )
      }

      const bgStyleSoft: CSSProperties = bskin?.gradient
        ? { backgroundImage: `linear-gradient(${bskin.gradient.angle ?? 135}deg, ${resolveSkinColor(bskin.gradient.from, soft)}, ${resolveSkinColor(bskin.gradient.to, card)})` }
        : { backgroundColor: bskin?.bg ? resolveSkinColor(bskin.bg, soft) : soft }
      return (
        <div
          onClick={!isEditor && interactive && onHeadlineClick ? () => onHeadlineClick() : undefined}
          style={{
            height: '100%',
            display: 'flex',
            alignItems: 'stretch',
            gap: '1cqw',
            padding: compact ? '0.68cqw 1.05cqw' : (bskin?.paddingCqw ? `${bskin.paddingCqw}cqw` : `${sp(0.86)} ${sp(1.2)}`),
            borderRadius: bskin?.radiusCqw !== undefined ? `${bskin.radiusCqw}cqw` : '0.85cqw',
            ...bgStyleSoft,
            border: bskin?.borderColor === 'none' || bskin?.borderWidthPx === 0 ? 'none' : `${bskin?.borderWidthPx ?? 1}px ${bskin?.borderStyle || 'solid'} ${bskin?.borderColor ? resolveSkinColor(bskin.borderColor, border) : `color-mix(in srgb, ${primary} 18%, ${border})`}`,
            boxShadow: bskin?.shadow ? skinShadow(bskin.shadow, false) : undefined,
            textAlign: bskin?.align || 'left',
            boxSizing: 'border-box',
          }}
        >
          {bskin?.accentBar?.pos !== 'none' ? (
            <div style={{ width: `${(bskin?.accentBar?.thicknessCqw ?? 0.42).toFixed(2)}cqw`, borderRadius: '0.3cqw', backgroundColor: bskin?.accentBar?.color ? resolveSkinColor(bskin.accentBar.color, primary) : primary, flexShrink: 0 }} />
          ) : null}
          <div style={{ flex: 1, minWidth: 0, fontSize: szPt(bskin?.bodyPt, txt.length > 105 ? 1.06 : 1.2), fontWeight: bskin?.bold === false ? 500 : 700, color: bskin?.textColor ? resolveSkinColor(bskin.textColor, fg) : fg, lineHeight: bskin?.lineHeight ?? 1.48, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {!isEditor && isPrimaryBanner ? renderRichObjectText(blk.id, "编辑顶部综述", txt, contentModel?.headlineRuns, bskin?.bodyPt ?? 12, fg, bskin?.bold !== false, onHeadlineChange) : (<InlineText
              value={txt}
              placeholder="输入顶部综述…"
              editable={interactive && Boolean(commitTxt)}
              isSelected={isKeySingleSel(blk.id)}
              multiline
              accentColor={primary}
              ariaLabel="编辑顶部综述"
              onSelect={sh => selectSub(blk.id, sh)}
              onEditingChange={onEditingChange}
              onCommit={commitTxt}
            />)}
          </div>
        </div>
      )
    }

    if (bt === 'hero') {
      const hv = isEditor
        ? (blk.heroVal ?? 'TOP 1')
        : isPrimaryHero
          ? ((contentModel?.heroVal ?? '').trim() || blk.heroVal || 'TOP 1')
          : (blk.heroVal || 'TOP 1')
      const hs = isEditor
        ? (blk.heroSub ?? '')
        : isPrimaryHero
          ? ((contentModel?.heroSub ?? '').trim() || blk.heroSub || '')
          : (blk.heroSub || '')
      const commitHero = isEditor
        ? (p: { heroVal?: string; heroSub?: string }) => editorProps?.onUpdateBlock(blk.id, p)
        : isPrimaryHero && onHeroChange
          ? onHeroChange
          : undefined

      const heroBg: CSSProperties = bskin?.gradient
        ? { backgroundImage: `linear-gradient(${bskin.gradient.angle ?? 155}deg, ${resolveSkinColor(bskin.gradient.from, darkBg)} 0%, ${resolveSkinColor(bskin.gradient.to, primary)} 100%)` }
        : bskin?.bg
          ? { backgroundColor: resolveSkinColor(bskin.bg, darkBg) }
          : { background: `linear-gradient(155deg, ${darkBg} 0%, color-mix(in srgb, ${primary} 38%, ${darkBg}) 100%)` }

      return (
        <div
          style={{
            height: '100%',
            borderRadius: bskin?.radiusCqw !== undefined ? `${bskin.radiusCqw}cqw` : '0.92cqw',
            ...heroBg,
            color: bskin?.textColor ? resolveSkinColor(bskin.textColor, darkFg) : darkFg,
            border: bskin?.borderColor && bskin.borderColor !== 'none' ? `${bskin.borderWidthPx ?? 1}px ${bskin.borderStyle || 'solid'} ${resolveSkinColor(bskin.borderColor, border)}` : undefined,
            boxShadow: bskin?.shadow ? skinShadow(bskin.shadow, false) : undefined,
            padding: bskin?.paddingCqw ? `${bskin.paddingCqw}cqw` : `${sp(1.45)} ${sp(1.4)}`,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            textAlign: bskin?.align || 'left',
            alignItems: bskin?.align === 'center' ? 'center' : 'stretch',
            gap: '0.72cqw',
            boxSizing: 'border-box',
          }}
        >
          <div style={{ width: '3.4cqw', height: '0.36cqw', borderRadius: '0.25cqw', backgroundColor: secondary }} />
          <div style={{ fontSize: szPt(bskin?.metricPt, hv.length > 8 ? 2.15 : 2.85), fontWeight: 900, lineHeight: 1.12, letterSpacing: '-0.02em', wordBreak: 'break-word' }}>
            <InlineText
              value={hv}
              placeholder="大指标"
              editable={interactive && Boolean(commitHero)}
              accentColor={secondary}
              ariaLabel="编辑主视觉大指标"
              onCommit={v => commitHero?.({ heroVal: v })}
            />
          </div>
          <div style={{ fontSize: szPt(bskin?.bodyPt, 1.06), fontWeight: bskin?.bold ? 700 : 400, lineHeight: bskin?.lineHeight ?? 1.52, opacity: 0.86, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            <InlineText
              value={hs}
              placeholder="输入战略副说明…"
              editable={interactive && Boolean(commitHero)}
              multiline
              accentColor={secondary}
              ariaLabel="编辑主卡副说明"
              onCommit={v => commitHero?.({ heroSub: v })}
            />
          </div>
        </div>
      )
    }

    if (bt === 'graphic') {
      const cap = blk.caption || '项目专属矢量图位（工作室可上传 SVG/PNG 替换）'
      const projGraphic = !isEditor ? (imageOverrides?.graphic || contentModel?.images?.graphic) : undefined
      const projGraphicUrl = (() => {
        if (!projGraphic?.url) return ''
        if (projGraphic.tint === false) return projGraphic.url
        const sep = projGraphic.url.includes('?') ? '&' : '?'
        return `${projGraphic.url}${sep}tint=${primary.replace(/^#/, '')}&accent2=${secondary.replace(/^#/, '')}&dark=${fg.replace(/^#/, '')}`
      })()
      const assetUrl = projGraphicUrl || (blk.assetPath ? elasticAssetUrl(blk.assetPath, blk.tintWithTheme !== false ? 'accent1' : 'none') : '')
      const inlineSvg = !assetUrl && blk.svgCode ? renderInlineThemedSvg(blk.svgCode) : ''
      return (
        <div
          role={!isEditor && interactive && onGraphicClick ? 'button' : undefined}
          tabIndex={!isEditor && interactive && onGraphicClick ? 0 : undefined}
          onClick={!isEditor && interactive && onGraphicClick ? e => { e.stopPropagation(); onGraphicClick() } : undefined}
          style={{
            height: '100%',
            minHeight: '12cqw',
            borderRadius: bskin?.radiusCqw !== undefined ? `${bskin.radiusCqw}cqw` : '0.92cqw',
            backgroundColor: bskin?.bg ? resolveSkinColor(bskin.bg, 'transparent') : 'transparent',
            border: bskin?.borderColor === 'none' ? 'none' : `1px ${!projGraphicUrl && !isEditor ? 'dashed' : 'solid'} ${bskin?.borderColor ? resolveSkinColor(bskin.borderColor, border) : border}`,
            boxShadow: bskin?.shadow ? skinShadow(bskin.shadow, false) : undefined,
            padding: bskin?.paddingCqw ? `${bskin.paddingCqw}cqw` : sp(0.8),
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            position: 'relative',
            cursor: !isEditor && interactive && onGraphicClick ? 'pointer' : undefined,
            boxSizing: 'border-box',
          }}
        >
          {assetUrl ? (
            <img
              src={assetUrl}
              alt={projGraphic?.filename || cap}
              style={{ width: '100%', height: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }}
            />
          ) : inlineSvg ? (
            <div
              aria-label={cap}
              style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              dangerouslySetInnerHTML={{ __html: inlineSvg }}
            />
          ) : (
            <div style={{ textAlign: 'center', padding: '1.2cqw', color: muted, fontSize: sz(1.0) }}>
              {cap}
            </div>
          )}
          {!isEditor && interactive && onGraphicClick ? (
            <span
              style={{
                position: 'absolute',
                right: '0.7cqw',
                bottom: '0.7cqw',
                padding: '0.26cqw 0.7cqw',
                borderRadius: '999px',
                backgroundColor: 'rgba(15,23,42,0.72)',
                color: '#FFFFFF',
                fontSize: '0.86cqw',
                fontWeight: 600,
              }}
            >
              {projGraphicUrl ? '更换专属矢量图' : '上传专属矢量图'}
            </span>
          ) : null}
        </div>
      )
    }

    if (bt === 'photo') {
      const cap = blk.caption || '现场实拍 / 产品效果图位'
      return (
        <div
          role={!isEditor && interactive && onPhotoClick ? 'button' : undefined}
          tabIndex={!isEditor && interactive && onPhotoClick ? 0 : undefined}
          onClick={!isEditor && interactive && onPhotoClick ? () => onPhotoClick('photo') : undefined}
          style={{
            height: '100%',
            minHeight: '13cqw',
            borderRadius: '0.92cqw',
            border: !isEditor && photoRef?.url ? `1px solid ${border}` : `1.5px dashed color-mix(in srgb, ${primary} 42%, ${border})`,
            backgroundColor: soft,
            overflow: 'hidden',
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: !isEditor && interactive && onPhotoClick ? 'pointer' : undefined,
            boxSizing: 'border-box',
          }}
        >
          {!isEditor && photoRef?.url ? (
            <>
              <img src={photoRef.url} alt={photoRef.filename || cap} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              {interactive && onPhotoClick ? (
                <span style={{ position: 'absolute', right: '0.8cqw', bottom: '0.8cqw', padding: '0.3cqw 0.75cqw', borderRadius: '999px', backgroundColor: 'rgba(15,23,42,0.72)', color: '#FFFFFF', fontSize: '0.9cqw', fontWeight: 600 }}>
                  点击更换配图
                </span>
              ) : null}
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '1.4cqw', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.6cqw' }}>
              <div style={{ width: '3.8cqw', height: '3.8cqw', borderRadius: '0.9cqw', backgroundColor: `color-mix(in srgb, ${primary} 14%, ${bg})`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ThemeIcon iconId="layout-grid" color={primary} sizeCqw={1.9} />
              </div>
              <div style={{ fontSize: sz(1.08), fontWeight: 700, color: fg }}>
                <InlineText
                  value={cap}
                  editable={isEditor}
                  accentColor={primary}
                  ariaLabel="编辑配图说明"
                  onCommit={v => editorProps?.onUpdateBlock(blk.id, { caption: v })}
                />
              </div>
              {!compact ? <div style={{ fontSize: sz(0.9), color: muted }}>{isEditor ? '工作室点击即可上传真实图片' : '点击此处上传真实图片，导出 .pptx 原生嵌入'}</div> : null}
            </div>
          )}
        </div>
      )
    }

    if (bt === 'table') {
      const th = !isEditor && isPrimaryTable && tableHeaders && tableHeaders.length > 0 ? tableHeaders : (blk.headers || ['维度', '规划', '优势'])
      const tr = !isEditor && isPrimaryTable && tableRows && tableRows.length > 0 ? tableRows : (blk.rows || [])
      if (!isEditor) {
        const displayRows = compact ? tr.slice(0, 4) : tr
        const isTblSelected = !compact && (selectedBlockId === blk.id || Boolean(selectedBlockIds?.includes(blk.id)))
        return (
          <PptCanvasTable
            nodeId={blk.id}
            headers={th}
            rows={displayRows}
            fontSizeCss={sz(1.0)}
            lineHeight={1.38}
            dense={displayRows.length > 8}
            interactive={interactive && isPrimaryTable}
            isEditor={false}
            isSelected={isTblSelected}
            colors={{ primary, card, soft, border, fg, body, muted, darkBg, darkFg }}
            onSelectTable={shift => onSelectBlock?.(blk.id, { shift: Boolean(shift) })}
            onEditingChange={onEditingChange}
            onCommit={
              interactive && isPrimaryTable && onLegacyTableChange
                ? patch => onLegacyTableChange({ headers: patch.headers, rows: patch.rows, colWidths: patch.colWidths })
                : undefined
            }
            onExpandTable={
              interactive && isPrimaryTable && onExpandTable
                ? () => onExpandTable(blk.id)
                : undefined
            }
            onNotice={onTableNotice}
          />
        )
      }
      return (
        <div style={{ height: '100%', borderRadius: '0.78cqw', border: `1px solid ${border}`, overflow: 'hidden', backgroundColor: card, display: 'flex', flexDirection: 'column' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: sz(1.0), tableLayout: 'fixed' }}>
            <thead>
              <tr>
                {th.map((h, ci) => (
                  <th
                    key={ci}
                    style={{
                      backgroundColor: darkBg,
                      color: darkFg,
                      padding: `${sp(0.55)} ${sp(0.8)}`,
                      textAlign: 'left',
                      fontWeight: 700,
                      borderBottom: `2px solid ${primary}`,
                      wordBreak: 'break-word',
                    }}
                  >
                    <InlineText
                      value={h}
                      editable
                      accentColor={secondary}
                      ariaLabel={`编辑表头 ${ci + 1}`}
                      onCommit={v => {
                        const nextH = th.map((x, idx) => (idx === ci ? v : x))
                        editorProps?.onUpdateBlock(blk.id, { headers: nextH })
                      }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tr.map((row, ri) => (
                <tr key={ri} style={{ backgroundColor: ri % 2 === 1 ? soft : card }}>
                  {th.map((_, ci) => (
                    <td
                      key={ci}
                      style={{
                        padding: `${sp(0.52)} ${sp(0.8)}`,
                        borderTop: `1px solid ${border}`,
                        color: ci === th.length - 1 ? primary : ci === 0 ? fg : body,
                        fontWeight: ci === 0 || ci === th.length - 1 ? 700 : 400,
                        lineHeight: 1.4,
                        wordBreak: 'break-word',
                      }}
                    >
                      {row[ci] || '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }

    // List-based blocks: steps / cards / swot
    const tplList = blk.items || []
    const rawList =
      !isEditor && isPrimaryList && contentModel?.items && contentModel.items.length > 0
        ? contentModel.items
        : tplList
    const items = rawList.map((it, idx) => {
      const tplRef = tplList[idx]
      return {
        title: (it.title || '').trim() || `模块 ${idx + 1}`,
        metric: (it.metric || '').trim(),
        desc: (it.desc || '').trim(),
        titleRuns: it.titleRuns,
        metricRuns: it.metricRuns,
        descRuns: it.descRuns,
        tone: (it.tone || tplRef?.tone || 'auto') as SmartCardTone,
        iconId: it.iconId || tplRef?.iconId || '',
        iconAsset: it.iconAsset || tplRef?.iconAsset || '',
        iconTint: it.iconTint || tplRef?.iconTint || 'accent1',
        skin: it.skin || tplRef?.skin,
      }
    })
    const commitItem = (idx: number, patch: Partial<SmartLayoutItem>) => {
      if (isEditor) {
        const next = items.map((x, i) => (i === idx ? { ...x, ...patch } : { ...x }))
        editorProps?.onUpdateBlock(blk.id, { items: next })
      } else if (isPrimaryList && onItemChange) {
        onItemChange(idx, patch)
      }
    }
    const canEditItem = isEditor || (interactive && isPrimaryList && Boolean(onItemChange))

    if (bt === 'steps') {
      const isBand = bv === 'h-band'
      const isLeftBar = bv === 'left-bar'
      return (
        <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: sp(0.82), justifyContent: 'space-between' }}>
          {items.slice(0, 6).map((it, idx) => {
            const acc = resolveToneColor(it.tone, idx)
            const mergedSkin: SmartBlockSkin | undefined = (bskin || it.skin) ? { ...(bskin || {}), ...(it.skin || {}) } : undefined
            const isDarkCard = it.tone === 'dark' || mergedSkin?.bg === 'dark' || mergedSkin?.bg === 'dk2' || mergedSkin?.bg === 'accent1'
            const icId = it.iconId || (!isLeftBar && !isBand && !it.iconAsset ? STAGE_ICONS[idx % STAGE_ICONS.length] : '')
            const icAssetUrl = it.iconAsset ? elasticAssetUrl(it.iconAsset, it.iconTint || (isDarkCard ? 'lt1' : 'accent1')) : ''
            if (isBand) {
              return (
                <div
                  key={idx}
                  data-smart-item={isPrimaryList ? idx : undefined}
                  onClick={!isEditor && interactive && isPrimaryList && onItemClick ? () => onItemClick(idx) : undefined}
                  style={{
                    flex: '1 0 auto',
                    display: 'flex',
                    alignItems: 'stretch',
                    borderRadius: mergedSkin?.radiusCqw !== undefined ? `${mergedSkin.radiusCqw}cqw` : '0.82cqw',
                    backgroundColor: mergedSkin?.bg ? resolveSkinColor(mergedSkin.bg, card) : card,
                    border: `1px solid ${mergedSkin?.borderColor ? resolveSkinColor(mergedSkin.borderColor, border) : border}`,
                    overflow: 'hidden',
                    boxShadow: skinShadow(mergedSkin?.shadow, !isEditor && interactive && isPrimaryList && activeItemIndex === idx),
                  }}
                >
                  <div style={{ width: '24%', flexShrink: 0, backgroundColor: acc, color: '#FFFFFF', padding: `${sp(0.85)} ${sp(1.05)}`, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '0.25cqw' }}>
                    <div style={{ fontSize: szPt(mergedSkin?.titlePt, 1.16), fontWeight: 800, lineHeight: 1.25 }}>
                      <InlineText value={it.title} editable={canEditItem} accentColor="#FFFFFF" ariaLabel={`编辑色带 ${idx + 1} 标题`} onCommit={v => commitItem(idx, { title: v })} />
                    </div>
                    {it.metric ? (
                      <div style={{ fontSize: sz(0.9), opacity: 0.9, fontWeight: 600 }}>
                        <InlineText value={it.metric} editable={canEditItem} accentColor="#FFFFFF" ariaLabel={`编辑色带 ${idx + 1} 指标`} onCommit={v => commitItem(idx, { metric: v })} />
                      </div>
                    ) : null}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, padding: `${sp(0.85)} ${sp(1.25)}`, display: 'flex', alignItems: 'center', fontSize: szPt(mergedSkin?.bodyPt, 1.06), color: body, lineHeight: 1.52, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    <InlineText value={it.desc} placeholder="输入说明…" editable={canEditItem} multiline accentColor={acc} ariaLabel={`编辑色带 ${idx + 1} 正文`} onCommit={v => commitItem(idx, { desc: v })} />
                  </div>
                </div>
              )
            }
            const itemKey = `item:${blk.id}:${idx}`
            const titleKey = `sub:${blk.id}:${idx}:title`
            const metricKey = `sub:${blk.id}:${idx}:metric`
            const descKey = `sub:${blk.id}:${idx}:desc`
            const iconKey = `sub:${blk.id}:${idx}:icon`
            const itemSkinOv = !isEditor ? contentModel?.blockSkins?.[itemKey] : undefined
            const titleSk = !isEditor ? contentModel?.blockSkins?.[titleKey] : undefined
            const metricSk = !isEditor ? contentModel?.blockSkins?.[metricKey] : undefined
            const descSk = !isEditor ? contentModel?.blockSkins?.[descKey] : undefined
            const itemMergedSkin: SmartBlockSkin | undefined = (mergedSkin || itemSkinOv) ? { ...(mergedSkin || {}), ...(itemSkinOv || {}) } : undefined
            const stepSurf = cardSurface(acc, it.tone, idx, isLeftBar ? 'left-bar' : globalCardVariant, isPrimaryList, itemMergedSkin)
            const hasUserVectorIcon = Boolean(it.iconId)
            return (
              <div
                key={idx}
                data-smart-item={isPrimaryList ? idx : undefined}
                {...selAttrs(itemKey, `卡片 ${idx + 1}`)}
                onClick={
                  !isEditor && interactive
                    ? e => {
                        e.stopPropagation()
                        selectSub(itemKey, e.shiftKey)
                        if (isPrimaryList && !e.shiftKey) onItemClick?.(idx)
                      }
                    : undefined
                }
                style={{
                  flex: '1 0 auto',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.95cqw',
                  padding: itemMergedSkin?.paddingCqw ? `${itemMergedSkin.paddingCqw}cqw` : `${sp(0.88)} ${sp(1.12)}`,
                  cursor: !isEditor && interactive ? 'pointer' : undefined,
                  ...stepSurf,
                  borderTop: itemMergedSkin?.accentBar ? stepSurf.borderTop : undefined,
                  ...(!isEditor ? offsetCss(itemSkinOv) : {}),
                }}
              >
                {(!hasUserVectorIcon && icAssetUrl) ? (
                  <div
                    role={!compact && (isEditor || interactive) ? 'button' : undefined}
                    title={!compact && (isEditor || interactive) ? '单击从 42 套矢量图标库替换' : undefined}
                    {...selAttrs(iconKey, `卡片 ${idx + 1} · 图标`)}
                    onClick={!compact && (isEditor || interactive) ? e => { e.stopPropagation(); selectSub(iconKey, e.shiftKey); if (!e.shiftKey) onIconClick?.(iconKey) } : undefined}
                    style={{ display: 'inline-flex', cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined, borderRadius: '0.5cqw' }}
                  >
                    <img src={icAssetUrl} alt="" style={{ width: '2.9cqw', height: '2.9cqw', objectFit: 'contain', flexShrink: 0 }} />
                  </div>
                ) : icId ? (
                  <div
                    role={!compact && (isEditor || interactive) ? 'button' : undefined}
                    title={!compact && (isEditor || interactive) ? '单击从 42 套矢量图标库替换' : undefined}
                    {...selAttrs(iconKey, `卡片 ${idx + 1} · 图标`)}
                    onClick={!compact && (isEditor || interactive) ? e => { e.stopPropagation(); selectSub(iconKey, e.shiftKey); if (!e.shiftKey) onIconClick?.(iconKey) } : undefined}
                    style={{ width: '3.0cqw', height: '3.0cqw', borderRadius: '0.75cqw', backgroundColor: isDarkCard ? 'rgba(255,255,255,0.14)' : `color-mix(in srgb, ${acc} 13%, ${bg})`, border: `1px solid color-mix(in srgb, ${acc} 26%, transparent)`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined }}
                  >
                    <ThemeIcon iconId={icId} color={isDarkCard ? darkFg : acc} sizeCqw={1.52} />
                  </div>
                ) : null}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.28cqw' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.55cqw' }}>
                    {!isLeftBar && !icAssetUrl ? <span style={{ fontSize: sz(0.9), fontWeight: 900, color: isDarkCard ? secondary : acc }}>0{idx + 1}</span> : null}
                    <div
                      {...selAttrs(titleKey, `卡片 ${idx + 1} · 标题`)}
                      onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(titleKey, e.shiftKey) } : undefined}
                      style={{
                        fontSize: szPt(titleSk?.bodyPt ?? titleSk?.titlePt ?? itemMergedSkin?.titlePt, 1.18),
                        fontWeight: titleSk?.bold === false ? 500 : 800,
                        color: titleSk?.textColor && titleSk.textColor !== 'auto' ? resolveSkinColor(titleSk.textColor, fg) : (isDarkCard ? darkFg : fg),
                        flex: 1,
                        minWidth: 0,
                        borderRadius: '0.3cqw',
                        ...(!isEditor ? offsetCss(titleSk) : {}),
                      }}
                    >
                      {renderRichObjectText(titleKey, "编辑卡片 " + (idx + 1) + " 标题", it.title || '', it.titleRuns, 14, fg, true, canEditItem ? (text, runs) => commitItem(idx, { title: text, titleRuns: runs }) : undefined)}
                    </div>
                    {it.metric ? (
                      <span
                        data-smart-sub-metric={idx}
                        {...selAttrs(metricKey, `卡片 ${idx + 1} · 指标胶囊`)}
                        onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(metricKey, e.shiftKey) } : undefined}
                        style={{
                          padding: '0.16cqw 0.6cqw',
                          borderRadius: metricSk?.radiusCqw !== undefined ? `${metricSk.radiusCqw}cqw` : '999px',
                          backgroundColor: metricSk?.bg ? resolveSkinColor(metricSk.bg, soft) : (isDarkCard ? 'rgba(255,255,255,0.14)' : soft),
                          border: metricSk?.borderColor && metricSk.borderColor !== 'none' ? `${metricSk.borderWidthPx ?? 1}px ${metricSk.borderStyle || 'solid'} ${resolveSkinColor(metricSk.borderColor, acc)}` : undefined,
                          color: metricSk?.textColor && metricSk.textColor !== 'auto' ? resolveSkinColor(metricSk.textColor, acc) : (isDarkCard ? darkFg : acc),
                          fontSize: szPt(metricSk?.bodyPt, 0.9),
                          fontWeight: metricSk?.bold === false ? 500 : 700,
                          flexShrink: 0,
                          cursor: !isEditor && interactive ? 'pointer' : undefined,
                          ...(!isEditor ? offsetCss(metricSk) : {}),
                        }}
                      >
                        {renderRichObjectText(metricKey, "编辑卡片 " + (idx + 1) + " 指标", it.metric || '', it.metricRuns, 11, acc, true, canEditItem ? (text, runs) => commitItem(idx, { metric: text, metricRuns: runs }) : undefined)}
                      </span>
                    ) : null}
                  </div>
                  {it.desc || canEditItem ? (
                    <div
                      {...selAttrs(descKey, `卡片 ${idx + 1} · 正文`)}
                      onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(descKey, e.shiftKey) } : undefined}
                      style={{
                        fontSize: szPt(descSk?.bodyPt ?? itemMergedSkin?.bodyPt, 1.02),
                        fontWeight: (descSk?.bold ?? itemMergedSkin?.bold) ? 600 : 400,
                        color: descSk?.textColor && descSk.textColor !== 'auto' ? resolveSkinColor(descSk.textColor, body) : (itemMergedSkin?.textColor && itemMergedSkin.textColor !== 'auto' ? resolveSkinColor(itemMergedSkin.textColor, body) : (isDarkCard ? 'rgba(255,255,255,0.85)' : body)),
                        lineHeight: descSk?.lineHeight ?? itemMergedSkin?.lineHeight ?? 1.5,
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        borderRadius: '0.3cqw',
                        ...(!isEditor ? offsetCss(descSk) : {}),
                      }}
                    >
                      {renderRichObjectText(descKey, "编辑卡片 " + (idx + 1) + " 说明", it.desc || '', it.descRuns, 11, fg, false, canEditItem ? (text, runs) => commitItem(idx, { desc: text, descRuns: runs }) : undefined)}
                    </div>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      )
    }

    // cards or swot
    const isSwot = bt === 'swot'
    const isKpi = bv === 'kpi'
    const isGrid2 = isSwot || bv === 'grid-2'
    const shown = items.slice(0, isSwot ? 4 : 6)
    const colCount = isGrid2 ? 2 : Math.max(1, Math.min(5, blk.columns || shown.length || 3))
    const dense = colCount >= 4
    const effVariant = bv && ['top-bar', 'left-bar', 'soft', 'minimal'].includes(bv) ? bv : globalCardVariant
    const connType = bskin?.connector || 'none'
    const useFlexConn = !isGrid2 && connType !== 'none' && shown.length >= 2 && shown.length <= colCount
    const swotLabels = [
      { tag: 'S · 优势', color: primary },
      { tag: 'W · 短板', color: '#64748B' },
      { tag: 'O · 机会', color: secondary },
      { tag: 'T · 威胁', color: darkBg },
    ]

    const renderConnector = (key: string) => (
      <div
        key={key}
        aria-hidden="true"
        style={{
          width: '2.1cqw',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: primary,
        }}
      >
        {connType === 'line' ? (
          <div style={{ width: '100%', height: '0.24cqw', borderRadius: 99, backgroundColor: `color-mix(in srgb, ${primary} 55%, transparent)` }} />
        ) : connType === 'chevron' ? (
          <svg viewBox="0 0 24 24" style={{ width: '1.7cqw', height: '1.7cqw', display: 'block' }}>
            <path d="M5 4l9 8-9 8h5l9-8-9-8H5z" fill={primary} opacity="0.72" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" style={{ width: '1.8cqw', height: '1.8cqw', display: 'block' }}>
            <path d="M3 10h11V6l7 6-7 6v-4H3v-4z" fill={primary} opacity="0.72" />
          </svg>
        )}
      </div>
    )

    return (
      <div
        style={
          useFlexConn
            ? {
                height: '100%',
                display: 'flex',
                alignItems: 'stretch',
                gap: sp(0.35),
              }
            : {
                height: '100%',
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.min(colCount, Math.max(1, shown.length))}, minmax(0, 1fr))`,
                gap: dense ? sp(0.9) : sp(1.2),
                alignItems: 'stretch',
              }
        }
      >
        {shown.map((it, idx) => {
          const itemKey = `item:${blk.id}:${idx}`
          const titleKey = `sub:${blk.id}:${idx}:title`
          const metricKey = `sub:${blk.id}:${idx}:metric`
          const descKey = `sub:${blk.id}:${idx}:desc`
          const iconKey = `sub:${blk.id}:${idx}:icon`
          const acc = resolveToneColor(it.tone, idx, isSwot ? swotLabels[idx % 4].color : undefined)
          const itemSkinOv = !isEditor ? contentModel?.blockSkins?.[itemKey] : undefined
          const titleSk = !isEditor ? contentModel?.blockSkins?.[titleKey] : undefined
          const metricSk = !isEditor ? contentModel?.blockSkins?.[metricKey] : undefined
          const descSk = !isEditor ? contentModel?.blockSkins?.[descKey] : undefined
          const mergedSkin: SmartBlockSkin | undefined = (bskin || it.skin || itemSkinOv) ? { ...(bskin || {}), ...(it.skin || {}), ...(itemSkinOv || {}) } : undefined
          const isDarkCard = it.tone === 'dark' || mergedSkin?.bg === 'dark' || mergedSkin?.bg === 'dk2' || mergedSkin?.bg === 'accent1'
          const tagTxt = isSwot ? swotLabels[idx % 4].tag : `0${idx + 1}`
          const hasUserVec = Boolean(it.iconId)
          const icAssetUrl = (!hasUserVec && it.iconAsset) ? elasticAssetUrl(it.iconAsset, it.iconTint || (isDarkCard ? 'lt1' : 'accent1')) : ''
          const badgeStyle = mergedSkin?.badgeStyle || 'pill'
          const cardNode = isKpi ? (
            <div
              key={`c-${idx}`}
              data-smart-item={isPrimaryList ? idx : undefined}
              {...selAttrs(itemKey, `指标卡 ${idx + 1}`)}
              onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(itemKey, e.shiftKey); if (isPrimaryList && !e.shiftKey) onItemClick?.(idx) } : undefined}
              style={{
                flex: useFlexConn ? 1 : undefined,
                minWidth: 0,
                padding: mergedSkin?.paddingCqw ? `${mergedSkin.paddingCqw}cqw` : `${sp(0.86)} ${sp(1.08)}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.26cqw',
                textAlign: mergedSkin?.align || 'left',
                cursor: !isEditor && interactive ? 'pointer' : undefined,
                ...cardSurface(acc, it.tone, idx, effVariant, isPrimaryList, mergedSkin),
                ...(!isEditor ? offsetCss(itemSkinOv) : {}),
              }}
            >
              <div {...selAttrs(titleKey, `指标卡 ${idx + 1} · 标题`)} onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(titleKey, e.shiftKey) } : undefined} style={{ fontSize: szPt(titleSk?.bodyPt ?? mergedSkin?.titlePt, 0.96), fontWeight: titleSk?.bold === false ? 500 : 700, color: titleSk?.textColor && titleSk.textColor !== 'auto' ? resolveSkinColor(titleSk.textColor, muted) : (isDarkCard ? 'rgba(255,255,255,0.75)' : muted), borderRadius: '0.25cqw' }}>
                {renderRichObjectText(titleKey, "编辑卡片 " + (idx + 1) + " 标题", it.title || '', it.titleRuns, 14, fg, true, canEditItem ? (text, runs) => commitItem(idx, { title: text, titleRuns: runs }) : undefined)}
              </div>
              <div {...selAttrs(metricKey, `指标卡 ${idx + 1} · 数值`)} onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(metricKey, e.shiftKey) } : undefined} style={{ fontSize: szPt(metricSk?.bodyPt ?? mergedSkin?.metricPt, 1.75), fontWeight: 900, color: metricSk?.textColor && metricSk.textColor !== 'auto' ? resolveSkinColor(metricSk.textColor, acc) : (isDarkCard ? darkFg : acc), lineHeight: 1.15, borderRadius: '0.25cqw' }}>
                {renderRichObjectText(metricKey, "编辑卡片 " + (idx + 1) + " 指标", it.metric || '', it.metricRuns, 11, acc, true, canEditItem ? (text, runs) => commitItem(idx, { metric: text, metricRuns: runs }) : undefined)}
              </div>
              {it.desc || canEditItem ? (
                <div {...selAttrs(descKey, `指标卡 ${idx + 1} · 说明`)} onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(descKey, e.shiftKey) } : undefined} style={{ fontSize: szPt(descSk?.bodyPt ?? mergedSkin?.bodyPt, 0.94), color: descSk?.textColor && descSk.textColor !== 'auto' ? resolveSkinColor(descSk.textColor, body) : (isDarkCard ? 'rgba(255,255,255,0.84)' : body), lineHeight: descSk?.lineHeight ?? 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word', borderRadius: '0.25cqw' }}>
                  {renderRichObjectText(descKey, "编辑卡片 " + (idx + 1) + " 说明", it.desc || '', it.descRuns, 11, fg, false, canEditItem ? (text, runs) => commitItem(idx, { desc: text, descRuns: runs }) : undefined)}
                </div>
              ) : null}
            </div>
          ) : (
            <div
              key={`c-${idx}`}
              data-smart-item={isPrimaryList ? idx : undefined}
              {...selAttrs(itemKey, `卡片 ${idx + 1}`)}
              onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(itemKey, e.shiftKey); if (isPrimaryList && !e.shiftKey) onItemClick?.(idx) } : undefined}
              style={{
                flex: useFlexConn ? 1 : undefined,
                minWidth: 0,
                padding: mergedSkin?.paddingCqw ? `${mergedSkin.paddingCqw}cqw` : (dense ? `${sp(1.0)} ${sp(0.98)}` : `${sp(1.22)} ${sp(1.22)}`),
                display: 'flex',
                flexDirection: 'column',
                gap: '0.62cqw',
                textAlign: mergedSkin?.align || 'left',
                cursor: !isEditor && interactive ? 'pointer' : undefined,
                ...cardSurface(acc, it.tone, idx, effVariant, isPrimaryList, mergedSkin),
                ...(!isEditor ? offsetCss(itemSkinOv) : {}),
              }}
            >
              {(badgeStyle !== 'none' || icAssetUrl || it.iconId || it.metric) ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: mergedSkin?.align === 'center' ? 'center' : 'space-between', gap: '0.45cqw' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45cqw' }}>
                    {icAssetUrl ? (
                      <div role={!compact && (isEditor || interactive) ? 'button' : undefined} title={!compact && (isEditor || interactive) ? '单击更换矢量图标' : undefined} {...selAttrs(iconKey, `卡片 ${idx + 1} · 图标`)} onClick={!compact && (isEditor || interactive) ? e => { e.stopPropagation(); selectSub(iconKey, e.shiftKey); if (!e.shiftKey) onIconClick?.(iconKey) } : undefined} style={{ display: 'inline-flex', cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined, borderRadius: '0.4cqw' }}>
                        <img src={icAssetUrl} alt="" style={{ width: '2.5cqw', height: '2.5cqw', objectFit: 'contain', flexShrink: 0 }} />
                      </div>
                    ) : badgeStyle !== 'none' ? (
                      <span
                        style={{
                          padding: badgeStyle === 'circle' ? '0.28cqw 0.56cqw' : '0.22cqw 0.65cqw',
                          borderRadius: badgeStyle === 'circle' ? '999px' : badgeStyle === 'square' ? '0.2cqw' : '0.45cqw',
                          backgroundColor: isDarkCard ? secondary : acc,
                          color: '#FFFFFF',
                          fontSize: sz(0.94),
                          fontWeight: 800,
                        }}
                      >
                        {tagTxt}
                      </span>
                    ) : null}
                    {!icAssetUrl && it.iconId ? (
                      <div role={!compact && (isEditor || interactive) ? 'button' : undefined} title={!compact && (isEditor || interactive) ? '单击更换矢量图标' : undefined} {...selAttrs(iconKey, `卡片 ${idx + 1} · 图标`)} onClick={!compact && (isEditor || interactive) ? e => { e.stopPropagation(); selectSub(iconKey, e.shiftKey); if (!e.shiftKey) onIconClick?.(iconKey) } : undefined} style={{ display: 'inline-flex', cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined, borderRadius: '0.4cqw' }}>
                        <ThemeIcon iconId={it.iconId} color={isDarkCard ? darkFg : acc} sizeCqw={1.42} />
                      </div>
                    ) : null}
                  </div>
                  {it.metric ? (
                    <span
                      data-smart-sub-metric={idx}
                      {...selAttrs(metricKey, `卡片 ${idx + 1} · 指标胶囊`)}
                      onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(metricKey, e.shiftKey) } : undefined}
                      style={{
                        padding: '0.2cqw 0.6cqw',
                        borderRadius: metricSk?.radiusCqw !== undefined ? `${metricSk.radiusCqw}cqw` : '999px',
                        backgroundColor: metricSk?.bg ? resolveSkinColor(metricSk.bg, soft) : (isDarkCard ? 'rgba(255,255,255,0.16)' : soft),
                        border: metricSk?.borderColor && metricSk.borderColor !== 'none' ? `${metricSk.borderWidthPx ?? 1}px ${metricSk.borderStyle || 'solid'} ${resolveSkinColor(metricSk.borderColor, acc)}` : undefined,
                        color: metricSk?.textColor && metricSk.textColor !== 'auto' ? resolveSkinColor(metricSk.textColor, acc) : (isDarkCard ? darkFg : acc),
                        fontSize: szPt(metricSk?.bodyPt ?? mergedSkin?.metricPt, dense ? 0.94 : 0.96),
                        fontWeight: metricSk?.bold === false ? 500 : 700,
                        maxWidth: '68%',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        cursor: !isEditor && interactive ? 'pointer' : undefined,
                        ...(!isEditor ? offsetCss(metricSk) : {}),
                      }}
                    >
                      {renderRichObjectText(metricKey, "编辑卡片 " + (idx + 1) + " 指标", it.metric || '', it.metricRuns, 11, acc, true, canEditItem ? (text, runs) => commitItem(idx, { metric: text, metricRuns: runs }) : undefined)}
                    </span>
                  ) : null}
                </div>
              ) : null}
              <div
                {...selAttrs(titleKey, `卡片 ${idx + 1} · 标题`)}
                onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(titleKey, e.shiftKey) } : undefined}
                style={{
                  fontSize: szPt(titleSk?.bodyPt ?? titleSk?.titlePt ?? mergedSkin?.titlePt, dense ? 1.18 : 1.34),
                  fontWeight: titleSk?.bold === false ? 500 : 800,
                  color: titleSk?.textColor && titleSk.textColor !== 'auto' ? resolveSkinColor(titleSk.textColor, fg) : (isDarkCard ? darkFg : fg),
                  lineHeight: titleSk?.lineHeight ?? 1.3,
                  wordBreak: 'break-word',
                  borderRadius: '0.3cqw',
                  ...(!isEditor ? offsetCss(titleSk) : {}),
                }}
              >
                {renderRichObjectText(titleKey, "编辑卡片 " + (idx + 1) + " 标题", it.title || '', it.titleRuns, 14, fg, true, canEditItem ? (text, runs) => commitItem(idx, { title: text, titleRuns: runs }) : undefined)}
              </div>
              <div
                {...selAttrs(descKey, `卡片 ${idx + 1} · 正文`)}
                onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectSub(descKey, e.shiftKey) } : undefined}
                style={{
                  flex: 1,
                  fontSize: szPt(descSk?.bodyPt ?? mergedSkin?.bodyPt, dense ? 0.96 : 1.06),
                  fontWeight: (descSk?.bold ?? mergedSkin?.bold) ? 600 : 400,
                  color: descSk?.textColor && descSk.textColor !== 'auto' ? resolveSkinColor(descSk.textColor, body) : (mergedSkin?.textColor && mergedSkin.textColor !== 'auto' ? resolveSkinColor(mergedSkin.textColor, body) : (isDarkCard ? 'rgba(255,255,255,0.86)' : body)),
                  lineHeight: descSk?.lineHeight ?? mergedSkin?.lineHeight ?? 1.54,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  borderRadius: '0.3cqw',
                  ...(!isEditor ? offsetCss(descSk) : {}),
                }}
              >
                {renderRichObjectText(descKey, "编辑卡片 " + (idx + 1) + " 说明", it.desc || '', it.descRuns, 11, fg, false, canEditItem ? (text, runs) => commitItem(idx, { desc: text, descRuns: runs }) : undefined)}
              </div>
            </div>
          )
          return useFlexConn && idx < shown.length - 1 ? [cardNode, renderConnector(`conn-${idx}`)] : cardNode
        })}
      </div>
    )
  }

  const visibleRows = baseRows.filter(rr => {
    if (!hideHeadline) return true
    return !(rr.cols.length === 1 && rr.cols[0].block.id === primaryBannerId)
  })

  const outerStyle: CSSProperties = {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: compact ? '0.78cqw' : isEditor ? '6px' : sp(1.05),
    padding: compact ? '0.88cqw 2.4cqw 0.88cqw' : `${sp(1.05)} 3.4cqw ${sp(0.9)}`,
    overflow: compact ? 'hidden' : 'auto',
    boxSizing: 'border-box',
    position: 'relative',
  }

  return (
    <div
      ref={rowsRef}
      style={outerStyle}
      data-smart-preset={smartSpec.preset || 'custom'}
      onClick={
        isEditor
          ? () => { editorProps?.onSelectBlock(null); setInsertPickerIdx(null) }
          : interactive && onSelectBlock
            ? () => onSelectBlock(null)
            : undefined
      }
    >
      {!compact && !isEditor && overloaded ? (
        <div
          role="status"
          aria-label="内容超出 16:9 底线提示"
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: '0.55cqw',
            right: '1.2cqw',
            zIndex: 45,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 10px',
            borderRadius: 999,
            background: 'rgba(15, 23, 42, 0.88)',
            color: '#FFFFFF',
            fontSize: 11,
            fontWeight: 600,
            boxShadow: '0 6px 18px rgba(15,23,42,0.22)',
          }}
        >
          <span>内容已达 9pt 底线</span>
          {onSplitContinuation ? (
            <button
              type="button"
              onClick={onSplitContinuation}
              style={{
                padding: '2px 9px',
                borderRadius: 999,
                border: 'none',
                background: primary,
                color: '#FFFFFF',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              拆分为续页
            </button>
          ) : null}
        </div>
      ) : null}

      {dragRatioLabel ? (
        <div
          style={{
            position: 'absolute',
            top: 8,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '3px 10px',
            borderRadius: 999,
            background: '#0F172A',
            color: '#FFFFFF',
            fontSize: 11,
            fontWeight: 700,
            zIndex: 60,
            pointerEvents: 'none',
          }}
        >
          列宽比例：{dragRatioLabel}
        </div>
      ) : null}

      {isEditor ? renderInsertTrigger(0, visibleRows.length === 0) : null}

      {visibleRows.map((row, rowIdx) => {
        const effCols = !isEditor && contentModel?.hiddenBlocks
          ? row.cols.filter(c => !contentModel.hiddenBlocks?.[c.block.id])
          : row.cols
        if (!effCols.length) return null
        const hasTwoColSplit = !isEditor && effCols.length === 2 && st.splitPct !== undefined
        const colWeights = hasTwoColSplit
          ? [Math.max(24, Math.min(68, st.splitPct!)), Math.max(32, 100 - Math.max(24, Math.min(68, st.splitPct!)))]
          : effCols.map(c => c.weight || 1)
        const totalW = colWeights.reduce((a, b) => a + b, 0) || 1

        return (
          <div
            key={row.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: row.grow ? '1 0 auto' : '0 0 auto',
              minHeight: 0,
            }}
          >
            <div
              data-smart-row={row.id}
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'stretch',
                gap: isEditor ? '0px' : sp(1.25),
                minHeight: 0,
                position: 'relative',
              }}
            >
              {effCols.map((col, cIdx) => {
                const blk = col.block
                const activeSelId = isEditor ? editorProps?.selectedBlockId : selectedBlockId
                const isSelected = Boolean(activeSelId && activeSelId === blk.id)
                const pct = `${((colWeights[cIdx] / totalW) * 100).toFixed(2)}%`
                return (
                  <div key={col.id} style={{ display: 'contents' }}>
                    <div
                      data-smart-block-id={blk.id}
                      data-smart-block-type={blk.type}
                      {...selAttrs(blk.id, SMART_BLOCK_CATALOG.find(d => d.type === blk.type)?.label || blk.type)}
                      onClick={
                        isEditor
                          ? e => {
                              e.stopPropagation()
                              editorProps?.onSelectBlock(blk.id)
                              setInsertPickerIdx(null)
                            }
                          : interactive && onSelectBlock
                            ? e => {
                                e.stopPropagation()
                                selectSub(blk.id, e.shiftKey)
                              }
                            : undefined
                      }
                      style={{
                        flex: `0 0 ${pct}`,
                        maxWidth: pct,
                        minWidth: 0,
                        position: 'relative',
                        borderRadius: '0.9cqw',
                        outline: isEditor && isSelected ? `2px solid ${primary}` : isEditor ? '1px dashed transparent' : undefined,
                        outlineOffset: 2,
                        cursor: isEditor ? 'pointer' : undefined,
                        ...(!isEditor ? offsetCss(contentModel?.blockSkins?.[blk.id]) : {}),
                      }}
                    >
                      {isSelected && editorProps ? (
                        <div
                          role="toolbar"
                          aria-label="区块快捷操作条"
                          onClick={e => e.stopPropagation()}
                          style={{
                            position: 'absolute',
                            top: -34,
                            left: '50%',
                            transform: 'translateX(-50%)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '4px 8px',
                            borderRadius: 999,
                            background: '#0F172A',
                            color: '#FFFFFF',
                            fontSize: 11,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            boxShadow: '0 6px 18px rgba(15,23,42,0.28)',
                            zIndex: 40,
                          }}
                        >
                          <span style={{ opacity: 0.72, paddingRight: 4 }}>
                            {SMART_BLOCK_CATALOG.find(d => d.type === blk.type)?.label || blk.type}
                          </span>
                          {(blk.type === 'cards' || blk.type === 'steps') ? (
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...(blk.items || []), { title: `新模块 ${(blk.items?.length || 0) + 1}`, metric: '', desc: '输入补充说明…' }]
                                editorProps.onUpdateBlock(blk.id, { items: next })
                              }}
                              style={{ padding: '2px 7px', borderRadius: 6, background: 'rgba(255,255,255,0.14)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11 }}
                            >
                              +加卡
                            </button>
                          ) : null}
                          {blk.type === 'banner' ? (
                            <button
                              type="button"
                              onClick={() => editorProps.onUpdateBlock(blk.id, { variant: blk.variant === 'dark' ? 'soft' : 'dark' })}
                              style={{ padding: '2px 7px', borderRadius: 6, background: 'rgba(255,255,255,0.14)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11 }}
                            >
                              {blk.variant === 'dark' ? '切浅底综述' : '切深色结论'}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => editorProps.onSplitRow(row.id, row.cols.length === 1 ? 2 : row.cols.length === 2 ? 3 : 1)}
                            style={{ padding: '2px 7px', borderRadius: 6, background: 'rgba(255,255,255,0.14)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11 }}
                          >
                            {row.cols.length === 1 ? '拆双栏' : row.cols.length === 2 ? '拆三栏' : '合单栏'}
                          </button>
                          <button
                            type="button"
                            disabled={rowIdx === 0}
                            onClick={() => editorProps.onMoveRow(row.id, -1)}
                            style={{ padding: '2px 6px', borderRadius: 6, background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', cursor: rowIdx === 0 ? 'default' : 'pointer', opacity: rowIdx === 0 ? 0.4 : 1, fontSize: 11 }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={rowIdx >= visibleRows.length - 1}
                            onClick={() => editorProps.onMoveRow(row.id, 1)}
                            style={{ padding: '2px 6px', borderRadius: 6, background: 'rgba(255,255,255,0.12)', color: '#fff', border: 'none', cursor: rowIdx >= visibleRows.length - 1 ? 'default' : 'pointer', opacity: rowIdx >= visibleRows.length - 1 ? 0.4 : 1, fontSize: 11 }}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            onClick={() => editorProps.onDeleteBlock(blk.id)}
                            style={{ padding: '2px 7px', borderRadius: 6, background: 'rgba(239,68,68,0.85)', color: '#fff', border: 'none', cursor: 'pointer', fontSize: 11 }}
                          >
                            删除
                          </button>
                        </div>
                      ) : null}

                      {renderBlockContent(blk)}
                    </div>

                    {isEditor && cIdx < row.cols.length - 1 ? (
                      <div
                        role="separator"
                        aria-label="拖拽调整列宽比例"
                        title="按住左右拖拽调整分栏比例"
                        onPointerDown={e => startColDrag(e, row, cIdx)}
                        style={{
                          width: 14,
                          margin: '0 -2px',
                          flexShrink: 0,
                          cursor: 'col-resize',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          zIndex: 15,
                        }}
                      >
                        <div style={{ width: 4, height: '42%', minHeight: 24, borderRadius: 999, background: primary, opacity: 0.48 }} />
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
            {isEditor ? renderInsertTrigger(rowIdx + 1, false) : null}
          </div>
        )
      })}
    </div>
  )
}
