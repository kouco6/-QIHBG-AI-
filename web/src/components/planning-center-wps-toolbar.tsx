/**
 * Full-Width 38px WPS-Style Contextual Toolbar (顶部精简分类快捷栏).
 *
 * Groups high-frequency actions cleanly into 3 WPS sections (zero clutter, zero clipping):
 *  - 插入: 文本框 / 形状 / 图片
 *  - 文字: 字号步进器 / B / U / A字色 / 左中右对齐 (acts on inline text selection when active, else whole box)
 *  - 排列与组合: 对齐▾ / 分布▾ / 等宽高▾ / 组合 (Ctrl+G) / 取消组合 / 层级▾
 */
import { useEffect, useRef, useState } from 'react'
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
  Copy,
  Group,
  ImagePlus,
  Layers,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Plus,
  Shapes,
  Type,
  Table2,
  Underline,
  Ungroup,
} from 'lucide-react'
import type { CanvasTextSelectionState, SlideThemeTokens, SmartBlockSkin } from '@capability-ui/ppt-slide-skeleton'
import type { WpsAlignOp, WpsDistributeAxis, WpsMatchSizeMode } from '@/lib/planning-center-wps-geometry'

type OpenMenu = 'color' | 'align' | 'distribute' | 'size' | 'layer' | 'shapes' | 'table' | null

const TEXT_COLOR_SWATCHES: { token: string; label: string; hex: string }[] = [
  { token: 'dk1', label: '正文深色', hex: '#0F172A' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'muted', label: '次级灰', hex: '#64748B' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'accent1', label: '主题主色', hex: '#2563EB' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'accent2', label: '主题辅色', hex: '#0EA5E9' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#DC2626', label: '警示红', hex: '#DC2626' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#D97706', label: '琥珀金', hex: '#D97706' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#16A34A', label: '生态绿', hex: '#16A34A' }, // audit-token-ignore: PPT slide text color swatch
  { token: '#7C3AED', label: '星云紫', hex: '#7C3AED' }, // audit-token-ignore: PPT slide text color swatch
  { token: 'lt1', label: '纯白反字', hex: '#FFFFFF' }, // audit-token-ignore: PPT slide text color swatch
]

function cleanHex(c: string | undefined, fallback: string): string {
  const s = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(s) ? `#${s}` : fallback
}

export function PlanningCenterWpsToolbar({
  theme,
  selectedCount,
  hasSelection,
  activeGroupId,
  skin,
  textSelection,
  disabled = false,
  onInsertText,
  onInsertShape,
  onInsertLine,
  onInsertTable,
  onInsertImage,
  onPatchSkin,
  onAlign,
  onDistribute,
  onMatchSize,
  onGroup,
  onUngroup,
  onBringFront,
  onSendBack,
  onBringForward,
  onSendBackward,
  onDuplicate,
}: {
  theme: SlideThemeTokens
  selectedCount: number
  hasSelection: boolean
  activeGroupId: string | null
  skin?: SmartBlockSkin | null
  textSelection: CanvasTextSelectionState | null
  disabled?: boolean
  onInsertText: () => void
  onInsertShape: (shape?: 'roundRect' | 'rect' | 'ellipse' | 'triangle' | 'diamond') => void
  onInsertLine: () => void
  onInsertTable: (rows: number, columns: number) => void
  onInsertImage: () => void
  onPatchSkin: (patch: Partial<SmartBlockSkin>) => void
  onAlign: (op: WpsAlignOp) => void
  onDistribute: (axis: WpsDistributeAxis) => void
  onMatchSize: (mode: WpsMatchSizeMode) => void
  onGroup: () => void
  onUngroup: () => void
  onBringFront: () => void
  onSendBack: () => void
  onBringForward: () => void
  onSendBackward: () => void
  onDuplicate: () => void
}) {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null)
  const [tableRows, setTableRows] = useState(2)
  const [tableColumns, setTableColumns] = useState(2)
  const barRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!openMenu) return
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  const effPt = textSelection ? Math.round(textSelection.pt) : Math.round(skin?.bodyPt ?? 14)
  const effBold = textSelection ? textSelection.isBold : Boolean(skin?.bold)
  const effUnder = textSelection ? textSelection.isUnderline : Boolean(skin?.underline)
  const effAlign = skin?.align || 'left'
  const textDisabled = disabled || (!hasSelection && !textSelection)

  const handlePtDelta = (delta: number) => {
    if (textSelection) {
      textSelection.applyFormat({ ptDelta: delta })
    } else if (hasSelection) {
      onPatchSkin({ bodyPt: Math.max(9, Math.min(96, effPt + delta)) })
    }
  }

  const handleToggleBold = () => {
    if (textSelection) textSelection.applyFormat({ bold: !effBold })
    else if (hasSelection) onPatchSkin({ bold: !effBold })
  }

  const handleToggleUnderline = () => {
    if (textSelection) textSelection.applyFormat({ underline: !effUnder })
    else if (hasSelection) onPatchSkin({ underline: !effUnder })
  }

  const handlePickTextColor = (tok: string) => {
    if (textSelection) textSelection.applyFormat({ color: tok })
    else if (hasSelection) onPatchSkin({ textColor: tok })
    setOpenMenu(null)
  }

  const activeColorDot = (() => {
    const raw = textSelection ? textSelection.color : skin?.textColor
    if (raw === 'accent1') return cleanHex(theme.accentPrimary, '#2563EB') // audit-token-ignore: PPT slide theme preview
    if (raw === 'accent2') return cleanHex(theme.accentSecondary, '#0EA5E9') // audit-token-ignore: PPT slide theme preview
    if (raw && raw.startsWith('#')) return raw
    return cleanHex(theme.accentPrimary, '#2563EB') // audit-token-ignore: PPT slide theme preview
  })()

  const itemBtn = (active = false, isDisabled = false) =>
    `inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors ${
      isDisabled
        ? 'cursor-not-allowed text-muted-foreground/45'
        : active
          ? 'bg-primary/14 text-primary font-semibold'
          : 'text-foreground/85 hover:bg-muted hover:text-foreground'
    }`

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="WPS 画布分类快捷栏"
      className="relative z-30 flex h-[38px] w-full shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border/80 bg-card/95 px-3 text-xs backdrop-blur-sm"
    >
      {/* Group 1: 插入 */}
      <div className="flex shrink-0 items-center gap-0.5">
        <span className="mr-1 text-[10.5px] font-medium text-muted-foreground">插入</span>
        <button type="button" disabled={disabled} onClick={onInsertText} className={itemBtn(false, disabled)} title="插入自由文本框">
          <Type className="size-3.5 text-primary" />
          <span>文本框</span>
        </button>
        <button type="button" disabled={disabled} onClick={() => onInsertShape()} className={itemBtn(false, disabled)} title="插入圆角形状卡片">
          <Shapes className="size-3.5 text-primary" />
          <span>形状</span>
        </button>
        <div>
          <button type="button" disabled={disabled} className={itemBtn(openMenu === 'shapes', disabled)} aria-label="常用形状" aria-expanded={openMenu === 'shapes'} onClick={() => setOpenMenu(openMenu === 'shapes' ? null : 'shapes')}>
            <ChevronDown className="size-3" />
          </button>
          {openMenu === 'shapes' ? (
            <div className="fixed z-50 mt-1 grid grid-cols-2 gap-1 rounded-md border border-border bg-popover p-2 shadow-lg">
              {([['rect', '矩形'], ['roundRect', '圆角矩形'], ['ellipse', '椭圆'], ['triangle', '三角形'], ['diamond', '菱形']] as const).map(([shape, label]) => (
                <button key={shape} type="button" className={itemBtn(false)} onClick={() => { setOpenMenu(null); onInsertShape(shape) }}>{label}</button>
              ))}
              <button type="button" className={itemBtn(false)} onClick={() => { setOpenMenu(null); onInsertLine() }}>直线</button>
            </div>
          ) : null}
        </div>
        <div>
          <button type="button" disabled={disabled} className={itemBtn(openMenu === 'table', disabled)} aria-expanded={openMenu === 'table'} onClick={() => setOpenMenu(openMenu === 'table' ? null : 'table')}>
            <Table2 className="size-3.5 text-primary" />表格
          </button>
          {openMenu === 'table' ? (
            <form className="fixed z-50 mt-1 grid grid-cols-2 gap-2 rounded-md border border-border bg-popover p-2 shadow-lg" onSubmit={e => { e.preventDefault(); onInsertTable(tableRows, tableColumns); setOpenMenu(null) }}>
              <label className="flex flex-col gap-1">行数<input required type="number" min={1} max={20} value={tableRows || ''} onChange={e => setTableRows(e.currentTarget.valueAsNumber)} className="w-16 rounded border border-input bg-background p-1" /></label>
              <label className="flex flex-col gap-1">列数<input required type="number" min={1} max={12} value={tableColumns || ''} onChange={e => setTableColumns(e.currentTarget.valueAsNumber)} className="w-16 rounded border border-input bg-background p-1" /></label>
              <button type="submit" className="col-span-2 rounded bg-primary px-2 py-1 text-primary-foreground">插入表格</button>
            </form>
          ) : null}
        </div>
        <button type="button" disabled={disabled} onClick={onInsertImage} className={itemBtn(false, disabled)} title="插入图片（也可直接 Ctrl+V 粘贴截图）">
          <ImagePlus className="size-3.5 text-primary" />
          <span>图片</span>
        </button>
      </div>

      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />

      {/* Group 2: 文字 */}
      <div className="flex shrink-0 items-center gap-0.5">
        <span className="mr-1 text-[10.5px] font-medium text-muted-foreground">
          {textSelection ? '选区文字' : '文字'}
        </span>
        <div className="flex items-center rounded-md border border-border/80 bg-muted/40">
          <button
            type="button"
            disabled={textDisabled}
            onMouseDown={e => e.preventDefault()}
            onClick={() => handlePtDelta(-1)}
            title="减小字号"
            className="flex h-6 w-6 items-center justify-center text-foreground/80 hover:bg-muted disabled:opacity-40"
          >
            <Minus className="size-3" />
          </button>
          <span className="min-w-[34px] text-center font-mono text-[11px] font-semibold text-foreground tabular-nums">
            {effPt}pt
          </span>
          <button
            type="button"
            disabled={textDisabled}
            onMouseDown={e => e.preventDefault()}
            onClick={() => handlePtDelta(1)}
            title="增大字号"
            className="flex h-6 w-6 items-center justify-center text-foreground/80 hover:bg-muted disabled:opacity-40"
          >
            <Plus className="size-3" />
          </button>
        </div>

        <button
          type="button"
          disabled={textDisabled}
          onMouseDown={e => e.preventDefault()}
          onClick={handleToggleBold}
          title="加粗 (Ctrl+B)"
          className={itemBtn(effBold, textDisabled)}
        >
          <Bold className="size-3.5" />
        </button>

        <button
          type="button"
          disabled={textDisabled}
          onMouseDown={e => e.preventDefault()}
          onClick={handleToggleUnderline}
          title="下划线 (Ctrl+U)"
          className={itemBtn(effUnder, textDisabled)}
        >
          <Underline className="size-3.5" />
        </button>

        <div className="relative">
          <button
            type="button"
            disabled={textDisabled}
            onMouseDown={e => e.preventDefault()}
            onClick={() => setOpenMenu(m => (m === 'color' ? null : 'color'))}
            title="文字颜色"
            className={itemBtn(openMenu === 'color', textDisabled)}
          >
            <span className="font-bold">A</span>
            <span className="h-2.5 w-2.5 rounded-full border border-border" style={{ backgroundColor: activeColorDot }} />
          </button>
          {openMenu === 'color' ? (
            <div
              onMouseDown={e => e.preventDefault()}
              className="fixed z-50 mt-1.5 flex items-center gap-1.5 rounded-xl border border-border bg-popover p-2 shadow-xl"
            >
              {TEXT_COLOR_SWATCHES.map(sw => {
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
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => handlePickTextColor(sw.token)}
                    className="h-5 w-5 rounded-full border border-border transition-transform hover:scale-115"
                    style={{ backgroundColor: bg }}
                  />
                )
              })}
            </div>
          ) : null}
        </div>

        <div className="ml-0.5 flex items-center gap-0.5">
          {(
            [
              { val: 'left', label: '左对齐', Icon: AlignLeft },
              { val: 'center', label: '居中对齐', Icon: AlignCenter },
              { val: 'right', label: '右对齐', Icon: AlignRight },
            ] as const
          ).map(({ val, label, Icon }) => (
            <button
              key={val}
              type="button"
              disabled={disabled || !hasSelection}
              title={label}
              onClick={() => onPatchSkin({ align: val })}
              className={itemBtn(hasSelection && effAlign === val, disabled || !hasSelection)}
            >
              <Icon className="size-3.5" />
            </button>
          ))}
        </div>
      </div>

      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />

      {/* Group 3: 排列与组合 */}
      <div className="flex shrink-0 items-center gap-0.5">
        <span className="mr-1 text-[10.5px] font-medium text-muted-foreground">排列与组合</span>

        {/* 对齐 dropdown */}
        <div className="relative">
          <button
            type="button"
            disabled={disabled || !hasSelection}
            onClick={() => setOpenMenu(m => (m === 'align' ? null : 'align'))}
            className={itemBtn(openMenu === 'align', disabled || !hasSelection)}
          >
            <AlignStartVertical className="size-3.5" />
            <span>对齐</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </button>
          {openMenu === 'align' ? (
            <div className="fixed z-50 mt-1.5 grid w-40 grid-cols-1 gap-0.5 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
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
                  onClick={() => {
                    onAlign(op)
                    setOpenMenu(null)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
                >
                  <Icon className="size-3.5 text-primary" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* 分布 dropdown */}
        <div className="relative">
          <button
            type="button"
            disabled={disabled || selectedCount < 3}
            title={selectedCount < 3 ? '需至少选中 3 个元素进行等距分布' : '按相同间隔排列所选元素'}
            onClick={() => setOpenMenu(m => (m === 'distribute' ? null : 'distribute'))}
            className={itemBtn(openMenu === 'distribute', disabled || selectedCount < 3)}
          >
            <AlignHorizontalSpaceAround className="size-3.5" />
            <span>分布</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </button>
          {openMenu === 'distribute' ? (
            <div className="fixed z-50 mt-1.5 grid w-36 grid-cols-1 gap-0.5 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  onDistribute('horizontal')
                  setOpenMenu(null)
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                <AlignHorizontalSpaceAround className="size-3.5 text-primary" />
                <span>横向等距分布</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDistribute('vertical')
                  setOpenMenu(null)
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                <AlignVerticalSpaceAround className="size-3.5 text-primary" />
                <span>纵向等距分布</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* 等宽高 dropdown */}
        <div className="relative">
          <button
            type="button"
            disabled={disabled || selectedCount < 2}
            title={selectedCount < 2 ? '需选中 2 个及以上元素统一尺寸' : '统一所选元素尺寸'}
            onClick={() => setOpenMenu(m => (m === 'size' ? null : 'size'))}
            className={itemBtn(openMenu === 'size', disabled || selectedCount < 2)}
          >
            <MoveVertical className="size-3.5" />
            <span>等宽高</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </button>
          {openMenu === 'size' ? (
            <div className="fixed z-50 mt-1.5 grid w-32 grid-cols-1 gap-0.5 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  onMatchSize('width')
                  setOpenMenu(null)
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                <MoveHorizontal className="size-3.5 text-primary" />
                <span>等宽</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onMatchSize('height')
                  setOpenMenu(null)
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                <MoveVertical className="size-3.5 text-primary" />
                <span>等高</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onMatchSize('both')
                  setOpenMenu(null)
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                <Shapes className="size-3.5 text-primary" />
                <span>等宽且等高</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* 组合 / 取消组合 */}
        <button
          type="button"
          disabled={disabled || selectedCount < 2 || Boolean(activeGroupId)}
          title="将所选元素组合为整体 (Ctrl+G)"
          onClick={onGroup}
          className={itemBtn(selectedCount >= 2 && !activeGroupId, disabled || selectedCount < 2 || Boolean(activeGroupId))}
        >
          <Group className="size-3.5" />
          <span>组合</span>
        </button>
        <button
          type="button"
          disabled={disabled || !activeGroupId}
          title="取消当前组合 (Ctrl+Shift+G)"
          onClick={onUngroup}
          className={itemBtn(Boolean(activeGroupId), disabled || !activeGroupId)}
        >
          <Ungroup className="size-3.5" />
          <span>取消组合</span>
        </button>

        {/* 层级 dropdown */}
        <div className="relative">
          <button
            type="button"
            disabled={disabled || !hasSelection}
            onClick={() => setOpenMenu(m => (m === 'layer' ? null : 'layer'))}
            className={itemBtn(openMenu === 'layer', disabled || !hasSelection)}
          >
            <Layers className="size-3.5" />
            <span>层级</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </button>
          {openMenu === 'layer' ? (
            <div className="fixed z-50 mt-1.5 grid w-28 grid-cols-1 gap-0.5 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  onBringFront()
                  setOpenMenu(null)
                }}
                className="rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                置于顶层
              </button>
              <button type="button" onClick={() => { onBringForward(); setOpenMenu(null) }} className="rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted">上移一层</button>
              <button type="button" onClick={() => { onSendBackward(); setOpenMenu(null) }} className="rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted">下移一层</button>
              <button
                type="button"
                onClick={() => {
                  onSendBack()
                  setOpenMenu(null)
                }}
                className="rounded-lg px-2.5 py-1.5 text-left text-[11.5px] text-popover-foreground hover:bg-muted"
              >
                置于底层
              </button>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          disabled={disabled || !hasSelection}
          title="原地偏移复制元素并同步至内容填写 (Ctrl+D / Ctrl+C+V)"
          onClick={onDuplicate}
          className={itemBtn(false, disabled || !hasSelection)}
        >
          <Copy className="size-3.5" />
          <span>复制</span>
        </button>
      </div>
    </div>
  )
}
