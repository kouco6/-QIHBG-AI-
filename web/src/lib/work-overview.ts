export type Period = 'day' | 'week' | 'month' | 'year' | 'custom'
export type ViewMode = 'single' | 'span' | 'compare'
export type Range = {s: string; e: string}
export type History = {at: string; date: string; action: string; label: string; key: boolean; stage: string; version: string; due: string | null; known: boolean}
export type WorkTask = {id: string; flow: string; name: string; kind: string; type: string; created: string; history: History[]}
export type WorkPublication = {id: string; project: string; name: string; taskName: string; kind: string; version: string; round: number; date: string; at: string; format: string; review: string}
export type WorkProduction = {id: string; project: string; name: string; filename: string; kind: string; pages: number; date: string}
export type WorkFacts = {today: string; asOf: string; timezone: string; tasks: WorkTask[]; publications: WorkPublication[]; production: WorkProduction[]; scope: string; limitations: string[]}
export type TimeSelection = {period: Period; mode: ViewMode; anchor: string; start: string; end: string; spanStart: string; spanEnd: string; compare: string[]; focus: string}
const date = (s: string) => new Date(s + 'T00:00:00Z')
const iso = (d: Date) => d.toISOString().slice(0, 10)
export const days = (s: string, e: string) => Math.round((date(e).getTime() - date(s).getTime()) / 86400000)
export const shift = (s: string, n: number) => {const d = date(s); d.setUTCDate(d.getUTCDate() + n); return iso(d)}
export const shortDate = (s: string) => s.slice(5).replace('-', '/')
export const stageNames: Record<string, string> = {research: '调研中', planning: '企划中', internal: '内部评审', final: '最终评审', done: '已完成', paused: '已暂停', unknown: '历史待核实', uncreated: '尚未创建'}
export const stageColor: Record<string, string> = {research: 'var(--p-blue)', planning: 'var(--p-blue)', internal: 'var(--p-purple)', final: 'var(--p-deep)', done: 'var(--p-green)', paused: 'var(--status-danger-fg)', unknown: 'var(--p-muted)'}
export function unitRange(s: string, p: Period): Range {
  const d = date(s), y = d.getUTCFullYear(), m = d.getUTCMonth()
  if (p === 'week') {const start = shift(s, -((d.getUTCDay() + 6) % 7)); return {s: start, e: shift(start, 6)}}
  if (p === 'month') return {s: iso(new Date(Date.UTC(y, m, 1))), e: iso(new Date(Date.UTC(y, m + 1, 0)))}
  if (p === 'year') return {s: `${y}-01-01`, e: `${y}-12-31`}
  return {s, e: s}
}
export function moveUnit(s: string, n: number, p: Period) {
  const d = date(unitRange(s, p).s)
  if (p === 'month') d.setUTCMonth(d.getUTCMonth() + n)
  else if (p === 'year') d.setUTCFullYear(d.getUTCFullYear() + n)
  else d.setUTCDate(d.getUTCDate() + n * (p === 'week' ? 7 : 1))
  return d.getUTCFullYear() < 1900 || d.getUTCFullYear() > 9998 ? s : iso(d)
}
export function inputValue(s: string, p: Period) {
  if (p === 'month') return s.slice(0, 7)
  if (p === 'year') return s.slice(0, 4)
  if (p !== 'week') return s
  const monday = unitRange(s, 'week').s, thursday = date(shift(monday, 3)), year = thursday.getUTCFullYear()
  const first = unitRange(`${year}-01-04`, 'week').s
  return `${year}-W${String(Math.round(days(first, monday) / 7) + 1).padStart(2, '0')}`
}
export function fromInput(value: string, p: Period): string | null {
  let s = value
  if (p === 'year') s = /^\d{4}$/.test(value) ? value + '-01-01' : ''
  if (p === 'month') s = /^\d{4}-\d{2}$/.test(value) ? value + '-01' : ''
  if (p === 'week') {
    const m = /^(\d{4})-W(\d{2})$/.exec(value)
    if (!m || +m[1] < 1900 || +m[1] > 9998 || +m[2] < 1 || +m[2] > 53) return null
    s = shift(unitRange(`${m[1]}-01-04`, 'week').s, (+m[2] - 1) * 7)
    return inputValue(s, p) === value ? s : null
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || +s.slice(0, 4) < 1900 || +s.slice(0, 4) > 9998 || !Number.isFinite(date(s).getTime())) return null
  return iso(date(s)) === s ? s : null
}
export function initialSelection(today: string, period: Period = 'week', mode: ViewMode = 'single'): TimeSelection {
  const count = period === 'day' ? 7 : period === 'week' ? 4 : 3, current = unitRange(today, period)
  return {period, mode, anchor: today, start: current.s, end: current.e, spanStart: moveUnit(today, 1 - count, period), spanEnd: today,
    compare: [-2, -1, 0].map(n => moveUnit(today, n, period)), focus: current.s}
}
export const compareRanges = (t: TimeSelection) => [...new Map(t.compare.map(s => {const r = unitRange(s, t.period); return [r.s, r]})).values()].sort((a, b) => a.s.localeCompare(b.s))
export function selectedRange(t: TimeSelection): Range {
  if (t.period === 'custom') return {s: t.start, e: t.end}
  if (t.mode === 'span') return {s: unitRange(t.spanStart, t.period).s, e: unitRange(t.spanEnd, t.period).e}
  if (t.mode === 'compare') {const ranges = compareRanges(t); return ranges.find(r => r.s === t.focus) || ranges[ranges.length - 1]}
  return unitRange(t.anchor, t.period)
}
export function at(task: WorkTask, cutoff: string): Pick<History, 'stage' | 'version' | 'due' | 'known'> {
  if (task.created > cutoff) return {stage: 'uncreated', version: '—', due: null, known: true}
  return task.history.findLast(h => h.date <= cutoff) || {stage: 'unknown', version: '—', due: null, known: false}
}
export const eventsIn = (t: WorkTask, r: Range) => t.history.filter(h => h.date >= r.s && h.date <= r.e)
export const nextStep = (stage: string) => ({research: '完善调研材料，准备内部评审', planning: '完善企划内容，准备内部评审', internal: '等待内部评审结论', final: '等待最终评审结论', paused: '恢复后继续任务', done: '查看已固化的正式成果', unknown: '核实任务历史'}[stage] || '—')
export function calculate(facts: WorkFacts, range: Range) {
  const cut = range.e < facts.today ? range.e : facts.today, valid = !!fromInput(range.s, 'day') && !!fromInput(range.e, 'day') && range.s <= range.e
  const active = valid && range.s <= facts.today
  const tasks = active ? facts.tasks.filter(t => t.created <= cut) : [], r = {s: range.s, e: cut}
  const results = active ? facts.publications.filter(p => p.date >= range.s && p.date <= cut) : []
  const moved = tasks.filter(t => eventsIn(t, r).some(h => h.key))
  const unknown = tasks.filter(t => !at(t, cut).known)
  const stock = tasks.filter(t => at(t, cut).known && at(t, cut).stage !== 'done')
  const overdue = stock.filter(t => {const s = at(t, cut); return s.stage !== 'paused' && s.due && s.due < cut})
  const production = active ? facts.production.filter(p => p.date >= range.s && p.date <= cut) : []
  return {...range, cut, valid, future: valid && !active, results, moved, stock, overdue, unknown, production}
}
export function chartRanges(t: TimeSelection, r: Range): (Range & {label: string})[] {
  if (r.s > r.e) return []
  if (t.mode === 'compare' && t.period !== 'custom') return compareRanges(t).map(x => ({...x, label: periodLabel(x, t.period)}))
  const p = t.mode === 'span' && t.period !== 'custom' ? t.period : t.period === 'year' ? 'month' : 'day'
  const first = unitRange(r.s, p).s, a = date(first), b = date(r.e)
  const count = p === 'year' ? b.getUTCFullYear() - a.getUTCFullYear() + 1 : p === 'month' ? (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1 : Math.ceil((days(first, r.e) + 1) / (p === 'week' ? 7 : 1))
  const step = Math.max(1, Math.ceil(count / 12)), result = []
  for (let i = 0; i < count; i += step) {
    const start = unitRange(moveUnit(first, i, p), p), end = unitRange(moveUnit(first, Math.min(count - 1, i + step - 1), p), p)
    const label = p === 'year' ? start.s.slice(0, 4) : p === 'month' ? start.s.slice(0, 7).replace('-', '/') : shortDate(start.s)
    result.push({s: start.s < r.s ? r.s : start.s, e: end.e > r.e ? r.e : end.e, label: label + (step > 1 ? '—' + shortDate(end.e) : '')})
  }
  return result
}
export const periodLabel = (r: Range, p: Period) => p === 'year' ? r.s.slice(0, 4) + '年' : p === 'month' ? r.s.slice(0, 7).replace('-', '年') + '月' : p === 'week' ? `${r.s}—${shortDate(r.e)}` : r.s
