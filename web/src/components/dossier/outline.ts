import {flatten,pictures,type Point,type Chapter} from "@/lib/dossier-schema"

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
type Branch={id:string;ancestors:string[];label:string;children:boolean;block?:string;cell?:string;images?:number}
function points(items:Point[],prefix:string,ancestors:string[]=[]):Branch[]{
  return items.flatMap((p,i)=>{
    const id=prefix+i
    const label=searchReport.plain((p.lead?p.lead+"：":"")+p.text)
    return [{id,label,ancestors,children:!!p.children?.length},...points(p.children??[],id+".",[...ancestors,id])]
  })
}
function branches(b:Parameters<typeof pictures>[0]):Branch[]{
  if(b.type==="bullets")return points(b.items,"point:"+b.id+":")
  const id="block:"+b.id,block=b.id
  if(b.type==="gallery"&&b.caption)return [{id,block,label:b.caption,ancestors:[],images:b.items.length,children:false}]
  if(b.type!=="table")return []
  const title=(c:typeof b.rows[number][number])=>searchReport.plain(typeof c==="string"?c:c.text)
  const items:Branch[]=[{id,block,label:b.caption||"表格",children:!!b.rows.length,ancestors:[]}]
  b.rows.forEach((row,i)=>{
    const parent=id+":"+i
    items.push({id:parent,block,cell:i+":0",label:title(row[0])||"第 "+(i+1)+" 行",ancestors:[id],children:row.length>1})
    row.forEach((c,j)=>{
      if(j)items.push({id:parent+":"+j,block,cell:i+":"+j,label:[b.columns[j],title(c)].filter(Boolean).join(" · ")||"第 "+(j+1)+" 列",ancestors:[id,parent],children:false})
    })
  })
  return items
}
export function outline(nodes:Chapter[]){
  const groups=new Map<string|null,Chapter[]>()
  for(const n of nodes){
    if(!groups.has(n.parent))groups.set(n.parent,[])
    groups.get(n.parent)!.push(n)
  }
  for(const list of groups.values())list.sort((a,b)=>a.position-b.position)
  const rows:{node:Chapter;parents:Chapter[];images:number;matrix:string;children:boolean;number:number;points:ReturnType<typeof points>}[]=[]
  const stack=(groups.get(null)??[]).map(node=>({node,parents:[] as Chapter[]})).reverse()
  let number=0
  while(stack.length){
    const {node,parents}=stack.pop()!
    const next=groups.get(node.id)??[]
    const blocks=flatten(node.blocks)
    if(!parents.length)number++
    const table=blocks.find(b=>b.type==="table")
    rows.push({node,parents,number,points:blocks.flatMap(branches),
      images:blocks.flatMap(pictures).length,matrix:table?(table.columns.length-1)+"×"+table.rows.length:"",children:!!next.length})
    for(let i=next.length-1;i>=0;i--)stack.push({node:next[i],parents:[...parents,node]})
  }
  const byId=new Map(rows.map(r=>[r.node.id,r]))
  for(let i=rows.length-1;i>=0;i--){
    const r=rows[i],parent=byId.get(r.node.parent??"")
    if(parent)parent.images+=r.images
  }
  return rows
}

export type Hit={id:string;path:string;term:string;text:string;block?:string;cell?:string;point?:string;reset?:number}
export function searchReport(rows:ReturnType<typeof outline>,name:string,term:string){
  const hits:Hit[]=[]
  if(!term)return hits
  const query=term.toLocaleLowerCase()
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
      if(b.type!=="table"){visit(b,b.id);continue}
      visit(b.caption,b.id)
      b.columns.forEach((c,j)=>match(c,b.id,"head:"+j))
      b.rows.forEach((row,i)=>row.forEach((c,j)=>{
        match(typeof c==="string"?c:[c.text,c.badge].filter(Boolean).join(" "),b.id,i+":"+j)
      }))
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
  const target=hit.cell?block.querySelector<HTMLElement>('[data-cell="'+hit.cell+'"]')??block:block
  for(let parent:HTMLElement|null=target;parent&&parent!==section;parent=parent.parentElement){
    if(parent instanceof HTMLDetailsElement)parent.open=true
  }
  if(!hit.term)return target
  const walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT)
  const ranges:Range[]=[]
  let focus:HTMLElement|undefined
  const term=hit.term.toLocaleLowerCase()
  // A phrase may span multiple <strong> and color runs.
  let buffer=""
  const texts:{node:Node;offset:number}[]=[]
  for(let n=walker.nextNode();n;n=walker.nextNode()){
    if(!hit.block&&n.parentElement?.closest("[data-block], [data-crumb]"))continue
    texts.push({node:n,offset:buffer.length})
    buffer+=n.textContent
  }
  buffer=buffer.toLocaleLowerCase()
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
    focus??=a.node.parentElement!
  }
  if(CSS.highlights)CSS.highlights.set("dossier-match",new Highlight(...ranges))
  const el=focus??target
  for(let parent:HTMLElement|null=el;parent&&parent!==section;parent=parent.parentElement){
    if(parent instanceof HTMLDetailsElement)parent.open=true
  }
  return hit.cell?target:el===section?heading:el
}
