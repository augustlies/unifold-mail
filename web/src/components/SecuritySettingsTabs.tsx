import type { UnifoldClient } from '@unifold/shared'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { t } from '../appI18n'
import { AgentTokensPage } from '../pages/AgentTokensPage'
import { ApprovalsPage } from '../pages/ApprovalsPage'
import { AuditLogsPage } from '../pages/AuditLogsPage'
import { BackupRestorePage } from '../pages/BackupRestorePage'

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
 * 标签切换支持键盘左右/Home/End，并同步到 URL query。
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

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const index = SECURITY_TABS.findIndex((tab) => tab.id === active)
    const last = SECURITY_TABS.length - 1
    let next = index
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    else return
    event.preventDefault()
    const target = SECURITY_TABS[next]
    if (!target) return
    select(target.id)
    document.getElementById(`security-tab-${target.id}`)?.focus()
  }

  const panel = (id: SecurityTabId, content: ReactNode) => (
    <div
      key={id}
      role="tabpanel"
      id={`security-panel-${id}`}
      aria-labelledby={`security-tab-${id}`}
      data-testid={`security-panel-${id}`}
      hidden={active !== id}
    >
      {content}
    </div>
  )

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={t('securityTabs.label')}
        onKeyDown={onKeyDown}
        className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
      >
        {SECURITY_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`security-tab-${tab.id}`}
            aria-selected={active === tab.id}
            aria-controls={`security-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => select(tab.id)}
            className={
              active === tab.id
                ? 'rounded-lg bg-indigo-50 px-4 py-2 text-sm font-medium text-indigo-700'
                : 'rounded-lg px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50'
            }
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {panel('totp', totpPanel)}
      {visited.has('tokens') ? panel('tokens', <AgentTokensPage client={client} />) : null}
      {visited.has('approvals') ? panel('approvals', <ApprovalsPage client={client} />) : null}
      {visited.has('audit') ? panel('audit', <AuditLogsPage client={client} />) : null}
      {visited.has('backup') ? panel('backup', <BackupRestorePage client={client} />) : null}
    </div>
  )
}
