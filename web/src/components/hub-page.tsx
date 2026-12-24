import { Select } from "@capability-ui/select"
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from "react"
import JSZip from "jszip"
import { PageHeader } from "@capability-ui/page-header"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Textarea } from "@capability-ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@capability-ui/dialog"
import { platformApi } from "@/lib/platform-api"
import {
  Bell, BookOpen, Boxes, Check, Download, FileDown, FileUp, Heart, MessageCircle, Package, Pencil, Plus,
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
const MAX_SKILL_MB = 100
const MAX_TOOL_MB = 500
const TOOL_EXTS = [".exe", ".dmg", ".apk", ".msi", ".appimage", ".zip", ".tar.gz", ".7z", ".deb", ".rpm", ".ipa"]

function uploadIssue(file: File, mode: "skill" | "tool") {
  const name = file.name.toLowerCase()
  if (mode === "skill") {
    if (!name.endsWith(".zip")) return "技能 / 专家包仅支持 .zip 文件。"
    if (file.size > MAX_SKILL_MB * 1024 * 1024) return `技能包体积超过上限 ${MAX_SKILL_MB}MB。`
    return ""
  }
  if (!TOOL_EXTS.some(ext => name.endsWith(ext))) return `工具应用仅支持 ${TOOL_EXTS.map(ext => ext.slice(1)).join(" / ")} 文件。`
  if (file.size > MAX_TOOL_MB * 1024 * 1024) return `工具安装包体积超过上限 ${MAX_TOOL_MB}MB。`
  return ""
}

const MAX_FILE_MB = 50
const MAX_FILE_COUNT = 500
const MAX_UNCOMPRESSED_MB = 500
const FOLDER_EXCLUDE = new Set([".git", "node_modules", "__pycache__", ".DS_Store", "__MACOSX"])

type FolderEntry = {
  isFile: boolean; isDirectory: boolean; name: string
  file?: (ok: (file: File) => void, err: (error: unknown) => void) => void
  createReader?: () => { readEntries: (ok: (entries: FolderEntry[]) => void, err: (error: unknown) => void) => void }
}

function droppedDirectory(items: DataTransferItemList | undefined) {
  const item = items?.[0] as (DataTransferItem & { webkitGetAsEntry?: () => FolderEntry | null }) | undefined
  const entry = item?.webkitGetAsEntry?.()
  return entry?.isDirectory ? entry : null
}

function readDirectory(dir: FolderEntry): Promise<FolderEntry[]> {
  const reader = dir.createReader?.()
  if (!reader) return Promise.resolve([])
  return new Promise((resolve, reject) => {
    const all: FolderEntry[] = []
    const next = () => reader.readEntries(batch => {
      if (!batch.length) { resolve(all); return }
      all.push(...batch)
      next()
    }, reject)
    next()
  })
}

function readEntryFile(entry: FolderEntry) {
  return new Promise<File>((resolve, reject) => {
    if (!entry.file) { reject(new Error("无法读取文件")); return }
    entry.file(resolve, reject)
  })
}

async function collectFolder(entry: FolderEntry, path: string, out: { path: string; file: File }[]) {
  if (entry.isFile) {
    out.push({ path, file: await readEntryFile(entry) })
    return
  }
  if (!entry.isDirectory) return
  for (const child of await readDirectory(entry)) {
    if (FOLDER_EXCLUDE.has(child.name)) continue
    await collectFolder(child, `${path}/${child.name}`, out)
  }
}

type Account = { id: string; name: string; role: "admin" | "user"; can_review?: boolean; is_admin?: boolean }
type Version = { id: number; version: string; changelog: string; file_size: number; created_at: string; status: string }
type PackageRow = {
  id: number; name: string; display_name: string; type: string; summary: string; description: string;
  category: string; tags: string; author_id: string; author_name: string; publish_status: string;
  published_version_id: number | null; download_count: number; latest_version?: string;
  published_version?: string; platform?: string; file_ext?: string; reject_note?: string; updated_at?: string;
  versions?: Version[]; view_version?: { version: string } | null;
}
type UploadInfo = {
  name?: string; version?: string; is_update?: boolean; idempotent?: boolean; asset_type?: string;
  changes?: string[]; warnings?: string[]
}
type UploadPrefill = {
  name: string; display_name: string; type: string; version: string;
  category: string; tags: string; summary: string; description: string; platform: string;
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
  return post<{ ok: boolean; errors?: string[]; package?: unknown; update?: unknown; info?: UploadInfo }>("/upload/merge", {
    upload_id: init.upload_id, total, target, filename: file.name, meta,
  })
}

function nextVersion(cur?: string) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(cur || "")
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : ""
}

function importSummary(prefix: string, pkg?: PackageRow, info?: UploadInfo) {
  const name = pkg?.display_name || pkg?.name || info?.name || ""
  const ver = info?.version ? ` v${info.version}` : ""
  const head = info?.idempotent ? `内容未变化，已是最新版本${ver}：${name}`
    : `${prefix}：${name}${ver}${info?.is_update ? "（新版本）" : ""}`
  const extra = [...(info?.changes || []).map(c => `变更：${c}`), ...(info?.warnings || [])]
  return extra.length ? `${head}。${extra.join("；")}` : `${head}。`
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
  useEffect(() => {
    const openFromHash = () => {
      if (!location.hash.startsWith("#hub/")) return
      const part = decodeURIComponent(location.hash.slice(5).split("?")[0])
      if (!part || part === "square" || part === "workspace" || part === "admin") return
      void openDetail(part)
    }
    openFromHash()
    window.addEventListener("hashchange", openFromHash)
    return () => window.removeEventListener("hashchange", openFromHash)
  }, [openDetail])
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
    <PageHeader icon={<Package className="size-5" />} title="AI能力广场"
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
      <DialogContent className="hub-dialog max-w-2xl overflow-y-auto">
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
// 个人资产
// ---------------------------------------------------------------------------
function WorkspaceView({ account }: { account: Account }) {
  const [tab, setTab] = useState<"packages" | "upload" | "memory" | "messages">("packages")
  const [prefill, setPrefill] = useState<UploadPrefill | null>(null)
  function uploadNew(pkg: PackageRow) {
    setPrefill({
      name: pkg.name, display_name: pkg.display_name || pkg.name, type: pkg.type,
      version: nextVersion(pkg.latest_version), category: pkg.category || "未分类",
      tags: pkg.tags || "", summary: pkg.summary || "", description: pkg.description || "",
      platform: pkg.platform || "windows",
    })
    setTab("upload")
  }
  return <div className="grid gap-4">
    <PageHeader icon={<Boxes className="size-5" />} title="个人资产"
      description="上传的资源先进入个人资产仓库，发布到能力广场需经「审核中心」审核。" />
    <div className="flex flex-wrap gap-2">
      {([["packages", "我的资源", Package], ["upload", "上传资源", Upload], ["memory", "智能体记忆", BookOpen], ["messages", "消息中心", Bell]] as const).map(([id, label, Icon]) =>
        <Button key={id} size="sm" variant={tab === id ? "default" : "outline"} onClick={() => { if (id !== "upload") setPrefill(null); setTab(id) }}><Icon />{label}</Button>)}
    </div>
    {tab === "packages" ? <MyPackages account={account} onUploadNew={uploadNew} /> : null}
    {tab === "upload" ? <UploadPanel account={account} prefill={prefill} onClearPrefill={() => setPrefill(null)} /> : null}
    {tab === "memory" ? <MemoryPanel /> : null}
    {tab === "messages" ? <MessagesPanel /> : null}
  </div>
}

function MyPackages({ account, onUploadNew }: { account: Account; onUploadNew: (pkg: PackageRow) => void }) {
  const [items, setItems] = useState<PackageRow[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false), [target, setTarget] = useState<PackageRow | null>(null)
  const [form, setForm] = useState({ summary: "", category: "", tags: "", note: "" })
  const [editTarget, setEditTarget] = useState<PackageRow | null>(null), [editError, setEditError] = useState("")
  const [editForm, setEditForm] = useState({ display_name: "", summary: "", description: "", category: "未分类", tags: "", platform: "windows" })
  const load = useCallback(async () => {
    try { setItems((await api<{ items: PackageRow[] }>("/workspace")).items || []) }
    catch (e) { setError(errText(e)) }
  }, [])
  useEffect(() => { void load() }, [load])
  function openPublish(pkg: PackageRow) {
    setTarget(pkg)
    setForm({ summary: pkg.summary || "", category: pkg.category || "未分类", tags: pkg.tags || "", note: "" })
  }
  function openEdit(pkg: PackageRow) {
    setEditError("")
    setEditTarget(pkg)
    setEditForm({
      display_name: pkg.display_name || pkg.name, summary: pkg.summary || "", description: pkg.description || "",
      category: pkg.category || "未分类", tags: pkg.tags || "", platform: pkg.platform || "windows",
    })
  }
  async function saveEdit() {
    if (!editTarget || busy) return
    setBusy(true); setEditError(""); setNotice("")
    try {
      const payload = editTarget.type === "tool" ? editForm
        : { display_name: editForm.display_name, summary: editForm.summary, description: editForm.description, category: editForm.category, tags: editForm.tags }
      await post("/package/edit", { name: editTarget.name, ...payload })
      setNotice(`《${editForm.display_name}》信息已保存。`)
      setEditTarget(null); await load()
    } catch (e) { setEditError(errText(e)) }
    finally { setBusy(false) }
  }
  async function run(action: "publish" | "withdraw", pkg: PackageRow) {
    setBusy(true); setError(""); setNotice("")
    try {
      if (action === "publish") await post("/publish/request", { name: pkg.name, ...form })
      else await post("/publish/withdraw", { name: pkg.name })
      setNotice(action === "publish" ? "发布申请已提交，等待审核中心处理。"
        : pkg.publish_status === "pending" ? "已撤回发布申请。" : "已从广场撤回。")
      setTarget(null); await load()
    } catch (e) { setError(errText(e)) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    <Panel title="个人资产仓库" actions={<Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw />刷新</Button>}>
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
              <Button variant="outline" size="sm" disabled={busy} onClick={() => openEdit(p)}><Pencil />编辑信息</Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => onUploadNew(p)}><Upload />上传新版本</Button>
              {p.publish_status === "published" || p.publish_status === "pending"
                ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void run("withdraw", p)}>撤回</Button>
                : <Button size="sm" disabled={busy} onClick={() => openPublish(p)}>
                  {p.publish_status === "rejected" ? "重新申请发布" : "申请发布"}</Button>}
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
    <Dialog open={!!editTarget} onOpenChange={open => { if (!open) setEditTarget(null) }}>
      <DialogContent className="hub-dialog max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>编辑资源信息</DialogTitle>
          <DialogDescription>资源标识 {editTarget?.name} 不可修改；仅更新仓库与广场展示信息，不影响已上传版本内容。</DialogDescription></DialogHeader>
        <ErrorBar text={editError} />
        <div className="grid gap-3">
          <Field label="显示名称"><Input value={editForm.display_name} onChange={e => setEditForm({ ...editForm, display_name: e.target.value })} maxLength={80} /></Field>
          <Field label="分类"><Select label="分类" value={editForm.category} onValueChange={category => setEditForm({ ...editForm, category })} options={CATEGORIES.map(value => ({value,label:value}))} /></Field>
          <Field label="标签（逗号分隔）"><Input value={editForm.tags} onChange={e => setEditForm({ ...editForm, tags: e.target.value })} /></Field>
          {editTarget?.type === "tool" ? <Field label={`适用平台（${PLATFORMS.join(" / ")}）`}><Input value={editForm.platform} onChange={e => setEditForm({ ...editForm, platform: e.target.value })} placeholder="windows,linux" /></Field> : null}
          <Field label="简介"><Input value={editForm.summary} onChange={e => setEditForm({ ...editForm, summary: e.target.value })} maxLength={200} /></Field>
          <Field label="详细说明"><Textarea value={editForm.description} onChange={e => setEditForm({ ...editForm, description: e.target.value })} maxLength={4000} /></Field>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setEditTarget(null)}>取消</Button>
          <Button size="sm" disabled={busy || !editForm.display_name.trim()} onClick={() => void saveEdit()}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <p className="text-xs text-muted-foreground">当前账号：{account.name}（{account.role === "admin" ? "管理员" : "普通用户"}）</p>
  </div>
}

function FileDropZone({ file, accept, hint, placeholder, disabled, onPick, onFolderEntry }: {
  file: File | null; accept: string; hint: string; placeholder?: string; disabled: boolean
  onPick: (file: File | null) => void; onFolderEntry?: (entry: FolderEntry) => void
}) {
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const dragProps = {
    onDragEnter: (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); if (!disabled) setDragging(true) },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      if (!disabled) { e.dataTransfer.dropEffect = "copy"; setDragging(true) }
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault(); setDragging(false)
      if (disabled) return
      const dir = droppedDirectory(e.dataTransfer.items)
      if (dir) { onFolderEntry?.(dir); return }
      onPick(e.dataTransfer.files?.[0] || null)
    },
  }
  return <div role="button" tabIndex={disabled ? -1 : 0} aria-disabled={disabled}
    aria-label="上传文件或文件夹：拖拽到此处，或点击选择文件" {...dragProps}
    onClick={() => { if (!disabled) inputRef.current?.click() }}
    onKeyDown={e => { if (!disabled && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); inputRef.current?.click() } }}
    className={`flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${dragging ? "border-primary bg-primary/5" : "border-border bg-muted/30 hover:border-primary/60 hover:bg-muted/50"}`}>
    <input ref={inputRef} type="file" accept={accept} className="hidden" disabled={disabled}
      onChange={e => { const picked = e.target.files?.[0] || null; e.target.value = ""; onPick(picked) }} />
    {file ? <div className="flex flex-wrap items-center justify-center gap-2">
        <FileUp className="size-4 text-primary" />
        <span className="max-w-full break-all text-sm font-medium">{file.name}</span>
        <span className="text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
      </div>
      : <><FileUp className="size-5 text-muted-foreground" />
        <span className="text-sm">{dragging ? "松手即可选中" : placeholder || "拖拽文件到此处，或点击选择文件"}</span>
        <span className="text-xs text-muted-foreground">{hint}</span></>}
  </div>
}

function UploadPanel({ account, prefill, onClearPrefill }: {
  account: Account; prefill: UploadPrefill | null; onClearPrefill: () => void
}) {
  const [mode, setMode] = useState<"skill" | "tool">(prefill?.type === "tool" ? "tool" : "skill")
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [packing, setPacking] = useState(false), [progress, setProgress] = useState(0)
  const [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [meta, setMeta] = useState({
    name: prefill?.name || "", display_name: prefill?.display_name || "", version: prefill?.version || "",
    category: prefill?.category || "效率提升", tags: prefill?.tags || "", summary: prefill?.summary || "",
    description: prefill?.description || "", platform: prefill?.platform || "windows", changelog: "",
  })
  const dirInputRef = useRef<HTMLInputElement>(null)
  const locked = busy || packing
  const set = <K extends keyof typeof meta>(key: K, value: (typeof meta)[K]) => setMeta(prev => ({ ...prev, [key]: value }))
  function switchMode(next: "skill" | "tool") {
    if (locked || prefill || next === mode) return
    setMode(next); setFile(null); setError(""); setNotice("")
  }
  function pick(next: File | null) {
    if (locked) return
    setError(""); setNotice("")
    if (!next) { setFile(null); return }
    const issue = uploadIssue(next, mode)
    if (issue) { setFile(null); setError(issue); return }
    setFile(next)
  }

  async function packFolder(folderName: string, entries: { path: string; file: File }[]) {
    if (locked) return
    setFile(null); setError(""); setNotice("")
    const kept = entries.filter(({ path }) => !path.split("/").some(seg => FOLDER_EXCLUDE.has(seg)))
    if (!kept.length) { setError("文件夹为空，无法打包。"); return }
    if (kept.length > MAX_FILE_COUNT) { setError(`文件夹内文件数 ${kept.length} 超过上限 ${MAX_FILE_COUNT}。`); return }
    const oversized = kept.find(({ file }) => file.size > MAX_FILE_MB * 1024 * 1024)
    if (oversized) { setError(`文件 ${oversized.path} 超过单文件上限 ${MAX_FILE_MB}MB。`); return }
    const total = kept.reduce((sum, item) => sum + item.file.size, 0)
    if (total > MAX_UNCOMPRESSED_MB * 1024 * 1024) { setError(`文件夹内容总大小超过 ${MAX_UNCOMPRESSED_MB}MB 上限。`); return }
    const hasManifest = kept.some(({ path }) => { const base = path.split("/").pop(); return base === "SKILL.md" || base === "EXPERT.md" })
    if (!hasManifest) { setError("文件夹内未找到 SKILL.md（技能）或 EXPERT.md（专家），无法识别为包。"); return }
    setPacking(true)
    try {
      const zip = new JSZip()
      for (const { path, file: item } of kept) zip.file(path, item)
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" })
      if (blob.size > MAX_SKILL_MB * 1024 * 1024) {
        setError(`文件夹打包后体积 ${(blob.size / 1024 / 1024).toFixed(1)}MB，超过上限 ${MAX_SKILL_MB}MB，请精简后重试。`)
        return
      }
      setFile(new File([blob], `${folderName}.zip`, { type: "application/zip" }))
    } catch (reason) {
      setError(reason instanceof Error ? `文件夹打包失败：${reason.message}` : "文件夹打包失败，请重试。")
    } finally { setPacking(false) }
  }

  async function handleFolderEntry(entry: FolderEntry) {
    if (locked) return
    if (mode === "tool") { setFile(null); setNotice(""); setError("工具应用仅支持单个安装包文件，不支持文件夹。"); return }
    setError(""); setNotice("")
    const entries: { path: string; file: File }[] = []
    try {
      for (const child of await readDirectory(entry)) {
        if (FOLDER_EXCLUDE.has(child.name)) continue
        await collectFolder(child, `${entry.name}/${child.name}`, entries)
      }
    } catch {
      setFile(null); setError("读取文件夹失败，请重试。"); return
    }
    await packFolder(entry.name, entries)
  }

  function pickFolder(list: FileList | null) {
    if (locked) return
    const files = Array.from(list || [])
    if (!files.length) return
    const folderName = (files[0].webkitRelativePath || files[0].name).split("/")[0] || "package"
    void packFolder(folderName, files.map(item => ({ path: item.webkitRelativePath || `${folderName}/${item.name}`, file: item })))
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!file || locked) return
    setBusy(true); setError(""); setNotice(""); setProgress(0)
    try {
      if (mode === "skill") {
        const params = new URLSearchParams()
        if (prefill) params.set("name", prefill.name)
        if (meta.version.trim()) params.set("version", meta.version.trim())
        if (meta.changelog.trim()) params.set("changelog", meta.changelog.trim())
        const qs = params.toString()
        const res = await fetch(API + "/upload" + (qs ? "?" + qs : ""), {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/zip" }, body: file,
        })
        const value = await res.json().catch(() => null) as { message?: string; error?: string; errors?: string[]; package?: PackageRow; info?: UploadInfo } | null
        if (!res.ok || value?.errors?.length) throw new Error(value?.errors?.join("；") || value?.message || value?.error || "上传失败")
        setNotice(importSummary(prefill ? "已上传新版本" : "已导入个人仓库", value?.package, value?.info))
      } else {
        const result = await chunkedUpload(file, "tool", {
          ...meta, file_ext: (file.name.match(/(\.tar\.gz|\.[^.]+)$/) || ["", ""])[1].replace(/^\./, ""),
        }, setProgress)
        if (!result.ok || result.errors?.length) throw new Error(result.errors?.join("；") || "导入失败")
        setNotice(importSummary(prefill ? "已上传新版本" : "工具应用已导入个人仓库", result.package as PackageRow | undefined, result.info))
      }
      setFile(null)
      if (prefill) {
        onClearPrefill()
        setMeta({ name: "", display_name: "", version: "", category: "效率提升", tags: "", summary: "", description: "", platform: "windows", changelog: "" })
      } else {
        set("version", ""); set("changelog", "")
      }
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-3">
    <ErrorBar text={error} /><NoticeBar text={notice} />
    {prefill ? <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
      <span>正在为《{prefill.display_name}》上传新版本（资源标识 {prefill.name}，版本号不会覆盖已有版本）。</span>
      <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => { onClearPrefill(); setFile(null); setError(""); setNotice("")
        setMeta({ name: "", display_name: "", version: "", category: "效率提升", tags: "", summary: "", description: "", platform: "windows", changelog: "" }) }}>改为上传新资源</Button>
    </div> : null}
    <Panel title="上传资源" actions={<div className="flex gap-2">
      <Button size="sm" variant={mode === "skill" ? "default" : "outline"} disabled={locked || !!prefill} onClick={() => switchMode("skill")}>技能 / 专家 zip（≤100MB）</Button>
      <Button size="sm" variant={mode === "tool" ? "default" : "outline"} disabled={locked || !!prefill} onClick={() => switchMode("tool")}>工具应用（≤500MB）</Button>
    </div>}>
      <form onSubmit={e => void submit(e)} className="grid gap-3">
        <div className="grid gap-1 text-xs font-medium text-muted-foreground">
          <span>选择文件{mode === "skill" ? "或文件夹" : ""}</span>
          <FileDropZone file={file} disabled={locked} onPick={pick}
            placeholder={packing ? "正在打包文件夹…" : mode === "skill" ? "拖拽 zip / 文件夹到此处，或点击选择文件" : "拖拽文件到此处，或点击选择文件"}
            onFolderEntry={entry => void handleFolderEntry(entry)}
            accept={mode === "skill" ? ".zip" : TOOL_EXTS.join(",")}
            hint={mode === "skill" ? "支持 .zip 或技能/专家文件夹（自动打包），单个 ≤100MB" : "支持 exe / dmg / apk / msi / appimage / zip / tar.gz / 7z / deb / rpm / ipa，单个 ≤500MB"} />
          {mode === "skill" ? <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => dirInputRef.current?.click()}><FileUp />选择文件夹</Button>
            <span className="text-xs font-normal text-muted-foreground">文件夹自动打包为 zip 上传，自动忽略 .git / node_modules / __pycache__</span>
            <Input ref={dirInputRef} type="file" className="hidden" disabled={locked}
              {...({ webkitdirectory: "" } as Record<string, string>)}
              onChange={e => { pickFolder(e.target.files); e.currentTarget.value = "" }} />
          </div> : null}
        </div>
        {mode === "tool" ? <div className="grid gap-3 sm:grid-cols-2">
          <Field label="工具名称（小写字母/数字/连字符）"><Input value={meta.name} onChange={e => set("name", e.target.value)} placeholder="my-tool" required /></Field>
          <Field label="显示名称"><Input value={meta.display_name} onChange={e => set("display_name", e.target.value)} /></Field>
          <Field label="版本（可留空自动续号）"><Input value={meta.version} onChange={e => set("version", e.target.value)} placeholder="1.0.0" /></Field>
          <Field label="分类"><select className={inputCls} value={meta.category} onChange={e => set("category", e.target.value)}>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
          <Field label="适用平台（逗号分隔）"><Input value={meta.platform} onChange={e => set("platform", e.target.value)} placeholder="windows,linux" /></Field>
          <Field label="标签（逗号分隔）"><Input value={meta.tags} onChange={e => set("tags", e.target.value)} /></Field>
          <Field label="简介"><Input value={meta.summary} onChange={e => set("summary", e.target.value)} maxLength={50} /></Field>
          <Field label="详细说明"><Textarea value={meta.description} onChange={e => set("description", e.target.value)} /></Field>
          <Field label="更新日志"><Input value={meta.changelog} onChange={e => set("changelog", e.target.value)} placeholder="本次更新内容（可选）" /></Field>
          <p className="text-xs text-muted-foreground sm:col-span-2">允许扩展名：exe / dmg / apk / msi / appimage / zip / tar.gz / 7z / deb / rpm / ipa；平台可选 {PLATFORMS.join(" / ")}。</p>
        </div> : <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={prefill ? "版本（留空沿用 SKILL.md 声明；建议填写新版本号）" : "版本（可留空沿用 SKILL.md 声明）"}><Input value={meta.version} onChange={e => set("version", e.target.value)} placeholder="1.0.1" /></Field>
            <Field label="更新日志"><Input value={meta.changelog} onChange={e => set("changelog", e.target.value)} placeholder="本次更新内容（可选）" /></Field>
          </div>
          <p className="text-xs text-muted-foreground">zip 或文件夹内需包含 SKILL.md（技能）或 EXPERT.md（专家），元数据从 frontmatter 读取；表单填写的版本 / 更新日志优先于 frontmatter。</p>
        </div>}
        {busy && mode === "tool" ? <div className="grid gap-1">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} /></div>
          <span className="text-xs text-muted-foreground">分片上传进度 {progress}%（请勿关闭页面）</span>
        </div> : null}
        <div className="flex flex-wrap items-center gap-2"><Button type="submit" size="sm" disabled={locked || !file}><Upload />{busy ? "上传中…" : "开始上传"}</Button>
          {file ? <Button type="button" variant="outline" size="sm" disabled={locked} onClick={() => pick(null)}><X />移除文件</Button>
            : <span className="text-xs text-muted-foreground">{packing ? "正在打包文件夹…" : "未选择文件"}</span>}</div>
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
// 后台：工作台更新包分发（仅管理员）；发布审核已并入审核中心
// ---------------------------------------------------------------------------
function AdminView({ account }: { account: Account }) {
  const [perm, setPerm] = useState<{ is_admin: boolean; can_review: boolean } | null>(null)
  useEffect(() => { let alive = true; api<{ is_admin: boolean; can_review: boolean }>("/session")
    .then(p => { if (alive) setPerm(p) }).catch(() => { if (alive) setPerm({ is_admin: false, can_review: false }) }); return () => { alive = false } }, [])
  const isAdmin = perm ? perm.is_admin : account.is_admin ?? account.role === "admin"
  if (!isAdmin) return <div className="grid gap-3"><PageHeader icon={<ShieldCheck className="size-5" />} title="能力库管理" />
    <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">仅管理员可访问能力库管理。</p></div>
  return <div className="grid gap-4">
    <PageHeader icon={<ShieldCheck className="size-5" />} title="能力库管理"
      description="工作台更新包分发在此维护；能力库发布审核已合并到「审核中心 → 能力库发布审核」。" />
    <UpdatesPanel />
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
