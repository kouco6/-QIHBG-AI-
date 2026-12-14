/**
 * Shared Pure Table Model & Business Policy Engine for Planning Center.
 *
 * Used uniformly by:
 * - 16:9 Canvas Native-PPT Table (`ppt-canvas-table.tsx`)
 * - Expanded Wide-Table Modal (`planning-center-table-modal.tsx`)
 * - Right Inspector Compact Table Summary Card (`planning-center-workspace.tsx`)
 *
 * Strictly follows `docs/企划中心定位与重塑方案-20261209.md`:
 * - Distinguishes business tables vs ordinary tables by node structural metadata (never by slide index).
 * - Preserves required columns and rating-highlight relationships on business tables.
 * - Keeps column width percentages normalized to 100% so tables never break out of layout bounds.
 */

export type PptTableKind = 'standard' | 'rating-matrix' | 'manpower' | 'cost'

export type RatingColMap = {
  d: number
  c: number
  b: number
  a: number
  evalCol: number
}

export type PptTablePolicy = {
  kind: PptTableKind
  kindLabel: string
  /** Column indices that cannot be deleted (and whose structural role is protected). */
  fixedColIndices: number[]
  /** Names of fixed columns for UI display. */
  fixedColNames: string[]
  allowAddRow: boolean
  allowDeleteRow: boolean
  allowAddCol: boolean
  allowDeleteCol: boolean
  allowEditHeader: boolean
  /** For 12-dimension standards rating matrix: column index of「等级评估」and D/C/B/A columns. */
  ratingCols: RatingColMap | null
}

export const RATING_GRADE_OPTIONS = ['A', 'B', 'C', 'D', '/'] as const

export function findRatingMatrixCols(headers: string[]): RatingColMap | null {
  const hList = (headers || []).map(h => String(h || '').trim())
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

const MANPOWER_HEADER_RE = /(人天|工时|人力|编制|hc|人数|投入人月|研发人力)/i
const COST_HEADER_RE = /(成本|单价|金额|总价|预算|毛利|bom|费用|报价)/i
const CALC_FIXED_HEADER_RE = /(合计|小计|总计|汇总|评级|等级|评估|人天|工时|成本|单价|金额|总价|预算|毛利)/i

export function detectTablePolicy(params: {
  headers: string[]
  rows?: string[][]
  explicitKind?: PptTableKind
  explicitLockedCols?: number[]
}): PptTablePolicy {
  const headers = (params.headers || []).map(h => String(h || '').trim())
  const rows = params.rows || []
  const ratingCols = findRatingMatrixCols(headers)

  if (params.explicitKind === 'rating-matrix' || (ratingCols && ratingCols.evalCol >= 0 && rows.length >= 1)) {
    const allIndices = headers.map((_, idx) => idx)
    return {
      kind: 'rating-matrix',
      kindLabel: '12 维评定业务表',
      fixedColIndices: allIndices,
      fixedColNames: headers.filter(Boolean),
      allowAddRow: true,
      allowDeleteRow: true,
      allowAddCol: false,
      allowDeleteCol: false,
      allowEditHeader: false,
      ratingCols,
    }
  }

  const hasManpower = params.explicitKind === 'manpower' || headers.some(h => MANPOWER_HEADER_RE.test(h))
  const hasCost = params.explicitKind === 'cost' || headers.some(h => COST_HEADER_RE.test(h))

  if (hasManpower || hasCost) {
    const kind: PptTableKind = params.explicitKind === 'manpower' || (!hasCost && hasManpower) ? 'manpower' : 'cost'
    const lockedSet = new Set<number>(params.explicitLockedCols || [])
    headers.forEach((h, idx) => {
      if (idx === 0 || CALC_FIXED_HEADER_RE.test(h)) lockedSet.add(idx)
    })
    const fixedColIndices = [...lockedSet].filter(i => i >= 0 && i < headers.length).sort((a, b) => a - b)
    return {
      kind,
      kindLabel: kind === 'manpower' ? '人力测算业务表' : '成本测算业务表',
      fixedColIndices,
      fixedColNames: fixedColIndices.map(i => headers[i]).filter(Boolean),
      allowAddRow: true,
      allowDeleteRow: true,
      allowAddCol: true,
      allowDeleteCol: true,
      allowEditHeader: true,
      ratingCols: null,
    }
  }

  const explicitLocked = (params.explicitLockedCols || []).filter(i => i >= 0 && i < headers.length)
  return {
    kind: 'standard',
    kindLabel: '普通数据表',
    fixedColIndices: explicitLocked,
    fixedColNames: explicitLocked.map(i => headers[i]).filter(Boolean),
    allowAddRow: true,
    allowDeleteRow: true,
    allowAddCol: true,
    allowDeleteCol: true,
    allowEditHeader: true,
    ratingCols: null,
  }
}

export function computeRatingHighlightCells(
  headers: string[],
  rows: string[][],
  stdRatings?: Record<string, string> | null,
): Record<string, 'accent' | 'badge'> {
  const rCols = findRatingMatrixCols(headers)
  if (!rCols || rCols.evalCol < 0) return {}
  const hl: Record<string, 'accent' | 'badge'> = {}
  rows.forEach((r, ri) => {
    const dim = String(r[0] || '').trim()
    const rawGrade = String(r[rCols.evalCol] ?? (stdRatings && stdRatings[dim]) ?? '').trim().toUpperCase()
    const targetCol =
      rawGrade === 'D' ? rCols.d : rawGrade === 'C' ? rCols.c : rawGrade === 'B' ? rCols.b : rawGrade === 'A' ? rCols.a : -1
    if (targetCol >= 0) hl[`${ri}:${targetCol}`] = 'accent'
    if (rawGrade) hl[`${ri}:${rCols.evalCol}`] = 'badge'
  })
  return hl
}

export function normalizeColWidths(colWidths: number[] | null | undefined, colCount: number, minPct = 6): number[] {
  const count = Math.max(1, colCount)
  if (!Array.isArray(colWidths) || colWidths.length !== count) {
    const even = Number((100 / count).toFixed(2))
    const out = Array.from({ length: count }, () => even)
    const diff = Number((100 - out.reduce((a, b) => a + b, 0)).toFixed(2))
    out[out.length - 1] = Number((out[out.length - 1] + diff).toFixed(2))
    return out
  }
  const safeMin = Math.min(minPct, Math.floor(80 / count))
  const clamped = colWidths.map(v => (Number.isFinite(v) && v > 0 ? v : 1))
  const total = clamped.reduce((a, b) => a + b, 0) || 1
  const pcts = clamped.map(v => Math.max(safeMin, (v / total) * 100))
  const pTot = pcts.reduce((a, b) => a + b, 0) || 100
  const scaled = pcts.map(v => Number(((v / pTot) * 100).toFixed(2)))
  const diff = Number((100 - scaled.reduce((a, b) => a + b, 0)).toFixed(2))
  scaled[scaled.length - 1] = Number(Math.max(safeMin, scaled[scaled.length - 1] + diff).toFixed(2))
  return scaled
}

export function normalizeTableRows(rows: string[][], colCount: number): string[][] {
  const count = Math.max(1, colCount)
  const list = Array.isArray(rows) ? rows : []
  return list.map(r => {
    const copy = Array.isArray(r) ? r.map(c => String(c ?? '')) : []
    while (copy.length < count) copy.push('')
    return copy.slice(0, count)
  })
}

export function insertTableRow(rows: string[][], colCount: number, atIndex: number): string[][] {
  const safe = normalizeTableRows(rows, colCount)
  const idx = Math.max(0, Math.min(safe.length, atIndex))
  const next = safe.map(r => [...r])
  next.splice(idx, 0, Array.from({ length: Math.max(1, colCount) }, () => ''))
  return next
}

export function deleteTableRow(rows: string[][], colCount: number, atIndex: number): string[][] {
  const safe = normalizeTableRows(rows, colCount)
  if (safe.length <= 1) {
    return [Array.from({ length: Math.max(1, colCount) }, () => '')]
  }
  const idx = Math.max(0, Math.min(safe.length - 1, atIndex))
  const next = safe.map(r => [...r])
  next.splice(idx, 1)
  return next
}

export function insertTableCol(
  headers: string[],
  rows: string[][],
  colWidths: number[] | null | undefined,
  atIndex: number,
  newHeader?: string,
): { headers: string[]; rows: string[][]; colWidths: number[] } {
  const colCount = Math.max(1, headers.length)
  const idx = Math.max(0, Math.min(colCount, atIndex))
  const nextHeaders = [...headers]
  nextHeaders.splice(idx, 0, newHeader || `列 ${colCount + 1}`)

  const safeRows = normalizeTableRows(rows, colCount)
  const nextRows = safeRows.map(r => {
    const copy = [...r]
    copy.splice(idx, 0, '')
    return copy
  })

  const baseW = normalizeColWidths(colWidths, colCount)
  const newW = Math.max(8, Number((100 / (colCount + 1)).toFixed(2)))
  const shrinkRatio = (100 - newW) / 100
  const nextW = baseW.map(w => Number((w * shrinkRatio).toFixed(2)))
  nextW.splice(idx, 0, newW)
  return {
    headers: nextHeaders,
    rows: nextRows,
    colWidths: normalizeColWidths(nextW, nextHeaders.length),
  }
}

export function deleteTableCol(
  headers: string[],
  rows: string[][],
  colWidths: number[] | null | undefined,
  atIndex: number,
  lockedCols: number[] = [],
): { headers: string[]; rows: string[][]; colWidths: number[]; blocked?: boolean } {
  const colCount = headers.length
  if (colCount <= 1 || atIndex < 0 || atIndex >= colCount || lockedCols.includes(atIndex)) {
    return {
      headers,
      rows: normalizeTableRows(rows, Math.max(1, colCount)),
      colWidths: normalizeColWidths(colWidths, Math.max(1, colCount)),
      blocked: true,
    }
  }
  const nextHeaders = headers.filter((_, i) => i !== atIndex)
  const safeRows = normalizeTableRows(rows, colCount)
  const nextRows = safeRows.map(r => r.filter((_, i) => i !== atIndex))
  const baseW = normalizeColWidths(colWidths, colCount).filter((_, i) => i !== atIndex)
  return {
    headers: nextHeaders,
    rows: nextRows,
    colWidths: normalizeColWidths(baseW, nextHeaders.length),
  }
}

export function parseTsvMatrix(raw: string): string[][] {
  const cleaned = String(raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const trimmed = cleaned.endsWith('\n') ? cleaned.slice(0, -1) : cleaned
  if (!trimmed) return []
  return trimmed.split('\n').map(line => line.split('\t'))
}

export function serializeTsvRange(rows: string[][], r1: number, r2: number, c1: number, c2: number): string {
  const lines: string[] = []
  for (let r = r1; r <= r2; r += 1) {
    const cols: string[] = []
    for (let c = c1; c <= c2; c += 1) {
      cols.push(String(rows[r]?.[c] ?? '').replace(/\t|\n/g, ' '))
    }
    lines.push(cols.join('\t'))
  }
  return lines.join('\n')
}

export function applyTsvPaste(params: {
  headers: string[]
  rows: string[][]
  colWidths?: number[] | null
  startRow: number
  startCol: number
  matrix: string[][]
  allowAddCols: boolean
  ratingEvalCol?: number
}): {
  headers: string[]
  rows: string[][]
  colWidths?: number[]
  endRow: number
  endCol: number
  addedCols: number
  addedRows: number
} {
  const { matrix, startRow, startCol, allowAddCols, ratingEvalCol = -1 } = params
  let nextHeaders = [...params.headers]
  const maxPasteCols = Math.max(1, ...matrix.map(m => m.length))
  const targetColCount = allowAddCols ? Math.max(nextHeaders.length, startCol + maxPasteCols) : nextHeaders.length
  let addedCols = 0
  let nextWidths = params.colWidths ? [...params.colWidths] : undefined

  while (nextHeaders.length < targetColCount) {
    addedCols += 1
    nextHeaders.push(`列 ${nextHeaders.length + 1}`)
  }
  if (addedCols > 0 && nextWidths) {
    const avg = 100 / nextHeaders.length
    while (nextWidths.length < nextHeaders.length) nextWidths.push(avg)
    nextWidths = normalizeColWidths(nextWidths, nextHeaders.length)
  }

  const nextRows = normalizeTableRows(params.rows, nextHeaders.length)
  const prevRowCount = nextRows.length
  while (nextRows.length < startRow + matrix.length) {
    nextRows.push(Array.from({ length: nextHeaders.length }, () => ''))
  }
  const addedRows = Math.max(0, nextRows.length - prevRowCount)

  for (let dr = 0; dr < matrix.length; dr += 1) {
    for (let dc = 0; dc < matrix[dr].length; dc += 1) {
      const tc = startCol + dc
      if (tc < nextHeaders.length) {
        let cellVal = String(matrix[dr][dc] ?? '').trim()
        if (ratingEvalCol >= 0 && tc === ratingEvalCol) {
          const up = cellVal.toUpperCase()
          if (['A', 'B', 'C', 'D', '/', '↓', '↑'].includes(up)) {
            cellVal = up
          } else {
            continue
          }
        }
        nextRows[startRow + dr][tc] = cellVal
      }
    }
  }

  return {
    headers: nextHeaders,
    rows: nextRows,
    colWidths: nextWidths,
    endRow: startRow + matrix.length - 1,
    endCol: Math.min(nextHeaders.length - 1, startCol + maxPasteCols - 1),
    addedCols,
    addedRows,
  }
}
