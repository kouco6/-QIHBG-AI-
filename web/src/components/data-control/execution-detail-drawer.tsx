import { RefreshCw } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@capability-ui/sheet"
import type { DataControlController } from "@/hooks/use-data-control"
import type { DataControlExecutionRecord, DataControlPurgeCarrierItem } from "@/lib/data-control-types"
import { DateTimeText, ExecutionStatusDot } from "./data-control-status"

export interface ExecutionDetailDrawerProps {
  readonly execution: DataControlExecutionRecord | null
  readonly controller: DataControlController
  readonly onClose: () => void
}

function renderCarrierStatus(item: DataControlPurgeCarrierItem) {
  const map: Record<DataControlPurgeCarrierItem["status"], { cls: string; label: string }> = {
    completed: { cls: "is-success", label: item.group === "client_local" ? "已清理" : "已完成" },
    running: { cls: "is-info", label: "清理中" },
    failed: { cls: "is-danger", label: "失败" },
    waiting_online: { cls: "is-info", label: "待上线" },
    unverifiable: { cls: "is-neutral", label: "无法确认" },
  }
  const st = map[item.status]
  return (
    <span className={`dc-dot ${st.cls}`}>
      <i aria-hidden="true" />
      {st.label}
    </span>
  )
}

/**
 * Simplified plain-Chinese Purge & Execution Progress Drawer (matching v3-04).
 * Clearly separates "平台服务器与备份" from "员工电脑 / 浏览器本地", hiding technical logs in a collapsed accordion.
 */
export function ExecutionDetailDrawer({ execution, controller: c, onClose }: ExecutionDetailDrawerProps) {
  if (!execution) return null

  const title = execution.kind === "purge" ? "彻底删除进度" : "执行进度"

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side="right" className="dc-drawer">
        <SheetHeader className="dc-drawer-header">
          <SheetTitle className="text-base font-semibold">{title}</SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            {execution.title} · 操作人：{execution.actorName} · <DateTimeText value={execution.startedAt} />
          </SheetDescription>
        </SheetHeader>

        <div className="dc-drawer-body">
          <section className="dc-card-muted flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <ExecutionStatusDot status={execution.status} />
              <p className="text-xs leading-relaxed text-foreground">{execution.summaryText}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void c.load()}>
                <RefreshCw className="size-3.5" />
                刷新进度
              </Button>
              {execution.canRetryFailed && (
                <Button size="sm" onClick={() => void c.retryExecution(execution.id)}>
                  重试失败项
                </Button>
              )}
            </div>
          </section>

          {execution.serverCarriers && execution.serverCarriers.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">平台服务器与备份</h3>
              <div className="dc-card-block p-0 overflow-hidden">
                {execution.serverCarriers.map((item) => (
                  <div
                    key={item.id}
                    className={`dc-carrier-row ${item.status === "failed" ? "is-failed" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{item.label}</p>
                      <p
                        className={`mt-0.5 text-xs ${
                          item.status === "failed" ? "text-destructive" : "text-muted-foreground"
                        }`}
                      >
                        {item.plainStatusNote}
                      </p>
                    </div>
                    {renderCarrierStatus(item)}
                  </div>
                ))}
              </div>
            </section>
          )}

          {execution.clientCarriers && execution.clientCarriers.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">员工电脑 / 浏览器本地</h3>
              <div className="dc-card-block p-0 overflow-hidden">
                {execution.clientCarriers.map((item) => (
                  <div key={item.id} className="dc-carrier-row">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{item.label}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.plainStatusNote}</p>
                    </div>
                    {renderCarrierStatus(item)}
                  </div>
                ))}
              </div>
            </section>
          )}

          {execution.itemResults.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">逐项处理明细</h3>
              <div className="dc-card-block p-0 overflow-hidden">
                {execution.itemResults.map((row) => (
                  <div key={`${row.targetId}-${row.targetLabel}`} className="dc-carrier-row">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{row.targetLabel}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{row.message}</p>
                    </div>
                    <span
                      className={`dc-dot ${
                        row.status === "success"
                          ? "is-success"
                          : row.status === "failed"
                            ? "is-danger"
                            : row.status === "unknown"
                              ? "is-warning"
                              : "is-neutral"
                      }`}
                    >
                      <i aria-hidden="true" />
                      {row.status === "success"
                        ? "成功"
                        : row.status === "failed"
                          ? "失败"
                          : row.status === "unknown"
                            ? "待确认"
                            : "已跳过"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {execution.packageScopeNote && (
            <div className="dc-banner text-xs">{execution.packageScopeNote}</div>
          )}
          {execution.downloadReady && execution.downloadUrl && (
            <a className="inline-flex rounded-md border bg-card px-3 py-2 text-sm text-primary" href={execution.downloadUrl} target="_blank" rel="noreferrer">下载已生成资料包</a>
          )}

          {execution.technicalDiagnostics && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer font-medium hover:text-foreground">查看技术详情</summary>
              <pre className="mt-2 overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs">
                {execution.technicalDiagnostics}
              </pre>
            </details>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
