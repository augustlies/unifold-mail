import { type UnifoldClient } from '@unifold/shared'
import { type LucideIcon } from 'lucide-react'
import { t } from '../appI18n'
import { type useNewMailNotifications } from '../hooks/useNewMailNotifications'
import { cn } from '../lib/utils'
import { GlassChrome } from './glass/GlassChrome'
import { LanguageSwitcher } from './LanguageSwitcher'
import { PendingCountBadge } from './PendingApprovals'
import { Button } from './ui/button'
import { Card, CardContent } from './ui/card'

export interface MobileTabItem<T extends string = string> {
  id: T
  labelKey: string
  icon: LucideIcon
}

export interface MobileTabBarProps<T extends string = string> {
  items: ReadonlyArray<MobileTabItem<T>>
  view: T
  onNavigate: (id: T) => void
  pendingCount: number
}

/**
 * 手机端底部主导航栏（<1024px 显示）：4 个等宽标签，56px 触控高，带安全区底边距。
 * 全屏仅此一处固定底栏用轻磨砂白瓷（`.porcelain-glass`：--glass-bg + 16px 模糊 + 釉边）；
 * 信件列表与抽屉内部一律不模糊。`!rounded-none` 抵掉工具类自带的 18px 大圆角，底栏满宽贴边。
 */
export function MobileTabBar<T extends string>({ items, view, onNavigate, pendingCount }: MobileTabBarProps<T>) {
  return (
    <div data-chrome="tabbar" className="porcelain-glass fixed inset-x-0 bottom-0 z-30 !rounded-none pb-[env(safe-area-inset-bottom)] lg:hidden">
      <GlassChrome shape="tabbar" />
      <nav aria-label={t('nav.mainNav')} className="grid grid-cols-4">
        {items.map(({ id, labelKey, icon: Icon }) => {
          const active = view === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex h-14 flex-col items-center justify-center gap-0.5 px-1 transition-colors duration-150 ease-out motion-reduce:transition-none active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                active ? 'text-accent' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="relative inline-flex items-center justify-center">
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0" strokeWidth={active ? 2 : 1.75} />
                {id === 'approvals' && pendingCount > 0 ? (
                  <span className="absolute -right-2.5 -top-1.5">
                    <PendingCountBadge count={pendingCount} />
                  </span>
                ) : null}
              </span>
              <span className={cn('whitespace-nowrap text-[11px] leading-tight', active ? 'font-semibold' : 'font-medium')}>
                {t(labelKey)}
              </span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}

export interface DeviceToolsProps {
  client: UnifoldClient
  notifications: ReturnType<typeof useNewMailNotifications>
  layout: 'header' | 'settings'
}

/**
 * 浏览器/设备相关工具：新邮件通知授权与界面语言切换。
 * 桌面端放顶栏（header）；手机端收进设置页「账户」标签（settings）。
 */
export function DeviceTools({ client, notifications, layout }: DeviceToolsProps) {
  const notificationButton =
    notifications.permission === 'default' ? (
      <Button
        type="button"
        variant={layout === 'settings' ? 'outline' : 'ghost'}
        size={layout === 'settings' ? 'default' : 'sm'}
        className={layout === 'settings' ? 'min-h-10 w-full justify-start' : undefined}
        onClick={() => void notifications.requestPermission()}
      >
        {t('pwa.enableNotifications')}
      </Button>
    ) : null

  if (layout === 'header') {
    return (
      <>
        {notificationButton}
        <LanguageSwitcher client={client} />
      </>
    )
  }

  return (
    <Card className="mb-6">
      <CardContent className="flex flex-col gap-3 py-4">
        {notificationButton}
        {/* 手机端设置页的语言下拉也补到 40px 触控高（只加高度，不改 LanguageSwitcher 自身）。 */}
        <div className="flex min-h-10 items-center empty:hidden [&_select]:min-h-10">
          <LanguageSwitcher client={client} />
        </div>
      </CardContent>
    </Card>
  )
}
