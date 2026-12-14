import { useMemo, useState } from "react"
import {
  AlertCircle,
  ChevronDown,
  Download,
  History,
  Info,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react"
import { Button } from "@capability-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@capability-ui/dropdown-menu"
import type { PlatformAccount } from "@/lib/platform-api"
import type { LeaveGuard } from "@/components/templates-page"
import { getTaskTab, getTopMode, useDataControl } from "@/hooks/use-data-control"
import type {
  DataControlActionType,
  DataControlExecutionRecord,
  DataControlOutputRecord,
  DataControlReviewRecord,
  DataControlTaskRecord,
} from "@/lib/data-control-types"
import {
  ACCOUNT_STATUS_LABELS,
  OUTPUT_FORMAT_LABELS,
  REVIEW_STATUS_LABELS,
  STAGE_LABELS,
} from "./data-control-status"
import { DataControlTaskList } from "./task-list"
import { PeopleWorkloadList } from "./people-workload-list"
import { DataControlReviewList } from "./review-list"
import { DataControlOutputList } from "./output-list"
import { DataControlTrashList } from "./trash-list"
import { DataControlEventsList, DataControlExecutionsList } from "./events-and-executions"
import { TaskDetailDrawer } from "./task-detail-drawer"
import { ReviewCorrectionModal } from "./review-correction-modal"
import { OutputDetailDrawer } from "./output-detail-drawer"
import { ExecutionDetailDrawer } from "./execution-detail-drawer"
import {
  AdminOperationDialog,
  CapabilityGapDialog,
  CreateTaskDialog,
} from "./admin-operation-dialogs"
import "./data-control.css"

export interface DataControlPageProps {
  readonly account: PlatformAccount
  readonly refreshAccount: () => Promise<void>
  readonly registerGuard: (guard: LeaveGuard | null) => void
}

export function DataControlPage({ account, refreshAccount }: DataControlPageProps) {
  const c = useDataControl({ account, refreshAccount })

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null)
  const [selectedOutputId, setSelectedOutputId] = useState<string | null>(null)
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [gapsOpen, setGapsOpen] = useState(false)
  const [operationRequest, setOperationRequest] = useState<{
    action: DataControlActionType
    targetIds: readonly string[]
  } | null>(null)

  const topMode = getTopMode(c.routeView)
  const taskTab = getTaskTab(c.routeView)

  const allTasks = c.snapshot?.tasks ?? []
  const researchCount = useMemo(() => allTasks.filter((t) => t.kind === "research").length, [allTasks])
  const planningCount = useMemo(() => allTasks.filter((t) => t.kind === "planning").length, [allTasks])
  const reviewCount = (c.snapshot?.reviews ?? []).length
  const trashCount = (c.snapshot?.trash ?? []).length

  const activeTask = useMemo(
    () => (selectedTaskId ? (c.snapshot?.tasks ?? []).find((t) => t.id === selectedTaskId) ?? null : null),
    [selectedTaskId, c.snapshot?.tasks]
  )
  const activeReview = useMemo(
    () => (selectedReviewId ? (c.snapshot?.reviews ?? []).find((r) => r.id === selectedReviewId) ?? null : null),
    [selectedReviewId, c.snapshot?.reviews]
  )
  const activeOutput = useMemo(
    () => (selectedOutputId ? (c.snapshot?.outputs ?? []).find((o) => o.id === selectedOutputId) ?? null : null),
    [selectedOutputId, c.snapshot?.outputs]
  )
  const activeExecution = useMemo(
    () =>
      selectedExecutionId
        ? (c.snapshot?.executions ?? []).find((e) => e.id === selectedExecutionId) ?? null
        : null,
    [selectedExecutionId, c.snapshot?.executions]
  )

  const handleOpenTask = (task: DataControlTaskRecord) => {
    setSelectedTaskId(task.id)
    setSelectedOutputId(null)
    setSelectedExecutionId(null)
  }

  const handleOpenTaskById = (taskId: string) => {
    const found = (c.snapshot?.tasks ?? []).find((t) => t.id === taskId)
    if (!found) {
      c.setNotice("未在当前列表中找到对应任务（可能已移入回收站）。")
      return
    }
    handleOpenTask(found)
  }

  const handleOpenReview = (review: DataControlReviewRecord) => {
    setSelectedReviewId(review.id)
  }

  const handleOpenOutput = (output: DataControlOutputRecord) => {
    setSelectedOutputId(output.id)
    setSelectedTaskId(null)
    setSelectedExecutionId(null)
  }

  const handleOpenExecution = (execution: DataControlExecutionRecord) => {
    setSelectedExecutionId(execution.id)
    setSelectedTaskId(null)
    setSelectedOutputId(null)
  }

  const handleDownloadOutput = (output: DataControlOutputRecord) => {
    if (c.mode === "real") {
      window.open(`/platform/v2/data-control/outputs/${output.id}/download`, "_blank", "noopener")
      return
    }
    const content = `成果名称：${output.name}\n业务版本：${output.businessVersion}\n负责人：${output.owner.name}\n说明：此文件为数据管控隔离演示合成预览，不含真实业务正文。\n`
    const blob = new Blob([content], { type: "text/plain;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${output.name}-隔离演示.txt`
    a.click()
    URL.revokeObjectURL(url)
    c.setNotice(`已下载「${output.name}」（隔离演示合成文件）。`)
  }

  const handleExportCurrentTable = () => {
    if (c.mode === "real") {
      if (c.routeView === "people") void c.exportRealTable("people", c.peopleWorkloads.map(p => p.owner.accountId), [ { id: "owner", title: "人员" }, { id: "department", title: "部门" }, { id: "accountStatus", title: "账号状态" }, { id: "activeResearchCount", title: "进行中调研" }, { id: "activePlanningCount", title: "进行中企划" }, { id: "pendingReviewCount", title: "当前待评审" }, { id: "overdueCount", title: "逾期数" } ])
      else if (c.tableView && !["trash", "events", "executions"].includes(c.routeView)) void c.exportRealTable(c.routeView === "reviews" ? "reviews" : c.routeView === "outputs" ? "outputs" : "tasks", c.tableView.ids, c.tableView.columns)
      else c.setNotice("请从任务、评审、成果或人员列表选择导出范围。")
      return
    }
    if (c.routeView === "people") {
      c.exportTableCsv(
        "人员任务负荷",
        ["人员", "部门", "账号状态", "进行中调研", "进行中企划", "当前待评审", "逾期数"],
        c.peopleWorkloads.map((p) => [
          p.owner.name,
          p.owner.department,
          ACCOUNT_STATUS_LABELS[p.owner.accountStatus],
          String(p.activeResearchCount),
          String(p.activePlanningCount),
          String(p.pendingReviewCount),
          String(p.overdueCount),
        ])
      )
      return
    }
    if (c.routeView === "outputs") {
      c.exportTableCsv(
        c.outputPartition === "formal" ? "全局正式成果" : "过程导出与外部文件",
        ["成果名称", "负责人", "文件格式", "业务版本", "更新时间"],
        c.filteredOutputs.map((o) => [
          o.name,
          o.owner.name,
          OUTPUT_FORMAT_LABELS[o.format],
          o.businessVersion,
          o.updatedAt || "未记录",
        ])
      )
      return
    }
    if (c.routeView === "reviews") {
      c.exportTableCsv(
        "全局评审任务",
        ["任务名称", "负责人", "当前阶段", "业务版本", "评审状态", "评审日期"],
        c.filteredReviews.map((r) => [
          r.taskTitle,
          r.owner.name,
          r.level === "internal" ? "内部评审" : "最终评审",
          r.businessVersion,
          REVIEW_STATUS_LABELS[r.status],
          r.reviewDate || "未记录",
        ])
      )
      return
    }
    c.exportTableCsv(
      "全局任务列表",
      ["任务名称", "负责人", "当前阶段", "业务版本", "完成预期", "更新时间"],
      c.filteredTasks.map((t) => [
        t.title,
        t.owner.name,
        STAGE_LABELS[t.stage],
        t.businessVersion,
        t.planDate ? (t.overdueDays > 0 ? `${t.planDate}（逾期 ${t.overdueDays} 天）` : t.planDate) : "未记录",
        t.updatedAt || "未记录",
      ])
    )
  }

  if (account.role !== "admin" || c.permissionRevoked) {
    return (
      <section className="dc-page" aria-labelledby="dc-title">
        <div role="alert" className="dc-banner is-danger">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div className="flex-1">
            <strong>无管理员访问权限</strong>
            <p className="mt-1 text-xs">
              {c.error || "数据管控仅限当前已实时验证的平台最高管理员访问，敏感页面状态已清除。"}
            </p>
          </div>
        </div>
      </section>
    )
  }

  const isOpsView = c.routeView === "events" || c.routeView === "executions"

  return (
    <section className="dc-page" aria-labelledby="dc-title">
      {/* Compact single-row module header with 3-mode switcher & external Trash / Operations buttons */}
      <header className="dc-header">
        <div className="dc-header-left">
          <h1 id="dc-title" className="dc-title">
            数据管控
          </h1>

          <div className="dc-mode-switcher" role="group" aria-label="数据管控模式切换">
            <button
              type="button"
              className="dc-mode-btn"
              aria-pressed={topMode === "tasks"}
              onClick={() => c.navigateView("tasks-all")}
            >
              全局任务管理
            </button>
            <button
              type="button"
              className="dc-mode-btn"
              aria-pressed={topMode === "people"}
              onClick={() => c.navigateView("people")}
            >
              人员任务管理
            </button>
            <button
              type="button"
              className="dc-mode-btn"
              aria-pressed={topMode === "outputs"}
              onClick={() => c.navigateView("outputs")}
            >
              全局成果管理
            </button>
          </div>

          <div className={`dc-env-pill ${c.mode === "demo" ? "is-demo" : ""}`}>
            <span className="dc-env-dot" aria-hidden="true" />
            <span>{c.mode === "demo" ? "隔离演示模式（合成数据）" : "真实服务模式"}</span>
            <button
              type="button"
              className="ml-1 font-medium text-primary hover:underline"
              onClick={() => c.switchMode(c.mode === "real" ? "demo" : "real")}
            >
              {c.mode === "real" ? "切换隔离演示" : "切回真实模式"}
            </button>
            {c.mode === "demo" && (
              <button
                type="button"
                className="ml-1 inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground"
                title="重置隔离演示数据"
                onClick={c.resetDemo}
              >
                <RotateCcw className="size-3" />
                重置
              </button>
            )}
          </div>
        </div>

        <div className="dc-header-actions">
          <Button
            size="sm"
            variant="outline"
            className="dc-ext-btn"
            data-active={c.routeView === "trash"}
            onClick={() => c.navigateView("trash")}
          >
            <Trash2 className="size-3.5" />
            回收站
            {trashCount > 0 && <span className="dc-tab-count ml-0.5">{trashCount}</span>}
          </Button>

          {/* External 操作管理 dropdown — strictly NO numeric count badge */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="dc-ext-btn"
                data-active={isOpsView}
              >
                <History className="size-3.5" />
                操作管理
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => c.navigateView("events")}>操作记录</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => c.navigateView("executions")}>执行记录</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <span className="dc-header-sep" aria-hidden="true" />

          <Button size="sm" variant="outline" onClick={handleExportCurrentTable}>
            <Download className="size-3.5" />
            {c.routeView === "outputs" ? "导出成果清单" : "导出表格"}
          </Button>

          {c.routeView !== "outputs" && (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="size-3.5" />
              代新建任务
            </Button>
          )}
        </div>
      </header>

      {/* Honest real-mode notice vs isolated demo notice */}
      {c.mode === "real" && c.snapshot?.realNotice && (
        <div className="dc-banner" role="status">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" />
          <p className="flex-1 text-xs leading-relaxed">{c.snapshot.realNotice}</p>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setGapsOpen(true)}>
              查看接口清单
            </Button>
            <Button size="sm" className="h-7 text-xs" onClick={() => c.switchMode("demo")}>
              进入隔离演示
            </Button>
          </div>
        </div>
      )}

      {c.error && (
        <div role="alert" className="dc-banner is-danger">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span className="flex-1 text-xs">{c.error}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void c.load()}>
            重试
          </Button>
        </div>
      )}

      {c.notice && (
        <div role="status" className="dc-banner">
          <span className="flex-1 text-xs">{c.notice}</span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="关闭提示"
            onClick={() => c.setNotice("")}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {/* Main unified workspace card */}
      <div className="dc-workspace">
        {topMode === "tasks" && (
          <>
            <div className="dc-subbar">
              <nav className="dc-tabs" aria-label="全局任务视图">
                <button
                  type="button"
                  className="dc-tab-btn"
                  aria-pressed={taskTab === "all"}
                  onClick={() => c.navigateView("tasks-all")}
                >
                  <span>全部任务</span>
                  <span className="dc-tab-count">{allTasks.length}</span>
                </button>
                <button
                  type="button"
                  className="dc-tab-btn"
                  aria-pressed={taskTab === "research"}
                  onClick={() => c.navigateView("tasks-research")}
                >
                  <span>调研任务</span>
                  <span className="dc-tab-count">{researchCount}</span>
                </button>
                <button
                  type="button"
                  className="dc-tab-btn"
                  aria-pressed={taskTab === "planning"}
                  onClick={() => c.navigateView("tasks-planning")}
                >
                  <span>企划任务</span>
                  <span className="dc-tab-count">{planningCount}</span>
                </button>
                <button
                  type="button"
                  className="dc-tab-btn"
                  aria-pressed={taskTab === "reviews"}
                  onClick={() => c.navigateView("reviews")}
                >
                  <span>评审任务</span>
                  <span className="dc-tab-count">{reviewCount}</span>
                </button>
              </nav>
              <span className="text-xs text-muted-foreground">
                覆盖正常、停用、离职及已删除账号留存数据
              </span>
            </div>

            {taskTab === "reviews" ? (
              <DataControlReviewList
                controller={c}
                onOpenReview={handleOpenReview}
                onOpenTaskById={handleOpenTaskById}
                onTriggerOperation={(action, ids) => setOperationRequest({ action, targetIds: ids })}
              />
            ) : (
              <DataControlTaskList
                controller={c}
                kindTab={taskTab}
                onOpenTask={handleOpenTask}
                onTriggerOperation={(action, ids) => setOperationRequest({ action, targetIds: ids })}
              />
            )}
          </>
        )}

        {topMode === "people" && (
          <PeopleWorkloadList
            controller={c}
            onOpenTask={handleOpenTask}
            onOpenReview={handleOpenReview}
            onTriggerOperation={(action, ids) => setOperationRequest({ action, targetIds: ids })}
          />
        )}

        {topMode === "outputs" && (
          <DataControlOutputList
            controller={c}
            onOpenOutput={handleOpenOutput}
            onOpenTaskById={handleOpenTaskById}
            onDownloadOutput={handleDownloadOutput}
          />
        )}

        {c.routeView === "trash" && (
          <DataControlTrashList
            controller={c}
            onTriggerOperation={(action, ids) => setOperationRequest({ action, targetIds: ids })}
            onOpenExecution={handleOpenExecution}
          />
        )}

        {c.routeView === "events" && <DataControlEventsList controller={c} />}

        {c.routeView === "executions" && (
          <DataControlExecutionsList controller={c} onOpenExecution={handleOpenExecution} />
        )}
      </div>

      {/* Simplified plain-Chinese drawers & modals */}
      <TaskDetailDrawer
        task={activeTask}
        controller={c}
        onClose={() => setSelectedTaskId(null)}
        onTriggerOperation={(action, ids) => setOperationRequest({ action, targetIds: ids })}
        onOpenReview={handleOpenReview}
        onOpenOutput={handleOpenOutput}
      />

      <ReviewCorrectionModal
        review={activeReview}
        controller={c}
        onClose={() => setSelectedReviewId(null)}
      />

      <OutputDetailDrawer
        output={activeOutput}
        controller={c}
        onClose={() => setSelectedOutputId(null)}
        onOpenTaskById={handleOpenTaskById}
        onDownloadOutput={handleDownloadOutput}
      />

      <ExecutionDetailDrawer
        execution={activeExecution}
        controller={c}
        onClose={() => setSelectedExecutionId(null)}
      />

      <CreateTaskDialog
        open={createOpen}
        controller={c}
        onClose={() => setCreateOpen(false)}
      />

      <AdminOperationDialog
        request={operationRequest}
        controller={c}
        onClose={() => setOperationRequest(null)}
        onOpenExecution={handleOpenExecution}
      />

      <CapabilityGapDialog
        open={gapsOpen}
        controller={c}
        onClose={() => setGapsOpen(false)}
      />
    </section>
  )
}
