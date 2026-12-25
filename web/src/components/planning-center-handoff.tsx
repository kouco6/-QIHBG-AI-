import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ClipboardList, Lock, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Badge } from '@capability-ui/badge'
import { BusyLabel } from '@capability-ui/loading-indicator'
import { Checkbox } from '@capability-ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { Input } from '@capability-ui/input'
import { Select } from '@capability-ui/select'
import { Textarea } from '@capability-ui/textarea'
import { actionToast } from '@capability-ui/action-toast'
import { platformApi } from '@/lib/platform-api'
import {
  PLANNING_CENTER_API,
  pcPost,
  type PcHandoffHeader,
  type PcHandoffItem,
  type PcHandoffView,
} from '@/lib/planning-center'
import './planning-center-handoff.css'

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'
type HeaderKey = keyof PcHandoffHeader

type DraftItem = {
  id?: string
  product_name: string
  requirement_category: string
  module: string
  function_param: string
  description: string
  priority: string
  remark: string
  requirement_sea: string
  dimensionId: string
  deviated: boolean
  costBand: string
  editable: boolean
  status?: string
  statusLabel?: string
  version?: number
  pndRequirementId?: string
  receiver?: string
  receiptAt?: string
  rejectReason?: string
  splitProgress?: string
  pushCount?: number
}

const HEADER_FIELDS: { key: HeaderKey; label: string }[] = [
  { key: 'project_name', label: '项目名称' },
  { key: 'department', label: '所属部门' },
  { key: 'version', label: '版本' },
  { key: 'acceptance_date', label: '验收日期' },
  { key: 'planner', label: '企划人员' },
  { key: 'project_manager', label: '项目经理' },
]

const ITEM_COLUMNS: { key: 'product_name' | 'requirement_category' | 'module' | 'function_param' | 'description' | 'priority' | 'remark' | 'requirement_sea'; label: string }[] = [
  { key: 'product_name', label: '产品名称' },
  { key: 'requirement_category', label: '需求分类' },
  { key: 'module', label: '模块' },
  { key: 'function_param', label: '功能/参数' },
  { key: 'description', label: '需求描述' },
  { key: 'priority', label: '优先级' },
  { key: 'remark', label: '备注' },
  { key: 'requirement_sea', label: '关联需求海洋' },
]

const PRIORITY_OPTIONS = [
  { value: 'A', label: 'A · 基本功能' },
  { value: 'B', label: 'B · 投标功能' },
  { value: 'C', label: 'C · 可选功能' },
]

const DIMENSIONS = [
  ['DIM-01', '产品线齐全'],
  ['DIM-02', '行业应用场景'],
  ['DIM-03', '证书资质全'],
  ['DIM-04', '技术先进'],
  ['DIM-05', '功能强'],
  ['DIM-06', '性能稳'],
  ['DIM-07', 'AI 智慧力'],
  ['DIM-08', '成本优势（市售价）'],
  ['DIM-09', '控标能力强'],
  ['DIM-10', '应标能力强'],
  ['DIM-11', '外观高档大气'],
  ['DIM-12', '体验感好'],
] as const

const DIMENSION_OPTIONS = [
  { value: '', label: '未关联竞争力维度' },
  ...DIMENSIONS.map(([id, name]) => ({ value: id, label: `${id} · ${name}` })),
]

const COST_BAND_OPTIONS = [
  { value: '', label: '未填写市售价等级' },
  { value: '显著优势', label: '显著优势' },
  { value: '优势', label: '优势' },
  { value: '持平', label: '持平' },
  { value: '劣势', label: '劣势' },
]

const ACTION_LABELS: Record<string, string> = {
  accept: '接收',
  reject: '退回',
  progress: '更新拆解进度',
}

const COST_HINT = /成本|售价|价格|报价|毛利|定价|BOM|采购价|底价|折扣/i

const inputCls = 'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'

function formatTime(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function formatPercent(value?: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) return '0.0%'
  return `${(value * 100).toFixed(1)}%`
}

function statusTone(status?: string): Tone {
  if (status === 'done' || status === 'accepted') return 'success'
  if (status === 'splitting' || status === 'partial') return 'info'
  if (status === 'pending' || status === 'empty') return 'warning'
  if (status === 'rejected' || status === 'returned' || status === 'invalid') return 'danger'
  return 'neutral'
}

function priorityTone(priority?: string): Tone {
  if (priority === 'A') return 'danger'
  if (priority === 'B') return 'warning'
  return 'neutral'
}

function ToneChip({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const color = {
    neutral: 'var(--status-neutral-fg)',
    success: 'var(--status-success-fg)',
    warning: 'var(--status-warning-fg)',
    danger: 'var(--status-danger-fg)',
    info: 'var(--status-info-fg)',
  }[tone]
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium" style={{ color }}>
      {children}
    </span>
  )
}

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 truncate text-xs font-medium text-foreground" title={typeof children === 'string' ? children : undefined}>
        {children}
      </p>
    </div>
  )
}

function toDraft(item: PcHandoffItem): DraftItem {
  return {
    id: item.id,
    product_name: item.product_name,
    requirement_category: item.requirement_category,
    module: item.module,
    function_param: item.function_param,
    description: item.description,
    priority: item.priority,
    remark: item.remark,
    requirement_sea: item.requirement_sea,
    dimensionId: item.dimensionId,
    deviated: item.deviated,
    costBand: item.costBand,
    editable: item.editable,
    status: item.status,
    statusLabel: item.statusLabel,
    version: item.version,
    pndRequirementId: item.pndRequirementId,
    receiver: item.receiver,
    receiptAt: item.receiptAt,
    rejectReason: item.rejectReason,
    splitProgress: item.splitProgress,
    pushCount: item.pushCount,
  }
}

function blankDraft(): DraftItem {
  return {
    product_name: '',
    requirement_category: '产品需求',
    module: '',
    function_param: '',
    description: '',
    priority: 'A',
    remark: '',
    requirement_sea: '',
    dimensionId: '',
    deviated: false,
    costBand: '',
    editable: true,
  }
}

function isCostItem(item: DraftItem) {
  if (item.dimensionId === 'DIM-08') return true
  return COST_HINT.test(`${item.product_name} ${item.requirement_category} ${item.module} ${item.function_param} ${item.description} ${item.remark}`)
}

export function PlanningCenterHandoff({
  projectId,
  projectName,
  onClose,
  onChanged,
}: {
  projectId: string
  projectName: string
  onClose: () => void
  onChanged?: () => void | Promise<void>
}) {
  const [view, setView] = useState<PcHandoffView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    void platformApi<PcHandoffView>(`${PLANNING_CENTER_API}/projects/${projectId}/handoff`)
      .then(next => {
        if (active) {
          setView(next)
          setError('')
        }
      })
      .catch(e => {
        if (active) setError((e as Error).message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [editing, onClose])

  const pkg = view && view.available ? view.package : null
  const items = view && view.available ? view.items : []
  const receipts = view && view.available ? view.receipts : []

  const counts = useMemo(() => {
    const out: Record<string, number> = { pending: 0, accepted: 0, splitting: 0, done: 0, rejected: 0, total: items.length }
    for (const item of items) {
      out[item.status] = (out[item.status] || 0) + 1
    }
    return out
  }, [items])

  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleRepush = () => run(async () => {
    const next = await pcPost<PcHandoffView>(`/projects/${projectId}/handoff/repush`, {})
    setView(next)
    setFeedback('已重新推送待承接项；已接收、拆解中与已完成的交接项保持不变。')
    actionToast.success('已重新推送待承接项')
    await onChanged?.()
  })

  const handleSaved = async (next: PcHandoffView) => {
    setView(next)
    setEditing(false)
    setFeedback('交接包已保存。')
    actionToast.success('交接包已保存')
    await onChanged?.()
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-background" role="dialog" aria-modal="true" aria-label="需求交接">
      <div className="mx-auto flex min-h-full max-w-6xl flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ClipboardList className="size-5 shrink-0 text-primary" />
              <h2 className="text-lg font-semibold text-foreground">需求交接</h2>
              {pkg ? (
                <ToneChip tone={pkg.invalid ? 'danger' : 'success'}>
                  {pkg.invalid ? pkg.statusLabel : '终审通过并立项'}
                </ToneChip>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {projectName}{pkg ? ` · 终版 ${pkg.version} · 交接包 v1 · 字段与验收规则沿用《项目企划验收功能确认表》` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pkg && !pkg.invalid ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs font-medium"
                disabled={busy || (pkg.counts.pending || 0) === 0}
                onClick={() => void handleRepush()}
              >
                <RefreshCw className="size-3.5" />
                重新推送待承接项
              </Button>
            ) : null}
            {pkg && !pkg.invalid ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs font-medium"
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-3.5" />
                编辑交接项
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs font-medium" onClick={onClose}>
              <X className="size-3.5" />
              关闭
            </Button>
          </div>
        </div>

        {feedback ? (
          <p role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs" style={{ color: 'var(--status-success-fg)' }}>
            {feedback}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        {loading ? (
          <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">正在读取交接包…</div>
        ) : !view ? (
          <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
            交接包读取失败，请关闭后重试。
          </div>
        ) : !view.available ? (
          <div className="flex items-start gap-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            <Lock className="mt-0.5 size-4 shrink-0 text-foreground" />
            <div>
              <p className="font-medium text-foreground">尚未生成需求交接包</p>
              <p className="mt-1 text-xs leading-relaxed">{view.reason}</p>
            </div>
          </div>
        ) : (
          <>
            {pkg!.invalid ? (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <Lock className="mt-0.5 size-3.5 shrink-0" />
                <span>交接包已失效：{pkg!.invalidReason || '正式成果已失效。'} 失效交接包不可保存、推送或接收回执。</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-5">
              <MetaItem label="终审单">{pkg!.reviewNo}</MetaItem>
              <MetaItem label="通过时间">{formatTime(pkg!.approvedAt)}</MetaItem>
              <MetaItem label="通过后处置">{pkg!.dispositionLabel}</MetaItem>
              <MetaItem label="终版标识">
                <span className="font-mono">{pkg!.finalHashShort}</span>
              </MetaItem>
              <MetaItem label="产品类型">
                {pkg!.productType === 'system' ? '系统/方案' : pkg!.productType === 'single' ? '单品/产品线' : pkg!.productType || '—'}
              </MetaItem>
            </div>

            <section className="rounded-xl border border-border bg-card p-4" aria-label="项目企划验收功能确认表">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-foreground">项目企划验收功能确认表</h3>
                  <Badge variant="secondary" className="font-mono">{pkg!.formNo}</Badge>
                </div>
                <span className="text-xs text-muted-foreground">QIHBG 交接包 · v1</span>
              </div>

              <div className="ph-form-meta mt-3">
                {HEADER_FIELDS.map(field => (
                  <div key={field.key} className="ph-form-cell flex flex-col gap-1 p-2.5">
                    <span className="text-xs text-muted-foreground">{field.label}</span>
                    <span className="break-words text-xs font-medium text-foreground">{pkg!.header[field.key] || '—'}</span>
                  </div>
                ))}
              </div>

              <div className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                <p className="font-medium text-foreground">验收说明</p>
                <p className="mt-1">
                  优先级：A 基本功能；B 投标功能；C 可选功能。综合功能偏离度不允许超过 10%；A 级功能有一项偏离即不予通过；B 级偏离超过 30% 不予通过；C 级偏离超过 50% 不予通过。
                </p>
                <p className="mt-1">偏离度 = A 级偏离占比 × 70% + B 级偏离占比 × 20% + C 级偏离占比 × 10%。</p>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <ToneChip tone={pkg!.deviation.passed ? 'success' : 'danger'}>
                  {pkg!.deviation.passed ? '验收偏离度通过' : '验收偏离度未通过'}
                </ToneChip>
                <span className="text-muted-foreground">综合偏离度 {formatPercent(pkg!.deviation.overall)}</span>
                <span className="text-muted-foreground">A 级 {formatPercent(pkg!.deviation.rates.A)}</span>
                <span className="text-muted-foreground">B 级 {formatPercent(pkg!.deviation.rates.B)}</span>
                <span className="text-muted-foreground">C 级 {formatPercent(pkg!.deviation.rates.C)}</span>
              </div>
              {!pkg!.deviation.passed && pkg!.deviation.reasons.length > 0 ? (
                <ul className="mt-2 grid gap-1 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                  {pkg!.deviation.reasons.map(reason => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              ) : null}

              {pkg!.source.extraction?.warnings?.length ? (
                <ul className="mt-2 grid gap-1 rounded-lg border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                  {pkg!.source.extraction.warnings.map(warning => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}

              <div className="ph-table-wrap mt-3">
                <table className="ph-table">
                  <thead>
                    <tr>
                      {ITEM_COLUMNS.map(column => (
                        <th key={column.key} scope="col" className="px-2.5 py-2">
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td colSpan={ITEM_COLUMNS.length} className="px-2.5 py-6 text-center text-xs text-muted-foreground">
                          当前终版未识别到结构化需求项。请点击右上角「编辑交接项」补充《项目企划验收功能确认表》需求内容。
                        </td>
                      </tr>
                    ) : (
                      items.map(item => (
                        <tr key={item.id}>
                          <td className="px-2.5 py-2 text-xs text-foreground">{item.product_name || '—'}</td>
                          <td className="px-2.5 py-2 text-xs text-foreground">{item.requirement_category || '—'}</td>
                          <td className="px-2.5 py-2 text-xs text-foreground">{item.module || '—'}</td>
                          <td className="px-2.5 py-2 text-xs text-foreground">{item.function_param || '—'}</td>
                          <td className="px-2.5 py-2 text-xs leading-relaxed text-foreground">
                            {item.description || '—'}
                            {item.deviated ? (
                              <span className="ml-1 inline-flex">
                                <ToneChip tone="danger">偏离</ToneChip>
                              </span>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2">
                            <ToneChip tone={priorityTone(item.priority)}>
                              {item.priority} · {item.priorityLabel || item.priority}
                            </ToneChip>
                          </td>
                          <td className="px-2.5 py-2 text-xs text-foreground">
                            <div className="grid gap-1">
                              <span>{item.remark || '—'}</span>
                              {item.dimensionId ? (
                                <span className="text-muted-foreground">维度：{item.dimensionName || item.dimensionId}</span>
                              ) : null}
                              {item.costBand ? <span className="text-muted-foreground">市售价等级：{item.costBand}</span> : null}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 font-mono text-xs text-foreground">{item.requirement_sea || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                本表字段与验收规则沿用现有《项目企划验收功能确认表》；QIHBG 交接包在此之上附加终审单、终版 hash、承接状态与 PND 回执。12 维竞争力目标通过备注/内部关联字段引用；成本优势只交接市售价等级，不含具体数值。
              </p>
            </section>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="rounded-xl border border-border bg-card p-4" aria-label="交接状态">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">交接状态</h3>
                  <span className="text-xs text-muted-foreground">
                    已接收 {counts.accepted + counts.splitting + counts.done}/{items.length} · 拆解完成 {counts.done}
                  </span>
                </div>
                {items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                    当前交接包暂无需求项。补充需求项并保存后，PND 可通过「企划待承接」拉取。
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {items.map(item => (
                      <li key={item.id} className="rounded-lg border border-border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-foreground">
                              {item.product_name || '产品'} · {item.module || '未分模块'}
                            </p>
                            <p className="mt-0.5 break-words text-xs text-muted-foreground">{item.description || '—'}</p>
                          </div>
                          <ToneChip tone={statusTone(item.status)}>{item.statusLabel || item.status}</ToneChip>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>优先级：{item.priorityLabel || item.priority}</span>
                          <span>需求海洋：{item.requirement_sea || '—'}</span>
                          {item.dimensionName ? <span>关联维度：{item.dimensionName}</span> : null}
                          {item.pndRequirementId ? <span>PND 需求编号：{item.pndRequirementId}</span> : null}
                          {item.receiver ? <span>接收人：{item.receiver}</span> : null}
                          {item.splitProgress ? <span>拆解进度：{item.splitProgress}</span> : null}
                          {(item.version ?? 0) > 1 ? <span>交接项版本：v{item.version}</span> : null}
                          {(item.pushCount ?? 0) > 0 ? <span>已推送 {item.pushCount} 次</span> : null}
                        </div>
                        {item.rejectReason ? (
                          <p className="mt-1.5 rounded-md border border-destructive/20 bg-destructive/10 px-2 py-1 text-xs text-destructive">
                            退回原因：{item.rejectReason}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  待承接 {counts.pending} 项 · 已退回 {counts.rejected} 项 · 已接收/拆解中 {counts.accepted + counts.splitting} 项 · 拆解完成 {counts.done} 项。
                </p>

                {receipts.length > 0 ? (
                  <details className="mt-3 rounded-lg border border-border p-3 text-xs">
                    <summary className="cursor-pointer font-medium text-foreground">回执记录（{receipts.length}）</summary>
                    <ul className="mt-2 grid gap-2">
                      {receipts.map(receipt => (
                        <li key={receipt.id} className="rounded-md bg-muted/40 px-2.5 py-2 text-muted-foreground">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {ACTION_LABELS[receipt.action] || receipt.action} · {receipt.itemId}
                            </span>
                            <span>{formatTime(receipt.created)}</span>
                          </div>
                          <p className="mt-1 break-words">
                            {String(receipt.payload.pndRequirementId || '') ? `PND 编号：${String(receipt.payload.pndRequirementId)}；` : ''}
                            {String(receipt.payload.receiver || '') ? `接收人：${String(receipt.payload.receiver)}；` : ''}
                            {String(receipt.payload.reason || '') ? `原因：${String(receipt.payload.reason)}；` : ''}
                            {String(receipt.payload.status || '') ? `状态：${String(receipt.payload.status)}；` : ''}
                            {String(receipt.payload.splitProgress || '') ? `拆解进度：${String(receipt.payload.splitProgress)}；` : ''}
                            {receipt.actor ? `操作人：${receipt.actor}` : ''}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>

              <section className="rounded-xl border border-border bg-card p-4" aria-label="边界与流转规则">
                <h3 className="text-sm font-semibold text-foreground">边界与流转规则</h3>
                <ul className="mt-3 grid list-disc gap-1.5 pl-4 text-xs leading-relaxed text-muted-foreground">
                  <li>仅在终审通过且处置为「正式立项」后生成交接包；处置为「任务结束」时不生成。</li>
                  <li>幂等键 = 企划 ID + 终版 hash + 交接项 ID；重复触发不会重复生成交接项。</li>
                  <li>PND 负责承接、拆解与设计事实；QIHBG 只展示承接状态与 PND 回执，不实现 5/6 级拆解。</li>
                  <li>已承接的交接项不可覆盖、删除或退回；重审调整走新版本或变更单。</li>
                  <li>PND 退回必须填写原因并回传交接记录；退回后的需求项可在工作台调整，再重新推送待承接。</li>
                  <li>成本优势只交接市售价等级，不含具体数值；知识库只读消费审核通过终版，不参与需求交接。</li>
                </ul>
                <div className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-medium text-foreground">PND 拉取与回执接口</p>
                  <p className="mt-1 font-mono">GET /platform/v2/planning-center/pnd/handoffs?status=pending</p>
                  <p className="font-mono">POST /platform/v2/planning-center/pnd/handoffs/&lt;交接包ID&gt;/receipts</p>
                  <p className="mt-1">请求头 X-PND-Token；动作 support accept / reject / progress。回执写入审计记录并在此处即时呈现。</p>
                </div>
              </section>
            </div>
          </>
        )}
      </div>

      {editing && view && view.available ? (
        <HandoffEditDialog
          projectId={projectId}
          view={view}
          onClose={() => setEditing(false)}
          onSaved={next => void handleSaved(next)}
        />
      ) : null}
    </div>
  )
}

function HandoffEditDialog({
  projectId,
  view,
  onClose,
  onSaved,
}: {
  projectId: string
  view: Extract<PcHandoffView, { available: true }>
  onClose: () => void
  onSaved: (next: PcHandoffView) => void
}) {
  const [header, setHeader] = useState<PcHandoffHeader>({ ...view.package.header })
  const [items, setItems] = useState<DraftItem[]>(() => view.items.map(toDraft))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const updateItem = (index: number, patch: Partial<DraftItem>) => {
    setItems(old => old.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  const removeItem = (index: number) => {
    setItems(old => old.filter((item, i) => i !== index || !item.editable))
  }

  const save = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const payloadItems = items.map(item => ({
        id: item.id,
        product_name: item.product_name,
        requirement_category: item.requirement_category,
        module: item.module,
        function_param: item.function_param,
        description: item.description,
        priority: item.priority,
        remark: item.remark,
        requirement_sea: item.requirement_sea,
        dimensionId: item.dimensionId,
        deviated: item.deviated,
        costBand: item.costBand,
      }))
      const next = await pcPost<PcHandoffView>(`/projects/${projectId}/handoff/save`, {
        header,
        items: payloadItems,
      })
      onSaved(next)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent className="ph-dialog sm:max-w-4xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>编辑交接包</DialogTitle>
          <DialogDescription>
            表头字段与未承接的交接项可编辑；已接收、拆解中、已完成的交接项只读，不可覆盖。成本具体数值将在保存时自动剔除，只保留市售价等级。
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {HEADER_FIELDS.map(field => (
              <label key={field.key} className="grid gap-1 text-xs font-medium text-foreground">
                {field.label}
                <Input
                  className={inputCls}
                  value={header[field.key]}
                  disabled={busy}
                  maxLength={240}
                  onChange={e => setHeader(old => ({ ...old, [field.key]: e.target.value }))}
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              已接收/拆解中/已完成的 {view.items.filter(i => !i.editable).length} 项为只读；待承接与已退回项共 {items.filter(i => i.editable).length} 项可编辑。
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={busy || view.package.invalid || items.length >= 300}
              onClick={() => setItems(old => [...old, blankDraft()])}
            >
              <Plus className="size-3.5" />
              新增交接项
            </Button>
          </div>

          <div className="grid gap-3">
            {items.map((item, index) => {
              const locked = !item.editable
              const showCost = isCostItem(item)
              return (
                <div key={item.id || `new-${index}`} className="rounded-lg border border-border p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-foreground">#{item.id ? index + 1 : '新增'}</span>
                      {item.status ? <ToneChip tone={statusTone(item.status)}>{item.statusLabel || item.status}</ToneChip> : null}
                      {locked ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Lock className="size-3" />
                          已承接，只读
                        </span>
                      ) : null}
                    </div>
                    {!locked ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1 text-xs text-destructive hover:text-destructive"
                        disabled={busy}
                        onClick={() => removeItem(index)}
                      >
                        <Trash2 className="size-3.5" />
                        移除
                      </Button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium text-foreground">
                      产品名称
                      <Input className={inputCls} value={item.product_name} disabled={locked || busy} maxLength={240} onChange={e => updateItem(index, { product_name: e.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-foreground">
                      需求分类
                      <Input className={inputCls} value={item.requirement_category} disabled={locked || busy} maxLength={240} onChange={e => updateItem(index, { requirement_category: e.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-foreground">
                      模块
                      <Input className={inputCls} value={item.module} disabled={locked || busy} maxLength={240} onChange={e => updateItem(index, { module: e.target.value })} />
                    </label>
                    <div className="grid gap-1 text-xs font-medium text-foreground">
                      优先级
                      <Select
                        label="优先级"
                        fullWidth
                        value={item.priority}
                        disabled={locked || busy}
                        onValueChange={v => updateItem(index, { priority: v })}
                        options={PRIORITY_OPTIONS}
                      />
                    </div>
                    <label className="grid gap-1 text-xs font-medium text-foreground">
                      功能/参数
                      <Input className={inputCls} value={item.function_param} disabled={locked || busy} maxLength={240} onChange={e => updateItem(index, { function_param: e.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-foreground">
                      关联需求海洋
                      <Input className={inputCls} value={item.requirement_sea} disabled={locked || busy} maxLength={240} placeholder="留空自动生成" onChange={e => updateItem(index, { requirement_sea: e.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-foreground md:col-span-2">
                      需求描述
                      <Textarea
                        className="min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        value={item.description}
                        disabled={locked || busy}
                        maxLength={4000}
                        onChange={e => updateItem(index, { description: e.target.value })}
                      />
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-foreground md:col-span-2">
                      备注
                      <Input className={inputCls} value={item.remark} disabled={locked || busy} maxLength={240} onChange={e => updateItem(index, { remark: e.target.value })} />
                    </label>
                    <div className="grid gap-1 text-xs font-medium text-foreground">
                      关联 12 维竞争力
                      <Select
                        label="关联 12 维竞争力"
                        fullWidth
                        value={item.dimensionId}
                        disabled={locked || busy}
                        onValueChange={v => updateItem(index, { dimensionId: v })}
                        options={DIMENSION_OPTIONS}
                      />
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                        <Checkbox
                          checked={item.deviated}
                          disabled={locked || busy}
                          onCheckedChange={value => updateItem(index, { deviated: value === true })}
                        />
                        验收偏离
                      </label>
                      {showCost ? (
                        <div className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-foreground">
                          市售价等级（仅等级）
                          <Select
                            label="市售价等级"
                            fullWidth
                            value={item.costBand}
                            disabled={locked || busy}
                            onValueChange={v => updateItem(index, { costBand: v })}
                            options={COST_BAND_OPTIONS}
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {error ? (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={busy} onClick={() => void save()}>
            <BusyLabel busy={busy} busyText="正在保存…">
              保存交接包
            </BusyLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
