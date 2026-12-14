import { useMemo, useState } from 'react'
import { ClipboardPaste, Lock, RotateCcw, Table2 } from 'lucide-react'
import { Badge } from '@capability-ui/badge'
import { Button } from '@capability-ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@capability-ui/dialog'
import {
  computeRatingHighlightCells,
  detectTablePolicy,
  type PptTableKind,
} from '@capability-ui/ppt-slide-skeleton'
import { PlanningCenterWpsTable } from './planning-center-wps-table'

export interface PlanningCenterTableModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly title: string
  readonly headers: string[]
  readonly rows: string[][]
  readonly colWidths?: number[] | null
  readonly hasCustomColWidths?: boolean
  readonly tableKind?: PptTableKind
  readonly lockedCols?: number[]
  readonly disabled?: boolean
  readonly onCommit: (patch: {
    headers: string[]
    rows: string[][]
    colWidths?: number[]
    highlightCells?: Record<string, 'accent' | 'badge'>
  }) => void
  readonly onResetColWidths?: () => void
  readonly onNotice?: (message: string) => void
}

/**
 * 宽屏大表集中编辑弹窗（配合画布内直接编辑使用）：
 * - 适合 12 维评定表、成本/人力测算表或多列表格集中批量填写、从 Excel/WPS 整表粘贴、增删行列。
 * - 所有修改实时同步到 16:9 画布与草稿状态，不产生额外草稿分叉。
 */
export function PlanningCenterTableModal({
  open,
  onOpenChange,
  title,
  headers,
  rows,
  colWidths,
  hasCustomColWidths = false,
  tableKind,
  lockedCols,
  disabled = false,
  onCommit,
  onResetColWidths,
  onNotice,
}: PlanningCenterTableModalProps) {
  const [pasteMode, setPasteMode] = useState(false)
  const [pasteText, setPasteText] = useState('')

  const policy = useMemo(
    () => detectTablePolicy({ headers, rows, explicitKind: tableKind, explicitLockedCols: lockedCols }),
    [headers, rows, tableKind, lockedCols],
  )

  const handleApplyWholePaste = () => {
    const lines = pasteText.trim().split(/\r?\n/).filter(Boolean)
    if (!lines.length) return
    const parsed = lines.map(l => l.split(/\t|,/).map(c => c.trim()))
    if (policy.kind === 'rating-matrix') {
      // Rating matrix preserves fixed 6-col headers; treat pasted lines as rows (skip header row if first cell contains 维度)
      const startIdx = parsed[0]?.[0]?.includes('维度') ? 1 : 0
      const pastedRows = parsed.slice(startIdx).map(r => {
        const padded = [...r]
        while (padded.length < headers.length) padded.push('')
        return padded.slice(0, headers.length)
      })
      if (!pastedRows.length) return
      onCommit({
        headers,
        rows: pastedRows,
        highlightCells: computeRatingHighlightCells(headers, pastedRows),
      })
      onNotice?.(`已导入 ${pastedRows.length} 行评定数据并同步联动高亮。`)
    } else {
      const nextHeaders = parsed[0].map((h, i) => h || `列 ${i + 1}`)
      const nextRows = parsed.slice(1).map(r => {
        const padded = [...r]
        while (padded.length < nextHeaders.length) padded.push('')
        return padded.slice(0, nextHeaders.length)
      })
      onCommit({
        headers: nextHeaders,
        rows: nextRows.length > 0 ? nextRows : [Array.from({ length: nextHeaders.length }, () => '')],
        colWidths: undefined,
      })
      onNotice?.(`已替换整表数据（${nextRows.length} 行 × ${nextHeaders.length} 列）。`)
    }
    setPasteMode(false)
    setPasteText('')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,1180px)] max-w-none!">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="inline-flex items-center gap-2">
                <Table2 className="size-4 text-primary" />
                <span>{title || '表格集中编辑'}</span>
              </DialogTitle>
              <Badge variant="secondary" className="text-[11px] font-semibold">
                {policy.kindLabel}
              </Badge>
              <span className="text-xs tabular-nums text-muted-foreground">
                {rows.length} 行 × {headers.length} 列
              </span>
            </div>

            {!disabled ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {hasCustomColWidths && onResetColWidths ? (
                  <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={onResetColWidths}>
                    <RotateCcw className="size-3" />
                    恢复默认列宽
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant={pasteMode ? 'secondary' : 'outline'}
                  className="h-7 gap-1 text-xs"
                  onClick={() => setPasteMode(v => !v)}
                >
                  <ClipboardPaste className="size-3.5" />
                  {pasteMode ? '返回表格视图' : '从 Excel/WPS 粘贴整表'}
                </Button>
              </div>
            ) : null}
          </div>
          <DialogDescription>
            支持像 Excel / PPT 表格一样键盘切格、框选复制粘贴、增删行列，所有修改即时同步到 16:9 画布与 PPTX 导出。
          </DialogDescription>
        </DialogHeader>

        {policy.fixedColNames.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-medium text-foreground">
              <Lock className="size-3 text-primary" />
              业务固定列：
            </span>
            {policy.fixedColNames.map(name => (
              <span key={name} className="rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-foreground border border-border/80">
                {name}
              </span>
            ))}
            <span className="text-[11px]">（已保护列结构与联动关系，支持改内容及按需增删业务行）</span>
          </div>
        ) : null}

        {pasteMode ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
            <p className="text-xs text-muted-foreground">
              {policy.kind === 'rating-matrix'
                ? '直接从 Excel / WPS 复制多行数据粘贴到下方（按「维度、等级评估、D、C、B、A」顺序，自动保留固定表头并重新计算高亮）。'
                : '直接从 Excel / WPS 复制整表粘贴到下方（首行作为表头，制表符 Tab 或逗号分隔）。'}
            </p>
            <textarea
              rows={10}
              className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs text-foreground"
              placeholder={'维度\t说明\t亮点\n示例1\t核心方案\t行业领先'}
              value={pasteText}
              onChange={e => setPasteText(e.target.value)}
            />
            <div className="flex items-center justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setPasteMode(false)}>
                取消
              </Button>
              <Button type="button" size="sm" onClick={handleApplyWholePaste} disabled={!pasteText.trim()}>
                应用粘贴数据
              </Button>
            </div>
          </div>
        ) : (
          <PlanningCenterWpsTable
            headers={headers}
            rows={rows}
            colWidths={colWidths}
            tableKind={tableKind}
            lockedCols={lockedCols}
            disabled={disabled}
            editableHeaders={policy.allowEditHeader}
            onChange={(nextHeaders, nextRows, nextColWidths) => {
              onCommit({
                headers: nextHeaders,
                rows: nextRows,
                colWidths: nextColWidths,
                highlightCells:
                  policy.kind === 'rating-matrix'
                    ? computeRatingHighlightCells(nextHeaders, nextRows)
                    : undefined,
              })
            }}
            onNotice={onNotice}
          />
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            完成并返回画布
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
