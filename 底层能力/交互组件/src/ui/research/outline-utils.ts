import type { JSONContent } from '@tiptap/core'
import { isResearchInstruction, researchFinalContent } from './instructions'

const MEDIA_TYPES = new Set([
  'image',
  'video',
  'audio',
  'attachment',
  'drawio',
  'excalidraw',
  'embed',
  'youtube',
  'mathBlock',
  'mathInline',
])

export type OutlineNodeLike = {
  id: string
  parent: string | null
  position: number
  title: string
  content: JSONContent
  requirements?: string
}

export type OutlineNodeStats = {
  filled: number
  total: number
  ownFilled: boolean
  hasChildren: boolean
  childrenCount: number
  chapterIdx: number
}

export type ResearchOutlineMeta<T extends OutlineNodeLike> = {
  numMap: Map<string, string>
  depthMap: Map<string, number>
  statsMap: Map<string, OutlineNodeStats>
  childrenMap: Map<string | null, T[]>
  nodeMap: Map<string, T>
  flatOrder: string[]
  globalStats: { filled: number; total: number }
  pathOf: (id: string) => T[]
  subtreeOf: (id: string) => { node: T; relDepth: number }[]
}

/** Exact frontend parity with backend/research_content.py has_content(). */
export function researchNodeHasFindings(node: JSONContent | null | undefined): boolean {
  if (!node) return false
  if (node.type === 'tableHeader' || isResearchInstruction(node)) return false
  if (typeof node.text === 'string' && node.text.trim().length > 0) return true
  if (node.type && MEDIA_TYPES.has(node.type)) return true
  return Array.isArray(node.content) && node.content.some(child => researchNodeHasFindings(child))
}

/** Whether a node has any own findings, guidance callout, table, or media (not a pure empty grouping header). */
export function researchNodeHasOwnScaffold(content: JSONContent | null | undefined, requirements?: string): boolean {
  if (requirements && requirements.trim().length > 0) return true
  if (!content?.content?.length) return false
  return content.content.some(child => {
    if (child.type === 'paragraph') {
      return Array.isArray(child.content) && child.content.some(inline =>
        (typeof inline.text === 'string' && inline.text.trim().length > 0) ||
        (inline.type && MEDIA_TYPES.has(inline.type)),
      )
    }
    return true
  })
}

function collectPlainText(node: JSONContent | null | undefined, out: string[]): void {
  if (!node) return
  if (node.type === 'tableHeader') return
  if (typeof node.text === 'string' && node.text.trim()) {
    out.push(node.text.trim())
    return
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectPlainText(child, out)
  }
}

/** Plain-text excerpt for branch cards: prefers real findings, falls back to guidance preview. */
export function researchNodeExcerpt(content: JSONContent | null | undefined, requirements?: string, maxLen = 110): string {
  if (content) {
    const cleaned = researchFinalContent(content)
    const parts: string[] = []
    collectPlainText(cleaned, parts)
    const findingText = parts.join(' ').replace(/\s+/g, ' ').trim()
    if (findingText) {
      return findingText.length > maxLen ? `${findingText.slice(0, maxLen)}…` : findingText
    }
  }
  const guideParts: string[] = []
  if (content?.content) {
    for (const child of content.content) {
      if (isResearchInstruction(child)) collectPlainText(child, guideParts)
    }
  }
  const guideText = (guideParts.join(' ').replace(/^填写要求\s*/, '') || requirements || '').replace(/\s+/g, ' ').trim()
  if (guideText) {
    const prefixed = `要求：${guideText}`
    return prefixed.length > maxLen ? `${prefixed.slice(0, maxLen)}…` : prefixed
  }
  return ''
}

export function buildResearchOutlineMeta<T extends OutlineNodeLike>(nodes: T[]): ResearchOutlineMeta<T> {
  const nodeMap = new Map<string, T>()
  const childrenMap = new Map<string | null, T[]>()
  for (const n of nodes) nodeMap.set(n.id, n)

  for (const n of nodes) {
    const parentKey = n.parent && nodeMap.has(n.parent) ? n.parent : null
    const list = childrenMap.get(parentKey)
    if (list) list.push(n)
    else childrenMap.set(parentKey, [n])
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  }

  const numMap = new Map<string, string>()
  const depthMap = new Map<string, number>()
  const statsMap = new Map<string, OutlineNodeStats>()
  const flatOrder: string[] = []
  const visited = new Set<string>()

  const walk = (parentId: string | null, prefix: string, depth: number, topIdx: number) => {
    const kids = childrenMap.get(parentId) || []
    kids.forEach((node, idx) => {
      if (visited.has(node.id)) return
      visited.add(node.id)
      const num = prefix ? `${prefix}.${idx + 1}` : `${idx + 1}`
      const chapterIdx = depth === 0 ? idx : topIdx
      numMap.set(node.id, num)
      depthMap.set(node.id, depth)
      flatOrder.push(node.id)
      const directKids = childrenMap.get(node.id) || []
      const ownFilled = researchNodeHasFindings(node.content)
      if (directKids.length > 0) {
        walk(node.id, num, depth + 1, chapterIdx)
        let filled = 0
        let total = 0
        for (const child of directKids) {
          const cst = statsMap.get(child.id)
          if (cst) {
            filled += cst.filled
            total += cst.total
          }
        }
        statsMap.set(node.id, {
          filled,
          total,
          ownFilled,
          hasChildren: true,
          childrenCount: directKids.length,
          chapterIdx,
        })
      } else {
        statsMap.set(node.id, {
          filled: ownFilled ? 1 : 0,
          total: 1,
          ownFilled,
          hasChildren: false,
          childrenCount: 0,
          chapterIdx,
        })
      }
    })
  }

  walk(null, '', 0, 0)

  let globalFilled = 0
  let globalTotal = 0
  for (const root of childrenMap.get(null) || []) {
    const st = statsMap.get(root.id)
    if (st) {
      globalFilled += st.filled
      globalTotal += st.total
    }
  }

  const pathOf = (id: string): T[] => {
    const path: T[] = []
    let cur = nodeMap.get(id)
    const guard = new Set<string>()
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id)
      path.unshift(cur)
      cur = cur.parent ? nodeMap.get(cur.parent) : undefined
    }
    return path
  }

  const subtreeOf = (id: string): { node: T; relDepth: number }[] => {
    const start = nodeMap.get(id)
    if (!start) return []
    const out: { node: T; relDepth: number }[] = []
    const guard = new Set<string>()
    const collect = (node: T, relDepth: number) => {
      if (guard.has(node.id)) return
      guard.add(node.id)
      out.push({ node, relDepth })
      for (const child of childrenMap.get(node.id) || []) {
        collect(child, relDepth + 1)
      }
    }
    collect(start, 0)
    return out
  }

  return {
    numMap,
    depthMap,
    statsMap,
    childrenMap,
    nodeMap,
    flatOrder,
    globalStats: { filled: globalFilled, total: globalTotal },
    pathOf,
    subtreeOf,
  }
}
