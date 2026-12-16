import { useEffect, useRef, useState } from "react"
import { Button } from "@capability-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@capability-ui/dialog"
import { BusyLabel, LoadingIndicator } from "@capability-ui/loading-indicator"
import type { DataControlController } from "@/hooks/use-data-control"
import type {
  DataControlPreflightResult,
  DataControlReviewDisposition,
  DataControlReviewRecord,
  DataControlReviewStatus,
} from "@/lib/data-control-types"
import { REVIEW_DISPOSITION_LABELS, REVIEW_STATUS_LABELS } from "./data-control-status"

export interface ReviewCorrectionModalProps {
  readonly review: DataControlReviewRecord | null
  readonly controller: DataControlController
  readonly onClose: () => void
}

/**
 * Simplified plain-Chinese Review Conclusion Modal (matching v3-02).
 * Zero technical IDs or concurrency jargon; clear 2-scope choice & 3-bullet plain impacts.
 */
export function ReviewCorrectionModal({ review, controller: c, onClose }: ReviewCorrectionModalProps) {
  const [scope, setScope] = useState<"history_only" | "live_override">("live_override")
  const [newStatus, setNewStatus] = useState<DataControlReviewStatus>("failed")
  const [newDisposition, setNewDisposition] = useState<DataControlReviewDisposition>("rework")
  const [contentChoice, setContentChoice] = useState<"latest_edit" | "reviewed_material">("latest_edit")
  const [reviewDate, setReviewDate] = useState("")
  const [attendees, setAttendees] = useState("")
  const [minutesText, setMinutesText] = useState("")
  const [reason, setReason] = useState("")
  const [preflight, setPreflight] = useState<DataControlPreflightResult | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const reqSeq = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!review) return
    const defaultScope = review.isCurrentEffective ? "live_override" : "history_only"
    const defaultStatus: DataControlReviewStatus = review.status === "passed" ? "failed" : "passed"
    setScope(defaultScope)
    setNewStatus(defaultStatus)
    setNewDisposition(
      defaultStatus === "failed"
        ? "rework"
        : review.level === "internal"
          ? "to_final"
          : review.kind === "research"
            ? "to_planning"
            : "establish"
    )
    setContentChoice("latest_edit")
    setReviewDate(review.reviewDate || "")
    setAttendees(review.attendees || "")
    setMinutesText(review.minutesText)
    setReason("")
    setError("")
  }, [review])

  useEffect(() => {
    if (!review) return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    const seq = ++reqSeq.current
    setPreparing(true)
    setPreflight(null)
    setError("")
    void c
      .prepareOperation(
        "review_correction",
        [review.id],
        {
          reviewScope: scope,
          newReviewStatus: newStatus,
          newDisposition,
        },
        ac.signal
      )
      .then((res) => {
        if (seq !== reqSeq.current) return
        setPreflight(res)
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return
        if (seq !== reqSeq.current) return
        setError("核对影响范围失败，请重试。")
      })
      .finally(() => {
        if (seq === reqSeq.current) setPreparing(false)
      })
    return () => ac.abort()
  }, [review, scope, newStatus, newDisposition, c])

  if (!review) return null

  const currentConclusionLabel = review.disposition
    ? REVIEW_DISPOSITION_LABELS[review.disposition]
    : REVIEW_STATUS_LABELS[review.status]

  const handleSubmit = async () => {
    if (submitting) return
    if (c.mode === "real" && (!reviewDate || !attendees.trim())) { setError("请填写真实评审日期和参会人员。"); return }
    if (!reason.trim()) {
      setError("请填写修改原因。")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const res = await c.commitReviewCorrection({
        reviewId: review.id,
        scope,
        newStatus,
        newDisposition: newStatus === "pending" ? null : newDisposition,
        contentChoice,
        minutesText,
        reviewDate: c.mode === "real" ? reviewDate : undefined,
        attendees: c.mode === "real" ? attendees.trim() : undefined,
        reason: reason.trim(),
      })
      if (!res.ok) {
        setError(res.message)
        return
      }
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !submitting) onClose() }}>
      <DialogContent className="dc-modal">
        <DialogHeader>
          <DialogTitle>修改评审结论</DialogTitle>
          <DialogDescription>
            {review.taskTitle} · {review.level === "internal" ? "内部评审" : "最终评审"}（{review.businessVersion}）· 负责人：
            {review.owner.name} · 原结论：{currentConclusionLabel}
          </DialogDescription>
        </DialogHeader>

        <div className="dc-modal-body">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="修改范围">
            <label className="dc-radio-card" data-selected={scope === "history_only"}>
              <input
                type="radio"
                name="dc-review-scope"
                className="mt-1 accent-primary"
                checked={scope === "history_only"}
                onChange={() => setScope("history_only")}
              />
              <span className="min-w-0">
                <strong className="block text-sm font-medium">只改记录，不影响现在</strong>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  只纠正这次历史评审的结论或文字，任务当前进度和已发布成果都不变。
                </span>
              </span>
            </label>
            <label className="dc-radio-card" data-selected={scope === "live_override"}>
              <input
                type="radio"
                name="dc-review-scope"
                className="mt-1 accent-primary"
                checked={scope === "live_override"}
                onChange={() => setScope("live_override")}
              />
              <span className="min-w-0">
                <strong className="block text-sm font-medium">重新判定，同步改进度</strong>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  按新结论重新算当前进度（如改不通过会退回重做，原正式成果失效）。
                </span>
              </span>
            </label>
          </div>

          {c.mode === "real" && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">评审日期<input className="dc-control" type="date" value={reviewDate} onChange={e => setReviewDate(e.target.value)} /></label><label className="grid gap-1 text-sm">参会人员<input className="dc-control" value={attendees} onChange={e => setAttendees(e.target.value)} /></label></div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">改为新结论</span>
              <select
                className="dc-control"
                value={newStatus}
                onChange={(e) => {
                  const val = e.target.value as DataControlReviewStatus
                  setNewStatus(val)
                  if (val === "failed") setNewDisposition("rework")
                  else if (review.level === "internal") setNewDisposition("to_final")
                  else setNewDisposition(review.kind === "research" ? "to_planning" : "establish")
                }}
              >
                <option value="passed">通过</option>
                <option value="failed">不通过（退回整改）</option>
              </select>
            </label>

            {newStatus === "passed" && (
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">通过后去向</span>
                <select
                  className="dc-control"
                  value={newDisposition}
                  onChange={(e) => setNewDisposition(e.target.value as DataControlReviewDisposition)}
                >
                  {review.level === "internal" ? (
                    <option value="to_final">进入最终评审</option>
                  ) : review.kind === "research" ? (
                    <>
                      <option value="to_planning">通过，转企划</option>
                      <option value="end">通过，任务结束</option>
                    </>
                  ) : (
                    <>
                      <option value="establish">通过，正式立项</option>
                      <option value="end">通过，任务结束</option>
                    </>
                  )}
                </select>
              </label>
            )}
          </div>

          {scope === "live_override" && review.hasPostReviewEdit && (
            <div className="dc-card-muted flex flex-wrap items-center gap-4 text-xs">
              <span className="font-medium text-foreground">评审后有新修改，保留哪份内容？</span>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="dc-content-choice"
                  className="accent-primary"
                  checked={contentChoice === "latest_edit"}
                  onChange={() => setContentChoice("latest_edit")}
                />
                保留现在最新改的内容
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="dc-content-choice"
                  className="accent-primary"
                  checked={contentChoice === "reviewed_material"}
                  onChange={() => setContentChoice("reviewed_material")}
                />
                退回当时送审的内容
              </label>
            </div>
          )}

          {preparing ? (
            <LoadingIndicator
              className="dc-card-muted py-4"
              label="正在核对本次修改的影响范围…"
              description="核对完成前不能提交，尚未改动任何数据；你可以随时取消。"
            />
          ) : preflight ? (
            <div className={preflight.supported ? "dc-impact-box" : "dc-banner is-warning"}>
              <strong className="block text-sm font-semibold">
                {preflight.supported ? "确认后会同步产生以下变化" : "当前服务暂未支持提交"}
              </strong>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs">
                {preflight.impacts.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">会议纪要内容</span>
            <textarea
              className="dc-control min-h-20"
              placeholder="可补充或修改评审纪要文字…"
              value={minutesText}
              onChange={(e) => setMinutesText(e.target.value)}
            />
          </label>

          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">修改原因（必填）</span>
            <textarea
              className="dc-control min-h-16"
              placeholder="请用简短说明为什么修改本次结论…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={preparing || submitting || !preflight || !preflight.supported}
            onClick={handleSubmit}
          >
            <BusyLabel busy={submitting} busyText="正在提交修改…">
              确认修改
            </BusyLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
