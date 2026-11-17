import type { UnifoldClient } from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { pushViewUrl } from '../App'
import { t } from '../appI18n'
import { AddAccountModal } from '../components/AddAccountModal'
import { LanguageSwitcher } from '../components/LanguageSwitcher'
import {
  readSecurityTab,
  writeSecurityTab,
  type SettingsGroupId,
  type SettingsRowId,
} from '../components/SecuritySettingsTabs'
import { SettingsDialogBody } from '../components/settings/SettingsDialogBody'
import { SettingsGroup, SettingsRow } from '../components/settings/SettingsList'
import { SettingsRowDialog } from '../components/settings/SettingsRowDialog'
import { useSettingsRowValues } from '../components/settings/SettingsRowValue'
import {
  matchSettingsRows,
  rowsInGroup,
  SETTINGS_GROUPS,
  settingsRow,
  type SettingsRowDef,
} from '../components/settings/settingsCatalog'
import { SkinPicker } from '../components/SkinPicker'
import { ThemePicker } from '../components/ThemePicker'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import type { NewMailNotifications } from '../hooks/useNewMailNotifications'

export interface SecuritySettingsPageProps {
  client: UnifoldClient
  username: string | null
  onSignOut: () => Promise<void>
  /** 新邮件通知授权状态与请求函数（App 的 `useNewMailNotifications`）；不传则不显示该行。 */
  notifications?: NewMailNotifications
}

const HIGHLIGHT_MS = 2400

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function rowElement(id: SettingsRowId): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-settings-row="${id}"] button`)
}

/**
 * 设置页（ST-01）：一页滚到底的分组紧凑列表。每行「名字 · 当前值 · 修改」，点开小对话框里放原有表单；
 * 皮肤、亮暗、语言是行内控件。顶部搜索同时匹配中英文；`?tab=` 深链接滚到分组并打开对应行。
 */
export function SecuritySettingsPage({ client, username, onSignOut, notifications }: SecuritySettingsPageProps) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [openRow, setOpenRow] = useState<SettingsRowId | null>(null)
  const [highlight, setHighlight] = useState<SettingsGroupId | null>(null)
  const [adding, setAdding] = useState(false)
  const values = useSettingsRowValues(client, username, notifications?.permission)
  const hits = useMemo(() => matchSettingsRows(query), [query])

  // 进入页面与 popstate（openSecurityTab）时按 `?tab=` 定位：滚到分组、短暂高亮，对话框行直接打开。
  useEffect(() => {
    let timer: number | undefined
    const apply = () => {
      const target = readSecurityTab(window.location.search)
      if (!target) return
      setQuery('')
      setHighlight(target.group)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setHighlight(null), HIGHLIGHT_MS)
      const row = target.row ? settingsRow(target.row) : null
      setOpenRow(row?.kind === 'dialog' ? row.id : null)
      window.requestAnimationFrame(() => {
        document
          .getElementById(`settings-group-${target.group}`)
          ?.scrollIntoView?.({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      })
    }
    apply()
    window.addEventListener('popstate', apply)
    return () => {
      window.removeEventListener('popstate', apply)
      window.clearTimeout(timer)
    }
  }, [])

  const openDialog = (id: SettingsRowId) => {
    setOpenRow(id)
    writeSecurityTab(id)
  }

  const closeDialog = (id: SettingsRowId) => {
    setOpenRow(null)
    writeSecurityTab(settingsRow(id).group)
  }

  const goToAccounts = () => {
    pushViewUrl('accounts')
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  const actionFor = (row: SettingsRowDef): (() => void) | undefined => {
    if (row.kind === 'dialog') return () => openDialog(row.id)
    if (row.id === 'mailboxes') return goToAccounts
    if (row.id === 'addMailbox') return () => setAdding(true)
    if (row.id === 'signOut') return () => void onSignOut()
    if (row.id === 'notifications' && notifications?.permission === 'default') {
      return () => void notifications.requestPermission()
    }
    return undefined
  }

  const controlFor = (id: SettingsRowId) => {
    const labelledBy = `settings-row-${id}-label`
    if (id === 'skin') return <SkinPicker compact labelledBy={labelledBy} />
    if (id === 'theme') return <ThemePicker compact labelledBy={labelledBy} />
    if (id === 'language') return <LanguageSwitcher client={client} id="settings-language" hideLabel />
    return undefined
  }

  const visibleGroups = SETTINGS_GROUPS.map((group) => ({
    group,
    rows: rowsInGroup(group).filter((row) => hits.has(row.id) && (row.id !== 'notifications' || notifications)),
  })).filter((entry) => entry.rows.length > 0)

  const dialogRow = openRow ? settingsRow(openRow) : null

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-serif text-xl font-bold leading-tight tracking-[.01em] text-foreground">
        {t('settingsList.title')}
      </h1>

      <div role="search" className="relative">
        <Search
          aria-hidden="true"
          strokeWidth={1.75}
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
        />
        <Input
          type="search"
          aria-label={t('settingsList.searchLabel')}
          placeholder={t('settingsList.searchPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              setQuery('')
            }
          }}
          className="h-10 pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('settingsList.clearSearch')}
            onClick={() => setQuery('')}
            className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2 text-faint hover:text-foreground"
          >
            <X aria-hidden="true" strokeWidth={1.75} />
          </Button>
        ) : null}
      </div>

      {visibleGroups.length === 0 ? (
        <div role="status" className="px-1 py-10 text-center">
          <p className="text-sm font-medium text-foreground">{t('settingsList.noResults', { query: query.trim() })}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{t('settingsList.noResultsHint')}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map(({ group, rows }) => (
            <SettingsGroup key={group} id={group} title={t(`settingsList.groups.${group}`)} highlighted={highlight === group}>
              {rows.map((row) => {
                const onActivate = actionFor(row)
                return (
                  <SettingsRow
                    key={row.id}
                    id={row.id}
                    label={t(`settingsList.rows.${row.id}`)}
                    value={values[row.id]}
                    monoValue={row.id === 'username'}
                    control={controlFor(row.id)}
                    onActivate={onActivate}
                    actionLabel={onActivate && row.action ? t(`settingsList.actions.${row.action}`) : undefined}
                    danger={row.id === 'signOut'}
                  />
                )
              })}
            </SettingsGroup>
          ))}
        </div>
      )}

      {dialogRow ? (
        <SettingsRowDialog
          open
          onOpenChange={(open) => {
            if (!open) closeDialog(dialogRow.id)
          }}
          title={t(`settingsList.rows.${dialogRow.id}`)}
          hint={dialogRow.hintKey ? t(dialogRow.hintKey) : undefined}
          size={dialogRow.size}
          returnFocusTo={() => rowElement(dialogRow.id)}
        >
          <SettingsDialogBody row={dialogRow.id} client={client} username={username} />
        </SettingsRowDialog>
      ) : null}

      {adding ? (
        <AddAccountModal
          client={client}
          open
          onClose={() => setAdding(false)}
          onCreated={() => {
            setAdding(false)
            void queryClient.invalidateQueries({ queryKey: ['accounts'] })
          }}
        />
      ) : null}
    </section>
  )
}
