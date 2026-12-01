import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  History,
  ImagePlus,
  LayoutGrid,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Redo2,
  Search,
  Shapes,
  Star,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { Checkbox } from '@capability-ui/checkbox'
import { Input } from '@capability-ui/input'
import { SaveStatusPill, type SavePillState } from '@capability-ui/save-status-pill'
import { BUSINESS_ICONS } from '@capability-ui/ppt-business-icons'
import {
  PptContextMenu,
  PptFloatingToolbar,
  PptSlideSkeleton,
  SMART_BLOCK_CATALOG,
  SMART_BOX_TYPE_LABELS,
  SlideChromeBackgroundLayer,
  SlideChromeHeaderLayer,
  collectBoxNodes,
  deriveSmartCapabilities,
  findBoxNode,
  presetToBlockRows,
  type FloatingRect,
  type SlideChromeSpec,
  type SmartBlockSkin,
  type SmartBoxBlockOverride,
  type SmartBoxItem,
  type SmartBoxNode,
  type SmartLayoutItem,
} from '@capability-ui/ppt-slide-skeleton'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { platformApi, type PlatformAccount } from '@/lib/platform-api'
import {
  PLANNING_CENTER_API,
  formatBytes,
  pcPost,
  pcUploadBinary,
  type PcChromeAsset,
  type PcContentModel,
  type PcExportRecord,
  type PcProjectDetail,
  type PcSection,
  type PcStyleLayout,
  type PcStylePack,
  type PcTableData,
} from '@/lib/planning-center'
import type { LeaveGuard } from './templates-page'

const STAR_STORAGE_KEY = 'pc-starred-layouts-v1'

function loadStarredIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STAR_STORAGE_KEY) || '[]')
    return Array.isArray(raw) ? raw.map(String) : []
  } catch {
    return []
  }
}

function cleanHexColor(val: string | undefined, fallback: string): string {
  const c = String(val || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(c) ? `#${c}` : fallback
}

function cloneContentModel(cm: PcContentModel): PcContentModel {
  return JSON.parse(JSON.stringify(cm || {})) as PcContentModel
}

type ParsedSelection = {
  rawKey: string
  level: 'block' | 'item' | 'sub'
  blockId: string
  itemIdx?: number
  part?: 'title' | 'metric' | 'desc' | 'badge' | 'icon'
}

const SUB_PART_LABELS: Record<NonNullable<ParsedSelection['part']>, string> = {
  title: '标题',
  metric: '指标胶囊',
  desc: '正文',
  badge: '角标',
  icon: '矢量图标',
}

function parseSelectionKey(key: string | null): ParsedSelection | null {
  if (!key) return null
  if (key.startsWith('sub:')) {
    const parts = key.split(':')
    if (parts.length >= 4 && parts[1]) {
      return {
        rawKey: key,
        level: 'sub',
        blockId: parts[1],
        itemIdx: Math.max(0, Number(parts[2]) || 0),
        part: (parts[3] as ParsedSelection['part']) || 'title',
      }
    }
  }
  if (key.startsWith('item:')) {
    const parts = key.split(':')
    if (parts.length >= 3 && parts[1]) {
      return {
        rawKey: key,
        level: 'item',
        blockId: parts[1],
        itemIdx: Math.max(0, Number(parts[2]) || 0),
      }
    }
  }
  return { rawKey: key, level: 'block', blockId: key }
}

/**
 * Unified 1:1 Elastic Planning Studio (企划工作室 — 专注「把通用变个性化」).
 * - Top Global Bar: Project title, save status, global Theme/Header/Background popover, WPS/Export history, Export .pptx.
 * - Unified Top Format Bar (PptFormatBar): Per-page personalized formatting override (fill, accent bar, radius/shadow,
 *   font size >= 9pt, bold/color, line-height, align + undo/redo) — never mutates shared layout templates.
 * - Center 16:9 Stage: Direct inline text edit, click block to format, click photo/graphic to upload, 9pt auto-fit & split-continuation.
 * - Right Panel:
 *   1) 「内容」: Personalized title, headline, items accordion + icons, table paste, photo upload, personalized SVG/PNG vector graphic upload, research citation.
 *   2) 「版面」: Bound layouts for this page + ★ Favorites + expandable all compositions, 1-click lossless swap.
 */
export function PlanningCenterWorkspace({
  project,
  activePacks,
  activeLayouts = [],
  activeChrome = [],
  onProjectChange,
  onBack,
  registerGuard,
}: {
  account: PlatformAccount
  project: PcProjectDetail
  activePacks: PcStylePack[]
  activeLayouts?: PcStyleLayout[]
  activeChrome?: PcChromeAsset[]
  canManageSharedPacks?: boolean
  onProjectChange: (next: PcProjectDetail) => void
  onPacksChanged?: () => Promise<void>
  onBack: () => void
  registerGuard: (guard: LeaveGuard | null) => void
}) {
  const isArchived = Boolean(project.archived)
  const [selectedId, setSelectedId] = useState(project.sections[0]?.id || '')
  const [saveState, setSaveState] = useState<SavePillState>('saved')
  const [lastSavedAt, setLastSavedAt] = useState(project.updated)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Studio layout UI state
  const [inspectorTab, setInspectorTab] = useState<'content' | 'layout'>('content')
  const [inspectorHidden, setInspectorHidden] = useState(false)
  const [treeHidden, setTreeHidden] = useState(false)
  const [fullscreenEdit, setFullscreenEdit] = useState(false)
  const [filmstripOpen, setFilmstripOpen] = useState(false)
  const [overviewMode, setOverviewMode] = useState(false)
  const [presentMode, setPresentMode] = useState(false)
  const [collapsedCh, setCollapsedCh] = useState<Record<string, boolean>>({})

  // Global appearance popover (Theme + Header + Background)
  const [themePopoverOpen, setThemePopoverOpen] = useState(false)
  const [appearanceTab, setAppearanceTab] = useState<'theme' | 'header' | 'background'>('theme')
  const [themeSearch, setThemeSearch] = useState('')

  // Layout gallery filter inside Studio right panel
  const [layoutFilter, setLayoutFilter] = useState<'recommended' | 'starred'>('recommended')
  const [showAllCompositions, setShowAllCompositions] = useState(false)
  const [starredIds, setStarredIds] = useState<string[]>(() => loadStarredIds())

  // Active section draft state
  const [draftTitle, setDraftTitle] = useState('')
  const [draftLayoutId, setDraftLayoutId] = useState('')
  const [draftLayoutLocked, setDraftLayoutLocked] = useState(false)
  const [draftTable, setDraftTable] = useState<PcTableData>({})
  const [draftContentModel, setDraftContentModel] = useState<PcContentModel>({})
  const [undoCmStack, setUndoCmStack] = useState<PcContentModel[]>([])
  const [redoCmStack, setRedoCmStack] = useState<PcContentModel[]>([])

  // Block selection (3-level + Shift multi-select), floating toolbar anchor, hover tag & right-click menu
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([])
  const selectedBlockId = selectedBlockIds[selectedBlockIds.length - 1] || null
  const setSelectedBlockId = useCallback((id: string | null) => {
    setSelectedBlockIds(id ? [id] : [])
  }, [])
  const [isEditingCanvasText, setIsEditingCanvasText] = useState(false)
  const [floatingAnchor, setFloatingAnchor] = useState<FloatingRect | null>(null)
  const [hoverTag, setHoverTag] = useState<{ label: string; left: number; top: number } | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const [rightIconQuery, setRightIconQuery] = useState('')
  const stageWrapRef = useRef<HTMLDivElement | null>(null)
  const lastHoverElRef = useRef<HTMLElement | null>(null)
  const [openAccIdx, setOpenAccIdx] = useState<number>(0)
  const [iconPickerIdx, setIconPickerIdx] = useState<number | null>(null)
  const [tablePasteText, setTablePasteText] = useState('')
  const [showTablePaste, setShowTablePaste] = useState(false)

  // Modals & async flags
  const [exporting, setExporting] = useState(false)
  const [exportsModalOpen, setExportsModalOpen] = useState(false)
  const [wpsNote, setWpsNote] = useState('')
  const [addSectionOpen, setAddSectionOpen] = useState(false)
  const [newSecTitle, setNewSecTitle] = useState('')
  const [newSecChapter, setNewSecChapter] = useState('04 产品竞争力')
  const [researchOpen, setResearchOpen] = useState(false)
  const [researchSnippets, setResearchSnippets] = useState<{ id: string; title: string; excerpt: string }[]>([])

  const finalUploadRef = useRef<HTMLInputElement | null>(null)
  const photoUploadRef = useRef<HTMLInputElement | null>(null)
  const photoUploadKeyRef = useRef<string>('photo')
  const graphicUploadRef = useRef<HTMLInputElement | null>(null)
  const themePopRef = useRef<HTMLDivElement | null>(null)
  const dirtyRef = useRef(false)
  const saveTimerRef = useRef<number | null>(null)

  const currentSec = useMemo(
    () => project.sections.find(s => s.id === selectedId) || project.sections[0] || null,
    [project.sections, selectedId],
  )

  // Always sort user/team uploaded layouts BEFORE system built-in layouts so they never get mixed up
  const elasticLayouts = useMemo(
    () =>
      activeLayouts
        .filter(l => Boolean(l.smartSpec))
        .sort((a, b) => Number(Boolean(a.builtin)) - Number(Boolean(b.builtin))),
    [activeLayouts],
  )

  const layoutMap = useMemo(() => {
    const m = new Map<string, PcStyleLayout>()
    elasticLayouts.forEach(l => m.set(l.id, l))
    return m
  }, [elasticLayouts])

  const activePack = useMemo(
    () => activePacks.find(p => p.id === project.theme_pack_id) || activePacks[0] || null,
    [activePacks, project.theme_pack_id],
  )

  const activeTheme = useMemo(
    () =>
      activePack?.theme || {
        isDark: false,
        canvasBg: 'FFFFFF',
        cardBg: 'FFFFFF',
        divider: 'E2E8F0',
        titleText: '0F172A',
        bodyText: '334155',
        mutedText: '64748B',
        accentPrimary: '2B60FF',
        accentSecondary: '0EA5E9',
        accentSoft: 'F0F5FF',
        tableHeaderBg: '0F172A',
        tableHeaderText: 'FFFFFF',
      },
    [activePack],
  )

  const activeHeaders = useMemo(() => activeChrome.filter(c => c.kind === 'header'), [activeChrome])
  const activeBackgrounds = useMemo(() => activeChrome.filter(c => c.kind === 'background'), [activeChrome])
  const selectedHeader = useMemo(
    () => activeHeaders.find(h => h.id === (project.header_id || '')) || null,
    [activeHeaders, project.header_id],
  )
  const selectedBackground = useMemo(
    () => activeBackgrounds.find(b => b.id === (project.background_id || '')) || null,
    [activeBackgrounds, project.background_id],
  )

  const isCoverSection = Boolean(currentSec && (currentSec.code === 'cover' || currentSec.layout_type === 'cover'))

  // Resolve bound elastic layout (non-cover pages always resolve to a clean 1:1 elastic layout!)
  const resolveLayoutForSection = useCallback(
    (sec: PcSection | null, overrideId?: string): PcStyleLayout | null => {
      if (!sec || sec.code === 'cover' || sec.layout_type === 'cover') return null
      const lid = overrideId !== undefined ? overrideId : sec.layout_id
      if (lid && layoutMap.has(lid)) return layoutMap.get(lid)!
      const matched = elasticLayouts.find(l => (l.recommendedSections || []).includes(sec.code))
      return matched || elasticLayouts[0] || null
    },
    [layoutMap, elasticLayouts],
  )

  const boundLayout = useMemo(
    () => resolveLayoutForSection(currentSec, draftLayoutId),
    [resolveLayoutForSection, currentSec, draftLayoutId],
  )

  const smartCaps = useMemo(
    () => deriveSmartCapabilities(boundLayout?.smartSpec),
    [boundLayout],
  )

  const isBoxLayout = Boolean(boundLayout?.smartSpec?.root)

  const boundBoxNodes = useMemo<SmartBoxNode[]>(() => {
    if (!boundLayout?.smartSpec?.root) return []
    return collectBoxNodes(boundLayout.smartSpec.root).filter(
      n => n.type !== 'vstack' && n.type !== 'hstack' && n.type !== 'group',
    )
  }, [boundLayout])

  const boundBlocks = useMemo(() => {
    if (!boundLayout?.smartSpec || boundLayout.smartSpec.root) return []
    return presetToBlockRows(boundLayout.smartSpec).flatMap(r => r.cols.map(c => c.block))
  }, [boundLayout])

  const selectedTarget = useMemo(() => parseSelectionKey(selectedBlockId), [selectedBlockId])

  const selectedBlock = useMemo<{ id: string; type: string; label?: string; skin?: SmartBlockSkin; boxNode?: SmartBoxNode; itemCount?: number } | null>(() => {
    if (!selectedTarget) return null
    if (boundLayout?.smartSpec?.root) {
      const hit = findBoxNode(boundLayout.smartSpec.root, selectedTarget.blockId)
      if (!hit) return null
      const ov = draftContentModel.blocks?.[hit.id]
      const itemCount =
        hit.type === 'tag-bar'
          ? (ov?.tags ?? hit.tags ?? []).length
          : hit.type === 'repeat'
            ? (ov?.children ?? hit.children ?? []).length
            : (ov?.items ?? (hit.semanticRole === 'primary-list' && draftContentModel.items?.length ? draftContentModel.items : hit.items) ?? []).length
      return { id: hit.id, type: hit.type, label: hit.label || hit.title, skin: hit.skin, boxNode: hit, itemCount }
    }
    const blk = boundBlocks.find(b => b.id === selectedTarget.blockId)
    if (!blk) return null
    const its = draftContentModel.items && draftContentModel.items.length > 0 ? draftContentModel.items : (blk.items || boundLayout?.smartSpec?.defaultContent?.items || [])
    return { id: blk.id, type: blk.type, skin: blk.skin, itemCount: its.length }
  }, [boundLayout, boundBlocks, selectedTarget, draftContentModel.blocks, draftContentModel.items])

  const selectedBlockEffectiveSkin = useMemo<SmartBlockSkin | null>(() => {
    if (!selectedTarget || !selectedBlock) return null
    const base = selectedBlock.skin || {}
    const blkOv = draftContentModel.blockSkins?.[selectedTarget.blockId] || {}
    const itemOv =
      selectedTarget.itemIdx !== undefined
        ? (draftContentModel.blockSkins?.[`item:${selectedTarget.blockId}:${selectedTarget.itemIdx}`] || {})
        : {}
    const subOv =
      selectedTarget.level === 'sub'
        ? (draftContentModel.blockSkins?.[selectedTarget.rawKey] || {})
        : {}
    return { ...base, ...blkOv, ...itemOv, ...subOv }
  }, [selectedTarget, selectedBlock, draftContentModel.blockSkins])

  const currentSelectedIconId = useMemo<string | undefined>(() => {
    if (!selectedTarget || !selectedBlock) return undefined
    const idx = selectedTarget.itemIdx ?? 0
    if (selectedBlock.boxNode) {
      const node = selectedBlock.boxNode
      const ov = draftContentModel.blocks?.[node.id]
      if (node.type === 'group' || node.type === 'split-bar') {
        return ov?.iconId ?? node.iconId
      }
      const items = ov?.items ?? (node.semanticRole === 'primary-list' && draftContentModel.items?.length ? draftContentModel.items : node.items) ?? []
      return items[idx]?.iconId
    }
    const items = draftContentModel.items && draftContentModel.items.length > 0
      ? draftContentModel.items
      : (boundLayout?.smartSpec?.defaultContent?.items || [])
    return items[idx]?.iconId
  }, [selectedTarget, selectedBlock, draftContentModel.blocks, draftContentModel.items, boundLayout])

  const filteredRightIcons = useMemo(() => {
    const q = rightIconQuery.trim().toLowerCase()
    if (!q) return BUSINESS_ICONS
    return BUSINESS_ICONS.filter(ic => `${ic.label} ${ic.id} ${ic.category}`.toLowerCase().includes(q))
  }, [rightIconQuery])

  // Sync draft when switching sections
  useEffect(() => {
    if (!currentSec) return
    setDraftTitle(currentSec.title)
    const effLay = resolveLayoutForSection(currentSec)
    setDraftLayoutId(currentSec.layout_id || effLay?.id || '')
    setDraftLayoutLocked(Boolean(currentSec.layoutLocked))
    setDraftTable(currentSec.table || {})
    setDraftContentModel(currentSec.contentModel || {})
    setUndoCmStack([])
    setRedoCmStack([])
    setSelectedBlockId(null)
    setOpenAccIdx(0)
    setIconPickerIdx(null)
    setShowTablePaste(false)
    dirtyRef.current = false
    setSaveState('saved')
    setLastSavedAt(currentSec.updated || project.updated)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSec?.id])

  // Close appearance popover on outside click
  useEffect(() => {
    if (!themePopoverOpen) return
    const onDown = (e: MouseEvent) => {
      if (themePopRef.current && !themePopRef.current.contains(e.target as Node)) {
        setThemePopoverOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [themePopoverOpen])

  const latestDraftRef = useRef({
    title: draftTitle,
    layoutId: draftLayoutId,
    layoutLocked: draftLayoutLocked,
    table: draftTable,
    contentModel: draftContentModel,
  })
  latestDraftRef.current = {
    title: draftTitle,
    layoutId: draftLayoutId,
    layoutLocked: draftLayoutLocked,
    table: draftTable,
    contentModel: draftContentModel,
  }

  const flushSave = useCallback(
    async (override?: Partial<typeof latestDraftRef.current>) => {
      if (!currentSec || project.archived) return true
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      const snap = { ...latestDraftRef.current, ...(override || {}) }
      setSaveState('saving')
      setError('')
      try {
        const saved = await pcPost<PcSection>(`/projects/${project.id}/sections/${currentSec.id}`, {
          revision: currentSec.revision,
          title: snap.title,
          layoutId: snap.layoutId,
          layoutLocked: snap.layoutLocked,
          table: snap.table,
          contentModel: snap.contentModel,
        })
        dirtyRef.current = false
        setSaveState('saved')
        setLastSavedAt(saved.updated)
        onProjectChange({
          ...project,
          sections: project.sections.map(s => (s.id === saved.id ? saved : s)),
        })
        return true
      } catch (e) {
        setSaveState('error')
        setError((e as Error).message)
        return false
      }
    },
    [currentSec, project, onProjectChange],
  )

  const scheduleSave = useCallback(() => {
    if (project.archived) return
    dirtyRef.current = true
    setSaveState('dirty')
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      void flushSave()
    }, 650)
  }, [flushSave, project.archived])

  // Mutate draftContentModel with Undo/Redo support
  const mutateCm = useCallback(
    (updater: (prev: PcContentModel) => PcContentModel, pushUndo = true) => {
      setDraftContentModel(prev => {
        const next = updater(cloneContentModel(prev))
        if (pushUndo) {
          setUndoCmStack(st => [...st.slice(-29), cloneContentModel(prev)])
          setRedoCmStack([])
        }
        return next
      })
      scheduleSave()
    },
    [scheduleSave],
  )

  const handleUndoCm = useCallback(() => {
    setUndoCmStack(st => {
      if (!st.length) return st
      const prevCm = st[st.length - 1]
      setRedoCmStack(rd => [...rd.slice(-29), cloneContentModel(latestDraftRef.current.contentModel)])
      setDraftContentModel(prevCm)
      scheduleSave()
      return st.slice(0, -1)
    })
  }, [scheduleSave])

  const handleRedoCm = useCallback(() => {
    setRedoCmStack(rd => {
      if (!rd.length) return rd
      const nextCm = rd[rd.length - 1]
      setUndoCmStack(st => [...st.slice(-29), cloneContentModel(latestDraftRef.current.contentModel)])
      setDraftContentModel(nextCm)
      scheduleSave()
      return rd.slice(0, -1)
    })
  }, [scheduleSave])

  // Register leave guard
  useEffect(() => {
    registerGuard(async () => (dirtyRef.current ? await flushSave() : true))
    return () => registerGuard(null)
  }, [registerGuard, flushSave])

  // Keyboard shortcuts (Undo/Redo + presentation arrows)
  const enabledSections = useMemo(() => project.sections.filter(s => s.enabled), [project.sections])
  const currentEnabledIdx = useMemo(
    () => enabledSections.findIndex(s => s.id === currentSec?.id),
    [enabledSections, currentSec?.id],
  )

  const selectSection = useCallback(
    async (sid: string) => {
      if (sid === currentSec?.id) return
      if (dirtyRef.current) await flushSave()
      setSelectedId(sid)
    },
    [currentSec?.id, flushSave],
  )

  const stepSlide = useCallback(
    (delta: number) => {
      if (!enabledSections.length) return
      const curIdx = currentEnabledIdx >= 0 ? currentEnabledIdx : 0
      const nextIdx = Math.max(0, Math.min(enabledSections.length - 1, curIdx + delta))
      if (enabledSections[nextIdx]) void selectSection(enabledSections[nextIdx].id)
    },
    [enabledSections, currentEnabledIdx, selectSection],
  )

  const handleSelectCanvasTarget = useCallback((key: string | null, opts?: { shift?: boolean }) => {
    setCtxMenu(null)
    setHoverTag(null)
    if (!key) {
      setSelectedBlockIds([])
      return
    }
    if (opts?.shift) {
      setSelectedBlockIds(prev => (prev.includes(key) ? prev.filter(x => x !== key) : [...prev, key]))
      return
    }
    setSelectedBlockIds([key])
  }, [])

  // Measure selected canvas element rect for PptFloatingToolbar
  const measureFloatingAnchor = useCallback(() => {
    if (!selectedBlockId || isEditingCanvasText || themePopoverOpen || overviewMode || isCoverSection) {
      setFloatingAnchor(null)
      return
    }
    const wrap = stageWrapRef.current
    if (!wrap) {
      setFloatingAnchor(null)
      return
    }
    const safeSel = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(selectedBlockId) : selectedBlockId
    const el = wrap.querySelector(`[data-sel-key="${safeSel}"]`) as HTMLElement | null
    if (!el) {
      setFloatingAnchor(null)
      return
    }
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) {
      setFloatingAnchor(null)
      return
    }
    setFloatingAnchor({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height })
  }, [selectedBlockId, isEditingCanvasText, themePopoverOpen, overviewMode, isCoverSection])

  useEffect(() => {
    const raf = requestAnimationFrame(measureFloatingAnchor)
    const onScrollOrResize = () => measureFloatingAnchor()
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
    }
  }, [measureFloatingAnchor, draftContentModel, draftLayoutId, inspectorHidden, treeHidden, fullscreenEdit, filmstripOpen])

  const clearHoverEl = useCallback(() => {
    if (lastHoverElRef.current) {
      lastHoverElRef.current.removeAttribute('data-hovered-sel')
      lastHoverElRef.current = null
    }
    setHoverTag(null)
  }, [])

  const handleStageMouseOver = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isArchived || isEditingCanvasText || overviewMode || isCoverSection) {
      clearHoverEl()
      return
    }
    const el = (e.target as HTMLElement | null)?.closest('[data-sel-key]') as HTMLElement | null
    if (!el || !stageWrapRef.current?.contains(el)) {
      clearHoverEl()
      return
    }
    if (lastHoverElRef.current && lastHoverElRef.current !== el) {
      lastHoverElRef.current.removeAttribute('data-hovered-sel')
    }
    el.setAttribute('data-hovered-sel', 'true')
    lastHoverElRef.current = el
    const key = el.getAttribute('data-sel-key') || ''
    const lbl = el.getAttribute('data-sel-label') || ''
    if (lbl && !selectedBlockIds.includes(key)) {
      const r = el.getBoundingClientRect()
      setHoverTag({
        label: lbl,
        left: Math.max(8, Math.min(window.innerWidth - 190, r.left)),
        top: Math.max(58, r.top - 24),
      })
    } else {
      setHoverTag(null)
    }
  }, [isArchived, isEditingCanvasText, overviewMode, isCoverSection, clearHoverEl, selectedBlockIds])

  const handleStageContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isArchived || isEditingCanvasText || overviewMode || isCoverSection) return
    const el = (e.target as HTMLElement | null)?.closest('[data-sel-key]') as HTMLElement | null
    if (!el || !stageWrapRef.current?.contains(el)) return
    const key = el.getAttribute('data-sel-key')
    if (!key) return
    e.preventDefault()
    e.stopPropagation()
    setSelectedBlockIds(prev => (prev.includes(key) ? prev : [key]))
    setCtxMenu({ x: e.clientX, y: e.clientY })
  }, [isArchived, isEditingCanvasText, overviewMode, isCoverSection])

  // Floating Toolbar handler — batch-writes to ALL selected keys in this page's contentModel.blockSkins!
  const handlePatchPageBlockSkin = (patch: Partial<SmartBlockSkin>) => {
    if (!selectedBlockIds.length || !selectedBlock || project.archived) return
    const keys = [...selectedBlockIds]
    mutateCm(prev => {
      const curSkins = { ...(prev.blockSkins || {}) }
      for (const k of keys) {
        curSkins[k] = { ...(curSkins[k] || {}), ...patch }
      }
      return { ...prev, blockSkins: curSkins }
    })
  }

  const handleResetPageBlockSkin = () => {
    if (!selectedBlockIds.length || project.archived) return
    const keys = [...selectedBlockIds]
    mutateCm(prev => {
      const curSkins = { ...(prev.blockSkins || {}) }
      for (const k of keys) delete curSkins[k]
      return { ...prev, blockSkins: curSkins }
    })
  }

  const handleSelectParentTarget = useCallback(() => {
    if (!selectedTarget || !selectedBlock) return
    if (selectedTarget.level === 'sub') {
      if (selectedBlock.type === 'group' || selectedBlock.type === 'split-bar') {
        setSelectedBlockIds([selectedTarget.blockId])
      } else {
        setSelectedBlockIds([`item:${selectedTarget.blockId}:${selectedTarget.itemIdx ?? 0}`])
      }
      return
    }
    if (selectedTarget.level === 'item') {
      setSelectedBlockIds([selectedTarget.blockId])
      return
    }
    setSelectedBlockIds([])
  }, [selectedTarget, selectedBlock])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (presentMode) {
        if (e.key === 'Escape') setPresentMode(false)
        else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          e.preventDefault()
          stepSlide(1)
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault()
          stepSlide(-1)
        }
        return
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return
      if (e.key === 'Escape') {
        if (ctxMenu) { setCtxMenu(null); return }
        if (selectedBlockIds.length > 1) { setSelectedBlockIds([selectedBlockIds[selectedBlockIds.length - 1]]); return }
        if (selectedBlockIds.length === 1) { handleSelectParentTarget(); return }
        if (fullscreenEdit) { setFullscreenEdit(false); setTreeHidden(false); return }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedoCm()
        else handleUndoCm()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [presentMode, fullscreenEdit, stepSlide, handleUndoCm, handleRedoCm, ctxMenu, selectedBlockIds, handleSelectParentTarget])

  const toggleFullscreenEdit = useCallback(() => {
    setFullscreenEdit(prev => {
      const next = !prev
      setTreeHidden(next)
      return next
    })
  }, [])

  const resolveAddableBoxNode = useCallback((node: SmartBoxNode | undefined): SmartBoxNode | null => {
    if (!node) return null
    if (['tier-cards', 'stage-flow', 'icon-list', 'tag-bar', 'repeat'].includes(node.type)) return node
    if ((node.type === 'group' || node.type === 'frame') && node.children?.length) {
      return collectBoxNodes(node).find(n => ['tier-cards', 'stage-flow', 'icon-list', 'tag-bar', 'repeat'].includes(n.type)) || null
    }
    return null
  }, [])

  const handleSelectTopIcon = (iconId: string) => {
    if (!selectedBlockIds.length || !selectedBlock || project.archived) return
    const targets = selectedBlockIds.map(parseSelectionKey).filter((t): t is ParsedSelection => Boolean(t))
    if (selectedBlock.boxNode) {
      const node = selectedBlock.boxNode
      if (node.type === 'group' || node.type === 'split-bar') {
        handleBoxOverrideChange(node.id, { iconId })
        return
      }
      const ov = draftContentModel.blocks?.[node.id]
      const baseItems: SmartBoxItem[] = (ov?.items ?? (node.semanticRole === 'primary-list' && draftContentModel.items?.length ? draftContentModel.items : node.items) ?? []).map(x => ({ ...x }))
      for (const t of targets) {
        if (t.blockId !== node.id) continue
        const idx = t.itemIdx ?? 0
        while (baseItems.length <= idx) baseItems.push({ title: `第 ${baseItems.length + 1} 项` })
        baseItems[idx] = { ...baseItems[idx], iconId }
      }
      handleBoxOverrideChange(node.id, { items: baseItems })
      return
    }
    mutateCm(prev => {
      const baseItems = (prev.items && prev.items.length > 0
        ? prev.items
        : (boundLayout?.smartSpec?.defaultContent?.items || [])
      ).map(x => ({ ...x }))
      for (const t of targets) {
        const idx = t.itemIdx ?? 0
        while (baseItems.length <= idx) baseItems.push({})
        baseItems[idx] = { ...baseItems[idx], iconId }
      }
      return { ...prev, items: baseItems }
    })
  }

  // 仅选中父级容器盒子时显示「+ 加一卡」；点击单卡/内部文字时不显示
  const canAddFloatingCard = useMemo(() => {
    if (!selectedTarget || !selectedBlock || project.archived) return false
    if (selectedBlockIds.length !== 1 || selectedTarget.level !== 'block') return false
    if (selectedBlock.boxNode) {
      const targetNode = resolveAddableBoxNode(selectedBlock.boxNode)
      if (!targetNode) return false
      const ov = draftContentModel.blocks?.[targetNode.id]
      const cnt =
        targetNode.type === 'tag-bar'
          ? (ov?.tags ?? targetNode.tags ?? []).length
          : targetNode.type === 'repeat'
            ? (ov?.children ?? targetNode.children ?? []).length
            : (ov?.items ?? (targetNode.semanticRole === 'primary-list' && draftContentModel.items?.length ? draftContentModel.items : targetNode.items) ?? []).length
      return cnt < 10
    }
    return ['cards', 'steps'].includes(selectedBlock.type) && (selectedBlock.itemCount || 0) < 6
  }, [selectedTarget, selectedBlock, selectedBlockIds.length, resolveAddableBoxNode, draftContentModel.blocks, draftContentModel.items, project.archived])

  // 选中单张卡片或其内部文字时显示「删此卡」（排除图标态）
  const canDeleteFloatingCard = useMemo(() => {
    if (!selectedTarget || !selectedBlock || project.archived) return false
    if (selectedBlockIds.length !== 1 || selectedTarget.itemIdx === undefined || selectedTarget.part === 'icon') return false
    const cnt = selectedBlock.itemCount || 0
    if (selectedBlock.boxNode) {
      return ['tier-cards', 'stage-flow', 'icon-list', 'tag-bar', 'repeat'].includes(selectedBlock.type) && cnt > 1
    }
    return ['cards', 'steps'].includes(selectedBlock.type) && cnt > 1
  }, [selectedTarget, selectedBlock, selectedBlockIds.length, project.archived])

  const handleAddFloatingCard = () => {
    if (!selectedBlock || project.archived) return
    if (selectedBlock.boxNode) {
      const node = resolveAddableBoxNode(selectedBlock.boxNode)
      if (!node) return
      const ov = draftContentModel.blocks?.[node.id]
      if (node.type === 'tag-bar') {
        const tags = ov?.tags ?? node.tags ?? []
        handleBoxOverrideChange(node.id, { tags: [...tags, `新场景 ${tags.length + 1}`] })
        return
      }
      if (node.type === 'repeat') {
        const curChildren = ov?.children ?? node.children ?? []
        const tpl = curChildren[curChildren.length - 1]
        if (!tpl) return
        const suffix = `_c${Date.now().toString(36).slice(-4)}`
        const cloneTree = (n: SmartBoxNode): SmartBoxNode => ({
          ...n,
          id: `${n.id}${suffix}`.slice(0, 40),
          children: n.children ? n.children.map(cloneTree) : undefined,
        })
        handleBoxOverrideChange(node.id, { children: [...curChildren, cloneTree(tpl)] })
        return
      }
      const curItems: SmartBoxItem[] = ov?.items ?? (node.semanticRole === 'primary-list' && draftContentModel.items?.length ? draftContentModel.items : node.items) ?? []
      const tpl = curItems[curItems.length - 1]
      const nextItem: SmartBoxItem = tpl
        ? { ...tpl, badge: tpl.badge ? '新增档位' : undefined, title: `新增项 ${curItems.length + 1}` }
        : { title: `新增项 ${curItems.length + 1}`, desc: '' }
      handleBoxOverrideChange(node.id, { items: [...curItems.map(x => ({ ...x })), nextItem] })
      return
    }
    addItem()
  }

  const handleDeleteFloatingCard = () => {
    if (!selectedTarget || !selectedBlock || project.archived || selectedTarget.itemIdx === undefined) return
    const delIdx = selectedTarget.itemIdx
    if (selectedBlock.boxNode) {
      const node = selectedBlock.boxNode
      const ov = draftContentModel.blocks?.[node.id]
      if (node.type === 'tag-bar') {
        const tags = ov?.tags ?? node.tags ?? []
        if (tags.length <= 1) return
        handleBoxOverrideChange(node.id, { tags: tags.filter((_, i) => i !== delIdx) })
        setSelectedBlockIds([])
        return
      }
      if (node.type === 'repeat') {
        const curChildren = ov?.children ?? node.children ?? []
        if (curChildren.length <= 1) return
        handleBoxOverrideChange(node.id, { children: curChildren.filter((_, i) => i !== delIdx) })
        setSelectedBlockIds([])
        return
      }
      const curItems: SmartBoxItem[] = ov?.items ?? (node.semanticRole === 'primary-list' && draftContentModel.items?.length ? draftContentModel.items : node.items) ?? []
      if (curItems.length <= 1) return
      handleBoxOverrideChange(node.id, { items: curItems.filter((_, i) => i !== delIdx).map(x => ({ ...x })) })
      setSelectedBlockIds([])
      return
    }
    removeItem(delIdx)
    setSelectedBlockIds([])
  }

  // Switch global appearance (Theme / Header / Background)
  const switchGlobalAppearance = async (
    patch: { themePackId?: string; headerId?: string; backgroundId?: string },
    msg: string,
  ) => {
    if (project.archived) return
    setError('')
    try {
      const updated = await pcPost<PcProjectDetail>(`/projects/${project.id}/manage`, {
        action: 'update',
        revision: project.revision,
        ...patch,
      })
      onProjectChange(updated)
      setNotice(msg)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Toggle section enabled in outline
  const toggleSectionEnabled = async (sec: PcSection) => {
    if (project.archived) return
    try {
      const saved = await pcPost<PcSection>(`/projects/${project.id}/sections/${sec.id}`, {
        revision: sec.revision,
        enabled: !sec.enabled,
      })
      onProjectChange({ ...project, sections: project.sections.map(s => (s.id === saved.id ? saved : s)) })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Lossless switch elastic layout
  const switchSectionLayout = async (nextLayoutId: string) => {
    if (!currentSec || project.archived) return
    if (draftLayoutLocked && nextLayoutId !== draftLayoutId) {
      setError('本页已锁定构图，如需换版请先点击标题栏右侧的解锁图标。')
      return
    }
    const target = layoutMap.get(nextLayoutId) || null
    setDraftLayoutId(nextLayoutId)
    setSelectedBlockId(null)
    // Preserve existing table or hydrate template default table if switching to a table layout
    let nextTable = draftTable
    if (target?.smartSpec?.hasTable && (!draftTable.headers || draftTable.headers.length === 0)) {
      const def = target.smartSpec.defaultContent
      if (def?.tableHeaders?.length) {
        nextTable = { headers: [...def.tableHeaders], rows: (def.tableRows || []).map(r => [...r]) }
        setDraftTable(nextTable)
      }
    }
    await flushSave({ layoutId: nextLayoutId, table: nextTable })
    setNotice(target ? `已无损切换为版式「${target.name}」（文案、图片与表格均已保留）。` : '已更新版式。')
  }

  // Split overloaded page into continuation slide
  const handleSplitContinuation = async () => {
    if (!currentSec || !boundLayout?.smartSpec || project.archived) return
    setError('')
    try {
      const res = await pcPost<{ project: PcProjectDetail; currentSectionId: string; continuationSectionId: string }>(
        `/projects/${project.id}/sections/${currentSec.id}/split-continuation`,
        {
          title: draftTitle,
          layoutId: draftLayoutId,
          contentModel: draftContentModel,
          table: draftTable,
        },
      )
      onProjectChange(res.project)
      const updatedCur = res.project.sections.find(s => s.id === res.currentSectionId)
      if (updatedCur) {
        setDraftContentModel(updatedCur.contentModel || {})
        setDraftTable(updatedCur.table || {})
      }
      setNotice('已按相同 1:1 弹性版式自动拆出续页（紧随本页之后），当前页与续页均可独立编辑。')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Upload project-scoped photo, per-card thumbnail, OR personalized SVG/PNG vector graphic
  const handleUploadSectionMedia = async (key: string, file: File) => {
    if (project.archived) return
    setError('')
    try {
      const uploaded = await pcUploadBinary<{ mediaId: string; filename: string; url: string }>(
        `/projects/${project.id}/media`,
        file,
      )
      const nextCm: PcContentModel = {
        ...latestDraftRef.current.contentModel,
        images: {
          ...(latestDraftRef.current.contentModel.images || {}),
          [key]: {
            mediaId: uploaded.mediaId,
            filename: uploaded.filename,
            url: uploaded.url,
            ...(key === 'graphic' ? { tint: true } : {}),
          },
        },
      }
      setDraftContentModel(nextCm)
      await flushSave({ contentModel: nextCm })
      setNotice(
        key === 'graphic'
          ? `已上传本页专属矢量图「${uploaded.filename}」（仅作用于当前项目此页，支持随主题自动换色）。`
          : key.startsWith('card:')
            ? `已上传卡片小图「${uploaded.filename}」。`
            : `已替换本页实拍配图「${uploaded.filename}」。`,
      )
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const triggerPhotoUpload = (key = 'photo') => {
    photoUploadKeyRef.current = key
    photoUploadRef.current?.click()
  }

  const handleBoxOverrideChange = useCallback(
    (nodeId: string, patch: Partial<SmartBoxBlockOverride>) => {
      const targetNode = boundLayout?.smartSpec?.root ? findBoxNode(boundLayout.smartSpec.root, nodeId) : null
      mutateCm(prev => {
        const curBlocks = { ...(prev.blocks || {}) }
        curBlocks[nodeId] = { ...(curBlocks[nodeId] || {}), ...patch }
        const next: PcContentModel = { ...prev, blocks: curBlocks }
        // Mirror primary summary/list fields so switching between layouts remains lossless
        if (targetNode?.semanticRole === 'summary' && patch.text !== undefined) {
          next.headline = patch.text
        }
        if (targetNode?.semanticRole === 'primary-list' && patch.items !== undefined) {
          next.items = patch.items.map(x => ({ title: x.title || x.badge, metric: x.metric, desc: x.desc, tone: x.tone, iconId: x.iconId }))
        }
        return next
      })
    },
    [boundLayout, mutateCm],
  )

  // Add / duplicate / delete sections
  const handleAddSection = async () => {
    if (!newSecTitle.trim() || project.archived) return
    try {
      const updated = await pcPost<PcProjectDetail>(`/projects/${project.id}/sections`, {
        action: 'create',
        title: newSecTitle.trim(),
        chapter: newSecChapter.trim() || '04 产品竞争力',
      })
      onProjectChange(updated)
      setAddSectionOpen(false)
      setNewSecTitle('')
      setSelectedId(updated.sections[updated.sections.length - 1]?.id || selectedId)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const handleDuplicateOrDelete = async (action: 'duplicate' | 'delete', sid: string) => {
    if (action === 'delete' && !window.confirm('确认删除当前企划页面？')) return
    try {
      const updated = await pcPost<PcProjectDetail>(`/projects/${project.id}/sections`, { action, sectionId: sid })
      onProjectChange(updated)
      if (action === 'delete' && sid === currentSec?.id) {
        setSelectedId(updated.sections[0]?.id || '')
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Export native .pptx & upload WPS final
  const handleExportPptx = async () => {
    if (dirtyRef.current) await flushSave()
    setExporting(true)
    setError('')
    try {
      const res = await pcPost<PcExportRecord>(`/projects/${project.id}/export-pptx`, {
        themePackId: project.theme_pack_id,
      })
      const refreshed = await platformApi<PcProjectDetail>(`${PLANNING_CENTER_API}/projects/${project.id}`)
      onProjectChange(refreshed)
      const a = document.createElement('a')
      a.href = `${PLANNING_CENTER_API}/projects/${project.id}/exports/${res.id}/download`
      a.download = res.filename
      a.click()
      setNotice(`已导出原生可编辑 .pptx「${res.filename}」。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const handleUploadFinal = async (file: File) => {
    setExporting(true)
    setError('')
    try {
      await pcUploadBinary<PcExportRecord>(
        `/projects/${project.id}/exports/upload-final?note=${encodeURIComponent(wpsNote.trim())}`,
        file,
      )
      const refreshed = await platformApi<PcProjectDetail>(`${PLANNING_CENTER_API}/projects/${project.id}`)
      onProjectChange(refreshed)
      setWpsNote('')
      setNotice(`已留档 WPS 精调终版「${file.name}」。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const openResearchSnippets = async () => {
    if (!project.research_project_id) return
    setResearchOpen(true)
    try {
      const res = await platformApi<{ items: { id: string; title: string; excerpt: string }[] }>(
        `${PLANNING_CENTER_API}/projects/${project.id}/research-snippets`,
      )
      setResearchSnippets(res.items || [])
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const toggleStarLayout = (lid: string) => {
    setStarredIds(prev => {
      const next = prev.includes(lid) ? prev.filter(x => x !== lid) : [...prev, lid]
      try { localStorage.setItem(STAR_STORAGE_KEY, JSON.stringify(next)) } catch { /* noop */ }
      return next
    })
  }

  // Group project outline by chapter
  const chapters = useMemo(() => {
    const map = new Map<string, PcSection[]>()
    for (const s of project.sections) {
      const arr = map.get(s.chapter) || []
      arr.push(s)
      map.set(s.chapter, arr)
    }
    return [...map.entries()]
  }, [project.sections])

  const filteredThemes = useMemo(() => {
    const q = themeSearch.trim().toLowerCase()
    return activePacks.filter(p => !q || p.name.toLowerCase().includes(q))
  }, [activePacks, themeSearch])

  const boundForCurrentPage = useMemo(() => {
    if (!currentSec) return elasticLayouts
    const matched = elasticLayouts.filter(l => (l.recommendedSections || []).includes(currentSec.code))
    return matched.length > 0 ? matched : elasticLayouts
  }, [elasticLayouts, currentSec])

  const displayedLayouts = useMemo(() => {
    if (layoutFilter === 'starred') {
      return elasticLayouts.filter(l => starredIds.includes(l.id))
    }
    return showAllCompositions ? elasticLayouts : boundForCurrentPage
  }, [layoutFilter, starredIds, showAllCompositions, elasticLayouts, boundForCurrentPage])

  // Resolve 3-Zone Chrome for any section (global header + background, skips cover)
  const resolveSectionChrome = (sec: PcSection, secTitle: string, seqNo: number): SlideChromeSpec | null => {
    if (sec.code === 'cover' || sec.layout_type === 'cover') return null
    if (!selectedBackground && !selectedHeader) return null
    return {
      apply: true,
      background: selectedBackground
        ? {
            presetKey: selectedBackground.preset_key || undefined,
            imageUrl: selectedBackground.mediaUrl || undefined,
            opacity: selectedBackground.config?.opacity ?? 1,
            veilOpacity: selectedBackground.config?.veilOpacity ?? 0,
            tintWithAccent: Boolean(selectedBackground.config?.tintWithAccent),
          }
        : null,
      header: selectedHeader
        ? {
            presetKey: selectedHeader.preset_key || undefined,
            previewUrl: selectedHeader.mediaUrl || undefined,
            colorMap: selectedHeader.config?.colorMap,
            heightPct: selectedHeader.config?.heightPct ?? 14,
            title: secTitle,
            chapter: sec.chapter,
            sectionNumber: String(seqNo).padStart(2, '0'),
          }
        : null,
    }
  }

  // Unified slide renderer (used by main 16:9 stage, filmstrip, overview wall, fullscreen presentation)
  const renderSectionPreview = (sec: PcSection, compact: boolean, interactive: boolean, indicator?: string) => {
    const isCur = sec.id === currentSec?.id
    const lay = resolveLayoutForSection(sec, isCur ? draftLayoutId : sec.layout_id)
    const cm = isCur ? draftContentModel : (sec.contentModel || {})
    const tbl = isCur ? draftTable : (sec.table || {})
    const secTitle = isCur ? draftTitle : sec.title
    const seqNo = Math.max(1, enabledSections.findIndex(s => s.id === sec.id) + 1)
    const chromeSpec = resolveSectionChrome(sec, secTitle, seqNo)
    const coverBullets = sec.code === 'cover'
      ? [cm.headline || '', cm.coverMeta || ''].filter(Boolean)
      : undefined

    return (
      <PptSlideSkeleton
        theme={activeTheme}
        chapter={sec.chapter}
        title={secTitle}
        subtitle={sec.guidance}
        layoutType={sec.layout_type}
        sectionCode={sec.code}
        smartSpec={lay?.smartSpec || null}
        smartContent={cm}
        layoutId={lay?.id}
        selectedBlockId={interactive && !compact ? selectedBlockId : null}
        selectedBlockIds={interactive && !compact ? selectedBlockIds : undefined}
        onSelectBlock={interactive && !compact ? handleSelectCanvasTarget : undefined}
        onEditingChange={interactive && !compact ? setIsEditingCanvasText : undefined}
        onIconClick={
          interactive && !compact && !project.archived
            ? targetKey => {
                setSelectedBlockIds([targetKey])
                setInspectorTab('content')
                setInspectorHidden(false)
                setRightIconQuery('')
              }
            : undefined
        }
        activeItemIndex={interactive && lay?.smartSpec ? openAccIdx : null}
        onItemClick={
          interactive && lay?.smartSpec
            ? idx => {
                setOpenAccIdx(idx)
                setInspectorTab('content')
                setInspectorHidden(false)
              }
            : undefined
        }
        onHeadlineClick={
          interactive && lay?.smartSpec
            ? () => {
                setInspectorTab('content')
                setInspectorHidden(false)
              }
            : undefined
        }
        onSmartHeadlineChange={
          interactive && lay?.smartSpec && !project.archived
            ? nextHeadline => mutateCm(prev => ({ ...prev, headline: nextHeadline }))
            : undefined
        }
        onSmartHeroChange={
          interactive && lay?.smartSpec && !project.archived
            ? patch => mutateCm(prev => ({ ...prev, ...patch }))
            : undefined
        }
        onSmartItemChange={
          interactive && lay?.smartSpec && !project.archived
            ? (idx, patch: Partial<SmartLayoutItem>) => {
                mutateCm(prev => {
                  const baseItems = prev.items && prev.items.length > 0
                    ? prev.items.map(x => ({ ...x }))
                    : (lay.smartSpec?.defaultContent?.items || []).map(x => ({ ...x }))
                  while (baseItems.length <= idx) baseItems.push({})
                  baseItems[idx] = { ...baseItems[idx], ...patch }
                  return { ...prev, items: baseItems }
                })
              }
            : undefined
        }
        onBoxOverrideChange={
          interactive && lay?.smartSpec?.root && !project.archived
            ? handleBoxOverrideChange
            : undefined
        }
        onSplitContinuation={
          interactive && lay?.smartSpec && !project.archived
            ? () => void handleSplitContinuation()
            : undefined
        }
        onHeaderTitleChange={
          interactive && !project.archived
            ? nextTitle => {
                setDraftTitle(nextTitle)
                scheduleSave()
              }
            : undefined
        }
        chrome={chromeSpec}
        imageOverrides={cm.images}
        onImageClick={interactive && !project.archived ? key => triggerPhotoUpload(key || 'photo') : undefined}
        onGraphicClick={interactive && !project.archived ? () => graphicUploadRef.current?.click() : undefined}
        readOnly={isArchived || !interactive}
        tableHeaders={tbl.headers}
        tableRows={tbl.rows}
        bullets={coverBullets}
        pageIndicator={indicator}
        deckTitle={cm.title || project.name}
        compact={compact}
      />
    )
  }

  // Materialize editable items array for right accordion
  const editableItems: SmartLayoutItem[] = useMemo(() => {
    if (draftContentModel.items && draftContentModel.items.length > 0) return draftContentModel.items
    return (boundLayout?.smartSpec?.defaultContent?.items || []).map(x => ({ ...x }))
  }, [draftContentModel.items, boundLayout])

  const patchItem = (idx: number, patch: Partial<SmartLayoutItem>) => {
    mutateCm(prev => {
      const arr = (prev.items && prev.items.length > 0
        ? prev.items
        : (boundLayout?.smartSpec?.defaultContent?.items || [])
      ).map(x => ({ ...x }))
      while (arr.length <= idx) arr.push({})
      arr[idx] = { ...arr[idx], ...patch }
      return { ...prev, items: arr }
    })
  }

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta
    if (target < 0 || target >= editableItems.length) return
    mutateCm(prev => {
      const arr = editableItems.map(x => ({ ...x }))
      ;[arr[idx], arr[target]] = [arr[target], arr[idx]]
      return { ...prev, items: arr }
    })
    setOpenAccIdx(target)
  }

  const addItem = () => {
    if (editableItems.length >= 6) return
    mutateCm(prev => ({
      ...prev,
      items: [...editableItems.map(x => ({ ...x })), { title: `新模块 ${editableItems.length + 1}`, metric: '', desc: '' }],
    }))
    setOpenAccIdx(editableItems.length)
  }

  const removeItem = (idx: number) => {
    if (editableItems.length <= 1) return
    mutateCm(prev => ({
      ...prev,
      items: editableItems.filter((_, i) => i !== idx).map(x => ({ ...x })),
    }))
    setOpenAccIdx(Math.max(0, idx - 1))
  }

  const applyPastedTable = () => {
    const lines = tablePasteText.trim().split(/\r?\n/).filter(Boolean)
    if (!lines.length) return
    const parsed = lines.map(l => l.split(/\t|,/).map(c => c.trim()))
    const headers = parsed[0]
    const rows = parsed.slice(1)
    setDraftTable({ headers, rows })
    setShowTablePaste(false)
    setTablePasteText('')
    scheduleSave()
  }

  const pageIndicatorStr = currentEnabledIdx >= 0 ? `${currentEnabledIdx + 1} / ${enabledSections.length}` : `— / ${enabledSections.length}`
  const primaryHex = cleanHexColor(activeTheme.accentPrimary, '#2B60FF')
  const selectedFocusLabel = useMemo(() => {
    if (!selectedTarget || !selectedBlock) return ''
    const baseName =
      selectedBlock.label ||
      SMART_BOX_TYPE_LABELS[selectedBlock.type as keyof typeof SMART_BOX_TYPE_LABELS] ||
      SMART_BLOCK_CATALOG.find(d => d.type === selectedBlock.type)?.label ||
      selectedBlock.type
    if (selectedTarget.part === 'icon') {
      if (selectedBlock.type === 'group' || selectedBlock.type === 'split-bar') return `${baseName} · 矢量图标`
      return `${baseName} · 第 ${(selectedTarget.itemIdx ?? 0) + 1} 项矢量图标`
    }
    if (selectedTarget.level === 'block') return baseName
    if (selectedBlock.type === 'group' || selectedBlock.type === 'split-bar') {
      return `${baseName} · ${selectedTarget.part ? SUB_PART_LABELS[selectedTarget.part] : '内容'}`
    }
    const idx = (selectedTarget.itemIdx ?? 0) + 1
    if (selectedTarget.level === 'item') return `${baseName} · 卡片 ${idx}`
    return `${baseName} · 卡片 ${idx} · ${selectedTarget.part ? SUB_PART_LABELS[selectedTarget.part] : '元素'}`
  }, [selectedTarget, selectedBlock])

  const hasSelectedReset = useMemo(
    () => selectedBlockIds.some(k => Boolean(draftContentModel.blockSkins?.[k])),
    [selectedBlockIds, draftContentModel.blockSkins],
  )

  const isFocusedInspector = Boolean(selectedTarget && selectedBlock && !isCoverSection)

  return (
    <div className={`pc-studio ${fullscreenEdit ? 'is-fullscreen' : ''}`} aria-label="企划演示工作室">
      {/* ==================== 1. 顶部全局导航栏 ==================== */}
      <header className="pc-studio-topbar">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-2 text-xs"
            onClick={async () => {
              if (dirtyRef.current) await flushSave()
              onBack()
            }}
          >
            <ArrowLeft className="size-3.5" />
            返回
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0 text-muted-foreground"
            title={treeHidden ? '展开目录树' : '收起目录树'}
            aria-label={treeHidden ? '展开目录树' : '收起目录树'}
            onClick={() => setTreeHidden(v => !v)}
          >
            {treeHidden ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          </Button>
          <span className="h-4 w-px bg-border" />
          <h1 className="max-w-52 truncate text-sm font-bold">{project.name}</h1>
          <SaveStatusPill state={saveState} lastSavedAt={lastSavedAt} />
          {!isArchived ? (
            <div className="flex items-center gap-0.5 pl-1">
              <button
                type="button"
                className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                disabled={undoCmStack.length === 0}
                title="撤销 (Cmd/Ctrl+Z)"
                aria-label="撤销"
                onClick={handleUndoCm}
              >
                <Undo2 className="size-3.5" />
              </button>
              <button
                type="button"
                className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                disabled={redoCmStack.length === 0}
                title="重做 (Cmd/Ctrl+Shift+Z)"
                aria-label="重做"
                onClick={handleRedoCm}
              >
                <Redo2 className="size-3.5" />
              </button>
            </div>
          ) : null}
        </div>

        {/* 中央：全稿外观选择器（配色主题 / 顶部页眉 / 页面背景） */}
        <div className="relative" ref={themePopRef}>
          <button
            type="button"
            className="pc-theme-trigger"
            aria-label="选择整体 PPT 风格主题色"
            onClick={() => setThemePopoverOpen(v => !v)}
          >
            <span className="flex items-center -space-x-1">
              <span className="size-3.5 rounded-full border border-white shadow-2xs" style={{ backgroundColor: primaryHex }} />
              <span className="size-3.5 rounded-full border border-white shadow-2xs" style={{ backgroundColor: cleanHexColor(activeTheme.accentSecondary, '#0EA5E9') }} />
            </span>
            <span className="max-w-36 truncate">{activePack?.name || '现代商务深蓝'}</span>
            {selectedHeader ? <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">页眉</span> : null}
            {selectedBackground ? <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">底图</span> : null}
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>

          {themePopoverOpen ? (
            <div className="pc-theme-popover" role="dialog" aria-label="整体 PPT 风格主题色板">
              <div className="pc-pop-head">
                <div className="pc-seg-group flex-1">
                  {([
                    ['theme', '配色主题'],
                    ['header', '全稿页眉'],
                    ['background', '全稿背景'],
                  ] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      className={`pc-seg-btn ${appearanceTab === k ? 'is-active' : ''}`}
                      onClick={() => setAppearanceTab(k)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setThemePopoverOpen(false)}>
                  完成
                </Button>
              </div>

              {appearanceTab === 'theme' ? (
                <>
                  <div className="relative px-3 pt-2">
                    <Search className="pointer-events-none absolute top-1/2 left-5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="h-7 pl-7 text-xs"
                      placeholder="筛选配色主题…"
                      value={themeSearch}
                      onChange={e => setThemeSearch(e.target.value)}
                    />
                  </div>
                  <div className="pc-pop-grid">
                    {filteredThemes.map(pk => {
                      const isSel = pk.id === project.theme_pack_id
                      return (
                        <button
                          key={pk.id}
                          type="button"
                          className={`pc-theme-card ${isSel ? 'is-active' : ''}`}
                          onClick={() => void switchGlobalAppearance({ themePackId: pk.id }, `已切换全稿主题配色为「${pk.name}」。`)}
                        >
                          <div className="mb-1.5 flex items-center gap-1.5">
                            <span className="h-5 flex-1 rounded" style={{ backgroundColor: cleanHexColor(pk.theme.accentPrimary, '#2B60FF') }} />
                            <span className="h-5 w-6 rounded" style={{ backgroundColor: cleanHexColor(pk.theme.accentSecondary, '#0EA5E9') }} />
                            <span className="h-5 w-6 rounded" style={{ backgroundColor: cleanHexColor(pk.theme.tableHeaderBg, '#0F172A') }} />
                          </div>
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span className="truncate">{pk.name}</span>
                            {isSel ? <span className="text-primary">✓</span> : null}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </>
              ) : appearanceTab === 'header' ? (
                <div className="pc-pop-grid">
                  <button
                    type="button"
                    className={`pc-theme-card ${!(project.header_id || '') ? 'is-active' : ''}`}
                    onClick={() => void switchGlobalAppearance({ headerId: '' }, '已切回默认极简顶栏页眉。')}
                  >
                    <div className="mb-1.5 flex aspect-video w-full items-center justify-center rounded border border-dashed bg-background text-[11px] text-muted-foreground">
                      默认极简页眉
                    </div>
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span>默认极简页眉</span>
                      {!(project.header_id || '') ? <span className="text-primary">✓</span> : null}
                    </div>
                  </button>
                  {activeHeaders.map(hdr => {
                    const isSel = hdr.id === (project.header_id || '')
                    return (
                      <button
                        key={hdr.id}
                        type="button"
                        className={`pc-theme-card ${isSel ? 'is-active' : ''}`}
                        onClick={() => void switchGlobalAppearance({ headerId: hdr.id }, `已应用全稿顶部页眉「${hdr.name}」。`)}
                      >
                        <div className="relative mb-1.5 aspect-video w-full overflow-hidden rounded border bg-white" style={{ containerType: 'inline-size' }}>
                          <SlideChromeHeaderLayer
                            theme={activeTheme}
                            header={{ presetKey: hdr.preset_key || undefined, previewUrl: hdr.mediaUrl || undefined, title: '页面标题', sectionNumber: '01' }}
                            compact
                          />
                        </div>
                        <div className="flex items-center justify-between text-xs font-bold">
                          <span className="truncate">{hdr.name}</span>
                          {isSel ? <span className="text-primary">✓</span> : null}
                        </div>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="pc-pop-grid">
                  <button
                    type="button"
                    className={`pc-theme-card ${!(project.background_id || '') ? 'is-active' : ''}`}
                    onClick={() => void switchGlobalAppearance({ backgroundId: '' }, '已恢复纯净画布背景。')}
                  >
                    <div className="mb-1.5 flex aspect-video w-full items-center justify-center rounded border border-dashed bg-white text-[11px] text-muted-foreground">
                      纯净白底
                    </div>
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span>默认纯净背景</span>
                      {!(project.background_id || '') ? <span className="text-primary">✓</span> : null}
                    </div>
                  </button>
                  {activeBackgrounds.map(bg => {
                    const isSel = bg.id === (project.background_id || '')
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        className={`pc-theme-card ${isSel ? 'is-active' : ''}`}
                        onClick={() => void switchGlobalAppearance({ backgroundId: bg.id }, `已切换全稿背景为「${bg.name}」。`)}
                      >
                        <div className="relative mb-1.5 aspect-video w-full overflow-hidden rounded border bg-white" style={{ containerType: 'inline-size' }}>
                          <SlideChromeBackgroundLayer
                            theme={activeTheme}
                            background={{
                              presetKey: bg.preset_key || undefined,
                              imageUrl: bg.mediaUrl || undefined,
                              opacity: bg.config?.opacity ?? 1,
                              veilOpacity: bg.config?.veilOpacity ?? 0,
                              tintWithAccent: Boolean(bg.config?.tintWithAccent),
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-xs font-bold">
                          <span className="truncate">{bg.name}</span>
                          {isSel ? <span className="text-primary">✓</span> : null}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* 右侧：WPS 留档、全屏编辑、面板显隐、导出原生 .pptx */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setExportsModalOpen(true)}>
            <History className="size-3.5" />
            导出与 WPS 终版 ({project.exports.length})
          </Button>
          <Button
            size="sm"
            variant={fullscreenEdit ? 'secondary' : 'outline'}
            className="h-8 text-xs"
            aria-label={fullscreenEdit ? '退出全屏编辑' : '全屏编辑'}
            onClick={toggleFullscreenEdit}
          >
            {fullscreenEdit ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            {fullscreenEdit ? '退出全屏' : '全屏编辑'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0 text-muted-foreground"
            title={inspectorHidden ? '展开右侧面板' : '收起右侧面板'}
            onClick={() => setInspectorHidden(v => !v)}
          >
            {inspectorHidden ? <PanelRightOpen className="size-4" /> : <PanelRightClose className="size-4" />}
          </Button>
          <Button size="sm" className="h-8 text-xs" disabled={exporting} onClick={() => void handleExportPptx()}>
            <Download className="size-3.5" />
            {exporting ? '导出中…' : '导出原生 .pptx'}
          </Button>
        </div>
      </header>

      {/* 极简单行悬浮格式工具条（点击矢量图标时由右侧栏呈现 42 套图标库，此处不遮挡） */}
      {!isArchived && !isCoverSection && !overviewMode && !isEditingCanvasText && selectedBlock && selectedBlock.type !== 'table' && selectedTarget?.part !== 'icon' ? (
        <PptFloatingToolbar
          anchorRect={floatingAnchor}
          selectionKey={selectedBlockId || ''}
          selectedCount={selectedBlockIds.length}
          skin={selectedBlockEffectiveSkin}
          theme={activeTheme}
          canAddCard={canAddFloatingCard}
          canDeleteCard={canDeleteFloatingCard}
          hasReset={hasSelectedReset}
          onPatchSkin={handlePatchPageBlockSkin}
          onAddCard={handleAddFloatingCard}
          onDeleteCard={handleDeleteFloatingCard}
          onResetSkin={handleResetPageBlockSkin}
        />
      ) : null}

      {/* 元素右键快捷菜单 */}
      <PptContextMenu
        menu={ctxMenu}
        canSelectParent={Boolean(selectedTarget && selectedTarget.level !== 'block')}
        canAddCard={canAddFloatingCard}
        canDeleteCard={canDeleteFloatingCard}
        hasReset={hasSelectedReset}
        onSelectParent={handleSelectParentTarget}
        onAddCard={handleAddFloatingCard}
        onDeleteCard={handleDeleteFloatingCard}
        onResetSkin={handleResetPageBlockSkin}
        onClose={() => setCtxMenu(null)}
      />

      {/* 悬停边界透视浮标 */}
      {hoverTag && !ctxMenu && !themePopoverOpen ? (
        <div className="pc-hover-tag" style={{ left: hoverTag.left, top: hoverTag.top }}>
          {hoverTag.label}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="flex items-center justify-between border-b border-destructive/40 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
          <span>{error}</span>
          <button type="button" className="underline" onClick={() => setError('')}>关闭</button>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="flex items-center justify-between border-b bg-primary/8 px-4 py-1.5 text-xs text-foreground">
          <span>{notice}</span>
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setNotice('')}>✕</button>
        </div>
      ) : null}

      {/* 隐藏文件上传控件（项目实拍配图 & 项目专属矢量图 SVG/PNG） */}
      <input
        ref={photoUploadRef}
        type="file"
        accept=".png,.jpg,.jpeg"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void handleUploadSectionMedia(photoUploadKeyRef.current || 'photo', f)
        }}
      />
      <input
        ref={graphicUploadRef}
        type="file"
        accept=".svg,.png,.jpg,.jpeg"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void handleUploadSectionMedia('graphic', f)
        }}
      />

      {/* ==================== 3. 主体三栏工作区 ==================== */}
      <div className={`pc-studio-body ${treeHidden ? 'is-tree-hidden' : ''} ${inspectorHidden ? 'is-inspector-hidden' : ''}`}>
        {/* 左栏：6 大章企划目录树 */}
        <aside className="pc-tree-col" aria-label="企划目录">
          <div className="pc-tree-head">
            <span className="text-xs font-bold text-muted-foreground">
              目录 <span className="font-normal">{enabledSections.length}/{project.sections.length}</span>
            </span>
            {!project.archived ? (
              <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => setAddSectionOpen(true)}>
                <Plus className="size-3.5" />
                加页
              </Button>
            ) : null}
          </div>
          <div className="pc-tree-scroll">
            {chapters.map(([chName, secs]) => {
              const isCollapsed = Boolean(collapsedCh[chName])
              const enCnt = secs.filter(s => s.enabled).length
              return (
                <div key={chName} className="pc-t-branch">
                  <div
                    className="pc-t-parent"
                    onClick={() => setCollapsedCh(prev => ({ ...prev, [chName]: !prev[chName] }))}
                  >
                    <ChevronDown className={`size-3 text-muted-foreground transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                    <span className="min-w-0 flex-1 truncate">{chName}</span>
                    <span className="text-[10.5px] text-muted-foreground">{enCnt}/{secs.length}</span>
                  </div>
                  {!isCollapsed ? (
                    <div className="pc-t-children">
                      {secs.map(sec => (
                        <div
                          key={sec.id}
                          className={`pc-t-leaf ${sec.id === currentSec?.id ? 'is-active' : ''} ${!sec.enabled ? 'is-disabled' : ''}`}
                          onClick={() => void selectSection(sec.id)}
                        >
                          <Checkbox
                            checked={sec.enabled}
                            disabled={isArchived}
                            onClick={e => e.stopPropagation()}
                            onCheckedChange={() => void toggleSectionEnabled(sec)}
                          />
                          <span className="pc-t-leaf-title" title={sec.title}>{sec.title}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </aside>

        {/* 中栏：16:9 实时舞台 + 翻页胶片 */}
        <main className={`pc-stage-col ${filmstripOpen && !overviewMode ? 'has-filmstrip' : ''}`} onClick={() => setSelectedBlockId(null)}>
          <div className={`pc-stage-viewport ${overviewMode ? 'is-overview' : ''}`}>
            {overviewMode ? (
              <div className="pc-overview-grid">
                {enabledSections.map((sec, idx) => (
                  <div
                    key={sec.id}
                    className={`pc-overview-card ${sec.id === currentSec?.id ? 'is-active' : ''}`}
                    onClick={() => {
                      void selectSection(sec.id)
                      setOverviewMode(false)
                    }}
                  >
                    {renderSectionPreview(sec, true, false, `${idx + 1}/${enabledSections.length}`)}
                    <div className="mt-1.5 flex items-center justify-between text-xs font-semibold">
                      <span className="truncate">{String(idx + 1).padStart(2, '0')} · {sec.title}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : currentSec ? (
              <div
                ref={stageWrapRef}
                className="pc-stage-slide-wrap"
                onClick={e => e.stopPropagation()}
                onMouseOver={handleStageMouseOver}
                onMouseLeave={clearHoverEl}
                onContextMenu={handleStageContextMenu}
              >
                {renderSectionPreview(currentSec, false, true, pageIndicatorStr)}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">请在左侧目录选择一个页面。</p>
            )}
          </div>

          <div className="pc-floating-dock" role="toolbar" aria-label="幻灯片翻页与预览控制">
            <button
              type="button"
              className="pc-dock-btn"
              disabled={enabledSections.length <= 1 || currentEnabledIdx <= 0}
              onClick={() => stepSlide(-1)}
            >
              <ChevronLeft className="size-3.5" />
              上一页
            </button>
            <span className="pc-dock-counter">{pageIndicatorStr}</span>
            <button
              type="button"
              className="pc-dock-btn"
              disabled={enabledSections.length <= 1 || (currentEnabledIdx >= 0 && currentEnabledIdx >= enabledSections.length - 1)}
              onClick={() => stepSlide(1)}
            >
              下一页
              <ChevronRight className="size-3.5" />
            </button>
            <span className="pc-dock-sep" />
            <button
              type="button"
              className={`pc-dock-btn ${filmstripOpen && !overviewMode ? 'is-active' : ''}`}
              onClick={() => { setFilmstripOpen(v => !v); if (overviewMode) setOverviewMode(false) }}
            >
              缩略图
            </button>
            <button
              type="button"
              className={`pc-dock-btn ${overviewMode ? 'is-active' : ''}`}
              onClick={() => setOverviewMode(v => !v)}
            >
              <LayoutGrid className="size-3.5" />
              总览
            </button>
            <button
              type="button"
              className={`pc-dock-btn ${fullscreenEdit ? 'is-active' : ''}`}
              onClick={toggleFullscreenEdit}
            >
              {fullscreenEdit ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              {fullscreenEdit ? '退出全屏' : '全屏编辑'}
            </button>
            <button
              type="button"
              className="pc-dock-btn"
              disabled={enabledSections.length === 0}
              onClick={() => setPresentMode(true)}
            >
              <Play className="size-3" />
              放映
            </button>
          </div>

          {filmstripOpen && !overviewMode ? (
            <div className="pc-filmstrip" aria-label="全稿缩略图胶片条">
              {enabledSections.map((sec, idx) => (
                <div
                  key={sec.id}
                  className={`pc-film-item ${sec.id === currentSec?.id ? 'is-active' : ''}`}
                  onClick={() => void selectSection(sec.id)}
                >
                  <div className="pc-film-thumb">
                    {renderSectionPreview(sec, true, false, `${idx + 1}/${enabledSections.length}`)}
                  </div>
                  <div className="pc-film-cap">{String(idx + 1).padStart(2, '0')} {sec.title}</div>
                </div>
              ))}
            </div>
          ) : null}
        </main>

        {/* 右栏：个性化「内容」与无损「版面」 */}
        <aside className="pc-inspector-col" aria-label="页面内容与版面面板">
          <div className="pc-inspector-head">
            <div className="pc-seg-group" role="tablist" aria-label="编辑与版面切换">
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'content'}
                className={`pc-seg-btn ${inspectorTab === 'content' ? 'is-active' : ''}`}
                onClick={() => setInspectorTab('content')}
              >
                内容
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'layout'}
                className={`pc-seg-btn ${inspectorTab === 'layout' ? 'is-active' : ''}`}
                onClick={() => setInspectorTab('layout')}
              >
                版面
              </button>
            </div>
          </div>

          <div className="pc-inspector-scroll">
            {currentSec && inspectorTab === 'content' ? (
              <div className="flex flex-col gap-3">
                {/* 选中画布元素时的聚焦提示栏（一键回到整页） */}
                {isFocusedInspector ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/6 px-2.5 py-2" aria-label="当前聚焦元素栏">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold text-primary/80">当前聚焦</div>
                      <div className="truncate text-xs font-bold text-foreground">{selectedFocusLabel}</div>
                    </div>
                    <button
                      type="button"
                      className="shrink-0 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:border-primary hover:text-primary"
                      onClick={() => setSelectedBlockIds([])}
                    >
                      查看整页
                    </button>
                  </div>
                ) : (
                  /* 页面标题 + 锁/复制/删页（未聚焦单盒时显示） */
                  <div className="pc-flat-group">
                    <div className="pc-flat-label">
                      <span>页面标题</span>
                      {!project.archived ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className={`rounded p-0.5 ${draftLayoutLocked ? 'text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                            title={draftLayoutLocked ? '已锁定构图（点击解锁）' : '锁定本页构图'}
                            onClick={() => {
                              const next = !draftLayoutLocked
                              setDraftLayoutLocked(next)
                              void flushSave({ layoutLocked: next })
                            }}
                          >
                            {draftLayoutLocked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
                          </button>
                          <button
                            type="button"
                            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                            title="复制本页"
                            onClick={() => void handleDuplicateOrDelete('duplicate', currentSec.id)}
                          >
                            <Copy className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            className="rounded p-0.5 text-destructive/80 hover:bg-destructive/10"
                            title="删除本页"
                            onClick={() => void handleDuplicateOrDelete('delete', currentSec.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <Input
                      className="h-8 text-xs font-semibold"
                      disabled={isArchived}
                      value={draftTitle}
                      onChange={e => {
                        setDraftTitle(e.target.value)
                        scheduleSave()
                      }}
                    />
                  </div>
                )}

                {isFocusedInspector && selectedTarget?.part === 'icon' ? (
                  /* 识别到点击目标是矢量图标：右侧栏直接呈现 42 套企划矢量图标库 */
                  <div
                    role="region"
                    aria-label="42 套企划矢量图标库"
                    className="flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-card p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Shapes className="size-3.5 text-primary" />
                        企划矢量图标库（{BUSINESS_ICONS.length} 套）
                      </span>
                      {currentSelectedIconId && !project.archived ? (
                        <button
                          type="button"
                          className="text-[11px] font-medium text-muted-foreground hover:text-destructive"
                          onClick={() => handleSelectTopIcon('')}
                        >
                          恢复原图标
                        </button>
                      ) : null}
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      点击任意图标即可即时替换并自动跟随当前主题配色。
                    </p>
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        aria-label="搜索矢量图标"
                        className="h-8 pl-8 text-xs"
                        placeholder="搜索图标（如：安全、火箭、图表、团队）…"
                        value={rightIconQuery}
                        onChange={e => setRightIconQuery(e.target.value)}
                      />
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {filteredRightIcons.map(ic => {
                        const act = currentSelectedIconId === ic.id
                        return (
                          <button
                            key={ic.id}
                            type="button"
                            title={ic.label}
                            aria-label={`选择图标：${ic.label}`}
                            disabled={isArchived}
                            className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 transition hover:scale-[1.03] ${
                              act
                                ? 'border-primary bg-primary/12 ring-1 ring-primary/40'
                                : 'border-border/60 bg-background hover:border-primary/50 hover:bg-muted/50'
                            }`}
                            onClick={() => handleSelectTopIcon(ic.id)}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke={primaryHex}
                              strokeWidth={1.9}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="size-4"
                              dangerouslySetInnerHTML={{ __html: ic.paths }}
                            />
                            <span className="max-w-full truncate text-[9.5px] text-muted-foreground">{ic.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : isCoverSection ? (
                  /* 封面页极简 3 项表单 */
                  <div className="flex flex-col gap-3">
                    <div className="pc-flat-group">
                      <div className="pc-flat-label"><span>汇报大标题</span></div>
                      <Input
                        className="h-8 text-xs"
                        disabled={isArchived}
                        value={draftContentModel.title ?? project.name}
                        onChange={e => mutateCm(prev => ({ ...prev, title: e.target.value }))}
                      />
                    </div>
                    <div className="pc-flat-group">
                      <div className="pc-flat-label"><span>副标题 / 核心定位</span></div>
                      <textarea
                        rows={3}
                        className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
                        disabled={isArchived}
                        placeholder="一句话概括本次企划的核心目标与价值亮点…"
                        value={draftContentModel.headline || ''}
                        onChange={e => mutateCm(prev => ({ ...prev, headline: e.target.value }))}
                      />
                    </div>
                    <div className="pc-flat-group">
                      <div className="pc-flat-label"><span>汇报部门与日期</span></div>
                      <Input
                        className="h-8 text-xs"
                        disabled={isArchived}
                        placeholder="例如：产品企划中心 · 2026年11月"
                        value={draftContentModel.coverMeta || ''}
                        onChange={e => mutateCm(prev => ({ ...prev, coverMeta: e.target.value }))}
                      />
                    </div>
                  </div>
                ) : isBoxLayout ? (
                  /* 1:1 嵌套弹性树版式（smart-box-v4）：选中盒子时只呈现该盒/单卡元素，未选中时展示整页 */
                  (() => {
                    const focusedNodes: SmartBoxNode[] =
                      isFocusedInspector && selectedBlock?.boxNode
                        ? selectedBlock.boxNode.type === 'group'
                          ? collectBoxNodes(selectedBlock.boxNode).filter(n => n.type !== 'vstack' && n.type !== 'hstack' && n.type !== 'group')
                          : [selectedBlock.boxNode]
                        : boundBoxNodes
                    const focusedGroupNode = isFocusedInspector && selectedBlock?.boxNode?.type === 'group' ? selectedBlock.boxNode : null
                    return (
                      <div className="flex flex-col gap-2.5">
                        {focusedGroupNode && !project.archived ? (
                          <div className="flex items-center justify-between rounded-lg border bg-card px-2.5 py-2">
                            <span className="text-xs font-semibold text-foreground">
                              容器标题：{focusedGroupNode.title || focusedGroupNode.label || '分组'}
                            </span>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/8 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/15"
                              onClick={() => {
                                setSelectedBlockIds([`sub:${focusedGroupNode.id}:0:icon`])
                                setRightIconQuery('')
                              }}
                            >
                              <Shapes className="size-3" />
                              换图标
                            </button>
                          </div>
                        ) : null}

                        {focusedNodes.map(node => {
                          const ov = draftContentModel.blocks?.[node.id] || {}
                          const zoneLabel = node.label || node.title || SMART_BOX_TYPE_LABELS[node.type]
                          const isSel = selectedTarget?.blockId === node.id
                          const focusedItemIdx =
                            isFocusedInspector &&
                            selectedTarget?.blockId === node.id &&
                            (selectedTarget.level === 'item' || selectedTarget.level === 'sub') &&
                            selectedTarget.itemIdx !== undefined
                              ? selectedTarget.itemIdx
                              : null

                          if (node.type === 'split-bar' || node.type === 'banner') {
                            const val = ov.text ?? (node.semanticRole === 'summary' && draftContentModel.headline ? draftContentModel.headline : node.text) ?? ''
                            return (
                              <div
                                key={node.id}
                                className={`pc-flat-group rounded-lg border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'bg-card'}`}
                                onClick={() => setSelectedBlockId(node.id)}
                              >
                                <div className="pc-flat-label">
                                  <span className="font-semibold text-foreground">{zoneLabel}</span>
                                  {node.type === 'split-bar' && !project.archived ? (
                                    <button
                                      type="button"
                                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline"
                                      onClick={e => {
                                        e.stopPropagation()
                                        setSelectedBlockIds([`sub:${node.id}:0:icon`])
                                        setRightIconQuery('')
                                      }}
                                    >
                                      <Shapes className="size-3" />
                                      换图标
                                    </button>
                                  ) : null}
                                </div>
                                <textarea
                                  rows={3}
                                  className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-relaxed"
                                  disabled={isArchived}
                                  value={val}
                                  onChange={e => handleBoxOverrideChange(node.id, { text: e.target.value })}
                                />
                              </div>
                            )
                          }

                          if (node.type === 'tier-cards' || node.type === 'stage-flow' || node.type === 'icon-list') {
                            const curItems: SmartBoxItem[] = ov.items ?? (node.semanticRole === 'primary-list' && draftContentModel.items && draftContentModel.items.length > 0 ? draftContentModel.items : node.items) ?? []
                            const visibleEntries =
                              focusedItemIdx !== null && curItems[focusedItemIdx]
                                ? [{ it: curItems[focusedItemIdx], idx: focusedItemIdx }]
                                : curItems.map((it, idx) => ({ it, idx }))
                            return (
                              <div
                                key={node.id}
                                className={`pc-flat-group rounded-lg border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'bg-card'}`}
                                onClick={() => { if (focusedItemIdx === null) setSelectedBlockId(node.id) }}
                              >
                                <div className="pc-flat-label">
                                  <span className="font-semibold text-foreground">
                                    {focusedItemIdx !== null ? `${zoneLabel} · 第 ${focusedItemIdx + 1} 项` : `${zoneLabel} (${curItems.length})`}
                                  </span>
                                  {focusedItemIdx !== null ? (
                                    <button
                                      type="button"
                                      className="text-[11px] font-semibold text-primary hover:underline"
                                      onClick={e => {
                                        e.stopPropagation()
                                        setSelectedBlockId(node.id)
                                      }}
                                    >
                                      本组全部 ({curItems.length})
                                    </button>
                                  ) : !project.archived && curItems.length < 8 ? (
                                    <button
                                      type="button"
                                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline"
                                      onClick={e => {
                                        e.stopPropagation()
                                        const tpl = curItems[curItems.length - 1]
                                        const nextItem: SmartBoxItem = tpl
                                          ? { ...tpl, badge: tpl.badge ? '新增档位' : undefined, title: `新增项 ${curItems.length + 1}` }
                                          : { title: `新增项 ${curItems.length + 1}`, desc: '' }
                                        handleBoxOverrideChange(node.id, { items: [...curItems.map(x => ({ ...x })), nextItem] })
                                      }}
                                    >
                                      <Plus className="size-3" />
                                      加一张
                                    </button>
                                  ) : null}
                                </div>
                                <div className="flex flex-col gap-1.5">
                                  {visibleEntries.map(({ it, idx }) => {
                                    const cardImgKey = `card:${node.id}:${idx}`
                                    const cardImg = draftContentModel.images?.[cardImgKey]
                                    return (
                                      <div key={idx} className="flex flex-col gap-1.5 rounded-md border bg-muted/20 p-2">
                                        <div className="flex items-center justify-between gap-1">
                                          <span className="text-[11px] font-semibold text-muted-foreground">
                                            {it.badge || it.title || `第 ${idx + 1} 项`}
                                          </span>
                                          <div className="flex items-center gap-1">
                                            {node.type === 'icon-list' && !project.archived ? (
                                              <button
                                                type="button"
                                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/10"
                                                onClick={e => {
                                                  e.stopPropagation()
                                                  setSelectedBlockIds([`sub:${node.id}:${idx}:icon`])
                                                  setRightIconQuery('')
                                                }}
                                              >
                                                <Shapes className="size-3" />
                                                换图标
                                              </button>
                                            ) : null}
                                            {node.type === 'tier-cards' && !project.archived ? (
                                              <button
                                                type="button"
                                                className="rounded px-1.5 py-0.5 text-[10.5px] text-primary hover:bg-primary/10"
                                                title="上传本卡产品小图"
                                                onClick={e => {
                                                  e.stopPropagation()
                                                  triggerPhotoUpload(cardImgKey)
                                                }}
                                              >
                                                {cardImg ? '换小图' : '+ 小图'}
                                              </button>
                                            ) : null}
                                            {!project.archived && curItems.length > 1 ? (
                                              <button
                                                type="button"
                                                aria-label={`删除 ${zoneLabel} 第 ${idx + 1} 项`}
                                                className="rounded p-0.5 text-destructive/80 hover:bg-destructive/10"
                                                title="删除此卡（其余卡片自动等宽拉伸）"
                                                onClick={e => {
                                                  e.stopPropagation()
                                                  handleBoxOverrideChange(node.id, { items: curItems.filter((_, i) => i !== idx).map(x => ({ ...x })) })
                                                  if (focusedItemIdx === idx) setSelectedBlockIds([])
                                                }}
                                              >
                                                <Trash2 className="size-3" />
                                              </button>
                                            ) : null}
                                          </div>
                                        </div>
                                        {node.type === 'tier-cards' && it.badge !== undefined ? (
                                          <Input
                                            className="h-7 text-[11px]"
                                            disabled={isArchived}
                                            placeholder="角标（如 低端款）"
                                            value={it.badge || ''}
                                            onChange={e => {
                                              const next = curItems.map((x, i) => (i === idx ? { ...x, badge: e.target.value } : { ...x }))
                                              handleBoxOverrideChange(node.id, { items: next })
                                            }}
                                          />
                                        ) : null}
                                        <Input
                                          className="h-7 text-xs font-medium"
                                          disabled={isArchived}
                                          placeholder="标题 / 要点"
                                          value={it.title || ''}
                                          onChange={e => {
                                            const next = curItems.map((x, i) => (i === idx ? { ...x, title: e.target.value } : { ...x }))
                                            handleBoxOverrideChange(node.id, { items: next })
                                          }}
                                        />
                                        {node.type !== 'icon-list' ? (
                                          <textarea
                                            rows={3}
                                            className="w-full rounded border bg-background px-2 py-1 text-[11px]"
                                            disabled={isArchived}
                                            placeholder="核心规格或分条要点（换行分隔）"
                                            value={it.desc || ''}
                                            onChange={e => {
                                              const next = curItems.map((x, i) => (i === idx ? { ...x, desc: e.target.value } : { ...x }))
                                              handleBoxOverrideChange(node.id, { items: next })
                                            }}
                                          />
                                        ) : null}
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )
                          }

                          if (node.type === 'tag-bar') {
                            const curTags = ov.tags ?? node.tags ?? []
                            const visibleTags =
                              focusedItemIdx !== null && curTags[focusedItemIdx] !== undefined
                                ? [{ tg: curTags[focusedItemIdx], idx: focusedItemIdx }]
                                : curTags.map((tg, idx) => ({ tg, idx }))
                            return (
                              <div
                                key={node.id}
                                className={`pc-flat-group rounded-lg border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'bg-card'}`}
                                onClick={() => { if (focusedItemIdx === null) setSelectedBlockId(node.id) }}
                              >
                                <div className="pc-flat-label">
                                  <span className="font-semibold text-foreground">
                                    {focusedItemIdx !== null ? `${zoneLabel} · 标签 ${focusedItemIdx + 1}` : `${zoneLabel} (${curTags.length})`}
                                  </span>
                                  {focusedItemIdx !== null ? (
                                    <button
                                      type="button"
                                      className="text-[11px] font-semibold text-primary hover:underline"
                                      onClick={e => { e.stopPropagation(); setSelectedBlockId(node.id) }}
                                    >
                                      全部标签 ({curTags.length})
                                    </button>
                                  ) : !project.archived ? (
                                    <button
                                      type="button"
                                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline"
                                      onClick={e => {
                                        e.stopPropagation()
                                        handleBoxOverrideChange(node.id, { tags: [...curTags, '新增场景'] })
                                      }}
                                    >
                                      <Plus className="size-3" />
                                      加标签
                                    </button>
                                  ) : null}
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {visibleTags.map(({ tg, idx }) => (
                                    <div key={idx} className="flex items-center gap-1 rounded border bg-background px-2 py-1">
                                      <input
                                        className={`${focusedItemIdx !== null ? 'w-36' : 'w-20'} bg-transparent text-xs outline-none`}
                                        disabled={isArchived}
                                        value={tg}
                                        onChange={e => {
                                          const next = curTags.map((x, i) => (i === idx ? e.target.value : x))
                                          handleBoxOverrideChange(node.id, { tags: next })
                                        }}
                                      />
                                      {!project.archived && curTags.length > 1 ? (
                                        <button
                                          type="button"
                                          className="text-muted-foreground hover:text-destructive"
                                          onClick={() => {
                                            handleBoxOverrideChange(node.id, { tags: curTags.filter((_, i) => i !== idx) })
                                            if (focusedItemIdx === idx) setSelectedBlockIds([])
                                          }}
                                        >
                                          ×
                                        </button>
                                      ) : null}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )
                          }

                          if (node.type === 'photo') {
                            const photoKey = node.id === 'b_photo' ? 'photo' : `photo:${node.id}`
                            const photoImg = draftContentModel.images?.[photoKey] || draftContentModel.images?.photo
                            return (
                              <div key={node.id} className="pc-flat-group rounded-lg border bg-card p-2.5">
                                <div className="pc-flat-label"><span className="font-semibold">{zoneLabel}</span></div>
                                <div className="flex items-center gap-1.5">
                                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={isArchived} onClick={() => triggerPhotoUpload(photoKey)}>
                                    <ImagePlus className="size-3.5" />
                                    {photoImg ? '更换实拍图' : '上传实拍图'}
                                  </Button>
                                  {photoImg ? <span className="truncate text-[11px] text-muted-foreground">{photoImg.filename}</span> : null}
                                </div>
                              </div>
                            )
                          }

                          if (node.type === 'graphic') {
                            return (
                              <div key={node.id} className="pc-flat-group rounded-lg border bg-primary/4 p-2.5">
                                <div className="pc-flat-label">
                                  <span className="inline-flex items-center gap-1 font-semibold text-primary">
                                    <Shapes className="size-3.5" />
                                    本页专属矢量图（个性化）
                                  </span>
                                </div>
                                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={isArchived} onClick={() => graphicUploadRef.current?.click()}>
                                  <Upload className="size-3.5" />
                                  {draftContentModel.images?.graphic ? '更换矢量图 (SVG/PNG)' : '上传专属矢量图'}
                                </Button>
                              </div>
                            )
                          }

                          return null
                        })}
                      </div>
                    )
                  })()
                ) : (
                  /* 正文页（内置 9 套弹性版式）：选中盒子时只呈现对应区块/单卡，未选中时展示整页 */
                  (() => {
                    const fType = isFocusedInspector ? selectedBlock?.type || null : null
                    const fItemIdx =
                      isFocusedInspector &&
                      (selectedTarget?.level === 'item' || selectedTarget?.level === 'sub') &&
                      selectedTarget.itemIdx !== undefined
                        ? selectedTarget.itemIdx
                        : null
                    const showBanner = smartCaps.hasBanner && (!fType || fType === 'banner')
                    const showHero = smartCaps.hasHero && (!fType || fType === 'hero')
                    const showGraphic = smartCaps.hasGraphic && (!fType || fType === 'graphic')
                    const showPhoto = smartCaps.hasPhoto && (!fType || fType === 'photo')
                    const showItems = smartCaps.hasItems && (!fType || ['cards', 'steps', 'swot'].includes(fType))
                    const showTable = smartCaps.hasTable && (!fType || fType === 'table')
                    const visibleBuiltInItems =
                      fItemIdx !== null && editableItems[fItemIdx]
                        ? [{ it: editableItems[fItemIdx], idx: fItemIdx }]
                        : editableItems.map((it, idx) => ({ it, idx }))

                    return (
                      <>
                        {showBanner ? (
                          <div className="pc-flat-group">
                            <div className="pc-flat-label">
                              <span>{smartCaps.bannerIsConclusion ? '底部核心结论' : '顶部综述'}</span>
                              {!project.archived ? (
                                <label className="flex items-center gap-1 text-[10.5px] font-normal text-muted-foreground">
                                  <Checkbox
                                    checked={!draftContentModel.style?.hideHeadline}
                                    onCheckedChange={v =>
                                      mutateCm(prev => ({
                                        ...prev,
                                        style: { ...(prev.style || {}), hideHeadline: !v },
                                      }))
                                    }
                                  />
                                  显示
                                </label>
                              ) : null}
                            </div>
                            {!draftContentModel.style?.hideHeadline ? (
                              <textarea
                                rows={3}
                                className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs leading-relaxed"
                                disabled={isArchived}
                                placeholder={boundLayout?.smartSpec?.defaultContent?.headline || '输入一句话核心结论…'}
                                value={draftContentModel.headline ?? ''}
                                onChange={e => mutateCm(prev => ({ ...prev, headline: e.target.value }))}
                              />
                            ) : null}
                          </div>
                        ) : null}

                        {showHero ? (
                          <div className="pc-flat-group">
                            <div className="pc-flat-label"><span>核心大指标主卡</span></div>
                            <div className="flex flex-col gap-1.5">
                              <Input
                                className="h-8 text-xs font-bold"
                                disabled={isArchived}
                                placeholder="大指标（如 TOP 1 / ¥48.5亿）"
                                value={draftContentModel.heroVal ?? ''}
                                onChange={e => mutateCm(prev => ({ ...prev, heroVal: e.target.value }))}
                              />
                              <textarea
                                rows={2}
                                className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
                                disabled={isArchived}
                                placeholder="战略主卡副说明…"
                                value={draftContentModel.heroSub ?? ''}
                                onChange={e => mutateCm(prev => ({ ...prev, heroSub: e.target.value }))}
                              />
                            </div>
                          </div>
                        ) : null}

                        {/* 专属矢量图模块（SVG / PNG 个性化上传 + 跟随主题换色） */}
                        {showGraphic ? (
                          <div className="pc-flat-group rounded-lg border bg-primary/4 p-2.5">
                            <div className="pc-flat-label">
                              <span className="inline-flex items-center gap-1 font-semibold text-primary">
                                <Shapes className="size-3.5" />
                                本页专属矢量图（个性化）
                              </span>
                            </div>
                            <p className="text-[11px] leading-relaxed text-muted-foreground">
                              上传本项目此页的专属架构图/拓扑图（SVG 或 PNG），仅作用于当前项目，绝不影响公共版式。
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                disabled={isArchived}
                                onClick={() => graphicUploadRef.current?.click()}
                              >
                                <Upload className="size-3.5" />
                                {draftContentModel.images?.graphic ? '更换矢量图 (SVG/PNG)' : '上传专属矢量图'}
                              </Button>
                              {draftContentModel.images?.graphic && !project.archived ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs text-muted-foreground"
                                  onClick={() =>
                                    mutateCm(prev => {
                                      const imgs = { ...(prev.images || {}) }
                                      delete imgs.graphic
                                      return { ...prev, images: imgs }
                                    })
                                  }
                                >
                                  恢复占位
                                </Button>
                              ) : null}
                            </div>
                            {draftContentModel.images?.graphic ? (
                              <div className="mt-2 flex flex-col gap-1.5 border-t pt-2">
                                <div className="truncate text-[11px] font-medium text-foreground">
                                  已上传：{draftContentModel.images.graphic.filename}
                                </div>
                                <label className="flex items-center justify-between text-[11px] text-muted-foreground">
                                  <span>跟随本项目主题色自动换色</span>
                                  <Checkbox
                                    checked={draftContentModel.images.graphic.tint !== false}
                                    disabled={isArchived}
                                    onCheckedChange={v =>
                                      mutateCm(prev => ({
                                        ...prev,
                                        images: {
                                          ...(prev.images || {}),
                                          graphic: prev.images?.graphic
                                            ? { ...prev.images.graphic, tint: Boolean(v) }
                                            : prev.images?.graphic!,
                                        },
                                      }))
                                    }
                                  />
                                </label>
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {/* 实拍配图位 */}
                        {showPhoto ? (
                          <div className="pc-flat-group rounded-lg border bg-muted/20 p-2.5">
                            <div className="pc-flat-label">
                              <span className="inline-flex items-center gap-1">
                                <ImagePlus className="size-3.5 text-primary" />
                                本页实拍配图
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                disabled={isArchived}
                                onClick={() => photoUploadRef.current?.click()}
                              >
                                <Upload className="size-3.5" />
                                {draftContentModel.images?.photo ? '更换实拍图' : '上传实拍图 (PNG/JPG)'}
                              </Button>
                              {draftContentModel.images?.photo ? (
                                <span className="truncate text-[11px] text-muted-foreground">
                                  {draftContentModel.images.photo.filename}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : null}

                        {/* 弹性条目手风琴（聚焦单卡时仅展开此卡） */}
                        {showItems ? (
                          <div className="pc-flat-group">
                            <div className="pc-flat-label">
                              <span>
                                {fItemIdx !== null ? `当前模块 · 第 ${fItemIdx + 1} 张` : `核心模块 (${editableItems.length})`}
                              </span>
                              {fItemIdx !== null && selectedTarget ? (
                                <button
                                  type="button"
                                  className="text-[11px] font-semibold text-primary hover:underline"
                                  onClick={() => setSelectedBlockId(selectedTarget.blockId)}
                                >
                                  全部模块 ({editableItems.length})
                                </button>
                              ) : !project.archived && editableItems.length < 6 ? (
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline"
                                  onClick={addItem}
                                >
                                  <Plus className="size-3" />
                                  加一条
                                </button>
                              ) : null}
                            </div>
                            <div className="flex flex-col gap-1.5">
                              {visibleBuiltInItems.map(({ it, idx }) => {
                                const isOpen = fItemIdx !== null || openAccIdx === idx
                                return (
                                  <div key={idx} className={`rounded-lg border transition ${isOpen ? 'border-primary/45 bg-card' : 'bg-muted/20'}`}>
                                    <div
                                      className="flex cursor-pointer items-center justify-between gap-1.5 px-2.5 py-2 text-xs"
                                      onClick={() => { if (fItemIdx === null) setOpenAccIdx(isOpen ? -1 : idx) }}
                                    >
                                      <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-primary/10 text-[10px] font-bold text-primary">
                                        {idx + 1}
                                      </span>
                                      <span className="min-w-0 flex-1 truncate font-semibold">
                                        {it.title || `模块 ${idx + 1}`}
                                      </span>
                                      {!project.archived ? (
                                        <div className="flex items-center gap-0.5" onClick={e => e.stopPropagation()}>
                                          <button type="button" disabled={idx === 0} className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30" onClick={() => moveItem(idx, -1)}>
                                            <ArrowUp className="size-3" />
                                          </button>
                                          <button type="button" disabled={idx >= editableItems.length - 1} className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30" onClick={() => moveItem(idx, 1)}>
                                            <ArrowDown className="size-3" />
                                          </button>
                                          {editableItems.length > 1 ? (
                                            <button
                                              type="button"
                                              className="rounded p-0.5 text-destructive/75 hover:bg-destructive/10"
                                              onClick={() => {
                                                removeItem(idx)
                                                if (fItemIdx === idx) setSelectedBlockIds([])
                                              }}
                                            >
                                              <Trash2 className="size-3" />
                                            </button>
                                          ) : null}
                                        </div>
                                      ) : null}
                                    </div>
                                    {isOpen ? (
                                      <div className="flex flex-col gap-2 border-t px-2.5 py-2.5">
                                        <div className="grid grid-cols-2 gap-1.5">
                                          <Input
                                            className="h-7 text-xs"
                                            disabled={isArchived}
                                            placeholder="模块标题"
                                            value={it.title || ''}
                                            onChange={e => patchItem(idx, { title: e.target.value })}
                                          />
                                          <Input
                                            className="h-7 text-xs"
                                            disabled={isArchived}
                                            placeholder="亮点指标（可选）"
                                            value={it.metric || ''}
                                            onChange={e => patchItem(idx, { metric: e.target.value })}
                                          />
                                        </div>
                                        <textarea
                                          rows={3}
                                          className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-relaxed"
                                          disabled={isArchived}
                                          placeholder="详细说明（字多时画布自动向下伸展）…"
                                          value={it.desc || ''}
                                          onChange={e => patchItem(idx, { desc: e.target.value })}
                                        />
                                        {!project.archived ? (
                                          <div className="flex flex-col gap-1.5">
                                            <button
                                              type="button"
                                              className="inline-flex items-center gap-1 self-start rounded border px-2 py-0.5 text-[10.5px] font-medium text-primary hover:border-primary hover:bg-primary/5"
                                              onClick={() => {
                                                const blkId = selectedTarget?.blockId || boundBlocks.find(b => ['cards', 'steps', 'swot'].includes(b.type))?.id
                                                if (blkId) {
                                                  setSelectedBlockIds([`sub:${blkId}:${idx}:icon`])
                                                  setRightIconQuery('')
                                                } else {
                                                  setIconPickerIdx(cur => (cur === idx ? null : idx))
                                                }
                                              }}
                                            >
                                              <Shapes className="size-3" />
                                              {it.iconId ? '更换业务图标（42 套）' : '+ 配业务图标（42 套）'}
                                            </button>
                                            {iconPickerIdx === idx ? (
                                              <div className="grid max-h-24 grid-cols-7 gap-1 overflow-y-auto rounded border bg-background p-1">
                                                {BUSINESS_ICONS.map(ic => (
                                                  <button
                                                    key={ic.id}
                                                    type="button"
                                                    title={ic.label}
                                                    className={`flex h-6 items-center justify-center rounded border ${it.iconId === ic.id ? 'border-primary bg-primary/15' : 'border-transparent hover:border-border'}`}
                                                    onClick={() => {
                                                      patchItem(idx, { iconId: ic.id })
                                                      setIconPickerIdx(null)
                                                    }}
                                                  >
                                                    <svg viewBox="0 0 24 24" fill="none" stroke={primaryHex} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="size-3.5" dangerouslySetInnerHTML={{ __html: ic.paths }} />
                                                  </button>
                                                ))}
                                              </div>
                                            ) : null}
                                          </div>
                                        ) : null}
                                      </div>
                                    ) : null}
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        ) : null}

                        {/* 原生数据表编辑（支持 Excel 粘贴） */}
                        {showTable ? (
                          <div className="pc-flat-group rounded-lg border bg-muted/15 p-2.5">
                            <div className="pc-flat-label">
                              <span>数据表格 ({(draftTable.headers || boundLayout?.smartSpec?.defaultContent?.tableHeaders || []).length} 列)</span>
                              {!project.archived ? (
                                <button
                                  type="button"
                                  className="text-[11px] font-semibold text-primary hover:underline"
                                  onClick={() => setShowTablePaste(v => !v)}
                                >
                                  {showTablePaste ? '收起粘贴' : '从 Excel 粘贴'}
                                </button>
                              ) : null}
                            </div>
                            {showTablePaste ? (
                              <div className="mt-1.5 flex flex-col gap-1.5">
                                <textarea
                                  rows={4}
                                  className="w-full rounded border bg-background p-2 font-mono text-[11px]"
                                  placeholder="直接粘贴 Excel / 飞书表格（首行为表头，Tab 或逗号分隔）…"
                                  value={tablePasteText}
                                  onChange={e => setTablePasteText(e.target.value)}
                                />
                                <Button size="sm" className="h-7 text-xs" onClick={applyPastedTable}>
                                  替换表格数据
                                </Button>
                              </div>
                            ) : (
                              <div className="mt-1 flex flex-col gap-1.5">
                                <div className="flex gap-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[11px]"
                                    disabled={isArchived}
                                    onClick={() => {
                                      const hdrs = draftTable.headers?.length
                                        ? draftTable.headers
                                        : (boundLayout?.smartSpec?.defaultContent?.tableHeaders || ['维度', '本方案', '优势'])
                                      const rows = draftTable.rows?.length
                                        ? draftTable.rows
                                        : (boundLayout?.smartSpec?.defaultContent?.tableRows || [])
                                      setDraftTable({ headers: hdrs, rows: [...rows, Array(hdrs.length).fill('')] })
                                      scheduleSave()
                                    }}
                                  >
                                    + 加一行
                                  </Button>
                                </div>
                                {(draftTable.rows || boundLayout?.smartSpec?.defaultContent?.tableRows || []).slice(0, 8).map((row, ri) => (
                                  <div key={ri} className="grid grid-cols-2 gap-1">
                                    {(draftTable.headers || boundLayout?.smartSpec?.defaultContent?.tableHeaders || []).map((h, ci) => (
                                      <Input
                                        key={ci}
                                        className="h-7 text-[11px]"
                                        disabled={isArchived}
                                        placeholder={h}
                                        value={row[ci] || ''}
                                        onChange={e => {
                                          const hdrs = draftTable.headers?.length
                                            ? [...draftTable.headers]
                                            : [...(boundLayout?.smartSpec?.defaultContent?.tableHeaders || ['维度', '内容'])]
                                          const rows = (draftTable.rows?.length
                                            ? draftTable.rows
                                            : (boundLayout?.smartSpec?.defaultContent?.tableRows || [])
                                          ).map(r => [...r])
                                          while (rows.length <= ri) rows.push(Array(hdrs.length).fill(''))
                                          rows[ri][ci] = e.target.value
                                          setDraftTable({ headers: hdrs, rows })
                                          scheduleSave()
                                        }}
                                      />
                                    ))}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : null}
                      </>
                    )
                  })()
                )}

                {/* 关联调研中心摘录引用（轻量收起入口，仅整页视图显示） */}
                {!isFocusedInspector && project.research_project_id ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 justify-start text-xs"
                    onClick={() => void openResearchSnippets()}
                  >
                    <BookOpen className="size-3.5 text-primary" />
                    引用调研摘录：{project.research_project_name || '关联调研'}
                  </Button>
                ) : null}
              </div>
            ) : currentSec && inspectorTab === 'layout' ? (
              /* 右侧「版面」Tab：仅「本页可用」与「★ 收藏」+ 底部可展开「查看全部构图」 */
              <div className="flex flex-col gap-3">
                <div className="pc-filter-pills">
                  <button
                    type="button"
                    className={`pc-f-pill ${layoutFilter === 'recommended' ? 'is-active' : ''}`}
                    onClick={() => setLayoutFilter('recommended')}
                  >
                    本页可用 ({boundForCurrentPage.length})
                  </button>
                  <button
                    type="button"
                    className={`pc-f-pill ${layoutFilter === 'starred' ? 'is-active' : ''}`}
                    onClick={() => setLayoutFilter('starred')}
                  >
                    ★ 收藏 ({starredIds.filter(id => layoutMap.has(id)).length})
                  </button>
                </div>

                {isCoverSection ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    封面页使用内置极简封面构图，自动跟随全稿主题配色。
                  </p>
                ) : displayedLayouts.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    {layoutFilter === 'starred' ? '暂无收藏版式，点击卡片右上角星标即可收藏。' : '暂无可用版式。'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {displayedLayouts.map(lay => {
                      const isActive = lay.id === boundLayout?.id
                      const isStar = starredIds.includes(lay.id)
                      return (
                        <div
                          key={lay.id}
                          className={`group relative cursor-pointer overflow-hidden rounded-lg border p-2 transition ${isActive ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'bg-card hover:border-primary/45'}`}
                          onClick={() => void switchSectionLayout(lay.id)}
                        >
                          <div className="relative">
                            <PptSlideSkeleton
                              compact
                              theme={activeTheme}
                              layoutId={lay.id}
                              title={lay.name.replace(/^自适应\s*·\s*/, '')}
                              smartSpec={lay.smartSpec}
                            />
                            <button
                              type="button"
                              aria-label={isStar ? '取消收藏' : '收藏版式'}
                              className={`absolute top-1.5 right-1.5 rounded-full bg-white/90 p-1 shadow-xs transition ${isStar ? 'text-amber-500' : 'text-slate-400 opacity-0 group-hover:opacity-100'}`}
                              onClick={e => {
                                e.stopPropagation()
                                toggleStarLayout(lay.id)
                              }}
                            >
                              <Star className={`size-3 ${isStar ? 'fill-amber-400' : ''}`} />
                            </button>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-1 text-xs">
                            <span className="truncate font-semibold">{lay.name.replace(/^自适应\s*·\s*/, '')}</span>
                            <div className="flex shrink-0 items-center gap-1">
                              <span className={`rounded px-1 py-0.5 text-[9.5px] font-medium ${lay.builtin ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary'}`}>
                                {lay.builtin ? '内置' : '自建'}
                              </span>
                              {isActive ? <span className="text-[10.5px] font-bold text-primary">使用中</span> : null}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {layoutFilter === 'recommended' && elasticLayouts.length > boundForCurrentPage.length && !isCoverSection ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-muted-foreground"
                    onClick={() => setShowAllCompositions(v => !v)}
                  >
                    {showAllCompositions ? '仅看本页绑定版式' : `查看全部通用构图 (${elasticLayouts.length})`}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      {/* ==================== 全屏放映浮层 ==================== */}
      {presentMode && currentSec ? (
        <div className="pc-present-overlay" role="dialog" aria-label="全屏幻灯片预览">
          <div className="pc-present-stage">
            {renderSectionPreview(currentSec, false, false, pageIndicatorStr)}
          </div>
          <div className="pc-present-bar">
            <Button size="sm" variant="ghost" className="text-white hover:bg-white/15" disabled={currentEnabledIdx <= 0} onClick={() => stepSlide(-1)}>
              ← 上一页
            </Button>
            <span className="min-w-36 text-center text-xs font-bold">
              第 {pageIndicatorStr} 页 · {draftTitle}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/15"
              disabled={currentEnabledIdx >= enabledSections.length - 1}
              onClick={() => stepSlide(1)}
            >
              下一页 →
            </Button>
            <Button size="sm" variant="ghost" className="text-white hover:bg-white/15" onClick={() => setPresentMode(false)}>
              退出 (Esc)
            </Button>
          </div>
        </div>
      ) : null}

      {/* ==================== 导出记录与 WPS 精调终版回传 ==================== */}
      <Dialog open={exportsModalOpen} onOpenChange={setExportsModalOpen}>
        <DialogContent className="w-[min(92vw,720px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>原生 PPTX 导出记录 &amp; WPS 精调终版回传</DialogTitle>
            <DialogDescription>
              先导出原生可编辑 .pptx 到 WPS 做终稿核对，完成后可回传最终汇报稿归档到本项目。
            </DialogDescription>
          </DialogHeader>
          {!project.archived ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-3">
              <Input
                className="min-w-48 flex-1"
                placeholder="终版说明（例如：WPS 终审版）"
                value={wpsNote}
                onChange={e => setWpsNote(e.target.value)}
              />
              <input
                ref={finalUploadRef}
                type="file"
                accept=".pptx"
                className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void handleUploadFinal(f)
                }}
              />
              <Button size="sm" variant="outline" disabled={exporting} onClick={() => finalUploadRef.current?.click()}>
                <Upload className="size-4" />
                回传 WPS 终版 .pptx
              </Button>
            </div>
          ) : null}
          <div className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">
            {project.exports.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">暂无导出记录。</p>
            ) : (
              project.exports.map(rec => (
                <div key={rec.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Badge variant={rec.kind === 'wps_final' ? 'default' : 'secondary'}>
                        {rec.kind === 'wps_final' ? 'WPS 精调终版' : '系统生成'}
                      </Badge>
                      <span className="truncate font-medium">{rec.filename}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {rec.created.slice(0, 16).replace('T', ' ')} · {formatBytes(rec.size_bytes || rec.sizeBytes || 0)}
                      {rec.slide_count || rec.slideCount ? ` · ${rec.slide_count || rec.slideCount} 页` : ''}
                      {rec.theme_name ? ` · 配色：${rec.theme_name}` : ''}
                      {rec.note ? ` · ${rec.note}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const a = document.createElement('a')
                      a.href = `${PLANNING_CENTER_API}/projects/${project.id}/exports/${rec.id}/download`
                      a.download = rec.filename
                      a.click()
                    }}
                  >
                    <Download className="size-3.5" />
                    下载
                  </Button>
                </div>
              ))
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExportsModalOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== 新增企划板块弹窗 ==================== */}
      <Dialog open={addSectionOpen} onOpenChange={setAddSectionOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增企划页面</DialogTitle>
            <DialogDescription>新增页面将自动绑定通用 1:1 弹性版式，可随时在右侧无损换版。</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">所属章节</span>
              <Input value={newSecChapter} onChange={e => setNewSecChapter(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">页面标题</span>
              <Input placeholder="例如：核心客户案例背书" value={newSecTitle} onChange={e => setNewSecTitle(e.target.value)} />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddSectionOpen(false)}>取消</Button>
            <Button disabled={!newSecTitle.trim()} onClick={() => void handleAddSection()}>确认添加</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== 关联调研只读引用弹窗 ==================== */}
      <Dialog open={researchOpen} onOpenChange={setResearchOpen}>
        <DialogContent className="w-[min(92vw,720px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>引用关联调研内容（只读）</DialogTitle>
            <DialogDescription>
              来自「{project.research_project_name}」的调研节点摘录，仅读取不修改原调研项目。
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto">
            {researchSnippets.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">关联调研暂无可提取的文字节点。</p>
            ) : (
              researchSnippets.map(item => (
                <div key={item.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{item.title}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard?.writeText(item.excerpt)
                        setNotice(`已复制「${item.title}」摘录，可直接粘贴到当前页面。`)
                      }}
                    >
                      复制摘录
                    </Button>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-xs text-muted-foreground">{item.excerpt}</p>
                </div>
              ))
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResearchOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
