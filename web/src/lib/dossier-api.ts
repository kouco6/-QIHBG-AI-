import {createContext,useContext} from "react"
import {z} from "zod"
import {platformApi} from "./platform-api"
import {assetSchema,dossier,type Project} from "./dossier-schema"
import {REVIEW_API} from "./reviews"
import type {ResearchProjectSummary} from "@/components/research-project-library"

const root=REVIEW_API+"/dossiers"
export const route="#planning/research"
export const AssetRoot=createContext("")
export function useAssetUrl(){
  const prefix=useContext(AssetRoot)
  return (id:string)=>prefix+id
}
const envelope=z.object({project:dossier,writable:z.boolean(),nameRevision:z.int().positive()})
export type DocumentState=z.infer<typeof envelope>
export type NamedTask={id:string;name:string;nameRevision:number}
const headers=(owner:string)=>({"X-Account-Id":owner})
const json=(owner:string,body:unknown,method="POST")=>({
  method,body:JSON.stringify(body),headers:{...headers(owner),"Content-Type":"application/json"},retryOnNetworkError:true
})
export const api={
  assetRoot:(id:string)=>root+"/"+id+"/assets/",
  async list(owner:string,signal?:AbortSignal){
    return (await platformApi<{items:(ResearchProjectSummary & NamedTask)[]}>(root,{headers:headers(owner),signal})).items
  },
  async get(owner:string,id:string){
    const doc=envelope.parse(await platformApi(root+"/"+id,{headers:headers(owner)}))
    if(doc.project.id!==id||doc.project.owner!==owner)throw Error("账号或项目已变化，请刷新。")
    return doc
  },
  create:(owner:string,key:string,name:string,type:string,due:string)=>
    platformApi<{project:string}>(root,json(owner,{key,name,type,due:due||null})),
  rename:(owner:string,key:string,{id,nameRevision}:NamedTask,name:string)=>
    platformApi<{name:string;nameRevision:number}>(root+"/"+id+"/name",json(owner,{key,nameRevision,name},"PATCH")),
  async upload(p:Project,file:File){
    return assetSchema.parse(await platformApi(root+"/"+p.id+"/assets",{method:"POST",
      headers:{...headers(p.owner),"If-Match":String(p.revision),"X-Filename":encodeURIComponent(file.name)},body:file}))
  },
  async save({id,owner,revision,nodes,summary}:Project,key:string){
    return platformApi<{revision:number;updated_at:string}>(root+"/"+id,json(owner,{key,revision,nodes,summary},"PATCH"))
  }
}
