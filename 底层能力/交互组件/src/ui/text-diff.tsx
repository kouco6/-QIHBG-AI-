import type { JSONContent } from '@tiptap/core'
import './text-diff.css'

export type DiffLine = {
  type: 'equal' | 'added' | 'removed'
  text: string
}

function inlineText(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'image') return `[图片: ${String(node.attrs?.alt || node.attrs?.title || '图片')}]`
  if (node.type === 'drawio') return '[流程图/Draw.io]'
  if (node.type === 'excalidraw') return '[手绘画板]'
  if (node.type === 'attachment' || node.type === 'pdf' || node.type === 'video' || node.type === 'audio') {
    return `[附件: ${String(node.attrs?.fileName || node.attrs?.title || node.type)}]`
  }
  if (!Array.isArray(node.content)) return ''
  return node.content.map(inlineText).join('')
}

export function extractReadableLines(doc: JSONContent | string | null | undefined): string[] {
  if (!doc) return []
  if (typeof doc === 'string') {
    return doc
      .split(/\r?\n/)
      .map(l => l.trimEnd())
      .filter((l, i, arr) => l.length > 0 || (i > 0 && arr[i - 1].length > 0))
  }
  const lines: string[] = []
  const visit = (node: JSONContent, prefix = '') => {
    const type = node.type || ''
    if (type === 'doc') {
      for (const child of node.content || []) visit(child)
      return
    }
    if (type === 'heading') {
      const level = Number(node.attrs?.level || 2)
      const text = inlineText(node).trim()
      if (text) lines.push(`${'#'.repeat(Math.max(1, Math.min(6, level)))} ${text}`)
      return
    }
    if (type === 'paragraph') {
      const text = inlineText(node).trim()
      if (text) lines.push(prefix + text)
      return
    }
    if (type === 'codeBlock') {
      const text = inlineText(node)
      for (const line of text.split(/\r?\n/)) lines.push('    ' + line)
      return
    }
    if (type === 'blockquote' || type === 'callout' || type === 'researchInstructions') {
      const tag = type === 'researchInstructions' ? '[填写要求] ' : type === 'callout' ? '[提示块] ' : '> '
      for (const child of node.content || []) visit(child, prefix + tag)
      return
    }
    if (type === 'bulletList' || type === 'orderedList' || type === 'taskList') {
      let idx = 1
      for (const item of node.content || []) {
        const bullet = type === 'orderedList' ? `${idx++}. ` : type === 'taskList' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : '• '
        for (const child of item.content || []) visit(child, prefix + bullet)
      }
      return
    }
    if (type === 'table') {
      for (const row of node.content || []) {
        const cells = (row.content || []).map(cell => inlineText(cell).replace(/\s+/g, ' ').trim())
        lines.push(`| ${cells.join(' | ')} |`)
      }
      return
    }
    if (['image', 'drawio', 'excalidraw', 'attachment', 'pdf', 'video', 'audio'].includes(type)) {
      lines.push(prefix + inlineText(node))
      return
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) visit(child, prefix)
    } else {
      const text = inlineText(node).trim()
      if (text) lines.push(prefix + text)
    }
  }
  visit(doc)
  return lines
}

// Compute readable line-level LCS diff (bounded cleanly for very large docs so UI never freezes).
export function computeLineDiff(beforeLines: string[], afterLines: string[]): DiffLine[] {
  const n = beforeLines.length
  const m = afterLines.length
  if (n === 0 && m === 0) return []
  if (n * m > 160000) {
    // Fast prefix/suffix trim fallback for huge tables (>400x400 lines).
    let start = 0
    while (start < n && start < m && beforeLines[start] === afterLines[start]) start++
    let endN = n - 1
    let endM = m - 1
    while (endN >= start && endM >= start && beforeLines[endN] === afterLines[endM]) {
      endN--
      endM--
    }
    const out: DiffLine[] = []
    for (let i = 0; i < start; i++) out.push({ type: 'equal', text: beforeLines[i] })
    for (let i = start; i <= endN; i++) out.push({ type: 'removed', text: beforeLines[i] })
    for (let j = start; j <= endM; j++) out.push({ type: 'added', text: afterLines[j] })
    for (let i = endN + 1; i < n; i++) out.push({ type: 'equal', text: beforeLines[i] })
    return out
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      out.push({ type: 'equal', text: beforeLines[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'removed', text: beforeLines[i] })
      i++
    } else {
      out.push({ type: 'added', text: afterLines[j] })
      j++
    }
  }
  while (i < n) out.push({ type: 'removed', text: beforeLines[i++] })
  while (j < m) out.push({ type: 'added', text: afterLines[j++] })
  return out
}

export function TextDiffView({
  beforeTitle,
  afterTitle,
  beforeLines,
  afterLines,
  beforeLabel = '云端最新内容',
  afterLabel = '我的本地内容',
}: {
  beforeTitle?: string
  afterTitle?: string
  beforeLines: string[]
  afterLines: string[]
  beforeLabel?: string
  afterLabel?: string
}) {
  const diff = computeLineDiff(beforeLines, afterLines)
  const titleChanged = beforeTitle !== undefined && afterTitle !== undefined && beforeTitle !== afterTitle
  const addedCount = diff.filter(d => d.type === 'added').length + (titleChanged ? 1 : 0)
  const removedCount = diff.filter(d => d.type === 'removed').length + (titleChanged ? 1 : 0)

  return (
    <div className="platform-diff">
      <div className="platform-diff-summary">
        <span>
          <strong>{beforeLabel}</strong> → <strong>{afterLabel}</strong>
        </span>
        <span className="platform-diff-counts">
          <em className="is-added">+{addedCount} 处新增</em>
          <em className="is-removed">-{removedCount} 处删改</em>
        </span>
      </div>

      {titleChanged && (
        <div className="platform-diff-title-box">
          <div className="platform-diff-line is-removed">
            <span className="platform-diff-sign">−</span>
            <span>标题：{beforeTitle}</span>
          </div>
          <div className="platform-diff-line is-added">
            <span className="platform-diff-sign">+</span>
            <span>标题：{afterTitle}</span>
          </div>
        </div>
      )}

      <div className="platform-diff-columns">
        <section className="platform-diff-pane" aria-label={beforeLabel}>
          <header>{beforeLabel}</header>
          <div className="platform-diff-body">
            {diff.filter(d => d.type !== 'added').length === 0 ? (
              <p className="platform-diff-empty">（空内容）</p>
            ) : (
              diff
                .filter(d => d.type !== 'added')
                .map((line, idx) => (
                  <div key={idx} className={`platform-diff-line is-${line.type}`}>
                    <span className="platform-diff-sign">{line.type === 'removed' ? '−' : ' '}</span>
                    <span>{line.text}</span>
                  </div>
                ))
            )}
          </div>
        </section>

        <section className="platform-diff-pane" aria-label={afterLabel}>
          <header>{afterLabel}</header>
          <div className="platform-diff-body">
            {diff.filter(d => d.type !== 'removed').length === 0 ? (
              <p className="platform-diff-empty">（空内容）</p>
            ) : (
              diff
                .filter(d => d.type !== 'removed')
                .map((line, idx) => (
                  <div key={idx} className={`platform-diff-line is-${line.type}`}>
                    <span className="platform-diff-sign">{line.type === 'added' ? '+' : ' '}</span>
                    <span>{line.text}</span>
                  </div>
                ))
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
