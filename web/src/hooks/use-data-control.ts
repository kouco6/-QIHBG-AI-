import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { actionToast } from "@capability-ui/action-toast"
import { platformApi, PlatformApiError, type PlatformAccount } from "@/lib/platform-api"
import {
  buildDemoSnapshot,
  commitDemoBatchOrTaskOperation,
  commitDemoHistoryRevision,
  commitDemoOutputReplace,
  commitDemoReviewCorrection,
  commitDemoTaskCreate,
  createDemoStore,
  loadRealSnapshot,
  nowShanghaiString,
  retryDemoExecutionFailed,
  runPreflight,
  type DataControlDemoStore,
  type DemoCommitResult,
} from "@/lib/data-control-api"
import { DEMO_DEFAULT_SAVED_VIEWS } from "@/lib/data-control-demo-data"
import type {
  DataControlAccountStatus,
  DataControlActionType,
  DataControlBusinessKind,
  DataControlCategory,
  DataControlMode,
  DataControlOutputPartition,
  DataControlPersonWorkload,
  DataControlPreflightResult,
  DataControlReviewDisposition,
  DataControlReviewStatus,
  DataControlRouteView,
  DataControlSavedView,
  DataControlSelectionScope,
  DataControlSnapshot,
  DataControlTaskStage,
  DataControlTaskTab,
  DataControlTopMode,
  DataControlUserPreferences,
} from "@/lib/data-control-types"

const HASH_PREFIX = "#management/data-control"

export function parseDataControlHash(hash: string): {
  view: DataControlRouteView
  itemId: string | null
} {
  const clean = hash.startsWith("#") ? hash.slice(1) : hash
  const [pathPart, queryPart] = clean.split("?")
  const params = new URLSearchParams(queryPart || "")
  const itemId = params.get("item")
  const sub = pathPart.replace(/^management\/data-control\/?/, "")
  if (sub === "tasks/research") return { view: "tasks-research", itemId }
  if (sub === "tasks/planning") return { view: "tasks-planning", itemId }
  if (sub === "reviews") return { view: "reviews", itemId }
  if (sub === "people" || sub.startsWith("people/")) return { view: "people", itemId }
  if (sub === "outputs") return { view: "outputs", itemId }
  if (sub === "trash") return { view: "trash", itemId }
  if (sub === "events") return { view: "events", itemId }
  if (sub === "executions") return { view: "executions", itemId }
  return { view: "tasks-all", itemId }
}

export function buildDataControlHash(view: DataControlRouteView, itemId?: string | null): string {
  const pathMap: Record<DataControlRouteView, string> = {
    "tasks-all": `${HASH_PREFIX}/tasks`,
    "tasks-research": `${HASH_PREFIX}/tasks/research`,
    "tasks-planning": `${HASH_PREFIX}/tasks/planning`,
    reviews: `${HASH_PREFIX}/reviews`,
    people: `${HASH_PREFIX}/people`,
    outputs: `${HASH_PREFIX}/outputs`,
    trash: `${HASH_PREFIX}/trash`,
    events: `${HASH_PREFIX}/events`,
    executions: `${HASH_PREFIX}/executions`,
  }
  const base = pathMap[view] || `${HASH_PREFIX}/tasks`
  return itemId ? `${base}?item=${encodeURIComponent(itemId)}` : base
}

export function getTopMode(view: DataControlRouteView): DataControlTopMode | null {
  if (view === "tasks-all" || view === "tasks-research" || view === "tasks-planning" || view === "reviews") {
    return "tasks"
  }
  if (view === "people") return "people"
  if (view === "outputs") return "outputs"
  return null
}

export function getTaskTab(view: DataControlRouteView): DataControlTaskTab {
  if (view === "tasks-research") return "research"
  if (view === "tasks-planning") return "planning"
  if (view === "reviews") return "reviews"
  return "all"
}

function prefsKey(accountId: string): string {
  return `qihbg_data_control_prefs_v1_${accountId}`
}

function loadPrefs(accountId: string): DataControlUserPreferences {
  try {
    const raw = window.localStorage.getItem(prefsKey(accountId))
    if (!raw) {
      return {
        hiddenColumns: {},
        savedViews: [...DEMO_DEFAULT_SAVED_VIEWS],
        pageSize: 20,
      }
    }
    const parsed = JSON.parse(raw) as Partial<DataControlUserPreferences>
    return {
      hiddenColumns: parsed.hiddenColumns && typeof parsed.hiddenColumns === "object" ? parsed.hiddenColumns : {},
      savedViews: Array.isArray(parsed.savedViews) ? parsed.savedViews : [...DEMO_DEFAULT_SAVED_VIEWS],
      pageSize: typeof parsed.pageSize === "number" && parsed.pageSize >= 10 ? parsed.pageSize : 20,
    }
  } catch {
    return {
      hiddenColumns: {},
      savedViews: [...DEMO_DEFAULT_SAVED_VIEWS],
      pageSize: 20,
    }
  }
}

function savePrefs(accountId: string, prefs: DataControlUserPreferences): void {
  try {
    // Only filter/column/view preferences — strictly no business text or content
    window.localStorage.setItem(prefsKey(accountId), JSON.stringify(prefs))
  } catch {
    // Ignore storage quota issues
  }
}

export interface UseDataControlOptions {
  readonly account: PlatformAccount
  readonly refreshAccount: () => Promise<void>
}

export function useDataControl({ account, refreshAccount }: UseDataControlOptions) {
  const initialRoute = parseDataControlHash(window.location.hash)
  const [mode, setMode] = useState<DataControlMode>("real")
  const [routeView, setRouteView] = useState<DataControlRouteView>(initialRoute.view)
  const [activeItemId, setActiveItemId] = useState<string | null>(initialRoute.itemId)

  const demoStoreRef = useRef<DataControlDemoStore>(createDemoStore())
  const [snapshot, setSnapshot] = useState<DataControlSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [permissionRevoked, setPermissionRevoked] = useState(false)
  const [notice, setNotice] = useState("")

  // Filters & query state
  const [query, setQuery] = useState("")
  const [fullText, setFullText] = useState(false)
  const [departments, setDepartments] = useState<string[]>([])
  const [accountStatuses, setAccountStatuses] = useState<DataControlAccountStatus[]>([])
  const [stages, setStages] = useState<DataControlTaskStage[]>([])
  const [overdueOnly, setOverdueOnly] = useState(false)
  const [peoplePendingOnly, setPeoplePendingOnly] = useState(false)
  const [outputPartition, setOutputPartition] = useState<DataControlOutputPartition>("formal")
  const [outputKindFilter, setOutputKindFilter] = useState<"all" | DataControlBusinessKind>("all")
  const [includeHistoryOutputs, setIncludeHistoryOutputs] = useState(false)

  // Admin-scoped preferences
  const [prefs, setPrefs] = useState<DataControlUserPreferences>(() => loadPrefs(account.id))

  // Cross-page selection state (automatically cleared on filter changes)
  const [selectionScope, setSelectionScope] = useState<DataControlSelectionScope>({
    mode: "explicit",
    selectedIds: [],
    totalMatching: 0,
  })

  // Abort & monotonic sequence fencing
  const abortRef = useRef<AbortController | null>(null)
  const loadSeqRef = useRef(0)

  const persistPrefs = useCallback(
    (updater: (prev: DataControlUserPreferences) => DataControlUserPreferences) => {
      setPrefs((prev) => {
        const next = updater(prev)
        savePrefs(account.id, next)
        return next
      })
    },
    [account.id]
  )

  const navigateView = useCallback((nextView: DataControlRouteView, itemId?: string | null) => {
    setRouteView(nextView)
    setActiveItemId(itemId ?? null)
    const nextHash = buildDataControlHash(nextView, itemId ?? null)
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, "", nextHash)
    }
  }, [])

  // Sync browser back/forward hash changes
  useEffect(() => {
    const onHashChange = () => {
      if (!window.location.hash.startsWith(HASH_PREFIX)) return
      const parsed = parseDataControlHash(window.location.hash)
      setRouteView(parsed.view)
      setActiveItemId(parsed.itemId)
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  // Ensure initial hash reflects module route cleanly
  useEffect(() => {
    if (!window.location.hash.startsWith(HASH_PREFIX)) {
      window.history.replaceState(null, "", buildDataControlHash(routeView, activeItemId))
    }
  }, [routeView, activeItemId])

  const load = useCallback(
    async (targetMode: DataControlMode = mode) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const seq = ++loadSeqRef.current
      setLoading(true)
      setError("")

      try {
        if (targetMode === "demo") {
          const data = buildDemoSnapshot(demoStoreRef.current)
          if (seq !== loadSeqRef.current) return
          setSnapshot(data)
          setPermissionRevoked(false)
          return
        }
        const data = await loadRealSnapshot(controller.signal)
        if (seq !== loadSeqRef.current) return
        setSnapshot(data)
        setPermissionRevoked(false)
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return
        if (seq !== loadSeqRef.current) return
        if (err instanceof PlatformApiError && (err.status === 401 || err.status === 403)) {
          // Immediately clear sensitive data and notify shell
          setSnapshot(null)
          setPermissionRevoked(true)
          setError(err.message || "管理员权限已失效或已退出登录，敏感页面数据已清除。")
          void refreshAccount()
          return
        }
        setError(err instanceof Error ? err.message : "加载数据管控信息失败，请重试。")
      } finally {
        if (seq === loadSeqRef.current) setLoading(false)
      }
    },
    [mode, refreshAccount]
  )

  useEffect(() => {
    void load(mode)
    return () => {
      abortRef.current?.abort()
    }
  }, [mode, load])

  const switchMode = useCallback((nextMode: DataControlMode) => {
    setMode(nextMode)
    setSelectionScope({ mode: "explicit", selectedIds: [], totalMatching: 0 })
    setActiveItemId(null)
    setNotice(
      nextMode === "demo"
        ? "已切换至隔离演示模式：使用纯合成数据，不读写任何真实业务库。"
        : "已切回真实服务模式：仅使用已验证的真实接口，未接通能力将明确提示并禁用。"
    )
  }, [])
  useEffect(() => {
    if (mode !== "real") return
    const refresh = () => { void load("real") }
    window.addEventListener("platform-business-invalidated", refresh)
    return () => window.removeEventListener("platform-business-invalidated", refresh)
  }, [mode, load])

  const resetDemo = useCallback(() => {
    demoStoreRef.current = createDemoStore()
    setSelectionScope({ mode: "explicit", selectedIds: [], totalMatching: 0 })
    setActiveItemId(null)
    setSnapshot(buildDemoSnapshot(demoStoreRef.current))
    setNotice("隔离演示数据已重置为初始状态。")
  }, [])

  const clearFilters = useCallback(() => {
    setQuery("")
    setFullText(false)
    setDepartments([])
    setAccountStatuses([])
    setStages([])
    setOverdueOnly(false)
    setPeoplePendingOnly(false)
    setSelectionScope({ mode: "explicit", selectedIds: [], totalMatching: 0 })
  }, [])

  // Clear cross-page selection whenever filter criteria change (never silently expand batch)
  const filterSignature = useMemo(
    () =>
      JSON.stringify([
        routeView,
        query,
        fullText,
        departments,
        accountStatuses,
        stages,
        overdueOnly,
        outputPartition,
        outputKindFilter,
        includeHistoryOutputs,
      ]),
    [
      routeView,
      query,
      fullText,
      departments,
      accountStatuses,
      stages,
      overdueOnly,
      outputPartition,
      outputKindFilter,
      includeHistoryOutputs,
    ]
  )

  useEffect(() => {
    setSelectionScope({ mode: "explicit", selectedIds: [], totalMatching: 0 })
  }, [filterSignature])

  const allDepartments = useMemo(() => {
    const set = new Set<string>()
    for (const o of snapshot?.owners ?? []) {
      if (o.department) set.add(o.department)
    }
    return [...set]
  }, [snapshot])

  const filteredTasks = useMemo(() => {
    const tasks = snapshot?.tasks ?? []
    const q = query.trim().toLowerCase()
    return tasks.filter((t) => {
      if (routeView === "tasks-research" && t.kind !== "research") return false
      if (routeView === "tasks-planning" && t.kind !== "planning") return false
      if (departments.length > 0 && !departments.includes(t.owner.department)) return false
      if (accountStatuses.length > 0 && !accountStatuses.includes(t.owner.accountStatus)) return false
      if (stages.length > 0 && !stages.includes(t.stage)) return false
      if (overdueOnly && t.overdueDays <= 0) return false
      if (q) {
        const baseMatch =
          t.title.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q) ||
          t.owner.name.toLowerCase().includes(q)
        const fullMatch =
          fullText &&
          (t.bodyExcerpt.toLowerCase().includes(q) ||
            (t.searchableText?.toLowerCase().includes(q) ?? false) ||
            t.minutesExcerpt.toLowerCase().includes(q))
        if (!baseMatch && !fullMatch) return false
      }
      return true
    })
  }, [snapshot, routeView, query, fullText, departments, accountStatuses, stages, overdueOnly])

  const filteredReviews = useMemo(() => {
    const reviews = snapshot?.reviews ?? []
    const q = query.trim().toLowerCase()
    return reviews.filter((r) => {
      if (departments.length > 0 && !departments.includes(r.owner.department)) return false
      if (accountStatuses.length > 0 && !accountStatuses.includes(r.owner.accountStatus)) return false
      if (q) {
        const baseMatch =
          r.taskTitle.toLowerCase().includes(q) ||
          r.id.toLowerCase().includes(q) ||
          r.owner.name.toLowerCase().includes(q)
        const fullMatch = fullText && r.minutesText.toLowerCase().includes(q)
        if (!baseMatch && !fullMatch) return false
      }
      return true
    })
  }, [snapshot, query, fullText, departments, accountStatuses])

  const filteredOutputs = useMemo(() => {
    const outputs = snapshot?.outputs ?? []
    const q = query.trim().toLowerCase()
    return outputs.filter((o) => {
      if (o.partition !== outputPartition) return false
      if (outputPartition === "formal" && !includeHistoryOutputs && o.validity !== "latest") return false
      if (outputKindFilter !== "all" && o.kind !== outputKindFilter) return false
      if (departments.length > 0 && !departments.includes(o.owner.department)) return false
      if (accountStatuses.length > 0 && !accountStatuses.includes(o.owner.accountStatus)) return false
      if (q) {
        const baseMatch =
          o.name.toLowerCase().includes(q) ||
          o.id.toLowerCase().includes(q) ||
          o.taskTitle.toLowerCase().includes(q) ||
          o.owner.name.toLowerCase().includes(q)
        const fullMatch =
          fullText &&
          (o.previewSummary.toLowerCase().includes(q) || (o.searchableText?.toLowerCase().includes(q) ?? false))
        if (!baseMatch && !fullMatch) return false
      }
      return true
    })
  }, [snapshot, outputPartition, includeHistoryOutputs, outputKindFilter, departments, accountStatuses, query, fullText])

  // P3 People Workload aggregation (strictly 5 minimal core metrics per person)
  const peopleWorkloads = useMemo<DataControlPersonWorkload[]>(() => {
    const owners = snapshot?.owners ?? []
    const tasks = snapshot?.tasks ?? []
    const reviews = snapshot?.reviews ?? []
    const q = query.trim().toLowerCase()

    return owners
      .map((owner) => {
        const personTasks = tasks.filter((t) => t.owner.accountId === owner.accountId)
        const personReviews = reviews.filter((r) => r.owner.accountId === owner.accountId)
        const activeResearchCount = personTasks.filter(
          (t) =>
            !t.unlinked && t.kind === "research" &&
            (t.stage === "researching" || t.stage === "internal_review" || t.stage === "final_review")
        ).length
        const activePlanningCount = personTasks.filter(
          (t) =>
            !t.unlinked && t.kind === "planning" &&
            (t.stage === "planning" || t.stage === "internal_review" || t.stage === "final_review")
        ).length
        const pendingReviewCount = new Set(personReviews.filter(r => r.status === "pending" && r.isCurrentEffective && personTasks.some(t => t.id === r.taskId && !["paused", "completed", "archived"].includes(t.stage))).map(r => r.taskId)).size
        const overdueCount = personTasks.filter((t) => t.overdueDays > 0).length
        return {
          owner,
          activeResearchCount,
          activePlanningCount,
          pendingReviewCount,
          overdueCount,
          tasks: personTasks,
          reviews: personReviews,
        }
      })
      .filter((row) => {
        if (departments.length > 0 && !departments.includes(row.owner.department)) return false
        if (accountStatuses.length > 0 && !accountStatuses.includes(row.owner.accountStatus)) return false
        if (
          peoplePendingOnly &&
          row.activeResearchCount + row.activePlanningCount + row.pendingReviewCount + row.overdueCount === 0
        ) {
          return false
        }
        if (q) {
          return (
            row.owner.name.toLowerCase().includes(q) ||
            row.owner.department.toLowerCase().includes(q) ||
            row.owner.login.toLowerCase().includes(q)
          )
        }
        return true
      })
  }, [snapshot, query, departments, accountStatuses, peoplePendingOnly])

  // Saved views management
  const saveCurrentView = useCallback(
    (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      const nextView: DataControlSavedView = {
        id: `sv-${Date.now()}`,
        name: trimmed,
        routeView,
        query,
        fullText,
        departments: [...departments],
        accountStatuses: [...accountStatuses],
        stages: [...stages],
        overdueOnly,
      }
      persistPrefs((prev) => ({ ...prev, savedViews: [nextView, ...prev.savedViews] }))
      setNotice(`已保存常用视图「${trimmed}」。`)
    },
    [routeView, query, fullText, departments, accountStatuses, stages, overdueOnly, persistPrefs]
  )

  const applySavedView = useCallback(
    (view: DataControlSavedView) => {
      navigateView(view.routeView)
      setQuery(view.query)
      setFullText(view.fullText)
      setDepartments([...view.departments])
      setAccountStatuses([...view.accountStatuses])
      setStages([...view.stages])
      setOverdueOnly(view.overdueOnly)
      setNotice(`已应用常用视图「${view.name}」。`)
    },
    [navigateView]
  )

  const deleteSavedView = useCallback(
    (id: string) => {
      persistPrefs((prev) => ({
        ...prev,
        savedViews: prev.savedViews.filter((v) => v.id !== id),
      }))
    },
    [persistPrefs]
  )

  const renameSavedView = useCallback(
    (id: string, nextName: string) => {
      const trimmed = nextName.trim()
      if (!trimmed) return
      persistPrefs((prev) => ({
        ...prev,
        savedViews: prev.savedViews.map((v) => (v.id === id ? { ...v, name: trimmed } : v)),
      }))
    },
    [persistPrefs]
  )

  const [tableView, setTableView] = useState<{ label: string; ids: string[]; columns: { id: string; title: string }[]; hidden: string[] } | null>(null)
  const captureTableView = useCallback((value: NonNullable<typeof tableView>) => {
    setTableView(previous => JSON.stringify(previous) === JSON.stringify(value) ? previous : value)
  }, [])
  const realRequestIds = useRef(new Map<string, string>())
  const realCommand = useCallback(async (path: string, payload: Record<string, unknown>): Promise<DemoCommitResult> => {
    const key = JSON.stringify([path, payload])
    const requestId = realRequestIds.current.get(key) ?? crypto.randomUUID()
    realRequestIds.current.set(key, requestId)
    try {
      const result = await platformApi<DemoCommitResult>(`/platform/v2/data-control/${path}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, requestId }),
      })
      realRequestIds.current.delete(key)
      setNotice(result.message)
      if (result.ok) actionToast.success(result.message || "操作已完成")
      else actionToast.error(result.message || "操作未完成")
      await load("real")
      return result
    } catch (reason) {
      if (reason instanceof PlatformApiError && (reason.status === 401 || reason.status === 403)) {
        setSnapshot(null); setPermissionRevoked(true); void refreshAccount()
      }
      const message = reason instanceof Error ? reason.message : "未能确认执行结果，请在执行记录核对原请求。"
      setNotice(message)
      actionToast.error(message)
      return { ok: false, message }
    }
  }, [load, refreshAccount])

  useEffect(() => {
    if (mode !== "real" || !snapshot?.executions.some(e => ["queued", "running", "unknown"].includes(e.status))) return
    const timer = window.setInterval(() => void load("real"), 2000)
    return () => window.clearInterval(timer)
  }, [mode, snapshot?.executions, load])

  // Preflight & commit wrappers
  const prepareOperation = useCallback(
    async (
      action: DataControlActionType,
      targetIds: readonly string[],
      extra?: Parameters<typeof runPreflight>[0]["extra"],
      signal?: AbortSignal
    ): Promise<DataControlPreflightResult> => {
      if (mode === "real") {
        const items = [...(snapshot?.tasks ?? []), ...(snapshot?.reviews ?? []), ...(snapshot?.outputs ?? []), ...(snapshot?.trash ?? [])]
        return platformApi<DataControlPreflightResult>("/platform/v2/data-control/operations/preflight", {
          method: "POST", signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, targets: targetIds.map(id => ({ id, concurrencyRevision: items.find(x => x.id === id)?.concurrencyRevision })), params: extra ?? {} }),
        })
      }
      return runPreflight({
        mode,
        store: demoStoreRef.current,
        action,
        targetIds,
        extra,
        signal,
      })
    },
    [mode, snapshot]
  )

  const refreshDemoState = useCallback(() => {
    if (mode === "demo") {
      setSnapshot(buildDemoSnapshot(demoStoreRef.current))
    }
  }, [mode])

  const commitTaskCreate = useCallback(
    async (payload: {
      title: string
      kind: DataControlBusinessKind
      category: DataControlCategory
      ownerId: string
      planDate: string
    }): Promise<DemoCommitResult> => {
      if (mode === "real") return realCommand("tasks", payload)
      const res = commitDemoTaskCreate(demoStoreRef.current, account.name, payload)
      if (res.ok) {
        refreshDemoState()
        setNotice(res.message)
      }
      return res
    },
    [mode, account.name, refreshDemoState, realCommand, snapshot]
  )

  const commitOperation = useCallback(
    async (payload: {
      requestId: string
      action: DataControlActionType
      preflight: DataControlPreflightResult
      reason: string
      recipientId?: string
      category?: DataControlCategory
      planDate?: string
    }): Promise<DemoCommitResult> => {
      if (mode === "real") return realCommand("operations", payload)
      const res = commitDemoBatchOrTaskOperation(demoStoreRef.current, account.name, payload)
      if (res.ok) {
        refreshDemoState()
        setSelectionScope({ mode: "explicit", selectedIds: [], totalMatching: 0 })
        setNotice(res.message)
      }
      return res
    },
    [mode, account.name, refreshDemoState, realCommand, snapshot]
  )

  const commitReviewCorrection = useCallback(
    async (payload: {
      reviewId: string
      scope: "history_only" | "live_override"
      newStatus: DataControlReviewStatus
      newDisposition: DataControlReviewDisposition | null
      contentChoice: "latest_edit" | "reviewed_material"
      minutesText: string
      reviewDate?: string
      attendees?: string
      reason: string
    }): Promise<DemoCommitResult> => {
      if (mode === "real") return realCommand(`reviews/${payload.reviewId}/correct`, { ...payload, concurrencyRevision: snapshot?.reviews.find(r => r.id === payload.reviewId)?.concurrencyRevision })
      const res = commitDemoReviewCorrection(demoStoreRef.current, account.name, payload)
      if (res.ok) {
        refreshDemoState()
        setNotice(res.message)
      }
      return res
    },
    [mode, account.name, refreshDemoState, realCommand, snapshot]
  )

  const commitHistoryRevision = useCallback(
    async (payload: {
      taskId: string
      versionId: string
      newText: string
      reason: string
      syncFormalOutput: boolean
    }): Promise<DemoCommitResult> => {
      if (mode === "real") {
        let content: unknown
        try { content = JSON.parse(payload.newText) } catch { return { ok: false, message: "请在原编辑器保存结构化历史内容，不能将摘要覆盖为完整原稿。" } }
        return realCommand(`versions/${encodeURIComponent(payload.versionId)}/revise`, { ...payload, content, concurrencyRevision: snapshot?.tasks.find(t => t.id === payload.taskId)?.concurrencyRevision })
      }
      const res = commitDemoHistoryRevision(demoStoreRef.current, account.name, payload)
      if (res.ok) {
        refreshDemoState()
        setNotice(res.message)
      }
      return res
    },
    [mode, account.name, refreshDemoState, realCommand, snapshot]
  )

  const commitOutputReplace = useCallback(
    async (payload: {
      file?: File
      outputId: string
      fileName: string
      note: string
      resubmitReview: boolean
    }): Promise<DemoCommitResult> => {
      if (mode === "real") {
        if (!payload.file) return { ok: false, message: "请选择要实际上传的文件。" }
        const file = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = () => reject(new Error("读取文件失败")); reader.readAsDataURL(payload.file!)
        })
        return realCommand(`outputs/${payload.outputId}/replace`, { ...payload, file: { name: payload.file.name, base64: file }, reason: payload.note, concurrencyRevision: snapshot?.outputs.find(o => o.id === payload.outputId)?.concurrencyRevision })
      }
      const res = commitDemoOutputReplace(demoStoreRef.current, account.name, payload)
      if (res.ok) {
        refreshDemoState()
        setNotice(res.message)
      }
      return res
    },
    [mode, account.name, refreshDemoState, realCommand, snapshot]
  )

  const cleanProcessExport = useCallback(
    async (outputId: string): Promise<DemoCommitResult> => {
      if (mode === "real") {
        const preflight = await prepareOperation("clean_process_export", [outputId])
        return realCommand("operations", { preflightId: preflight.preflightId, reason: "管理员清理过程文件" })
      }
      const target = demoStoreRef.current.outputs.find((o) => o.id === outputId && o.partition === "process")
      if (!target) return { ok: false, message: "仅过程导出与外部参考文件可单独清理。" }
      demoStoreRef.current.outputs = demoStoreRef.current.outputs.filter((o) => o.id !== outputId)
      demoStoreRef.current.events = [
        {
          id: `DEMO-EVT-${Date.now()}`,
          actorName: account.name,
          targetId: target.id,
          targetLabel: target.name,
          targetType: "output",
          action: "clean_process_export",
          actionLabel: "清理过程导出",
          scopeLabel: "单独清理非正式过程文件",
          reason: "管理员手动清理过程导出",
          occurredAt: nowShanghaiString(),
          result: "success",
          isMinimalPurgeReceipt: false,
        },
        ...demoStoreRef.current.events,
      ]
      refreshDemoState()
      setNotice(`已清理过程导出文件「${target.name}」。`)
      return { ok: true, message: "已清理过程导出文件。" }
    },
    [mode, account.name, refreshDemoState, realCommand, prepareOperation]
  )

  const retryExecution = useCallback(
    async (executionId: string): Promise<DemoCommitResult> => {
      if (mode === "real") return realCommand(`executions/${executionId}/retry`, {})
      const res = retryDemoExecutionFailed(demoStoreRef.current, account.name, executionId)
      if (res.ok) {
        refreshDemoState()
        setNotice(res.message)
      }
      return res
    },
    [mode, account.name, refreshDemoState, realCommand, prepareOperation]
  )

  const exportTableCsv = useCallback(
    (title: string, headers: readonly string[], rows: readonly (readonly string[])[]) => {
      if (mode === "real" && rows.length === 0) {
        setNotice("真实模式下暂无可导出的跨用户表格记录。")
        return
      }
      const csvEscape = (cell: string) => `"${String(cell ?? "").replace(/"/g, '""')}"`
      const lines = [
        `# 导出范围：${title} · 模式：${mode === "demo" ? "隔离演示（合成数据）" : "真实服务"} · 操作人：${account.name} · 生成时间：${nowShanghaiString()}`,
        headers.map(csvEscape).join(","),
        ...rows.map((r) => r.map(csvEscape).join(",")),
      ]
      const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `${title}-${mode === "demo" ? "隔离演示" : "真实导出"}.csv`
      a.click()
      URL.revokeObjectURL(url)
      setNotice(`已按当前筛选与显示列导出表格（共 ${rows.length} 条）。`)
      actionToast.success("表格已导出", `共导出 ${rows.length} 条记录`)
    },
    [mode, account.name]
  )

  const exportDemoPackage = useCallback(
    async (taskIds: readonly string[]): Promise<DemoCommitResult> => {
      if (mode === "real") return realCommand("exports/package", { taskIds })
      const selectedTasks = demoStoreRef.current.tasks.filter((t) => taskIds.includes(t.id))
      const now = nowShanghaiString()
      const execId = `DEMO-EXE-PKG-${Date.now()}`
      const execution = {
        id: execId,
        kind: "export_package" as const,
        title: `打包导出资料（${selectedTasks.length} 条任务 · 隔离演示合成包）`,
        targetSummary: selectedTasks.map((t) => t.title).slice(0, 2).join("、"),
        actorName: account.name,
        startedAt: now,
        updatedAt: now,
        status: "completed" as const,
        summaryText: "隔离演示合成清单已生成（真实完整资料包需后端组装）",
        itemResults: selectedTasks.map((t) => ({
          targetId: t.id,
          targetLabel: t.title,
          status: "success" as const,
          message: "已纳入合成正文、版本清单、评审及成果目录",
        })),
        canRetryFailed: false,
        canRecheckUnknown: false,
        downloadReady: true,
        packageScopeNote: `隔离演示合成包 · 操作人：${account.name} · 生成时间：${now} · 任务数：${selectedTasks.length}`,
      }
      demoStoreRef.current.executions = [execution, ...demoStoreRef.current.executions]
      refreshDemoState()
      const manifest = {
        scope: "ISOLATED_DEMO_SYNTHETIC_PACKAGE_ONLY",
        warning: "本文件为前端隔离演示合成清单，不包含真实业务正文或服务端打包文件。",
        actor: account.name,
        generatedAt: now,
        taskCount: selectedTasks.length,
        tasks: selectedTasks.map((t) => ({
          id: t.id,
          title: t.title,
          kind: t.kind,
          owner: t.owner.name,
          businessVersion: t.businessVersion,
          stage: t.stage,
          versions: t.versions.map((v) => v.businessVersion),
        })),
      }
      const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json;charset=utf-8;" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `数据管控资料包-隔离演示-${selectedTasks.length}项.json`
      a.click()
      URL.revokeObjectURL(url)
      setNotice(`已生成隔离演示合成资料包（${selectedTasks.length} 条任务），并记入执行记录。`)
      return { ok: true, message: "已生成隔离演示合成包。", execution }
    },
    [mode, account.name, refreshDemoState, realCommand]
  )

  const exportRealTable = useCallback(async (view: string, ids: readonly string[], columns: readonly { id: string; title: string }[]) => {
    if (!ids.length) { setNotice("当前查询范围内没有可导出的记录。"); return }
    return realCommand("exports/table", { view, rowIds: ids, columns })
  }, [realCommand])
  const runLegacyCleanup = useCallback((reason: string) => realCommand("legacy-12dim/purge", { reason }), [realCommand])

  return {
    runLegacyCleanup,
    exportRealTable,
    tableView,
    captureTableView,
    account,
    mode,
    switchMode,
    resetDemo,
    routeView,
    navigateView,
    activeItemId,
    setActiveItemId,
    snapshot,
    loading,
    error,
    permissionRevoked,
    notice,
    setNotice,
    load,
    // Filters
    query,
    setQuery,
    fullText,
    setFullText,
    departments,
    setDepartments,
    accountStatuses,
    setAccountStatuses,
    stages,
    setStages,
    overdueOnly,
    setOverdueOnly,
    peoplePendingOnly,
    setPeoplePendingOnly,
    outputPartition,
    setOutputPartition,
    outputKindFilter,
    setOutputKindFilter,
    includeHistoryOutputs,
    setIncludeHistoryOutputs,
    clearFilters,
    allDepartments,
    // Derived data
    filteredTasks,
    filteredReviews,
    filteredOutputs,
    peopleWorkloads,
    // Preferences & saved views
    prefs,
    persistPrefs,
    saveCurrentView,
    applySavedView,
    deleteSavedView,
    renameSavedView,
    // Cross-page selection
    selectionScope,
    setSelectionScope,
    // Operations
    prepareOperation,
    commitTaskCreate,
    commitOperation,
    commitReviewCorrection,
    commitHistoryRevision,
    commitOutputReplace,
    cleanProcessExport,
    retryExecution,
    exportTableCsv,
    exportDemoPackage,
  }
}

export type DataControlController = ReturnType<typeof useDataControl>
