import { z } from "zod"

const str = z.string()
const title = str.refine(v => !!v.trim() && [...v].length <= 160,"请输入 1 至 160 字")
const url = str.regex(/^https?:\/\/[^/\\\s?#]+[^\s\\]*$/i,"请输入完整网址")
const tone = z.enum(["info","warning","success","danger"])
const assetId = str.regex(/^[a-f0-9]{32}$/)
const caption = str.optional()
const badge = { badge: caption, badgeTone: tone.optional() }
const cell = z.union([str,z.strictObject({text:str,...badge,assetId:assetId.optional()})])
const point = z.strictObject({text:str,lead:caption,...badge})
export type Point = z.infer<typeof point> & { children?:Point[] }
function points(level:number):z.ZodType<Point> {
  return point.extend({children:level < 16 ? z.array(z.lazy(()=>points(level+1))).optional() : z.never().optional()})
}
const base = { id:title }
const native = z.discriminatedUnion("type", [
  z.strictObject({...base,type:z.literal("callout"),tone,title:caption,text:str}),
  z.strictObject({...base,type:z.literal("metrics"),items:z.array(z.strictObject({label:str,value:str,note:caption,tone:tone.optional()}))}),
  z.strictObject({...base,type:z.literal("bullets"),items:z.array(points(1))}),
  z.strictObject({...base,type:z.literal("paragraph"),text:str,links:z.array(z.strictObject({label:str,url})).optional()}),
  z.strictObject({...base,type:z.literal("table"),caption,columns:z.array(str).min(1),rows:z.array(z.array(cell)),sortable:z.boolean().optional(),diffToggle:z.boolean().optional()}),
  z.strictObject({...base,type:z.literal("gallery"),caption,items:z.array(z.strictObject({assetId,alt:caption,caption}))}),
  z.strictObject({...base,type:z.literal("chart"),chartType:z.enum(["bar","grouped_bar","hbar","line","pie"]),title:str,unit:caption,xKey:title,
    series:z.array(z.strictObject({key:title,label:str,color:str.regex(/^#[a-fA-F0-9]{6}$|^[a-zA-Z]+$/).optional()})).min(1),
    data:z.array(z.record(str,z.union([str,z.number().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)])))}),
  z.strictObject({...base,type:z.literal("mermaid"),code:str,caption}),
  z.strictObject({...base,type:z.literal("math"),latex:str,caption}),
])
export type Block = z.infer<typeof native> | {id:string;type:"details";summary:string;defaultOpen?:boolean;blocks:Block[]}
export type Kind = Block["type"]
export type Of<K extends Kind> = Extract<Block,{type:K}>
function block(level:number):z.ZodType<Block>{
  if(level===4)return native
  return z.union([native,z.strictObject({...base,type:z.literal("details"),summary:str,defaultOpen:z.boolean().optional(),blocks:z.array(block(level+1))})])
}
export const assetSchema = z.strictObject({id:assetId,filename:str.refine(v=>!!v.trim()&&[...v].length<=255),mime:str.min(1).max(128),size:z.int().positive().max(50*1024**2),sha256:str.regex(/^[a-f0-9]{64}$/)})
export const meta = z.strictObject({id:title,owner:title,name:title,summary:str,format:z.literal("qihbg-dossier-v1"),revision:z.int().positive(),created_at:title,updated_at:title})
export function flatten(list:Block[]):Block[]{
  return list.flatMap(b=>b.type==="details"?[b,...flatten(b.blocks)]:[b])
}
export function rowLabel(row:Of<"table">["rows"][number]){
  const cell=row[0]
  return typeof cell==="string"?cell:cell?.text??""
}
pictures.caption=(row:Of<"table">["rows"][number],column:string,text:string)=>
  [...new Set([rowLabel(row),column,text].filter(Boolean))].join(" / ")
export function pictures(b:Block){
  if(b.type==="gallery")return b.items
  if(b.type!=="table")return []
  return b.rows.flatMap(row=>row.flatMap((c,j)=>{
    if(typeof c==="string"||!c.assetId)return []
    const caption=pictures.caption(row,b.columns[j],c.text)
    return [{assetId:c.assetId,caption,alt:caption}]
  }))
}
export const dossier = meta.extend({
  assets:z.array(assetSchema),
  nodes:z.array(z.strictObject({id:title,parent:title.nullable(),position:z.int(),title,flag:z.boolean(),tags:z.array(str),
    sources:z.array(z.strictObject({title:str,url,note:caption})),blocks:z.array(block(0))}))
}).superRefine((p,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:"custom",message})
  const ids=new Map(p.nodes.map(n=>[n.id,n.parent]))
  const assets=new Set(p.assets.map(a=>a.id))
  const blocks=new Set<string>()
  const done=new Set<string>()
  if(ids.size!==p.nodes.length || assets.size!==p.assets.length)issue("章节或附件 ID 重复")
  for(const n of p.nodes){
    const path=new Set<string>()
    for(let k:string|null=n.id;k!==null&&!done.has(k);k=ids.get(k)??null){
      if(path.has(k)||!ids.has(k))return issue("章节父子关系无效")
      path.add(k)
    }
    path.forEach(k=>done.add(k))
    for(const b of flatten(n.blocks)){
      if(blocks.has(b.id))issue("内容块重复")
      blocks.add(b.id)
      if(pictures(b).some(x=>!assets.has(x.assetId)))issue("图片引用无效")
      if(b.type==="table"&&b.rows.some(row=>row.length!==b.columns.length))issue("表格列数不一致")
      if(b.type==="chart"){
        const keys=[b.xKey,...b.series.map(s=>s.key)]
        if(new Set(keys).size!==keys.length||b.data.some(row=>keys.some(k=>!Object.hasOwn(row,k))))issue("图表字段缺失或重复")
      }
    }
  }
})
export type Project=z.infer<typeof dossier>
export type Chapter=Project["nodes"][number]
export type Meta=z.infer<typeof meta>
export type Asset=z.infer<typeof assetSchema>
