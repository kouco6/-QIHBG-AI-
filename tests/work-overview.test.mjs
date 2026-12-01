import test from 'node:test'
import assert from 'node:assert/strict'
import {unitRange,inputValue,fromInput,moveUnit,initialSelection,selectedRange,compareRanges,calculate,chartRanges,at} from '../web/src/lib/work-overview.ts'

test('calendar navigation including ISO week 53 and leap month',()=>{
 assert.deepEqual(unitRange('2026-10-14','week'),{s:'2026-10-12',e:'2026-10-18'})
 assert.equal(inputValue('2027-01-01','week'),'2026-W53')
 assert.equal(fromInput('2026-W53','week'),'2026-12-28')
 assert.equal(fromInput('2025-W53','week'),null)
 assert.equal(fromInput('2026-02-30','day'),null)
 assert.deepEqual(unitRange('2024-02-12','month'),{s:'2024-02-01',e:'2024-02-29'})
 assert.equal(moveUnit('2026-01-31',1,'month'),'2026-02-01')
 const t=initialSelection('2026-11-27','week','span')
 assert.deepEqual(selectedRange(t),{s:'2026-11-02',e:'2026-11-29'})
 assert.equal(chartRanges(t,selectedRange(t)).length,4)
 const c={...initialSelection('2026-11-27','month','compare'),compare:['2026-09-13','2026-11-17','2026-11-01']}
 assert.equal(compareRanges(c).length,2)
 assert.deepEqual(selectedRange({...t,mode:'single',anchor:'2026-10-14'}),{s:'2026-10-12',e:'2026-10-18'})
})
const h=(date,stage,version='V1.0',due=null,key=true)=>({date,stage,version,due,key,known:true,label:stage,action:'created',at:date+'T00:00:00Z'})
const task=(id,history)=>({id,flow:id,name:id,kind:'research',type:'single',created:'2026-10-01',history})
const facts={today:'2026-11-27',tasks:[task('t1',[h('2026-10-01','research','V1.0','2026-10-10'),h('2026-10-15','internal'),h('2026-10-20','done'),h('2026-11-01','research','V2.0')]),task('t2',[h('2026-10-01','research','V1.0','2026-10-10'),h('2026-10-08','paused','V1.0','2026-10-10',false)]),task('t3',[])],publications:[{id:'p1',project:'t1',date:'2026-10-20'},{id:'p2',project:'t1',date:'2026-11-15'}],production:[{date:'2026-10-21'}]}
test('historical snapshots never use latest status or latest due date',()=>{
 const c=calculate(facts,{s:'2026-10-12',e:'2026-10-18'})
 assert.equal(c.results.length,0);assert.equal(c.moved.length,1);assert.equal(c.stock.length,2);assert.equal(c.overdue.length,0);assert.equal(c.unknown.length,1)
 assert.equal(at(facts.tasks[0],'2026-10-12').due,'2026-10-10')
 assert.equal(calculate(facts,{s:'2026-10-11',e:'2026-10-12'}).overdue.length,1)
 assert.equal(at(facts.tasks[0],'2026-10-21').stage,'done')
 assert.equal(at(facts.tasks[0],'2026-10-21').version,'V1.0')
 assert.equal(at(facts.tasks[0],'2026-11-02').version,'V2.0')
})
test('formal versions, unique moved tasks, independent period-end stocks and future data',()=>{
 const c=calculate(facts,{s:'2026-10-01',e:'2026-11-30'})
 assert.equal(c.results.length,2);assert.equal(c.moved.length,2);assert.equal(c.stock.length,2);assert.equal(c.cut,'2026-11-27');assert.equal(c.production.length,1)
 const future=calculate(facts,{s:'2026-12-01',e:'2026-12-31'})
 for(const k of ['results','moved','stock','overdue','production'])assert.equal(future[k].length,0)
 assert.equal(future.future,true)
 assert.equal(calculate(facts,{s:'2026-11-30',e:'2026-10-01'}).valid,false)
 const t=initialSelection('2026-11-27','year')
 assert.equal(chartRanges(t,selectedRange(t)).length,12)
 assert.ok(chartRanges({...t,period:'custom'}, {s:'1900-01-01',e:'2026-12-31'}).length<=12)
})
