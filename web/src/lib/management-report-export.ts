import { REPORT_PAGE_CSS } from "./management-report"

const escapeXml = (value: string) => value.replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
}[char] as string))

const filename = (title: string, extension: string) => {
  const base = title.replace(/[\\/:*?"<>|\r\n]/g, "_").replace(/\s+/g, " ").trim().slice(0, 80)
  return `${base || "工作汇报"}.${extension}`
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name
  anchor.style.display = "none"
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

type Style = { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; link?: boolean }
type Run = Style & { text: string; break?: boolean }
type Block = {
  kind: "h2" | "h3" | "h4" | "p" | "li"
  runs: Run[]
  level: number
  ordered: boolean
  align?: string
}

function alignment(node: Element) {
  const declared = (node as HTMLElement).style.textAlign || node.getAttribute("align") || ""
  return ["left", "center", "right", "justify"].includes(declared) ? declared : undefined
}

function inlineRuns(node: Node, style: Style, output: Run[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.nodeValue || ""
    if (text) output.push({ text, ...style })
    return
  }
  if (!(node instanceof HTMLElement)) return
  const tag = node.tagName.toLowerCase()
  if (tag === "br") { output.push({ text: "", break: true, ...style }); return }
  if (["ul", "ol"].includes(tag)) return
  const next = { ...style }
  if (tag === "strong" || tag === "b") next.bold = true
  if (tag === "em" || tag === "i") next.italic = true
  if (tag === "u") next.underline = true
  if (tag === "s" || tag === "strike" || tag === "del") next.strike = true
  if (tag === "a") { next.underline = true; next.link = true }
  node.childNodes.forEach(child => inlineRuns(child, next, output))
}

function collect(node: Node, blocks: Block[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.nodeValue || "").trim()
    if (text) blocks.push({ kind: "p", runs: [{ text }], level: 0, ordered: false })
    return
  }
  if (!(node instanceof HTMLElement)) return
  const tag = node.tagName.toLowerCase()
  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
    const runs: Run[] = []
    node.childNodes.forEach(child => inlineRuns(child, {}, runs))
    if (runs.length) blocks.push({ kind: tag === "h4" ? "h4" : tag === "h3" ? "h3" : "h2", runs, level: 0, ordered: false, align: alignment(node) })
    return
  }
  if (tag === "p" || tag === "blockquote" || tag === "pre") {
    const runs: Run[] = []
    node.childNodes.forEach(child => inlineRuns(child, {}, runs))
    if (runs.length) blocks.push({ kind: "p", runs, level: 0, ordered: false, align: alignment(node) })
    return
  }
  if (tag === "ul" || tag === "ol") {
    const ordered = tag === "ol"
    let index = 0
    Array.from(node.children).filter(child => child.tagName.toLowerCase() === "li").forEach(item => {
      index += 1
      const runs: Run[] = [{ text: ordered ? `${index}. ` : "• " }]
      Array.from(item.childNodes).forEach(child => inlineRuns(child, {}, runs))
      if (runs.length > 1) blocks.push({ kind: "li", runs, level: 0, ordered })
      Array.from(item.children).filter(child => ["ul", "ol"].includes(child.tagName.toLowerCase()))
        .forEach(child => nested(child as HTMLElement, blocks, 1))
    })
    return
  }
  if (tag === "hr") {
    blocks.push({ kind: "p", runs: [{ text: "————————————————————" }], level: 0, ordered: false })
    return
  }
  node.childNodes.forEach(child => collect(child, blocks))
}

function nested(node: Element, blocks: Block[], level: number) {
  const ordered = node.tagName.toLowerCase() === "ol"
  let index = 0
  Array.from(node.children).filter(child => child.tagName.toLowerCase() === "li").forEach(item => {
    index += 1
    const runs: Run[] = [{ text: ordered ? `${index}. ` : "• " }]
    Array.from(item.childNodes).forEach(child => inlineRuns(child, {}, runs))
    if (runs.length > 1) blocks.push({ kind: "li", runs, level, ordered })
    Array.from(item.children).filter(child => ["ul", "ol"].includes(child.tagName.toLowerCase()))
      .forEach(child => nested(child as HTMLElement, blocks, level + 1))
  })
}

export async function exportReportDocx(title: string, html: string) {
  const { AlignmentType, Document, LineRuleType, Packer, Paragraph, TextRun, UnderlineType } = await import("docx")
  const body = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html").body.firstElementChild
  const blocks: Block[] = []
  body?.childNodes.forEach(node => collect(node, blocks))

  const song = { ascii: "宋体", eastAsia: "宋体", hAnsi: "宋体" }
  const hei = { ascii: "黑体", eastAsia: "黑体", hAnsi: "黑体" }
  const alignMap: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
    left: AlignmentType.LEFT, center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED,
  }
  const runsOf = (block: Block, size: number, font: { ascii: string; eastAsia: string; hAnsi: string }) =>
    block.runs.map(run => new TextRun({
      text: run.text,
      break: run.break ? 1 : undefined,
      bold: run.bold,
      italics: run.italic,
      strike: run.strike,
      underline: run.underline ? { type: UnderlineType.SINGLE } : undefined,
      color: run.link ? "1D4ED8" : undefined,
      size,
      font,
    }))

  const children = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 260 },
      children: [new TextRun({ text: title || "工作汇报", bold: true, size: 44, font: hei })],
    }),
    ...blocks.map(block => {
      if (block.kind === "h2") {
        return new Paragraph({
          keepNext: true,
          alignment: alignMap[block.align || ""],
          spacing: { before: 320, after: 140, line: 300, lineRule: LineRuleType.AUTO },
          children: runsOf(block, 28, hei).map(run => run),
        })
      }
      if (block.kind === "h3") {
        return new Paragraph({
          keepNext: true,
          alignment: alignMap[block.align || ""],
          spacing: { before: 240, after: 110, line: 300, lineRule: LineRuleType.AUTO },
          children: runsOf(block, 24, hei),
        })
      }
      if (block.kind === "h4") {
        return new Paragraph({
          keepNext: true,
          alignment: alignMap[block.align || ""],
          spacing: { before: 200, after: 90, line: 300, lineRule: LineRuleType.AUTO },
          children: runsOf(block, 22, hei),
        })
      }
      if (block.kind === "li") {
        return new Paragraph({
          indent: { left: 420 + block.level * 360, hanging: 220 },
          spacing: { after: 80, line: 340, lineRule: LineRuleType.AUTO },
          children: runsOf(block, 22, song),
        })
      }
      return new Paragraph({
        alignment: alignMap[block.align || ""],
        spacing: { after: 100, line: 360, lineRule: LineRuleType.AUTO },
        children: runsOf(block, 22, song),
      })
    }),
  ]

  const doc = new Document({
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1134, bottom: 1134, left: 1418, right: 1418 },
        },
      },
      children,
    }],
  })
  download(await Packer.toBlob(doc), filename(title, "docx"))
}

export async function exportReportPng(title: string, html: string) {
  const host = document.createElement("div")
  host.setAttribute("aria-hidden", "true")
  host.style.cssText = "position:fixed;right:100%;top:0;width:794px;z-index:-1;pointer-events:none"
  const article = document.createElement("article")
  article.className = "report-page"
  article.innerHTML = `<style>${REPORT_PAGE_CSS}</style><h1>${escapeXml(title || "工作汇报")}</h1>${html}`
  host.append(article)
  document.body.append(host)
  try {
    await (document.fonts?.ready ?? Promise.resolve())
    const height = Math.max(1, Math.ceil(article.getBoundingClientRect().height || article.scrollHeight))
    const scale = Math.min(2, 32000 / height)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="794" height="${height}" viewBox="0 0 794 ${height}">` +
      `<foreignObject x="0" y="0" width="100%" height="100%">${new XMLSerializer().serializeToString(article)}</foreignObject></svg>`
    const image = new Image()
    image.decoding = "async"
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(794 * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("当前浏览器无法生成图片。")
    context.fillStyle = getComputedStyle(article).backgroundColor
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.drawImage(image, 0, 0)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"))
    if (!blob) throw new Error("长图生成失败，请重试。")
    download(blob, filename(title, "png"))
  } finally {
    host.remove()
  }
}
