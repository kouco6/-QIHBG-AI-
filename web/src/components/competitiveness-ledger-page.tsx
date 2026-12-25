import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import { PageHeader } from "@capability-ui/page-header"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Textarea } from "@capability-ui/textarea"
import { Select } from "@capability-ui/select"
import { EmptyState } from "@capability-ui/empty-state"
import { MetricCard, MetricGrid } from "@capability-ui/metric-card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@capability-ui/dialog"
import { platformApi } from "@/lib/platform-api"
import {
  ArrowLeft, BookOpen, ChartColumn, ChevronDown, ChevronRight, ClipboardList, MessageSquarePlus, Plus, RefreshCw, Save, Search,
} from "lucide-react"

const API = "/platform/v2/competitiveness"
const api = <T,>(path: string, options?: RequestInit) => platformApi<T>(API + path, options)
const send = <T,>(path: string, method: "POST" | "PUT" | "DELETE", body?: object) => api<T>(path, {
  method,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
})
const errText = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试。"

type Tone = "neutral" | "success" | "warning" | "danger" | "info"
const STATUS_COLOR: Record<Tone, string> = {
  neutral: "var(--status-neutral-fg)", success: "var(--status-success-fg)", warning: "var(--status-warning-fg)",
  danger: "var(--status-danger-fg)", info: "var(--status-info-fg)",
}
const STAGE_LABEL: Record<string, string> = { baseline: "目标基线", design: "设计实现", release: "发布实际" }
const DECISION_LABEL: Record<string, string> = {
  adopt_now: "立即采纳", adopt_pool: "进入需求池（择机升级）", defer: "延后", reject: "不采纳",
}
const AUDIT_ACTION: Record<string, string> = {
  product_create: "建立产品台账", version_create: "新建版本", baseline_save: "维护目标基线",
  feedback_submit: "代录运营反馈", feedback_ops_sync: "同步运营反馈", review_feedback: "企划研判",
  scorecard_bind: "绑定跑分表并评定", scorecard_evaluate: "重新按跑分表评定", scorecard_unbind: "解绑跑分表",
  stage_facts_save: "补充阶段信息并自动评定",
  pnd_design_sync: "PND 同步设计实现", pnd_release_sync: "PND 同步发布实际",
  pnd_adoption_accept: "PND 接收需求", pnd_adoption_progress: "PND 更新排期", pnd_adoption_reject: "PND 退回需求",
}
const GAP_SOURCE_LABEL: Record<string, string> = {
  scorecard: "跑分表", stage_design: "设计阶段事实", stage_release: "发布阶段事实", standard: "标准差距", manual: "企划补充",
}
const GAP_SOURCE_TONE: Record<string, Tone> = {
  scorecard: "info", stage_design: "info", stage_release: "info", standard: "warning", manual: "neutral",
}
function toneFor(grade: string): Tone {
  if (grade === "A") return "success"
  if (grade === "B") return "info"
  if (grade === "C") return "warning"
  if (grade === "D") return "danger"
  return "neutral"
}

function gradeFor(score: number | null | undefined, thresholds: GradeThreshold[]) {
  if (score == null) return ""
  const hit = [...thresholds].sort((a, b) => b.min - a.min).find(item => score >= item.min)
  return hit?.grade || ""
}

function formatDate(value?: string) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false })
}

function scoreText(value: number | null | undefined) {
  return value == null ? "—" : value.toFixed(1)
}

type GradeThreshold = { grade: string; min: number; label: string }
type DimensionMeta = { id: string; key: string; name: string; levels: Record<string, string>; isCost: boolean }
type Meta = {
  dimensions: DimensionMeta[]
  ratingValues: Record<string, number>
  ratings: string[]
  costBands: Record<string, string>
  gradeThresholds: GradeThreshold[]
  priorities: Record<string, string>
  autoScorecardDimensions: string[]
  stageFactDimensions: string[]
  scenarioRuleText: string
  feedbackKinds: { key: string; label: string }[]
  decisions: { key: string; label: string }[]
  permissions: { canManage: boolean; canReview: boolean; canSubmitFeedback: boolean }
}
type StageScore = { score: number | null; grade: string; ratedCount: number }
type Scores = { baseline: StageScore; design: StageScore; release: StageScore; current: StageScore }
type CarryItem = {
  reviewId: string; feedbackId: string; dimensionId: string; dimensionName: string; kindLabel: string
  content: string; reason: string; suggestedRating: string; reviewerName: string; created: string; carried?: boolean
}
type Gap = { source: string; kind: string; title: string; detail: string }
type AutoGap = { kind: string; title: string; detail: string; lost?: number }
type AutoResult = {
  source: string; dimensionId?: string; rule?: string; evaluatedAt?: string; rating: string
  rate?: number | null; earned?: number; full?: number; metricCount?: number
  industryCount?: number; caseCount?: number; gaps?: AutoGap[]; gapCount?: number
}
type StageFacts = { industries: string[]; cases: number; note: string }
type ScorecardBinding = {
  id: string; name: string; revision: number; oursVendorId: string; oursLabel: string
  linkedBy: string; linkedByName: string; linkedAt: string; updated: string
}
type ScorecardOption = {
  id: string; name: string; mode: string; revision: number; vendors: number; metrics: number
  updated: string; example: boolean
}
type VersionSummary = {
  id: string; version: string; baselineSource: string; createdBy: string; createdByName: string
  created: string; updated: string; score: number | null; grade: string; ratedCount: number
  scores: Scores; counts: { baselineCount: number; designCount: number; releaseCount: number; currentCount: number }
  pendingFeedbackCount: number; feedbackCount: number; carryForward: CarryItem[]; scorecard?: ScorecardBinding | null
}
type RatingCell = { dimensionId: string; name: string; rating: string; stage: string; costBand: string }
type ProductItem = {
  id: string; name: string; model: string; productLine: string; owner: string; ownerName: string
  created: string; updated: string; pendingFeedbackCount: number; carryForwardCount: number
  latestVersion: VersionSummary & { ratings: RatingCell[] }
}
type ListResponse = {
  items: ProductItem[]; lines: string[]
  stats: { productCount: number; averageScore: number | null; aLevelCount: number; pendingFeedbacks: number; carryForwardCount: number }
  permissions: { canManage: boolean; canSubmitFeedback: boolean }
}
type DimensionRow = {
  dimensionId: string; key: string; name: string; isCost: boolean; levels: Record<string, string>
  baseline: {
    rating: string; benchmark: string; rationale: string; priority: string; origin: string
    auto: AutoResult | null; updated: string
  }
  design: { rating: string; note: string; origin: string; facts: StageFacts | null; auto: AutoResult | null; updated: string }
  release: { rating: string; note: string; origin: string; facts: StageFacts | null; auto: AutoResult | null; updated: string }
  gapNote: string
  gaps: Gap[]
  current: { rating: string; stage: string; level: string; costBand: string }
}
type Review = {
  id: string; feedbackId: string; productId: string; versionId: string; dimensionId: string
  decision: string; decisionLabel: string; reason: string; reviewer: string; reviewerName: string
  carryVersionId: string; carried: boolean; created: string
}
type Feedback = {
  id: string; productId: string; versionId: string; version: string; dimensionId: string
  dimensionName: string; isCost: boolean; kind: string; kindLabel: string; content: string
  evidence: string; suggestedRating: string; submittedBy: string; submittedByName: string
  status: "pending" | "decided"; source: "manual" | "ops"; externalId: string; syncedAt: string
  created: string; updated: string; review: Review | null
}
type Detail = {
  product: { id: string; name: string; model: string; productLine: string; owner: string; ownerName: string; created: string; updated: string }
  versions: VersionSummary[]; version: VersionSummary; dimensions: DimensionRow[]; feedbacks: Feedback[]
  pendingCarryForward: CarryItem[]
  permissions: { canManage: boolean; canReview: boolean; canSubmitFeedback: boolean }
}
type AuditRow = {
  id: string; actor: string; actorName: string; action: string; targetType: string
  targetId: string; productId: string; detail: Record<string, unknown>; created: string
}

function ToneChip({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium" style={{ color: STATUS_COLOR[tone] }}>{children}</span>
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{children}</span>
}

function GradeBadge({ grade, text }: { grade: string; text?: string }) {
  if (!grade) return null
  return <ToneChip tone={toneFor(grade)}>{text ?? `${grade} 级`}</ToneChip>
}

function ErrorBar({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{text}</p> : null
}

function NoticeBar({ text }: { text: string }) {
  return text ? <p role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm" style={{ color: STATUS_COLOR.success }}>{text}</p> : null
}

function Panel({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="min-w-0 rounded-xl border bg-card p-4 shadow-sm">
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

function RatingValue({ rating, isCost, band }: { rating: string; isCost: boolean; band: string }) {
  if (!rating) return <span className="text-xs text-muted-foreground">未评定</span>
  return <ToneChip tone={toneFor(rating)}>{isCost && band ? `${rating} · ${band}` : rating}</ToneChip>
}

function StageSummary({ label, stage, highlight }: { label: string; stage: StageScore; highlight?: boolean }) {
  return <div className={`grid gap-1 rounded-xl border p-3 ${highlight ? "border-primary bg-primary/10" : "border-border bg-muted/30"}`}>
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-xl font-bold tabular-nums">{scoreText(stage.score)}</span>
      {stage.grade ? <GradeBadge grade={stage.grade} text={`${stage.grade} 级`} /> : <span className="text-xs text-muted-foreground">暂无评级</span>}
    </span>
    <span className="text-xs text-muted-foreground">{stage.ratedCount} 个维度已评{stage.ratedCount ? " · 百分制" : ""}</span>
  </div>
}

function auditDetailText(entry: AuditRow) {
  const data = entry.detail || {}
  const parts: string[] = []
  if (data.productName && entry.action === "product_create") parts.push(String(data.productName))
  if (data.version) parts.push(`版本 ${String(data.version)}`)
  if (data.baselineSource && entry.action === "baseline_save") parts.push(`依据：${String(data.baselineSource)}`)
  if (typeof data.carriedForward === "number") parts.push(`带入反馈 ${data.carriedForward} 项`)
  if (typeof data.copiedBaselineFrom === "string" && data.copiedBaselineFrom) parts.push(`复制基线自 ${data.copiedBaselineFrom}`)
  if (data.decision) parts.push(DECISION_LABEL[String(data.decision)] || String(data.decision))
  if (data.dimensionId) parts.push(String(data.dimensionId))
  if (data.scorecardName) parts.push(`跑分表 ${String(data.scorecardName)}`)
  if (data.rating) parts.push(`评级 ${String(data.rating)}`)
  if (typeof data.industryCount === "number" && entry.action === "stage_facts_save") {
    parts.push(`行业 ${data.industryCount} / 案例 ${String(data.caseCount ?? 0)}`)
  }
  if (data.pndRequirementId) parts.push(`PND ${String(data.pndRequirementId)}`)
  if (data.action && ["accept", "progress", "reject"].includes(String(data.action))) {
    const label = data.action === "accept" ? "接收" : data.action === "progress" ? "更新排期" : "退回"
    parts.push(label)
  }
  return parts.join(" · ")
}

export function CompetitivenessLedgerPage() {
  const [meta, setMeta] = useState<Meta | null>(null)
  const [list, setList] = useState<ListResponse | null>(null)
  const [q, setQ] = useState("")
  const [appliedQ, setAppliedQ] = useState("")
  const [line, setLine] = useState("")
  const [tick, setTick] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [productId, setProductId] = useState<string | null>(null)
  const [standardOpen, setStandardOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedQ(q.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [q])

  const loadMeta = useCallback(async () => {
    try { setMeta(await api<Meta>("/meta")) } catch (reason) { setError(errText(reason)) }
  }, [])

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (appliedQ) params.set("q", appliedQ)
      if (line) params.set("line", line)
      const suffix = params.toString() ? "?" + params.toString() : ""
      setList(await api<ListResponse>("/products" + suffix))
      setError("")
    } catch (reason) { setError(errText(reason)) }
    finally { setLoading(false) }
  }, [appliedQ, line, tick])

  useEffect(() => { void loadMeta() }, [loadMeta])
  useEffect(() => { void loadList() }, [loadList])

  const refresh = () => { setError(""); setNotice(""); setTick(value => value + 1) }
  const changed = (message: string) => {
    setError("")
    setNotice(message)
    setTick(value => value + 1)
  }
  const openProduct = (id: string) => { setError(""); setNotice(""); setProductId(id) }
  const backToOverview = () => { setError(""); setNotice(""); setTick(value => value + 1); setProductId(null) }

  const canManage = !!meta?.permissions.canManage

  return <div className="grid min-w-0 gap-4">
    <PageHeader icon={<ChartColumn className="size-5" />} title="产品竞争力台账"
      description="覆盖全部产品的 12 维竞争力台账：企划目标基线 → PND 设计实现值 → 发布实际值 → 运营反馈 → 企划研判。等权百分制（A=5、B=4、C=3、D=2），成本优势仅记录市售价等级与定性依据，不展示或录入具体数值。"
      actions={<>
        {productId ? <Button variant="outline" size="sm" onClick={backToOverview}><ArrowLeft />返回总览</Button> : <Button size="sm" onClick={() => { setError(""); setNotice(""); setCreateOpen(true) }} disabled={!canManage}><Plus />新建产品</Button>}
        <Button variant="outline" size="sm" onClick={() => setStandardOpen(true)} disabled={!meta}><BookOpen />12 维标准</Button>
        <Button variant="outline" size="sm" onClick={refresh}><RefreshCw />刷新</Button>
      </>} />
    <ErrorBar text={error} />
    <NoticeBar text={notice} />
    {!meta || !list ? <p role="status" className="text-sm text-muted-foreground">正在加载竞争力台账…</p> : productId ? (
      <ProductDetail key={productId} productId={productId} meta={meta} onChanged={changed} />
    ) : (
      <OverviewView meta={meta} list={list} loading={loading} q={q} line={line}
        onQChange={setQ} onLineChange={setLine}
        onClearFilters={() => { setQ(""); setAppliedQ(""); setLine("") }}
        onOpen={openProduct} onCreate={() => { setError(""); setNotice(""); setCreateOpen(true) }} />
    )}
    {standardOpen && meta ? <StandardDialog meta={meta} onClose={() => setStandardOpen(false)} /> : null}
    {createOpen && meta ? <CreateProductDialog meta={meta} onClose={() => setCreateOpen(false)}
      onCreated={(detail, message) => { setCreateOpen(false); setError(""); setNotice(message); setTick(value => value + 1); setProductId(detail.product.id) }} /> : null}
  </div>
}

function formatShortDate(value?: string) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (part: number) => String(part).padStart(2, "0")
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function ratingDistribution(ratings: RatingCell[]) {
  const dist: Record<"A" | "B" | "C" | "D", number> = { A: 0, B: 0, C: 0, D: 0 }
  for (const cell of ratings) {
    if (cell.rating === "A" || cell.rating === "B" || cell.rating === "C" || cell.rating === "D") dist[cell.rating] += 1
  }
  return dist
}

function strengthNames(ratings: RatingCell[], costDimensionId: string) {
  const names = ratings
    .filter(cell => cell.dimensionId !== costDimensionId && cell.rating === "A")
    .slice(0, 2)
    .map(cell => cell.name)
  return names.length ? names.join("、") : "暂无 A 级优势"
}

function gapNames(ratings: RatingCell[], costDimensionId: string) {
  const d = ratings.filter(cell => cell.dimensionId !== costDimensionId && cell.rating === "D").map(cell => cell.name)
  const c = ratings.filter(cell => cell.dimensionId !== costDimensionId && cell.rating === "C").map(cell => cell.name)
  const names = [...d, ...c].slice(0, 2)
  return names.length ? names.join("、") : "暂无 C/D 短板"
}

function productStage(item: ProductItem): { label: string; tone: Tone } {
  const latest = item.latestVersion
  if (item.pendingFeedbackCount > 0) return { label: "待研判", tone: "warning" }
  if (latest.counts.releaseCount > 0) return { label: "已发布", tone: "success" }
  if (latest.counts.designCount > 0) return { label: "设计中", tone: "info" }
  if (latest.counts.baselineCount > 0) return { label: "企划中", tone: "info" }
  return { label: "待评定", tone: "neutral" }
}

function costTone(rating: string): Tone {
  if (rating === "A" || rating === "B") return "success"
  if (rating === "C") return "info"
  if (rating === "D") return "danger"
  return "neutral"
}

function OverviewView({ meta, list, loading, q, line, onQChange, onLineChange, onClearFilters, onOpen, onCreate }: {
  meta: Meta; list: ListResponse; loading: boolean; q: string; line: string
  onQChange: (value: string) => void; onLineChange: (value: string) => void
  onClearFilters: () => void; onOpen: (id: string) => void; onCreate: () => void
}) {
  const { stats } = list
  const avgGrade = gradeFor(stats.averageScore, meta.gradeThresholds)
  const costDimensionId = meta.dimensions.find(dim => dim.isCost)?.id || "DIM-08"
  const ratingRule = Object.entries(meta.ratingValues).map(([key, value]) => `${key}=${value}`).join(" / ")
  const thresholds = [...meta.gradeThresholds].sort((a, b) => b.min - a.min)
  const thresholdRule = thresholds
    .map((item, index) => item.min > 0 ? `${item.grade}≥${item.min}` : `${item.grade}<${thresholds[index - 1]?.min ?? 0}`)
    .join("、")
  const costRule = Object.entries(meta.costBands).map(([key, value]) => `${key} ${value}`).join(" / ")
  const lineOptions = [{ value: "ALL", label: "全部产品线" }, ...list.lines.map(item => ({ value: item, label: item }))]
  const filtered = !!q.trim() || !!line
  return <>
    <MetricGrid columns={4}>
      <MetricCard label="全部产品" value={stats.productCount} meta="已纳入竞争力台账" />
      <MetricCard label="平均综合评分" value={scoreText(stats.averageScore)} meta="按当前生效评级等权折算"
        badge={avgGrade ? <GradeBadge grade={avgGrade} /> : undefined} />
      <MetricCard label="A 级产品" value={stats.aLevelCount} meta="当前综合评级为 A" />
      <MetricCard label="待企划研判" value={stats.pendingFeedbacks} meta="运营提交且尚未研判" />
    </MetricGrid>
    <p className="text-xs leading-relaxed text-muted-foreground">
      评分口径：12 维等权，按 {ratingRule} 折算百分制；{thresholdRule}。成本优势按市场售价相对档位评定，只显示等级与优劣（{costRule}），不显示具体数值，并计入综合评分；底层成本与定价数据仍按 A+A+A+A 隔离。
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-0 flex-1 sm:max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input aria-label="搜索产品" placeholder="搜索产品名称、型号或产品线" className="pl-8" value={q} onChange={event => onQChange(event.target.value)} />
      </div>
      <Select label="产品线筛选" value={line || "ALL"} onValueChange={value => onLineChange(value === "ALL" ? "" : value)} options={lineOptions} className="w-44" />
      {filtered ? <Button variant="outline" size="sm" onClick={onClearFilters}>清空筛选</Button> : null}
      <span className="ml-auto text-xs text-muted-foreground">共 {list.items.length} 个产品</span>
    </div>
    {loading && !list.items.length ? <p role="status" className="text-sm text-muted-foreground">正在加载产品…</p> : list.items.length ? (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {list.items.map(item => <ProductCard key={item.id} item={item} costDimensionId={costDimensionId}
          costBands={meta.costBands} onOpen={onOpen} />)}
      </div>
    ) : (
      <EmptyState kind={filtered ? "filter" : "empty"} title={filtered ? "没有符合条件的产品" : "尚未建立产品竞争力台账"}
        description={filtered ? "调整关键词或产品线筛选后再试。" : "企划人员建立产品与首个版本后，可逐项维护 12 维目标基线并跟踪后续阶段。"}
        onReset={filtered ? onClearFilters : undefined}
        resetLabel="清空筛选"
        action={!filtered && meta.permissions.canManage ? <Button size="sm" onClick={onCreate}><Plus />新建产品</Button> : undefined} />
    )}
  </>
}

function ProductCard({ item, costDimensionId, costBands, onOpen }: {
  item: ProductItem; costDimensionId: string; costBands: Record<string, string>; onOpen: (id: string) => void
}) {
  const latest = item.latestVersion
  const dist = ratingDistribution(latest.ratings)
  const stage = productStage(item)
  const costCell = latest.ratings.find(cell => cell.dimensionId === costDimensionId)
  const costRating = costCell?.rating || ""
  const costBand = costCell?.costBand || (costRating ? costBands[costRating] || "" : "")
  const subtitle = [item.productLine, item.model, latest.version].filter(Boolean).join(" · ") || "—"
  const segments = (["A", "B", "C", "D"] as const).flatMap(letter =>
    Array.from({ length: dist[letter] }, (_, index) => (
      <span key={`${letter}-${index}`} className="flex-1 rounded-sm opacity-90"
        style={{ background: STATUS_COLOR[toneFor(letter)] }} />
    )))
  return <button type="button" onClick={() => onOpen(item.id)}
    className="grid w-full content-start rounded-xl border bg-card p-3.5 text-left shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <div className="flex items-start justify-between gap-2">
      <div className="grid min-w-0 gap-0.5">
        <span className="break-words text-sm leading-snug font-semibold">{item.name}</span>
        <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
      </div>
      <span className="shrink-0">
        <ToneChip tone={stage.tone}>{stage.label}</ToneChip>
      </span>
    </div>
    <div className="mt-3 flex items-end gap-2">
      <span className="text-3xl leading-none font-bold tabular-nums">{scoreText(latest.score)}</span>
      {latest.grade ? <GradeBadge grade={latest.grade} /> : <span className="text-xs text-muted-foreground">未评定</span>}
    </div>
    <span className="mt-1 text-xs text-muted-foreground">
      {latest.ratedCount >= 12 ? "综合评分 · 12 维完整评级" : `综合评分 · 已评 ${latest.ratedCount}/12 维`}
    </span>
    <div className="mt-3 flex h-1.5 gap-1" aria-hidden="true">
      {latest.ratedCount ? segments : <span className="flex-1 rounded-sm bg-muted" />}
    </div>
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>A {dist.A}</span><span>B {dist.B}</span><span>C {dist.C}</span><span>D {dist.D}</span>
      {item.carryForwardCount ? <span className="ml-auto"><ToneChip tone="info">待带入企划 {item.carryForwardCount}</ToneChip></span> : null}
    </div>
    <div className="mt-2.5 grid gap-0.5 text-xs leading-relaxed text-muted-foreground">
      {latest.ratedCount ? <>
        <div><span style={{ color: STATUS_COLOR.success }}>优势：</span>{strengthNames(latest.ratings, costDimensionId)}</div>
        <div><span style={{ color: STATUS_COLOR.warning }}>短板：</span>{gapNames(latest.ratings, costDimensionId)}</div>
      </> : <div>尚未评定，暂无优势与短板结论。</div>}
    </div>
    <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
      <span className="truncate text-xs text-muted-foreground" title={formatDate(item.updated)}>更新 {formatShortDate(item.updated)}</span>
      <ToneChip tone={costTone(costRating)}>
        {costRating ? `市售价 ${costRating} · ${costBand || costBands[costRating] || ""}` : "市售价 未评定"}
      </ToneChip>
    </div>
  </button>
}

function StandardDialog({ meta, onClose }: { meta: Meta; onClose: () => void }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-h-screen overflow-y-auto sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle>12 维竞争力评定标准</DialogTitle>
        <DialogDescription>企划人员按统一标准人工评定维度等级；系统按等权百分制自动折算得分与等级。</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2 text-xs text-muted-foreground">
        <p>计分规则：{Object.entries(meta.ratingValues).map(([key, value]) => `${key}=${value}分`).join("，")}；综合得分 = 平均分 ÷ 5 × 100（保留 1 位小数），仅对已评定维度计分。</p>
        <p>等级阈值：{meta.gradeThresholds.map(item => item.label).join("；")}。</p>
        <p>成本优势（市售价）只评定相对等级：{Object.entries(meta.costBands).map(([key, value]) => `${key} ${value}`).join(" / ")}，不记录、不展示具体价格、成本、报价或折扣数值。</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th className="p-2 font-medium">维度</th>
              {["D", "C", "B", "A"].map(level => <th key={level} className="p-2 font-medium">{level} 级</th>)}
            </tr>
          </thead>
          <tbody>
            {meta.dimensions.map(dim => <tr key={dim.id} className="border-b align-top last:border-b-0">
              <td className="p-2 font-medium">
                <span className="flex flex-wrap items-center gap-1">
                  <span>{dim.name}</span>
                  {dim.isCost ? <ToneChip tone="info">仅等级</ToneChip> : null}
                </span>
              </td>
              {["D", "C", "B", "A"].map(level => <td key={level} className="max-w-48 break-words p-2 text-muted-foreground">{dim.levels[level] || "/"}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

function CreateProductDialog({ meta, onClose, onCreated }: {
  meta: Meta; onClose: () => void; onCreated: (detail: Detail, message: string) => void
}) {
  const [name, setName] = useState("")
  const [model, setModel] = useState("")
  const [productLine, setProductLine] = useState("")
  const [version, setVersion] = useState("V1.0")
  const [source, setSource] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [standardOpen, setStandardOpen] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError("")
    setBusy(true)
    try {
      const detail = await send<Detail>("/products", "POST", { name, model, productLine, version, baselineSource: source })
      onCreated(detail, `已建立「${detail.product.name}」台账与 ${detail.version.version} 版本，请维护 12 维目标基线。`)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>新建产品竞争力台账</DialogTitle>
        <DialogDescription>建立产品与首个版本；同名同型号的产品只需在其下新建版本。{meta.permissions.canManage ? "" : "当前账号仅可查看与提交反馈。"}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <ErrorBar text={error} />
        <Field label="产品名称 *"><Input value={name} onChange={event => setName(event.target.value)} placeholder="例如：教育一体机 E7" maxLength={120} required /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="产品型号"><Input value={model} onChange={event => setModel(event.target.value)} placeholder="例如：E7-PRO" maxLength={120} /></Field>
          <Field label="产品线"><Input value={productLine} onChange={event => setProductLine(event.target.value)} placeholder="例如：智慧教育" maxLength={120} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="首个版本 *"><Input value={version} onChange={event => setVersion(event.target.value)} placeholder="V1.0" maxLength={40} required /></Field>
          <Field label="基线依据"><Input value={source} onChange={event => setSource(event.target.value)} placeholder="例如：2027 春季企划基线" maxLength={240} /></Field>
        </div>
        <button type="button" className="justify-self-start text-xs font-medium text-primary underline-offset-4 hover:underline" onClick={() => setStandardOpen(true)}>查看 12 维评定标准</button>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button type="submit" disabled={busy || !name.trim() || !version.trim()}>{busy ? "创建中…" : "建立台账"}</Button>
        </DialogFooter>
      </form>
      {standardOpen ? <StandardDialog meta={meta} onClose={() => setStandardOpen(false)} /> : null}
    </DialogContent>
  </Dialog>
}

function ProductDetail({ productId, meta, onChanged }: { productId: string; meta: Meta; onChanged: (message: string) => void }) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [selectedVersionId, setSelectedVersionId] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [tick, setTick] = useState(0)
  const [baselineOpen, setBaselineOpen] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [versionOpen, setVersionOpen] = useState(false)
  const [factsOpen, setFactsOpen] = useState(false)
  const [reviewTarget, setReviewTarget] = useState<Feedback | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [evalBusy, setEvalBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const query = selectedVersionId ? "?versionId=" + selectedVersionId : ""
      const data = await api<Detail>(`/products/${productId}${query}`)
      setDetail(data)
      setError("")
    } catch (reason) { setError(errText(reason)) }
    finally { setLoading(false) }
  }, [productId, selectedVersionId, tick])

  useEffect(() => { void load() }, [load])

  const reload = (message?: string) => {
    if (message) onChanged(message)
    setTick(value => value + 1)
  }

  if (!detail) return <div className="grid gap-3">
    <ErrorBar text={error} />
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在加载产品台账…</p> : null}
  </div>

  const { product, version, versions, dimensions, feedbacks, pendingCarryForward, permissions } = detail
  const pendingCount = feedbacks.filter(item => item.status === "pending").length
  const versionOptions = versions.map((item, index) => ({
    value: item.id,
    label: `${item.version}${index === 0 ? "（最新）" : ""} · ${item.score == null ? "未评分" : item.score.toFixed(1) + "分"}${item.grade ? " " + item.grade + " 级" : ""}`,
  }))
  const backToVersion = (data: Detail, message: string) => {
    setDetail(data)
    setSelectedVersionId(data.version.id)
    onChanged(message)
    setTick(value => value + 1)
  }
  const toggleGaps = (dimensionId: string) => setExpanded(prev => ({ ...prev, [dimensionId]: !prev[dimensionId] }))
  async function reevaluate() {
    if (!version.scorecard) return
    setEvalBusy(true)
    setError("")
    try {
      const data = await send<Detail>(`/products/${product.id}/versions/${version.id}/scorecard`, "PUT", {
        scorecardId: version.scorecard.id,
      })
      setDetail(data)
      setExpanded({})
      onChanged(`已按跑分表「${data.version.scorecard?.name || version.scorecard.name}」重新评定 5 个自动维度。`)
      setTick(value => value + 1)
    } catch (reason) { setError(errText(reason)) }
    finally { setEvalBusy(false) }
  }

  return <div className="grid min-w-0 gap-4">
    <Panel title={`${product.name} · 版本与综合评级`} actions={<>
      <Select label="版本切换" value={selectedVersionId || version.id} onValueChange={setSelectedVersionId}
        options={versionOptions} className="w-56" />
      {permissions.canManage && version.scorecard ? <Button size="sm" variant="outline" onClick={() => void reevaluate()} disabled={evalBusy}>
        <RefreshCw />{evalBusy ? "评定中…" : "重新评定"}
      </Button> : null}
      {permissions.canManage ? <Button size="sm" variant="outline" onClick={() => setVersionOpen(true)}><Plus />新建版本</Button> : null}
      <Button size="sm" variant="outline" onClick={() => reload()}><RefreshCw />刷新</Button>
    </>}>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {product.model ? <Chip>{product.model}</Chip> : null}
        {product.productLine ? <Chip>{product.productLine}</Chip> : null}
        <Chip>当前版本 {version.version}</Chip>
        {version.baselineSource ? <Chip>基线依据 {version.baselineSource}</Chip> : null}
        {version.createdByName ? <Chip>建立人 {version.createdByName}</Chip> : null}
        {version.scorecard ? <ToneChip tone="info">跑分表 {version.scorecard.name} · r{version.scorecard.revision}</ToneChip> : null}
        {version.scorecard?.oursLabel ? <Chip>我方 {version.scorecard.oursLabel}</Chip> : null}
        {version.pendingFeedbackCount ? <ToneChip tone="warning">待研判 {version.pendingFeedbackCount}</ToneChip> : null}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StageSummary label="目标基线（企划）" stage={version.scores.baseline} />
        <StageSummary label="设计实现（PND）" stage={version.scores.design} />
        <StageSummary label="发布实际（PND）" stage={version.scores.release} />
        <StageSummary label="当前评级（生效）" stage={version.scores.current} highlight />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">当前评级逐维度按「发布实际 → 设计实现 → 目标基线」取最先有值的阶段计分；功能强、性能稳、AI 智慧力、控标能力强、应标能力强 5 维的目标基线由绑定的跑分表自动评定（达成率 A≥85 / B≥75 / C≥60 / D&lt;60），其余维度按企划基线；行业应用场景可按设计/发布阶段事实自动调整。基线 {version.counts.baselineCount}/12 · 设计 {version.counts.designCount}/12 · 发布 {version.counts.releaseCount}/12 · 当前生效 {version.counts.currentCount}/12。</p>
      {pendingCarryForward.length ? <div className="mt-3 grid gap-1 rounded-lg border border-border bg-muted/40 p-3 text-xs">
        <span className="font-medium" style={{ color: STATUS_COLOR.info }}>有 {pendingCarryForward.length} 项「立即采纳」反馈待带入下次企划（新建版本时自动带入）</span>
        {pendingCarryForward.map(item => <span key={item.reviewId} className="break-words text-muted-foreground">· {item.dimensionName}：{item.content}（研判：{item.reason}）</span>)}
      </div> : null}
      {version.carryForward.length ? <div className="mt-3 grid gap-1 rounded-lg border border-border bg-muted/40 p-3 text-xs">
        <span className="font-medium" style={{ color: STATUS_COLOR.success }}>本版本已带入上次企划的 {version.carryForward.length} 项「立即采纳」反馈</span>
        {version.carryForward.map(item => <span key={item.reviewId} className="break-words text-muted-foreground">· {item.dimensionName}：{item.content}（研判：{item.reason}）</span>)}
      </div> : null}
      <ErrorBar text={error} />
      {loading ? <p role="status" className="mt-2 text-xs text-muted-foreground">正在刷新版本…</p> : null}
    </Panel>

    <Panel title="四段链路与当前评级（12 维明细）" actions={<>
      {permissions.canManage && meta.stageFactDimensions.length ? <Button size="sm" variant="outline" onClick={() => setFactsOpen(true)}>
        <ClipboardList />补充阶段信息
      </Button> : null}
      {permissions.canManage ? <Button size="sm" onClick={() => setBaselineOpen(true)}><Save />编辑目标基线</Button> : null}
      {permissions.canSubmitFeedback ? <Button size="sm" variant="outline" onClick={() => setFeedbackOpen(true)}><MessageSquarePlus />代录运营反馈</Button> : null}
    </>}>
      <p className="mb-3 text-xs text-muted-foreground">成本优势维度只显示等级（显著优势 / 优势 / 持平 / 劣势）与定性依据，任何阶段都不得填写具体价格、成本或折扣数值。每行「不足项」汇总跑分表失分/未确认指标、阶段事实距下一等级差距、下一等级标准差距与企划补充说明，点击可展开。</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-left text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="p-2 font-medium">竞争力维度</th>
              <th className="p-2 font-medium">目标基线（企划）</th>
              <th className="p-2 font-medium">设计实现（PND）</th>
              <th className="p-2 font-medium">发布实际（PND）</th>
              <th className="p-2 font-medium">当前评级</th>
            </tr>
          </thead>
          <tbody>
            {dimensions.map(dim => {
              const open = !!expanded[dim.dimensionId]
              const scorecardAuto = dim.baseline.origin === "scorecard" && dim.baseline.auto && dim.baseline.auto.rate != null
              const scorecardHint = dim.baseline.origin === "manual" && dim.baseline.auto && !dim.baseline.auto.rating
              const stageAuto = (entry: DimensionRow["design"] | DimensionRow["release"]) =>
                entry.origin === "facts" && entry.auto ? entry.auto : null
              const designAuto = stageAuto(dim.design)
              const releaseAuto = stageAuto(dim.release)
              return <Fragment key={dim.dimensionId}>
                <tr className="border-b align-top">
                  <td className="p-2">
                    <div className="grid gap-1">
                      <span className="flex flex-wrap items-center gap-1 font-medium">
                        <span>{dim.name}</span>
                        {dim.isCost ? <ToneChip tone="info">仅等级</ToneChip> : null}
                        {dim.baseline.origin === "scorecard" ? <ToneChip tone="info">跑分表自动</ToneChip> : null}
                      </span>
                      {dim.baseline.priority ? <span className="text-xs text-muted-foreground">优先级 {dim.baseline.priority} · {meta.priorities[dim.baseline.priority] || ""}</span> : null}
                      <button type="button" onClick={() => toggleGaps(dim.dimensionId)} aria-expanded={open}
                        className="inline-flex w-fit items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium transition-colors hover:bg-muted"
                        style={{ color: dim.gaps.length ? STATUS_COLOR.warning : STATUS_COLOR.neutral }}>
                        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                        不足项 {dim.gaps.length}
                      </button>
                    </div>
                  </td>
                  <td className="max-w-60 p-2">
                    <div className="grid gap-1">
                      <RatingValue rating={dim.baseline.rating} isCost={dim.isCost} band={meta.costBands[dim.baseline.rating] || ""} />
                      {scorecardAuto && dim.baseline.auto ? <>
                        <ToneChip tone="info">达成率 {dim.baseline.auto.rate?.toFixed(1)}%</ToneChip>
                        <span className="text-xs text-muted-foreground">实得 {dim.baseline.auto.earned ?? 0} / 满分 {dim.baseline.auto.full ?? 0} 分 · {dim.baseline.auto.metricCount ?? 0} 项指标</span>
                      </> : null}
                      {scorecardHint && dim.baseline.auto ? <span className="text-xs text-muted-foreground">跑分表无对应指标（{dim.baseline.auto.metricCount ?? 0} 项），保留企划人工基线</span> : null}
                      {dim.baseline.benchmark ? <span className="break-words text-xs text-muted-foreground">对标：{dim.baseline.benchmark}</span> : null}
                      {dim.baseline.rationale ? <span className="break-words text-xs text-muted-foreground">{dim.baseline.rationale}</span> : null}
                    </div>
                  </td>
                  <td className="max-w-60 p-2">
                    <div className="grid gap-1">
                      <RatingValue rating={dim.design.rating} isCost={dim.isCost} band={meta.costBands[dim.design.rating] || ""} />
                      {designAuto ? <>
                        <ToneChip tone="info">阶段事实自动 · {designAuto.industryCount ?? 0} 个行业 / {designAuto.caseCount ?? 0} 个案例</ToneChip>
                        {dim.design.facts?.industries.length ? <span className="break-words text-xs text-muted-foreground">{dim.design.facts.industries.join("、")}</span> : null}
                      </> : null}
                      {dim.design.note ? <span className="break-words text-xs text-muted-foreground">{dim.design.note}</span> : null}
                    </div>
                  </td>
                  <td className="max-w-60 p-2">
                    <div className="grid gap-1">
                      <RatingValue rating={dim.release.rating} isCost={dim.isCost} band={meta.costBands[dim.release.rating] || ""} />
                      {releaseAuto ? <>
                        <ToneChip tone="info">阶段事实自动 · {releaseAuto.industryCount ?? 0} 个行业 / {releaseAuto.caseCount ?? 0} 个案例</ToneChip>
                        {dim.release.facts?.industries.length ? <span className="break-words text-xs text-muted-foreground">{dim.release.facts.industries.join("、")}</span> : null}
                      </> : null}
                      {dim.release.note ? <span className="break-words text-xs text-muted-foreground">{dim.release.note}</span> : null}
                    </div>
                  </td>
                  <td className="max-w-60 p-2">
                    <div className="grid gap-1">
                      <RatingValue rating={dim.current.rating} isCost={dim.isCost} band={dim.current.costBand} />
                      {dim.current.stage ? <span className="text-xs text-muted-foreground">来源：{STAGE_LABEL[dim.current.stage] || dim.current.stage}</span> : null}
                      {dim.current.level ? <span className="break-words text-xs text-muted-foreground">{dim.current.level}</span> : null}
                    </div>
                  </td>
                </tr>
                {open ? <tr className="border-b bg-muted/20 align-top last:border-b-0">
                  <td colSpan={5} className="p-3">
                    {dim.gaps.length ? <ul className="grid gap-1.5">
                      {dim.gaps.map((gap, index) => <li key={`${gap.source}-${index}`} className="flex flex-wrap items-start gap-2 text-xs">
                        <ToneChip tone={GAP_SOURCE_TONE[gap.source] || "neutral"}>{GAP_SOURCE_LABEL[gap.source] || gap.source}</ToneChip>
                        {gap.title && gap.title !== GAP_SOURCE_LABEL[gap.source] ? <span className="min-w-40 font-medium">{gap.title}</span> : null}
                        <span className="flex-1 break-words text-muted-foreground">{gap.detail}</span>
                      </li>)}
                    </ul> : <p className="text-xs text-muted-foreground">该维度暂无不足项。</p>}
                  </td>
                </tr> : null}
              </Fragment>
            })}
          </tbody>
        </table>
      </div>
    </Panel>

    <Panel title={`运营反馈与企划研判（待研判 ${pendingCount} / 共 ${feedbacks.length}）`}
      actions={permissions.canSubmitFeedback ? <Button size="sm" variant="outline" onClick={() => setFeedbackOpen(true)}><MessageSquarePlus />代录运营反馈</Button> : undefined}>
      {feedbacks.length ? <div className="grid gap-2">
        {feedbacks.map(item => <article key={item.id} className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <ToneChip tone={item.status === "pending" ? "warning" : "success"}>{item.status === "pending" ? "待研判" : "已研判"}</ToneChip>
            <Chip>{item.kindLabel}</Chip>
            <Chip>{item.dimensionName}{item.isCost ? " · 仅等级" : ""}</Chip>
            <Chip>版本 {item.version}</Chip>
            {item.suggestedRating ? <Chip>建议评级 {item.suggestedRating}</Chip> : null}
            {item.source === "ops"
              ? <ToneChip tone="info">运营平台同步 · {item.externalId}</ToneChip>
              : <Chip>企划代录</Chip>}
            <span className="ml-auto text-xs text-muted-foreground">
              {item.source === "ops"
                ? `${item.submittedByName} · 同步于 ${formatDate(item.syncedAt || item.created)}`
                : `${item.submittedByName} · 代录于 ${formatDate(item.created)}`}
            </span>
          </div>
          <p className="break-words text-sm">{item.content}</p>
          {item.evidence ? <p className="break-words text-xs text-muted-foreground">佐证：{item.evidence}</p> : null}
          {item.review ? <div className="grid gap-1 rounded-md border border-border bg-card p-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <ToneChip tone={toneFor(item.review.decision === "reject" ? "D" : item.review.decision === "defer" ? "C" : item.review.decision === "adopt_pool" ? "B" : "A")}>{item.review.decisionLabel}</ToneChip>
              <span className="text-muted-foreground">{item.review.reviewerName} · {formatDate(item.review.created)}</span>
              {item.review.decision === "adopt_now" ? <Chip>{item.review.carried ? "已带入新版本" : "待带入下次企划"}</Chip> : null}
              {item.review.decision === "adopt_pool" ? <Chip>已写入 PND 需求池待排期</Chip> : null}
            </div>
            <p className="break-words">研判理由：{item.review.reason}</p>
          </div> : null}
          {item.status === "pending" && permissions.canReview ? <div className="flex justify-end">
            <Button size="sm" onClick={() => setReviewTarget(item)}>企划研判</Button>
          </div> : null}
        </article>)}
      </div> : <EmptyState compact kind="empty" title="暂无运营反馈" description="运营反馈默认由运营平台同步；企划或管理员可按版本与维度代录客户反馈、竞品变化、投标或销售异议，由企划逐项研判。" />}
    </Panel>

    {permissions.canManage ? <AuditPanel productId={productId} tick={tick} /> : null}

    {baselineOpen ? <BaselineDialog detail={detail} meta={meta} onClose={() => setBaselineOpen(false)}
      onSaved={(data, message) => { setBaselineOpen(false); backToVersion(data, message) }} /> : null}
    {factsOpen ? <StageFactsDialog detail={detail} meta={meta} onClose={() => setFactsOpen(false)}
      onSaved={(data, message) => { setFactsOpen(false); backToVersion(data, message) }} /> : null}
    {feedbackOpen ? <FeedbackDialog detail={detail} meta={meta} onClose={() => setFeedbackOpen(false)}
      onCreated={message => { setFeedbackOpen(false); reload(message) }} /> : null}
    {reviewTarget ? <ReviewDialog feedback={reviewTarget} meta={meta} onClose={() => setReviewTarget(null)}
      onDone={message => { setReviewTarget(null); reload(message) }} /> : null}
    {versionOpen ? <VersionDialog detail={detail} onClose={() => setVersionOpen(false)}
      onCreated={(data, message) => { setVersionOpen(false); backToVersion(data, message) }} /> : null}
  </div>
}

type BaselineRow = { rating: string; benchmark: string; rationale: string; priority: string; gapNote: string }

function BaselineDialog({ detail, meta, onClose, onSaved }: {
  detail: Detail; meta: Meta; onClose: () => void; onSaved: (data: Detail, message: string) => void
}) {
  const bound = detail.version.scorecard || null
  const [rows, setRows] = useState<Record<string, BaselineRow>>(() => {
    const init: Record<string, BaselineRow> = {}
    for (const dim of detail.dimensions) {
      init[dim.dimensionId] = {
        rating: dim.baseline.rating, benchmark: dim.baseline.benchmark,
        rationale: dim.baseline.rationale, priority: dim.baseline.priority, gapNote: dim.gapNote,
      }
    }
    return init
  })
  const [source, setSource] = useState(detail.version.baselineSource)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [options, setOptions] = useState<ScorecardOption[]>([])
  const [scorecardId, setScorecardId] = useState(bound?.id || "NONE")
  const [bindBusy, setBindBusy] = useState(false)
  const [scorecardError, setScorecardError] = useState("")

  useEffect(() => {
    let active = true
    api<{ items: ScorecardOption[] }>("/scorecards")
      .then(data => { if (active) setOptions(data.items || []) })
      .catch(reason => { if (active) setScorecardError(errText(reason)) })
    return () => { active = false }
  }, [])

  const scorecardOptions = useMemo(() => {
    const list = options.map(item => ({
      value: item.id,
      label: `${item.name} · r${item.revision} · ${item.metrics} 项指标`,
    }))
    if (bound && !list.some(item => item.value === bound.id)) {
      list.unshift({ value: bound.id, label: `${bound.name} · r${bound.revision} · 已绑定` })
    }
    return [{ value: "NONE", label: list.length ? "请选择要绑定的跑分表" : "暂无可用跑分表" }, ...list]
  }, [options, bound])

  const ratingOptions = (isCost: boolean) => [
    { value: "NONE", label: "未评定" },
    ...meta.ratings.map(level => ({
      value: level,
      label: isCost ? `${level} · ${meta.costBands[level] || level}` : `${level} · ${meta.ratingValues[level]}分`,
    })),
  ]
  const priorityOptions = [
    { value: "NONE", label: "未设置" },
    ...Object.keys(meta.priorities).map(key => ({ value: key, label: `${key} · ${meta.priorities[key]}` })),
  ]
  const update = (dimensionId: string, patch: Partial<BaselineRow>) => {
    setRows(prev => ({ ...prev, [dimensionId]: { ...prev[dimensionId], ...patch } }))
  }
  const autoDims = new Set(detail.dimensions.filter(dim => dim.baseline.origin === "scorecard").map(dim => dim.dimensionId))

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const dimensions = detail.dimensions.map(dim => ({ dimensionId: dim.dimensionId, ...rows[dim.dimensionId] }))
      const data = await send<Detail>(`/products/${detail.product.id}/versions/${detail.version.id}/baseline`, "PUT", {
        dimensions, baselineSource: source,
      })
      onSaved(data, `已保存 ${detail.version.version} 目标基线（12 维评定与依据）。`)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  async function bindScorecard() {
    if (!scorecardId || scorecardId === "NONE") { setScorecardError("请先选择要绑定的跑分表。"); return }
    setBindBusy(true)
    setScorecardError("")
    try {
      const data = await send<Detail>(`/products/${detail.product.id}/versions/${detail.version.id}/scorecard`, "PUT", { scorecardId })
      const again = bound?.id === scorecardId
      onSaved(data, again
        ? `已按跑分表「${bound?.name || ""}」重新评定 ${autoDims.size || 5} 个自动维度。`
        : "已绑定跑分表，并按达成率自动评定 5 个目标基线维度。")
    } catch (reason) { setScorecardError(errText(reason)) }
    finally { setBindBusy(false) }
  }

  async function unbindScorecard() {
    setBindBusy(true)
    setScorecardError("")
    try {
      const data = await send<Detail>(`/products/${detail.product.id}/versions/${detail.version.id}/scorecard`, "DELETE")
      onSaved(data, "已解绑跑分表；自动评定的维度保留当前等级并转为可人工调整。")
    } catch (reason) { setScorecardError(errText(reason)) }
    finally { setBindBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-h-screen overflow-y-auto sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>编辑目标基线 · {detail.product.name} {detail.version.version}</DialogTitle>
        <DialogDescription>5 个维度（功能强、性能稳、AI 智慧力、控标能力强、应标能力强）的目标基线可由绑定的跑分表按达成率自动评定；其余维度由企划人工评定。可填写对标竞品、评定依据、优先级与不足项补充说明（A 基本功能 / B 投标功能 / C 可选功能）。</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <ErrorBar text={error} />
        <section className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
              <span>跑分表自动评定</span>
              {bound ? <ToneChip tone="info">已绑定 {bound.name} · r{bound.revision}</ToneChip> : <ToneChip tone="neutral">未绑定</ToneChip>}
            </span>
            {bound ? <span className="text-xs text-muted-foreground">我方：{bound.oursLabel || "未识别"} · 绑定人 {bound.linkedByName || "-"}</span> : null}
          </div>
          <ErrorBar text={scorecardError} />
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-60 flex-1">
              <Field label="选择跑分表">
                <Select label="选择跑分表" fullWidth value={scorecardId} onValueChange={setScorecardId} options={scorecardOptions} disabled={bindBusy} />
              </Field>
            </div>
            <Button type="button" size="sm" onClick={bindScorecard} disabled={bindBusy || scorecardId === "NONE"}>
              <RefreshCw />{bindBusy ? "评定中…" : bound && bound.id === scorecardId ? "重新评定" : "绑定并自动评定"}
            </Button>
            {bound ? <Button type="button" size="sm" variant="outline" onClick={unbindScorecard} disabled={bindBusy}>解绑</Button> : null}
          </div>
          <p className="text-xs text-muted-foreground">自动口径：仅统计当前跑分表层级内的指标，我方得分合计 ÷ 该维度指标满分合计 × 100 作为达成率；A≥85 / B≥75 / C≥60 / D&lt;60。未填写或「不确定」按 0 分计入并列为不足项；该维度无对应指标时保留企划人工基线。成本优势维度不读取跑分表。</p>
          {!options.length && !bound ? <p className="text-xs text-muted-foreground">尚未创建跑分表，请先到「竞品跑分表」新建、导入或使用示例，再回来绑定。</p> : null}
        </section>
        <Field label="基线依据"><Input value={source} onChange={event => setSource(event.target.value)} placeholder="例如：2027 春季企划基线" maxLength={240} /></Field>
        <div className="grid gap-2">
          {detail.dimensions.map(dim => {
            const row = rows[dim.dimensionId] || { rating: "", benchmark: "", rationale: "", priority: "", gapNote: "" }
            const locked = dim.baseline.origin === "scorecard"
            const auto = dim.baseline.auto
            return <section key={dim.dimensionId} className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                  <span>{dim.name}</span>
                  {dim.isCost ? <ToneChip tone="info">仅市售价等级 · 禁止数值</ToneChip> : null}
                  {locked ? <ToneChip tone="info">跑分表自动{auto?.rate != null ? ` · 达成率 ${auto.rate.toFixed(1)}%` : ""}</ToneChip> : null}
                </span>
                <span className="max-w-xl break-words text-right text-xs text-muted-foreground">{row.rating ? (dim.levels[row.rating] || "/") : "选择等级后显示对应评定标准"}</span>
              </div>
              {locked ? <p className="text-xs text-muted-foreground">目标等级由绑定的跑分表自动评定（实得 {auto?.earned ?? 0} / 满分 {auto?.full ?? 0} 分 · {auto?.metricCount ?? 0} 项指标），如需变更请使用上方「重新评定」或「解绑」；对标、依据、优先级与不足项补充说明仍可人工维护。</p> : null}
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="目标等级">
                  <Select label={`${dim.name}目标等级`} fullWidth value={row.rating || "NONE"} disabled={locked}
                    onValueChange={value => update(dim.dimensionId, { rating: value === "NONE" ? "" : value })}
                    options={ratingOptions(dim.isCost)} />
                </Field>
                <Field label="优先级">
                  <Select label={`${dim.name}优先级`} fullWidth value={row.priority || "NONE"}
                    onValueChange={value => update(dim.dimensionId, { priority: value === "NONE" ? "" : value })}
                    options={priorityOptions} />
                </Field>
                <Field label="对标竞品">
                  <Input value={row.benchmark} onChange={event => update(dim.dimensionId, { benchmark: event.target.value })}
                    placeholder={dim.isCost ? "例如：主流竞品同档" : "例如：行业头部 X 系列"} maxLength={240} />
                </Field>
              </div>
              <Field label="评定依据">
                <Textarea value={row.rationale} onChange={event => update(dim.dimensionId, { rationale: event.target.value })}
                  placeholder={dim.isCost ? "仅填写定性依据（如：市售价具备竞争力，综合性价比高），不得填写价格、成本或折扣数值" : "填写目标基线判定依据"} maxLength={1000} rows={2} />
              </Field>
              <Field label="不足项补充说明（可选，随该维度「不足项」展示）">
                <Textarea value={row.gapNote} onChange={event => update(dim.dimensionId, { gapNote: event.target.value })}
                  placeholder={dim.isCost ? "仅填写定性差距（如：与头部同档相比功能组合略少），不得填写价格、成本或折扣数值" : "补充跑分表、阶段事实与评级标准未能覆盖的不足项"} maxLength={1000} rows={2} />
              </Field>
            </section>
          })}
        </div>
        <p className="text-xs text-muted-foreground">成本优势（市售价）仅记录等级（A 显著优势 / B 优势 / C 持平 / D 劣势）和定性依据；填写具体价格、成本、报价或折扣数值将被系统拒绝。</p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy || bindBusy}>取消</Button>
          <Button type="submit" disabled={busy || bindBusy}>{busy ? "保存中…" : "保存目标基线"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function StageFactsDialog({ detail, meta, onClose, onSaved }: {
  detail: Detail; meta: Meta; onClose: () => void; onSaved: (data: Detail, message: string) => void
}) {
  const stageDims = detail.dimensions.filter(dim => meta.stageFactDimensions.includes(dim.dimensionId))
  const entryFor = (dimId: string, st: string) => {
    const item = detail.dimensions.find(row => row.dimensionId === dimId)
    return item ? (st === "design" ? item.design : item.release) : null
  }
  const [dimensionId, setDimensionId] = useState(stageDims[0]?.dimensionId || "")
  const dim = stageDims.find(item => item.dimensionId === dimensionId)
  const [stage, setStage] = useState<string>(() => {
    const first = stageDims[0]
    if (first?.design.origin === "facts" && first.design.facts) return "design"
    if (first?.release.origin === "facts" && first.release.facts) return "release"
    return "design"
  })
  const [industries, setIndustries] = useState(() => entryFor(dimensionId, stage)?.facts?.industries.join("、") || "")
  const [cases, setCases] = useState(() => String(entryFor(dimensionId, stage)?.facts?.cases ?? 0))
  const [note, setNote] = useState(() => entryFor(dimensionId, stage)?.facts?.note || "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const loadEntry = (dimId: string, st: string) => {
    const facts = entryFor(dimId, st)?.facts
    setIndustries(facts ? facts.industries.join("、") : "")
    setCases(String(facts ? facts.cases : 0))
    setNote(facts ? facts.note : "")
    setError("")
  }
  const switchDimension = (value: string) => { setDimensionId(value); loadEntry(value, stage) }
  const switchStage = (value: string) => { setStage(value); loadEntry(dimensionId, value) }

  const dimensionOptions = stageDims.map(item => ({ value: item.dimensionId, label: item.name }))
  const stageOptions = [
    { value: "design", label: "设计实现（PND）" },
    { value: "release", label: "发布实际（PND）" },
  ]
  const entry = !dim ? null : stage === "design" ? dim.design : dim.release
  const currentRating = entry?.origin === "facts" && entry.auto ? entry.auto.rating : ""

  async function submit(event: FormEvent) {
    event.preventDefault()
    const list = industries.split(/[，,、;；\n\r]+/).map(item => item.trim()).filter(Boolean)
    if (!list.length) { setError("请至少填写 1 个已覆盖或可落地的行业。"); return }
    if (list.length > 20) { setError("最多填写 20 个行业。"); return }
    const count = Number(cases)
    if (cases.trim() === "" || !Number.isInteger(count) || count < 0 || count > 999) {
      setError("已落地案例数请填写 0–999 的整数。"); return
    }
    setBusy(true)
    setError("")
    try {
      const data = await send<Detail>(`/products/${detail.product.id}/versions/${detail.version.id}/stage-facts`, "PUT", {
        dimensionId, stage, facts: { industries: list, cases: count, note },
      })
      const updated = data.dimensions.find(item => item.dimensionId === dimensionId)
      const rating = (stage === "design" ? updated?.design.auto : updated?.release.auto)?.rating || ""
      onSaved(data, `已保存${STAGE_LABEL[stage]}阶段信息，${dim?.name || ""}自动评定为 ${rating || "原等级"}。`)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  if (!stageDims.length || !dim) return null
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-h-screen overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>补充阶段信息 · {detail.product.name} {detail.version.version}</DialogTitle>
        <DialogDescription>在企划未涉及的阶段补充事实（如后期 PND 新增应用场景），系统按规则自动调整该阶段评级与不足项，不改动企划目标基线。</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <ErrorBar text={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="竞争力维度">
            <Select label="竞争力维度" fullWidth value={dimensionId} onValueChange={switchDimension} options={dimensionOptions} />
          </Field>
          <Field label="阶段">
            <Select label="阶段" fullWidth value={stage} onValueChange={switchStage} options={stageOptions} />
          </Field>
        </div>
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{meta.scenarioRuleText || "行业应用场景规则：≤1 个行业 D；2–3 个行业且案例≥1 C；4–5 个行业且案例≥1 B；≥6 个行业且案例≥2 A。"}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>当前{STAGE_LABEL[stage]}评级：</span>
          {currentRating ? <ToneChip tone={toneFor(currentRating)}>{currentRating} · 阶段事实自动</ToneChip> : <span>未按阶段事实评定</span>}
        </div>
        <Field label="已覆盖 / 可落地行业 *">
          <Textarea value={industries} onChange={event => setIndustries(event.target.value)} rows={2} maxLength={700} required
            placeholder="用顿号、逗号或换行分隔，例如：教育、政企、医疗、交通" />
        </Field>
        <Field label="已落地案例数 *">
          <Input type="number" min={0} max={999} step={1} value={cases} onChange={event => setCases(event.target.value)} />
        </Field>
        <Field label="事实说明">
          <Textarea value={note} onChange={event => setNote(event.target.value)} rows={3} maxLength={1000}
            placeholder="说明阶段新增的场景、客户或落地证据（如：PND 阶段新增医疗、交通 2 个行业并各落地 1 个案例）" />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button type="submit" disabled={busy || !industries.trim()}>{busy ? "保存中…" : "保存并自动评定"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function FeedbackDialog({ detail, meta, onClose, onCreated }: {
  detail: Detail; meta: Meta; onClose: () => void; onCreated: (message: string) => void
}) {
  const [dimensionId, setDimensionId] = useState(detail.dimensions[0]?.dimensionId || "")
  const [kind, setKind] = useState(meta.feedbackKinds[0]?.key || "customer")
  const [content, setContent] = useState("")
  const [evidence, setEvidence] = useState("")
  const [suggested, setSuggested] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const selected = detail.dimensions.find(item => item.dimensionId === dimensionId)
  const isCost = !!selected?.isCost

  const dimensionOptions = detail.dimensions.map(dim => ({
    value: dim.dimensionId, label: `${dim.name}${dim.isCost ? "（仅限制为等级）" : ""}`,
  }))
  const ratingOptions = [
    { value: "NONE", label: "不指定建议评级" },
    ...meta.ratings.map(level => ({ value: level, label: isCost ? `${level} · ${meta.costBands[level] || level}` : level })),
  ]

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      await send<Feedback>(`/products/${detail.product.id}/feedbacks`, "POST", {
        versionId: detail.version.id, dimensionId, kind, content, evidence,
        suggestedRating: suggested,
      })
      onCreated(`已代录 ${detail.version.version} 的运营反馈，等待企划研判。`)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-h-screen overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>代录运营反馈 · {detail.product.name} {detail.version.version}</DialogTitle>
        <DialogDescription>运营反馈日常由运营平台同步；确需补录时，由企划或管理员按当前版本与竞争力维度代录客户反馈、竞品变化、投标或销售异议，由企划逐项研判决定采纳去向。</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <ErrorBar text={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="竞争力维度">
            <Select label="竞争力维度" fullWidth value={dimensionId} onValueChange={setDimensionId} options={dimensionOptions} />
          </Field>
          <Field label="反馈类型">
            <Select label="反馈类型" fullWidth value={kind} onValueChange={setKind}
              options={meta.feedbackKinds.map(item => ({ value: item.key, label: item.label }))} />
          </Field>
        </div>
        {isCost ? <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">成本优势仅记录市售价等级与定性描述（如「优势缩小」「与头部持平」），不得填写具体价格、成本、报价或折扣数值。</p> : null}
        <Field label="反馈内容 *">
          <Textarea value={content} onChange={event => setContent(event.target.value)} rows={3} maxLength={2000} required
            placeholder={isCost ? "例如：友商集中降价，我方市售价优势缩小（请勿写具体数值）" : "描述客户诉求、竞品变化、投标或销售现场异议"} />
        </Field>
        <Field label="佐证材料">
          <Input value={evidence} onChange={event => setEvidence(event.target.value)} maxLength={500} placeholder="可填写招标编号、客户名称、竞品型号等线索" />
        </Field>
        <Field label="建议评级">
          <Select label="建议评级" fullWidth value={suggested || "NONE"} onValueChange={value => setSuggested(value === "NONE" ? "" : value)} options={ratingOptions} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button type="submit" disabled={busy || !content.trim()}>{busy ? "提交中…" : "提交代录"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function ReviewDialog({ feedback, meta, onClose, onDone }: {
  feedback: Feedback; meta: Meta; onClose: () => void; onDone: (message: string) => void
}) {
  const [decision, setDecision] = useState("adopt_now")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const hint = useMemo(() => {
    if (decision === "adopt_now") return "立即采纳：只做标记，下次为该产品新建版本时默认带入这条反馈。"
    if (decision === "adopt_pool") return "进入需求池：写入 PND 需求池待排期，由 PND 侧接收、更新进度或退回。"
    if (decision === "defer") return "延后：暂不进入下一版本，仅保留研判记录。"
    return "不采纳：请在理由中说明原因，保留研判记录。"
  }, [decision])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      await send<{ adoption: unknown }>(`/feedbacks/${feedback.id}/review`, "POST", { decision, reason })
      onDone(decision === "adopt_pool" ? "研判已保存，并已写入 PND 需求池待排期。" : "企划研判已保存。")
    } catch (reasonText) { setError(errText(reasonText)) }
    finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>企划研判 · {feedback.dimensionName}</DialogTitle>
        <DialogDescription>{feedback.kindLabel} · {feedback.submittedByName} 提交于 {formatDate(feedback.created)}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
        <p className="break-words">{feedback.content}</p>
        {feedback.evidence ? <p className="break-words text-xs text-muted-foreground">佐证：{feedback.evidence}</p> : null}
        {feedback.suggestedRating ? <p className="text-xs text-muted-foreground">提交人建议评级：{feedback.suggestedRating}</p> : null}
      </div>
      <form className="grid gap-3" onSubmit={submit}>
        <ErrorBar text={error} />
        <Field label="研判结论">
          <Select label="研判结论" fullWidth value={decision} onValueChange={setDecision}
            options={meta.decisions.map(item => ({ value: item.key, label: item.label }))} />
        </Field>
        <p className="text-xs text-muted-foreground">{hint}</p>
        <Field label="研判理由 *">
          <Textarea value={reason} onChange={event => setReason(event.target.value)} rows={3} maxLength={1000} required
            placeholder={feedback.isCost ? "请填写定性理由，不得包含价格、成本或折扣数值" : "说明采纳、进入需求池、延后或不采纳的理由"} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button type="submit" disabled={busy || !reason.trim()}>{busy ? "保存中…" : "保存研判"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function VersionDialog({ detail, onClose, onCreated }: {
  detail: Detail; onClose: () => void; onCreated: (data: Detail, message: string) => void
}) {
  const [version, setVersion] = useState("")
  const [source, setSource] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const data = await send<Detail>(`/products/${detail.product.id}/versions`, "POST", { version, baselineSource: source })
      const carried = data.version.carryForward.length
      onCreated(data, `已创建 ${data.version.version} 版本，复制上一版本目标基线${carried ? `并带入 ${carried} 项「立即采纳」反馈` : ""}。`)
    } catch (reason) { setError(errText(reason)) }
    finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>新建版本 · {detail.product.name}</DialogTitle>
        <DialogDescription>新版本将复制最新版本的目标基线与依据；所有待处理的「立即采纳」反馈会自动带入并标记为已带入。</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={submit}>
        <ErrorBar text={error} />
        <Field label="新版本号 *"><Input value={version} onChange={event => setVersion(event.target.value)} placeholder="例如：V2.0" maxLength={40} required /></Field>
        <Field label="基线依据"><Input value={source} onChange={event => setSource(event.target.value)} placeholder="例如：V1 复盘后基线" maxLength={240} /></Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button type="submit" disabled={busy || !version.trim()}>{busy ? "创建中…" : "创建版本"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function AuditPanel({ productId, tick }: { productId: string; tick: number }) {
  const [items, setItems] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    let alive = true
    setLoading(true)
    api<{ items: AuditRow[] }>(`/audit?productId=${productId}&limit=50`)
      .then(value => { if (alive) { setItems(value.items || []); setError("") } })
      .catch(reason => { if (alive) setError(errText(reason)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [productId, tick])

  return <Panel title={`操作记录（最近 ${items.length} 条）`}>
    <ErrorBar text={error} />
    {loading && !items.length ? <p role="status" className="text-sm text-muted-foreground">正在加载操作记录…</p> : items.length ? (
      <div className="grid gap-1.5">
        {items.map(entry => <div key={entry.id} className="flex flex-wrap items-baseline gap-2 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs">
          <span className="font-medium">{AUDIT_ACTION[entry.action] || entry.action}</span>
          <span className="break-words text-muted-foreground">{auditDetailText(entry)}</span>
          <span className="ml-auto text-muted-foreground">{entry.actorName || entry.actor} · {formatDate(entry.created)}</span>
        </div>)}
      </div>
    ) : <p className="text-sm text-muted-foreground">暂无操作记录。</p>}
  </Panel>
}
