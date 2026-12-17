import type { ReactNode } from "react"
import { cn } from "cn"
import "./status.css"

export interface MetricCardProps {
  label: ReactNode
  value: ReactNode
  meta?: ReactNode
  badge?: ReactNode
  icon?: ReactNode
  active?: boolean
  activeLabel?: ReactNode
  onSelect?: () => void
  disabled?: boolean
  className?: string
}

export function MetricCard({
  label, value, meta, badge, icon, active = false, activeLabel = "筛选中", onSelect, disabled, className,
}: MetricCardProps) {
  const classes = cn(
    "platform-metric-card flex min-w-0 flex-col gap-2 rounded-xl border bg-card px-3 py-4 text-left wrap-anywhere xl:px-4",
    active ? "is-active border-primary" : "border-border",
    onSelect && "cursor-pointer transition-shadow duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
    className
  )
  const content = (
    <>
      <span className="flex min-h-5 w-full flex-wrap items-center gap-1">
        {icon != null && <span aria-hidden="true" className="text-primary">{icon}</span>}
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {active && activeLabel != null && (
          <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-xs font-semibold text-primary">{activeLabel}</span>
        )}
      </span>
      <span className="flex w-full flex-wrap items-center justify-between gap-2">
        <span className="text-2xl font-bold tracking-tight tabular-nums text-foreground">{value}</span>
        {badge}
      </span>
      {meta != null && <span className="mt-auto text-xs text-muted-foreground tabular-nums">{meta}</span>}
    </>
  )
  return onSelect ? (
    <button type="button" aria-pressed={active} disabled={disabled} onClick={onSelect} className={classes}>
      {content}
    </button>
  ) : <div className={classes}>{content}</div>
}

export interface MetricGridProps {
  columns?: 2 | 3 | 4
  children: ReactNode
  className?: string
}

export function MetricGrid({ columns = 4, children, className }: MetricGridProps) {
  return (
    <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2", columns === 3 && "lg:grid-cols-3",
      columns === 4 && "lg:grid-cols-4", className)}>
      {children}
    </div>
  )
}
