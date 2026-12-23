import {useEffect,useRef,useState,type DragEvent} from "react"
import {Button} from "@capability-ui/button"
import {GripVertical} from "lucide-react"
import {moveBranch,type Edit,type Section} from "@/lib/scorecard"

type Position="before"|"child"|"after"
type Drag={type:"row"|"vendor";id:string}
export function useArrange(section:Section,edit:Edit,disabled:boolean){
  const source=useRef<Drag|undefined>(undefined)
  const [status,announce]=useState("")
  const [hover,mark]=useState<{id:string;position:Position}>()
  useEffect(()=>{
    if(!status)return
    const timer=setTimeout(()=>announce(""),3000)
    return ()=>clearTimeout(timer)
  },[status])
  function reset(){source.current=undefined;mark(undefined)}
  function move(from:Drag,id:string,position:Position){
    if(disabled||id===from.id)return
    if(from.type==="vendor"){
      edit((_,g)=>{
        const [v]=g.vendors.splice(g.vendors.findIndex(x=>x.id===from.id),1)
        g.vendors.splice(g.vendors.findIndex(x=>x.id===id)+Number(position==="after"),0,v)
      })
    }else{
      try{
        const rows=moveBranch(section.rows,from.id,id,position)
        edit((_,g)=>{g.sections.find(s=>s.id===section.id)!.rows=rows})
      }catch(e){announce((e as Error).message);return}
    }
    announce("顺序已调整")
  }
  function target(type:Drag["type"],id:string){
    function position(e:DragEvent):Position{
      const rect=e.currentTarget.getBoundingClientRect()
      if(type==="vendor")return e.clientX<rect.left+rect.width/2?"before":"after"
      const y=(e.clientY-rect.top)/rect.height
      return y<0.3?"before":y>0.7?"after":"child"
    }
    return {
      "data-drop":hover?.id===id?hover.position:undefined,
      onDragOver:(e:DragEvent)=>{
        if(disabled||source.current?.type!==type)return
        e.preventDefault()
        const next=position(e)
        if(hover?.id!==id||hover.position!==next)mark({id,position:next})
      },
      onDrop:(e:DragEvent)=>{
        e.preventDefault()
        const start=source.current
        reset()
        if(start?.type===type)move(start,id,position(e))
      }
    }
  }
  function handle(type:Drag["type"],item:{id:string;name:string},peers:{id:string}[]){
    const id=item.id
    return <Button variant="ghost" size="sm" className="shrink-0 cursor-grab px-0 text-muted-foreground" disabled={disabled}
      draggable={!disabled} aria-label={"移动"+item.name} title="拖动排序，行中部可设为子项。方向键调整同级顺序"
      onDragStart={e=>{source.current={type,id};e.dataTransfer.setData("text/plain",id);e.dataTransfer.effectAllowed="move"}}
      onDragEnd={reset} onKeyDown={e=>{
        const keys=type==="row"?["ArrowUp","ArrowDown"]:["ArrowLeft","ArrowRight"]
        if(!keys.includes(e.key))return
        e.preventDefault()
        const delta=e.key===keys[0]?-1:1
        const peer=peers[peers.findIndex(x=>x.id===id)+delta]
        if(peer)move({type,id},peer.id,delta<0?"before":"after")
      }}><GripVertical/></Button>
  }
  return {target,handle,status}
}
