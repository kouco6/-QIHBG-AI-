import { useMemo, useState } from "react"
import { MoreHorizontal, RefreshCw, Search, Trash2 } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { FacetedFilter } from "@capability-ui/faceted-filter"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@capability-ui/dropdown-menu"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import type { DataControlController } from "@/hooks/use-data-control"
import type {
  DataControlAccountStatus,
  DataControlActionType,
  DataControlBusinessKind,
  DataControlReviewLevel,
  DataControlReviewRecord,
  DataControlReviewStatus,
} from "@/lib/data-control-types"
import {
  ACCOUNT_STATUS_LABELS,
  BusinessKindTag,
  REVIEW_DISPOSITION_LABELS,
  REVIEW_STATUS_LABELS,
  ReviewLevelDot,
  ReviewStatusDot,
} from "./data-control-status"

export interface DataControlReviewListProps {
  readonly controller: DataControlController
  readonly onOpenReview: (review: DataControlReviewRecord) => void
  readonly onOpenTaskById: (taskId: string) => void
  readonly onTriggerOperation: (action: DataControlActionType, taskIds: readonly string[]) => void
}

const DEFAULT_HIDDEN_REVIEW_COLUMNS = ["id", "disposition", "adminCorrected", "submittedAt"]

export function DataControlReviewList({
  controller: c,
  onOpenReview,
  onOpenTaskById,
  onTriggerOperation,
}: DataControlReviewListProps) {
  const [kindFilter, setKindFilter] = useState<"all" | DataControlBusinessKind>("all")
  const [levelFilter, setLevelFilter] = useState<DataControlReviewLevel[]>([])
  const [statusFilter, setStatusFilter] = useState<DataControlReviewStatus[]>([])

  const rows = useMemo(
    () =>
      c.filteredReviews.filter((r) => {
        if (kindFilter !== "all" && r.kind !== kindFilter) return false
        if (levelFilter.length > 0 && !levelFilter.includes(r.level)) return false
        if (statusFilter.length > 0 && !statusFilter.includes(r.status)) return false
        return true
      }),
    [c.filteredReviews, kindFilter, levelFilter, statusFilter]
  )

  const columns = useMemo<DataColumn<DataControlReviewRecord>[]>(
    () => [
      {
        id: "id",
        title: "评审 ID",
        value: (r) => r.id,
        cell: (r) => <span className="font-mono text-xs text-muted-foreground">{r.id}</span>,
      },
      {
        id: "taskTitle",
        title: "任务名称",
        hideable: false,
        value: (r) => r.taskTitle,
        cell: (r) => (
          <div className="min-w-0 max-w-80">
            <button
              type="button"
              className="flex max-w-full items-center gap-2 text-left font-medium hover:text-primary"
              onClick={() => onOpenReview(r)}
            >
              <BusinessKindTag kind={r.kind} />
              <span className="truncate" title={r.taskTitle}>
                {r.taskTitle}
              </span>
            </button>
            {c.fullText && c.query.trim() && r.minutesText && (
              <p className="dc-snippet truncate">命中纪要：{r.minutesText}</p>
            )}
          </div>
        ),
      },
      {
        id: "owner",
        title: "负责人",
        value: (r) => r.owner.name,
        cell: (r) => (
          <span
            className="whitespace-nowrap"
            title={`${r.owner.name}（${r.owner.department} · ${ACCOUNT_STATUS_LABELS[r.owner.accountStatus]}）`}
          >
            {r.owner.name}
          </span>
        ),
      },
      {
        id: "level",
        title: "当前阶段",
        value: (r) => (r.level === "internal" ? "内部评审" : "最终评审"),
        cell: (r) => <ReviewLevelDot level={r.level} />,
      },
      {
        id: "businessVersion",
        title: "业务版本",
        value: (r) => r.businessVersion,
        cell: (r) => <span className="dc-tabular whitespace-nowrap">{r.businessVersion}</span>,
      },
      {
        id: "status",
        title: "评审状态",
        value: (r) => REVIEW_STATUS_LABELS[r.status],
        cell: (r) => <ReviewStatusDot status={r.status} />,
      },
      {
        id: "disposition",
        title: "结论及处置",
        value: (r) => (r.disposition ? REVIEW_DISPOSITION_LABELS[r.disposition] : "—"),
        cell: (r) => (
          <span className="whitespace-nowrap text-muted-foreground">
            {r.disposition ? REVIEW_DISPOSITION_LABELS[r.disposition] : "—"}
          </span>
        ),
      },
      {
        id: "adminCorrected",
        title: "管理员改过",
        value: (r) => (r.adminCorrected ? "是" : "否"),
        cell: (r) => <span>{r.adminCorrected ? "已更正" : "—"}</span>,
      },
      {
        id: "reviewDate",
        title: "评审日期",
        value: (r) => r.reviewDate || "",
        cell: (r) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{r.reviewDate || "未记录"}</span>,
      },
      {
        id: "submittedAt",
        title: "提交时间",
        value: (r) => r.submittedAt || "",
        cell: (r) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{r.submittedAt || "未记录"}</span>,
      },
      {
        id: "actions",
        title: "操作",
        hideable: false,
        className: "w-32",
        cell: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onOpenReview(r)}>
              修改结论
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={`更多操作：${r.taskTitle}`}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onOpenReview(r)}>查看纪要与修改结论</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onOpenTaskById(r.taskId)}>定位所属任务</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => onTriggerOperation("move_to_trash", [r.taskId])}
                >
                  <Trash2 className="mr-1.5 size-3.5" />
                  删除所属任务及全部资料
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [c.fullText, c.query, onOpenReview, onOpenTaskById, onTriggerOperation]
  )

  return (
    <div className="dc-table-shell p-3">
      <DataTable
          onViewStateChange={c.captureTableView}
        rows={rows}
        columns={columns}
        rowId={(r) => r.id}
        rowLabel={(r) => r.taskTitle}
        label="评审任务列表"
        loading={c.loading}
        selectable={false}
        minWidth={760}
        defaultHiddenColumns={DEFAULT_HIDDEN_REVIEW_COLUMNS}
        filterKey={JSON.stringify([c.query, c.fullText, kindFilter, levelFilter, statusFilter, c.accountStatuses])}
        empty={
          c.mode === "real"
            ? "当前查询范围内暂无匹配记录。"
            : "暂无符合条件的评审任务。"
        }
        toolbar={
          <>
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
              <Input
                className="h-8 pl-8"
                type="search"
                aria-label="搜索评审所属任务、负责人"
                placeholder="搜索任务名称、负责人…"
                value={c.query}
                onChange={(e) => c.setQuery(e.target.value)}
              />
            </div>
            <div className="dc-mode-switcher" role="group" aria-label="业务类型切换">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "research", label: "调研" },
                  { id: "planning", label: "企划" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="dc-mode-btn"
                  aria-pressed={kindFilter === item.id}
                  onClick={() => setKindFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <FacetedFilter
              title="评审层级"
              selected={levelFilter}
              onChange={(vals) => setLevelFilter(vals as DataControlReviewLevel[])}
              options={[
                { value: "internal", label: "内部评审" },
                { value: "final", label: "最终评审" },
              ]}
            />
            <FacetedFilter
              title="评审状态"
              selected={statusFilter}
              onChange={(vals) => setStatusFilter(vals as DataControlReviewStatus[])}
              options={[
                { value: "pending", label: "待评审" },
                { value: "passed", label: "已通过" },
                { value: "failed", label: "不通过" },
              ]}
            />
            <FacetedFilter
              title="负责人状态"
              selected={c.accountStatuses}
              onChange={(vals) => c.setAccountStatuses(vals as DataControlAccountStatus[])}
              options={(["active", "departed", "disabled", "deleted"] as DataControlAccountStatus[]).map((v) => ({
                value: v,
                label: ACCOUNT_STATUS_LABELS[v],
              }))}
            />
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="刷新评审列表"
              disabled={c.loading}
              onClick={() => void c.load()}
            >
              <RefreshCw className={`size-3.5 ${c.loading ? "animate-spin" : ""}`} />
            </Button>
          </>
        }
      />
    </div>
  )
}
