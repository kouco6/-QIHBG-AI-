import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { PageHeader } from "@capability-ui/page-header"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { platformApi } from "@/lib/platform-api"
import {
  Bell, BookOpen, Boxes, Check, Download, FileDown, FileUp, Heart, MessageCircle, Package, Plus,
  RefreshCw, Search, Send, ShieldCheck, Trash2, Upload, X,
} from "lucide-react"

const API = "/platform/hub"
const api = <T,>(path: string, options?: RequestInit) => platformApi<T>(API + path, options)
const post = <T,>(path: string, body: object) => api<T>(path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
const errText = (e: unknown) => e instanceof Error ? e.message : "操作失败，请重试。"

const CATEGORIES = ["市场调研", "产品企划", "需求分析", "原型设计", "UI设计", "效率提升", "未分类"]
const PLATFORMS = ["windows", "macos", "android", "ios", "linux"]
const TYPE_LABEL: Record<string, string> = { skill: "技能", expert: "专家", tool: "工具应用" }
const STATUS_LABEL: Record<string, string> = { private: "个人仓库", pending: "审核中", published: "已上架", rejected: "已驳回" }
const STATUS_CLASS: Record<string, string> = {
  private: "bg-muted text-muted-foreground", pending: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  published: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  rejected: "bg-destructive/10 text-destructive",
}
const CHUNK_SIZE = 8 * 1024 * 1024

type Account = { id: string; name: string; role: "admin" | "user"; can_review?: boolean; is_admin?: boolean }
type Version = { id: number; version: string; changelog: string; file_size: number; created_at: string; status: string }
type PackageRow = {
  id: number; name: string; display_name: string; type: string; summary: string; description: string;
  category: string; tags: string; author_id: string; author_name: string; publish_status: string;
  published_version_id: number | null; download_count: number; latest_version?: string;
  published_version?: string; platform?: string; file_ext?: string; reject_note?: string; updated_at?: string;
  versions?: Version[]; view_version?: { version: string } | null;
}
type PublishRequest = {
  id: number; pkg_name: string; display_name: string; type: string; author_name: string;
  kind: string; status: string; cur_version: string; published_version: string; note: string;
  review_note: string; changelog: string; needs_review: number; category: string; tags: string;
  summary: string; created_at: string; file_size: number;
}
type UpdateRow = {
  id: number; version: string; channel: string; file_name: string; file_size: number; sha256: string;
  notes: string; min_version: string; force_update: number; is_active: number; download_count: number; created_at: string;
}
type NoteRow = { id: number; kind: string; title: string; body: string; link: string; actor_name: string; is_read: number; created_at: string }
type CommentRow = { id: number; user_id: string; user_name: string; content: string; created_at: string }
type Social = { comments: CommentRow[]; comment_count: number; like_count: number; liked: boolean }
type ProfileRow = { id: number; name: string; description: string; scope: string; entry_count: number; daily_count: number; char_count: number }
type EntryRow = { id: number; section: string; entry_date: string | null; content: string; created_at: string }

function Chip({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ${className || "bg-muted text-muted-foreground"}`}>{children}</span>
}
function ErrorBar({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{text}</p> : null
}
function NoticeBar({ text }: { text: string }) {
  return text ? <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{text}</p> : null
}
function Panel({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="rounded-xl border bg-card p-4 shadow-sm">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
    {children}
  </section>
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1 text-xs font-medium text-muted-foreground">{label}{children}</label>
}
const inputCls = "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"

async function chunkedUpload(file: File, target: "tool" | "update", meta: object, onProgress: (n: number) => void) {
  const total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE))
  const init = await api<{ upload_id: string }>("/upload/init", { method: "POST" })
  const status = await api<{ received: number[] }>("/upload/status?upload_id=" + encodeURIComponent(init.upload_id))
  const received = new Set(status.received || [])
  for (let i = 0; i < total; i += 1) {
    if (!received.has(i)) {
      const blob = file.slice(i * CHUNK_SIZE, Math.min(file.size, (i + 1) * CHUNK_SIZE))
      let done = false
      for (let attempt = 0; attempt < 4 && !done; attempt += 1) {
        try {
          const res = await fetch(API + "/upload/chunk?upload_id=" + encodeURIComponent(init.upload_id) + "&index=" + i, {
            method: "POST", credentials: "same-origin",
            headers: { "Content-Type": "application/octet-stream" }, body: blob,
          })
          if (!res.ok) {
            const value = await res.json().catch(() => null) as { message?: string; error?: string } | null
            throw new Error(value?.message || value?.error || `分片 ${i + 1} 上传失败`)
          }
          done = true
        } catch (reason) {
          if (attempt === 3) throw reason
          await new Promise(resolve => setTimeout(resolve, 300 * 2 ** attempt))
        }
      }
    }
    onProgress(Math.round(((i + 1) * 100) / total))
  }
  return post<{ ok: boolean; errors?: string[]; package?: unknown; update?: unknown }>("/upload/merge", {
    upload_id: init.upload_id, total, target, filename: file.name, meta,
  })
}

// ---------------------------------------------------------------------------
// 资源广场
// ---------------------------------------------------------------------------
function SquareView({ account }: { account: Account }) {
  const [items, setItems] = useState<PackageRow[]>([])
  const [q, setQ] = useState(""), [category, setCategory] = useState(""), [type, setType] = useState(""), [sort, setSort] = useState("new")
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [detail, setDetail] = useState<PackageRow | null>(null), [social, setSocial] = useState<Social | null>(null)
  const [comment, setComment] = useState(""), [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError("")
    const params = new URLSearchParams()
    if (q.trim()) params.set("q", q.trim())
    if (category) params.set("category", category)
    if (type) params.set("type", type)
    params.set("sort", sort)
    try { setItems((await api<{ items: PackageRow[] }>("/?" + params.toString())).items || []) }
    catch (e) { setError(errText(e)); setItems([]) }
    finally { setLoading(false) }
  }, [q, category, type, sort])
  useEffect(() => { void load() }, [load])

  const openDetail = useCallback(async (name: string) => {
    setNotice(""); setComment(""); setBusy(true)
    try {
      const pkg = await api<PackageRow>("/package/" + encodeURIComponent(name))
      setDetail(pkg)
      if (pkg.publish_status === "published") setSocial(await api<Social>("/comments?name=" + encodeURIComponent(name)))
      else setSocial(null)
    } catch (e) { setError(errText(e)) }
    finally { setBusy(false) }
  }, [])
  const refreshSocial = async (name: string) => setSocial(await api<Social>("/comments?name=" + encodeURIComponent(name)))

  async function submitComment(e: FormEvent) {
    e.preventDefault()
    if (!detail || !comment.trim() || busy) return
    setBusy(true); setError("")
    try { await post("/comments", { name: detail.name, content: comment }); setComment(""); await refreshSocial(detail.name) }
    catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }
  async function toggleLike() {
    if (!detail || busy) return
    setBusy(true)
    try { await post("/likes/toggle", { name: detail.name }); await refreshSocial(detail.name) }
    catch (e) { setError(errText(e)) }
    finally { setBusy(false) }
  }

  return <div className="grid gap-4">
    <PageHeader icon={<Package className="size-5" />} title="AI 能力广场"
      description="技能、专家与工具应用统一上架；审核通过的版本对全员可见。"
      actions={<Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw />刷新</Button>} />
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title="筛选" actions={<Chip>{items.length} 个资源</Chip>}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="关键词"><div className="relative"><Search className="absolute left-2 top-1.5 size-4 text-muted-foreground" /><Input className="pl-7" value={q} onChange={e => setQ(e.target.value)} placeholder="名称 / 简介 / 标签" /></div></Field>
        <Field label="分类"><select className={inputCls} value={category} onChange={e => setCategory(e.target.value)}><option value="">全部分类</option>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
        <Field label="类型"><select className={inputCls} value={type} onChange={e => setType(e.target.value)}><option value="">全部类型</option><option value="skill">技能 / 专家</option><option value="tool">工具应用</option></select></Field>
        <Field label="排序"><select className={inputCls} value={sort} onChange={e => setSort(e.target.value)}><option value="new">最近更新</option><option value="hot">下载最多</option></select></Field>
      </div>
    </Panel>
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在加载能力资源…</p> : items.length === 0
      ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">暂无符合条件的资源</p>
      : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {items.map(pkg => <button key={pkg.id} type="button" onClick={() => void openDetail(pkg.name)}
          className="grid gap-2 rounded-xl border bg-card p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow-md">
          <div className="flex items-start justify-between gap-2">
            <span className="font-semibold">{pkg.display_name || pkg.name}</span>
            <Chip className={STATUS_CLASS[pkg.publish_status] || ""}>{STATUS_LABEL[pkg.publish_status] || pkg.publish_status}</Chip>
          </div>
          <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground">{pkg.summary || "暂无简介"}</p>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Chip className="bg-primary/10 text-primary">{TYPE_LABEL[pkg.type] || pkg.type}</Chip>
            {pkg.category ? <Chip>{pkg.category}</Chip> : null}
            {pkg.platform ? <Chip>{pkg.platform}</Chip> : null}
            {pkg.latest_version ? <Chip>v{pkg.latest_version}</Chip> : null}
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{pkg.author_name || "—"}</span><span>{pkg.download_count || 0} 次下载</span>
          </div>
        </button>)}
      </div>}

    <Dialog open={!!detail} onOpenChange={open => { if (!open) setDetail(null) }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {detail ? <>
          <DialogHeader>
            <DialogTitle>{detail.display_name || detail.name}</DialogTitle>
            <DialogDescription>{TYPE_LABEL[detail.type] || detail.type} · {detail.category || "未分类"} · 作者 {detail.author_name || "—"}</DialogDescription>
          </DialogHeader>
          <p className="whitespace-pre-wrap text-sm">{detail.description || detail.summary || "暂无详细说明"}</p>
          <div className="flex flex-wrap gap-2 text-xs">
            <Chip className="bg-primary/10 text-primary">v{detail.view_version?.version || detail.latest_version || "—"}</Chip>
            <Chip>{detail.download_count || 0} 次下载</Chip>
            {detail.tags ? detail.tags.split(",").filter(Boolean).map(t => <Chip key={t}>{t}</Chip>) : null}
          </div>
          <a href={API + "/download/" + encodeURIComponent(detail.name)} download
            className="inline-flex h-8 w-fit items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80">
            <Download className="size-4" />下载{detail.publish_status === "published" ? "广场版本" : "当前版本"}
          </a>
          {detail.versions?.length ? <div className="grid gap-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">版本历史</span>
            {detail.versions.map(v => <div key={v.id} className="flex justify-between rounded-md bg-muted/50 px-2 py-1"><span>v{v.version} · {v.status}</span><span>{v.changelog || v.created_at}</span></div>)}
          </div> : null}
          {social ? <>
            <div className="flex items-center gap-2 border-t pt-3">
              <Button variant="outline" size="sm" onClick={() => void toggleLike()} disabled={busy}>
                <Heart className={social.liked ? "fill-current text-red-500" : ""} />{social.like_count} 赞
              </Button>
              <Chip><MessageCircle className="mr-1 size-3" />{social.comment_count} 条评论</Chip>
            </div>
            <form onSubmit={e => void submitComment(e)} className="flex gap-2">
              <Input value={comment} onChange={e => setComment(e.target.value)} placeholder="写下你的评价…" maxLength={500} />
              <Button type="submit" size="sm" disabled={busy || !comment.trim()}><Send />发表</Button>
            </form>
            <div className="grid gap-2">
              {social.comments.map(c => <div key={c.id} className="rounded-lg border p-2 text-sm">
                <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground"><span>{c.user_name || "—"}</span><span>{c.created_at}</span></div>
                <p className="whitespace-pre-wrap">{c.content}</p>
                {account.id === c.user_id || account.role === "admin"
                  ? <Button variant="ghost" size="xs" className="mt-1" onClick={() => void post("/comments/delete", { id: c.id }).then(() => refreshSocial(detail.name))}><Trash2 />删除</Button>
                  : null}
              </div>)}
              {social.comments.length === 0 ? <p className="text-xs text-muted-foreground">还没有评论，来说第一句。</p> : null}
            </div>
          </> : <p className="text-xs text-muted-foreground">该资源尚未发布到广场，暂不开放评论与点赞。</p>}
        </> : null}
        <DialogFooter><Button variant="outline" size="sm" onClick={() => setDetail(null)}>关闭</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}

// ---------------------------------------------------------------------------
// 个人工作台
// ---------------------------------------------------------------------------
function WorkspaceView({ account }: { account: Account }) {
  const [tab, setTab] = useState<"packages" | "upload" | "memory" | "messages">("packages")
  const canReview = account.is_admin || account.can_review
  return <div className="grid gap-4">
    <PageHeader icon={<Boxes className="size-5" />} title="我的能力工作台"
      description="上传的资源先进入个人仓库，发布到广场需管理员审核。" />
    <div className="flex flex-wrap gap-2">
      {([["packages", "我的资源", Package], ["upload", "上传资源", Upload], ["memory", "智能体记忆", BookOpen], ["messages", "消息中心", Bell]] as const).map(([id, label, Icon]) =>
        <Button key={id} size="sm" variant={tab === id ? "default" : "outline"} onClick={() => setTab(id)}><Icon />{label}</Button>)}
      {canReview ? <Button size="sm" variant="outline" onClick={() => { location.hash = "#hub/admin" }}><ShieldCheck />发布审核</Button> : null}
    </div>
    {tab === "packages" ? <MyPackages account={account} /> : null}
    {tab === "upload" ? <UploadPanel account={account} /> : null}
    {tab === "memory" ? <MemoryPanel /> : null}
    {tab === "messages" ? <MessagesPanel /> : null}
  </div>
}

function MyPackages({ account }: { account: Account }) {
  const [items, setItems] = useState<PackageRow[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false), [target, setTarget] = useState<PackageRow | null>(null)
  const [form, setForm] = useState({ summary: "", category: "", tags: "", note: "" })
  const load = useCallback(async () => {
    try { setItems((await api<{ items: PackageRow[] }>("/workspace")).items || []) }
    catch (e) { setError(errText(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  function openPublish(pkg: PackageRow) {
    setTarget(pkg)
    setForm({ summary: pkg.summary || "", category: pkg.category || "未分类", tags: pkg.tags || "", note: "" })
  }
  async function run(action: "publish" | "withdraw", pkg: PackageRow) {
    setBusy(true); setError(""); setNotice("")
    try {
      if (action === "publish") await post("/publish/request", { name: pkg.name, ...form })
      else await post("/publish/withdraw", { name: pkg.name })
      setNotice(action === "publish" ? "发布申请已提交，等待管理员审核。" : "已从广场撤回。")
      setTarget(null); await load()
    } catch (e) { setError(errText(e)) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title="个人能力仓库" actions={<Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw />刷新</Button>}>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">还没有上传资源，切到「上传资源」开始。</p>
        : <div className="grid gap-2">
          {items.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{p.display_name || p.name}</span>
                <Chip className={STATUS_CLASS[p.publish_status] || ""}>{STATUS_LABEL[p.publish_status] || p.publish_status}</Chip>
                <Chip>{TYPE_LABEL[p.type] || p.type}</Chip>{p.latest_version ? <Chip>v{p.latest_version}</Chip> : null}</div>
              <p className="mt-1 text-xs text-muted-foreground">{p.summary || "暂无简介"}</p>
              {p.publish_status === "rejected" && p.reject_note ? <p className="mt-1 text-xs text-destructive">驳回原因：{p.reject_note}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <a href={API + "/download/" + encodeURIComponent(p.name)} download className="inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs hover:bg-muted"><Download className="size-3" />下载</a>
              {p.publish_status === "published"
                ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void run("withdraw", p)}>撤回</Button>
                : <Button size="sm" disabled={busy || p.publish_status === "pending"} onClick={() => openPublish(p)}>
                  {p.publish_status === "pending" ? "审核中" : "申请发布"}</Button>}
            </div>
          </div>)}
        </div>}
    </Panel>
    <Dialog open={!!target} onOpenChange={open => { if (!open) setTarget(null) }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>申请发布《{target?.display_name}》</DialogTitle>
          <DialogDescription>可顺带修订广场展示信息；审核通过后该版本成为广场冻结版本。</DialogDescription></DialogHeader>
        <div className="grid gap-3">
          <Field label="广场简介"><Input value={form.summary} onChange={e => setForm({ ...form, summary: e.target.value })} maxLength={200} /></Field>
          <Field label="分类"><select className={inputCls} value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
          <Field label="标签（逗号分隔）"><Input value={form.tags} onChange={e => setForm({ ...form, tags: e.target.value })} /></Field>
          <Field label="给审核人的说明"><Textarea value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} maxLength={200} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setTarget(null)}>取消</Button>
          <Button size="sm" disabled={busy} onClick={() => { if (target) void run("publish", target) }}>提交申请</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <p className="text-xs text-muted-foreground">当前账号：{account.name}（{account.role === "admin" ? "管理员" : "普通用户"}）</p>
  </div>
}

function UploadPanel({ account }: { account: Account }) {
  const [mode, setMode] = useState<"skill" | "tool">("skill")
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [progress, setProgress] = useState(0)
  const [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [meta, setMeta] = useState({ name: "", display_name: "", version: "", category: "效率提升", tags: "", summary: "", description: "", platform: "windows" })
  const [fileKey, setFileKey] = useState(0)
  const set = <K extends keyof typeof meta>(key: K, value: (typeof meta)[K]) => setMeta(prev => ({ ...prev, [key]: value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!file || busy) return
    setBusy(true); setError(""); setNotice(""); setProgress(0)
    try {
      if (mode === "skill") {
        const res = await fetch(API + "/upload", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/zip" }, body: file,
        })
        const value = await res.json().catch(() => null) as { message?: string; error?: string; errors?: string[] } | null
        if (!res.ok || value?.errors?.length) throw new Error(value?.errors?.join("；") || value?.message || value?.error || "上传失败")
        setNotice(`已导入个人仓库：${(value as unknown as { package?: PackageRow })?.package?.display_name || file.name}`)
      } else {
        const result = await chunkedUpload(file, "tool", {
          ...meta, file_ext: (file.name.match(/(\.tar\.gz|\.[^.]+)$/) || ["", ""])[1].replace(/^\./, ""),
        }, setProgress)
        if (!result.ok || result.errors?.length) throw new Error(result.errors?.join("；") || "导入失败")
        setNotice("工具应用已导入个人仓库。")
      }
      setFile(null); setFileKey(k => k + 1)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title="上传资源" actions={<div className="flex gap-2">
      <Button size="sm" variant={mode === "skill" ? "default" : "outline"} onClick={() => setMode("skill")}>技能 / 专家 zip（≤100MB）</Button>
      <Button size="sm" variant={mode === "tool" ? "default" : "outline"} onClick={() => setMode("tool")}>工具应用（≤500MB）</Button>
    </div>}>
      <form onSubmit={e => void submit(e)} className="grid gap-3">
        <Field label="选择文件"><Input key={fileKey} type="file" accept={mode === "skill" ? ".zip" : undefined}
          onChange={e => setFile(e.target.files?.[0] || null)} /></Field>
        {mode === "tool" ? <div className="grid gap-3 sm:grid-cols-2">
          <Field label="工具名称（小写字母/数字/连字符）"><Input value={meta.name} onChange={e => set("name", e.target.value)} placeholder="my-tool" required /></Field>
          <Field label="显示名称"><Input value={meta.display_name} onChange={e => set("display_name", e.target.value)} /></Field>
          <Field label="版本（可留空自动续号）"><Input value={meta.version} onChange={e => set("version", e.target.value)} placeholder="1.0.0" /></Field>
          <Field label="分类"><select className={inputCls} value={meta.category} onChange={e => set("category", e.target.value)}>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
          <Field label="适用平台（逗号分隔）"><Input value={meta.platform} onChange={e => set("platform", e.target.value)} placeholder="windows,linux" /></Field>
          <Field label="标签（逗号分隔）"><Input value={meta.tags} onChange={e => set("tags", e.target.value)} /></Field>
          <Field label="简介"><Input value={meta.summary} onChange={e => set("summary", e.target.value)} maxLength={50} /></Field>
          <Field label="详细说明"><Textarea value={meta.description} onChange={e => set("description", e.target.value)} /></Field>
          <p className="text-xs text-muted-foreground sm:col-span-2">允许扩展名：exe / dmg / apk / msi / appimage / zip / tar.gz / 7z / deb / rpm / ipa；平台可选 {PLATFORMS.join(" / ")}。</p>
        </div> : <p className="text-xs text-muted-foreground">zip 内需包含 SKILL.md（技能）或 EXPERT.md（专家），元数据从 frontmatter 读取。</p>}
        {busy && mode === "tool" ? <div className="grid gap-1">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} /></div>
          <span className="text-xs text-muted-foreground">分片上传进度 {progress}%（请勿关闭页面）</span>
        </div> : null}
        <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy || !file}><Upload />{busy ? "上传中…" : "开始上传"}</Button>
          <span className="self-center text-xs text-muted-foreground">{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "未选择文件"}</span></div>
      </form>
    </Panel>
    <p className="text-xs text-muted-foreground">上传归属：{account.name}。首传恒落个人仓库，发布到广场需审核。</p>
  </div>
}

function MemoryPanel() {
  const [profiles, setProfiles] = useState<ProfileRow[]>([]), [selected, setSelected] = useState<number | null>(null)
  const [entries, setEntries] = useState<EntryRow[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [newName, setNewName] = useState(""), [draft, setDraft] = useState(""), [section, setSection] = useState<"long" | "daily">("long")
  const [editing, setEditing] = useState<number | null>(null), [editText, setEditText] = useState("")
  const [importOpen, setImportOpen] = useState(false), [importText, setImportText] = useState("")
  const [importName, setImportName] = useState(""), [importFile, setImportFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const loadProfiles = useCallback(async () => {
    try { setProfiles((await api<{ items: ProfileRow[] }>("/memory/profiles")).items || []) }
    catch (e) { setError(errText(e)) }
  }, [])
  const loadEntries = useCallback(async (pid: number) => {
    try { setEntries((await api<{ items: EntryRow[] }>("/memory/entries?profile=" + pid)).items || []) }
    catch (e) { setError(errText(e)) }
  }, [])
  useEffect(() => { void loadProfiles() }, [loadProfiles])
  async function wrap(fn: () => Promise<unknown>, ok: string) {
    setError(""); setNotice("")
    try { await fn(); setNotice(ok); await loadProfiles(); if (selected) await loadEntries(selected) }
    catch (e) { setError(errText(e)) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <div className="grid gap-3 lg:grid-cols-[280px_1fr]">
      <Panel title="记忆身份" actions={<div className="flex gap-1">
        <Button size="sm" variant="outline" onClick={() => { setImportOpen(true); setError(""); setNotice("") }}><FileUp />导入</Button>
        <Button size="sm" variant="outline" disabled={!selected} onClick={() => void wrap(async () => {
          const data = await api<{ filename: string; content: string }>("/memory/export?profile=" + selected)
          const blob = new Blob([data.content], { type: "text/markdown;charset=utf-8" })
          const url = URL.createObjectURL(blob); const a = document.createElement("a")
          a.href = url; a.download = data.filename; a.click(); URL.revokeObjectURL(url)
        }, "已导出 markdown")}><FileDown />导出</Button>
        <Button size="sm" variant="outline" onClick={() => void wrap(async () => {
          if (!newName.trim()) throw new Error("请填写记忆名称")
          await post("/memory/profiles", { name: newName.trim(), scope: "project" }); setNewName("")
        }, "记忆已创建")}><Plus />新建</Button>
      </div>}>
        <div className="mb-2"><Input value={newName} onChange={e => setNewName(e.target.value)} placeholder="例如：鸿蒙项目记忆" maxLength={40} /></div>
        <div className="grid gap-1">
          {profiles.map(p => <button key={p.id} type="button" onClick={() => { setSelected(p.id); void loadEntries(p.id) }}
            className={`rounded-lg border p-2 text-left text-sm ${selected === p.id ? "border-primary bg-primary/5" : "hover:bg-muted"}`}>
            <div className="font-medium">{p.name}</div>
            <div className="text-xs text-muted-foreground">{p.entry_count} 条 · {p.char_count} 字 · {p.scope}</div>
          </button>)}
          {profiles.length === 0 ? <p className="text-xs text-muted-foreground">还没有记忆身份。</p> : null}
        </div>
      </Panel>
      <Panel title={selected ? "记忆条目" : "请选择一个记忆身份"}>
        {selected ? <>
          <div className="mb-3 flex flex-wrap gap-2">
            <select className={inputCls + " w-28"} value={section} onChange={e => setSection(e.target.value as "long" | "daily")}><option value="long">长期记忆</option><option value="daily">日志</option></select>
            <Textarea className="min-h-16 flex-1" value={draft} onChange={e => setDraft(e.target.value)} placeholder="写下一条记忆…" maxLength={4000} />
            <Button size="sm" onClick={() => void wrap(async () => {
              if (!draft.trim()) throw new Error("记忆内容不能为空")
              await post("/memory/entries/add", { profile: selected, section, content: draft }); setDraft("")
            }, "已追加")}><Plus />追加</Button>
            <Button size="sm" variant="outline" onClick={() => void wrap(() => post("/memory/profiles/delete", { id: selected }), "记忆已删除")}
              disabled={editing !== null}><Trash2 />删除身份</Button>
          </div>
          <div className="grid gap-2">
            {entries.map(en => <div key={en.id} className="rounded-lg border p-2 text-sm">
              <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>{en.section === "daily" ? `日志 ${en.entry_date || ""}` : "长期记忆"} · {en.created_at}</span>
                <span className="flex gap-1">
                  {en.section === "long" ? <Button size="xs" variant="ghost" onClick={() => { setEditing(en.id); setEditText(en.content) }}>编辑</Button> : null}
                  <Button size="xs" variant="ghost" onClick={() => void wrap(() => post("/memory/entries/delete", { profile: selected, id: en.id }), "已删除")}><Trash2 /></Button>
                </span>
              </div>
              {editing === en.id
                ? <div className="flex gap-2"><Textarea value={editText} onChange={e => setEditText(e.target.value)} maxLength={4000} />
                  <Button size="sm" onClick={() => void wrap(async () => { await post("/memory/entries/edit", { profile: selected, id: en.id, content: editText }); setEditing(null) }, "已保存")}><Check /></Button>
                  <Button size="sm" variant="outline" onClick={() => setEditing(null)}><X /></Button></div>
                : <p className="whitespace-pre-wrap">{en.content}</p>}
            </div>)}
            {entries.length === 0 ? <p className="text-xs text-muted-foreground">暂无条目。日志区只追加、不可改写。</p> : null}
          </div>
        </> : <p className="text-sm text-muted-foreground">左侧选择一个记忆身份后，可查看与维护长期记忆、日志条目。</p>}
      </Panel>
    </div>
    <Dialog open={importOpen} onOpenChange={setImportOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>批量导入记忆</DialogTitle>
          <DialogDescription>选择 .md/.txt/.zip 文件，或直接粘贴文本。按行首 ## 标题分块；文件名为 YYYY-MM-DD.md 的作为当日日志。</DialogDescription></DialogHeader>
        <div className="grid gap-3">
          <Field label="目标记忆身份">
            <select className={inputCls} value={importName} onChange={e => setImportName(e.target.value)}>
              <option value="">新建身份（用文件名或默认名）</option>
              {profiles.map(p => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="选择文件">
            <input ref={fileRef} type="file" accept=".md,.markdown,.txt,.zip"
              onChange={e => setImportFile(e.target.files?.[0] || null)} className="text-sm" />
          </Field>
          <Field label="或直接粘贴文本">
            <Textarea className="min-h-28" value={importText} onChange={e => setImportText(e.target.value)} placeholder="# 记忆标题

## 条目一
内容…" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setImportOpen(false)}>取消</Button>
          <Button onClick={() => void wrap(async () => {
            let pid = importName ? Number(importName) : 0
            if (!pid) {
              const base = (importFile?.name || "导入的记忆").replace(/\.(md|markdown|txt|zip)$/i, "").slice(0, 40) || "导入的记忆"
              const created = await post<{ profile: ProfileRow }>("/memory/profiles", { name: base, scope: "project" })
              pid = created.profile.id
              setImportName(String(pid)); await loadProfiles()
            }
            if (importFile && /\.zip$/i.test(importFile.name)) {
              const fd = new FormData(); fd.append("file", importFile)
              const resp = await fetch(API + "/memory/import-zip?profile=" + pid, { method: "POST", body: fd })
              const data = await resp.json() as { imported?: number; warnings?: string[]; ok?: boolean }
              if (!resp.ok || !data.ok) throw new Error((data.warnings || []).join("；") || "导入失败")
              if (data.warnings?.length) setNotice(data.warnings.join("；"))
            } else if (importFile) {
              const text = await importFile.text()
              await post("/memory/import", { profile: pid, text, filename: importFile.name })
            } else {
              if (!importText.trim()) throw new Error("请选择文件或粘贴文本")
              await post("/memory/import", { profile: pid, text: importText })
            }
            setImportOpen(false); setImportText(""); setImportFile(null)
            if (fileRef.current) fileRef.current.value = ""
            setSelected(pid); await loadEntries(pid)
          }, "记忆已导入")}><Upload />开始导入</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}

function MessagesPanel() {
  const [items, setItems] = useState<NoteRow[]>([]), [unread, setUnread] = useState(0), [box, setBox] = useState<"all" | "unread">("all")
  const [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [hasMore, setHasMore] = useState(false), [total, setTotal] = useState(0)
  const PAGE = 20
  const load = useCallback(async (offset = 0, append = false) => {
    try {
      const data = await api<{ items: NoteRow[]; unread: number; total: number; has_more: boolean }>(
        "/notifications?box=" + box + "&limit=" + PAGE + "&offset=" + offset)
      setItems(prev => append ? [...prev, ...(data.items || [])] : (data.items || []))
      setUnread(data.unread || 0); setTotal(data.total || 0); setHasMore(!!data.has_more)
    } catch (e) { setError(errText(e)) }
  }, [box])
  useEffect(() => { void load(0, false) }, [load])
  async function wrap(fn: () => Promise<unknown>, ok: string) {
    setError(""); setNotice("")
    try { await fn(); setNotice(ok); await load() } catch (e) { setError(errText(e)) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title="站内消息" actions={<div className="flex gap-2">
      <Button size="sm" variant={box === "all" ? "default" : "outline"} onClick={() => setBox("all")}>全部</Button>
      <Button size="sm" variant={box === "unread" ? "default" : "outline"} onClick={() => setBox("unread")}>未读 {unread}</Button>
      <Button size="sm" variant="outline" onClick={() => void wrap(() => post("/notifications/read-all", {}), "已全部标为已读")}><Check />全部已读</Button>
    </div>}>
      <div className="grid gap-2">
        {items.map(n => <div key={n.id} className={`rounded-lg border p-3 ${n.is_read ? "" : "border-primary/40 bg-primary/5"}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2"><Chip className="bg-primary/10 text-primary">{n.kind}</Chip><span className="text-sm font-medium">{n.title}</span></div>
              {n.body ? <p className="mt-1 text-xs text-muted-foreground">{n.body}</p> : null}
              <p className="mt-1 text-xs text-muted-foreground">{n.actor_name || "系统"} · {n.created_at}</p>
            </div>
            <div className="flex gap-1">
              {n.link ? <Button size="xs" variant="outline" onClick={() => { location.hash = n.link.startsWith("#") ? n.link : "#" + n.link }}>查看</Button> : null}
              {!n.is_read ? <Button size="xs" variant="outline" onClick={() => void wrap(() => post("/notifications/read", { id: n.id }), "已标为已读")}>标已读</Button> : null}
              <Button size="xs" variant="ghost" onClick={() => void wrap(() => post("/notifications/delete", { id: n.id }), "已删除")}><Trash2 /></Button>
            </div>
          </div>
        </div>)}
        {items.length === 0 ? <p className="text-sm text-muted-foreground">暂无消息。</p> : null}
        {hasMore ? <div className="flex justify-center pt-1"><Button size="sm" variant="outline" onClick={() => void load(items.length, true)}>加载更多（共 {total} 条）</Button></div> : null}
      </div>
    </Panel>
  </div>
}

// ---------------------------------------------------------------------------
// 后台：发布审核 + 更新包分发（仅管理员）
// ---------------------------------------------------------------------------
function AdminView({ account }: { account: Account }) {
  const [tab, setTab] = useState<"review" | "updates">("review")
  const [perm, setPerm] = useState<{ is_admin: boolean; can_review: boolean } | null>(null)
  useEffect(() => { let alive = true; api<{ is_admin: boolean; can_review: boolean }>("/session")
    .then(p => { if (alive) setPerm(p) }).catch(() => { if (alive) setPerm({ is_admin: false, can_review: false }) }); return () => { alive = false } }, [])
  const isAdmin = perm ? perm.is_admin : account.is_admin ?? account.role === "admin"
  const canReview = perm ? perm.can_review : (isAdmin || account.can_review)
  if (!canReview) return <div className="grid gap-3"><PageHeader icon={<ShieldCheck className="size-5" />} title="能力库管理" />
    <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">仅管理员或审核员可访问。</p></div>
  return <div className="grid gap-4">
    <PageHeader icon={<ShieldCheck className="size-5" />} title="能力库管理"
      description={isAdmin ? "发布审核与工作台更新包分发统一在此维护；平台内只有这一套更新协议。" : "审核员可处理发布申请；更新包分发仅管理员可维护。"} />
    <div className="flex gap-2">
      <Button size="sm" variant={tab === "review" ? "default" : "outline"} onClick={() => setTab("review")}><Check />发布审核</Button>
      {isAdmin ? <Button size="sm" variant={tab === "updates" ? "default" : "outline"} onClick={() => setTab("updates")}><Package />更新包分发</Button> : null}
    </div>
    {tab === "review" ? <ReviewPanel /> : (isAdmin ? <UpdatesPanel /> : null)}
  </div>
}

function ReviewPanel() {
  const [pending, setPending] = useState<PublishRequest[]>([]), [recent, setRecent] = useState<PublishRequest[]>([])
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false)
  const [note, setNote] = useState("")
  const load = useCallback(async () => {
    try { const data = await api<{ items: PublishRequest[]; recent: PublishRequest[] }>("/publish/pending"); setPending(data.items || []); setRecent(data.recent || []) }
    catch (e) { setError(errText(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  async function review(id: number, action: "approve" | "reject") {
    setBusy(true); setError(""); setNotice("")
    try { await post("/publish/review", { id, action, note }); setNote(""); setNotice(action === "approve" ? "已通过并上架广场。" : "已驳回，资源退回作者个人仓库。"); await load() }
    catch (e) { setError(errText(e)) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title={`待审核申请（${pending.length}）`} actions={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />刷新</Button>}>
      <div className="mb-3"><Field label="审核意见（通过/驳回都会发给作者）"><Input value={note} onChange={e => setNote(e.target.value)} maxLength={200} placeholder="可选" /></Field></div>
      {pending.length === 0 ? <p className="text-sm text-muted-foreground">暂无待审核申请。</p> : <div className="grid gap-2">
        {pending.map(r => <div key={r.id} className="grid gap-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><span className="font-medium">{r.display_name}</span> <Chip className="bg-amber-100 text-amber-800">{r.kind === "update" ? "更新广场版本" : "首次上架"}</Chip></div>
            <span className="text-xs text-muted-foreground">v{r.cur_version} · {r.author_name} · {r.created_at}</span>
          </div>
          <p className="text-xs text-muted-foreground">分类 {r.category || "—"} · 简介 {r.summary || "—"} {r.needs_review ? "· 含可执行文件，需重点检查" : ""}</p>
          {r.note ? <p className="text-xs">作者说明：{r.note}</p> : null}
          {r.changelog ? <p className="text-xs text-muted-foreground">更新日志：{r.changelog}</p> : null}
          <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void review(r.id, "approve")}><Check />通过</Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void review(r.id, "reject")}><X />驳回</Button></div>
        </div>)}
      </div>}
    </Panel>
    {recent.length ? <Panel title="最近处理"><div className="grid gap-1 text-xs">
      {recent.map(r => <div key={r.id} className="flex justify-between rounded-md bg-muted/50 px-2 py-1"><span>{r.display_name} · {r.status}</span><span>{r.review_note || "—"}</span></div>)}
    </div></Panel> : null}
  </div>
}

function UpdatesPanel() {
  const [items, setItems] = useState<UpdateRow[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState(0), [file, setFile] = useState<File | null>(null)
  const [form, setForm] = useState({ version: "", channel: "stable", min_version: "", force_update: false, notes: "" })
  const [fileKey, setFileKey] = useState(0)
  const load = useCallback(async () => {
    try { setItems((await api<{ items: UpdateRow[] }>("/update/list")).items || []) } catch (e) { setError(errText(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm(prev => ({ ...prev, [key]: value }))
  async function importUpdate(e: FormEvent) {
    e.preventDefault()
    if (!file || busy) return
    setBusy(true); setError(""); setNotice(""); setProgress(0)
    try {
      const result = await chunkedUpload(file, "update", {
        ...form, force_update: form.force_update ? "1" : "0", filename: file.name,
      }, setProgress)
      if (!result.ok || result.errors?.length) throw new Error(result.errors?.join("；") || "导入失败")
      setNotice(`更新包 v${form.version}（${form.channel}）已导入。`)
      setForm({ version: "", channel: "stable", min_version: "", force_update: false, notes: "" })
      setFile(null); setFileKey(k => k + 1)
      await load()
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }
  async function action(id: number, kind: "toggle" | "delete", label: string) {
    setError(""); setNotice("")
    try { await post("/update/" + kind, { id }); setNotice(label); await load() } catch (e) { setError(errText(e)) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title="导入更新包（分片上传，≤500MB）">
      <form onSubmit={e => void importUpdate(e)} className="grid gap-3 sm:grid-cols-2">
        <Field label="版本号（严格三段）"><Input value={form.version} onChange={e => set("version", e.target.value)} placeholder="1.2.0" required /></Field>
        <Field label="通道"><select className={inputCls} value={form.channel} onChange={e => set("channel", e.target.value)}><option value="stable">稳定版 stable</option><option value="beta">测试版 beta</option></select></Field>
        <Field label="最低版本 min_version（可选）"><Input value={form.min_version} onChange={e => set("min_version", e.target.value)} placeholder="1.0.0" /></Field>
        <Field label="强制更新"><label className="flex h-8 items-center gap-2 text-sm"><input type="checkbox" checked={form.force_update} onChange={e => set("force_update", e.target.checked)} />客户端必须升级</label></Field>
        <Field label="更新说明"><Textarea className="sm:col-span-2" value={form.notes} onChange={e => set("notes", e.target.value)} maxLength={4000} /></Field>
        <Field label="更新包文件"><Input key={fileKey} type="file" onChange={e => setFile(e.target.files?.[0] || null)} /></Field>
        <div className="flex items-end gap-2 sm:col-span-2">
          <Button type="submit" size="sm" disabled={busy || !file}><Upload />{busy ? "上传中…" : "导入"}</Button>
          <span className="text-xs text-muted-foreground">{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "支持 zip/exe/msi/dmg/pkg/7z/rar/tar.gz"}</span>
        </div>
      </form>
      {busy ? <div className="mt-2 grid gap-1"><div className="h-2 w-full overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} /></div><span className="text-xs text-muted-foreground">进度 {progress}%</span></div> : null}
      <p className="mt-2 text-xs text-muted-foreground">客户端检查更新：GET {API}/update/latest?channel=stable&amp;current=x.y.z（公开只读，返回签名下载链接与 sha256）。</p>
    </Panel>
    <Panel title={`历史更新包（${items.length}）`} actions={<Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw />刷新</Button>}>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">暂无更新包。</p> : <div className="grid gap-2">
        {items.map(u => <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><span className="font-medium">v{u.version}</span>
              <Chip className="bg-primary/10 text-primary">{u.channel}</Chip>
              <Chip className={u.is_active ? STATUS_CLASS.published : ""}>{u.is_active ? "已上架" : "已下架"}</Chip>
              {u.force_update ? <Chip className="bg-destructive/10 text-destructive">强制</Chip> : null}</div>
            <p className="mt-1 text-xs text-muted-foreground">{u.file_name} · {(u.file_size / 1024 / 1024).toFixed(1)} MB · {u.download_count} 次下载 · sha256 {u.sha256.slice(0, 12)}…</p>
            {u.notes ? <p className="mt-1 text-xs">{u.notes}</p> : null}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void action(u.id, "toggle", u.is_active ? "已下架" : "已上架")}>{u.is_active ? "下架" : "上架"}</Button>
            <Button size="sm" variant="ghost" onClick={() => void action(u.id, "delete", "已删除")}><Trash2 />删除</Button>
          </div>
        </div>)}
      </div>}
    </Panel>
  </div>
}

export type HubView = "square" | "workspace" | "admin"
export function HubPage({ view, account }: { view: HubView; account: Account }) {
  if (view === "square") return <SquareView account={account} />
  if (view === "workspace") return <WorkspaceView account={account} />
  return <AdminView account={account} />
}
