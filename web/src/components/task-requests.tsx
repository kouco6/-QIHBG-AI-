import { StatusBadge } from "@capability-ui/status-badge"
import { useCallback, useEffect, useState } from "react"
import { RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@capability-ui/dialog"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import { platformApi } from "@/lib/platform-api"
import { REVIEW_API, reviewPost } from "@/lib/reviews"
import { dateText } from "@/lib/task-progress"
import { ApprovalCenter } from "./approval-center"
import { HubPublishReview } from "./hub-publish-review"

type Request = {
  id: string
  name: string
  owner: string
  owner_label?: { name: string; status: string } | null
  task_kind: string
  reason: string
  status: string
  created: string
  decision: string | null
}

export function TaskApprovalWorkspace({ account }: { account: { role: string } }) {
  const admin = account.role === "admin"
  const [perm, setPerm] = useState<{ is_admin: boolean; can_review: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    platformApi<{ is_admin: boolean; can_review: boolean }>("/platform/hub/session")
      .then(value => { if (alive) setPerm(value) })
      .catch(() => { if (alive) setPerm({ is_admin: admin, can_review: admin }) })
    return () => { alive = false }
  }, [admin])
  const isAdmin = perm ? perm.is_admin : admin
  const canReview = perm ? perm.can_review : admin
  const [tab, setTab] = useState<"tasks" | "hub" | "demo">(admin ? "tasks" : "hub")
  const tabs: { id: "tasks" | "hub" | "demo"; label: string }[] = [
    ...(isAdmin ? [{ id: "tasks" as const, label: "任务重启审核" }] : []),
    ...(canReview ? [{ id: "hub" as const, label: "能力库发布审核" }] : []),
    ...(isAdmin ? [{ id: "demo" as const, label: "其他事项演示" }] : []),
  ]
  const active = tabs.some(item => item.id === tab) ? tab : tabs[0]?.id

  return (
    <section className="mx-auto flex w-full max-w-[1680px] min-w-0 flex-1 flex-col gap-5" aria-labelledby="approval-workspace-title">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
            <ShieldCheck className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 id="approval-workspace-title" className="text-2xl font-semibold tracking-tight text-foreground">
              审核中心
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground">统一处理任务重启审核、能力库发布申请等工作区审批事项。</p>
          </div>
        </div>
        {tabs.length ? (
          <div
            role="tablist"
            aria-label="审核工作区视图"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-muted/60 p-1"
          >
            {tabs.map(item => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active === item.id}
                onClick={() => setTab(item.id)}
                className={
                  "rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors " +
                  (active === item.id ? "bg-card text-primary shadow-xs ring-1 ring-border" : "text-muted-foreground hover:text-foreground")
                }
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      {!tabs.length ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">仅管理员或审核员可访问审核中心。</p>
      ) : active === "tasks" ? <TaskRequests /> : active === "hub" ? <HubPublishReview /> : <ApprovalCenter />}
    </section>
  )
}

function TaskRequests() {
  const [items, setItems] = useState<Request[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<{ row: Request; decision: string } | null>(null)
  const [note, setNote] = useState("")

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const r = await platformApi<{ items: Request[] }>(REVIEW_API + "/requests")
      setItems(r.items)
      setError("")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    queueMicrotask(() => void refresh().catch(e => setError(e.message)))
  }, [refresh])

  const pendingCount = items.filter(item => item.status === "pending").length

  const columns: DataColumn<Request>[] = [
    { id: "name", title: "任务", value: r => r.name, cell: r => <span className="font-medium text-foreground">{r.name}</span> },
    { id: "owner", title: "负责人", cell: r => <span className="inline-flex flex-wrap items-center gap-1.5"><span>{r.owner_label?.name || '历史负责人'}</span>{r.owner_label?.status && <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{r.owner_label.status}</span>}</span> },
    {
      id: "kind",
      title: "类型",
      cell: r => (
        <span className="inline-flex rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium text-foreground">
          {r.task_kind === "research" ? "调研" : "企划"}
        </span>
      ),
    },
    { id: "reason", title: "申请原因", cell: r => <p className="max-w-80 whitespace-pre-wrap break-words text-sm">{r.reason}</p> },
    { id: "time", title: "申请日期", cell: r => <span className="tabular-nums text-muted-foreground">{dateText(r.created)}</span> },
    { id: "status", title: "状态", cell: r => <StatusBadge domain="request" value={r.status} /> },
    {
      id: "actions",
      title: "审核",
      cell: r =>
        r.status === "pending" ? (
          <div className="flex gap-2">
            <Button
              disabled={busy}
              size="sm"
              onClick={() => {
                setSelected({ row: r, decision: "approved" })
                setNote("")
              }}
            >
              批准
            </Button>
            <Button
              disabled={busy}
              size="sm"
              variant="destructive"
              onClick={() => {
                setSelected({ row: r, decision: "rejected" })
                setNote("")
              }}
            >
              驳回
            </Button>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">{r.decision || "—"}</span>
        ),
    },
  ]

  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5" aria-label="任务重启审核">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">任务重启审核</h2>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">
              待处理 {pendingCount}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">批准后在原任务上开启下一主版本，历史正式成果保留。</p>
        </div>
        <Button variant="outline" disabled={loading || busy} onClick={() => void refresh().catch(e => setError(e.message))}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          刷新申请
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
          {error}
        </p>
      )}

      <DataTable rows={items} columns={columns} rowId={r => r.id} loading={loading} label="任务重启申请" empty="暂无任务重启申请" />

      <Dialog
        open={!!selected}
        onOpenChange={v => {
          if (!busy && !v) setSelected(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selected?.decision === "approved" ? "批准重新开启" : "驳回重新开启"}</DialogTitle>
            <DialogDescription>{selected?.row.name}</DialogDescription>
          </DialogHeader>
          <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm leading-6 whitespace-pre-wrap text-foreground">
            {selected?.row.reason}
          </p>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">
            审核说明（选填）
            <Input value={note} maxLength={2000} placeholder="输入补充说明…" onChange={e => setNote(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button disabled={busy} variant="outline" onClick={() => setSelected(null)}>
              取消
            </Button>
            <Button
              disabled={busy}
              variant={selected?.decision === "rejected" ? "destructive" : "default"}
              onClick={() => {
                if (!selected) return
                setBusy(true)
                void reviewPost("/requests/" + selected.row.id, { decision: selected.decision, note })
                  .then(async () => {
                    setSelected(null)
                    await refresh()
                    setError("")
                  })
                  .catch(e => setError(e.message))
                  .finally(() => setBusy(false))
              }}
            >
              确认
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
