import {categories,modes,states,type Metric,type Sheet} from "./scorecard"
import {checkPhoto,imageBudget,totalError} from "./scorecard-images"

function text(value:string,field:string,limit=120,required=true){
  if((required&&!value.trim())||value.includes("\0")||Array.from(value).length>limit)
    throw Error(field+(required?"不能为空，":"")+"最多 "+limit+" 个字符，不能含空字符。")
}
function points(value:number,where:string,cap=10){
  if(value<0||value>cap||Math.round(value*10)/10!==value)
    throw Error(where+"分数须在 0 到 "+cap+" 之间，最多一位小数。")
}
function numeric(n:unknown){
  return typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=1e12
}
function validateMetric(row:Metric,weights:Sheet["weights"],vendors:Map<string,string>,where:string){
  text(row.unit,where+"单位",24,false)
  const perf=row.kind==="性能"
  if(!perf&&row.rule!=="手动")throw Error(where+"只有性能项支持自动评分。")
  if(!numeric(row.low)||!numeric(row.high)||(["越大越好","越小越好"].includes(row.rule)&&row.high<=row.low))
    throw Error(where+"请核对性能范围。")
  for(const [id,cell] of Object.entries(row.cells)){
    if(!vendors.has(id))throw Error(where+"评分引用了文件以外的厂家。")
    const label=where+"「"+vendors.get(id)+"」"
    text(cell.note,label+"备注",2000,false)
    text(cell.evidence??"",label+"佐证",2000,false)
    if(perf?cell.value!==null&&!numeric(cell.value):typeof cell.value!=="string"||!states.includes(cell.value))
      throw Error(label+"请核对性能值或功能状态。")
    if(cell.score!==null){
      if(!perf&&cell.value!=="部分具备")throw Error(label+"仅部分具备可填功能手动分。")
      points(cell.score,label,perf?10:weights[cell.category??row.category])
    }
  }
}
function checkWidth(n:number|undefined,min:number){
  if(n!==undefined&&(!Number.isInteger(n)||n<min||n>600))throw Error("列宽应为 "+min+" 至 600 的整数。")
}
function validateGroup(doc:Sheet,mode:Sheet["mode"]){
  const group=doc[mode]
  checkWidth(group.treeWidth,200)
  const vendors=new Map(group.vendors.map(v=>[v.id,v.name]))
  if(vendors.size>60||vendors.size!==group.vendors.length||group.vendors.filter(v=>v.ours).length!==Number(vendors.size>0))
    throw Error("最多 60 家，须有唯一我方且标识不可重复。")
  for(const v of group.vendors){
    text(v.name,modes[mode]+"厂家名称")
    text(v.model,"「"+v.name+"」型号",100,false)
    checkWidth(v.width,144)
  }
  if(mode==="single"&&group.sections.length!==1)throw Error("单品模式只能有一个分组。")
  if(!group.sections.length||group.sections.length>50||new Set(group.sections.map(s=>s.id)).size!==group.sections.length)
    throw Error("每种模式须有 1 至 50 个分组，分组标识不能重复。")
  const ids=new Set<string>()
  for(const s of group.sections){
    text(s.name,modes[mode]+"分组名称")
    const groupName="分组「"+s.name+"」"
    for(const levels of Object.values(s.levels??{})){
      if(new Set(levels).size!==levels.length)throw Error(groupName+"计分层级不能重复。")
    }
    for(const [id,p] of Object.entries(s.profiles??{})){
      if(!vendors.has(id))throw Error(groupName+"资料引用了文件以外的厂家。")
      for(const [key,value] of Object.entries(p)){
        if(value!=null&&key!=="image")text(value,groupName+"「"+vendors.get(id)+"」"+(key==="model"?"型号":"产品资料"),key==="model"?100:2000,false)
      }
    }
    const path:Metric[]=[]
    for(const [i,row] of s.rows.entries()){
      const label=groupName+"第 "+(i+1)+" 项"
      text(row.name,label+"指标名称")
      const where=label+"「"+row.name+"」"
      if(ids.has(row.id))throw Error(where+"指标标识重复。")
      ids.add(row.id)
      if(ids.size>3000)throw Error("每种模式最多 3000 项指标。")
      const depth=row.parent===null?0:path.findIndex(r=>r.id===row.parent&&r.kind===row.kind)+1
      if((row.parent!==null&&!depth)||depth>=5)throw Error(where+"父级或指标层级无效。")
      path.length=depth
      path.push(row)
      validateMetric(row,doc.weights,vendors,where)
    }
  }
}
export function validatePreview(doc:Sheet){
  for(const key of categories)points(doc.weights[key],key+"基础")
  validateGroup(doc,"single")
  validateGroup(doc,"system")
  if(imageBudget(doc)<0)throw Error(totalError)
  // Match the stored document size after replacing each image with its SHA-256 key.
  const body=JSON.stringify(doc,(key,value)=>{
    if((key==="image"||key==="logo")&&value!==undefined){
      checkPhoto(value)
      return "0".repeat(64)
    }
    return value
  })
  if(new TextEncoder().encode(body).length>4*1024*1024)throw Error("去除图片后的跑分表正文最多 4 MB。")
  return doc
}
