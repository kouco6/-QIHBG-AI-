import { Form } from "radix-ui"
import { ConfirmDialog } from "@capability-ui/confirm-dialog"
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { CalendarClock, CalendarRange, ChevronDown, ChevronRight, ClipboardList, Download, FileSpreadsheet, LayoutTemplate, Plus, RefreshCw, Settings2, Trash2, Upload } from "lucide-react"
import { PageHeader, PageToolbar } from "@capability-ui/page-header"
import { PageSearch } from "@capability-ui/page-search"
import { Badge } from "@capability-ui/badge"
import { Button } from "@capability-ui/button"
import { Checkbox } from "@capability-ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@capability-ui/dialog"
import { Input } from "@capability-ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@capability-ui/popover"
import { Select } from "@capability-ui/select"
import { Textarea } from "@capability-ui/textarea"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import { platformApi } from "@/lib/platform-api"
import { REPORT_TEMPLATES, reportDefaults, reportPlainText, reportTitle, weekPeriod, type ReportDataset, type ReportTemplates } from "@/lib/management-report"
import { readPdf } from "@/lib/management-pdf"
import { ManagementReportEditor } from "./management-report-editor"
import "./planning-pages.css"

const API = "/platform/v2/management"
const AUTOSAVE_DELAY = 2000
export type ManagementDataset = "annual" | "tasks" | "weekly" | "monthly" | "others"
type Field = { key: string; label: string; kind: "text" | "textarea" | "date" | "number" | "select" | "user" | "percent" | "richtext"; required?: boolean; max?: number; multiple?: boolean; options?: string[]; computed?: boolean }
type Row = Record<string, string | number | boolean | undefined> & {
  id?: string; revision?: number; dirty?: boolean; remote?: boolean; updatedAt?: string; updatedBy?: string
  reminder?: string; previousPeriod?: string; unchanged?: boolean
  reminderRecord?: { id?: string; title?: string; period?: string } | null
  reminderSections?: { heading: string; percent: number }[]
}
function percentText(value: number) {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
}
function reminderText(row: Row) {
  const matched = row.reminderRecord
  const sections = row.reminderSections || []
  if (sections.length) {
    const detail = sections.map(section => `${section.heading} ${percentText(section.percent)}`).join("、")
    const against = matched?.period ? `与 ${matched.period}${matched.title ? `「${matched.title}」` : ""} 相比` : "与上期相比"
    return `${against}，以下二级标题内容重合超过 50%：${detail}`
  }
  return row.reminder || ""
}
type SyncResult = {
  at: string; direction: string; ok: boolean
  stats: Record<string, Record<string, number>>
  errors: { dataset: string; message: string }[]
}
type Source = {
  mode: "local" | "dingtalk"; appKey: string; baseId: string; tables: Record<string, string>
  hasSecret: boolean; autoSync: boolean; intervalMinutes: number; configured: boolean
  lastSync: Partial<SyncResult>; lastError: string
}
type Payload = { dataset: ManagementDataset; label: string; fields: Field[]; items: Row[]; source: Source }
type ImportResult = { added: number; skipped: number; failed: number; errors: { row: string; message: string }[] }
type DocxPreview = { title: string; content: string; week?: string; month?: string }
type PreviousReport = { content: string; period: string; title?: string }
type BatchDocItem = { name: string; title: string; cycle: string; content: string; error?: string }
type SaveResult = { id: string; revision: number; merged?: boolean }
type Settings = {
  mode: "local" | "dingtalk"; appKey: string; appSecret: string; baseId: string
  tables: Record<ManagementDataset, string>; autoSync: boolean; intervalMinutes: number
}

const DATASETS: ManagementDataset[] = ["annual", "tasks", "weekly", "monthly", "others"]
const STATUS = ["未开始", "进行中", "已完成", "已延期"]
const THIS_YEAR = String(new Date().getFullYear())
const yearKey = (value: unknown) => {
  const text = String(value ?? "").trim()
  return /(?:19|20)\d{2}/.exec(text)?.[0] || text
}
const meta: Record<ManagementDataset, { title: string; description: string; icon: typeof CalendarRange; columns: string[] }> = {
  annual: {
    title: "年度任务", icon: CalendarRange,
    description: "年度目标拆解任务、负责人、数据指标与完成度，自动记录上次填写时间与变化分析，可接入钉钉多维表双向同步。",
    columns: ["year", "goal", "title", "owner", "metric", "completed", "ratio", "previousAt", "changes"],
  },
  tasks: {
    title: "管理任务", icon: ClipboardList,
    description: "管理类任务的负责人、截止日期与优先级，支持平台内维护与钉钉同步。",
    columns: ["title", "owner", "collaborators", "due", "status", "priority"],
  },
  weekly: {
    title: "周报管理", icon: FileSpreadsheet,
    description: "按可维护的企划设计BG周报模板在线编辑，支持模板设置、Word/PDF 批量导入、Word/PNG 导出、多人提交自动合并与按二级标题内容重合提醒。",
    columns: ["title", "reporter", "week", "reminder", "period", "submitted"],
  },
  monthly: {
    title: "月报管理", icon: CalendarClock,
    description: "按可维护的企划设计BG月报模板在线编辑，支持模板设置、Word/PDF 批量导入、Word/PNG 导出、多人提交自动合并与按二级标题内容重合提醒。",
    columns: ["title", "reporter", "month", "reminder", "submitted"],
  },
  others: {
    title: "其他管理", icon: ClipboardList,
    description: "复用周报功能的通用汇报台账，支持模板设置、Word/PDF 批量导入、Word/PNG 导出、多人提交自动合并与按二级标题内容重合提醒。",
    columns: ["title", "reporter", "week", "reminder", "period", "submitted"],
  },
}
const message = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试。"
const reportName = (dataset: ReportDataset) => dataset === "monthly" ? "月报" : dataset === "others" ? "其他汇报" : "周报"
const post = <T,>(path: string, body: object) => platformApi<T>(API + path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
const stamp = (value?: string) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "尚未同步"
const filled = (value?: string) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—"
const brief = (value: unknown, max = 90) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  return text.length > max ? text.slice(0, max) + "…" : text
}
const emptyForm = (fields: Field[]) => Object.fromEntries(fields.map(field => [field.key, ""])) as Record<string, string | number>
const selectOptions = (field: Field, value: string) => {
  const options = (field.options || []).map(option => ({ value: option, label: option }))
  return value && !options.some(option => option.value === value) ? [{ value, label: value }, ...options] : options
}
const emptySettings = (): Settings => ({
  mode: "local", appKey: "", appSecret: "", baseId: "",
  tables: { annual: "", tasks: "", weekly: "", monthly: "", others: "" }, autoSync: false, intervalMinutes: 30,
})
const splitUsers = (value: string) => value.split(/[、,，;；]/).map(name => name.trim()).filter(Boolean)

function MultiUserSelect({ field, value, disabled, onChange }: {
  field: Field; value: string; disabled?: boolean; onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const selected = splitUsers(value)
  const options = [...new Set([...(field.options || []), ...selected])]
  const toggle = (name: string) => {
    const next = selected.includes(name) ? selected.filter(item => item !== name) : [...selected, name]
    onChange(next.join("、"))
  }
  if (!options.length) {
    return <Input value={value} maxLength={field.max || 300} placeholder="请输入负责人姓名，多人用、分隔"
      onChange={event => onChange(event.target.value)} />
  }
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" disabled={disabled} className="w-full justify-between font-normal">
        <span className="truncate text-left">{selected.length ? selected.join("、") : "请选择负责人"}</span>
        <ChevronDown className="size-4 opacity-60" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" className="w-72 p-2">
      <div className="max-h-64 overflow-y-auto">
        {options.map(name => <label key={name} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent"
          onClick={event => { event.preventDefault(); toggle(name) }}>
          <Checkbox checked={selected.includes(name)} tabIndex={-1} />
          <span>{name}</span>
        </label>)}
      </div>
      <div className="mt-1 flex items-center justify-between border-t px-2 pt-2 text-xs text-muted-foreground">
        <span>已选 {selected.length} 人</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")}>清空</Button>
      </div>
    </PopoverContent>
  </Popover>
}

export function ManagementCenterPage({ page }: { page: ManagementDataset }) {
  const [payload, setPayload] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [query, setQuery] = useState(""), [status, setStatus] = useState("all")
  const [year, setYear] = useState(THIS_YEAR)
  const [form, setForm] = useState<Record<string, string | number> | null>(null)
  const [editing, setEditing] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false), [formError, setFormError] = useState("")
  const [remove, setRemove] = useState<Row | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [settingsError, setSettingsError] = useState("")
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [docxBatch, setDocxBatch] = useState<BatchDocItem[] | null>(null)
  const [docxReporter, setDocxReporter] = useState(""), [docxError, setDocxError] = useState("")
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null)
  const [templates, setTemplates] = useState<ReportTemplates | null>(null)
  const [templateEditor, setTemplateEditor] = useState<{ dataset: ReportDataset; content: string } | null>(null)
  const [templateVersion, setTemplateVersion] = useState(0)
  const [templateError, setTemplateError] = useState("")
  const [previousReport, setPreviousReport] = useState<PreviousReport | null>(null)
  const [closing, setClosing] = useState(false)
  const [autosave, setAutosave] = useState<{ state: "idle" | "saving" | "saved" | "error"; at?: number; message?: string }>({ state: "idle" })
  const previousSequence = useRef(0)
  const file = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  const savedRef = useRef(""), formRef = useRef<Record<string, string | number> | null>(null)
  const editingRef = useRef<Row | null>(null), savingRef = useRef(false), pendingRef = useRef(false)
  const revisionRef = useRef<number | undefined>(undefined)
  const timerRef = useRef<number | undefined>(undefined), closeAfterSaveRef = useRef(false), savedOnceRef = useRef(false)

  useEffect(() => { formRef.current = form }, [form])
  useEffect(() => { editingRef.current = editing }, [editing])

  const dataset = meta[page]
  const fields = payload?.fields || []
  const source = payload?.source
  const editable = useMemo(() => fields.filter(field => !field.computed), [fields])
  const isReport = page === "weekly" || page === "monthly" || page === "others"
  const weeklyLike = isReport && page !== "monthly"
  const reportKind = page as ReportDataset
  const reportLabel = reportName(reportKind)
  const primary = page === "annual" || isReport ? "title" : dataset.columns[0]
  const reporterField = fields.find(field => field.key === "reporter")
  const templateContent = isReport ? templates?.[reportKind]?.content ?? REPORT_TEMPLATES[reportKind] : ""

  const loadTemplates = useCallback(() => {
    if (!isReport) { setTemplates(null); return }
    platformApi<ReportTemplates>(`${API}/templates`).then(setTemplates).catch(() => undefined)
  }, [isReport])

  const load = useCallback(async () => {
    const seq = ++sequence.current
    setLoading(true); setError("")
    try {
      const next = await platformApi<Payload>(`${API}?dataset=${page}`)
      if (seq === sequence.current) setPayload(next)
    } catch (reason) {
      if (seq === sequence.current) { setError(message(reason)); setPayload(null) }
    } finally {
      if (seq === sequence.current) setLoading(false)
    }
  }, [page])

  useEffect(() => {
    setQuery(""); setStatus("all"); setYear(THIS_YEAR); void load(); loadTemplates()
  }, [load, loadTemplates, page])

  const labels = useMemo<Record<string, string>>(() => ({
    ...Object.fromEntries(fields.map(field => [field.key, field.label])),
    ...(isReport ? { reminder: "提醒" } : {}),
  }), [fields, isReport])
  const items = payload?.items || []
  const dirty = items.filter(item => item.dirty).length
  const years = useMemo(() => {
    if (page !== "annual") return []
    const values = new Set<string>([THIS_YEAR])
    for (const item of items) {
      const key = yearKey(item.year)
      if (key) values.add(key)
    }
    if (year !== "all") values.add(year)
    return [...values].sort((first, second) => second.localeCompare(first, "zh-CN", { numeric: true }))
  }, [page, items, year])
  const filtered = useMemo(() => items.filter(item => {
    if (page === "annual" && year !== "all" && yearKey(item.year) !== year) return false
    if (status !== "all" && String(item.status ?? "") !== status) return false
    if (!query.trim()) return true
    const needle = query.trim().toLowerCase()
    return fields.some(field => {
      const value = field.kind === "richtext" ? reportPlainText(item[field.key]) : String(item[field.key] ?? "")
      return value.toLowerCase().includes(needle)
    })
  }), [items, fields, query, status, page, year])

  function openForm(row?: Row, prefill?: Record<string, string>) {
    setFormError("")
    setEditing(row || null)
    const next = row ? Object.fromEntries(editable.map(field => [field.key, String(row[field.key] ?? "")])) : emptyForm(editable)
    if (!row && isReport) Object.assign(next, reportDefaults(reportKind, new Date(), templates?.[reportKind]?.content))
    if (!row && page === "annual") next.year = year === "all" ? THIS_YEAR : year
    if (!row && prefill) Object.assign(next, prefill)
    clearTimer()
    pendingRef.current = false
    closeAfterSaveRef.current = false
    savedOnceRef.current = false
    revisionRef.current = row?.revision
    savedRef.current = JSON.stringify(next)
    setAutosave({ state: "idle" })
    setClosing(false)
    setForm(next)
    setPreviousReport(null)
    const token = ++previousSequence.current
    if (row && isReport) {
      const period = String(row[page === "monthly" ? "month" : "week"] ?? "")
      const reporter = String(row.reporter ?? "")
      if (period && reporter) {
        void platformApi<{ previous: PreviousReport | null }>(
          `${API}/report-previous?dataset=${page}&reporter=${encodeURIComponent(reporter)}&period=${encodeURIComponent(period)}`)
          .then(result => { if (token === previousSequence.current) setPreviousReport(result.previous) })
          .catch(() => { if (token === previousSequence.current) setPreviousReport(null) })
      }
    }
  }

  function clearTimer() {
    if (timerRef.current !== undefined) { window.clearTimeout(timerRef.current); timerRef.current = undefined }
  }

  function closeForm() {
    clearTimer()
    pendingRef.current = false
    closeAfterSaveRef.current = false
    setClosing(false)
    setAutosave({ state: "idle" })
    setForm(null)
    setEditing(null)
    if (savedOnceRef.current) { savedOnceRef.current = false; void load() }
  }

  function requestClose() {
    if (busy) return
    if (savingRef.current) { closeAfterSaveRef.current = true; return }
    if (form && JSON.stringify(form) !== savedRef.current) { clearTimer(); setClosing(true); return }
    closeForm()
  }

  async function autosaveNow() {
    const currentForm = formRef.current, current = editingRef.current
    if (!currentForm || !current?.id || JSON.stringify(currentForm) === savedRef.current) return
    if (savingRef.current) { pendingRef.current = true; return }
    savingRef.current = true
    const payload = JSON.stringify(currentForm)
    setAutosave({ state: "saving" })
    try {
      const result = await post<SaveResult>(`/records/${current.id}?dataset=${page}`,
        { ...currentForm, dataset: page, revision: revisionRef.current })
      savedRef.current = payload
      savedOnceRef.current = true
      revisionRef.current = result.revision
      setAutosave({ state: "saved", at: Date.now() })
    } catch (reason) {
      setAutosave({ state: "error", message: message(reason) })
    } finally {
      savingRef.current = false
      if (closeAfterSaveRef.current) {
        closeAfterSaveRef.current = false
        pendingRef.current = false
        const latest = formRef.current
        if (latest && JSON.stringify(latest) === savedRef.current) closeForm()
        else setClosing(true)
      } else if (pendingRef.current) {
        pendingRef.current = false
        autosaveRef.current()
      }
    }
  }

  const autosaveRef = useRef<() => void>(() => undefined)
  autosaveRef.current = () => { void autosaveNow() }

  function scheduleAutosave() {
    clearTimer()
    timerRef.current = window.setTimeout(() => { timerRef.current = undefined; autosaveRef.current() }, AUTOSAVE_DELAY)
  }

  useEffect(() => {
    if (!form || !editing?.id || JSON.stringify(form) === savedRef.current) return
    scheduleAutosave()
    return clearTimer
  }, [form, editing?.id])

  async function submitForm(close: boolean): Promise<boolean> {
    if (!form || busy || savingRef.current) return false
    setClosing(false)
    setBusy(true); setFormError("")
    const creating = !editing?.id
    try {
      const body = creating ? { ...form, dataset: page } : { ...form, dataset: page, revision: revisionRef.current }
      const result = creating
        ? await post<SaveResult>(`/records?dataset=${page}`, body)
        : await post<SaveResult>(`/records/${editing!.id}?dataset=${page}`, body)
      savedRef.current = JSON.stringify(form)
      savedOnceRef.current = true
      revisionRef.current = result.revision
      if (creating && isReport && !close) {
        setEditing({ ...form, id: result.id })
        setAutosave({ state: "saved", at: Date.now() })
        setNotice("记录已创建，之后的修改会自动保存。")
      } else {
        setNotice(result.merged ? "已自动合并其他协作者的修改并保存。" : "记录已保存。")
        closeForm()
      }
      return true
    } catch (reason) {
      setFormError(message(reason))
      return false
    } finally { setBusy(false) }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void submitForm(false)
  }

  async function removeRow() {
    if (!remove || busy) return
    setBusy(true); setFormError("")
    try {
      await platformApi(API + `/records/${remove.id}?dataset=${page}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: remove.revision }),
      })
      setRemove(null); setNotice("记录已删除。"); await load()
    } catch (reason) { setFormError(message(reason)) } finally { setBusy(false) }
  }

  async function previewReportFile(selected: File): Promise<DocxPreview> {
    if (/\.pdf$/i.test(selected.name)) return readPdf(selected, page as ReportDataset)
    return platformApi<DocxPreview>(
      `${API}/docx-preview?dataset=${page}&filename=${encodeURIComponent(selected.name)}`,
      { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: selected })
  }

  async function importFiles(list?: FileList | null) {
    if (!list?.length || busy) return
    const chosen = Array.from(list)
    if (file.current) file.current.value = ""
    const valid = isReport ? /\.(xlsx|csv|docx|pdf)$/i : /\.(xlsx|csv)$/i
    if (chosen.some(item => !valid.test(item.name) || item.size > 10 * 1024 * 1024)) {
      setError(isReport
        ? "请上传不超过 10 MB 的 .xlsx、.csv、.docx 或 .pdf 文件。"
        : "请上传不超过 10 MB 的 .xlsx 或 .csv 文件。")
      return
    }
    const documents = isReport ? chosen.filter(item => /\.(docx|pdf)$/i.test(item.name)) : []
    if (documents.length && documents.length !== chosen.length) {
      setError("Word/PDF 与 Excel/CSV 请分开导入，以免周期与字段错配。")
      return
    }
    if (documents.length > 20) {
      setError("一次最多导入 20 个 Word/PDF 文件，请分批进行。")
      return
    }
    setBusy(true); setError("")
    try {
      if (documents.length === 1) {
        const preview = await previewReportFile(documents[0])
        const prefill: Record<string, string> = { content: preview.content }
        if (preview.title) prefill.title = preview.title
        if (preview.week) { prefill.week = preview.week; prefill.period = weekPeriod(preview.week) }
        if (preview.month) prefill.month = preview.month
        openForm(undefined, prefill)
        setNotice("已解析文档正文，请确认汇报人和周期后保存。")
        return
      }
      if (documents.length) {
        const parsed: BatchDocItem[] = []
        for (const selected of documents) {
          try {
            const preview = await previewReportFile(selected)
            parsed.push({
              name: selected.name, title: preview.title,
              cycle: (weeklyLike ? preview.week : preview.month) || "", content: preview.content,
            })
          } catch (reason) {
            parsed.push({ name: selected.name, title: "", cycle: "", content: "", error: message(reason) })
          }
        }
        setDocxReporter(""); setDocxError(""); setDocxBatch(parsed)
        const ok = parsed.filter(item => !item.error).length
        setNotice(`已解析 ${ok} 个 Word/PDF 文件，请确认汇报人后批量导入。`)
        return
      }
      const totals: ImportResult = { added: 0, skipped: 0, failed: 0, errors: [] }
      for (const selected of chosen) {
        try {
          const result = await platformApi<ImportResult>(
            `${API}/import?dataset=${page}&filename=${encodeURIComponent(selected.name)}`,
            { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: selected })
          totals.added += result.added
          totals.skipped += result.skipped
          totals.failed += result.failed
          totals.errors.push(...result.errors.map(error => ({ ...error, row: `${selected.name} · ${error.row}` })))
        } catch (reason) {
          totals.failed += 1
          if (totals.errors.length < 50) totals.errors.push({ row: selected.name, message: message(reason) })
        }
      }
      setImportResult(totals); await load()
    } catch (reason) { setError(message(reason)) } finally { setBusy(false) }
  }

  async function saveDocxBatch() {
    if (!docxBatch || busy) return
    const key = weeklyLike ? "week" : "month"
    const cycleLabel = weeklyLike ? "周次" : "月份"
    const ready = docxBatch.filter(item => !item.error)
    if (!ready.length) { setDocxError("没有可导入的文件。"); return }
    if (!docxReporter.trim()) { setDocxError("请选择汇报人。"); return }
    const incomplete = ready.find(item => !item.cycle.trim())
    if (incomplete) { setDocxError(`请补全 ${incomplete.name} 的${cycleLabel}。`); return }
    setBusy(true); setDocxError("")
    const errors: ImportResult["errors"] = []
    let added = 0
    try {
      for (const item of ready) {
        try {
          await post<SaveResult>(`/records?dataset=${page}`, {
            dataset: page, reporter: docxReporter.trim(), [key]: item.cycle.trim(), title: item.title.trim(),
            content: item.content, ...(weeklyLike ? { period: weekPeriod(item.cycle) } : {}),
          })
          added += 1
        } catch (reason) { errors.push({ row: item.name, message: message(reason) }) }
      }
      setDocxBatch(null)
      setImportResult({ added, skipped: 0, failed: errors.length, errors })
      setNotice(`批量导入完成：新增 ${added} 篇${errors.length ? `，失败 ${errors.length} 篇` : ""}。`)
      await load()
    } finally { setBusy(false) }
  }

  async function sync() {
    if (busy) return
    setBusy(true); setError("")
    try {
      const result = await post<SyncResult>("/sync", { direction: "both" })
      setSyncResult(result)
      setNotice(result.ok ? "钉钉同步完成。" : "同步完成，但部分数据表返回错误。")
      await load()
    } catch (reason) { setError(message(reason)) } finally { setBusy(false) }
  }

  function openSettings() {
    if (!source) return
    setSettingsError("")
    setSettings({
      mode: source.mode, appKey: source.appKey, appSecret: "", baseId: source.baseId,
      tables: { ...emptySettings().tables, ...source.tables } as Record<ManagementDataset, string>,
      autoSync: source.autoSync, intervalMinutes: source.intervalMinutes,
    })
  }

  async function saveSettings() {
    if (!settings || busy) return
    setBusy(true); setSettingsError("")
    try {
      await post("/source", {
        mode: settings.mode,
        dingtalk: {
          appKey: settings.appKey, appSecret: settings.appSecret, baseId: settings.baseId,
          tables: settings.tables, autoSync: settings.autoSync, intervalMinutes: settings.intervalMinutes,
        },
      })
      setSettings(null); setNotice("数据源设置已保存。"); await load()
    } catch (reason) { setSettingsError(message(reason)) } finally { setBusy(false) }
  }

  function openTemplateEditor() {
    setTemplateError("")
    setTemplateVersion(value => value + 1)
    setTemplateEditor({ dataset: reportKind, content: templateContent })
  }

  async function saveTemplate() {
    if (!templateEditor || busy) return
    setBusy(true); setTemplateError("")
    try {
      const next = await platformApi<ReportTemplates>(`${API}/templates/${templateEditor.dataset}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: templateEditor.content }),
      })
      setTemplates(next)
      setTemplateEditor(null)
      setNotice(`${reportName(templateEditor.dataset)}模板已保存，新建与套用模板将使用新内容。`)
    } catch (reason) { setTemplateError(message(reason)) } finally { setBusy(false) }
  }

  const [confirmReset, setConfirmReset] = useState(false)
  async function resetTemplate() {
    if (!templateEditor || busy) return
    setConfirmReset(false)
    setBusy(true); setTemplateError("")
    try {
      const next = await platformApi<ReportTemplates>(`${API}/templates/${templateEditor.dataset}`, { method: "DELETE" })
      setTemplates(next)
      setTemplateVersion(value => value + 1)
      setTemplateEditor({ dataset: templateEditor.dataset, content: next[templateEditor.dataset].content })
      setNotice(`${reportName(templateEditor.dataset)}模板已恢复默认。`)
    } catch (reason) { setTemplateError(message(reason)) } finally { setBusy(false) }
  }

  const columns: DataColumn<Row>[] = dataset.columns.map(key => ({
    id: key,
    title: labels[key] || key,
    hideable: key !== primary,
    value: row => String(row[key] ?? ""),
    className: key === "reminder" ? "min-w-32 max-w-72 whitespace-normal" : ["done", "summary", "note", "plan", "changes"].includes(key) ? "min-w-64 max-w-96 whitespace-normal" : undefined,
    cell: row => {
      const value = row[key]
      if (key === primary) {
        const label = isReport ? reportTitle(reportKind, row) : String(value ?? "") || "未命名"
        return <span className="flex items-center gap-2">
          <Button variant="link" type="button" className={`capability-record-name text-left ${row.reminder ? "text-destructive!" : ""}`}
            onClick={() => openForm(row)}>{label}</Button>
          {row.reminder && <Badge variant="destructive" title={reminderText(row)}>内容重合</Badge>}
        </span>
      }
      if (key === "reminder") {
        const sections = row.reminderSections || []
        if (sections.length) return <div className="flex flex-wrap gap-1" title={reminderText(row)}>
          {sections.map((section, index) => <Badge key={`${section.heading}-${index}`} variant="destructive"
            className="whitespace-nowrap">{section.heading} {percentText(section.percent)}</Badge>)}
        </div>
        if (!value) return <span className="text-muted-foreground">—</span>
        return <span title={reminderText(row)}>
          <Badge variant="destructive" className="whitespace-nowrap">{String(value)}</Badge>
        </span>
      }
      if (key === "status" || key === "priority") return value ? <Badge variant="outline">{String(value)}</Badge> : <span className="text-muted-foreground">/</span>
      if (key === "progress" || key === "ratio") return value === "" || value === undefined ? <span className="text-muted-foreground">/</span> : <span>{String(value)}%</span>
      if (key === "previousAt") return value ? <span className="whitespace-nowrap">{filled(String(value))}</span> : <span className="text-muted-foreground">/</span>
      if (key === "changes") return <span title={String(value ?? "")}>{brief(value, 160) || "/"}</span>
      if (key === "dirty") return null
      if (["done", "summary", "note", "plan"].includes(key)) return <span>{brief(value) || "/"}</span>
      return <span>{String(value ?? "") || "/"}</span>
    },
  }))
  columns.push({
    id: "actions", title: "操作", hideable: false,
    cell: row => <div className="flex gap-2">
      <Button variant="outline" size="sm" onClick={() => openForm(row)}>编辑</Button>
      <Button variant="ghost" size="sm" onClick={() => { setFormError(""); setRemove(row) }}><Trash2 />删除</Button>
    </div>,
  })

  const hasStatus = fields.some(field => field.key === "status")
  const autosaving = autosave.state === "saving"
  const formDirty = form ? JSON.stringify(form) !== savedRef.current : false
  const autosaveLine = !form ? ""
    : autosave.state === "error" ? `自动保存失败：${autosave.message || "请重试"}`
    : autosave.state === "saving" && editing?.id ? "正在自动保存…"
    : !editing?.id ? (formDirty ? "尚未保存，关闭时会提示保存。" : "")
    : formDirty ? "有未保存的修改，停顿约 2 秒后自动保存。"
    : autosave.state === "saved" && autosave.at ? `已自动保存 ${new Date(autosave.at).toLocaleTimeString("zh-CN", { hour12: false })}`
    : ""
  const autosaveTone = autosave.state === "error" ? "text-destructive" : "text-muted-foreground"
  return <section className="planning-page capability-page" aria-labelledby="management-title">
    <ConfirmDialog open={confirmReset && !!templateEditor} onOpenChange={setConfirmReset} title="恢复默认模板？"
      description="当前自定义内容将被删除。" tone="danger" confirmLabel="恢复默认" onConfirm={resetTemplate} />
    <PageHeader
      titleId="management-title"
      icon={<dataset.icon />}
      title={dataset.title}
      description={dataset.description}
      actions={<>
        <Button variant="outline" asChild><a href={`${API}/import-template?dataset=${page}`} download><Download />下载模板</a></Button>
        <Button variant="outline" asChild><a href={`${API}/export?dataset=${page}`} download><Download />导出数据</a></Button>
        <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><Upload />导入文档</Button>
        <input hidden ref={file} type="file" multiple accept={isReport ? ".xlsx,.csv,.docx,.pdf" : ".xlsx,.csv"}
          aria-label={isReport ? "批量导入管理中心文档，支持 Excel、CSV、Word 与 PDF" : "批量导入管理中心文档"}
          onChange={event => void importFiles(event.target.files)} />
        <Button variant="outline" disabled={busy || source?.mode !== "dingtalk"} onClick={() => void sync()}>
          <RefreshCw className={busy ? "animate-spin" : ""} />同步钉钉
        </Button>
        {isReport && <Button variant="outline" disabled={busy} onClick={openTemplateEditor}><LayoutTemplate />模板设置</Button>}
        <Button variant="outline" disabled={!source} onClick={openSettings}><Settings2 />设置</Button>
        <Button disabled={!fields.length || busy} onClick={() => openForm()}><Plus />新增记录</Button>
      </>}
    />

    {error && <div role="alert" className="planning-error">{error}<Button variant="outline" onClick={() => void load()}>重试</Button></div>}
    {notice && <div role="status" className="planning-notice">{notice}<Button variant="ghost" size="sm" onClick={() => setNotice("")}>关闭</Button></div>}

    <div className="exhibition-panel">
      <PageToolbar label={`${dataset.title}工具栏`}>
        <div className="flex flex-wrap items-center gap-3">
          {page === "annual" && <div className="flex w-full flex-wrap items-center gap-2" role="group" aria-label="按年份筛选">
            <span className="text-sm text-muted-foreground">年份</span>
            {years.map(value => <Button key={value} type="button" size="sm"
              variant={value === year ? "default" : "outline"} aria-pressed={value === year}
              onClick={() => setYear(value)}>{value}年</Button>)}
            <Button type="button" size="sm" variant={year === "all" ? "default" : "outline"}
              aria-pressed={year === "all"} onClick={() => setYear("all")}>全部</Button>
          </div>}
          <PageSearch type="search" aria-label={`搜索${dataset.title}`} placeholder="搜索当前列表" value={query} onChange={event => setQuery(event.target.value)} />
          {hasStatus && <Select label="状态筛选" value={status} onValueChange={setStatus}
            options={[{ value: "all", label: "全部状态" }, ...STATUS.map(value => ({ value, label: value }))]} />}
          <span className="text-sm text-muted-foreground" role="status">
            共 {filtered.length} 条{dirty ? ` · ${dirty} 条待同步` : ""} · 数据源：{source?.mode === "dingtalk" ? "钉钉多维表" : "本地文档"}
            {source?.mode === "dingtalk" ? `（${source.configured ? "已配置" : "未配置完整"}）` : ""}
            {source?.mode === "dingtalk" ? ` · 上次同步：${stamp(source.lastSync?.at)}` : ""}
          </span>
          {source?.autoSync && source.mode === "dingtalk" && <Badge variant="outline">自动同步 · 每 {source.intervalMinutes} 分钟</Badge>}
          {source?.lastError && source.mode === "dingtalk" && <span className="text-sm text-destructive">最近同步错误：{brief(source.lastError, 120)}</span>}
          <Button className="ml-auto" variant="ghost" size="icon" aria-label={loading ? "刷新中" : "刷新"} disabled={loading || busy}
            onClick={() => { void load(); loadTemplates() }}>
            <RefreshCw className={loading ? "animate-spin" : ""} />
          </Button>
        </div>
      </PageToolbar>
      <DataTable variant="library" selectable={false} rows={filtered} columns={columns} rowId={row => String(row.id)}
        rowLabel={row => isReport ? reportTitle(reportKind, row) : String(row[primary] ?? "")}
        rowClassName={row => row.reminder ? "bg-destructive/5" : undefined}
        loading={loading}
        filterKey={JSON.stringify([page, query, status])} label={`${dataset.title}列表`}
        empty={loading ? "正在加载…" : page === "annual" && year !== "all"
          ? `${year}年暂无记录，可新增记录或切换年份查看。`
          : "暂无记录，可新增、导入文档或从钉钉同步。"} minWidth={page === "annual" ? 1320 : 1080} />
    </div>

    <Dialog open={!!form} onOpenChange={open => { if (!open) requestClose() }}>
      <DialogContent className={`planning-edit-dialog ${isReport ? "sm:max-w-6xl" : "sm:max-w-3xl"}`} showCloseButton={!busy}
        onInteractOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => { event.preventDefault(); requestClose() }}>
        <DialogHeader>
          <DialogTitle>{editing ? "编辑" : "新增"}{isReport ? reportLabel : `${dataset.title}记录`}</DialogTitle>
          <DialogDescription>{isReport
            ? "正文按当前模板在线编辑，编辑已有记录时修改会自动保存；关闭时如有未保存内容会提示保存。支持导出 Word 或 PNG 长图。"
            : "编辑已有记录时修改会自动保存；关闭时如有未保存内容会提示保存。接入钉钉后可手动或自动同步回多维表。"}</DialogDescription>
        </DialogHeader>
        {form && <Form.Root onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          {isReport && editing?.reminder && <p role="alert" className="mx-6 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {reminderText(editing)}，请确认本期内容是否需要更新。
          </p>}
          <div className="planning-form-scroll">
            <fieldset disabled={busy} className="planning-form-fields">
              <div className={`grid gap-4 ${isReport ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                {editable.filter(field => field.kind !== "textarea" && field.kind !== "richtext").map(field =>
                  field.kind === "user" && field.multiple
                    ? <div className="planning-field" key={field.key}>
                      <span>{field.label}{field.required ? " *" : ""}</span>
                      <MultiUserSelect field={field} value={String(form[field.key] ?? "")} disabled={busy}
                        onChange={value => setForm({ ...form, [field.key]: value })} />
                    </div>
                    : <label className="planning-field" key={field.key}>
                      {field.label}{field.required ? " *" : ""}
                      {field.kind === "select" || field.kind === "user"
                        ? <Select label={field.label} className="w-full max-w-full" value={String(form[field.key] ?? "")}
                          onValueChange={value => setForm({ ...form, [field.key]: value })}
                          options={[{ value: "", label: "未选择" }, ...selectOptions(field, String(form[field.key] ?? ""))]} />
                        : <Input type={field.kind === "date" ? "date" : field.kind === "number" ? "number" : "text"}
                          min={field.kind === "number" ? 0 : undefined} step={field.kind === "number" ? 1 : undefined}
                          inputMode={field.kind === "number" ? "numeric" : undefined}
                          placeholder={field.kind === "number" ? "请输入整数" : undefined}
                          value={String(form[field.key] ?? "")} required={field.required}
                          onChange={event => setForm({ ...form, [field.key]: event.target.value })} />}
                    </label>)}
              </div>
              {editable.filter(field => field.kind === "textarea").map(field => <label className="planning-field" key={field.key}>
                {field.label}{field.required ? " *" : ""}
                <Textarea value={String(form[field.key] ?? "")} required={field.required} maxLength={field.max || 8000}
                  onChange={event => setForm({ ...form, [field.key]: event.target.value })} />
              </label>)}
              {isReport && editable.filter(field => field.kind === "richtext").map(field => <div className="planning-field" key={field.key}>
                <span>{field.label}{field.required ? " *" : ""}</span>
                <ManagementReportEditor
                  key={`${editing?.id || "new"}-${field.key}`}
                  initialValue={String(form[field.key] ?? "")}
                  template={templateContent}
                  title={String(form.title ?? "")}
                  label={field.label}
                  previous={previousReport}
                  disabled={busy}
                  onChange={html => setForm(current => current ? { ...current, [field.key]: html } : current)}
                  onError={setFormError} />
              </div>)}
            </fieldset>
          </div>
          <div className="planning-form-footer">
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            {!formError && autosaveLine && <p className={`text-xs ${autosaveTone}`} aria-live="polite">{autosaveLine}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy || autosaving} onClick={requestClose}>取消</Button>
              <Button type="submit" disabled={busy || autosaving}>{busy ? "保存中…" : editing?.id ? "保存并关闭" : "保存"}</Button>
            </DialogFooter>
          </div>
        </Form.Root>}
      </DialogContent>
    </Dialog>

    <Dialog open={closing} onOpenChange={open => { if (!open) setClosing(false) }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>有未保存的修改</DialogTitle>
          <DialogDescription>关闭前是否保存本次修改？保存失败时会保留在当前窗口并提示原因。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => { setClosing(false); scheduleAutosave() }}>继续编辑</Button>
          <Button type="button" variant="outline" onClick={closeForm}>不保存关闭</Button>
          <Button type="button" disabled={busy} onClick={() => void submitForm(true)}>{busy ? "保存中…" : "保存并关闭"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!templateEditor} onOpenChange={open => { if (!open && !busy) setTemplateEditor(null) }}>
      <DialogContent className="planning-edit-dialog sm:max-w-6xl" showCloseButton={!busy}
        onInteractOutside={event => { if (busy) event.preventDefault() }}
        onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{templateEditor ? `${reportName(templateEditor.dataset)}模板设置` : "模板设置"}</DialogTitle>
          <DialogDescription>
            保存后用于新建{templateEditor ? reportName(templateEditor.dataset) : ""}和“套用模板”，不会改动已有汇报正文；恢复默认可撤销自定义内容。
          </DialogDescription>
        </DialogHeader>
        {templateEditor && <div className="min-h-0 flex-1 overflow-y-auto">
          <ManagementReportEditor
            key={`template-${templateEditor.dataset}-${templateVersion}`}
            initialValue={templateEditor.content}
            template={templateEditor.content}
            title={`${reportName(templateEditor.dataset)}模板`}
            label="模板正文"
            disabled={busy}
            showTemplateAction={false}
            showExport={false}
            onChange={content => setTemplateEditor(current => current ? { ...current, content } : current)}
            onError={setTemplateError} />
          <p className="mt-3 text-xs text-muted-foreground">
            {templates?.[templateEditor.dataset]?.customized
              ? `当前为自定义模板，上次修改：${filled(templates[templateEditor.dataset].updatedAt)} · ${templates[templateEditor.dataset].updatedBy || "未知"}`
              : "当前为系统默认模板，保存后转为自定义模板。"}
          </p>
        </div>}
        <div className="planning-form-footer">
          {templateError && <p role="alert" className="text-sm text-destructive">{templateError}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmReset(true)}>恢复默认</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setTemplateEditor(null)}>取消</Button>
            <Button type="button" disabled={busy} onClick={() => void saveTemplate()}>{busy ? "保存中…" : "保存模板"}</Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={!!remove} onOpenChange={open => { if (!open && !busy) setRemove(null) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>删除记录</DialogTitle>
          <DialogDescription>
            {String(remove?.[primary] ?? "")} 将从列表移除；若来自钉钉，下次同步会一并删除多维表中的对应记录。
          </DialogDescription>
        </DialogHeader>
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setRemove(null)}>取消</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void removeRow()}>确认删除</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!settings} onOpenChange={open => { if (!open && !busy) setSettings(null) }}>
      <DialogContent className="management-dialog overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>数据源设置</DialogTitle>
          <DialogDescription>本地文档模式无需凭证；接入钉钉多维表后，可手动同步并在平台内编辑回写。凭证仅保存在本机数据目录。</DialogDescription>
        </DialogHeader>
        {settings && <div className="planning-form-fields">
          <label className="planning-field">数据源
            <Select label="数据源" className="w-full max-w-full" value={settings.mode}
              onValueChange={value => setSettings({ ...settings, mode: value as Settings["mode"] })}
              options={[{ value: "local", label: "本地文档（平台内维护）" }, { value: "dingtalk", label: "钉钉多维表" }]} />
          </label>
          {settings.mode === "dingtalk" && <>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="planning-field">AppKey<Input value={settings.appKey} maxLength={200} onChange={event => setSettings({ ...settings, appKey: event.target.value })} /></label>
              <label className="planning-field">AppSecret
                <Input type="password" autoComplete="new-password" maxLength={400}
                  placeholder={source?.hasSecret ? "已保存，留空保持不变" : "请输入应用 AppSecret"}
                  value={settings.appSecret} onChange={event => setSettings({ ...settings, appSecret: event.target.value })} />
              </label>
            </div>
            <label className="planning-field">多维表 Base ID<Input value={settings.baseId} maxLength={200} onChange={event => setSettings({ ...settings, baseId: event.target.value })} /></label>
            <div className="grid gap-4 sm:grid-cols-2">
              {DATASETS.map(name => <label className="planning-field" key={name}>
                {meta[name].title}数据表（ID 或名称）
                <Input value={settings.tables[name]} maxLength={200}
                  onChange={event => setSettings({ ...settings, tables: { ...settings.tables, [name]: event.target.value } })} />
              </label>)}
            </div>
            <p className="text-xs text-muted-foreground">多维表字段默认与平台列名一致（如「任务名称」「负责人」「状态」）；如实际字段不同，可在 data/management-source.json 的 fieldMap 中配置映射。</p>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings.autoSync}
                onCheckedChange={value => setSettings({ ...settings, autoSync: value === true })} />启用自动同步</label>
              <label className="planning-field max-w-48">间隔（分钟）
                <Input type="number" min={5} max={1440} value={settings.intervalMinutes}
                  onChange={event => setSettings({ ...settings, intervalMinutes: Number(event.target.value) || 30 })} />
              </label>
            </div>
          </>}
          {settingsError && <p role="alert" className="text-sm text-destructive">{settingsError}</p>}
        </div>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setSettings(null)}>取消</Button>
          <Button disabled={busy} onClick={() => void saveSettings()}>{busy ? "保存中…" : "保存设置"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!docxBatch} onOpenChange={open => { if (!open && !busy) setDocxBatch(null) }}>
      <DialogContent className="management-dialog overflow-y-auto sm:max-w-4xl" showCloseButton={!busy}
        onInteractOutside={event => { if (busy) event.preventDefault() }}
        onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>批量导入文档</DialogTitle>
          <DialogDescription>
            已解析 {docxBatch?.filter(item => !item.error).length || 0} 个 Word/PDF 文件。确认汇报人，并可逐条修正标题与
            {weeklyLike ? "周次" : "月份"}后一次性写入；解析失败的文件不会导入。
          </DialogDescription>
        </DialogHeader>
        {docxBatch && <fieldset disabled={busy} className="planning-form-fields">
          <label className="planning-field">汇报人 *
            <Select label="汇报人" className="w-full max-w-full" value={docxReporter}
              onValueChange={setDocxReporter}
              options={[{ value: "", label: "请选择汇报人" },
                ...(reporterField ? selectOptions(reporterField, docxReporter) : [])]} />
          </label>
          <div className="space-y-2">
            {docxBatch.map((item, index) => <div key={item.name + index}
              className={`rounded border p-3 ${item.error ? "border-destructive/40" : ""}`}>
              <p className="truncate text-sm font-medium" title={item.name}>{item.name}</p>
              {item.error
                ? <p className="mt-1 text-xs text-destructive">解析失败：{item.error}</p>
                : <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Input aria-label={`${item.name} 标题`} placeholder="汇报标题" value={item.title}
                    onChange={event => setDocxBatch(current => current && current.map((entry, position) =>
                      position === index ? { ...entry, title: event.target.value } : entry))} />
                  <Input aria-label={`${item.name} ${weeklyLike ? "周次" : "月份"}`}
                    placeholder={weeklyLike ? "如 2026-50周" : "如 2026-12"} value={item.cycle}
                    onChange={event => setDocxBatch(current => current && current.map((entry, position) =>
                      position === index ? { ...entry, cycle: event.target.value } : entry))} />
                </div>}
            </div>)}
          </div>
          {docxError && <p role="alert" className="text-sm text-destructive">{docxError}</p>}
        </fieldset>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setDocxBatch(null)}>取消</Button>
          <Button disabled={busy} onClick={() => void saveDocxBatch()}>
            {busy ? "导入中…" : `导入 ${docxBatch?.filter(item => !item.error).length || 0} 篇`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!importResult} onOpenChange={open => { if (!open) setImportResult(null) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{importResult?.failed ? "导入部分完成" : "导入完成"}</DialogTitle>
          <DialogDescription>新增 {importResult?.added} 条，跳过重复 {importResult?.skipped} 条，失败 {importResult?.failed} 条。</DialogDescription>
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto text-sm">
          {importResult?.errors.map((item, index) => <p className="text-destructive" key={index}>{item.row}：{item.message}</p>)}
        </div>
        <DialogFooter><Button onClick={() => setImportResult(null)}>关闭</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!syncResult} onOpenChange={open => { if (!open) setSyncResult(null) }}>
      <DialogContent className="management-dialog-short overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{syncResult?.ok ? "同步完成" : "同步完成（存在错误）"}</DialogTitle>
          <DialogDescription>{stamp(syncResult?.at)} · 方向：{syncResult?.direction === "both" ? "拉取并回写" : syncResult?.direction}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {syncResult && Object.entries(syncResult.stats).map(([name, values]) => <div key={name} className="flex flex-wrap items-center gap-2">
            <strong>{meta[name as ManagementDataset]?.title || name}</strong>
            <span className="text-muted-foreground">拉取 {values.pulled} · 回写 {values.pushed} · 保留本地待同步 {values.kept} · 远端已删 {values.removed} · 字段不完整 {values.invalid}</span>
          </div>)}
          {syncResult?.errors.map((item, index) => <p className="text-destructive" key={index}>
            {item.dataset ? (meta[item.dataset as ManagementDataset]?.title || item.dataset) + "：" : ""}{item.message}
          </p>)}
        </div>
        <DialogFooter><Button onClick={() => setSyncResult(null)}>关闭</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <p className="flex items-center gap-1 text-xs text-muted-foreground">
      <ChevronRight className="size-3" />管理中心仅管理员可见；所有修改均记录操作人与时间。
    </p>
  </section>
}
