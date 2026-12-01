import {PageSearch} from '@capability-ui/page-search'
import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Select } from '@capability-ui/select'
import { StatusDot } from '@capability-ui/status-badge'
import { ProjectLibraryPanel } from '@capability-ui/project-library'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@capability-ui/dropdown-menu'
import { NestedTable, type NestedTableProps } from '@capability-table/data-table'
import type { Workflow } from '@/lib/reviews'
import { WorkflowActions } from './workflow-actions'

type ProjectSummary = { id: string; name: string; type: string; archived: number; created: string; updated: string; appliedCount?: number; workflow?: Workflow | null }
const date = (value: string, time = false) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}) })

export function PlanningProjectLibrary({ items, owner, busy, search, onSearch, archived, onArchived, onOpen, onChanged }: {
  items: ProjectSummary[]; owner: string; busy: boolean; search: string; onSearch: (value: string) => void; archived: string; onArchived: (value: string) => void; onOpen: (id: string) => void; onChanged: () => Promise<unknown>
}) {
  const [page, setPage] = useState(1), [size, setSize] = useState(10)
  const rows = items.filter(p => String(p.archived) === archived && p.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const columns: NestedTableProps<ProjectSummary>['columns'] = [
    { title: '企划项目', dataIndex: 'name', key: 'name', width: 260, sorter: (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }), render: (_, p) => <Button variant="link" className="capability-library-name h-auto! whitespace-normal! text-left justify-start px-0" onClick={() => onOpen(p.id)}>{p.name}</Button> },
    { title: '产品类型', width: 100, render: (_, p) => p.type === 'single' ? '单品' : '系统' },
    { title: '版本号', width: 95, className: 'capability-library-version', render: (_, p) => p.workflow?.version || '—' },
    { title: '任务进度', width: 120, render: (_, p) => p.workflow ? <StatusDot domain={p.workflow.archived ? p.workflow.unified ? 'task' : 'lifecycle' : 'workflow'} value={p.workflow.archived ? p.workflow.unified ? 'paused' : 'archived' : p.workflow.state}/> : <span className="text-muted-foreground">独立项目</span> },
    { title: '已应用', width: 95, render: (_, p) => <span className="tabular-nums">{p.appliedCount || 0}<span className="text-muted-foreground"> / 12</span></span> },
    { title: '创建日期', dataIndex: 'created', key: 'created', width: 135, className: 'capability-library-date', sorter: (a, b) => a.created.localeCompare(b.created), render: value => date(value) },
    { title: '更新时间', dataIndex: 'updated', key: 'updated', width: 170, className: 'capability-library-date', defaultSortOrder: 'descend', sorter: (a, b) => a.updated.localeCompare(b.updated), render: value => date(value, true) },
    { title: '操作', width: 265, render: (_, p) => <div className="flex flex-wrap items-center gap-1">{p.workflow ? <WorkflowActions compact showPlan={false} owner={owner} pid={p.id} workflow={p.workflow} onChanged={onChanged}/> : <Button size="sm" variant="link" onClick={() => onOpen(p.id)}>企划详情</Button>}<DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={'更多操作：'+p.name}><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => onOpen(p.id)}>企划详情</DropdownMenuItem>{p.workflow&&<DropdownMenuItem onSelect={() => { location.hash=`planning/tasks/${p.workflow!.flow}` }}>任务进度</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div> },
  ]
  return <ProjectLibraryPanel className="planning-project-library" aria-label="企划项目管理" toolbar={<>
    <PageSearch aria-label="搜索产品名称" placeholder="搜索企划项目…" value={search} onChange={e => { onSearch(e.target.value); setPage(1) }}/>
    <Select label="项目状态" value={archived} onValueChange={value => { onArchived(value); setPage(1) }} options={[{ value: '0', label: '在用项目' }, { value: '1', label: '已归档项目' }]}/>
    <span className="capability-library-count">{rows.length} 个项目</span>
  </>}><NestedTable<ProjectSummary> label="企划项目列表" rowKey="id" columns={columns} dataSource={rows} loading={busy} scroll={{ x: 1340 }} locale={{ emptyText: search.trim() ? '没有符合条件的项目' : archived === '1' ? '暂无已归档项目' : '还没有企划任务，请到任务进度创建。' }} pagination={{ current: Math.min(page, Math.max(1, Math.ceil(rows.length / size))), pageSize: size, total: rows.length, showSizeChanger: true, pageSizeOptions: [10, 20, 50], showTotal: total => `共 ${total} 个项目` }} onChange={pagination => { setPage(pagination.current || 1); setSize(pagination.pageSize || 10) }}/></ProjectLibraryPanel>
}
