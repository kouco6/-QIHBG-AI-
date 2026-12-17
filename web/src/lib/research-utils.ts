import { formatClock, formatListDate, formatMonthDayTime } from '@/lib/format-time'
import type { JSONContent } from '@tiptap/core'
import type { OutlineNodeStats } from '@capability-ui/research/outline-utils'
import { platformApi, PlatformApiError } from '@/lib/platform-api'
import type { ResearchProjectSummary } from '@/components/research-project-library'

export const RESEARCH_API = '/platform/v2/research'

export const researchPost = <T,>(path: string, body: unknown) =>
  platformApi<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

export type ResearchNode = {
  id: string
  project: string
  parent: string | null
  position: number
  title: string
  content: JSONContent
  revision: number
  updated: string
  requirements?: string
}

export type ResearchProject = ResearchProjectSummary & {
  nodes: ResearchNode[]
  selectedNodeId?: string
  template_id?: string
  template_version?: string
  template_name?: string
}

export type NodeSaveState = {
  id: string
  name: string
  status: string
  error: string
  recovery: boolean
  offline: boolean
  conflict: boolean
  lastSavedAt?: string
}

export type LiveDraftPatch = { title?: string; content?: JSONContent }

export function isTransientNetworkError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (e instanceof PlatformApiError) {
    return e.status === 408 || e.status === 429 || e.status >= 500
  }
  return true
}

export function formatShanghaiClock(iso?: string | number | null): string {
  if (!iso) return ''
  // 旧调用方传入的数字固定为毫秒。
  return formatClock(new Date(iso), typeof iso === 'string' ? iso : '')
}

export function formatShanghaiDateTime(iso: string): string {
  return iso ? formatMonthDayTime(new Date(iso), iso) : ''
}

export { formatRelativeTime } from '@/lib/format-time'
export { downloadBlob } from '@/lib/download'

export function dateDividerInfo(iso: string): { key: string; label: string; isOlder: boolean } {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return { key: 'unknown', label: '更早记录', isOlder: true }
  const now = new Date()
  const todayKey = formatListDate(now)
  const yesterdayKey = formatListDate(new Date(now.getTime() - 86400000))
  const targetKey = formatListDate(dt)
  const [, month, day] = targetKey.split('/')
  const md = `${Number(month)}月${Number(day)}日`
  if (targetKey === todayKey) return { key: targetKey, label: `今天 · ${md}`, isOlder: false }
  if (targetKey === yesterdayKey) return { key: targetKey, label: `昨天 · ${md}`, isOlder: false }
  const diffDays = Math.max(2, Math.round((now.getTime() - dt.getTime()) / 86400000))
  const prefix = diffDays <= 14 ? `${diffDays}天前 · ` : ''
  return { key: targetKey, label: `${prefix}${md}`, isOlder: true }
}

export function statusKindOf(st: OutlineNodeStats | undefined): 'done' | 'partial' | 'empty' {
  if (!st) return 'empty'
  if (st.hasChildren) {
    if (st.total > 0 && st.filled === st.total) return 'done'
    return st.filled > 0 ? 'partial' : 'empty'
  }
  return st.ownFilled ? 'done' : 'empty'
}
