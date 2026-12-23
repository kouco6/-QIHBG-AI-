import { formatListTime as date, formatListDate as createdDate } from '@/lib/format-time'
import {PageSearch} from '@capability-ui/page-search'
import {ProjectLibraryPanel} from '@capability-ui/project-library'
import {StatusDot,StatusBadge} from '@capability-ui/status-badge'
import {statusLabel} from '@capability-ui/status-catalog'
import {ReviewStage} from '@capability-ui/review-stage'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { Select } from '@capability-ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@capability-ui/dialog'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@capability-ui/dropdown-menu'
import { NestedTable, type NestedTableProps } from '@capability-table/data-table'
import { WorkflowActions } from './workflow-actions'
import { platformApi } from '@/lib/platform-api'
import { REVIEW_API, reviewPost, type Workflow, type WorkflowInfo, type Minutes } from '@/lib/reviews'
import { initialResearchList, readResearchList, saveResearchList, researchParams, rememberResearchReturn, researchDetailLink, researchReviewLink, type ResearchListState } from '@/lib/research-navigation'

export type ResearchProjectSummary = { workflow?:Workflow|null; id:string; name:string; planning_project_id:string|null; revision:number; updated:string; created:string; history_count?:number; review_id?:string|null; library_archived?:number; deleted?:number; deleted_at?:string|null; node_count?:number }
type HistoryVersion = {major:number;minor:number;created:string;review:{id:string;level:string;status:string;minutes:Minutes|null}|null}
const stage = (s?:Workflow|null) => s?.state==='internal'?'internal':s?.state==='final'?'final':s&&['ended','established','transferred'].includes(s.state)?'done':'content'
function scrollTarget(root:HTMLElement|null):Element { let node=root?.parentElement;while(node){if(/auto|scroll/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight)return node;node=node.parentElement}return document.scrollingElement||document.documentElement }
const names:Record<string,string> = Object.fromEntries(['content','internal','final','done'].map(s=>[s,statusLabel('research-stage',s)]))
export function ResearchProjectLibrary({owner,items,busy,onChanged,formal}:{formal?:{token:string;rename:(id:string)=>void};owner:string;items:ResearchProjectSummary[];busy:boolean;onChanged:()=>Promise<unknown>}) {
  const [token] = useState(()=>formal?.token||researchParams().get('return')||crypto.randomUUID())
  const [state,setState] = useState<ResearchListState>(()=>researchParams().has('return')?readResearchList(owner,token):initialResearchList())
  const [histories,setHistories] = useState<Record<string,HistoryVersion[]>>({})
  const [historyError,setHistoryError] = useState<Record<string,string>>({})
  const [submitting,setSubmitting] = useState<ResearchProjectSummary|null>(null)
  const [filing,setFiling] = useState<ResearchProjectSummary|null>(null),[filingRevision,setFilingRevision]=useState<number|null>(null),[filingBusy,setFilingBusy]=useState(false),[filingError,setFilingError]=useState('')
  useEffect(()=>{
    if(!filing)return
    let active=true
    void platformApi<WorkflowInfo>(`${REVIEW_API}/subjects/${filing.id}`).then(info=>{if(active)setFilingRevision(info.revision)}).catch(e=>{if(active)setFilingError(e.message)})
    return()=>{active=false}
  },[filing])
  const root=useRef<HTMLDivElement>(null), latest=useRef(state), restored=useRef(false)
  useLayoutEffect(()=>{latest.current=state},[state])
  useEffect(()=>{saveResearchList(owner,token,state)},[owner,token,state])
  useEffect(()=>{
    const target=scrollTarget(root.current)
    const save=()=>{ if(!restored.current)return;const next={...latest.current,scroll:target?.scrollTop||0};latest.current=next;saveResearchList(owner,token,next);setState(old=>old.scroll===next.scroll?old:{...old,scroll:next.scroll}) }
    target?.addEventListener('scroll',save,{passive:true});window.addEventListener('scroll',save,{passive:true})
    return()=>{target?.removeEventListener('scroll',save);window.removeEventListener('scroll',save)}
  },[owner,token])
  const loadHistory=(pid:string)=>{setHistoryError(old=>({...old,[pid]:''}));void platformApi<{items:HistoryVersion[]}>(`${REVIEW_API}/progress/${pid}/versions`).then(r=>setHistories(old=>({...old,[pid]:r.items}))).catch(e=>setHistoryError(old=>({...old,[pid]:e.message})))}
  useEffect(()=>{const pid=state.expanded;if(!pid)return;const frame=requestAnimationFrame(()=>loadHistory(pid));return()=>cancelAnimationFrame(frame)},[state.expanded,items])
  const rows=items.filter(p=>!p.deleted&&!p.workflow?.archived&&(state.status==='archived'?!!p.library_archived:!p.library_archived&&(state.status==='all'||stage(p.workflow)===state.status))&&p.name.toLocaleLowerCase().includes(state.query.trim().toLocaleLowerCase()))
  const patch=(value:Partial<ResearchListState>)=>setState(old=>({...old,...value}))
  const maxPage=Math.max(1,Math.ceil(rows.length/state.size)),page=Math.min(maxPage,state.page)
  const expanded=rows.some(p=>p.id===state.expanded&&!!p.history_count)?state.expanded:null
  useLayoutEffect(()=>{
    if(busy)return
    if(page!==state.page||expanded!==state.expanded){const frame=requestAnimationFrame(()=>setState(old=>({...old,page,expanded})));return()=>cancelAnimationFrame(frame)}
    if(restored.current)return
    if(expanded&&!histories[expanded]&&!historyError[expanded])return
    const frame=requestAnimationFrame(()=>{
      const target=scrollTarget(root.current)
      if(target)target.scrollTop=latest.current.scroll
      restored.current=true
    });return()=>cancelAnimationFrame(frame)
  },[busy,page,state.page,expanded,state.expanded,histories,historyError])
  const navigate=(hash:string)=>{saveResearchList(owner,token,latest.current);rememberResearchReturn(token);location.hash=hash}
  const openCurrent=(p:ResearchProjectSummary)=>navigate(researchDetailLink(token,p.id))
  const openReview=(p:ResearchProjectSummary)=>{if(p.review_id&&p.workflow)navigate(researchReviewLink(token,p.id,p.review_id,p.workflow.version.slice(1)))}
  const openFiling=(p:ResearchProjectSummary)=>{setFilingRevision(null);setFilingError('');setFiling(p)}
  const historyTable=(p:ResearchProjectSummary)=>{
    if(historyError[p.id])return <div role="alert">{historyError[p.id]}<Button variant="link" onClick={()=>loadHistory(p.id)}>重试</Button></div>
    return <NestedTable<HistoryVersion> label={`${p.name}历史版本`} rowKey={v=>`${v.major}.${v.minor}`} dataSource={histories[p.id]||[]} loading={!histories[p.id]} pagination={false} scroll={{x:690}} columns={[
      {title:'历史版本',dataIndex:'major',width:115,render:(_,v)=>`V${v.major}.${v.minor}`},
      {title:'评审类型',width:120,render:(_,v)=>v.review?<ReviewStage level={v.review.level}/>:'暂无评审'},
      {title:'评审结果',width:120,render:(_,v)=>v.review?.minutes?<StatusBadge domain="outcome" value={v.review.minutes.outcome}/>:v.review?'待评审':'暂无结果'},
      {title:'更新时间',dataIndex:'created',width:165,render:date},
      {title:'操作',width:170,render:(_,v)=><div className="flex flex-wrap gap-1"><Button size="sm" variant="link" onClick={()=>navigate(researchDetailLink(token,p.id,`${v.major}.${v.minor}`))}>调研详情</Button><Button size="sm" variant="link" disabled={!v.review} onClick={()=>{if(v.review)navigate(researchReviewLink(token,p.id,v.review.id,`${v.major}.${v.minor}`))}}>评审详情</Button></div>},
    ]}/>
  }
  const columns:NestedTableProps<ResearchProjectSummary>['columns']=[
    {title:'调研项目',dataIndex:'name',key:'name',sorter:true,sortOrder:state.sort==='name'?state.direction:null,width:300,render:(_,p)=><Button variant="link" className="capability-library-name h-auto! whitespace-normal! text-left justify-start px-0" onClick={()=>openCurrent(p)}>{p.name}</Button>},
    {title:'版本号',width:100,className:'capability-library-version',render:(_,p)=>p.workflow?.version||'—'},
    {title:'任务进度',width:125,render:(_,p)=><StatusDot domain="research-stage" value={stage(p.workflow)}/>},
    {title:'创建日期',dataIndex:'created',key:'created',width:140,className:'capability-library-date',sorter:true,sortOrder:state.sort==='created'?state.direction:null,render:createdDate},
    {title:'更新时间',dataIndex:'updated',key:'updated',width:170,className:'capability-library-date',sorter:true,defaultSortOrder:'descend',sortOrder:state.sort==='updated'?state.direction:null,render:date},
    {title:'操作',width:160,render:(_,p)=><div className="flex flex-wrap items-center gap-1">
      {formal&&stage(p.workflow)==='content'?<Button variant="link" size="sm" onClick={()=>openCurrent(p)}>进入调研</Button>:<Button variant="link" size="sm" onClick={()=>{if(stage(p.workflow)==='done')openFiling(p);else if(stage(p.workflow)==='content')setSubmitting(p);else openReview(p)}} disabled={!p.workflow||stage(p.workflow)==='done'&&p.library_archived===undefined||stage(p.workflow)!=='content'&&stage(p.workflow)!=='done'&&!p.review_id}>{stage(p.workflow)==='done'?(p.library_archived?'取消归档':'归档项目'):stage(p.workflow)==='content'?'发起评审':'查看评审'}</Button>}
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={'更多操作：'+p.name}><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
        {formal&&<DropdownMenuItem onSelect={()=>formal.rename(p.id)}>修改调研名称</DropdownMenuItem>}
        <DropdownMenuItem onSelect={()=>openCurrent(p)}>{stage(p.workflow)==='done'?'调研成果':'调研详情'}</DropdownMenuItem>{stage(p.workflow)==='done'&&<DropdownMenuItem disabled={!p.review_id} onSelect={()=>openReview(p)}>评审成果</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>},
  ]
  const sorted=[...rows].sort((a,b)=>String(a[state.sort as 'name'|'created'|'updated']).localeCompare(String(b[state.sort as 'name'|'created'|'updated']),'zh-CN',{numeric:true})*(state.direction==='descend'?-1:1))
  return <ProjectLibraryPanel ref={root} className="research-management" aria-label="调研管理" toolbar={<><PageSearch aria-label="搜索调研项目" placeholder="搜索调研项目…" value={state.query} onChange={e=>patch({query:e.target.value,page:1})}/><Select label="任务状态" value={state.status} onValueChange={status=>patch({status,page:1})} options={[{value:'all',label:'全部状态'},...Object.entries(names).map(([value,label])=>({value,label})),{value:'archived',label:'已归档'}]}/><span className="capability-library-count">{rows.length} 个项目</span></>}>
    <NestedTable<ResearchProjectSummary> label="调研项目列表" rowKey="id" columns={columns} dataSource={sorted} loading={busy} locale={{emptyText:'暂无匹配的调研项目'}} scroll={{x:1100}} pagination={{current:page,pageSize:state.size,total:rows.length,showSizeChanger:true,pageSizeOptions:[10,20,50],showTotal:total=>`共 ${total} 个项目`}} onChange={(pagination,_,sorter)=>{const sort=Array.isArray(sorter)?sorter[0]:sorter;patch({page:pagination.current||1,size:pagination.pageSize||10,sort:sort.order?String(sort.columnKey):'updated',direction:sort.order||'descend'})}} expandable={{expandedRowRender:historyTable,expandedRowKeys:expanded?[expanded]:[],rowExpandable:p=>!!p.history_count,expandRowByClick:false,columnWidth:36,onExpand:(isOpen,p)=>patch({expanded:isOpen?p.id:null}),expandIcon:({expanded:show,onExpand,record})=>record.history_count?<Button variant="ghost" size="icon-sm" aria-label={(show?'收起':'展开')+'历史版本：'+record.name} onClick={event=>{event.stopPropagation();onExpand(record,event)}}>{show?<ChevronDown/>:<ChevronRight/>}</Button>:<span className="inline-block w-7"/>}}/>
    {submitting&&<WorkflowActions workflow={submitting.workflow} pid={submitting.id} owner={owner} onChanged={onChanged} entryOnly autoSubmit onClose={()=>setSubmitting(null)} onSubmitted={r=>{setSubmitting(null);navigate(researchReviewLink(token,submitting.id,r.id,`${r.major}.${r.minor}`))}}/>}
    <Dialog open={!!filing} onOpenChange={open=>{if(!open&&!filingBusy)setFiling(null)}}><DialogContent><DialogHeader><DialogTitle>{filing?.library_archived?'取消归档':'归档项目'}</DialogTitle><DialogDescription>{filing?.library_archived?'取消归档后，项目回到调研中心的常规列表。':'归档后，项目收至“已归档”列表，可随时取消归档。调研成果和评审记录继续保留。'}</DialogDescription></DialogHeader><p className="break-all font-medium">{filing?.name}</p>{filingError&&<p role="alert" className="text-destructive">{filingError}</p>}<DialogFooter><Button variant="outline" disabled={filingBusy} onClick={()=>setFiling(null)}>取消</Button><Button disabled={filingBusy||filingRevision===null} onClick={()=>{if(!filing||filingRevision===null)return;setFilingBusy(true);setFilingError('');void reviewPost(`/subjects/${filing.id}/manage`,{action:filing.library_archived?'unarchive':'archive',revision:filingRevision}).then(async()=>{await onChanged();setFiling(null)}).catch(e=>{setFilingRevision(null);setFilingError(e.message+' 请关闭后重新打开。')}).finally(()=>setFilingBusy(false))}}>{filingBusy?'正在保存…':filing?.library_archived?'确认取消归档':'确认归档'}</Button></DialogFooter></DialogContent></Dialog>
  </ProjectLibraryPanel>
}
