import {useCallback,useEffect,useMemo,useRef,useState,type FormEvent} from 'react'
import {actionToast} from '@capability-ui/action-toast'
import {platformApi,PlatformApiError,type PlatformAccount,type PersonnelDirectory} from '@/lib/platform-api'
import {describe,inPersonnelView,type PersonnelView,type PersonForm} from '@/data/personnel'
import type {PersonnelPageProps} from '@/components/personnel-page'
export const personnelWrite=<T,>(path:string,method:'POST'|'PATCH',body:object,signal?:AbortSignal)=>platformApi<T>(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),retryOnNetworkError:false,signal})
export type PersonnelEdit={person:PlatformAccount;kind:'name'|'permissions';name:string;role:'admin'|'user';tags:string[]}
export type PersonnelSyncState={phase:'syncing'|'refreshing'|'complete'|'failed'|'refresh-failed'|'unknown';startedAt:number;startedClock:number;finishedAt?:number;durationMs?:number;summary?:PersonnelDirectory['summary'];previousSynced:number|null;message?:string}
export function usePersonnel({account,refreshAccount,registerGuard}:PersonnelPageProps){
 const [people,setPeople]=useState<PlatformAccount[]>([]),[directory,setDirectory]=useState<PersonnelDirectory>({enabled:false,synced:null,error:'',departments:[],members:[]})
 const [view,setView]=useState<PersonnelView>('current'),[department,setDepartment]=useState('all'),[includeSub,setIncludeSub]=useState(true),[missingOnly,setMissingOnly]=useState(false)
 const [query,setQuery]=useState(''),[roles,setRoles]=useState<string[]>([]),[tags,setTags]=useState<string[]>([]),[states,setStates]=useState<string[]>([])
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[syncing,setSyncing]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [syncStatus,setSyncStatus]=useState<PersonnelSyncState|null>(null),syncLock=useRef(false)
 const [profileId,setProfileId]=useState<string|null>(null),[tab,setTab]=useState('info'),[edit,setEdit]=useState<PersonnelEdit|null>(null)
 const [form,setForm]=useState<PersonForm|null>(null),[resetting,setResetting]=useState<PlatformAccount|null>(null),[password,setPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState(''),[formError,setFormError]=useState('')
 const [guardOpen,setGuardOpen]=useState(false)
 const guardResolver=useRef<((ok:boolean)=>void)|null>(null),mounted=useRef(true),seq=useRef(0),refreshRef=useRef(refreshAccount)
 useEffect(()=>{refreshRef.current=refreshAccount},[refreshAccount])
 const profile=people.find(p=>p.id===profileId)||null
 const dirty=!!(edit&&(edit.name!==edit.person.name||edit.role!==edit.person.role||JSON.stringify(edit.tags)!==JSON.stringify(edit.person.tags)))||!!(form&&(form.name||form.login||form.password||form.tags.length))||!!(resetting&&(password||confirmPassword))
 const load=useCallback(async(options?:{silent?:boolean})=>{const request=++seq.current;setLoading(true);try{const [result,org]=await Promise.all([platformApi<{items:PlatformAccount[]}>('/platform/accounts'),platformApi<PersonnelDirectory>('/platform/accounts/directory')]);if(!mounted.current||request!==seq.current)return
 const ids=new Set(result.items.map(p=>p.id));const extra:PlatformAccount[]=org.members.filter(p=>!p.account_id||!ids.has(p.account_id)).map(p=>({id:p.member_id||'directory-'+p.userid,name:p.name,login:'',active:false,role:'user',tags:[],modules:[],must_change_password:false,unregistered:true,login_method:'dingtalk',revision:p.revision||0,banned:p.banned,directory_missing:p.directory_missing,profile:{source:'dingtalk',avatar:p.avatar,title:p.title,department_ids:p.department_ids,departments:p.departments,synced:org.synced||undefined}}))
 const combined=[...result.items,...extra];setPeople(combined);setDirectory(org);setError('');return combined
 }catch(e){if(mounted.current&&request===seq.current&&!options?.silent)setError(describe(e));if(e instanceof PlatformApiError&&[401,403].includes(e.status))await refreshRef.current()}finally{if(mounted.current&&request===seq.current)setLoading(false)}},[])
 useEffect(()=>{mounted.current=true;queueMicrotask(()=>{if(mounted.current)void load()});return()=>{mounted.current=false;guardResolver.current?.(false)}},[load])
 const confirmLeave=useCallback(()=>{if(busy||syncing)return Promise.resolve(false);if(!dirty)return Promise.resolve(true);if(guardResolver.current)return Promise.resolve(false);setGuardOpen(true);return new Promise<boolean>(resolve=>{guardResolver.current=resolve})},[busy,syncing,dirty])
 useEffect(()=>{registerGuard(confirmLeave);return()=>registerGuard(null)},[confirmLeave,registerGuard])
 useEffect(()=>{const fn=()=>{if(!busy&&!syncing&&!dirty&&!profileId&&!form&&!resetting)void load()};window.addEventListener('focus',fn);return()=>window.removeEventListener('focus',fn)},[busy,syncing,dirty,profileId,form,resetting,load])
 useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(dirty){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',fn);return()=>window.removeEventListener('beforeunload',fn)},[dirty])
 const finishGuard=(ok:boolean)=>{const resolve=guardResolver.current;guardResolver.current=null;setGuardOpen(false);resolve?.(ok)}
 const discard=()=>{setEdit(null);setForm(null);setResetting(null);setPassword('');setConfirmPassword('');setFormError('')}
 const afterWrite=async(message:string)=>{setNotice(message);setError('');actionToast.success(message);await load();await refreshRef.current()}
 const selectProfile=async(p:PlatformAccount|null,selectedTab='info')=>{if(!await confirmLeave())return;discard();setProfileId(p?.id||null);setTab(selectedTab)}
 const changeTab=async(next:string)=>{if(!await confirmLeave())return;setEdit(null);setFormError('');setTab(next)}
 const beginEdit=(p:PlatformAccount,kind:'name'|'permissions')=>{if(busy||syncing)return;setProfileId(p.id);setTab(kind==='permissions'?'permissions':'info');setEdit({person:p,kind,name:p.name,role:p.role,tags:[...p.tags]});setFormError('')}
 const saveEdit=async()=>{if(!edit||busy||syncing)return false;if(!edit.name.trim()||edit.role==='user'&&!edit.tags.length){setFormError('请输入姓名，并为普通人员选择至少一个岗位标签。');return false}setBusy(true);setFormError('');try{await personnelWrite(`/platform/accounts/${edit.person.id}`,'PATCH',{revision:edit.person.revision||0,...(edit.kind==='name'?{name:edit.name.trim()}:{role:edit.role,tags:edit.tags})});setEdit(null);await afterWrite('账号已保存，权限变化会撤销受影响账号的旧会话。');return true}catch(e){setFormError(describe(e));return false}finally{setBusy(false)}}
 const savePerson=async(event?:FormEvent)=>{event?.preventDefault();if(!form||busy)return false;setBusy(true);setFormError('');try{await personnelWrite('/platform/accounts','POST',{name:form.name.trim(),login:form.login.trim(),role:form.role,tags:form.tags,password:form.password});setForm(null);await afterWrite('本地账号已创建，首次密码登录须改密。');return true}catch(e){setFormError(describe(e));return false}finally{setBusy(false)}}
 const resetPassword=async(event?:FormEvent)=>{event?.preventDefault();if(!resetting||busy)return false;if(password!==confirmPassword){setFormError('两次密码不一致。');return false}setBusy(true);setFormError('');try{await personnelWrite(`/platform/accounts/${resetting.id}/password`,'POST',{password});setResetting(null);setPassword('');setConfirmPassword('');await afterWrite('密码已重置，原登录已撤销，下次登录必须改密。');return true}catch(e){setFormError(describe(e));return false}finally{setBusy(false)}}
 const resolveGuard=async(choice:'save'|'discard'|'stay')=>{if(choice==='stay'){finishGuard(false);return}if(choice==='save'){const ok=edit?await saveEdit():form?await savePerson():await resetPassword();if(!ok){finishGuard(false);return}}else discard();finishGuard(true)}
 const openCreate=async()=>{if(!await confirmLeave())return;discard();setForm({name:'',login:'',role:'user',tags:[],password:''})}
 const closeForm=async()=>{if(await confirmLeave())discard()}
 const openReset=async(p:PlatformAccount)=>{if(!await confirmLeave())return;discard();setResetting(p)}
 const descendants=useCallback((root:string)=>{const ids=new Set([root]),queue=[root];while(queue.length){const id=queue.shift();for(const d of directory.departments)if(d.parent_id===id&&!ids.has(d.id)){ids.add(d.id);queue.push(d.id)}}return ids},[directory.departments])
 const viewPeople=useMemo(()=>people.filter(p=>inPersonnelView(p,view)),[people,view]);const selectedIds=includeSub?descendants(department):new Set([department]);const validDeptIds=new Set(directory.departments.map(d=>d.id))
 const filtered=viewPeople.filter(p=>(department==='all'||(department==='local'?p.login_method==='password':department==='unassigned'?p.profile?.source==='dingtalk'&&!p.profile.department_ids?.some(id=>validDeptIds.has(id)):p.profile?.department_ids?.some(id=>selectedIds.has(id))))&&(!missingOnly||p.directory_missing)&&(!query.trim()||`${p.name} ${p.login} ${p.profile?.title||''} ${(p.profile?.departments||[]).map(d=>d.path||d.name).join(' ')}`.toLowerCase().includes(query.toLowerCase().trim()))&&(!roles.length||!p.unregistered&&roles.includes(p.role))&&(!tags.length||tags.some(t=>p.tags.includes(t)))&&(!states.length||states.includes(p.unregistered?'unregistered':p.active?'active':'inactive')))
 const departmentName=department==='all'?'全部人员':department==='local'?'本地账号':department==='unassigned'?'暂未归属部门':directory.departments.find(d=>d.id===department)?.name||'部门不在当前范围'
 const finishSync=(run:PersonnelSyncState,phase:PersonnelSyncState['phase'],message?:string)=>{
  if(mounted.current)setSyncStatus({...run,phase,message,finishedAt:Date.now(),durationMs:Math.max(0,performance.now()-run.startedClock)})
 }
 const refreshSync=async(run:PersonnelSyncState)=>{
  if(mounted.current)setSyncStatus({...run,phase:'refreshing',finishedAt:undefined,durationMs:undefined,message:undefined})
  try{const items=await load({silent:true});if(!items)throw new Error('人员列表读取失败，请重试刷新。');await refreshRef.current();finishSync(run,'complete')}
  catch(e){finishSync(run,'refresh-failed',describe(e))}
 }
 const syncDirectory=async()=>{
  if(busy||syncing||syncLock.current)return
  syncLock.current=true
  try{
   if(!await confirmLeave())return
   const run:PersonnelSyncState={phase:'syncing',startedAt:Date.now(),startedClock:performance.now(),previousSynced:directory.synced}
   setSyncing(true);setError('');setNotice('');setSyncStatus(run)
   try{
    const org=await personnelWrite<PersonnelDirectory>('/platform/accounts/directory/sync','POST',{})
    if(!mounted.current)return
    setDirectory(org);await refreshSync({...run,summary:org.summary})
   }catch(e){finishSync(run,e instanceof PlatformApiError&&e.status>0?'failed':'unknown',describe(e));if(e instanceof PlatformApiError&&[401,403].includes(e.status))await refreshRef.current()}
  }finally{syncLock.current=false;if(mounted.current)setSyncing(false)}
 }
 const retrySyncRefresh=async()=>{
  if(!syncStatus||syncStatus.phase!=='refresh-failed'||busy||syncing||syncLock.current)return
  syncLock.current=true
  // The directory write already succeeded; retry only the read, retaining the original start time.
  try{if(!await confirmLeave())return;setSyncing(true);await refreshSync(syncStatus)}
  finally{syncLock.current=false;if(mounted.current)setSyncing(false)}
 }
 const dismissSync=()=>{if(!syncLock.current)setSyncStatus(null)}
 return {account,people,directory,view,setView,department,setDepartment,includeSub,setIncludeSub,missingOnly,setMissingOnly,query,setQuery,roles,setRoles,tags,setTags,states,setStates,loading,busy,setBusy,syncing,syncStatus,retrySyncRefresh,dismissSync,error,setError,notice,setNotice,profile,tab,edit,setEdit,form,setForm,resetting,password,setPassword,confirmPassword,setConfirmPassword,formError,setFormError,guardOpen,resolveGuard,dirty,load,afterWrite,selectProfile,changeTab,beginEdit,saveEdit,savePerson,resetPassword,openCreate,closeForm,openReset,descendants,viewPeople,filtered,departmentName,syncDirectory,confirmLeave,discard}
}
export type PersonnelController=ReturnType<typeof usePersonnel>
