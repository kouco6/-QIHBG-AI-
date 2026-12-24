import { StatusBadge } from "@capability-ui/status-badge"
import { useCallback, useEffect, useState } from "react"
import { RefreshCw, ShieldCheck } from "lucide-react"
import { PageHeader } from "@capability-ui/page-header"
import { SegmentedControl } from "@capability-ui/segmented-control"
import { Button } from "@capability-ui/button"
import { BusyLabel } from "@capability-ui/loading-indicator"
import { actionToast } from "@capability-ui/action-toast"
import { Input } from "@capability-ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@capability-ui/dialog"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import { platformApi } from "@/lib/platform-api"
import { REVIEW_API, reviewPost } from "@/lib/reviews"
import { dateText } from "@/lib/task-progress"
import { ApprovalCenter } from "./approval-center"
import "./approval-center.css"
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
    <section className="capability-page approval-workspace" aria-labelledby="approval-workspace-title">
      <PageHeader
        titleId="approval-workspace-title"
        title="审核中心"
        icon={<ShieldCheck />}
        description={active === "demo" ? "演示数据，仅用于体验，不会提交真实审批。" : undefined}
        actions={
          <SegmentedControl
            label="审核工作区视图"
            value={active ?? ""}
            options={tabs.map(item => ({value:item.id, label:item.label}))}
            onChange={value => setTab(value as typeof tab)}
          />
        }
      />
      {!tabs.length ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">仅管理员或审核员可访问审核中心。</p>
      ) : active === "tasks" ? <TaskRequests /> : active === "hub" ? <HubPublishReview /> : <ApprovalCenter />}
    </section>
  )
}

function TaskRequests() {
  const [items, setItems] = useState<Request[]>([])
  const [loading, setLoading] = useState(true)
  const [readError, setReadError] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<{ row: Request; decision: string } | null>(null)
  const [note, setNote] = useState("")

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const r = await platformApi<{ items: Request[] }>(REVIEW_API + "/requests")
      setItems(r.items)
      setReadError("")
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "读取申请失败，请重试。")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    queueMicrotask(() => void refresh())
  }, [refresh])

  const pendingCount = items.filter(item => item.status === "pending").length

  const columns: DataColumn<Request>[] = [
    { id: "name", title: "任务", className: "min-w-44 max-w-64 whitespace-normal break-words", value: r => r.name, cell: r => <span className="font-medium text-foreground">{r.name}</span> },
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
    { id: "reason", title: "申请原因", className: "min-w-48", cell: r => <p className="max-w-80 whitespace-pre-wrap break-words text-sm">{r.reason}</p> },
    { id: "time", title: "申请日期", cell: r => <span className="tabular-nums text-muted-foreground">{dateText(r.created)}</span> },
    { id: "status", title: "状态", cell: r => <StatusBadge domain="request" value={r.status} /> },
    {
      id: "actions",
      title: "审核",
      hideable: false,
      cell: r =>
        r.status === "pending" ? (
          <div className="flex gap-2">
            <Button
              disabled={busy}
              size="sm"
              onClick={() => {
                setError("")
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
                setError("")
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
    <section className="approval-requests" aria-label="任务重启审核">
      {readError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm text-destructive">
          <span>申请列表读取失败，{readError}</span>
          <Button variant="outline" disabled={loading} onClick={() => void refresh()}>重试</Button>
        </div>
      )}
      {!readError && (
        <DataTable
          variant="library"
          rows={items}
          columns={columns}
          rowId={r => r.id}
          selectable={false}
          loading={loading}
          label="任务重启申请"
          empty="暂无任务重启申请"
          toolbar={<>
            <span role="status" className="rounded-md bg-primary/10 px-2 py-1 text-sm font-semibold tabular-nums text-primary">
              {loading ? "正在读取…" : "待处理 " + pendingCount}
            </span>
            <span className="text-xs text-muted-foreground">批准后在原任务上开启下一主版本，历史正式成果保留。</span>
            <Button className="ml-auto" variant="outline" disabled={loading || busy} onClick={() => void refresh()}>
              <RefreshCw className={loading ? "animate-spin" : ""} />
              刷新申请
            </Button>
          </>}
        />
      )}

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
                const isApproved = selected.decision === "approved"
                const taskName = selected.row.name
                void reviewPost("/requests/" + selected.row.id, { decision: selected.decision, note })
                  .then(async () => {
                    setSelected(null)
                    actionToast.success(isApproved ? "已批准重新开启" : "已驳回重新开启", taskName)
                    await refresh()
                  })
                  .catch(e => {
                    setError(e.message)
                    actionToast.error("审核处理失败", e.message)
                  })
                  .finally(() => setBusy(false))
              }}
            >
              <BusyLabel busy={busy} busyText="正在提交…">
                确认
              </BusyLabel>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
