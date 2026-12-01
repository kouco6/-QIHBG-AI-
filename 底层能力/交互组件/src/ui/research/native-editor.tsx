import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react'
import { Provider, useSetAtom } from 'jotai'
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import { getSchema } from '@tiptap/core'
import { Collaboration } from '@tiptap/extension-collaboration'
import { prosemirrorJSONToYDoc } from 'y-prosemirror'
import { mainExtensions } from './docmost/features/editor/extensions/extensions'
import { FixedToolbar } from './docmost/features/editor/components/fixed-toolbar/fixed-toolbar'
import { EditorBubbleMenu } from './docmost/features/editor/components/bubble-menu/bubble-menu'
import TableMenu from './docmost/features/editor/components/table/table-menu'
import { TableHandlesLayer } from './docmost/features/editor/components/table/handle/table-handles-layer'
import ImageMenu from './docmost/features/editor/components/image/image-menu'
import CalloutMenu from './docmost/features/editor/components/callout/callout-menu'
import VideoMenu from './docmost/features/editor/components/video/video-menu'
import PdfMenu from './docmost/features/editor/components/pdf/pdf-menu'
import DrawioMenu from './docmost/features/editor/components/drawio/drawio-menu'
import ExcalidrawMenu from './docmost/features/editor/components/excalidraw/excalidraw-menu-lazy'
import ColumnsMenu from './docmost/features/editor/components/columns/columns-menu'
import SearchAndReplaceDialog from './docmost/features/editor/components/search-and-replace/search-and-replace-dialog'
import { pageEditorAtom } from './docmost/features/editor/atoms/editor-atoms'
import { handlePaste, handleFileDrop } from './docmost/features/editor/components/common/editor-paste-handler'
import { ResearchInstructions } from './instructions'
import './docmost/features/editor/styles/index.css'

export type ResearchEditorHandle = { editor: Editor | null }
type Props = {
  id: string
  owner?: string
  value: JSONContent
  editable: boolean
  onChange: (value: JSONContent) => void
  hideToolbar?: boolean
  showFloatingMenus?: boolean
  onFocusEditor?: (editor: Editor) => void
  onReadyEditor?: (editor: Editor | null) => void
}
// Serve the pinned library's font files locally; no CDN is required for drawing.
;(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = new URL('/research-assets/', location.origin).href
const schema = getSchema([...mainExtensions, ResearchInstructions])
export function validateResearchDocument(value: JSONContent) {
  schema.nodeFromJSON(value).check()
  return value
}

// Keep upstream Yjs/ProseMirror behavior. A local Y.Doc is independently persisted
// through the platform adapter. No remote user/workspace or collaboration UI exists.
const EditorBody = forwardRef<ResearchEditorHandle, Props>(function EditorBody(
  {
    id,
    owner = 'readonly',
    value,
    editable,
    onChange,
    hideToolbar = false,
    showFloatingMenus = true,
    onFocusEditor,
    onReadyEditor,
  },
  ref,
) {
  const initial = useRef(value)
  const changed = useRef(onChange)
  changed.current = onChange
  const active = useRef(editable)
  active.current = editable
  const focusCb = useRef(onFocusEditor)
  focusCb.current = onFocusEditor
  const readyCb = useRef(onReadyEditor)
  readyCb.current = onReadyEditor
  const doc = useMemo(() => prosemirrorJSONToYDoc(schema, initial.current, 'default'), [id])
  const setEditor = useSetAtom(pageEditorAtom)
  const editor: Editor | null = useEditor(
    {
      extensions: [...mainExtensions, ResearchInstructions, Collaboration.configure({ document: doc })],
      // Upstream Table installs columnResizing only at construction when editable.
      // Install its full plugin set, then apply preview read-only before painting.
      editable: true,
      immediatelyRender: true,
      editorProps: {
        attributes: { 'aria-label': '节点正文', role: 'textbox', 'aria-multiline': 'true' },
        handlePaste: (_view, event) => (editor ? handlePaste(editor, event, id) : false),
        handleDrop: (_view, event, _slice, moved) => (!moved && editor ? handleFileDrop(editor, event, id) : false),
      },
      onBeforeCreate: ({ editor: instance }) => {
        ;(instance.storage as unknown as { pageId: string; researchOwner: string }).pageId = id
        ;(instance.storage as unknown as { researchOwner: string }).researchOwner = owner
      },
      onCreate: ({ editor: instance }) => {
        ;(instance.storage as unknown as { pageId: string; researchOwner: string }).pageId = id
        ;(instance.storage as unknown as { researchOwner: string }).researchOwner = owner
        setEditor(instance)
      },
      onFocus: ({ editor: instance }) => {
        focusCb.current?.(instance)
      },
      onUpdate: ({ editor: instance }) => {
        if (active.current && instance.isEditable) changed.current(instance.getJSON())
      },
    },
    [id, doc],
  )
  useImperativeHandle(ref, () => ({ editor }), [editor])
  useLayoutEffect(() => {
    editor?.setEditable(editable)
  }, [editor, editable])
  useEffect(() => {
    if (editor && !editor.isDestroyed) readyCb.current?.(editor)
    return () => {
      readyCb.current?.(null)
    }
  }, [editor])
  useEffect(() => {
    return () => {
      doc.destroy()
    }
  }, [doc])

  return (
    <div className="research-native-editor editor-container">
      {editable && !hideToolbar && <FixedToolbar editor={editor} templateMode={false} />}
      <EditorContent editor={editor} />
      {editor && <SearchAndReplaceDialog editor={editor} editable={editable} />}
      {editor && editable && showFloatingMenus && (
        <>
          <EditorBubbleMenu editor={editor} templateMode />
          <TableMenu editor={editor} />
          <TableHandlesLayer editor={editor} />
          <ImageMenu editor={editor} />
          <CalloutMenu editor={editor} />
          <VideoMenu editor={editor} />
          <PdfMenu editor={editor} />
          <DrawioMenu editor={editor} />
          <ExcalidrawMenu editor={editor} />
          <ColumnsMenu editor={editor} />
        </>
      )}
    </div>
  )
})

export const NativeResearchEditor = forwardRef<ResearchEditorHandle, Props>(function NativeResearchEditor(props, ref) {
  return (
    <Provider>
      <EditorBody {...props} ref={ref} />
    </Provider>
  )
})

/** Single shared sticky toolbar bound to whichever chapter editor is currently focused. */
export function ResearchSharedToolbar({
  editor,
  targetLabel,
  className = '',
}: {
  editor: Editor | null
  targetLabel?: string
  className?: string
}) {
  if (!editor) return null
  return (
    <div className={`research-shared-toolbar ${className}`}>
      <div className="research-shared-toolbar-inner">
        <FixedToolbar editor={editor} templateMode={false} />
      </div>
      {targetLabel && (
        <span className="research-shared-toolbar-target" title={targetLabel}>
          {targetLabel}
        </span>
      )}
    </div>
  )
}

// Business commands use the upstream document/selection and preserve its transactions.
export function researchBlockAction(editor: Editor | null, action: 'copy' | 'up' | 'down' | 'delete') {
  if (!editor?.isEditable) return
  const { state } = editor
  const { $from } = state.selection
  const from = $from.depth ? $from.before(1) : state.selection.from
  const node = state.doc.nodeAt(from)
  if (!node) return
  if (action === 'copy') {
    editor.chain().focus().insertContentAt(from + node.nodeSize, node.toJSON()).run()
    return
  }
  if (action === 'delete') {
    editor.chain().focus().deleteRange({ from, to: from + node.nodeSize }).run()
    return
  }
  let index = 0
  let offset = 0
  while (index < state.doc.childCount && offset < from) offset += state.doc.child(index++).nodeSize
  const neighbor = action === 'up' ? state.doc.maybeChild(index - 1) : state.doc.maybeChild(index + 1)
  if (!neighbor) return
  const destination = action === 'up' ? from - neighbor.nodeSize : from + neighbor.nodeSize
  const transaction = state.tr.delete(from, from + node.nodeSize).insert(destination, node)
  transaction.doc.check()
  editor.view.dispatch(transaction)
  editor.commands.focus()
}
