import type {ComponentProps} from 'react'
import {CircleCheck, CircleDot, CircleHelp, ClipboardList, Clock3, PauseCircle, ShieldCheck, Stamp, TriangleAlert} from 'lucide-react'
import {cn} from 'cn'
import {getStatus,statusToneClass} from './status-catalog'
import './status.css'

const icons={neutral:CircleHelp,info:CircleDot,progress:CircleDot,review:ShieldCheck,'review-internal':ClipboardList,'review-final':Stamp,success:CircleCheck,warning:Clock3,danger:TriangleAlert}
/** No live region by default: repeated badges must not announce themselves on every render. */
export function StatusBadge({domain,value,children,className,compact=false,...props}:ComponentProps<'span'>&{domain:string;value:string;compact?:boolean}){
 const status=getStatus(domain,value),Icon=(value==='paused'||value==='保存已暂停')?PauseCircle:icons[status.tone]
 return <span {...props} data-slot="status-badge" data-status={status.id} data-tone={status.tone} className={cn('platform-status',compact&&'platform-status-compact',className)}><Icon aria-hidden="true" className="platform-status-icon"/>{children??status.label}</span>
}
/** Compact list form; the visible label makes the colour dot supplementary. */
export function StatusDot({domain,value,children,className,...props}:ComponentProps<'span'>&{domain:string;value:string}){
 const status=getStatus(domain,value)
 return <span {...props} data-slot="status-dot" data-status={status.id} data-tone={status.tone} className={cn('platform-status-dot',statusToneClass(status.tone),className)}><i aria-hidden="true"/>{children??status.label}</span>
}
