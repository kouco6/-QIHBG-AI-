import { useState, type ReactNode } from "react"
import { EditorContent, useEditor, useEditorState } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import TextAlign from "@tiptap/extension-text-align"
import { AlignCenter, AlignLeft, Bold, FileDown, Heading2, Heading3, Image, Italic, LayoutTemplate, List, ListOrdered, Redo2, Underline, Undo2 } from "lucide-react"
import { REPORT_PAGE_CSS } from "@/lib/management-report"
import { exportReportDocx, exportReportPng } from "@/lib/management-report-export"

type Props = {
  initialValue: string
  template: string
  title: string
  label: string
  disabled?: boolean
  showTemplateAction?: boolean
  showExport?: boolean
  onChange: (html: string) => void
  onError: (message: string) => void
}

export function ManagementReportEditor({ initialValue, template, title, label, disabled,
  showTemplateAction = true, showExport = true, onChange, onError }: Props) {
  const [exporting, setExporting] = useState<"docx" | "png" | "">("")
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    content: initialValue,
    editable: !disabled,
    editorProps: { attributes: { class: "tiptap", "aria-label": label } },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  })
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
      left: current?.isActive({ textAlign: "left" }) ?? false,
      center: current?.isActive({ textAlign: "center" }) ?? false,
      undo: current?.can().undo() ?? false,
      redo: current?.can().redo() ?? false,
    }),
  })

  function applyTemplate() {
    if (!editor) return
    if (editor.getText().trim() && !window.confirm("当前正文已有内容，套用模板会覆盖现有正文，是否继续？")) return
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
    <button type="button" className={`report-tool${pressed ? " is-active" : ""}`} title={labelText} aria-label={labelText}
      aria-pressed={pressed} disabled={disabled || !editor} onMouseDown={event => event.preventDefault()} onClick={action}>{icon}</button>

  return <div className="report-editor">
    <style>{REPORT_PAGE_CSS}</style>
    <div className="report-editor-toolbar" role="toolbar" aria-label={label + "格式工具栏"}>
      {tool("加粗", active?.bold ?? false, () => editor?.chain().focus().toggleBold().run(), <Bold />)}
      {tool("斜体", active?.italic ?? false, () => editor?.chain().focus().toggleItalic().run(), <Italic />)}
      {tool("下划线", active?.underline ?? false, () => editor?.chain().focus().toggleUnderline().run(), <Underline />)}
      <span className="report-tool-divider" />
      {tool("二级标题", active?.h2 ?? false, () => editor?.chain().focus().toggleHeading({ level: 2 }).run(), <Heading2 />)}
      {tool("三级标题", active?.h3 ?? false, () => editor?.chain().focus().toggleHeading({ level: 3 }).run(), <Heading3 />)}
      {tool("项目符号", active?.bullet ?? false, () => editor?.chain().focus().toggleBulletList().run(), <List />)}
      {tool("编号列表", active?.ordered ?? false, () => editor?.chain().focus().toggleOrderedList().run(), <ListOrdered />)}
      <span className="report-tool-divider" />
      {tool("左对齐", active?.left ?? false, () => editor?.chain().focus().setTextAlign("left").run(), <AlignLeft />)}
      {tool("居中", active?.center ?? false, () => editor?.chain().focus().setTextAlign("center").run(), <AlignCenter />)}
      <span className="report-tool-divider" />
      {tool("撤销", false, () => editor?.chain().focus().undo().run(), <Undo2 />)}
      {tool("重做", false, () => editor?.chain().focus().redo().run(), <Redo2 />)}
      <span className="report-tool-spacer" />
      {showTemplateAction && <button type="button" className="report-action" disabled={disabled || !editor} onClick={applyTemplate}><LayoutTemplate />套用模板</button>}
      {showExport && <>
        <button type="button" className="report-action" disabled={disabled || !editor || !!exporting} onClick={() => void runExport("docx")}>
          <FileDown />{exporting === "docx" ? "导出中…" : "导出 Word"}
        </button>
        <button type="button" className="report-action" disabled={disabled || !editor || !!exporting} onClick={() => void runExport("png")}>
          <Image />{exporting === "png" ? "生成中…" : "导出长图"}
        </button>
      </>}
    </div>
    <div className="report-editor-scroll">
      <article className="report-page report-editor-paper">
        <h1>{title || "未命名汇报"}</h1>
        <EditorContent editor={editor} />
      </article>
    </div>
  </div>
}
