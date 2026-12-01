import {useState} from 'react'
import {Search} from 'lucide-react'
import {Input} from '@capability-ui/input'
import {Select} from '@capability-ui/select'
import {Button} from '@capability-ui/button'
import {Card,CardContent,CardHeader,CardTitle} from '@capability-ui/card'
import {StatusBadge,StatusDot} from '@capability-ui/status-badge'
import {StagePath} from '@capability-ui/stage-path'
import {statusCatalog,statusTones,toneNames,type StatusEntry} from '@capability-ui/status-catalog'
import {DataTable,type DataColumn} from '@capability-table/data-table'

const groups=[...new Set(statusCatalog.map(s=>s.group))]
const scopes=[...new Set(statusCatalog.map(s=>s.scope))]
export function StatusPage(){
 const [query,setQuery]=useState(''),[group,setGroup]=useState('all'),[tone,setTone]=useState('all'),[scope,setScope]=useState('all')
 const filtered=statusCatalog.filter(s=>(group==='all'||s.group===group)&&(tone==='all'||s.tone===tone)&&(scope==='all'||s.scope===scope)&&`${s.label} ${s.description} ${s.source} ${s.group} ${s.value}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
 const columns:DataColumn<StatusEntry>[]=[
  {id:'sample',title:'状态样式',hideable:false,cell:s=><div className="grid justify-items-start gap-2"><StatusBadge domain={s.domain} value={s.value}/><StatusDot domain={s.domain} value={s.value}/></div>},
  {id:'group',title:'状态分类',value:s=>s.group,cell:s=>s.group},
  {id:'source',title:'使用位置',value:s=>s.source,cell:s=><div className="grid gap-1"><span>{s.source}</span><span className="text-xs text-muted-foreground">{s.scope}</span></div>},
  {id:'meaning',title:'含义',cell:s=><p className="min-w-40 max-w-80 whitespace-normal text-sm text-muted-foreground">{s.description}</p>},
 ]
 return <section aria-label="平台状态目录" className="grid min-w-0 gap-6 py-2 sm:px-2">
  <header className="grid gap-2"><h1 className="text-2xl font-semibold">状态栏</h1><p className="text-sm text-muted-foreground">集中查看平台现有状态、流程阶段与对应样式。共 {statusCatalog.length} 项，{groups.length} 类。</p></header>
  <div className="grid gap-4 lg:grid-cols-2">
   <Card><CardHeader><CardTitle>统一状态样式</CardTitle></CardHeader><CardContent className="grid gap-3">{statusTones.map(t=>{const sample=statusCatalog.find(s=>s.tone===t)!;return <div key={t} className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm text-muted-foreground">{toneNames[t]}</span><StatusBadge domain={sample.domain} value={sample.value}/></div>})}</CardContent></Card>
   <Card><CardHeader><CardTitle>流程阶段与暂停提示</CardTitle></CardHeader><CardContent className="grid gap-6"><StagePath steps={['调研','内部评审','最终评审','完成']} stages={['content','internal','final','done']} current={1}/><div className="flex flex-wrap gap-2">{['research','planning','internal','final','done'].map(s=><StatusBadge key={s} domain="task-stage" value={s}/>)}</div><div className="grid justify-items-start gap-2"><StatusBadge domain="task" value="paused">已暂停 3 天</StatusBadge><p className="text-xs text-muted-foreground">样式示例。实际天数按最近一次暂停的北京时间计算；阶段路径只标记位置。</p></div></CardContent></Card>
  </div>
  <DataTable label="平台状态目录" minWidth={760} rows={filtered} columns={columns} rowId={s=>s.id} rowLabel={s=>s.label} filterKey={JSON.stringify([query,group,tone,scope])} empty="没有符合条件的状态。" toolbar={<div className="flex w-full flex-wrap items-center gap-2"><label className="relative w-full sm:w-64"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-muted-foreground"/><Input aria-label="搜索状态" className="pl-9" placeholder="搜索状态或使用位置…" value={query} onChange={e=>setQuery(e.target.value)}/></label><Select label="状态分类" value={group} onValueChange={setGroup} options={[{value:'all',label:'全部分类'},...groups.map(v=>({value:v,label:v}))]}/><Select label="状态颜色" value={tone} onValueChange={setTone} options={[{value:'all',label:'全部颜色'},...statusTones.map(v=>({value:v,label:toneNames[v]}))]}/><Select label="状态范围" value={scope} onValueChange={setScope} options={[{value:'all',label:'全部范围'},...scopes.map(v=>({value:v,label:v}))]}/>{(query||group!=='all'||tone!=='all'||scope!=='all')&&<Button variant="ghost" onClick={()=>{setQuery('');setGroup('all');setTone('all');setScope('all')}}>清除筛选</Button>}<span role="status" className="text-sm text-muted-foreground">筛选结果 {filtered.length} 项</span></div>}/>
 </section>
}
