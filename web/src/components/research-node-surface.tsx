import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/core'
import { ChevronDown, ChevronRight, Copy, History, MoreHorizontal, Plus } from 'lucide-react'
import { saveDraft, saveDraftSyncFallback, loadDraft, removeDraft } from '@capability-ui/draft-store'
import { researchWorkspaceValue } from '@capability-ui/research/instructions'
import type { OutlineNodeStats } from '@capability-ui/research/outline-utils'
import { Button } from '@capability-ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import {
  NativeResearchEditor,
  researchBlockAction,
  validateResearchDocument,
  type ResearchEditorHandle,
} from '@capability-ui/research/native-editor'
import { researchDocumentIsEmpty } from '@capability-ui/research/document-content'
import { platformApi, PlatformApiError } from '@/lib/platform-api'
import {
  RESEARCH_API,
  downloadBlob,
  isTransientNetworkError,
  researchPost,
  statusKindOf,
  type LiveDraftPatch,
  type NodeSaveState,
  type ResearchNode,
  type ResearchProject,
} from '@/lib/research-utils'

const DEPTH_COLORS = [
  'var(--research-depth-1)',
  'var(--research-depth-2)',
  'var(--research-depth-3)',
  'var(--research-depth-4)',
  'var(--research-depth-5)',
]

export type NodeHandle = {
  save: () => Promise<void>
  resumeAndSave: () => Promise<void>
  get: () => { title: string; content: JSONContent; requirements: string }
  setTitle: (title: string) => void
  editor: () => ResearchEditorHandle | null
  dirty: () => boolean
  revision: () => number
  syncExternal: (next: ResearchNode) => void
  forceOverwrite: (serverRevision: number) => Promise<void>
  loadServer: (next: ResearchNode) => void
}

type NodeSurfaceProps = {
  node: ResearchNode
  owner: string
  editable: boolean
  mode: 'focus' | 'continuous'
  relDepth?: number
  num: string
  stats?: OutlineNodeStats
  isFocused?: boolean
  collapsed?: boolean
  onToggleCollapse?: () => void
  onFocusSingle?: () => void
  emptyParentCollapsed?: boolean
  onExpandEmptyParent?: () => void
  onSaved: (node: ResearchNode) => void
  onLocalDraft: (id: string, patch: LiveDraftPatch | null) => void
  onHistory: (id: string) => void
  onConflict: (id: string) => void
  onDuplicate?: (id: string) => void
  onError: (message: string) => void
  onStatus: (id: string, state: NodeSaveState | null) => void
  onActiveEditor: (id: string, editor: Editor | null, focusEvent?: boolean) => void
}

export const NodeSurface = forwardRef<NodeHandle, NodeSurfaceProps>(function NodeSurface(
  {
    node,
    owner,
    editable,
    mode,
    relDepth = 0,
    num,
    stats,
    isFocused = false,
    collapsed = false,
    onToggleCollapse,
    onFocusSingle,
    emptyParentCollapsed = false,
    onExpandEmptyParent,
    onSaved,
    onLocalDraft,
    onHistory,
    onConflict,
    onDuplicate,
    onError,
    onStatus,
    onActiveEditor,
  },
  ref,
) {
  const [name, setName] = useState(node.title)
  const [status, setStatus] = useState('已保存')
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [lastSavedAt, setLastSavedAt] = useState(node.updated || '')
  const [epoch, setEpoch] = useState(0)
  const [discard, setDiscard] = useState(false)
  const [recovery, setRecovery] = useState<{ title: string; content: JSONContent; requirements?: string } | null>(null)
  const editor = useRef<ResearchEditorHandle>(null)
  const revision = useRef(node.revision)
  const current = useRef(researchWorkspaceValue({ title: node.title, content: node.content, requirements: node.requirements }))
  const dirty = useRef(false)
  const seq = useRef(0)
  const paused = useRef(false)
  const running = useRef<Promise<void> | null>(null)
  const pending = useRef<{ body: Record<string, unknown>; seq: number } | null>(null)
  const debounceTimer = useRef<number | null>(null)
  const maxWaitTimer = useRef<number | null>(null)
  const draftTimer = useRef<number | null>(null)
  const retryTimer = useRef<number | null>(null)
  const retryAttempt = useRef(0)
  const saved = useRef(onSaved)
  saved.current = onSaved
  const localDraft = useRef(onLocalDraft)
  localDraft.current = onLocalDraft

  useEffect(
    () =>
      onStatus(node.id, {
        id: node.id,
        name,
        status,
        error,
        recovery: !!recovery,
        offline,
        conflict,
        lastSavedAt,
      }),
    [node.id, name, status, error, recovery, offline, conflict, lastSavedAt, onStatus],
  )
  useEffect(() => () => onStatus(node.id, null), [node.id, onStatus])

  const key = `qihbg:research:${owner}:${node.project}:${node.id}`

  const persistLocalDraftNow = useCallback(() => {
    if (draftTimer.current !== null) {
      window.clearTimeout(draftTimer.current)
      draftTimer.current = null
    }
    const snapshot = {
      title: current.current.title,
      content: current.current.content,
      requirements: current.current.requirements,
    }
    void saveDraft(key, snapshot).then(ok => {
      if (!ok) setError('本机暂存空间已满，请下载副本保留修改。')
    })
  }, [key])

  const scheduleLocalDraft = useCallback(() => {
    if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null
      persistLocalDraftNow()
    }, 300)
  }, [persistLocalDraftNow])

  useEffect(() => {
    let active = true
    void loadDraft<{ title: string; content: JSONContent; requirements?: string }>(key).then(stored => {
      if (!active || !stored?.payload?.content) return
      try {
        const candidate = researchWorkspaceValue({
          title: typeof stored.payload.title === 'string' ? stored.payload.title : current.current.title,
          content: stored.payload.content,
          requirements: stored.payload.requirements,
        })
        if (
          JSON.stringify({ title: candidate.title, content: candidate.content, requirements: candidate.requirements }) !==
          JSON.stringify(current.current)
        ) {
          setRecovery(candidate)
        } else {
          void removeDraft(key)
        }
      } catch {
        setError('本机副本无法读取，请先下载保留。')
      }
    })
    return () => {
      active = false
    }
  }, [key])

  const clearAutosaveTimers = useCallback(() => {
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }
    if (maxWaitTimer.current !== null) {
      window.clearTimeout(maxWaitTimer.current)
      maxWaitTimer.current = null
    }
    if (retryTimer.current !== null) {
      window.clearTimeout(retryTimer.current)
      retryTimer.current = null
    }
  }, [])

  const save = useCallback(async () => {
    clearAutosaveTimers()
    if (paused.current) throw Error('保存已暂停，请先处理节点中的错误。')
    if (running.current) return running.current
    const task = (async () => {
      while (dirty.current || pending.current) {
        const request = pending.current || {
          body: { ...current.current, revision: revision.current, key: crypto.randomUUID() },
          seq: seq.current,
        }
        pending.current = request
        setStatus('正在保存…')
        try {
          const next = await researchPost<ResearchNode>(`${RESEARCH_API}/nodes/${node.id}`, request.body)
          revision.current = next.revision
          pending.current = null
          retryAttempt.current = 0
          setOffline(false)
          setConflict(false)
          setLastSavedAt(next.updated || new Date().toISOString())
          saved.current(next)
          if (seq.current === request.seq) {
            dirty.current = false
            localDraft.current(node.id, null)
            void removeDraft(key)
          }
          setStatus(dirty.current ? '有修改' : '已保存')
          setError('')
        } catch (e) {
          persistLocalDraftNow()
          saveDraftSyncFallback(key, current.current)
          if (e instanceof PlatformApiError && e.status === 409) {
            pending.current = null
            paused.current = true
            setOffline(false)
            setConflict(true)
            setStatus('内容有更新冲突')
            setError(e.message || '内容在其他窗口或设备已更新，请对比后选择保留版本。')
            throw e
          }
          if (isTransientNetworkError(e)) {
            setOffline(true)
            setConflict(false)
            setStatus('网络已断开，已暂存在本机')
            setError('')
            const delay = Math.min(20000, 3000 * Math.pow(2, retryAttempt.current))
            retryAttempt.current = Math.min(retryAttempt.current + 1, 4)
            if (retryTimer.current !== null) window.clearTimeout(retryTimer.current)
            retryTimer.current = window.setTimeout(() => {
              retryTimer.current = null
              if ((dirty.current || pending.current) && !paused.current && !running.current) {
                void save().catch(() => {})
              }
            }, delay)
            throw e
          }
          if (e instanceof PlatformApiError && [400, 413, 422].includes(e.status)) pending.current = null
          paused.current = true
          setOffline(false)
          setConflict(false)
          setStatus('保存已暂停')
          setError((e as Error).message)
          throw e
        }
      }
    })()
    running.current = task
    try {
      await task
    } finally {
      running.current = null
    }
  }, [node.id, key, persistLocalDraftNow, clearAutosaveTimers])

  // Debounce 2.5s after typing pauses, with a 15s max-wait cap for continuous typing.
  const scheduleAutosave = useCallback(() => {
    if (paused.current) return
    if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current)
    debounceTimer.current = window.setTimeout(() => {
      debounceTimer.current = null
      if (dirty.current && !paused.current && !running.current) void save().catch(() => {})
    }, 2500)
    if (maxWaitTimer.current === null) {
      maxWaitTimer.current = window.setTimeout(() => {
        maxWaitTimer.current = null
        if (dirty.current && !paused.current && !running.current) void save().catch(() => {})
      }, 15000)
    }
  }, [save])

  const updateTitle = useCallback(
    (value: string) => {
      setName(value)
      current.current.title = value
      dirty.current = true
      seq.current++
      setStatus(offline ? '网络已断开，已暂存在本机' : '有修改')
      localDraft.current(node.id, { title: value, content: current.current.content })
      scheduleLocalDraft()
      scheduleAutosave()
    },
    [node.id, offline, scheduleLocalDraft, scheduleAutosave],
  )

  const change = useCallback(
    (value: JSONContent) => {
      if (JSON.stringify(value) === JSON.stringify(current.current.content)) return
      current.current.content = value
      dirty.current = true
      seq.current++
      setStatus(offline ? '网络已断开，已暂存在本机' : '有修改')
      localDraft.current(node.id, { title: current.current.title, content: value })
      scheduleLocalDraft()
      scheduleAutosave()
    },
    [node.id, offline, scheduleLocalDraft, scheduleAutosave],
  )

  useEffect(() => {
    return () => {
      clearAutosaveTimers()
      if (draftTimer.current !== null) {
        window.clearTimeout(draftTimer.current)
        draftTimer.current = null
      }
    }
  }, [clearAutosaveTimers])

  useEffect(() => {
    const onOnline = () => {
      retryAttempt.current = 0
      if ((dirty.current || pending.current) && !paused.current && !running.current) {
        void save().catch(() => {})
      }
    }
    const onOffline = () => {
      if (dirty.current || pending.current) {
        setOffline(true)
        setStatus('网络已断开，已暂存在本机')
      }
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [save])

  useEffect(() => {
    const fireKeepalive = () => {
      if (!(dirty.current || pending.current)) return
      saveDraftSyncFallback(key, current.current)
      persistLocalDraftNow()
      if (paused.current || running.current || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
      const request = pending.current || {
        body: { ...current.current, revision: revision.current, key: crypto.randomUUID() },
        seq: seq.current,
      }
      pending.current = request
      try {
        void fetch(`${RESEARCH_API}/nodes/${node.id}`, {
          method: 'POST',
          credentials: 'same-origin',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request.body),
        })
      } catch {
        /* Fallback draft is already stored locally. */
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') fireKeepalive()
    }
    const onPageHide = () => fireKeepalive()
    const before = (e: BeforeUnloadEvent) => {
      if (dirty.current || pending.current) {
        saveDraftSyncFallback(key, current.current)
        fireKeepalive()
        e.preventDefault()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', before)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', before)
    }
  }, [key, node.id, persistLocalDraftNow])

  const loadServer = useCallback(
    (next: ResearchNode) => {
      clearAutosaveTimers()
      current.current = researchWorkspaceValue({
        title: next.title,
        content: next.content,
        requirements: next.requirements,
      })
      revision.current = next.revision
      pending.current = null
      dirty.current = false
      paused.current = false
      retryAttempt.current = 0
      setName(next.title)
      setError('')
      setOffline(false)
      setConflict(false)
      setLastSavedAt(next.updated || new Date().toISOString())
      setStatus('已保存')
      setEpoch(v => v + 1)
      saved.current(next)
      localDraft.current(node.id, null)
      void removeDraft(key)
    },
    [clearAutosaveTimers, key, node.id],
  )

  const syncExternal = useCallback(
    (next: ResearchNode) => {
      if (dirty.current || pending.current || running.current) return
      if (next.revision <= revision.current) return
      loadServer(next)
    },
    [loadServer],
  )

  const forceOverwrite = useCallback(
    async (serverRevision: number) => {
      clearAutosaveTimers()
      revision.current = serverRevision
      pending.current = null
      paused.current = false
      dirty.current = true
      setConflict(false)
      setError('')
      await save()
    },
    [clearAutosaveTimers, save],
  )

  const resumeAndSave = useCallback(async () => {
    if (paused.current && !conflict) paused.current = false
    retryAttempt.current = 0
    await save()
  }, [conflict, save])

  useImperativeHandle(
    ref,
    () => ({
      save,
      resumeAndSave,
      get: () => current.current,
      setTitle: updateTitle,
      editor: () => editor.current,
      dirty: () => dirty.current || !!pending.current,
      revision: () => revision.current,
      syncExternal,
      forceOverwrite,
      loadServer,
    }),
    [save, resumeAndSave, updateTitle, syncExternal, forceOverwrite, loadServer],
  )

  const recoveryDownload = () => downloadBlob(name + '.local.json', JSON.stringify(current.current, null, 2))
  const showEditor = !emptyParentCollapsed
  const kind = statusKindOf(stats)
  const depthColor = DEPTH_COLORS[Math.min(relDepth, DEPTH_COLORS.length - 1)]

  const actionMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={name + '章节操作'}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onHistory(node.id)}>章节修订记录</DropdownMenuItem>
        {editable && showEditor && (
          <>
            {(
              [
                { action: 'copy', label: '复制当前内容块' },
                { action: 'up', label: '内容块向上移动' },
                { action: 'down', label: '内容块向下移动' },
                { action: 'delete', label: '删除当前内容块' },
              ] as const
            ).map(item => (
              <DropdownMenuItem
                key={item.action}
                onSelect={() => {
                  try {
                    researchBlockAction(editor.current?.editor || null, item.action)
                  } catch {
                    onError('该内容块不能移动到此位置。')
                  }
                }}
              >
                {item.label}
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const alertsBlock = (
    <>
      {offline && !error && (
        <div role="status" className="research-offline-banner">
          <span>当前网络已断开，修改已实时暂存在本机，联网后将自动同步至云端。</span>
          <Button size="sm" variant="outline" onClick={() => void resumeAndSave().catch(() => {})}>
            立即重试同步
          </Button>
          <Button size="sm" variant="ghost" onClick={recoveryDownload}>
            下载本机副本
          </Button>
        </div>
      )}
      {error && (
        <div role="alert" className="research-node-error">
          <p>{error}</p>
          {conflict && (
            <Button size="sm" onClick={() => onConflict(node.id)}>
              对比并处理冲突
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={recoveryDownload}>
            下载本机副本
          </Button>
          {!error.includes('其他窗口') && (
            <Button
              size="sm"
              variant={conflict ? 'outline' : 'default'}
              onClick={() => {
                paused.current = false
                setConflict(false)
                void save().catch(() => {})
              }}
            >
              重试保存
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setDiscard(true)}>
            载入云端版本
          </Button>
          <p>其他窗口更新后的内容可从历史版本查看。</p>
        </div>
      )}
      {recovery && (
        <div className="research-recovery">
          <p>发现此前未完成保存的本机副本。</p>
          <Button variant="outline" size="sm" onClick={() => downloadBlob(name + '.recovery.json', JSON.stringify(recovery, null, 2))}>
            下载恢复副本
          </Button>
          {editable && (
            <Button
              size="sm"
              onClick={() => {
                try {
                  validateResearchDocument(recovery.content)
                  current.current = researchWorkspaceValue(recovery)
                  setName(recovery.title)
                  dirty.current = true
                  seq.current++
                  setEpoch(v => v + 1)
                  setRecovery(null)
                  localDraft.current(node.id, { title: recovery.title, content: current.current.content })
                  persistLocalDraftNow()
                  scheduleAutosave()
                } catch (e) {
                  onError((e as Error).message)
                }
              }}
            >
              恢复到工作区
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void removeDraft(key)
              setRecovery(null)
            }}
          >
            忽略副本
          </Button>
        </div>
      )}
      <Dialog open={discard} onOpenChange={setDiscard}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>载入云端版本？</DialogTitle>
            <DialogDescription>当前节点的未保存修改将被替换。请先下载本机副本。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscard(false)}>
              取消
            </Button>
            <Button
              onClick={() =>
                void (async () => {
                  try {
                    const p = await platformApi<ResearchProject>(`${RESEARCH_API}/projects/${node.project}`)
                    const next = p.nodes.find(n => n.id === node.id)
                    if (!next) throw Error('节点已被删除，请保留本机副本后刷新目录。')
                    loadServer(next)
                    setDiscard(false)
                  } catch (e) {
                    onError((e as Error).message)
                  }
                })()
              }
            >
              确认载入云端版本
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )

  const editorBody =
    !editable && researchDocumentIsEmpty(current.current.content) ? (
      <p className="research-empty-chapter">暂无内容</p>
    ) : (
      <div className="research-editor-surface">
        <NativeResearchEditor
          key={epoch}
          ref={editor}
          id={node.id}
          owner={owner}
          value={current.current.content}
          editable={editable}
          hideToolbar={true}
          showFloatingMenus={mode === 'focus' || isFocused}
          onReadyEditor={inst => onActiveEditor(node.id, inst, false)}
          onFocusEditor={inst => onActiveEditor(node.id, inst, true)}
          onChange={change}
        />
      </div>
    )

  if (mode === 'focus') {
    return (
      <section className="research-focus-surface" id={'research-node-' + node.id} aria-label={`节点：${name}`}>
        <div className="research-focus-header">
          <span className="research-focus-num">{num}</span>
          {editable ? (
            <input
              type="text"
              aria-label="节点标题"
              className="research-focus-title-input"
              value={name}
              placeholder="输入章节标题…"
              onChange={e => updateTitle(e.target.value)}
            />
          ) : (
            <h2 className="research-focus-title-text">{name}</h2>
          )}
          {actionMenu}
        </div>

        <div className="research-focus-meta">
          <span className="research-focus-meta-pill">
            <span className={`research-fill-dot is-${kind}`} aria-hidden="true" />
            {stats?.hasChildren
              ? `下级进度 ${stats.filled}/${stats.total}`
              : stats?.ownFilled
                ? '已填写调研内容'
                : '待填写'}
          </span>
          {editable && onDuplicate && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onDuplicate(node.id)}>
              <Copy className="size-3.5" />
              复制当前分支
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onHistory(node.id)}>
            <History className="size-3.5" />
            章节修订记录
          </Button>
        </div>

        {alertsBlock}

        {emptyParentCollapsed ? (
          <div className="research-parent-intro-collapse">
            <span>当前为分组父节点，暂无本章综述；已自动收起空白编辑区以便聚焦下级分支。</span>
            {editable && onExpandEmptyParent && (
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={onExpandEmptyParent}>
                <Plus className="size-3.5" />
                添加本章综述
              </Button>
            )}
          </div>
        ) : (
          editorBody
        )}
      </section>
    )
  }

  return (
    <article
      id={'research-node-' + node.id}
      aria-label={`节点：${name}`}
      className={`research-cont-node research-cont-depth-${Math.min(relDepth, 4)}${isFocused ? ' is-focused' : ''}`}
      style={{
        marginLeft: relDepth > 0 ? `${Math.min(relDepth, 4) * 20}px` : undefined,
        borderLeft: relDepth > 0 ? `2.5px solid color-mix(in srgb, ${depthColor} 42%, transparent)` : undefined,
        paddingLeft: relDepth > 0 ? '12px' : undefined,
      }}
      onClick={() => {
        const inst = editor.current?.editor
        if (inst && !inst.isDestroyed) onActiveEditor(node.id, inst, true)
      }}
    >
      <div className="research-cont-head">
        {stats?.hasChildren && onToggleCollapse ? (
          <button
            type="button"
            className="research-cont-toggle"
            aria-label={collapsed ? `展开${name}下级` : `折叠${name}下级`}
            onClick={e => {
              e.stopPropagation()
              onToggleCollapse()
            }}
          >
            {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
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
          {num}
        </span>
        {editable ? (
          <input
            type="text"
            aria-label="节点标题"
            className="research-cont-title-input"
            value={name}
            onChange={e => updateTitle(e.target.value)}
          />
        ) : (
          <h2 className="research-cont-title-text">{name}</h2>
        )}
        <div className="research-cont-head-actions">
          {onFocusSingle && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px] text-muted-foreground"
              onClick={e => {
                e.stopPropagation()
                onFocusSingle()
              }}
            >
              单章聚焦
            </Button>
          )}
          {actionMenu}
        </div>
      </div>

      {alertsBlock}

      {emptyParentCollapsed ? (
        <div className="research-cont-empty-parent">
          <span>
            分组主题（下含 {stats?.childrenCount || 0} 个直接子分支，进度 {stats?.filled || 0}/{stats?.total || 0}）
          </span>
          {editable && onExpandEmptyParent && (
            <Button
              type="button"
              size="sm"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={e => {
                e.stopPropagation()
                onExpandEmptyParent()
              }}
            >
              + 添加本章综述
            </Button>
          )}
        </div>
      ) : (
        <div className="research-cont-body">{editorBody}</div>
      )}
    </article>
  )
})
