import './status.css'
import {Check} from 'lucide-react'
import {cn} from 'cn'
import {reviewStageClass} from './status-catalog'

/** Read-only path: business actions, rather than these markers, advance stages. */
export function StagePath({steps,current,className,stages=[]}:{steps:string[];current:number;className?:string;stages?:string[]}){
 return <ol aria-label="业务阶段路径" className={cn('flex w-full',className)}>{steps.map((label,index)=><li key={label} data-status={'path.'+(index<current?'completed':index===current?'current':'pending')} aria-current={index===current?'step':undefined} className="relative flex min-w-0 flex-1 flex-col items-center gap-2 text-center text-xs">
  {index<steps.length-1&&<span aria-hidden className="absolute left-[calc(50%+16px)] right-[calc(-50%+16px)] top-3 h-px bg-border"/>}
  <span aria-hidden aria-current={index===current?'step':undefined} className={cn('relative z-10 flex size-6 items-center justify-center rounded-full border bg-background tabular-nums',index<current?'border-[var(--status-success-fg)] text-[var(--status-success-fg)]':index===current?'border-primary bg-primary text-primary-foreground ring-4 ring-primary/10':'text-muted-foreground',index===current&&reviewStageClass(stages[index]),index===current&&'platform-review-stage-marker')}>{index<current?<Check className="size-3"/>:index+1}</span>
  <span className={cn('break-words',index===current?'font-semibold text-foreground':'text-muted-foreground')}>{label}</span>
 </li>)}</ol>
}
