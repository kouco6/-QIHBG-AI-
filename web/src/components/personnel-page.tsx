import {useState} from 'react'
import {RefreshCw,UserPlus,History,X,AlertCircle} from 'lucide-react'
import {Button} from '@capability-ui/button'
import {Input} from '@capability-ui/input'
import {Checkbox} from '@capability-ui/checkbox'
import {FacetedFilter} from '@capability-ui/faceted-filter'
import {Badge} from '@capability-ui/badge'
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@capability-ui/sheet'
import {DataTable,type DataColumn} from '@capability-table/data-table'
import type {PlatformAccount,PersonnelAction} from '@/lib/platform-api'
import type {LeaveGuard} from './templates-page'
import {usePersonnel} from '@/hooks/use-personnel'
import {usePersonnelOperation} from '@/hooks/use-personnel-operation'
import {personnelViews,inPersonnelView,missingIdentity,missingExplanation,TAGS,accessLabels,roleName,personnelTime,actionNames} from '@/data/personnel'
import {PersonnelAvatar} from './personnel-avatar'
import {PersonnelDepartmentTree} from './personnel-department-tree'
import {PersonnelStatus} from './personnel-status'
import {PersonnelActions} from './personnel-actions'
import {PersonnelProfile} from './personnel-profile'
import {PersonnelOperation} from './personnel-operation'
import {PersonnelForms} from './personnel-forms'
import {PersonnelEvents} from './personnel-events'
import {PersonnelSyncFeedback} from './personnel-sync-feedback'
import {LoadingIndicator} from '@capability-ui/loading-indicator'
import './personnel-page.css'
export interface PersonnelPageProps {readonly account:PlatformAccount;readonly refreshAccount:(reportFailure?:boolean)=>Promise<void>;readonly registerGuard:(guard:LeaveGuard|null)=>void}
export function PersonnelPage(props:PersonnelPageProps){const c=usePersonnel(props),op=usePersonnelOperation(c);const [auditOpen,setAuditOpen]=useState(false)
 const columns:DataColumn<PlatformAccount>[]=[
 {id:'name',title:'姓名 / 账号',hideable:false,value:p=>p.name,className:'personnel-name-cell',cell:p=><Button variant="ghost" size="content" type="button" className="max-w-52 justify-start gap-2 text-left" aria-label={`查看 ${p.name} 资料`} onClick={()=>void c.selectProfile(p)}><PersonnelAvatar person={p}/><span className="min-w-0"><span className="flex flex-wrap items-center gap-1 font-medium"><span className="truncate">{p.name}</span>{p.id===props.account.id&&<span className="text-xs text-primary">我</span>}<span className="personnel-source">{p.login_method==='dingtalk'?'钉钉':'本地'}</span></span><span className="block truncate text-xs text-muted-foreground">{p.login||'首次登录后生成'}</span></span></Button>},
 {id:'title',title:'职位',cell:p=><span className="block max-w-36 truncate" title={p.profile?.title}>{p.profile?.title||(p.login_method==='password'?'未设置':'未获取')}</span>},
 {id:'department',title:'部门',cell:p=><span className="block max-w-40 truncate" title={p.profile?.departments?.map(d=>`${d.path||d.name}${d.incomplete?'（路径不完整）':''}`).join('；')}>{p.profile?.departments?.map(d=>d.name).join('、')||(p.login_method==='password'?'本地账号':'暂未归属部门')}</span>},
 {id:'role',title:'管理身份',cell:p=>p.unregistered?'—':<span className={p.role==='admin'?'personnel-admin-role':''}>{roleName(p.role)}</span>},
 {id:'tags',title:'岗位标签',cell:p=><span className="flex flex-wrap gap-1">{p.tags.length?p.tags.map(t=><Badge variant="secondary" key={t}>{t}</Badge>):'—'}</span>},
 {id:'status',title:'账号状态',cell:p=><PersonnelStatus person={p}/>},
 {id:'modules',title:'可访问模块',cell:p=><span className="text-xs text-muted-foreground">{p.unregistered?'—':accessLabels(p.role,p.tags,p.modules).join('、')||'—'}</span>},
 {id:'actions',title:'操作',hideable:false,className:'w-12',cell:p=><PersonnelActions person={p} controller={c} onAction={op.open}/>},
 ]
 const hasFilters=!!(c.query||c.roles.length||c.tags.length||c.states.length||c.missingOnly)
 const clearFilters=()=>{c.setQuery('');c.setRoles([]);c.setTags([]);c.setStates([]);c.setMissingOnly(false)}
 const batchActions:PersonnelAction[]=c.view==='deleted'?['restore']:c.view==='banned'?['unban']:c.view==='left'?['delete']:['enable','disable','delete','ban']
 return <section className="personnel-page flex min-w-0 flex-1 flex-col gap-3" aria-labelledby="personnel-title"><header className="personnel-compact-header"><div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1"><h1 className="text-lg font-semibold" id="personnel-title">人员管理</h1><span className="text-xs text-muted-foreground">{c.loading?'正在读取人员…':c.error?'人员统计暂不可用':`目录成员 ${c.directory.members.length} · 平台账号 ${c.people.filter(p=>!p.unregistered).length}`}</span><span className="text-xs text-muted-foreground">{c.directory.synced?'最近同步 '+personnelTime(c.directory.synced):!c.loading&&!c.error&&'尚未同步钉钉'}</span></div><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={c.loading||c.busy||c.syncing||c.dirty} onClick={()=>void c.load()}><RefreshCw className={c.loading?'animate-spin':''}/>刷新</Button><Button size="sm" variant="outline" disabled={!c.directory.enabled||c.loading||c.syncing||c.busy} onClick={()=>void c.syncDirectory()}>{c.syncing&&c.syncStatus?<LoadingIndicator compact announce={false} label={c.syncStatus?.phase==='refreshing'?'刷新列表中…':'同步中…'}/>:<><RefreshCw/>同步钉钉</>}</Button><Button size="sm" disabled={c.busy||c.syncing} onClick={()=>void c.openCreate()}><UserPlus/>新增本地账号</Button><Button size="sm" variant="outline" onClick={()=>{void (async()=>{if(await c.confirmLeave())setAuditOpen(true)})()}}><History/>操作记录</Button></div></header>
 <PersonnelSyncFeedback controller={c}/>
 {(c.error||(!c.syncing&&c.directory.error))&&<div role="alert" className="personnel-note text-destructive"><AlertCircle className="size-4 shrink-0"/><span className="flex-1">{c.error||c.directory.error}</span><Button size="sm" variant="outline" onClick={()=>void c.load()}>重试</Button></div>}{c.notice&&<div role="status" className="personnel-note"><span className="flex-1">{c.notice}</span><Button size="icon-sm" variant="ghost" aria-label="关闭操作提示" onClick={()=>c.setNotice('')}><X/></Button></div>}
 {!c.people.length && (c.loading || c.error) ? (
   c.loading && <LoadingIndicator className="personnel-note" label="正在读取人员列表…"/>
 ) : <div className="personnel-workspace"><PersonnelDepartmentTree departments={c.directory.departments} people={c.viewPeople} selected={c.department} onSelect={c.setDepartment} includeChildren={c.descendants}/><div className="personnel-main-pane"><div className="personnel-department-heading"><strong>{c.departmentName}</strong><span className="text-xs text-muted-foreground">{c.directory.departments.find(d=>d.id===c.department)?.path||''}</span><label className="ml-auto flex items-center gap-2 text-xs"><Checkbox checked={c.includeSub} onCheckedChange={v=>c.setIncludeSub(v===true)}/>含下级部门</label></div><div className="personnel-viewbar"><nav className="personnel-view-tabs" aria-label="人员状态视图">{Object.entries(personnelViews).map(([v,n])=><Button key={v} size="sm" variant="ghost" className="personnel-view-tab" aria-pressed={c.view===v} title="数量为该状态的全部人员；列表仍按所选部门及筛选条件显示。" onClick={()=>{c.setView(v as keyof typeof personnelViews);c.setStates([])}}><span>{n}</span><span className="personnel-view-count">{c.people.filter(p=>inPersonnelView(p,v as keyof typeof personnelViews)).length}</span></Button>)}</nav><Button size="sm" variant="outline" className="personnel-missing-filter" title={`仅筛选当前视图、所选部门及现有筛选条件中的人员。${missingExplanation}`} aria-pressed={c.missingOnly} onClick={()=>c.setMissingOnly(v=>!v)}><AlertCircle className="size-3.5"/>{missingIdentity}</Button></div>{c.view!=='current'&&<p className="border-b px-3 py-2 text-xs text-muted-foreground">{c.view==='deleted'?'恢复后保持停用，原账号与业务保留；离职标记不会自动解除。':c.view==='left'?'返岗后保持停用，核对权限后再单独启用。':'这些人员没有平台账号；解除后仍为未开通。'}</p>}
 <div className="personnel-table-shell"><DataTable rows={c.filtered} columns={columns} minWidth={820} defaultHiddenColumns={['modules']} rowId={p=>p.id} rowLabel={p=>p.name} label="人员列表" loading={c.loading} filterKey={JSON.stringify([c.query,c.roles,c.tags,c.states,c.department,c.includeSub,c.view,c.missingOnly])} selectionKey={JSON.stringify([c.view,c.department,c.includeSub])} empty={c.missingOnly?'当前视图及筛选范围内没有符合条件的人员，可切换视图或清除筛选。':hasFilters?'没有符合条件的人员，请调整筛选。':'当前视图暂无人员。'} toolbar={<><Input className="h-8 w-full sm:w-56" type="search" aria-label="搜索姓名、账号、职位" placeholder="搜索姓名、账号、职位…" value={c.query} onChange={e=>c.setQuery(e.target.value)}/><FacetedFilter title="管理身份" selected={c.roles} onChange={c.setRoles} options={[{value:'admin',label:'管理员'},{value:'user',label:'普通人员'}]}/><FacetedFilter title="岗位标签" selected={c.tags} onChange={c.setTags} options={TAGS.map(t=>({value:t,label:t}))}/><FacetedFilter title="账号状态" selected={c.states} onChange={c.setStates} options={[{value:'active',label:'启用'},{value:'inactive',label:'停用'},{value:'unregistered',label:'未开通'}]}/>{hasFilters&&<Button size="sm" variant="ghost" onClick={clearFilters}>清除筛选</Button>}</>} selectionActions={(selected,clear)=><>{batchActions.map(a=><Button key={a} size="sm" variant={['delete','disable','ban'].includes(a)?'destructive':'outline'} disabled={c.busy||c.syncing||c.loading||op.preparing} onClick={()=>void op.open(a,selected,clear)}>{actionNames[a]}</Button>)}<span className="text-xs text-muted-foreground">确认前逐人显示可处理状态及原因</span></>}/></div></div></div>}
 <PersonnelProfile controller={c} onAction={op.open}/><PersonnelOperation controller={op}/><PersonnelForms controller={c}/><Sheet open={auditOpen} onOpenChange={setAuditOpen}><SheetContent className="personnel-audit-sheet"><SheetHeader><SheetTitle>操作记录</SheetTitle><SheetDescription>只读人员管理记录，不授予他人业务正文权限。</SheetDescription></SheetHeader><div className="min-h-0 flex-1 overflow-y-auto p-5"><PersonnelEvents/></div></SheetContent></Sheet>
 </section>
}
