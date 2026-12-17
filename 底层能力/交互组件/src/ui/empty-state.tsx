import type { ReactNode } from "react"
import { CircleAlert, Inbox, SearchX } from "lucide-react"
import { cn } from "cn"
import { Button } from "./button"

const icons = { empty: Inbox, filter: SearchX, error: CircleAlert }

export interface EmptyStateProps {
  kind?: "empty" | "filter" | "error"
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  onReset?: () => void
  resetLabel?: string
  compact?: boolean
  framed?: boolean
}

export function EmptyState({
  kind = "empty", title, description, icon, action, onReset, resetLabel = "清空全部筛选",
  compact = false, framed = true,
}: EmptyStateProps) {
  const Icon = icons[kind]
  return (
    <div data-slot="empty-state" data-kind={kind} className={cn(
      "flex min-w-0 flex-col items-center gap-3 text-center wrap-anywhere",
      compact ? "px-4 py-6" : "px-6 py-9",
      framed && "rounded-xl border border-border bg-card"
    )}>
      <div aria-hidden="true" className={cn(
        "grid size-10 place-items-center rounded-xl border border-border bg-muted/70",
        kind === "error" ? "text-destructive" : "text-primary"
      )}>
        {icon ?? <Icon className="size-5" />}
      </div>
      <div className="max-w-md space-y-1">
        <div className="text-sm font-semibold text-foreground">{title}</div>
        {description && <div className="text-sm text-muted-foreground">{description}</div>}
      </div>
      {(onReset || action) && (
        <div className="flex flex-wrap justify-center gap-2">
          {onReset && <Button type="button" variant="outline" onClick={onReset}>{resetLabel}</Button>}
          {action}
        </div>
      )}
    </div>
  )
}
