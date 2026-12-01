import { Extension } from '@tiptap/core'
import { Fragment, Node as PMNode, Schema } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { CellSelection, TableMap, cellAround } from '@tiptap/pm/tables'
import type { Editor } from '@tiptap/react'

export type ParsedGrid = {
  rows: string[][]
  hasHeader: boolean
}

function normalizeCellText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractElementLines(el: Element): string {
  const clone = el.cloneNode(true) as HTMLElement
  clone.querySelectorAll('style, script, colgroup').forEach((n) => n.remove())
  clone.querySelectorAll('br').forEach((br) => br.replaceWith('\n'))
  const blocks = clone.querySelectorAll('p, div, li')
  blocks.forEach((blk) => {
    if (blk.nextSibling) blk.append('\n')
  })
  return normalizeCellText(clone.textContent || '')
}

/** Parse HTML <table> (Excel, WPS, Feishu, Web, internal copy) into a rectangular string matrix. */
export function parseHtmlTableGrid(html: string): ParsedGrid | null {
  if (!/<table[\s>]|<tr[\s>]/i.test(html)) return null
  const doc = new window.DOMParser().parseFromString(html, 'text/html')
  const table = doc.querySelector('table')
  const rowEls = table
    ? Array.from(table.querySelectorAll('tr')).filter((tr) => tr.closest('table') === table)
    : Array.from(doc.querySelectorAll('tr'))
  if (!rowEls.length) return null

  const rawRows: string[][] = []
  let hasHeader = false
  rowEls.forEach((tr, rowIndex) => {
    const cells = Array.from(tr.children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
    if (!cells.length) return
    if (rowIndex === 0 && cells.every((c) => c.tagName === 'TH')) hasHeader = true
    const row: string[] = []
    cells.forEach((cell) => {
      const text = extractElementLines(cell)
      const colspan = Math.max(1, Math.min(20, Number.parseInt(cell.getAttribute('colspan') || '1', 10) || 1))
      row.push(text)
      for (let i = 1; i < colspan; i++) row.push('')
    })
    rawRows.push(row)
  })
  if (!rawRows.length) return null
  const width = Math.max(...rawRows.map((r) => r.length), 0)
  if (!width) return null
  const rows = rawRows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r))
  return { rows, hasHeader }
}

/** Parse TSV text (Excel/WPS/Sheets/Feishu plain text, supporting quoted multiline cells). */
export function parseTsvGrid(text: string): ParsedGrid | null {
  if (!text || !text.includes('\t')) return null
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/, '')
  if (!cleaned) return null

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true
      continue
    }
    if (ch === '\t') {
      row.push(normalizeCellText(cell))
      cell = ''
      continue
    }
    if (ch === '\n') {
      row.push(normalizeCellText(cell))
      rows.push(row)
      row = []
      cell = ''
      continue
    }
    cell += ch
  }
  row.push(normalizeCellText(cell))
  rows.push(row)

  const width = Math.max(...rows.map((r) => r.length), 0)
  if (width < 2 && rows.length < 2) return null
  const normalized = rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill('')] : r))
  return { rows: normalized, hasHeader: false }
}

export function extractClipboardGrid(html: string, text: string): ParsedGrid | null {
  const fromHtml = html ? parseHtmlTableGrid(html) : null
  if (fromHtml) return fromHtml
  return parseTsvGrid(text)
}

function buildCellContent(schema: Schema, text: string): Fragment {
  const paragraphType = schema.nodes.paragraph
  const lines = text.split('\n')
  const nodes = lines.map((line) => (line ? paragraphType.create(null, schema.text(line)) : paragraphType.create()))
  return Fragment.from(nodes.length ? nodes : [paragraphType.create()])
}

function findEnclosingTable($pos: any): { node: PMNode; pos: number } | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth)
    if (node.type.name === 'table') {
      return { node, pos: $pos.before(depth) }
    }
  }
  return null
}

function rowLogicalCols(row: PMNode): number {
  let cols = 0
  row.forEach((cell) => {
    cols += Number(cell.attrs?.colspan || 1)
  })
  return cols
}

function isRowAllHeader(row: PMNode): boolean {
  let count = 0
  let allHeader = true
  row.forEach((cell) => {
    count++
    if (cell.type.name !== 'tableHeader') allHeader = false
  })
  return count > 0 && allHeader
}

function createEmptyCell(schema: Schema, asHeader: boolean): PMNode {
  const type = asHeader ? schema.nodes.tableHeader : schema.nodes.tableCell
  return type.createAndFill()!
}

/**
 * Rebuild the target table node with pasted matrix data starting at (startRow, startCol),
 * auto-expanding rows and columns when the pasted matrix overflows.
 * Dispatched as a single ProseMirror transaction so Ctrl/Cmd+Z undoes it in 1 step.
 */
function buildExpandedTableNode(
  schema: Schema,
  tableNode: PMNode,
  startRow: number,
  startCol: number,
  grid: string[][],
  selectedCoords?: Set<string>,
): PMNode {
  const map = TableMap.get(tableNode)
  const gridRows = grid.length
  const gridCols = grid[0]?.length || 0
  const fillSingleIntoSelection = Boolean(selectedCoords && selectedCoords.size > 1 && gridRows === 1 && gridCols === 1)

  const targetRows = fillSingleIntoSelection ? map.height : Math.max(map.height, startRow + gridRows)
  const targetCols = fillSingleIntoSelection ? map.width : Math.max(map.width, startCol + gridCols)

  // Map existing cell relative offsets (inside table) -> replacement text
  const cellUpdates = new Map<number, string>()
  const extraCellText = new Map<string, string>()

  if (fillSingleIntoSelection && selectedCoords) {
    const val = grid[0][0]
    selectedCoords.forEach((coord) => {
      const [r, c] = coord.split(',').map(Number)
      if (r < map.height && c < map.width) {
        const offset = map.map[r * map.width + c]
        if (!cellUpdates.has(offset)) cellUpdates.set(offset, val)
      }
    })
  } else {
    for (let gr = 0; gr < gridRows; gr++) {
      for (let gc = 0; gc < gridCols; gc++) {
        const r = startRow + gr
        const c = startCol + gc
        const val = grid[gr][gc]
        if (r < map.height && c < map.width) {
          const offset = map.map[r * map.width + c]
          if (!cellUpdates.has(offset)) cellUpdates.set(offset, val)
        } else {
          extraCellText.set(`${r},${c}`, val)
        }
      }
    }
  }

  const nextRows: PMNode[] = []
  let rowOffset = 0 // offset inside tableNode.content
  for (let r = 0; r < tableNode.childCount; r++) {
    const rowNode = tableNode.child(r)
    const headerRow = r === 0 && isRowAllHeader(rowNode)
    const nextCells: PMNode[] = []
    let cellOffset = rowOffset + 1 // +1 for tableRow opening token
    rowNode.forEach((cellNode) => {
      if (cellUpdates.has(cellOffset)) {
        const nextText = cellUpdates.get(cellOffset)!
        nextCells.push(cellNode.type.create(cellNode.attrs, buildCellContent(schema, nextText)))
      } else {
        nextCells.push(cellNode)
      }
      cellOffset += cellNode.nodeSize
    })
    const existingCols = rowLogicalCols(rowNode)
    for (let c = existingCols; c < targetCols; c++) {
      const val = extraCellText.get(`${r},${c}`)
      const type = headerRow ? schema.nodes.tableHeader : schema.nodes.tableCell
      nextCells.push(val !== undefined ? type.create(null, buildCellContent(schema, val)) : createEmptyCell(schema, headerRow))
    }
    nextRows.push(rowNode.type.create(rowNode.attrs, nextCells))
    rowOffset += rowNode.nodeSize
  }

  // Append newly expanded rows at the bottom
  for (let r = tableNode.childCount; r < targetRows; r++) {
    const cells: PMNode[] = []
    for (let c = 0; c < targetCols; c++) {
      const val = extraCellText.get(`${r},${c}`)
      cells.push(
        val !== undefined
          ? schema.nodes.tableCell.create(null, buildCellContent(schema, val))
          : createEmptyCell(schema, false),
      )
    }
    nextRows.push(schema.nodes.tableRow.create(null, cells))
  }

  return tableNode.type.create(tableNode.attrs, nextRows)
}

function buildFreshTableNode(schema: Schema, grid: ParsedGrid): PMNode {
  const rows = grid.rows.map((cells, rowIdx) => {
    const useHeader = rowIdx === 0 && (grid.hasHeader || grid.rows.length > 1)
    const cellType = useHeader ? schema.nodes.tableHeader : schema.nodes.tableCell
    return schema.nodes.tableRow.create(
      null,
      cells.map((text) => cellType.create(null, buildCellContent(schema, text))),
    )
  })
  return schema.nodes.table.create(null, rows)
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function serializeTableNodeToFormats(tableNode: PMNode): { tsv: string; html: string } {
  const tsvLines: string[] = []
  const htmlRows: string[] = []
  tableNode.forEach((row) => {
    const tsvCells: string[] = []
    const htmlCells: string[] = []
    row.forEach((cell) => {
      const lines: string[] = []
      cell.forEach((child) => {
        lines.push(child.textContent)
      })
      const rawText = lines.join('\n')
      const needsQuote = /[\t\n"]/.test(rawText)
      tsvCells.push(needsQuote ? `"${rawText.replace(/"/g, '""')}"` : rawText)
      const tag = cell.type.name === 'tableHeader' ? 'th' : 'td'
      const attrs: string[] = []
      if (cell.attrs?.colspan && cell.attrs.colspan > 1) attrs.push(`colspan="${cell.attrs.colspan}"`)
      if (cell.attrs?.rowspan && cell.attrs.rowspan > 1) attrs.push(`rowspan="${cell.attrs.rowspan}"`)
      const inner = lines.map((line) => escapeHtml(line)).join('<br/>')
      htmlCells.push(`<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}>${inner}</${tag}>`)
    })
    tsvLines.push(tsvCells.join('\t'))
    htmlRows.push(`<tr>${htmlCells.join('')}</tr>`)
  })
  return {
    tsv: tsvLines.join('\n'),
    html: `<table><tbody>${htmlRows.join('')}</tbody></table>`,
  }
}

export async function copyEnclosingTable(editor: Editor): Promise<boolean> {
  const { state } = editor
  let tableNode: PMNode | null = null
  if (state.selection instanceof NodeSelection && state.selection.node.type.name === 'table') {
    tableNode = state.selection.node
  } else {
    const found = findEnclosingTable(state.selection.$from)
    tableNode = found?.node || null
  }
  if (!tableNode) return false
  const { tsv, html } = serializeTableNodeToFormats(tableNode)
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([tsv], { type: 'text/plain' }),
        }),
      ])
      return true
    }
  } catch {
    // Fall through to plain-text clipboard or legacy copy
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(tsv)
      return true
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = tsv
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    textarea.remove()
    return ok
  } catch {
    return false
  }
}

export const TableSmartPaste = Extension.create({
  name: 'tableSmartPaste',
  priority: 120,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('tableSmartPaste'),
        props: {
          clipboardTextSerializer: (slice) => {
            if (slice.content.childCount === 1 && slice.content.firstChild?.type.name === 'table') {
              return serializeTableNodeToFormats(slice.content.firstChild).tsv
            }
            return slice.content.textBetween(0, slice.content.size, '\n\n')
          },
          handlePaste: (view, event) => {
            if (!event.clipboardData) return false
            if (this.editor.isActive('codeBlock')) return false

            const html = event.clipboardData.getData('text/html') || ''
            const text = event.clipboardData.getData('text/plain') || ''
            const grid = extractClipboardGrid(html, text)
            if (!grid) return false

            const { state } = view
            const { selection, schema } = state
            const isMultiCell = grid.rows.length > 1 || (grid.rows[0]?.length || 0) > 1

            // Case 1: Whole table selected as NodeSelection -> replace the whole table cleanly
            if (selection instanceof NodeSelection && selection.node.type.name === 'table' && isMultiCell) {
              const nextTable = buildFreshTableNode(schema, grid)
              const tr = state.tr.replaceWith(selection.from, selection.to, nextTable)
              tr.setMeta('paste', true)
              view.dispatch(tr)
              return true
            }

            // Case 2: Selection is inside an existing table -> matrix fill with auto-expand
            const tableHit = findEnclosingTable(selection.$anchor)
            if (tableHit) {
              const map = TableMap.get(tableHit.node)
              let startRow = 0
              let startCol = 0
              let selectedCoords: Set<string> | undefined

              if (selection instanceof CellSelection) {
                const rect = map.rectBetween(
                  selection.$anchorCell.pos - tableHit.pos - 1,
                  selection.$headCell.pos - tableHit.pos - 1,
                )
                startRow = rect.top
                startCol = rect.left
                selectedCoords = new Set<string>()
                for (let r = rect.top; r < rect.bottom; r++) {
                  for (let c = rect.left; c < rect.right; c++) {
                    selectedCoords.add(`${r},${c}`)
                  }
                }
              } else {
                const $cell = cellAround(selection.$anchor)
                if (!$cell) return false
                const cellRect = map.findCell($cell.pos - tableHit.pos - 1)
                startRow = cellRect.top
                startCol = cellRect.left
              }

              // Single cell copied from Excel into a normal text selection inside a cell:
              // only intercept when clipboard has <table> HTML so it doesn't nest a table inside a cell.
              if (!isMultiCell && (!selectedCoords || selectedCoords.size <= 1)) {
                if (!/<table[\s>]|<tr[\s>]/i.test(html)) return false
                const value = grid.rows[0]?.[0] ?? ''
                const tr = state.tr.insertText(value, selection.from, selection.to)
                tr.setMeta('paste', true)
                view.dispatch(tr)
                return true
              }

              const nextTable = buildExpandedTableNode(
                schema,
                tableHit.node,
                startRow,
                startCol,
                grid.rows,
                selectedCoords,
              )
              const tr = state.tr.replaceWith(tableHit.pos, tableHit.pos + tableHit.node.nodeSize, nextTable)
              // Place cursor at the start of the top-left pasted cell
              const nextMap = TableMap.get(nextTable)
              const targetOffset = nextMap.map[startRow * nextMap.width + startCol]
              if (typeof targetOffset === 'number') {
                const cursorPos = Math.min(tr.doc.content.size, tableHit.pos + 1 + targetOffset + 2)
                tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)))
              }
              tr.setMeta('paste', true)
              view.dispatch(tr)
              return true
            }

            // Case 3: Outside a table -> create a clean table when clipboard has a multi-cell grid
            if (isMultiCell) {
              const freshTable = buildFreshTableNode(schema, grid)
              const tr = state.tr.replaceSelectionWith(freshTable)
              tr.setMeta('paste', true)
              view.dispatch(tr)
              return true
            }

            return false
          },
        },
      }),
    ]
  },
})
