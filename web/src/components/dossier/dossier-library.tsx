import {useCallback,useEffect,useRef,useState} from "react"
import {ArrowRight,Plus,Search,FileUp,BookOpen} from "lucide-react"
import {Button} from "@capability-ui/button"
import {ProjectLibraryHeader} from "@capability-ui/project-library"
import {api,type Entry,type NamedTask} from "@/lib/dossier-api"
import {rememberResearchReturn,researchDetailLink,researchParams} from "@/lib/research-navigation"
import {ResearchProjectLibrary} from "../research-project-library"
import s from "./dossier.module.css"
import {ConfirmDialog} from "@capability-ui/confirm-dialog"
import {DossierTaskDialog} from "./dossier-task-dialog"

export function DossierLibrary({owner}:{owner:string}){
  const [token]=useState(()=>researchParams().get("return")||crypto.randomUUID())
  const [items,display]=useState<Awaited<ReturnType<typeof api.list>>>([])
  const [error,fail]=useState("")
  const [busy,lock]=useState(true)
  const [dialog,open]=useState<NamedTask|"create">()
  const [examples,personal]=useState<Entry[]>([])
  const [deleting,remove]=useState<Entry>()
  const [file,pick]=useState<File>()
  const [pending,working]=useState(false)
  const exampleKey=useRef("")
  const input=useRef<HTMLInputElement>(null)
  const generation=useRef(0)
  const load=useCallback(async(signal?:AbortSignal)=>{
    const ticket=++generation.current
    try{
      const [rows,library]=await Promise.all([api.list(owner,signal),api.catalog(owner,signal)])
      if(generation.current===ticket&&!signal?.aborted){display(rows);personal(library.filter(r=>r.kind==="example"))}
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
  const enter=(id:string)=>{
    rememberResearchReturn(token)
    location.hash=researchDetailLink(token,id)+"&new=1"
  }
  function openExample(id:string){
    rememberResearchReturn(token)
    location.hash=researchDetailLink(token,id)+"&example=1"
  }
  async function example(row?:Entry){
    if(!row&&examples.length){openExample(examples[0].id);return}
    working(true)
    try{
      if(row){await api.manage(owner,row,"delete");remove(undefined);await refresh()}
      else{
        exampleKey.current||=crypto.randomUUID()
        const result=await api.addEntry(owner,{kind:"example",key:exampleKey.current})
        exampleKey.current=""
        openExample(result.project)
      }
    }catch(e){remove(undefined);fail((e as Error).message)}finally{working(false)}
  }
  return <section className={"capability-page "+s.library} aria-label="调研中心">
    <ProjectLibraryHeader icon={<Search/>} title="调研中心" description="查看当前调研项目及历史版本。" actions={<>
      <input ref={input} aria-label="选择调研项目包" type="file" hidden accept=".zip" onChange={e=>{pick(e.target.files?.[0]);e.target.value=""}}/>
      <Button variant="outline" disabled={busy||pending} onClick={()=>void example()}><BookOpen/>{pending?"处理中…":examples.length?"打开示例项目":"导入示例项目"}</Button>
      <Button variant="outline" disabled={busy||pending} onClick={()=>input.current?.click()}><FileUp/>导入项目</Button>
      <Button variant="outline" onClick={()=>location.hash="planning/tasks"}>前往任务进度<ArrowRight/></Button>
      <Button disabled={busy||!!error} onClick={()=>open("create")}><Plus/>新建调研</Button>
    </>}/>
    {examples.length>0&&<div className="mb-4 grid gap-2">
      {examples.map(row=><div key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-4 py-2">
        <Button variant="link" className="max-w-full truncate px-0" onClick={()=>openExample(row.id)}>{row.name}</Button>
        <span className="text-xs text-muted-foreground">个人副本 · 不计入任务和评审</span>
        <Button className="ml-auto" variant="ghost" size="sm" disabled={pending} onClick={()=>remove(row)}>删除示例</Button>
      </div>)}
    </div>}
    {deleting&&<ConfirmDialog open tone="danger" title="删除个人示例？" description="删除后无法恢复此副本的修改。已另存的正式任务不受影响。"
      confirmLabel="删除" onOpenChange={v=>{if(!v)remove(undefined)}} onConfirm={()=>void example(deleting)}/>}
    {file&&<DossierTaskDialog owner={owner} file={file} initialName={file.name.replace(/(?:\.dossier)?\.zip$/i,"")} close={()=>pick(undefined)} created={enter}/>}
    {error?<p role="alert" className="text-destructive">{error} <Button onClick={()=>void refresh()} variant="outline">重试</Button></p>:
      <ResearchProjectLibrary owner={owner} items={items} busy={busy} onChanged={refresh}
        formal={{token,rename:id=>open(items.find(item=>item.id===id))}}/>}
    {dialog==="create"?<DossierTaskDialog owner={owner} close={close} created={enter}/>:dialog&&<DossierTaskDialog owner={owner} close={close} task={dialog} renamed={()=>void refresh()}/>}
  </section>
}
