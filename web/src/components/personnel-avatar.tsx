import { Avatar, AvatarFallback, AvatarImage } from '@capability-ui/avatar'
import type { PlatformAccount } from '@/lib/platform-api'
export interface PersonnelAvatarProps { readonly person: Pick<PlatformAccount, 'name' | 'profile'>; readonly className?: string }
export function PersonnelAvatar({ person, className = 'size-8' }: PersonnelAvatarProps) {
  return <Avatar className={className}>
    {person.profile?.avatar && <AvatarImage src={person.profile.avatar} alt="" referrerPolicy="no-referrer" />}
    <AvatarFallback className="bg-primary/10 text-xs text-primary">{person.name.slice(0, 1)}</AvatarFallback>
  </Avatar>
}
