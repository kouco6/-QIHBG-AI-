import {createContext,useContext} from "react"
import {z} from "zod"
import {platformApi,PlatformApiError} from "./platform-api"
import {assetSchema,dossier,type Project} from "./dossier-schema"
import {REVIEW_API} from "./reviews"
import type {ResearchProjectSummary} from "@/components/research-project-library"

const root=REVIEW_API+"/dossiers"
export const route="#planning/research"
export const AssetRoot=createContext("")
export function useAssetUrl(){
  const prefix=useContext(AssetRoot)
  return (id:string)=>prefix+id+(prefix.includes("/materials/")?"/image":"")
}
const envelope=z.object({kind:z.enum(["example","template","history","version"]).optional(),material:z.string().optional(),output:z.array(z.object({name:z.string(),url:z.string()})).optional(),project:dossier,writable:z.boolean(),nameRevision:z.int().positive()})
export type DocumentState=z.infer<typeof envelope>
export type NamedTask={id:string;name:string;nameRevision:number}
const headers=(owner:string)=>({"X-Account-Id":owner})
const json=(owner:string,body:unknown,method="POST")=>({
  method,body:JSON.stringify(body),headers:{...headers(owner),"Content-Type":"application/json"},retryOnNetworkError:true
})
export type Source={kind:"template"|"example"|"version";id:string;revision:number|string}
export type Entry={kind:"template"|"example";id:string;name:string;revision:number;state_revision:number;preferred:number;enabled:number;active:number;versions:number[];updated:string}
export type Checkpoint={id:string;revision:number;label:string;kind:string;created:string}
function archive(owner:string,file:File,options:unknown){
  if(file.size>128*1024**2)throw new PlatformApiError("压缩包不能超过 128 MiB。",413)
  return {method:"POST",headers:{...headers(owner),"X-Import":encodeURIComponent(JSON.stringify(options))},body:file,retryOnNetworkError:true}
}
const binary=(owner:string,revision:number,file:File)=>({method:"POST",
  headers:{...headers(owner),"If-Match":String(revision),"X-Filename":encodeURIComponent(file.name)},body:file})
export const api={
  catalog:(owner:string,signal?:AbortSignal)=>platformApi<Entry[]>(root+"/library",{headers:headers(owner),signal}),
  addEntry:(owner:string,body:unknown,file?:File)=>platformApi<{project:string}>(root+"/library"+(file?"/import":""),file?archive(owner,file,body):json(owner,body)),
  manage:(owner:string,row:Entry,action:string,version?:number,name?:string)=>platformApi(root+"/library/"+row.id,
    {...json(owner,{revision:row.revision,state_revision:row.state_revision,action,version,name}),retryOnNetworkError:false}),
  history:(owner:string,id:string)=>platformApi<Checkpoint[]>(root+"/"+id+"/history",{headers:headers(owner)}),
  checkpoint:(p:Project,action:string,id?:string,label?:string)=>platformApi(root+"/"+p.id+"/history",json(p.owner,{action,id,label,revision:p.revision,key:crypto.randomUUID()})),
  importEmpty:(p:Project,file:File)=>platformApi(root+"/"+p.id+"/import",archive(p.owner,file,{revision:p.revision,key:crypto.randomUUID()})),
  output:(owner:string,id:string,revision:number,file:File)=>platformApi(root+"/"+id+"/output",binary(owner,revision,file)),
  frozenRoot:(id:string)=>REVIEW_API+"/materials/"+id+"/files/",
  assetRoot:(id:string)=>root+"/"+id+"/assets/",
  async list(owner:string,signal?:AbortSignal){
    return (await platformApi<{items:(ResearchProjectSummary & NamedTask)[]}>(root,{headers:headers(owner),signal})).items
  },
  async get(owner:string,id:string,path=id){
    const doc=envelope.parse(await platformApi(root+"/"+path,{headers:headers(owner)}))
    if(doc.project.id!==id||doc.project.owner!==owner)throw Error("账号或项目已变化，请刷新。")
    return doc
  },
  create(owner:string,key:string,name:string,type:string,due:string,source?:Source,file?:File){
    const options={key,name,type,due:due||null,source}
    return platformApi<{project:string}>(root+(file?"/import":""),file?archive(owner,file,options):json(owner,options))
  },
  rename:(owner:string,key:string,{id,nameRevision}:NamedTask,name:string)=>
    platformApi<{name:string;nameRevision:number}>(root+"/"+id+"/name",json(owner,{key,nameRevision,name},"PATCH")),
  async upload(p:Project,file:File,library=false){
    return assetSchema.parse(await platformApi(root+(library?"/library/":"/")+p.id+"/assets",binary(p.owner,p.revision,file)))
  },
  async save({id,owner,revision,nodes,summary}:Project,key:string,library=false){
    return platformApi<{revision:number;updated_at:string}>(root+(library?"/library/":"/")+id,json(owner,{key,revision,nodes,summary},"PATCH"))
  }
}
