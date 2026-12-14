import { platformApi } from './platform-api'
import { downloadText } from './research-templates'

export const PLANNING_DIR_TEMPLATE_API = '/platform/v2/planning-directory-templates'

export type DirSectionTable = {
  headers: string[]
  rows: string[][]
}

export type DirSection = {
  id: string
  chapter: string
  code: string
  title: string
  enabled: boolean
  required: boolean
  pageEngine: 'frame' | 'fixed' | 'fixed-form' | 'dynamic'
  editorMode: 'slots' | 'rich' | 'table'
  layoutType: string
  defaultLayoutId: string
  guidance: string
  v4SlideRef?: string
  defaultTable?: DirSectionTable | null
  aiFieldSchema?: string[]
  researchKeywords?: string[]
}

export type DirTemplateSummary = {
  id: string
  name: string
  description: string
  enabled: boolean
  isDefault: boolean
  builtin: boolean
  presetKey: string
  revision: number
  created: string
  updated: string
  actor: string
  activeVersionId: string | null
  activeVersion: string | null
  versionCount: number
  sectionCount: number
  enabledCount: number
  chapterCount: number
  hasDraft?: boolean
  draftRevision?: number | null
  draftUpdated?: string | null
}

export type DirTemplateVersionInfo = {
  id: string
  version: string
  note: string
  sectionCount: number
  enabledCount: number
  chapterCount: number
  created: string
  actor: string
}

export type DirTemplateEvent = {
  action: string
  previousVersion: string | null
  nextVersion: string | null
  note: string
  actor: string
  created: string
}

export type DirTemplateDetail = DirTemplateSummary & {
  versions: DirTemplateVersionInfo[]
  events: DirTemplateEvent[]
  activeSections: DirSection[] | null
  draft: {
    revision: number
    baseVersionId: string | null
    updated: string
    actor: string
    sections: DirSection[]
  } | null
}

export type DirTemplateCatalog = {
  items: DirTemplateSummary[]
  canManage: boolean
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const planningDirTemplateApi = {
  list: (selectable = false) =>
    platformApi<DirTemplateCatalog>(PLANNING_DIR_TEMPLATE_API + (selectable ? '?selectable=1' : '')),
  detail: (id: string) => platformApi<DirTemplateDetail>(`${PLANNING_DIR_TEMPLATE_API}/${id}`),
  version: (id: string, versionId: string, signal?: AbortSignal) =>
    platformApi<{
      id: string
      version: string
      note: string
      sectionCount: number
      enabledCount: number
      chapterCount: number
      created: string
      actor: string
      sections: DirSection[]
    }>(`${PLANNING_DIR_TEMPLATE_API}/${id}/versions/${versionId}`, { signal }),
  create: (body: Record<string, unknown>) =>
    platformApi<DirTemplateSummary>(PLANNING_DIR_TEMPLATE_API, json('POST', body)),
  update: (id: string, body: Record<string, unknown>) =>
    platformApi<DirTemplateSummary>(`${PLANNING_DIR_TEMPLATE_API}/${id}`, json('PATCH', body)),
  remove: (id: string, revision: number) =>
    platformApi<{ deleted: boolean }>(`${PLANNING_DIR_TEMPLATE_API}/${id}`, json('DELETE', { revision })),
  draft: (id: string, body: Record<string, unknown>) =>
    platformApi<DirTemplateDetail>(`${PLANNING_DIR_TEMPLATE_API}/${id}/draft`, json('POST', body)),
  publish: (id: string, body: Record<string, unknown>) =>
    platformApi<DirTemplateDetail>(`${PLANNING_DIR_TEMPLATE_API}/${id}/publish`, json('POST', body)),
  apply: (id: string, body: Record<string, unknown>) =>
    platformApi<DirTemplateDetail>(`${PLANNING_DIR_TEMPLATE_API}/${id}/apply`, json('POST', body)),
  status: (id: string, body: Record<string, unknown>) =>
    platformApi<DirTemplateDetail>(`${PLANNING_DIR_TEMPLATE_API}/${id}/status`, json('POST', body)),
}

export const newDirSectionId = () => crypto.randomUUID().replaceAll('-', '')

export type ChapterGroup = {
  chapter: string
  sections: DirSection[]
}

export function groupSectionsByChapter(sections: DirSection[]): ChapterGroup[] {
  const order: string[] = []
  const map = new Map<string, DirSection[]>()
  for (const sec of sections) {
    const ch = sec.chapter || '未分组章节'
    if (!map.has(ch)) {
      order.push(ch)
      map.set(ch, [])
    }
    map.get(ch)!.push(sec)
  }
  return order.map(chapter => ({ chapter, sections: map.get(chapter)! }))
}

export function countSectionStats(sections: DirSection[]) {
  const chapters = new Set<string>()
  let enabled = 0
  for (const s of sections) {
    if (s.chapter) chapters.add(s.chapter)
    if (s.enabled) enabled += 1
  }
  return { total: sections.length, enabled, chapters: chapters.size }
}

export function isBuiltinSpecialSection(sec: DirSection): boolean {
  return (
    sec.pageEngine === 'frame' ||
    sec.pageEngine === 'fixed' ||
    sec.pageEngine === 'fixed-form' ||
    Boolean(sec.defaultTable && sec.defaultTable.headers.length > 0) ||
    ['cover', 'toc', 'ending', 'standards', 'manpower', 'resources', 'page-stats'].includes(sec.code)
  )
}

export function sectionRoleLabel(sec: DirSection): string {
  if (sec.code === 'cover' || sec.layoutType === 'cover') return '封面框架页'
  if (sec.code === 'toc' || sec.layoutType === 'toc') return '目录框架页'
  if (sec.code === 'ending' || sec.layoutType === 'ending') return '封底框架页'
  if (sec.layoutType === 'divider' || sec.code.startsWith('divider-')) return '章节过渡页'
  if (sec.pageEngine === 'fixed-form' || (sec.defaultTable && sec.defaultTable.headers.length > 0)) return '内置业务表'
  if (sec.editorMode === 'table' || sec.layoutType.startsWith('table')) return '表格页'
  if (sec.pageEngine === 'fixed') return '固定参考页'
  return '普通内容页'
}

export function exportPlanningDirTemplateJson(
  meta: { name: string; description: string; version?: string | null },
  sections: DirSection[],
) {
  downloadText(
    `${meta.name}${meta.version ? ' V' + meta.version : ''}.planning-directory.json`,
    JSON.stringify(
      {
        format: 'qihbg-planning-directory-template-v1',
        name: meta.name,
        description: meta.description,
        version: meta.version || null,
        sections,
      },
      null,
      2,
    ),
    'application/json',
  )
}

export type ParsedPlanningDirImport = {
  name: string
  description: string
  sections: DirSection[]
}

export async function parsePlanningDirTemplateImport(file: File): Promise<ParsedPlanningDirImport> {
  if (file.size > 4 * 1024 * 1024) throw Error('目录模版文件不得超过 4MB。')
  if (!/\.json$/i.test(file.name)) throw Error('仅支持 JSON 格式的企划目录模版文件。')
  const text = await file.text()
  const base = file.name.replace(/\.[^.]+$/, '')
  let value: { format?: string; name?: string; description?: string; sections?: unknown[] }
  try {
    value = JSON.parse(text)
  } catch {
    throw Error('JSON 模版文件无法解析，请检查文件格式。')
  }
  if (value.format !== 'qihbg-planning-directory-template-v1' || !Array.isArray(value.sections)) {
    throw Error('不是有效的企划目录模版 JSON（缺少格式标识或 sections 列表）。')
  }
  if (!value.sections.length || value.sections.length > 200) {
    throw Error('目录模版须包含 1 至 200 页。')
  }
  const sections: DirSection[] = value.sections.map((raw, idx) => {
    if (!raw || typeof raw !== 'object') throw Error(`第 ${idx + 1} 页数据结构无效。`)
    const item = raw as Record<string, unknown>
    const chapter = String(item.chapter || '').trim()
    const title = String(item.title || '').trim()
    if (!chapter || chapter.length > 80) throw Error(`第 ${idx + 1} 页缺少有效的所属章节。`)
    if (!title || title.length > 120) throw Error(`第 ${idx + 1} 页缺少有效的页面标题。`)
    const required = Boolean(item.required)
    return {
      id: String(item.id || newDirSectionId()),
      chapter,
      code: String(item.code || `custom-${idx + 1}`),
      title,
      enabled: required ? true : item.enabled !== false,
      required,
      pageEngine: (['frame', 'fixed', 'fixed-form', 'dynamic'].includes(String(item.pageEngine))
        ? String(item.pageEngine)
        : 'dynamic') as DirSection['pageEngine'],
      editorMode: (['slots', 'rich', 'table'].includes(String(item.editorMode))
        ? String(item.editorMode)
        : 'rich') as DirSection['editorMode'],
      layoutType: String(item.layoutType || 'hero-summary'),
      defaultLayoutId: String(item.defaultLayoutId || ''),
      guidance: String(item.guidance || '').slice(0, 2000),
      v4SlideRef: String(item.v4SlideRef || '').slice(0, 32),
      defaultTable: (item.defaultTable && typeof item.defaultTable === 'object'
        ? item.defaultTable
        : undefined) as DirSectionTable | undefined,
      aiFieldSchema: Array.isArray(item.aiFieldSchema)
        ? item.aiFieldSchema.map(String)
        : [],
      researchKeywords: Array.isArray(item.researchKeywords)
        ? item.researchKeywords.map(String)
        : [],
    }
  })
  return {
    name: String(value.name || base).trim().slice(0, 120) || '导入企划目录模版',
    description: String(value.description || '').trim().slice(0, 500),
    sections,
  }
}
