// @ts-nocheck
// Adapted from Docmost v0.97.0 (AGPL-3.0), 2026-11-20; upgraded for V2.0 WPS-style table UX.
import { posToDOMRect, findParentNode } from '@tiptap/react'
import { Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import React, { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { EditorMenuProps, ShouldShowProps } from '@research-docmost/features/editor/components/table/types/types.ts'
import {
  IconCheck,
  IconColumnInsertRight,
  IconCopy,
  IconLayoutColumns,
  IconRowInsertBottom,
  IconSelectAll,
  IconTableRow,
  IconTrashX,
} from '@tabler/icons-react'
import { BubbleMenu } from '@tiptap/react/menus'
import { isEditorReady, isTextSelected } from '@docmost/editor-ext'
import { copyEnclosingTable } from '@research-docmost/features/editor/extensions/table-smart-paste'

export const TableMenu = React.memo(({ editor }: EditorMenuProps): JSX.Element => {
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
    }
  }, [])

  const shouldShow = useCallback(
    ({ state }: ShouldShowProps) => {
      if (!state) return false
      if (state.selection instanceof NodeSelection && state.selection.node.type.name === 'table') {
        return true
      }
      if (isTextSelected(editor)) return false
      return editor.isActive('table')
    },
    [editor],
  )

  const getReferencedVirtualElement = useCallback(() => {
    if (!isEditorReady(editor)) return
    const { selection } = editor.state
    if (selection instanceof NodeSelection && selection.node.type.name === 'table') {
      const dom = editor.view.nodeDOM(selection.from) as HTMLElement | null
      if (dom) {
        const rect = dom.getBoundingClientRect()
        return { getBoundingClientRect: () => rect, getClientRects: () => [rect] }
      }
    }
    const parent = findParentNode((node: PMNode) => node.type.name === 'table')(selection)
    if (parent) {
      const dom = editor.view.nodeDOM(parent.pos) as HTMLElement | null
      if (dom) {
        const rect = dom.getBoundingClientRect()
        return { getBoundingClientRect: () => rect, getClientRects: () => [rect] }
      }
    }
    const rect = posToDOMRect(editor.view, selection.from, selection.to)
    return { getBoundingClientRect: () => rect, getClientRects: () => [rect] }
  }, [editor])

  const selectWholeTable = useCallback(() => {
    const { state, view } = editor
    if (state.selection instanceof NodeSelection && state.selection.node.type.name === 'table') return
    const parent = findParentNode((node: PMNode) => node.type.name === 'table')(state.selection)
    if (!parent) return
    view.focus()
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, parent.pos)))
  }, [editor])

  const copyTable = useCallback(async () => {
    const ok = await copyEnclosingTable(editor)
    if (!ok) return
    setCopied(true)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }, [editor])

  const canMerge = editor.can().mergeCells()
  const canSplit = editor.can().splitCell()
  const isWholeSelected =
    editor.state.selection instanceof NodeSelection && editor.state.selection.node.type.name === 'table'

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="table-menu"
      resizeDelay={0}
      getReferencedVirtualElement={getReferencedVirtualElement}
      ref={(element) => {
        if (element) element.style.zIndex = '35'
      }}
      options={{
        placement: 'top-start',
        offset: { mainAxis: 8 },
        flip: {
          fallbackPlacements: ['top-start', 'bottom-start'],
          padding: { top: 44, left: 8, right: 8, bottom: 8 },
          boundary: editor.options.element as HTMLElement,
        },
        shift: { padding: 8, crossAxis: true },
      }}
      shouldShow={shouldShow}
    >
      <div className="wps-table-toolbar" role="toolbar" aria-label="表格快捷操作">
        {!isWholeSelected && (
          <>
            <button
              type="button"
              className="wps-table-btn"
              onClick={() => editor.chain().focus().addRowAfter().run()}
              title="在当前行下方插入一行"
            >
              <IconRowInsertBottom size={14} />
              <span>加行</span>
            </button>
            <button
              type="button"
              className="wps-table-btn"
              onClick={() => editor.chain().focus().addColumnAfter().run()}
              title="在当前列右侧插入一列"
            >
              <IconColumnInsertRight size={14} />
              <span>加列</span>
            </button>
            {canMerge && (
              <button
                type="button"
                className="wps-table-btn is-accent"
                onClick={() => editor.chain().focus().mergeCells().run()}
                title="合并选中的单元格"
              >
                <IconLayoutColumns size={14} />
                <span>合并</span>
              </button>
            )}
            {canSplit && (
              <button
                type="button"
                className="wps-table-btn"
                onClick={() => editor.chain().focus().splitCell().run()}
                title="拆分当前合并单元格"
              >
                <IconLayoutColumns size={14} />
                <span>拆分</span>
              </button>
            )}
            <span className="wps-table-sep" />
            <button
              type="button"
              className="wps-table-btn"
              onClick={() => editor.chain().focus().toggleHeaderRow().run()}
              title="切换首行是否为表头"
            >
              <IconTableRow size={14} />
              <span>表头</span>
            </button>
          </>
        )}
        <button
          type="button"
          className={`wps-table-btn${isWholeSelected ? ' is-accent' : ''}`}
          onClick={selectWholeTable}
          title="选中整张表格（也可在表内连按 Ctrl+A）"
          aria-label="选中整张表格"
        >
          <IconSelectAll size={14} />
          <span>选中整表</span>
        </button>
        <button
          type="button"
          className="wps-table-btn"
          onClick={() => void copyTable()}
          title="复制整张表格（可直接粘贴到 Excel / WPS 或其他章节）"
          aria-label="复制表格"
        >
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          <span>{copied ? '已复制' : '复制表格'}</span>
        </button>
        <span className="wps-table-sep" />
        <button
          type="button"
          className="wps-table-btn is-danger"
          onClick={() => editor.chain().focus().deleteTable().run()}
          title="删除整张表格"
          aria-label="删除表格"
        >
          <IconTrashX size={14} />
          <span>删表</span>
        </button>
      </div>
    </BubbleMenu>
  )
})

export default TableMenu
