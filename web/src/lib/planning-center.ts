import type { JSONContent } from '@tiptap/core'
import type {
  FreeSlideItem,
  SkeletonBlock,
  SlideThemeTokens,
  SmartBlockSkin,
  SmartBoxBlockOverride,
  SmartLayoutSpec,
  SmartLayoutStyle,
} from '@capability-ui/ppt-slide-skeleton'
import type { SmartLayoutItem } from '@capability-ui/ppt-smart-layout'
import type { SmartTextRun } from '@capability-ui/ppt-box-tree'
import type { CanvasElementRemoval } from './planning-center-elements'
import type { PcV4PageForm } from './planning-center-v4-content'
import { platformApi } from '@/lib/platform-api'

export const PLANNING_CENTER_API = '/platform/v2/planning-center'

export type PcTheme = SlideThemeTokens & {
  tableStyle?: string
  fonts?: { major: string; minor: string }
  ooxmlColors?: Record<string, string>
  rawSwatches?: string[]
  ratioRule?: string
}

export type PcLayoutSlot = {
  id: string
  spId: string
  name: string
  role: 'title' | 'subtitle' | 'body' | 'label' | string
  label: string
  sample: string
  fontSize: number
  maxChars: number
  box: [number, number, number, number]
  locked?: boolean
  semanticKey?: string
  contentTopic?: string
  aiHint?: string
}

export type PcLayoutImageMeta = {
  id: string
  picId: string
  embedRid: string
  name: string
  label: string
  role: 'replaceable' | 'decorative' | string
  replaceable: boolean
  semanticKey?: string
  contentTopic?: string
  tintRole?: 'none' | 'accent1' | 'accent2' | 'dk1' | 'lt1' | string
  iconId?: string
  badgeStyle?: 'plain' | 'soft-circle' | 'solid-circle' | string
  box: [number, number, number, number]
}

export type PcStashedItem = {
  id: string
  kind: 'summary' | 'card' | 'note' | 'table'
  label: string
  title?: string
  text: string
  table?: PcTableData
}

export type PcLayoutSnapshot = {
  layoutName?: string
  blocks?: Record<string, SmartBoxBlockOverride>
  blockSkins?: Record<string, SmartBlockSkin>
  headline?: string
  heroVal?: string
  heroSub?: string
  items?: SmartLayoutItem[]
  images?: Record<string, { mediaId: string; filename: string; url: string; tint?: boolean }>
  freeItems?: FreeSlideItem[]
  groups?: Record<string, string[]>
  hiddenBlocks?: Record<string, boolean>
  elementRemovals?: Record<string, CanvasElementRemoval>
  backgroundSnapshots?: Record<string, SmartBlockSkin>
  table?: PcTableData
  savedAt: string
}

export type PcContentModel = {
  title?: string
  headline?: string
  headlineRuns?: SmartTextRun[]
  heroVal?: string
  heroSub?: string
  coverTags?: string
  coverMeta?: string
  items?: SmartLayoutItem[]
  style?: SmartLayoutStyle
  blockSkins?: Record<string, SmartBlockSkin>
  blocks?: Record<string, SmartBoxBlockOverride>
  images?: Record<string, { mediaId: string; filename: string; url: string; tint?: boolean }>
  defaultCoverObjects?: boolean
  freeItems?: FreeSlideItem[]
  groups?: Record<string, string[]>
  hiddenBlocks?: Record<string, boolean>
  elementRemovals?: Record<string, CanvasElementRemoval>
  backgroundSnapshots?: Record<string, SmartBlockSkin>
  extra?: Record<string, string>
  stashedNotes?: PcStashedItem[]
  layoutSnapshots?: Record<string, PcLayoutSnapshot>
  v4Form?: PcV4PageForm
}

/** Materialize the native cover objects for pages without a bound layout. */
export function withEditableDefaultCover(cm: PcContentModel, title: string, guidance = ''): PcContentModel {
  if (cm.defaultCoverObjects) return cm
  const coverItems: FreeSlideItem[] = [
    { id: 'cover-title', kind: 'text', label: '封面主标题', text: cm.title || title,
      xPct: 5.5, yPct: 38.5, wPct: 62, hPct: 11, skin: { bodyPt: 40, bold: true, textColor: 'lt1' } },
    { id: 'cover-subtitle', kind: 'text', label: '封面副标题', text: cm.headline || guidance,
      xPct: 5.5, yPct: 49.5, wPct: 60, hPct: 11, skin: { bodyPt: 16, textColor: 'lt1' } },
    { id: 'cover-meta', kind: 'text', label: '封面落款', text: cm.coverMeta || '产品企划中心 · 原生 WPS 可编辑演示稿',
      xPct: 5.5, yPct: 64, wPct: 59, hPct: 6, skin: { bodyPt: 12, textColor: 'lt1' } },
  ]
  return { ...cm, defaultCoverObjects: true, freeItems: [...coverItems, ...(cm.freeItems || [])] }
}

export type PcLayoutTableMeta = {
  index: number
  rows: number
  cols: number
  headers: string[]
  sampleRows: string[][]
}

export type PcStyleLayout = {
  id: string
  pack_id: string
  packName?: string
  slide_no: number
  name: string
  layout_type: string
  structureKind?: string
  itemCapacity?: number
  hasImages?: boolean
  fingerprint?: string
  zone?: 'full' | 'body' | string
  smartSpec?: SmartLayoutSpec | null
  isSmart?: boolean
  isElastic?: boolean
  elasticAssets?: string[]
  builtin?: boolean
  recommendedSections: string[]
  slots: PcLayoutSlot[]
  tables: PcLayoutTableMeta[]
  images?: PcLayoutImageMeta[]
  skeleton: SkeletonBlock[]
  colorMap?: Record<string, { scheme?: string; lumMod?: number; lumOff?: number }>
  char_count: number
  pic_count: number
  enabled: boolean
  position: number
  owner?: string
  scope?: 'personal' | 'shared'
  status?: 'draft' | 'active' | 'archived'
  standalone?: boolean
  hasPreview?: boolean
  hasOriginalBackup?: boolean
  previewUrl?: string
  source_filename?: string
  washed_nodes?: number
  size_bytes?: number
  revision?: number
  created?: string
  updated?: string
}

export type PcSectionCatalogItem = {
  chapter: string
  code: string
  title: string
  layoutType: string
  required?: boolean
  defaultEnabled?: boolean
  pageEngine?: 'frame' | 'fixed' | 'fixed-form' | 'asset-matrix' | 'dynamic' | string
  v4SlideRef?: string
  guidance?: string
}

export type PcStagingSlide = {
  slideNo: number
  name: string
  layoutType: string
  structureKind?: string
  itemCapacity?: number
  hasImages?: boolean
  fingerprint?: string
  zone?: 'full' | 'body' | string
  smartSpec?: SmartLayoutSpec | null
  isSmart?: boolean
  isElastic?: boolean
  elasticAssets?: string[]
  builtin?: boolean
  recommendedSections: string[]
  slots: PcLayoutSlot[]
  tables: PcLayoutTableMeta[]
  images?: PcLayoutImageMeta[]
  skeleton: SkeletonBlock[]
  charCount: number
  picCount: number
}

export type PcStagingInspect = {
  stagingId: string
  sourceFilename: string
  slideCount: number
  isSingleSlide: boolean
  theme: PcTheme
  washedColorNodes: number
  originalBytes: number
  cleanedBytes: number
  slides: PcStagingSlide[]
}

export type PcStylePack = {
  id: string
  owner: string
  scope: 'personal' | 'shared'
  status: 'draft' | 'active' | 'archived'
  name: string
  source_filename: string
  theme: PcTheme
  layout_count: number
  washed_nodes: number
  size_bytes: number
  revision: number
  created: string
  updated: string
  builtin: boolean
  layouts?: PcStyleLayout[]
  originalBytes?: number
  cleanedBytes?: number
}

export type PcTableData = {
  headers?: string[]
  rows?: string[][]
  highlightCells?: Record<string, 'accent' | 'badge'>
  maxRowsPerSlide?: number
}

export type PcSection = {
  id: string
  project_id: string
  chapter: string
  code: string
  title: string
  position: number
  enabled: boolean
  editor_mode: 'rich' | 'table' | 'slots'
  layout_type: string
  layout_id: string
  guidance: string
  aiFieldSchema: string[]
  slots: Record<string, string>
  table: PcTableData
  richContent: JSONContent
  contentModel?: PcContentModel
  layoutLocked?: boolean
  chromeMode?: 'auto' | 'apply' | 'none'
  backgroundOverrideId?: string
  headerOverrideId?: string
  revision: number
  updated: string
}

export type PcChromeAsset = {
  id: string
  owner: string
  scope: 'personal' | 'shared'
  status: 'draft' | 'active' | 'archived'
  kind: 'background' | 'header'
  name: string
  builtin: boolean
  preset_key: string
  config: {
    desc?: string
    opacity?: number
    veilOpacity?: number
    tintWithAccent?: boolean
    heightPct?: number
    titleSpId?: string
    shapeCount?: number
    colorMap?: Record<string, { scheme?: string; lumMod?: number; lumOff?: number }>
    ext?: string
  }
  hasCustomAsset?: boolean
  mediaUrl?: string
  source_filename?: string
  size_bytes?: number
  revision: number
  created: string
  updated: string
}

export type PcExportRecord = {
  id: string
  kind: 'generated' | 'wps_final'
  filename: string
  theme_name?: string
  themeName?: string
  slide_count?: number
  slideCount?: number
  size_bytes?: number
  sizeBytes?: number
  note?: string
  created: string
}

export type PcLinkedPublication = {
  id: string
  project: string
  name: string
  major: number
  minor: number
  created: string
  outputRevision?: number
  sourceDeleted?: boolean
  sourceInvalidated?: boolean
  sourceUnavailable?: boolean
  newRevisionAvailable?: boolean
}

export type PcHandoffSummary = {
  packageId: string
  status: string
  statusLabel: string
  itemCount: number
  pendingCount: number
  acceptedCount: number
  splittingCount: number
  doneCount: number
  rejectedCount: number
  dispatchCount: number
  finalHashShort: string
  invalid: boolean
  updated: string
}

export type PcHandoffHeader = {
  project_name: string
  department: string
  version: string
  acceptance_date: string
  planner: string
  project_manager: string
}

export type PcHandoffItem = {
  id: string
  seq: number
  product_name: string
  requirement_category: string
  module: string
  function_param: string
  description: string
  priority: string
  priorityLabel: string
  remark: string
  requirement_sea: string
  dimensionId: string
  dimensionName: string
  deviated: boolean
  costBand: string
  itemHash: string
  version: number
  status: string
  statusLabel: string
  pndRequirementId: string
  receiver: string
  receiptAt: string
  rejectReason: string
  splitProgress: string
  pushCount: number
  editable: boolean
  created: string
  updated: string
}

export type PcHandoffReceipt = {
  id: string
  itemId: string
  itemVersion: number
  action: string
  payload: Record<string, unknown>
  actor: string
  created: string
}

export type PcHandoffView =
  | { available: false; reason: string }
  | {
      available: true
      package: {
        id: string
        project: string
        reviewId: string
        reviewNo: string
        reviewDate: string
        publicationId: string
        artifact: string
        version: string
        major: number
        minor: number
        formNo: string
        finalHash: string
        finalHashShort: string
        approvedAt: string
        approvedBy: string
        disposition: string
        dispositionLabel: string
        productType: string
        header: PcHandoffHeader
        rules: {
          formNo: string
          priorities: Record<string, string>
          acceptance: {
            form_no: string
            overall_max_deviation: number
            level_rules: Record<string, { max_deviation: number; description: string }>
            weights: Record<string, number>
          }
        }
        source: {
          outputMode?: string
          extraction?: {
            tablesFound?: number
            matchedTables?: number
            extractedItems?: number
            warnings?: string[]
          }
        }
        deviation: {
          totals: Record<string, number>
          deviated: Record<string, number>
          rates: Record<string, number>
          overall: number
          passed: boolean
          reasons: string[]
        }
        counts: Record<string, number>
        dispatchCount: number
        status: string
        statusLabel: string
        invalid: boolean
        invalidReason: string
        created: string
        updated: string
      }
      items: PcHandoffItem[]
      receipts: PcHandoffReceipt[]
    }

export type PcProjectSummary = {
  id: string
  owner: string
  name: string
  preset: string
  template_id?: string
  template_name?: string
  template_version?: string
  research_project_id: string
  research_project_name: string
  research_publication_id?: string
  theme_pack_id: string
  background_id?: string
  header_id?: string
  archived: number
  revision: number
  created: string
  updated: string
  enabledCount: number
  totalCount: number
  exportCount: number
  workflow?: import('./reviews').Workflow | null
  task?: { artifact: string | null; link: string | null; round: number; engine?: string } | null
  productType?: string
  review_id?: string | null
  history_count?: number
  library_archived?: number
  linkedPublication?: PcLinkedPublication | null
  handoff?: PcHandoffSummary | null
}

export type PcProjectDetail = Omit<PcProjectSummary, 'enabledCount' | 'totalCount' | 'exportCount'> & {
  sections: PcSection[]
  exports: PcExportRecord[]
}

export type PcMeta = {
  presets: {
    id: string
    name: string
    description: string
    version?: string
    isDefault?: boolean
    sectionCount?: number
    enabledCount?: number
    chapterCount?: number
  }[]
  sectionCatalog?: PcSectionCatalogItem[]
  sectionDefaults?: Record<string, string>
  sectionOrders?: Record<string, string[]>
  researchProjects: { id: string; name: string; updated: string }[]
  canManageSharedPacks: boolean
}

export const LAYOUT_TYPE_LABELS: Record<string, string> = {
  cover: '封面页',
  toc: '目录页',
  divider: '章节过渡',
  ending: '封底页',
  'hero-summary': '总述/要点页',
  'card-grid': '多卡片网格',
  'split-compare': '左右对照/分析',
  quadrant: '四象限 (SWOT)',
  'matrix-ecosystem': '生态全景/矩阵',
  'table-single': '单大表 (可续页)',
  'table-multi': '多表组合页',
  'kpi-dashboard': '大数字/成本看板',
  'roadmap-gallery': '路线图/画廊',
}

export function pcPost<T>(subpath: string, body: unknown, opts?: { retryOnNetworkError?: boolean }): Promise<T> {
  return platformApi<T>(`${PLANNING_CENTER_API}${subpath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    retryOnNetworkError: opts?.retryOnNetworkError,
  })
}

export async function pcUploadBinary<T>(subpath: string, file: File, extraHeaders: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`${PLANNING_CENTER_API}${subpath}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name),
      ...extraHeaders,
    },
    body: file,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || data.message || `上传失败 (${response.status})`)
  }
  return data as T
}

export const STRUCTURE_KIND_LABELS: Record<string, string> = {
  cover: '封面页',
  cards: '自适应卡片',
  process: '流程图文',
  'card-2': '双卡并列',
  'card-3': '三卡并列',
  'card-4': '四卡网格',
  'quadrant-4': '四象限',
  'split-image': '图文混排',
  table: '规范表格',
  'kpi-data': '数据看板',
  bullets: '要点纵排',
}

export const SEMANTIC_KEY_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '未绑定（仅本版式）' },
  { value: 'title', label: '页面主标题 (title)' },
  { value: 'headline', label: '核心一句话结论 (headline)' },
  { value: 'cover_tags', label: '封面亮点标签 (cover_tags)' },
  { value: 'cover_meta', label: '汇报部门与日期 (cover_meta)' },
  { value: 'item_1_title', label: '模块 1 · 标题' },
  { value: 'item_1_metric', label: '模块 1 · 指标' },
  { value: 'item_1_desc', label: '模块 1 · 正文说明' },
  { value: 'item_2_title', label: '模块 2 · 标题' },
  { value: 'item_2_metric', label: '模块 2 · 指标' },
  { value: 'item_2_desc', label: '模块 2 · 正文说明' },
  { value: 'item_3_title', label: '模块 3 · 标题' },
  { value: 'item_3_metric', label: '模块 3 · 指标' },
  { value: 'item_3_desc', label: '模块 3 · 正文说明' },
  { value: 'item_4_title', label: '模块 4 · 标题' },
  { value: 'item_4_metric', label: '模块 4 · 指标' },
  { value: 'item_4_desc', label: '模块 4 · 正文说明' },
  { value: 'item_5_desc', label: '模块 5 · 说明' },
  { value: 'item_6_desc', label: '模块 6 · 说明' },
]

/** Read semantic value from a section's ContentModel by semanticKey. */
export function readSemanticValue(cm: PcContentModel | undefined, key: string): string {
  if (!cm || !key) return ''
  if (key === 'title') return cm.title || ''
  if (key === 'headline') return cm.headline || ''
  if (key === 'cover_tags') return cm.coverTags || ''
  if (key === 'cover_meta') return cm.coverMeta || ''
  const m = key.match(/^item_(\d+)_(title|metric|desc)$/)
  if (m) {
    const idx = Number(m[1]) - 1
    const field = m[2] as 'title' | 'metric' | 'desc'
    return cm.items?.[idx]?.[field] || ''
  }
  return cm.extra?.[key] || ''
}

/** Write a single semantic field into a cloned ContentModel (for lossless A -> B -> A layout swaps). */
export function writeSemanticValue(cm: PcContentModel | undefined, key: string, value: string): PcContentModel {
  const base: PcContentModel = {
    ...(cm || {}),
    items: (cm?.items || []).map(it => ({ ...it })),
    images: { ...(cm?.images || {}) },
    extra: { ...(cm?.extra || {}) },
  }
  if (!key) return base
  if (key === 'title') { base.title = value; return base }
  if (key === 'headline') { base.headline = value; return base }
  if (key === 'cover_tags') { base.coverTags = value; return base }
  if (key === 'cover_meta') { base.coverMeta = value; return base }
  const m = key.match(/^item_(\d+)_(title|metric|desc)$/)
  if (m) {
    const idx = Number(m[1]) - 1
    const field = m[2] as 'title' | 'metric' | 'desc'
    while ((base.items || []).length <= idx) base.items!.push({})
    base.items![idx] = { ...base.items![idx], [field]: value }
    return base
  }
  base.extra![key] = value
  return base
}

/** Project ContentModel onto a target layout's editable slots via semanticKey. */
export function projectContentModelToSlots(
  cm: PcContentModel | undefined,
  slots: PcLayoutSlot[],
  fallbackSlots?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const sl of slots) {
    if (sl.locked) continue
    const semVal = sl.semanticKey ? readSemanticValue(cm, sl.semanticKey) : ''
    if (semVal) {
      out[sl.id] = semVal
    } else if (fallbackSlots && fallbackSlots[sl.id]) {
      out[sl.id] = fallbackSlots[sl.id]
    }
  }
  return out
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
