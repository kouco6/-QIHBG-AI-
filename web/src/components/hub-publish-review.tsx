import { useCallback, useEffect, useState } from "react"
import { Check, Download, Eye, FileText, RefreshCw, ShieldAlert, X } from "lucide-react"
import { Button } from "@capability-ui/button"
import { Textarea } from "@capability-ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@capability-ui/dialog"
import { platformApi } from "@/lib/platform-api"

const HUB_API = "/platform/hub"

type PublishRequest = {
  id: number
  version_id: number
  pkg_name: string
  display_name: string
  type: string
  author_name: string
  kind: string
  status: string
  cur_version: string
  published_version?: string
  note: string
  review_note?: string
  changelog: string
  needs_review: number
  category: string
  tags: string
  summary: string
  created_at: string
  reviewed_at?: string
  file_size: number
}

type ReviewFile = { path: string; size: number; executable: boolean }
type ReviewDetail = {
  request: PublishRequest
  version: { version: string; file_size: number; changelog: string; needs_review: number; created_at?: string }
  files: ReviewFile[]
  preview: { path: string; content: string; truncated: boolean } | null
}

const reviewUrl = (action: "package" | "download", row: PublishRequest) =>
  `${HUB_API}/publish/${action}?rid=${row.id}&version_id=${row.version_id}`

type Decision = { row: PublishRequest; action: "approve" | "reject" } | null

const KIND_LABEL: Record<string, string> = { publish: "首次上架", update: "更新广场版本" }
const TYPE_LABEL: Record<string, string> = { skill: "技能", expert: "专家", tool: "工具应用" }
const STATUS_LABEL: Record<string, string> = { approved: "已通过", rejected: "已驳回", withdrawn: "已撤回", pending: "待审核" }
const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const errText = (e: unknown) => (e instanceof Error ? e.message : "操作失败，请重试。")

export function HubPublishReview() {
  const [items, setItems] = useState<PublishRequest[]>([])
  const [recent, setRecent] = useState<PublishRequest[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [decision, setDecision] = useState<Decision>(null)
  const [note, setNote] = useState("")
  const [inspect, setInspect] = useState<{ row: PublishRequest; data: ReviewDetail | null; loading: boolean; error: string } | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const data = await platformApi<{ items: PublishRequest[]; recent: PublishRequest[] }>(HUB_API + "/publish/pending")
      setItems(data.items || [])
      setRecent(data.recent || [])
      setError("")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    queueMicrotask(() => void refresh().catch(e => setError(errText(e))))
  }, [refresh])

  async function openInspect(row: PublishRequest) {
    const request = { row, data: null, loading: true, error: "" }
    setInspect(request)
    try {
      const data = await platformApi<ReviewDetail>(reviewUrl("package", row))
      setInspect(current => current === request ? { ...request, data, loading: false } : current)
    } catch (e) {
      setInspect(current => current === request ? { ...request, loading: false, error: errText(e) } : current)
    }
  }

  function openDecision(row: PublishRequest, action: "approve" | "reject") {
    setNote("")
    setError("")
    setDecision({ row, action })
  }

  async function submitDecision() {
    if (!decision || busy) return
    if (decision.action === "reject" && !note.trim()) {
      setError("驳回时请填写原因，便于作者修改后重新提交。")
      return
    }
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await platformApi(HUB_API + "/publish/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: decision.row.id, version_id: decision.row.version_id, action: decision.action, note: note.trim() }),
      })
      setNotice(decision.action === "approve"
        ? `《${decision.row.display_name || decision.row.pkg_name}》已通过审核并上架能力广场。`
        : `《${decision.row.display_name || decision.row.pkg_name}》已驳回，已通知作者。`)
      setDecision(null)
      setNote("")
      await refresh()
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5" aria-label="能力库发布审核">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">能力库发布审核</h2>
            <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">
              待审核 {items.length}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">审核通过后冻结该版本为广场版本；驳回后退回作者个人仓库。</p>
        </div>
        <Button variant="outline" disabled={loading || busy} onClick={() => void refresh().catch(e => setError(errText(e)))}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          刷新申请
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      )}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          {loading ? "正在加载待审核申请…" : "暂无待审核的发布申请。"}
        </p>
      ) : (
        <div className="grid gap-3">
          {items.map(row => (
            <article key={row.id} className="grid gap-2 rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{row.display_name || row.pkg_name}</span>
                  <span className="inline-flex rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium">{KIND_LABEL[row.kind] || row.kind}</span>
                  <span className="inline-flex rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium">{TYPE_LABEL[row.type] || row.type}</span>
                  <span className="inline-flex rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium tabular-nums">
                    {row.published_version ? `广场 v${row.published_version} → 新 v${row.cur_version}` : `v${row.cur_version}`}
                  </span>
                  {row.needs_review ? (
                    <span className="inline-flex items-center gap-1 rounded-md border hub-review-warning px-2 py-0.5 text-xs font-medium">
                      <ShieldAlert className="size-3.5" />含可执行文件，需重点检查
                    </span>
                  ) : null}
                </div>
                <span className="text-xs text-muted-foreground">{row.author_name || "—"} · {row.created_at}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                分类 {row.category || "—"} · 标签 {row.tags || "—"} · 体积 {fmtSize(row.file_size || 0)}
              </p>
              <p className="whitespace-pre-wrap text-sm text-foreground">{row.summary || "（无简介）"}</p>
              {row.note ? <p className="text-xs text-muted-foreground">作者说明：{row.note}</p> : null}
              {row.changelog ? <p className="whitespace-pre-wrap text-xs text-muted-foreground">更新日志：{row.changelog}</p> : null}
              <div className="mt-1 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void openInspect(row)}><Eye />查看文件</Button>
                <a href={reviewUrl("download", row)} download
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted">
                  <Download className="size-4" />下载待审包
                </a>
                <Button size="sm" disabled={busy} onClick={() => openDecision(row, "approve")}><Check />通过</Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => openDecision(row, "reject")}><X />驳回</Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {recent.length ? (
        <div className="grid gap-2 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">最近处理</h3>
          <div className="grid gap-1.5">
            {recent.map(row => (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-1.5 text-xs">
                <span className="font-medium text-foreground">{row.display_name || row.pkg_name}</span>
                <span className="text-muted-foreground">{STATUS_LABEL[row.status] || row.status}</span>
                <span className="text-muted-foreground">{row.review_note || "—"}</span>
                <span className="tabular-nums text-muted-foreground">{row.reviewed_at || row.created_at}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <Dialog open={!!decision} onOpenChange={open => { if (!open && !busy) { setDecision(null); setNote("") } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{decision?.action === "approve" ? "确认通过并上架" : "确认驳回发布申请"}</DialogTitle>
            <DialogDescription>{error || (decision && `${decision.row.display_name || decision.row.pkg_name} · v${decision.row.cur_version}`)}</DialogDescription>
          </DialogHeader>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">
            {decision?.action === "approve" ? "审核意见（选填）" : "驳回原因（必填，会发送给作者）"}
            <Textarea autoFocus rows={4} maxLength={200} value={note} placeholder={decision?.action === "approve" ? "补充说明…" : "请说明需要修改的内容…"}
              onChange={e => setNote(e.target.value)} />
          </label>
          <DialogFooter>
            <Button disabled={busy} variant="outline" onClick={() => { setDecision(null); setNote("") }}>取消</Button>
            <Button disabled={busy} variant={decision?.action === "reject" ? "destructive" : "default"} onClick={() => void submitDecision()}>
              {decision?.action === "approve" ? "确认通过" : "确认驳回"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!inspect} onOpenChange={open => { if (!open) setInspect(null) }}>
        <DialogContent className="hub-dialog max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>待审包文件 · {inspect?.row.display_name || inspect?.row.pkg_name}</DialogTitle>
            <DialogDescription>
              {inspect?.data ? `v${inspect.data.version.version} · ${inspect.data.files.length} 个文件 · ${fmtSize(inspect.data.version.file_size || 0)}` : inspect?.error ? "待审包不可用" : "正在读取待审包内容…"}
            </DialogDescription>
          </DialogHeader>
          {inspect?.loading ? <p className="text-sm text-muted-foreground">正在读取待审包内容…</p> : null}
          {inspect?.error ? <p role="alert" className="text-sm text-destructive">{inspect.error}</p> : null}
          {inspect?.data ? (
            <div className="grid gap-3">
              {inspect.data.version.changelog ? (
                <p className="whitespace-pre-wrap rounded-lg bg-muted/50 px-3 py-2 text-sm">更新日志：{inspect.data.version.changelog}</p>
              ) : null}
              <div className="grid gap-1">
                <span className="text-sm font-medium text-foreground">文件清单</span>
                <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
                  {inspect.data.files.map(file => (
                    <div key={file.path} className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-xs last:border-b-0">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="break-all">{file.path}</span>
                        {file.executable ? <span className="shrink-0 rounded hub-review-warning px-1.5 py-0.5 font-medium">可执行</span> : null}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{fmtSize(file.size)}</span>
                    </div>
                  ))}
                </div>
              </div>
              {inspect.data.preview ? (
                <div className="grid gap-1">
                  <span className="text-sm font-medium text-foreground">入口文档预览 · {inspect.data.preview.path}{inspect.data.preview.truncated ? "（已截断）" : ""}</span>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-xs">{inspect.data.preview.content}</pre>
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            {inspect ? (
              <a href={reviewUrl("download", inspect.row)} download
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted">
                <Download className="size-4" />下载待审包
              </a>
            ) : null}
            <Button variant="outline" onClick={() => setInspect(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
