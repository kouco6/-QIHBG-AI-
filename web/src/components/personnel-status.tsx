import {Badge} from '@capability-ui/badge'
import {StatusBadge} from '@capability-ui/status-badge'
import type {PlatformAccount} from '@/lib/platform-api'
import {missingIdentity,missingExplanation} from '@/data/personnel'
export interface PersonnelStatusProps {readonly person:PlatformAccount}
export function PersonnelStatus({person:p}:PersonnelStatusProps){return <span className="flex flex-wrap items-center gap-1">{p.deleted_at?<Badge className="personnel-danger-badge" variant="outline">已删除</Badge>:p.departed_at?<Badge variant="outline">已离职</Badge>:p.unregistered?<Badge variant="outline">{p.banned?'禁止开通':'未开通'}</Badge>:<StatusBadge domain="account" value={p.active?'active':'inactive'}/ >}{!!p.deleted_at&&!!p.departed_at&&<Badge variant="outline">已离职</Badge>}{p.directory_missing&&<span title={missingExplanation}><Badge className="personnel-warning-badge" variant="outline">{missingIdentity}</Badge></span>}{p.must_change_password&&p.login_method!=='dingtalk'&&<StatusBadge domain="account" value="password"/>}</span>}
