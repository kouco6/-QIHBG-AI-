import type { ReactNode } from "react"
import { cn } from "cn"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet"

export interface DetailDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  badges?: ReactNode
  description?: ReactNode
  headerExtra?: ReactNode
  tabs?: ReactNode
  children: ReactNode
  leadingFooter?: ReactNode
  footer?: ReactNode
  size?: "sm" | "default" | "lg"
  side?: "right" | "left"
  busy?: boolean
}

const widths = {
  sm: "data-[side=right]:sm:max-w-md data-[side=left]:sm:max-w-md",
  default: "data-[side=right]:sm:max-w-lg data-[side=left]:sm:max-w-lg",
  lg: "data-[side=right]:sm:max-w-2xl data-[side=left]:sm:max-w-2xl",
}

export function DetailDrawer({
  open, onOpenChange, title, badges, description, headerExtra, tabs, children,
  leadingFooter, footer, size = "default", side = "right", busy = false,
}: DetailDrawerProps) {
  function guardClose(event: Event) {
    if (busy) event.preventDefault()
  }

  return (
    <Sheet open={open} onOpenChange={next => { if (next || !busy) onOpenChange(next) }}>
      <SheetContent
        side={side}
        showCloseButton={!busy}
        aria-busy={busy}
        {...(description == null && { "aria-describedby": undefined })}
        onEscapeKeyDown={guardClose}
        onInteractOutside={guardClose}
        className={cn("gap-0 data-[side=right]:w-full data-[side=left]:w-full", widths[size])}
      >
        <header className="shrink-0 space-y-2 border-b border-border p-4">
          <div className="flex flex-wrap items-center gap-2 pr-9">
            <SheetTitle className="wrap-anywhere">{title}</SheetTitle>
            {badges}
          </div>
          {description != null && <SheetDescription>{description}</SheetDescription>}
          {headerExtra}
        </header>
        {tabs != null && <div className="shrink-0 border-b border-border bg-muted/40 px-4 py-2">{tabs}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {(leadingFooter != null || footer != null) && (
          <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/50 px-4 py-3">
            {leadingFooter}
            {footer != null && <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{footer}</div>}
          </footer>
        )}
      </SheetContent>
    </Sheet>
  )
}
