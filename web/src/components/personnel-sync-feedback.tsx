import {useEffect,useState} from 'react'
import {Check, X} from 'lucide-react'
import {Button} from '@capability-ui/button'
import {LoadingIndicator} from '@capability-ui/loading-indicator'
import type {PersonnelController} from '@/hooks/use-personnel'
import {personnelTime,syncSteps} from '@/data/personnel'

export interface PersonnelSyncFeedbackProps {readonly controller:PersonnelController}

const clock=(value:number)=>new Date(value).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
const elapsed=(value:number,precise:boolean)=>{
 const seconds=Math.floor(Math.max(0,value)/1000),minutes=Math.floor(seconds/60)
 return `${String(minutes).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}${precise?'.'+Math.floor(value%1000/100):''}`
}

/** Keep timing outside the live status region so seconds do not interrupt screen readers. */
export function PersonnelSyncFeedback({controller:c}:PersonnelSyncFeedbackProps){
 const run=c.syncStatus,active=run?.phase==='syncing'||run?.phase==='refreshing'
 const [now,setNow]=useState(()=>performance.now())
 useEffect(()=>{if(!active)return;const timer=window.setInterval(()=>setNow(performance.now()),250);return()=>window.clearInterval(timer)},[active])
 if(!run)return null
 const duration=run.durationMs??Math.max(0,now-run.startedClock)
 if(run.phase==='syncing'){
  const job=run.job,index=syncSteps.findIndex(([id])=>id===(job?.phase??'scope'))
  return <section aria-label="钉钉同步状态" data-phase={run.phase} className="grid min-w-0 gap-2 rounded-lg border bg-card p-3 text-xs text-card-foreground">
   <ol aria-label="同步进度" className="flex flex-wrap items-center gap-2">
    {syncSteps.map(([id,label],i)=><li key={id} aria-current={i===index?'step':undefined} className="flex items-center gap-2 sm:not-last:flex-1">
     {i===index?<LoadingIndicator compact label={label} className="shrink-0 font-medium text-primary"/>:
      <span className={i<index?'flex items-center gap-1 text-(--status-success-fg)':'flex items-center gap-1 text-muted-foreground'}>
       <span className="flex size-5 items-center justify-center rounded-full bg-muted">{i<index?<Check aria-label="已完成" className="size-3.5"/>:i+1}</span>{label}
      </span>}
     {i<syncSteps.length-1&&<span className="hidden h-px flex-1 bg-border sm:block"/>}
    </li>)}
   </ol>
   <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
    <span>已读取 {job?.departments??0} 个部门 · {job?.members??0} 人</span>
    {job?.phase==='details'&&<span>已补查 {job.checked} / {job.required} 人</span>}
    <span><span>开始时间</span> {clock(run.startedAt)}</span>
    <span>已用时 <strong data-sync-elapsed className="font-medium tabular-nums">{elapsed(duration,false)}</strong></span>
    <span>可离开页面，后台继续同步</span>
   </div>
  </section>
 }
 const review=run.phase==='review'
 const lastSynced=run.previousSynced??c.directory.synced
 const title=review?'请核对同步范围':run.phase==='refreshing'?'正在刷新人员列表…':run.phase==='complete'?'同步完成':run.phase==='refresh-failed'?'同步已完成，页面刷新未完成':run.phase==='unknown'?'未能确认同步结果':'同步未完成'
 const description=review?'确认后重新读取，仅在范围一致时保存。':run.phase==='refreshing'?'钉钉资料已同步，正在更新人员列表和当前用户资料。':run.phase==='complete'?'人员列表已更新，原账号权限与人工限制保持不变。':run.phase==='refresh-failed'?'钉钉资料已保存，重试刷新只读取最新资料。':run.phase==='unknown'?'连接中断，服务端可能仍在处理。请先查询任务或刷新当前资料。':'请检查错误信息后重新同步。'
 const result=run.summary,failed=review||run.phase==='failed'||run.phase==='unknown'||run.phase==='refresh-failed'
 return <section aria-label="钉钉同步状态" data-phase={run.phase} className="rounded-lg border bg-card p-3 text-card-foreground">
  <div className="flex flex-wrap items-start gap-3">
   <LoadingIndicator status={active?'running':run.phase==='failed'?'failed':review||run.phase==='unknown'?'pending':'done'} label={title} description={description} className="min-w-0 flex-1 basis-72"/>
   <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
    <div><dt>开始时间</dt><dd className="mt-1 tabular-nums text-foreground">{clock(run.startedAt)}</dd></div>
    {run.finishedAt&&<div><dt>{run.phase==='complete'?'完成时间':'结束时间'}</dt><dd className="mt-1 tabular-nums text-foreground">{clock(run.finishedAt)}</dd></div>}
    <div title="本页计时，包含同步请求与页面刷新等待"><dt>{active?'已用时':'总耗时'}</dt><dd data-sync-elapsed className="mt-0.5 text-base font-semibold tabular-nums text-foreground">{elapsed(duration,!active)}</dd></div>
   </dl>
   {!active&&<Button size="icon-sm" variant="ghost" aria-label="关闭同步结果" onClick={c.dismissSync}><X/></Button>}
  </div>
  {!active&&result&&<div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t pt-3 text-xs text-muted-foreground" aria-label="同步统计">
   {([['部门',result.departments],['成员',result.members],['新出现',result.new_members],['资料变化',result.changed_members],['本次未查到',result.missing_members],['重新出现',result.returned_members],['冻结档案保留',result.frozen_skipped]] as const).map(([label,value])=><span key={label}>{label} <strong className="ml-1 text-sm font-semibold tabular-nums text-foreground">{value??'—'}</strong></span>)}
  </div>}
  {failed&&<div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
   <div className="min-w-0 flex-1 basis-72"><p role="alert" className="break-words text-xs text-destructive">{run.message}</p><p className="mt-1 text-xs text-muted-foreground">{run.phase==='refresh-failed'?'同步结果已保存。':lastSynced?'上次成功同步 '+personnelTime(lastSynced):c.loading||c.error?'':'尚无成功同步记录。'}</p></div>
   {run.phase==='unknown'&&<Button size="sm" variant="outline" disabled={c.loading||c.busy} onClick={()=>void c.load()}>刷新当前资料</Button>}
   <Button size="sm" variant="outline" disabled={c.busy||c.syncing||c.loading} onClick={()=>void (run.phase==='refresh-failed'?c.retrySyncRefresh():run.phase==='unknown'?c.checkSync():c.syncDirectory(review?run.job?.id:undefined))}>{run.phase==='refresh-failed'?'重试刷新列表':run.phase==='unknown'?'查询同步结果':review?'确认范围并重新同步':'重新同步'}</Button>
  </div>}
 </section>
}
