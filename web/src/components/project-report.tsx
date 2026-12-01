import {statusLabel} from '@capability-ui/status-catalog'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button } from '@capability-ui/button'

import { fieldLabels } from '@/lib/project-labels'
const ignored = new Set(['id','key','internal_id','module_internal_id','module_internal_ids','index','svg','format','version','schema_version','report_key','dimension_id','dimension_name','research_date','display_policy','stats','aiInitial','companyTouched','widths','merges','rowHeights','base','enabled','cols','t','opp','topic','original_research_anchor','feature_count'])
const states:Record<string,string>=Object.fromEntries(['yes','no','pending','planned','existing','missing','covered','uncovered','project'].map(v=>[v,statusLabel('coverage',v)]).concat(['full','low','high','none'].map(v=>[v,statusLabel('bid',v)])))
export function ContentView({value,depth=0}:{value:unknown;depth?:number}) {
  if(depth>12||value==null)return null
  if(typeof value==='string')return /^data:image\/(png|jpeg|webp|gif);base64,/.test(value)?<img style={{maxWidth:'100%',maxHeight:360}} src={value} alt="企划图片"/>:<span style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{states[value]||value||'—'}</span>
  if(typeof value!=='object')return <span>{String(value)}</span>
  if(Array.isArray(value)){
    if(value.length&&value.every(row=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.values(row).every(v=>v===null||typeof v!=='object'))){
      const fields=[...new Set(value.flatMap(row=>Object.keys(row)))].filter(k=>!ignored.has(k))
      return <div style={{overflowX:'auto',maxWidth:'100%',minWidth:0}}><table style={{width:'100%',minWidth:fields.length>4?700:0,borderCollapse:'collapse'}}><thead><tr>{fields.map(k=><th key={k} style={{padding:8,textAlign:'left',border:'1px solid #ccc'}}>{fieldLabels[k]||k}</th>)}</tr></thead><tbody>{value.map((row,i)=><tr key={i}>{fields.map(k=><td key={k} style={{padding:8,verticalAlign:'top',border:'1px solid #ccc'}}><ContentView value={row[k]} depth={depth+1}/></td>)}</tr>)}</tbody></table></div>
    }
    return <div className="grid min-w-0 gap-3">{value.map((v,i)=><div key={i} className="rounded border p-3"><ContentView value={v} depth={depth+1}/></div>)}</div>
  }
  const obj=value as Record<string,unknown>
  if(Array.isArray(obj.rows))return <ContentView value={obj.rows} depth={depth+1}/>
  if(Array.isArray(obj.fields)&&Array.isArray(obj.values))return <table><tbody>{obj.fields.map((f,i)=><tr key={i}><th>{String((f as Record<string,unknown>).label)}</th><td><ContentView value={(obj.values as unknown[])[i]} depth={depth+1}/></td></tr>)}</tbody></table>
  return <table style={{width:'100%',borderCollapse:'collapse',tableLayout:'fixed'}}><tbody>{Object.entries(obj).filter(([k])=>!ignored.has(k)).map(([k,v])=><tr key={k}><th style={{width:'22%',textAlign:'left',verticalAlign:'top',border:'1px solid #ccc',padding:8}}>{fieldLabels[k]||k}</th><td style={{border:'1px solid #ccc',padding:8}}><ContentView value={v} depth={depth+1}/></td></tr>)}</tbody></table>
}
export function ProjectReport({project,names}:{project:{name:string;type:string;dimensions:Record<string,{applied:Record<string,unknown>|null}>};names:string[]}) {
  const report=<article className="grid min-w-0 max-w-full gap-6" aria-label="企划报告"><header><h1 className="text-3xl font-bold">{project.name} · 企划报告</h1><p>仅使用已正式应用成果 · {project.type==='single'?'单品':'系统'}</p></header><nav>{names.map((n,i)=><a className="mr-4 inline-block text-primary" key={n} href={`#report-${i}`}>{String(i+1).padStart(2,'0')} {n}</a>)}</nav>{names.map((name,i)=>{const d=project.dimensions[`DIM-${String(i+1).padStart(2,'0')}`];return <section id={`report-${i}`} key={name} style={{breakBefore:'page',minWidth:0}}><h2 className="mb-4 text-xl font-bold">{String(i+1).padStart(2,'0')} {name}</h2>{d.applied?<ContentView value={d.applied}/>:<p>本章暂无正式内容</p>}</section>})}</article>
  const documentHtml=()=> '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>企划报告</title><style>body{max-width:1200px;margin:auto;padding:24px;font:14px/1.7 system-ui;color:#172033}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:8px;vertical-align:top;overflow-wrap:anywhere}img{max-width:100%}section{margin:40px 0}nav a{display:inline-block;margin:4px 12px}h2{border-bottom:2px solid #2670ec}@media print{nav{display:none}section{break-before:page}table{min-width:0!important;font-size:10px}thead{display:table-header-group}img{max-height:500px}}</style>'+renderToStaticMarkup(report)+'</html>'
  return <><div className="flex gap-2 print:hidden"><Button onClick={()=>{const url=URL.createObjectURL(new Blob([documentHtml()],{type:'text/html;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=project.name.replace(/[\\/:*?"<>|]/g,'_')+'-企划报告.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>导出单文件HTML</Button><Button variant="outline" onClick={()=>{const popup=window.open('','_blank');if(popup){popup.opener=null;popup.document.write(documentHtml());popup.document.close();setTimeout(()=>popup.print(),500)}}}>打印／另存PDF</Button></div>{report}</>
}
