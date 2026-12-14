import type { SmartBoxItem } from '@capability-ui/ppt-slide-skeleton'
import type { PcContentModel, PcSection, PcSectionCatalogItem, PcStyleLayout } from './planning-center'

export type LayoutStructureCategory =
  | 'all'
  | 'summary'
  | 'cards'
  | 'compare'
  | 'table'
  | 'visual'
  | 'process'

export const LAYOUT_CATEGORY_OPTIONS: { id: LayoutStructureCategory; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'summary', label: '概述要点' },
  { id: 'cards', label: '多列卡片' },
  { id: 'compare', label: '对比矩阵' },
  { id: 'table', label: '数据表格' },
  { id: 'visual', label: '图文大图' },
  { id: 'process', label: '流程路线' },
]

export function isDividerSection(sec?: Pick<PcSection, 'code' | 'layout_type'> | null): boolean {
  if (!sec) return false
  return sec.layout_type === 'divider' || String(sec.code || '').startsWith('divider-')
}

export function isCoverSectionRef(sec?: Pick<PcSection, 'code' | 'layout_type'> | null): boolean {
  if (!sec) return false
  return sec.code === 'cover' || String(sec.layout_type || '').startsWith('cover')
}

export function isFrameSectionRef(sec?: Pick<PcSection, 'code' | 'layout_type'> | null): boolean {
  if (!sec) return false
  return (
    isCoverSectionRef(sec) ||
    isDividerSection(sec) ||
    sec.code === 'toc' ||
    sec.code === 'ending' ||
    sec.layout_type === 'toc' ||
    sec.layout_type === 'ending'
  )
}

/** Identify frame-only layouts (cover / toc / divider / ending) so body pages never get polluted with them. */
export function isFrameLayout(lay?: PcStyleLayout | null): boolean {
  if (!lay) return false
  const lt = String(lay.layout_type || '').trim().toLowerCase()
  const zn = String(lay.zone || '').trim().toLowerCase()
  if (zn === 'cover' || zn === 'toc' || zn === 'divider' || zn === 'ending') return true
  if (lt.startsWith('cover') || lt === 'toc' || lt === 'divider' || lt === 'ending') return true
  const recs = lay.recommendedSections || []
  if (
    recs.length > 0 &&
    recs.every(r => r === 'cover' || r === 'toc' || r === 'ending' || r === 'divider' || r.startsWith('divider-'))
  ) {
    return true
  }
  return false
}

export function isDividerLayout(lay?: PcStyleLayout | null): boolean {
  if (!lay) return false
  const lt = String(lay.layout_type || '').trim().toLowerCase()
  const zn = String(lay.zone || '').trim().toLowerCase()
  const recs = lay.recommendedSections || []
  return (
    zn === 'divider' ||
    lt === 'divider' ||
    recs.includes('divider') ||
    recs.some(r => r.startsWith('divider-'))
  )
}

export type DerivedDividerMeta = {
  num: string
  cnBadge: string
  title: string
  en: string
  tag: string
  sub: string
  agendaItems: SmartBoxItem[]
}

const CN_CHAPTER_MAP: Record<string, string> = {
  '01': '第一章',
  '02': '第二章',
  '03': '第三章',
  '04': '第四章',
  '05': '第五章',
  '06': '第六章',
  '07': '第七章',
  '08': '第八章',
  '09': '第九章',
  '10': '第十章',
  '11': '第十一章',
  '12': '第十二章',
}

const EN_CHAPTER_MAP: Record<string, { en: string; sub: string }> = {
  '01': {
    en: 'PROJECT OVERVIEW',
    sub: '明确项目背景、核心定位与增量价值，奠定整份企划方案的战略基线。',
  },
  '02': {
    en: 'POLICY ANALYSIS',
    sub: '梳理积极政策驱动与合规限制要求，明确市场窗口期与准入门槛。',
  },
  '03': {
    en: 'INDUSTRY RESEARCH',
    sub: '洞察行业趋势、市场规模、客户需求与竞争格局，找准差异化切入点。',
  },
  '04': {
    en: 'PRODUCT COMPETITIVENESS',
    sub: '围绕十二大产品竞争力维度系统拆解架构、功能、性能、体验与成本优势。',
  },
  '05': {
    en: 'MARKETING TARGETS',
    sub: '明确年度销售目标、核心渠道策略与推广打法，确保商业化落地闭环。',
  },
  '06': {
    en: 'DEVELOPMENT PLAN',
    sub: '量化研发总成本、投入产出比、人力周期与关键里程碑，保障项目高效交付。',
  },
}

/** Derive canonical chapter number, Chinese badge, English tag, intro & live enabled sub-pages for any divider slide. */
export function deriveDividerDefaults(
  sec: Pick<PcSection, 'chapter' | 'code' | 'title'>,
  allSections: PcSection[] = [],
): DerivedDividerMeta {
  const chRaw = String(sec.chapter || '').trim()
  const codeRaw = String(sec.code || '').trim()
  const titleRaw = String(sec.title || '').trim()

  const numMatch = chRaw.match(/^(\d{1,2})\s+(.+)$/)
  let num = '01'
  let chTitle = ''
  if (numMatch) {
    num = numMatch[1].padStart(2, '0')
    chTitle = numMatch[2].trim()
  } else {
    const codeMatch = codeRaw.match(/^divider-(\d{1,2})/)
    num = codeMatch ? codeMatch[1].padStart(2, '0') : '01'
    chTitle = titleRaw.replace(/^过渡页\s*[—\-·:]\s*(\d{1,2}\s*)?/, '').trim() || chRaw || '章节概述'
  }

  const cnBadge = CN_CHAPTER_MAP[num] || (/^\d+$/.test(num) ? `第${Number(num)}章` : '章节篇')
  const preset = EN_CHAPTER_MAP[num] || {
    en: 'CHAPTER SECTION',
    sub: `围绕「${chTitle}」核心议题展开系统分析与关键结论汇报。`,
  }

  const agendaItems: SmartBoxItem[] = []
  let idx = 1
  for (const s of allSections) {
    if (String(s.chapter || '').trim() !== chRaw) continue
    if (isDividerSection(s)) continue
    if (!s.enabled) continue
    const t = String(s.title || '').trim()
    if (!t) continue
    const guide = String(s.guidance || '').trim()
    const desc = guide.length > 42 ? `${guide.slice(0, 42)}…` : guide
    agendaItems.push({
      title: `${String(idx).padStart(2, '0')} · ${t}`,
      desc: desc || `围绕「${t}」展开核心分析与结论阐述`,
      iconId: idx % 2 === 1 ? 'target-goal' : 'layers-arch',
      tone: idx % 2 === 1 ? 'accent1' : 'accent2',
    })
    idx += 1
    if (idx > 8) break
  }

  if (agendaItems.length === 0) {
    agendaItems.push(
      { title: `01 · ${chTitle}核心背景`, desc: '明确本章关键业务背景与分析口径', iconId: 'target-goal', tone: 'accent1' },
      { title: `02 · ${chTitle}关键结论`, desc: '输出核心判断、数据佐证与行动建议', iconId: 'layers-arch', tone: 'accent2' },
    )
  }

  return {
    num,
    cnBadge,
    title: chTitle,
    en: preset.en,
    tag: `PRODUCT PLANNING\n// ${preset.en}`,
    sub: preset.sub,
    agendaItems,
  }
}

/**
 * Non-destructively fill empty divider slots with chapter-derived defaults so switching styles or opening
 * previously untouched divider slides immediately shows the exact chapter number, title & live sub-page list.
 */
export function resolveEffectiveDividerContent(
  sec: Pick<PcSection, 'chapter' | 'code' | 'title' | 'layout_type'>,
  cm: PcContentModel | undefined,
  allSections: PcSection[] = [],
): PcContentModel {
  if (!isDividerSection(sec)) return cm || {}
  const meta = deriveDividerDefaults(sec, allSections)
  const baseBlocks = cm?.blocks || {}
  const nextBlocks: NonNullable<PcContentModel['blocks']> = { ...baseBlocks }

  const textDefaults: Record<string, string> = {
    p04_num: meta.num,
    div_num: meta.num,
    p04_pill: meta.cnBadge,
    div_pill: meta.cnBadge,
    p04_title: meta.title,
    div_title: meta.title,
    p04_en: meta.en,
    div_en: meta.en,
    p04_tag: meta.tag,
    div_tag: `CHAPTER // ${meta.en}`,
    p04_sub: meta.sub,
    div_sub: meta.sub,
  }

  for (const [nid, val] of Object.entries(textDefaults)) {
    const cur = nextBlocks[nid]
    if (!cur || (!cur.text && !(cur.runs && cur.runs.length))) {
      nextBlocks[nid] = { ...(cur || {}), text: val }
    }
  }

  const curAgenda = nextBlocks.div_agenda_list
  if (!curAgenda || !(curAgenda.items && curAgenda.items.length)) {
    nextBlocks.div_agenda_list = { ...(curAgenda || {}), items: meta.agendaItems }
  }

  return {
    ...(cm || {}),
    blocks: nextBlocks,
  }
}

/** Classify any body layout into an intuitive visual structure bucket for fast filtering. */
export function classifyLayoutCategory(lay: PcStyleLayout): LayoutStructureCategory {
  const lt = String(lay.layout_type || '').toLowerCase()
  const sk = String(lay.structureKind || '').toLowerCase()
  const nm = String(lay.name || '').toLowerCase()
  const spec = lay.smartSpec

  if (
    lt.includes('table') ||
    sk === 'table' ||
    spec?.hasTable ||
    nm.includes('表') ||
    nm.includes('明细') ||
    nm.includes('核算')
  ) {
    return 'table'
  }
  if (
    lt.includes('photo') ||
    lt.includes('gallery') ||
    lt.includes('graphic') ||
    lt.includes('visual') ||
    spec?.hasPhoto ||
    lay.hasImages ||
    nm.includes('大图') ||
    nm.includes('画廊') ||
    nm.includes('架构图') ||
    nm.includes('实拍')
  ) {
    return 'visual'
  }
  if (
    lt.includes('swot') ||
    lt.includes('compare') ||
    lt.includes('matrix') ||
    nm.includes('对比') ||
    nm.includes('swot') ||
    nm.includes('象限') ||
    nm.includes('矩阵')
  ) {
    return 'compare'
  }
  if (
    lt.includes('timeline') ||
    sk === 'process' ||
    nm.includes('流程') ||
    nm.includes('路线') ||
    nm.includes('迭代') ||
    nm.includes('里程碑') ||
    nm.includes('阶段')
  ) {
    return 'process'
  }
  if (
    lt.includes('card') ||
    lt.includes('four') ||
    lt.includes('three') ||
    sk === 'cards' ||
    nm.includes('卡') ||
    nm.includes('柱') ||
    nm.includes('栏')
  ) {
    return 'cards'
  }
  return 'summary'
}

export function getLayoutChapterTags(
  lay: PcStyleLayout,
  sectionCatalog: PcSectionCatalogItem[],
): string[] {
  const codeToCh = new Map<string, string>()
  for (const item of sectionCatalog) {
    codeToCh.set(item.code, item.chapter)
  }
  const set = new Set<string>()
  for (const code of lay.recommendedSections || []) {
    const ch = codeToCh.get(code)
    if (ch && !ch.startsWith('00') && !ch.startsWith('07')) {
      set.add(ch)
    }
  }
  return [...set]
}

function tokenizeChineseAndLatin(text: string): string[] {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, ' ')
    .trim()
  if (!clean) return []
  const tokens = new Set<string>()
  for (const part of clean.split(/\s+/)) {
    if (!part) continue
    tokens.add(part)
    if (/^[\u4e00-\u9fa5]+$/.test(part) && part.length >= 2) {
      for (let i = 0; i <= part.length - 2; i += 1) {
        tokens.add(part.slice(i, i + 2))
      }
    }
  }
  return [...tokens]
}

/**
 * Filter and rank layouts by search query, visual structure category, V4.0 chapter tag,
 * and automatic relevance boost against the current/new page title.
 */
export function filterAndRankLayouts({
  layouts,
  query = '',
  category = 'all',
  chapterFilter = 'all',
  sectionFilter = 'all',
  pageTitle = '',
  sectionCatalog = [],
  excludeFrameLayouts = true,
}: {
  layouts: PcStyleLayout[]
  query?: string
  category?: LayoutStructureCategory
  chapterFilter?: string
  sectionFilter?: string
  pageTitle?: string
  sectionCatalog?: PcSectionCatalogItem[]
  excludeFrameLayouts?: boolean
}): PcStyleLayout[] {
  const q = query.trim().toLowerCase()
  const titleTokens = tokenizeChineseAndLatin(pageTitle)
  const codeToTitle = new Map<string, string>()
  const codeToChapter = new Map<string, string>()
  for (const item of sectionCatalog) {
    codeToTitle.set(item.code, item.title)
    codeToChapter.set(item.code, item.chapter)
  }

  const scored: { lay: PcStyleLayout; score: number }[] = []

  for (const lay of layouts) {
    if (excludeFrameLayouts && isFrameLayout(lay)) continue
    if (category !== 'all' && classifyLayoutCategory(lay) !== category) continue

    if (sectionFilter && sectionFilter !== 'all') {
      const recs = lay.recommendedSections || []
      if (!recs.includes(sectionFilter)) continue
    } else if (chapterFilter !== 'all') {
      const chTags = getLayoutChapterTags(lay, sectionCatalog)
      if (!chTags.includes(chapterFilter)) continue
    }

    const recTitles = (lay.recommendedSections || [])
      .map(c => `${c} ${codeToTitle.get(c) || ''} ${codeToChapter.get(c) || ''}`)
      .join(' ')
    const haystack = `${lay.name} ${lay.smartSpec?.summary || ''} ${lay.layout_type || ''} ${recTitles}`.toLowerCase()

    if (q) {
      const qParts = q.split(/\s+/).filter(Boolean)
      const allMatch = qParts.every(p => haystack.includes(p))
      if (!allMatch) continue
    }

    let score = lay.builtin ? 0 : 10
    if (q && lay.name.toLowerCase().includes(q)) score += 30
    for (const tk of titleTokens) {
      if (lay.name.toLowerCase().includes(tk)) score += 16
      else if (haystack.includes(tk)) score += 7
    }
    scored.push({ lay, score })
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.lay.name.localeCompare(b.lay.name, 'zh-CN')
  })

  return scored.map(x => x.lay)
}
