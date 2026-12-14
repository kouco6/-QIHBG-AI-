import { useEffect, useState } from 'react'
import { Check, Clock, Copy, Eye, History, Info, RotateCcw, Table2, Trash2, X } from 'lucide-react'
import { Button } from '@capability-ui/button'
import type { SnapshotReuseBundle } from '@/lib/planning-center-drafts'

export interface PlanningCenterHistoryDrawerProps {
  readonly open: boolean
  readonly sectionTitle: string
  readonly snapshots: readonly SnapshotReuseBundle[]
  readonly onClose: () => void
  readonly onCopyText?: (text: string) => void
}

function formatSnapshotTime(iso: string): string {
  if (!iso) return '历史记录'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ')
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 本页历史抽屉（Scheme A · State D）：
 * 按时间展示本页快照（时间、当时版式、内容预览）。
 * 严守本轮边界：独立多版本快照存储、恢复与删除持久化尚未实施前，不将旧自动恢复逻辑接入写入按钮，
 * 仅提供只读预览与文字复制，并如实置灰「恢复」「删除」操作，绝不伪造写入成功。
 */
export function PlanningCenterHistoryDrawer({
  open,
  sectionTitle,
  snapshots,
  onClose,
  onCopyText,
}: PlanningCenterHistoryDrawerProps) {
  const [expandedId, setExpandedId] = useState<string>('')
  const [copiedKey, setCopiedKey] = useState<string>('')

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const sortedSnapshots = [...snapshots].sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-foreground/20 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="本页历史"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-[min(92vw,440px)] flex-col border-l border-border bg-card text-card-foreground shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* 抽屉头部 */}
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <History className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-foreground">本页历史</h2>
              <p className="truncate text-xs text-muted-foreground">
                {sectionTitle || '当前页面'} · 共 {sortedSnapshots.length} 条记录
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-8 shrink-0 p-0 text-muted-foreground hover:text-foreground"
            aria-label="关闭本页历史"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>

        {/* 规则说明与只读边界提示 */}
        <div className="flex flex-col gap-2.5 border-b border-border/70 px-5 py-3.5">
          <div className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/6 px-3 py-2.5 text-[11.5px] leading-relaxed text-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span>
              切换版式前会自动保存快照并从目标版式原稿开始；再次选用曾用版式也不会自动恢复旧内容。恢复仅作用于本页版式与内容，不影响全稿风格与目录。
            </span>
          </div>
          <div className="rounded-lg border border-border bg-muted/45 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
            独立多版本快照保存与一键恢复正在后续批次接入；当前面板仅支持只读预览既有页面留存记录，不执行覆盖或删除写入。
          </div>
        </div>

        {/* 历史时间线列表 */}
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
          {sortedSnapshots.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-border bg-muted/20 px-5 py-12 text-center">
              <span className="inline-flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Clock className="size-5" />
              </span>
              <p className="text-xs font-semibold text-foreground">本页暂无历史快照</p>
              <p className="max-w-[260px] text-[11.5px] leading-relaxed text-muted-foreground">
                独立历史存储接入后，每次换版或恢复前保存的快照将按时间倒序展示于此，可随时预览或主动恢复。
              </p>
            </div>
          ) : (
            sortedSnapshots.map((bundle, idx) => {
              const key = `${bundle.layoutId}-${bundle.savedAt || idx}`
              const isExpanded = expandedId === key || (expandedId === '' && idx === 0)
              const cleanLayoutName = bundle.layoutName.replace(/^自适应\s*·\s*/, '')
              const excerpt = bundle.texts[0]?.text || (bundle.table ? `包含表格（${(bundle.table.rows || []).length} 行）` : '包含本页版式内容留存')
              return (
                <div
                  key={key}
                  className={`flex flex-col gap-2.5 rounded-xl border p-3.5 transition ${
                    isExpanded ? 'border-primary/45 bg-card shadow-xs' : 'border-border bg-card hover:border-primary/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-foreground tabular-nums">
                        {formatSnapshotTime(bundle.savedAt)}
                      </span>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                        历史留存
                      </span>
                    </div>
                    <span className="max-w-[160px] truncate text-[11px] font-medium text-muted-foreground" title={cleanLayoutName}>
                      {cleanLayoutName}
                    </span>
                  </div>

                  {/* 内容预览区 */}
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {excerpt}
                  </p>

                  {isExpanded ? (
                    <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/25 p-2.5">
                      {bundle.texts.length > 0 ? (
                        <div className="flex flex-col gap-1.5">
                          {bundle.texts.slice(0, 6).map(item => (
                            <div key={item.id} className="rounded-md border border-border/60 bg-card px-2.5 py-1.5">
                              <div className="mb-0.5 flex items-center justify-between gap-2">
                                <span className="truncate text-[10.5px] font-semibold text-muted-foreground">{item.label}</span>
                                {onCopyText ? (
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-primary hover:bg-primary/10"
                                    onClick={() => {
                                      onCopyText(item.text)
                                      setCopiedKey(item.id)
                                      setTimeout(() => setCopiedKey(cur => (cur === item.id ? '' : cur)), 1500)
                                    }}
                                  >
                                    {copiedKey === item.id ? <Check className="size-3" /> : <Copy className="size-3" />}
                                    {copiedKey === item.id ? '已复制' : '复制'}
                                  </button>
                                ) : null}
                              </div>
                              <p className="line-clamp-3 whitespace-pre-wrap text-[11.5px] leading-relaxed text-foreground">
                                {item.text}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {bundle.table ? (
                        <div className="flex items-center gap-1.5 rounded-md border border-border/60 bg-card px-2.5 py-1.5 text-[11px] text-foreground">
                          <Table2 className="size-3.5 text-primary" />
                          <span>
                            表格数据（{(bundle.table.rows || []).length} 行 × {(bundle.table.headers || []).length} 列）
                          </span>
                        </div>
                      ) : null}

                      {bundle.images.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {bundle.images.map(img => (
                            <div key={img.key} className="flex items-center gap-1.5 rounded-md border border-border/60 bg-card p-1 pr-2">
                              <img src={img.url} alt={img.filename} className="size-7 rounded object-cover" />
                              <span className="max-w-[120px] truncate text-[10.5px] text-muted-foreground">{img.filename}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* 底部操作条：预览可用，恢复与删除按边界明确置灰 */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2.5 text-[11.5px]"
                        onClick={() => setExpandedId(cur => (cur === key ? '__none__' : key))}
                      >
                        <Eye className="size-3" />
                        {isExpanded ? '收起预览' : '预览'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled
                        title="独立历史快照恢复能力待后续批次接入"
                        className="h-7 gap-1 px-2.5 text-[11.5px]"
                      >
                        <RotateCcw className="size-3" />
                        恢复此快照
                      </Button>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled
                      title="独立历史快照删除能力待后续批次接入"
                      aria-label="删除此快照（待接入）"
                      className="size-7 p-0 text-muted-foreground"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </aside>
    </div>
  )
}
