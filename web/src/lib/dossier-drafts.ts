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
  function cancel(){clearTimeout(timer);timer=undefined}
  function clear(){
    cancel()
    pending=undefined
    if(stored)void removeDraft(key)
    stored=false
  }
  function persist(onError:()=>void){
    cancel()
    if(!pending)return
    stored=true
    void saveDraft(key,pending).then(ok=>{if(!ok)onError()})
  }
  return {
    clear,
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
