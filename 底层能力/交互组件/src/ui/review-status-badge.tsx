import type {ComponentProps} from 'react'
import {StatusBadge} from './status-badge'

/** One review identity for cards and detail headers; results keep their outcome colour. */
export function ReviewStatusBadge({status,level,outcome,...props}:Omit<ComponentProps<typeof StatusBadge>,'domain'|'value'>&{status:string;level:string;outcome?:string}){
 const stagePending=status==='pending'&&(level==='internal'||level==='final')
 return <StatusBadge {...props} domain={outcome?'outcome':stagePending?'review-stage':'review'} value={outcome||(stagePending?level:status)}/>
}
