import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { CalendarClock, CalendarRange, ChevronRight, ClipboardList, Download, FileSpreadsheet, Plus, RefreshCw, Settings2, Trash2, Upload } from "lucide-react"
import { PageHeader, PageToolbar } from "@capability-ui/page-header"
import { PageSearch } from "@capability-ui/page-search"
import { Badge } from "@capability-ui/badge"
import { Button } from "@capability-ui/button"
import { Checkbox } from "@capability-ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@capability-ui/dialog"
import { Input } from "@capability-ui/input"
import { Select } from "@capability-ui/select"
import { Textarea } from "@capability-ui/textarea"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import { platformApi } from "@/lib/platform-api"
import "./planning-pages.css"

const API = "/platform/v2/management"
export type ManagementDataset = "annual" | "tasks" | "weekly" | "monthly"
type Field = { key: string; label: string; kind: "text" | "textarea" | "date" | "number" | "select" | "user" | "percent"; required?: boolean; max?: number; options?: string[]; computed?: boolean }
type Row = Record<string, string | number | boolean | undefined> & {
  id?: string; revision?: number; dirty?: boolean; remote?: boolean; updatedAt?: string; updatedBy?: string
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
type Settings = {
  mode: "local" | "dingtalk"; appKey: string; appSecret: string; baseId: string
  tables: Record<ManagementDataset, string>; autoSync: boolean; intervalMinutes: number
}

const DATASETS: ManagementDataset[] = ["annual", "tasks", "weekly", "monthly"]
const STATUS = ["未开始", "进行中", "已完成", "已延期"]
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
    description: "按人按周汇总本周完成、下周计划与风险求助。",
    columns: ["reporter", "week", "period", "done", "submitted"],
  },
  monthly: {
    title: "月报管理", icon: CalendarClock,
    description: "按月汇总工作成果、下月计划与关键指标。",
    columns: ["reporter", "month", "summary", "submitted"],
  },
}
const message = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试。"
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
  tables: { annual: "", tasks: "", weekly: "", monthly: "" }, autoSync: false, intervalMinutes: 30,
})

export function ManagementCenterPage({ page }: { page: ManagementDataset }) {
  const [payload, setPayload] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [query, setQuery] = useState(""), [status, setStatus] = useState("all")
  const [form, setForm] = useState<Record<string, string | number> | null>(null)
  const [editing, setEditing] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false), [formError, setFormError] = useState("")
  const [remove, setRemove] = useState<Row | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [settingsError, setSettingsError] = useState("")
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)

  const dataset = meta[page]
  const fields = payload?.fields || []
  const source = payload?.source
  const editable = useMemo(() => fields.filter(field => !field.computed), [fields])
  const primary = page === "annual" ? "title" : dataset.columns[0]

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

  useEffect(() => { setQuery(""); setStatus("all"); void load() }, [load])

  const labels = useMemo(() => Object.fromEntries(fields.map(field => [field.key, field.label])), [fields])
  const items = payload?.items || []
  const dirty = items.filter(item => item.dirty).length
  const filtered = useMemo(() => items.filter(item => {
    if (status !== "all" && String(item.status ?? "") !== status) return false
    if (!query.trim()) return true
    return fields.some(field => String(item[field.key] ?? "").toLowerCase().includes(query.trim().toLowerCase()))
  }), [items, fields, query, status])

  function openForm(row?: Row) {
    setFormError("")
    setEditing(row || null)
    setForm(row ? Object.fromEntries(editable.map(field => [field.key, String(row[field.key] ?? "")])) : emptyForm(editable))
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!form || busy) return
    setBusy(true); setFormError("")
    try {
      const body = editing?.id ? { ...form, dataset: page, revision: editing.revision } : { ...form, dataset: page }
      if (editing?.id) await post(`/records/${editing.id}?dataset=${page}`, body)
      else await post(`/records?dataset=${page}`, body)
      setForm(null); setEditing(null); setNotice("记录已保存。"); await load()
    } catch (reason) { setFormError(message(reason)) } finally { setBusy(false) }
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

  async function importFile(chosen?: File) {
    if (!chosen || busy) return
    if (!/\.(xlsx|csv)$/i.test(chosen.name) || chosen.size > 10 * 1024 * 1024) {
      setError("请上传不超过 10 MB 的 .xlsx 或 .csv 文件。"); return
    }
    setBusy(true); setError("")
    try {
      const result = await platformApi<ImportResult>(
        `${API}/import?dataset=${page}&filename=${encodeURIComponent(chosen.name)}`,
        { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: chosen })
      setImportResult(result); await load()
    } catch (reason) { setError(message(reason)) } finally {
      setBusy(false); if (file.current) file.current.value = ""
    }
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

  const columns: DataColumn<Row>[] = dataset.columns.map(key => ({
    id: key,
    title: labels[key] || key,
    hideable: key !== primary,
    value: row => String(row[key] ?? ""),
    className: ["done", "summary", "note", "plan", "changes"].includes(key) ? "min-w-64 max-w-96 whitespace-normal" : undefined,
    cell: row => {
      const value = row[key]
      if (key === primary) {
        return <button type="button" className="capability-record-name text-left" onClick={() => openForm(row)}>{String(value ?? "") || "未命名"}</button>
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
  return <section className="planning-page capability-page" aria-labelledby="management-title">
    <PageHeader
      titleId="management-title"
      icon={<dataset.icon />}
      title={dataset.title}
      description={dataset.description}
      actions={<>
        <Button variant="outline" asChild><a href={`${API}/import-template?dataset=${page}`} download><Download />下载模板</a></Button>
        <Button variant="outline" asChild><a href={`${API}/export?dataset=${page}`} download><Download />导出数据</a></Button>
        <Button variant="outline" disabled={busy} onClick={() => file.current?.click()}><Upload />导入文档</Button>
        <input hidden ref={file} type="file" accept=".xlsx,.csv" aria-label="导入管理中心文档" onChange={event => void importFile(event.target.files?.[0])} />
        <Button variant="outline" disabled={busy || source?.mode !== "dingtalk"} onClick={() => void sync()}>
          <RefreshCw className={busy ? "animate-spin" : ""} />同步钉钉
        </Button>
        <Button variant="outline" disabled={!source} onClick={openSettings}><Settings2 />设置</Button>
        <Button disabled={!fields.length || busy} onClick={() => openForm()}><Plus />新增记录</Button>
      </>}
    />

    {error && <div role="alert" className="planning-error">{error}<Button variant="outline" onClick={() => void load()}>重试</Button></div>}
    {notice && <div role="status" className="planning-notice">{notice}<Button variant="ghost" size="sm" onClick={() => setNotice("")}>关闭</Button></div>}

    <div className="exhibition-panel">
      <PageToolbar label={`${dataset.title}工具栏`}>
        <div className="flex flex-wrap items-center gap-3">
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
          <Button className="ml-auto" variant="ghost" size="icon" aria-label={loading ? "刷新中" : "刷新"} disabled={loading || busy} onClick={() => void load()}>
            <RefreshCw className={loading ? "animate-spin" : ""} />
          </Button>
        </div>
      </PageToolbar>
      <DataTable variant="library" selectable={false} rows={filtered} columns={columns} rowId={row => String(row.id)}
        rowLabel={row => String(row[primary] ?? "")} loading={loading}
        filterKey={JSON.stringify([page, query, status])} label={`${dataset.title}列表`}
        empty={loading ? "正在加载…" : "暂无记录，可新增、导入文档或从钉钉同步。"} minWidth={page === "annual" ? 1320 : 1080} />
    </div>

    <Dialog open={!!form} onOpenChange={open => { if (!open && !busy) { setForm(null); setEditing(null) } }}>
      <DialogContent className="planning-edit-dialog sm:max-w-3xl" showCloseButton={!busy}
        onInteractOutside={event => event.preventDefault()}
        onEscapeKeyDown={event => { event.preventDefault(); if (!busy) { setForm(null); setEditing(null) } }}>
        <DialogHeader>
          <DialogTitle>{editing ? "编辑" : "新增"}{dataset.title}记录</DialogTitle>
          <DialogDescription>保存后立即写入平台数据；接入钉钉后可手动或自动同步回多维表。</DialogDescription>
        </DialogHeader>
        {form && <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <div className="planning-form-scroll">
            <fieldset disabled={busy} className="planning-form-fields">
              <div className="grid gap-4 sm:grid-cols-2">
                {editable.filter(field => field.kind !== "textarea").map(field => <label className="planning-field" key={field.key}>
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
            </fieldset>
          </div>
          <div className="planning-form-footer">
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => { setForm(null); setEditing(null) }}>取消</Button>
              <Button type="submit" disabled={busy}>{busy ? "保存中…" : "保存"}</Button>
            </DialogFooter>
          </div>
        </form>}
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
      <DialogContent className="max-h-[88svh] overflow-y-auto sm:max-w-2xl">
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
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-2xl">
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
