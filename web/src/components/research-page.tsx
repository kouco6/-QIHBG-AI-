import { ProjectLibraryHeader } from '@capability-ui/project-library'
import { SaveStatusPill, type SavePillState } from '@capability-ui/save-status-pill'
import { pruneExpiredDrafts } from '@capability-ui/draft-store'
import { TextDiffView, extractReadableLines } from '@capability-ui/text-diff'
import { SegmentedControl } from '@capability-ui/segmented-control'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/core'
import { generateHTML } from '@tiptap/core'
import DOMPurify from 'dompurify'
import {
  Search,
  Plus,
  MoreHorizontal,
  ChevronDown,
  Download,
  FileInput,
  Copy,
  BookOpen,
  FileText,
  ArrowLeft,
  ArrowRight,
  Trash2,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  Sparkles,
} from 'lucide-react'
import { DocumentWorkspace } from '@capability-ui/document-workspace'
import { researchFinalContent, researchWorkspaceValue } from '@capability-ui/research/instructions'
import {
  buildResearchOutlineMeta,
  researchNodeHasOwnScaffold,
} from '@capability-ui/research/outline-utils'
import { ResearchBranchCards } from '@capability-ui/research/branch-cards'
import { documentDirectoryShortcut } from '@capability-ui/document-directory-shortcuts'
import { InlineNameForm } from '@capability-ui/inline-name-form'
import { ResearchDetailHeader } from './research-detail-header'
import { ResearchHistoryWorkspace, type HistoryEntryTab } from './research-history-workspace'
import { NodeSurface, type NodeHandle } from './research-node-surface'
import type { ProgressDetail } from '@/lib/task-progress'
import { WorkflowActions } from './workflow-actions'
import { ResearchTaskProgress } from './research-task-progress'
import { ResearchOutput } from './research-output'
import { KnowledgeAiDialog } from './knowledge-ai-panel'
import { ResearchHistoryDetail } from './research-history-detail'
import { REVIEW_API, type Review } from '@/lib/reviews'
import { researchParams, returnResearch } from '@/lib/research-navigation'
import { managementWorkbench, openTaskReview } from '@/lib/data-control-workbench'
import { ResearchProjectLibrary, type ResearchProjectSummary } from './research-project-library'
import { MantineProvider } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { Notifications } from '@mantine/notifications'
import { I18nextProvider } from 'react-i18next'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@capability-ui/dropdown-menu'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@capability-ui/dialog'
import { ResearchSharedToolbar } from '@capability-ui/research/native-editor'
import { DocTree, type DocTreeApi } from '@research-docmost/features/page/tree/components/doc-tree'
import { treeModel } from '@research-docmost/features/page/tree/model/tree-model'
import type { TreeNode, DropOp } from '@research-docmost/features/page/tree/model/tree-model.types'
import { mainExtensions } from '@research-docmost/features/editor/extensions/extensions'
import i18n from '@research-docmost/i18n'
import { htmlToMarkdown } from '@docmost/editor-ext'
import { platformApi, type PlatformAccount } from '@/lib/platform-api'
import type { LeaveGuard } from './templates-page'
import { researchImportArchive } from '@/lib/research-import'
import {
  RESEARCH_API as API,
  downloadBlob as download,
  formatShanghaiClock as formatSaveClock,
  researchPost as post,
  statusKindOf,
  type LiveDraftPatch,
  type NodeSaveState,
  type ResearchNode,
  type ResearchProject,
} from '@/lib/research-utils'
import '@mantine/core/styles.layer.css'
import '@mantine/notifications/styles.layer.css'
import './research-page.css'

const DRAFT_CHAPTER = '__draft_chapter__'

export function ResearchPage({
  account,
  registerGuard,
}: {
  account: PlatformAccount
  registerGuard: (guard: LeaveGuard | null) => void
}) {
  const [items, setItems] = useState<ResearchProjectSummary[]>([])
  const [project, setProject] = useState<ResearchProject | null>(null)
  const [selected, setSelected] = useState('')
  const [readMode, setReadMode] = useState<'focus' | 'continuous'>('focus')
  const [dirFilter, setDirFilter] = useState<'all' | 'pending'>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [epoch, setEpoch] = useState(0)
  const [newChapter, setNewChapter] = useState<{ parent: string | null; source: 'tree' | 'cards' } | null>(null)
  const [nodeName, setNodeName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [remove, setRemove] = useState<string | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [listVisit, setListVisit] = useState(location.hash)
  const [businessHistory, setBusinessHistory] = useState<{
    content: Review['snapshot']
    created: string
    version: string
  } | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyView, setHistoryView] = useState<{
    open: boolean
    tab: HistoryEntryTab
    nodeId: string
  }>({
    open: false,
    tab: 'chapter',
    nodeId: '',
  })
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ id: string; title: string; excerpt: string }[] | null>(null)
  const [dark, setDark] = useState(document.documentElement.classList.contains('dark'))
  const [nodeStates, setNodeStates] = useState<Record<string, NodeSaveState>>({})
  const [liveDrafts, setLiveDrafts] = useState<Record<string, LiveDraftPatch>>({})
  const [taskDetail, setTaskDetail] = useState<ProgressDetail | null>(null)
  const [remediationOpen, setRemediationOpen] = useState(false)
  const [directoryVisit, setDirectoryVisit] = useState(0)
  const [expandedEmptyParents, setExpandedEmptyParents] = useState<ReadonlySet<string>>(new Set())
  const [contCollapsed, setContCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [activeEditorState, setActiveEditorState] = useState<{ id: string; editor: Editor } | null>(null)
  const [menuOpenNodeId, setMenuOpenNodeId] = useState<string | null>(null)
  const [canUndoTree, setCanUndoTree] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [pageWidth, setPageWidth] = useState<'standard' | 'wide'>(() => {
    try {
      return localStorage.getItem(`qihbg:research:page-width:${account.id}`) === 'wide' ? 'wide' : 'standard'
    } catch {
      return 'standard'
    }
  })
  const [scrollSpyId, setScrollSpyId] = useState('')
  const [lastSavedAt, setLastSavedAt] = useState('')
  const [saveToast, setSaveToast] = useState('')
  const [conflictModal, setConflictModal] = useState<{
    nodeId: string
    loading: boolean
    resolving: boolean
    error: string
    serverNode: ResearchNode | null
    serverProjectRevision: number
    local: { title: string; content: JSONContent; requirements: string }
  } | null>(null)
  const saveToastTimer = useRef<number | null>(null)
  const tabIdRef = useRef(crypto.randomUUID())
  const broadcastRef = useRef<BroadcastChannel | null>(null)
  const contentScrollRef = useRef<HTMLDivElement>(null)
  const docTreeRef = useRef<DocTreeApi>(null)
  const dirHoveringRef = useRef(false)
  const scrollSpySuppressedUntil = useRef(0)
  const treeUndoStack = useRef<
    (
      | { kind: 'delete-created'; nodeId: string; title: string; previousSelected: string }
      | { kind: 'move-back'; nodeId: string; parent: string | null; index: number; title: string }
    )[]
  >([])

  const onNodeStatus = useCallback(
    (id: string, value: NodeSaveState | null) =>
      setNodeStates(old => {
        const next = { ...old }
        if (value) next[id] = value
        else delete next[id]
        return next
      }),
    [],
  )

  const onLocalDraft = useCallback(
    (id: string, patch: LiveDraftPatch | null) =>
      setLiveDrafts(old => {
        if (!patch && !(id in old)) return old
        const next = { ...old }
        if (patch) next[id] = patch
        else delete next[id]
        return next
      }),
    [],
  )

  const onActiveEditor = useCallback((id: string, editorInstance: Editor | null, focusEvent = false) => {
    setActiveEditorState(prev => {
      if (!editorInstance) {
        return prev?.id === id ? null : prev
      }
      if (focusEvent || !prev || prev.id === id) {
        return { id, editor: editorInstance }
      }
      return prev
    })
  }, [])

  const copiedChapter = useRef<{ project: string; node: string } | null>(null)
  const handles = useRef(new Map<string, NodeHandle>())
  const fileInput = useRef<HTMLInputElement>(null)
  const mutation = useRef(false)
  const listRequest = useRef(0)
  const latest = useRef({ project, selected })
  latest.current = { project, selected }

  const flush = useCallback(async () => {
    await Promise.all([...handles.current.values()].map(h => h.save()))
    return true
  }, [])

  const guard = useCallback(async () => {
    try {
      return await flush()
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }, [flush])

  useEffect(() => {
    registerGuard(guard)
    return () => registerGuard(null)
  }, [guard, registerGuard])

  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  const run = async (fn: () => Promise<unknown>) => {
    if (mutation.current) return
    mutation.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      mutation.current = false
    }
  }

  const list = useCallback(async () => {
    const request = ++listRequest.current
    const result = await platformApi<{ items: ResearchProjectSummary[] }>(`${API}/projects?managed=1`)
    if (request === listRequest.current) {
      setItems(result.items)
      setListLoading(false)
    }
  }, [])

  const load = useCallback(
    async (pid: string, nid?: string) => {
      const next = await platformApi<ResearchProject>(`${API}/projects/${pid}`)
      if (latest.current.project?.id !== pid) {
        setTaskDetail(null)
        setRemediationOpen(false)
        setHistoryView(prev => ({ ...prev, open: false }))
        setReadMode('focus')
        setDirFilter('all')
        setExpandedEmptyParents(new Set())
        setContCollapsed(new Set())
        treeUndoStack.current = []
        setCanUndoTree(false)
      }
      setProject(next)
      setLiveDrafts({})
      setActiveEditorState(null)
      const valid = next.nodes.some(n => n.id === nid)
      const nextSelected = valid ? nid! : next.nodes.find(n => n.parent === null)?.id || ''
      setSelected(nextSelected)
      try {
        const raw = localStorage.getItem(`qihbg:research:tree:${account.id}:${pid}`)
        const ids = raw ? JSON.parse(raw) : next.nodes.map(n => n.id)
        setOpen(
          new Set(
            Array.isArray(ids) ? ids.filter((id: string) => next.nodes.some(n => n.id === id)) : next.nodes.map(n => n.id),
          ),
        )
      } catch {
        setOpen(new Set(next.nodes.map(n => n.id)))
      }
      setResults(null)
      setNewChapter(null)
      setRenamingId(null)
      setEpoch(v => v + 1)
      return next
    },
    [account.id],
  )

  useEffect(() => {
    void platformApi<{ drawioUrl: string }>(`${API}/config`)
      .then(config => {
        ;(window as unknown as { researchDrawioUrl: string }).researchDrawioUrl = config.drawioUrl
      })
      .catch(e => setError(e.message))
    void list().catch(e => setError(e.message))
  }, [list])

  useEffect(() => {
    let sequence = 0
    const follow = async () => {
      const ticket = ++sequence
      const match = location.hash
        .split('?')[0]
        .match(/^#planning\/research(?:\/([a-f0-9]+)(?:\/(?:versions\/(\d+\.\d+)|([a-f0-9]+)))?)?$/)
      if (!match) return
      const old = latest.current
      if (!(await guard())) {
        history.replaceState(null, '', old.project ? `#planning/research/${old.project.id}/${old.selected}` : '#planning/research')
        return
      }
      try {
        if (match[1] && match[2]) {
          setProject(null)
          setBusinessHistory(null)
          setHistoryLoading(true)
          const value = await platformApi<{ content: Review['snapshot']; created: string }>(
            `${REVIEW_API}/progress/${match[1]}/versions/${match[2]}`,
          )
          if (ticket === sequence) setBusinessHistory({ ...value, version: match[2] })
        } else if (match[1]) {
          setBusinessHistory(null)
          await load(match[1], match[3])
        } else {
          setBusinessHistory(null)
          setProject(null)
          setSelected('')
          setListVisit(location.hash)
          setListLoading(true)
          await list()
        }
      } catch (e) {
        if (ticket === sequence) setError((e as Error).message)
      } finally {
        if (ticket === sequence) setHistoryLoading(false)
      }
    }
    void follow()
    window.addEventListener('hashchange', follow)
    return () => {
      sequence++
      window.removeEventListener('hashchange', follow)
    }
  }, [guard, load, list])

  useEffect(() => {
    if (project) {
      try {
        localStorage.setItem(`qihbg:research:tree:${account.id}:${project.id}`, JSON.stringify([...open]))
      } catch {
        /* Directory expansion does not affect saved content. */
      }
    }
  }, [open, project?.id, account.id])

  useEffect(() => {
    if (!project?.workflow) return
    const pid = project.id
    const timer = setInterval(() => {
      void platformApi<ResearchProject>(`${API}/projects/${pid}`)
        .then(next => {
          if (latest.current.project?.id !== pid) return
          setProject(p => (p ? { ...p, workflow: next.workflow } : p))
        })
        .catch(e => setError(e.message))
    }, 5000)
    return () => clearInterval(timer)
  }, [project?.id])

  const canEdit = Boolean(
    project &&
      (managementWorkbench()?.taskId === project.id || !project.workflow ||
        (!project.workflow.archived &&
          (project.workflow.state === 'content' || (project.workflow.unified && ['internal', 'final'].includes(project.workflow.state))))),
  )

  // Live merged nodes for outline progress, titles & branch cards without remounting active editors.
  const effectiveNodes = useMemo(() => {
    if (!project) return []
    return project.nodes.map(n => {
      const patch = liveDrafts[n.id]
      if (!patch) return n
      return {
        ...n,
        title: patch.title !== undefined ? patch.title : n.title,
        content: patch.content !== undefined ? patch.content : n.content,
      }
    })
  }, [project, liveDrafts])

  const outlineMeta = useMemo(() => buildResearchOutlineMeta(effectiveNodes), [effectiveNodes])

  const tree = useMemo(() => {
    const records = new Map<string, TreeNode<ResearchNode>>(effectiveNodes.map(n => [n.id, { ...n, children: [] }]))
    const roots: TreeNode<ResearchNode>[] = []
    for (const node of [...records.values()].sort((a, b) => a.position - b.position)) {
      if (node.parent && records.has(node.parent)) records.get(node.parent)!.children!.push(node)
      else roots.push(node)
    }
    return roots
  }, [effectiveNodes])

  const filteredTree = useMemo(() => {
    if (dirFilter !== 'pending') return tree
    const keepIds = new Set<string>()
    for (const n of effectiveNodes) {
      const st = outlineMeta.statsMap.get(n.id)
      const isPending = st ? (st.hasChildren ? st.filled < st.total : !st.ownFilled) : true
      if (isPending) {
        for (const anc of outlineMeta.pathOf(n.id)) keepIds.add(anc.id)
      }
    }
    const filterWalk = (nodes: TreeNode<ResearchNode>[]): TreeNode<ResearchNode>[] =>
      nodes
        .filter(n => keepIds.has(n.id))
        .map(n => ({ ...n, children: n.children ? filterWalk(n.children) : [] }))
    return filterWalk(tree)
  }, [tree, dirFilter, effectiveNodes, outlineMeta])

  const directoryTree = useMemo(() => {
    if (!newChapter || newChapter.source !== 'tree' || !project || !canEdit) return filteredTree
    const draft: TreeNode<ResearchNode> = {
      id: DRAFT_CHAPTER,
      project: project.id,
      parent: newChapter.parent,
      position: 0,
      title: '新章节',
      content: { type: 'doc' },
      revision: 0,
      updated: '',
      children: [],
    }
    const insert = (nodes: TreeNode<ResearchNode>[]): TreeNode<ResearchNode>[] =>
      nodes.map(n => ({
        ...n,
        children: n.id === newChapter.parent ? [draft, ...(n.children || [])] : insert(n.children || []),
      }))
    return newChapter.parent === null ? [...filteredTree, draft] : insert(filteredTree)
  }, [filteredTree, newChapter, project, canEdit])

  const effectiveOpen = useMemo(() => {
    if (dirFilter === 'pending') return new Set(effectiveNodes.map(n => n.id))
    return open
  }, [dirFilter, effectiveNodes, open])

  const beginChapter = (parent: string | null, source: 'tree' | 'cards' = 'tree') => {
    setNodeName('')
    setResults(null)
    setRenamingId(null)
    if (parent && source === 'tree') setOpen(old => new Set([...old, parent]))
    if (dirFilter === 'pending' && source === 'tree') setDirFilter('all')
    setNewChapter({ parent, source })
  }

  const createChapter = () =>
    void run(async () => {
      if (!newChapter || !nodeName.trim()) return
      if (await structure({ action: 'create', title: nodeName.trim(), parent: newChapter.parent })) {
        setNewChapter(null)
        setDirectoryVisit(v => v + 1)
      }
    })

  // Subtree nodes of the selected chapter (used by continuous reading & export/import).
  const subtreeItems = useMemo(() => outlineMeta.subtreeOf(selected), [outlineMeta, selected])
  const selectedNode = useMemo(() => project?.nodes.find(n => n.id === selected) || null, [project, selected])
  const selectedEffectiveNode = useMemo(() => outlineMeta.nodeMap.get(selected) || null, [outlineMeta, selected])
  const selectedStats = outlineMeta.statsMap.get(selected)

  const scrollContentToTop = useCallback(() => {
    const pane = contentScrollRef.current
    if (pane) pane.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    if (window.innerWidth <= 767) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(`qihbg:research:page-width:${account.id}`, pageWidth)
    } catch {
      /* Ignore unavailable localStorage */
    }
  }, [account.id, pageWidth])

  useEffect(() => {
    if (!fullscreen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target?.closest('[role="dialog"],[role="menu"],input,textarea,[contenteditable="true"],.tiptap')) return
      setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [fullscreen])

  const select = async (id: string, opts?: { forceRoot?: boolean }) => {
    // In continuous reading mode, clicking a child inside the current subtree smoothly scrolls directly to it.
    if (
      readMode === 'continuous' &&
      !opts?.forceRoot &&
      id !== selected &&
      subtreeItems.some(item => item.node.id === id)
    ) {
      setNewChapter(null)
      setRenamingId(prev => (prev === id ? prev : null))
      setResults(null)
      setDirectoryVisit(v => v + 1)
      // Ensure any collapsed ancestors in the continuous view are expanded
      const path = outlineMeta.pathOf(id)
      const ancIds = path.slice(0, -1).map(n => n.id)
      const needUncollapse = ancIds.some(aid => contCollapsed.has(aid))
      if (needUncollapse) {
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
        const el = document.getElementById('research-node-' + id)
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

    if (!(await guard())) return
    setNewChapter(null)
    setRenamingId(prev => (prev === id ? prev : null))
    if (latest.current.selected !== id) setActiveEditorState(null)
    setSelected(id)
    setScrollSpyId(id)
    scrollSpySuppressedUntil.current = Date.now() + 350
    setDirectoryVisit(v => v + 1)
    setResults(null)
    // Ensure ancestors are expanded in directory
    const path = outlineMeta.pathOf(id)
    if (path.length > 1) {
      setOpen(old => {
        const next = new Set(old)
        for (const anc of path.slice(0, -1)) next.add(anc.id)
        return next
      })
    }
    history.replaceState(
      null,
      '',
      `#planning/research/${project!.id}/${id}${researchParams().get('list') ? '?list=' + researchParams().get('list') : ''}`,
    )
    requestAnimationFrame(scrollContentToTop)
  }

  const showSaveToast = useCallback((msg: string) => {
    setSaveToast(msg)
    if (saveToastTimer.current !== null) window.clearTimeout(saveToastTimer.current)
    saveToastTimer.current = window.setTimeout(() => {
      saveToastTimer.current = null
      setSaveToast('')
    }, 2600)
  }, [])

  useEffect(() => {
    void pruneExpiredDrafts()
    return () => {
      if (saveToastTimer.current !== null) window.clearTimeout(saveToastTimer.current)
    }
  }, [])

  // Multi-tab BroadcastChannel sync so same-browser tabs stay in sync and avoid silent conflicts.
  useEffect(() => {
    if (!project?.id || typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel(`qihbg:research:sync:${account.id}:${project.id}`)
    broadcastRef.current = channel
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; tabId?: string; node?: ResearchNode } | null
      if (!data || data.tabId === tabIdRef.current) return
      if (data.type === 'node-saved' && data.node) {
        const incoming = data.node
        setProject(p => (p ? { ...p, nodes: p.nodes.map(n => (n.id === incoming.id ? incoming : n)) } : p))
        if (incoming.updated) setLastSavedAt(incoming.updated)
        const handle = handles.current.get(incoming.id)
        if (handle) {
          if (handle.dirty()) {
            setNotice(`检测到你在其他窗口更新了「${incoming.title}」，保存时将提供双栏对比选择。`)
          } else {
            handle.syncExternal(incoming)
          }
        }
      }
    }
    return () => {
      channel.close()
      if (broadcastRef.current === channel) broadcastRef.current = null
    }
  }, [account.id, project?.id])

  const update = useCallback(
    (node: ResearchNode) => {
      setProject(p => (p ? { ...p, nodes: p.nodes.map(n => (n.id === node.id ? node : n)) } : p))
      setLastSavedAt(node.updated || new Date().toISOString())
      try {
        broadcastRef.current?.postMessage({ type: 'node-saved', tabId: tabIdRef.current, node })
      } catch {
        /* BroadcastChannel may already be closed. */
      }
    },
    [],
  )

  const structure = async (body: Record<string, unknown>, opts?: { recordUndo?: boolean; restoreSelected?: string }) => {
    const currentProject = latest.current.project
    if (!currentProject || !(await guard())) return false
    const prevSelected = latest.current.selected
    const next = await post<ResearchProject>(`${API}/projects/${currentProject.id}/tree`, {
      ...body,
      revision: currentProject.revision,
    })
    setProject(next)
    setLiveDrafts({})
    setActiveEditorState(null)
    setOpen(old => {
      const merged = new Set(old)
      for (const n of next.nodes) {
        if (!currentProject.nodes.some(prev => prev.id === n.id)) {
          if (n.parent) merged.add(n.parent)
          merged.add(n.id)
        }
      }
      return merged
    })
    if (body.action === 'create' || body.action === 'duplicate') {
      const targetId = next.selectedNodeId || ''
      if (opts?.recordUndo !== false && targetId) {
        const createdNode = next.nodes.find(n => n.id === targetId)
        treeUndoStack.current.push({
          kind: 'delete-created',
          nodeId: targetId,
          title: createdNode?.title || String(body.title || '新章节'),
          previousSelected: prevSelected,
        })
        if (treeUndoStack.current.length > 30) treeUndoStack.current.shift()
        setCanUndoTree(true)
      }
      setSelected(targetId)
      history.replaceState(
        null,
        '',
        `#planning/research/${next.id}/${targetId}${researchParams().get('list') ? '?list=' + researchParams().get('list') : ''}`,
      )
    } else if (opts?.restoreSelected && next.nodes.some(n => n.id === opts.restoreSelected)) {
      setSelected(opts.restoreSelected)
      history.replaceState(
        null,
        '',
        `#planning/research/${next.id}/${opts.restoreSelected}${researchParams().get('list') ? '?list=' + researchParams().get('list') : ''}`,
      )
    } else if (!next.nodes.some(n => n.id === latest.current.selected)) {
      setSelected(next.nodes.find(n => n.parent === null)?.id || '')
    }
    return true
  }

  const undoTreeAction = async () => {
    const currentProject = latest.current.project
    if (!currentProject || !canEdit || !treeUndoStack.current.length) return
    const entry = treeUndoStack.current.pop()!
    setCanUndoTree(treeUndoStack.current.length > 0)
    if (entry.kind === 'delete-created') {
      if (!currentProject.nodes.some(n => n.id === entry.nodeId)) {
        setNotice('该目录记录已不存在，无需撤销。')
        return
      }
      if (await structure({ action: 'delete', nodeId: entry.nodeId }, { recordUndo: false, restoreSelected: entry.previousSelected })) {
        setDirectoryVisit(v => v + 1)
        setNotice(`已撤销：移除了刚新增/复制的「${entry.title}」。`)
      } else {
        treeUndoStack.current.push(entry)
        setCanUndoTree(true)
      }
      return
    }
    if (!currentProject.nodes.some(n => n.id === entry.nodeId)) {
      setNotice('该章节已不存在，无法撤销移动。')
      return
    }
    if (
      await structure(
        { action: 'move', nodeId: entry.nodeId, parent: entry.parent, index: entry.index },
        { recordUndo: false },
      )
    ) {
      setDirectoryVisit(v => v + 1)
      setNotice(`已撤销「${entry.title}」的目录移动。`)
    } else {
      treeUndoStack.current.push(entry)
      setCanUndoTree(true)
    }
  }

  const startRename = (id: string, currentTitle: string) => {
    if (!canEdit || busy) return
    setNewChapter(null)
    setRenamingId(id)
    setRenameValue(currentTitle)
  }

  const commitRename = () => {
    const targetId = renamingId
    const trimmed = renameValue.trim()
    setRenamingId(null)
    if (!targetId || !trimmed || !project || !canEdit) return
    const existing = outlineMeta.nodeMap.get(targetId)
    if (!existing || existing.title === trimmed) return
    const mounted = handles.current.get(targetId)
    if (mounted) {
      mounted.setTitle(trimmed)
      return
    }
    void run(async () => {
      if (!(await guard())) return
      const serverNode = latest.current.project?.nodes.find(n => n.id === targetId)
      if (!serverNode) return
      const payload = researchWorkspaceValue({
        title: trimmed,
        content: serverNode.content,
        requirements: serverNode.requirements,
      })
      const savedNode = await post<ResearchNode>(`${API}/nodes/${targetId}`, {
        ...payload,
        revision: serverNode.revision,
        key: crypto.randomUUID(),
      })
      update(savedNode)
      setNotice(`已重命名为「${trimmed}」。`)
    })
  }

  const duplicateChapter = async (id: string) => {
    if (!project || !canEdit || !(await guard())) return
    if (
      await structure({
        action: 'duplicate',
        nodeId: id,
        nodes: Object.fromEntries(project.nodes.map(n => [n.id, handles.current.get(n.id)?.revision() ?? n.revision])),
      })
    ) {
      setDirectoryVisit(v => v + 1)
      setNotice('已复制章节及全部下级，可修改副本名称和内容。')
    }
  }

  const copyChapter = (id: string) => {
    if (!project) return
    copiedChapter.current = { project: project.id, node: id }
    setNotice('已复制章节，目录中按 Ctrl/Cmd+V 创建同级副本。')
  }

  const move = async (id: string, op: DropOp) => {
    if (!canEdit || busy || dirFilter !== 'all') return
    await run(async () => {
      const outcome = treeModel.move(tree, id, op)
      if (outcome.tree === tree) return
      const movingNode = project?.nodes.find(n => n.id === id)
      const oldSiblings = (project?.nodes || [])
        .filter(n => n.parent === (movingNode?.parent ?? null))
        .sort((a, b) => a.position - b.position)
      const oldIndex = oldSiblings.findIndex(n => n.id === id)
      if (await structure({ action: 'move', nodeId: id, parent: outcome.result.parentId, index: outcome.result.index }, { recordUndo: false })) {
        if (movingNode && oldIndex >= 0) {
          treeUndoStack.current.push({
            kind: 'move-back',
            nodeId: id,
            parent: movingNode.parent,
            index: oldIndex,
            title: movingNode.title,
          })
          if (treeUndoStack.current.length > 30) treeUndoStack.current.shift()
          setCanUndoTree(true)
        }
      }
    })
  }

  const undoTreeRef = useRef(undoTreeAction)
  undoTreeRef.current = undoTreeAction
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const lower = e.key.toLowerCase()
      // Ctrl/Cmd+S: WPS-style active save everywhere inside the research workspace.
      if (lower === 's') {
        if (!latest.current.project) return
        e.preventDefault()
        if (!canEdit) {
          showSaveToast('当前调研为只读状态')
          return
        }
        const activeHandles = [...handles.current.values()]
        const hasDirty = activeHandles.some(h => h.dirty())
        if (!hasDirty) {
          const clock = formatSaveClock(latest.current.project.updated)
          showSaveToast(clock ? `已是最新内容（已保存于 ${clock}）` : '已是最新内容，已保存至云端')
          return
        }
        void Promise.all(activeHandles.map(h => h.resumeAndSave()))
          .then(() => {
            const clock = formatSaveClock(Date.now())
            showSaveToast(clock ? `已保存至云端 ${clock}` : '已保存至云端')
          })
          .catch(() => {
            // NodeSurface already displays inline offline/conflict/error state.
          })
        return
      }
      if (lower !== 'z') return
      if (!canEdit || !latest.current.project || !treeUndoStack.current.length) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input,textarea,[contenteditable="true"],.tiptap,[role="menu"],[role="dialog"]')) return
      e.preventDefault()
      void run(() => undoTreeRef.current())
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [canEdit, showSaveToast])

  const openConflictDialog = useCallback(async (nodeId: string) => {
    const currentProject = latest.current.project
    const handle = handles.current.get(nodeId)
    if (!currentProject || !handle) return
    const localSnapshot = handle.get()
    setConflictModal({
      nodeId,
      loading: true,
      resolving: false,
      error: '',
      serverNode: null,
      serverProjectRevision: currentProject.revision,
      local: {
        title: localSnapshot.title,
        content: localSnapshot.content,
        requirements: localSnapshot.requirements,
      },
    })
    try {
      const fresh = await platformApi<ResearchProject>(`${API}/projects/${currentProject.id}`)
      const serverNode = fresh.nodes.find(n => n.id === nodeId) || null
      setConflictModal(prev =>
        prev && prev.nodeId === nodeId
          ? {
              ...prev,
              loading: false,
              serverNode,
              serverProjectRevision: fresh.revision,
              error: serverNode ? '' : '云端该章节已被删除，建议选择「另存为副本章节」保留本地内容。',
            }
          : prev,
      )
    } catch (e) {
      setConflictModal(prev =>
        prev && prev.nodeId === nodeId ? { ...prev, loading: false, error: (e as Error).message } : prev,
      )
    }
  }, [])

  const resolveConflictOverwrite = async () => {
    if (!conflictModal?.serverNode) return
    const handle = handles.current.get(conflictModal.nodeId)
    if (!handle) return
    setConflictModal(prev => (prev ? { ...prev, resolving: true, error: '' } : prev))
    try {
      await handle.forceOverwrite(conflictModal.serverNode.revision)
      setConflictModal(null)
      showSaveToast('已用本地内容覆盖云端（原云端版本已保留在历史版本中）')
    } catch (e) {
      setConflictModal(prev => (prev ? { ...prev, resolving: false, error: (e as Error).message } : prev))
    }
  }

  const resolveConflictLoadServer = () => {
    if (!conflictModal?.serverNode) return
    const handle = handles.current.get(conflictModal.nodeId)
    handle?.loadServer(conflictModal.serverNode)
    setConflictModal(null)
    showSaveToast('已载入云端最新版本')
  }

  const resolveConflictCopy = async () => {
    const currentProject = latest.current.project
    if (!conflictModal || !currentProject) return
    const handle = handles.current.get(conflictModal.nodeId)
    setConflictModal(prev => (prev ? { ...prev, resolving: true, error: '' } : prev))
    try {
      const copyTitle = `${conflictModal.local.title.slice(0, 152)}（冲突副本）`
      const nextProject = await post<ResearchProject>(`${API}/projects/${currentProject.id}/tree`, {
        action: 'create',
        title: copyTitle,
        parent: conflictModal.serverNode ? conflictModal.serverNode.parent : null,
        afterNodeId: conflictModal.serverNode?.id,
        content: conflictModal.local.content,
        requirements: conflictModal.local.requirements,
        revision: conflictModal.serverProjectRevision,
      })
      if (conflictModal.serverNode) handle?.loadServer(conflictModal.serverNode)
      setProject(nextProject)
      setLiveDrafts({})
      setConflictModal(null)
      const createdId = nextProject.selectedNodeId || ''
      if (createdId) {
        setSelected(createdId)
        setScrollSpyId(createdId)
        history.replaceState(
          null,
          '',
          `#planning/research/${nextProject.id}/${createdId}${researchParams().get('list') ? '?list=' + researchParams().get('list') : ''}`,
        )
      }
      setNotice(`已保留云端原章节，并将你的本地内容另存为「${copyTitle}」。`)
    } catch (e) {
      setConflictModal(prev => (prev ? { ...prev, resolving: false, error: (e as Error).message } : prev))
    }
  }

  const showHistory = async (id: string, tab: HistoryEntryTab = 'chapter') => {
    if (!(await guard())) return
    setHistoryView({ open: true, tab, nodeId: id || latest.current.selected })
  }

  const saveVersionAsCopy = async (
    sourceNodeId: string,
    detail: { title: string; content: JSONContent; requirements?: string; revision: number },
  ) => {
    const currentProject = latest.current.project
    if (!currentProject || !canEdit) throw Error('当前调研为只读状态，无法创建副本章节。')
    const sourceNode = currentProject.nodes.find(n => n.id === sourceNodeId)
    const copyTitle = `${detail.title.slice(0, 148)}（历史副本 R${detail.revision}）`
    const nextProject = await post<ResearchProject>(`${API}/projects/${currentProject.id}/tree`, {
      action: 'create',
      title: copyTitle,
      parent: sourceNode ? sourceNode.parent : null,
      afterNodeId: sourceNode?.id,
      content: detail.content,
      requirements: detail.requirements || '',
      revision: currentProject.revision,
    })
    setProject(nextProject)
    setLiveDrafts({})
    const createdId = nextProject.selectedNodeId || ''
    if (createdId) {
      setSelected(createdId)
      setScrollSpyId(createdId)
      history.replaceState(
        null,
        '',
        `#planning/research/${nextProject.id}/${createdId}${researchParams().get('list') ? '?list=' + researchParams().get('list') : ''}`,
      )
    }
    setNotice(`已将历史版本另存为副本章节「${copyTitle}」。`)
  }

  const restoreDraft = async (nodeId: string, revisionId: string) => {
    if (!canEdit) throw Error('当前调研为只读状态，无法恢复历史草稿。')
    if (!(await guard())) throw Error('当前存在未完成保存的修改，请先在正文处理保存问题后重试。')
    const currentProject = latest.current.project
    const node = currentProject?.nodes.find(n => n.id === nodeId)
    if (!currentProject || !node) throw Error('章节已变化，请重新读取后再恢复。')
    await post(`${API}/nodes/${nodeId}`, {
      revision: handles.current.get(nodeId)?.revision() ?? node.revision,
      key: crypto.randomUUID(),
      title: node.title,
      content: node.content,
      restore: revisionId,
    })
    await load(currentProject.id, latest.current.selected)
  }

  const exportContent = async (format: 'json' | 'html' | 'md' | 'zip') => {
    if (!project || !(await guard())) return
    if (format === 'zip') {
      const response = await fetch(`${API}/projects/${project.id}/archive?root=${selected}`, { credentials: 'same-origin' })
      if (!response.ok) throw Error((await response.json()).message || '导出失败')
      download(project.name + '.research.zip', await response.blob())
      return
    }
    const nodes = subtreeItems.map(({ node: n }) => {
      const serverNode = project.nodes.find(item => item.id === n.id) || n
      const value = { ...serverNode, ...handles.current.get(n.id)?.get() }
      return {
        id: value.id,
        parent: value.parent,
        position: value.position,
        title: value.title,
        content: researchFinalContent(value.content),
      }
    })
    if (format === 'json')
      return download(
        project.name + '.research.json',
        JSON.stringify({ format: 'qihbg-research-v1', name: project.name, nodes }, null, 2),
      )
    const html = nodes
      .map(
        n =>
          `<section><h1>${DOMPurify.sanitize(n.title, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] })}</h1>${generateHTML(n.content, mainExtensions)}</section>`,
      )
      .join('\n')
    if (format === 'md') download(project.name + '.md', htmlToMarkdown(html), 'text/markdown;charset=utf-8')
    else
      download(
        project.name + '.html',
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>调研内容</title><style>body{font:16px/1.7 system-ui;max-width:1000px;margin:40px auto;padding:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:8px}img{max-width:100%}section{margin:32px 0}</style><body>' + // audit-token-ignore: 独立导出的静态业务文档，保留原中性表格边框，不属于平台主题界面
          DOMPurify.sanitize(html) +
          '</body></html>',
        'text/html;charset=utf-8',
      )
  }

  const importContent = async (file: File) => {
    if (!project || !canEdit || !(await guard())) return
    const archive = await researchImportArchive(file)
    const response = await fetch(`${API}/projects/${project.id}/archive`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/zip', 'If-Match': String(project.revision), 'X-Parent-Node': selected },
      body: archive,
    })
    const result = await response.json()
    if (!response.ok) throw Error(result.message || result.error || '导入失败')
    await load(project.id, selected)
    setNotice(`已导入${result.importedCount}个节点及其附件。`)
  }

  const back = () =>
    void run(async () => {
      if (!(await guard())) return
      setHistoryView(prev => ({ ...prev, open: false }))
      const token = researchParams().get('list')
      if (token) returnResearch(token)
      else location.hash = 'planning/research'
    })

  // Visible continuous nodes honoring per-branch collapse state
  const continuousVisible = useMemo(() => {
    if (readMode !== 'continuous') return []
    const out: { node: ResearchNode; relDepth: number }[] = []
    let skipBelowDepth: number | null = null
    for (const item of subtreeItems) {
      if (skipBelowDepth !== null && item.relDepth > skipBelowDepth) continue
      skipBelowDepth = null
      const serverNode = project?.nodes.find(n => n.id === item.node.id)
      if (!serverNode) continue
      out.push({ node: serverNode, relDepth: item.relDepth })
      if (contCollapsed.has(item.node.id)) skipBelowDepth = item.relDepth
    }
    return out
  }, [readMode, subtreeItems, project, contCollapsed])

  const mountedIds = useMemo(() => {
    if (readMode === 'focus') return selectedNode ? [selectedNode.id] : []
    return continuousVisible.map(item => item.node.id)
  }, [readMode, selectedNode, continuousVisible])

  const currentStates = Object.values(nodeStates).filter(s => mountedIds.includes(s.id))
  const problems = currentStates.filter(s => s.error || s.recovery)
  const conflictNode = currentStates.find(s => s.conflict)
  const offlineNode = currentStates.find(s => s.offline)
  let copies = false
  try {
    copies =
      !!project && Object.keys(localStorage).some(key => key.startsWith(`qihbg:research:${account.id}:${project.id}:`))
  } catch {
    /* Node recovery will report unavailable local storage. */
  }
  const pillState: SavePillState = conflictNode
    ? 'conflict'
    : problems.some(s => s.error)
      ? 'error'
      : offlineNode
        ? 'offline'
        : problems.some(s => s.recovery)
          ? 'recovery'
          : currentStates.some(s => s.status === '正在保存…')
            ? 'saving'
            : copies || currentStates.some(s => s.status === '有修改')
              ? 'dirty'
              : 'saved'
  const effectiveLastSavedAt = lastSavedAt || project?.updated || ''

  const refreshWorkflow = async () => {
    if (!project) return
    const next = await platformApi<ResearchProject>(`${API}/projects/${project.id}`)
    setProject(old => (old?.id === next.id ? { ...old, workflow: next.workflow } : old))
  }

  const viewRemediation = () =>
    void run(async () => {
      if (!project || !(await guard())) return
      const info = await platformApi<{ reviews: { id: string; status: string }[] }>(`${REVIEW_API}/subjects/${project.id}`)
      const review = info.reviews.find(r => r.status === 'submitted') || info.reviews[0]
      if (review) openTaskReview(project.id, review.id)
    })

  // Focus mode empty parent smart collapse check
  const focusEmptyParentCollapsed = useMemo(() => {
    if (!selectedEffectiveNode || !selectedStats?.hasChildren) return false
    if (expandedEmptyParents.has(selectedEffectiveNode.id)) return false
    const st = nodeStates[selectedEffectiveNode.id]
    if (st?.error || st?.recovery) return false
    return !researchNodeHasOwnScaffold(selectedEffectiveNode.content, selectedEffectiveNode.requirements)
  }, [selectedEffectiveNode, selectedStats, expandedEmptyParents, nodeStates])

  // Prev / Next chapter calculation
  const curFlatIdx = outlineMeta.flatOrder.indexOf(selected)
  const prevChapterId = curFlatIdx > 0 ? outlineMeta.flatOrder[curFlatIdx - 1] : null
  const nextChapterId = curFlatIdx >= 0 && curFlatIdx < outlineMeta.flatOrder.length - 1 ? outlineMeta.flatOrder[curFlatIdx + 1] : null
  const prevChapter = prevChapterId ? outlineMeta.nodeMap.get(prevChapterId) : null
  const nextChapter = nextChapterId ? outlineMeta.nodeMap.get(nextChapterId) : null

  // Continuous reading Scroll-Spy: gently track visible chapter in left directory without fighting manual scroll.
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
        const el = document.getElementById('research-node-' + item.node.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= threshold) {
          currentId = item.node.id
        } else {
          break
        }
      }
      setScrollSpyId(prev => {
        if (prev === currentId) return prev
        if (!dirHoveringRef.current) docTreeRef.current?.scrollTo(currentId)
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

  const breadcrumbs = useMemo(() => {
    const targetId = readMode === 'continuous' && scrollSpyId && outlineMeta.nodeMap.has(scrollSpyId) ? scrollSpyId : selected
    return targetId ? outlineMeta.pathOf(targetId) : []
  }, [outlineMeta, selected, readMode, scrollSpyId])

  const activeToolbarEditor =
    canEdit &&
    activeEditorState &&
    !activeEditorState.editor.isDestroyed &&
    mountedIds.includes(activeEditorState.id) &&
    !(readMode === 'focus' && focusEmptyParentCollapsed)
      ? activeEditorState.editor
      : null

  const activeToolbarLabel = activeEditorState
    ? (() => {
        const target = outlineMeta.nodeMap.get(activeEditorState.id)
        const num = outlineMeta.numMap.get(activeEditorState.id)
        return target ? `当前编辑：${num ? num + ' ' : ''}${target.title}` : undefined
      })()
    : undefined

  return (
    <I18nextProvider i18n={i18n}>
      <MantineProvider
        forceColorScheme={dark ? 'dark' : 'light'}
        cssVariablesSelector=":root"
        theme={{ fontFamily: 'var(--font-sans)', fontSizes: { sm: '13px', md: '14px' }, defaultRadius: 'md' }}
      >
        <ModalsProvider>
          <div
            className={
              'research-workbench' +
              (!project && !businessHistory ? ' research-project-index' : ' research-detail') +
              (fullscreen && project ? ' is-fullscreen' : '')
            }
            data-mode={canEdit ? 'work' : 'preview'}
          >
            <Notifications position="bottom-right" />
            {!project && !businessHistory && !historyLoading && (
              <ProjectLibraryHeader
                icon={<Search />}
                title="调研中心"
                description="查看当前调研项目及历史版本。"
                actions={
                  <Button
                    variant="outline"
                    onClick={() => {
                      location.hash = 'planning/tasks'
                    }}
                  >
                    前往任务进度
                    <ArrowRight />
                  </Button>
                }
              />
            )}
            {error && (
              <div className="research-feedback" role="alert">
                {error}
                <Button variant="ghost" size="sm" onClick={() => setError('')}>
                  关闭
                </Button>
              </div>
            )}
            {notice && (
              <div role="status" className="research-feedback flex items-center justify-between gap-3">
                <span>{notice}</span>
                <span className="flex items-center gap-1">
                  {canEdit && canUndoTree && !notice.startsWith('已撤销') && (
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(undoTreeAction)}>
                      撤销（Ctrl+Z）
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={() => setNotice('')}>
                    关闭
                  </Button>
                </span>
              </div>
            )}
            {historyLoading ? (
              <p role="status">正在读取历史调研…</p>
            ) : businessHistory ? (
              <ResearchHistoryDetail
                key={businessHistory.version + ':' + businessHistory.created}
                snapshot={businessHistory.content}
                version={businessHistory.version}
                created={businessHistory.created}
                owner={account.id}
                onBack={() => returnResearch(researchParams().get('list') || '')}
              />
            ) : !project ? (
              <ResearchProjectLibrary key={listVisit} owner={account.id} onChanged={list} items={items} busy={listLoading || busy} />
            ) : (
              <>
                <ResearchDetailHeader
                  name={project.name}
                  version={project.workflow?.version}
                  workflow={project.workflow}
                  type={taskDetail?.subject.project === project.id ? taskDetail.type : undefined}
                  owner={managementWorkbench()?.ownerName || account.name}
                  onBack={back}
                  statusSlot={
                    canEdit ? (
                      <div className="research-save-slot">
                        <SaveStatusPill
                          state={pillState}
                          lastSavedAt={effectiveLastSavedAt}
                          onClick={() => {
                            if (conflictNode) {
                              void openConflictDialog(conflictNode.id)
                            } else if (problems.length > 0) {
                              document.getElementById('research-node-' + problems[0].id)?.scrollIntoView({ block: 'center' })
                            } else {
                              void run(() => showHistory(selected, 'chapter'))
                            }
                          }}
                        />
                        {saveToast && (
                          <span className="research-save-toast" role="status">
                            {saveToast}
                          </span>
                        )}
                      </div>
                    ) : null
                  }
                  actions={
                    <>
                      {project.workflow && (
                        <WorkflowActions
                          compact
                          beforeAction={guard}
                          showPlan={false}
                          workflow={project.workflow}
                          pid={project.id}
                          owner={account.id}
                          onChanged={async () => {
                            await load(project.id, selected)
                            await list()
                          }}
                        />
                      )}
                      {project.workflow?.unified && (
                        <ResearchTaskProgress
                          key={project.id}
                          pid={project.id}
                          revision={project.workflow.revision}
                          onLoaded={setTaskDetail}
                          beforeNavigate={guard}
                          nodes={project.nodes}
                          selectedNode={selected}
                          owner={account.id}
                          onRestore={canEdit ? restoreDraft : undefined}
                        />
                      )}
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
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="页面更多操作">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem disabled={busy} onSelect={() => void run(flush)}>
                            立即保存
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() => void run(() => showHistory(selected, 'chapter'))}
                          >
                            历史版本
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() => void run(() => showHistory(selected, 'project'))}
                          >
                            整份版本与大版本
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() => void run(() => showHistory(selected, 'trash'))}
                          >
                            章节回收站
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() =>
                              void run(async () => {
                                if (await guard()) await load(project.id, selected)
                              })
                            }
                          >
                            刷新目录
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  }
                />

                {project.workflow?.remediation && project.workflow.state === 'content' && (
                  <section className="research-remediation" aria-label="退回整改意见">
                    <div>
                      <strong>待整改</strong>
                      <p className={remediationOpen ? 'whitespace-pre-wrap' : 'research-remediation-excerpt'}>
                        {project.workflow.remediation}
                      </p>
                      <Button
                        variant="link"
                        size="content"
                        aria-expanded={remediationOpen}
                        onClick={() => setRemediationOpen(v => !v)}
                      >
                        {remediationOpen ? '收起' : '展开'}
                      </Button>
                    </div>
                    {remediationOpen && (
                      <Button variant="link" size="content" onClick={viewRemediation}>
                        查看对应评审
                      </Button>
                    )}
                  </section>
                )}

                {problems.length > 0 && (
                  <div className="research-save-summary" role="alert">
                    <strong>{problems.some(s => s.error) ? '有章节尚未完成保存' : '有待核对的本机副本'}</strong>
                    {problems.map(s => (
                      <Button
                        key={s.id}
                        variant="link"
                        size="content"
                        onClick={() => document.getElementById('research-node-' + s.id)?.scrollIntoView({ block: 'center' })}
                      >
                        定位：{s.name}
                        {s.recovery ? ' · 待恢复副本' : ' · ' + s.error}
                      </Button>
                    ))}
                  </div>
                )}

                {historyView.open ? (
                  <ResearchHistoryWorkspace
                    key={`${project.id}:${historyView.tab}:${historyView.nodeId}`}
                    initialTab={historyView.tab}
                    projectId={project.id}
                    projectRevision={project.revision}
                    nodes={project.nodes}
                    numMap={outlineMeta.numMap}
                    currentNodeId={historyView.nodeId || selected}
                    owner={account.id}
                    editable={canEdit}
                    beforeMutate={guard}
                    onClose={() => setHistoryView(prev => ({ ...prev, open: false }))}
                    onProjectReloaded={(nextProj, message) => {
                      const p = nextProj as ResearchProject
                      setProject(p)
                      setLiveDrafts({})
                      setEpoch(v => v + 1)
                      if (p.selectedNodeId && p.nodes.some(n => n.id === p.selectedNodeId)) {
                        setSelected(p.selectedNodeId)
                        setScrollSpyId(p.selectedNodeId)
                        history.replaceState(
                          null,
                          '',
                          `#planning/research/${p.id}/${p.selectedNodeId}${researchParams().get('list') ? '?list=' + researchParams().get('list') : ''}`,
                        )
                      }
                      if (message) setNotice(message)
                    }}
                    onRestoreVersion={restoreDraft}
                    onSaveVersionAsCopy={saveVersionAsCopy}
                  />
                ) : (
                <DocumentWorkspace
                  resizable
                  viewportFill
                  contentScrollRef={contentScrollRef}
                  storageKey={`qihbg:research:dir-width:${account.id}`}
                  defaultWidth={288}
                  minWidth={220}
                  maxWidth={440}
                  selectionKey={project.id + ':' + selected + ':' + directoryVisit}
                  label="调研目录"
                  directoryHeaderMeta={
                    <span className="research-dir-progress-chip" title="已填写实际调研成果的叶节点进度">
                      {outlineMeta.globalStats.filled}/{outlineMeta.globalStats.total} 已填
                    </span>
                  }
                  directoryActions={
                    canEdit && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy}
                        aria-label="新增章节"
                        onClick={() => beginChapter(null, 'tree')}
                      >
                        <Plus />
                      </Button>
                    )
                  }
                  directory={
                    <>
                      <form
                        className="research-search"
                        onSubmit={e => {
                          e.preventDefault()
                          void run(async () => {
                            if (!(await guard())) return
                            const r = await platformApi<{ items: { id: string; title: string; excerpt: string }[] }>(
                              `${API}/projects/${project.id}/search?q=${encodeURIComponent(query)}`,
                            )
                            setResults(r.items)
                          })
                        }}
                      >
                        <Input
                          aria-label="搜索调研内容"
                          value={query}
                          onChange={e => setQuery(e.target.value)}
                          placeholder="搜索调研内容…"
                        />
                        <Button size="icon-sm" variant="ghost" aria-label="搜索" disabled={!query.trim() || busy}>
                          <Search />
                        </Button>
                      </form>

                      {!results && (
                        <div className="research-dir-filter-row">
                          <div className="research-dir-filter-tabs" role="group" aria-label="目录筛选">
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
                          <span className="research-dir-count">{project.nodes.length} 章</span>
                        </div>
                      )}

                      <div
                        className="research-tree-container"
                        onMouseEnter={() => {
                          dirHoveringRef.current = true
                        }}
                        onMouseLeave={() => {
                          dirHoveringRef.current = false
                        }}
                        onKeyDown={e => {
                          if (!canEdit || busy || newChapter || renamingId || results) return
                          const command = documentDirectoryShortcut(e)
                          if (!command) return
                          if (command === 'undo') {
                            if (!treeUndoStack.current.length) return
                            e.preventDefault()
                            e.stopPropagation()
                            void run(undoTreeAction)
                            return
                          }
                          const id = (e.target as HTMLElement).closest('[role="treeitem"]')?.getAttribute('data-node-id') || selected
                          if (!project.nodes.some(n => n.id === id)) return
                          if (command === 'paste' && copiedChapter.current?.project !== project.id) return
                          e.preventDefault()
                          e.stopPropagation()
                          if (command === 'copy') copyChapter(id)
                          else void run(() => duplicateChapter(command === 'paste' ? copiedChapter.current!.node : id))
                        }}
                      >
                        {results ? (
                          <div className="research-search-results">
                            <Button variant="ghost" size="sm" onClick={() => setResults(null)}>
                              ← 返回目录
                            </Button>
                            {results.length === 0 ? (
                              <p className="px-2 py-3 text-xs text-muted-foreground">没有匹配的内容。</p>
                            ) : (
                              results.map(r => (
                                <Button key={r.id} variant="ghost" size="sm" onClick={() => void select(r.id)} title={r.excerpt}>
                                  {r.title}
                                </Button>
                              ))
                            )}
                          </div>
                        ) : (
                          <DocTree<ResearchNode>
                            ref={docTreeRef}
                            data={directoryTree}
                            openIds={effectiveOpen}
                            selectedId={
                              newChapter?.source === 'tree' && canEdit
                                ? DRAFT_CHAPTER
                                : readMode === 'continuous' && scrollSpyId && outlineMeta.nodeMap.has(scrollSpyId)
                                  ? scrollSpyId
                                  : selected
                            }
                            rowHeight={34}
                            indentPerLevel={14}
                            readOnly={!canEdit || busy || !!newChapter || !!renamingId || dirFilter !== 'all'}
                            onMove={move}
                            getDragLabel={n => n.title}
                            aria-label="调研节点树"
                            onToggle={(id, isOpen) =>
                              setOpen(old => {
                                const next = new Set(old)
                                if (isOpen) next.add(id)
                                else next.delete(id)
                                return next
                              })
                            }
                            onSelect={id => {
                              if (id !== DRAFT_CHAPTER) void select(id)
                            }}
                            emptyState={
                              <p className="px-2 py-4 text-xs text-muted-foreground">
                                {dirFilter === 'pending' ? '当前所有章节均已填写内容。' : '点击上方 ＋ 新增章节开始调研。'}
                              </p>
                            }
                            renderRow={({ node, level, rowRef, tabIndex, treeItemProps, isOpen, hasChildren, toggleOpen }) => {
                              if (node.id === DRAFT_CHAPTER) {
                                return (
                                  <div
                                    ref={rowRef as import('react').Ref<HTMLDivElement>}
                                    tabIndex={tabIndex}
                                    {...treeItemProps}
                                    className="research-inline-chapter"
                                  >
                                    <InlineNameForm
                                      label="新章节名称"
                                      value={nodeName}
                                      onChange={setNodeName}
                                      onConfirm={createChapter}
                                      onCancel={() => setNewChapter(null)}
                                      busy={busy}
                                    />
                                  </div>
                                )
                              }
                              const st = outlineMeta.statsMap.get(node.id)
                              const num = outlineMeta.numMap.get(node.id) || ''
                              const kind = statusKindOf(st)
                              const isRenaming = renamingId === node.id && canEdit

                              return (
                                <div
                                  ref={rowRef as import('react').Ref<HTMLDivElement>}
                                  tabIndex={tabIndex}
                                  {...treeItemProps}
                                  className={`research-tree-row${level === 0 ? ' is-top-level' : ''}${menuOpenNodeId === node.id ? ' is-menu-open' : ''}`}
                                  data-node-id={node.id}
                                  onClick={e => {
                                    if (!isRenaming && e.detail < 2) void select(node.id)
                                  }}
                                  onDoubleClick={e => {
                                    e.stopPropagation()
                                    startRename(node.id, node.title)
                                  }}
                                >
                                  {level > 0 && <span className="research-tree-guide" aria-hidden="true" />}
                                  <button
                                    type="button"
                                    className="research-tree-chevron"
                                    aria-label={isOpen ? '收起' + node.title : '展开' + node.title}
                                    disabled={!hasChildren}
                                    onClick={e => {
                                      e.stopPropagation()
                                      toggleOpen()
                                    }}
                                  >
                                    {hasChildren ? (isOpen ? '▾' : '▸') : ''}
                                  </button>
                                  <span className="research-tree-num">{num}</span>
                                  {isRenaming ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      aria-label="重命名章节"
                                      className="research-tree-rename-input"
                                      value={renameValue}
                                      onClick={e => e.stopPropagation()}
                                      onChange={e => setRenameValue(e.target.value)}
                                      onBlur={commitRename}
                                      onKeyDown={e => {
                                        e.stopPropagation()
                                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                          e.preventDefault()
                                          commitRename()
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault()
                                          setRenamingId(null)
                                        }
                                      }}
                                    />
                                  ) : (
                                    <span className="research-tree-label" title={canEdit ? `${node.title}（双击改名）` : node.title}>
                                      {node.title}
                                    </span>
                                  )}
                                  {!isRenaming && (
                                    <span className="research-tree-status" aria-hidden="true">
                                      <span className={`research-fill-dot is-${kind}`} />
                                      {st?.hasChildren ? `${st.filled}/${st.total}` : ''}
                                    </span>
                                  )}
                                  {canEdit && !isRenaming && (
                                    <span className="research-tree-hover-actions" onClick={e => e.stopPropagation()}>
                                      <Button
                                        type="button"
                                        size="icon-sm"
                                        variant="ghost"
                                        className="size-6"
                                        disabled={busy}
                                        title="新增下级章节"
                                        aria-label={`在${node.title}下新增子章节`}
                                        onClick={() => beginChapter(node.id, 'tree')}
                                      >
                                        <Plus className="size-3" />
                                      </Button>
                                      <Button
                                        type="button"
                                        size="icon-sm"
                                        variant="ghost"
                                        className="size-6"
                                        disabled={busy}
                                        title="复制章节及全部下级"
                                        aria-label={`复制${node.title}`}
                                        onClick={() => void run(() => duplicateChapter(node.id))}
                                      >
                                        <Copy className="size-3" />
                                      </Button>
                                      <DropdownMenu
                                        onOpenChange={isOpenMenu =>
                                          setMenuOpenNodeId(prev => (isOpenMenu ? node.id : prev === node.id ? null : prev))
                                        }
                                      >
                                        <DropdownMenuTrigger asChild>
                                          <Button
                                            type="button"
                                            size="icon-sm"
                                            variant="ghost"
                                            className="size-6"
                                            aria-label={node.title + '目录操作'}
                                          >
                                            <MoreHorizontal className="size-3" />
                                          </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent
                                          align="end"
                                          onClick={e => e.stopPropagation()}
                                          onCloseAutoFocus={e => {
                                            if (document.querySelector('.research-inline-chapter input')) {
                                              e.preventDefault()
                                              ;(document.querySelector('.research-inline-chapter input') as HTMLInputElement)?.focus()
                                            }
                                          }}
                                        >
                                          <DropdownMenuItem onSelect={() => beginChapter(node.id, 'tree')}>
                                            新增下级章节
                                          </DropdownMenuItem>
                                          <DropdownMenuItem onSelect={() => startRename(node.id, node.title)}>
                                            重命名章节
                                          </DropdownMenuItem>
                                          <DropdownMenuItem disabled={busy} onSelect={() => void run(() => duplicateChapter(node.id))}>
                                            创建章节副本
                                          </DropdownMenuItem>
                                          <DropdownMenuItem onSelect={() => copyChapter(node.id)}>
                                            复制章节（Ctrl/Cmd+C）
                                          </DropdownMenuItem>
                                          <DropdownMenuItem variant="destructive" onSelect={() => setRemove(node.id)}>
                                            <Trash2 className="size-3.5" />
                                            删除章节及下级
                                          </DropdownMenuItem>
                                        </DropdownMenuContent>
                                      </DropdownMenu>
                                    </span>
                                  )}
                                </div>
                              )
                            }}
                          />
                        )}
                      </div>
                      <div className="research-directory-footer">
                        {project.template_version && (
                          <span className="truncate text-[11px] text-muted-foreground">
                            {project.template_name || '行业调研模板'} V{project.template_version}
                          </span>
                        )}
                        <div className="research-directory-footer-actions">
                          <Button size="content" variant="link" onClick={() => setOpen(new Set(project.nodes.map(n => n.id)))}>
                            全展
                          </Button>
                          <Button size="content" variant="link" onClick={() => setOpen(new Set())}>
                            收起
                          </Button>
                        </div>
                      </div>
                    </>
                  }
                  tools={
                    <>
                      <nav className="research-breadcrumbs" aria-label="章节路径">
                        {breadcrumbs.length ? (
                          breadcrumbs.map((crumb, idx) => (
                            <span key={crumb.id} className="research-breadcrumb-item">
                              {idx > 0 && <span className="research-breadcrumb-sep">/</span>}
                              <button
                                type="button"
                                className={`research-breadcrumb-btn${idx === breadcrumbs.length - 1 ? ' is-current' : ''}`}
                                onClick={() => void select(crumb.id)}
                                title={crumb.title}
                              >
                                {crumb.title}
                              </button>
                            </span>
                          ))
                        ) : (
                          <span className="research-reading-range">选择章节开始调研</span>
                        )}
                      </nav>

                      <div className="research-content-tools">
                        <SegmentedControl
                          label="阅读模式"
                          value={readMode}
                          onChange={value => {
                            if (value === 'focus' || value === 'continuous') {
                              setReadMode(value)
                              setScrollSpyId(selected)
                              setActiveEditorState(null)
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
                        {project.workflow?.unified && (
                          <ResearchOutput
                            compact
                            key={project.id + ':' + project.workflow.version + ':' + project.workflow.revision}
                            pid={project.id}
                            onChanged={() => void refreshWorkflow().catch(e => setError(e.message))}
                          />
                        )}
                        <Button variant="outline" size="sm" disabled={busy} onClick={() => setAiOpen(true)}>
                          <Sparkles className="size-3.5" />
                          AI 规划建议
                        </Button>
                        {canEdit && (
                          <Button variant="outline" size="sm" disabled={!selected || busy} onClick={() => fileInput.current?.click()}>
                            <FileInput />
                            导入
                          </Button>
                        )}
                        <input
                          hidden
                          ref={fileInput}
                          type="file"
                          accept=".md,.markdown,.txt,.html,.htm,.json,.zip"
                          onChange={e => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (file) void run(() => importContent(file))
                          }}
                        />
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="sm" disabled={!selected || busy}>
                              <Download />
                              导出
                              <ChevronDown />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <p className="px-2 py-1 text-xs text-muted-foreground">当前章节及全部下级</p>
                            {(['json', 'html', 'md', 'zip'] as const).map(format => (
                              <DropdownMenuItem key={format} onSelect={() => void run(() => exportContent(format))}>
                                导出 {format.toUpperCase()}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </>
                  }
                  stickyBar={
                    activeToolbarEditor ? (
                      <ResearchSharedToolbar editor={activeToolbarEditor} targetLabel={activeToolbarLabel} />
                    ) : null
                  }
                >
                  <div className="research-content">
                    <div className="research-paper-sheet" data-page-width={pageWidth}>
                    {!selectedNode ? (
                      <p className="research-empty-content">
                        {canEdit ? '点击左侧目录 ＋ 新增章节，开始填写调研材料。' : '选择目录章节阅读调研材料。'}
                      </p>
                    ) : readMode === 'focus' ? (
                      <div className="research-focus-canvas">
                        <NodeSurface
                          key={selectedNode.id + ':' + epoch + ':focus'}
                          node={selectedNode}
                          owner={account.id}
                          editable={canEdit}
                          mode="focus"
                          num={outlineMeta.numMap.get(selectedNode.id) || ''}
                          stats={selectedStats}
                          emptyParentCollapsed={focusEmptyParentCollapsed}
                          onExpandEmptyParent={() =>
                            setExpandedEmptyParents(old => new Set([...old, selectedNode.id]))
                          }
                          onSaved={update}
                          onLocalDraft={onLocalDraft}
                          onStatus={onNodeStatus}
                          onError={setError}
                          onHistory={id => void run(() => showHistory(id))}
                          onConflict={id => void openConflictDialog(id)}
                          onDuplicate={id => void run(() => duplicateChapter(id))}
                          onActiveEditor={onActiveEditor}
                          ref={handle => {
                            if (handle) handles.current.set(selectedNode.id, handle)
                            else handles.current.delete(selectedNode.id)
                          }}
                        />

                        {newChapter?.source === 'cards' && newChapter.parent === selectedNode.id && canEdit && (
                          <div className="research-cards-inline-create">
                            <InlineNameForm
                              label="新下级分支名称"
                              value={nodeName}
                              onChange={setNodeName}
                              onConfirm={createChapter}
                              onCancel={() => setNewChapter(null)}
                              busy={busy}
                            />
                          </div>
                        )}

                        <ResearchBranchCards
                          parentId={selectedNode.id}
                          meta={outlineMeta}
                          editable={canEdit}
                          busy={busy}
                          onOpen={id => void select(id)}
                          onAddChild={() => beginChapter(selectedNode.id, 'cards')}
                          onDuplicate={id => void run(() => duplicateChapter(id))}
                          onDelete={id => setRemove(id)}
                          onContinuousMode={() => {
                            setReadMode('continuous')
                            setScrollSpyId(selectedNode.id)
                            requestAnimationFrame(scrollContentToTop)
                          }}
                        />

                        {(prevChapter || nextChapter) && (
                          <nav className="research-chapter-nav" aria-label="上下章节导航">
                            {prevChapter ? (
                              <button
                                type="button"
                                className="research-chapter-nav-btn is-prev"
                                onClick={() => void select(prevChapter.id)}
                              >
                                <small>
                                  <ArrowLeft className="size-3" />
                                  上一章
                                </small>
                                <strong>
                                  {outlineMeta.numMap.get(prevChapter.id)} {prevChapter.title}
                                </strong>
                              </button>
                            ) : (
                              <span />
                            )}
                            {nextChapter && (
                              <button
                                type="button"
                                className="research-chapter-nav-btn is-next"
                                onClick={() => void select(nextChapter.id)}
                              >
                                <small>
                                  下一章
                                  <ArrowRight className="size-3" />
                                </small>
                                <strong>
                                  {outlineMeta.numMap.get(nextChapter.id)} {nextChapter.title}
                                </strong>
                              </button>
                            )}
                          </nav>
                        )}
                      </div>
                    ) : (
                      <div className="research-continuous-canvas">
                        {continuousVisible.map(({ node: itemNode, relDepth }) => {
                          const eff = outlineMeta.nodeMap.get(itemNode.id) || itemNode
                          const st = outlineMeta.statsMap.get(itemNode.id)
                          const isEmptyParent =
                            !!st?.hasChildren &&
                            !expandedEmptyParents.has(itemNode.id) &&
                            !(nodeStates[itemNode.id]?.error || nodeStates[itemNode.id]?.recovery) &&
                            !researchNodeHasOwnScaffold(eff.content, eff.requirements)
                          return (
                            <NodeSurface
                              key={itemNode.id + ':' + epoch + ':cont'}
                              node={itemNode}
                              owner={account.id}
                              editable={canEdit}
                              mode="continuous"
                              relDepth={relDepth}
                              num={outlineMeta.numMap.get(itemNode.id) || ''}
                              stats={st}
                              isFocused={activeEditorState?.id === itemNode.id}
                              collapsed={contCollapsed.has(itemNode.id)}
                              onToggleCollapse={() =>
                                setContCollapsed(old => {
                                  const next = new Set(old)
                                  if (next.has(itemNode.id)) next.delete(itemNode.id)
                                  else next.add(itemNode.id)
                                  return next
                                })
                              }
                              onFocusSingle={() => {
                                setReadMode('focus')
                                void select(itemNode.id, { forceRoot: true })
                              }}
                              emptyParentCollapsed={isEmptyParent}
                              onExpandEmptyParent={() =>
                                setExpandedEmptyParents(old => new Set([...old, itemNode.id]))
                              }
                              onSaved={update}
                              onLocalDraft={onLocalDraft}
                              onStatus={onNodeStatus}
                              onError={setError}
                              onHistory={id => void run(() => showHistory(id))}
                              onConflict={id => void openConflictDialog(id)}
                              onActiveEditor={onActiveEditor}
                              ref={handle => {
                                if (handle) handles.current.set(itemNode.id, handle)
                                else handles.current.delete(itemNode.id)
                              }}
                            />
                          )
                        })}
                      </div>
                    )}
                    </div>
                  </div>
                </DocumentWorkspace>
                )}
              </>
            )}

            <footer className="research-footer">
              <span>仅展示当前账号的调研资料</span>
              <span>
                包含 AGPL 开源组件 ·{' '}
                <button type="button" onClick={() => window.dispatchEvent(new Event('platform-open-source-request'))}>
                  开源声明与对应源码
                </button>
              </span>
            </footer>

            <Dialog open={!!remove} onOpenChange={v => !v && setRemove(null)}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>删除节点及全部下级？</DialogTitle>
                  <DialogDescription>节点将从目录移除，历史与附件仍保留在数据库备份中。</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setRemove(null)}>
                    取消
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await structure({ action: 'delete', nodeId: remove })
                        setRemove(null)
                      })
                    }
                  >
                    确认删除节点
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Dialog
              open={!!conflictModal}
              onOpenChange={v => {
                if (!v && !conflictModal?.resolving) setConflictModal(null)
              }}
            >
              <DialogContent className="research-conflict-dialog">
                <DialogHeader>
                  <DialogTitle>内容有更新冲突，请选择保留哪一版</DialogTitle>
                  <DialogDescription>
                    检测到其他窗口或设备已更新此章节。你可以对照差异后，选择覆盖云端（原云端版本会自动保留在历史版本中）、另存为副本章节，或载入云端最新版本。
                  </DialogDescription>
                </DialogHeader>
                {conflictModal?.error && (
                  <p role="alert" className="text-sm text-destructive">
                    {conflictModal.error}
                  </p>
                )}
                {conflictModal?.loading ? (
                  <p role="status" className="py-6 text-sm text-muted-foreground">
                    正在读取云端最新版本以对比差异…
                  </p>
                ) : (
                  conflictModal && (
                    <TextDiffView
                      beforeLabel="云端最新内容"
                      afterLabel="我的本地内容"
                      beforeTitle={conflictModal.serverNode?.title}
                      afterTitle={conflictModal.local.title}
                      beforeLines={extractReadableLines(conflictModal.serverNode?.content)}
                      afterLines={extractReadableLines(conflictModal.local.content)}
                    />
                  )
                )}
                <DialogFooter className="research-conflict-footer">
                  <Button
                    variant="outline"
                    disabled={conflictModal?.resolving || conflictModal?.loading || !conflictModal?.serverNode}
                    onClick={resolveConflictLoadServer}
                  >
                    载入云端版本
                  </Button>
                  <Button
                    variant="outline"
                    disabled={conflictModal?.resolving || conflictModal?.loading}
                    onClick={() => void resolveConflictCopy()}
                  >
                    另存为副本章节
                  </Button>
                  <Button
                    disabled={conflictModal?.resolving || conflictModal?.loading || !conflictModal?.serverNode}
                    onClick={() => void resolveConflictOverwrite()}
                  >
                    {conflictModal?.resolving ? '正在处理…' : '用我的版本覆盖云端'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {project && aiOpen ? (
              <KnowledgeAiDialog
                open={aiOpen}
                onOpenChange={setAiOpen}
                context={{
                  projectId: project.id,
                  projectName: project.name,
                  sectionTitle: selectedNode?.title || undefined,
                  source: '调研中心',
                }}
                initialQuestion={`围绕「${project.name}」${selectedNode?.title ? `的「${selectedNode.title}」章节` : ''}，梳理可复用至企划的政策、竞品动向、产品差异化方向与风险提示。`}
              />
            ) : null}
          </div>
        </ModalsProvider>
      </MantineProvider>
    </I18nextProvider>
  )
}
