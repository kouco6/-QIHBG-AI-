export type ResearchListState = { query:string; status:string; page:number; size:number; sort:string; direction:'ascend'|'descend'; expanded:string|null; scroll:number; horizontal?:number }
export const initialResearchList = ():ResearchListState => ({query:'',status:'all',page:1,size:10,sort:'updated',direction:'descend',expanded:null,scroll:0})
export function researchParams() { return new URLSearchParams(location.hash.split('?')[1] || '') }
const storageKey = (owner:string, token:string) => `qihbg:research-list:${owner}:${token}`
export function readResearchList(owner:string, token:string):ResearchListState {
  try { const value=JSON.parse(sessionStorage.getItem(storageKey(owner,token))||'null'); if(value)return {...initialResearchList(),...value} } catch { /* A fresh visit remains usable without session storage. */ }
  return initialResearchList()
}
export function saveResearchList(owner:string, token:string, state:ResearchListState) { try { sessionStorage.setItem(storageKey(owner,token),JSON.stringify(state)) } catch { /* State persistence must not block navigation. */ } }
export function researchDetailLink(token:string, pid:string, version?:string) { return `planning/research/${pid}${version?'/versions/'+version:''}${token?'?list='+encodeURIComponent(token):''}` }
export function researchReviewLink(token:string, pid:string, rid:string, version:string) { return `planning/reviews/${rid}?research=${pid}&version=${version}&list=${token}` }
export function rememberResearchReturn(token:string) { history.replaceState(null,'',`#planning/research?return=${token}`) }
export function returnResearch(token:string) { location.hash=`planning/research?return=${token}` }

// Carry only the source, never a creation flag or the previous snapshot.
export function dossierLink(pid:string, target:{history?:string;version?:string}={}, source=researchParams()){
  const query=new URLSearchParams()
  if(target.history)query.set("history",target.history)
  if(source.get("from")==="tasks")query.set("from","tasks")
  const list=source.get("list")
  if(list)query.set("list",list)
  return "#"+researchDetailLink("",pid,target.version)+(query.size?"?"+query:"")
}
