/**
 * Unified WPS-Style Single-Box Inline Rich-Text Editor (单一矩形框内连续富文本编辑).
 *
 * Eliminates fragmented multi-box outlines when partial text is bolded or recolored:
 *  - Display mode: renders all SmartTextRun[] seamlessly inside ONE unified text container
 *  - Edit mode (double-click or click inside already-selected box): continuous contentEditable
 *    with dashed WPS border, supporting drag-selection of any substring for partial
 *    bold / underline / color / font-size formatting (via Mini Toolbar, Ctrl+B/U, Top Bar, or Right Pane)
 *  - Preserves exact DOM Selection range across consecutive formatting actions
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { SmartTextRun } from './ppt-box-tree'

export type TextRunFormatPatch = {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  color?: string
  pt?: number
  ptDelta?: number
  clear?: boolean
}

export type CanvasTextSelectionState = {
  targetKey: string
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }
  isBold: boolean
  isUnderline: boolean
  color?: string
  pt: number
  applyFormat: (patch: TextRunFormatPatch) => void
}

function sameRunStyle(a: SmartTextRun, b: SmartTextRun): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    (a.color || '') === (b.color || '') &&
    (a.pt ?? 0) === (b.pt ?? 0)
  )
}

export function normalizeSmartRuns(runs: SmartTextRun[]): SmartTextRun[] {
  const out: SmartTextRun[] = []
  for (const r of runs) {
    if (!r.text) continue
    const clean: SmartTextRun = { text: r.text }
    if (r.bold !== undefined) clean.bold = r.bold
    if (r.italic !== undefined) clean.italic = r.italic
    if (r.underline !== undefined) clean.underline = r.underline
    if (r.color) clean.color = r.color
    if (r.pt !== undefined) clean.pt = r.pt
    const prev = out[out.length - 1]
    if (prev && sameRunStyle(prev, clean)) {
      prev.text += clean.text
    } else {
      out.push(clean)
    }
  }
  return out
}

export function applyRunsRangeFormat(
  runs: SmartTextRun[],
  start: number,
  end: number,
  patch: TextRunFormatPatch,
  baseDefaults: { pt: number; bold: boolean; underline: boolean },
): SmartTextRun[] {
  if (end <= start) return normalizeSmartRuns(runs)
  const pieces: SmartTextRun[] = []
  let cursor = 0
  for (const run of runs) {
    const len = run.text.length
    const rStart = cursor
    const rEnd = cursor + len
    cursor = rEnd
    if (rEnd <= start || rStart >= end) {
      pieces.push({ ...run })
      continue
    }
    const overlapStart = Math.max(start, rStart) - rStart
    const overlapEnd = Math.min(end, rEnd) - rStart
    if (overlapStart > 0) {
      pieces.push({ ...run, text: run.text.slice(0, overlapStart) })
    }
    const mid: SmartTextRun = { ...run, text: run.text.slice(overlapStart, overlapEnd) }
    if (patch.clear) {
      delete mid.bold
      delete mid.italic
      delete mid.underline
      delete mid.color
      delete mid.pt
    } else {
      if (patch.bold !== undefined) mid.bold = patch.bold
      if (patch.italic !== undefined) mid.italic = patch.italic
      if (patch.underline !== undefined) mid.underline = patch.underline
      if (patch.color !== undefined) {
        if (patch.color === 'auto' || patch.color === '') delete mid.color
        else mid.color = patch.color
      }
      if (patch.pt !== undefined) {
        mid.pt = Math.max(9, Math.min(180, Number(patch.pt.toFixed(1))))
      } else if (patch.ptDelta !== undefined) {
        const curPt = mid.pt ?? baseDefaults.pt
        mid.pt = Math.max(9, Math.min(180, Number((curPt + patch.ptDelta).toFixed(1))))
      }
    }
    pieces.push(mid)
    if (overlapEnd < len) {
      pieces.push({ ...run, text: run.text.slice(overlapEnd) })
    }
  }
  return normalizeSmartRuns(pieces)
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function runsToEditableHtml(
  runs: SmartTextRun[],
  basePt: number,
  baseBold: boolean,
  baseUnderline: boolean,
  baseColor: string,
  resolveColor: (tok: string | undefined, fallback: string) => string,
  szPt: (pt: number | undefined, fallback: number) => string,
): string {
  if (!runs.length) return ''
  return runs
    .map(r => {
      const rPt = r.pt ?? basePt
      const rBold = r.bold ?? baseBold
      const rUnder = r.underline ?? baseUnderline
      const rClr = resolveColor(r.color, baseColor)
      const styles: string[] = [
        `font-size:${szPt(rPt, basePt)}`,
        `font-weight:${rBold ? 700 : 400}`,
        `color:${rClr}`,
      ]
      if (r.italic) styles.push('font-style:italic')
      if (rUnder) styles.push('text-decoration:underline')
      const attrs: string[] = [`style="${styles.join(';')}"`]
      if (r.bold !== undefined) attrs.push(`data-rb="${r.bold ? '1' : '0'}"`)
      if (r.italic !== undefined) attrs.push(`data-ri="${r.italic ? '1' : '0'}"`)
      if (r.underline !== undefined) attrs.push(`data-ru="${r.underline ? '1' : '0'}"`)
      if (r.color) attrs.push(`data-rc="${escapeHtml(r.color)}"`)
      if (r.pt !== undefined) attrs.push(`data-rp="${r.pt}"`)
      const inner = escapeHtml(r.text).replace(/\n/g, '<br>')
      return `<span ${attrs.join(' ')}>${inner}</span>`
    })
    .join('')
}

function extractRunsFromDom(root: HTMLElement): SmartTextRun[] {
  const out: SmartTextRun[] = []
  const walk = (node: Node, inherited: Omit<SmartTextRun, 'text'>) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').replace(/\r\n/g, '\n')
      if (txt) out.push({ ...inherited, text: txt })
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName
    if (tag === 'BR') {
      out.push({ ...inherited, text: '\n' })
      return
    }
    const nextStyle: Omit<SmartTextRun, 'text'> = { ...inherited }
    const rb = el.getAttribute('data-rb')
    if (rb === '1') nextStyle.bold = true
    else if (rb === '0') nextStyle.bold = false
    else if (tag === 'B' || tag === 'STRONG') nextStyle.bold = true

    const ri = el.getAttribute('data-ri')
    if (ri === '1') nextStyle.italic = true
    else if (ri === '0') nextStyle.italic = false
    else if (tag === 'I' || tag === 'EM') nextStyle.italic = true

    const ru = el.getAttribute('data-ru')
    if (ru === '1') nextStyle.underline = true
    else if (ru === '0') nextStyle.underline = false
    else if (tag === 'U') nextStyle.underline = true

    const rc = el.getAttribute('data-rc')
    if (rc) nextStyle.color = rc
    const rp = el.getAttribute('data-rp')
    if (rp && Number.isFinite(Number(rp))) nextStyle.pt = Number(rp)

    const isBlock = (tag === 'DIV' || tag === 'P') && out.length > 0 && !out[out.length - 1].text.endsWith('\n')
    if (isBlock) out.push({ ...inherited, text: '\n' })

    for (const child of Array.from(el.childNodes)) {
      walk(child, nextStyle)
    }
  }
  walk(root, {})
  return normalizeSmartRuns(out)
}

function getSelectionCharOffsets(root: HTMLElement): { start: number; end: number; rect: DOMRect } | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  if (range.collapsed) return null

  const offsetOfPoint = (targetNode: Node, targetOffset: number): number => {
    let total = 0
    let done = false
    const walk = (n: Node) => {
      if (done) return
      if (n === targetNode) {
        if (n.nodeType === Node.TEXT_NODE) {
          total += targetOffset
        } else {
          const kids = Array.from(n.childNodes)
          for (let i = 0; i < Math.min(targetOffset, kids.length); i++) {
            countSubtree(kids[i])
          }
        }
        done = true
        return
      }
      if (n.nodeType === Node.TEXT_NODE) {
        total += (n.textContent || '').length
        return
      }
      if (n.nodeType === Node.ELEMENT_NODE) {
        const el = n as HTMLElement
        if (el.tagName === 'BR') {
          total += 1
          return
        }
        for (const ch of Array.from(el.childNodes)) {
          walk(ch)
          if (done) return
        }
      }
    }
    const countSubtree = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE) {
        total += (n.textContent || '').length
      } else if (n.nodeType === Node.ELEMENT_NODE) {
        const el = n as HTMLElement
        if (el.tagName === 'BR') total += 1
        else Array.from(el.childNodes).forEach(countSubtree)
      }
    }
    walk(root)
    return total
  }

  const a = offsetOfPoint(range.startContainer, range.startOffset)
  const b = offsetOfPoint(range.endContainer, range.endOffset)
  const start = Math.min(a, b)
  const end = Math.max(a, b)
  if (end <= start) return null
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return null
  return { start, end, rect }
}

function restoreSelectionCharOffsets(root: HTMLElement, start: number, end: number) {
  const locate = (targetOffset: number): { node: Node; offset: number } | null => {
    let acc = 0
    let found: { node: Node; offset: number } | null = null
    const walk = (n: Node) => {
      if (found) return
      if (n.nodeType === Node.TEXT_NODE) {
        const len = (n.textContent || '').length
        if (targetOffset <= acc + len) {
          found = { node: n, offset: Math.max(0, targetOffset - acc) }
          return
        }
        acc += len
        return
      }
      if (n.nodeType === Node.ELEMENT_NODE) {
        const el = n as HTMLElement
        if (el.tagName === 'BR') {
          if (targetOffset <= acc + 1 && el.parentNode) {
            const idx = Array.from(el.parentNode.childNodes).indexOf(el)
            found = { node: el.parentNode, offset: idx + (targetOffset > acc ? 1 : 0) }
            return
          }
          acc += 1
          return
        }
        for (const ch of Array.from(el.childNodes)) {
          walk(ch)
          if (found) return
        }
      }
    }
    walk(root)
    return found
  }
  const s = locate(start)
  const e = locate(end)
  if (!s || !e) return
  try {
    const sel = window.getSelection()
    if (!sel) return
    const range = document.createRange()
    range.setStart(s.node, s.offset)
    range.setEnd(e.node, e.offset)
    sel.removeAllRanges()
    sel.addRange(range)
  } catch {
    /* Ignore invalid range restoration during DOM transitions. */
  }
}

export function BoxInlineRichText({
  targetKey,
  runs,
  plainText,
  placeholder,
  editable,
  isSelected,
  basePt,
  baseBold,
  baseUnderline = false,
  baseColor,
  resolveColor,
  szPt,
  style,
  ariaLabel,
  onSelect,
  onEditingChange,
  onTextSelectionChange,
  onCommit,
}: {
  targetKey: string
  runs?: SmartTextRun[]
  plainText: string
  placeholder?: string
  editable: boolean
  isSelected: boolean
  basePt: number
  baseBold: boolean
  baseUnderline?: boolean
  baseColor: string
  resolveColor: (tok: string | undefined, fallback: string) => string
  szPt: (pt: number | undefined, fallback: number) => string
  style?: CSSProperties
  ariaLabel: string
  onSelect?: (shiftKey: boolean) => void
  onEditingChange?: (editing: boolean) => void
  onTextSelectionChange?: (state: CanvasTextSelectionState | null) => void
  onCommit?: (next: { runs: SmartTextRun[]; text: string }) => void
}) {
  const [editing, setEditing] = useState(false)
  const editRef = useRef<HTMLDivElement | null>(null)
  const lastRangeRef = useRef<{ start: number; end: number } | null>(null)

  const normalizedRuns: SmartTextRun[] =
    runs && runs.length > 0
      ? runs
      : plainText
        ? [{ text: plainText }]
        : []

  const emitSelection = useCallback(() => {
    const el = editRef.current
    if (!el || !onTextSelectionChange) return
    const info = getSelectionCharOffsets(el)
    if (!info) {
      lastRangeRef.current = null
      onTextSelectionChange(null)
      return
    }
    lastRangeRef.current = { start: info.start, end: info.end }
    const liveRuns = extractRunsFromDom(el)
    // Inspect style of the first character inside the selected slice
    let acc = 0
    let selBold = baseBold
    let selUnder = baseUnderline
    let selColor: string | undefined
    let selPt = basePt
    for (const r of liveRuns) {
      const len = r.text.length
      if (acc + len > info.start) {
        selBold = r.bold ?? baseBold
        selUnder = r.underline ?? baseUnderline
        selColor = r.color
        selPt = r.pt ?? basePt
        break
      }
      acc += len
    }

    const applyFormat = (patch: TextRunFormatPatch) => {
      const curEl = editRef.current
      if (!curEl) return
      const rangeNow = getSelectionCharOffsets(curEl) || lastRangeRef.current
      if (!rangeNow || rangeNow.end <= rangeNow.start) return
      const curRuns = extractRunsFromDom(curEl)
      const nextRuns = applyRunsRangeFormat(curRuns, rangeNow.start, rangeNow.end, patch, {
        pt: basePt,
        bold: baseBold,
        underline: baseUnderline,
      })
      const nextText = nextRuns.map(r => r.text).join('')
      curEl.innerHTML = runsToEditableHtml(
        nextRuns,
        basePt,
        baseBold,
        baseUnderline,
        baseColor,
        resolveColor,
        szPt,
      )
      restoreSelectionCharOffsets(curEl, rangeNow.start, rangeNow.end)
      onCommit?.({ runs: nextRuns, text: nextText })
      requestAnimationFrame(() => emitSelection())
    }

    onTextSelectionChange({
      targetKey,
      rect: {
        left: info.rect.left,
        top: info.rect.top,
        right: info.rect.right,
        bottom: info.rect.bottom,
        width: info.rect.width,
        height: info.rect.height,
      },
      isBold: selBold,
      isUnderline: selUnder,
      color: selColor,
      pt: selPt,
      applyFormat,
    })
  }, [baseBold, baseColor, basePt, baseUnderline, onCommit, onTextSelectionChange, resolveColor, szPt, targetKey])

  const pendingCaret = useRef<{ x?: number; y?: number } | null>(null)
  const editSession = useRef(false)

  const enterEdit = (x?: number, y?: number) => {
    if (!editable || !onCommit || editSession.current) return
    editSession.current = true
    pendingCaret.current = { x, y }
    setEditing(true)
    onEditingChange?.(true)
  }

  useLayoutEffect(() => {
    const el = editRef.current
    const caret = pendingCaret.current
    if (!editing || !el || !caret) return
    pendingCaret.current = null
    el.innerHTML = runsToEditableHtml(normalizedRuns, basePt, baseBold, baseUnderline, baseColor, resolveColor, szPt)
    el.focus()
    const selection = window.getSelection()
    if (!selection) return
    let range: Range | null = null
    if (caret.x !== undefined && caret.y !== undefined) {
      const pointRange = document.caretRangeFromPoint?.(caret.x, caret.y)
      if (pointRange && el.contains(pointRange.startContainer)) {
        range = pointRange
      } else {
        const position = document.caretPositionFromPoint?.(caret.x, caret.y)
        if (position && el.contains(position.offsetNode)) {
          range = document.createRange()
          range.setStart(position.offsetNode, position.offset)
          range.collapse(true)
        }
      }
    }
    if (!range) {
      range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
    }
    selection.removeAllRanges()
    selection.addRange(range)
  }, [baseBold, baseColor, basePt, baseUnderline, editing, normalizedRuns, resolveColor, szPt])

  const finishEdit = useCallback(() => {
    if (!editing || !editSession.current) return
    editSession.current = false
    pendingCaret.current = null
    const el = editRef.current
    const nextRuns = el ? extractRunsFromDom(el) : normalizedRuns
    const nextText = nextRuns.map(r => r.text).join('')
    setEditing(false)
    lastRangeRef.current = null
    onTextSelectionChange?.(null)
    onEditingChange?.(false)
    const prevText = normalizedRuns.map(r => r.text).join('')
    const runsChanged = JSON.stringify(nextRuns) !== JSON.stringify(normalizedRuns)
    if (nextText !== prevText || runsChanged) {
      onCommit?.({ runs: nextRuns, text: nextText })
    }
  }, [editing, normalizedRuns, onCommit, onEditingChange, onTextSelectionChange])

  useEffect(() => {
    if (!editing) return
    const onSelChange = () => emitSelection()
    document.addEventListener('selectionchange', onSelChange)
    return () => document.removeEventListener('selectionchange', onSelChange)
  }, [editing, emitSelection])

  // If element is deselected externally while editing, finish cleanly
  useEffect(() => {
    if (editing && !isSelected) {
      finishEdit()
    }
  }, [editing, isSelected, finishEdit])

  if (!editable || !onCommit) {
    return (
      <div style={style}>
        {normalizedRuns.length > 0 ? (
          normalizedRuns.map((run, ri) => (
            <span
              key={ri}
              style={{
                fontSize: szPt(run.pt ?? basePt, basePt),
                fontWeight: (run.bold ?? baseBold) ? 700 : 400,
                fontStyle: run.italic ? 'italic' : undefined,
                textDecoration: (run.underline ?? baseUnderline) ? 'underline' : undefined,
                color: resolveColor(run.color, baseColor),
              }}
            >
              {run.text}
            </span>
          ))
        ) : (
          <span>{placeholder || ''}</span>
        )}
      </div>
    )
  }

  if (editing) {
    return (
      <div
        key="editing"
        ref={editRef}
        role="textbox"
        aria-label={ariaLabel}
        aria-multiline="true"
        data-editing-text="true"
        contentEditable
        suppressContentEditableWarning
        onPointerDown={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
        onMouseUp={() => emitSelection()}
        onKeyUp={() => emitSelection()}
        onBlur={() => finishEdit()}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            finishEdit()
            return
          }
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
            e.preventDefault()
            const el = editRef.current
            if (!el) return
            const info = getSelectionCharOffsets(el)
            if (info && info.end > info.start) {
              const curRuns = extractRunsFromDom(el)
              let acc = 0
              let selBold = baseBold
              for (const r of curRuns) {
                if (acc + r.text.length > info.start) {
                  selBold = r.bold ?? baseBold
                  break
                }
                acc += r.text.length
              }
              const nextRuns = applyRunsRangeFormat(curRuns, info.start, info.end, { bold: !selBold }, {
                pt: basePt,
                bold: baseBold,
                underline: baseUnderline,
              })
              el.innerHTML = runsToEditableHtml(nextRuns, basePt, baseBold, baseUnderline, baseColor, resolveColor, szPt)
              restoreSelectionCharOffsets(el, info.start, info.end)
              onCommit({ runs: nextRuns, text: nextRuns.map(r => r.text).join('') })
              requestAnimationFrame(() => emitSelection())
            }
            return
          }
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'u') {
            e.preventDefault()
            const el = editRef.current
            if (!el) return
            const info = getSelectionCharOffsets(el)
            if (info && info.end > info.start) {
              const curRuns = extractRunsFromDom(el)
              let acc = 0
              let selUnder = baseUnderline
              for (const r of curRuns) {
                if (acc + r.text.length > info.start) {
                  selUnder = r.underline ?? baseUnderline
                  break
                }
                acc += r.text.length
              }
              const nextRuns = applyRunsRangeFormat(curRuns, info.start, info.end, { underline: !selUnder }, {
                pt: basePt,
                bold: baseBold,
                underline: baseUnderline,
              })
              el.innerHTML = runsToEditableHtml(nextRuns, basePt, baseBold, baseUnderline, baseColor, resolveColor, szPt)
              restoreSelectionCharOffsets(el, info.start, info.end)
              onCommit({ runs: nextRuns, text: nextRuns.map(r => r.text).join('') })
              requestAnimationFrame(() => emitSelection())
            }
          }
        }}
        style={{
          ...style,
          outline: 'none',
          cursor: 'text',
          userSelect: 'text',
          WebkitUserSelect: 'text',
        }}
      />
    )
  }

  return (
    <div
      key="preview"
      role="textbox"
      aria-label={ariaLabel}
      onClick={e => {
        e.stopPropagation()
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
          onSelect?.(true)
          return
        }
        if (isSelected) {
          enterEdit(e.clientX, e.clientY)
        } else {
          onSelect?.(false)
        }
      }}
      onDoubleClick={e => {
        e.stopPropagation()
        if (!isSelected) onSelect?.(false)
        enterEdit(e.clientX, e.clientY)
      }}
      style={{
        ...style,
        cursor: isSelected ? 'text' : 'pointer',
      }}
    >
      {normalizedRuns.length > 0 ? (
        normalizedRuns.map((run, ri) => (
          <span
            key={ri}
            style={{
              fontSize: szPt(run.pt ?? basePt, basePt),
              fontWeight: (run.bold ?? baseBold) ? 700 : 400,
              fontStyle: run.italic ? 'italic' : undefined,
              textDecoration: (run.underline ?? baseUnderline) ? 'underline' : undefined,
              color: resolveColor(run.color, baseColor),
            }}
          >
            {run.text}
          </span>
        ))
      ) : (
        <span style={{ opacity: 0.45 }}>{placeholder || ''}</span>
      )}
    </div>
  )
}
