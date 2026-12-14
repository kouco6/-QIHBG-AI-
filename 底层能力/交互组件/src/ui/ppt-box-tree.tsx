/**
 * Recursive Auto-Layout Box Tree Engine (smart-box-v4).
 *
 * Delivers TRUE 1:1 visual/height/hierarchy fidelity to designer PPTX slides
 * while preserving effortless elastic reflow:
 *  - Delete 1 of 3 cards -> remaining 2 cards automatically stretch evenly
 *  - Add items or type longer text -> containers expand smoothly with >= 9pt floor protection
 *  - Zero forced "01" badges or generic top-bar molds; zero empty-box vertical over-stretching
 *  - Shares identical recursive layout semantics with backend OOXML exporter (_build_box_tree_slide)
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { BUSINESS_ICONS } from './ppt-business-icons'
import { BoxInlineRichText, type CanvasTextSelectionState } from './ppt-inline-rich-text'
import { PptCanvasTable } from './ppt-canvas-table'
import type { PptTableKind } from './ppt-table-model'
import type { SlideThemeTokens } from './ppt-slide-skeleton'
import type { SmartBlockSkin, SmartCardTone, SmartLayoutContentModel } from './ppt-smart-layout'

export type { CanvasTextSelectionState }

export type SmartBoxNodeType =
  | 'vstack'
  | 'hstack'
  | 'group'
  | 'split-bar'
  | 'banner'
  | 'tier-cards'
  | 'stage-flow'
  | 'icon-list'
  | 'tag-bar'
  | 'photo'
  | 'graphic'
  | 'table'
  | 'frame'
  | 'text'
  | 'shape'
  | 'repeat'

export type SmartTextRun = {
  text: string
  pt?: number
  bold?: boolean
  color?: string
  italic?: boolean
  underline?: boolean
}

export type SmartBoxItem = {
  badge?: string
  title?: string
  metric?: string
  desc?: string
  titleRuns?: SmartTextRun[]
  metricRuns?: SmartTextRun[]
  descRuns?: SmartTextRun[]
  tone?: SmartCardTone
  iconId?: string
  iconAsset?: string
  iconTint?: string
  showThumb?: boolean
  thumbAsset?: string
  thumbCaption?: string
  skin?: SmartBlockSkin
}

export type SmartBoxBlockOverride = {
  title?: string
  text?: string
  runs?: SmartTextRun[]
  overlayTitle?: string
  iconId?: string
  items?: SmartBoxItem[]
  children?: SmartBoxNode[]
  tags?: string[]
  headers?: string[]
  rows?: string[][]
  colWidths?: number[]
  highlightCells?: Record<string, 'accent' | 'badge'>
}

export type SmartBoxNode = {
  id: string
  type: SmartBoxNodeType
  label?: string
  semanticRole?: 'summary' | 'source' | 'primary-list' | 'secondary-list' | 'tags' | 'photo' | 'graphic' | 'table'
  weight?: number
  heightMode?: 'hug' | 'fill'
  widthPct?: number
  widthCqw?: number
  heightCqw?: number
  direction?: 'v' | 'h' | 'row' | 'col' | 'grid'
  justify?: 'start' | 'center' | 'end' | 'between'
  overflow?: 'hidden' | 'visible'
  align?: 'start' | 'center' | 'end' | 'stretch'
  gapCqw?: number
  paddingCqw?: number
  pad?: [number, number, number, number]
  skin?: SmartBlockSkin
  children?: SmartBoxNode[]
  // group / split-bar / tag-bar / text / shape
  title?: string
  iconAsset?: string
  iconTint?: string
  iconId?: string
  showDivider?: boolean
  titleWidthCqw?: number
  text?: string
  runs?: SmartTextRun[]
  pt?: number
  bold?: boolean
  color?: string
  lineHeight?: number
  shapeKind?: 'pill' | 'circle' | 'rect' | 'hline' | 'vline' | 'dot' | 'chevron'
  variant?: 'plain' | 'soft' | 'dark' | 'dashed' | 'meta'
  // cards / stages / icon-list / tags
  columns?: number
  connector?: 'none' | 'arrow' | 'chevron' | 'triple-chevron' | 'line'
  pillStyle?: 'outline' | 'solid' | 'soft'
  thumbPosition?: 'left' | 'top' | 'none'
  items?: SmartBoxItem[]
  tags?: string[]
  // photo / graphic / table
  caption?: string
  defaultPhotoAsset?: string
  aspectRatio?: string
  fit?: 'cover' | 'contain'
  overlayTitle?: string
  overlayPosition?: 'bottom' | 'top'
  overlayBg?: string
  overlayPt?: number
  assetPath?: string
  svgCode?: string
  tintWithTheme?: boolean
  headers?: string[]
  rows?: string[][]
  colWidths?: number[]
  tableKind?: PptTableKind
  lockedCols?: number[]
}

export const SMART_BOX_TYPE_LABELS: Record<SmartBoxNodeType, string> = {
  vstack: '纵向容器',
  hstack: '横向分栏',
  group: '分组外框',
  'split-bar': '左标右文条',
  banner: '综述 / 说明条',
  'tier-cards': '弹性卡片组',
  'stage-flow': '阶段流程列',
  'icon-list': '图标要点列',
  'tag-bar': '标签胶囊条',
  photo: '实拍配图位',
  graphic: '矢量插图位',
  table: '原生数据表',
  frame: '自由弹性容器',
  text: '富文本块',
  shape: '徽标 / 装饰图形',
  repeat: '自定义弹性卡片组',
}

/** Flatten all editable content/leaf nodes (plus groups) in visual traversal order. */
export function collectBoxNodes(root: SmartBoxNode | null | undefined): SmartBoxNode[] {
  if (!root) return []
  const out: SmartBoxNode[] = []
  const walk = (n: SmartBoxNode) => {
    out.push(n)
    if (n.children) n.children.forEach(walk)
  }
  walk(root)
  return out
}

export function findBoxNode(root: SmartBoxNode | null | undefined, id: string | null | undefined): SmartBoxNode | null {
  if (!root || !id) return null
  if (root.id === id) return root
  for (const ch of root.children || []) {
    const hit = findBoxNode(ch, id)
    if (hit) return hit
  }
  return null
}

/** Traverse effective tree including runtime repeat/frame children overrides in contentModel.blocks. */
export function collectEffectiveBoxNodes(
  root: SmartBoxNode | null | undefined,
  blocks?: Record<string, SmartBoxBlockOverride> | null,
): SmartBoxNode[] {
  if (!root) return []
  const out: SmartBoxNode[] = []
  const walk = (n: SmartBoxNode) => {
    out.push(n)
    const ch = (n.type === 'repeat' || n.type === 'frame') && blocks?.[n.id]?.children ? blocks[n.id].children : n.children
    if (ch) ch.forEach(walk)
  }
  walk(root)
  return out
}

export function findEffectiveBoxNode(
  root: SmartBoxNode | null | undefined,
  id: string | null | undefined,
  blocks?: Record<string, SmartBoxBlockOverride> | null,
): SmartBoxNode | null {
  if (!root || !id) return null
  if (root.id === id) return root
  const ch = (root.type === 'repeat' || root.type === 'frame') && blocks?.[root.id]?.children ? blocks[root.id].children : root.children
  for (const c of ch || []) {
    const hit = findEffectiveBoxNode(c, id, blocks)
    if (hit) return hit
  }
  return null
}

export function updateBoxNode(
  root: SmartBoxNode,
  id: string,
  updater: (node: SmartBoxNode) => SmartBoxNode,
): SmartBoxNode {
  if (root.id === id) return updater(root)
  if (!root.children || root.children.length === 0) return root
  let changed = false
  const nextChildren = root.children.map(ch => {
    const updated = updateBoxNode(ch, id, updater)
    if (updated !== ch) changed = true
    return updated
  })
  return changed ? { ...root, children: nextChildren } : root
}

const hex = (c: string | undefined, fallback: string) => {
  const clean = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `#${clean}` : fallback
}

function BoxThemeIcon({ iconId, color, sizeCqw = 1.6 }: { iconId: string; color: string; sizeCqw?: number }) {
  const def = BUSINESS_ICONS.find(x => x.id === iconId) || BUSINESS_ICONS[0]
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.95}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'block', width: `${sizeCqw}cqw`, height: `${sizeCqw}cqw`, flexShrink: 0 }}
      dangerouslySetInnerHTML={{ __html: def.paths }}
    />
  )
}

function BoxInlineText({
  value,
  placeholder,
  editable,
  multiline = false,
  isSelected = false,
  accentColor,
  style,
  ariaLabel,
  onSelect,
  onEditingChange,
  onCommit,
}: {
  value: string
  placeholder?: string
  editable: boolean
  multiline?: boolean
  isSelected?: boolean
  accentColor: string
  style?: CSSProperties
  ariaLabel: string
  onSelect?: (shiftKey: boolean) => void
  onEditingChange?: (editing: boolean) => void
  onCommit?: (next: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const spanRef = useRef<HTMLSpanElement | null>(null)

  const beginEdit = () => {
    setEditing(true)
    onEditingChange?.(true)
    requestAnimationFrame(() => {
      const el = spanRef.current
      if (!el) return
      el.focus()
      const sel = window.getSelection()
      if (sel) {
        const range = document.createRange()
        range.selectNodeContents(el)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    })
  }

  const finishEdit = () => {
    if (!editing) return
    const nextVal = (spanRef.current?.innerText ?? value).replace(/\r\n/g, '\n')
    setEditing(false)
    onEditingChange?.(false)
    if (nextVal !== value) onCommit?.(nextVal)
  }

  if (!editable || !onCommit) {
    return <span style={style}>{value || placeholder || ''}</span>
  }

  return (
    <span
      ref={spanRef}
      role="textbox"
      tabIndex={0}
      contentEditable={editing}
      suppressContentEditableWarning
      aria-label={`${ariaLabel}（单击选中 · 双击或再点编辑）`}
      title={editing ? '输入中 · Esc 或点击空白处完成' : '单击选中调样式 · 双击原地改字'}
      onClick={e => {
        if (editing) {
          e.stopPropagation()
          return
        }
        if (e.shiftKey) {
          e.stopPropagation()
          onSelect?.(true)
          return
        }
        if (isSelected) {
          e.stopPropagation()
          beginEdit()
          return
        }
        if (onSelect) {
          e.stopPropagation()
          onSelect(false)
        }
      }}
      onDoubleClick={e => {
        e.stopPropagation()
        if (!editing) {
          onSelect?.(false)
          beginEdit()
        }
      }}
      onBlur={finishEdit}
      onKeyDown={e => {
        if (editing) {
          if (e.key === 'Escape' || (!multiline && e.key === 'Enter')) {
            e.preventDefault()
            e.stopPropagation()
            spanRef.current?.blur()
            return
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation()
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          beginEdit()
        }
      }}
      style={{
        ...style,
        display: editing && multiline ? 'block' : style?.display,
        cursor: editing ? 'text' : 'pointer',
        borderRadius: '0.24cqw',
        outline: editing ? `2px solid ${accentColor}` : undefined,
        outlineOffset: editing ? 2 : undefined,
        backgroundColor: editing ? 'rgba(14, 165, 233, 0.08)' : undefined,
        userSelect: editing ? 'text' : undefined,
      }}
    >
      {value || (editing ? '' : placeholder || '')}
    </span>
  )
}

export function SmartBoxCanvas({
  root,
  theme,
  layoutId,
  assetBaseUrl = '/platform/v2/planning-center',
  contentModel,
  tableHeaders,
  tableRows,
  imageOverrides,
  selectedBlockId,
  selectedBlockIds,
  onSelectBlock,
  onIconClick,
  onEditingChange,
  onTextSelectionChange,
  onBlockOverrideChange,
  onPhotoClick,
  onGraphicClick,
  onExpandTable,
  onTableNotice,
  onSplitContinuation,
  isEditor = false,
  onEditorNodePatch,
  compact = false,
  readOnly = false,
  fullBleed = false,
}: {
  root: SmartBoxNode
  theme: SlideThemeTokens
  layoutId?: string
  assetBaseUrl?: string
  contentModel?: SmartLayoutContentModel | null
  tableHeaders?: string[]
  tableRows?: string[][]
  imageOverrides?: Record<string, { url: string; filename?: string; tint?: boolean }>
  selectedBlockId?: string | null
  selectedBlockIds?: string[]
  onSelectBlock?: (nodeId: string | null, opts?: { shift?: boolean }) => void
  onIconClick?: (targetKey: string) => void
  onEditingChange?: (editing: boolean) => void
  onTextSelectionChange?: (state: CanvasTextSelectionState | null) => void
  onBlockOverrideChange?: (nodeId: string, patch: Partial<SmartBoxBlockOverride>) => void
  onPhotoClick?: (imageKey: string) => void
  onGraphicClick?: () => void
  onExpandTable?: (nodeId: string) => void
  onTableNotice?: (message: string) => void
  onSplitContinuation?: () => void
  isEditor?: boolean
  onEditorNodePatch?: (nodeId: string, patch: Partial<SmartBoxNode>) => void
  compact?: boolean
  readOnly?: boolean
  fullBleed?: boolean
}) {
  const [autoFitStep, setAutoFitStep] = useState(0)
  const [overloaded, setOverloaded] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)

  const FIT_STEPS = [1.0, 0.94, 0.88, 0.82, 0.76]
  const autoFitScale = (!compact && !isEditor) ? FIT_STEPS[Math.min(4, autoFitStep)] : 1.0
  const interactive = !compact && !readOnly

  const primary = hex(theme.accentPrimary, '#2563EB')
  const secondary = hex(theme.accentSecondary, '#0EA5E9')
  const card = hex(theme.cardBg, '#FFFFFF')
  const border = hex(theme.divider, '#DCE3EC')
  const fg = hex(theme.titleText, '#1E293B')
  const body = hex(theme.bodyText, '#334155')
  const muted = hex(theme.mutedText, '#64748B')
  const soft = hex(theme.accentSoft, '#EFF6FF')
  const darkBg = hex(theme.tableHeaderBg, '#0F172A')
  const darkFg = hex(theme.tableHeaderText, '#FFFFFF')

  const szPt = (pt: number | undefined, fallbackPt: number) => {
    const raw = (pt && Number.isFinite(pt)) ? pt : fallbackPt
    const cqw = (raw / 9.6) * autoFitScale
    const floor = compact ? 0.65 : 0.9375 // >= 9pt readability floor
    return `${Math.max(floor, cqw).toFixed(3)}cqw`
  }

  const resolveColor = (ref: string | undefined, fallback: string): string => {
    const s = String(ref || '').trim()
    if (!s || s === 'auto') return fallback
    if (s === 'transparent' || s === 'none') return 'transparent'
    if (s === 'accent1') return primary
    if (s === 'accent2') return secondary
    if (s === 'dk1') return fg
    if (s === 'dk2' || s === 'dark') return darkBg
    if (s === 'lt1' || s === 'card') return card
    if (s === 'lt2' || s === 'soft') return soft
    if (s === 'border') return border
    if (s === 'muted') return muted
    return hex(s, fallback)
  }

  const resolveShadow = (sh: SmartBlockSkin['shadow'] | undefined): string => {
    if (sh === 'none') return 'none'
    if (sh === 'soft') return '0 6px 22px rgba(70, 65, 217, 0.085), 0 1px 4px rgba(15, 23, 42, 0.04)'
    if (sh === 'md') return '0 4px 14px rgba(15, 23, 42, 0.08)'
    if (sh === 'lg') return '0 8px 24px rgba(15, 23, 42, 0.14)'
    if (sh === 'sm') return '0 2px 6px rgba(15, 23, 42, 0.05)'
    return 'none'
  }

  const assetUrl = (assetPath: string | undefined, tintRole?: string): string => {
    if (!layoutId || !assetPath) return ''
    const p1 = primary.replace(/^#/, '')
    const p2 = secondary.replace(/^#/, '')
    const dk = fg.replace(/^#/, '')
    const qs = new URLSearchParams()
    if (tintRole && tintRole !== 'none') {
      const targetHex = tintRole === 'accent2' ? p2 : tintRole === 'dk1' ? dk : tintRole === 'lt1' ? 'FFFFFF' : p1
      qs.set('tint', targetHex)
      qs.set('accent2', p2)
      qs.set('dark', dk)
    }
    const qstr = qs.toString()
    return `${assetBaseUrl}/layouts/${encodeURIComponent(layoutId)}/elastic-asset/${encodeURIComponent(assetPath)}${qstr ? `?${qstr}` : ''}`
  }

  const renderInlineSvg = (rawSvg: string) =>
    rawSvg
      .replace(/\{\{accent1\}\}|\{\{ACCENT1\}\}|var\(--accent1\)/g, primary)
      .replace(/\{\{accent2\}\}|\{\{ACCENT2\}\}|var\(--accent2\)/g, secondary)
      .replace(/\{\{dk1\}\}|\{\{DK1\}\}|var\(--dk1\)/g, fg)
      .replace(/currentColor/g, primary)

  // Two-stage 16:9 overflow detection
  const contentSig = JSON.stringify({
    r: root,
    b: contentModel?.blocks || null,
    h: contentModel?.headline || '',
    i: contentModel?.items || null,
    s: contentModel?.blockSkins || null,
  })

  useEffect(() => {
    setAutoFitStep(0)
    setOverloaded(false)
  }, [contentSig])

  useLayoutEffect(() => {
    if (compact || isEditor) {
      setOverloaded(false)
      return
    }
    const el = rootRef.current
    if (!el) return
    const overflowPx = el.scrollHeight - el.clientHeight
    const threshold = fullBleed ? 16 : 12
    if (overflowPx > threshold) {
      if (autoFitStep < 4) setAutoFitStep(s => s + 1)
      else setOverloaded(true)
    } else {
      setOverloaded(false)
    }
  }, [contentSig, autoFitStep, compact, isEditor, fullBleed])

  const effectiveSkin = (node: SmartBoxNode): SmartBlockSkin => {
    const ov = !isEditor ? contentModel?.blockSkins?.[node.id] : undefined
    return { ...(node.skin || {}), ...(ov || {}) }
  }

  const skinForKey = (key: string, base?: SmartBlockSkin): SmartBlockSkin => {
    const ov = !isEditor ? contentModel?.blockSkins?.[key] : undefined
    return { ...(base || {}), ...(ov || {}) }
  }

  const activeIds = selectedBlockIds && selectedBlockIds.length > 0
    ? selectedBlockIds
    : (selectedBlockId ? [selectedBlockId] : [])
  const isKeySelected = (key: string) => !compact && activeIds.includes(key)
  const isKeySingleSelected = (key: string) => !compact && activeIds.length === 1 && activeIds[0] === key
  const isKeyMultiSelected = (key: string) => !compact && activeIds.length > 1 && activeIds.includes(key)

  const offsetCss = (sk?: SmartBlockSkin | null): CSSProperties => {
    const out: CSSProperties = {}
    const dx = sk?.offsetXPct || 0
    const dy = sk?.offsetYPct || 0
    if (dx || dy || sk?.rotation) {
      out.transform = `translate(${dx}cqw, ${(dy * 0.5625).toFixed(3)}cqw) rotate(${sk?.rotation || 0}deg)`
      out.position = 'relative'
      out.zIndex = sk?.zIndex ?? 12
    } else if (sk?.zIndex !== undefined) {
      out.position = 'relative'
      out.zIndex = sk.zIndex
    }
    if (sk?.widthPct && sk.widthPct > 0) {
      out.width = `${sk.widthPct}cqw`
      out.minWidth = `${sk.widthPct}cqw`
      out.maxWidth = `${sk.widthPct}cqw`
      out.flex = '0 0 auto'
    }
    if (sk?.heightPct && sk.heightPct > 0) {
      const hCqw = `${(sk.heightPct * 0.5625).toFixed(3)}cqw`
      out.height = hCqw
      out.minHeight = hCqw
      out.flexShrink = 0
    }
    return out
  }

  const selAttrs = (key: string, label: string) =>
    !compact && (isEditor || interactive)
      ? {
          'data-sel-key': key,
          'data-sel-label': label,
          'data-sel-active': isKeySingleSelected(key) ? 'true' : undefined,
          'data-sel-multi': isKeyMultiSelected(key) ? 'true' : undefined,
        }
      : {}

  const selOutline = (key: string): CSSProperties =>
    !compact && isEditor && isKeySelected(key)
      ? { outline: `2px solid ${primary}`, outlineOffset: 1, borderRadius: '0.35cqw' }
      : {}

  const selectTarget = (key: string, shift = false) => {
    if (!compact && (isEditor || interactive)) onSelectBlock?.(key, { shift })
  }

  const effectiveBlock = (node: SmartBoxNode): SmartBoxBlockOverride => {
    if (isEditor) return {}
    return contentModel?.blocks?.[node.id] || {}
  }

  const commitNode = (node: SmartBoxNode, patch: Partial<SmartBoxBlockOverride>) => {
    if (isEditor && onEditorNodePatch) {
      const nodePatch: Partial<SmartBoxNode> = {}
      if (patch.title !== undefined) nodePatch.title = patch.title
      if (patch.text !== undefined) nodePatch.text = patch.text
      if (patch.runs !== undefined) nodePatch.runs = patch.runs
      if (patch.overlayTitle !== undefined) nodePatch.overlayTitle = patch.overlayTitle
      if (patch.items !== undefined) nodePatch.items = patch.items
      if (patch.children !== undefined) nodePatch.children = patch.children
      if (patch.tags !== undefined) nodePatch.tags = patch.tags
      onEditorNodePatch(node.id, nodePatch)
    } else if (onBlockOverrideChange) {
      onBlockOverrideChange(node.id, patch)
    }
  }

  const surfaceCss = (sk: SmartBlockSkin, defaults?: Partial<SmartBlockSkin>): CSSProperties => {
    const m: SmartBlockSkin = { ...(defaults || {}), ...sk }
    const bgCss: CSSProperties = m.gradient
      ? { backgroundImage: `linear-gradient(${m.gradient.angle ?? 135}deg, ${resolveColor(m.gradient.from, soft)}, ${resolveColor(m.gradient.to, card)})` }
      : { backgroundColor: resolveColor(m.bg, 'transparent') }
    const hasBorder = m.borderColor && m.borderColor !== 'none' && (m.borderWidthPx ?? 1) > 0
    const bdr = hasBorder
      ? `${m.borderWidthPx ?? 1}px ${m.borderStyle || 'solid'} ${resolveColor(m.borderColor, border)}`
      : 'none'
    const bar = m.accentBar && m.accentBar.pos !== 'none' ? m.accentBar : null
    const barClr = bar ? resolveColor(bar.color, primary) : primary
    const barTh = bar ? `${(bar.thicknessCqw ?? 0.36).toFixed(2)}cqw` : '0'
    return {
      ...bgCss,
      borderRadius: m.radiusCqw !== undefined ? `${m.radiusCqw}cqw` : '0.6cqw',
      border: bdr,
      ...(bar?.pos === 'top' ? { borderTop: `${barTh} solid ${barClr}` } : {}),
      ...(bar?.pos === 'left' ? { borderLeft: `${barTh} solid ${barClr}` } : {}),
      ...(bar?.pos === 'bottom' ? { borderBottom: `${barTh} solid ${barClr}` } : {}),
      boxShadow: resolveShadow(m.shadow),
      boxSizing: 'border-box',
    }
  }

  const renderConnector = (kind: SmartBoxNode['connector'], key: string, color: string) => {
    if (!kind || kind === 'none') return null
    return (
      <div
        key={key}
        aria-hidden="true"
        style={{
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 0.25cqw',
          color,
        }}
      >
        {kind === 'triple-chevron' ? (
          <svg viewBox="0 0 36 20" style={{ width: '2.4cqw', height: '1.35cqw', display: 'block' }}>
            <path d="M2 2l7 8-7 8h5l7-8-7-8H2zm11 0l7 8-7 8h5l7-8-7-8h-5zm11 0l7 8-7 8h5l7-8-7-8h-5z" fill={color} opacity="0.82" />
          </svg>
        ) : kind === 'chevron' ? (
          <svg viewBox="0 0 24 24" style={{ width: '1.5cqw', height: '1.5cqw', display: 'block' }}>
            <path d="M5 4l9 8-9 8h5l9-8-9-8H5z" fill={color} opacity="0.78" />
          </svg>
        ) : kind === 'line' ? (
          <div style={{ width: '1.6cqw', height: '0.22cqw', borderRadius: 99, backgroundColor: color, opacity: 0.6 }} />
        ) : (
          <svg viewBox="0 0 24 24" style={{ width: '1.6cqw', height: '1.6cqw', display: 'block' }}>
            <path d="M3 10h11V6l7 6-7 6v-4H3v-4z" fill={color} opacity="0.78" />
          </svg>
        )}
      </div>
    )
  }

  const wrapSelectable = (
    node: SmartBoxNode,
    children: React.ReactNode,
    outerStyle: CSSProperties,
    selectable = true,
    constrainToParent = false,
  ) => {
    const nodeLbl = node.label || node.title || SMART_BOX_TYPE_LABELS[node.type] || node.type
    const isSel = selectable && isKeySelected(node.id)
    const skin = effectiveSkin(node)
    const nodeOff = !isEditor ? offsetCss(skin) : {}
    const boundedWidth = skin.widthPct ? `min(100%, ${skin.widthPct}cqw)` : '100%'
    const boundedHeight = skin.heightPct ? `min(100%, ${skin.heightPct * 0.5625}cqw)` : '100%'
    const bounds: CSSProperties = constrainToParent ? {
      width: boundedWidth,
      minWidth: 0,
      maxWidth: '100%',
      height: boundedHeight,
      minHeight: 0,
      maxHeight: '100%',
      alignSelf: 'flex-start',
      transform: skin.rotation ? `rotate(${skin.rotation}deg)` : undefined,
      left: `clamp(0px, ${skin.offsetXPct || 0}cqw, calc(100% - ${boundedWidth}))`,
      top: `clamp(0px, ${(skin.offsetYPct || 0) * 0.5625}cqw, calc(100% - ${boundedHeight}))`,
    } : {}
    return (
      <div
        key={node.id}
        data-smart-block-id={selectable ? node.id : undefined}
        data-smart-block-type={node.type}
        {...(selectable ? selAttrs(node.id, nodeLbl) : {})}
        onClick={
          selectable && (isEditor || (interactive && onSelectBlock))
            ? e => {
                e.stopPropagation()
                selectTarget(node.id, e.shiftKey || e.metaKey || e.ctrlKey)
              }
            : undefined
        }
        style={{
          ...outerStyle,
          position: 'relative',
          ...nodeOff,
          ...bounds,
          outline: isEditor && isSel ? `2px solid ${primary}` : undefined,
          outlineOffset: isEditor && isSel ? 1 : undefined,
        }}
      >
        {children}
      </div>
    )
  }

  const padCss = (node: SmartBoxNode, sk: SmartBlockSkin, fallback = 0): string | undefined => {
    if (Array.isArray(node.pad) && node.pad.length === 4) {
      return `${node.pad[0]}cqw ${node.pad[1]}cqw ${node.pad[2]}cqw ${node.pad[3]}cqw`
    }
    const p = node.paddingCqw ?? sk.paddingCqw ?? fallback
    return p ? `${p}cqw` : undefined
  }

  const mapJustify = (j: SmartBoxNode['justify']): CSSProperties['justifyContent'] => {
    if (j === 'center') return 'center'
    if (j === 'end') return 'flex-end'
    if (j === 'between') return 'space-between'
    if (j === 'start') return 'flex-start'
    return undefined
  }

  const mapAlign = (a: SmartBoxNode['align']): CSSProperties['alignItems'] => {
    if (a === 'center') return 'center'
    if (a === 'end') return 'flex-end'
    if (a === 'start') return 'flex-start'
    if (a === 'stretch') return 'stretch'
    return undefined
  }

  const renderNode = (node: SmartBoxNode, parentDir: 'v' | 'h', isRoot = false): React.ReactNode => {
    if (!isRoot && !isEditor && contentModel?.hiddenBlocks?.[node.id]) return null
    const sk = effectiveSkin(node)
    const ov = effectiveBlock(node)
    const isFill = isRoot || node.heightMode === 'fill'
    const weight = node.weight ?? 1
    const baseFlex: CSSProperties =
      parentDir === 'h'
        ? {
            flex: node.widthCqw ? '0 0 auto' : (node.heightMode === 'hug' && node.weight === undefined ? '0 0 auto' : `${weight} 1 0%`),
            width: node.widthCqw ? `${node.widthCqw}cqw` : (node.widthPct ? `${node.widthPct}%` : undefined),
            height: node.heightCqw ? `${node.heightCqw}cqw` : undefined,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
          }
        : {
            flex: node.heightCqw ? '0 0 auto' : (isFill ? `${weight} 1 0%` : '0 0 auto'),
            minHeight: 0,
            width: node.widthCqw ? `${node.widthCqw}cqw` : (node.widthPct ? `${node.widthPct}%` : '100%'),
            height: node.heightCqw ? `${node.heightCqw}cqw` : undefined,
            alignSelf: (node.widthPct || node.widthCqw) ? (node.align === 'start' ? 'flex-start' : node.align === 'end' ? 'flex-end' : 'center') : (node.align || 'stretch'),
            display: 'flex',
            flexDirection: 'column',
          }

    // 0A. FRAME (Universal Figma Auto-Layout container)
    if (node.type === 'frame') {
      const dir: 'v' | 'h' = node.direction === 'h' ? 'h' : 'v'
      const gap = node.gapCqw ?? 0
      const hasVisual = Boolean(sk.bg || sk.gradient || (sk.borderColor && sk.borderColor !== 'none') || (sk.shadow && sk.shadow !== 'none') || node.label)
      const rootSurf = surfaceCss(sk, { bg: 'transparent', borderColor: 'none', borderWidthPx: 0, shadow: 'none', radiusCqw: 0 })
      if (isRoot && fullBleed) {
        rootSurf.borderRadius = 0
      }
      return wrapSelectable(
        node,
        <div
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            display: 'flex',
            flexDirection: dir === 'h' ? 'row' : 'column',
            justifyContent: mapJustify(node.justify),
            alignItems: mapAlign(node.align) || (dir === 'h' ? 'stretch' : undefined),
            gap: gap ? `${gap}cqw` : undefined,
            padding: padCss(node, sk, 0),
            overflow: node.overflow === 'hidden' || (isRoot && fullBleed) ? 'hidden' : undefined,
            ...rootSurf,
          }}
        >
          {(ov.children ?? node.children ?? []).map(ch => renderNode(ch, dir))}
        </div>,
        baseFlex,
        hasVisual,
      )
    }

    // 0B. TEXT (9~180pt unified single-box rich text block — WPS-style inline range formatting, ZERO fragmented boxes!)
    if (node.type === 'text') {
      const effRuns = ov.runs !== undefined ? ov.runs : (ov.text !== undefined ? undefined : node.runs)
      const effText = ov.text ?? node.text ?? ''
      const primaryRun = node.runs?.find(r => !r.bold && (r.pt || r.color)) ?? node.runs?.[0]
      const runsAllBold = Boolean(node.runs?.length && node.runs.every(r => !String(r.text || '').trim() || r.bold))
      const basePt = sk.bodyPt ?? node.pt ?? primaryRun?.pt ?? node.runs?.[0]?.pt ?? 12
      const baseBold = sk.bold ?? node.bold ?? runsAllBold
      const baseUnderline = Boolean(sk.underline)
      const baseColor = resolveColor(sk.textColor || node.color || primaryRun?.color || node.runs?.[0]?.color, body)
      const baseLh = sk.lineHeight ?? node.lineHeight ?? 1.42
      const baseAlign = sk.align || 'left'
      return wrapSelectable(
        node,
        <BoxInlineRichText
          targetKey={node.id}
          runs={effRuns}
          plainText={effText}
          placeholder={!isEditor && interactive ? '双击输入文字…' : ''}
          editable={!isEditor && interactive}
          isSelected={isKeySingleSelected(node.id)}
          basePt={basePt}
          baseBold={baseBold}
          baseUnderline={baseUnderline}
          baseColor={baseColor}
          resolveColor={resolveColor}
          szPt={szPt}
          ariaLabel={`编辑 ${node.label || '文本'}`}
          onSelect={sh => selectTarget(node.id, sh)}
          onEditingChange={onEditingChange}
          onTextSelectionChange={onTextSelectionChange}
          onCommit={({ runs: nextRuns, text: nextText }) => {
            const hasInlineStyle = nextRuns.some(
              r => r.bold !== undefined || r.italic !== undefined || r.underline !== undefined || Boolean(r.color) || r.pt !== undefined,
            )
            if (hasInlineStyle || (effRuns && effRuns.length > 0)) {
              commitNode(node, { runs: nextRuns, text: nextText })
            } else {
              commitNode(node, { text: nextText, runs: undefined })
            }
          }}
          style={{
            padding: padCss(node, sk, 0),
            textAlign: baseAlign,
            fontSize: szPt(basePt, 12),
            fontWeight: baseBold ? 700 : 400,
            textDecoration: baseUnderline ? 'underline' : undefined,
            color: baseColor,
            lineHeight: baseLh,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            width: '100%',
            height: sk.heightPct ? '100%' : undefined,
            ...surfaceCss(sk, { bg: 'transparent', borderColor: 'none', borderWidthPx: 0, shadow: 'none', radiusCqw: 0 }),
          }}
        />,
        baseFlex,
        true,
      )
    }

    // 0C. SHAPE (pill / circle / dot / rect / hline / vline / chevron decorative or badge element)
    if (node.type === 'shape') {
      const kind = node.shapeKind || 'pill'
      if (kind === 'hline') {
        const clr = resolveColor(sk.bg || node.color || 'border', border)
        return wrapSelectable(
          node,
          <div style={{ width: '100%', height: `${node.heightCqw ?? 0.14}cqw`, backgroundColor: clr, borderRadius: 99 }} />,
          { ...baseFlex, flex: '0 0 auto' },
          false,
        )
      }
      if (kind === 'vline') {
        const clr = resolveColor(sk.bg || node.color || 'accent1', primary)
        return wrapSelectable(
          node,
          <div style={{ width: `${node.widthCqw ?? 0.16}cqw`, height: node.heightCqw ? `${node.heightCqw}cqw` : '100%', flex: node.heightCqw ? '0 0 auto' : 1, backgroundColor: clr, borderRadius: 99, alignSelf: 'center' }} />,
          { ...baseFlex, flex: node.heightCqw ? '0 0 auto' : '1 1 0%', width: `${node.widthCqw ?? 0.16}cqw`, alignSelf: 'center' },
          false,
        )
      }
      if (kind === 'dot') {
        const sz = node.widthCqw ?? node.heightCqw ?? 0.72
        const clr = resolveColor(sk.bg || node.color || 'accent1', primary)
        return wrapSelectable(
          node,
          <div
            style={{
              width: `${sz}cqw`,
              height: `${sz}cqw`,
              borderRadius: '9999px',
              backgroundColor: clr,
              border: sk.borderColor && sk.borderColor !== 'none' ? `${sk.borderWidthPx ?? 1.5}px solid ${resolveColor(sk.borderColor, primary)}` : undefined,
              flexShrink: 0,
            }}
          />,
          { ...baseFlex, flex: '0 0 auto', width: `${sz}cqw`, height: `${sz}cqw`, alignSelf: 'center' },
          false,
        )
      }
      const effText = ov.text ?? node.text ?? ''
      const ovIcon = typeof ov.iconId === 'string' && ov.iconId.trim() ? ov.iconId.trim() : ''
      const effIconId = ovIcon || node.iconId
      const icUrl = !ovIcon && node.iconAsset ? assetUrl(node.iconAsset, node.iconTint || 'accent1') : ''
      const hasIcon = Boolean(icUrl || effIconId)
      const isIconOnly = hasIcon && !effText
      const iconKey = `sub:${node.id}:0:icon`
      const isDarkShape = sk.bg === 'accent1' || sk.bg === 'accent2' || sk.bg === 'dark' || sk.bg === 'dk2' || Boolean(sk.gradient)
      const txtClr = resolveColor(sk.textColor || node.color, isDarkShape ? '#FFFFFF' : fg)
      const defRadius = kind === 'circle' ? 99 : (kind === 'pill' ? 3.2 : 0.65)
      const iconVisual = icUrl ? (
        <img src={icUrl} alt="" style={{ width: '1.8cqw', height: '1.8cqw', objectFit: 'contain', flexShrink: 0 }} />
      ) : effIconId ? (
        <BoxThemeIcon iconId={effIconId} color={txtClr} sizeCqw={Math.min(2.6, (node.widthCqw || 3.2) * 0.56)} />
      ) : null
      const clickIcon = (e: React.MouseEvent) => {
        e.stopPropagation()
        selectTarget(iconKey, e.shiftKey)
        if (!e.shiftKey) onIconClick?.(iconKey)
      }
      const canClickShapeIcon = !compact && (isEditor || interactive)
      return wrapSelectable(
        node,
        <div
          role={canClickShapeIcon && isIconOnly ? 'button' : undefined}
          title={canClickShapeIcon && isIconOnly ? '单击从 42 套矢量图标库更换图标' : undefined}
          {...(isIconOnly ? selAttrs(iconKey, `${node.label || '矢量图标'} · 点击更换`) : {})}
          onClick={canClickShapeIcon && isIconOnly ? clickIcon : undefined}
          style={{
            flex: 1,
            width: '100%',
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.45cqw',
            padding: padCss(node, sk, kind === 'circle' ? 0 : 0.45),
            fontSize: szPt(sk.bodyPt ?? node.pt, 12),
            fontWeight: (sk.bold ?? node.bold ?? true) ? 700 : 400,
            color: txtClr,
            lineHeight: sk.lineHeight ?? 1.2,
            textAlign: sk.align || 'center',
            whiteSpace: 'pre-wrap',
            cursor: canClickShapeIcon && isIconOnly ? 'pointer' : undefined,
            ...surfaceCss(sk, { bg: 'accent1', borderColor: 'none', borderWidthPx: 0, radiusCqw: defRadius, shadow: 'none' }),
            ...(kind === 'circle' ? { borderRadius: '9999px' } : {}),
            ...(isIconOnly ? selOutline(iconKey) : {}),
          }}
        >
          {hasIcon ? (
            isIconOnly ? (
              iconVisual
            ) : (
              <div
                role={canClickShapeIcon ? 'button' : undefined}
                title={canClickShapeIcon ? '单击从 42 套矢量图标库更换图标' : undefined}
                {...selAttrs(iconKey, `${node.label || effText || '图形'} · 图标`)}
                onClick={canClickShapeIcon ? clickIcon : undefined}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: canClickShapeIcon ? 'pointer' : undefined, ...selOutline(iconKey) }}
              >
                {iconVisual}
              </div>
            )
          ) : null}
          {effText ? (
            <BoxInlineText
              value={effText}
              editable={!isEditor && interactive}
              isSelected={isKeySingleSelected(node.id)}
              accentColor={txtClr}
              ariaLabel={`编辑图形文字 ${node.label || effText}`}
              onSelect={sh => selectTarget(node.id, sh)}
              onEditingChange={onEditingChange}
              onCommit={v => commitNode(node, { text: v })}
            />
          ) : null}
        </div>,
        baseFlex,
        true,
      )
    }

    // 0D. REPEAT (Elastic Repeatable Custom Card Grid/Row/Col — delete 1 card -> rest stretch evenly!)
    if (node.type === 'repeat') {
      const shownChildren = ov.children ?? node.children ?? []
      const dir = node.direction || 'row'
      const gap = node.gapCqw ?? 1.1
      const colCount = dir === 'col'
        ? 1
        : (node.columns && node.columns > 0 ? Math.min(node.columns, Math.max(1, shownChildren.length)) : Math.max(1, shownChildren.length))
      return wrapSelectable(
        node,
        <div
          style={
            dir === 'col'
              ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: `${gap}cqw` }
              : {
                  flex: 1,
                  minHeight: 0,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`,
                  gap: `${gap}cqw`,
                  alignItems: 'stretch',
                }
          }
        >
          {shownChildren.map((child, idx) => {
            const itemKey = `item:${node.id}:${idx}`
            const repOff = !isEditor ? offsetCss(skinForKey(itemKey)) : {}
            return (
              <div
                key={child.id || `rep-${idx}`}
                data-box-card-idx={idx}
                {...selAttrs(itemKey, child.label || `卡片 ${idx + 1}`)}
                onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(itemKey, e.shiftKey) } : undefined}
                style={{
                  minWidth: 0,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  flex: dir === 'col' && child.heightMode === 'fill' ? '1 1 0%' : undefined,
                  ...repOff,
                  ...selOutline(itemKey),
                }}
              >
                {renderNode(child, 'v')}
              </div>
            )
          })}
        </div>,
        baseFlex,
        true,
      )
    }

    // 1. VSTACK container
    if (node.type === 'vstack') {
      const pad = node.paddingCqw ?? sk.paddingCqw ?? 0
      const gap = node.gapCqw ?? 0.95
      return wrapSelectable(
        node,
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: `${gap}cqw`,
            padding: pad ? `${pad}cqw` : undefined,
            ...surfaceCss(sk, { bg: 'transparent', borderColor: 'none', shadow: 'none', radiusCqw: 0 }),
          }}
        >
          {(node.children || []).map(ch => renderNode(ch, 'v'))}
        </div>,
        baseFlex,
        false,
      )
    }

    // 2. HSTACK container
    if (node.type === 'hstack') {
      const pad = node.paddingCqw ?? sk.paddingCqw ?? 0
      const gap = node.gapCqw ?? 1.15
      return wrapSelectable(
        node,
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'row',
            alignItems: node.align || 'stretch',
            gap: `${gap}cqw`,
            padding: pad ? `${pad}cqw` : undefined,
            ...surfaceCss(sk, { bg: 'transparent', borderColor: 'none', shadow: 'none', radiusCqw: 0 }),
          }}
        >
          {(node.children || []).map(ch => renderNode(ch, 'h'))}
        </div>,
        baseFlex,
        false,
      )
    }

    // 3. GROUP titled outer container card (e.g. P1 '产品组成', '核心亮点')
    if (node.type === 'group') {
      const pad = node.paddingCqw ?? sk.paddingCqw ?? 1.0
      const gap = node.gapCqw ?? 0.72
      const gTitle = ov.title ?? node.title ?? ''
      const ovIcon = typeof ov.iconId === 'string' && ov.iconId.trim() ? ov.iconId.trim() : ''
      const effIconId = ovIcon || node.iconId
      const icUrl = !ovIcon ? assetUrl(node.iconAsset, node.iconTint || 'accent1') : ''
      const iconKey = `sub:${node.id}:0:icon`
      return wrapSelectable(
        node,
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: `${gap}cqw`,
            padding: `${pad}cqw`,
            ...surfaceCss(sk, { bg: 'card', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.7, shadow: 'sm' }),
          }}
        >
          {gTitle ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55cqw', flexShrink: 0 }}>
              {(icUrl || effIconId) ? (
                <div
                  role={!compact && (isEditor || interactive) ? 'button' : undefined}
                  title={!compact && (isEditor || interactive) ? '单击更换矢量图标' : undefined}
                  {...selAttrs(iconKey, `${gTitle || '分组'} · 图标`)}
                  onClick={
                    !compact && (isEditor || interactive)
                      ? e => {
                          e.stopPropagation()
                          selectTarget(iconKey, e.shiftKey)
                          if (!e.shiftKey) onIconClick?.(iconKey)
                        }
                      : undefined
                  }
                  style={{ display: 'inline-flex', cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined, ...selOutline(iconKey) }}
                >
                  {icUrl ? (
                    <img src={icUrl} alt="" style={{ width: '1.75cqw', height: '1.75cqw', objectFit: 'contain', flexShrink: 0 }} />
                  ) : effIconId ? (
                    <BoxThemeIcon iconId={effIconId} color={sk.textColor && sk.textColor !== 'auto' ? resolveColor(sk.textColor, primary) : primary} sizeCqw={1.55} />
                  ) : null}
                </div>
              ) : null}
              <div style={{ fontSize: szPt(sk.titlePt, 13), fontWeight: 800, color: sk.textColor && sk.textColor !== 'auto' ? resolveColor(sk.textColor, primary) : primary, lineHeight: 1.2 }}>
                <BoxInlineText
                  value={gTitle}
                  editable={!isEditor && interactive}
                  accentColor={primary}
                  ariaLabel={`编辑分组标题 ${node.label || gTitle}`}
                  onSelect={() => selectTarget(node.id)}
                  onCommit={v => commitNode(node, { title: v })}
                />
              </div>
            </div>
          ) : null}
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: `${gap}cqw` }}>
            {(node.children || []).map(ch => renderNode(ch, 'v'))}
          </div>
        </div>,
        baseFlex,
        true,
      )
    }

    // 4. SPLIT-BAR ([icon] [bold accent label] | [body text]) — 1:1 for P1 项目定义/需求来源 & P3 平台概述
    if (node.type === 'split-bar') {
      const lbl = ov.title ?? node.title ?? ''
      const txt = ov.text ?? (node.semanticRole === 'summary' && contentModel?.headline ? contentModel.headline : node.text) ?? ''
      const ovIcon = typeof ov.iconId === 'string' && ov.iconId.trim() ? ov.iconId.trim() : ''
      const effIconId = ovIcon || node.iconId
      const icUrl = !ovIcon ? assetUrl(node.iconAsset, node.iconTint || 'accent1') : ''
      const pad = node.paddingCqw ?? sk.paddingCqw ?? 0.85
      const textClr = sk.textColor && sk.textColor !== 'auto' ? resolveColor(sk.textColor, fg) : fg
      const iconKey = `sub:${node.id}:0:icon`
      const titleKey = `sub:${node.id}:0:title`
      const titleSk = skinForKey(titleKey, { textColor: 'accent1', titlePt: sk.titlePt })
      return wrapSelectable(
        node,
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.9cqw',
            padding: `${pad}cqw ${pad * 1.35}cqw`,
            ...surfaceCss(sk, { bg: 'card', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.7, shadow: 'sm' }),
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.55cqw',
              flexShrink: 0,
              minWidth: node.titleWidthCqw ? `${node.titleWidthCqw}cqw` : undefined,
            }}
          >
            {(icUrl || effIconId) ? (
              <div
                role={!compact && (isEditor || interactive) ? 'button' : undefined}
                title={!compact && (isEditor || interactive) ? '单击更换矢量图标' : undefined}
                {...selAttrs(iconKey, `${lbl || '标题栏'} · 图标`)}
                onClick={
                  !compact && (isEditor || interactive)
                    ? e => {
                        e.stopPropagation()
                        selectTarget(iconKey, e.shiftKey)
                        if (!e.shiftKey) onIconClick?.(iconKey)
                      }
                    : undefined
                }
                style={{ display: 'inline-flex', cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined, ...selOutline(iconKey) }}
              >
                {icUrl ? (
                  <img src={icUrl} alt="" style={{ width: '2.0cqw', height: '2.0cqw', objectFit: 'contain', flexShrink: 0 }} />
                ) : effIconId ? (
                  <BoxThemeIcon iconId={effIconId} color={primary} sizeCqw={1.75} />
                ) : null}
              </div>
            ) : null}
            <div
              {...selAttrs(titleKey, `${lbl || '标题栏'} · 标题`)}
              onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(titleKey, e.shiftKey) } : undefined}
              style={{
                fontSize: szPt(titleSk.bodyPt ?? titleSk.titlePt ?? sk.titlePt, 13),
                fontWeight: titleSk.bold === false ? 500 : 800,
                color: titleSk.textColor && titleSk.textColor !== 'auto' ? resolveColor(titleSk.textColor, primary) : primary,
                whiteSpace: 'nowrap',
                lineHeight: 1.25,
                ...(!isEditor ? offsetCss(titleSk) : {}),
                ...selOutline(titleKey),
              }}
            >
              <BoxInlineText
                value={lbl}
                editable={!isEditor && interactive}
                isSelected={isKeySingleSelected(titleKey)}
                accentColor={primary}
                ariaLabel={`编辑标签 ${node.label || lbl}`}
                onSelect={sh => selectTarget(titleKey, sh)}
                onEditingChange={onEditingChange}
                onCommit={v => commitNode(node, { title: v })}
              />
            </div>
          </div>
          {node.showDivider !== false ? (
            <div style={{ width: '1.5px', alignSelf: 'stretch', minHeight: '1.8cqw', backgroundColor: `color-mix(in srgb, ${primary} 55%, ${border})`, flexShrink: 0 }} />
          ) : null}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: szPt(sk.bodyPt, 10.5),
              fontWeight: sk.bold ? 700 : 400,
              color: textClr,
              lineHeight: sk.lineHeight ?? 1.48,
              textAlign: sk.align || 'left',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            <BoxInlineText
              value={txt}
              placeholder="点击输入正文…"
              editable={!isEditor && interactive}
              multiline
              accentColor={primary}
              ariaLabel={`编辑内容 ${node.label || lbl}`}
              onSelect={() => selectTarget(node.id)}
              onCommit={v => commitNode(node, { text: v })}
            />
          </div>
        </div>,
        baseFlex,
        true,
      )
    }

    // 5. BANNER (plain borderless paragraph / dashed source bar / meta tag / dark bar)
    if (node.type === 'banner') {
      const txt = ov.text ?? (node.semanticRole === 'summary' && contentModel?.headline ? contentModel.headline : node.text) ?? ''
      const v = node.variant || 'soft'
      const isDark = v === 'dark' || sk.bg === 'dark' || sk.bg === 'dk2'
      const isPlain = v === 'plain' || v === 'meta'
      const defaults: Partial<SmartBlockSkin> =
        v === 'dashed'
          ? { bg: 'card', borderColor: 'accent1', borderWidthPx: 1.5, borderStyle: 'dashed', radiusCqw: 0.55, shadow: 'none', align: 'center', bold: true }
          : v === 'plain'
            ? { bg: 'transparent', borderColor: 'none', borderWidthPx: 0, shadow: 'none', radiusCqw: 0 }
            : v === 'meta'
              ? { bg: 'transparent', borderColor: 'none', borderWidthPx: 0, shadow: 'none', radiusCqw: 0, align: 'left', textColor: 'accent1' }
              : isDark
                ? { bg: 'dark', borderColor: 'none', radiusCqw: 0.75 }
                : { bg: 'soft', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.7 }
      const pad = node.paddingCqw ?? sk.paddingCqw ?? (isPlain ? 0.25 : 0.75)
      const txtClr = sk.textColor && sk.textColor !== 'auto'
        ? resolveColor(sk.textColor, isDark ? darkFg : fg)
        : v === 'meta'
          ? primary
          : isDark
            ? darkFg
            : fg
      return wrapSelectable(
        node,
        <div
          style={{
            padding: `${pad}cqw ${isPlain ? pad : pad * 1.4}cqw`,
            textAlign: sk.align || defaults.align || 'left',
            fontSize: szPt(sk.bodyPt, v === 'plain' ? 12.5 : v === 'meta' ? 11.5 : 11),
            fontWeight: (sk.bold ?? defaults.bold) ? 700 : 400,
            color: txtClr,
            lineHeight: sk.lineHeight ?? (v === 'plain' ? 1.58 : 1.42),
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            ...surfaceCss(sk, defaults),
          }}
        >
          <BoxInlineText
            value={txt}
            placeholder={interactive ? '点击输入文字…' : ''}
            editable={interactive}
            multiline
            accentColor={primary}
            ariaLabel={`编辑 ${node.label || '说明文字'}`}
            onCommit={val => commitNode(node, { text: val })}
          />
        </div>,
        baseFlex,
        true,
      )
    }

    // 6. TIER-CARDS (1:1 horizontal elastic cards with custom badge + optional per-card left thumbnail!)
    if (node.type === 'tier-cards') {
      const baseItems: SmartBoxItem[] = (ov.items ?? (node.semanticRole === 'primary-list' && contentModel?.items && contentModel.items.length > 0 ? contentModel.items : node.items) ?? []) as SmartBoxItem[]
      const shown = baseItems.length > 0 ? baseItems : [{ badge: '模块', title: '标题', desc: '要点说明' }]
      const useConn = Boolean(node.connector && node.connector !== 'none' && shown.length <= 5)
      const commitCardItem = (idx: number, patch: Partial<SmartBoxItem>) => {
        const next = shown.map((x, i) => (i === idx ? { ...x, ...patch } : { ...x }))
        commitNode(node, { items: next })
      }
      const gap = node.gapCqw ?? 0.9
      const colCount = (!useConn && node.columns && node.columns > 0)
        ? Math.min(node.columns, Math.max(1, shown.length))
        : Math.max(1, shown.length)
      return wrapSelectable(
        node,
        <div
          style={
            useConn
              ? { flex: 1, minHeight: 0, display: 'flex', alignItems: 'stretch', gap: '0.25cqw' }
              : {
                  flex: 1,
                  minHeight: 0,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`,
                  gap: `${gap}cqw`,
                  alignItems: 'stretch',
                }
          }
        >
          {shown.map((it, idx) => {
            const itemKey = `item:${node.id}:${idx}`
            const badgeKey = `sub:${node.id}:${idx}:badge`
            const titleKey = `sub:${node.id}:${idx}:title`
            const descKey = `sub:${node.id}:${idx}:desc`
            const iconKey = `sub:${node.id}:${idx}:icon`
            const cSkin: SmartBlockSkin = skinForKey(itemKey, { ...sk, ...(it.skin || {}) })
            const bSk = skinForKey(badgeKey)
            const tSk = skinForKey(titleKey)
            const dSk = skinForKey(descKey)
            const acc = it.tone === 'accent2' ? secondary : primary
            const pad = cSkin.paddingCqw ?? 0.85
            const imgKey = `card:${node.id}:${idx}`
            const cardThumb = !isEditor ? (imageOverrides?.[imgKey] || contentModel?.images?.[imgKey]) : undefined
            const defaultThumbUrl = it.thumbAsset ? assetUrl(it.thumbAsset, 'none') : ''
            const resolvedThumbUrl = cardThumb?.url || defaultThumbUrl
            const showThumb = it.showThumb !== false && (Boolean(it.showThumb) || Boolean(resolvedThumbUrl) || node.thumbPosition === 'left' || node.thumbPosition === 'top')
            const isLeftThumb = showThumb && (node.thumbPosition !== 'top')
            const cardIconUrl = !it.iconId && it.iconAsset ? assetUrl(it.iconAsset, it.iconTint || 'accent1') : ''
            const hasCardIcon = Boolean(cardIconUrl || it.iconId)
            const hasDescText = Boolean(it.desc && it.desc.trim().length > 0)
            const showDescBlock = it.desc !== undefined && (hasDescText || (!isEditor && interactive))
            const hasSubOffset = Boolean(bSk.offsetXPct || bSk.offsetYPct || tSk.offsetXPct || tSk.offsetYPct || dSk.offsetXPct || dSk.offsetYPct)
            const cardEl = (
              <div
                key={`tc-${idx}`}
                data-box-card-idx={idx}
                {...selAttrs(itemKey, `卡片 ${idx + 1}`)}
                onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(itemKey, e.shiftKey) } : undefined}
                style={{
                  flex: useConn ? '1 1 0%' : undefined,
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.55cqw',
                  padding: `${pad}cqw`,
                  overflow: hasSubOffset ? 'visible' : 'hidden',
                  cursor: !isEditor && interactive ? 'pointer' : undefined,
                  ...surfaceCss(cSkin, { bg: 'card', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.65, shadow: 'sm' }),
                  ...(!isEditor ? offsetCss(cSkin) : {}),
                  ...selOutline(itemKey),
                }}
              >
                {/* Top-left custom badge (e.g. 低端款) — ONLY rendered if badge exists! */}
                {(it.badge || it.metric) ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4cqw', marginTop: `-${pad * 0.3}cqw`, marginLeft: `-${pad * 0.3}cqw` }}>
                    {it.badge ? (
                      <span
                        {...selAttrs(badgeKey, `卡片 ${idx + 1} · 角标`)}
                        onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(badgeKey, e.shiftKey) } : undefined}
                        style={{
                          display: 'inline-block',
                          padding: '0.22cqw 0.72cqw',
                          borderRadius: bSk.radiusCqw !== undefined ? `${bSk.radiusCqw}cqw` : '0.45cqw',
                          backgroundColor: bSk.bg ? resolveColor(bSk.bg, acc) : acc,
                          color: bSk.textColor && bSk.textColor !== 'auto' ? resolveColor(bSk.textColor, '#FFFFFF') : '#FFFFFF',
                          fontSize: szPt(bSk.bodyPt ?? cSkin.metricPt, 10.5),
                          fontWeight: bSk.bold === false ? 500 : 800,
                          lineHeight: 1.2,
                          ...(!isEditor ? offsetCss(bSk) : {}),
                          ...selOutline(badgeKey),
                        }}
                      >
                        <BoxInlineText
                          value={it.badge}
                          editable={!isEditor && interactive}
                          isSelected={isKeySingleSelected(badgeKey)}
                          accentColor="#FFFFFF"
                          ariaLabel={`编辑卡片 ${idx + 1} 角标`}
                          onSelect={sh => selectTarget(badgeKey, sh)}
                          onEditingChange={onEditingChange}
                          onCommit={v => commitCardItem(idx, { badge: v })}
                        />
                      </span>
                    ) : <span />}
                    {it.metric ? (
                      <span style={{ fontSize: szPt(cSkin.metricPt, 9.5), fontWeight: 700, color: acc }}>
                        <BoxInlineRichText
                          targetKey={itemKey}
                          runs={it.metricRuns}
                          basePt={cSkin.metricPt ?? 9.5}
                          baseBold={true}
                          baseColor={acc}
                          resolveColor={resolveColor}
                          szPt={szPt}
                          plainText={it.metric || ''}
                          editable={!isEditor && interactive}
                          isSelected={isKeySingleSelected(itemKey)}
                          ariaLabel={`编辑卡片 ${idx + 1} 指标`}
                          onSelect={sh => selectTarget(itemKey, sh)}
                          onEditingChange={onEditingChange}
                          onTextSelectionChange={onTextSelectionChange}
                          onCommit={({ text, runs }) => commitCardItem(idx, { metric: text, metricRuns: runs })}
                        />
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {/* Optional card icon + centered or left bold subheading */}
                {(it.title !== undefined || hasCardIcon) ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: (tSk.align || cSkin.align) === 'left' ? 'flex-start' : 'center',
                      gap: '0.45cqw',
                    }}
                  >
                    {hasCardIcon ? (
                      <div
                        role={!compact && (isEditor || interactive) ? 'button' : undefined}
                        title={!compact && (isEditor || interactive) ? '单击更换矢量图标' : undefined}
                        {...selAttrs(iconKey, `卡片 ${idx + 1} · 图标`)}
                        onClick={
                          !compact && (isEditor || interactive)
                            ? e => {
                                e.stopPropagation()
                                selectTarget(iconKey, e.shiftKey)
                                if (!e.shiftKey) onIconClick?.(iconKey)
                              }
                            : undefined
                        }
                        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined, ...selOutline(iconKey) }}
                      >
                        {cardIconUrl ? (
                          <img src={cardIconUrl} alt="" style={{ width: '1.8cqw', height: '1.8cqw', objectFit: 'contain' }} />
                        ) : it.iconId ? (
                          <BoxThemeIcon iconId={it.iconId} color={acc} sizeCqw={1.65} />
                        ) : null}
                      </div>
                    ) : null}
                    {it.title !== undefined ? (
                      <div
                        {...selAttrs(titleKey, `卡片 ${idx + 1} · 标题`)}
                        onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(titleKey, e.shiftKey) } : undefined}
                        style={{
                          fontSize: szPt(tSk.bodyPt ?? tSk.titlePt ?? cSkin.titlePt, 11.2),
                          fontWeight: tSk.bold === false ? 500 : 800,
                          color: tSk.textColor && tSk.textColor !== 'auto'
                            ? resolveColor(tSk.textColor, fg)
                            : cSkin.textColor && cSkin.textColor !== 'auto'
                              ? resolveColor(cSkin.textColor, fg)
                              : (it.tone === 'accent2' ? secondary : fg),
                          textAlign: tSk.align || cSkin.align || 'center',
                          lineHeight: tSk.lineHeight ?? 1.3,
                          wordBreak: 'break-word',
                          ...(!isEditor ? offsetCss(tSk) : {}),
                          ...selOutline(titleKey),
                        }}
                      >
                        <BoxInlineRichText
                          targetKey={titleKey}
                          runs={it.titleRuns}
                          basePt={tSk.bodyPt ?? tSk.titlePt ?? cSkin.titlePt ?? 11.2}
                          baseBold={tSk.bold !== false}
                          baseColor={resolveColor(tSk.textColor || cSkin.textColor, it.tone === 'accent2' ? secondary : fg)}
                          resolveColor={resolveColor}
                          szPt={szPt}
                          plainText={it.title || ''}
                          placeholder={!isEditor && interactive ? '输入卡片副标题…' : ''}
                          editable={!isEditor && interactive}
                          isSelected={isKeySingleSelected(titleKey)}
                          ariaLabel={`编辑卡片 ${idx + 1} 标题`}
                          onSelect={sh => selectTarget(titleKey, sh)}
                          onEditingChange={onEditingChange}
                          onTextSelectionChange={onTextSelectionChange}
                          onCommit={({ text, runs }) => commitCardItem(idx, { title: text, titleRuns: runs })}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Card Body: optional left/top product thumbnail + spec bullets */}
                {(showThumb || showDescBlock) ? (
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display: 'flex',
                      flexDirection: isLeftThumb ? 'row' : 'column',
                      alignItems: isLeftThumb ? 'center' : 'stretch',
                      gap: '0.65cqw',
                    }}
                  >
                    {showThumb ? (
                      <div
                        role={!isEditor && interactive && onPhotoClick ? 'button' : undefined}
                        onClick={!isEditor && interactive && onPhotoClick ? e => { e.stopPropagation(); onPhotoClick(imgKey) } : undefined}
                        title={!isEditor && interactive ? '点击替换本卡产品小图' : undefined}
                        style={{
                          flex: isLeftThumb ? '0 0 40%' : (showDescBlock ? '0 0 auto' : '1 1 0%'),
                          height: isLeftThumb ? '100%' : (showDescBlock ? '8.5cqw' : '100%'),
                          minHeight: '6.0cqw',
                          borderRadius: '0.45cqw',
                          border: resolvedThumbUrl ? 'none' : `1px dashed color-mix(in srgb, ${acc} 35%, ${border})`,
                          backgroundColor: resolvedThumbUrl ? 'transparent' : `color-mix(in srgb, ${soft} 65%, ${card})`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                          cursor: !isEditor && interactive && onPhotoClick ? 'pointer' : undefined,
                        }}
                      >
                        {resolvedThumbUrl ? (
                          <img src={resolvedThumbUrl} alt={cardThumb?.filename || it.thumbCaption || ''} style={{ width: '100%', height: '100%', objectFit: node.thumbPosition === 'top' && node.fit === 'cover' ? 'cover' : 'contain' }} />
                        ) : (
                          <span style={{ fontSize: '0.82cqw', color: muted, textAlign: 'center', padding: '0.3cqw', lineHeight: 1.3 }}>
                            {it.thumbCaption || '产品图位'}
                          </span>
                        )}
                      </div>
                    ) : null}

                    {showDescBlock ? (
                      <div
                        {...selAttrs(descKey, `卡片 ${idx + 1} · 正文`)}
                        onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(descKey, e.shiftKey) } : undefined}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          fontSize: szPt(dSk.bodyPt ?? cSkin.bodyPt, 10.5),
                          fontWeight: (dSk.bold ?? cSkin.bold) ? 600 : 400,
                          color: dSk.textColor && dSk.textColor !== 'auto'
                            ? resolveColor(dSk.textColor, body)
                            : cSkin.textColor && cSkin.textColor !== 'auto'
                              ? resolveColor(cSkin.textColor, body)
                              : body,
                          lineHeight: dSk.lineHeight ?? cSkin.lineHeight ?? 1.65,
                          textAlign: dSk.align || (isLeftThumb ? 'left' : (cSkin.align || 'left')),
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          ...(!isEditor ? offsetCss(dSk) : {}),
                          ...selOutline(descKey),
                        }}
                      >
                        <BoxInlineRichText
                          targetKey={descKey}
                          runs={it.descRuns}
                          basePt={dSk.bodyPt ?? cSkin.bodyPt ?? 10.5}
                          baseBold={Boolean(dSk.bold ?? cSkin.bold)}
                          baseColor={resolveColor(dSk.textColor || cSkin.textColor, body)}
                          resolveColor={resolveColor}
                          szPt={szPt}
                          plainText={it.desc || ''}
                          placeholder={!isEditor && interactive ? '输入核心规格/要点…' : ''}
                          editable={!isEditor && interactive}
                          isSelected={isKeySingleSelected(descKey)}
                          ariaLabel={`编辑卡片 ${idx + 1} 要点`}
                          onSelect={sh => selectTarget(descKey, sh)}
                          onEditingChange={onEditingChange}
                          onTextSelectionChange={onTextSelectionChange}
                          onCommit={({ text, runs }) => commitCardItem(idx, { desc: text, descRuns: runs })}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
            return useConn && idx < shown.length - 1
              ? [cardEl, renderConnector(node.connector, `tc-conn-${idx}`, primary)]
              : cardEl
          })}
        </div>,
        baseFlex,
        true,
      )
    }

    // 7. STAGE-FLOW (1:1 for P2 '会前 ▸▸▸ 会中 ▸▸▸ 会后' — compact pill headers + connectors + borderless bullet columns!)
    if (node.type === 'stage-flow') {
      const baseItems: SmartBoxItem[] = (ov.items ?? (node.semanticRole === 'primary-list' && contentModel?.items && contentModel.items.length > 0 ? contentModel.items : node.items) ?? []) as SmartBoxItem[]
      const shown = baseItems.length > 0 ? baseItems : [{ title: '阶段一', desc: '要点一\n要点二' }]
      const pillMode = node.pillStyle || 'outline'
      const commitStage = (idx: number, patch: Partial<SmartBoxItem>) => {
        const next = shown.map((x, i) => (i === idx ? { ...x, ...patch } : { ...x }))
        commitNode(node, { items: next })
      }
      return wrapSelectable(
        node,
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85cqw', flex: isFill ? 1 : undefined }}>
          {/* Row A: Stage pill headers + triple-chevron connectors */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35cqw' }}>
            {shown.map((st, idx) => {
              const itemKey = `item:${node.id}:${idx}`
              const stSk = skinForKey(itemKey, sk)
              const acc = st.tone === 'accent2' ? secondary : primary
              const hasCustomBg = Boolean(stSk.bg || stSk.gradient)
              const pillCss: CSSProperties = hasCustomBg
                ? {
                    ...surfaceCss(stSk, { bg: 'card', borderColor: 'accent1', borderWidthPx: 1.5, radiusCqw: 0.48, shadow: 'none' }),
                    color: stSk.textColor && stSk.textColor !== 'auto'
                      ? resolveColor(stSk.textColor, fg)
                      : (stSk.bg === 'accent1' || stSk.bg === 'accent2' || stSk.bg === 'dark' || stSk.bg === 'dk2' ? '#FFFFFF' : fg),
                  }
                : pillMode === 'solid'
                  ? { backgroundColor: acc, color: stSk.textColor && stSk.textColor !== 'auto' ? resolveColor(stSk.textColor, '#FFFFFF') : '#FFFFFF', border: 'none' }
                  : pillMode === 'soft'
                    ? { backgroundColor: soft, color: stSk.textColor && stSk.textColor !== 'auto' ? resolveColor(stSk.textColor, acc) : acc, border: `1px solid color-mix(in srgb, ${acc} 35%, transparent)` }
                    : { backgroundColor: card, color: stSk.textColor && stSk.textColor !== 'auto' ? resolveColor(stSk.textColor, fg) : fg, border: `1.5px solid ${acc}` }
              const hdrEl = (
                <div
                  key={`sh-${idx}`}
                  data-box-card-idx={idx}
                  {...selAttrs(itemKey, `阶段 ${idx + 1}`)}
                  onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(itemKey, e.shiftKey) } : undefined}
                  style={{
                    flex: '1 1 0%',
                    minWidth: 0,
                    padding: '0.45cqw 0.6cqw',
                    borderRadius: stSk.radiusCqw !== undefined ? `${stSk.radiusCqw}cqw` : '0.48cqw',
                    textAlign: stSk.align || 'center',
                    fontSize: szPt(stSk.titlePt ?? stSk.bodyPt, 12.5),
                    fontWeight: stSk.bold !== false ? 800 : 500,
                    lineHeight: stSk.lineHeight ?? 1.25,
                    boxSizing: 'border-box',
                    cursor: !isEditor && interactive ? 'pointer' : undefined,
                    ...pillCss,
                    ...(!isEditor ? offsetCss(stSk) : {}),
                    ...selOutline(itemKey),
                  }}
                >
                  <BoxInlineText
                    value={st.title || st.badge || `阶段 ${idx + 1}`}
                    editable={!isEditor && interactive}
                    isSelected={isKeySingleSelected(itemKey)}
                    accentColor={acc}
                    ariaLabel={`编辑阶段 ${idx + 1} 名称`}
                    onSelect={sh => selectTarget(itemKey, sh)}
                    onEditingChange={onEditingChange}
                    onCommit={v => commitStage(idx, { title: v })}
                  />
                </div>
              )
              return idx < shown.length - 1
                ? [hdrEl, renderConnector(node.connector || 'triple-chevron', `sf-conn-${idx}`, secondary)]
                : hdrEl
            })}
          </div>
          {/* Row B: Clean borderless bullet columns directly aligned beneath each pill header */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${Math.max(1, shown.length)}, minmax(0, 1fr))`,
              gap: '1.8cqw',
              alignItems: 'start',
            }}
          >
            {shown.map((st, idx) => {
              const descKey = `sub:${node.id}:${idx}:desc`
              const dSk = skinForKey(descKey, sk)
              return (
                <div
                  key={`sb-${idx}`}
                  {...selAttrs(descKey, `阶段 ${idx + 1} · 要点`)}
                  onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(descKey, e.shiftKey) } : undefined}
                  style={{
                    fontSize: szPt(dSk.bodyPt, 11),
                    fontWeight: dSk.bold ? 600 : 400,
                    color: dSk.textColor && dSk.textColor !== 'auto' ? resolveColor(dSk.textColor, body) : body,
                    lineHeight: dSk.lineHeight ?? 1.65,
                    textAlign: dSk.align || 'left',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    padding: '0 0.2cqw',
                    borderRadius: '0.35cqw',
                    cursor: !isEditor && interactive ? 'pointer' : undefined,
                    ...(!isEditor ? offsetCss(dSk) : {}),
                    ...selOutline(descKey),
                  }}
                >
                  <BoxInlineText
                    value={st.desc || ''}
                    placeholder="输入本阶段要点…"
                    editable={!isEditor && interactive}
                    isSelected={isKeySingleSelected(descKey)}
                    multiline
                    accentColor={primary}
                    ariaLabel={`编辑阶段 ${idx + 1} 要点`}
                    onSelect={sh => selectTarget(descKey, sh)}
                    onEditingChange={onEditingChange}
                    onCommit={v => commitStage(idx, { desc: v })}
                  />
                </div>
              )
            })}
          </div>
        </div>,
        baseFlex,
        true,
      )
    }

    // 8. ICON-LIST (1:1 for P1 right-side 5 star-icon highlight rows)
    if (node.type === 'icon-list') {
      const baseItems = ov.items ?? node.items ?? []
      const shown = baseItems.length > 0 ? baseItems : [{ title: '核心亮点说明' }]
      const commitRow = (idx: number, patch: Partial<SmartBoxItem>) => {
        const next = shown.map((x, i) => (i === idx ? { ...x, ...patch } : { ...x }))
        commitNode(node, { items: next })
      }
      const gap = node.gapCqw ?? 0.52
      return wrapSelectable(
        node,
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: `${gap}cqw` }}>
          {shown.map((it, idx) => {
            const itemKey = `item:${node.id}:${idx}`
            const iconKey = `sub:${node.id}:${idx}:icon`
            const rowSk = skinForKey(itemKey, sk)
            const hasUserIcon = Boolean(it.iconId)
            const icUrl = !hasUserIcon ? assetUrl(it.iconAsset || node.iconAsset, it.iconTint || node.iconTint || 'accent1') : ''
            const acc = it.tone === 'accent2' ? secondary : primary
            return (
              <div
                key={`il-${idx}`}
                data-box-card-idx={idx}
                {...selAttrs(itemKey, `亮点 ${idx + 1}`)}
                onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(itemKey, e.shiftKey) } : undefined}
                style={{
                  flex: '1 1 0%',
                  minHeight: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75cqw',
                  overflow: 'hidden',
                  cursor: !isEditor && interactive ? 'pointer' : undefined,
                  ...surfaceCss(rowSk, { bg: 'card', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.48, shadow: 'none' }),
                  ...(!isEditor ? offsetCss(rowSk) : {}),
                  ...selOutline(itemKey),
                }}
              >
                {/* Soft left icon square badge — single click opens 42 vector icon library! */}
                <div
                  role={!compact && (isEditor || interactive) ? 'button' : undefined}
                  title={!compact && (isEditor || interactive) ? '单击从 42 套矢量图标库替换图标' : undefined}
                  {...selAttrs(iconKey, `亮点 ${idx + 1} · 图标`)}
                  onClick={
                    !compact && (isEditor || interactive)
                      ? e => {
                          e.stopPropagation()
                          selectTarget(iconKey, e.shiftKey)
                          if (!e.shiftKey) onIconClick?.(iconKey)
                        }
                      : undefined
                  }
                  style={{
                    width: '3.2cqw',
                    alignSelf: 'stretch',
                    backgroundColor: `color-mix(in srgb, ${soft} 75%, ${card})`,
                    borderRight: `1px solid ${border}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    padding: '0.35cqw',
                    cursor: !compact && (isEditor || interactive) ? 'pointer' : undefined,
                    ...selOutline(iconKey),
                  }}
                >
                  {icUrl ? (
                    <img src={icUrl} alt="" style={{ width: '1.55cqw', height: '1.55cqw', objectFit: 'contain' }} />
                  ) : (
                    <BoxThemeIcon iconId={it.iconId || 'ai-sparkles'} color={acc} sizeCqw={1.35} />
                  )}
                </div>
                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '0.35cqw 0.7cqw 0.35cqw 0',
                    fontSize: szPt(rowSk.bodyPt, 10),
                    fontWeight: rowSk.bold !== false ? 700 : 400,
                    color: rowSk.textColor && rowSk.textColor !== 'auto' ? resolveColor(rowSk.textColor, fg) : fg,
                    lineHeight: rowSk.lineHeight ?? 1.35,
                    wordBreak: 'break-word',
                  }}
                >
                  <BoxInlineText
                    value={it.title || ''}
                    placeholder="输入要点…"
                    editable={!isEditor && interactive}
                    isSelected={isKeySingleSelected(itemKey)}
                    accentColor={acc}
                    ariaLabel={`编辑亮点 ${idx + 1}`}
                    onSelect={sh => selectTarget(itemKey, sh)}
                    onEditingChange={onEditingChange}
                    onCommit={v => commitRow(idx, { title: v })}
                  />
                  {it.desc ? (
                    <div style={{ fontSize: szPt(undefined, 9.2), fontWeight: 400, color: muted, marginTop: '0.12cqw' }}>
                      <BoxInlineText
                        value={it.desc}
                        editable={!isEditor && interactive}
                        isSelected={isKeySingleSelected(itemKey)}
                        accentColor={acc}
                        ariaLabel={`编辑亮点 ${idx + 1} 补充`}
                        onSelect={sh => selectTarget(itemKey, sh)}
                        onEditingChange={onEditingChange}
                        onCommit={v => commitRow(idx, { desc: v })}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>,
        baseFlex,
        true,
      )
    }

    // 9. TAG-BAR (1:1 for P1 bottom '核心应用场景' + horizontal balanced pill tags)
    if (node.type === 'tag-bar') {
      const lbl = ov.title ?? node.title ?? '核心应用场景'
      const tags = ov.tags ?? node.tags ?? ['场景一', '场景二', '场景三']
      const pad = node.paddingCqw ?? sk.paddingCqw ?? 0.75
      const commitTag = (idx: number, val: string) => {
        const next = tags.map((t, i) => (i === idx ? val : t))
        commitNode(node, { tags: next })
      }
      return wrapSelectable(
        node,
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.9cqw',
            padding: `${pad}cqw ${pad * 1.4}cqw`,
            ...surfaceCss(sk, { bg: 'card', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.7, shadow: 'sm' }),
          }}
        >
          <div style={{ fontSize: szPt(sk.titlePt, 12.5), fontWeight: 800, color: primary, whiteSpace: 'nowrap', flexShrink: 0 }}>
            <BoxInlineText
              value={lbl}
              editable={!isEditor && interactive}
              accentColor={primary}
              ariaLabel="编辑标签条标题"
              onSelect={() => selectTarget(node.id)}
              onCommit={v => commitNode(node, { title: v })}
            />
          </div>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '0.65cqw' }}>
            {tags.map((tg, idx) => {
              const itemKey = `item:${node.id}:${idx}`
              const tgSk = skinForKey(itemKey, sk)
              const hasCustomBg = Boolean(tgSk.bg || tgSk.gradient)
              return (
                <div
                  key={`tg-${idx}`}
                  data-box-card-idx={idx}
                  {...selAttrs(itemKey, `标签 ${idx + 1}`)}
                  onClick={!isEditor && interactive ? e => { e.stopPropagation(); selectTarget(itemKey, e.shiftKey) } : undefined}
                  style={{
                    flex: '1 1 0%',
                    minWidth: 0,
                    padding: '0.45cqw 0.6cqw',
                    borderRadius: tgSk.radiusCqw !== undefined ? `${tgSk.radiusCqw}cqw` : '0.45cqw',
                    ...(hasCustomBg
                      ? surfaceCss(tgSk, { bg: 'soft', borderColor: 'border', borderWidthPx: 1, radiusCqw: 0.45, shadow: 'none' })
                      : { backgroundColor: `color-mix(in srgb, ${soft} 70%, ${card})`, border: `1px solid ${border}` }),
                    textAlign: tgSk.align || 'center',
                    fontSize: szPt(tgSk.bodyPt, 10),
                    fontWeight: tgSk.bold !== false ? 700 : 500,
                    color: tgSk.textColor && tgSk.textColor !== 'auto'
                      ? resolveColor(tgSk.textColor, fg)
                      : (tgSk.bg === 'accent1' || tgSk.bg === 'accent2' || tgSk.bg === 'dark' || tgSk.bg === 'dk2' ? '#FFFFFF' : fg),
                    lineHeight: tgSk.lineHeight ?? 1.25,
                    cursor: !isEditor && interactive ? 'pointer' : undefined,
                    ...(!isEditor ? offsetCss(tgSk) : {}),
                    ...selOutline(itemKey),
                  }}
                >
                  <BoxInlineText
                    value={tg}
                    editable={!isEditor && interactive}
                    isSelected={isKeySingleSelected(itemKey)}
                    accentColor={primary}
                    ariaLabel={`编辑标签 ${idx + 1}`}
                    onSelect={sh => selectTarget(itemKey, sh)}
                    onEditingChange={onEditingChange}
                    onCommit={v => commitTag(idx, v)}
                  />
                </div>
              )
            })}
          </div>
        </div>,
        baseFlex,
        true,
      )
    }

    // 10. PHOTO (supports widthPct, heightCqw, fit: cover|contain, defaultPhotoAsset & overlayTitle bar!)
    if (node.type === 'photo') {
      const photoKey = node.id === 'b_photo' ? 'photo' : `photo:${node.id}`
      const isTinyLogoNode = Boolean(node.heightCqw && node.heightCqw < 5 && !(node.label || '').includes('替换'))
      const photoRef = !isEditor
        ? (
            imageOverrides?.[photoKey] ||
            contentModel?.images?.[photoKey] ||
            (!isTinyLogoNode ? (imageOverrides?.photo || contentModel?.images?.photo) : undefined)
          )
        : undefined
      const defaultPhotoUrl = node.defaultPhotoAsset ? assetUrl(node.defaultPhotoAsset, 'none') : ''
      const resolvedUrl = photoRef?.url || defaultPhotoUrl
      const cap = node.caption || '实拍 / 效果图位（工作室点击上传替换）'
      const ovTitle = ov.overlayTitle ?? node.overlayTitle
      const ovPos = node.overlayPosition || 'bottom'
      const ovKey = `sub:${node.id}:0:title`
      return wrapSelectable(
        node,
        <div
          role={!isEditor && interactive && onPhotoClick ? 'button' : undefined}
          tabIndex={!isEditor && interactive && onPhotoClick ? 0 : undefined}
          onClick={!isEditor && interactive && onPhotoClick ? e => { e.stopPropagation(); onPhotoClick(photoKey) } : undefined}
          style={{
            flex: 1,
            minHeight: node.heightCqw ? 0 : '10cqw',
            height: node.heightCqw ? '100%' : undefined,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            position: 'relative',
            cursor: !isEditor && interactive && onPhotoClick ? 'pointer' : undefined,
            ...surfaceCss(sk, {
              bg: resolvedUrl ? 'card' : 'soft',
              borderColor: resolvedUrl ? 'border' : 'accent1',
              borderWidthPx: resolvedUrl ? 0 : 1,
              borderStyle: resolvedUrl ? 'solid' : 'dashed',
              radiusCqw: 0.65,
              shadow: 'sm',
            }),
          }}
        >
          {resolvedUrl ? (
            <>
              <img src={resolvedUrl} alt={photoRef?.filename || cap} style={{ width: '100%', height: '100%', objectFit: node.fit === 'contain' ? 'contain' : 'cover', display: 'block' }} />
              {ovTitle ? (
                <div
                  {...selAttrs(ovKey, `${node.label || '图片'} · 浮标标题`)}
                  onClick={e => {
                    e.stopPropagation()
                    if (!isEditor && interactive) selectTarget(ovKey, e.shiftKey)
                  }}
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    ...(ovPos === 'top' ? { top: 0 } : { bottom: 0 }),
                    padding: '0.55cqw 0.75cqw',
                    background: node.overlayBg || 'linear-gradient(180deg, rgba(15,23,42,0.18) 0%, rgba(15,23,42,0.72) 100%)',
                    color: '#FFFFFF',
                    fontSize: szPt(node.overlayPt, 12.5),
                    fontWeight: 700,
                    textAlign: 'center',
                    lineHeight: 1.25,
                    ...selOutline(ovKey),
                  }}
                >
                  <BoxInlineText
                    value={ovTitle}
                    editable={!isEditor && interactive}
                    isSelected={isKeySingleSelected(ovKey)}
                    accentColor="#FFFFFF"
                    ariaLabel="编辑图片浮标标题"
                    onSelect={sh => selectTarget(ovKey, sh)}
                    onEditingChange={onEditingChange}
                    onCommit={v => commitNode(node, { overlayTitle: v })}
                  />
                </div>
              ) : null}
              {!isEditor && interactive && onPhotoClick && isKeySelected(node.id) && (!node.heightCqw || node.heightCqw >= 6) ? (
                <span style={{ position: 'absolute', right: '0.7cqw', top: ovTitle && ovPos === 'bottom' ? '0.7cqw' : undefined, bottom: ovTitle && ovPos === 'bottom' ? undefined : '0.7cqw', padding: '0.24cqw 0.65cqw', borderRadius: 999, backgroundColor: 'rgba(15,23,42,0.68)', color: '#FFFFFF', fontSize: '0.84cqw', fontWeight: 600 }}>
                  点击替换图片
                </span>
              ) : null}
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '1.2cqw', color: muted }}>
              <div style={{ display: 'inline-flex', padding: '0.6cqw', borderRadius: '0.6cqw', backgroundColor: card, border: `1px solid ${border}`, marginBottom: '0.5cqw' }}>
                <BoxThemeIcon iconId="image" color={primary} sizeCqw={1.8} />
              </div>
              <div style={{ fontSize: szPt(undefined, 10.5), fontWeight: 700, color: fg }}>{cap}</div>
              {!compact ? <div style={{ fontSize: szPt(undefined, 9), color: muted, marginTop: '0.25cqw' }}>工作室点击上传真实项目图片</div> : null}
            </div>
          )}
        </div>,
        baseFlex,
        true,
      )
    }

    // 11. GRAPHIC (theme-recolored SVG/PNG placeholder, replaceable per-project in Studio)
    if (node.type === 'graphic') {
      const cap = node.caption || '项目专属矢量图位（工作室可上传 SVG/PNG 替换）'
      const projGraphic = !isEditor ? (imageOverrides?.graphic || contentModel?.images?.graphic) : undefined
      const projUrl = (() => {
        if (!projGraphic?.url) return ''
        if (projGraphic.tint === false) return projGraphic.url
        const sep = projGraphic.url.includes('?') ? '&' : '?'
        return `${projGraphic.url}${sep}tint=${primary.replace(/^#/, '')}&accent2=${secondary.replace(/^#/, '')}&dark=${fg.replace(/^#/, '')}`
      })()
      const aUrl = projUrl || (node.assetPath ? assetUrl(node.assetPath, node.tintWithTheme !== false ? 'accent1' : 'none') : '')
      const inlineSvg = !aUrl && node.svgCode ? renderInlineSvg(node.svgCode) : ''
      return wrapSelectable(
        node,
        <div
          role={!isEditor && interactive && onGraphicClick ? 'button' : undefined}
          onClick={!isEditor && interactive && onGraphicClick ? e => { e.stopPropagation(); onGraphicClick() } : undefined}
          style={{
            flex: 1,
            minHeight: '10cqw',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.7cqw',
            overflow: 'hidden',
            cursor: !isEditor && interactive && onGraphicClick ? 'pointer' : undefined,
            ...surfaceCss(sk, { bg: 'transparent', borderColor: 'border', borderWidthPx: 1, borderStyle: aUrl ? 'solid' : 'dashed', radiusCqw: 0.75 }),
          }}
        >
          {aUrl ? (
            <img src={aUrl} alt={projGraphic?.filename || cap} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          ) : inlineSvg ? (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }} dangerouslySetInnerHTML={{ __html: inlineSvg }} />
          ) : (
            <span style={{ fontSize: szPt(undefined, 10), color: muted }}>{cap}</span>
          )}
        </div>,
        baseFlex,
        true,
      )
    }

    // 12. TABLE
    const nodeHeaders = node.headers || []
    const nodeRows = node.rows || []
    const v4FormObj = (contentModel as { v4Form?: { sectionCode?: string; ratings?: Record<string, string> } } | undefined)?.v4Form
    const stdRatings = !isEditor && v4FormObj?.sectionCode === 'standards' && v4FormObj.ratings && typeof v4FormObj.ratings === 'object'
      ? v4FormObj.ratings
      : null
    const findRatingCols = (hdrs: string[]) => {
      const hList = hdrs.map(h => String(h || '').trim())
      const d = hList.findIndex(h => /(^|[:：\s])D($|\s|级)/i.test(h))
      const c = hList.findIndex(h => /(^|[:：\s])C($|\s|级)/i.test(h))
      const b = hList.findIndex(h => /(^|[:：\s])B($|\s|级)/i.test(h))
      const a = hList.findIndex(h => /(^|[:：\s])A($|\s|级)/i.test(h))
      if (d > 0 && c > 0 && b > 0 && a > 0) {
        const evalCol = hList.findIndex((_, idx) => idx > 0 && idx !== d && idx !== c && idx !== b && idx !== a)
        return { d, c, b, a, evalCol }
      }
      return null
    }
    const nodeRatingCols = findRatingCols(nodeHeaders)
    const isRatingMatrix = !isEditor && Boolean(nodeRatingCols && nodeRows.length >= 6)
    const hasNodeTableOv = !isEditor && Boolean((ov.headers && ov.headers.length > 0) || (ov.rows && ov.rows.length > 0))
    const hasProjectTableRows = !isEditor && !hasNodeTableOv && Boolean(tableHeaders && tableHeaders.length > 0 && tableRows && tableRows.some(r => r.some(c => String(c || '').trim().length > 0)))
    // Self-heal legacy 3-col / 4-col standards tables (e.g. seeded ['竞争力维度','目标等级','当前基线','核心达标措施']) into the layout's full 6-col rating matrix
    const legacyStdRatings: Record<string, string> | null = (() => {
      if (stdRatings || !nodeRatingCols || !hasProjectTableRows || !tableHeaders || !tableRows) return null
      if (findRatingCols(tableHeaders)) return null
      const h0 = String(tableHeaders[0] || '')
      const h1 = String(tableHeaders[1] || '')
      if (!h0.includes('维度') || !(h1.includes('等级') || h1.includes('评估'))) return null
      const map: Record<string, string> = {}
      for (const r of tableRows) {
        const dim = String(r[0] || '').trim()
        const grade = String(r[1] || '').trim()
        if (dim && grade) map[dim] = grade
      }
      return Object.keys(map).length >= 6 ? map : null
    })()
    const effectiveStdRatings = stdRatings || legacyStdRatings
    // Self-heal & normalize standards 6-col matrix so「等级评估」always sits right beside「维度」: [维度, 等级评估, D, C, B, A]
    const hasFullProjectMatrix = hasProjectTableRows && Boolean(tableHeaders && findRatingCols(tableHeaders))
    const useStandardsMatrixAuto = isRatingMatrix && !hasNodeTableOv && !hasFullProjectMatrix &&
      Boolean(effectiveStdRatings || (nodeRatingCols && nodeRatingCols.evalCol < 0))
    let headers: string[]
    let rows: string[][]
    let highlightCells: Record<string, 'accent' | 'badge'> = {}
    let effectiveColWidths: number[] | null = Array.isArray(node.colWidths) ? [...node.colWidths] : null

    if (useStandardsMatrixAuto && nodeRatingCols) {
      const evalHdr = nodeRatingCols.evalCol >= 0 ? nodeHeaders[nodeRatingCols.evalCol] : '等级评估'
      headers = [
        nodeHeaders[0] || '维度',
        evalHdr,
        nodeHeaders[nodeRatingCols.d],
        nodeHeaders[nodeRatingCols.c],
        nodeHeaders[nodeRatingCols.b],
        nodeHeaders[nodeRatingCols.a],
      ]
      rows = nodeRows.map((nr, ri) => {
        const dim = String(nr[0] || '').trim()
        const grade = String(effectiveStdRatings?.[dim] || (nodeRatingCols.evalCol >= 0 ? nr[nodeRatingCols.evalCol] : '') || 'B').trim()
        const outRow = [
          nr[0] || '',
          grade,
          nr[nodeRatingCols.d] || '',
          nr[nodeRatingCols.c] || '',
          nr[nodeRatingCols.b] || '',
          nr[nodeRatingCols.a] || '',
        ]
        const targetCol = grade === 'D' ? 2 : grade === 'C' ? 3 : grade === 'B' ? 4 : grade === 'A' ? 5 : -1
        if (targetCol >= 0) highlightCells[`${ri}:${targetCol}`] = 'accent'
        highlightCells[`${ri}:1`] = 'badge'
        return outRow
      })
    } else {
      headers = hasNodeTableOv
        ? (ov.headers && ov.headers.length > 0 ? ov.headers : (nodeHeaders.length ? nodeHeaders : ['维度', '方案', '亮点']))
        : (hasProjectTableRows ? tableHeaders! : (nodeHeaders.length ? nodeHeaders : (tableHeaders || ['维度', '方案', '亮点'])))
      rows = hasNodeTableOv
        ? (ov.rows || (nodeRows.length ? nodeRows : [['示例', '说明', '优势']]))
        : (hasProjectTableRows ? tableRows! : (nodeRows.length ? nodeRows : [['示例', '说明', '优势']]))
      highlightCells = (ov.highlightCells && typeof ov.highlightCells === 'object') ? { ...ov.highlightCells } : {}
      const rCols = findRatingCols(headers)
      if (rCols && rCols.evalCol >= 0) {
        // Ensure「等级评估」is right beside「维度」even when coming from saved/default node table
        if (!isEditor && rCols.evalCol !== 1) {
          headers = [headers[0], headers[rCols.evalCol], headers[rCols.d], headers[rCols.c], headers[rCols.b], headers[rCols.a]]
          rows = rows.map(r => [r[0] || '', r[rCols.evalCol] || '', r[rCols.d] || '', r[rCols.c] || '', r[rCols.b] || '', r[rCols.a] || ''])
          if (!isRatingMatrix && effectiveColWidths && effectiveColWidths.length >= 6) {
            effectiveColWidths = [effectiveColWidths[0], effectiveColWidths[rCols.evalCol], effectiveColWidths[rCols.d], effectiveColWidths[rCols.c], effectiveColWidths[rCols.b], effectiveColWidths[rCols.a]]
          } else {
            effectiveColWidths = [11, 8, 16, 19, 21, 25]
          }
          highlightCells = {}
        }
        const evalIdxNow = isEditor ? rCols.evalCol : 1
        const dNow = isEditor ? rCols.d : 2
        const cNow = isEditor ? rCols.c : 3
        const bNow = isEditor ? rCols.b : 4
        const aNow = isEditor ? rCols.a : 5
        if (Object.keys(highlightCells).length === 0) {
          rows.forEach((r, ri) => {
            const dim = String(r[0] || '').trim()
            const grade = String((stdRatings && stdRatings[dim]) || r[evalIdxNow] || '').trim()
            const targetCol =
              grade === 'D' ? dNow : grade === 'C' ? cNow : grade === 'B' ? bNow : grade === 'A' ? aNow : -1
            if (targetCol >= 0) highlightCells[`${ri}:${targetCol}`] = 'accent'
            if (grade) highlightCells[`${ri}:${evalIdxNow}`] = 'badge'
          })
        }
      }
    }
    if (isRatingMatrix && nodeRatingCols && headers.length === 6) {
      effectiveColWidths = effectiveColWidths && effectiveColWidths.length === nodeHeaders.length && nodeRatingCols.evalCol >= 0
        ? [effectiveColWidths[0], effectiveColWidths[nodeRatingCols.evalCol], effectiveColWidths[nodeRatingCols.d], effectiveColWidths[nodeRatingCols.c], effectiveColWidths[nodeRatingCols.b], effectiveColWidths[nodeRatingCols.a]]
        : [11, 8, 16, 19, 21, 25]
    }
    const hasCustomColWidths = !isEditor && Array.isArray(ov.colWidths) && ov.colWidths.length === headers.length
    if (hasCustomColWidths && ov.colWidths) {
      effectiveColWidths = [...ov.colWidths]
    }
    const denseTbl = rows.length > 8
    return wrapSelectable(
      node,
      <PptCanvasTable
        nodeId={node.id}
        headers={headers}
        rows={rows}
        colWidths={effectiveColWidths}
        hasCustomColWidths={hasCustomColWidths}
        highlightCells={highlightCells}
        stdRatings={effectiveStdRatings}
        tableKind={node.tableKind || (isRatingMatrix ? 'rating-matrix' : undefined)}
        lockedCols={node.lockedCols}
        fontSizeCss={szPt(sk.bodyPt, denseTbl ? 9.2 : 10)}
        lineHeight={isRatingMatrix ? 1.15 : (sk.lineHeight ?? (denseTbl ? 1.25 : 1.38))}
        isRatingMatrix={isRatingMatrix}
        dense={denseTbl}
        interactive={interactive}
        isEditor={isEditor}
        isSelected={isKeySelected(node.id)}
        colors={{ primary, card, soft, border, fg, body, muted, darkBg, darkFg }}
        onSelectTable={shift => selectTarget(node.id, Boolean(shift))}
        onEditingChange={onEditingChange}
        onCommit={
          !isEditor && interactive && onBlockOverrideChange
            ? patch => commitNode(node, patch)
            : undefined
        }
        onResetColWidths={
          !isEditor && interactive && onBlockOverrideChange
            ? () => commitNode(node, { colWidths: undefined })
            : undefined
        }
        onExpandTable={
          !isEditor && interactive && onExpandTable
            ? () => onExpandTable(node.id)
            : undefined
        }
        onNotice={onTableNotice}
      />,
      baseFlex,
      true,
      isRatingMatrix,
    )
  }

  const slideFontFamily =
    '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif'

  return (
    <div
      ref={rootRef}
      data-smart-engine="smart-box-v4"
      data-full-bleed={fullBleed ? 'true' : undefined}
      onClick={interactive && onSelectBlock ? () => onSelectBlock(null) : undefined}
      style={{
        flex: 1,
        minHeight: 0,
        height: fullBleed ? '100%' : undefined,
        display: 'flex',
        flexDirection: 'column',
        padding: fullBleed ? 0 : (compact ? '0.45cqw 1.4cqw 0.45cqw' : '0.55cqw 1.6cqw 0.5cqw'),
        overflow: compact || fullBleed ? 'hidden' : 'auto',
        boxSizing: 'border-box',
        position: 'relative',
        fontFamily: slideFontFamily,
      }}
    >
      {!compact && !isEditor && overloaded ? (
        <div
          role="status"
          aria-label="内容超出 16:9 底线提示"
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            top: '0.55cqw',
            right: '1.2cqw',
            zIndex: 45,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 10px',
            borderRadius: 999,
            background: 'rgba(15, 23, 42, 0.88)',
            color: '#FFFFFF',
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          <span>内容已达 9pt 底线</span>
          {onSplitContinuation ? (
            <button
              type="button"
              onClick={onSplitContinuation}
              style={{ padding: '2px 9px', borderRadius: 999, border: 'none', background: primary, color: '#FFFFFF', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
            >
              拆分为续页
            </button>
          ) : null}
        </div>
      ) : null}
      {renderNode(root, 'v', true)}
    </div>
  )
}
