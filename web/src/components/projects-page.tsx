import {StatusBadge} from '@capability-ui/status-badge'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@capability-ui/button'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@capability-ui/dropdown-menu'
import { ArrowLeft, ArrowRight, MoreHorizontal, FolderKanban, FileText, Layers3 } from 'lucide-react'
import './projects-page.css'
import { Input } from '@capability-ui/input'
import { Select } from '@capability-ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@capability-ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@capability-ui/dialog'
import { ProjectLibraryHeader } from '@capability-ui/project-library'
import { PlanningProjectLibrary } from './planning-project-library'
import { WorkflowActions } from './workflow-actions'
import type { Workflow } from '@/lib/reviews'
import { ProjectRecords } from './project-records'
import { ProjectReport, ContentView } from './project-report'
import { TemplatesPage, type LeaveGuard } from './templates-page'
import { platformApi, type PlatformAccount } from '@/lib/platform-api'

const API = '/platform/v2/planning-projects'
type Content = Record<string, unknown>
type Dimension = { revision: number; working: Content; applied: Content | null; holder: string | null; transfer: string | null }
type Project = { workflow?:Workflow|null; id: string; name: string; type: string; archived: number; template: string; revision: number; updated: string; created: string; appliedCount?: number; dimensions: Record<string, Dimension> }
type Version = { id: string; kind: string; created: string; actor: string; template: string; content: Content }
const names = ['产品线齐全','行业应用场景','证书资质全','技术先进','功能强','性能稳','AI 智慧力','成本优势','控标能力强','应标能力强','外观高档大气','体验感好']
const dimName = (dim: string) => names[Number(dim.slice(-2))-1]
const noop = () => {}
const post = <T,>(path: string, data: unknown) => platformApi<T>(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
const download = (name: string, text: string, type='application/json') => { const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000) }

export function ProjectsPage({ account, registerGuard }: { account: PlatformAccount; registerGuard: (guard: LeaveGuard | null) => void }) {
  const [items,setItems]=useState<Project[]>([]),[project,setProject]=useState<Project|null>(null),[dim,setDim]=useState('')
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[search,setSearch]=useState(''),[archived,setArchived]=useState('0')
  const [busy,setBusy]=useState(false),[listLoading,setListLoading]=useState(true)
  const [tab,setTab]=useState('summary'),[action,setAction]=useState(''),[confirmation,setConfirmation]=useState('')
  const [token,setToken]=useState(''),[canvas,setCanvas]=useState(0),[status,setStatus]=useState('只读预览'),[workingView,setWorkingView]=useState(false)
  const [deleteVersion,setDeleteVersion]=useState<Version|null>(null),[versions,setVersions]=useState<Version[]|null>(null),[historic,setHistoric]=useState<Version|null>(null),[leave,setLeave]=useState(false),[recovery,setRecovery]=useState<Content|null>(null)
  const [undoVersion,setUndoVersion]=useState('')
  const [freezing,setFreezing]=useState(false)
  const [viewContent,setViewContent]=useState<Content|null>(null),[blocked,setBlocked]=useState(false)
  const [catalog,setCatalog]=useState<{active:string;items:{id:string;version:string;label:string}[]}|null>(null)
  const lastLease=useRef<{project:string;dim:string;token:string}|null>(null)
  const windowId=useRef(crypto.randomUUID()), state=useRef({project,dim,token})
  useLayoutEffect(()=>{state.current={project,dim,token}},[project,dim,token])
  const projectId=project?.id
  useEffect(()=>{window.scrollTo({top:0,behavior:'instant'})},[projectId,dim])
  const content=useRef<Content|null>(null),revision=useRef(0),dirty=useRef(false),editorPending=useRef(false),saving=useRef(false),sessionEdited=useRef(false),paused=useRef(false),queue=useRef(Promise.resolve()),pendingLeave=useRef<((v:boolean)=>void)|null>(null)
  const backupKey=useCallback((pid:string,id:string)=>`planning-recovery:${account.id}:${pid}:${id}`,[account.id])
  const backup=useCallback(()=>{const s=state.current;if(!s.project||!s.dim||!content.current)return;try{localStorage.setItem(backupKey(s.project.id,s.dim),JSON.stringify({template:s.project.template,content:content.current}))}catch{setError('本机恢复副本保存失败，请下载修改副本；尚未保存到服务器。')}},[backupKey])
  const refresh=useCallback(async()=>{setListLoading(true);try{setItems((await platformApi<{items:Project[]}>(API)).items)}finally{setListLoading(false)}},[])
  useEffect(()=>{queueMicrotask(()=>{void refresh().catch(e=>setError(e.message))});void platformApi<typeof catalog>('/platform/v2/planning-templates').then(setCatalog).catch(e=>setError(e.message));
    const match=location.hash.match(/^#planning\/projects\/([a-f0-9]+)(?:\/(DIM-\d{2}))?$/)
    if(match)void platformApi<Project>(`${API}/${match[1]}`).then(p=>{setProject(p);if(match[2]&&p.dimensions[match[2]]){setDim(match[2]);content.current=p.dimensions[match[2]].working;setViewContent(p.dimensions[match[2]].working);revision.current=p.dimensions[match[2]].revision;try{const raw=localStorage.getItem(backupKey(p.id,match[2]));if(raw&&!p.dimensions[match[2]].holder){const b=JSON.parse(raw);if(b.template===p.template)setRecovery(b.content);else setNotice('有旧模版本机恢复副本，请先下载保留。')}}catch{setError('本机恢复副本无法读取')}}}).catch(e=>setError(e.message))
  },[refresh,backupKey])
  useEffect(()=>{if(projectId)history.replaceState(null,'',`#planning/projects/${projectId}${dim?'/'+dim:''}`)},[projectId,dim])
  const load=async(id:string)=>{const p=await platformApi<Project>(`${API}/${id}`);setProject(p);return p}
  const save=useCallback(async(mode='autosave', version?:string)=>{
    const s=state.current
    if(!s.project||!s.dim||!s.token||paused.current)throw Error('请先取得编辑资格并处理保存提示。')
    const task=queue.current.then(async()=>{
      if(paused.current)throw Error('当前维度已暂停保存，请保留修改并核对。')
      const snapshot=structuredClone(content.current)
      saving.current=true;setStatus('正在保存…')
      try{
        const result=await post<{revision:number;working:Content;undoVersion?:string}>(`${API}/${s.project!.id}/dimensions/${s.dim}`,{action:mode,window:windowId.current,token:s.token,revision:revision.current,key:crypto.randomUUID(),content:snapshot,version})
        revision.current=result.revision
        if(mode==='restore'){setUndoVersion(result.undoVersion||'');content.current=result.working;setViewContent(result.working);setCanvas(v=>v+1)}
        dirty.current=JSON.stringify(content.current)!==JSON.stringify(mode==='restore'?result.working:snapshot)
        setProject(p=>p?{...p,dimensions:{...p.dimensions,[s.dim]:{...p.dimensions[s.dim],revision:result.revision,working:result.working,applied:mode==='apply'?result.working:p.dimensions[s.dim].applied}}}:p)
        if(mode==='draft'||mode==='apply')sessionEdited.current=dirty.current
        setStatus(mode==='apply'?'已保存并应用':mode==='draft'?'草稿已保存':'已自动暂存')
        if(!dirty.current){localStorage.removeItem(backupKey(s.project!.id,s.dim))}else backup()
      }catch(e){if(!(e instanceof Error))throw e;setError(e.message);setStatus('未保存到服务器');backup();if(!('status' in e)||e.status!==422){paused.current=true;setBlocked(true)}throw e}finally{saving.current=false}
    })
    queue.current=task.catch(()=>{})
    await task
  },[backup,backupKey])
  const release=useCallback(async()=>{const s=state.current;if(!s.project||!s.dim||!s.token)return;if(editorPending.current)throw Error('请先确认或取消当前编辑框中的修改，再交接。');setFreezing(true);try{await queue.current;if(dirty.current)await save();await post(`${API}/${s.project.id}/dimensions/${s.dim}/lease`,{action:'release',window:windowId.current,token:s.token,revision:revision.current});lastLease.current=null;setToken('');setWorkingView(false);setCanvas(v=>v+1);setStatus('已结束编辑')}finally{setFreezing(false)}},[save])
  const guard=useCallback(async()=>{if(editorPending.current){setError('请先在当前编辑框确认更新工作区，或取消本次编辑，再离开。');return false}await queue.current;if(pendingLeave.current)return false;if(dirty.current||sessionEdited.current||paused.current){setLeave(true);return new Promise<boolean>(resolve=>{pendingLeave.current=resolve})}try{await release();return true}catch(e){setError((e as Error).message);setLeave(true);return new Promise<boolean>(resolve=>{pendingLeave.current=resolve})}},[release])
  useEffect(()=>{registerGuard(guard);const before=(e:BeforeUnloadEvent)=>{if(dirty.current||editorPending.current){backup();e.preventDefault()}};window.addEventListener('beforeunload',before);return()=>{registerGuard(null);window.removeEventListener('beforeunload',before);pendingLeave.current?.(false)}},[guard,registerGuard,backup])
  useEffect(()=>{
    const follow=async()=>{
      const match=location.hash.match(/^#planning\/projects(?:\/([a-f0-9]+)(?:\/(DIM-\d{2}))?)?$/)
      if(!match)return
      const old=state.current
      if(!await guard()){if(old.project)history.replaceState(null,'',`#planning/projects/${old.project.id}${old.dim?'/'+old.dim:''}`);return}
      try{
        if(!match[1]){setProject(null);setDim('');return}
        const p=await platformApi<Project>(`${API}/${match[1]}`);setProject(p);setDim(match[2]||'');setTab('summary');setHistoric(null);setToken('');setWorkingView(false);dirty.current=false;sessionEdited.current=false;paused.current=false
        if(match[2]&&p.dimensions[match[2]]){content.current=p.dimensions[match[2]].working;setViewContent(p.dimensions[match[2]].working);revision.current=p.dimensions[match[2]].revision}
        setCanvas(v=>v+1)
      }catch(e){setError((e as Error).message)}
    }
    window.addEventListener('hashchange',follow);return()=>window.removeEventListener('hashchange',follow)
  },[guard])
  useEffect(()=>{const timer=setInterval(()=>{if(dirty.current&&!saving.current&&state.current.token&&!paused.current)void save().catch(noop)},1500);return()=>clearInterval(timer)},[save])
  useEffect(()=>{if(!projectId||!dim||!token)return;const pid=projectId,id=dim,t=token;const timer=setInterval(()=>{void post<{transfer:string|null}>(`${API}/${pid}/dimensions/${id}/lease`,{action:'heartbeat',window:windowId.current,token:t}).then(r=>{if(r.transfer)setNotice('另一窗口申请交接，请保存后点击“结束编辑并交接”。')}).catch(e=>{paused.current=true;setBlocked(true);backup();setError(e.message);setStatus('编辑资格待核对');setToken('');setWorkingView(false);setCanvas(v=>v+1)})},20000);return()=>clearInterval(timer)},[projectId,dim,token,backup])
  const flushRecords=useRef<(() => void) | null>(null)
  const flushEditor=useRef<(() => Promise<void>) | null>(null)
  const switchChannel=useRef<BroadcastChannel|null>(null)
  const switchWaiters=useRef(new Map<string,(error?:string)=>void>())
  useEffect(()=>{
    const channel=new BroadcastChannel(`planning-switch:${account.id}`);switchChannel.current=channel
    channel.onmessage=event=>{
      const m=event.data,s=state.current
      if(m.type==='ready'){switchWaiters.current.get(m.id)?.(m.error);return}
      if(m.project!==s.project?.id||m.dim!==s.dim||!s.token)return
      if(m.type==='cancel'){setFreezing(false);return}
      if(m.type==='prepare'){
        setFreezing(true)
        void (async()=>{try{await flushEditor.current?.();flushRecords.current?.();await queue.current;await save('draft');channel.postMessage({type:'ready',id:m.id})}catch(e){channel.postMessage({type:'ready',id:m.id,error:(e as Error).message});setFreezing(false)}})()
      }
      if(m.type==='switched'){
        paused.current=true;dirty.current=false;sessionEdited.current=false;editorPending.current=false;lastLease.current=null
        setToken('');setWorkingView(false);setFreezing(false);setCanvas(v=>v+1);setNotice('已保存草稿，编辑已切换至另一窗口。');setStatus('只读预览')
      }
    }
    return()=>{channel.close();switchChannel.current=null}
  },[account.id,save])
  const prepareSwitch=async()=>{
    const id=crypto.randomUUID()
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{switchWaiters.current.delete(id);resolve()},2500)
      switchWaiters.current.set(id,error=>{clearTimeout(timer);switchWaiters.current.delete(id);if(error){switchChannel.current?.postMessage({type:'cancel',project:project?.id,dim});reject(Error(error))}else resolve()})
      switchChannel.current?.postMessage({type:'prepare',id,project:project?.id,dim})
    })
  }
  const operation=useRef(false), navigating=useRef(false)
  const run=async(fn:()=>Promise<unknown>)=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');try{await fn()}catch(e){setError((e as Error).message)}finally{operation.current=false;setBusy(false)}}
  const navigate=async(fn:()=>Promise<unknown>)=>{if(navigating.current||operation.current)return;navigating.current=true;try{if(await guard())await run(fn)}catch(e){setError((e as Error).message)}finally{navigating.current=false}}
  const answerLeave=(answer:boolean)=>{const resolve=pendingLeave.current;pendingLeave.current=null;setLeave(false);resolve?.(answer)}
  const enterDim=async(id:string)=>{if(!project)return;const p=await load(project.id);setDim(id);setUndoVersion('');setHistoric(null);setWorkingView(false);content.current=p.dimensions[id].working;setViewContent(p.dimensions[id].working);revision.current=p.dimensions[id].revision;dirty.current=false;sessionEdited.current=false;paused.current=false;setBlocked(false);setError('');setNotice('');setStatus('只读预览');setCanvas(v=>v+1);const raw=localStorage.getItem(backupKey(p.id,id));if(raw&&!p.dimensions[id].holder){try{const b=JSON.parse(raw);if(b.template===p.template)setRecovery(b.content);else setNotice('有旧模版本机副本，请下载保留，暂不能直接恢复。')}catch{setError('本机恢复副本无法读取')}}}
  const acquire=async(request=false)=>{if(!project)return;if(!request&&content.current&&dirty.current){backup();setRecovery(structuredClone(content.current))}if(request)await prepareSwitch();let r;try{r=await post<{waiting?:boolean;token:string;revision:number;working:Content}>(`${API}/${project.id}/dimensions/${dim}/lease`,{action:request?'request':'acquire',window:windowId.current,token:token||(lastLease.current?.project===project.id&&lastLease.current.dim===dim?lastLease.current.token:'')})}catch(e){if(request)switchChannel.current?.postMessage({type:'cancel',project:project.id,dim});throw e}if(r.waiting){setNotice('已申请交接，请在原窗口保存并结束编辑后，在此进入工作模式。');return}if(request){switchChannel.current?.postMessage({type:'switched',project:project.id,dim});setNotice('已保留原窗口草稿，已切换至此窗口。')}lastLease.current={project:project.id,dim,token:r.token};setToken(r.token);revision.current=r.revision;content.current=r.working;setViewContent(r.working);paused.current=false;setBlocked(false);dirty.current=false;setWorkingView(true);setStatus('工作模式');setCanvas(v=>v+1)}
  const manage=async()=>{if(!project)return;if(token)await release();await post(`${API}/${project.id}/manage`,{action,revision:project.revision,confirmation,template:catalog?.active});setAction('');setConfirmation('');setDim('');if(action==='delete'){setProject(null);history.replaceState(null,'','#planning/projects')}else await load(project.id);await refresh()}
  const count=project?Object.values(project.dimensions).filter(d=>d.applied!==null).length:0
  useEffect(()=>{
    if(!projectId||token||historic)return
    const pid=projectId
    const timer=setInterval(()=>{void platformApi<Project>(`${API}/${pid}`).then(next=>{
      if(state.current.project?.id!==pid||state.current.token||dirty.current)return
      const old=state.current.project
      setProject(next)
      if(dim&&JSON.stringify(old?.dimensions[dim].applied)!==JSON.stringify(next.dimensions[dim].applied))setCanvas(v=>v+1)
    }).catch(e=>setError(e.message))},5000)
    return()=>clearInterval(timer)
  },[projectId,token,historic,dim])
  return <section className={`projects-page ${dim ? "is-workspace" : ""} ${!project ? "is-project-index" : ""}`} aria-label="企划项目">
    {project&&!dim&&<header className="projects-heading"><div><span className="projects-eyebrow">产品企划中心 / {project?'项目工作台':'个人工作空间'}</span><h1>{project?project.name:'企划项目'}</h1><p>{project?'从项目全貌到十二维成果，有序推进每一次企划。':'把产品方向整理成清晰、可追溯的企划成果。'}</p></div><div className="projects-actions">{project?<><Button variant="outline" onClick={()=>void navigate(async()=>{setProject(null);setDim('');history.replaceState(null,'','#planning/projects');await refresh()})}><ArrowLeft/>返回项目列表</Button><Button onClick={()=>void navigate(async()=>{setDim('');setTab('report');await load(project.id)})}><FileText/>企划报告</Button></>:<Button onClick={()=>{location.hash='planning/tasks'}}>前往任务进度<ArrowRight/></Button>}</div></header>}
    {!project&&<ProjectLibraryHeader icon={<FolderKanban/>} title="企划项目" description="查看和管理企划项目，持续完善十二维成果。" actions={<Button variant="outline" onClick={()=>{location.hash='planning/tasks'}}>前往任务进度<ArrowRight/></Button>}/>}
    {error&&<div role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</div>}{notice&&<p role="status" className="rounded-lg border bg-muted p-3 text-sm">{notice}</p>}
    {!project&&<PlanningProjectLibrary items={items} owner={account.id} busy={listLoading||busy} search={search} onSearch={setSearch} archived={archived} onArchived={setArchived} onOpen={id=>void run(async()=>{await load(id);setTab('summary')})} onChanged={refresh}/>}
    {project&&!dim&&tab!=='report'&&<>
      <section className="project-identity" aria-label="当前项目信息"><div className="project-identity-main"><span className="project-icon"><Layers3/></span><div><span className="projects-eyebrow">当前项目 · {project.archived?'已归档':'进行中'}</span><h2>{project.name}</h2><span className="project-type">{project.type==='single'?'单品企划':'系统企划'}</span></div><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" aria-label="项目管理"><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{!project.workflow&&<DropdownMenuItem onSelect={()=>setAction(project.archived?'unarchive':'archive')}>{project.archived?'恢复项目':'归档项目'}</DropdownMenuItem>}{!!project.archived&&!project.workflow&&<DropdownMenuItem onSelect={()=>setAction('delete')}>永久删除</DropdownMenuItem>}{catalog&&catalog.active!==project.template&&!project.archived&&<DropdownMenuItem onSelect={()=>setAction('upgrade')}>查看新版模版并升级</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>
      <div className="project-facts"><div><span>创建时间</span><strong>{new Date(project.created).toLocaleDateString('zh-CN')}</strong></div><div><span>最近更新</span><strong>{new Date(project.updated).toLocaleString('zh-CN')}</strong></div><div><span>正式成果</span><strong>{count}<small> / 12 维</small></strong></div></div><div className="project-progress"><span style={{width:`${count/12*100}%`}}/></div><p className="project-help">{count?'继续完善企划，正式应用后同步进入报告。':'项目已建立，选择一个维度开始录入。草稿不会进入正式报告。'}</p></section>
      {project.workflow&&<><p className="text-sm text-muted-foreground">评审材料齐备：{Object.entries(project.dimensions).filter(([id,d])=>d.applied||project.workflow?.na?.[id]).length}/12 维（正式应用或不适用原因）</p><WorkflowActions owner={account.id} pid={project.id} workflow={project.workflow} showNA onChanged={async()=>{await load(project.id);await refresh()}}/>{!project.workflow.unified&&<Button variant="link" className="justify-self-start" onClick={()=>{location.hash=`planning/research/${project.workflow!.flow}`}}>查看调研来源</Button>}</>}
      <nav className="project-tabs" aria-label="项目视图">{['summary','dimensions','tasks'].map((id,i)=><Button key={id} variant={tab===id?'default':'ghost'} onClick={()=>setTab(id)}>{['项目概览','12维企划','研究任务'][i]}</Button>)}</nav>
      {tab==='tasks'?<Card><CardHeader><CardTitle>研究执行待接入</CardTitle></CardHeader><CardContent>当前可使用手工编辑、正式应用与报告。</CardContent></Card>:<><div className="project-section-heading"><div><h2>{tab==='summary'?'继续完善企划':'十二维工作区'}</h2><p>每个维度独立编辑，正式应用后汇入项目成果。</p></div><span>{count}/12 已应用</span></div><div className="project-dimension-grid">{Object.entries(project.dimensions).map(([id,d],i)=><Card key={id} className="project-dimension-card"><CardHeader><span className="project-dimension-number">{String(i+1).padStart(2,'0')}</span><CardTitle>{dimName(id)}</CardTitle></CardHeader><CardContent><StatusBadge domain="dimension" value={project.workflow?.na?.[id]?'na':d.applied?'applied':'pending'}/>{project.workflow?.na?.[id]&&<p className="mt-2 text-sm text-muted-foreground">{project.workflow.na[id]}</p>}<Button variant="ghost" onClick={()=>void navigate(()=>enterDim(id))}>进入维度<ArrowRight/></Button></CardContent></Card>)}</div></>}
    </>}
    {project&&!dim&&tab==='report'&&<><Button variant="outline" onClick={()=>setTab('summary')}>返回项目概览</Button><ProjectReport project={project} names={names}/></>}
    {project&&dim&&<><header className="workspace-heading"><Button variant="ghost" onClick={()=>void navigate(async()=>{setDim('');await load(project.id)})}><ArrowLeft/>返回项目</Button><div><span>{project.name}</span><h1>{dimName(dim)}</h1></div><Select label="切换企划维度" value={dim} options={names.map((n,i)=>({value:`DIM-${String(i+1).padStart(2,'0')}`,label:`${String(i+1).padStart(2,'0')} ${n}`}))} onValueChange={id=>void navigate(()=>enterDim(id))}/></header>
      <div className="workspace-toolbar"><div className="workspace-modes" aria-label="维度模式"><Button variant={!workingView?'default':'ghost'} onClick={()=>void navigate(async()=>{setWorkingView(false);setCanvas(v=>v+1)})}>预览模式</Button>{!project.archived&&(!project.workflow||(project.workflow.state==='content'||project.workflow.unified&&['internal','final'].includes(project.workflow.state)))&&!historic&&<Button variant={workingView?'default':'ghost'} disabled={busy} onClick={()=>void run(()=>acquire())}>工作模式</Button>}</div><StatusBadge domain="planning-save" value={status} role="status"/><div className="workspace-primary-actions">{token&&!historic&&<DropdownMenu><DropdownMenuTrigger asChild><Button disabled={busy||blocked}>保存 ▾</Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem disabled={busy||blocked} onSelect={()=>void run(()=>save('draft'))}>保存草稿</DropdownMenuItem><DropdownMenuItem disabled={busy||blocked} onSelect={()=>void run(()=>save('apply'))}>保存并应用</DropdownMenuItem></DropdownMenuContent></DropdownMenu>}<DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" aria-label="工作区更多操作"><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={()=>void run(async()=>setVersions((await platformApi<{items:Version[]}>(`${API}/${project.id}/dimensions/${dim}/versions`)).items))}>版本管理</DropdownMenuItem>{!project.archived&&(!project.workflow||(project.workflow.state==='content'||project.workflow.unified&&['internal','final'].includes(project.workflow.state)))&&!token&&<DropdownMenuItem onSelect={()=>void run(()=>acquire(true))}>切换至此窗口</DropdownMenuItem>}{token&&<DropdownMenuItem onSelect={()=>void run(release)}>结束编辑并交接</DropdownMenuItem>}{token&&undoVersion&&<DropdownMenuItem onSelect={()=>void run(async()=>{await save('restore',undoVersion);setUndoVersion('')})}>撤销本次恢复</DropdownMenuItem>}<DropdownMenuItem onSelect={()=>download(`${project.name}-${dim}-修改副本.json`,JSON.stringify(content.current,null,2))}>下载修改副本</DropdownMenuItem>{historic&&<DropdownMenuItem onSelect={()=>{setHistoric(null);setCanvas(v=>v+1)}}>返回当前内容</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div></div>
      {token&&!historic&&viewContent&&<details className="workspace-records"><summary>维护业务条目 <span>新增、排序或调整条目</span></summary><ProjectRecords dim={dim} version={project.template} content={viewContent} registerFlush={flush=>{flushRecords.current=flush}} onPending={pending=>{editorPending.current=pending}} onChange={value=>{editorPending.current=false;content.current=value;setViewContent(value);dirty.current=true;sessionEdited.current=true;backup();setStatus('尚未保存到服务器');setCanvas(v=>v+1)}}/></details>}
      <div className="workspace-content">{!historic&&!workingView&&!project.dimensions[dim].applied?<Card><CardContent className="p-6">暂无正式内容。{project.archived?'恢复项目后可继续编辑。':'进入工作模式录入并应用成果。'}</CardContent></Card> :<div inert={busy||freezing}><TemplatesPage key={`${dim}-${canvas}`}  registerGuard={noop} project={{version:project.template,dimension:dim,content:historic?.content||(workingView?viewContent||project.dimensions[dim].working:project.dimensions[dim].applied||project.dimensions[dim].working),editable:!!token&&!historic,onCommand:save,registerFlush:flush=>{flushEditor.current=flush},onPending:pending=>{editorPending.current=pending},onChange:value=>{if(!state.current.token||paused.current)return;editorPending.current=false;content.current=value;setViewContent(value);dirty.current=true;sessionEdited.current=true;setStatus('尚未保存到服务器');backup()}}}/></div>}</div></>}
    <Dialog open={!!action} onOpenChange={v=>{if(!busy&&!v)setAction('')}}><DialogContent><DialogHeader><DialogTitle>{({archive:'归档项目',unarchive:'恢复项目',delete:'永久删除',upgrade:'升级项目模版'} as Record<string,string>)[action]}</DialogTitle><DialogDescription>{action==='delete'?'将永久删除项目、十二维内容和历史；平台外导出文件保留。':'请先保存并结束所有维度编辑。模版升级前保留项目快照，不兼容会阻止升级。'}</DialogDescription></DialogHeader><p>{project?.name}</p>{action==='upgrade'&&<p>当前：{catalog?.items.find(v=>v.id===project?.template)?.version} → 新版：{catalog?.items.find(v=>v.id===catalog.active)?.version}</p>}{action==='delete'&&<Input aria-label="输入确认删除" placeholder="确认删除" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/>}<DialogFooter><Button variant="outline" onClick={()=>setAction('')}>取消</Button><Button disabled={busy||action==='delete'&&confirmation!=='确认删除'} onClick={()=>void run(manage)}>确认</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={leave} onOpenChange={v=>{if(!v){answerLeave(false)}}}><DialogContent><DialogHeader><DialogTitle>保留当前修改</DialogTitle><DialogDescription>当前维度尚有未确认保存的内容，请保存后离开；也可下载副本后明确放弃当前会话。</DialogDescription></DialogHeader>{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<DialogFooter><Button variant="outline" onClick={()=>{answerLeave(false)}}>继续编辑</Button><Button variant="outline" onClick={()=>{download('企划修改副本.json',JSON.stringify(content.current));backup();dirty.current=false;answerLeave(true)}}>下载副本并离开</Button><Button disabled={busy} onClick={()=>void run(async()=>{await save('draft');await release();answerLeave(true)})}>保存草稿并离开</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!recovery} onOpenChange={v=>{if(!v)setRecovery(null)}}><DialogContent><DialogHeader><DialogTitle>发现本机恢复副本</DialogTitle><DialogDescription>副本尚未确认写入服务器。恢复需要重新取得编辑资格。</DialogDescription></DialogHeader><div className="max-h-[45dvh] overflow-auto">{recovery&&<ContentView value={recovery}/>}</div><DialogFooter><Button variant="outline" onClick={()=>download('本机恢复副本.json',JSON.stringify(recovery))}>下载副本</Button><Button variant="outline" onClick={()=>setRecovery(null)}>稍后处理</Button><Button disabled={busy} onClick={()=>void run(async()=>{await acquire();content.current=recovery;setViewContent(recovery);dirty.current=true;sessionEdited.current=true;backup();setRecovery(null);setCanvas(v=>v+1)})}>恢复到工作区</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={!!deleteVersion} onOpenChange={v=>{if(!v)setDeleteVersion(null)}}><DialogContent><DialogHeader><DialogTitle>删除历史版本？</DialogTitle><DialogDescription>仅删除所选历史记录，当前工作内容与正式成果保留。</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={()=>setDeleteVersion(null)}>取消</Button><Button variant="destructive" disabled={busy} onClick={()=>void run(async()=>{setVersions((await platformApi<{items:Version[]}>(`${API}/${project?.id}/dimensions/${dim}/versions`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:deleteVersion?.id,confirmation:'确认删除'})})).items);setDeleteVersion(null)})}>确认删除历史</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={versions!==null} onOpenChange={v=>{if(!v)setVersions(null)}}><DialogContent className="max-h-[85dvh] overflow-y-auto"><DialogHeader><DialogTitle>单维内容历史</DialogTitle><DialogDescription>恢复只写入工作区，不自动应用；删除历史不改变当前成果。</DialogDescription></DialogHeader>{versions?.map(v=><div key={v.id} className="flex flex-wrap items-center gap-2 rounded border p-3"><span className="flex-1 text-sm">{({draft:'草稿',apply:'已应用','before-restore':'恢复前快照'} as Record<string,string>)[v.kind]||v.kind} · {new Date(v.created).toLocaleString('zh-CN')} · {v.actor===account.id?account.name:v.actor}</span><Button variant="outline" onClick={()=>void navigate(async()=>{setHistoric(v);setCanvas(x=>x+1);setVersions(null)})}>查看原貌</Button>{!project?.archived&&<><Button disabled={!token||busy} onClick={()=>void run(async()=>{await save('restore',v.id);setVersions(null)})}>恢复到工作区</Button><Button variant="outline" disabled={busy} onClick={()=>setDeleteVersion(v)}>删除历史</Button></>}</div>)}</DialogContent></Dialog>
  </section>
}
