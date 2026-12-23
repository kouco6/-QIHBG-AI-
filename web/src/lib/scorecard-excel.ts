import {read,utils,write} from "@e965/xlsx"
import {categoryFor,outline,raw,score,uid,type Metric,type Sheet} from "./scorecard"
import {blank,empty,metric,numberField,type ImportData} from "./scorecard-import"

const tag=(s:string)=>s?.includes("控标")?"控标":s?.includes("应标")?"应标":"常规"
function status(s:string){
  if(/^(?:n\/a|na|not sure|--?|—)$/i.test(s))return "不确定"
  if(!s||/^(不确定|未知|unknown|⭕|❓|\?)/i.test(s))return "不确定"
  if(/^(部分|半钩|partial|◩|◐|⚠)/i.test(s))return "部分具备"
  if(/^(不具备|无|否|(?:no|n|0|false)$|❌|×)/i.test(s))return "不具备"
  if(/^(具备|有|是|(?:yes|y|1|true)$|✅|✓)/i.test(s))return "具备"
  throw Error("无法识别功能状态「"+s.slice(0,40)+"」。")
}
export function fromBook(input:ArrayBuffer,name:string):ImportData{
  const book=read(input,{type:"array",cellFormula:false,cellHTML:false})
  if(!book.SheetNames.length||book.SheetNames.length>50)throw Error("仅支持 1–50 张工作表。")
  const doc=blank(book.SheetNames.length===1?"single":"system")
  const group=doc[doc.mode]
  const identities=new Map<string,string>()
  let total=0
  group.sections=book.SheetNames.map((title,index)=>{
    const sheet=book.Sheets[title]
    const range=utils.decode_range(sheet["!ref"]??"A1")
    if(range.e.r>3100||range.e.c>260)throw Error("工作表超出支持范围。")
    const rows=utils.sheet_to_json<string[]>(sheet,{header:1,raw:false,defval:"",range:0}).map(row=>row.map(v=>String(v).trim()))
    const level=/^[一二三四五]级(功能|维度|层级)?$/
    const h=rows.slice(0,8).findIndex(row=>row.filter(v=>level.test(v)).length>=3)
    if(h<0)throw Error(title+" 未识别到一级、二级、三级等层级表头。")
    const head=rows[h],dimension=Math.max(0,head.indexOf("维度"))
    const kindOf=(s:string)=>/性能/.test(s)?"性能":/AI|智慧/i.test(s)?"AI智慧力":/功能/.test(s)?"功能":undefined
    const start=rows.findIndex((r,i)=>i>h&&kindOf(r[dimension]))
    const metadata=rows.slice(h+1,start<0?undefined:start)
    const sub=metadata[0]??[]
    const levels=head.flatMap((s,i)=>level.test(s)?[i]:[])
    const meta=head.findIndex(v=>/默认功能类型|控标.*应标|应标方案|佐证|优劣势|^备注$/.test(v))
    const end=meta<0?head.length:meta
    const cols=head.flatMap((v,i)=>i>levels.at(-1)!&&i<end&&v&&sub[i]!=="功能类型"&&sub[i]!=="得分"?[i]:[])
    if(!cols.length||cols.length>60)throw Error(title+" 未识别到有效厂家列。")
    const section=empty(title)
    const counts=new Map<string,number>()
    const modelRow=metadata.find(r=>r[0]==="产品型号")??metadata.find(r=>
      (!r[0]||/^(?:对标)?型号$/.test(r[0]))&&!r.some(v=>/具备属性|实测值|常规状态|得分|功能类型/.test(v))
      &&!r[1])
    const vendors=cols.map((col,i)=>{
      const label=head[col],nth=counts.get(label)??0
      counts.set(label,nth+1)
      const key=JSON.stringify([label,nth])
      const id=identities.get(key)??uid()
      const model=modelRow?.[col]??""
      if(!identities.has(key)){
        group.vendors.push({id,name:label,model:index?"":model,ours:!group.vendors.length})
        identities.set(key,id)
      }
      const next=cols[i+1]??end
      const find=(re:RegExp)=>sub.findIndex((v,n)=>n>=col&&n<next&&re.test(v))
      const info=(re:RegExp)=>metadata.find(r=>re.test(r[0])||re.test(r[1]))?.[col]
      section.profiles??={}
      section.profiles[id]={model:index?model:undefined,bid:info(/^标书价格/),cost:info(/^成本价格/),ecommerce:info(/^电商价格/),sales:info(/^销量分析/),technology:info(/^技术先进性/)}
      return {id,col,category:find(/常规状态|功能类型|单位/),points:find(/得分|评分/),note:find(/备注/)}
    })
    const path:Metric[]=[]
    let kind:Metric["kind"]|undefined
    for(const line of start<0?[]:rows.slice(start)){
      const label=line[dimension]
      if(label){
        const next=kindOf(label)
        if(!next&&kind&&levels.some(i=>line[i]))throw Error(title+" 存在无法识别的维度「"+label+"」。")
        if(next!==kind)path.length=0
        kind=next
      }
      if(!kind)continue
      const depth=levels.findLastIndex(i=>!!line[i])
      if(depth<0)continue
      for(let n=0;n<depth;n++){
        if(!path[n]||line[levels[n]]&&line[levels[n]]!==path[n].name)throw Error(title+" 的上级指标缺失，请按父子顺序排列。")
      }
      const row=metric(line[levels[depth]],kind,depth?path[depth-1].id:null)
      path.length=depth
      path.push(row)
      row.category=tag(line[head.findIndex(v=>/默认功能类型|控标.*应标/.test(v))])
      for(const v of vendors){
        const perf=kind==="性能",attr=line[v.category]
        if(perf&&attr){
          if(row.unit&&row.unit!==attr)throw Error(row.name+" 的单位不一致。")
          row.unit=attr
        }
        const value=perf?numberField(line[v.col]):status(line[v.col])
        const points=numberField(line[v.points])
        const cat=attr&&!perf?tag(attr):row.category
        row.cells[v.id]={value,category:cat===row.category?undefined:cat,note:line[v.note]??"",
          evidence:v===vendors[0]?line[head.findIndex(v=>v.includes("佐证"))]:undefined,
          score:perf||value==="部分具备"&&points!==doc.weights[cat]/2?points:null}
      }
      section.rows.push(row)
      if(++total>3000)throw Error("指标超过 3000 项。")
    }
    return section
  })
  if(!total)throw Error("工作簿没有可识别的指标，请检查维度和表头。")
  return {doc,name,source:"Excel",warning:"按首列设为我方，同名厂家按出现次序匹配。首张为主表，其余为子系统。图片、自动规则和自定义基础分无法从 Excel 恢复，性能分按人工分导入。"}
}

export function toBook(doc:Sheet){
  const group=doc[doc.mode]
  if(!group.vendors.length)throw Error("请先添加竞品。")
  if(doc.mode==="system"&&group.sections.length===1)throw Error("单张 Excel 会被识别为单品，请用兼容 JSON 保留系统模式。")
  const vendors=[...group.vendors].sort((a,b)=>Number(b.ours)-Number(a.ours))
  const book=utils.book_new()
  group.sections.forEach((s,index)=>{
    const cells=(values:string[])=>[...values,...Array(6-values.length).fill("")]
    const rows=[
      [s.name+"产品竞争力分析跑分表"],["版本号","V2.79"],
      ["维度","一级功能","二级功能","三级功能","四级功能","五级功能",...vendors.flatMap(v=>[v.name,"","",""]),"默认功能类型","应标方案","佐证","优劣势"],
      [...cells(["对标型号"]),...vendors.flatMap(()=>["具备属性/实测值","常规状态/单位","得分/评分","备注"])],
      [...cells(["产品型号"]),...vendors.flatMap(v=>[index?s.profiles?.[v.id]?.model??"":v.model,"","",""])]
    ]
    const details={sales:"销量分析",bid:"标书价格",cost:"成本价格",ecommerce:"电商价格",technology:"技术先进性"}
    for(const [key,name] of Object.entries(details)){
      rows.push([...cells([name]),...vendors.flatMap(v=>[s.profiles?.[v.id]?.[key as keyof typeof details]??"","","",""])])
    }
    const path:string[]=[]
    for(const {row:r,depth} of outline(s.rows)){
      path.length=depth-1
      path.push(r.name)
      const perf=r.kind==="性能"
      rows.push([...cells([r.kind,...path]),...vendors.flatMap(v=>{
        const value=raw(r,v)
        const points=perf&&r.rule==="手动"&&r.cells[v.id]?.score==null?"":perf&&value===null&&r.cells[v.id]?.score==null?"":score(r,v,doc.weights)
        return [value??"",perf?r.unit:categoryFor(r,v),points,r.cells[v.id]?.note??""]
      }),r.category,"",r.cells[vendors[0].id]?.evidence??"",""])
    }
    const sheet=utils.aoa_to_sheet(rows)
    sheet["!cols"]=Array.from({length:10+vendors.length*4},()=>({wch:18}))
    const cleaned=s.name.replace(/[\\/?*[\]:]/g,"_").replace(/^[\s']+|[\s']+$/g,"").slice(0,26).replace(/[\s']+$/g,"")
    const base=!cleaned||/^history$/i.test(cleaned)?"分组"+(index+1):cleaned
    let title=base,n=1
    while(book.SheetNames.some(t=>t.toLowerCase()===title.toLowerCase()))title=base+"-"+(++n)
    utils.book_append_sheet(book,sheet,title)
  })
  return write(book,{bookType:"xlsx",type:"array",compression:true}) as ArrayBuffer
}
