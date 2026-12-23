import {createPortal} from "react-dom"
import {searchReport} from "./outline"
import {useMemo,useState,type ComponentProps,type ReactNode,useLayoutEffect,useRef} from "react"
import {Select} from "@capability-ui/select"
import {Table} from "@capability-ui/table"
import {Popover,PopoverContent,PopoverTrigger} from "@capability-ui/popover"
import {ArrowDown,ArrowUp,Trash2,MoreHorizontal,ChevronDown} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {Textarea} from "@capability-ui/textarea"
import type {Block,Of} from "@/lib/dossier-schema"
import s from "./dossier.module.css"

Editor.Actions=function Actions({label,children,text,className}:Readonly<{label:string;children:ReactNode;text?:string;className?:string}>){
  const [open,toggle]=useState(false)
  return <Popover open={open} onOpenChange={toggle}>
    <PopoverTrigger asChild><Button variant="outline" size={text?"content":"icon-sm"} aria-label={label}
      className={text?"w-13 gap-0 rounded-full text-xs font-normal text-muted-foreground":className}>
      {text?<>{text}<ChevronDown className="size-3"/></>:<MoreHorizontal/>}
    </Button></PopoverTrigger>
    <PopoverContent className={s.cellActions+" flex w-auto gap-1 p-1"} collisionPadding={12} onCloseAutoFocus={e=>e.preventDefault()}
      onClick={e=>{if((e.target as Element).closest("button"))toggle(false)}}
      onChange={e=>{if((e.target as Element).matches('input[type="file"]'))toggle(false)}}>{children}</PopoverContent>
  </Popover>
}

const charts = {bar:"柱形",grouped_bar:"分组柱形",hbar:"条形",pie:"饼图",line:"折线"}
const id=()=>crypto.randomUUID()
const series=()=>({key:id(),label:"系列"})
type SetValue<T>=(value:T)=>void
function field(label:string,value:string|number|undefined,set:SetValue<string>,multi=false){
  const Control=multi?Textarea:Input
  return <Control aria-label={label} placeholder={label} value={value??""} onChange={e=>set(e.target.value)}/>
}
function select<T extends string>(label:string,value:T,values:Record<T,string>,set:SetValue<T>){
  return <Select label={label} value={value} onValueChange={v=>set(v as T)}
    options={Object.entries(values).map(([key,name])=>({value:key,label:String(name)}))}/>

}
function actions<T>(label:string,list:T[],i:number,set:SetValue<T[]>,min=0){
  function move(delta:number){
    const next=list.slice()
    const [removed]=next.splice(i,1)
    if(delta)next.splice(i+delta,0,removed)
    set(next)
  }
  return <span className="flex gap-1">{[ArrowUp,ArrowDown,Trash2].map((Icon,k)=>
    <Button key={k} variant="ghost" size="icon-xs" aria-label={["上移","下移","删除"][k]+label}
      disabled={[i===0,i===list.length-1,list.length<=min][k]} onClick={()=>move([-1,1,0][k])}><Icon/></Button>)}</span>
}
function replace<T>(list:T[],index:number,item:T){return list.map((v,i)=>i===index?item:v)}
function editChart(b:Of<"chart">,set:SetValue<Block>){
  const keys=[b.xKey,...b.series.map(x=>x.key)]
  return <>
    <div className={s.row}>{field("图表标题",b.title,title=>set({...b,title}))}{field("单位",b.unit,unit=>set({...b,unit}))}
      {select("图表类型",b.chartType,charts,chartType=>set({...b,chartType}))}</div>
    <div className={s.grid}><Table><thead><tr><th>类别</th>{b.series.map((v,i)=><th key={v.key}>
      {field("系列名称",v.label,label=>set({...b,series:replace(b.series,i,{...v,label})}))}
      {actions("系列",b.series,i,next=>set({...b,series:next,data:b.data.map(r=>Object.fromEntries(Object.entries(r).filter(([k])=>!keys.slice(1).includes(k)||next.some(x=>x.key===k))))}),1)}</th>)}</tr></thead>
      <tbody>{b.data.map((row,i)=><tr key={i}>{keys.map((key,j)=><td key={key}>
        {field(j?"数值":"类别",row[key],v=>set({...b,data:replace(b.data,i,{...row,[key]:j&&v!==""&&String(Number(v))===v&&Number.isFinite(Number(v))?Number(v):v})}))}</td>)}
        <td>{actions("数据行",b.data,i,data=>set({...b,data}))}</td></tr>)}</tbody></Table></div>
    <div className={s.row}><Button variant="outline" onClick={()=>set({...b,data:[...b.data,Object.fromEntries(keys.map((k,j)=>[k,j?0:""]))]})}>添加一项</Button>
      <Button variant="outline" onClick={()=>{const v=series();set({...b,series:[...b.series,v],data:b.data.map(r=>({...r,[v.key]:0}))})}}>添加系列</Button></div>
  </>
}
type EditorProps=Readonly<{block:Of<"chart"|"mermaid"|"math">;set:SetValue<Block>;close:()=>void}>
export function Editor({block:b,set,close}:EditorProps){
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const config=ref.current!,pane=config.closest("[data-reader]")!
    const bounds=pane.getBoundingClientRect(),content=config.parentElement!.getBoundingClientRect()
    const overflow=Math.max(0,content.bottom-bounds.bottom)
    if(overflow)pane.scrollBy({top:Math.min(overflow,content.top-bounds.top),behavior:"smooth"})
  },[])
  return <div ref={ref} data-config={b.type} className="mt-3 grid min-w-0 gap-3 rounded-xl border bg-muted/30 p-3 text-sm">
    {b.type==="chart"?editChart(b,set):<>
      {field("题注",b.caption,caption=>set({...b,caption}))}
      {b.type==="math"?field("LaTeX 公式",b.latex,latex=>set({...b,latex}),true):field("Mermaid 源码",b.code,code=>set({...b,code}),true)}
    </>}
    <Button size="sm" className="justify-self-end" onClick={close}>完成</Button>
  </div>
}

const palette={normal:"默认色",primary:"主色",danger:"警示红",warning:"提醒橙",success:"成功绿",muted:"弱化灰"}
function links(text:string){
  const pattern=/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"'，。；！？、（）【】]+/gi
  const result=[]
  let last=0
  for(const match of text.matchAll(pattern)){
    const url=match[2]??match[0].replace(/[.,;:!?）)]+$/,"")
    try{new URL(url)}catch{continue}
    result.push(text.slice(last,match.index),<a key={match.index} href={url} target="_blank" rel="noopener noreferrer">{match[1]??url}</a>)
    last=match.index+(match[2]?match[0].length:url.length)
  }
  return [...result,text.slice(last)]
}
Editor.Text=function RichText({value,edit=false}:Readonly<{value:string;edit?:boolean}>){
  return searchReport.runs(value).map(({text,bold,color},i)=>{
    const body=edit?text:links(text)
    return <span key={i} data-ink={color||undefined}>{bold?<strong>{body}</strong>:body}</span>
  })
}
type Run=ReturnType<typeof searchReport.runs>[number]
function encode(runs:Run[]){
  const merged:Run[]=[]
  for(const r of runs){
    if(!r.text)continue
    const prev=merged.at(-1)
    if(prev&&prev.bold===r.bold&&prev.color===r.color)prev.text+=r.text
    else merged.push({...r})
  }
  return merged.map(r=>{
    const value=r.color?"{"+r.color+":"+r.text+"}":r.text
    return r.bold?"**"+value+"**":value
  }).join("")
}
function slice(runs:Run[],start:number,end=Infinity){
  let cursor=0
  return runs.flatMap(r=>{
    const text=r.text.slice(Math.max(0,start-cursor),Math.max(0,end-cursor))
    cursor+=r.text.length
    return text?[{...r,text}]:[]
  })
}
// The persistent preview shares the textarea's line wrapping, so positioning
// the toolbar only reads a Range and never inserts a document-level mirror.
function selectionBox(preview:HTMLElement,start:number,end:number,bounds?:DOMRect){
  const walker=document.createTreeWalker(preview,NodeFilter.SHOW_TEXT)
  const range=new Range()
  let offset=0
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const next=offset+node.textContent!.length
    if(start>=offset&&start<next)range.setStart(node,start-offset)
    if(end<=next){
      range.setEnd(node,end-offset)
      const rect=range.getBoundingClientRect()
      const top=bounds?.top??0,bottom=bounds?.bottom??innerHeight
      if(rect.bottom<top||rect.top>bottom)return
      const above=rect.top-48
      return {start,end,left:Math.max(132,Math.min(innerWidth-132,rect.left+rect.width/2)),
        top:above>=top?above:Math.max(top,Math.min(bottom-42,rect.bottom+8))}
    }
    offset=next
  }
}
type FieldProps=Omit<ComponentProps<typeof Textarea>,"value"|"onChange"|"ref">&{raw:string;lead?:string;save:(v:string,lead?:string)=>void}
Editor.Field=function RichField({raw,lead,save,...props}:FieldProps){
  const leadRuns=useMemo(()=>lead?searchReport.runs(lead):[],[lead])
  const prefix=lead?leadRuns.reduce((n,r)=>n+r.text.length,1):0
  const runs=useMemo(()=>[...leadRuns,...searchReport.runs(lead?"："+raw:raw)],[leadRuns,lead,raw])
  const value=runs.map(r=>r.text).join("")
  const el=useRef<HTMLTextAreaElement>(null)
  const preview=useRef<HTMLSpanElement>(null)
  const [pos,show]=useState<ReturnType<typeof selectionBox>>()
  useLayoutEffect(()=>{
    const input=el.current!,layer=preview.current!
    const pane=input.closest("[data-reader]")
    let frame=0
    function refresh(){
      frame=0
      if(document.activeElement!==input||input.selectionStart===input.selectionEnd){show(undefined);return}
      const bounds=pane?.getBoundingClientRect(),box=input.getBoundingClientRect()
      if(bounds&&(box.bottom<bounds.top||box.top>bounds.bottom)){show(undefined);return}
      show(selectionBox(layer,input.selectionStart,input.selectionEnd,bounds))
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(refresh)}
    function sync(){
      layer.scrollTop=input.scrollTop
      layer.scrollLeft=input.scrollLeft
      schedule()
    }
    function fallback(){if(document.activeElement===input)schedule()}
    const legacy=!("onselectionchange" in input)
    if(legacy)document.addEventListener("selectionchange",fallback)
    input.addEventListener("keyup",schedule)
    input.addEventListener("pointerup",schedule)
    input.addEventListener("selectionchange",schedule)
    input.addEventListener("select",schedule)
    input.addEventListener("scroll",sync)
    pane?.addEventListener("scroll",schedule,true)
    window.addEventListener("resize",schedule)
    return ()=>{
      cancelAnimationFrame(frame)
      if(legacy)document.removeEventListener("selectionchange",fallback)
      input.removeEventListener("keyup",schedule)
      input.removeEventListener("pointerup",schedule)
      input.removeEventListener("selectionchange",schedule)
      input.removeEventListener("select",schedule)
      input.removeEventListener("scroll",sync)
      pane?.removeEventListener("scroll",schedule,true)
      window.removeEventListener("resize",schedule)
    }
  },[])
  function persist(next:Run[],split=prefix){
    // The separator belongs to the display. Keep the stored lead independent
    // even when a colour selection crosses the separator.
    if(lead&&split>1&&slice(next,split-1,split)[0]?.text==="："){
      const name=encode(slice(next,0,split-1).map(r=>({...r,bold:false})))
      save(encode(slice(next,split)),name)
    }else save(encode(next))
  }
  function format(action:string){
    const input=el.current!,a=input.selectionStart,b=input.selectionEnd
    if(a===b)return
    const part=slice(display,a,b),bold=!part.every(r=>r.bold)
    if(action==="bold"&&b<=prefix)return
    const next=part.map(r=>({...r,bold:action==="bold"?bold:action!=="clear"&&r.bold,
      color:action==="bold"?r.color:action==="clear"||action==="normal"?"":action}))
    persist([...slice(runs,0,a),...next,...slice(runs,b)])

  }
  function change(text:string){
    if(!lead&&value===raw){save(text);return}
    let a=0,b=0
    while(a<Math.min(value.length,text.length)&&value[a]===text[a])a++
    while(b<Math.min(value.length,text.length)-a&&value.at(-1-b)===text.at(-1-b))b++
    const left=slice(runs,0,a),right=slice(runs,value.length-b)
    const style=slice(runs,a,value.length-b)[0]??left.at(-1)??{bold:false,color:""}
    const split=a>=prefix?prefix:prefix<=value.length-b?0:prefix+text.length-value.length
    persist([...left,{...style,text:text.slice(a,text.length-b)},...right],split)
  }
  const display=prefix?[...slice(runs,0,prefix).map(r=>({...r,bold:true})),...slice(runs,prefix)]:runs
  const selected=pos?slice(display,pos.start,pos.end):[]
  return <span className={s.rich}>
    <span aria-hidden ref={preview} data-preview="">{display.map((r,i)=>
      <span key={i} data-ink={r.color||undefined} data-bold={r.bold}>{r.text}</span>)}</span>
    <Textarea {...props} ref={el} rows={1} value={value} onChange={e=>change(e.target.value)}
      onBlur={e=>{show(undefined);props.onBlur?.(e)}}
      onKeyDown={e=>{
        if(!e.nativeEvent.isComposing&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="b"){
          e.preventDefault();format("bold")
        }else props.onKeyDown?.(e)
      }}/>
    {pos&&createPortal(<div style={{top:pos.top,left:pos.left}} className={s.format} role="toolbar" aria-label="文字格式" data-inline="" onMouseDown={e=>e.preventDefault()}>
      <Button variant="ghost" size="icon-xs" title={pos.end<=prefix?"要点前缀默认加粗":"加粗"} aria-label="加粗" disabled={pos.end<=prefix} aria-pressed={selected.length>0&&selected.every(r=>r.bold)} onClick={()=>format("bold")}><b>B</b></Button>
      {Object.entries(palette).map(([key,label])=><Button key={key} variant="ghost" size="icon-xs" title={label} aria-label={label} aria-pressed={selected.length>0&&selected.every(r=>(r.color||"normal")===key)} onClick={()=>format(key)}>
        <span className="size-3 rounded-full bg-current" data-ink={key}/></Button>)}
      <Button variant="ghost" size="xs" onClick={()=>format("clear")}>清除格式</Button>
    </div>,document.body)}
  </span>
}
