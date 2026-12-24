import {StatusBadge} from '@capability-ui/status-badge'
import { pendingDrafts } from '@/lib/dossier-drafts'
import { WorkflowPlan } from './workflow-plan'
import { useEffect, useState } from 'react'
import { Button } from '@capability-ui/button'
import { BusyLabel, LoadingIndicator } from '@capability-ui/loading-indicator'
import { actionToast } from '@capability-ui/action-toast'
import { Input } from '@capability-ui/input'
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter } from '@capability-ui/dialog'
import { platformApi } from '@/lib/platform-api'
import { openTaskReview } from '@/lib/data-control-workbench'
import { REVIEW_API,reviewPost,levelName,type Workflow,type WorkflowInfo,type Review,dimensionNames } from '@/lib/reviews'

type Props={projectRevision?:number;workflow?:Workflow|null;pid:string;owner:string;onChanged:()=>Promise<unknown>;showNA?:boolean;entryOnly?:boolean;autoSubmit?:boolean;onClose?:()=>void;onSubmitted?:(review:Review)=>void;showPlan?:boolean;compact?:boolean;beforeAction?:()=>Promise<boolean|{revision:number}|undefined>}
export function WorkflowActions({projectRevision,workflow:s,pid,owner,onChanged,showNA=false,entryOnly=false,autoSubmit=false,onClose,onSubmitted,showPlan=true,compact=false,beforeAction}:Props){
 const [action,setAction]=useState(autoSubmit?'internal':''),[info,setInfo]=useState<WorkflowInfo|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[reason,setReason]=useState(''),[na,setNA]=useState<Record<string,string>>({})
 const run=async(fn:()=>Promise<unknown>)=>{if(busy)return;setBusy(true);setError('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 const open=(a:string)=>{setAction(a);setInfo(null);setReady(false);setReason('');void run(async()=>{const i=await platformApi<WorkflowInfo>(`${REVIEW_API}/subjects/${pid}`);setInfo(i);setNA(i.na)})}
 useEffect(()=>{if(!autoSubmit)return;let active=true;void platformApi<WorkflowInfo>(`${REVIEW_API}/subjects/${pid}`).then(value=>{if(active){setInfo(value);setNA(value.na)}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[autoSubmit,pid])
 const close=()=>{setAction('');onClose?.()}
 if(!s)return <span className="text-sm text-muted-foreground">独立项目</span>
 const submit=async()=>{
  if(!info)return
  const saved=beforeAction?await beforeAction():true
  if(!saved)throw Error('请先处理未完成保存的修改。')
  let data:Record<string,unknown>
  if(s.engine==='dossier'){
   if((await pendingDrafts(owner,pid)).length)throw Error('仍有本机草稿，请先在工作台核对并保存。')
   data={projectRevision:typeof saved==='object'?saved.revision:projectRevision,artifact:info.task?.artifact}
  }else if(s.kind==='research'){
   // Unconfirmed local copies must be reconciled before taking a review snapshot.
   if(Object.keys(localStorage).some(k=>k.startsWith(`qihbg:research:${owner}:${pid}:`)))throw Error('发现本机未确认的调研修改，请进入正文保存或核对恢复副本。')
   const p=await platformApi<{revision:number;nodes:{id:string;revision:number}[]}>(`/platform/v2/research/projects/${pid}`)
   data={projectRevision:p.revision,nodes:Object.fromEntries(p.nodes.map(n=>[n.id,n.revision]))}
  }else if(s.engine==='planning_center'){
   const p=await platformApi<{revision:number;sections:{id:string;revision:number}[]}>(`/platform/v2/planning-center/projects/${pid}`)
   data={projectRevision:p.revision,sections:Object.fromEntries(p.sections.map(sec=>[sec.id,sec.revision]))}
  }else{
   const p=await platformApi<{revision:number;dimensions:Record<string,{revision:number}>}>(`/platform/v2/planning-projects/${pid}`)
   data={projectRevision:p.revision,dimensions:Object.fromEntries(Object.entries(p.dimensions).map(([id,d])=>[id,d.revision]))}
  }
  const r=await reviewPost<Review>(`/subjects/${pid}/submit`,{revision:info.revision,level:action,ready,...data},owner)
  setAction('');await onChanged();if(onSubmitted)onSubmitted(r);else openTaskReview(pid,r.id)
 }
 return <div className="flex flex-wrap items-center gap-2" aria-label="项目评审流程">{!entryOnly&&<>
  {!compact&&<><Button size="sm" variant="link" onClick={()=>{location.hash=`planning/tasks/${s.flow}`}}>任务进度</Button>{showPlan&&<WorkflowPlan flow={s.flow} revision={s.revision}/>}<span className="text-sm">{s.version} · <StatusBadge domain="workflow" value={s.state}/>{!!s.archived&&<> <StatusBadge domain={s.unified?'task':'lifecycle'} value={s.unified?'paused':'archived'}/></>}</span>{s.remediation&&s.state==='content'&&<span className="w-full max-w-sm truncate text-sm text-muted-foreground" title={s.remediation}>整改：{s.remediation}</span>}</>}
  {!s.archived&&s.entries.map(level=><Button key={level} disabled={busy} size="sm" variant="outline" onClick={()=>void (async()=>{if(!beforeAction||await beforeAction())open(level);else setError('请先处理本机草稿或未完成保存的修改。')})()}>{compact?'提交':'进入'}{levelName(level)}</Button>)}
  {(s.state==='internal'||s.state==='final'||s.state==='ended'||s.state==='transferred'||s.state==='established')&&<Button disabled={busy} size="sm" variant="link" onClick={()=>void run(async()=>{if(beforeAction&&!await beforeAction())return;const i=await platformApi<WorkflowInfo>(`${REVIEW_API}/subjects/${pid}`);if(i.reviews[0])openTaskReview(pid,i.reviews[0].id)})}>{compact?`查看${levelName(s.state==='internal'?'internal':'final')}`:'查看评审'}</Button>}
  {!s.unified&&s.state==='ended'&&!s.archived&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>open('reopen')}>重启</Button>}
  {!s.unified&&<Button disabled={busy} size="sm" variant="ghost" onClick={()=>open(s.archived?'unarchive':'archive')}>{s.archived?'恢复归档':'归档'}</Button>}
  {showNA&&(s.state==='content'||s.unified&&['internal','final'].includes(s.state))&&!s.archived&&<Button disabled={busy} size="sm" variant="outline" onClick={()=>open('na')}>维度适用性</Button>}
  {error&&!action&&<span role="alert" className="text-destructive">{error}</span>}
  </>}<Dialog open={!!action} onOpenChange={v=>{if(!busy&&!v)close()}}><DialogContent className="max-h-[85dvh] overflow-y-auto"><DialogHeader><DialogTitle>{action==='internal'||action==='final'?`进入${levelName(action)}`:({reopen:'重启项目',archive:'归档项目',unarchive:'恢复归档',na:'维度适用性'}[action]||'流程操作')}</DialogTitle><DialogDescription>{action==='internal'||action==='final'?(s.engine==='dossier'?'评审人员与项目负责人为同一人。评审中可以继续编辑，退回或正式发布时固化长卷及图片。':s.engine==='planning_center'?'提交后进入内部评审，当前企划稿仍可编辑；请确认工作台修改已保存或已指定外部终版文件。':s.unified?'提交后进入评审，当前业务内容仍可编辑。企划评审采用正式应用内容或不适用原因。':'提交已保存的材料快照后，正文将只读。企划仅包含正式应用内容或不适用原因。'):'归档只影响列表展示；重启保留全部历史并升至下一大版本。'}</DialogDescription></DialogHeader>
   {error&&<p role="alert" className="text-destructive">{error}</p>}
   {!info?<div className="py-4"><LoadingIndicator label="正在读取流程状态…"/></div>:action==='internal'||action==='final'?<label className="flex items-start gap-3"><input type="checkbox" checked={ready} onChange={e=>setReady(e.target.checked)}/>我已确认材料保存成功并准备完成，提交当前服务器材料进入评审。</label>:action==='reopen'?<label>重启原因<Input value={reason} onChange={e=>setReason(e.target.value)}/></label>:action==='na'?<div className="grid gap-3">{dimensionNames.map((n,i)=>{const dim=`DIM-${String(i+1).padStart(2,'0')}`;return <label key={dim}>{dim} {n}<Input aria-label={dim+'不适用原因'} value={na[dim]||''} maxLength={2000} placeholder="适用维度留空；不适用请填写原因" onChange={e=>setNA(v=>({...v,[dim]:e.target.value}))}/></label>})}</div>:<p>确认{s.archived?'恢复':'归档'}当前项目？业务阶段及评审历史保留。</p>}
   <DialogFooter><Button variant="outline" disabled={busy} onClick={close}>取消</Button><Button disabled={busy||!info||(action==='internal'||action==='final')&&!ready||action==='reopen'&&!reason.trim()} onClick={()=>void run(async()=>{
    if(action==='internal'||action==='final'){await submit();actionToast.success(`已提交${levelName(action)}`);return}
    if(!info)return
    if(action==='na'){
     let next=info
     // Each update is revision checked; preserve progress if a later one conflicts.
     for(const dim of new Set([...Object.keys(info.na),...Object.keys(na)]))if((na[dim]||'')!==(next.na[dim]||'')){next=await reviewPost<WorkflowInfo>(`/subjects/${pid}/manage`,{action:'na',dim,reason:na[dim]||'',revision:next.revision});setInfo(next)}
     actionToast.success('维度适用性已更新')
    }else{await reviewPost(`/subjects/${pid}/manage`,{action,reason,revision:info.revision});actionToast.success(({reopen:'项目已重启',archive:'项目已归档',unarchive:'已恢复归档'} as Record<string,string>)[action]||'操作已完成')}
    setAction('');await onChanged()
   })}><BusyLabel busy={busy} busyText="正在提交…">{action==='internal'||action==='final'?'确认提交评审':'确认'}</BusyLabel></Button></DialogFooter>
  </DialogContent></Dialog>
 </div>
}
