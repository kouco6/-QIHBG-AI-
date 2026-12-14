import { useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderTree,
  LayoutGrid,
  Pin,
  Plus,
  Search,
  Settings2,
  Star,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { Checkbox } from '@capability-ui/checkbox'
import { Input } from '@capability-ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { PptSlideSkeleton, collectBoxNodes, type SlideThemeTokens } from '@capability-ui/ppt-slide-skeleton'
import type { PlatformAccount } from '@/lib/platform-api'
import {
  PLANNING_CENTER_API,
  pcPost,
  pcUploadBinary,
  type PcSectionCatalogItem,
  type PcStagingInspect,
  type PcStyleLayout,
  type PcStylePack,
} from '@/lib/planning-center'
import { PlanningCenterSmartEditor } from './planning-center-smart-editor'
import { PlanningCenterSectionTreePicker } from './planning-center-section-tree-picker'

const DEFAULT_PREVIEW_THEME: SlideThemeTokens = {
  isDark: false,
  canvasBg: 'FFFFFF',
  cardBg: 'F8FAFC',
  divider: 'E2E8F0',
  titleText: '0F172A',
  bodyText: '334155',
  mutedText: '64748B',
  accentPrimary: '2B60FF',
  accentSecondary: '6096E6',
  accentSoft: 'F0F5FF',
  tableHeaderBg: '0F1423',
  tableHeaderText: 'FFFFFF',
}

type CategoryKey = 'all' | 'cards' | 'process' | 'visual' | 'table' | 'metrics'

const CATEGORY_PILLS: { key: CategoryKey; label: string }[] = [
  { key: 'all', label: '全部构图' },
  { key: 'cards', label: '卡片要点' },
  { key: 'process', label: '流程步骤' },
  { key: 'visual', label: '图文 / 矢量' },
  { key: 'table', label: '数据表格' },
  { key: 'metrics', label: '大数字指标' },
]

function matchesCategory(lay: PcStyleLayout, cat: CategoryKey): boolean {
  if (cat === 'all') return true
  const sp = lay.smartSpec
  if (sp?.root) {
    const nodes = collectBoxNodes(sp.root)
    const hasVisual = nodes.some(n => n.type === 'photo' || n.type === 'graphic')
    const hasTable = nodes.some(n => n.type === 'table')
    const isProcess = lay.structureKind === 'process' || nodes.some(n => n.type === 'stage-flow' || n.type === 'icon-list')
    if (cat === 'visual') return hasVisual
    if (cat === 'table') return hasTable
    if (cat === 'metrics') return false
    if (cat === 'process') return isProcess
    if (cat === 'cards') return !hasTable && !hasVisual
    return true
  }
  const blocks = sp?.rows?.flatMap(r => r.cols.map(c => c.block)) || []
  const hasPhotoOrGraphic = Boolean(sp?.hasPhoto || lay.hasImages || blocks.some(b => b.type === 'photo' || b.type === 'graphic'))
  const hasTable = Boolean(sp?.hasTable || lay.structureKind === 'table' || blocks.some(b => b.type === 'table'))
  const hasHero = Boolean(sp?.hasHeroMetric || blocks.some(b => b.type === 'hero'))
  const isSteps = lay.structureKind === 'process' || sp?.preset === 'h-bands' || sp?.preset === 'process-photo' || blocks.some(b => b.type === 'steps')
  if (cat === 'visual') return hasPhotoOrGraphic
  if (cat === 'table') return hasTable
  if (cat === 'metrics') return hasHero
  if (cat === 'process') return isSteps
  if (cat === 'cards') return !hasTable && !hasPhotoOrGraphic
  return true
}

/**
 * Minimalist 1:1 Elastic Layout Gallery (内容版式库).
 * - Clean composition gallery (zero heavy 33-page left sidebar).
 * - Unified single import flow (.pc-elastic.zip / multi-page bundle .zip / .pptx auto 1:1 elastic compile / .json).
 * - 6-Chapter Collapsible Checkbox Tree modal & editor tab for binding layouts to target planning pages.
 */
export function PlanningCenterLayouts({
  account,
  layouts,
  sectionCatalog,
  sectionDefaults = {},
  sectionOrders = {},
  activePacks = [],
  previewTheme,
  canManageShared,
  onChanged,
}: {
  account: PlatformAccount
  layouts: PcStyleLayout[]
  sectionCatalog: PcSectionCatalogItem[]
  sectionDefaults?: Record<string, string>
  sectionOrders?: Record<string, string[]>
  activePacks?: PcStylePack[]
  previewTheme?: SlideThemeTokens
  canManageShared: boolean
  onChanged: () => Promise<void>
}) {
  const [viewMode, setViewMode] = useState<'gallery' | 'by-page'>('gallery')
  const [librarySpace, setLibrarySpace] = useState<'custom' | 'builtin'>('custom')
  const [category, setCategory] = useState<CategoryKey>('all')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'personal' | 'shared'>('personal')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Page-centric management state (full V4.0 catalog: 00 卷首 ~ 07 卷尾)
  const contentPages = useMemo(() => sectionCatalog, [sectionCatalog])
  const [selectedPageCode, setSelectedPageCode] = useState<string>('')
  const [pageSearch, setPageSearch] = useState('')
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({})
  const [addToPageOpen, setAddToPageOpen] = useState(false)
  const [addToPageSpace, setAddToPageSpace] = useState<'all' | 'custom' | 'builtin'>('all')
  const [addToPageQuery, setAddToPageQuery] = useState('')
  const [addToPageChecked, setAddToPageChecked] = useState<string[]>([])

  // Multi-slide .pptx elastic compiler staging picker
  const [staging, setStaging] = useState<PcStagingInspect | null>(null)
  const [stageSelected, setStageSelected] = useState<Record<number, { checked: boolean; name: string; targetCode: string }>>({})
  const [dedupStaging, setDedupStaging] = useState(true)

  // Full-screen Visual Elastic Canvas Editor
  const [editingLayout, setEditingLayout] = useState<PcStyleLayout | null>(null)
  const [creatingLayout, setCreatingLayout] = useState(false)
  const [creatingTargetCode, setCreatingTargetCode] = useState<string>('overview')

  // Quick 6-Chapter Checkbox Tree Page-Binding modal
  const [bindingLayout, setBindingLayout] = useState<PcStyleLayout | null>(null)
  const [bindingCodes, setBindingCodes] = useState<string[]>([])

  const importInputRef = useRef<HTMLInputElement | null>(null)
  const importTargetCodeRef = useRef<string>('')
  const theme = previewTheme || DEFAULT_PREVIEW_THEME

  const sectionNameByCode = useMemo(() => {
    const m: Record<string, string> = {}
    sectionCatalog.forEach(s => { m[s.code] = s.title })
    return m
  }, [sectionCatalog])

  const elasticLayouts = useMemo(
    () => layouts.filter(l => Boolean(l.smartSpec)),
    [layouts],
  )

  const customLayouts = useMemo(
    () => elasticLayouts.filter(l => !l.builtin),
    [elasticLayouts],
  )

  const builtinLayouts = useMemo(
    () => elasticLayouts.filter(l => Boolean(l.builtin)),
    [elasticLayouts],
  )

  const spaceLayouts = librarySpace === 'builtin' ? builtinLayouts : customLayouts

  const filteredLayouts = useMemo(() => {
    const q = query.trim().toLowerCase()
    return spaceLayouts.filter(lay => {
      if (!matchesCategory(lay, category)) return false
      if (!q) return true
      const boundNames = (lay.recommendedSections || []).map(c => sectionNameByCode[c] || c).join(' ')
      return `${lay.name} ${lay.smartSpec?.summary || ''} ${boundNames}`.toLowerCase().includes(q)
    })
  }, [spaceLayouts, category, query, sectionNameByCode])

  const canEdit = (lay: PcStyleLayout) => {
    if (lay.builtin) return canManageShared
    return lay.scope === 'shared' ? canManageShared : lay.owner === account.id
  }

  const canManage = (lay: PcStyleLayout) => {
    if (lay.builtin) return false
    return lay.scope === 'shared' ? canManageShared : lay.owner === account.id
  }

  const manageableDrafts = useMemo(
    () => filteredLayouts.filter(l => l.status === 'draft' && canManage(l)),
    [filteredLayouts, canManageShared, account.id],
  )

  const activePage = useMemo(
    () => contentPages.find(p => p.code === selectedPageCode) || contentPages[0] || null,
    [contentPages, selectedPageCode],
  )

  const chapterGroups = useMemo(() => {
    const q = pageSearch.trim().toLowerCase()
    const order: string[] = []
    const byChapter = new Map<string, PcSectionCatalogItem[]>()
    for (const p of contentPages) {
      if (q && !`${p.chapter} ${p.title} ${p.code}`.toLowerCase().includes(q)) continue
      if (!byChapter.has(p.chapter)) {
        order.push(p.chapter)
        byChapter.set(p.chapter, [])
      }
      byChapter.get(p.chapter)!.push(p)
    }
    return order.map(ch => ({ chapter: ch, pages: byChapter.get(ch) || [] }))
  }, [contentPages, pageSearch])

  const layoutsByPageCode = useMemo(() => {
    const m = new Map<string, PcStyleLayout[]>()
    for (const p of contentPages) m.set(p.code, [])
    for (const lay of elasticLayouts) {
      for (const code of lay.recommendedSections || []) {
        if (m.has(code)) m.get(code)!.push(lay)
      }
    }
    // Also ensure pinned default layout appears under its page even if not in recommendedSections
    for (const [code, lid] of Object.entries(sectionDefaults)) {
      if (!m.has(code)) continue
      const list = m.get(code)!
      if (!list.some(l => l.id === lid)) {
        const hit = elasticLayouts.find(l => l.id === lid)
        if (hit) list.unshift(hit)
      }
    }
    for (const [code, list] of m.entries()) {
      const defId = sectionDefaults[code] || ''
      const customOrder = sectionOrders[code] || []
      const orderMap = new Map(customOrder.map((id, idx) => [id, idx]))
      list.sort((a, b) => {
        if (a.id === defId && b.id !== defId) return -1
        if (b.id === defId && a.id !== defId) return 1
        const oa = orderMap.has(a.id) ? orderMap.get(a.id)! : 9999
        const ob = orderMap.has(b.id) ? orderMap.get(b.id)! : 9999
        if (oa !== ob) return oa - ob
        if (Boolean(a.builtin) !== Boolean(b.builtin)) return Number(Boolean(a.builtin)) - Number(Boolean(b.builtin))
        if ((a.status === 'active') !== (b.status === 'active')) return a.status === 'active' ? -1 : 1
        return a.name.localeCompare(b.name, 'zh-CN')
      })
    }
    return m
  }, [contentPages, elasticLayouts, sectionDefaults, sectionOrders])

  const activePageLayouts = useMemo(
    () => (activePage ? layoutsByPageCode.get(activePage.code) || [] : []),
    [activePage, layoutsByPageCode],
  )

  const addableForActivePage = useMemo(() => {
    if (!activePage) return []
    const boundSet = new Set(activePageLayouts.map(l => l.id))
    const q = addToPageQuery.trim().toLowerCase()
    return elasticLayouts.filter(lay => {
      if (boundSet.has(lay.id)) return false
      if (addToPageSpace === 'custom' && lay.builtin) return false
      if (addToPageSpace === 'builtin' && !lay.builtin) return false
      if (q && !`${lay.name} ${lay.smartSpec?.summary || ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [activePage, activePageLayouts, elasticLayouts, addToPageSpace, addToPageQuery])

  const runPageSectionAction = async (
    action: 'bind' | 'unbind' | 'set-default' | 'clear-default' | 'reorder',
    sectionCode: string,
    extra: { layoutId?: string; layoutIds?: string[] },
    okMsg: string,
  ) => {
    setBusy(true)
    setError('')
    try {
      await pcPost('/layouts/section-manage', { action, sectionCode, ...extra })
      await onChanged()
      setNotice(okMsg)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleMovePageLayout = async (sectionCode: string, layoutId: string, delta: -1 | 1) => {
    const ids = (layoutsByPageCode.get(sectionCode) || []).map(l => l.id)
    const idx = ids.indexOf(layoutId)
    const nextIdx = idx + delta
    if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return
    const nextIds = [...ids]
    ;[nextIds[idx], nextIds[nextIdx]] = [nextIds[nextIdx], nextIds[idx]]
    await runPageSectionAction('reorder', sectionCode, { layoutIds: nextIds }, '已更新本页版式展示顺序。')
  }

  const openEditor = (lay: PcStyleLayout) => {
    setCreatingLayout(false)
    setEditingLayout(lay)
  }

  const openBindingModal = (lay: PcStyleLayout) => {
    setBindingLayout(lay)
    setBindingCodes(lay.recommendedSections || [])
  }

  const handleSaveBinding = async () => {
    if (!bindingLayout) return
    setBusy(true)
    setError('')
    try {
      await pcPost<PcStyleLayout>(`/layouts/${bindingLayout.id}/configure`, {
        revision: bindingLayout.revision,
        name: bindingLayout.name,
        recommendedSections: bindingCodes,
      })
      setBindingLayout(null)
      await onChanged()
      setNotice(`已更新版式「${bindingLayout.name}」的绑定企划页（共 ${bindingCodes.length} 页）。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleDuplicate = async (lay: PcStyleLayout) => {
    setBusy(true)
    setError('')
    try {
      const cloned = await pcPost<PcStyleLayout>(`/layouts/${lay.id}/duplicate`, {
        scope: canManageShared ? scope : 'personal',
      })
      setLibrarySpace('custom')
      await onChanged()
      openEditor(cloned)
      setNotice(`已复制到「自建与导入」空间：「${cloned.name}」。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleDropOrPickFile = async (file: File, targetSectionCode = '') => {
    const lower = file.name.toLowerCase()
    const secParam = targetSectionCode ? `&sectionCode=${encodeURIComponent(targetSectionCode)}` : ''
    setError('')
    setNotice('')

    if (lower.endsWith('.zip')) {
      setBusy(true)
      try {
        const res = await pcUploadBinary<
          PcStyleLayout | { bundle: true; count: number; items: PcStyleLayout[]; skipped?: { filename: string; reason: string }[] }
        >(`/layouts/import-zip?scope=${scope}${secParam}`, file)
        await onChanged()
        setLibrarySpace('custom')
        if ('bundle' in res && res.bundle) {
          setNotice(
            targetSectionCode
              ? `已批量导入 ${res.count} 套 1:1 弹性版式并绑定至「${sectionNameByCode[targetSectionCode] || targetSectionCode}」（草稿）。`
              : `已批量导入 ${res.count} 套 1:1 弹性版式（草稿），点击「绑定页面」或「编辑」核对后即可启用。`,
          )
        } else {
          const single = res as PcStyleLayout
          openEditor(single)
          setNotice(
            targetSectionCode
              ? `已导入 1:1 弹性版式「${single.name}」并绑定至「${sectionNameByCode[targetSectionCode] || targetSectionCode}」（草稿）。`
              : `已导入 1:1 弹性版式「${single.name}」（草稿），可在右侧树形目录勾选绑定页面并启用。`,
          )
        }
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setBusy(false)
      }
      return
    }

    if (lower.endsWith('.json')) {
      setBusy(true)
      try {
        const imported = await pcUploadBinary<PcStyleLayout>(`/layouts/import-smart?scope=${scope}${secParam}`, file)
        await onChanged()
        openEditor(imported)
        setNotice(`已导入弹性版式蓝图「${imported.name}」（草稿），核对后可立即启用。`)
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setBusy(false)
      }
      return
    }

    if (!lower.endsWith('.pptx')) {
      setError('请拖入标准 .pc-elastic.zip（单页或整套批量包）、.pptx 或 .json 弹性版式蓝图。')
      return
    }

    // Unified .pptx -> 1:1 Elastic Auto-Compile
    setBusy(true)
    try {
      const inspected = await pcUploadBinary<PcStagingInspect>('/layouts/inspect-pptx', file)
      if (inspected.isSingleSlide) {
        const slide0 = inspected.slides[0]
        const targetCode = targetSectionCode || slide0.recommendedSections?.[0] || 'overview'
        const res = await pcPost<{ items: PcStyleLayout[] }>('/layouts/extract-from-staging', {
          stagingId: inspected.stagingId,
          scope,
          mode: 'elastic',
          selections: [{
            slideNo: slide0.slideNo,
            name: slide0.name,
            targetSections: [targetCode],
            layoutType: slide0.layoutType,
          }],
        })
        await onChanged()
        if (res.items[0]) {
          openEditor(res.items[0])
          setNotice(`已将 .pptx 自动编译为 1:1 弹性版式「${res.items[0].name}」（草稿），可在画布微调并在右侧勾选绑定页面。`)
        }
      } else {
        const initSel: Record<number, { checked: boolean; name: string; targetCode: string }> = {}
        inspected.slides.forEach(sl => {
          initSel[sl.slideNo] = {
            checked: sl.charCount >= 15 || sl.tables.length > 0 || sl.slideNo === 1,
            name: sl.name,
            targetCode: targetSectionCode || sl.recommendedSections?.[0] || sectionCatalog[0]?.code || 'overview',
          }
        })
        setStageSelected(initSel)
        setStaging(inspected)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmStagingExtract = async () => {
    if (!staging) return
    const picks = staging.slides
      .filter(sl => stageSelected[sl.slideNo]?.checked)
      .map(sl => {
        const st = stageSelected[sl.slideNo]
        return {
          slideNo: sl.slideNo,
          name: st.name.trim() || sl.name,
          targetSections: st.targetCode ? [st.targetCode] : sl.recommendedSections,
          layoutType: sl.layoutType,
        }
      })
    if (!picks.length) {
      setError('请至少勾选 1 页进行 1:1 弹性编译。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await pcPost<{ items: PcStyleLayout[]; count: number }>('/layouts/extract-from-staging', {
        stagingId: staging.stagingId,
        scope,
        mode: 'elastic',
        selections: picks,
      })
      setStaging(null)
      await onChanged()
      if (res.items.length === 1) {
        openEditor(res.items[0])
      }
      setNotice(`已自动编译生成 ${res.count} 套 1:1 弹性版式（草稿），点击「绑定页面」或「编辑」即可启用。`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const runLayoutAction = async (lay: PcStyleLayout, action: 'activate' | 'draft' | 'delete') => {
    if (action === 'delete' && !window.confirm(`确认删除版式「${lay.name}」？`)) return
    setBusy(true)
    setError('')
    try {
      await pcPost(`/layouts/${lay.id}/${action}`, { revision: lay.revision })
      await onChanged()
      setNotice(
        action === 'activate'
          ? `已启用版式「${lay.name}」，现已在对应绑定的企划页面中可用。`
          : action === 'draft'
            ? `已将「${lay.name}」退回草稿。`
            : `已删除版式「${lay.name}」。`,
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleBatchActivateDrafts = async () => {
    if (!manageableDrafts.length) return
    if (!window.confirm(`确认批量启用当前展示的 ${manageableDrafts.length} 套版式草稿？`)) return
    setBusy(true)
    setError('')
    try {
      let okCount = 0
      for (const lay of manageableDrafts) {
        await pcPost(`/layouts/${lay.id}/activate`, { revision: lay.revision })
        okCount += 1
      }
      await onChanged()
      setNotice(`已批量启用 ${okCount} 套弹性版式。`)
    } catch (e) {
      await onChanged()
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleBatchDeleteDrafts = async () => {
    if (!manageableDrafts.length) return
    if (!window.confirm(`确认批量删除当前展示的 ${manageableDrafts.length} 套版式草稿？此操作不可恢复（不影响已启用与系统内置版式）。`)) return
    setBusy(true)
    setError('')
    try {
      let okCount = 0
      for (const lay of manageableDrafts) {
        await pcPost(`/layouts/${lay.id}/delete`, { revision: lay.revision })
        okCount += 1
      }
      await onChanged()
      setNotice(`已批量删除 ${okCount} 套版式草稿。`)
    } catch (e) {
      await onChanged()
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={`flex flex-col gap-4 rounded-xl transition ${dragging ? 'ring-2 ring-primary ring-offset-2' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => {
        e.preventDefault()
        setDragging(false)
        const f = e.dataTransfer.files?.[0]
        if (f) void handleDropOrPickFile(f)
      }}
    >
      {/* 顶部双视图切换（按版式浏览 vs 按企划页管理）+ 空间与筛选 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs" role="tablist" aria-label="内容版式管理视角">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'gallery'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${
                viewMode === 'gallery' ? 'bg-primary text-primary-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setViewMode('gallery')}
            >
              <LayoutGrid className="size-3.5" />
              按版式浏览
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'by-page'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${
                viewMode === 'by-page' ? 'bg-primary text-primary-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setViewMode('by-page')}
            >
              <FolderTree className="size-3.5" />
              按企划页管理 ({contentPages.length})
            </button>
          </div>

          {viewMode === 'gallery' ? (
            <>
              <span className="h-4 w-px bg-border" />
              <div className="inline-flex rounded-lg border bg-muted/45 p-0.5 text-xs" role="tablist" aria-label="版式来源空间">
                <button
                  type="button"
                  role="tab"
                  aria-selected={librarySpace === 'custom'}
                  className={`rounded-md px-2.5 py-1.5 font-semibold transition ${
                    librarySpace === 'custom' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                  onClick={() => { setLibrarySpace('custom'); setCategory('all') }}
                >
                  自建与导入 ({customLayouts.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={librarySpace === 'builtin'}
                  className={`rounded-md px-2.5 py-1.5 font-semibold transition ${
                    librarySpace === 'builtin' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                  onClick={() => { setLibrarySpace('builtin'); setCategory('all') }}
                >
                  系统内置 ({builtinLayouts.length})
                </button>
              </div>
              <div className="pc-filter-pills" role="tablist" aria-label="按构图类型筛选">
                {CATEGORY_PILLS.map(p => (
                  <button
                    key={p.key}
                    type="button"
                    role="tab"
                    aria-selected={category === p.key}
                    className={`pc-f-pill ${category === p.key ? 'is-active' : ''}`}
                    onClick={() => setCategory(p.key)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="relative w-40">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="搜索版式名称或绑定页"
                  className="h-8 pl-8 text-xs"
                  placeholder="搜构图或绑定页…"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </div>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">
              点选左侧任意企划页，直观管理该页可用的全部版式与「默认首推」版式
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageShared ? (
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="radiogroup" aria-label="新建或导入归属范围">
              <button
                type="button"
                className={`rounded-md px-2 py-1 font-medium transition ${scope === 'personal' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'}`}
                onClick={() => setScope('personal')}
              >
                个人
              </button>
              <button
                type="button"
                className={`rounded-md px-2 py-1 font-medium transition ${scope === 'shared' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'}`}
                onClick={() => setScope('shared')}
              >
                团队共享
              </button>
            </div>
          ) : null}

          {manageableDrafts.length >= 2 ? (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleBatchActivateDrafts()}>
                <Check className="size-3.5" />
                批量启用 ({manageableDrafts.length})
              </Button>
              <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => void handleBatchDeleteDrafts()}>
                <Trash2 className="size-3.5" />
                批量删除草稿 ({manageableDrafts.length})
              </Button>
            </>
          ) : null}

          <input
            ref={importInputRef}
            type="file"
            accept=".zip,.pptx,.json"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              const targetCode = importTargetCodeRef.current
              importTargetCodeRef.current = ''
              if (f) void handleDropOrPickFile(f, targetCode)
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              importTargetCodeRef.current = viewMode === 'by-page' && activePage ? activePage.code : ''
              importInputRef.current?.click()
            }}
          >
            <Upload className="size-3.5" />
            {busy ? '处理中…' : '导入 .zip / .pptx'}
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setEditingLayout(null)
              setCreatingTargetCode(viewMode === 'by-page' && activePage ? activePage.code : 'overview')
              setCreatingLayout(true)
            }}
          >
            <Plus className="size-3.5" />
            新建版式
          </Button>
        </div>
      </div>

      {error ? <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg border bg-muted p-3 text-sm">{notice}</p> : null}

      {/* ==================== 视图二：按企划页管理（V4.0 00 卷首 ~ 07 卷尾完整目录 -> 每页可用版式与默认首推） ==================== */}
      {viewMode === 'by-page' ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[276px_minmax(0,1fr)]" aria-label="按企划页管理版式">
          {/* 左侧：V4.0 可折叠企划页目录树 */}
          <aside className="flex max-h-[72vh] flex-col overflow-hidden rounded-xl border bg-card">
            <div className="border-b p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="搜索企划页面"
                  className="h-8 pl-8 text-xs"
                  placeholder="搜章节或页面名称…"
                  value={pageSearch}
                  onChange={e => setPageSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {chapterGroups.map(grp => {
                const collapsed = Boolean(collapsedChapters[grp.chapter])
                return (
                  <div key={grp.chapter} className="mb-1.5">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11.5px] font-bold text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      onClick={() => setCollapsedChapters(prev => ({ ...prev, [grp.chapter]: !prev[grp.chapter] }))}
                    >
                      <span className="flex items-center gap-1 truncate">
                        {collapsed ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                        <span className="truncate">{grp.chapter}</span>
                      </span>
                      <span className="shrink-0 text-[10px] font-normal">{grp.pages.length}</span>
                    </button>
                    {!collapsed ? (
                      <div className="mt-0.5 flex flex-col gap-0.5 pl-2">
                        {grp.pages.map(pg => {
                          const isSel = activePage?.code === pg.code
                          const bound = layoutsByPageCode.get(pg.code) || []
                          const hasDef = Boolean(sectionDefaults[pg.code])
                          return (
                            <button
                              key={pg.code}
                              type="button"
                              aria-current={isSel ? 'page' : undefined}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                                isSel
                                  ? 'bg-primary/12 font-semibold text-primary ring-1 ring-primary/25'
                                  : 'text-foreground/85 hover:bg-muted/60'
                              }`}
                              onClick={() => setSelectedPageCode(pg.code)}
                            >
                              <span className="flex min-w-0 items-center gap-1.5 truncate">
                                {hasDef ? <Star className="size-3 shrink-0 fill-amber-400 text-amber-500" /> : null}
                                <span className="truncate">{pg.title}</span>
                              </span>
                              <span
                                className={`shrink-0 rounded-full px-1.5 py-0.2 text-[10px] font-medium ${
                                  bound.length > 0
                                    ? isSel
                                      ? 'bg-primary/15 text-primary'
                                      : 'bg-muted text-muted-foreground'
                                    : 'bg-amber-500/10 text-amber-600'
                                }`}
                              >
                                {bound.length} 套
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </aside>

          {/* 右侧：当前选中企划页的已绑定版式与默认首推管理 */}
          <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
            {activePage ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-foreground">{activePage.title}</h3>
                      <Badge variant="outline" className="text-[10.5px]">{activePage.chapter}</Badge>
                      {activePage.required ? (
                        <Badge variant="secondary" className="text-[10.5px] text-primary">必填页</Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10.5px] text-muted-foreground">可选页</Badge>
                      )}
                      <Badge variant="secondary" className="text-[10.5px]">已绑定 {activePageLayouts.length} 套</Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {activePage.guidance
                        ? `${activePage.guidance} `
                        : ''}
                      在工作室切到「{activePage.title}」时，优先使用标有「默认首推」的已启用版式。
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        importTargetCodeRef.current = activePage.code
                        importInputRef.current?.click()
                      }}
                    >
                      <Upload className="size-3.5" />
                      导入到本页
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setEditingLayout(null)
                        setCreatingTargetCode(activePage.code)
                        setCreatingLayout(true)
                      }}
                    >
                      <Plus className="size-3.5" />
                      新建到本页
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setAddToPageChecked([])
                        setAddToPageQuery('')
                        setAddToPageSpace('all')
                        setAddToPageOpen(true)
                      }}
                    >
                      <Plus className="size-3.5" />
                      为本页添加版式
                    </Button>
                  </div>
                </div>

                {activePageLayouts.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-muted/20 p-12 text-center text-sm text-muted-foreground">
                    <div>「{activePage.title}」尚未绑定任何版式。</div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAddToPageChecked([])
                        setAddToPageQuery('')
                        setAddToPageSpace('all')
                        setAddToPageOpen(true)
                      }}
                    >
                      <Plus className="size-3.5" />
                      立即为本页添加版式
                    </Button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {activePageLayouts.map((lay, layIdx) => {
                      const isDefault = sectionDefaults[activePage.code] === lay.id
                      return (
                        <div
                          key={lay.id}
                          className={`group flex flex-col overflow-hidden rounded-xl border bg-card transition ${
                            isDefault ? 'border-primary ring-1 ring-primary/35 shadow-sm' : 'hover:border-primary/45 hover:shadow-sm'
                          }`}
                        >
                          <div
                            className="relative cursor-pointer bg-muted/20 p-3"
                            onClick={() => (canEdit(lay) ? openEditor(lay) : undefined)}
                          >
                            <PptSlideSkeleton
                              compact
                              theme={theme}
                              layoutId={lay.id}
                              layoutType={lay.layout_type}
                              sectionCode={activePage?.code}
                              title={lay.name.replace(/^自适应\s*·\s*/, '')}
                              smartSpec={lay.smartSpec}
                            />
                            <div className="pointer-events-none absolute top-4 left-4 flex items-center gap-1.5">
                              {isDefault ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-white shadow-2xs">
                                  <Star className="size-3 fill-white" />
                                  默认首推
                                </span>
                              ) : null}
                            </div>
                            <span
                              className={`pointer-events-none absolute top-4 right-4 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-2xs ${
                                lay.status === 'active'
                                  ? 'bg-emerald-600/90 text-white'
                                  : 'bg-slate-700/85 text-white'
                              }`}
                            >
                              {lay.status === 'active' ? '已启用' : '草稿'}
                            </span>
                          </div>
                          <div className="flex flex-1 flex-col gap-2 p-3">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-foreground" title={lay.name}>
                                  {lay.name.replace(/^自适应\s*·\s*/, '')}
                                </div>
                                <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                                  {lay.smartSpec?.summary || '1:1 弹性自适应通用版式'}
                                </p>
                              </div>
                              <Badge variant="outline" className="shrink-0 text-[10px]">
                                {lay.builtin ? '内置' : lay.scope === 'shared' ? '共享' : '个人'}
                              </Badge>
                            </div>
                            <div className="mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t pt-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isDefault ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="h-7 px-2.5 text-xs"
                                    disabled={busy}
                                    onClick={() =>
                                      void runPageSectionAction(
                                        'clear-default',
                                        activePage.code,
                                        {},
                                        `已取消「${activePage.title}」的默认首推固定。`,
                                      )
                                    }
                                  >
                                    <Pin className="size-3" />
                                    取消默认
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2.5 text-xs"
                                    disabled={busy}
                                    onClick={() =>
                                      void runPageSectionAction(
                                        'set-default',
                                        activePage.code,
                                        { layoutId: lay.id },
                                        `已将「${lay.name}」设为「${activePage.title}」默认首推版式。`,
                                      )
                                    }
                                  >
                                    <Star className="size-3" />
                                    设为默认首推
                                  </Button>
                                )}
                                {canManage(lay) && lay.status !== 'active' ? (
                                  <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void runLayoutAction(lay, 'activate')}>
                                    <Check className="size-3" />
                                    启用
                                  </Button>
                                ) : null}
                                {canEdit(lay) ? (
                                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => openEditor(lay)}>
                                    <Settings2 className="size-3" />
                                    编辑
                                  </Button>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-0.5">
                                {activePageLayouts.length > 1 ? (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                                      title="前移（提高推荐顺序）"
                                      aria-label={`前移 ${lay.name}`}
                                      disabled={busy || layIdx === 0 || (layIdx === 1 && sectionDefaults[activePage.code] === activePageLayouts[0]?.id)}
                                      onClick={() => void handleMovePageLayout(activePage.code, lay.id, -1)}
                                    >
                                      <ArrowUp className="size-3" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                                      title="后移（降低推荐顺序）"
                                      aria-label={`后移 ${lay.name}`}
                                      disabled={busy || layIdx === activePageLayouts.length - 1 || isDefault}
                                      onClick={() => void handleMovePageLayout(activePage.code, lay.id, 1)}
                                    >
                                      <ArrowDown className="size-3" />
                                    </Button>
                                  </>
                                ) : null}
                                {canEdit(lay) && (lay.recommendedSections || []).includes(activePage.code) ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs text-destructive/80 hover:bg-destructive/10 hover:text-destructive"
                                    disabled={busy}
                                    title="仅从当前页面解绑，不会删除版式本身"
                                    onClick={() =>
                                      void runPageSectionAction(
                                        'unbind',
                                        activePage.code,
                                        { layoutId: lay.id },
                                        `已将「${lay.name}」从「${activePage.title}」移出（版式本身仍保留在库中）。`,
                                      )
                                    }
                                  >
                                    <Unlink className="size-3" />
                                    移出本页
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="p-8 text-center text-sm text-muted-foreground">暂无标准企划页面目录。</div>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 极简构图画廊网格 */}
          {librarySpace === 'builtin' ? (
        <div className="rounded-lg border bg-muted/35 px-3.5 py-2 text-xs text-muted-foreground">
          此空间为平台预置的 {builtinLayouts.length} 套系统内置弹性版式（已与您的「自建与导入」完全隔离）；可直接选用，或点卡片右下角「复制副本」到自建空间独立改造。
        </div>
      ) : null}
      {filteredLayouts.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card/50 p-12 text-center text-sm text-muted-foreground">
          <div>
            {librarySpace === 'custom' && customLayouts.length === 0
              ? '「自建与导入」空间暂无版式。直接将 1:1 弹性数据包（.pc-elastic.zip）或 .pptx 拖到此区域即可导入。'
              : '当前筛选下暂无匹配版式。'}
          </div>
          {librarySpace === 'custom' && customLayouts.length === 0 ? (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => importInputRef.current?.click()}>
                <Upload className="size-3.5" />
                导入 .zip / .pptx
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLibrarySpace('builtin')}>
                查看系统内置 ({builtinLayouts.length})
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredLayouts.map(lay => {
            const boundCodes = lay.recommendedSections || []
            const boundPreview = boundCodes.slice(0, 3).map(c => sectionNameByCode[c] || c).join('、')
            return (
              <div
                key={lay.id}
                className="group flex flex-col overflow-hidden rounded-xl border bg-card transition hover:border-primary/45 hover:shadow-md"
              >
                {/* 大留白 16:9 实时换色预览区 */}
                <div
                  className="relative cursor-pointer bg-muted/20 p-3"
                  onClick={() => (canEdit(lay) ? openEditor(lay) : openBindingModal(lay))}
                >
                  <PptSlideSkeleton
                    compact
                    theme={theme}
                    layoutId={lay.id}
                    layoutType={lay.layout_type}
                    title={lay.name.replace(/^自适应\s*·\s*/, '')}
                    smartSpec={lay.smartSpec}
                  />
                  <span
                    className={`pointer-events-none absolute top-4 right-4 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-2xs ${
                      lay.status === 'active'
                        ? 'bg-emerald-600/90 text-white'
                        : 'bg-slate-700/85 text-white'
                    }`}
                  >
                    {lay.status === 'active' ? '已启用' : '草稿'}
                  </span>
                </div>

                {/* 极简底部信息与操作 */}
                <div className="flex flex-1 flex-col gap-2.5 p-3.5 pt-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground" title={lay.name}>
                        {lay.name.replace(/^自适应\s*·\s*/, '')}
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-[11.5px] text-muted-foreground">
                        {lay.smartSpec?.summary || '1:1 弹性自适应通用版式'}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {lay.builtin ? '内置' : lay.scope === 'shared' ? '共享' : '个人'}
                    </Badge>
                  </div>

                  {/* 绑定页面摘要（可点击直接打开 6 大章打勾树） */}
                  <button
                    type="button"
                    disabled={!canEdit(lay)}
                    onClick={() => openBindingModal(lay)}
                    className="flex items-center gap-1.5 rounded-lg bg-muted/45 px-2.5 py-1.5 text-left text-[11px] text-muted-foreground transition hover:bg-primary/8 hover:text-primary disabled:cursor-default disabled:hover:bg-muted/45 disabled:hover:text-muted-foreground"
                    title="点击通过企划目录树勾选该版式服务的页面"
                  >
                    <FolderTree className="size-3.5 shrink-0 text-primary/80" />
                    <span className="min-w-0 flex-1 truncate">
                      {boundCodes.length > 0
                        ? `绑定 ${boundCodes.length} 页：${boundPreview}${boundCodes.length > 3 ? ' 等' : ''}`
                        : '尚未绑定企划页（点击打勾绑定）'}
                    </span>
                  </button>

                  <div className="mt-auto flex items-center justify-between gap-1 border-t pt-2.5">
                    <div className="flex items-center gap-1.5">
                      {canEdit(lay) ? (
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => openEditor(lay)}>
                          <Settings2 className="size-3.5" />
                          编辑版式
                        </Button>
                      ) : null}
                      {canManage(lay) ? (
                        lay.status !== 'active' ? (
                          <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void runLayoutAction(lay, 'activate')}>
                            <Check className="size-3.5" />
                            启用
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" disabled={busy} onClick={() => void runLayoutAction(lay, 'draft')}>
                            退草稿
                          </Button>
                        )
                      ) : null}
                    </div>

                    <div className="flex items-center gap-0.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                        title="复制为新副本"
                        disabled={busy}
                        onClick={() => void handleDuplicate(lay)}
                      >
                        <Copy className="size-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                        title="导出 .pc-elastic.zip 数据包"
                        onClick={() => {
                          const a = document.createElement('a')
                          a.href = `${PLANNING_CENTER_API}/layouts/${lay.id}/export-zip`
                          a.download = `${lay.name}.pc-elastic.zip`
                          a.click()
                        }}
                      >
                        <Download className="size-3.5" />
                      </Button>
                      {canManage(lay) ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-destructive/80 hover:bg-destructive/10 hover:text-destructive"
                          title={`删除 ${lay.name}`}
                          aria-label={`删除 ${lay.name}`}
                          disabled={busy}
                          onClick={() => void runLayoutAction(lay, 'delete')}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
        </>
      )}

      {/* ==================== 「为本页添加版式」多选弹窗 ==================== */}
      <Dialog open={addToPageOpen && !!activePage} onOpenChange={open => { if (!open) setAddToPageOpen(false) }}>
        <DialogContent className="w-[min(94vw,860px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>为「{activePage?.title}」添加可用版式</DialogTitle>
            <DialogDescription>
              勾选要绑定到本页的版式（可从自建与导入或系统内置中任选）；绑定后即可在本页将其设为「默认首推」或在工作室自由切换。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="pc-filter-pills">
              {([
                ['all', '全部未绑定'],
                ['custom', '自建与导入'],
                ['builtin', '系统内置'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={`pc-f-pill ${addToPageSpace === k ? 'is-active' : ''}`}
                  onClick={() => setAddToPageSpace(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="relative w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="搜索版式名称…"
                value={addToPageQuery}
                onChange={e => setAddToPageQuery(e.target.value)}
              />
            </div>
          </div>
          <div className="grid max-h-[54vh] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            {addableForActivePage.length === 0 ? (
              <div className="col-span-full rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
                暂无可添加的未绑定版式。
              </div>
            ) : (
              addableForActivePage.map(lay => {
                const editable = canEdit(lay)
                const checked = addToPageChecked.includes(lay.id)
                return (
                  <div
                    key={lay.id}
                    className={`flex flex-col overflow-hidden rounded-lg border p-2 transition ${
                      checked ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'bg-card hover:border-primary/40'
                    }`}
                    onClick={() => {
                      if (!editable) return
                      setAddToPageChecked(prev =>
                        prev.includes(lay.id) ? prev.filter(x => x !== lay.id) : [...prev, lay.id],
                      )
                    }}
                  >
                    <PptSlideSkeleton
                      compact
                      theme={theme}
                      layoutId={lay.id}
                      layoutType={lay.layout_type}
                      title={lay.name.replace(/^自适应\s*·\s*/, '')}
                      smartSpec={lay.smartSpec}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold">
                        <Checkbox
                          disabled={!editable}
                          checked={checked}
                          onCheckedChange={v => {
                            if (!editable) return
                            setAddToPageChecked(prev =>
                              v ? [...new Set([...prev, lay.id])] : prev.filter(x => x !== lay.id),
                            )
                          }}
                        />
                        <span className="truncate">{lay.name.replace(/^自适应\s*·\s*/, '')}</span>
                      </label>
                      <Badge variant="outline" className="shrink-0 text-[9.5px]">
                        {lay.builtin ? '内置' : lay.status === 'active' ? '已启用' : '草稿'}
                      </Badge>
                    </div>
                    {!editable && activePage ? (
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px] text-muted-foreground">
                        <span>非管理员不可改内置绑定</span>
                        <button
                          type="button"
                          className="font-medium text-primary hover:underline"
                          onClick={e => {
                            e.stopPropagation()
                            setAddToPageOpen(false)
                            void runPageSectionAction(
                              'set-default',
                              activePage.code,
                              { layoutId: lay.id },
                              `已将「${lay.name}」设为「${activePage.title}」个人默认首推。`,
                            )
                          }}
                        >
                          设为个人默认
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddToPageOpen(false)}>取消</Button>
            <Button
              disabled={busy || !activePage || addToPageChecked.length === 0}
              onClick={async () => {
                if (!activePage || !addToPageChecked.length) return
                const count = addToPageChecked.length
                setAddToPageOpen(false)
                await runPageSectionAction(
                  'bind',
                  activePage.code,
                  { layoutIds: addToPageChecked },
                  `已为「${activePage.title}」添加 ${count} 套可用版式。`,
                )
              }}
            >
              <Check className="size-3.5" />
              确认添加 ({addToPageChecked.length} 套)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== 快捷「绑定企划页面」树形打勾弹窗 ==================== */}
      <Dialog open={!!bindingLayout} onOpenChange={open => { if (!open) setBindingLayout(null) }}>
        <DialogContent className="w-[min(92vw,480px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>绑定服务页面：{bindingLayout?.name}</DialogTitle>
            <DialogDescription>
              通过 6 大章企划目录树打勾选择此通用版式服务的页面；在企划工作室切到对应页面时会自动推荐并匹配。
            </DialogDescription>
          </DialogHeader>
          <PlanningCenterSectionTreePicker
            sectionCatalog={sectionCatalog}
            selectedCodes={bindingCodes}
            onChange={setBindingCodes}
            compact
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setBindingLayout(null)}>取消</Button>
            <Button disabled={busy} onClick={() => void handleSaveBinding()}>
              <Check className="size-3.5" />
              {busy ? '保存中…' : `保存绑定 (${bindingCodes.length} 页)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== 多页 .pptx 挑页 1:1 弹性编译弹窗 ==================== */}
      <Dialog open={!!staging} onOpenChange={open => { if (!open) setStaging(null) }}>
        <DialogContent className="w-[min(94vw,920px)] max-w-none!">
          <DialogHeader>
            <DialogTitle>从多页 PPT 自动编译 1:1 弹性版式：{staging?.sourceFilename}</DialogTitle>
            <DialogDescription>
              勾选需要提取的内容页并指定初始绑定页面，平台将自动提取 1:1 视觉皮肤与弹性栅格（默认草稿）。
            </DialogDescription>
          </DialogHeader>
          {staging ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs">
                <label className="flex items-center gap-2 font-medium">
                  <Checkbox checked={dedupStaging} onCheckedChange={v => setDedupStaging(Boolean(v))} />
                  自动合并仅颜色/文案不同的重复结构页
                </label>
                <span className="text-muted-foreground">共扫描 {staging.slideCount} 页</span>
              </div>
              <div className="pc-layout-grid max-h-[52vh] overflow-y-auto pr-1">
                {(() => {
                  const seenFp = new Set<string>()
                  const list = dedupStaging
                    ? staging.slides.filter(sl => {
                        const fp = sl.fingerprint || String(sl.slideNo)
                        if (seenFp.has(fp)) return false
                        seenFp.add(fp)
                        return true
                      })
                    : staging.slides
                  return list.map(sl => {
                    const st = stageSelected[sl.slideNo] || { checked: false, name: sl.name, targetCode: 'overview' }
                    return (
                      <div key={sl.slideNo} className={`pc-layout-tile ${st.checked ? 'is-selected' : ''}`}>
                        <PptSlideSkeleton compact theme={staging.theme} title={sl.name} skeleton={sl.skeleton} />
                        <label className="flex items-center gap-2 text-xs font-semibold">
                          <Checkbox
                            checked={st.checked}
                            onCheckedChange={v => setStageSelected(prev => ({
                              ...prev,
                              [sl.slideNo]: { ...st, checked: Boolean(v) },
                            }))}
                          />
                          <span className="truncate">P{sl.slideNo} · {sl.name}</span>
                        </label>
                        <select
                          aria-label={`第 ${sl.slideNo} 页初始绑定页面`}
                          className="h-7 rounded border border-input bg-background px-1.5 text-[11px]"
                          value={st.targetCode}
                          onChange={e => setStageSelected(prev => ({
                            ...prev,
                            [sl.slideNo]: { ...st, targetCode: e.target.value, checked: true },
                          }))}
                        >
                          {sectionCatalog.map(sec => (
                            <option key={sec.code} value={sec.code}>{sec.chapter.split(' ')[0]} · {sec.title}</option>
                          ))}
                        </select>
                      </div>
                    )
                  })
                })()}
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setStaging(null)}>取消</Button>
            <Button disabled={busy} onClick={() => void handleConfirmStagingExtract()}>
              {busy ? '编译中…' : `编译生成 ${Object.values(stageSelected).filter(x => x.checked).length} 套弹性版式草稿`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== 全屏 1:1 弹性版式画布编辑器 ==================== */}
      {creatingLayout || editingLayout ? (
        <PlanningCenterSmartEditor
          layout={creatingLayout ? null : editingLayout}
          scope={canManageShared ? scope : 'personal'}
          sectionCatalog={sectionCatalog}
          activePacks={activePacks}
          defaultTheme={theme}
          defaultTargetCode={creatingTargetCode || 'overview'}
          onClose={() => { setCreatingLayout(false); setEditingLayout(null) }}
          onSaved={async (saved, alsoActivate) => {
            setCreatingLayout(false)
            setEditingLayout(null)
            await onChanged()
            setNotice(
              alsoActivate && !saved.builtin
                ? `版式「${saved.name}」已保存并启用，可在绑定的企划页面中选用。`
                : `版式「${saved.name}」修改已保存。`,
            )
          }}
        />
      ) : null}
    </div>
  )
}
