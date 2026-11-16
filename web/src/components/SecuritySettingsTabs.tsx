import type { UnifoldClient } from '@unifold/shared'
import { motion } from 'motion/react'
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../appI18n'
import { usePorcelainMotion } from '../lib/motion'
import { AgentTokensPage } from '../pages/AgentTokensPage'
import { ApprovalsPage } from '../pages/ApprovalsPage'
import { AuditLogsPage } from '../pages/AuditLogsPage'
import { BackupRestorePage } from '../pages/BackupRestorePage'
import { AISettingsPanel } from './AISettingsPanel'
import { SenderRulesPanel } from './SenderRulesPanel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'

/** 设置页子导航的四个面板；`account` 与 `security` 的账户/TOTP 区块由宿主页面注入。 */
export type SecurityTabId = 'account' | 'security' | 'ai' | 'backup'
export type LegacySecurityTabId = 'totp' | 'tokens' | 'approvals' | 'audit'

/** 四个标签：`labelKey` 指向共享词典 `securityTabs.*`，渲染时取词。 */
export const SECURITY_TABS: ReadonlyArray<{ id: SecurityTabId; labelKey: string; introKey: string }> = [
  { id: 'account', labelKey: 'securityTabs.account', introKey: 'securityTabs.accountIntro' },
  { id: 'security', labelKey: 'securityTabs.security', introKey: 'securityTabs.securityIntro' },
  { id: 'ai', labelKey: 'securityTabs.ai', introKey: 'securityTabs.aiIntro' },
  { id: 'backup', labelKey: 'securityTabs.backup', introKey: 'securityTabs.backupIntro' },
]

/** 当前标签写在 URL query 的 `tab` 参数上，支持直达与刷新保持。 */
export const SECURITY_TAB_QUERY_KEY = 'tab'

export const DEFAULT_SECURITY_TAB: SecurityTabId = 'account'

const LEGACY_TAB_MAP: Record<LegacySecurityTabId, SecurityTabId> = {
  totp: 'security',
  audit: 'security',
  tokens: 'ai',
  approvals: 'ai',
}

function isSecurityTabId(value: string | null): value is SecurityTabId {
  return SECURITY_TABS.some((tab) => tab.id === value)
}

/** 将新旧标签 id 统一映射到四个新标签之一。 */
export function normalizeSecurityTab(value: string | null): SecurityTabId {
  if (isSecurityTabId(value)) return value
  if (value && value in LEGACY_TAB_MAP) return LEGACY_TAB_MAP[value as LegacySecurityTabId]
  return DEFAULT_SECURITY_TAB
}

/** 读 URL 上的标签；兼容旧值，非法或缺失时回退到默认标签。 */
export function readSecurityTab(search: string): SecurityTabId {
  return normalizeSecurityTab(new URLSearchParams(search).get(SECURITY_TAB_QUERY_KEY))
}

/** 把标签写回 URL（replaceState，不新增历史记录），保留其它 query 参数。 */
export function writeSecurityTab(tab: SecurityTabId): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.searchParams.set(SECURITY_TAB_QUERY_KEY, tab)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/** 从页面任意位置切到设置页某标签：接受新旧 id，写 URL 后派发 popstate。 */
export function openSecurityTab(tab: SecurityTabId | LegacySecurityTabId): void {
  if (typeof window === 'undefined') return
  writeSecurityTab(normalizeSecurityTab(tab))
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export interface SecuritySettingsTabsProps {
  client: UnifoldClient
  /** 账户面板（改用户名、改密码、主题、退出登录），由 SecuritySettingsPage 注入。 */
  accountPanel?: ReactNode
  /** 既有的 TOTP 与会话管理区块，由 SecuritySettingsPage 注入。 */
  totpPanel: ReactNode
  /** 标签切换时通知宿主页面更新副标题。 */
  onTabChange?: (tab: SecurityTabId) => void
}

/**
 * 安全中心子导航容器：五个面板惰性渲染（切到才挂载，避免一次性发起多组请求），
 * 标签切换支持键盘方向键/Home/End，并同步到 URL query。外观照 settings-desktop：
 * 左侧 200px 竖排标签（选中 `bg-selected` + 加粗），小屏折成横排。
 */
export function SecuritySettingsTabs({
  client,
  accountPanel,
  totpPanel,
  onTabChange,
}: SecuritySettingsTabsProps) {
  const { tabPill } = usePorcelainMotion()
  const [active, setActive] = useState<SecurityTabId>(() =>
    readSecurityTab(typeof window === 'undefined' ? '' : window.location.search),
  )
  /** 已访问过的面板：惰性挂载后保留，切回来不重新请求。 */
  const [visited, setVisited] = useState<ReadonlySet<SecurityTabId>>(() => new Set([active]))

  const select = useCallback(
    (tab: SecurityTabId) => {
      setActive(tab)
      setVisited((prev) => (prev.has(tab) ? prev : new Set([...prev, tab])))
      writeSecurityTab(tab)
      onTabChange?.(tab)
    },
    [onTabChange],
  )

  // 浏览器前进/后退或外部改 query 时跟随。
  useEffect(() => {
    const onPopState = () => {
      const tab = readSecurityTab(window.location.search)
      setActive(tab)
      setVisited((prev) => (prev.has(tab) ? prev : new Set([...prev, tab])))
      onTabChange?.(tab)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [onTabChange])

  // 方向键自己处理并 preventDefault，跳过 Radix 的 roving focus（它异步移焦点），保持同步切换。
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = SECURITY_TABS.findIndex((tab) => tab.id === active)
    const last = SECURITY_TABS.length - 1
    let next = index
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    else return
    event.preventDefault()
    const target = SECURITY_TABS[next]
    if (!target) return
    select(target.id)
    document.getElementById(`security-tab-${target.id}`)?.focus()
  }

  // forceMount + 显式 hidden：已访问的面板切走后保留在 DOM 里只隐藏，不重新请求。
  const panel = (id: SecurityTabId, content: ReactNode) => (
    <TabsContent
      key={id}
      value={id}
      forceMount
      id={`security-panel-${id}`}
      aria-labelledby={`security-tab-${id}`}
      data-testid={`security-panel-${id}`}
      hidden={active !== id}
      className="mt-0 min-w-0"
    >
      {content}
    </TabsContent>
  )

  return (
    <Tabs
      value={active}
      onValueChange={(value) => {
        if (isSecurityTabId(value)) select(value)
      }}
      orientation="vertical"
      className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8"
    >
      {/* 内凹暖釉槽 + 凸起白瓷激活块：手机端保持横向不换行滚动，桌面端折成竖排槽。 */}
      <TabsList
        aria-label={t('securityTabs.label')}
        className="h-auto max-w-full flex-row flex-nowrap items-stretch justify-start gap-1 overflow-x-auto rounded-lg bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)] md:flex-col md:self-start md:overflow-visible"
      >
        {SECURITY_TABS.map((tab) => (
          <TabsTrigger
            key={tab.id}
            value={tab.id}
            id={`security-tab-${tab.id}`}
            aria-controls={`security-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => select(tab.id)}
            onKeyDown={onKeyDown}
            className="relative h-8 shrink-0 justify-start whitespace-nowrap rounded-md px-2.5 text-[13px] font-normal text-muted-foreground transition-colors duration-150 ease-out hover:bg-transparent hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-none"
          >
            {active === tab.id ? (
              <motion.span
                layoutId="security-tab-pill"
                aria-hidden="true"
                transition={tabPill}
                className="absolute inset-0 rounded-md bg-porcelain-raised shadow-porcelain-btn"
              />
            ) : null}
            <span className="relative z-10">{t(tab.labelKey)}</span>
          </TabsTrigger>
        ))}
      </TabsList>

      <div className="min-w-0">
        {panel('account', accountPanel ?? null)}
        {visited.has('security')
          ? panel(
              'security',
              <div className="space-y-8">
                {totpPanel}
                <AuditLogsPage client={client} />
              </div>,
            )
          : null}
        {visited.has('ai')
          ? panel(
              'ai',
              <div className="space-y-8">
                <AISettingsPanel client={client} />
                <SenderRulesPanel client={client} />
                <AgentTokensPage client={client} />
                <ApprovalsPage client={client} />
              </div>,
            )
          : null}
        {visited.has('backup') ? panel('backup', <BackupRestorePage client={client} />) : null}
      </div>
    </Tabs>
  )
}
