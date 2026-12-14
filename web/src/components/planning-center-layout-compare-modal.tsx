import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, Copy, Eraser, Layers, Sparkles } from 'lucide-react'
import { Badge } from '@capability-ui/badge'
import { Button } from '@capability-ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@capability-ui/dialog'
import {
  isV4FieldFilled,
  V4_FIELD_FORMAT_LABELS,
  type PcV4Field,
  type PcV4PageForm,
} from '@/lib/planning-center-v4-content'
import {
  copySourceFieldIntoTargetField,
  summarizeFieldPreview,
  type LayoutCompareAnalysis,
  type LayoutCompareMapping,
} from '@/lib/planning-center-layout-sync'

/**
 * Side-by-Side Layout Schema Comparison & Content Copy Modal:
 * Shown when switching layouts on a page that already has user-filled content and structural differences exist.
 * - Left column: existing filled content (1-click Copy or Fill into selected target slot)
 * - Right column: new layout fields (auto pre-mapped by semantics, dropdown to pull any old field, inline edit)
 * - Explicit safe choice: Cancel (keep current layout untouched) vs Confirm Replace Layout
 */
export function PlanningCenterLayoutCompareModal({
  open,
  fromLayoutName,
  targetLayoutName,
  analysis,
  onCancel,
  onConfirm,
  onConfirmUseTargetOriginal,
}: {
  open: boolean
  fromLayoutName: string
  targetLayoutName: string
  analysis: LayoutCompareAnalysis | null
  onCancel: () => void
  onConfirm: (migratedForm: PcV4PageForm) => void
  onConfirmUseTargetOriginal?: () => void
}) {
  const [draftForm, setDraftForm] = useState<PcV4PageForm | null>(null)
  const [mapping, setMapping] = useState<Record<string, LayoutCompareMapping>>({})
  const [activeTargetId, setActiveTargetId] = useState<string>('')
  const [copiedId, setCopiedId] = useState<string>('')

  useEffect(() => {
    if (!open || !analysis) return
    setDraftForm(JSON.parse(JSON.stringify(analysis.initialMigratedForm)) as PcV4PageForm)
    setMapping({ ...analysis.initialMapping })
    setActiveTargetId(analysis.initialMigratedForm.fields[0]?.id || '')
    setCopiedId('')
  }, [open, analysis])

  const mappedSourceIds = useMemo(() => {
    const s = new Set<string>()
    Object.values(mapping).forEach(m => {
      if (m.sourceFieldId) s.add(m.sourceFieldId)
    })
    return s
  }, [mapping])

  if (!analysis || !draftForm) return null

  const sourceFields = analysis.filledSourceFields
  const targetFields = draftForm.fields.filter(f => !f.deleted)
  const unmappedCount = sourceFields.filter(sf => !mappedSourceIds.has(sf.id)).length

  const applySourceToTarget = (src: PcV4Field, targetId: string) => {
    setDraftForm(prev => {
      if (!prev) return prev
      return {
        ...prev,
        fields: prev.fields.map(tf =>
          tf.id === targetId ? copySourceFieldIntoTargetField(src, tf) : tf,
        ),
      }
    })
    setMapping(prev => ({
      ...prev,
      [targetId]: { sourceFieldId: src.id, sourceLabel: src.label, auto: false },
    }))
    setActiveTargetId(targetId)
  }

  const clearTargetField = (targetId: string) => {
    const base = analysis.targetBaseForm.fields.find(f => f.id === targetId)
    if (!base) return
    setDraftForm(prev => {
      if (!prev) return prev
      return {
        ...prev,
        fields: prev.fields.map(tf => (tf.id === targetId ? JSON.parse(JSON.stringify(base)) as PcV4Field : tf)),
      }
    })
    setMapping(prev => {
      const next = { ...prev }
      delete next[targetId]
      return next
    })
  }

  const handleCopyPlain = async (sf: PcV4Field) => {
    const txt = summarizeFieldPreview(sf)
    if (!txt) return
    try {
      await navigator.clipboard.writeText(txt)
      setCopiedId(sf.id)
      setTimeout(() => setCopiedId(cur => (cur === sf.id ? '' : cur)), 1600)
    } catch {
      /* clipboard permission optional */
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onCancel() }}>
      <DialogContent className="w-[min(95vw,980px)] max-w-none!" aria-label="新旧版式内容对比与迁移">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Layers className="size-4 text-primary" />
            新旧版式内容对比与迁移
          </DialogTitle>
          <DialogDescription>
            从「{fromLayoutName}」切换到「{targetLayoutName}」时，两个版式的内容格式存在差异。系统已按语义智能预填右侧新字段，您可将左侧旧内容自由复制到右侧，或直接取消保持原版式。
          </DialogDescription>
          {analysis.diffBadges.length > 0 ? (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {analysis.diffBadges.map(b => (
                <Badge key={b} variant="secondary" className="text-[11px] font-medium text-amber-700 bg-amber-500/12">
                  {b}
                </Badge>
              ))}
            </div>
          ) : null}
        </DialogHeader>

        {/* Two-column comparison workspace */}
        <div className="grid max-h-[58vh] grid-cols-1 gap-4 overflow-hidden md:grid-cols-2">
          {/* LEFT: Current filled fields */}
          <div className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl border bg-muted/20 p-3">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-xs font-bold text-foreground">
                当前已填内容（{fromLayoutName} · {sourceFields.length} 项）
              </span>
              <span className="text-[11px] text-muted-foreground">点「填入右侧」快速迁移</span>
            </div>
            <div className="flex flex-1 flex-col gap-2 overflow-y-auto pr-1">
              {sourceFields.map(sf => {
                const isMapped = mappedSourceIds.has(sf.id)
                const preview = summarizeFieldPreview(sf)
                return (
                  <div
                    key={sf.id}
                    className={`rounded-lg border bg-background p-2.5 text-xs transition ${
                      isMapped ? 'border-emerald-500/35' : 'border-border/80'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-semibold text-foreground">{sf.label}</span>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {V4_FIELD_FORMAT_LABELS[sf.format]}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          isMapped
                            ? 'bg-emerald-500/12 text-emerald-700'
                            : 'bg-amber-500/12 text-amber-700'
                        }`}
                      >
                        {isMapped ? '已迁入右侧' : '待分配/存旧档'}
                      </span>
                    </div>

                    {sf.format === 'image' && sf.image?.url ? (
                      <div className="mb-2 flex items-center gap-2">
                        <img src={sf.image.url} alt={sf.label} className="h-12 w-20 rounded border object-contain bg-muted/20" />
                        <span className="truncate text-[11px] text-muted-foreground">{sf.image.filename || '已上传图片'}</span>
                      </div>
                    ) : (
                      <p className="mb-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted/30 px-2 py-1.5 text-[11.5px] leading-relaxed text-foreground/85">
                        {preview || '（空）'}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-1.5">
                      {sf.format !== 'image' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => void handleCopyPlain(sf)}
                        >
                          {copiedId === sf.id ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                          {copiedId === sf.id ? '已复制' : '复制文本'}
                        </Button>
                      ) : null}
                      {activeTargetId ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 gap-1 px-2 text-[11px] text-primary hover:bg-primary/10"
                          onClick={() => applySourceToTarget(sf, activeTargetId)}
                        >
                          填入右侧选中项
                          <ArrowRight className="size-3" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* RIGHT: Target layout fields */}
          <div className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-xl border border-primary/25 bg-primary/[0.02] p-3">
            <div className="flex items-center justify-between border-b pb-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Sparkles className="size-3.5 text-primary" />
                新版式内容结构（{targetLayoutName} · {targetFields.length} 项）
              </span>
              <span className="text-[11px] text-muted-foreground">点击任意卡片选中后可一键填入</span>
            </div>
            <div className="flex flex-1 flex-col gap-2 overflow-y-auto pr-1">
              {targetFields.map(tf => {
                const isSelected = activeTargetId === tf.id
                const mapped = mapping[tf.id]
                const hasContent = isV4FieldFilled(tf)
                return (
                  <div
                    key={tf.id}
                    onClick={() => setActiveTargetId(tf.id)}
                    className={`cursor-pointer rounded-lg border bg-background p-2.5 text-xs transition ${
                      isSelected ? 'border-primary ring-1 ring-primary/30' : 'border-border/80 hover:border-primary/40'
                    }`}
                  >
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-semibold text-foreground">{tf.label}</span>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {V4_FIELD_FORMAT_LABELS[tf.format]}
                        </span>
                      </div>
                      <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                        <select
                          aria-label={`为「${tf.label}」选择旧内容来源`}
                          value={mapped?.sourceFieldId || ''}
                          onChange={e => {
                            const sid = e.target.value
                            if (!sid) {
                              clearTargetField(tf.id)
                              return
                            }
                            const src = sourceFields.find(s => s.id === sid)
                            if (src) applySourceToTarget(src, tf.id)
                          }}
                          className="h-6 max-w-[140px] rounded border bg-muted/35 px-1.5 text-[10.5px] text-foreground outline-none focus:border-primary"
                        >
                          <option value="">从旧内容选填…</option>
                          {sourceFields
                            .filter(sf => (tf.format === 'image' ? sf.format === 'image' : sf.format !== 'image'))
                            .map(sf => (
                              <option key={sf.id} value={sf.id}>
                                {sf.label}
                              </option>
                            ))}
                        </select>
                        {hasContent ? (
                          <button
                            type="button"
                            title="清空此目标字段"
                            aria-label={`清空「${tf.label}」`}
                            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                            onClick={() => clearTargetField(tf.id)}
                          >
                            <Eraser className="size-3" />
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {mapped ? (
                      <div className="mb-1.5 text-[10.5px] text-emerald-700">
                        ✓ {mapped.auto ? '已自动匹配' : '已复制'}自「{mapped.sourceLabel}」
                      </div>
                    ) : null}

                    {/* Editable preview inside modal */}
                    {tf.format === 'paragraph' ? (
                      <textarea
                        rows={2}
                        value={tf.text || ''}
                        placeholder={tf.placeholder || `留空或从左侧复制内容…`}
                        onClick={e => e.stopPropagation()}
                        onChange={e => {
                          const val = e.target.value
                          setDraftForm(prev =>
                            prev
                              ? {
                                  ...prev,
                                  fields: prev.fields.map(f => (f.id === tf.id ? { ...f, text: val } : f)),
                                }
                              : prev,
                          )
                        }}
                        className="w-full resize-none rounded border border-border/70 bg-background px-2 py-1.5 text-[11.5px] leading-relaxed outline-none focus:border-primary"
                      />
                    ) : tf.format === 'image' ? (
                      tf.image?.url ? (
                        <div className="flex items-center gap-2 rounded bg-muted/20 p-1.5">
                          <img src={tf.image.url} alt={tf.label} className="h-12 w-20 rounded border object-contain bg-white" />
                          <span className="truncate text-[11px] text-foreground/85">{tf.image.filename || '已迁入图片'}</span>
                        </div>
                      ) : (
                        <p className="rounded border border-dashed px-2 py-2 text-[11px] text-muted-foreground">
                          暂无图片（替换版式后可在内容填写或画布中上传）
                        </p>
                      )
                    ) : (
                      <p className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted/30 px-2 py-1.5 text-[11.5px] leading-relaxed text-foreground/85">
                        {summarizeFieldPreview(tf) || (
                          <span className="text-muted-foreground">{tf.placeholder || tf.hint || '暂无内容，可从左侧选择复制'}</span>
                        )}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          <p className="text-[11.5px] text-muted-foreground">
            {unmappedCount > 0
              ? `左侧仍有 ${unmappedCount} 项未迁入右侧，切换后原版式完整内容会自动保留在「旧版式存档」永不丢失。`
              : '可按右侧迁移结果替换，或直接用新版式原文切换（原版式内容同样自动存档可切回）。'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              取消（保持原版式）
            </Button>
            {onConfirmUseTargetOriginal ? (
              <Button
                type="button"
                variant="secondary"
                onClick={onConfirmUseTargetOriginal}
                title="不迁移旧内容，直接展示新版式默认原文；旧版式已填内容仍自动保存在旧存档中"
              >
                不迁移，直接用新版式原文
              </Button>
            ) : null}
            <Button type="button" onClick={() => onConfirm(draftForm)}>
              确认迁移并替换
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
