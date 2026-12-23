import {useEffect,useRef,useState,type ReactNode} from "react"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {Select} from "@capability-ui/select"
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from "@capability-ui/dropdown-menu"
import {ConfirmDialog} from "@capability-ui/confirm-dialog"
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from "@capability-ui/dialog"
import {api,AssetRoot,type DocumentState,type Entry} from "@/lib/dossier-api"
import type {LeaveGuard} from "../templates-page"
import {Workspace} from "./dossier-page"

export function TemplateCreate({owner,project,revision,close,created,rename}:{owner:string;rename?:Entry;project?:string;revision?:number;close:()=>void;created:(id:string)=>void}){
  const [name,setName]=useState(rename?.name??""),[error,fail]=useState(""),[busy,lock]=useState(false)
  const [file,pick]=useState<File>()
  const input=useRef<HTMLInputElement>(null)
  const key=useRef("")
  async function submit(){
    if(busy)return
    lock(true)
    key.current||=crypto.randomUUID()
    try{
      if(rename){
        await api.manage(owner,rename,"rename",undefined,name.trim())
        created(rename.id);close();return
      }
      const result=await api.addEntry(owner,{kind:"template",key:key.current,project,revision,name:name.trim()},file)
      created(result.project);close()
    }catch(e){fail((e as Error).message)}finally{lock(false)}
  }
  return <Dialog open onOpenChange={v=>{if(!busy&&!v)close()}}><DialogContent>
    <DialogHeader><DialogTitle>{rename?"修改模板名称":project?"另存为模板":"新建调研模板"}</DialogTitle>
      <DialogDescription>{rename?"仅修改模板名称，已创建的调研不受影响。":<>{project?"复制已保存的正文与图片。":"可从空白长卷或项目包开始。"}保存为草稿，发布并启用后才能用于建项。</>}</DialogDescription></DialogHeader>
    <Input aria-label="模板名称" placeholder="模板名称" disabled={busy} value={name} onChange={e=>{key.current="";setName(e.target.value)}}/>
    {!project&&!rename&&<><input hidden ref={input} type="file" accept=".zip" onChange={e=>{key.current="";pick(e.target.files?.[0])}}/>
      <Button variant="outline" disabled={busy} onClick={()=>input.current?.click()}>{file?.name||"导入项目包（选填）"}</Button></>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
    <DialogFooter><Button variant="outline" disabled={busy} onClick={close}>取消</Button>
      <Button disabled={busy||!name.trim()||[...name.trim()].length>120} onClick={()=>void submit()}>{rename?"保存名称":"创建草稿"}</Button></DialogFooter>
  </DialogContent></Dialog>
}

type Props={owner:string;admin:boolean;category:ReactNode;id:string;draft:boolean;version:string;registerGuard:(guard:LeaveGuard|null)=>void}
const base="#planning/templates/research"
export default function DossierTemplates({owner,admin,category,id,draft,version,registerGuard}:Props){
  const [items,show]=useState<Entry[]>([]),[doc,display]=useState<DocumentState>()
  const [creating,create]=useState(false),[deleting,remove]=useState<Entry>()
  const [busy,lock]=useState(true),[error,fail]=useState(""),[attempt,retry]=useState(0)
  const [query,search]=useState(""),[renaming,rename]=useState<Entry>()
  const filtered=items.filter(row=>row.name.toLowerCase().includes(query.trim().toLowerCase()))
  const [notice,tell]=useState("")
  const [selected,select]=useState<Record<string,string>>({})
  const path="library/"+id+(draft?"/draft":version?"/versions/"+version:"")
  useEffect(()=>{
    let live=true
    const load=id?api.get(owner,id,path).then(r=>{if(r.kind!=="template")throw Error("模板不存在。");if(live)display(r)}):
      api.catalog(owner).then(rows=>{if(live)show(rows.filter(r=>r.kind==="template"))})
    void load.catch(e=>{if(live)fail(e.message)}).finally(()=>{if(live)lock(false)})
    return ()=>{live=false}
  },[id,path,owner,attempt])
  function refresh(){lock(true);fail("");retry(n=>n+1)}
  async function act(row:Entry,action:string,value?:number){
    if(busy)return
    lock(true);fail("")
    try{
      await api.manage(owner,row,action,value)
      if(action==="publish")select(prev=>({...prev,[row.id]:""}))
      tell(action==="publish"?"新版本已发布。应用此版后，新项目才会使用它。":"模板设置已更新。")
      refresh()
    }
    catch(e){fail((e as Error).message);lock(false)}
  }
  const edit=(key:string)=>{location.hash=base+"/"+key+"?mode=draft"}
  if(doc)return <AssetRoot.Provider value={api.assetRoot(path)}>
    <Workspace doc={doc} fresh={draft} ownerName="" registerGuard={registerGuard} back={base}/>
  </AssetRoot.Provider>
  return <div className="grid min-w-0 gap-4 overflow-y-auto p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {id?<Button variant="outline" onClick={()=>location.hash=base}>返回模板列表</Button>:category}
      {!id&&<Input className="min-w-0 sm:max-w-xs" aria-label="搜索模板名称" placeholder="搜索模板名称" value={query} onChange={e=>search(e.target.value)}/>}
      {!id&&admin&&<Button onClick={()=>create(true)}>新建调研模板</Button>}
    </div>
    {notice&&!error&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    {busy?<p role="status">正在加载模板…</p>:error?<p role="alert" className="text-destructive">{error} <Button variant="outline" onClick={refresh}>刷新</Button></p>:
      !items.length?<p className="py-8 text-center text-muted-foreground">{admin?"暂无调研模板，请先创建草稿。":"暂无已启用的模板，可从空白长卷建项。"}</p>:
      !filtered.length?<p className="text-center text-muted-foreground">没有匹配的模板。</p>:
      filtered.map(row=>{
        const number=Number(selected[row.id])||row.versions[0]
        return <section key={row.id} className="grid min-w-0 gap-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center gap-3"><h2 className="break-all font-semibold">{row.name}</h2>
            <span className="text-sm text-muted-foreground">{row.preferred?"默认 · ":""}{row.enabled?"已启用":"未启用"} · {row.active?"生效 V"+row.active:"未应用"}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {admin&&<Button size="sm" onClick={()=>edit(row.id)}>编辑草稿</Button>}
            {admin&&<Button size="sm" variant="outline" onClick={()=>void act(row,"publish")}>发布新版本</Button>}
            {admin&&number>0&&<Select label="选择发布版本" value={String(number)} options={row.versions.map(n=>({value:String(n),label:"V"+n}))}
              onValueChange={v=>select({...selected,[row.id]:v})}/>}
            {(admin?number>0:!!row.active)&&<Button size="sm" variant="outline" onClick={()=>location.hash=base+"/"+row.id+(admin?"?version="+number:"")}>预览与试填</Button>}
            {admin&&<>
              {number>0&&<Button size="sm" variant="outline" disabled={number===row.active} onClick={()=>void act(row,"apply",number)}>应用此版</Button>}
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" aria-label={row.name+"更多操作"}>更多</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={!row.active||!!row.preferred} onSelect={()=>void act(row,row.enabled?"disable":"enable")}>{row.enabled?"停用":"启用"}</DropdownMenuItem>
                  <DropdownMenuItem disabled={!row.enabled} onSelect={()=>void act(row,row.preferred?"unset":"default")}>{row.preferred?"取消默认":"设为默认"}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={()=>rename(row)}>修改模板名称</DropdownMenuItem>
                  <DropdownMenuItem disabled={!!row.enabled} onSelect={()=>remove(row)}>删除模板</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>}
          </div>
        </section>
      })}
    {renaming&&<TemplateCreate owner={owner} rename={renaming} close={()=>rename(undefined)} created={()=>{tell("模板名称已更新。");search("");refresh()}}/>}
    {creating&&<TemplateCreate owner={owner} close={()=>create(false)} created={edit}/>}
    {deleting&&<ConfirmDialog open title="删除模板及版本？" tone="danger" description={"删除「"+deleting.name+"」的草稿及所有发布版，不影响已创建的调研。"}
      confirmLabel="删除" onOpenChange={v=>{if(!v)remove(undefined)}} onConfirm={()=>void act(deleting,"delete")}/>}
  </div>
}
