import type { ReactNode } from 'react'
import { History, LayoutGrid, PanelRightClose, Replace } from 'lucide-react'

export type PlanningSideTab = 'layout' | 'content'

export interface PlanningCenterSidePanelProps {
  readonly open: boolean
  readonly activeTab: PlanningSideTab
  readonly sectionTitle: string
  readonly historyCount: number
  readonly onTabChange: (tab: PlanningSideTab) => void
  readonly onCollapse: () => void
  readonly onOpenHistory: () => void
  readonly layoutContent: ReactNode
  readonly replaceContent: ReactNode
}

/**
 * 右侧可收起「本页版式｜内容替换」双页签悬浮面板（Scheme A · State A & C）。
 * 不保留 WPS 对象属性、绘图、文字格式或排列组合面板。
 */
export function PlanningCenterSidePanel({
  open,
  activeTab,
  sectionTitle,
  historyCount,
  onTabChange,
  onCollapse,
  onOpenHistory,
  layoutContent,
  replaceContent,
}: PlanningCenterSidePanelProps) {
  if (!open) return null

  return (
    <aside className="pc-inspector-col" aria-label="本页版式与内容替换面板">
      {/* 顶部双页签切换 + 收起按钮 */}
      <div className="pc-inspector-head">
        <div role="tablist" aria-label="右侧面板模式切换" className="pc-seg-group min-w-0 flex-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'layout'}
            className={`pc-seg-btn ${activeTab === 'layout' ? 'is-active' : ''}`}
            onClick={() => onTabChange('layout')}
          >
            <span className="inline-flex items-center gap-1.5">
              <LayoutGrid className="size-3.5" />
              本页版式
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'content'}
            className={`pc-seg-btn ${activeTab === 'content' ? 'is-active' : ''}`}
            onClick={() => onTabChange('content')}
          >
            <span className="inline-flex items-center gap-1.5">
              <Replace className="size-3.5" />
              内容替换
            </span>
          </button>
        </div>
        <button
          type="button"
          title="收起右侧面板"
          aria-label="收起右侧面板"
          onClick={onCollapse}
          className="ml-2 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <PanelRightClose className="size-4" />
        </button>
      </div>

      {/* 次级信息条：当前页 + 克制的本页历史入口 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2 text-[11.5px]">
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={sectionTitle}>
          当前页：<strong className="font-semibold text-foreground">{sectionTitle || '未选择'}</strong>
        </span>
        <button
          type="button"
          onClick={onOpenHistory}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-primary transition-colors hover:bg-primary/10"
        >
          <History className="size-3" />
          <span>本页历史</span>
          {historyCount > 0 ? <span className="tabular-nums opacity-80">({historyCount})</span> : null}
        </button>
      </div>

      {/* 内容区：本页版式内置顶部固定筛选与底部分页，内容替换保持独立滚动 */}
      {activeTab === 'layout' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{layoutContent}</div>
      ) : (
        <div className="pc-inspector-scroll">{replaceContent}</div>
      )}
    </aside>
  )
}
