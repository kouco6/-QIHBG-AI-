import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  ClipboardPaste,
  Columns3,
  Copy,
  Download,
  History,
  ImagePlus,
  Lock,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Shapes,
  Sparkles,
  Table2,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { Checkbox } from '@capability-ui/checkbox'
import { Input } from '@capability-ui/input'
import { SaveStatusPill, type SavePillState } from '@capability-ui/save-status-pill'
import { StatusDot } from '@capability-ui/status-badge'
import { PlanningOutput } from './planning-output'
import { PlanningCenterHandoff } from './planning-center-handoff'
import { KnowledgeAiDialog } from './knowledge-ai-panel'
import { WorkflowActions } from './workflow-actions'
import { managementWorkbench, openTaskReview } from '@/lib/data-control-workbench'
import { BUSINESS_ICONS } from '@capability-ui/ppt-business-icons'
import {
  PptSlideSkeleton,
  SMART_BLOCK_CATALOG,
  SMART_BOX_TYPE_LABELS,
  collectEffectiveBoxNodes,
  computeRatingHighlightCells,
  deriveSmartCapabilities,
  detectTablePolicy,
  findEffectiveBoxNode,
  findRatingMatrixCols,
  insertTableCol,
  insertTableRow,
  presetToBlockRows,
  type FreeSlideItem,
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
  withEditableDefaultCover,
  PLANNING_CENTER_API,
  formatBytes,
  pcPost,
  pcUploadBinary,
  type PcChromeAsset,
  type PcContentModel,
  type PcExportRecord,
  type PcProjectDetail,
  type PcSection,
  type PcSectionCatalogItem,
  type PcStyleLayout,
  type PcStylePack,
  type PcTableData,
} from '@/lib/planning-center'
import {
  extractSnapshotReuseData,
} from '@/lib/planning-center-drafts'
import {
  buildInitialV4Form,
  findStandardsTable,
  projectV4FormToSlide,
  V4_RATING_OPTIONS,
  type GptBatchApplyPageResult,
  type GptBatchPageSpec,
  type PcV4PageForm,
  type PcV4Rating,
} from '@/lib/planning-center-v4-content'
import {
  clearV4FormValues,
  extractLayoutFieldMeta,
  fillV4FormWithSamples,
  FIXED_SPECIAL_FORM_CODES,
  hasUserFilledV4Content,
  hydrateV4FormFromCanvas,
  inferTextFieldLabel,
} from '@/lib/planning-center-layout-sync'
import {
  isDividerLayout,
  isDividerSection,
  isFrameLayout,
  resolveEffectiveDividerContent,
} from '@/lib/planning-center-divider'
import { PlanningCenterAddPageModal, type AddPagePayload } from './planning-center-add-page-modal'
import { PlanningCenterGlobalStylePopover } from './planning-center-global-style-popover'
import {
  PlanningCenterGptModal,
  type ExternalContentFocus,
  type GptModalMode,
} from './planning-center-gpt-modal'
import { PlanningCenterHistoryDrawer } from './planning-center-history-drawer'
import { PlanningCenterLayoutPicker } from './planning-center-layout-picker'
import { PlanningCenterRunsEditor } from './planning-center-runs-editor'
import { PlanningCenterSidePanel, type PlanningSideTab } from './planning-center-side-panel'
import { PlanningCenterSlideDock, type CanvasViewZoom } from './planning-center-slide-dock'
import { PlanningCenterTableModal } from './planning-center-table-modal'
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
  level: 'block' | 'item' | 'sub' | 'free'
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
  if (key.startsWith('free:')) {
    const fid = key.slice(5)
    if (fid) return { rawKey: key, level: 'free', blockId: fid }
  }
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
  account: _account,
  project,
  activePacks,
  activeLayouts = [],
  sectionCatalog = [],
  sectionDefaults = {},
  sectionOrders = {},
  activeChrome = [],
  canManageSharedPacks: _canManageSharedPacks = false,
  onProjectChange,
  onPacksChanged: _onPacksChanged,
  onBack,
  registerGuard,
}: {
  account: PlatformAccount
  project: PcProjectDetail
  activePacks: PcStylePack[]
  activeLayouts?: PcStyleLayout[]
  sectionCatalog?: PcSectionCatalogItem[]
  sectionDefaults?: Record<string, string>
  sectionOrders?: Record<string, string[]>
  activeChrome?: PcChromeAsset[]
  canManageSharedPacks?: boolean
  onProjectChange: (next: PcProjectDetail) => void
  onPacksChanged?: () => Promise<void>
  onBack: () => void
  registerGuard: (guard: LeaveGuard | null) => void
}) {
  const wf = project.workflow || null
  const wfStage: 'content' | 'internal' | 'final' | 'done' =
    wf?.state === 'internal'
      ? 'internal'
      : wf?.state === 'final'
        ? 'final'
        : wf && ['ended', 'established', 'transferred'].includes(wf.state)
          ? 'done'
          : 'content'
  const isWorkflowReadOnly = Boolean(wf && (wf.archived || ['ended', 'established', 'transferred'].includes(wf.state)))
  const isArchived = managementWorkbench()?.taskId === project.id ? false : Boolean(project.archived || isWorkflowReadOnly)
  const [submitReviewOpen, setSubmitReviewOpen] = useState(false)
  const [handoffOpen, setHandoffOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const handoffEstablished = Boolean(wf && wf.state === 'established' && !wf.archived)
  const handoffPending = project.handoff && !project.handoff.invalid ? project.handoff.pendingCount : 0
  const reloadProject = useCallback(async () => {
    const fresh = await platformApi<PcProjectDetail>(`${PLANNING_CENTER_API}/projects/${project.id}`)
    onProjectChange(fresh)
  }, [project.id, onProjectChange])
  const [selectedId, setSelectedId] = useState(project.sections[0]?.id || '')
  const [saveState, setSaveState] = useState<SavePillState>('saved')
  const [lastSavedAt, setLastSavedAt] = useState(project.updated)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Studio layout UI state (Scheme A · unified 16:9 canvas workbench)
  const [gptModalOpen, setGptModalOpen] = useState(false)
  const [gptModalMode, setGptModalMode] = useState<GptModalMode>('batch')
  const [gptModalFocus, setGptModalFocus] = useState<ExternalContentFocus>('prompt')
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const [viewZoom, setViewZoom] = useState<CanvasViewZoom>('fit')
  const [treeSearch, setTreeSearch] = useState('')
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(null)
  const [renamingTitle, setRenamingTitle] = useState('')
  const [inspectorTab, setInspectorTab] = useState<PlanningSideTab>('layout')
  const [inspectorHidden, setInspectorHidden] = useState(false)
  const [treeHidden, setTreeHidden] = useState(false)
  const [fullscreenEdit, setFullscreenEdit] = useState(false)
  const [filmstripOpen, setFilmstripOpen] = useState(false)
  const [overviewMode, setOverviewMode] = useState(false)
  const [presentMode, setPresentMode] = useState(false)
  const [presentSectionId, setPresentSectionId] = useState('')
  const [reorderBusy, setReorderBusy] = useState(false)
  const draggedSectionRef = useRef<string | null>(null)
  const [collapsedCh, setCollapsedCh] = useState<Record<string, boolean>>({})

  // Global style popover (Theme + Header + Background)
  const [themePopoverOpen, setThemePopoverOpen] = useState(false)

  // Layout gallery state inside Studio right panel
  const [syncingDividers, setSyncingDividers] = useState(false)
  const [lastLayoutSwitch, setLastLayoutSwitch] = useState<{
    sectionId: string
    fromLayoutId: string
    fromLayoutName: string
    prevCm: PcContentModel
    prevTable: PcTableData
  } | null>(null)
  const [starredIds, setStarredIds] = useState<string[]>(() => loadStarredIds())

  // Active section draft state
  const [draftTitle, setDraftTitle] = useState('')
  const [draftLayoutId, setDraftLayoutId] = useState('')
  const [draftLayoutLocked, setDraftLayoutLocked] = useState(false)
  const [draftTable, setDraftTable] = useState<PcTableData>({})
  const [draftContentModel, setDraftContentModel] = useState<PcContentModel>({})
  const [undoCmStack, setUndoCmStack] = useState<PcContentModel[]>([])
  const [redoCmStack, setRedoCmStack] = useState<PcContentModel[]>([])

  // Single-element positioning selection (no geometric handles or multi-select)
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([])
  const selectedBlockId = selectedBlockIds[selectedBlockIds.length - 1] || null
  const setSelectedBlockId = useCallback((id: string | null) => {
    setSelectedBlockIds(id ? [id] : [])
  }, [])
  const [rightIconQuery, setRightIconQuery] = useState('')
  const stageWrapRef = useRef<HTMLDivElement | null>(null)
  const [openAccIdx, setOpenAccIdx] = useState<number>(0)
  const [iconPickerIdx, setIconPickerIdx] = useState<number | null>(null)
  const [tablePasteText, setTablePasteText] = useState('')
  const [showTablePaste, setShowTablePaste] = useState(false)
  const [expandedTableTarget, setExpandedTableTarget] = useState<
    | { mode: 'box'; nodeId: string }
    | { mode: 'legacy'; blockId: string }
    | null
  >(null)

  // Modals & async flags
  const [exporting, setExporting] = useState(false)
  const [exportsModalOpen, setExportsModalOpen] = useState(false)
  const [wpsNote, setWpsNote] = useState('')
  const [addSectionOpen, setAddSectionOpen] = useState(false)
  const [addPageBusy, setAddPageBusy] = useState(false)
  const [manageDeleteMode, setManageDeleteMode] = useState(false)
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([])
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [lastDeletedSnap, setLastDeletedSnap] = useState<{
    sections: Record<string, unknown>[]
    count: number
  } | null>(null)
  const undoDeleteTimerRef = useRef<number | null>(null)
  const [researchOpen, setResearchOpen] = useState(false)
  const [researchSnippets, setResearchSnippets] = useState<{ id: string; title: string; excerpt: string }[]>([])

  const finalUploadRef = useRef<HTMLInputElement | null>(null)
  const photoUploadRef = useRef<HTMLInputElement | null>(null)
  const photoUploadKeyRef = useRef<string>('photo')
  const graphicUploadRef = useRef<HTMLInputElement | null>(null)
  const themePopRef = useRef<HTMLDivElement | null>(null)
  const dirtyRef = useRef(false)
  const draftGenerationRef = useRef(0)
  const saveInFlightRef = useRef<Promise<boolean> | null>(null)
  const savedRevisionRef = useRef<{ sectionId: string; revision: number } | null>(null)
  const projectRef = useRef(project)
  projectRef.current = project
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

  const catalogByCode = useMemo(() => {
    const m: Record<string, PcSectionCatalogItem> = {}
    for (const item of sectionCatalog) m[item.code] = item
    return m
  }, [sectionCatalog])

  const isCoverPage = Boolean(currentSec && (currentSec.code === 'cover' || currentSec.layout_type === 'cover'))
  const isFramePage = Boolean(
    currentSec &&
      (isCoverPage ||
        currentSec.code === 'toc' ||
        currentSec.code === 'ending' ||
        currentSec.code.startsWith('divider-') ||
        currentSec.layout_type === 'toc' ||
        currentSec.layout_type === 'divider' ||
        currentSec.layout_type === 'ending'),
  )

  // Resolve bound elastic layout (cover/toc/divider/ending bind when explicitly assigned or matched; body pages always resolve to an elastic layout)
  const resolveLayoutForSection = useCallback(
    (sec: PcSection | null, overrideId?: string): PcStyleLayout | null => {
      if (!sec) return null
      const isCov = sec.code === 'cover' || sec.layout_type === 'cover'
      const isDiv = sec.layout_type === 'divider' || sec.code.startsWith('divider-')
      const isFrame = isCov || isDiv || sec.code === 'toc' || sec.code === 'ending' || sec.layout_type === 'toc' || sec.layout_type === 'ending'
      if (isFrame && overrideId === '') return null
      const lid = overrideId !== undefined ? overrideId : sec.layout_id
      if (lid && layoutMap.has(lid)) return layoutMap.get(lid)!
      if (isFrame && sec.layout_id === '' && overrideId === undefined) return null
      const defId = sectionDefaults[sec.code]
      if (defId && layoutMap.has(defId)) return layoutMap.get(defId)!
      const ord = sectionOrders[sec.code] || []
      for (const oid of ord) {
        if (layoutMap.has(oid)) return layoutMap.get(oid)!
      }
      const matched = elasticLayouts.find(
        l =>
          (l.recommendedSections || []).includes(sec.code) ||
          (isDiv && isDividerLayout(l)) ||
          (isCov && (l.layout_type || '').startsWith('cover')),
      )
      if (matched) return matched
      if (isFrame) return null
      return elasticLayouts.find(l => !isFrameLayout(l)) || elasticLayouts[0] || null
    },
    [layoutMap, elasticLayouts, sectionDefaults, sectionOrders],
  )

  const boundLayout = useMemo(
    () => resolveLayoutForSection(currentSec, draftLayoutId),
    [resolveLayoutForSection, currentSec, draftLayoutId],
  )

  // Only treat cover as legacy non-elastic cover when NO custom cover layout is bound!
  const isCoverSection = Boolean(isCoverPage && !boundLayout)

  const smartCaps = useMemo(
    () => deriveSmartCapabilities(boundLayout?.smartSpec),
    [boundLayout],
  )

  const isBoxLayout = Boolean(boundLayout?.smartSpec?.root)

  const boundBoxNodes = useMemo<SmartBoxNode[]>(() => {
    if (!boundLayout?.smartSpec?.root) return []
    return collectEffectiveBoxNodes(boundLayout.smartSpec.root, draftContentModel.blocks).filter(
      n => n.type !== 'vstack' && n.type !== 'hstack' && n.type !== 'group' && n.type !== 'frame' && n.type !== 'repeat',
    )
  }, [boundLayout, draftContentModel.blocks])

  const boundBlocks = useMemo(() => {
    if (!boundLayout?.smartSpec || boundLayout.smartSpec.root) return []
    return presetToBlockRows(boundLayout.smartSpec).flatMap(r => r.cols.map(c => c.block))
  }, [boundLayout])

  const selectedTarget = useMemo(() => parseSelectionKey(selectedBlockId), [selectedBlockId])

  const selectedFreeItem = useMemo<FreeSlideItem | null>(() => {
    if (!selectedTarget || selectedTarget.level !== 'free') return null
    return (draftContentModel.freeItems || []).find(f => f.id === selectedTarget.blockId) || null
  }, [selectedTarget, draftContentModel.freeItems])

  const selectedBlock = useMemo<{ id: string; type: string; label?: string; skin?: SmartBlockSkin; boxNode?: SmartBoxNode; freeItem?: FreeSlideItem; itemCount?: number } | null>(() => {
    if (!selectedTarget) return null
    if (selectedTarget.level === 'free') {
      if (!selectedFreeItem) return null
      const lbl = selectedFreeItem.kind === 'pill' ? '自由胶囊' : selectedFreeItem.kind === 'image' ? '自由悬浮图' : '自由文本框'
      return { id: selectedFreeItem.id, type: `free-${selectedFreeItem.kind}`, label: lbl, skin: selectedFreeItem.skin, freeItem: selectedFreeItem }
    }
    if (boundLayout?.smartSpec?.root) {
      const hit = findEffectiveBoxNode(boundLayout.smartSpec.root, selectedTarget.blockId, draftContentModel.blocks)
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
  }, [boundLayout, boundBlocks, selectedTarget, selectedFreeItem, draftContentModel.blocks, draftContentModel.items])

  const currentSelectedIconId = useMemo<string | undefined>(() => {
    if (!selectedTarget || !selectedBlock) return undefined
    const idx = selectedTarget.itemIdx ?? 0
    if (selectedBlock.boxNode) {
      const node = selectedBlock.boxNode
      const ov = draftContentModel.blocks?.[node.id]
      if (node.type === 'group' || node.type === 'split-bar' || node.type === 'shape') {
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
    const baseTbl = currentSec.table || {}
    const savedCm = currentSec.contentModel || {}
    const baseCm = !effLay && (currentSec.code === 'cover' || currentSec.layout_type === 'cover')
      ? withEditableDefaultCover(savedCm, project.name, currentSec.guidance)
      : savedCm
    setDraftTable(baseTbl)
    setDraftContentModel(baseCm)
    setUndoCmStack([])
    setRedoCmStack([])
    setLastLayoutSwitch(null)
    setHistoryDrawerOpen(false)
    setSelectedBlockId(null)
    setOpenAccIdx(0)
    setIconPickerIdx(null)
    setShowTablePaste(false)
    setExpandedTableTarget(null)
    dirtyRef.current = false
    setSaveState('saved')
    setLastSavedAt(currentSec.updated || project.updated)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSec?.id])

  // Close global style popover on outside click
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
      if (!currentSec || isArchived) return true
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      while (saveInFlightRef.current) {
        if (!(await saveInFlightRef.current)) return false
      }
      if (!dirtyRef.current && !override) return true
      const snap = { ...latestDraftRef.current, ...(override || {}) }
      const generation = draftGenerationRef.current
      const lastSaved = savedRevisionRef.current
      const revision = lastSaved?.sectionId === currentSec.id
        ? Math.max(lastSaved.revision, currentSec.revision) : currentSec.revision
      setSaveState('saving')
      setError('')
      const request = (async () => {
        try {
          const saved = await pcPost<PcSection>(
            `/projects/${project.id}/sections/${currentSec.id}`,
            {
              revision,
              title: snap.title,
              layoutId: snap.layoutId,
              layoutLocked: snap.layoutLocked,
              table: snap.table,
              contentModel: snap.contentModel,
            },
            { retryOnNetworkError: true },
          )
          savedRevisionRef.current = { sectionId: saved.id, revision: saved.revision }
          const moreEdits = draftGenerationRef.current !== generation
          dirtyRef.current = moreEdits
          setSaveState(moreEdits ? 'dirty' : 'saved')
          setLastSavedAt(saved.updated)
          const current = projectRef.current
          onProjectChange({
            ...current,
            sections: current.sections.map(section => section.id === saved.id ? saved : section),
          })
          return true
        } catch (error) {
          setSaveState('error')
          setError((error as Error).message)
          return false
        }
      })()
      saveInFlightRef.current = request
      const saved = await request
      if (saveInFlightRef.current === request) saveInFlightRef.current = null
      return saved
    },
    [currentSec, project, onProjectChange],
  )

  const finishPendingSaves = useCallback(async () => {
    while (dirtyRef.current || saveInFlightRef.current) {
      if (!(await flushSave())) return false
    }
    return true
  }, [flushSave])

  const scheduleSave = useCallback(() => {
    if (isArchived) return
    dirtyRef.current = true
    draftGenerationRef.current += 1
    setSaveState('dirty')
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      void flushSave()
    }, 650)
  }, [flushSave, isArchived])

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
    registerGuard(finishPendingSaves)
    return () => registerGuard(null)
  }, [registerGuard, finishPendingSaves])

  // Keyboard shortcuts (Undo/Redo + presentation arrows)
  const enabledSections = useMemo(() => project.sections.filter(s => s.enabled), [project.sections])
  const currentEnabledIdx = useMemo(
    () => enabledSections.findIndex(s => s.id === currentSec?.id),
    [enabledSections, currentSec?.id],
  )

  const selectSection = useCallback(
    async (sid: string) => {
      if (sid === currentSec?.id) return
      if (!(await finishPendingSaves())) return
      setSelectedId(sid)
    },
    [currentSec?.id, finishPendingSaves],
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

  const presentedSection = enabledSections.find(s => s.id === presentSectionId) || enabledSections[0]
  const presentedIndex = enabledSections.findIndex(s => s.id === presentedSection?.id)
  const stepPresentation = useCallback((delta: number) => {
    const index = enabledSections.findIndex(s => s.id === presentSectionId)
    const next = enabledSections[Math.min(enabledSections.length - 1, Math.max(0, index + delta))]
    if (next) setPresentSectionId(next.id)
  }, [enabledSections, presentSectionId])
  const startPresentation = useCallback(async () => {
    const section = enabledSections[currentEnabledIdx] || enabledSections[0]
    if (!section) return
    if (!(await finishPendingSaves())) return
    setPresentSectionId(section.id)
    setPresentMode(true)
  }, [currentEnabledIdx, enabledSections, finishPendingSaves])

  const handleSelectCanvasTarget = useCallback((key: string | null) => {
    if (!key) {
      setSelectedBlockIds([])
      return
    }
    setSelectedBlockIds([key])
    if (key.startsWith('sub:') && key.endsWith(':icon')) {
      setInspectorTab('content')
      setInspectorHidden(false)
      setRightIconQuery('')
    }
  }, [])

  // Safe keyboard shortcuts only: Presentation nav, Escape focus clear, Undo/Redo.
  // Free-element copy/paste/clone/group/nudge/delete shortcuts are intentionally closed off;
  // normal text input and table clipboard shortcuts remain completely intact.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (presentMode) {
        if (e.key === 'Escape') setPresentMode(false)
        else if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault()
          const target = e.key === 'Home' ? enabledSections[0] : enabledSections.at(-1)
          if (target) setPresentSectionId(target.id)
        } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          e.preventDefault()
          stepPresentation(1)
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault()
          stepPresentation(-1)
        }
        return
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return
      const mod = e.metaKey || e.ctrlKey
      const keyLower = e.key.toLowerCase()

      if (e.key === 'Escape') {
        if (historyDrawerOpen) { setHistoryDrawerOpen(false); return }
        if (themePopoverOpen) { setThemePopoverOpen(false); return }
        if (selectedBlockIds.length > 0) { setSelectedBlockIds([]); return }
        if (fullscreenEdit) { setFullscreenEdit(false); setTreeHidden(false); return }
      }

      if (mod && keyLower === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedoCm()
        else handleUndoCm()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    presentMode,
    fullscreenEdit,
    historyDrawerOpen,
    themePopoverOpen,
    stepPresentation,
    enabledSections,
    handleUndoCm,
    handleRedoCm,
    selectedBlockIds.length,
  ])

  const toggleFullscreenEdit = useCallback(() => {
    setFullscreenEdit(prev => {
      const next = !prev
      setTreeHidden(next)
      return next
    })
  }, [])

  const handleSelectTopIcon = (iconId: string) => {
    if (!selectedBlockIds.length || !selectedBlock || isArchived) return
    const targets = selectedBlockIds.map(parseSelectionKey).filter((t): t is ParsedSelection => Boolean(t))
    if (selectedBlock.boxNode) {
      const node = selectedBlock.boxNode
      if (node.type === 'group' || node.type === 'split-bar' || node.type === 'shape') {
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

  const handleCommitRenameSection = async (sec: PcSection) => {
    const nextTitle = renamingTitle.trim()
    setRenamingSectionId(null)
    if (!nextTitle || nextTitle === sec.title || isArchived) return
    if (sec.id === currentSec?.id) {
      setDraftTitle(nextTitle)
      await flushSave({ title: nextTitle })
      setNotice(`已将页面重命名为「${nextTitle}」。`)
      return
    }
    try {
      const saved = await pcPost<PcSection>(`/projects/${project.id}/sections/${sec.id}`, {
        revision: sec.revision,
        title: nextTitle,
      })
      onProjectChange({ ...project, sections: project.sections.map(s => (s.id === saved.id ? saved : s)) })
      setNotice(`已将页面重命名为「${nextTitle}」。`)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // Switch global appearance (Theme / Header / Background)
  const switchGlobalAppearance = async (
    patch: { themePackId?: string; headerId?: string; backgroundId?: string },
    msg: string,
  ) => {
    if (isArchived) return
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
    if (isArchived) return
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

  // Switch section layout cleanly: load target layout's fresh original without migrating or auto-restoring old content.
  // Existing page snapshots are preserved untouched without overwriting or faking multi-version history persistence.
  const switchSectionLayout = async (nextLayoutId: string) => {
    if (!currentSec || isArchived) return
    if (nextLayoutId === draftLayoutId) return
    const prevLayout = boundLayout
    const target = nextLayoutId ? (layoutMap.get(nextLayoutId) || null) : null
    const prevCmSnap = cloneContentModel(latestDraftRef.current.contentModel)
    const prevTblSnap: PcTableData = JSON.parse(JSON.stringify(latestDraftRef.current.table || {}))

    const nextCm: PcContentModel = {}
    if (prevCmSnap.title !== undefined) nextCm.title = prevCmSnap.title
    if (prevCmSnap.coverTags !== undefined) nextCm.coverTags = prevCmSnap.coverTags
    if (prevCmSnap.coverMeta !== undefined) nextCm.coverMeta = prevCmSnap.coverMeta
    if (prevCmSnap.style !== undefined) nextCm.style = JSON.parse(JSON.stringify(prevCmSnap.style))
    if (prevCmSnap.extra !== undefined) nextCm.extra = JSON.parse(JSON.stringify(prevCmSnap.extra))
    if (prevCmSnap.layoutSnapshots && Object.keys(prevCmSnap.layoutSnapshots).length > 0) {
      nextCm.layoutSnapshots = JSON.parse(JSON.stringify(prevCmSnap.layoutSnapshots))
    }
    const nextTable: PcTableData = {}

    if (prevLayout?.id) {
      setLastLayoutSwitch({
        sectionId: currentSec.id,
        fromLayoutId: prevLayout.id,
        fromLayoutName: prevLayout.name.replace(/^自适应\s*·\s*/, ''),
        prevCm: prevCmSnap,
        prevTable: prevTblSnap,
      })
    } else {
      setLastLayoutSwitch(null)
    }

    setDraftLayoutId(nextLayoutId)
    setDraftContentModel(nextCm)
    setDraftTable(nextTable)
    setUndoCmStack([])
    setRedoCmStack([])
    setSelectedBlockId(null)
    await flushSave({ layoutId: nextLayoutId, contentModel: nextCm, table: nextTable })

    const targetTitle = target ? target.name.replace(/^自适应\s*·\s*/, '') : '内置默认构图'
    setNotice(`已切换至版式「${targetTitle}」（从目标版式原稿开始，不迁移旧内容）。`)
  }

  const handleUndoLayoutSwitch = async () => {
    if (!currentSec || !lastLayoutSwitch || lastLayoutSwitch.sectionId !== currentSec.id || isArchived) return
    const snap = lastLayoutSwitch
    setLastLayoutSwitch(null)
    setDraftLayoutId(snap.fromLayoutId)
    setDraftContentModel(snap.prevCm)
    setDraftTable(snap.prevTable)
    setSelectedBlockId(null)
    await flushSave({ layoutId: snap.fromLayoutId, contentModel: snap.prevCm, table: snap.prevTable })
    setNotice(`已撤回切换，恢复至「${snap.fromLayoutName}」。`)
  }

  const handleCopySnapshotText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('已复制到剪贴板。')
    } catch {
      setNotice('请手动选中复制该段内容。')
    }
  }

  // Upload project-scoped photo, per-card thumbnail, OR personalized SVG/PNG vector graphic
  const handleUploadSectionMedia = async (key: string, file: File) => {
    if (isArchived) return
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
      const targetNode = boundLayout?.smartSpec?.root
        ? findEffectiveBoxNode(boundLayout.smartSpec.root, nodeId, latestDraftRef.current.contentModel.blocks)
        : null
      mutateCm(prev => {
        const curBlocks = { ...(prev.blocks || {}) }
        curBlocks[nodeId] = { ...(curBlocks[nodeId] || {}), ...patch }
        const next: PcContentModel = { ...prev, blocks: curBlocks }
        const stdTblNode = findStandardsTable(boundLayout)
        const patchHasRatingMatrix = Boolean(
          (currentSec?.code === 'standards' && stdTblNode && nodeId === stdTblNode.id) ||
          (patch.headers && findRatingMatrixCols(patch.headers)),
        )
        if (patchHasRatingMatrix && patch.rows) {
          const form = buildInitialV4Form({
            ...currentSec!,
            contentModel: prev,
            table: latestDraftRef.current.table,
          }, boundLayout)
          const rCols = findRatingMatrixCols(patch.headers || curBlocks[nodeId]?.headers || targetNode?.headers || [])
          const evalColIdx = rCols && rCols.evalCol >= 0 ? rCols.evalCol : 1
          const ratings: Record<string, PcV4Rating> = {}
          for (const row of patch.rows) {
            const key = String(row?.[0] || '').trim()
            const grade = String(row?.[evalColIdx] || '').trim().toUpperCase()
            if (key && V4_RATING_OPTIONS.includes(grade as PcV4Rating)) ratings[key] = grade as PcV4Rating
          }
          next.v4Form = { ...form, ratings }
        }
        // Mirror primary summary/list fields within current layout
        if (targetNode?.semanticRole === 'summary') {
          if (patch.text !== undefined) {
            next.headline = patch.text
          } else if (patch.runs !== undefined) {
            next.headline = patch.runs.map(r => r.text || '').join('')
          }
        }
        if (targetNode?.semanticRole === 'primary-list' && patch.items !== undefined) {
          next.items = patch.items.map(x => ({ title: x.title || x.badge, metric: x.metric, desc: x.desc, tone: x.tone, iconId: x.iconId }))
        }
        return next
      })
    },
    [boundLayout, currentSec, mutateCm],
  )

  const armUndoDeleteNotice = useCallback((deletedSections: Record<string, unknown>[], msg: string) => {
    if (undoDeleteTimerRef.current) {
      window.clearTimeout(undoDeleteTimerRef.current)
      undoDeleteTimerRef.current = null
    }
    if (deletedSections.length > 0) {
      setLastDeletedSnap({ sections: deletedSections, count: deletedSections.length })
      undoDeleteTimerRef.current = window.setTimeout(() => {
        setLastDeletedSnap(null)
        undoDeleteTimerRef.current = null
      }, 10000)
    }
    setNotice(msg)
  }, [])

  // Add / duplicate / delete / batch_delete / restore sections
  const handleAddSection = async (payload: AddPagePayload) => {
    if (!payload.title.trim() || isArchived) return
    setAddPageBusy(true)
    setError('')
    try {
      const updated = await pcPost<PcProjectDetail & { createdSectionId?: string }>(
        `/projects/${project.id}/sections`,
        {
          action: 'create',
          title: payload.title.trim(),
          chapter: payload.chapter.trim() || '04 产品竞争力',
          layoutId: payload.layoutId || undefined,
          layoutType: payload.layoutType || undefined,
          editorMode: payload.editorMode || undefined,
          code: payload.code || undefined,
          guidance: payload.guidance || undefined,
          insertStrategy: payload.insertStrategy || undefined,
        },
      )
      onProjectChange(updated)
      setAddSectionOpen(false)
      const nextId = updated.createdSectionId || updated.sections[updated.sections.length - 1]?.id || selectedId
      setSelectedId(nextId)
      setNotice(`已添加页面「${payload.title.trim()}」并插入「${payload.chapter.trim()}」。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAddPageBusy(false)
    }
  }

  const reorderPage = async (fromId: string, toId: string, after = false) => {
    if (fromId === toId || isArchived || reorderBusy) return
    const baseOrder = project.sections.map(section => section.id)
    if (!baseOrder.includes(fromId) || !baseOrder.includes(toId)) return
    const order = baseOrder.filter(id => id !== fromId)
    order.splice(order.indexOf(toId) + (after ? 1 : 0), 0, fromId)
    if (order.every((id, index) => id === baseOrder[index])) return
    setReorderBusy(true)
    try {
      if (!(await finishPendingSaves())) return
      const update = await pcPost<PcProjectDetail>('/projects/' + project.id + '/sections', { action: 'reorder', order, baseOrder })
      onProjectChange(update)
      setNotice('已调整幻灯片顺序。')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setReorderBusy(false)
    }
  }

  const pageReorderHandlers = (id: string) => isArchived ? {} : {
    draggable: !reorderBusy,
    onDragStart: (event: React.DragEvent<HTMLElement>) => {
      draggedSectionRef.current = id
      event.dataTransfer.setData('text/plain', id)
      event.dataTransfer.effectAllowed = 'move'
    },
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      if (draggedSectionRef.current && draggedSectionRef.current !== id) event.preventDefault()
    },
    onDrop: (event: React.DragEvent<HTMLElement>) => {
      const from = draggedSectionRef.current
      if (!from) return
      event.preventDefault()
      draggedSectionRef.current = null
      const box = event.currentTarget.getBoundingClientRect()
      const horizontal = Boolean(event.currentTarget.closest('.pc-filmstrip'))
      const after = horizontal ? event.clientX > box.left + box.width / 2 : event.clientY > box.top + box.height / 2
      void reorderPage(from, id, after)
    },
    onDragEnd: () => { draggedSectionRef.current = null },
  }

  const handleDuplicateOrDelete = async (action: 'duplicate' | 'delete', sid: string) => {
    if (!(await finishPendingSaves())) return
    const targetSec = project.sections.find(s => s.id === sid)
    if (action === 'delete') {
      const isCov = targetSec && (targetSec.code === 'cover' || targetSec.layout_type === 'cover')
      const confirmMsg = isCov
        ? `「${targetSec.title}」是整份企划的封面页，确认要删除吗？（删除后可在提示条撤销或通过「+ 加页 → 补回标准页」找回）`
        : `确认删除页面「${targetSec?.title || '当前页'}」？（删除后可撤销，标准页也可随时补回）`
      if (!window.confirm(confirmMsg)) return
    }
    setDeleteBusy(true)
    setError('')
    try {
      const updated = await pcPost<
        PcProjectDetail & { createdSectionId?: string; deletedSections?: Record<string, unknown>[] }
      >(`/projects/${project.id}/sections`, { action, sectionId: sid })
      onProjectChange(updated)
      if (action === 'duplicate' && updated.createdSectionId) {
        setSelectedId(updated.createdSectionId)
        setNotice(`已复制页面「${targetSec?.title || ''}」。`)
      }
      if (action === 'delete') {
        setSelectedDeleteIds(prev => prev.filter(id => id !== sid))
        if (sid === currentSec?.id) {
          const oldIdx = project.sections.findIndex(s => s.id === sid)
          const fallback = updated.sections[Math.min(oldIdx, updated.sections.length - 1)] || updated.sections[0]
          setSelectedId(fallback?.id || '')
        }
        armUndoDeleteNotice(
          updated.deletedSections || [],
          `已删除页面「${targetSec?.title || ''}」，10 秒内可点击右侧「撤销删除」恢复。`,
        )
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  const handleBatchDeleteSections = async (ids: string[], scopeLabel?: string) => {
    const uniqueIds = [...new Set(ids)].filter(id => project.sections.some(s => s.id === id))
    if (uniqueIds.length === 0 || isArchived) return
    const targetSecs = project.sections.filter(s => uniqueIds.includes(s.id))
    const hasCover = targetSecs.some(s => s.code === 'cover' || s.layout_type === 'cover')
    const previewNames = targetSecs.slice(0, 4).map(s => `「${s.title}」`).join('、')
    const suffix = targetSecs.length > 4 ? ` 等共 ${targetSecs.length} 页` : ''
    const coverWarn = hasCover ? '\n注意：所选页面包含「封面页」。' : ''
    const promptText = scopeLabel
      ? `确认删减${scopeLabel}（共 ${uniqueIds.length} 页：${previewNames}${suffix}）？${coverWarn}\n删除后支持撤销，V4.0 标准页也可在「+ 加页」随时补回。`
      : `确认批量删减已选的 ${uniqueIds.length} 个页面（${previewNames}${suffix}）？${coverWarn}\n删除后支持撤销，V4.0 标准页也可在「+ 加页」随时补回。`
    if (!window.confirm(promptText)) return

    setDeleteBusy(true)
    setError('')
    try {
      const updated = await pcPost<PcProjectDetail & { deletedSections?: Record<string, unknown>[] }>(
        `/projects/${project.id}/sections`,
        { action: 'batch_delete', sectionIds: uniqueIds },
      )
      onProjectChange(updated)
      setSelectedDeleteIds(prev => prev.filter(id => !uniqueIds.includes(id)))
      if (currentSec && uniqueIds.includes(currentSec.id)) {
        setSelectedId(updated.sections[0]?.id || '')
      }
      if (updated.sections.length === 0) setManageDeleteMode(false)
      armUndoDeleteNotice(
        updated.deletedSections || [],
        `已批量删减 ${uniqueIds.length} 个页面，10 秒内可点击右侧「撤销删除」恢复。`,
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  const handleUndoDeleteSections = async () => {
    if (!lastDeletedSnap?.sections.length || isArchived) return
    setDeleteBusy(true)
    setError('')
    try {
      const updated = await pcPost<PcProjectDetail & { restoredSectionIds?: string[] }>(
        `/projects/${project.id}/sections`,
        { action: 'restore', sections: lastDeletedSnap.sections },
      )
      onProjectChange(updated)
      if (updated.restoredSectionIds?.[0]) {
        setSelectedId(updated.restoredSectionIds[0])
      }
      if (undoDeleteTimerRef.current) {
        window.clearTimeout(undoDeleteTimerRef.current)
        undoDeleteTimerRef.current = null
      }
      const cnt = lastDeletedSnap.count
      setLastDeletedSnap(null)
      setNotice(`已恢复刚删除的 ${cnt} 个页面（原内容与版式已完整保留）。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setDeleteBusy(false)
    }
  }

  const handleSyncDividerLayout = async (targetLid: string, layoutName?: string) => {
    if (isArchived) return
    setSyncingDividers(true)
    setError('')
    try {
      const updated = await pcPost<PcProjectDetail & { syncedDividerCount?: number }>(
        `/projects/${project.id}/sections`,
        { action: 'sync_divider_layout', layoutId: targetLid },
      )
      onProjectChange(updated)
      if (currentSec && isDividerSection(currentSec)) {
        setDraftLayoutId(targetLid)
      }
      setNotice(
        `已将全稿 ${updated.syncedDividerCount || 0} 张章节过渡页统一同步为「${layoutName || '当前所选风格'}」（各章编号与标题已自动保留）。`,
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSyncingDividers(false)
    }
  }

  // Export native .pptx & upload WPS final
  const handleExportPptx = async () => {
    if (!(await finishPendingSaves())) return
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
    if (!project.research_publication_id && !project.research_project_id) return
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

  // Keep the outline in deck order when individual pages move across chapter boundaries.
  const chapters = useMemo(() => {
    const ordered: [string, PcSection[]][] = []
    for (const section of project.sections) {
      const last = ordered.at(-1)
      if (last?.[0] === section.chapter) last[1].push(section)
      else ordered.push([section.chapter, [section]])
    }
    return ordered
  }, [project.sections])

  const filteredChapters = useMemo(() => {
    const q = treeSearch.trim().toLowerCase()
    if (!q) return chapters
    const out: [string, PcSection[]][] = []
    for (const [chName, secs] of chapters) {
      if (chName.toLowerCase().includes(q)) {
        out.push([chName, secs])
        continue
      }
      const matched = secs.filter(
        s => s.title.toLowerCase().includes(q) || (s.guidance || '').toLowerCase().includes(q),
      )
      if (matched.length > 0) out.push([chName, matched])
    }
    return out
  }, [chapters, treeSearch])

  const boundForCurrentPage = useMemo(() => {
    if (!currentSec) return elasticLayouts.filter(l => !isFrameLayout(l))
    const code = currentSec.code
    const isCov = code === 'cover' || currentSec.layout_type === 'cover'
    const isDiv = isDividerSection(currentSec)
    const isFrm = isCov || isDiv || code === 'toc' || code === 'ending' || currentSec.layout_type === 'toc' || currentSec.layout_type === 'ending'
    const defId = sectionDefaults[code] || ''
    const customOrd = sectionOrders[code] || []
    const ordMap = new Map(customOrd.map((id, idx) => [id, idx]))
    const matched = elasticLayouts.filter(
      l =>
        (l.recommendedSections || []).includes(code) ||
        l.id === defId ||
        (isDiv && isDividerLayout(l)) ||
        (isCov && (l.layout_type || '').startsWith('cover')),
    )
    const bodyPool = elasticLayouts.filter(l => !isFrameLayout(l))
    const list = matched.length > 0 || isFrm ? [...matched] : [...bodyPool]
    list.sort((a, b) => {
      if (a.id === defId && b.id !== defId) return -1
      if (b.id === defId && a.id !== defId) return 1
      const oa = ordMap.has(a.id) ? ordMap.get(a.id)! : 9999
      const ob = ordMap.has(b.id) ? ordMap.get(b.id)! : 9999
      if (oa !== ob) return oa - ob
      if (Boolean(a.builtin) !== Boolean(b.builtin)) return Number(Boolean(a.builtin)) - Number(Boolean(b.builtin))
      return a.name.localeCompare(b.name, 'zh-CN')
    })
    return list
  }, [elasticLayouts, currentSec, sectionDefaults, sectionOrders])

  const effectiveDraftCm = useMemo(() => {
    if (!currentSec || !isDividerSection(currentSec)) return draftContentModel
    return resolveEffectiveDividerContent(currentSec, draftContentModel, project.sections)
  }, [currentSec, draftContentModel, project.sections])

  const activeV4Form = useMemo<PcV4PageForm | null>(() => {
    if (!currentSec) return null
    if (boundLayout?.smartSpec && !FIXED_SPECIAL_FORM_CODES.has(currentSec.code)) {
      const hydrated = hydrateV4FormFromCanvas(currentSec, boundLayout, effectiveDraftCm, draftTable)
      if (hydrated && hydrated.fields.length > 0) return hydrated
    }
    return buildInitialV4Form({
      ...currentSec,
      title: draftTitle,
      contentModel: effectiveDraftCm,
      table: draftTable,
    })
  }, [currentSec, boundLayout, draftTitle, effectiveDraftCm, draftTable])

  const handleV4FormChange = useCallback(
    (nextForm: PcV4PageForm) => {
      if (isArchived) return
      const withoutObjects = (form: PcV4PageForm) => {
        const { updatedAt: _updatedAt, fields, ...properties } = form
        return { ...properties, fields: fields.filter(field => !field.freeItemId) }
      }
      const linkedOnly = Boolean(activeV4Form && JSON.stringify(withoutObjects(activeV4Form)) === JSON.stringify(withoutObjects(nextForm)))
      const { nextCm, nextTable } = projectV4FormToSlide(
        nextForm,
        latestDraftRef.current.contentModel,
        latestDraftRef.current.table,
        boundLayout,
        linkedOnly,
      )
      setUndoCmStack(stack => [...stack.slice(-29), cloneContentModel(latestDraftRef.current.contentModel)])
      setRedoCmStack([])
      latestDraftRef.current = {
        ...latestDraftRef.current,
        contentModel: nextCm,
        table: nextTable,
      }
      setDraftContentModel(nextCm)
      setDraftTable(nextTable)
      scheduleSave()
    },
    [activeV4Form, boundLayout, scheduleSave, isArchived],
  )

  const selectedGptBatchPages = useMemo<GptBatchPageSpec[]>(() => {
    const usedKeys = new Set<string>()
    return enabledSections.map((sec, idx) => {
      const isCur = sec.id === currentSec?.id
      const effLay = isCur ? boundLayout : resolveLayoutForSection(sec)
      const effCm = isCur ? draftContentModel : (sec.contentModel || {})
      const effTbl = isCur ? draftTable : (sec.table || {})
      const effTitle = isCur ? draftTitle : sec.title
      const effSec = isCur ? { ...sec, title: effTitle, contentModel: effCm, table: effTbl } : sec
      const hydrated = isCur && activeV4Form
        ? activeV4Form
        : hydrateV4FormFromCanvas(effSec, effLay, effCm, effTbl) || buildInitialV4Form(effSec, effLay)

      const baseKey = (sec.code || `page_${idx + 1}`).trim()
      let pageKey = baseKey
      let suffix = 2
      while (usedKeys.has(pageKey)) {
        pageKey = `${baseKey}_${suffix}`
        suffix += 1
      }
      usedKeys.add(pageKey)

      const isFrame =
        sec.code === 'cover' ||
        sec.code === 'toc' ||
        sec.code === 'ending' ||
        sec.code.startsWith('divider-') ||
        sec.layout_type === 'cover' ||
        sec.layout_type === 'toc' ||
        sec.layout_type === 'divider' ||
        sec.layout_type === 'ending'

      return {
        sectionId: sec.id,
        pageKey,
        pageNo: idx + 1,
        chapter: sec.chapter,
        code: sec.code,
        title: effTitle,
        guidance: sec.guidance || catalogByCode[sec.code]?.guidance || '',
        isFramePage: isFrame,
        filled: hasUserFilledV4Content(hydrated, effCm, effTbl),
        form: hydrated,
        boundLayout: effLay,
      }
    })
  }, [
    enabledSections,
    currentSec?.id,
    boundLayout,
    draftContentModel,
    draftTable,
    draftTitle,
    activeV4Form,
    resolveLayoutForSection,
    catalogByCode,
  ])

  const handleApplyBatchGptForms = useCallback(
    async (results: GptBatchApplyPageResult[], summaryMsg: string) => {
      if (isArchived || results.length === 0) return
      setError('')
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      const secById = new Map(project.sections.map(s => [s.id, s]))
      const savedById = new Map<string, PcSection>()

      for (const item of results) {
        const sec = secById.get(item.sectionId)
        if (!sec) continue
        const isCur = sec.id === currentSec?.id
        const effLay = isCur ? boundLayout : resolveLayoutForSection(sec)
        const effCm = isCur ? latestDraftRef.current.contentModel : (sec.contentModel || {})
        const effTbl = isCur ? latestDraftRef.current.table : (sec.table || {})
        const effTitle = isCur ? latestDraftRef.current.title : sec.title
        const effLayoutId = isCur ? latestDraftRef.current.layoutId : (sec.layout_id || effLay?.id || '')
        const effLocked = isCur ? latestDraftRef.current.layoutLocked : Boolean(sec.layoutLocked)

        const { nextCm, nextTable } = projectV4FormToSlide(item.nextForm, effCm, effTbl, effLay)
        const saved = await pcPost<PcSection>(
          `/projects/${project.id}/sections/${sec.id}`,
          {
            revision: sec.revision,
            title: effTitle,
            layoutId: effLayoutId,
            layoutLocked: effLocked,
            table: nextTable,
            contentModel: nextCm,
          },
          { retryOnNetworkError: true },
        )
        savedById.set(saved.id, saved)
      }

      if (savedById.size > 0) {
        onProjectChange({
          ...project,
          sections: project.sections.map(s => savedById.get(s.id) || s),
        })
        const curSaved = currentSec ? savedById.get(currentSec.id) : undefined
        if (curSaved) {
          const nextCm = curSaved.contentModel || {}
          const nextTbl = curSaved.table || {}
          latestDraftRef.current = {
            ...latestDraftRef.current,
            contentModel: nextCm,
            table: nextTbl,
          }
          setDraftContentModel(nextCm)
          setDraftTable(nextTbl)
          dirtyRef.current = false
          setSaveState('saved')
          setLastSavedAt(curSaved.updated)
        }
        setNotice(summaryMsg)
      }
    },
    [project, currentSec, boundLayout, resolveLayoutForSection, onProjectChange],
  )

  const handleFillLayoutSamples = useCallback(() => {
    if (!activeV4Form) return
    if (boundLayout?.smartSpec) {
      const prevCm = latestDraftRef.current.contentModel
      const cleanCm: PcContentModel = prevCm.layoutSnapshots
        ? { layoutSnapshots: prevCm.layoutSnapshots }
        : {}
      const cleanTbl: PcTableData = {}
      latestDraftRef.current = {
        ...latestDraftRef.current,
        contentModel: cleanCm,
        table: cleanTbl,
      }
      setDraftContentModel(cleanCm)
      setDraftTable(cleanTbl)
      scheduleSave()
      setNotice('已恢复当前版式默认原文。')
      return
    }
    const filled = fillV4FormWithSamples(activeV4Form)
    handleV4FormChange(filled)
    setNotice('已恢复当前版式原文，您可以直接修改。')
  }, [activeV4Form, boundLayout, handleV4FormChange, scheduleSave])

  const handleClearFormValues = useCallback(() => {
    if (!activeV4Form) return
    const cleared = clearV4FormValues(activeV4Form)
    handleV4FormChange(cleared)
    setNotice('已清空当前页内容，保持空白（点「恢复版式原文」可恢复样例）。')
  }, [activeV4Form, handleV4FormChange])

  const isCurrentDivider = Boolean(currentSec && isDividerSection(currentSec))
  const starredLayoutsForPage = useMemo(() => {
    const starredPool = elasticLayouts.filter(l => starredIds.includes(l.id))
    if (isFramePage) {
      const boundIdSet = new Set(boundForCurrentPage.map(l => l.id))
      return starredPool.filter(l => boundIdSet.has(l.id))
    }
    return starredPool.filter(l => !isFrameLayout(l))
  }, [elasticLayouts, starredIds, isFramePage, boundForCurrentPage])

  const catalogTitleByCode = useMemo(() => {
    const map: Record<string, string> = {}
    for (const [code, item] of Object.entries(catalogByCode)) {
      map[code] = item.title
    }
    return map
  }, [catalogByCode])

  const otherLayoutSnapshots = useMemo(() => {
    const snaps = draftContentModel.layoutSnapshots || {}
    return Object.entries(snaps)
      .map(([lid, snap]) => extractSnapshotReuseData(lid, snap, layoutMap.get(lid) || null))
      .sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))
  }, [draftContentModel.layoutSnapshots, layoutMap])

  // Resolve 3-Zone Chrome for any section (global header + background, skips cover/toc/divider/ending)
  const resolveSectionChrome = (sec: PcSection, secTitle: string, seqNo: number): SlideChromeSpec | null => {
    if (
      sec.code === 'cover' ||
      sec.code === 'toc' ||
      sec.code === 'ending' ||
      sec.code.startsWith('divider-') ||
      sec.layout_type === 'cover' ||
      sec.layout_type === 'toc' ||
      sec.layout_type === 'divider' ||
      sec.layout_type === 'ending'
    ) return null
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
    const baseCm = isCur ? draftContentModel : (sec.contentModel || {})
    const sourceCm = !lay && (sec.code === 'cover' || sec.layout_type === 'cover')
      ? withEditableDefaultCover(baseCm, project.name, sec.guidance)
      : baseCm
    const cm = isDividerSection(sec) ? resolveEffectiveDividerContent(sec, sourceCm, project.sections) : sourceCm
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
        useExternalFreeOverlay={interactive && !compact}
        onIconClick={
          interactive && !compact && !isArchived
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
          interactive && lay?.smartSpec && !isArchived
            ? (nextHeadline, headlineRuns) => mutateCm(prev => ({ ...prev, headline: nextHeadline, headlineRuns }))
            : undefined
        }
        onSmartHeroChange={
          interactive && lay?.smartSpec && !isArchived
            ? patch => mutateCm(prev => ({ ...prev, ...patch }))
            : undefined
        }
        onSmartItemChange={
          interactive && lay?.smartSpec && !isArchived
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
          interactive && lay?.smartSpec?.root && !isArchived
            ? handleBoxOverrideChange
            : undefined
        }
        onExpandTable={
          interactive && !compact
            ? targetId => {
                if (lay?.smartSpec?.root) {
                  setExpandedTableTarget({ mode: 'box', nodeId: targetId })
                } else {
                  setExpandedTableTarget({ mode: 'legacy', blockId: targetId })
                }
              }
            : undefined
        }
        onTableNotice={interactive && !compact ? setNotice : undefined}
        onLegacyTableChange={
          interactive && !lay?.smartSpec?.root && !isArchived
            ? patch => {
                setDraftTable({ headers: patch.headers, rows: patch.rows })
                scheduleSave()
              }
            : undefined
        }
        onHeaderTitleChange={
          interactive && !isArchived
            ? nextTitle => {
                setDraftTitle(nextTitle)
                scheduleSave()
              }
            : undefined
        }
        chrome={chromeSpec}
        imageOverrides={cm.images}
        onImageClick={interactive && !isArchived ? key => triggerPhotoUpload(key || 'photo') : undefined}
        onGraphicClick={interactive && !isArchived ? () => graphicUploadRef.current?.click() : undefined}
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

  // Materialize editable items array for right content replacement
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
  const primaryHex = cleanHexColor(activeTheme.accentPrimary, '#2B60FF') // audit-token-ignore: PPT 文档主题色默认值
  const selectedFocusLabel = useMemo(() => {
    if (!selectedTarget || !selectedBlock) return ''
    const baseName =
      selectedBlock.label ||
      SMART_BOX_TYPE_LABELS[selectedBlock.type as keyof typeof SMART_BOX_TYPE_LABELS] ||
      SMART_BLOCK_CATALOG.find(d => d.type === selectedBlock.type)?.label ||
      selectedBlock.type
    if (selectedTarget.part === 'icon') {
      if (selectedBlock.type === 'group' || selectedBlock.type === 'split-bar' || selectedBlock.type === 'shape') return `${baseName} · 矢量图标`
      return `${baseName} · 第 ${(selectedTarget.itemIdx ?? 0) + 1} 项矢量图标`
    }
    if (selectedTarget.level === 'free') return baseName
    if (selectedTarget.level === 'block') return baseName
    if (selectedBlock.type === 'group' || selectedBlock.type === 'split-bar' || selectedBlock.type === 'shape' || selectedBlock.type === 'text' || selectedBlock.type === 'photo') {
      return `${baseName} · ${selectedTarget.part ? SUB_PART_LABELS[selectedTarget.part] : '内容'}`
    }
    const idx = (selectedTarget.itemIdx ?? 0) + 1
    if (selectedTarget.level === 'item') return `${baseName} · 卡片 ${idx}`
    return `${baseName} · 卡片 ${idx} · ${selectedTarget.part ? SUB_PART_LABELS[selectedTarget.part] : '元素'}`
  }, [selectedTarget, selectedBlock])

  const isFocusedInspector = Boolean(selectedTarget && selectedBlock)

  const resolveBoxTableState = (node: SmartBoxNode) => {
    const ov = effectiveDraftCm.blocks?.[node.id] || {}
    const nodeHeaders = node.headers || []
    const nodeRows = node.rows || []
    const v4FormObj = (effectiveDraftCm as { v4Form?: { sectionCode?: string; ratings?: Record<string, string> } }).v4Form
    const stdRatings = v4FormObj?.sectionCode === 'standards' && v4FormObj.ratings && typeof v4FormObj.ratings === 'object'
      ? v4FormObj.ratings
      : null
    const nodeRatingCols = findRatingMatrixCols(nodeHeaders)
    const isRatingMatrix = Boolean(nodeRatingCols && nodeRows.length >= 6)
    const hasNodeOv = Boolean((ov.headers && ov.headers.length > 0) || (ov.rows && ov.rows.length > 0))
    const hasProjRows = !hasNodeOv && Boolean(draftTable.headers?.length && draftTable.rows?.some(r => r.some(c => String(c || '').trim().length > 0)))
    const hasFullProjMatrix = hasProjRows && Boolean(draftTable.headers && findRatingMatrixCols(draftTable.headers))
    const useStandardsAuto = isRatingMatrix && !hasNodeOv && !hasFullProjMatrix && Boolean(stdRatings || (nodeRatingCols && nodeRatingCols.evalCol < 0))

    let headers: string[]
    let rows: string[][]
    if (useStandardsAuto && nodeRatingCols) {
      const evalHdr = nodeRatingCols.evalCol >= 0 ? nodeHeaders[nodeRatingCols.evalCol] : '等级评估'
      headers = [
        nodeHeaders[0] || '维度',
        evalHdr,
        nodeHeaders[nodeRatingCols.d],
        nodeHeaders[nodeRatingCols.c],
        nodeHeaders[nodeRatingCols.b],
        nodeHeaders[nodeRatingCols.a],
      ]
      rows = nodeRows.map(nr => {
        const dim = String(nr[0] || '').trim()
        const grade = String(stdRatings?.[dim] || (nodeRatingCols.evalCol >= 0 ? nr[nodeRatingCols.evalCol] : '') || 'B').trim()
        return [
          nr[0] || '',
          grade,
          nr[nodeRatingCols.d] || '',
          nr[nodeRatingCols.c] || '',
          nr[nodeRatingCols.b] || '',
          nr[nodeRatingCols.a] || '',
        ]
      })
    } else {
      headers = hasNodeOv
        ? (ov.headers?.length ? ov.headers : (nodeHeaders.length ? nodeHeaders : ['维度', '内容']))
        : (hasProjRows ? draftTable.headers! : (nodeHeaders.length ? nodeHeaders : (draftTable.headers || ['维度', '内容'])))
      rows = hasNodeOv
        ? (ov.rows || (nodeRows.length ? nodeRows : []))
        : (hasProjRows ? draftTable.rows! : (nodeRows.length ? nodeRows : []))
      const rCols = findRatingMatrixCols(headers)
      if (rCols && rCols.evalCol >= 0 && rCols.evalCol !== 1) {
        headers = [headers[0], headers[rCols.evalCol], headers[rCols.d], headers[rCols.c], headers[rCols.b], headers[rCols.a]]
        rows = rows.map(r => [r[0] || '', r[rCols.evalCol] || '', r[rCols.d] || '', r[rCols.c] || '', r[rCols.b] || '', r[rCols.a] || ''])
      }
    }

    const hasCustomColWidths = Array.isArray(ov.colWidths) && ov.colWidths.length === headers.length
    const colWidths = hasCustomColWidths
      ? ov.colWidths
      : (Array.isArray(node.colWidths) && node.colWidths.length === headers.length ? node.colWidths : undefined)
    const policy = detectTablePolicy({
      headers,
      rows,
      explicitKind: node.tableKind || (isRatingMatrix ? 'rating-matrix' : undefined),
      explicitLockedCols: node.lockedCols,
    })
    return { headers, rows, colWidths, hasCustomColWidths, policy, isRatingMatrix }
  }

  const expandedTableState = useMemo(() => {
    if (!expandedTableTarget) return null
    if (expandedTableTarget.mode === 'box') {
      if (!boundLayout?.smartSpec?.root) return null
      const node = findEffectiveBoxNode(boundLayout.smartSpec.root, expandedTableTarget.nodeId, effectiveDraftCm.blocks)
      if (!node || node.type !== 'table') return null
      const resolved = resolveBoxTableState(node)
      return {
        mode: 'box' as const,
        nodeId: node.id,
        title: node.label?.trim() || node.title?.trim() || SMART_BOX_TYPE_LABELS.table,
        tableKind: node.tableKind || (resolved.isRatingMatrix ? ('rating-matrix' as const) : undefined),
        lockedCols: node.lockedCols,
        ...resolved,
      }
    }
    const headers = draftTable.headers?.length
      ? draftTable.headers
      : (boundLayout?.smartSpec?.defaultContent?.tableHeaders || ['维度', '内容'])
    const rows = draftTable.rows?.length
      ? draftTable.rows
      : (boundLayout?.smartSpec?.defaultContent?.tableRows || [])
    return {
      mode: 'legacy' as const,
      nodeId: expandedTableTarget.blockId,
      title: '数据表格',
      headers,
      rows,
      colWidths: undefined,
      hasCustomColWidths: false,
      tableKind: undefined,
      lockedCols: undefined,
      policy: detectTablePolicy({ headers, rows }),
    }
  }, [expandedTableTarget, boundLayout, effectiveDraftCm, draftTable])

  return (
    <div className={`pc-studio ${fullscreenEdit ? 'is-fullscreen' : ''}`} aria-label="企划演示工作室">
      {/* ==================== 1. 顶部精简导航条（Scheme A 悬浮白卡） ==================== */}
      <header className="pc-studio-topbar">
        {/* 左侧：返回、目录折叠、项目名、真实保存状态、撤销/重做 */}
        <div className="flex min-w-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-2 text-xs text-foreground"
            onClick={async () => {
              if (!(await finishPendingSaves())) return
              onBack()
            }}
          >
            <ArrowLeft className="size-3.5" />
            返回
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="size-8 p-0 text-muted-foreground hover:text-foreground"
            title={treeHidden ? '展开页面目录' : '收起页面目录'}
            aria-label={treeHidden ? '展开页面目录' : '收起页面目录'}
            onClick={() => setTreeHidden(v => !v)}
          >
            {treeHidden ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          </Button>
          <span className="h-4 w-px shrink-0 bg-border" aria-hidden="true" />
          <h1 className="max-w-52 truncate text-sm font-bold text-foreground" title={project.name}>
            {project.name}
          </h1>
          {wf ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] font-semibold tabular-nums">
                {wf.version}
              </Badge>
              <StatusDot domain="research-stage" value={wfStage} className="text-xs">
                {wfStage === 'content' ? '企划中' : undefined}
              </StatusDot>
            </div>
          ) : null}
          <SaveStatusPill state={saveState} lastSavedAt={lastSavedAt} />
          {!isArchived ? (
            <div className="flex items-center gap-0.5 pl-1">
              <button
                type="button"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
                disabled={undoCmStack.length === 0}
                title="撤销 (Cmd/Ctrl+Z)"
                aria-label="撤销"
                onClick={handleUndoCm}
              >
                <Undo2 className="size-3.5" />
              </button>
              <button
                type="button"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30"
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

        {/* 右侧：总体风格、生成内容指令、导入内容、本页历史、导出 PPT、留档记录 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative" ref={themePopRef}>
            <button
              type="button"
              className={`pc-theme-trigger ${themePopoverOpen ? 'is-open' : ''}`}
              aria-label="总体风格设置"
              aria-expanded={themePopoverOpen}
              onClick={() => setThemePopoverOpen(v => !v)}
            >
              <span className="flex items-center -space-x-1">
                <span className="size-3.5 rounded-full border border-card shadow-2xs" style={{ backgroundColor: primaryHex }} />
                <span
                  className="size-3.5 rounded-full border border-card shadow-2xs"
                  style={{ backgroundColor: cleanHexColor(activeTheme.accentSecondary, '#0EA5E9') }} // audit-token-ignore: PPT 文档主题色样例，独立于平台主题
                />
              </span>
              <span>总体风格</span>
              {selectedHeader || selectedBackground ? (
                <span className="text-[11px] font-normal text-muted-foreground">
                  · {[selectedHeader ? '页眉' : '', selectedBackground ? '背景' : ''].filter(Boolean).join('/')}
                </span>
              ) : null}
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </button>

            <PlanningCenterGlobalStylePopover
              open={themePopoverOpen}
              activeTheme={activeTheme}
              activePacks={activePacks}
              activeHeaders={activeHeaders}
              activeBackgrounds={activeBackgrounds}
              selectedPackId={project.theme_pack_id || ''}
              selectedHeaderId={project.header_id || ''}
              selectedBackgroundId={project.background_id || ''}
              disabled={isArchived}
              onSelectThemePack={pk =>
                void switchGlobalAppearance({ themePackId: pk.id }, `已切换全稿主题配色为「${pk.name.replace(/^内置\s*·\s*/, '')}」。`)
              }
              onSelectHeader={hdr =>
                void switchGlobalAppearance(
                  { headerId: hdr ? hdr.id : '' },
                  hdr ? `已应用全稿页眉「${hdr.name}」。` : '已切回默认极简页眉。',
                )
              }
              onSelectBackground={bg =>
                void switchGlobalAppearance(
                  { backgroundId: bg ? bg.id : '' },
                  bg ? `已切换全稿背景为「${bg.name}」。` : '已恢复纯净白底背景。',
                )
              }
              onClose={() => setThemePopoverOpen(false)}
            />
          </div>

          {!isArchived ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs font-medium"
                onClick={() => {
                  setGptModalMode(selectedGptBatchPages.length > 0 ? 'batch' : 'single')
                  setGptModalFocus('prompt')
                  setGptModalOpen(true)
                }}
              >
                <Sparkles className="size-3.5 text-primary" />
                生成内容指令
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs font-medium"
                onClick={() => {
                  setGptModalMode(selectedGptBatchPages.length > 0 ? 'batch' : 'single')
                  setGptModalFocus('import')
                  setGptModalOpen(true)
                }}
              >
                <Upload className="size-3.5 text-primary" />
                导入内容
              </Button>
            </>
          ) : null}

          <Button
            size="sm"
            variant={historyDrawerOpen ? 'secondary' : 'ghost'}
            className="h-8 gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setHistoryDrawerOpen(true)}
          >
            <History className="size-3.5" />
            本页历史
          </Button>

          <Button
            size="sm"
            variant={wf && wfStage === 'content' && !isArchived ? 'outline' : 'default'}
            className="h-8 gap-1.5 px-3 text-xs font-semibold"
            disabled={exporting}
            onClick={() => void handleExportPptx()}
          >
            <Download className="size-3.5" />
            {exporting ? '导出中…' : '导出 PPT'}
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="size-8 p-0 text-muted-foreground hover:text-foreground"
            title={`导出记录与桌面留档 (${project.exports.length})`}
            aria-label={`导出记录与桌面留档 (${project.exports.length})`}
            onClick={() => setExportsModalOpen(true)}
          >
            <Archive className="size-3.5" />
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 px-3 text-xs font-semibold"
            onClick={() => setAiOpen(true)}
          >
            <Sparkles className="size-3.5" />
            AI 规划建议
          </Button>

          {wf ? (
            <>
              <PlanningOutput
                compact
                pid={project.id}
                exportsHint={project.exports}
                onChanged={reloadProject}
              />
              {handoffEstablished ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 px-3 text-xs font-semibold"
                  onClick={() => setHandoffOpen(true)}
                >
                  <ClipboardList className="size-3.5" />
                  需求交接{handoffPending > 0 ? `（${handoffPending}）` : ''}
                </Button>
              ) : null}
              {wfStage === 'content' && !isArchived ? (
                <Button
                  size="sm"
                  className="h-8 gap-1.5 px-3 text-xs font-semibold"
                  onClick={() => setSubmitReviewOpen(true)}
                >
                  <ClipboardCheck className="size-3.5" />
                  发起评审
                </Button>
              ) : wfStage !== 'done' && project.review_id ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 px-3 text-xs font-semibold"
                  onClick={() => {
                    if (project.review_id) openTaskReview(project.id, project.review_id)
                  }}
                >
                  <ClipboardCheck className="size-3.5" />
                  查看评审
                </Button>
              ) : null}
            </>
          ) : null}

          {inspectorHidden ? (
            <Button
              size="sm"
              variant="outline"
              className="size-8 p-0 text-muted-foreground hover:text-foreground"
              title="展开右侧版式与内容面板"
              aria-label="展开右侧版式与内容面板"
              onClick={() => setInspectorHidden(false)}
            >
              <PanelRightOpen className="size-4" />
            </Button>
          ) : null}
        </div>
      </header>

      {/* 流程只读提示条（暂停中或已完成） */}
      {isWorkflowReadOnly && wf ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/60 px-4 py-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5 shrink-0 text-foreground" />
            {wf.archived
              ? '当前企划任务已暂停，画布与页面结构已锁定只读；恢复任务后可继续编辑。'
              : '当前企划已完成并固化正式成果，画布保持只读；如需继续迭代，请前往任务进度申请审核重启。'}
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            {handoffEstablished ? (
              <Button
                size="sm"
                variant="link"
                className="h-auto px-0 text-xs"
                onClick={() => setHandoffOpen(true)}
              >
                查看需求交接
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="link"
              className="h-auto px-0 text-xs"
              onClick={() => {
                location.hash = `planning/tasks/${project.id}`
              }}
            >
              前往任务进度
            </Button>
          </div>
        </div>
      ) : null}

      {/* 错误与操作反馈条 */}
      {error ? (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
          <span className="min-w-0 flex-1">{error}</span>
          <div className="flex shrink-0 items-center gap-2">
            {saveState === 'error' && !isArchived ? (
              <button
                type="button"
                className="rounded border border-destructive/40 bg-background px-2 py-0.5 text-[11px] font-semibold text-destructive hover:bg-destructive/10"
                onClick={() => void flushSave()}
              >
                重试保存
              </button>
            ) : null}
            <button type="button" className="underline" onClick={() => setError('')}>关闭</button>
          </div>
        </div>
      ) : null}

      {notice ? (
        <div role="status" className="flex items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary/8 px-4 py-1.5 text-xs text-foreground">
          <span className="min-w-0 flex-1">{notice}</span>
          <div className="flex shrink-0 items-center gap-2">
            {lastDeletedSnap && !isArchived ? (
              <button
                type="button"
                disabled={deleteBusy}
                className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-card px-2 py-0.5 text-[11px] font-semibold text-destructive hover:bg-destructive/10"
                onClick={() => void handleUndoDeleteSections()}
              >
                <RotateCcw className="size-3" />
                撤销删除 ({lastDeletedSnap.count})
              </button>
            ) : null}
            {lastLayoutSwitch && lastLayoutSwitch.sectionId === currentSec?.id && !isArchived ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-card px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
                onClick={() => void handleUndoLayoutSwitch()}
              >
                <RotateCcw className="size-3" />
                撤回切换
              </button>
            ) : null}
            <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setNotice('')}>✕</button>
          </div>
        </div>
      ) : null}

      {/* 隐藏文件上传控件（固定图片槽与图表/矢量图槽） */}
      <input
        ref={photoUploadRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp"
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

      {/* ==================== 2. 主体三栏悬浮工作区 ==================== */}
      <div className={`pc-studio-body ${treeHidden ? 'is-tree-hidden' : ''} ${inspectorHidden ? 'is-inspector-hidden' : ''}`}>
        {/* 左栏：悬浮章节与页面目录卡 */}
        <aside className="pc-tree-col" aria-label="企划目录">
          <div className="pc-tree-head">
            <span className="text-xs font-bold text-foreground">
              目录 <span className="font-normal text-muted-foreground tabular-nums">{enabledSections.length}/{project.sections.length}</span>
            </span>
            {!isArchived ? (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-xs font-semibold text-primary hover:bg-primary/10"
                  onClick={() => setAddSectionOpen(true)}
                >
                  <Plus className="size-3.5" />
                  加页
                </Button>
                <Button
                  size="sm"
                  variant={manageDeleteMode ? 'destructive' : 'ghost'}
                  className={`h-6 px-1.5 text-xs font-semibold ${
                    manageDeleteMode
                      ? ''
                      : 'text-destructive/85 hover:bg-destructive/10 hover:text-destructive'
                  }`}
                  onClick={() => {
                    setManageDeleteMode(v => !v)
                    setSelectedDeleteIds([])
                  }}
                >
                  <Trash2 className="size-3" />
                  {manageDeleteMode ? '完成' : '删减'}
                </Button>
              </div>
            ) : null}
          </div>

          {/* 目录快速检索 */}
          <div className="border-b border-border/70 px-2.5 py-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="搜索章节或页面"
                className="h-7 bg-background pr-6 pl-7 text-xs"
                placeholder="搜索章节或页面…"
                value={treeSearch}
                onChange={e => setTreeSearch(e.target.value)}
              />
              {treeSearch ? (
                <button
                  type="button"
                  aria-label="清空目录搜索"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => setTreeSearch('')}
                >
                  ✕
                </button>
              ) : null}
            </div>
          </div>

          {/* 批量删减控制条 */}
          {!isArchived && manageDeleteMode ? (
            <div className="flex flex-col gap-1.5 border-b border-destructive/25 bg-destructive/6 px-2.5 py-2" aria-label="批量删减页面工具栏">
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className="font-semibold text-destructive">
                  删减模式 · 已选 {selectedDeleteIds.length} 页
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:bg-card hover:text-foreground"
                    onClick={() => {
                      const disabledIds = project.sections.filter(s => !s.enabled).map(s => s.id)
                      setSelectedDeleteIds(disabledIds)
                    }}
                  >
                    选未启用
                  </button>
                  {selectedDeleteIds.length > 0 ? (
                    <button
                      type="button"
                      className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:bg-card hover:text-foreground"
                      onClick={() => setSelectedDeleteIds([])}
                    >
                      清空
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={deleteBusy || selectedDeleteIds.length === 0}
                  className="h-7 flex-1 gap-1 text-[11px] font-semibold"
                  onClick={() => void handleBatchDeleteSections(selectedDeleteIds)}
                >
                  <Trash2 className="size-3" />
                  删除所选 ({selectedDeleteIds.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => {
                    setManageDeleteMode(false)
                    setSelectedDeleteIds([])
                  }}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}

          <div className="pc-tree-scroll">
            {filteredChapters.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-muted-foreground">未找到匹配的章节或页面。</p>
            ) : (
              filteredChapters.map(([chName, secs]) => {
                const isCollapsed = !treeSearch.trim() && Boolean(collapsedCh[chName])
                const enCnt = secs.filter(s => s.enabled).length
                const chIds = secs.map(s => s.id)
                const chSelectedCount = chIds.filter(id => selectedDeleteIds.includes(id)).length
                const chAllSelected = chIds.length > 0 && chSelectedCount === chIds.length
                return (
                  <div key={secs[0].id} className="pc-t-branch">
                    <div
                      className="pc-t-parent"
                      onClick={() => setCollapsedCh(prev => ({ ...prev, [chName]: !prev[chName] }))}
                    >
                      {manageDeleteMode && !isArchived ? (
                        <Checkbox
                          aria-label={`全选删减章节 ${chName}`}
                          checked={chAllSelected ? true : chSelectedCount > 0 ? 'indeterminate' : false}
                          onClick={e => e.stopPropagation()}
                          onCheckedChange={() => {
                            setSelectedDeleteIds(prev => {
                              const set = new Set(prev)
                              if (chAllSelected) chIds.forEach(id => set.delete(id))
                              else chIds.forEach(id => set.add(id))
                              return [...set]
                            })
                          }}
                        />
                      ) : (
                        <ChevronDown className={`size-3 text-muted-foreground transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                      )}
                      <span className="min-w-0 flex-1 truncate">{chName}</span>
                      {manageDeleteMode && !isArchived ? (
                        <button
                          type="button"
                          disabled={deleteBusy}
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-destructive hover:bg-destructive/12"
                          title={`一键删减整章「${chName}」`}
                          onClick={e => {
                            e.stopPropagation()
                            void handleBatchDeleteSections(chIds, `章节「${chName}」`)
                          }}
                        >
                          删本章
                        </button>
                      ) : (
                        <span className="text-[10.5px] text-muted-foreground tabular-nums">{enCnt}/{secs.length}</span>
                      )}
                    </div>
                    {!isCollapsed ? (
                      <div className="pc-t-children">
                        {secs.map(sec => {
                          const metaItem = catalogByCode[sec.code]
                          const isDelChecked = selectedDeleteIds.includes(sec.id)
                          const isActiveLeaf = sec.id === currentSec?.id
                          const isRenaming = renamingSectionId === sec.id
                          return (
                            <div
                              key={sec.id}
                              {...pageReorderHandlers(sec.id)}
                              className={`group pc-t-leaf ${isActiveLeaf ? 'is-active' : ''} ${!sec.enabled ? 'is-off' : ''} ${manageDeleteMode && isDelChecked ? 'bg-destructive/10' : ''}`}
                              onClick={() => {
                                if (isRenaming) return
                                if (manageDeleteMode) {
                                  setSelectedDeleteIds(prev =>
                                    prev.includes(sec.id) ? prev.filter(id => id !== sec.id) : [...prev, sec.id],
                                  )
                                } else {
                                  void selectSection(sec.id)
                                }
                              }}
                            >
                              {manageDeleteMode && !isArchived ? (
                                <Checkbox
                                  aria-label={`选中删除 ${sec.title}`}
                                  checked={isDelChecked}
                                  onClick={e => e.stopPropagation()}
                                  onCheckedChange={() => {
                                    setSelectedDeleteIds(prev =>
                                      prev.includes(sec.id) ? prev.filter(id => id !== sec.id) : [...prev, sec.id],
                                    )
                                  }}
                                />
                              ) : (
                                <Checkbox
                                  checked={sec.enabled}
                                  disabled={isArchived}
                                  onClick={e => e.stopPropagation()}
                                  onCheckedChange={() => void toggleSectionEnabled(sec)}
                                />
                              )}

                              {isRenaming ? (
                                <input
                                  autoFocus
                                  aria-label="重命名页面"
                                  className="min-w-0 flex-1 rounded border border-primary bg-background px-1.5 py-0.5 text-xs text-foreground outline-none"
                                  value={renamingTitle}
                                  onClick={e => e.stopPropagation()}
                                  onChange={e => setRenamingTitle(e.target.value)}
                                  onBlur={() => void handleCommitRenameSection(sec)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault()
                                      void handleCommitRenameSection(sec)
                                    } else if (e.key === 'Escape') {
                                      setRenamingSectionId(null)
                                    }
                                  }}
                                />
                              ) : (
                                <span className="pc-t-leaf-title" title={sec.guidance || sec.title}>{sec.title}</span>
                              )}

                              {manageDeleteMode && !isArchived ? (
                                <button
                                  type="button"
                                  disabled={deleteBusy}
                                  aria-label={`删除 ${sec.title}`}
                                  title="立即删除本页"
                                  className="shrink-0 rounded p-0.5 text-destructive hover:bg-destructive/15"
                                  onClick={e => {
                                    e.stopPropagation()
                                    void handleDuplicateOrDelete('delete', sec.id)
                                  }}
                                >
                                  <Trash2 className="size-3" />
                                </button>
                              ) : !isRenaming ? (
                                <>
                                  {!isArchived ? (
                                    <div
                                      className={`flex shrink-0 items-center gap-0.5 ${isActiveLeaf ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity`}
                                      onClick={e => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        aria-label={`重命名 ${sec.title}`}
                                        title="重命名页面"
                                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                        onClick={() => {
                                          setRenamingSectionId(sec.id)
                                          setRenamingTitle(sec.id === currentSec?.id ? draftTitle : sec.title)
                                        }}
                                      >
                                        <Pencil className="size-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deleteBusy}
                                        aria-label={`复制 ${sec.title}`}
                                        title="复制整页"
                                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                        onClick={() => void handleDuplicateOrDelete('duplicate', sec.id)}
                                      >
                                        <Copy className="size-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deleteBusy}
                                        aria-label={`删除 ${sec.title}`}
                                        title="删除页面"
                                        className="rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                        onClick={() => void handleDuplicateOrDelete('delete', sec.id)}
                                      >
                                        <Trash2 className="size-3" />
                                      </button>
                                    </div>
                                  ) : null}
                                  {metaItem?.required ? (
                                    <span
                                      className="size-1.5 shrink-0 rounded-full bg-primary/65"
                                      title="模板标准页"
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                </>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
          </div>
        </aside>

        {/* 中栏：主导 16:9 实时画布舞台 + 底部固定紧凑控制条 */}
        <main className={`pc-stage-col ${filmstripOpen && !overviewMode ? 'has-filmstrip' : ''}`} onClick={() => setSelectedBlockId(null)}>
          <div className={`pc-stage-viewport ${overviewMode ? 'is-overview' : ''}`}>
            {overviewMode ? (
              <div className="pc-overview-grid">
                {enabledSections.map((sec, idx) => (
                  <div
                    key={sec.id}
                    className={`pc-ov-card ${sec.id === currentSec?.id ? 'is-active' : ''}`}
                    onClick={() => {
                      void selectSection(sec.id)
                      setOverviewMode(false)
                    }}
                  >
                    {renderSectionPreview(sec, true, false, `${idx + 1}/${enabledSections.length}`)}
                    <div className="mt-1 flex items-center justify-between text-xs font-semibold text-foreground">
                      <span className="truncate">{String(idx + 1).padStart(2, '0')} · {sec.title}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : currentSec ? (
              <div
                ref={stageWrapRef}
                data-zoom={viewZoom === 'fit' ? undefined : String(viewZoom)}
                className="pc-stage-slide-wrap"
                onClick={e => e.stopPropagation()}
              >
                {renderSectionPreview(currentSec, false, true, pageIndicatorStr)}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">请在左侧目录选择一个页面。</p>
            )}
          </div>

          <PlanningCenterSlideDock
            pageIndicator={pageIndicatorStr}
            canGoBack={enabledSections.length > 1 && currentEnabledIdx > 0}
            canGoForward={enabledSections.length > 1 && currentEnabledIdx < enabledSections.length - 1}
            canPresent={enabledSections.length > 0}
            viewZoom={viewZoom}
            filmstripOpen={filmstripOpen && !overviewMode}
            overviewOpen={overviewMode}
            fullscreen={fullscreenEdit}
            onViewZoomChange={setViewZoom}
            onPrevious={() => stepSlide(-1)}
            onNext={() => stepSlide(1)}
            onFilmstripToggle={() => {
              setFilmstripOpen(v => !v)
              if (overviewMode) setOverviewMode(false)
            }}
            onOverviewToggle={() => setOverviewMode(v => !v)}
            onFullscreenToggle={toggleFullscreenEdit}
            onPresent={() => { void startPresentation() }}
          />

          {filmstripOpen && !overviewMode ? (
            <div className="pc-filmstrip" aria-label="全稿缩略图胶片条">
              {enabledSections.map((sec, idx) => (
                <div
                  key={sec.id}
                  {...pageReorderHandlers(sec.id)}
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

        {/* 右栏：可收起「本页版式 ｜ 内容替换」双页签悬浮面板 */}
        <PlanningCenterSidePanel
          open={!inspectorHidden}
          activeTab={inspectorTab}
          sectionTitle={draftTitle || currentSec?.title || ''}
          historyCount={otherLayoutSnapshots.length}
          onTabChange={setInspectorTab}
          onCollapse={() => setInspectorHidden(true)}
          onOpenHistory={() => setHistoryDrawerOpen(true)}
          layoutContent={
            currentSec ? (
              <PlanningCenterLayoutPicker
                section={currentSec}
                activeTheme={activeTheme}
                boundLayout={boundLayout}
                applicableLayouts={boundForCurrentPage}
                starredLayouts={starredLayoutsForPage}
                starredIds={starredIds}
                isFramePage={isFramePage}
                isCoverPage={isCoverPage}
                isCurrentDivider={isCurrentDivider}
                isArchived={isArchived}
                effectiveDraftCm={effectiveDraftCm}
                syncingDividers={syncingDividers}
                catalogTitleByCode={catalogTitleByCode}
                onSwitchLayout={switchSectionLayout}
                onToggleStar={toggleStarLayout}
                onSyncDividerLayout={handleSyncDividerLayout}
              />
            ) : null
          }
          replaceContent={
            currentSec ? (
              <div className="flex flex-col gap-3">
                {/* 顶部快速动作：清空内容 / 恢复版式原文 */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground">当前页内容替换</span>
                  {!isArchived ? (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        className="font-medium text-muted-foreground transition-colors hover:text-destructive"
                        onClick={handleClearFormValues}
                      >
                        清空内容
                      </button>
                      <button
                        type="button"
                        className="font-medium text-primary transition-colors hover:underline"
                        onClick={handleFillLayoutSamples}
                      >
                        恢复版式原文
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* 选中画布元素时的清爽定位提示（无几何拖拽或偏移复位） */}
                {isFocusedInspector ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/6 px-3 py-2" aria-label="当前定位元素栏">
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-medium text-primary">当前定位</div>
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
                  <div className="pc-flat-group mb-0">
                    <div className="pc-flat-label">
                      <span>页面标题</span>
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

                {/* 旧稿遗留自由对象：仅只读提示，保护原有几何与导出兼容 */}
                {isFocusedInspector && selectedFreeItem ? (
                  <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
                    <div className="font-semibold text-foreground">旧稿遗留对象（位置已冻结）</div>
                    <p className="mt-1 text-[11.5px]">
                      为保持页面规范统一，历史自由浮层对象保留原有外观与 PPT 导出兼容，不再开放位置拖拽、缩放、图层或克隆调整。
                    </p>
                  </div>
                ) : isFocusedInspector && selectedTarget?.part === 'icon' ? (
                  /* 开放矢量图标槽：42 套企划矢量图标库 */
                  <div
                    role="region"
                    aria-label="企划矢量图标库"
                    className="flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-card p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Shapes className="size-3.5 text-primary" />
                        更换矢量图标（{BUSINESS_ICONS.length} 套）
                      </span>
                      {currentSelectedIconId && !isArchived ? (
                        <button
                          type="button"
                          className="text-[11px] font-medium text-muted-foreground hover:text-destructive"
                          onClick={() => handleSelectTopIcon('')}
                        >
                          恢复原图标
                        </button>
                      ) : null}
                    </div>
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
                            className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 transition ${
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
                  /* 封面页 3 项内容字段 */
                  <div className="flex flex-col gap-3">
                    <div className="pc-flat-group mb-0">
                      <div className="pc-flat-label"><span>汇报大标题</span></div>
                      <Input
                        className="h-8 text-xs"
                        disabled={isArchived}
                        value={draftContentModel.title ?? project.name}
                        onChange={e => mutateCm(prev => ({ ...prev, title: e.target.value }))}
                      />
                    </div>
                    <div className="pc-flat-group mb-0">
                      <div className="pc-flat-label"><span>副标题 / 核心定位</span></div>
                      <textarea
                        rows={3}
                        className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
                        disabled={isArchived}
                        placeholder="一句话概括本次企划的核心目标与价值亮点…"
                        value={draftContentModel.headline || ''}
                        onChange={e => mutateCm(prev => ({ ...prev, headline: e.target.value }))}
                      />
                    </div>
                    <div className="pc-flat-group mb-0">
                      <div className="pc-flat-label"><span>汇报部门与日期</span></div>
                      <Input
                        className="h-8 text-xs"
                        disabled={isArchived}
                        placeholder="例如：产品企划中心 · 2026年12月"
                        value={draftContentModel.coverMeta || ''}
                        onChange={e => mutateCm(prev => ({ ...prev, coverMeta: e.target.value }))}
                      />
                    </div>
                  </div>
                ) : isBoxLayout ? (
                  /* 1:1 固定版式树内容替换（仅改文字、换图标、替换图片/图表固定槽、表格编辑） */
                  (() => {
                    const focusedNodes: SmartBoxNode[] = (() => {
                      if (!isFocusedInspector || !selectedBlock?.boxNode) return boundBoxNodes
                      const bn = selectedBlock.boxNode
                      if (bn.type === 'repeat') {
                        const effChildren = draftContentModel.blocks?.[bn.id]?.children ?? bn.children ?? []
                        const targetSub =
                          selectedTarget?.itemIdx !== undefined && effChildren[selectedTarget.itemIdx]
                            ? effChildren[selectedTarget.itemIdx]
                            : bn
                        return collectEffectiveBoxNodes(targetSub, draftContentModel.blocks).filter(
                          n => n.type !== 'vstack' && n.type !== 'hstack' && n.type !== 'group' && n.type !== 'frame' && n.type !== 'repeat',
                        )
                      }
                      if (bn.type === 'group' || bn.type === 'frame') {
                        return collectEffectiveBoxNodes(bn, draftContentModel.blocks).filter(
                          n => n.type !== 'vstack' && n.type !== 'hstack' && n.type !== 'group' && n.type !== 'frame' && n.type !== 'repeat',
                        )
                      }
                      return [bn]
                    })()
                    const focusedGroupNode = isFocusedInspector && selectedBlock?.boxNode?.type === 'group' ? selectedBlock.boxNode : null
                    const fieldMetaMap = extractLayoutFieldMeta(boundLayout)
                    let prevGroupHeading = ''
                    return (
                      <div className="flex flex-col gap-2.5">
                        {focusedGroupNode && !isArchived ? (
                          <div className="flex items-center justify-between rounded-lg border border-border bg-card px-2.5 py-2">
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

                        {focusedNodes.map((node, nodeIdx) => {
                          const ov = effectiveDraftCm.blocks?.[node.id] || {}
                          const nodeMeta = fieldMetaMap[node.id]
                          const groupTitle = (nodeMeta?.groupLabel || '').trim()
                          const showGroupHeader = Boolean(
                            !isFocusedInspector && groupTitle && groupTitle !== prevGroupHeading,
                          )
                          if (groupTitle) prevGroupHeading = groupTitle
                          const sampleTxt = (
                            ov.runs?.map(r => r.text).join('') ??
                            ov.text ??
                            node.runs?.map(r => r.text).join('') ??
                            node.text ??
                            ''
                          ).trim()
                          const zoneLabel =
                            node.label?.trim() ||
                            node.title?.trim() ||
                            (node.type === 'text' || (node.type === 'shape' && sampleTxt)
                              ? inferTextFieldLabel(node, sampleTxt, nodeIdx, groupTitle)
                              : SMART_BOX_TYPE_LABELS[node.type])
                          const isSel = selectedTarget?.blockId === node.id
                          const focusedItemIdx =
                            isFocusedInspector &&
                            selectedTarget?.blockId === node.id &&
                            (selectedTarget.level === 'item' || selectedTarget.level === 'sub') &&
                            selectedTarget.itemIdx !== undefined
                              ? selectedTarget.itemIdx
                              : null
                          const groupHeaderEl = showGroupHeader ? (
                            <div className="mt-1 flex items-center gap-1.5 px-0.5 pt-1 text-[10.5px] font-bold tracking-wide text-muted-foreground">
                              <span className="h-3 w-1 rounded-full bg-primary/70" />
                              <span className="truncate">{groupTitle}</span>
                            </div>
                          ) : null

                          if (node.type === 'split-bar' || node.type === 'banner') {
                            const val = ov.text ?? (node.semanticRole === 'summary' && draftContentModel.headline ? draftContentModel.headline : node.text) ?? ''
                            return (
                              <div key={node.id} className="flex flex-col gap-1.5">
                                {groupHeaderEl}
                                <div
                                  className={`rounded-xl border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                  onClick={() => setSelectedBlockId(node.id)}
                                >
                                  <div className="pc-flat-label">
                                    <span className="font-semibold text-foreground">{zoneLabel}</span>
                                    {node.type === 'split-bar' && !isArchived ? (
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
                                    className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-relaxed text-foreground"
                                    disabled={isArchived}
                                    value={val}
                                    onChange={e => handleBoxOverrideChange(node.id, { text: e.target.value })}
                                  />
                                </div>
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
                                className={`rounded-xl border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                onClick={() => { if (focusedItemIdx === null) setSelectedBlockId(node.id) }}
                              >
                                <div className="pc-flat-label">
                                  <span className="font-semibold text-foreground">
                                    {focusedItemIdx !== null ? `${zoneLabel} · 第 ${focusedItemIdx + 1} 项` : `${zoneLabel}（固定 ${curItems.length} 项）`}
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
                                  ) : null}
                                </div>
                                <div className="flex flex-col gap-1.5">
                                  {visibleEntries.map(({ it, idx }) => {
                                    const cardImgKey = `card:${node.id}:${idx}`
                                    const cardImg = draftContentModel.images?.[cardImgKey]
                                    return (
                                      <div key={idx} className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-muted/20 p-2">
                                        <div className="flex items-center justify-between gap-1">
                                          <span className="text-[11px] font-semibold text-muted-foreground">
                                            {it.badge || it.title || `第 ${idx + 1} 项`}
                                          </span>
                                          <div className="flex items-center gap-1">
                                            {node.type === 'icon-list' && !isArchived ? (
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
                                            {node.type === 'tier-cards' && !isArchived ? (
                                              <button
                                                type="button"
                                                className="rounded px-1.5 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/10"
                                                title="替换本卡固定图位"
                                                onClick={e => {
                                                  e.stopPropagation()
                                                  triggerPhotoUpload(cardImgKey)
                                                }}
                                              >
                                                {cardImg ? '替换图片' : '上传图片'}
                                              </button>
                                            ) : null}
                                          </div>
                                        </div>
                                        {node.type === 'tier-cards' && it.badge !== undefined ? (
                                          <Input
                                            className="h-7 text-[11px]"
                                            disabled={isArchived}
                                            placeholder="角标"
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
                                            className="w-full rounded border border-input bg-background px-2 py-1 text-[11px] text-foreground"
                                            disabled={isArchived}
                                            placeholder="正文要点（换行分隔）"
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
                                className={`rounded-xl border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                onClick={() => { if (focusedItemIdx === null) setSelectedBlockId(node.id) }}
                              >
                                <div className="pc-flat-label">
                                  <span className="font-semibold text-foreground">
                                    {focusedItemIdx !== null ? `${zoneLabel} · 标签 ${focusedItemIdx + 1}` : `${zoneLabel}（固定 ${curTags.length} 项）`}
                                  </span>
                                  {focusedItemIdx !== null ? (
                                    <button
                                      type="button"
                                      className="text-[11px] font-semibold text-primary hover:underline"
                                      onClick={e => { e.stopPropagation(); setSelectedBlockId(node.id) }}
                                    >
                                      全部标签 ({curTags.length})
                                    </button>
                                  ) : null}
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {visibleTags.map(({ tg, idx }) => (
                                    <div key={idx} className="flex items-center rounded border border-input bg-background px-2 py-1">
                                      <input
                                        className={`${focusedItemIdx !== null ? 'w-36' : 'w-24'} bg-transparent text-xs text-foreground outline-none`}
                                        disabled={isArchived}
                                        value={tg}
                                        onChange={e => {
                                          const next = curTags.map((x, i) => (i === idx ? e.target.value : x))
                                          handleBoxOverrideChange(node.id, { tags: next })
                                        }}
                                      />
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
                              <div key={node.id} className="rounded-xl border border-border bg-card p-2.5">
                                <div className="pc-flat-label">
                                  <span className="font-semibold text-foreground">{zoneLabel}</span>
                                  <span className="text-[10px] font-normal text-muted-foreground">固定图位 · 保持原比例</span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    {photoImg?.url ? (
                                      <img src={photoImg.url} alt={photoImg.filename} className="size-9 shrink-0 rounded-md border border-border object-contain bg-muted/20" />
                                    ) : null}
                                    <span className="truncate text-[11px] text-muted-foreground">
                                      {photoImg?.filename || '点击上传或替换图片'}
                                    </span>
                                  </div>
                                  <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" disabled={isArchived} onClick={() => triggerPhotoUpload(photoKey)}>
                                    <ImagePlus className="size-3.5" />
                                    替换图片
                                  </Button>
                                </div>
                              </div>
                            )
                          }

                          if (node.type === 'text') {
                            const hasRichRuns = Boolean(
                              (ov.runs && ov.runs.length > 0) || (node.runs && node.runs.length > 1),
                            )
                            const effVal = ov.runs?.length
                              ? ov.runs.map(r => r.text).join('')
                              : (ov.text ?? (node.runs?.length ? node.runs.map(r => r.text).join('') : node.text) ?? '')
                            const editorRuns = hasRichRuns
                              ? ov.runs && ov.runs.length > 0
                                ? ov.runs
                                : ov.text !== undefined
                                  ? [
                                      {
                                        text: ov.text,
                                        pt: node.runs?.[0]?.pt || node.pt || 14.5,
                                        color: node.runs?.find(r => !r.bold)?.color || node.color || 'dk1',
                                      },
                                    ]
                                  : node.runs || []
                              : null
                            const isCompactShort = Boolean(
                              !hasRichRuns && nodeMeta?.compact && !effVal.includes('\n') && effVal.length <= 36,
                            )
                            return (
                              <div key={node.id} className="flex flex-col gap-1.5">
                                {groupHeaderEl}
                                <div
                                  className={`rounded-xl border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                  onClick={() => setSelectedBlockId(node.id)}
                                >
                                  <div className="pc-flat-label">
                                    <span className="font-semibold text-foreground">{zoneLabel}</span>
                                  </div>
                                  {editorRuns ? (
                                    <PlanningCenterRunsEditor
                                      runs={editorRuns}
                                      disabled={isArchived}
                                      onFocusBox={() => setSelectedBlockId(node.id)}
                                      onChangeRuns={nextRuns =>
                                        handleBoxOverrideChange(node.id, { runs: nextRuns, text: undefined })
                                      }
                                    />
                                  ) : isCompactShort ? (
                                    <Input
                                      className="h-8 text-xs"
                                      disabled={isArchived}
                                      value={effVal}
                                      onChange={e => handleBoxOverrideChange(node.id, { text: e.target.value })}
                                    />
                                  ) : (
                                    <textarea
                                      rows={3}
                                      className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs leading-relaxed text-foreground"
                                      disabled={isArchived}
                                      value={effVal}
                                      onChange={e => handleBoxOverrideChange(node.id, { text: e.target.value })}
                                    />
                                  )}
                                </div>
                              </div>
                            )
                          }

                          if (node.type === 'shape') {
                            const hasShapeIcon = Boolean(ov.iconId || node.iconId || node.iconAsset)
                            const shapeTxt = ov.text ?? node.text ?? ''
                            if (!hasShapeIcon && !shapeTxt) return null
                            if (hasShapeIcon && !shapeTxt && node.text === undefined) {
                              return (
                                <div key={node.id} className="flex flex-col gap-1.5">
                                  {groupHeaderEl}
                                  <div
                                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                    onClick={() => setSelectedBlockId(node.id)}
                                  >
                                    <span className="truncate font-medium text-foreground">
                                      {groupTitle ? `${groupTitle} · 图标` : '开放图标槽'}
                                    </span>
                                    {!isArchived ? (
                                      <button
                                        type="button"
                                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/25 bg-primary/6 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/15"
                                        onClick={e => {
                                          e.stopPropagation()
                                          setSelectedBlockIds([`sub:${node.id}:0:icon`])
                                          setRightIconQuery('')
                                        }}
                                      >
                                        <Shapes className="size-3" />
                                        更换图标
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              )
                            }
                            return (
                              <div key={node.id} className="flex flex-col gap-1.5">
                                {groupHeaderEl}
                                <div
                                  className={`rounded-xl border p-2.5 transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                  onClick={() => setSelectedBlockId(node.id)}
                                >
                                  <div className="pc-flat-label">
                                    <span className="font-semibold text-foreground">{zoneLabel}</span>
                                    {hasShapeIcon && !isArchived ? (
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
                                  {shapeTxt !== '' || node.text !== undefined ? (
                                    <Input
                                      className="h-8 text-xs"
                                      disabled={isArchived}
                                      value={shapeTxt}
                                      onChange={e => handleBoxOverrideChange(node.id, { text: e.target.value })}
                                    />
                                  ) : null}
                                </div>
                              </div>
                            )
                          }

                          if (node.type === 'table') {
                            const { headers: tblHeaders, rows: tblRows, colWidths: tblColWidths, hasCustomColWidths, policy: tblPolicy } = resolveBoxTableState(node)
                            const applyNodeTablePaste = () => {
                              const lines = tablePasteText.trim().split(/\r?\n/).filter(Boolean)
                              if (!lines.length) return
                              const parsed = lines.map(l => l.split(/\t|,/).map(c => c.trim()))
                              if (tblPolicy.kind === 'rating-matrix') {
                                const startIdx = parsed[0]?.[0]?.includes('维度') ? 1 : 0
                                const nextRows = parsed.slice(startIdx).map(r => {
                                  const padded = [...r]
                                  while (padded.length < tblHeaders.length) padded.push('')
                                  return padded.slice(0, tblHeaders.length)
                                })
                                if (!nextRows.length) return
                                handleBoxOverrideChange(node.id, {
                                  headers: tblHeaders,
                                  rows: nextRows,
                                  highlightCells: computeRatingHighlightCells(tblHeaders, nextRows),
                                })
                                setNotice(`已粘贴 ${nextRows.length} 行评定数据并更新高亮。`)
                              } else {
                                const nextH = parsed[0].map((h, i) => h || `列 ${i + 1}`)
                                const nextR = parsed.slice(1).map(r => {
                                  const padded = [...r]
                                  while (padded.length < nextH.length) padded.push('')
                                  return padded.slice(0, nextH.length)
                                })
                                const finalR = nextR.length > 0 ? nextR : [Array.from({ length: nextH.length }, () => '')]
                                handleBoxOverrideChange(node.id, { headers: nextH, rows: finalR, colWidths: undefined })
                                setDraftTable({ headers: nextH, rows: finalR })
                                setNotice(`已替换表格数据（${finalR.length} 行 × ${nextH.length} 列）。`)
                              }
                              setShowTablePaste(false)
                              setTablePasteText('')
                            }
                            return (
                              <div
                                key={node.id}
                                className={`flex flex-col gap-2.5 rounded-xl border p-3 transition ${isSel ? 'border-primary bg-primary/4' : 'border-border bg-card'}`}
                                onClick={() => setSelectedBlockId(node.id)}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <Table2 className="size-3.5 shrink-0 text-primary" />
                                      <span className="truncate text-xs font-semibold text-foreground">{zoneLabel}</span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-medium">
                                        {tblPolicy.kindLabel}
                                      </Badge>
                                      <span className="text-[11px] tabular-nums text-muted-foreground">
                                        {tblRows.length} 行 × {tblHeaders.length} 列
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {tblPolicy.fixedColNames.length > 0 ? (
                                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/45 px-2 py-1.5 text-[10.5px] text-muted-foreground">
                                    <span className="inline-flex items-center gap-0.5 font-medium text-foreground">
                                      <Lock className="size-2.5 text-primary" />
                                      固定列：
                                    </span>
                                    {tblPolicy.fixedColNames.map(fc => (
                                      <span key={fc} className="rounded border border-border/70 bg-card px-1.5 py-0.5 font-medium text-foreground">
                                        {fc}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}

                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-8 w-full gap-1.5 text-xs font-semibold"
                                  onClick={e => {
                                    e.stopPropagation()
                                    setExpandedTableTarget({ mode: 'box', nodeId: node.id })
                                  }}
                                >
                                  <Maximize2 className="size-3.5" />
                                  展开大表编辑
                                </Button>

                                {!isArchived ? (
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-7 gap-1 px-2 text-[11px]"
                                      onClick={e => {
                                        e.stopPropagation()
                                        const nextRows = insertTableRow(tblRows, tblHeaders.length, tblRows.length)
                                        handleBoxOverrideChange(node.id, {
                                          headers: tblHeaders,
                                          rows: nextRows,
                                          highlightCells:
                                            tblPolicy.kind === 'rating-matrix'
                                              ? computeRatingHighlightCells(tblHeaders, nextRows)
                                              : undefined,
                                        })
                                        setNotice(`已在末尾新增 1 行（共 ${nextRows.length} 行）。`)
                                      }}
                                    >
                                      <Plus className="size-3" />
                                      末尾增行
                                    </Button>
                                    {tblPolicy.allowAddCol ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 gap-1 px-2 text-[11px]"
                                        onClick={e => {
                                          e.stopPropagation()
                                          const res = insertTableCol(tblHeaders, tblRows, tblColWidths, tblHeaders.length)
                                          handleBoxOverrideChange(node.id, {
                                            headers: res.headers,
                                            rows: res.rows,
                                            colWidths: res.colWidths,
                                          })
                                          setDraftTable({ headers: res.headers, rows: res.rows })
                                          setNotice(`已在末尾新增 1 列（共 ${res.headers.length} 列）。`)
                                        }}
                                      >
                                        <Columns3 className="size-3" />
                                        末尾增列
                                      </Button>
                                    ) : null}
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={showTablePaste ? 'secondary' : 'outline'}
                                      className="h-7 gap-1 px-2 text-[11px]"
                                      onClick={e => {
                                        e.stopPropagation()
                                        setShowTablePaste(v => !v)
                                      }}
                                    >
                                      <ClipboardPaste className="size-3" />
                                      {showTablePaste ? '收起粘贴' : '从 Excel 粘贴'}
                                    </Button>
                                    {hasCustomColWidths ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 gap-1 px-2 text-[11px]"
                                        onClick={e => {
                                          e.stopPropagation()
                                          handleBoxOverrideChange(node.id, { colWidths: undefined })
                                          setNotice('已恢复模板默认列宽。')
                                        }}
                                      >
                                        <RotateCcw className="size-3" />
                                        恢复列宽
                                      </Button>
                                    ) : null}
                                  </div>
                                ) : null}

                                {showTablePaste && !isArchived ? (
                                  <div className="flex flex-col gap-1.5 border-t border-border/70 pt-2" onClick={e => e.stopPropagation()}>
                                    <textarea
                                      rows={4}
                                      className="w-full rounded-md border border-input bg-background p-2 font-mono text-[11px] text-foreground"
                                      placeholder={'表头1\t表头2\n行1列1\t行1列2'}
                                      value={tablePasteText}
                                      onChange={e => setTablePasteText(e.target.value)}
                                    />
                                    <Button type="button" size="sm" className="h-7 text-xs" onClick={applyNodeTablePaste}>
                                      应用粘贴数据
                                    </Button>
                                  </div>
                                ) : null}

                                <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                                  可直接在左侧 16:9 画布内单击表格：Tab / 方向键切格、框选复制粘贴、拖动列分隔线调宽或点击等级一键切换。
                                </p>
                              </div>
                            )
                          }

                          if (node.type === 'graphic') {
                            return (
                              <div key={node.id} className="rounded-xl border border-primary/25 bg-primary/4 p-2.5">
                                <div className="pc-flat-label">
                                  <span className="inline-flex items-center gap-1 font-semibold text-primary">
                                    <ImagePlus className="size-3.5" />
                                    图表 / 矢量图位
                                  </span>
                                  <span className="text-[10px] font-normal text-muted-foreground">固定图位 · 保持原比例</span>
                                </div>
                                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={isArchived} onClick={() => graphicUploadRef.current?.click()}>
                                  <Upload className="size-3.5" />
                                  {draftContentModel.images?.graphic ? '替换图表 / 矢量图' : '上传图表图片 (SVG/PNG)'}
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
                  /* 内置 9 套弹性版式内容替换（禁止增删或重排卡片） */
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
                      <div className="flex flex-col gap-3">
                        {showBanner ? (
                          <div className="rounded-xl border border-border bg-card p-2.5">
                            <div className="pc-flat-label">
                              <span className="font-semibold text-foreground">{smartCaps.bannerIsConclusion ? '底部核心结论' : '顶部综述'}</span>
                            </div>
                            <textarea
                              rows={3}
                              className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs leading-relaxed text-foreground"
                              disabled={isArchived}
                              placeholder={boundLayout?.smartSpec?.defaultContent?.headline || '输入一句话核心结论…'}
                              value={draftContentModel.headline ?? ''}
                              onChange={e => mutateCm(prev => ({ ...prev, headline: e.target.value }))}
                            />
                          </div>
                        ) : null}

                        {showHero ? (
                          <div className="rounded-xl border border-border bg-card p-2.5">
                            <div className="pc-flat-label"><span className="font-semibold text-foreground">核心指标主卡</span></div>
                            <div className="flex flex-col gap-1.5">
                              <Input
                                className="h-8 text-xs font-bold"
                                disabled={isArchived}
                                placeholder="核心指标"
                                value={draftContentModel.heroVal ?? ''}
                                onChange={e => mutateCm(prev => ({ ...prev, heroVal: e.target.value }))}
                              />
                              <textarea
                                rows={2}
                                className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
                                disabled={isArchived}
                                placeholder="补充说明…"
                                value={draftContentModel.heroSub ?? ''}
                                onChange={e => mutateCm(prev => ({ ...prev, heroSub: e.target.value }))}
                              />
                            </div>
                          </div>
                        ) : null}

                        {showGraphic ? (
                          <div className="rounded-xl border border-primary/25 bg-primary/4 p-2.5">
                            <div className="pc-flat-label">
                              <span className="inline-flex items-center gap-1 font-semibold text-primary">
                                <ImagePlus className="size-3.5" />
                                图表 / 矢量图位
                              </span>
                              <span className="text-[10px] font-normal text-muted-foreground">保持原图位比例</span>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={isArchived} onClick={() => graphicUploadRef.current?.click()}>
                                <Upload className="size-3.5" />
                                {draftContentModel.images?.graphic ? '替换图片 (SVG/PNG)' : '上传图表图片'}
                              </Button>
                            </div>
                          </div>
                        ) : null}

                        {showPhoto ? (
                          <div className="rounded-xl border border-border bg-card p-2.5">
                            <div className="pc-flat-label">
                              <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                                <ImagePlus className="size-3.5 text-primary" />
                                固定配图位
                              </span>
                              <span className="text-[10px] font-normal text-muted-foreground">保持原比例</span>
                            </div>
                            <div className="mt-1 flex items-center gap-2">
                              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={isArchived} onClick={() => photoUploadRef.current?.click()}>
                                <Upload className="size-3.5" />
                                {draftContentModel.images?.photo ? '替换图片' : '上传图片 (PNG/JPG)'}
                              </Button>
                              {draftContentModel.images?.photo ? (
                                <span className="truncate text-[11px] text-muted-foreground">
                                  {draftContentModel.images.photo.filename}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : null}

                        {showItems ? (
                          <div className="flex flex-col gap-1.5">
                            <div className="pc-flat-label mb-0">
                              <span className="font-semibold text-foreground">
                                {fItemIdx !== null ? `当前卡片 · 第 ${fItemIdx + 1} 项` : `内容卡片（固定 ${editableItems.length} 项）`}
                              </span>
                              {fItemIdx !== null && selectedTarget ? (
                                <button
                                  type="button"
                                  className="text-[11px] font-semibold text-primary hover:underline"
                                  onClick={() => setSelectedBlockId(selectedTarget.blockId)}
                                >
                                  全部卡片 ({editableItems.length})
                                </button>
                              ) : null}
                            </div>
                            <div className="flex flex-col gap-1.5">
                              {visibleBuiltInItems.map(({ it, idx }) => {
                                const isOpen = fItemIdx !== null || openAccIdx === idx
                                return (
                                  <div key={idx} className={`rounded-xl border transition ${isOpen ? 'border-primary/45 bg-card' : 'border-border bg-muted/20'}`}>
                                    <div
                                      className="flex cursor-pointer items-center justify-between gap-1.5 px-2.5 py-2 text-xs"
                                      onClick={() => { if (fItemIdx === null) setOpenAccIdx(isOpen ? -1 : idx) }}
                                    >
                                      <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-primary/10 text-[10px] font-bold text-primary">
                                        {idx + 1}
                                      </span>
                                      <span className="min-w-0 flex-1 truncate font-semibold text-foreground">
                                        {it.title || `卡片 ${idx + 1}`}
                                      </span>
                                    </div>
                                    {isOpen ? (
                                      <div className="flex flex-col gap-2 border-t border-border/70 px-2.5 py-2.5">
                                        <div className="grid grid-cols-2 gap-1.5">
                                          <Input
                                            className="h-7 text-xs"
                                            disabled={isArchived}
                                            placeholder="卡片标题"
                                            value={it.title || ''}
                                            onChange={e => patchItem(idx, { title: e.target.value })}
                                          />
                                          <Input
                                            className="h-7 text-xs"
                                            disabled={isArchived}
                                            placeholder="指标（可选）"
                                            value={it.metric || ''}
                                            onChange={e => patchItem(idx, { metric: e.target.value })}
                                          />
                                        </div>
                                        <textarea
                                          rows={3}
                                          className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-relaxed text-foreground"
                                          disabled={isArchived}
                                          placeholder="正文说明…"
                                          value={it.desc || ''}
                                          onChange={e => patchItem(idx, { desc: e.target.value })}
                                        />
                                        {!isArchived ? (
                                          <div className="flex flex-col gap-1.5">
                                            <button
                                              type="button"
                                              className="inline-flex items-center gap-1 self-start rounded border border-border px-2 py-0.5 text-[10.5px] font-medium text-primary hover:border-primary hover:bg-primary/5"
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
                                              {it.iconId ? '更换矢量图标' : '选择矢量图标'}
                                            </button>
                                            {iconPickerIdx === idx ? (
                                              <div className="grid max-h-24 grid-cols-7 gap-1 overflow-y-auto rounded border border-border bg-background p-1">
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

                        {showTable ? (() => {
                          const legacyHeaders = draftTable.headers?.length
                            ? draftTable.headers
                            : (boundLayout?.smartSpec?.defaultContent?.tableHeaders || ['维度', '内容'])
                          const legacyRows = draftTable.rows?.length
                            ? draftTable.rows
                            : (boundLayout?.smartSpec?.defaultContent?.tableRows || [])
                          const legacyPolicy = detectTablePolicy({ headers: legacyHeaders, rows: legacyRows })
                          return (
                            <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                                  <Table2 className="size-3.5 text-primary" />
                                  数据表格 ({legacyRows.length} 行 × {legacyHeaders.length} 列)
                                </span>
                                <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                                  {legacyPolicy.kindLabel}
                                </Badge>
                              </div>
                              {legacyPolicy.fixedColNames.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/45 px-2 py-1.5 text-[10.5px] text-muted-foreground">
                                  <span className="inline-flex items-center gap-0.5 font-medium text-foreground">
                                    <Lock className="size-2.5 text-primary" />
                                    固定列：
                                  </span>
                                  {legacyPolicy.fixedColNames.map(fc => (
                                    <span key={fc} className="rounded border border-border/70 bg-card px-1.5 py-0.5 font-medium text-foreground">
                                      {fc}
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 w-full gap-1.5 text-xs font-semibold"
                                onClick={() => setExpandedTableTarget({ mode: 'legacy', blockId: 'legacy-table' })}
                              >
                                <Maximize2 className="size-3.5" />
                                展开大表编辑
                              </Button>
                              {!isArchived ? (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 px-2 text-[11px]"
                                    onClick={() => {
                                      const nextRows = insertTableRow(legacyRows, legacyHeaders.length, legacyRows.length)
                                      setDraftTable({ headers: legacyHeaders, rows: nextRows })
                                      scheduleSave()
                                      setNotice(`已在末尾新增 1 行（共 ${nextRows.length} 行）。`)
                                    }}
                                  >
                                    <Plus className="size-3" />
                                    末尾增行
                                  </Button>
                                  {legacyPolicy.allowAddCol ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-7 gap-1 px-2 text-[11px]"
                                      onClick={() => {
                                        const res = insertTableCol(legacyHeaders, legacyRows, undefined, legacyHeaders.length)
                                        setDraftTable({ headers: res.headers, rows: res.rows })
                                        scheduleSave()
                                        setNotice(`已在末尾新增 1 列（共 ${res.headers.length} 列）。`)
                                      }}
                                    >
                                      <Columns3 className="size-3" />
                                      末尾增列
                                    </Button>
                                  ) : null}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={showTablePaste ? 'secondary' : 'outline'}
                                    className="h-7 gap-1 px-2 text-[11px]"
                                    onClick={() => setShowTablePaste(v => !v)}
                                  >
                                    <ClipboardPaste className="size-3" />
                                    {showTablePaste ? '收起粘贴' : '从 Excel 粘贴'}
                                  </Button>
                                </div>
                              ) : null}
                              {showTablePaste && !isArchived ? (
                                <div className="flex flex-col gap-1.5 border-t border-border/70 pt-2">
                                  <textarea
                                    rows={4}
                                    className="w-full rounded border border-input bg-background p-2 font-mono text-[11px] text-foreground"
                                    placeholder="直接粘贴表格数据（首行为表头，Tab 或逗号分隔）…"
                                    value={tablePasteText}
                                    onChange={e => setTablePasteText(e.target.value)}
                                  />
                                  <Button type="button" size="sm" className="h-7 text-xs" onClick={applyPastedTable}>
                                    替换表格数据
                                  </Button>
                                </div>
                              ) : null}
                              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                                可直接在左侧画布点击表格切格、框选粘贴或点上方「展开大表编辑」集中维护。
                              </p>
                            </div>
                          )
                        })() : null}
                      </div>
                    )
                  })()
                )}

                {/* 关联调研中心摘录只读引用 */}
                {!isFocusedInspector && (project.research_publication_id || project.research_project_id) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 justify-start text-xs"
                    onClick={() => void openResearchSnippets()}
                  >
                    <BookOpen className="size-3.5 text-primary" />
                    引用调研摘录：{project.research_project_name || '关联调研'}
                    {project.linkedPublication?.sourceDeleted ? ' · 来源已删除' : project.linkedPublication?.sourceInvalidated ? ' · 来源已失效' : project.linkedPublication?.sourceUnavailable ? ' · 来源在回收站' : project.linkedPublication?.newRevisionAvailable ? ' · 有新修订' : ''}
                  </Button>
                ) : null}
              </div>
            ) : null
          }
        />
      </div>

      {/* ==================== 3. 本页历史抽屉（State D） ==================== */}
      <PlanningCenterHistoryDrawer
        open={historyDrawerOpen}
        sectionTitle={draftTitle || currentSec?.title || '当前页面'}
        snapshots={otherLayoutSnapshots}
        onClose={() => setHistoryDrawerOpen(false)}
        onCopyText={txt => void handleCopySnapshotText(txt)}
      />

      {/* ==================== 4. 全屏放映浮层 ==================== */}
      {presentMode && presentedSection ? (
        <div className="pc-present-overlay" role="dialog" aria-label="全屏幻灯片预览">
          <div className="pc-present-stage">
            {renderSectionPreview(presentedSection, false, false, `${presentedIndex + 1} / ${enabledSections.length}`)}
          </div>
          <div className="pc-present-bar">
            <Button size="sm" variant="ghost" className="text-primary-foreground hover:bg-primary/20" disabled={presentedIndex <= 0} onClick={() => stepPresentation(-1)}>
              ← 上一页
            </Button>
            <span className="min-w-36 text-center text-xs font-bold">
              第 {presentedIndex + 1} / {enabledSections.length} 页 · {presentedSection.title}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="text-primary-foreground hover:bg-primary/20"
              disabled={presentedIndex >= enabledSections.length - 1}
              onClick={() => stepPresentation(1)}
            >
              下一页 →
            </Button>
            <Button size="sm" variant="ghost" className="text-primary-foreground hover:bg-primary/20" onClick={() => setPresentMode(false)}>
              退出 (Esc)
            </Button>
          </div>
        </div>
      ) : null}

      {/* ==================== 5. 导出记录与桌面留档弹窗 ==================== */}
      <Dialog open={exportsModalOpen} onOpenChange={setExportsModalOpen}>
        <DialogContent className="w-[min(92vw,720px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>PPT 导出记录与桌面终版留档</DialogTitle>
            <DialogDescription>
              导出原生可编辑 .pptx 到 PowerPoint / WPS 完成精细排版后，可在此回传最终汇报稿留档。
            </DialogDescription>
          </DialogHeader>
          {!isArchived ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
              <Input
                className="min-w-48 flex-1"
                placeholder="终版说明（例如：终审汇报稿）"
                value={wpsNote}
                onChange={e => setWpsNote(e.target.value)}
              />
              <input
                ref={finalUploadRef}
                type="file"
                accept=".pptx,.pdf"
                className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void handleUploadFinal(f)
                }}
              />
              <Button size="sm" variant="outline" disabled={exporting} onClick={() => finalUploadRef.current?.click()}>
                <Upload className="size-4" />
                上传终版 (.pptx / .pdf)
              </Button>
            </div>
          ) : null}
          <div className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">
            {project.exports.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">暂无导出记录。</p>
            ) : (
              project.exports.map(rec => (
                <div key={rec.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Badge variant={rec.kind === 'wps_final' ? 'default' : 'secondary'}>
                        {rec.kind === 'wps_final' ? '桌面精调终版' : '系统导出初稿'}
                      </Badge>
                      <span className="truncate font-medium text-foreground">{rec.filename}</span>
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

      {/* ==================== 6. 新增页面弹窗 ==================== */}
      <PlanningCenterAddPageModal
        open={addSectionOpen}
        onOpenChange={setAddSectionOpen}
        existingChapters={[...new Set(chapters.map(([ch]) => ch))]}
        existingSections={project.sections}
        sectionCatalog={sectionCatalog}
        elasticLayouts={elasticLayouts}
        activeTheme={activeTheme}
        defaultChapter={
          currentSec?.chapter && !currentSec.chapter.startsWith('00') && !currentSec.chapter.startsWith('07')
            ? currentSec.chapter
            : '04 产品竞争力'
        }
        busy={addPageBusy}
        onCreatePage={handleAddSection}
      />

      {/* ==================== 7. 关联调研只读引用弹窗 ==================== */}
      <Dialog open={researchOpen} onOpenChange={setResearchOpen}>
        <DialogContent className="w-[min(92vw,720px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>引用关联调研内容（只读）</DialogTitle>
            <DialogDescription>
              来自「{project.research_project_name}」的调研节点摘录，仅读取不修改原调研项目。
              {project.linkedPublication?.sourceDeleted || project.linkedPublication?.sourceInvalidated || project.linkedPublication?.sourceUnavailable
                ? ' 来源当前不可作为有效依据，本任务保留原引用副本及已有内容。'
                : project.linkedPublication?.newRevisionAvailable ? ' 来源有新修订，当前仍使用原来固定的修订；明确重新选择关联成果后才更新。' : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto">
            {researchSnippets.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">关联调研暂无可提取的文字节点。</p>
            ) : (
              researchSnippets.map(item => (
                <div key={item.id} className="rounded-lg border border-border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{item.title}</span>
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

      {/* ==================== 8. 外部模型内容面板（State E） ==================== */}
      {activeV4Form || selectedGptBatchPages.length > 0 ? (
        <PlanningCenterGptModal
          open={gptModalOpen}
          onOpenChange={setGptModalOpen}
          initialMode={gptModalMode}
          initialFocus={gptModalFocus}
          projectName={project.name}
          currentSectionId={currentSec?.id ?? null}
          sectionTitle={draftTitle || currentSec?.title || '企划页面'}
          sectionGuidance={currentSec ? (currentSec.guidance || catalogByCode[currentSec.code]?.guidance || '') : ''}
          form={activeV4Form}
          boundLayout={boundLayout}
          batchPages={selectedGptBatchPages}
          onApplyForm={(nextForm, summaryMsg) => {
            handleV4FormChange(nextForm)
            setNotice(summaryMsg)
          }}
          onApplyBatchForms={handleApplyBatchGptForms}
        />
      ) : null}
      {/* ==================== 9. 宽屏大表集中编辑弹窗 ==================== */}
      {expandedTableState ? (
        <PlanningCenterTableModal
          open={Boolean(expandedTableState)}
          onOpenChange={open => {
            if (!open) setExpandedTableTarget(null)
          }}
          title={expandedTableState.title}
          headers={expandedTableState.headers}
          rows={expandedTableState.rows}
          colWidths={expandedTableState.colWidths}
          hasCustomColWidths={expandedTableState.hasCustomColWidths}
          tableKind={expandedTableState.tableKind}
          lockedCols={expandedTableState.lockedCols}
          disabled={isArchived}
          onCommit={patch => {
            if (expandedTableState.mode === 'box') {
              handleBoxOverrideChange(expandedTableState.nodeId, patch)
              setDraftTable({ headers: patch.headers, rows: patch.rows })
            } else {
              setDraftTable({ headers: patch.headers, rows: patch.rows })
              scheduleSave()
            }
          }}
          onResetColWidths={
            expandedTableState.mode === 'box'
              ? () => {
                  handleBoxOverrideChange(expandedTableState.nodeId, { colWidths: undefined })
                  setNotice('已恢复模板默认列宽。')
                }
              : undefined
          }
          onNotice={setNotice}
        />
      ) : null}
      {handoffOpen ? (
        <PlanningCenterHandoff
          projectId={project.id}
          projectName={project.name}
          onClose={() => setHandoffOpen(false)}
          onChanged={reloadProject}
        />
      ) : null}
      {aiOpen ? (
        <KnowledgeAiDialog
          open={aiOpen}
          onOpenChange={setAiOpen}
          context={{
            projectId: project.id,
            projectName: project.name,
            sectionTitle: currentSec?.title || draftTitle || undefined,
            source: '企划中心',
          }}
          initialQuestion={`围绕「${project.name}」${(currentSec?.title || draftTitle) ? `的「${currentSec?.title || draftTitle}」章节` : ''}，梳理应重点关注的政策、竞品动向、产品差异化方向与风险节奏。`}
        />
      ) : null}
      {submitReviewOpen && wf ? (
        <WorkflowActions
          workflow={wf}
          pid={project.id}
          owner={_account.id}
          onChanged={reloadProject}
          entryOnly
          autoSubmit
          beforeAction={async () => {
            await flushSave()
            return true
          }}
          onClose={() => setSubmitReviewOpen(false)}
          onSubmitted={r => {
            setSubmitReviewOpen(false)
            openTaskReview(project.id, r.id)
          }}
        />
      ) : null}
    </div>
  )
}
