import { Form } from 'radix-ui'
import { PageHeader } from '@capability-ui/page-header'
import { PageSearch } from '@capability-ui/page-search'
import { downloadJson } from '@/lib/download'
import {StatusBadge} from '@capability-ui/status-badge'
import {ReviewStage} from '@capability-ui/review-stage'
import {ReviewStatusBadge} from '@capability-ui/review-status-badge'
import {ReviewRecordCard} from '@capability-ui/review-record-card'
import { useCallback,useEffect,useLayoutEffect,useRef,useState } from 'react'
import { ClipboardCheck,ArrowLeft,FileText,History,Inbox,CheckCheck,CircleCheck,CircleX,FlaskConical,FolderKanban,ChevronLeft,ChevronRight,RefreshCw,PanelLeftClose,PanelLeftOpen } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { BusyLabel, LoadingIndicator } from '@capability-ui/loading-indicator'
import { Input } from '@capability-ui/input'
import { Select } from '@capability-ui/select'
import { Card,CardHeader,CardTitle,CardContent } from '@capability-ui/card'
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter } from '@capability-ui/dialog'
import { Textarea } from '@capability-ui/textarea'
import { platformApi,type PlatformAccount } from '@/lib/platform-api'
import { REVIEW_API,reviewPost,statusName,type Review,type ReviewRow,type Minutes } from '@/lib/reviews'
import type { LeaveGuard } from './templates-page'
import {researchParams,returnResearch} from '@/lib/research-navigation'
import {DossierOutput} from './dossier/dossier-tools'
import {TaskReviewArtifact} from './task-review-artifact'
import {ArtifactContent} from './task-artifacts'
import './reviews-page.css'
const blank=():Minutes=>({date:new Date().toLocaleDateString('sv-SE'),attendees:'',body:'',outcome:'',disposition:'',remediation:''})
const outcomeName=(m:Minutes)=>m.outcome==='fail'?'未通过，继续优化':`通过，${({final:'转最终评审',planning:'转企划',establish:'正式立项',end:'任务结束'} as Record<string,string>)[m.disposition]||'处置未记录'}`
const completedReview=(r:ReviewRow)=>r.status==='submitted'&&(r.outcome==='pass'||r.outcome==='fail')
const inCategory=(r:ReviewRow,category:string)=>category==='all'||(category==='completed'?completedReview(r):category==='pass'||category==='fail'?completedReview(r)&&r.outcome===category:r.kind===category||r.status===category||r.level===category)

const reviewRoute=/^#planning\/reviews(?:\/([a-f0-9]+))?(?:\?.*)?$/
function reviewContext(){
 const context=researchParams(),sourceProject=context.get('research'),sourceVersion=context.get('version'),returnToken=context.get('list')
 const routeSuffix=sourceProject&&sourceVersion&&returnToken?'?'+new URLSearchParams({research:sourceProject,version:sourceVersion,list:returnToken}).toString():''
 return {sourceProject,sourceVersion,returnToken,routeSuffix}
}

export function ReviewsPage({account,registerGuard}:{account:PlatformAccount;registerGuard:(g:LeaveGuard|null)=>void}){
 const {sourceProject,sourceVersion,returnToken,routeSuffix}=reviewContext()
 const activeHash=useRef(location.hash)
 const replaceRoute=useCallback((hash:string)=>{
  history.replaceState(null,'',hash)
  activeHash.current=location.hash
 },[])
 const [items,setItems]=useState<ReviewRow[]>([]),[review,setReview]=useState<Review|null>(null),[form,setForm]=useState<Minutes>(blank),[dirty,setDirty]=useState(false)
 const [query,setQuery]=useState(''),[category,setCategory]=useState('pending')
 const [editing,setEditing]=useState(false)
 const [listFailed,setListFailed]=useState(false)
 const [listPage,setListPage]=useState({filter:'',limit:50}),[navCollapsed,setNavCollapsed]=useState(false),[loading,setLoading]=useState(true)
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[tab,setTab]=useState('minutes'),[action,setAction]=useState(''),[leaving,setLeaving]=useState(false),[materialOpen,setMaterialOpen]=useState(false)
 const [windowId]=useState(()=>{const id=sessionStorage.getItem('qihbg-review-window')||crypto.randomUUID();sessionStorage.setItem('qihbg-review-window',id);return id})
 const pendingLeave=useRef<((v:boolean)=>void)|null>(null),latest=useRef({dirty,busy}),operation=useRef(false),detailPane=useRef<HTMLDivElement|null>(null)
 useLayoutEffect(()=>{latest.current={dirty,busy}},[dirty,busy])
 useLayoutEffect(()=>{detailPane.current?.scrollTo({top:0})},[review?.id,tab,error,notice])
 const key=useCallback((id:string)=>`qihbg:review:${account.id}:${id}:${windowId}`,[account.id,windowId])
 const refresh=useCallback(async()=>{
  try{
   const {sourceProject,sourceVersion}=reviewContext()
   const scope=sourceProject&&sourceVersion?'?'+new URLSearchParams({project:sourceProject,version:sourceVersion}).toString():''
   const {items:rows}=await platformApi<{items:ReviewRow[]}>(REVIEW_API+scope)
   setItems(rows)
   setListFailed(false)
   return rows
  }catch(e){
   setListFailed(true)
   setItems([])
   throw e
  }finally{setLoading(false)}
 },[])
 const accept=useCallback((r:Review)=>{setReview(r);setEditing(false);setDirty(false);setForm({...blank(),...(r.minutes||r.draft)});try{localStorage.removeItem(key(r.id))}catch{/* server result is confirmed */}},[key])
 const load=useCallback(async(id:string)=>{
  const {sourceProject,sourceVersion}=reviewContext()
  const r=await platformApi<Review>(`${REVIEW_API}/${id}${sourceVersion?'?version='+sourceVersion:''}`)
  if(r.id!==id)throw Error('评审记录不匹配，请重新读取。')
  if(sourceProject&&r.project!==sourceProject)throw Error('评审不属于此调研项目。')
  setReview(r);setEditing(false);setForm({...blank(),...(r.minutes||r.draft)});setDirty(false);setTab('minutes');setError('');setNotice('')
  try{const local=localStorage.getItem(key(id));if(local&&r.minutesEditable!==false){const copy=JSON.parse(local);setForm({...blank(),...copy,...(r.minutes?{outcome:r.minutes.outcome,disposition:r.minutes.disposition}:{})});setEditing(r.status!=='pending');setDirty(true);setNotice('已恢复本机尚未确认保存的纪要，请核对后保存。')}}catch{setError('本机纪要副本无法读取。')}
 },[key])
 const guard=useCallback(async()=>{
  const s=latest.current;if(s.busy||operation.current||pendingLeave.current)return false
  if(!s.dirty)return true
  setLeaving(true);return new Promise<boolean>(resolve=>{pendingLeave.current=resolve})
 },[])
 useEffect(()=>{
  let frame=0
  registerGuard(async()=>{
   const allowed=await guard()
   // App restores the page root after cancelling a cross-page hash change.
   if(!allowed&&location.hash!==activeHash.current){
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{
     if(location.hash==='#planning/reviews')replaceRoute(activeHash.current)
    })
   }
   return allowed
  })
  const before=(e:BeforeUnloadEvent)=>{if(latest.current.dirty)e.preventDefault()}
  window.addEventListener('beforeunload',before)
  return()=>{cancelAnimationFrame(frame);registerGuard(null);window.removeEventListener('beforeunload',before);pendingLeave.current?.(false)}
 },[registerGuard,guard,replaceRoute])
 const run=useCallback(async(fn:()=>Promise<unknown>)=>{
  if(operation.current)return
  operation.current=true
  setBusy(true);setError('');setNotice('')
  try{await fn()}catch(e){setError((e as Error).message)}
  finally{operation.current=false;setBusy(false)}
 },[])
 const readRoute=useCallback(async()=>{
  const initial=location.hash
  const id=initial.match(reviewRoute)?.[1]
  const {sourceProject,sourceVersion,routeSuffix}=reviewContext()
  const rows=await refresh()
  if(location.hash!==initial)return
  if(id){
   const selected=rows.find(r=>r.id===id)
   if(selected)setCategory(completedReview(selected)?'completed':selected.status==='pending'?'pending':'all')
   await load(id)
  }else if(window.matchMedia('(min-width: 901px)').matches){
   const first=rows.find(r=>r.status==='pending'&&(!sourceProject||r.project===sourceProject&&`${r.major}.${r.minor}`===sourceVersion))
   if(first){
    await load(first.id)
    if(location.hash===initial)replaceRoute(`#planning/reviews/${first.id}${routeSuffix}`)
   }
  }
 },[refresh,load,replaceRoute])
 const clearSelection=useCallback(()=>{
  setReview(null);setDirty(false);setEditing(false);setForm(blank())
  setMaterialOpen(false);setAction('')
 },[])
 useEffect(()=>{
  let active=true
  queueMicrotask(()=>{if(active)void run(readRoute)})
  const follow=async()=>{
   const target=location.hash,match=target.match(reviewRoute)
   if(!match||target===activeHash.current)return
   setMaterialOpen(false);setAction('')
   // Keep the original address while the user decides whether to save that draft.
   if(latest.current.dirty||latest.current.busy||operation.current||pendingLeave.current)replaceRoute(activeHash.current)
   if(!await guard())return
   if(target.split('?')[1]!==activeHash.current.split('?')[1])setLoading(true)
   replaceRoute(target)
   clearSelection()
   if(match[1])await run(readRoute)
   else{setCategory('pending');await run(refresh)}
  }
  window.addEventListener('hashchange',follow)
  return()=>{active=false;window.removeEventListener('hashchange',follow)}
 },[refresh,readRoute,run,guard,replaceRoute,clearSelection])
 const change=(patch:Partial<Minutes>)=>{const next={...form,...patch};setForm(next);setDirty(true);try{if(review)localStorage.setItem(key(review.id),JSON.stringify(next))}catch{setError('本机副本保存失败，请先下载纪要副本。')}}
 const writeMinutes=async(action:'draft'|'edit'|'confirm'|'withdraw')=>{
  const savingOnExit=leaving&&pendingLeave.current&&(action==='draft'||action==='edit')
  if(!review||review.id!==activeHash.current.match(reviewRoute)?.[1]||(!savingOnExit&&location.hash!==activeHash.current)){
   throw Error('评审已切换，请重新读取后再操作。')
  }
  accept(await reviewPost<Review>(`/${review.id}`,{action,revision:review.revision,minutes:form,...(action==="confirm"||action==="withdraw"?{subjectRevision:review.subject.revision,artifact:review.artifact,projectRevision:review.snapshot.dossier?.revision}:{})},account.id))
 }
 const draft=async()=>{if(!review)return;await writeMinutes(review.status==='pending'?'draft':'edit');setNotice(review.status==='pending'?'纪要草稿已保存，流程未推进。':'纪要修改已保存，编辑记录已保留，业务版本不变。')}
 const answer=(v:boolean)=>{setLeaving(false);pendingLeave.current?.(v);pendingLeave.current=null}
 const download = () => downloadJson('评审纪要副本.json', form)
 const back=async()=>{
  if(!await guard())return
  if(returnToken){returnResearch(returnToken);return}
  clearSelection();replaceRoute('#planning/reviews')
  await run(refresh)
 }
 const open=async(id:string)=>{if(await guard())await run(async()=>{await load(id);replaceRoute(`#planning/reviews/${id}${routeSuffix}`)})}
 const pending=review?.status==='pending'&&!review.subject.archived
 const options=review?.level==='internal'?[{value:'final',label:'通过，转最终评审'}]:review?.kind==='research'?(review.subject.unified?[{value:'planning',label:'通过，转企划'},{value:'end',label:'通过，任务结束'}]:[{value:'end',label:'通过，任务结束'}]):[{value:'establish',label:'通过，正式立项'},{value:'end',label:'通过，任务结束'}]
 const validItems=items.filter(r=>r.status!=='withdrawn'&&(!sourceProject||r.project===sourceProject&&`${r.major}.${r.minor}`===sourceVersion))
 const rows=validItems.filter(r=>inCategory(r,category)&&r.name.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()))
 const filterKey=[query,category].join(':')
 const limit=listPage.filter===filterKey?listPage.limit:50
 const selectedIndex=rows.findIndex(r=>r.id===review?.id)
 const filters=[
  {heading:'评审状态',label:'按评审状态筛选',options:[
   {id:'pending',label:'待评审',icon:ClipboardCheck},{id:'completed',label:'已完成评审',icon:CheckCheck},{id:'all',label:'全部评审',icon:Inbox}]},
  {heading:'业务分类',label:'按业务筛选',options:[
   {id:'research',label:'调研评审',icon:FlaskConical},{id:'planning',label:'企划评审',icon:FolderKanban}]},
  {heading:'评审级别',label:'按评审级别筛选',options:[
   {id:'internal',label:'内部评审',icon:ClipboardCheck},{id:'final',label:'最终评审',icon:CheckCheck}]},
  {heading:'评审结果',label:'按进度筛选',options:[
   {id:'pass',label:'已通过',icon:CircleCheck},{id:'fail',label:'未通过',icon:CircleX}]},
 ]
 const filterOptions=filters.flatMap(group=>group.options.map(({id,label})=>({value:id,label})))
 return <div className="capability-page reviews-workspace"><PageHeader title="评审项目"/><section className="reviews-page" data-selected={!!review} data-nav-collapsed={navCollapsed} aria-label="评审项目">
  <aside className="reviews-folders" aria-label="评审分类">
   {filters.map(group=><nav key={group.label} className="reviews-folder-group" aria-label={group.label}>
    <p className="reviews-nav-label">{group.heading}</p>
    {group.options.map(f=><Button key={f.id} variant="ghost" className="reviews-folder" aria-pressed={category===f.id} onClick={()=>setCategory(f.id)}>
     <f.icon/><span>{f.label}</span>
     <span className="reviews-folder-count">{loading||listFailed?'—':validItems.filter(r=>inCategory(r,f.id)).length}</span>
    </Button>)}
   </nav>)}
   <div className="reviews-nav-note"><FileText size={18}/><p>列表仅显示最新评审<br/>过往记录见历次评审</p></div>
  </aside>
  <section className="reviews-inbox" aria-label="评审记录列表" aria-busy={loading}>
   <header className="reviews-inbox-heading"><div className="flex items-center gap-2"><Button size="icon-sm" variant="ghost" className="reviews-nav-toggle" aria-label={navCollapsed?'展开评审分类':'收起评审分类'} onClick={()=>setNavCollapsed(v=>!v)}>{navCollapsed?<PanelLeftOpen/>:<PanelLeftClose/>}</Button><Select label="评审分类" value={category} onValueChange={setCategory} options={filterOptions}/></div>
    <span>{!loading&&!listFailed&&`${rows.length} 条记录`}</span>
    <Button variant="ghost" size="icon-sm" aria-label="刷新列表" title="刷新列表" disabled={busy||loading} onClick={()=>void run(!review&&listFailed?readRoute:refresh)}><RefreshCw className={busy?'animate-spin':''}/></Button>
   </header>
   <PageSearch className="reviews-search" aria-label="搜索评审项目" placeholder="搜索产品名称…" value={query} onChange={e=>setQuery(e.target.value)}/>
   {error&&!review&&!listFailed&&<div role="alert" className="reviews-message reviews-error">{error}<Button variant="ghost" size="sm" disabled={busy} onClick={()=>void run(readRoute)}>重新读取服务器</Button></div>}
   <div className="reviews-records" role="region" aria-label="评审项目列表" tabIndex={0}>
    {listFailed?<div className="reviews-list-empty" role="alert">评审列表读取失败<Button variant="outline" disabled={busy} onClick={()=>void run(review?refresh:readRoute)}>重试</Button></div>:loading?<div className="reviews-list-empty"><LoadingIndicator label="正在载入评审…"/></div>:!rows.length?<div className="reviews-list-empty"><Inbox size={28}/><strong>{validItems.length?'暂无符合条件的评审':'暂无评审记录'}</strong><p>{validItems.length?'试试其他分类或产品名称。':'从调研或企划项目提交材料后，评审会显示在这里。'}</p>{!!validItems.length&&<Button variant="outline" onClick={()=>{setQuery('');setCategory('all')}}>清除筛选</Button>}</div>:<ul>{rows.slice(0,limit).map(r=><li key={r.id}><ReviewRecordCard name={r.name} version={`V${r.major}.${r.minor}`} result={completedReview(r)?outcomeName({outcome:r.outcome,disposition:r.disposition||''} as Minutes):statusName(r.status)} outcome={completedReview(r)?r.outcome as 'pass'|'fail':undefined} status={r.status} level={r.level} kind={r.kind==='research'?'调研评审':'企划评审'} created={r.created} selected={review?.id===r.id} archived={!!r.archived} disabled={busy} onOpen={()=>void open(r.id)}/></li>)}</ul>}
    {rows.length>limit&&<Button className="reviews-load-more" variant="outline" onClick={()=>setListPage({filter:filterKey,limit:limit+50})}>加载更多（剩余 {rows.length-limit} 条）</Button>}
   </div>
   {!loading&&!listFailed&&<footer className="reviews-list-footer"><span className="reviews-status-dot"/>{validItems.filter(r=>r.status==='pending').length} 项待评审<span>共 {validItems.length} 条记录</span></footer>}
  </section>
  <section className="reviews-detail" aria-label="评审详情">
   <div ref={detailPane} className="reviews-paper">
   <header className="reviews-detail-toolbar"><div className="flex items-center gap-1"><Button variant="ghost" className="reviews-back" disabled={busy||!review} onClick={()=>void back()}><ArrowLeft/>{returnToken?'返回调研项目':'返回评审列表'}</Button></div><div className="flex items-center gap-1"><Button variant="ghost" size="icon-sm" aria-label="上一条评审" disabled={busy||selectedIndex<=0} onClick={()=>void open(rows[selectedIndex-1].id)}><ChevronLeft/></Button><Button variant="ghost" size="icon-sm" aria-label="下一条评审" disabled={busy||selectedIndex<0||selectedIndex>=rows.length-1} onClick={()=>void open(rows[selectedIndex+1].id)}><ChevronRight/></Button></div></header>
   {error&&review&&<div role="alert" className="reviews-message reviews-error">{error}<Button variant="ghost" size="sm" disabled={busy} onClick={async()=>{if(await guard())void run(async()=>{await refresh();if(review)await load(review.id)})}}>重新读取服务器</Button></div>}
   {notice&&<p role="status" className="reviews-message">{notice}</p>}
   {review?<>
    <header className="reviews-subject">
     <div className="reviews-subject-heading"><h2>{review.name}</h2><span className="reviews-subject-version" aria-label={`业务版本 V${review.major}.${review.minor}`}>V{review.major}.{review.minor}</span><ReviewStatusBadge status={review.status} level={review.level} outcome={review.minutes?.outcome}>{review.minutes?outcomeName(review.minutes):statusName(review.status)}</ReviewStatusBadge></div>
     <div className="reviews-subject-meta"><span>{review.kind==='research'?'调研评审':'企划评审'} · <ReviewStage variant="badge" level={review.level}/></span><div className="reviews-project-links">{(review.kind==='research'||review.engine==='planning_center')&&<Button variant="link" disabled={busy} onClick={()=>setMaterialOpen(true)}><FileText/>预览评审材料</Button>}{review.kind==='research'?<><Button variant="link" disabled={busy} onClick={async()=>{if(await guard())location.hash=`planning/research/${review.project}`}}>进入对应项目<ChevronRight/></Button></>:review.engine==='planning_center'?<><Button variant="link" disabled={busy} onClick={async()=>{if(await guard())location.hash=`planning/center/${review.project}`}}>进入企划工作台<ChevronRight/></Button>{review.snapshot?.linkedPublication&&<Button variant="link" disabled={busy} onClick={async()=>{if(await guard())location.hash=`planning/outputs/${review.snapshot.linkedPublication!.id}`}}>查看关联调研</Button>}</>:<><span className="text-xs text-muted-foreground">历史十二维企划（只读）</span>{review.flow!==review.project&&<Button variant="link" disabled={busy} onClick={async()=>{if(await guard())location.hash=`planning/research/${review.flow}`}}>查看调研来源</Button>}</>}{review.kind==='research'&&review.status==='submitted'&&review.minutes?.outcome==='pass'&&review.latestPublicationId&&<Button variant="link" disabled={busy} onClick={async()=>{if(await guard())location.hash=`planning/tasks?create=planning&link=${review.latestPublicationId}`}}>去新建关联企划<ChevronRight/></Button>}</div></div>
     {review.engine==='dossier'&&<p className="text-sm text-muted-foreground">评审人员与项目负责人为同一人。</p>}
     {!listFailed&&selectedIndex<0&&<p className="reviews-filter-note">当前评审不在左侧筛选结果中。</p>}
    </header>
    <nav className="reviews-tabs" aria-label="评审详情视图">{[{id:'minutes',label:'会议纪要',icon:FileText},{id:'history',label:'历次评审',icon:History}].map(t=><Button key={t.id} variant="ghost" aria-pressed={tab===t.id} onClick={()=>setTab(t.id)}><t.icon/>{t.label}</Button>)}<span className="reviews-save-state"><StatusBadge domain="feedback" value={dirty?'dirty':pending?'draft':'saved'}/></span></nav>
    <div className="reviews-detail-body" key={review.id+tab}>
   {tab==='history'?<Card><CardHeader><CardTitle><History className="inline mr-2"/>历次评审</CardTitle></CardHeader><CardContent><div className="grid gap-4">{review.history.map(r=><section key={r.id} className="reviews-history-item"><div className="reviews-history-heading"><span>V{r.major}.{r.minor} · <ReviewStage level={r.level}/> · {statusName(r.status)} · {new Date(r.created).toLocaleString('zh-CN')}</span><Button variant="outline" disabled={busy||r.id===review.id} onClick={()=>void open(r.id)}>查看纪要</Button></div><details className="reviews-edit-history"><summary>纪要编辑记录（{r.edits?.length||0}）</summary>{r.edits?.length?<ol>{r.edits.map(edit=><li key={edit.id}><div className="reviews-edit-meta"><strong>{({draft:'保存草稿',confirm:'提交纪要',edit:'编辑纪要'} as Record<string,string>)[edit.action]||edit.action}</strong><span>修改人：{edit.actor_name}</span><time dateTime={edit.created}>{new Date(edit.created).toLocaleString('zh-CN')}</time></div>{(['date','attendees','body','remediation','outcome','disposition'] as const).filter(k=>edit.before[k]!==edit.after[k]).map(k=><details key={k} className="reviews-edit-diff"><summary>{({date:'评审日期',attendees:'参会人员',body:'会议纪要正文',remediation:'整改要求',outcome:'评审结论',disposition:'通过后处置'})[k]}</summary><div><section><span>修改前</span><p>{edit.before[k]||'（空）'}</p></section><section><span>修改后</span><p>{edit.after[k]||'（空）'}</p></section></div></details>)}</li>)}</ol>:<p>暂无编辑记录；首次修改时将保留修改前内容。</p>}</details></section>)}</div></CardContent></Card>:<section className="reviews-minutes" aria-label="会议纪要">
    {pending||editing?<Form.Root id="reviews-minutes-form" className="reviews-form" aria-busy={busy} onSubmit={e=>{e.preventDefault();if(pending)setAction('confirm');else void run(draft)}}><fieldset disabled={busy} className="reviews-form-fields"><div className="reviews-form-row"><label>评审日期<Input type="date" aria-label="评审日期" value={form.date} onChange={e=>change({date:e.target.value})}/></label><label>参会人员<Input aria-label="参会人员" maxLength={2000} placeholder="填写参会人员" value={form.attendees} onChange={e=>change({attendees:e.target.value})}/></label></div><label className="reviews-minutes-label">会议纪要正文<Textarea className="reviews-minutes-input" aria-label="会议纪要正文" rows={7} placeholder="记录讨论要点、评审意见与决策依据…" maxLength={100000} value={form.body} onChange={e=>change({body:e.target.value})}/></label>{pending?<div className="reviews-form-row reviews-decision-fields"><label>评审结论<Select disabled={busy} label="评审结论" value={form.outcome||'unset'} onValueChange={v=>change({outcome:v==='unset'?'':v,disposition:v==='pass'&&review.level==='internal'?'final':''})} options={[{value:'unset',label:'请选择结论'},{value:'pass',label:'通过'},{value:'fail',label:'不通过'}]}/></label>{form.outcome==='pass'&&<label>通过后处置<Select disabled={busy} label="通过后处置" value={form.disposition||'unset'} onValueChange={v=>change({disposition:v==='unset'?'':v})} options={[{value:'unset',label:'请选择处置'},...options]}/></label>}</div>:review.minutes?<p className="reviews-locked-outcome">已生效结论：{outcomeName(review.minutes)}（保留原结论与处置）</p>:<p className="reviews-locked-outcome">历史无效评审，仅编辑保留的纪要，不推进流程。</p>}</fieldset><details className="reviews-more-actions"><summary>更多操作</summary>{pending&&review.subject.unified&&review.level==='internal'&&<Button type="button" variant="outline" disabled={busy} onClick={()=>setAction('withdraw')}>撤回内部评审</Button>}<Button type="button" variant="ghost" onClick={download}>下载纪要副本</Button></details><p className="text-sm text-muted-foreground">{pending?'草稿不推进流程。确认提交才使评审结论生效。':'修改保存后在历次评审保留前后内容，不改变业务版本或流程。'}</p></Form.Root>:<div className="reviews-minutes-reading">{review.minutes?<><p className="reviews-minutes-metadata">{review.minutes.date} · 参会人员：{review.minutes.attendees}</p><p className="reviews-minutes-content">{review.minutes.body}</p>{review.minutes.remediation&&<p className="whitespace-pre-wrap">整改要求：{review.minutes.remediation}</p>}<Button variant="outline" className="justify-self-start" disabled={busy||review.minutesEditable===false} onClick={()=>setEditing(true)}>编辑会议纪要</Button></>:<><p>{review.subject.archived?'项目已归档，请先恢复归档再处理。':'本次为历史无效评审，纪要仅作历史留存。'}</p><p className="whitespace-pre-wrap">{review.draft.body||'未填写纪要正文'}</p>{review.status==='withdrawn'&&<Button variant="outline" className="justify-self-start" disabled={busy||review.minutesEditable===false} onClick={()=>setEditing(true)}>编辑会议纪要</Button>}</>}{review.corrections.map(c=><div key={c.id} className="rounded border p-3"><span className="text-sm text-muted-foreground">追加更正 · {new Date(c.created).toLocaleString('zh-CN')}</span><p className="whitespace-pre-wrap">{c.body}</p></div>)}</div>}
    {pending&&review.subject.unified&&<details className="reviews-output-settings" key={review.id} open={review.kind==='planning'&&!review.artifact||undefined}><summary>评审成果设置{review.kind==='planning'&&!review.artifact&&<span>请先指定最终成果</span>}</summary>{review.engine==='dossier'?<DossierOutput owner={account.id} subject={review.subject} artifact={review.artifact} onChanged={()=>void platformApi<Review>(REVIEW_API+'/'+review.id).then(next=>setReview(cur=>cur?.id===next.id?next:cur)).catch(e=>setError(e.message))}/>:<TaskReviewArtifact review={review} onChanged={()=>void platformApi<Review>(`${REVIEW_API}/${review.id}`).then(next=>setReview(current=>current?.id===next.id?{...current,artifact:next.artifact,pcExports:next.pcExports,snapshot:next.snapshot}:current)).catch(e=>setError(e.message))}/>}</details>}
   </section>}
    </div>
   </>:busy?<div className="reviews-detail-empty"><LoadingIndicator label="正在读取评审…"/></div>:listFailed||error?<div className="reviews-detail-empty"><h2>暂时无法显示评审</h2><p>请在左侧重试，读取成功后再编辑纪要。</p></div>:<div className="reviews-detail-empty"><span><ClipboardCheck size={30}/></span><h2>从左侧选择一条评审</h2><p>记录会议讨论，填写并提交评审结论。</p><div><span><FileText/>会议纪要</span><span><History/>历次记录</span></div></div>}
   </div>
   {review&&tab==='minutes'&&(pending||editing)&&<div className="reviews-form-actions"><Button type="button" variant="outline" disabled={busy} onClick={()=>void run(draft)}><BusyLabel busy={busy} busyText="正在保存…">{pending?'保存纪要草稿':'保存纪要修改'}</BusyLabel></Button>{pending&&<Button type="submit" form="reviews-minutes-form" disabled={busy}><BusyLabel busy={busy} busyText="正在提交…">确认纪要及结论</BusyLabel></Button>}</div>}
  </section>
  {review&&<Dialog key={review.id} open={!!action} onOpenChange={v=>{if(!busy&&!v)setAction('')}}><DialogContent><DialogHeader><DialogTitle>{action==='withdraw'?'撤回内部评审':'确认提交纪要及结论'}</DialogTitle><DialogDescription>{action==='withdraw'?'撤回后返回原阶段，保留已保存纪要。':'本次确认将按结论推进流程或退回整改。请核对材料、纪要与处置。'}</DialogDescription></DialogHeader><p className="break-words">{review.name} · V{review.major}.{review.minor}</p><p>{form.outcome?outcomeName(form):'尚未选择结论'}</p>{error&&<p role="alert" className="text-destructive">{error}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setAction('')}>取消</Button><Button disabled={busy} onClick={()=>void run(async()=>{const isWithdraw=action==='withdraw';await writeMinutes(isWithdraw?'withdraw':'confirm');setAction('');await refresh();const msg=isWithdraw?'已撤回内部评审。':'纪要和结论已生效。';setNotice(msg)})}><BusyLabel busy={busy} busyText="正在提交…">确认</BusyLabel></Button></DialogFooter></DialogContent></Dialog>}
  <Dialog open={leaving} onOpenChange={v=>{if(!v)answer(false)}}><DialogContent><DialogHeader><DialogTitle>纪要尚未保存</DialogTitle><DialogDescription>保存纪要后离开，或下载副本保留当前修改。</DialogDescription></DialogHeader>{error&&<p role="alert" className="text-destructive">{error}</p>}<DialogFooter><Button variant="outline" onClick={()=>answer(false)}>继续编辑</Button><Button variant="outline" onClick={()=>{download();setDirty(false);answer(true)}}>下载副本并离开</Button><Button disabled={busy} onClick={()=>void run(async()=>{await draft();answer(true)})}>{review?.status==='pending'?'保存草稿并离开':'保存修改并离开'}</Button></DialogFooter></DialogContent></Dialog>
  {review&&<Dialog key={'material-'+review.id} open={materialOpen} onOpenChange={setMaterialOpen}><DialogContent className="reviews-material max-w-none! overflow-y-auto"><DialogHeader><DialogTitle>{review.name} · V{review.major}.{review.minor}</DialogTitle><DialogDescription>{review.liveMaterial?'当前评审稿只读预览（终审通过后固化）':'已固化评审材料 · 只读'}</DialogDescription></DialogHeader><ArtifactContent value={review.snapshot} owner={account.id} live={review.liveMaterial}/></DialogContent></Dialog>}
 </section></div>
}
