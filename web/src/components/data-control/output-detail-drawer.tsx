import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, Download, ExternalLink, Upload } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Checkbox } from "@capability-ui/checkbox"
import { BusyLabel } from "@capability-ui/loading-indicator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@capability-ui/sheet"
import type { DataControlController } from "@/hooks/use-data-control"
import type { DataControlOutputRecord } from "@/lib/data-control-types"
import { ContentOverviewCard, DateTimeText, OUTPUT_FORMAT_LABELS, OutputValidityDot } from "./data-control-status"
import { ArtifactContent } from "../task-artifacts"

export interface OutputDetailDrawerProps {
  readonly output: DataControlOutputRecord | null
  readonly controller: DataControlController
  readonly onClose: () => void
  readonly onOpenTaskById: (taskId: string) => void
  readonly onDownloadOutput: (output: DataControlOutputRecord) => void
}

/**
 * Simplified plain-Chinese Output Detail Drawer (matching v3-03).
 * Displays 16:9 slide gallery (planning) or read-only research body, revision history,
 * pinned downstream references, and admin replacement without forced re-review.
 */
export function OutputDetailDrawer({
  output,
  controller: c,
  onClose,
  onOpenTaskById,
  onDownloadOutput,
}: OutputDetailDrawerProps) {
  const [slideIdx, setSlideIdx] = useState(0)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [file, setFile] = useState<File | undefined>()
  const [fileName, setFileName] = useState("")
  const [note, setNote] = useState("")
  const [resubmitReview, setResubmitReview] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    setSlideIdx(0)
    setReplaceOpen(false)
    setFileName("")
    setNote("")
    setResubmitReview(false)
    setError("")
  }, [output?.id])

  if (!output) return null

  const slides = output.slides ?? []
  const currentSlide = slides[slideIdx] ?? null

  const submitReplace = async () => {
    if (submitting) return
    if (!fileName.trim()) {
      setError("请选择或填写要替换的文件名。")
      return
    }
    if (!note.trim()) {
      setError("请填写修改说明。")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const res = await c.commitOutputReplace({
        file,
        outputId: output.id,
        fileName: fileName.trim(),
        note: note.trim(),
        resubmitReview,
      })
      if (!res.ok) {
        setError(res.message)
        return
      }
      setReplaceOpen(false)
      setFileName("")
      setNote("")
      setError("")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side="right" className="dc-drawer">
        <SheetHeader className="dc-drawer-header">
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <SheetTitle className="text-base font-semibold">{output.name}</SheetTitle>
            {output.partition === "formal" && <OutputValidityDot validity={output.validity} />}
          </div>
          <SheetDescription className="text-xs text-muted-foreground">
            {output.businessVersion}
            {output.partition === "formal" ? ` · 第 ${output.outputRevision} 版` : ""}
            {output.adminRevisedUnreviewed ? "（管理员修改，未重审）" : ""} · 负责人：{output.owner.name} ·{" "}
            {OUTPUT_FORMAT_LABELS[output.format]}
          </SheetDescription>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button size="sm" onClick={() => onDownloadOutput(output)}>
              <Download className="size-3.5" />
              下载
            </Button>
            {output.partition === "formal" && (
              <Button size="sm" variant="outline" onClick={() => setReplaceOpen((v) => !v)}>
                <Upload className="size-3.5" />
                替换文件
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => onOpenTaskById(output.taskId)}>
              <ExternalLink className="size-3.5" />
              查看所属任务
            </Button>
          </div>
        </SheetHeader>

        <div className="dc-drawer-body">
          {replaceOpen && (
            <section className="dc-card-muted flex flex-col gap-3">
              <strong className="text-sm font-medium">替换正式成果文件</strong>
              <p className="text-xs text-muted-foreground">
                替换后会生成新的第 {output.outputRevision + 1} 版并保留旧版记录，无需强制重审；其他任务已引用的旧版不会自动被覆盖。
              </p>
              <label className="grid gap-1 text-xs">
                <span>选择文件或输入文件名</span>
                <div className="flex items-center gap-2">
                  <input
                    className="dc-control flex-1"
                    placeholder="例如：2026Q4_净饮机企划案_修正版.pptx"
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                  />
                  <label className="inline-flex h-9 cursor-pointer items-center rounded-lg border bg-card px-3 text-xs hover:bg-muted">
                    选本地文件
                    <input
                      type="file"
                      className="sr-only"
                      accept=".pptx,.pdf,.docx"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) { setFileName(f.name); setFile(f) }
                      }}
                    />
                  </label>
                </div>
              </label>
              <label className="grid gap-1 text-xs">
                <span>修改说明（必填）</span>
                <input
                  className="dc-control"
                  placeholder="例如：修正第 3 页竞品价格对比"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox checked={resubmitReview} onCheckedChange={(v) => setResubmitReview(v === true)} />
                替换后同时发起重新评审（默认不勾，标为「管理员修改，未重审」）
              </label>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" disabled={submitting} onClick={() => setReplaceOpen(false)}>
                  取消
                </Button>
                <Button size="sm" disabled={submitting || c.loading} onClick={submitReplace}>
                  <BusyLabel busy={submitting} busyText="正在上传替换…">
                    确认替换
                  </BusyLabel>
                </Button>
              </div>
            </section>
          )}

          {c.mode === "real" && output.snapshot ? (
            <ArtifactContent value={output.snapshot} owner={output.owner.accountId} />
          ) : currentSlide ? (
            <section className="dc-card-block flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium text-foreground">16:9 幻灯片只读预览</span>
                <div className="flex items-center gap-1.5 dc-tabular">
                  <span>
                    第 {slideIdx + 1} / {slides.length} 页
                  </span>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="上一页"
                    disabled={slideIdx === 0}
                    onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="下一页"
                    disabled={slideIdx >= slides.length - 1}
                    onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>

              <div className="dc-slide-stage">
                <div>
                  <p className="text-xs opacity-75">
                    {output.name} · {output.businessVersion}
                  </p>
                  <h3 className="mt-2 text-lg font-semibold">{currentSlide.title}</h3>
                  <p className="mt-1 text-xs opacity-85">{currentSlide.subtitle}</p>
                </div>
                <ul className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                  {currentSlide.highlights.map((item) => (
                    <li key={item} className="rounded-lg border border-sidebar-border bg-sidebar-accent px-3 py-2">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {slides.map((s, idx) => (
                  <Button
                    key={s.pageNumber}
                    size="sm"
                    variant={idx === slideIdx ? "default" : "outline"}
                    className="h-7 min-w-10 px-2 text-xs dc-tabular"
                    onClick={() => setSlideIdx(idx)}
                  >
                    {String(s.pageNumber).padStart(2, "0")}
                  </Button>
                ))}
              </div>
            </section>
          ) : (
            <section className="dc-card-block flex flex-col gap-3">
              <strong className="text-sm font-medium">内容预览</strong>
              <ContentOverviewCard overview={output.contentOverview} fallbackText={output.previewSummary} />
              {output.researchSections?.map((sec) => (
                <div key={sec.heading} className="dc-card-muted">
                  <h4 className="text-xs font-semibold text-foreground">{sec.heading}</h4>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{sec.body}</p>
                </div>
              ))}
            </section>
          )}

          {output.partition === "formal" && (
            <>
              <section className="dc-card-block flex flex-col gap-2.5">
                <strong className="text-sm font-medium">修改记录</strong>
                {output.revisionHistory.length === 0 ? (
                  <p className="text-xs text-muted-foreground">暂无修改记录。</p>
                ) : (
                  output.revisionHistory.map((rev) => (
                    <div
                      key={rev.revisionNumber}
                      className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs first:border-t-0 first:pt-0"
                    >
                      <div className="flex items-center gap-2">
                        <span className="dc-kind-tag is-planning">第 {rev.revisionNumber} 版</span>
                        <span>{rev.note}</span>
                      </div>
                      <DateTimeText value={rev.createdAt} />
                    </div>
                  ))
                )}
              </section>

              <section className="dc-card-block flex flex-col gap-2.5">
                <strong className="text-sm font-medium">谁引用了这份成果（{output.references.length} 个任务）</strong>
                {output.references.length === 0 ? (
                  <p className="text-xs text-muted-foreground">当前没有其他任务引用这份成果。</p>
                ) : (
                  <>
                    <div className="dc-card-muted text-xs text-muted-foreground">
                      以下任务仍使用原引用版次（不会自动覆盖，由负责人确认后才更新）。
                    </div>
                    {output.references.map((ref) => (
                      <div
                        key={ref.taskId}
                        className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs"
                      >
                        <div>
                          <span className="font-medium text-foreground">{ref.taskTitle}</span>
                          <span className="ml-2 text-muted-foreground">
                            负责人：{ref.ownerName} · 当前引用第 {ref.pinnedRevision} 版
                            {ref.sourceInvalidated
                              ? "（来源已失效）"
                              : ref.hasNewerRevision
                                ? "（已有新版可选更新）"
                                : ""}
                          </span>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-primary"
                          onClick={() => onOpenTaskById(ref.taskId)}
                        >
                          查看
                        </Button>
                      </div>
                    ))}
                  </>
                )}
                <p className="border-t pt-2 text-xs text-muted-foreground">
                  正式成果不能单独删除，如需删除请对所属整条任务移入回收站。
                </p>
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
