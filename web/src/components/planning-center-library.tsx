import { useState } from 'react'
import { Archive, ArchiveRestore, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { PageSearch } from '@capability-ui/page-search'
import { ProjectLibraryPanel } from '@capability-ui/project-library'
import { NestedTable, type NestedTableProps } from '@capability-table/data-table'
import { Button } from '@capability-ui/button'
import { Select } from '@capability-ui/select'
import { Input } from '@capability-ui/input'
import { Badge } from '@capability-ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { pcPost, type PcMeta, type PcProjectDetail, type PcProjectSummary, type PcStylePack } from '@/lib/planning-center'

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

const presetLabel: Record<string, string> = {
  'system-v4': '系统企划 V4.0',
  'compact-single': '精简单品快报',
  blank: '空白企划',
}

export function PlanningCenterLibrary({
  items,
  archived,
  onArchivedChange,
  busy,
  meta,
  activePacks,
  onOpen,
  onChanged,
  createOpen,
  onCreateOpenChange,
}: {
  items: PcProjectSummary[]
  archived: string
  onArchivedChange: (v: string) => void
  busy: boolean
  meta: PcMeta | null
  activePacks: PcStylePack[]
  onOpen: (id: string) => void
  onChanged: () => Promise<void>
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
}) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [name, setName] = useState('')
  const [preset, setPreset] = useState('system-v4')
  const [themePackId, setThemePackId] = useState('builtin-tech-blue')
  const [researchId, setResearchId] = useState('__none__')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const rows = items.filter(p => p.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const packMap = new Map(activePacks.map(p => [p.id, p]))

  const handleCreate = async () => {
    if (!name.trim()) {
      setError('请输入企划项目名称。')
      return
    }
    setSaving(true)
    setError('')
    try {
      const created = await pcPost<PcProjectDetail>('/projects', {
        name: name.trim(),
        preset,
        themePackId,
        researchProjectId: researchId === '__none__' ? '' : researchId,
      })
      setName('')
      setResearchId('__none__')
      onCreateOpenChange(false)
      await onChanged()
      onOpen(created.id)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleManage = async (project: PcProjectSummary, action: 'archive' | 'unarchive' | 'delete') => {
    setSaving(true)
    setError('')
    try {
      await pcPost(`/projects/${project.id}/manage`, { action, revision: project.revision })
      await onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const columns: NestedTableProps<PcProjectSummary>['columns'] = [
    {
      title: '企划名称',
      dataIndex: 'name',
      key: 'name',
      width: 260,
      sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }),
      render: (_, p) => (
        <div className="flex flex-col gap-0.5">
          <Button variant="link" className="h-auto! justify-start px-0 text-left whitespace-normal!" onClick={() => onOpen(p.id)}>
            {p.name}
          </Button>
          {p.research_project_name ? (
            <span className="text-xs text-muted-foreground">关联调研：{p.research_project_name}</span>
          ) : null}
        </div>
      ),
    },
    {
      title: '模板预设',
      width: 135,
      render: (_, p) => <Badge variant="secondary">{presetLabel[p.preset] || p.preset}</Badge>,
    },
    {
      title: '全局配色包',
      width: 170,
      render: (_, p) => {
        const pk = packMap.get(p.theme_pack_id)
        return (
          <span className="inline-flex items-center gap-1.5 text-xs">
            <span className="inline-block size-3 rounded-sm border" style={{ backgroundColor: `#${pk?.theme.accentPrimary || '2B60FF'}` }} />
            <span className="truncate">{pk?.name || '默认配色'}</span>
          </span>
        )
      },
    },
    {
      title: '纳入 PPT 页数',
      width: 120,
      render: (_, p) => (
        <span className="tabular-nums text-sm">
          {p.enabledCount} <span className="text-muted-foreground">/ {p.totalCount} 板块</span>
        </span>
      ),
    },
    {
      title: 'PPT 导出',
      width: 95,
      render: (_, p) => <span className="tabular-nums text-xs text-muted-foreground">{p.exportCount} 次</span>,
    },
    {
      title: '更新时间',
      dataIndex: 'updated',
      key: 'updated',
      width: 165,
      defaultSortOrder: 'descend',
      sorter: (a, b) => a.updated.localeCompare(b.updated),
      render: val => formatTime(val),
    },
    {
      title: '操作',
      width: 160,
      render: (_, p) => (
        <div className="flex items-center gap-1">
          <Button size="sm" variant="link" onClick={() => onOpen(p.id)}>进入工作台</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`更多操作：${p.name}`}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void handleManage(p, p.archived ? 'unarchive' : 'archive')}>
                {p.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
                {p.archived ? '恢复项目' : '归档项目'}
              </DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onSelect={() => void handleManage(p, 'delete')}>
                <Trash2 className="size-4" />
                移出列表
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ]

  return (
    <>
      {error ? <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p> : null}
      <ProjectLibraryPanel
        aria-label="企划中心项目列表"
        toolbar={
          <>
            <PageSearch aria-label="搜索企划名称" placeholder="搜索企划项目…" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} />
            <Select
              label="项目状态"
              value={archived}
              onValueChange={v => { onArchivedChange(v); setPage(1) }}
              options={[
                { value: '0', label: '进行中企划' },
                { value: '1', label: '已归档企划' },
              ]}
            />
            <span className="capability-library-count">{rows.length} 个企划</span>
          </>
        }
      >
        <NestedTable<PcProjectSummary>
          label="企划中心列表"
          rowKey="id"
          columns={columns}
          dataSource={rows}
          loading={busy || saving}
          scroll={{ x: 1080 }}
          locale={{ emptyText: search.trim() ? '没有符合条件的企划项目' : '还没有企划，点击右上角「新建企划」开始编排 PPT 板块。' }}
          pagination={{
            current: Math.min(page, Math.max(1, Math.ceil(rows.length / size))),
            pageSize: size,
            total: rows.length,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: total => `共 ${total} 个企划`,
          }}
          onChange={p => { setPage(p.current || 1); setSize(p.pageSize || 10) }}
        />
      </ProjectLibraryPanel>

      <Dialog open={createOpen} onOpenChange={open => { if (!saving) onCreateOpenChange(open) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Plus className="size-4 text-primary" />新建企划项目</DialogTitle>
            <DialogDescription>按模板预设初始化 PPT 板块目录，后续可随时增删勾选板块、切换全局配色与单页真版式。</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium">
              企划名称 *
              <Input placeholder="例如：新一代智慧无纸化会议系统企划" value={name} onChange={e => setName(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              模板预设
              <Select
                label="选择模板预设"
                value={preset}
                onValueChange={setPreset}
                options={(meta?.presets || [
                  { id: 'system-v4', name: '系统企划 V4.0（完整 6 大章）' },
                  { id: 'compact-single', name: '精简单品快报（12 页核心干货）' },
                  { id: 'blank', name: '空白企划（自定义板块）' },
                ]).map(p => ({ value: p.id, label: p.name }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              初始整体配色主题
              <Select
                label="选择全局配色主题"
                value={themePackId}
                onValueChange={setThemePackId}
                options={activePacks.map(p => ({ value: p.id, label: p.name }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              关联本人调研项目（可选，用于 02/03 章只读引用摘要）
              <Select
                label="关联调研项目"
                value={researchId}
                onValueChange={setResearchId}
                options={[
                  { value: '__none__', label: '暂不关联调研项目' },
                  ...(meta?.researchProjects || []).map(r => ({ value: r.id, label: r.name })),
                ]}
              />
            </label>
            {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => onCreateOpenChange(false)}>取消</Button>
            <Button disabled={saving || !name.trim()} onClick={() => void handleCreate()}>
              {saving ? '创建中…' : '创建并进入工作台'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
