import { formatHistoryTime } from '@/lib/format-time'
import {useEffect,useRef,useState} from 'react'
import type {JSONContent} from '@tiptap/core'
import {ArrowLeft,FileClock,RotateCcw} from 'lucide-react'
import {DocumentContentFrame} from '@capability-ui/document-content-frame'
import {Button} from '@capability-ui/button'
import {Select} from '@capability-ui/select'
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from '@capability-ui/dialog'
import {NativeResearchEditor} from '@capability-ui/research/native-editor'
import {withResearchInstructions} from '@capability-ui/research/instructions'
import {researchDocumentIsEmpty} from '@capability-ui/research/document-content'
import {platformApi} from '@/lib/platform-api'

export type DraftChapter={id:string;title:string;revision:number}
type Revision={id:string;node:string;title:string;revision:number;kind:string;created:string;content?:JSONContent;requirements?:string}
const names:Record<string,string>={create:'初始记录',save:'保存记录',restore:'恢复记录',duplicate:'复制记录','before-save':'保存前记录','before-restore':'恢复前记录'}
const date = (value: string) => formatHistoryTime(value)

export function ResearchDraftHistory({nodes,initialNodeId,owner,onRestore}:{nodes:DraftChapter[];initialNodeId?:string;owner:string;onRestore?:(node:string,revision:string)=>Promise<void>}){
 const [chosen,setChosen]=useState(initialNodeId||nodes[0]?.id||''),[retry,setRetry]=useState(0),[page,setPage]=useState(1)
 const chapter=nodes.find(n=>n.id===chosen)||nodes.find(n=>n.id===initialNodeId)||nodes[0]
 const chapterId=chapter?.id
 const key=chapter?`${chapter.id}:${chapter.revision}:${retry}`:''
 const [result,setResult]=useState<{key:string;items:Revision[];error:string}|null>(null)
 const [preview,setPreview]=useState<{key:string;item:Revision|null;error:string}|null>(null),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[restoreError,setRestoreError]=useState('')
 const request=useRef(0)
 useEffect(()=>{
  if(!chapterId)return
  let active=true
  void platformApi<{items:Revision[]}>(`/platform/v2/research/nodes/${chapterId}/history`).then(r=>{
   if(!active)return
   const unique=new Map<number,Revision>()
   for(const item of r.items){const old=unique.get(item.revision);if(!old||old.kind.startsWith('before-')&&!item.kind.startsWith('before-'))unique.set(item.revision,item)}
   setResult({key,items:[...unique.values()].sort((a,b)=>b.revision-a.revision),error:''})
  }).catch(e=>{if(active)setResult({key,items:[],error:e.message})})
  return()=>{active=false}
 },[chapterId,key])
 const items=result?.key===key?result.items:[],loading=!!chapter&&result?.key!==key,error=result?.key===key?result.error:''
 const activePreview=preview?.key===chapterId?preview:null
 const show=async(item:Revision)=>{if(!chapterId)return;const ticket=++request.current,previewKey=chapterId;setPreview({key:previewKey,item:null,error:''});setMessage('');try{const value=await platformApi<Revision>(`/platform/v2/research/nodes/${chapterId}/history/${item.id}`);if(ticket===request.current)setPreview({key:previewKey,item:value,error:''})}catch(e){if(ticket===request.current)setPreview({key:previewKey,item:null,error:(e as Error).message})}}
 const pages=Math.max(1,Math.ceil(items.length/12)),currentPage=Math.min(page,pages)
 return <section className="research-drafts" aria-label="历史草稿"><div className="research-drafts-intro"><FileClock aria-hidden="true"/><p>按章节查看已保存的编辑记录。草稿修订与正式业务版本分别留存。</p></div>
  {nodes.length>0?<Select label="草稿所属章节" disabled={busy} value={chapter.id} onValueChange={value=>{request.current++;setChosen(value);setPreview(null);setConfirm(false);setPage(1);setMessage('')}} options={nodes.map(n=>({value:n.id,label:n.title}))}/>:<p className="research-drafts-empty">暂无可查看的章节编辑记录。</p>}
  {message&&<p role="status" className="text-sm text-primary">{message}</p>}
  {activePreview?<><Button variant="link" className="justify-self-start" onClick={()=>{request.current++;setPreview(null)}}><ArrowLeft/>返回草稿列表</Button>{activePreview.error?<p role="alert" className="text-sm text-destructive">{activePreview.error}</p>:!activePreview.item?<p role="status" className="text-sm text-muted-foreground">正在读取历史草稿…</p>:<><header className="research-draft-preview-heading"><h3>{activePreview.item.title}</h3><p>修订 {activePreview.item.revision} · {date(activePreview.item.created)} · 只读预览</p></header><DocumentContentFrame><div className="research-draft-preview research-draft-preview-framed">{activePreview.item.content&&(researchDocumentIsEmpty(withResearchInstructions(activePreview.item.content,activePreview.item.requirements))?<p className="research-empty-chapter">暂无内容</p>:<NativeResearchEditor key={activePreview.item.id} id={'draft-'+activePreview.item.id} owner={owner} value={withResearchInstructions(activePreview.item.content,activePreview.item.requirements)} editable={false} onChange={()=>{}}/>)}</div></DocumentContentFrame>{onRestore?<Button className="justify-self-start" variant="outline" disabled={busy} onClick={()=>{setRestoreError('');setConfirm(true)}}><RotateCcw/>恢复此草稿</Button>:<p className="text-xs text-muted-foreground">当前为只读状态，不可恢复历史草稿。</p>}</> }</>:loading?<p role="status" className="research-drafts-empty">正在读取章节编辑记录…</p>:error?<div role="alert" className="grid gap-3 text-sm text-destructive"><p>{error}</p><Button variant="outline" className="justify-self-start" onClick={()=>setRetry(v=>v+1)}>重新读取草稿</Button></div>:chapter&&<>{items.length?<><p className="research-drafts-count">共 {items.length} 份草稿 · 最新修订在前</p><ol className="research-draft-list">{items.slice((currentPage-1)*12,currentPage*12).map(item=><li key={item.id}><Button variant="ghost" className="research-draft-item" onClick={()=>void show(item)} aria-label={`查看修订 ${item.revision}：${item.title}`}><div><strong>修订 {item.revision}</strong><span>{names[item.kind]||'编辑记录'}</span>{item.revision===chapter.revision&&<span>当前已保存</span>}</div><p>{item.title}</p><time>{date(item.created)}</time></Button></li>)}</ol>{pages>1&&<nav aria-label="历史草稿分页" className="research-drafts-pagination"><Button size="sm" variant="outline" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>上一页</Button><span>{currentPage} / {pages}</span><Button size="sm" variant="outline" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>下一页</Button></nav>}</>:<p className="research-drafts-empty">此章节暂无已保存的历史草稿。</p>}</>}
  <Dialog open={confirm} onOpenChange={value=>{if(!busy)setConfirm(value)}}><DialogContent><DialogHeader><DialogTitle>恢复这份历史草稿？</DialogTitle><DialogDescription>将先保存当前编辑内容，再恢复此章节的标题、填写要求和正文。既有修订记录保留，其他章节不变。</DialogDescription></DialogHeader>{restoreError&&<p role="alert" className="text-sm text-destructive">{restoreError}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setConfirm(false)}>取消</Button><Button disabled={busy||!onRestore||!activePreview?.item} onClick={()=>{if(!onRestore||!activePreview?.item)return;setBusy(true);setMessage('');void onRestore(chapter.id,activePreview.item.id).then(()=>{setConfirm(false);setPreview(null);setPage(1);setRetry(v=>v+1);setMessage('已恢复历史草稿，当前内容与原修订均已保留。')}).catch(e=>setRestoreError(e.message)).finally(()=>setBusy(false))}}>{busy?'正在恢复…':'确认恢复草稿'}</Button></DialogFooter></DialogContent></Dialog>
 </section>
}
