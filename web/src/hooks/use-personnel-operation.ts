import { currentShanghaiDay as currentDay } from '@/lib/format-time'
import {useEffect,useRef,useState} from 'react'
import {platformApi,PlatformApiError,type PersonnelAction,type PersonnelOperation,type PlatformAccount} from '@/lib/platform-api'
import {describe} from '@/data/personnel'
import {personnelWrite,type PersonnelController} from './use-personnel'
export function usePersonnelOperation(controller:PersonnelController){
 const [operation,setOperation]=useState<PersonnelOperation|null>(null),[preparing,setPreparing]=useState(false),[preflightReady,setPreflightReady]=useState(false),[submitting,setSubmitting]=useState(false),[unknown,setUnknown]=useState(false),[error,setError]=useState(''),[reason,setReason]=useState(''),[today,setToday]=useState(currentDay),[date,setDate]=useState(currentDay),[ack,setAck]=useState(false)
 const sent=useRef<object|null>(null),clearSelection=useRef<(()=>void)|null>(null)
 const pending=useRef<AbortController|null>(null)
 useEffect(()=>()=>{pending.current?.abort();pending.current=null},[])
 const open=async(action:PersonnelAction,people:PlatformAccount[],clear?:()=>void)=>{
  if(controller.syncing||pending.current||submitting||!await controller.confirmLeave()||pending.current)return
  controller.discard()
  const request=new AbortController(),requestId=crypto.randomUUID()
  pending.current=request;setPreparing(true);setPreflightReady(false);controller.setBusy(true)
  setError('');setReason('');const day=currentDay();setToday(day);setDate(day);setAck(false);setUnknown(false)
  sent.current=null;clearSelection.current=clear||null
  // Show the existing confirmation shell before any network or provider read completes.
  setOperation({request_id:requestId,action,state:'prepared',targets:people.map(person=>({id:person.id,revision:person.revision||0,person,eligible:false,error:''})),results:[],stopped:''})
  try{
   const op=await personnelWrite<PersonnelOperation>('/platform/accounts/operations/preflight','POST',{request_id:requestId,action,targets:people.map(p=>({id:p.id,revision:p.revision||0}))},request.signal)
   if(pending.current!==request)return
   setOperation(op);setPreflightReady(true)
  }catch(e){
   if(pending.current!==request)return
   setError(describe(e))
   if(e instanceof PlatformApiError&&[401,403].includes(e.status))void controller.load()
  }finally{
   if(pending.current===request){pending.current=null;setPreparing(false);controller.setBusy(false)}
  }
 }
 const retryPreflight=()=>{if(operation&&!preparing&&!submitting)void open(operation.action,operation.targets.map(t=>t.person),clearSelection.current||undefined)}

 const submit=async()=>{if(!operation||submitting||!preflightReady||pending.current)return;if(['leave','delete','ban'].includes(operation.action)&&!reason.trim()){setError('请填写操作原因。');return}if(operation.action==='enable'&&!ack){setError('请先核对登录方式及权限。');return}const body=sent.current||{request_id:operation.request_id,reason,date,acknowledged:ack};sent.current=body;setSubmitting(true);controller.setBusy(true);setError('');try{const result=await personnelWrite<PersonnelOperation>('/platform/accounts/operations','POST',body);setOperation(result);setUnknown(false);clearSelection.current?.();await controller.afterWrite('处理结果已更新。')}catch(e){setError(describe(e));const uncertain=!(e instanceof PlatformApiError)||e.status===0||e.status>=500;setUnknown(uncertain);if(!uncertain){sent.current=null;if(e instanceof PlatformApiError&&[401,403].includes(e.status))void controller.load()}}finally{setSubmitting(false);controller.setBusy(false)}}
 const query=async()=>{if(!operation)return;setSubmitting(true);try{const result=await platformApi<PersonnelOperation>(`/platform/accounts/operations/${operation.request_id}`);setOperation(result);setUnknown(result.state!=='complete');if(result.state==='complete'){clearSelection.current?.();await controller.afterWrite('已查询并更新处理结果。')}}catch(e){setError(describe(e))}finally{setSubmitting(false)}}
 const close=()=>{if(submitting)return;if(unknown){setError('请先查询处理结果，避免重复执行。');return}if(pending.current){pending.current.abort();pending.current=null;controller.setBusy(false)}setPreparing(false);setPreflightReady(false);setOperation(null);setError('')}
 const retry=async()=>{if(operation){const failed=new Set(operation.results.filter(r=>r.status==='failed').map(r=>r.id));const fresh=await controller.load();if(fresh)void open(operation.action,fresh.filter(p=>failed.has(p.id)),clearSelection.current||undefined)}}
 return {operation,preparing,preflightReady,retryPreflight,submitting,unknown,error,reason,setReason,today,date,setDate,ack,setAck,open,submit,query,close,retry}
}
export type PersonnelOperationController=ReturnType<typeof usePersonnelOperation>
