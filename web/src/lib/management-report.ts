export type ReportDataset = "weekly" | "monthly" | "others"

export type ReportTemplateInfo = {
  content: string
  customized: boolean
  updatedAt: string
  updatedBy: string
}

export type ReportTemplates = Record<ReportDataset, ReportTemplateInfo>

const weeklyTemplate = `
<h2>产品调研企划</h2>
<h3>产品调研</h3>
<p><strong>已完成：</strong></p>
<p><strong>重点调研总结分析：</strong></p>
<p><strong>进行中：</strong></p>
<p><strong>重点调研跟进分析：</strong></p>
<h3>产品企划及其他</h3>
<p><strong>已完成：</strong></p>
<p><strong>重点企划总结分析：</strong></p>
<p><strong>进行中：</strong></p>
<p><strong>重点企划跟进分析：</strong></p>
<p><strong>已立项企划：</strong></p>
<h2>本周总结</h2>
<h2>这周阮总评审纪要</h2>
<h2>产品体验</h2>
<h2>产品设计</h2>
<ul>
<li><p>产品设计：</p></li>
<li><p>开发跟进：</p></li>
<li><p>测试跟进：</p></li>
<li><p>发布跟进：</p></li>
</ul>
<h3>重点项目设计总结分析</h3>
<h3>产品特做跟进分析</h3>
<h2>UI视觉设计</h2>
<h3>设计总结</h3>
<h3>项目UI设计创新点与优化</h3>
<h2>行业资讯关注（AI科技）</h2>
<h2>专家/客户/用户/集成商共创</h2>
<p><strong>主题：</strong></p>
<p><strong>总结分析：</strong></p>
<h2>其他相关事务</h2>
`.trim()

const monthlyTemplate = `
<h2>调研企划</h2>
<h3>产品调研</h3>
<p><strong>已完成：</strong></p>
<p><strong>核心总结：</strong></p>
<h3>产品企划</h3>
<p><strong>已完成：</strong></p>
<p><strong>核心总结：</strong></p>
<p><strong>已立项企划：</strong></p>
<h2>产品设计</h2>
<ul>
<li><p>产品设计：</p></li>
<li><p>开发跟进：</p></li>
<li><p>测试跟进：</p></li>
<li><p>发布跟进：</p></li>
</ul>
<p><strong>核心总结：</strong></p>
<h3>产品特做跟进分析</h3>
<h2>UI视觉设计</h2>
<h3>设计总结</h3>
<h3>项目UI设计创新点与优化</h3>
<h2>产品体验</h2>
<ul>
<li><p>发布体验：</p></li>
<li><p>原型体验：</p></li>
<li><p>可用性测试：</p></li>
<li><p>其他（自主）体验：</p></li>
<li><p>优化建议数：</p></li>
<li><p>采纳率：</p></li>
</ul>
<p><strong>核心总结：</strong></p>
<h2>专家/客户/用户/集成商共创</h2>
<p><strong>主题：</strong></p>
<p><strong>总结分析：</strong></p>
<h2>创新/智能体</h2>
<h2>出差/管理/其他</h2>
`.trim()

export const REPORT_TEMPLATES: Record<ReportDataset, string> = {
  weekly: weeklyTemplate,
  monthly: monthlyTemplate,
  others: weeklyTemplate,
}

const pad = (value: number) => String(value).padStart(2, "0")
const dateText = (value: Date) => `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`

export function weekPeriod(label: string) {
  const match = /(\d{4})\D{0,3}(\d{1,2})\s*周/.exec(label)
  if (!match) return ""
  const year = Number(match[1]), week = Number(match[2])
  if (week < 1 || week > 53) return ""
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const start = new Date(jan4)
  start.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (week - 1) * 7)
  const end = new Date(start)
  end.setUTCDate(start.getUTCDate() + 6)
  const text = (value: Date) => `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`
  return `${text(start)} ~ ${text(end)}`
}

function isoWeek(value: Date) {
  const date = new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  return { year: date.getUTCFullYear(), week: Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7) }
}

function weekRange(value: Date) {
  const start = new Date(value)
  start.setDate(value.getDate() - (value.getDay() || 7) + 1)
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return `${dateText(start)} ~ ${dateText(end)}`
}

export function reportDefaults(dataset: ReportDataset, today = new Date(),
  template = REPORT_TEMPLATES[dataset]) {
  const submitted = dateText(today)
  if (dataset === "monthly") {
    const month = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`
    return { month, title: `企划设计BG-${month}月份简报`, content: template, submitted }
  }
  const { year, week } = isoWeek(today)
  const label = `${year}-${week}周`
  const title = dataset === "others" ? `${label}其他工作汇报-企划设计BG` : `${label}工作汇报-企划设计BG`
  return { week: label, period: weekRange(today), title, content: template, submitted }
}

export function reportTitle(dataset: ReportDataset, row: Record<string, unknown>) {
  const explicit = String(row.title ?? "").trim()
  if (explicit) return explicit
  if (dataset === "monthly") {
    const month = String(row.month ?? "").trim()
    return month ? `企划设计BG-${month}月份简报` : "未命名月报"
  }
  const week = String(row.week ?? "").trim()
  if (dataset === "others") return week ? `${week}其他工作汇报-企划设计BG` : "未命名其他汇报"
  return week ? `${week}工作汇报-企划设计BG` : "未命名周报"
}

export function reportPlainText(value: unknown) {
  const text = String(value ?? "")
  if (!/[<][a-zA-Z/]/.test(text)) return text
  if (typeof DOMParser === "undefined") return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
  return (new DOMParser().parseFromString(text, "text/html").body.textContent || "").replace(/\s+/g, " ").trim()
}

export const REPORT_PAGE_CSS = `
.report-page{--spacing:.25rem;color-scheme:light;--rule:color-mix(in srgb,CanvasText 15%,Canvas);--shade:color-mix(in srgb,CanvasText 4%,Canvas);box-sizing:border-box;width:794px;max-width:100%;min-height:1123px;margin:0 auto;padding:calc(var(--spacing) * 16) calc(var(--spacing) * 18);background:Canvas;color:CanvasText;font-family:var(--font-sans);font-size:15px;line-height:1.9;overflow-wrap:anywhere}
.report-page *{box-sizing:border-box}
.report-page h1{margin:0 0 calc(var(--spacing) * 6.5);text-align:center;font-size:30px;font-weight:700;line-height:1.45}
.report-page h2{margin:calc(var(--spacing) * 7.5) 0 calc(var(--spacing) * 3);padding-bottom:calc(var(--spacing) * 1.5);border-bottom:1px solid var(--rule);font-size:22px;font-weight:700;line-height:1.5}
.report-page h3{margin:calc(var(--spacing) * 5) 0 calc(var(--spacing) * 2);font-size:17px;font-weight:700;line-height:1.6}
.report-page h4{margin:calc(var(--spacing) * 4) 0 calc(var(--spacing) * 1.5);font-size:15px;font-weight:700;line-height:1.6}
.report-page p{margin:calc(var(--spacing) * 1.5) 0;text-align:justify}
.report-page ul,.report-page ol{margin:calc(var(--spacing) * 1.5) 0;padding-left:calc(var(--spacing) * 7.5)}
.report-page ul{list-style:disc}
.report-page ol{list-style:decimal}
.report-page li{margin:calc(var(--spacing) * 1) 0;padding-left:calc(var(--spacing) * 0.5)}
.report-page li>p{margin:0}
.report-page strong{font-weight:700}
.report-page em{font-style:italic}
.report-page u{text-decoration:underline}
.report-page s{text-decoration:line-through}
.report-page blockquote{margin:calc(var(--spacing) * 2.5) 0;padding:calc(var(--spacing) * 1) calc(var(--spacing) * 4);border-left:3px solid var(--rule);color:color-mix(in srgb,CanvasText 75%,Canvas)}
.report-page a{color:LinkText;text-decoration:underline}
.report-page hr{margin:calc(var(--spacing) * 5) 0;border:0;border-top:1px solid var(--rule)}
.report-page code{font-family:var(--font-mono,monospace);font-size:.92em;background:var(--shade);padding:calc(var(--spacing) * 0.25) calc(var(--spacing) * 1);border-radius:3px}
.report-page pre{margin:calc(var(--spacing) * 2.5) 0;padding:calc(var(--spacing) * 3);background:var(--shade);border-radius:6px;white-space:pre-wrap}
.report-page .tiptap{outline:none;min-height:760px}
.report-page .tiptap p.is-editor-empty:first-child::before{content:attr(data-placeholder);color:GrayText;float:left;height:0;pointer-events:none}
`.trim()
