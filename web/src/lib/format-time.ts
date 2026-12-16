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
