import {useMemo,useRef,useState} from "react"
import {Button} from "@capability-ui/button"
import {Checkbox} from "@capability-ui/checkbox"
import {Input} from "@capability-ui/input"
import {Select} from "@capability-ui/select"
import {cards,modes,options,ranking,uid,type Project,type Sheet} from "@/lib/scorecard"
import {backupFormat,combine,parseJson,validatePreview,type ImportData} from "@/lib/scorecard-import"
import {compatible,defaults,offline} from "@/lib/scorecard-export"
import {denied,isConflict,message} from "@/hooks/use-scorecard"
import {FilePicker,Form} from "./form"

interface ImportProps {
  current?:Project
  warning:boolean
  close:()=>void
  done:(id:string)=>void
  conflict?:(e:unknown)=>boolean
  refresh:()=>Promise<void>
}
const strategies=["新建跑分表","替换指定模式","追加竞品"]
function Stats({doc,mode}:{doc:Sheet;mode:Sheet["mode"]}){
  const g=doc[mode],rows=g.sections.flatMap(s=>s.rows)
  const ours=ranking(g,doc.weights).find(r=>r.vendor.ours)
  const images=g.vendors.filter(v=>v.logo).length+g.sections.reduce((n,s)=>n+Object.values(s.profiles??{}).filter(p=>p.image).length,0)
  return <div className="grid gap-1 rounded-lg border bg-muted/40 p-3">
    <strong>{modes[mode]} · {g.vendors.length} 家 · {rows.length} 项指标 · {images} 张图片</strong>
    <span>手动分 {rows.flatMap(r=>Object.values(r.cells)).filter(c=>c.score!=null).length} 项 · 我方 {ours?ours.total+" 分":"未设置"}</span>
    <p className="break-all text-xs text-muted-foreground">{g.sections.map(s=>s.name).join(" / ")}</p>
  </div>
}
export function ImportForm({current,warning,close,done,conflict,refresh}:ImportProps){
  const [file,set]=useState<ImportData>()
  const [filename,showFile]=useState("")
  const [busy,wait]=useState(false)
  const [error,fail]=useState("")
  const [strategy,choose]=useState(strategies[0])
  const [name,rename]=useState("")
  const [step,confirm]=useState(false)
  const pending=useRef<{key:string;requestId:string}>({key:"",requestId:""})
  const create=strategy===strategies[0]
  async function read(selected:File){
    set(undefined)
    showFile(selected.name)
    fail("")
    wait(true)
    choose(strategies[0])
    pending.current={key:"",requestId:""}
    try{
      const json=/\.json$/i.test(selected.name)
      if(!json&&!/\.xlsx?$/i.test(selected.name))throw Error("请选择 JSON、XLSX 或 XLS 文件。")
      if(selected.size>(json?32:10)*1024*1024)throw Error("JSON 最大 32 MB，Excel 最大 10 MB。")
      const label=selected.name.replace(/\.[^.]+$/,"")
      const incoming=json?parseJson(await selected.text(),label):(await import("@/lib/scorecard-excel")).fromBook(await selected.arrayBuffer(),label)
      validatePreview(incoming.doc)
      set(incoming)
      rename(incoming.name.slice(0,120))
    }catch(e){fail(e instanceof Error&&e.name==="Error"?e.message:"文件结构、图片或字段无效，请检查导出版本。")}
    finally{wait(false)}
  }
  const base=current?.document
  const {doc,problem}=useMemo(()=>{
    if(!file||create||!base)return {doc:file?.doc}
    try{return {doc:combine(file.doc,base,strategy===strategies[2])}}
    catch(e){return {problem:(e as Error).message}}
  },[base,create,file,strategy])
  async function apply(){
    if(!file||!doc||busy)return
    if(create&&!name.trim()){fail("请填写名称。");return}
    if(!create&&!step){confirm(true);return}
    const key=JSON.stringify([strategy,name])
    if(pending.current.key!==key)pending.current={key,requestId:uid()}
    wait(true)
    fail("")
    try{
      const result=await cards.write(create?"":"/"+current!.id,create?"POST":"PATCH",{
        action:"import",document:doc,requestId:pending.current.requestId,...(create?{name:name.trim()}:{revision:current!.revision})
      })
      done(result.id)
    }catch(e){
      if(isConflict(e)&&conflict?.(e)){close();return}
      if(denied(e))void refresh()
      fail(message(e))
      wait(false)
    }
  }
  return <Form title="导入跑分表" busy={busy} error={warning?"请先关闭导入窗口。":problem||error}
    cancel={step?()=>confirm(false):close} confirm={doc?apply:undefined} submit={step?"确认写入":create?"确认导入":"核对修改"}>
    <p className="text-xs text-muted-foreground">1 选择文件　/　2 核对数据　/　3 确认写入</p>
    {!step&&<FilePicker label="选择文件" accept=".json,.xlsx,.xls" disabled={busy} selected={filename||"JSON、XLSX、XLS"} pick={read}/>}
    {busy&&<p role="status">{file?"正在写入…":"正在解析文件…"}</p>}
    {file&&<>
      <p className="break-all font-medium text-primary">{file.source} · {file.name} · {modes[file.doc.mode]}模式</p>
      <p>{file.warning}</p>
      <Stats doc={file.doc} mode={file.doc.mode}/>
      {file.source==="平台完整备份"&&create&&<Stats doc={file.doc} mode={file.doc.mode==="single"?"system":"single"}/>}
      {current&&!step&&<Select disabled={busy} label="导入方式" value={strategy} options={options(strategies)} onValueChange={s=>{choose(s);fail("")}}/>}
      {create?<label>跑分表名称<Input required value={name} maxLength={120} onChange={e=>rename(e.target.value)}/></label>:
        <><p className="break-all">{strategy}至「{current?.name}」v{current?.revision}，仅修改{modes[file.doc.mode]}模式。{strategy===strategies[1]?"将覆盖此模式原有内容，可从历史恢复。":"已有我方保持不变，文件中的我方转为竞品。"}</p>
          {doc&&<><strong>预计写入后</strong><Stats doc={doc} mode={doc.mode}/></>}</>}
    </>}
    {!current&&<p className="text-xs text-muted-foreground">表库导入将新建跑分表。如需替换或追加，请打开目标表后选择「导入」。</p>}
  </Form>
}

interface ExportProps {name:string;doc:Sheet;subject?:string;close:()=>void}
const formats=["平台完整备份","兼容 JSON","Excel 跑分表","HTML 只读报告"]
const fields={images:"产品图片与 Logo",summary:"自动总结",cost:"成本价格",bid:"标书与电商价格",note:"内部备注",evidence:"控标佐证"}
export function ExportForm({name,doc,subject,close}:ExportProps){
  const [format,choose]=useState(subject?formats[3]:formats[0])
  const [internal,toggle]=useState(false)
  const [scope,change]=useState(defaults)
  const [error,fail]=useState("")
  const [busy,wait]=useState(false)
  const html=format===formats[3]
  async function download(){
    wait(true)
    try{
      const excel=format===formats[2]
      const content=html?offline(name,doc,scope,subject):excel?(await import("@/lib/scorecard-excel")).toBook(doc):
        JSON.stringify(format===formats[0]?{schema:backupFormat,name,document:doc}:compatible(name,doc))
      const url=URL.createObjectURL(new Blob([content],{type:html?"text/html;charset=utf-8":excel?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"application/json"}))
      const link=document.createElement("a")
      link.download=name.replace(/[\\/:*?"<>|]/g,"_")+"_"+format+(html?".html":excel?".xlsx":".json")
      link.href=url
      link.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
      close()
    }catch(e){fail((e as Error).message);wait(false)}
  }
  return <Form title="导出跑分表" description={name+" · "+modes[doc.mode]+"模式"} cancel={close} confirm={download} submit="下载文件" busy={busy} error={error}>
    <Select label="导出格式" value={format} disabled={busy} options={options(formats)} onValueChange={value=>{choose(value);fail("")}}/>
    {html?<>
      <div className="flex flex-wrap gap-2">{["对外精简版","内部完整版"].map((s,i)=>
        <Button key={s} variant={internal===!!i?"secondary":"outline"} size="sm" aria-pressed={internal===!!i}
          onClick={()=>{toggle(!!i);change({...defaults,cost:!!i,bid:!!i,note:!!i,evidence:!!i})}}>{s}</Button>)}</div>
      {Object.entries(fields).map(([key,label])=><label key={key} className="flex items-center gap-2">
        <Checkbox checked={scope[key as keyof typeof scope]} disabled={!internal&&!["images","summary"].includes(key)} onCheckedChange={value=>change({...scope,[key]:!!value})}/>{label}</label>)}
      <p>{internal?"包含已勾选的内部资料，限内部使用。":"仅包含当前模式，排除成本、价格、备注和佐证。分享前请检查名称和图片。"}</p>
    </>:<p>{format===formats[0]?"包含两种模式的当前正文、资料、图片和规则，不含历史版本。":
        format===formats[1]?"仅当前模式，供原工具 V2.79 读取。只保留我方 Logo。":"仅当前模式，不含图片、计分层级或自动规则，性能得分导入后为手动分。"} 文件可能含价格和内部资料，请妥善保管。</p>}
  </Form>
}
