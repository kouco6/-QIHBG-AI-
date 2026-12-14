import { PersonnelAvatar } from './personnel-avatar'
import { Button } from "@/components/ui/button"
import type { PlatformAccount } from "@/lib/platform-api"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export interface UserMenuProps { readonly compact?: boolean; readonly account: PlatformAccount | null }
export function UserMenu({ compact = false, account }: UserMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {compact ? (
          <Button variant="ghost" className="h-12 w-full justify-start gap-2 px-2">
            <PersonnelAvatar person={account || {name:'企'}} />
            <span className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate font-medium">{account?.name || '平台账号'}</span>
              <span className="truncate text-xs text-sidebar-foreground/80">{account?.profile?.title || account?.login}</span>
            </span>
          </Button>
        ) : (
          <Button variant="ghost" size="icon" className="rounded-full" aria-label="打开用户菜单">
            <PersonnelAvatar person={account || {name:'企'}} />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>
          <span className="block">{account?.name}</span>
          <span className="block text-xs font-normal text-muted-foreground">{account?.login} · {account?.role === 'admin' ? '管理员' : '普通用户'}</span>
          {account?.profile?.title && <span className="mt-2 block text-xs font-normal text-muted-foreground">{account.profile.title}</span>}
          {!!account?.profile?.departments?.length && <span className="mt-1 block whitespace-normal text-xs font-normal text-muted-foreground">{account.profile.departments.map(d => (d.path || d.name) + (d.incomplete ? '（路径不完整）' : '')).join('；')}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => window.dispatchEvent(new Event('platform-open-source-request'))}>关于与开源</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => window.dispatchEvent(new Event('platform-logout-request'))}>退出</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
