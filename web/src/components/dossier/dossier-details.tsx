import {useCallback,useRef,useState} from "react"
import {ClipboardList,PencilLine} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from "@capability-ui/sheet"
import {StagePath} from "@capability-ui/stage-path"
import {REVIEW_API} from "@/lib/reviews"
import {platformApi} from "@/lib/platform-api"
import type {NamedTask} from "@/lib/dossier-api"
import {progressGroup,dateText,type ProgressDetail} from "@/lib/task-progress"
import {researchDetailLink,researchParams} from "@/lib/research-navigation"
import {StagePlan} from "../stage-plan"
import {TaskHistory} from "../task-history"
import {WorkflowActions} from "../workflow-actions"
import {DossierOutput} from "./dossier-tools"
import {DossierTaskDialog} from "./dossier-task-dialog"

type Props={revision:number;flush:()=>Promise<boolean>;owner:string;ownerName:string;task:NamedTask;renamed:(task:NamedTask)=>void}
export function DossierDetails({revision,flush,owner,ownerName,task,renamed}:Props){
  const [opened,open]=useState(false)
  const [editing,edit]=useState(false)
  const [detail,display]=useState<ProgressDetail>()
  const [error,fail]=useState("")
  const versionsRef=useRef<HTMLDetailsElement>(null),reviewsRef=useRef<HTMLDetailsElement>(null)
  const generation=useRef(0)
  const refresh=useCallback(async()=>{
    const ticket=++generation.current
    fail("");display(undefined)
    try{
      const info=await platformApi<ProgressDetail>(REVIEW_API+"/progress/"+task.id,{headers:{"X-Account-Id":owner}})
      if(ticket!==generation.current)return
      display(info)
      if(info.nameRevision)renamed({id:info.id,name:info.name,nameRevision:info.nameRevision})
    }catch(e){if(ticket===generation.current)fail(e instanceof Error?e.message:"无法读取任务详情。")}
  },[task.id,owner,renamed])
  function toggle(value:boolean){
    open(value)
    if(value)void refresh()
    else generation.current++
  }
  return <>
    <Button variant="ghost" size="icon-sm" title="任务详情" aria-label="任务详情" onClick={()=>toggle(true)}><ClipboardList/></Button>
    <Sheet open={opened} onOpenChange={toggle}>
      <SheetContent className="w-full! max-w-none! overflow-y-auto sm:max-w-lg!">
        <SheetHeader className="pr-12"><SheetTitle>任务详情</SheetTitle>
          <SheetDescription className="break-all">{detail?.name||task.name}</SheetDescription>
        </SheetHeader>
        {error?<p role="alert" className="px-5 text-destructive">{error} <Button onClick={refresh}>重试</Button></p>:
          !detail?<p role="status" className="px-5">正在读取任务…</p>:
          <div className="grid min-w-0 gap-6 px-5 pb-6 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span>{detail.type==="single"?"单品":"系统"} · {detail.subject.version}{detail.subject.archived?" · 已暂停":""}</span>
              <Button variant="outline" size="sm" className="ml-auto" onClick={()=>edit(true)}><PencilLine/>修改调研名称</Button>
            </div>
            <StagePath steps={["调研中","内部评审","最终评审","已完成"]} stages={["content","internal","final","done"]}
              current={{research:0,internal:1,final:2,done:3}[progressGroup(detail)]||0}/>
            <div className="grid gap-3">
              <p>负责人　{ownerName}</p><p>创建时间　{dateText(detail.created)}</p>
              <StagePlan accountId={owner} row={detail} onSaved={refresh}/>
            </div>
            {!detail.subject.archived&&<>
              <DossierOutput owner={owner} subject={detail.subject} artifact={detail.task?.artifact} onChanged={refresh}/>
              <WorkflowActions compact workflow={detail.subject} owner={owner} pid={task.id} onChanged={refresh} projectRevision={revision} beforeAction={flush}/>
            </>}
            <TaskHistory detail={detail}
              versionsRef={versionsRef} reviewsRef={reviewsRef} busy={false}
              onVersion={(major,minor)=>{open(false);location.hash=researchDetailLink(researchParams().get("list")||"",task.id,major+"."+minor)}}/>
            <Button variant="outline" onClick={()=>{open(false);location.hash="planning/tasks/"+task.id}}>前往任务进度</Button>
          </div>}
      </SheetContent>
    </Sheet>
    {editing&&detail&&<DossierTaskDialog owner={owner} task={{...task,name:detail.name,nameRevision:detail.nameRevision??task.nameRevision}} close={()=>edit(false)} renamed={next=>{renamed(next);void refresh()}}/>}
  </>
}
