import {renderToStaticMarkup} from 'react-dom/server'
import {StatusBadge} from './status-badge'
import {domainStatuses} from './status-catalog'

// Retained controllers get the exact same escaped markup, labels and semantic tones.
export function renderNativeStatus(domain:string,value:string,label?:string){
 return renderToStaticMarkup(<StatusBadge domain={domain} value={value}>{label}</StatusBadge>)
}
export function nativeStatusMap(domain:string){
 const classes={neutral:'off',info:'run',progress:'run',review:'run','review-internal':'run','review-final':'run',success:'ok',warning:'wait',danger:'bad'}
 return Object.fromEntries(domainStatuses(domain).map(s=>[s.value,{label:s.label,cls:classes[s.tone]}]))
}
