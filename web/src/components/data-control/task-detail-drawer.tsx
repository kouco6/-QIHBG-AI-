import { useEffect, useState } from "react"
import { openManagementWorkbench } from "@/lib/data-control-workbench"
import { ArrowRightLeft, ExternalLink, MoreHorizontal, Trash2 } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Checkbox } from "@capability-ui/checkbox"
import { BusyLabel } from "@capability-ui/loading-indicator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@capability-ui/sheet"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@capability-ui/dropdown-menu"
import { TextDiffView } from "@capability-ui/text-diff"
import type { DataControlController } from "@/hooks/use-data-control"
import type {
  DataControlActionType,
  DataControlOutputRecord,
  DataControlReviewRecord,
  DataControlTaskRecord,
} from "@/lib/data-control-types"
import { formatDateTime, formatDateTimeFull } from "@/lib/format-time"
import {
  ACCOUNT_STATUS_LABELS,
  ContentOverviewCard,
  DateTimeText,
  OUTPUT_FORMAT_LABELS,
  OutputValidityDot,
  ReviewLevelDot,
  ReviewStatusDot,
  TaskStageDot,
} from "./data-control-status"

export interface TaskDetailDrawerProps {
  readonly task: DataControlTaskRecord | null
  readonly controller: DataControlController
  readonly onClose: () => void
  readonly onTriggerOperation: (action: DataControlActionType, taskIds: readonly string[]) => void
  readonly onOpenReview: (review: DataControlReviewRecord) => void
  readonly onOpenOutput: (output: DataControlOutputRecord) => void
}

type DrawerTab = "info" | "versions" | "reviews" | "outputs" | "events"

export function TaskDetailDrawer({
  task,
  controller: c,
  onClose,
  onTriggerOperation,
  onOpenReview,
  onOpenOutput,
}: TaskDetailDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>("versions")
  const [editingVersionId, setEditingVersionId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState("")
  const [reason, setReason] = useState("")
  const [syncFormalOutput, setSyncFormalOutput] = useState(false)
  const [workbenchPreviewOpen, setWorkbenchPreviewOpen] = useState(false)
  const [formError, setFormError] = useState("")

  useEffect(() => {
    setEditingVersionId(null)
    setDraftText("")
    setReason("")
    setSyncFormalOutput(false)
    setWorkbenchPreviewOpen(false)
    setFormError("")
  }, [task?.id])

  if (!task) return null

  const taskReviews = (c.snapshot?.reviews ?? []).filter((r) => r.taskId === task.id)
  const taskOutputs = (c.snapshot?.outputs ?? []).filter((o) => o.taskId === task.id)
  const taskEvents = (c.snapshot?.events ?? []).filter(
    (e) => e.targetId === task.id || e.targetLabel.includes(task.title)
  )

  const handleClose = () => {
    if (editingVersionId && (draftText.trim() || reason.trim())) {
      if (!window.confirm("有尚未保存的历史版本修改内容，确定直接关闭吗？")) return
    }
    onClose()
  }

  const startEditVersion = (versionId: string, existingLines: readonly string[] | undefined, fallback: string) => {
    setEditingVersionId(versionId)
    setDraftText((existingLines && existingLines.length ? existingLines : [fallback]).join("\n"))
    setReason("")
    setSyncFormalOutput(false)
    setFormError("")
  }

  const saveVersionEdit = async () => {
    if (!editingVersionId) return
    if (!reason.trim()) {
      setFormError("请填写修改原因。")
      return
    }
    if (c.mode === "real") {
      if (editingVersionId === `${task.id}:current`) openManagementWorkbench(task)
      else openManagementWorkbench(task, { versionId: editingVersionId, reason: reason.trim(), syncFormalOutput })
      return
    }
    const res = await c.commitHistoryRevision({
      taskId: task.id,
      versionId: editingVersionId,
      newText: draftText,
      reason: reason.trim(),
      syncFormalOutput,
    })
    if (!res.ok) {
      setFormError(res.message)
      return
    }
    setEditingVersionId(null)
    setDraftText("")
    setReason("")
    setFormError("")
  }

  return (
    <Sheet open onOpenChange={(open) => { if (!open) handleClose() }}>
      <SheetContent side="right" className="dc-drawer">
        <SheetHeader className="dc-drawer-header">
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <SheetTitle className="text-base font-semibold leading-snug">{task.title}</SheetTitle>
            <TaskStageDot stage={task.stage} />
          </div>
          <SheetDescription className="text-xs text-muted-foreground">
            当前负责人：{task.owner.name}（{ACCOUNT_STATUS_LABELS[task.owner.accountStatus]}）· 创建人：
            {task.creatorName}
            {task.creatorStatus !== "active" ? `（${ACCOUNT_STATUS_LABELS[task.creatorStatus]}）` : ""}
          </SheetDescription>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              size="sm"
              disabled={Boolean(task.disabledReasons.open_workbench)}
              title={
                task.disabledReasons.open_workbench || "进入对应调研/企划内容工作台"
              }
              onClick={() => c.mode === "real" ? openManagementWorkbench(task) : setWorkbenchPreviewOpen((v) => !v)}
            >
              <ExternalLink className="size-3.5" />
              打开内容编辑
            </Button>
            <Button size="sm" variant="outline" onClick={() => onTriggerOperation("transfer", [task.id])}>
              <ArrowRightLeft className="size-3.5" />
              转交他人
            </Button>
            <Button size="sm" variant="destructive" onClick={() => onTriggerOperation("move_to_trash", [task.id])}>
              <Trash2 className="size-3.5" />
              移入回收站
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">
                  更多
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem
                  onSelect={() => onTriggerOperation(task.stage === "paused" ? "resume" : "pause", [task.id])}
                >
                  {task.stage === "paused" ? "恢复任务" : "暂停任务"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => onTriggerOperation(task.stage === "archived" ? "unarchive" : "archive", [task.id])}
                >
                  {task.stage === "archived" ? "取消归档" : "归档"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onTriggerOperation("change_plan_date", [task.id])}>
                  修改完成预期
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void c.exportDemoPackage([task.id])}>
                  打包导出资料
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {workbenchPreviewOpen && (
            <div className="dc-banner mt-1 text-xs">
              <div className="flex-1">
                <strong>
                  正在管理：{task.owner.name} · {task.title}（{task.businessVersion}）
                </strong>
                <p className="mt-1 text-muted-foreground">
                  {task.kind === "planning"
                    ? "复用企划中心固定版式编辑内核（保留 16:9 画布与改文字/换图规则，不恢复自由拖动或删卡）。"
                    : "复用调研中心目录树与正文编辑内核，保存后按当前管理员身份留痕，返回时保留原列表位置。"}
                </p>
              </div>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setWorkbenchPreviewOpen(false)}>
                收起
              </Button>
            </div>
          )}
        </SheetHeader>

        <nav className="dc-drawer-tabs" role="tablist" aria-label="任务详情分区">
          {(
            [
              { id: "info", label: "基本信息" },
              { id: "versions", label: "内容与版本" },
              { id: "reviews", label: `评审记录（${taskReviews.length}）` },
              { id: "outputs", label: `成果与引用（${taskOutputs.length}）` },
              { id: "events", label: `操作记录（${taskEvents.length}）` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className="dc-drawer-tab"
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="dc-drawer-body">
          {tab === "info" && (
            <div className="dc-card-block">
              <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">任务类型</dt>
                  <dd className="mt-1 font-medium">
                    {task.unlinked ? task.unlinkedSourceLabel || "未关联任务" : task.kind === "research" ? "调研任务" : "企划任务"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">业务分类</dt>
                  <dd className="mt-1 font-medium">{task.category === "system" ? "系统" : "单品"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">当前负责人</dt>
                  <dd className="mt-1 font-medium">
                    {task.owner.name}（{task.owner.department} · {ACCOUNT_STATUS_LABELS[task.owner.accountStatus]}）
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">原负责人 / 创建人</dt>
                  <dd className="mt-1 font-medium">
                    {task.originalOwnerName} / {task.creatorName}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">业务版本</dt>
                  <dd className="mt-1 font-medium dc-tabular">{task.businessVersion}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">完成预期</dt>
                  <dd className="mt-1 font-medium dc-tabular">
                    {task.planDate || "未记录"}
                    {task.overdueDays > 0 && <span className="dc-overdue-text ml-2">逾期 {task.overdueDays} 天</span>}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">关联调研</dt>
                  <dd className="mt-1 font-medium">{task.linkedResearchTitle || "无"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">最近操作人</dt>
                  <dd className="mt-1 font-medium">{task.lastActorName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">创建时间</dt>
                  <dd className="mt-1">
                    <DateTimeText value={task.createdAt} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">更新时间</dt>
                  <dd className="mt-1">
                    <DateTimeText value={task.updatedAt} />
                  </dd>
                </div>
              </dl>
              <div className="mt-4 border-t pt-3 space-y-2">
                <strong className="block text-xs font-medium text-foreground">内容摘要</strong>
                <ContentOverviewCard overview={task.contentOverview} fallbackText={task.bodyExcerpt} />
              </div>
            </div>
          )}

          {tab === "versions" && (
            <div className="flex flex-col gap-3">
              {task.versions.map((ver) => {
                const isEditing = editingVersionId === ver.id
                return (
                  <section key={ver.id} className="dc-card-block flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <strong className="text-sm font-semibold dc-tabular">{ver.businessVersion}</strong>
                        <span className="text-xs text-muted-foreground">
                          {ver.isCurrent ? "当前版本" : ver.adminRevised ? "旧版本（管理员改过）" : "旧版本"}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground dc-tabular" title={formatDateTimeFull(ver.updatedAt)}>
                        {formatDateTime(ver.updatedAt)} · {ver.updatedBy}
                      </span>
                    </div>

                    <ContentOverviewCard overview={ver.contentOverview} fallbackText={ver.contentSummary} compact />

                    {ver.beforeLines && ver.afterLines && !isEditing && (
                      <div className="space-y-2">
                        <TextDiffView
                          beforeLabel="修改前"
                          afterLabel="修改后"
                          beforeLines={[...ver.beforeLines]}
                          afterLines={[...ver.afterLines]}
                        />
                        {ver.adminRevisionReason && (
                          <p className="text-xs text-muted-foreground">
                            修改原因：{ver.adminRevisionReason}（{ver.adminRevisedBy} · {formatDateTime(ver.adminRevisedAt)}）
                          </p>
                        )}
                      </div>
                    )}

                    {isEditing ? (
                      <div className="dc-card-muted flex flex-col gap-3">
                        <p className="text-xs font-medium text-foreground">
                          正在修改：{task.title} · {ver.businessVersion}（只改动这一版）
                        </p>
                        <label className="grid gap-1 text-xs" hidden={c.mode === "real"}>
                          <span>修订内容（每行一条）</span>
                          <textarea
                            className="dc-control min-h-24"
                            value={draftText}
                            onChange={(e) => setDraftText(e.target.value)}
                          />
                        </label>
                        <label className="grid gap-1 text-xs">
                          <span>修改原因（必填）</span>
                          <input
                            className="dc-control"
                            placeholder="说明为什么修改这个版本"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                          />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Checkbox
                            checked={syncFormalOutput}
                            onCheckedChange={(v) => setSyncFormalOutput(v === true)}
                          />
                          同时更新到正式成果（默认不勾，只改这一版）
                        </label>
                        {formError && (
                          <p role="alert" className="text-xs text-destructive">
                            {formError}
                          </p>
                        )}
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant="outline" onClick={() => setEditingVersionId(null)}>
                            取消
                          </Button>
                          <Button size="sm" disabled={c.loading} onClick={saveVersionEdit}>
                            <BusyLabel busy={c.loading} busyText="正在保存…">
                              保存修改
                            </BusyLabel>
                          </Button>
                        </div>
                      </div>
                    ) : (
                      !ver.isCurrent && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => startEditVersion(ver.id, ver.afterLines, ver.contentSummary)}
                          >
                            修改旧版本内容
                          </Button>
                          <span className="text-xs text-muted-foreground">默认只改这一版，不会自动改正式成果</span>
                        </div>
                      )
                    )}
                  </section>
                )
              })}
            </div>
          )}

          {tab === "reviews" && (
            <div className="flex flex-col gap-3">
              {taskReviews.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">暂无评审记录。</p>
              ) : (
                taskReviews.map((rev) => (
                  <section key={rev.id} className="dc-card-block flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ReviewLevelDot level={rev.level} />
                        <span className="text-xs font-medium dc-tabular">{rev.businessVersion}</span>
                        <ReviewStatusDot status={rev.status} />
                        {rev.adminCorrected && <span className="dc-kind-tag is-unlinked">管理员改过</span>}
                      </div>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenReview(rev)}>
                        修改结论
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">评审材料：{rev.materialLabel}</p>
                    <p className="text-sm leading-relaxed">{rev.minutesText || "暂未填写纪要。"}</p>
                    <p className="text-xs text-muted-foreground">
                      评审日期：{rev.reviewDate || "未记录"} · {rev.originalBasisNote}
                    </p>
                  </section>
                ))
              )}
            </div>
          )}

          {tab === "outputs" && (
            <div className="flex flex-col gap-3">
              {taskOutputs.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">暂无关联成果或导出文件。</p>
              ) : (
                taskOutputs.map((out) => (
                  <section key={out.id} className="dc-card-block flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <strong className="truncate text-sm font-medium">{out.name}</strong>
                        <span className="text-xs text-muted-foreground dc-tabular">{out.businessVersion}</span>
                        {out.partition === "formal" && <OutputValidityDot validity={out.validity} />}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {OUTPUT_FORMAT_LABELS[out.format]} · 更新于{" "}
                        <DateTimeText value={out.updatedAt} className="dc-tabular" /> · 被 {out.references.length} 个任务引用
                      </p>
                    </div>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenOutput(out)}>
                      查看成果
                    </Button>
                  </section>
                ))
              )}
            </div>
          )}

          {tab === "events" && (
            <div className="flex flex-col gap-2.5">
              {taskEvents.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">暂无该任务的管理操作记录。</p>
              ) : (
                taskEvents.map((evt) => (
                  <div key={evt.id} className="dc-card-muted text-xs leading-relaxed">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-foreground">{evt.actionLabel}</strong>
                      <span className="text-muted-foreground dc-tabular" title={formatDateTimeFull(evt.occurredAt)}>
                        {evt.actorName} · {formatDateTime(evt.occurredAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">原因：{evt.reason}</p>
                    {evt.afterSummary && <p className="mt-0.5 text-muted-foreground">结果：{evt.afterSummary}</p>}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
