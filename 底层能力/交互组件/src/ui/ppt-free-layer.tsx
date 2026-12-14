/**
 * Shared Free-Floating Overlay Layer (自由浮层三件套) for 16:9 PPT Slides.
 *
 * Sits transparently over any elastic layout (smart-box-v4 or built-in 9 layouts)
 * to support the 10% free-positioning needs without breaking elastic auto-alignment:
 *  - 'text': Free floating text box (inline contentEditable, 9~96pt, theme-synced colors)
 *  - 'pill': Free callout pill / badge (accent pill with crisp padding & theme sync)
 *  - 'image': Free floating image (uploaded or pasted screenshot, drag & corner resize)
 *
 * Coordinates are stored as percentages (0~100) of the 16:9 canvas so web preview,
 * thumbnails, fullscreen presentation, and native OOXML .pptx export stay 1:1 aligned.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { SmartTextRun } from './ppt-box-tree'
import { BoxInlineRichText, type CanvasTextSelectionState } from './ppt-inline-rich-text'
import type { SlideThemeTokens } from './ppt-slide-skeleton'
import type { SmartBlockSkin } from './ppt-smart-layout'

export type FreeSlideItemKind = 'text' | 'pill' | 'image' | 'shape' | 'line' | 'table'

export type FreeSlideShape = 'roundRect' | 'rect' | 'ellipse' | 'triangle' | 'diamond'
export type SlideImageCrop = { left: number; top: number; right: number; bottom: number }

export type FreeSlideItem = {
  id: string
  kind: FreeSlideItemKind
  xPct: number
  yPct: number
  wPct: number
  hPct?: number
  zIndex?: number
  rotation?: number
  shape?: FreeSlideShape
  crop?: SlideImageCrop
  cells?: string[][]
  text?: string
  runs?: SmartTextRun[]
  label?: string
  sourceKey?: string
  mediaId?: string
  filename?: string
  url?: string
  fit?: 'contain' | 'cover'
  skin?: SmartBlockSkin
}

const hex = (c: string | undefined, fallback: string) => {
  const clean = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `#${clean}` : fallback
}

const ptToCqw = (pt: number | undefined, fallbackPt: number) => {
  const clamped = Math.max(9, Math.min(96, pt ?? fallbackPt))
  return `${((clamped / 960) * 100).toFixed(3)}cqw`
}

const SNAP_THRESHOLD = 0.85

type SnapLine = { axis: 'x' | 'y'; pct: number }

type DragState = {
  id: string
  mode: 'move' | 'resize-e' | 'resize-w' | 'resize-se' | 'resize-s'
  startClientX: number
  startClientY: number
  canvasW: number
  canvasH: number
  origX: number
  origY: number
  origW: number
  origH: number
  curX: number
  curY: number
  curW: number
  curH: number
  moved: boolean
}

function FreeSlideTable({ item, editable, color, border, onChange }: {
  item: FreeSlideItem
  editable: boolean
  color: string
  border: string
  onChange?: (id: string, patch: Partial<FreeSlideItem>) => void
}) {
  const [editing, setEditing] = useState<{ row: number; col: number; draft: string } | null>(null)
  const cells = item.cells || []
  const commit = (next: typeof editing = null) => {
    if (!editing) return
    const { row, col, draft } = editing
    setEditing(next)
    if (cells[row]?.[col] !== draft) {
      onChange?.(item.id, { cells: cells.map((line, r) => line.map((value, c) => r === row && c === col ? draft : value)) })
    }
  }
  return (
    <table style={{ width: '100%', height: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', color, fontSize: ptToCqw(item.skin?.bodyPt, 13) }}>
      <tbody>
        {cells.map((row, r) => (
          <tr key={r}>
            {row.map((value, c) => (
              <td
                key={c}
                onDoubleClick={editable ? e => {
                  e.stopPropagation()
                  setEditing({ row: r, col: c, draft: value })
                } : undefined}
                style={{ border: `1px solid ${border}`, padding: '0.22cqw 0.45cqw', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {editing?.row === r && editing.col === c ? (
                  <textarea
                    autoFocus
                    aria-label={`第 ${r + 1} 行第 ${c + 1} 列`}
                    value={editing.draft}
                    onPointerDown={e => e.stopPropagation()}
                    onChange={e => setEditing({ row: r, col: c, draft: e.target.value })}
                    onBlur={() => commit()}
                    onKeyDown={e => {
                      e.stopPropagation()
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Escape') setEditing(null)
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        commit()
                      }
                      if (e.key === 'Tab') {
                        const stride = cells[0]?.length || 1
                        const nextIndex = r * stride + c + (e.shiftKey ? -1 : 1)
                        const row = Math.floor(nextIndex / stride)
                        const col = nextIndex % stride
                        const draft = cells[row]?.[col]
                        if (draft !== undefined) {
                          e.preventDefault()
                          commit({ row, col, draft })
                        }
                      }
                    }}
                    style={{ width: '100%', minHeight: '1.6em', outline: 'none', resize: 'none', background: 'transparent', color: 'inherit' }}
                  />
                ) : value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function PptFreeLayer({
  items,
  theme,
  selectedIds = [],
  compact = false,
  readOnly = false,
  onSelect,
  onChangeItem,
  onReplaceImage,
  onEditingChange,
  onTextSelectionChange,
  useExternalOverlay = false,
}: {
  items: FreeSlideItem[]
  theme: SlideThemeTokens
  selectedIds?: string[]
  compact?: boolean
  readOnly?: boolean
  onSelect?: (key: string, opts?: { shift?: boolean }) => void
  onChangeItem?: (id: string, patch: Partial<FreeSlideItem>) => void
  onReplaceImage?: (id: string) => void
  onEditingChange?: (editing: boolean) => void
  onTextSelectionChange?: (state: CanvasTextSelectionState | null) => void
  useExternalOverlay?: boolean
}) {
  const layerRef = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [snapLines, setSnapLines] = useState<SnapLine[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const dragRef = useRef<DragState | null>(null)
  dragRef.current = drag

  const primary = hex(theme.accentPrimary, '#2B60FF')
  const secondary = hex(theme.accentSecondary, '#0EA5E9')
  const fg = hex(theme.titleText, '#0F172A')
  const body = hex(theme.bodyText, '#334155')
  const muted = hex(theme.mutedText, '#64748B')
  const border = hex(theme.divider, '#E2E8F0')
  const card = hex(theme.cardBg, '#FFFFFF')
  const soft = hex(theme.accentSoft, '#F0F5FF')
  const darkBg = hex(theme.tableHeaderBg, '#0F172A')

  const resolveColor = (tok: string | undefined, fallback: string): string => {
    if (!tok || tok === 'auto') return fallback
    if (tok === 'transparent' || tok === 'none') return 'transparent'
    if (tok === 'card' || tok === 'lt1') return card
    if (tok === 'soft' || tok === 'lt2') return soft
    if (tok === 'accent1') return primary
    if (tok === 'accent2') return secondary
    if (tok === 'dark' || tok === 'dk2') return darkBg
    if (tok === 'dk1') return fg
    if (tok === 'muted') return muted
    if (tok === 'border') return border
    return hex(tok, fallback)
  }

  const resolveShadow = (sh: SmartBlockSkin['shadow']): string | undefined => {
    if (sh === 'sm') return '0 2px 8px rgba(15, 23, 42, 0.08)'
    if (sh === 'soft') return '0 6px 20px rgba(37, 99, 235, 0.12)'
    if (sh === 'md') return '0 8px 22px rgba(15, 23, 42, 0.16)'
    return undefined
  }

  const interactive = !compact && !readOnly

  useEffect(() => {
    if (!drag) return
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const dxPx = e.clientX - d.startClientX
      const dyPx = e.clientY - d.startClientY
      if (!d.moved && Math.hypot(dxPx, dyPx) < 3) return
      const dxPct = (dxPx / d.canvasW) * 100
      const dyPct = (dyPx / d.canvasH) * 100

      let nextX = d.origX
      let nextY = d.origY
      let nextW = d.origW
      let nextH = d.origH
      const guides: SnapLine[] = []

      if (d.mode === 'move') {
        nextX = Math.max(0, Math.min(100 - d.origW, d.origX + dxPct))
        nextY = Math.max(0, Math.min(96, d.origY + dyPct))

        // Magnetic X snap (canvas center 50%, safe left 3.4%, safe right 96.6%, sibling edges)
        const xTargets = [3.4, 50, 96.6]
        const yTargets = [14.5, 50, 93.5]
        for (const other of items) {
          if (other.id === d.id) continue
          xTargets.push(other.xPct, other.xPct + other.wPct / 2, other.xPct + other.wPct)
          yTargets.push(other.yPct)
          if (other.hPct) yTargets.push(other.yPct + other.hPct / 2, other.yPct + other.hPct)
        }

        const itemCx = nextX + d.origW / 2
        const itemR = nextX + d.origW
        let snappedX = false
        for (const tx of xTargets) {
          if (Math.abs(itemCx - tx) <= SNAP_THRESHOLD) {
            nextX = tx - d.origW / 2
            guides.push({ axis: 'x', pct: tx })
            snappedX = true
            break
          }
          if (Math.abs(nextX - tx) <= SNAP_THRESHOLD) {
            nextX = tx
            guides.push({ axis: 'x', pct: tx })
            snappedX = true
            break
          }
          if (Math.abs(itemR - tx) <= SNAP_THRESHOLD) {
            nextX = tx - d.origW
            guides.push({ axis: 'x', pct: tx })
            snappedX = true
            break
          }
        }
        if (!snappedX) {
          nextX = Math.max(0, Math.min(100 - d.origW, nextX))
        }

        const itemCy = nextY + d.origH / 2
        const itemB = nextY + d.origH
        for (const ty of yTargets) {
          if (Math.abs(itemCy - ty) <= SNAP_THRESHOLD) {
            nextY = ty - d.origH / 2
            guides.push({ axis: 'y', pct: ty })
            break
          }
          if (Math.abs(nextY - ty) <= SNAP_THRESHOLD) {
            nextY = ty
            guides.push({ axis: 'y', pct: ty })
            break
          }
          if (Math.abs(itemB - ty) <= SNAP_THRESHOLD) {
            nextY = ty - d.origH
            guides.push({ axis: 'y', pct: ty })
            break
          }
        }
        nextY = Math.max(0, Math.min(96, nextY))
      } else if (d.mode === 'resize-e') {
        nextW = Math.max(8, Math.min(100 - d.origX, d.origW + dxPct))
      } else if (d.mode === 'resize-w') {
        const clampedDx = Math.max(-d.origX, Math.min(d.origW - 8, dxPct))
        nextX = d.origX + clampedDx
        nextW = d.origW - clampedDx
      } else if (d.mode === 'resize-s') {
        nextH = Math.max(6, Math.min(98 - d.origY, d.origH + dyPct))
      } else if (d.mode === 'resize-se') {
        nextW = Math.max(8, Math.min(100 - d.origX, d.origW + dxPct))
        nextH = Math.max(6, Math.min(98 - d.origY, d.origH + dyPct))
      }

      const updated: DragState = {
        ...d,
        curX: Number(nextX.toFixed(2)),
        curY: Number(nextY.toFixed(2)),
        curW: Number(nextW.toFixed(2)),
        curH: Number(nextH.toFixed(2)),
        moved: true,
      }
      dragRef.current = updated
      setDrag(updated)
      setSnapLines(guides)
    }

    const onUp = () => {
      const d = dragRef.current
      setDrag(null)
      setSnapLines([])
      if (d && d.moved && onChangeItem) {
        const target = items.find(x => x.id === d.id)
        const patch: Partial<FreeSlideItem> = {
          xPct: d.curX,
          yPct: d.curY,
          wPct: d.curW,
        }
        if (target?.kind === 'image' || d.mode === 'resize-se' || d.mode === 'resize-s') {
          patch.hPct = d.curH
        }
        onChangeItem(d.id, patch)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [Boolean(drag), items, onChangeItem])

  if (!items || items.length === 0) return null

  const sorted = [...items].sort((a, b) => (a.zIndex ?? 10) - (b.zIndex ?? 10))

  const startPointer = (
    e: React.PointerEvent,
    item: FreeSlideItem,
    mode: DragState['mode'],
  ) => {
    if (!interactive || e.button !== 0) return
    if (editingId === item.id) return
    e.stopPropagation()
    const layer = layerRef.current
    if (!layer) return
    const lr = layer.getBoundingClientRect()
    const el = (e.currentTarget as HTMLElement).closest('[data-free-item-id]') as HTMLElement | null
    const er = el?.getBoundingClientRect()
    const measuredHPct = item.hPct ?? (er && lr.height > 0 ? (er.height / lr.height) * 100 : 12)
    const init: DragState = {
      id: item.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      canvasW: Math.max(100, lr.width),
      canvasH: Math.max(100, lr.height),
      origX: item.xPct,
      origY: item.yPct,
      origW: item.wPct,
      origH: measuredHPct,
      curX: item.xPct,
      curY: item.yPct,
      curW: item.wPct,
      curH: measuredHPct,
      moved: false,
    }
    dragRef.current = init
    setDrag(init)
  }

  return (
    <div
      ref={layerRef}
      data-free-layer="true"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 18,
        pointerEvents: 'none',
        overflow: 'visible',
      }}
    >
      {/* Magnetic snap reference lines while dragging */}
      {drag?.moved ? snapLines.map((ln, idx) => (
        <div
          key={`${ln.axis}-${ln.pct}-${idx}`}
          aria-hidden="true"
          style={
            ln.axis === 'x'
              ? {
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${ln.pct}%`,
                  width: 0,
                  borderLeft: `1px dashed ${primary}`,
                  opacity: 0.85,
                  pointerEvents: 'none',
                  zIndex: 60,
                }
              : {
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: `${ln.pct}%`,
                  height: 0,
                  borderTop: `1px dashed ${primary}`,
                  opacity: 0.85,
                  pointerEvents: 'none',
                  zIndex: 60,
                }
          }
        />
      )) : null}

      {sorted.map((item, idx) => {
        const key = `free:${item.id}`
        const isDraggingThis = drag?.id === item.id && drag.moved
        const xPct = isDraggingThis ? drag.curX : item.xPct
        const yPct = isDraggingThis ? drag.curY : item.yPct
        const wPct = isDraggingThis ? drag.curW : item.wPct
        const hPct = isDraggingThis && (item.kind === 'image' || drag.mode === 'resize-se' || drag.mode === 'resize-s')
          ? drag.curH
          : item.hPct
        const isSel = !compact && selectedIds.includes(key)
        const isSingleSel = !compact && selectedIds.length === 1 && selectedIds[0] === key
        const isEditing = editingId === item.id
        const sk = item.skin || {}

        const defaultBg =
          item.kind === 'pill'
            ? 'accent1'
            : item.kind === 'shape'
              ? 'soft'
              : item.kind === 'image'
                ? 'card'
                : 'transparent'
        const defaultBdr = item.kind === 'shape' ? 'accent1' : 'none'
        const defaultRadius = item.shape === 'rect' ? 0 :
          item.kind === 'pill' ? 3.2 : item.kind === 'shape' ? 0.85 : item.kind === 'image' ? 0.65 : 0.45
        const bgCss: CSSProperties = sk.gradient
          ? { backgroundImage: `linear-gradient(${sk.gradient.angle ?? 135}deg, ${resolveColor(sk.gradient.from, soft)}, ${resolveColor(sk.gradient.to, card)})` }
          : { backgroundColor: resolveColor(sk.bg ?? defaultBg, 'transparent') }
        const hasBdr = (sk.borderColor ?? defaultBdr) !== 'none' && (sk.borderWidthPx ?? (sk.borderColor || defaultBdr !== 'none' ? 1 : 0)) > 0
        const bdrCss = hasBdr
          ? `${sk.borderWidthPx ?? 1}px ${sk.borderStyle || 'solid'} ${resolveColor(sk.borderColor ?? defaultBdr, border)}`
          : 'none'
        const isDarkFill =
          (sk.bg ?? defaultBg) === 'accent1' ||
          (sk.bg ?? defaultBg) === 'accent2' ||
          (sk.bg ?? defaultBg) === 'dark' ||
          (sk.bg ?? defaultBg) === 'dk2' ||
          Boolean(sk.gradient && (sk.gradient.from === 'accent1' || sk.gradient.from === 'dark'))
        const defaultTxtClr = isDarkFill ? '#FFFFFF' : (item.kind === 'pill' ? '#FFFFFF' : fg)
        const txtClr = resolveColor(sk.textColor, defaultTxtClr)
        const lbl =
          item.label ||
          (item.kind === 'pill' ? '重点胶囊' : item.kind === 'shape' ? '形状卡片' : item.kind === 'image' ? '自由图片' : '自由文本框')

        const crop = item.crop
        const cropW = crop ? Math.max(0.05, 1 - crop.left - crop.right) : 1
        const cropH = crop ? Math.max(0.05, 1 - crop.top - crop.bottom) : 1
        const polygon = item.shape === 'triangle' ? 'polygon(50% 0, 100% 100%, 0 100%)'
          : item.shape === 'diamond' ? 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)' : undefined
        const boxStyle: CSSProperties = {
          position: 'absolute',
          left: `${xPct}%`,
          top: `${yPct}%`,
          width: `${wPct}%`,
          height: hPct ? `${hPct}%` : undefined,
          zIndex: item.zIndex ?? (10 + idx),
          transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
          borderRadius: item.shape === 'ellipse' ? '50%' : item.shape === 'rect' ? 0 : `${sk.radiusCqw ?? defaultRadius}cqw`,
          clipPath: polygon,
          pointerEvents: interactive ? 'auto' : 'none',
          cursor: interactive ? (isEditing ? 'text' : isDraggingThis ? 'grabbing' : 'grab') : 'default',
          border: polygon ? undefined : bdrCss,
          boxShadow: resolveShadow(sk.shadow ?? (item.kind === 'image' ? 'sm' : 'none')),
          boxSizing: 'border-box',
          userSelect: isEditing ? 'text' : 'none',
          ...bgCss,
        }

        const handleStyleBase: CSSProperties = {
          position: 'absolute',
          width: 10,
          height: 10,
          borderRadius: 999,
          backgroundColor: '#FFFFFF',
          border: `2px solid ${primary}`,
          boxShadow: '0 1px 4px rgba(15,23,42,0.22)',
          zIndex: 5,
        }

        return (
          <div
            key={item.id}
            data-free-item-id={item.id}
            data-free-item-kind={item.kind}
            {...(interactive
              ? {
                  'data-sel-key': key,
                  'data-sel-label': `${lbl}（可拖拽挪位）`,
                  'data-sel-active': isSingleSel ? 'true' : undefined,
                  'data-sel-multi': !isSingleSel && isSel ? 'true' : undefined,
                }
              : {})}
            data-object-rotation={item.rotation || undefined}
            style={boxStyle}
            onPointerDown={useExternalOverlay ? undefined : e => startPointer(e, item, 'move')}
            onClick={
              interactive
                ? e => {
                    e.stopPropagation()
                    if (!useExternalOverlay && isSingleSel && (item.kind === 'text' || item.kind === 'pill' || item.kind === 'shape') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !isEditing) {
                      setEditingId(item.id)
                      onEditingChange?.(true)
                      return
                    }
                    onSelect?.(key, { shift: e.shiftKey || e.metaKey || e.ctrlKey })
                  }
                : undefined
            }
            onDoubleClick={
              interactive
                ? e => {
                    e.stopPropagation()
                    if (item.kind === 'image') {
                      onReplaceImage?.(item.id)
                    } else if (!useExternalOverlay) {
                      onSelect?.(key, { shift: false })
                      setEditingId(item.id)
                      onEditingChange?.(true)
                    }
                  }
                : undefined
            }
          >
            {/* Live coordinate pill while dragging */}
            {isDraggingThis ? (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: -24,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  padding: '2px 7px',
                  borderRadius: 999,
                  background: '#0F172A',
                  color: '#FFFFFF',
                  fontSize: 10,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                  zIndex: 70,
                }}
              >
                X {Math.round(xPct)}% · Y {Math.round(yPct)}% · W {Math.round(wPct)}%
              </div>
            ) : null}

            {item.kind === 'image' ? (
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  height: '100%',
                  overflow: 'hidden',
                  borderRadius: 'inherit',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: item.url ? 'transparent' : soft,
                }}
              >
                {item.url ? (
                  <img
                    src={item.url}
                    alt={item.filename || '自由悬浮图'}
                    draggable={false}
                    style={{
                      ...(crop ? {
                        position: 'absolute',
                        width: `${100 / cropW}%`, height: `${100 / cropH}%`,
                        maxWidth: 'none',
                        left: `${-crop.left * 100 / cropW}%`, top: `${-crop.top * 100 / cropH}%`,
                      } : { width: '100%', height: '100%' }),
                      objectFit: crop ? 'fill' : item.fit === 'cover' ? 'cover' : 'contain',
                      display: 'block',
                      pointerEvents: 'none',
                    }}
                  />
                ) : (
                  <span style={{ fontSize: ptToCqw(11, 11), color: muted, padding: '0.5cqw' }}>
                    双击上传图片
                  </span>
                )}
              </div>
            ) : item.kind === 'table' ? (
              <FreeSlideTable item={item} editable={interactive} color={fg} border={border} onChange={onChangeItem} />
            ) : item.kind === 'line' ? (
              <div style={{ position: 'absolute', inset: '50% 0 auto', borderTop: `${sk.borderWidthPx || 2}px solid ${resolveColor(sk.borderColor, primary)}` }} />
            ) : (
              <BoxInlineRichText
                targetKey={key}
                runs={item.runs}
                plainText={item.text || ''}
                placeholder={interactive ? '双击输入文字…' : ''}
                editable={interactive}
                isSelected={isSingleSel}
                basePt={sk.bodyPt ?? (item.kind === 'pill' ? 12 : 14)}
                baseBold={Boolean(sk.bold ?? (item.kind === 'pill'))}
                baseUnderline={Boolean(sk.underline)}
                baseColor={txtClr || body}
                resolveColor={resolveColor}
                szPt={ptToCqw}
                ariaLabel={`编辑${lbl}`}
                onSelect={sh => onSelect?.(key, { shift: sh })}
                onEditingChange={onEditingChange}
                onTextSelectionChange={onTextSelectionChange}
                onCommit={({ runs: nextRuns, text: nextText }) => {
                  const hasInline = nextRuns.some(
                    r => r.bold !== undefined || r.italic !== undefined || r.underline !== undefined || Boolean(r.color) || r.pt !== undefined,
                  )
                  onChangeItem?.(item.id, {
                    text: nextText,
                    runs: hasInline ? nextRuns : undefined,
                  })
                }}
                style={{
                  padding: item.kind === 'pill' ? '0.45cqw 1.05cqw' : item.kind === 'shape' ? '0.75cqw 0.95cqw' : '0.45cqw 0.7cqw',
                  fontSize: ptToCqw(sk.bodyPt, item.kind === 'pill' ? 12 : 14),
                  fontWeight: (sk.bold ?? (item.kind === 'pill')) ? 700 : 400,
                  textDecoration: sk.underline ? 'underline' : undefined,
                  color: txtClr,
                  lineHeight: sk.lineHeight ?? (item.kind === 'pill' ? 1.25 : 1.45),
                  textAlign: sk.align || (item.kind === 'pill' || item.kind === 'shape' ? 'center' : 'left'),
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  minHeight: '1.6em',
                  width: '100%',
                  height: hPct ? '100%' : undefined,
                  boxSizing: 'border-box',
                }}
              />
            )}

            {/* Resize handles when single-selected and not editing text (hidden when unified WPS overlay is active) */}
            {!useExternalOverlay && interactive && isSingleSel && !isEditing ? (
              <>
                <div
                  role="presentation"
                  title="拖动调整宽度"
                  onPointerDown={e => startPointer(e, item, 'resize-w')}
                  onClick={e => e.stopPropagation()}
                  style={{ ...handleStyleBase, left: -5, top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize' }}
                />
                <div
                  role="presentation"
                  title="拖动调整宽度"
                  onPointerDown={e => startPointer(e, item, 'resize-e')}
                  onClick={e => e.stopPropagation()}
                  style={{ ...handleStyleBase, right: -5, top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize' }}
                />
                {item.kind === 'image' ? (
                  <>
                    <div
                      role="presentation"
                      title="拖动调整高度"
                      onPointerDown={e => startPointer(e, item, 'resize-s')}
                      onClick={e => e.stopPropagation()}
                      style={{ ...handleStyleBase, bottom: -5, left: '50%', transform: 'translateX(-50%)', cursor: 'ns-resize' }}
                    />
                    <div
                      role="presentation"
                      title="拖动调整宽高"
                      onPointerDown={e => startPointer(e, item, 'resize-se')}
                      onClick={e => e.stopPropagation()}
                      style={{ ...handleStyleBase, right: -5, bottom: -5, cursor: 'nwse-resize' }}
                    />
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
