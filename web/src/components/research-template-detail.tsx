import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Download, FileInput, History, MoreHorizontal, Pencil, Plus, Save, Undo2 } from 'lucide-react'
import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { Notifications } from '@mantine/notifications'
import { I18nextProvider } from 'react-i18next'
import type { JSONContent } from '@tiptap/core'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { Textarea } from '@capability-ui/textarea'
import { StatusBadge } from '@capability-ui/status-badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@capability-ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@capability-ui/tabs'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { ScrollArea } from '@capability-ui/scroll-area'
import { DocumentWorkspace, DocumentSection } from '@capability-ui/document-workspace'
import { DocumentContentFrame } from '@capability-ui/document-content-frame'
import { documentDirectoryShortcut } from '@capability-ui/document-directory-shortcuts'
import { InlineNameForm } from '@capability-ui/inline-name-form'
import { createResearchInstructionCallout } from '@capability-ui/research/instructions'
import { NativeResearchEditor, type ResearchEditorHandle } from '@capability-ui/research/native-editor'
import SquishSwitch from '../../../底层能力/交互组件/src/bits/Micro/SquishSwitch/SquishSwitch.jsx'
import { DocTree } from '@research-docmost/features/page/tree/components/doc-tree'
import { treeModel } from '@research-docmost/features/page/tree/model/tree-model'
import type { DropOp, TreeNode } from '@research-docmost/features/page/tree/model/tree-model.types'
import i18n from '@research-docmost/i18n'
import { PlatformApiError } from '@/lib/platform-api'
import { blankDoc, downloadText, exportResearchTemplateJson, exportResearchTemplateMarkdown, newTemplateId, orderedNodes, parseResearchTemplateImport, researchTemplateApi, safeFileName, type TemplateDetail, type TemplateNode } from '@/lib/research-templates'
import type { LeaveGuard } from './templates-page'
import '@mantine/core/styles.layer.css'
import '@mantine/notifications/styles.layer.css'
import './research-page.css'
import './templates-page.css'

type Mode = 'view' | 'draft'
type SaveState = 'saved' | 'dirty' | 'saving' | 'conflict' | 'error'
type Tree = TreeNode<TemplateNode>
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const actionNames: Record<string, string> = { init: '内置初始化', create: '新建模版', duplicate: '复制模版', import: '导入', publish: '发布版本', apply: '应用版本', enable: '启用模版', disable: '停用模版', set_default: '设为默认', unset_default: '取消默认', discard: '放弃草稿' }

function renumber(nodes: TemplateNode[]): TemplateNode[] {
  const counters = new Map<string | null, number>()
  return [...nodes].sort((a, b) => a.position - b.position).map(n => { const key = n.parent || null, position = counters.get(key) || 0; counters.set(key, position + 1); return { ...n, position } })
}
function subtreeIds(nodes: TemplateNode[], root: string): Set<string> {
  const ids = new Set([root]); let grew = true
  while (grew) { grew = false; for (const n of nodes) if (n.parent && ids.has(n.parent) && !ids.has(n.id)) { ids.add(n.id); grew = true } }
  return ids
}
function buildTree(nodes: TemplateNode[]): Tree[] {
  const records = new Map<string, Tree>(nodes.map(n => [n.id, { ...n, children: [] }])), roots: Tree[] = []
  for (const node of [...records.values()].sort((a, b) => a.position - b.position)) { if (node.parent && records.has(node.parent)) records.get(node.parent)!.children!.push(node); else roots.push(node) }
  return roots
}
const nextVersion = (versions: { version: string }[]) => { const last = versions[0]?.version; const match = last?.match(/^(.*?)(\d+)$/); return match ? match[1] + (Number(match[2]) + 1) : last ? last + '.1' : '1.0' }

type CardHandle = { editor: () => ResearchEditorHandle | null }
const NodeCard = forwardRef<CardHandle, { node: TemplateNode; editable: boolean; onTitle: (id: string, value: string) => void; onContent: (id: string, value: JSONContent) => void; onMessage: (value: string) => void }>(function NodeCard({ node, editable, onTitle, onContent, onMessage }, ref) {
  const editor = useRef<ResearchEditorHandle>(null)
  useImperativeHandle(ref, () => ({ editor: () => editor.current }), [])
  const insert = () => {
    const instance = editor.current?.editor
    if (!instance?.isEditable) return onMessage('请先进入可编辑状态。')
    instance.chain().focus('start').insertContentAt(0, createResearchInstructionCallout()).run()
  }
  return <DocumentSection className="research-node" label={`章节：${node.title}`} id={'template-node-' + node.id}
    heading={editable ? <Input aria-label="章节标题" value={node.title} onChange={e => onTitle(node.id, e.target.value)} /> : <h2>{node.title}</h2>}
    actions={editable ? <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={node.title + '章节操作'}><MoreHorizontal /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={insert}>插入填写要求块</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : undefined}>
    <DocumentContentFrame><NativeResearchEditor ref={editor} id={'template-' + node.id} owner="template" value={node.content} editable={editable} onChange={value => onContent(node.id, value)} /></DocumentContentFrame>
  </DocumentSection>
})

export function ResearchTemplateDetail(props: { id: string; mode: Mode; canManage: boolean; registerGuard: (guard: LeaveGuard | null) => void; onBack: () => void; onMode: (mode: Mode) => void }) {
  const [dark, setDark] = useState(document.documentElement.classList.contains('dark'))
  useEffect(() => { const observer = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark'))); observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); return () => observer.disconnect() }, [])
  return <I18nextProvider i18n={i18n}><MantineProvider forceColorScheme={dark ? 'dark' : 'light'} cssVariablesSelector=":root" theme={{ fontFamily: 'var(--font-sans)', fontSizes: { sm: '13px', md: '14px' }, defaultRadius: 'md' }}><ModalsProvider><Notifications position="bottom-right" /><Body {...props} /></ModalsProvider></MantineProvider></I18nextProvider>
}

function Body({ id, mode, canManage, registerGuard, onBack, onMode }: { id: string; mode: Mode; canManage: boolean; registerGuard: (guard: LeaveGuard | null) => void; onBack: () => void; onMode: (mode: Mode) => void }) {
  const editing = mode === 'draft' && canManage
  const [detail, setDetail] = useState<TemplateDetail | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [nodes, setNodes] = useState<TemplateNode[]>([]), [epoch, setEpoch] = useState(0), [selected, setSelected] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null), [newChapter, setNewChapter] = useState<{ parent: string | null } | null>(null), [chapterName, setChapterName] = useState('')
  const [previewId, setPreviewId] = useState(''), [fetchedVersion, setFetchedVersion] = useState<{ id: string; nodes: TemplateNode[] } | null>(null)
  const [trial, setTrial] = useState(false), [trialNodes, setTrialNodes] = useState<TemplateNode[] | null>(null), [trialDirty, setTrialDirty] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('saved'), [saveError, setSaveError] = useState(''), [busy, setBusy] = useState(false)
  const [drawer, setDrawer] = useState(false), [applyDialog, setApplyDialog] = useState<string | null>(null), [publishDialog, setPublishDialog] = useState(false)
  const [version, setVersion] = useState(''), [note, setNote] = useState(''), [removeId, setRemoveId] = useState<string | null>(null)
  const [importing, setImporting] = useState<{ nodes: TemplateNode[]; fileName: string } | null>(null), [leaveDialog, setLeaveDialog] = useState(false), [discardDialog, setDiscardDialog] = useState(false)
  const nodesRef = useRef<TemplateNode[]>([]), seq = useRef(0), savedSeq = useRef(0), revision = useRef(0), running = useRef<Promise<void> | null>(null), paused = useRef(false)
  const handles = useRef(new Map<string, CardHandle>()), file = useRef<HTMLInputElement>(null), copied = useRef<string | null>(null)
  const pendingLeave = useRef<((answer: boolean) => void) | null>(null), trialDirtyRef = useRef(false), mounted = useRef(true), opening = useRef(false)
  useEffect(() => { trialDirtyRef.current = trialDirty }, [trialDirty])

  const applyDraftNodes = useCallback((next: TemplateNode[]) => { nodesRef.current = next; setNodes(next); setEpoch(v => v + 1); setOpen(new Set(next.map(n => n.id))); setSelected(old => next.some(n => n.id === old) ? old : orderedNodes(next)[0]?.id || '') }, [])
  const load = useCallback(async () => {
    const next = await researchTemplateApi.detail(id)
    if (!mounted.current) return next
    setDetail(next)
    return next
  }, [id])
  useEffect(() => { mounted.current = true; void load().catch(e => setError(e.message)); return () => { mounted.current = false } }, [load])
  const effectivePreviewId = previewId || detail?.activeVersionId || detail?.versions[0]?.id || ''
  const previewNodes = useMemo(() => {
    if (!detail || !effectivePreviewId) return null
    if (effectivePreviewId === detail.activeVersionId && detail.activeNodes) return detail.activeNodes
    return fetchedVersion?.id === effectivePreviewId ? fetchedVersion.nodes : null
  }, [detail, effectivePreviewId, fetchedVersion])

  // Read-only preview source: the active version is already included; others are fetched on demand.
  useEffect(() => {
    if (!detail || !effectivePreviewId || editing) return
    if (effectivePreviewId === detail.activeVersionId && detail.activeNodes) return
    let live = true
    void researchTemplateApi.version(id, effectivePreviewId).then(v => { if (live) setFetchedVersion({ id: effectivePreviewId, nodes: v.nodes }) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [detail, effectivePreviewId, editing, id])

  // Entering draft mode creates the draft only when the administrator asks for it.
  useEffect(() => {
    if (!editing || !detail || opening.current) return
    if (nodesRef.current.length && revision.current) return
    opening.current = true
    void (async () => {
      try {
        const current = detail.draft ? detail : await researchTemplateApi.draft(id, { action: 'open', versionId: effectivePreviewId || undefined })
        if (!current.draft) throw Error('草稿读取失败。')
        setDetail(current); revision.current = current.draft.revision; paused.current = false; seq.current = savedSeq.current = 0; setSaveState('saved'); setSaveError('')
        applyDraftNodes(current.draft.nodes)
      } catch (reason) { setError(reason instanceof Error ? reason.message : '草稿打开失败'); onMode('view') } finally { opening.current = false }
    })()
  }, [editing, detail, id, effectivePreviewId, applyDraftNodes, onMode])
  useEffect(() => { if (!editing) { nodesRef.current = []; revision.current = 0 } }, [editing])

  const save = useCallback(async () => {
    if (paused.current) throw Error('保存已暂停，请先处理提示。')
    if (running.current) return running.current
    const task = (async () => {
      while (savedSeq.current !== seq.current) {
        const current = seq.current; setSaveState('saving')
        try {
          const result = await researchTemplateApi.draft(id, { action: 'save', nodes: nodesRef.current, draftRevision: revision.current })
          revision.current = result.draft!.revision; savedSeq.current = current
          setDetail(old => old ? { ...old, draft: { ...result.draft!, nodes: old.draft?.nodes || result.draft!.nodes }, updated: result.updated, revision: result.revision } : old)
        } catch (reason) { paused.current = true; setSaveState(reason instanceof PlatformApiError && reason.status === 409 ? 'conflict' : 'error'); setSaveError(reason instanceof Error ? reason.message : '保存失败'); throw reason }
      }
      setSaveState('saved')
    })()
    running.current = task
    try { await task } finally { running.current = null }
  }, [id])
  useEffect(() => {
    if (!editing) return
    const timer = setInterval(() => { if (savedSeq.current !== seq.current && !paused.current && !running.current) void save().catch(() => {}) }, 1500)
    const before = (event: BeforeUnloadEvent) => { if (savedSeq.current !== seq.current || trialDirtyRef.current) event.preventDefault() }
    window.addEventListener('beforeunload', before)
    return () => { clearInterval(timer); window.removeEventListener('beforeunload', before) }
  }, [editing, save])
  const change = (next: TemplateNode[]) => { nodesRef.current = next; setNodes(next); seq.current++; setSaveState('dirty') }

  const guard = useCallback((): Promise<boolean> => {
    if (savedSeq.current !== seq.current) return save().then(() => true, () => { setError('草稿尚未保存成功，请先处理保存提示。'); return false })
    if (trialDirtyRef.current) { if (pendingLeave.current) return Promise.resolve(false); setLeaveDialog(true); return new Promise(resolve => { pendingLeave.current = resolve }) }
    return Promise.resolve(true)
  }, [save])
  useEffect(() => { registerGuard(guard); return () => { registerGuard(null); pendingLeave.current?.(false) } }, [guard, registerGuard])
  const answerLeave = (answer: boolean) => { if (answer) { trialDirtyRef.current = false; setTrialDirty(false); setTrial(false); setTrialNodes(null) } setLeaveDialog(false); pendingLeave.current?.(answer); pendingLeave.current = null }

  const run = async (task: () => Promise<unknown>, done?: string) => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { await task(); if (done) setNotice(done) } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败') } finally { setBusy(false) }
  }

  // Structural edits operate on the local draft, then use the same autosave path.
  const shown = useMemo(() => editing ? nodes : trial && trialNodes ? trialNodes : previewNodes || [], [editing, nodes, trial, trialNodes, previewNodes])
  const activeSelected = useMemo(() => shown.some(n => n.id === selected) ? selected : orderedNodes(shown)[0]?.id || '', [shown, selected])
  const activeOpen = useMemo(() => open ?? new Set(shown.map(n => n.id)), [open, shown])
  const tree = useMemo(() => buildTree(shown), [shown])
  const directoryTree = useMemo(() => {
    if (!newChapter || !editing) return tree
    const draft: Tree = { id: '__draft__', parent: newChapter.parent, position: 0, title: '新章节', content: blankDoc(), children: [] }
    const insert = (items: Tree[]): Tree[] => items.map(n => ({ ...n, children: n.id === newChapter.parent ? [draft, ...(n.children || [])] : insert(n.children || []) }))
    return newChapter.parent === null ? [...tree, draft] : insert(tree)
  }, [tree, newChapter, editing])
  const visible = useMemo(() => {
    const out: TemplateNode[] = [], start = treeModel.find(tree, activeSelected)
    const walk = (node: Tree) => { out.push(node); node.children?.forEach(walk) }
    if (start) walk(start)
    return out
  }, [tree, activeSelected])
  const updateNode = (nodeId: string, patch: Partial<TemplateNode>) => {
    if (editing) change(nodesRef.current.map(n => n.id === nodeId ? { ...n, ...patch } : n))
    else if (trial) { setTrialNodes(old => old?.map(n => n.id === nodeId ? { ...n, ...patch } : n) || old); setTrialDirty(true) }
  }
  const beginChapter = (parent: string | null) => { setChapterName(''); if (parent) setOpen(old => new Set([...(old ?? shown.map(n => n.id)), parent])); setNewChapter({ parent }) }
  const createChapter = () => {
    if (!newChapter || !chapterName.trim()) return
    const created: TemplateNode = { id: newTemplateId(), parent: newChapter.parent, position: nodesRef.current.filter(n => n.parent === newChapter.parent).length, title: chapterName.trim(), content: blankDoc() }
    change([...nodesRef.current, created]); setNewChapter(null); setSelected(created.id); setEpoch(v => v + 1)
  }
  const duplicate = (source: string) => {
    const base = nodesRef.current.find(n => n.id === source)
    if (!base) return
    const ids = subtreeIds(nodesRef.current, source), mapping = new Map([...ids].map(old => [old, newTemplateId()]))
    const clones = nodesRef.current.filter(n => ids.has(n.id)).map(n => ({ ...structuredClone(n), id: mapping.get(n.id)!, parent: n.id === source ? n.parent : mapping.get(n.parent!)!, position: n.id === source ? n.position + 0.5 : n.position, title: n.id === source ? n.title + '（副本）' : n.title }))
    change(renumber([...nodesRef.current, ...clones])); setSelected(mapping.get(source)!); setEpoch(v => v + 1); setNotice('已复制章节及全部下级，可修改副本名称和内容。')
  }
  const remove = (target: string) => {
    const ids = subtreeIds(nodesRef.current, target)
    if (ids.size >= nodesRef.current.length) { setError('模版至少保留一个章节。'); return }
    const left = renumber(nodesRef.current.filter(n => !ids.has(n.id)))
    change(left); if (ids.has(activeSelected)) setSelected(orderedNodes(left)[0]?.id || ''); setEpoch(v => v + 1)
  }
  const move = (target: string, op: DropOp) => {
    if (!editing || busy) return
    const outcome = treeModel.move(tree, target, op)
    if (outcome.tree === tree) return
    const { parentId, index } = outcome.result as { parentId: string | null; index: number }
    const siblings = nodesRef.current.filter(n => (n.parent || null) === parentId && n.id !== target).sort((a, b) => a.position - b.position)
    siblings.splice(index, 0, nodesRef.current.find(n => n.id === target)!)
    const positions = new Map(siblings.map((n, i) => [n.id, i]))
    change(nodesRef.current.map(n => n.id === target ? { ...n, parent: parentId, position: positions.get(n.id)! } : positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n))
    setEpoch(v => v + 1)
  }
  const select = async (next: string) => { if (next === '__draft__') return; setNewChapter(null); setSelected(next) }

  const toggleTrial = (value: boolean) => void (async () => {
    if (value) { setTrialNodes(structuredClone(previewNodes || [])); setTrial(true); setEpoch(v => v + 1); return }
    if (await guard()) { setTrial(false); setTrialNodes(null); setEpoch(v => v + 1) }
  })()
  const resetTrial = () => void run(async () => { if (!await guard() && trialDirtyRef.current) return; setTrialNodes(structuredClone(previewNodes || [])); setTrialDirty(false); setTrial(true); setEpoch(v => v + 1) })
  const changePreview = async (next: string) => { if (next === effectivePreviewId || !await guard()) return; setTrial(false); setTrialNodes(null); setTrialDirty(false); setPreviewId(next); setOpen(null); setDrawer(false); setEpoch(v => v + 1) }
  const enterDraft = () => void run(async () => { if (!await guard()) return; onMode('draft') })
  const finishDraft = () => void run(async () => { await save(); await load(); setNewChapter(null); onMode('view'); setPreviewId(''); setOpen(null) })
  const publish = () => void run(async () => {
    await save(); const d = await researchTemplateApi.publish(id, { version, note, draftRevision: revision.current })
    setDetail(d); setPublishDialog(false); setNote(''); nodesRef.current = []; revision.current = 0; setPreviewId(d.versions[0]?.id || ''); setOpen(null); onMode('view')
    setNotice('已发布为不可变版本，尚未应用。请预览后点击「应用此版本」使其生效。')
  })
  const discard = () => void run(async () => { await researchTemplateApi.draft(id, { action: 'discard', draftRevision: revision.current }); setDiscardDialog(false); await load(); nodesRef.current = []; revision.current = 0; seq.current = savedSeq.current = 0; setPreviewId(''); setOpen(null); onMode('view') }, '草稿已放弃，当前启用版本不受影响。')
  const apply = (enable: boolean) => void run(async () => {
    if (!detail || !applyDialog) return
    const next = await researchTemplateApi.apply(id, { versionId: applyDialog, revision: detail.revision, enable: enable || undefined })
    setDetail(next); setApplyDialog(null); setPreviewId(next.activeVersionId || ''); setTrial(false); setTrialNodes(null); setOpen(null); setEpoch(v => v + 1)
  }, '已应用此版本。')
  const choose = (upload: File) => void run(async () => { const parsed = await parseResearchTemplateImport(upload); setImporting({ nodes: parsed.nodes, fileName: upload.name }) })
  const confirmImport = () => void run(async () => {
    if (!importing) return
    if (savedSeq.current !== seq.current) await save()
    const d = await researchTemplateApi.draft(id, { action: 'import', nodes: importing.nodes, draftRevision: revision.current })
    setDetail(d); revision.current = d.draft!.revision; seq.current = savedSeq.current = 0; paused.current = false; setSaveState('saved'); applyDraftNodes(d.draft!.nodes); setImporting(null)
  }, '已导入到草稿，请检查后发布。')
  const exportNodes = (kind: 'json' | 'md') => {
    if (!detail) return
    const source = editing ? nodesRef.current : previewNodes
    if (!source) return
    const meta = { name: detail.name, description: detail.description, version: editing ? null : detail.versions.find(v => v.id === effectivePreviewId)?.version }
    if (kind === 'json') exportResearchTemplateJson(meta, source); else exportResearchTemplateMarkdown(meta, source)
  }
  const downloadBackup = () => downloadText(safeFileName((detail?.name || 'template') + '.draft-backup.json'), JSON.stringify({ format: 'qihbg-research-template-v1', name: detail?.name, nodes: nodesRef.current }, null, 2), 'application/json')
  const reloadServer = () => void run(async () => {
    const d = await load(); if (!d?.draft) throw Error('服务器草稿已不存在。')
    revision.current = d.draft.revision; seq.current = savedSeq.current = 0; paused.current = false; setSaveState('saved'); setSaveError(''); applyDraftNodes(d.draft.nodes)
  })
  const onTreeKey = (event: React.KeyboardEvent) => {
    if (!editing || busy || newChapter) return
    const command = documentDirectoryShortcut(event); if (!command || command === 'undo') return
    const target = (event.target as HTMLElement).closest('[role="treeitem"]')?.getAttribute('data-node-id') || activeSelected
    if (!nodesRef.current.some(n => n.id === target)) return
    if (command === 'paste' && !copied.current) return
    event.preventDefault(); event.stopPropagation()
    if (command === 'copy') { copied.current = target; setNotice('已复制章节，目录中按 Ctrl/Cmd+V 创建同级副本。') } else duplicate(command === 'paste' ? copied.current! : target)
  }

  if (!detail) return <div className="p-6" role={error ? 'alert' : 'status'}>{error || '正在读取调研模版…'}{error && <Button variant="outline" className="ml-2" onClick={onBack}>返回列表</Button>}</div>
  const previewVersion = detail.versions.find(v => v.id === effectivePreviewId)
  const isActivePreview = !!effectivePreviewId && effectivePreviewId === detail.activeVersionId
  const stateLabel = { saved: '已保存', dirty: '有未保存修改', saving: '正在保存…', conflict: '保存冲突', error: '保存已暂停' }[saveState]
  return <section className="research-workbench research-template-detail" aria-label="调研模版详情" data-mode={editing ? 'work' : 'preview'}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
      <div className="min-w-0"><div className="mb-1 text-xs text-muted-foreground"><button type="button" className="hover:underline" onClick={() => void run(async () => { if (await guard()) onBack() })}>调研模版</button> / {detail.name}</div>
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-bold">{detail.name}</h1>{editing ? <StatusBadge domain="template" value="draft">草稿编辑中</StatusBadge> : <StatusBadge domain="template" value={isActivePreview ? 'applied' : 'preview'}>{isActivePreview ? '当前生效版本' : '预览版本'}</StatusBadge>}{previewVersion && !editing && <span className="research-detail-version">V{previewVersion.version}</span>}{detail.isDefault && <StatusBadge compact domain="template" value="default" />}{canManage && <StatusBadge compact domain="template" value={detail.enabled ? 'enabled' : detail.activeVersionId ? 'disabled' : 'draft'}>{detail.enabled ? '已启用' : detail.activeVersionId ? '已停用' : '仅草稿'}</StatusBadge>}</div>
        {detail.description && <p className="mt-1 text-sm text-muted-foreground">{detail.description}</p>}</div>
      <div className="flex flex-wrap items-center gap-2">
        {editing ? <><span role="status" aria-label="草稿保存状态"><StatusBadge domain="research-save" value={saveState === 'saved' ? '已保存' : saveState === 'saving' ? '正在保存…' : saveState === 'dirty' ? '有修改' : '保存已暂停'}>{stateLabel}</StatusBadge></span>
          <Button variant="outline" size="sm" disabled={busy || saveState === 'saved'} onClick={() => void run(save)}><Save />立即保存</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => file.current?.click()}><FileInput />导入到草稿</Button>
          <Button size="sm" disabled={busy || saveState === 'conflict' || saveState === 'error'} onClick={() => { setVersion(nextVersion(detail.versions)); setNote(''); setPublishDialog(true) }}>发布版本</Button>
          {detail.versions.length > 0 && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDiscardDialog(true)}><Undo2 />放弃草稿</Button>}
          <Button variant="outline" size="sm" disabled={busy} onClick={finishDraft}><Check />完成编辑</Button></>
          : <>{canManage && <Button size="sm" disabled={busy} onClick={enterDraft}><Pencil />编辑草稿</Button>}{canManage && !isActivePreview && effectivePreviewId && <Button size="sm" variant="outline" disabled={busy} onClick={() => setApplyDialog(effectivePreviewId)}>应用此版本</Button>}</>}
        <Button variant="outline" size="sm" onClick={() => setDrawer(true)}><History />版本记录</Button>
        <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={!shown.length}><Download />导出<ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => exportNodes('json')}>导出 JSON 模版包</DropdownMenuItem><DropdownMenuItem onSelect={() => exportNodes('md')}>导出 Markdown</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
        <input ref={file} hidden type="file" accept=".json,.md,.markdown" onChange={e => { const upload = e.target.files?.[0]; e.target.value = ''; if (upload) choose(upload) }} />
      </div>
    </header>
    {error && <div role="alert" className="flex items-center justify-between gap-2 border-b bg-destructive/10 px-4 py-2 text-sm text-destructive"><span>{error}</span><Button size="sm" variant="ghost" onClick={() => setError('')}>关闭</Button></div>}
    {notice && <div role="status" className="flex items-center justify-between gap-2 border-b bg-muted px-4 py-2 text-sm"><span>{notice}</span><Button size="sm" variant="ghost" onClick={() => setNotice('')}>关闭提示</Button></div>}
    {editing && (saveState === 'conflict' || saveState === 'error') && <div role="alert" className="grid gap-2 border-b bg-destructive/10 px-4 py-3 text-sm text-destructive"><strong>{saveState === 'conflict' ? '草稿已被其他窗口或管理员更新' : '草稿保存已暂停'}</strong><p>{saveError}</p><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={downloadBackup}>下载本机副本</Button>{saveState === 'error' && <Button size="sm" onClick={() => { paused.current = false; void save().catch(() => {}) }}>重试保存</Button>}<Button size="sm" variant="outline" onClick={reloadServer}>载入服务器草稿</Button></div></div>}
    {!editing && <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm"><span className="text-muted-foreground">{trial ? '临时试填中：修改仅保存在本页内存，不会写入模版或项目。' : '只读预览。打开「临时试填」可体验填写，修改不会保存。'}</span><div className="flex items-center gap-2">{trial && <Button size="sm" variant="ghost" onClick={resetTrial}>重置试填</Button>}<SquishSwitch checked={trial} onChange={toggleTrial} label="临时试填" ariaLabel="临时试填" id="research-template-trial" disabled={busy || !previewNodes} width={48} height={26} trackColor="var(--muted)" trackOnColor="var(--primary)" thumbColor="var(--muted-foreground)" thumbOnColor="var(--primary-foreground)" /></div></div>}
    {!shown.length ? <p className="p-6 text-sm text-muted-foreground" role="status">{editing ? '正在打开草稿…' : effectivePreviewId ? '正在读取版本内容…' : '该模版尚未发布版本，管理员可进入「编辑草稿」。'}</p> :
      <DocumentWorkspace selectionKey={id + ':' + activeSelected + ':' + epoch} label="模版目录" directoryActions={editing && <Button variant="ghost" size="icon-sm" disabled={busy} aria-label="新增章节" onClick={() => beginChapter(null)}><Plus /></Button>}
        directory={<div className="research-tree-container" onKeyDown={onTreeKey}><DocTree<TemplateNode> data={directoryTree} openIds={activeOpen} selectedId={newChapter && editing ? '__draft__' : activeSelected} rowHeight={42} readOnly={!editing || busy || !!newChapter} onMove={move} getDragLabel={n => n.title} aria-label="调研模版目录树" onToggle={(nodeId, isOpen) => setOpen(old => { const next = new Set(old ?? shown.map(n => n.id)); if (isOpen) next.add(nodeId); else next.delete(nodeId); return next })} onSelect={nodeId => void select(nodeId)} emptyState={<p className="text-sm text-muted-foreground">暂无章节。</p>}
          renderRow={({ node, rowRef, tabIndex, treeItemProps, isOpen, hasChildren, toggleOpen }) => node.id === '__draft__'
            ? <div ref={rowRef as React.Ref<HTMLDivElement>} tabIndex={tabIndex} {...treeItemProps} className="research-inline-chapter"><InlineNameForm label="新章节名称" value={chapterName} onChange={setChapterName} onConfirm={createChapter} onCancel={() => setNewChapter(null)} /></div>
            : <div ref={rowRef as React.Ref<HTMLDivElement>} tabIndex={tabIndex} {...treeItemProps} className="research-tree-row" data-node-id={node.id} style={{ paddingInlineStart: 4 }} onClick={() => void select(node.id)}>
              <button type="button" aria-label={(isOpen ? '收起' : '展开') + node.title} disabled={!hasChildren} onClick={e => { e.stopPropagation(); toggleOpen() }}>{hasChildren ? (isOpen ? '▾' : '▸') : '·'}</button><span title={node.title}>{node.title}</span>
              {editing && <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={node.title + '目录操作'} onClick={e => e.stopPropagation()}><MoreHorizontal /></Button></DropdownMenuTrigger><DropdownMenuContent align="end" onClick={e => e.stopPropagation()}>
                <DropdownMenuItem onSelect={() => beginChapter(node.id)}>新增下级章节</DropdownMenuItem><DropdownMenuItem onSelect={() => duplicate(node.id)}>创建章节副本</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { copied.current = node.id; setNotice('已复制章节，目录中按 Ctrl/Cmd+V 创建同级副本。') }}>复制章节（Ctrl/Cmd+C）</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={() => setRemoveId(node.id)}>删除章节及下级</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}
            </div>} /></div>}
        tools={<><span className="research-reading-range">{shown.find(n => n.id === activeSelected)?.title || '选择章节'}及全部下级</span>{editing && <div className="research-content-tools"><Button variant="outline" size="sm" disabled={busy || !activeSelected} onClick={() => { const instance = handles.current.get(activeSelected)?.editor()?.editor; if (!instance?.isEditable) { setError('请先选择要插入填写要求的章节。'); return } instance.chain().focus('start').insertContentAt(0, createResearchInstructionCallout()).run() }}><Plus />插入填写要求块</Button></div>}</>}>
        <div className="research-content">{visible.map(n => <NodeCard key={n.id + ':' + epoch + ':' + (trial ? 't' : 'v')} node={n} editable={editing || trial} ref={handle => { if (handle) handles.current.set(n.id, handle); else handles.current.delete(n.id) }} onTitle={(nodeId, value) => updateNode(nodeId, { title: value })} onContent={(nodeId, value) => updateNode(nodeId, { content: value })} onMessage={setError} />)}</div>
      </DocumentWorkspace>}
    <Sheet open={drawer} onOpenChange={setDrawer}><SheetContent className="gap-0"><SheetHeader><SheetTitle>版本记录</SheetTitle><SheetDescription>查看不可变版本与变更记录。发布与应用分开，应用后新建调研才会使用。</SheetDescription></SheetHeader>
      <Tabs defaultValue="versions" className="min-h-0 flex-1"><TabsList aria-label="版本记录" className="px-4"><TabsTrigger value="versions">版本列表</TabsTrigger><TabsTrigger value="events">变更记录</TabsTrigger></TabsList>
        <TabsContent value="versions"><ScrollArea className="h-[70dvh]"><div className="grid gap-3 p-4">{detail.versions.length === 0 && <p className="text-sm text-muted-foreground">尚未发布任何版本。</p>}{detail.versions.map(v => <div key={v.id} className={`grid gap-2 rounded-xl border bg-card p-4 text-sm ${v.id === effectivePreviewId ? 'border-primary ring-1 ring-primary' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>V{v.version}</strong><StatusBadge compact domain="template" value={v.id === detail.activeVersionId ? 'applied' : v.id === effectivePreviewId ? 'preview' : 'imported'}>{v.id === detail.activeVersionId ? '当前启用' : v.id === effectivePreviewId ? '正在预览' : '历史版本'}</StatusBadge></div>
          <p className="whitespace-pre-wrap text-muted-foreground">{v.note || '无版本说明'}</p><p className="text-xs text-muted-foreground">{v.nodeCount} 个章节 · {time(v.created)} · {v.actor}</p>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy || editing} onClick={() => void changePreview(v.id)}>预览</Button>{canManage && v.id !== detail.activeVersionId && <Button size="sm" disabled={busy || editing} onClick={() => { setDrawer(false); setApplyDialog(v.id) }}>应用此版本</Button>}</div></div>)}</div></ScrollArea></TabsContent>
        <TabsContent value="events"><ScrollArea className="h-[70dvh]"><ol className="grid gap-2 p-4 text-sm">{detail.events.length === 0 && <li className="text-muted-foreground">暂无记录。</li>}{detail.events.map((e, i) => <li key={i} className="rounded-lg border bg-card p-3"><strong>{actionNames[e.action] || e.action}</strong>{e.nextVersion && <span className="ml-2 text-primary">{e.previousVersion ? `V${e.previousVersion} → ` : ''}V{e.nextVersion}</span>}{e.note && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{e.note}</p>}<p className="mt-1 text-xs text-muted-foreground">{time(e.created)} · {e.actor}</p></li>)}</ol></ScrollArea></TabsContent></Tabs></SheetContent></Sheet>
    <Dialog open={!!applyDialog} onOpenChange={value => { if (!value && !busy) setApplyDialog(null) }}><DialogContent><DialogHeader><DialogTitle>应用版本 V{detail.versions.find(v => v.id === applyDialog)?.version}</DialogTitle><DialogDescription>应用后，新建调研将使用此版本；已创建的调研项目保留各自内容，不会被改写。{!detail.enabled && '此模版当前未启用，可选择同时启用。'}</DialogDescription></DialogHeader>
      <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setApplyDialog(null)}>取消</Button>{!detail.enabled && <Button variant="outline" disabled={busy} onClick={() => apply(false)}>仅应用版本</Button>}<Button disabled={busy} onClick={() => apply(!detail.enabled)}>{detail.enabled ? '确认应用' : '应用并启用此模版'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={publishDialog} onOpenChange={value => { if (!busy) setPublishDialog(value) }}><DialogContent><DialogHeader><DialogTitle>发布版本</DialogTitle><DialogDescription>发布后版本不可修改，且不会自动生效；请预览后再「应用此版本」。</DialogDescription></DialogHeader>
      <div className="grid gap-3"><label className="grid gap-1 text-sm">版本号<Input aria-label="版本号" maxLength={60} value={version} onChange={e => setVersion(e.target.value)} /></label><label className="grid gap-1 text-sm">版本说明<Textarea aria-label="版本说明" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label></div>
      <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setPublishDialog(false)}>取消</Button><Button disabled={busy || !version.trim()} onClick={publish}>{busy ? '发布中…' : '确认发布'}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!removeId} onOpenChange={value => { if (!value) setRemoveId(null) }}><DialogContent><DialogHeader><DialogTitle>删除章节及全部下级？</DialogTitle><DialogDescription>仅从草稿移除，已发布版本不受影响。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setRemoveId(null)}>取消</Button><Button variant="destructive" onClick={() => { if (removeId) remove(removeId); setRemoveId(null) }}>确认删除</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!importing} onOpenChange={value => { if (!value && !busy) setImporting(null) }}><DialogContent><DialogHeader><DialogTitle>导入到草稿？</DialogTitle><DialogDescription>来自 {importing?.fileName}，共 {importing?.nodes.length} 个章节。将覆盖当前草稿内容，已发布版本与当前启用版本不变。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" disabled={busy} onClick={() => setImporting(null)}>取消</Button><Button disabled={busy} onClick={confirmImport}>确认覆盖草稿</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={discardDialog} onOpenChange={value => { if (!busy) setDiscardDialog(value) }}><DialogContent><DialogHeader><DialogTitle>放弃草稿？</DialogTitle><DialogDescription>草稿中的修改将被丢弃，无法恢复；当前启用版本不受影响。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" disabled={busy} onClick={() => setDiscardDialog(false)}>取消</Button><Button variant="destructive" disabled={busy} onClick={discard}>确认放弃</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={leaveDialog} onOpenChange={value => { if (!value) answerLeave(false) }}><DialogContent><DialogHeader><DialogTitle>放弃本次临时试填？</DialogTitle><DialogDescription>试填内容仅用于体验，尚未写入模版或项目，离开后将恢复模版原内容。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => answerLeave(false)}>继续试填</Button><Button onClick={() => answerLeave(true)}>放弃并离开</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
