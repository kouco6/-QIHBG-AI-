import {statusLabel} from '@capability-ui/status-catalog'
import { platformApi } from './platform-api'
export const REVIEW_API='/platform/v2/reviews'
export type Workflow={project:string;flow:string;kind:'research'|'planning';version:string;state:string;last_rejection:string|null;revision:number;archived:number;updated?:string;unified?:boolean;round?:number;engine?:string;na?:Record<string,string>;remediation?:string;entries:('internal'|'final')[]}
export type WorkflowInfo=Omit<Workflow,'flow'> & {na:Record<string,string>;flow:{id:string;planning:string|null};reviews:{id:string;level:string;status:string}[];task?:{artifact:string|null;link:string|null;round:number;engine?:string}}
export type Minutes={date:string;attendees:string;body:string;outcome:string;disposition:string;remediation:string}
export type ReviewRow={id:string;project:string;flow:string;name:string;kind:'research'|'planning';level:string;status:string;major:number;minor:number;created:string;submitted:string|null;archived:number;outcome?:string;disposition?:string}
export type MinutesEdit={id:string;review:string;actor:string;actor_name:string;action:string;created:string;before:Partial<Minutes>;after:Partial<Minutes>}
export type PlanningCenterSnapshotFile={id:string;exportId?:string;filename:string;mime:string;slideCount?:number;sizeBytes?:number;note?:string;url?:string}
export type PlanningCenterSnapshot={
 kind:'planning_center';
 outputMode:'document'|'external';
 name:string;
 projectId:string;
 templateName?:string;
 templateVersion?:string;
 themePackId?:string;
 themeName?:string;
 themePack?:import('./planning-center').PcStylePack|null;
 backgroundId?:string;
 headerId?:string;
 chromeAssets?:Record<string,import('./planning-center').PcChromeAsset>;
 layouts?:Record<string,import('./planning-center').PcStyleLayout>;
 sections?:import('./planning-center').PcSection[];
 slideCount?:number;
 linkedPublication?:{id:string;project:string;name:string;major:number;minor:number;created:string}|null;
 pptxFile?:PlanningCenterSnapshotFile|null;
 externalFile?:PlanningCenterSnapshotFile|null;
 attachments?:{id:string;name:string;mime:string;url:string}[];
}
export type Review=ReviewRow & {revision:number;material:string;draft:Partial<Minutes>;minutes:Minutes|null;subject:Workflow;liveMaterial?:boolean;minutesEditable?:boolean;artifact?:string|null;engine?:string;pcExports?:import('./planning-center').PcExportRecord[];latestPublicationId?:string|null;snapshot:{material?:string;dossier?:import('./dossier-schema').Project;kind?:string;outputMode?:'document'|'external';projectId?:string;templateName?:string;templateVersion?:string;themePackId?:string;themeName?:string;themePack?:import('./planning-center').PcStylePack|null;backgroundId?:string;headerId?:string;chromeAssets?:Record<string,import('./planning-center').PcChromeAsset>;layouts?:Record<string,import('./planning-center').PcStyleLayout>;sections?:import('./planning-center').PcSection[];slideCount?:number;linkedPublication?:{id:string;project:string;name:string;major:number;minor:number;created:string}|null;pptxFile?:PlanningCenterSnapshotFile|null;externalFile?:PlanningCenterSnapshotFile|null;attachments?:{id:string;name:string;mime:string;url:string}[];name:string;type?:string;template?:string;nodes?:{id:string;parent?:string|null;position?:number;title:string;content:import('@tiptap/core').JSONContent}[];dimensions?:Record<string,{applied:Record<string,unknown>|null;na?:string}>};corrections:{id:string;body:string;created:string;actor:string}[];history:{id:string;major:number;minor:number;level:string;status:string;created:string;edits:MinutesEdit[]}[]}
export const reviewPost=<T,>(path:string,body:unknown,accountId?:string)=>platformApi<T>(REVIEW_API+path,{method:'POST',headers:{'Content-Type':'application/json',...(accountId ? {'X-Account-Id':accountId} : {})},body:JSON.stringify(body)})
export const stageName=(s:string)=>statusLabel('workflow',s)
export const levelName=(s:string)=>s==='internal'?'内部评审':'最终评审'
export const statusName=(s:string)=>statusLabel('review',s)
export const dimensionNames=['产品线齐全','行业应用场景','证书资质全','技术先进','功能强','性能稳','AI 智慧力','成本优势','控标能力强','应标能力强','外观高档大气','体验感好']
