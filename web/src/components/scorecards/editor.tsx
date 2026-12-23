import {useState} from "react"
import {Input} from "@capability-ui/input"
import {Select} from "@capability-ui/select"
import {Switch} from "@capability-ui/switch"
import {Textarea} from "@capability-ui/textarea"
import {Button} from "@capability-ui/button"
import {categories,options,rules,states,subtree,uid,vendorLabel,type Cell,type Edit,type Metric,type Section,type Sheet,type Vendor} from "@/lib/scorecard"
import {imageBudget,photoBytes,totalError} from "@/lib/scorecard-images"
import {Materials,Levels} from "./profile"
import {Form} from "./form"

export type Target =
  | {type:"vendor";item?:Vendor}
  | {type:"section";item?:Section}
  | {type:"metric";row?:Metric;parent?:Metric;kind:Metric["kind"]}
  | {type:"cell";row:Metric;vendor:Vendor}
  | {type:"weights"}

interface EditorProps {
  readonly target:Target
  readonly doc:Sheet
  readonly section:Section
  readonly edit:Edit
  readonly close:()=>void
  readonly warning:boolean
  readonly readOnly:boolean
}
const numeric=(s:string)=>s.trim()===""?null:Number(s)
const inRange=(n:number|null,max=1e12)=>n!==null&&Number.isFinite(n)&&Math.abs(n)<=max
const named=(name:string,set:(s:string)=>void,label:string)=>
  <label className="grid gap-1">{label}<Input autoFocus required maxLength={120} value={name} onChange={e=>set(e.target.value)}/></label>

export function Editor({target:t,doc,section,edit,close,warning,readOnly}:EditorProps){
  const group=doc[doc.mode]
  const v=t.type==="vendor"?t.item:undefined
  const row=t.type==="metric"||t.type==="cell"?t.row:undefined
  const cell=t.type==="cell"?t.row.cells[t.vendor.id]:undefined
  const [name,setName]=useState(row?.name??("item" in t?t.item?.name:"")??"")
  const main=section.id===group.sections[0].id
  const budget=t.type==="vendor"?imageBudget(doc,v?.logo,v&&section.profiles?.[v.id]?.image):0
  const [profile,setProfile]=useState((v&&section.profiles?.[v.id])??{})
  const [logo,setLogo]=useState(v?.logo)
  const [model,setModel]=useState((main?v?.model:profile.model)??"")
  const [levels,setLevels]=useState(section.levels)
  const [defaultState,setDefault]=useState(group.defaultState??"不确定")
  const [evidence,setEvidence]=useState(cell?.evidence??"")
  const [ours,setOurs]=useState(v?.ours??!group.vendors.length)
  const [category,setCategory]=useState<Metric["category"]>(cell?.category??row?.category??"常规")
  const [unit,setUnit]=useState(row?.unit??"")
  const [rule,setRule]=useState<Metric["rule"]>(row?.rule??"手动")
  const [low,setLow]=useState(String(row?.low??0))
  const [high,setHigh]=useState(String(row?.high??10))
  const perf=row?.kind==="性能"
  const [value,setValue]=useState(String(cell?.value??(perf?"":"不确定")))
  const [manual,setManual]=useState(String(cell?.score??""))
  const [note,setNote]=useState(cell?.note??"")
  const [weights,setWeights]=useState(doc.weights)
  const [error,fail]=useState("")
  const [remove,deleting]=useState(false)
  const getSection=(g:typeof group)=>g.sections.find(s=>s.id===section.id)!
  const commit=(update:Parameters<Edit>[0])=>{edit(update);close()}
  const threshold=rule==="≥"||rule==="≤"
  const hasItem=t.type==="metric"?!!row:t.type==="vendor"?!!v:t.type==="section"&&!!t.item&&group.sections.length>1
  const title=t.type==="vendor"?(v?"编辑竞品":"添加竞品"):t.type==="section"?(t.item?"编辑子系统":"添加子系统"):
    t.type==="weights"?"评分设置":t.type==="cell"?t.row.name+" · "+vendorLabel(t.vendor):
    row?"编辑指标":t.parent?"添加子指标":"添加"+t.kind+"指标"
  const max=perf?10:doc.weights[category]
  const checkWeights=(next:Sheet["weights"])=>{
    for(const mode of [doc.single,doc.system])for(const s of mode.sections)for(const r of s.rows){
      const cap=next[r===row?category:r.category]
      if(r.kind!=="性能" && Object.values(r.cells).some(c=>c.score!==null && c.score>(c.category?next[c.category]:cap))){
        fail("「"+r.name+"」的手动分超过新上限，请先调整该项。")
        return false
      }
    }
    return true
  }
  function submit(again=false){
    const trimmed=name.trim()
    if(t.type==="weights"){
      if(checkWeights(weights))commit((d,g)=>{d.weights=weights;g.defaultState=defaultState;getSection(g).levels=levels})
    }else if(t.type==="cell"){
      const score=perf||value==="部分具备"?numeric(manual):null
      if(perf&&value!==""&&!inRange(numeric(value)))return fail("请输入有效数值。")
      const next:Cell={value:perf?numeric(value):value as typeof states[number],score,note,evidence,category:!perf&&category!==row?.category?category:undefined}
      commit((_,g)=>{getSection(g).rows.find(r=>r.id===t.row.id)!.cells[t.vendor.id]=next})
    }else if(!trimmed&&!remove)fail("名称不能为空。")
    else if(t.type==="vendor"){
      if(!remove&&photoBytes(profile.image)+photoBytes(logo)>budget)return fail(totalError)
      if(!v&&group.vendors.length>=60)return fail("每种模式最多 60 家。")
      commit((_,g)=>{
        if(remove){
          g.vendors=g.vendors.filter(item=>item.id!==v!.id)
          for(const s of g.sections){
            delete s.profiles?.[v!.id]
            for(const r of s.rows)delete r.cells[v!.id]
          }
          if(v!.ours&&g.vendors.length)g.vendors[0].ours=true
        }else{
          if(ours)g.vendors.forEach(item=>{item.ours=false})
          const item={...v,id:v?.id??uid(),name:trimmed,model:main?model.trim():v?.model??"",ours,logo}
          const part=getSection(g)
          part.profiles??={}
          part.profiles[item.id]={...profile,model:main?undefined:model.trim()}
          if(!v&&g.defaultState&&g.defaultState!=="不确定"){
            for(const s of g.sections)for(const r of s.rows){
              if(r.kind!=="性能")r.cells[item.id]={value:g.defaultState,score:null,note:""}
            }
          }
          if(v)g.vendors[g.vendors.findIndex(o=>o.id===v.id)]=item
          else g.vendors.push(item)
        }
      })
    }else if(t.type==="section"){
      if(!t.item&&group.sections.length>=50)return fail("最多 50 个子系统。")
      commit((_,g)=>{
        if(remove){
          g.sections=g.sections.filter(s=>s.id!==section.id)
          if(main)for(const vendor of g.vendors){
            const info=g.sections[0].profiles?.[vendor.id]
            vendor.model=info?.model??""
            if(info)delete info.model
          }
        }
        else if(t.item)getSection(g).name=trimmed
        else g.sections.push({id:uid(),name:trimmed,rows:[]})
      })
    }else{
      if(remove&&row){
        const {start,end}=subtree(section.rows,row.id)
        return commit((_,g)=>{getSection(g).rows.splice(start,end-start)})
      }
      const lines=row?[trimmed]:trimmed.split(/\r?\n/).map(n=>n.trim()).filter(Boolean)
      if(lines.some(n=>n.length>120))return fail("每行最多 120 字。")
      if(!row && group.sections.reduce((n,s)=>n+s.rows.length,0)+lines.length>3000)return fail("每种模式最多 3000 项指标。")
      const linear=rule==="越大越好"||rule==="越小越好"
      const lower=rule==="手动"?(row?.low??0):numeric(low)
      const upper=linear?numeric(high):(row?.high??10)
      if(lower===null||upper===null||!inRange(lower)||!inRange(upper))return fail("请填写有效范围。")
      if(linear&&lower>=upper)return fail("上限必须大于下限。")
      if(!checkWeights(weights))return
      const index=row?section.rows.findIndex(r=>r.id===row.id):t.parent?subtree(section.rows,t.parent.id).end:section.rows.length
      edit((_,g)=>{
        const rows=getSection(g).rows
        rows.splice(index,row?1:0,...lines.map(n=>({
          id:row?.id??uid(),kind:t.kind,name:n,parent:row?.parent??t.parent?.id??null,
          category,unit,rule,low:lower,high:upper,cells:row?.cells??(t.kind==="性能"||!group.defaultState||group.defaultState==="不确定"?{}:
            Object.fromEntries(g.vendors.map(item=>[item.id,{value:group.defaultState!,score:null,note:""}])))
        })))
      })
      if(again){setName("");fail("")}
      else close()
    }
  }
  if(remove&&!readOnly)return <Form title={"删除「"+name+"」？"} confirm={submit} submit="确认删除" cancel={()=>deleting(false)}>
    {v?"这家竞品的全部对比值会一起删除。"+(v.ours?"剩余第一家将成为我方。":""):"下级指标及所有竞品在这些指标上的数据也会删除。"}
  </Form>
  return <Form title={title} confirm={submit} cancel={close} readOnly={readOnly} error={readOnly?"发生版本冲突，本次编辑无法提交。请先复制需要保留的内容，再关闭。":warning?"请先确认或取消当前编辑。":error}>
    {t.type==="weights"&&<>
      <p>具备计满分，部分具备默认计一半。不具备与不确定计零分。两种模式共用分值，各级指标独立计分。</p>
      {categories.map(k=><label key={k}>{k}<Input type="number" required min={0} max={10} step="0.1" defaultValue={weights[k]} onChange={e=>setWeights({...weights,[k]:Number(e.target.value)})}/></label>)}
      <Select label="新增功能默认状态" disabled={readOnly} value={defaultState} options={options(states)} onValueChange={s=>setDefault(s as typeof defaultState)}/>
      <Levels levels={levels} set={setLevels}/>
    </>}
    {t.type==="vendor"&&<>
      {named(name,setName,"厂家名称")}
      <label>产品型号<Input maxLength={100} value={model} onChange={e=>setModel(e.target.value)}/></label>
      <Materials budget={budget} profile={profile} change={setProfile} logo={logo} setLogo={setLogo}/>
      <label className="flex items-center gap-2"><Switch checked={ours} onCheckedChange={setOurs} disabled={v?.ours||!group.vendors.length}/>设为我方</label>
    </>}
    {t.type==="section"&&named(name,setName,"子系统名称")}
    {t.type==="metric"&&<>
      {row?named(name,setName,"指标名称"):<label>指标名称<Textarea aria-label="指标名称" autoFocus required placeholder="每行一个指标，可批量粘贴" onKeyDown={e=>{
        if(e.key==="Enter"&&!e.nativeEvent.isComposing&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&name.trim()&&!readOnly){
          e.preventDefault()
          if(e.currentTarget.closest("fieldset")?.querySelector(":invalid"))return
          submit(true)
        }
      }} value={name} onChange={e=>setName(e.target.value)}/>
        <span className="text-xs text-muted-foreground">{t.parent?"上级 · "+t.parent.name:"一级指标"} · Enter 连续添加，Ctrl+Enter 完成 · 将新增 {name.split("\n").filter(n=>n.trim()).length} 项</span></label>}
      {t.kind!=="性能"?<Select disabled={readOnly} label="指标类别" value={category} options={options(categories)} onValueChange={s=>setCategory(s as typeof category)}/>:
        <>
          <label>单位<Input maxLength={24} value={unit} onChange={e=>setUnit(e.target.value)}/></label>
          <Select disabled={readOnly} label="性能评分规则" value={rule} options={options(rules)} onValueChange={s=>setRule(s as typeof rule)}/>
          {rule!=="手动"&&<label>{threshold?"达标阈值":"下限"}<Input required type="number" step="any" value={low} onChange={e=>setLow(e.target.value)}/></label>}
          {rule!=="手动"&&!threshold&&<label>上限<Input required type="number" step="any" value={high} onChange={e=>setHigh(e.target.value)}/></label>}
        </>}
    </>}
    {t.type==="cell"&&<>
      {perf?<label>性能数值 {unit}<Input autoFocus type="number" step="any" value={value} onChange={e=>setValue(e.target.value)}/></label>:
        <Select disabled={readOnly} label="功能状态" value={value} options={options(states)} onValueChange={setValue}/>}
      {(perf||value==="部分具备")&&<label>手动分（0–{max}）<Input type="number" step="0.1" min={0} max={max} placeholder={perf&&rule==="手动"?"留空计 0 分":"留空按规则计算"} value={manual} onChange={e=>setManual(e.target.value)}/></label>}
      {!perf&&<Select label="该厂家功能类别" disabled={readOnly} value={category} options={options(categories)} onValueChange={s=>setCategory(s as typeof category)}/>}
      <label>佐证材料<Input value={evidence} maxLength={2000} onChange={e=>setEvidence(e.target.value)}/></label>
      <label>备注与依据<Textarea value={note} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label>
    </>}
    {hasItem&&<Button type="button" variant="outline" className="justify-self-start text-destructive" onClick={()=>deleting(true)}>删除</Button>}
  </Form>
}
