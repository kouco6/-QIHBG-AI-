import { useMemo, useState } from "react"
import { Info, RotateCcw, Trash2 } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@capability-ui/dialog"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import type { DataControlController } from "@/hooks/use-data-control"
import type { DataControlActionType, DataControlExecutionRecord, DataControlTrashRecord } from "@/lib/data-control-types"
import { BusinessKindTag } from "./data-control-status"

export interface DataControlTrashListProps {
  readonly controller: DataControlController
  readonly onTriggerOperation: (action: DataControlActionType, ids: readonly string[]) => void
  readonly onOpenExecution: (execution: DataControlExecutionRecord) => void
}

export function DataControlTrashList({
  controller: c,
  onTriggerOperation,
  onOpenExecution,
}: DataControlTrashListProps) {
  const [legacyReason, setLegacyReason] = useState("")
  const [legacyInfoOpen, setLegacyInfoOpen] = useState(false)
  const rows = [...(c.snapshot?.trash ?? [])]
  const legacy = c.snapshot?.legacy12DimStatus

  const columns = useMemo<DataColumn<DataControlTrashRecord>[]>(
    () => [
      {
        id: "originalTitle",
        title: "任务名称",
        hideable: false,
        value: (r) => r.originalTitle,
        cell: (r) => (
          <div className="flex items-center gap-2">
            <BusinessKindTag kind={r.kind} />
            <span className="font-medium">{r.originalTitle}</span>
            {r.hadFormalOutput && (
              <span className="dc-kind-tag is-unlinked" title="曾正式发布的任务同样支持回收与彻底删除">
                曾发布
              </span>
            )}
          </div>
        ),
      },
      {
        id: "owner",
        title: "原负责人",
        value: (r) => r.owner.name,
        cell: (r) => <span className="whitespace-nowrap">{r.owner.name}</span>,
      },
      {
        id: "deletedBy",
        title: "删除人",
        value: (r) => r.deletedBy,
        cell: (r) => <span className="whitespace-nowrap text-muted-foreground">{r.deletedBy}</span>,
      },
      {
        id: "deletedAt",
        title: "删除时间",
        value: (r) => r.deletedAt,
        cell: (r) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{r.deletedAt}</span>,
      },
      {
        id: "purgeAt",
        title: "自动彻删时间",
        value: (r) => r.purgeAt,
        cell: (r) => (
          <span className="dc-tabular whitespace-nowrap" title="精确按移入后 168 小时计算（上海时间），自动清理由服务端执行">
            {r.purgeAt}
          </span>
        ),
      },
      {
        id: "cleanupStatus",
        title: "清理状态",
        value: (r) => r.cleanupStatus,
        cell: (r) => {
          const map = {
            scheduled: { cls: "is-neutral", label: "待到期清理" },
            running: { cls: "is-info", label: "清理中" },
            partial_failed: { cls: "is-danger", label: "部分失败" },
            completed: { cls: "is-success", label: "已清理" },
          }
          const st = map[r.cleanupStatus]
          return (
            <span className={`dc-dot ${st.cls}`}>
              <i aria-hidden="true" />
              {st.label}
            </span>
          )
        },
      },
      {
        id: "actions",
        title: "操作",
        hideable: false,
        className: "w-48",
        cell: (r) => {
          const linkedExec = r.executionId
            ? (c.snapshot?.executions ?? []).find((e) => e.id === r.executionId)
            : undefined
          return (
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => onTriggerOperation("restore_from_trash", [r.id])}
              >
                <RotateCcw className="size-3" />
                恢复
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="h-7 px-2 text-xs"
                onClick={() => onTriggerOperation("purge_now", [r.id])}
              >
                <Trash2 className="size-3" />
                立即彻删
              </Button>
              {linkedExec && (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onOpenExecution(linkedExec)}>
                  进度
                </Button>
              )}
            </div>
          )
        },
      },
    ],
    [c.snapshot?.executions, onOpenExecution, onTriggerOperation]
  )

  return (
    <div className="dc-table-shell">
      <div className="dc-subbar">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <strong className="text-sm font-semibold text-foreground">回收站</strong>
          <span>· 移入后满 168 小时由服务端自动彻底删除（上海时间），无论是否曾发布均可恢复或立即彻删</span>
        </div>
      </div>

      {legacy && (
        <div className="px-3 pt-3">
          <div className="dc-banner">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" />
            <div className="flex-1 text-xs">
              <strong className="font-medium text-foreground">{legacy.summary}</strong>
              <span className="ml-2 text-muted-foreground">（不纳入日常回收站，独立记录）</span>
            </div>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setLegacyInfoOpen(true)}>
              查看范围说明
            </Button>
          </div>
        </div>
      )}

      <div className="p-3">
        <DataTable
          rows={rows}
          columns={columns}
          rowId={(r) => r.id}
          rowLabel={(r) => r.originalTitle}
          label="回收站列表"
          loading={c.loading}
          minWidth={780}
          empty={
            c.mode === "real"
              ? "真实服务模式下回收站接口尚未接通。可点击右上角「隔离演示」体验回收、恢复与彻底删除进度。"
              : "回收站为空。"
          }
          selectionActions={(selected) => (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onTriggerOperation("restore_from_trash", selected.map((s) => s.id))}
              >
                批量恢复
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => onTriggerOperation("purge_now", selected.map((s) => s.id))}
              >
                批量立即彻删
              </Button>
            </>
          )}
        />
      </div>

      <Dialog open={legacyInfoOpen} onOpenChange={setLegacyInfoOpen}>
        <DialogContent className="dc-modal">
          <DialogHeader>
            <DialogTitle>旧十二维历史资料一次性清理说明</DialogTitle>
            <DialogDescription>仅清理旧十二维及其专属关联资料，当前调研与企划中心资料保留。</DialogDescription>
          </DialogHeader>
          <div className="dc-modal-body text-sm leading-relaxed">
            <div className="dc-card-muted">
              {legacy?.scopeNote}
            </div>
            <p className="text-xs text-muted-foreground">
              当前状态：<strong className="text-foreground">{legacy?.summary || "请核对当前服务状态"}</strong>
            </p>
          </div>
          {c.mode === "real" && legacy?.supported && Boolean(legacy.count) && <div className="grid gap-2 px-6"><label className="text-sm">清理原因<input className="dc-control mt-1 w-full" value={legacyReason} onChange={e => setLegacyReason(e.target.value)} /></label><Button variant="destructive" disabled={!legacyReason.trim() || c.loading} onClick={() => void c.runLegacyCleanup(legacyReason.trim()).then(result => { if (result.ok) setLegacyInfoOpen(false) })}>确认清理全部旧十二维资料</Button></div>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLegacyInfoOpen(false)}>
              知道了
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
