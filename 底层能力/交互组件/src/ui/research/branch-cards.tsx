import { Copy, Plus, Trash2, BookOpen } from 'lucide-react'
import { Button } from '../button'
import { researchNodeExcerpt, type OutlineNodeLike, type ResearchOutlineMeta } from './outline-utils'
import './branch-cards.css'

export type ResearchBranchCardsProps<T extends OutlineNodeLike> = {
  parentId: string
  meta: ResearchOutlineMeta<T>
  editable?: boolean
  busy?: boolean
  onOpen: (id: string) => void
  onAddChild?: () => void
  onDuplicate?: (id: string) => void
  onDelete?: (id: string) => void
  onContinuousMode?: () => void
}

export function ResearchBranchCards<T extends OutlineNodeLike>({
  parentId,
  meta,
  editable = false,
  busy = false,
  onOpen,
  onAddChild,
  onDuplicate,
  onDelete,
  onContinuousMode,
}: ResearchBranchCardsProps<T>) {
  const children = meta.childrenMap.get(parentId) || []
  if (!children.length) return null

  return (
    <section className="research-branch-section" aria-label="下级分支主题">
      <div className="research-branch-section-head">
        <h3 className="research-branch-section-title">下级分支主题（{children.length}）</h3>
        {onContinuousMode && (
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onContinuousMode}>
            <BookOpen className="size-3.5" />
            连续阅读整支
          </Button>
        )}
      </div>

      <div className="research-branch-grid">
        {children.map(child => {
          const st = meta.statsMap.get(child.id)
          const num = meta.numMap.get(child.id) || ''
          const grandKids = meta.childrenMap.get(child.id) || []
          const statusKind = st?.hasChildren
            ? st.filled === st.total && st.total > 0
              ? 'done'
              : st.filled > 0
                ? 'partial'
                : 'empty'
            : st?.ownFilled
              ? 'done'
              : 'empty'
          const statusText = st?.hasChildren
            ? `${st.filled}/${st.total} 已填`
            : st?.ownFilled
              ? '已填'
              : '待填'
          const excerpt = !grandKids.length ? researchNodeExcerpt(child.content, child.requirements) : ''

          return (
            <article
              key={child.id}
              className="research-branch-card"
              role="button"
              tabIndex={0}
              aria-label={`打开分支：${child.title}`}
              onClick={() => onOpen(child.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpen(child.id)
                }
              }}
            >
              <div className="research-branch-card-top">
                <span className="research-branch-card-num">{num}</span>
                <span className={`research-branch-card-badge is-${statusKind}`}>
                  <span className={`research-fill-dot is-${statusKind}`} aria-hidden="true" />
                  {statusText}
                </span>
              </div>

              <div className="research-branch-card-title" title={child.title}>
                {child.title}
              </div>

              {grandKids.length > 0 ? (
                <div className="research-branch-subtags">
                  {grandKids.slice(0, 4).map(gk => {
                    const gst = meta.statsMap.get(gk.id)
                    const gKind = gst?.hasChildren
                      ? gst.filled === gst.total && gst.total > 0
                        ? 'done'
                        : gst.filled > 0
                          ? 'partial'
                          : 'empty'
                      : gst?.ownFilled
                        ? 'done'
                        : 'empty'
                    return (
                      <span key={gk.id} className="research-branch-subtag" title={gk.title}>
                        <span className={`research-fill-dot is-${gKind}`} aria-hidden="true" />
                        <span className="truncate">{gk.title}</span>
                      </span>
                    )
                  })}
                  {grandKids.length > 4 && (
                    <span className="research-branch-subtag">+{grandKids.length - 4} 项</span>
                  )}
                </div>
              ) : (
                <p className="research-branch-card-excerpt">
                  {excerpt || '尚未填写调研正文'}
                </p>
              )}

              <div className="research-branch-card-foot">
                <span>{grandKids.length > 0 ? `包含 ${grandKids.length} 个下级分支` : '叶节点主题'}</span>
                {editable ? (
                  <span
                    className="research-branch-card-actions"
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => e.stopPropagation()}
                  >
                    {onDuplicate && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        className="h-6 px-1.5 text-[11px]"
                        title="复制此分支及全部下级"
                        aria-label={`复制分支：${child.title}`}
                        onClick={() => onDuplicate(child.id)}
                      >
                        <Copy className="size-3" />
                        复制整支
                      </Button>
                    )}
                    {onDelete && (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy}
                        className="size-6 text-muted-foreground hover:text-destructive"
                        title="删除分支及下级"
                        aria-label={`删除分支：${child.title}`}
                        onClick={() => onDelete(child.id)}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    )}
                  </span>
                ) : (
                  <span className="research-branch-card-open">进入查看 →</span>
                )}
              </div>
            </article>
          )
        })}

        {editable && onAddChild && (
          <button
            type="button"
            disabled={busy}
            className="research-branch-card research-branch-card-add"
            onClick={onAddChild}
          >
            <Plus className="size-4" />
            <span>新增下级分支主题</span>
          </button>
        )}
      </div>
    </section>
  )
}
