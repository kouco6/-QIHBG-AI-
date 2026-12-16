import { useEffect, useRef, useState } from 'react'
import { Button } from '@capability-ui/button'
import { BusyLabel } from '@capability-ui/loading-indicator'
import { actionToast } from '@capability-ui/action-toast'
import { Select } from '@capability-ui/select'
import { Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription } from '@capability-ui/sheet'
import { platformApi } from '@/lib/platform-api'
import { REVIEW_API, reviewPost } from '@/lib/reviews'
import type { ProgressDetail } from '@/lib/task-progress'

export function ResearchOutput({pid,onChanged,compact=false}:{pid:string;onChanged:()=>void;compact?:boolean}) {
  const [task,setTask]=useState<ProgressDetail|null>(null),[mode,setMode]=useState('document'),[file,setFile]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[opened,setOpened]=useState(false)
  const input=useRef<HTMLInputElement>(null)
  const refresh=async()=>{const next=await platformApi<ProgressDetail>(`${REVIEW_API}/progress/${pid}`);setTask(next);setMode(next.task?.artifact==='document'?'document':'external');setFile(next.task?.artifact==='document'?'':next.task?.artifact||'');return next}
  useEffect(()=>{let active=true;void platformApi<ProgressDetail>(`${REVIEW_API}/progress/${pid}`).then(next=>{if(active){setTask(next);setMode(!next.task?.artifact||next.task.artifact==='document'?'document':'external');setFile(next.task?.artifact==='document'?'':next.task?.artifact||'')}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[pid])
  const writable=!!task&&!task.subject.archived&&['content','internal'].includes(task.subject.state)
  const save=async(value:string)=>{if(!task)throw Error('请等待读取调研输出。');await reviewPost(`/subjects/${pid}/manage`,{action:'artifact',artifact:value,revision:task.subject.revision});await refresh();onChanged()}
  const run=async(fn:()=>Promise<unknown>)=>{if(busy)return;setBusy(true);setError('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  const current=!task?'读取中…':task.task?.artifact==='document'?'平台调研':!task.task?.artifact?'尚未设置':`外部文档 · ${task.files.find(f=>f.id===task.task?.artifact)?.filename||'文件不可访问'}`
  const configuration=<>
    <Select label="调研输出" disabled={!writable||busy} value={mode} onValueChange={setMode} options={[{value:'document',label:'平台调研'},{value:'external',label:'外部文档（上传文件）'}]}/>
    {mode==='external'&&<div className="flex flex-wrap items-center gap-2"><Select label="外部文档文件" disabled={!writable||busy} value={file||'none'} onValueChange={value=>setFile(value==='none'?'':value)} options={[{value:'none',label:'请选择上传文件'},...(task?.files||[]).map(f=>({value:f.id,label:f.filename}))]}/><Button variant="outline" disabled={!writable||busy} onClick={()=>input.current?.click()}>上传文件</Button><input ref={input} type="file" hidden onChange={event=>{const selected=event.target.files?.[0];event.target.value='';if(selected)void run(async()=>{const project=await platformApi<{nodes:{id:string}[]}>(`/platform/v2/research/projects/${pid}`);if(!project.nodes.length)throw Error('请先在调研目录创建一个节点，用于保存上传文件。');const response=await fetch(`/platform/v2/research/nodes/${project.nodes[0].id}/files`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':selected.type||'application/octet-stream','X-Filename':encodeURIComponent(selected.name)},body:selected});const result=await response.json();if(!response.ok)throw Error(result.message||'上传失败');setFile(result.id);await save(result.id)})}}/></div>}
    <p className="text-sm" role="status">当前调研输出：{current}</p>
    {task&&!writable&&<p className="text-sm text-muted-foreground">当前阶段的输出对象已锁定。</p>}
    {writable&&<Button className="justify-self-start" disabled={busy||mode==='external'&&!file||mode==='document'&&task?.task?.artifact==='document'||mode==='external'&&file===task?.task?.artifact} onClick={()=>void run(async()=>{await save(mode==='document'?'document':file);setOpened(false);actionToast.success('调研输出已保存')})}><BusyLabel busy={busy} busyText="正在保存…">保存调研输出</BusyLabel></Button>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </>
  if(!compact)return <section className="grid gap-3 rounded-lg border p-4" aria-label="调研输出"><h3 className="font-semibold">调研输出</h3><p className="text-sm text-muted-foreground">默认平台调研。进入最终评审后不能更换输出对象，通过时固化发布当时有效的内容。</p>{configuration}</section>
  return <section className="research-output-summary" aria-label="调研输出"><span className="text-muted-foreground">调研输出</span><span role="status" className="research-output-value">{current}</span><Button variant="link" size="content" disabled={busy||!task} onClick={()=>{setMode(task?.task?.artifact==='document'?'document':'external');setFile(task?.task?.artifact==='document'?'':task?.task?.artifact||'');setOpened(true)}}>{!task?'读取中…':writable?'设置':'已锁定 · 查看'}</Button>{error&&!opened&&<><span role="alert" className="text-destructive">{error}</span><Button size="sm" variant="ghost" onClick={()=>void run(refresh)}>重试</Button></>}
  <Sheet open={opened} onOpenChange={v=>{if(!busy)setOpened(v)}}><SheetContent className="research-detail-sheet w-full! max-w-none! overflow-y-auto sm:max-w-md!"><SheetHeader><SheetTitle>调研输出</SheetTitle><SheetDescription>进入最终评审后不能更换输出对象，通过时固化发布当时有效的内容。</SheetDescription></SheetHeader><div className="grid gap-5 p-5">
    {configuration}
  </div></SheetContent></Sheet></section>
}
