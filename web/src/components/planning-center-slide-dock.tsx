import type { ComponentProps } from 'react'
import { ChevronLeft, ChevronRight, Film, LayoutGrid, Maximize2, Minimize2, Play } from 'lucide-react'

type SlideDockButtonProps = Readonly<ComponentProps<'button'> & { label: string }>

function SlideDockButton({ label, className = '', ...props }: SlideDockButtonProps) {
  return (
    <button
      {...props}
      type="button"
      aria-label={label}
      title={label}
      className={`pc-dock-btn ${className}`}
    />
  )
}

export type CanvasViewZoom = 'fit' | 75 | 100 | 125

export interface PlanningCenterSlideDockProps {
  readonly pageIndicator: string
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly canPresent: boolean
  readonly viewZoom: CanvasViewZoom
  readonly filmstripOpen: boolean
  readonly overviewOpen: boolean
  readonly fullscreen: boolean
  readonly onViewZoomChange: (zoom: CanvasViewZoom) => void
  readonly onPrevious: () => void
  readonly onNext: () => void
  readonly onFilmstripToggle: () => void
  readonly onOverviewToggle: () => void
  readonly onFullscreenToggle: () => void
  readonly onPresent: () => void
}

const ZOOM_STEPS: readonly CanvasViewZoom[] = ['fit', 75, 100, 125]

function formatZoomLabel(zoom: CanvasViewZoom): string {
  return zoom === 'fit' ? '适配 100%' : `${zoom}%`
}

/**
 * 底部固定紧凑控制条（Scheme A）：
 * 提供页码、上一页 / 下一页、画布视图适配、缩略图条、总览、全屏与放映。
 * 不保留「+ 插入自由元素」入口，视图缩放仅调整画布视口显示比例，不编辑元素几何。
 */
export function PlanningCenterSlideDock({
  pageIndicator,
  canGoBack,
  canGoForward,
  canPresent,
  viewZoom,
  filmstripOpen,
  overviewOpen,
  fullscreen,
  onViewZoomChange,
  onPrevious,
  onNext,
  onFilmstripToggle,
  onOverviewToggle,
  onFullscreenToggle,
  onPresent,
}: PlanningCenterSlideDockProps) {
  const cycleZoom = () => {
    const idx = ZOOM_STEPS.indexOf(viewZoom)
    const next = ZOOM_STEPS[(idx + 1) % ZOOM_STEPS.length]
    onViewZoomChange(next)
  }

  return (
    <div className="pc-floating-dock" role="toolbar" aria-label="幻灯片翻页与预览控制">
      <SlideDockButton label="上一页" disabled={!canGoBack} onClick={onPrevious}>
        <ChevronLeft className="size-4" aria-hidden="true" />
      </SlideDockButton>
      <span className="pc-dock-counter" aria-live="polite">{pageIndicator}</span>
      <SlideDockButton label="下一页" disabled={!canGoForward} onClick={onNext}>
        <ChevronRight className="size-4" aria-hidden="true" />
      </SlideDockButton>
      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />
      <button
        type="button"
        title="切换画布视图比例（仅视图适配，不改变版式尺寸）"
        aria-label={`画布视图缩放：${formatZoomLabel(viewZoom)}`}
        onClick={cycleZoom}
        className="inline-flex h-7 shrink-0 items-center rounded-md px-2 text-xs font-medium text-muted-foreground tabular-nums transition-colors hover:bg-muted hover:text-foreground"
      >
        {formatZoomLabel(viewZoom)}
      </button>
      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden="true" />
      <SlideDockButton label="缩略图" aria-pressed={filmstripOpen} onClick={onFilmstripToggle}>
        <Film className="size-4" aria-hidden="true" />
      </SlideDockButton>
      <SlideDockButton label="总览" aria-pressed={overviewOpen} onClick={onOverviewToggle}>
        <LayoutGrid className="size-4" aria-hidden="true" />
      </SlideDockButton>
      <SlideDockButton label={fullscreen ? '退出全屏' : '全屏预览'} aria-pressed={fullscreen} onClick={onFullscreenToggle}>
        {fullscreen ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}
      </SlideDockButton>
      <button
        type="button"
        disabled={!canPresent}
        onClick={onPresent}
        aria-label="放映"
        title="从当前页放映"
        className="pc-dock-present-pill"
      >
        <Play className="size-3.5" aria-hidden="true" />
        <span>放映</span>
      </button>
    </div>
  )
}
