import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  CloudUpload,
  ChevronDown,
  Crosshair,
  ImagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Split,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import {
  computeManpowerSummary,
  convertV4FieldFormat,
  formatYuanWan,
  MANPOWER_RATE_PER_DAY,
  resolveStandardsRows,
  V4_FIELD_FORMAT_LABELS,
  V4_RATING_OPTIONS,
  type PcV4Field,
  type PcV4FieldFormat,
  type PcV4PageForm,
  type PcV4Rating,
} from '@/lib/planning-center-v4-content'
import { resolveCanvasFieldKey, groupCanvasElements, type CanvasElementGroup, type CanvasElementAction } from '@/lib/planning-center-elements'
import { PlanningCenterContentPreview } from './planning-center-content-preview'
import { PlanningCenterElementControls } from './planning-center-element-controls'
import type { PcContentModel, PcStyleLayout, PcTableData } from '@/lib/planning-center'
import { extractLayoutFieldMeta } from '@/lib/planning-center-layout-sync'
import type { V4ContentProfile, V4OverflowAdvice } from '@/lib/planning-center-v4-matcher'
import { PlanningCenterWpsTable } from './planning-center-wps-table'

const FORMAT_LIST: PcV4FieldFormat[] = ['paragraph', 'points', 'table', 'tags', 'image']

/**
 * V4.0 Content Editor (`📝 内容` mode) — aligned 1:1 with `v4-step3-full-flow-demo.html`:
 * - Crisp cool-slate canvas + elevated white `.paper` sheet (max-w-960px)
 * - Left-right 2-column `.doc-row` (176px label/format/move/delete | crisp right editor)
 * - Horizontal `.mini-item` rows for points (title | metric | desc | delete)
 * - Live layout text pre-populated directly in inputs with 1-click restore / clear / V4 default
 * - Dedicated V4.0 editors for P04 (12-dim ratings) & P42 (3-module WPS manpower table + 4-col summary bar)
 */
export function PlanningCenterV4ContentEditor({
  sectionTitle,
  sectionChapter,
  sectionGuidance,
  form,
  boundLayout = null,
  contentModel = {},
  preview,
  onElementAction,
  onLocateElements,
  onEditElement,
  previewSelection = [],
  standardsTable,
  profile,
  eligibleCount,
  overflowAdvice,
  disabled = false,
  canSyncFromManpower = false,
  manpowerSummaryPreview,
  onTitleChange,
  onFormChange,
  onUploadImage,
  onOpenGptModal,
  onAutoLayout,
  onSplitSection,
  onSyncManpowerToCost,
  onPullManpowerIntoCost,
  onFillLayoutSamples,
  onClearFormValues,
  onResetToV4Default,
  onDeleteSection,
  onNotice,
}: {
  sectionTitle: string
  sectionChapter: string
  sectionGuidance: string
  form: PcV4PageForm
  boundLayout?: PcStyleLayout | null
  contentModel?: PcContentModel
  preview?: ReactNode
  previewSelection?: readonly string[]
  onElementAction?: (action: CanvasElementAction) => void
  onLocateElements?: (keys: string[]) => void
  onEditElement?: (key: string) => void
  standardsTable?: PcTableData
  profile: V4ContentProfile
  eligibleCount: number
  overflowAdvice: V4OverflowAdvice
  disabled?: boolean
  canSyncFromManpower?: boolean
  manpowerSummaryPreview?: { totalPeople: number; totalDays: number; manpowerCost: number } | null
  onTitleChange: (nextTitle: string) => void
  onFormChange: (nextForm: PcV4PageForm) => void
  onUploadImage: (file: File) => Promise<{ mediaId: string; filename: string; url: string } | null>
  onOpenGptModal: () => void
  onAutoLayout: () => void
  onSplitSection?: () => void
  onSyncManpowerToCost?: () => void
  onPullManpowerIntoCost?: () => void
  onFillLayoutSamples?: () => void
  onClearFormValues?: () => void
  onResetToV4Default?: () => void
  onDeleteSection?: () => void
  onNotice?: (msg: string) => void
}) {
  const [tagDrafts, setTagDrafts] = useState<Record<string, string>>({})
  const [uploadingFieldId, setUploadingFieldId] = useState<string | null>(null)
  const [activeGroupId, setActiveGroupId] = useState<string>('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const pendingUploadFieldIdRef = useRef<string | null>(null)

  const activeFields = useMemo(() => (form.fields || []).filter(f => !f.deleted), [form.fields])
  const deletedFields = useMemo(() => (form.fields || []).filter(f => f.deleted && !Object.values(contentModel.elementRemovals || {}).some(entry => entry.keys.includes(resolveCanvasFieldKey(f, contentModel, boundLayout) || '') || entry.freeItems.some(e => e.item.id === f.freeItemId))), [form.fields, contentModel, boundLayout])
  const layoutFieldMeta = useMemo(() => extractLayoutFieldMeta(boundLayout), [boundLayout])

  const [expandedGroup, setExpandedGroup] = useState<string | null>(null)
  const canvasGroups = useMemo(() => groupCanvasElements(contentModel, boundLayout), [contentModel, boundLayout])
  const fieldGroups = useMemo(() => {
    const groups: {
      id: string
      title: string
      canvas?: CanvasElementGroup
      entries: { field: PcV4Field; fIdx: number; isCompact: boolean }[]
    }[] = []
    const owner = new Map(canvasGroups.flatMap(group => group.elements.map(element => [element.key, group] as const)))
    activeFields.forEach((field, fIdx) => {
      const linked = owner.get(resolveCanvasFieldKey(field, contentModel, boundLayout) || '')
      if (linked) {
        let group = groups.find(g => g.id === linked.key)
        if (!group) { group = { id: linked.key, title: linked.label, canvas: linked, entries: [] }; groups.push(group) }
        group.entries.push({ field, fIdx, isCompact: field.format === 'paragraph' && Boolean(field.compact) })
        return
      }
      const meta = field.sourceNodeId ? layoutFieldMeta[field.sourceNodeId] : undefined
      const rawGroup = (field.groupLabel || meta?.groupLabel || '').trim()
      const groupTitle = rawGroup || '页面正文内容'
      const txt = field.text || ''
      const isCompact =
        field.format === 'paragraph' &&
        !txt.includes('\n') &&
        txt.length <= 32 &&
        (Boolean(field.compact) || Boolean(meta?.compact) || (txt.length > 0 && txt.length <= 24))
      const last = groups[groups.length - 1]
      if (last && last.title === groupTitle) {
        last.entries.push({ field, fIdx, isCompact })
      } else {
        groups.push({
          id: `v4grp_${groups.length + 1}`,
          title: groupTitle,
          entries: [{ field, fIdx, isCompact }],
        })
      }
    })
    for (const canvas of canvasGroups) {
      if (!groups.some(group => group.id === canvas.key) && canvas.elements.some(e => !e.hidden)) groups.push({ id: canvas.key, title: canvas.label, canvas, entries: [] })
    }
    return groups
  }, [activeFields, layoutFieldMeta, canvasGroups, contentModel, boundLayout])

  const updateField = (id: string, updater: (f: PcV4Field) => PcV4Field) => {
    onFormChange({
      ...form,
      fields: form.fields.map(f => (f.id === id ? updater(f) : f)),
    })
  }

  const moveActiveField = (activeIdx: number, delta: -1 | 1) => {
    const targetIdx = activeIdx + delta
    if (targetIdx < 0 || targetIdx >= activeFields.length) return
    const idA = activeFields[activeIdx].id
    const idB = activeFields[targetIdx].id
    const fullIdxA = form.fields.findIndex(f => f.id === idA)
    const fullIdxB = form.fields.findIndex(f => f.id === idB)
    if (fullIdxA < 0 || fullIdxB < 0) return
    const nextFields = [...form.fields]
    ;[nextFields[fullIdxA], nextFields[fullIdxB]] = [nextFields[fullIdxB], nextFields[fullIdxA]]
    onFormChange({ ...form, fields: nextFields })
  }

  const addCustomField = (format: PcV4FieldFormat) => {
    const labelMap: Record<PcV4FieldFormat, string> = {
      paragraph: '补充说明段落',
      points: '核心要点拆解',
      table: '数据对比表',
      tags: '关键词标签',
      image: '示意图 / 截图',
    }
    const newField: PcV4Field = {
      id: `custom_${Date.now().toString(36)}`,
      key: `custom_${form.fields.length + 1}`,
      label: labelMap[format],
      format,
      text: format === 'paragraph' ? '' : undefined,
      items: format === 'points' ? [{ id: 'pt_1', title: '要点一', metric: '', desc: '' }] : undefined,
      headers: format === 'table' ? ['名称', '指标', '说明'] : undefined,
      rows: format === 'table' ? [['', '', '']] : undefined,
      tags: format === 'tags' ? [] : undefined,
      image: format === 'image' ? {} : undefined,
    }
    onFormChange({ ...form, fields: [...form.fields, newField] })
  }

  const handleSwitchSwotMode = (mode: 'SWOT' | 'PEST') => {
    const titles =
      mode === 'SWOT'
        ? [
            { id: 's', title: 'S · 内部优势', metric: '优势' },
            { id: 'w', title: 'W · 内部劣势', metric: '短板' },
            { id: 'o', title: 'O · 外部机会', metric: '机会' },
            { id: 't', title: 'T · 外部威胁', metric: '威胁' },
          ]
        : [
            { id: 'p', title: 'P · 政治与政策', metric: '政策' },
            { id: 'e', title: 'E · 经济与预算', metric: '经济' },
            { id: 's', title: 'S · 社会与行业', metric: '社会' },
            { id: 't', title: 'T · 技术趋势', metric: '技术' },
          ]
    onFormChange({
      ...form,
      swotMode: mode,
      fields: form.fields.map((f, idx) =>
        idx === 0 && f.format === 'points'
          ? {
              ...f,
              label: `${mode} 四维分析（默认不带总结框）`,
              items: titles.map((t, i) => ({
                id: t.id,
                title: t.title,
                metric: t.metric,
                desc: f.items?.[i]?.desc || '',
              })),
            }
          : f,
      ),
    })
  }

  const triggerUploadForField = (fieldId: string) => {
    if (disabled) return
    pendingUploadFieldIdRef.current = fieldId
    fileInputRef.current?.click()
  }

  const handleFilePicked = async (file: File) => {
    const fid = pendingUploadFieldIdRef.current
    pendingUploadFieldIdRef.current = null
    if (!fid) return
    setUploadingFieldId(fid)
    try {
      const uploaded = await onUploadImage(file)
      if (uploaded) {
        updateField(fid, f => ({
          ...f,
          image: {
            mediaId: uploaded.mediaId,
            filename: uploaded.filename,
            url: uploaded.url,
            caption: f.image?.caption || '',
          },
        }))
        onNotice?.(`已上传图片「${uploaded.filename}」。`)
      }
    } finally {
      setUploadingFieldId(null)
    }
  }

  const manpowerSummary =
    form.sectionCode === 'manpower' && form.manpowerModules?.length
      ? computeManpowerSummary(form.manpowerModules)
      : null

  const currentActiveGroupId =
    activeGroupId && fieldGroups.some(g => g.id === activeGroupId)
      ? activeGroupId
      : fieldGroups[0]?.id || ''

  const showUnifiedToolbar =
    (form.schemaSource === 'layout' && !disabled) || fieldGroups.length >= 2

  return (
    <div className="@container h-full w-full overflow-y-auto bg-background px-4 py-5 sm:px-6 sm:py-7">
      <input
        ref={fileInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void handleFilePicked(f)
        }}
      />

      <div className="mx-auto grid w-full max-w-[1560px] grid-cols-1 items-start gap-5 @[1180px]:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)]">
      {/* Stitch Variant A · Luminous Floating Paper Sheet (max-w-960px, V2.1 tokenized) */}
      <div
        className="mx-auto flex w-full max-w-[960px] flex-col rounded-2xl border border-border/80 bg-card"
        style={{ boxShadow: 'var(--shadow-card)' }}
      >
        {/* 1. Paper Sheet Header & Disciplined 3-Tier Button Hierarchy */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border/75 px-6 pt-5 pb-4 sm:px-8">
          <div className="min-w-0 flex-1">
            <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="inline-flex items-center rounded-full bg-primary/12 px-2.5 py-0.5 font-semibold text-primary">
                {sectionChapter}
              </span>
              <span className="text-muted-foreground">{profile.summaryLabel}</span>
            </div>
            <input
              type="text"
              disabled={disabled}
              value={sectionTitle}
              onChange={e => onTitleChange(e.target.value)}
              aria-label="企划页面标题"
              className="-ml-1.5 w-full max-w-[420px] rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-[20px] font-bold tracking-tight text-foreground outline-none transition hover:border-border/80 focus:border-primary focus:bg-card focus:ring-2 focus:ring-primary/15"
            />
            {sectionGuidance ? (
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{sectionGuidance}</p>
            ) : null}
          </div>

          {!disabled ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">
              {/* Tier 3: Quiet muted ghost destructive action */}
              {onDeleteSection ? (
                <>
                  <button
                    type="button"
                    title="删除当前企划页面"
                    onClick={onDeleteSection}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                    <span>删除本页</span>
                  </button>
                  <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
                </>
              ) : null}

              {/* Tier 2: Subtle AI-tinted luminous secondary button */}
              <button
                type="button"
                onClick={onOpenGptModal}
                style={{
                  backgroundColor: 'var(--status-review-bg)',
                  color: 'var(--status-review-fg)',
                  borderColor: 'var(--status-review-border)',
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-semibold transition-all hover:opacity-90 active:scale-[0.98]"
              >
                <Sparkles className="size-3.5" />
                <span>GPT 填内容</span>
              </button>

              {/* Tier 1: Single Primary Brand CTA */}
              <button
                type="button"
                onClick={onAutoLayout}
                style={{ background: 'var(--gradient-brand-btn)' }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12px] font-semibold text-primary-foreground shadow-xs transition-all hover:opacity-95 active:scale-[0.98]"
              >
                <Wand2 className="size-3.5" />
                <span>一键排版 →</span>
              </button>
            </div>
          ) : null}
        </header>

        {/* Sheet Body */}
        <div className="flex flex-col gap-5 px-6 pt-5 pb-7 sm:px-8">
          {/* 2. Unified Slim Toolbar (Merges Sync Status + Section Jump Pills + Utility Actions) */}
          {showUnifiedToolbar ? (
            <section
              aria-label="版式同步与分区跳转工具栏"
              className="flex flex-col gap-2 rounded-xl border border-border/75 bg-muted/35 px-3.5 py-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                {form.schemaSource === 'layout' ? (
                  <div className="flex min-w-0 items-center gap-1.5 text-[11.5px]">
                    <RefreshCw className="size-3.5 shrink-0 text-primary" />
                    <span className="truncate text-muted-foreground" title={`同步版式 · ${form.sourceLayoutName || '当前版式'}`}>
                      同步版式 · <strong className="font-semibold text-foreground">{form.sourceLayoutName || '当前版式'}</strong>
                    </span>
                  </div>
                ) : (
                  <span className="text-[11.5px] font-medium text-muted-foreground">页面分区快捷定位</span>
                )}

                {fieldGroups.length >= 2 ? (
                  <nav aria-label="页面分区导航" className="flex flex-wrap items-center gap-1">
                    {fieldGroups.map((grp, gIdx) => {
                      const isActive = grp.id === currentActiveGroupId
                      return (
                        <button
                          key={grp.id}
                          type="button"
                          onClick={() => {
                            setActiveGroupId(grp.id)
                            setExpandedGroup(grp.id)
                            const el = document.getElementById(grp.id)
                            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] transition-colors ${
                            isActive
                              ? 'bg-primary/14 font-semibold text-primary'
                              : 'font-medium text-muted-foreground hover:bg-card hover:text-foreground'
                          }`}
                        >
                          <span className="font-mono text-[10.5px] tabular-nums">
                            {String(gIdx + 1).padStart(2, '0')}
                          </span>
                          <span>{grp.title}</span>
                        </button>
                      )
                    })}
                  </nav>
                ) : null}
              </div>

              {form.schemaSource === 'layout' && !disabled && (onClearFormValues || onFillLayoutSamples || onResetToV4Default) ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-1.5 text-[11.5px] text-muted-foreground">
                  {onClearFormValues ? (
                    <button
                      type="button"
                      onClick={onClearFormValues}
                      className="font-medium transition-colors hover:text-primary"
                    >
                      清空
                    </button>
                  ) : null}
                  {onClearFormValues && onFillLayoutSamples ? <span className="text-border">·</span> : null}
                  {onFillLayoutSamples ? (
                    <button
                      type="button"
                      onClick={onFillLayoutSamples}
                      className="font-medium transition-colors hover:text-primary"
                    >
                      恢复原文
                    </button>
                  ) : null}
                  {(onClearFormValues || onFillLayoutSamples) && onResetToV4Default ? (
                    <span className="text-border">·</span>
                  ) : null}
                  {onResetToV4Default ? (
                    <button
                      type="button"
                      onClick={onResetToV4Default}
                      className="font-medium transition-colors hover:text-primary"
                    >
                      默认字段
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Page-specific lightweight mode switches */}
          {form.sectionCode === 'swot' ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/75 bg-muted/35 px-4 py-2.5 text-[12px]">
              <span className="font-semibold text-muted-foreground">分析框架（二选一，固定四维）</span>
              <div className="inline-flex rounded-lg bg-muted p-0.5">
                {(['SWOT', 'PEST'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    disabled={disabled}
                    className={`rounded-md px-3 py-1 text-[11.5px] font-semibold transition ${
                      (form.swotMode || 'SWOT') === m
                        ? 'bg-card text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                    onClick={() => handleSwitchSwotMode(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {form.sectionCode === 'cost' && !disabled ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/6 px-4 py-2.5 text-[12px]">
              <div className="text-foreground/90">
                {manpowerSummaryPreview && manpowerSummaryPreview.totalDays > 0 ? (
                  <span>
                    检测到人力周期评估（P42）：<strong>{manpowerSummaryPreview.totalPeople} 人</strong> ·{' '}
                    <strong>{manpowerSummaryPreview.totalDays} 人天</strong> · 人力成本{' '}
                    <strong className="text-primary">{formatYuanWan(manpowerSummaryPreview.manpowerCost).split('（')[0]}</strong>
                  </span>
                ) : (
                  <span className="text-muted-foreground">填写完「人力周期评估（P42）」后，可在此一键同步人数、人天与人力成本。</span>
                )}
              </div>
              {canSyncFromManpower && onPullManpowerIntoCost ? (
                <Button type="button" size="sm" variant="outline" className="h-7 gap-1 bg-card text-[11.5px]" onClick={onPullManpowerIntoCost}>
                  <RefreshCw className="size-3" />
                  从人力周期同步
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* ==================== Special View 1: P04 12-Dimension Standards Rating Matrix ==================== */}
          {form.sectionCode === 'standards' && form.ratings ? (
            <section className="overflow-hidden rounded-xl border border-border/80 bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/35 px-4 py-2.5">
                <h3 className="text-[13px] font-bold text-foreground">
                  产品竞争力 12 大维度定级（点击等级或对应标准单元格）
                </h3>
                <span className="text-[11px] font-medium text-muted-foreground">在排版画布双击单元格修改标准文字</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-border bg-muted/45 text-foreground/85">
                      <th className="w-28 border-r border-border px-3 py-2 font-bold">竞争力维度</th>
                      <th className="w-20 border-r border-border px-2 py-2 text-center font-bold">目标评级</th>
                      <th className="border-r border-border px-2.5 py-2 font-bold">D 级</th>
                      <th className="border-r border-border px-2.5 py-2 font-bold">C 级</th>
                      <th className="border-r border-border px-2.5 py-2 font-bold">B 级</th>
                      <th className="px-2.5 py-2 font-bold">A 级</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resolveStandardsRows(boundLayout, standardsTable).rows.map((row, index) => {
                      const current = form.ratings?.[row.dim] || row.grade || 'B'
                      const setGrade = (g: PcV4Rating) => {
                        if (disabled) return
                        onFormChange({ ...form, ratings: { ...(form.ratings || {}), [row.dim]: g } })
                      }
                      return (
                        <tr key={index} className="border-b border-border/75 last:border-b-0">
                          <td className="border-r border-border bg-muted/20 px-3 py-2 font-bold text-foreground">{row.dim}</td>
                          <td className="border-r border-border px-1.5 py-1.5 text-center">
                            <select
                              disabled={disabled}
                              aria-label={`${row.dim}评级`}
                              value={current}
                              onChange={e => setGrade(e.target.value as PcV4Rating)}
                              className="rounded-md border border-input bg-card px-1.5 py-0.5 text-[12px] font-bold text-primary outline-none focus:border-primary"
                            >
                              {V4_RATING_OPTIONS.map(opt => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          </td>
                          {(['D', 'C', 'B', 'A'] as const).map(tier => {
                            const isSelected = current === tier
                            return (
                              <td
                                key={tier}
                                onClick={() => setGrade(tier)}
                                className={`cursor-pointer border-r border-border px-2.5 py-2 text-[11.5px] leading-[1.42] transition-colors last:border-r-0 ${
                                  isSelected
                                    ? 'bg-primary/10 font-semibold text-primary ring-1 ring-inset ring-primary/40'
                                    : 'text-muted-foreground hover:bg-muted/40'
                                }`}
                              >
                                {row[tier]}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {/* ==================== Special View 2: P42 3-Module WPS Manpower Spreadsheet ==================== */}
          {form.sectionCode === 'manpower' && form.manpowerModules?.length ? (
            <section className="flex flex-col gap-4">
              {form.manpowerModules.map((mod, mIdx) => {
                const st = manpowerSummary?.stageBreakdown[mIdx]
                return (
                  <div key={mod.id} className="overflow-hidden rounded-xl border border-border/80 bg-card">
                    <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/35 px-4 py-2.5">
                      <h3 className="text-[13px] font-bold text-foreground">{mod.title}</h3>
                      {st ? (
                        <span className="text-[11.5px] font-semibold tabular-nums text-muted-foreground">
                          小计：{st.people} 人 · {st.days} 人天 · {formatYuanWan(st.cost).split('（')[0]}
                        </span>
                      ) : null}
                    </div>
                    <div className="p-3">
                      <PlanningCenterWpsTable
                        headers={mod.headers}
                        rows={mod.rows}
                        disabled={disabled}
                        compact
                        onNotice={onNotice}
                        onChange={(nh, nr) => {
                          const nextMods = form.manpowerModules!.map((m, i) =>
                            i === mIdx ? { ...m, headers: nh, rows: nr } : m,
                          )
                          onFormChange({ ...form, manpowerModules: nextMods })
                        }}
                      />
                    </div>
                  </div>
                )
              })}

              {manpowerSummary ? (
                <div className="flex flex-col gap-2.5">
                  <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-primary/25 bg-primary/6 sm:grid-cols-4">
                    <div className="flex flex-col gap-0.5 border-b border-r border-primary/15 px-4 py-3 sm:border-b-0">
                      <span className="text-[11px] font-medium text-muted-foreground">合计口径</span>
                      <span className="text-[15px] font-bold tabular-nums text-foreground">
                        ¥{MANPOWER_RATE_PER_DAY.toLocaleString()} / 人天
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5 border-b border-primary/15 px-4 py-3 sm:border-b-0 sm:border-r">
                      <span className="text-[11px] font-medium text-muted-foreground">投入人员总数</span>
                      <span className="text-[15px] font-bold tabular-nums text-foreground">
                        {manpowerSummary.totalPeople} 人
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5 border-r border-primary/15 px-4 py-3">
                      <span className="text-[11px] font-medium text-muted-foreground">总人员投入</span>
                      <span className="text-[15px] font-bold tabular-nums text-foreground">
                        {manpowerSummary.totalDays} 人天
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5 px-4 py-3">
                      <span className="text-[11px] font-medium text-muted-foreground">总人力成本</span>
                      <span className="text-[15px] font-bold tabular-nums text-primary">
                        {formatYuanWan(manpowerSummary.manpowerCost).split('（')[0]}
                      </span>
                    </div>
                  </div>
                  {!disabled && onSyncManpowerToCost ? (
                    <div className="flex justify-end">
                      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 bg-card text-[12px]" onClick={onSyncManpowerToCost}>
                        <ArrowRightLeft className="size-3.5 text-primary" />
                        同步到研发总成本 (P40) →
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* ==================== 3. Structured Semantic Zone Cards ==================== */}
          <div className="flex flex-col gap-4">
            {fieldGroups.map((grp, gIdx) => {
              const showGroupHeader = fieldGroups.length >= 2 || grp.title !== '页面正文内容'
              const compactCountInGroup = grp.entries.filter(e => e.isCompact).length
              return (
                <section
                  key={grp.id}
                  id={grp.id}
                  data-content-group={grp.id}
                  onMouseEnter={() => setActiveGroupId(grp.id)}
                  className={
                    showGroupHeader
                      ? 'scroll-mt-4 overflow-hidden rounded-xl border border-border/80 bg-card transition-colors hover:border-border'
                      : 'scroll-mt-4 flex flex-col gap-3'
                  }
                >
                  {showGroupHeader || grp.canvas ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/35 px-4 py-2.5">
                      <h2 className="flex min-w-0 items-center gap-2 text-[13.5px] font-bold text-foreground">
                        <span className="font-mono text-[12.5px] font-bold text-primary/90 tabular-nums">
                          {String(gIdx + 1).padStart(2, '0')}
                        </span>
                        <button type="button" className="flex min-w-0 items-center gap-2 text-left" aria-expanded={(expandedGroup || fieldGroups[0]?.id) === grp.id} onClick={() => setExpandedGroup((expandedGroup || fieldGroups[0]?.id) === grp.id ? '__none__' : grp.id)}>
                          <ChevronDown className={'size-3.5 shrink-0 transition-transform ' + ((expandedGroup || fieldGroups[0]?.id) === grp.id ? '' : '-rotate-90')} />
                          <span className="break-words">{grp.title}</span>
                        </button>
                      </h2>
                      <div className="flex flex-wrap items-center justify-end gap-2 text-[11px]">
                        <span className="text-muted-foreground">{grp.canvas ? grp.canvas.elements.filter(e => !e.hidden).length + ' 个元素' : grp.entries.length + ' 项'}</span>
                        {grp.canvas ? <button type="button" className="inline-flex items-center gap-1 text-primary" onClick={() => { setExpandedGroup(grp.id); onLocateElements?.(grp.canvas!.keys) }}><Crosshair className="size-3" />定位画布</button> : null}
                        {!disabled && grp.canvas ? <>
                          <button type="button" className="text-muted-foreground hover:text-primary" onClick={() => onFormChange({ ...form, fields: form.fields.map(field => grp.entries.some(e => e.field.id === field.id) && field.format !== 'image' ? { ...field, text: '', preserveEmptyItems: field.format === 'points' || field.preserveEmptyItems, items: field.items?.map(item => ({ ...item, title: '', metric: '', desc: '' })), tags: [], rows: field.rows?.map(row => row.map(() => '')) } : field) })}>清空文字</button>
                          <button type="button" className="text-destructive" onClick={() => onElementAction?.({ type: 'remove', key: 'group:' + grp.id, label: grp.title, keys: grp.canvas!.keys })}>删除整组</button>
                        </> : null}
                      </div>
                    </div>
                  ) : null}

                  <div className={(!showGroupHeader && !grp.canvas) || (expandedGroup || fieldGroups[0]?.id) === grp.id ? "grid grid-cols-1 gap-x-4 gap-y-4 p-4 sm:grid-cols-2" : "hidden"}>
                    {grp.entries.map(({ field, fIdx, isCompact }) => {
                      const paraLines = (field.text || '').split('\n').length
                      const paraRows = (field.text || '').length > 72 || paraLines > 2 ? Math.min(6, Math.max(3, paraLines)) : 2
                      const spanFull = !isCompact || compactCountInGroup < 2
                      return (
                        <div
                          key={field.id}
                          className={`group/fld flex flex-col gap-1.5 ${spanFull ? 'sm:col-span-2' : 'sm:col-span-1'}`}
                        >
                          {/* Clean 1-line field label + hover-only quiet actions */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-1">
                              <input
                                type="text"
                                disabled={disabled}
                                value={field.label}
                                onChange={e => updateField(field.id, f => ({ ...f, label: e.target.value }))}
                                aria-label="字段标题"
                                className="-ml-1 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[12.5px] font-medium text-muted-foreground outline-none transition hover:border-border/80 hover:bg-muted/40 focus:border-primary focus:bg-card focus:text-foreground"
                              />
                              {field.required ? <span className="shrink-0 text-[10px] font-bold text-primary">*</span> : null}
                            </div>

                            {!disabled ? (
                              <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover/fld:opacity-100 group-focus-within/fld:opacity-100">
                                <select
                                  aria-label={`切换「${field.label}」格式`}
                                  value={field.format}
                                  onChange={e =>
                                    updateField(field.id, f => convertV4FieldFormat(f, e.target.value as PcV4FieldFormat))
                                  }
                                  className="h-5 cursor-pointer rounded border border-border/80 bg-muted/45 px-1 text-[10.5px] font-medium text-muted-foreground outline-none transition hover:border-primary hover:text-primary focus:border-primary focus:text-primary"
                                >
                                  {FORMAT_LIST.map(fmt => (
                                    <option key={fmt} value={fmt}>
                                      {V4_FIELD_FORMAT_LABELS[fmt]}
                                    </option>
                                  ))}
                                </select>
                                {fIdx > 0 ? (
                                  <button
                                    type="button"
                                    title="上移字段"
                                    aria-label={`上移字段：${field.label}`}
                                    className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                                    onClick={() => moveActiveField(fIdx, -1)}
                                  >
                                    <ArrowUp className="size-3" />
                                  </button>
                                ) : null}
                                {fIdx < activeFields.length - 1 ? (
                                  <button
                                    type="button"
                                    title="下移字段"
                                    aria-label={`下移字段：${field.label}`}
                                    className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                                    onClick={() => moveActiveField(fIdx, 1)}
                                  >
                                    <ArrowDown className="size-3" />
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  title="删减此字段（可随时恢复）"
                                  aria-label={`删除字段：${field.label}`}
                                  className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  onClick={() => updateField(field.id, f => ({ ...f, deleted: true }))}
                                >
                                  <Trash2 className="size-3" />
                                </button>
                              </div>
                            ) : null}
                          </div>

                          {/* Field Control */}
                          <div className="min-w-0">
                            {/* Format 1: Paragraph */}
                            {field.format === 'paragraph' ? (
                              isCompact ? (
                                <input
                                  type="text"
                                  disabled={disabled}
                                  value={field.text || ''}
                                  placeholder={field.placeholder || field.hint || `请输入「${field.label}」…`}
                                  onChange={e => updateField(field.id, f => ({ ...f, text: e.target.value }))}
                                  className="h-10 w-full rounded-lg border border-input bg-card px-3.5 text-[13px] text-foreground outline-none transition placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/15"
                                />
                              ) : (
                                <textarea
                                  rows={paraRows}
                                  disabled={disabled}
                                  value={field.text || ''}
                                  placeholder={field.placeholder || field.hint || `请输入「${field.label}」内容…`}
                                  onChange={e => updateField(field.id, f => ({ ...f, text: e.target.value }))}
                                  className="w-full resize-y rounded-lg border border-input bg-card px-3.5 py-2.5 text-[13px] leading-[1.6] text-foreground outline-none transition placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/15"
                                />
                              )
                            ) : null}

                          {/* Format 2: Points list (Policy summary / SWOT-PEST bullets / Compact horizontal .mini-item rows) */}
                          {field.format === 'points' ? (() => {
                            const isPolicySummaryField = field.label.includes('政策概述')
                            const isBulletListField =
                              !isPolicySummaryField &&
                              (field.label.includes('要点列表') ||
                                (form.sectionCode === 'swot' && (field.items || []).every(it => !it.metric && !it.desc)))
                            const curItems = field.items || []

                            if (isPolicySummaryField) {
                              const isSingleMode = curItems.length <= 1
                              return (
                                <div className="flex flex-col gap-2">
                                  {!disabled ? (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px]">
                                      <span className="text-muted-foreground">
                                        模式：<strong className="text-foreground">{isSingleMode ? '单段总结' : `多段总结（${curItems.length} 段）`}</strong>
                                      </span>
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          className={`rounded px-2 py-0.5 font-semibold transition ${
                                            isSingleMode
                                              ? 'bg-primary text-primary-foreground'
                                              : 'bg-card text-muted-foreground hover:text-foreground'
                                          }`}
                                          onClick={() => {
                                            if (curItems.length <= 1) return
                                            const mergedDesc = curItems
                                              .map(it => [it.title?.trim(), it.desc?.trim()].filter(Boolean).join('：'))
                                              .filter(Boolean)
                                              .join('\n')
                                            updateField(field.id, f => ({
                                              ...f,
                                              items: [{ id: curItems[0]?.id || 'pol_1', title: '', metric: '', desc: mergedDesc }],
                                            }))
                                          }}
                                        >
                                          单段总结
                                        </button>
                                        <button
                                          type="button"
                                          className={`rounded px-2 py-0.5 font-semibold transition ${
                                            !isSingleMode
                                              ? 'bg-primary text-primary-foreground'
                                              : 'bg-card text-muted-foreground hover:text-foreground'
                                          }`}
                                          onClick={() => {
                                            if (curItems.length >= 2) return
                                            updateField(field.id, f => ({
                                              ...f,
                                              items: [
                                                ...(f.items?.length ? f.items : [{ id: 'pol_1', title: '', metric: '', desc: '' }]),
                                                { id: `pol_${Date.now().toString(36)}`, title: '', metric: '', desc: '' },
                                              ],
                                            }))
                                          }}
                                        >
                                          多段总结
                                        </button>
                                      </div>
                                    </div>
                                  ) : null}

                                  {curItems.map((item, idx) => (
                                    <div key={item.id || idx} className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-background/60 p-2.5">
                                      <div className="flex items-center gap-1.5">
                                        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-bold text-primary">
                                          {isSingleMode ? '总结' : `第 ${idx + 1} 段`}
                                        </span>
                                        <input
                                          type="text"
                                          disabled={disabled}
                                          value={item.title}
                                          placeholder={isSingleMode ? '要点小标题（单段总结可留空）' : '本段小标题（如：加大安全投入）'}
                                          onChange={e =>
                                            updateField(field.id, f => ({
                                              ...f,
                                              items: (f.items || []).map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)),
                                            }))
                                          }
                                          className="h-7 min-w-0 flex-1 rounded-[6px] border border-border bg-background px-2 text-[12px] font-semibold text-foreground outline-none focus:border-primary"
                                        />
                                        {!disabled && curItems.length > 1 ? (
                                          <button
                                            type="button"
                                            aria-label={`删除第 ${idx + 1} 段总结`}
                                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                            onClick={() =>
                                              updateField(field.id, f => ({
                                                ...f,
                                                items: (f.items || []).filter((_, i) => i !== idx),
                                              }))
                                            }
                                          >
                                            <Trash2 className="size-3.5" />
                                          </button>
                                        ) : null}
                                      </div>
                                      <textarea
                                        rows={isSingleMode ? 4 : 2}
                                        disabled={disabled}
                                        value={item.desc}
                                        placeholder="输入政策核心要求与落地概述…"
                                        onChange={e =>
                                          updateField(field.id, f => ({
                                            ...f,
                                            items: (f.items || []).map((it, i) => (i === idx ? { ...it, desc: e.target.value } : it)),
                                          }))
                                        }
                                        className="w-full resize-y rounded-[6px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] leading-relaxed text-foreground outline-none focus:border-primary"
                                      />
                                    </div>
                                  ))}

                                  {!disabled ? (
                                    <div>
                                      <button
                                        type="button"
                                        className="inline-flex h-[26px] items-center gap-1 rounded-[5px] px-2 text-[11.5px] font-semibold text-primary transition hover:bg-primary/10"
                                        onClick={() =>
                                          updateField(field.id, f => ({
                                            ...f,
                                            items: [
                                              ...(f.items || []),
                                              { id: `pol_${Date.now().toString(36)}`, title: '', metric: '', desc: '' },
                                            ],
                                          }))
                                        }
                                      >
                                        <Plus className="size-3.5" />
                                        添加一段总结
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              )
                            }

                            if (isBulletListField) {
                              return (
                                <div className="flex flex-col gap-1.5">
                                  {curItems.map((item, idx) => (
                                    <div key={item.id || idx} className="flex items-start gap-1.5">
                                      <span className="mt-2 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10.5px] font-bold text-primary">
                                        {idx + 1}
                                      </span>
                                      <textarea
                                        rows={1}
                                        disabled={disabled}
                                        value={item.title || item.desc}
                                        placeholder={`输入第 ${idx + 1} 条要点…`}
                                        onChange={e =>
                                          updateField(field.id, f => ({
                                            ...f,
                                            items: (f.items || []).map((it, i) =>
                                              i === idx ? { ...it, title: e.target.value, desc: '' } : it,
                                            ),
                                          }))
                                        }
                                        className="min-h-[34px] min-w-0 flex-1 resize-y rounded-[6px] border border-border bg-background px-2.5 py-1.5 text-[12.5px] leading-relaxed text-foreground outline-none focus:border-primary"
                                      />
                                      {!disabled ? (
                                        <button
                                          type="button"
                                          aria-label={`删除第 ${idx + 1} 条要点`}
                                          disabled={curItems.length <= 1}
                                          className="mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground/75 transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                                          onClick={() =>
                                            updateField(field.id, f => ({
                                              ...f,
                                              items: (f.items || []).filter((_, i) => i !== idx),
                                            }))
                                          }
                                        >
                                          <Trash2 className="size-3.5" />
                                        </button>
                                      ) : null}
                                    </div>
                                  ))}
                                  {!disabled ? (
                                    <div>
                                      <button
                                        type="button"
                                        className="inline-flex h-[26px] items-center gap-1 rounded-[5px] px-2 text-[11.5px] font-semibold text-primary transition hover:bg-primary/10"
                                        onClick={() =>
                                          updateField(field.id, f => ({
                                            ...f,
                                            items: [
                                              ...(f.items || []),
                                              { id: `pt_${Date.now().toString(36)}`, title: '', metric: '', desc: '' },
                                            ],
                                          }))
                                        }
                                      >
                                        <Plus className="size-3.5" />
                                        新增一条要点
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                              )
                            }

                            return (
                            <div className="flex flex-col gap-1.5">
                              {curItems.map((item, idx) => (
                                <div
                                  key={item.id || idx}
                                  className="grid grid-cols-1 items-center gap-1.5 sm:grid-cols-[150px_98px_minmax(0,1fr)_24px]"
                                >
                                  <input
                                    type="text"
                                    disabled={disabled}
                                    value={item.title}
                                    placeholder="标题"
                                    onChange={e =>
                                      updateField(field.id, f => ({
                                        ...f,
                                        items: (f.items || []).map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)),
                                      }))
                                    }
                                    className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-[12.5px] font-semibold text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                                  />
                                  <input
                                    type="text"
                                    disabled={disabled}
                                    value={item.metric || ''}
                                    placeholder="指标"
                                    onChange={e =>
                                      updateField(field.id, f => ({
                                        ...f,
                                        items: (f.items || []).map((it, i) => (i === idx ? { ...it, metric: e.target.value } : it)),
                                      }))
                                    }
                                    className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-[12.5px] font-semibold text-primary outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                                  />
                                  <input
                                    type="text"
                                    disabled={disabled}
                                    value={item.desc}
                                    placeholder="详细说明…"
                                    onChange={e =>
                                      updateField(field.id, f => ({
                                        ...f,
                                        items: (f.items || []).map((it, i) => (i === idx ? { ...it, desc: e.target.value } : it)),
                                      }))
                                    }
                                    className="w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-[12.5px] text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                                  />
                                  {!disabled ? (
                                    <button
                                      type="button"
                                      aria-label="删除要点"
                                      disabled={(field.items?.length || 0) <= 1}
                                      className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground/70 transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                                      onClick={() =>
                                        updateField(field.id, f => ({
                                          ...f,
                                          items: (f.items || []).filter((_, i) => i !== idx),
                                        }))
                                      }
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  ) : null}
                                </div>
                              ))}
                              {!disabled ? (
                                <div>
                                  <button
                                    type="button"
                                    className="inline-flex h-[25px] items-center gap-1 rounded-[5px] px-1.5 text-[11.5px] font-semibold text-muted-foreground transition hover:bg-primary/10 hover:text-primary"
                                    onClick={() =>
                                      updateField(field.id, f => ({
                                        ...f,
                                        items: [
                                          ...(f.items || []),
                                          { id: `pt_${Date.now().toString(36)}`, title: '', metric: '', desc: '' },
                                        ],
                                      }))
                                    }
                                  >
                                    <Plus className="size-3" />
                                    添加一条
                                  </button>
                                </div>
                              ) : null}
                            </div>
                            )
                          })() : null}

                          {/* Format 3: WPS-style table */}
                          {field.format === 'table' ? (
                            <PlanningCenterWpsTable
                              headers={field.headers?.length ? field.headers : ['名称', '指标', '说明']}
                              rows={field.rows?.length ? field.rows : [['', '', '']]}
                              disabled={disabled}
                              editableHeaders={form.sectionCode !== 'cost'}
                              onNotice={onNotice}
                              onChange={(nh, nr) => updateField(field.id, f => ({ ...f, headers: nh, rows: nr }))}
                            />
                          ) : null}

                          {/* Format 4: Tags strip */}
                          {field.format === 'tags' ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(field.tags || []).map((tag, ti) => (
                                <span
                                  key={`${tag}_${ti}`}
                                  className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-[12px] font-medium text-foreground/85"
                                >
                                  {tag}
                                  {!disabled ? (
                                    <button
                                      type="button"
                                      aria-label={`移除标签 ${tag}`}
                                      className="text-muted-foreground hover:text-destructive"
                                      onClick={() =>
                                        updateField(field.id, f => ({
                                          ...f,
                                          tags: (f.tags || []).filter((_, i) => i !== ti),
                                        }))
                                      }
                                    >
                                      <X className="size-3" />
                                    </button>
                                  ) : null}
                                </span>
                              ))}
                              {!disabled ? (
                                <input
                                  type="text"
                                  value={tagDrafts[field.id] || ''}
                                  placeholder="+ 新标签(回车)"
                                  onChange={e => setTagDrafts(prev => ({ ...prev, [field.id]: e.target.value }))}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
                                      e.preventDefault()
                                      const val = (tagDrafts[field.id] || '').trim().replace(/[,，]+$/, '')
                                      if (val) {
                                        updateField(field.id, f => ({ ...f, tags: [...(f.tags || []), val] }))
                                        setTagDrafts(prev => ({ ...prev, [field.id]: '' }))
                                      }
                                    }
                                  }}
                                  className="w-[140px] rounded-[6px] border border-border bg-background px-2.5 py-1 text-[12px] outline-none placeholder:text-muted-foreground/55 focus:border-primary"
                                />
                              ) : null}
                            </div>
                          ) : null}

                          {/* Format 5: Image upload slot (Variant A Luminous Dropzone) */}
                          {field.format === 'image' ? (
                            field.image?.url ? (
                              <div className="flex flex-wrap items-center gap-3.5 rounded-xl border border-dashed border-border bg-muted/25 p-3.5">
                                <img
                                  src={field.image.url}
                                  alt={field.image.filename || field.label}
                                  className="h-16 w-28 rounded-lg border border-border bg-card object-contain"
                                />
                                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                  <span className="truncate text-[12.5px] font-semibold text-foreground">{field.image.filename || '已上传配图'}</span>
                                  <input
                                    type="text"
                                    disabled={disabled}
                                    value={field.image.caption || ''}
                                    placeholder="图片说明文字（可选）"
                                    onChange={e =>
                                      updateField(field.id, f => ({
                                        ...f,
                                        image: { ...(f.image || {}), caption: e.target.value },
                                      }))
                                    }
                                    className="h-8 rounded-lg border border-input bg-card px-2.5 text-[12px] text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                                  />
                                  {!disabled ? (
                                    <div className="flex items-center gap-1.5">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 bg-card text-[11.5px]"
                                        disabled={uploadingFieldId === field.id}
                                        onClick={() => triggerUploadForField(field.id)}
                                      >
                                        更换图片
                                      </Button>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 text-[11.5px] text-muted-foreground hover:text-destructive"
                                        onClick={() => updateField(field.id, f => ({ ...f, image: {} }))}
                                      >
                                        移除图片
                                      </Button>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-border bg-muted/25 px-5 py-6 text-center transition-colors hover:border-primary/45">
                                <div className="inline-flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary">
                                  <CloudUpload className="size-4.5" />
                                </div>
                                <p className="max-w-md text-[12px] leading-relaxed text-muted-foreground">
                                  当前沿用版式预置配图位，点击上传本项目真实截图或产品实拍图替换
                                </p>
                                {!disabled ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 gap-1.5 rounded-lg bg-card px-3.5 text-[12px] font-medium shadow-2xs"
                                    disabled={uploadingFieldId === field.id}
                                    onClick={() => triggerUploadForField(field.id)}
                                  >
                                    <ImagePlus className="size-3.5 text-primary" />
                                    {uploadingFieldId === field.id ? '上传中…' : '上传图片'}
                                  </Button>
                                ) : null}
                              </div>
                            )
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                  {grp.canvas ? <PlanningCenterElementControls
                    elements={grp.canvas.elements.filter(element => !grp.entries.some(({ field }) => resolveCanvasFieldKey(field, contentModel, boundLayout) === element.key))}
                    contentModel={contentModel}
                    disabled={disabled}
                    onAction={onElementAction}
                    onLocate={onLocateElements}
                    onEdit={onEditElement}
                  /> : null}
                </div>
              </section>
            )
          })}
          </div>

          {Object.entries(contentModel.elementRemovals || {}).filter(([, entry]) => entry.layoutId === boundLayout?.id).length ? <section aria-label="已移除元素" className="rounded-xl border border-dashed border-border bg-muted/25 p-4">
            <h2 className="mb-2 text-xs font-semibold text-muted-foreground">已移除 · 可恢复</h2>
            {Object.entries(contentModel.elementRemovals || {}).filter(([, entry]) => entry.layoutId === boundLayout?.id).map(([key, entry]) => <div key={key} className="flex items-center justify-between gap-3 py-1.5 text-xs">
              <span className="text-foreground">{entry.label} · {entry.keys.length + entry.freeItems.length} 个元素</span>
              {!disabled ? <button type="button" className="inline-flex items-center gap-1 text-primary" onClick={() => onElementAction?.({ type: 'restore', key })}><RotateCcw className="size-3" />恢复整组</button> : null}
            </div>)}
          </section> : null}

          {/* 4. Quiet Inline Add-Field Bar + Readiness Status Line (Variant A Footer) */}
          <footer className="flex flex-col gap-3 border-t border-border/60 pt-4">
            {!disabled ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11.5px] font-medium text-muted-foreground">添加字段</span>
                  {FORMAT_LIST.map(fmt => (
                    <button
                      key={fmt}
                      type="button"
                      className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-border/80 bg-card px-2.5 text-[11.5px] font-medium text-foreground/80 transition-colors hover:border-primary/45 hover:bg-primary/6 hover:text-primary"
                      onClick={() => addCustomField(fmt)}
                    >
                      + {V4_FIELD_FORMAT_LABELS[fmt]}
                    </button>
                  ))}
                </div>

                {deletedFields.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <span>已删字段：</span>
                    {deletedFields.map(df => (
                      <button
                        key={df.id}
                        type="button"
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-semibold text-foreground/85 hover:border-primary hover:text-primary"
                        onClick={() => updateField(df.id, f => ({ ...f, deleted: false }))}
                      >
                        <RotateCcw className="size-2.5" />
                        恢复「{df.label}」
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="size-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      overflowAdvice.level === 'overflow'
                        ? 'var(--status-warning-fg)'
                        : 'var(--primary)',
                  }}
                />
                <span>
                  {eligibleCount > 0
                    ? `符合当前结构的候选版式 ${eligibleCount} 套 · ${overflowAdvice.message}`
                    : '当前字段组合较独特 · 点击「一键排版」将自动拼装保底弹性版式（零漏项）'}
                </span>
              </div>
              {overflowAdvice.suggestSplit && !disabled && onSplitSection ? (
                <Button type="button" size="sm" variant="outline" className="h-7 gap-1 bg-card text-[11.5px]" onClick={onSplitSection}>
                  <Split className="size-3" />
                  一键拆为续页
                </Button>
              ) : null}
            </div>
          </footer>
        </div>
      </div>
      {preview ? <aside aria-label="内容填写实时预览" className="min-w-0 rounded-xl border border-border bg-card p-3 @[1180px]:sticky @[1180px]:top-0">
        <div className="mb-3 flex items-center justify-between text-xs"><span className="font-semibold text-foreground">16:9 实时预览</span><span className="text-muted-foreground">与画布同步</span></div>
        <PlanningCenterContentPreview selectedKeys={previewSelection}>{preview}</PlanningCenterContentPreview>
        <p className="mt-3 text-center text-xs text-muted-foreground">点击「定位画布」查看对应元素；排版画布中可调整图标与样式。</p>
      </aside> : null}
      </div>
    </div>
  )
}
