import type { ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, CircleAlert, Copy, Download, FileUp, MoreHorizontal, Plus } from 'lucide-react'
import { PageSearch } from '@capability-ui/page-search'
import { StatusDot } from '@capability-ui/status-badge'
import { Button } from '@capability-ui/button'
import { actionToast } from '@capability-ui/action-toast'
import { Input } from '@capability-ui/input'
import { Textarea } from '@capability-ui/textarea'
import { Select } from '@capability-ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { NestedTable, type NestedTableProps } from '@capability-table/data-table'
import {
  exportPlanningDirTemplateJson,
  parsePlanningDirTemplateImport,
  planningDirTemplateApi,
  type DirSection,
  type DirTemplateSummary,
  type DirTemplateVersionInfo,
} from '@/lib/planning-directory-templates'

type Dialogs =
  | { kind: 'create' }
  | { kind: 'duplicate'; source: DirTemplateSummary }
  | { kind: 'edit'; source: DirTemplateSummary }
  | { kind: 'import'; sections: DirSection[]; fileName: string }
  | { kind: 'confirm'; source: DirTemplateSummary; action: 'disable' | 'delete' | 'unset_default' }
  | { kind: 'apply_version'; source: DirTemplateSummary; version: DirTemplateVersionInfo }

const formatTime = (value: string) =>
  new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

const stateOf = (item: DirTemplateSummary) =>
  item.enabled ? 'enabled' : item.activeVersionId ? 'disabled' : 'draft'

const otherVersionCount = (item: DirTemplateSummary) =>
  Math.max(0, item.versionCount - (item.activeVersionId ? 1 : 0))

export function PlanningDirectoryTemplatesList({
  canManage,
  categorySwitcher,
  onOpen,
}: {
  canManage: boolean
  categorySwitcher?: ReactNode
  onOpen: (id: string, mode?: 'draft', versionId?: string) => void
}) {
  const [items, setItems] = useState<DirTemplateSummary[] | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [versionsCache, setVersionsCache] = useState<Record<string, DirTemplateVersionInfo[]>>({})
  const [versionsError, setVersionsError] = useState<Record<string, string>>({})
  const [dialog, setDialog] = useState<Dialogs | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [importError, setImportError] = useState<{ fileName: string; message: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)

  const loadVersions = useCallback((tid: string) => {
    setVersionsError(old => ({ ...old, [tid]: '' }))
    void planningDirTemplateApi.detail(tid).then(
      detail => {
        setVersionsCache(old => ({ ...old, [tid]: detail.versions }))
      },
      reason => {
        setVersionsError(old => ({ ...old, [tid]: reason instanceof Error ? reason.message : '读取版本失败' }))
      },
    )
  }, [])

  const refresh = useCallback(async () => {
    const result = await planningDirTemplateApi.list()
    setItems(result.items)
    if (expandedId && result.items.some(i => i.id === expandedId && otherVersionCount(i) > 0)) {
      loadVersions(expandedId)
    } else if (expandedId) {
      setExpandedId(null)
    }
  }, [expandedId, loadVersions])

  useEffect(() => {
    let active = true
    void planningDirTemplateApi.list().then(
      result => {
        if (active) setItems(result.items)
      },
      reason => {
        if (active) setError(reason instanceof Error ? reason.message : '读取企划目录模版失败')
      },
    )
    return () => {
      active = false
    }
  }, [])

  const run = async (task: () => Promise<unknown>, done?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await task()
      await refresh()
      if (done) { setNotice(done); actionToast.success(done) }
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : '操作失败'
      setError(msg)
      actionToast.error('操作失败', msg)
    } finally {
      setBusy(false)
    }
  }

  const open = (next: Dialogs, nextName = '', nextDescription = '') => {
    setName(nextName)
    setDescription(nextDescription)
    setError('')
    setDialog(next)
  }

  const act = (item: DirTemplateSummary, action: string, message: string) =>
    void run(() => planningDirTemplateApi.status(item.id, { action, revision: item.revision }), message)

  const exportItem = (item: DirTemplateSummary) =>
    void run(async () => {
      const detail = await planningDirTemplateApi.detail(item.id)
      const sections = detail.activeSections || detail.draft?.sections
      if (!sections) throw Error('该目录模版没有可导出的章节内容。')
      exportPlanningDirTemplateJson(
        { name: detail.name, description: detail.description, version: detail.activeSections ? detail.activeVersion : null },
        sections,
      )
    })

  const choose = async (upload: File) => {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const parsed = await parsePlanningDirTemplateImport(upload)
      setImportError(null)
      open({ kind: 'import', sections: parsed.sections, fileName: upload.name }, parsed.name, parsed.description)
    } catch (reason) {
      setImportError({
        fileName: upload.name,
        message: reason instanceof Error ? reason.message : '无法读取目录模版文件，请重新选择。',
      })
    } finally {
      setBusy(false)
    }
  }

  const submit = () => {
    if (!dialog) return
    const current = dialog
    const base = { name, description }
    void run(
      async () => {
        if (current.kind === 'create') {
          const created = await planningDirTemplateApi.create({ ...base, action: 'create' })
          setDialog(null)
          onOpen(created.id, 'draft')
          return
        }
        if (current.kind === 'duplicate') {
          await planningDirTemplateApi.create({ ...base, action: 'duplicate', sourceTemplateId: current.source.id })
        }
        if (current.kind === 'edit') {
          await planningDirTemplateApi.update(current.source.id, { ...base, revision: current.source.revision })
        }
        if (current.kind === 'import') {
          await planningDirTemplateApi.create({ ...base, action: 'import', sections: current.sections })
        }
        if (current.kind === 'confirm') {
          if (current.action === 'delete') {
            await planningDirTemplateApi.remove(current.source.id, current.source.revision)
          } else {
            await planningDirTemplateApi.status(current.source.id, {
              action: current.action,
              revision: current.source.revision,
            })
          }
        }
        if (current.kind === 'apply_version') {
          await planningDirTemplateApi.apply(current.source.id, {
            versionId: current.version.id,
            revision: current.source.revision,
            enable: !current.source.enabled ? true : undefined,
          })
        }
        setDialog(null)
      },
      current.kind === 'import'
        ? '已导入为未发布模版，发布并显式应用后才会对外生效。'
        : current.kind === 'duplicate'
          ? '已复制为未发布模版。'
          : current.kind === 'apply_version'
            ? `已将「${current.source.name}」切换为 V${current.version.version} 当前生效版。`
            : current.kind === 'confirm' && current.action === 'delete'
              ? `已永久删除「${current.source.name}」。`
              : '操作已完成。',
    )
  }

  const rows = useMemo(
    () =>
      (items || []).filter(item => {
        const matches =
          !query.trim() ||
          (item.name + item.description).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
        const state =
          status === 'all' ||
          (status === 'enabled' && item.enabled) ||
          (status === 'disabled' && !item.enabled && !!item.activeVersionId) ||
          (status === 'draft' && !item.activeVersionId)
        return matches && state
      }),
    [items, query, status],
  )

  const handleExpand = (isOpen: boolean, record: DirTemplateSummary) => {
    if (isOpen) {
      setExpandedId(record.id)
      loadVersions(record.id)
    } else if (expandedId === record.id) {
      setExpandedId(null)
    }
  }

  const renderVersionSubTable = (tpl: DirTemplateSummary) => {
    if (versionsError[tpl.id]) {
      return (
        <div className="templates-nested-wrap">
          <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
            <span>{versionsError[tpl.id]}</span>
            <Button size="sm" variant="link" className="h-auto p-0 text-xs" onClick={() => loadVersions(tpl.id)}>
              重试
            </Button>
          </div>
        </div>
      )
    }
    const allVersions = versionsCache[tpl.id]
    const activeCreated = allVersions?.find(v => v.id === tpl.activeVersionId)?.created || ''
    const others = (allVersions || []).filter(v => v.id !== tpl.activeVersionId)
    return (
      <div className="templates-nested-wrap">
        <div className="templates-nested-card">
          <NestedTable<DirTemplateVersionInfo>
            label={`${tpl.name}历史版本`}
            rowKey="id"
            dataSource={others}
            loading={!allVersions}
            pagination={false}
            locale={{ emptyText: '暂无其他已发布版本' }}
            scroll={{ x: 700 }}
            columns={[
              {
                title: '版本号',
                dataIndex: 'version',
                width: 130,
                render: (_, v) => {
                  const isNewer = !tpl.activeVersionId || (activeCreated && v.created > activeCreated)
                  return (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="font-mono text-xs font-medium text-foreground tabular-nums">V{v.version}</span>
                      {isNewer ? <span className="templates-micro-tag">未生效</span> : null}
                    </span>
                  )
                },
              },
              {
                title: '版本说明',
                dataIndex: 'note',
                render: (_, v) => (
                  <span className="text-xs text-muted-foreground wrap-anywhere">{v.note || '无版本说明'}</span>
                ),
              },
              {
                title: '目录规模',
                width: 135,
                render: (_, v) => (
                  <span className="whitespace-nowrap text-xs tabular-nums">
                    {v.chapterCount} 章 · {v.enabledCount}/{v.sectionCount} 页
                  </span>
                ),
              },
              {
                title: '发布人',
                dataIndex: 'actor',
                width: 110,
                render: (_, v) => <span className="text-xs text-muted-foreground">{v.actor || '—'}</span>,
              },
              {
                title: '发布时间',
                dataIndex: 'created',
                width: 155,
                render: (_, v) => <span className="text-xs text-muted-foreground tabular-nums">{formatTime(v.created)}</span>,
              },
              {
                title: '操作',
                width: canManage ? 225 : 80,
                render: (_, v) => (
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    <Button size="sm" variant="link" className="h-6 px-1 text-xs" onClick={() => onOpen(tpl.id, undefined, v.id)}>
                      预览
                    </Button>
                    {canManage ? (
                      <>
                        <Button
                          size="sm"
                          variant="link"
                          className="h-6 px-1 text-xs"
                          disabled={busy}
                          onClick={() => open({ kind: 'apply_version', source: tpl, version: v })}
                        >
                          设为当前生效
                        </Button>
                        <Button
                          size="sm"
                          variant="link"
                          className="h-6 px-1 text-xs text-muted-foreground hover:text-foreground"
                          disabled={busy}
                          onClick={() => onOpen(tpl.id, 'draft', v.id)}
                        >
                          基于此版编辑
                        </Button>
                      </>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </div>
    )
  }

  const columns: NestedTableProps<DirTemplateSummary>['columns'] = [
    {
      title: '模版名称',
      dataIndex: 'name',
      key: 'name',
      width: 340,
      render: (_, i) => (
        <div className="min-w-0 space-y-0.5 py-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="link"
              className="capability-record-name h-auto! whitespace-normal! px-0 text-left font-medium wrap-anywhere"
              onClick={() => onOpen(i.id)}
            >
              {i.name}
            </Button>
            {i.isDefault ? <span className="templates-micro-tag">默认</span> : null}
            {i.builtin ? <span className="text-[11px] text-muted-foreground">内置</span> : null}
            {i.versionCount > 1 ? (
              <span className="text-[11px] text-muted-foreground tabular-nums">· {i.versionCount} 个版本</span>
            ) : null}
          </div>
          {i.description ? (
            <p className="line-clamp-1 max-w-[30rem] text-xs text-muted-foreground" title={i.description}>
              {i.description}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      title: '生效版本',
      dataIndex: 'activeVersion',
      key: 'version',
      width: 110,
      render: (_, i) =>
        i.activeVersion ? (
          <span className="font-mono text-xs font-medium text-foreground tabular-nums">V{i.activeVersion}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      title: '状态',
      key: 'status',
      width: 110,
      render: (_, i) => (
        <StatusDot domain="template" value={stateOf(i)} className="text-xs font-normal text-foreground">
          {i.enabled ? '已启用' : i.activeVersionId ? '已停用' : '未发布'}
        </StatusDot>
      ),
    },
    {
      title: '目录规模',
      key: 'counts',
      width: 140,
      render: (_, i) => (
        <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
          {i.chapterCount} 章 · {i.enabledCount}/{i.sectionCount} 页
        </span>
      ),
    },
    {
      title: '更新时间',
      dataIndex: 'updated',
      key: 'updated',
      width: 160,
      render: (_, i) => <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">{formatTime(i.updated)}</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: canManage ? 160 : 80,
      render: (_, i) => {
        const canDelete = !i.enabled && !i.isDefault
        return (
          <div className="flex items-center gap-1 whitespace-nowrap">
            <Button size="sm" variant="link" className="h-7 px-1.5 text-xs" onClick={() => onOpen(i.id)}>
              预览
            </Button>
            {canManage ? (
              <>
                <Button size="sm" variant="link" className="h-7 px-1.5 text-xs" onClick={() => onOpen(i.id, 'draft')}>
                  编辑
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label={'更多操作：' + i.name} disabled={busy}>
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => open({ kind: 'duplicate', source: i }, i.name + '（副本）', i.description)}>
                      <Copy />
                      复制为新模版
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => open({ kind: 'edit', source: i }, i.name, i.description)}>
                      编辑名称与说明
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => exportItem(i)}>
                      <Download />
                      导出 JSON
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {i.isDefault ? (
                      <DropdownMenuItem onSelect={() => open({ kind: 'confirm', source: i, action: 'unset_default' })}>
                        取消默认
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        disabled={!i.enabled || !i.activeVersionId}
                        onSelect={() => act(i, 'set_default', '已设为默认企划目录模版，新建企划默认选用。')}
                      >
                        设为默认
                      </DropdownMenuItem>
                    )}
                    {i.enabled ? (
                      <DropdownMenuItem disabled={i.isDefault} onSelect={() => open({ kind: 'confirm', source: i, action: 'disable' })}>
                        停用
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        disabled={!i.activeVersionId}
                        onSelect={() => act(i, 'enable', '已启用，企划中心新建项目可选用。')}
                      >
                        启用
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={!canDelete}
                      onSelect={() => open({ kind: 'confirm', source: i, action: 'delete' })}
                    >
                      {canDelete ? '删除模版' : '删除（请先停用）'}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}
          </div>
        )
      },
    },
  ]

  const confirm = dialog?.kind === 'confirm' ? dialog : null
  const applyTarget = dialog?.kind === 'apply_version' ? dialog : null
  const validExpandedKeys = expandedId && rows.some(r => r.id === expandedId && otherVersionCount(r) > 0) ? [expandedId] : []

  return (
    <section className="research-templates-list flex min-w-0 flex-col" aria-label="企划目录模版列表">
      {/* macOS 单窗口顶栏：左侧分类分段，右侧导入与新建（无重复顶部默认横条） */}
      <div className="templates-window-header">
        <div className="flex min-w-0 items-center">{categorySwitcher}</div>
        {canManage ? (
          <div className="research-template-toolbar-actions">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
              <FileUp />
              导入 JSON
            </Button>
            <Button size="sm" disabled={busy} onClick={() => open({ kind: 'create' })}>
              <Plus />
              新建目录模版
            </Button>
          </div>
        ) : null}
      </div>

      {notice ? (
        <p role="status" className="border-b border-border bg-muted/35 px-4 py-2 text-xs text-muted-foreground">
          {notice}
        </p>
      ) : null}

      {importError ? (
        <div role="alert" className="flex flex-wrap items-start justify-between gap-3 border-b border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs">
          <div className="flex min-w-0 gap-2">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium text-destructive">导入失败，未创建模版</p>
              <p className="text-muted-foreground wrap-anywhere">
                {importError.fileName}：{importError.message}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => file.current?.click()}>
              重新选择文件
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setImportError(null)}>
              关闭
            </Button>
          </div>
        </div>
      ) : null}

      {error && !dialog ? (
        <p role="alert" className="border-b border-border bg-destructive/8 px-4 py-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {/* 单行简洁筛选栏 */}
      <div className="templates-window-toolbar">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <PageSearch
            aria-label="搜索企划目录模版"
            placeholder="搜索企划目录模版…"
            value={query}
            onChange={e => {
              setQuery(e.target.value)
              setPage(1)
            }}
          />
          {canManage ? (
            <Select
              label="模版状态"
              value={status}
              onValueChange={v => {
                setStatus(v)
                setPage(1)
              }}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'enabled', label: '已启用' },
                { value: 'disabled', label: '已停用' },
                { value: 'draft', label: '未发布' },
              ]}
            />
          ) : null}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">共 {rows.length} 个模版</span>
      </div>

      <NestedTable<DirTemplateSummary>
        label="企划目录模版"
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={items === null && !error}
        locale={{ emptyText: canManage ? '没有符合条件的企划目录模版。' : '当前暂无已启用的企划目录模版。' }}
        scroll={{ x: 880 }}
        pagination={{
          current: page,
          pageSize,
          total: rows.length,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50],
          showTotal: total => `共 ${total} 条记录`,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage)
            setPageSize(nextSize)
          },
        }}
        expandable={{
          expandedRowRender: renderVersionSubTable,
          expandedRowKeys: validExpandedKeys,
          rowExpandable: r => otherVersionCount(r) > 0,
          expandRowByClick: false,
          columnWidth: 40,
          onExpand: handleExpand,
          expandIcon: ({ expanded, onExpand, record }) =>
            otherVersionCount(record) > 0 ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={(expanded ? '收起' : '展开') + '历史版本：' + record.name}
                onClick={event => {
                  event.stopPropagation()
                  onExpand(record, event)
                }}
              >
                {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </Button>
            ) : (
              <span className="inline-block w-7" />
            ),
        }}
      />

      <p className="border-t border-border/70 bg-muted/20 px-4 py-2.5 text-[11.5px] text-muted-foreground">
        空白企划作为「企划中心」新建项目时的内置选项，无需在此维护；修改、停用或删除已停用模版不影响已创建项目。
      </p>

      <input
        ref={file}
        hidden
        type="file"
        accept=".json"
        aria-label="导入企划目录模版文件"
        onChange={e => {
          const upload = e.target.files?.[0]
          e.target.value = ''
          if (upload) void choose(upload)
        }}
      />

      <Dialog
        open={!!dialog}
        onOpenChange={next => {
          if (!busy && !next) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {applyTarget
                ? `将 V${applyTarget.version.version} 设为当前生效版？`
                : dialog?.kind === 'create'
                  ? '新建企划目录模版'
                  : dialog?.kind === 'duplicate'
                    ? '复制企划目录模版'
                    : dialog?.kind === 'edit'
                      ? '编辑名称与说明'
                      : dialog?.kind === 'import'
                        ? '导入为新目录模版'
                        : confirm?.action === 'delete'
                          ? '确认永久删除模版？'
                          : confirm?.action === 'disable'
                            ? '停用目录模版？'
                            : '取消默认模版？'}
            </DialogTitle>
            <DialogDescription>
              {applyTarget
                ? `切换后，后续新建企划选用「${applyTarget.source.name}」时将使用 V${applyTarget.version.version}（${applyTarget.version.chapterCount} 章 · ${applyTarget.version.enabledCount}/${applyTarget.version.sectionCount} 页）；已创建的企划项目不受影响。`
                : confirm
                  ? confirm.action === 'delete'
                    ? `将永久删除「${confirm.source.name}」及其全部历史版本（共 ${confirm.source.versionCount} 个版本），删除后无法恢复。已创建的企划项目不受影响。`
                    : confirm.action === 'disable'
                      ? `停用「${confirm.source.name}」后新建企划将不可选用，已有企划项目不受影响。停用后可重新启用或彻底删除。`
                      : `取消「${confirm.source.name}」的默认状态后，新建企划将不再默认选中此模版。`
                  : dialog?.kind === 'import'
                    ? `已解析「${dialog.fileName}」共 ${dialog.sections.length} 页。导入后先存为未发布状态，发布并应用后才会生效。`
                    : '新建或复制后为未发布状态，不会影响现有企划项目或当前默认模版。'}
            </DialogDescription>
          </DialogHeader>
          {dialog && !confirm && !applyTarget ? (
            <div className="grid gap-3">
              <label className="grid gap-1.5 text-sm">
                模版名称
                <Input
                  aria-label="模版名称"
                  maxLength={120}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="例如：系统企划 V4.1 或 硬件新品专项目录"
                />
              </label>
              <label className="grid gap-1.5 text-sm">
                说明（选填）
                <Textarea
                  aria-label="模版说明"
                  rows={3}
                  maxLength={500}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="简述该目录模版的适用产品线或汇报场景…"
                />
              </label>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>
              取消
            </Button>
            <Button
              variant={confirm?.action === 'delete' ? 'destructive' : 'default'}
              disabled={busy || (!confirm && !applyTarget && !name.trim())}
              onClick={submit}
            >
              {busy
                ? '正在处理…'
                : applyTarget
                  ? '确认设为生效'
                  : confirm?.action === 'delete'
                    ? '确认永久删除'
                    : '确认'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
