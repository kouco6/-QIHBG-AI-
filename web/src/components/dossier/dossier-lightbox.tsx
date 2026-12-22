import {ChevronLeft,ChevronRight,X,Minus,Plus} from "lucide-react"
import {useEffect,useRef,useState} from "react"
import {createPortal} from "react-dom"
import {Button} from "@capability-ui/button"
import {assetUrl} from "@/lib/dossier-api"
import type {Of} from "@/lib/dossier-schema"
import s from "./dossier.module.css"

export type Album={path:string;items:Of<"gallery">["items"];index:number}
type LightboxProps=Readonly<{album:Album;close:()=>void}>
const origin={x:0,y:0,zoom:1}
export function Lightbox({album,close}:LightboxProps){
  const [index,set]=useState(album.index)
  const [view,move]=useState(origin)
  const dialog=useRef<HTMLDialogElement>(null)
  const photo=useRef<HTMLImageElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const item=album.items[index]
  function step(delta:number){
    set(i=>(i+delta+album.items.length)%album.items.length)
    move(origin)
  }
  function zoom(factor:number,x=0,y=0){
    move(v=>{
      const zoom=Math.max(.25,Math.min(24,v.zoom*factor)),ratio=zoom/v.zoom
      return {zoom,x:x+(v.x-x)*ratio,y:y+(v.y-y)*ratio}
    })
  }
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
      <span className="min-w-0 flex-1 truncate">{album.path}</span>
      <Button variant="ghost" className={icon+" bg-sidebar-foreground/10"} size="icon-sm" aria-label="关闭" onClick={close}><X/></Button>
    </div>
    <div data-stage="" className="relative mx-12 my-2 flex min-h-0 items-center justify-center overflow-hidden max-sm:mx-3"
      onWheel={e=>{
        const r=e.currentTarget.getBoundingClientRect()
        zoom(Math.exp(-e.deltaY*.002),e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
      }}>
      <img ref={photo} draggable={false} onClick={e=>e.stopPropagation()}
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e=>{if(e.buttons&&e.currentTarget.hasPointerCapture(e.pointerId))move(v=>({...v,x:v.x+e.movementX,y:v.y+e.movementY}))}}
        style={{transform:"translate("+view.x+"px, "+view.y+"px) scale("+view.zoom+")"}} className="max-h-full max-w-full cursor-grab touch-none select-none active:cursor-grabbing" src={assetUrl(item.assetId)} alt={item.alt??item.caption??""}/>
    </div>
    {album.items.length>1&&<>{arrow(-1,true)}{arrow(1,true)}</>}
    <div data-light-controls="" className="mx-auto my-4 flex max-w-full flex-wrap items-center justify-center gap-1 rounded-3xl border border-sidebar-foreground/15 bg-sidebar/90 p-2 text-sm whitespace-nowrap tabular-nums" onClick={e=>e.stopPropagation()}>
      {arrow(-1)}{index+1} / {album.items.length}{arrow(1)}
      <i className="h-4 border-l border-sidebar-foreground/30"/>
      <Button className={icon} variant="ghost" size="icon-sm" aria-label="缩小" onClick={()=>zoom(.8)}><Minus/></Button>{Math.round(view.zoom*100)}%
      <Button className={icon} variant="ghost" size="icon-sm" aria-label="放大" onClick={()=>zoom(1.25)}><Plus/></Button>
      <i className="h-4 border-l border-sidebar-foreground/30"/>
      <Button className={icon} variant="ghost" size="sm" onClick={()=>move(origin)}>适应屏幕</Button>
      <Button className={icon} variant="ghost" size="sm" onClick={()=>{
        const el=photo.current!
        if(el.width&&el.naturalWidth)move({...origin,zoom:el.naturalWidth/el.width})
      }}>1:1</Button>
    </div>
  </dialog>,document.body)
}
