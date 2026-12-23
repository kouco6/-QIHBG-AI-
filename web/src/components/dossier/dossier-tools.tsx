import {dossierLink} from "@/lib/research-navigation"
import {useEffect,useRef,useState} from "react"
import {actionToast} from "@capability-ui/action-toast"
import {History,MoreHorizontal} from "lucide-react"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {ConfirmDialog} from "@capability-ui/confirm-dialog"
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from "@capability-ui/sheet"
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from "@capability-ui/dropdown-menu"
import {api,route,type Checkpoint,type DocumentState} from "@/lib/dossier-api"
import {reviewPost,type Workflow} from "@/lib/reviews"
import {DossierTaskDialog} from "./dossier-task-dialog"
import {TemplateCreate} from "./dossier-templates"

export function DossierOutput({owner,subject,artifact,onChanged}:{owner:string;subject:Workflow;artifact?:string|null;onChanged:()=>void}){
  const input=useRef<HTMLInputElement>(null)
  const [busy,lock]=useState(false),[error,fail]=useState("")
  const external=artifact&&artifact!=="document"
  const enabled=!subject.archived&&["content","internal"].includes(subject.state)
  async function select(file?:File){
    if(busy)return
    lock(true);fail("")
    try{
      if(file)await api.output(owner,subject.project,subject.revision,file)
      else await reviewPost("/subjects/"+subject.project+"/manage",{action:"artifact",artifact:"document",revision:subject.revision},owner)
      onChanged()
    }catch(e){fail((e as Error).message)}finally{lock(false)}
  }
  return <section className="grid gap-2 rounded-lg border p-3 text-sm">
    <h3 className="font-medium">最终成果</h3>
    <p>{external?"已指定外部文件":"已指定平台长卷"}{enabled?"，进入终审前可更换。":"，当前只读。"}</p>
    {enabled&&<div className="flex flex-wrap gap-2">
      <input hidden ref={input} type="file" aria-label="选择成果文件" onChange={e=>{
        const file=e.target.files?.[0];e.target.value="";if(file)void select(file)
      }}/>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>input.current?.click()}>{busy?"正在设置…":"上传并指定成果文件"}</Button>
      {external&&<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>void select()}>改用平台长卷</Button>}
    </div>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </section>
}

type Props={doc:DocumentState;admin:boolean;version?:string;dirty:boolean;flush:()=>Promise<DocumentState["project"]|undefined>}
export function DossierTools({doc,admin,version,dirty,flush}:Props){
  const {project:p,writable,kind}=doc
  const [mode,open]=useState(""),[error,fail]=useState(""),[busy,lock]=useState(false)
  const [rows,display]=useState<Checkpoint[]>([]),[label,name]=useState("")
  const [confirm,ask]=useState<{action:"delete"|"restore";item:Checkpoint}>()
  const input=useRef<HTMLInputElement>(null)
  const close=()=>open("")
  const update=async()=>display(await api.history(p.owner,p.id))
  async function run(fn:()=>Promise<void>){
    if(busy)return
    lock(true);fail("")
    try{await fn()}catch(e){fail((e as Error).message)}finally{lock(false)}
  }
  useEffect(()=>{
    if(mode!=="history")return
    let live=true
    void api.history(p.owner,p.id).then(items=>{if(live)display(items)}).catch(e=>{if(live)fail(e.message)})
    return ()=>{live=false}
  },[mode,p.owner,p.id])
  if(kind==="history"||kind==="template")return null
  if(kind==="example"||kind==="version")return <>
    <Button data-copy="" size="sm" variant="outline" disabled={dirty} onClick={()=>open("copy")}>另存为新项目</Button>
    {mode==="copy"&&<DossierTaskDialog owner={p.owner} close={close} initialName={p.name}
      source={{kind,id:p.id,revision:version??p.revision}} created={id=>location.hash=route+"/"+id+"?new=1"}/>}
    {doc.output?.map(file=><a data-output="" className="max-w-40 truncate text-sm text-primary underline" title={file.name} key={file.url} href={file.url}>下载 · {file.name}</a>)}
  </>
  return <>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="更多调研操作"><MoreHorizontal/></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={()=>{fail("");open("history")}}><History/>编辑历史</DropdownMenuItem>
        {writable&&!p.nodes.length&&!p.summary&&!p.assets.length&&<DropdownMenuItem disabled={dirty||busy} onSelect={()=>input.current?.click()}>导入项目包到空白长卷</DropdownMenuItem>}
        {admin&&<DropdownMenuItem disabled={dirty} onSelect={()=>open("template")}>另存为模板</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    <input hidden type="file" ref={input} accept=".zip" aria-label="导入空白项目" onChange={e=>{
      const file=e.target.files?.[0];e.target.value=""
      if(file)void run(async()=>{open("import")
        try{await api.importEmpty(p,file);location.reload()}
        catch(e){close();actionToast.error((e as Error).message)}})
    }}/>
    {mode==="import"&&<span role="status" className="text-sm">正在导入…</span>}
    {mode==="template"&&<TemplateCreate owner={p.owner} project={p.id} revision={p.revision} close={close}
      created={id=>location.hash="planning/templates/research/"+id+"?mode=draft"}/>}
    <Sheet open={mode==="history"} onOpenChange={v=>{if(!v&&!busy)close()}}>
      <SheetContent className="w-full! overflow-y-auto sm:max-w-lg!">
        <SheetHeader><SheetTitle>编辑历史</SheetTitle><SheetDescription>有修改时每 10 分钟保留一个自动节点，保存 90 天。手动节点和恢复前的副本长期保留。</SheetDescription></SheetHeader>
        <div className="grid gap-4 px-5 pb-6">
          {writable&&<div className="flex gap-2">
            <Input aria-label="历史节点名称" placeholder="历史节点名称" maxLength={120} value={label} onChange={e=>name(e.target.value)}/>
            <Button disabled={busy||!label.trim()} onClick={()=>void run(async()=>{
              const current=await flush()
              if(!current)throw Error("请先核对并保存正文。")
              await api.checkpoint(current,"manual",undefined,label.trim());name("");await update()
            })}>保存节点</Button>
          </div>}
          {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
          {!rows.length&&!error&&<p className="text-sm text-muted-foreground">暂无历史节点</p>}
          {rows.map(item=><div key={item.id} className="grid gap-2 border-b pb-3 text-sm">
            <strong className="break-all">{item.label}</strong>
            <p className="text-muted-foreground">{new Date(item.created).toLocaleString()} · 正文第 {item.revision} 版</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={()=>location.hash=dossierLink(p.id,{history:item.id})}>查看</Button>
              {writable&&<>
                <Button size="sm" variant="outline" disabled={busy||dirty} onClick={()=>ask({action:"restore",item})}>恢复</Button>
                {item.kind==="manual"&&<Button size="sm" variant="ghost" disabled={busy||dirty} onClick={()=>ask({action:"delete",item})}>删除</Button>}
              </>}
            </div>
          </div>)}
        </div>
      </SheetContent>
    </Sheet>
    {confirm&&<ConfirmDialog open title={confirm.action==="restore"?"恢复此节点？":"删除此节点？"} tone="danger"
      description={confirm.action==="restore"?"先保存当前正文，再恢复章节和图片。名称、计划与评审阶段保持不变。":"删除后无法恢复此节点，正式业务版本不受影响。"}
      confirmLabel="确认" onOpenChange={v=>{if(!v)ask(undefined)}} onConfirm={()=>void run(async()=>{
        await api.checkpoint(p,confirm.action,confirm.item.id)
        if(confirm.action==="restore")location.reload()
        else await update()
      })}/>}
  </>
}
