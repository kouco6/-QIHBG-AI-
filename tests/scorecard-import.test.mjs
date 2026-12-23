import test,{after} from "node:test"
import assert from "node:assert/strict"
import {createServer} from "../web/node_modules/vite/dist/node/index.js"
import {utils,write,read} from "../web/node_modules/@e965/xlsx/xlsx.mjs"

const server=await createServer({root:new URL("../web",import.meta.url).pathname,server:{middlewareMode:true,ws:false},appType:"custom"})
after(()=>server.close())
const {blank,combine,empty,metric,numberField,parseJson,validatePreview}=await server.ssrLoadModule("/src/lib/scorecard-import.ts")
const {toBook,fromBook}=await server.ssrLoadModule("/src/lib/scorecard-excel.ts")
const {score,uid}=await server.ssrLoadModule("/src/lib/scorecard.ts")
const vendor=name=>({id:uid(),name,model:"",ours:true})
function system(){
  const doc=blank("system"),main=doc.system.sections[0]
  doc.system.vendors=[vendor("甲")]
  const sub=empty("分区")
  doc.system.sections.push(sub)
  const root=metric("指标","功能",null)
  sub.rows=[root,metric("子项","功能",root.id)]
  main.rows.push(metric("主项","功能",null))
  return doc
}
test("同源副本追加分组和跨分组移动的指标，保留已有 ID 及新树的父子引用",()=>{
  const base=system(),src=structuredClone(base),v=vendor("乙")
  src.system.vendors=[v]
  const [main,sub]=src.system.sections
  sub.name="改名"
  sub.rows[1].cells[v.id]={value:"具备",score:null,note:""}
  const merged=combine(src,base,true).system.sections
  assert.equal(merged.length,3)
  assert.notEqual(merged[2].id,sub.id)
  assert.notEqual(merged[2].rows[0].id,sub.rows[0].id)
  assert.equal(merged[2].rows[1].parent,merged[2].rows[0].id)
  assert.equal(merged[2].rows[1].cells[v.id].value,"具备")
  assert.equal(merged[0].rows[0].id,main.rows[0].id)
  main.rows.push(...sub.rows.splice(0))
  const rows=combine(src,base,true).system.sections[0].rows
  assert.notEqual(rows[1].id,base.system.sections[1].rows[0].id)
  assert.equal(rows[2].parent,rows[1].id)
})
test("预览拒绝多单品分组、重复分组和跨组重复指标、无效父级及计分层级",()=>{
  for(const mutate of [
    d=>d.single.sections.push(empty("重复")),
    d=>d.system.sections[1].id=d.system.sections[0].id,
    d=>d.system.sections[1].rows[0].id=d.system.sections[0].rows[0].id,
    d=>d.system.sections[1].rows[1].parent=d.system.sections[0].rows[0].id,
    d=>d.system.sections[0].levels={功能:[1,1]}
  ]){
    const doc=system()
    mutate(doc)
    assert.throws(()=>validatePreview(doc))
  }
})
test("预览核对权重、覆盖类别的分数范围、精度、数值及文本限制",()=>{
  const doc=system(),v=doc.system.vendors[0],r=doc.system.sections[1].rows[0]
  const c=r.cells[v.id]={value:"部分具备",score:5,note:"",category:"控标"}
  validatePreview(doc)
  for(const [obj,key,bad] of [[doc.weights,"应标",10.1],[doc.weights,"常规",0.25],[v,"model","字".repeat(101)],
    [v,"name","   "],[r,"low",-1e13],[r,"unit","x".repeat(25)],[c,"score",5.1],[c,"score",0.06],
    [c,"evidence","字".repeat(2001)],[c,"note","\0"],[r,"name","字".repeat(121)]]){
    const prev=obj[key]
    obj[key]=bad
    assert.throws(()=>validatePreview(doc),Error,key)
    obj[key]=prev
  }
})
const legacy=(dimensions,data,extra={})=>parseJson(JSON.stringify({mode:"single",dimensions,products:[{name:"甲",id:"p",data,...extra}]}),"样本")
test("自动性能不读遗留手动分，显式人工零分仍保留，旧方向可回退",()=>{
  const parse=(extra,record)=>legacy([{key:"perf",kind:"performance",tree:[{id:"x",name:"延迟",scoringMode:"AUTO_LINEAR",valMin:0,valMax:10,...extra}]}],{x:record}).doc
  for(const [def,rec,want] of [[{metricType:"MAX_BEST"},{raw:5,scoreAuto:5,score:5,scoreManual:9,isManual:false},5],
    [{dir:"lower"},{raw:2,isManual:false},8],[{metricType:"MAX_BEST",dir:"lower"},{raw:2,isManual:false},2],
    [{},{raw:5,scoreManual:0,isManual:true},0],[{},{raw:2,score:8},8]]){
    const d=parse(def,rec)
    assert.equal(score(d.single.sections[0].rows[0],d.single.vendors[0],d.weights),want)
  }
})
test("空串按不确定，空资料、层级归一化与未命名维度",()=>{
  const dims=[{key:"func",kind:"feature",tree:[{id:"x",name:"甲"}],scoreLevels:[2,1,1]},
    {key:"custom",kind:"feature",tree:[{id:"y",name:"乙"}],scoreLevels:[1,2]}]
  const d=legacy(dims,{x:{state:""}},{salesAnalysis:null,techAdvancement:null}).doc
  const s=d.single.sections[0]
  assert.deepEqual(s.levels.功能,[1,2])
  assert.equal(s.rows[0].cells[d.single.vendors[0].id].value,"不确定")
  assert.equal(s.rows[1].name,"custom / 乙")
  dims[0].scoreLevels=[1.1]
  assert.throws(()=>legacy(dims,{}))
})
function workbook(rows){
  const sheet=utils.aoa_to_sheet([["维度","一级功能","二级功能","三级功能","甲"],...rows])
  const book=utils.book_new()
  utils.book_append_sheet(book,sheet,"功能清单")
  return fromBook(write(book,{type:"array",bookType:"xlsx"}),"样本").doc
}
test("Excel 精简表首行不能泄漏到型号、资料，状态按完整标记识别",()=>{
  const d=workbook(["N/A","Not sure","-","NA","--","—","yes","N"].map(value=>["功能","技术先进性评估","","",value]))
  const s=d.single.sections[0],v=d.single.vendors[0]
  assert.deepEqual(s.rows.map(r=>r.cells[v.id].value),[...Array(6).fill("不确定"),"具备","不具备"])
  assert.equal(v.model,"")
  assert.equal(s.profiles[v.id].technology,undefined)
  for(const token of ["0.5","100%","Yesterday","Nobody"])assert.throws(()=>workbook([["功能","指标","","",token]]))
})
test("Excel 千分位正负数和非法分隔符",()=>{
  const d=workbook([["性能","速度","","",{t:"n",v:48000,z:"#,##0"}]])
  assert.equal(d.single.sections[0].rows[0].cells[d.single.vendors[0].id].value,48000)
  assert.equal(numberField("-1,234.5"),-1234.5)
  assert.throws(()=>numberField("1,23"))
})
test("Excel 自定义权重丢失时，指出分组、指标及可用分数范围",()=>{
  const d=system(),row=d.system.sections[1].rows[0]
  d.weights.控标=8
  row.category="控标"
  row.cells[d.system.vendors[0].id]={value:"部分具备",score:6,note:""}
  assert.throws(()=>validatePreview(fromBook(toBook(d),"样本").doc),/分区.*指标.*0.*5/)
})
test("Excel 表名清理引号、保留名、截断和重名",()=>{
  const d=system()
  d.system.sections.push(...["History","'''","甲".repeat(25)+"'乙"].map(empty))
  d.system.sections[0].name="'甲'"
  d.system.sections[1].name="甲"
  const names=read(toBook(d),{type:"array"}).SheetNames
  assert.equal(new Set(names).size,5)
  assert(names.every(n=>!!n&&!/^'|'$|^history$/i.test(n)))
})

test("两种模式的图按引用累计，替换时扣除旧图，超限、改后缀和截断图拒收",async()=>{
  const {imageBudget,photoLimit,checkPhoto}=await server.ssrLoadModule("/src/lib/scorecard-images.ts")
  const jpeg=Buffer.alloc(photoLimit)
  jpeg.set([255,216,255,224,0,2,255,217])
  const logo="data:image/jpeg;base64,"+jpeg.toString("base64")
  const d=system(),v=d.system.vendors[0]
  v.logo=logo
  d.single.vendors=Array.from({length:7},(_,i)=>({...vendor(String(i)),ours:i===0,logo}))
  assert.equal(imageBudget(d),0)
  assert.equal(imageBudget(d,v.logo),photoLimit)
  validatePreview(d)
  d.system.sections[0].profiles={[v.id]:{image:logo}}
  assert.throws(()=>validatePreview(d),/16 MB/)
  assert.throws(()=>checkPhoto(logo.replace("jpeg","png")),/格式/)
  assert.throws(()=>checkPhoto("data:image/jpeg;base64,/9j/AAAA"),/格式/)
  assert.throws(()=>checkPhoto("data:image/jpeg;base64,/9j/AA="),/编码/)
  assert.throws(()=>checkPhoto("data:image/jpeg;base64,"+Buffer.alloc(photoLimit+1).toString("base64")),/2 MB/)
})

test("系统模式的空资料与重复计分层级不影响子系统导入",()=>{
  const sub={name:"子系统",model:null,salesAnalysis:null,techAdvancement:null,
    _dimensions:[{key:"func",kind:"feature",tree:[{id:"r",name:"功能项"}],scoreLevels:[1,1]}]}
  const d=parseJson(JSON.stringify({mode:"system",dimensions:[],products:[{id:"p",name:"甲",subProducts:[sub]}]}),"系统").doc
  const item=validatePreview(d).system.sections[1]
  assert.deepEqual(item.levels.功能,[1])
  assert.equal(item.profiles[d.system.vendors[0].id].model,undefined)
})
test("Excel 保留指标前的型号、价格和资料，指标中的同名文字不会覆盖它们",()=>{
  const d=workbook([["对标型号","","","","X1"],["成本价格","","","","100"],
    ["","销量分析","","","资料"],["功能","技术先进性","","","具备"],["功能","成本价格","","","否"]])
  const v=d.single.vendors[0],p=d.single.sections[0].profiles[v.id]
  assert.equal(v.model,"X1")
  assert.equal(p.cost,"100")
  assert.equal(p.sales,"资料")
  assert.equal(p.technology,undefined)
})
test("性能上限、精度与实测范围在预览阶段校验",()=>{
  const doc=system(),row=doc.system.sections[0].rows[0]
  row.kind="性能"
  const cell=row.cells[doc.system.vendors[0].id]={value:-1e12,score:10,note:""}
  validatePreview(doc)
  for(const bad of [10.1,-0.1,0.01]){
    cell.score=bad
    assert.throws(()=>validatePreview(doc),/主项.*0.*10/)
  }
  cell.score=null
  cell.value=1e13
  assert.throws(()=>validatePreview(doc),/主项.*性能值/)
})

test("V2.79 系统往返保留按层计分、自动舍入、手动零分与分项排名",async()=>{
  const {compatible}=await server.ssrLoadModule("/src/lib/scorecard-export.ts")
  const {ranking}=await server.ssrLoadModule("/src/lib/scorecard.ts")
  const doc=system(),[main,sub]=doc.system.sections,a=doc.system.vendors[0],b={...vendor("乙"),ours:false}
  doc.system.vendors.push(b)
  const cell=(value,score=null)=>({value,score,note:""})
  main.rows=[{...metric("时延","性能",null),rule:"越小越好",unit:"ms",high:200,cells:{[a.id]:cell(9),[b.id]:cell(0,0)}}]
  sub.levels={功能:[2]}
  sub.rows[0].cells[a.id]=cell("具备")
  sub.rows[1].cells[a.id]=cell("部分具备")
  sub.rows[1].cells[b.id]=cell("具备")
  const pack=JSON.stringify(compatible("历史系统",doc))
  const imported=validatePreview(parseJson(pack,"历史系统").doc)
  for(const d of [doc,imported]){
    const scores=ranking(d.system,d.weights)
    assert.deepEqual(scores.map(t=>[t.total,t.rank,t.points.性能]),[[10.1,1,9.6],[1,2,0]])
  }
})
test("HTML 报告分项、打印表头和对外字段隔离，关闭总结不泄漏分析",async()=>{
  const {offline,defaults}=await server.ssrLoadModule("/src/lib/scorecard-export.ts")
  const doc=system(),v=doc.system.vendors[0],main=doc.system.sections[0]
  main.profiles={[v.id]:{cost:"私密成本",bid:"内部报价",technology:"保密技术"}}
  main.rows[0].cells[v.id]={value:"具备",score:null,note:"内部备注",evidence:"内部佐证"}
  const html=offline("测试<script>",doc,defaults)
  assert.match(html,/总分排名与构成/)
  assert.match(html,/&lt;script&gt;/)
  assert.match(html,/@media print/)
  assert.match(html,/分析总结/)
  assert.equal(html.match(/<thead>/g).length,3)
  assert.doesNotMatch(html,/私密成本|内部报价|内部备注|内部佐证|保密技术|<script/i)
  const internal=offline("内部",doc,{...defaults,summary:false,cost:true,note:true})
  assert.match(internal,/私密成本/)
  assert.match(internal,/内部备注/)
  assert.doesNotMatch(internal,/内部报价|保密技术|内部佐证|分析总结|关键差距/)
})
