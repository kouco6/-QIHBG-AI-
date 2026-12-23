import {categories,depths,documentSchema,kinds,subtree,uid,type Metric,type Section,type Sheet} from "./scorecard"

export const backupFormat="qihbg-scorecard/v1"
export type ImportData={doc:Sheet;name:string;source:string;warning:string}
export const empty=(name:string):Section=>({id:uid(),name,rows:[]})
export function blank(mode:Sheet["mode"]):Sheet{
  return {mode,weights:{控标:5,应标:3,常规:1},single:{vendors:[],sections:[empty("单品")]},system:{vendors:[],sections:[empty("子系统 1")]}}
}
export function numberField(value:unknown){
  if(value==null||String(value).trim()==="")return null
  if(!["number","string"].includes(typeof value)||!Number.isFinite(Number(value)))throw Error("数值格式不正确，请核对性能参数和评分。")
  return Number(value)
}
export function metric(name:string,kind:Metric["kind"],parent:string|null):Metric{
  return {id:uid(),parent,name,kind,category:"常规",unit:"",rule:"手动",low:0,high:10,cells:{}}
}
export function mergeRows(dest:Section,source:Section){
  for(const kind of kinds){
    const levels=(s:Section)=>[...(s.levels?.[kind]??depths)].sort().join()
    if(dest.rows.some(r=>r.kind===kind)&&source.rows.some(r=>r.kind===kind)&&levels(source)!==levels(dest))throw Error(kind+"计分层级冲突。")
    if(!dest.rows.some(r=>r.kind===kind)&&source.levels?.[kind])dest.levels={...dest.levels,[kind]:source.levels[kind]}
  }
  const mapped=new Map<string,string>()
  const used=new Set<string>()
  const definition=(r:Metric)=>JSON.stringify([r.category,r.unit,r.rule,r.low,r.high])
  for(const row of source.rows){
    const parent=row.parent?mapped.get(row.parent):null
    if(parent===undefined)throw Error("上级指标缺失。")
    const match=dest.rows.find(r=>!used.has(r.id)&&r.parent===parent&&r.kind===row.kind&&r.name===row.name)
    if(match){
      if(definition(match)!==definition(row))throw Error("指标「"+row.name+"」的规则冲突。")
      Object.assign(match.cells,row.cells)
    }else{
      if(dest.rows.some(r=>r.id===row.id))throw Error("指标标识冲突。")
      dest.rows.splice(parent?subtree(dest.rows,parent).end:dest.rows.length,0,{...row,parent})
    }
    const id=match?.id??row.id
    mapped.set(row.id,id)
    used.add(id)
  }
  dest.profiles={...dest.profiles,...source.profiles}
}
export function validatePreview(doc:Sheet){
  for(const group of [doc.single,doc.system]){
    const ids=new Set(group.vendors.map(v=>v.id))
    if(ids.size>60||ids.size!==group.vendors.length||group.vendors.filter(v=>v.ours).length!==Number(ids.size>0))
      throw Error("最多 60 家，须有唯一我方且标识不可重复。")
    if(group.sections.length>50||group.sections.reduce((n,s)=>n+s.rows.length,0)>3000)
      throw Error("最多 50 个系统、3000 项指标。")
    for(const section of group.sections){
      const references=[...Object.keys(section.profiles??{}),...section.rows.flatMap(r=>Object.keys(r.cells))]
      if(references.some(id=>!ids.has(id)))throw Error("资料或评分引用了文件以外的厂家。")
    }
  }
  return doc
}
export function combine(incoming:Sheet,base:Sheet,append:boolean){
  const mode=incoming.mode
  if(categories.some(c=>incoming.weights[c]!==base.weights[c]))throw Error("两表共享分值不同，请新建导入或先统一分值。")
  const doc=structuredClone(base)
  doc.mode=mode
  const source=structuredClone(incoming[mode]),group=doc[mode]
  if(!append||(!group.vendors.length&&!group.sections.some(s=>s.rows.length))){
    doc[mode]=source
    return doc
  }
  if(!source.vendors.length)throw Error("没有可追加的竞品。")
  for(const v of source.vendors){
    if(group.vendors.some(old=>v.id===old.id||v.name===old.name&&v.model===old.model))throw Error("竞品标识或厂家与型号重复，请先核对。")
    if(base[mode].vendors.length)v.ours=false
    group.vendors.push(v)
  }
  source.sections.forEach((part,i)=>{
    const matches=i===0?[group.sections[0]]:group.sections.slice(1).filter(s=>s.name===part.name)
    if(matches.length>1||i&&source.sections.slice(1).filter(s=>s.name===part.name).length>1)throw Error("子系统重名，无法自动追加。")
    if(matches.length)mergeRows(matches[0],part)
    else group.sections.push(part)
  })
  return validatePreview(doc)
}

type RecordData={raw?:string|number;score?:number;scoreManual?:number;scoreAuto?:number;state?:string;tag?:string;remark?:string;evidence?:string}
type Branch={id:string;name:string;tag?:string;unit?:string;metricType?:string;scoringMode?:string;valMin?:number;valMax?:number;passDirection?:string;leaves?:Branch[];evidenceType?:string}
type Dim={key:string;kind:string;label:string;scoreLevels?:number[];tree:Branch[];rootLeaves?:Branch[]}
type Owner={id:string;name:string;model?:string;sysName?:string;isOurs?:boolean;image?:string;prices?:{bid?:string;cost?:string;ecommerce?:string};salesAnalysis?:string;techAdvancement?:string;data?:Record<string,RecordData>;subProducts?:Owner[];_systemKey?:string;_dimensions?:Dim[]}
type Legacy={mode:Sheet["mode"];products:Owner[];dimensions:Dim[];systemOrder?:string[];settings?:{logo?:string};scoring?:{baseScores?:{ctl:number;rsp:number;nor:number}};_migratedScoreLevelsV247?:boolean}
const tag=(s?:string)=>s==="ctl"?"控标":s==="rsp"?"应标":"常规"
function legacySection(name:string,dims:Dim[],data:Legacy,owners:(Owner|undefined)[],doc:Sheet,main:boolean,warnings:Set<string>){
  const section=empty(name),vendors=doc[doc.mode].vendors
  section.levels={}
  section.profiles={}
  owners.forEach((o,i)=>{
    if(o)section.profiles![vendors[i].id]={model:main?undefined:o.model,image:o.image||undefined,
      bid:String(o.prices?.bid??""),cost:String(o.prices?.cost??""),ecommerce:String(o.prices?.ecommerce??""),
      sales:o.salesAnalysis,technology:o.techAdvancement}
  })
  const seen=new Set<string>()
  for(const dim of dims){
    const perf=dim.kind==="performance"
    const kind=perf?"性能":dim.key==="ai"?"AI智慧力":"功能"
    if(!["func","perf","ai"].includes(dim.key))warnings.add("自定义维度按类型归入功能或性能，名称加维度前缀。")
    const levels=dim.scoreLevels?.length?dim.scoreLevels:depths
    const selected=!data._migratedScoreLevelsV247&&levels.join()==="2"?depths:levels
    if(section.levels[kind]&&section.levels[kind]?.join()!==selected.join())throw Error("同类维度包含不同计分层级，无法合并。")
    section.levels[kind]=selected
    function visit(node:Branch,parent:string|null,depth:number){
      if(!node.id||seen.has(node.id)||depth>5||!node.name?.trim()||seen.size>=3000)throw Error("指标名称、层级或标识无效。")
      seen.add(node.id)
      const prefix=!parent&&!["func","perf","ai"].includes(dim.key)?dim.label+" / ":""
      const row=metric(prefix+node.name,kind,parent)
      row.category=tag(node.tag)
      row.unit=node.unit??""
      if(perf&&node.scoringMode==="AUTO_LINEAR"){
        const pass=node.metricType==="PASS_ONLY"
        row.rule=pass?(node.passDirection==="LESS_OR_EQUAL"?"≤":"≥"):node.metricType==="MIN_BEST"?"越小越好":"越大越好"
        const low=numberField(node.valMin),high=numberField(node.valMax)
        if(low===null||!pass&&(high===null||high<=low))throw Error("请核对「"+row.name+"」的自动评分范围。")
        row.low=low
        row.high=high??10
      }
      owners.forEach((o,i)=>{
        if(!o)return
        const rec=o.data?.[node.id]
        if(!rec&&perf)return
        const category=tag(rec?.tag??node.tag)
        if(!perf&&!rec?.state)warnings.add("未填功能按不确定导入并保留零分，请核对原工具的一级默认显示。")
        const state=rec?.state??"unknown"
        if(!perf&&!["yes","partial","no","unknown"].includes(state))throw Error("无法识别功能状态。")
        const value=perf?numberField(rec?.raw):state==="partial"?"部分具备":state==="unknown"?"不确定":state==="yes"?"具备":"不具备"
        const manual=rec&&("scoreManual" in rec||"scoreAuto" in rec)?rec.scoreManual:rec?.score
        const partial=value==="部分具备"?numberField(rec?.score):null
        const score=perf?numberField(manual):value==="部分具备"&&partial!==doc.weights[category]/2?partial:null
        row.cells[vendors[i].id]={value,score,note:rec?.remark??"",category:!perf&&category!==row.category?category:undefined,evidence:rec?.evidence??node.evidenceType??""}
      })
      section.rows.push(row)
      for(const child of node.leaves??[])visit(child,row.id,depth+1)
    }
    for(const node of dim.tree??[])visit(node,null,1)
    if(dim.rootLeaves?.length)warnings.add("无父项的二级指标提升至一级，请核对层级计分。")
    for(const leaf of dim.rootLeaves??[])visit(leaf,null,1)
  }
  return section
}
export function parseJson(text:string,filename:string):ImportData{
  const payload=JSON.parse(text)
  const name=String(payload.name||filename)
  if(payload.schema===backupFormat)return {name,source:"平台完整备份",doc:documentSchema.parse(payload.document),warning:"新建恢复两种模式及图片，不含历史版本。指定模式导入仅使用文件当前模式。"}
  if(payload.schema&&payload.schema!=="competitor-scorecard/v3")throw Error("暂不支持该 JSON 版本。")
  const data:Legacy=payload.data??payload
  if(!data||!Array.isArray(data.products)||!Array.isArray(data.dimensions)||!["single","system"].includes(data.mode))throw Error("未识别到原工具 v3 或平台备份。")
  const doc=blank(data.mode),group=doc[data.mode],products=data.products
  if(!products.length&&!data.dimensions.some(d=>d.tree?.length||d.rootLeaves?.length))throw Error("文件未包含竞品或指标。")
  const first=products.find(p=>p.isOurs)??products[0]
  if(products.length>60||new Set(products.map(p=>p.id)).size!==products.length||products.filter(p=>p.isOurs).length>1)throw Error("请检查厂家数、重复标识或我方数量。")
  group.vendors=products.map(p=>({id:uid(),name:p.name,model:p.model??"",ours:p===first,logo:p===first?data.settings?.logo||undefined:undefined}))
  const weights=data.scoring?.baseScores
  if(weights)doc.weights={控标:weights.ctl,应标:weights.rsp,常规:weights.nor}
  const warnings=new Set(["仅导入文件当前模式。另一模式须单独导入。","不迁入原工具的界面状态、应标方案和优劣势文案。"])
  group.sections=[legacySection(data.mode==="single"?"单品":first?.sysName||"主系统",data.dimensions,data,products,doc,true,warnings)]
  if(data.mode==="system"){
    const lists=products.map(p=>p.subProducts??[])
    const key=(s:Owner)=>s._systemKey||s.name
    const all=lists.flat().map(key)
    const keys=[...new Set([...(data.systemOrder??[]).filter(k=>all.includes(k)),...all])]
    if(keys.length>=50||lists.some(list=>new Set(list.map(key)).size!==list.length))throw Error("子系统过多或标识重复。")
    for(const k of keys){
      const owners=lists.map(list=>list.find(s=>key(s)===k))
      const part=empty(owners.find(Boolean)!.name)
      owners.forEach((o,i)=>{
        if(!o)return
        if(!o._dimensions?.length&&Object.keys(o.data??{}).length)throw Error("子系统缺少独立维度定义。")
        const one=legacySection(part.name,o._dimensions??[],data,owners.map((s,j)=>i===j?s:undefined),doc,false,warnings)
        mergeRows(part,one)
      })
      group.sections.push(part)
    }
  }
  return {doc:documentSchema.parse(doc),name,source:"原工具 v3",warning:[...warnings].join(" ")}
}
