/** Presentation catalogue only. Business controllers remain authoritative for transitions. */
export const statusTones = ['neutral','info','progress','review','review-internal','review-final','success','warning','danger'] as const
export type StatusTone = typeof statusTones[number]
export const toneNames:Record<StatusTone,string>={neutral:'灰 · 未开始／只读',info:'蓝 · 进行中',progress:'青 · 执行中',review:'紫 · 通用评审', 'review-internal':'紫罗兰 · 内部评审','review-final':'深紫 · 最终评审',success:'绿 · 完成／通过',warning:'橙 · 等待／需关注',danger:'红 · 暂停／失败'}
export type StatusEntry={id:string;domain:string;group:string;value:string;label:string;tone:StatusTone;description:string;source:string;scope:'当前业务'|'历史兼容'|'演示'|'模版内容'}
type Entry=readonly [value: string, label: string, tone: StatusTone, description?: string]
const group=(domain:string,name:string,source:string,entries:readonly Entry[],scope:StatusEntry['scope']='当前业务'):StatusEntry[]=>entries.map(([value,label,tone,description])=>({id:domain+'.'+value,domain,group:name,value,label,tone,description:description||label,source,scope}))
export const statusCatalog:StatusEntry[]=[
 ...group('task','任务状态','任务进度',[
  ['active','进行中','info','当前内容可继续完善'],['paused','暂停中','danger','恢复后回到原阶段和版本；暂停天数使用同一样式'],['review','待评审','review'],['readonly','只读','neutral','已完成任务当前成果只读'],['reopen','重新开启待审核','warning']]),
 ...group('task-stage','任务阶段','任务进度看板／详情',[
  ['research','调研任务','info'],['planning','企划任务','info'],['internal','内部评审','review-internal'],['final','最终评审','review-final'],['done','已完成','success']]),
 ...group('workflow','业务流程','调研／企划／评审',[
  ['content','内容完善','info'],['internal','内部评审','review-internal'],['final','最终评审','review-final'],['transferred','已转企划','success'],['ended','已结束','success'],['established','已正式立项','success']]),
 ...group('research-stage','调研进度','调研中心项目列表',[
  ['content','调研中','info'],['internal','内部评审','review-internal'],['final','最终评审','review-final'],['done','已完成','success']]),
 ...group('review-stage','评审阶段','评审卡片／筛选／流程节点',[
  ['internal','内部评审','review-internal'],['final','最终评审','review-final']]),
 ...group('review','评审记录','评审项目',[
  ['pending','待评审','review'],['submitted','已提交纪要','success']]),
 ...group('review','评审记录','历次评审', [['withdrawn','历史无效评审','neutral','保留追溯，不作为有效评审结论']],'历史兼容'),
 ...group('outcome','评审结论','评审纪要／历史',[
  ['pass','通过','success'],['fail','不通过','danger','需按整改要求继续完善'],['pending','待确认','warning'],['none','暂无结论','neutral']]),
 ...group('minutes','会议纪要','评审项目／任务详情',[
  ['empty','待填写','neutral'],['draft','草稿已保存','info'],['confirmed','已确认','success'],['none','无待处理评审','neutral']]),
 ...group('timing','阶段计划','任务进度／计划设置',[
  ['unset','未设计划','neutral'],['overdue','已逾期','danger'],['soon','即将到期','warning'],['scheduled','按计划','info'],['finished','已结束','success']]),
 ...group('lifecycle','资料状态','调研／企划／展会',[
  ['active','在用项目','info'],['archived','已归档','neutral','历史流程归档与统一任务暂停分别记录'],['deleted','已删除','danger','调研可恢复删除的列表标记']]),
 ...group('publication','成果状态','产出管理',[
  ['latest','最新正式成果','success'],['history','历史正式成果','neutral']]),
 ...group('request','任务重启审核','审核中心',[
  ['pending','待审核','warning'],['approved','已批准','success'],['rejected','已驳回','danger']]),
 ...group('approval-demo','事项审核','审核中心 · 其他事项演示',[
  ['pending','待审核','warning'],['approved','已通过','success'],['returned','已退回','warning'],['rejected','已驳回','danger']],'演示'),
 ...group('account','账号状态','人员管理',[
  ['active','启用','success'],['inactive','停用','neutral'],['password','待修改密码','warning']]),
 ...group('exhibition','展期状态','展会情况',[
  ['scheduled','正常','info'],['postponed','延期','warning'],['cancelled','取消','neutral'],['tbd','日期待定','warning']]),
 ...group('dimension','企划维度','企划项目十二维',[
  ['applied','已应用','success'],['pending','待完善','neutral'],['na','不适用','neutral']]),
 ...group('research-save','调研保存','调研正文节点',[
  ['已保存','已保存','success'],['正在保存…','正在保存…','progress'],['有修改','有修改','warning'],['保存已暂停','保存已暂停','danger']]),
 ...group('planning-save','企划编辑与保存','企划维度工作区',[
  ['正在保存…','正在保存…','progress'],['编辑资格待核对','编辑资格待核对','danger'],['只读预览','只读预览','neutral'],['工作模式','工作模式','info'],['已保存并应用','已保存并应用','success'],['草稿已保存','草稿已保存','success'],['已自动暂存','已自动暂存','success'],['已结束编辑','已结束编辑','neutral'],['未保存到服务器','未保存到服务器','danger'],['尚未保存到服务器','尚未保存到服务器','warning']]),
 ...group('feedback','读取与保存提示','平台通用提示',[
  ['loading','读取中…','progress'],['failed','读取失败','danger'],['empty','暂无记录','neutral'],['dirty','有未保存修改','warning'],['saved','记录已留存','success'],['draft','纪要草稿','info']]),
 ...group('template','模版状态','模版管理',[
  ['readonly','只读预览','neutral'],['temporary','临时体验','info','仅本次有效，不写入真实项目'],['dirty','已有临时修改','warning'],['imported','已导入','info','导入与应用分开'],['applied','已应用','success'],['enabled','已启用','success','新建调研可选用'],['disabled','已停用','neutral','历史项目保留，新建不可选'],['draft','草稿','warning','尚未发布或存在未发布草稿'],['default','默认','info','新建调研默认选中'],['preview','预览版本','info','非当前启用版本，仅供预览']]),
 ...group('ai-task','调度任务','旧调度 · 任务执行',[
  ['draft','草稿','neutral'],['queued','排队中','warning'],['running','执行中','progress'],['waiting_approval','等确认','warning'],['waiting_user','等待处理','warning'],['approval_required','等待审批','warning'],['quota_exhausted','额度不足','danger'],['completed','已完成','success'],['failed','失败','danger'],['cancelled','已取消','neutral'],['interrupted','被中断','danger'],['archived','已归档','success','调度归档为运行结果留存，不等于业务项目归档']],'历史兼容'),
 ...group('ai-run','调度流程','旧调度 · 流程运行',[
  ['running','执行中','progress'],['checking','检查中','progress'],['waiting','等待确认','warning'],['paused','已暂停','danger'],['success','已完成','success'],['failed','失败','danger'],['cancelled','已取消','neutral']],'历史兼容'),
 ...group('ai-step','流程步骤','旧调度 · 流程步骤',[
  ['pending','待执行','neutral'],['running','执行中','progress'],['checking','检查中','progress'],['waiting','等确认','warning'],['success','完成','success'],['skipped','已跳过','neutral'],['failed','失败','danger'],['cancelled','已取消','neutral']],'历史兼容'),
 ...group('ai-check','流程检查结论','旧调度 · 检查点',[
  ['pass','检查通过','success'],['fail','检查不通过','danger'],['unknown','没给明确结论','neutral']],'历史兼容'),
 ...group('ai-collab','协作任务','旧调度 · 协作',[
  ['draft','草稿','neutral'],['queued','待执行','warning'],['running','执行中','progress'],['attention','需关注','warning'],['ready','已完成','success'],['completed','已完成','success'],['archived','已归档','success'],['failed','失败','danger'],['interrupted','中断','danger'],['cancelled','已取消','neutral']],'历史兼容'),
 ...group('runner','执行器连接','旧调度 · 执行器',[
  ['online','在线','success'],['offline','离线','neutral'],['busy','忙碌','progress'],['idle','空闲','neutral'],['unconnected','未连接','warning']],'历史兼容'),
 ...group('flow-config','调度流程配置','旧调度 · 工作方法',[
  ['active','启用','success'],['disabled','停用','neutral']],'历史兼容'),
 ...group('coverage','企划覆盖与纳入','企划报告／十二维模版',[
  ['yes','规划纳入','info'],['no','不纳入','neutral'],['pending','未选择','warning'],['planned','本次企划','info'],['existing','现有覆盖','success'],['missing','未覆盖','neutral'],['covered','现有覆盖','success'],['uncovered','未覆盖','neutral'],['project','本次企划','info']],'模版内容'),
 ...group('bid','应标满足情况','企划报告／应标维度',[
  ['full','完全满足','success'],['low','特做满足：低成本/短周期','info'],['high','特做满足：高成本/长周期','warning'],['none','无法','danger'],['unknown','待核实','warning']],'模版内容'),
 ...group('device','设备规划状态','模版 · 行业应用场景',[
  ['待核实','待核实','warning'],['企划产品','企划产品','info'],['已有产品','已有产品','success'],['未有产品','未有产品','neutral']],'模版内容'),
 ...group('support','功能支持情况','模版 · 功能清单',[
  ['yes','支持','success'],['partial','部分支持／选配','warning','具体条件以正文原始表述为准'],['no','不支持','danger'],['unknown','未知／待核实','neutral']],'模版内容'),
 ...group('ai-check-state','检查执行状态','旧调度 · 检查点',[['manual','人工确认','neutral'],['running','检查中','progress'],['failed','检查没跑成','danger']],'历史兼容'),
 ...group('connection','服务连接','旧调度 · 设置',[['pending','检测中','progress'],['online','在线','success'],['offline','离线','danger']],'历史兼容'),
 ...group('path','阶段路径标记','任务详情阶段路径',[
  ['pending','未到达','neutral'],['current','当前阶段','info'],['completed','已走过','success']]),
]
const byId=new Map(statusCatalog.map(s=>[s.id,s]))
export function getStatus(domain:string,value:string):StatusEntry{
 return byId.get(domain+'.'+value)||{id:domain+'.'+value,domain,group:'未知状态',value,label:value||'未知状态',tone:'neutral',description:'保留来源值，尚未登记',source:'未登记',scope:'当前业务'}
}
export const statusLabel=(domain:string,value:string)=>getStatus(domain,value).label
export const domainStatuses=(domain:string)=>statusCatalog.filter(s=>s.domain===domain)

export function statusToneClass(tone:StatusTone){return 'platform-status-tone-'+tone}

/** Accent hook for current path markers only; ordinary text and controls stay neutral.
 * Stage identity is supplied as a business code, never inferred from display text. */
export function reviewStageClass(level?:string){
 return level==='internal'||level==='final'?`platform-review-stage platform-review-stage-${level}`:undefined
}
