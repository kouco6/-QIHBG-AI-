/** Explicit per-tab management context; it never changes the signed-in identity. */
export type ManagementWorkbench = { actorId: string; taskId: string; kind: "research" | "planning"; ownerName: string; returnHash: string; versionId?: string; reason?: string; syncFormalOutput?: boolean; reviewHash?: string }
const KEY = "qihbg:data-control:workbench"
let actorId: string | undefined
let active: ManagementWorkbench | null = null

// The browser changes its hash *before* the outgoing editor can finish saving.
// Only the shell can release the active scope after the leave guard succeeds.
export function managementWorkbench() { return active }

export function clearManagementWorkbench() {
  active = null
  try { sessionStorage.removeItem(KEY) } catch { /* Storage may be disabled. */ }
}

function editorHash(scope: ManagementWorkbench) {
  return (scope.kind === "research" ? "#planning/research/" : "#planning/center/") + scope.taskId
}

export function managementRoute(scope: ManagementWorkbench, hash: string) {
  const path = hash.split("?")[0]
  const editor = editorHash(scope)
  return path === editor || (scope.kind === "research" && path.startsWith(editor + "/")) ||
    (hash === scope.reviewHash && /^#planning\/reviews\/[a-f0-9]+$/.test(hash))
}

export function bindManagementAccount(id?: string) {
  actorId = id
  if (id && active?.actorId === id) return
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) || "null") as ManagementWorkbench | null
    if (id && stored?.actorId === id && managementRoute(stored, location.hash)) {
      active = stored
      return
    }
  } catch { /* Discard unreadable or obsolete sessions. */ }
  clearManagementWorkbench()
}

export function openManagementWorkbench(task: { id: string; kind: "research" | "planning"; owner: { name: string } }, history?: Pick<ManagementWorkbench, "versionId" | "reason" | "syncFormalOutput">) {
  if (!actorId) return
  const scope = { actorId, taskId: task.id, kind: task.kind, ownerName: task.owner.name, returnHash: location.hash, ...history }
  sessionStorage.setItem(KEY, JSON.stringify(scope))
  active = scope
  location.hash = editorHash(scope)
}

export function openTaskReview(taskId: string, reviewId: string) {
  const hash = "#planning/reviews/" + reviewId
  if (active?.taskId === taskId) {
    active.reviewHash = hash
    sessionStorage.setItem(KEY, JSON.stringify(active))
  }
  location.hash = hash
}

export async function syncManagementOutput(scope: ManagementWorkbench) {
  if (scope.versionId && scope.syncFormalOutput) {
    const base = "/platform/v2/data-control"
    const response = await fetch(`${base}/workbench/${scope.taskId}?versionId=${encodeURIComponent(scope.versionId)}`, { credentials: "same-origin", cache: "no-store" })
    const value = await response.json()
    if (!response.ok) throw new Error(value.error || "读取历史修订失败")
    if (active !== scope) return
    const saved = await fetch(`${base}/versions/${encodeURIComponent(scope.versionId)}/revise`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: crypto.randomUUID(), taskId: scope.taskId, versionId: scope.versionId, reason: scope.reason, syncFormalOutput: true, concurrencyRevision: value.concurrencyRevision, content: value.content }),
    })
    if (!saved.ok) { const error = await saved.json(); throw new Error(error.error || "提交成果同步失败，历史修改仍已保存") }
  }
}

export function managementRequestPath(path: string): string {
  const scope = managementWorkbench()
  if (!scope || !/^\/platform\/v2\/(research|planning-center|reviews)([/?]|$)/.test(path)) return path
  return `/platform/v2/data-control/workbench/${scope.taskId}/proxy?path=${encodeURIComponent(path)}${scope.versionId ? `&versionId=${encodeURIComponent(scope.versionId)}` : ""}`
}
