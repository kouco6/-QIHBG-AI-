import { z } from "zod"
import { platformApi } from "./platform-api"

export const route = "#planning/scorecards"
const root = "/platform/v2/scorecards"
export const modes = { single: "单品", system: "系统" }
export const kinds = ["功能", "性能", "AI智慧力"] as const
export const categories = ["控标", "应标", "常规"] as const
export const rules = ["手动", "越大越好", "越小越好", "≥", "≤"] as const
export const states = ["具备", "部分具备", "不具备", "不确定"] as const
export const options = (values: readonly string[]) => values.map(value => ({value,label:value}))
export const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,"0")).join("")
const id = z.string().regex(/^[a-f0-9]{32}$/)
const mode = z.enum(["single","system"])
const cell = z.object({value:z.union([z.enum(states),z.number(),z.null()]),score:z.number().nullable(),note:z.string(),category:z.enum(categories).optional(),evidence:z.string().optional()})
const metric = z.object({
  id, name:z.string(), parent:id.nullable(), kind:z.enum(kinds), category:z.enum(categories),
  unit:z.string(), rule:z.enum(rules), low:z.number(), high:z.number(), cells:z.record(id,cell)
})
const photo = z.string().max(2800000).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/).optional()
const vendor = z.object({id,name:z.string(),model:z.string(),ours:z.boolean(),logo:photo,width:z.number().optional()})
const profile = z.object({
  model:z.string().optional(),image:photo,bid:z.string().optional(),cost:z.string().optional(),
  ecommerce:z.string().optional(),sales:z.string().optional(),technology:z.string().optional()
})
export type Profile = z.infer<typeof profile>
export const depths=[1,2,3,4,5]
const group = z.object({
  treeWidth:z.number().optional(),defaultState:z.enum(states).optional(),vendors:z.array(vendor),
  sections:z.array(z.object({id,name:z.string(),rows:z.array(metric),profiles:z.record(id,profile).optional(),
    levels:z.partialRecord(z.enum(kinds),z.array(z.number().int().min(1).max(5)).nonempty()).optional()})).nonempty()
})
export const documentSchema = z.object({
  mode, single:group, system:group, weights:z.record(z.enum(categories),z.number())
})
const meta = z.object({
  id, mode, name:z.string(), revision:z.number(), updated:z.string(), deleted:z.boolean(), example:z.boolean().default(false), vendors:z.number(), metrics:z.number()
})
const project = meta.extend({document:documentSchema})
const receipt = z.object({id,revision:z.number()})
const historyItem = meta.pick({revision:true,updated:true,name:true}).extend({action:z.string()})
export type Meta = z.infer<typeof meta>
export type Version = z.infer<typeof historyItem>
export type Project = z.infer<typeof project>
export type Sheet = Project["document"]
export type Metric = z.infer<typeof metric>
export type Vendor = z.infer<typeof vendor>
export type Cell = z.infer<typeof cell>
export type Section = Sheet["single"]["sections"][number]
export type Edit = (change:(doc:Sheet,group:Sheet["single"])=>void)=>void

export const cards = {
  list: async () => z.object({items:meta.array()}).parse(await platformApi(root)).items,
  get: async (pid:string) => project.parse(await platformApi(root+"/"+pid)),
  history: async (pid:string) => z.object({items:historyItem.array()}).parse(await platformApi(root+"/"+pid+"/revisions")).items,
  async write(path:string, method:string, data:object) {
    const result = await platformApi(root+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(20000)})
    return receipt.parse(result)
  }
}
export const dateLabel = (time:string) => new Date(time).toLocaleString("zh-CN",{hour12:false})
export {vendorLabel,display,categoryFor,counted,moveBranch,raw,score,different,ranking,outline,subtree} from "./scorecard-math"
