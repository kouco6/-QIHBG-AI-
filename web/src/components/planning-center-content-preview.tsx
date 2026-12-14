import { useLayoutEffect, useRef, type ReactNode } from 'react'

interface PlanningCenterContentPreviewProps {
  readonly children: ReactNode
  readonly selectedKeys: readonly string[]
}

export function PlanningCenterContentPreview({ children, selectedKeys }: PlanningCenterContentPreviewProps) {
  const host = useRef<HTMLDivElement>(null)
  const outline = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = host.current
    const box = outline.current
    if (!root || !box) return
    const measure = () => {
      const bounds = root.getBoundingClientRect()
      const rectangles = selectedKeys.flatMap(key => {
        const attribute = key.startsWith('free:') ? 'data-free-item-id' : 'data-smart-block-id'
        const id = key.startsWith('free:') ? key.slice(5) : key
        return [...root.querySelectorAll<HTMLElement>('[' + attribute + ']')]
          .filter(element => element.getAttribute(attribute) === id)
          .map(element => element.getBoundingClientRect())
          .filter(rect => rect.width > 0 && rect.height > 0)
      })
      box.hidden = rectangles.length === 0
      if (!rectangles.length) return
      const left = Math.max(0, Math.min(...rectangles.map(rect => rect.left)) - bounds.left)
      const top = Math.max(0, Math.min(...rectangles.map(rect => rect.top)) - bounds.top)
      box.style.left = left + 'px'
      box.style.top = top + 'px'
      box.style.width = Math.min(bounds.width - left, Math.max(...rectangles.map(rect => rect.right)) - bounds.left - left) + 'px'
      box.style.height = Math.min(bounds.height - top, Math.max(...rectangles.map(rect => rect.bottom)) - bounds.top - top) + 'px'
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(root)
    return () => resize.disconnect()
  }, [children, selectedKeys])
  return <div ref={host} className="relative aspect-video w-full overflow-hidden rounded-lg border border-border">
    {children}
    <div ref={outline} hidden aria-label="预览选中范围" className="pointer-events-none absolute z-50 rounded border-2 border-primary" />
  </div>
}
