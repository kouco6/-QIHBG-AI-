/**
 * WPS Presentation-Style Geometry, Smart Guides, Align/Distribute/Match-Size & Grouping Engine.
 *
 * Works uniformly across BOTH elastic SmartBoxCanvas nodes (`blockSkins[key]`)
 * and free floating items (`freeItems[]`), measured in 16:9 slide percentage coordinates (0..100).
 */
import type { PcContentModel } from './planning-center'

export type StageBoxRect = {
  key: string
  xPct: number
  yPct: number
  wPct: number
  hPct: number
}

export type WpsAlignOp = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
export type WpsDistributeAxis = 'horizontal' | 'vertical'
export type WpsMatchSizeMode = 'width' | 'height' | 'both'
export type WpsAlignScope = 'selection' | 'slide'

export type SnapGuideLine = {
  axis: 'x' | 'y'
  pct: number
  kind: 'center' | 'edge'
}

export type EqualGapGuide = {
  axis: 'x' | 'y'
  startPct: number
  endPct: number
  crossPct: number
  gapPct: number
}

export type GeometryPatch = {
  dxPct?: number
  dyPct?: number
  xPct?: number
  yPct?: number
  rotation?: number
  wPct?: number
  hPct?: number
}

const r2 = (v: number) => Number(v.toFixed(3))
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Measure exact slide-percentage bounding box of a single [data-sel-key] element. */
export function measureStageRect(stageEl: HTMLElement | null, key: string, unrotated = false): StageBoxRect | null {
  if (!stageEl || !key) return null
  const wr = stageEl.getBoundingClientRect()
  if (wr.width < 40 || wr.height < 40) return null
  const safe = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(key) : key
  const el = stageEl.querySelector(`[data-sel-key="${safe}"]`) as HTMLElement | null
  if (!el) return null
  const er = el.getBoundingClientRect()
  if (er.width <= 0 || er.height <= 0) return null
  const w = unrotated ? el.offsetWidth : er.width
  const h = unrotated ? el.offsetHeight : er.height
  return {
    key,
    xPct: r2(((er.left + (er.width - w) / 2 - wr.left) / wr.width) * 100),
    yPct: r2(((er.top + (er.height - h) / 2 - wr.top) / wr.height) * 100),
    wPct: r2((w / wr.width) * 100),
    hPct: r2((h / wr.height) * 100),
  }
}

/** Measure all top-level selectable elements on the 16:9 stage (skipping pure container/icon duplicates). */
export function measureAllSelectableStageRects(stageEl: HTMLElement | null): StageBoxRect[] {
  if (!stageEl) return []
  const wr = stageEl.getBoundingClientRect()
  if (wr.width < 40 || wr.height < 40) return []
  const nodes = Array.from(stageEl.querySelectorAll('[data-sel-key]')) as HTMLElement[]
  const seen = new Set<string>()
  const out: StageBoxRect[] = []
  for (const el of nodes) {
    const key = el.getAttribute('data-sel-key') || ''
    if (!key || seen.has(key)) continue
    // Skip structural wrappers (vstack/hstack/frame containers that cover almost the entire slide)
    const blockType = el.getAttribute('data-smart-block-type')
    if (blockType === 'vstack' || blockType === 'hstack') continue
    if (key.endsWith(':icon')) continue
    const er = el.getBoundingClientRect()
    if (er.width < 6 || er.height < 6) continue
    const wPct = (er.width / wr.width) * 100
    const hPct = (er.height / wr.height) * 100
    if (wPct > 94 && hPct > 84) continue
    seen.add(key)
    out.push({
      key,
      xPct: r2(((er.left - wr.left) / wr.width) * 100),
      yPct: r2(((er.top - wr.top) / wr.height) * 100),
      wPct: r2(wPct),
      hPct: r2(hPct),
    })
  }
  return out
}

/** A transform must only hit the highest selected element in each DOM branch. */
export function collapseNestedStageSelection(stage: HTMLElement | null, keys: string[]): string[] {
  if (!stage || keys.length < 2) return keys
  const selected = new Set(keys)
  return keys.filter(key => {
    let parent = stage.querySelector(`[data-sel-key="${CSS.escape(key)}"]`)?.parentElement
    while (parent && parent !== stage) {
      if (selected.has(parent.dataset.selKey || '')) return false
      parent = parent.parentElement
    }
    return true
  })
}

/** Combine multiple bounding rects into one outer bounding rect. */
export function unionStageRects(rects: StageBoxRect[]): StageBoxRect | null {
  if (!rects.length) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of rects) {
    minX = Math.min(minX, b.xPct)
    minY = Math.min(minY, b.yPct)
    maxX = Math.max(maxX, b.xPct + b.wPct)
    maxY = Math.max(maxY, b.yPct + b.hPct)
  }
  return {
    key: '__union__',
    xPct: r2(minX),
    yPct: r2(minY),
    wPct: r2(Math.max(1, maxX - minX)),
    hPct: r2(Math.max(1, maxY - minY)),
  }
}

/** Apply an outer-box resize or position change proportionally to its members. */
export function scaleStageSelection(rects: StageBoxRect[], patch: GeometryPatch): Record<string, GeometryPatch> {
  const outer = unionStageRects(rects)
  if (!outer) return {}
  const sx = (patch.wPct ?? outer.wPct) / outer.wPct
  const sy = (patch.hPct ?? outer.hPct) / outer.hPct
  const x = patch.xPct ?? outer.xPct + (patch.dxPct || 0)
  const y = patch.yPct ?? outer.yPct + (patch.dyPct || 0)
  return Object.fromEntries(rects.map(member => [member.key, {
    dxPct: x + (member.xPct - outer.xPct) * sx - member.xPct,
    dyPct: y + (member.yPct - outer.yPct) * sy - member.yPct,
    ...(patch.wPct === undefined ? {} : { wPct: member.wPct * sx }),
    ...(patch.hPct === undefined ? {} : { hPct: member.hPct * sy }),
  }]))
}

/** Compute WPS 6-way alignment deltas relative to either selection bounds or slide safe area. */
export function computeWpsAlignDeltas(
  rects: StageBoxRect[],
  op: WpsAlignOp,
  scope: WpsAlignScope,
): Record<string, GeometryPatch> {
  if (!rects.length) return {}
  const useSlide = scope === 'slide' || rects.length === 1
  const bounds = useSlide
    ? { xPct: 0, yPct: 0, wPct: 100, hPct: 100 }
    : unionStageRects(rects)!
  const leftEdge = bounds.xPct
  const rightEdge = bounds.xPct + bounds.wPct
  const centerX = bounds.xPct + bounds.wPct / 2
  const topEdge = bounds.yPct
  const bottomEdge = bounds.yPct + bounds.hPct
  const centerY = bounds.yPct + bounds.hPct / 2

  const out: Record<string, GeometryPatch> = {}
  for (const b of rects) {
    let dxPct = 0
    let dyPct = 0
    if (op === 'left') dxPct = leftEdge - b.xPct
    else if (op === 'right') dxPct = rightEdge - (b.xPct + b.wPct)
    else if (op === 'centerX') dxPct = centerX - (b.xPct + b.wPct / 2)
    else if (op === 'top') dyPct = topEdge - b.yPct
    else if (op === 'bottom') dyPct = bottomEdge - (b.yPct + b.hPct)
    else if (op === 'centerY') dyPct = centerY - (b.yPct + b.hPct / 2)
    if (Math.abs(dxPct) > 0.05 || Math.abs(dyPct) > 0.05) {
      out[b.key] = { dxPct: r2(dxPct), dyPct: r2(dyPct) }
    }
  }
  return out
}

/** Compute WPS horizontal / vertical equal-gap distribution deltas (requires 3+ elements). */
export function computeWpsDistributeDeltas(
  rects: StageBoxRect[],
  axis: WpsDistributeAxis,
): Record<string, GeometryPatch> {
  if (rects.length < 3) return {}
  const out: Record<string, GeometryPatch> = {}
  if (axis === 'horizontal') {
    const sorted = [...rects].sort((a, b) => a.xPct - b.xPct)
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const totalSpan = last.xPct + last.wPct - first.xPct
    const sumW = sorted.reduce((acc, b) => acc + b.wPct, 0)
    const gap = (totalSpan - sumW) / (sorted.length - 1)
    let cursor = first.xPct
    for (const b of sorted) {
      const dx = cursor - b.xPct
      if (Math.abs(dx) > 0.05) out[b.key] = { dxPct: r2(dx) }
      cursor += b.wPct + gap
    }
  } else {
    const sorted = [...rects].sort((a, b) => a.yPct - b.yPct)
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const totalSpan = last.yPct + last.hPct - first.yPct
    const sumH = sorted.reduce((acc, b) => acc + b.hPct, 0)
    const gap = (totalSpan - sumH) / (sorted.length - 1)
    let cursor = first.yPct
    for (const b of sorted) {
      const dy = cursor - b.yPct
      if (Math.abs(dy) > 0.05) out[b.key] = { dyPct: r2(dy) }
      cursor += b.hPct + gap
    }
  }
  return out
}

/** Compute WPS Equal-Width / Equal-Height / Equal-Size patches anchored on the last selected element. */
export function computeWpsMatchSize(
  rects: StageBoxRect[],
  mode: WpsMatchSizeMode,
  anchorKey?: string,
): Record<string, GeometryPatch> {
  if (rects.length < 2) return {}
  const anchor = (anchorKey ? rects.find(r => r.key === anchorKey) : null) || rects[rects.length - 1]
  const out: Record<string, GeometryPatch> = {}
  for (const b of rects) {
    const patch: GeometryPatch = {}
    if (mode === 'width' || mode === 'both') patch.wPct = r2(clamp(anchor.wPct, 4, 96))
    if (mode === 'height' || mode === 'both') patch.hPct = r2(clamp(anchor.hPct, 4, 92))
    out[b.key] = patch
  }
  return out
}

/**
 * Compute WPS magnetic smart alignment guides + equal-gap spacing rulers while dragging.
 */
export function computeWpsSmartSnap(
  moving: { xPct: number; yPct: number; wPct: number; hPct: number },
  siblings: StageBoxRect[],
  threshold = 0.85,
): {
  snapDx: number
  snapDy: number
  lines: SnapGuideLine[]
  gapGuides: EqualGapGuide[]
} {
  let snapDx = 0
  let snapDy = 0
  const lines: SnapGuideLine[] = []
  const gapGuides: EqualGapGuide[] = []

  const xTargets: { pct: number; kind: 'center' | 'edge' }[] = [
    { pct: 3.4, kind: 'edge' },
    { pct: 50, kind: 'center' },
    { pct: 96.6, kind: 'edge' },
  ]
  const yTargets: { pct: number; kind: 'center' | 'edge' }[] = [
    { pct: 14.5, kind: 'edge' },
    { pct: 50, kind: 'center' },
    { pct: 93.5, kind: 'edge' },
  ]
  for (const s of siblings) {
    xTargets.push(
      { pct: s.xPct, kind: 'edge' },
      { pct: s.xPct + s.wPct / 2, kind: 'center' },
      { pct: s.xPct + s.wPct, kind: 'edge' },
    )
    yTargets.push(
      { pct: s.yPct, kind: 'edge' },
      { pct: s.yPct + s.hPct / 2, kind: 'center' },
      { pct: s.yPct + s.hPct, kind: 'edge' },
    )
  }

  const mL = moving.xPct
  const mCx = moving.xPct + moving.wPct / 2
  const mR = moving.xPct + moving.wPct
  let bestXDist = threshold + 0.01
  let bestXLine: SnapGuideLine | null = null
  for (const t of xTargets) {
    for (const [edge, diff] of [
      [mCx, t.pct - mCx],
      [mL, t.pct - mL],
      [mR, t.pct - mR],
    ] as const) {
      void edge
      const ad = Math.abs(diff)
      if (ad < bestXDist) {
        bestXDist = ad
        snapDx = diff
        bestXLine = { axis: 'x', pct: r2(t.pct), kind: t.kind }
      }
    }
  }
  if (bestXLine) lines.push(bestXLine)

  const mT = moving.yPct
  const mCy = moving.yPct + moving.hPct / 2
  const mB = moving.yPct + moving.hPct
  let bestYDist = threshold + 0.01
  let bestYLine: SnapGuideLine | null = null
  for (const t of yTargets) {
    for (const diff of [t.pct - mCy, t.pct - mT, t.pct - mB]) {
      const ad = Math.abs(diff)
      if (ad < bestYDist) {
        bestYDist = ad
        snapDy = diff
        bestYLine = { axis: 'y', pct: r2(t.pct), kind: t.kind }
      }
    }
  }
  if (bestYLine) lines.push(bestYLine)

  // Horizontal equal-gap detection among row-overlapping siblings
  const effX = moving.xPct + snapDx
  const effY = moving.yPct + snapDy
  const rowSibs = siblings
    .filter(s => Math.min(effY + moving.hPct, s.yPct + s.hPct) - Math.max(effY, s.yPct) > 2)
    .sort((a, b) => a.xPct - b.xPct)
  if (rowSibs.length >= 2) {
    const crossY = effY + moving.hPct / 2
    for (let i = 0; i < rowSibs.length - 1; i++) {
      const a = rowSibs[i]
      const b = rowSibs[i + 1]
      const g = b.xPct - (a.xPct + a.wPct)
      if (g < 0.5 || g > 40) continue
      // Check if moving sits to the right of b with same gap g
      const gapRight = effX - (b.xPct + b.wPct)
      if (Math.abs(gapRight - g) <= threshold) {
        if (!bestXLine) snapDx = b.xPct + b.wPct + g - moving.xPct
        gapGuides.push(
          { axis: 'x', startPct: r2(a.xPct + a.wPct), endPct: r2(b.xPct), crossPct: r2(crossY), gapPct: r2(g) },
          { axis: 'x', startPct: r2(b.xPct + b.wPct), endPct: r2(moving.xPct + snapDx), crossPct: r2(crossY), gapPct: r2(g) },
        )
        break
      }
      // Check if moving sits to the left of a with same gap g
      const gapLeft = a.xPct - (effX + moving.wPct)
      if (Math.abs(gapLeft - g) <= threshold) {
        if (!bestXLine) snapDx = a.xPct - g - moving.wPct - moving.xPct
        gapGuides.push(
          { axis: 'x', startPct: r2(moving.xPct + snapDx + moving.wPct), endPct: r2(a.xPct), crossPct: r2(crossY), gapPct: r2(g) },
          { axis: 'x', startPct: r2(a.xPct + a.wPct), endPct: r2(b.xPct), crossPct: r2(crossY), gapPct: r2(g) },
        )
        break
      }
    }
  }

  return { snapDx: r2(snapDx), snapDy: r2(snapDy), lines, gapGuides }
}

/** Find the group ID containing a selection key (if any). */
export function findGroupForKey(
  key: string,
  groups?: Record<string, string[]> | null,
): { groupId: string; members: string[] } | null {
  if (!key || !groups) return null
  for (const [gid, members] of Object.entries(groups)) {
    if (Array.isArray(members) && members.includes(key) && members.length >= 2) {
      return { groupId: gid, members }
    }
  }
  return null
}

/** Expand a list of selection keys to include all co-members of any touched group. */
export function expandSelectionWithGroups(
  keys: string[],
  groups?: Record<string, string[]> | null,
): string[] {
  if (!groups || !keys.length) return keys
  const out = new Set<string>()
  for (const k of keys) {
    const grp = findGroupForKey(k, groups)
    if (grp) grp.members.forEach(m => out.add(m))
    else out.add(k)
  }
  return Array.from(out)
}

/**
 * Atomically apply geometry deltas/overrides across BOTH elastic blockSkins and freeItems.
 */
export function applyGeometryPatchesToCm(
  prev: PcContentModel,
  patches: Record<string, GeometryPatch>,
): PcContentModel {
  const entries = Object.entries(patches)
  if (!entries.length) return prev
  const curSkins = { ...(prev.blockSkins || {}) }
  let freeItems = prev.freeItems ? prev.freeItems.map(fi => ({ ...fi })) : undefined

  for (const [key, patch] of entries) {
    if (key.startsWith('free:')) {
      const fid = key.slice(5)
      if (!freeItems) continue
      freeItems = freeItems.map(fi => {
        if (fi.id !== fid) return fi
        const nextX = r2(clamp(patch.xPct ?? (fi.xPct + (patch.dxPct ?? 0)), -100, 200))
        const nextY = r2(clamp(patch.yPct ?? (fi.yPct + (patch.dyPct ?? 0)), -100, 200))
        const nextW = patch.wPct !== undefined ? r2(clamp(patch.wPct, 4, 96)) : fi.wPct
        const nextH = patch.hPct !== undefined ? r2(clamp(patch.hPct, 4, 94)) : fi.hPct
        return {
          ...fi,
          xPct: nextX,
          yPct: nextY,
          wPct: nextW,
          ...(patch.rotation !== undefined ? { rotation: patch.rotation } : {}),
          ...(nextH !== undefined ? { hPct: nextH } : {}),
        }
      })
    } else {
      const existing = { ...(curSkins[key] || {}) }
      if (patch.dxPct !== undefined) {
        const nx = r2(clamp((existing.offsetXPct || 0) + patch.dxPct, -92, 92))
        if (Math.abs(nx) < 0.05) delete existing.offsetXPct
        else existing.offsetXPct = nx
      }
      if (patch.dyPct !== undefined) {
        const ny = r2(clamp((existing.offsetYPct || 0) + patch.dyPct, -92, 92))
        if (Math.abs(ny) < 0.05) delete existing.offsetYPct
        else existing.offsetYPct = ny
      }
      if (patch.wPct !== undefined) {
        existing.widthPct = r2(clamp(patch.wPct, 4, 96))
      }
      if (patch.hPct !== undefined) {
        existing.heightPct = r2(clamp(patch.hPct, 4, 94))
      }
      if (patch.rotation !== undefined) existing.rotation = patch.rotation
      if (Object.keys(existing).length === 0) delete curSkins[key]
      else curSkins[key] = existing
    }
  }
  return {
    ...prev,
    blockSkins: curSkins,
    ...(freeItems ? { freeItems } : {}),
  }
}
