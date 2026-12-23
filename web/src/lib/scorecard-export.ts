import {categoryFor,depths,display,kinds,outline,raw,score,vendorLabel,type Metric,type Sheet,type Vendor} from "./scorecard"
import {analyze} from "./scorecard-report"

const tags={控标:"ctl",应标:"rsp",常规:"nor"}
const states={具备:"yes",部分具备:"partial",不具备:"no",不确定:"unknown"}
type NodeData={id:string;leaves:NodeData[];name:string}
function legacyNode(r:Metric):NodeData{
  const definition={
    id:r.id,name:r.name,tag:tags[r.category],unit:r.unit,leaves:[],
    scoringMode:r.rule==="手动"?"MANUAL":"AUTO_LINEAR",dir:r.rule==="越小越好"||r.rule==="≤"?"lower":"higher",
    metricType:r.rule==="≥"||r.rule==="≤"?"PASS_ONLY":r.rule==="越小越好"?"MIN_BEST":"MAX_BEST",
    valMin:r.low,valMax:r.high,passDirection:r.rule==="≤"?"LESS_OR_EQUAL":"GREATER_OR_EQUAL"
  }
  return definition
}
export function compatible(name:string,doc:Sheet){
  const group=doc[doc.mode]
  const parts=group.sections.map((s,index)=>{
    const dimensions=kinds.map((kind,i)=>{
      const key=["func","perf","ai"][i],tree:NodeData[]=[]
      const nodes=new Map<string,NodeData>()
      for(const r of s.rows.filter(row=>row.kind===kind)){
        const item=legacyNode(r)
        nodes.set(r.id,item)
        if(r.parent)nodes.get(r.parent)!.leaves.push(item)
        else tree.push(item)
      }
      return {id:s.id+key,key,label:kind,kind:i===1?"performance":"feature",scoreLevels:s.levels?.[kind]??depths,rootLeaves:[],tree}
    })
    function owner(v:Vendor){
      const info=s.profiles?.[v.id]
      const data=Object.fromEntries(s.rows.map(r=>{
        const cell=r.cells[v.id],value=raw(r,v)
        const base={remark:cell?.note??"",evidence:cell?.evidence??""}
        if(typeof value==="string")return [r.id,{...base,state:states[value],tag:tags[categoryFor(r,v)],score:score(r,v,doc.weights)}]
        const manual=cell?.score??null,auto=value===null||r.rule==="手动"||manual!==null?null:score(r,v,doc.weights)
        return [r.id,{...base,raw:value===null?"":String(value),scoreManual:manual,scoreAuto:auto,isManual:manual!==null,score:manual??auto}]
      }))
      return {data,model:index?info?.model??"":v.model,image:info?.image??"",salesAnalysis:info?.sales??"",techAdvancement:info?.technology??"",
        prices:{bid:info?.bid??"",cost:info?.cost??"",ecommerce:info?.ecommerce??""}}
    }
    return {dimensions,owner,id:s.id,name:s.name}
  })
  const products=group.vendors.map((v,i)=>({...parts[0].owner(v),name:v.name,id:v.id,_order:i+1,isOurs:v.ours,sysName:parts[0].name,
    subProducts:parts.slice(1).map(p=>({...p.owner(v),id:v.id+p.id,name:p.name,isSub:true,_systemKey:p.id,_dimensions:p.dimensions,_importedSheet:true}))}))
  const ours=group.vendors.find(v=>v.ours)
  const schema="competitor-scorecard/v3"
  return {schema,name,data:{schema,mode:doc.mode,products,dimensions:parts[0].dimensions,settings:{companyName:ours?.name,logo:ours?.logo??""},
    systemOrder:["main",...parts.slice(1).map(p=>p.id)],modeStores:{single:null,system:null},_migratedScoreLevelsV247:true,
    scoring:{baseScores:{ctl:doc.weights.控标,rsp:doc.weights.应标,nor:doc.weights.常规}}}}
}

// Generate only the selected fields. No serialized application state or scripts.
export const defaults={images:true,summary:true,cost:false,bid:false,note:false,evidence:false}
const esc=(value:string)=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;")
export function offline(name:string,doc:Sheet,scope:typeof defaults,id?:string){
  const data=analyze(doc,id)
  if(!data?.total)throw Error("请先添加厂家及指标。")
  const img=(url?:string)=>scope.images&&url&&/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(url)?'<img height="64" alt="" src="'+url+'">':""
  const group=doc[doc.mode]
  const header='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><title>'+esc(name)+'</title>'+
    '<style>body{font:1rem/1.6 system-ui;max-width:80rem;margin:auto;padding:2em}section{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{border:thin solid currentColor;padding:.6em;text-align:left;min-width:8em;overflow-wrap:anywhere}img,small{display:block}img{max-width:100%;object-fit:contain}h2{border-bottom:medium solid}tr{break-inside:avoid}h1,h2,h3{break-after:avoid}@media print{body{padding:0;font-size:9pt}section{overflow:visible}th,td{min-width:0;padding:.3em}table{table-layout:fixed}thead{display:table-header-group}}</style><body><h1>'+esc(name)+'</h1>'
  const ranking=data.ranks.map(t=>'<tr><td>第 '+t.rank+' 名</td><th scope="row">'+esc(vendorLabel(t.vendor))+'</th><td><strong>'+t.total+' 分</strong></td>'+
    Object.values(t.points).map(n=>'<td>'+Number(n.toFixed(2))+'</td>').join("")+'</tr>').join("")
  const summary=scope.summary?'<h2>分析总结</h2><p>'+esc(data.summary)+'</p>'+
    (data.findings.length?'<h3>关键差距与待核实项</h3><ul>'+data.findings.map(f=>'<li>'+esc([f.name,f.ours,f.best,f.reason,f.tip].filter(Boolean).join(" · "))+'</li>').join("")+'</ul>':""):""
  return header+'<h2>总分排名与构成</h2><section><table><thead><tr><th>排名</th><th>厂家与型号</th><th>总分</th><th>控标</th><th>应标</th><th>常规</th><th>性能</th></tr></thead><tbody>'+ranking+'</tbody></table></section>'+summary+group.sections.map((s,index)=>{
    const headings=group.vendors.map(v=>{
      const p=s.profiles?.[v.id]
      const details=[scope.cost&&p?.cost&&"成本 "+p.cost,scope.bid&&p?.bid&&"标价 "+p.bid,scope.bid&&p?.ecommerce&&"电商 "+p.ecommerce].filter(Boolean).join(" · ")
      return '<th>'+img(v.logo)+img(p?.image)+esc(v.name+" "+(index?p?.model??"":v.model))+'<small>'+esc(details)+'</small></th>'
    }).join("")
    const rows=outline(s.rows).map(({row:r,depth})=>'<tr><th scope="row">'+esc(r.kind+" / "+"· ".repeat(depth-1)+r.name)+'</th>'+group.vendors.map(v=>{
      const cell=r.cells[v.id]
      const notes=[scope.note&&cell?.note,scope.evidence&&cell?.evidence].filter(Boolean).join(" · ")
      const points=s.levels?.[r.kind]?.includes(depth)===false?"不计分":score(r,v,doc.weights)+" 分"
      return '<td>'+esc(display(r,v))+" · "+points+'<small>'+esc(notes)+'</small></td>'
    }).join("")+'</tr>').join("")
    return '<h2>'+esc(s.name)+'</h2><section><table><thead><tr><th>指标</th>'+headings+'</tr></thead><tbody>'+rows+'</tbody></table></section>'
  }).join("")+'</body></html>'
}
