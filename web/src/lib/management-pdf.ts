import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"

type TextItem = { str: string; transform: number[]; width: number; height: number }
type Line = { text: string; size: number; y: number; page: number }
type Block = { kind: "h2" | "h3" | "p" | "li"; text: string; ordered?: boolean }
export type ReportPreview = { title: string; content: string; week?: string; month?: string }

const PAGE_LIMIT = 200
const CJK = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/
const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const pageNoise = /^(第\s*\d+\s*页(\s*[/／]\s*共?\s*\d+\s*页)?|\d+\s*[/／]\s*\d+|[-—–]\s*\d+\s*[-—–])$/

function lineText(parts: { x: number; width: number; str: string }[], size: number) {
  let text = ""
  let end = Number.NEGATIVE_INFINITY
  for (const part of parts) {
    if (text) {
      const last = text[text.length - 1], first = part.str[0]
      if (!CJK.test(last) && !CJK.test(first) && part.x - end > size * 0.28) text += " "
    }
    text += part.str
    end = part.x + part.width
  }
  return text.replace(/\s+/g, " ").trim()
}

function pageLines(items: TextItem[], page: number): Line[] {
  const buckets: { y: number; size: number; parts: { x: number; width: number; str: string }[] }[] = []
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue
    const x = item.transform[4], y = item.transform[5]
    const size = Math.abs(item.transform[3]) || item.height || 10
    const bucket = buckets.find(entry => Math.abs(entry.y - y) <= Math.max(1.5, size * 0.25))
    if (bucket) {
      bucket.parts.push({ x, width: item.width, str: item.str })
      bucket.size = Math.max(bucket.size, size)
    } else {
      buckets.push({ y, size, parts: [{ x, width: item.width, str: item.str }] })
    }
  }
  return buckets
    .sort((first, second) => second.y - first.y)
    .map(bucket => ({
      text: lineText(bucket.parts.sort((first, second) => first.x - second.x), bucket.size),
      size: bucket.size, y: bucket.y, page,
    }))
    .filter(line => line.text && !pageNoise.test(line.text))
}

function bodySize(lines: Line[]) {
  const counts = new Map<number, number>()
  for (const line of lines) {
    const key = Math.round(line.size * 2) / 2
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts.entries()].sort((first, second) =>
    second[1] - first[1] || first[0] - second[0])[0]?.[0] || 10
}

function toBlocks(lines: Line[], body: number) {
  const blocks: Block[] = []
  let paragraph = ""
  let previous: Line | null = null
  const flush = () => {
    if (paragraph.trim()) blocks.push({ kind: "p", text: paragraph.trim() })
    paragraph = ""
  }
  for (const line of lines) {
    const text = line.text
    const bullet = /^([•·●○◦▪▫‣–—-]|\d{1,2}[.、)]|[（(]\d{1,2}[)）])\s*/.exec(text)
    if (line.size >= body * 1.22) {
      flush()
      blocks.push({ kind: "h2", text })
    } else if (line.size >= body * 1.06) {
      flush()
      blocks.push({ kind: "h3", text })
    } else if (bullet) {
      flush()
      blocks.push({
        kind: "li", ordered: /^\d/.test(bullet[0]) || /^[（(]/.test(bullet[0]),
        text: text.slice(bullet[0].length).trim(),
      })
    } else {
      const continues = paragraph && previous && previous.page === line.page
        && previous.y - line.y <= body * 2.2 && !/[。！？!?；;：:]$/.test(paragraph)
      if (continues) paragraph += (CJK.test(paragraph.slice(-1)) || CJK.test(text[0]) ? "" : " ") + text
      else { flush(); paragraph = text }
    }
    previous = line
  }
  flush()
  return blocks
}

function toHtml(blocks: Block[]) {
  const output: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flushList = () => {
    if (!list) return
    const tag = list.ordered ? "ol" : "ul"
    output.push(`<${tag}>${list.items.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</${tag}>`)
    list = null
  }
  for (const block of blocks) {
    if (block.kind === "li") {
      const ordered = block.ordered === true
      if (list && list.ordered !== ordered) flushList()
      list = list || { ordered, items: [] }
      list.items.push(block.text)
      continue
    }
    flushList()
    output.push(`<${block.kind}>${escapeHtml(block.text)}</${block.kind}>`)
  }
  flushList()
  return output.join("")
}

function cycle(dataset: "weekly" | "monthly" | "others", source: string) {
  if (dataset !== "monthly") {
    const match = /(20\d{2})\D{0,4}(\d{1,2})\s*周/.exec(source)
    if (match && Number(match[2]) >= 1 && Number(match[2]) <= 53) {
      return { week: `${match[1]}-${Number(match[2])}周` }
    }
    return {}
  }
  const match = /(20\d{2})\D{0,4}(\d{1,2})\s*月/.exec(source)
  if (match && Number(match[2]) >= 1 && Number(match[2]) <= 12) {
    return { month: `${match[1]}-${String(Number(match[2])).padStart(2, "0")}` }
  }
  return {}
}

export async function readPdf(file: File, dataset: "weekly" | "monthly" | "others"): Promise<ReportPreview> {
  const pdfjs = await import("pdfjs-dist")
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const data = new Uint8Array(await file.arrayBuffer())
  const loading = pdfjs.getDocument({ data })
  let pdf
  try {
    pdf = await loading.promise
  } catch (reason) {
    await loading.destroy().catch(() => undefined)
    const name = reason instanceof Error ? reason.name : ""
    throw new Error(name === "PasswordException"
      ? "PDF 已加密，请先解除密码后再导入。"
      : "无法读取 PDF，请确认文件为有效的文字型 PDF。")
  }
  try {
    if (pdf.numPages > PAGE_LIMIT) throw new Error(`PDF 超过 ${PAGE_LIMIT} 页，请拆分后导入。`)
    const lines: Line[] = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const content = await page.getTextContent()
      lines.push(...pageLines(content.items as TextItem[], number))
      page.cleanup()
    }
    if (!lines.length) throw new Error("未提取到文字，扫描版 PDF 需先做 OCR。")
    const body = bodySize(lines)
    const blocks = toBlocks(lines, body)
    const heading = blocks.findIndex(block => block.kind === "h2" || block.kind === "h3")
    let title = ""
    if (heading >= 0 && /周报|月报|汇报|简报/.test(blocks[heading].text)) {
      title = blocks[heading].text.slice(0, 200)
      blocks.splice(heading, 1)
    }
    if (!title) title = (file.name.replace(/\.[^.]+$/, "").trim() || "PDF 导入").slice(0, 200)
    return { title, content: toHtml(blocks), ...cycle(dataset, `${file.name} ${title}`) }
  } finally {
    await loading.destroy().catch(() => undefined)
  }
}
