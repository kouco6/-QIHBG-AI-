import { formatListTime as formatTime } from '@/lib/format-time'
import { lazy, Suspense, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'
import { PageSearch } from '@capability-ui/page-search'
import { ProjectLibraryPanel } from '@capability-ui/project-library'
import { NestedTable, type NestedTableProps } from '@capability-table/data-table'
import { Button } from '@capability-ui/button'
import { BusyLabel } from '@capability-ui/loading-indicator'
import { actionToast } from '@capability-ui/action-toast'
import { Select } from '@capability-ui/select'
import { Badge } from '@capability-ui/badge'
import { StatusBadge, StatusDot } from '@capability-ui/status-badge'
import { ReviewStage } from '@capability-ui/review-stage'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { platformApi } from '@/lib/platform-api'
import { REVIEW_API, reviewPost, type Minutes, type PlanningCenterSnapshot, type Review, type Workflow, type WorkflowInfo } from '@/lib/reviews'
import { type PcProjectSummary } from '@/lib/planning-center'
import { WorkflowActions } from './workflow-actions'

const PlanningSlideViewer = lazy(() =>
  import('./planning-slide-viewer').then(m => ({ default: m.PlanningSlideViewer })),
)

type HistoryVersion = {
  major: number
  minor: number
  created: string
  review: { id: string; level: string; status: string; minutes: Minutes | null } | null
}


const presetLabel: Record<string, string> = {
  'system-v4': '系统企划 V4.0',
  'compact-single': '精简单品快报',
  blank: '空白企划',
}

const stageOf = (w?: Workflow | null): 'content' | 'internal' | 'final' | 'done' =>
  w?.state === 'internal'
    ? 'internal'
    : w?.state === 'final'
      ? 'final'
      : w && ['ended', 'established', 'transferred'].includes(w.state)
        ? 'done'
        : 'content'

export function PlanningCenterLibrary({
  owner,
  items,
  busy,
  onOpen,
  onChanged,
}: {
  owner: string
  items: PcProjectSummary[]
  busy: boolean
  onOpen: (id: string) => void
  onChanged: () => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [histories, setHistories] = useState<Record<string, HistoryVersion[]>>({})
  const [historyError, setHistoryError] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState<PcProjectSummary | null>(null)
  const [filing, setFiling] = useState<PcProjectSummary | null>(null)
  const [filingRevision, setFilingRevision] = useState<number | null>(null)
  const [filingBusy, setFilingBusy] = useState(false)
  const [filingError, setFilingError] = useState('')
  const [historicView, setHistoricView] = useState<{
    title: string
    version: string
    snapshot: Review['snapshot']
  } | null>(null)
  const [historicBusy, setHistoricBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!filing) return
    let active = true
    void platformApi<WorkflowInfo>(`${REVIEW_API}/subjects/${filing.id}`)
      .then(info => {
        if (active) setFilingRevision(info.revision)
      })
      .catch(e => {
        if (active) setFilingError((e as Error).message)
      })
    return () => {
      active = false
    }
  }, [filing])

  const loadHistory = (pid: string) => {
    setHistoryError(old => ({ ...old, [pid]: '' }))
    void platformApi<{ items: HistoryVersion[] }>(`${REVIEW_API}/progress/${pid}/versions`)
      .then(r => setHistories(old => ({ ...old, [pid]: r.items })))
      .catch(e => setHistoryError(old => ({ ...old, [pid]: (e as Error).message })))
  }

  useEffect(() => {
    if (!expandedId) return
    const frame = requestAnimationFrame(() => loadHistory(expandedId))
    return () => cancelAnimationFrame(frame)
  }, [expandedId, items])

  const openHistoryVersion = async (p: PcProjectSummary, major: number, minor: number) => {
    if (historicBusy) return
    setHistoricBusy(true)
    setError('')
    try {
      const r = await platformApi<{ content: Review['snapshot'] }>(`${REVIEW_API}/progress/${p.id}/versions/${major}.${minor}`)
      setHistoricView({
        title: p.name,
        version: `V${major}.${minor}`,
        snapshot: r.content,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setHistoricBusy(false)
    }
  }

  const rows = items.filter(p => {
    if (p.workflow?.archived) return false
    const inArchive = Boolean(p.library_archived)
    const stageMatch =
      statusFilter === 'archived'
        ? inArchive
        : !inArchive && (statusFilter === 'all' || stageOf(p.workflow) === statusFilter)
    if (!stageMatch) return false
    const q = search.trim().toLocaleLowerCase()
    return !q || p.name.toLocaleLowerCase().includes(q)
  })

  const expanded = rows.some(p => p.id === expandedId && !!p.history_count) ? expandedId : null

  const historyTable = (p: PcProjectSummary) => {
    if (historyError[p.id]) {
      return (
        <div role="alert" className="flex items-center gap-2 py-2 text-xs text-destructive">
          <span>{historyError[p.id]}</span>
          <Button size="sm" variant="link" onClick={() => loadHistory(p.id)}>
            重试
          </Button>
        </div>
      )
    }
    return (
      <div className="border-l-2 border-primary/40 pl-3">
        <NestedTable<HistoryVersion>
          label={`${p.name}历史业务版本`}
          rowKey={v => `${v.major}.${v.minor}`}
          dataSource={histories[p.id] || []}
          loading={!histories[p.id]}
          pagination={false}
          scroll={{ x: 680 }}
          columns={[
            {
              title: '历史业务版本',
              dataIndex: 'major',
              width: 120,
              render: (_, v) => <span className="font-mono text-xs font-semibold tabular-nums">V{v.major}.{v.minor}</span>,
            },
            {
              title: '评审阶段',
              width: 125,
              render: (_, v) => (v.review ? <ReviewStage level={v.review.level} /> : <span className="text-xs text-muted-foreground">暂无评审</span>),
            },
            {
              title: '评审结论',
              width: 125,
              render: (_, v) =>
                v.review?.minutes ? (
                  <StatusBadge domain="outcome" value={v.review.minutes.outcome} />
                ) : v.review ? (
                  <span className="text-xs text-muted-foreground">待评审</span>
                ) : (
                  <span className="text-xs text-muted-foreground">暂无结果</span>
                ),
            },
            {
              title: '归档时间',
              dataIndex: 'created',
              width: 165,
              render: val => <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatTime(val)}</span>,
            },
            {
              title: '操作',
              width: 175,
              render: (_, v) => (
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="sm"
                    variant="link"
                    disabled={historicBusy}
                    onClick={() => void openHistoryVersion(p, v.major, v.minor)}
                  >
                    查看历史稿
                  </Button>
                  <Button
                    size="sm"
                    variant="link"
                    disabled={!v.review}
                    onClick={() => {
                      if (v.review) location.hash = `planning/reviews/${v.review.id}`
                    }}
                  >
                    评审详情
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </div>
    )
  }

  const columns: NestedTableProps<PcProjectSummary>['columns'] = [
    {
      title: '企划项目',
      dataIndex: 'name',
      key: 'name',
      width: 280,
      sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
      render: (_, p) => (
        <div className="flex flex-col gap-0.5">
          <Button
            variant="link"
            className="capability-library-name h-auto! justify-start px-0 text-left whitespace-normal!"
            onClick={() => onOpen(p.id)}
          >
            {p.name}
          </Button>
          {p.linkedPublication ? (
            <span className="text-xs text-muted-foreground">
              关联调研：{p.linkedPublication.name} V{p.linkedPublication.major}.{p.linkedPublication.minor}
            </span>
          ) : p.research_project_name ? (
            <span className="text-xs text-muted-foreground">关联调研：{p.research_project_name}</span>
          ) : null}
        </div>
      ),
    },
    {
      title: '版本号',
      width: 88,
      className: 'capability-library-version',
      render: (_, p) => <span className="font-mono text-xs font-semibold tabular-nums">{p.workflow?.version || '—'}</span>,
    },
    {
      title: '任务进度',
      width: 120,
      render: (_, p) => {
        const st = stageOf(p.workflow)
        return (
          <StatusDot domain="research-stage" value={st}>
            {st === 'content' ? '企划中' : undefined}
          </StatusDot>
        )
      },
    },
    {
      title: '目录模版',
      width: 155,
      render: (_, p) => {
        const label = p.template_name || presetLabel[p.preset] || p.preset
        return (
          <Badge variant="secondary" className="max-w-full truncate font-normal">
            {label}
            {p.template_version ? ` V${p.template_version}` : ''}
          </Badge>
        )
      },
    },
    {
      title: '纳入页数',
      width: 100,
      render: (_, p) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {p.enabledCount}
          <span className="text-muted-foreground">/{p.totalCount}页</span>
        </span>
      ),
    },
    {
      title: '需求交接',
      width: 140,
      render: (_, p) => {
        const h = p.handoff
        if (!h) return <span className="text-xs text-muted-foreground">—</span>
        let text = h.statusLabel || '—'
        let color = 'var(--status-neutral-fg)'
        if (h.invalid) {
          text = '交接包失效'
          color = 'var(--status-danger-fg)'
        } else if (h.itemCount === 0) {
          text = '待补录'
          color = 'var(--status-warning-fg)'
        } else if (h.rejectedCount > 0) {
          text = `已退回 ${h.rejectedCount}`
          color = 'var(--status-danger-fg)'
        } else if (h.pendingCount > 0) {
          text = `待承接 ${h.pendingCount}/${h.itemCount}`
          color = 'var(--status-warning-fg)'
        } else if (h.splittingCount > 0) {
          text = `拆解中 ${h.acceptedCount + h.splittingCount}/${h.itemCount}`
          color = 'var(--status-info-fg)'
        } else if (h.acceptedCount > 0) {
          text = `已接收 ${h.acceptedCount}/${h.itemCount}`
          color = 'var(--status-info-fg)'
        } else {
          text = '拆解完成'
          color = 'var(--status-success-fg)'
        }
        return (
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-medium" style={{ color }}>{text}</span>
            {h.dispatchCount > 0 ? <span className="text-xs text-muted-foreground">已推送 {h.dispatchCount} 次</span> : null}
          </div>
        )
      },
    },
    {
      title: '更新时间',
      dataIndex: 'updated',
      key: 'updated',
      width: 160,
      defaultSortOrder: 'descend',
      sorter: (a, b) => a.updated.localeCompare(b.updated),
      render: val => <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatTime(val)}</span>,
    },
    {
      title: '操作',
      width: 150,
      render: (_, p) => {
        const st = stageOf(p.workflow)
        const primaryDisabled =
          !p.workflow ||
          (st !== 'content' && st !== 'done' && !p.review_id)
        return (
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="link"
              disabled={primaryDisabled}
              onClick={() => {
                if (st === 'done') {
                  setFilingRevision(null)
                  setFilingError('')
                  setFiling(p)
                } else if (st === 'content') {
                  setSubmitting(p)
                } else if (p.review_id) {
                  location.hash = `planning/reviews/${p.review_id}`
                }
              }}
            >
              {st === 'done' ? (p.library_archived ? '取消归档' : '归档项目') : st === 'content' ? '发起评审' : '查看评审'}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`更多操作：${p.name}`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onOpen(p.id)}>
                  {st === 'done' ? '企划成果（只读）' : '进入工作台'}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { location.hash = `planning/tasks/${p.id}` }}>
                  查看任务进度
                </DropdownMenuItem>
                {st === 'done' && p.review_id ? (
                  <DropdownMenuItem onSelect={() => { location.hash = `planning/reviews/${p.review_id}` }}>
                    评审成果
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      },
    },
  ]

  return (
    <>
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <ProjectLibraryPanel
        aria-label="企划中心项目列表"
        toolbar={
          <>
            <PageSearch
              aria-label="搜索企划名称"
              placeholder="搜索企划项目…"
              value={search}
              onChange={e => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
            <Select
              label="任务状态"
              value={statusFilter}
              onValueChange={v => {
                setStatusFilter(v)
                setPage(1)
              }}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'content', label: '企划中' },
                { value: 'internal', label: '内部评审' },
                { value: 'final', label: '最终评审' },
                { value: 'done', label: '已完成' },
                { value: 'archived', label: '已归档' },
              ]}
            />
            <span className="capability-library-count">{rows.length} 个项目</span>
          </>
        }
      >
        <NestedTable<PcProjectSummary>
          label="企划中心列表"
          rowKey="id"
          columns={columns}
          dataSource={rows}
          loading={busy}
          scroll={{ x: 1240 }}
          locale={{
            emptyText:
              search.trim() || statusFilter !== 'all'
                ? '没有符合条件的企划项目'
                : '暂无进行中企划，请前往「任务进度」新建企划任务。',
          }}
          pagination={{
            current: Math.min(page, Math.max(1, Math.ceil(rows.length / size))),
            pageSize: size,
            total: rows.length,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: total => `共 ${total} 个项目`,
          }}
          onChange={p => {
            setPage(p.current || 1)
            setSize(p.pageSize || 10)
          }}
          expandable={{
            expandedRowRender: historyTable,
            expandedRowKeys: expanded ? [expanded] : [],
            rowExpandable: p => !!p.history_count,
            expandRowByClick: false,
            columnWidth: 36,
            onExpand: (isOpen, p) => setExpandedId(isOpen ? p.id : null),
            expandIcon: ({ expanded: show, onExpand, record }) =>
              record.history_count ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${show ? '收起' : '展开'}历史版本：${record.name}`}
                  onClick={event => {
                    event.stopPropagation()
                    onExpand(record, event)
                  }}
                >
                  {show ? <ChevronDown /> : <ChevronRight />}
                </Button>
              ) : (
                <span className="inline-block w-7" />
              ),
          }}
        />
      </ProjectLibraryPanel>

      {submitting ? (
        <WorkflowActions
          workflow={submitting.workflow}
          pid={submitting.id}
          owner={owner}
          onChanged={onChanged}
          entryOnly
          autoSubmit
          onClose={() => setSubmitting(null)}
          onSubmitted={r => {
            setSubmitting(null)
            location.hash = `planning/reviews/${r.id}`
          }}
        />
      ) : null}

      <Dialog
        open={!!filing}
        onOpenChange={open => {
          if (!open && !filingBusy) setFiling(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{filing?.library_archived ? '取消归档' : '归档项目'}</DialogTitle>
            <DialogDescription>
              {filing?.library_archived
                ? '取消归档后，项目回到企划中心的常规列表。'
                : '归档后，项目收至「已归档」列表，可随时取消归档。正式成果和评审记录继续保留。'}
            </DialogDescription>
          </DialogHeader>
          <p className="break-all font-medium">{filing?.name}</p>
          {filingError ? (
            <p role="alert" className="text-sm text-destructive">
              {filingError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={filingBusy} onClick={() => setFiling(null)}>
              取消
            </Button>
            <Button
              disabled={filingBusy || filingRevision === null}
              onClick={() => {
                if (!filing || filingRevision === null) return
                setFilingBusy(true)
                setFilingError('')
                void reviewPost(`/subjects/${filing.id}/manage`, {
                  action: filing.library_archived ? 'unarchive' : 'archive',
                  revision: filingRevision,
                })
                  .then(async () => {
                    const wasArchived = filing.library_archived
                    const title = filing.name
                    await onChanged()
                    setFiling(null)
                    actionToast.success(wasArchived ? '已取消归档' : '已归档至收纳列表', title)
                  })
                  .catch(e => {
                    setFilingRevision(null)
                    setFilingError(`${(e as Error).message} 请关闭后重新打开。`)
                  })
                  .finally(() => setFilingBusy(false))
              }}
            >
              <BusyLabel busy={filingBusy} busyText="正在保存…">
                {filing?.library_archived ? '确认取消归档' : '确认归档'}
              </BusyLabel>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!historicView} onOpenChange={open => { if (!open) setHistoricView(null) }}>
        <DialogContent className="max-h-[92dvh] w-[min(94vw,980px)] max-w-none! overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>{historicView?.title}</DialogTitle>
              {historicView ? <Badge variant="secondary" className="font-mono tabular-nums">{historicView.version}</Badge> : null}
            </div>
            <DialogDescription>历史业务版本 · 固化内容只读</DialogDescription>
          </DialogHeader>
          {historicView?.snapshot?.kind === 'planning_center' ? (
            <Suspense fallback={<p className="py-6 text-center text-sm text-muted-foreground">正在加载历史版本…</p>}>
              <PlanningSlideViewer snapshot={historicView.snapshot as PlanningCenterSnapshot} />
            </Suspense>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">该历史版本无可读快照。</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
