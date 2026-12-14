import { useMemo, useRef, useState, type ComponentProps } from 'react'
import { ChevronLeft, ChevronRight, Layers, LayoutGrid, Rows2, Search, Star, X } from 'lucide-react'
import { Badge } from '@capability-ui/badge'
import { Button } from '@capability-ui/button'
import { PptSlideSkeleton } from '@capability-ui/ppt-slide-skeleton'
import type { PcContentModel, PcSection, PcStyleLayout } from '@/lib/planning-center'

type LayoutScopeTab = 'applicable' | 'starred'
type ViewDensity = 'single' | 'grid'
type SlideTheme = ComponentProps<typeof PptSlideSkeleton>['theme']

export interface PlanningCenterLayoutPickerProps {
  readonly section: PcSection
  readonly activeTheme: SlideTheme
  readonly boundLayout: PcStyleLayout | null
  readonly applicableLayouts: readonly PcStyleLayout[]
  readonly starredLayouts: readonly PcStyleLayout[]
  readonly starredIds: readonly string[]
  readonly isFramePage: boolean
  readonly isCoverPage: boolean
  readonly isCurrentDivider: boolean
  readonly isArchived: boolean
  readonly effectiveDraftCm: PcContentModel
  readonly syncingDividers: boolean
  readonly catalogTitleByCode: Readonly<Record<string, string>>
  readonly onSwitchLayout: (layoutId: string) => void | Promise<void>
  readonly onToggleStar: (layoutId: string) => void
  readonly onSyncDividerLayout: (layoutId: string, layoutName: string) => void | Promise<void>
}

const PAGE_SIZE_SINGLE = 6
const PAGE_SIZE_GRID = 8

/**
 * 右侧「本页版式」macOS 极简风挑选器：
 * - 仅呈现「适用版式」与「收藏」两大模块，彻底移除冗余多排筛选与「全部」入口
 * - 极简单行搜索 + 单列大预览 / Keynote 双列速览切换
 * - 每张版式卡片常驻清晰星标收藏按键，支持一键收藏与取消收藏
 * - 底部固定 macOS 分页条，避免长列表滚屏迷失与 DOM 过载
 */
export function PlanningCenterLayoutPicker({
  section,
  activeTheme,
  boundLayout,
  applicableLayouts,
  starredLayouts,
  starredIds,
  isFramePage,
  isCoverPage,
  isCurrentDivider,
  isArchived,
  effectiveDraftCm,
  syncingDividers,
  catalogTitleByCode,
  onSwitchLayout,
  onToggleStar,
  onSyncDividerLayout,
}: PlanningCenterLayoutPickerProps) {
  const [scopeTab, setScopeTab] = useState<LayoutScopeTab>('applicable')
  const [searchQuery, setSearchQuery] = useState('')
  const [density, setDensity] = useState<ViewDensity>('single')
  const [pageState, setPageState] = useState<{ sectionId: string; page: number }>({
    sectionId: section.id,
    page: 1,
  })
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const currentPage = pageState.sectionId === section.id ? pageState.page : 1
  const setPage = (nextPage: number) => {
    setPageState({ sectionId: section.id, page: nextPage })
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const starredSet = useMemo(() => new Set(starredIds), [starredIds])

  const applicableCount = applicableLayouts.length + (isFramePage ? 1 : 0)
  const starredCount = starredLayouts.length

  const filteredLayouts = useMemo(() => {
    const pool = scopeTab === 'starred' ? starredLayouts : applicableLayouts
    const q = searchQuery.trim().toLowerCase()
    if (!q) return pool
    return pool.filter(lay => {
      const cleanName = lay.name.replace(/^自适应\s*·\s*/, '').toLowerCase()
      const hint = (lay.recommendedSections || [])
        .map(code => catalogTitleByCode[code] || code)
        .join(' ')
        .toLowerCase()
      return cleanName.includes(q) || hint.includes(q)
    })
  }, [scopeTab, starredLayouts, applicableLayouts, searchQuery, catalogTitleByCode])

  const showBuiltinFrameCard =
    isFramePage && scopeTab === 'applicable' && !searchQuery.trim()

  const pageSize = density === 'grid' ? PAGE_SIZE_GRID : PAGE_SIZE_SINGLE
  const totalItems = filteredLayouts.length + (showBuiltinFrameCard ? 1 : 0)
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)

  const { pageShowBuiltin, pageLayouts } = useMemo(() => {
    if (!showBuiltinFrameCard) {
      const start = (safePage - 1) * pageSize
      return {
        pageShowBuiltin: false,
        pageLayouts: filteredLayouts.slice(start, start + pageSize),
      }
    }
    if (safePage === 1) {
      return {
        pageShowBuiltin: true,
        pageLayouts: filteredLayouts.slice(0, Math.max(0, pageSize - 1)),
      }
    }
    const start = (safePage - 1) * pageSize - 1
    return {
      pageShowBuiltin: false,
      pageLayouts: filteredLayouts.slice(start, start + pageSize),
    }
  }, [showBuiltinFrameCard, safePage, pageSize, filteredLayouts])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 顶部固定控制区：两段分类（适用版式 / 收藏）+ 极简搜索与单双列切换 */}
      <div className="shrink-0 space-y-2 border-b border-border/70 px-3 pt-2.5 pb-2.5">
        <div
          role="tablist"
          aria-label="版式分类"
          className="grid grid-cols-2 rounded-lg bg-muted/75 p-0.5 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scopeTab === 'applicable'}
            className={`rounded-md px-2 py-1.5 font-medium transition-all duration-150 ${
              scopeTab === 'applicable'
                ? 'bg-card font-semibold text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => {
              setScopeTab('applicable')
              setPage(1)
            }}
          >
            <span className="tabular-nums">适用版式 ({applicableCount})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scopeTab === 'starred'}
            className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 font-medium transition-all duration-150 ${
              scopeTab === 'starred'
                ? 'bg-card font-semibold text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => {
              setScopeTab('starred')
              setPage(1)
            }}
          >
            <Star
              className="size-3 shrink-0"
              style={
                scopeTab === 'starred' || starredCount > 0
                  ? { color: 'var(--status-warning-fg)', fill: 'var(--status-warning-fg)' }
                  : undefined
              }
            />
            <span className="tabular-nums">收藏 ({starredCount})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value)
                setPage(1)
              }}
              placeholder="搜索版式…"
              aria-label="搜索版式"
              className="h-7.5 w-full rounded-lg border border-input bg-background pr-6 pl-7 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="清空版式搜索"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                onClick={() => {
                  setSearchQuery('')
                  setPage(1)
                }}
              >
                <X className="size-3" />
              </button>
            ) : null}
          </div>

          <div
            role="group"
            aria-label="预览排列密度"
            className="inline-flex shrink-0 items-center rounded-lg border border-border bg-muted/45 p-0.5"
          >
            <button
              type="button"
              title="单列大预览"
              aria-label="单列大预览"
              aria-pressed={density === 'single'}
              onClick={() => {
                setDensity('single')
                setPage(1)
              }}
              className={`inline-flex size-6 items-center justify-center rounded-md transition-all ${
                density === 'single'
                  ? 'bg-card text-primary shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Rows2 className="size-3.5" />
            </button>
            <button
              type="button"
              title="双列速览网格"
              aria-label="双列速览网格"
              aria-pressed={density === 'grid'}
              onClick={() => {
                setDensity('grid')
                setPage(1)
              }}
              className={`inline-flex size-6 items-center justify-center rounded-md transition-all ${
                density === 'grid'
                  ? 'bg-card text-primary shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutGrid className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 中间独立滚动卡片区（保留 .pc-inspector-scroll 供既有滚动条与回归测试挂载） */}
      <div ref={scrollRef} className="pc-inspector-scroll flex flex-1 flex-col gap-2.5">
        {/* 过渡页全稿视觉统一条 */}
        {isCurrentDivider && !isArchived ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/6 px-3 py-2 text-[11px]">
            <div className="min-w-0">
              <div className="font-semibold text-foreground">全稿过渡页视觉统一</div>
              <div className="truncate text-[10.5px] text-muted-foreground">各章编号与标题自动保留</div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={syncingDividers}
              className="h-7 shrink-0 border-primary/35 bg-card px-2 text-[11px] font-semibold text-primary hover:bg-primary/10"
              onClick={() =>
                void onSyncDividerLayout(
                  boundLayout?.id || '',
                  boundLayout?.name.replace(/^自适应\s*·\s*/, '') || '内置默认过渡页',
                )
              }
            >
              <Layers className="size-3" />
              {syncingDividers ? '同步中…' : '同步全稿'}
            </Button>
          </div>
        ) : null}

        {totalItems === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center">
            <Star className="size-5 text-muted-foreground/50" />
            <div className="text-xs font-medium text-foreground">
              {searchQuery.trim()
                ? '未找到匹配的版式'
                : scopeTab === 'starred'
                  ? '暂无收藏版式'
                  : '当前页暂无适用版式'}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {searchQuery.trim()
                ? '可尝试更换关键词或清空搜索'
                : scopeTab === 'starred'
                  ? '点击版式卡片上的星标按键，即可快速收藏常用版式'
                  : '管理员可在模板与版式库中发布适用版式'}
            </p>
            {searchQuery.trim() ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-1 h-7 text-xs"
                onClick={() => {
                  setSearchQuery('')
                  setPage(1)
                }}
              >
                清空搜索
              </Button>
            ) : null}
          </div>
        ) : (
          <div className={density === 'grid' ? 'grid grid-cols-2 gap-2.5' : 'flex flex-col gap-3'}>
            {/* 框架页内置默认构图 */}
            {pageShowBuiltin ? (
              <div
                role="button"
                tabIndex={isArchived ? -1 : 0}
                aria-disabled={isArchived}
                aria-pressed={!boundLayout}
                onClick={() => {
                  if (!isArchived) void onSwitchLayout('')
                }}
                onKeyDown={e => {
                  if (!isArchived && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    void onSwitchLayout('')
                  }
                }}
                className={`group flex cursor-pointer flex-col gap-1.5 rounded-xl border p-2 text-left transition-all duration-150 ${
                  !boundLayout
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/25 shadow-xs'
                    : 'border-border bg-card hover:border-primary/45'
                } ${isArchived ? 'pointer-events-none opacity-60' : ''}`}
              >
                <div className="relative flex aspect-video w-full flex-col justify-between rounded-lg border border-border bg-card p-2.5" aria-hidden="true">
                  <span className="size-2 rounded-sm bg-primary" />
                  <span className="flex flex-col gap-1">
                    <span className="h-1.5 w-2/3 rounded-full bg-foreground/75" />
                    <span className="h-1 w-1/2 rounded-full bg-muted-foreground/55" />
                  </span>
                  <span className="flex justify-between border-t border-border pt-1.5">
                    <span className="h-1 w-10 rounded-full bg-primary/60" />
                    <span className="h-1 w-5 rounded-full bg-muted" />
                  </span>
                  {density === 'grid' && !boundLayout ? (
                    <span className="absolute top-1.5 left-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[9.5px] font-semibold text-primary-foreground shadow-xs">
                      使用中
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center justify-between gap-1.5 px-0.5">
                  <span className="truncate text-xs font-medium text-foreground">
                    {isCoverPage ? '内置极简封面' : '内置默认构图'}
                  </span>
                  {density === 'single' && !boundLayout ? (
                    <Badge className="h-5 shrink-0 px-1.5 text-[10px]">使用中</Badge>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* 版式预览卡片（含常驻清晰收藏按键） */}
            {pageLayouts.map(lay => {
              const isActive = lay.id === boundLayout?.id
              const isStar = starredSet.has(lay.id)
              const cleanName = lay.name.replace(/^自适应\s*·\s*/, '')
              const applicableHint = (lay.recommendedSections || [])
                .slice(0, 3)
                .map(code => catalogTitleByCode[code] || code)
                .join(' / ')
              const fullTitle = applicableHint ? `${cleanName}（适用：${applicableHint}）` : cleanName

              return (
                <div
                  key={lay.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isActive}
                  title={fullTitle}
                  onClick={() => void onSwitchLayout(lay.id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      void onSwitchLayout(lay.id)
                    }
                  }}
                  className={`group flex cursor-pointer flex-col gap-1.5 rounded-xl border transition-all duration-150 ${
                    density === 'grid' ? 'p-1.5' : 'p-2'
                  } ${
                    isActive
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/25 shadow-xs'
                      : 'border-border bg-card hover:border-primary/45'
                  }`}
                >
                  <div className="relative overflow-hidden rounded-lg">
                    <PptSlideSkeleton
                      compact
                      theme={activeTheme}
                      layoutId={lay.id}
                      layoutType={lay.layout_type}
                      sectionCode={section.code}
                      chapter={section.chapter}
                      title={cleanName}
                      smartSpec={lay.smartSpec}
                      smartContent={isCurrentDivider ? effectiveDraftCm : undefined}
                    />
                    {density === 'grid' && isActive ? (
                      <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[9.5px] font-semibold text-primary-foreground shadow-xs">
                        使用中
                      </span>
                    ) : null}
                  </div>

                  {/* 卡片底行：名称 + （使用中）+ 常驻清晰收藏按键 */}
                  <div className="flex items-center justify-between gap-1.5 px-0.5">
                    <span
                      className={`min-w-0 flex-1 truncate ${
                        density === 'grid' ? 'text-[11px]' : 'text-xs'
                      } ${isActive ? 'font-semibold text-foreground' : 'font-medium text-foreground/90'}`}
                    >
                      {cleanName}
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      {density === 'single' && isActive ? (
                        <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          使用中
                        </span>
                      ) : null}

                      <button
                        type="button"
                        aria-label={isStar ? `取消收藏 ${cleanName}` : `收藏版式 ${cleanName}`}
                        aria-pressed={isStar}
                        title={isStar ? '已收藏 · 点击取消收藏' : '点击收藏版式'}
                        onClick={e => {
                          e.stopPropagation()
                          onToggleStar(lay.id)
                        }}
                        className={`inline-flex shrink-0 items-center justify-center rounded-md border transition-all duration-150 ${
                          density === 'grid' ? 'size-6' : 'h-6 gap-1 px-1.5 text-[10.5px] font-medium'
                        } ${
                          isStar
                            ? 'border-border bg-muted/65 hover:bg-muted'
                            : 'border-border/80 bg-card text-muted-foreground hover:border-primary/40 hover:bg-muted/50 hover:text-foreground'
                        }`}
                        style={isStar ? { color: 'var(--status-warning-fg)' } : undefined}
                      >
                        <Star className={`size-3 shrink-0 ${isStar ? 'fill-current' : ''}`} />
                        {density === 'single' ? <span>{isStar ? '已收藏' : '收藏'}</span> : null}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 底部固定 macOS 分页条 */}
      <div
        aria-label="版式分页"
        className="flex shrink-0 items-center justify-between border-t border-border/70 bg-muted/20 px-3 py-2 text-[11.5px]"
      >
        <button
          type="button"
          aria-label="上一页版式"
          disabled={safePage <= 1}
          onClick={() => setPage(safePage - 1)}
          className="inline-flex size-7 items-center justify-center rounded-lg border border-border bg-card text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronLeft className="size-3.5" />
        </button>

        <div className="flex items-center gap-1.5 text-muted-foreground tabular-nums">
          <span className="font-semibold text-foreground">
            {safePage} / {totalPages}
          </span>
          <span aria-hidden="true">·</span>
          <span>共 {totalItems} 套</span>
        </div>

        <button
          type="button"
          aria-label="下一页版式"
          disabled={safePage >= totalPages}
          onClick={() => setPage(safePage + 1)}
          className="inline-flex size-7 items-center justify-center rounded-lg border border-border bg-card text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-35"
        >
          <ChevronRight className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
