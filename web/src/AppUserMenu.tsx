import { ChevronDown, LogOut, Settings, User } from 'lucide-react'
import { t } from './appI18n'
import { Button } from './components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu'

export type MainView = 'inbox' | 'approvals' | 'accounts' | 'security'

const VALID_VIEWS: ReadonlySet<string> = new Set<MainView>(['inbox', 'approvals', 'accounts', 'security'])

/** 从 URL 查询参数解析初始/当前主视图：支持 `?view=`，并兼容旧链接 `?tab=approvals` 与 `?tab=其他`。 */
export function initialViewFromUrl(search: string = window.location.search): MainView {
  const params = new URLSearchParams(search)
  const wanted = params.get('view')
  if (wanted && VALID_VIEWS.has(wanted)) return wanted as MainView
  const tab = params.get('tab')
  if (tab === 'approvals') return 'approvals'
  if (tab) return 'security'
  return 'inbox'
}

/** 切换主视图时同步地址栏 `?view=`，并清掉不属于该视图的 `tab` / `approval` 参数。 */
export function pushViewUrl(next: MainView, options?: { tab?: string }): void {
  const url = new URL(window.location.href)
  url.searchParams.set('view', next)
  if (next !== 'security') url.searchParams.delete('tab')
  else if (options?.tab) url.searchParams.set('tab', options.tab)
  if (next !== 'approvals') url.searchParams.delete('approval')
  const nextHref = `${url.pathname}${url.search}${url.hash}`
  if (nextHref !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.pushState(null, '', nextHref)
  }
}

export interface UserMenuProps {
  username: string | null
  onOpenSettings: () => void
  onSignOut: () => void
}

/** 页头右侧用户菜单（所有已登录页面可见）：显示用户名、设置入口与退出登录。 */
export function UserMenu({ username, onOpenSettings, onSignOut }: UserMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={t('nav.userMenu')} className="gap-1.5">
          <User className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="max-w-[10rem] truncate">{username || t('nav.userMenu')}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {username ? (
          <>
            <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{username}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={onOpenSettings}>
          <Settings className="mr-2 h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          {t('nav.settings')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut className="mr-2 h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          {t('nav.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
