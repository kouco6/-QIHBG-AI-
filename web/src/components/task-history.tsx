import {StatusBadge} from '@capability-ui/status-badge'
import {ReviewStage} from '@capability-ui/review-stage'
import {type RefObject} from 'react'
import {Button} from '@capability-ui/button'
import {type ProgressDetail,dateText} from '@/lib/task-progress'

const TASK_EVENT_NAMES:Record<string,string>={template_seed:'应用调研模板',rename:'修改调研名称',created:'创建任务',submit:'提交评审',decision:'确认评审结论',reopen:'审核重启',pause:'暂停任务',resume:'恢复任务',artifact:'指定最终成果',link:'关联调研成果',reopen_request:'申请重新开启',archive:'归档',unarchive:'恢复归档',research_archive:'归档已完成调研',research_unarchive:'恢复已完成调研',planning_archive:'归档已完成企划',planning_unarchive:'恢复已完成企划',plan:'调整阶段计划',na:'维度适用性',minutes_draft:'保存纪要草稿',minutes_confirm:'确认纪要',minutes_edit:'编辑纪要',transfer:'转交任务',trash:'移入回收站',restore:'从回收站恢复',withdraw:'撤回内部评审'}

export function TaskHistory({detail,eventNames=TASK_EVENT_NAMES,versionsRef,reviewsRef,onVersion,busy,showTimeline=true,showOperations=true,showEmptyGroups=false,className=''}:{detail:ProgressDetail;eventNames?:Record<string,string>;versionsRef:RefObject<HTMLDetailsElement|null>;reviewsRef:RefObject<HTMLDetailsElement|null>;onVersion:(major:number,minor:number)=>void;busy:boolean;showTimeline?:boolean;showOperations?:boolean;showEmptyGroups?:boolean;className?:string}){
 const events=[...detail.events].sort((a,b)=>Date.parse(b.created)-Date.parse(a.created))
 const important=new Set(['created','submit','decision','reopen','withdraw','pause','resume','reopen_request','archive','unarchive','research_archive','research_unarchive','planning_archive','planning_unarchive','transfer','trash','restore'])
 const flow=events.filter(e=>important.has(e.action))
 const eventLabel=(e:typeof events[number])=>{
  const review=detail.reviews.find(r=>r.id===e.body.review)
  const level=review?<ReviewStage level={review.level}/>:'评审'
  return e.action==='decision'?<>{level}<span>{e.body.outcome==='fail'?'不通过，退回整改':e.body.outcome==='pass'?'通过':'结论已确认'}</span></>:e.action==='submit'?<>提交{level}</>:eventNames[e.action]||'历史操作'
 }
 const eventBody=(e:typeof events[number])=><div className="grid gap-3 pt-3 text-sm text-muted-foreground">
  {e.action==='rename'?<p className="break-all">{String(e.body.before)} → {String(e.body.after)}</p>:e.action==='plan'?<p>{String(e.body.before||'未设计划')} → {String(e.body.after||'未设计划')} · {String(e.body.actorName||'')}</p>:<>{!!(e.body.reason||e.body.remediation)&&<p className="whitespace-pre-wrap break-words">{String(e.body.reason||e.body.remediation)}</p>}{!!e.body.version&&<p>版本：{String(e.body.version)}</p>}</>}
  {detail.reviews.filter(r=>r.id===e.body.review).map(r=><div key={r.id} className="grid gap-2"><p>V{r.major}.{r.minor} · <ReviewStage level={r.level}/> · <StatusBadge domain="review" value={r.status}/></p>{r.minutes&&<><p><StatusBadge domain="outcome" value={r.minutes.outcome}>{r.minutes.outcome==='pass'?'评审通过':'评审不通过'}</StatusBadge></p>{r.minutes.remediation&&<p className="whitespace-pre-wrap break-words">{r.minutes.remediation}</p>}</>}<Button variant="link" size="content" className="justify-start" onClick={()=>{location.hash='planning/reviews/'+r.id}}>查看纪要与材料</Button></div>)}
  {!(e.body.reason||e.body.remediation||e.body.version||e.body.review||e.action==='plan'||e.action==='rename')&&<p>{eventNames[e.action]||'历史操作'}已记录。</p>}
 </div>
 const timeline=(items:typeof events)=><ol className="grid list-none! gap-0">{items.map(e=><li key={e.id} className="relative ml-1 border-l pb-5 pl-5 last:border-transparent last:pb-0 before:absolute before:-left-1 before:top-2 before:size-2 before:rounded-full before:bg-border first:before:bg-primary"><details><summary className="cursor-pointer text-sm"><span className="font-medium">{eventLabel(e)}</span><time className="mt-1 block text-xs text-muted-foreground">{new Date(e.created).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</time></summary>{eventBody(e)}</details></li>)}</ol>
 return <section aria-label="业务历史" className={"grid min-w-0 gap-6 "+className}>
  {showTimeline&&<><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-medium">流转记录</h3><span className="text-xs text-muted-foreground">最近发生的在前</span></div>
  {flow.length?timeline(flow):<p className="text-sm text-muted-foreground">暂无流转记录</p>}</>}
  {(detail.versions.length>0||showEmptyGroups)&&<details ref={versionsRef} className="border-t pt-4"><summary className="cursor-pointer text-sm">版本历史（{detail.versions.length}）</summary><div className="grid gap-2 pt-3">{!detail.versions.length&&<p className="text-sm text-muted-foreground">暂无历史业务版本</p>}{detail.versions.map(v=><Button key={`${v.major}.${v.minor}`} variant="ghost" className="justify-start" disabled={busy} onClick={()=>onVersion(v.major,v.minor)}>V{v.major}.{v.minor} · 只读历史</Button>)}</div></details>}
  {(detail.reviews.length>0||showEmptyGroups)&&<details ref={reviewsRef} className="border-t pt-4"><summary className="cursor-pointer text-sm">评审历史（{detail.reviews.length}）</summary><div className="grid gap-3 pt-3">{!detail.reviews.length&&<p className="text-sm text-muted-foreground">暂无评审记录</p>}{detail.reviews.map(r=><div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>V{r.major}.{r.minor} · <ReviewStage level={r.level}/> · <StatusBadge domain={r.minutes?'outcome':'review'} value={r.minutes?.outcome||r.status}>{r.minutes?(r.minutes.outcome==='pass'?'通过':r.minutes.outcome==='fail'?'不通过':'结果未确认'):'待评审'}</StatusBadge></span><Button variant="link" size="sm" onClick={()=>{location.hash='planning/reviews/'+r.id}}>查看纪要与材料</Button></div>)}</div></details>}
  {detail.publications.length>0&&<details className="border-t pt-4"><summary className="cursor-pointer text-sm">正式成果（{detail.publications.length}）</summary><div className="grid gap-2 pt-3">{detail.publications.map(p=><Button key={p.id} variant="ghost" className="justify-start" onClick={()=>{location.hash='planning/outputs/'+p.id}}>V{p.major}.{p.minor} · {dateText(p.created)}</Button>)}</div></details>}
  {showOperations&&events.length>0&&<details className="border-t pt-4"><summary className="cursor-pointer text-sm">完整操作记录（{events.length}）</summary><div className="pt-5">{timeline(events)}</div></details>}
  {!showEmptyGroups&&!showTimeline&&!showOperations&&!detail.versions.length&&!detail.reviews.length&&!detail.publications.length&&<p className="text-sm text-muted-foreground">暂无版本或评审历史</p>}
 </section>
}
