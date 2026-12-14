import { Crosshair, RotateCcw, Trash2 } from 'lucide-react'
import type { PcContentModel } from '@/lib/planning-center'
import type { CanvasElement, CanvasElementAction } from '@/lib/planning-center-elements'

interface PlanningCenterElementControlsProps {
  readonly elements: readonly CanvasElement[]
  readonly contentModel: PcContentModel
  readonly disabled: boolean
  readonly onAction?: (action: CanvasElementAction) => void
  readonly onEdit?: (key: string) => void
  readonly onLocate?: (keys: string[]) => void
}

export function PlanningCenterElementControls({ elements, contentModel, disabled, onAction, onLocate, onEdit }: PlanningCenterElementControlsProps) {
  return <div className="col-span-full divide-y divide-border/60 border-t border-border/60">
    {elements.map(element => <div key={element.key} data-content-element={element.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <span className="rounded-md bg-muted px-2 py-1 text-muted-foreground">{element.kind}</span>
        <span className="break-words text-foreground">{element.label}</span>
        {element.hidden ? <span className="text-muted-foreground">已移除</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={element.hidden} aria-label={'定位元素：' + element.label} onClick={() => onLocate?.([element.key])} className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary disabled:opacity-40"><Crosshair className="size-3" />定位</button>
        {!disabled && !element.hidden && onEdit ? <button type="button" className="text-muted-foreground hover:text-primary" onClick={() => onEdit(element.key)}>{element.node?.iconId || element.node?.type === 'graphic' ? '编辑图标' : '编辑样式'}</button> : null}
        {!disabled && !element.hidden && element.node && ['frame', 'group'].includes(element.node.type) ? <button type="button" className="text-muted-foreground hover:text-primary" onClick={() => onAction?.({ type: 'background', key: element.key, remove: !contentModel.backgroundSnapshots?.[element.key] })}>{contentModel.backgroundSnapshots?.[element.key] ? '恢复背景' : '移除背景'}</button> : null}
        {!disabled ? <button type="button" aria-label={(element.hidden ? '恢复元素：' : '删除元素：') + element.label} className="inline-flex items-center gap-1 text-muted-foreground hover:text-destructive" onClick={() => onAction?.(element.hidden ? { type: 'restore', key: 'element:' + element.key } : { type: 'remove', key: 'element:' + element.key, label: element.label, keys: [element.key] })}>{element.hidden ? <RotateCcw className="size-3" /> : <Trash2 className="size-3" />}{element.hidden ? '恢复' : '删除单个元素'}</button> : null}
      </div>
    </div>)}
  </div>
}
