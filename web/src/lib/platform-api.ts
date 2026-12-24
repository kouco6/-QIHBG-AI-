import { managementRequestPath, managementWorkbench } from "./data-control-workbench"

export type PlatformApiOptions = RequestInit & {
  retryOnNetworkError?: boolean
}

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  if (err.name === "AbortError") return false
  const msg = (err.message || "").toLowerCase()
  return err.name === "TypeError" || msg.includes("failed to fetch") || msg.includes("load failed") || msg.includes("networkerror")
}

export async function platformApi<T>(path: string, options?: PlatformApiOptions): Promise<T> {
  const target = managementRequestPath(path)
  const scope = target !== path ? managementWorkbench() : null
  path = target
  if (scope?.versionId) {
    const headers = new Headers(options?.headers)
    headers.set("X-Management-Reason", encodeURIComponent(scope.reason || "管理员修订历史内容"))
    options = { ...options, headers }
  }
  const { retryOnNetworkError, ...fetchOpts } = options || {}
  const method = (fetchOpts.method || "GET").toUpperCase()
  const allowRetry = retryOnNetworkError ?? (method === "GET" || method === "HEAD")
  let response: Response
  try {
    response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...fetchOpts })
  } catch (err) {
    if (allowRetry && isNetworkFetchError(err)) {
      await new Promise(resolve => setTimeout(resolve, 550))
      try {
        response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...fetchOpts })
      } catch (retryErr) {
        if (isNetworkFetchError(retryErr)) {
          throw new PlatformApiError("无法连接本地服务（服务可能正在重载或暂未启动），请稍候重试或刷新页面。", 0)
        }
        throw retryErr
      }
    } else if (isNetworkFetchError(err)) {
      throw new PlatformApiError("无法连接本地服务（服务可能正在重载或暂未启动），请稍候重试或刷新页面。", 0)
    } else {
      throw err
    }
  }
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new PlatformApiError(value?.message || value?.error || `请求失败（${response.status}）`, response.status)
  return value as T
}

export type Department = { id: string; name: string; parent_id: string; path?: string; incomplete?: boolean }
export type PersonnelProfile = { source?: 'dingtalk'; avatar?: string; title?: string; departments?: Department[]; department_ids?: string[]; synced?: number }
export type DirectoryMember = { userid: string; name: string; avatar: string; title: string; department_ids: string[]; departments: Department[]; account_id: string | null; member_id?: string; revision?: number; banned?: boolean; directory_missing?: boolean }
export type PersonnelDirectory = { enabled: boolean; synced: number | null; error: string; departments: Department[]; members: DirectoryMember[]; summary?: Record<string, number> | null }
export type PlatformAccount = { id: string; name: string; login: string; role: "admin" | "user"; tags: string[]; active: boolean; modules: string[]; must_change_password: boolean; profile?: PersonnelProfile; unregistered?: boolean; login_method?: 'password' | 'dingtalk'; created_at?: number | null; last_login_at?: number | null; deleted_at?: number | null; departed_at?: number | null; frozen_at?: number | null; departure_date?: string | null; directory_missing?: boolean; banned?: boolean; revision?: number; profile_error?: string }
export type PersonnelAction = 'enable' | 'disable' | 'leave' | 'return' | 'delete' | 'restore' | 'ban' | 'unban'
export type PersonnelTarget = { id: string; revision: number; person: PlatformAccount; eligible: boolean; error: string; preview?: PersonnelProfile & {name: string}; preview_error?: string; business?: {items: {label: string; count: number | null; states: Record<string, number>; error: string}[]; at: number; note: string} }
export type PersonnelOperation = { request_id: string; action: PersonnelAction; state: 'prepared' | 'running' | 'complete'; targets: PersonnelTarget[]; stopped: string; results: {id: string; name: string; login: string; status: 'success' | 'failed' | 'skipped'; message: string}[] }
export type PersonnelEvent = { id: number; actor_name: string; target: string; target_name: string; login: string; action: string; before: Record<string, unknown>; after: Record<string, unknown>; reason: string; created: number; result: string }
export class PlatformApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.name = "PlatformApiError"; this.status = status }
}


export type DirectoryJob = {
  id: string
  state: 'running' | 'complete' | 'failed' | 'review'
  phase: 'scope' | 'departments' | 'members' | 'details' | 'saving'
  startedAt: number
  finishedAt?: number
  departments: number
  members: number
  checked?: number
  required?: number
  summary?: PersonnelDirectory['summary']
  message?: string
}
