import {useEffect,useRef,useState} from "react"
import {BookOpen,ChartColumn,Ellipsis,FileSpreadsheet,Plus,Upload} from "lucide-react"
import {DataTable,type DataColumn} from "@capability-table/data-table"
import styles from "./matrix.module.css"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {PageHeader} from "@capability-ui/page-header"
import {Select} from "@capability-ui/select"
import {Tabs,TabsList,TabsTrigger} from "@capability-ui/tabs"
import {DropdownMenu,DropdownMenuContent,DropdownMenuTrigger,DropdownMenuItem} from "@capability-ui/dropdown-menu"
import {cards,route,uid,modes,dateLabel,options,type Meta} from "@/lib/scorecard"
import {denied,isConflict,message,type SessionProps} from "@/hooks/use-scorecard"
import {ImportForm} from "./transfer"
import {Form} from "./form"

interface LibraryProps {
  readonly items:Meta[]
  readonly session:SessionProps
  readonly update:(data:Meta[])=>void
}
const titles={create:"新建跑分表",rename:"重命名",copy:"复制跑分表",trash:"移入回收站",restore:"恢复跑分表"}
type Action=keyof typeof titles
const modeOptions=Object.entries(modes).map(([value,label])=>({value,label}))
const go=(id:string)=>{location.hash=route+"/"+id}

export function Library({items:all,session,update}:LibraryProps){
  const example=all.find(r=>r.example)
  const items=all.filter(r=>!r.example)
  const exampleKey=useRef("")
  const [opening,setOpening]=useState(false)
  const [importing,upload]=useState(false)
  const [trash,setTrash]=useState(false)
  const [query,setQuery]=useState("")
  const [mode,setMode]=useState("all")
  const [order,setOrder]=useState("最近更新")
  const [dialog,show]=useState<{action:Action;row?:Meta}>()
  const [name,setName]=useState("")
  const [choice,choose]=useState("single")
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState("")
  const [exampleError,setExampleError]=useState("")
  const [stale,setStale]=useState(false)
  const [leaving,warn]=useState(false)
  const navigating=useRef(false)
  const request=useRef({payload:"",requestId:""})
  const {registerGuard}=session
  useEffect(()=>{
    registerGuard(async()=>{
      if(navigating.current)return true
      if(opening)return false
      if(dialog||importing)warn(true)
      return !dialog&&!importing
    })
    return ()=>registerGuard(null)
  },[dialog,importing,opening,registerGuard])
  async function openExample(){
    if(opening||busy)return
    if(example){go(example.id);return}
    setOpening(true)
    setExampleError("")
    exampleKey.current ||= uid()
    try{
      const result=await cards.write("","POST",{action:"example",requestId:exampleKey.current,accountId:session.owner})
      navigating.current=true
      go(result.id)
    }catch(e){
      if(denied(e))void session.refreshAccount()
      if(isConflict(e))exampleKey.current=""
      setExampleError(message(e))
    }finally{setOpening(false)}
  }
  const start=(action:Action,row?:Meta)=>{
    setError("")
    warn(false)
    setStale(false)
    request.current={payload:"",requestId:""}
    setName(row?(action==="copy"?row.name.slice(0,115)+" 副本":row.name):"")
    choose(action==="copy"?"全部内容":"single")
    show({action,row})
  }
  async function submit(){
    if(!dialog || busy)return
    const {action,row}=dialog
    if(["create","copy","rename"].includes(action)&&!name.trim()){
      setError("跑分表名称不能为空。")
      return
    }
    const path=row?"/"+row.id+(action==="copy"||action==="restore"?"/"+action:""):""
    const method=action==="rename"?"PATCH":action==="trash"?"DELETE":"POST"
    const fields=action==="create"?{name:name.trim(),mode:choice}:action==="rename"?{name:name.trim(),action}:
      action==="copy"?{name:name.trim(),structure:choice==="仅结构与规则"}:{}
    const body={...fields,revision:row?.revision}
    const payload=JSON.stringify([path,method,body])
    if(request.current.payload!==payload)request.current={payload,requestId:uid()}
    setBusy(true)
    setError("")
    try{
      const result=await cards.write(path,method,{...body,requestId:request.current.requestId})
      const open=action==="create"||action==="copy"
      if(!open)update(await cards.list())
      show(undefined)
      if(open){navigating.current=true;go(result.id)}
    }catch(e){
      if(isConflict(e)){
        setStale(true)
        try{
          update(await cards.list())
          setError("跑分表已在其他窗口修改，列表已刷新。请关闭后核对，再重新操作。")
        }catch(refreshError){
          if(denied(refreshError))void session.refreshAccount()
          setError("版本冲突，刷新列表失败。请重新加载页面后核对。")
        }
      }else{
        if(denied(e))void session.refreshAccount()
        setError(message(e))
      }
    }finally{setBusy(false)}
  }
  const removingExample=dialog?.action==="trash"&&dialog.row?.example
  const rows=items.filter(r=>r.deleted===trash && (mode==="all"||r.mode===mode) && r.name.toLowerCase().includes(query.trim().toLowerCase()))
  if(order==="名称排序")rows.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"))
  const count=items.filter(r=>r.deleted).length
  const actions=(r:Meta)=>trash?<Button size="sm" variant="outline" onClick={()=>start("restore",r)}>恢复</Button>:
    <div className="flex items-center gap-1">
      <Button size="sm" variant="link" onClick={()=>go(r.id)}>打开</Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button aria-label={r.name+"的操作"} size="sm" variant="ghost"><Ellipsis/></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">{(["rename","copy","trash"] as const).map(action=>
          <DropdownMenuItem key={action} onSelect={()=>start(action,r)}>{titles[action]}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>
    </div>
  const columns:DataColumn<Meta>[]=[
    {id:"name",title:"跑分表名称",cell:r=><span className="flex max-w-xs items-center gap-2 font-medium"><FileSpreadsheet className="size-5 shrink-0 text-primary"/><span className="truncate" title={r.name}>{r.name}</span></span>},
    {id:"mode",title:"模式",cell:r=><span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">{modes[r.mode]}</span>},
    {id:"vendors",title:"厂家数",cell:r=>r.vendors+" 家"},
    {id:"metrics",title:"指标数",cell:r=>r.metrics+" 项"},
    {id:"updated",title:"最近更新",cell:r=>dateLabel(r.updated)},
    {id:"actions",title:"操作",cell:actions}
  ]
  return <>
    <PageHeader title="竞品跑分表" icon={<ChartColumn/>} actions={<div className="flex flex-wrap gap-2">
      <Button variant="outline" className="bg-card" disabled={opening||busy} onClick={()=>void openExample()}>
        <BookOpen/>{opening?"处理中…":example?"打开示例项目":"导入示例项目"}
      </Button>
      <Button variant="outline" className="bg-card" disabled={opening} onClick={()=>{warn(false);upload(true)}}><Upload/>导入跑分表</Button>
      <Button className={styles.primary} disabled={opening} onClick={()=>start("create")}><Plus/>新建跑分表</Button>
    </div>}/>
    {exampleError&&!dialog&&<div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      {exampleError}<Button variant="outline" disabled={opening} onClick={()=>void openExample()}>重试</Button>
    </div>}
    {example&&<div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-card px-4 py-2">
      <Button variant="link" className="min-w-0 max-w-full px-0" onClick={()=>go(example.id)}><span className="truncate">{example.name}</span></Button>
      <span className="text-xs text-muted-foreground">个人副本 · 不计入我的跑分表</span>
      <div className="ml-auto flex flex-wrap gap-1">
        <Button size="sm" variant="outline" onClick={()=>start("copy",example)}>复制为正式跑分表</Button>
        <Button size="sm" variant="ghost" onClick={()=>start("trash",example)}>删除示例</Button>
      </div>
    </div>}
    <section className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <Tabs value={trash?"trash":"mine"} onValueChange={v=>setTrash(v==="trash")}><TabsList className="border-0 px-1">
          <TabsTrigger value="mine">我的跑分表 {items.length-count}</TabsTrigger>
          <TabsTrigger value="trash">回收站 {count}</TabsTrigger>
        </TabsList></Tabs>
        <div className="flex min-w-0 flex-wrap gap-2">
          <Input className="sm:w-56" aria-label="搜索跑分表名称" placeholder="搜索跑分表名称" value={query} onChange={e=>setQuery(e.target.value)}/>
          <Select label="模式筛选" value={mode} onValueChange={setMode} options={[{value:"all",label:"全部模式"},...modeOptions]}/>
          <Select label="排序" value={order} onValueChange={setOrder} options={options(["最近更新","名称排序"])}/>
        </div>
      </div>
      <DataTable label="跑分表库" rows={rows} columns={columns} rowId={r=>r.id} selectable={false} showColumnControl={false}
        minWidth={720} filterKey={[trash,mode,order,query].join("/")} variant="library"
        empty={query||mode!=="all"?"没有匹配的跑分表":trash?"回收站为空":"点击「新建跑分表」，开始第一次对比。"}
        renderCompactRow={r=><div className="flex items-center justify-between gap-2 border-b p-3 text-sm">
          <div className="min-w-0"><div className="truncate font-medium">{r.name}</div><p className="text-muted-foreground">{modes[r.mode]} · {r.vendors} 家 · {r.metrics} 项</p></div>{actions(r)}</div>}/>
    </section>
    {importing&&<ImportForm close={()=>upload(false)} warning={leaving} refresh={session.refreshAccount} done={id=>{navigating.current=true;go(id)}}/>}
    {dialog&&<Form title={removingExample?"删除个人示例？":titles[dialog.action]} submit={removingExample?"删除":"确定"} busy={busy} readOnly={stale} error={!stale&&leaving?"请先提交或取消当前操作。":error} cancel={()=>{show(undefined);setError("")}} confirm={()=>void submit()}>
      {removingExample?<p>删除后无法恢复此示例的修改。已复制的正式跑分表不受影响。</p>:
        ["trash","restore"].includes(dialog.action)?<p className="break-all">{dialog.action==="trash"?"移入回收站后可以恢复":"恢复到我的跑分表"}，确认操作「{dialog.row?.name}」？</p>:
        <label className="grid gap-2">跑分表名称<Input autoFocus value={name} required maxLength={120} onChange={e=>setName(e.target.value)}/></label>}
      {dialog.action==="create"&&<Select label="跑分模式" value={choice} options={modeOptions} onValueChange={choose}/>}
      {dialog.action==="copy"&&<Select label="复制范围" value={choice} options={options(["全部内容","仅结构与规则"])} onValueChange={choose}/>}
    </Form>}
  </>
}
