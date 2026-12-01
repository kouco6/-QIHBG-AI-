import {Button} from '@capability-ui/button'
import {StatusBadge} from '@capability-ui/status-badge'
import {ReviewStage} from './review-stage'
import {ReviewStatusBadge} from './review-status-badge'
import './review-record-card.css'

type ReviewRecordCardProps={
 name:string
 version:string
 result:string
 outcome?:'pass'|'fail'
 status:string
 level:string
 kind:string
 created:string
 selected?:boolean
 archived?:boolean
 disabled?:boolean
 onOpen:()=>void
}

/** Presentation only: the business page supplies the effective result and disposition. */
export function ReviewRecordCard({name,version,result,outcome,status,level,kind,created,selected,archived,disabled,onOpen}:ReviewRecordCardProps){
 const date=new Date(created)
 return <Button variant="ghost" size="content" className="capability-review-record" data-status={status} data-result={outcome||status} aria-label={name} aria-current={selected?'true':undefined} disabled={disabled} onClick={onOpen}>
  <span className="capability-review-record-heading"><strong>{name}</strong><span className="capability-review-record-version">{version}</span></span>
  <span className="capability-review-record-decision"><ReviewStatusBadge status={status} level={level} outcome={outcome}>{result}</ReviewStatusBadge><ReviewStage className="capability-review-record-level" level={level}/></span>
  <span className="capability-review-record-meta"><span>{kind}</span>{archived&&<StatusBadge compact domain="lifecycle" value="archived"/>}<time dateTime={created} title={date.toLocaleString('zh-CN')}>{date.toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit'})}</time></span>
 </Button>
}
