import { useMemo, useState } from "react"
import { RefreshCw, Search } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import type { DataControlController } from "@/hooks/use-data-control"
import type { DataControlAuditEvent, DataControlExecutionRecord } from "@/lib/data-control-types"
import { ExecutionStatusDot } from "./data-control-status"

export interface DataControlEventsListProps {
  readonly controller: DataControlController
}

export function DataControlEventsList({ controller: c }: DataControlEventsListProps) {
  const [search, setSearch] = useState("")
  const [resultFilter, setResultFilter] = useState<"all" | "success" | "partial" | "failed">("all")

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (c.snapshot?.events ?? []).filter((e) => {
      if (resultFilter !== "all" && e.result !== resultFilter) return false
      if (!q) return true
      return (
        e.actorName.toLowerCase().includes(q) ||
        e.targetLabel.toLowerCase().includes(q) ||
        e.actionLabel.toLowerCase().includes(q) ||
        e.reason.toLowerCase().includes(q)
      )
    })
  }, [c.snapshot?.events, search, resultFilter])

  return (
    <div className="dc-table-shell">
      <div className="dc-subbar">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <strong className="text-sm font-semibold text-foreground">操作记录</strong>
          <span>· 记录所有管理查看、修改、转交、回收与彻删动作；彻底删除后仅留不含原内容的最小记录</span>
        </div>
      </div>

      <div className="dc-toolbar">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
          <Input
            className="h-8 pl-8"
            type="search"
            aria-label="搜索操作人、对象、动作或原因"
            placeholder="搜索操作人、对象、动作或原因…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="dc-mode-switcher" role="group" aria-label="按结果筛选">
          {(
            [
              { id: "all", label: "全部" },
              { id: "success", label: "成功" },
              { id: "partial", label: "部分成功" },
              { id: "failed", label: "失败" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className="dc-mode-btn"
              aria-pressed={resultFilter === item.id}
              onClick={() => setResultFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2.5 p-4">
        {rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {c.mode === "real"
              ? "真实服务模式下数据管控操作记录接口尚未接通。可切换「隔离演示」查看示例。"
              : "暂无符合条件的操作记录。"}
          </p>
        ) : (
          rows.map((evt: DataControlAuditEvent) => (
            <details key={evt.id} className="dc-card-block p-0">
              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-medium">{evt.actionLabel}</strong>
                  <span className="text-muted-foreground">·</span>
                  <span>{evt.targetLabel}</span>
                  <span className="dc-kind-tag is-unlinked">{evt.scopeLabel}</span>
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground dc-tabular">
                  <span>操作人：{evt.actorName}</span>
                  <span>{evt.occurredAt}</span>
                  <span
                    className={`dc-dot ${
                      evt.result === "success" ? "is-success" : evt.result === "partial" ? "is-warning" : "is-danger"
                    }`}
                  >
                    <i aria-hidden="true" />
                    {evt.result === "success" ? "成功" : evt.result === "partial" ? "部分成功" : "失败"}
                  </span>
                </div>
              </summary>
              <div className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
                <p>原因：{evt.reason || "—"}</p>
                {evt.isMinimalPurgeReceipt ? (
                  <p className="mt-1">
                    已彻底删除，仅保留对象标识（{evt.targetId}）与清理数量（{evt.cleanedCount ?? 1} 项），不保留原正文、标题或附件。
                  </p>
                ) : (
                  <>
                    {evt.beforeSummary && <p className="mt-1">修改前：{evt.beforeSummary}</p>}
                    {evt.afterSummary && <p className="mt-1">修改后：{evt.afterSummary}</p>}
                  </>
                )}
              </div>
            </details>
          ))
        )}
      </div>
    </div>
  )
}

export interface DataControlExecutionsListProps {
  readonly controller: DataControlController
  readonly onOpenExecution: (execution: DataControlExecutionRecord) => void
}

export function DataControlExecutionsList({
  controller: c,
  onOpenExecution,
}: DataControlExecutionsListProps) {
  const rows = [...(c.snapshot?.executions ?? [])]

  const columns = useMemo<DataColumn<DataControlExecutionRecord>[]>(
    () => [
      {
        id: "title",
        title: "执行事项",
        hideable: false,
        value: (r) => r.title,
        cell: (r) => (
          <button
            type="button"
            className="text-left font-medium hover:text-primary"
            onClick={() => onOpenExecution(r)}
          >
            {r.title}
          </button>
        ),
      },
      {
        id: "actorName",
        title: "操作人",
        value: (r) => r.actorName,
        cell: (r) => <span className="whitespace-nowrap">{r.actorName}</span>,
      },
      {
        id: "status",
        title: "当前状态",
        value: (r) => r.status,
        cell: (r) => <ExecutionStatusDot status={r.status} />,
      },
      {
        id: "summaryText",
        title: "进度说明",
        value: (r) => r.summaryText,
        cell: (r) => <span className="text-muted-foreground">{r.summaryText}</span>,
      },
      {
        id: "startedAt",
        title: "开始时间",
        value: (r) => r.startedAt,
        cell: (r) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{r.startedAt}</span>,
      },
      {
        id: "actions",
        title: "操作",
        hideable: false,
        className: "w-36",
        cell: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => onOpenExecution(r)}>
              查看进度
            </Button>
            {r.canRetryFailed && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-primary"
                onClick={() => void c.retryExecution(r.id)}
              >
                重试
              </Button>
            )}
          </div>
        ),
      },
    ],
    [c, onOpenExecution]
  )

  return (
    <div className="dc-table-shell">
      <div className="dc-subbar">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <strong className="text-sm font-semibold text-foreground">执行记录</strong>
          <span>· 跟踪批量操作、资料打包与彻底删除的分项进度，离开页面后可随时回来继续查看</span>
        </div>
        <Button size="sm" variant="outline" disabled={c.loading} onClick={() => void c.load()}>
          <RefreshCw className={`size-3.5 ${c.loading ? "animate-spin" : ""}`} />
          刷新进度
        </Button>
      </div>

      <div className="p-3">
        <DataTable
          rows={rows}
          columns={columns}
          rowId={(r) => r.id}
          rowLabel={(r) => r.title}
          label="执行记录列表"
          loading={c.loading}
          selectable={false}
          minWidth={760}
          empty={
            c.mode === "real"
              ? "真实服务模式下执行记录接口尚未接通。可点击右上角「隔离演示」查看彻底删除与批量执行详情。"
              : "暂无执行记录。"
          }
        />
      </div>
    </div>
  )
}
