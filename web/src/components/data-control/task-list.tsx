import { useMemo, useState } from "react"
import { Bookmark, MoreHorizontal, RefreshCw, Search, Trash2, X } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { FacetedFilter } from "@capability-ui/faceted-filter"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@capability-ui/dropdown-menu"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import type { DataControlController } from "@/hooks/use-data-control"
import type {
  DataControlAccountStatus,
  DataControlActionType,
  DataControlTaskRecord,
  DataControlTaskStage,
} from "@/lib/data-control-types"
import {
  ACCOUNT_STATUS_LABELS,
  AccountStatusDot,
  BusinessKindTag,
  STAGE_LABELS,
  TaskStageDot,
} from "./data-control-status"

export interface DataControlTaskListProps {
  readonly controller: DataControlController
  readonly kindTab: "all" | "research" | "planning"
  readonly onOpenTask: (task: DataControlTaskRecord) => void
  readonly onTriggerOperation: (action: DataControlActionType, taskIds: readonly string[]) => void
}

const DEFAULT_HIDDEN_TASK_COLUMNS = [
  "id",
  "category",
  "department",
  "accountStatus",
  "taskRound",
  "linkedResearch",
  "outputCount",
  "createdAt",
]

export function DataControlTaskList({
  controller: c,
  kindTab,
  onOpenTask,
  onTriggerOperation,
}: DataControlTaskListProps) {
  const [newViewName, setNewViewName] = useState("")
  const [savingView, setSavingView] = useState(false)

  const columns = useMemo<DataColumn<DataControlTaskRecord>[]>(() => {
    const showKindTag = kindTab === "all"
    return [
      {
        id: "id",
        title: "任务 ID",
        value: (row) => row.id,
        cell: (row) => <span className="font-mono text-xs text-muted-foreground">{row.id}</span>,
      },
      {
        id: "title",
        title: "任务名称",
        hideable: false,
        value: (row) => row.title,
        cell: (row) => (
          <div className="min-w-0 max-w-80">
            <button
              type="button"
              className="flex max-w-full items-center gap-2 text-left font-medium text-foreground hover:text-primary"
              onClick={() => onOpenTask(row)}
            >
              {showKindTag && <BusinessKindTag kind={row.kind} unlinked={row.unlinked} />}
              {!showKindTag && row.unlinked && <BusinessKindTag kind={row.kind} unlinked />}
              <span className="truncate" title={row.title}>
                {row.title}
              </span>
            </button>
            {c.fullText && c.query.trim() && (
              <p className="dc-snippet truncate" title={`${row.bodyExcerpt} ${row.minutesExcerpt}`}>
                命中内容：{row.bodyExcerpt || row.minutesExcerpt}
              </p>
            )}
          </div>
        ),
      },
      {
        id: "category",
        title: "业务分类",
        value: (row) => (row.category === "system" ? "系统" : "单品"),
        cell: (row) => <span>{row.category === "system" ? "系统" : "单品"}</span>,
      },
      {
        id: "owner",
        title: "负责人",
        value: (row) => row.owner.name,
        cell: (row) => (
          <span
            className="whitespace-nowrap"
            title={`${row.owner.name}（${row.owner.department} · ${ACCOUNT_STATUS_LABELS[row.owner.accountStatus]}）`}
          >
            {row.owner.name}
          </span>
        ),
      },
      {
        id: "department",
        title: "当前部门",
        value: (row) => row.owner.department,
        cell: (row) => <span className="whitespace-nowrap text-muted-foreground">{row.owner.department}</span>,
      },
      {
        id: "accountStatus",
        title: "账号状态",
        value: (row) => ACCOUNT_STATUS_LABELS[row.owner.accountStatus],
        cell: (row) => <AccountStatusDot status={row.owner.accountStatus} />,
      },
      {
        id: "stage",
        title: "当前阶段",
        value: (row) => STAGE_LABELS[row.stage],
        cell: (row) => <TaskStageDot stage={row.stage} />,
      },
      {
        id: "businessVersion",
        title: "业务版本",
        value: (row) => row.businessVersion,
        cell: (row) => <span className="dc-tabular whitespace-nowrap">{row.businessVersion}</span>,
      },
      {
        id: "taskRound",
        title: "轮次",
        value: (row) => row.taskRound,
        cell: (row) => <span className="dc-tabular whitespace-nowrap">第 {row.taskRound} 轮</span>,
      },
      {
        id: "planDate",
        title: "完成预期",
        value: (row) => row.planDate || "9999-99-99",
        cell: (row) => (
          <div className="flex items-center gap-2 whitespace-nowrap dc-tabular">
            <span>{row.planDate || "未记录"}</span>
            {row.overdueDays > 0 && <span className="dc-overdue-text">逾期 {row.overdueDays} 天</span>}
          </div>
        ),
      },
      {
        id: "linkedResearch",
        title: "关联调研",
        value: (row) => row.linkedResearchTitle || "",
        cell: (row) => (
          <span className="block max-w-44 truncate text-muted-foreground" title={row.linkedResearchTitle || ""}>
            {row.linkedResearchTitle || "—"}
          </span>
        ),
      },
      {
        id: "outputCount",
        title: "成果数量",
        value: (row) => row.outputCount,
        cell: (row) => <span className="dc-tabular">{row.outputCount}</span>,
      },
      {
        id: "createdAt",
        title: "创建时间",
        value: (row) => row.createdAt || "",
        cell: (row) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{row.createdAt || "未记录"}</span>,
      },
      {
        id: "updatedAt",
        title: "更新时间",
        value: (row) => row.updatedAt || "",
        cell: (row) => <span className="dc-tabular whitespace-nowrap text-muted-foreground">{row.updatedAt || "未记录"}</span>,
      },
      {
        id: "actions",
        title: "操作",
        hideable: false,
        className: "w-28",
        cell: (row) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onOpenTask(row)}>
              详情
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={`更多操作：${row.title}`}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onOpenTask(row)}>查看详情与版本</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onTriggerOperation("transfer", [row.id])}>
                  转交他人
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onTriggerOperation("change_plan_date", [row.id])}>
                  修改完成预期
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => onTriggerOperation(row.stage === "paused" ? "resume" : "pause", [row.id])}
                >
                  {row.stage === "paused" ? "恢复任务" : "暂停任务"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => onTriggerOperation(row.stage === "archived" ? "unarchive" : "archive", [row.id])}
                >
                  {row.stage === "archived" ? "取消归档" : "归档"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void c.exportDemoPackage([row.id])}>
                  打包导出资料
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => onTriggerOperation("move_to_trash", [row.id])}
                >
                  <Trash2 className="mr-1.5 size-3.5" />
                  移入回收站
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ]
  }, [kindTab, c, onOpenTask, onTriggerOperation])

  const hasFilters = Boolean(
    c.query || c.fullText || c.departments.length || c.accountStatuses.length || c.stages.length || c.overdueOnly
  )

  const filterKey = JSON.stringify([
    kindTab,
    c.query,
    c.fullText,
    c.departments,
    c.accountStatuses,
    c.stages,
    c.overdueOnly,
  ])

  return (
    <div className="dc-table-shell">
      {hasFilters && (
        <div className="dc-active-filters" role="region" aria-label="已选筛选条件">
          <span className="text-muted-foreground">已选筛选：</span>
          {c.fullText && (
            <span className="dc-filter-chip">
              全文搜索
              <button type="button" aria-label="关闭全文搜索" onClick={() => c.setFullText(false)}>
                <X className="size-3" />
              </button>
            </span>
          )}
          {c.accountStatuses.map((st) => (
            <span key={st} className="dc-filter-chip">
              账号状态：{ACCOUNT_STATUS_LABELS[st]}
              <button
                type="button"
                aria-label={`移除账号状态筛选 ${ACCOUNT_STATUS_LABELS[st]}`}
                onClick={() => c.setAccountStatuses(c.accountStatuses.filter((v) => v !== st))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          {c.stages.map((st) => (
            <span key={st} className="dc-filter-chip">
              阶段：{STAGE_LABELS[st]}
              <button
                type="button"
                aria-label={`移除阶段筛选 ${STAGE_LABELS[st]}`}
                onClick={() => c.setStages(c.stages.filter((v) => v !== st))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          {c.departments.map((dept) => (
            <span key={dept} className="dc-filter-chip">
              部门：{dept}
              <button
                type="button"
                aria-label={`移除部门筛选 ${dept}`}
                onClick={() => c.setDepartments(c.departments.filter((v) => v !== dept))}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          {c.overdueOnly && (
            <span className="dc-filter-chip">
              仅看逾期
              <button type="button" aria-label="移除仅看逾期" onClick={() => c.setOverdueOnly(false)}>
                <X className="size-3" />
              </button>
            </span>
          )}
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={c.clearFilters}>
            清空筛选
          </Button>
        </div>
      )}

      <div className="p-3">
        <DataTable
          onViewStateChange={c.captureTableView}
          rows={c.filteredTasks}
          columns={columns}
          rowId={(r) => r.id}
          rowLabel={(r) => r.title}
          label="任务管理列表"
          loading={c.loading}
          minWidth={780}
          defaultHiddenColumns={DEFAULT_HIDDEN_TASK_COLUMNS}
          filterKey={filterKey}
          selectionKey={filterKey}
          empty={
            c.mode === "real"
              ? "当前查询范围内暂无匹配记录。"
              : hasFilters
                ? "当前筛选条件下没有匹配的任务，请调整或清空筛选。"
                : "暂无任务记录。"
          }
          toolbar={
            <>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
                <Input
                  className="h-8 pl-8"
                  type="search"
                  aria-label="搜索任务名称、ID、负责人"
                  placeholder="搜索任务名称、负责人…"
                  value={c.query}
                  onChange={(e) => c.setQuery(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                variant={c.fullText ? "default" : "outline"}
                aria-pressed={c.fullText}
                title="开启后同时搜索正文与评审纪要，并展示命中片段"
                onClick={() => c.setFullText((v) => !v)}
              >
                全文搜索
              </Button>
              <FacetedFilter
                title="负责人状态"
                selected={c.accountStatuses}
                onChange={(vals) => c.setAccountStatuses(vals as DataControlAccountStatus[])}
                options={(["active", "departed", "disabled", "deleted"] as DataControlAccountStatus[]).map((v) => ({
                  value: v,
                  label: ACCOUNT_STATUS_LABELS[v],
                }))}
              />
              <FacetedFilter
                title="当前阶段"
                selected={c.stages}
                onChange={(vals) => c.setStages(vals as DataControlTaskStage[])}
                options={(
                  [
                    "researching",
                    "planning",
                    "internal_review",
                    "final_review",
                    "completed",
                    "paused",
                    "archived",
                  ] as DataControlTaskStage[]
                ).map((v) => ({ value: v, label: STAGE_LABELS[v] }))}
              />
              <FacetedFilter
                title="部门"
                selected={c.departments}
                onChange={c.setDepartments}
                options={c.allDepartments.map((d) => ({ value: d, label: d }))}
              />
              <Button
                size="sm"
                variant={c.overdueOnly ? "default" : "outline"}
                aria-pressed={c.overdueOnly}
                onClick={() => c.setOverdueOnly((v) => !v)}
              >
                仅看逾期
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline">
                    <Bookmark className="size-3.5" />
                    常用视图
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel>我的常用视图</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {c.prefs.savedViews.map((sv) => (
                    <DropdownMenuItem
                      key={sv.id}
                      className="flex items-center justify-between gap-2"
                      onSelect={() => c.applySavedView(sv)}
                    >
                      <span className="truncate">{sv.name}</span>
                      <button
                        type="button"
                        className="text-xs text-muted-foreground hover:text-destructive"
                        aria-label={`删除视图 ${sv.name}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          c.deleteSavedView(sv.id)
                        }}
                      >
                        删除
                      </button>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  {savingView ? (
                    <div className="flex items-center gap-1 p-1.5" onClick={(e) => e.stopPropagation()}>
                      <Input
                        className="h-7 text-xs"
                        placeholder="输入视图名称"
                        value={newViewName}
                        onChange={(e) => setNewViewName(e.target.value)}
                      />
                      <Button
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          c.saveCurrentView(newViewName)
                          setNewViewName("")
                          setSavingView(false)
                        }}
                      >
                        保存
                      </Button>
                    </div>
                  ) : (
                    <DropdownMenuItem
                      onSelect={(e) => {
                        e.preventDefault()
                        setSavingView(true)
                      }}
                    >
                      保存当前筛选为常用视图
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label="刷新列表"
                disabled={c.loading}
                onClick={() => void c.load()}
              >
                <RefreshCw className={`size-3.5 ${c.loading ? "animate-spin" : ""}`} />
              </Button>
            </>
          }
          selectionActions={(selected, clear) => {
            const useAllMatching = c.selectionScope.mode === "all_matching"
            const effectiveIds = useAllMatching ? c.filteredTasks.map((t) => t.id) : selected.map((s) => s.id)
            return (
              <>
                <span className="text-xs text-muted-foreground">
                  范围：{useAllMatching ? `全部匹配结果（${effectiveIds.length} 条）` : `已勾选（${selected.length} 条）`}
                </span>
                {c.filteredTasks.length > selected.length && (
                  <Button
                    size="sm"
                    variant="link"
                    className="h-7 px-1 text-xs"
                    onClick={() =>
                      c.setSelectionScope((prev) =>
                        prev.mode === "all_matching"
                          ? { mode: "explicit", selectedIds: selected.map((s) => s.id), totalMatching: c.filteredTasks.length }
                          : { mode: "all_matching", selectedIds: c.filteredTasks.map((t) => t.id), totalMatching: c.filteredTasks.length }
                      )
                    }
                  >
                    {useAllMatching ? "切回当前已选" : `选中全部匹配 ${c.filteredTasks.length} 条`}
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => onTriggerOperation("transfer", effectiveIds)}>
                  批量转交
                </Button>
                <Button size="sm" variant="outline" onClick={() => onTriggerOperation("change_plan_date", effectiveIds)}>
                  改完成预期
                </Button>
                <Button size="sm" variant="outline" onClick={() => onTriggerOperation("change_category", effectiveIds)}>
                  改分类
                </Button>
                <Button size="sm" variant="outline" onClick={() => onTriggerOperation("pause", effectiveIds)}>
                  暂停
                </Button>
                <Button size="sm" variant="outline" onClick={() => onTriggerOperation("archive", effectiveIds)}>
                  归档
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void c.exportDemoPackage(effectiveIds)
                    clear()
                  }}
                >
                  打包导出
                </Button>
                <Button size="sm" variant="destructive" onClick={() => onTriggerOperation("move_to_trash", effectiveIds)}>
                  移入回收站
                </Button>
              </>
            )
          }}
        />
      </div>
    </div>
  )
}
