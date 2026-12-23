import {platformApi} from "./platform-api"
import {assetSchema,dossier,meta,type Meta,type Project} from "./dossier-schema"
const root="/platform/v2/dossier"
const projects=root+"/projects"
export const route="#planning/dossier"
export const assetUrl=(id:string)=>root+"/assets/"+id
export const exportUrl=(id:string)=>projects+"/"+id+"/export"
const json=(body:unknown,method="POST")=>({method,body:JSON.stringify(body),headers:{"Content-Type":"application/json"}})
export const api={
  async list(){return meta.array().parse((await platformApi<{items:unknown}>(projects)).items)},
  async get(id:string){return dossier.parse(await platformApi(projects+"/"+id))},
  async create(name:string,template="blank"){return dossier.parse(await platformApi(projects,json({name,template})))},
  async import(file:File){return dossier.parse(await platformApi(root+"/import",{method:"POST",body:file}))},
  remove(p:Meta){return platformApi(projects+"/"+p.id,json({revision:p.revision},"DELETE"))},
  async upload(p:Project,file:File){
    return assetSchema.parse(await platformApi(projects+"/"+p.id+"/assets",{method:"POST",headers:{"If-Match":String(p.revision),"X-Filename":encodeURIComponent(file.name)},body:file}))
  },
  async save({id,revision,nodes,name,summary}:Project){
    return dossier.parse(await platformApi(projects+"/"+id,json({revision,nodes,name,summary},"PATCH")))
  }
}
