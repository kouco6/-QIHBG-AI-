import {Textarea} from "@capability-ui/textarea"
import {Input} from "@capability-ui/input"
import {memo,useEffect,useState,useRef,useLayoutEffect,type ReactNode} from "react"
import {BarChart,Bar,LabelList,XAxis,YAxis,Tooltip,Legend,ResponsiveContainer,PieChart,Pie,LineChart,Line} from "recharts"
import katex from "katex"
import "katex/dist/katex.min.css"
import {Button} from "@capability-ui/button"
import {Badge} from "@capability-ui/badge"
import {useAssetUrl} from "@/lib/dossier-api"
import {flatten,pictures,type Chapter,type Block,type Of,type Point,type Project,type Asset} from "@/lib/dossier-schema"
import {Matrix} from "./dossier-matrix"
import {Photo,type Album} from "./dossier-lightbox"
import {Flag,ArrowUp,ArrowDown,ArrowLeft,ArrowRight,Trash2,X,Plus,Pencil,Tag,List,ChartColumn,Table2,Images,Info,Hash} from "lucide-react"
import {Switch} from "@capability-ui/switch"
import {Popover,PopoverAnchor,PopoverContent} from "@capability-ui/popover"
import {Editor} from "./dossier-editor"
import {searchReport,type outline,type Hit} from "./outline"
import s from "./dossier.module.css"

let diagrams:Promise<typeof import("mermaid").default>|undefined
function Diagram({code}:Readonly<{code:string}>){
  const [src,set]=useState("")
  useEffect(()=>{
    let active=true
    diagrams??=import("mermaid").then(({default:m})=>{
      m.initialize({startOnLoad:false,securityLevel:"strict",suppressErrorRendering:true,flowchart:{htmlLabels:false}})
      return m
    })
    void diagrams.then(async m=>{
      if(!active)return
      if(/%%\{|^\s*---/.test(code))throw Error()
      const {svg}=await m.render("flow"+crypto.randomUUID(),code)
      if(active)set("data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg))
    }).catch(()=>{if(active)set("error")})
    return ()=>{active=false}
  },[code])
  if(src==="error")return <div role="alert">流程图无法渲染，请检查语法。<pre className="whitespace-pre-wrap">{code}</pre></div>
  return src?<img className="mx-auto max-h-96" src={src} alt="流程图"/>:<span>正在绘制…</span>
}
const Chart=memo(function Chart({b,active}:Readonly<{b:Of<"chart">;active:boolean}>){
  const horizontal=b.chartType==="hbar"
  const color=(i:number)=>"var(--chart-"+(i%5+1)+")"
  const data=b.data.map(row=>Object.fromEntries([["category",row[b.xKey]],...b.series.map((v,i)=>["v"+i,Number.isFinite(Number(row[v.key]))?Number(row[v.key]):0])]))
  const axisWidth=data.reduce((w,r)=>Math.min(180,Math.max(w,[...String(r.category)].length*15+12)),50)
  const single=b.series.length===1
  if(horizontal&&single)data.forEach((row,i)=>{
    Object.assign(row,{fill:row.category==="其他"?"color-mix(in srgb,var(--muted-foreground) 60%,var(--muted))":i<2?color(i):color(4)})
  })
  const axes=<><XAxis type={horizontal?"number":"category"} dataKey={horizontal?undefined:"category"}/>
    <YAxis interval={horizontal?0:undefined} width={horizontal?axisWidth:undefined} type={horizontal?"category":"number"} dataKey={horizontal?"category":undefined}/>
    <Tooltip cursor={{fill:"color-mix(in srgb,var(--primary) 5%,transparent)"}} contentStyle={{background:"var(--card)",borderColor:"var(--border)"}}/>{!single&&<Legend/>}</>
  return <div><strong>{b.title} {b.unit}</strong><div style={horizontal?{height:Math.max(9,b.data.length*2.3+3)+"rem"}:undefined} className={"mt-3 min-w-0 text-sm "+(active?"h-36":"h-64")}>
    <ResponsiveContainer width="100%" height="100%">
      {b.chartType==="pie"?<PieChart><Tooltip/><Legend/><Pie data={data.map((d,i)=>({...d,fill:color(i)}))} isAnimationActive={false} dataKey="v0" nameKey="category"/></PieChart>:
        b.chartType==="line"?<LineChart data={data}>{axes}{b.series.map((v,i)=><Line isAnimationActive={false} key={v.key} name={v.label} dataKey={"v"+i} stroke={v.color||color(i)}/>)}</LineChart>:
        <BarChart data={data} margin={horizontal?{right:76}:{top:20}} layout={horizontal?"vertical":"horizontal"}>{axes}{b.series.map((v,i)=><Bar isAnimationActive={false} key={v.key} name={v.label} dataKey={"v"+i} fill={v.color||color(i)}>
          <LabelList dataKey={"v"+i} position={horizontal?"right":"top"} fill="var(--foreground)" fontSize="0.8rem"/>
        </Bar>)}</BarChart>}
    </ResponsiveContainer></div></div>
})
const names = {bullets:"要点",table:"表格",gallery:"画廊",chart:"图表",callout:"提示",metrics:"指标"}
const tones = {info:"信息",success:"成功",warning:"提醒",danger:"危险"}
function create(type:keyof typeof names):Block {
  const b={id:crypto.randomUUID()}
  switch(type){
    case "callout":return {...b,type,tone:"info",text:""}
    case "metrics":return {...b,type,items:[{label:"",value:""}]}
    case "bullets":return {...b,type,items:[{text:""}]}
    case "table":return {...b,type,columns:["参数","列 1","列 2"],rows:[["","",""]],sortable:true,diffToggle:true}
    case "chart":return {...b,type,title:"",chartType:"bar",xKey:"x",series:[{key:"y",label:"数量"}],data:[{x:"类别 1",y:0},{x:"类别 2",y:0}]}
    case "gallery":return {...b,type,items:[]}
  }
}
const field="h-auto min-h-0 border-0 p-0 focus-visible:ring-1 dark:bg-transparent block min-w-0 w-full bg-transparent outline-none placeholder:text-muted-foreground/60 focus:rounded-sm focus:ring-1 focus:ring-primary/30"
const reveal="pointer-events-none group-hover/item:pointer-events-auto group-focus-within/item:pointer-events-auto pointer-coarse:pointer-events-auto opacity-0 transition-opacity group-hover/item:opacity-100 group-focus-within/item:opacity-100 pointer-coarse:opacity-100"
const icons={bullets:List,table:Table2,gallery:Images,chart:ChartColumn,callout:Info,metrics:Hash}
const validTitle=(s:string)=>s.trim()&&[...s].length<=160
type ReaderProps=Readonly<{compact:boolean;flags:boolean;sibling:(chapter:Chapter)=>void;hit?:Hit;batch:(files:File[])=>Promise<Asset[]>;project:Project;visible:ReturnType<typeof outline>;scope:string;editable:boolean;activeTarget:string
  activate:(target:string)=>void;change:(v:Partial<Project>)=>void;update:(id:string,v:Partial<Chapter>)=>void
  show:(album:Album)=>void;start?:()=>void;rename?:(()=>void);upload:(file:File)=>Promise<Asset>}>
type Controls=Pick<ReaderProps,"compact"|"editable"|"activate"|"activeTarget">
function swap<T>(list:T[],i:number,d:number){
  const next=list.slice(), [item]=next.splice(i,1)
  if(d)next.splice(i+d,0,item)
  return next
}
function replace<T>(list:T[],i:number,v:T){return list.map((x,k)=>i===k?v:x)}
function Tools({label,index,length,move,horizontal,min=0}:Readonly<{label:string;index:number;length:number;move:(d:number)=>void;horizontal?:boolean;min?:number}>){
  return <>{[horizontal?ArrowLeft:ArrowUp,horizontal?ArrowRight:ArrowDown,label==="块"?Trash2:X].map((Icon,k)=>{
    const name=[horizontal?"左移":"上移",horizontal?"右移":"下移","删除"][k]+label
    return <Button key={name} variant="ghost" size="icon-xs" title={name} aria-label={name} disabled={[!index,index===length-1,length<=min][k]} onClick={()=>move([-1,1,0][k])}><Icon/></Button>
  })}</>
}
function EditTools({compact,point=false,left=false,picker,children}:Readonly<{compact:boolean;point?:boolean;left?:boolean;picker?:ReactNode;children:ReactNode}>){
  const pos="absolute bottom-full z-10 "+(left?"left-0 ":"right-0 ")
  return <div data-point-tools={point?"":undefined} data-block-tools={point?undefined:""} data-compact={compact}
    className={pos+(compact?"flex":(point?reveal:"pointer-events-none group-hover/block:pointer-events-auto focus-within:pointer-events-auto opacity-0 group-hover/block:opacity-100 focus-within:opacity-100")+" flex rounded-md bg-card shadow-sm transition-opacity")}>
    {picker}{compact?<Editor.Actions label={point?"要点操作":"块操作"} text={point?"要点":"块"}>{children}</Editor.Actions>:children}
  </div>
}
function Inline({control:c,target,label,value,set,required=false,enter}:Readonly<{enter?:()=>void;control:Controls;target:string;label:string;value:string;set:(v:string)=>void;required?:boolean}>){
  const [touched,touch]=useState(false)
  const caret=useRef<number|null>(null)
  const active=c.editable&&target===c.activeTarget
  const invalid=required&&!validTitle(value)&&(!active||touched)
  return <span data-blank={!value&&!active||undefined} className="block min-w-0 flex-1">
    {active?<Input style={{font:"inherit"}} autoFocus onFocus={e=>{
        if(caret.current!==null)e.target.setSelectionRange(caret.current,caret.current)
        caret.current=null
      }} className={field} aria-label={label} aria-invalid={!!invalid} placeholder={"请输入"+label+"…"} value={value}
      onChange={e=>{touch(true);set(e.target.value)}} onBlur={()=>c.activate("")} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();e.currentTarget.blur();enter?.()}}}/>:
      c.editable?<Button variant="ghost" size="content" style={{font:"inherit"}} className="block w-full cursor-text rounded-sm border-0 text-left hover:bg-transparent" aria-label={label} onClick={e=>{
        const at=document.caretPositionFromPoint?.(e.clientX,e.clientY)
        if(e.detail&&at&&e.currentTarget.contains(at.offsetNode))caret.current=at.offset
        c.activate(target)
      }}>{value||<span className="text-muted-foreground/60">{label}…</span>}</Button>:value}
    {c.editable&&invalid&&<small className="block text-xs font-normal text-destructive">请输入 1 至 160 字</small>}
  </span>
}
function Body({text,label,set}:Readonly<{text:string;label:string;set:(v:string)=>void}>){
  const ref=useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(()=>{const el=ref.current!;el.style.height="auto";el.style.height=el.scrollHeight+"px"},[text])
  return <Textarea style={{font:"inherit"}} ref={ref} autoFocus rows={1} className={field+" resize-none overflow-hidden"} aria-label={label} value={text} placeholder={label+"…"} onChange={e=>set(e.target.value)}/>
}
function Picker({insert,empty=false,point=false,compact=false}:Readonly<{insert:(b:Block)=>void;empty?:boolean;point?:boolean;compact?:boolean}>){
  const [open,toggle]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const menu=<><Button ref={trigger} variant="outline" className="h-6 rounded-full text-xs" title={point?"在此要点添加内容":undefined}
      aria-label={point?"在此要点添加内容":"添加内容"} aria-haspopup="dialog" aria-expanded={open} data-state={open?"open":"closed"} onClick={()=>toggle(!open)}>{compact?<Plus/>:"+ 添加内容"}</Button>
    {open&&<Popover open onOpenChange={toggle}>
      <PopoverAnchor virtualRef={trigger}/>
      <PopoverContent collisionPadding={12} onEscapeKeyDown={()=>trigger.current?.focus({preventScroll:true})}
        onInteractOutside={e=>{if(trigger.current?.contains(e.target as Node))e.preventDefault()}} onCloseAutoFocus={e=>e.preventDefault()} className="grid w-65 grid-cols-2 gap-1 p-2">
        {point&&<p className="col-span-2 px-2 py-1 text-xs text-muted-foreground">要点插在当前项之后，与它同级。其他内容插在所属顶层要点及其子项之后。</p>}
        {(Object.keys(icons) as (keyof typeof icons)[]).map(k=>{const Icon=icons[k];return <Button key={k} size="sm" variant="ghost" className="justify-start"
          onClick={()=>{toggle(false);insert(create(k))}}><Icon className="text-muted-foreground"/>{names[k]}</Button>})}
      </PopoverContent>
    </Popover>}</>
  if(point)return menu
  return <div data-picker="" data-empty={empty} className={"flex h-6 items-center gap-2 text-primary transition-opacity "+(open||empty?"":"opacity-0 hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100")}>
    {!empty&&<i className="h-px flex-1 bg-border"/>}
    {menu}
    {!empty&&<i className="h-px flex-1 bg-border"/>}
  </div>
}
type LinkEntry={title:string;url:string;note?:string}
function References({entries,source=false}:Readonly<{entries:LinkEntry[];source?:boolean}>){
  if(!entries.length)return null
  return <div className="mt-2 text-sm text-muted-foreground">
    {source&&<div className="mb-1 font-medium">资料来源</div>}
    {entries.map((v,i)=><div key={i}><a href={v.url} target="_blank" rel="noopener noreferrer">{v.title||v.url}</a> {v.note}</div>)}
  </div>
}
function Points({b,set,control:c,insert}:Readonly<{b:Of<"bullets">;insert:(index:number,block:Block)=>void;set:(v:Block)=>void;control:Controls}>){
  const [badge,show]=useState("")
  const root="point:"+b.id+":"
  const target=(path:number[])=>root+path.join(".")
  const height=(p:Point):number=>1+Math.max(0,...(p.children??[]).map(height))
  function act(path:number[],op:"add"|"child"|"in"|"out"|"remove"|"up"|"down"){
    const items=structuredClone(b.items)
    const indices=path.slice(0,-1),i=path.at(-1)!
    let list=items,parent=items
    for(const k of indices){parent=list;list=list[k].children!}
    const p=list[i],j=indices.at(-1)!
    let next=path
    if(op==="add"){list.splice(i+1,0,{text:""});next=[...indices,i+1]}
    if(op==="child"){
      if(path.length>=16)return
      const children=p.children??=[]
      next=[...path,children.length];children.push({text:""})
    }
    if(op==="in"){
      if(!i||path.length+height(p)>16)return
      const children=list[i-1].children??=[]
      next=[...indices,i-1,children.length];children.push(...list.splice(i,1))
    }
    if(op==="out"){
      if(!indices.length)return
      parent.splice(j+1,0,...list.splice(i,1));next=[...indices.slice(0,-1),j+1]
    }
    if(op==="remove"){
      list.splice(i,1,...p.children??[])
      next=i?[...indices,i-1]:indices.length?indices:list.length?[0]:[]
      if(i){
        let prev=list[i-1]
        while(prev.children?.length){next.push(prev.children.length-1);prev=prev.children.at(-1)!}
      }
    }
    if(op==="up"||op==="down"){
      const to=i+(op==="up"?-1:1)
      list.splice(to,0,...list.splice(i,1));next=[...indices,to]
    }
    show("");set({...b,items});c.activate(next.length?target(next):"")
  }
  function render(list:Point[],parents:number[],update:(v:Point[])=>void):ReactNode{
    return <ul className={s.points+(parents.length?" "+s.nest:"")}>{list.map((p,i)=>{
      const path=[...parents,i],key=target(path),active=c.editable&&c.activeTarget===key
      const patch=(v:Partial<Point>)=>update(replace(list,i,{...p,...v}))
      const value=p.lead?p.lead+"："+p.text:p.text
      return <li key={i} data-group={!!p.children?.length}><div data-point={key} className="group/item relative flex items-center gap-2">
        {active?<Editor.Field style={{font:"inherit",height:"auto"}} lead={p.lead} key={key} className={field+" min-h-6 flex-1 resize-none"} aria-label="要点正文" placeholder="输入要点…" autoFocus raw={p.text}
          save={(text,lead)=>patch({text,lead})}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing||e.keyCode===229)return
            if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();act(path,"add")}
            if(e.key==="Backspace"&&!value){e.preventDefault();act(path,"remove")}
            if(e.key==="Tab"){e.preventDefault();act(path,e.shiftKey?"out":"in")}
          }}/>:<span role={c.editable?"button":undefined} tabIndex={c.editable?0:undefined} className="min-w-0 flex-1" onKeyDown={e=>{if(e.key==="Enter"&&c.editable)c.activate(key)}} onClick={()=>{if(c.editable)c.activate(key)}}>
          {p.lead&&<strong><Editor.Text value={p.lead} edit/>：</strong>}{p.text?<Editor.Text value={p.text} edit={c.editable}/>:c.editable&&<span className={s.placeholder}>输入要点…</span>}</span>}
        {active&&badge===key?<Input style={{font:"inherit"}} autoFocus aria-label="要点徽标" className="w-20 rounded bg-muted px-1 text-xs" value={p.badge??""} onChange={e=>patch({badge:e.target.value})}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)show("")}}/>:p.badge&&<Badge variant="secondary" data-tone={p.badgeTone}>{p.badge}</Badge>}
        {c.editable&&(!c.compact||active)&&<EditTools compact={c.compact} point
          picker={<Picker point compact={c.compact} insert={block=>{
            if(block.type==="bullets")act(path,"add")
            else insert(path[0]+1,block)
          }}/>}>
          <Button variant="ghost" size="icon-xs" title="子要点" aria-label="子要点" disabled={path.length>=16} onClick={()=>act(path,"child")}><Plus/></Button>
          <Button variant="ghost" size="icon-xs" title="徽标" aria-label="徽标" onClick={()=>{c.activate(key);show(badge===key&&active?"":key)}}><Tag/></Button>
          <Tools label="要点" index={i} length={list.length} move={d=>act(path,d?d<0?"up":"down":"remove")}/>
        </EditTools>}
      </div>{p.children?.length?render(p.children,path,children=>patch({children})):null}</li>
    })}</ul>
  }
  return b.items.length?render(b.items,[],items=>set({...b,items})):c.editable?<Button variant="ghost" onClick={()=>{set({...b,items:[{text:""}]});c.activate(target([0]))}}>添加要点</Button>:null
}
function ItemTools({compact,label,index,length,move}:Readonly<{compact:boolean;label:"图片"|"指标";index:number;length:number;move:(d:number)=>void}>){
  const tools=<Tools horizontal label={label} min={label==="指标"?1:0} index={index} length={length} move={move}/>
  const pos=label==="图片"?"top-1 right-1":"top-0 right-0"
  return compact?<Editor.Actions label={label+"操作"} className={"absolute "+pos}>{tools}</Editor.Actions>:
    <div className={reveal+" absolute flex rounded-md bg-card shadow-sm "+(label==="图片"?pos:"-top-2 right-0")}>{tools}</div>
}
function Metrics({b,set,control:c,active}:Readonly<{b:Of<"metrics">;set:(v:Block)=>void;control:Controls;active:boolean}>){
  const [focus,choose]=useState("0label")
  return <div className="flex flex-wrap items-stretch gap-3">{b.items.map((v,i)=>
    <div key={i} className={"group/item relative min-w-32 flex-1 rounded-lg text-xs text-muted-foreground "+(active?"border bg-muted/30 p-3":"py-1")}>
      {(["label","value","note"] as const).map((k,j)=>{
        const label=["指标名","指标值","可选备注"][j]
        if(k==="note"&&!v.note&&!active)return null
        return <div key={k} data-tone={j===1?v.tone:undefined} className={j===1?"mt-1 text-2xl font-bold text-foreground tabular-nums":k==="note"?"mt-1":c.editable&&c.compact?"pr-8":""}>
          {active&&k==="note"?<Editor.Field style={{font:"inherit"}} className={field+" resize-none"} aria-label={label} placeholder={label} raw={v.note??""} autoFocus={focus===i+k}
            save={note=>set({...b,items:replace(b.items,i,{...v,note})})}/>:active?<Input style={{font:"inherit"}} className={field} aria-label={label} placeholder={label} value={v[k]??""} autoFocus={focus===i+k}
            onChange={e=>set({...b,items:replace(b.items,i,{...v,[k]:e.target.value})})}/>:
            c.editable?<Button variant="ghost" size="content" style={{font:"inherit"}} className="block w-full cursor-text rounded-sm border-0 text-left hover:bg-transparent" onClick={()=>{choose(i+k);c.activate(b.id)}}>{v[k]?<Editor.Text value={v[k]} edit/>:<span className={s.placeholder}>{label}</span>}</Button>:<Editor.Text value={v[k]??""}/>}
        </div>
      })}
      {c.editable&&<ItemTools compact={c.compact} label="指标" index={i} length={b.items.length} move={d=>set({...b,items:swap(b.items,i,d)})}/>}
    </div>)}
    {c.editable&&(active||!b.items.length)&&<Button variant="ghost" size="content" className="min-h-16 min-w-28 flex-1 cursor-pointer rounded-lg border border-dashed text-xs text-muted-foreground hover:text-primary"
      aria-label="加指标" onClick={()=>{choose(b.items.length+"label");c.activate(b.id);set({...b,items:[...b.items,{label:"",value:""}]})}}>＋ 加指标</Button>}
  </div>
}
const Formula=memo(function Formula({latex}:Readonly<{latex:string}>){
  let html
  try{
    html=katex.renderToString(latex,{displayMode:true,throwOnError:true,trust:false,maxSize:30,strict:"ignore"})
  }catch{return <p className="text-sm text-muted-foreground">公式暂时无法显示，请检查语法。</p>}
  return <div className="overflow-auto" dangerouslySetInnerHTML={{__html:html}}/>
})
type GalleryProps=Readonly<{title:string;block:Of<"gallery">;control:ChapterControl;active:boolean;set:(v:Block)=>void;open:(i:number)=>void}>
function Gallery({block:b,control:c,active,set,open,title}:GalleryProps){
  const assetUrl=useAssetUrl()
  const rail=useRef<HTMLDivElement>(null)
  const [drag,over]=useState(false)
  const many=b.items.length>1
  function step(d:number){
    const el=rail.current!
    const cards=el.querySelectorAll<HTMLElement>("figure")
    el.scrollBy({left:d*(cards[1].offsetLeft-cards[0].offsetLeft),behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})
  }
  function add(files:File[]){
    if(!files.length)return
    void c.batch(files).then(assets=>{
      set({...b,items:[...b.items,...assets.map((a,i)=>({assetId:a.id,alt:files[i].name}))]})
      requestAnimationFrame(()=>rail.current?.scrollTo({left:rail.current.scrollWidth,behavior:"instant"}))
    },()=>{})
  }
  const titled=b.caption||active||c.activeTarget==="gallery:"+b.id
  return <>
    {titled&&<strong className="block min-w-0">
      <Inline control={c} target={"gallery:"+b.id} label="画廊标题" value={b.caption??""} set={caption=>set({...b,caption})}/>
    </strong>}
    {c.editable&&!titled&&<Button variant="ghost" size="xs" className="text-muted-foreground" aria-label="添加画廊标题"
      onClick={()=>c.activate("gallery:"+b.id)}>+ 画廊标题</Button>}
    <div className={titled?s.nest:undefined}>
    <div className="flex items-center gap-2">
      {many&&<>
        <span className="mr-auto text-xs text-muted-foreground">{b.items.length} 张原图</span>
        <Button variant="outline" size="icon-xs" aria-label="上一张原图" onClick={()=>step(-1)}><ArrowLeft/></Button>
        <Button variant="outline" size="icon-xs" aria-label="下一张原图" onClick={()=>step(1)}><ArrowRight/></Button>
      </>}
    </div>
    <div ref={rail} className={s.gallery+" group/gallery relative"} data-many={many}>
      {b.items.map((v,i)=><figure key={i} className="group/item relative shrink-0 snap-start text-center text-sm text-muted-foreground">
        <Photo preview={()=>open(i)} loading="lazy" className="w-full rounded-lg border bg-muted/40 object-contain" src={assetUrl(v.assetId)} alt={Photo.description(v,b.caption||title,i)}/>
        <Inline control={c} target={"caption:"+b.id+":"+i} label="图片说明" value={v.caption??""} set={caption=>set({...b,items:replace(b.items,i,{...v,caption})})}/>
        {c.editable&&<ItemTools compact={c.compact} label="图片" index={i} length={b.items.length} move={d=>set({...b,items:swap(b.items,i,d)})}/>}
      </figure>)}
      {c.editable&&<label className={"flex min-h-36 w-44 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-dashed text-sm "+(drag?"border-primary bg-muted text-primary":"text-muted-foreground")}
        onDragOver={e=>{e.preventDefault();over(true)}} onDragLeave={()=>over(false)}
        onDrop={e=>{e.preventDefault();over(false);add(Array.from(e.dataTransfer.files))}}>
        + 添加图片<input type="file" multiple accept="image/*" className="sr-only" aria-label="上传图片" onChange={e=>{
          add(Array.from(e.target.files??[]));e.target.value=""
        }}/>
      </label>}
    </div></div>
  </>
}
type ChapterControl=Pick<ReaderProps,"compact"|"editable"|"activate"|"activeTarget"|"sibling"|"upload"|"batch"|"hit"|"update"|"show">
type ChapterProps=ChapterControl&{node:Chapter;number:number;pathTitles:string}
const ChapterView=memo(function ChapterView(c:ChapterProps){
  const {node:n,number}=c
  const crumbs:string[]=JSON.parse(c.pathTitles)
  const depth=crumbs.length-1
  const path=crumbs.join(" / ")
  const {editable,activate,activeTarget,upload}=c
  const update=(v:Partial<Chapter>)=>c.update(n.id,v)
  const all=flatten(n.blocks),items=all.flatMap(pictures)
  const first=n.blocks[0]
  const useCaption=!editable&&depth>0&&!n.flag&&!n.tags.length&&n.blocks.length===1&&
    first.type==="table"&&!!first.caption?.startsWith(n.title)
  const tagKey="tags:"+n.id
  function render(b:Block,set:(v:Block)=>void,split:(parts:Block[],active:string)=>void):ReactNode{
    const active=editable&&activeTarget===b.id
    const start=()=>{if(editable)activate(b.id)}
    const open=(i:number)=>{
      let index=0,offset=0
      const groups=all.flatMap(block=>{
        const count=pictures(block).length
        if(!count)return []
        if(block===b)index=offset+i
        const caption=block.type==="gallery"||block.type==="table"?block.caption:undefined
        const group={offset,count,caption}
        offset+=count
        return [group]
      })
      c.show({path:path+" / "+n.title,items,index,groups})
    }
    switch(b.type){
      case "paragraph":return <>
        {active?<Body text={b.text} label="段落正文" set={text=>set({...b,text})}/>:<p className={editable?"cursor-text":""} onClick={start}>{b.text?<Editor.Text value={b.text} edit={editable}/>:editable&&<span className={s.placeholder}>输入正文…</span>}</p>}
        <References entries={(b.links??[]).map(l=>({title:l.label,url:l.url}))}/>
      </>
      case "callout":return <div className={s.callout+" rounded-lg"} data-tone={b.tone} onClick={start}>
        {active?<><div className="mb-2 flex gap-2">{(Object.keys(tones) as (keyof typeof tones)[]).map(t=>
          <Button variant="ghost" size="content" key={t} title={tones[t]} aria-label={tones[t]} aria-pressed={b.tone===t} data-tone={t} className="size-3 cursor-pointer rounded-full bg-current hover:bg-current aria-pressed:ring-1 aria-pressed:ring-offset-2" onClick={()=>set({...b,tone:t})}/>)}</div>
          <Editor.Field style={{font:"inherit"}} aria-label="提示标题" className={field+" resize-none text-sm font-semibold"} placeholder="提示标题" raw={b.title??""} save={title=>set({...b,title})}/>
          <div className="text-foreground"><Editor.Field autoFocus aria-label="提示正文" className={field+" resize-none"} style={{font:"inherit"}} placeholder="请输入核心结论…" raw={b.text} save={text=>set({...b,text})}/></div></>:
          <>{b.title&&<strong className="text-sm"><Editor.Text value={b.title} edit={editable}/></strong>}<p>{b.text?<Editor.Text value={b.text} edit={editable}/>:editable&&<span className={s.placeholder}>请输入核心结论…</span>}</p></>}
      </div>
      case "metrics":return <Metrics b={b} control={c} set={set} active={active}/>
      case "bullets":return <Points b={b} control={c} set={set} insert={(index,block)=>{
        const parts:Block[]=[{...b,items:b.items.slice(0,index)},block]
        if(index<b.items.length)parts.push({...b,id:crypto.randomUUID(),items:b.items.slice(index)})
        split(parts,block.id)
      }}/>
      case "table":return <Matrix compact={c.compact} heading={useCaption} hideCaption={!editable&&!useCaption&&!!n.title&&b.caption?.trim()===n.title.trim()} key={c.hit?.block===b.id?"found:"+c.hit.reset:b.id} block={b} open={open} editable={editable} active={active} start={start} update={set} upload={upload}/>
      case "chart":case "math":case "mermaid":return <>
        {b.type==="chart"?<Chart b={b} active={active}/>:<figure>{b.type==="math"?<Formula latex={b.latex}/>:<Diagram code={b.code}/>}<figcaption>{b.caption}</figcaption></figure>}
        {active&&<Editor block={b} set={set} close={()=>activate("")}/>}
      </>
      case "details":{
        const children=flatten(b.blocks),count=children.flatMap(pictures).length
        return <details open={b.defaultOpen}>
        <summary className="cursor-pointer font-semibold">
          <span className={editable?"inline-block w-3/5 align-middle":"inline-block align-middle"} onClick={e=>{if(editable)e.preventDefault()}}>
            <Inline control={c} target={b.id} label="折叠标题" value={b.summary} set={summary=>set({...b,summary})}/>
          </span>
          <small className="ml-2 font-normal text-muted-foreground">· {count?count+" 张图":b.blocks.length+" 项内容"}</small>
          {editable&&<span className="float-right flex items-center gap-2 text-xs font-normal text-muted-foreground pointer-events-none group-hover/block:pointer-events-auto focus-within:pointer-events-auto pointer-coarse:pointer-events-auto opacity-0 group-hover/block:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
            默认展开<Switch aria-label="默认展开" checked={!!b.defaultOpen} onCheckedChange={defaultOpen=>set({...b,defaultOpen})}/></span>}
        </summary>
        <div className={s.nest}>{blocks(b.blocks,children=>set({...b,blocks:children}))}</div>
      </details>}
      case "gallery":return <Gallery title={n.title} block={b} control={c} active={active} set={set} open={open}/>
    }
  }
  function blocks(list:Block[],set:(v:Block[])=>void):ReactNode{
    function picker(i:number){
      return editable?<Picker empty={!list.length} insert={b=>{
        const next=list.slice();next.splice(i,0,b);set(next)
        activate(b.type==="bullets"?"point:"+b.id+":0":b.id)
      }}/>:null
    }
    if(!list.length)return editable?<div className={s.empty}>
      <Button variant="ghost" size="content" className={s.placeholder+" cursor-text text-xs"} onClick={()=>{
        const b=create("bullets");set([b]);activate("point:"+b.id+":0")
      }}>输入要点…</Button>{picker(0)}
    </div>:null
    return <div className={s.blocks}>{picker(0)}{list.map((b,i)=><div className="relative min-w-0" key={b.id}>
      <div className="group/block relative min-w-0" data-block={b.id} data-content={b.type} data-inline={editable?"":undefined}>
        {editable&&<EditTools compact={c.compact} left={b.type==="bullets"}>
          {["math","mermaid","chart"].includes(b.type)&&<Button size="xs" variant="ghost" aria-label="编辑块" onClick={()=>activate(b.id)}><Pencil/>编辑</Button>}
          <Tools label="块" index={i} length={list.length} move={d=>{set(swap(list,i,d));activate("")}}/>
        </EditTools>}
        {render(b,v=>set(replace(list,i,v)),(parts,active)=>{
          set([...list.slice(0,i),...parts,...list.slice(i+1)])
          activate(active)
        })}
      </div>{picker(i+1)}
    </div>)}</div>
  }
  const trail=useCaption?[]:depth<2?[...crumbs,n.title]:all.some(b=>b.type==="gallery"||b.type==="table")?[...crumbs.slice(1),n.title]:[]
  const body=blocks(n.blocks,v=>update({blocks:v}))
  return <section className="group/section relative" id={"chapter-"+n.id} data-chapter={n.id} data-depth={Math.min(4,depth+1)} data-merged={useCaption}>
    {!!trail.length&&<div data-crumb="" className="mb-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
      {!depth&&<strong className="tracking-widest text-primary">CHAPTER {String(number).padStart(2,"0")}</strong>}
      {trail.map((item,i)=><span key={i}>{i>0&&<span className="mr-2 opacity-50">/</span>}{item}</span>)}
    </div>}
    {!useCaption&&<div data-heading="" className="group/item relative flex flex-wrap items-center gap-2">
      <h2 className="flex min-w-36 flex-1 items-start gap-2">
        {(editable||n.flag)&&<Button variant="ghost" size="content" className={"size-6 cursor-pointer border-0 disabled:opacity-100 "+(n.flag?"text-destructive":reveal+" absolute right-0 text-destructive/50")}
        disabled={!editable} aria-label="红旗" aria-pressed={n.flag} onClick={()=>update({flag:!n.flag})}><Flag className={"size-4 "+(n.flag?"fill-current":"")}/></Button>}
        <Inline control={c} target={"title:"+n.id} label="章节标题" value={n.title} enter={()=>c.sibling(n)} required set={title=>update({title})}/>
      </h2>
      {n.tags.map((v,i)=><Badge key={i} className="max-w-full whitespace-normal wrap-anywhere" variant="secondary">{v}{editable&&<Button variant="ghost" size="content" aria-label="删除标签" onClick={()=>update({tags:swap(n.tags,i,0)})}><X className="size-3"/></Button>}</Badge>)}
      {editable&&(activeTarget===tagKey?<Input style={{font:"inherit"}} className="w-24 border-b text-xs outline-none" autoFocus aria-label="标签" onBlur={()=>activate("")}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&e.currentTarget.value.trim()){update({tags:[...n.tags,e.currentTarget.value.trim()]});activate("")}}}/>:
        <Button variant="ghost" size="content" className={reveal+" shrink-0 text-xs text-muted-foreground"} aria-label="添加标签" onClick={()=>activate(tagKey)}>+ 标签</Button>)}
    </div>}
    {body}
    {!!n.sources.length&&<div data-sources=""><References source entries={n.sources}/></div>}
  </section>
})
export const Reader=memo(function Reader(props:ReaderProps){
  const {project:p,scope,visible,change,start}=props
  // A single rail spans the visible children of one parent, never its heading.
  type Row=typeof visible[number]
  const groups=new Map<string,Row[]>()
  const roots:Row[]=[]
  for(const row of visible)groups.set(row.node.id,[])
  for(const row of visible){
    const siblings=row.node.parent?groups.get(row.node.parent)??roots:roots
    siblings.push(row)
  }
  function chapter({node,parents,number,ids}:Row):ReactNode{
    const target=props.activeTarget
    const owns=target&&(["title:"+node.id,"tags:"+node.id].includes(target)||ids.some(id=>
      target===id||target==="gallery:"+id||target.startsWith("caption:"+id+":")||target.startsWith("point:"+id+":")))
    return <div key={node.id} data-chapter-group={Math.min(4,parents.length+1)}>
      <ChapterView compact={props.compact} node={node} number={number} pathTitles={JSON.stringify([p.name,...parents.map(n=>n.title)])}
        activeTarget={owns?target:""} hit={props.hit?.id===node.id?props.hit:undefined}
        editable={props.editable} activate={props.activate} update={props.update} show={props.show}
        upload={props.upload} batch={props.batch} sibling={props.sibling}/>
      <div className={parents.length>=1&&parents.length<5?s.nest:undefined} data-children="">{groups.get(node.id)?.map(chapter)}</div>
    </div>
  }
  return <>
    {!scope&&<header className="relative">
      <div className="mb-4 text-xs font-semibold tracking-widest text-primary">研究报告　/　{props.flags?"红旗重点":"专题长卷"}</div>
      <h2>{p.name}{props.editable&&props.rename&&<Button size="icon-sm" variant="ghost" title="修改调研名称"
        aria-label="修改调研名称" className="ml-2 align-middle" onClick={props.rename}><Pencil/></Button>}</h2>
      <div data-summary="" className="text-muted-foreground"><Inline control={props} label="项目摘要" target="summary" value={props.editable?p.summary:searchReport.plain(p.summary)} set={summary=>change({summary})}/></div>
      {!p.nodes.length&&start&&<Button className="mt-6" onClick={start}>创建首个章节</Button>}</header>}
    {roots.map(chapter)}
  </>
})

export function FlagFilter({flags,toggleFlags}:Readonly<{flags:boolean;toggleFlags:(v:boolean)=>void}>){
  return (
      <label className={s.flagSwitch+" flex cursor-pointer items-center gap-2 rounded-full px-3 py-1 text-xs"}>
        <Flag className="size-3 fill-destructive text-destructive"/>只看红旗重点<Switch checked={flags} onCheckedChange={toggleFlags}/>
      </label>
  )
}
