import {
  collectEffectiveBoxNodes,
  findEffectiveBoxNode,
  type SmartBoxNode,
  type SmartTextRun,
} from '@capability-ui/ppt-slide-skeleton'
import type {
  PcContentModel,
  PcLayoutSnapshot,
  PcStyleLayout,
  PcTableData,
} from './planning-center'

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T
}

function joinRuns(runs?: SmartTextRun[]): string {
  if (!runs || !runs.length) return ''
  return runs.map(r => r.text || '').join('').trim()
}

function hasTableContent(table?: PcTableData | null): boolean {
  if (!table) return false
  const rows = table.rows || []
  return rows.some(r => Array.isArray(r) && r.some(c => String(c || '').trim().length > 0))
}

function isSameTable(a?: PcTableData | null, defHeaders?: string[], defRows?: string[][]): boolean {
  if (!a || !defHeaders || !defHeaders.length) return false
  const ah = a.headers || []
  const ar = a.rows || []
  if (ah.length !== defHeaders.length) return false
  if (ah.some((h, i) => String(h || '').trim() !== String(defHeaders[i] || '').trim())) return false
  const br = defRows || []
  if (ar.length !== br.length) return false
  for (let r = 0; r < ar.length; r += 1) {
    const rowA = ar[r] || []
    const rowB = br[r] || []
    if (rowA.length !== rowB.length) return false
    for (let c = 0; c < rowA.length; c += 1) {
      if (String(rowA[c] || '').trim() !== String(rowB[c] || '').trim()) return false
    }
  }
  return true
}

function isLegacySeededStandardsTable(table?: PcTableData | null): boolean {
  if (!table?.headers?.length) return false
  const h = table.headers.map(x => String(x || '').trim())
  if (h.length === 4 && h[0] === '竞争力维度' && h[1] === '目标等级' && h[2] === '当前基线' && h[3] === '核心达标措施') {
    return true
  }
  return false
}

function isSameNormalizedStandardsTable(table?: PcTableData | null, node?: SmartBoxNode | null): boolean {
  if (!table?.headers?.length || !table.rows?.length || !node?.headers?.length || !node.rows?.length) return false
  if (table.headers.length !== 6 || node.headers.length !== 6) return false
  if (table.rows.length !== node.rows.length) return false
  // Match whether「等级评估」is at col 1 or col 5
  const hA = table.headers.map(x => String(x || '').trim())
  const hB = node.headers.map(x => String(x || '').trim())
  if (hA[0] !== hB[0]) return false
  const sameOrder = isSameTable(table, hB, node.rows)
  if (sameOrder) return true
  if (hA[1] === hB[5] && hA[2] === hB[1] && hA[3] === hB[2] && hA[4] === hB[3] && hA[5] === hB[4]) {
    return table.rows.every((r, ri) => {
      const nr = node.rows![ri] || []
      return (
        String(r[0] || '').trim() === String(nr[0] || '').trim() &&
        String(r[1] || '').trim() === String(nr[5] || '').trim() &&
        String(r[2] || '').trim() === String(nr[1] || '').trim() &&
        String(r[3] || '').trim() === String(nr[2] || '').trim() &&
        String(r[4] || '').trim() === String(nr[3] || '').trim() &&
        String(r[5] || '').trim() === String(nr[4] || '').trim()
      )
    })
  }
  return false
}

function hasRealBlockEdits(cm: PcContentModel, layout?: PcStyleLayout | null): boolean {
  if (!cm.blocks || Object.keys(cm.blocks).length === 0) return false
  const root = layout?.smartSpec?.root
  const nodeMap = root ? new Map(collectEffectiveBoxNodes(root).map(n => [n.id, n])) : null

  for (const [nid, ov] of Object.entries(cm.blocks)) {
    if (!ov || typeof ov !== 'object') continue
    const tpl = nodeMap?.get(nid)
    if (ov.children && ov.children.length > 0) {
      if (!tpl?.children || JSON.stringify(ov.children) !== JSON.stringify(tpl.children)) return true
    }
    if (ov.runs && ov.runs.length > 0) {
      const ovTxt = joinRuns(ov.runs)
      const tplTxt = tpl ? (tpl.runs?.length ? joinRuns(tpl.runs) : String(tpl.text || '').trim()) : ''
      if (ovTxt && ovTxt !== tplTxt) return true
    } else if (typeof ov.text === 'string' && ov.text.trim().length > 0) {
      const tplTxt = tpl ? (tpl.runs?.length ? joinRuns(tpl.runs) : String(tpl.text || '').trim()) : ''
      if (ov.text.trim() !== tplTxt) return true
    }
    if (typeof ov.title === 'string' && ov.title.trim().length > 0) {
      const tplTitle = String(tpl?.title || '').trim()
      if (ov.title.trim() !== tplTitle) return true
    }
    if (ov.items && ov.items.length > 0) {
      const sig = (arr: { title?: string; metric?: string; desc?: string }[]) =>
        arr.map(x => `${String(x.title || '').trim()}|${String(x.metric || '').trim()}|${String(x.desc || '').trim()}`).join('\n')
      if (!tpl?.items?.length || sig(ov.items) !== sig(tpl.items)) return true
    }
    if (ov.tags && ov.tags.length > 0) {
      const a = ov.tags.map(t => t.trim()).filter(Boolean).join('|')
      const b = (tpl?.tags || []).map(t => t.trim()).filter(Boolean).join('|')
      if (a && a !== b) return true
    }
    if ((ov.headers && ov.headers.length > 0) || (ov.rows && ov.rows.length > 0)) {
      if (!tpl || !isSameTable({ headers: ov.headers || tpl.headers, rows: ov.rows || [] }, tpl.headers, tpl.rows)) {
        if (!tpl || !isSameNormalizedStandardsTable({ headers: ov.headers || tpl.headers, rows: ov.rows || [] }, tpl)) {
          return true
        }
      }
    }
    if (ov.iconId && ov.iconId !== (tpl?.iconId || '')) return true
    if (ov.overlayTitle && ov.overlayTitle !== (tpl?.overlayTitle || '')) return true
  }
  return false
}

/** Check whether the user actually edited content/styles/media on the current layout (ignores untouched template samples & seeded defaults). */
export function hasEditedLayoutContent(
  cm: PcContentModel | undefined,
  table: PcTableData | undefined,
  layout?: PcStyleLayout | null,
): boolean {
  if (cm) {
    if (hasRealBlockEdits(cm, layout)) return true
    if (cm.blockSkins && Object.keys(cm.blockSkins).length > 0) return true
    if (cm.images && Object.keys(cm.images).length > 0) return true
    if (Array.isArray(cm.freeItems) && cm.freeItems.length > 0) return true
    if (Object.keys(cm.elementRemovals || {}).length || Object.keys(cm.backgroundSnapshots || {}).length) return true
    if (cm.hiddenBlocks && Object.keys(cm.hiddenBlocks).length > 0) return true
    const def = layout?.smartSpec?.defaultContent
    if (typeof cm.headline === 'string' && cm.headline.trim().length > 0) {
      const defHl = String(def?.headline || '').trim()
      const rootSum = layout?.smartSpec?.root
        ? collectEffectiveBoxNodes(layout.smartSpec.root).find(n => n.semanticRole === 'summary')
        : undefined
      const rootSumTxt = rootSum ? (rootSum.runs?.length ? joinRuns(rootSum.runs) : String(rootSum.text || '').trim()) : ''
      if (cm.headline.trim() !== defHl && cm.headline.trim() !== rootSumTxt) return true
    }
    if (typeof cm.heroVal === 'string' && cm.heroVal.trim().length > 0 && cm.heroVal.trim() !== String(def?.heroVal || '').trim()) return true
    if (typeof cm.heroSub === 'string' && cm.heroSub.trim().length > 0 && cm.heroSub.trim() !== String(def?.heroSub || '').trim()) return true
    if (Array.isArray(cm.items) && cm.items.length > 0) {
      const defItems = def?.items || []
      const sig = (arr: { title?: string; metric?: string; desc?: string }[]) =>
        arr.map(x => `${String(x.title || '').trim()}|${String(x.metric || '').trim()}|${String(x.desc || '').trim()}`).join('\n')
      if (!defItems.length || sig(cm.items) !== sig(defItems)) return true
    }
  }
  if (hasTableContent(table)) {
    if (isLegacySeededStandardsTable(table)) return false
    const def = layout?.smartSpec?.defaultContent
    if (def?.tableHeaders?.length && isSameTable(table, def.tableHeaders, def.tableRows)) {
      return false
    }
    if (layout?.smartSpec?.root) {
      const tblNode = collectEffectiveBoxNodes(layout.smartSpec.root).find(n => n.type === 'table')
      if (tblNode?.headers?.length && (isSameTable(table, tblNode.headers, tblNode.rows) || isSameNormalizedStandardsTable(table, tblNode))) {
        return false
      }
    }
    return true
  }
  return false
}

/** Capture all layout-scoped content (excluding page title & nested snapshots). */
export function captureLayoutSnapshot(
  cm: PcContentModel,
  table: PcTableData,
  layoutName?: string,
): PcLayoutSnapshot {
  const snap: PcLayoutSnapshot = {
    layoutName: layoutName || undefined,
    savedAt: new Date().toISOString(),
  }
  if (cm.blocks && Object.keys(cm.blocks).length > 0) snap.blocks = deepClone(cm.blocks)
  if (cm.blockSkins && Object.keys(cm.blockSkins).length > 0) snap.blockSkins = deepClone(cm.blockSkins)
  if (cm.images && Object.keys(cm.images).length > 0) snap.images = deepClone(cm.images)
  if (cm.freeItems && cm.freeItems.length > 0) snap.freeItems = deepClone(cm.freeItems)
  if (cm.groups) snap.groups = deepClone(cm.groups)
  if (cm.elementRemovals) snap.elementRemovals = deepClone(cm.elementRemovals)
  if (cm.backgroundSnapshots) snap.backgroundSnapshots = deepClone(cm.backgroundSnapshots)
  if (cm.hiddenBlocks && Object.keys(cm.hiddenBlocks).length > 0) snap.hiddenBlocks = deepClone(cm.hiddenBlocks)
  if (cm.headline) snap.headline = cm.headline
  if (cm.heroVal) snap.heroVal = cm.heroVal
  if (cm.heroSub) snap.heroSub = cm.heroSub
  if (cm.items && cm.items.length > 0) snap.items = deepClone(cm.items)
  if (hasTableContent(table)) snap.table = deepClone(table)
  return snap
}

/**
 * Per-layout independent draft swap:
 * - Page title (`section.title`) stays shared across layouts.
 * - All layout-scoped edits (text, cards, table, images, icons, local blockSkins) are archived under `layoutSnapshots[fromLayout.id]`
 *   if and only if the user actually modified something.
 * - If `toLayout` already has a saved snapshot, restore it 100%; otherwise show `toLayout`'s clean template sample.
 */
export function switchLayoutContentState(
  prevCm: PcContentModel,
  prevTable: PcTableData,
  fromLayout: PcStyleLayout | null,
  toLayout: PcStyleLayout | null,
): {
  nextCm: PcContentModel
  nextTable: PcTableData
  savedPrev: boolean
  restoredNext: boolean
} {
  const snapshots: Record<string, PcLayoutSnapshot> = deepClone(prevCm.layoutSnapshots || {})
  let savedPrev = false
  let restoredNext = false

  if (fromLayout?.id && fromLayout.id !== toLayout?.id && hasEditedLayoutContent(prevCm, prevTable, fromLayout)) {
    snapshots[fromLayout.id] = captureLayoutSnapshot(prevCm, prevTable, fromLayout.name)
    savedPrev = true
  }

  // Page-level preserved fields (title, cover meta, global style flags, V4.0 structured content form)
  const baseCm: PcContentModel = {}
  if (prevCm.title !== undefined) baseCm.title = prevCm.title
  if (prevCm.coverTags !== undefined) baseCm.coverTags = prevCm.coverTags
  if (prevCm.coverMeta !== undefined) baseCm.coverMeta = prevCm.coverMeta
  if (prevCm.style !== undefined) baseCm.style = deepClone(prevCm.style)
  if (prevCm.extra !== undefined) baseCm.extra = deepClone(prevCm.extra)
  if (prevCm.v4Form !== undefined) baseCm.v4Form = deepClone(prevCm.v4Form)

  const targetId = toLayout?.id || ''
  const targetSnap = targetId ? snapshots[targetId] : undefined
  let nextTable: PcTableData = {}

  if (targetSnap) {
    restoredNext = true
    if (targetSnap.blocks) baseCm.blocks = deepClone(targetSnap.blocks)
    if (targetSnap.blockSkins) baseCm.blockSkins = deepClone(targetSnap.blockSkins)
    if (targetSnap.images) baseCm.images = deepClone(targetSnap.images)
    if (targetSnap.freeItems) baseCm.freeItems = deepClone(targetSnap.freeItems)
    if (targetSnap.groups) baseCm.groups = deepClone(targetSnap.groups)
    if (targetSnap.elementRemovals) baseCm.elementRemovals = deepClone(targetSnap.elementRemovals)
    if (targetSnap.backgroundSnapshots) baseCm.backgroundSnapshots = deepClone(targetSnap.backgroundSnapshots)
    if (targetSnap.hiddenBlocks) baseCm.hiddenBlocks = deepClone(targetSnap.hiddenBlocks)
    if (targetSnap.headline !== undefined) baseCm.headline = targetSnap.headline
    if (targetSnap.heroVal !== undefined) baseCm.heroVal = targetSnap.heroVal
    if (targetSnap.heroSub !== undefined) baseCm.heroSub = targetSnap.heroSub
    if (targetSnap.items) baseCm.items = deepClone(targetSnap.items)
    if (targetSnap.table) nextTable = deepClone(targetSnap.table)
    delete snapshots[targetId]
  }

  if (Object.keys(snapshots).length > 0) {
    baseCm.layoutSnapshots = snapshots
  }

  return { nextCm: baseCm, nextTable, savedPrev, restoredNext }
}

export type SnapshotReuseText = {
  id: string
  label: string
  text: string
}

export type SnapshotReuseImage = {
  key: string
  mediaId: string
  filename: string
  url: string
  tint?: boolean
}

export type SnapshotReuseBundle = {
  layoutId: string
  layoutName: string
  savedAt: string
  texts: SnapshotReuseText[]
  table: PcTableData | null
  images: SnapshotReuseImage[]
}

function collectTextsFromRepeatChild(node: SmartBoxNode, prefix: string, push: (label: string, text: string) => void) {
  if (node.text?.trim()) push(node.label || prefix, node.text.trim())
  const joined = joinRuns(node.runs)
  if (joined) push(node.label || prefix, joined)
  if (node.title?.trim() && node.type !== 'frame') push(node.label || prefix, node.title.trim())
  if (node.overlayTitle?.trim()) push(`${node.label || prefix} · 浮标`, node.overlayTitle.trim())
  if (node.children?.length) {
    node.children.forEach((ch, idx) => collectTextsFromRepeatChild(ch, `${prefix} ${idx + 1}`, push))
  }
}

/** Extract clean, deduplicated texts, tables, and uploaded images from a saved layout snapshot for one-click reuse. */
export function extractSnapshotReuseData(
  layoutId: string,
  snap: PcLayoutSnapshot,
  layout?: PcStyleLayout | null,
): SnapshotReuseBundle {
  const texts: SnapshotReuseText[] = []
  const seenText = new Set<string>()
  const pushText = (label: string, raw: string | undefined) => {
    const clean = String(raw || '').trim()
    if (!clean) return
    if (seenText.has(clean)) return
    seenText.add(clean)
    texts.push({ id: `${layoutId}-${texts.length}`, label, text: clean })
  }

  const root = layout?.smartSpec?.root || null
  if (snap.blocks) {
    for (const [nodeId, ov] of Object.entries(snap.blocks)) {
      const node = root ? findEffectiveBoxNode(root, nodeId, snap.blocks) : null
      const baseLbl = node?.label || node?.title || '区块'
      if (ov.title?.trim()) pushText(`${baseLbl} · 标题`, ov.title)
      if (ov.text?.trim()) pushText(baseLbl, ov.text)
      const runsTxt = joinRuns(ov.runs)
      if (runsTxt) pushText(baseLbl, runsTxt)
      if (ov.overlayTitle?.trim()) pushText(`${baseLbl} · 图片浮标`, ov.overlayTitle)
      if (ov.tags?.length) pushText(`${baseLbl} · 标签`, ov.tags.filter(Boolean).join(' / '))
      if (ov.items?.length) {
        ov.items.forEach((it, idx) => {
          const parts = [it.badge, it.title, it.metric, it.desc].map(x => String(x || '').trim()).filter(Boolean)
          if (parts.length) {
            pushText(`${baseLbl} · 第 ${idx + 1} 项`, parts.join('\n'))
          }
        })
      }
      if (ov.children?.length) {
        ov.children.forEach((ch, idx) => collectTextsFromRepeatChild(ch, `${baseLbl} 卡片 ${idx + 1}`, pushText))
      }
    }
  }

  if (snap.headline?.trim()) pushText('核心综述', snap.headline)
  if (snap.heroVal?.trim() || snap.heroSub?.trim()) {
    pushText('核心大指标', [snap.heroVal, snap.heroSub].filter(Boolean).join(' — '))
  }
  if (snap.items?.length) {
    snap.items.forEach((it, idx) => {
      const parts = [it.title, it.metric, it.desc].map(x => String(x || '').trim()).filter(Boolean)
      if (parts.length) pushText(`模块 ${idx + 1}`, parts.join('\n'))
    })
  }

  const images: SnapshotReuseImage[] = []
  if (snap.images) {
    for (const [key, img] of Object.entries(snap.images)) {
      if (img?.url) {
        images.push({
          key,
          mediaId: img.mediaId,
          filename: img.filename || '已上传图片',
          url: img.url,
          tint: img.tint,
        })
      }
    }
  }

  if (snap.freeItems?.length) {
    snap.freeItems.forEach((fi, idx) => {
      if ((fi.kind === 'text' || fi.kind === 'pill') && fi.text?.trim()) {
        pushText(fi.kind === 'pill' ? `自由胶囊 ${idx + 1}` : `自由文本框 ${idx + 1}`, fi.text)
      }
      if (fi.kind === 'image' && fi.url && fi.mediaId) {
        images.push({
          key: `free:${fi.id}`,
          mediaId: fi.mediaId,
          filename: fi.filename || `自由悬浮图 ${idx + 1}`,
          url: fi.url,
        })
      }
    })
  }

  return {
    layoutId,
    layoutName: (layout?.name || snap.layoutName || '历史版式').replace(/^自适应\s*·\s*/, ''),
    savedAt: snap.savedAt || '',
    texts,
    table: hasTableContent(snap.table) ? snap.table! : null,
    images,
  }
}
