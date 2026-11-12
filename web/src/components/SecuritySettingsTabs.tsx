import type { UnifoldClient } from '@unifold/shared'
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../appI18n'
import { AgentTokensPage } from '../pages/AgentTokensPage'
import { ApprovalsPage } from '../pages/ApprovalsPage'
import { AuditLogsPage } from '../pages/AuditLogsPage'
import { BackupRestorePage } from '../pages/BackupRestorePage'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'

/** 安全中心子导航的五个面板；`totp` 面板由宿主页面通过 `totpPanel` 注入。 */
export type SecurityTabId = 'totp' | 'tokens' | 'approvals' | 'audit' | 'backup'

/** 五个标签：`labelKey` 指向共享词典 `securityTabs.*`，渲染时取词。 */
export const SECURITY_TABS: ReadonlyArray<{ id: SecurityTabId; labelKey: string }> = [
  { id: 'totp', labelKey: 'securityTabs.totp' },
  { id: 'tokens', labelKey: 'securityTabs.tokens' },
  { id: 'approvals', labelKey: 'securityTabs.approvals' },
  { id: 'audit', labelKey: 'securityTabs.audit' },
  { id: 'backup', labelKey: 'securityTabs.backup' },
]

/** 当前标签写在 URL query 的 `tab` 参数上，支持直达与刷新保持。 */
export const SECURITY_TAB_QUERY_KEY = 'tab'

export const DEFAULT_SECURITY_TAB: SecurityTabId = 'totp'

function isSecurityTabId(value: string | null): value is SecurityTabId {
  return SECURITY_TABS.some((tab) => tab.id === value)
}

/** 读 URL 上的标签；非法或缺失时回退到默认标签。 */
export function readSecurityTab(search: string): SecurityTabId {
  const value = new URLSearchParams(search).get(SECURITY_TAB_QUERY_KEY)
  return isSecurityTabId(value) ? value : DEFAULT_SECURITY_TAB
}

/** 把标签写回 URL（replaceState，不新增历史记录），保留其它 query 参数。 */
export function writeSecurityTab(tab: SecurityTabId): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.searchParams.set(SECURITY_TAB_QUERY_KEY, tab)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/** 从页面任意位置切到安全中心某标签：写 URL 后派发 popstate，已挂载的标签页跟随并挂载该面板。 */
export function openSecurityTab(tab: SecurityTabId): void {
  if (typeof window === 'undefined') return
  writeSecurityTab(tab)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export interface SecuritySettingsTabsProps {
  client: UnifoldClient
  /** 既有的 TOTP 区块，由 SecuritySettingsPage 注入，避免复制粘贴实现。 */
  totpPanel: ReactNode
}

/**
 * 安全中心子导航容器：五个面板惰性渲染（切到才挂载，避免一次性发起多组请求），
 * 标签切换支持键盘方向键/Home/End，并同步到 URL query。外观照 settings-desktop：
 * 左侧 200px 竖排标签（选中 `bg-selected` + 加粗），小屏折成横排。
 */
export function SecuritySettingsTabs({ client, totpPanel }: SecuritySettingsTabsProps) {
  const [active, setActive] = useState<SecurityTabId>(() =>
    readSecurityTab(typeof window === 'undefined' ? '' : window.location.search),
  )
  /** 已访问过的面板：惰性挂载后保留，切回来不重新请求。 */
  const [visited, setVisited] = useState<ReadonlySet<SecurityTabId>>(() => new Set([active]))

  const select = useCallback((tab: SecurityTabId) => {
    setActive(tab)
    setVisited((prev) => (prev.has(tab) ? prev : new Set([...prev, tab])))
    writeSecurityTab(tab)
  }, [])

  // 浏览器前进/后退或外部改 query 时跟随。
  useEffect(() => {
    const onPopState = () => {
      const tab = readSecurityTab(window.location.search)
      setActive(tab)
      setVisited((prev) => (prev.has(tab) ? prev : new Set([...prev, tab])))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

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
      <TabsList
        aria-label={t('securityTabs.label')}
        className="h-auto flex-row flex-wrap items-stretch justify-start gap-0.5 bg-transparent p-0 pt-1 md:flex-col md:self-start"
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
            className="h-8 justify-start px-2 text-[13px] font-normal text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground data-[state=active]:bg-selected data-[state=active]:font-bold data-[state=active]:text-foreground"
          >
            {t(tab.labelKey)}
          </TabsTrigger>
        ))}
      </TabsList>

      <div className="min-w-0">
        {panel('totp', totpPanel)}
        {visited.has('tokens') ? panel('tokens', <AgentTokensPage client={client} />) : null}
        {visited.has('approvals') ? panel('approvals', <ApprovalsPage client={client} />) : null}
        {visited.has('audit') ? panel('audit', <AuditLogsPage client={client} />) : null}
        {visited.has('backup') ? panel('backup', <BackupRestorePage client={client} />) : null}
      </div>
    </Tabs>
  )
}
