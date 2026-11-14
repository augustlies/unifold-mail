import { type UnifoldClient } from '@unifold/shared'
import { type LucideIcon } from 'lucide-react'
import { t } from '../appI18n'
import { type useNewMailNotifications } from '../hooks/useNewMailNotifications'
import { cn } from '../lib/utils'
import { InstallAppButton } from './InstallAppButton'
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

/** 手机端底部主导航栏（<1024px 显示）：4 个等宽标签，带安全区底边距。 */
export function MobileTabBar<T extends string>({ items, view, onNavigate, pendingCount }: MobileTabBarProps<T>) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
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
                'flex h-14 flex-col items-center justify-center gap-0.5 px-1 transition-colors active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                active ? 'font-semibold text-accent' : 'text-muted-foreground',
              )}
            >
              <span className="relative inline-flex items-center justify-center">
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                {id === 'approvals' && pendingCount > 0 ? (
                  <span className="absolute -right-2.5 -top-1.5">
                    <PendingCountBadge count={pendingCount} />
                  </span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-[11px] leading-tight">{t(labelKey)}</span>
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
 * 浏览器/设备相关工具：新邮件通知授权、安装到桌面/iPhone 提示、界面语言切换。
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
        <InstallAppButton />
        <LanguageSwitcher client={client} />
      </>
    )
  }

  return (
    <Card className="mb-6">
      <CardContent className="flex flex-col gap-3 py-4">
        {notificationButton}
        {/* InstallAppButton 不可安装时渲染 null，empty:hidden 让空格子不占位 */}
        <div className="flex min-h-10 items-center empty:hidden">
          <InstallAppButton />
        </div>
        <div className="flex min-h-10 items-center empty:hidden">
          <LanguageSwitcher client={client} />
        </div>
      </CardContent>
    </Card>
  )
}
