import {draftKeys,loadDraft,removeDraft,saveDraft,saveDraftSyncFallback} from "@capability-ui/draft-store"
import type {Project} from "./dossier-schema"

export const prefix=(owner:string,id:string)=>"qihbg:dossier:"+owner+":"+id+":"
export async function pendingDrafts(owner:string,id:string){
  const start=prefix(owner,id)
  return (await draftKeys()).filter(k=>k.startsWith(start))
}
export async function recoverable(p:Project){
  const saved=[]
  for(const key of await pendingDrafts(p.owner,p.id)){
    const item=await loadDraft<Project>(key)
    if(item&&item.payload.id===p.id&&item.payload.owner===p.owner)saved.push({...item,key})
  }
  return saved.sort((a,b)=>b.updatedAt-a.updatedAt)
}

export function recorder(p:Project){
  const key=prefix(p.owner,p.id)+crypto.randomUUID()
  let timer:ReturnType<typeof setTimeout>|undefined
  let pending:Project|undefined
  let stored=false
  let writes=Promise.resolve()
  const adopted=new Map<string,number>()
  function discard(copy:{key:string;updatedAt:number}){
    writes=writes.then(()=>removeDraft(copy.key,copy.updatedAt))
    return writes
  }
  function release(){
    for(const [key,updatedAt] of adopted)discard({key,updatedAt})
    adopted.clear()
    return writes
  }
  function cancel(){clearTimeout(timer);timer=undefined}
  function clear(){
    cancel()
    pending=undefined
    if(stored)writes=writes.then(()=>removeDraft(key))
    stored=false
    return release()
  }
  function persist(onError:()=>void){
    cancel()
    if(!pending)return
    stored=true
    const value=pending
    writes=writes.then(async()=>{if(!await saveDraft(key,value))onError()})
  }
  return {
    clear,release,discard,
    adopt(copy:{key:string;updatedAt:number}){adopted.set(copy.key,copy.updatedAt)},
    persist,
    record(next:Project,onError:()=>void){
      pending=next
      timer??=setTimeout(()=>persist(onError),250)
    },
    emergency(){
      if(pending){stored=true;saveDraftSyncFallback(key,pending)}
    }
  }
}
