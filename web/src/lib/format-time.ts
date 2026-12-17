const shanghaiMinute = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const shanghaiSecond = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/
const ALREADY_CLEAN_RE = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?$/

function parseDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const raw = value.trim()
  if (!raw || DATE_ONLY_RE.test(raw) || ALREADY_CLEAN_RE.test(raw)) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

function partsToString(formatter: Intl.DateTimeFormat, date: Date, withSeconds: boolean): string {
  const map: Record<string, string> = {}
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value
  }
  const base = `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}`
  return withSeconds ? `${base}:${map.second}` : base
}

/** Format ISO-8601 / epoch timestamps into Beijing time `YYYY-MM-DD HH:mm`. Date-only values stay `YYYY-MM-DD`. */
export function formatDateTime(value?: string | number | null, fallback = '未记录'): string {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    if (DATE_ONLY_RE.test(trimmed)) return trimmed
    if (ALREADY_CLEAN_RE.test(trimmed)) return trimmed.slice(0, 16)
  }
  const date = parseDate(value)
  if (!date) return typeof value === 'string' ? value : fallback
  return partsToString(shanghaiMinute, date, false)
}

/** Format ISO-8601 / epoch timestamps into Beijing time `YYYY-MM-DD HH:mm:ss` for hover tooltips. */
export function formatDateTimeFull(value?: string | number | null, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    if (DATE_ONLY_RE.test(trimmed) || ALREADY_CLEAN_RE.test(trimmed)) return trimmed
  }
  const date = parseDate(value)
  if (!date) return typeof value === 'string' ? value : fallback
  return partsToString(shanghaiSecond, date, true)
}

type TimeValue = string | number | null | undefined

export function formatDate(value?: TimeValue, fallback = '—'): string {
  const formatted = formatDateTime(value, '')
  return ALREADY_CLEAN_RE.test(formatted) ? formatted.slice(0, 10) : formatted || fallback
}

export function currentShanghaiDay(): string {
  return formatDate(Date.now())
}

function localMinute(value: TimeValue | Date): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : partsToString(shanghaiMinute, value, false)
  const formatted = formatDateTime(value, '')
  return DATE_ONLY_RE.test(formatted) ? formatted + ' 00:00' : formatted
}

export function formatClock(value?: TimeValue | Date, fallback = ''): string {
  const formatted = localMinute(value)
  return ALREADY_CLEAN_RE.test(formatted) ? formatted.slice(11, 16) : formatted || fallback
}

export function formatMonthDayTime(value?: TimeValue | Date, fallback = ''): string {
  const formatted = localMinute(value)
  if (!ALREADY_CLEAN_RE.test(formatted)) return formatted || fallback
  return formatted.slice(5).replace('-', '/')
}

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay === 1) return '昨天'
  if (diffDay < 30) return `${diffDay}天前`
  return `${Math.floor(diffDay / 30)}个月前`
}

// 保留模板列表和调研历史原有的斜杠日期与秒级本地化展示。
export function formatListTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? date.toString() : shanghaiMinute.format(date)
}

const shanghaiDay = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function formatListDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? date.toString() : shanghaiDay.format(date)
}

export function formatHistoryTime(value: string | number, timeZone = 'Asia/Shanghai'): string {
  return new Date(value).toLocaleString('zh-CN', { timeZone, hour12: false })
}
