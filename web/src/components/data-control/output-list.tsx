import { useMemo } from "react"
import { Download, MoreHorizontal, RefreshCw, Search, Trash2 } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Checkbox } from "@capability-ui/checkbox"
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
import type { DataControlAccountStatus, DataControlOutputRecord } from "@/lib/data-control-types"
import {
  ACCOUNT_STATUS_LABELS,
  BusinessKindTag,
  OUTPUT_FORMAT_LABELS,
  OUTPUT_VALIDITY_LABELS,
  OutputValidityDot,
} from "./data-control-status"

export interface DataControlOutputListProps {
  readonly controller: DataControlController
  readonly onOpenOutput: (output: DataControlOutputRecord) => void
  readonly onOpenTaskById: (taskId: string) => void
  readonly onDownloadOutput: (output: DataControlOutputRecord) => void
}

const DEFAULT_HIDDEN_FORMAL_COLUMNS = ["id", "taskTitle", "outputRevision", "validity", "references"]
const DEFAULT_HIDDEN_PROCESS_COLUMNS = ["id", "businessVersion", "validity", "references"]

export function DataControlOutputList({
  controller: c,
  onOpenOutput,
  onOpenTaskById,
  onDownloadOutput,
}: DataControlOutputListProps) {
  const formalCount = (c.snapshot?.outputs ?? []).filter(
    (o) => o.partition === "formal" && (c.includeHistoryOutputs || o.validity === "latest")
  ).length
  const processCount = (c.snapshot?.outputs ?? []).filter((o) => o.partition === "process").length

  const columns = useMemo<DataColumn<DataControlOutputRecord>[]>(
    () => [
      {
        id: "id",
        title: "成果 ID",
        value: (o) => o.id,
        cell: (o) => <span className="font-mono text-xs text-muted-foreground">{o.id}</span>,
      },
      {
        id: "name",
        title: c.outputPartition === "formal" ? "成果名称" : "文件名",
        hideable: false,
        value: (o) => o.name,
        cell: (o) => (
          <button
            type="button"
            className="flex max-w-80 items-center gap-2 text-left font-medium hover:text-primary"
            onClick={() => onOpenOutput(o)}
          >
            <BusinessKindTag kind={o.kind} />
            <span className="truncate" title={o.name}>
              {o.name}
            </span>
          </button>
        ),
      },
      {
        id: "taskTitle",
        title: "所属任务",
        value: (o) => o.taskTitle,
        cell: (o) => (
          <button
            type="button"
            className="max-w-52 truncate text-left text-muted-foreground hover:text-primary"
            onClick={() => onOpenTaskById(o.taskId)}
          >
            {o.taskTitle}
          </button>
        ),
      },
      {
        id: "owner",
        title: "负责人",
        value: (o) => o.owner.name,
        cell: (o) => (
          <span
            className="whitespace-nowrap"
            title={`${o.owner.name}（${o.owner.department} · ${ACCOUNT_STATUS_LABELS[o.owner.accountStatus]}）`}
          >
            {o.owner.name}
          </span>
        ),
      },
      {
        id: "format",
        title: "文件格式",
        value: (o) => OUTPUT_FORMAT_LABELS[o.format],
        cell: (o) => <span className="whitespace-nowrap">{OUTPUT_FORMAT_LABELS[o.format]}</span>,
      },
      {
        id: "businessVersion",
        title: "业务版本",
        value: (o) => o.businessVersion,
        cell: (o) => <span className="dc-tabular whitespace-nowrap">{o.businessVersion}</span>,
      },
      {
        id: "outputRevision",
        title: "修订版次",
        value: (o) => o.outputRevision,
        cell: (o) => <span className="dc-tabular whitespace-nowrap">第 {o.outputRevision} 版</span>,
      },
      {
        id: "validity",
        title: "有效状态",
        value: (o) => OUTPUT_VALIDITY_LABELS[o.validity],
        cell: (o) => <OutputValidityDot validity={o.validity} />,
      },
      {
        id: "references",
        title: "被引用数",
        value: (o) => o.references.length,
        cell: (o) => <span className="dc-tabular">{o.references.length}</span>,
      },
      {
        id: "updatedAt",
        title: "更新时间",
        value: (o) => o.updatedAt || "",
        cell: (o) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{o.updatedAt || "未记录"}</span>,
      },
      {
        id: "actions",
        title: "操作",
        hideable: false,
        className: "w-32",
        cell: (o) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onOpenOutput(o)}>
              预览
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`下载 ${o.name}`}
              onClick={() => onDownloadOutput(o)}
            >
              <Download className="size-3.5" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={`更多操作：${o.name}`}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onOpenOutput(o)}>
                  {o.partition === "formal" ? "查看详情与替换文件" : "查看文件详情"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onOpenTaskById(o.taskId)}>查看所属任务</DropdownMenuItem>
                {o.partition === "process" ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => void c.cleanProcessExport(o.id)}
                    >
                      <Trash2 className="mr-1.5 size-3.5" />
                      清理此过程文件
                    </DropdownMenuItem>
                  </>
                ) : (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled>正式成果随整条任务删除（不可单删）</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [c, onDownloadOutput, onOpenOutput, onOpenTaskById]
  )

  return (
    <div className="dc-table-shell">
      <div className="dc-subbar">
        <div className="dc-tabs" role="tablist" aria-label="成果分区">
          <button
            type="button"
            className="dc-tab-btn"
            aria-pressed={c.outputPartition === "formal"}
            onClick={() => c.setOutputPartition("formal")}
          >
            <span>正式成果</span>
            <span className="dc-tab-count">{formalCount}</span>
          </button>
          <button
            type="button"
            className="dc-tab-btn"
            aria-pressed={c.outputPartition === "process"}
            onClick={() => c.setOutputPartition("process")}
          >
            <span>过程导出与外部文件</span>
            <span className="dc-tab-count">{processCount}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="dc-mode-switcher" role="group" aria-label="成果业务类型">
            {(
              [
                { id: "all", label: "全部" },
                { id: "research", label: "调研成果" },
                { id: "planning", label: "企划成果" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className="dc-mode-btn"
                aria-pressed={c.outputKindFilter === item.id}
                onClick={() => c.setOutputKindFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {c.outputPartition === "formal" && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={c.includeHistoryOutputs}
                onCheckedChange={(v) => c.setIncludeHistoryOutputs(v === true)}
              />
              包含历史版本与失效项
            </label>
          )}
        </div>
      </div>

      <div className="p-3">
        <DataTable
          onViewStateChange={c.captureTableView}
          key={c.outputPartition}
          rows={c.filteredOutputs}
          columns={columns}
          rowId={(o) => o.id}
          rowLabel={(o) => o.name}
          label="全局成果列表"
          loading={c.loading}
          selectable={false}
          minWidth={720}
          defaultHiddenColumns={
            c.outputPartition === "formal" ? DEFAULT_HIDDEN_FORMAL_COLUMNS : DEFAULT_HIDDEN_PROCESS_COLUMNS
          }
          filterKey={JSON.stringify([
            c.outputPartition,
            c.outputKindFilter,
            c.includeHistoryOutputs,
            c.query,
            c.accountStatuses,
          ])}
          empty={
            c.mode === "real"
              ? "当前查询范围内暂无匹配记录。"
              : "当前条件下暂无成果记录。"
          }
          toolbar={
            <>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
                <Input
                  className="h-8 pl-8"
                  type="search"
                  aria-label="搜索成果名称、负责人"
                  placeholder="搜索成果名称、负责人…"
                  value={c.query}
                  onChange={(e) => c.setQuery(e.target.value)}
                />
              </div>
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
                aria-label="刷新成果列表"
                disabled={c.loading}
                onClick={() => void c.load()}
              >
                <RefreshCw className={`size-3.5 ${c.loading ? "animate-spin" : ""}`} />
              </Button>
            </>
          }
        />
      </div>
    </div>
  )
}
