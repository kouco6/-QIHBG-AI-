import type {Metric,Sheet,Vendor,Section} from "./scorecard"

export const vendorLabel = (v:Vendor) => [v.name,v.model].filter(Boolean).join(" ")
export const categoryFor=(row:Metric,v:Vendor)=>row.cells[v.id]?.category??row.category
export const counted=(s:Section,r:Metric,depth:number)=>s.levels?.[r.kind]?.includes(depth)??true
export const raw = (r:Metric, v:Vendor) => r.cells[v.id]?.value ?? (r.kind==="性能"?null:"不确定")
export function display(r:Metric,v:Vendor){
  const value = raw(r,v)
  return value===null ? "未填写" : typeof value==="number" ? value+r.unit : value
}
export function different(row:Metric, vendors:Vendor[], weights:Sheet["weights"]){
  if(vendors.length<2)return false
  const first=vendors[0]
  const value=raw(row,first), points=score(row,first,weights)
  return vendors.some(v=>raw(row,v)!==value || score(row,v,weights)!==points)
}
// Keep V2.79 operation order at half-tenth boundaries, especially MIN_BEST.
const round = (n:number) => Math.round((n+Number.EPSILON)*10)/10
export function score(r:Metric,v:Vendor, weights:Sheet["weights"]){
  const entry=r.cells[v.id], value=raw(r,v)
  if(entry?.score!=null) return entry.score
  if(r.kind!=="性能"){
    const max=weights[categoryFor(r,v)]
    return value==="具备"?max:value==="部分具备"?max/2:0
  }
  if(typeof value!=="number" || r.rule==="手动") return 0
  if(r.rule==="≥") return value>=r.low?10:0
  if(r.rule==="≤") return value<=r.low?10:0
  const offset=r.rule==="越大越好"?value-r.low:r.high-value
  return round(Math.max(0,Math.min(10,10*offset/(r.high-r.low))))
}
export function ranking(group:Sheet["single"],weights:Sheet["weights"]){
  const included=group.sections.flatMap(section=>outline(section.rows)
    .filter(({row,depth})=>counted(section,row,depth)))
  const totals=group.vendors.map(vendor=>{
    const points={控标:0,应标:0,常规:0,性能:0}
    for(const {row} of included){
      points[row.kind==="性能"?"性能":categoryFor(row,vendor)]+=score(row,vendor,weights)
    }
    const total=Number(Object.values(points).reduce((a,b)=>a+b,0).toFixed(2))
    return {vendor,total,points}
  })
  return totals.map(v=>({...v,rank:1+totals.filter(other=>other.total>v.total).length}))
}

export function outline(rows:Metric[]){
  const depths=new Map<string,number>()
  return rows.map(row=>{
    const depth=row.parent?(depths.get(row.parent)??0)+1:1
    depths.set(row.id,depth)
    return {row,depth}
  })
}
export function subtree(rows:Metric[],id:string){
  const tree=outline(rows)
  const start=tree.findIndex(item=>item.row.id===id)
  if(start<0) throw new Error("指标不存在。")
  let end=start+1
  while(end<tree.length && tree[end].depth>tree[start].depth) end++
  return {start,end}
}

// Move a contiguous preorder span. Invalid drops leave the original array untouched.
export function moveBranch(rows:Metric[],source:string,target:string,position:"before"|"child"|"after"){
  const {start,end}=subtree(rows,source)
  const anchor=rows.find(r=>r.id===target)
  if(!anchor||anchor.kind!==rows[start].kind)throw Error("只能在同一维度内移动。")
  const branch=rows.slice(start,end)
  if(branch.includes(anchor))throw Error("不能移入自身或下级指标。")
  const rest=rows.filter((_,i)=>i<start||i>=end)
  const at=subtree(rest,target)
  branch[0]={...branch[0],parent:position==="child"?target:anchor.parent}
  rest.splice(position==="before"?at.start:at.end,0,...branch)
  if(outline(rest).some(item=>item.depth>5))throw Error("移动后超过五级。")
  return rest
}
