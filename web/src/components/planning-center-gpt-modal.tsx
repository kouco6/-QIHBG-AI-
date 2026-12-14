import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  FileUp,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@capability-ui/dialog'
import type { PcStyleLayout } from '@/lib/planning-center'
import {
  buildGptPromptForSelectedPages,
  buildGptPromptForV4Form,
  parseAndApplyGptJson,
  parseBatchGptJson,
  type GptBatchApplyPageResult,
  type GptBatchPageSpec,
  type PcV4PageForm,
} from '@/lib/planning-center-v4-content'

export type GptModalMode = 'single' | 'batch'
export type ExternalContentFocus = 'prompt' | 'import'
type ScopeTab = 'all' | 'single' | 'custom'
type BatchPreset = 'all' | 'body' | 'unfilled' | 'custom'

export interface PlanningCenterGptModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly initialMode?: GptModalMode
  readonly initialFocus?: ExternalContentFocus
  readonly projectName: string
  readonly currentSectionId?: string | null
  readonly sectionTitle: string
  readonly sectionGuidance: string
  readonly form: PcV4PageForm | null
  readonly boundLayout?: PcStyleLayout | null
  readonly batchPages?: readonly GptBatchPageSpec[]
  readonly onApplyForm?: (nextForm: PcV4PageForm, summaryMsg: string) => void
  readonly onApplyBatchForms?: (results: GptBatchApplyPageResult[], summaryMsg: string) => Promise<void> | void
}

/**
 * 外部模型内容面板（Scheme A · State E · macOS 双栏主从分屏）：
 * - 左栏「① 提取与复制指令」：macOS 分段切换（全稿 / 当前页 / 自定义）、按章节分组可搜索勾选清单、可折叠背景资料、默认折叠的指令原文预览与一键复制
 * - 右栏「② 导入 JSON 内容」：支持直接粘贴或拖入/上传 .json 文件，展示实时匹配与覆盖摘要
 * - 模型无关通用指令（不直接调用外部模型 API）
 * - 仅校验明显 JSON 语法与字段对应错误，彻底不提示字数超限、容量预警或排版评分
 * - 多页导入如实标明「多页逐页保存」，不把逐页保存伪装成整批原子事务
 */
export function PlanningCenterGptModal({
  open,
  onOpenChange,
  initialMode = 'batch',
  initialFocus = 'prompt',
  projectName,
  currentSectionId = null,
  sectionTitle,
  sectionGuidance,
  form,
  boundLayout = null,
  batchPages = [],
  onApplyForm,
  onApplyBatchForms,
}: PlanningCenterGptModalProps) {
  const [scopeTab, setScopeTab] = useState<ScopeTab>(initialMode === 'single' ? 'single' : 'all')
  const [activePreset, setActivePreset] = useState<BatchPreset>('all')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pageQuery, setPageQuery] = useState('')
  const [bgExpanded, setBgExpanded] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [rawDraft, setRawDraft] = useState('')
  const [jsonInput, setJsonInput] = useState('')
  const [uploadedFileName, setUploadedFileName] = useState('')
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [applyingBatch, setApplyingBatch] = useState(false)
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set())
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const importTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  const canSingle = Boolean(form && onApplyForm)
  const canBatch = batchPages.length > 0 && Boolean(onApplyBatchForms)

  useEffect(() => {
    if (!open) return
    if (initialMode === 'single' && canSingle) {
      setScopeTab('single')
    } else if (canBatch) {
      setScopeTab('all')
    } else {
      setScopeTab('single')
    }
    setActivePreset('all')
    setPickerOpen(false)
    setPageQuery('')
    setBgExpanded(false)
    setPreviewOpen(false)
    setIsDraggingFile(false)
    setError('')
    setCopied(false)
    setUploadedFileName('')
    setExcludedIds(new Set())
    if (initialFocus === 'import') {
      requestAnimationFrame(() => importTextareaRef.current?.focus())
    }
  }, [open, initialMode, initialFocus, canSingle, canBatch])

  const effectiveMode: GptModalMode = scopeTab === 'single' && canSingle ? 'single' : 'batch'

  const selectedBatchPages = useMemo(
    () => (scopeTab === 'all' ? [...batchPages] : batchPages.filter(p => !excludedIds.has(p.sectionId))),
    [batchPages, excludedIds, scopeTab],
  )

  const bodyOnlyCount = useMemo(
    () => batchPages.filter(p => !p.isFramePage).length,
    [batchPages],
  )
  const unfilledCount = useMemo(
    () => batchPages.filter(p => !p.filled).length,
    [batchPages],
  )

  const filteredChapterGroups = useMemo(() => {
    const q = pageQuery.trim().toLowerCase()
    const matched = batchPages.filter(p => {
      if (!q) return true
      const no = String(p.pageNo).padStart(2, '0')
      return (
        no.includes(q) ||
        String(p.pageNo).includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.chapter.toLowerCase().includes(q)
      )
    })
    const groups: Array<{ chapter: string; pages: GptBatchPageSpec[] }> = []
    const byChapter = new Map<string, { chapter: string; pages: GptBatchPageSpec[] }>()
    for (const p of matched) {
      const key = p.chapter || '其他页面'
      let group = byChapter.get(key)
      if (!group) {
        group = { chapter: key, pages: [] }
        byChapter.set(key, group)
        groups.push(group)
      }
      group.pages.push(p)
    }
    return groups
  }, [batchPages, pageQuery])

  const promptText = useMemo(() => {
    if (effectiveMode === 'batch') {
      return buildGptPromptForSelectedPages(projectName, selectedBatchPages, rawDraft)
    }
    if (!form) return ''
    return buildGptPromptForV4Form(projectName, sectionTitle, sectionGuidance, form, rawDraft, boundLayout)
  }, [effectiveMode, projectName, selectedBatchPages, rawDraft, form, sectionTitle, sectionGuidance, boundLayout])

  const liveSingleParse = useMemo(() => {
    if (effectiveMode !== 'single' || !form || !jsonInput.trim()) return null
    return parseAndApplyGptJson(form, jsonInput, boundLayout)
  }, [effectiveMode, form, jsonInput, boundLayout])

  const liveBatchParse = useMemo(() => {
    if (effectiveMode !== 'batch' || !jsonInput.trim()) return null
    return parseBatchGptJson(selectedBatchPages, jsonInput)
  }, [effectiveMode, selectedBatchPages, jsonInput])

  const batchCoverageSummary = useMemo(() => {
    if (!liveBatchParse?.ok) return null
    const filledSet = new Set(selectedBatchPages.filter(p => p.filled).map(p => p.sectionId))
    let overwriteCount = 0
    let freshCount = 0
    for (const item of liveBatchParse.results) {
      if (filledSet.has(item.sectionId)) overwriteCount += 1
      else freshCount += 1
    }
    return {
      matchedPages: liveBatchParse.results.length,
      totalFields: liveBatchParse.totalFields,
      freshCount,
      overwriteCount,
    }
  }, [liveBatchParse, selectedBatchPages])

  const toggleBatchPage = (sectionId: string) => {
    setScopeTab('custom')
    setActivePreset('custom')
    setExcludedIds(prev => {
      const next = new Set(prev)
      if (next.has(sectionId)) next.delete(sectionId)
      else next.add(sectionId)
      return next
    })
  }

  const toggleChapterSelection = (pages: readonly GptBatchPageSpec[]) => {
    setScopeTab('custom')
    setActivePreset('custom')
    const allSelected = pages.every(p => scopeTab === 'all' || !excludedIds.has(p.sectionId))
    setExcludedIds(prev => {
      const next = new Set(prev)
      for (const p of pages) {
        if (allSelected) next.add(p.sectionId)
        else next.delete(p.sectionId)
      }
      return next
    })
  }

  const selectVisiblePages = (selectAll: boolean) => {
    setScopeTab('custom')
    setActivePreset(selectAll && !pageQuery.trim() ? 'all' : 'custom')
    const visibleIds = filteredChapterGroups.flatMap(g => g.pages.map(p => p.sectionId))
    setExcludedIds(prev => {
      const next = new Set(prev)
      for (const id of visibleIds) {
        if (selectAll) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  const applyBatchPreset = (preset: 'all' | 'body' | 'unfilled') => {
    setActivePreset(preset)
    setError('')
    if (preset === 'all') {
      setScopeTab('all')
      setExcludedIds(new Set())
      return
    }
    setScopeTab('custom')
    if (preset === 'body') {
      setExcludedIds(new Set(batchPages.filter(p => p.isFramePage).map(p => p.sectionId)))
      return
    }
    setExcludedIds(new Set(batchPages.filter(p => p.filled).map(p => p.sectionId)))
  }

  const handleCopyPrompt = async () => {
    if (!promptText.trim()) return
    try {
      await navigator.clipboard.writeText(promptText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('浏览器未授予剪贴板权限，请点击「预览原文」后手动全选复制指令内容。')
    }
  }

  const handleUploadJsonFile = async (file: File) => {
    setError('')
    try {
      const text = await file.text()
      setJsonInput(text)
      setUploadedFileName(file.name)
    } catch {
      setError('读取 JSON 文件失败，请确认文件为 UTF-8 编码的文本或 JSON 文件。')
    }
  }

  const handleApplyJson = async () => {
    setError('')
    if (effectiveMode === 'single') {
      if (!form || !onApplyForm) return
      const res = parseAndApplyGptJson(form, jsonInput, boundLayout)
      if (!res.ok) {
        setError(res.error)
        return
      }
      onApplyForm(res.nextForm, `已导入并更新当前页 ${res.appliedCount} 个字段：${res.appliedLabels.join('、')}`)
      setJsonInput('')
      setUploadedFileName('')
      onOpenChange(false)
      return
    }

    if (!onApplyBatchForms) return
    const res = parseBatchGptJson(selectedBatchPages, jsonInput)
    if (!res.ok) {
      setError(res.error)
      return
    }
    setApplyingBatch(true)
    try {
      await onApplyBatchForms(
        res.results,
        `已按所选范围依次导入并保存 ${res.results.length} 页（共 ${res.totalFields} 个字段）。`,
      )
      setJsonInput('')
      setUploadedFileName('')
      onOpenChange(false)
    } catch (e) {
      setError(`导入保存失败：${(e as Error).message}`)
    } finally {
      setApplyingBatch(false)
    }
  }

  const liveTechError =
    error ||
    (effectiveMode === 'single' && liveSingleParse && !liveSingleParse.ok ? liveSingleParse.error : '') ||
    (effectiveMode === 'batch' && liveBatchParse && !liveBatchParse.ok ? liveBatchParse.error : '')

  const readyPageCount = effectiveMode === 'batch' ? selectedBatchPages.length : 1
  const canCopyPrompt = Boolean(promptText.trim()) && (effectiveMode === 'single' || selectedBatchPages.length > 0)
  const showCompactBgBar = effectiveMode === 'batch' && pickerOpen && !bgExpanded

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="w-[min(95vw,940px)] max-w-none! gap-0 overflow-hidden rounded-2xl border border-border bg-card p-0 shadow-2xl"
        aria-label="生成内容指令与导入内容"
      >
        {/* 顶部单行极简标题栏 */}
        <div className="flex items-center justify-between gap-4 border-b border-border bg-card px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Sparkles className="size-4" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold tracking-tight text-foreground">
                生成内容指令与导入内容
              </DialogTitle>
              <DialogDescription className="mt-0.5 truncate text-xs text-muted-foreground">
                提取已选页面的固定版式文字架构，交由外部大模型（如 GPT、DeepSeek、WorkBuddy）生成 JSON 后导入保存（不直接调用外部模型 API）
              </DialogDescription>
            </div>
          </div>
          <DialogClose asChild>
            <button
              type="button"
              aria-label="关闭弹窗"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/65 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" />
            </button>
          </DialogClose>
        </div>

        {/* 主体：macOS 左右双栏主从分屏 */}
        <div className="grid max-h-[min(74vh,640px)] grid-cols-1 divide-y divide-border overflow-y-auto lg:grid-cols-12 lg:divide-x lg:divide-y-0 lg:overflow-hidden">
          {/* 左栏：① 提取与复制指令 */}
          <section className="flex min-h-0 flex-col gap-3 bg-muted/25 p-4 lg:col-span-5 lg:overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                  1
                </span>
                <span className="text-xs font-semibold text-foreground">提取与复制指令</span>
              </div>
              <span className="text-[11px] text-muted-foreground">仅文字与表格字段</span>
            </div>

            {/* macOS Segmented Control 范围切换 */}
            <div
              role="tablist"
              aria-label="页面范围模式"
              className="grid auto-cols-fr grid-flow-col rounded-lg bg-muted/75 p-0.5 text-xs"
            >
              {canBatch ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeTab === 'all'}
                  className={`rounded-md px-2 py-1.5 font-medium transition-all duration-150 ${
                    scopeTab === 'all'
                      ? 'bg-card font-semibold text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  onClick={() => {
                    setScopeTab('all')
                    setActivePreset('all')
                    setExcludedIds(new Set())
                    setError('')
                  }}
                >
                  全稿 {batchPages.length}页
                </button>
              ) : null}
              {canSingle ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeTab === 'single'}
                  className={`rounded-md px-2 py-1.5 font-medium transition-all duration-150 ${
                    scopeTab === 'single'
                      ? 'bg-card font-semibold text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  onClick={() => {
                    setScopeTab('single')
                    setError('')
                  }}
                >
                  当前页
                </button>
              ) : null}
              {canBatch ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeTab === 'custom'}
                  className={`rounded-md px-2 py-1.5 font-medium transition-all duration-150 ${
                    scopeTab === 'custom'
                      ? 'bg-card font-semibold text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                  onClick={() => {
                    setScopeTab('custom')
                    setPickerOpen(true)
                    setError('')
                  }}
                >
                  自定义
                </button>
              ) : null}
            </div>

            {/* 页面范围控制区 */}
            {effectiveMode === 'batch' ? (
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => applyBatchPreset('all')}
                      className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition-colors ${
                        activePreset === 'all' && excludedIds.size === 0
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      全部
                    </button>
                    <button
                      type="button"
                      onClick={() => applyBatchPreset('body')}
                      title={`仅正文页 (${bodyOnlyCount})`}
                      className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition-colors ${
                        activePreset === 'body'
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      仅正文
                    </button>
                    <button
                      type="button"
                      onClick={() => applyBatchPreset('unfilled')}
                      title={`仅未填页 (${unfilledCount})`}
                      className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium transition-colors ${
                        activePreset === 'unfilled'
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-card text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      仅未填
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-expanded={pickerOpen}
                    onClick={() => setPickerOpen(v => !v)}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary tabular-nums transition-opacity hover:opacity-80"
                  >
                    <span>已选 {selectedBatchPages.length} 页 · {pickerOpen ? '收起' : '筛选列表'}</span>
                    {pickerOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  </button>
                </div>

                {/* macOS 按章节分组勾选清单 */}
                {pickerOpen ? (
                  <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
                    <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/35 px-2.5 py-2">
                      <div className="relative min-w-0 flex-1">
                        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <input
                          type="text"
                          value={pageQuery}
                          onChange={e => setPageQuery(e.target.value)}
                          placeholder="搜索页码或标题…"
                          aria-label="搜索页码或标题"
                          className="h-7 w-full rounded-lg border border-input bg-card pr-6 pl-7 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary"
                        />
                        {pageQuery ? (
                          <button
                            type="button"
                            aria-label="清除搜索"
                            onClick={() => setPageQuery('')}
                            className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                          >
                            <X className="size-3" />
                          </button>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() => selectVisiblePages(true)}
                          className="font-medium text-primary hover:underline"
                        >
                          全选
                        </button>
                        <span className="text-muted-foreground/60">/</span>
                        <button
                          type="button"
                          onClick={() => selectVisiblePages(false)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          清空
                        </button>
                      </div>
                    </div>

                    <div className="max-h-[212px] divide-y divide-border/70 overflow-y-auto">
                      {filteredChapterGroups.length === 0 ? (
                        <div className="py-6 text-center text-xs text-muted-foreground">未找到匹配的页面</div>
                      ) : (
                        filteredChapterGroups.map(group => {
                          const allChapSelected = group.pages.every(
                            p => scopeTab === 'all' || !excludedIds.has(p.sectionId),
                          )
                          return (
                            <div key={group.chapter} className="py-1.5">
                              <div className="flex items-center justify-between px-3 py-1">
                                <span className="truncate text-[11px] font-semibold tracking-wide text-muted-foreground">
                                  {group.chapter}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleChapterSelection(group.pages)}
                                  className="shrink-0 text-[11px] font-medium text-primary hover:underline"
                                >
                                  {allChapSelected ? '取消本章' : '全选本章'}
                                </button>
                              </div>
                              <div className="space-y-0.5 px-1.5">
                                {group.pages.map(p => {
                                  const checked = scopeTab === 'all' || !excludedIds.has(p.sectionId)
                                  const isCurrent = Boolean(currentSectionId && p.sectionId === currentSectionId)
                                  return (
                                    <button
                                      key={p.sectionId}
                                      type="button"
                                      onClick={() => toggleBatchPage(p.sectionId)}
                                      title={`${p.chapter} · ${p.title}${p.boundLayout ? `（${p.boundLayout.name.replace(/^自适应\s*·\s*/, '')}）` : ''}`}
                                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                                        isCurrent && checked
                                          ? 'bg-primary/10 text-foreground'
                                          : checked
                                            ? 'text-foreground hover:bg-muted/60'
                                            : 'text-muted-foreground opacity-60 hover:opacity-100'
                                      }`}
                                    >
                                      <span className="flex min-w-0 items-center gap-2">
                                        <span
                                          className={`flex size-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors ${
                                            checked
                                              ? 'border-primary bg-primary text-primary-foreground'
                                              : 'border-input bg-card'
                                          }`}
                                        >
                                          {checked ? <Check className="size-2.5 stroke-[3]" /> : null}
                                        </span>
                                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                                          {String(p.pageNo).padStart(2, '0')}
                                        </span>
                                        <span className={`truncate text-xs ${checked ? 'font-medium' : ''}`}>
                                          {p.title}
                                        </span>
                                      </span>
                                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                                        <span
                                          className="size-1.5 rounded-full"
                                          style={{
                                            backgroundColor: p.filled
                                              ? 'var(--status-success-fg)'
                                              : 'color-mix(in srgb, var(--muted-foreground) 42%, transparent)',
                                          }}
                                        />
                                        <span>{p.filled ? '已填' : '未填'}</span>
                                      </span>
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
                <span className="truncate font-medium text-foreground">当前页：{sectionTitle}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {boundLayout ? boundLayout.name.replace(/^自适应\s*·\s*/, '') : '默认构图'}
                </span>
              </div>
            )}

            {/* 可选背景资料补充（展开筛选列表时自动折叠为单行，防止溢出） */}
            {showCompactBgBar ? (
              <button
                type="button"
                onClick={() => setBgExpanded(true)}
                className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Plus className="size-3.5 shrink-0" />
                  <span>补充项目背景或会议要点（可选）</span>
                </span>
                <span className="shrink-0 text-[11px] font-medium text-primary">
                  {rawDraft.trim() ? '已填 · 展开' : '展开'}
                </span>
              </button>
            ) : (
              <div className="space-y-1.5">
                {effectiveMode === 'batch' && pickerOpen ? (
                  <div className="flex items-center justify-between px-0.5 text-[11.5px]">
                    <span className="text-muted-foreground">补充项目背景或会议要点（可选）</span>
                    <button
                      type="button"
                      onClick={() => setBgExpanded(false)}
                      className="font-medium text-primary hover:underline"
                    >
                      收起
                    </button>
                  </div>
                ) : null}
                <textarea
                  rows={pickerOpen ? 2 : 4}
                  value={rawDraft}
                  onChange={e => setRawDraft(e.target.value)}
                  placeholder="可选：补充项目背景、调研摘要或会议要点（自动拼入下方生成指令）…"
                  className="w-full resize-none rounded-xl border border-input bg-card px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary"
                />
              </div>
            )}

            {/* 底部锚定就绪摘要与一键复制卡 */}
            <div className="mt-auto space-y-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-foreground tabular-nums">
                  已就绪 · {readyPageCount} 页 · 约 {promptText.length.toLocaleString('zh-CN')} 字
                </span>
                <button
                  type="button"
                  disabled={!canCopyPrompt}
                  onClick={() => setPreviewOpen(v => !v)}
                  className="shrink-0 text-[11.5px] font-medium text-primary transition-opacity hover:underline disabled:opacity-45"
                >
                  {previewOpen ? '收起原文' : '预览原文'}
                </button>
              </div>

              {previewOpen ? (
                <pre className="max-h-32 overflow-auto rounded-lg border border-border bg-muted/35 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/85">
                  {promptText}
                </pre>
              ) : null}

              <Button
                type="button"
                size="sm"
                disabled={!canCopyPrompt}
                className="h-9 w-full gap-1.5 text-xs font-semibold"
                onClick={() => void handleCopyPrompt()}
              >
                {copied ? (
                  <Check className="size-3.5" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                {copied ? '已复制生成指令' : '复制生成指令'}
              </Button>
            </div>
          </section>

          {/* 右栏：② 导入 JSON 内容 */}
          <section className="flex min-h-0 flex-col gap-3 bg-card p-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                  2
                </span>
                <span className="text-xs font-semibold text-foreground">导入 JSON 内容</span>
                {uploadedFileName ? (
                  <span className="inline-flex max-w-[180px] items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                    <FileCode2 className="size-3 shrink-0 text-primary" />
                    <span className="truncate">{uploadedFileName}</span>
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json,.txt"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void handleUploadJsonFile(f)
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1.5 rounded-lg text-xs"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FileUp className="size-3.5" />
                  上传 .json 文件
                </Button>
              </div>
            </div>

            {/* 拖放 / 粘贴一体化 JSON 代码工作区 */}
            <div
              onDragOver={e => {
                e.preventDefault()
                if (!isDraggingFile) setIsDraggingFile(true)
              }}
              onDragLeave={e => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                setIsDraggingFile(false)
              }}
              onDrop={e => {
                e.preventDefault()
                setIsDraggingFile(false)
                const file = e.dataTransfer.files?.[0]
                if (file) void handleUploadJsonFile(file)
              }}
              className={`flex min-h-[260px] flex-1 flex-col overflow-hidden rounded-xl border transition-colors ${
                isDraggingFile
                  ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                  : 'border-input bg-background focus-within:border-primary'
              }`}
            >
              <div className="flex items-center justify-between border-b border-border bg-muted/35 px-3 py-1.5 text-[11.5px] text-muted-foreground">
                <span>
                  {isDraggingFile
                    ? '松开鼠标即可载入该 .json 文件'
                    : effectiveMode === 'batch'
                      ? '粘贴外部模型返回的 JSON，或直接拖入 .json 文件'
                      : '粘贴外部模型返回的本页 JSON，或直接拖入 .json 文件'}
                </span>
                <div className="flex items-center gap-2">
                  {jsonInput.trim() ? (
                    <button
                      type="button"
                      onClick={() => {
                        setJsonInput('')
                        setUploadedFileName('')
                        setError('')
                      }}
                      className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      清空
                    </button>
                  ) : null}
                  <span className="font-mono text-[11px] opacity-75">JSON</span>
                </div>
              </div>

              <textarea
                ref={importTextareaRef}
                value={jsonInput}
                onChange={e => {
                  setJsonInput(e.target.value)
                  if (error) setError('')
                }}
                placeholder={
                  effectiveMode === 'batch'
                    ? '在此粘贴外部模型生成的 JSON（支持 Markdown 代码块或纯 JSON），或直接将 .json 文件拖放到此区域…'
                    : '在此粘贴外部模型生成的本页 JSON（支持 Markdown 代码块或纯 JSON）…'
                }
                className="min-h-[220px] w-full flex-1 resize-none bg-transparent p-3 font-mono text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none"
              />
            </div>

            {/* 实时导入范围与覆盖摘要（无字数/容量/排版评分） */}
            {effectiveMode === 'batch' && batchCoverageSummary ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/8 px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                  <span>
                    匹配 <strong className="tabular-nums">{batchCoverageSummary.matchedPages}</strong> 页 · 共{' '}
                    <strong className="tabular-nums">{batchCoverageSummary.totalFields}</strong> 个字段
                  </span>
                </span>
                <span className="text-[11.5px] text-muted-foreground tabular-nums">
                  新填 <strong className="text-foreground">{batchCoverageSummary.freshCount}</strong> 页 · 覆盖{' '}
                  <strong className="text-foreground">{batchCoverageSummary.overwriteCount}</strong> 页
                </span>
              </div>
            ) : effectiveMode === 'single' && liveSingleParse?.ok ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/8 px-3 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                  <span>
                    已识别当前页 <strong className="tabular-nums">{liveSingleParse.appliedCount}</strong> 个字段
                  </span>
                </span>
                <span className="truncate text-[11.5px] text-muted-foreground">
                  {liveSingleParse.appliedLabels.slice(0, 4).join('、')}
                  {liveSingleParse.appliedLabels.length > 4 ? '…' : ''}
                </span>
              </div>
            ) : null}

            {/* 仅报告明显 JSON 语法与字段对应技术错误 */}
            {liveTechError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-destructive/35 bg-destructive/8 px-3 py-2 text-xs leading-relaxed text-destructive"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span>{liveTechError}</span>
              </div>
            ) : null}
          </section>
        </div>

        {/* 底部极简操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/35 px-5 py-3">
          <span className="text-[11.5px] text-muted-foreground">
            {effectiveMode === 'batch'
              ? '仅校验 JSON 结构与字段对应，不限制字数或排版密度 · 多页当前逐页保存'
              : '仅校验 JSON 结构与字段对应，不限制字数或排版密度'}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={applyingBatch} onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!jsonInput.trim() || applyingBatch || (effectiveMode === 'batch' && selectedBatchPages.length === 0)}
              onClick={() => void handleApplyJson()}
            >
              {applyingBatch ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
              {applyingBatch
                ? '正在依次保存…'
                : effectiveMode === 'batch'
                  ? batchCoverageSummary
                    ? `导入并保存（${batchCoverageSummary.matchedPages} 页）`
                    : '导入并保存'
                  : '导入并保存当前页'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
