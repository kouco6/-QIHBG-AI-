import {useCallback,useEffect,useRef,useState} from "react"
import {PlatformApiError} from "@/lib/platform-api"
import {cards,uid,type Edit,type Project,type Sheet} from "@/lib/scorecard"
import type {LeaveGuard} from "@/components/templates-page"

export type SessionProps = Readonly<{
  owner:string
  registerGuard:(guard:LeaveGuard|null)=>void
  refreshAccount:()=>Promise<void>
}>
export const message = (e:unknown) => e instanceof PlatformApiError ? e.message : "未能确认操作结果，请重试。"
export const denied = (e:unknown) => e instanceof PlatformApiError && [401,403].includes(e.status)
export const isConflict = (e:unknown) => e instanceof PlatformApiError && e.status===409
type Pending = {requestId:string;revision:number;action:"save"|"snapshot";document:Sheet}

export function useScorecard(initial:Project,session:SessionProps){
  const {registerGuard,refreshAccount}=session
  const [doc,setDoc]=useState(initial.document)
  const [revision,setRevision]=useState(initial.revision)
  const [status,setStatus]=useState("已保存")
  const [error,setError]=useState("")
  const [conflict,setConflict]=useState(false)
  const [discard,setDiscard]=useState(false)
  const [editing,setEditing]=useState(false)
  const state=useRef({current:initial.document,saved:initial.document,revision:initial.revision,
    pending:null as Pending|null, running:null as Promise<boolean>|null, blocked:false, editing:false})
  const blockConflict=useCallback((e:unknown)=>{
    if(!isConflict(e))return false
    state.current.blocked=true
    state.current.pending=null
    setConflict(true)
    setStatus("版本冲突 · 只读")
    setError(message(e)+" 本窗口只读，载入服务器版本后可继续编辑。")
    return true
  },[])
  const edit:Edit=change=>{
    const s=state.current
    if(s.blocked)return
    const next=structuredClone(s.current)
    change(next,next[next.mode])
    s.current=next
    setDoc(next)
    setStatus("待保存")
  }
  const save=useCallback(async function flush(manual=false):Promise<boolean>{
    const s=state.current
    if(s.blocked) return false
    if(s.running){
      const ok=await s.running
      if(!ok || (!manual && s.current===s.saved)) return ok
      return flush(manual)
    }
    if(!manual && !s.pending && s.current===s.saved) return true
    const pending=s.pending??{requestId:uid(),revision:s.revision,action:manual?"snapshot":"save",document:s.current}
    s.pending=pending
    setStatus("保存中…")
    setError("")
    s.running=cards.write("/"+initial.id,"PATCH",pending).then(result=>{
      s.revision=result.revision
      s.saved=pending.document
      s.pending=null
      setRevision(result.revision)
      setStatus(s.current===s.saved?"已保存":"待保存")
      return true
    }).catch((e:unknown)=>{
      if(denied(e)) void refreshAccount()
      if(blockConflict(e))return false
      if(e instanceof PlatformApiError && e.status>=400 && e.status<500) s.pending=null
      setError(message(e))
      setStatus("未保存")
      return false
    }).finally(()=>{s.running=null})
    const ok=await s.running
    if(ok && s.current!==s.saved) return flush()
    return ok
  },[initial.id,refreshAccount,blockConflict])

  useEffect(()=>{
    if(error || conflict || status!=="待保存") return
    const timer=setTimeout(()=>void save(),2000)
    return ()=>clearTimeout(timer)
  },[doc,error,status,save,conflict])
  useEffect(()=>{
    const s=state.current
    registerGuard(async()=>{
      if(s.editing){setDiscard(true);return false}
      return save()
    })
    const unload=(event:BeforeUnloadEvent)=>{
      if(s.editing || s.current!==s.saved || s.pending){
        event.preventDefault()
        event.returnValue=true
      }
    }
    const shortcut=(event:KeyboardEvent)=>{
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==="s"){
        event.preventDefault()
        if(!s.editing) void save(true)
      }
    }
    window.addEventListener("beforeunload",unload)
    window.addEventListener("keydown",shortcut)
    return ()=>{
      registerGuard(null)
      window.removeEventListener("beforeunload",unload)
      window.removeEventListener("keydown",shortcut)
    }
  },[registerGuard,save])
  const modal=(active:boolean)=>{
    state.current.editing=active
    setEditing(active)
    setDiscard(false)
  }
  const reload=()=>{
    const s=state.current
    s.pending=null
    s.saved=s.current
    s.editing=false
    location.reload()
  }
  return {doc,revision,status,error,conflict,blockConflict,save,edit,reload,editing,modal,discard}
}
