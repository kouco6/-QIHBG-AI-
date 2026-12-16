import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import StatusMark from '../bits/Micro/StatusMark/StatusMark.jsx'
import './action-toast.css'

export type ActionToastKind = 'success' | 'error' | 'info' | 'loading'

export interface ActionToastItem {
  readonly id: number
  readonly kind: ActionToastKind
  readonly title: string
  readonly description?: string
  readonly duration: number
}

type Listener = (items: readonly ActionToastItem[]) => void

let seq = 1
let queue: ActionToastItem[] = []
const listeners = new Set<Listener>()

function emit() {
  const snapshot = [...queue]
  listeners.forEach((fn) => fn(snapshot))
}

function push(kind: ActionToastKind, title: string, description?: string, duration?: number): number {
  const id = seq++
  const ms = duration ?? (kind === 'loading' ? 0 : kind === 'error' ? 4600 : 3200)
  queue = [...queue.slice(-2), { id, kind, title, description, duration: ms }]
  emit()
  return id
}

function dismiss(id?: number) {
  queue = id === undefined ? [] : queue.filter((item) => item.id !== id)
  emit()
}

function update(id: number, kind: ActionToastKind, title: string, description?: string, duration?: number) {
  const ms = duration ?? (kind === 'loading' ? 0 : kind === 'error' ? 4600 : 3200)
  const exists = queue.some((item) => item.id === id)
  if (!exists) {
    push(kind, title, description, ms)
    return
  }
  queue = queue.map((item) => (item.id === id ? { ...item, kind, title, description, duration: ms } : item))
  emit()
}

export const actionToast = {
  success: (title: string, description?: string) => push('success', title, description),
  error: (title: string, description?: string) => push('error', title, description),
  info: (title: string, description?: string) => push('info', title, description),
  loading: (title: string, description?: string) => push('loading', title, description, 0),
  update,
  dismiss,
}

function toastTone(kind: ActionToastKind) {
  if (kind === 'success') return { status: 'done' as const, color: 'var(--status-success-fg)' }
  if (kind === 'error') return { status: 'failed' as const, color: 'var(--status-danger-fg)' }
  if (kind === 'loading') return { status: 'running' as const, color: 'var(--primary)' }
  return { status: 'pending' as const, color: 'var(--primary)' }
}

function ToastCard({ item }: { readonly item: ActionToastItem }) {
  const [closing, setClosing] = useState(false)
  const hovered = useRef(false)
  const remaining = useRef(item.duration)
  const startedAt = useRef(0)
  const timer = useRef<number | null>(null)

  const beginClose = () => {
    setClosing(true)
    window.setTimeout(() => dismiss(item.id), 200)
  }

  useEffect(() => {
    if (item.duration <= 0) return
    remaining.current = item.duration
    const schedule = (ms: number) => {
      startedAt.current = Date.now()
      timer.current = window.setTimeout(() => {
        setClosing(true)
        window.setTimeout(() => dismiss(item.id), 200)
      }, ms)
    }
    schedule(remaining.current)
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [item.id, item.duration, item.kind])

  const handleMouseEnter = () => {
    if (item.duration <= 0 || hovered.current) return
    hovered.current = true
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
      remaining.current = Math.max(400, remaining.current - (Date.now() - startedAt.current))
    }
  }

  const handleMouseLeave = () => {
    if (item.duration <= 0 || !hovered.current) return
    hovered.current = false
    startedAt.current = Date.now()
    timer.current = window.setTimeout(() => {
      setClosing(true)
      window.setTimeout(() => dismiss(item.id), 200)
    }, remaining.current)
  }

  const tone = toastTone(item.kind)

  return (
    <div
      role={item.kind === 'error' ? 'alert' : 'status'}
      data-slot="action-toast"
      data-kind={item.kind}
      data-closing={closing ? 'true' : 'false'}
      className="capability-action-toast"
      style={{ '--toast-duration': `${item.duration}ms` } as React.CSSProperties}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <span className="capability-action-toast__icon" aria-hidden="true">
        <StatusMark
          key={item.kind}
          status={tone.status}
          size={19}
          strokeWidth={2.5}
          arcLength={0.72}
          color={tone.color}
          doneColor="var(--status-success-fg)"
          errorColor="var(--status-danger-fg)"
          progress={undefined}
          label={undefined}
          style={undefined}
        />
      </span>
      <span className="capability-action-toast__body">
        <span className="capability-action-toast__title">{item.title}</span>
        {item.description && <span className="capability-action-toast__desc">{item.description}</span>}
      </span>
      {item.kind !== 'loading' && (
        <button
          type="button"
          className="capability-action-toast__close"
          aria-label="关闭通知"
          onClick={beginClose}
        >
          <X className="size-3.5" />
        </button>
      )}
      {item.duration > 0 && <span className="capability-action-toast__fuse" aria-hidden="true" />}
    </div>
  )
}

/** Global tokenized toast host powered by StatusMark. Mount once at platform root. */
export function ActionToastHost() {
  const [items, setItems] = useState<readonly ActionToastItem[]>(() => [...queue])

  useEffect(() => {
    listeners.add(setItems)
    return () => {
      listeners.delete(setItems)
    }
  }, [])

  if (items.length === 0) return null

  return (
    <div className="capability-toast-host" aria-live="polite" aria-label="操作反馈通知">
      {items.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </div>
  )
}
