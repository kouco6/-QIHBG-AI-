import type {Sheet,Vendor} from "./scorecard"
import {categoryFor,counted,display,outline,ranking,raw,score,vendorLabel} from "./scorecard-math.ts"

const percent=(n:number,d:number)=>d?Math.round(n*100/d):0
const precision=(n:number)=>Number(n.toFixed(2))
export function analyze(doc:Sheet,id?:string){
  const group=doc[doc.mode]
  const ranks=ranking(group,doc.weights).sort((a,b)=>a.rank-b.rank)
  const target=ranks.find(t=>t.vendor.id===id)??ranks.find(t=>t.vendor.ours)
  if(!target)return
  const {vendor}=target
  const peers=group.vendors.filter(v=>v.id!==vendor.id)
  let known=0,total=0,filled=0,systems=0,features=0,covered=0,keys=0,supported=0
  const findings=[] as {section:string;row:string;name:string;ours:string;best:string;reason:string;priority:number;delta:number;tip:string}[]
  const parts=group.sections.map((s,i)=>{
    const p=s.profiles?.[vendor.id]??{}
    const materials=[i?p.model:vendor.model,p.image,p.bid,p.cost,p.ecommerce,p.sales,p.technology].filter(v=>v?.trim()).length
    filled+=materials
    let points=0,data=0
    const path:string[]=[]
    for(const {row:r,depth} of outline(s.rows)){
      path.length=depth-1
      path.push(r.name)
      total++
      const perf=r.kind==="性能"
      const cell=r.cells[vendor.id]
      const value=raw(r,vendor)
      const valid=(v:Vendor)=>perf?(r.rule==="手动"?r.cells[v.id]?.score!=null:raw(r,v)!==null||r.cells[v.id]?.score!=null):raw(r,v)!=="不确定"
      const category=categoryFor(r,vendor)
      if(!perf){
        features++
        const yes=value==="具备"||value==="部分具备"
        if(yes)covered++
        if(category!=="常规"){keys++;if(yes)supported++}
      }
      const include=counted(s,r,depth)
      const own=score(r,vendor,doc.weights)
      if(include)points+=own
      if(valid(vendor)){known++;data++}
      const better=(a:Vendor,b:Vendor)=>{
        const diff=score(r,b,doc.weights)-score(r,a,doc.weights)
        if(diff||!perf||r.rule==="手动")return diff
        const x=raw(r,a),y=raw(r,b)
        if(typeof x!=="number"||typeof y!=="number")return 0
        return r.rule==="越小越好"||r.rule==="≤"?x-y:y-x
      }
      const comparable=peers.filter(valid).sort(better)
      const best=comparable[0]
      const delta=best?precision(own-score(r,best,doc.weights)):0
      const risk=!perf&&category==="控标"&&value!=="具备"
      const missing=!perf&&category==="控标"&&(value==="具备"||value==="部分具备")&&!cell?.evidence?.trim()&&!cell?.note.trim()
      const unmet=(r.rule==="≥"||r.rule==="≤")&&typeof value==="number"&&(r.rule==="≥"?value<r.low:value>r.low)
      const gap=best&&valid(vendor)&&raw(r,best)!==value
      const tip=!valid(vendor)?(perf?"补充实测值或人工评分":"确认功能状态"):risk?"优先核实控标能力":unmet?"复核达标阈值":
        delta<0?"核查落后原因":missing?"补充控标佐证":value==="部分具备"?"说明部分具备的范围":gap&&perf?"核对实际参数需求":""
      if(!tip&&!gap&&!delta)continue
      const reason=!valid(vendor)?"资料不足":!best?"暂无可比竞品":delta===0?(gap&&own===10?"双方均满分，参数不同":gap?"同分，内容不同":"同分"):
        (delta>0?"领先 ":"落后 ")+Math.abs(delta)+" 分"
      const describe=(v:Vendor)=>display(r,v)+" · "+score(r,v,doc.weights)+" 分"
      findings.push({section:s.id,row:r.id,name:(doc.mode==="system"?s.name+" / ":"")+path.join(" / "),
        ours:describe(vendor),best:best?vendorLabel(best)+" · "+describe(best):"—",
        reason:reason+(include?"":" · 不计分")+(unmet?" · 未达标":"")+(missing?" · 缺佐证":""),
        priority:risk||unmet?1:delta<0&&valid(vendor)?2:3,delta:valid(vendor)?delta:0,tip})
    }
    if(data||materials)systems++
    return {id:s.id,name:s.name,points:precision(points),data,total:s.rows.length}
  })
  const coverage={"系统覆盖":percent(systems,parts.length),"功能覆盖":percent(covered,features),"关键能力":percent(supported,keys),"资料完整":percent(filled,7*parts.length)}
  const confidence=percent(known,total)
  const completeness=Math.round(Object.values(coverage).reduce((a,b)=>a+b,0)/4)
  const tips=findings.filter(f=>f.tip).sort((a,b)=>a.priority-b.priority||a.delta-b.delta)
  const summary=vendorLabel(vendor)+" 得分 "+target.total+" 分，排名 "+target.rank+"/"+ranks.length+
    "，距首名 "+precision(ranks[0].total-target.total)+" 分。已确认 "+known+"/"+total+" 项，数据可信度 "+confidence+
    "%，生态完善度 "+completeness+"%。与各项最佳可比竞品相比，领先 "+findings.filter(f=>f.delta>0).length+" 项，落后 "+findings.filter(f=>f.delta<0).length+" 项。"
  return {target,ranks,summary,coverage,confidence,completeness,parts,findings,tips,missing:total-known,total,
    gap:precision(ranks[0].total-target.total)}
}
export type ReportData=NonNullable<ReturnType<typeof analyze>>
export const summaryText=(data:ReportData)=>[data.summary,...data.findings.map(f=>[f.name,f.ours,f.best,f.reason,f.tip].filter(Boolean).join(" · "))].join("\n")
