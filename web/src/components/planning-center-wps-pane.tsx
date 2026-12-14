import { Button } from '@capability-ui/button'
/**
 * Authentic WPS Office Presentation Right Task Pane + Far-Right 52px Vertical Icon Rail.
 *
 * Structure (matching Stitch v4 screen aa6f7886a4494488aa079a611b51c2bf):
 *  - Far-right slim 52px icon rail: top collapse toggle ("—") + stacked "属性" / "版面" / "内容"
 *  - Collapsible 296px Task Pane:
 *    1) 「对象属性」: Tier-1 segmented switcher ("形状选项" | "文本选项")
 *       -> Tier-2 underline sub-tabs ("填充与线条" | "效果" | "大小与属性" OR "字体与样式" | "段落与对齐")
 *       -> Collapsible "▾" accordions (zero cramming, generous whitespace)
 *    2) 「版面主题」: Layout picker + deck theme/header/background quick controls
 *    3) 「内容编辑」: Page structured content fields (2-way synced with canvas & V4 whitepaper editor)
 */
import { useEffect, useState, type ReactNode } from 'react'
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Bold,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Group,
  LayoutGrid,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Underline,
  Ungroup,
  X,
} from 'lucide-react'
import type { CanvasTextSelectionState, SlideThemeTokens, SmartBlockSkin } from '@capability-ui/ppt-slide-skeleton'
import type {
  GeometryPatch,
  StageBoxRect,
  WpsAlignOp,
  WpsAlignScope,
  WpsDistributeAxis,
  WpsMatchSizeMode,
} from '@/lib/planning-center-wps-geometry'

export type WpsPaneModule = 'object' | 'layout' | 'content'
type ShapeSubTab = 'fill' | 'effect' | 'size'
type TextSubTab = 'font' | 'paragraph'

const FILL_SWATCHES: { token: string; label: string; hex: string }[] = [
  { token: 'card', label: '纯白卡片', hex: '#FFFFFF' }, // audit-token-ignore: PPT slide fill swatch
  { token: 'soft', label: '浅蓝柔底', hex: '#EFF6FF' }, // audit-token-ignore: PPT slide fill swatch
  { token: 'accent1', label: '主题主色', hex: '#2563EB' }, // audit-token-ignore: PPT slide fill swatch
  { token: 'accent2', label: '主题辅色', hex: '#0EA5E9' }, // audit-token-ignore: PPT slide fill swatch
  { token: 'dark', label: '深蓝商务', hex: '#0F172A' }, // audit-token-ignore: PPT slide fill swatch
  { token: '#F1F5F9', label: '极浅灰', hex: '#F1F5F9' }, // audit-token-ignore: PPT slide fill swatch
  { token: '#FEF2F2', label: '浅红警示底', hex: '#FEF2F2' }, // audit-token-ignore: PPT slide fill swatch
  { token: '#F0FDF4', label: '浅绿生态底', hex: '#F0FDF4' }, // audit-token-ignore: PPT slide fill swatch
]

const TEXT_SWATCHES: { token: string; label: string; hex: string }[] = [
  { token: 'dk1', label: '正文深色', hex: '#0F172A' }, // audit-token-ignore: PPT slide text swatch
  { token: 'muted', label: '次级说明灰', hex: '#64748B' }, // audit-token-ignore: PPT slide text swatch
  { token: 'accent1', label: '主题主色', hex: '#2563EB' }, // audit-token-ignore: PPT slide text swatch
  { token: 'accent2', label: '主题辅色', hex: '#0EA5E9' }, // audit-token-ignore: PPT slide text swatch
  { token: '#DC2626', label: '警示红', hex: '#DC2626' }, // audit-token-ignore: PPT slide text swatch
  { token: '#D97706', label: '琥珀金', hex: '#D97706' }, // audit-token-ignore: PPT slide text swatch
  { token: '#16A34A', label: '生态绿', hex: '#16A34A' }, // audit-token-ignore: PPT slide text swatch
  { token: '#7C3AED', label: '星云紫', hex: '#7C3AED' }, // audit-token-ignore: PPT slide text swatch
  { token: 'lt1', label: '纯白反字', hex: '#FFFFFF' }, // audit-token-ignore: PPT slide text swatch
]

function cleanHex(c: string | undefined, fallback: string): string {
  const s = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(s) ? `#${s}` : fallback
}

function AccordionGroup({
  title,
  defaultOpen = true,
  children,
}: {
  title: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="border-b border-border/60 py-3 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center gap-1.5 text-left text-[12px] font-semibold text-foreground transition-colors hover:text-primary"
      >
        {open ? <ChevronDown className="size-3.5 text-muted-foreground" /> : <ChevronRight className="size-3.5 text-muted-foreground" />}
        <span>{title}</span>
      </button>
      {open ? <div className="mt-3 flex flex-col gap-3">{children}</div> : null}
    </div>
  )
}

export function PlanningCenterWpsPane({
  activeModule,
  open,
  onSelectModule,
  onToggleOpen,
  theme,
  selectedCount,
  selectedLabel,
  activeGroupId,
  selectedRect,
  skin,
  textSelection,
  alignScope,
  disabled = false,
  onChangeAlignScope,
  onPatchSkin,
  onResetSkin,
  onResetPosition,
  onCropImage,
  onApplyGeometry,
  onAlign,
  onDistribute,
  onMatchSize,
  onGroup,
  onUngroup,
  onDuplicate,
  onBringFront,
  onSendBack,
  layoutPaneContent,
  contentPaneContent,
}: {
  activeModule: WpsPaneModule
  open: boolean
  onSelectModule: (mod: WpsPaneModule) => void
  onToggleOpen: (next?: boolean) => void
  theme: SlideThemeTokens
  selectedCount: number
  selectedLabel: string
  activeGroupId: string | null
  selectedRect: StageBoxRect | null
  skin?: SmartBlockSkin | null
  textSelection: CanvasTextSelectionState | null
  alignScope: WpsAlignScope
  disabled?: boolean
  onChangeAlignScope: (scope: WpsAlignScope) => void
  onPatchSkin: (patch: Partial<SmartBlockSkin>) => void
  onResetSkin: () => void
  onResetPosition: () => void
  onCropImage?: () => void
  onApplyGeometry: (patch: GeometryPatch) => void
  onAlign: (op: WpsAlignOp) => void
  onDistribute: (axis: WpsDistributeAxis) => void
  onMatchSize: (mode: WpsMatchSizeMode) => void
  onGroup: () => void
  onUngroup: () => void
  onDuplicate: () => void
  onBringFront: () => void
  onSendBack: () => void
  layoutPaneContent: ReactNode
  contentPaneContent: ReactNode
}) {
  const [tier1, setTier1] = useState<'shape' | 'text'>('shape')
  const [shapeSub, setShapeSub] = useState<ShapeSubTab>('size')
  const [textSub, setTextSub] = useState<TextSubTab>('font')

  const [geometryUnit, setGeometryUnit] = useState<'%' | 'cm'>('cm')
  const widthInCm = 12192000 / 360000
  const heightInCm = 6858000 / 360000

  const [wInput, setWInput] = useState('')
  const [hInput, setHInput] = useState('')
  const [xInput, setXInput] = useState('')
  const [yInput, setYInput] = useState('')

  useEffect(() => {
    if (selectedRect) {
      const xScale = geometryUnit === 'cm' ? widthInCm / 100 : 1
      const yScale = geometryUnit === 'cm' ? heightInCm / 100 : 1
      setWInput((selectedRect.wPct * xScale).toFixed(2))
      setHInput((selectedRect.hPct * yScale).toFixed(2))
      setXInput((selectedRect.xPct * xScale).toFixed(2))
      setYInput((selectedRect.yPct * yScale).toFixed(2))
    } else {
      setWInput('')
      setHInput('')
      setXInput('')
      setYInput('')
    }
  }, [selectedRect, geometryUnit, widthInCm, heightInCm])

  const s = skin || {}
  const hasSel = selectedCount > 0
  const fillMode: 'none' | 'solid' | 'gradient' = s.gradient
    ? 'gradient'
    : s.bg && s.bg !== 'transparent' && s.bg !== 'none'
      ? 'solid'
      : 'none'
  const lineMode: 'none' | 'solid' | 'dashed' =
    s.borderColor && s.borderColor !== 'none' && (s.borderWidthPx ?? 1) > 0
      ? s.borderStyle === 'dashed'
        ? 'dashed'
        : 'solid'
      : 'none'

  const effPt = textSelection ? Math.round(textSelection.pt) : Math.round(s.bodyPt ?? 14)
  const effBold = textSelection ? textSelection.isBold : Boolean(s.bold)
  const effUnder = textSelection ? textSelection.isUnderline : Boolean(s.underline)

  const commitNumField = (kind: 'w' | 'h' | 'x' | 'y', raw: string) => {
    if (!selectedRect || disabled) return
    const value = Number.parseFloat(raw)
    if (!Number.isFinite(value)) return
    const axisLength = kind === 'w' || kind === 'x' ? widthInCm : heightInCm
    const num = geometryUnit === 'cm' ? (value / axisLength) * 100 : value
    const current = { w: selectedRect.wPct, h: selectedRect.hPct, x: selectedRect.xPct, y: selectedRect.yPct }[kind]
    if (Math.abs(current - num) < .03) return
    if (kind === 'w') onApplyGeometry({ wPct: Math.max(4, Math.min(96, num)) })
    else if (kind === 'h') onApplyGeometry({ hPct: Math.max(4, Math.min(94, num)) })
    else if (kind === 'x') onApplyGeometry({ xPct: num })
    else if (kind === 'y') onApplyGeometry({ yPct: num })
  }

  const paneTitle = activeModule === 'object' ? '对象属性' : activeModule === 'layout' ? '版面主题' : '内容编辑'

  return (
    <div className="flex h-full min-h-0 shrink-0 border-l border-border/80 bg-card" aria-label="WPS 右侧任务窗格与导轨">
      {/* Collapsible Task Pane Drawer (296px) */}
      {open ? (
        <aside className="flex h-full min-h-0 w-[296px] shrink-0 flex-col bg-card" aria-label={paneTitle}>
          {/* Header Row */}
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/75 px-3.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-[13px] font-bold tracking-tight text-foreground">{paneTitle}</span>
              {activeModule === 'object' ? (
                <span className="truncate rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                  {selectedCount === 0
                    ? '未选对象'
                    : selectedCount === 1
                      ? selectedLabel || '已选 1 项'
                      : `已选 ${selectedCount} 项`}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              title="收起任务窗格"
              onClick={() => onToggleOpen(false)}
              className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {activeModule === 'object' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Tier 1: WPS Top Segmented Switcher (形状选项 | 文本选项) */}
              <div className="shrink-0 px-3.5 pt-3">
                <div className="grid grid-cols-2 rounded-lg bg-muted/80 p-1" role="tablist" aria-label="对象属性大类">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tier1 === 'shape'}
                    onClick={() => setTier1('shape')}
                    className={`rounded-md py-1 text-[12px] font-semibold transition-all ${
                      tier1 === 'shape'
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    形状选项
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tier1 === 'text'}
                    onClick={() => setTier1('text')}
                    className={`rounded-md py-1 text-[12px] font-semibold transition-all ${
                      tier1 === 'text'
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    文本选项
                  </button>
                </div>
              </div>

              {/* Tier 2: WPS Underline Sub-Tabs */}
              <div className="mt-2.5 flex shrink-0 items-center gap-4 border-b border-border/75 px-4">
                {tier1 === 'shape' ? (
                  (
                    [
                      { id: 'fill', label: '填充与线条' },
                      { id: 'effect', label: '效果' },
                      { id: 'size', label: '大小与属性' },
                    ] as const
                  ).map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setShapeSub(t.id)}
                      className={`relative pb-2 text-[12px] transition-colors ${
                        shapeSub === t.id
                          ? 'font-semibold text-primary'
                          : 'font-medium text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {t.label}
                      {shapeSub === t.id ? (
                        <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-primary" />
                      ) : null}
                    </button>
                  ))
                ) : (
                  (
                    [
                      { id: 'font', label: '字体与样式' },
                      { id: 'paragraph', label: '段落与对齐' },
                    ] as const
                  ).map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTextSub(t.id)}
                      className={`relative pb-2 text-[12px] transition-colors ${
                        textSub === t.id
                          ? 'font-semibold text-primary'
                          : 'font-medium text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {t.label}
                      {textSub === t.id ? (
                        <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-primary" />
                      ) : null}
                    </button>
                  ))
                )}
              </div>

              {/* Scrollable Clean Accordion Body */}
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
                {!hasSel && !textSelection ? (
                  <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/25 px-4 py-8 text-center">
                    <SlidersHorizontal className="mb-2 size-6 text-muted-foreground/60" />
                    <div className="text-xs font-semibold text-foreground">在画布中点选或框选元素</div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      支持单击选框、双击改字拖选变色、8 向手柄拉宽高、拉框多选对齐与 Ctrl+G 组合
                    </p>
                  </div>
                ) : tier1 === 'shape' && shapeSub === 'size' ? (
                  <>
                    {onCropImage ? <Button variant="outline" size="sm" onClick={onCropImage}>裁剪图片</Button> : null}
                    <AccordionGroup title="大小与位置" defaultOpen>
                      <label className="mb-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        单位
                        <select value={geometryUnit} onChange={event => setGeometryUnit(event.currentTarget.value === '%' ? '%' : 'cm')} className="rounded border border-input bg-background px-2 py-1">
                          <option value="cm">厘米</option>
                          <option value="%">百分比</option>
                        </select>
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">宽度 W ({geometryUnit})</span>
                          <input
                            type="number"
                            step="0.01"
                            disabled={disabled || !selectedRect}
                            value={wInput}
                            onChange={e => setWInput(e.target.value)}
                            onBlur={() => commitNumField('w', wInput)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') e.currentTarget.blur()
                            }}
                            className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-50"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">高度 H ({geometryUnit})</span>
                          <input
                            type="number"
                            step="0.01"
                            disabled={disabled || !selectedRect}
                            value={hInput}
                            onChange={e => setHInput(e.target.value)}
                            onBlur={() => commitNumField('h', hInput)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') e.currentTarget.blur()
                            }}
                            className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-50"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">水平 X ({geometryUnit})</span>
                          <input
                            type="number"
                            step="0.01"
                            disabled={disabled || !selectedRect}
                            value={xInput}
                            onChange={e => setXInput(e.target.value)}
                            onBlur={() => commitNumField('x', xInput)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') e.currentTarget.blur()
                            }}
                            className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-50"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted-foreground">垂直 Y ({geometryUnit})</span>
                          <input
                            type="number"
                            step="0.01"
                            disabled={disabled || !selectedRect}
                            value={yInput}
                            onChange={e => setYInput(e.target.value)}
                            onBlur={() => commitNumField('y', yInput)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') e.currentTarget.blur()
                            }}
                            className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-50"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={onResetPosition}
                          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-45"
                        >
                          <RotateCcw className="size-3" />
                          <span>一键归位</span>
                        </button>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={onDuplicate}
                          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-45"
                        >
                          <Copy className="size-3" />
                          <span>复制 (Ctrl+D)</span>
                        </button>
                      </div>
                    </AccordionGroup>

                    <AccordionGroup title="排列与组合" defaultOpen>
                      {/* Alignment scope toggle + 6 icons */}
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-muted-foreground">对齐方式</span>
                          <div className="flex items-center rounded-md bg-muted/70 p-0.5 text-[10.5px]">
                            <button
                              type="button"
                              onClick={() => onChangeAlignScope('selection')}
                              className={`rounded px-1.5 py-0.5 transition-colors ${
                                alignScope === 'selection'
                                  ? 'bg-card font-semibold text-primary shadow-2xs'
                                  : 'text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              对齐所选
                            </button>
                            <button
                              type="button"
                              onClick={() => onChangeAlignScope('slide')}
                              className={`rounded px-1.5 py-0.5 transition-colors ${
                                alignScope === 'slide'
                                  ? 'bg-card font-semibold text-primary shadow-2xs'
                                  : 'text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              对齐画布
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-6 gap-1">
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
                              disabled={disabled}
                              title={label}
                              onClick={() => onAlign(op)}
                              className="flex h-8 items-center justify-center rounded-lg border border-border/80 bg-background text-foreground transition-colors hover:border-primary/50 hover:bg-primary/8 hover:text-primary disabled:opacity-45"
                            >
                              <Icon className="size-3.5" />
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Distribute & Match Size */}
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium text-muted-foreground">分布与等尺寸</span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={disabled || selectedCount < 3}
                            onClick={() => onDistribute('horizontal')}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-background text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
                          >
                            <AlignHorizontalSpaceAround className="size-3.5 text-primary" />
                            <span>横向等距</span>
                          </button>
                          <button
                            type="button"
                            disabled={disabled || selectedCount < 3}
                            onClick={() => onDistribute('vertical')}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-background text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
                          >
                            <AlignVerticalSpaceAround className="size-3.5 text-primary" />
                            <span>纵向等距</span>
                          </button>
                          <button
                            type="button"
                            disabled={disabled || selectedCount < 2}
                            onClick={() => onMatchSize('width')}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-background text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
                          >
                            <MoveHorizontal className="size-3.5 text-primary" />
                            <span>等宽</span>
                          </button>
                          <button
                            type="button"
                            disabled={disabled || selectedCount < 2}
                            onClick={() => onMatchSize('height')}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-background text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
                          >
                            <MoveVertical className="size-3.5 text-primary" />
                            <span>等高</span>
                          </button>
                        </div>
                      </div>

                      {/* Group / Ungroup & Layer */}
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] font-medium text-muted-foreground">对象组合与层级</span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={disabled || selectedCount < 2 || Boolean(activeGroupId)}
                            onClick={onGroup}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 text-[11.5px] font-semibold text-primary transition-colors hover:bg-primary/18 disabled:border-border disabled:bg-muted/30 disabled:text-muted-foreground/50"
                          >
                            <Group className="size-3.5" />
                            <span>组合 (Ctrl+G)</span>
                          </button>
                          <button
                            type="button"
                            disabled={disabled || !activeGroupId}
                            onClick={onUngroup}
                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-[11.5px] font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
                          >
                            <Ungroup className="size-3.5" />
                            <span>取消组合</span>
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={onBringFront}
                            className="h-7 rounded-lg border border-border/75 bg-background text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
                          >
                            置于顶层
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={onSendBack}
                            className="h-7 rounded-lg border border-border/75 bg-background text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
                          >
                            置于底层
                          </button>
                        </div>
                      </div>
                    </AccordionGroup>
                  </>
                ) : tier1 === 'shape' && shapeSub === 'fill' ? (
                  <>
                    <AccordionGroup title="填充" defaultOpen>
                      <div className="flex flex-col gap-2 text-[12px]">
                        {(
                          [
                            { id: 'none', label: '无填充' },
                            { id: 'solid', label: '纯色填充' },
                            { id: 'gradient', label: '渐变填充' },
                          ] as const
                        ).map(opt => (
                          <label key={opt.id} className="flex cursor-pointer items-center gap-2 text-foreground">
                            <input
                              type="radio"
                              name="wps-fill-mode"
                              checked={fillMode === opt.id}
                              disabled={disabled}
                              onChange={() => {
                                if (opt.id === 'none') onPatchSkin({ bg: 'transparent', gradient: undefined })
                                else if (opt.id === 'solid') onPatchSkin({ bg: s.bg && s.bg !== 'transparent' ? s.bg : 'soft', gradient: undefined })
                                else onPatchSkin({ gradient: { from: 'soft', to: 'card', angle: 135 }, bg: undefined })
                              }}
                              className="accent-primary"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>
                      {fillMode === 'solid' ? (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {FILL_SWATCHES.map(sw => {
                            const bg =
                              sw.token === 'accent1'
                                ? cleanHex(theme.accentPrimary, sw.hex)
                                : sw.token === 'accent2'
                                  ? cleanHex(theme.accentSecondary, sw.hex)
                                  : sw.token === 'soft'
                                    ? cleanHex(theme.accentSoft, sw.hex)
                                    : sw.token === 'dark'
                                      ? cleanHex(theme.tableHeaderBg, sw.hex)
                                      : sw.hex
                            return (
                              <button
                                key={sw.token}
                                type="button"
                                title={sw.label}
                                disabled={disabled}
                                onClick={() => onPatchSkin({ bg: sw.token, gradient: undefined })}
                                className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 ${
                                  s.bg === sw.token ? 'ring-2 ring-primary ring-offset-1 ring-offset-card' : 'border-border'
                                }`}
                                style={{ backgroundColor: bg }}
                              />
                            )
                          })}
                        </div>
                      ) : null}
                      {fillMode === 'gradient' ? (
                        <div className="grid grid-cols-3 gap-1.5 pt-1">
                          {[
                            { label: '柔蓝渐变', from: 'soft', to: 'card' },
                            { label: '主色渐变', from: 'accent1', to: 'accent2' },
                            { label: '深蓝渐变', from: 'dark', to: 'accent1' },
                          ].map(g => (
                            <button
                              key={g.label}
                              type="button"
                              disabled={disabled}
                              onClick={() => onPatchSkin({ gradient: { from: g.from, to: g.to, angle: 135 }, bg: undefined })}
                              className="h-7 rounded-lg border border-border bg-muted/40 text-[11px] font-medium text-foreground hover:border-primary/50 hover:text-primary"
                            >
                              {g.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </AccordionGroup>

                    <AccordionGroup title="线条" defaultOpen>
                      <div className="flex flex-col gap-2 text-[12px]">
                        {(
                          [
                            { id: 'none', label: '无线条' },
                            { id: 'solid', label: '实线边框' },
                            { id: 'dashed', label: '虚线边框' },
                          ] as const
                        ).map(opt => (
                          <label key={opt.id} className="flex cursor-pointer items-center gap-2 text-foreground">
                            <input
                              type="radio"
                              name="wps-line-mode"
                              checked={lineMode === opt.id}
                              disabled={disabled}
                              onChange={() => {
                                if (opt.id === 'none') onPatchSkin({ borderColor: 'none', borderWidthPx: 0 })
                                else onPatchSkin({ borderColor: s.borderColor && s.borderColor !== 'none' ? s.borderColor : 'accent1', borderWidthPx: 1, borderStyle: opt.id })
                              }}
                              className="accent-primary"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>
                      {lineMode !== 'none' ? (
                        <div className="flex items-center gap-2 pt-1">
                          {[
                            { tok: 'border', label: '柔和灰', hex: '#CBD5E1' }, // audit-token-ignore: PPT border swatch
                            { tok: 'accent1', label: '主题主色', hex: cleanHex(theme.accentPrimary, '#2563EB') }, // audit-token-ignore: PPT border swatch
                            { tok: 'accent2', label: '主题辅色', hex: cleanHex(theme.accentSecondary, '#0EA5E9') }, // audit-token-ignore: PPT border swatch
                            { tok: '#DC2626', label: '警示红', hex: '#DC2626' }, // audit-token-ignore: PPT border swatch
                          ].map(b => (
                            <button
                              key={b.tok}
                              type="button"
                              title={b.label}
                              disabled={disabled}
                              onClick={() => onPatchSkin({ borderColor: b.tok, borderWidthPx: s.borderWidthPx || 1 })}
                              className={`h-5 w-5 rounded-full border ${
                                s.borderColor === b.tok ? 'ring-2 ring-primary ring-offset-1 ring-offset-card' : 'border-border'
                              }`}
                              style={{ backgroundColor: b.hex }}
                            />
                          ))}
                        </div>
                      ) : null}
                    </AccordionGroup>
                  </>
                ) : tier1 === 'shape' && shapeSub === 'effect' ? (
                  <>
                    <AccordionGroup title="圆角与阴影" defaultOpen>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] text-muted-foreground">边角圆润度</span>
                        <div className="grid grid-cols-4 gap-1">
                          {[
                            { val: 0.2, label: '直角' },
                            { val: 0.75, label: '圆角' },
                            { val: 1.5, label: '大圆' },
                            { val: 3.0, label: '胶囊' },
                          ].map(r => (
                            <button
                              key={r.label}
                              type="button"
                              disabled={disabled}
                              onClick={() => onPatchSkin({ radiusCqw: r.val })}
                              className={`h-7 rounded-lg border text-[11px] font-medium transition-colors ${
                                Math.abs((s.radiusCqw ?? 0.75) - r.val) < 0.25
                                  ? 'border-primary bg-primary/12 text-primary'
                                  : 'border-border bg-background text-foreground hover:bg-muted'
                              }`}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[11px] text-muted-foreground">投影效果</span>
                        <div className="grid grid-cols-4 gap-1">
                          {(
                            [
                              { val: 'none', label: '无' },
                              { val: 'sm', label: '轻' },
                              { val: 'soft', label: '柔影' },
                              { val: 'md', label: '立体' },
                            ] as const
                          ).map(sh => (
                            <button
                              key={sh.val}
                              type="button"
                              disabled={disabled}
                              onClick={() => onPatchSkin({ shadow: sh.val })}
                              className={`h-7 rounded-lg border text-[11px] font-medium transition-colors ${
                                (s.shadow || 'none') === sh.val
                                  ? 'border-primary bg-primary/12 text-primary'
                                  : 'border-border bg-background text-foreground hover:bg-muted'
                              }`}
                            >
                              {sh.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </AccordionGroup>

                    <AccordionGroup title="装饰色条与重置" defaultOpen>
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'none', label: '无条' },
                            { id: 'top', label: '顶条' },
                            { id: 'left', label: '左条' },
                            { id: 'bottom', label: '底条' },
                          ] as const
                        ).map(bar => (
                          <button
                            key={bar.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => onPatchSkin({ accentBar: bar.id === 'none' ? { pos: 'none' } : { pos: bar.id, color: 'accent1' } })}
                            className={`h-7 rounded-lg border text-[11px] font-medium transition-colors ${
                              (s.accentBar?.pos || 'none') === bar.id
                                ? 'border-primary bg-primary/12 text-primary'
                                : 'border-border bg-background text-foreground hover:bg-muted'
                            }`}
                          >
                            {bar.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={onResetSkin}
                        className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-[11.5px] font-medium text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                      >
                        <RotateCcw className="size-3" />
                        <span>恢复版式默认样式</span>
                      </button>
                    </AccordionGroup>
                  </>
                ) : tier1 === 'text' && textSub === 'font' ? (
                  <AccordionGroup title={textSelection ? '当前拖选文字样式' : '整盒文字样式'} defaultOpen>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center rounded-lg border border-input bg-background">
                        <button
                          type="button"
                          disabled={disabled}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() =>
                            textSelection
                              ? textSelection.applyFormat({ ptDelta: -1 })
                              : onPatchSkin({ bodyPt: Math.max(9, effPt - 1) })
                          }
                          className="flex h-8 w-8 items-center justify-center text-foreground hover:bg-muted"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="min-w-[44px] text-center font-mono text-[12px] font-semibold text-foreground tabular-nums">
                          {effPt}pt
                        </span>
                        <button
                          type="button"
                          disabled={disabled}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() =>
                            textSelection
                              ? textSelection.applyFormat({ ptDelta: 1 })
                              : onPatchSkin({ bodyPt: Math.min(96, effPt + 1) })
                          }
                          className="flex h-8 w-8 items-center justify-center text-foreground hover:bg-muted"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={disabled}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() =>
                            textSelection
                              ? textSelection.applyFormat({ bold: !effBold })
                              : onPatchSkin({ bold: !effBold })
                          }
                          className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                            effBold
                              ? 'border-primary bg-primary/14 text-primary'
                              : 'border-border bg-background text-foreground hover:bg-muted'
                          }`}
                        >
                          <Bold className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={disabled}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() =>
                            textSelection
                              ? textSelection.applyFormat({ underline: !effUnder })
                              : onPatchSkin({ underline: !effUnder })
                          }
                          className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                            effUnder
                              ? 'border-primary bg-primary/14 text-primary'
                              : 'border-border bg-background text-foreground hover:bg-muted'
                          }`}
                        >
                          <Underline className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] text-muted-foreground">文字颜色</span>
                      <div className="flex flex-wrap gap-2">
                        {TEXT_SWATCHES.map(sw => {
                          const bg =
                            sw.token === 'accent1'
                              ? cleanHex(theme.accentPrimary, sw.hex)
                              : sw.token === 'accent2'
                                ? cleanHex(theme.accentSecondary, sw.hex)
                                : sw.hex
                          return (
                            <button
                              key={sw.token}
                              type="button"
                              title={sw.label}
                              disabled={disabled}
                              onMouseDown={e => e.preventDefault()}
                              onClick={() =>
                                textSelection
                                  ? textSelection.applyFormat({ color: sw.token })
                                  : onPatchSkin({ textColor: sw.token })
                              }
                              className="h-6 w-6 rounded-full border border-border transition-transform hover:scale-110"
                              style={{ backgroundColor: bg }}
                            />
                          )
                        })}
                      </div>
                    </div>
                  </AccordionGroup>
                ) : (
                  <AccordionGroup title="段落对齐与行距" defaultOpen>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { val: 'left', label: '左对齐', Icon: AlignLeft },
                          { val: 'center', label: '居中', Icon: AlignCenter },
                          { val: 'right', label: '右对齐', Icon: AlignRight },
                        ] as const
                      ).map(({ val, label, Icon }) => (
                        <button
                          key={val}
                          type="button"
                          disabled={disabled}
                          onClick={() => onPatchSkin({ align: val })}
                          className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border text-[11.5px] font-medium transition-colors ${
                            (s.align || 'left') === val
                              ? 'border-primary bg-primary/12 text-primary'
                              : 'border-border bg-background text-foreground hover:bg-muted'
                          }`}
                        >
                          <Icon className="size-3.5" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                    <label className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11.5px] text-muted-foreground">行间距倍数</span>
                      <input
                        type="number"
                        step="0.05"
                        min="1.0"
                        max="2.5"
                        disabled={disabled}
                        value={Number((s.lineHeight ?? 1.45).toFixed(2))}
                        onChange={e => {
                          const n = parseFloat(e.target.value)
                          if (Number.isFinite(n)) onPatchSkin({ lineHeight: Math.max(1, Math.min(2.5, n)) })
                        }}
                        className="h-8 w-24 rounded-lg border border-input bg-background px-2.5 text-right font-mono text-[12px] text-foreground outline-none focus:border-primary"
                      />
                    </label>
                  </AccordionGroup>
                )}
              </div>
            </div>
          ) : activeModule === 'layout' ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5">{layoutPaneContent}</div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto p-3.5">{contentPaneContent}</div>
          )}
        </aside>
      ) : null}

      {/* Far-Right Slim 52px WPS Vertical Icon Rail */}
      <nav
        aria-label="WPS 右侧模块切换导轨"
        className="flex h-full w-[52px] shrink-0 flex-col items-center gap-2 border-l border-border/75 bg-card py-2.5"
      >
        <button
          type="button"
          title={open ? '收起右侧任务窗格（扩大画布）' : '展开右侧任务窗格'}
          onClick={() => onToggleOpen(!open)}
          className="mb-1 flex h-7 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Minus className="size-4" />
        </button>

        {(
          [
            { id: 'object', label: '属性', title: '对象属性（形状 / 文本 / 大小与组合）', Icon: SlidersHorizontal },
            { id: 'layout', label: '版面', title: '版面与主题配色', Icon: LayoutGrid },
            { id: 'content', label: '内容', title: '页面内容编辑（与内容填写双向同步）', Icon: FileText },
          ] as const
        ).map(({ id, label, title, Icon }) => {
          const isActive = open && activeModule === id
          return (
            <button
              key={id}
              type="button"
              title={title}
              aria-pressed={isActive}
              onClick={() => {
                if (open && activeModule === id) {
                  onToggleOpen(false)
                } else {
                  onSelectModule(id)
                  onToggleOpen(true)
                }
              }}
              className={`flex w-10 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 transition-all ${
                isActive
                  ? 'border border-primary/25 bg-primary/12 text-primary shadow-2xs'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Icon className="size-4" />
              <span className="text-[10px] leading-tight font-semibold">{label}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
