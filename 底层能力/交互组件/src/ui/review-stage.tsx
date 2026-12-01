import type {ComponentProps} from 'react'
import {statusLabel} from './status-catalog'
import {StatusBadge,StatusDot} from './status-badge'
import './status.css'

/** Plain labels inherit surrounding text. Use badge/dot explicitly for stage accents. */
export function ReviewStage({level,variant='text',className,...props}:ComponentProps<'span'>&{level:string;variant?:'text'|'badge'|'dot'}){
 if(variant==='badge')return <StatusBadge {...props} className={className} domain="review-stage" value={level}/>
 if(variant==='dot')return <StatusDot {...props} className={className} domain="review-stage" value={level}/>
 return <span {...props} data-review-stage={level} className={className}>{statusLabel('review-stage',level)}</span>
}
