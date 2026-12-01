/**
 * Studio Top Formatting Bar (企划工作室顶部格式栏 — 单行 42px + 点开式多色板与 42 矢量图标库).
 *
 * Supports 3-level selection targeting:
 *  - Whole block (`b_id`)
 *  - Single card / item (`item:<blockId>:<idx>`) with 1-click 「同步同组」
 *  - Sub-element (`sub:<blockId>:<idx>:<title|desc|metric|badge|icon>`)
 *
 * Rich controls:
 *  1. 填充色 ▾: 6 theme-linked colors + 3 gradients + 16 business colors + native custom #hex color picker
 *  2. 外观 ▾: accentBar (无/顶/左/底), border (无/细灰/主色实/主色虚), radius (直角/圆角/大圆/胶囊), shadow (无/轻/立体)
 *  3. 文字排版: 字号 (-/pt/+ >= 9pt), 加粗 B, 字色 A ▾ (theme + 16 business + custom #hex), 行高直接填写数值 (1.0~2.5), 对齐
 *  4. 矢量图标 ▾: complete 42 BUSINESS_ICONS library with search & live theme color preview
 *  5. 撤销 / 重做 / 同步同组 / 重置
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  Bold,
  ChevronDown,
  CopyCheck,
  Minus,
  PaintBucket,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Shapes,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react'
import { BUSINESS_ICONS } from './ppt-business-icons'
import type { SlideThemeTokens, SmartBlockSkin } from './ppt-slide-skeleton'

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

type PopoverKind = 'fill' | 'text' | 'frame' | 'icon' | null

function cleanHex(c: string | undefined, fallback: string): string {
  const s = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(s) ? `#${s.toUpperCase()}` : fallback
}

export function PptFormatBar({
  selectedLabel,
  skin,
  theme,
  disabled = false,
  canUndo = false,
  canRedo = false,
  showIconPicker = false,
  currentIconId,
  iconOpenTick = 0,
  canSyncGroup = false,
  onSelectParent,
  onPatchSkin,
  onSelectIcon,
  onSyncGroup,
  onResetSkin,
  onUndo,
  onRedo,
}: {
  selectedLabel?: string
  skin?: SmartBlockSkin | null
  theme: SlideThemeTokens
  disabled?: boolean
  canUndo?: boolean
  canRedo?: boolean
  showIconPicker?: boolean
  currentIconId?: string
  iconOpenTick?: number
  canSyncGroup?: boolean
  onSelectParent?: () => void
  onPatchSkin: (patch: Partial<SmartBlockSkin>) => void
  onSelectIcon?: (iconId: string) => void
  onSyncGroup?: () => void
  onResetSkin?: () => void
  onUndo?: () => void
  onRedo?: () => void
}) {
  const [openPop, setOpenPop] = useState<PopoverKind>(null)
  const [iconQuery, setIconQuery] = useState('')
  const [lhDraft, setLhDraft] = useState('')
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

  useEffect(() => {
    setLhDraft(String(Number(activeLh.toFixed(2))))
  }, [activeLh, selectedLabel])

  // Auto-open 42 vector icon picker when user clicks directly on an icon in the slide
  useEffect(() => {
    if (iconOpenTick > 0 && showIconPicker && !disabled) {
      setOpenPop('icon')
    }
  }, [iconOpenTick, showIconPicker, disabled])

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!openPop) return
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenPop(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPop(null)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openPop])

  const filteredIcons = useMemo(() => {
    const q = iconQuery.trim().toLowerCase()
    if (!q) return BUSINESS_ICONS
    return BUSINESS_ICONS.filter(ic => `${ic.label} ${ic.id} ${ic.category}`.toLowerCase().includes(q))
  }, [iconQuery])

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
      aria-label="顶部格式工具栏"
      className="relative z-20 flex h-[42px] shrink-0 items-center gap-1.5 border-b bg-card/95 px-2.5 text-xs"
    >
      {/* 撤销 / 重做 */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
          disabled={!canUndo || !onUndo}
          title="撤销 (Cmd/Ctrl+Z)"
          aria-label="撤销"
          onClick={onUndo}
        >
          <Undo2 className="size-3.5" />
        </button>
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
          disabled={!canRedo || !onRedo}
          title="重做 (Cmd/Ctrl+Shift+Z)"
          aria-label="重做"
          onClick={onRedo}
        >
          <Redo2 className="size-3.5" />
        </button>
      </div>

      <span className="h-4 w-px shrink-0 bg-border" />

      {disabled ? (
        <span className="truncate text-[11.5px] text-muted-foreground">
          单击选中任意卡片、标题、小胶囊或图标即可在顶部调色/改字号/填行高/换矢量图标 · 双击文字直接打字
        </span>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {/* 当前选中层级标识 + 返回上层 */}
          {selectedLabel ? (
            <div className="flex shrink-0 items-center gap-1">
              <span className="max-w-[140px] truncate rounded bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary" title={selectedLabel}>
                {selectedLabel}
              </span>
              {onSelectParent ? (
                <button
                  type="button"
                  className="rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="切到外层整组区块"
                  onClick={onSelectParent}
                >
                  选整组
                </button>
              ) : null}
            </div>
          ) : null}

          <span className="h-4 w-px shrink-0 bg-border" />

          {/* 1. 填充颜色（多色板 + 渐变 + 自定义 #hex） */}
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="画框填充颜色"
              className={btnCls(openPop === 'fill')}
              onClick={() => setOpenPop(cur => (cur === 'fill' ? null : 'fill'))}
            >
              <PaintBucket className="size-3.5 text-muted-foreground" />
              <span className="size-3.5 rounded-xs border border-black/15" style={{ background: resolvePreviewFill() }} />
              <span>填充</span>
              <ChevronDown className="size-3 opacity-60" />
            </button>
            {openPop === 'fill' ? (
              <div
                role="dialog"
                aria-label="画框填充色板"
                className="absolute top-full left-0 z-50 mt-1.5 w-[276px] rounded-xl border bg-card p-3 shadow-xl"
              >
                <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">主题联动填充（随全稿换色）</div>
                <div className="mb-2.5 grid grid-cols-3 gap-1">
                  {([
                    ['card', '白底', cardHex],
                    ['soft', '浅底', softHex],
                    ['accent1', '主色', primaryHex],
                    ['accent2', '辅色', secondaryHex],
                    ['dark', '深色', darkBgHex],
                    ['transparent', '透明', 'repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%) 50%/8px 8px'],
                  ] as const).map(([id, lbl, sw]) => (
                    <button
                      key={id}
                      type="button"
                      className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${(s.bg || 'card') === id && !s.gradient ? 'border-primary bg-primary/8 font-semibold text-primary' : 'border-border hover:bg-muted'}`}
                      onClick={() => { onPatchSkin({ gradient: undefined, bg: id }); setOpenPop(null) }}
                    >
                      <span className="size-3 shrink-0 rounded-xs border border-black/15" style={{ background: sw }} />
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">质感渐变</div>
                <div className="mb-2.5 grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    className="rounded-md border px-2 py-1 text-[11px] hover:border-primary"
                    style={{ background: `linear-gradient(135deg, ${softHex}, ${cardHex})` }}
                    onClick={() => { onPatchSkin({ bg: undefined, gradient: { from: 'soft', to: 'card', angle: 135 } }); setOpenPop(null) }}
                  >
                    浅渐
                  </button>
                  <button
                    type="button"
                    className="rounded-md border px-2 py-1 text-[11px] font-semibold text-white hover:opacity-95"
                    style={{ background: `linear-gradient(135deg, ${primaryHex}, ${secondaryHex})` }}
                    onClick={() => { onPatchSkin({ bg: undefined, gradient: { from: 'accent1', to: 'accent2', angle: 135 } }); setOpenPop(null) }}
                  >
                    主渐
                  </button>
                  <button
                    type="button"
                    className="rounded-md border px-2 py-1 text-[11px] font-semibold text-white hover:opacity-95"
                    style={{ background: `linear-gradient(135deg, ${darkBgHex}, ${primaryHex})` }}
                    onClick={() => { onPatchSkin({ bg: undefined, gradient: { from: 'dark', to: 'accent1', angle: 135 } }); setOpenPop(null) }}
                  >
                    深渐
                  </button>
                </div>

                <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">常用商务多色填充</div>
                <div className="mb-2.5 grid grid-cols-8 gap-1.5">
                  {BUSINESS_COLORS.map(c => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.name}
                      aria-label={`填充色 ${c.name}`}
                      className={`size-6 rounded-md border border-black/15 transition hover:scale-110 ${s.bg?.toUpperCase() === c.hex ? 'ring-2 ring-primary ring-offset-1' : ''}`}
                      style={{ backgroundColor: c.hex }}
                      onClick={() => { onPatchSkin({ gradient: undefined, bg: c.hex }); setOpenPop(null) }}
                    />
                  ))}
                </div>

                <label className="flex items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
                  <span>自定义任意填充色</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label="自定义填充色取色器"
                      className="h-6 w-8 cursor-pointer rounded border bg-transparent p-0"
                      value={cleanHex(s.bg, primaryHex)}
                      onChange={e => onPatchSkin({ gradient: undefined, bg: e.target.value.toUpperCase() })}
                    />
                    <span className="font-mono text-[10.5px]">{cleanHex(s.bg, cardHex)}</span>
                  </div>
                </label>
              </div>
            ) : null}
          </div>

          {/* 2. 外观（边框 / 装饰色条 / 圆角 / 投影） */}
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="边框圆角与投影"
              className={btnCls(openPop === 'frame')}
              onClick={() => setOpenPop(cur => (cur === 'frame' ? null : 'frame'))}
            >
              <SlidersHorizontal className="size-3.5 text-muted-foreground" />
              <span>边框/圆角</span>
              <ChevronDown className="size-3 opacity-60" />
            </button>
            {openPop === 'frame' ? (
              <div
                role="dialog"
                aria-label="边框圆角与阴影设置"
                className="absolute top-full left-0 z-50 mt-1.5 flex w-[260px] flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-xl"
              >
                <div>
                  <div className="mb-1 text-[11px] font-bold text-muted-foreground">边框线型</div>
                  <div className="grid grid-cols-4 gap-1">
                    {([
                      ['none', '无框', { borderColor: 'none', borderWidthPx: 0 }],
                      ['border', '细灰框', { borderColor: 'border', borderWidthPx: 1, borderStyle: 'solid' as const }],
                      ['accent-solid', '主实线', { borderColor: 'accent1', borderWidthPx: 1.5, borderStyle: 'solid' as const }],
                      ['accent-dash', '主虚线', { borderColor: 'accent1', borderWidthPx: 1.5, borderStyle: 'dashed' as const }],
                    ] as const).map(([k, lbl, patch]) => (
                      <button
                        key={k}
                        type="button"
                        className="rounded border px-1.5 py-1 text-[11px] hover:border-primary hover:bg-primary/5"
                        onClick={() => onPatchSkin(patch)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-bold text-muted-foreground">装饰色条</div>
                  <div className="grid grid-cols-4 gap-1">
                    {BAR_OPTIONS.map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`rounded border px-1.5 py-1 text-[11px] ${activeBar === opt.id ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-muted'}`}
                        onClick={() => onPatchSkin({ accentBar: { pos: opt.id, color: 'auto', thicknessCqw: 0.4 } })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-bold text-muted-foreground">圆角</div>
                  <div className="grid grid-cols-4 gap-1">
                    {RADIUS_OPTIONS.map(opt => (
                      <button
                        key={opt.label}
                        type="button"
                        className={`rounded border px-1.5 py-1 text-[11px] ${Math.abs(activeRadius - opt.val) < 0.25 ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-muted'}`}
                        onClick={() => onPatchSkin({ radiusCqw: opt.val })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-bold text-muted-foreground">卡片投影</div>
                  <div className="grid grid-cols-3 gap-1">
                    {([['none', '无投影'], ['sm', '轻投影'], ['md', '立体投影']] as const).map(([sv, lbl]) => (
                      <button
                        key={sv}
                        type="button"
                        className={`rounded border px-1.5 py-1 text-[11px] ${activeShadow === sv ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-muted'}`}
                        onClick={() => onPatchSkin({ shadow: sv })}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <span className="h-4 w-px shrink-0 bg-border" />

          {/* 3. 字号 (- / pt / + >= 9pt) */}
          <div className="flex shrink-0 items-center rounded-md border bg-background" aria-label="文字大小">
            <button
              type="button"
              aria-label="减小字号"
              className="inline-flex h-6 w-5 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
              disabled={activePt <= 9}
              onClick={() => {
                const nextBody = Math.max(9, Number((activePt - 0.5).toFixed(1)))
                onPatchSkin({ bodyPt: nextBody, titlePt: Number((nextBody + 2).toFixed(1)) })
              }}
            >
              <Minus className="size-3" />
            </button>
            <span className="min-w-[38px] text-center text-[11px] font-semibold tabular-nums">
              {activePt.toFixed(activePt % 1 === 0 ? 0 : 1)}pt
            </span>
            <button
              type="button"
              aria-label="增大字号"
              className="inline-flex h-6 w-5 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
              disabled={activePt >= 24}
              onClick={() => {
                const nextBody = Math.min(24, Number((activePt + 0.5).toFixed(1)))
                onPatchSkin({ bodyPt: nextBody, titlePt: Number((nextBody + 2).toFixed(1)) })
              }}
            >
              <Plus className="size-3" />
            </button>
          </div>

          {/* 4. 加粗 B */}
          <button
            type="button"
            aria-label="文字加粗"
            title="切换加粗"
            className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md transition ${s.bold ? 'bg-primary/15 text-primary ring-1 ring-primary/35' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
            onClick={() => onPatchSkin({ bold: !s.bold })}
          >
            <Bold className="size-3.5" />
          </button>

          {/* 5. 文字多颜色选择 A ▾ */}
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="文字颜色"
              className={btnCls(openPop === 'text')}
              onClick={() => setOpenPop(cur => (cur === 'text' ? null : 'text'))}
            >
              <span className="flex flex-col items-center leading-none">
                <span className="text-[12px] font-extrabold">A</span>
                <span className="mt-0.5 h-[3px] w-3.5 rounded-full border border-black/10" style={{ backgroundColor: resolvePreviewTextClr() }} />
              </span>
              <ChevronDown className="size-3 opacity-60" />
            </button>
            {openPop === 'text' ? (
              <div
                role="dialog"
                aria-label="文字颜色色板"
                className="absolute top-full left-0 z-50 mt-1.5 w-[264px] rounded-xl border bg-card p-3 shadow-xl"
              >
                <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">主题联动字色</div>
                <div className="mb-2.5 grid grid-cols-3 gap-1">
                  {([
                    ['auto', '自动', darkHex],
                    ['dk1', '深色正文', darkHex],
                    ['accent1', '主题主色', primaryHex],
                    ['accent2', '主题辅色', secondaryHex],
                    ['muted', '弱化灰', mutedHex],
                    ['lt1', '纯白字', '#FFFFFF'],
                  ] as const).map(([cid, lbl, sw]) => (
                    <button
                      key={cid}
                      type="button"
                      className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${(s.textColor || 'auto') === cid ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-muted'}`}
                      onClick={() => { onPatchSkin({ textColor: cid }); setOpenPop(null) }}
                    >
                      <span className="size-3 shrink-0 rounded-full border border-black/20" style={{ backgroundColor: sw }} />
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">常用多色文字</div>
                <div className="mb-2.5 grid grid-cols-8 gap-1.5">
                  {BUSINESS_COLORS.map(c => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.name}
                      aria-label={`文字色 ${c.name}`}
                      className={`size-6 rounded-full border border-black/15 transition hover:scale-110 ${s.textColor?.toUpperCase() === c.hex ? 'ring-2 ring-primary ring-offset-1' : ''}`}
                      style={{ backgroundColor: c.hex }}
                      onClick={() => { onPatchSkin({ textColor: c.hex }); setOpenPop(null) }}
                    />
                  ))}
                </div>
                <label className="flex items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
                  <span>自定义文字颜色</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label="自定义文字取色器"
                      className="h-6 w-8 cursor-pointer rounded border bg-transparent p-0"
                      value={resolvePreviewTextClr()}
                      onChange={e => onPatchSkin({ textColor: e.target.value.toUpperCase() })}
                    />
                    <span className="font-mono text-[10.5px]">{resolvePreviewTextClr()}</span>
                  </div>
                </label>
              </div>
            ) : null}
          </div>

          {/* 6. 行高直接填写数值 */}
          <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" title="直接填写行高倍数（1.0 ~ 2.5）">
            <span>行高</span>
            <input
              type="number"
              aria-label="行高数值"
              min={1.0}
              max={2.5}
              step={0.05}
              className="h-6 w-[54px] rounded border border-input bg-background px-1.5 text-center text-[11px] font-semibold text-foreground tabular-nums focus:border-primary focus:outline-none"
              value={lhDraft}
              onChange={e => {
                setLhDraft(e.target.value)
                const n = parseFloat(e.target.value)
                if (Number.isFinite(n) && n >= 1.0 && n <= 2.5) {
                  onPatchSkin({ lineHeight: Number(n.toFixed(2)) })
                }
              }}
              onBlur={e => commitLineHeight(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') commitLineHeight((e.target as HTMLInputElement).value)
              }}
            />
          </label>

          {/* 7. 水平对齐 */}
          <div className="flex shrink-0 items-center gap-0.5" aria-label="水平对齐">
            <button
              type="button"
              aria-label="左对齐"
              title="左对齐"
              className={`inline-flex size-6 items-center justify-center rounded ${activeAlign === 'left' ? 'bg-primary/12 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
              onClick={() => onPatchSkin({ align: 'left' })}
            >
              <AlignLeft className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="居中对齐"
              title="居中对齐"
              className={`inline-flex size-6 items-center justify-center rounded ${activeAlign === 'center' ? 'bg-primary/12 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
              onClick={() => onPatchSkin({ align: 'center' })}
            >
              <AlignCenter className="size-3.5" />
            </button>
          </div>

          {/* 8. 42 套矢量图标库一键替换 */}
          {showIconPicker && onSelectIcon ? (
            <>
              <span className="h-4 w-px shrink-0 bg-border" />
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-label="替换矢量图标"
                  className={btnCls(openPop === 'icon')}
                  onClick={() => setOpenPop(cur => (cur === 'icon' ? null : 'icon'))}
                >
                  <Shapes className="size-3.5 text-primary" />
                  <span>换图标</span>
                  <ChevronDown className="size-3 opacity-60" />
                </button>
                {openPop === 'icon' ? (
                  <div
                    role="dialog"
                    aria-label="42 套企划矢量图标库"
                    className="absolute top-full right-0 z-50 mt-1.5 w-[336px] rounded-xl border bg-card p-3 shadow-xl"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold">企划矢量图标库（{BUSINESS_ICONS.length} 套 · 自动跟色）</span>
                      <button
                        type="button"
                        className="text-[11px] text-muted-foreground hover:text-destructive"
                        onClick={() => { onSelectIcon(''); setOpenPop(null) }}
                      >
                        清除图标
                      </button>
                    </div>
                    <div className="relative mb-2">
                      <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <input
                        type="text"
                        placeholder="搜索图标（如：安全、火箭、图表、团队）…"
                        className="h-7 w-full rounded-md border bg-background pr-2 pl-7 text-xs outline-none focus:border-primary"
                        value={iconQuery}
                        onChange={e => setIconQuery(e.target.value)}
                      />
                    </div>
                    <div className="grid max-h-[220px] grid-cols-7 gap-1 overflow-y-auto p-0.5">
                      {filteredIcons.map(ic => {
                        const isCur = currentIconId === ic.id
                        return (
                          <button
                            key={ic.id}
                            type="button"
                            title={`${ic.label}（${ic.category}）`}
                            aria-label={`选择图标 ${ic.label}`}
                            className={`flex flex-col items-center justify-center rounded-lg border p-1.5 transition hover:border-primary hover:bg-primary/8 ${isCur ? 'border-primary bg-primary/12 ring-1 ring-primary/40' : 'border-transparent bg-muted/35'}`}
                            onClick={() => { onSelectIcon(ic.id); setOpenPop(null) }}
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
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}

          {/* 9. 同步同组 & 重置 */}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {canSyncGroup && onSyncGroup ? (
              <button
                type="button"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-primary/30 bg-primary/8 px-2 text-[11px] font-semibold text-primary hover:bg-primary/15"
                title="将当前选中卡片的样式同步应用到同组所有卡片"
                onClick={onSyncGroup}
              >
                <CopyCheck className="size-3.5" />
                同步同组
              </button>
            ) : null}
            {onResetSkin ? (
              <button
                type="button"
                className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                title="恢复当前选中项的默认外观"
                onClick={onResetSkin}
              >
                <RotateCcw className="size-3" />
                重置
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}
