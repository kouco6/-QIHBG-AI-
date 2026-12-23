import {useEffect,useRef,useState} from "react"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {Select} from "@capability-ui/select"
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from "@capability-ui/dialog"
import {actionToast} from "@capability-ui/action-toast"
import {api,type Entry,type NamedTask,type Source} from "@/lib/dossier-api"
import {PlatformApiError} from "@/lib/platform-api"

type Props={owner:string;close:()=>void}&(
  {task:NamedTask;renamed:(task:NamedTask)=>void}|
  {task?:undefined;source?:Source;file?:File;initialName?:string;created:(id:string)=>void}
)

export function DossierTaskDialog(props:Props){
  const {task,owner,close}=props
  const [name,setName]=useState(props.task?props.task.name:props.initialName??"")
  const [error,fail]=useState("")
  const choose=!props.task&&!props.source&&!props.file
  const [templates,load]=useState<Entry[]>([])
  const [selected,select]=useState("")
  const [loading,wait]=useState(choose)
  useEffect(()=>{
    if(!choose)return
    const controller=new AbortController()
    void api.catalog(owner,controller.signal).then(items=>{
      if(controller.signal.aborted)return
      const rows=items.filter(r=>r.kind==="template"&&r.enabled&&r.active)
      load(rows);select(rows.find(r=>r.preferred)?.id??"")
    }).catch(e=>{if(!controller.signal.aborted)fail(e.message)}).finally(()=>wait(false))
    return ()=>controller.abort()
  },[owner,choose])
  const [type,setType]=useState("single")
  const [due,setDue]=useState("")
  const [busy,lock]=useState(false)
  const [uncertain,freeze]=useState(false)
  const [conflict,block]=useState(false)
  const pending=useRef(false)
  const attempt=useRef("")
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
  const length=[...name.trim()].length
  const disabled=loading||busy||conflict||!length||length>120||name.trim()===task?.name
  async function submit(){
    if(pending.current||disabled)return
    pending.current=true
    lock(true);fail("")
    attempt.current||=crypto.randomUUID()
    try{
      if(props.task){
        const result=await api.rename(owner,attempt.current,props.task,name.trim())
        if(!mounted.current)return
        props.renamed({...props.task,...result})
        actionToast.success("调研名称已更新",result.name)
      }else{
        const row=templates.find(r=>r.id===selected)
        const source=props.source??(row?{id:row.id,kind:"template" as const,revision:row.active}:undefined)
        const result=await api.create(owner,attempt.current,name.trim(),type,due,source,props.file)
        if(!mounted.current)return
        props.created(result.project)
        actionToast.success("调研任务已创建",name.trim())
      }
      close()
    }catch(e){
      const status=e instanceof PlatformApiError?e.status:0
      if(!status||status>=500){
        freeze(true)
        fail("未能确认保存结果。请重试同一请求，或关闭后刷新列表核对。")
      }else{
        attempt.current=""
        freeze(false)
        block(status===409)
        fail(e instanceof Error?e.message:"保存失败，请重试。")
      }
    }finally{pending.current=false;lock(false)}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!pending.current)close()}}>
    <DialogContent>
      <DialogHeader><DialogTitle>{task?"修改调研名称":"新建调研任务"}</DialogTitle>
        <DialogDescription>{task?"任务和调研中心同步显示新名称，正文和版本保持不变。":"你是项目负责人。新调研从 V1.0 开始，后续修改与来源相互独立。"}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <label className="grid gap-2 text-sm"><span className="flex justify-between">调研名称
          <span className={length>120?"text-destructive":"text-muted-foreground"}>{length}/120</span></span>
          <Input aria-label="调研名称" value={name} disabled={busy||uncertain} placeholder="输入调研名称" onChange={e=>setName(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();void submit()}}}/>
        </label>
        {!task&&<>
          {choose&&<div className="grid gap-2 text-sm">调研模板<Select label="调研模板" value={selected||"blank"} disabled={loading||busy||uncertain}
            options={[{value:"blank",label:loading?"正在加载模板…":"空白长卷"},...templates.map(r=>({value:r.id,label:r.name+" · V"+r.active}))]}
            onValueChange={v=>select(v==="blank"?"":v)}/></div>}
          <div className="grid gap-2 text-sm">产品类型<Select label="产品类型" value={type} disabled={busy||uncertain}
            onValueChange={setType} options={[{value:"single",label:"单品"},{value:"system",label:"系统"}]}/></div>
          <label className="grid gap-2 text-sm">计划完成日期（选填）<Input aria-label="计划完成日期" type="date"
            value={due} disabled={busy||uncertain} onChange={e=>setDue(e.target.value)}/></label>
        </>}
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
          <Button onClick={()=>void submit()} disabled={disabled}>{busy?"保存中…":uncertain?"重试":task?"保存名称":"创建并进入工作台"}</Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>
}
