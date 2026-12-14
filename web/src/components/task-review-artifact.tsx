import {ResearchOutput} from './research-output'
import {PlanningOutput} from './planning-output'
import {useEffect,useState} from 'react'
import {Button} from '@capability-ui/button'
import {Select} from '@capability-ui/select'
import {platformApi} from '@/lib/platform-api'
import {REVIEW_API,reviewPost,type Review} from '@/lib/reviews'
import type {ProgressDetail} from '@/lib/task-progress'

export function TaskReviewArtifact({review,onChanged}:{review:Review;onChanged:()=>void}){
 const [task,setTask]=useState<ProgressDetail|null>(null),[value,setValue]=useState('document'),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{let active=true;if(review.kind==='research'||review.engine==='planning_center')return;void platformApi<ProgressDetail>(REVIEW_API+'/progress/'+review.flow).then(r=>{if(active){setTask(r);setValue(r.task?.artifact||'document')}}).catch(e=>setError(e.message));return()=>{active=false}},[review.id,review.flow,review.kind,review.engine])
 if(review.kind==='research')return <ResearchOutput pid={review.project} onChanged={onChanged}/>
 if(review.engine==='planning_center')return <PlanningOutput pid={review.project} onChanged={onChanged} exportsHint={review.pcExports}/>
 return <section className="grid gap-2 rounded-lg border p-3"><h3 className="font-semibold">唯一最终成果</h3><p className="text-sm text-muted-foreground">进入最终评审前指定成果；通过后按当时有效内容正式发布。</p><Select label="评审最终成果" value={value} onValueChange={setValue} options={[{value:'document',label:'当前平台文档'},...(task?.files||[]).map(f=>({value:f.id,label:f.filename}))]}/><Button type="button" variant="outline" disabled={busy||!task||review.level!=='internal'||!!review.subject.archived} onClick={()=>{if(!task)return;setBusy(true);void reviewPost('/subjects/'+review.project+'/manage',{action:'artifact',artifact:value,revision:task.subject.revision}).then(async()=>{setTask(await platformApi<ProgressDetail>(REVIEW_API+'/progress/'+review.flow));onChanged();setError('')}).catch(e=>setError(e.message)).finally(()=>setBusy(false))}}>{task?.task?.artifact?'更新指定成果':'指定最终成果'}</Button>{task?.task?.artifact&&<p role="status" className="text-sm">已指定：{task.task.artifact==='document'?'当前平台文档':task.files.find(f=>f.id===task.task?.artifact)?.filename||'成果文件'}</p>}{error&&<p role="alert" className="text-destructive">{error}</p>}</section>
}
