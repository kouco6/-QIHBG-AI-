import {useEffect,useState} from 'react'
import {X} from 'lucide-react'
import {Button} from '@capability-ui/button'
import {LoadingIndicator} from '@capability-ui/loading-indicator'
import type {PersonnelController} from '@/hooks/use-personnel'
import {personnelTime} from '@/data/personnel'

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
 const title=run.phase==='syncing'?'正在同步钉钉通讯录…':run.phase==='refreshing'?'正在刷新人员列表…':run.phase==='complete'?'同步完成':run.phase==='refresh-failed'?'同步已完成，页面刷新未完成':run.phase==='unknown'?'未能确认同步结果':'同步未完成'
 const description=run.phase==='syncing'?'正在读取并同步部门与人员资料，请稍候。':run.phase==='refreshing'?'钉钉资料已同步，正在更新人员列表和当前用户资料。':run.phase==='complete'?'人员列表已更新，原账号权限与人工限制保持不变。':run.phase==='refresh-failed'?'钉钉资料已保存；重试刷新只读取最新资料，不会重新发起同步。':run.phase==='unknown'?'连接中断，服务端可能仍在处理。请先刷新当前资料，核对最近同步时间。':'请检查错误信息后重新同步。'
 const result=run.summary,failed=run.phase==='failed'||run.phase==='unknown'||run.phase==='refresh-failed'
 const duration=run.durationMs??Math.max(0,now-run.startedClock)
 return <section aria-label="钉钉同步状态" data-phase={run.phase} className="rounded-lg border bg-card p-3 text-card-foreground">
  <div className="flex flex-wrap items-start gap-3">
   <LoadingIndicator status={active?'running':run.phase==='failed'?'failed':run.phase==='unknown'?'pending':'done'} label={title} description={description} className="min-w-0 flex-1 basis-72"/>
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
   <div className="min-w-0 flex-1 basis-72"><p role="alert" className="break-words text-xs text-destructive">{run.message}</p><p className="mt-1 text-xs text-muted-foreground">{run.phase==='refresh-failed'?'同步结果已保存。':run.previousSynced?'上次成功同步 '+personnelTime(run.previousSynced):'尚无成功同步记录。'}</p></div>
   {run.phase==='unknown'&&<Button size="sm" variant="outline" disabled={c.loading||c.busy} onClick={()=>void c.load()}>刷新当前资料</Button>}
   <Button size="sm" variant="outline" disabled={c.busy||c.syncing||c.loading} onClick={()=>void (run.phase==='refresh-failed'?c.retrySyncRefresh():c.syncDirectory())}>{run.phase==='refresh-failed'?'重试刷新列表':'重新同步'}</Button>
  </div>}
 </section>
}
