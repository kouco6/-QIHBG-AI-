import { useEffect, useRef, useState } from "react"
import { Button } from "@capability-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@capability-ui/dialog"
import { Input } from "@capability-ui/input"
import { BusyLabel, LoadingIndicator } from "@capability-ui/loading-indicator"
import type { DataControlController } from "@/hooks/use-data-control"
import type {
  DataControlActionType,
  DataControlBusinessKind,
  DataControlCategory,
  DataControlExecutionRecord,
  DataControlPreflightResult,
} from "@/lib/data-control-types"
import { ACCOUNT_STATUS_LABELS } from "./data-control-status"

export interface CreateTaskDialogProps {
  readonly open: boolean
  readonly controller: DataControlController
  readonly onClose: () => void
}

export function CreateTaskDialog({ open, controller: c, onClose }: CreateTaskDialogProps) {
  const [title, setTitle] = useState("")
  const [kind, setKind] = useState<DataControlBusinessKind>("planning")
  const [category, setCategory] = useState<DataControlCategory>("single")
  const [ownerId, setOwnerId] = useState("")
  const [planDate, setPlanDate] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  const eligibleOwners = (c.snapshot?.owners ?? []).filter(
    (o) => o.accountStatus === "active" && o.qualifiedKinds.includes(kind)
  )

  useEffect(() => {
    if (!open) return
    setTitle("")
    setPlanDate("")
    setError("")
    const first = eligibleOwners[0]?.accountId ?? ""
    setOwnerId(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind])

  const submit = async () => {
    if (submitting) return
    if (!title.trim()) {
      setError("请填写任务名称。")
      return
    }
    if (!ownerId) {
      setError("请选择正常在职且具备对应业务资格的负责人。")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const res = await c.commitTaskCreate({
        title: title.trim(),
        kind,
        category,
        ownerId,
        planDate,
      })
      if (!res.ok) {
        setError(res.message)
        return
      }
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !submitting) onClose() }}>
      <DialogContent className="dc-modal">
        <DialogHeader>
          <DialogTitle>代新建任务</DialogTitle>
          <DialogDescription>
            为指定在职人员新建调研或企划任务（不会自动启用停用、离职或已删除账号）。
          </DialogDescription>
        </DialogHeader>

        <div className="dc-modal-body">


          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">任务名称（必填）</span>
            <Input
              placeholder="例如：2027 夏季便携咖啡机新品企划"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">任务类型</span>
              <select
                className="dc-control"
                value={kind}
                onChange={(e) => setKind(e.target.value as DataControlBusinessKind)}
              >
                <option value="research">调研任务</option>
                <option value="planning">企划任务</option>
              </select>
            </label>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">业务分类</span>
              <select
                className="dc-control"
                value={category}
                onChange={(e) => setCategory(e.target.value as DataControlCategory)}
              >
                <option value="single">单品</option>
                <option value="system">系统</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">指定负责人（仅正常在职）</span>
              <select
                className="dc-control"
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
              >
                {eligibleOwners.length === 0 ? (
                  <option value="">暂无符合资格的在职账号</option>
                ) : (
                  eligibleOwners.map((o) => (
                    <option key={o.accountId} value={o.accountId}>
                      {o.name}（{o.department}）
                    </option>
                  ))
                )}
              </select>
            </label>

            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">完成预期（可选）</span>
              <Input type="date" value={planDate} onChange={(e) => setPlanDate(e.target.value)} />
            </label>
          </div>

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button disabled={submitting || c.loading} onClick={submit}>
            <BusyLabel busy={submitting} busyText="正在创建…">
              确认创建
            </BusyLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const ACTION_TITLES: Readonly<Partial<Record<DataControlActionType, string>>> = {
  edit_meta: "修改任务信息",
  submit_review: "提交内部评审",
  withdraw_review: "撤回内部待评审",
  reopen: "直接重启任务",
  adopt: "纳入统一任务",
  transfer: "转交任务",
  move_to_trash: "移入回收站",
  restore_from_trash: "整体恢复任务",
  purge_now: "立即彻底删除",
  pause: "暂停任务",
  resume: "恢复任务",
  archive: "归档任务",
  unarchive: "取消归档",
  change_category: "修改业务分类",
  change_plan_date: "修改完成预期",
}

const REASON_REQUIRED_ACTIONS = new Set<DataControlActionType>(["transfer", "move_to_trash", "purge_now", "reopen", "adopt"])

export interface AdminOperationDialogProps {
  readonly request: { readonly action: DataControlActionType; readonly targetIds: readonly string[] } | null
  readonly controller: DataControlController
  readonly onClose: () => void
  readonly onOpenExecution: (execution: DataControlExecutionRecord) => void
}

export function AdminOperationDialog({
  request,
  controller: c,
  onClose,
  onOpenExecution,
}: AdminOperationDialogProps) {
  const [recipientId, setRecipientId] = useState("")
  const [taskTitle, setTaskTitle] = useState("")
  const [category, setCategory] = useState<DataControlCategory>("single")
  const [planDate, setPlanDate] = useState("")
  const [reason, setReason] = useState("")
  const [preparing, setPreparing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [preflight, setPreflight] = useState<DataControlPreflightResult | null>(null)
  const [completedExec, setCompletedExec] = useState<DataControlExecutionRecord | null>(null)
  const [error, setError] = useState("")
  const requestIdRef = useRef("")
  const seqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const activeOwners = (c.snapshot?.owners ?? []).filter((o) => o.accountStatus === "active")

  useEffect(() => {
    if (!request) return
    requestIdRef.current = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `req-${Date.now()}`
    setTaskTitle(c.snapshot?.tasks.find(t => t.id === request.targetIds[0])?.title || "")
    setRecipientId(activeOwners[0]?.accountId ?? "")
    setCategory("single")
    setPlanDate("")
    setReason("")
    setCompletedExec(null)
    setError("")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request])

  useEffect(() => {
    if (!request || completedExec) return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    const seq = ++seqRef.current
    setPreparing(true)
    setPreflight(null)
    setError("")
    void c
      .prepareOperation(
        request.action,
        request.targetIds,
        {
          title: request.action === "edit_meta" ? taskTitle : undefined,
          recipientId: request.action === "transfer" ? recipientId : undefined,
          category: request.action === "change_category" ? category : undefined,
          planDate: request.action === "change_plan_date" ? planDate : undefined,
        },
        ac.signal
      )
      .then((res) => {
        if (seq !== seqRef.current) return
        setPreflight(res)
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return
        if (seq !== seqRef.current) return
        setError("预检失败，尚未改动任何数据，可点击重试或取消。")
      })
      .finally(() => {
        if (seq === seqRef.current) setPreparing(false)
      })
    return () => ac.abort()
  }, [request, recipientId, category, planDate, taskTitle, completedExec, c])

  if (!request) return null

  const title = `${request.targetIds.length > 1 ? "批量" : ""}${ACTION_TITLES[request.action] || "管理操作"}`
  const reasonRequired = REASON_REQUIRED_ACTIONS.has(request.action)
  const isDanger = request.action === "move_to_trash" || request.action === "purge_now"
  const eligibleCount = preflight ? preflight.targets.filter((t) => t.eligible).length : 0

  const handleConfirm = async () => {
    if (submitting || !preflight || !preflight.supported) return
    if (reasonRequired && !reason.trim()) {
      setError("请填写操作原因。")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const res = await c.commitOperation({
        requestId: requestIdRef.current,
        action: request.action,
        preflight,
        reason: reason.trim(),
        recipientId: request.action === "transfer" ? recipientId : undefined,
        category: request.action === "change_category" ? category : undefined,
        planDate: request.action === "change_plan_date" ? planDate : undefined,
      })
      if (!res.ok) {
        setError(res.message)
        return
      }
      if (res.execution) {
        setCompletedExec(res.execution)
      } else {
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !submitting) onClose() }}>
      <DialogContent className="dc-modal">
        <DialogHeader>
          <DialogTitle>{completedExec ? "处理结果" : title}</DialogTitle>
          <DialogDescription>
            {completedExec
              ? completedExec.summaryText
              : `已选中 ${request.targetIds.length} 项，提交前会逐项核对可执行状态与关联影响。`}
          </DialogDescription>
        </DialogHeader>

        <div className="dc-modal-body">
          {request.action === "edit_meta" && <label className="grid gap-1 text-sm">任务名称<Input value={taskTitle} onChange={e => setTaskTitle(e.target.value)} /></label>}
          {completedExec ? (
            <div className="dc-card-block p-0 overflow-hidden">
              {completedExec.itemResults.map((row) => (
                <div key={`${row.targetId}-${row.targetLabel}`} className="dc-carrier-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{row.targetLabel}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.message}</p>
                  </div>
                  <span
                    className={`dc-dot ${
                      row.status === "success" ? "is-success" : row.status === "failed" ? "is-danger" : "is-neutral"
                    }`}
                  >
                    <i aria-hidden="true" />
                    {row.status === "success" ? "成功" : row.status === "failed" ? "失败" : "已跳过"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <>
              {request.action === "transfer" && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">转交给哪位负责人（仅正常在职账号）</span>
                  <select
                    className="dc-control"
                    value={recipientId}
                    onChange={(e) => setRecipientId(e.target.value)}
                  >
                    {(c.snapshot?.owners ?? []).map((o) => (
                      <option key={o.accountId} value={o.accountId}>
                        {o.name}（{o.department} · {ACCOUNT_STATUS_LABELS[o.accountStatus]}）
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {request.action === "change_category" && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">调整为业务分类</span>
                  <select
                    className="dc-control"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as DataControlCategory)}
                  >
                    <option value="single">单品</option>
                    <option value="system">系统</option>
                  </select>
                </label>
              )}

              {request.action === "change_plan_date" && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">新的完成预期日期</span>
                  <Input type="date" value={planDate} onChange={(e) => setPlanDate(e.target.value)} />
                </label>
              )}

              {preparing ? (
                <LoadingIndicator
                  className="dc-card-muted py-5"
                  label="正在逐项核对可执行状态与影响范围…"
                  description="核对完成前不能提交，尚未改动任何数据；你可以随时取消。"
                />
              ) : preflight ? (
                <>
                  {!preflight.supported && (
                    <div className="dc-banner is-warning text-xs">{preflight.unsupportedReason}</div>
                  )}

                  {preflight.supported && preflight.impacts.length > 0 && (
                    <div className="dc-impact-box">
                      <strong className="block text-sm font-semibold">确认后会同步产生以下变化</strong>
                      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs">
                        {preflight.impacts.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="dc-card-block p-0 overflow-hidden">
                    {preflight.targets.map((t) => (
                      <div key={t.id} className="dc-carrier-row">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">{t.label}</p>
                          <p className={`mt-0.5 text-xs ${t.eligible ? "text-muted-foreground" : "text-destructive"}`}>
                            {t.eligible ? t.afterSummary : `不可处理：${t.reason}`}
                          </p>
                        </div>
                        <span className={`dc-dot ${t.eligible ? "is-success" : "is-neutral"}`}>
                          <i aria-hidden="true" />
                          {t.eligible ? "可执行" : "跳过"}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}

              {request.action !== "restore_from_trash" && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">
                    操作原因{reasonRequired ? "（必填）" : "（可选）"}
                  </span>
                  <textarea
                    className="dc-control min-h-16"
                    placeholder="请简要说明原因，将记入操作记录…"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              )}

              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          {completedExec ? (
            <>
              <Button variant="outline" onClick={onClose}>
                关闭
              </Button>
              <Button
                onClick={() => {
                  const targetExec = completedExec
                  onClose()
                  onOpenExecution(targetExec)
                }}
              >
                查看详细进度
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={submitting} onClick={onClose}>
                取消
              </Button>
              <Button
                variant={isDanger ? "destructive" : "default"}
                disabled={preparing || submitting || !preflight || !preflight.supported || eligibleCount === 0}
                onClick={handleConfirm}
              >
                <BusyLabel busy={submitting} busyText="正在执行…">
                  {request.action === "purge_now"
                    ? "确认立即彻删"
                    : request.action === "move_to_trash"
                      ? "确认移入回收站"
                      : "确认执行"}
                </BusyLabel>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface CapabilityGapDialogProps {
  readonly open: boolean
  readonly controller: DataControlController
  readonly onClose: () => void
}

export function CapabilityGapDialog({ open, controller: c, onClose }: CapabilityGapDialogProps) {
  const gaps = c.snapshot?.capabilities ?? []
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="dc-modal">
        <DialogHeader>
          <DialogTitle>服务端接口接通状态清单</DialogTitle>
          <DialogDescription>
            清晰区分当前已接通的真实接口与待后端批次实现的数据管控专用接口（不会用个人接口冒充管理员接口）。
          </DialogDescription>
        </DialogHeader>
        <div className="dc-modal-body">
          <div className="dc-card-block p-0 overflow-hidden">
            {gaps.map((g) => (
              <div key={g.key} className="dc-carrier-row">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{g.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{g.note}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{g.proposedEndpoint}</p>
                </div>
                <span className={`dc-dot ${g.status === "connected" ? "is-success" : "is-warning"}`}>
                  <i aria-hidden="true" />
                  {g.status === "connected" ? "已接通" : "待后端"}
                </span>
              </div>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
