import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, FileText, Lock, Presentation, Upload } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { BusyLabel } from '@capability-ui/loading-indicator'
import { actionToast } from '@capability-ui/action-toast'
import { Select } from '@capability-ui/select'
import { platformApi } from '@/lib/platform-api'
import { REVIEW_API, reviewPost } from '@/lib/reviews'
import type { ProgressDetail } from '@/lib/task-progress'
import { formatBytes, pcUploadBinary, type PcExportRecord } from '@/lib/planning-center'

type ExportOption = {
  id: string
  filename: string
  theme_name?: string
  slide_count?: number
  size_bytes?: number
  note?: string
  created?: string
}

export function PlanningOutput({
  pid,
  onChanged,
  compact = false,
  exportsHint,
}: {
  pid: string
  onChanged: () => void | Promise<void>
  compact?: boolean
  exportsHint?: PcExportRecord[]
}) {
  const [task, setTask] = useState<ProgressDetail | null>(null)
  const [mode, setMode] = useState<'document' | 'external'>('document')
  const [exportId, setExportId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const popRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const syncFromTask = (next: ProgressDetail) => {
    setTask(next)
    const art = next.task?.artifact || 'document'
    if (art.startsWith('export:')) {
      setMode('external')
      setExportId(art.slice('export:'.length))
    } else {
      setMode('document')
      setExportId('')
    }
  }

  const refresh = async () => {
    const next = await platformApi<ProgressDetail>(`${REVIEW_API}/progress/${pid}`)
    syncFromTask(next)
    return next
  }

  useEffect(() => {
    let active = true
    void platformApi<ProgressDetail>(`${REVIEW_API}/progress/${pid}`)
      .then(next => {
        if (active) syncFromTask(next)
      })
      .catch(e => {
        if (active) setError((e as Error).message)
      })
    return () => {
      active = false
    }
  }, [pid])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const externalFiles: ExportOption[] = (() => {
    const fromTask = (task?.files || []).map(f => ({
      id: f.id,
      filename: f.filename,
      theme_name: f.theme_name,
      slide_count: f.slide_count,
      size_bytes: f.size_bytes,
      note: f.note,
      created: f.created,
    }))
    if (fromTask.length > 0) return fromTask
    return (exportsHint || [])
      .filter(e => e.kind === 'wps_final')
      .map(e => ({
        id: e.id,
        filename: e.filename,
        theme_name: e.theme_name || e.themeName,
        slide_count: e.slide_count ?? e.slideCount,
        size_bytes: e.size_bytes ?? e.sizeBytes,
        note: e.note,
        created: e.created,
      }))
  })()

  const writable = !!task && !task.subject.archived && ['content', 'internal'].includes(task.subject.state)
  const currentArtifact = task?.task?.artifact || 'document'
  const currentExternalId = currentArtifact.startsWith('export:') ? currentArtifact.slice('export:'.length) : ''
  const currentExternalFile = externalFiles.find(f => f.id === currentExternalId)
  const currentLabel = !task
    ? '读取中…'
    : currentArtifact === 'document'
      ? '平台企划稿'
      : `外部终版 · ${currentExternalFile?.filename || '文件不可访问'}`

  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const saveArtifact = async (value: string) => {
    const latest = task || (await refresh())
    await reviewPost(`/subjects/${pid}/manage`, {
      action: 'artifact',
      artifact: value,
      revision: latest.subject.revision,
    })
    await refresh()
    await onChanged()
    actionToast.success('企划输出已保存')
  }

  const handleUploadFile = async (file: File) => {
    const uploaded = await pcUploadBinary<PcExportRecord>(
      `/projects/${pid}/exports/upload-final?note=${encodeURIComponent('作为企划终版成果上传')}`,
      file,
    )
    setMode('external')
    setExportId(uploaded.id)
    await saveArtifact(`export:${uploaded.id}`)
  }

  const fileInputEl = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".pptx,.pdf"
      hidden
      onChange={e => {
        const selected = e.target.files?.[0]
        e.target.value = ''
        if (selected) void run(() => handleUploadFile(selected))
      }}
    />
  )

  if (!compact) {
    return (
      <section className="grid gap-3 rounded-lg border border-border bg-card p-4" aria-label="企划输出">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">企划输出（唯一最终成果）</h3>
          {task && !writable ? (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              <Lock className="size-3" />
              已锁定
            </span>
          ) : null}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          默认「平台企划稿」，编写与内部评审阶段可切换为上传的外部终版文件（.pptx / .pdf）；进入最终评审后锁定，不可更换。
        </p>
        <Select
          label="企划输出模式"
          disabled={!writable || busy}
          value={mode}
          onValueChange={v => setMode(v as 'document' | 'external')}
          options={[
            { value: 'document', label: '平台企划稿（默认）' },
            { value: 'external', label: '外部终版文件（.pptx / .pdf）' },
          ]}
        />
        {mode === 'external' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              label="已上传终版文件"
              disabled={!writable || busy}
              value={exportId || 'none'}
              onValueChange={v => setExportId(v === 'none' ? '' : v)}
              options={[
                { value: 'none', label: externalFiles.length ? '从本项目留档选择终版文件' : '暂无已上传终版文件' },
                ...externalFiles.map(f => ({
                  value: f.id,
                  label: `${f.filename}${f.size_bytes ? ` (${formatBytes(f.size_bytes)})` : ''}`,
                })),
              ]}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!writable || busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="size-3.5" />
              上传终版文件
            </Button>
            {fileInputEl}
          </div>
        ) : null}
        <p className="text-xs text-foreground" role="status">
          当前企划输出：<span className="font-medium">{currentLabel}</span>
        </p>
        {writable ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="justify-self-start"
            disabled={
              busy ||
              (mode === 'external' && !exportId) ||
              (mode === 'document' && currentArtifact === 'document') ||
              (mode === 'external' && `export:${exportId}` === currentArtifact)
            }
            onClick={() => void run(() => saveArtifact(mode === 'document' ? 'document' : `export:${exportId}`))}
          >
            <BusyLabel busy={busy} busyText="正在保存…">
              保存企划输出
            </BusyLabel>
          </Button>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </section>
    )
  }

  return (
    <div className="relative" ref={popRef}>
      {fileInputEl}
      <button
        type="button"
        className="inline-flex h-8 max-w-56 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/70"
        aria-label="企划输出设置"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        {currentArtifact === 'document' ? (
          <Presentation className="size-3.5 shrink-0 text-primary" />
        ) : (
          <FileText className="size-3.5 shrink-0 text-primary" />
        )}
        <span className="truncate">
          企划输出：{currentArtifact === 'document' ? '平台企划稿' : currentExternalFile?.filename || '外部终版'}
        </span>
        {task && !writable ? <Lock className="size-3 shrink-0 text-muted-foreground" /> : <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="企划输出方式"
          className="absolute right-0 top-10 z-50 w-96 max-w-[92vw] rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-lg"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-foreground">企划输出（唯一最终成果）</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {writable ? '内容编写与内部评审阶段可随时切换' : '已进入最终评审或完成态，输出对象已锁定'}
              </p>
            </div>
            {task && !writable ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                <Lock className="size-3" />
                已锁定
              </span>
            ) : null}
          </div>

          <div className="grid gap-2">
            {/* 模式 1：平台企划稿 */}
            <button
              type="button"
              disabled={!writable || busy}
              className={`flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${
                currentArtifact === 'document'
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-card hover:bg-muted/50'
              } disabled:opacity-65`}
              onClick={() => {
                if (currentArtifact !== 'document') {
                  void run(async () => {
                    await saveArtifact('document')
                  })
                }
              }}
            >
              <Presentation className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">平台企划稿（默认）</span>
                  {currentArtifact === 'document' ? <Check className="size-3.5 text-primary" /> : null}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  终审通过时自动固化 16:9 幻灯片快照与原生 .pptx 到产出管理。
                </p>
              </div>
            </button>

            {/* 模式 2：外部终版文件 */}
            <div
              className={`rounded-lg border p-2.5 transition-colors ${
                currentArtifact !== 'document' ? 'border-primary bg-primary/5' : 'border-border bg-card'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <FileText className="mt-0.5 size-4 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">外部终版文件（.pptx / .pdf）</span>
                    {currentArtifact !== 'document' ? <Check className="size-3.5 text-primary" /> : null}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    在 PowerPoint/WPS 精调后上传，或直接从本项目已有留档中一键指定。
                  </p>
                </div>
              </div>

              {externalFiles.length > 0 ? (
                <ul className="mt-2 grid max-h-36 gap-1 overflow-y-auto border-t border-border pt-2">
                  {externalFiles.map(f => {
                    const selected = currentExternalId === f.id
                    return (
                      <li key={f.id}>
                        <button
                          type="button"
                          disabled={!writable || busy}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                            selected
                              ? 'bg-primary/10 font-medium text-primary'
                              : 'text-foreground hover:bg-muted'
                          } disabled:opacity-60`}
                          onClick={() => {
                            if (!selected) {
                              void run(async () => {
                                await saveArtifact(`export:${f.id}`)
                              })
                            }
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate" title={f.filename}>
                            {f.filename}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {selected ? '已选定' : f.size_bytes ? formatBytes(f.size_bytes) : '选用'}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              ) : null}

              {writable ? (
                <div className="mt-2 border-t border-border pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 w-full gap-1.5 text-xs"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="size-3.5" />
                    {busy ? '正在上传…' : '上传新终版文件（.pptx / .pdf）'}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          {error ? (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <p className="mt-2.5 border-t border-border pt-2 text-[11px] text-muted-foreground">
            进入最终评审后将锁定输出对象，终审通过后自动归档至「产出管理」。
          </p>
        </div>
      ) : null}
    </div>
  )
}
