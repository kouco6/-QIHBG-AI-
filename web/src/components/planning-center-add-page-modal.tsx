import { useMemo, useState } from 'react'
import { Check, Layers, Plus, RotateCcw, Search, Sparkles } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { PptSlideSkeleton, type SlideThemeTokens } from '@capability-ui/ppt-slide-skeleton'
import type { PcSection, PcSectionCatalogItem, PcStyleLayout } from '@/lib/planning-center'
import {
  filterAndRankLayouts,
  isDividerLayout,
  LAYOUT_CATEGORY_OPTIONS,
  resolveEffectiveDividerContent,
  type LayoutStructureCategory,
} from '@/lib/planning-center-divider'

export type AddPagePayload = {
  chapter: string
  title: string
  layoutId?: string
  layoutType?: string
  editorMode?: 'rich' | 'table' | 'slots'
  code?: string
  guidance?: string
  insertStrategy?: 'chapter_end' | 'chapter_start' | 'end'
}

export function PlanningCenterAddPageModal({
  open,
  onOpenChange,
  existingChapters,
  existingSections,
  sectionCatalog,
  elasticLayouts,
  activeTheme,
  defaultChapter,
  busy = false,
  onCreatePage,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingChapters: string[]
  existingSections: PcSection[]
  sectionCatalog: PcSectionCatalogItem[]
  elasticLayouts: PcStyleLayout[]
  activeTheme: SlideThemeTokens
  defaultChapter: string
  busy?: boolean
  onCreatePage: (payload: AddPagePayload) => Promise<void>
}) {
  const [tab, setTab] = useState<'custom' | 'standard'>('custom')
  const [pageKind, setPageKind] = useState<'body' | 'divider'>('body')
  const [chapterChoice, setChapterChoice] = useState<string>(defaultChapter || '04 产品竞争力')
  const [customChapter, setCustomChapter] = useState('')
  const [title, setTitle] = useState('')
  const [selectedLayoutId, setSelectedLayoutId] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [category, setCategory] = useState<LayoutStructureCategory>('all')
  const [sectionFilter, setSectionFilter] = useState<string>('all')
  const [stdSearch, setStdSearch] = useState('')

  const pageFilterGroups = useMemo(() => {
    const countByCode = new Map<string, number>()
    for (const lay of elasticLayouts) {
      for (const rc of lay.recommendedSections || []) {
        countByCode.set(rc, (countByCode.get(rc) || 0) + 1)
      }
    }
    const groups = new Map<string, { code: string; title: string; count: number }[]>()
    for (const item of sectionCatalog) {
      if (
        item.code === 'cover' ||
        item.code === 'toc' ||
        item.code === 'ending' ||
        item.code.startsWith('divider-') ||
        item.layoutType === 'divider'
      ) {
        continue
      }
      const list = groups.get(item.chapter) || []
      list.push({ code: item.code, title: item.title, count: countByCode.get(item.code) || 0 })
      groups.set(item.chapter, list)
    }
    return [...groups.entries()]
  }, [elasticLayouts, sectionCatalog])

  const chapterOptions = useMemo(() => {
    const set = new Set<string>()
    for (const c of existingChapters) {
      if (c && !c.startsWith('00') && !c.startsWith('07')) set.add(c)
    }
    for (const item of sectionCatalog) {
      if (item.chapter && !item.chapter.startsWith('00') && !item.chapter.startsWith('07')) {
        set.add(item.chapter)
      }
    }
    return [...set]
  }, [existingChapters, sectionCatalog])

  const effectiveChapter = (chapterChoice === '__new__' ? customChapter : chapterChoice).trim() || defaultChapter || '04 产品竞争力'

  const dividerLayouts = useMemo(() => {
    return elasticLayouts
      .filter(l => isDividerLayout(l))
      .sort((a, b) => Number(Boolean(a.builtin)) - Number(Boolean(b.builtin)) || a.name.localeCompare(b.name, 'zh-CN'))
  }, [elasticLayouts])

  const bodyLayouts = useMemo(() => {
    return filterAndRankLayouts({
      layouts: elasticLayouts,
      query: searchQuery,
      category,
      sectionFilter,
      pageTitle: title,
      sectionCatalog,
      excludeFrameLayouts: true,
    })
  }, [elasticLayouts, searchQuery, category, sectionFilter, title, sectionCatalog])

  const visibleLayouts = pageKind === 'divider' ? dividerLayouts : bodyLayouts

  const effectiveSelectedLayoutId = useMemo(() => {
    if (selectedLayoutId && visibleLayouts.some(l => l.id === selectedLayoutId)) return selectedLayoutId
    return visibleLayouts[0]?.id || ''
  }, [selectedLayoutId, visibleLayouts])

  const previewDividerCm = useMemo(() => {
    if (pageKind !== 'divider') return undefined
    const syntheticTitle = title.trim() || `过渡页 — ${effectiveChapter}`
    return resolveEffectiveDividerContent(
      { chapter: effectiveChapter, code: 'divider-new', title: syntheticTitle, layout_type: 'divider' },
      {},
      existingSections,
    )
  }, [pageKind, title, effectiveChapter, existingSections])

  // Standard V4.0 catalog: separate deleted standard pages (missing from project) for 1-click restore
  const existingCodeSet = useMemo(() => new Set(existingSections.map(s => s.code)), [existingSections])
  const filteredStandard = useMemo(() => {
    const q = stdSearch.trim().toLowerCase()
    const deletedItems: PcSectionCatalogItem[] = []
    const otherItems: PcSectionCatalogItem[] = []
    for (const item of sectionCatalog) {
      if (q && !`${item.chapter} ${item.title} ${item.guidance || ''}`.toLowerCase().includes(q)) continue
      if (!existingCodeSet.has(item.code)) deletedItems.push(item)
      else otherItems.push(item)
    }
    return { deletedItems, otherItems }
  }, [sectionCatalog, existingCodeSet, stdSearch])

  const handleConfirmCustom = async () => {
    const finalTitle =
      title.trim() || (pageKind === 'divider' ? `过渡页 — ${effectiveChapter}` : '')
    if (!finalTitle) return
    const chosen = visibleLayouts.find(l => l.id === effectiveSelectedLayoutId)
    await onCreatePage({
      chapter: effectiveChapter,
      title: finalTitle,
      layoutId: chosen?.id || undefined,
      layoutType: pageKind === 'divider' ? 'divider' : chosen?.layout_type || 'hero-summary',
      editorMode: pageKind === 'divider' ? 'slots' : chosen?.structureKind === 'table' ? 'table' : 'rich',
      insertStrategy: pageKind === 'divider' ? 'chapter_start' : 'chapter_end',
    })
    setTitle('')
    setSearchQuery('')
  }

  const handleRestoreOrCloneStandard = async (item: PcSectionCatalogItem) => {
    const isDiv = item.layoutType === 'divider' || item.code.startsWith('divider-')
    const isTbl = item.layoutType === 'data-table' || item.layoutType === 'table-single' || item.layoutType === 'matrix-ecosystem'
    await onCreatePage({
      chapter: item.chapter,
      title: item.title,
      code: item.code,
      layoutType: item.layoutType,
      editorMode: isDiv ? 'slots' : isTbl ? 'table' : 'rich',
      guidance: item.guidance || '',
      insertStrategy: isDiv ? 'chapter_start' : 'chapter_end',
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] w-[min(94vw,980px)] max-w-none! flex-col overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 pt-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="text-base">新增企划页面</DialogTitle>
              <DialogDescription className="mt-0.5 text-xs">
                选好版式即可直接建页并插入所选章节；删掉的 V4.0 标准页也可在此一键补回。
              </DialogDescription>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5 text-xs">
              <button
                type="button"
                className={`rounded-md px-3 py-1 font-semibold transition ${
                  tab === 'custom'
                    ? 'bg-card text-primary shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => setTab('custom')}
              >
                选版式新建
              </button>
              <button
                type="button"
                className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold transition ${
                  tab === 'standard'
                    ? 'bg-card text-primary shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                onClick={() => setTab('standard')}
              >
                补回 / 套用标准页
                {filteredStandard.deletedItems.length > 0 ? (
                  <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                    {filteredStandard.deletedItems.length}
                  </span>
                ) : null}
              </button>
            </div>
          </div>
        </DialogHeader>

        {tab === 'custom' ? (
          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[270px_minmax(0,1fr)]">
            {/* 左列：章节 / 页型 / 标题配置 */}
            <div className="flex flex-col gap-3.5 border-b border-border bg-muted/20 p-4 md:border-r md:border-b-0">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-foreground">页面类型</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                      pageKind === 'body'
                        ? 'border-primary bg-primary/8 text-primary'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground'
                    }`}
                    onClick={() => {
                      setPageKind('body')
                      setSelectedLayoutId('')
                    }}
                  >
                    <Sparkles className="size-3.5" />
                    正文内容页
                  </button>
                  <button
                    type="button"
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                      pageKind === 'divider'
                        ? 'border-primary bg-primary/8 text-primary'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground'
                    }`}
                    onClick={() => {
                      setPageKind('divider')
                      setSelectedLayoutId('')
                    }}
                  >
                    <Layers className="size-3.5" />
                    章节过渡页
                  </button>
                </div>
              </div>

              <label className="flex flex-col gap-1.5 text-xs">
                <span className="font-semibold text-foreground">所属章节</span>
                <select
                  className="h-9 rounded-md border border-input bg-card px-2.5 text-xs text-foreground outline-none focus:border-primary"
                  value={chapterChoice}
                  onChange={e => setChapterChoice(e.target.value)}
                >
                  {chapterOptions.map(ch => (
                    <option key={ch} value={ch}>
                      {ch}
                    </option>
                  ))}
                  <option value="__new__">+ 新建自定义章节…</option>
                </select>
                {chapterChoice === '__new__' ? (
                  <Input
                    className="mt-1 h-8 text-xs"
                    placeholder="例如：07 生态合作计划"
                    value={customChapter}
                    onChange={e => setCustomChapter(e.target.value)}
                  />
                ) : null}
              </label>

              <label className="flex flex-col gap-1.5 text-xs">
                <span className="font-semibold text-foreground">
                  {pageKind === 'divider' ? '过渡页名称（可留空自动生成）' : '页面标题'}
                </span>
                <Input
                  className="h-9 text-xs"
                  placeholder={
                    pageKind === 'divider'
                      ? `默认：过渡页 — ${effectiveChapter}`
                      : '例如：核心客户案例背书 / 硬件成本对比'
                  }
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                />
                {pageKind === 'body' ? (
                  <span className="text-[11px] leading-relaxed text-muted-foreground">
                    输入标题关键词后，右侧会自动把最匹配的版面样式置顶推荐。
                  </span>
                ) : (
                  <span className="text-[11px] leading-relaxed text-muted-foreground">
                    过渡页将自动生成对应章节编号、中文章标与本章子页清单，并插入章节开头。
                  </span>
                )}
              </label>

              <div className="mt-auto rounded-lg border border-border bg-card p-2.5 text-[11px] text-muted-foreground">
                <div className="font-semibold text-foreground">插入位置</div>
                <p className="mt-0.5 leading-relaxed">
                  {pageKind === 'divider'
                    ? `自动插入「${effectiveChapter}」章节最前方`
                    : `自动插入「${effectiveChapter}」章节末尾（不会错放到整稿最后）`}
                </p>
              </div>
            </div>

            {/* 右列：实时缩略图版式快速挑选 */}
            <div className="flex min-h-0 flex-col p-4">
              {pageKind === 'body' ? (
                <div className="mb-3 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="relative min-w-[180px] flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        className="h-8 pl-8 text-xs"
                        placeholder="搜索版式名称或用途（如：表格、对比、SWOT、大图…）"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                      />
                    </div>
                    <select
                      aria-label="按具体页面筛选版式"
                      className="h-8 max-w-[210px] rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none focus:border-primary"
                      value={sectionFilter}
                      onChange={e => setSectionFilter(e.target.value)}
                    >
                      <option value="all">按具体页面筛选（全部）</option>
                      {pageFilterGroups.map(([chName, items]) => (
                        <optgroup key={chName} label={chName}>
                          {items.map(it => (
                            <option key={it.code} value={it.code}>
                              {it.title}{it.count > 0 ? ` (${it.count})` : ''}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {LAYOUT_CATEGORY_OPTIONS.map(cat => (
                      <button
                        key={cat.id}
                        type="button"
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          category === cat.id
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground'
                        }`}
                        onClick={() => setCategory(cat.id)}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">
                    选择过渡页视觉风格（共 {dividerLayouts.length} 套 · 1:1 导出 PPTX）
                  </span>
                  <span className="text-[11px] text-muted-foreground">创建后可随时一键同步全稿过渡页</span>
                </div>
              )}

              <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                {visibleLayouts.length === 0 ? (
                  <div className="col-span-full flex flex-col items-center justify-center rounded-lg border border-dashed border-border py-12 text-xs text-muted-foreground">
                    未找到匹配的版面样式，请更换搜索词或切回「全部」分类。
                  </div>
                ) : (
                  visibleLayouts.map(lay => {
                    const isSel = lay.id === effectiveSelectedLayoutId
                    return (
                      <button
                        key={lay.id}
                        type="button"
                        className={`group flex flex-col rounded-lg border p-2 text-left transition ${
                          isSel
                            ? 'border-primary bg-primary/6 ring-1 ring-primary/35'
                            : 'border-border bg-card hover:border-primary/45'
                        }`}
                        onClick={() => setSelectedLayoutId(lay.id)}
                      >
                        <div className="relative w-full">
                          <PptSlideSkeleton
                            compact
                            theme={activeTheme}
                            layoutId={lay.id}
                            layoutType={lay.layout_type}
                            sectionCode={pageKind === 'divider' ? 'divider-new' : undefined}
                            chapter={effectiveChapter}
                            title={lay.name.replace(/^自适应\s*·\s*/, '')}
                            smartSpec={lay.smartSpec}
                            smartContent={previewDividerCm}
                          />
                          {isSel ? (
                            <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
                              <Check className="size-3" />
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1 text-xs">
                          <span className="truncate font-semibold text-foreground">
                            {lay.name.replace(/^自适应\s*·\s*/, '')}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {lay.builtin ? '内置' : '素材库'}
                          </span>
                        </div>
                        {lay.smartSpec?.summary ? (
                          <p className="mt-0.5 line-clamp-1 text-[10.5px] text-muted-foreground">
                            {lay.smartSpec.summary}
                          </p>
                        ) : null}
                      </button>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Tab 2: 补回已删减的 V4.0 标准页或按标准板块新增同类页 */
          <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="搜索 V4.0 标准页面名称或章节（如：项目理念、消极政策、过渡页、竞品）…"
                value={stdSearch}
                onChange={e => setStdSearch(e.target.value)}
              />
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
              {filteredStandard.deletedItems.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-primary">
                    <RotateCcw className="size-3.5" />
                    当前项目已删减的标准页（点击一键补回原章节与默认版式）
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {filteredStandard.deletedItems.map(item => (
                      <div
                        key={item.code}
                        className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-foreground">{item.title}</div>
                          <div className="truncate text-[11px] text-muted-foreground">{item.chapter}</div>
                        </div>
                        <Button
                          size="sm"
                          className="h-7 shrink-0 px-2.5 text-[11px]"
                          disabled={busy}
                          onClick={() => void handleRestoreOrCloneStandard(item)}
                        >
                          <RotateCcw className="size-3" />
                          一键补回
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  当前项目已包含全部 V4.0 标准页（无已删减的标准页）。你仍可从下方任选标准页快速新建同类页面。
                </div>
              )}

              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold text-muted-foreground">
                  按 V4.0 标准板块再建一页（自动匹配该板块默认版式）
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {filteredStandard.otherItems.map(item => (
                    <div
                      key={item.code}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-foreground">{item.title}</div>
                        <div className="truncate text-[10.5px] text-muted-foreground">{item.chapter}</div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 px-2 text-[11px]"
                        disabled={busy}
                        onClick={() => void handleRestoreOrCloneStandard(item)}
                      >
                        <Plus className="size-3" />
                        新增同款
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="border-t border-border px-5 py-3">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          {tab === 'custom' ? (
            <Button
              size="sm"
              disabled={busy || (pageKind === 'body' && !title.trim())}
              onClick={() => void handleConfirmCustom()}
            >
              <Plus className="size-3.5" />
              {busy ? '创建中…' : pageKind === 'divider' ? '添加章节过渡页' : '确认添加并套用版式'}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
