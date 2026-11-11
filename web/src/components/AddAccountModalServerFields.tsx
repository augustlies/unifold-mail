import { t } from '../appI18n'
import { SECURITY_CHOICES, type Security, type ServerForm } from './AddAccountModalForm'

export const input =
  'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100 disabled:text-slate-400'
export const label = 'block text-xs font-medium text-slate-600'
export const primary = 'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
export const secondary = 'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'

interface ServerFieldsProps {
  kind: 'imap' | 'smtp'; title: string; server: ServerForm; disabled: boolean
  onChange: (next: Partial<ServerForm>) => void
}

/** 高级设置里一组共用布局的 IMAP/SMTP 字段。 */
export function ServerFields({ kind, title, server, disabled, onChange }: ServerFieldsProps) {
  const name = kind.toUpperCase()
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-span-2">{title}</p>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={`${kind}-host`}>{t('accounts.serverField.host', { name })}</label>
        <input id={`${kind}-host`} value={server.host} disabled={disabled} className={input}
          onChange={(event) => onChange({ host: event.target.value })} />
      </div>
      <div>
        <label className={label} htmlFor={`${kind}-port`}>{t('accounts.serverField.port', { name })}</label>
        <input id={`${kind}-port`} inputMode="numeric" value={server.port} disabled={disabled}
          className={input} onChange={(event) => onChange({ port: event.target.value })} />
      </div>
      <div>
        <label className={label} htmlFor={`${kind}-security`}>{t('accounts.serverField.security', { name })}</label>
        <select id={`${kind}-security`} value={server.security} disabled={disabled} className={input}
          onChange={(event) => onChange({ security: event.target.value as Security })}>
          {SECURITY_CHOICES.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={`${kind}-username`}>{t('accounts.serverField.username', { name })}</label>
        <input id={`${kind}-username`} value={server.username} disabled={disabled}
          className={input} onChange={(event) => onChange({ username: event.target.value })} />
      </div>
    </div>
  )
}
