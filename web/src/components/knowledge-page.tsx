import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import { PageHeader } from "@capability-ui/page-header"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Textarea } from "@capability-ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@capability-ui/dialog"
import { platformApi, type PlatformAccount } from "@/lib/platform-api"
import { BookOpen, ChartColumn, RefreshCw, Search, Upload } from "lucide-react"
import { KnowledgeAiPanel } from "./knowledge-ai-panel"
import "./knowledge-page.css"

const API = "/platform/knowledge"
const api = <T,>(path: string, options?: RequestInit) => platformApi<T>(API + path, options)
const post = <T,>(path: string, body: object) => api<T>(path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
const errText = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试。"

type Space = { key: string; name: string; kind: "normal" | "cost"; description: string; documentCount: number; access: "read" | "write" }
type SpaceOption = { key: string; name: string; kind: "normal" | "cost" }
type Meta = { visible: boolean; isAdmin: boolean; canSyncLedger?: boolean; spaces: Space[]; adminSpaceOptions?: SpaceOption[] }
type VersionRow = { version: number; content_format?: string; file_name?: string; file_hash?: string; approval_ref?: string; created_by?: string; created: string }
type Doc = {
  id: string; spaceKey: string; title: string; docType: string; status: "pending" | "published" | "archived";
  sourceKind: string; sourceSystem: string; sourceRef: string; sourceVersion: string; approvalRef: string;
  approvedBy: string; approvedAt: string; currentVersion: number; createdBy: string; created: string; updated: string;
  excerpt?: string; content?: string; contentFormat?: string; versions?: VersionRow[]
}
type Member = { accountId: string; permission: "read" | "write"; created: string }
type AuditRow = { id: string; actor: string; action: string; targetType: string; targetId: string; spaceKey: string; detail: Record<string, unknown>; created: string }
type Tab = "library" | "pending" | "spaces" | "audit"

const DOC_TYPES: Record<string, string> = {
  document: "通用文档", product_profile: "产品档案", prd: "需求规格", functional_design: "功能设计",
  performance_design: "性能设计", ui_design: "UI 设计", user_manual: "使用手册", standard_template: "规范模板",
  requirement_archive: "需求归档", competitor_intel: "竞品情报", market_info: "市场资讯", policy: "政策法规",
  planning_archive: "企划沉淀", cost_pricing: "成本与定价",
}
const STATUS_META: Record<Doc["status"], { label: string; tone: "success" | "warning" | "neutral" }> = {
  published: { label: "已发布", tone: "success" },
  pending: { label: "待审核", tone: "warning" },
  archived: { label: "已归档", tone: "neutral" },
}
const AUDIT_ACTIONS: Record<string, string> = {
  upload: "导入资料", publish: "审核发布", archive: "归档文档", ingest: "终版自动入库",
  ledger_sync: "同步竞争力档案", derived_sync: "派生文档同步",
  member_grant: "授权白名单", member_revoke: "撤销白名单",
  ai_qa: "AI 问答", ai_qa_done: "AI 问答完成", ai_plan: "AI 规划建议",
  ai_plan_done: "AI 规划完成", ai_draft: "AI 草稿待审核",
}
const TABS: { id: Tab; label: string; adminOnly?: boolean }[] = [
  { id: "library", label: "知识库" },
  { id: "pending", label: "待审核", adminOnly: true },
  { id: "spaces", label: "权限白名单", adminOnly: true },
  { id: "audit", label: "审计日志", adminOnly: true },
]
const inputCls = "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"

function sourceKindLabel(kind: string, long = false) {
  if (kind === "ingest") return long ? "审核终版自动入库" : "终版自动入库"
  if (kind === "ai_plan") return long ? "AI 生成草稿（需审核发布）" : "AI 生成草稿"
  if (kind === "ledger") return long ? "产品竞争力台账只读同步（派生档案）" : "竞争力台账同步"
  return long ? "外部资料上传（审核发布）" : "外部资料上传"
}

function formatDate(value?: string) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false })
}

function ToneChip({ tone = "neutral", children }: { tone?: "neutral" | "success" | "warning" | "danger" | "info"; children: ReactNode }) {
  const color = {
    neutral: "var(--status-neutral-fg)", success: "var(--status-success-fg)", warning: "var(--status-warning-fg)",
    danger: "var(--status-danger-fg)", info: "var(--status-info-fg)",
  }[tone]
  return <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium" style={{ color }}>{children}</span>
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{children}</span>
}

function ErrorBar({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{text}</p> : null
}

function NoticeBar({ text }: { text: string }) {
  return text ? <p role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm" style={{ color: "var(--status-success-fg)" }}>{text}</p> : null
}

function Panel({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="rounded-xl border bg-card p-4 shadow-sm">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
    {children}
  </section>
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1 text-xs font-medium text-muted-foreground">{label}{children}</label>
}

function spaceNames(meta: Meta | null) {
  const names: Record<string, string> = {}
  meta?.adminSpaceOptions?.forEach(item => { names[item.key] = item.name })
  meta?.spaces.forEach(item => { names[item.key] = item.name })
  return names
}

function DocCard({ doc, names, onOpen }: { doc: Doc; names: Record<string, string>; onOpen: (id: string) => void }) {
  const status = STATUS_META[doc.status] || { label: doc.status, tone: "neutral" as const }
  return <button type="button" onClick={() => onOpen(doc.id)}
    className="grid w-full gap-2 rounded-xl border bg-card p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow-md">
    <div className="flex items-start justify-between gap-2">
      <span className="break-words text-sm font-semibold">{doc.title}</span>
      <ToneChip tone={status.tone}>{status.label}</ToneChip>
    </div>
    {doc.excerpt ? <p className="line-clamp-2 break-words text-xs text-muted-foreground">{doc.excerpt}</p> : null}
    <div className="flex flex-wrap items-center gap-1.5">
      <Chip>{names[doc.spaceKey] || doc.spaceKey}</Chip>
      <Chip>{sourceKindLabel(doc.sourceKind)}</Chip>
      <Chip>V{doc.currentVersion}</Chip>
      {doc.sourceVersion ? <Chip>来源 {doc.sourceVersion}</Chip> : null}
    </div>
    <span className="text-xs text-muted-foreground">更新于 {formatDate(doc.updated)}</span>
  </button>
}

export function KnowledgePage({ account }: { account: PlatformAccount }) {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [accounts, setAccounts] = useState<PlatformAccount[]>([])
  const [tab, setTab] = useState<Tab>("library")
  const [tick, setTick] = useState(0)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [detail, setDetail] = useState<Doc | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [syncing, setSyncing] = useState(false)

  const loadMeta = useCallback(async () => {
    try {
      const data = await api<Meta>("/meta")
      setMeta(data)
      setError("")
    } catch (reason) { setError(errText(reason)) }
  }, [])

  useEffect(() => { void loadMeta() }, [loadMeta, tick])

  const isAdmin = !!meta?.isAdmin
  useEffect(() => {
    if (!isAdmin) { setAccounts([]); return }
    let alive = true
    platformApi<{ items: PlatformAccount[] }>("/platform/accounts")
      .then(value => { if (alive) setAccounts(value.items || []) })
      .catch(() => { if (alive) setAccounts([]) })
    return () => { alive = false }
  }, [isAdmin])

  const refresh = () => {
    setError("")
    setNotice("")
    setTick(value => value + 1)
  }

  const changed = (message: string) => {
    setError("")
    setNotice(message)
    setTick(value => value + 1)
  }

  async function openDoc(id: string) {
    setError("")
    try {
      const value = await api<Doc>("/documents/" + id)
      setDetail(value)
    } catch (reason) { setError(errText(reason)) }
  }

  async function syncLedger() {
    if (syncing) return
    setSyncing(true)
    setError("")
    setNotice("")
    try {
      const result = await post<{ summary: { total: number; created: number; updated: number; unchanged: number } }>("/competitiveness/sync", {})
      const s = result.summary
      changed(s.total ? `已同步产品竞争力档案：共 ${s.total} 个产品，新建 ${s.created}、更新 ${s.updated}、未变化 ${s.unchanged}。` : "竞争力台账暂无产品，未生成档案。")
    } catch (reason) { setError(errText(reason)) }
    finally { setSyncing(false) }
  }

  const names = useMemo(() => spaceNames(meta), [meta])
  const activeTab: Tab = tab !== "library" && !meta?.isAdmin ? "library" : tab
  const writableSpaces = useMemo(() => meta?.spaces.filter(item => item.access === "write") || [], [meta])
  const tabs = TABS.filter(item => !item.adminOnly || meta?.isAdmin)

  return <div className="grid gap-4">
    <PageHeader icon={<BookOpen className="size-5" />} title="部门知识库"
      description="仅审核通过的终版与已发布资料可检索；成本与定价数据存放在受限空间，按白名单显式授权并审计，管理员默认不可见。"
      actions={<>
        {meta?.canSyncLedger ? <Button variant="outline" size="sm" onClick={() => void syncLedger()} disabled={syncing}><ChartColumn />{syncing ? "同步中…" : "同步竞争力档案"}</Button> : null}
        <Button size="sm" onClick={() => { setError(""); setNotice(""); setUploadOpen(true) }} disabled={!writableSpaces.length}><Upload />导入资料</Button>
        <Button variant="outline" size="sm" onClick={refresh}><RefreshCw />刷新</Button>
      </>} />
    <ErrorBar text={error} />
    <NoticeBar text={notice} />
    {!meta ? <p role="status" className="text-sm text-muted-foreground">正在加载知识库…</p> : <>
      <div role="tablist" aria-label="知识库视图" className="flex flex-wrap items-center gap-2 border-b pb-2">
        {tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={activeTab === item.id}
          onClick={() => { setTab(item.id); setError("") }}
          className={`rounded-lg border px-3 py-1.5 text-sm transition ${activeTab === item.id ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted"}`}>
          {item.label}
        </button>)}
      </div>
      {activeTab === "library" ? <LibraryView meta={meta} names={names} tick={tick} onOpen={id => void openDoc(id)} /> : null}
      {activeTab === "pending" && meta.isAdmin ? <PendingView names={names} tick={tick} onOpen={id => void openDoc(id)} /> : null}
      {activeTab === "spaces" && meta.isAdmin ? <WhitelistView meta={meta} accounts={accounts} currentAccountId={account.id} onChanged={changed} /> : null}
      {activeTab === "audit" && meta.isAdmin ? <AuditView names={names} accounts={accounts} tick={tick} /> : null}
    </>}
    <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} spaces={writableSpaces} onDone={message => { setUploadOpen(false); changed(message) }} />
    <DocumentDialog doc={detail} names={names} isAdmin={!!meta?.isAdmin} onClose={() => setDetail(null)} onChanged={changed} />
  </div>
}

function LibraryView({ meta, names, tick, onOpen }: { meta: Meta; names: Record<string, string>; tick: number; onOpen: (id: string) => void }) {
  const [q, setQ] = useState("")
  const [appliedQ, setAppliedQ] = useState("")
  const [space, setSpace] = useState("")
  const [status, setStatus] = useState<"published" | "archived">("published")
  const [items, setItems] = useState<Doc[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedQ(q.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [q])

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const params = new URLSearchParams({ limit: "100" })
      if (space) params.set("space", space)
      if (appliedQ) params.set("q", appliedQ)
      if (meta.isAdmin && status !== "published") params.set("status", status)
      const result = await api<{ items: Doc[]; total: number }>("/documents?" + params.toString())
      setItems(result.items || [])
      setTotal(result.total || 0)
    } catch (reason) { setError(errText(reason)) }
    finally { setLoading(false) }
  }, [space, appliedQ, status, meta.isAdmin, tick])

  useEffect(() => { void load() }, [load])

  return <div className="grid gap-4">
    <Panel title="知识空间" actions={<>
      <Chip>{meta.spaces.length} 个可见空间</Chip>
      <Chip>{total} 篇文档</Chip>
      {space ? <Button variant="outline" size="xs" onClick={() => setSpace("")}>查看全部空间</Button> : null}
    </>}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {meta.spaces.map(item => {
          const selected = space === item.key
          return <button key={item.key} type="button" onClick={() => setSpace(selected ? "" : item.key)}
            aria-pressed={selected}
            className={`grid gap-1.5 rounded-xl border p-3 text-left transition ${selected ? "border-primary bg-primary/5" : "bg-card hover:border-primary/50 hover:bg-muted/30"}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold">{item.name}</span>
              {item.kind === "cost" ? <ToneChip tone="warning">受限空间</ToneChip> : null}
              <ToneChip tone={item.access === "write" ? "success" : "neutral"}>{item.access === "write" ? "可写" : "只读"}</ToneChip>
            </div>
            <p className="text-xs text-muted-foreground">{item.description}</p>
            <span className="text-xs text-muted-foreground">{item.documentCount} 篇已发布</span>
          </button>
        })}
      </div>
    </Panel>
    <KnowledgeAiPanel context={{ source: "知识库" }} defaultMode="plan" />
    <Panel title="文档检索" actions={meta.isAdmin ? <select className={inputCls + " w-32"} aria-label="文档状态" value={status} onChange={event => setStatus(event.target.value as "published" | "archived")}>
      <option value="published">已发布</option>
      <option value="archived">已归档</option>
    </select> : null}>
      <div className="mb-3 grid gap-2">
        <div className="relative">
          <Search className="absolute left-2 top-1.5 size-4 text-muted-foreground" />
          <Input className="pl-7" value={q} onChange={event => setQ(event.target.value)} placeholder="搜索标题或正文关键词…" aria-label="搜索知识库文档" />
        </div>
        <p className="text-xs text-muted-foreground">外部资料导入后需管理员审核发布；审核通过的企划终版由系统自动入库，无需人工操作。产品竞争力台账的 12 维档案由企划人员同步生成只读派生文档，供检索与 AI 规划引用。成本与定价资料只对白名单成员可见。</p>
      </div>
      <ErrorBar text={error} />
      {loading ? <p role="status" className="text-sm text-muted-foreground">正在检索文档…</p>
        : items.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">暂无符合条件的已发布文档</p>
          : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map(doc => <DocCard key={doc.id} doc={doc} names={names} onOpen={onOpen} />)}
          </div>}
    </Panel>
  </div>
}

function PendingView({ names, tick, onOpen }: { names: Record<string, string>; tick: number; onOpen: (id: string) => void }) {
  const [items, setItems] = useState<Doc[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const result = await api<{ items: Doc[] }>("/documents?status=pending&limit=100")
      setItems(result.items || [])
    } catch (reason) { setError(errText(reason)) }
    finally { setLoading(false) }
  }, [tick])

  useEffect(() => { void load() }, [load])

  return <Panel title="待审核文档" actions={<Chip>{items.length} 篇</Chip>}>
    <p className="mb-3 text-xs text-muted-foreground">仅管理员可查看与审核外部导入的资料；审核发布后文档才进入知识库检索。成本与定价空间的文档仅白名单管理员可审核发布。</p>
    <ErrorBar text={error} />
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在加载待审核文档…</p>
      : items.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">暂无待审核文档</p>
        : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map(doc => <DocCard key={doc.id} doc={doc} names={names} onOpen={onOpen} />)}
        </div>}
  </Panel>
}

function DocumentDialog({ doc, names, isAdmin, onClose, onChanged }: {
  doc: Doc | null; names: Record<string, string>; isAdmin: boolean; onClose: () => void; onChanged: (message: string) => void
}) {
  const [current, setCurrent] = useState<Doc | null>(doc)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => { setCurrent(doc); setError("") }, [doc])

  if (!current) return null
  const status = STATUS_META[current.status] || { label: current.status, tone: "neutral" as const }

  async function act(kind: "publish" | "archive") {
    if (!current || busy) return
    setBusy(true)
    setError("")
    try {
      const updated = await post<Doc>(`/documents/${current.id}/${kind}`, {})
      setCurrent(prev => prev ? { ...prev, ...updated, versions: prev.versions } : updated)
      onChanged(kind === "publish" ? "已审核发布，文档已进入知识库。" : "文档已归档。")
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  return <Dialog open={!!current} onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="knowledge-dialog max-w-3xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle className="break-words pr-8">{current.title}</DialogTitle>
        <DialogDescription>{names[current.spaceKey] || current.spaceKey} · {DOC_TYPES[current.docType] || current.docType} · 当前版本 V{current.currentVersion}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-1.5">
        <ToneChip tone={status.tone}>{status.label}</ToneChip>
        <Chip>{sourceKindLabel(current.sourceKind, true)}</Chip>
        {current.sourceVersion ? <Chip>来源版本 {current.sourceVersion}</Chip> : null}
      </div>
      <ErrorBar text={error} />
      <div className="grid gap-1 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
        <span>创建时间：{formatDate(current.created)}</span>
        <span>最近更新：{formatDate(current.updated)}</span>
        {current.sourceKind === "ingest" ? <>
          <span>来源系统：{current.sourceSystem || "—"} · 来源对象：{current.sourceRef || "—"}</span>
          <span>审批单：{current.approvalRef || "—"} · 审核人：{current.approvedBy || "—"} · 通过时间：{formatDate(current.approvedAt)}</span>
        </> : current.sourceKind === "ai_plan" ? <>
          <span>来源任务：{current.sourceRef || "—"} · 生成账号：{current.createdBy || "—"}</span>
          <span>草稿由 AI 生成，需管理员审核发布后进入可检索范围。</span>
        </> : current.sourceKind === "ledger" ? <>
          <span>来源系统：产品竞争力台账（12 维） · 来源对象：{current.sourceRef || "—"} · 来源版本：{current.sourceVersion || "—"}</span>
          <span>本档案由产品竞争力台账只读同步生成（派生文档，不在知识库内修改）；台账更新后重新同步将生成新版本。</span>
        </> : <span>导入账号：{current.createdBy || "—"}</span>}
      </div>
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">正文内容</h3>
        <pre className="knowledge-content overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/30 p-3 text-sm">{current.content || "暂无可展示正文。"}</pre>
      </div>
      {current.versions && current.versions.length > 0 ? <div className="grid gap-1">
        <h3 className="text-sm font-semibold">版本记录（{current.versions.length}）</h3>
        <ul className="grid gap-1">
          {current.versions.map(item => <li key={item.version} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs">
            <span className="font-medium">V{item.version} · {formatDate(item.created)}</span>
            <span className="text-muted-foreground">{item.approval_ref ? "审批单 " + item.approval_ref : item.created_by || "—"}{item.file_name ? " · " + item.file_name : ""}</span>
          </li>)}
        </ul>
      </div> : null}
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onClose}>关闭</Button>
        {isAdmin && current.status === "pending" ? <Button size="sm" disabled={busy} onClick={() => void act("publish")}>
          {busy ? "处理中…" : "审核发布"}
        </Button> : null}
        {isAdmin && current.status === "published" ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void act("archive")}>
          {busy ? "处理中…" : "归档"}
        </Button> : null}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

function UploadDialog({ open, onOpenChange, spaces, onDone }: {
  open: boolean; onOpenChange: (open: boolean) => void; spaces: Space[]; onDone: (message: string) => void
}) {
  const [spaceKey, setSpaceKey] = useState("")
  const [title, setTitle] = useState("")
  const [docType, setDocType] = useState("document")
  const [content, setContent] = useState("")
  const [fileName, setFileName] = useState("")
  const [idempotencyKey, setIdempotencyKey] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    const first = spaces[0]?.key || ""
    setSpaceKey(first)
    setDocType(first === "cost-pricing" ? "cost_pricing" : "document")
    setTitle("")
    setContent("")
    setFileName("")
    setIdempotencyKey("kb-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10))
    setError("")
  }, [open, spaces])

  function changeSpace(value: string) {
    setSpaceKey(value)
    if (value === "cost-pricing") setDocType("cost_pricing")
    else if (docType === "cost_pricing") setDocType("document")
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!title.trim() || !content.trim()) { setError("请填写标题与正文。"); return }
    setBusy(true)
    setError("")
    try {
      await post<Doc>("/documents", {
        spaceKey, title: title.trim(), content, docType, fileName: fileName.trim(), idempotencyKey,
      })
      onDone("资料已提交审核；管理员审核发布后进入知识库。")
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="knowledge-dialog max-w-2xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>导入知识库资料</DialogTitle>
        <DialogDescription>外部资料先进入待审核队列，管理员审核发布后才对可见范围内成员开放。审核终版请通过企划终审流程自动入库。</DialogDescription>
      </DialogHeader>
      <ErrorBar text={error} />
      <form className="grid gap-3" onSubmit={event => void submit(event)}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="所属空间">
            <select className={inputCls} value={spaceKey} onChange={event => changeSpace(event.target.value)}>
              {spaces.map(item => <option key={item.key} value={item.key}>{item.name}{item.kind === "cost" ? "（受限）" : ""}</option>)}
            </select>
          </Field>
          <Field label="文档类型">
            <select className={inputCls} value={docType} onChange={event => setDocType(event.target.value)}>
              {Object.entries(DOC_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="标题">
          <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} required />
        </Field>
        <Field label="正文（Markdown 或纯文本）">
          <Textarea className="min-h-48" value={content} onChange={event => setContent(event.target.value)} maxLength={500000} required />
        </Field>
        <Field label="原文件名（可选）">
          <Input value={fileName} onChange={event => setFileName(event.target.value)} maxLength={200} placeholder="例如：E7 产品档案 V1.0.pdf" />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>取消</Button>
          <Button type="submit" size="sm" disabled={busy || !spaces.length}>{busy ? "提交中…" : "提交审核"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function WhitelistView({ meta, accounts, currentAccountId, onChanged }: {
  meta: Meta; accounts: PlatformAccount[]; currentAccountId: string; onChanged: (message: string) => void
}) {
  const options = useMemo(() => (meta.adminSpaceOptions || []).filter(item => item.kind === "cost"), [meta.adminSpaceOptions])
  const [spaceKey, setSpaceKey] = useState(options[0]?.key || "")
  const [members, setMembers] = useState<Member[]>([])
  const [accountId, setAccountId] = useState("")
  const [permission, setPermission] = useState<"read" | "write">("read")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const accountMap = useMemo(() => new Map(accounts.map(item => [item.id, item])), [accounts])

  useEffect(() => {
    if (!options.length) { setSpaceKey(""); return }
    if (!options.some(item => item.key === spaceKey)) setSpaceKey(options[0].key)
  }, [options, spaceKey])

  const load = useCallback(async () => {
    if (!spaceKey) { setMembers([]); setLoading(false); return }
    setLoading(true)
    setError("")
    try {
      const result = await api<{ members: Member[] }>(`/spaces/${encodeURIComponent(spaceKey)}/members`)
      setMembers(result.members || [])
    } catch (reason) { setError(errText(reason)) }
    finally { setLoading(false) }
  }, [spaceKey])

  useEffect(() => { void load() }, [load])

  const available = useMemo(() => accounts.filter(item => item.active !== false && !item.deleted_at && !members.some(member => member.accountId === item.id)), [accounts, members])
  useEffect(() => {
    if (!available.some(item => item.id === accountId)) setAccountId(available[0]?.id || "")
  }, [available, accountId])

  async function save(targetId: string, action: "grant" | "revoke", nextPermission: "read" | "write", message: string) {
    if (!spaceKey || busy) return
    setBusy(true)
    setError("")
    try {
      const result = await post<{ members: Member[] }>(`/spaces/${encodeURIComponent(spaceKey)}/members`, {
        accountId: targetId, action, permission: nextPermission,
      })
      setMembers(result.members || [])
      onChanged(message)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!accountId) return
    const name = accountMap.get(accountId)?.name || accountId
    void save(accountId, "grant", permission, `已将 ${name} 加入白名单（${permission === "write" ? "可写" : "只读"}）。`)
  }

  if (!options.length) return <Panel title="权限白名单">
    <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">暂无受限空间需要维护白名单</p>
  </Panel>

  return <div className="grid gap-4">
    <Panel title="受限空间访问白名单" actions={<Chip>{members.length} 名成员</Chip>}>
      <div className="mb-3 grid gap-2">
        <Field label="受限空间">
          <select className={inputCls + " max-w-64"} value={spaceKey} onChange={event => { setSpaceKey(event.target.value); setError("") }}>
            {options.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
          </select>
        </Field>
        <p className="text-xs text-muted-foreground">管理员默认不可见成本与定价内容。需显式授权后成员才能读取；仅「可写」成员可导入资料，管理员发布该空间文档也须为白名单成员。所有授权、撤销与访问均记入审计日志。</p>
      </div>
      <ErrorBar text={error} />
      {loading ? <p role="status" className="text-sm text-muted-foreground">正在加载白名单…</p>
        : members.length === 0 ? <p className="mb-3 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">该空间暂无白名单成员</p>
          : <ul className="mb-3 grid gap-2">
            {members.map(member => {
              const person = accountMap.get(member.accountId)
              return <li key={member.accountId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{person?.name || member.accountId}</span>
                  {person?.login ? <span className="text-xs text-muted-foreground">{person.login}</span> : null}
                  {member.accountId === currentAccountId ? <Chip>我</Chip> : null}
                  <ToneChip tone={member.permission === "write" ? "success" : "info"}>{member.permission === "write" ? "可写" : "只读"}</ToneChip>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="outline" size="xs" disabled={busy}
                    onClick={() => void save(member.accountId, "grant", member.permission === "write" ? "read" : "write",
                      `已调整 ${person?.name || member.accountId} 的权限为${member.permission === "write" ? "只读" : "可写"}。`)}>
                    {member.permission === "write" ? "设为只读" : "设为可写"}
                  </Button>
                  <Button variant="ghost" size="xs" className="text-destructive" disabled={busy}
                    onClick={() => void save(member.accountId, "revoke", member.permission, `已移除 ${person?.name || member.accountId} 的白名单授权。`)}>移除</Button>
                </div>
              </li>
            })}
          </ul>}
      <form className="flex flex-wrap items-end gap-2 border-t pt-3" onSubmit={submit}>
        <Field label="选择账号">
          <select className={inputCls + " w-56"} value={accountId} onChange={event => setAccountId(event.target.value)} disabled={!available.length}>
            {available.length ? available.map(item => <option key={item.id} value={item.id}>{item.name}（{item.login}）{item.id === currentAccountId ? " · 我" : ""}</option>)
              : <option value="">没有可添加的账号</option>}
          </select>
        </Field>
        <Field label="权限">
          <select className={inputCls + " w-28"} value={permission} onChange={event => setPermission(event.target.value as "read" | "write")}>
            <option value="read">只读</option>
            <option value="write">可写</option>
          </select>
        </Field>
        <Button type="submit" size="sm" disabled={busy || !accountId}>{busy ? "保存中…" : "加入白名单"}</Button>
      </form>
    </Panel>
  </div>
}

function AuditView({ names, accounts, tick }: { names: Record<string, string>; accounts: PlatformAccount[]; tick: number }) {
  const [items, setItems] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const accountMap = useMemo(() => new Map(accounts.map(item => [item.id, item])), [accounts])

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const result = await api<{ items: AuditRow[] }>("/audit?limit=100")
      setItems(result.items || [])
    } catch (reason) { setError(errText(reason)) }
    finally { setLoading(false) }
  }, [tick])

  useEffect(() => { void load() }, [load])

  function detailText(row: AuditRow) {
    const detail = row.detail || {}
    const parts: string[] = []
    if (typeof detail.title === "string" && detail.title) parts.push("《" + detail.title + "》")
    if (typeof detail.accountId === "string" && detail.accountId) {
      const person = accountMap.get(detail.accountId)
      parts.push((person?.name || detail.accountId) + (detail.permission ? "（" + (detail.permission === "write" ? "可写" : "只读") + "）" : ""))
    }
    if (typeof detail.sourceRef === "string" && detail.sourceRef) parts.push("来源 " + detail.sourceRef)
    if (typeof detail.sourceVersion === "string" && detail.sourceVersion) parts.push("版本 " + detail.sourceVersion)
    if (typeof detail.approvalRef === "string" && detail.approvalRef) parts.push("审批单 " + detail.approvalRef)
    if (typeof detail.docType === "string" && detail.docType) parts.push(DOC_TYPES[detail.docType] || detail.docType)
    return parts.join(" · ") || row.targetId
  }

  return <Panel title="审计日志" actions={<Chip>{items.length} 条</Chip>}>
    <p className="mb-3 text-xs text-muted-foreground">记录导入、审核发布、归档、终版自动入库、竞争力档案同步与白名单变更。未获成本空间授权的管理员不会看到成本相关审计记录。</p>
    <ErrorBar text={error} />
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在加载审计日志…</p>
      : items.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">暂无审计记录</p>
        : <div className="overflow-x-auto rounded-lg border">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">时间</th>
                <th className="px-3 py-2 font-medium">操作人</th>
                <th className="px-3 py-2 font-medium">操作</th>
                <th className="px-3 py-2 font-medium">空间</th>
                <th className="px-3 py-2 font-medium">详情</th>
              </tr>
            </thead>
            <tbody>
              {items.map(row => {
                const actor = accountMap.get(row.actor)
                return <tr key={row.id} className="border-t">
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{formatDate(row.created)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{actor?.name || row.actor}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{AUDIT_ACTIONS[row.action] || row.action}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{names[row.spaceKey] || row.spaceKey || "—"}</td>
                  <td className="break-words px-3 py-2 text-xs text-muted-foreground">{detailText(row)}</td>
                </tr>
              })}
            </tbody>
          </table>
        </div>}
  </Panel>
}
