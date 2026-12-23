import {useEffect,useRef,useState,useMemo,useLayoutEffect} from "react"
import {BookOpen,PencilLine,Maximize,Minimize,ArrowLeft,Download,Trash2,Undo2,Redo2,PanelLeftOpen,Plus,Sparkles,Upload} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {Badge} from "@capability-ui/badge"
import {ConfirmDialog} from "@capability-ui/confirm-dialog"
import {api,route,exportUrl} from "@/lib/dossier-api"
import {dossier,type Chapter,type Meta,type Project} from "@/lib/dossier-schema"
import type {LeaveGuard} from "../templates-page"
import {flaggedRows,outline,locate,searchReport,type Hit} from "./outline"
import {Tree,ReportSearch} from "./dossier-tree"
import {PlatformApiError} from "@/lib/platform-api"
import {useAction} from "./use-action"
import {FlagFilter,Reader} from "./dossier-reader"
import {Lightbox,type Album} from "./dossier-lightbox"
import s from "./dossier.module.css"

type PageProps=Readonly<{id?:string;registerGuard:(fn:LeaveGuard|null)=>void}>
let freshId=""
function blank(parent:string|null):Chapter{
  return {id:crypto.randomUUID(),parent,title:"",flag:false,position:0,tags:[],blocks:[],sources:[]}
}
function download(p:Meta){
  return <Button asChild variant="ghost" size="icon-sm"><a aria-label="导出" title="导出" onClick={e=>e.stopPropagation()} href={exportUrl(p.id)} download={p.name+".dossier.zip"}><Download/></a></Button>
}
const message=(e:unknown)=>e instanceof Error?e.message:"操作失败，请重试"
const open=(p:Meta)=>{location.hash=route+"/"+p.id}
export default function DossierPage({id,registerGuard}:PageProps){
  const [project,show]=useState<Project>()
  const [list,display]=useState<Meta[]>()
  const [error,fail]=useState("")
  const [busy,lock]=useState(false)
  const [dialog,toggle]=useState(false)
  const [deleting,remove]=useState<Meta>()
  const [name,rename]=useState("")
  const input=useRef<HTMLInputElement>(null)
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    let live=true
    void (id?api.get(id).then(p=>{if(live)show(p)}):api.list().then(l=>{if(live)display(l)})).catch(e=>{if(live)fail(message(e))})
    return ()=>{live=false}
  },[id,attempt])
  async function run(fn:()=>Promise<void>){
    lock(true);fail("")
    try{await fn()}catch(e){fail(message(e))}finally{lock(false)}
  }
  if(project)return <Workspace initial={project} fresh={freshId===project.id} registerGuard={registerGuard}/>
  if(!list)return error?<p role="alert">{error} <Button onClick={()=>{fail("");retry(attempt+1)}}>重试</Button></p>:<div role="status" className="h-48 animate-pulse rounded-xl bg-muted p-6">正在加载调研…</div>
  return <div className="min-w-0">
    <div className={s.row}><h1 className="mr-auto text-xl font-semibold">调研工作台 <Badge variant="secondary">内测</Badge></h1>
      <input ref={input} hidden type="file" aria-label="调研压缩包" accept=".zip" onChange={e=>{
        const file=e.target.files?.[0];e.target.value=""
        if(file)void run(async()=>{if(!file.name.endsWith(".dossier.zip"))throw Error("请选择 .dossier.zip 文件");open(await api.import(file))})
      }}/>
      <Button disabled={busy} variant="outline" onClick={()=>input.current?.click()}><Upload/>导入 .dossier.zip</Button>
      <Button disabled={busy} variant="outline" onClick={()=>run(async()=>open(await api.create("内置全组件示例调研","demo")))}><Sparkles/>创建示例调研</Button>
      <Button disabled={busy} onClick={()=>{rename("");toggle(true)}}><Plus/>新建空白调研</Button>
    </div>
    {error&&<p role="alert" className="my-4 text-destructive">{error}</p>}
    {busy&&<p role="status">正在处理…</p>}
    <div className="mt-5 overflow-hidden rounded-xl border bg-card text-sm">
      <h2 className="border-b p-4 font-semibold">我的调研 <Badge variant="secondary">{list.length}</Badge></h2>
      <div className={s.head}><span>项目</span><span>版本</span><span>更新时间</span><span className="text-right">操作</span></div>
      {!list.length&&<p className="p-8 text-center text-muted-foreground">还没有调研项目。创建示例调研，体验完整的阅读与编辑。</p>}
      {list.map(p=><div key={p.id} className={s.record+" group cursor-pointer focus-within:bg-muted"} onClick={()=>open(p)}>
        <div className="min-w-0"><Button variant="ghost" size="content" className="block max-w-full cursor-pointer truncate font-semibold group-hover:text-primary" onClick={e=>{e.stopPropagation();open(p)}}>{p.name}</Button>
          <p className="truncate text-muted-foreground">{searchReport.plain(p.summary)}</p></div><span>V{p.revision}</span>
        <time>{new Date(p.updated_at).toLocaleString("zh-CN",{hour12:false})}</time>
        <div className="flex justify-end opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">{download(p)}
          <Button aria-label="删除" title="删除" className="text-destructive" disabled={busy} variant="ghost" size="icon-sm" onClick={e=>{e.stopPropagation();remove(p)}}><Trash2/></Button></div>
      </div>)}
    </div>
    <ConfirmDialog open={!!deleting} onOpenChange={v=>{if(!v)remove(undefined)}} tone="danger" title="删除调研"
      description={"「"+deleting?.name+"」将从列表移除，保留历史记录。"} confirmLabel="确认删除"
      onConfirm={()=>{if(deleting)void run(async()=>{await api.remove(deleting);display(await api.list())});remove(undefined)}}/>
    <ConfirmDialog open={dialog} onOpenChange={toggle} title="新建空白调研" description="创建后可在编辑模式中添加章节和内容。"
      confirmLabel="创建项目" confirmDisabled={!name.trim()||[...name].length>160}
      onConfirm={()=>{toggle(false);void run(async()=>{const created=await api.create(name);freshId=created.id;open(created)})}}>
      <Input aria-label="项目名称" placeholder="项目名称" value={name} onChange={e=>rename(e.target.value)}/>
    </ConfirmDialog>
  </div>
}

type WorkspaceProps=PageProps&Readonly<{initial:Project;fresh:boolean}>
function Workspace({initial,fresh,registerGuard}:WorkspaceProps){
  const [p,set]=useState(()=>fresh&&!initial.nodes.length?{...initial,nodes:[blank(null)]}:initial)
  const [activeTarget,activate]=useState(fresh?"title:"+p.nodes[0].id:"")
  useEffect(()=>{if(fresh)freshId=""},[fresh])
  const [blocked,block]=useState(false)
  const [uploading,stage]=useState("")
  const [invalid,warn]=useState("")
  const pending=useRef<Promise<Project|undefined>|null>(null)
  const lastChange=useRef(0)
  useLayoutEffect(()=>{if(fresh)lastChange.current=Date.now()},[fresh])
  const flush=useRef(false)
  const [baseline,commit]=useState(initial)
  const [history,record]=useState<Project[]>([])
  const [future,redo]=useState<Project[]>([])
  const typing=useRef<{element:EventTarget;time:number}|undefined>(undefined)
  const inputEvent=useRef<EventTarget|null>(null)
  const dirty=p!==baseline
  const [question,ask]=useState<{title:string;description:string;answer:(ok:boolean)=>void}>()
  const [edit,mode]=useState(fresh)
  const [error,fail]=useState("")
  const [busy,lock]=useState(false)
  const [album,show]=useState<Album>()
  const [scope,focus]=useState("")
  const [active,select]=useState(p.nodes[0]?.id??"")
  const [mobile,setMobile]=useState(()=>matchMedia("(max-width: 760px)").matches)
  const [hidden,hide]=useState(mobile)
  const drawer=mobile&&!hidden
  const rail=useRef<HTMLButtonElement>(null)
  const work=useRef<HTMLDivElement>(null)
  const [coarse,setCoarse]=useState(()=>matchMedia("(pointer: coarse)").matches)
  useLayoutEffect(()=>{
    const el=work.current!,media=matchMedia("(pointer: coarse)")
    const changed=()=>setCoarse(media.matches)
    let previous:boolean|undefined
    const update=(width:number)=>{
      const narrow=width<=760
      if(previous!==narrow){previous=narrow;setMobile(narrow);hide(narrow)}
    }
    update(el.clientWidth)
    const observer=new ResizeObserver(([entry])=>update(entry.contentRect.width))
    observer.observe(el)
    media.addEventListener("change",changed)
    return ()=>{observer.disconnect();media.removeEventListener("change",changed)}
  },[])
  useLayoutEffect(()=>{
    if(!drawer)return
    const button=rail.current
    button?.parentElement?.querySelector<HTMLButtonElement>("aside button")?.focus({preventScroll:true})
    return ()=>button?.focus({preventScroll:true})
  },[drawer])
  const [full,fullscreen]=useState(!fresh)
  const [query,search]=useState("")
  const [width,resize]=useState(304)
  const [flags,filter]=useState(false)
  const measure=useRef<(value:number)=>void>(null)
  type ReadingPlace={id:string;offset:number;y:number;active:string}
  const previous=useRef<ReadingPlace|null>(null)
  const [target,go]=useState<{id:string;hit?:Hit;instant?:boolean;restore?:ReadingPlace}>()
  const pinnedY=useRef<number|null>(null)
  const stop=useRef(0)
  const panel=useRef<HTMLDivElement>(null)
  const anchor=useRef<{el:HTMLElement;y:number;block?:string}|null>(null)
  function releaseMovedPin(y:number){
    if(pinnedY.current===null||pinnedY.current===y)return
    // Keep the hit key stable so leaving a search does not remount the table.
    pinnedY.current=null
    stop.current=0
    CSS.highlights?.delete("dossier-match")
  }
  function reflow(change:()=>void){
    stop.current=0
    const area=panel.current
    if(area)releaseMovedPin(area.scrollTop)
    if(area&&area.scrollTop>0){
      const {top,bottom}=area.getBoundingClientRect()
      // The single-table heading splits into two editable titles. Anchor its
      // persistent block when the user is looking at the search result.
      const table=target&&(!target.hit?.term||pinnedY.current!==null)&&document.getElementById("chapter-"+target.id)?.querySelector<HTMLElement>('[data-content="table"]')
      const y=table?table.getBoundingClientRect().top:undefined
      const row=Array.from(area.querySelectorAll<HTMLTableElement>("[data-matrix] table")).find(t=>{
        const rect=t.getBoundingClientRect()
        return rect.top<top&&rect.bottom>top
      })
      const visibleRow=row&&Array.from(row.tBodies[0].rows).find(tr=>tr.getBoundingClientRect().bottom>top+row.tHead!.offsetHeight)
      const el=visibleRow??(table&&y!==undefined&&y>=top&&y<bottom?table:
        Array.from(area.querySelectorAll<HTMLElement>("[data-point],h2,[data-content]:not([data-content=bullets])")).find(el=>el.getBoundingClientRect().bottom>top))
      if(el)anchor.current={el,y:el.getBoundingClientRect().top-top,block:el.closest<HTMLElement>("[data-block]")?.dataset.block}
    }
    change()
    const snapshot=anchor.current
    requestAnimationFrame(()=>{if(anchor.current===snapshot)anchor.current=null})
  }
  const previousMode=useRef(edit)
  useLayoutEffect(()=>{
    const point=anchor.current
    const area=panel.current
    if(point&&area){
      const el=point.el.isConnected?point.el:point.block?
        area.querySelector<HTMLElement>('[data-block="'+CSS.escape(point.block)+'"]'):null
      if(el?.getClientRects().length)area.scrollTop+=el.getBoundingClientRect().top-area.getBoundingClientRect().top-point.y
    }
    const switched=previousMode.current!==edit
    previousMode.current=edit
    if((switched||point)&&area&&pinnedY.current!==null&&target?.hit?.term){
      const section=document.getElementById("chapter-"+target.id)
      if(section){
        locate(section,target.hit)
        pinnedY.current=area.scrollTop
      }
    }
    anchor.current=null
  },[edit,full,width,hidden,target])
  const rows=useMemo(()=>outline(p.nodes),[p.nodes])
  const matches=useMemo(()=>searchReport(rows,p.name,query.trim()),[rows,p.name,query])
  const imageCount=useMemo(()=>{
    if(edit)return 0
    const hashes=new Map(p.assets.map(a=>[a.id,a.sha256]))
    return new Set(rows.flatMap(r=>r.assets.map(id=>hashes.get(id))).filter(Boolean)).size
  },[p.assets,rows,edit])
  const treeRows=useMemo(()=>flags?flaggedRows(rows):rows,[flags,rows])
  const visible=useMemo(()=>scope?treeRows.filter(r=>r.node.id===scope||r.parents.some(n=>n.id===scope)):treeRows,[treeRows,scope])
  const current=rows.find(r=>r.node.id===scope)
  const layout=useMemo(()=>visible.map(r=>r.layoutKey).join(""),[visible])
  const refreshLayout=useRef<()=>void>(undefined)
  useLayoutEffect(()=>{
    const area=panel.current!,article=area.firstElementChild!
    let anchors:{id:string;top:number}[]=[]
    let tables:{head:HTMLTableSectionElement;top:number;limit:number;offset:number}[]=[]
    let frame=0
    const update=()=>{
      frame=0
      const y=area.scrollTop
      const max=Math.max(1,area.scrollHeight-area.clientHeight)
      measure.current?.(Math.round(Math.max(0,Math.min(1,y/max))*100))
      // All geometry is cached. Only the table crossing the viewport needs writes.
      for(const table of tables){
        const offset=Math.max(0,Math.min(y-table.top,table.limit))
        if(offset!==table.offset){
          table.head.style.top=offset?offset+"px":""
          table.offset=offset
        }
      }
      releaseMovedPin(y)
      if(performance.now()<stop.current||!anchors.length||pinnedY.current===y)return
      let lo=0,hi=anchors.length
      while(lo<hi){
        const mid=(lo+hi)>>1
        if(anchors[mid].top<=y+84)lo=mid+1
        else hi=mid
      }
      select(anchors[Math.max(0,lo-1)].id)
    }
    const refresh=()=>{
      cancelAnimationFrame(frame)
      const start=area.getBoundingClientRect().top-area.scrollTop
      anchors=[]
      for(const el of article.querySelectorAll<HTMLElement>("section[data-chapter],[data-point]")){
        const rect=el.getBoundingClientRect()
        if(rect.height)anchors.push({id:el.dataset.point??el.dataset.chapter!,top:rect.top-start})
      }
      tables=Array.from(article.querySelectorAll<HTMLTableElement>("[data-matrix] table"),table=>{
        const rect=table.getBoundingClientRect(),head=table.tHead!
        return {head,top:rect.top-start,limit:rect.height-head.offsetHeight,offset:-1}
      })
      update()
    }
    refreshLayout.current=refresh
    const observer=new ResizeObserver(refresh)
    observer.observe(article);observer.observe(area)
    const scroll=()=>{if(!frame)frame=requestAnimationFrame(update)}
    area.addEventListener("scroll",scroll)
    return ()=>{
      cancelAnimationFrame(frame);observer.disconnect()
      area.removeEventListener("scroll",scroll);refreshLayout.current=undefined
    }
  },[])
  useLayoutEffect(()=>{
    const frame=requestAnimationFrame(()=>refreshLayout.current?.())
    return ()=>cancelAnimationFrame(frame)
  },[layout,edit,target?.hit?.reset])
  useEffect(()=>()=>{CSS.highlights?.delete("dossier-match")},[])
  const chapterId=rows.find(r=>r.points.some(pt=>pt.id===active))?.node.id??active
  const memory="dossier:position:"+p.owner+":"+p.id
  useLayoutEffect(()=>{
    try{if(!fresh)panel.current!.scrollTop=Number(localStorage.getItem(memory))||0}catch{/* Private browsing. */}
  },[memory,fresh])
  function toggleFlags(v:boolean){
    const area=panel.current!
    if(v&&!flags&&!scope){
      const section=document.getElementById("chapter-"+chapterId)
      previous.current={id:chapterId,active,y:area.scrollTop,offset:section?section.getBoundingClientRect().top-area.getBoundingClientRect().top:0}
    }
    filter(v);focus("");activate("");search("")
    const restore=v?null:previous.current
    if(!v)previous.current=null
    const returning=restore&&rows.find(r=>r.node.id===restore.id)
    if(restore&&returning){
      select(returning.points.some(pt=>pt.id===restore.active)?restore.active:restore.id);go({id:restore.id,instant:true,restore})
      return
    }
    const id=v?rows.find(r=>r.node.flag)?.node.id:chapterId
    if(id){select(id);go({id,instant:true})}
    else go(undefined)
  }
  function change(data:Partial<Project>){
    lastChange.current=Date.now()
    warn("")
    if(!blocked)fail("")
    const field=inputEvent.current,prev=typing.current
    if(!field||field!==prev?.element||lastChange.current-prev.time>600)record(old=>[...old.slice(-39),p])
    typing.current=field?{element:field,time:lastChange.current}:undefined
    inputEvent.current=null
    redo([])
    set(old=>({...old,...data}))
  }
  function jump(id:string,root?:string,hit?:Hit){
    if(root!==undefined||!visible.some(r=>r.node.id===id)){
      filter(false);previous.current=null;search("")
    }
    activate("")
    if(mobile)hide(true)
    focus(root??(visible.some(r=>r.node.id===id)?scope:""))
    select(hit?.point??id);go({id,hit,instant:root===""||!!hit&&!hit.point})
  }
  useLayoutEffect(()=>{
    pinnedY.current=null
    CSS.highlights?.delete("dossier-match")
    if(!target)return
    const area=panel.current!
    const el=document.getElementById("chapter-"+target.id)
    if(!el)return
    const dest=locate(el,target.hit)
    const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches
    const flash=()=>{
      if(!reduced&&!target.restore)dest.animate([{backgroundColor:"color-mix(in srgb,var(--primary) 19%,var(--card))"},{backgroundColor:"transparent"}],1500)
    }
    const align=()=>{
      if(target.restore){
        const {offset,y}=target.restore
        area.scrollTop=y===0?0:area.scrollTop+el.getBoundingClientRect().top-area.getBoundingClientRect().top-offset
      }else if(target.hit?.cell||target.hit?.term)dest.scrollIntoView({block:"center",inline:"center",behavior:"instant"})
      else area.scrollTop=position()
      if(target.hit?.term||target.restore)pinnedY.current=area.scrollTop
    }
    const heading=target.hit?dest:el
    const position=()=>area.scrollTop+heading.getBoundingClientRect().top-area.getBoundingClientRect().top-
      (target.hit?heading.dataset.content==="table"?24:60:0)
    if(!target.instant&&!reduced&&!target.hit?.cell){
      const from=area.scrollTop,to=Math.max(0,Math.min(position(),area.scrollHeight-area.clientHeight))
      const duration=Math.min(650,200+Math.sqrt(Math.abs(to-from))*4),start=performance.now()
      let frame=0
      stop.current=Infinity
      const tick=(now:number)=>{
        if(!stop.current)return
        const t=Math.max(0,Math.min(1,(now-start)/duration))
        area.scrollTop=from+(to-from)*(1-(1-t)**3)
        if(t<1)frame=requestAnimationFrame(tick)
        else{stop.current=performance.now()+80;flash()}
      }
      frame=requestAnimationFrame(tick)
      return ()=>{cancelAnimationFrame(frame);stop.current=0}
    }
    stop.current=performance.now()+80
    align()
    flash()
    // Earlier chapters can change height as charts and diagrams mount on return.
    const observer=new ResizeObserver(()=>{if(stop.current)align()})
    observer.observe(area.firstElementChild!)
    const timer=setTimeout(()=>observer.disconnect(),900)
    return ()=>{clearTimeout(timer);observer.disconnect()}
  },[target])
  useLayoutEffect(()=>{
    if(edit||flags||scope)return
    const area=panel.current!
    let y=area.scrollTop,timer:ReturnType<typeof setTimeout>|undefined
    const save=()=>{
      clearTimeout(timer)
      try{localStorage.setItem(memory,String(y))}catch{/* Storage may be disabled. */}
    }
    const scroll=()=>{y=area.scrollTop;clearTimeout(timer);timer=setTimeout(save,200)}
    area.addEventListener("scroll",scroll)
    window.addEventListener("pagehide",save)
    return ()=>{save();area.removeEventListener("scroll",scroll);window.removeEventListener("pagehide",save)}
  },[edit,flags,scope,memory])
  useEffect(()=>{
    registerGuard(async()=>{
      if(busy||uploading)return false
      if(!dirty)return true
      return new Promise<boolean>(answer=>ask({title:"放弃未保存的修改？",description:"离开后将丢失本次未保存的正文和分支修改。",answer}))
    })
    const unload=(e:BeforeUnloadEvent)=>{if(dirty||busy||uploading){e.preventDefault();e.returnValue=true}}
    window.addEventListener("beforeunload",unload)
    return ()=>{registerGuard(null);window.removeEventListener("beforeunload",unload)}
  },[dirty,busy,uploading,registerGuard])
  function report(e:unknown){
    if(e instanceof PlatformApiError&&e.status===409)block(true)
    fail(message(e))
  }
  function save(){
    if(!dirty||blocked||question)return
    if(pending.current||uploading){flush.current=true;return}
    flush.current=false
    const parsed=dossier.safeParse(p)
    if(!parsed.success){warn(parsed.error.issues[0].message);return}
    lock(true);fail("")
    pending.current=api.save(p).then(saved=>{
      // The dossier API echoes the submitted nodes unchanged. Retain their
      // identity while accepting the updated revision and filtered assets.
      const result={...saved,nodes:p.nodes}
      commit(result)
      set(current=>current===p?result:{...current,revision:saved.revision,updated_at:saved.updated_at})
      return saved
    }).catch(e=>{report(e);return undefined}).finally(()=>{pending.current=null;lock(false)})
  }
  const saveLatest=useAction(save)
  const shortcut=useAction((e:KeyboardEvent)=>{
      const chord=full&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"
      const slash=e.key==="/"&&!e.metaKey&&!e.ctrlKey&&!(e.target as Element)?.closest?.("input,textarea,[contenteditable=true]")
      if(!chord&&!slash)return
      if(chord)e.stopPropagation()
      if(e.altKey||e.isComposing||album||question||(e.target as Element)?.closest?.("[role=dialog],dialog"))return
      e.preventDefault()
      e.stopPropagation()
      if(drawer)hide(true)
      requestAnimationFrame(()=>panel.current?.closest("."+s.work)?.querySelector<HTMLInputElement>('input[type="search"]')?.focus())
  })
  const key=useAction((e:KeyboardEvent)=>{
      if(e.isComposing||e.keyCode===229)return
      if(edit&&!album&&!question&&!uploading&&(e.ctrlKey||e.metaKey)&&!e.altKey&&
        !(e.target as Element)?.closest?.('input[type="search"],[role=dialog]')&&["z","y"].includes(e.key.toLowerCase())){
        e.preventDefault();restore(e.shiftKey||e.key.toLowerCase()==="y");return
      }
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();save()}
      if(e.key==="Escape"&&!e.isComposing&&!album&&!question&&!e.defaultPrevented){if(drawer)hide(true);else activate("")}
  })
  useLayoutEffect(()=>{
    addEventListener("keydown",shortcut,true)
    addEventListener("keydown",key)
    return ()=>{removeEventListener("keydown",shortcut,true);removeEventListener("keydown",key)}
  },[shortcut,key])
  useEffect(()=>{
    if(!dirty||busy||blocked||error||invalid||question||uploading)return
    const elapsed=Date.now()-lastChange.current
    const timer=setTimeout(saveLatest,flush.current?0:Math.max(0,1200-elapsed))
    return ()=>clearTimeout(timer)
  },[p,dirty,busy,blocked,error,invalid,question,uploading,saveLatest])
  async function batch(files:File[]){
    stage("上传中…")
    try{
      if(blocked)throw Error(error)
      const current=pending.current?await pending.current:p
      if(!current)throw Error("保存失败，请检查版本冲突或网络连接，保留本地草稿后再上传。")
      const added=[]
      for(const file of files){
        stage("上传中 "+(added.length+1)+" / "+files.length)
        added.push(await api.upload(current,file))
      }
      const assets=new Map(added.map(a=>[a.id,a]))
      set(old=>({...old,assets:[...new Map([...old.assets.map(a=>[a.id,a] as const),...assets]).values()]}))
      return added
    }catch(e){report(e);throw e}finally{stage("")}
  }
  async function upload(file:File){
    return (await batch([file]))[0]
  }
  function update(id:string,patch:Partial<Chapter>){
    change({nodes:p.nodes.map(n=>n.id===id?{...n,...patch}:n)})
  }
  const find=(id:string)=>p.nodes.find(n=>n.id===id)!
  const siblings=(parent:string|null)=>rows.map(r=>r.node).filter(n=>n.parent===parent)
  function reorder(list:Chapter[]){
    const order=new Map(list.map((n,i)=>[n.id,i]))
    change({nodes:p.nodes.concat(list.filter(n=>!p.nodes.includes(n))).map(n=>order.has(n.id)?{...n,position:order.get(n.id)!}:n)})
  }
  function add(parent:string|null,after?:Chapter){
    const n=blank(parent),list=siblings(parent)
    list.splice(after?list.indexOf(after)+1:list.length,0,n)
    reorder(list)
    jump(n.id,parent&&visible.some(r=>r.node.id===parent)?scope:"")
    activate("title:"+n.id)
  }
  function move(id:string,delta:number){
    const n=find(id),list=siblings(n.parent),i=list.indexOf(n)
    if(!list[i+delta])return
    list.splice(i,1);list.splice(i+delta,0,n);reorder(list);jump(id)
  }
  function removeChapter(id:string){
    const n=find(id)
    ask({title:"删除章节",description:"将删除「"+n.title+"」及全部子章节。删除后可撤销。",answer:ok=>{
      if(!ok)return
      const nodes=rows.filter(r=>r.node!==n&&!r.parents.includes(n)).map(r=>r.node)
      change({nodes});focus("");select(nodes[0]?.id??"");activate("")
    }})
  }
  function restore(forward:boolean){
    const last=(forward?future:history).at(-1)
    if(!last)return
    lastChange.current=Date.now()
    set({...last,revision:baseline.revision,updated_at:baseline.updated_at})
    typing.current=undefined
    record(forward?[...history,p]:history.slice(0,-1))
    redo(forward?future.slice(0,-1):[...future,p])
    focus("");activate("");warn("")
    if(!blocked)fail("")
    if(!last.nodes.some(n=>n.id===active))select(last.nodes[0]?.id??"")
  }
  const actions={
    sibling:useAction((n:Chapter)=>add(n.parent,n)),batch:useAction(batch),upload:useAction(upload),
    change:useAction(change),update:useAction(update),start:useAction(()=>{mode(true);add(null)})
  }
  function switchMode(next:boolean){
    if(edit===next){activate("");return}
    reflow(()=>{mode(next);activate("")})
  }
  return <div ref={work} data-mode={edit?"edit":"read"} className={s.work+(full?" "+s.full:"")} inert={!!uploading} onInputCapture={e=>{
    inputEvent.current=e.target
    queueMicrotask(()=>{inputEvent.current=null})
  }} onPointerDown={e=>{
    if(!(e.target as Element).closest("button,a,input,textarea,label,dialog,[data-inline],[data-slot=popover-content],[role=dialog],[role=listbox],[role=switch]"))activate("")
  }}>
    <div className={s.toolbar} onPointerDown={()=>{if(drawer)hide(true)}}>
      <Button size="icon" title="项目列表" aria-label="项目列表" disabled={busy} onClick={()=>location.hash=route}><ArrowLeft/></Button>
      <h1 className="min-w-0 flex-1 truncate font-semibold" title={p.name}>{p.name}</h1>
      <div className={s.viewTabs}>
        <Button variant="ghost" aria-pressed={!edit} onClick={()=>switchMode(false)}><BookOpen/>阅读</Button>
        <Button variant="ghost" aria-pressed={edit} onClick={()=>switchMode(true)}><PencilLine/>编辑</Button>
      </div>
      <ReportSearch query={query} search={search} matches={matches} flags={flags}
        result={hit=>jump(hit.id,"",{...hit,reset:performance.now()})}/>
      <FlagFilter flags={flags} toggleFlags={toggleFlags}/>
      {!edit&&<span className={s.stats}>{rows.length} 章节 · {imageCount} 原图</span>}
      <span role="status" title={invalid} className={"text-xs "+(invalid||error?"text-destructive":"text-muted-foreground")}>
        {invalid?"待修正，暂未保存":uploading?uploading:busy?"保存中…":dirty?"未保存…":edit?"已保存 ✓":""}</span>
      {edit&&[false,true].map(forward=>{
        const title=forward?"重做":"撤销",empty=!(forward?future:history).length
        return <span key={title} title={empty?"暂无可"+title+"的操作":title+(forward?" (Ctrl/⌘ Shift Z)":" (Ctrl/⌘ Z)")}>
          <Button size="xs" variant="ghost" disabled={empty} onClick={()=>restore(forward)}>{forward?<Redo2/>:<Undo2/>}{title}</Button></span>
      })}
      {dirty||busy?<Button disabled size="icon-sm" variant="ghost" aria-label="保存后导出"><Download/></Button>:download(p)}
      <Button size="icon-sm" variant="ghost" aria-label={full?"退出全屏":"全屏"} title={full?"退出全屏":"全屏"}
        onClick={()=>reflow(()=>fullscreen(!full))}>{full?<Minimize/>:<Maximize/>}</Button>
    </div>
    {error&&<div role="alert" className="p-2 text-sm text-destructive">{error}
      {!blocked&&dirty&&<Button size="xs" variant="ghost" onClick={save}>重试保存</Button>}</div>}
    <div className={s.split+" relative flex min-h-0 flex-1"}>
      {(mobile||hidden)&&<Button ref={rail} className={s.rail} aria-expanded={!hidden} aria-label="展开目录" variant="ghost" size="icon-sm" onClick={()=>mobile?hide(false):reflow(()=>hide(false))}><PanelLeftOpen/><span>调研分支</span></Button>}
      {drawer&&<div className={s.scrim} aria-hidden onClick={()=>hide(true)}/>}
      <Tree hidden={hidden} query={query} search={search} matches={matches} rows={treeRows} measure={measure} flags={flags} filter={toggleFlags} width={width}
          resize={v=>reflow(()=>resize(v))} active={active}
          jump={(id,point)=>jump(id,undefined,point?{id,point:point.id,reset:performance.now(),path:"",term:"",text:""}:undefined)} focus={id=>jump(id,id)} hide={()=>mobile?hide(true):reflow(()=>hide(true))}
          editable={edit} onAddRoot={()=>add(null)} onAddSibling={id=>add(find(id).parent,find(id))}
          onAddChild={id=>add(id)} onToggleFlag={id=>update(id,{flag:!find(id).flag})} onMove={move} onDelete={removeChapter}/>

      <div inert={drawer} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {(flags||current)&&<div className="flex items-center gap-2 border-b bg-muted/60 px-4 py-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{flags?"仅看红旗 · "+visible.filter(r=>r.node.flag).length+" 个重点章节":[p.name,...(current?.parents??[]).map(n=>n.title),current?.node.title].join(" / ")}</span>
        <Button variant="outline" size="xs" onClick={()=>flags?toggleFlags(false):jump(scope||chapterId,"")}>返回全篇长卷</Button>
      </div>}
      <div className={s.pane} ref={panel} data-reader="" tabIndex={0} aria-label="专题长卷" onWheel={()=>stop.current=0} onPointerDown={()=>stop.current=0}
        onKeyDown={()=>stop.current=0}>
        <article className={s.report}>
          {flags&&!visible.length&&<p className="text-muted-foreground">暂无红旗章节</p>}
          <Reader {...actions} compact={coarse||mobile} flags={flags} hit={target?.hit} project={p} visible={visible} scope={scope}
            editable={edit} activeTarget={activeTarget} activate={activate} show={show}/>
        </article>
      </div>
      </div>
    </div>
    {question&&<ConfirmDialog open title={question.title} description={question.description} tone="danger"
      confirmLabel="确认" onOpenChange={v=>{if(!v){question.answer(false);ask(undefined)}}}
      onConfirm={()=>{question.answer(true);ask(undefined)}}/>}
    {album&&<Lightbox album={album} close={()=>show(undefined)}/>}
  </div>
}
