/**
 * Unified WPS Presentation Stage Overlay:
 *  - 8-handle rectangular selection boxes (solid in object mode, dashed in text-edit mode)
 *  - Group outer frame for Ctrl+G grouped elements
 *  - Live WPS magnetic alignment guides & equal-gap rulers during drag
 *  - Marquee drag-to-multi-select rectangle
 *  - Authentic WPS Multi-Select Micro Quick Bar (ONLY when 2+ elements selected)
 *  - Authentic WPS Inline Text Mini Formatting Bar (ONLY when text substring is drag-selected)
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Bold,
  ChevronDown,
  Group,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Plus,
  RemoveFormatting,
  RotateCw,
  Underline,
  Ungroup,
} from 'lucide-react'
import type { CanvasTextSelectionState, SlideThemeTokens } from '@capability-ui/ppt-slide-skeleton'
import {
  measureStageRect,
  unionStageRects,
  type EqualGapGuide,
  type GeometryPatch,
  type SnapGuideLine,
  type StageBoxRect,
  type WpsAlignOp,
  type WpsDistributeAxis,
  type WpsMatchSizeMode,
} from '@/lib/planning-center-wps-geometry'

export type ResizeHandleDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export type MarqueeBox = {
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
}

const MINI_TEXT_COLORS: { token: string; label: string; cssVar?: string; swatchHex?: string }[] = [
  { token: 'dk1', label: '正文深色', swatchHex: '#0F172A' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'accent1', label: '主题主色', swatchHex: '#2563EB' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'accent2', label: '主题辅色', swatchHex: '#0EA5E9' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#DC2626', label: '警示红', swatchHex: '#DC2626' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#D97706', label: '琥珀金', swatchHex: '#D97706' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#16A34A', label: '生态绿', swatchHex: '#16A34A' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#7C3AED', label: '星云紫', swatchHex: '#7C3AED' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'lt1', label: '纯白反字', swatchHex: '#FFFFFF' }, // audit-token-ignore: PPT slide text color swatch
]

const HANDLES: { dir: ResizeHandleDir; left: string; top: string; cursor: string; title: string }[] = [
  { dir: 'nw', left: '0%', top: '0%', cursor: 'nwse-resize', title: '拖动调整宽高（按住 Shift 等比）' },
  { dir: 'n', left: '50%', top: '0%', cursor: 'ns-resize', title: '拖动调整高度' },
  { dir: 'ne', left: '100%', top: '0%', cursor: 'nesw-resize', title: '拖动调整宽高（按住 Shift 等比）' },
  { dir: 'e', left: '100%', top: '50%', cursor: 'ew-resize', title: '拖动调整宽度' },
  { dir: 'se', left: '100%', top: '100%', cursor: 'nwse-resize', title: '拖动调整宽高（按住 Shift 等比）' },
  { dir: 's', left: '50%', top: '100%', cursor: 'ns-resize', title: '拖动调整高度' },
  { dir: 'sw', left: '0%', top: '100%', cursor: 'nesw-resize', title: '拖动调整宽高（按住 Shift 等比）' },
  { dir: 'w', left: '0%', top: '50%', cursor: 'ew-resize', title: '拖动调整宽度' },
]

function cleanThemeHex(c: string | undefined, fallback: string): string {
  const s = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(s) ? `#${s}` : fallback
}

export function PlanningCenterWpsOverlay({
  stageEl,
  selectedIds,
  activeGroupId,
  isEditingText,
  isDragging,
  revision,
  geometryModel,
  theme,
  snapLines,
  gapGuides,
  marquee,
  textSelection,
  onResizeCommit,
  onRotateCommit,
  objectAngle,
  onAlign,
  onDistribute,
  onMatchSize,
  onGroup,
  onUngroup,
}: {
  stageEl: HTMLElement | null
  selectedIds: string[]
  activeGroupId: string | null
  isEditingText: boolean
  isDragging: boolean
  revision: number
  geometryModel: object
  theme: SlideThemeTokens
  snapLines: SnapGuideLine[]
  gapGuides: EqualGapGuide[]
  marquee: MarqueeBox | null
  textSelection: CanvasTextSelectionState | null
  onResizeCommit: (key: string, patch: GeometryPatch) => void
  onRotateCommit: (key: string, delta: number) => void
  objectAngle?: number
  onAlign: (op: WpsAlignOp) => void
  onDistribute: (axis: WpsDistributeAxis) => void
  onMatchSize: (mode: WpsMatchSizeMode) => void
  onGroup: () => void
  onUngroup: () => void
}) {
  const [rects, setRects] = useState<StageBoxRect[]>([])
  const [resizePreview, setResizePreview] = useState<{
    key: string
    xPct: number
    yPct: number
    wPct: number
    hPct: number
  } | null>(null)
  const [rotationPreview, setRotationPreview] = useState<number | null>(null)
  const [alignMenuOpen, setAlignMenuOpen] = useState(false)
  const [miniColorOpen, setMiniColorOpen] = useState(false)
  const resizeStateRef = useRef<{
    key: string
    dir: ResizeHandleDir
    startX: number
    startY: number
    stageW: number
    stageH: number
    orig: StageBoxRect
    cur: StageBoxRect
  } | null>(null)

  useEffect(() => {
    setAlignMenuOpen(false)
  }, [selectedIds.join('|'), isDragging])

  useEffect(() => {
    if (!textSelection) setMiniColorOpen(false)
  }, [textSelection])

  useLayoutEffect(() => {
    if (!stageEl || selectedIds.length === 0) {
      setRects([])
      return
    }
    const measure = () => {
      const next = selectedIds
        .map(k => measureStageRect(stageEl, k, selectedIds.length === 1 && Boolean(objectAngle)))
        .filter((r): r is StageBoxRect => Boolean(r))
      setRects(next)
    }
    measure()
    const raf = requestAnimationFrame(measure)
    const ro = new ResizeObserver(measure)
    ro.observe(stageEl)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [stageEl, selectedIds, revision, geometryModel, isDragging, isEditingText, objectAngle])

  const startResize = (e: React.PointerEvent, box: StageBoxRect, dir: ResizeHandleDir) => {
    if (!stageEl || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const wr = stageEl.getBoundingClientRect()
    if (wr.width < 40 || wr.height < 40) return
    resizeStateRef.current = {
      key: box.key,
      dir,
      startX: e.clientX,
      startY: e.clientY,
      stageW: wr.width,
      stageH: wr.height,
      orig: { ...box },
      cur: { ...box },
    }
    setResizePreview({ key: box.key, xPct: box.xPct, yPct: box.yPct, wPct: box.wPct, hPct: box.hPct })
    const angle = (box.key === '__union__' ? 0 : objectAngle || 0) * Math.PI / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const pointer = e.pointerId
    const previousUserSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none'

    const onMove = (mv: PointerEvent) => {
      const st = resizeStateRef.current
      if (!st || mv.pointerId !== pointer) return
      const dx = mv.clientX - st.startX
      const dy = mv.clientY - st.startY
      const dxPct = (dx * cos + dy * sin) / st.stageW * 100
      const dyPct = (-dx * sin + dy * cos) / st.stageH * 100
      let nx = st.orig.xPct
      let ny = st.orig.yPct
      let nw = st.orig.wPct
      let nh = st.orig.hPct
      const minW = 4
      const minH = 4

      if (st.dir.includes('e')) {
        nw = Math.max(minW, Math.min(100, st.orig.wPct + dxPct))
      }
      if (st.dir.includes('w')) {
        const clampedDx = Math.max(st.orig.wPct - 100, Math.min(st.orig.wPct - minW, dxPct))
        nx = st.orig.xPct + clampedDx
        nw = st.orig.wPct - clampedDx
      }
      if (st.dir.includes('s')) {
        nh = Math.max(minH, Math.min(100, st.orig.hPct + dyPct))
      }
      if (st.dir.includes('n')) {
        const clampedDy = Math.max(st.orig.hPct - 100, Math.min(st.orig.hPct - minH, dyPct))
        ny = st.orig.yPct + clampedDy
        nh = st.orig.hPct - clampedDy
      }

      // Shift locks aspect ratio on corner handles
      if (mv.shiftKey && st.dir.length === 2 && st.orig.wPct > 0 && st.orig.hPct > 0) {
        const ratio = st.orig.hPct / st.orig.wPct
        const targetH = Math.max(minH, Math.min(96, nw * ratio))
        if (st.dir.includes('n')) {
          ny = st.orig.yPct + (st.orig.hPct - targetH)
        }
        nh = targetH
      }

      if (angle) {
        const dcx = (nx + nw / 2 - st.orig.xPct - st.orig.wPct / 2) * st.stageW / 100
        const dcy = (ny + nh / 2 - st.orig.yPct - st.orig.hPct / 2) * st.stageH / 100
        nx = st.orig.xPct + (dcx * cos - dcy * sin) / st.stageW * 100 + (st.orig.wPct - nw) / 2
        ny = st.orig.yPct + (dcx * sin + dcy * cos) / st.stageH * 100 + (st.orig.hPct - nh) / 2
      }
      const cur: StageBoxRect = {
        key: st.key,
        xPct: Number(nx.toFixed(2)),
        yPct: Number(ny.toFixed(2)),
        wPct: Number(nw.toFixed(2)),
        hPct: Number(nh.toFixed(2)),
      }
      st.cur = cur
      setResizePreview({ key: st.key, xPct: cur.xPct, yPct: cur.yPct, wPct: cur.wPct, hPct: cur.hPct })
    }

    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return
      const st = resizeStateRef.current
      onCancel()
      if (!st) return
      const dxPct = Number((st.cur.xPct - st.orig.xPct).toFixed(2))
      const dyPct = Number((st.cur.yPct - st.orig.yPct).toFixed(2))
      const dw = Math.abs(st.cur.wPct - st.orig.wPct)
      const dh = Math.abs(st.cur.hPct - st.orig.hPct)
      if (dw < 0.15 && dh < 0.15 && Math.abs(dxPct) < 0.15 && Math.abs(dyPct) < 0.15) return
      const patch: GeometryPatch = {}
      if (Math.abs(dxPct) >= 0.1) patch.dxPct = dxPct
      if (Math.abs(dyPct) >= 0.1) patch.dyPct = dyPct
      if (st.dir.includes('e') || st.dir.includes('w') || dw >= 0.15) patch.wPct = st.cur.wPct
      if (st.dir.includes('n') || st.dir.includes('s') || dh >= 0.15) patch.hPct = st.cur.hPct
      onResizeCommit(st.key, patch)
    }

    const onCancel = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
      resizeStateRef.current = null
      setResizePreview(null)
      document.body.style.userSelect = previousUserSelect
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
  }

  const startRotation = (event: React.PointerEvent, box: StageBoxRect) => {
    if (event.button !== 0 || !stageEl) return
    event.preventDefault()
    event.stopPropagation()
    const pointer = event.pointerId
    const measure = stageEl.getBoundingClientRect()
    const cx = measure.left + measure.width * (box.xPct + box.wPct / 2) / 100
    const cy = measure.top + measure.height * (box.yPct + box.hPct / 2) / 100
    const start = Math.atan2(event.clientY - cy, event.clientX - cx)
    const listeners = new AbortController()
    const reset = () => { listeners.abort(); setRotationPreview(null) }
    const degrees = (ev: PointerEvent) => {
      const angle = (Math.atan2(ev.clientY - cy, ev.clientX - cx) - start) * 180 / Math.PI
      return ev.shiftKey ? Math.round(angle / 15) * 15 : Math.round(angle * 10) / 10
    }
    const options = { signal: listeners.signal }
    window.addEventListener('pointermove', ev => {
      if (ev.pointerId === pointer) setRotationPreview(degrees(ev))
    }, options)
    window.addEventListener('pointerup', ev => {
      if (ev.pointerId !== pointer) return
      const delta = degrees(ev)
      reset()
      if (Math.abs(delta) >= 0.5) onRotateCommit(box.key, delta)
    }, options)
    window.addEventListener('pointercancel', reset, options)
    window.addEventListener('blur', reset, options)
  }

  const unionBox = rects.length >= 2 ? unionStageRects(rects) : null
  const showMultiBar = !isDragging && !isEditingText && !resizePreview && rects.length >= 2 && Boolean(unionBox)

  // Compute safe fixed position for inline text mini toolbar
  const miniBarPos = textSelection
    ? {
        left: Math.max(12, Math.min(window.innerWidth - 280, textSelection.rect.left + textSelection.rect.width / 2 - 120)),
        top: textSelection.rect.top > 56 ? textSelection.rect.top - 44 : textSelection.rect.bottom + 8,
      }
    : null

  return (
    <>
      <div
        aria-hidden={rects.length === 0 && !marquee && snapLines.length === 0}
        className="pointer-events-none absolute inset-0 z-30 overflow-visible"
      >
        {/* 1. WPS Magnetic Smart Alignment Lines */}
        {snapLines.map((ln, idx) => (
          <div
            key={`snap-${ln.axis}-${ln.pct}-${idx}`}
            aria-hidden="true"
            className={`pointer-events-none absolute ${
              ln.kind === 'center' ? 'border-destructive/85' : 'border-primary/85'
            }`}
            style={
              ln.axis === 'x'
                ? { top: 0, bottom: 0, left: `${ln.pct}%`, width: 0, borderLeftWidth: 1, borderLeftStyle: 'dashed' }
                : { left: 0, right: 0, top: `${ln.pct}%`, height: 0, borderTopWidth: 1, borderTopStyle: 'dashed' }
            }
          />
        ))}

        {/* 2. WPS Equal-Gap Double-Arrow Spacing Rulers */}
        {gapGuides.map((g, idx) => (
          <div
            key={`gap-${g.axis}-${idx}`}
            aria-hidden="true"
            className="pointer-events-none absolute flex items-center justify-center border-y border-destructive/80 bg-destructive/10 text-[9px] font-bold text-destructive"
            style={{
              left: `${Math.min(g.startPct, g.endPct)}%`,
              width: `${Math.max(0.5, Math.abs(g.endPct - g.startPct))}%`,
              top: `calc(${g.crossPct}% - 7px)`,
              height: 14,
            }}
          >
            <span className="rounded bg-card/90 px-1 font-mono leading-none tabular-nums">
              {g.gapPct.toFixed(1)}%
            </span>
          </div>
        ))}

        {/* 3. Marquee Drag-to-Select Box */}
        {marquee ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute rounded-sm border border-primary bg-primary/12"
            style={{
              left: `${marquee.leftPct}%`,
              top: `${marquee.topPct}%`,
              width: `${marquee.widthPct}%`,
              height: `${marquee.heightPct}%`,
            }}
          />
        ) : null}

        {/* 5. Unified WPS Selection Boxes + 8 Resize Handles */}
        {!isDragging
          ? (activeGroupId && unionBox ? [unionBox] : rects).map(box => {
              const eff = resizePreview && resizePreview.key === box.key ? resizePreview : box
              const isSingle = rects.length === 1 || box.key === '__union__'
              const isDashedEdit = isSingle && isEditingText
              return (
                <div
                  key={box.key}
                  className={`pointer-events-none absolute ${
                    isDashedEdit
                      ? 'border-[1.5px] border-dashed border-primary'
                      : 'border-[1.5px] border-solid border-primary'
                  }`}
                  style={{
                    left: `${eff.xPct}%`,
                    top: `${eff.yPct}%`,
                    width: `${eff.wPct}%`,
                    height: `${eff.hPct}%`,
                    transform: (rotationPreview ?? 0) + (box.key === '__union__' ? 0 : objectAngle || 0)
                      ? `rotate(${(rotationPreview ?? 0) + (box.key === '__union__' ? 0 : objectAngle || 0)}deg)` : undefined,
                  }}
                >
                  {/* Live size tooltip during 8-handle resize */}
                  {resizePreview && resizePreview.key === box.key ? (
                    <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded-full bg-foreground px-2 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap text-background shadow-md tabular-nums">
                      W {eff.wPct.toFixed(1)}% · H {eff.hPct.toFixed(1)}%
                    </div>
                  ) : null}

                  {/* 8 White-Filled Primary-Bordered WPS Resize Handles */}
                  {isSingle && !isEditingText ? (
                    <button type="button" aria-label="拖动旋转" onPointerDown={e => startRotation(e, box)} onClick={e => e.stopPropagation()} className="pointer-events-auto absolute -top-8 left-1/2 grid size-6 -translate-x-1/2 place-items-center rounded-full border border-primary bg-card text-primary shadow-xs">
                      <RotateCw className="size-3" />
                    </button>
                  ) : null}
                  {isSingle
                    ? HANDLES.map(h => (
                        <div
                          key={h.dir}
                          role="presentation"
                          title={h.title}
                          onPointerDown={e => startResize(e, box, h.dir)}
                          onClick={e => e.stopPropagation()}
                          className="pointer-events-auto absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-primary bg-card shadow-xs transition-transform hover:scale-125"
                          style={{
                            left: h.left,
                            top: h.top,
                            cursor: h.cursor,
                          }}
                        />
                      ))
                    : null}
                </div>
              )
            })
          : null}

        {/* 6. Authentic WPS Multi-Select Micro Quick Bar (ONLY when 2+ elements selected) */}
        {showMultiBar && unionBox ? (
          <div
            role="toolbar"
            aria-label="多选快捷排版条"
            onPointerDown={e => e.stopPropagation()}
            onClick={e => e.stopPropagation()}
            className="pointer-events-auto absolute z-40 flex items-center gap-0.5 rounded-full border border-border bg-popover/98 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-popover-foreground shadow-lg backdrop-blur-md"
            style={{
              left: `${Math.max(4, Math.min(72, unionBox.xPct + unionBox.wPct / 2))}%`,
              top: unionBox.yPct > 10 ? `calc(${unionBox.yPct}% - 38px)` : `calc(${unionBox.yPct + unionBox.hPct}% + 8px)`,
              transform: 'translateX(-50%)',
            }}
          >
            {/* Align dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setAlignMenuOpen(v => !v)}
                className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-foreground transition-colors hover:bg-muted"
              >
                <AlignStartVertical className="size-3.5 text-primary" />
                <span>对齐</span>
                <ChevronDown className="size-3 text-muted-foreground" />
              </button>
              {alignMenuOpen ? (
                <div className="absolute top-8 left-0 z-50 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-xl">
                  {(
                    [
                      { op: 'left', label: '左对齐', Icon: AlignStartVertical },
                      { op: 'centerX', label: '水平居中', Icon: AlignCenterVertical },
                      { op: 'right', label: '右对齐', Icon: AlignEndVertical },
                      { op: 'top', label: '顶端对齐', Icon: AlignStartHorizontal },
                      { op: 'centerY', label: '垂直居中', Icon: AlignCenterHorizontal },
                      { op: 'bottom', label: '底端对齐', Icon: AlignEndHorizontal },
                    ] as const
                  ).map(({ op, label, Icon }) => (
                    <button
                      key={op}
                      type="button"
                      title={label}
                      onClick={() => {
                        onAlign(op)
                        setAlignMenuOpen(false)
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-foreground hover:bg-primary/10 hover:text-primary"
                    >
                      <Icon className="size-3.5" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {rects.length >= 3 ? (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-border" />
                <button
                  type="button"
                  title="横向等距分布"
                  onClick={() => onDistribute('horizontal')}
                  className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-foreground transition-colors hover:bg-muted"
                >
                  <AlignHorizontalSpaceAround className="size-3.5 text-primary" />
                  <span>横向分布</span>
                </button>
                <button
                  type="button"
                  title="纵向等距分布"
                  onClick={() => onDistribute('vertical')}
                  className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-foreground transition-colors hover:bg-muted"
                >
                  <AlignVerticalSpaceAround className="size-3.5 text-primary" />
                  <span>纵向分布</span>
                </button>
              </>
            ) : null}

            <span className="mx-0.5 h-3.5 w-px bg-border" />
            <button
              type="button"
              title="按首个选中项拉齐等高"
              onClick={() => onMatchSize('height')}
              className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-foreground transition-colors hover:bg-muted"
            >
              <MoveVertical className="size-3 text-primary" />
              <span>等高</span>
            </button>
            <button
              type="button"
              title="按首个选中项拉齐等宽"
              onClick={() => onMatchSize('width')}
              className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-foreground transition-colors hover:bg-muted"
            >
              <MoveHorizontal className="size-3 text-primary" />
              <span>等宽</span>
            </button>

            <span className="mx-0.5 h-3.5 w-px bg-border" />
            {activeGroupId ? (
              <button
                type="button"
                title="取消组合 (Ctrl+Shift+G)"
                onClick={onUngroup}
                className="inline-flex h-6 items-center gap-1 rounded-full bg-primary/12 px-2.5 font-semibold text-primary transition-colors hover:bg-primary/20"
              >
                <Ungroup className="size-3.5" />
                <span>取消组合</span>
              </button>
            ) : (
              <button
                type="button"
                title="组合所选元素 (Ctrl+G)"
                onClick={onGroup}
                className="inline-flex h-6 items-center gap-1 rounded-full bg-primary/12 px-2.5 font-semibold text-primary transition-colors hover:bg-primary/20"
              >
                <Group className="size-3.5" />
                <span>组合</span>
              </button>
            )}
          </div>
        ) : null}
      </div>

      {/* 7. Authentic WPS Inline Text Mini Formatting Bar (ONLY on drag-selected text substring!) */}
      {textSelection && miniBarPos ? (
        <div
          role="toolbar"
          aria-label="文字局部格式迷你工具栏"
          onMouseDown={e => e.preventDefault()}
          onPointerDown={e => e.stopPropagation()}
          className="fixed z-50 flex items-center gap-0.5 rounded-xl border border-border bg-popover/98 px-1.5 py-1 text-xs text-popover-foreground shadow-xl backdrop-blur-md"
          style={{ left: miniBarPos.left, top: miniBarPos.top }}
        >
          <button
            type="button"
            title="加粗选中文字 (Ctrl+B)"
            onMouseDown={e => e.preventDefault()}
            onClick={() => textSelection.applyFormat({ bold: !textSelection.isBold })}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
              textSelection.isBold ? 'bg-primary/15 text-primary' : 'text-foreground hover:bg-muted'
            }`}
          >
            <Bold className="size-3.5" />
          </button>

          <button
            type="button"
            title="下划线 (Ctrl+U)"
            onMouseDown={e => e.preventDefault()}
            onClick={() => textSelection.applyFormat({ underline: !textSelection.isUnderline })}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
              textSelection.isUnderline ? 'bg-primary/15 text-primary' : 'text-foreground hover:bg-muted'
            }`}
          >
            <Underline className="size-3.5" />
          </button>

          <div className="relative">
            <button
              type="button"
              title="选中文字变色"
              onMouseDown={e => e.preventDefault()}
              onClick={() => setMiniColorOpen(v => !v)}
              className="flex h-7 items-center gap-1 rounded-md px-1.5 font-bold text-foreground transition-colors hover:bg-muted"
            >
              <span className="flex flex-col items-center leading-none">
                <span className="text-[12px]">A</span>
                <span
                  className="mt-0.5 h-1 w-3.5 rounded-full"
                  style={{
                    backgroundColor:
                      textSelection.color === 'accent1'
                        ? cleanThemeHex(theme.accentPrimary, '#2563EB') // audit-token-ignore: PPT slide theme preview
                        : textSelection.color === 'accent2'
                          ? cleanThemeHex(theme.accentSecondary, '#0EA5E9') // audit-token-ignore: PPT slide theme preview
                          : textSelection.color && textSelection.color.startsWith('#')
                            ? textSelection.color
                            : cleanThemeHex(theme.accentPrimary, '#2563EB'), // audit-token-ignore: PPT slide theme preview
                  }}
                />
              </span>
              <ChevronDown className="size-3 text-muted-foreground" />
            </button>
            {miniColorOpen ? (
              <div
                onMouseDown={e => e.preventDefault()}
                className="absolute top-9 left-0 z-50 flex items-center gap-1.5 rounded-xl border border-border bg-popover p-2 shadow-xl"
              >
                {MINI_TEXT_COLORS.map(sw => {
                  const bg =
                    sw.token === 'accent1'
                      ? cleanThemeHex(theme.accentPrimary, sw.swatchHex || '#2563EB') // audit-token-ignore: PPT slide theme preview
                      : sw.token === 'accent2'
                        ? cleanThemeHex(theme.accentSecondary, sw.swatchHex || '#0EA5E9') // audit-token-ignore: PPT slide theme preview
                        : sw.swatchHex
                  return (
                    <button
                      key={sw.token}
                      type="button"
                      title={sw.label}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => {
                        textSelection.applyFormat({ color: sw.token })
                        setMiniColorOpen(false)
                      }}
                      className="h-5 w-5 rounded-full border border-border transition-transform hover:scale-115"
                      style={{ backgroundColor: bg }}
                    />
                  )
                })}
              </div>
            ) : null}
          </div>

          <span className="mx-0.5 h-4 w-px bg-border" />

          <button
            type="button"
            title="减小字号"
            onMouseDown={e => e.preventDefault()}
            onClick={() => textSelection.applyFormat({ ptDelta: -1 })}
            className="flex h-7 w-6 items-center justify-center rounded-md text-foreground hover:bg-muted"
          >
            <Minus className="size-3" />
          </button>
          <span className="min-w-[34px] text-center font-mono text-[11px] font-semibold text-foreground tabular-nums">
            {Math.round(textSelection.pt)}pt
          </span>
          <button
            type="button"
            title="增大字号"
            onMouseDown={e => e.preventDefault()}
            onClick={() => textSelection.applyFormat({ ptDelta: 1 })}
            className="flex h-7 w-6 items-center justify-center rounded-md text-foreground hover:bg-muted"
          >
            <Plus className="size-3" />
          </button>

          <span className="mx-0.5 h-4 w-px bg-border" />

          <button
            type="button"
            title="清除选中文字局部格式"
            onMouseDown={e => e.preventDefault()}
            onClick={() => textSelection.applyFormat({ clear: true })}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <RemoveFormatting className="size-3.5" />
          </button>
        </div>
      ) : null}
    </>
  )
}
