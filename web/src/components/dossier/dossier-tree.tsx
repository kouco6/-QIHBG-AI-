import {type RefObject,useLayoutEffect,useImperativeHandle,useEffectEvent,useEffect,useMemo,useRef,useState} from "react"
import {FileText,Layers,ChartNoAxesColumn,ArrowLeftRight,Building2,Files,Link2,Network,Search,MoreHorizontal,Plus,ChevronDown,ChevronRight,Flag,Focus,ImageIcon,PanelLeftClose,Table2} from "lucide-react"
import {Popover,PopoverContent,PopoverTrigger} from "@capability-ui/popover"
import {Input} from "@capability-ui/input"
import {Button} from "@capability-ui/button"
import {type Hit,type outline} from "./outline"
import {flatten} from "@/lib/dossier-schema"
import {useAction} from "./use-action"
import s from "./dossier.module.css"

type TreeProps=Readonly<{hidden:boolean;query:string;search:(q:string)=>void;matches:Hit[];rows:ReturnType<typeof outline>;active:string;measure:RefObject<((value:number)=>void)|null>;flags:boolean;filter:(v:boolean)=>void;width:number;resize:(n:number)=>void
  jump:(id:string,point?:ReturnType<typeof outline>[number]["points"][number])=>void;focus:(id:string)=>void;hide:()=>void;editable:boolean;onAddRoot:()=>void
  onAddSibling:(id:string)=>void;onAddChild:(id:string)=>void;onToggleFlag:(id:string)=>void
  onMove:(id:string,delta:number)=>void;onDelete:(id:string)=>void}>
type SearchProps=Pick<TreeProps,"query"|"search"|"matches"|"flags">&Readonly<{result:(hit:Hit)=>void;scope:string;inRange:Set<string>}>
export function ReportSearch({query,search,matches,flags,result,scope,inRange}:SearchProps){
  const [choice,choose]=useState(0)
  const [list,display]=useState(false)
  const panel=useRef<HTMLDivElement>(null)
  const term=query.trim()
  const selected=Math.min(choice,matches.length-1)
  function pick(hit:Hit){search("");display(false);panel.current?.querySelector("input")?.blur();result(hit)}
  const popup=!!term&&list
  useEffect(()=>{
    if(popup)panel.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:"nearest"})
  },[selected,popup])
  function excerpt({text,context}:Hit){
    const lower=text.toLocaleLowerCase()
    const words=context?term.toLocaleLowerCase().split(/\s+/):[term.toLocaleLowerCase()]
    const spans=words.map(word=>({at:lower.indexOf(word),length:word.length})).filter(s=>s.at>=0).sort((a,b)=>a.at-b.at)
    if(!spans.length)return text
    let offset=0
    const parts=spans.map(({at,length})=>{
      if(at<offset)return null
      const start=Math.max(offset,at-14),before=(start>offset?"…":"")+text.slice(start,at)
      offset=at+length
      return <span key={at}>{before}<mark>{text.slice(at,offset)}</mark></span>
    })
    return <>{parts}{text.slice(offset,offset+32)}</>
  }
  return <div ref={panel} className={s.finder}>
        <Search aria-hidden className="absolute left-3 size-4 text-muted-foreground"/>
        {!query&&<kbd className="absolute right-3 rounded border bg-card px-1 text-xs text-muted-foreground">/</kbd>}
        <Input className="bg-muted/40 px-9" type="search" role="combobox" aria-label="搜索目录或正文" aria-expanded={popup} aria-controls="dossier-results"
          aria-activedescendant={popup&&selected>=0?"match-"+selected:undefined} placeholder="搜索目录或正文" value={query}
          onFocus={()=>display(true)} onBlur={()=>display(false)} onChange={e=>{search(e.target.value);display(true);choose(0)}}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return
            if(e.key==="Escape"){search("");display(false);e.currentTarget.blur()}
            if(e.key==="Enter"&&matches[selected]){e.preventDefault();pick(matches[selected]);e.currentTarget.blur()}
            if(matches.length&&["ArrowUp","ArrowDown"].includes(e.key)){
              e.preventDefault();display(true);choose((selected+(e.key==="ArrowDown"?1:-1)+matches.length)%matches.length)
            }
          }}/>
        {popup&&<div id="dossier-results" role="listbox" className={s.results} onMouseDown={e=>e.preventDefault()}>
          {matches.length>0&&<p className="p-2 text-xs text-muted-foreground">{matches.length} 个匹配结果</p>}
          {!matches.length&&<p className="p-3 text-sm">无匹配内容</p>}
          {matches.map((hit,i)=><Button key={i} size="content" variant="ghost" role="option" id={"match-"+i} aria-selected={selected===i}
            className="block w-full border-0 p-2 text-left whitespace-normal aria-selected:bg-muted" onClick={()=>pick(hit)}>
            <span className="block text-xs text-muted-foreground">{hit.path}</span>{excerpt(hit)}
            {!inRange.has(hit.id)&&(flags&&!hit.header||scope)&&<small className="block text-destructive">{flags?"定位时退出红旗筛选":"定位时返回全篇长卷"}</small>}
          </Button>)}
        </div>}
      </div>
}

function chapterIcon(title:string){
  if(/竞品|对比/.test(title))return ArrowLeftRight
  if(/行业|分类/.test(title))return Layers
  if(/市场|销售/.test(title))return ChartNoAxesColumn
  if(/公司|企业/.test(title))return Building2
  if(/标书|采购/.test(title))return Files
  if(/资料|来源/.test(title))return Link2
  return FileText
}

function Progress({measure,hide}:Pick<TreeProps,"measure"|"hide">){
  const [progress,set]=useState(0)
  useImperativeHandle(measure,()=>set,[])
  return <>
      <div className="flex items-center justify-between"><strong className="flex items-center gap-2 text-sm"><Network className="size-4 text-primary"/>调研分支</strong><span className="ml-auto text-xs text-muted-foreground tabular-nums">{progress}%</span>
        <Button size="icon-sm" variant="ghost" aria-label="收起目录" onClick={hide}><PanelLeftClose/></Button></div>
      <div className="order-last h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="阅读进度" aria-valuenow={progress}>
        <div className="h-full bg-primary" style={{width:progress+"%"}}/>
      </div>
  </>
}

export function Tree({hidden,query,search,matches,measure,flags,filter,width,resize,rows,active,jump,focus,hide,editable,onAddRoot,onAddSibling,onAddChild,onToggleFlag,onMove,onDelete}:TreeProps){
  const [menu,show]=useState("")
  const [normalLevel,setNormalLevel]=useState(0)
  // The filtered tree starts open without pressing a depth preset for the user.
  const [flagLevel,setFlagLevel]=useState<number|null>(null)
  const level=flags?flagLevel:normalLevel,setLevel=flags?setFlagLevel:setNormalLevel
  const [normalOpen,setNormal]=useState(()=>{
    const comparison=rows.find(r=>r.matrix&&r.parents.length&&flatten(r.node.blocks).some(b=>b.type==="table"&&b.rows.some(row=>row.some(c=>typeof c==="object"&&c.assetId))))
    return new Set([...rows.slice(0,1).map(r=>r.node.id),...comparison?.parents.map(p=>p.id)??[]])
  })
  const create=useAction((fn:()=>void,parents:string[]=[])=>{
    if(flags)filter(false)
    search("")
    if(parents.length)setNormal(old=>new Set([...old,...parents]))
    fn()
  })
  const [flagOpen,setFlagOpen]=useState(()=>new Set<string>())
  const expandedAll=useMemo(()=>level===null||level===Infinity?new Set(rows.flatMap(r=>[r.node.id,...r.points.map(p=>p.id)])):null,[level,rows])
  const open=expandedAll??(flags?flagOpen:normalOpen),set=flags?setFlagOpen:setNormal
  const panel=useRef<HTMLElement>(null)
  const drag=useRef<{left:number;width:number}|null>(null)
  const dragWidth=(delta:number)=>Math.max(260,Math.min(580,Math.round(delta)))
  const current=rows.find(r=>r.node.id===active||r.points.some(p=>p.id===active))
  const point=current?.points.find(p=>p.id===active)
  const path=JSON.stringify(current?[...current.parents.map(n=>n.id),...point?[current.node.id,...point.ancestors]:[]]:[])
  function expand(d:number){
    setLevel(d)
    if(d===Infinity)return
    set(new Set(rows.flatMap(r=>[
      ...r.parents.length<d-1?[r.node.id]:[],
      ...r.points.filter(p=>r.parents.length+p.ancestors.length+1<d-1).map(p=>p.id)
    ])))
  }
  const revealCurrent=useEffectEvent(()=>{
    if(level===null||level===Infinity)return
    const ids:string[]=JSON.parse(path)
    set(old=>ids.every(k=>old.has(k))?old:new Set([...old,...ids]))
  })
  useEffect(()=>{
    if(query||hidden)return
    const timer=setTimeout(()=>revealCurrent(),0)
    const frame=setTimeout(()=>{
      const el=panel.current?.querySelector('[aria-current="true"]')
      const nav=panel.current?.querySelector("nav")
      if(!el||!nav)return
      const bounds=nav.getBoundingClientRect(),row=el.getBoundingClientRect()
      const distance=row.top-bounds.top-(bounds.height-row.height)*.38
      if(row.top<bounds.top||row.bottom>bounds.bottom)nav.scrollBy({top:distance,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})
    },32)
    return ()=>{clearTimeout(frame);clearTimeout(timer)}
  },[active,path,query,hidden,flags])
  const navigate=useAction(jump),isolate=useAction(focus),child=useAction(onAddChild),sibling=useAction(onAddSibling)
  const toggle=useAction(onToggleFlag),move=useAction(onMove),remove=useAction(onDelete)
  const navigation=useMemo(()=>{
    const first=new Map<string|null,string>(),last=new Map<string|null,string>()
    for(const {node} of rows){
      if(!first.has(node.parent))first.set(node.parent,node.id)
      last.set(node.parent,node.id)
    }
    const keep=new Set<string>()
    const term=query.trim().toLocaleLowerCase()
    const hitPoints=new Set(matches.map(hit=>hit.point))
    const byId=new Map(rows.map(r=>[r.node.id,r]))
    for(const hit of matches){
      if(!byId.has(hit.id))continue
      keep.add(hit.id)
      for(const parent of byId.get(hit.id)?.parents??[])keep.add(parent.id)
    }
    return <nav className="min-h-0 flex-1 overflow-auto p-2 text-sm">
        {term&&!keep.size&&<p className="p-2 text-muted-foreground">{flags&&matches.length?"当前红旗范围无匹配，选择搜索结果可查看全文":"无匹配章节"}</p>}
        {rows.map(({node:n,parents,points,children,images,matrix})=>{
          if(term?!keep.has(n.id):parents.some(p=>!open.has(p.id)))return null
          const matching=new Set<string>()
          if(term)for(const pt of points)if(hitPoints.has(pt.id)){
            matching.add(pt.id)
            for(const id of pt.ancestors)matching.add(id)
          }
          const expanded=!!(term||open.has(n.id))
          const Icon=chapterIcon(n.title)
          const canFocus=children||!!n.blocks.length||!!n.sources.length
          return <div key={n.id}><div data-menu={menu===n.id} className={s.branch+" group"} data-root={!parents.length} data-node={n.id} data-edit={editable}>
            {parents.slice(-6).map(p=>{
              const next=parents[parents.indexOf(p)+1]??n
              return <i key={p.id} data-last={last.get(next.parent)===next.id}/>
            })}
            {children||points.length?<Button size="icon-xs" variant="ghost" aria-label={"展开或折叠"+n.title} aria-expanded={expanded}
              onClick={()=>{const next=new Set(open);if(expanded)next.delete(n.id);else next.add(n.id);set(next);setLevel(0);search("")}}>
              {expanded?<ChevronDown/>:<ChevronRight/>}</Button>:<span className={s.dot}/>}
            <Button variant="ghost" className="min-w-0 flex-1 shrink justify-start gap-1 px-1 text-left" title={n.title} onClick={()=>navigate(n.id)}>
              {!n.flag&&!parents.length&&<Icon className="size-3 shrink-0 text-primary"/>}{n.flag&&<Flag className="size-3 shrink-0 fill-destructive text-destructive"/>}<span className="truncate">{n.title||"未命名"}</span>
              {(matrix||images>0)&&<small className="ml-auto flex items-center gap-1 tabular-nums">
                {matrix&&<span className={s.pill}><Table2 className="size-3"/>{matrix}</span>}{images>0&&<><ImageIcon className="size-3"/>{images}</>}
              </small>}
            </Button>
            <div className="absolute right-0 flex rounded-md bg-card opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-has-focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-events-none group-hover:pointer-events-auto group-has-focus-visible:pointer-events-auto pointer-coarse:pointer-events-auto">
              {canFocus&&<Button variant="ghost" size="icon-xs" title="只看此分支" aria-label={"只看此分支 "+n.title} onClick={()=>{set(new Set([...open,n.id]));isolate(n.id)}}><Focus/></Button>}
              {editable&&<>
                <Button size="icon-xs" variant="ghost" title="新建子章节" aria-label="新建子章节" onClick={()=>create(()=>child(n.id),[...parents.map(p=>p.id),n.id])}><Plus/></Button>
                <Popover open={menu===n.id} onOpenChange={v=>show(v?n.id:"")}>
                  <PopoverTrigger asChild><Button size="icon-xs" variant="ghost" aria-label="章节操作"><MoreHorizontal/></Button></PopoverTrigger>
                  <PopoverContent align="end" className="grid w-36 gap-1 p-1" onCloseAutoFocus={e=>e.preventDefault()}>
                    {["新建同级",n.flag?"取消红旗":"标记红旗","上移章节","下移章节","删除章节"].map((name,i)=>{
                      const delta=i===2?-1:1
                      return <Button key={name} size="sm" variant="ghost" className={"justify-start "+(i===4?"text-destructive":"")}
                        disabled={(i===2&&first.get(n.parent)===n.id)||(i===3&&last.get(n.parent)===n.id)}
                        onClick={()=>{show("");if(!i)create(()=>sibling(n.id),parents.map(p=>p.id));else if(i===1)toggle(n.id);else if(i===4)remove(n.id);else move(n.id,delta)}}>{name}</Button>
                    })}
                  </PopoverContent>
                </Popover>
              </>}
            </div>
          </div>
          {expanded&&points.map(pt=>{
            if(term?!matching.has(pt.id):pt.ancestors.some(k=>!open.has(k)))return null
            const opened=!!term||open.has(pt.id)
            return <div key={pt.id} data-nav-point={pt.id} className={s.branch+" text-xs text-muted-foreground"}>
              {Array.from({length:Math.min(6,parents.length+1+pt.ancestors.length)},(_,i)=><i key={i}/>)}
              {pt.children?<Button size="icon-xs" variant="ghost" aria-label={"展开或折叠"+pt.label} aria-expanded={opened}
                onClick={()=>{const next=new Set(open);if(opened)next.delete(pt.id);else next.add(pt.id);set(next);setLevel(0);search("")}}>
                {opened?<ChevronDown/>:<ChevronRight/>}</Button>:<span className={s.dot}/>}
              <Button variant="ghost" size="xs" title={pt.label} className="min-w-0 flex-1 justify-start px-1" onClick={()=>navigate(n.id,pt)}>
                <span className="truncate">{pt.label||(editable&&<span className={s.placeholder}>输入要点…</span>)}</span>
              </Button>
            </div>
          })}
          </div>
        })}
      </nav>
  },[rows,matches,query,flags,menu,editable,open,set,setLevel,search,navigate,isolate,create,child,sibling,toggle,move,remove])
  useLayoutEffect(()=>{
    const nav=panel.current
    const id=CSS.escape(active)
    const item=nav?.querySelector('[data-node="'+id+'"],[data-nav-point="'+id+'"]')
    item?.setAttribute("aria-current","true")
    return ()=>item?.removeAttribute("aria-current")
  },[active,navigation])
  return <aside hidden={hidden} className={s.tree} ref={panel} style={{width}}>
    <div className="grid gap-3 border-b p-3">
      <Progress measure={measure} hide={hide}/>
      <div className={s.levels+" flex flex-wrap items-center gap-1"}>{[2,3,Infinity].map(d=>
        <Button key={d} aria-pressed={level===d} variant={level===d?"secondary":"ghost"} size="xs" onClick={()=>{search("");expand(d)}}>{d===Infinity?"全部展开":d+" 层"}</Button>)}
        <Button size="xs" variant={flags?"secondary":"ghost"} aria-pressed={flags} onClick={()=>{
          search("")
          filter(!flags)
        }}>
          <Flag className={"text-destructive "+(flags?"fill-current":"")}/>仅看红旗 ({rows.filter(r=>r.node.flag).length})</Button></div>
    </div>
    {navigation}
    {editable&&<Button variant="ghost" className="m-2 border border-dashed text-muted-foreground" onClick={()=>create(onAddRoot)}><Plus/>新建一级章节</Button>}
    <div role="separator" aria-label="调整目录宽度" aria-orientation="vertical" className={s.resize} tabIndex={0} aria-valuemin={260} aria-valuemax={580} aria-valuenow={width}
      onKeyDown={e=>{if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();resize(Math.min(580,Math.max(260,width+(e.key==="ArrowLeft"?-16:16))))}}}
      onPointerDown={e=>{
        const bounds=panel.current!.getBoundingClientRect()
        drag.current={left:bounds.left,width:bounds.width}
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e=>{
        if(!drag.current||!e.currentTarget.hasPointerCapture(e.pointerId))return
        const next=dragWidth(e.clientX-drag.current.left)
        e.currentTarget.style.transform="translateX("+(next-drag.current.width)+"px)"
      }}
      onLostPointerCapture={e=>{drag.current=null;e.currentTarget.style.transform=""}}
      onPointerUp={e=>{
        if(drag.current)resize(dragWidth(e.clientX-drag.current.left))
      }}/>
  </aside>
}
