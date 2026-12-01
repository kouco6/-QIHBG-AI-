import {statusLabel} from '@capability-ui/status-catalog'
import { type Workflow, type Minutes } from './reviews'
export type Publication={id:string;project:string;name:string;kind:string;type:string;major:number;minor:number;created:string;review:string;material:string;artifact:string;round:number}
export type ProgressRow={id:string;created:string;name:string;owner:string;type:string;planning:string|null;subject:Workflow;stage:string;since:string;days:number;due:string|null;planRevision:number;timing:string;ready:number|null;latest:{id:string;minutes:Minutes;submitted:string}|null;pending:string|null;unified:boolean;placement:string;contentUpdated?:string;completedAt?:string;waitDays?:number;published?:boolean;request?:boolean;task?:{artifact:string|null;link:string|null;round:number}}
export type ProgressDetail=ProgressRow & {subjects:Workflow[];events:{id:string;project:string;action:string;created:string;body:Record<string,unknown>}[];reviews:{id:string;kind:string;level:string;status:string;major:number;minor:number;created:string;minutes:Minutes|null}[];publications:Publication[];versions:{major:number;minor:number;round:number;created:string}[];files:{id:string;filename:string}[]}
export const timingName=(s:string)=>statusLabel('timing',s)
export const progressGroup=(r:ProgressRow)=>['ended','established','transferred'].includes(r.subject.state)?'done':['internal','final'].includes(r.subject.state)?r.subject.state:r.subject.kind
export const progressStage=(r:ProgressRow)=>r.subject.archived?'暂停中':({research:'调研任务',planning:'企划任务',internal:'内部评审',final:'最终评审',done:'已完成'}[progressGroup(r)]||'')
export const taskDate=(r:ProgressRow)=>['internal','final'].includes(progressGroup(r))?r.since:progressGroup(r)==='done'?r.completedAt||r.latest?.submitted||r.since:r.contentUpdated||r.subject.updated||r.created
export const taskOutcome=(r:ProgressRow)=>r.subject.kind==='research'?(r.latest?.minutes.disposition==='planning'?'通过，转企划':'通过，调研结束'):(r.latest?.minutes.disposition==='establish'?'项目立项':'项目结束')
export const dateText=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value))
// Shanghai calendar days: the pause date itself is day zero, including across UTC midnight.
export const pausedDays=(since:string,now=Date.now())=>Math.max(0,Math.floor((now+8*3600000)/86400000)-Math.floor((Date.parse(since)+8*3600000)/86400000))
