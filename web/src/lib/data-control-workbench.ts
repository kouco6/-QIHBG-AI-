/** Explicit per-tab management context; it never changes the signed-in identity. */
export type ManagementWorkbench = { taskId: string; kind: "research" | "planning"; ownerName: string; returnHash: string; versionId?: string; reason?: string; syncFormalOutput?: boolean }
const KEY = "qihbg:data-control:workbench"

export function managementWorkbench(): ManagementWorkbench | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as ManagementWorkbench
    const prefix = value.kind === "research" ? "#planning/research/" : "#planning/center/"
    return location.hash.startsWith(prefix + value.taskId) || location.hash.startsWith('#planning/reviews') ? value : null
  } catch { return null }
}

export function openManagementWorkbench(task: { id: string; kind: "research" | "planning"; owner: { name: string } }, history?: Pick<ManagementWorkbench, "versionId" | "reason" | "syncFormalOutput">) {
  sessionStorage.setItem(KEY, JSON.stringify({ taskId: task.id, kind: task.kind, ownerName: task.owner.name, returnHash: location.hash, ...history }))
  location.hash = (task.kind === "research" ? "planning/research/" : "planning/center/") + task.id
}

export async function closeManagementWorkbench() {
  const scope = managementWorkbench()
  if (scope?.versionId && scope.syncFormalOutput) {
    const base = "/platform/v2/data-control"
    const response = await fetch(`${base}/workbench/${scope.taskId}?versionId=${encodeURIComponent(scope.versionId)}`, { credentials: "same-origin", cache: "no-store" })
    const value = await response.json()
    if (!response.ok) throw new Error(value.error || "读取历史修订失败")
    const saved = await fetch(`${base}/versions/${encodeURIComponent(scope.versionId)}/revise`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: crypto.randomUUID(), taskId: scope.taskId, versionId: scope.versionId, reason: scope.reason, syncFormalOutput: true, concurrencyRevision: value.concurrencyRevision, content: value.content }),
    })
    if (!saved.ok) { const error = await saved.json(); throw new Error(error.error || "提交成果同步失败，历史修改仍已保存") }
  }
  sessionStorage.removeItem(KEY)
  location.hash = scope?.returnHash || "#management/data-control/tasks"
}

export function managementRequestPath(path: string): string {
  const scope = managementWorkbench()
  if (!scope || !/^\/platform\/v2\/(research|planning-center|reviews)(\/|$)/.test(path)) return path
  return `/platform/v2/data-control/workbench/${scope.taskId}/proxy?path=${encodeURIComponent(path)}${scope.versionId ? `&versionId=${encodeURIComponent(scope.versionId)}` : ""}`
}
