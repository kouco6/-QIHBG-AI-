import { useState } from "react"
import { ArrowRightLeft, ChevronDown, ChevronRight, Search } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Checkbox } from "@capability-ui/checkbox"
import { FacetedFilter } from "@capability-ui/faceted-filter"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@capability-ui/table"
import type { DataControlController } from "@/hooks/use-data-control"
import type {
  DataControlAccountStatus,
  DataControlActionType,
  DataControlPersonWorkload,
  DataControlReviewRecord,
  DataControlTaskRecord,
} from "@/lib/data-control-types"
import {
  ACCOUNT_STATUS_LABELS,
  AccountStatusDot,
  BusinessKindTag,
  ReviewLevelDot,
  ReviewStatusDot,
  TaskStageDot,
} from "./data-control-status"

export interface PeopleWorkloadListProps {
  readonly controller: DataControlController
  readonly onOpenTask: (task: DataControlTaskRecord) => void
  readonly onOpenReview: (review: DataControlReviewRecord) => void
  readonly onTriggerOperation: (action: DataControlActionType, taskIds: readonly string[]) => void
}

type NestedSubTab = "all" | "research" | "planning" | "reviews"

/**
 * Option P3 (Confirmed): Full-width personnel workload table with minimalist 5 core metrics
 * (进行中调研 / 进行中企划 / 当前待评审 / 逾期数 / 账号状态) + inline expandable nested task panel.
 */
export function PeopleWorkloadList({
  controller: c,
  onOpenTask,
  onOpenReview,
  onTriggerOperation,
}: PeopleWorkloadListProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => ({
    "demo-u-zhou": true,
  }))
  const [nestedTabs, setNestedTabs] = useState<Record<string, NestedSubTab>>({})
  const [nestedSelected, setNestedSelected] = useState<Record<string, string[]>>({})

  const toggleExpand = (accountId: string) => {
    setExpandedIds((prev) => ({ ...prev, [accountId]: !prev[accountId] }))
  }

  const getTab = (accountId: string): NestedSubTab => nestedTabs[accountId] ?? "all"

  const toggleNestedRow = (accountId: string, taskId: string, checked: boolean) => {
    setNestedSelected((prev) => {
      const current = prev[accountId] ?? []
      const next = checked ? [...new Set([...current, taskId])] : current.filter((id) => id !== taskId)
      return { ...prev, [accountId]: next }
    })
  }

  const renderNestedPanel = (row: DataControlPersonWorkload) => {
    const accountId = row.owner.accountId
    const tab = getTab(accountId)
    const researchTasks = row.tasks.filter((t) => t.kind === "research")
    const planningTasks = row.tasks.filter((t) => t.kind === "planning")
    const shownTasks = tab === "research" ? researchTasks : tab === "planning" ? planningTasks : row.tasks
    const selectedIds = nestedSelected[accountId] ?? []
    const transferIds = selectedIds.length > 0 ? selectedIds : row.tasks.map((t) => t.id)

    return (
      <div className="dc-p3-nested" role="region" aria-label={`${row.owner.name}名下任务`}>
        <div className="dc-p3-nested-bar">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `全部 ${row.tasks.length}` },
                { id: "research", label: `调研 ${researchTasks.length}` },
                { id: "planning", label: `企划 ${planningTasks.length}` },
                { id: "reviews", label: `评审 ${row.reviews.length}` },
              ] as const
            ).map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={tab === item.id ? "default" : "outline"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setNestedTabs((prev) => ({ ...prev, [accountId]: item.id }))}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <span className="text-xs text-muted-foreground">已勾选 {selectedIds.length} 条</span>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={transferIds.length === 0}
              onClick={() => onTriggerOperation("transfer", transferIds)}
            >
              <ArrowRightLeft className="size-3.5" />
              {selectedIds.length > 0 ? `批量转交已选（${selectedIds.length}）` : "一键批量转交名下任务"}
            </Button>
          </div>
        </div>

        {tab === "reviews" ? (
          row.reviews.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">该人员暂无评审任务记录。</p>
          ) : (
            <div className="dc-table-scroll">
              <Table className="min-w-[640px]" aria-label={`${row.owner.name}评审任务`}>
                <TableHeader>
                  <TableRow>
                    <TableHead>任务名称</TableHead>
                    <TableHead>当前阶段</TableHead>
                    <TableHead>业务版本</TableHead>
                    <TableHead>评审状态</TableHead>
                    <TableHead>评审日期</TableHead>
                    <TableHead className="w-24">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {row.reviews.map((rev) => (
                    <TableRow key={rev.id}>
                      <TableCell>
                        <span className="flex items-center gap-2 font-medium">
                          <BusinessKindTag kind={rev.kind} />
                          <span className="truncate">{rev.taskTitle}</span>
                        </span>
                      </TableCell>
                      <TableCell>
                        <ReviewLevelDot level={rev.level} />
                      </TableCell>
                      <TableCell className="dc-tabular">{rev.businessVersion}</TableCell>
                      <TableCell>
                        <ReviewStatusDot status={rev.status} />
                      </TableCell>
                      <TableCell className="dc-tabular text-muted-foreground">{rev.reviewDate || "未记录"}</TableCell>
                      <TableCell>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onOpenReview(rev)}>
                          修改结论
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )
        ) : shownTasks.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            {c.mode === "real" ? "当前范围内暂无任务。" : "当前分类下暂无任务。"}
          </p>
        ) : (
          <div className="dc-table-scroll">
            <Table className="min-w-[660px]" aria-label={`${row.owner.name}任务明细`}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>任务名称</TableHead>
                  <TableHead>当前阶段</TableHead>
                  <TableHead>业务版本</TableHead>
                  <TableHead>完成预期</TableHead>
                  <TableHead>更新时间</TableHead>
                  <TableHead className="w-24">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shownTasks.map((task) => {
                  const isChecked = selectedIds.includes(task.id)
                  return (
                    <TableRow key={task.id}>
                      <TableCell>
                        <Checkbox
                          aria-label={`勾选任务 ${task.title}`}
                          checked={isChecked}
                          onCheckedChange={(v) => toggleNestedRow(accountId, task.id, v === true)}
                        />
                      </TableCell>
                      <TableCell>
                        <button
                          type="button"
                          className="flex max-w-72 items-center gap-2 text-left font-medium hover:text-primary"
                          onClick={() => onOpenTask(task)}
                        >
                          {tab === "all" && <BusinessKindTag kind={task.kind} unlinked={task.unlinked} />}
                          <span className="truncate">{task.title}</span>
                        </button>
                      </TableCell>
                      <TableCell>
                        <TaskStageDot stage={task.stage} />
                      </TableCell>
                      <TableCell className="dc-tabular">{task.businessVersion}</TableCell>
                      <TableCell className="dc-tabular whitespace-nowrap">
                        <span>{task.planDate || "未记录"}</span>
                        {task.overdueDays > 0 && <span className="dc-overdue-text ml-2">逾期 {task.overdueDays} 天</span>}
                      </TableCell>
                      <TableCell className="dc-tabular whitespace-nowrap text-muted-foreground">
                        {task.updatedAt || "未记录"}
                      </TableCell>
                      <TableCell>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onOpenTask(task)}>
                          详情
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="dc-table-shell">
      <div className="dc-toolbar">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
          <Input
            className="h-8 pl-8"
            type="search"
            aria-label="搜索人员姓名或部门"
            placeholder="搜索人员姓名、部门…"
            value={c.query}
            onChange={(e) => c.setQuery(e.target.value)}
          />
        </div>
        <FacetedFilter
          title="部门"
          selected={c.departments}
          onChange={c.setDepartments}
          options={c.allDepartments.map((d) => ({ value: d, label: d }))}
        />
        <FacetedFilter
          title="账号状态"
          selected={c.accountStatuses}
          onChange={(vals) => c.setAccountStatuses(vals as DataControlAccountStatus[])}
          options={(["active", "departed", "disabled", "deleted"] as DataControlAccountStatus[]).map((v) => ({
            value: v,
            label: ACCOUNT_STATUS_LABELS[v],
          }))}
        />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={c.peoplePendingOnly}
            onCheckedChange={(v) => c.setPeoplePendingOnly(v === true)}
          />
          仅看有进行中 / 逾期
        </label>
        <span className="ml-auto text-xs text-muted-foreground dc-tabular">
          共 {c.peopleWorkloads.length} 位人员
        </span>
      </div>

      <div className="dc-table-scroll">
        <Table className="min-w-[760px]" aria-label="人员任务管理列表">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>人员</TableHead>
              <TableHead>部门</TableHead>
              <TableHead>账号状态</TableHead>
              <TableHead className="text-right">进行中调研</TableHead>
              <TableHead className="text-right">进行中企划</TableHead>
              <TableHead className="text-right">当前待评审</TableHead>
              <TableHead className="text-right">逾期数</TableHead>
              <TableHead className="w-28">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {c.peopleWorkloads.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="h-28 text-center text-sm text-muted-foreground">
                  暂无符合条件的人员记录。
                </TableCell>
              </TableRow>
            ) : (
              c.peopleWorkloads.map((row) => {
                const expanded = Boolean(expandedIds[row.owner.accountId])
                return (
                  <PersonExpandableRows
                    key={row.owner.accountId}
                    row={row}
                    expanded={expanded}
                    onToggle={() => toggleExpand(row.owner.accountId)}
                    nested={renderNestedPanel(row)}
                  />
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

interface PersonExpandableRowsProps {
  readonly row: DataControlPersonWorkload
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly nested: React.ReactNode
}

function PersonExpandableRows({ row, expanded, onToggle, nested }: PersonExpandableRowsProps) {
  return (
    <>
      <TableRow>
        <TableCell>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-expanded={expanded}
            aria-label={`${expanded ? "收起" : "展开"} ${row.owner.name} 的任务`}
            onClick={onToggle}
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </Button>
        </TableCell>
        <TableCell className="font-medium whitespace-nowrap">{row.owner.name}</TableCell>
        <TableCell className="text-muted-foreground whitespace-nowrap">{row.owner.department}</TableCell>
        <TableCell>
          <AccountStatusDot status={row.owner.accountStatus} />
        </TableCell>
        <TableCell className="text-right dc-tabular font-medium">{row.activeResearchCount}</TableCell>
        <TableCell className="text-right dc-tabular font-medium">{row.activePlanningCount}</TableCell>
        <TableCell className="text-right dc-tabular font-medium">{row.pendingReviewCount}</TableCell>
        <TableCell className="text-right dc-tabular">
          <span className={row.overdueCount > 0 ? "dc-overdue-text" : "text-muted-foreground"}>
            {row.overdueCount}
          </span>
        </TableCell>
        <TableCell>
          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onToggle}>
            {expanded ? "收起任务" : "展开任务"}
          </Button>
        </TableCell>
      </TableRow>
      {expanded && (
        <TableRow>
          <TableCell colSpan={9} className="p-0">
            {nested}
          </TableCell>
        </TableRow>
      )}
    </>
  )
}
