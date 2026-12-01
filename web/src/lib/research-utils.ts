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
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return typeof iso === 'string' ? iso : ''
  return dt.toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function formatShanghaiDateTime(iso: string): string {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso
  return dt.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay === 1) return '昨天'
  if (diffDay < 30) return `${diffDay}天前`
  return `${Math.floor(diffDay / 30)}个月前`
}

function shanghaiDayKey(dt: Date): string {
  return dt.toLocaleDateString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

function shanghaiMonthDay(dt: Date): string {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(dt)
  const m = parts.find(p => p.type === 'month')?.value || ''
  const d = parts.find(p => p.type === 'day')?.value || ''
  return `${m}月${d}日`
}

export function dateDividerInfo(iso: string): { key: string; label: string; isOlder: boolean } {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return { key: 'unknown', label: '更早记录', isOlder: true }
  const now = new Date()
  const todayKey = shanghaiDayKey(now)
  const yesterdayKey = shanghaiDayKey(new Date(now.getTime() - 86400000))
  const targetKey = shanghaiDayKey(dt)
  const md = shanghaiMonthDay(dt)
  if (targetKey === todayKey) return { key: targetKey, label: `今天 · ${md}`, isOlder: false }
  if (targetKey === yesterdayKey) return { key: targetKey, label: `昨天 · ${md}`, isOlder: false }
  const diffDays = Math.max(2, Math.round((now.getTime() - dt.getTime()) / 86400000))
  const prefix = diffDays <= 14 ? `${diffDays}天前 · ` : ''
  return { key: targetKey, label: `${prefix}${md}`, isOlder: true }
}

export function downloadBlob(name: string, body: string | Blob, type = 'application/json') {
  const blob = typeof body === 'string' ? new Blob([body], { type }) : body
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name.replace(/[\\/:*?"<>|]/g, '_')
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function statusKindOf(st: OutlineNodeStats | undefined): 'done' | 'partial' | 'empty' {
  if (!st) return 'empty'
  if (st.hasChildren) {
    if (st.total > 0 && st.filled === st.total) return 'done'
    return st.filled > 0 ? 'partial' : 'empty'
  }
  return st.ownFilled ? 'done' : 'empty'
}
