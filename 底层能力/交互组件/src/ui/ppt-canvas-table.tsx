/**
 * Native PPT-like Interactive Canvas Table Kernel for 16:9 SmartBoxCanvas & SmartLayoutCanvas.
 *
 * Capabilities (per 2026-12-09 baseline & confirmed table interaction design):
 * - Click / drag / Shift+Click / Shift+Arrow rectangular multi-cell selection
 * - Tab / Shift+Tab / Enter / F2 / Arrow keyboard flow (Tab at final cell appends a row)
 * - Direct typing to edit cell, Shift+Enter for newline inside cell
 * - Bidirectional Cmd/Ctrl+C & Cmd/Ctrl+V TSV clipboard with Excel / WPS / PPT
 * - Double-click inline header editing (when allowed by table policy)
 * - Column divider drag-to-resize locked to 100% layout width (never breaks layout bounds)
 * - 1-click A/B/C/D rating picker with instant column highlight linkage on rating-matrix tables
 * - Contextual floating table bar (row/col insert & delete, reset col widths, expand wide modal)
 * - Zero cell merge/split, zero per-cell font/fill styling (left to desktop PPT/WPS)
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  applyTsvPaste,
  computeRatingHighlightCells,
  deleteTableCol,
  deleteTableRow,
  detectTablePolicy,
  insertTableCol,
  insertTableRow,
  normalizeColWidths,
  normalizeTableRows,
  parseTsvMatrix,
  RATING_GRADE_OPTIONS,
  serializeTsvRange,
  type PptTableKind,
} from './ppt-table-model'

type CellCoord = { r: number; c: number }

function normalizeRange(a: CellCoord, b: CellCoord) {
  return {
    r1: Math.min(a.r, b.r),
    r2: Math.max(a.r, b.r),
    c1: Math.min(a.c, b.c),
    c2: Math.max(a.c, b.c),
  }
}

export interface PptCanvasTableCommitPatch {
  headers: string[]
  rows: string[][]
  colWidths?: number[]
  highlightCells?: Record<string, 'accent' | 'badge'>
}

export interface PptCanvasTableProps {
  nodeId: string
  headers: string[]
  rows: string[][]
  colWidths?: number[] | null
  hasCustomColWidths?: boolean
  highlightCells?: Record<string, 'accent' | 'badge'>
  stdRatings?: Record<string, string> | null
  tableKind?: PptTableKind
  lockedCols?: number[]
  fontSizeCss: string
  lineHeight: number
  isRatingMatrix?: boolean
  dense?: boolean
  interactive: boolean
  isEditor?: boolean
  isSelected?: boolean
  colors: {
    primary: string
    card: string
    soft: string
    border: string
    fg: string
    body: string
    muted: string
    darkBg: string
    darkFg: string
  }
  onSelectTable?: (shift?: boolean) => void
  onEditingChange?: (editing: boolean) => void
  onCommit?: (patch: PptCanvasTableCommitPatch) => void
  onResetColWidths?: () => void
  onExpandTable?: () => void
  onNotice?: (message: string) => void
}

export function PptCanvasTable({
  nodeId,
  headers,
  rows,
  colWidths,
  hasCustomColWidths = false,
  highlightCells = {},
  stdRatings = null,
  tableKind,
  lockedCols,
  fontSizeCss,
  lineHeight,
  isRatingMatrix = false,
  dense = false,
  interactive,
  isEditor = false,
  isSelected = false,
  colors,
  onSelectTable,
  onEditingChange,
  onCommit,
  onResetColWidths,
  onExpandTable,
  onNotice,
}: PptCanvasTableProps) {
  const canEdit = interactive && !isEditor && Boolean(onCommit)
  const colCount = Math.max(1, headers.length)
  const safeRows = useMemo(() => normalizeTableRows(rows, colCount), [rows, colCount])

  const policy = useMemo(
    () =>
      detectTablePolicy({
        headers,
        rows: safeRows,
        explicitKind: tableKind || (isRatingMatrix ? 'rating-matrix' : undefined),
        explicitLockedCols: lockedCols,
      }),
    [headers, safeRows, tableKind, isRatingMatrix, lockedCols],
  )

  const [anchor, setAnchor] = useState<CellCoord | null>(null)
  const [focus, setFocus] = useState<CellCoord | null>(null)
  const [draggingCells, setDraggingCells] = useState(false)
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null)
  const [editValue, setEditValue] = useState('')
  const [editingHeaderCol, setEditingHeaderCol] = useState<number | null>(null)
  const [headerEditValue, setHeaderEditValue] = useState('')
  const [gradePickerRow, setGradePickerRow] = useState<number | null>(null)
  const [dragColWidths, setDragColWidths] = useState<number[] | null>(null)
  const [draggingDividerIdx, setDraggingDividerIdx] = useState<number | null>(null)
  const [focusedWithin, setFocusedWithin] = useState(false)

  const wrapRef = useRef<HTMLDivElement | null>(null)
  const tableRef = useRef<HTMLTableElement | null>(null)
  const cellTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const headerInputRef = useRef<HTMLInputElement | null>(null)
  const skipBlurCommitRef = useRef(false)

  const effectiveWidths = useMemo(
    () => dragColWidths || normalizeColWidths(colWidths, colCount),
    [dragColWidths, colWidths, colCount],
  )

  const range = anchor && focus ? normalizeRange(anchor, focus) : null
  const activeRow = anchor ? Math.min(safeRows.length - 1, Math.max(0, anchor.r)) : 0
  const activeCol = anchor ? Math.min(colCount - 1, Math.max(0, anchor.c)) : 0

  useEffect(() => {
    if (!draggingCells) return
    const handleUp = () => setDraggingCells(false)
    window.addEventListener('mouseup', handleUp)
    return () => window.removeEventListener('mouseup', handleUp)
  }, [draggingCells])

  useEffect(() => {
    if (!isSelected && !focusedWithin) {
      setGradePickerRow(null)
    }
  }, [isSelected, focusedWithin])

  useEffect(() => {
    if (editingCell && cellTextareaRef.current) {
      cellTextareaRef.current.focus()
      const len = cellTextareaRef.current.value.length
      cellTextareaRef.current.setSelectionRange(len, len)
    }
  }, [editingCell])

  useEffect(() => {
    if (editingHeaderCol !== null && headerInputRef.current) {
      headerInputRef.current.focus()
      headerInputRef.current.select()
    }
  }, [editingHeaderCol])

  useEffect(() => {
    onEditingChange?.(Boolean(editingCell || editingHeaderCol !== null))
  }, [editingCell, editingHeaderCol, onEditingChange])

  // Close grade picker on outside click
  useEffect(() => {
    if (gradePickerRow === null) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-grade-picker]')) return
      setGradePickerRow(null)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [gradePickerRow])

  const emitCommit = (
    nextHeaders: string[],
    nextRows: string[][],
    nextColWidths?: number[],
    nextHighlightCells?: Record<string, 'accent' | 'badge'>,
  ) => {
    if (!onCommit) return
    const resolvedHl =
      policy.kind === 'rating-matrix'
        ? computeRatingHighlightCells(nextHeaders, nextRows, stdRatings)
        : (nextHighlightCells ?? highlightCells)
    const patch: PptCanvasTableCommitPatch = {
      headers: nextHeaders,
      rows: nextRows,
      highlightCells: resolvedHl,
    }
    if (nextColWidths && nextColWidths.length === nextHeaders.length) {
      patch.colWidths = nextColWidths
    } else if (hasCustomColWidths && colWidths && colWidths.length === nextHeaders.length) {
      patch.colWidths = colWidths
    }
    onCommit(patch)
  }

  const startCellEdit = (r: number, c: number, initialChar?: string) => {
    if (!canEdit) return
    setGradePickerRow(null)
    setEditingHeaderCol(null)
    setAnchor({ r, c })
    setFocus({ r, c })
    setEditingCell({ r, c })
    setEditValue(initialChar !== undefined ? initialChar : (safeRows[r]?.[c] ?? ''))
  }

  const commitCellEdit = (moveRowDelta = 0, moveColDelta = 0) => {
    if (!editingCell) return
    const { r, c } = editingCell
    let valToSave = editValue
    const evalCol = policy.ratingCols?.evalCol ?? -1
    let valid = true
    if (policy.kind === 'rating-matrix' && c === evalCol) {
      valToSave = editValue.trim().toUpperCase()
      if (valToSave && !['A', 'B', 'C', 'D', '/', '↓', '↑'].includes(valToSave)) {
        valid = false
      }
    }
    let updatedRows = safeRows
    if (valid && safeRows[r] && safeRows[r][c] !== valToSave) {
      updatedRows = safeRows.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? valToSave : cell)) : [...row]))
      emitCommit(headers, updatedRows)
    }
    setEditingCell(null)

    if (moveRowDelta !== 0 || moveColDelta !== 0) {
      let nr = r + moveRowDelta
      let nc = c + moveColDelta
      if (moveColDelta !== 0) {
        if (nc >= colCount) {
          nc = 0
          nr = r + 1
          if (nr >= updatedRows.length && policy.allowAddRow) {
            const expanded = insertTableRow(updatedRows, colCount, updatedRows.length)
            emitCommit(headers, expanded)
            setAnchor({ r: nr, c: 0 })
            setFocus({ r: nr, c: 0 })
            requestAnimationFrame(() => wrapRef.current?.focus())
            return
          }
        } else if (nc < 0) {
          nc = colCount - 1
          nr = Math.max(0, r - 1)
        }
      }
      nr = Math.max(0, Math.min(updatedRows.length - 1, nr))
      nc = Math.max(0, Math.min(colCount - 1, nc))
      setAnchor({ r: nr, c: nc })
      setFocus({ r: nr, c: nc })
    }
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const commitHeaderEdit = () => {
    if (editingHeaderCol === null) return
    const ci = editingHeaderCol
    const trimmed = headerEditValue.trim()
    if (trimmed && trimmed !== headers[ci]) {
      const nextHeaders = headers.map((h, idx) => (idx === ci ? trimmed : h))
      emitCommit(nextHeaders, safeRows)
    }
    setEditingHeaderCol(null)
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const applyGradeSelection = (ri: number, grade: string) => {
    const evalCol = policy.ratingCols?.evalCol ?? 1
    const nextRows = safeRows.map((row, idx) =>
      idx === ri ? row.map((cell, ci) => (ci === evalCol ? grade : cell)) : [...row],
    )
    emitCommit(headers, nextRows)
    setGradePickerRow(null)
    setAnchor({ r: ri, c: evalCol })
    setFocus({ r: ri, c: evalCol })
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const handleInsertRow = (atIndex: number) => {
    if (!canEdit || !policy.allowAddRow) return
    const nextRows = insertTableRow(safeRows, colCount, atIndex)
    const targetRow = Math.max(0, Math.min(nextRows.length - 1, atIndex))
    emitCommit(headers, nextRows)
    setAnchor({ r: targetRow, c: activeCol })
    setFocus({ r: targetRow, c: activeCol })
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const handleDeleteRow = (atIndex: number) => {
    if (!canEdit || !policy.allowDeleteRow) return
    const nextRows = deleteTableRow(safeRows, colCount, atIndex)
    const targetRow = Math.max(0, Math.min(nextRows.length - 1, atIndex))
    emitCommit(headers, nextRows)
    setAnchor({ r: targetRow, c: activeCol })
    setFocus({ r: targetRow, c: activeCol })
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const handleInsertCol = (atIndex: number) => {
    if (!canEdit || !policy.allowAddCol) return
    const res = insertTableCol(headers, safeRows, effectiveWidths, atIndex)
    emitCommit(res.headers, res.rows, res.colWidths)
    const targetCol = Math.max(0, Math.min(res.headers.length - 1, atIndex))
    setAnchor({ r: activeRow, c: targetCol })
    setFocus({ r: activeRow, c: targetCol })
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const handleDeleteCol = (atIndex: number) => {
    if (!canEdit || !policy.allowDeleteCol) return
    const res = deleteTableCol(headers, safeRows, effectiveWidths, atIndex, policy.fixedColIndices)
    if (res.blocked) {
      onNotice?.('该列为业务固定列或最后 1 列，已保留不可删除。')
      return
    }
    emitCommit(res.headers, res.rows, res.colWidths)
    const targetCol = Math.max(0, Math.min(res.headers.length - 1, atIndex))
    setAnchor({ r: activeRow, c: targetCol })
    setFocus({ r: activeRow, c: targetCol })
    requestAnimationFrame(() => wrapRef.current?.focus())
  }

  const handleCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    if (!canEdit || editingCell || editingHeaderCol !== null || !range) return
    const tsv = serializeTsvRange(safeRows, range.r1, range.r2, range.c1, range.c2)
    e.clipboardData.setData('text/plain', tsv)
    e.preventDefault()
    const cellCnt = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1)
    onNotice?.(`已复制 ${cellCnt} 个单元格，可直接粘贴到 Excel / WPS / PPT。`)
  }

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (!canEdit || editingCell || editingHeaderCol !== null) return
    const raw = e.clipboardData.getData('text/plain')
    const matrix = parseTsvMatrix(raw)
    if (!matrix.length) return
    e.preventDefault()
    e.stopPropagation()
    const startRow = range ? range.r1 : 0
    const startCol = range ? range.c1 : 0
    const res = applyTsvPaste({
      headers,
      rows: safeRows,
      colWidths: hasCustomColWidths ? effectiveWidths : colWidths,
      startRow,
      startCol,
      matrix,
      allowAddCols: policy.allowAddCol,
      ratingEvalCol: policy.kind === 'rating-matrix' ? (policy.ratingCols?.evalCol ?? 1) : -1,
    })
    emitCommit(res.headers, res.rows, res.colWidths)
    setAnchor({ r: startRow, c: startCol })
    setFocus({ r: res.endRow, c: res.endCol })
    const extras = [
      res.addedRows > 0 ? `自动扩展 ${res.addedRows} 行` : '',
      res.addedCols > 0 ? `自动扩展 ${res.addedCols} 列` : '',
    ].filter(Boolean)
    onNotice?.(`已粘贴 ${matrix.length} 行数据${extras.length ? `（${extras.join('、')}）` : ''}。`)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!canEdit || editingCell || editingHeaderCol !== null) return
    if (!anchor || !focus) return

    // Let Cmd/Ctrl+C/V/Z pass through to native clipboard/workspace handlers
    if (e.metaKey || e.ctrlKey) return

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setGradePickerRow(null)
      setAnchor(null)
      setFocus(null)
      return
    }

    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault()
      e.stopPropagation()
      const evalCol = policy.ratingCols?.evalCol ?? -1
      if (policy.kind === 'rating-matrix' && anchor.c === evalCol) {
        setGradePickerRow(anchor.r)
      } else {
        startCellEdit(anchor.r, anchor.c)
      }
      return
    }

    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      e.stopPropagation()
      const rg = normalizeRange(anchor, focus)
      const evalCol = policy.ratingCols?.evalCol ?? -1
      const nextRows = safeRows.map(row => [...row])
      for (let r = rg.r1; r <= rg.r2; r += 1) {
        for (let c = rg.c1; c <= rg.c2; c += 1) {
          if (nextRows[r]) {
            nextRows[r][c] = policy.kind === 'rating-matrix' && c === evalCol ? '/' : ''
          }
        }
      }
      emitCommit(headers, nextRows)
      return
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
      e.preventDefault()
      e.stopPropagation()
      setGradePickerRow(null)
      const cur = e.shiftKey && e.key !== 'Tab' ? focus : anchor
      let nr = cur.r
      let nc = cur.c
      if (e.key === 'ArrowUp') nr = Math.max(0, nr - 1)
      else if (e.key === 'ArrowDown') nr = Math.min(safeRows.length - 1, nr + 1)
      else if (e.key === 'ArrowLeft') nc = Math.max(0, nc - 1)
      else if (e.key === 'ArrowRight') nc = Math.min(colCount - 1, nc + 1)
      else if (e.key === 'Tab') {
        nc += e.shiftKey ? -1 : 1
        if (nc >= colCount) {
          nc = 0
          nr += 1
          if (nr >= safeRows.length && policy.allowAddRow) {
            const expanded = insertTableRow(safeRows, colCount, safeRows.length)
            emitCommit(headers, expanded)
            setAnchor({ r: nr, c: 0 })
            setFocus({ r: nr, c: 0 })
            return
          }
          nr = Math.min(safeRows.length - 1, nr)
        } else if (nc < 0) {
          nc = colCount - 1
          nr = Math.max(0, nr - 1)
        }
      }
      if (e.shiftKey && e.key !== 'Tab') {
        setFocus({ r: nr, c: nc })
      } else {
        setAnchor({ r: nr, c: nc })
        setFocus({ r: nr, c: nc })
      }
      return
    }

    // Printable character: 1-keystroke grade switch on rating evalCol, or immediate edit on other cells
    if (e.key.length === 1 && !e.altKey) {
      e.preventDefault()
      e.stopPropagation()
      const evalCol = policy.ratingCols?.evalCol ?? -1
      if (policy.kind === 'rating-matrix' && anchor.c === evalCol) {
        const up = e.key.toUpperCase()
        if (['A', 'B', 'C', 'D', '/'].includes(up)) {
          applyGradeSelection(anchor.r, up)
        }
        return
      }
      startCellEdit(anchor.r, anchor.c, e.key)
    }
  }

  const startColResize = (e: ReactPointerEvent<HTMLDivElement>, colIdx: number) => {
    if (!canEdit || colIdx < 0 || colIdx >= colCount - 1) return
    e.preventDefault()
    e.stopPropagation()
    const tableEl = tableRef.current
    if (!tableEl) return
    const totalPx = tableEl.getBoundingClientRect().width
    if (totalPx <= 40) return
    const startX = e.clientX
    const startWidths = [...effectiveWidths]
    const pairSum = startWidths[colIdx] + startWidths[colIdx + 1]
    const minW = Math.min(6, pairSum / 3)
    let latestWidths = startWidths

    setDraggingDividerIdx(colIdx)
    setDragColWidths(startWidths)

    const onMove = (ev: PointerEvent) => {
      const deltaPct = ((ev.clientX - startX) / totalPx) * 100
      const nextLeft = Math.max(minW, Math.min(pairSum - minW, startWidths[colIdx] + deltaPct))
      const nextRight = pairSum - nextLeft
      const updated = [...startWidths]
      updated[colIdx] = Number(nextLeft.toFixed(2))
      updated[colIdx + 1] = Number(nextRight.toFixed(2))
      latestWidths = updated
      setDragColWidths(updated)
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDraggingDividerIdx(null)
      setDragColWidths(null)
      emitCommit(headers, safeRows, normalizeColWidths(latestWidths, colCount))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const resolvedHighlightCells = useMemo(() => {
    if (highlightCells && Object.keys(highlightCells).length > 0) return highlightCells
    if (policy.kind === 'rating-matrix') {
      return computeRatingHighlightCells(headers, safeRows, stdRatings)
    }
    return {}
  }, [highlightCells, policy.kind, headers, safeRows, stdRatings])

  const badgeColIdx = Object.entries(resolvedHighlightCells).find(([, v]) => v === 'badge')?.[0]?.split(':')[1]
  const badgeColNum = badgeColIdx !== undefined ? Number(badgeColIdx) : (policy.ratingCols?.evalCol ?? -1)
  const hasAnyHighlight = Object.keys(resolvedHighlightCells).length > 0
  const showToolbar = canEdit && (isSelected || focusedWithin || anchor !== null)
  const activeColLocked = policy.fixedColIndices.includes(activeCol)
  const canDeleteActiveCol = policy.allowDeleteCol && colCount > 1 && !activeColLocked
  // Smart non-occluding toolbar placement: never cover thead headers or the active row
  const placeToolbarBelowTable = safeRows.length <= 5
  const placeToolbarAtBottom = !placeToolbarBelowTable && activeRow < Math.max(2, safeRows.length - 3)

  const toolbarBtnStyle = (disabled = false, danger = false): CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    padding: '2px 7px',
    borderRadius: 5,
    border: '1px solid transparent',
    backgroundColor: 'transparent',
    color: disabled
      ? 'var(--muted-foreground)'
      : danger
        ? 'var(--destructive)'
        : 'var(--popover-foreground)',
    opacity: disabled ? 0.42 : 1,
    fontSize: 11,
    fontWeight: 600,
    lineHeight: 1.35,
    cursor: disabled ? 'not-allowed' : 'pointer',
    whiteSpace: 'nowrap',
  })

  return (
    <div
      ref={wrapRef}
      data-canvas-table-id={nodeId}
      data-table-kind={policy.kind}
      tabIndex={canEdit ? 0 : undefined}
      onFocus={() => setFocusedWithin(true)}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusedWithin(false)
        }
      }}
      onCopy={handleCopy}
      onPaste={handlePaste}
      onKeyDown={handleKeyDown}
      onClick={e => {
        if (canEdit) {
          e.stopPropagation()
          onSelectTable?.(e.shiftKey)
        }
      }}
      style={{
        position: 'relative',
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        outline: 'none',
      }}
    >
      {/* Contextual Native-PPT Floating Table Action Bar */}
      {showToolbar ? (
        <div
          role="toolbar"
          aria-label="表格快捷操作条"
          data-canvas-table-toolbar="true"
          onMouseDown={e => {
            // Keep active cell selection while clicking toolbar buttons
            e.preventDefault()
            e.stopPropagation()
          }}
          onClick={e => e.stopPropagation()}
          style={{
            position: 'absolute',
            ...(placeToolbarBelowTable
              ? { top: 'calc(100% + 6px)', right: 0 }
              : placeToolbarAtBottom
                ? { bottom: 6, right: 6 }
                : { top: 28, right: 6 }),
            zIndex: 40,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 2,
            padding: '3px 5px',
            borderRadius: 8,
            backgroundColor: 'var(--popover)',
            color: 'var(--popover-foreground)',
            border: '1px solid var(--border)',
            boxShadow: '0 6px 20px color-mix(in srgb, var(--foreground) 14%, transparent)',
            maxWidth: 'calc(100% - 12px)',
            overflowX: 'auto',
            fontFamily: 'inherit',
          }}
        >
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: 'var(--muted-foreground)',
              padding: '0 5px',
              whiteSpace: 'nowrap',
            }}
          >
            {anchor ? `R${activeRow + 1}·C${activeCol + 1}` : `${safeRows.length}×${colCount}`}
          </span>
          <span style={{ width: 1, height: 14, backgroundColor: 'var(--border)', flexShrink: 0 }} />

          <button
            type="button"
            title="在当前行上方插入一行"
            style={toolbarBtnStyle(!policy.allowAddRow)}
            disabled={!policy.allowAddRow}
            onClick={() => handleInsertRow(activeRow)}
          >
            +上行
          </button>
          <button
            type="button"
            title="在当前行下方插入一行"
            style={toolbarBtnStyle(!policy.allowAddRow)}
            disabled={!policy.allowAddRow}
            onClick={() => handleInsertRow(activeRow + 1)}
          >
            +下行
          </button>
          <button
            type="button"
            title="删除当前行"
            style={toolbarBtnStyle(!policy.allowDeleteRow, true)}
            disabled={!policy.allowDeleteRow}
            onClick={() => handleDeleteRow(activeRow)}
          >
            删行
          </button>

          {policy.allowAddCol || policy.allowDeleteCol ? (
            <>
              <span style={{ width: 1, height: 14, backgroundColor: 'var(--border)', flexShrink: 0 }} />
              <button
                type="button"
                title="在当前列左侧插入一列"
                style={toolbarBtnStyle(!policy.allowAddCol)}
                disabled={!policy.allowAddCol}
                onClick={() => handleInsertCol(activeCol)}
              >
                +左列
              </button>
              <button
                type="button"
                title="在当前列右侧插入一列"
                style={toolbarBtnStyle(!policy.allowAddCol)}
                disabled={!policy.allowAddCol}
                onClick={() => handleInsertCol(activeCol + 1)}
              >
                +右列
              </button>
              <button
                type="button"
                title={
                  activeColLocked
                    ? `「${headers[activeCol] || '当前列'}」为业务固定列，不可删除`
                    : colCount <= 1
                      ? '至少保留 1 列'
                      : '删除当前列'
                }
                style={toolbarBtnStyle(!canDeleteActiveCol, true)}
                disabled={!canDeleteActiveCol}
                onClick={() => handleDeleteCol(activeCol)}
              >
                删列
              </button>
            </>
          ) : null}

          {hasCustomColWidths && onResetColWidths ? (
            <>
              <span style={{ width: 1, height: 14, backgroundColor: 'var(--border)', flexShrink: 0 }} />
              <button
                type="button"
                title="恢复模板默认列宽"
                style={toolbarBtnStyle(false)}
                onClick={onResetColWidths}
              >
                重置列宽
              </button>
            </>
          ) : null}

          {onExpandTable ? (
            <>
              <span style={{ width: 1, height: 14, backgroundColor: 'var(--border)', flexShrink: 0 }} />
              <button
                type="button"
                data-expand-table-btn="true"
                title="在宽屏弹窗中集中编辑大表（支持批量粘贴与行列管理）"
                style={{
                  ...toolbarBtnStyle(false),
                  backgroundColor: 'color-mix(in srgb, var(--primary) 12%, transparent)',
                  color: 'var(--primary)',
                  borderColor: 'color-mix(in srgb, var(--primary) 28%, transparent)',
                }}
                onClick={onExpandTable}
              >
                展开大表
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          overflow: 'hidden',
          borderRadius: '0.6cqw',
          border: `1px solid ${colors.border}`,
        }}
      >
        <table
          ref={tableRef}
          style={{
            width: '100%',
            height: '100%',
            borderCollapse: 'collapse',
            tableLayout: 'fixed',
            fontSize: fontSizeCss,
            lineHeight,
            userSelect: editingCell || editingHeaderCol !== null ? 'text' : 'none',
          }}
        >
          <colgroup>
            {effectiveWidths.map((w, i) => (
              <col key={i} style={{ width: `${w.toFixed(2)}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {headers.map((h, ci) => {
                const isLockedCol = policy.fixedColIndices.includes(ci)
                const isEditingHdr = canEdit && editingHeaderCol === ci
                const isDraggingThisDivider = draggingDividerIdx === ci
                return (
                  <th
                    key={ci}
                    data-col-idx={ci}
                    title={
                      canEdit
                        ? policy.allowEditHeader
                          ? `${isLockedCol ? '业务固定列（不可删列）· ' : ''}双击修改表头`
                          : '业务评定标准固定列（双击或点击下方格内编辑内容）'
                        : undefined
                    }
                    onClick={e => {
                      if (!canEdit) return
                      e.stopPropagation()
                      onSelectTable?.(e.shiftKey)
                      setAnchor({ r: 0, c: ci })
                      setFocus({ r: Math.max(0, safeRows.length - 1), c: ci })
                      wrapRef.current?.focus()
                    }}
                    onDoubleClick={e => {
                      if (!canEdit || !policy.allowEditHeader) return
                      e.stopPropagation()
                      setEditingCell(null)
                      setGradePickerRow(null)
                      setEditingHeaderCol(ci)
                      setHeaderEditValue(h)
                    }}
                    style={{
                      position: 'relative',
                      backgroundColor: colors.darkBg,
                      color: colors.darkFg,
                      padding: isRatingMatrix ? '0.16cqw 0.42cqw' : dense ? '0.35cqw 0.5cqw' : '0.55cqw 0.75cqw',
                      textAlign: ci === badgeColNum ? 'center' : 'left',
                      fontWeight: 700,
                      wordBreak: 'break-word',
                      borderRight: ci < headers.length - 1 ? '1px solid color-mix(in srgb, currentColor 18%, transparent)' : undefined,
                      cursor: canEdit ? (policy.allowEditHeader ? 'text' : 'pointer') : 'default',
                    }}
                  >
                    {isEditingHdr ? (
                      <input
                        ref={headerInputRef}
                        aria-label={`编辑第 ${ci + 1} 列表头`}
                        value={headerEditValue}
                        onChange={e => setHeaderEditValue(e.target.value)}
                        onBlur={() => {
                          if (skipBlurCommitRef.current) {
                            skipBlurCommitRef.current = false
                            return
                          }
                          commitHeaderEdit()
                        }}
                        onKeyDown={e => {
                          e.stopPropagation()
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            commitHeaderEdit()
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            skipBlurCommitRef.current = true
                            setEditingHeaderCol(null)
                            requestAnimationFrame(() => wrapRef.current?.focus())
                          }
                        }}
                        style={{
                          width: '100%',
                          backgroundColor: 'color-mix(in srgb, currentColor 14%, transparent)',
                          color: colors.darkFg,
                          border: `1px solid ${colors.primary}`,
                          borderRadius: 3,
                          padding: '0 4px',
                          fontSize: 'inherit',
                          fontWeight: 700,
                          outline: 'none',
                          fontFamily: 'inherit',
                        }}
                      />
                    ) : (
                      <span>{h}</span>
                    )}

                    {/* Column divider resize handle (locked total width = 100%) */}
                    {canEdit && ci < headers.length - 1 ? (
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`调整第 ${ci + 1} 列与第 ${ci + 2} 列宽度`}
                        data-col-resizer={ci}
                        onPointerDown={e => startColResize(e, ci)}
                        onClick={e => e.stopPropagation()}
                        onDoubleClick={e => e.stopPropagation()}
                        style={{
                          position: 'absolute',
                          top: 0,
                          right: -4,
                          bottom: 0,
                          width: 8,
                          cursor: 'col-resize',
                          zIndex: 15,
                          display: 'flex',
                          justifyContent: 'center',
                        }}
                      >
                        <span
                          style={{
                            width: isDraggingThisDivider ? 2.5 : 2,
                            height: '100%',
                            backgroundColor: isDraggingThisDivider ? colors.primary : 'transparent',
                            transition: 'background-color 120ms',
                          }}
                        />
                      </div>
                    ) : null}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {safeRows.map((r, ri) => (
              <tr key={ri} style={{ backgroundColor: ri % 2 === 1 ? colors.soft : colors.card }}>
                {headers.map((_, ci) => {
                  const hl = resolvedHighlightCells[`${ri}:${ci}`]
                  const isAccentCell = hl === 'accent'
                  const isBadgeCell = hl === 'badge' || (policy.kind === 'rating-matrix' && ci === (policy.ratingCols?.evalCol ?? 1))
                  const cellVal = r[ci] ?? ''
                  const trimmedGrade = String(cellVal).trim().toUpperCase()
                  const isGradeBadge = isBadgeCell && ['A', 'B', 'C', 'D'].includes(trimmedGrade)

                  const isEditingThis = canEdit && editingCell?.r === ri && editingCell?.c === ci
                  const inRange = canEdit && Boolean(range && ri >= range.r1 && ri <= range.r2 && ci >= range.c1 && ci <= range.c2)
                  const isAnchor = canEdit && anchor?.r === ri && anchor?.c === ci
                  const showGradePickerHere = canEdit && policy.kind === 'rating-matrix' && isBadgeCell && gradePickerRow === ri

                  const focusShadow = isEditingThis
                    ? `inset 0 0 0 2px ${colors.primary}`
                    : isAnchor
                      ? `inset 0 0 0 1.8px ${colors.primary}`
                      : isAccentCell
                        ? `inset 2.5px 0 0 0 color-mix(in srgb, ${colors.primary} 72%, transparent), inset 0 0 0 1px color-mix(in srgb, ${colors.primary} 22%, transparent)`
                        : undefined

                  const cellBg = inRange && !isEditingThis
                    ? `color-mix(in srgb, ${colors.primary} 12%, ${colors.card})`
                    : isAccentCell
                      ? `color-mix(in srgb, ${colors.primary} 7%, ${colors.card})`
                      : undefined

                  return (
                    <td
                      key={ci}
                      data-cell-coord={`${ri}:${ci}`}
                      data-cell-selected={inRange ? 'true' : undefined}
                      onMouseDown={e => {
                        if (!canEdit) return
                        if (isEditingThis) return
                        e.stopPropagation()
                        if (editingCell) commitCellEdit()
                        if (editingHeaderCol !== null) commitHeaderEdit()
                        onSelectTable?.(false)
                        if (e.shiftKey && anchor) {
                          setFocus({ r: ri, c: ci })
                        } else {
                          setAnchor({ r: ri, c: ci })
                          setFocus({ r: ri, c: ci })
                          setDraggingCells(true)
                        }
                        if (!(policy.kind === 'rating-matrix' && isBadgeCell)) {
                          setGradePickerRow(null)
                        }
                        wrapRef.current?.focus()
                      }}
                      onMouseEnter={() => {
                        if (canEdit && draggingCells) {
                          setFocus({ r: ri, c: ci })
                        }
                      }}
                      onDoubleClick={e => {
                        if (!canEdit) return
                        e.stopPropagation()
                        if (policy.kind === 'rating-matrix' && isBadgeCell) {
                          setGradePickerRow(ri)
                        } else {
                          startCellEdit(ri, ci)
                        }
                      }}
                      style={{
                        position: 'relative',
                        padding: isRatingMatrix ? '0.14cqw 0.42cqw' : dense ? '0.28cqw 0.48cqw' : '0.5cqw 0.75cqw',
                        borderTop: `1px solid ${colors.border}`,
                        borderRight: ci < headers.length - 1 ? `1px solid color-mix(in srgb, ${colors.border} 65%, transparent)` : undefined,
                        backgroundColor: cellBg,
                        boxShadow: focusShadow,
                        color: isAccentCell
                          ? colors.fg
                          : ci === 0
                            ? colors.fg
                            : (hasAnyHighlight && !isBadgeCell ? colors.muted : colors.body),
                        fontWeight: isAccentCell ? 700 : (ci === 0 || isBadgeCell ? 700 : 400),
                        textAlign: isBadgeCell ? 'center' : 'left',
                        overflowWrap: 'anywhere',
                        whiteSpace: 'pre-wrap',
                        verticalAlign: 'middle',
                        cursor: canEdit ? (isBadgeCell ? 'pointer' : 'cell') : 'default',
                      }}
                    >
                      {isEditingThis ? (
                        <textarea
                          ref={cellTextareaRef}
                          aria-label={`编辑第 ${ri + 1} 行第 ${ci + 1} 列`}
                          value={editValue}
                          rows={Math.max(1, editValue.split('\n').length)}
                          onChange={e => setEditValue(e.target.value)}
                          onBlur={() => {
                            if (skipBlurCommitRef.current) {
                              skipBlurCommitRef.current = false
                              return
                            }
                            commitCellEdit()
                          }}
                          onKeyDown={e => {
                            e.stopPropagation()
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              commitCellEdit(1, 0)
                            } else if (e.key === 'Tab') {
                              e.preventDefault()
                              commitCellEdit(0, e.shiftKey ? -1 : 1)
                            } else if (e.key === 'Escape') {
                              e.preventDefault()
                              skipBlurCommitRef.current = true
                              setEditingCell(null)
                              requestAnimationFrame(() => wrapRef.current?.focus())
                            }
                          }}
                          style={{
                            display: 'block',
                            width: '100%',
                            minHeight: '1.3em',
                            padding: 0,
                            margin: 0,
                            border: 'none',
                            outline: 'none',
                            resize: 'none',
                            backgroundColor: 'transparent',
                            color: colors.fg,
                            fontSize: 'inherit',
                            fontWeight: 'inherit',
                            lineHeight: 'inherit',
                            fontFamily: 'inherit',
                            textAlign: isBadgeCell ? 'center' : 'left',
                          }}
                        />
                      ) : isBadgeCell ? (
                        <div style={{ position: 'relative', display: 'inline-flex', justifyContent: 'center' }}>
                          <button
                            type="button"
                            data-grade-pill={`${ri}`}
                            aria-label={`第 ${ri + 1} 行等级评估：${cellVal || '未评定'}，点击切换等级`}
                            disabled={!canEdit}
                            onClick={e => {
                              if (!canEdit) return
                              e.stopPropagation()
                              setAnchor({ r: ri, c: ci })
                              setFocus({ r: ri, c: ci })
                              setGradePickerRow(cur => (cur === ri ? null : ri))
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              minWidth: '2.1cqw',
                              padding: '0.12cqw 0.5cqw',
                              borderRadius: '0.35cqw',
                              backgroundColor: isGradeBadge
                                ? `color-mix(in srgb, ${colors.primary} 11%, ${colors.card})`
                                : `color-mix(in srgb, ${colors.border} 45%, ${colors.card})`,
                              border: isGradeBadge
                                ? `1px solid color-mix(in srgb, ${colors.primary} 30%, transparent)`
                                : `1px solid ${colors.border}`,
                              color: isGradeBadge ? colors.primary : colors.muted,
                              fontWeight: 800,
                              fontSize: 'inherit',
                              lineHeight: 1.2,
                              cursor: canEdit ? 'pointer' : 'default',
                            }}
                          >
                            {cellVal || '—'}
                          </button>

                          {showGradePickerHere ? (
                            <div
                              data-grade-picker="true"
                              role="menu"
                              aria-label="选择评定等级"
                              onMouseDown={e => e.stopPropagation()}
                              onClick={e => e.stopPropagation()}
                              style={{
                                position: 'absolute',
                                top: ri >= safeRows.length - 3 ? undefined : 'calc(100% + 4px)',
                                bottom: ri >= safeRows.length - 3 ? 'calc(100% + 4px)' : undefined,
                                left: '50%',
                                transform: 'translateX(-50%)',
                                zIndex: 60,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                                padding: 4,
                                borderRadius: 8,
                                backgroundColor: 'var(--popover)',
                                border: '1px solid var(--border)',
                                boxShadow: '0 8px 22px color-mix(in srgb, var(--foreground) 18%, transparent)',
                              }}
                            >
                              {RATING_GRADE_OPTIONS.map(opt => {
                                const isCur = trimmedGrade === opt
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={isCur}
                                    data-grade-option={opt}
                                    onClick={() => applyGradeSelection(ri, opt)}
                                    style={{
                                      minWidth: 24,
                                      height: 24,
                                      borderRadius: 5,
                                      border: isCur ? '1px solid var(--primary)' : '1px solid var(--border)',
                                      backgroundColor: isCur ? 'var(--primary)' : 'var(--card)',
                                      color: isCur ? 'var(--primary-foreground)' : 'var(--foreground)',
                                      fontSize: 11,
                                      fontWeight: 800,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    {opt}
                                  </button>
                                )
                              })}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span>{cellVal || '—'}</span>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
