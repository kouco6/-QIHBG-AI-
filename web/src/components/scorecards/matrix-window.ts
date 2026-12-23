import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,type RefObject} from "react"
import {useVirtualizer} from "@tanstack/react-virtual"
import {different,kinds,outline,type Section,type Sheet} from "@/lib/scorecard"

type Entry = ReturnType<typeof outline>[number]
type Line = {id:string;kind:Entry["row"]["kind"];count:number;item?:Entry}
export function useMatrixRows(section:Section,doc:Sheet,query:string,diff:boolean,level:string,collapsed:string[]){
  const vendors=doc[doc.mode].vendors
  const needle=query.trim().toLowerCase()
  return useMemo(()=>{
    const tree=outline(section.rows)
    const parents=new Set(section.rows.map(r=>r.parent))
    const siblings=new Map<string,Section["rows"]>()
    const narrowed=diff||!!needle||level!=="全部层级"
    const ordered:Section["rows"]=[],differences:Section["rows"]=[]
    const lines:Line[]=[]
    const folded=new Set(collapsed)
    for(const kind of kinds){
      const group:Line={id:kind,kind,count:0}
      lines.push(group)
      for(const item of tree){
        const {row,depth}=item
        if(row.kind!==kind)continue
        const key=row.parent??row.kind
        if(!siblings.has(key))siblings.set(key,[])
        siblings.get(key)!.push(row)
        if(level!=="全部层级"&&level!==depth+" 级"||!row.name.toLowerCase().includes(needle))continue
        const changed=different(row,vendors,doc.weights)
        if(diff&&!changed)continue
        ordered.push(row)
        if(changed)differences.push(row)
        group.count++
        if(folded.has(kind)||(!narrowed&&row.parent&&folded.has(row.parent))){
          folded.add(row.id)
          continue
        }
        lines.push({id:row.id,kind,count:0,item})
      }
    }
    return {lines,ordered,differences,parents,siblings,narrowed}
  },[section,doc.weights,needle,diff,level,collapsed,vendors])
}

// Keep small matrices fully mounted. Only the body is windowed, so the sticky header
// and column widths stay in the same native table during keyboard and drag operations.
export function useMatrixWindow(root:RefObject<HTMLDivElement|null>,lines:Line[],columns:number,focusRow?:string){
  const enabled=lines.length>100||lines.length*columns>1800
  const container=useCallback(()=>root.current?.querySelector<HTMLElement>('[data-slot="table-container"]')??null,[root])
  const getItemKey=useCallback((i:number)=>lines[i].id,[lines])
  const virtual=useVirtualizer({
    enabled,count:lines.length,getScrollElement:container,getItemKey,estimateSize:()=>42,overscan:9
  })
  const request=useRef(focusRow)
  const wasEnabled=useRef(enabled)
  const jump=(id:string)=>{request.current=id}
  useLayoutEffect(()=>{
    const id=request.current
    const restart=enabled&&!wasEnabled.current
    wasEnabled.current=enabled
    if(!id){
      // A previous scrollToIndex can still be settling when folding unmounts the rows.
      if(restart)virtual.scrollToOffset(0)
      return
    }
    const index=lines.findIndex(line=>line.id===id)
    if(index<0)return
    request.current=undefined
    if(enabled)virtual.scrollToIndex(index,{align:"center"})
    else container()?.querySelector('[data-row="'+id+'"]')?.scrollIntoView({block:"nearest",inline:"nearest",container:"nearest"} as ScrollIntoViewOptions)
  },[lines,enabled,virtual,container])
  useEffect(()=>{
    const el=container()
    if(!enabled||!el)return
    const observer=new ResizeObserver(()=>virtual.measure())
    observer.observe(el.querySelector("table")!.rows[0])
    return ()=>observer.disconnect()
  },[container,enabled,virtual])
  const items=virtual.getVirtualItems()
  const first=items[0],last=items.at(-1)
  return {
    jump,
    offset:first?.index??0,
    shown:enabled?lines.slice(first?.index??0,(last?.index??15)+1):lines,
    before:first?.start??0,
    after:last?Math.max(0,virtual.getTotalSize()-last.end):0,
    measure:enabled?virtual.measureElement:undefined
  }
}
