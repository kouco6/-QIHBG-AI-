import { useRef, useState, type ReactNode } from "react"
import { CircleCheck, TriangleAlert } from "lucide-react"
import { cn } from "cn"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog"
import { Button } from "./button"
import { BusyLabel } from "./loading-indicator"
import { AlertBanner } from "./alert-banner"

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  summary?: ReactNode
  children?: ReactNode
  tone?: "default" | "danger"
  icon?: ReactNode
  confirmLabel?: ReactNode
  cancelLabel?: ReactNode
  busy?: boolean
  busyText?: string
  confirmDisabled?: boolean
  onConfirm: () => void | Promise<unknown>
}

export function ConfirmDialog({
  open, onOpenChange, title, description, summary, children, tone = "default", icon,
  confirmLabel = "确认", cancelLabel = "取消", busy = false, busyText = "正在处理…",
  confirmDisabled, onConfirm,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const lock = useRef(false)
  const isBusy = busy || pending
  const danger = tone === "danger"
  const Icon = danger ? TriangleAlert : CircleCheck

  async function confirm() {
    if (lock.current || isBusy || confirmDisabled) return
    lock.current = true
    setFailed(false)
    try {
      const result = onConfirm()
      if (result) {
        setPending(true)
        await result
      }
    } catch {
      setFailed(true)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  function changeOpen(next: boolean) {
    if (!next && (isBusy || lock.current)) return
    setFailed(false)
    onOpenChange(next)
  }

  function guardDismiss(event: Event) {
    if (isBusy || lock.current) event.preventDefault()
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!isBusy}
        onEscapeKeyDown={guardDismiss}
        onInteractOutside={guardDismiss}
        {...(!description && { "aria-describedby": undefined })}
      >
        <DialogHeader className="flex-row items-start gap-3 pr-6">
          <div aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-lg",
            danger ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
            {icon ?? <Icon className="size-5" />}
          </div>
          <div className="min-w-0 space-y-1.5 wrap-anywhere">
            <DialogTitle className="leading-snug">{title}</DialogTitle>
            {description && <DialogDescription asChild><div>{description}</div></DialogDescription>}
          </div>
        </DialogHeader>
        {summary && <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs wrap-anywhere">{summary}</div>}
        {children}
        {failed && <AlertBanner tone="danger" description="操作未完成，请重试。" />}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={isBusy} onClick={() => changeOpen(false)}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant="default"
            className={danger ? "bg-destructive text-primary-foreground hover:bg-destructive/90" : undefined}
            disabled={isBusy || confirmDisabled}
            aria-busy={isBusy}
            onClick={confirm}
          >
            <BusyLabel busy={isBusy} busyText={busyText}>{confirmLabel}</BusyLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
