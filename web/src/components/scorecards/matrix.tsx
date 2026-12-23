import {useRef,useState,type CSSProperties} from "react"
import {ChevronDown,ChevronRight,ChevronsDownUp,ChevronsUpDown,CheckCircle2,CircleAlert,CircleHelp,CircleX,PanelRight,Plus,RotateCcw,Search,Star} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Select} from "@capability-ui/select"
import {Input} from "@capability-ui/input"
import {Switch} from "@capability-ui/switch"
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "@capability-ui/table"
import {useMatrixRows,useMatrixWindow} from "./matrix-window"
import {Resize} from "./resize"
import {useArrange} from "./arrange"
import {counted,type Edit,display,kinds,options,raw,score,vendorLabel,type ranking,type Sheet,type Section} from "@/lib/scorecard"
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
const symbols={"具备":CheckCircle2,"不确定":CircleHelp,"部分具备":CircleAlert,"不具备":CircleX}
export function Matrix({doc,section,scores,open,readOnly,edit,focusRow,report}:MatrixProps){
  const [query,search]=useState("")
  const [diff,filter]=useState(false)
  const [level,setLevel]=useState("全部层级")
  const [collapsed,fold]=useState<string[]>([])
  const [panel,toggle]=useState(false)
  const [selected,select]=useState(focusRow??"")
  const root=useRef<HTMLDivElement>(null)
  const group=doc[doc.mode],vendors=group.vendors
  const width=(v:typeof vendors[number])=>v.width?v.width+"px":panel?"9.25rem":"11rem"
  const custom=group.treeWidth||vendors.some(v=>v.width)
  const columns=vendors.map(width).join(" + ")||"0rem"
  const gridStyle=group.treeWidth?{"--tree":"min("+group.treeWidth+"px, 55vw)"} as CSSProperties:undefined
  const {lines,ordered,differences,parents,siblings,narrowed}=useMatrixRows(section,doc,query,diff,level,collapsed)
  const view=useMatrixWindow(root,lines,vendors.length,focusRow)
  const arrange=useArrange(section,edit,readOnly||narrowed)
  const collapse=(key:string)=>fold(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key])
  const current=ordered.find(r=>r.id===selected)??differences[0]??ordered[0]
  const next=()=>{
    const target=differences[(differences.findIndex(r=>r.id===current?.id)+1)%differences.length]
    fold([])
    select(target.id)
    view.jump(target.id)
  }
  const expand=(id:string,name:string)=><Button variant="ghost" size="sm" className="shrink-0 px-1" aria-label={(collapsed.includes(id)?"展开":"折叠")+name} aria-expanded={!collapsed.includes(id)} onClick={()=>collapse(id)}>
    {collapsed.includes(id)?<ChevronRight/>:<ChevronDown/>}
  </Button>
  return <div className={styles.layout}>
    <div className={styles.grid} ref={root} style={gridStyle}>
      <div className={styles.toolbar}>
        <label className="relative min-w-0 grow sm:grow-0">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"/>
          <Input className="bg-muted/30 pl-9 sm:w-44" aria-label="搜索指标" placeholder="搜索指标" value={query} onChange={e=>search(e.target.value)}/>
        </label>
        <label className="flex items-center gap-2"><Switch size="sm" checked={diff} onCheckedChange={filter}/>仅看不同</label>
        <Select label="指标层级" value={level} onValueChange={setLevel} options={options(["全部层级","1 级","2 级","3 级","4 级","5 级"])}/>
        <Button variant="outline" onClick={()=>fold(collapsed.length?[]:[...kinds])}>{collapsed.length?<ChevronsUpDown/>:<ChevronsDownUp/>}{collapsed.length?"展开全部":"折叠全部"}</Button>
        <Button variant="outline" disabled={readOnly||!custom} onClick={()=>edit((_,g)=>{delete g.treeWidth;g.vendors.forEach(v=>{delete v.width})})}><RotateCcw/>重置列宽</Button>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <Button variant={panel?"secondary":"outline"} aria-pressed={panel} onClick={()=>toggle(!panel)}><PanelRight/>我方分析</Button>
          <Button variant="outline" className={styles.add} disabled={readOnly} onClick={()=>open({type:"vendor"})}><Plus/>添加竞品</Button>
        </div>
      </div>
      {arrange.status&&<p role="status" className="px-3 text-xs text-muted-foreground">{arrange.status}</p>}
      {!vendors.length&&<p className="p-4 text-sm text-muted-foreground">从「添加竞品」开始，首家默认为我方。点击各分组旁的加号添加指标。</p>}
      <Table aria-label="竞品对比矩阵" aria-rowcount={lines.length+1} style={{width:custom?"calc(var(--tree) + "+columns+")":"100%",minWidth:"calc(var(--tree) + "+columns+")"}}>
        <TableHeader><TableRow>
          <TableHead>功能与性能指标<Resize edit={edit} disabled={readOnly}/></TableHead>
          {scores.map(({vendor:v,total,rank})=><TableHead data-ours={v.ours?"":undefined} key={v.id} {...arrange.target("vendor",v.id)} style={custom?{width:width(v)}:undefined}>
            <div className="flex items-center gap-1">
            {arrange.handle("vendor",v,vendors)}
            <Button data-record="" size="sm" variant="ghost" className={"grid min-w-0 flex-1 justify-start gap-1 px-1 text-sm font-semibold "+(v.ours?"text-primary":"")} disabled={readOnly} onClick={()=>open({type:"vendor",item:v})}>
              {(v.logo||section.profiles?.[v.id]?.image)&&<span className="flex items-center gap-1">
                {v.logo&&<img src={v.logo} alt="" className="size-6 rounded object-contain"/>}
                {section.profiles?.[v.id]?.image&&<img src={section.profiles[v.id].image} alt="" className="size-8 rounded object-contain"/>}
              </span>}
              <span className="flex min-w-0 items-center gap-1">{v.ours&&<Star className="shrink-0 fill-current"/>}
                <span className="line-clamp-2">{v.ours?"我方 · ":""}{vendorLabel({...v,model:section===group.sections[0]?v.model:section.profiles?.[v.id]?.model??""})}</span>
              </span>
              <span className={"text-xs tabular-nums "+(v.ours?"text-primary":rank===1?"text-accent-foreground":"text-muted-foreground")}>{total}分 · 第{rank}名</span>
            </Button></div><Resize vendor={v} edit={edit} disabled={readOnly}/>
          </TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          {view.before>0&&<TableRow aria-hidden style={{height:view.before}}/>}
          {view.shown.map(({id,kind,item,count},i)=>{
            const props={"data-index":view.offset+i,"aria-rowindex":view.offset+i+2,ref:view.measure}
            if(!item)return <TableRow key={id} {...props} data-group="">
            <TableCell><div className="flex items-center gap-1">{expand(kind,kind)}<strong>{kind}</strong>
              <span className="text-xs text-muted-foreground">{count}</span>
              <Button variant="ghost" size="sm" className="ml-auto px-1" aria-label={"添加"+kind+"指标"} disabled={readOnly} onClick={()=>{if(collapsed.includes(kind))collapse(kind);open({type:"metric",kind})}}><Plus/></Button>
            </div></TableCell>
            {vendors.map(v=><TableCell key={v.id}/>)}
          </TableRow>
            const {row:r,depth}=item
            return <TableRow key={id} {...props} {...arrange.target("row",r.id)} onClick={()=>select(r.id)} data-row={r.id} data-current={selected===r.id||panel&&current?.id===r.id?"":undefined}>
            <TableCell>
              <div className={styles.branch} data-child={depth>1?"":undefined} style={{marginInlineStart:"calc(var(--spacing) * "+(depth-1)*3+")"}}>
                {arrange.handle("row",r,siblings.get(r.parent??kind)!)}
                {parents.has(r.id)&&!narrowed&&expand(r.id,r.name)}
                <Button data-record="" className="min-w-0 flex-1 justify-start px-1 text-sm" variant="ghost" size="sm" disabled={readOnly} onClick={()=>{select(r.id);open({type:"metric",row:r,kind})}}>{r.name}</Button>
                {kind!=="性能"&&<span data-kind={r.category} className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium">{r.category}</span>}
                {depth<5&&<Button variant="ghost" size="sm" className="shrink-0 px-1" aria-label={"为"+r.name+"添加子指标"} disabled={readOnly} onClick={()=>{if(collapsed.includes(r.id))collapse(r.id);open({type:"metric",kind,parent:r})}}><Plus/></Button>}
              </div>
            </TableCell>
            {vendors.map(v=>{
              const value=raw(r,v)
              const Icon=typeof value==="string"?symbols[value]:undefined
              const label=display(r,v)
              return <TableCell key={v.id} data-ours={v.ours?"":undefined}>
                <Button variant="ghost" size="sm" disabled={readOnly} data-state-label={label} className="w-full justify-start gap-1.5 px-1 text-sm" title={r.cells[v.id]?.note} aria-label={vendorLabel(v)+" · "+r.name+" · "+label}
                  onFocus={()=>select(r.id)} onClick={()=>{select(r.id);open({type:"cell",row:r,vendor:v})}}>
                  {Icon&&<Icon className="size-4"/>}<span className="min-w-0">{label}</span>
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">{r.cells[v.id]?.category} {counted(section,r,depth)?score(r,v,doc.weights)+"分":"不计分"}</span>
                </Button>
              </TableCell>
            })}
          </TableRow>
          })}
          {view.after>0&&<TableRow aria-hidden style={{height:view.after}}/>}
        </TableBody>
      </Table>
      {!ordered.length&&narrowed&&<p role="status" className="p-4 text-sm text-muted-foreground">没有符合条件的指标。筛选不会改变总分。</p>}
    </div>
    {panel&&<Analysis report={report} scores={scores} weights={doc.weights} current={current} next={differences.length?next:undefined} close={()=>toggle(false)}/>}
  </div>
}
