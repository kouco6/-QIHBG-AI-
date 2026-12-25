import { useEffect, useState, type ReactNode } from 'react'
import { ClipboardCheck, RefreshCw, Sparkles } from 'lucide-react'
import { Badge } from '@capability-ui/badge'
import { Button } from '@capability-ui/button'
import { BusyLabel } from '@capability-ui/loading-indicator'
import { Textarea } from '@capability-ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import { platformApi } from '@/lib/platform-api'

const API = '/platform/knowledge'

export type KnowledgeAiContext = {
  projectId?: string
  projectName?: string
  sectionTitle?: string
  source?: string
  note?: string
}

type AiMode = 'qa' | 'plan'

type Citation = {
  index: number
  documentId: string
  title: string
  spaceKey: string
  spaceName: string
  docType: string
  docTypeLabel: string
  version: number
  sourceKind: string
  sourceSystem: string
  sourceRef: string
  sourceVersion: string
  approvalRef: string
  approvedAt: string
  updated: string
  snippet: string
  restricted: boolean
}

type PlanSection = { title: string; body: string }

type AiResult = {
  answer: string
  sections: PlanSection[]
  gaps: string[]
  citedIndexes: number[]
}

type AiTask = {
  id: string
  mode: AiMode
  question: string
  context: KnowledgeAiContext
  status: 'queued' | 'running' | 'done' | 'error'
  error: string
  model: string
  hitCount: number
  citations: Citation[]
  result: AiResult
  draftDocumentId: string
  created: string
  updated: string
  finished: string
}

type DraftResponse = {
  idempotent: boolean
  document: { id: string; spaceKey: string; title: string; status: string }
  task: AiTask
}

const errText = (reason: unknown) => (reason instanceof Error ? reason.message : '操作失败，请重试。')

function post<T>(path: string, body: object) {
  return platformApi<T>(API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function formatDate(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function cleanContext(context?: KnowledgeAiContext) {
  const result: Record<string, string> = {}
  if (!context) return result
  for (const key of ['projectId', 'projectName', 'sectionTitle', 'source', 'note'] as const) {
    const value = context[key]?.trim()
    if (value) result[key] = value
  }
  return result
}

function ModeTab({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
        active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      {children}
    </button>
  )
}

function ResultBody({
  task,
  showEvidence,
  onToggleEvidence,
  draftBusy,
  onDraft,
}: {
  task: AiTask
  showEvidence: boolean
  onToggleEvidence: () => void
  draftBusy: boolean
  onDraft: () => void
}) {
  const cited = task.citations.filter(item => task.result.citedIndexes.includes(item.index))
  const restrictedEvidence = task.citations.some(item => item.restricted)
  const displayed = showEvidence ? task.citations : cited.length ? cited : task.citations.slice(0, 4)
  const hiddenCount = task.citations.length - displayed.length
  return (
    <div aria-live="polite" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">{task.mode === 'plan' ? 'AI 规划建议草稿' : '知识库问答'}</Badge>
          <Badge variant="outline">草稿 · 待人工审核</Badge>
          <span className="text-xs text-muted-foreground">
            引用 {cited.length} 条 · 检索命中 {task.hitCount} 条
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="ghost" size="xs" onClick={onToggleEvidence}>
            {showEvidence ? '收起检索依据' : '查看检索依据'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={onDraft}
            disabled={draftBusy || Boolean(task.draftDocumentId)}
          >
            {draftBusy ? (
              <BusyLabel busy busyText="正在生成草稿…">{null}</BusyLabel>
            ) : (
              <>
                <ClipboardCheck className="size-3.5" />
                {task.draftDocumentId
                  ? restrictedEvidence
                    ? '已转为受限草稿'
                    : '已转为企划草稿'
                  : restrictedEvidence
                    ? '转为受限空间草稿'
                    : '转为企划建议草稿'}
              </>
            )}
          </Button>
        </div>
      </div>

      {task.result.sections.length > 0 ? (
        <div className="grid gap-2 md:grid-cols-2">
          {task.result.sections.map((section, index) => (
            <article key={`${index}-${section.title}`} className="grid gap-1.5 rounded-lg border bg-muted/20 p-3">
              <p className="text-sm font-semibold">{section.title}</p>
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{section.body}</p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border bg-muted/20 p-3">
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{task.result.answer}</p>
        </div>
      )}

      {task.result.gaps.length > 0 ? (
        <div
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs"
          style={{ color: 'var(--status-warning-fg)' }}
        >
          <p className="font-semibold">知识缺口与人工核实提示</p>
          <ul className="mt-1 grid list-disc gap-1 pl-4">
            {task.result.gaps.map((gap, index) => (
              <li key={`${index}-${gap}`} className="break-words">
                {gap}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {task.citations.length > 0 ? (
        <div className="grid gap-1.5">
          <p className="text-xs font-semibold text-muted-foreground">
            {showEvidence ? '检索依据（全部命中证据）' : '引用来源'}
          </p>
          <ul className="grid gap-1.5">
            {displayed.map(item => (
              <li key={item.documentId} className="grid gap-1 rounded-lg border bg-card px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">
                    [{item.index}] {item.title}
                  </span>
                  <span className="text-muted-foreground">
                    {item.spaceName} · {item.docTypeLabel} · V{item.version}
                  </span>
                  {item.restricted ? (
                    <span className="font-medium" style={{ color: 'var(--status-warning-fg)' }}>
                      受限空间
                    </span>
                  ) : null}
                </div>
                {showEvidence ? (
                  <>
                    <p className="break-words text-muted-foreground">{item.snippet}</p>
                    <p className="break-all text-muted-foreground">
                      {item.sourceVersion || item.approvalRef || '已发布'} · 更新于 {formatDate(item.updated)}
                    </p>
                  </>
                ) : (
                  <p className="text-muted-foreground">
                    {item.approvalRef ? `审批 ${item.approvalRef}` : item.sourceVersion ? `来源 ${item.sourceVersion}` : '已发布'}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {hiddenCount > 0 ? (
            <p className="text-xs text-muted-foreground">
              另有 {hiddenCount} 条命中证据未在回答中引用，点击“查看检索依据”展开。
            </p>
          ) : null}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          当前账号可见空间内没有检索到已发布证据；请先在知识库导入并发布资料，或调整问题关键词。
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        企划中心 / 调研中心复用同一问答与证据包；草稿不会自动发布，需人工审核后沉淀回企划沉淀。
      </p>
    </div>
  )
}

export function KnowledgeAiPanel({
  context,
  defaultMode = 'plan',
  initialQuestion = '',
  inDialog = false,
}: {
  context?: KnowledgeAiContext
  defaultMode?: AiMode
  initialQuestion?: string
  inDialog?: boolean
}) {
  const [mode, setMode] = useState<AiMode>(defaultMode)
  const [question, setQuestion] = useState(initialQuestion)
  const [task, setTask] = useState<AiTask | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [draftBusy, setDraftBusy] = useState(false)
  const [showEvidence, setShowEvidence] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const busy = submitting || task?.status === 'queued' || task?.status === 'running'
  const taskId = task?.id
  const taskStatus = task?.status

  useEffect(() => {
    if (!taskId || (taskStatus !== 'queued' && taskStatus !== 'running')) return
    let alive = true
    const startedAt = Date.now()
    let timer = 0
    const poll = async () => {
      if (!alive) return
      if (Date.now() - startedAt > 180000) {
        setError('AI 任务耗时较长，请稍后重试或重新生成。')
        window.clearInterval(timer)
        return
      }
      try {
        const next = await platformApi<AiTask>(`${API}/ai/tasks/${taskId}`)
        if (!alive) return
        setTask(next)
        if (next.status === 'error') {
          setError(next.error || 'AI 生成失败，请稍后重试。')
        }
      } catch (reason) {
        if (alive) setError(errText(reason))
      }
    }
    void poll()
    timer = window.setInterval(() => void poll(), 900)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [taskId, taskStatus])

  function switchMode(next: AiMode) {
    if (next === mode) return
    setMode(next)
    setError('')
    setNotice('')
    setTask(null)
    setShowEvidence(false)
  }

  async function run() {
    const text = question.trim()
    if (!text) {
      setError('请先输入问题或企划主题。')
      return
    }
    setError('')
    setNotice('')
    setTask(null)
    setShowEvidence(false)
    setSubmitting(true)
    try {
      const created = await post<AiTask>(mode === 'qa' ? '/ai/qa' : '/ai/plan', {
        question: text,
        context: cleanContext(context),
      })
      setTask(created)
    } catch (reason) {
      setError(errText(reason))
    } finally {
      setSubmitting(false)
    }
  }

  async function convertDraft() {
    if (!task || task.status !== 'done') return
    setDraftBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await post<DraftResponse>(`/ai/tasks/${task.id}/draft`, {})
      setTask(response.task)
      const restricted = response.document.spaceKey === 'cost-pricing'
      const target = restricted
        ? '受限空间「成本与定价」（需具备权限的管理员审核发布，不会进入普通企划沉淀）'
        : '企划沉淀（管理员审核发布后可见）'
      setNotice(
        response.idempotent
          ? `草稿已存在（${response.document.title}），已归入${target}。`
          : `已转为待审核草稿（${response.document.title}），归入${target}。`,
      )
    } catch (reason) {
      setError(errText(reason))
    } finally {
      setDraftBusy(false)
    }
  }

  const TitleTag = inDialog ? 'h3' : 'h2'
  const placeholder =
    mode === 'qa'
      ? '例如：教育行业下一代 LED 一体机应重点关注哪些政策与竞品动向？'
      : '例如：围绕下一代教育一体机，梳理政策窗口、竞品动向与产品差异化方向。'

  return (
    <section className={`grid gap-3 ${inDialog ? '' : 'rounded-xl border bg-card p-4 shadow-sm'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <TitleTag className="text-sm font-semibold">知识库内问答与规划建议</TitleTag>
            <Badge variant="secondary">草稿 · 待人工审核</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            按当前账号可见空间检索已发布资料，回答带 [n] 引用；成本与定价内容仅在白名单授权时可见，且不会自动发布。
          </p>
        </div>
        <div role="tablist" aria-label="AI 模式" className="flex items-center gap-1 rounded-lg border bg-muted/40 p-0.5">
          <ModeTab active={mode === 'qa'} onClick={() => switchMode('qa')}>
            知识库问答
          </ModeTab>
          <ModeTab active={mode === 'plan'} onClick={() => switchMode('plan')}>
            规划建议
          </ModeTab>
        </div>
      </div>

      <div className="grid gap-2">
        <Textarea
          value={question}
          onChange={event => setQuestion(event.target.value)}
          rows={3}
          maxLength={1000}
          placeholder={placeholder}
          aria-label={mode === 'qa' ? '向知识库提问' : '企划主题与规划问题'}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">仅检索当前账号可见空间 · 最多 1000 字</span>
          <Button type="button" size="sm" onClick={() => void run()} disabled={busy || !question.trim()}>
            {busy ? (
              <BusyLabel busy busyText={mode === 'plan' ? '正在生成规划建议…' : '正在检索并生成…'}>{null}</BusyLabel>
            ) : (
              <>
                {task ? <RefreshCw className="size-3.5" /> : <Sparkles className="size-3.5" />}
                {mode === 'plan' ? (task ? '重新生成规划建议' : '生成规划建议') : task ? '重新提问' : '提问'}
              </>
            )}
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm"
          style={{ color: 'var(--status-success-fg)' }}
        >
          {notice}
        </p>
      ) : null}

      {busy ? (
        <p role="status" className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          正在按当前账号权限检索知识库，并生成带 [n] 引用的草稿…
        </p>
      ) : null}

      {task && task.status === 'done' ? (
        <ResultBody
          task={task}
          showEvidence={showEvidence}
          onToggleEvidence={() => setShowEvidence(value => !value)}
          draftBusy={draftBusy}
          onDraft={() => void convertDraft()}
        />
      ) : null}
    </section>
  )
}

export function KnowledgeAiDialog({
  open,
  onOpenChange,
  context,
  defaultMode = 'plan',
  initialQuestion,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  context?: KnowledgeAiContext
  defaultMode?: AiMode
  initialQuestion?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="knowledge-ai-dialog sm:max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>AI 规划建议</DialogTitle>
          <DialogDescription>
            仅检索当前账号可见空间中的已发布资料，生成带 [n] 引用与知识缺口的草稿；不自动发布，需人工审核后沉淀。
          </DialogDescription>
        </DialogHeader>
        <KnowledgeAiPanel
          context={context}
          defaultMode={defaultMode}
          initialQuestion={initialQuestion}
          inDialog
        />
      </DialogContent>
    </Dialog>
  )
}
