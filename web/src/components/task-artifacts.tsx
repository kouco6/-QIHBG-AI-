import {PageHeader} from '@capability-ui/page-header'
import {PageSearch} from '@capability-ui/page-search'
import {Package as PlanningHomeIcon} from 'lucide-react'
import {StatusBadge} from '@capability-ui/status-badge'
import {Badge} from '@capability-ui/badge'
import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {Button} from '@capability-ui/button'
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@capability-ui/sheet'
import {DataTable,type DataColumn} from '@capability-table/data-table'
import {platformApi} from '@/lib/platform-api'
import {REVIEW_API,dimensionNames,type PlanningCenterSnapshot,type Review} from '@/lib/reviews'
import {dateText,type Publication} from '@/lib/task-progress'
import {ContentView} from './project-report'

const DossierPreview=lazy(()=>import('./dossier/dossier-page').then(m=>({default:m.DossierPreview})))
const ResearchMaterial=lazy(()=>import('./research-material').then(m=>({default:m.ResearchMaterial})))
const PlanningSlideViewer=lazy(()=>import('./planning-slide-viewer').then(m=>({default:m.PlanningSlideViewer})))

export function ArtifactContent({value,owner,live=false}:{value:Review['snapshot'];owner:string;live?:boolean}){
 if(value?.kind==='dossier'){
  return <Suspense fallback={<p>正在打开调研长卷…</p>}><DossierPreview value={value} live={live}/></Suspense>
 }
 if(value?.kind==='planning_center'){
  return <Suspense fallback={<p className="text-sm text-muted-foreground">正在加载 16:9 企划幻灯片预览…</p>}><PlanningSlideViewer snapshot={value as PlanningCenterSnapshot} live={live}/></Suspense>
 }
 return <div className="grid min-w-0 gap-5">{value.nodes?<Suspense fallback={<p>正在加载内容…</p>}><ResearchMaterial nodes={value.nodes} owner={owner}/></Suspense>:Object.entries(value.dimensions||{}).map(([dim,d],i)=><section key={dim}><h3 className="mb-2 font-semibold">{dim} {dimensionNames[i]}</h3>{d.na?<p>不适用：{d.na}</p>:<ContentView value={d.applied}/>}</section>)}{value.attachments?.map(f=><a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="break-all text-primary underline">{f.name}</a>)}</div>
}

export function TaskOutputs({owner}:{owner:string}){
 const [items,setItems]=useState<Publication[]>([]),[query,setQuery]=useState(''),[selected,setSelected]=useState<(Publication&{snapshot:Review['snapshot']})|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),sequence=useRef(0)
 useEffect(()=>{const follow=()=>{const id=location.hash.match(/^#planning\/outputs\/([a-f0-9]+)$/)?.[1],ticket=++sequence.current;setSelected(null);if(id)void platformApi<Publication&{snapshot:Review['snapshot']}>(REVIEW_API+'/publications/'+id).then(r=>{if(ticket===sequence.current)setSelected(r)}).catch(e=>setError(e.message))};follow();void platformApi<{items:Publication[]}>(REVIEW_API+'/publications').then(r=>setItems(r.items)).catch(e=>setError(e.message)).finally(()=>setLoading(false));window.addEventListener('hashchange',follow);return()=>window.removeEventListener('hashchange',follow)},[])
 const columns:DataColumn<Publication>[]=[
  {id:'name',title:'正式成果',value:r=>r.name,cell:r=><Button variant="link" className="capability-record-name h-auto! whitespace-normal! px-0" onClick={()=>{location.hash='planning/outputs/'+r.id}}>{r.name}</Button>},
  {id:'kind',title:'业务类型',cell:r=>r.kind==='research'?'调研':'企划'},
  {id:'version',title:'业务版本',className:'capability-record-version',cell:r=>`V${r.major}.${r.minor}`},
  {id:'status',title:'发布状态',cell:r=><StatusBadge domain="publication" value={items.find(i=>i.project===r.project)?.id===r.id?'latest':'history'}/>},
  {id:'date',title:'发布日期',className:'capability-record-date',value:r=>r.created,cell:r=>dateText(r.created)},
  {id:'task',title:'任务',cell:r=><Button variant="link" size="sm" onClick={()=>{location.hash='planning/tasks/'+r.project}}>查看任务</Button>},
 ]
 const isPcDeck=selected?.snapshot?.kind==='planning_center'
 return <section className="capability-page"><PageHeader icon={<PlanningHomeIcon/>} title="产出管理" description="最终评审通过后发布的正式调研与企划成果。"/>{error&&<p role="alert" className="text-destructive">{error}</p>}<DataTable variant="library" selectable={false} loading={loading} toolbar={<PageSearch aria-label="搜索正式成果" placeholder="搜索任务标题…" value={query} onChange={e=>setQuery(e.target.value)}/>} rows={items.filter(i=>i.name.includes(query))} columns={columns} rowId={r=>r.id} label="正式成果列表" filterKey={query} empty="暂无正式成果"/><Sheet open={!!selected} onOpenChange={v=>{if(!v)location.hash='planning/outputs'}}><SheetContent className={`w-full! max-w-none! overflow-y-auto ${isPcDeck?'sm:max-w-4xl!':'sm:max-w-3xl!'}`}><SheetHeader><div className="flex flex-wrap items-center gap-2"><SheetTitle>{selected?.name}</SheetTitle>{selected&&<Badge variant="secondary" className="tabular-nums">V{selected.major}.{selected.minor}</Badge>}{isPcDeck&&<Badge variant="outline">{selected?.snapshot?.outputMode==='external'?'外部终版文件':'平台企划稿'}</Badge>}</div><SheetDescription>已发布正式成果 · 固化内容只读{selected?` · ${dateText(selected.created)}`:''}</SheetDescription></SheetHeader>{selected&&<div className="grid gap-5 p-4"><ArtifactContent value={selected.snapshot} owner={owner}/></div>}</SheetContent></Sheet></section>
}
