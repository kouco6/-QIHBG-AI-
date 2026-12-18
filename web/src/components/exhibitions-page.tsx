import { Form } from "radix-ui"
import { MonthAgendaCalendar } from "@capability-ui/month-agenda-calendar"
import { PageHeader, PageToolbar } from "@capability-ui/page-header"
import { PageSearch } from "@capability-ui/page-search"
import { SegmentedControl } from "@capability-ui/segmented-control"
import { CalendarDays as PlanningHomeIcon } from "lucide-react"
import {StatusBadge} from '@capability-ui/status-badge'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { CalendarDays, ChevronLeft, ChevronRight, Download, List, Plus, RefreshCw, Trash2, Upload } from "lucide-react"
import { Button } from "@capability-ui/button"
import { BusyLabel } from "@capability-ui/loading-indicator"
import { actionToast } from "@capability-ui/action-toast"
import { Badge } from "@capability-ui/badge"
import { Input } from "@capability-ui/input"
import { Textarea } from "@capability-ui/textarea"
import { Select } from "@capability-ui/select"
import { Checkbox } from "@capability-ui/checkbox"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@capability-ui/dialog"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@capability-ui/sheet"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import { platformApi, PlatformApiError } from "@/lib/platform-api"
import type { LeaveGuard } from "./templates-page"
import "./planning-pages.css"

const API = "/platform/v2/exhibitions"
const fields = ["name", "industry", "venue", "city", "reason", "level", "content", "scaleRaw", "area", "visitors", "exhibitorCount", "exhibitors", "website", "websiteRaw", "sourceCategory", "sourceNumber", "source", "sourceRow"] as const
type Field = typeof fields[number]
type Exhibition = Record<Field, string> & { id?: string; revision?: number; group: string; rating: number | null; schedule: string; startDate: string; endDate: string; topicIds: string[]; archived?: boolean; warnings?: string[]; updatedAt?: string; updatedBy?: string }
type Topic = { id: string; name: string; revision: number }
type Catalog = { items: Exhibition[]; topics: Topic[]; canManage: boolean }
type ImportResult = { added: number; skipped: number; failed: number; months?: string[]; errors: { row: string; message: string }[]; warnings: { row: string; message: string }[] }
const labels: Record<Field, string> = { name: "展会名称", industry: "展会分类", venue: "展会展馆", city: "城市", reason: "推荐理由", level: "级别", content: "主要内容", scaleRaw: "展会规模（原文）", area: "展览面积", visitors: "观众数量 / 预计观众", exhibitorCount: "参展商数量", exhibitors: "参展商（原文）", website: "官网", websiteRaw: "原表网站", sourceCategory: "原表分类", sourceNumber: "原表序号", source: "来源", sourceRow: "来源行" }
const schedules = [{ value: "scheduled", label: "正常" }, { value: "postponed", label: "延期" }, { value: "cancelled", label: "取消" }, { value: "tbd", label: "日期待定" }]
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date())
const message = (e: unknown) => e instanceof Error ? e.message : "操作失败，请重试。"
const post = <T,>(path: string, body: object) => platformApi<T>(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const blank = (): Exhibition => ({ ...Object.fromEntries(fields.map(k => [k, ""])) as Record<Field, string>, group: "推荐", rating: null, schedule: "scheduled", startDate: "", endDate: "", topicIds: [] })
const dates = (e: Exhibition) => e.startDate ? `${e.startDate} — ${e.endDate}` : "日期待定"
const websiteLink = (url: string, compact = false) => /^https?:\/\//i.test(url || "") ? <a className="break-all text-primary underline" href={url} target="_blank" rel="noreferrer">{compact ? "访问官网" : url}</a> : url || "/"
const stars = (rating: number | null) => rating ? <span className="whitespace-nowrap text-primary" aria-label={`${rating} 星`}>{"★".repeat(rating)}</span> : <span aria-label="未填写推荐度">/</span>
const defaultHiddenColumns = ["sourceNumber", "exhibitors", "scale", "website"]

export function ExhibitionsPage({ registerGuard }: { registerGuard: (guard: LeaveGuard | null) => void }) {
  const [catalog, setCatalog] = useState<Catalog>({ items: [], topics: [], canManage: false })
  const [controlsTarget, setControlsTarget] = useState<HTMLSpanElement | null>(null)
  const [selectionTarget, setSelectionTarget] = useState<HTMLDivElement | null>(null)
  const [agendaDay, setAgendaDay] = useState<string | null>(null)
  const [loading, setLoading] = useState(true), [readError, setReadError] = useState("")
  const [scope, setScope] = useState("month"), [month, setMonth] = useState(today().slice(0, 7)), [view, setView] = useState("list")
  const [group, setGroup] = useState("focus"), [topic, setTopic] = useState("all"), [city, setCity] = useState("all"), [industry, setIndustry] = useState("all"), [query, setQuery] = useState(""), [available, setAvailable] = useState(false)
  const [detail, setDetail] = useState<Exhibition | null>(null), [form, setForm] = useState<Exhibition | null>(null), [initial, setInitial] = useState("")
  const [busy, setBusy] = useState(false), [formError, setFormError] = useState(""), [notice, setNotice] = useState("")
  const [topicsOpen, setTopicsOpen] = useState(false), [newTopic, setNewTopic] = useState(""), [topicNames, setTopicNames] = useState<Record<string, string>>({})
  const [importResult, setImportResult] = useState<ImportResult | null>(null), [archiveRecord, setArchiveRecord] = useState<Exhibition | null>(null)
  const [deleteRequest, setDeleteRequest] = useState<{ records: Exhibition[]; clear?: () => void } | null>(null)
  const [deleteError, setDeleteError] = useState("")
  const [discard, setDiscard] = useState(false)
  const resolver = useRef<((value: boolean) => void) | null>(null)
  const file = useRef<HTMLInputElement>(null), sequence = useRef(0)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = panel.current, toolbar = node?.querySelector<HTMLElement>(".exhibition-panel-toolbar")
    if (!node || !toolbar) return
    const measure = () => node.style.setProperty("--exhibition-toolbar-height", `${toolbar.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [])
  const dirty = !!form && JSON.stringify(form) !== initial
  const requestLeave = useCallback(() => {
    if (busy) return Promise.resolve(false)
    if (!dirty) return Promise.resolve(true)
    setDiscard(true)
    return new Promise<boolean>(resolve => { resolver.current = resolve })
  }, [busy, dirty])
  useEffect(() => { registerGuard(requestLeave); return () => registerGuard(null) }, [registerGuard, requestLeave])
  useEffect(() => { const prevent = (e: BeforeUnloadEvent) => { if (dirty || busy) e.preventDefault() }; window.addEventListener("beforeunload", prevent); return () => window.removeEventListener("beforeunload", prevent) }, [dirty, busy])
  const load = useCallback(async () => {
    const seq = ++sequence.current; setLoading(true); setReadError("")
    try { const next = await platformApi<Catalog>(API); if (seq === sequence.current) setCatalog(next) }
    catch (e) {
      if (seq !== sequence.current) return
      setReadError(message(e))
      const transient = e instanceof PlatformApiError && (e.status === 0 || e.status >= 500)
      setCatalog(previous => transient ? { ...previous, canManage: false } : { items: [], topics: [], canManage: false })
    }
    finally { if (seq === sequence.current) setLoading(false) }
  }, [])
  useEffect(() => { let active = true; queueMicrotask(() => { if (active) void load() }); const invalidate = () => { sequence.current++ }; return () => { active = false; invalidate() } }, [load])
  const reset = () => { setGroup("focus"); setTopic("all"); setCity("all"); setIndustry("all"); setQuery(""); setAvailable(false) }
  const filtered = useMemo(() => {
    const start = `${month}-01`, end = `${month}-31`, now = today()
    return catalog.items.filter(e => {
      if (scope === "archived" ? !e.archived : e.archived) return false
      if (scope === "month" && (!e.startDate || e.startDate > end || e.endDate < start)) return false
      if (scope === "tbd" && e.startDate) return false
      if (group === "focus" ? !["强相关", "推荐"].includes(e.group) : group !== "all" && group !== e.group) return false
      if (topic !== "all" && !e.topicIds.includes(topic)) return false
      if (city !== "all" && city !== e.city || industry !== "all" && industry !== e.industry) return false
      if (available && (e.schedule === "cancelled" || e.endDate && e.endDate < now)) return false
      return !query.trim() || [e.name, e.venue, e.content, e.exhibitors, e.reason, e.city].join(" ").toLowerCase().includes(query.trim().toLowerCase())
    }).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name, "zh-CN"))
  }, [catalog, month, scope, group, topic, city, industry, query, available])
  async function openForm(e?: Exhibition) {
    if (!await requestLeave()) return
    const next = e ? structuredClone(e) : blank(); setDetail(null); setAgendaDay(null); setForm(next); setInitial(JSON.stringify(next)); setFormError("")
  }
  async function closeForm() { if (await requestLeave()) { setForm(null); setFormError("") } }
  async function save(e: FormEvent) {
    e.preventDefault(); if (!form || busy) return
    setBusy(true); setFormError("")
    try { await post(form.id ? `/records/${form.id}` : "/records", form); setForm(null); setNotice("展会已保存。"); actionToast.success("展会已保存", form.name); await load() }
    catch (e) { const msg = message(e); setFormError(msg); actionToast.error("保存展会失败", msg) } finally { setBusy(false) }
  }
  async function changeArchive() {
    if (!archiveRecord || busy) return
    setBusy(true); setFormError("")
    try { const nextArch = !archiveRecord.archived; await post(`/records/${archiveRecord.id}/archive`, { revision: archiveRecord.revision, archived: nextArch }); setArchiveRecord(null); setDetail(null); setNotice("归档状态已更新。"); actionToast.success(nextArch ? "展会已归档" : "展会已恢复", archiveRecord.name); await load() }
    catch (e) { const msg = message(e); setFormError(msg); actionToast.error("更新归档状态失败", msg) } finally { setBusy(false) }
  }
  function requestDelete(records: Exhibition[], clear?: () => void) {
    if (busy || !catalog.canManage) return
    setDeleteError(""); setDeleteRequest({ records, clear })
  }
  async function deleteRecords() {
    if (!deleteRequest || busy) return
    setBusy(true); setDeleteError("")
    try {
      const result = await post<{ deleted: number }>("/records/delete", { records: deleteRequest.records.map(({ id, revision }) => ({ id, revision })) })
      deleteRequest.clear?.()
      if (detail && deleteRequest.records.some(e => e.id === detail.id)) setDetail(null)
      setDeleteRequest(null); setNotice(`已删除 ${result.deleted} 场展会。`); actionToast.success(`已删除 ${result.deleted} 场展会`); await load()
    } catch (e) { const msg = message(e); setDeleteError(msg); actionToast.error("删除展会失败", msg) } finally { setBusy(false) }
  }
  async function topicAction(action: string, item?: Topic) {
    if (busy) return
    setBusy(true); setFormError("")
    try {
      const result = await post<{ id: string }>("/topics", { action, id: item?.id, revision: item?.revision, name: item ? topicNames[item.id] ?? item.name : newTopic })
      if (action === "create") { setNewTopic(""); if (form) setForm({ ...form, topicIds: [...new Set([...form.topicIds, result.id])] }) }
      if (action === "delete" && form) setForm({ ...form, topicIds: form.topicIds.filter(id => id !== item?.id) })
      await load()
    } catch (e) { setFormError(message(e)) } finally { setBusy(false) }
  }
  async function importFile(f?: File) {
    if (!f || busy) return
    if (file.current) file.current.value = ""
    if (!f.name.toLowerCase().endsWith(".xlsx") || f.size > 10 * 1024 * 1024) { actionToast.error("导入展会失败", "请上传不超过 10 MB 的 .xlsx 文件。"); return }
    setBusy(true)
    try {
      const result = await platformApi<ImportResult>(API + "/import?filename=" + encodeURIComponent(f.name), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f })
      setImportResult(result)
      await load()
      if (result.added || result.skipped) {
        reset(); setGroup("all"); setView("list")
        setScope(result.months?.length ? "month" : "tbd")
        if (result.months?.[0]) setMonth(result.months[0])
      }
    }
    catch (e) { actionToast.error("导入展会失败", message(e)) } finally { setBusy(false) }
  }
  const monthShift = (n: number) => { if (!month) return; const [y,m] = month.split("-").map(Number); const d = new Date(y,m-1+n,1); if (d.getFullYear() >= 1900 && d.getFullYear() <= 9999) setMonth(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`) }
  const columns: DataColumn<Exhibition>[] = [
    { id: "sourceNumber", title: "原表序号", value: e => e.sourceNumber || "", cell: e => e.sourceNumber || "/" },
    { id: "name", title: "展会名称", hideable: false, value: e => e.name, className: "min-w-48 max-w-80 whitespace-normal", cell: e => <Button variant="ghost" size="content" className="capability-record-name justify-start" onClick={() => setDetail(e)}>{e.name}</Button> },
    { id: "dates", title: "展会日期", value: e => e.startDate, className: "capability-record-date min-w-52", cell: e => <div className="space-y-1"><p className="exhibition-date-range">{dates(e)}</p>{e.schedule !== "scheduled" && <StatusBadge domain="exhibition" value={e.schedule}/>}</div> },
    { id: "venue", title: "展会展馆", value: e => e.venue, className: "min-w-32 max-w-56 whitespace-normal", cell: e => e.venue || "/" },
    { id: "rating", title: "推荐度", value: e => e.rating || 0, cell: e => stars(e.rating) },
    { id: "industry", title: "展会分类", value: e => e.industry, className: "min-w-28 max-w-40 whitespace-normal", cell: e => e.industry ? <Badge variant="secondary" className="whitespace-normal">{e.industry}</Badge> : "/" },
    { id: "level", title: "级别", value: e => e.level, cell: e => e.level || "/" },
    { id: "scale", title: "展会规模", className: "min-w-52 max-w-72 whitespace-normal", cell: e => <div className="space-y-1 text-xs"><p>{e.scaleRaw || [e.area && `展览面积：${e.area}`, e.visitors && `观众：${e.visitors}`].filter(Boolean).join("；") || "/"}</p>{e.exhibitorCount && <p className="text-muted-foreground">参展商：{e.exhibitorCount}</p>}</div> },
    { id: "exhibitors", title: "参展商（原文）", className: "min-w-40 max-w-72 whitespace-normal", cell: e => e.exhibitors || "/" },
    { id: "website", title: "官网", cell: e => websiteLink(e.website, true) },
    { id: "actions", title: "操作", hideable: false, cell: e => <div className="flex items-center gap-1"><Button variant="outline" size="sm" disabled={busy} onClick={() => catalog.canManage ? void openForm(e) : setDetail(e)}>{catalog.canManage ? "编辑" : "查看"}</Button>{catalog.canManage && <Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={() => requestDelete([e])} aria-label={`删除展会 ${e.name}`}><Trash2 />删除</Button>}</div> },
  ]
  const unavailable = !!readError && !catalog.items.length
  const filterKey = JSON.stringify([scope,month,group,topic,city,industry,query,available])
  const agendaItems = agendaDay ? filtered.filter(e => e.startDate <= agendaDay && e.endDate >= agendaDay) : []
  const hasFilters = !!query || group !== "focus" || topic !== "all" || city !== "all" || industry !== "all" || available
  const choose = (label: string, value: string, change: (v: string) => void, values: string[]) => <Select label={label} value={value} onValueChange={change} options={[{ value: "all", label: `全部${label}` }, ...values.map(v => ({ value: v, label: v }))]} />
  return <section className="planning-page capability-page exhibitions-page" aria-labelledby="exhibitions-title">
    <PageHeader titleId="exhibitions-title" icon={<PlanningHomeIcon/>} title="展会情况" description="按月发现值得关注的展会，安排参观调研。" actions={catalog.canManage ? <><Button variant="outline" asChild><a href={API + "/import-template"} download><Download />下载导入模板</a></Button><Button variant="outline" onClick={() => { setFormError(""); setTopicsOpen(true) }}>专题管理</Button><Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><Upload />导入 Excel</Button><Button disabled={busy} onClick={() => void openForm()}><Plus />新增展会</Button><Input hidden ref={file} type="file" accept=".xlsx" aria-label="导入展会文件" onChange={e => void importFile(e.target.files?.[0])} /></> : undefined}/>
    {readError && <div role="alert" className="planning-error"><span>{readError}{!unavailable && " 当前仅可查看上次读取的展会，请重试刷新。"}</span><Button variant="outline" onClick={() => void load()}>重试</Button></div>}
    {notice && <div role="status" className="planning-notice">{notice}<Button variant="ghost" size="sm" onClick={() => setNotice("")}>关闭</Button></div>}
    <div className="exhibition-panel" ref={panel}>
      <PageToolbar label="展会筛选" className="exhibition-panel-toolbar">
        <div className="exhibition-panel-top">
          <SegmentedControl label="展会范围" value={scope} onChange={setScope} options={[{value:'month',label:'月度展会'},{value:'tbd',label:'日期待定'},{value:'archived',label:'已归档'}]}/>

          {scope === "month" && (
            <div className="exhibition-month-controls">
              <Button variant="ghost" size="icon" aria-label="上个月" onClick={() => monthShift(-1)}><ChevronLeft /></Button>
              <Input type="month" aria-label="展会月份" min="1900-01" max="9999-12" value={month} onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value) }} className="exhibition-month-input" />
              <Button variant="ghost" size="icon" aria-label="下个月" onClick={() => monthShift(1)}><ChevronRight /></Button>
              <Button variant="ghost" size="sm" onClick={() => setMonth(today().slice(0,7))}>本月</Button>
            </div>
          )}
          <div className="exhibition-view-controls">
            {(scope !== "month" || view === "list") && <span ref={setControlsTarget} />}
            {scope === "month" && <SegmentedControl label="展会视图" value={view} onChange={setView} options={[{value:'list',label:'列表',icon:List},{value:'calendar',label:'日历',icon:CalendarDays}]}/>}
            <Button variant="ghost" size="icon" aria-label={loading ? "刷新中" : "刷新"} disabled={loading || busy} onClick={() => void load()}><RefreshCw className={loading ? "animate-spin" : ""} /></Button>
          </div>
        </div>
        <div className="exhibition-panel-filters">
          <PageSearch type="search" aria-label="搜索展会" placeholder="搜索展会、展馆、内容或参展商" value={query} onChange={e => setQuery(e.target.value)}/>
          <Select label="推荐分组" value={group} onValueChange={setGroup} options={[{ value: "focus", label: "重点展会" }, { value: "all", label: "全部分组" }, ...["强相关","推荐","不相关"].map(v => ({ value: v, label: v }))]} />
          <Select label="专题" value={topic} onValueChange={setTopic} options={[{ value: "all", label: "全部专题" }, ...catalog.topics.map(t => ({ value: t.id, label: t.name }))]} />
          {choose("城市",city,setCity,[...new Set(catalog.items.map(e => e.city).filter(Boolean))].sort())}
          {choose("分类",industry,setIndustry,[...new Set(catalog.items.map(e => e.industry).filter(Boolean))].sort())}
          <label className="exhibition-available"><Checkbox checked={available} onCheckedChange={v => setAvailable(v === true)} />仅看尚可参加</label>
          <div className="exhibition-panel-summary">
            <p role="status">{loading ? "正在读取展会…" : unavailable ? "展会统计暂不可用" : (
              <>共 {filtered.length} 场展会{group === "focus" && " · 强相关与推荐"}{scope === "archived" && " · 已归档"}</>
            )}</p>
            {hasFilters && <Button variant="ghost" size="sm" onClick={reset}>重置筛选</Button>}
          </div>
        </div>
        <div className="exhibition-selection-target" ref={setSelectionTarget} />
      </PageToolbar>
      {unavailable ? null : scope !== "month" || view === "list" ? <DataTable variant="library" selectable={catalog.canManage} selectionKey={filterKey} selectionTarget={selectionTarget} selectionActions={(selected, clear) => <Button variant="destructive" size="sm" disabled={busy || loading} onClick={() => requestDelete(selected, clear)}><Trash2 />批量删除（{selected.length}）</Button>} rows={filtered} columns={columns} rowId={e => e.id!} rowLabel={e => e.name} loading={loading || busy} filterKey={filterKey} label="展会列表" defaultHiddenColumns={defaultHiddenColumns} controlsTarget={controlsTarget} empty={hasFilters ? "没有符合条件的展会，请重置筛选。" : "当前范围暂无展会，可以切换月份或调整筛选。"} minWidth={1024} /> : <MonthAgendaCalendar showMonthNavigation={false} onMonthChange={setMonth} month={month} today={today()} events={filtered.map(e => ({id:e.id!,title:e.name,startDate:e.startDate,endDate:e.endDate}))} onEvent={id => setDetail(filtered.find(e => e.id === id) || null)} onDay={setAgendaDay} />}
    </div>

    <Sheet open={!!detail || !!agendaDay} onOpenChange={open => { if (!open && !busy) { setDetail(null); setAgendaDay(null) } }}>
      <SheetContent className="exhibition-drawer w-full sm:max-w-2xl">
        <SheetHeader><SheetTitle>{detail?.name || `${agendaDay} 展会清单`}</SheetTitle><SheetDescription>{detail ? "展会详情" : `当天共 ${agendaItems.length} 场 · 沿用当前筛选条件`}</SheetDescription></SheetHeader>
        <div className="exhibition-drawer-body">
          {detail ? <>
            {agendaDay && <Button variant="ghost" onClick={() => setDetail(null)}><ChevronLeft />返回当天清单</Button>}
            <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{detail.group}</Badge><StatusBadge domain="exhibition" value={detail.schedule}/>{detail.archived && <StatusBadge domain="lifecycle" value="archived"/>}<span className="ml-auto">{stars(detail.rating)}</span></div>
            <div className="exhibition-key-info"><div><span>展会日期</span><strong className="exhibition-date-range">{dates(detail)}</strong></div><div><span>展会展馆</span><strong>{detail.venue || "/"}</strong></div><div className="exhibition-key-pair"><p><span>展会分类</span><strong>{detail.industry || "/"}</strong></p><p><span>级别</span><strong>{detail.level || "/"}</strong></p></div>{detail.website && <div><span>官网</span>{websiteLink(detail.website)}</div>}</div>
            <div className="exhibition-metrics">{(["area","visitors","exhibitorCount"] as Field[]).map(key => <div key={key}><span>{labels[key]}</span><strong>{detail[key] || "/"}</strong></div>)}</div>
            {detail.reason && <section className="exhibition-detail-section"><h3>推荐理由</h3><p>{detail.reason}</p></section>}
            <details key={`content-${detail.id}`} className="exhibition-detail-section"><summary>主要内容</summary><p>{detail.content || "/"}</p></details>
            {(detail.scaleRaw || detail.exhibitors) && <details className="exhibition-detail-section"><summary>规模与参展商原文</summary>{detail.scaleRaw && <p>{detail.scaleRaw}</p>}{detail.exhibitors && <p>{detail.exhibitors}</p>}</details>}
            {!!detail.topicIds.length && <div className="flex flex-wrap gap-2">{detail.topicIds.map(id => <Badge variant="secondary" key={id}>{catalog.topics.find(t => t.id === id)?.name || "已移除专题"}</Badge>)}</div>}
            {catalog.canManage && <div className="exhibition-detail-actions"><Button onClick={() => void openForm(detail)}>编辑展会</Button><Button variant="outline" onClick={() => { setFormError(""); setArchiveRecord(detail) }}>{detail.archived ? "恢复" : "归档"}</Button><Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => requestDelete([detail])}><Trash2 />删除展会</Button></div>}
          </> : <div className="exhibition-agenda-list">{agendaItems.length ? agendaItems.map(event => <Button variant="ghost" size="content" key={event.id} className="exhibition-agenda-card items-stretch" onClick={() => setDetail(event)}><span className="exhibition-agenda-card-date">{dates(event)}</span><strong>{event.name}</strong><span>{event.venue || "/"}</span><span className="flex items-center justify-between gap-2"><span>{event.industry || "/"}</span>{stars(event.rating)}</span></Button>) : <p className="text-muted-foreground">当天没有符合筛选条件的展会。</p>}</div>}
        </div>
      </SheetContent>
    </Sheet>
    <Dialog open={!!form} onOpenChange={o => { if (!o) void closeForm() }}><DialogContent className="planning-edit-dialog sm:max-w-3xl" showCloseButton={!busy} onInteractOutside={e => e.preventDefault()} onEscapeKeyDown={e => { e.preventDefault(); void closeForm() }}><DialogHeader><DialogTitle>{form?.id ? "编辑展会" : "新增展会"}</DialogTitle><DialogDescription>保存后更新共享展会库，* 为必填项。</DialogDescription></DialogHeader>{form && <Form.Root onSubmit={save} className="flex min-h-0 flex-1 flex-col"><div className="planning-form-scroll"><fieldset disabled={busy} className="planning-form-fields"><div className="grid gap-4 sm:grid-cols-2">{(["name","venue","industry","city","level"] as Field[]).map(k => <label className="planning-field" key={k}>{labels[k]}{["name","venue"].includes(k) ? " *" : ""}<Input value={form[k]} required={["name","venue"].includes(k)} maxLength={k === "name" ? 300 : 2000} onChange={e => setForm({ ...form, [k]: e.target.value })} /></label>)}<div className="planning-field"><span>推荐分组</span><Select label="推荐分组（编辑）" className="w-full max-w-full" value={form.group} onValueChange={v => setForm({ ...form, group: v })} options={["强相关","推荐","不相关"].map(v => ({ value: v, label: v }))} /></div><div className="planning-field"><span>推荐度</span><Select label="推荐度" className="w-full max-w-full" value={String(form.rating || 0)} onValueChange={v => setForm({ ...form, rating: Number(v) || null })} options={[{ value:"0",label:"未填写" }, ...[1,2,3,4,5].map(v => ({ value:String(v),label:"★".repeat(v) }))]} /></div><div className="planning-field"><span>展期标记</span><Select label="展期标记" className="w-full max-w-full" value={form.schedule} onValueChange={v => setForm({ ...form, schedule:v, ...(v === "tbd" ? { startDate:"",endDate:"" } : {}) })} options={schedules} /></div>{["startDate","endDate"].map((k,i) => <label className="planning-field" key={k}>{i ? "结束日期" : "开始日期"}<Input type="date" value={form[k as "startDate"]} required={form.schedule === "scheduled"} disabled={form.schedule === "tbd"} onChange={e => setForm({ ...form, [k]:e.target.value })} /></label>)}</div><p className="text-xs text-muted-foreground">延期但新日期未知时，清空起止日期；已知新展期时填写新日期。</p><div className="planning-field"><span>专题标签（可多选）</span><div className="flex flex-wrap gap-4">{catalog.topics.length ? catalog.topics.map(t => <label key={t.id} className="flex items-center gap-2"><Checkbox checked={form.topicIds.includes(t.id)} onCheckedChange={v => setForm({ ...form, topicIds:v ? [...form.topicIds,t.id] : form.topicIds.filter(id => id !== t.id) })} />{t.name}</label>) : <p className="text-muted-foreground">暂无专题，可在下方新增。</p>}</div><div className="flex gap-2"><Input aria-label="新专题名称" placeholder="输入新的专题名称" maxLength={40} value={newTopic} onChange={e => setNewTopic(e.target.value)} /><Button type="button" variant="outline" disabled={!newTopic.trim() || busy} onClick={() => void topicAction("create")}>添加专题</Button></div></div>{(["reason","content","scaleRaw","exhibitors"] as Field[]).map(k => <label className="planning-field" key={k}>{labels[k]}<Textarea value={form[k]} maxLength={k === "content" ? 16000 : 2000} onChange={e => setForm({ ...form, [k]:e.target.value })} /></label>)}<div className="grid gap-4 sm:grid-cols-2">{(["area","visitors","exhibitorCount","website"] as Field[]).map(k => <label className="planning-field" key={k}>{labels[k]}<Input value={form[k]} maxLength={2000} onChange={e => setForm({ ...form, [k]:e.target.value })} /></label>)}</div></fieldset></div><div className="planning-form-footer">{formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}<DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => void closeForm()}>取消</Button><Button type="submit" disabled={busy}><BusyLabel busy={busy} busyText="正在保存…">保存展会</BusyLabel></Button></DialogFooter></div></Form.Root>}</DialogContent></Dialog>
    <Dialog open={topicsOpen} onOpenChange={o => { if (!busy) setTopicsOpen(o) }}><DialogContent className="exhibition-topic-dialog overflow-y-auto"><DialogHeader><DialogTitle>专题管理</DialogTitle><DialogDescription>改名会更新显示名称；删除专题会移除所有展会中的对应标签。</DialogDescription></DialogHeader><div className="flex gap-2"><Input aria-label="新增专题名称" placeholder="例如：AI机器人" maxLength={40} value={newTopic} onChange={e => setNewTopic(e.target.value)} /><Button disabled={busy || !newTopic.trim()} onClick={() => void topicAction("create")}>新增</Button></div>{catalog.topics.map(t => <div className="flex flex-wrap gap-2" key={t.id}><Input className="min-w-32 flex-1" aria-label={`专题名称 ${t.name}`} value={topicNames[t.id] ?? t.name} maxLength={40} onChange={e => setTopicNames({ ...topicNames,[t.id]:e.target.value })} /><Button variant="outline" disabled={busy} onClick={() => void topicAction("rename",t)}>改名</Button><Button variant="ghost" disabled={busy} onClick={() => void topicAction("delete",t)}>删除</Button></div>)}{formError && <p role="alert" className="text-destructive">{formError}</p>}<DialogFooter><span className="mr-auto text-sm text-muted-foreground">共 {catalog.topics.length} 个专题</span><Button disabled={busy} onClick={() => setTopicsOpen(false)}>完成</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!deleteRequest} onOpenChange={o => { if (!o && !busy) setDeleteRequest(null) }}><DialogContent showCloseButton={!busy} onInteractOutside={e => { if (busy) e.preventDefault() }} onEscapeKeyDown={e => { if (busy) e.preventDefault() }}><DialogHeader><DialogTitle>{deleteRequest?.records.length === 1 ? "删除展会？" : `删除选中的 ${deleteRequest?.records.length} 场展会？`}</DialogTitle><DialogDescription>删除后无法恢复，展会将从共享库中移除，所有人员均不再可见。请核对以下清单。</DialogDescription></DialogHeader><ul className="max-h-64 space-y-2 overflow-y-auto text-sm">{deleteRequest?.records.map(e => <li key={e.id}><p className="font-medium">{e.name}</p><p className="text-muted-foreground">{dates(e)} · {e.venue || "/"}</p></li>)}</ul>{deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={() => setDeleteRequest(null)}>取消</Button><Button variant="destructive" disabled={busy} onClick={() => void deleteRecords()}><BusyLabel busy={busy} busyText="正在删除…">确认删除</BusyLabel></Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!archiveRecord} onOpenChange={o => { if (!o && !busy) setArchiveRecord(null) }}><DialogContent><DialogHeader><DialogTitle>{archiveRecord?.archived ? "恢复展会" : "归档展会"}</DialogTitle><DialogDescription>{archiveRecord?.name} · {archiveRecord?.archived ? "恢复后将回到月度或待定列表。" : "归档后仍可在已归档列表查阅和恢复。"}</DialogDescription></DialogHeader>{formError && <p role="alert" className="text-destructive">{formError}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={() => setArchiveRecord(null)}>取消</Button><Button disabled={busy} onClick={() => void changeArchive()}><BusyLabel busy={busy} busyText="处理中…">确认{archiveRecord?.archived ? "恢复" : "归档"}</BusyLabel></Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!importResult} onOpenChange={o => { if (!o) setImportResult(null) }}><DialogContent><DialogHeader><DialogTitle>{importResult?.failed ? importResult.added || importResult.skipped ? "导入部分完成" : "导入未完成" : "导入完成"}</DialogTitle><DialogDescription>新增 {importResult?.added} 条，跳过重复 {importResult?.skipped} 条，失败 {importResult?.failed} 条。</DialogDescription></DialogHeader><div className="max-h-72 overflow-y-auto text-sm">{importResult?.errors.map((e,i) => <p className="text-destructive" key={`e${i}`}>{e.row}：{e.message}</p>)}{importResult?.warnings.map((e,i) => <p className="text-muted-foreground" key={`w${i}`}>{e.row}：{e.message}</p>)}</div><p className="text-sm text-muted-foreground">{importResult?.months?.length ? `已切换至 ${importResult.months[0]}，显示全部分组。` : "日期待定的展会请在“日期待定”中查看。"} 重复记录会跳过，不覆盖已有修改。</p><DialogFooter><Button onClick={() => setImportResult(null)}>关闭</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={discard} onOpenChange={o => { if (!o) { resolver.current?.(false); resolver.current=null;setDiscard(false) } }}><DialogContent><DialogHeader><DialogTitle>放弃未保存修改？</DialogTitle><DialogDescription>当前展会修改尚未保存。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => { resolver.current?.(false);resolver.current=null;setDiscard(false) }}>继续编辑</Button><Button variant="destructive" onClick={() => { resolver.current?.(true);resolver.current=null;setDiscard(false) }}>放弃修改</Button></DialogFooter></DialogContent></Dialog>
  </section>
}
