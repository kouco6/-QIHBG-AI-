import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  FileText,
  History as HistoryIcon,
  Info,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { Button } from "@capability-ui/button"
import { Input } from "@capability-ui/input"
import { Checkbox } from "@capability-ui/checkbox"
import { StatusDot } from "@capability-ui/status-badge"
import { SegmentedControl } from "@capability-ui/segmented-control"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@capability-ui/tabs"
import { DataTable, type DataColumn } from "@capability-table/data-table"
import { platformApi } from "@/lib/platform-api"
import { DashboardPage } from "./dashboard-page"
import {
  at,
  calculate,
  chartRanges,
  compareRanges,
  days,
  eventsIn,
  fromInput,
  initialSelection,
  inputValue,
  moveUnit,
  nextStep,
  periodLabel,
  selectedRange,
  shift,
  shortDate,
  stageNames,
  unitRange,
  type Period,
  type ViewMode,
  type Range,
  type TimeSelection,
  type WorkFacts,
  type WorkTask,
  type WorkPublication,
  type WorkProduction,
} from "@/lib/work-overview"
import "./work-overview.css"

type Tab = "results" | "progress" | "attention" | "production"
type MetricKey = "results" | "moved" | "stock" | "overdue"
type DetailRow = { id: string; name: string; task?: WorkTask; publication?: WorkPublication; production?: WorkProduction }

export interface OverviewProps {
  readonly owner: string
}

const periods = [
  { value: "day", label: "日" },
  { value: "week", label: "周" },
  { value: "month", label: "月" },
  { value: "year", label: "年" },
  { value: "custom", label: "自定义" },
]
const modes = [
  { value: "single", label: "单期" },
  { value: "span", label: "连续多期" },
  { value: "compare", label: "周期对比" },
]
const tabs: { value: Tab; label: string }[] = [
  { value: "results", label: "本期成果" },
  { value: "progress", label: "任务推进" },
  { value: "attention", label: "待跟进" },
  { value: "production", label: "企划制作" },
]
const fieldNames: Record<string, string> = {
  version: "业务版本",
  kind: "业务类型",
  date: "成果形式 / 发布日期",
  transition: "期初 → 期末阶段",
  milestone: "本期关键变化",
  due: "阶段计划 / 逾期",
  next: "期末待办",
}
const stageRingColor: Record<string, string> = {
  research: "var(--status-info-fg)",
  planning: "var(--primary)",
  internal: "var(--review-internal-fg)",
  final: "var(--review-final-fg)",
  paused: "var(--status-danger-fg)",
}

const kindName = (kind: string) => (kind === "research" ? "调研任务" : "企划任务")
const localToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date())
const Stage = ({ stage }: { stage: string }) =>
  ["research", "planning", "internal", "final", "done", "paused"].includes(stage) ? (
    <StatusDot className="wo-stage-label" domain={stage === "paused" ? "task" : "task-stage"} value={stage}>
      {stageNames[stage]}
    </StatusDot>
  ) : (
    <span className="wo-note">{stageNames[stage] || "历史待核实"}</span>
  )
const orderedUnion = (...groups: WorkTask[][]) => [...new Map(groups.flat().map(t => [t.id, t])).values()]

function StageDonut({
  stages,
  total,
  future,
  hovered,
  onHover,
}: {
  readonly stages: { s: string; n: number }[]
  readonly total: number
  readonly future: boolean
  readonly hovered: string | null
  readonly onHover: (stage: string | null) => void
}) {
  const radius = 58
  const strokeWidth = 15
  const circumference = 2 * Math.PI * radius
  const activeSegments = future || total <= 0 ? [] : stages.filter(item => item.n > 0)
  const segments = activeSegments.reduce<
    { s: string; n: number; dashLength: number; offset: number; color: string }[]
  >((acc, item) => {
    const prevSum = acc.reduce((sum, seg) => sum + seg.n, 0)
    const ratio = item.n / total
    const rawLen = ratio * circumference
    const gap = activeSegments.length > 1 ? Math.min(4, rawLen * 0.25) : 0
    acc.push({
      s: item.s,
      n: item.n,
      dashLength: Math.max(2, rawLen - gap),
      offset: -(prevSum / total) * circumference,
      color: stageRingColor[item.s] || "var(--primary)",
    })
    return acc
  }, [])

  return (
    <div
      className="wo-donut-wrap"
      role="img"
      aria-label={"期末阶段分布：" + stages.map(x => stageNames[x.s] + x.n + "个").join("，")}
    >
      <svg viewBox="0 0 152 152" className="wo-donut-svg" aria-hidden="true">
        <circle
          cx="76"
          cy="76"
          r={radius}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={strokeWidth}
        />
        <g transform="rotate(-90 76 76)">
          {segments.map(seg => (
            <circle
              key={seg.s}
              cx="76"
              cy="76"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={hovered === seg.s ? strokeWidth + 3 : strokeWidth}
              strokeDasharray={`${seg.dashLength} ${circumference}`}
              strokeDashoffset={seg.offset}
              strokeLinecap="butt"
              className="wo-donut-seg"
              style={{ opacity: hovered && hovered !== seg.s ? 0.45 : 1 }}
              onMouseEnter={() => onHover(seg.s)}
              onMouseLeave={() => onHover(null)}
            >
              <title>{`${stageNames[seg.s]} ${seg.n} 个`}</title>
            </circle>
          ))}
        </g>
      </svg>
      <div className="wo-donut-center">
        <strong>{future ? "—" : `${total} 个任务`}</strong>
        <span>未完成总计</span>
      </div>
    </div>
  )
}

export function Overview({ owner }: OverviewProps) {
  const [facts, setFacts] = useState<WorkFacts | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [time, setTime] = useState<TimeSelection>(() => initialSelection(localToday()))
  const [tab, setTab] = useState<Tab>("results")
  const [filter, setFilter] = useState<"stock" | "moved" | null>(null)
  const [drill, setDrill] = useState<Range | null>(null)
  const [detail, setDetail] = useState<DetailRow | null>(null)
  const [showFields, setShowFields] = useState(false)
  const [fields, setFields] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(Object.keys(fieldNames).map(k => [k, true]))
  )
  const [summary, setSummary] = useState<string | null>(null)
  const [copyState, setCopyState] = useState("")
  const [legacy, setLegacy] = useState(false)
  const [inputError, setInputError] = useState("")
  const [hoveredStage, setHoveredStage] = useState<string | null>(null)
  const request = useRef(0)
  const textarea = useRef<HTMLTextAreaElement>(null)

  const refresh = useCallback(async () => {
    const ticket = ++request.current
    setLoading(true)
    setError("")
    try {
      const value = await platformApi<WorkFacts>("/platform/v2/work-overview")
      if (ticket === request.current) setFacts(value)
    } catch (e) {
      if (ticket === request.current) {
        setFacts(null)
        setError((e as Error).message)
      }
    } finally {
      if (ticket === request.current) setLoading(false)
    }
  }, [])

  const invalidate = useCallback(() => {
    request.current++
  }, [])

  useEffect(() => {
    queueMicrotask(() => {
      setFacts(null)
      void refresh()
    })
    return invalidate
  }, [owner, refresh, invalidate])

  // Refresh on returning to the page, and at the next Shanghai day boundary.
  useEffect(() => {
    const update = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    window.addEventListener("focus", update)
    const timer = setInterval(() => {
      if (facts && localToday() !== facts.today) void refresh()
    }, 60000)
    return () => {
      window.removeEventListener("focus", update)
      clearInterval(timer)
    }
  }, [facts, refresh])

  const reset = () => {
    setDetail(null)
    setDrill(null)
    setFilter(null)
    setSummary(null)
    setCopyState("")
    setInputError("")
  }
  const changeTime = (next: TimeSelection) => {
    reset()
    setTime(next)
  }
  const changePeriod = (p: Period) => changeTime(initialSelection(facts?.today || localToday(), p, time.mode))
  const today = facts?.today || localToday()
  const range = selectedRange(time)
  const c = facts ? calculate(facts, range) : null
  const comparing = time.mode === "compare" && time.period !== "custom"
  const ranges = compareRanges(time)
  const inputType = { day: "date", week: "week", month: "month", year: "number", custom: "date" }[time.period]
  const unitLabel = { day: "日期", week: "周", month: "月份", year: "年份", custom: "日期" }[time.period]

  const picker = (key: "anchor" | "spanStart" | "spanEnd" | "compare", value: string, label: string, index?: number) => (
    <label className="wo-pick" key={key + String(index)}>
      {label}
      <Input
        className="wo-date"
        type={inputType}
        aria-label={label}
        value={inputValue(value, time.period)}
        min={inputType === "number" ? 1900 : undefined}
        max={inputType === "number" ? 9998 : undefined}
        onChange={e => {
          const v = fromInput(e.target.value, time.period)
          if (!v) {
            setInputError("请选择完整且有效的周期")
            return
          }
          const next = { ...time }
          if (key === "compare") {
            next.compare = [...time.compare]
            next.compare[index!] = v
            if (compareRanges(next).length !== next.compare.length) {
              setInputError("该周期已在对比中，请选择不同周期")
              return
            }
            if (unitRange(time.compare[index!], time.period).s === time.focus) next.focus = unitRange(v, time.period).s
          } else {
            next[key] = v
          }
          changeTime(next)
        }}
      />
    </label>
  )

  const navigate = (n: number) => {
    const t = { ...time }
    if (t.period === "custom") {
      const len = days(t.start, t.end) + 1
      if (len <= 0) return
      t.start = shift(t.start, n * len)
      t.end = shift(t.end, n * len)
    } else if (t.mode === "span") {
      t.spanStart = moveUnit(t.spanStart, n, t.period)
      t.spanEnd = moveUnit(t.spanEnd, n, t.period)
    } else if (t.mode === "compare") {
      t.compare = t.compare.map(s => moveUnit(s, n, t.period))
      t.focus = unitRange(moveUnit(t.focus, n, t.period), t.period).s
    } else {
      t.anchor = moveUnit(t.anchor, n, t.period)
    }
    changeTime(t)
  }

  const chooseMetric = (metric: string) => {
    setTab(metric === "stock" ? "progress" : metric === "overdue" ? "attention" : metric === "moved" ? "progress" : "results")
    setFilter(metric === "stock" ? "stock" : metric === "moved" ? "moved" : null)
    setDetail(null)
    setDrill(null)
  }

  const activeMetric: MetricKey | null =
    tab === "results"
      ? "results"
      : tab === "attention"
        ? "overdue"
        : tab === "progress" && filter === "stock"
          ? "stock"
          : tab === "progress" && filter === "moved"
            ? "moved"
            : null

  const taskRow = (t: WorkTask): DetailRow => ({ id: t.id, name: t.name, task: t })
  let rows: DetailRow[] = []
  if (c && facts) {
    if (tab === "results")
      rows = c.results.map(p => ({ id: p.id, name: p.name, publication: p, task: facts.tasks.find(t => t.id === p.project) }))
    else if (tab === "production") rows = c.production.map(p => ({ id: p.id, name: p.name, production: p }))
    else
      rows = (
        tab === "attention" ? c.overdue : filter === "stock" ? c.stock : filter === "moved" ? c.moved : orderedUnion(c.moved, c.stock, c.unknown)
      ).map(taskRow)
    if (drill)
      rows = rows.filter(r =>
        r.publication
          ? r.publication.date >= drill.s && r.publication.date <= drill.e
          : r.production
            ? r.production.date >= drill.s && r.production.date <= drill.e
            : r.task && eventsIn(r.task, { s: drill.s, e: drill.e < today ? drill.e : today }).some(h => h.key)
      )
  }

  const cols: DataColumn<DetailRow>[] = [
    {
      id: "name",
      title: tab === "production" ? "作品名称" : "名称",
      hideable: false,
      value: r => r.name,
      cell: r => (
        <div className="wo-name-cell">
          <Button variant="link" className="wo-link h-auto whitespace-normal px-0" onClick={() => setDetail(r)}>
            {r.name}
          </Button>
          {fields.kind && r.task && (
            <span className="wo-kind-pill" data-kind={r.task.kind}>
              {kindName(r.task.kind)}
            </span>
          )}
        </div>
      ),
    },
  ]

  if (tab === "production")
    cols.push(
      { id: "kind", title: "留档类型", cell: r => (r.production?.kind === "wps_final" ? "WPS 终版留档" : "原生 PPT 导出") },
      { id: "pages", title: "页数", value: r => r.production?.pages || 0, cell: r => `${r.production?.pages} 页` },
      { id: "format", title: "文件格式", cell: r => r.production?.filename.split(".").pop()?.toUpperCase() || "—" },
      { id: "date", title: "留档日期", value: r => r.production?.date || "", cell: r => r.production?.date }
    )
  else {
    if (fields.version)
      cols.push({
        id: "version",
        title: "版本",
        cell: r => <span className="wo-ver">{r.publication?.version || (r.task && c ? at(r.task, c.cut).version : "—")}</span>,
      })
    if (tab === "results") {
      if (fields.date)
        cols.push(
          { id: "format", title: "成果形式", cell: r => r.publication?.format },
          { id: "date", title: "发布日期", value: r => r.publication?.date || "", cell: r => <span className="wo-num">{r.publication?.date}</span> }
        )
      cols.push({ id: "task", title: "所属任务", cell: r => r.publication?.taskName })
    } else {
      if (fields.transition)
        cols.push({
          id: "transition",
          title: "期初 → 期末",
          className: "wo-transition",
          cell: r => (
            <>
              <Stage stage={at(r.task!, shift(range.s, -1)).stage} />
              <span className="mx-2 text-muted-foreground">→</span>
              <Stage stage={at(r.task!, c!.cut).stage} />
            </>
          ),
        })
      if (fields.milestone)
        cols.push({
          id: "milestone",
          title: "本期关键变化",
          cell: r => {
            const ev = eventsIn(r.task!, { s: range.s, e: c!.cut })
            return ev.length ? (
              ev.map((e, i) => (
                <div key={e.at + i}>
                  {shortDate(e.date)} {e.label}
                </div>
              ))
            ) : (
              <span className="wo-note">本期无阶段变化</span>
            )
          },
        })
      if (fields.due)
        cols.push({
          id: "due",
          title: "阶段计划",
          cell: r => {
            const s = at(r.task!, c!.cut)
            const over = c!.overdue.some(t => t.id === r.task!.id)
            return (
              <>
                {s.known ? s.due || "未设计划" : "历史待核实"}
                {over && <span className="wo-kind wo-red">逾期 {days(s.due!, c!.cut)} 天</span>}
                {s.stage === "paused" && <span className="wo-kind">已暂停</span>}
              </>
            )
          },
        })
      if (fields.next) cols.push({ id: "next", title: "期末待办", cell: r => nextStep(at(r.task!, c!.cut).stage) })
    }
  }

  const scope = drill
    ? `筛选 ${drill.s} — ${drill.e} 的成果 / 关键变化`
    : tab === "progress"
      ? "含本期有变化的任务及期末未完成任务。"
      : tab === "attention"
        ? "期末逾期任务；暂停任务不计逾期。"
        : tab === "production"
          ? "制作留档与终审正式成果分别统计。"
          : "正式发布的成果版本；下载与重复导出不重复计数。"
  const title =
    tab === "progress"
      ? filter === "stock"
        ? "期末未完成任务"
        : filter === "moved"
          ? "本期推进任务"
          : "任务推进明细"
      : tab === "results"
        ? "本期正式成果"
        : tab === "attention"
          ? "期末待跟进"
          : "企划制作与留档"

  const pausedCount = c ? c.stock.filter(t => at(t, c.cut).stage === "paused").length : 0
  const activeStockCount = c ? Math.max(0, c.stock.length - pausedCount) : 0
  const stats = c
    ? ([
        {
          label: "正式成果",
          n: c.results.length,
          unit: "份",
          sub: `来自 ${new Set(c.results.map(p => p.project)).size} 个任务`,
          key: "results" as MetricKey,
          tone: "primary",
          tag: "已发布",
          icon: <FileText className="size-4" />,
        },
        {
          label: "本期推进任务",
          n: c.moved.length,
          unit: "个",
          sub: "本期发生关键业务变化",
          key: "moved" as MetricKey,
          tone: "progress",
          tag: c.moved.length > 0 ? "活跃推进" : "暂无变化",
          icon: <CheckCircle2 className="size-4" />,
        },
        {
          label: "期末未完成",
          n: c.stock.length,
          unit: "个",
          sub: `含暂停 ${pausedCount} 个`,
          key: "stock" as MetricKey,
          tone: "review",
          tag: `进行中 ${activeStockCount}`,
          icon: <ClipboardList className="size-4" />,
        },
        {
          label: "期末逾期",
          n: c.overdue.length,
          unit: "个",
          sub: "按期末生效的阶段计划计算",
          key: "overdue" as MetricKey,
          tone: "danger",
          tag: c.overdue.length > 0 ? "需关注" : "全部正常",
          icon: <AlertTriangle className="size-4" />,
        },
      ] as const)
    : []

  const buckets = c && facts && c.valid ? chartRanges(time, range).map(b => ({ ...b, data: calculate(facts, b) })) : []
  const max = Math.max(2, ...buckets.flatMap(b => [b.data.results.length, b.data.moved.length]))
  const stages = ["research", "planning", "internal", "final", "paused"].map(s => ({
    s,
    n: c?.stock.filter(t => at(t, c.cut).stage === s).length || 0,
  }))

  const generateSummary = () => {
    if (!c) return
    setSummary(
      `【工作摘要${comparing ? " · 当前对比周期" : ""}】${c.s} — ${c.e}\n统计截至 ${c.cut}（上海时间）\n\n一、正式成果：${c.results.length} 份\n${c.results.map(p => "• " + p.name + " " + p.version + "（" + p.date + " 发布）").join("\n") || "本期暂无"}\n\n二、任务推进：${c.moved.length} 个任务\n${c.moved.map(t => "• " + t.name + "：" + eventsIn(t, { s: c.s, e: c.cut }).filter(h => h.key).map(h => h.label).join("；")).join("\n") || "本期暂无关键变化"}\n\n三、期末未完成：${c.stock.length} 个，逾期 ${c.overdue.length} 个\n${c.stock.map(t => { const s = at(t, c.cut); return "• " + t.name + "：" + stageNames[s.stage] + "；" + nextStep(s.stage) + (c.overdue.includes(t) ? "；逾期 " + days(s.due!, c.cut) + " 天" : "") }).join("\n") || "期末无未完成任务"}\n\n统计范围：${facts!.scope}${c.unknown.length ? "\n另有 " + c.unknown.length + " 个任务缺少可还原历史，未计入期末状态统计。" : ""}${c.future ? "\n所选周期尚未开始。" : ""}`
    )
    setCopyState("摘要已生成，可编辑后复制。")
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary || "")
      setCopyState("已复制工作摘要。")
    } catch {
      textarea.current?.focus()
      textarea.current?.select()
      setCopyState("请按 Ctrl/Cmd+C 复制已选中的摘要。")
    }
  }

  const detailItems: [string, ReactNode][] =
    detail && c
      ? detail.production
        ? [
            ["归属", "企划中心"],
            ["留档类型", detail.production.kind === "wps_final" ? "WPS 终版留档" : "原生 PPT 导出"],
            ["文件", detail.production.filename],
            ["页数", `${detail.production.pages} 页`],
            ["留档日期", detail.production.date],
            ["正式评审", "制作留档不等于终审正式发布"],
          ]
        : detail.task
          ? [
              ["业务类型", kindName(detail.task.kind)],
              ["期末业务版本", at(detail.task, c.cut).version],
              ["期末阶段", <Stage key="end" stage={at(detail.task, c.cut).stage} />],
              ["当前最新阶段", <Stage key="latest" stage={at(detail.task, today).stage} />],
              ["创建日期", detail.task.created],
              ["期末阶段计划", at(detail.task, c.cut).due || "未设计划"],
              ["期末待办", nextStep(at(detail.task, c.cut).stage)],
              ...(detail.publication
                ? ([
                    ["正式成果版本", detail.publication.version],
                    ["正式成果发布日期", detail.publication.date],
                  ] as [string, ReactNode][])
                : []),
            ]
          : []
      : []

  if (legacy)
    return (
      <section className="space-y-4">
        <Button variant="outline" onClick={() => setLegacy(false)}>
          <ChevronLeft />
          返回数据总览
        </Button>
        <DashboardPage />
      </section>
    )

  return (
    <section id="work-overview" className="capability-page" aria-label="数据总览">
      <header className="wo-page-header">
        <div className="wo-page-title-wrap">
          <span className="wo-page-icon" aria-hidden="true">
            <BarChart3 className="size-5" />
          </span>
          <div className="min-w-0">
            <h1>数据总览</h1>
            <p className="wo-sub">回顾工作成果，了解任务推进与期末待办。</p>
          </div>
        </div>
        <div className="wo-header-actions">
          <Button variant="outline" onClick={() => setLegacy(true)}>
            <HistoryIcon />
            迁入历史
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="刷新数据总览"
            disabled={loading}
            onClick={() => {
              reset()
              void refresh()
            }}
          >
            <RefreshCw className={loading ? "animate-spin" : ""} />
          </Button>
          <Button className="wo-brand-cta" disabled={!c?.valid || loading || c.future} onClick={generateSummary}>
            <Copy />
            复制工作摘要
          </Button>
        </div>
      </header>

      <div className="wo-content">
        <div className="wo-control-card">
          <div className="wo-toolbar">
            <SegmentedControl label="统计周期" value={time.period} options={periods} onChange={v => changePeriod(v as Period)} />
            <div className="wo-actions">
              <Button className="wo-btn" variant="outline" aria-label="上一期" onClick={() => navigate(-1)}>
                <ChevronLeft />
              </Button>
              <span className="wo-range">
                {comparing ? "当前查看：" : ""}
                {range.s} — {range.e}
              </span>
              <Button className="wo-btn" variant="outline" aria-label="下一期" onClick={() => navigate(1)}>
                <ChevronRight />
              </Button>
              <Button
                className="wo-btn wo-btn-soft"
                variant="outline"
                onClick={() => changeTime(initialSelection(today, time.period, time.mode))}
              >
                回到本期
              </Button>
            </div>
          </div>

          <div className="wo-control-divider" />

          {time.period === "custom" ? (
            <div className="wo-control-bottom">
              <div className="wo-actions">
                <label className="wo-pick">
                  开始
                  <Input
                    className="wo-date"
                    aria-label="开始日期"
                    type="date"
                    value={time.start}
                    onChange={e => {
                      const v = fromInput(e.target.value, "day")
                      if (v) changeTime({ ...time, start: v })
                      else setInputError("请选择完整且有效的日期")
                    }}
                  />
                </label>
                <label className="wo-pick">
                  结束
                  <Input
                    className="wo-date"
                    aria-label="结束日期"
                    type="date"
                    value={time.end}
                    onChange={e => {
                      const v = fromInput(e.target.value, "day")
                      if (v) changeTime({ ...time, end: v })
                      else setInputError("请选择完整且有效的日期")
                    }}
                  />
                </label>
              </div>
              <div className="wo-status-meta">
                <span className="wo-live-dot" aria-hidden="true" />
                <span className="wo-note">
                  {loading
                    ? "正在更新工作数据…"
                    : c?.future
                      ? "所选周期尚未开始"
                      : c?.valid
                        ? `统计截至 ${c.cut}${c.e > today ? " · 本期尚未结束" : " · 期末状态"}`
                        : "请选择有效日期范围"}
                </span>
                <span className="wo-note">· 我的工作 · Asia/Shanghai</span>
              </div>
            </div>
          ) : (
            <div className="wo-time-picker" aria-label="灵活时间选择">
              <div className="wo-mode-row">
                <div className="wo-mode-left">
                  <SegmentedControl
                    label="时间查看方式"
                    value={time.mode}
                    options={modes}
                    onChange={v => changeTime({ ...time, mode: v as ViewMode })}
                  />
                  <div className="wo-picks">
                    {time.mode === "single" ? (
                      picker("anchor", time.anchor, "选择" + unitLabel)
                    ) : time.mode === "span" ? (
                      <>
                        {picker("spanStart", time.spanStart, "起始" + unitLabel)}
                        <span className="wo-note">至</span>
                        {picker("spanEnd", time.spanEnd, "结束" + unitLabel)}
                        <Button
                          variant="outline"
                          className="wo-btn"
                          onClick={() => changeTime(initialSelection(today, time.period, "span"))}
                        >
                          {time.period === "day"
                            ? "近 7 天"
                            : time.period === "week"
                              ? "近 4 周"
                              : time.period === "month"
                                ? "近 3 月"
                                : "近 3 年"}
                        </Button>
                      </>
                    ) : (
                      <>
                        {time.compare.map((v, i) => (
                          <div className="wo-actions" key={i}>
                            {picker("compare", v, "对比周期 " + (i + 1), i)}
                            {time.compare.length > 2 && (
                              <Button
                                variant="outline"
                                className="wo-btn"
                                aria-label={"移除对比周期 " + (i + 1)}
                                onClick={() => changeTime({ ...time, compare: time.compare.filter((_, j) => i !== j) })}
                              >
                                <X />
                              </Button>
                            )}
                          </div>
                        ))}
                        <Button
                          className="wo-btn"
                          variant="outline"
                          disabled={time.compare.length >= 4}
                          onClick={() => {
                            let next = moveUnit(ranges[0].s, -1, time.period)
                            for (let attempt = 0; ranges.some(r => r.s === next) && attempt < 6; attempt++)
                              next = moveUnit(next, -1, time.period)
                            if (ranges.some(r => r.s === next)) return
                            changeTime({ ...time, compare: [...time.compare, next] })
                          }}
                        >
                          ＋ 添加周期
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <div className="wo-status-meta">
                  <span className="wo-live-dot" aria-hidden="true" />
                  <span className="wo-note">
                    {loading
                      ? "正在更新工作数据…"
                      : c?.future
                        ? "所选周期尚未开始"
                        : c?.valid
                          ? `统计截至 ${c.cut}${c.e > today ? " · 本期尚未结束" : " · 期末状态"}`
                          : "请选择有效日期范围"}
                  </span>
                  <span className="wo-note">· 我的工作 · Asia/Shanghai</span>
                </div>
              </div>
              <span className="wo-caption">
                {time.mode === "compare"
                  ? "可选不连续周期 · 每期独立统计，不相加"
                  : time.mode === "span"
                    ? "连续区间，按所选粒度查看趋势"
                    : `直接选择任意${unitLabel}，也可逐期翻页`}
              </span>
            </div>
          )}
        </div>

        {(inputError || (c && !c.valid)) && (
          <p className="wo-red wo-note" role="alert">
            {inputError || "结束周期不得早于起始周期。"}
          </p>
        )}

        {error && (
          <div className="wo-error" role="alert">
            <span>{error}</span>
            <Button variant="link" onClick={() => void refresh()}>
              重试
            </Button>
          </div>
        )}

        {c?.valid && (
          <div aria-busy={loading} className="contents">
            {comparing ? (
              <section id="wo-comparison" className="wo-panel wo-lists" aria-label="独立周期数据对比">
                <div className="wo-list-head">
                  <h2>周期数据对比</h2>
                  <p className="wo-sub">选择某一列，查看该期阶段分布与工作明细；未结束周期显示已发生数据。</p>
                </div>
                <div className="wo-tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>统计指标</th>
                        {ranges.map(r => (
                          <th key={r.s} className={r.s === c.s ? "wo-active-col" : ""}>
                            <Button
                              variant="outline"
                              className="wo-btn wo-period-label"
                              aria-pressed={r.s === c.s}
                              onClick={() => changeTime({ ...time, focus: r.s })}
                            >
                              {periodLabel(r, time.period)}
                              {r.s === c.s ? " · 查看中" : ""}
                            </Button>
                            <p className="wo-sub">{r.s > today ? "尚未开始" : r.e > today ? "截至 " + shortDate(today) : "完整周期"}</p>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          ["正式成果 / 份", "results"],
                          ["推进任务 / 个", "moved"],
                          ["期末未完成 / 个", "stock"],
                          ["期末逾期 / 个", "overdue"],
                        ] as const
                      ).map(([name, key]) => (
                        <tr key={key}>
                          <td>{name}</td>
                          {ranges.map(r => {
                            const v = calculate(facts!, r)
                            return (
                              <td key={r.s} className={r.s === c.s ? "wo-active-col" : ""}>
                                <button
                                  className="wo-link"
                                  aria-label={`${periodLabel(r, time.period)} ${name}`}
                                  onClick={() => {
                                    changeTime({ ...time, focus: r.s })
                                    chooseMetric(key)
                                  }}
                                >
                                  {v.future ? "—" : v[key].length}
                                </button>
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              <div className="wo-stats" aria-label="工作统计">
                {stats.map(item => (
                  <button
                    key={item.key}
                    type="button"
                    className={"wo-stat" + (activeMetric === item.key ? " is-active" : "")}
                    data-tone={item.tone}
                    aria-label={"查看" + item.label}
                    onClick={() => chooseMetric(item.key)}
                  >
                    <div className="wo-stat-top">
                      <span className="wo-stat-label">{item.label}</span>
                      <span className="wo-stat-icon" data-tone={item.tone} aria-hidden="true">
                        {item.icon}
                      </span>
                    </div>
                    <div className={"wo-number" + (item.key === "overdue" && !c.future && item.n > 0 ? " is-danger" : "")}>
                      {c.future ? "—" : item.n}
                      <span>{item.unit}</span>
                    </div>
                    <div className="wo-stat-foot">
                      <small>{item.sub}</small>
                      <span className="wo-stat-tag" data-tone={item.tone}>
                        {item.tag}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {!!c.unknown.length && (
              <p className="wo-note" role="status">
                另有 {c.unknown.length} 个任务历史待核实，未计入期末状态；可在任务推进明细查看。
              </p>
            )}

            <div className="wo-grid">
              <section className="wo-panel">
                <div className="wo-flex">
                  <div>
                    <h2>成果与推进趋势</h2>
                    <p className="wo-sub">
                      {comparing
                        ? "独立周期比较 · 点击柱组查看该期明细"
                        : time.mode === "span"
                          ? "连续多期趋势 · 长区间自动合并展示，点击柱组筛选明细"
                          : "按时间段查看 · 点击柱组筛选下方明细"}
                    </p>
                  </div>
                  <div className="wo-legend">
                    <span>
                      <b className="wo-dot" />
                      正式成果 / 份
                    </span>
                    <span>
                      <b className="wo-dot light" />
                      推进任务 / 个
                    </span>
                  </div>
                </div>
                <div className={"wo-chart " + (buckets.length > 7 ? "wo-dense" : "")} aria-label="所选周期的正式成果与推进任务柱状图">
                  <div className="wo-y">
                    <span>{max}</span>
                    <span>{Math.round(max / 2)}</span>
                    <span>0</span>
                  </div>
                  {buckets.map(b => (
                    <button
                      key={b.s}
                      type="button"
                      className="wo-bucket"
                      aria-pressed={comparing ? c.s === b.s : drill?.s === b.s}
                      disabled={b.data.future}
                      aria-label={`${b.s}至${b.e}：${b.data.future ? "尚未开始" : `成果${b.data.results.length}份，推进${b.data.moved.length}个任务`}`}
                      onClick={() => {
                        setDetail(null)
                        if (comparing) changeTime({ ...time, focus: b.s })
                        else setDrill(drill?.s === b.s ? null : { s: b.s, e: b.e })
                      }}
                    >
                      {b.data.future ? (
                        <div className="wo-future">未到</div>
                      ) : (
                        <div className="wo-bars">
                          {[b.data.results.length, b.data.moved.length].map((n, i) => (
                            <div key={i} className={"wo-bar" + (i ? " light" : "")} style={{ height: (n / max) * 144 }}>
                              {n > 0 && <span>{n}</span>}
                            </div>
                          ))}
                        </div>
                      )}
                      <span className="wo-tick">{b.label}</span>
                    </button>
                  ))}
                </div>
                <p className="wo-sub wo-chart-foot">各时段任务分别去重，跨时段数量不可直接相加。</p>
              </section>

              <section className="wo-panel wo-donut-panel">
                <div className="wo-flex">
                  <div>
                    <h2>期末未完成分布</h2>
                    <p className="wo-sub">按期末所在阶段 · 暂停单独列出</p>
                  </div>
                  <span className="wo-count-pill">{c.future ? "—" : `${c.stock.length} 个任务`}</span>
                </div>
                <div className="wo-donut-layout">
                  <StageDonut
                    stages={stages}
                    total={c.stock.length}
                    future={c.future}
                    hovered={hoveredStage}
                    onHover={setHoveredStage}
                  />
                  <div className="wo-stage-list">
                    {stages.map(x => (
                      <div
                        className={"wo-stage-row" + (hoveredStage === x.s ? " is-hovered" : "")}
                        key={x.s}
                        onMouseEnter={() => setHoveredStage(x.s)}
                        onMouseLeave={() => setHoveredStage(null)}
                      >
                        <Stage stage={x.s} />
                        <b>{c.future ? "—" : x.n}</b>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>

            <section className="wo-panel wo-lists" aria-label="成果与任务明细">
              <div className="wo-list-head wo-flex">
                <div>
                  <h2>{title}</h2>
                  <p className="wo-sub">{scope}</p>
                  {(drill || filter) && (
                    <Button
                      variant="link"
                      className="px-0"
                      onClick={() => {
                        setDrill(null)
                        setFilter(null)
                      }}
                    >
                      清除明细筛选
                    </Button>
                  )}
                </div>
                <Button className="wo-btn" variant="outline" aria-expanded={showFields} onClick={() => setShowFields(!showFields)}>
                  <SlidersHorizontal />
                  显示字段
                </Button>
              </div>

              {showFields && (
                <div className="wo-fields">
                  {tab === "production" ? (
                    <span className="wo-note">作品名称、留档类型、页数、文件格式、留档日期。</span>
                  ) : (
                    <>
                      <span className="wo-note">名称固定显示</span>
                      <div>
                        {(tab === "results" ? ["version", "kind", "date"] : ["version", "kind", "transition", "milestone", "due", "next"]).map(
                          k => (
                            <label key={k}>
                              <Checkbox checked={fields[k]} onCheckedChange={v => setFields({ ...fields, [k]: v === true })} />
                              {fieldNames[k]}
                            </label>
                          )
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              <Tabs
                value={tab}
                onValueChange={v => {
                  setTab(v as Tab)
                  setFilter(null)
                  setDetail(null)
                }}
              >
                <TabsList className="wo-tabs" aria-label="工作明细分类">
                  {tabs.map(t => (
                    <TabsTrigger value={t.value} key={t.value}>
                      {t.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {tabs.map(t => (
                  <TabsContent key={t.value} value={t.value} className="mt-0">
                    <div className="wo-data-table">
                      <DataTable
                        selectable={false}
                        showColumnControl={false}
                        variant="library"
                        rows={rows}
                        columns={cols}
                        rowId={r => r.id}
                        rowLabel={r => r.name}
                        label={title}
                        filterKey={JSON.stringify([range, tab, filter, drill])}
                        minWidth={650}
                        empty={c.future ? "所选周期尚未开始。" : "所选范围内没有对应记录。"}
                      />
                    </div>
                  </TabsContent>
                ))}
              </Tabs>

              <div className="wo-bottom">
                <span>
                  共 {rows.length} {tab === "results" ? "份成果" : tab === "production" ? "条制作留档" : "个任务"}
                </span>
                <span>成果、推进、期末存量分别统计</span>
              </div>

              {detail && (
                <div className="wo-detail">
                  <div className="wo-flex">
                    <h3>{detail.name}</h3>
                    <Button className="wo-btn" variant="outline" onClick={() => setDetail(null)}>
                      收起详情
                    </Button>
                  </div>
                  <dl className="wo-detail-grid">
                    {detailItems.map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <h3>本期关键记录</h3>
                  {detail.task
                    ? eventsIn(detail.task, { s: c.s, e: c.cut }).map((e, i) => (
                        <div className="wo-event" key={e.at + i}>
                          <time>{shortDate(e.date)}</time>
                          {e.label}
                        </div>
                      ))
                    : detail.production && (
                        <div className="wo-event">
                          <time>{detail.production.date}</time>
                          {detail.production.kind === "wps_final" ? "上传 WPS 终版留档" : "导出原生 PPT"}
                        </div>
                      )}
                  {detail.task && !eventsIn(detail.task, { s: c.s, e: c.cut }).length && (
                    <p className="wo-note">本期没有阶段事件</p>
                  )}
                  <div className="wo-detail-links">
                    <Button
                      variant="link"
                      className="px-0"
                      onClick={() => {
                        location.hash = detail.production ? "planning/center/" + detail.production.project : "planning/tasks/" + detail.task!.flow
                      }}
                    >
                      打开{detail.production ? "企划作品" : "任务详情"}
                    </Button>
                    {detail.publication && (
                      <Button
                        variant="link"
                        onClick={() => {
                          location.hash = "planning/reviews/" + detail.publication!.review
                        }}
                      >
                        查看正式成果与评审
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {summary !== null && (
                <div className="wo-summary">
                  <div className="wo-flex">
                    <h3>工作摘要预览</h3>
                    <Button variant="outline" className="wo-btn" onClick={() => setSummary(null)}>
                      收起
                    </Button>
                  </div>
                  <textarea
                    ref={textarea}
                    aria-label="可编辑的工作摘要"
                    value={summary}
                    onChange={e => {
                      setSummary(e.target.value)
                      setCopyState("摘要已编辑，可复制。")
                    }}
                  />
                  <div className="wo-flex wo-summary-foot">
                    <span className="wo-note" aria-live="polite">
                      {copyState}
                    </span>
                    <Button className="wo-btn" onClick={() => void copy()}>
                      复制摘要
                    </Button>
                  </div>
                </div>
              )}
            </section>

            <div className="wo-banner">
              <Info />
              <div>
                {facts!.scope}
                <br />
                {facts!.limitations.join(" ")}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
