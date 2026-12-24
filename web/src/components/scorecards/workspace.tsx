import {useMemo,useState} from "react"
import {ArrowLeft,CheckCircle2,Clock3,Download,History,LoaderCircle,Pencil,Plus,Save,Settings,TriangleAlert,Upload} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Select} from "@capability-ui/select"
import {SegmentedControl} from "@capability-ui/segmented-control"
import {cards,dateLabel,ranking,route,uid,type Project,type Version} from "@/lib/scorecard"
import {denied,message,useScorecard,type SessionProps} from "@/hooks/use-scorecard"
import styles from "./matrix.module.css"
import {Report} from "./report"
import {ImportForm,ExportForm} from "./transfer"
import {Matrix} from "./matrix"
import {Editor,type Target} from "./editor"
import {Form} from "./form"

interface WorkspaceProps {
  readonly initial:Project
  readonly session:SessionProps
}
const actions:Record<string,string>={example:"导入示例项目",import:"导入",create:"新建",copy:"复制",rename:"重命名",trash:"移入回收站",restore:"移出回收站",revert:"恢复历史",save:"自动保存",snapshot:"手动保存"}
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
  const [analysis,analyze]=useState(false)
  const [focus,locate]=useState<string>()
  const [transfer,setTransfer]=useState<{type:"import"|"export";subject?:string}>()
  const start=async(type:"import"|"export",subject?:string)=>{
    if(busy||work.conflict)return
    work.modal(true)
    wait(true)
    if(await save())setTransfer({type,subject})
    else work.modal(false)
    wait(false)
  }
  const group=doc[doc.mode]
  const section=group.sections.find(s=>s.id===sectionId)??group.sections[0]
  const scores=useMemo(()=>ranking(group,doc.weights),[group,doc.weights])
  const saving=work.status==="保存中…"
  const saved=work.status==="已保存"
  const StatusIcon=error?TriangleAlert:saving?LoaderCircle:saved?CheckCircle2:Clock3
  const open=(next:Target)=>{
    if(work.conflict)return
    work.modal(true)
    setTarget(next)
  }
  const close=()=>{work.modal(false);setTransfer(undefined);setTarget(undefined);show(undefined);setRecover(undefined);fail("")}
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
    <header className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 shadow-sm">
      <div className="flex min-w-0 grow items-center gap-2">
        <Button variant="ghost" className="px-1 text-muted-foreground" aria-label="返回跑分表库" onClick={()=>location.hash=route}><ArrowLeft/><span className="hidden lg:inline">竞品跑分表</span></Button>
        <span aria-hidden className="hidden text-muted-foreground lg:inline">/</span>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold" title={initial.name}>{initial.name}</h1>
      </div>
      <span role="status" className={styles.status} data-tone={error?"error":saved?"saved":"pending"}>
        <StatusIcon className={saving?"size-4 animate-spin":"size-4"}/>{work.status} · v{revision}
      </span>
      <div className={styles.actions}>
        <Button variant="outline" onClick={()=>void versions()} disabled={busy||!!error}><History/>历史</Button>
        <Button variant="outline" onClick={()=>void start("import")} disabled={busy||!!error}><Upload/>导入</Button>
        <Button variant="outline" onClick={()=>void start("export")} disabled={busy||!!error}><Download/>导出</Button>
        <Button variant="outline" disabled={work.conflict||busy} onClick={()=>open({type:"weights"})}><Settings/>设置</Button>
        <Button className={styles.primary} onClick={()=>void save(true)} disabled={work.conflict||busy||saving}><Save/>保存</Button>
      </div>
    </header>
    {error&&<div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
      <span className="text-destructive">{error}</span>
      {!work.conflict&&<Button size="sm" onClick={()=>void save()}>重试保存</Button>}
      <Button size="sm" variant="outline" onClick={()=>confirmDiscard(true)}>载入服务器版本</Button>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className={styles.tabs} role="group" aria-label="跑分视图">
        {["对比工作台","分析结果"].map((title,i)=><Button key={title} size="lg" variant="ghost" aria-pressed={analysis===!!i}
          onClick={()=>{locate(undefined);analyze(!!i)}}>{title}</Button>)}
      </div>
      <fieldset disabled={work.conflict||busy}>
        <SegmentedControl label="跑分模式" options={[{label:"单品",value:"single"},{label:"系统",value:"system"}]} value={doc.mode}
        onChange={mode=>{if(!work.conflict&&mode!==doc.mode)edit(d=>{d.mode=mode==="single"?"single":"system"})}}/>
      </fieldset>
    </div>
    {!analysis&&doc.mode==="system"&&<div className="flex flex-wrap items-center gap-2">
      <Select label="子系统" className="max-w-64" value={section.id} options={group.sections.map(s=>({value:s.id,label:s.name}))} onValueChange={choose}/>
      <Button variant="outline" className="bg-card" disabled={work.conflict||busy} onClick={()=>open({type:"section",item:section})}><Pencil/>编辑子系统</Button>
      <Button variant="outline" className="bg-card" disabled={work.conflict||busy} onClick={()=>open({type:"section"})}><Plus/>添加子系统</Button>
      <span className="text-xs text-muted-foreground">总分包含全部 {group.sections.length} 个子系统</span>
    </div>}
    {analysis?<Report key={doc.mode} doc={doc} locked={busy||!!error} download={id=>void start("export",id)} locate={(id,row)=>{choose(id);locate(row);analyze(false)}}/>:
      <Matrix key={doc.mode+section.id} doc={doc} section={section} scores={scores} open={open} readOnly={work.conflict||busy}
        edit={edit} focusRow={focus} report={()=>analyze(true)}/>}
    {transfer?.type==="export"&&<ExportForm doc={doc} name={initial.name} subject={transfer.subject} close={close}/>}
    {transfer?.type==="import"&&<ImportForm current={{...initial,document:doc,revision}} close={close} warning={work.discard} refresh={session.refreshAccount}
      conflict={work.blockConflict} done={id=>{if(id===initial.id)work.reload();else{close();location.hash=route+"/"+id}}}/>}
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
