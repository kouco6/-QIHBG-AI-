import {useEffect,useState} from "react"
import {Button} from "@capability-ui/button"
import {Skeleton} from "@capability-ui/skeleton"
import {cards,route,type Meta,type Project} from "@/lib/scorecard"
import {denied,message,type SessionProps} from "@/hooks/use-scorecard"
import {Library} from "./library"
import {Workspace} from "./workspace"

type ScorecardPageProps = SessionProps & Readonly<{id?:string}>
export default function ScorecardPage({id,...session}:ScorecardPageProps){
  const [data,setData]=useState<Project|Meta[]>()
  const [error,setError]=useState("")
  const [attempt,retry]=useState(0)
  const {refreshAccount}=session
  useEffect(()=>{
    let active=true
    const load=id?cards.get(id):cards.list()
    void load.then(value=>{if(active)setData(value)}).catch(e=>{
      if(!active)return
      setError(message(e))
      if(denied(e)) void refreshAccount()
    })
    const focus=()=>void refreshAccount()
    window.addEventListener("focus",focus)
    return ()=>{active=false;window.removeEventListener("focus",focus)}
  },[id,attempt,refreshAccount])
  if(error)return <section className="grid justify-items-start gap-3">
    <h1>竞品跑分表</h1><p role="alert">{error}</p>
    <Button onClick={()=>{setError("");retry(a=>a+1)}}>重试</Button>
    {id&&<Button variant="outline" onClick={()=>location.hash=route}>返回跑分表库</Button>}
  </section>
  if(!data)return <Skeleton className="h-64 w-full" role="status" aria-label="正在加载跑分表"/>
  if(Array.isArray(data))return <Library items={data} session={session} update={setData}/>
  return <Workspace initial={data} session={session}/>
}
