import {useState} from "react"
import {ArrowLeft,CheckCircle2,History,Pencil,Plus,Save,Settings} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Select} from "@capability-ui/select"
import {SegmentedControl} from "@capability-ui/segmented-control"
import {cards,dateLabel,ranking,route,uid,type Project,type Version} from "@/lib/scorecard"
import {denied,message,useScorecard,type SessionProps} from "@/hooks/use-scorecard"
import {Matrix} from "./matrix"
import {Editor,type Target} from "./editor"
import {Form} from "./form"

interface WorkspaceProps {
  readonly initial:Project
  readonly session:SessionProps
}
const actions:Record<string,string>={create:"新建",copy:"复制",rename:"重命名",trash:"移入回收站",restore:"移出回收站",revert:"恢复历史",save:"自动保存",snapshot:"手动保存"}
export function Workspace({initial,session}:WorkspaceProps){
  const work=useScorecard(initial,session)
  const {doc,save,edit,revision,error}=work
  const [sectionId,choose]=useState("")
  const [target,setTarget]=useState<Target>()
  const [history,show]=useState<Version[]>()
  const [recover,setRecover]=useState<{version:number;requestId:string}>()
  const [failed,fail]=useState("")
  const [busy,wait]=useState(false)
  const [discard,confirmDiscard]=useState(false)
  const group=doc[doc.mode]
  const section=group.sections.find(s=>s.id===sectionId)??group.sections[0]
  const scores=ranking(group,doc.weights)
  const open=(next:Target)=>{
    if(work.conflict)return
    work.modal(true)
    setTarget(next)
  }
  const close=()=>{work.modal(false);setTarget(undefined);show(undefined);setRecover(undefined);fail("")}
  const versions=async()=>{
    work.modal(true)
    show([])
    wait(true)
    fail("")
    try{
      if(!await save()){close();return}
      show(await cards.history(initial.id))
    }catch(e){fail(message(e));if(denied(e))void session.refreshAccount()}
    finally{wait(false)}
  }
  const restore=async()=>{
    if(!recover||busy||work.conflict)return
    fail("")
    wait(true)
    try{
      await cards.write("/"+initial.id+"/revisions/"+recover.version+"/restore","POST",{requestId:recover.requestId,revision})
      work.reload()
    }catch(e){
      wait(false)
      if(work.blockConflict(e)){close();return}
      fail(message(e))
      if(denied(e))void session.refreshAccount()
    }
  }
  return <>
    <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border bg-card p-3 shadow-sm">
      <Button variant="ghost" size="sm" aria-label="返回跑分表库" onClick={()=>location.hash=route}><ArrowLeft/><span className="hidden lg:inline">竞品跑分表 /</span></Button>
      <h1 className="min-w-0 flex-1 truncate text-lg font-semibold" title={initial.name}>{initial.name}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">{work.status==="已保存"&&<CheckCircle2 className="size-4"/>}{work.status} · v{revision}</span>
        <Button size="sm" variant="outline" onClick={()=>void versions()} disabled={!!error}><History/>历史</Button>
        <Button size="sm" variant="outline" disabled={work.conflict} onClick={()=>open({type:"weights"})}><Settings/>设置</Button>
        <Button size="sm" onClick={()=>void save(true)} disabled={work.conflict||work.status==="保存中…"}><Save/>保存</Button>
      </div>
    </div>
    {error&&<div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
      <span className="text-destructive">{error}</span>
      {!work.conflict&&<Button size="sm" onClick={()=>void save()}>重试保存</Button>}
      <Button size="sm" variant="outline" onClick={()=>confirmDiscard(true)}>载入服务器版本</Button>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="border-b-2 border-primary px-2 py-1 text-sm font-medium text-primary">对比工作台</h2>
      <fieldset disabled={work.conflict}>
        <SegmentedControl label="跑分模式" options={[{label:"单品",value:"single"},{label:"系统",value:"system"}]} value={doc.mode}
        onChange={mode=>{if(!work.conflict&&mode!==doc.mode)edit(d=>{d.mode=mode==="single"?"single":"system"})}}/>
      </fieldset>
    </div>
    {doc.mode==="system"&&<div className="flex flex-wrap items-center gap-2">
      <Select label="子系统" className="max-w-64" value={section.id} options={group.sections.map(s=>({value:s.id,label:s.name}))} onValueChange={choose}/>
      <Button size="sm" variant="outline" disabled={work.conflict} onClick={()=>open({type:"section",item:section})}><Pencil/>编辑子系统</Button>
      <Button size="sm" variant="outline" disabled={work.conflict} onClick={()=>open({type:"section"})}><Plus/>添加子系统</Button>
      <span className="text-xs text-muted-foreground">总分包含全部 {group.sections.length} 个子系统</span>
    </div>}
    <Matrix key={section.id} doc={doc} section={section} scores={scores} open={open} readOnly={work.conflict}/>
    {target&&<Editor doc={doc} target={target} section={section} close={close} edit={edit} warning={work.discard} readOnly={work.conflict}/>}
    {discard&&<Form title="载入服务器版本？" description="当前窗口尚未保存的修改将丢失。" cancel={()=>confirmDiscard(false)} confirm={work.reload} submit="放弃修改并载入"/>}
    {history&&<Form title={recover?"恢复至 v"+recover.version+"？":"版本历史"} error={failed||(work.discard?"请先关闭版本历史，再离开跑分表。":"")} busy={busy} cancel={close} confirm={recover?restore:undefined}>
      {recover?<p>将恢复两种模式的内容，保留当前表名，并生成新版本。现有历史仍可查看。</p>:<>
        {busy&&<p>正在读取历史…</p>}
        {history.map(v=><div key={v.revision} className="flex items-center justify-between gap-2 border-b py-2">
          <div className="min-w-0"><strong>v{v.revision} · {actions[v.action]}</strong><p className="break-all">{v.name}</p><p className="text-xs text-muted-foreground">{dateLabel(v.updated)}</p></div>
          {v.revision===revision?<span>当前版本</span>:<Button type="button" size="sm" variant="outline" onClick={()=>setRecover({version:v.revision,requestId:uid()})}>恢复此版</Button>}
        </div>)}
      </>}
    </Form>}
  </>
}
