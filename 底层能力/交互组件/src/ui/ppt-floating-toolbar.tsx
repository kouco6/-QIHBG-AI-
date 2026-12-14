/**
 * Sleek Single-Row Floating Contextual Toolbar & Right-Click Context Menu
 * for the Planning Studio 16:9 Slide Canvas.
 *
 * - Positioned directly above (or below) the selected canvas element — zero fixed top bar
 *   and zero occlusion of the Studio topbar's Theme / Header / Background popover.
 * - Single compact quick-action row: Fill / Frame / Text Color / Font Size / Bold /
 *   Numeric Line-Height / Align / contextual parent "+ 加一卡" or item "删此卡" / Reset.
 * - The 42-icon Vector Library lives in the Right Inspector Panel (opens automatically
 *   whenever any canvas icon is clicked).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  Bold,
  ChevronDown,
  Minus,
  Move,
  PaintBucket,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import type { SlideThemeTokens, SmartBlockSkin } from './ppt-slide-skeleton'

export type SelectionCrumb = {
  key: string
  label: string
}

export type FloatingRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

const BUSINESS_COLORS: { hex: string; name: string }[] = [
  { hex: '#0F172A', name: '深夜黑' },
  { hex: '#334155', name: '石板深灰' },
  { hex: '#64748B', name: '中性灰' },
  { hex: '#F1F5F9', name: '极浅灰' },
  { hex: '#2563EB', name: '商务蓝' },
  { hex: '#0284C7', name: '科技青蓝' },
  { hex: '#0D9488', name: '翡翠青' },
  { hex: '#16A34A', name: '生态绿' },
  { hex: '#5AA326', name: '鲜草绿' },
  { hex: '#D97706', name: '琥珀金' },
  { hex: '#EA580C', name: '活力橙' },
  { hex: '#C00000', name: '政务红' },
  { hex: '#DC2626', name: '警示红' },
  { hex: '#7C3AED', name: '星云紫' },
  { hex: '#FEF2F2', name: '淡红浅底' },
  { hex: '#F0FDF4', name: '淡绿浅底' },
]

const BAR_OPTIONS: { id: 'none' | 'top' | 'left' | 'bottom'; label: string }[] = [
  { id: 'none', label: '无条' },
  { id: 'top', label: '顶条' },
  { id: 'left', label: '左条' },
  { id: 'bottom', label: '底条' },
]

const RADIUS_OPTIONS: { val: number; label: string }[] = [
  { val: 0.25, label: '直角' },
  { val: 0.75, label: '圆角' },
  { val: 1.5, label: '大圆' },
  { val: 3.0, label: '胶囊' },
]

type SubPop = 'fill' | 'text' | 'frame' | null

function cleanHex(c: string | undefined, fallback: string): string {
  const s = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(s) ? `#${s.toUpperCase()}` : fallback
}

export function PptFloatingToolbar({
  anchorRect,
  selectionKey,
  selectedCount = 1,
  skin,
  theme,
  canAddCard = false,
  canDeleteCard = false,
  deleteLabel = '删此卡',
  canDetachFree = false,
  hasReset = false,
  onPatchSkin,
  onAddCard,
  onDeleteCard,
  onDetachFree,
  onResetSkin,
}: {
  anchorRect: FloatingRect | null
  selectionKey: string
  selectedCount?: number
  skin?: SmartBlockSkin | null
  theme: SlideThemeTokens
  canAddCard?: boolean
  canDeleteCard?: boolean
  deleteLabel?: string
  canDetachFree?: boolean
  hasReset?: boolean
  onPatchSkin: (patch: Partial<SmartBlockSkin>) => void
  onAddCard?: () => void
  onDeleteCard?: () => void
  onDetachFree?: () => void
  onResetSkin?: () => void
}) {
  const [openPop, setOpenPop] = useState<SubPop>(null)
  const [lhDraft, setLhDraft] = useState('')
  const [pos, setPos] = useState<{ left: number; top: number; flipSubUp: boolean }>({ left: -9999, top: -9999, flipSubUp: false })
  const barRef = useRef<HTMLDivElement | null>(null)

  const s = skin || {}
  const primaryHex = cleanHex(theme.accentPrimary, '#2563EB')
  const secondaryHex = cleanHex(theme.accentSecondary, '#0EA5E9')
  const darkHex = cleanHex(theme.titleText, '#0F172A')
  const mutedHex = cleanHex(theme.mutedText, '#64748B')
  const softHex = cleanHex(theme.accentSoft, '#EFF6FF')
  const darkBgHex = cleanHex(theme.tableHeaderBg, '#0F172A')
  const cardHex = cleanHex(theme.cardBg, '#FFFFFF')

  const activePt = s.bodyPt ?? 10.5
  const activeLh = s.lineHeight ?? 1.48
  const activeAlign = s.align || 'left'
  const activeBar = s.accentBar?.pos || 'none'
  const activeRadius = s.radiusCqw ?? 0.75
  const activeShadow = s.shadow || 'none'

  const selSig = `${selectionKey}:${selectedCount}`

  useEffect(() => {
    setLhDraft(String(Number(activeLh.toFixed(2))))
  }, [activeLh, selSig])

  useEffect(() => {
    setOpenPop(null)
  }, [selSig])

  useEffect(() => {
    if (!openPop) return
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenPop(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpenPop(null)
      }
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [openPop])

  useLayoutEffect(() => {
    if (!anchorRect || !barRef.current) return
    const bw = barRef.current.offsetWidth || 440
    const bh = barRef.current.offsetHeight || 40
    const vw = window.innerWidth
    const vh = window.innerHeight
    let left = anchorRect.left + anchorRect.width / 2 - bw / 2
    left = Math.max(12, Math.min(vw - bw - 12, left))
    let top = anchorRect.top - bh - 10
    const topbarEl = document.querySelector('.pc-studio-topbar')
    const topSafe = (topbarEl ? topbarEl.getBoundingClientRect().bottom : 120) + 8
    if (top < topSafe) {
      top = Math.min(vh - bh - 16, Math.max(topSafe, anchorRect.bottom + 10))
    }
    setPos({ left, top, flipSubUp: top > vh - 310 })
  }, [anchorRect, selSig, canAddCard, canDeleteCard, hasReset])

  if (!anchorRect || (!selectionKey && selectedCount === 0)) return null

  const resolvePreviewFill = (): string => {
    if (s.gradient) {
      const f = s.gradient.from === 'accent1' ? primaryHex : s.gradient.from === 'soft' ? softHex : s.gradient.from === 'dark' ? darkBgHex : cleanHex(s.gradient.from, softHex)
      const t = s.gradient.to === 'accent2' ? secondaryHex : s.gradient.to === 'card' ? cardHex : s.gradient.to === 'accent1' ? primaryHex : cleanHex(s.gradient.to, cardHex)
      return `linear-gradient(${s.gradient.angle ?? 135}deg, ${f}, ${t})`
    }
    const bg = s.bg || 'card'
    if (bg === 'transparent' || bg === 'none') return 'repeating-conic-gradient(#cbd5e1 0% 25%, #ffffff 0% 50%) 50% / 8px 8px'
    if (bg === 'accent1') return primaryHex
    if (bg === 'accent2') return secondaryHex
    if (bg === 'soft' || bg === 'lt2') return softHex
    if (bg === 'dark' || bg === 'dk2') return darkBgHex
    if (bg === 'card' || bg === 'lt1') return cardHex
    return cleanHex(bg, cardHex)
  }

  const resolvePreviewTextClr = (): string => {
    const tc = s.textColor || 'auto'
    if (tc === 'auto' || tc === 'dk1') return darkHex
    if (tc === 'accent1') return primaryHex
    if (tc === 'accent2') return secondaryHex
    if (tc === 'muted') return mutedHex
    if (tc === 'lt1') return '#FFFFFF'
    return cleanHex(tc, darkHex)
  }

  const commitLineHeight = (raw: string) => {
    const num = parseFloat(raw)
    if (!Number.isFinite(num)) {
      setLhDraft(String(Number(activeLh.toFixed(2))))
      return
    }
    const clamped = Math.max(1.0, Math.min(2.5, Number(num.toFixed(2))))
    setLhDraft(String(clamped))
    onPatchSkin({ lineHeight: clamped })
  }

  const popPosCls = pos.flipSubUp ? 'bottom-[calc(100%+8px)]' : 'top-[calc(100%+8px)]'

  const btnCls = (active: boolean) =>
    `inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap transition ${
      active
        ? 'bg-primary/12 text-primary ring-1 ring-primary/35'
        : 'text-foreground/85 hover:bg-muted'
    }`

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="悬浮格式工具条"
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      className="fixed z-30 flex items-center gap-1 rounded-xl border border-border/90 bg-card/98 px-1.5 py-1 text-xs shadow-2xl backdrop-blur"
      style={{ left: pos.left, top: pos.top }}
    >
      {/* 多选计数徽章（仅 Shift+Click 多选 >1 项时显示） */}
      {selectedCount > 1 ? (
        <>
          <span className="rounded-md bg-purple-100 px-1.5 py-0.5 text-[11px] font-bold text-purple-700 whitespace-nowrap">
            ×{selectedCount}
          </span>
          <span className="h-4 w-px bg-border" />
        </>
      ) : null}

      {/* 1. 填充色 */}
      <div className="relative">
        <button
          type="button"
          aria-label="画框填充颜色"
          className={btnCls(openPop === 'fill')}
          onClick={() => setOpenPop(p => (p === 'fill' ? null : 'fill'))}
        >
          <PaintBucket className="size-3.5 text-muted-foreground" />
          <span className="size-3.5 rounded border border-black/15 shadow-2xs" style={{ background: resolvePreviewFill() }} />
          <span>填充</span>
          <ChevronDown className="size-3 text-muted-foreground" />
        </button>

        {openPop === 'fill' ? (
          <div role="dialog" aria-label="画框填充多色板" className={`absolute left-0 ${popPosCls} z-50 w-[268px] rounded-xl border bg-popover p-3 text-popover-foreground shadow-2xl`}>
            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">主题联动填充（随全稿换色）</div>
            <div className="mb-2.5 grid grid-cols-3 gap-1">
              {([
                { id: 'card', label: '白底', sw: cardHex },
                { id: 'soft', label: '浅底', sw: softHex },
                { id: 'accent1', label: '主色', sw: primaryHex },
                { id: 'accent2', label: '辅色', sw: secondaryHex },
                { id: 'dark', label: '深色', sw: darkBgHex },
                { id: 'transparent', label: '透明', sw: 'repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%) 50% / 8px 8px' },
              ] as const).map(opt => {
                const act = !s.gradient && (s.bg || 'card') === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${act ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                    onClick={() => onPatchSkin({ bg: opt.id, gradient: undefined })}
                  >
                    <span className="size-3 shrink-0 rounded-xs border border-black/15" style={{ background: opt.sw }} />
                    <span>{opt.label}</span>
                  </button>
                )
              })}
            </div>

            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">质感渐变</div>
            <div className="mb-2.5 grid grid-cols-3 gap-1">
              {([
                { label: '浅渐', grad: { from: 'soft', to: 'card', angle: 135 }, bg: `linear-gradient(135deg, ${softHex}, ${cardHex})`, fg: darkHex },
                { label: '主渐', grad: { from: 'accent1', to: 'accent2', angle: 135 }, bg: `linear-gradient(135deg, ${primaryHex}, ${secondaryHex})`, fg: '#FFFFFF' },
                { label: '深渐', grad: { from: 'dark', to: 'accent1', angle: 135 }, bg: `linear-gradient(135deg, ${darkBgHex}, ${primaryHex})`, fg: '#FFFFFF' },
              ] as const).map(opt => (
                <button
                  key={opt.label}
                  type="button"
                  className="h-6 rounded-md border border-black/10 text-[11px] font-bold shadow-2xs transition hover:scale-[1.03]"
                  style={{ background: opt.bg, color: opt.fg }}
                  onClick={() => onPatchSkin({ bg: undefined, gradient: opt.grad })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">常用商务多色填充</div>
            <div className="mb-2.5 grid grid-cols-8 gap-1.5">
              {BUSINESS_COLORS.map(c => {
                const act = !s.gradient && String(s.bg || '').toUpperCase() === c.hex
                return (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.name}
                    aria-label={c.name}
                    className={`size-6 rounded-md border transition hover:scale-110 ${act ? 'ring-2 ring-primary ring-offset-1' : 'border-black/15'}`}
                    style={{ backgroundColor: c.hex }}
                    onClick={() => onPatchSkin({ bg: c.hex, gradient: undefined })}
                  />
                )
              })}
            </div>

            <label className="flex items-center justify-between border-t pt-2 text-[11px]">
              <span className="font-medium text-muted-foreground">自定义任意填充色</span>
              <span className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="自定义填充色取色器"
                  className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0.5"
                  value={String(s.bg || '').startsWith('#') ? cleanHex(s.bg, '#EFF6FF') : primaryHex}
                  onChange={e => onPatchSkin({ bg: e.target.value.toUpperCase(), gradient: undefined })}
                />
                <span className="font-mono text-[10.5px] text-muted-foreground">
                  {String(s.bg || '').startsWith('#') ? String(s.bg).toUpperCase() : '#自定义'}
                </span>
              </span>
            </label>
          </div>
        ) : null}
      </div>

      {/* 2. 边框/圆角/色条 */}
      <div className="relative">
        <button
          type="button"
          aria-label="边框圆角与阴影"
          className={btnCls(openPop === 'frame')}
          onClick={() => setOpenPop(p => (p === 'frame' ? null : 'frame'))}
        >
          <SlidersHorizontal className="size-3.5 text-muted-foreground" />
          <span>外观</span>
          <ChevronDown className="size-3 text-muted-foreground" />
        </button>

        {openPop === 'frame' ? (
          <div role="dialog" aria-label="边框圆角阴影设置" className={`absolute left-0 ${popPosCls} z-50 w-[248px] rounded-xl border bg-popover p-3 text-popover-foreground shadow-2xl`}>
            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">装饰色条</div>
            <div className="mb-2.5 grid grid-cols-4 gap-1">
              {BAR_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  className={`rounded-md border py-1 text-[11px] font-medium ${activeBar === opt.id ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                  onClick={() => onPatchSkin({ accentBar: opt.id === 'none' ? { pos: 'none' } : { pos: opt.id, color: s.accentBar?.color || 'auto', thicknessCqw: 0.42 } })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">画框边框</div>
            <div className="mb-2.5 grid grid-cols-4 gap-1">
              {([
                { label: '无框', patch: { borderColor: 'none', borderWidthPx: 0 } },
                { label: '细灰', patch: { borderColor: 'border', borderWidthPx: 1, borderStyle: 'solid' as const } },
                { label: '主色实', patch: { borderColor: 'accent1', borderWidthPx: 1.5, borderStyle: 'solid' as const } },
                { label: '主色虚', patch: { borderColor: 'accent1', borderWidthPx: 1.5, borderStyle: 'dashed' as const } },
              ]).map(opt => (
                <button
                  key={opt.label}
                  type="button"
                  className="rounded-md border border-border py-1 text-[11px] font-medium hover:border-primary hover:bg-primary/5"
                  onClick={() => onPatchSkin(opt.patch)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">圆角弧度</div>
            <div className="mb-2.5 grid grid-cols-4 gap-1">
              {RADIUS_OPTIONS.map(opt => (
                <button
                  key={opt.label}
                  type="button"
                  className={`rounded-md border py-1 text-[11px] font-medium ${Math.abs(activeRadius - opt.val) < 0.25 ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                  onClick={() => onPatchSkin({ radiusCqw: opt.val })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">卡片投影</div>
            <div className="grid grid-cols-3 gap-1">
              {([['none', '无投影'], ['sm', '轻投影'], ['md', '立体投影']] as const).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`rounded-md border py-1 text-[11px] font-medium ${activeShadow === val ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                  onClick={() => onPatchSkin({ shadow: val })}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* 3. 文字颜色 */}
      <div className="relative">
        <button
          type="button"
          aria-label="文字颜色"
          className={btnCls(openPop === 'text')}
          onClick={() => setOpenPop(p => (p === 'text' ? null : 'text'))}
        >
          <span className="flex flex-col items-center leading-none">
            <span className="text-[12px] font-extrabold">A</span>
            <span className="mt-0.5 h-[3px] w-3.5 rounded-full" style={{ backgroundColor: resolvePreviewTextClr() }} />
          </span>
          <ChevronDown className="size-3 text-muted-foreground" />
        </button>

        {openPop === 'text' ? (
          <div role="dialog" aria-label="文字多色板" className={`absolute left-0 ${popPosCls} z-50 w-[260px] rounded-xl border bg-popover p-3 text-popover-foreground shadow-2xl`}>
            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">主题文字色</div>
            <div className="mb-2.5 grid grid-cols-3 gap-1">
              {([
                { id: 'auto', label: '默认黑', sw: darkHex },
                { id: 'accent1', label: '主题主色', sw: primaryHex },
                { id: 'accent2', label: '主题辅色', sw: secondaryHex },
                { id: 'muted', label: '柔和浅灰', sw: mutedHex },
                { id: 'lt1', label: '纯白', sw: '#FFFFFF' },
              ] as const).map(opt => {
                const act = (s.textColor || 'auto') === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${act ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}
                    onClick={() => onPatchSkin({ textColor: opt.id })}
                  >
                    <span className="size-3 shrink-0 rounded-full border border-black/15" style={{ backgroundColor: opt.sw }} />
                    <span>{opt.label}</span>
                  </button>
                )
              })}
            </div>

            <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">常用多色文字</div>
            <div className="mb-2.5 grid grid-cols-8 gap-1.5">
              {BUSINESS_COLORS.map(c => {
                const act = String(s.textColor || '').toUpperCase() === c.hex
                return (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.name}
                    aria-label={c.name}
                    className={`size-6 rounded-full border transition hover:scale-110 ${act ? 'ring-2 ring-primary ring-offset-1' : 'border-black/15'}`}
                    style={{ backgroundColor: c.hex }}
                    onClick={() => onPatchSkin({ textColor: c.hex })}
                  />
                )
              })}
            </div>

            <label className="flex items-center justify-between border-t pt-2 text-[11px]">
              <span className="font-medium text-muted-foreground">自定义任意字色</span>
              <span className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="自定义文字色取色器"
                  className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0.5"
                  value={resolvePreviewTextClr()}
                  onChange={e => onPatchSkin({ textColor: e.target.value.toUpperCase() })}
                />
                <span className="font-mono text-[10.5px] text-muted-foreground">{resolvePreviewTextClr()}</span>
              </span>
            </label>
          </div>
        ) : null}
      </div>

      <span className="h-4 w-px bg-border" />

      {/* 4. 字号 - / pt / + (9~96pt) */}
      <div className="flex items-center rounded-md border bg-muted/40 p-0.5">
        <button
          type="button"
          aria-label="减小字号"
          disabled={activePt <= 9}
          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-30"
          onClick={() => {
            const step = activePt > 40 ? 4 : activePt > 20 ? 2 : 0.5
            onPatchSkin({ bodyPt: Math.max(9, Number((activePt - step).toFixed(1))) })
          }}
        >
          <Minus className="size-3" />
        </button>
        <span className="min-w-[38px] text-center font-mono text-[11px] font-semibold tabular-nums">
          {activePt}pt
        </span>
        <button
          type="button"
          aria-label="增大字号"
          disabled={activePt >= 96}
          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-30"
          onClick={() => {
            const step = activePt >= 40 ? 4 : activePt >= 20 ? 2 : 0.5
            onPatchSkin({ bodyPt: Math.min(96, Number((activePt + step).toFixed(1))) })
          }}
        >
          <Plus className="size-3" />
        </button>
      </div>

      {/* 5. 加粗 */}
      <button
        type="button"
        aria-label="文字加粗"
        className={btnCls(Boolean(s.bold))}
        onClick={() => onPatchSkin({ bold: !s.bold })}
      >
        <Bold className="size-3.5" />
      </button>

      {/* 6. 行高直接填数值（隐藏原生上下箭头，确保 1.72 完整可见） */}
      <label className="flex items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground whitespace-nowrap">
        <span>行高</span>
        <input
          type="number"
          aria-label="行高数值"
          min={1.0}
          max={2.5}
          step={0.05}
          value={lhDraft}
          onChange={e => setLhDraft(e.target.value)}
          onBlur={e => commitLineHeight(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commitLineHeight(lhDraft)
              ;(e.target as HTMLInputElement).blur()
            }
          }}
          className="h-5 w-[50px] rounded bg-background px-1 text-center font-mono text-[11px] font-semibold text-foreground outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </label>

      {/* 7. 对齐 */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          aria-label="左对齐"
          className={btnCls(activeAlign === 'left')}
          onClick={() => onPatchSkin({ align: 'left' })}
        >
          <AlignLeft className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label="居中对齐"
          className={btnCls(activeAlign === 'center')}
          onClick={() => onPatchSkin({ align: 'center' })}
        >
          <AlignCenter className="size-3.5" />
        </button>
      </div>

      {/* 8. 上下文快捷操作：加一卡 / 转为自由 / 删除 / 重置 */}
      {(canAddCard && onAddCard) || (canDetachFree && onDetachFree) || (canDeleteCard && onDeleteCard) || (hasReset && onResetSkin) ? (
        <>
          <span className="h-4 w-px bg-border" />
          {canAddCard && onAddCard ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-0.5 rounded-md bg-emerald-50 px-2 text-[11.5px] font-semibold text-emerald-700 whitespace-nowrap hover:bg-emerald-100"
              title="新增一张卡片（同排自动适配宽度）"
              onClick={onAddCard}
            >
              <Plus className="size-3.5" />
              加一卡
            </button>
          ) : null}
          {canDetachFree && onDetachFree ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-primary/10 px-2 text-[11.5px] font-semibold text-primary whitespace-nowrap hover:bg-primary/18"
              title="脱离弹性布局，转为可拖到画布任意位置的自由文本框"
              onClick={onDetachFree}
            >
              <Move className="size-3" />
              转为自由
            </button>
          ) : null}
          {canDeleteCard && onDeleteCard ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-0.5 rounded-md bg-red-50 px-2 text-[11.5px] font-semibold text-red-600 whitespace-nowrap hover:bg-red-100"
              title={deleteLabel === '删除' ? '删除当前自由元素' : '删除此卡（其余卡片立即等宽拉伸）'}
              onClick={onDeleteCard}
            >
              <Trash2 className="size-3.5" />
              {deleteLabel}
            </button>
          ) : null}
          {hasReset && onResetSkin ? (
            <button
              type="button"
              aria-label="恢复默认样式"
              title="恢复默认样式"
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={onResetSkin}
            >
              <RotateCcw className="size-3.5" />
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export function PptContextMenu({
  menu,
  canSelectParent,
  canAddCard,
  canDeleteCard,
  deleteLabel = '删除当前卡片',
  canDetachFree = false,
  isFreeItem = false,
  hasReset,
  onSelectParent,
  onAddCard,
  onDeleteCard,
  onDetachFree,
  onBringFront,
  onSendBack,
  onDuplicateFree,
  onResetSkin,
  onClose,
}: {
  menu: { x: number; y: number } | null
  canSelectParent: boolean
  canAddCard: boolean
  canDeleteCard: boolean
  deleteLabel?: string
  canDetachFree?: boolean
  isFreeItem?: boolean
  hasReset: boolean
  onSelectParent: () => void
  onAddCard: () => void
  onDeleteCard: () => void
  onDetachFree?: () => void
  onBringFront?: () => void
  onSendBack?: () => void
  onDuplicateFree?: () => void
  onResetSkin: () => void
  onClose: () => void
}) {
  useEffect(() => {
    if (!menu) return
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, onClose])

  if (!menu) return null

  const left = Math.max(8, Math.min(window.innerWidth - 208, menu.x))
  const top = Math.max(8, Math.min(window.innerHeight - 250, menu.y))

  return (
    <div
      role="menu"
      aria-label="元素右键菜单"
      onMouseDown={e => e.stopPropagation()}
      className="fixed z-50 w-52 rounded-xl border border-border bg-popover p-1.5 text-xs text-popover-foreground shadow-2xl"
      style={{ left, top }}
    >
      {canSelectParent ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
          onClick={() => { onSelectParent(); onClose() }}
        >
          <span>选中上一级容器</span>
          <span className="text-[10px] text-muted-foreground">Esc</span>
        </button>
      ) : null}
      {canDetachFree && onDetachFree ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-primary hover:bg-primary/10"
          onClick={() => { onDetachFree(); onClose() }}
        >
          <span>转为自由浮动（任意拖位）</span>
        </button>
      ) : null}
      {isFreeItem && onBringFront ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
          onClick={() => { onBringFront(); onClose() }}
        >
          <span>置于顶层</span>
        </button>
      ) : null}
      {isFreeItem && onSendBack ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
          onClick={() => { onSendBack(); onClose() }}
        >
          <span>置于底层</span>
        </button>
      ) : null}
      {isFreeItem && onDuplicateFree ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
          onClick={() => { onDuplicateFree(); onClose() }}
        >
          <span>复制一份</span>
        </button>
      ) : null}
      {canAddCard ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
          onClick={() => { onAddCard(); onClose() }}
        >
          <span>+ 新增一张卡片</span>
        </button>
      ) : null}
      {hasReset ? (
        <button
          type="button"
          role="menuitem"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-muted"
          onClick={() => { onResetSkin(); onClose() }}
        >
          <span>恢复默认样式</span>
        </button>
      ) : null}
      {canDeleteCard ? (
        <>
          <div className="my-1 border-t border-border/60" />
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-destructive hover:bg-destructive/10"
            onClick={() => { onDeleteCard(); onClose() }}
          >
            <span>{deleteLabel}</span>
          </button>
        </>
      ) : null}
    </div>
  )
}
