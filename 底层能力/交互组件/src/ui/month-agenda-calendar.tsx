import { Button } from './button'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import './month-agenda-calendar.css'

export type MonthAgendaEvent = { id: string; title: string; startDate: string; endDate: string }

/** Compact month grid; callers own the day agenda and event detail surfaces. */
export function MonthAgendaCalendar({ month, events, today, onEvent, onDay, onMonthChange, showMonthNavigation = true }: {
  month: string; events: MonthAgendaEvent[]; today: string
  onEvent: (id: string) => void; onDay: (date: string) => void
  onMonthChange: (month: string) => void
  showMonthNavigation?: boolean
}) {
  const [year, number] = month.split('-').map(Number)
  const offset = (new Date(year, number - 1, 1).getDay() + 6) % 7
  const days = new Date(year, number, 0).getDate()
  const shift = (delta: number) => {
    const date = new Date(year, number - 1 + delta, 1)
    if (date.getFullYear() >= 1900 && date.getFullYear() <= 9999) onMonthChange(`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`)
  }
  return <div className="month-agenda" role="region" aria-label={`${month}展会日历`}>
    <div className="month-agenda-sticky">
    {showMonthNavigation && <div className="month-agenda-heading"><h2>{year}年{number}月</h2><div><Button variant="ghost" size="sm" onClick={() => onMonthChange(today.slice(0,7))}>日历本月</Button><Button variant="outline" size="icon" aria-label="日历上个月" onClick={() => shift(-1)}><ChevronLeft /></Button><Button variant="outline" size="icon" aria-label="日历下个月" onClick={() => shift(1)}><ChevronRight /></Button></div></div>}
    <div className="month-agenda-week">{['周一','周二','周三','周四','周五','周六','周日'].map(day => <span key={day}>{day}</span>)}</div>
    </div>
    <div className="month-agenda-grid">{Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, index) => {
      const day = index - offset + 1
      if (day < 1 || day > days) return <div key={index} className="month-agenda-day month-agenda-outside" aria-hidden="true" />
      const date = `${month}-${String(day).padStart(2,'0')}`
      const items = events.filter(event => event.startDate <= date && event.endDate >= date)
      return <div key={date} className="month-agenda-day" data-date={date}>
        <button className="month-agenda-number" aria-label={`${date}，${items.length}场展会`} aria-current={date === today ? 'date' : undefined} onClick={() => onDay(date)}>{day}</button>
        <div className="month-agenda-events">{items.slice(0,2).map(event => <button key={event.id} className="month-agenda-event" title={event.title} onClick={() => onEvent(event.id)}><span aria-hidden="true" />{event.title}</button>)}</div>
        {items.length > 2 && <Button variant="ghost" size="sm" className="month-agenda-more" aria-label={`${date} 查看当天全部${items.length}场展会`} onClick={() => onDay(date)}>查看全部 {items.length} 场</Button>}
      </div>
    })}</div>
  </div>
}
