import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, ChevronRight, FileText, Maximize2, Minimize2, MoveHorizontal } from 'lucide-react'
import type { JSONContent } from '@tiptap/core'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { SegmentedControl } from '@capability-ui/segmented-control'
import { DocumentWorkspace } from '@capability-ui/document-workspace'
import { NativeResearchEditor } from '@capability-ui/research/native-editor'
import { researchDocumentIsEmpty } from '@capability-ui/research/document-content'
import {
  buildResearchOutlineMeta,
  researchNodeHasOwnScaffold,
  type OutlineNodeStats,
} from '@capability-ui/research/outline-utils'
import { ResearchBranchCards } from '@capability-ui/research/branch-cards'
import { ResearchDetailHeader } from './research-detail-header'
import type { Review } from '@/lib/reviews'

type HistoryNode = {
  id: string
  parent: string | null
  position: number
  title: string
  content: JSONContent
}
type Snapshot = Review['snapshot'] & {
  nodes?: { id: string; parent?: string | null; position?: number; title: string; content: JSONContent }[]
}

const DEPTH_COLORS = [
  'var(--research-depth-1)',
  'var(--research-depth-2)',
  'var(--research-depth-3)',
  'var(--research-depth-4)',
  'var(--research-depth-5)',
]

function statusKindOf(st: OutlineNodeStats | undefined): 'done' | 'partial' | 'empty' {
  if (!st) return 'empty'
  if (st.hasChildren) {
    if (st.total > 0 && st.filled === st.total) return 'done'
    return st.filled > 0 ? 'partial' : 'empty'
  }
  return st.ownFilled ? 'done' : 'empty'
}

export function ResearchHistoryDetail({
  snapshot,
  version,
  created,
  owner,
  onBack,
}: {
  snapshot: Snapshot
  version: string
  created: string
  owner: string
  onBack: () => void
}) {
  const nodes = useMemo<HistoryNode[]>(
    () =>
      (snapshot.nodes || []).map((n, index) => ({
        id: n.id,
        parent: n.parent ?? null,
        position: n.position ?? index,
        title: n.title,
        content: n.content,
      })),
    [snapshot.nodes],
  )
  const meta = useMemo(() => buildResearchOutlineMeta(nodes), [nodes])
  const defaultSelected = meta.flatOrder[0] || ''
  const [selected, setSelected] = useState<string>(defaultSelected)
  const [readMode, setReadMode] = useState<'focus' | 'continuous'>('focus')
  const [dirFilter, setDirFilter] = useState<'all' | 'pending'>('all')
  const [query, setQuery] = useState('')
  const [visit, setVisit] = useState(0)
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set(nodes.map(n => n.id)))
  const [contCollapsed, setContCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [fullscreen, setFullscreen] = useState(false)
  const [pageWidth, setPageWidth] = useState<'standard' | 'wide'>(() => {
    try {
      return localStorage.getItem('qihbg:research:history-page-width') === 'wide' ? 'wide' : 'standard'
    } catch {
      return 'standard'
    }
  })
  const [scrollSpyId, setScrollSpyId] = useState(defaultSelected)
  const contentScrollRef = useRef<HTMLDivElement>(null)
  const dirHoveringRef = useRef(false)
  const scrollSpySuppressedUntil = useRef(0)

  const activeSelected = meta.nodeMap.has(selected) ? selected : defaultSelected
  const selectedNode = meta.nodeMap.get(activeSelected) || null
  const selectedStats = meta.statsMap.get(activeSelected)
  const subtreeItems = useMemo(() => (activeSelected ? meta.subtreeOf(activeSelected) : []), [meta, activeSelected])

  const scrollContentToTop = useCallback(() => {
    const pane = contentScrollRef.current
    if (pane) pane.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    if (window.innerWidth <= 767) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem('qihbg:research:history-page-width', pageWidth)
    } catch {
      /* Ignore unavailable localStorage */
    }
  }, [pageWidth])

  useEffect(() => {
    if (!fullscreen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target?.closest('[role="dialog"],[role="menu"],input,textarea')) return
      setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [fullscreen])

  const selectNode = (id: string, opts?: { forceRoot?: boolean }) => {
    if (
      readMode === 'continuous' &&
      !opts?.forceRoot &&
      id !== activeSelected &&
      subtreeItems.some(item => item.node.id === id)
    ) {
      setVisit(v => v + 1)
      const path = meta.pathOf(id)
      const ancIds = path.slice(0, -1).map(n => n.id)
      if (ancIds.some(aid => contCollapsed.has(aid))) {
        setContCollapsed(old => {
          const next = new Set(old)
          for (const aid of ancIds) next.delete(aid)
          return next
        })
      }
      setScrollSpyId(id)
      scrollSpySuppressedUntil.current = Date.now() + 550
      const scrollToTarget = () => {
        const pane = contentScrollRef.current
        const el = document.getElementById('history-node-' + id)
        if (!el) return
        if (pane && getComputedStyle(pane).overflowY !== 'visible') {
          const top = pane.scrollTop + (el.getBoundingClientRect().top - pane.getBoundingClientRect().top) - 12
          pane.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
        } else {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      }
      requestAnimationFrame(() => requestAnimationFrame(scrollToTarget))
      return
    }

    setSelected(id)
    setScrollSpyId(id)
    scrollSpySuppressedUntil.current = Date.now() + 350
    setVisit(v => v + 1)
    const path = meta.pathOf(id)
    if (path.length > 1) {
      setOpenIds(old => {
        const next = new Set(old)
        for (const anc of path.slice(0, -1)) next.add(anc.id)
        return next
      })
    }
    requestAnimationFrame(scrollContentToTop)
  }

  // Visible directory rows matching search & filter
  const directoryRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const keepIds = new Set<string>()
    if (q || dirFilter === 'pending') {
      for (const n of nodes) {
        const st = meta.statsMap.get(n.id)
        const matchQ = !q || n.title.toLowerCase().includes(q)
        const matchP = dirFilter !== 'pending' || (st ? (st.hasChildren ? st.filled < st.total : !st.ownFilled) : true)
        if (matchQ && matchP) {
          for (const anc of meta.pathOf(n.id)) keepIds.add(anc.id)
        }
      }
    }

    const out: { node: HistoryNode; depth: number; hasChildren: boolean; isOpen: boolean }[] = []
    const walk = (parentId: string | null, depth: number) => {
      for (const node of meta.childrenMap.get(parentId) || []) {
        if ((q || dirFilter === 'pending') && !keepIds.has(node.id)) continue
        const kids = meta.childrenMap.get(node.id) || []
        const isOpen = q || dirFilter === 'pending' ? true : openIds.has(node.id)
        out.push({ node, depth, hasChildren: kids.length > 0, isOpen })
        if (kids.length > 0 && isOpen) walk(node.id, depth + 1)
      }
    }
    walk(null, 0)
    return out
  }, [nodes, meta, query, dirFilter, openIds])

  const continuousVisible = useMemo(() => {
    if (readMode !== 'continuous') return []
    const out: { node: HistoryNode; relDepth: number }[] = []
    let skipBelowDepth: number | null = null
    for (const item of subtreeItems) {
      if (skipBelowDepth !== null && item.relDepth > skipBelowDepth) continue
      skipBelowDepth = null
      out.push(item)
      if (contCollapsed.has(item.node.id)) skipBelowDepth = item.relDepth
    }
    return out
  }, [readMode, subtreeItems, contCollapsed])

  // Continuous Scroll-Spy
  useEffect(() => {
    if (readMode !== 'continuous' || !continuousVisible.length) return
    const pane = contentScrollRef.current
    if (!pane) return
    let rafId = 0
    const updateSpy = () => {
      rafId = 0
      if (Date.now() < scrollSpySuppressedUntil.current) return
      const paneRect = pane.getBoundingClientRect()
      const threshold = paneRect.top + 88
      let currentId = continuousVisible[0].node.id
      for (const item of continuousVisible) {
        const el = document.getElementById('history-node-' + item.node.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= threshold) {
          currentId = item.node.id
        } else {
          break
        }
      }
      setScrollSpyId(prev => {
        if (prev === currentId) return prev
        if (!dirHoveringRef.current) {
          document.getElementById('history-dir-row-' + currentId)?.scrollIntoView({ block: 'nearest' })
        }
        return currentId
      })
    }
    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(updateSpy)
    }
    pane.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      pane.removeEventListener('scroll', onScroll)
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [readMode, continuousVisible])

  const highlightedId = readMode === 'continuous' && scrollSpyId && meta.nodeMap.has(scrollSpyId) ? scrollSpyId : activeSelected
  const breadcrumbs = useMemo(() => (highlightedId ? meta.pathOf(highlightedId) : []), [meta, highlightedId])

  const curFlatIdx = meta.flatOrder.indexOf(activeSelected)
  const prevChapter = curFlatIdx > 0 ? meta.nodeMap.get(meta.flatOrder[curFlatIdx - 1]) || null : null
  const nextChapter =
    curFlatIdx >= 0 && curFlatIdx < meta.flatOrder.length - 1 ? meta.nodeMap.get(meta.flatOrder[curFlatIdx + 1]) || null : null

  const focusEmptyParent =
    !!selectedNode && !!selectedStats?.hasChildren && !researchNodeHasOwnScaffold(selectedNode.content)

  return (
    <section
      className={`research-history-detail${fullscreen ? ' is-fullscreen' : ''}`}
      aria-label="历史调研详情"
    >
      <ResearchDetailHeader
        name={snapshot.name}
        version={version}
        historical
        created={created}
        type={snapshot.type}
        onBack={onBack}
        actions={
          <Button
            type="button"
            variant={fullscreen ? 'default' : 'outline'}
            size="sm"
            aria-pressed={fullscreen}
            title={fullscreen ? '退出全屏工作空间（Esc）' : '进入全屏工作空间'}
            onClick={() => setFullscreen(v => !v)}
          >
            {fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            {fullscreen ? '退出全屏' : '全屏'}
          </Button>
        }
      />
      <p className="research-history-notice">
        此版本的目录、正文及附件均只读，当前项目的后续修改不会改变这里的内容。
      </p>

      <DocumentWorkspace
        resizable
        viewportFill
        contentScrollRef={contentScrollRef}
        storageKey="qihbg:research:history-dir-width"
        defaultWidth={288}
        minWidth={220}
        maxWidth={440}
        label="历史调研目录"
        selectionKey={(activeSelected || 'all') + ':' + visit}
        directoryHeaderMeta={
          <span className="research-dir-progress-chip">
            {meta.globalStats.filled}/{meta.globalStats.total} 已填
          </span>
        }
        directory={
          <>
            <Input
              aria-label="搜索历史章节"
              placeholder="搜索历史章节…"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            <div className="research-dir-filter-row">
              <div className="research-dir-filter-tabs" role="group" aria-label="历史目录筛选">
                <button
                  type="button"
                  className={`research-dir-filter-tab${dirFilter === 'all' ? ' is-active' : ''}`}
                  aria-pressed={dirFilter === 'all'}
                  onClick={() => setDirFilter('all')}
                >
                  全部
                </button>
                <button
                  type="button"
                  className={`research-dir-filter-tab${dirFilter === 'pending' ? ' is-active' : ''}`}
                  aria-pressed={dirFilter === 'pending'}
                  onClick={() => setDirFilter('pending')}
                >
                  仅看未填
                </button>
              </div>
              <span className="research-dir-count">{nodes.length} 章</span>
            </div>

            <nav
              className="research-history-directory"
              aria-label="历史章节目录"
              onMouseEnter={() => {
                dirHoveringRef.current = true
              }}
              onMouseLeave={() => {
                dirHoveringRef.current = false
              }}
            >
              {directoryRows.length === 0 ? (
                <p className="px-2 py-3 text-xs text-muted-foreground">没有匹配的历史章节。</p>
              ) : (
                directoryRows.map(({ node, depth, hasChildren, isOpen }) => {
                  const st = meta.statsMap.get(node.id)
                  const kind = statusKindOf(st)
                  const isSel = node.id === highlightedId
                  return (
                    <div
                      key={node.id}
                      id={'history-dir-row-' + node.id}
                      role="button"
                      tabIndex={0}
                      aria-current={isSel ? 'page' : undefined}
                      className={`research-tree-row${depth === 0 ? ' is-top-level' : ''}${isSel ? ' is-selected' : ''}`}
                      style={{ paddingLeft: `${depth * 14 + 4}px` }}
                      onClick={() => selectNode(node.id)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          selectNode(node.id)
                        }
                      }}
                    >
                      <button
                        type="button"
                        className="research-tree-chevron"
                        aria-label={isOpen ? `收起${node.title}` : `展开${node.title}`}
                        disabled={!hasChildren}
                        onClick={e => {
                          e.stopPropagation()
                          setOpenIds(old => {
                            const next = new Set(old)
                            if (next.has(node.id)) next.delete(node.id)
                            else next.add(node.id)
                            return next
                          })
                        }}
                      >
                        {hasChildren ? (isOpen ? '▾' : '▸') : ''}
                      </button>
                      <span className="research-tree-num">{meta.numMap.get(node.id)}</span>
                      <span className="research-tree-label" title={node.title}>
                        {node.title}
                      </span>
                      <span className="research-tree-status" aria-hidden="true">
                        <span className={`research-fill-dot is-${kind}`} />
                        {st?.hasChildren ? `${st.filled}/${st.total}` : ''}
                      </span>
                    </div>
                  )
                })
              )}
            </nav>

            <div className="research-directory-footer">
              <span className="text-[11px] text-muted-foreground">只读快照</span>
              <div className="research-directory-footer-actions">
                <Button size="content" variant="link" onClick={() => setOpenIds(new Set(nodes.map(n => n.id)))}>
                  全展
                </Button>
                <Button size="content" variant="link" onClick={() => setOpenIds(new Set())}>
                  收起
                </Button>
              </div>
            </div>
          </>
        }
        tools={
          <>
            <nav className="research-breadcrumbs" aria-label="历史章节路径">
              {breadcrumbs.length ? (
                breadcrumbs.map((crumb, idx) => (
                  <span key={crumb.id} className="research-breadcrumb-item">
                    {idx > 0 && <span className="research-breadcrumb-sep">/</span>}
                    <button
                      type="button"
                      className={`research-breadcrumb-btn${idx === breadcrumbs.length - 1 ? ' is-current' : ''}`}
                      onClick={() => selectNode(crumb.id)}
                    >
                      {crumb.title}
                    </button>
                  </span>
                ))
              ) : (
                <span className="research-reading-range">全部历史调研内容</span>
              )}
            </nav>
            <div className="research-content-tools">
              <SegmentedControl
                label="历史阅读模式"
                value={readMode}
                onChange={value => {
                  if (value === 'focus' || value === 'continuous') {
                    setReadMode(value)
                    setScrollSpyId(activeSelected)
                    requestAnimationFrame(scrollContentToTop)
                  }
                }}
                options={[
                  { value: 'focus', label: '聚焦本章', icon: FileText },
                  { value: 'continuous', label: '连续阅读整支', icon: BookOpen },
                ]}
              />
              <Button
                type="button"
                className="research-page-width-toggle"
                variant={pageWidth === 'wide' ? 'default' : 'outline'}
                size="sm"
                aria-pressed={pageWidth === 'wide'}
                title={pageWidth === 'wide' ? '切换为 WPS 标准居中页宽' : '切换为宽屏铺满视图'}
                onClick={() => setPageWidth(w => (w === 'wide' ? 'standard' : 'wide'))}
              >
                <MoveHorizontal className="size-3.5" />
                {pageWidth === 'wide' ? '宽屏' : '标准页宽'}
              </Button>
            </div>
          </>
        }
      >
        <div className="research-content">
          <div className="research-paper-sheet" data-page-width={pageWidth}>
            {!selectedNode ? (
              <p className="research-empty-content">此历史版本暂无章节内容。</p>
            ) : readMode === 'focus' ? (
              <div className="research-focus-canvas">
                <section className="research-focus-surface" aria-label={'历史章节：' + selectedNode.title}>
                  <div className="research-focus-header">
                    <span className="research-focus-num">{meta.numMap.get(selectedNode.id)}</span>
                    <h2 className="research-focus-title-text">{selectedNode.title}</h2>
                  </div>
                  <div className="research-focus-meta">
                    <span className="research-focus-meta-pill">
                      <span className={`research-fill-dot is-${statusKindOf(selectedStats)}`} aria-hidden="true" />
                      {selectedStats?.hasChildren
                        ? `下级进度 ${selectedStats.filled}/${selectedStats.total}`
                        : selectedStats?.ownFilled
                          ? '已填写调研内容'
                          : '无正文内容'}
                    </span>
                  </div>

                  {!focusEmptyParent &&
                    (researchDocumentIsEmpty(selectedNode.content) ? (
                      <p className="research-empty-chapter">暂无内容</p>
                    ) : (
                      <div className="research-editor-surface">
                        <NativeResearchEditor
                          key={selectedNode.id}
                          id={'history-' + selectedNode.id}
                          owner={owner}
                          value={selectedNode.content}
                          editable={false}
                          hideToolbar={true}
                          onChange={() => {}}
                        />
                      </div>
                    ))}
                </section>

                <ResearchBranchCards
                  parentId={selectedNode.id}
                  meta={meta}
                  editable={false}
                  onOpen={id => selectNode(id)}
                  onContinuousMode={() => {
                    setReadMode('continuous')
                    setScrollSpyId(selectedNode.id)
                    requestAnimationFrame(scrollContentToTop)
                  }}
                />

                {(prevChapter || nextChapter) && (
                  <nav className="research-chapter-nav" aria-label="历史上下章节导航">
                    {prevChapter ? (
                      <button
                        type="button"
                        className="research-chapter-nav-btn is-prev"
                        onClick={() => selectNode(prevChapter.id)}
                      >
                        <small>
                          <ArrowLeft className="size-3" />
                          上一章
                        </small>
                        <strong>
                          {meta.numMap.get(prevChapter.id)} {prevChapter.title}
                        </strong>
                      </button>
                    ) : (
                      <span />
                    )}
                    {nextChapter && (
                      <button
                        type="button"
                        className="research-chapter-nav-btn is-next"
                        onClick={() => selectNode(nextChapter.id)}
                      >
                        <small>
                          下一章
                          <ArrowRight className="size-3" />
                        </small>
                        <strong>
                          {meta.numMap.get(nextChapter.id)} {nextChapter.title}
                        </strong>
                      </button>
                    )}
                  </nav>
                )}
              </div>
            ) : (
              <div className="research-continuous-canvas">
                {continuousVisible.map(({ node, relDepth }) => {
                  const st = meta.statsMap.get(node.id)
                  const kind = statusKindOf(st)
                  const depthColor = DEPTH_COLORS[Math.min(relDepth, DEPTH_COLORS.length - 1)]
                  const isCollapsed = contCollapsed.has(node.id)
                  const isEmptyParent = !!st?.hasChildren && !researchNodeHasOwnScaffold(node.content)
                  return (
                    <article
                      key={node.id}
                      id={'history-node-' + node.id}
                      aria-label={'历史章节：' + node.title}
                      className={`research-cont-node research-cont-depth-${Math.min(relDepth, 4)}`}
                      style={{
                        marginLeft: relDepth > 0 ? `${Math.min(relDepth, 4) * 20}px` : undefined,
                        borderLeft: relDepth > 0 ? `2.5px solid color-mix(in srgb, ${depthColor} 42%, transparent)` : undefined,
                        paddingLeft: relDepth > 0 ? '12px' : undefined,
                      }}
                    >
                      <div className="research-cont-head">
                        {st?.hasChildren ? (
                          <button
                            type="button"
                            className="research-cont-toggle"
                            aria-label={isCollapsed ? `展开${node.title}下级` : `折叠${node.title}下级`}
                            onClick={() =>
                              setContCollapsed(old => {
                                const next = new Set(old)
                                if (next.has(node.id)) next.delete(node.id)
                                else next.add(node.id)
                                return next
                              })
                            }
                          >
                            {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                          </button>
                        ) : (
                          <span className="research-cont-dot-slot" aria-hidden="true">
                            <span className={`research-fill-dot is-${kind}`} />
                          </span>
                        )}
                        <span
                          className="research-cont-num"
                          style={{
                            background: `color-mix(in srgb, ${depthColor} 13%, var(--card))`,
                            color: depthColor,
                          }}
                        >
                          {meta.numMap.get(node.id)}
                        </span>
                        <h2 className="research-cont-title-text">{node.title}</h2>
                        <div className="research-cont-head-actions">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px] text-muted-foreground"
                            onClick={() => {
                              setReadMode('focus')
                              selectNode(node.id, { forceRoot: true })
                            }}
                          >
                            单章聚焦
                          </Button>
                        </div>
                      </div>
                      {isEmptyParent ? (
                        <div className="research-cont-empty-parent">
                          <span>
                            分组主题（下含 {st?.childrenCount || 0} 个直接子分支，进度 {st?.filled || 0}/{st?.total || 0}）
                          </span>
                        </div>
                      ) : (
                        <div className="research-cont-body">
                          {researchDocumentIsEmpty(node.content) ? (
                            <p className="research-empty-chapter">暂无内容</p>
                          ) : (
                            <div className="research-editor-surface">
                              <NativeResearchEditor
                                id={'history-' + node.id}
                                owner={owner}
                                value={node.content}
                                editable={false}
                                hideToolbar={true}
                                onChange={() => {}}
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            )}

            <section className="research-history-attachments" aria-label="此版本附件">
              <h2>此版本附件</h2>
              {snapshot.attachments?.length ? (
                <div className="research-history-attachment-list">
                  {snapshot.attachments.map(f => (
                    <a key={f.id} href={f.url} target="_blank" rel="noreferrer">
                      {f.name}
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">此版本没有关联附件。</p>
              )}
            </section>
          </div>
        </div>
      </DocumentWorkspace>
    </section>
  )
}
