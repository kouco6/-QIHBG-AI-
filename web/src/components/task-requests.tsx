import {StatusBadge} from '@capability-ui/status-badge'
import {useCallback,useEffect,useState} from 'react'
import {Button} from '@capability-ui/button'
import {Input} from '@capability-ui/input'
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from '@capability-ui/dialog'
import {DataTable,type DataColumn} from '@capability-table/data-table'
import {platformApi} from '@/lib/platform-api'
import {REVIEW_API,reviewPost} from '@/lib/reviews'
import {dateText} from '@/lib/task-progress'
import {ApprovalCenter} from './approval-center'
type Request={id:string;name:string;owner:string;task_kind:string;reason:string;status:string;created:string;decision:string|null}
export function TaskApprovalWorkspace(){
 const [demo,setDemo]=useState(false)
 return <div className="grid min-w-0 gap-4"><div className="flex gap-2"><Button variant={!demo?'default':'outline'} onClick={()=>setDemo(false)}>任务重启审核</Button><Button variant={demo?'default':'outline'} onClick={()=>setDemo(true)}>其他事项演示</Button></div>{demo?<ApprovalCenter/>:<TaskRequests/>}</div>
}
function TaskRequests(){
 const [items,setItems]=useState<Request[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState<{row:Request;decision:string}|null>(null),[note,setNote]=useState('')
 const refresh=useCallback(async()=>{const r=await platformApi<{items:Request[]}>(REVIEW_API+'/requests');setItems(r.items)},[])
 useEffect(()=>{queueMicrotask(()=>void refresh().catch(e=>setError(e.message)))},[refresh])
 const columns:DataColumn<Request>[]=[{id:'name',title:'任务',value:r=>r.name,cell:r=>r.name},{id:'kind',title:'类型',cell:r=>r.task_kind==='research'?'调研':'企划'},{id:'reason',title:'申请原因',cell:r=><p className="max-w-80 whitespace-pre-wrap break-words">{r.reason}</p>},{id:'time',title:'申请日期',cell:r=>dateText(r.created)},{id:'status',title:'状态',cell:r=><StatusBadge domain="request" value={r.status}/>},{id:'actions',title:'审核',cell:r=>r.status==='pending'?<div className="flex gap-2">{[{decision:'approved',label:'批准'},{decision:'rejected',label:'驳回'}].map(a=><Button key={a.decision} disabled={busy} variant="outline" onClick={()=>{setSelected({row:r,decision:a.decision});setNote('')}}>{a.label}</Button>)}</div>:r.decision||'—'}]
 return <section className="grid min-w-0 gap-4"><h1 className="text-2xl font-semibold">任务重启审核</h1><p className="text-sm text-muted-foreground">批准后在原任务上开启下一主版本，历史正式成果保留。</p>{error&&<p role="alert" className="text-destructive">{error}</p>}<Button className="justify-self-start" variant="outline" onClick={()=>void refresh().catch(e=>setError(e.message))}>刷新申请</Button><DataTable rows={items} columns={columns} rowId={r=>r.id} label="任务重启申请" empty="暂无任务重启申请"/><Dialog open={!!selected} onOpenChange={v=>{if(!busy&&!v)setSelected(null)}}><DialogContent><DialogHeader><DialogTitle>{selected?.decision==='approved'?'批准重新开启':'驳回重新开启'}</DialogTitle><DialogDescription>{selected?.row.name}</DialogDescription></DialogHeader><p className="whitespace-pre-wrap">{selected?.row.reason}</p><label>审核说明（选填）<Input value={note} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label>{error&&<p role="alert" className="text-destructive">{error}</p>}<DialogFooter><Button disabled={busy} variant="outline" onClick={()=>setSelected(null)}>取消</Button><Button disabled={busy} onClick={()=>{if(!selected)return;setBusy(true);void reviewPost('/requests/'+selected.row.id,{decision:selected.decision,note}).then(async()=>{setSelected(null);await refresh();setError('')}).catch(e=>setError(e.message)).finally(()=>setBusy(false))}}>确认</Button></DialogFooter></DialogContent></Dialog></section>
}
