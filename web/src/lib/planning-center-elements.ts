import { presetToBlockRows } from '@capability-ui/ppt-slide-skeleton'
import type { FreeSlideItem, SmartBoxNode } from '@capability-ui/ppt-slide-skeleton'
import type { PcContentModel, PcStyleLayout } from './planning-center'

export type CanvasElement = {
  key: string
  label: string
  kind: string
  parent?: string
  hidden: boolean
  node?: SmartBoxNode
  freeItem?: FreeSlideItem
}
export type CanvasElementGroup = { key: string; label: string; elements: CanvasElement[]; keys: string[] }
export type CanvasElementRemoval = {
  label: string
  layoutId?: string
  keys: string[]
  freeItems: { item: FreeSlideItem; index: number }[]
}
export type CanvasElementAction =
  | { type: 'remove'; key: string; label: string; keys: string[] }
  | { type: 'restore'; key: string }
  | { type: 'background'; key: string; remove: boolean }

const names: Record<string, string> = {
  text: '文字', banner: '综述', shape: '形状', graphic: '矢量图', photo: '图片', image: '图片',
  table: '表格', line: '线条', frame: '容器', group: '容器', hstack: '分栏', vstack: '容器',
  repeat: '重复组', 'tier-cards': '卡片组件（含图标）', 'icon-list': '图标要点组件',
  'stage-flow': '流程组件', 'tag-bar': '标签', 'split-bar': '说明条', pill: '胶囊',
}

/** Identity comes from effective node IDs / free IDs, never labels or text. */
export function collectCanvasElements(cm: PcContentModel, layout?: PcStyleLayout | null): CanvasElement[] {
  const result: CanvasElement[] = []
  const visit = (node: SmartBoxNode, parent?: string, hidden = false, root = false) => {
    const removed = hidden || Boolean(cm.hiddenBlocks?.[node.id])
    if (!root) result.push({ key: node.id, parent, hidden: removed, node, kind: names[node.type] || node.type, label: node.label || node.title || names[node.type] || node.id })
    const children = (node.type === 'frame' || node.type === 'repeat') ? cm.blocks?.[node.id]?.children ?? node.children : node.children
    children?.forEach(child => visit(child, root ? undefined : node.id, removed))
  }
  const spec = layout?.smartSpec
  if (spec?.root) visit(spec.root, undefined, false, true)
  else {
    // Legacy row components remain atomic to preserve their native render/export contract.
    for (const row of spec ? presetToBlockRows(spec) : []) for (const col of row.cols) {
      const b = col.block
      result.push({ key: b.id, label: names[b.type] || b.type, kind: names[b.type] || b.type, hidden: Boolean(cm.hiddenBlocks?.[b.id]) })
    }
  }
  for (const item of cm.freeItems || []) result.push({ key: 'free:' + item.id, freeItem: item, label: item.label || names[item.kind] || item.id, kind: names[item.kind] || item.kind, hidden: false })
  return result
}

export function resolveCanvasFieldKey(field: { sourceNodeId?: string; freeItemId?: string }, _cm: PcContentModel, layout?: PcStyleLayout | null): string | undefined {
  if (field.freeItemId) return 'free:' + field.freeItemId
  const id = field.sourceNodeId
  if (!id || layout?.smartSpec?.root) return id
  const blocks = layout?.smartSpec ? presetToBlockRows(layout.smartSpec).flatMap(row => row.cols.map(col => col.block)) : []
  const typeMap: Record<string, string[]> = { headline: ['banner'], items: ['cards', 'steps', 'compare', 'swot'], photo: ['photo'], table: ['table'], tags: ['tags'], heroVal: ['kpi'], heroSub: ['kpi'] }
  return blocks.find(block => block.id === id)?.id || blocks.find(block => typeMap[id]?.includes(block.type))?.id || id
}

export function groupCanvasElements(cm: PcContentModel, layout?: PcStyleLayout | null): CanvasElementGroup[] {
  const elements = collectCanvasElements(cm, layout)
  const byKey = new Map(elements.map(e => [e.key, e]))
  const owner = new Map<string, string>()
  for (const [id, members] of Object.entries(cm.groups || {}).sort(([a], [b]) => a.localeCompare(b))) {
    for (const key of members) if (byKey.has(key)) owner.set(key, 'group:' + id)
  }
  for (const element of elements) if (element.parent && owner.has(element.parent)) owner.set(element.key, owner.get(element.parent)!)
  const bucket = new Map<string, CanvasElementGroup>()
  for (const element of elements) {
    let current: CanvasElement | undefined = element
    let key = element.key
    while (current) {
      if (owner.has(current.key)) { key = owner.get(current.key)!; break }
      const n = current.node
      // Closest decorated container defines a card; structural wrappers stay separate.
      if (n?.children?.length && (n.type === 'group' || n.skin?.bg || n.skin?.gradient || n.skin?.borderWidthPx)) { key = current.key; break }
      current = current.parent ? byKey.get(current.parent) : undefined
    }
    if (!bucket.has(key)) bucket.set(key, { key, label: byKey.get(key)?.label || (key.startsWith('group:') ? '画布组合' : element.label), elements: [], keys: [] })
    const group = bucket.get(key)!
    group.elements.push(element)
    group.keys.push(element.key)
  }
  return [...bucket.values()]
}

/** Archive newly removed members only; group recovery must preserve earlier individual removals. */
export function applyCanvasElementAction(cm: PcContentModel, action: CanvasElementAction, layout?: PcStyleLayout | null): PcContentModel {
  const next = structuredClone(cm)
  const trash = next.elementRemovals ||= {}
  if (action.type === 'background') {
    next.blockSkins ||= {}
    const snapshots = next.backgroundSnapshots ||= {}
    if (action.remove) {
      if (!(action.key in snapshots)) snapshots[action.key] = structuredClone(next.blockSkins[action.key] || {})
      next.blockSkins[action.key] = { ...next.blockSkins[action.key], bg: 'transparent', gradient: { from: 'transparent', to: 'transparent' }, borderColor: 'none', borderWidthPx: 0, shadow: 'none', accentBar: { pos: 'none' } }
    } else if (snapshots[action.key]) {
      next.blockSkins[action.key] = snapshots[action.key]
      delete snapshots[action.key]
    }
    return next
  }
  if (action.type === 'restore') {
    const rawId = action.key.startsWith('element:') ? action.key.slice(8) : undefined
    const entryKey = trash[action.key] ? action.key : rawId ? Object.keys(trash).find(key => trash[key].keys.length === 1 && trash[key].keys[0] === rawId && !trash[key].freeItems.length) || action.key : action.key
    const entry = trash[entryKey]
    if (!entry) {
      if (!action.key.startsWith('element:')) return cm
      const id = action.key.slice(8)
      if (next.hiddenBlocks) delete next.hiddenBlocks[id]
      if (next.v4Form) for (const field of next.v4Form.fields) if (resolveCanvasFieldKey(field, next, layout) === id) field.deleted = false
      return next
    }
    if (entry.layoutId !== layout?.id) return cm
    for (const key of entry.keys) if (next.hiddenBlocks) delete next.hiddenBlocks[key]
    for (const { item, index } of [...entry.freeItems].sort((a, b) => a.index - b.index)) {
      next.freeItems ||= []
      if (!next.freeItems.some(f => f.id === item.id)) next.freeItems.splice(Math.min(index, next.freeItems.length), 0, item)
    }
    delete trash[entryKey]
    if (next.v4Form) for (const field of next.v4Form.fields) {
      if (entry.keys.includes(resolveCanvasFieldKey(field, next, layout) || '') || entry.freeItems.some(e => e.item.id === field.freeItemId)) field.deleted = false
    }
    return next
  }
  if (trash[action.key]) return cm
  const elements = collectCanvasElements(cm, layout)
  const selected = new Set(action.keys)
  for (const element of elements) if (element.parent && selected.has(element.parent)) selected.add(element.key)
  const keys = elements.filter(e => selected.has(e.key) && !e.key.startsWith('free:') && !e.hidden).map(e => e.key)
  const freeItems = (cm.freeItems || []).flatMap((item, index) => selected.has('free:' + item.id) ? [{ item: structuredClone(item), index }] : [])
  if (!keys.length && !freeItems.length) return cm
  trash[action.key] = { label: action.label, layoutId: layout?.id, keys, freeItems }
  next.hiddenBlocks = { ...next.hiddenBlocks, ...Object.fromEntries(keys.map(key => [key, true])) }
  next.freeItems = next.freeItems?.filter(item => !selected.has('free:' + item.id))
  if (next.v4Form) for (const field of next.v4Form.fields) {
    if (selected.has(resolveCanvasFieldKey(field, next, layout) || '')) field.deleted = true
  }
  return next
}
