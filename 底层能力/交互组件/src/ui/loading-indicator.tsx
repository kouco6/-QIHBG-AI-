import { cn } from 'cn'
import { useSyncExternalStore } from 'react'
import StatusMark from '../bits/Micro/StatusMark/StatusMark.jsx'
import './loading-indicator.css'

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'
const readReducedMotion = () => window.matchMedia(reducedMotionQuery).matches
function subscribeReducedMotion(onChange: () => void) {
  const media = window.matchMedia(reducedMotionQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export interface LoadingIndicatorProps {
  readonly status?: 'pending' | 'running' | 'done' | 'failed' | 'cancelled'
  readonly label?: string
  readonly description?: string
  readonly compact?: boolean
  readonly announce?: boolean
  readonly className?: string
}

/** Shared operation status animation from the existing StatusMark library. */
export function LoadingIndicator({ status = 'running', label = '请稍候…', description, compact = false, announce = true, className }: LoadingIndicatorProps) {
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => true)
  return (
    <span data-slot="loading-indicator" data-status={status} role={announce ? 'status' : undefined} aria-live={announce ? 'polite' : undefined}
      className={cn('capability-loading-indicator flex items-center gap-3', className)}>
      <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center', compact ? 'text-inherit' : 'size-12 rounded-full', !compact && (status === 'done' ? 'bg-[var(--status-success-fg)]/10 text-[var(--status-success-fg)]' : status === 'failed' ? 'bg-[var(--status-danger-fg)]/10 text-[var(--status-danger-fg)]' : 'bg-primary/10 text-primary'))}>
        {/* The library reads the preference on mount; remount only its decorative mark when it changes. */}
        <StatusMark key={reducedMotion ? 'reduced' : 'animated'} status={status} size={compact ? 16 : 30} strokeWidth={2.5} arcLength={0.72}
          color="currentColor" doneColor="var(--status-success-fg)" errorColor="var(--status-danger-fg)"
          progress={undefined} label={undefined} style={undefined} />
      </span>
      <span className={cn('min-w-0', description && 'grid gap-1')}>
        <span className={compact ? undefined : 'text-sm font-medium'}>{label}</span>
        {description && <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>}
      </span>
    </span>
  )
}

export interface BusyLabelProps {
  readonly busy: boolean
  readonly busyText?: string
  readonly children: React.ReactNode
}

/** Inline button content that switches cleanly into a compact StatusMark spinner while busy. */
export function BusyLabel({ busy, busyText = '处理中…', children }: BusyLabelProps) {
  if (!busy) return <>{children}</>
  return <LoadingIndicator compact announce={false} label={busyText} />
}
