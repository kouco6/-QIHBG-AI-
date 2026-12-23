import test from "node:test"
import assert from "node:assert/strict"
import {different,score,ranking,subtree} from "../web/src/lib/scorecard-math.ts"

const weights={控标:5,应标:3,常规:1}
const a={id:"a"},b={id:"b"}
const row=(rule,value,manual=null)=>({
  kind:"性能",rule,low:-5,high:15,cells:{a:{value,score:manual}}
})
test("性能封顶、边界、空值与手动覆盖",()=>{
  for(const [rule,v,expected] of [
    ["越大越好",-8,0],["越小越好",-8,10],["越大越好",0,2.5],
    ["越小越好",0,7.5],["越小越好",18,0],["越大越好",18,10],
    ["≥",-5,10],["≤",-5,10],["≤",0,0],["≥",null,0],["手动",12,0]
  ])assert.equal(score(row(rule,v),a,weights),expected)
  assert.equal(score(row("越小越好",0,0),a,weights),0)
  const r=row("越大越好",32)
  r.cells.b={value:48}
  assert.equal(score(r,a,weights),score(r,b,weights))
  assert(different(r,[a,b],weights))
  assert(different(row("手动",0),[a,b],weights))
  assert(!different(row("手动",null),[a,b],weights))
})
test("同参数或同状态时按实际算分识别差异，手动值与自动值等分时一致",()=>{
  const r=row("越大越好",0)
  r.cells.b={value:0,score:0}
  assert(different(r,[a,b],weights))
  r.cells.b.score=2.5
  assert(!different(r,[a,b],weights))
  const feature={kind:"功能",category:"控标",cells:{a:{value:"部分具备"},b:{value:"部分具备",score:0.2}}}
  const small={...weights,控标:0.5}
  assert(different(feature,[a,b],small))
  const totals=ranking({vendors:[a,b],sections:[{rows:[feature]}]},small)
  assert.deepEqual(totals.map(t=>[t.total,t.rank]),[[0.25,1],[0.2,2]])
  assert(!different(feature,[],small))
  assert(!different(feature,[a],small))
})
test("分组汇总、并列名次、部分具备和 AI 指标不重复计分",()=>{
  const r={kind:"AI智慧力",category:"控标",cells:{a:{value:"部分具备"},b:{value:"具备"}}}
  const group={vendors:[a,b],sections:[{rows:[r]},{rows:[row("越大越好",0)]}]}
  assert.deepEqual(ranking(group,weights).map(s=>[s.total,s.rank]),[[5,1],[5,1]])
  r.cells.a.score=1
  assert.deepEqual(ranking(group,weights).map(s=>[s.total,s.rank]),[[3.5,2],[5,1]])
})
test("子树移动边界不跨根节点",()=>{
  const rows=[{id:"a"},{id:"b",parent:"a"},{id:"c",parent:"b"},{id:"d"}]
  assert.deepEqual(subtree(rows,"a"),{start:0,end:3})
  assert.deepEqual(subtree(rows,"b"),{start:1,end:3})
})
