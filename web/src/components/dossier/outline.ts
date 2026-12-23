import {flatten,pictures,rowLabel,type Point,type Chapter} from "@/lib/dossier-schema"

// Formatting is stored only in existing string fields. Unknown or incomplete
// markup is literal. Use the same tokenizer for display, matching and editing.
const marks=/\*\*\{(primary|danger|warning|success|muted):([^{}]+)\}\*\*|\*\*([\s\S]+?)\*\*|\{(primary|danger|warning|success|muted):([^{}]+)\}/g
searchReport.runs=(raw:string)=>{
  const parts:{text:string;bold:boolean;color:string}[]=[]
  let cursor=0
  for(const m of raw.matchAll(marks)){
    if(cursor<m.index)parts.push({text:raw.slice(cursor,m.index),bold:false,color:""})
    parts.push({text:m[2]??m[3]??m[5],bold:!!(m[2]||m[3]),color:m[1]??m[4]??""})
    cursor=m.index+m[0].length
  }
  if(cursor<raw.length)parts.push({text:raw.slice(cursor),bold:false,color:""})
  return parts
}
searchReport.plain=(raw:string)=>searchReport.runs(raw).map(r=>r.text).join("").replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/gi,"$1")
type Branch={id:string;ancestors:string[];label:string;children:boolean}
function points(items:Point[],prefix:string,ancestors:string[]=[]):Branch[]{
  return items.flatMap((p,i)=>{
    const id=prefix+i
    const label=searchReport.plain((p.lead?p.lead+"：":"")+p.text)
    return [{id,label,ancestors,children:!!p.children?.length},...points(p.children??[],id+".",[...ancestors,id])]
  })
}
// Blocks are immutable. Only rescan a chapter whose blocks have changed.
function describe(blocks:Chapter["blocks"]){
  const all=flatten(blocks)
  const table=all.find(b=>b.type==="table")
  const branches=all.flatMap(b=>b.type==="bullets"?points(b.items,"point:"+b.id+":"):[])
  const ids=all.map(b=>b.id)
  return {
    points:branches,
    assets:all.flatMap(pictures).map(item=>item.assetId),
    matrix:table?Math.max(1,table.columns.length-1)+"×"+table.rows.length:"",
    ids,structure:JSON.stringify([ids,branches.map(pt=>pt.id)])
  }
}
const summaries=new WeakMap<Chapter["blocks"],ReturnType<typeof describe>>()
type Row=ReturnType<typeof describe>&{layoutKey:string;node:Chapter;parents:Chapter[];images:number;children:boolean;number:number}
export function outline(nodes:Chapter[]){
  const groups=new Map<string|null,Chapter[]>()
  for(const n of nodes){
    if(!groups.has(n.parent))groups.set(n.parent,[])
    groups.get(n.parent)!.push(n)
  }
  for(const list of groups.values())list.sort((a,b)=>a.position-b.position)
  const rows:Row[]=[]
  const stack=(groups.get(null)??[]).map(node=>({node,parents:[] as Chapter[]})).reverse()
  let number=0
  while(stack.length){
    const {node,parents}=stack.pop()!
    const next=groups.get(node.id)??[]
    const detail=summaries.get(node.blocks)??describe(node.blocks)
    summaries.set(node.blocks,detail)
    if(!parents.length)number++
    rows.push({node,parents,number,...detail,layoutKey:JSON.stringify([node.id,node.parent])+detail.structure,images:detail.assets.length,children:!!next.length})
    for(let i=next.length-1;i>=0;i--)stack.push({node:next[i],parents:[...parents,node]})
  }
  return counts(rows)
}
function counts(rows:Row[]){
  const byId=new Map(rows.map(r=>[r.node.id,r]))
  for(let i=rows.length-1;i>=0;i--){
    const r=rows[i],parent=byId.get(r.node.parent??"")
    if(parent)parent.images+=r.images
  }
  return rows
}

export function flaggedRows(rows:Row[]){
  const keep=new Set<string>()
  for(const {node,parents} of rows)if(node.flag){
    keep.add(node.id)
    for(const n of parents)keep.add(n.id)
  }
  const subset=rows.filter(r=>keep.has(r.node.id)||r.parents.some(n=>n.flag))
  const parents=new Set(subset.map(r=>r.node.parent))
  return counts(subset.map(r=>({...r,children:parents.has(r.node.id),images:r.assets.length})))
}

export type Hit={id:string;context?:boolean;header?:"name"|"summary";path:string;term:string;text:string;block?:string;cell?:string;point?:string;reset?:number}
export function searchReport(rows:ReturnType<typeof outline>,name:string,term:string,summary:string){
  const hits:Hit[]=[]
  if(!term.trim())return hits
  const query=term.trim().toLocaleLowerCase()
  const words=query.split(/\s+/)
  for(const header of ["name","summary"] as const){
    const text=header==="name"?name:searchReport.plain(summary)
    if(text.toLocaleLowerCase().includes(query))hits.push({term,text,path:header==="name"?"调研名称":"项目摘要",id:"",header})
  }
  for(const {node,parents} of rows){
    const path=[name,...parents.map(p=>p.title),node.title].join(" / ")
    function match(text:string,block?:string,cell?:string){
      text=searchReport.plain(text)
      if(text.toLocaleLowerCase().includes(query))hits.push({term,text,path,id:node.id,block,cell})
    }
    function visit(data:unknown,block?:string){
      if(typeof data==="string"||typeof data==="number")match(String(data),block)
      else if(data&&typeof data==="object")for(const [k,v] of Object.entries(data)){
        if(!["type","id","blocks","assetId","tone","badgeTone","chartType","color","xKey","key","alt"].includes(k))visit(v,block)
      }
    }
    visit([node.title,node.tags,node.sources])
    for(const b of flatten(node.blocks)){
      if(b.type==="bullets"){
        function collect(items:Point[],prefix:string){
          items.forEach((p,i)=>{
            const point=prefix+i
            const text=searchReport.plain((p.lead?p.lead+"：":"")+p.text)
            for(const part of [text,p.badge])if(part?.toLocaleLowerCase().includes(query))
              hits.push({term,text:part,path,id:node.id,block:b.id,point})
            if(p.children)collect(p.children,point+".")
          })
        }
        collect(b.items,"point:"+b.id+":")
        continue
      }
      if(b.type!=="table"){visit(b,b.id);continue}
      if(b.caption?.trim()!==node.title.trim())visit(b.caption,b.id)
      b.columns.forEach((c,j)=>match(c,b.id,"head:"+j))
      const models=b.columns.map(col=>searchReport.plain(col))
      const columns=models.map(model=>model.toLocaleLowerCase())
      const related=columns.map(model=>words.some(word=>model.includes(word)))
      b.rows.forEach((row,i)=>{
        const label=searchReport.plain(rowLabel(row))
        const parameter=label.toLocaleLowerCase()
        row.forEach((c,j)=>{
          const value=searchReport.plain(typeof c==="string"?c:[c.text,c.badge].filter(Boolean).join(" "))
          const cell=i+":"+j
          const lower=value.toLocaleLowerCase()
          // A row label alone belongs to its first cell, not every model.
          const linked=j&&related[j]&&words.every(word=>
            parameter.includes(word)||columns[j].includes(word)||lower.includes(word))
          if(linked)hits.push({term,text:[models[j],label,value].filter(Boolean).join(" · "),path,id:node.id,block:b.id,cell,context:true})
          else if(lower.includes(query))hits.push({term,text:value,path,id:node.id,block:b.id,cell})
        })
      })
    }
  }
  return hits
}

// Use DOM ranges so search never mutates editable React text or the saved report.
export function locate(section:HTMLElement,hit?:Hit){
  const heading=section.querySelector("h2")!
  if(!hit)return heading
  if(hit.point&&!hit.block){
    const point=section.querySelector<HTMLElement>('[data-point="'+CSS.escape(hit.point)+'"]')
    if(point){for(const box of section.querySelectorAll("details"))if(box.contains(point))box.open=true}
    return point??heading
  }
  const block=hit.block?section.querySelector<HTMLElement>('[data-block="'+CSS.escape(hit.block)+'"]'):section
  if(!block)return heading
  const point=hit.point?block.querySelector<HTMLElement>('[data-point="'+CSS.escape(hit.point)+'"]'):null
  const header=hit.header==="name"?heading:hit.header?section.querySelector<HTMLElement>("[data-summary]"):null
  const target=header??point??(hit.cell?block.querySelector<HTMLElement>('[data-cell="'+hit.cell+'"]')??block:block)
  for(let parent:HTMLElement|null=target;parent&&parent!==section;parent=parent.parentElement){
    if(parent instanceof HTMLDetailsElement)parent.open=true
  }
  if(!hit.term)return target
  const ranges:Range[]=[]
  const terms=hit.context?hit.term.toLocaleLowerCase().split(/\s+/):[hit.term.toLocaleLowerCase()]
  const collect=(root:HTMLElement)=>{
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
    // A phrase may span multiple <strong> and color runs.
    let buffer=""
    const texts:{node:Node;offset:number}[]=[]
    for(let n=walker.nextNode();n;n=walker.nextNode()){
      if(!hit.block&&n.parentElement?.closest("[data-block], [data-crumb]")&&!n.parentElement.closest("h2"))continue
      texts.push({node:n,offset:buffer.length})
      buffer+=n.textContent
    }
    buffer=buffer.toLocaleLowerCase()
    for(const term of new Set(terms.filter(Boolean))){
      let first=0
      for(let i=buffer.indexOf(term);i>=0;i=buffer.indexOf(term,i+term.length)){
        while(texts[first+1]?.offset<=i)first++
        let last=first
        while(texts[last+1]?.offset<i+term.length)last++
        const a=texts[first],b=texts[last]
        if(!a||!b||i+term.length-b.offset>b.node.textContent!.length)continue
        const range=new Range()
        range.setStart(a.node,i-a.offset)
        range.setEnd(b.node,i+term.length-b.offset)
        ranges.push(range)
      }
    }
  }
  collect(target)
  if(hit.context&&hit.cell){
    const [row,column]=hit.cell.split(":")
    for(const key of ["head:"+column,row+":0"]){
      const label=block.querySelector<HTMLElement>('[data-cell="'+key+'"]')
      if(label)collect(label)
    }
  }
  if(CSS.highlights)CSS.highlights.set("dossier-match",new Highlight(...ranges))
  const el=ranges[0]?.startContainer.parentElement??target
  for(let parent:HTMLElement|null=el;parent&&parent!==section;parent=parent.parentElement){
    if(parent instanceof HTMLDetailsElement)parent.open=true
  }
  return hit.cell?target:el===section?heading:el
}
