import { Eye } from 'lucide-react'
import { Button } from '@capability-ui/button'
import type { TemplateSummary } from '@/lib/research-templates'

type ResearchTemplateFeaturedProps = Readonly<{
  item: TemplateSummary
  canManage: boolean
  onPreview: () => void
}>

/**
 * 方案 B · 内嵌式极简默认模版状态条：
 * 去除原先 5 个多色药丸与 5 个重复章节标签，仅以一行克制元数据突出当前默认生效模版。
 */
export function ResearchTemplateFeatured({ item, canManage, onPreview }: ResearchTemplateFeaturedProps) {
  return (
    <section className="templates-default-strip" aria-label="默认调研模版">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: 'var(--status-success-fg)' }}
          aria-hidden="true"
        />
        <span className="text-muted-foreground">当前默认生效：</span>
        <strong className="font-semibold text-foreground wrap-anywhere">{item.name}</strong>
        <span className="text-muted-foreground/60" aria-hidden="true">·</span>
        <span className="font-mono font-medium text-foreground tabular-nums">V{item.activeVersion}</span>
        <span className="text-muted-foreground/60" aria-hidden="true">·</span>
        <span className="text-muted-foreground tabular-nums">{item.nodeCount} 章</span>
        {canManage && item.hasDraft ? (
          <>
            <span className="text-muted-foreground/60" aria-hidden="true">·</span>
            <span className="text-muted-foreground">含未发布草稿</span>
          </>
        ) : null}
      </div>
      <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 bg-card text-xs" onClick={onPreview}>
        <Eye className="size-3.5" />
        预览当前模版
      </Button>
    </section>
  )
}
