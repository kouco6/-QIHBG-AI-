import type { ReactNode } from "react"
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react"
import { Button } from "./button"
import "./status.css"

const icons = { info: Info, warning: TriangleAlert, danger: CircleAlert, success: CircleCheck, neutral: Info }
export type AlertBannerTone = keyof typeof icons

export interface AlertBannerProps {
  tone?: AlertBannerTone
  title?: ReactNode
  description?: ReactNode
  children?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  live?: boolean
}

export function AlertBanner({
  tone = "info", title, description, children, icon, action, onDismiss, live,
}: AlertBannerProps) {
  const Icon = icons[tone]
  return (
    <div
      data-slot="alert-banner"
      data-tone={tone}
      role={live || tone === "danger" ? "alert" : undefined}
      className={`platform-status-surface platform-status-tone-${tone} flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm`}
    >
      {icon !== null && <span aria-hidden="true" className="mt-0.5 shrink-0">{icon ?? <Icon className="size-4" />}</span>}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="min-w-0 flex-auto space-y-1 wrap-anywhere">
          {title && <div className="font-semibold">{title}</div>}
          {description && <div className="text-foreground">{description}</div>}
          {children && <div className="text-foreground">{children}</div>}
        </div>
        {action && <div className="flex flex-wrap items-center gap-2 text-foreground">{action}</div>}
      </div>
      {onDismiss && (
        <Button type="button" variant="ghost" size="icon-xs" aria-label="关闭提示" onClick={onDismiss}>
          <X />
        </Button>
      )}
    </div>
  )
}
