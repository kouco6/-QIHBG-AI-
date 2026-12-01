// @ts-nocheck
// Simplified WPS-style table interaction layer:
// - Bottom "+ 添加一行" & right "+ 添加一列" edge strips (zero overlap with cell text)
// - Native right-click cell context menu (row/column insert & delete, merge/split, clear, select/copy/delete table)
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/react'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import {
  IconColumnInsertLeft,
  IconColumnInsertRight,
  IconColumnRemove,
  IconCopy,
  IconEraser,
  IconLayoutColumns,
  IconPlus,
  IconRowInsertBottom,
  IconRowInsertTop,
  IconRowRemove,
  IconSelectAll,
  IconTableRow,
  IconTrashX,
} from '@tabler/icons-react'
import { copyEnclosingTable } from '@research-docmost/features/editor/extensions/table-smart-paste'

interface TableHandlesLayerProps {
  editor: Editor | null
}

type TableBox = {
  tableEl: HTMLTableElement
  tablePos: number
  rect: DOMRect
  clipTop: number
  clipBottom: number
  clipLeft: number
  clipRight: number
}

type ContextMenuState = {
  x: number
  y: number
  tablePos: number
}

function findTablePosFromElement(editor: Editor, tableEl: HTMLTableElement): number | null {
  try {
    const rawPos = editor.view.posAtDOM(tableEl, 0)
    const $pos = editor.state.doc.resolve(rawPos)
    for (let d = $pos.depth; d >= 0; d--) {
      if ($pos.node(d).type.name === 'table') {
        return d === 0 ? 0 : $pos.before(d)
      }
    }
  } catch {
    return null
  }
  return null
}

function findScrollClipBounds(el: HTMLElement): { top: number; bottom: number; left: number; right: number } {
  let top = 48
  let bottom = window.innerHeight - 8
  let left = 0
  let right = window.innerWidth - 8
  let cur = el.parentElement
  while (cur && cur !== document.body) {
    const style = getComputedStyle(cur)
    if (/(auto|scroll|clip|hidden)/.test(style.overflowY)) {
      const r = cur.getBoundingClientRect()
      top = Math.max(top, r.top)
      bottom = Math.min(bottom, r.bottom)
    }
    if (/(auto|scroll|clip|hidden)/.test(style.overflowX)) {
      const r = cur.getBoundingClientRect()
      left = Math.max(left, r.left)
      right = Math.min(right, r.right)
    }
    cur = cur.parentElement
  }
  return { top, bottom, left, right }
}

export const TableHandlesLayer = React.memo(function TableHandlesLayer({ editor }: TableHandlesLayerProps) {
  const [tableBox, setTableBox] = useState<TableBox | null>(null)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const hoveredTableRef = useRef<HTMLTableElement | null>(null)
  const overStripRef = useRef(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const syncTableBox = useCallback(() => {
    if (!editor || editor.isDestroyed || !editor.isEditable) {
      setTableBox(null)
      return
    }
    let targetEl = hoveredTableRef.current
    if (targetEl && (!document.contains(targetEl) || !editor.view.dom.contains(targetEl))) {
      hoveredTableRef.current = null
      targetEl = null
    }
    if (!targetEl && editor.isActive('table')) {
      const { $anchor } = editor.state.selection
      for (let d = $anchor.depth; d > 0; d--) {
        if ($anchor.node(d).type.name === 'table') {
          const dom = editor.view.nodeDOM($anchor.before(d)) as HTMLElement | null
          const tbl = dom?.tagName === 'TABLE' ? (dom as HTMLTableElement) : dom?.querySelector('table')
          if (tbl) targetEl = tbl
          break
        }
      }
    }
    if (!targetEl) {
      setTableBox(null)
      return
    }
    const rect = targetEl.getBoundingClientRect()
    const clip = findScrollClipBounds(targetEl)
    if (
      rect.width <= 30 ||
      rect.height <= 20 ||
      rect.bottom <= clip.top ||
      rect.top >= clip.bottom ||
      rect.right <= clip.left ||
      rect.left >= clip.right
    ) {
      setTableBox(null)
      return
    }
    const tablePos = findTablePosFromElement(editor, targetEl)
    if (tablePos == null) {
      setTableBox(null)
      return
    }
    setTableBox({
      tableEl: targetEl,
      tablePos,
      rect,
      clipTop: clip.top,
      clipBottom: clip.bottom,
      clipLeft: clip.left,
      clipRight: clip.right,
    })
  }, [editor])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom

    const onMouseMove = (event: MouseEvent) => {
      if (overStripRef.current) return
      const target = event.target as HTMLElement | null
      const tbl = target?.closest?.('table') as HTMLTableElement | null
      if (tbl && dom.contains(tbl)) {
        if (hoveredTableRef.current !== tbl) hoveredTableRef.current = tbl
        syncTableBox()
      } else if (hoveredTableRef.current) {
        const rect = hoveredTableRef.current.getBoundingClientRect()
        // Keep visible while cursor moves into the 32px bottom/right edge strip buffer
        const inBuffer =
          event.clientX >= rect.left - 8 &&
          event.clientX <= rect.right + 34 &&
          event.clientY >= rect.top - 8 &&
          event.clientY <= rect.bottom + 34
        if (!inBuffer) {
          hoveredTableRef.current = null
          syncTableBox()
        }
      }
    }

    const onContextMenu = (event: MouseEvent) => {
      if (!editor.isEditable) return
      const target = event.target as HTMLElement | null
      const cellEl = target?.closest?.('td, th') as HTMLTableCellElement | null
      const tableEl = cellEl?.closest?.('table') as HTMLTableElement | null
      if (!cellEl || !tableEl || !dom.contains(tableEl)) return

      const tablePos = findTablePosFromElement(editor, tableEl)
      if (tablePos == null) return

      event.preventDefault()

      // If right-clicked cell isn't part of an existing multi-cell selection, focus that cell first
      const { state, view } = editor
      const inCellSelection = state.selection instanceof CellSelection
      let clickedInsideSelection = false
      if (inCellSelection) {
        try {
          const cellDomPos = view.posAtDOM(cellEl, 0)
          state.selection.forEachCell((_node, pos) => {
            if (cellDomPos >= pos && cellDomPos <= pos + _node.nodeSize) clickedInsideSelection = true
          })
        } catch {
          clickedInsideSelection = false
        }
      }
      if (!clickedInsideSelection) {
        try {
          const pos = view.posAtDOM(cellEl, 0)
          const resolved = state.doc.resolve(Math.min(state.doc.content.size, pos + 1))
          view.dispatch(state.tr.setSelection(TextSelection.near(resolved)))
          view.focus()
        } catch {
          // Ignore focus fallback
        }
      }

      const menuW = 200
      const menuH = 380
      const x = Math.min(event.clientX, Math.max(8, window.innerWidth - menuW - 12))
      const y = Math.min(event.clientY, Math.max(8, window.innerHeight - menuH - 12))
      setMenu({ x, y, tablePos })
    }

    const onScrollOrResize = () => {
      syncTableBox()
      setMenu(null)
    }

    dom.addEventListener('mousemove', onMouseMove)
    dom.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    editor.on('selectionUpdate', syncTableBox)
    editor.on('transaction', syncTableBox)

    return () => {
      dom.removeEventListener('mousemove', onMouseMove)
      dom.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
      editor.off('selectionUpdate', syncTableBox)
      editor.off('transaction', syncTableBox)
    }
  }, [editor, syncTableBox])

  useEffect(() => {
    if (!menu) return
    const close = (event: MouseEvent) => {
      if (menuRef.current && menuRef.current.contains(event.target as Node)) return
      setMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menu])

  const appendRowAtBottom = useCallback(() => {
    if (!editor || !tableBox) return
    const { state, view } = editor
    const tableNode = state.doc.nodeAt(tableBox.tablePos)
    if (!tableNode || tableNode.type.name !== 'table' || tableNode.childCount === 0) return
    let rowPos = tableBox.tablePos + 1
    for (let i = 0; i < tableNode.childCount - 1; i++) {
      rowPos += tableNode.child(i).nodeSize
    }
    // Focus inside the first cell of the last row, then addRowAfter
    const cellInnerPos = Math.min(state.doc.content.size, rowPos + 2)
    view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(cellInnerPos))))
    editor.chain().focus().addRowAfter().run()
    requestAnimationFrame(syncTableBox)
  }, [editor, tableBox, syncTableBox])

  const appendColAtRight = useCallback(() => {
    if (!editor || !tableBox) return
    const { state, view } = editor
    const tableNode = state.doc.nodeAt(tableBox.tablePos)
    if (!tableNode || tableNode.type.name !== 'table' || tableNode.childCount === 0) return
    const firstRow = tableNode.child(0)
    if (firstRow.childCount === 0) return
    let cellPos = tableBox.tablePos + 2 // table + first row open
    for (let i = 0; i < firstRow.childCount - 1; i++) {
      cellPos += firstRow.child(i).nodeSize
    }
    const cellInnerPos = Math.min(state.doc.content.size, cellPos + 1)
    view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(cellInnerPos))))
    editor.chain().focus().addColumnAfter().run()
    requestAnimationFrame(syncTableBox)
  }, [editor, tableBox, syncTableBox])

  const clearSelectedCells = useCallback(() => {
    if (!editor) return
    const { state, view } = editor
    const { selection, schema } = state
    const tr = state.tr
    if (selection instanceof CellSelection) {
      const cells: { node: any; pos: number }[] = []
      selection.forEachCell((node, pos) => cells.push({ node, pos }))
      for (let i = cells.length - 1; i >= 0; i--) {
        const { node, pos } = cells[i]
        tr.replaceWith(pos + 1, pos + node.nodeSize - 1, schema.nodes.paragraph.create())
      }
      view.dispatch(tr)
      return
    }
    const $anchor = selection.$anchor
    for (let d = $anchor.depth; d > 0; d--) {
      const n = $anchor.node(d)
      if (n.type.name === 'tableCell' || n.type.name === 'tableHeader') {
        const start = $anchor.start(d)
        const end = $anchor.end(d)
        tr.replaceWith(start, end, schema.nodes.paragraph.create())
        view.dispatch(tr)
        return
      }
    }
  }, [editor])

  const selectWholeTableAt = useCallback(
    (tablePos: number) => {
      if (!editor) return
      const { state, view } = editor
      const node = state.doc.nodeAt(tablePos)
      if (!node || node.type.name !== 'table') return
      view.focus()
      view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, tablePos)))
    },
    [editor],
  )

  if (!editor || !editor.isEditable || typeof document === 'undefined') return null

  const runMenuAction = (fn: () => void) => {
    setMenu(null)
    fn()
  }

  return createPortal(
    <>
      {tableBox && (() => {
        const rowTop = Math.round(tableBox.rect.bottom + 4)
        const showRowStrip = rowTop >= tableBox.clipTop && rowTop + 22 <= tableBox.clipBottom
        const colLeft = Math.round(tableBox.rect.right + 4)
        const colTop = Math.round(Math.max(tableBox.rect.top, tableBox.clipTop))
        const colBottom = Math.round(Math.min(tableBox.rect.bottom, tableBox.clipBottom))
        const showColStrip = colBottom - colTop >= 28 && colLeft + 22 <= tableBox.clipRight + 28
        return (
          <>
            {showRowStrip && (
              <button
                type="button"
                className="wps-table-edge-add is-row"
                style={{
                  top: `${rowTop}px`,
                  left: `${Math.round(Math.max(tableBox.rect.left, tableBox.clipLeft))}px`,
                  width: `${Math.round(Math.min(tableBox.rect.right, tableBox.clipRight) - Math.max(tableBox.rect.left, tableBox.clipLeft))}px`,
                }}
                onMouseEnter={() => {
                  overStripRef.current = true
                }}
                onMouseLeave={() => {
                  overStripRef.current = false
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={appendRowAtBottom}
                title="在表格末尾添加一行"
                aria-label="添加一行"
              >
                <IconPlus size={13} />
                <span>添加一行</span>
              </button>
            )}
            {showColStrip && (
              <button
                type="button"
                className="wps-table-edge-add is-col"
                style={{
                  top: `${colTop}px`,
                  left: `${colLeft}px`,
                  height: `${colBottom - colTop}px`,
                }}
                onMouseEnter={() => {
                  overStripRef.current = true
                }}
                onMouseLeave={() => {
                  overStripRef.current = false
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={appendColAtRight}
                title="在表格右侧添加一列"
                aria-label="添加一列"
              >
                <IconPlus size={13} />
              </button>
            )}
          </>
        )
      })()}

      {menu && (
        <div
          ref={menuRef}
          className="wps-table-ctxmenu"
          role="menu"
          aria-label="表格右键菜单"
          style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
        >
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().addRowBefore().run())}
          >
            <IconRowInsertTop size={14} />
            <span>在上方插入一行</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().addRowAfter().run())}
          >
            <IconRowInsertBottom size={14} />
            <span>在下方插入一行</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().addColumnBefore().run())}
          >
            <IconColumnInsertLeft size={14} />
            <span>在左侧插入一列</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().addColumnAfter().run())}
          >
            <IconColumnInsertRight size={14} />
            <span>在右侧插入一列</span>
          </button>

          <div className="wps-table-ctxsep" />

          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().deleteRow().run())}
          >
            <IconRowRemove size={14} />
            <span>删除当前行</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().deleteColumn().run())}
          >
            <IconColumnRemove size={14} />
            <span>删除当前列</span>
          </button>

          <div className="wps-table-ctxsep" />

          {editor.can().mergeCells() && (
            <button
              type="button"
              role="menuitem"
              className="wps-table-ctxitem"
              onClick={() => runMenuAction(() => editor.chain().focus().mergeCells().run())}
            >
              <IconLayoutColumns size={14} />
              <span>合并所选单元格</span>
            </button>
          )}
          {editor.can().splitCell() && (
            <button
              type="button"
              role="menuitem"
              className="wps-table-ctxitem"
              onClick={() => runMenuAction(() => editor.chain().focus().splitCell().run())}
            >
              <IconLayoutColumns size={14} />
              <span>拆分单元格</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => editor.chain().focus().toggleHeaderRow().run())}
          >
            <IconTableRow size={14} />
            <span>切换表头行</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(clearSelectedCells)}
          >
            <IconEraser size={14} />
            <span>清空单元格内容</span>
          </button>

          <div className="wps-table-ctxsep" />

          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => selectWholeTableAt(menu.tablePos))}
          >
            <IconSelectAll size={14} />
            <span>选中整张表格</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem"
            onClick={() => runMenuAction(() => void copyEnclosingTable(editor))}
          >
            <IconCopy size={14} />
            <span>复制整张表格</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="wps-table-ctxitem is-danger"
            onClick={() => runMenuAction(() => editor.chain().focus().deleteTable().run())}
          >
            <IconTrashX size={14} />
            <span>删除整张表格</span>
          </button>
        </div>
      )}
    </>,
    document.body,
  )
})
