import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import {
  ArrowLeft,
  Award,
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FileClock,
  FolderSync,
  GitCompareArrows,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { TextDiffView, extractReadableLines } from '@capability-ui/text-diff'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { Select } from '@capability-ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@capability-ui/dialog'
import { NativeResearchEditor } from '@capability-ui/research/native-editor'
import { withResearchInstructions } from '@capability-ui/research/instructions'
import { researchDocumentIsEmpty } from '@capability-ui/research/document-content'
import { platformApi } from '@/lib/platform-api'
import {
  RESEARCH_API as API,
  dateDividerInfo,
  formatRelativeTime,
  formatShanghaiClock as formatClock,
  formatShanghaiDateTime as formatFullDateTime,
  researchPost as post,
} from '@/lib/research-utils'
import './research-history-workspace.css'

export type HistoryEntryTab = 'chapter' | 'project' | 'trash'

export type HistoryNodeSummary = {
  id: string
  parent: string | null
  position: number
  title: string
  revision: number
  content: JSONContent
  requirements?: string
}

type TimelineVersionEntry = {
  entryType: 'version'
  id: string
  nodeId: string
  nodeTitle: string
  nodeDeleted: boolean
  nodeRevision?: number
  title: string
  revision: number
  kind: string
  created: string
}

type TimelineSnapshotEntry = {
  entryType: 'snapshot'
  id: string
  label: string
  note: string
  nodeCount: number
  created: string
}

type TimelineBusinessEntry = {
  entryType: 'business'
  id: string
  major: number
  minor: number
  round: number
  version: string
  label: string
  reviewStatus?: string | null
  nodeCount: number
  created: string
}

type TimelineEntry = TimelineVersionEntry | TimelineSnapshotEntry | TimelineBusinessEntry

type ChapterRevisionDetail = {
  id: string
  node: string
  title: string
  revision: number
  kind: string
  created: string
  content?: JSONContent
  requirements?: string
}

type EnrichedNodePreview = {
  id: string
  parent: string | null
  position: number
  title: string
  content: JSONContent
  requirements?: string
}

type SnapshotPreviewPayload = {
  id: string
  label: string
  note: string
  nodeCount: number
  created: string
  manifest: {
    node: string
    parent: string | null
    position: number
    title: string
    revision: number
    version: string
    content?: JSONContent
    requirements?: string
  }[]
}

type BusinessVersionPreviewPayload = {
  id: string
  version: string
  major: number
  minor: number
  round: number
  created: string
  name: string
  nodeCount: number
  nodes: EnrichedNodePreview[]
}

type TrashItem = {
  id: string
  title: string
  parent: string | null
  parentTitle: string | null
  deletedAt: string
  descendantCount: number
  revision: number
}

const KIND_LABELS: Record<string, string> = {
  create: '最初版本',
  save: '自动保存',
  restore: '已恢复版本',
  duplicate: '复制生成',
  snapshot: '手动留档',
  delete: '删除前留存',
  'before-save': '自动备份',
  'before-restore': '恢复前备份',
}

const REVIEW_STATUS_LABELS: Record<string, string> = {
  approved: '评审通过',
  pending: '评审中',
  rejected: '已退回',
  draft: '待提交',
}

function groupTimelineByDay(items: TimelineEntry[]) {
  const groups: { key: string; label: string; isOlder: boolean; items: TimelineEntry[] }[] = []
  const map = new Map<string, { key: string; label: string; isOlder: boolean; items: TimelineEntry[] }>()
  for (const item of items) {
    const info = dateDividerInfo(item.created)
    let group = map.get(info.key)
    if (!group) {
      group = { ...info, items: [] }
      map.set(info.key, group)
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
}

function entryKey(entry: TimelineEntry): string {
  if (entry.entryType === 'business') return `b:${entry.major}.${entry.minor}`
  if (entry.entryType === 'snapshot') return `s:${entry.id}`
  return `v:${entry.nodeId}:${entry.id}`
}

function defaultSnapshotLabel(): string {
  return `手动留档 ${formatClock(new Date().toISOString())}`
}

function sortSubtreePreorder(nodes: EnrichedNodePreview[], rootId: string | null): { node: EnrichedNodePreview; depth: number }[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const children = new Map<string | null, EnrichedNodePreview[]>()
  for (const n of nodes) {
    const p = n.parent && byId.has(n.parent) ? n.parent : null
    const arr = children.get(p) || []
    arr.push(n)
    children.set(p, arr)
  }
  for (const arr of children.values()) {
    arr.sort((a, b) => a.position - b.position)
  }
  const out: { node: EnrichedNodePreview; depth: number }[] = []
  const walk = (id: string, depth: number) => {
    const node = byId.get(id)
    if (!node) return
    out.push({ node, depth })
    for (const child of children.get(id) || []) walk(child.id, depth + 1)
  }
  if (rootId && byId.has(rootId)) {
    walk(rootId, 0)
  } else {
    for (const top of children.get(null) || []) walk(top.id, 0)
  }
  return out
}

export function ResearchHistoryWorkspace({
  initialTab = 'chapter',
  projectId,
  projectRevision,
  nodes,
  numMap,
  currentNodeId,
  owner,
  editable,
  beforeMutate,
  onClose,
  onProjectReloaded,
  onRestoreVersion,
  onSaveVersionAsCopy,
}: {
  initialTab?: HistoryEntryTab
  projectId: string
  projectRevision: number
  nodes: HistoryNodeSummary[]
  numMap: ReadonlyMap<string, string>
  currentNodeId: string
  owner: string
  editable: boolean
  beforeMutate: () => Promise<boolean>
  onClose: () => void
  onProjectReloaded: (nextProject: unknown, message?: string) => void
  onRestoreVersion: (nodeId: string, versionId: string) => Promise<void>
  onSaveVersionAsCopy: (
    sourceNodeId: string,
    detail: { title: string; content: JSONContent; requirements?: string; revision: number },
  ) => Promise<void>
}) {
  const nodeMap = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])
  const topChapters = useMemo(
    () =>
      nodes
        .filter(n => !n.parent || !nodeMap.has(n.parent))
        .sort((a, b) => a.position - b.position),
    [nodes, nodeMap],
  )

  const findTopChapterId = useCallback(
    (nodeId: string): string => {
      let cur = nodeMap.get(nodeId)
      const visited = new Set<string>()
      while (cur && cur.parent && nodeMap.has(cur.parent) && !visited.has(cur.id)) {
        visited.add(cur.id)
        cur = nodeMap.get(cur.parent)
      }
      return cur?.id || topChapters[0]?.id || ''
    },
    [nodeMap, topChapters],
  )

  const [scope, setScope] = useState<'chapter' | 'project'>(initialTab === 'project' ? 'project' : 'chapter')
  const [trashMode, setTrashMode] = useState(initialTab === 'trash')
  const [selectedTopId, setSelectedTopId] = useState(() => findTopChapterId(currentNodeId))
  const [importantOnly, setImportantOnly] = useState(false)
  const [showDiff, setShowDiff] = useState(false)
  const [previewChapterId, setPreviewChapterId] = useState<string>(() => findTopChapterId(currentNodeId))
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(() => new Set())
  const [initializedCollapse, setInitializedCollapse] = useState(false)

  const [timeline, setTimeline] = useState<TimelineEntry[]>([])
  const [trashItems, setTrashItems] = useState<TrashItem[]>([])
  const [listLoading, setListLoading] = useState(false)

  const [selectedEntry, setSelectedEntry] = useState<TimelineEntry | null>(null)
  const [versionDetail, setVersionDetail] = useState<ChapterRevisionDetail | null>(null)
  const [snapshotPreview, setSnapshotPreview] = useState<SnapshotPreviewPayload | null>(null)
  const [businessPreview, setBusinessPreview] = useState<BusinessVersionPreviewPayload | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  const [createSnapOpen, setCreateSnapOpen] = useState(false)
  const [snapLabel, setSnapLabel] = useState('')
  const [snapNote, setSnapNote] = useState('')
  const [confirmAction, setConfirmAction] = useState<
    | null
    | { kind: 'restore-version'; nodeId: string; versionId: string; title: string; revision: number }
    | { kind: 'restore-snapshot-chapter'; snapshotId: string; label: string; rootNodeId: string; rootTitle: string }
    | { kind: 'restore-snapshot-full'; snapshotId: string; label: string }
    | { kind: 'delete-snapshot'; snapshotId: string; label: string }
    | { kind: 'restore-business-chapter'; major: number; minor: number; version: string; rootNodeId: string; rootTitle: string }
    | { kind: 'restore-business-full'; major: number; minor: number; version: string }
    | { kind: 'purge-trash'; nodeId?: string; title?: string }
  >(null)

  const listReqRef = useRef(0)
  const detailReqRef = useRef(0)

  const loadList = useCallback(
    async (targetScope: 'chapter' | 'project', topId: string, preferredKey?: string) => {
      const ticket = ++listReqRef.current
      setListLoading(true)
      setError('')
      try {
        const url =
          targetScope === 'chapter' && topId
            ? `${API}/projects/${projectId}/timeline?root=${encodeURIComponent(topId)}`
            : `${API}/projects/${projectId}/timeline`
        const [tlRes, trashRes] = await Promise.all([
          platformApi<{ items: TimelineEntry[] }>(url),
          platformApi<{ items: TrashItem[] }>(`${API}/projects/${projectId}/trash`),
        ])
        if (ticket !== listReqRef.current) return
        setTimeline(tlRes.items)
        setTrashItems(trashRes.items)
        setSelectedEntry(prev => {
          const wantKey = preferredKey || (prev ? entryKey(prev) : '')
          const matched = wantKey ? tlRes.items.find(item => entryKey(item) === wantKey) : undefined
          return matched || tlRes.items[0] || null
        })
      } catch (e) {
        if (ticket === listReqRef.current) setError((e as Error).message)
      } finally {
        if (ticket === listReqRef.current) setListLoading(false)
      }
    },
    [projectId],
  )

  useEffect(() => {
    const targetTop = selectedTopId || findTopChapterId(currentNodeId)
    void loadList(scope, targetTop)
  }, [scope, selectedTopId, currentNodeId, findTopChapterId, loadList])

  const filteredTimeline = useMemo(() => {
    if (!importantOnly) return timeline
    return timeline.filter(
      item =>
        item.entryType === 'business' ||
        item.entryType === 'snapshot' ||
        (item.entryType === 'version' && item.kind === 'restore'),
    )
  }, [timeline, importantOnly])

  const dayGroups = useMemo(() => groupTimelineByDay(filteredTimeline), [filteredTimeline])

  useEffect(() => {
    if (initializedCollapse || dayGroups.length <= 2) return
    const olderKeys = dayGroups
      .slice(2)
      .filter(g => g.isOlder)
      .map(g => g.key)
    if (olderKeys.length) setCollapsedDays(new Set(olderKeys))
    setInitializedCollapse(true)
  }, [dayGroups, initializedCollapse])

  // Ensure selectedEntry stays in filteredTimeline when toggling importantOnly
  useEffect(() => {
    if (!filteredTimeline.length) return
    if (!selectedEntry || !filteredTimeline.some(i => entryKey(i) === entryKey(selectedEntry))) {
      setSelectedEntry(filteredTimeline[0])
    }
  }, [filteredTimeline, selectedEntry])

  // Load detail for selected timeline entry
  useEffect(() => {
    if (trashMode || !selectedEntry) {
      setVersionDetail(null)
      setSnapshotPreview(null)
      setBusinessPreview(null)
      return
    }
    const ticket = ++detailReqRef.current
    setDetailLoading(true)
    setError('')
    if (selectedEntry.entryType === 'version') {
      setSnapshotPreview(null)
      setBusinessPreview(null)
      void platformApi<ChapterRevisionDetail>(`${API}/nodes/${selectedEntry.nodeId}/history/${selectedEntry.id}`)
        .then(data => {
          if (ticket === detailReqRef.current) setVersionDetail(data)
        })
        .catch(e => {
          if (ticket === detailReqRef.current) setError((e as Error).message)
        })
        .finally(() => {
          if (ticket === detailReqRef.current) setDetailLoading(false)
        })
    } else if (selectedEntry.entryType === 'snapshot') {
      setVersionDetail(null)
      setBusinessPreview(null)
      void platformApi<SnapshotPreviewPayload>(
        `${API}/projects/${projectId}/snapshots/${selectedEntry.id}?includeContent=1`,
      )
        .then(data => {
          if (ticket === detailReqRef.current) setSnapshotPreview(data)
        })
        .catch(e => {
          if (ticket === detailReqRef.current) setError((e as Error).message)
        })
        .finally(() => {
          if (ticket === detailReqRef.current) setDetailLoading(false)
        })
    } else {
      setVersionDetail(null)
      setSnapshotPreview(null)
      void platformApi<BusinessVersionPreviewPayload>(
        `${API}/projects/${projectId}/business-versions/${selectedEntry.major}/${selectedEntry.minor}`,
      )
        .then(data => {
          if (ticket === detailReqRef.current) setBusinessPreview(data)
        })
        .catch(e => {
          if (ticket === detailReqRef.current) setError((e as Error).message)
        })
        .finally(() => {
          if (ticket === detailReqRef.current) setDetailLoading(false)
        })
    }
  }, [trashMode, selectedEntry, projectId])

  // Normalized list of preview nodes for full-project entries (snapshot or business V1.0)
  const fullPreviewNodes = useMemo<EnrichedNodePreview[]>(() => {
    if (snapshotPreview) {
      return snapshotPreview.manifest.map(m => ({
        id: m.node,
        parent: m.parent,
        position: m.position,
        title: m.title,
        content: m.content || { type: 'doc', content: [{ type: 'paragraph' }] },
        requirements: m.requirements,
      }))
    }
    if (businessPreview) {
      return businessPreview.nodes.map(n => ({
        id: n.id,
        parent: n.parent ?? null,
        position: n.position ?? 0,
        title: n.title || '未命名章节',
        content: n.content || { type: 'doc', content: [{ type: 'paragraph' }] },
        requirements: n.requirements,
      }))
    }
    return []
  }, [snapshotPreview, businessPreview])

  const previewTopChapters = useMemo(() => {
    const ids = new Set(fullPreviewNodes.map(n => n.id))
    return fullPreviewNodes
      .filter(n => !n.parent || !ids.has(n.parent))
      .sort((a, b) => a.position - b.position)
  }, [fullPreviewNodes])

  // Pick a valid top chapter for full-version preview
  const effectivePreviewChapterId = useMemo(() => {
    if (previewChapterId === '__all__') return '__all__'
    if (previewTopChapters.some(c => c.id === previewChapterId)) return previewChapterId
    return previewTopChapters[0]?.id || '__all__'
  }, [previewChapterId, previewTopChapters])

  const activePreviewChapter = useMemo(
    () => previewTopChapters.find(c => c.id === effectivePreviewChapterId) || null,
    [previewTopChapters, effectivePreviewChapterId],
  )

  const orderedPreviewNodes = useMemo(
    () => sortSubtreePreorder(fullPreviewNodes, effectivePreviewChapterId === '__all__' ? null : effectivePreviewChapterId),
    [fullPreviewNodes, effectivePreviewChapterId],
  )

  const diffChangedCount = useMemo(() => {
    let count = 0
    for (const { node } of orderedPreviewNodes) {
      const live = nodeMap.get(node.id)
      const before = extractReadableLines(live?.content)
      const after = extractReadableLines(node.content)
      if (!live || live.title !== node.title || before.join('\n') !== after.join('\n')) count++
    }
    return count
  }, [orderedPreviewNodes, nodeMap])

  const fetchFreshRevision = async () => {
    try {
      const fresh = await platformApi<{ revision: number }>(`${API}/projects/${projectId}`)
      return typeof fresh.revision === 'number' ? fresh.revision : projectRevision
    } catch {
      return projectRevision
    }
  }

  const handleCreateSnapshot = async () => {
    if (!editable || busy) return
    setBusy(true)
    setError('')
    try {
      if (!(await beforeMutate())) return
      const created = await post<TimelineSnapshotEntry>(`${API}/projects/${projectId}/snapshots`, {
        label: snapLabel.trim() || defaultSnapshotLabel(),
        note: snapNote.trim(),
      })
      setCreateSnapOpen(false)
      setSnapLabel('')
      setSnapNote('')
      setTrashMode(false)
      setScope('project')
      setFeedback(`已留存整份版本「${created.label}」。`)
      await loadList('project', selectedTopId, `s:${created.id}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleSaveAsCopy = async () => {
    if (!versionDetail || !editable || busy) return
    setBusy(true)
    setError('')
    try {
      if (!(await beforeMutate())) return
      await onSaveVersionAsCopy(versionDetail.node, {
        title: versionDetail.title,
        content: versionDetail.content || { type: 'doc', content: [{ type: 'paragraph' }] },
        requirements: versionDetail.requirements,
        revision: versionDetail.revision,
      })
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleRestoreTrash = async (item: TrashItem) => {
    if (!editable || busy) return
    setBusy(true)
    setError('')
    try {
      if (!(await beforeMutate())) return
      const rev = await fetchFreshRevision()
      const nextProj = await post<unknown>(`${API}/projects/${projectId}/trash/restore`, {
        revision: rev,
        nodeId: item.id,
      })
      onProjectReloaded(nextProj, `已从回收站恢复「${item.title}」${item.descendantCount ? `及 ${item.descendantCount} 个子节` : ''}。`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const executeConfirm = async () => {
    if (!confirmAction || busy) return
    setBusy(true)
    setError('')
    try {
      if (confirmAction.kind === 'restore-version') {
        if (!(await beforeMutate())) return
        await onRestoreVersion(confirmAction.nodeId, confirmAction.versionId)
        setConfirmAction(null)
        onClose()
      } else if (confirmAction.kind === 'restore-snapshot-chapter') {
        if (!(await beforeMutate())) return
        const rev = await fetchFreshRevision()
        const nextProj = await post<unknown>(`${API}/projects/${projectId}/snapshots/${confirmAction.snapshotId}/restore`, {
          revision: rev,
          rootNodeId: confirmAction.rootNodeId,
        })
        setConfirmAction(null)
        onProjectReloaded(nextProj, `已从「${confirmAction.label}」取回大章《${confirmAction.rootTitle}》，其他大章保持不变。`)
        onClose()
      } else if (confirmAction.kind === 'restore-snapshot-full') {
        if (!(await beforeMutate())) return
        const rev = await fetchFreshRevision()
        const nextProj = await post<unknown>(`${API}/projects/${projectId}/snapshots/${confirmAction.snapshotId}/restore`, {
          revision: rev,
        })
        setConfirmAction(null)
        onProjectReloaded(nextProj, `已将整份调研回溯到「${confirmAction.label}」（回溯前草稿已自动备份，后续新增章节已保留）。`)
        onClose()
      } else if (confirmAction.kind === 'delete-snapshot') {
        await post(`${API}/projects/${projectId}/snapshots/${confirmAction.snapshotId}/delete`, {})
        setConfirmAction(null)
        setFeedback(`已删除手动留档「${confirmAction.label}」。`)
        await loadList(scope, selectedTopId)
      } else if (confirmAction.kind === 'restore-business-chapter') {
        if (!(await beforeMutate())) return
        const rev = await fetchFreshRevision()
        const nextProj = await post<unknown>(
          `${API}/projects/${projectId}/business-versions/${confirmAction.major}/${confirmAction.minor}/restore`,
          { revision: rev, rootNodeId: confirmAction.rootNodeId },
        )
        setConfirmAction(null)
        onProjectReloaded(
          nextProj,
          `已从评审大版本 ${confirmAction.version} 取回大章《${confirmAction.rootTitle}》，原 ${confirmAction.version} 归档与其他大章均未改动。`,
        )
        onClose()
      } else if (confirmAction.kind === 'restore-business-full') {
        if (!(await beforeMutate())) return
        const rev = await fetchFreshRevision()
        const nextProj = await post<unknown>(
          `${API}/projects/${projectId}/business-versions/${confirmAction.major}/${confirmAction.minor}/restore`,
          { revision: rev },
        )
        setConfirmAction(null)
        onProjectReloaded(
          nextProj,
          `已将整份调研回溯到评审大版本 ${confirmAction.version}（回溯前草稿已自动备份，原 ${confirmAction.version} 归档永久保留）。`,
        )
        onClose()
      } else if (confirmAction.kind === 'purge-trash') {
        if (!(await beforeMutate())) return
        const rev = await fetchFreshRevision()
        const res = await post<{ purgedCount: number; skippedPinnedCount: number }>(
          `${API}/projects/${projectId}/trash/purge`,
          confirmAction.nodeId ? { revision: rev, nodeId: confirmAction.nodeId } : { revision: rev },
        )
        setConfirmAction(null)
        const skipNote = res.skippedPinnedCount ? `，另有 ${res.skippedPinnedCount} 个被手动留档引用的章节已自动保护跳过` : ''
        setFeedback(`已彻底清理 ${res.purgedCount} 个章节${skipNote}。`)
        await loadList(scope, selectedTopId)
      }
    } catch (e) {
      setError((e as Error).message)
      setConfirmAction(null)
    } finally {
      setBusy(false)
    }
  }

  const toggleDayCollapse = (key: string) => {
    setCollapsedDays(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const currentLiveNodeForVersion = versionDetail ? nodeMap.get(versionDetail.node) : undefined
  const versionPreviewDoc = useMemo(() => {
    if (!versionDetail) return null
    const base = versionDetail.content || { type: 'doc', content: [{ type: 'paragraph' }] }
    return withResearchInstructions(base, versionDetail.requirements)
  }, [versionDetail])

  return (
    <section className="rhw-shell" role="region" aria-label="历史版本">
      {/* Top WPS Preview Banner */}
      <div className="rhw-banner">
        <div className="rhw-banner-left">
          <Button type="button" size="sm" variant="outline" className="rhw-back-btn" onClick={onClose}>
            <ArrowLeft className="size-3.5" />
            返回编辑
          </Button>
          {trashMode ? (
            <div className="rhw-banner-info">
              <span className="rhw-tier-pill is-trash">章节回收站</span>
              <strong>已删除章节（共 {trashItems.length} 项）</strong>
            </div>
          ) : selectedEntry ? (
            <div className="rhw-banner-info">
              <span
                className={`rhw-tier-pill ${
                  selectedEntry.entryType === 'business'
                    ? 'is-business'
                    : selectedEntry.entryType === 'snapshot'
                      ? 'is-snapshot'
                      : 'is-auto'
                }`}
              >
                {selectedEntry.entryType === 'business'
                  ? `评审大版本 ${selectedEntry.version}`
                  : selectedEntry.entryType === 'snapshot'
                    ? '手动留档'
                    : KIND_LABELS[selectedEntry.kind] || '自动保存'}
              </span>
              <strong className="rhw-banner-title">
                {selectedEntry.entryType === 'business'
                  ? selectedEntry.label
                  : selectedEntry.entryType === 'snapshot'
                    ? selectedEntry.label
                    : `${numMap.get(selectedEntry.nodeId) ? `${numMap.get(selectedEntry.nodeId)} ` : ''}${selectedEntry.title}`}
              </strong>
              <span className="rhw-banner-time">
                {formatFullDateTime(selectedEntry.created)} · {formatRelativeTime(selectedEntry.created)}
              </span>
            </div>
          ) : (
            <div className="rhw-banner-info">
              <strong>历史版本预览</strong>
            </div>
          )}
        </div>

        <div className="rhw-banner-actions">
          {!trashMode && selectedEntry && (
            <div className="rhw-view-switch" role="group" aria-label="查看方式">
              <button
                type="button"
                className={`rhw-view-btn${!showDiff ? ' is-active' : ''}`}
                aria-pressed={!showDiff}
                onClick={() => setShowDiff(false)}
              >
                <Eye className="size-3.5" />
                完整排版
              </button>
              <button
                type="button"
                className={`rhw-view-btn${showDiff ? ' is-active' : ''}`}
                aria-pressed={showDiff}
                onClick={() => setShowDiff(true)}
              >
                <GitCompareArrows className="size-3.5" />
                标出改动
              </button>
            </div>
          )}

          {!trashMode && editable && selectedEntry?.entryType === 'version' && versionDetail && (
            <>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleSaveAsCopy()}>
                <Copy className="size-3.5" />
                另存为副本
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy || selectedEntry.nodeDeleted}
                onClick={() =>
                  setConfirmAction({
                    kind: 'restore-version',
                    nodeId: versionDetail.node,
                    versionId: versionDetail.id,
                    title: versionDetail.title,
                    revision: versionDetail.revision,
                  })
                }
              >
                <RotateCcw className="size-3.5" />
                恢复此节内容
              </Button>
            </>
          )}

          {!trashMode && editable && selectedEntry?.entryType === 'snapshot' && snapshotPreview && (
            <>
              {activePreviewChapter && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    setConfirmAction({
                      kind: 'restore-snapshot-chapter',
                      snapshotId: snapshotPreview.id,
                      label: snapshotPreview.label,
                      rootNodeId: activePreviewChapter.id,
                      rootTitle: activePreviewChapter.title,
                    })
                  }
                >
                  仅取回《{activePreviewChapter.title}》
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() =>
                  setConfirmAction({
                    kind: 'restore-snapshot-full',
                    snapshotId: snapshotPreview.id,
                    label: snapshotPreview.label,
                  })
                }
              >
                <RotateCcw className="size-3.5" />
                整份回溯继续改
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                disabled={busy}
                title="删除此手动留档"
                aria-label="删除此手动留档"
                onClick={() =>
                  setConfirmAction({
                    kind: 'delete-snapshot',
                    snapshotId: snapshotPreview.id,
                    label: snapshotPreview.label,
                  })
                }
              >
                <Trash2 className="size-4 text-destructive" />
              </Button>
            </>
          )}

          {!trashMode && editable && selectedEntry?.entryType === 'business' && businessPreview && (
            <>
              {activePreviewChapter && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    setConfirmAction({
                      kind: 'restore-business-chapter',
                      major: businessPreview.major,
                      minor: businessPreview.minor,
                      version: businessPreview.version,
                      rootNodeId: activePreviewChapter.id,
                      rootTitle: activePreviewChapter.title,
                    })
                  }
                >
                  仅取回《{activePreviewChapter.title}》
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() =>
                  setConfirmAction({
                    kind: 'restore-business-full',
                    major: businessPreview.major,
                    minor: businessPreview.minor,
                    version: businessPreview.version,
                  })
                }
              >
                <RotateCcw className="size-3.5" />
                整份回溯继续改
              </Button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rhw-alert is-error">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>
            关闭
          </button>
        </div>
      )}
      {feedback && (
        <div role="status" className="rhw-alert is-info">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback('')}>
            关闭
          </button>
        </div>
      )}

      {/* Main Split: Left In-Place Paper Canvas + Right 320px Vertical Timeline Rail */}
      <div className="rhw-body">
        <div className="rhw-canvas">
          {trashMode ? (
            <div className="rhw-paper">
              <div className="rhw-trash-head">
                <div>
                  <h2>章节回收站</h2>
                  <p>删除的章节及下级都会保留在这里，随时可按整支找回；被手动留档引用的章节受保护不会被误清空。</p>
                </div>
                {editable && trashItems.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmAction({ kind: 'purge-trash' })}
                  >
                    <Trash2 className="size-3.5" />
                    清空可清理项
                  </Button>
                )}
              </div>
              {trashItems.length === 0 ? (
                <div className="rhw-empty-canvas">
                  <FolderSync className="size-8" />
                  <p>回收站为空，当前没有已删除的章节。</p>
                </div>
              ) : (
                <ul className="rhw-trash-list">
                  {trashItems.map(item => (
                    <li key={item.id} className="rhw-trash-item">
                      <div className="rhw-trash-meta">
                        <strong>{item.title}</strong>
                        <span>
                          {item.parentTitle ? `原位于《${item.parentTitle}》下 · ` : ''}
                          {item.descendantCount > 0 ? `含 ${item.descendantCount} 个子节 · ` : ''}
                          删除于 {formatFullDateTime(item.deletedAt)}
                        </span>
                      </div>
                      {editable && (
                        <div className="rhw-trash-ops">
                          <Button type="button" size="sm" disabled={busy} onClick={() => void handleRestoreTrash(item)}>
                            <RotateCcw className="size-3.5" />
                            恢复章节
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setConfirmAction({ kind: 'purge-trash', nodeId: item.id, title: item.title })}
                          >
                            彻底删除
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : detailLoading ? (
            <div className="rhw-paper">
              <div className="rhw-empty-canvas">
                <p>正在加载历史版本内容…</p>
              </div>
            </div>
          ) : !selectedEntry ? (
            <div className="rhw-paper">
              <div className="rhw-empty-canvas">
                <FileClock className="size-8" />
                <p>暂无历史版本记录。编辑内容后会自动留档，也可点击右侧「保存当前版本」留存整份里程碑。</p>
              </div>
            </div>
          ) : selectedEntry.entryType === 'version' && versionDetail ? (
            <div className="rhw-paper">
              <div className="rhw-paper-head">
                <span className="rhw-paper-kicker">
                  {KIND_LABELS[versionDetail.kind] || '自动保存'} · {formatFullDateTime(versionDetail.created)}
                </span>
                <h2>
                  {numMap.get(versionDetail.node) ? `${numMap.get(versionDetail.node)} ` : ''}
                  {versionDetail.title}
                </h2>
                <p className="rhw-paper-safety">
                  <ShieldCheck className="size-3.5" />
                  分章隔离保护：恢复此节仅覆盖当前小节，其他大章不受任何影响，且恢复前会自动备份当前内容。
                </p>
              </div>

              {showDiff ? (
                <TextDiffView
                  beforeLabel="当前草稿内容"
                  afterLabel={`所选版本（${formatClock(versionDetail.created)}）`}
                  beforeTitle={currentLiveNodeForVersion?.title}
                  afterTitle={versionDetail.title}
                  beforeLines={extractReadableLines(currentLiveNodeForVersion?.content)}
                  afterLines={extractReadableLines(versionDetail.content)}
                />
              ) : versionPreviewDoc && !researchDocumentIsEmpty(versionPreviewDoc) ? (
                <div className="rhw-doc-readonly">
                  <NativeResearchEditor
                    key={`ver:${versionDetail.id}`}
                    id={`preview-ver-${versionDetail.id}`}
                    owner={owner}
                    value={versionPreviewDoc}
                    editable={false}
                    hideToolbar={true}
                    showFloatingMenus={false}
                    onChange={() => {}}
                  />
                </div>
              ) : (
                <p className="rhw-empty-section">该版本此节暂无正文内容。</p>
              )}
            </div>
          ) : (snapshotPreview || businessPreview) ? (
            <div className="rhw-paper">
              <div className="rhw-paper-head">
                <span className={`rhw-paper-kicker${businessPreview ? ' is-business' : ' is-snapshot'}`}>
                  {businessPreview
                    ? `正式评审大版本 ${businessPreview.version} · 定稿留存于 ${formatFullDateTime(businessPreview.created)}`
                    : `手动留档 · 留存于 ${formatFullDateTime(snapshotPreview!.created)}`}
                </span>
                <h2>{businessPreview ? `${businessPreview.name || '调研报告'}（${businessPreview.version}）` : snapshotPreview!.label}</h2>
                {snapshotPreview?.note && <p className="rhw-paper-note">备注：{snapshotPreview.note}</p>}
                <p className="rhw-paper-safety">
                  <ShieldCheck className="size-3.5" />
                  {businessPreview
                    ? `原 ${businessPreview.version} 评审归档永久只读不可改写；选下方大章可「仅取回单大章」，或点顶部「整份回溯继续改」（先自动备份当前草稿并保留后续新增章节）。`
                    : '选择下方大章可只取回该大章（其他大章完全不动）；点顶部「整份回溯继续改」会先自动备份当前草稿，且后续新增章节不会被删。'}
                </p>
              </div>

              {/* Chapter filter strip for quick inspection */}
              {previewTopChapters.length > 0 && (
                <div className="rhw-chapter-pills" role="tablist" aria-label="按大章预览">
                  {previewTopChapters.map((ch, idx) => (
                    <button
                      key={ch.id}
                      type="button"
                      role="tab"
                      aria-selected={effectivePreviewChapterId === ch.id}
                      className={`rhw-chapter-pill${effectivePreviewChapterId === ch.id ? ' is-active' : ''}`}
                      onClick={() => setPreviewChapterId(ch.id)}
                    >
                      {numMap.get(ch.id) || idx + 1} {ch.title}
                    </button>
                  ))}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectivePreviewChapterId === '__all__'}
                    className={`rhw-chapter-pill${effectivePreviewChapterId === '__all__' ? ' is-active' : ''}`}
                    onClick={() => setPreviewChapterId('__all__')}
                  >
                    全部章节 ({fullPreviewNodes.length})
                  </button>
                </div>
              )}

              {showDiff && (
                <div className="rhw-diff-summary">
                  当前范围共 {orderedPreviewNodes.length} 个章节，其中 <strong>{diffChangedCount}</strong> 处与当前草稿存在差异。
                </div>
              )}

              <div className="rhw-multi-sections">
                {orderedPreviewNodes.map(({ node, depth }) => {
                  const live = nodeMap.get(node.id)
                  const beforeLines = extractReadableLines(live?.content)
                  const afterLines = extractReadableLines(node.content)
                  const hasDiff = !live || live.title !== node.title || beforeLines.join('\n') !== afterLines.join('\n')
                  const previewDoc = withResearchInstructions(node.content, node.requirements)
                  const isEmpty = researchDocumentIsEmpty(previewDoc)
                  return (
                    <article
                      key={`${businessPreview?.id || snapshotPreview?.id}:${node.id}`}
                      className={`rhw-section-block depth-${Math.min(depth, 3)}`}
                    >
                      <div className="rhw-section-title-row">
                        <h3>
                          {numMap.get(node.id) ? <span className="rhw-sec-num">{numMap.get(node.id)}</span> : null}
                          {node.title}
                        </h3>
                        {hasDiff && <span className="rhw-changed-dot">与当前草稿不同</span>}
                      </div>
                      {showDiff ? (
                        hasDiff ? (
                          <TextDiffView
                            beforeLabel="当前草稿"
                            afterLabel={businessPreview ? businessPreview.version : snapshotPreview?.label || '历史版本'}
                            beforeTitle={live?.title}
                            afterTitle={node.title}
                            beforeLines={beforeLines}
                            afterLines={afterLines}
                          />
                        ) : (
                          <p className="rhw-unchanged-hint">本节内容与当前草稿一致，无差异。</p>
                        )
                      ) : !isEmpty ? (
                        <div className="rhw-doc-readonly">
                          <NativeResearchEditor
                            key={`multi:${businessPreview?.id || snapshotPreview?.id}:${node.id}`}
                            id={`preview-multi-${node.id}`}
                            owner={owner}
                            value={previewDoc}
                            editable={false}
                            hideToolbar={true}
                            showFloatingMenus={false}
                            onChange={() => {}}
                          />
                        </div>
                      ) : depth === 0 ? null : (
                        <p className="rhw-empty-section">暂无正文内容</p>
                      )}
                    </article>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>

        {/* Right 320px Narrow Vertical Timeline Rail */}
        <aside className="rhw-rail" aria-label="版本时间轴">
          <div className="rhw-rail-head">
            <div className="rhw-rail-head-top">
              <strong>历史版本</strong>
              {editable && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => {
                    setSnapLabel(defaultSnapshotLabel())
                    setSnapNote('')
                    setCreateSnapOpen(true)
                  }}
                >
                  <BookmarkPlus className="size-3.5" />
                  保存当前版本
                </Button>
              )}
            </div>

            <div className="rhw-scope-tabs" role="tablist" aria-label="历史范围">
              <button
                type="button"
                role="tab"
                aria-selected={!trashMode && scope === 'chapter'}
                className={`rhw-scope-tab${!trashMode && scope === 'chapter' ? ' is-active' : ''}`}
                onClick={() => {
                  setTrashMode(false)
                  setScope('chapter')
                  setImportantOnly(false)
                }}
              >
                当前大章
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!trashMode && scope === 'project'}
                className={`rhw-scope-tab${!trashMode && scope === 'project' ? ' is-active' : ''}`}
                onClick={() => {
                  setTrashMode(false)
                  setScope('project')
                }}
              >
                整份调研
              </button>
            </div>

            {!trashMode && scope === 'chapter' && (
              <Select
                label="选择所属大章"
                value={selectedTopId}
                onValueChange={setSelectedTopId}
                className="rhw-chapter-select"
                options={topChapters.map((ch, idx) => ({value:ch.id,label:`${numMap.get(ch.id) || idx + 1} ${ch.title}`}))}
              />
            )}

            {!trashMode && scope === 'project' && (
              <div className="rhw-filter-chips" role="group" aria-label="筛选版本等级">
                <button
                  type="button"
                  className={`rhw-filter-chip${!importantOnly ? ' is-active' : ''}`}
                  aria-pressed={!importantOnly}
                  onClick={() => setImportantOnly(false)}
                >
                  全部记录 ({timeline.length})
                </button>
                <button
                  type="button"
                  className={`rhw-filter-chip${importantOnly ? ' is-active' : ''}`}
                  aria-pressed={importantOnly}
                  onClick={() => setImportantOnly(true)}
                >
                  仅看重要版本
                </button>
              </div>
            )}
          </div>

          <div className="rhw-timeline-scroll">
            {listLoading ? (
              <p className="rhw-rail-empty">正在加载版本时间轴…</p>
            ) : dayGroups.length === 0 ? (
              <p className="rhw-rail-empty">
                {importantOnly
                  ? '暂无手动留档或评审大版本，可点上方「保存当前版本」留存里程碑。'
                  : '当前范围暂无历史记录。'}
              </p>
            ) : (
              dayGroups.map(group => {
                const collapsed = collapsedDays.has(group.key)
                return (
                  <div key={group.key} className="rhw-day-group">
                    <button
                      type="button"
                      className="rhw-day-divider"
                      aria-expanded={!collapsed}
                      onClick={() => toggleDayCollapse(group.key)}
                    >
                      <span className="rhw-day-divider-left">
                        {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        <span>{group.label}</span>
                      </span>
                      <span className="rhw-day-count">{group.items.length} 条</span>
                    </button>

                    {!collapsed && (
                      <ol className="rhw-tl-list">
                        {group.items.map(item => {
                          const k = entryKey(item)
                          const isSelected = !trashMode && selectedEntry && entryKey(selectedEntry) === k
                          const tier =
                            item.entryType === 'business'
                              ? 'is-business'
                              : item.entryType === 'snapshot'
                                ? 'is-snapshot'
                                : 'is-auto'
                          return (
                            <li key={k} className={`rhw-tl-row ${tier}`}>
                              <span className={`rhw-tl-dot ${tier}`} aria-hidden="true" />
                              <button
                                type="button"
                                className={`rhw-tl-card ${tier}${isSelected ? ' is-selected' : ''}`}
                                onClick={() => {
                                  setTrashMode(false)
                                  setSelectedEntry(item)
                                  setShowDiff(false)
                                }}
                              >
                                <div className="rhw-tl-time-row">
                                  <span className="rhw-tl-clock">{formatClock(item.created)}</span>
                                  <span className="rhw-tl-rel">{formatRelativeTime(item.created)}</span>
                                  <span className={`rhw-tl-badge ${tier}`}>
                                    {item.entryType === 'business' ? (
                                      <>
                                        <Award className="size-3" />
                                        {item.version}
                                      </>
                                    ) : item.entryType === 'snapshot' ? (
                                      <>
                                        <Bookmark className="size-3" />
                                        手动留档
                                      </>
                                    ) : (
                                      KIND_LABELS[item.kind] || '自动保存'
                                    )}
                                  </span>
                                </div>

                                {item.entryType === 'business' ? (
                                  <>
                                    <div className="rhw-tl-title">{item.label}</div>
                                    <div className="rhw-tl-sub">
                                      共 {item.nodeCount} 章
                                      {item.reviewStatus && REVIEW_STATUS_LABELS[item.reviewStatus]
                                        ? ` · ${REVIEW_STATUS_LABELS[item.reviewStatus]}`
                                        : ' · 永久只读归档'}
                                    </div>
                                  </>
                                ) : item.entryType === 'snapshot' ? (
                                  <>
                                    <div className="rhw-tl-title">{item.label}</div>
                                    <div className="rhw-tl-sub">
                                      整份 {item.nodeCount} 章{item.note ? ` · ${item.note}` : ''}
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="rhw-tl-title">
                                      {numMap.get(item.nodeId) ? `${numMap.get(item.nodeId)} ` : ''}
                                      {item.title}
                                    </div>
                                    {item.nodeDeleted && <div className="rhw-tl-sub is-warn">该章节已移入回收站</div>}
                                  </>
                                )}
                              </button>
                            </li>
                          )
                        })}
                      </ol>
                    )}
                  </div>
                )
              })
            )}
          </div>

          <div className="rhw-rail-footer">
            <button
              type="button"
              className={`rhw-trash-toggle${trashMode ? ' is-active' : ''}`}
              onClick={() => setTrashMode(v => !v)}
            >
              <FolderSync className="size-3.5" />
              <span>章节回收站</span>
              {trashItems.length > 0 && <span className="rhw-trash-badge">{trashItems.length}</span>}
            </button>
          </div>
        </aside>
      </div>

      {/* Create Manual Full-Project Snapshot Dialog */}
      <Dialog open={createSnapOpen} onOpenChange={setCreateSnapOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>保存当前整份调研版本</DialogTitle>
            <DialogDescription>
              为当前整份调研留存一个重要里程碑（0 重复存储，永久保留不被自动清理，随时可按单大章或整份回溯）。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 py-1">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              <span>版本名称</span>
              <Input
                value={snapLabel}
                onChange={e => setSnapLabel(e.target.value)}
                placeholder="例如：提交初审前定稿、完成市场规模测算"
                maxLength={120}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              <span>备注（选填）</span>
              <Input
                value={snapNote}
                onChange={e => setSnapNote(e.target.value)}
                placeholder="记录本版关键结论或修改背景"
                maxLength={300}
              />
            </label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateSnapOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={busy} onClick={() => void handleCreateSnapshot()}>
              {busy ? '正在保存…' : '确认保存版本'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unified Safety Confirmation Dialog */}
      <Dialog open={!!confirmAction} onOpenChange={v => !v && setConfirmAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === 'restore-version' && `恢复小节《${confirmAction.title}》？`}
              {confirmAction?.kind === 'restore-snapshot-chapter' && `仅取回大章《${confirmAction.rootTitle}》？`}
              {confirmAction?.kind === 'restore-snapshot-full' && `将整份调研回溯到「${confirmAction.label}」？`}
              {confirmAction?.kind === 'delete-snapshot' && `删除手动留档「${confirmAction.label}」？`}
              {confirmAction?.kind === 'restore-business-chapter' &&
                `从评审大版本 ${confirmAction.version} 取回《${confirmAction.rootTitle}》？`}
              {confirmAction?.kind === 'restore-business-full' &&
                `将整份调研回溯到评审大版本 ${confirmAction.version}？`}
              {confirmAction?.kind === 'purge-trash' &&
                (confirmAction.title ? `彻底删除《${confirmAction.title}》？` : '清空回收站中可清理的章节？')}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.kind === 'restore-version' &&
                '仅覆盖这一个小节的内容，其他章节完全不受影响；恢复前系统会自动为当前内容留一条备份，随时可撤回。'}
              {confirmAction?.kind === 'restore-snapshot-chapter' &&
                `仅将「${confirmAction.label}」中的《${confirmAction.rootTitle}》及下级恢复到当前草稿，其他大章（如市场分析、竞品分析等）完全不动；覆盖前会自动备份当前该大章内容。`}
              {confirmAction?.kind === 'restore-snapshot-full' &&
                '系统会先自动把当前整份草稿保存为一条「回溯前自动备份」，再恢复该版本各章；该版本之后新建的章节会保留，不会被误删。'}
              {confirmAction?.kind === 'delete-snapshot' &&
                '仅删除这条手动留档记录，不影响当前正在编辑的调研内容和其他历史版本。'}
              {confirmAction?.kind === 'restore-business-chapter' &&
                `原 ${confirmAction.version} 评审归档永久只读不变；仅把《${confirmAction.rootTitle}》及下级内容回填到当前草稿，其他大章不受影响。`}
              {confirmAction?.kind === 'restore-business-full' &&
                `系统会先自动备份当前整份草稿，再将 ${confirmAction.version} 各章写回当前草稿供你继续修改；原 ${confirmAction.version} 归档永久只读不变，之后新建的章节也会保留。`}
              {confirmAction?.kind === 'purge-trash' &&
                '彻底删除后将无法再找回（被手动留档引用的章节会自动受保护跳过）。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmAction(null)}>
              取消
            </Button>
            <Button
              type="button"
              variant={confirmAction?.kind === 'delete-snapshot' || confirmAction?.kind === 'purge-trash' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={() => void executeConfirm()}
            >
              {busy ? '处理中…' : '确认执行'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
