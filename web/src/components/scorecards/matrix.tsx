import {useEffect,useRef,useState,type CSSProperties} from "react"
import {ChevronDown,ChevronRight,CheckCircle2,CircleDashed,CircleHelp,CircleX,PanelRight,Plus,Star} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Select} from "@capability-ui/select"
import {Input} from "@capability-ui/input"
import {Switch} from "@capability-ui/switch"
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "@capability-ui/table"
import {Resize} from "./resize"
import {useArrange} from "./arrange"
import {counted,type Edit,different,display,kinds,options,outline,raw,score,vendorLabel,type ranking,type Sheet,type Section} from "@/lib/scorecard"
import type {Target} from "./editor"
import {Analysis} from "./analysis"
import styles from "./matrix.module.css"

interface MatrixProps {
  readonly edit:Edit
  readonly focusRow?:string
  readonly report:()=>void
  readonly doc:Sheet
  readonly section:Section
  readonly scores:ReturnType<typeof ranking>
  readonly readOnly:boolean
  readonly open:(target:Target)=>void
}
const symbols={"具备":CheckCircle2,"不确定":CircleHelp,"部分具备":CircleDashed,"不具备":CircleX}
export function Matrix({doc,section,scores,open,readOnly,edit,focusRow,report}:MatrixProps){
  const [query,search]=useState("")
  const [diff,filter]=useState(false)
  const [level,setLevel]=useState("全部层级")
  const [collapsed,fold]=useState<string[]>([])
  const [panel,toggle]=useState(false)
  const [selected,select]=useState(focusRow??"")
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(focusRow)root.current?.querySelector('[data-row="'+focusRow+'"]')?.scrollIntoView({block:"center"})
  },[focusRow])
  const group=doc[doc.mode],vendors=group.vendors
  const width=(v:typeof vendors[number])=>v.width?v.width+"px":panel?"9.25rem":"11rem"
  const custom=group.treeWidth||vendors.some(v=>v.width)
  const columns=vendors.map(width).join(" + ")||"0rem"
  const gridStyle=group.treeWidth?{"--tree":"min("+group.treeWidth+"px, 55vw)"} as CSSProperties:undefined
  const tree=outline(section.rows)
  const parents=new Set(section.rows.map(r=>r.parent))
  const narrowed=diff||!!query.trim()||level!=="全部层级"
  const arrange=useArrange(section,edit,readOnly||narrowed)
  const siblings=new Map<string,Section["rows"]>()
  for(const row of section.rows){
    const key=row.parent??row.kind
    if(!siblings.has(key))siblings.set(key,[])
    siblings.get(key)!.push(row)
  }
  const matches=tree.filter(({row,depth})=>
    (!diff||different(row,vendors,doc.weights))&&
    (level==="全部层级"||level===depth+" 级")&&
    row.name.toLowerCase().includes(query.trim().toLowerCase()))
  const hidden=new Set<string>()
  const collapse=(key:string)=>fold(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key])
  const rows=kinds.map(kind=>{
    const entries=matches.filter(({row})=>row.kind===kind)
    const visible=entries.filter(({row})=>{
      if(narrowed&&!collapsed.includes(kind))return true
      if(collapsed.includes(kind)||row.parent&&(collapsed.includes(row.parent)||hidden.has(row.parent))){
        hidden.add(row.id)
        return false
      }
      return true
    })
    return {kind,visible,entries}
  })
  const ordered=rows.flatMap(group=>group.entries.map(item=>item.row))
  const differences=ordered.filter(r=>different(r,vendors,doc.weights))
  const current=ordered.find(r=>r.id===selected)??differences[0]??ordered[0]
  const next=()=>{
    const target=differences[(differences.findIndex(r=>r.id===current?.id)+1)%differences.length]
    fold([])
    select(target.id)
    requestAnimationFrame(()=>root.current?.querySelector('[data-row="'+target.id+'"]')?.scrollIntoView({block:"nearest",inline:"nearest",container:"nearest"} as ScrollIntoViewOptions))
  }
  const expand=(id:string,name:string)=><Button variant="ghost" size="sm" className="shrink-0 px-1" aria-label={(collapsed.includes(id)?"展开":"折叠")+name} aria-expanded={!collapsed.includes(id)} onClick={()=>collapse(id)}>
    {collapsed.includes(id)?<ChevronRight/>:<ChevronDown/>}
  </Button>
  return <div className={styles.layout}>
    <div className={styles.grid} ref={root} style={gridStyle}>
      <div className="flex flex-wrap items-center gap-2 border-b p-3 text-sm">
        <Input className="sm:w-40" aria-label="搜索指标" placeholder="搜索指标" value={query} onChange={e=>search(e.target.value)}/>
        <label className="flex items-center gap-2"><Switch size="sm" checked={diff} onCheckedChange={filter}/>仅看不同</label>
        <Select label="指标层级" value={level} onValueChange={setLevel} options={options(["全部层级","1 级","2 级","3 级","4 级","5 级"])}/>
        <Button size="sm" variant="outline" onClick={()=>fold(collapsed.length?[]:[...kinds])}>{collapsed.length?"展开全部":"折叠全部"}</Button>
        {custom&&<Button size="sm" variant="ghost" disabled={readOnly} onClick={()=>edit((_,g)=>{delete g.treeWidth;g.vendors.forEach(v=>{delete v.width})})}>重置列宽</Button>}
        <Button size="sm" variant={panel?"secondary":"outline"} aria-pressed={panel} className="sm:ml-auto" onClick={()=>toggle(!panel)}><PanelRight/>我方分析</Button>
        <Button size="sm" variant="outline" className="text-primary" disabled={readOnly} onClick={()=>open({type:"vendor"})}><Plus/>添加竞品</Button>
      </div>
      {arrange.status&&<p role="status" className="px-3 text-xs text-muted-foreground">{arrange.status}</p>}
      {!vendors.length&&<p className="p-4 text-sm text-muted-foreground">从「添加竞品」开始，首家默认为我方。点击各分组旁的加号添加指标。</p>}
      <Table aria-label="竞品对比矩阵" style={{width:custom?"calc(var(--tree) + "+columns+")":"100%",minWidth:"calc(var(--tree) + "+columns+")"}}>
        <TableHeader><TableRow>
          <TableHead>功能与性能指标<Resize edit={edit} disabled={readOnly}/></TableHead>
          {scores.map(({vendor:v,total,rank})=><TableHead key={v.id} {...arrange.target("vendor",v.id)} style={custom?{width:width(v)}:undefined}>
            <div className="flex items-center gap-1">
            {arrange.handle("vendor",v,vendors)}
            <Button data-record="" size="sm" variant="ghost" className={"grid min-w-0 flex-1 justify-start gap-1 px-0 "+(v.ours?"text-primary":"")} disabled={readOnly} onClick={()=>open({type:"vendor",item:v})}>
              {(v.logo||section.profiles?.[v.id]?.image)&&<span className="flex items-center gap-1">
                {v.logo&&<img src={v.logo} alt="" className="size-6 rounded object-contain"/>}
                {section.profiles?.[v.id]?.image&&<img src={section.profiles[v.id].image} alt="" className="size-8 rounded object-contain"/>}
              </span>}
              <span className="flex min-w-0 items-center gap-1">{v.ours&&<Star className="shrink-0"/>}
                <span className="line-clamp-2">{v.ours?"我方 · ":""}{vendorLabel({...v,model:section===group.sections[0]?v.model:section.profiles?.[v.id]?.model??""})}</span>
              </span>
              <span className="text-xs tabular-nums">{total}分 · 第{rank}名</span>
            </Button></div><Resize vendor={v} edit={edit} disabled={readOnly}/>
          </TableHead>)}
        </TableRow></TableHeader>
        {rows.map(({kind,visible,entries})=><TableBody key={kind}>
          <TableRow data-group="">
            <TableCell><div className="flex items-center gap-1">{expand(kind,kind)}<strong>{kind}</strong>
              <span className="text-xs text-muted-foreground">{entries.length}</span>
              <Button variant="ghost" size="sm" className="ml-auto px-1" aria-label={"添加"+kind+"指标"} disabled={readOnly} onClick={()=>{if(collapsed.includes(kind))collapse(kind);open({type:"metric",kind})}}><Plus/></Button>
            </div></TableCell>
            {vendors.map(v=><TableCell key={v.id}/>)}
          </TableRow>
          {visible.map(({row:r,depth})=><TableRow key={r.id} {...arrange.target("row",r.id)} onClick={()=>select(r.id)} data-row={r.id} data-current={selected===r.id||panel&&current?.id===r.id?"":undefined}>
            <TableCell>
              <div className="flex items-center gap-1" style={{paddingInlineStart:"calc(var(--spacing) * "+(depth-1)*2+")"}}>
                {arrange.handle("row",r,siblings.get(r.parent??kind)!)}
                {parents.has(r.id)&&!narrowed&&expand(r.id,r.name)}
                <Button data-record="" className="min-w-0 flex-1 justify-start px-1" variant="ghost" size="sm" disabled={readOnly} onClick={()=>{select(r.id);open({type:"metric",row:r,kind})}}>{r.name}</Button>
                {kind!=="性能"&&<span data-kind={r.category} className="shrink-0 rounded px-1 text-xs">{r.category}</span>}
                {depth<5&&<Button variant="ghost" size="sm" className="shrink-0 px-1" aria-label={"为"+r.name+"添加子指标"} disabled={readOnly} onClick={()=>{if(collapsed.includes(r.id))collapse(r.id);open({type:"metric",kind,parent:r})}}><Plus/></Button>}
              </div>
            </TableCell>
            {vendors.map(v=>{
              const value=raw(r,v)
              const Icon=typeof value==="string"?symbols[value]:undefined
              const label=display(r,v)
              return <TableCell key={v.id} data-ours={v.ours?"":undefined}>
                <Button variant="ghost" size="sm" disabled={readOnly} data-state-label={label} className="w-full justify-start gap-2 px-1" title={r.cells[v.id]?.note} aria-label={vendorLabel(v)+" · "+r.name+" · "+label}
                  onFocus={()=>select(r.id)} onClick={()=>{select(r.id);open({type:"cell",row:r,vendor:v})}}>
                  {Icon&&<Icon/>}{label}
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">{r.cells[v.id]?.category} {counted(section,r,depth)?score(r,v,doc.weights)+"分":"不计分"}</span>
                </Button>
              </TableCell>
            })}
          </TableRow>)}
        </TableBody>)}
      </Table>
      {!matches.length&&narrowed&&<p role="status" className="p-4 text-sm text-muted-foreground">没有符合条件的指标。筛选不会改变总分。</p>}
    </div>
    {panel&&<Analysis report={report} scores={scores} weights={doc.weights} current={current} next={differences.length?next:undefined} close={()=>toggle(false)}/>}
  </div>
}
