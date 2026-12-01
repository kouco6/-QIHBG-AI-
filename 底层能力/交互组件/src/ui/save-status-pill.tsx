import { AlertTriangle, CheckCircle2, CloudOff, History, Loader2, CircleDot } from 'lucide-react'
import './save-status-pill.css'

export type SavePillState = 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict' | 'error' | 'recovery'

function formatClock(value?: string | number | null): string {
  if (!value) return ''
  const dt = new Date(value)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toLocaleTimeString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function SaveStatusPill({
  state,
  lastSavedAt,
  detail,
  onClick,
  className = '',
}: {
  state: SavePillState
  lastSavedAt?: string | number | null
  detail?: string
  onClick?: () => void
  className?: string
}) {
  const clock = formatClock(lastSavedAt)
  let label = '已保存'
  let icon = <CheckCircle2 className="size-3.5" aria-hidden="true" />

  if (state === 'saved') {
    label = clock ? `已保存 ${clock}` : '已保存'
  } else if (state === 'saving') {
    label = '正在保存…'
    icon = <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
  } else if (state === 'dirty') {
    label = '待保存'
    icon = <CircleDot className="size-3.5" aria-hidden="true" />
  } else if (state === 'offline') {
    label = '网络已断开，已暂存在本机'
    icon = <CloudOff className="size-3.5" aria-hidden="true" />
  } else if (state === 'conflict') {
    label = '内容有更新冲突'
    icon = <AlertTriangle className="size-3.5" aria-hidden="true" />
  } else if (state === 'error') {
    label = '保存已暂停'
    icon = <AlertTriangle className="size-3.5" aria-hidden="true" />
  } else if (state === 'recovery') {
    label = '待核对本机副本'
    icon = <History className="size-3.5" aria-hidden="true" />
  }

  const title =
    detail ||
    (state === 'saved'
      ? `已保存至云端${clock ? ' ' + clock : ''} · 点击查看历史版本（Ctrl+S 立即保存）`
      : state === 'offline'
        ? '网络断开期间内容持续保存在本机，联网后将自动续传'
        : state === 'conflict'
          ? '检测到其他窗口或设备更新了内容，点击对比并选择保留版本'
          : '点击查看历史版本或立即保存（Ctrl+S）')

  return (
    <button
      type="button"
      role="status"
      data-slot="save-status-pill"
      data-state={state}
      title={title}
      onClick={onClick}
      className={`save-status-pill${className ? ' ' + className : ''}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}
