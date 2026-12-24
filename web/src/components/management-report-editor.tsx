import { Button } from "@capability-ui/button"
import { ConfirmDialog } from "@capability-ui/confirm-dialog"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Extension } from "@tiptap/core"
import { EditorContent, useEditor, useEditorState } from "@tiptap/react"
import type { Node as PMNode } from "@tiptap/pm/model"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import StarterKit from "@tiptap/starter-kit"
import TextAlign from "@tiptap/extension-text-align"
import { AlignCenter, AlignLeft, Bold, FileDown, Heading2, Heading3, Heading4, Image, Italic, LayoutTemplate, List, ListOrdered, Maximize2, Minimize2, Redo2, Underline, Undo2 } from "lucide-react"
import { REPORT_PAGE_CSS } from "@/lib/management-report"
import { exportReportDocx, exportReportPng } from "@/lib/management-report-export"

type PreviousReport = { content: string; period: string; title?: string }

function normalizedText(value: string) {
  return value.replace(/\s+/g, "")
}

function unchangedDecorations(doc: PMNode, previous: string) {
  if (!previous) return DecorationSet.empty
  const parsed = new DOMParser().parseFromString(previous, "text/html")
  const texts = new Set<string>()
  parsed.querySelectorAll("p, li").forEach(node => {
    const text = normalizedText(node.textContent || "")
    if (text) texts.add(text)
  })
  if (!texts.size) return DecorationSet.empty
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return
    const text = normalizedText(node.textContent)
    if (text && texts.has(text)) decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: "report-unchanged" }))
  })
  return DecorationSet.create(doc, decorations)
}

const unchangedKey = new PluginKey<DecorationSet>("reportUnchanged")

const UnchangedHighlight = Extension.create<{ previous: string }>({
  name: "reportUnchanged",
  addOptions() { return { previous: "" } },
  addProseMirrorPlugins() {
    const extension = this
    const build = (doc: PMNode) => unchangedDecorations(doc, extension.options.previous)
    return [new Plugin<DecorationSet>({
      key: unchangedKey,
      state: {
        init: (_, state) => build(state.doc),
        apply: (tr, old, _oldState, newState) => {
          const previous = tr.getMeta(unchangedKey)
          if (typeof previous === "string") {
            extension.options.previous = previous
            return build(newState.doc)
          }
          return tr.docChanged ? build(newState.doc) : old
        },
      },
      props: { decorations: state => unchangedKey.getState(state) ?? DecorationSet.empty },
    })]
  },
})

type Props = {
  initialValue: string
  template: string
  title: string
  label: string
  previous?: PreviousReport | null
  disabled?: boolean
  showTemplateAction?: boolean
  showExport?: boolean
  onChange: (html: string) => void
  onError: (message: string) => void
}

export function ManagementReportEditor({ initialValue, template, title, label, previous, disabled,
  showTemplateAction = true, showExport = true, onChange, onError }: Props) {
  const [exporting, setExporting] = useState<"docx" | "png" | "">("")
  const rootRef = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const sync = () => setFullscreen(!!rootRef.current && document.fullscreenElement === rootRef.current)
    document.addEventListener("fullscreenchange", sync)
    sync()
    return () => {
      document.removeEventListener("fullscreenchange", sync)
      const active = document.fullscreenElement
      if (active && active.classList.contains("report-editor")) void document.exitFullscreen().catch(() => {})
    }
  }, [])
  async function toggleFullscreen() {
    const node = rootRef.current
    if (!node) return
    onError("")
    try {
      if (document.fullscreenElement === node) await document.exitFullscreen()
      else if (node.requestFullscreen) await node.requestFullscreen()
      else onError("当前浏览器不支持全屏模式。")
    } catch {
      onError("无法进入全屏模式，请检查浏览器权限。")
    }
  }
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3, 4] } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      UnchangedHighlight,
    ],
    content: initialValue,
    editable: !disabled,
    editorProps: { attributes: { class: "tiptap", "aria-label": label } },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  })
  const previousContent = previous?.content || ""
  useEffect(() => {
    if (!editor) return
    editor.view.dispatch(editor.state.tr.setMeta(unchangedKey, previousContent))
  }, [editor, previousContent])
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current?.isActive("bold") ?? false,
      italic: current?.isActive("italic") ?? false,
      underline: current?.isActive("underline") ?? false,
      bullet: current?.isActive("bulletList") ?? false,
      ordered: current?.isActive("orderedList") ?? false,
      h2: current?.isActive("heading", { level: 2 }) ?? false,
      h3: current?.isActive("heading", { level: 3 }) ?? false,
      h4: current?.isActive("heading", { level: 4 }) ?? false,
      left: current?.isActive({ textAlign: "left" }) ?? false,
      center: current?.isActive({ textAlign: "center" }) ?? false,
      undo: current?.can().undo() ?? false,
      redo: current?.can().redo() ?? false,
    }),
  })

  const [confirmApply, setConfirmApply] = useState(false)
  function applyTemplate() {
    if (!editor) return
    setConfirmApply(false)
    editor.commands.setContent(template)
    onChange(editor.getHTML())
  }

  async function runExport(kind: "docx" | "png") {
    if (!editor || exporting) return
    onError("")
    setExporting(kind)
    try {
      if (kind === "docx") await exportReportDocx(title, editor.getHTML())
      else await exportReportPng(title, editor.getHTML())
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "导出失败，请重试。")
    } finally {
      setExporting("")
    }
  }

  const tool = (labelText: string, pressed: boolean, action: () => void, icon: ReactNode) =>
    <Button variant="ghost" size="sm" type="button" className={`report-tool p-0${pressed ? " is-active" : ""}`} title={labelText} aria-label={labelText}
      aria-pressed={pressed} disabled={disabled || !editor} onMouseDown={event => event.preventDefault()} onClick={action}>{icon}</Button>

  return <div ref={rootRef} className={`report-editor${fullscreen ? " is-fullscreen" : ""}`}>
    <style>{REPORT_PAGE_CSS}</style>
    <ConfirmDialog open={confirmApply} onOpenChange={setConfirmApply} title="套用模板？"
      description="当前正文已有内容，套用模板会覆盖现有正文，是否继续？" confirmLabel="套用模板" onConfirm={applyTemplate} />
    <div className="report-editor-toolbar" role="toolbar" aria-label={label + "格式工具栏"}>
      {tool("加粗", active?.bold ?? false, () => editor?.chain().focus().toggleBold().run(), <Bold />)}
      {tool("斜体", active?.italic ?? false, () => editor?.chain().focus().toggleItalic().run(), <Italic />)}
      {tool("下划线", active?.underline ?? false, () => editor?.chain().focus().toggleUnderline().run(), <Underline />)}
      <span className="report-tool-divider" />
      {tool("二级标题", active?.h2 ?? false, () => editor?.chain().focus().toggleHeading({ level: 2 }).run(), <Heading2 />)}
      {tool("三级标题", active?.h3 ?? false, () => editor?.chain().focus().toggleHeading({ level: 3 }).run(), <Heading3 />)}
      {tool("四级标题", active?.h4 ?? false, () => editor?.chain().focus().toggleHeading({ level: 4 }).run(), <Heading4 />)}
      {tool("项目符号", active?.bullet ?? false, () => editor?.chain().focus().toggleBulletList().run(), <List />)}
      {tool("编号列表", active?.ordered ?? false, () => editor?.chain().focus().toggleOrderedList().run(), <ListOrdered />)}
      <span className="report-tool-divider" />
      {tool("左对齐", active?.left ?? false, () => editor?.chain().focus().setTextAlign("left").run(), <AlignLeft />)}
      {tool("居中", active?.center ?? false, () => editor?.chain().focus().setTextAlign("center").run(), <AlignCenter />)}
      <span className="report-tool-divider" />
      {tool("撤销", false, () => editor?.chain().focus().undo().run(), <Undo2 />)}
      {tool("重做", false, () => editor?.chain().focus().redo().run(), <Redo2 />)}
      <span className="report-tool-spacer" />
      {showTemplateAction && <Button variant="ghost" size="sm" type="button" className="report-action" disabled={disabled || !editor} onClick={async () => {
        if (!editor?.getText().trim()) return applyTemplate()
        if (document.fullscreenElement === rootRef.current) await document.exitFullscreen()
        setConfirmApply(true)
      }}><LayoutTemplate />套用模板</Button>}
      {showExport && <>
        <Button variant="ghost" size="sm" type="button" className="report-action" disabled={disabled || !editor || !!exporting} onClick={() => void runExport("docx")}>
          <FileDown />{exporting === "docx" ? "导出中…" : "导出 Word"}
        </Button>
        <Button variant="ghost" size="sm" type="button" className="report-action" disabled={disabled || !editor || !!exporting} onClick={() => void runExport("png")}>
          <Image />{exporting === "png" ? "生成中…" : "导出长图"}
        </Button>
      </>}
      <Button variant="ghost" size="sm" type="button" className="report-action" disabled={disabled || !editor} aria-pressed={fullscreen}
        title={fullscreen ? "退出全屏（Esc）" : "全屏编辑正文"} onClick={() => void toggleFullscreen()}>
        {fullscreen ? <Minimize2 /> : <Maximize2 />}{fullscreen ? "退出全屏" : "全屏"}
      </Button>
    </div>
    {previous?.period && <div className="report-unchanged-note" role="note">
      标色段落与 {previous.period}{previous.title ? `「${previous.title}」` : ""} 内容重合超过 50%，请按需更新。
    </div>}
    <div className="report-editor-scroll">
      <article className="report-page report-editor-paper">
        <h1>{title || "未命名汇报"}</h1>
        <EditorContent editor={editor} />
      </article>
    </div>
  </div>
}
