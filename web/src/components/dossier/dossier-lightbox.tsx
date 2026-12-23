import {ChevronLeft,ChevronRight,X,Minus,Plus} from "lucide-react"
import {memo,useCallback,useEffect,useRef,useState,type ComponentProps} from "react"
import {searchReport} from "./outline"
import {useAction} from "./use-action"
import {createPortal} from "react-dom"
import {Button} from "@capability-ui/button"
import {useAssetUrl} from "@/lib/dossier-api"
import type {Of} from "@/lib/dossier-schema"
import s from "./dossier.module.css"

export type Album={path:string;items:Of<"gallery">["items"];index:number;groups:{offset:number;count:number;caption?:string}[]}
type PhotoProps=Readonly<ComponentProps<"img">&{preview?:()=>void}>
export function Photo(props:PhotoProps){
  const preview=useAction(()=>props.preview?.())
  return <PhotoView {...props} preview={props.preview?preview:undefined}/>
}
Photo.description=(item:Album["items"][number],title:string,index:number)=>{
  const text=searchReport.plain(item.caption?.trim()||item.alt?.trim()||"")
  if(text&&!/^(?:查看图片|图片|原图|image|photo|img|[a-f0-9]{32,})[ _-]*[0-9]*(?:\.[a-z0-9]+)?$/i.test(text))return text
  return (title||"调研配图")+" · 第 "+(index+1)+" 张"
}
const PhotoView=memo(function PhotoView({alt,preview,...props}:PhotoProps){
  const [failed,fail]=useState("")
  if(failed&&failed===props.src)return <Button variant="outline" onClick={e=>{e.stopPropagation();fail("")}}>图片加载失败，重试</Button>
  const image=<img {...props} alt={alt} onError={()=>fail(props.src??"")}/>
  return preview?<Button variant="ghost" size="content" className="w-full cursor-zoom-in border-0" onClick={preview}>{image}</Button>:image
})
type LightboxProps=Readonly<{album:Album;close:()=>void}>
// Only fit-to-stage follows a resize. Manual zoom is in original-image units.
const origin={x:0,y:0,zoom:null as number|null}
export function Lightbox({album,close}:LightboxProps){
  const assetUrl=useAssetUrl()
  const [index,set]=useState(album.index)
  const [whole,toggle]=useState(false)
  const group=album.groups.find(g=>index>=g.offset&&index<g.offset+g.count)!
  const {offset,count}=whole?{offset:0,count:album.items.length}:group
  const [ratio,measure]=useState(1)
  const [view,move]=useState(origin)
  const contacts=useRef(new Map<number,{x:number;y:number}>())
  const stage=useRef<HTMLDivElement>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const photo=useRef<HTMLImageElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const observe=useCallback((el:HTMLImageElement|null)=>{
    if(!el)return
    photo.current=el
    const frame=el.parentElement!
    const fit=()=>{
      if(!el.naturalWidth||!frame.clientWidth||!frame.clientHeight)return
      const scale=Math.min(frame.clientWidth/el.naturalWidth,frame.clientHeight/el.naturalHeight)
      el.style.width=el.naturalWidth*scale+"px"
      measure(scale)
    }
    const observer=new ResizeObserver(fit)
    observer.observe(frame)
    el.addEventListener("load",fit)
    fit()
    return ()=>{observer.disconnect();el.removeEventListener("load",fit);photo.current=null;contacts.current.clear()}
  },[])
  const zoom=useAction((factor:number,x:number=0,y:number=0,dx:number=0,dy:number=0)=>{
    move(v=>{
      const current=v.zoom??ratio
      const next=Math.max(Math.min(.25,current),Math.min(Math.max(24,current),current*factor))
      const scale=next/current
      return {zoom:next,x:x+(v.x-x)*scale+dx,y:y+(v.y-y)*scale+dy}
    })
  })
  useEffect(()=>{
    const el=stage.current!
    function wheel(e:WheelEvent){
      e.preventDefault()
      const r=el.getBoundingClientRect()
      zoom(Math.exp(-e.deltaY*.002),e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
    }
    el.addEventListener("wheel",wheel,{passive:false})
    return ()=>el.removeEventListener("wheel",wheel)
  },[zoom])
  const item=album.items[index]
  const path=[album.path,group.caption].filter(Boolean).join(" / ")
  function step(delta:number){
    if(count<=1)return
    set(i=>offset+(i-offset+delta+count)%count)
    move(origin)
  }
  const magnification=view.zoom??ratio
  const description=searchReport.plain(item.caption??"")
  const icon="rounded-full text-inherit hover:bg-sidebar-foreground/15 hover:text-inherit"
  function arrow(d:number,side=false){
    const Prev=d<0?ChevronLeft:ChevronRight
    return <Button variant="ghost" className={icon+(side?" absolute top-1/2 -translate-y-1/2 bg-sidebar/80 "+(d<0?"left-2":"right-2"):"")}
      size={side?"icon-lg":"icon-sm"} aria-label={(side?"侧边":"")+(d<0?"上一张":"下一张")} onClick={e=>{e.stopPropagation();step(d)}}><Prev/></Button>
  }
  return createPortal(<dialog ref={dialog} onCancel={close} aria-label="图片预览" onClick={close}
    className={s.lightbox+" fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden text-sidebar-foreground backdrop-blur-sm backdrop:bg-transparent"}
    onKeyDown={e=>{if(e.key==="ArrowLeft")step(-1);if(e.key==="ArrowRight")step(1)}}>
    <div className="flex items-center gap-3 bg-sidebar/50 px-5 py-3 text-sm" onClick={e=>e.stopPropagation()}>
      <div className="min-w-0 flex-1">
        <div className="truncate" title={path}>{path}</div>
        {item.caption&&item.caption!==group.caption&&<div className="truncate text-xs opacity-80" title={description}>{description}</div>}
      </div>
      {group.count<album.items.length&&<Button variant="ghost" size="sm" className={icon} aria-pressed={whole} onClick={()=>toggle(!whole)}>{whole?"仅看本组":"浏览整章"}</Button>}
      <Button variant="ghost" className={icon+" bg-sidebar-foreground/10"} size="icon-sm" aria-label="关闭" onClick={close}><X/></Button>
    </div>
    <div ref={stage} data-stage="" className="relative mx-12 my-2 min-h-0 overflow-hidden max-sm:mx-3">
      <div className="absolute inset-3 flex items-center justify-center">
      <Photo key={index+":"+item.assetId} ref={observe} draggable={false} onClick={e=>e.stopPropagation()}
        onPointerDown={e=>{
          if(e.button!==0||contacts.current.size>=2)return
          contacts.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onLostPointerCapture={e=>{contacts.current.delete(e.pointerId)}}
        onPointerMove={e=>{
          const points=contacts.current,prev=points.get(e.pointerId)
          if(!prev)return
          const x=e.clientX,y=e.clientY,dx=x-prev.x,dy=y-prev.y
          points.set(e.pointerId,{x,y})
          const other=Array.from(points.values()).find(point=>point!==points.get(e.pointerId))
          if(!other){move(v=>({...v,x:v.x+dx,y:v.y+dy}));return}
          // Scale around the old midpoint, then translate to the new one.
          const before=Math.hypot(prev.x-other.x,prev.y-other.y)
          if(!before)return
          const rect=stage.current!.getBoundingClientRect()
          zoom(Math.hypot(x-other.x,y-other.y)/before,
            (prev.x+other.x-rect.left-rect.right)/2,(prev.y+other.y-rect.top-rect.bottom)/2,dx/2,dy/2)
        }}
        style={{transform:"translate("+view.x+"px, "+view.y+"px) scale("+magnification/ratio+")"}} className="max-h-full max-w-full cursor-grab touch-none select-none active:cursor-grabbing" src={assetUrl(item.assetId)} alt={Photo.description(item,path,index)}/>
      </div>
    </div>
    {count>1&&<>{arrow(-1,true)}{arrow(1,true)}</>}
    <div data-light-controls="" className="mx-auto my-4 flex max-w-full flex-wrap items-center justify-center gap-1 rounded-3xl border border-sidebar-foreground/15 bg-sidebar/90 p-2 text-sm whitespace-nowrap tabular-nums" onClick={e=>e.stopPropagation()}>
      {count>1&&arrow(-1)}{index-offset+1} / {count}{count>1&&arrow(1)}
      <i className="h-4 border-l border-sidebar-foreground/30"/>
      <Button className={icon} variant="ghost" size="icon-sm" aria-label="缩小" onClick={()=>zoom(.8)}><Minus/></Button>{Math.round(magnification*100)}%
      <Button className={icon} variant="ghost" size="icon-sm" aria-label="放大" onClick={()=>zoom(1.25)}><Plus/></Button>
      <i className="h-4 border-l border-sidebar-foreground/30"/>
      <Button className={icon} variant="ghost" size="sm" onClick={()=>move(origin)}>适应屏幕</Button>
      <Button className={icon} variant="ghost" size="sm" onClick={()=>{
        if(photo.current?.naturalWidth)move({...origin,zoom:1})
      }}>1:1</Button>
      <small className="mx-3 hidden opacity-75 md:inline">滚轮缩放 · 拖拽平移 · ← → 切图</small>
    </div>
  </dialog>,document.body)
}
