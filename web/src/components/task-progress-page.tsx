import {PageHeader,PageToolbar} from '@capability-ui/page-header'
import {PageSearch} from '@capability-ui/page-search'
import {ListChecks as PlanningHomeIcon} from 'lucide-react'
import {useState,useEffect,useCallback,useRef} from 'react'
import {KanbanSquare,Table2,RefreshCw,Plus,CalendarDays,MoreHorizontal,Pause,Play,X} from 'lucide-react'
import {Button} from '@capability-ui/button'
import {BusyLabel,LoadingIndicator} from '@capability-ui/loading-indicator'
import {actionToast} from '@capability-ui/action-toast'
import './task-progress-page.css'
import {Checkbox} from '@capability-ui/checkbox'
import {Input} from '@capability-ui/input'
import {Badge} from '@capability-ui/badge'
import {StatusBadge} from '@capability-ui/status-badge'
import {Select} from '@capability-ui/select'
import {FacetedFilter} from '@capability-ui/faceted-filter'
import {SegmentedControl} from '@capability-ui/segmented-control'
import {Tooltip,TooltipTrigger,TooltipContent} from '@capability-ui/tooltip'
import {TaskCard} from '@capability-ui/task-card'
import {TaskBoard,TaskColumn,SortableTask} from '@capability-ui/task-board'
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from '@capability-ui/dropdown-menu'
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from '@capability-ui/dialog'
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription,SheetClose} from '@capability-ui/sheet'
import {DataTable,type DataColumn} from '@capability-table/data-table'
import {platformApi} from '@/lib/platform-api'
import {REVIEW_API,reviewPost,type Review} from '@/lib/reviews'
import {WorkflowActions} from './workflow-actions'
import {DossierOutput} from './dossier/dossier-tools'
import {DossierTaskDialog} from './dossier/dossier-task-dialog'
import {type NamedTask} from '@/lib/dossier-api'
import type {PlatformAccount} from '@/lib/platform-api'
import {PLANNING_CENTER_API,type PcMeta,type PcStylePack} from '@/lib/planning-center'
import {progressStage,progressGroup,taskDate,taskOutcome,dateText,pausedDays,type ProgressRow,type ProgressDetail,type Publication} from '@/lib/task-progress'
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@capability-ui/tabs'
import {StagePath} from '@capability-ui/stage-path'
import {TaskHistory} from './task-history'
import {StagePlan} from './stage-plan'
import {ResearchOutput} from './research-output'
import {PlanningOutput} from './planning-output'
import {ArtifactContent} from './task-artifacts'
const groups=[
 {value:'research',label:'调研任务'}, {value:'planning',label:'企划任务'},
 {value:'internal',label:'内部评审'}, {value:'final',label:'最终评审'}, {value:'done',label:'已完成'},
]

function ProgressCard({row,owner,actions,onOpen}:Readonly<{
 row:ProgressRow;owner:string;actions:React.ReactNode;onOpen:()=>void
}>){
 const stage=progressGroup(row)
 const reviewing=stage==='internal'||stage==='final'
 const done=stage==='done'
 const planned=!done&&row.due
 const date=planned||taskDate(row)
 const label=done?'完成':planned?'计划':reviewing?'提交':'更新'
 const alert=planned&&(row.timing==='overdue'||row.timing==='soon')
 const detail=done?taskOutcome(row):reviewing?`等待评审 ${row.waitDays??row.days} 天`:
  stage==='planning'?(row.subject.engine==='planning_center'?`企划中 · ${row.planningCenter?.enabledCount??0} 页`:`${row.ready??0}/12 维`):'调研中'
 return <TaskCard className="progress-card" title={row.name} code={row.subject.version}
  onOpen={onOpen} actions={actions}
  middle={<div className="flex min-w-0 items-center gap-1 text-xs">
   <span className="shrink-0">{row.subject.kind==='research'?'调研':'企划'} · {row.type==='single'?'单品':'系统'}</span>
   <span className="ml-auto truncate" title={owner} aria-label={'负责人：'+owner}>{owner}</span>
  </div>}
  meta={<time dateTime={date} title={label+'日期 '+dateText(date)} className="inline-flex items-center gap-1 tabular-nums">
   <CalendarDays className="size-3"/>{label} {dateText(date).slice(5)}
  </time>}
  footer={alert?<StatusBadge compact domain="timing" value={row.timing} title={detail}/>:
   <StatusBadge compact domain="task-stage" value={stage}>{detail}</StatusBadge>}/>
}

export function TaskProgressPage({account}:{account:PlatformAccount}){
 const [renaming,rename]=useState<NamedTask>()
 const [rows,setRows]=useState<ProgressRow[]>([]),[owner,setOwner]=useState(''),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [readError,setReadError]=useState('')
 const [view,setView]=useState('board'),[query,setQuery]=useState(''),[kind,setKind]=useState<string[]>([]),[product,setProduct]=useState<string[]>([]),[paused,setPaused]=useState(false),[detail,setDetail]=useState<ProgressDetail|null>(null),[detailLoading,setDetailLoading]=useState(false)
 const [create,setCreate]=useState(''),[name,setName]=useState(''),[productType,setProductType]=useState('single'),[pcPresets,setPcPresets]=useState<PcMeta['presets']>([]),[pcPacks,setPcPacks]=useState<PcStylePack[]>([]),[pcTemplateId,setPcTemplateId]=useState('system-v4'),[pcThemePackId,setPcThemePackId]=useState('builtin-tech-blue'),[pcLink,setPcLink]=useState('none'),[pcMetaLoading,setPcMetaLoading]=useState(false),[manage,setManage]=useState<{row:ProgressRow;action:string}|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false)
 const [publications,setPublications]=useState<Publication[]>([]),[historic,setHistoric]=useState<{version:string;title?:string;live?:boolean;content:Review['snapshot']}|null>(null),[link,setLink]=useState('none'),[artifact,setArtifact]=useState('document')
 const [detailTab,setDetailTab]=useState('current')
 const [pauseDates,setPauseDates]=useState<Record<string,{at:string|null;failed?:boolean}>>({}),[pauseNow,setPauseNow]=useState(()=>Date.now())
 const [pendingReview,setPendingReview]=useState<Review|null>(null),[reviewError,setReviewError]=useState('')
 const versionsRef=useRef<HTMLDetailsElement>(null),reviewsRef=useRef<HTMLDetailsElement>(null)
 const sequence=useRef(0),operation=useRef(false)
 const refresh=useCallback(async()=>{try{const r=await platformApi<{items:ProgressRow[];ownerName:string}>(REVIEW_API+'/progress',{headers:{'X-Account-Id':account.id}});setRows(r.items);setOwner(r.ownerName);setReadError('')}catch(e){setRows([]);setOwner('');setReadError((e as Error).message)}finally{setLoading(false)}},[account.id])
 const open=useCallback(async(id:string)=>{const ticket=++sequence.current;setDetailTab('current');setDetailLoading(true);setDetail(null);setPendingReview(null);setReviewError('');try{const r=await platformApi<ProgressDetail>(REVIEW_API+'/progress/'+id,{headers:{'X-Account-Id':account.id}});if(ticket===sequence.current){setDetail(r);setLink(r.task?.link||'none');setArtifact(r.task?.artifact||'document');setError('');if(r.pending)void platformApi<Review>(REVIEW_API+'/'+r.pending).then(v=>{if(ticket===sequence.current)setPendingReview(v)}).catch(e=>{if(ticket===sequence.current)setReviewError(e.message)})}}catch(e){if(ticket===sequence.current)setError((e as Error).message)}finally{if(ticket===sequence.current)setDetailLoading(false)}},[account.id])
 const start=useCallback((k:string,presetLink='none')=>{
  setName('');setProductType('single');setCreate(k);setError('')
if(k==='planning'){
   setPcLink(presetLink||'none');setPcMetaLoading(true)
   void Promise.all([
    platformApi<PcMeta>(`${PLANNING_CENTER_API}/meta`),
    platformApi<{items:PcStylePack[]}>(`${PLANNING_CENTER_API}/packs`),
    platformApi<{items:Publication[]}>(`${REVIEW_API}/publications`),
   ]).then(([m,pk,pubs])=>{
    setPcPresets(m.presets||[])
    const def=m.presets?.find(i=>i.isDefault)
    setPcTemplateId(def?def.id:m.presets?.[0]?.id||'blank')
    const active=(pk.items||[]).filter(p=>p.status==='active')
    setPcPacks(active)
    setPcThemePackId(active.find(p=>p.id==='builtin-tech-blue')?.id||active[0]?.id||'builtin-tech-blue')
    setPublications(pubs.items||[])
   }).catch(e=>{setError((e as Error).message)}).finally(()=>setPcMetaLoading(false))
  }
 },[])
 useEffect(()=>{queueMicrotask(()=>void refresh());const follow=()=>{
  const qIndex=location.hash.indexOf('?')
  const hashPath=qIndex>=0?location.hash.slice(0,qIndex):location.hash
  const params=new URLSearchParams(qIndex>=0?location.hash.slice(qIndex+1):'')
  const id=hashPath.match(/^#planning\/(?:progress|tasks)\/([a-f0-9]+)$/)?.[1]
  if(id)void open(id);else{sequence.current++;setDetail(null);setDetailLoading(false)}
  const reqCreate=params.get('create')
  if(reqCreate==='planning'||reqCreate==='research'){
   const reqLink=params.get('link')||'none'
   start(reqCreate,reqLink)
   history.replaceState(null,'',id?`#planning/tasks/${id}`:'#planning/tasks')
  }
 };follow();window.addEventListener('hashchange',follow);return()=>window.removeEventListener('hashchange',follow)},[refresh,open,start])
 useEffect(()=>{if(!detail?.unified)return;void platformApi<{items:Publication[]}>(REVIEW_API+'/publications').then(r=>setPublications(r.items)).catch(e=>setError(e.message))},[detail?.id,detail?.unified])
 useEffect(()=>{
  if(!paused)return
  let canceled=false
  const timer=setInterval(()=>setPauseNow(Date.now()),60000)
  // Reuse the authenticated history endpoint; only load dates while this list is open.
  void Promise.all(rows.filter(r=>r.unified&&r.subject.archived).map(async row=>{
   try{
    const r=await platformApi<ProgressDetail>(REVIEW_API+'/progress/'+row.id,{headers:{'X-Account-Id':account.id}})
    const event=r.events.filter(e=>e.project===r.subject.project&&e.action==='pause'&&Number.isFinite(Date.parse(e.created))).sort((a,b)=>Date.parse(b.created)-Date.parse(a.created))[0]
    return [row.id,{at:event?.created||null}] as const
   }catch{return [row.id,{at:null,failed:true}] as const}
  })).then(result=>{if(!canceled){setPauseDates(Object.fromEntries(result));setPauseNow(Date.now())}})
  return ()=>{canceled=true;clearInterval(timer)}
 },[paused,rows,account.id])
 const run=async(fn:()=>Promise<unknown>)=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');try{await fn()}catch(e){setError((e as Error).message)}finally{operation.current=false;setBusy(false)}}
 const visible=rows.filter(r=>!r.subject.archived&&r.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())&&(!kind.length||kind.includes(r.subject.kind))&&(!product.length||product.includes(r.type)))
 const show=(r:ProgressRow)=>{setPaused(false);location.hash='planning/tasks/'+r.id}
 const beginManage=(r:ProgressRow,action:string)=>{setManage({row:r,action});setReason('');setConfirmed(false);setError('')}
 const saveTask=async(body:Record<string,unknown>)=>{if(!detail)return;await reviewPost('/subjects/'+detail.subject.project+'/manage',{revision:detail.subject.revision,...body});await open(detail.id);await refresh()}
 const menu=(r:ProgressRow,inDetail=false)=><DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-5" aria-label={r.name+'操作'}><MoreHorizontal className="size-4"/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
  {r.subject.engine==='dossier'&&r.nameRevision&&<DropdownMenuItem onSelect={()=>rename({id:r.id,name:r.name,nameRevision:r.nameRevision!})}>修改调研名称</DropdownMenuItem>}
  {!inDetail&&<DropdownMenuItem onSelect={()=>show(r)}>查看详情</DropdownMenuItem>}{inDetail&&r.unified&&!r.subject.archived&&r.subject.state==='internal'&&pendingReview?.status==='pending'&&<DropdownMenuItem disabled={busy} onSelect={()=>beginManage(r,'withdraw')}>撤回内部评审</DropdownMenuItem>}{r.unified?<>{progressGroup(r)==='done'?<DropdownMenuItem disabled={r.request} onSelect={()=>beginManage(r,'reopen_request')}>{r.request?'重新开启待审核':'申请重新开启'}</DropdownMenuItem>:<DropdownMenuItem onSelect={()=>beginManage(r,r.subject.archived?'resume':'pause')}>{r.subject.archived?'恢复任务':'暂停任务'}</DropdownMenuItem>}<DropdownMenuItem disabled={r.published} onSelect={()=>beginManage(r,'delete')}>{r.published?'曾发布成果，禁止删除':'移入回收站'}</DropdownMenuItem></>:<DropdownMenuItem disabled>历史流程，按原协议保留</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>
 const columns:DataColumn<ProgressRow>[]=[{id:'name',title:'任务标题',hideable:false,value:r=>r.name,cell:r=><Button variant="link" className="capability-record-name max-w-64 h-auto! whitespace-normal! px-0" onClick={()=>show(r)}>{r.name}</Button>},{id:'kind',title:'业务类型',cell:r=>r.subject.kind==='research'?'调研':'企划'},{id:'product',title:'产品类型',cell:r=>r.type==='single'?'单品':'系统'},{id:'version',title:'版本',className:'capability-record-version',cell:r=>r.subject.version},{id:'stage',title:'当前阶段',value:progressStage,cell:r=><StatusBadge domain={r.subject.archived?'task':'task-stage'} value={r.subject.archived?'paused':progressGroup(r)}/>},{id:'owner',title:'负责人',cell:()=>owner},{id:'date',title:'更新／提交／完成日期',className:'capability-record-date',value:taskDate,cell:r=>dateText(taskDate(r))},{id:'actions',title:'操作',cell:menu}]
 const move=useCallback((id:string,target:string)=>{if(operation.current)return;const from=visible.find(r=>r.id===id),to=visible.find(r=>r.id===target);if(!from||!to||progressGroup(from)!==progressGroup(to))return;const column=progressGroup(from),shown=visible.filter(r=>progressGroup(r)===column).map(r=>r.id),startAt=shown.indexOf(id),endAt=shown.indexOf(target);shown.splice(startAt,1);shown.splice(endAt,0,id);const full=rows.filter(r=>!r.subject.archived&&progressGroup(r)===column),byId=new Map(rows.map(r=>[r.id,r]));let slot=0;setRows(rows.map(r=>shown.includes(r.id)?byId.get(shown[slot++])!:r));void run(async()=>{try{const r=await reviewPost<{items:ProgressRow[]}>('/progress/order',{column,ids:shown,expected:full.map(r=>r.id+':'+r.placement)});setRows(r.items)}catch(e){setRows(rows);throw e}})},[rows,visible])
 const closeDetail=()=>{sequence.current++;setDetail(null);setDetailLoading(false);location.hash='planning/tasks'}
 const enterContent=(r:ProgressRow)=>{if(r.subject.kind==='research')location.hash=`planning/research/${r.subject.project}?from=tasks`;else if(r.subject.engine==='planning_center')location.hash=`planning/center/${r.subject.project}`;else location.hash='planning/center'}
 const revealHistory=(kind:'versions'|'reviews')=>{setDetailTab('history');requestAnimationFrame(()=>{const el=(kind==='versions'?versionsRef:reviewsRef).current;if(el){el.open=true;el.scrollIntoView({block:'nearest'});el.querySelector('summary')?.focus()}})}
 const group=detail?progressGroup(detail):'research'
 const business=detail?.subject.kind==='planning'?'企划':'调研'
 const legacyResearch=detail?.subject.kind==='research'&&detail.subject.engine!=='dossier'
 const isPcTask=detail?.subject.engine==='planning_center'
 const pathIndex=group==='done'?3:group==='final'?2:group==='internal'?1:0
 const nextStep=detail?.subject.archived?'任务已暂停，恢复后继续当前阶段。':detail?.request?'重新开启申请待审核，当前成果保持只读。':group==='done'?'正式成果已发布，可查看成果或回顾评审过程。':group==='internal'?'下一步：查看材料并完成内部评审纪要。':group==='final'?'下一步：核对指定成果，完成最终评审纪要。':group==='planning'?(isPcTask?'下一步：在企划中心编排页面与版式，完成后发起内部评审。':'旧十二维企划模块已下线，历史记录保持只读；新企划请前往「企划任务」新建。'):legacyResearch?'旧调研工作台已停用，保留任务记录。':'进入调研工作台，添加章节、整理调研资料与结论。'
 const outputName=(art:string|null|undefined,files:ProgressDetail['files'],kind:string,pc:boolean)=>{
  if(!art)return '尚未指定，需处理'
  if(art==='document')return kind==='research'?'平台调研':pc?'平台企划稿':'平台文档'
  const id=art.startsWith('export:')?art.slice('export:'.length):art
  return files.find(f=>f.id===id)?.filename||'外部终版文件'
 }
 const previewArtifact=()=>{
  if(!detail)return
  const art=detail.task?.artifact
  if(art&&art!=='document'&&detail.subject.engine!=='dossier'){
   if(isPcTask&&art.startsWith('export:')){
    window.open(`${PLANNING_CENTER_API}/projects/${detail.subject.project}/exports/${art.slice('export:'.length)}/download?inline=1`,'_blank','noopener')
    return
   }
   window.open('/platform/v2/research/files/'+art,'_blank','noopener')
   return
  }
  if(pendingReview)setHistoric({version:detail.subject.version,title:'指定最终成果 · 只读查看',live:pendingReview.liveMaterial,content:pendingReview.snapshot})
  else if(detail.pending)location.hash='planning/reviews/'+detail.pending
 }
 const current=rows.filter(r=>!r.subject.archived),openCount=current.filter(r=>progressGroup(r)!=='done').length,overdue=current.filter(r=>r.timing==='overdue').length
 return <section className="capability-page progress-page" aria-label="任务进度工作区"><PageHeader icon={<PlanningHomeIcon/>} title="任务进度" description={loading?'正在读取任务…':readError?'任务进度暂不可用':`${openCount} 项进行中 · ${overdue} 项逾期`} actions={<><SegmentedControl label="进度视图" value={view} onChange={setView} options={[{value:'board',label:'看板',icon:KanbanSquare},{value:'table',label:'列表',icon:Table2}]}/><Button variant="outline" disabled={loading||!!readError} onClick={()=>{setPauseDates({});setPaused(true)}}><Pause/>暂停任务{!loading&&!readError&&`（${rows.filter(r=>r.unified&&r.subject.archived).length}）`}</Button><Tooltip><TooltipTrigger asChild><Button variant="outline" aria-label="刷新" disabled={busy||loading} onClick={()=>void run(refresh)}><RefreshCw className={busy?'animate-spin':''}/>刷新</Button></TooltipTrigger><TooltipContent>刷新任务</TooltipContent></Tooltip>{view==='table'&&!loading&&!readError&&<><Button variant="outline" onClick={()=>start('research')}><Plus/>新建调研</Button><Button onClick={()=>start('planning')}><Plus/>新建企划</Button></>}</>}/>
 {readError?<div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{readError}<Button variant="outline" disabled={busy} onClick={()=>void run(refresh)}>重试</Button></div>:<PageToolbar label="任务筛选"><PageSearch aria-label="搜索任务" placeholder="搜索任务标题…" value={query} onChange={e=>setQuery(e.target.value)}/><FacetedFilter size="default" title="业务类型" options={[{value:'research',label:'调研',count:current.filter(r=>r.subject.kind==='research').length},{value:'planning',label:'企划',count:current.filter(r=>r.subject.kind==='planning').length}]} value={kind} onChange={setKind}/><FacetedFilter size="default" title="产品类型" options={[{value:'single',label:'单品',count:current.filter(r=>r.type==='single').length},{value:'system',label:'系统',count:current.filter(r=>r.type==='system').length}]} value={product} onChange={setProduct}/>{!!(query||kind.length||product.length)&&<Button variant="ghost" size="sm" onClick={()=>{setQuery('');setKind([]);setProduct([])}}><X/>清除筛选</Button>}</PageToolbar>}
 {error&&!create&&!manage&&!detail&&<p role="alert" className="text-destructive">{error}</p>}{readError?null:loading?<TaskBoard loading/>:view==='table'?<DataTable variant="library" selectable={false} rows={visible} columns={columns} rowId={r=>r.id} rowLabel={r=>r.name} label="任务进度列表" filterKey={JSON.stringify([query,kind,product])} empty="没有符合条件的任务。"/>:<TaskBoard>{groups.map(g=>{const members=visible.filter(r=>progressGroup(r)===g.value);return <TaskColumn key={g.value} title={g.label} count={members.length} action={g.value==='research'||g.value==='planning'?<Button variant="ghost" size="icon-xs" aria-label={g.value==='research'?'新建调研任务':'新建企划任务'} onClick={()=>start(g.value)}><Plus className="size-4"/></Button>:undefined}>{members.map(r=><SortableTask key={r.id} id={r.id} column={g.value} label={r.name} disabled={busy} onMove={move}><ProgressCard row={r} owner={owner} onOpen={()=>show(r)} actions={menu(r)}/></SortableTask>)}</TaskColumn>})}</TaskBoard>}
 <Sheet open={!!detail||detailLoading} onOpenChange={v=>{if(!v)closeDetail()}}><SheetContent showCloseButton={false} className="w-full! max-w-none! gap-0 overflow-y-auto sm:max-w-2xl!">
  <SheetHeader className="shrink-0 gap-4 border-b px-6 pb-5 pt-4 text-left">
   <div className="flex items-center justify-between gap-3"><span className="text-xs font-medium text-muted-foreground">{detail?groups.find(g=>g.value===progressGroup(detail))?.label:'任务详情'}</span><div className="flex items-center gap-1">{detail&&menu(detail,true)}<SheetClose asChild><Button variant="ghost" size="icon-sm" aria-label="关闭任务详情"><X className="size-4"/></Button></SheetClose></div></div>
   <SheetTitle aria-label={detail?`${detail.name} ${detail.subject.version}`:'任务详情'} className="break-words text-2xl font-semibold leading-snug wrap-anywhere">{detail?.name||'任务详情'}{detail&&<> <Badge aria-label={'当前版本 '+detail.subject.version} className="ml-1 inline-flex whitespace-nowrap border-transparent bg-primary align-middle px-2.5 py-1 text-base leading-6 font-semibold text-primary-foreground tabular-nums">{detail.subject.version}</Badge></>}</SheetTitle>
   <SheetDescription className="sr-only">任务摘要、当前业务与历史记录</SheetDescription>
   {detail&&<div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground"><StatusBadge domain="task" value={detail.subject.archived?'paused':detail.request?'reopen':progressGroup(detail)==='done'?'readonly':['internal','final'].includes(progressGroup(detail))?'review':'active'}/><span>{detail.subject.kind==='research'?'调研':'企划'}</span><span aria-hidden>·</span><span>{detail.type==='single'?'单品':'系统'}</span></div>}
    {detail&&<div className="flex flex-wrap items-center justify-between gap-4 text-sm"><div className="flex items-center gap-2"><span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-xs text-primary" aria-hidden>{Array.from(owner).slice(0,2).join('')}</span><div><span className="mr-2 text-muted-foreground">负责人</span>{owner}</div></div><div className="flex items-center gap-2"><span className="text-muted-foreground">{progressGroup(detail)==='done'?'完成时间':['internal','final'].includes(progressGroup(detail))?'提交评审':'最近更新'}</span><time dateTime={taskDate(detail)}>{dateText(taskDate(detail))}</time></div></div>}
   {detail&&<StagePath className="mt-2" steps={[business,'内部评审','最终评审','完成']} stages={['content','internal','final','done']} current={pathIndex}/>}
  </SheetHeader>
  {detailLoading?<div className="flex items-center justify-center p-10"><LoadingIndicator label="正在读取任务详情…"/></div>:detail&&<>
   {error&&<p role="alert" className="px-6 pt-4 text-sm text-destructive">{error}</p>}
   <Tabs value={detailTab} onValueChange={setDetailTab}>
    <TabsList aria-label="任务信息"><TabsTrigger value="current">当前任务</TabsTrigger><TabsTrigger value="history">历史记录</TabsTrigger></TabsList>
    <TabsContent value="current" className="grid min-w-0 gap-5 px-6 py-6">
     <section aria-label="当前进展" className="grid gap-2"><h3 className="text-base font-semibold">{group==='done'?'完成结果':group==='internal'?'等待内部评审':group==='final'?'等待最终评审':group==='planning'?'完善企划内容':'整理调研内容'}</h3><p className="text-sm leading-relaxed text-muted-foreground">{!detail.unified&&group==='done'?'历史流程已结束，可查看原评审材料与纪要。':nextStep}</p></section>

    {!detail.unified&&<p className="text-xs text-muted-foreground">历史流程，按原协议保留。</p>}

    {['research','planning'].includes(progressGroup(detail))&&detail.subject.last_rejection&&detail.latest?.minutes.outcome==='fail'&&detail.latest.minutes.remediation&&<section aria-label="修改意见" className="grid gap-2 rounded-r-md border-l-2 progress-remediation p-3"><h3 className="text-sm font-medium">最近评审修改意见</h3><p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{detail.latest.minutes.remediation}</p></section>}
    {progressGroup(detail)==='planning'&&<section aria-label="企划进展" className="grid gap-3 rounded-xl border border-border bg-card p-4 text-sm">{isPcTask&&detail.planningCenter?<><div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-muted-foreground">目录模版</span><span className="font-medium text-foreground">{detail.planningCenter.templateName} · {detail.planningCenter.enabledCount}/{detail.planningCenter.totalCount} 页</span></div><div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-2.5"><span className="text-muted-foreground">企划输出</span><span className="font-medium text-foreground">{outputName(detail.task?.artifact,detail.files,'planning',true)}</span></div></>:detail.ready!==null&&<div><div className="mb-2 flex justify-between text-sm"><span className="font-medium">企划维度</span><span className="text-muted-foreground">{detail.ready}/12 维已完成</span></div><progress aria-label="企划维度完成情况" max={12} value={detail.ready} className="h-1.5 w-full overflow-hidden rounded-full accent-primary"/></div>}{detail.task?.link&&<div className={`flex flex-wrap items-baseline justify-between gap-2 text-sm ${isPcTask?'border-t border-border pt-2.5':''}`}><span className="text-muted-foreground">已关联正式调研成果</span><Button variant="link" size="content" className="min-w-0 break-words text-left" onClick={()=>{location.hash='planning/outputs/'+detail.task?.link}}>{publications.find(p=>p.id===detail.task?.link)?`${publications.find(p=>p.id===detail.task?.link)!.name} · V${publications.find(p=>p.id===detail.task?.link)!.major}.${publications.find(p=>p.id===detail.task?.link)!.minor}`:'查看关联成果'}</Button></div>}</section>}
    {['internal','final'].includes(progressGroup(detail))&&<section aria-label="当前评审" className="grid gap-3"><h3 className="text-sm font-medium">当前评审</h3><dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm"><div><dt className="mb-1 text-xs text-muted-foreground">等待时间</dt><dd>等待评审 {detail.waitDays??detail.days} 天{!!detail.subject.archived&&' · 已暂停计时'}</dd></div><div><dt className="mb-1 text-xs text-muted-foreground">会议纪要</dt><dd>{reviewError?'状态读取失败':pendingReview?(pendingReview.minutes?'已确认':Object.values(pendingReview.draft||{}).some(Boolean)?'草稿已保存':'待填写'):detail.pending?'读取中…':'无待处理评审'}</dd></div><div><dt className="mb-1 text-xs text-muted-foreground">评审结论</dt><dd>{pendingReview?.minutes?(pendingReview.minutes.outcome==='pass'?'通过':'不通过'):detail.pending?'待确认':'暂无结论'}</dd></div></dl>{reviewError&&<p role="alert" className="text-xs text-destructive">{reviewError}</p>}{progressGroup(detail)==='final'&&<div className="flex flex-wrap gap-2 border-t pt-3 text-sm"><span className="text-muted-foreground">{detail.subject.kind==='research'?'调研输出':'企划输出'}</span><span>{!detail.unified?'查看当前评审材料':outputName(detail.task?.artifact,detail.files,detail.subject.kind,isPcTask)}</span></div>}</section>}
    {progressGroup(detail)==='done'&&<section aria-label="完成结果" className="grid gap-3"><h3 className="text-sm font-medium">{detail.latest?taskOutcome(detail):'已完成'}</h3>{detail.publications.length>0?<div className="flex flex-wrap items-baseline justify-between gap-2 text-sm"><span className="text-muted-foreground">正式发布成果</span><span>{outputName(detail.publications[0].artifact,detail.files,detail.subject.kind,isPcTask)}</span></div>:<p className="text-sm text-muted-foreground">历史流程未生成独立正式成果，可查看原评审材料。</p>}</section>}

   <div aria-label="任务操作" className="flex flex-wrap items-center gap-2">
    {detail.subject.engine==='dossier'&&group!=='research'&&<Button variant="outline" onClick={()=>enterContent(detail)}>进入调研</Button>}
    {['research','planning'].includes(group)?<><Button disabled={legacyResearch} onClick={()=>enterContent(detail)}>{legacyResearch?'旧调研工作台已停用':detail.subject.kind==='research'?'进入调研':isPcTask?'进入企划工作台':'前往企划中心'}</Button><Button variant="outline" disabled={!detail.versions.length} title={!detail.versions.length?'尚无已固化的历史版本':undefined} onClick={()=>revealHistory('versions')}>查看版本历史</Button></>:['internal','final'].includes(group)?<><Button disabled={!detail.pending} onClick={()=>{location.hash='planning/reviews/'+detail.pending}}>进入{group==='internal'?'内部':'最终'}评审</Button><Button variant="outline" disabled={group==='final'?!!detail.unified&&!detail.task?.artifact:!pendingReview} onClick={()=>{if(group==='internal'&&pendingReview)setHistoric({version:detail.subject.version,title:'评审材料 · 只读查看',live:pendingReview.liveMaterial,content:pendingReview.snapshot});else previewArtifact()}}>{group==='internal'?'预览评审材料':'查看指定最终成果'}</Button></>:<><Button disabled={!detail.publications.length} onClick={()=>{location.hash='planning/outputs/'+detail.publications[0].id}}>查看正式成果</Button>{detail.subject.kind==='research'&&detail.publications.length>0&&<Button variant="outline" onClick={()=>{closeDetail();start('planning',detail.publications[0].id)}}>去新建关联企划</Button>}<Button variant="outline" disabled={!detail.reviews.length} onClick={()=>revealHistory('reviews')}>查看评审历史</Button></>}

   </div>
    {(progressGroup(detail)!=='done'||detail.due)&&<details className="group border-t pt-4"><summary className="cursor-pointer text-sm font-medium">更多设置</summary><div className="grid gap-5 pt-4"><StagePlan accountId={account.id} row={detail} onSaved={async()=>{await open(detail.id);await refresh()}}/>
 {detail.subject.engine==='dossier'&&group==='research'&&!detail.subject.archived&&
   <WorkflowActions compact workflow={detail.subject} projectRevision={detail.projectRevision} pid={detail.id} owner={account.id} onChanged={refresh}/>}
 {detail.subject.engine==='dossier'&&!detail.subject.archived&&group!=='done'&&<DossierOutput subject={detail.subject} owner={account.id} artifact={detail.task?.artifact} onChanged={()=>void open(detail.id)}/>}
 {detail.subject.engine!=='dossier'&&detail.unified&&!detail.subject.archived&&!['done'].includes(progressGroup(detail))&&<section className="grid gap-3">{detail.subject.kind==='research'?<ResearchOutput key={detail.id+':'+detail.subject.revision} pid={detail.subject.project} onChanged={()=>void open(detail.id)}/>:isPcTask?<PlanningOutput key={detail.id+':'+detail.subject.revision} pid={detail.subject.project} onChanged={()=>void open(detail.id)}/>:<><h3 className="font-semibold">最终成果</h3><p className="text-sm text-muted-foreground">进入最终评审前指定一份成果，最终通过后正式发布。</p><Select label="唯一最终成果" value={artifact} onValueChange={setArtifact} options={[{value:'document',label:'当前平台文档'},...detail.files.map(f=>({value:f.id,label:f.filename}))]}/><Button variant="outline" disabled={busy||!['content','internal'].includes(detail.subject.state)} onClick={()=>void run(()=>saveTask({action:'artifact',artifact}))}>{detail.task?.artifact?'更新指定成果':'指定最终成果'}</Button></>}{detail.subject.kind==='planning'&&<><h3 className="mt-3 font-semibold">关联正式调研成果（可选）</h3><Select label="关联调研成果" value={link} onValueChange={setLink} options={[{value:'none',label:'不关联'},...publications.filter(p=>p.kind==='research').map(p=>({value:p.id,label:`${p.name} · V${p.major}.${p.minor} · ${dateText(p.created)}`}))]}/><Button variant="outline" disabled={busy} onClick={()=>void run(()=>saveTask({action:'link',publication:link==='none'?null:link}))}>保存关联</Button></>}</section>}
    </div></details>}
    </TabsContent>
    <TabsContent value="history" forceMount className="min-w-0 px-6 py-6"><TaskHistory detail={detail} versionsRef={versionsRef} reviewsRef={reviewsRef} busy={busy} onVersion={(major,minor)=>void run(async()=>{const r=await platformApi<{content:Review['snapshot']}> (`${REVIEW_API}/progress/${detail.subject.project}/versions/${major}.${minor}`);setHistoric({version:`V${major}.${minor}`,content:r.content})})}/></TabsContent>
   </Tabs>
  </>}
 </SheetContent></Sheet>
 {renaming&&<DossierTaskDialog owner={account.id} task={renaming} close={()=>rename(undefined)} renamed={task=>{
   if(detail?.id===task.id)void open(task.id)
   void refresh()
 }}/>}
 {create==='research'&&<DossierTaskDialog owner={account.id} close={()=>setCreate('')} created={id=>{location.hash='planning/research/'+id+'?from=tasks&new=1'}}/>}
 <Dialog open={create==='planning'} onOpenChange={v=>{if(!busy&&!v)setCreate('')}}><DialogContent><DialogHeader><DialogTitle>新建企划任务</DialogTitle><DialogDescription>创建独立任务，初始版本 V1.0，负责人为当前用户；创建后任务标题锁定。</DialogDescription></DialogHeader><div className="grid gap-3"><label className="grid gap-1.5 text-sm">任务标题<Input aria-label="任务标题" maxLength={120} placeholder="例如：新一代智慧无纸化会议系统企划" value={name} onChange={e=>setName(e.target.value)}/></label><div className="grid gap-1.5 text-sm"><span>产品类型</span><Select label="产品类型" value={productType} onValueChange={setProductType} options={[{value:'single',label:'单品'},{value:'system',label:'系统'}]}/></div>{create==='planning'&&<><div className="grid gap-1.5 text-sm"><span>企划目录模版</span><Select label="企划目录模版" disabled={pcMetaLoading||busy} value={pcTemplateId||'blank'} onValueChange={setPcTemplateId} options={(pcPresets.length?pcPresets:[{id:'system-v4',name:'系统企划 V4.0（默认）',description:''},{id:'blank',name:'空白企划',description:''}]).map(p=>({value:p.id,label:p.name}))}/></div><div className="grid gap-1.5 text-sm"><span>初始配色主题</span><Select label="初始配色主题" disabled={pcMetaLoading||busy} value={pcThemePackId} onValueChange={setPcThemePackId} options={(pcPacks.length?pcPacks:[{id:'builtin-tech-blue',name:'内置 · 现代商务深蓝'}]).map(p=>({value:p.id,label:p.name}))}/></div><div className="grid gap-1.5 text-sm"><span>关联正式调研成果（可选）</span><Select label="关联正式调研成果" disabled={pcMetaLoading||busy} value={pcLink} onValueChange={setPcLink} options={[{value:'none',label:'暂不关联调研成果'},...publications.filter(p=>p.kind==='research').map(p=>({value:p.id,label:`${p.name} · V${p.major}.${p.minor} · ${dateText(p.created)}`}))]}/><span className="text-xs text-muted-foreground">仅可选已终审通过并发布至「产出管理」的调研成果版本，企划工作台将同步只读引用其内容。</span></div></>}</div>{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setCreate('')}>取消</Button><Button disabled={busy||!name.trim()||(create==='planning'&&pcMetaLoading)} onClick={()=>void run(async()=>{const payload={name,kind:create,type:productType,templateId:pcTemplateId||'blank',themePackId:pcThemePackId,link:pcLink==='none'?null:pcLink};const r=await reviewPost<{project:string}>('/tasks',payload);setCreate('');setQuery('');setKind([]);setProduct([]);await refresh();actionToast.success('企划任务已创建',name.trim());location.hash='planning/tasks/'+r.project})}><BusyLabel busy={busy} busyText="正在创建…">创建任务</BusyLabel></Button></DialogFooter></DialogContent></Dialog>
 <Dialog open={!!manage} onOpenChange={v=>{if(!busy&&!v)setManage(null)}}><DialogContent><DialogHeader><DialogTitle>{({withdraw:'撤回内部评审',pause:'暂停任务',resume:'恢复任务',delete:'移入回收站',reopen_request:'申请重新开启'} as Record<string,string>)[manage?.action||'']}</DialogTitle><DialogDescription>{manage?.row.name}</DialogDescription></DialogHeader>{manage?.action==='delete'?<><p>任务、全部业务版本、会议纪要及评审将整体移入回收站。管理员可在七天内恢复，到期自动彻底清理。</p><label className="flex gap-2"><Checkbox checked={confirmed} disabled={busy} onCheckedChange={v=>setConfirmed(v===true)}/>我确认移入回收站，七天后将自动彻底清理</label></>:manage?.action==='reopen_request'?<label>申请原因<Input maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)}/></label>:<p>{manage?.action==='withdraw'?'撤回当前内部评审，保留业务版本及已保存纪要，不推进阶段。':manage?.action==='pause'?'暂停期间任务只读，原阶段与版本保留。':'恢复到暂停前的阶段及版本。'}</p>}{error&&<p role="alert" className="text-destructive">{error}</p>}<DialogFooter><Button disabled={busy} variant="outline" onClick={()=>setManage(null)}>取消</Button><Button variant={manage?.action==='delete'?'destructive':'default'} disabled={busy||manage?.action==='delete'&&!confirmed||manage?.action==='reopen_request'&&!reason.trim()} onClick={()=>void run(async()=>{if(!manage)return;const actionTitle=({withdraw:'已撤回内部评审',pause:'任务已暂停',resume:'任务已恢复',delete:'已移入回收站',reopen_request:'已提交重启申请'} as Record<string,string>)[manage.action]||'操作已完成';if(manage.action==='withdraw'){if(!pendingReview)return;await reviewPost('/'+pendingReview.id,{action:'withdraw',revision:pendingReview.revision});setManage(null);await open(manage.row.id);await refresh();actionToast.success(actionTitle,manage.row.name);return}await reviewPost('/subjects/'+manage.row.subject.project+'/manage',{action:manage.action,revision:manage.row.subject.revision,reason,confirmation:confirmed?manage.row.subject.flow:undefined});setManage(null);if(detail?.id===manage.row.id)closeDetail();await refresh();actionToast.success(actionTitle,manage.row.name)})}><BusyLabel busy={busy} busyText="处理中…">确认</BusyLabel></Button></DialogFooter></DialogContent></Dialog>
 <Dialog open={paused&&!renaming} onOpenChange={setPaused}><DialogContent className="progress-paused overflow-y-auto sm:max-w-4xl!"><DialogHeader><DialogTitle>暂停任务</DialogTitle><DialogDescription>恢复后返回原阶段与原版本</DialogDescription></DialogHeader><DataTable variant="library" selectable={false} minWidth={720} rows={rows.filter(r=>r.unified&&r.subject.archived)} columns={[columns[0],{id:'version',title:'版本',className:'capability-record-version',cell:r=>r.subject.version},{id:'pausedAt',title:'暂停日期',value:r=>pauseDates[r.id]?.at||'',cell:r=>pauseDates[r.id]?.at?<time dateTime={pauseDates[r.id].at!}>{dateText(pauseDates[r.id].at!)}</time>:pauseDates[r.id]?.failed?'读取失败':pauseDates[r.id]?'暂无记录':'读取中…'},{id:'pausedDays',title:'暂停时长',value:r=>pauseDates[r.id]?.at?pausedDays(pauseDates[r.id].at!,pauseNow):-1,cell:r=>pauseDates[r.id]?.at?<StatusBadge domain="task" value="paused">已暂停 {pausedDays(pauseDates[r.id].at!,pauseNow)} 天</StatusBadge>:'—'},{id:'resume',title:'操作',cell:r=><div className="flex gap-2"><Button variant="outline" disabled={!r.unified} onClick={()=>{setPaused(false);beginManage(r,'resume')}}><Play/>恢复</Button>{menu(r)}</div>}]} rowId={r=>r.id} label="暂停任务列表" empty="暂无暂停任务"/></DialogContent></Dialog>
 <Dialog open={!!historic} onOpenChange={v=>{if(!v)setHistoric(null)}}><DialogContent className={`progress-history overflow-y-auto ${historic?.content?.kind==='planning_center'?'progress-preview max-w-none!':'sm:max-w-3xl!'}`}><DialogHeader><DialogTitle>{historic?.title||`${historic?.version} · 只读历史`}</DialogTitle><DialogDescription>{historic?.title?'当前指定内容的只读查看；正式发布后才固化。':'历史业务内容保持原样'}</DialogDescription></DialogHeader>{historic&&<ArtifactContent value={historic.content} owner={owner} live={historic.live}/>}</DialogContent></Dialog>
 </section>
}
