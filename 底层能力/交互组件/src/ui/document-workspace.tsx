import { useEffect, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { PanelLeft, PanelLeftClose } from 'lucide-react'
import { Button } from './button'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from './sheet'
import { useIsMobile } from '../hooks/use-mobile'
import './document-workspace.css'

export type DocumentWorkspaceProps = {
  directory: ReactNode
  directoryActions?: ReactNode
  directoryHeaderMeta?: ReactNode
  tools?: ReactNode
  stickyBar?: ReactNode
  children: ReactNode
  selectionKey: string
  label?: string
  resizable?: boolean
  viewportFill?: boolean
  contentScrollRef?: Ref<HTMLDivElement>
  storageKey?: string
  defaultWidth?: number
  minWidth?: number
  maxWidth?: number
}

/** One directory instance, with a modal drawer on small screens and optional resizable/viewport-fill desktop panes. */
export function DocumentWorkspace({
  directory,
  directoryActions,
  directoryHeaderMeta,
  tools,
  stickyBar,
  children,
  selectionKey,
  label = '目录',
  resizable = false,
  viewportFill = false,
  contentScrollRef,
  storageKey,
  defaultWidth = 288,
  minWidth = 220,
  maxWidth = 440,
}: DocumentWorkspaceProps) {
  const mobile = useIsMobile()
  const [expanded, setExpanded] = useState(true)
  const [drawer, setDrawer] = useState(false)
  const [lastSelection, setLastSelection] = useState(selectionKey)
  const [dragging, setDragging] = useState(false)
  const [width, setWidth] = useState(() => {
    if (!resizable) return defaultWidth
    if (storageKey) {
      try {
        const saved = Number(localStorage.getItem(storageKey))
        if (Number.isFinite(saved) && saved >= minWidth && saved <= maxWidth) return saved
      } catch {
        /* Ignore unavailable localStorage */
      }
    }
    return defaultWidth
  })

  if (lastSelection !== selectionKey) {
    setLastSelection(selectionKey)
    setDrawer(false)
  }

  useEffect(() => {
    if (!resizable || !storageKey) return
    try {
      localStorage.setItem(storageKey, String(width))
    } catch {
      /* Ignore unavailable localStorage */
    }
  }, [resizable, storageKey, width])

  const startResize = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!resizable) return
    event.preventDefault()
    const startX = event.clientX
    const startW = width
    setDragging(true)
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(minWidth, Math.min(maxWidth, Math.round(startW + (moveEvent.clientX - startX))))
      setWidth(next)
    }
    const onUp = () => {
      setDragging(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const directoryBody = <div className="document-directory-body">{directory}</div>
  const workspaceStyle: CSSProperties | undefined =
    resizable && !mobile && expanded
      ? ({ '--document-directory-width': `${width}px` } as CSSProperties)
      : undefined

  return (
    <div
      className={`document-workspace${resizable ? ' is-resizable' : ''}${viewportFill ? ' is-viewport-fill' : ''}`}
      data-directory={expanded && !mobile ? 'open' : 'closed'}
      style={workspaceStyle}
    >
      {!mobile && expanded && (
        <aside className="document-directory" aria-label={label}>
          <div className="document-directory-heading">
            <div className="document-directory-title-group">
              <h2>{label}</h2>
              {directoryHeaderMeta}
            </div>
            <div>
              {directoryActions}
              <Button size="icon-sm" variant="ghost" aria-label="收起目录" onClick={() => setExpanded(false)}>
                <PanelLeftClose />
              </Button>
            </div>
          </div>
          {directoryBody}
        </aside>
      )}
      {resizable && !mobile && expanded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整目录宽度"
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={width}
          tabIndex={0}
          className={`document-resizer${dragging ? ' is-dragging' : ''}`}
          title="拖动调整目录宽度"
          onMouseDown={startResize}
          onKeyDown={e => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault()
              setWidth(w => Math.max(minWidth, w - 16))
            } else if (e.key === 'ArrowRight') {
              e.preventDefault()
              setWidth(w => Math.min(maxWidth, w + 16))
            }
          }}
        />
      )}
      <div className="document-workspace-content">
        <div className="document-workspace-chrome">
          <div className="document-workspace-toolbar">
            <div className="document-directory-trigger">
              {(mobile || !expanded) && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-expanded={mobile ? drawer : expanded}
                  onClick={() => (mobile ? setDrawer(true) : setExpanded(true))}
                >
                  <PanelLeft />
                  目录
                </Button>
              )}
            </div>
            {tools}
          </div>
          {stickyBar}
        </div>
        {viewportFill ? (
          <div ref={contentScrollRef} className="document-workspace-scroll" data-scroll-pane="true">
            {children}
          </div>
        ) : (
          <div ref={contentScrollRef} className="document-workspace-flow">
            {children}
          </div>
        )}
      </div>
      {mobile && (
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent side="left" className="document-directory-sheet w-full! max-w-none! sm:max-w-sm!">
            <SheetHeader>
              <SheetTitle>{label}</SheetTitle>
              <SheetDescription>选择章节阅读或编辑其内容与下级分支</SheetDescription>
            </SheetHeader>
            <div className="document-directory-sheet-actions">
              {directoryHeaderMeta}
              {directoryActions}
            </div>
            {directoryBody}
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}

export function DocumentSection({
  heading,
  actions,
  children,
  id,
  label,
  className = '',
}: {
  heading: ReactNode
  actions?: ReactNode
  children: ReactNode
  id?: string
  label?: string
  className?: string
}) {
  return (
    <section id={id} aria-label={label} className={'document-section ' + className}>
      <div className="document-section-heading">
        {heading}
        {actions}
      </div>
      {children}
    </section>
  )
}
