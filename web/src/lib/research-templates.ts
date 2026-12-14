import { generateHTML, generateJSON, type JSONContent } from '@tiptap/core'
import DOMPurify from 'dompurify'
import { htmlToMarkdown, markdownToHtml } from '@docmost/editor-ext'
import { mainExtensions } from '@research-docmost/features/editor/extensions/extensions'
import { ResearchInstructions, syncResearchInstructionSources } from '@capability-ui/research/instructions'
import { validateResearchDocument } from '@capability-ui/research/native-editor'
import { platformApi } from './platform-api'

export const RESEARCH_TEMPLATE_API = '/platform/v2/research-templates'
export type TemplateNode = { id: string; parent: string | null; position: number; title: string; content: JSONContent }
export type TemplateSummary = {
  id: string; name: string; description: string; enabled: boolean; isDefault: boolean; builtin: boolean; revision: number
  created: string; updated: string; actor: string; activeVersionId: string | null; activeVersion: string | null
  versionCount: number; nodeCount: number; hasDraft?: boolean; draftRevision?: number | null; draftUpdated?: string | null
}
export type TemplateVersionInfo = { id: string; version: string; note: string; nodeCount: number; created: string; actor: string }
export type TemplateEvent = { action: string; previousVersion: string | null; nextVersion: string | null; note: string; actor: string; created: string }
export type TemplateDetail = TemplateSummary & {
  versions: TemplateVersionInfo[]; events: TemplateEvent[]; activeNodes: TemplateNode[] | null
  draft: { revision: number; baseVersionId: string | null; updated: string; actor: string; nodes: TemplateNode[] } | null
}
export type TemplateCatalog = { items: TemplateSummary[]; canManage: boolean }

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
export const researchTemplateApi = {
  list: (selectable = false) => platformApi<TemplateCatalog>(RESEARCH_TEMPLATE_API + (selectable ? '?selectable=1' : '')),
  detail: (id: string) => platformApi<TemplateDetail>(`${RESEARCH_TEMPLATE_API}/${id}`),
  version: (id: string, versionId: string, signal?: AbortSignal) => platformApi<{ id: string; version: string; note: string; created: string; actor: string; nodes: TemplateNode[] }>(`${RESEARCH_TEMPLATE_API}/${id}/versions/${versionId}`, { signal }),
  create: (body: Record<string, unknown>) => platformApi<TemplateSummary>(RESEARCH_TEMPLATE_API, json('POST', body)),
  update: (id: string, body: Record<string, unknown>) => platformApi<TemplateSummary>(`${RESEARCH_TEMPLATE_API}/${id}`, json('PATCH', body)),
  remove: (id: string, revision: number) => platformApi<{ deleted: boolean }>(`${RESEARCH_TEMPLATE_API}/${id}`, json('DELETE', { revision })),
  draft: (id: string, body: Record<string, unknown>) => platformApi<TemplateDetail>(`${RESEARCH_TEMPLATE_API}/${id}/draft`, json('POST', body)),
  publish: (id: string, body: Record<string, unknown>) => platformApi<TemplateDetail>(`${RESEARCH_TEMPLATE_API}/${id}/publish`, json('POST', body)),
  apply: (id: string, body: Record<string, unknown>) => platformApi<TemplateDetail>(`${RESEARCH_TEMPLATE_API}/${id}/apply`, json('POST', body)),
  status: (id: string, body: Record<string, unknown>) => platformApi<TemplateDetail>(`${RESEARCH_TEMPLATE_API}/${id}/status`, json('POST', body)),
}

export const newTemplateId = () => crypto.randomUUID().replaceAll('-', '')
export const blankDoc = (): JSONContent => ({ type: 'doc', content: [{ type: 'paragraph' }] })
export function orderedNodes(nodes: TemplateNode[]): (TemplateNode & { depth: number })[] {
  const out: (TemplateNode & { depth: number })[] = [], seen = new Set<string>()
  const walk = (parent: string | null, depth: number) => {
    for (const node of nodes.filter(n => (n.parent || null) === parent).sort((a, b) => a.position - b.position)) {
      if (seen.has(node.id)) continue
      seen.add(node.id); out.push({ ...node, depth }); walk(node.id, depth + 1)
    }
  }
  walk(null, 0)
  for (const node of nodes) if (!seen.has(node.id)) out.push({ ...node, depth: 0 })
  return out
}
export function safeFileName(name: string) { return name.replace(/[\\/:*?"<>|]/g, '_') }
export function downloadText(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type })), a = document.createElement('a')
  a.href = url; a.download = safeFileName(name); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function exportResearchTemplateJson(meta: { name: string; description: string; version?: string | null }, nodes: TemplateNode[]) {
  downloadText(`${meta.name}${meta.version ? ' V' + meta.version : ''}.template.json`, JSON.stringify({ format: 'qihbg-research-template-v1', name: meta.name, description: meta.description, version: meta.version || null, nodes }, null, 2), 'application/json')
}
export function exportResearchTemplateMarkdown(meta: { name: string; version?: string | null }, nodes: TemplateNode[]) {
  const parts = orderedNodes(nodes).map(n => {
    const html = generateHTML(syncResearchInstructionSources(n.content), [...mainExtensions, ResearchInstructions])
    return `${'#'.repeat(Math.min(6, n.depth + 1))} ${n.title}\n\n${htmlToMarkdown(DOMPurify.sanitize(html))}`
  })
  downloadText(`${meta.name}${meta.version ? ' V' + meta.version : ''}.md`, parts.join('\n\n'), 'text/markdown;charset=utf-8')
}

export type ParsedImport = { name: string; description: string; nodes: TemplateNode[] }
function checked(nodes: TemplateNode[]): TemplateNode[] {
  if (!nodes.length || nodes.length > 500) throw Error('每个模版须包含1至500个章节。')
  const ids = new Set(nodes.map(n => n.id))
  if (ids.size !== nodes.length) throw Error('章节标识重复。')
  for (const node of nodes) {
    if (typeof node.title !== 'string' || !node.title.trim() || node.title.length > 160) throw Error('章节名称须为1至160字。')
    if (node.parent && !ids.has(node.parent)) node.parent = null
    try { validateResearchDocument(node.content) } catch { throw Error(`章节「${node.title}」包含不支持或无效的内容块，未导入。`) }
  }
  return nodes
}
export async function parseResearchTemplateImport(file: File): Promise<ParsedImport> {
  if (file.size > 8 * 1024 * 1024) throw Error('模版文件不得超过8MB。')
  const text = await file.text(), base = file.name.replace(/\.[^.]+$/, '')
  if (/\.json$/i.test(file.name)) {
    let value: { format?: string; name?: string; description?: string; nodes?: TemplateNode[] }
    try { value = JSON.parse(text) } catch { throw Error('JSON模版文件无法读取。') }
    if (!['qihbg-research-template-v1', 'qihbg-research-v1'].includes(value.format || '') || !Array.isArray(value.nodes)) throw Error('不是有效的调研模版JSON。')
    const nodes = value.nodes.map((n, i) => ({ id: String(n.id || newTemplateId()), parent: n.parent || null, position: typeof n.position === 'number' ? n.position : i, title: n.title, content: syncResearchInstructionSources(n.content) }))
    return { name: (value.name || base).slice(0, 120), description: (value.description || '').slice(0, 500), nodes: checked(nodes) }
  }
  if (!/\.(md|markdown)$/i.test(file.name)) throw Error('仅支持 JSON 或 Markdown 模版文件。')
  const sections: { level: number; title: string; body: string[] }[] = []
  let fence = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    const heading = fence ? null : line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) sections.push({ level: heading[1].length, title: heading[2].trim(), body: [] })
    else if (sections.length) sections[sections.length - 1].body.push(line)
    else if (line.trim()) sections.push({ level: 1, title: base, body: [line] })
  }
  if (!sections.length) sections.push({ level: 1, title: base, body: [] })
  const nodes: TemplateNode[] = [], stack: { level: number; id: string }[] = [], counters = new Map<string | null, number>()
  for (const section of sections) {
    while (stack.length && stack[stack.length - 1].level >= section.level) stack.pop()
    const parent = stack.length ? stack[stack.length - 1].id : null, id = newTemplateId(), position = counters.get(parent) || 0
    counters.set(parent, position + 1)
    const markdown = section.body.join('\n').trim()
    const html = markdown ? await markdownToHtml(markdown) : '<p></p>'
    nodes.push({ id, parent, position, title: section.title.slice(0, 160), content: generateJSON(DOMPurify.sanitize(html), [...mainExtensions, ResearchInstructions]) })
    stack.push({ level: section.level, id })
  }
  return { name: base.slice(0, 120), description: '', nodes: checked(nodes) }
}
