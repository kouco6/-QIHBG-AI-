import {useCallback,useEffect,useRef,useState} from "react"
import {ArrowRight,Plus,Search} from "lucide-react"
import {Button} from "@capability-ui/button"
import {ProjectLibraryHeader} from "@capability-ui/project-library"
import {api,type NamedTask} from "@/lib/dossier-api"
import {rememberResearchReturn,researchDetailLink,researchParams} from "@/lib/research-navigation"
import {ResearchProjectLibrary} from "../research-project-library"
import s from "./dossier.module.css"
import {DossierTaskDialog} from "./dossier-task-dialog"

export function DossierLibrary({owner}:{owner:string}){
  const [token]=useState(()=>researchParams().get("return")||crypto.randomUUID())
  const [items,display]=useState<Awaited<ReturnType<typeof api.list>>>([])
  const [error,fail]=useState("")
  const [busy,lock]=useState(true)
  const [dialog,open]=useState<NamedTask|"create">()
  const generation=useRef(0)
  const load=useCallback(async(signal?:AbortSignal)=>{
    const ticket=++generation.current
    try{
      const rows=await api.list(owner,signal)
      if(generation.current===ticket&&!signal?.aborted)display(rows)
    }catch(e){
      if(generation.current===ticket&&!signal?.aborted){display([]);fail(e instanceof Error?e.message:"读取调研列表失败。")}
    }finally{if(generation.current===ticket&&!signal?.aborted)lock(false)}
  },[owner])
  useEffect(()=>{
    const controller=new AbortController()
    queueMicrotask(()=>{if(!controller.signal.aborted)void load(controller.signal)})
    return ()=>controller.abort()
  },[load])
  const refresh=()=>{lock(true);fail("");return load()}
  const close=()=>open(undefined)
  return <section className={"capability-page "+s.library} aria-label="调研中心">
    <ProjectLibraryHeader icon={<Search/>} title="调研中心" description="查看当前调研项目及历史版本。" actions={<>
      <Button variant="outline" onClick={()=>location.hash="planning/tasks"}>前往任务进度<ArrowRight/></Button>
      <Button disabled={busy||!!error} onClick={()=>open("create")}><Plus/>新建调研</Button>
    </>}/>
    {error?<p role="alert" className="text-destructive">{error} <Button onClick={()=>void refresh()} variant="outline">重试</Button></p>:
      <ResearchProjectLibrary owner={owner} items={items} busy={busy} onChanged={refresh}
        formal={{token,rename:id=>open(items.find(item=>item.id===id))}}/>}
    {dialog==="create"?<DossierTaskDialog owner={owner} close={close} created={id=>{
      rememberResearchReturn(token)
      location.hash=researchDetailLink(token,id)+"&new=1"
    }}/>:dialog&&<DossierTaskDialog owner={owner} close={close} task={dialog} renamed={()=>void refresh()}/>}
  </section>
}
