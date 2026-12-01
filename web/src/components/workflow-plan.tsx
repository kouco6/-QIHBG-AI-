import {useEffect,useState} from 'react'
import {platformApi} from '@/lib/platform-api'
import {REVIEW_API} from '@/lib/reviews'
import type {ProgressRow} from '@/lib/task-progress'
import {StagePlan} from './stage-plan'
export function WorkflowPlan({flow,revision}:{flow:string;revision:number}){
 const [row,setRow]=useState<ProgressRow|null>(null),[error,setError]=useState('')
 useEffect(()=>{let active=true;void platformApi<ProgressRow>(REVIEW_API+'/progress/'+flow).then(r=>{if(active){setRow(r);setError('')}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[flow,revision])
 return <div className="w-full">{row&&<StagePlan row={row} onSaved={async()=>setRow(await platformApi<ProgressRow>(REVIEW_API+'/progress/'+flow))}/ >}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}</div>
}
