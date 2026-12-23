import {useRef,useState} from "react"
import {Button} from "@capability-ui/button"
import type {Edit,Vendor} from "@/lib/scorecard"

interface ResizeProps {
  vendor?:Vendor
  edit:Edit
  disabled:boolean
}
export function Resize({vendor,edit,disabled}:ResizeProps){
  const start=useRef({x:0,width:0})
  const [hint,preview]=useState(0)
  const clamp=(width:number)=>Math.round(Math.max(vendor?144:200,Math.min(600,width)))
  function change(width:number){
    edit((_,g)=>{
      if(vendor)g.vendors.find(v=>v.id===vendor.id)!.width=clamp(width)
      else g.treeWidth=clamp(width)
    })
    preview(0)
  }
  return <Button variant="ghost" size="sm" disabled={disabled} className="absolute inset-y-0 right-0 w-2 touch-none cursor-col-resize rounded-none border-r-2 px-0 hover:border-primary"
    aria-label={"调整"+(vendor?.name??"指标")+"列宽"} title="拖动或用左右键调整列宽"
    onPointerDown={e=>{start.current={x:e.clientX,width:e.currentTarget.parentElement!.offsetWidth};e.currentTarget.setPointerCapture(e.pointerId)}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))preview(clamp(start.current.width+e.clientX-start.current.x))}}
    onPointerCancel={()=>preview(0)}
    onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))change(start.current.width+e.clientX-start.current.x)}}
    onKeyDown={e=>{
      if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
        e.preventDefault()
        change(e.currentTarget.parentElement!.offsetWidth+(e.key==="ArrowRight"?16:-16))
      }
    }}>
    {hint>0&&<span className="absolute right-1 rounded bg-primary px-1 text-xs text-primary-foreground">{hint}</span>}
  </Button>
}
