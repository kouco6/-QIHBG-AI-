import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Columns3, Lock, Plus, Trash2 } from 'lucide-react'
import { Button } from '@capability-ui/button'
import {
  RATING_GRADE_OPTIONS,
  applyTsvPaste,
  deleteTableCol,
  deleteTableRow,
  detectTablePolicy,
  insertTableCol,
  insertTableRow,
  normalizeColWidths,
  normalizeTableRows,
  parseTsvMatrix,
  serializeTsvRange,
  type PptTableKind,
} from '@capability-ui/ppt-slide-skeleton'

type CellCoord = { r: number; c: number }

function normalizeRange(a: CellCoord, b: CellCoord) {
  return {
    r1: Math.min(a.r, b.r),
    r2: Math.max(a.r, b.r),
    c1: Math.min(a.c, b.c),
    c2: Math.max(a.c, b.c),
  }
}

/**
 * Wide-mode spreadsheet / PPT table editor (used inside PlanningCenterTableModal):
 * - Click & drag rectangular range selection
 * - Tab / Shift+Tab / Enter / F2 / Arrow keyboard navigation (Tab on last cell appends row)
 * - Bidirectional Cmd/Ctrl+C and Cmd/Ctrl+V TSV clipboard with Excel / WPS / PPT
 * - Row insert above/below/delete + Column insert left/right/delete with business fixed-column lock
 * - 1-click A/B/C/D rating buttons for 12-dimension standards table
 */
export function PlanningCenterWpsTable({
  headers,
  rows,
  colWidths,
  tableKind,
  lockedCols,
  disabled = false,
  editableHeaders = true,
  compact = false,
  onChange,
  onNotice,
}: {
  headers: string[]
  rows: string[][]
  colWidths?: number[] | null
  tableKind?: PptTableKind
  lockedCols?: number[]
  disabled?: boolean
  editableHeaders?: boolean
  compact?: boolean
  onChange: (nextHeaders: string[], nextRows: string[][], nextColWidths?: number[]) => void
  onNotice?: (msg: string) => void
}) {
  const [anchor, setAnchor] = useState<CellCoord | null>(null)
  const [focus, setFocus] = useState<CellCoord | null>(null)
  const [dragging, setDragging] = useState(false)
  const [editing, setEditing] = useState<CellCoord | null>(null)
  const [editVal, setEditVal] = useState('')
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)

  const colCount = Math.max(1, headers.length)
  const safeRows = useMemo(() => normalizeTableRows(rows, colCount), [rows, colCount])
  const policy = useMemo(
    () => detectTablePolicy({ headers, rows: safeRows, explicitKind: tableKind, explicitLockedCols: lockedCols }),
    [headers, safeRows, tableKind, lockedCols],
  )
  const canEditHeaders = editableHeaders && policy.allowEditHeader && !disabled
  const range = anchor && focus ? normalizeRange(anchor, focus) : null
  const activeRowIdx = range ? range.r1 : Math.max(0, safeRows.length - 1)
  const activeColIdx = range ? range.c1 : 0
  const activeColLocked = policy.fixedColIndices.includes(activeColIdx)

  useEffect(() => {
    if (!dragging) return
    const up = () => setDragging(false)
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [dragging])

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus()
      const len = inputRef.current.value.length
      inputRef.current.setSelectionRange(len, len)
    }
  }, [editing])

  const emitChange = (nextH: string[], nextR: string[][], nextW?: number[]) => {
    const resolvedW = nextW && nextW.length === nextH.length
      ? nextW
      : (colWidths && colWidths.length === nextH.length ? colWidths : undefined)
    onChange(nextH, nextR, resolvedW)
  }

  const commitEdit = (nextRowDelta = 0, nextColDelta = 0) => {
    if (!editing) return
    const { r, c } = editing
    const evalCol = policy.ratingCols?.evalCol ?? -1
    let valToSave = editVal
    let valid = true
    if (policy.kind === 'rating-matrix' && c === evalCol) {
      valToSave = editVal.trim().toUpperCase()
      if (valToSave && !['A', 'B', 'C', 'D', '/', '↓', '↑'].includes(valToSave)) {
        valid = false
      }
    }
    let updated = safeRows
    if (valid && safeRows[r] && safeRows[r][c] !== valToSave) {
      updated = safeRows.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? valToSave : cell)) : [...row]))
      emitChange(headers, updated)
    }
    setEditing(null)
    if (nextRowDelta !== 0 || nextColDelta !== 0) {
      let nr = r + nextRowDelta
      let nc = c + nextColDelta
      if (nextColDelta !== 0) {
        if (nc >= colCount) {
          nc = 0
          nr = r + 1
          if (nr >= updated.length && policy.allowAddRow) {
            const expanded = insertTableRow(updated, colCount, updated.length)
            emitChange(headers, expanded)
            setAnchor({ r: nr, c: 0 })
            setFocus({ r: nr, c: 0 })
            wrapRef.current?.focus()
            return
          }
        } else if (nc < 0) {
          nc = colCount - 1
          nr = Math.max(0, r - 1)
        }
      }
      nr = Math.max(0, Math.min(updated.length - 1, nr))
      nc = Math.max(0, Math.min(colCount - 1, nc))
      setAnchor({ r: nr, c: nc })
      setFocus({ r: nr, c: nc })
    }
    wrapRef.current?.focus()
  }

  const startEdit = (r: number, c: number, initialChar?: string) => {
    if (disabled) return
    setAnchor({ r, c })
    setFocus({ r, c })
    setEditing({ r, c })
    setEditVal(initialChar !== undefined ? initialChar : (safeRows[r]?.[c] ?? ''))
  }

  const insertRowAt = (idx: number) => {
    if (disabled || !policy.allowAddRow) return
    const updated = insertTableRow(safeRows, colCount, idx)
    emitChange(headers, updated)
    const nr = Math.max(0, Math.min(updated.length - 1, idx))
    setAnchor({ r: nr, c: activeColIdx })
    setFocus({ r: nr, c: activeColIdx })
  }

  const deleteRowAt = (idx: number) => {
    if (disabled || !policy.allowDeleteRow) return
    const updated = deleteTableRow(safeRows, colCount, idx)
    emitChange(headers, updated)
    const nextR = Math.max(0, Math.min(updated.length - 1, idx))
    setAnchor({ r: nextR, c: activeColIdx })
    setFocus({ r: nextR, c: activeColIdx })
  }

  const insertColAt = (idx: number) => {
    if (disabled || !policy.allowAddCol) return
    const res = insertTableCol(headers, safeRows, colWidths, idx)
    emitChange(res.headers, res.rows, res.colWidths)
    const nc = Math.max(0, Math.min(res.headers.length - 1, idx))
    setAnchor({ r: activeRowIdx, c: nc })
    setFocus({ r: activeRowIdx, c: nc })
  }

  const deleteColAt = (idx: number) => {
    if (disabled || !policy.allowDeleteCol) return
    const res = deleteTableCol(headers, safeRows, colWidths, idx, policy.fixedColIndices)
    if (res.blocked) {
      onNotice?.('该列为业务固定列或最后 1 列，已保留不可删除。')
      return
    }
    emitChange(res.headers, res.rows, res.colWidths)
    const nc = Math.max(0, Math.min(res.headers.length - 1, idx))
    setAnchor({ r: activeRowIdx, c: nc })
    setFocus({ r: activeRowIdx, c: nc })
  }

  const setGradeAt = (ri: number, grade: string) => {
    if (disabled) return
    const evalCol = policy.ratingCols?.evalCol ?? 1
    const updated = safeRows.map((row, idx) =>
      idx === ri ? row.map((cell, ci) => (ci === evalCol ? grade : cell)) : [...row],
    )
    emitChange(headers, updated)
    setAnchor({ r: ri, c: evalCol })
    setFocus({ r: ri, c: evalCol })
  }

  const handleCopy = (e: React.ClipboardEvent) => {
    if (editing || !range) return
    const tsv = serializeTsvRange(safeRows, range.r1, range.r2, range.c1, range.c2)
    e.clipboardData.setData('text/plain', tsv)
    e.preventDefault()
    const cellCnt = (range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1)
    onNotice?.(`已复制 ${cellCnt} 个单元格，可直接粘贴到 Excel / WPS / PPT。`)
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    if (disabled || editing) return
    const raw = e.clipboardData.getData('text/plain')
    const matrix = parseTsvMatrix(raw)
    if (!matrix.length) return
    e.preventDefault()
    const startR = range ? range.r1 : 0
    const startC = range ? range.c1 : 0
    const res = applyTsvPaste({
      headers,
      rows: safeRows,
      colWidths: colWidths ? normalizeColWidths(colWidths, colCount) : undefined,
      startRow: startR,
      startCol: startC,
      matrix,
      allowAddCols: policy.allowAddCol,
      ratingEvalCol: policy.kind === 'rating-matrix' ? (policy.ratingCols?.evalCol ?? 1) : -1,
    })
    emitChange(res.headers, res.rows, res.colWidths)
    setAnchor({ r: startR, c: startC })
    setFocus({ r: res.endRow, c: res.endCol })
    onNotice?.(`已粘贴 ${matrix.length} 行数据。`)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled || editing) return
    if (!anchor || !focus) return
    if (e.metaKey || e.ctrlKey) return

    const evalCol = policy.ratingCols?.evalCol ?? -1

    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault()
      startEdit(anchor.r, anchor.c)
      return
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      const rg = normalizeRange(anchor, focus)
      const updated = safeRows.map(row => [...row])
      for (let r = rg.r1; r <= rg.r2; r += 1) {
        for (let c = rg.c1; c <= rg.c2; c += 1) {
          if (updated[r]) {
            updated[r][c] = policy.kind === 'rating-matrix' && c === evalCol ? '/' : ''
          }
        }
      }
      emitChange(headers, updated)
      return
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
      e.preventDefault()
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
            emitChange(headers, expanded)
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
    if (e.key.length === 1 && !e.altKey) {
      e.preventDefault()
      if (policy.kind === 'rating-matrix' && anchor.c === evalCol) {
        const up = e.key.toUpperCase()
        if (['A', 'B', 'C', 'D', '/'].includes(up)) {
          setGradeAt(anchor.r, up)
        }
        return
      }
      startEdit(anchor.r, anchor.c, e.key)
    }
  }

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      onCopy={handleCopy}
      onPaste={handlePaste}
      onKeyDown={handleKeyDown}
      className="group/tbl rounded-lg border border-border bg-background outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
    >
      <div className="max-h-[58vh] overflow-auto">
        <table className="w-full min-w-[680px] border-collapse text-left text-xs select-none">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-border bg-muted/90 backdrop-blur-xs">
              <th className="w-9 border-r border-border/70 px-2 py-2 text-center text-[10.5px] font-semibold text-muted-foreground">
                #
              </th>
              {headers.map((h, ci) => {
                const isLocked = policy.fixedColIndices.includes(ci)
                const isActiveCol = range ? (ci >= range.c1 && ci <= range.c2) : false
                return (
                  <th
                    key={ci}
                    className={`border-r border-border/70 px-2.5 py-2 font-semibold text-foreground last:border-r-0 ${
                      isActiveCol ? 'bg-primary/10' : ''
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      {canEditHeaders ? (
                        <input
                          type="text"
                          aria-label={`编辑表头第 ${ci + 1} 列`}
                          value={h}
                          onChange={e => {
                            const nh = [...headers]
                            nh[ci] = e.target.value
                            emitChange(nh, safeRows)
                          }}
                          className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-foreground outline-none focus:text-primary"
                        />
                      ) : (
                        <span className="min-w-0 flex-1 truncate">{h}</span>
                      )}
                      {isLocked ? (
                        <span
                          title="业务固定列（保护联动/计算结构，不可删除）"
                          className="inline-flex shrink-0 items-center text-primary/80"
                        >
                          <Lock className="size-3" />
                        </span>
                      ) : null}
                    </div>
                  </th>
                )
              })}
              {!disabled ? (
                <th className="w-20 px-1.5 py-2 text-center text-[10.5px] font-semibold text-muted-foreground">
                  行操作
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {safeRows.map((row, ri) => (
              <tr key={ri} className="group/row border-b border-border/60 last:border-b-0 hover:bg-muted/25">
                <td className="border-r border-border/60 bg-muted/20 px-2 py-1.5 text-center text-[10.5px] tabular-nums text-muted-foreground">
                  {ri + 1}
                </td>
                {row.map((cell, ci) => {
                  const isEditing = editing?.r === ri && editing?.c === ci
                  const inRange = Boolean(range && ri >= range.r1 && ri <= range.r2 && ci >= range.c1 && ci <= range.c2)
                  const isAnchor = anchor?.r === ri && anchor?.c === ci
                  const isRatingEvalCell = policy.kind === 'rating-matrix' && ci === (policy.ratingCols?.evalCol ?? 1)
                  const curGrade = String(cell || '').trim().toUpperCase()
                  return (
                    <td
                      key={ci}
                      onMouseDown={e => {
                        if (isEditing) return
                        if (editing) commitEdit()
                        if (e.shiftKey && anchor) {
                          setFocus({ r: ri, c: ci })
                        } else {
                          setAnchor({ r: ri, c: ci })
                          setFocus({ r: ri, c: ci })
                          setDragging(true)
                        }
                        wrapRef.current?.focus()
                      }}
                      onMouseEnter={() => {
                        if (dragging) setFocus({ r: ri, c: ci })
                      }}
                      onDoubleClick={() => {
                        if (!isRatingEvalCell) startEdit(ri, ci)
                      }}
                      className={`relative border-r border-border/60 align-middle transition-colors last:border-r-0 ${
                        compact ? 'px-2 py-1' : 'px-2.5 py-1.5'
                      } ${
                        isEditing
                          ? 'bg-background p-0 ring-2 ring-inset ring-primary'
                          : inRange
                            ? 'bg-primary/10 text-foreground'
                            : 'text-foreground/90'
                      } ${isAnchor && !isEditing ? 'ring-1 ring-inset ring-primary/80' : ''}`}
                    >
                      {isRatingEvalCell && !disabled ? (
                        <div
                          className="flex min-w-[144px] flex-nowrap items-center justify-center gap-1"
                          onMouseDown={e => e.stopPropagation()}
                        >
                          {RATING_GRADE_OPTIONS.map(opt => {
                            const active = curGrade === opt
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setGradeAt(ri, opt)}
                                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-[11px] font-bold transition-colors ${
                                  active
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground'
                                }`}
                              >
                                {opt}
                              </button>
                            )
                          })}
                        </div>
                      ) : isEditing ? (
                        <textarea
                          ref={inputRef}
                          value={editVal}
                          rows={Math.max(1, editVal.split('\n').length)}
                          onChange={e => setEditVal(e.target.value)}
                          onBlur={() => commitEdit()}
                          onKeyDown={e => {
                            e.stopPropagation()
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              commitEdit(1, 0)
                            } else if (e.key === 'Tab') {
                              e.preventDefault()
                              commitEdit(0, e.shiftKey ? -1 : 1)
                            } else if (e.key === 'Escape') {
                              e.preventDefault()
                              setEditing(null)
                              wrapRef.current?.focus()
                            }
                          }}
                          className={`block w-full resize-none bg-background text-xs text-foreground outline-none ${compact ? 'px-2 py-1' : 'px-2.5 py-1.5'}`}
                        />
                      ) : (
                        <div className="min-h-[20px] cursor-cell whitespace-pre-wrap break-words leading-snug">
                          {cell || <span className="text-muted-foreground/40">—</span>}
                        </div>
                      )}
                    </td>
                  )
                })}
                {!disabled ? (
                  <td className="px-1.5 py-1 text-center">
                    <div className="inline-flex items-center gap-0.5 opacity-60 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        title="在上方插入行"
                        aria-label="在上方插入行"
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={() => insertRowAt(ri)}
                      >
                        <ArrowUp className="size-3" />
                      </button>
                      <button
                        type="button"
                        title="在下方插入行"
                        aria-label="在下方插入行"
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={() => insertRowAt(ri + 1)}
                      >
                        <ArrowDown className="size-3" />
                      </button>
                      <button
                        type="button"
                        title="删除本行"
                        aria-label="删除本行"
                        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => deleteRowAt(ri)}
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!disabled ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-2.5 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => insertRowAt(safeRows.length)}>
              <Plus className="size-3.5" />
              末尾增行
            </Button>
            {range ? (
              <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => insertRowAt(range.r1 + 1)}>
                在第 {range.r1 + 1} 行下插行
              </Button>
            ) : null}
            {policy.allowAddCol ? (
              <>
                <span className="h-4 w-px bg-border" aria-hidden="true" />
                <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => insertColAt(activeColIdx + 1)}>
                  <Columns3 className="size-3.5" />
                  {range ? `第 ${activeColIdx + 1} 列右插列` : '末尾增列'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive disabled:text-muted-foreground"
                  disabled={colCount <= 1 || activeColLocked}
                  title={activeColLocked ? '当前列为业务固定列，不可删除' : '删除当前选中列'}
                  onClick={() => deleteColAt(activeColIdx)}
                >
                  <Trash2 className="size-3" />
                  删当前列
                </Button>
              </>
            ) : null}
          </div>
          <span className="text-[11px] text-muted-foreground">
            支持框选 + Cmd/Ctrl+C/V 与 Excel / WPS 互粘 · Tab/方向键切格
          </span>
        </div>
      ) : null}
    </div>
  )
}
