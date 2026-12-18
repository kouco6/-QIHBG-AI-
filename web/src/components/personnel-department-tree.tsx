import { ChevronDown, ChevronRight, Folder, FolderOpen, Search, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Input } from '@capability-ui/input'
import { Button } from '@capability-ui/button'
import type { Department, PlatformAccount } from '@/lib/platform-api'
import { personnelText as t } from '@/data/personnel'
export interface PersonnelDepartmentTreeProps {
  readonly departments: Department[]; readonly people: PlatformAccount[]; readonly selected: string
  readonly onSelect: (id: string) => void; readonly includeChildren: (id: string) => Set<string>
}
export function PersonnelDepartmentTree({ departments, people, selected, onSelect, includeChildren }: PersonnelDepartmentTreeProps) {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const visible = useMemo(() => {
    const result = new Set<string>()
    const q = query.trim().toLowerCase()
    for (const department of departments) {
      if (!q || department.name.toLowerCase().includes(q) || people.some(p => `${p.name} ${p.login}`.toLowerCase().includes(q) && p.profile?.department_ids?.includes(department.id))) {
        let id = department.id
        while (id && !result.has(id)) { result.add(id); id = departments.find(d => d.id === id)?.parent_id || '' }
      }
    }
    return result
  }, [departments, people, query])
  const row = (id: string, label: string, count: number) => <Button variant="ghost" size="content" type="button" className={'personnel-tree-row' + (selected === id ? ' is-selected' : '')} aria-current={selected === id ? 'true' : undefined} onClick={() => onSelect(id)}><Users className="size-4 shrink-0" /><span className="truncate">{label}</span><span className="ml-auto tabular-nums text-xs">{count}</span></Button>
  const render = (department: Department, ancestors = new Set<string>(), depth = 0): React.ReactNode => {
    if (!visible.has(department.id) || ancestors.has(department.id)) return null
    const path = new Set([...ancestors, department.id])
    const children = departments.filter(d => d.parent_id === department.id && d.id !== department.id)
    const ids = includeChildren(department.id)
    const count = people.filter(p => p.profile?.department_ids?.some(id => ids.has(id))).length
    const open = query.length > 0 || !collapsed.has(department.id)
    return <li key={department.id}>
      <div className={'personnel-tree-node' + (selected === department.id ? ' is-selected' : '')} style={{ paddingInlineStart: `calc(var(--spacing) * ${Math.min(depth, 6) * 3 + 1})` }}>
        <Button variant="ghost" size="icon-sm" className="size-6 shrink-0" aria-label={`${open ? '收起' : '展开'}${department.name}`} disabled={!children.length} aria-expanded={children.length ? open : undefined} onClick={() => setCollapsed(old => { const next = new Set(old); if (open) next.add(department.id); else next.delete(department.id); return next })}>{children.length ? open ? <ChevronDown /> : <ChevronRight /> : null}</Button>
        <Button variant="ghost" size="content" type="button" className="min-w-0 flex-1 justify-start gap-2 py-2 pr-2 text-left" aria-current={selected === department.id ? 'true' : undefined} onClick={() => onSelect(department.id)}>{selected === department.id ? <FolderOpen className="size-4 shrink-0" /> : <Folder className="size-4 shrink-0" />}<span className="truncate" title={department.name}>{department.name}</span><span className="ml-auto text-xs tabular-nums">{count}</span></Button>
      </div>
      {open && children.length > 0 && <ul>{children.map(d => render(d, path, depth + 1))}</ul>}
    </li>
  }
  const ids = new Set(departments.map(d => d.id))
  const roots = departments.filter(d => !ids.has(d.parent_id) || d.parent_id === d.id)
  const unassigned = people.filter(p => p.profile?.source === 'dingtalk' && !p.profile.department_ids?.some(id => ids.has(id)))
  return <aside className="personnel-department-rail" aria-label="部门组织架构">
    <div className="relative border-b p-2.5"><Search className="pointer-events-none absolute top-5 left-4 size-4 text-muted-foreground" /><Input className="h-8 pl-8 text-xs" aria-label={t.directorySearch} placeholder={t.directorySearch} value={query} onChange={e => setQuery(e.target.value)} /></div>
    <nav className="min-h-0 overflow-y-auto p-2 text-sm" aria-label="部门筛选">
      {row('all', t.all, people.length)}<ul>{roots.map(d => render(d))}</ul>
      {query && visible.size === 0 && <p className="p-3 text-xs text-muted-foreground">未找到匹配部门或人员</p>}
      <div className="my-2 border-t" />
      {row('unassigned', t.unassigned, unassigned.length)}
      {row('local', t.local, people.filter(p => p.profile?.source !== 'dingtalk').length)}
    </nav>
  </aside>
}
