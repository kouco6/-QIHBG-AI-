import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Checkbox } from '@capability-ui/checkbox'
import type { PcSectionCatalogItem } from '@/lib/planning-center'

/**
 * 6-Chapter Collapsible Checkbox Directory Tree for Binding a Layout to Target Planning Pages.
 * Supports chapter-level select-all / indeterminate / deselect + individual page checkboxes.
 */
export function PlanningCenterSectionTreePicker({
  sectionCatalog,
  selectedCodes,
  onChange,
  compact = false,
}: {
  sectionCatalog: PcSectionCatalogItem[]
  selectedCodes: string[]
  onChange: (nextCodes: string[]) => void
  compact?: boolean
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const chapters = useMemo(() => {
    const map = new Map<string, PcSectionCatalogItem[]>()
    for (const item of sectionCatalog) {
      const arr = map.get(item.chapter) || []
      arr.push(item)
      map.set(item.chapter, arr)
    }
    return [...map.entries()]
  }, [sectionCatalog])

  const selectedSet = useMemo(() => new Set(selectedCodes), [selectedCodes])

  const toggleOne = (code: string) => {
    const next = new Set(selectedSet)
    if (next.has(code)) next.delete(code)
    else next.add(code)
    onChange([...next])
  }

  const toggleChapter = (secs: PcSectionCatalogItem[]) => {
    const codes = secs.map(s => s.code)
    const allChecked = codes.every(c => selectedSet.has(c))
    const next = new Set(selectedSet)
    if (allChecked) {
      codes.forEach(c => next.delete(c))
    } else {
      codes.forEach(c => next.add(c))
    }
    onChange([...next])
  }

  const selectAllBodyPages = () => {
    onChange(
      sectionCatalog
        .filter(
          s =>
            s.pageEngine !== 'frame' &&
            s.pageEngine !== 'fixed' &&
            !s.code.startsWith('divider-') &&
            !['cover', 'toc', 'ending', 'change-plan', 'standards-ref', 'page-stats'].includes(s.code),
        )
        .map(s => s.code),
    )
  }

  const selectAllDividers = () => {
    onChange(
      sectionCatalog
        .filter(s => s.layoutType === 'divider' || s.code.startsWith('divider-'))
        .map(s => s.code),
    )
  }

  return (
    <div className="flex flex-col gap-2" aria-label="绑定适用企划页面目录树">
      <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11px]">
        <span className="font-semibold text-muted-foreground">
          已绑定 <span className="text-primary">{selectedCodes.length}</span> / {sectionCatalog.length} 页
        </span>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={selectAllBodyPages}>
            全选正文页
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={selectAllDividers}>
            全选过渡页
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground" onClick={() => onChange([])}>
            清空
          </Button>
        </div>
      </div>

      <div className={`flex flex-col gap-1 overflow-y-auto pr-0.5 ${compact ? 'max-h-[48vh]' : 'max-h-[58vh]'}`}>
        {chapters.map(([chName, secs]) => {
          const isCollapsed = Boolean(collapsed[chName])
          const checkedCnt = secs.filter(s => selectedSet.has(s.code)).length
          const allChecked = checkedCnt === secs.length && secs.length > 0
          const partial = checkedCnt > 0 && checkedCnt < secs.length
          return (
            <div key={chName} className="rounded-lg border bg-card/80">
              <div className="flex items-center gap-1.5 px-2 py-1.5 text-xs font-semibold">
                <button
                  type="button"
                  aria-label={`${isCollapsed ? '展开' : '收起'} ${chName}`}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted"
                  onClick={() => setCollapsed(prev => ({ ...prev, [chName]: !prev[chName] }))}
                >
                  <ChevronDown className={`size-3.5 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                </button>
                <Checkbox
                  aria-label={`全选章节：${chName}`}
                  checked={allChecked ? true : partial ? 'indeterminate' : false}
                  onCheckedChange={() => toggleChapter(secs)}
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left hover:text-primary"
                  onClick={() => setCollapsed(prev => ({ ...prev, [chName]: !prev[chName] }))}
                >
                  {chName}
                </button>
                <span className={`text-[10.5px] tabular-nums ${checkedCnt > 0 ? 'font-bold text-primary' : 'text-muted-foreground'}`}>
                  {checkedCnt}/{secs.length}
                </span>
              </div>

              {!isCollapsed ? (
                <div className="flex flex-col gap-0.5 border-t bg-background/50 px-2 py-1.5 pl-7">
                  {secs.map(sec => {
                    const checked = selectedSet.has(sec.code)
                    return (
                      <label
                        key={sec.code}
                        className={`flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs transition hover:bg-muted/60 ${checked ? 'font-medium text-foreground' : 'text-muted-foreground'}`}
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleOne(sec.code)}
                        />
                        <span className="min-w-0 flex-1 truncate" title={sec.guidance || sec.title}>
                          {sec.title}
                        </span>
                        {sec.required ? (
                          <span className="shrink-0 text-[10px] font-medium text-primary/70">必填</span>
                        ) : null}
                      </label>
                    )
                  })}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
