import {PageSearch} from '@capability-ui/page-search'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Download, FileUp, MoreHorizontal, Plus } from 'lucide-react'
import { StatusBadge } from '@capability-ui/status-badge'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { Textarea } from '@capability-ui/textarea'
import { Select } from '@capability-ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { DataTable, type DataColumn } from '@capability-table/data-table'
import { exportResearchTemplateJson, parseResearchTemplateImport, researchTemplateApi, type TemplateNode, type TemplateSummary } from '@/lib/research-templates'

type Dialogs =
  | { kind: 'create' }
  | { kind: 'duplicate'; source: TemplateSummary }
  | { kind: 'edit'; source: TemplateSummary }
  | { kind: 'import'; nodes: TemplateNode[]; fileName: string }
  | { kind: 'confirm'; source: TemplateSummary; action: 'disable' | 'delete' | 'unset_default' }
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const stateOf = (item: TemplateSummary) => item.enabled ? 'enabled' : item.activeVersionId ? 'disabled' : 'draft'

export function ResearchTemplatesList({ canManage, onOpen }: { canManage: boolean; onOpen: (id: string, mode?: 'draft') => void }) {
  const [items, setItems] = useState<TemplateSummary[] | null>(null)
  const [query, setQuery] = useState(''), [status, setStatus] = useState('all')
  const [dialog, setDialog] = useState<Dialogs | null>(null), [name, setName] = useState(''), [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const refresh = useCallback(async () => { const result = await researchTemplateApi.list(); setItems(result.items) }, [])
  useEffect(() => {
    let active = true
    void researchTemplateApi.list().then(result => { if (active) setItems(result.items) }, e => { if (active) setError(e instanceof Error ? e.message : '读取失败') })
    return () => { active = false }
  }, [])

  const run = async (task: () => Promise<unknown>, done?: string) => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { await task(); await refresh(); if (done) setNotice(done) } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败') } finally { setBusy(false) }
  }
  const open = (next: Dialogs, nextName = '', nextDescription = '') => { setName(nextName); setDescription(nextDescription); setError(''); setDialog(next) }
  const act = (item: TemplateSummary, action: string, message: string) => void run(() => researchTemplateApi.status(item.id, { action, revision: item.revision }), message)
  const exportItem = (item: TemplateSummary) => void run(async () => {
    const detail = await researchTemplateApi.detail(item.id)
    const nodes = detail.activeNodes || detail.draft?.nodes
    if (!nodes) throw Error('该模版没有可导出的内容。')
    exportResearchTemplateJson({ name: detail.name, description: detail.description, version: detail.activeNodes ? detail.activeVersion : null }, nodes)
  })
  const choose = (upload: File) => void run(async () => {
    const parsed = await parseResearchTemplateImport(upload)
    open({ kind: 'import', nodes: parsed.nodes, fileName: upload.name }, parsed.name, parsed.description)
  })
  const submit = () => {
    if (!dialog) return
    const current = dialog
    const base = { name, description }
    void run(async () => {
      if (current.kind === 'create') { const created = await researchTemplateApi.create({ ...base, action: 'create' }); setDialog(null); onOpen(created.id, 'draft'); return }
      if (current.kind === 'duplicate') await researchTemplateApi.create({ ...base, action: 'duplicate', sourceTemplateId: current.source.id })
      if (current.kind === 'edit') await researchTemplateApi.update(current.source.id, { ...base, revision: current.source.revision })
      if (current.kind === 'import') await researchTemplateApi.create({ ...base, action: 'import', nodes: current.nodes })
      if (current.kind === 'confirm') {
        if (current.action === 'delete') await researchTemplateApi.remove(current.source.id, current.source.revision)
        else await researchTemplateApi.status(current.source.id, { action: current.action, revision: current.source.revision })
      }
      setDialog(null)
    }, current.kind === 'import' ? '已导入为未启用的草稿模版，发布并应用后才会生效。' : current.kind === 'duplicate' ? '已复制为未启用的草稿模版。' : '操作已完成。')
  }

  const rows = useMemo(() => (items || []).filter(item => {
    const matches = !query.trim() || (item.name + item.description).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    const state = status === 'all' || (status === 'enabled' && item.enabled) || (status === 'disabled' && !item.enabled && !!item.activeVersionId) || (status === 'draft' && !item.activeVersionId)
    return matches && state
  }), [items, query, status])
  const columns: DataColumn<TemplateSummary>[] = [
    { id: 'name', title: '模版名称', hideable: false, value: i => i.name, className: 'min-w-44', cell: i => <div className="flex flex-wrap items-center gap-2"><Button variant="link" className="capability-record-name h-auto! whitespace-normal! px-0 text-left" onClick={() => onOpen(i.id)}>{i.name}</Button>{i.isDefault && <StatusBadge compact domain="template" value="default" />}{i.builtin && <span className="text-xs text-muted-foreground">内置</span>}</div> },
    { id: 'description', title: '说明', className: 'min-w-48 max-w-72 whitespace-normal text-muted-foreground', cell: i => i.description || '—' },
    { id: 'version', title: '启用版本', value: i => i.activeVersion || '', className: 'capability-record-version whitespace-nowrap', cell: i => <span className="inline-flex items-center gap-1 whitespace-nowrap">{i.activeVersion ? 'V' + i.activeVersion : '尚未应用'}{canManage && i.hasDraft && <StatusBadge compact domain="template" value="draft">有草稿</StatusBadge>}</span> },
    { id: 'status', title: '状态', value: i => stateOf(i), className: 'whitespace-nowrap', cell: i => <StatusBadge compact domain="template" value={stateOf(i)} className="whitespace-nowrap">{i.enabled ? '已启用' : i.activeVersionId ? '已停用' : '仅草稿'}</StatusBadge> },
    { id: 'nodes', title: '章节数', value: i => i.nodeCount, className: 'whitespace-nowrap tabular-nums', cell: i => i.nodeCount },
    { id: 'updated', title: '更新时间', value: i => i.updated, className: 'capability-record-date whitespace-nowrap tabular-nums', cell: i => <span className="whitespace-nowrap">{time(i.updated)}</span> },
    { id: 'actions', title: '操作', hideable: false, className: 'whitespace-nowrap', cell: i => <div className="flex items-center gap-1 whitespace-nowrap"><Button size="sm" variant="link" className="px-1.5" onClick={() => onOpen(i.id)}>预览</Button>{canManage && <Button size="sm" variant="link" className="px-1.5" onClick={() => onOpen(i.id, 'draft')}>编辑草稿</Button>}{canManage && <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={'更多操作：' + i.name} disabled={busy}><MoreHorizontal /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
      <DropdownMenuItem onSelect={() => open({ kind: 'duplicate', source: i }, i.name + '（副本）', i.description)}><Copy />复制为新模版</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => open({ kind: 'edit', source: i }, i.name, i.description)}>编辑名称与说明</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => exportItem(i)}><Download />导出 JSON</DropdownMenuItem><DropdownMenuSeparator />
      {i.isDefault ? <DropdownMenuItem onSelect={() => open({ kind: 'confirm', source: i, action: 'unset_default' })}>取消默认</DropdownMenuItem> : <DropdownMenuItem disabled={!i.enabled || !i.activeVersionId} onSelect={() => act(i, 'set_default', '已设为默认模版，新建调研默认选用。')}>设为默认</DropdownMenuItem>}
      {i.enabled ? <DropdownMenuItem disabled={i.isDefault} onSelect={() => open({ kind: 'confirm', source: i, action: 'disable' })}>停用</DropdownMenuItem> : <DropdownMenuItem disabled={!i.activeVersionId} onSelect={() => act(i, 'enable', '已启用，新建调研可选用。')}>启用</DropdownMenuItem>}
      <DropdownMenuItem variant="destructive" disabled={i.versionCount > 0} onSelect={() => open({ kind: 'confirm', source: i, action: 'delete' })}>删除（仅限未发布）</DropdownMenuItem>
    </DropdownMenuContent></DropdownMenu>}</div> },
  ]
  const titles: Record<string, string> = { create: '新建调研模版', duplicate: '复制为新模版', edit: '编辑名称与说明', import: '导入为新模版' }
  const confirm = dialog?.kind === 'confirm' ? dialog : null
  const toolbar = <>
    <PageSearch aria-label="搜索调研模版" placeholder="搜索调研模版…" value={query} onChange={e => setQuery(e.target.value)} />
    {canManage && <Select label="模版状态" value={status} onValueChange={setStatus} options={[{ value: 'all', label: '全部状态' }, { value: 'enabled', label: '已启用' }, { value: 'disabled', label: '已停用' }, { value: 'draft', label: '仅草稿' }]} />}
    {canManage && <div className="ml-auto flex items-center gap-2"><input ref={file} type="file" hidden accept=".json,.md,.markdown" onChange={e => { const upload = e.target.files?.[0]; e.target.value = ''; if (upload) choose(upload) }} /><Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><FileUp />导入模版</Button><Button disabled={busy} onClick={() => open({ kind: 'create' })}><Plus />新建模版</Button></div>}
  </>
  return <div className="research-templates-list flex min-w-0 flex-col gap-3" aria-label="调研模版列表">
    {error && !dialog && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    <DataTable variant="library" selectable={false} rows={rows} columns={columns} rowId={r => r.id} rowLabel={r => r.name} label="调研模版" toolbar={toolbar} loading={items === null} filterKey={query + status} empty="没有符合条件的调研模版。" minWidth={860} />
    <Dialog open={!!dialog} onOpenChange={value => { if (!value && !busy) setDialog(null) }}><DialogContent>
      <DialogHeader><DialogTitle>{confirm ? { disable: '停用调研模版？', delete: '删除未发布模版？', unset_default: '取消默认模版？' }[confirm.action] : dialog ? titles[dialog.kind] : ''}</DialogTitle>
        <DialogDescription>{confirm ? { disable: '停用后新建调研不能再选择它；已创建的调研项目保留原内容。可随时重新启用。', delete: '仅从未发布过的草稿模版可以删除，删除后无法恢复。', unset_default: '取消后，新建调研默认不再自动套用任何模版，将使用空白调研，除非另行设置默认模版。' }[confirm.action] : dialog?.kind === 'import' ? `来自 ${dialog.fileName}，共 ${dialog.nodes.length} 个章节。导入后为未启用草稿，不会自动生效。` : '模版先保存为草稿，发布并应用版本后才会用于新建调研。'}</DialogDescription></DialogHeader>
      {!confirm && <div className="grid gap-3"><label className="grid gap-1 text-sm">模版名称<Input aria-label="模版名称" maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label><label className="grid gap-1 text-sm">模版说明<Textarea aria-label="模版说明" maxLength={500} value={description} onChange={e => setDescription(e.target.value)} /></label></div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>取消</Button><Button variant={confirm?.action === 'delete' ? 'destructive' : 'default'} disabled={busy || (!confirm && !name.trim())} onClick={submit}>{busy ? '处理中…' : confirm ? '确认' : '保存'}</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>
}
