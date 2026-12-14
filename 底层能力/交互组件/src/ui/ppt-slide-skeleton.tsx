/**
 * Shared 16:9 PPT slide live preview & OOXML true-slide renderer.
 * Renders proportionally via CSS container queries (cqw) so both the hero 16:9 stage
 * and compact thumbnails / filmstrip / overview cards share one exact visual engine.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { PptFormatBar } from './ppt-format-bar'
import { PptContextMenu, PptFloatingToolbar, type FloatingRect, type SelectionCrumb } from './ppt-floating-toolbar'
import { PptFreeLayer, type FreeSlideItem, type FreeSlideItemKind } from './ppt-free-layer'
import {
  SmartLayoutCanvas,
  type SmartLayoutContentModel,
  type SmartLayoutSpec,
} from './ppt-smart-layout'

export {
  SMART_BOX_TYPE_LABELS,
  SmartBoxCanvas,
  collectBoxNodes,
  collectEffectiveBoxNodes,
  findBoxNode,
  findEffectiveBoxNode,
  updateBoxNode,
} from './ppt-box-tree'
export type {
  SmartBoxNodeType,
  SmartTextRun,
  SmartBoxItem,
  SmartBoxBlockOverride,
  SmartBoxNode,
} from './ppt-box-tree'
export {
  RATING_GRADE_OPTIONS,
  applyTsvPaste,
  computeRatingHighlightCells,
  deleteTableCol,
  deleteTableRow,
  detectTablePolicy,
  findRatingMatrixCols,
  insertTableCol,
  insertTableRow,
  normalizeColWidths,
  normalizeTableRows,
  parseTsvMatrix,
  serializeTsvRange,
} from './ppt-table-model'
export type { PptTableKind, PptTablePolicy, RatingColMap } from './ppt-table-model'
export { PptFormatBar, PptFloatingToolbar, PptContextMenu, PptFreeLayer }
export type { SelectionCrumb, FloatingRect, FreeSlideItem, FreeSlideItemKind }
export type { CanvasTextSelectionState, TextRunFormatPatch } from './ppt-inline-rich-text'
export type {
  SmartLayoutContentModel,
  SmartLayoutSpec,
  SmartLayoutPreset,
  SmartLayoutItem,
  SmartLayoutStyle,
  SmartCardTone,
  SmartLayoutDensity,
  SmartCardVariant,
  SmartBlockType,
  SmartBlockSkin,
  SmartBlock,
  SmartRowCol,
  SmartRow,
  SmartCanvasEditorProps,
} from './ppt-smart-layout'
export {
  SMART_PRESET_LABELS,
  SMART_BLOCK_CATALOG,
  SmartLayoutCanvas,
  createDefaultSmartBlock,
  presetToBlockRows,
  deriveSmartCapabilities,
  makeSmartId,
} from './ppt-smart-layout'

export type SlideThemeTokens = {
  isDark?: boolean
  canvasBg: string
  cardBg: string
  divider: string
  titleText: string
  bodyText: string
  mutedText: string
  accentPrimary: string
  accentSecondary: string
  accentSoft: string
  tableHeaderBg: string
  tableHeaderText: string
}

export type SkeletonBlock = {
  kind: 'title' | 'text' | 'card' | 'table' | 'image' | 'accent' | string
  box: [number, number, number, number]
  accent?: boolean
}

export type SlidePreviewSlot = {
  id: string
  label: string
  role?: string
  sample?: string
  fontSize?: number
  box: [number, number, number, number]
}

export type SlidePreviewImage = {
  id: string
  label?: string
  replaceable?: boolean
  semanticKey?: string
  tintRole?: 'none' | 'accent1' | 'accent2' | 'dk1' | 'lt1' | string
  iconId?: string
  badgeStyle?: 'plain' | 'soft-circle' | 'solid-circle' | string
  box: [number, number, number, number]
}

export type SlideColorMap = Record<string, { scheme?: string; lumMod?: number; lumOff?: number }>

export type SlideChromeBackground = {
  presetKey?: string
  imageUrl?: string
  opacity?: number
  veilOpacity?: number
  tintWithAccent?: boolean
}

export type SlideChromeHeader = {
  presetKey?: string
  previewUrl?: string
  colorMap?: SlideColorMap
  heightPct?: number
  title?: string
  chapter?: string
  sectionNumber?: string
}

export type SlideChromeSpec = {
  apply: boolean
  stripOriginalChrome?: boolean
  background?: SlideChromeBackground | null
  header?: SlideChromeHeader | null
}

type SampledSlotStyle = {
  background: string
  color: string
  textAlign: 'left' | 'center' | 'right'
  alignItems: 'flex-start' | 'center'
}

const hex = (c: string | undefined, fallback: string) => {
  const clean = String(c || '').replace(/^#/, '').trim()
  return /^[0-9A-Fa-f]{6}$/.test(clean) ? `#${clean}` : fallback
}

function hexToRgb(h: string): [number, number, number] | null {
  const clean = String(h || '').replace(/^#/, '').trim()
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return null
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)]
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const mx = Math.max(rn, gn, bn)
  const mn = Math.min(rn, gn, bn)
  const l = (mx + mn) / 2
  const d = mx - mn
  if (d === 0) return [0, 0, l]
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  let h = 0
  if (mx === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
  else if (mx === gn) h = ((bn - rn) / d + 2) * 60
  else h = ((rn - gn) / d + 4) * 60
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360 / 360
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue2rgb = (t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  return [
    Math.round(hue2rgb(hn + 1 / 3) * 255),
    Math.round(hue2rgb(hn) * 255),
    Math.round(hue2rgb(hn - 1 / 3) * 255),
  ]
}

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

function hueBlend(srcH: number, dstH: number, w: number): number {
  let diff = ((dstH - srcH + 540) % 360) - 180
  return (srcH + diff * w + 360) % 360
}

function resolveColorMapAccents(colorMap?: SlideColorMap): { accent1?: [number, number, number]; accent2?: [number, number, number] } {
  if (!colorMap || typeof colorMap !== 'object') return {}
  let a1: [number, number, number] | undefined
  let a2: [number, number, number] | undefined
  for (const [k, info] of Object.entries(colorMap)) {
    const rgb = hexToRgb(k)
    if (!rgb) continue
    const sch = info?.scheme || ''
    if (sch === 'accent1' && !a1) a1 = rgb
    else if (sch === 'accent2' && !a2) a2 = rgb
  }
  if (!a1) {
    for (const k of Object.keys(colorMap)) {
      const rgb = hexToRgb(k)
      if (rgb) { a1 = rgb; break }
    }
  }
  return { accent1: a1, accent2: a2 }
}

function processPreviewToCanvas(
  img: HTMLImageElement,
  targetCanvas: HTMLCanvasElement,
  colorMap: SlideColorMap | undefined,
  primaryHex: string,
  secondaryHex: string,
  protectedBoxes: [number, number, number, number][],
  stripOriginalChrome: boolean,
): boolean {
  const cw = 960
  const ch = 540
  const { accent1: src1Rgb, accent2: src2Rgb } = resolveColorMapAccents(colorMap)
  const dst1Rgb = hexToRgb(primaryHex)
  const dst2Rgb = hexToRgb(secondaryHex) || dst1Rgb

  const need1 = Boolean(src1Rgb && dst1Rgb && rgbDist(src1Rgb, dst1Rgb) > 16)
  const src1Hsl = src1Rgb ? rgbToHsl(src1Rgb[0], src1Rgb[1], src1Rgb[2]) : null
  const dst1Hsl = dst1Rgb ? rgbToHsl(dst1Rgb[0], dst1Rgb[1], dst1Rgb[2]) : null
  const src2Hsl = src2Rgb ? rgbToHsl(src2Rgb[0], src2Rgb[1], src2Rgb[2]) : null
  const dst2Hsl = dst2Rgb ? rgbToHsl(dst2Rgb[0], dst2Rgb[1], dst2Rgb[2]) : null
  const need2 = Boolean(
    src2Rgb && dst2Rgb && src2Hsl && dst2Hsl
    && (!src1Hsl || hueDist(src1Hsl[0], src2Hsl[0]) > 34)
    && rgbDist(src2Rgb, dst2Rgb) > 18,
  )

  if (!need1 && !need2 && !stripOriginalChrome) return false

  try {
    targetCanvas.width = cw
    targetCanvas.height = ch
    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.clearRect(0, 0, cw, ch)
    ctx.drawImage(img, 0, 0, cw, ch)
    const imgData = ctx.getImageData(0, 0, cw, ch)
    const data = imgData.data

    // Precompute pixel rects of protected replaceable photo areas
    const protRects = protectedBoxes.map(([x, y, w, h]) => [
      Math.floor(x * cw),
      Math.floor(y * ch),
      Math.ceil((x + w) * cw),
      Math.ceil((y + h) * ch),
    ])

    const topStripY = Math.round(ch * 0.145)
    const botStripY = Math.round(ch * 0.935)

    for (let y = 0; y < ch; y++) {
      const inTopOrBotStrip = stripOriginalChrome && (y < topStripY || y > botStripY)
      for (let x = 0; x < cw; x++) {
        const idx = (y * cw + x) * 4
        if (inTopOrBotStrip) {
          data[idx + 3] = 0
          continue
        }
        const a = data[idx + 3]
        if (a < 10) continue

        let isProtected = false
        for (let p = 0; p < protRects.length; p++) {
          const pr = protRects[p]
          if (x >= pr[0] && x <= pr[2] && y >= pr[1] && y <= pr[3]) {
            isProtected = true
            break
          }
        }

        const r = data[idx]
        const g = data[idx + 1]
        const b = data[idx + 2]

        // When stripping full-page chrome to reveal global Background, turn outer pure-white canvas transparent
        if (stripOriginalChrome && !isProtected && r > 246 && g > 246 && b > 246) {
          data[idx + 3] = 0
          continue
        }

        if (isProtected || (!need1 && !need2)) continue

        const [h, s, l] = rgbToHsl(r, g, b)
        if (s < 0.13 || l < 0.05 || l > 0.975) continue

        let matchedHsl: [number, number, number] | null = null
        let srcHsl: [number, number, number] | null = null
        let w = 0

        if (need1 && src1Hsl && dst1Hsl) {
          const dh = hueDist(h, src1Hsl[0])
          if (dh < 48) {
            w = dh <= 34 ? 1 : 0.5 * (1 + Math.cos(Math.PI * (dh - 34) / 14))
            matchedHsl = dst1Hsl
            srcHsl = src1Hsl
          }
        }
        if (w < 0.5 && need2 && src2Hsl && dst2Hsl) {
          const dh2 = hueDist(h, src2Hsl[0])
          if (dh2 < 38) {
            const w2 = dh2 <= 22 ? 1 : 0.5 * (1 + Math.cos(Math.PI * (dh2 - 22) / 16))
            if (w2 > w) {
              w = w2
              matchedHsl = dst2Hsl
              srcHsl = src2Hsl
            }
          }
        }

        if (w > 0.01 && matchedHsl && srcHsl) {
          const newH = hueBlend(h, matchedHsl[0], w)
          const satRatio = Math.max(0.45, Math.min(1.45, matchedHsl[1] / Math.max(srcHsl[1], 0.22)))
          const newS = Math.max(0.1, Math.min(0.96, s * (1 - w) + Math.min(0.96, s * satRatio) * w))
          const midWeight = Math.max(0, 1 - Math.abs(l - 0.5) * 1.65)
          const newL = Math.max(0.05, Math.min(0.97, l + (matchedHsl[2] - srcHsl[2]) * 0.28 * midWeight * w))
          const [nr, ng, nb] = hslToRgb(newH, newS, newL)
          data[idx] = nr
          data[idx + 1] = ng
          data[idx + 2] = nb
        }
      }
    }
    ctx.putImageData(imgData, 0, 0)
    return true
  } catch {
    return false
  }
}

/** Shared live-themed Background Layer for both the 16:9 Stage and Chrome Asset Cards. */
export function SlideChromeBackgroundLayer({
  theme,
  background,
}: {
  theme: SlideThemeTokens
  background?: SlideChromeBackground | null
}) {
  if (!background) return null
  const primary = hex(theme.accentPrimary, '#2563EB')
  const secondary = hex(theme.accentSecondary, '#0EA5E9')
  const bg = hex(theme.canvasBg, '#FFFFFF')
  const opacity = typeof background.opacity === 'number' ? background.opacity : 1
  const veil = typeof background.veilOpacity === 'number' ? background.veilOpacity : 0

  if (background.imageUrl) {
    return (
      <div style={{ position: 'absolute', inset: 0, zIndex: 0, pointerEvents: 'none', overflow: 'hidden' }}>
        <img
          src={background.imageUrl}
          alt="页面背景"
          draggable={false}
          style={{ width: '100%', height: '100%', objectFit: 'cover', opacity, display: 'block' }}
        />
        {background.tintWithAccent ? (
          <div style={{ position: 'absolute', inset: 0, backgroundColor: primary, mixBlendMode: 'color', opacity: 0.42 }} />
        ) : null}
        {veil > 0.01 ? (
          <div style={{ position: 'absolute', inset: 0, backgroundColor: bg, opacity: veil }} />
        ) : null}
      </div>
    )
  }

  const pk = background.presetKey || 'clean-white'
  if (pk === 'corner-glow') {
    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 0,
          pointerEvents: 'none',
          background: `radial-gradient(circle at 92% 94%, color-mix(in srgb, ${primary} 16%, transparent) 0%, transparent 44%), radial-gradient(circle at 6% 12%, color-mix(in srgb, ${secondary} 10%, transparent) 0%, transparent 36%), ${bg}`,
        }}
      />
    )
  }
  if (pk === 'tech-grid') {
    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 0,
          pointerEvents: 'none',
          backgroundColor: bg,
          backgroundImage: `radial-gradient(color-mix(in srgb, ${primary} 16%, transparent) 1px, transparent 1px)`,
          backgroundSize: '2.2cqw 2.2cqw',
        }}
      />
    )
  }
  if (pk === 'footer-bar') {
    return (
      <div style={{ position: 'absolute', inset: 0, zIndex: 0, pointerEvents: 'none', backgroundColor: bg }}>
        <div
          style={{
            position: 'absolute',
            inset: 'auto 0 0 0',
            height: '3.2%',
            background: `linear-gradient(90deg, ${primary} 0%, ${secondary} 100%)`,
          }}
        />
      </div>
    )
  }
  return <div style={{ position: 'absolute', inset: 0, zIndex: 0, pointerEvents: 'none', backgroundColor: bg }} />
}

/** Shared live-themed Top Header Bar Layer (0%~14% safe zone) for Stage & Chrome Library Cards. */
export function SlideChromeHeaderLayer({
  theme,
  header,
  compact = false,
  editable = false,
  onTitleChange,
}: {
  theme: SlideThemeTokens
  header?: SlideChromeHeader | null
  compact?: boolean
  editable?: boolean
  onTitleChange?: (nextTitle: string) => void
}) {
  const [editing, setEditing] = useState(false)
  if (!header) return null
  const primary = hex(theme.accentPrimary, '#2563EB')
  const secondary = hex(theme.accentSecondary, '#0EA5E9')
  const fg = hex(theme.titleText, '#0F172A')
  const muted = hex(theme.mutedText, '#64748B')
  const titleText = header.title || '企划页面标题'
  const secNum = header.sectionNumber || '01'
  const chapter = header.chapter || ''
  const pk = header.presetKey || (header.previewUrl ? 'custom' : 'slant-ribbon')

  const renderTitleNode = (color: string, fontSizeCqw = 2.35) => {
    if (editable && editing && onTitleChange) {
      return (
        <input
          autoFocus
          value={titleText}
          aria-label="编辑顶部标题"
          onChange={e => onTitleChange(e.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setEditing(false)
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.stopPropagation()
          }}
          style={{
            width: '100%',
            background: 'rgba(255,255,255,0.16)',
            color,
            border: '1.5px dashed rgba(255,255,255,0.85)',
            borderRadius: '0.3cqw',
            padding: '0.1cqw 0.4cqw',
            fontSize: `${fontSizeCqw}cqw`,
            fontWeight: 800,
            outline: 'none',
            fontFamily: 'inherit',
          }}
        />
      )
    }
    return (
      <span
        role={editable && onTitleChange ? 'button' : undefined}
        title={editable && onTitleChange ? '点击直接修改页面标题' : undefined}
        onClick={editable && onTitleChange ? e => { e.stopPropagation(); setEditing(true) } : undefined}
        style={{
          color,
          fontSize: `${compact ? Math.max(2.6, fontSizeCqw * 1.15) : fontSizeCqw}cqw`,
          fontWeight: 800,
          lineHeight: 1.15,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          cursor: editable && onTitleChange ? 'text' : 'default',
        }}
      >
        {titleText}
      </span>
    )
  }

  if (pk === 'custom' && header.previewUrl) {
    return (
      <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '15%', zIndex: 9, overflow: 'hidden' }}>
        <img
          src={header.previewUrl}
          alt={titleText}
          draggable={false}
          style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '666%', objectFit: 'fill', pointerEvents: 'none' }}
        />
        <div
          style={{
            position: 'absolute',
            left: '4%',
            top: '18%',
            width: '62%',
            height: '66%',
            display: 'flex',
            alignItems: 'center',
            backgroundColor: 'rgba(255,255,255,0.88)',
            padding: '0 0.8cqw',
            borderRadius: '0.4cqw',
          }}
        >
          {renderTitleNode(primary, 2.25)}
        </div>
      </div>
    )
  }

  if (pk === 'full-bar') {
    return (
      <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '13.5%', zIndex: 9, overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute',
            inset: '0 0 8% 0',
            background: `linear-gradient(90deg, ${primary} 0%, ${secondary} 100%)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 4%',
            gap: '1.5cqw',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '1cqw', minWidth: 0, flex: 1 }}>
            <span style={{ color: 'rgba(255,255,255,0.82)', fontSize: `${compact ? 2.7 : 2.25}cqw`, fontWeight: 900 }}>{secNum}</span>
            {renderTitleNode('#FFFFFF', 2.25)}
          </div>
          {chapter && !compact ? (
            <span style={{ color: 'rgba(255,255,255,0.82)', fontSize: '1.1cqw', fontWeight: 600, whiteSpace: 'nowrap' }}>{chapter}</span>
          ) : null}
        </div>
        <div style={{ position: 'absolute', inset: 'auto 0 0 0', height: '8%', backgroundColor: secondary }} />
      </div>
    )
  }

  if (pk === 'left-badge') {
    return (
      <div
        style={{
          position: 'absolute',
          inset: '0 0 auto 0',
          height: '13.5%',
          zIndex: 9,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 3.6%',
          borderBottom: `1px solid color-mix(in srgb, ${primary} 22%, transparent)`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.9cqw', minWidth: 0, flex: 1 }}>
          <span style={{ width: '0.75cqw', height: '3.6cqw', borderRadius: 2, backgroundColor: primary, flexShrink: 0 }} />
          <span
            style={{
              padding: '0.25cqw 0.7cqw',
              borderRadius: '0.45cqw',
              backgroundColor: primary,
              color: '#FFFFFF',
              fontSize: `${compact ? 2.2 : 1.35}cqw`,
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            {secNum}
          </span>
          {renderTitleNode(fg, 2.3)}
        </div>
        {chapter && !compact ? (
          <span style={{ color: muted, fontSize: '1.1cqw', fontWeight: 600, whiteSpace: 'nowrap' }}>{chapter}</span>
        ) : null}
      </div>
    )
  }

  if (pk === 'corner-cut') {
    return (
      <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '13.5%', zIndex: 9, overflow: 'hidden' }}>
        <svg viewBox="0 0 1000 135" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
          <defs>
            <linearGradient id={`pcHdrGrad-${primary.slice(1)}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={primary} />
              <stop offset="100%" stopColor={secondary} />
            </linearGradient>
          </defs>
          <polygon points="0,0 500,0 455,112 0,112" fill={`url(#pcHdrGrad-${primary.slice(1)})`} />
          <polygon points="518,45 582,45 568,72 504,72" fill={secondary} opacity="0.9" />
          <polygon points="596,45 628,45 614,72 582,72" fill={primary} opacity="0.7" />
        </svg>
        <div
          style={{
            position: 'absolute',
            left: '3.6%',
            top: '8%',
            width: '41%',
            height: '72%',
            display: 'flex',
            alignItems: 'center',
            gap: '0.8cqw',
          }}
        >
          <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: `${compact ? 2.6 : 2.05}cqw`, fontWeight: 900 }}>{secNum}</span>
          {renderTitleNode('#FFFFFF', 2.05)}
        </div>
        {chapter && !compact ? (
          <span style={{ position: 'absolute', right: '3.6%', top: '34%', color: primary, fontSize: '1.1cqw', fontWeight: 700 }}>{chapter}</span>
        ) : null}
      </div>
    )
  }

  if (pk === 'top-stripe') {
    return (
      <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '13.5%', zIndex: 9 }}>
        <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '12%', display: 'flex' }}>
          <span style={{ width: '72%', backgroundColor: primary }} />
          <span style={{ width: '28%', backgroundColor: secondary }} />
        </div>
        <div style={{ position: 'absolute', inset: '22% 3.6% 0 3.6%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1cqw' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.9cqw', minWidth: 0, flex: 1 }}>
            <span style={{ color: primary, fontSize: `${compact ? 2.7 : 2.35}cqw`, fontWeight: 900 }}>{secNum}</span>
            {renderTitleNode(fg, 2.35)}
          </div>
          {chapter && !compact ? <span style={{ color: muted, fontSize: '1.1cqw', fontWeight: 600 }}>{chapter}</span> : null}
        </div>
      </div>
    )
  }

  if (pk === 'thin-divider') {
    return (
      <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '13.2%', zIndex: 9, padding: '0 3.8%', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1cqw', marginBottom: '0.5cqw' }}>
          {renderTitleNode(fg, 2.35)}
          {chapter && !compact ? <span style={{ color: primary, fontSize: '1.1cqw', fontWeight: 700, whiteSpace: 'nowrap' }}>{chapter}</span> : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', height: '0.45cqw', width: '100%' }}>
          <span style={{ width: '14%', height: '100%', backgroundColor: primary, borderRadius: 2 }} />
          <span style={{ flex: 1, height: '40%', background: `linear-gradient(90deg, color-mix(in srgb, ${primary} 35%, transparent), transparent)` }} />
        </div>
      </div>
    )
  }

  // Default 'slant-ribbon': 不规则斜切主色块 + 辅色斜块 + 极细底线
  return (
    <div style={{ position: 'absolute', inset: '0 0 auto 0', height: '14%', zIndex: 9, overflow: 'hidden' }}>
      <svg viewBox="0 0 1000 140" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        <polygon points="0,18 468,18 432,116 0,116" fill={primary} />
        <polygon points="476,18 516,18 480,116 440,116" fill={secondary} />
        <rect x="36" y="130" width="928" height="4" fill={primary} opacity="0.22" />
      </svg>
      <div
        style={{
          position: 'absolute',
          left: '3.4%',
          top: '14%',
          width: '39%',
          height: '68%',
          display: 'flex',
          alignItems: 'center',
          gap: '0.8cqw',
        }}
      >
        <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: `${compact ? 2.5 : 2.05}cqw`, fontWeight: 900 }}>{secNum}</span>
        {renderTitleNode('#FFFFFF', 2.05)}
      </div>
      {chapter && !compact ? (
        <span style={{ position: 'absolute', right: '3.6%', top: '34%', color: muted, fontSize: '1.1cqw', fontWeight: 600 }}>{chapter}</span>
      ) : null}
    </div>
  )
}

function medianChannel(values: number[]): number {
  if (!values.length) return 255
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function medianRgb(samples: [number, number, number][]): [number, number, number] {
  if (!samples.length) return [255, 255, 255]
  return [
    medianChannel(samples.map(p => p[0])),
    medianChannel(samples.map(p => p[1])),
    medianChannel(samples.map(p => p[2])),
  ]
}

function rgbDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0]
  const dg = a[1] - b[1]
  const db = a[2] - b[2]
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function rgbLuma(c: [number, number, number]): number {
  return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
}

function rgbStr(c: [number, number, number]): string {
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}

function sampleSlideSlotStyles(
  img: CanvasImageSource,
  slots: SlidePreviewSlot[],
): Record<string, SampledSlotStyle> {
  const result: Record<string, SampledSlotStyle> = {}
  if (!slots.length) return result
  try {
    const cw = 640
    const ch = 360
    const canvas = document.createElement('canvas')
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return result
    ctx.drawImage(img, 0, 0, cw, ch)
    const { data } = ctx.getImageData(0, 0, cw, ch)

    const pxAt = (x: number, y: number): [number, number, number] => {
      const cx = Math.max(0, Math.min(cw - 1, Math.round(x)))
      const cy = Math.max(0, Math.min(ch - 1, Math.round(y)))
      const i = (cy * cw + cx) * 4
      return [data[i], data[i + 1], data[i + 2]]
    }

    for (const slot of slots) {
      const [nx, ny, nw, nh] = slot.box
      const rx = Math.max(0, Math.min(cw - 2, Math.floor(nx * cw)))
      const ry = Math.max(0, Math.min(ch - 2, Math.floor(ny * ch)))
      const rw = Math.max(4, Math.min(cw - rx, Math.ceil(nw * cw)))
      const rh = Math.max(4, Math.min(ch - ry, Math.ceil(nh * ch)))

      const topPts: [number, number, number][] = []
      const botPts: [number, number, number][] = []
      const leftPts: [number, number, number][] = []
      const rightPts: [number, number, number][] = []

      const xStep = Math.max(1, Math.floor(rw / 24))
      for (let x = rx; x < rx + rw; x += xStep) {
        topPts.push(pxAt(x, Math.max(0, ry - 1)))
        topPts.push(pxAt(x, ry))
        botPts.push(pxAt(x, Math.min(ch - 1, ry + rh)))
        botPts.push(pxAt(x, Math.min(ch - 1, ry + rh - 1)))
      }
      const yStep = Math.max(1, Math.floor(rh / 14))
      for (let y = ry; y < ry + rh; y += yStep) {
        leftPts.push(pxAt(Math.max(0, rx - 1), y))
        rightPts.push(pxAt(Math.min(cw - 1, rx + rw), y))
      }

      const topBg = medianRgb(topPts)
      const botBg = medianRgb(botPts)
      const leftBg = medianRgb(leftPts)
      const rightBg = medianRgb(rightPts)
      const bgRgb = medianRgb([...topPts, ...botPts, ...leftPts, ...rightPts])

      const vDelta = rgbDist(topBg, botBg)
      const hDelta = rgbDist(leftBg, rightBg)
      let background = rgbStr(bgRgb)
      if (Math.max(vDelta, hDelta) > 18) {
        background = vDelta >= hDelta
          ? `linear-gradient(180deg, ${rgbStr(topBg)}, ${rgbStr(botBg)})`
          : `linear-gradient(90deg, ${rgbStr(leftBg)}, ${rgbStr(rightBg)})`
      }

      // Sample high-contrast glyph pixels inside the slot box
      const glyphPixels: { rgb: [number, number, number]; d: number; x: number; y: number }[] = []
      const ixStep = rw > 80 ? 2 : 1
      const iyStep = rh > 40 ? 2 : 1
      for (let y = ry + 1; y < ry + rh - 1; y += iyStep) {
        for (let x = rx + 1; x < rx + rw - 1; x += ixStep) {
          const c = pxAt(x, y)
          const d = rgbDist(c, bgRgb)
          if (d > 46) {
            glyphPixels.push({ rgb: c, d, x, y })
          }
        }
      }

      let color = rgbLuma(bgRgb) < 138 ? '#FFFFFF' : '#1E293B'
      let textAlign: 'left' | 'center' | 'right' = 'left'
      let alignItems: 'flex-start' | 'center' = rh <= 34 || slot.role === 'title' ? 'center' : 'flex-start'

      if (glyphPixels.length >= 4) {
        glyphPixels.sort((a, b) => b.d - a.d)
        const topSlice = glyphPixels.slice(0, Math.max(4, Math.floor(glyphPixels.length * 0.35)))
        const inkRgb = medianRgb(topSlice.map(g => g.rgb))
        if (rgbDist(inkRgb, bgRgb) > 55) {
          color = rgbStr(inkRgb)
        }
        let minGx = cw
        let maxGx = 0
        let minGy = ch
        let maxGy = 0
        for (const g of glyphPixels) {
          if (g.x < minGx) minGx = g.x
          if (g.x > maxGx) maxGx = g.x
          if (g.y < minGy) minGy = g.y
          if (g.y > maxGy) maxGy = g.y
        }
        const gSpanX = maxGx - minGx
        const gMidX = (minGx + maxGx) / 2
        const boxMidX = rx + rw / 2
        if (gSpanX < rw * 0.68 && Math.abs(gMidX - boxMidX) < rw * 0.13) {
          textAlign = 'center'
        } else if (maxGx > rx + rw * 0.85 && minGx > rx + rw * 0.28) {
          textAlign = 'right'
        }
        const gSpanY = maxGy - minGy
        if (gSpanY < rh * 0.58 && Math.abs((minGy + maxGy) / 2 - (ry + rh / 2)) < rh * 0.18) {
          alignItems = 'center'
        }
      }

      result[slot.id] = { background, color, textAlign, alignItems }
    }
  } catch {
    return {}
  }
  return result
}

export function PptSlideSkeleton({
  theme,
  title,
  chapter,
  subtitle,
  layoutType,
  sectionCode,
  smartSpec,
  smartContent,
  layoutId,
  activeItemIndex,
  selectedBlockId,
  selectedBlockIds,
  onSelectBlock,
  onIconClick,
  onEditingChange,
  onItemClick,
  onHeadlineClick,
  onGraphicClick,
  onSmartHeadlineChange,
  onSmartHeroChange,
  onSmartItemChange,
  onBoxOverrideChange,
  onExpandTable,
  onTableNotice,
  onLegacyTableChange,
  onSplitContinuation,
  onFreeItemChange,
  onFreeImageReplace,
  onTextSelectionChange,
  useExternalFreeOverlay = false,
  previewUrl,
  colorMap,
  chrome,
  onHeaderTitleChange,
  skeleton,
  slots,
  slotValues,
  activeSlotId,
  onSlotClick,
  onSlotChange,
  images,
  imageOverrides,
  onImageClick,
  showEditableGuides = false,
  readOnly = false,
  tableHeaders,
  tableRows,
  activeRowIndex,
  onRowClick,
  bullets,
  pageIndicator,
  deckTitle,
  compact = false,
  className = '',
}: {
  theme: SlideThemeTokens
  title?: string
  chapter?: string
  subtitle?: string
  layoutType?: string
  sectionCode?: string
  smartSpec?: SmartLayoutSpec | null
  smartContent?: SmartLayoutContentModel | null
  layoutId?: string
  activeItemIndex?: number | null
  selectedBlockId?: string | null
  selectedBlockIds?: string[]
  onSelectBlock?: (blockId: string | null, opts?: { shift?: boolean }) => void
  onIconClick?: (targetKey: string) => void
  onEditingChange?: (editing: boolean) => void
  onItemClick?: (idx: number) => void
  onHeadlineClick?: () => void
  onGraphicClick?: () => void
  onSmartHeadlineChange?: (nextHeadline: string, runs?: import('./ppt-box-tree').SmartTextRun[]) => void
  onSmartHeroChange?: (patch: { heroVal?: string; heroSub?: string }) => void
  onSmartItemChange?: (idx: number, patch: Partial<import('./ppt-smart-layout').SmartLayoutItem>) => void
  onBoxOverrideChange?: (nodeId: string, patch: Partial<import('./ppt-box-tree').SmartBoxBlockOverride>) => void
  onExpandTable?: (nodeId: string) => void
  onTableNotice?: (message: string) => void
  onLegacyTableChange?: (patch: { headers: string[]; rows: string[][]; colWidths?: number[] }) => void
  onSplitContinuation?: () => void
  onFreeItemChange?: (id: string, patch: Partial<FreeSlideItem>) => void
  onFreeImageReplace?: (id: string) => void
  onTextSelectionChange?: (state: import('./ppt-inline-rich-text').CanvasTextSelectionState | null) => void
  useExternalFreeOverlay?: boolean
  previewUrl?: string
  colorMap?: SlideColorMap
  chrome?: SlideChromeSpec | null
  onHeaderTitleChange?: (nextTitle: string) => void
  skeleton?: SkeletonBlock[]
  slots?: SlidePreviewSlot[]
  slotValues?: Record<string, string>
  activeSlotId?: string
  onSlotClick?: (slotId: string) => void
  onSlotChange?: (slotId: string, nextValue: string) => void
  images?: SlidePreviewImage[]
  imageOverrides?: Record<string, { url: string; filename?: string }>
  onImageClick?: (imageKey: string) => void
  showEditableGuides?: boolean
  readOnly?: boolean
  tableHeaders?: string[]
  tableRows?: string[][]
  activeRowIndex?: number
  onRowClick?: (rowIndex: number) => void
  bullets?: string[]
  pageIndicator?: string
  deckTitle?: string
  compact?: boolean
  className?: string
}) {
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null)
  const [hoveredSlotId, setHoveredSlotId] = useState<string | null>(null)
  const [hoveredImgId, setHoveredImgId] = useState<string | null>(null)
  const [sampledStyles, setSampledStyles] = useState<Record<string, SampledSlotStyle>>({})
  const [imgLoadedTick, setImgLoadedTick] = useState(0)
  const [useProcessedCanvas, setUseProcessedCanvas] = useState(false)
  const previewImgRef = useRef<HTMLImageElement | null>(null)
  const processedCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const bg = hex(theme.canvasBg, '#FFFFFF')
  const card = hex(theme.cardBg, '#F8FAFC')
  const border = hex(theme.divider, '#E2E8F0')
  const fg = hex(theme.titleText, '#0F172A')
  const body = hex(theme.bodyText, '#334155')
  const muted = hex(theme.mutedText, '#64748B')
  const primary = hex(theme.accentPrimary, '#2563EB')
  const secondary = hex(theme.accentSecondary, '#0EA5E9')
  const soft = hex(theme.accentSoft, '#EFF6FF')
  const thBg = hex(theme.tableHeaderBg, '#1E293B')
  const thFg = hex(theme.tableHeaderText, '#FFFFFF')

  const slotsKey = (slots || []).map((s, idx) => `${s?.id ?? idx}:${Array.isArray(s?.box) ? s.box.join(',') : ''}`).join('|')
  const colorMapKey = colorMap ? JSON.stringify(colorMap) : ''
  const stripChrome = Boolean(chrome?.apply && chrome.stripOriginalChrome)
  const protBoxesKey = (images || []).filter(i => i.replaceable).map(i => i.box.join(',')).join('|')

  useEffect(() => {
    setEditingSlotId(null)
  }, [previewUrl, sectionCode])

  useEffect(() => {
    const img = previewImgRef.current
    if (!previewUrl || !img || !img.complete || !img.naturalWidth) return
    const protBoxes = (images || []).filter(i => i.replaceable).map(i => i.box)
    const canvas = processedCanvasRef.current
    const didProcess = canvas
      ? processPreviewToCanvas(img, canvas, colorMap, primary, secondary, protBoxes, stripChrome)
      : false
    setUseProcessedCanvas(didProcess)
    const sourceForSample: CanvasImageSource = didProcess && canvas ? canvas : img
    setSampledStyles(sampleSlideSlotStyles(sourceForSample, slots || []))
  }, [previewUrl, imgLoadedTick, slotsKey, colorMapKey, primary, secondary, stripChrome, protBoxesKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const wrapStyle: CSSProperties = {
    position: 'relative',
    width: '100%',
    aspectRatio: '16 / 9',
    backgroundColor: bg,
    outline: `1px solid ${border}`,
    outlineOffset: -1,
    borderRadius: compact ? 6 : 10,
    overflow: 'hidden',
    color: fg,
    userSelect: editingSlotId ? 'text' : 'none',
    containerType: 'inline-size',
    fontFamily: '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif',
  }

  const freeLayer = smartContent?.freeItems && smartContent.freeItems.length > 0 ? (
          <PptFreeLayer
            items={smartContent.freeItems}
            theme={theme}
            selectedIds={selectedBlockIds && selectedBlockIds.length > 0 ? selectedBlockIds : (selectedBlockId ? [selectedBlockId] : [])}
            compact={compact}
            readOnly={readOnly}
            onSelect={onSelectBlock ? (k, opts) => onSelectBlock(k, opts) : undefined}
            onChangeItem={onFreeItemChange}
            onReplaceImage={onFreeImageReplace}
            onEditingChange={onEditingChange}
            onTextSelectionChange={onTextSelectionChange}
            useExternalOverlay={useExternalFreeOverlay}
          />
        ) : null

  // Mode S (Smart Adaptive Layout): Elastic Flex/Grid auto-stretching canvas inside 3-Zone Chrome
  if (smartSpec && smartSpec.preset) {
    const isFullBleedFrame =
      sectionCode === 'cover' ||
      sectionCode === 'toc' ||
      sectionCode === 'ending' ||
      Boolean(sectionCode && sectionCode.startsWith('divider-')) ||
      Boolean(layoutType && layoutType.startsWith('cover')) ||
      layoutType === 'toc' ||
      layoutType === 'divider' ||
      layoutType === 'ending'
    const hasChromeHdr = Boolean(chrome?.apply && chrome.header) && !isFullBleedFrame
    return (
      <div className={className} style={wrapStyle} aria-label={title || '智能自适应版式实时预览'}>
        {chrome?.apply && chrome.background && !isFullBleedFrame ? (
          <SlideChromeBackgroundLayer theme={theme} background={chrome.background} />
        ) : null}
        {hasChromeHdr ? (
          <SlideChromeHeaderLayer
            theme={theme}
            header={chrome!.header}
            compact={compact}
            editable={!compact && !readOnly && Boolean(onHeaderTitleChange)}
            onTitleChange={onHeaderTitleChange}
          />
        ) : null}
        <div
          style={{
            position: 'absolute',
            inset: hasChromeHdr ? '14.5% 0 0 0' : 0,
            zIndex: 2,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {!hasChromeHdr && !isFullBleedFrame ? (
            <>
              <div style={{ height: '0.55cqw', backgroundColor: primary, flexShrink: 0 }} />
              <div
                style={{
                  padding: compact ? '1.2cqw 2.4cqw 0.7cqw' : '1.65cqw 3.4cqw 0.95cqw',
                  borderBottom: `1px solid ${border}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '1.0cqw',
                  flexShrink: 0,
                }}
              >
                {chapter ? (
                  <span
                    style={{
                      backgroundColor: primary,
                      color: theme.isDark ? '#0B1120' : '#FFFFFF',
                      fontSize: '1.08cqw',
                      fontWeight: 800,
                      padding: '0.32cqw 0.85cqw',
                      borderRadius: '0.45cqw',
                      flexShrink: 0,
                    }}
                  >
                    {chapter}
                  </span>
                ) : null}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: '2.05cqw', fontWeight: 800, color: fg, lineHeight: 1.18, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {title || '智能自适应版式'}
                  </div>
                </div>
              </div>
            </>
          ) : null}
          <SmartLayoutCanvas
            smartSpec={smartSpec}
            theme={theme}
            layoutId={layoutId}
            contentModel={smartContent}
            tableHeaders={tableHeaders}
            tableRows={tableRows}
            imageOverrides={imageOverrides}
            activeItemIndex={activeItemIndex}
            selectedBlockId={selectedBlockId}
            selectedBlockIds={selectedBlockIds}
            onSelectBlock={onSelectBlock}
            onIconClick={onIconClick}
            onEditingChange={onEditingChange}
            onTextSelectionChange={onTextSelectionChange}
            onItemClick={onItemClick}
            onHeadlineClick={onHeadlineClick}
            onPhotoClick={onImageClick}
            onGraphicClick={onGraphicClick}
            onHeadlineChange={onSmartHeadlineChange}
            onHeroChange={onSmartHeroChange}
            onItemChange={onSmartItemChange}
            onBoxOverrideChange={onBoxOverrideChange}
            onExpandTable={onExpandTable}
            onTableNotice={onTableNotice}
            onLegacyTableChange={onLegacyTableChange}
            onSplitContinuation={onSplitContinuation}
            compact={compact}
            readOnly={readOnly}
            fullBleed={isFullBleedFrame}
          />
          {!compact && !isFullBleedFrame ? (
            <div
              style={{
                padding: '0.32cqw 3.4cqw 0.78cqw',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '0.92cqw',
                color: muted,
                flexShrink: 0,
              }}
            >
              <span>{deckTitle || '企划中心 · 智能自适应版式'}</span>
              <span style={{ fontWeight: 700 }}>{pageIndicator || ''}</span>
            </div>
          ) : null}
        </div>
        {freeLayer}
      </div>
    )
  }

  // Mode 0 (Fallback for preview image if ever present)
  if (previewUrl) {
    const canInlineEdit = !compact && !readOnly && Boolean(onSlotChange)
    const canClickSlot = !compact && !readOnly && Boolean(onSlotChange || onSlotClick)
    const replaceableImages = (images || []).filter(im => im.replaceable)
    const activeSlots = stripChrome
      ? (slots || []).filter(s => !(s.box[1] < 0.125 && s.box[1] + s.box[3] <= 0.185))
      : (slots || [])

    return (
      <div className={className} style={wrapStyle} aria-label={title || 'PPT 正式版面实时预览'}>
        {/* Layer 1: Global Background Zone (when chrome is active) */}
        {chrome?.apply && chrome.background ? (
          <SlideChromeBackgroundLayer theme={theme} background={chrome.background} />
        ) : null}

        {/* Hidden/raw source preview image (stays mounted for instant <20ms theme recoloring) */}
        <img
          ref={previewImgRef}
          src={previewUrl}
          alt={title || 'PPT 真页视觉预览'}
          draggable={false}
          onLoad={() => setImgLoadedTick(t => t + 1)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'fill',
            display: 'block',
            pointerEvents: 'none',
            zIndex: 1,
            opacity: useProcessedCanvas ? 0 : 1,
          }}
        />
        {/* Live recolored / chrome-stripped canvas layer */}
        <canvas
          ref={processedCanvasRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            display: useProcessedCanvas ? 'block' : 'none',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />

        {/* Layer 3: Global Top Header Zone (0%~14% safe zone, when chrome is active) */}
        {chrome?.apply && chrome.header ? (
          <SlideChromeHeaderLayer
            theme={theme}
            header={chrome.header}
            compact={compact}
            editable={!compact && !readOnly && Boolean(onHeaderTitleChange)}
            onTitleChange={onHeaderTitleChange}
          />
        ) : null}

        {/* Replaceable image overlays (show uploaded replacement image + subtle hover swap button) */}
        {replaceableImages.map(im => {
          const [x, y, w, h] = im.box
          const imgKey = im.semanticKey || im.id
          const override = imageOverrides?.[imgKey]
          const isHovered = !compact && !readOnly && hoveredImgId === im.id
          const clickableImg = !compact && !readOnly && Boolean(onImageClick)
          return (
            <div
              key={im.id}
              onMouseEnter={clickableImg ? () => setHoveredImgId(im.id) : undefined}
              onMouseLeave={clickableImg ? () => setHoveredImgId(cur => (cur === im.id ? null : cur)) : undefined}
              onClick={clickableImg ? () => onImageClick?.(imgKey) : undefined}
              title={clickableImg ? `点击替换配图：${im.label || '配图'}` : undefined}
              style={{
                position: 'absolute',
                left: `${x * 100}%`,
                top: `${y * 100}%`,
                width: `${Math.max(2, w * 100)}%`,
                height: `${Math.max(2, h * 100)}%`,
                zIndex: 2,
                cursor: clickableImg ? 'pointer' : 'default',
                outline: isHovered
                  ? `2px dashed ${primary}`
                  : (showEditableGuides && clickableImg ? `1.5px dashed color-mix(in srgb, ${secondary} 75%, transparent)` : 'none'),
                outlineOffset: -1,
                borderRadius: '0.35cqw',
                overflow: 'hidden',
                transition: 'outline-color 0.14s',
              }}
            >
              {override?.url ? (
                <img
                  src={override.url}
                  alt={override.filename || im.label || '已替换配图'}
                  draggable={false}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : null}
              {isHovered ? (
                <span
                  style={{
                    position: 'absolute',
                    right: '0.8cqw',
                    bottom: '0.8cqw',
                    padding: '0.35cqw 0.75cqw',
                    borderRadius: 999,
                    backgroundColor: 'rgba(15, 23, 42, 0.78)',
                    color: '#FFFFFF',
                    fontSize: '1.05cqw',
                    fontWeight: 600,
                    backdropFilter: 'blur(4px)',
                    pointerEvents: 'none',
                  }}
                >
                  点击替换图片 · {im.label || '配图'}
                </span>
              ) : null}
            </div>
          )
        })}

        {/* Direct in-place editable text slots positioned over exact PPT coordinates */}
        {activeSlots.map((slot, sIdx) => {
          const [x, y, w, h] = slot.box
          const rawVal = slotValues?.[slot.id]
          const sampleText = slot.sample || ''
          const hasUserVal = rawVal !== undefined
          const isModified = hasUserVal && rawVal.trim() !== sampleText.trim()
          const isEditing = canInlineEdit && editingSlotId === slot.id
          const isHovered = canClickSlot && hoveredSlotId === slot.id
          const isTitle = slot.role === 'title' || slot.role === 'subtitle' || sIdx === 0

          // Exact PowerPoint 16:9 widescreen (960pt width) proportional font size
          const pt = slot.fontSize || (isTitle ? 24 : 12)
          const fontCqw = Math.max(0.88, Math.min(7.8, (pt / 960) * 100))
          const sampled = sampledStyles[slot.id] || {
            background: bg,
            color: isTitle ? fg : body,
            textAlign: 'left' as const,
            alignItems: (isTitle ? 'center' : 'flex-start') as 'flex-start' | 'center',
          }
          const fontWeight = slot.role === 'title' || pt >= 20 ? 700 : (slot.role === 'subtitle' || pt >= 16 ? 600 : 400)

          // Expand slightly when patching/editing so zero edge pixels of original text leak around the perimeter
          const padX = isEditing || isModified ? 0.0025 : 0
          const padY = isEditing || isModified ? 0.003 : 0
          const boxStyle: CSSProperties = {
            position: 'absolute',
            left: `${Math.max(0, (x - padX) * 100)}%`,
            top: `${Math.max(0, (y - padY) * 100)}%`,
            width: `${Math.min(100, Math.max(3, (w + padX * 2) * 100))}%`,
            height: `${Math.min(100, Math.max(2.6, (h + padY * 2) * 100))}%`,
            boxSizing: 'border-box',
            borderRadius: '0.28cqw',
            zIndex: isEditing ? 12 : isHovered ? 8 : isModified ? 5 : 4,
          }

          if (isEditing) {
            const editVal = hasUserVal ? rawVal : sampleText
            const showTipBelow = y < 0.075
            return (
              <div key={slot.id} style={boxStyle}>
                <span
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: showTipBelow ? 'calc(100% + 4px)' : undefined,
                    bottom: showTipBelow ? undefined : 'calc(100% + 4px)',
                    padding: '2px 7px',
                    borderRadius: 4,
                    backgroundColor: primary,
                    color: '#FFFFFF',
                    fontSize: '10.5px',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                    boxShadow: '0 2px 6px rgba(15, 23, 42, 0.2)',
                    zIndex: 20,
                  }}
                >
                  {slot.label} · 直接修改，Esc 或点空白完成
                </span>
                <textarea
                  autoFocus
                  aria-label={`原地编辑：${slot.label}`}
                  value={editVal}
                  onChange={e => onSlotChange?.(slot.id, e.target.value)}
                  onBlur={() => setEditingSlotId(null)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      e.stopPropagation()
                      setEditingSlotId(null)
                      return
                    }
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.stopPropagation()
                    }
                  }}
                  style={{
                    width: '100%',
                    height: '100%',
                    padding: '0.18cqw 0.32cqw',
                    margin: 0,
                    border: 'none',
                    borderRadius: '0.28cqw',
                    outline: `2px solid ${primary}`,
                    boxShadow: `0 0 0 3px color-mix(in srgb, ${primary} 22%, transparent)`,
                    background: sampled.background,
                    color: sampled.color,
                    fontSize: `${fontCqw}cqw`,
                    fontWeight,
                    lineHeight: 1.32,
                    textAlign: sampled.textAlign,
                    fontFamily: 'inherit',
                    resize: 'none',
                    overflow: 'auto',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            )
          }

          // Compact/readOnly untouched slots need zero DOM overlay (pure official PPT image)
          if (!canClickSlot && !isModified) return null

          return (
            <div
              key={slot.id}
              role={canClickSlot ? 'button' : undefined}
              tabIndex={canClickSlot ? 0 : undefined}
              onMouseEnter={canClickSlot ? () => setHoveredSlotId(slot.id) : undefined}
              onMouseLeave={canClickSlot ? () => setHoveredSlotId(cur => (cur === slot.id ? null : cur)) : undefined}
              onClick={
                canClickSlot
                  ? e => {
                      e.stopPropagation()
                      if (canInlineEdit) setEditingSlotId(slot.id)
                      onSlotClick?.(slot.id)
                    }
                  : undefined
              }
              onKeyDown={
                canClickSlot
                  ? e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        if (canInlineEdit) setEditingSlotId(slot.id)
                        onSlotClick?.(slot.id)
                      }
                    }
                  : undefined
              }
              title={canClickSlot ? `点击直接修改：${slot.label}` : undefined}
              style={{
                ...boxStyle,
                padding: isModified ? '0.18cqw 0.32cqw' : 0,
                background: isModified
                  ? sampled.background
                  : isHovered
                    ? `color-mix(in srgb, ${primary} 7%, transparent)`
                    : showEditableGuides
                      ? `color-mix(in srgb, ${primary} 4%, transparent)`
                      : 'transparent',
                outline: isHovered
                  ? `1.5px dashed ${primary}`
                  : showEditableGuides
                    ? `1px dashed color-mix(in srgb, ${primary} 55%, transparent)`
                    : 'none',
                outlineOffset: 1,
                color: sampled.color,
                fontSize: `${fontCqw}cqw`,
                fontWeight,
                lineHeight: 1.32,
                textAlign: sampled.textAlign,
                display: 'flex',
                alignItems: sampled.alignItems,
                justifyContent: sampled.textAlign === 'center' ? 'center' : sampled.textAlign === 'right' ? 'flex-end' : 'flex-start',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                overflow: 'hidden',
                cursor: canInlineEdit ? 'text' : canClickSlot ? 'pointer' : 'default',
                transition: 'outline-color 0.12s, background-color 0.12s',
              }}
            >
              {isModified ? <span style={{ width: '100%' }}>{rawVal}</span> : null}
              {isHovered ? (
                <span
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: y < 0.07 ? 'calc(100% + 2px)' : undefined,
                    bottom: y < 0.07 ? undefined : 'calc(100% + 2px)',
                    padding: '1px 6px',
                    borderRadius: 4,
                    backgroundColor: 'rgba(15, 23, 42, 0.82)',
                    color: '#FFFFFF',
                    fontSize: '10px',
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none',
                    zIndex: 15,
                  }}
                >
                  {slot.label} · 点击直接编辑
                </span>
              ) : null}
            </div>
          )
        })}
      </div>
    )
  }

  // Mode 1: 1:1 True-Slide OOXML Geometry + Live Projected Slot Text & Native Table
  if (skeleton && skeleton.length > 0) {
    const hasLiveSlots = !compact && slots && slots.length > 0
    const showHeaders = (tableHeaders || []).slice(0, 6)
    const showRows = (tableRows || []).slice(0, compact ? 3 : 6)

    return (
      <div className={className} style={wrapStyle} aria-label={title || 'PPT 真页版式实时预览'}>
        <div style={{ position: 'absolute', inset: '0 0 auto 0', height: compact ? '1.1cqw' : '0.6cqw', backgroundColor: primary, zIndex: 2 }} />

        {/* Structural background geometry (cards, images, tables, accent bars) */}
        {skeleton.map((blk, idx) => {
          const [x, y, w, h] = blk.box
          const base: CSSProperties = {
            position: 'absolute',
            left: `${x * 100}%`,
            top: `${y * 100}%`,
            width: `${Math.max(2, w * 100)}%`,
            height: `${Math.max(2, h * 100)}%`,
            borderRadius: compact ? 2 : '0.6cqw',
            boxSizing: 'border-box',
          }
          if (blk.kind === 'table') {
            return (
              <div
                key={`sk-${idx}`}
                style={{
                  ...base,
                  backgroundColor: bg,
                  border: `1px solid ${border}`,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                {!compact && showHeaders.length > 0 ? (
                  <table style={{ width: '100%', height: '100%', borderCollapse: 'collapse', fontSize: '1.05cqw', tableLayout: 'fixed' }}>
                    <thead>
                      <tr>
                        {showHeaders.map((hd, hi) => (
                          <th
                            key={hi}
                            style={{
                              backgroundColor: thBg,
                              color: thFg,
                              padding: '0.5cqw 0.65cqw',
                              textAlign: 'left',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {hd}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(showRows.length ? showRows : [Array(showHeaders.length).fill('—')]).map((r, ri) => (
                        <tr
                          key={ri}
                          onClick={onRowClick ? () => onRowClick(ri) : undefined}
                          style={{
                            backgroundColor: ri % 2 === 1 ? soft : bg,
                            cursor: onRowClick ? 'pointer' : undefined,
                            outline: activeRowIndex === ri ? `2px solid ${primary}` : undefined,
                          }}
                        >
                          {showHeaders.map((_, ci) => (
                            <td
                              key={ci}
                              style={{
                                padding: '0.45cqw 0.65cqw',
                                borderTop: `1px solid ${border}`,
                                color: ci === 0 ? fg : body,
                                fontWeight: ci === 0 ? 600 : 400,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {r[ci] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <>
                    <div style={{ height: '24%', backgroundColor: thBg }} />
                    <div style={{ flex: 1, display: 'grid', gridTemplateRows: 'repeat(3,1fr)' }}>
                      <div style={{ borderBottom: `1px solid ${border}` }} />
                      <div style={{ borderBottom: `1px solid ${border}`, backgroundColor: soft }} />
                      <div />
                    </div>
                  </>
                )}
              </div>
            )
          }
          if (blk.kind === 'image') {
            return (
              <div
                key={`sk-${idx}`}
                style={{
                  ...base,
                  backgroundColor: soft,
                  border: `1px dashed ${secondary}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: compact ? '2.4cqw' : '1.1cqw',
                  color: muted,
                }}
              >
                {!compact ? '图文区' : ''}
              </div>
            )
          }
          if (blk.kind === 'title' && !hasLiveSlots) {
            return (
              <div
                key={`sk-${idx}`}
                style={{
                  ...base,
                  backgroundColor: blk.accent ? primary : soft,
                  borderLeft: `3px solid ${primary}`,
                  display: 'flex',
                  alignItems: 'center',
                  padding: compact ? '0 3px' : '0 0.8cqw',
                  fontSize: compact ? '2.8cqw' : '1.5cqw',
                  fontWeight: 700,
                  color: blk.accent ? '#FFFFFF' : fg,
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                }}
              >
                {idx === 0 && title ? title : ''}
              </div>
            )
          }
          if (blk.kind === 'card' || blk.kind === 'accent') {
            return (
              <div
                key={`sk-${idx}`}
                style={{
                  ...base,
                  backgroundColor: blk.accent ? soft : card,
                  border: `1px solid ${blk.accent ? primary : border}`,
                  opacity: 0.92,
                }}
              />
            )
          }
          if (hasLiveSlots) return null
          return (
            <div
              key={`sk-${idx}`}
              style={{
                ...base,
                backgroundColor: blk.accent ? soft : 'transparent',
                border: `1px solid ${blk.accent ? primary : border}`,
                opacity: 0.78,
              }}
            />
          )
        })}

        {/* Live projected editable text slots (WYSIWYG + click-to-focus right accordion) */}
        {hasLiveSlots
          ? slots.map((slot, sIdx) => {
              const [x, y, w, h] = slot.box
              const rawVal = slotValues?.[slot.id]
              const displayText = rawVal && rawVal.trim().length > 0 ? rawVal : slot.sample || slot.label
              const isPlaceholder = !rawVal || !rawVal.trim()
              const isTitle = slot.role === 'title' || sIdx === 0
              const isActive = activeSlotId === slot.id
              const fontCqw = Math.max(1.05, Math.min(2.6, ((slot.fontSize || (isTitle ? 22 : 13)) / 10.5)))

              return (
                <div
                  key={slot.id}
                  role={onSlotClick ? 'button' : undefined}
                  tabIndex={onSlotClick ? 0 : undefined}
                  onClick={onSlotClick ? () => onSlotClick(slot.id) : undefined}
                  onKeyDown={onSlotClick ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSlotClick(slot.id) } } : undefined}
                  title={`点击编辑：${slot.label}`}
                  style={{
                    position: 'absolute',
                    left: `${x * 100}%`,
                    top: `${y * 100}%`,
                    width: `${Math.max(4, w * 100)}%`,
                    height: `${Math.max(4, h * 100)}%`,
                    padding: '0.55cqw 0.85cqw',
                    borderRadius: '0.55cqw',
                    backgroundColor: isTitle ? soft : card,
                    border: isActive ? `2px solid ${primary}` : `1px solid ${isTitle ? primary : border}`,
                    borderLeft: isTitle ? `0.45cqw solid ${primary}` : undefined,
                    boxShadow: isActive ? `0 0 0 3px color-mix(in srgb, ${primary} 18%, transparent)` : undefined,
                    color: isPlaceholder ? muted : isTitle ? fg : body,
                    fontSize: `${fontCqw}cqw`,
                    fontWeight: isTitle ? 800 : 500,
                    lineHeight: 1.38,
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: isTitle ? 'center' : 'flex-start',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    cursor: onSlotClick ? 'pointer' : 'default',
                    zIndex: isActive ? 5 : 3,
                    transition: 'border-color 0.14s, box-shadow 0.14s',
                  }}
                >
                  {displayText}
                </div>
              )
            })
          : null}
      </div>
    )
  }

  // Mode 2: Restrained 80/15/5 Built-in Slide Renderer (cqw responsive for stage & thumbnails)
  const isCover = sectionCode === 'cover' || layoutType === 'cover'
  const isDivider = layoutType === 'divider' || Boolean(sectionCode && sectionCode.startsWith('divider-'))
  const showHeaders = (tableHeaders || []).slice(0, 6)
  const showRows = (tableRows || []).slice(0, compact ? 4 : 7)
  const showBullets = (bullets || []).slice(0, compact ? 4 : 6)

  if (isCover) {
    const coverBg = thBg
    const coverLines = showBullets.length ? showBullets : (subtitle ? [subtitle] : [])
    return (
      <div className={className} style={wrapStyle} aria-label={title || '封面页预览'}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: coverBg,
            color: thFg,
            padding: '6cqw',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <div style={{ position: 'absolute', right: 0, top: 0, width: '30%', height: '100%', backgroundColor: 'rgba(255,255,255,0.06)' }} />
          <div
            style={{
              position: 'absolute',
              right: '5.5cqw',
              top: '9cqw',
              width: '18cqw',
              height: '18cqw',
              borderRadius: '2cqw',
              backgroundColor: primary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'column',
              color: '#FFFFFF',
              fontWeight: 900,
            }}
          >
            <span style={{ fontSize: '2.9cqw', lineHeight: 1.05 }}>PLAN</span>
            <span style={{ fontSize: '1.5cqw', opacity: 0.88 }}>V4.0</span>
          </div>
          <div
            style={{
              position: 'absolute',
              right: '3.5cqw',
              bottom: '7cqw',
              width: '11cqw',
              height: '11cqw',
              borderRadius: '1.5cqw',
              backgroundColor: secondary,
              opacity: 0.9,
            }}
          />
          <div
            style={{
              ...(smartContent?.defaultCoverObjects ? { position: 'absolute', left: '6%', top: '31%' } : {}),
              display: 'inline-flex',
              alignSelf: 'flex-start',
              padding: '0.45cqw 1.2cqw',
              borderRadius: 999,
              backgroundColor: secondary,
              color: '#0F172A',
              fontSize: '1.15cqw',
              fontWeight: 800,
              marginBottom: '1.6cqw',
            }}
          >
            SYSTEM PLANNING DECK
          </div>
          {!smartContent?.defaultCoverObjects ? <>
          <div style={{ maxWidth: '64%', fontSize: '4.2cqw', fontWeight: 900, lineHeight: 1.2, marginBottom: '1.2cqw', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: compact ? 'nowrap' : 'normal' }}>
            {deckTitle || title || '企划方案'}
          </div>
          {coverLines[0] ? (
            <div style={{ maxWidth: '62%', fontSize: '1.65cqw', opacity: 0.84, lineHeight: 1.48, marginBottom: '2.2cqw', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
              {coverLines[0]}
            </div>
          ) : null}
          <div style={{ maxWidth: '60%', borderTop: '1px solid rgba(255,255,255,0.22)', paddingTop: '1.1cqw', fontSize: '1.25cqw', opacity: 0.78, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {coverLines[1] || '产品企划中心 · 原生 WPS 可编辑演示稿'}
          </div>
          </> : null}
        </div>
        {freeLayer}
      </div>
    )
  }

  if (isDivider) {
    const chParts = (chapter || '').trim().split(/\s+/)
    const chNum = /^\d{2}$/.test(chParts[0] || '') ? chParts[0] : (sectionCode?.replace('divider-', '') || '01')
    const displayTitle = (title || chapter || '').replace(/^过渡页\s*[—-]\s*/, '')
    const dividerSub = (smartContent?.headline || showBullets[0] || '').trim()
    return (
      <div className={className} style={wrapStyle} aria-label={title || '章节过渡页预览'}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: thBg,
            color: thFg,
            padding: '7cqw 8cqw',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '1.6cqw', backgroundColor: primary }} />
          <div
            style={{
              position: 'absolute',
              right: '6cqw',
              top: '50%',
              transform: 'translateY(-50%)',
              fontSize: '20cqw',
              fontWeight: 900,
              lineHeight: 1,
              color: primary,
              opacity: 0.14,
              letterSpacing: '-0.04em',
              userSelect: 'none',
            }}
          >
            {chNum}
          </div>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '1cqw',
              fontSize: '1.6cqw',
              fontWeight: 800,
              color: secondary,
              letterSpacing: '0.14em',
              marginBottom: '1.4cqw',
            }}
          >
            <span>PART {chNum}</span>
          </div>
          <div
            style={{
              maxWidth: '72%',
              fontSize: '4.6cqw',
              fontWeight: 900,
              lineHeight: 1.18,
              color: thFg,
              marginBottom: dividerSub ? '1.6cqw' : '2cqw',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: compact ? 'nowrap' : 'normal',
            }}
          >
            {displayTitle || '章节过渡页'}
          </div>
          <div style={{ width: '8cqw', height: '0.45cqw', borderRadius: 999, backgroundColor: primary, marginBottom: dividerSub ? '1.6cqw' : 0 }} />
          {dividerSub ? (
            <div style={{ maxWidth: '64%', fontSize: '1.55cqw', opacity: 0.78, lineHeight: 1.5 }}>
              {dividerSub}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className={className} style={wrapStyle} aria-label={title || 'PPT 预览'}>
      {chrome?.apply && chrome.background ? (
        <SlideChromeBackgroundLayer theme={theme} background={chrome.background} />
      ) : null}
      {chrome?.apply && chrome.header ? (
        <SlideChromeHeaderLayer
          theme={theme}
          header={chrome.header}
          compact={compact}
          editable={!compact && !readOnly && Boolean(onHeaderTitleChange)}
          onTitleChange={onHeaderTitleChange}
        />
      ) : null}
      <div
        style={{
          position: 'absolute',
          inset: chrome?.apply && chrome.header ? '14.5% 0 0 0' : 0,
          zIndex: 2,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
      {!(chrome?.apply && chrome.header) ? (
        <>
          <div style={{ height: '0.6cqw', backgroundColor: primary, flexShrink: 0 }} />
          <div
            style={{
              padding: '1.8cqw 3.4cqw 1.1cqw',
              borderBottom: `1px solid ${border}`,
              display: 'flex',
              alignItems: 'center',
              gap: '1.1cqw',
              flexShrink: 0,
            }}
          >
            {chapter ? (
              <span
                style={{
                  backgroundColor: primary,
                  color: theme.isDark ? '#0B1120' : '#FFFFFF',
                  fontSize: '1.15cqw',
                  fontWeight: 800,
                  padding: '0.38cqw 0.95cqw',
                  borderRadius: '0.5cqw',
                  flexShrink: 0,
                }}
              >
                {chapter}
              </span>
            ) : null}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '2.15cqw', fontWeight: 800, color: fg, lineHeight: 1.18, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {title || '未命名页面'}
              </div>
              {!compact && subtitle ? (
                <div style={{ fontSize: '1.05cqw', color: muted, marginTop: '0.28cqw', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {subtitle}
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : null}

      <div style={{ flex: 1, padding: '1.35cqw 3.4cqw 1.1cqw', overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: '1.05cqw' }}>
        {showHeaders.length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '1.12cqw', tableLayout: 'fixed', border: `1px solid ${border}` }}>
            <thead>
              <tr>
                {showHeaders.map((h, i) => (
                  <th
                    key={i}
                    style={{
                      backgroundColor: thBg,
                      color: thFg,
                      padding: '0.68cqw 0.85cqw',
                      textAlign: 'left',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {showRows.length > 0 ? (
                showRows.map((row, ri) => (
                  <tr
                    key={ri}
                    onClick={onRowClick ? () => onRowClick(ri) : undefined}
                    style={{
                      backgroundColor: ri % 2 === 1 ? soft : bg,
                      cursor: onRowClick ? 'pointer' : undefined,
                      boxShadow: activeRowIndex === ri ? `inset 0 0 0 2px ${primary}` : undefined,
                    }}
                  >
                    {showHeaders.map((_, ci) => (
                      <td
                        key={ci}
                        style={{
                          padding: '0.62cqw 0.85cqw',
                          borderTop: `1px solid ${border}`,
                          color: ci === showHeaders.length - 1 ? primary : body,
                          fontWeight: ci === 0 ? 700 : 400,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {row[ci] || '—'}
                      </td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={showHeaders.length} style={{ padding: '2.4cqw 1cqw', textAlign: 'center', color: muted }}>
                    在右侧「内容」区录入数据，或直接从 Excel / WPS 粘贴多格表格
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : showBullets.length > 0 ? (
          layoutType === 'card-grid' || layoutType === 'quadrant' ? (
            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: showBullets.length >= 4 ? '1fr 1fr' : `repeat(${Math.min(3, showBullets.length)}, 1fr)`, gap: '1.2cqw', minHeight: 0 }}>
              {showBullets.slice(0, 4).map((line, i) => (
                <div
                  key={i}
                  style={{
                    backgroundColor: card,
                    border: `1px solid ${border}`,
                    borderTop: `0.45cqw solid ${i % 2 === 0 ? primary : secondary}`,
                    borderRadius: '0.85cqw',
                    padding: '1.2cqw 1.35cqw',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.55cqw',
                    overflow: 'hidden',
                  }}
                >
                  <span style={{ fontSize: '1.05cqw', fontWeight: 800, color: i % 2 === 0 ? primary : secondary }}>0{i + 1}</span>
                  <div style={{ fontSize: '1.18cqw', color: body, lineHeight: 1.48 }}>{line}</div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85cqw' }}>
              {showBullets.map((line, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    gap: '0.8cqw',
                    padding: '0.75cqw 1.1cqw',
                    borderRadius: '0.65cqw',
                    backgroundColor: i === 0 ? soft : card,
                    borderLeft: i === 0 ? `0.4cqw solid ${primary}` : `1px solid ${border}`,
                    fontSize: '1.18cqw',
                    color: i === 0 ? fg : body,
                    fontWeight: i === 0 ? 700 : 400,
                    lineHeight: 1.45,
                  }}
                >
                  <span style={{ color: primary, fontWeight: 800, flexShrink: 0 }}>0{i + 1}</span>
                  <span style={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                    {line}
                  </span>
                </div>
              ))}
            </div>
          )
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: muted, fontSize: '1.25cqw' }}>
            在右侧「内容」填写正文，或切至「版面」套用本页 1:1 真页母版
          </div>
        )}
      </div>

      <div
        style={{
          padding: '0.45cqw 3.4cqw 0.95cqw',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '0.96cqw',
          color: muted,
          flexShrink: 0,
        }}
      >
        <span>{deckTitle || '企划中心 · 原生 WPS 演示稿'}</span>
        <span style={{ fontWeight: 700 }}>{pageIndicator || ''}</span>
      </div>
      </div>
      {freeLayer}
    </div>
  )
}
