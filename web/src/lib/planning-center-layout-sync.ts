import type { SmartBoxNode } from '@capability-ui/ppt-slide-skeleton'
import type { PcContentModel, PcSection, PcStyleLayout, PcTableData } from './planning-center'
import { hasEditedLayoutContent } from './planning-center-drafts'
import {
  convertV4FieldFormat,
  isV4FieldFilled,
  syncCanvasEditsBackToV4Form,
  type PcV4Field,
  type PcV4PageForm,
  type PcV4PointItem,
} from './planning-center-v4-content'

/** Fixed specialized V4.0 pages that always retain their dedicated business forms (never overwritten by canvas sync). */
export const FIXED_SPECIAL_FORM_CODES = new Set(['standards', 'manpower'])

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T
}

function cleanLayoutTitle(name: string | undefined): string {
  return String(name || '当前版式').replace(/^自适应\s*·\s*/, '').trim()
}

function nodePlainText(node: SmartBoxNode): string {
  if (node.runs && node.runs.length > 0) {
    return node.runs.map(r => r.text || '').join('').trim()
  }
  return String(node.text || '').trim()
}

export function inferTextFieldLabel(node: SmartBoxNode, sample: string, idx: number, ctxLabel = ''): string {
  if (node.label && node.label.trim()) return node.label.trim()
  const pt = node.pt || node.runs?.[0]?.pt || 12
  const cleanSample = sample.trim()
  const inPolicyCard = ctxLabel.includes('政策卡') || /^p07_/i.test(node.id || '')

  if (inPolicyCard) {
    if (/^(发布时间|发布日期|时间|日期)[：:]/.test(cleanSample) || /^20\d{2}[./-]\d{1,2}/.test(cleanSample)) {
      return '发布时间'
    }
    if (/发布$|国务院|部$|委$|厅$|局$|办公室$|政府$/.test(cleanSample) && cleanSample.length <= 28) {
      return '发布单位'
    }
    if (/^《.+》$/.test(cleanSample) || (cleanSample.includes('《') && cleanSample.includes('》') && cleanSample.length <= 60)) {
      return '政策名称'
    }
  }

  if (/^[A-Za-z0-9\s\-_./|&:+()]+$/.test(cleanSample) && /[A-Za-z]/.test(cleanSample) && cleanSample.length <= 60) {
    return ctxLabel ? `${ctxLabel} · 英文副标` : '英文标题 / 副标'
  }
  const prefixMatch = cleanSample.match(/^(发布时间|发布单位|项目来源|需求来源|来源|汇报人|汇报部门|版本|日期|时间)[：:]/)
  if (prefixMatch && cleanSample.length <= 28) {
    return prefixMatch[1].startsWith('发布') ? prefixMatch[1] : `${prefixMatch[1]}标签`
  }
  if (/^《.+》$/.test(cleanSample) && cleanSample.length <= 60) {
    return '政策名称'
  }
  if (ctxLabel) {
    if (pt >= 28) return `${ctxLabel} · 主标题`
    if (pt >= 16) return `${ctxLabel} · 标题`
    return ctxLabel
  }
  if (node.type === 'shape' && cleanSample.length <= 16) return '角标 / 短标签'
  if (pt >= 34) return '主标题'
  if (pt >= 18) return '副标题 / 导语'
  if (cleanSample.includes('股份有限公司') || cleanSample.includes('公司')) return '公司名称'
  if (cleanSample.includes('企划部') || cleanSample.includes('部门') || cleanSample.includes('BU') || cleanSample.includes('BG')) return '汇报部门'
  return idx === 0 ? '顶部综述 / 标题' : `文本内容 ${idx + 1}`
}

/** Detect a vertical frame of homogeneous bullet rows (e.g. SWOT/PEST quadrants `p08_list1`..`p08_list4`). */
export function isBulletRowListFrame(node: SmartBoxNode): boolean {
  if (node.type !== 'frame') return false
  const dir = node.direction || 'v'
  if (dir !== 'v') return false
  const kids = node.children || []
  if (kids.length < 2) return false
  return kids.every(ch => {
    if (ch.type !== 'frame' || ch.direction !== 'h') return false
    const inner = ch.children || []
    const textLeaves = inner.filter(x => x.type === 'text')
    const otherLeaves = inner.filter(x => x.type !== 'text' && x.type !== 'shape')
    return textLeaves.length === 1 && otherLeaves.length === 0
  })
}

/** Detect a policy card body frame holding [policyTitleText, summaryPara1, summaryPara2, ...]. */
export function isPolicyBodyFrame(node: SmartBoxNode, ctxLabel = ''): boolean {
  if (node.type !== 'frame') return false
  if ((node.direction || 'v') !== 'v') return false
  const inPolicy = ctxLabel.includes('政策卡') || /^p07_b\d+/i.test(node.id || '')
  if (!inPolicy) return false
  const kids = node.children || []
  if (kids.length < 2) return false
  return kids.every(ch => ch.type === 'text')
}

function splitPolicySummaryNode(node: SmartBoxNode): { title: string; desc: string } {
  if (node.runs && node.runs.length >= 2) {
    const first = String(node.runs[0].text || '')
    const rest = node.runs.slice(1).map(r => r.text || '').join('').trim()
    if (first.includes('\n') || node.runs[0].bold) {
      return { title: first.replace(/\n+$/, '').trim(), desc: rest }
    }
  }
  const raw = nodePlainText(node)
  const nlIdx = raw.indexOf('\n')
  if (nlIdx > 0 && nlIdx <= 28) {
    return { title: raw.slice(0, nlIdx).trim(), desc: raw.slice(nlIdx + 1).trim() }
  }
  return { title: '', desc: raw }
}

/** Check whether a field's current value is still identical to its untouched layout sample value. */
export function isFieldUntouchedSample(field: PcV4Field): boolean {
  if (!field.sampleValue) return false
  if (field.format === 'paragraph') {
    return (field.text || '').trim() === (field.sampleValue.text || '').trim()
  }
  if (field.format === 'tags') {
    const cur = (field.tags || []).map(s => s.trim()).filter(Boolean)
    const smp = (field.sampleValue.tags || []).map(s => s.trim()).filter(Boolean)
    return cur.length === smp.length && cur.every((v, i) => v === smp[i])
  }
  if (field.format === 'points') {
    const cur = (field.items || []).map(it => `${it.title.trim()}|${(it.metric || '').trim()}|${it.desc.trim()}`)
    const smp = (field.sampleValue.items || []).map(it => `${it.title.trim()}|${(it.metric || '').trim()}|${it.desc.trim()}`)
    return cur.length === smp.length && cur.every((v, i) => v === smp[i])
  }
  if (field.format === 'table') {
    const curH = (field.headers || []).join('\t')
    const smpH = (field.sampleValue.headers || []).join('\t')
    const curR = (field.rows || []).map(r => r.join('\t')).join('\n')
    const smpR = (field.sampleValue.rows || []).map(r => r.join('\t')).join('\n')
    return curH === smpH && curR === smpR
  }
  return false
}

/**
 * Determine whether the user has actually entered or modified any real content on this page
 * (ignoring empty placeholder forms and untouched layout template samples).
 */
export function hasUserFilledV4Content(
  form: PcV4PageForm | null | undefined,
  cm?: PcContentModel | null,
  table?: PcTableData | null,
  layout?: PcStyleLayout | null,
): boolean {
  if (form) {
    if (form.sectionCode === 'standards' && form.ratings && Object.keys(form.ratings).length > 0) return true
    if (form.sectionCode === 'manpower' && form.manpowerModules?.length) {
      const anyFilled = form.manpowerModules.some(m =>
        m.rows.some(r => String(r[3] || '').trim() || String(r[4] || '').trim()),
      )
      if (anyFilled) return true
    }
    if ((form.fields || []).some(f => isV4FieldFilled(f) && !isFieldUntouchedSample(f))) return true
  }
  if (layout) {
    return hasEditedLayoutContent(cm || undefined, table || undefined, layout)
  }
  if (cm) {
    if (typeof cm.headline === 'string' && cm.headline.trim().length > 0) return true
    if (typeof cm.heroVal === 'string' && cm.heroVal.trim().length > 0) return true
    if (typeof cm.heroSub === 'string' && cm.heroSub.trim().length > 0) return true
    if (Array.isArray(cm.items) && cm.items.some(it => (it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim())) return true
    if (cm.blocks && Object.values(cm.blocks).some(ov => Boolean(ov.text?.trim() || ov.title?.trim() || ov.items?.length || ov.tags?.length || ov.runs?.length || ov.rows?.length || ov.children?.length))) return true
    if (cm.images && Object.keys(cm.images).length > 0) return true
    if (Array.isArray(cm.freeItems) && cm.freeItems.length > 0) return true
  }
  if (table && Array.isArray(table.rows) && table.rows.some(r => r.some(c => String(c || '').trim().length > 0))) {
    return true
  }
  return false
}

export type LayoutFieldMeta = {
  groupLabel: string
  compact: boolean
}

function isShortSingleLineText(txt: string): boolean {
  const s = String(txt || '').trim()
  return s.length > 0 && s.length <= 28 && !s.includes('\n')
}

/**
 * Extract semantic region group labels and single-line compact hints for every leaf node in a bound layout.
 * Used both when generating fresh layout-synced forms and to self-heal already-saved forms with clear visual grouping.
 */
export function extractLayoutFieldMeta(layout?: PcStyleLayout | null): Record<string, LayoutFieldMeta> {
  const map: Record<string, LayoutFieldMeta> = {}
  const root = layout?.smartSpec?.root
  if (!root) return map

  const walk = (node: SmartBoxNode, depth: number, groupLabel: string, parentDir: string) => {
    const isContainer = node.type === 'frame' || node.type === 'group' || node.type === 'repeat'
    const ownLabel = (node.label || node.title || '').trim()
    // Ignore the top-level slide root label (depth === 0) so inner semantic zones become clean section cards
    const nextGroup = depth > 0 && isContainer && ownLabel ? ownLabel : groupLabel
    const curDir = node.direction || parentDir

    if (node.type === 'text' || node.type === 'banner' || node.type === 'shape') {
      const sample = nodePlainText(node)
      const pt = node.pt || 12
      const compact =
        isShortSingleLineText(sample) && pt < 32
          ? true
          : (parentDir === 'h' || parentDir === 'row') && !sample.includes('\n') && sample.length <= 36
      map[node.id] = { groupLabel: nextGroup, compact }
      return
    }
    if (node.type === 'photo' || node.type === 'table' || node.type === 'tag-bar' || node.type === 'tier-cards' || node.type === 'stage-flow' || node.type === 'icon-list') {
      map[node.id] = { groupLabel: nextGroup, compact: false }
      return
    }
    if (isBulletRowListFrame(node) || isPolicyBodyFrame(node, nextGroup)) {
      map[node.id] = { groupLabel: nextGroup, compact: false }
      if (isPolicyBodyFrame(node, nextGroup) && node.children?.[0]) {
        map[node.children[0].id] = { groupLabel: nextGroup, compact: false }
      }
      return
    }
    if (node.type === 'repeat') {
      const kids = node.children || []
      const pillTexts = kids.map(ch => nodePlainText(ch)).filter(Boolean)
      if (pillTexts.length > 0 && pillTexts.length === kids.length) {
        map[node.id] = { groupLabel: nextGroup, compact: false }
        return
      }
    }
    for (const ch of node.children || []) {
      walk(ch, depth + 1, nextGroup, curDir)
    }
  }

  walk(root, 0, '', root.direction || 'v')
  return map
}

/**
 * Extract the real editable field schema from any bound canvas layout (`smart-box-v4` or built-in preset).
 * Directly pre-populates each field with the live layout's visible text/items/tags/table rows so the user
 * immediately sees all text on the slide inside the form boxes and can edit inline (while still tracking
 * `sampleValue` so untouched layouts stay seamless on switch & support 1-click clear/restore).
 */
export function buildV4FormFromLayout(sec: PcSection, layout: PcStyleLayout): PcV4PageForm {
  const spec = layout.smartSpec
  const fields: PcV4Field[] = []
  const metaMap = extractLayoutFieldMeta(layout)
  const usedKeys = new Set<string>()
  const uniqueKey = (raw: string) => {
    const base = raw.replace(/[^a-zA-Z0-9_]/g, '_') || 'field'
    let k = base
    let n = 2
    while (usedKeys.has(k)) {
      k = `${base}_${n}`
      n += 1
    }
    usedKeys.add(k)
    return k
  }

  if (spec?.root) {
    let textIdx = 0
    const walk = (node: SmartBoxNode, ctxLabel = '') => {
      const nextCtx = (node.type === 'frame' || node.type === 'group' || node.type === 'repeat') && node.label?.trim()
        ? node.label.trim()
        : ctxLabel
      const nMeta = metaMap[node.id]

      if (isPolicyBodyFrame(node, nextCtx)) {
        const kids = node.children || []
        const titleNode = kids[0]
        const summaryNodes = kids.slice(1)
        if (titleNode) {
          const tSample = nodePlainText(titleNode)
          fields.push({
            id: `lay_${titleNode.id}`,
            key: uniqueKey(`${titleNode.id}_name`),
            label: '政策名称',
            format: 'paragraph',
            sourceNodeId: titleNode.id,
            groupLabel: nextCtx || nMeta?.groupLabel || '政策卡',
            placeholder: tSample ? `版式原文：${tSample}` : '请输入政策文件全称（如《关于……实施方案》）',
            text: tSample,
            sampleValue: tSample ? { text: tSample } : undefined,
          })
        }
        const summaryItems: PcV4PointItem[] = summaryNodes.map((sn, sIdx) => {
          const parsed = splitPolicySummaryNode(sn)
          return {
            id: `pol_${sIdx + 1}`,
            title: parsed.title,
            metric: '',
            desc: parsed.desc,
          }
        })
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(`${node.id}_summary`),
          label: '政策概述',
          format: 'points',
          sourceNodeId: node.id,
          groupLabel: nextCtx || nMeta?.groupLabel || '政策卡',
          hint: '可自由切换「单段总结」或「多段总结」，点击下方按钮即可增删政策要点段',
          items: summaryItems.length
            ? deepClone(summaryItems)
            : [{ id: 'pol_1', title: '', metric: '', desc: '' }],
          sampleValue: summaryItems.length ? { items: deepClone(summaryItems) } : undefined,
        })
        return
      }

      if (isBulletRowListFrame(node)) {
        const kids = node.children || []
        const bulletItems: PcV4PointItem[] = kids.map((ch, idx) => {
          const textNode = (ch.children || []).find(x => x.type === 'text')
          const raw = textNode ? nodePlainText(textNode) : ''
          return {
            id: `pt_${idx + 1}`,
            title: raw,
            metric: '',
            desc: '',
          }
        })
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(node.id),
          label: node.label || nextCtx || '要点列表',
          format: 'points',
          sourceNodeId: node.id,
          groupLabel: nMeta?.groupLabel || node.label || nextCtx || undefined,
          hint: '支持直接增加或删减要点，画布与导出 PPTX 将自动弹性排版',
          items: bulletItems.length
            ? deepClone(bulletItems)
            : [{ id: 'pt_1', title: '', metric: '', desc: '' }],
          sampleValue: bulletItems.length ? { items: deepClone(bulletItems) } : undefined,
        })
        return
      }

      if (node.type === 'text' || node.type === 'banner') {
        const sample = nodePlainText(node)
        if (!sample && !node.label) return
        // Skip ultra-tiny decorative symbols (e.g. "|", single slash)
        if (sample.length <= 2 && /^[|/·\-—•]+$/.test(sample) && !node.label) return
        const label = inferTextFieldLabel(node, sample, textIdx, ctxLabel)
        textIdx += 1
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(node.id),
          label,
          format: 'paragraph',
          sourceNodeId: node.id,
          groupLabel: nMeta?.groupLabel || undefined,
          compact: nMeta?.compact || undefined,
          placeholder: sample ? `版式原文：${sample}` : `请输入「${label}」…`,
          text: sample,
          sampleValue: sample ? { text: sample } : undefined,
        })
        return
      }

      if (node.type === 'repeat') {
        const kids = node.children || []
        const pillTexts = kids.map(ch => nodePlainText(ch)).filter(Boolean)
        if (pillTexts.length > 0 && pillTexts.length === kids.length) {
          const label = node.label || ctxLabel || '标签 / 胶囊组'
          fields.push({
            id: `lay_${node.id}`,
            key: uniqueKey(node.id),
            label,
            format: 'tags',
            sourceNodeId: node.id,
            groupLabel: nMeta?.groupLabel || undefined,
            placeholder: `示例：${pillTexts.join(' / ')}`,
            tags: [...pillTexts],
            sampleValue: { tags: [...pillTexts] },
          })
          return
        }
      }

      if (node.type === 'shape') {
        const sample = nodePlainText(node)
        if (sample && sample.length > 0 && !(sample.length <= 2 && /^[|/·\-—•]+$/.test(sample) && !node.label)) {
          const label = inferTextFieldLabel(node, sample, textIdx, ctxLabel)
          textIdx += 1
          fields.push({
            id: `lay_${node.id}`,
            key: uniqueKey(node.id),
            label,
            format: 'paragraph',
            sourceNodeId: node.id,
            groupLabel: nMeta?.groupLabel || undefined,
            compact: nMeta?.compact || undefined,
            placeholder: `版式原文：${sample}`,
            text: sample,
            sampleValue: { text: sample },
          })
        }
        return
      }

      if (node.type === 'tier-cards' || node.type === 'stage-flow' || node.type === 'icon-list') {
        const sampleItems: PcV4PointItem[] = (node.items || []).map((it, idx) => ({
          id: `pt_${idx + 1}`,
          title: it.title || '',
          metric: it.metric || it.badge || '',
          desc: it.desc || '',
        }))
        const count = Math.max(2, Math.min(6, sampleItems.length || 3))
        const label = node.label || ctxLabel || (node.type === 'stage-flow' ? '分阶段流程要点' : '核心要点卡片')
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(node.id),
          label,
          format: 'points',
          sourceNodeId: node.id,
          groupLabel: nMeta?.groupLabel || undefined,
          hint: sampleItems.length ? `原版式含 ${sampleItems.length} 项` : undefined,
          items: sampleItems.length
            ? deepClone(sampleItems)
            : Array.from({ length: count }, (_, idx) => ({
                id: `pt_${idx + 1}`,
                title: '',
                metric: '',
                desc: '',
              })),
          sampleValue: sampleItems.length ? { items: deepClone(sampleItems) } : undefined,
        })
        return
      }

      if (node.type === 'tag-bar') {
        const sampleTags = (node.tags || []).filter(Boolean)
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(node.id),
          label: node.title || node.label || ctxLabel || '场景 / 关键词标签条',
          format: 'tags',
          sourceNodeId: node.id,
          groupLabel: nMeta?.groupLabel || undefined,
          placeholder: sampleTags.length ? `示例：${sampleTags.join('、')}` : '输入标签后回车…',
          tags: [...sampleTags],
          sampleValue: sampleTags.length ? { tags: [...sampleTags] } : undefined,
        })
        return
      }

      if (node.type === 'table') {
        const headers = node.headers?.length ? [...node.headers] : ['维度', '指标', '说明']
        const sampleRows = node.rows?.length ? deepClone(node.rows) : [headers.map(() => '')]
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(node.id),
          label: node.label || ctxLabel || '数据明细表',
          format: 'table',
          sourceNodeId: node.id,
          groupLabel: nMeta?.groupLabel || undefined,
          headers,
          rows: deepClone(sampleRows),
          sampleValue: node.rows?.length ? { headers: [...headers], rows: deepClone(sampleRows) } : undefined,
        })
        return
      }

      if (node.type === 'photo') {
        // Skip tiny fixed brand logos (< 5cqw) unless explicitly labeled replaceable
        const isTinyLogo = Boolean(node.heightCqw && node.heightCqw < 5 && !(node.label || '').includes('替换'))
        if (isTinyLogo) return
        fields.push({
          id: `lay_${node.id}`,
          key: uniqueKey(node.id),
          label: node.label || node.caption || ctxLabel || '主配图 / 实拍图位',
          format: 'image',
          sourceNodeId: node.id,
          groupLabel: nMeta?.groupLabel || undefined,
          image: {},
        })
        return
      }

      for (const ch of node.children || []) {
        walk(ch, nextCtx)
      }
    }
    walk(spec.root)
  } else if (spec) {
    // Built-in smart presets (`three-cols`, `split-left-hero`, `process-photo`, `kpi-table`, `swot-4`, etc.)
    const def = spec.defaultContent || {}
    if (def.headline !== undefined || spec.headlineTopic) {
      fields.push({
        id: 'lay_headline',
        key: uniqueKey('headline'),
        label: spec.headlineTopic || '顶部核心综述',
        format: 'paragraph',
        sourceNodeId: 'headline',
        placeholder: def.headline ? `版式原文：${def.headline}` : '输入一句话核心结论…',
        text: def.headline || '',
        sampleValue: def.headline ? { text: def.headline } : undefined,
      })
    }

    if (spec.hasHeroMetric || def.heroVal) {
      const sampleHero = [def.heroVal, def.heroSub].filter(Boolean).join(' — ')
      fields.push({
        id: 'lay_hero',
        key: uniqueKey('hero_metric'),
        label: '核心大数字 / 战略亮点',
        format: 'paragraph',
        sourceNodeId: 'hero',
        placeholder: sampleHero ? `版式原文：${sampleHero}` : '如：¥48.5亿 — 三年目标可触达空间',
        text: sampleHero,
        sampleValue: sampleHero ? { text: sampleHero } : undefined,
      })
    }

    const defItems: PcV4PointItem[] = (def.items || []).map((it, idx) => ({
      id: `pt_${idx + 1}`,
      title: it.title || '',
      metric: it.metric || '',
      desc: it.desc || '',
    }))
    const itemCount = Math.max(Number(spec.minItems || 2), Math.min(Number(spec.maxItems || 4), defItems.length || 3))
    fields.push({
      id: 'lay_items',
      key: uniqueKey('items'),
      label: spec.itemsTopic || '核心分项拆解',
      format: 'points',
      sourceNodeId: 'items',
      hint: defItems.length ? `支持 ${spec.minItems || 2}~${spec.maxItems || 6} 项` : undefined,
      items: defItems.length
        ? deepClone(defItems)
        : Array.from({ length: itemCount }, (_, idx) => ({
            id: `pt_${idx + 1}`,
            title: '',
            metric: '',
            desc: '',
          })),
      sampleValue: defItems.length ? { items: deepClone(defItems) } : undefined,
    })

    if (spec.hasTable || def.tableHeaders?.length) {
      const headers = def.tableHeaders?.length ? [...def.tableHeaders] : ['对比维度', '本方案规划', '主流竞品', '差异化优势']
      const sampleRows = def.tableRows?.length ? deepClone(def.tableRows) : [headers.map(() => '')]
      fields.push({
        id: 'lay_table',
        key: uniqueKey('table'),
        label: '核心明细 / 对比表',
        format: 'table',
        sourceNodeId: 'table',
        headers,
        rows: deepClone(sampleRows),
        sampleValue: def.tableRows?.length ? { headers: [...headers], rows: deepClone(sampleRows) } : undefined,
      })
    }

    if (spec.hasPhoto || spec.preset === 'process-photo') {
      fields.push({
        id: 'lay_photo',
        key: uniqueKey('photo'),
        label: '配图 / 实拍图位',
        format: 'image',
        sourceNodeId: 'photo',
        image: {},
      })
    }
  }

  return {
    version: 1,
    sectionCode: sec.code,
    schemaSource: 'layout',
    sourceLayoutId: layout.id,
    sourceLayoutName: cleanLayoutTitle(layout.name),
    fields,
  }
}

/** Clear all editable values in a form so user can write from scratch in 1 click. */
export function clearV4FormValues(form: PcV4PageForm): PcV4PageForm {
  const next = deepClone(form)
  next.fields = next.fields.map(f => {
    if (f.deleted) return f
    const out = { ...f }
    if (f.format === 'paragraph') out.text = ''
    if (f.format === 'points') out.items = (f.items || []).map((it, idx) => ({ id: it.id || `pt_${idx + 1}`, title: '', metric: '', desc: '' }))
    if (f.format === 'tags') out.tags = []
    if (f.format === 'table') out.rows = [(f.headers || ['维度', '指标', '说明']).map(() => '')]
    if (f.format === 'image') out.image = {}
    return out
  })
  return next
}

/** Populate every field that carries `sampleValue` with the layout's original sample text (1-click "填入版式示例"). */
export function fillV4FormWithSamples(form: PcV4PageForm): PcV4PageForm {
  const next = deepClone(form)
  next.fields = next.fields.map(f => {
    if (f.deleted || !f.sampleValue) return f
    const out = { ...f }
    if (f.format === 'paragraph' && f.sampleValue.text) out.text = f.sampleValue.text
    if (f.format === 'points' && f.sampleValue.items?.length) out.items = deepClone(f.sampleValue.items)
    if (f.format === 'tags' && f.sampleValue.tags?.length) out.tags = [...f.sampleValue.tags]
    if (f.format === 'table' && f.sampleValue.rows?.length) {
      if (f.sampleValue.headers?.length) out.headers = [...f.sampleValue.headers]
      out.rows = deepClone(f.sampleValue.rows)
    }
    return out
  })
  return next
}

/** Human-readable plain text preview / clipboard export for a single V4 field. */
export function summarizeFieldPreview(field: PcV4Field): string {
  if (field.format === 'paragraph') return (field.text || '').trim()
  if (field.format === 'points') {
    return (field.items || [])
      .filter(it => (it.title || '').trim() || (it.desc || '').trim() || (it.metric || '').trim())
      .map((it, i) => `${i + 1}. ${[it.title, it.metric ? `[${it.metric}]` : '', it.desc].filter(Boolean).join(' ')}`)
      .join('\n')
  }
  if (field.format === 'tags') return (field.tags || []).filter(Boolean).join(' · ')
  if (field.format === 'table') {
    const hdr = (field.headers || []).join('\t')
    const rows = (field.rows || [])
      .filter(r => r.some(c => String(c || '').trim()))
      .map(r => r.join('\t'))
    return [hdr, ...rows].filter(Boolean).join('\n')
  }
  if (field.format === 'image') return field.image?.filename || (field.image?.url ? '已上传图片' : '')
  return ''
}

/** Copy content from ANY source field into ANY target field (with lossless format conversion when needed!). */
export function copySourceFieldIntoTargetField(source: PcV4Field, target: PcV4Field): PcV4Field {
  const base = deepClone(target)
  if (source.format === target.format) {
    if (target.format === 'paragraph') base.text = source.text || ''
    else if (target.format === 'points') base.items = deepClone(source.items || [])
    else if (target.format === 'tags') base.tags = [...(source.tags || [])]
    else if (target.format === 'table') {
      base.headers = source.headers?.length ? [...source.headers] : base.headers
      base.rows = deepClone(source.rows || [])
    } else if (target.format === 'image') {
      base.image = source.image ? deepClone(source.image) : {}
    }
    return base
  }
  // Cross-format lossless conversion
  if (target.format === 'image') {
    if (source.image?.url) base.image = deepClone(source.image)
    return base
  }
  const converted = convertV4FieldFormat(source, target.format)
  if (target.format === 'paragraph') base.text = converted.text || ''
  else if (target.format === 'points') base.items = deepClone(converted.items || [])
  else if (target.format === 'tags') base.tags = [...(converted.tags || [])]
  else if (target.format === 'table') {
    base.headers = converted.headers?.length ? [...converted.headers] : base.headers
    base.rows = deepClone(converted.rows || [])
  }
  return base
}

export type LayoutCompareMapping = {
  sourceFieldId: string
  sourceLabel: string
  auto: boolean
}

export type LayoutCompareAnalysis = {
  needsCompareModal: boolean
  diffBadges: string[]
  filledSourceFields: PcV4Field[]
  targetBaseForm: PcV4PageForm
  initialMigratedForm: PcV4PageForm
  initialMapping: Record<string, LayoutCompareMapping>
}

/**
 * Compare existing filled content against a target layout's schema:
 * - Decides whether structural differences warrant showing the comparison & migration modal
 * - Pre-computes intelligent semantic mapping from old filled fields -> new layout fields
 */
export function analyzeLayoutSwitchComparison(
  currentForm: PcV4PageForm,
  sec: PcSection,
  fromLayout: PcStyleLayout | null,
  targetLayout: PcStyleLayout,
): LayoutCompareAnalysis {
  const filledSourceFields = (currentForm.fields || []).filter(f => isV4FieldFilled(f) && !isFieldUntouchedSample(f))
  const targetBaseForm = buildV4FormFromLayout(sec, targetLayout)
  const targetFields = targetBaseForm.fields

  // 1) Compute structural diff badges
  const diffBadges: string[] = []
  const srcHasTable = filledSourceFields.some(f => f.format === 'table')
  const tgtHasTable = targetFields.some(f => f.format === 'table')
  const srcHasImage = filledSourceFields.some(f => f.format === 'image')
  const tgtHasImage = targetFields.some(f => f.format === 'image')
  const srcHasTags = filledSourceFields.some(f => f.format === 'tags')
  const tgtHasTags = targetFields.some(f => f.format === 'tags')

  if (srcHasTable && !tgtHasTable) diffBadges.push('新版式无表格区')
  if (!srcHasTable && tgtHasTable) diffBadges.push('新版式新增表格区')
  if (srcHasImage && !tgtHasImage) diffBadges.push('新版式无配图位')
  if (!srcHasImage && tgtHasImage) diffBadges.push('新版式新增配图位')
  if (srcHasTags && !tgtHasTags) diffBadges.push('新版式无独立标签位')

  const isCustomBoxSwitch = Boolean(fromLayout?.smartSpec?.root || targetLayout.smartSpec?.root)
  const srcParaCount = filledSourceFields.filter(f => f.format === 'paragraph').length
  const tgtParaCount = targetFields.filter(f => f.format === 'paragraph').length
  const targetNodeIds = new Set(targetFields.map(f => f.sourceNodeId).filter(Boolean))
  const hasDifferentBoxNodes =
    isCustomBoxSwitch &&
    fromLayout?.id !== targetLayout.id &&
    filledSourceFields.some(f => !f.sourceNodeId || !targetNodeIds.has(f.sourceNodeId))
  if (isCustomBoxSwitch && (filledSourceFields.length !== targetFields.length || srcParaCount !== tgtParaCount)) {
    diffBadges.push(`字段结构变化（当前 ${filledSourceFields.length} 项 → 新版式 ${targetFields.length} 项）`)
  } else if (hasDifferentBoxNodes) {
    diffBadges.push('新版式区块结构不同（可按字段映射复制到新版式）')
  }

  // Trigger compare modal whenever there is ANY structural difference on a filled page
  const needsCompareModal = filledSourceFields.length > 0 && diffBadges.length > 0

  // 2) Smart semantic auto-mapping (same format + keyword similarity first, then sequential unused fallback)
  const initialMapping: Record<string, LayoutCompareMapping> = {}
  const usedSrcIds = new Set<string>()
  const migratedFields: PcV4Field[] = targetFields.map(tf => {
    const scoreSource = (sf: PcV4Field): number => {
      if (usedSrcIds.has(sf.id)) return -1
      let s = 0
      if (sf.format === tf.format) s += 50
      else if (tf.format === 'image' || sf.format === 'image') return -1
      else s += 10
      // Keyword similarity bonus
      const sl = sf.label.toLowerCase()
      const tl = tf.label.toLowerCase()
      if (sl === tl) s += 40
      const pairs = [
        ['标题', '标题'], ['副标题', '副标题'], ['综述', '综述'], ['结论', '结论'],
        ['公司', '公司'], ['部门', '部门'], ['英文', '英文'], ['亮点', '要点'],
        ['场景', '场景'], ['标签', '标签'],
      ]
      for (const [a, b] of pairs) {
        if ((sl.includes(a) && tl.includes(b)) || (sl.includes(b) && tl.includes(a))) s += 25
      }
      return s
    }

    let best: PcV4Field | null = null
    let bestScore = 0
    for (const sf of filledSourceFields) {
      const sc = scoreSource(sf)
      if (sc > bestScore) {
        bestScore = sc
        best = sf
      }
    }

    if (best && bestScore >= 40) {
      usedSrcIds.add(best.id)
      initialMapping[tf.id] = { sourceFieldId: best.id, sourceLabel: best.label, auto: true }
      return copySourceFieldIntoTargetField(best, tf)
    }
    return deepClone(tf)
  })

  return {
    needsCompareModal,
    diffBadges,
    filledSourceFields,
    targetBaseForm,
    initialMigratedForm: { ...deepClone(targetBaseForm), fields: migratedFields },
    initialMapping,
  }
}

/**
 * Unified canvas -> Content-mode hydration helper:
 * - On empty pages with a bound smart layout: extracts the layout's real editable field schema (placeholders only)
 *   AND carries over any hiddenBlocks flags.
 * - On pages with direct canvas edits (`cm.blocks`, `cm.images`, `cm.hiddenBlocks`) even BEFORE `v4Form` existed:
 *   builds the layout's field schema first and hydrates ALL live canvas edits into `v4Form`!
 * - On already-filled pages with existing `v4Form`: syncs every canvas edit back into `v4Form` 1:1.
 */
export function hydrateV4FormFromCanvas(
  sec: PcSection,
  boundLayout: PcStyleLayout | null,
  cm: PcContentModel,
  table: PcTableData,
): PcV4PageForm | undefined {
  const isFixedSpecial = FIXED_SPECIAL_FORM_CODES.has(sec.code)
  if (isFixedSpecial) {
    return syncCanvasEditsBackToV4Form(cm, table, boundLayout)
  }

  if (boundLayout?.smartSpec) {
    const existingForm = cm.v4Form
    const matchesCurrentLayout =
      existingForm?.schemaSource === 'layout' && existingForm.sourceLayoutId === boundLayout.id
    const userHasAnyContent = hasUserFilledV4Content(existingForm, cm, table, matchesCurrentLayout ? boundLayout : null)
    const legacyBlankLayoutForm =
      matchesCurrentLayout &&
      !userHasAnyContent &&
      (existingForm?.fields || []).length > 0 &&
      (existingForm?.fields || []).every(f => !isV4FieldFilled(f))

    // If user switched to a DIFFERENT layout (schemaSource === 'layout' && !matchesCurrentLayout),
    // always rebuild the form from the newly bound layout so「内容填写」immediately reflects the new layout!
    const switchedToDifferentLayout =
      Boolean(existingForm && existingForm.schemaSource === 'layout' && !matchesCurrentLayout)

    const hasStalePolicyOrSwotSchema = (() => {
      if (!matchesCurrentLayout || !existingForm?.fields?.length || !boundLayout.smartSpec.root) return false
      const fresh = buildV4FormFromLayout(sec, boundLayout)
      const freshFramePointIds = new Set(
        fresh.fields
          .filter(f => f.format === 'points' && f.sourceNodeId && (f.label === '政策概述' || f.label.includes('要点列表')))
          .map(f => f.sourceNodeId!),
      )
      if (freshFramePointIds.size === 0) return false
      const existingIds = new Set(existingForm.fields.map(f => f.sourceNodeId || ''))
      for (const fid of freshFramePointIds) {
        if (!existingIds.has(fid)) return true
      }
      return false
    })()

    if (hasStalePolicyOrSwotSchema && existingForm) {
      // Lossless auto-upgrade for legacy saved policy cards / SWOT lists while keeping 100% of user text
      const upgraded = buildV4FormFromLayout(sec, boundLayout)
      const oldByNode = new Map<string, PcV4Field>()
      for (const ofld of existingForm.fields) {
        if (ofld.sourceNodeId) oldByNode.set(ofld.sourceNodeId, ofld)
      }
      for (const uf of upgraded.fields) {
        if (uf.format === 'paragraph' && uf.sourceNodeId && oldByNode.has(uf.sourceNodeId)) {
          const oldF = oldByNode.get(uf.sourceNodeId)!
          if (oldF.text !== undefined) uf.text = oldF.text
          if (oldF.deleted) uf.deleted = true
        } else if (uf.format === 'points' && uf.sourceNodeId && boundLayout.smartSpec.root) {
          const findInRoot = (n: SmartBoxNode): SmartBoxNode | null => {
            if (n.id === uf.sourceNodeId) return n
            for (const c of n.children || []) {
              const hit = findInRoot(c)
              if (hit) return hit
            }
            return null
          }
          const frameNode = findInRoot(boundLayout.smartSpec.root)
          if (frameNode && isPolicyBodyFrame(frameNode, uf.groupLabel || '')) {
            const sumChildren = (frameNode.children || []).slice(1)
            const migrated: PcV4PointItem[] = []
            sumChildren.forEach((sn, idx) => {
              const oldF = oldByNode.get(sn.id)
              if (oldF && !oldF.deleted && (oldF.text || '').trim()) {
                const raw = (oldF.text || '').trim()
                const nl = raw.indexOf('\n')
                if (nl > 0 && nl <= 28) {
                  migrated.push({ id: `pol_${idx + 1}`, title: raw.slice(0, nl).trim(), metric: '', desc: raw.slice(nl + 1).trim() })
                } else {
                  migrated.push({ id: `pol_${idx + 1}`, title: '', metric: '', desc: raw })
                }
              }
            })
            if (migrated.length > 0) uf.items = migrated
          } else if (frameNode && isBulletRowListFrame(frameNode)) {
            const migrated: PcV4PointItem[] = []
            ;(frameNode.children || []).forEach((rowCh, idx) => {
              const txNode = (rowCh.children || []).find(x => x.type === 'text')
              const oldF = txNode ? oldByNode.get(txNode.id) : undefined
              if (oldF && !oldF.deleted && (oldF.text || '').trim()) {
                migrated.push({ id: `pt_${idx + 1}`, title: (oldF.text || '').trim(), metric: '', desc: '' })
              }
            })
            if (migrated.length > 0) uf.items = migrated
          }
        }
      }
      return syncCanvasEditsBackToV4Form(cm, table, boundLayout, upgraded) || upgraded
    }

    const shouldBuildFromLayout =
      !existingForm ||
      legacyBlankLayoutForm ||
      switchedToDifferentLayout ||
      (!matchesCurrentLayout && !userHasAnyContent && existingForm.schemaSource !== 'v4-default')

    if (shouldBuildFromLayout) {
      const base = buildV4FormFromLayout(sec, boundLayout)
      if (base.fields.length > 0) {
        return syncCanvasEditsBackToV4Form(cm, table, boundLayout, base) || base
      }
    }
    return syncCanvasEditsBackToV4Form(cm, table, boundLayout)
  }

  return syncCanvasEditsBackToV4Form(cm, table, null)
}
