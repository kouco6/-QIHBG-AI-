import {StatusBadge} from '@capability-ui/status-badge'
import {useState} from 'react'
import {Button} from '@capability-ui/button'
import {Input} from '@capability-ui/input'
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from '@capability-ui/dialog'
import {reviewPost} from '@/lib/reviews'
import {type ProgressRow} from '@/lib/task-progress'
export function StagePlan({row,onSaved,accountId,showLabel=true}:{row:ProgressRow;accountId?:string;onSaved:()=>Promise<unknown>;showLabel?:boolean}){
 const [open,setOpen]=useState(false),[due,setDue]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 return <div className="flex flex-wrap items-center gap-2 text-sm"><span className={row.timing==='overdue'?'text-destructive':''}>{showLabel&&'阶段计划：'}{row.due&&<>{row.due} · </>}<StatusBadge domain="timing" value={row.due?row.timing:'unset'}/></span>{row.timing!=='finished'&&!row.subject.archived&&<Button size="sm" variant="outline" onClick={()=>{setDue(row.due||'');setError('');setOpen(true)}}>调整计划</Button>}<Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v)}}><DialogContent><DialogHeader><DialogTitle>当前阶段计划</DialogTitle><DialogDescription>日期为选填，留空清除计划。调整将保留记录，不改变业务状态。</DialogDescription></DialogHeader><label className="grid gap-2">计划完成日期<Input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>{error&&<p role="alert" className="text-destructive">{error}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setOpen(false)}>取消</Button><Button disabled={busy} onClick={()=>{setBusy(true);void reviewPost('/progress/'+row.id+'/plan',{revision:row.subject.revision,stage:row.stage,planRevision:row.planRevision,due:due||null},accountId).then(async()=>{setOpen(false);await onSaved()}).catch(e=>setError(e.message)).finally(()=>setBusy(false))}}>{busy?'保存中…':'保存计划'}</Button></DialogFooter></DialogContent></Dialog></div>
}
