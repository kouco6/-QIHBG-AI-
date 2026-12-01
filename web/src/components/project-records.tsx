import { createContext, useContext, useEffect, useState } from 'react'
import { Button } from '@capability-ui/button'
import { Input } from '@capability-ui/input'
import { Textarea } from '@capability-ui/textarea'
import { Select } from '@capability-ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@capability-ui/dialog'
import { platformApi } from '@/lib/platform-api'
import { fieldLabels } from '@/lib/project-labels'
type Data = Record<string,unknown>
const hidden = new Set(['id','internal_id','module_internal_id','index','svg','aiInitial','companyTouched','key','feature_count','gradeStyle'])
const References=createContext<Record<string,{value:string;label:string}[]>>({})
const label=(key:string)=>fieldLabels[key]||key
const collections:Record<string,string[]>={'DIM-01':['cols','groups'],'DIM-02':['enabled','largeName','largeImage','systems','scenes'],'DIM-03':['rows'],'DIM-04':['rows'],'DIM-05':['scope','inventory','highlight_features','comparisons'],'DIM-06':['rows'],'DIM-07':['rows'],'DIM-08':['product','ownCost','competitors','bom'],'DIM-09':['topics','points'],'DIM-10':['original','topics'],'DIM-11':['products'],'DIM-12':[]}
const choiceLabels:Record<string,string>={planned:'本次企划',existing:'现有覆盖',missing:'未覆盖',full:'完全满足',low:'特做满足：低成本/短周期',high:'特做满足：高成本/长周期',none:'无法'}
const choices:Record<string,string[]>={b:['A','B','C'],clauseStatus:['完全满足','特做满足：低成本/短周期','特做满足：高成本/长周期','无法','待核实'],owned:['是','否','待核实'],difficulty:['低','中','高','待核实'],barrier:['低','中','高','待核实'],grade:['强制性','市级','省级','国家级','行业','待核实'],status:['planned','existing','missing'],s:['full','low','high','none'],myStatus:['完全满足','特做满足：低成本/短周期','特做满足：高成本/长周期','无法','待核实'],type:['性能','功能','架构','接口']}
function empty(value:unknown,key=''):unknown {
  if(hidden.has(key))return key==='gradeStyle'?'p-blue':key==='feature_count'?0:key==='svg'?'':key==='aiInitial'||key==='companyTouched'?false:crypto.randomUUID()
  if(Array.isArray(value))return key==='fields'?value.map(v=>({...v,value:''})):value.length&&typeof value[0]!=='object'?value.map((v,i)=>value.length===3&&i===2?'待核实':empty(v)):[]
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,empty(v,k)]))
  if(typeof value==='number')return key==='count'?1:0
  if(typeof value==='boolean')return false
  if(['ability_state','delivery_state','display_label','source_state'].includes(key))return '待核实'
  if(key==='s')return 'none'
  if(key==='myStatus')return '待核实'
  if(choices[key])return choices[key].at(-1)
  if(key==='label')return value
  if(key==='imageUrl')return ''
  return ''
}
function FormTree({value,prototype,onChange,path=''}:{value:unknown;prototype:unknown;onChange:(v:unknown)=>void;path?:string}) {
  const references=useContext(References)
  if(typeof value==='string'&&references[path])return <Select label={label(path)} value={value} options={[{value:'__none__',label:'未关联'},...references[path]]} onValueChange={v=>onChange(v==='__none__'?'':v)}/>
  if(Array.isArray(value)&&value.length===3&&value.every(v=>typeof v==='string')&&['甲','乙','丙'].includes(path))return <div className="grid gap-2">{value.map((v,i)=><label key={i}>{['条款编号','条款原文','我司对应状态'][i]}{i===2?<Select label="我司对应状态" value={v} options={choices.clauseStatus.map(s=>({value:s,label:s}))} onValueChange={next=>onChange(value.map((x,j)=>i===j?next:x))}/>:<Textarea value={v} onChange={e=>onChange(value.map((x,j)=>i===j?e.target.value:x))}/>}</label>)}</div>
  if(Array.isArray(value))return <div className="grid gap-3 rounded border p-3">{value.map((v,i)=><div className="grid gap-2 rounded border p-3" key={i} role="group" aria-label={`${label(path)}第${i+1}项`}><FormTree value={v} prototype={Array.isArray(prototype)?prototype[0]:v} path={path} onChange={next=>onChange(value.map((x,j)=>i===j?next:x))}/><div className="flex gap-2"><Button size="sm" variant="outline" disabled={!i} onClick={()=>{const next=[...value];[next[i-1],next[i]]=[next[i],next[i-1]];onChange(next)}}>上移</Button><Button size="sm" variant="outline" onClick={()=>onChange(value.filter((_,j)=>i!==j))}>移除条目</Button></div></div>)}{Array.isArray(prototype)&&prototype.length>0&&<Button variant="outline" onClick={()=>onChange([...value,empty(prototype[0])])}>新增{label(path)}</Button>}</div>
  if(value&&typeof value==='object')return <div className="grid gap-3">{Object.entries(value).filter(([k])=>!hidden.has(k)).map(([k,v])=><div className="grid gap-1" key={k} role="group" aria-label={label(k)}><label className="text-sm font-medium">{label(k)}</label><FormTree path={k} value={v} prototype={(prototype as Data)?.[k]} onChange={next=>onChange({...value,[k]:next})}/></div>)}</div>
  if(typeof value==='boolean')return <Select label={label(path)} value={String(value)} options={[{value:'true',label:'是'},{value:'false',label:'否'}]} onValueChange={v=>onChange(v==='true')}/>
  if(choices[path])return <Select label={label(path)} value={String(value)} options={choices[path].map(v=>({value:v,label:choiceLabels[v]||v}))} onValueChange={onChange}/>
  if(typeof value==='number')return <Input aria-label={label(path)} type="number" min={0} value={value} onChange={e=>onChange(Number(e.target.value))}/>
  if(['image','imageUrl','topology','largeImage'].includes(path))return <div className="grid gap-2">{typeof value==='string'&&value.startsWith('data:image/')&&<img src={value} alt="当前图片" className="max-h-40 max-w-full object-contain"/>}<Input aria-label={label(path)} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>550000){e.target.setCustomValidity('图片请压缩至550KB以内');e.target.reportValidity();return}const reader=new FileReader();reader.onload=()=>onChange(String(reader.result));reader.readAsDataURL(file)}}/></div>
  return <Textarea aria-label={label(path)} value={String(value??'')} onChange={e=>onChange(e.target.value)} maxLength={10000}/>
}
export function ProjectRecords({dim,version,content,onChange,onPending,registerFlush}:{dim:string;version:string;content:Data;onChange:(v:Data)=>void;onPending?:(pending:boolean)=>void;registerFlush?:(flush:(()=>void)|null)=>void}) {
  const [schema,setSchema]=useState<Data|null>(null),[key,setKey]=useState(''),[draft,setDraft]=useState<unknown>(null),[loadError,setLoadError]=useState(''),[retry,setRetry]=useState(0)
  useEffect(()=>{let active=true;void platformApi<{items:{id:string;dimensions:Record<string,{sample:string}>}[]}>('/platform/v2/planning-templates').then(c=>{const v=c.items.find(v=>v.id===version);if(!v)throw Error('项目模版版本不可用，请重新核对项目。');return platformApi<Data>(`/platform/v2/planning-templates/versions/${version}/${v.dimensions[dim].sample}`).then(s=>{if(active){setSchema(s);setLoadError('')}})}).catch(e=>{if(active)setLoadError(e.message)});return()=>{active=false}},[dim,version,retry])
  const update=()=>{const next={...content,[key]:structuredClone(draft)};if(dim==='DIM-05'&&key==='inventory'){for(const module of next.inventory as Data[])module.feature_count=(module.features as Data[]).length;for(const m of next.inventory as Data[])for(const f of m.features as Data[]){f.module_internal_id=m.internal_id;f.module_name=m.module_name;const defs=(content.scope as Data).products as Data[];const products=f.products as Data;const prototype=Object.values(products)[0];f.products=Object.fromEntries(defs.map(p=>[String(p.key),products[String(p.key)]||empty(prototype)]))}next.architecture={pillars:(next.inventory as Data[]).map(m=>({title:m.module_name,module_internal_ids:[m.internal_id]}))}}if(dim==='DIM-05'&&key==='scope'){const scope=next.scope as Data;const ids=(scope.products as Data[]).map(p=>String(p.key));const inventory=structuredClone((next.inventory||[]) as Data[]);const sampleInventory=schema?.inventory as Data[];const prototype=((sampleInventory[0].features as Data[])[0].products as Data).legacy;for(const m of inventory)for(const f of m.features as Data[]){const current=f.products as Data;f.products=Object.fromEntries(ids.map(id=>[id,current[id]||empty(prototype)]))}next.inventory=inventory}onChange(next);onPending?.(false);setKey('')}
  useEffect(()=>{registerFlush?.(()=>{if(key)update()});return()=>registerFlush?.(null)})
  const topics=(key==='topics'&&Array.isArray(draft)?draft:content.topics) as Data[]|undefined
  const points=(key==='points'&&Array.isArray(draft)?draft:content.points) as Data[]|undefined
  const topicOptions=(topics||[]).map(t=>({value:String(t.id),label:String(t.name||t.title||'未命名主题')}))
  const refs={t:topicOptions,topic:topicOptions,opp:(points||[]).map(t=>({value:String(t.id),label:String(t.title||'未命名控标点')}))}
  return <References.Provider value={refs}>{loadError&&<div role="alert">{loadError}<Button variant="outline" onClick={()=>setRetry(v=>v+1)}>重试读取条目结构</Button></div>}<div className="flex flex-wrap gap-2" aria-label="业务条目维护">{collections[dim].map(k=><Button key={k} variant="outline" disabled={!schema} onClick={()=>{setKey(k);setDraft(structuredClone(content[k]))}}>维护{label(k)}</Button>)}</div><Dialog open={!!key} onOpenChange={v=>{if(!v){setKey('');onPending?.(false)}}}><DialogContent className="max-h-[85dvh] overflow-y-auto"><DialogHeader><DialogTitle>维护{label(key)}</DialogTitle><DialogDescription>调整业务条目及顺序，固定字段架构不变。更新后仍需保存并应用才进入正式成果。</DialogDescription></DialogHeader><FormTree value={draft} prototype={schema?.[key]} path={key} onChange={value=>{setDraft(value);onPending?.(true)}}/><DialogFooter><Button variant="outline" onClick={()=>{setKey('');onPending?.(false)}}>取消</Button><Button onClick={()=>{update()}}>更新工作区</Button></DialogFooter></DialogContent></Dialog></References.Provider>
}
