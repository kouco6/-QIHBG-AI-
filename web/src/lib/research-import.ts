import JSZip from 'jszip'
import { generateJSON, type JSONContent } from '@tiptap/core'
import DOMPurify from 'dompurify'
import { markdownToHtml } from '@docmost/editor-ext'
import { mainExtensions } from '@research-docmost/features/editor/extensions/extensions'
import { validateResearchDocument } from '@capability-ui/research/native-editor'

type ImportNode={id:string;parent:string|null;position:number;title:string;content:JSONContent}
const id=()=>crypto.randomUUID().replaceAll('-','')
const normalize=(name:string)=>{const stack:string[]=[];for(const part of name.replaceAll('\\','/').split('/')){if(part==='..'){if(!stack.length)throw Error('附件路径越出归档。');stack.pop()}else if(part&&part!=='.')stack.push(part)}return stack.join('/')}
const mime=(name:string)=>({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',pdf:'application/pdf',mp4:'video/mp4',mp3:'audio/mpeg',txt:'text/plain'}[name.split('.').pop()?.toLowerCase()||'']||'application/octet-stream')

// The upstream Markdown parser and ProseMirror schema perform content conversion.
// This adapter only maps archive hierarchy and platform-owned immutable files.
export async function researchImportArchive(file:File):Promise<Blob>{
 if(file.size>128*1024*1024)throw Error('导入文件不得超过128MB。')
 const nodes:ImportNode[]=[],entries=new Map<string,JSZip.JSZipObject>(),sources=new Map<string,string>(),output=new JSZip(),attachments:unknown[]=[]
 if(/\.zip$/i.test(file.name)){
  const zip=await JSZip.loadAsync(file)
  const values=Object.values(zip.files).filter(entry=>!entry.dir)
  if(values.length>5000)throw Error('归档文件数量过多。')
  let total=0
  for(const entry of values){const size=(entry as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize;if(typeof size!=='number'||size>50*1024*1024)throw Error('归档条目过大或无法读取。');total+=size;const original=(entry as unknown as {unsafeOriginalName?:string}).unsafeOriginalName||entry.name;if(original.startsWith('/')||original.split(/[\\/]/).includes('..'))throw Error('归档包含无效路径。');entries.set(normalize(entry.name),entry)}
  if(total>150*1024*1024)throw Error('归档解压后不得超过150MB。')
  if(entries.has('research.json'))return file
  const docs=[...entries.keys()].filter(name=>/\.(md|markdown|html|htm)$/i.test(name)).sort((a,b)=>a.length-b.length)
  if(!docs.length)throw Error('ZIP中没有支持的Markdown或HTML正文。')
  const paths=new Map(docs.map(name=>[name.replace(/\.[^.]+$/,''),id()]))
  for(const name of docs){const directory=name.includes('/')?name.slice(0,name.lastIndexOf('/')):'';const html=/\.html?$/i.test(name)?await entries.get(name)!.async('string'):await markdownToHtml(await entries.get(name)!.async('string'));const node={id:paths.get(name.replace(/\.[^.]+$/,''))!,parent:paths.get(directory)||null,position:nodes.length,title:name.split('/').pop()!.replace(/\.[^.]+$/,''),content:generateJSON(DOMPurify.sanitize(html),mainExtensions)};nodes.push(node);sources.set(node.id,directory)}
 }else{
  if(file.size>8*1024*1024)throw Error('单个正文导入文件不得超过8MB。')
  const text=await file.text()
  if(/\.json$/i.test(file.name)){
   const value=JSON.parse(text),docs=value.format==='qihbg-research-v1'?value.nodes:[{title:value.title||file.name,content:value.content||value}]
   if(!Array.isArray(docs))throw Error('JSON正文格式无效。')
   for(const node of docs)nodes.push({id:node.id||id(),parent:node.parent||null,position:nodes.length,title:node.title,content:node.content})
   const ids=new Set(nodes.map(n=>n.id));for(const n of nodes)if(n.parent&&!ids.has(n.parent))n.parent=null
  }else{
   const html=/\.html?$/i.test(file.name)?text:/\.(md|markdown)$/i.test(file.name)?await markdownToHtml(text):'<p>'+DOMPurify.sanitize(text,{ALLOWED_TAGS:[]}).replaceAll('\n','</p><p>')+'</p>'
   nodes.push({id:id(),parent:null,position:0,title:file.name.replace(/\.[^.]+$/,''),content:generateJSON(DOMPurify.sanitize(html),mainExtensions)})
  }
 }
 if(!nodes.length||nodes.length>1000)throw Error('每次可导入1至1000个节点。')
 const attachmentIds=new Map<string,string>()
 for(const node of nodes){
  if(typeof node.title!=='string'||!node.title.trim()||node.title.length>160)throw Error('节点名称须为1至160字。')
  const visit=async(value:JSONContent):Promise<void>=>{
   for(const key of ['src','url'] as const){const original=value.attrs?.[key];if(typeof original!=='string'||/^(https?:|data:|blob:|\/platform\/)/i.test(original))continue
    const relative=normalize((sources.get(node.id)?sources.get(node.id)+'/':'')+decodeURIComponent(original.split(/[?#]/)[0]));const entry=entries.get(relative);if(!entry)continue
    let fid=attachmentIds.get(relative)
    if(!fid){fid=id();attachmentIds.set(relative,fid);const data=await entry.async('uint8array'),name=relative.split('/').pop()!;const sha=await crypto.subtle.digest('SHA-256',data as Uint8Array<ArrayBuffer>);attachments.push({id:fid,node:node.id,filename:name,mime:mime(name),size:data.byteLength,sha256:Array.from(new Uint8Array(sha),b=>b.toString(16).padStart(2,'0')).join('')});output.file('files/'+fid,data)}
    value.attrs={...value.attrs,[key]:`/platform/v2/research/files/${fid}/${encodeURIComponent(relative.split('/').pop()!)}`,attachmentId:fid}
    if(value.type==='image'&&/\.excalidraw\.svg$/i.test(relative))value.type='excalidraw'
    if(value.type==='image'&&/\.drawio\.svg$/i.test(relative))value.type='drawio'
   }
   for(const child of value.content||[])await visit(child)
  }
  await visit(node.content);try{validateResearchDocument(node.content)}catch{throw Error('正文包含不支持或无效的内容块，未写入任何节点。')}
 }
 output.file('research.json',JSON.stringify({format:'qihbg-research-archive-v1',nodes,files:attachments}))
 return output.generateAsync({type:'blob',compression:'DEFLATE'})
}
