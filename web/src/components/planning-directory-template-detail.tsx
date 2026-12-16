import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileUp,
  History,
  Info,
  Layers,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import { actionToast } from '@capability-ui/action-toast'
import { Input } from '@capability-ui/input'
import { Textarea } from '@capability-ui/textarea'
import { Select } from '@capability-ui/select'
import { StatusDot } from '@capability-ui/status-badge'
import { SegmentedControl } from '@capability-ui/segmented-control'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@capability-ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@capability-ui/tabs'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@capability-ui/dropdown-menu'
import { PptSlideSkeleton, type SlideThemeTokens } from '@capability-ui/ppt-slide-skeleton'
import { platformApi } from '@/lib/platform-api'
import { PLANNING_CENTER_API, type PcStyleLayout, type PcStylePack } from '@/lib/planning-center'
import {
  countSectionStats,
  exportPlanningDirTemplateJson,
  groupSectionsByChapter,
  isBuiltinSpecialSection,
  newDirSectionId,
  parsePlanningDirTemplateImport,
  planningDirTemplateApi,
  sectionRoleLabel,
  type DirSection,
  type DirTemplateDetail,
  type DirTemplateVersionInfo,
} from '@/lib/planning-directory-templates'
import type { LeaveGuard } from './templates-page'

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

const eventActionLabels: Record<string, string> = {
  init: '系统初始化',
  create: '新建模版',
  duplicate: '复制模版',
  import: '导入草稿',
  discard: '放弃草稿',
  publish: '发布新版本',
  apply: '应用版本',
  enable: '启用模版',
  disable: '停用模版',
  set_default: '设为默认',
  unset_default: '取消默认',
}

function nextVersionSuggestion(versions: DirTemplateVersionInfo[]): string {
  if (!versions.length) return '1.0'
  const latest = versions[0].version
  const match = latest.match(/^(\d+)\.(\d+)$/)
  if (match) return `${match[1]}.${Number(match[2]) + 1}`
  return `${latest}.1`
}

export function PlanningDirectoryTemplateDetail({
  id,
  mode,
  initialVersionId = '',
  canManage,
  registerGuard,
  onBack,
  onMode,
}: {
  id: string
  mode: 'view' | 'draft'
  initialVersionId?: string
  canManage: boolean
  registerGuard: (guard: LeaveGuard | null) => void
  onBack: () => void
  onMode: (mode: 'view' | 'draft') => void
}) {
  const [detail, setDetail] = useState<DirTemplateDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Preview version selection (in view mode)
  const [previewVersionId, setPreviewVersionId] = useState(initialVersionId)
  const [previewSections, setPreviewSections] = useState<DirSection[] | null>(null)

  // Draft working state (in draft mode)
  const [draftSections, setDraftSections] = useState<DirSection[]>([])
  const [dirty, setDirty] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [treeSearch, setTreeSearch] = useState('')
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({})

  // Planning Center active layouts & theme for 16:9 preview
  const [layouts, setLayouts] = useState<PcStyleLayout[]>([])
  const [previewTheme, setPreviewTheme] = useState<SlideThemeTokens | null>(null)

  // Dialogs & Sheets
  const [historyOpen, setHistoryOpen] = useState(false)
  const [layoutPickerOpen, setLayoutPickerOpen] = useState(false)
  const [layoutSearch, setLayoutSearch] = useState('')
  const [publishOpen, setPublishOpen] = useState(false)
  const [pubVersion, setPubVersion] = useState('')
  const [pubNote, setPubNote] = useState('')
  const [pubApplyNow, setPubApplyNow] = useState(false)
  const [applyTarget, setApplyTarget] = useState<DirTemplateVersionInfo | null>(null)
  const [applyEnable, setApplyEnable] = useState(true)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [chapterDialog, setChapterDialog] = useState<
    | { kind: 'add' }
    | { kind: 'rename'; oldName: string }
    | null
  >(null)
  const [chapterInput, setChapterInput] = useState('')
  const [leaveOpen, setLeaveOpen] = useState(false)

  const importFileRef = useRef<HTMLInputElement>(null)
  const dirtyRef = useRef(false)
  const busyRef = useRef(false)
  const pendingLeave = useRef<((ok: boolean) => void) | null>(null)
  dirtyRef.current = dirty
  busyRef.current = busy

  const effectiveMode: 'view' | 'draft' = canManage && mode === 'draft' ? 'draft' : 'view'

  const guard = useCallback((): Promise<boolean> => {
    if (busyRef.current) return Promise.resolve(false)
    if (!dirtyRef.current) return Promise.resolve(true)
    if (pendingLeave.current) return Promise.resolve(false)
    setLeaveOpen(true)
    return new Promise(resolve => {
      pendingLeave.current = resolve
    })
  }, [])

  const answerLeave = (ok: boolean) => {
    if (ok) {
      dirtyRef.current = false
      setDirty(false)
    }
    setLeaveOpen(false)
    pendingLeave.current?.(ok)
    pendingLeave.current = null
  }

  useEffect(() => {
    registerGuard(guard)
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current || busyRef.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      registerGuard(null)
      pendingLeave.current?.(false)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [guard, registerGuard])

  const loadDetail = useCallback(async (ensureDraft = false) => {
    setLoading(true)
    setError('')
    try {
      let data = await planningDirTemplateApi.detail(id)
      const targetBaseId = initialVersionId || data.activeVersionId || undefined
      if (ensureDraft && canManage && !data.draft) {
        data = await planningDirTemplateApi.draft(id, { action: 'open', versionId: targetBaseId })
      }
      setDetail(data)
      if (data.draft) {
        setDraftSections(data.draft.sections)
      } else if (data.activeSections) {
        setDraftSections(data.activeSections)
      }
      const nextPreviewId =
        (initialVersionId && data.versions.some(v => v.id === initialVersionId) ? initialVersionId : '') ||
        data.activeVersionId ||
        data.versions[0]?.id ||
        ''
      setPreviewVersionId(nextPreviewId)
      setPreviewSections(data.activeSections || data.draft?.sections || [])
      const initialList =
        ensureDraft && data.draft
          ? data.draft.sections
          : data.activeSections || data.draft?.sections || []
      setSelectedId(cur => (initialList.some(s => s.id === cur) ? cur : initialList[0]?.id || ''))
      setDirty(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '读取企划目录模版失败')
    } finally {
      setLoading(false)
    }
  }, [id, canManage, initialVersionId])

  useEffect(() => {
    void loadDetail(effectiveMode === 'draft')
  }, [loadDetail, effectiveMode])

  // Load Planning Center published layouts & active theme pack for 16:9 preview
  useEffect(() => {
    let active = true
    void Promise.all([
      platformApi<{ items: PcStyleLayout[] }>(`${PLANNING_CENTER_API}/layouts`),
      platformApi<{ items: PcStylePack[] }>(`${PLANNING_CENTER_API}/packs`),
    ]).then(
      ([layRes, packRes]) => {
        if (!active) return
        setLayouts(layRes.items.filter(l => l.status === 'active' && l.enabled && Boolean(l.smartSpec)))
        const pack = packRes.items.find(p => p.id === 'builtin-tech-blue') || packRes.items.find(p => p.status === 'active') || packRes.items[0]
        if (pack?.theme) setPreviewTheme(pack.theme)
      },
      () => {
        // Preview gracefully degrades if Planning Center layouts cannot be loaded
      },
    )
    return () => {
      active = false
    }
  }, [])

  // Fetch specific historical version sections when switching version in preview mode
  useEffect(() => {
    if (!detail || effectiveMode !== 'view' || !previewVersionId) return
    if (previewVersionId === detail.activeVersionId && detail.activeSections) {
      setPreviewSections(detail.activeSections)
      return
    }
    const controller = new AbortController()
    void planningDirTemplateApi.version(detail.id, previewVersionId, controller.signal).then(
      v => {
        if (controller.signal.aborted) return
        setPreviewSections(v.sections)
        setSelectedId(cur => (v.sections.some(s => s.id === cur) ? cur : v.sections[0]?.id || ''))
      },
      reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '读取历史版本失败')
      },
    )
    return () => controller.abort()
  }, [detail, effectiveMode, previewVersionId])

  const activeSectionsList = useMemo<DirSection[]>(() => {
    if (effectiveMode === 'draft') return draftSections
    return previewSections || detail?.activeSections || detail?.draft?.sections || []
  }, [effectiveMode, draftSections, previewSections, detail])

  const selectedSection = useMemo(
    () => activeSectionsList.find(s => s.id === selectedId) || activeSectionsList[0] || null,
    [activeSectionsList, selectedId],
  )

  const chapters = useMemo(() => groupSectionsByChapter(activeSectionsList), [activeSectionsList])
  const stats = useMemo(() => countSectionStats(activeSectionsList), [activeSectionsList])

  const filteredChapters = useMemo(() => {
    const q = treeSearch.trim().toLocaleLowerCase()
    if (!q) return chapters
    return chapters
      .map(g => {
        if (g.chapter.toLocaleLowerCase().includes(q)) return g
        return { ...g, sections: g.sections.filter(s => s.title.toLocaleLowerCase().includes(q) || s.code.toLocaleLowerCase().includes(q)) }
      })
      .filter(g => g.sections.length > 0)
  }, [chapters, treeSearch])

  const layoutMap = useMemo(() => new Map(layouts.map(l => [l.id, l])), [layouts])

  const resolvedPreviewLayout = useMemo(() => {
    if (!selectedSection) return null
    if (selectedSection.defaultLayoutId) {
      const exact = layoutMap.get(selectedSection.defaultLayoutId)
      if (exact) return { layout: exact, boundStatus: 'bound' as const }
      return { layout: null, boundStatus: 'missing' as const }
    }
    const rec = layouts.find(l => (l.recommendedSections || []).includes(selectedSection.code))
    if (rec) return { layout: rec, boundStatus: 'auto' as const }
    const byType = layouts.find(l => l.layout_type === selectedSection.layoutType)
    if (byType) return { layout: byType, boundStatus: 'auto' as const }
    return { layout: layouts[0] || null, boundStatus: 'auto' as const }
  }, [selectedSection, layoutMap, layouts])

  const pickerLayouts = useMemo(() => {
    const q = layoutSearch.trim().toLocaleLowerCase()
    return layouts.filter(l => {
      if (!q) return true
      return (
        l.name.toLocaleLowerCase().includes(q) ||
        (l.smartSpec?.summary || '').toLocaleLowerCase().includes(q) ||
        l.layout_type.toLocaleLowerCase().includes(q)
      )
    })
  }, [layouts, layoutSearch])

  const mutateDraft = (updater: (prev: DirSection[]) => DirSection[]) => {
    setDraftSections(prev => updater(prev))
    setDirty(true)
    setNotice('')
  }

  const updateSelected = (patch: Partial<DirSection>) => {
    if (!selectedSection || effectiveMode !== 'draft') return
    mutateDraft(prev =>
      prev.map(s => {
        if (s.id !== selectedSection.id) return s
        const next = { ...s, ...patch }
        if (next.required) next.enabled = true
        return next
      }),
    )
  }

  const handleAddChapter = () => {
    const name = chapterInput.trim()
    if (!name) return
    if (chapters.some(g => g.chapter === name)) {
      setError('已存在同名章节，请更换名称。')
      return
    }
    const newId = newDirSectionId()
    const newSec: DirSection = {
      id: newId,
      chapter: name,
      code: `custom-${newId.slice(0, 8)}`,
      title: `${name.replace(/^\d+\s*/, '') || '新增'}说明页`,
      enabled: true,
      required: false,
      pageEngine: 'dynamic',
      editorMode: 'rich',
      layoutType: 'hero-summary',
      defaultLayoutId: '',
      guidance: '',
    }
    mutateDraft(prev => [...prev, newSec])
    setSelectedId(newId)
    setChapterDialog(null)
    setChapterInput('')
    setError('')
  }

  const handleRenameChapter = (oldName: string) => {
    const nextName = chapterInput.trim()
    if (!nextName || nextName === oldName) {
      setChapterDialog(null)
      return
    }
    if (chapters.some(g => g.chapter === nextName)) {
      setError('已存在同名章节，请更换名称。')
      return
    }
    mutateDraft(prev => prev.map(s => (s.chapter === oldName ? { ...s, chapter: nextName } : s)))
    setChapterDialog(null)
    setChapterInput('')
    setError('')
  }

  const moveChapter = (chapterName: string, delta: -1 | 1) => {
    const idx = chapters.findIndex(g => g.chapter === chapterName)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= chapters.length) return
    const next = [...chapters]
    const [moved] = next.splice(idx, 1)
    next.splice(target, 0, moved)
    mutateDraft(() => next.flatMap(g => g.sections))
  }

  const addPageInChapter = (chapterName: string) => {
    const newId = newDirSectionId()
    const newSec: DirSection = {
      id: newId,
      chapter: chapterName,
      code: `custom-${newId.slice(0, 8)}`,
      title: '新建页面',
      enabled: true,
      required: false,
      pageEngine: 'dynamic',
      editorMode: 'rich',
      layoutType: 'hero-summary',
      defaultLayoutId: '',
      guidance: '',
    }
    mutateDraft(prev => {
      let lastIdx = -1
      prev.forEach((s, i) => {
        if (s.chapter === chapterName) lastIdx = i
      })
      if (lastIdx < 0) return [...prev, newSec]
      const copy = [...prev]
      copy.splice(lastIdx + 1, 0, newSec)
      return copy
    })
    setSelectedId(newId)
    setCollapsedChapters(prev => ({ ...prev, [chapterName]: false }))
  }

  const duplicateSelected = () => {
    if (!selectedSection) return
    const newId = newDirSectionId()
    const copySec: DirSection = {
      ...selectedSection,
      id: newId,
      code: `custom-${newId.slice(0, 8)}`,
      title: `${selectedSection.title}（副本）`,
      required: false,
      pageEngine: selectedSection.pageEngine === 'frame' ? 'dynamic' : selectedSection.pageEngine,
    }
    mutateDraft(prev => {
      const idx = prev.findIndex(s => s.id === selectedSection.id)
      if (idx < 0) return [...prev, copySec]
      const copy = [...prev]
      copy.splice(idx + 1, 0, copySec)
      return copy
    })
    setSelectedId(newId)
  }

  const deleteSelected = () => {
    if (!selectedSection) return
    if (draftSections.length <= 1) {
      setError('目录模版至少需要保留 1 页。')
      return
    }
    const idx = draftSections.findIndex(s => s.id === selectedSection.id)
    const remaining = draftSections.filter(s => s.id !== selectedSection.id)
    mutateDraft(() => remaining)
    const nextSel = remaining[Math.min(idx, remaining.length - 1)]
    setSelectedId(nextSel?.id || '')
    setError('')
  }

  const movePageInChapter = (secId: string, delta: -1 | 1) => {
    mutateDraft(prev => {
      const idx = prev.findIndex(s => s.id === secId)
      if (idx < 0) return prev
      const ch = prev[idx].chapter
      const target = idx + delta
      if (target < 0 || target >= prev.length || prev[target].chapter !== ch) return prev
      const copy = [...prev]
      const [item] = copy.splice(idx, 1)
      copy.splice(target, 0, item)
      return copy
    })
  }

  const saveDraft = async (): Promise<DirTemplateDetail | null> => {
    if (!detail || busy) return null
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await planningDirTemplateApi.draft(detail.id, {
        action: 'save',
        draftRevision: detail.draft ? detail.draft.revision : null,
        sections: draftSections,
      })
      setDetail(updated)
      if (updated.draft) setDraftSections(updated.draft.sections)
      setDirty(false)
      const msg = '草稿已保存（不会影响当前已生效版本与已有企划项目）。'
      setNotice(msg)
      actionToast.success('草稿已保存', '不会影响当前已生效版本与已有企划项目')
      return updated
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : '保存草稿失败'
      setError(msg)
      actionToast.error('保存草稿失败', msg)
      return null
    } finally {
      setBusy(false)
    }
  }

  const openPublishDialog = () => {
    if (!detail) return
    setPubVersion(nextVersionSuggestion(detail.versions))
    setPubNote('')
    setPubApplyNow(false)
    setError('')
    setPublishOpen(true)
  }

  const handlePublish = async () => {
    if (!detail || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      let current = detail
      if (dirty || !current.draft) {
        current = await planningDirTemplateApi.draft(detail.id, {
          action: 'save',
          draftRevision: current.draft ? current.draft.revision : null,
          sections: draftSections,
        })
      }
      const published = await planningDirTemplateApi.publish(detail.id, {
        version: pubVersion.trim(),
        note: pubNote.trim(),
        draftRevision: current.draft?.revision,
        applyNow: pubApplyNow,
      })
      setDetail(published)
      setDirty(false)
      setPublishOpen(false)
      const pubMsg = pubApplyNow
        ? `已发布新版本 V${pubVersion.trim()} 并立即设为当前生效版。`
        : `已发布新版本 V${pubVersion.trim()}（尚未生效），如需对外生效可在版本记录或列表中设为当前生效。`
      setNotice(pubMsg)
      actionToast.success(pubApplyNow ? `V${pubVersion.trim()} 已发布并生效` : `V${pubVersion.trim()} 已发布`)
      onMode('view')
      setPreviewVersionId(pubApplyNow ? (published.activeVersionId || published.versions[0]?.id || '') : (published.versions[0]?.id || published.activeVersionId || ''))
      setPubApplyNow(false)
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : '发布新版本失败'
      setError(msg)
      actionToast.error('发布新版本失败', msg)
    } finally {
      setBusy(false)
    }
  }

  const handleApplyVersion = async () => {
    if (!detail || !applyTarget || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await planningDirTemplateApi.apply(detail.id, {
        versionId: applyTarget.id,
        revision: detail.revision,
        enable: applyEnable,
      })
      setDetail(updated)
      setPreviewVersionId(applyTarget.id)
      setApplyTarget(null)
      const msg = `已将 V${applyTarget.version} 应用为当前生效版本，后续新建企划将沿用该版本目录。`
      setNotice(msg)
      actionToast.success(`已启用 V${applyTarget.version}`, '后续新建企划将沿用该版本目录')
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : '应用版本失败'
      setError(msg)
      actionToast.error('应用版本失败', msg)
    } finally {
      setBusy(false)
    }
  }

  const handleDiscardDraft = async () => {
    if (!detail || !detail.draft || busy) return
    setBusy(true)
    setError('')
    try {
      const updated = await planningDirTemplateApi.draft(detail.id, {
        action: 'discard',
        draftRevision: detail.draft.revision,
      })
      setDetail(updated)
      setDirty(false)
      setDiscardOpen(false)
      setNotice('已放弃草稿并返回预览生效版。')
      onMode('view')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '放弃草稿失败')
    } finally {
      setBusy(false)
    }
  }

  const handleImportDraftFile = async (file: File) => {
    if (!detail || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const parsed = await parsePlanningDirTemplateImport(file)
      const updated = await planningDirTemplateApi.draft(detail.id, {
        action: 'import',
        draftRevision: detail.draft ? detail.draft.revision : null,
        sections: parsed.sections,
      })
      setDetail(updated)
      if (updated.draft) {
        setDraftSections(updated.draft.sections)
        setSelectedId(updated.draft.sections[0]?.id || '')
      }
      setDirty(false)
      setNotice(`已导入「${file.name}」至草稿（共 ${parsed.sections.length} 页），发布并应用后才会生效。`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '导入草稿失败')
    } finally {
      setBusy(false)
    }
  }

  const switchMode = async (next: 'view' | 'draft') => {
    if (next === effectiveMode) return
    if (effectiveMode === 'draft' && dirtyRef.current) {
      const ok = await guard()
      if (!ok) return
    }
    onMode(next)
  }

  const openPlanningCenterLayouts = async () => {
    if (!(await guard())) return
    location.hash = 'planning/center/layouts'
  }

  if (loading && !detail) {
    return (
      <div className="p-6 text-sm text-muted-foreground" role="status">
        正在加载企划目录模版…
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="grid gap-3 p-6">
        <p role="alert" className="text-sm text-destructive">
          {error || '未能找到该企划目录模版。'}
        </p>
        <div>
          <Button variant="outline" onClick={onBack}>
            <ArrowLeft />
            返回企划模版列表
          </Button>
        </div>
      </div>
    )
  }

  const viewedVersion = detail.versions.find(v => v.id === previewVersionId) || null
  const canApplyViewed =
    canManage &&
    effectiveMode === 'view' &&
    viewedVersion &&
    (viewedVersion.id !== detail.activeVersionId || !detail.enabled)
  const statusVal = detail.enabled ? 'enabled' : detail.activeVersionId ? 'disabled' : 'draft'
  const statusText = detail.enabled ? '已启用' : detail.activeVersionId ? '已停用' : '未发布'
  const displayVer =
    effectiveMode === 'view'
      ? (viewedVersion ? `V${viewedVersion.version}` : detail.activeVersion ? `V${detail.activeVersion}` : '未发布')
      : (detail.activeVersion ? `V${detail.activeVersion}` : '未发布')

  return (
    <section className="pdt-detail-shell grid min-w-0 gap-3" aria-label="企划目录模版工作区">
      {/* 单行极简 macOS 详情工具栏（彻底移除多色 StatusBadge 堆叠） */}
      <header className="templates-detail-bar">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={() => void guard().then(ok => { if (ok) onBack() })}
          >
            <ArrowLeft className="size-3.5" />
            返回
          </Button>
          <span className="h-4 w-px bg-border" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-foreground">{detail.name}</h2>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            <span className="font-mono font-medium text-foreground">{displayVer}</span>
            {detail.isDefault ? <><span>·</span><span>默认</span></> : null}
            <span>·</span>
            <span>{stats.chapters} 章 {stats.enabled}/{stats.total} 页</span>
            {effectiveMode === 'draft' ? <><span>·</span><span>{dirty ? '有未保存修改' : '已保存'}</span></> : null}
          </span>
          <span className="text-border" aria-hidden="true">·</span>
          <StatusDot domain="template" value={statusVal} className="text-xs font-normal text-foreground">
            {statusText}
          </StatusDot>
        </div>

        <div className="template-workspace-actions">
          {canManage ? (
            <SegmentedControl
              label="模版编辑模式"
              value={effectiveMode}
              onChange={v => void switchMode(v as 'view' | 'draft')}
              options={[
                { value: 'view', label: '预览' },
                { value: 'draft', label: '编辑' },
              ]}
            />
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => void openPlanningCenterLayouts()}>
            版式库
            <ExternalLink className="size-3.5" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setHistoryOpen(true)}>
            <History />
            版本记录 ({detail.versions.length})
          </Button>
          {effectiveMode === 'draft' && canManage ? (
            <>
              <Button variant="outline" size="sm" disabled={busy || !dirty} onClick={() => void saveDraft()}>
                <Save />
                {busy ? '保存中…' : '保存'}
              </Button>
              <Button size="sm" disabled={busy} onClick={openPublishDialog}>
                <Upload />
                发布新版本
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="草稿更多操作" disabled={busy}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() =>
                      exportPlanningDirTemplateJson(
                        { name: detail.name, description: detail.description, version: null },
                        draftSections,
                      )
                    }
                  >
                    <Download />
                    导出草稿 JSON
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => importFileRef.current?.click()}>
                    <FileUp />
                    导入 JSON 覆盖草稿
                  </DropdownMenuItem>
                  {detail.versions.length > 0 && detail.draft && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setDiscardOpen(true)}>
                        <RotateCcw />
                        放弃当前草稿
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                exportPlanningDirTemplateJson(
                  {
                    name: detail.name,
                    description: detail.description,
                    version: viewedVersion?.version || detail.activeVersion,
                  },
                  activeSectionsList,
                )
              }
            >
              <Download />
              导出 JSON
            </Button>
          )}
        </div>
      </header>

      {/* Preview Mode Version Bar */}
      {effectiveMode === 'view' && (
        <div className="research-template-preview-bar">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">当前查看版本：</span>
            {detail.versions.length > 0 ? (
              <Select
                label="选择查看版本"
                value={previewVersionId}
                onValueChange={setPreviewVersionId}
                options={detail.versions.map(v => ({
                  value: v.id,
                  label: `V${v.version}${v.id === detail.activeVersionId ? '（当前生效）' : ''} · ${v.chapterCount}章 ${v.enabledCount}/${v.sectionCount}页`,
                }))}
              />
            ) : (
              <span className="text-muted-foreground">尚无已发布版本（当前仅预览草稿内容）</span>
            )}
            {viewedVersion?.note && (
              <span className="text-xs text-muted-foreground">说明：{viewedVersion.note}</span>
            )}
          </div>
          {canApplyViewed && viewedVersion && (
            <Button
              size="sm"
              className="template-primary-action"
              onClick={() => {
                setApplyEnable(true)
                setApplyTarget(viewedVersion)
              }}
            >
              应用 V{viewedVersion.version} 为生效版
            </Button>
          )}
        </div>
      )}

      {notice && (
        <p role="status" className="template-notice">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {/* Approved Variant A: Two-column Master-Detail Layout */}
      <div className="pdt-workspace">
        {/* Left Rail: Two-level Chapter → Page Directory Tree */}
        <aside className="pdt-tree-card" aria-label="章节与页面目录树">
          <div className="pdt-tree-header">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="筛选章节或页面"
                placeholder="筛选章节或页面…"
                className="h-8 pl-8 text-xs"
                value={treeSearch}
                onChange={e => setTreeSearch(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {stats.chapters} 章 · 默认纳入 <strong className="text-foreground">{stats.enabled}</strong> / 共 {stats.total} 页
              </span>
              {effectiveMode === 'draft' && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-primary"
                  onClick={() => {
                    setChapterInput('')
                    setError('')
                    setChapterDialog({ kind: 'add' })
                  }}
                >
                  <Plus className="size-3.5" />
                  新增章节
                </Button>
              )}
            </div>
          </div>

          <div className="pdt-tree-scroll">
            {filteredChapters.length === 0 ? (
              <p className="p-4 text-center text-xs text-muted-foreground">没有匹配的章节或页面。</p>
            ) : (
              filteredChapters.map((group, chIdx) => {
                const isCollapsed = !!collapsedChapters[group.chapter]
                return (
                  <div key={group.chapter} className="pdt-chapter-group">
                    <div className="pdt-chapter-row">
                      <button
                        type="button"
                        className="pdt-chapter-toggle"
                        onClick={() =>
                          setCollapsedChapters(prev => ({ ...prev, [group.chapter]: !prev[group.chapter] }))
                        }
                      >
                        {isCollapsed ? (
                          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate font-semibold text-foreground">{group.chapter}</span>
                        <span className="shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums">
                          ({group.sections.length}页)
                        </span>
                      </button>
                      {effectiveMode === 'draft' && (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`在「${group.chapter}」加页`}
                            title="在此章节末尾新增页面"
                            onClick={() => addPageInChapter(group.chapter)}
                          >
                            <Plus className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`重命名章节「${group.chapter}」`}
                            title="重命名章节"
                            onClick={() => {
                              setChapterInput(group.chapter)
                              setError('')
                              setChapterDialog({ kind: 'rename', oldName: group.chapter })
                            }}
                          >
                            <Pencil className="size-3" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`上移章节「${group.chapter}」`}
                            disabled={chIdx === 0}
                            onClick={() => moveChapter(group.chapter, -1)}
                          >
                            <ArrowUp className="size-3" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`下移章节「${group.chapter}」`}
                            disabled={chIdx === filteredChapters.length - 1}
                            onClick={() => moveChapter(group.chapter, 1)}
                          >
                            <ArrowDown className="size-3" />
                          </Button>
                        </div>
                      )}
                    </div>

                    {!isCollapsed && (
                      <ul className="pdt-page-list">
                        {group.sections.map((sec, secIdx) => {
                          const isSel = selectedSection?.id === sec.id
                          return (
                            <li key={sec.id} className="pdt-page-row-wrap">
                              <button
                                type="button"
                                className={`pdt-page-item ${isSel ? 'is-selected' : ''}`}
                                aria-current={isSel ? 'true' : undefined}
                                onClick={() => setSelectedId(sec.id)}
                              >
                                <span
                                  className={`pdt-page-dot ${sec.enabled ? 'is-enabled' : 'is-optional'}`}
                                  title={sec.enabled ? '默认纳入 PPT' : '按需开启（默认未纳入）'}
                                />
                                <span className="min-w-0 flex-1 truncate">{sec.title}</span>
                                <span className="flex shrink-0 items-center gap-1">
                                  {sec.defaultLayoutId && (
                                    <span className="pdt-micro-pill is-layout">已绑版式</span>
                                  )}
                                  {sec.required ? (
                                    <span className="pdt-micro-pill">必填</span>
                                  ) : !sec.enabled ? (
                                    <span className="pdt-micro-pill is-muted">按需</span>
                                  ) : null}
                                </span>
                              </button>
                              {effectiveMode === 'draft' && isSel && (
                                <div className="pdt-page-reorder">
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label="上移页面"
                                    disabled={secIdx === 0}
                                    onClick={() => movePageInChapter(sec.id, -1)}
                                  >
                                    <ArrowUp className="size-3" />
                                  </Button>
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    aria-label="下移页面"
                                    disabled={secIdx === group.sections.length - 1}
                                    onClick={() => movePageInChapter(sec.id, 1)}
                                  >
                                    <ArrowDown className="size-3" />
                                  </Button>
                                </div>
                              )}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </aside>

        {/* Right Column: Vertical 2-Card Stack (Top: Page Directory Config; Bottom: Bound Default Layout & 16:9 Preview) */}
        <div className="pdt-detail-stack">
          {selectedSection ? (
            <>
              {/* Card 1: 页面目录配置 */}
              <section className="pdt-panel-card" aria-label="页面目录配置">
                <header className="pdt-panel-header">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="pdt-section-pill">页面目录配置</span>
                    <h3 className="truncate text-base font-semibold text-foreground">
                      {selectedSection.chapter} / {selectedSection.title}
                    </h3>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {sectionRoleLabel(selectedSection)}
                    </span>
                  </div>
                  {effectiveMode === 'draft' && (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button size="sm" variant="outline" onClick={duplicateSelected}>
                        <Copy />
                        复制本页
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        disabled={draftSections.length <= 1}
                        onClick={deleteSelected}
                      >
                        <Trash2 />
                        删除页面
                      </Button>
                    </div>
                  )}
                </header>

                <div className="pdt-form-grid">
                  <label className="grid gap-1.5 text-sm">
                    <span className="font-medium text-foreground">页面标题</span>
                    <Input
                      aria-label="页面标题"
                      disabled={effectiveMode !== 'draft'}
                      maxLength={120}
                      value={selectedSection.title}
                      onChange={e => updateSelected({ title: e.target.value })}
                    />
                  </label>

                  <label className="grid gap-1.5 text-sm">
                    <span className="font-medium text-foreground">所属章节</span>
                    <Select
                      label="所属章节"
                      disabled={effectiveMode !== 'draft'}
                      value={selectedSection.chapter}
                      onValueChange={nextChapter => {
                        if (nextChapter === selectedSection.chapter) return
                        mutateDraft(prev => {
                          const target = prev.find(s => s.id === selectedSection.id)
                          if (!target) return prev
                          const rest = prev.filter(s => s.id !== selectedSection.id)
                          const updated = { ...target, chapter: nextChapter }
                          let insertAt = -1
                          rest.forEach((s, i) => {
                            if (s.chapter === nextChapter) insertAt = i
                          })
                          if (insertAt < 0) return [...rest, updated]
                          rest.splice(insertAt + 1, 0, updated)
                          return rest
                        })
                      }}
                      options={chapters.map(g => ({ value: g.chapter, label: g.chapter }))}
                    />
                  </label>

                  <label className="grid gap-1.5 text-sm">
                    <span className="font-medium text-foreground">页面类型</span>
                    {isBuiltinSpecialSection(selectedSection) ? (
                      <div className="flex h-9 items-center justify-between rounded-lg border border-border bg-muted/40 px-3 text-xs text-muted-foreground">
                        <span>{sectionRoleLabel(selectedSection)}（保留内置业务结构）</span>
                        <span className="font-mono text-[11px]">{selectedSection.code}</span>
                      </div>
                    ) : (
                      <Select
                        label="页面类型"
                        disabled={effectiveMode !== 'draft'}
                        value={
                          selectedSection.layoutType === 'divider'
                            ? 'divider'
                            : selectedSection.editorMode === 'table'
                              ? 'table'
                              : 'body'
                        }
                        onValueChange={val => {
                          if (val === 'divider') {
                            updateSelected({
                              layoutType: 'divider',
                              editorMode: 'slots',
                              pageEngine: 'frame',
                            })
                          } else if (val === 'table') {
                            updateSelected({
                              layoutType: 'table-single',
                              editorMode: 'table',
                              pageEngine: 'dynamic',
                            })
                          } else {
                            updateSelected({
                              layoutType: 'hero-summary',
                              editorMode: 'rich',
                              pageEngine: 'dynamic',
                            })
                          }
                        }}
                        options={[
                          { value: 'body', label: '普通内容页' },
                          { value: 'table', label: '表格页' },
                          { value: 'divider', label: '章节过渡页' },
                        ]}
                      />
                    )}
                  </label>

                  <div className="flex flex-wrap items-center gap-5 pt-5 text-sm">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        disabled={effectiveMode !== 'draft' || selectedSection.required}
                        checked={selectedSection.enabled}
                        onChange={e => updateSelected({ enabled: e.target.checked })}
                      />
                      <span>新建项目默认纳入 PPT</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        disabled={effectiveMode !== 'draft'}
                        checked={selectedSection.required}
                        onChange={e =>
                          updateSelected({
                            required: e.target.checked,
                            enabled: e.target.checked ? true : selectedSection.enabled,
                          })
                        }
                      />
                      <span>设为必选核心页</span>
                    </label>
                  </div>
                </div>

                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium text-foreground">本页表达目标与填写说明</span>
                  <Textarea
                    aria-label="本页表达目标与填写说明"
                    disabled={effectiveMode !== 'draft'}
                    rows={3}
                    maxLength={2000}
                    placeholder="填写本页核心表达目标、建议包含的要点或外部模型生成指令参考说明…"
                    value={selectedSection.guidance}
                    onChange={e => updateSelected({ guidance: e.target.value })}
                  />
                </label>

                {selectedSection.defaultTable && selectedSection.defaultTable.headers.length > 0 && (
                  <div className="rounded-lg border border-border bg-muted/35 p-3 text-xs">
                    <p className="mb-1.5 font-medium text-foreground">
                      内置业务表结构（自动保留，共 {selectedSection.defaultTable.headers.length} 列
                      {selectedSection.defaultTable.rows.length > 0
                        ? ` · 预置 ${selectedSection.defaultTable.rows.length} 行`
                        : ''}
                      ）
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedSection.defaultTable.headers.map(h => (
                        <span key={h} className="rounded bg-card px-2 py-0.5 text-muted-foreground ring-1 ring-border">
                          {h}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Card 2: 绑定默认版式与 16:9 实时预览 */}
              <section className="pdt-panel-card" aria-label="绑定默认版式">
                <header className="pdt-panel-header">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="pdt-section-pill is-secondary">绑定默认版式</span>
                      <span className="text-xs text-muted-foreground">来自企划中心已发布版式库</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-foreground">
                        {resolvedPreviewLayout?.boundStatus === 'bound' && resolvedPreviewLayout.layout
                          ? resolvedPreviewLayout.layout.name.replace(/^自适应\s*·\s*/, '')
                          : resolvedPreviewLayout?.boundStatus === 'missing'
                            ? `已绑定版式暂不可用（${selectedSection.defaultLayoutId}）`
                            : resolvedPreviewLayout?.layout
                              ? `自动推荐：${resolvedPreviewLayout.layout.name.replace(/^自适应\s*·\s*/, '')}`
                              : '跟随页面类型默认版式'}
                      </h3>
                      {resolvedPreviewLayout?.boundStatus === 'bound' ? (
                        <StatusDot domain="template" value="enabled" className="text-xs font-normal text-foreground">
                          已绑定发布版式
                        </StatusDot>
                      ) : resolvedPreviewLayout?.boundStatus === 'missing' ? (
                        <StatusDot domain="template" value="disabled" className="text-xs font-normal text-muted-foreground">
                          版式已停用/删除
                        </StatusDot>
                      ) : (
                        <span className="templates-micro-tag">
                          自动推荐
                        </span>
                      )}
                    </div>
                  </div>
                  {effectiveMode === 'draft' && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setLayoutSearch('')
                          setLayoutPickerOpen(true)
                        }}
                      >
                        <Layers />
                        更换默认版式
                      </Button>
                      {selectedSection.defaultLayoutId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => updateSelected({ defaultLayoutId: '' })}
                        >
                          恢复默认推荐
                        </Button>
                      )}
                    </div>
                  )}
                </header>

                {resolvedPreviewLayout?.boundStatus === 'missing' && (
                  <div className="flex items-center gap-2 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span>
                      该页绑定的版式在企划中心版式库中已停用或被删除；新建项目时将自动回退至页面类型默认版式，建议管理员重新选择。
                    </span>
                  </div>
                )}

                <div className="pdt-preview-stage">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-2.5 py-1 ring-1 ring-border">
                      <Eye className="size-3.5 text-primary" />
                      16:9 默认版式预览 · 不在此编辑正文
                    </span>
                    <span className="font-mono text-[11px]">
                      板块标识：{selectedSection.code}
                    </span>
                  </div>

                  {resolvedPreviewLayout?.layout && previewTheme ? (
                    <div className="pdt-preview-canvas-wrap">
                      <PptSlideSkeleton
                        theme={previewTheme}
                        layoutId={resolvedPreviewLayout.layout.id}
                        layoutType={resolvedPreviewLayout.layout.layout_type}
                        sectionCode={selectedSection.code}
                        chapter={selectedSection.chapter}
                        title={selectedSection.title}
                        smartSpec={resolvedPreviewLayout.layout.smartSpec}
                      />
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card/60 text-xs text-muted-foreground">
                      <Sparkles className="size-5 text-primary/70" />
                      <span>新建企划时将按「{sectionRoleLabel(selectedSection)}」自动匹配企划中心已发布版式</span>
                    </div>
                  )}
                </div>

                <p className="flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-2 text-xs text-muted-foreground">
                  <Info className="size-3.5 shrink-0 text-primary" />
                  <span>
                    版本隔离：发布新版本并显式应用后仅对后续新建企划生效，不回写已有企划项目；版式资产与主题配色请在「企划中心」维护。
                  </span>
                </p>
              </section>
            </>
          ) : (
            <div className="pdt-panel-card flex items-center justify-center py-16 text-sm text-muted-foreground">
              请从左侧目录树选择一个页面查看或配置。
            </div>
          )}
        </div>
      </div>

      {/* Hidden JSON Import Input for Draft */}
      <input
        ref={importFileRef}
        hidden
        type="file"
        accept=".json"
        aria-label="导入企划目录 JSON 覆盖草稿"
        onChange={e => {
          const upload = e.target.files?.[0]
          e.target.value = ''
          if (upload) void handleImportDraftFile(upload)
        }}
      />

      {/* Published Layout Picker Dialog */}
      <Dialog open={layoutPickerOpen} onOpenChange={setLayoutPickerOpen}>
        <DialogContent className="flex max-h-[88dvh] flex-col sm:max-w-4xl!">
          <DialogHeader>
            <DialogTitle>从企划中心已发布版式库选择默认版式</DialogTitle>
            <DialogDescription>
              为「{selectedSection?.chapter} / {selectedSection?.title}」指定新建企划时的默认版式（仅展示已发布且启用的版式）。
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="搜索已发布版式"
                placeholder="按版式名称或结构说明搜索…"
                className="pl-8"
                value={layoutSearch}
                onChange={e => setLayoutSearch(e.target.value)}
              />
            </div>
            <Button variant="outline" size="sm" onClick={() => { updateSelected({ defaultLayoutId: '' }); setLayoutPickerOpen(false) }}>
              清空绑定（自动推荐）
            </Button>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto py-1 sm:grid-cols-2 lg:grid-cols-3">
            {pickerLayouts.length === 0 ? (
              <p className="col-span-full py-10 text-center text-sm text-muted-foreground">
                暂无匹配的已发布版式。
              </p>
            ) : (
              pickerLayouts.map(lay => {
                const isSel = selectedSection?.defaultLayoutId === lay.id
                return (
                  <button
                    key={lay.id}
                    type="button"
                    className={`flex flex-col gap-2 rounded-lg border p-2 text-left transition ${
                      isSel
                        ? 'border-primary bg-primary/8 ring-1 ring-primary/40'
                        : 'border-border bg-card hover:border-primary/45'
                    }`}
                    onClick={() => {
                      updateSelected({ defaultLayoutId: lay.id })
                      setLayoutPickerOpen(false)
                    }}
                  >
                    <div className="relative w-full">
                      {previewTheme && (
                        <PptSlideSkeleton
                          compact
                          theme={previewTheme}
                          layoutId={lay.id}
                          layoutType={lay.layout_type}
                          sectionCode={selectedSection?.code}
                          chapter={selectedSection?.chapter}
                          title={lay.name.replace(/^自适应\s*·\s*/, '')}
                          smartSpec={lay.smartSpec}
                        />
                      )}
                      {isSel && (
                        <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-3" />
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-xs">
                      <span className="truncate font-semibold text-foreground">
                        {lay.name.replace(/^自适应\s*·\s*/, '')}
                      </span>
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {lay.builtin ? '内置' : '版式库'}
                      </span>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Add / Rename Chapter Dialog */}
      <Dialog
        open={!!chapterDialog}
        onOpenChange={open => {
          if (!open) setChapterDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{chapterDialog?.kind === 'add' ? '新增章节' : '重命名章节'}</DialogTitle>
            <DialogDescription>
              {chapterDialog?.kind === 'add'
                ? '新增章节将自动附带一页默认内容页，您可随时继续添加或调整页面。'
                : `修改章节名称「${chapterDialog?.oldName}」，该章节下全部页面的归属将同步更新。`}
            </DialogDescription>
          </DialogHeader>
          <label className="grid gap-1.5 text-sm">
            章节名称
            <Input
              aria-label="章节名称"
              maxLength={80}
              placeholder="例如：08 风险与合规"
              value={chapterInput}
              onChange={e => setChapterInput(e.target.value)}
            />
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setChapterDialog(null)}>
              取消
            </Button>
            <Button
              disabled={!chapterInput.trim()}
              onClick={() =>
                chapterDialog?.kind === 'add'
                  ? handleAddChapter()
                  : chapterDialog && handleRenameChapter(chapterDialog.oldName)
              }
            >
              确认
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Publish Version Dialog */}
      <Dialog
        open={publishOpen}
        onOpenChange={open => {
          if (!busy && !open) setPublishOpen(false)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>发布新版本</DialogTitle>
            <DialogDescription>
              将当前目录（共 {stats.chapters} 章 · 默认纳入 {stats.enabled}/{stats.total} 页）固化为不可变版本；默认仅存档为未生效版本，不会自动影响线上新建项目。
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1.5 text-sm">
              版本号
              <Input
                aria-label="版本号"
                maxLength={60}
                value={pubVersion}
                onChange={e => setPubVersion(e.target.value)}
                placeholder="例如：1.1"
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              版本说明（选填）
              <Textarea
                aria-label="版本说明"
                rows={3}
                maxLength={2000}
                value={pubNote}
                onChange={e => setPubNote(e.target.value)}
                placeholder="记录本次目录增删或默认版式调整…"
              />
            </label>
            <label className="flex cursor-pointer items-start gap-2 pt-1 text-xs select-none">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={pubApplyNow}
                onChange={e => setPubApplyNow(e.target.checked)}
              />
              <span>
                <strong className="font-medium text-foreground">发布后立即设为当前生效版</strong>
                <span className="mt-0.5 block text-muted-foreground">
                  默认不勾选；勾选后将同步切换在线生效版本（首次发布时同时启用）。
                </span>
              </span>
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPublishOpen(false)}>
              取消
            </Button>
            <Button disabled={busy || !pubVersion.trim()} onClick={() => void handlePublish()}>
              {busy ? '正在发布…' : pubApplyNow ? '发布并设为生效' : '仅发布版本'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Apply Version Confirmation Dialog */}
      <Dialog
        open={!!applyTarget}
        onOpenChange={open => {
          if (!busy && !open) setApplyTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>应用版本 V{applyTarget?.version}</DialogTitle>
            <DialogDescription>
              应用后，「{detail.name}」的在线生效版本将切换为 V{applyTarget?.version}，仅影响后续在「企划中心」新建的项目，不会改写任何已有企划项目。
            </DialogDescription>
          </DialogHeader>
          {!detail.enabled && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={applyEnable}
                onChange={e => setApplyEnable(e.target.checked)}
              />
              <span>应用后同时启用该目录模版</span>
            </label>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setApplyTarget(null)}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => void handleApplyVersion()}>
              {busy ? '应用中…' : '确认应用'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Discard Draft Confirmation */}
      <Dialog
        open={discardOpen}
        onOpenChange={open => {
          if (!busy && !open) setDiscardOpen(false)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>放弃当前草稿</DialogTitle>
            <DialogDescription>
              放弃后将删除尚未发布的草稿改动，已发布版本与在线生效版保持不变。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDiscardOpen(false)}>
              取消
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void handleDiscardDraft()}>
              {busy ? '处理中…' : '确认放弃'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsaved Leave Guard Dialog */}
      <Dialog open={leaveOpen} onOpenChange={open => { if (!open) answerLeave(false) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>草稿有未保存修改</DialogTitle>
            <DialogDescription>
              当前目录模版草稿尚未保存。您可以先保存草稿，或放弃本次未保存改动后离开。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => answerLeave(false)}>
              继续编辑
            </Button>
            <Button variant="destructive" onClick={() => answerLeave(true)}>
              不保存离开
            </Button>
            <Button
              disabled={busy}
              onClick={async () => {
                const saved = await saveDraft()
                if (saved) answerLeave(true)
              }}
            >
              保存并离开
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Versions & Audit Events Sheet */}
      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent className="w-full! max-w-none! overflow-y-auto sm:max-w-xl!">
          <SheetHeader>
            <SheetTitle>版本与变更记录</SheetTitle>
            <SheetDescription>
              已发布版本不可修改；应用新版本仅影响后续新建企划项目。
            </SheetDescription>
          </SheetHeader>
          <Tabs defaultValue="versions" className="mt-4">
            <TabsList>
              <TabsTrigger value="versions">发布版本（{detail.versions.length}）</TabsTrigger>
              <TabsTrigger value="events">变更记录（{detail.events.length}）</TabsTrigger>
            </TabsList>
            <TabsContent value="versions" className="grid gap-3 pt-3">
              {detail.versions.length === 0 ? (
                <p className="text-sm text-muted-foreground">尚未发布任何不可变版本。</p>
              ) : (
                detail.versions.map(v => {
                  const isActive = v.id === detail.activeVersionId
                  return (
                    <div key={v.id} className="grid gap-2 rounded-lg border border-border bg-card p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold tabular-nums">V{v.version}</span>
                          {isActive ? (
                            <span className="templates-micro-tag">
                              {detail.enabled ? '当前生效' : '已绑定（未启用）'}
                            </span>
                          ) : null}
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {v.chapterCount} 章 · 默认纳入 {v.enabledCount}/{v.sectionCount} 页
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setPreviewVersionId(v.id)
                              setHistoryOpen(false)
                              if (effectiveMode !== 'view') void switchMode('view')
                            }}
                          >
                            预览
                          </Button>
                          {canManage && (!isActive || !detail.enabled) && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setApplyEnable(true)
                                setApplyTarget(v)
                              }}
                            >
                              应用
                            </Button>
                          )}
                        </div>
                      </div>
                      {v.note && <p className="text-xs text-muted-foreground">{v.note}</p>}
                      <p className="text-xs text-muted-foreground">
                        发布人：{v.actor} · {formatTime(v.created)}
                      </p>
                    </div>
                  )
                })
              )}
            </TabsContent>
            <TabsContent value="events" className="grid gap-2 pt-3">
              {detail.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">暂无变更记录。</p>
              ) : (
                detail.events.map((e, i) => (
                  <div key={`${e.created}-${i}`} className="grid gap-1 rounded-lg border border-border bg-card p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-foreground">{eventActionLabels[e.action] || e.action}</strong>
                      <span className="text-muted-foreground tabular-nums">{formatTime(e.created)}</span>
                    </div>
                    {(e.previousVersion || e.nextVersion) && (
                      <p className="text-muted-foreground">
                        {e.previousVersion ? `V${e.previousVersion} → ` : ''}
                        {e.nextVersion ? `V${e.nextVersion}` : ''}
                      </p>
                    )}
                    {e.note && <p className="text-muted-foreground">{e.note}</p>}
                    <p className="text-muted-foreground">操作人：{e.actor}</p>
                  </div>
                ))
              )}
            </TabsContent>
          </Tabs>
        </SheetContent>
      </Sheet>
    </section>
  )
}
