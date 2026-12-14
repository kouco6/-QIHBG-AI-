import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Eye,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Shapes,
  Trash2,
} from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Checkbox } from '@capability-ui/checkbox'
import { Input } from '@capability-ui/input'
import { BUSINESS_ICONS } from '@capability-ui/ppt-business-icons'
import {
  SMART_BLOCK_CATALOG,
  SMART_BOX_TYPE_LABELS,
  SmartLayoutCanvas,
  collectBoxNodes,
  createDefaultSmartBlock,
  findBoxNode,
  makeSmartId,
  presetToBlockRows,
  updateBoxNode,
  type SlideThemeTokens,
  type SmartBlock,
  type SmartBlockSkin,
  type SmartBlockType,
  type SmartBoxItem,
  type SmartBoxNode,
  type SmartLayoutDensity,
  type SmartLayoutSpec,
  type SmartRow,
} from '@capability-ui/ppt-slide-skeleton'
import {
  pcPost,
  type PcSectionCatalogItem,
  type PcStyleLayout,
  type PcStylePack,
} from '@/lib/planning-center'
import { PlanningCenterSectionTreePicker } from './planning-center-section-tree-picker'

const TRIAL_THEMES: { id: string; name: string; swatch: string; theme: SlideThemeTokens }[] = [
  {
    id: 'blue',
    name: '现代商务深蓝',
    swatch: '#2B60FF',
    theme: {
      isDark: false, canvasBg: 'FFFFFF', cardBg: 'FFFFFF', divider: 'E2E8F0',
      titleText: '0F172A', bodyText: '334155', mutedText: '64748B',
      accentPrimary: '2B60FF', accentSecondary: '0EA5E9', accentSoft: 'F0F5FF',
      tableHeaderBg: '0F172A', tableHeaderText: 'FFFFFF',
    },
  },
  {
    id: 'red',
    name: '庄重党政红金',
    swatch: '#C00000',
    theme: {
      isDark: false, canvasBg: 'FFFFFF', cardBg: 'FFFFFF', divider: 'E7E5E4',
      titleText: '1C1917', bodyText: '3F3F46', mutedText: '71717A',
      accentPrimary: 'C00000', accentSecondary: 'EBA64B', accentSoft: 'FEF2F2',
      tableHeaderBg: '9F0D18', tableHeaderText: 'FFFFFF',
    },
  },
  {
    id: 'amber',
    name: '咨询暖灰琥珀',
    swatch: '#B45309',
    theme: {
      isDark: false, canvasBg: 'FAF8F5', cardBg: 'FFFFFF', divider: 'E7E5E4',
      titleText: '1C1917', bodyText: '44403C', mutedText: '78716C',
      accentPrimary: 'B45309', accentSecondary: '0F766E', accentSoft: 'FEF7ED',
      tableHeaderBg: '292524', tableHeaderText: 'FAFAF9',
    },
  },
]

function cloneRows(rows: SmartRow[]): SmartRow[] {
  return rows.map(r => ({
    ...r,
    cols: r.cols.map(c => ({
      ...c,
      block: {
        ...c.block,
        skin: c.block.skin
          ? {
              ...c.block.skin,
              gradient: c.block.skin.gradient ? { ...c.block.skin.gradient } : undefined,
              accentBar: c.block.skin.accentBar ? { ...c.block.skin.accentBar } : undefined,
            }
          : undefined,
        items: c.block.items?.map(it => ({
          ...it,
          skin: it.skin ? { ...it.skin } : undefined,
        })),
        headers: c.block.headers ? [...c.block.headers] : undefined,
        rows: c.block.rows ? c.block.rows.map(row => [...row]) : undefined,
      },
    })),
  }))
}

function makeStarterRows(): SmartRow[] {
  return [
    { id: makeSmartId('row'), grow: false, cols: [{ id: makeSmartId('col'), weight: 1, block: createDefaultSmartBlock('banner') }] },
    { id: makeSmartId('row'), grow: true, cols: [{ id: makeSmartId('col'), weight: 1, block: createDefaultSmartBlock('cards') }] },
  ]
}

/**
 * General-Purpose 1:1 Elastic Layout Canvas Editor (通用版式画布编辑器).
 * - Top Format Bar (PptFormatBar): Fill, Accent Bar, Radius/Shadow, Font Size/Style/LineHeight/Align + Undo/Redo.
 * - Right Panel (zero visual-style duplication):
 *   1) 「结构」: Page rhythm, block type, row columns, card columns & connectors, generic placeholders, sample items.
 *   2) 「绑定页面」: 6-Chapter collapsible checkbox directory tree.
 */
export function PlanningCenterSmartEditor({
  layout,
  scope = 'personal',
  sectionCatalog,
  activePacks = [],
  defaultTheme,
  defaultTargetCode = 'overview',
  onClose,
  onSaved,
}: {
  layout?: PcStyleLayout | null
  scope?: 'personal' | 'shared'
  sectionCatalog: PcSectionCatalogItem[]
  activePacks?: PcStylePack[]
  defaultTheme?: SlideThemeTokens
  defaultTargetCode?: string
  onClose: () => void
  onSaved: (saved: PcStyleLayout, alsoActivate: boolean) => Promise<void>
}) {
  const isNew = !layout
  const isBoxMode = Boolean(layout?.smartSpec?.root)
  const initRows = useMemo(
    () => (layout?.smartSpec && !layout.smartSpec.root ? presetToBlockRows(layout.smartSpec) : makeStarterRows()),
    [layout],
  )
  const initBoxRoot = useMemo<SmartBoxNode | null>(
    () => (layout?.smartSpec?.root ? JSON.parse(JSON.stringify(layout.smartSpec.root)) : null),
    [layout],
  )
  const [name, setName] = useState(layout?.name || '新建通用弹性版式')
  const [rows, setRows] = useState<SmartRow[]>(initRows)
  const [boxRoot, setBoxRoot] = useState<SmartBoxNode | null>(initBoxRoot)
  const [, setUndoStack] = useState<SmartRow[][]>([])
  const [, setRedoStack] = useState<SmartRow[][]>([])
  const [, setBoxUndoStack] = useState<SmartBoxNode[]>([])
  const [, setBoxRedoStack] = useState<SmartBoxNode[]>([])
  const [density, setDensity] = useState<SmartLayoutDensity>(layout?.smartSpec?.style?.density || 'normal')
  const [targetCodes, setTargetCodes] = useState<string[]>(
    layout?.recommendedSections?.length
      ? layout.recommendedSections
      : [defaultTargetCode !== 'all' ? defaultTargetCode : 'overview'],
  )
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(
    isBoxMode
      ? (collectBoxNodes(initBoxRoot).find(n => n.type !== 'vstack' && n.type !== 'hstack')?.id || null)
      : (initRows[0]?.cols[0]?.block.id || null),
  )
  const [panelTab, setPanelTab] = useState<'structure' | 'pages'>('structure')
  const [panelHidden, setPanelHidden] = useState(false)
  const [iconPickerIdx, setIconPickerIdx] = useState<number | null>(null)
  const [activeIconTarget, setActiveIconTarget] = useState<{ blockId: string; itemIdx: number } | null>(null)
  const [editorIconQuery, setEditorIconQuery] = useState('')
  const [trialThemeId, setTrialThemeId] = useState<string>('blue')
  const [onionOpacity, setOnionOpacity] = useState<0 | 35 | 60>(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const previewTheme = useMemo<SlideThemeTokens>(() => {
    const found = TRIAL_THEMES.find(t => t.id === trialThemeId)
    if (found) return found.theme
    const pk = activePacks.find(p => p.id === trialThemeId)
    if (pk) return pk.theme
    return defaultTheme || TRIAL_THEMES[0].theme
  }, [trialThemeId, activePacks, defaultTheme])

  const commitRows = useCallback((updater: (prev: SmartRow[]) => SmartRow[], pushUndo = true) => {
    setRows(prev => {
      const next = updater(cloneRows(prev))
      if (pushUndo) {
        setUndoStack(st => [...st.slice(-29), cloneRows(prev)])
        setRedoStack([])
      }
      return next
    })
  }, [])

  const commitBoxRoot = useCallback((updater: (prev: SmartBoxNode) => SmartBoxNode) => {
    setBoxRoot(prev => {
      if (!prev) return prev
      const snap = JSON.parse(JSON.stringify(prev)) as SmartBoxNode
      const next = updater(JSON.parse(JSON.stringify(prev)) as SmartBoxNode)
      setBoxUndoStack(st => [...st.slice(-29), snap])
      setBoxRedoStack([])
      return next
    })
  }, [])

  const patchBoxNode = useCallback((nodeId: string, patch: Partial<SmartBoxNode>) => {
    commitBoxRoot(prev => updateBoxNode(prev, nodeId, n => ({ ...n, ...patch })))
  }, [commitBoxRoot])

  const handleUndo = useCallback(() => {
    if (isBoxMode) {
      setBoxUndoStack(st => {
        if (!st.length || !boxRoot) return st
        const prevTree = st[st.length - 1]
        setBoxRedoStack(rd => [...rd.slice(-29), JSON.parse(JSON.stringify(boxRoot))])
        setBoxRoot(prevTree)
        return st.slice(0, -1)
      })
      return
    }
    setUndoStack(st => {
      if (!st.length) return st
      const prevRows = st[st.length - 1]
      setRedoStack(rd => [...rd.slice(-29), cloneRows(rows)])
      setRows(prevRows)
      return st.slice(0, -1)
    })
  }, [isBoxMode, boxRoot, rows])

  const handleRedo = useCallback(() => {
    if (isBoxMode) {
      setBoxRedoStack(rd => {
        if (!rd.length || !boxRoot) return rd
        const nextTree = rd[rd.length - 1]
        setBoxUndoStack(st => [...st.slice(-29), JSON.parse(JSON.stringify(boxRoot))])
        setBoxRoot(nextTree)
        return rd.slice(0, -1)
      })
      return
    }
    setRedoStack(rd => {
      if (!rd.length) return rd
      const nextRows = rd[rd.length - 1]
      setUndoStack(st => [...st.slice(-29), cloneRows(rows)])
      setRows(nextRows)
      return rd.slice(0, -1)
    })
  }, [isBoxMode, boxRoot, rows])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleUndo, handleRedo])

  const selectedLoc = useMemo(() => {
    for (let ri = 0; ri < rows.length; ri++) {
      for (let ci = 0; ci < rows[ri].cols.length; ci++) {
        if (rows[ri].cols[ci].block.id === selectedBlockId) {
          return { rowIdx: ri, colIdx: ci, row: rows[ri], col: rows[ri].cols[ci], block: rows[ri].cols[ci].block }
        }
      }
    }
    return null
  }, [rows, selectedBlockId])

  const updateBlock = useCallback((blockId: string, patch: Partial<SmartBlock>) => {
    commitRows(prev =>
      prev.map(r => ({
        ...r,
        cols: r.cols.map(c => (c.block.id === blockId ? { ...c, block: { ...c.block, ...patch } } : c)),
      })),
    )
  }, [commitRows])

  const insertRowAt = useCallback((idx: number, blockType: SmartBlockType) => {
    const blk = createDefaultSmartBlock(blockType)
    const grow = blockType !== 'banner'
    const newRow: SmartRow = { id: makeSmartId('row'), grow, cols: [{ id: makeSmartId('col'), weight: 1, block: blk }] }
    commitRows(prev => {
      const next = [...prev]
      next.splice(Math.max(0, Math.min(next.length, idx)), 0, newRow)
      return next
    })
    setSelectedBlockId(blk.id)
    setIconPickerIdx(null)
  }, [commitRows])

  const splitRow = useCallback((rowId: string, targetCols: 1 | 2 | 3) => {
    commitRows(prev =>
      prev.map(r => {
        if (r.id !== rowId) return r
        if (targetCols === 1) return { ...r, cols: [{ ...r.cols[0], weight: 1 }] }
        const cols = [...r.cols]
        while (cols.length < targetCols) {
          const fallbackType: SmartBlockType = cols.length === 1 && cols[0].block.type === 'steps' ? 'graphic' : 'cards'
          const nb = createDefaultSmartBlock(fallbackType)
          if (nb.type === 'cards') {
            nb.columns = 1
            nb.items = nb.items?.slice(0, 2)
          }
          cols.push({ id: makeSmartId('col'), weight: 1, block: nb })
        }
        const trimmed = cols.slice(0, targetCols).map(c => ({ ...c, weight: Number((1 / targetCols).toFixed(3)) }))
        return { ...r, grow: true, cols: trimmed }
      }),
    )
  }, [commitRows])

  const resizeRowCols = useCallback((rowId: string, weights: number[]) => {
    setRows(prev =>
      prev.map(r =>
        r.id !== rowId
          ? r
          : { ...r, cols: r.cols.map((c, i) => ({ ...c, weight: weights[i] ?? c.weight })) },
      ),
    )
  }, [])

  const moveRow = useCallback((rowId: string, delta: -1 | 1) => {
    commitRows(prev => {
      const idx = prev.findIndex(r => r.id === rowId)
      const nextIdx = idx + delta
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev
      const arr = [...prev]
      ;[arr[idx], arr[nextIdx]] = [arr[nextIdx], arr[idx]]
      return arr
    })
  }, [commitRows])

  const deleteBlock = useCallback((blockId: string) => {
    commitRows(prev => {
      const next: SmartRow[] = []
      for (const r of prev) {
        const rem = r.cols.filter(c => c.block.id !== blockId)
        if (rem.length > 0) next.push({ ...r, cols: rem })
      }
      return next
    })
    setSelectedBlockId(null)
    setIconPickerIdx(null)
  }, [commitRows])

  const replaceBlockType = (blockId: string, nextType: SmartBlockType) => {
    const fresh = createDefaultSmartBlock(nextType)
    fresh.id = blockId
    commitRows(prev =>
      prev.map(r => ({
        ...r,
        cols: r.cols.map(c => (c.block.id === blockId ? { ...c, block: fresh } : c)),
      })),
    )
    setIconPickerIdx(null)
  }

  const selectedBoxNode = useMemo(
    () => (isBoxMode && boxRoot ? findBoxNode(boxRoot, selectedBlockId) : null),
    [isBoxMode, boxRoot, selectedBlockId],
  )
  const boxEditableNodes = useMemo(
    () => (isBoxMode && boxRoot ? collectBoxNodes(boxRoot).filter(n => n.type !== 'vstack' && n.type !== 'hstack') : []),
    [isBoxMode, boxRoot],
  )

  const patchSelectedSkin = (patch: Partial<SmartBlockSkin>) => {
    if (isBoxMode && selectedBoxNode) {
      const nextSkin: SmartBlockSkin = { ...(selectedBoxNode.skin || {}), ...patch }
      patchBoxNode(selectedBoxNode.id, { skin: nextSkin })
      return
    }
    if (!selectedLoc) return
    const nextSkin: SmartBlockSkin = { ...(selectedLoc.block.skin || {}), ...patch }
    updateBlock(selectedLoc.block.id, { skin: nextSkin })
  }

  const liveSpec = useMemo<SmartLayoutSpec>(() => {
    if (isBoxMode && boxRoot) {
      return {
        ...(layout?.smartSpec || { preset: 'custom' }),
        engine: 'smart-box-v4',
        preset: 'custom',
        style: { density, cardVariant: layout?.smartSpec?.style?.cardVariant || 'top-bar' },
        root: boxRoot,
      }
    }
    return {
      ...(layout?.smartSpec || { preset: 'custom' }),
      engine: 'smart-elastic-v3',
      preset: layout?.smartSpec?.preset || 'custom',
      style: { density, cardVariant: layout?.smartSpec?.style?.cardVariant || 'top-bar' },
      rows,
    }
  }, [isBoxMode, boxRoot, layout, density, rows])

  const handleSave = async (alsoActivate: boolean) => {
    const cleanName = name.trim()
    if (!cleanName) {
      setError('请输入版式名称。')
      return
    }
    if (rows.length === 0) {
      setError('画布至少需要保留 1 个内容区块。')
      return
    }
    setSaving(true)
    setError('')
    try {
      let saved: PcStyleLayout
      if (isNew) {
        saved = await pcPost<PcStyleLayout>('/layouts/create-smart', {
          name: cleanName,
          scope,
          alsoActivate,
          recommendedSections: targetCodes,
          smartSpec: liveSpec,
        })
      } else {
        saved = await pcPost<PcStyleLayout>(`/layouts/${layout!.id}/configure`, {
          revision: layout!.revision,
          name: cleanName,
          recommendedSections: targetCodes,
          smartSpec: liveSpec,
        })
        if (alsoActivate && !layout!.builtin && saved.status !== 'active') {
          saved = await pcPost<PcStyleLayout>(`/layouts/${saved.id}/activate`, { revision: saved.revision })
        }
      }
      await onSaved(saved, alsoActivate)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const primaryHex = `#${(previewTheme.accentPrimary || '2B60FF').replace(/^#/, '')}`
  const filteredEditorIcons = useMemo(() => {
    const q = editorIconQuery.trim().toLowerCase()
    if (!q) return BUSINESS_ICONS
    return BUSINESS_ICONS.filter(ic => `${ic.label} ${ic.id} ${ic.category}`.toLowerCase().includes(q))
  }, [editorIconQuery])

  const activeEditorIconId = useMemo<string | undefined>(() => {
    if (!activeIconTarget) return undefined
    if (isBoxMode && boxRoot) {
      const n = findBoxNode(boxRoot, activeIconTarget.blockId)
      if (!n) return undefined
      if (n.type === 'shape' || n.type === 'group' || n.type === 'split-bar') return n.iconId
      return n.items?.[activeIconTarget.itemIdx]?.iconId
    }
    for (const r of rows) {
      for (const c of r.cols) {
        if (c.block.id === activeIconTarget.blockId) {
          return c.block.items?.[activeIconTarget.itemIdx]?.iconId
        }
      }
    }
    return undefined
  }, [activeIconTarget, isBoxMode, boxRoot, rows])

  const handleApplyEditorIcon = (iconId: string) => {
    if (!activeIconTarget) return
    if (isBoxMode && boxRoot) {
      const n = findBoxNode(boxRoot, activeIconTarget.blockId)
      if (!n) return
      if (n.type === 'shape' || n.type === 'group' || n.type === 'split-bar') {
        patchBoxNode(n.id, { iconId: iconId || undefined })
        return
      }
      const nextItems = (n.items || []).map((it, i) => (i === activeIconTarget.itemIdx ? { ...it, iconId: iconId || undefined } : { ...it }))
      patchBoxNode(n.id, { items: nextItems })
      return
    }
    for (const r of rows) {
      for (const c of r.cols) {
        if (c.block.id === activeIconTarget.blockId) {
          const nextItems = (c.block.items || []).map((it, i) => (i === activeIconTarget.itemIdx ? { ...it, iconId: iconId || undefined } : { ...it }))
          updateBlock(c.block.id, { items: nextItems })
          return
        }
      }
    }
  }

  const handleCanvasIconClick = (targetKey: string) => {
    const parts = targetKey.split(':')
    if (parts[0] === 'sub' && parts[1]) {
      const blockId = parts[1]
      const itemIdx = Math.max(0, Number(parts[2]) || 0)
      setSelectedBlockId(blockId)
      setActiveIconTarget({ blockId, itemIdx })
      setEditorIconQuery('')
      setPanelTab('structure')
      setPanelHidden(false)
    }
  }

  const selectedLabel = isBoxMode
    ? (selectedBoxNode ? (selectedBoxNode.label || SMART_BOX_TYPE_LABELS[selectedBoxNode.type] || selectedBoxNode.type) : undefined)
    : selectedLoc
      ? (SMART_BLOCK_CATALOG.find(d => d.type === selectedLoc.block.type)?.label || selectedLoc.block.type)
      : undefined

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground"
      role="dialog"
      aria-label="弹性版式画布编辑器"
    >
      {/* 顶栏 1（48px）：返回、名称、试色、原稿叠看、保存 */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b bg-card px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={onClose}>
            <ArrowLeft className="size-3.5" />
            返回
          </Button>
          <span className="h-4 w-px bg-border" />
          <Input
            aria-label="自适应版式名称"
            className="h-8 w-56 border-transparent bg-transparent px-2 text-xs font-bold hover:border-border focus:border-primary focus:bg-background"
            value={name}
            onChange={e => setName(e.target.value)}
          />
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-semibold text-primary">
            通用版式
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1" aria-label="实时试色切换">
            <span className="text-[11px] text-muted-foreground">试色</span>
            {TRIAL_THEMES.map(t => (
              <button
                key={t.id}
                type="button"
                title={t.name}
                aria-label={`试色：${t.name}`}
                className={`size-4 rounded-full transition ${trialThemeId === t.id ? 'ring-2 ring-primary ring-offset-1' : 'opacity-80 hover:opacity-100'}`}
                style={{ backgroundColor: t.swatch }}
                onClick={() => setTrialThemeId(t.id)}
              />
            ))}
          </div>
          {layout?.hasPreview && layout?.previewUrl ? (
            <Button
              size="sm"
              variant={onionOpacity > 0 ? 'default' : 'outline'}
              className="h-8 gap-1 px-2.5 text-xs"
              title="叠看原稿参考图以 1:1 校对对齐"
              onClick={() => setOnionOpacity(cur => (cur === 0 ? 35 : cur === 35 ? 60 : 0))}
            >
              <Eye className="size-3.5" />
              原稿叠看{onionOpacity > 0 ? ` ${onionOpacity}%` : ''}
            </Button>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            className="h-8 px-2 text-xs text-muted-foreground"
            onClick={() => setPanelHidden(v => !v)}
          >
            {panelHidden ? <PanelRightOpen className="size-3.5" /> : <PanelRightClose className="size-3.5" />}
            {panelHidden ? '展开面板' : '收起'}
          </Button>
          {layout?.builtin ? (
            <Button size="sm" className="h-8 text-xs" disabled={saving} onClick={() => void handleSave(false)}>
              <Check className="size-3.5" />
              {saving ? '保存中…' : '保存修改'}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={saving} onClick={() => void handleSave(false)}>
                保存草稿
              </Button>
              <Button size="sm" className="h-8 text-xs" disabled={saving} onClick={() => void handleSave(true)}>
                <Check className="size-3.5" />
                {saving ? '保存中…' : '保存并启用'}
              </Button>
            </>
          )}
        </div>
      </header>

      {error ? (
        <div role="alert" className="border-b border-destructive/40 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
          {error}
        </div>
      ) : null}

      {/* 主体：大画布居中 + 可收起窄右栏（仅「结构」与「绑定页面」） */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main
          className="relative flex min-w-0 flex-1 flex-col items-center justify-center overflow-auto p-6"
          style={{
            backgroundColor: '#F1F5F9',
            backgroundImage: 'radial-gradient(#CBD5E1 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
          onClick={() => setSelectedBlockId(null)}
        >
          <div
            className="relative flex aspect-video w-full max-w-[1000px] flex-col overflow-visible rounded-xl border bg-white shadow-lg"
            style={{
              backgroundColor: `#${(previewTheme.canvasBg || 'FFFFFF').replace(/^#/, '')}`,
              containerType: 'inline-size',
            }}
            onClick={e => e.stopPropagation()}
          >
            {/* 顶部 0~14% 全稿统一页眉占位区（封面/目录/过渡页/封底按 16:9 全出血渲染，不显示正文页眉） */}
            {!(
              (layout?.layout_type || '').startsWith('cover') ||
              layout?.layout_type === 'toc' ||
              layout?.layout_type === 'divider' ||
              layout?.layout_type === 'ending' ||
              targetCodes.some(c => c === 'cover' || c === 'toc' || c === 'ending' || c === 'divider' || c.startsWith('divider-'))
            ) ? (
              <div
                className="flex shrink-0 items-center justify-between border-b px-[3.4cqw]"
                style={{ height: '14%', borderColor: `#${(previewTheme.divider || 'E2E8F0').replace(/^#/, '')}` }}
              >
                <div className="flex items-center gap-[1cqw]">
                  <span
                    className="rounded-[0.45cqw] px-[0.8cqw] py-[0.26cqw] text-[1.05cqw] font-extrabold text-white"
                    style={{ backgroundColor: primaryHex }}
                  >
                    01
                  </span>
                  <span
                    className="text-[1.95cqw] font-extrabold"
                    style={{ color: `#${(previewTheme.titleText || '0F172A').replace(/^#/, '')}` }}
                  >
                    {name.replace(/^自适应\s*·\s*/, '') || '页面标题示例'}
                  </span>
                </div>
                <span className="text-[0.92cqw] text-muted-foreground">顶部由全稿统一页眉接管</span>
              </div>
            ) : null}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <SmartLayoutCanvas
                smartSpec={liveSpec}
                theme={previewTheme}
                layoutId={layout?.id}
                fullBleed={
                  (layout?.layout_type || '').startsWith('cover') ||
                  layout?.layout_type === 'toc' ||
                  layout?.layout_type === 'divider' ||
                  layout?.layout_type === 'ending' ||
                  targetCodes.some(c => c === 'cover' || c === 'toc' || c === 'ending' || c === 'divider' || c.startsWith('divider-'))
                }
                onIconClick={handleCanvasIconClick}
                onEditorBoxPatch={isBoxMode ? patchBoxNode : undefined}
                editorProps={{
                  selectedBlockId,
                  onSelectBlock: id => {
                    if (id && id.startsWith('sub:') && id.endsWith(':icon')) {
                      handleCanvasIconClick(id)
                      return
                    }
                    setSelectedBlockId(id)
                    setActiveIconTarget(null)
                    setIconPickerIdx(null)
                    if (id) setPanelTab('structure')
                  },
                  onUpdateBlock: updateBlock,
                  onInsertRowAt: insertRowAt,
                  onSplitRow: splitRow,
                  onResizeRowCols: resizeRowCols,
                  onMoveRow: moveRow,
                  onDeleteBlock: deleteBlock,
                }}
              />
            </div>

            {onionOpacity > 0 && layout?.hasPreview && layout?.previewUrl ? (
              <img
                src={layout.previewUrl}
                alt="原稿 1:1 叠看参考图"
                data-onion-overlay="true"
                className="pointer-events-none absolute inset-0 z-30 h-full w-full rounded-xl object-contain"
                style={{ opacity: onionOpacity / 100 }}
              />
            ) : null}
          </div>

          <p className="mt-3 text-[11.5px] text-slate-500">
            版式管理专注 1:1 呈现标准样态与原稿文字 · 右侧维护积木结构与绑定企划页 · 个性化调色/改字/换图标请在企划工作室操作
          </p>
        </main>

        {!panelHidden ? (
          <aside className="flex w-[292px] shrink-0 flex-col border-l bg-card" aria-label="通用版式结构与绑定面板">
            <div className="grid grid-cols-2 border-b p-1.5 text-xs font-semibold">
              <button
                type="button"
                className={`rounded-md py-1.5 transition ${panelTab === 'structure' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                onClick={() => setPanelTab('structure')}
              >
                积木结构
              </button>
              <button
                type="button"
                className={`rounded-md py-1.5 transition ${panelTab === 'pages' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                onClick={() => setPanelTab('pages')}
              >
                绑定页面 ({targetCodes.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {panelTab === 'structure' && activeIconTarget ? (
                <div role="region" aria-label="42 套企划矢量图标库" className="flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <Shapes className="size-3.5 text-primary" />
                      企划矢量图标库（{BUSINESS_ICONS.length} 套）
                    </span>
                    <button
                      type="button"
                      className="rounded border px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:border-primary hover:text-primary"
                      onClick={() => setActiveIconTarget(null)}
                    >
                      返回属性
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>点击图标即时替换版式默认图标</span>
                    {activeEditorIconId ? (
                      <button
                        type="button"
                        className="font-medium text-muted-foreground hover:text-destructive"
                        onClick={() => handleApplyEditorIcon('')}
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
                      placeholder="搜索图标（如：安全、火箭、图表）…"
                      value={editorIconQuery}
                      onChange={e => setEditorIconQuery(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {filteredEditorIcons.map(ic => {
                      const act = activeEditorIconId === ic.id
                      return (
                        <button
                          key={ic.id}
                          type="button"
                          title={ic.label}
                          aria-label={`选择图标：${ic.label}`}
                          className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 transition hover:scale-[1.03] ${
                            act
                              ? 'border-primary bg-primary/12 ring-1 ring-primary/40'
                              : 'border-border/60 bg-background hover:border-primary/50 hover:bg-muted/50'
                          }`}
                          onClick={() => handleApplyEditorIcon(ic.id)}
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
              ) : panelTab === 'structure' ? (
                isBoxMode && boxRoot ? (
                  <div className="flex flex-col gap-3 text-xs">
                    <div className="rounded-lg border bg-muted/25 p-2.5">
                      <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">画布区块结构（点选可调样式或删增卡）</div>
                      <div className="flex flex-wrap gap-1">
                        {boxEditableNodes.map(n => {
                          const active = n.id === selectedBlockId
                          const lbl = n.label || n.title || SMART_BOX_TYPE_LABELS[n.type] || n.type
                          return (
                            <button
                              key={n.id}
                              type="button"
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                                active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-foreground hover:border-primary/40'
                              }`}
                              onClick={() => setSelectedBlockId(n.id)}
                            >
                              {lbl}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {selectedBoxNode ? (
                      <div className="flex flex-col gap-2.5 rounded-lg border bg-card p-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold">
                            {selectedBoxNode.label || selectedBoxNode.title || SMART_BOX_TYPE_LABELS[selectedBoxNode.type]}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {SMART_BOX_TYPE_LABELS[selectedBoxNode.type]}
                          </span>
                        </div>

                        {(selectedBoxNode.type === 'group' || selectedBoxNode.type === 'split-bar' || selectedBoxNode.type === 'shape') ? (
                          <div className="flex items-center justify-between rounded-md border bg-muted/25 px-2 py-1.5">
                            <span className="text-[11px] text-muted-foreground">
                              矢量图标：{selectedBoxNode.iconId ? (BUSINESS_ICONS.find(x => x.id === selectedBoxNode.iconId)?.label || selectedBoxNode.iconId) : (selectedBoxNode.iconAsset ? '原稿图标' : '无')}
                            </span>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/8 px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/15"
                              onClick={() => {
                                setActiveIconTarget({ blockId: selectedBoxNode.id, itemIdx: 0 })
                                setEditorIconQuery('')
                              }}
                            >
                              <Shapes className="size-3" />
                              换图标
                            </button>
                          </div>
                        ) : null}

                        {(selectedBoxNode.type === 'group' || selectedBoxNode.type === 'split-bar' || selectedBoxNode.type === 'tag-bar') ? (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">区块标题</span>
                            <Input
                              className="h-7 text-xs"
                              value={selectedBoxNode.title || ''}
                              onChange={e => patchBoxNode(selectedBoxNode.id, { title: e.target.value })}
                            />
                          </label>
                        ) : null}

                        {(selectedBoxNode.type === 'split-bar' || selectedBoxNode.type === 'banner') ? (
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-muted-foreground">示例正文</span>
                            <textarea
                              rows={3}
                              className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs"
                              value={selectedBoxNode.text || ''}
                              onChange={e => patchBoxNode(selectedBoxNode.id, { text: e.target.value })}
                            />
                          </label>
                        ) : null}

                        {selectedBoxNode.type === 'photo' ? (
                          <div className="flex flex-col gap-2">
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] text-muted-foreground">图位提示文案</span>
                              <Input
                                className="h-7 text-xs"
                                value={selectedBoxNode.caption || ''}
                                onChange={e => patchBoxNode(selectedBoxNode.id, { caption: e.target.value })}
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <div className="flex justify-between text-[11px] text-muted-foreground">
                                <span>居中宽度占比</span>
                                <span>{selectedBoxNode.widthPct || 100}%</span>
                              </div>
                              <input
                                type="range"
                                min={45}
                                max={100}
                                step={2}
                                value={selectedBoxNode.widthPct || 100}
                                onChange={e => patchBoxNode(selectedBoxNode.id, { widthPct: Number(e.target.value) })}
                              />
                            </label>
                          </div>
                        ) : null}

                        {(selectedBoxNode.type === 'tier-cards' || selectedBoxNode.type === 'stage-flow' || selectedBoxNode.type === 'icon-list') ? (
                          <div className="flex flex-col gap-2">
                            {(selectedBoxNode.type === 'tier-cards' || selectedBoxNode.type === 'stage-flow') ? (
                              <div className="flex flex-col gap-1">
                                <span className="text-[11px] text-muted-foreground">卡片间连接符</span>
                                <div className="grid grid-cols-5 gap-1">
                                  {([
                                    ['none', '无'],
                                    ['arrow', '箭头'],
                                    ['chevron', '尖角'],
                                    ['triple-chevron', '三尖'],
                                    ['line', '细线'],
                                  ] as const).map(([ck, cl]) => (
                                    <button
                                      key={ck}
                                      type="button"
                                      className={`rounded border py-0.5 text-[10.5px] ${(selectedBoxNode.connector || 'none') === ck ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}
                                      onClick={() => patchBoxNode(selectedBoxNode.id, { connector: ck })}
                                    >
                                      {cl}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : null}

                            {selectedBoxNode.type === 'tier-cards' ? (
                              <label className="flex items-center justify-between text-[11px] text-muted-foreground">
                                <span>卡片内左侧小产品图位</span>
                                <Checkbox
                                  checked={selectedBoxNode.thumbPosition === 'left'}
                                  onCheckedChange={v => patchBoxNode(selectedBoxNode.id, { thumbPosition: v ? 'left' : 'none' })}
                                />
                              </label>
                            ) : null}

                            <div className="flex items-center justify-between pt-1">
                              <span className="text-[11px] font-bold text-muted-foreground">
                                示例条目（{(selectedBoxNode.items || []).length}）
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => {
                                  const cur = selectedBoxNode.items || []
                                  const tpl: SmartBoxItem = cur[cur.length - 1]
                                    ? { ...cur[cur.length - 1], badge: cur[cur.length - 1].badge ? `新增档位` : undefined, title: `新增条目 ${cur.length + 1}` }
                                    : { title: `新增条目 ${cur.length + 1}`, desc: '补充说明' }
                                  patchBoxNode(selectedBoxNode.id, { items: [...cur, tpl] })
                                }}
                              >
                                <Plus className="size-3" />
                                加一条
                              </Button>
                            </div>
                            <p className="text-[10.5px] text-muted-foreground">删除任意卡片，同排其余卡片立即自适应等宽拉伸。</p>
                            {(selectedBoxNode.items || []).map((it, idx) => (
                              <div key={idx} className="flex flex-col gap-1.5 rounded border bg-muted/20 p-2">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[10.5px] font-semibold text-muted-foreground">第 {idx + 1} 项</span>
                                  {(selectedBoxNode.items || []).length > 1 ? (
                                    <button
                                      type="button"
                                      aria-label={`删除第 ${idx + 1} 项`}
                                      className="rounded p-0.5 text-destructive/80 hover:bg-destructive/10"
                                      onClick={() => {
                                        const next = (selectedBoxNode.items || []).filter((_, i) => i !== idx)
                                        patchBoxNode(selectedBoxNode.id, { items: next })
                                      }}
                                    >
                                      <Trash2 className="size-3" />
                                    </button>
                                  ) : null}
                                </div>
                                {selectedBoxNode.type === 'tier-cards' ? (
                                  <Input
                                    className="h-6 text-[11px]"
                                    placeholder="左上角标（如 低端款）"
                                    value={it.badge || ''}
                                    onChange={e => {
                                      const next = (selectedBoxNode.items || []).map((x, i) => (i === idx ? { ...x, badge: e.target.value } : x))
                                      patchBoxNode(selectedBoxNode.id, { items: next })
                                    }}
                                  />
                                ) : null}
                                <Input
                                  className="h-6 text-[11px] font-medium"
                                  placeholder="标题"
                                  value={it.title || ''}
                                  onChange={e => {
                                    const next = (selectedBoxNode.items || []).map((x, i) => (i === idx ? { ...x, title: e.target.value } : x))
                                    patchBoxNode(selectedBoxNode.id, { items: next })
                                  }}
                                />
                                {selectedBoxNode.type !== 'icon-list' ? (
                                  <textarea
                                    rows={2}
                                    className="w-full rounded border bg-background px-2 py-1 text-[11px]"
                                    placeholder="规格/要点（换行分条）"
                                    value={it.desc || ''}
                                    onChange={e => {
                                      const next = (selectedBoxNode.items || []).map((x, i) => (i === idx ? { ...x, desc: e.target.value } : x))
                                      patchBoxNode(selectedBoxNode.id, { items: next })
                                    }}
                                  />
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {selectedBoxNode.type === 'tag-bar' ? (
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold text-muted-foreground">胶囊标签 ({(selectedBoxNode.tags || []).length})</span>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px]"
                                onClick={() => patchBoxNode(selectedBoxNode.id, { tags: [...(selectedBoxNode.tags || []), '新增场景'] })}
                              >
                                <Plus className="size-3" />
                                加标签
                              </Button>
                            </div>
                            {(selectedBoxNode.tags || []).map((tg, idx) => (
                              <div key={idx} className="flex items-center gap-1">
                                <Input
                                  className="h-6 text-[11px]"
                                  value={tg}
                                  onChange={e => {
                                    const next = (selectedBoxNode.tags || []).map((x, i) => (i === idx ? e.target.value : x))
                                    patchBoxNode(selectedBoxNode.id, { tags: next })
                                  }}
                                />
                                {(selectedBoxNode.tags || []).length > 1 ? (
                                  <button
                                    type="button"
                                    className="rounded p-1 text-destructive/80 hover:bg-destructive/10"
                                    onClick={() => patchBoxNode(selectedBoxNode.id, { tags: (selectedBoxNode.tags || []).filter((_, i) => i !== idx) })}
                                  >
                                    <Trash2 className="size-3" />
                                  </button>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <p className="rounded-lg border border-dashed p-3 text-center text-[11px] text-muted-foreground">
                        点击画布任意区块，即可在右侧查看结构或增删卡片。
                      </p>
                    )}
                  </div>
                ) : (
                <div className="flex flex-col gap-3.5 text-xs">
                  {/* 整页留白节奏 */}
                  <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/25 p-2.5">
                    <span className="text-[11px] font-bold text-muted-foreground">整页节奏</span>
                    <div className="grid grid-cols-3 gap-1">
                      {([['compact', '紧凑'], ['normal', '标准'], ['spacious', '宽松']] as [SmartLayoutDensity, string][]).map(([dk, lbl]) => (
                        <button
                          key={dk}
                          type="button"
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${density === dk ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                          onClick={() => setDensity(dk)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {selectedLoc ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <span className="font-bold">选中：{selectedLabel}</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-[11px] text-destructive"
                          onClick={() => deleteBlock(selectedLoc.block.id)}
                        >
                          <Trash2 className="size-3" />
                          删区块
                        </Button>
                      </div>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-muted-foreground">通用组件类型</span>
                        <select
                          aria-label="更换本区块类型"
                          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                          value={selectedLoc.block.type}
                          onChange={e => replaceBlockType(selectedLoc.block.id, e.target.value as SmartBlockType)}
                        >
                          {SMART_BLOCK_CATALOG.map(d => (
                            <option key={d.type} value={d.type}>{d.label}</option>
                          ))}
                        </select>
                      </label>

                      <div className="flex flex-col gap-1.5 rounded-lg border p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground">所在行分栏</span>
                          <div className="flex gap-1">
                            {([1, 2, 3] as const).map(n => (
                              <button
                                key={n}
                                type="button"
                                className={`rounded border px-2 py-0.5 text-[10.5px] font-medium ${selectedLoc.row.cols.length === n ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                                onClick={() => splitRow(selectedLoc.row.id, n)}
                              >
                                {n} 栏
                              </button>
                            ))}
                          </div>
                        </div>
                        <label className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground">自动撑满剩余高度</span>
                          <Checkbox
                            checked={Boolean(selectedLoc.row.grow)}
                            onCheckedChange={v =>
                              commitRows(prev =>
                                prev.map(r => (r.id === selectedLoc.row.id ? { ...r, grow: Boolean(v) } : r)),
                              )
                            }
                          />
                        </label>
                      </div>

                      {selectedLoc.block.type === 'banner' ? (
                        <div className="grid grid-cols-2 gap-1.5">
                          {([['soft', '浅底综述条'], ['dark', '深色结论栏']] as const).map(([vk, lbl]) => (
                            <button
                              key={vk}
                              type="button"
                              className={`rounded border py-1.5 text-[11px] font-medium ${(selectedLoc.block.variant || 'soft') === vk ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                              onClick={() => updateBlock(selectedLoc.block.id, { variant: vk })}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {selectedLoc.block.type === 'cards' ? (
                        <div className="flex flex-col gap-2 rounded-lg border bg-muted/15 p-2.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground">网格排列</span>
                            <div className="flex gap-1">
                              {([
                                { v: 'top-bar', c: 2, lbl: '2列' },
                                { v: 'top-bar', c: 3, lbl: '3列' },
                                { v: 'top-bar', c: 4, lbl: '4列' },
                                { v: 'grid-2', c: 2, lbl: '2×2' },
                                { v: 'kpi', c: 3, lbl: 'KPI' },
                              ]).map(opt => {
                                const active = (selectedLoc.block.variant || 'top-bar') === opt.v && (opt.v !== 'top-bar' || (selectedLoc.block.columns || 3) === opt.c)
                                return (
                                  <button
                                    key={opt.lbl}
                                    type="button"
                                    className={`rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                                    onClick={() => updateBlock(selectedLoc.block.id, { variant: opt.v, columns: opt.c })}
                                  >
                                    {opt.lbl}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="shrink-0 text-muted-foreground">卡间连接符</span>
                            <div className="grid flex-1 grid-cols-4 gap-1">
                              {([['none', '无'], ['arrow', '箭头'], ['chevron', '尖角'], ['line', '连线']] as const).map(([cv, lbl]) => (
                                <button
                                  key={cv}
                                  type="button"
                                  className={`rounded border py-0.5 text-[10.5px] font-medium ${(selectedLoc.block.skin?.connector || 'none') === cv ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                                  onClick={() => patchSelectedSkin({ connector: cv })}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : null}

                      {selectedLoc.block.type === 'steps' ? (
                        <div className="grid grid-cols-3 gap-1">
                          {([['icon-card', '图标阶段'], ['left-bar', '左色条'], ['h-band', '横向色带']] as const).map(([vk, lbl]) => (
                            <button
                              key={vk}
                              type="button"
                              className={`rounded border py-1 text-[11px] font-medium ${(selectedLoc.block.variant || 'icon-card') === vk ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                              onClick={() => updateBlock(selectedLoc.block.id, { variant: vk })}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      ) : null}

                      {selectedLoc.block.type === 'graphic' ? (
                        <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-2.5 text-[11px]">
                          <div className="font-semibold text-foreground">通用矢量图占位组件</div>
                          <p className="leading-relaxed text-muted-foreground">
                            此区块在通用版式中作为标准矢量图占位；用户在企划工作室中可为具体项目上传专属 SVG/PNG 架构图并随主题换色。
                          </p>
                          <label className="flex items-center justify-between">
                            <span className="text-muted-foreground">默认跟随项目主题换色</span>
                            <Checkbox
                              checked={selectedLoc.block.tintWithTheme !== false}
                              onCheckedChange={v => updateBlock(selectedLoc.block.id, { tintWithTheme: Boolean(v) })}
                            />
                          </label>
                        </div>
                      ) : null}

                      {selectedLoc.block.type === 'table' ? (
                        <div className="flex items-center justify-between rounded-lg border p-2.5">
                          <span className="text-[11px] text-muted-foreground">
                            {(selectedLoc.block.headers || []).length} 列 × {(selectedLoc.block.rows || []).length} 行
                          </span>
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                const hdrs = selectedLoc.block.headers || ['维度', '内容', '优势']
                                updateBlock(selectedLoc.block.id, { rows: [...(selectedLoc.block.rows || []), Array(hdrs.length).fill('示例')] })
                              }}
                            >
                              + 加行
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                const hdrs = [...(selectedLoc.block.headers || []), `列 ${(selectedLoc.block.headers?.length || 0) + 1}`]
                                const nextRows = (selectedLoc.block.rows || []).map(r => [...r, '—'])
                                updateBlock(selectedLoc.block.id, { headers: hdrs, rows: nextRows })
                              }}
                            >
                              + 加列
                            </Button>
                          </div>
                        </div>
                      ) : null}

                      {/* 通用示例条目结构管理（增删排 + 默认图标） */}
                      {(selectedLoc.block.type === 'cards' || selectedLoc.block.type === 'steps' || selectedLoc.block.type === 'swot') ? (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-muted-foreground">
                              默认示例卡片 ({(selectedLoc.block.items || []).length})
                            </span>
                            {selectedLoc.block.type !== 'swot' && (selectedLoc.block.items || []).length < 6 ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[11px] text-primary"
                                onClick={() => {
                                  const next = [...(selectedLoc.block.items || []), { title: `模块 ${(selectedLoc.block.items?.length || 0) + 1}`, metric: '', desc: '输入示例说明…' }]
                                  updateBlock(selectedLoc.block.id, { items: next })
                                }}
                              >
                                <Plus className="size-3" />
                                加一条
                              </Button>
                            ) : null}
                          </div>
                          {(selectedLoc.block.items || []).map((it, idx) => (
                            <div key={idx} className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-2">
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate text-[11px] font-semibold">{idx + 1}. {it.title || '未命名'}</span>
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    className={`mr-1 rounded border px-1.5 py-0.5 text-[10px] ${iconPickerIdx === idx ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground'}`}
                                    onClick={() => setIconPickerIdx(cur => (cur === idx ? null : idx))}
                                  >
                                    {it.iconId ? '换图标' : '+图标'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                                    onClick={() => {
                                      const next = (selectedLoc.block.items || []).map(x => ({ ...x }))
                                      ;[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]]
                                      updateBlock(selectedLoc.block.id, { items: next })
                                    }}
                                  >
                                    <ArrowUp className="size-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx >= (selectedLoc.block.items || []).length - 1}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                                    onClick={() => {
                                      const next = (selectedLoc.block.items || []).map(x => ({ ...x }))
                                      ;[next[idx + 1], next[idx]] = [next[idx], next[idx + 1]]
                                      updateBlock(selectedLoc.block.id, { items: next })
                                    }}
                                  >
                                    <ArrowDown className="size-3" />
                                  </button>
                                  {selectedLoc.block.type !== 'swot' && (selectedLoc.block.items || []).length > 1 ? (
                                    <button
                                      type="button"
                                      className="rounded p-0.5 text-destructive/80 hover:bg-destructive/10"
                                      onClick={() => {
                                        const next = (selectedLoc.block.items || []).filter((_, i) => i !== idx)
                                        updateBlock(selectedLoc.block.id, { items: next })
                                      }}
                                    >
                                      <Trash2 className="size-3" />
                                    </button>
                                  ) : null}
                                </div>
                              </div>
                              {iconPickerIdx === idx ? (
                                <div className="grid max-h-24 grid-cols-7 gap-1 overflow-y-auto rounded border bg-card p-1">
                                  {BUSINESS_ICONS.map(ic => (
                                    <button
                                      key={ic.id}
                                      type="button"
                                      title={ic.label}
                                      className={`flex h-6 items-center justify-center rounded border ${it.iconId === ic.id ? 'border-primary bg-primary/15' : 'border-transparent hover:border-border'}`}
                                      onClick={() => {
                                        const next = (selectedLoc.block.items || []).map((x, i) => (i === idx ? { ...x, iconId: ic.id } : { ...x }))
                                        updateBlock(selectedLoc.block.id, { items: next })
                                        setIconPickerIdx(null)
                                      }}
                                    >
                                      <svg viewBox="0 0 24 24" fill="none" stroke={primaryHex} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="size-3.5" dangerouslySetInnerHTML={{ __html: ic.paths }} />
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <div className="text-[11px] font-bold text-muted-foreground">添加通用积木行</div>
                      <div className="grid grid-cols-1 gap-1.5">
                        {SMART_BLOCK_CATALOG.map(def => (
                          <button
                            key={def.type}
                            type="button"
                            className="flex flex-col rounded-lg border bg-card px-2.5 py-2 text-left transition hover:border-primary hover:bg-primary/5"
                            onClick={() => insertRowAt(rows.length, def.type)}
                          >
                            <span className="text-xs font-semibold text-foreground">+ {def.label}</span>
                            <span className="text-[10.5px] text-muted-foreground">{def.shortDesc}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                )
              ) : (
                /* 6 大章企划目录树打勾绑定适用页面 */
                <div className="flex flex-col gap-2">
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    在目录树中打勾选择此通用版式服务的企划页面；工作室切到对应页面时会自动推荐与匹配。
                  </p>
                  <PlanningCenterSectionTreePicker
                    sectionCatalog={sectionCatalog}
                    selectedCodes={targetCodes}
                    onChange={setTargetCodes}
                  />
                </div>
              )}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  )
}
