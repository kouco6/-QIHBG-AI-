import { StatusDot } from "@capability-ui/status-badge"
import { formatDateTime, formatDateTimeFull } from "@/lib/format-time"
import type {
  DataControlAccountStatus,
  DataControlBusinessKind,
  DataControlContentOverview,
  DataControlExecutionStatus,
  DataControlOutputFormat,
  DataControlOutputValidity,
  DataControlReviewDisposition,
  DataControlReviewLevel,
  DataControlReviewStatus,
  DataControlTaskStage,
} from "@/lib/data-control-types"

export const STAGE_LABELS: Readonly<Record<DataControlTaskStage, string>> = {
  researching: "调研中",
  planning: "企划中",
  internal_review: "内部评审",
  final_review: "最终评审",
  completed: "已完成",
  paused: "已暂停",
  archived: "已归档",
}

export const ACCOUNT_STATUS_LABELS: Readonly<Record<DataControlAccountStatus, string>> = {
  unknown: "未记录",
  active: "正常",
  disabled: "已停用",
  departed: "已离职",
  deleted: "已删除",
}

export const REVIEW_STATUS_LABELS: Readonly<Record<DataControlReviewStatus, string>> = {
  superseded: "已被改判替代",
  pending: "待评审",
  passed: "已通过",
  failed: "不通过",
  withdrawn: "已撤回",
}

export const REVIEW_DISPOSITION_LABELS: Readonly<Record<DataControlReviewDisposition, string>> = {
  to_final: "通过，转最终评审",
  to_planning: "通过，转企划",
  establish: "通过，正式立项",
  end: "通过，任务结束",
  rework: "不通过，退回整改",
}

export const OUTPUT_FORMAT_LABELS: Readonly<Record<DataControlOutputFormat, string>> = {
  other: "其他文件",
  platform_research: "平台调研",
  platform_planning: "平台企划稿",
  pptx: ".pptx",
  pdf: ".pdf",
  docx: ".docx",
  zip: ".zip",
}

export const OUTPUT_VALIDITY_LABELS: Readonly<Record<DataControlOutputValidity, string>> = {
  latest: "有效最新",
  historical: "历史版本",
  invalidated: "已失效",
}

export const EXECUTION_STATUS_LABELS: Readonly<Record<DataControlExecutionStatus, string>> = {
  queued: "等待中",
  running: "执行中",
  partial_failed: "部分失败",
  failed: "失败",
  unknown: "结果待确认",
  completed: "已完成",
}

export interface TaskStageDotProps {
  readonly stage: DataControlTaskStage
}

export function TaskStageDot({ stage }: TaskStageDotProps) {
  if (stage === "internal_review") {
    return (
      <span className="dc-review-stage is-internal">
        <i aria-hidden="true" />
        内部评审
      </span>
    )
  }
  if (stage === "final_review") {
    return (
      <span className="dc-review-stage is-final">
        <i aria-hidden="true" />
        最终评审
      </span>
    )
  }
  const map: Record<Exclude<DataControlTaskStage, "internal_review" | "final_review">, { domain: string; value: string; label: string }> = {
    researching: { domain: "task-stage", value: "research", label: "调研中" },
    planning: { domain: "task-stage", value: "planning", label: "企划中" },
    completed: { domain: "task-stage", value: "done", label: "已完成" },
    paused: { domain: "task", value: "paused", label: "已暂停" },
    archived: { domain: "template", value: "archived", label: "已归档" },
  }
  const target = map[stage]
  return <StatusDot domain={target.domain} value={target.value}>{target.label}</StatusDot>
}

export interface ReviewLevelDotProps {
  readonly level: DataControlReviewLevel
}

export function ReviewLevelDot({ level }: ReviewLevelDotProps) {
  return (
    <span className={`dc-review-stage ${level === "internal" ? "is-internal" : "is-final"}`}>
      <i aria-hidden="true" />
      {level === "internal" ? "内部评审" : "最终评审"}
    </span>
  )
}

export interface ReviewStatusDotProps {
  readonly status: DataControlReviewStatus
}

export function ReviewStatusDot({ status }: ReviewStatusDotProps) {
  if (status === "superseded") return <StatusDot domain="template" value="archived">已被改判替代</StatusDot>
  if (status === "pending") return <StatusDot domain="review" value="pending">待评审</StatusDot>
  if (status === "passed") return <StatusDot domain="outcome" value="pass">已通过</StatusDot>
  if (status === "failed") return <StatusDot domain="outcome" value="fail">不通过</StatusDot>
  return <StatusDot domain="review" value="withdrawn">已撤回</StatusDot>
}

export interface AccountStatusDotProps {
  readonly status: DataControlAccountStatus
}

export function AccountStatusDot({ status }: AccountStatusDotProps) {
  const toneClass =
    status === "active"
      ? "is-success"
      : status === "disabled"
        ? "is-neutral"
        : "is-danger"
  return (
    <span className={`dc-dot ${toneClass}`}>
      <i aria-hidden="true" />
      {ACCOUNT_STATUS_LABELS[status]}
    </span>
  )
}

export interface OutputValidityDotProps {
  readonly validity: DataControlOutputValidity
}

export function OutputValidityDot({ validity }: OutputValidityDotProps) {
  const toneClass =
    validity === "latest"
      ? "is-success"
      : validity === "invalidated"
        ? "is-danger"
        : "is-neutral"
  return (
    <span className={`dc-dot ${toneClass}`}>
      <i aria-hidden="true" />
      {OUTPUT_VALIDITY_LABELS[validity]}
    </span>
  )
}

export interface ExecutionStatusDotProps {
  readonly status: DataControlExecutionStatus
}

export function ExecutionStatusDot({ status }: ExecutionStatusDotProps) {
  const toneClass =
    status === "completed"
      ? "is-success"
      : status === "failed" || status === "partial_failed"
        ? "is-danger"
        : status === "unknown"
          ? "is-warning"
          : status === "running"
            ? "is-info"
            : "is-neutral"
  return (
    <span className={`dc-dot ${toneClass}`}>
      <i aria-hidden="true" />
      {EXECUTION_STATUS_LABELS[status]}
    </span>
  )
}

export interface BusinessKindTagProps {
  readonly kind: DataControlBusinessKind
  readonly unlinked?: boolean
}

export function BusinessKindTag({ kind, unlinked }: BusinessKindTagProps) {
  if (unlinked) {
    return <span className="dc-kind-tag is-unlinked">未关联</span>
  }
  return (
    <span className={`dc-kind-tag ${kind === "research" ? "is-research" : "is-planning"}`}>
      {kind === "research" ? "调研" : "企划"}
    </span>
  )
}

export interface DateTimeTextProps {
  readonly value?: string | number | null
  readonly fallback?: string
  readonly className?: string
}

export function DateTimeText({ value, fallback = "未记录", className = "dc-tabular whitespace-nowrap text-muted-foreground" }: DateTimeTextProps) {
  const full = formatDateTimeFull(value)
  return (
    <span className={className} title={full || undefined}>
      {formatDateTime(value, fallback)}
    </span>
  )
}

export interface ContentOverviewCardProps {
  readonly overview?: DataControlContentOverview
  readonly fallbackText?: string
  readonly compact?: boolean
}

export function ContentOverviewCard({ overview, fallbackText, compact = false }: ContentOverviewCardProps) {
  const items = overview?.items ?? []
  const hasStats = Boolean(overview && overview.totalCount > 0)
  return (
    <div className={compact ? "space-y-2" : "rounded-lg border bg-muted/30 p-3 space-y-2.5"}>
      {hasStats && overview && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 font-medium text-foreground dc-tabular">
            共 {overview.totalCount} {overview.unit}
          </span>
          <span className="text-muted-foreground dc-tabular">
            {overview.filledCount > 0 ? `已填写 ${overview.filledCount} ${overview.unit}` : "暂无已填写正文"}
          </span>
        </div>
      )}
      {items.length > 0 ? (
        <ul className="space-y-1.5">
          {items.slice(0, compact ? 3 : 5).map((item, idx) => (
            <li key={`${item.title}-${idx}`} className="rounded-md border border-border/60 bg-card px-2.5 py-2 text-xs">
              <strong className="block font-medium text-foreground">{item.title}</strong>
              <p className="mt-0.5 line-clamp-2 leading-relaxed text-muted-foreground">{item.excerpt}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {hasStats ? "当前仅有空白目录模板，尚未填写正文内容。" : fallbackText || "暂无已填写正文。"}
        </p>
      )}
    </div>
  )
}
