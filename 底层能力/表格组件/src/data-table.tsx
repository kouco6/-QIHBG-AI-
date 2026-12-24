import '../../交互组件/src/ui/page-layout.css'
import { createPortal } from "react-dom"
import { useEffect, useId, useMemo, useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, EyeOff, SlidersHorizontal } from "lucide-react"
import { Button } from "../../交互组件/src/ui/button"
import { Checkbox } from "../../交互组件/src/ui/checkbox"
import { Select } from "../../交互组件/src/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../交互组件/src/ui/table"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuSeparator } from "../../交互组件/src/ui/dropdown-menu"

export type DataColumn<T> = { id: string; title: string; cell: (row: T) => ReactNode; value?: (row: T) => string | number; hideable?: boolean; className?: string }
export function DataTable<T>({ rows, columns, rowId, toolbar, loading = false, empty = "暂无记录。", selectionActions, label = "数据列表", rowLabel, rowClassName, filterKey = "", minWidth = 1000, selectable = true, variant = "default", defaultHiddenColumns = [], controlsTarget, showColumnControl = true, selectionKey = "", selectionTarget, renderCompactRow, onViewStateChange }:  {
  selectionTarget?: HTMLElement | null; selectionKey?: string; selectable?: boolean; variant?: "default" | "library"
  rows: T[]; columns: DataColumn<T>[]; rowId: (row: T) => string; toolbar?: ReactNode; loading?: boolean; empty?: string
  selectionActions?: (selected: T[], clear: () => void) => ReactNode; label?: string; rowLabel?: (row: T) => string; rowClassName?: (row: T) => string | undefined; filterKey?: string; minWidth?: number; defaultHiddenColumns?: string[]; controlsTarget?: HTMLElement | null; showColumnControl?: boolean
  renderCompactRow?: (row: T, visibleColumns: ReadonlySet<string>) => ReactNode
  onViewStateChange?: (state: { label: string; ids: string[]; columns: { id: string; title: string }[]; hidden: string[] }) => void
}) {
  const id = useId()
  const [hidden, setHidden] = useState<string[]>(() => defaultHiddenColumns.filter(id => columns.some(column => column.id === id && column.hideable !== false)))
  const [sort, setSort] = useState<{ id: string; descending: boolean } | null>(null)
  const [size, setSize] = useState(10)
  const [pagination, setPagination] = useState({ index: 0, filter: filterKey })
  const page = pagination.filter === filterKey ? pagination.index : 0
  const setPage = (index: number) => setPagination({ index, filter: filterKey })
  const [selectionState, setSelectionState] = useState<{ key: string; ids: Set<string> }>(() => ({ key: selectionKey, ids: new Set() }))
  if (selectionState.key !== selectionKey) setSelectionState({ key: selectionKey, ids: new Set() })
  const selection = selectionState.key === selectionKey ? selectionState.ids : new Set<string>()
  const setSelection = (change: Set<string> | ((previous: Set<string>) => Set<string>)) => setSelectionState(previous => ({ key: selectionKey, ids: typeof change === "function" ? change(previous.key === selectionKey ? previous.ids : new Set()) : change }))
  const visible = columns.filter(column => !hidden.includes(column.id))
  const sorted = useMemo(() => {
    const column = columns.find(item => item.id === sort?.id)
    if (!column?.value || !sort) return rows
    const value = column.value
    return [...rows].sort((a, b) => String(value(a)).localeCompare(String(value(b)), "zh-CN", { numeric: true }) * (sort.descending ? -1 : 1))
  }, [rows, columns, sort])
  useEffect(() => {
    onViewStateChange?.({ label, ids: sorted.map(rowId), columns: visible.filter(c => c.id !== 'actions').map(({ id, title }) => ({ id, title })), hidden })
  }, [onViewStateChange, label, sorted, rowId, visible, hidden])
  const pages = Math.max(1, Math.ceil(sorted.length / size))
  const currentPage = Math.min(page, pages - 1)
  const current = sorted.slice(currentPage * size, (currentPage + 1) * size)
  const selected = selectable ? rows.filter(row => selection.has(rowId(row))) : []
  const checked = current.filter(row => selection.has(rowId(row))).length
  const numbered = Array.from({ length: pages }, (_, i) => i).filter(i => i === 0 || i === pages - 1 || Math.abs(i - currentPage) <= 1)
  const resetSelection = () => setSelection(new Set())
  const useCompactRows = Boolean(renderCompactRow) && !selectable
  const compactColumns = useCompactRows ? new Set(visible.map(column => column.id)) : null
  const sortOptions = useCompactRows ? [
    { value: "default", label: "默认排序" },
    ...columns.filter(column => column.value).flatMap(column => [
      { value: column.id + ":asc", label: column.title + "升序" },
      { value: column.id + ":desc", label: column.title + "降序" },
    ]),
  ] : []
  const selectionBar = selected.length > 0 ? <div className={`flex flex-wrap items-center gap-2 text-sm ${selectionTarget ? "rounded-md bg-primary/5 px-2 py-1" : "rounded-lg border bg-card p-3"}`} role="region" aria-label="已选记录操作"><span className="font-medium">已选 {selected.length} 条</span><Button variant="ghost" size="sm" disabled={loading} onClick={resetSelection}>清除选择</Button>{selectionActions?.(selected, resetSelection)}</div> : null
  return <div className={`flex min-w-0 flex-1 flex-col gap-4 ${variant === "library" ? "capability-data-library" : ""}${useCompactRows ? " capability-data-responsive" : ""}`} aria-label={label} aria-busy={loading}>
    {showColumnControl && (controlsTarget ? createPortal(<DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline"><SlidersHorizontal />显示列</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>显示或隐藏列</DropdownMenuLabel><DropdownMenuSeparator />{columns.filter(column => column.hideable !== false).map(column => <DropdownMenuCheckboxItem key={column.id} checked={!hidden.includes(column.id)} onSelect={event => event.preventDefault()} onCheckedChange={show => setHidden(items => show ? items.filter(item => item !== column.id) : [...items, column.id])}>{column.title}</DropdownMenuCheckboxItem>)}</DropdownMenuContent></DropdownMenu>, controlsTarget) : <div className="capability-data-toolbar flex flex-wrap items-center gap-2"><div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{toolbar}</div><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline"><SlidersHorizontal />显示列</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>显示或隐藏列</DropdownMenuLabel><DropdownMenuSeparator />{columns.filter(column => column.hideable !== false).map(column => <DropdownMenuCheckboxItem key={column.id} checked={!hidden.includes(column.id)} onSelect={event => event.preventDefault()} onCheckedChange={show => setHidden(items => show ? items.filter(item => item !== column.id) : [...items, column.id])}>{column.title}</DropdownMenuCheckboxItem>)}</DropdownMenuContent></DropdownMenu></div>)}
    {controlsTarget && toolbar && <div className="capability-data-toolbar">{toolbar}</div>}
    <div className="capability-data-body overflow-hidden rounded-lg border bg-card text-card-foreground"><Table style={{ minWidth }} aria-label={label}>
      <TableHeader><TableRow>{selectable && <TableHead className="w-10"><Checkbox aria-label="选择当前页全部记录" disabled={loading || !current.length} checked={checked === current.length && checked > 0 ? true : checked > 0 ? "indeterminate" : false} onCheckedChange={all => setSelection(previous => { const next = new Set(previous); current.forEach(row => { if (all) next.add(rowId(row)); else next.delete(rowId(row)) }); return next })} /></TableHead>}{visible.map(column => <TableHead key={column.id} className={column.className}>{column.value ? <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" className="-ml-2 h-8" aria-label={`排序：${column.title}`}>{column.title}{sort?.id === column.id ? sort.descending ? <ArrowDown /> : <ArrowUp /> : <ArrowUpDown className="text-muted-foreground" />}</Button></DropdownMenuTrigger><DropdownMenuContent align="start"><DropdownMenuItem onSelect={() => { setSort({ id: column.id, descending: false }); setPage(0) }}><ArrowUp />升序</DropdownMenuItem><DropdownMenuItem onSelect={() => { setSort({ id: column.id, descending: true }); setPage(0) }}><ArrowDown />降序</DropdownMenuItem><DropdownMenuItem onSelect={() => setSort(null)}>恢复默认排序</DropdownMenuItem>{column.hideable !== false && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => setHidden(items => [...items, column.id])}><EyeOff />隐藏列</DropdownMenuItem></>}</DropdownMenuContent></DropdownMenu> : column.title}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{loading ? <TableRow><TableCell colSpan={visible.length + (selectable ? 1 : 0)} className="h-32 text-center text-muted-foreground">正在载入…</TableCell></TableRow> : current.length ? current.map(row => <TableRow key={rowId(row)} data-row-id={rowId(row)} data-state={selection.has(rowId(row)) ? "selected" : undefined} className={rowClassName?.(row)}>{selectable && <TableCell><Checkbox aria-label={`选择记录 ${rowLabel?.(row) || rowId(row)}`} disabled={loading} checked={selection.has(rowId(row))} onCheckedChange={checked => setSelection(previous => { const next = new Set(previous); if (checked) next.add(rowId(row)); else next.delete(rowId(row)); return next })} /></TableCell>}{visible.map(column => <TableCell key={column.id} className={column.className}>{column.cell(row)}</TableCell>)}</TableRow>) : <TableRow><TableCell colSpan={visible.length + (selectable ? 1 : 0)} className="h-32 text-center text-muted-foreground"><div data-slot="table-empty" className="sticky left-0 w-fit max-w-[calc(100vw-6rem)] whitespace-normal text-left">{empty}</div></TableCell></TableRow>}</TableBody>
    </Table></div>
    {useCompactRows && renderCompactRow && compactColumns && <div className="capability-data-compact">
      {sortOptions.length > 1 && <div className="border-b px-3 py-2">
        <Select
          label="记录排序"
          options={sortOptions}
          value={sort ? sort.id + (sort.descending ? ":desc" : ":asc") : "default"}
          onValueChange={value => {
            const [id, direction] = value.split(":")
            setSort(value === "default" ? null : { id, descending: direction === "desc" })
            setPage(0)
          }}
        />
      </div>}
      {loading || !current.length
        ? <p className="px-3 py-8 text-sm text-muted-foreground">{loading ? "正在载入…" : empty}</p>
        : <ul className="divide-y" aria-label={label}>{current.map(row => <li key={rowId(row)}>{renderCompactRow(row, compactColumns)}</li>)}</ul>}
    </div>}
    {selectionTarget && selectionBar ? createPortal(selectionBar, selectionTarget) : selectionBar}
    <div className="capability-data-footer mt-auto flex flex-wrap items-center justify-between gap-4 pt-4 text-sm">
      <p className="text-muted-foreground" role="status">共 {rows.length} 条记录{selectable && `，已选 ${selected.length} 条`}</p>
      <div className="flex flex-wrap items-center gap-4"><label className="flex items-center gap-2"><Select label="每页行数" value={String(size)} onValueChange={value => { setSize(Number(value)); setPage(0) }} options={[10, 20, 30, 40, 50].map(value => ({ value: String(value), label: String(value) }))} /><span>条 / 页</span></label><span className="tabular-nums" id={id}>第 {currentPage + 1} / {pages} 页</span><nav className="flex items-center gap-1" aria-label={`${label}分页`} aria-describedby={id}><Button variant="outline" size="icon" aria-label="第一页" disabled={currentPage === 0 || loading} onClick={() => setPage(0)}><ChevronsLeft /></Button><Button variant="outline" size="icon" aria-label="上一页" disabled={currentPage === 0 || loading} onClick={() => setPage(currentPage - 1)}><ChevronLeft /></Button>{numbered.map((number, index) => <span key={number} className="hidden items-center gap-1 sm:inline-flex">{index > 0 && number - numbered[index - 1] > 1 && <span className="px-1 text-muted-foreground">…</span>}<Button variant={number === currentPage ? "default" : "outline"} size="icon" aria-label={`第 ${number + 1} 页`} aria-current={number === currentPage ? "page" : undefined} onClick={() => setPage(number)} disabled={loading}>{number + 1}</Button></span>)}<Button variant="outline" size="icon" aria-label="下一页" disabled={currentPage >= pages - 1 || loading} onClick={() => setPage(currentPage + 1)}><ChevronRight /></Button><Button variant="outline" size="icon" aria-label="最后一页" disabled={currentPage >= pages - 1 || loading} onClick={() => setPage(pages - 1)}><ChevronsRight /></Button></nav></div>
    </div>
  </div>
}

// Optional Ant Design nested renderer; existing flat lists retain their implementation.
export { NestedTable, type NestedTableProps } from '../../交互组件/src/ui/nested-table'
