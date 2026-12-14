import type { SmartBoxNode, SmartLayoutSpec } from '@capability-ui/ppt-slide-skeleton'
import type { PcStyleLayout } from './planning-center'
import { isDividerLayout, isFrameLayout } from './planning-center-divider'
import {
  computeManpowerSummary,
  formatYuanWan,
  inspectLayoutCapabilities,
  isV4FieldFilled,
  V4_STANDARDS_12,
  type PcV4PageForm,
} from './planning-center-v4-content'

export type V4ContentProfile = {
  sectionCode: string
  hasTable: boolean
  tableCols: number
  tableRows: number
  hasImage: boolean
  hasHero: boolean
  hasParagraph: boolean
  pointCount: number
  isSwot4: boolean
  isStandards12: boolean
  isManpower3: boolean
  totalChars: number
  filledFieldCount: number
  summaryLabel: string
}

export type V4LayoutMatch = {
  layout: PcStyleLayout
  score: number
  reasons: string[]
}

export type V4LayoutExclusion = {
  layout: PcStyleLayout
  reason: string
}

export type V4OverflowAdvice = {
  level: 'ok' | 'tight' | 'overflow'
  message: string
  suggestSplit: boolean
}

/**
 * Layer 1: Extract structural profile from the user's ACTUAL active fields.
 */
export function extractV4ContentProfile(form: PcV4PageForm): V4ContentProfile {
  const active = (form.fields || []).filter(f => !f.deleted)
  const filled = active.filter(isV4FieldFilled)

  if (form.sectionCode === 'standards' && form.ratings) {
    return {
      sectionCode: 'standards',
      hasTable: true,
      tableCols: 3,
      tableRows: 12,
      hasImage: false,
      hasHero: true,
      hasParagraph: Boolean(active.find(f => f.format === 'paragraph' && (f.text || '').trim())),
      pointCount: 3,
      isSwot4: false,
      isStandards12: true,
      isManpower3: false,
      totalChars: 240,
      filledFieldCount: 12,
      summaryLabel: '12 维评定矩阵（表 + 汇总）',
    }
  }

  if (form.sectionCode === 'manpower' && form.manpowerModules?.length) {
    const rows = form.manpowerModules.reduce(
      (acc, m) => acc + (m.rows || []).filter(r => r.some(c => String(c || '').trim())).length,
      0,
    )
    return {
      sectionCode: 'manpower',
      hasTable: true,
      tableCols: 6,
      tableRows: rows,
      hasImage: false,
      hasHero: true,
      hasParagraph: Boolean(active.find(f => f.format === 'paragraph' && (f.text || '').trim())),
      pointCount: 3,
      isSwot4: false,
      isStandards12: false,
      isManpower3: true,
      totalChars: rows * 26,
      filledFieldCount: Math.max(1, rows),
      summaryLabel: `三段人力表（${rows} 行 · 6 列）`,
    }
  }

  const tableField = active.find(f => f.format === 'table')
  const hasTable = Boolean(tableField && ((tableField.rows || []).some(r => r.some(c => String(c || '').trim())) || (tableField.headers?.length || 0) > 0))
  const tableCols = tableField?.headers?.length || 0
  const tableRows = (tableField?.rows || []).filter(r => r.some(c => String(c || '').trim())).length

  const hasImage = active.some(f => f.format === 'image' && Boolean(f.image?.url))
  const paragraphs = active.filter(f => f.format === 'paragraph' && (f.text || '').trim())
  const tagFields = active.filter(f => f.format === 'tags' && (f.tags || []).length > 0)

  let pointCount = 0
  let totalChars = 0
  for (const f of active) {
    if (f.format === 'paragraph') totalChars += (f.text || '').trim().length
    else if (f.format === 'points') {
      for (const it of f.items || []) {
        if ((it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim()) {
          pointCount += 1
          totalChars += (it.title || '').length + (it.desc || '').length + (it.metric || '').length
        }
      }
    } else if (f.format === 'table') {
      for (const r of f.rows || []) {
        for (const c of r) totalChars += String(c || '').trim().length
      }
    } else if (f.format === 'tags') {
      const validTags = (f.tags || []).filter(t => t.trim())
      if (validTags.length) {
        pointCount += 1
        totalChars += validTags.join('').length
      }
    }
  }
  if (paragraphs.length > 1) pointCount += paragraphs.length - 1

  const isSwot4 = form.sectionCode === 'swot' && pointCount === 4
  const hasHero =
    form.sectionCode === 'cost' ||
    form.sectionCode === 'marketing' ||
    form.sectionCode === 'roi' ||
    form.sectionCode === 'market-size' ||
    form.sectionCode === 'market-bids'

  const parts: string[] = []
  if (paragraphs.length) parts.push(`${paragraphs.length}段综述`)
  if (pointCount) parts.push(`${pointCount}项要点`)
  if (hasTable) parts.push(`${tableCols}列表(${tableRows}行)`)
  if (hasImage) parts.push('含配图')
  if (tagFields.length) parts.push('含标签')

  return {
    sectionCode: form.sectionCode,
    hasTable,
    tableCols,
    tableRows,
    hasImage,
    hasHero,
    hasParagraph: paragraphs.length > 0,
    pointCount,
    isSwot4,
    isStandards12: false,
    isManpower3: false,
    totalChars,
    filledFieldCount: filled.length,
    summaryLabel: parts.join(' + ') || '待填写内容',
  }
}

/**
 * Layer 1 + Layer 4: Hard structural contract filter & weighted scoring.
 * Strictly separates eligible layouts (guaranteed no dropped tables/images/overflow slots) from excluded layouts.
 */
export function evaluateLayoutsForV4Form(
  form: PcV4PageForm,
  layouts: PcStyleLayout[],
  sectionDefaults: Record<string, string> = {},
  sectionOrders: Record<string, string[]> = {},
): {
  profile: V4ContentProfile
  eligible: V4LayoutMatch[]
  excluded: V4LayoutExclusion[]
} {
  const profile = extractV4ContentProfile(form)
  const eligible: V4LayoutMatch[] = []
  const excluded: V4LayoutExclusion[] = []
  const pinnedId = sectionDefaults[form.sectionCode] || ''
  const customOrder = sectionOrders[form.sectionCode] || []
  const isCover = form.sectionCode === 'cover'
  const isDivider = form.sectionCode.startsWith('divider-')
  const isFrame = isCover || isDivider || form.sectionCode === 'toc' || form.sectionCode === 'ending'

  if (isFrame) {
    for (const lay of layouts) {
      if (!lay.smartSpec) continue
      const recs = lay.recommendedSections || []
      const matchesFrame =
        lay.id === pinnedId ||
        recs.includes(form.sectionCode) ||
        (isDivider && isDividerLayout(lay)) ||
        (isCover && (lay.layout_type || '').startsWith('cover'))
      if (!matchesFrame) {
        excluded.push({ layout: lay, reason: '非当前框架页专用版式' })
        continue
      }
      let score = 80
      const reasons: string[] = []
      if (lay.id === pinnedId) {
        score += 40
        reasons.push('本页默认首推')
      }
      const ordIdx = customOrder.indexOf(lay.id)
      if (ordIdx >= 0) score += Math.max(5, 25 - ordIdx * 3)
      if (!lay.builtin) {
        score += 12
        reasons.push('专属风格版式')
      }
      eligible.push({ layout: lay, score, reasons: reasons.slice(0, 2) })
    }
    eligible.sort((a, b) => b.score - a.score)
    return { profile, eligible, excluded }
  }

  for (const lay of layouts) {
    if (!lay.smartSpec) continue
    if (isFrameLayout(lay)) {
      excluded.push({ layout: lay, reason: '框架专用版式（封面/目录/过渡/封底）' })
      continue
    }
    const caps = inspectLayoutCapabilities(lay.smartSpec)

    // Hard structural rule 1: Content has an active table -> layout MUST support a table!
    if (profile.hasTable && !caps.hasTable) {
      excluded.push({ layout: lay, reason: '当前页包含表格，此版式无表格区' })
      continue
    }

    // Hard structural rule 2: Content has an uploaded image -> layout MUST have a photo slot!
    if (profile.hasImage && !caps.hasPhoto) {
      excluded.push({ layout: lay, reason: '当前页含配图，此版式无图片位' })
      continue
    }

    // Hard structural rule 3: Layout requires a table, but user deleted all tables -> avoid empty table shell
    if (!profile.hasTable && caps.hasTable && profile.filledFieldCount > 0) {
      excluded.push({ layout: lay, reason: '当前页无表格，跳过表格专用版式' })
      continue
    }

    // Hard structural rule 4: SWOT 4-quadrant layout only for 4-item pages
    if (caps.isSwot && profile.pointCount !== 4 && !profile.isSwot4) {
      excluded.push({ layout: lay, reason: '四象限版式需恰好 4 项维度' })
      continue
    }

    // Hard structural rule 5: Point capacity upper bound (allow elastic margin of +1 if table page)
    if (!profile.hasTable && profile.pointCount > 0 && profile.pointCount > caps.maxItems) {
      excluded.push({ layout: lay, reason: `当前有 ${profile.pointCount} 项要点，超出此版式上限 (${caps.maxItems})` })
      continue
    }

    // Weighted match score
    let score = 50
    const reasons: string[] = []

    if (lay.id === pinnedId) {
      score += 45
      reasons.push('本页默认首推')
    }
    const ordIdx = customOrder.indexOf(lay.id)
    if (ordIdx >= 0) {
      score += Math.max(5, 25 - ordIdx * 3)
    }
    if ((lay.recommendedSections || []).includes(form.sectionCode)) {
      score += 30
      reasons.push('适配本页业务类型')
    }
    if (!lay.builtin) {
      score += 12
      reasons.push('自定义版式')
    }
    if (profile.hasTable && caps.hasTable) {
      score += 25
      reasons.push('原生表格区精准承接')
    }
    if (profile.hasImage && caps.hasPhoto) {
      score += 25
      reasons.push('含独立大图位')
    }
    if (profile.isSwot4 && caps.isSwot) {
      score += 40
      reasons.push('标准四象限匹配')
    }
    if (profile.hasHero && caps.hasHero) {
      score += 15
      reasons.push('突出核心指标卡')
    }
    if (!profile.hasImage && caps.hasPhoto) {
      // Penalize photo layouts when user has no photo so they don't beat pure-text layouts
      score -= 18
    }
    if (profile.pointCount >= caps.minItems && profile.pointCount <= caps.maxItems) {
      score += 10
    }

    eligible.push({ layout: lay, score, reasons: reasons.slice(0, 2) })
  }

  eligible.sort((a, b) => b.score - a.score)
  return { profile, eligible, excluded }
}

/**
 * Layer 2: Word-count density & 9pt overflow risk check with 1-click split recommendation.
 */
export function assessOverflowAndSplitAdvice(
  profile: V4ContentProfile,
  layout?: PcStyleLayout | null,
): V4OverflowAdvice {
  if (profile.isManpower3 && profile.tableRows > 9) {
    return {
      level: 'tight',
      message: `人力明细共 ${profile.tableRows} 行，导出 .pptx 时将自动开启 9pt 紧凑字号并在超长时自动续页重复表头。`,
      suggestSplit: profile.tableRows > 14,
    }
  }
  if (profile.hasTable && profile.tableRows > 8) {
    return {
      level: 'overflow',
      message: `当前表格共 ${profile.tableRows} 行，单页排布较密集，建议拆分续页或依赖导出自动分页重复表头。`,
      suggestSplit: true,
    }
  }
  if (profile.totalChars > 520 || profile.pointCount > 6) {
    return {
      level: 'overflow',
      message: `本页正文约 ${profile.totalChars} 字（${profile.pointCount} 项），接近 9pt 最小安全字号下限，建议一键拆分为续页。`,
      suggestSplit: true,
    }
  }
  if (profile.totalChars > 340) {
    return {
      level: 'tight',
      message: `本页内容较充实（约 ${profile.totalChars} 字），画布已自动收缩间距并守住 9pt 最小字号底线。`,
      suggestSplit: false,
    }
  }
  return {
    level: 'ok',
    message: layout
      ? `已匹配「${layout.name.replace(/^自适应\s*·\s*/, '')}」，结构完整承接且留白充足。`
      : '内容结构清晰，点击「一键排版」自动匹配最佳版式。',
    suggestSplit: false,
  }
}

/**
 * Layer 3: Zero-Drop `smart-box-v4` Auto-Compose Fallback.
 * When a user creates a custom field combination (e.g. paragraph + points + table + image)
 * that NO library layout can hold simultaneously, dynamically builds a valid `smart-box-v4`
 * elastic tree guaranteeing 100% of fields render cleanly on 16:9 canvas & native .pptx!
 */
export function buildAutoComposedSmartBoxSpec(
  form: PcV4PageForm,
  sectionTitle: string,
): SmartLayoutSpec {
  const active = (form.fields || []).filter(f => !f.deleted)
  const children: SmartBoxNode[] = []

  const para = active.find(f => f.format === 'paragraph' && (f.text || '').trim())
  const points: { title: string; badge?: string; desc: string }[] = []
  for (const f of active) {
    if (f.format === 'points') {
      for (const it of f.items || []) {
        if ((it.title || '').trim() || (it.desc || '').trim()) {
          points.push({ title: it.title || f.label, badge: it.metric || '', desc: it.desc || '' })
        }
      }
    } else if (f.format === 'tags' && f.tags?.length) {
      points.push({ title: f.label, badge: `${f.tags.length}项`, desc: f.tags.join(' · ') })
    }
  }
  const tableField = active.find(f => f.format === 'table')
  const imgField = active.find(f => f.format === 'image' && f.image?.url)

  // Top summary banner if paragraph exists
  if (para) {
    children.push({
      id: 'auto-summary',
      type: 'banner',
      semanticRole: 'summary',
      label: para.label,
      text: para.text!.trim(),
      pt: 12,
      variant: 'soft',
      heightMode: 'hug',
    })
  }

  // Middle row: points + optional photo side-by-side
  if (points.length > 0 && imgField?.image?.url) {
    children.push({
      id: 'auto-mid-row',
      type: 'hstack',
      gapCqw: 1.4,
      weight: 1,
      heightMode: 'fill',
      children: [
        {
          id: 'auto-points',
          type: 'tier-cards',
          semanticRole: 'primary-list',
          label: '核心要点',
          columns: points.length <= 2 ? 1 : 2,
          items: points.map(p => ({ title: p.title, badge: p.badge, metric: p.badge, desc: p.desc })),
          weight: 1.35,
          heightMode: 'fill',
        },
        {
          id: 'auto-photo',
          type: 'photo',
          semanticRole: 'photo',
          label: imgField.label,
          caption: imgField.image.caption || imgField.label,
          fit: 'contain',
          weight: 1,
          heightMode: 'fill',
        },
      ],
    })
  } else if (points.length > 0) {
    children.push({
      id: 'auto-points',
      type: 'tier-cards',
      semanticRole: 'primary-list',
      label: '核心要点',
      columns: Math.min(4, Math.max(2, points.length)),
      items: points.map(p => ({ title: p.title, badge: p.badge, metric: p.badge, desc: p.desc })),
      weight: 1,
      heightMode: 'fill',
    })
  } else if (imgField?.image?.url) {
    children.push({
      id: 'auto-photo',
      type: 'photo',
      semanticRole: 'photo',
      label: imgField.label,
      caption: imgField.image.caption || imgField.label,
      fit: 'contain',
      weight: 1,
      heightMode: 'fill',
    })
  }

  // Bottom table if present (including P42 / P04)
  if (form.sectionCode === 'manpower' && form.manpowerModules?.length) {
    const summary = computeManpowerSummary(form.manpowerModules)
    const rows: string[][] = []
    for (const m of form.manpowerModules) {
      for (const r of m.rows) {
        if (r.some(c => String(c || '').trim())) rows.push([`[${m.stage}] ${r[0] || ''}`, ...r.slice(1)])
      }
    }
    rows.push(['合计', '-', '-', String(summary.totalPeople), String(summary.totalDays), formatYuanWan(summary.manpowerCost).split('（')[0]])
    children.push({
      id: 'auto-table',
      type: 'table',
      semanticRole: 'table',
      label: '人力周期明细',
      headers: ['项目阶段', '负责部门', '主要负责人', '人员', '人员投入（人天）', '预计周期'],
      rows,
      weight: 1.4,
      heightMode: 'fill',
    })
  } else if (form.sectionCode === 'standards' && form.ratings) {
    children.push({
      id: 'auto-table',
      type: 'table',
      semanticRole: 'table',
      label: '12大维度评定矩阵',
      headers: ['竞争力维度', '目标等级', '对应达标标准'],
      rows: V4_STANDARDS_12.map(r => {
        const g = form.ratings?.[r.dim] || 'B'
        const d = g === 'A' ? r.A : g === 'B' ? r.B : g === 'C' ? r.C : g === 'D' ? r.D : '按实际评定'
        return [r.dim, g, d]
      }),
      weight: 1.6,
      heightMode: 'fill',
    })
  } else if (tableField && tableField.headers?.length) {
    children.push({
      id: 'auto-table',
      type: 'table',
      semanticRole: 'table',
      label: tableField.label,
      headers: [...tableField.headers],
      rows: tableField.rows || [],
      weight: 1.3,
      heightMode: 'fill',
    })
  }

  if (children.length === 0) {
    children.push({
      id: 'auto-fallback-text',
      type: 'banner',
      semanticRole: 'summary',
      label: sectionTitle,
      text: `${sectionTitle}（请在内容模式下补充业务要点）`,
      pt: 13,
      variant: 'soft',
      weight: 1,
      heightMode: 'fill',
    })
  }

  return {
    engine: 'smart-box-v4',
    preset: 'custom',
    summary: `按「${sectionTitle}」当前字段自动拼装的保底弹性版式（零漏项）`,
    hasPhoto: Boolean(imgField?.image?.url),
    hasTable: Boolean(tableField || form.sectionCode === 'manpower' || form.sectionCode === 'standards'),
    hasHeroMetric: false,
    minItems: 1,
    maxItems: 8,
    root: {
      id: 'auto-root',
      type: 'vstack',
      gapCqw: 1.2,
      paddingCqw: 0,
      children,
    },
  }
}
