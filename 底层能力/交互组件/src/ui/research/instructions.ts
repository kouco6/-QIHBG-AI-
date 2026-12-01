import {Extension,type JSONContent} from '@tiptap/core'

/** Keep a normal, editable native callout identifiable when producing final materials. */
export const ResearchInstructions=Extension.create({
 name:'researchInstructions',
 addGlobalAttributes(){return [{types:['callout'],attributes:{researchInstructions:{default:false,parseHTML:(element:HTMLElement)=>element.getAttribute('data-research-instructions')==='true',renderHTML:(attrs:Record<string,unknown>)=>attrs.researchInstructions?{'data-research-instructions':'true'}:{}},researchInstructionSource:{default:null,parseHTML:(element:HTMLElement)=>element.getAttribute('data-research-instruction-source'),renderHTML:(attrs:Record<string,unknown>)=>attrs.researchInstructionSource?{'data-research-instruction-source':attrs.researchInstructionSource}:{}}}}]},
})
const instructionText=(node:JSONContent):string=>node.type==='text'?node.text||'':(node.content||[]).map(instructionText).join(node.type==='callout'?'\n':'')
export function isResearchInstruction(node:JSONContent){
 return node.type==='callout'&&node.attrs?.researchInstructions===true&&(!node.attrs.researchInstructionSource||node.attrs.researchInstructionSource===instructionText(node))
}
export function withResearchInstructions(content:JSONContent,requirements?:string):JSONContent{
 if(!requirements?.trim()||content.content?.some(n=>n.type==='callout'&&n.attrs?.researchInstructions===true))return content
 const instructions:JSONContent={type:'callout',attrs:{type:'note',researchInstructions:true,researchInstructionSource:['填写要求',...requirements.split('\n').filter(s=>s.trim())].join('\n')},content:[{type:'paragraph',content:[{type:'text',text:'填写要求',marks:[{type:'bold'}]}]},...requirements.split('\n').filter(s=>s.trim()).map(text=>({type:'paragraph',content:[{type:'text',text}]}))]}
 return {...content,content:[instructions,...(content.content||[{type:'paragraph'}])]}
}
export function researchFinalContent(content:JSONContent):JSONContent{
 const strip=(node:JSONContent):JSONContent|null=>{
  if(isResearchInstruction(node))return null
  const attrs=node.attrs?Object.fromEntries(Object.entries(node.attrs).filter(([key])=>!['researchInstructions','researchInstructionSource'].includes(key))):undefined
  node=attrs?{...node,attrs}:node
  if(!node.content)return node
  const content=node.content.map(strip).filter((n):n is JSONContent=>n!==null)
  if(!content.length&&['doc','tableCell','tableHeader','callout','blockquote','listItem','taskItem','detailsContent','column','tabPanel'].includes(node.type||''))content.push({type:'paragraph'})
  return {...node,content}
 }
 const result=strip(content)!
 return result.content?.length?result:{type:'doc',content:[{type:'paragraph'}]}
}
export function researchWorkspaceValue<T extends {content:JSONContent;requirements?:string}>(value:T){
 return {...value,content:withResearchInstructions(value.content,value.requirements),requirements:''}
}

export function createResearchInstructionCallout(lines:string[]=['请在此填写本章调研要求']):JSONContent{
  const clean=lines.map(s=>s.trim()).filter(Boolean)
  return {type:'callout',attrs:{type:'note',researchInstructions:true,researchInstructionSource:['填写要求',...clean].join('\n')},content:[{type:'paragraph',content:[{type:'text',text:'填写要求',marks:[{type:'bold'}]}]},...clean.map(text=>({type:'paragraph',content:[{type:'text',text}]}))]}
}
/** Refresh recognition snapshots so untouched guidance remains excluded from findings. */
export function syncResearchInstructionSources(content:JSONContent):JSONContent{
  const walk=(node:JSONContent):JSONContent=>{
   const children=node.content?.map(walk)
   const next={...node,...(children?{content:children}:{})}
   if(next.type==='callout'&&next.attrs?.researchInstructions===true)next.attrs={...next.attrs,researchInstructionSource:instructionText(next)}
   return next
  }
  return walk(content)
}
