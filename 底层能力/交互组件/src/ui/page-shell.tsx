import type { ComponentProps, ReactNode } from "react"
import { cn } from "cn"
import { Button } from "./button"
import { PageHeader } from "./page-header"

type HeaderProps = ComponentProps<typeof PageHeader>

export interface ListPageShellProps extends HeaderProps {
  banner?: ReactNode
  metrics?: ReactNode
  toolbar?: ReactNode
  count?: ReactNode
  selectedCount?: number
  bulkActions?: ReactNode
  onClearSelection?: () => void
  footer?: ReactNode
  children: ReactNode
  className?: string
}

export function ListPageShell({
  banner, metrics, toolbar, count, selectedCount = 0, bulkActions, onClearSelection,
  footer, children, className, ...header
}: ListPageShellProps) {
  const bulk = selectedCount > 0 && Boolean(bulkActions)
  return (
    <div className={cn("capability-page", className)}>
      <PageHeader {...header} />
      {banner}
      {metrics}
      <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
        {(bulk || toolbar != null || count != null) && (
          <div className={cn("flex flex-wrap items-center gap-2 border-b border-border px-4 py-3", bulk && "bg-muted/50")}>
            {bulk ? (
              <>
                <span role="status" className="text-sm font-medium tabular-nums">已选 {selectedCount} 项</span>
                {bulkActions}
                {onClearSelection && (
                  <Button type="button" size="sm" variant="ghost" onClick={onClearSelection}>取消选择</Button>
                )}
              </>
            ) : toolbar}
            {count != null && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{count}</span>}
          </div>
        )}
        {children}
        {footer != null && <div className="border-t border-border px-4 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export interface SplitWorkspaceShellProps extends Partial<HeaderProps> {
  banner?: ReactNode
  sidebar: ReactNode
  sidebarLabel?: string
  sidebarWidth?: "sm" | "md"
  sidebarFramed?: boolean
  children: ReactNode
}

export function SplitWorkspaceShell({
  banner, sidebar, sidebarLabel, sidebarWidth = "sm", sidebarFramed = true, children,
  title, ...header
}: SplitWorkspaceShellProps) {
  return (
    <div className="capability-page">
      {title && <PageHeader title={title} {...header} />}
      {banner}
      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
        <aside aria-label={sidebarLabel} className={cn(
          "max-h-60 shrink-0 overflow-y-auto lg:max-h-none",
          sidebarWidth === "sm" ? "lg:w-52" : "lg:w-64",
          sidebarFramed && "rounded-xl border border-border bg-card p-2.5"
        )}>
          {sidebar}
        </aside>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  )
}
