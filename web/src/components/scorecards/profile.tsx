import {useState,type Dispatch,type SetStateAction} from "react"
import {Button} from "@capability-ui/button"
import {Input} from "@capability-ui/input"
import {Checkbox} from "@capability-ui/checkbox"
import {depths,kinds,type Profile,type Section} from "@/lib/scorecard"
import {checkPhoto,photoBytes,photoLimit,photoError,totalError} from "@/lib/scorecard-images"

interface PhotoProps {
  budget:number
  label:string
  value?:string
  change:(value?:string)=>void
}
function Photo({budget,label,value,change}:PhotoProps){
  const [error,fail]=useState("")
  const [busy,wait]=useState(false)
  async function pick(file:File){
    wait(true)
    fail("")
    try{
      if(!["image/png","image/jpeg"].includes(file.type)||file.size>photoLimit)throw Error(photoError)
      if(file.size>budget)throw Error(totalError)
      const source=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(String(reader.result))
        reader.onerror=reject
        reader.readAsDataURL(file)
      })
      checkPhoto(source)
      const img=new Image()
      img.src=source
      await img.decode()
      change(source)
    }catch(e){fail(e instanceof Error&&e.name==="Error"?e.message:photoError)}
    finally{wait(false)}
  }
  return <div className="grid min-w-0 gap-1" aria-busy={busy}>
    <label>{label}<Input type="file" disabled={busy} accept="image/png,image/jpeg" onChange={e=>{
      const file=e.target.files?.[0]
      e.target.value=""
      if(file)void pick(file)
    }}/></label>
    {busy&&<span role="status">正在读取…</span>}
    {value&&<div className="flex items-center gap-2"><img className="size-16 rounded border object-contain" src={value} alt={label}/>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>{fail("");change()}}>移除{label}</Button></div>}
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </div>
}
const fields={bid:"标书价格",cost:"成本价格",ecommerce:"电商价格",sales:"销量分析",technology:"技术先进性"}
interface MaterialsProps {
  profile:Profile
  budget:number
  change:Dispatch<SetStateAction<Profile>>
  logo?:string
  setLogo:(value?:string)=>void
}
export function Materials({budget,profile,change,logo,setLogo}:MaterialsProps){
  return <>
    <div className="grid gap-2 sm:grid-cols-2">
      <Photo budget={budget-photoBytes(logo)} label="产品图片" value={profile.image} change={image=>change(p=>({...p,image}))}/>
      <Photo budget={budget-photoBytes(profile.image)} label="厂家 Logo" value={logo} change={setLogo}/>
    </div>
    <p className="text-xs text-muted-foreground">PNG 或 JPEG，单张最多 2 MB，整表最多 16 MB。Logo 在当前模式共用。</p>
    <details><summary className="cursor-pointer text-primary">价格与产品资料</summary>
      {Object.entries(fields).map(([key,label])=><label key={key}>{label}<Input maxLength={2000} value={profile[key as keyof Profile]??""} onChange={e=>change({...profile,[key]:e.target.value})}/></label>)}
    </details>
  </>
}
interface LevelProps {
  levels:Section["levels"]
  set:(value:Section["levels"])=>void
}
export function Levels({levels,set}:LevelProps){
  return <div className="grid gap-2">
    <strong>当前分组计分层级</strong>
    {kinds.map(kind=>{
      const active=levels?.[kind]??depths
      return <div className="flex flex-wrap items-center gap-2" key={kind}>
        <span className="w-16">{kind}</span>
        {depths.map(n=><label key={n} className="flex items-center gap-1"><Checkbox aria-label={kind+n+"级"} checked={active.includes(n)}
          disabled={active.includes(n)&&active.length===1}
          onCheckedChange={yes=>set({...levels,[kind]:yes?[...active,n].sort():active.filter(x=>x!==n)})}/>{n}</label>)}
      </div>
    })}
    <p className="text-xs text-muted-foreground">每个维度至少选一级。折叠和筛选不影响计分。AI 智慧力按功能类别计入一次。</p>
  </div>
}
