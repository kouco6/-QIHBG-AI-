import { useEffect, useMemo, useRef } from 'react'
import { Bold, Eraser, Highlighter } from 'lucide-react'
import type { SmartTextRun } from '@capability-ui/ppt-box-tree'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Merge adjacent runs that share identical formatting so the underlying OOXML & canvas tree stays clean. */
function normalizeRuns(runs: SmartTextRun[]): SmartTextRun[] {
  const out: SmartTextRun[] = []
  for (const r of runs) {
    if (!r.text) continue
    const prev = out[out.length - 1]
    if (
      prev &&
      Boolean(prev.bold) === Boolean(r.bold) &&
      (prev.color || '') === (r.color || '') &&
      (prev.pt || 0) === (r.pt || 0)
    ) {
      prev.text += r.text
    } else {
      out.push({ ...r })
    }
  }
  return out
}

function serializeRunsKey(runs: SmartTextRun[]): string {
  return runs.map(r => `${r.bold ? 'B' : ''}|${r.color || ''}|${r.pt || ''}:${r.text}`).join('\u0001')
}

function runsToHtml(runs: SmartTextRun[], baseColor: string): string {
  if (!runs.length) return ''
  return runs
    .map(r => {
      const isAccent = Boolean(r.color && r.color !== baseColor && r.color !== 'dk1' && r.color !== 'muted')
      const isBold = Boolean(r.bold)
      const safe = escapeHtml(r.text || '').replace(/\n/g, '<br/>')
      if (!isBold && !isAccent) return safe
      const cls = isAccent
        ? 'font-bold text-primary'
        : 'font-bold text-foreground'
      const clrAttr = isAccent ? ` data-color="${escapeHtml(r.color || 'accent1')}"` : ''
      const boldAttr = isBold ? ' data-bold="1"' : ''
      return `<span class="${cls}"${boldAttr}${clrAttr}>${safe}</span>`
    })
    .join('')
}

/** Walk contentEditable DOM tree back into compact SmartTextRun[] while preserving template base font size & color. */
function domToRuns(root: HTMLElement, basePt: number, baseColor: string): SmartTextRun[] {
  const raw: SmartTextRun[] = []

  const walk = (node: Node, inheritedBold: boolean, inheritedColor: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').replace(/\u00A0/g, ' ')
      if (txt) {
        const run: SmartTextRun = { text: txt, pt: basePt, color: inheritedColor }
        if (inheritedBold) run.bold = true
        raw.push(run)
      }
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName.toUpperCase()
    if (tag === 'BR') {
      raw.push({ text: '\n', pt: basePt, color: inheritedColor })
      return
    }

    let nextBold = inheritedBold
    let nextColor = inheritedColor
    if (tag === 'B' || tag === 'STRONG' || el.dataset.bold === '1' || el.classList.contains('font-bold')) {
      nextBold = true
    }
    if (el.dataset.color) {
      nextColor = el.dataset.color
    } else if (el.classList.contains('text-primary')) {
      nextColor = 'accent1'
    }

    const isBlock = tag === 'DIV' || tag === 'P'
    if (isBlock && raw.length > 0 && !raw[raw.length - 1].text.endsWith('\n')) {
      raw.push({ text: '\n', pt: basePt, color: baseColor })
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child, nextBold, nextColor)
    }
  }

  for (const child of Array.from(root.childNodes)) {
    walk(child, false, baseColor)
  }

  const normalized = normalizeRuns(raw)
  return normalized.length > 0 ? normalized : [{ text: '', pt: basePt, color: baseColor }]
}

/**
 * Single continuous rich-text paragraph editor for multi-run `text` nodes (e.g. P05「核心概述」「背景正文」).
 * Eliminates fragmented multi-input boxes while preserving inline bold & theme-color emphasis 1:1 on canvas & PPTX.
 */
export function PlanningCenterRunsEditor({
  runs,
  disabled = false,
  placeholder = '输入完整段落内容，选中词句可点上方加粗或高亮…',
  onChangeRuns,
  onFocusBox,
}: {
  runs: SmartTextRun[]
  disabled?: boolean
  placeholder?: string
  onChangeRuns: (nextRuns: SmartTextRun[]) => void
  onFocusBox?: () => void
}) {
  const editorRef = useRef<HTMLDivElement | null>(null)
  const composingRef = useRef(false)
  const lastEmittedKeyRef = useRef('')

  const baseStyle = useMemo(() => {
    // Inherit base font size & color from the longest non-accent run (or first run)
    const longest = [...runs].sort((a, b) => (b.text?.length || 0) - (a.text?.length || 0))[0]
    const pt = longest?.pt || runs[0]?.pt || 14.5
    const nonAccent = runs.find(r => !r.color || r.color === 'dk1' || r.color === 'muted' || r.color === 'card')
    const color = nonAccent?.color || 'dk1'
    return { pt, color }
  }, [runs])

  const incomingKey = useMemo(() => serializeRunsKey(runs), [runs])

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (incomingKey === lastEmittedKeyRef.current) return
    el.innerHTML = runsToHtml(runs, baseStyle.color)
    lastEmittedKeyRef.current = incomingKey
  }, [incomingKey, runs, baseStyle.color])

  const emitFromDom = () => {
    const el = editorRef.current
    if (!el) return
    const next = domToRuns(el, baseStyle.pt, baseStyle.color)
    lastEmittedKeyRef.current = serializeRunsKey(next)
    onChangeRuns(next)
  }

  const applyInlineStyle = (mode: 'bold' | 'accent' | 'clear') => {
    const el = editorRef.current
    if (!el || disabled) return
    el.focus()
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    if (!el.contains(range.commonAncestorContainer)) return

    if (mode === 'clear') {
      if (range.collapsed) {
        // Clear all local emphasis across the entire paragraph while keeping all text intact
        const plain = (el.innerText || '').replace(/\r\n/g, '\n')
        const cleanRuns: SmartTextRun[] = [{ text: plain, pt: baseStyle.pt, color: baseStyle.color }]
        el.innerHTML = runsToHtml(cleanRuns, baseStyle.color)
        lastEmittedKeyRef.current = serializeRunsKey(cleanRuns)
        onChangeRuns(cleanRuns)
        return
      }
      const txt = range.toString()
      range.deleteContents()
      const textNode = document.createTextNode(txt)
      range.insertNode(textNode)
      sel.removeAllRanges()
      const nextRange = document.createRange()
      nextRange.selectNodeContents(textNode)
      sel.addRange(nextRange)
      emitFromDom()
      return
    }

    if (range.collapsed) return
    const selectedText = range.toString()
    if (!selectedText) return

    // Toggle off if the selection is already inside a matching styled span
    const parentEl =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement
    const existingSpan = parentEl?.closest('span[data-bold],span[data-color]') as HTMLElement | null
    const sameFullSpan = existingSpan && existingSpan.textContent === selectedText

    if (
      sameFullSpan &&
      ((mode === 'bold' && existingSpan.dataset.bold === '1' && !existingSpan.dataset.color) ||
        (mode === 'accent' && existingSpan.dataset.color === 'accent1'))
    ) {
      const unwrapped = document.createTextNode(selectedText)
      existingSpan.replaceWith(unwrapped)
      sel.removeAllRanges()
      const r = document.createRange()
      r.selectNodeContents(unwrapped)
      sel.addRange(r)
      emitFromDom()
      return
    }

    const span = document.createElement('span')
    span.dataset.bold = '1'
    if (mode === 'accent') {
      span.dataset.color = 'accent1'
      span.className = 'font-bold text-primary'
    } else {
      span.className = 'font-bold text-foreground'
    }
    span.textContent = selectedText
    range.deleteContents()
    range.insertNode(span)
    sel.removeAllRanges()
    const nextRange = document.createRange()
    nextRange.selectNodeContents(span)
    sel.addRange(nextRange)
    emitFromDom()
  }

  return (
    <div className="flex flex-col gap-1.5">
      {!disabled ? (
        <div className="flex flex-wrap items-center justify-between gap-1 rounded-md border border-border/70 bg-muted/35 px-1.5 py-1">
          <div className="flex items-center gap-1">
            <button
              type="button"
              title="选中文字后点击加粗 (Cmd/Ctrl+B)"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-semibold text-foreground transition hover:bg-card hover:text-primary"
              onMouseDown={e => {
                e.preventDefault()
                applyInlineStyle('bold')
              }}
            >
              <Bold className="size-3" />
              加粗
            </button>
            <button
              type="button"
              title="选中文字后点击标为主题重点色"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-semibold text-primary transition hover:bg-primary/10"
              onMouseDown={e => {
                e.preventDefault()
                applyInlineStyle('accent')
              }}
            >
              <Highlighter className="size-3" />
              主题色高亮
            </button>
          </div>
          <button
            type="button"
            title="清除选中文字的局部加粗/高亮（未选中则清除整段局部样式）"
            className="inline-flex h-6 items-center gap-0.5 rounded px-1.5 text-[10.5px] text-muted-foreground transition hover:bg-card hover:text-foreground"
            onMouseDown={e => {
              e.preventDefault()
              applyInlineStyle('clear')
            }}
          >
            <Eraser className="size-3" />
            清样式
          </button>
        </div>
      ) : null}

      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label="连续富文本编辑框"
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        className="min-h-[76px] w-full whitespace-pre-wrap rounded-md border border-input bg-background px-2.5 py-2 text-xs leading-relaxed text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
        onFocus={onFocusBox}
        onCompositionStart={() => {
          composingRef.current = true
        }}
        onCompositionEnd={() => {
          composingRef.current = false
          emitFromDom()
        }}
        onInput={() => {
          if (!composingRef.current) emitFromDom()
        }}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
            e.preventDefault()
            applyInlineStyle('bold')
          }
        }}
        onPaste={e => {
          e.preventDefault()
          const plain = e.clipboardData.getData('text/plain')
          const sel = window.getSelection()
          if (!sel || sel.rangeCount === 0) return
          const range = sel.getRangeAt(0)
          range.deleteContents()
          const node = document.createTextNode(plain)
          range.insertNode(node)
          range.setStartAfter(node)
          range.collapse(true)
          sel.removeAllRanges()
          sel.addRange(range)
          emitFromDom()
        }}
      />
    </div>
  )
}
