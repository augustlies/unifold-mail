import { t } from '../appI18n'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { SECURITY_CHOICES, type Security, type ServerForm } from './AddAccountModalForm'

/** 样式化原生 `<select>`：与 shadcn `Input` 同高（36px）、同边框、同焦点环。 */
export const selectField =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm text-foreground transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50'

interface ServerFieldsProps {
  kind: 'imap' | 'smtp'; title: string; server: ServerForm; disabled: boolean
  onChange: (next: Partial<ServerForm>) => void
}

/** 高级设置里一组共用布局的 IMAP/SMTP 字段。 */
export function ServerFields({ kind, title, server, disabled, onChange }: ServerFieldsProps) {
  const name = kind.toUpperCase()
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-xs font-medium text-muted-foreground sm:col-span-2">{title}</p>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${kind}-host`}>{t('accounts.serverField.host', { name })}</Label>
        <Input id={`${kind}-host`} value={server.host} disabled={disabled} className="font-mono"
          onChange={(event) => onChange({ host: event.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${kind}-port`}>{t('accounts.serverField.port', { name })}</Label>
        <Input id={`${kind}-port`} inputMode="numeric" value={server.port} disabled={disabled}
          className="tabular-nums" onChange={(event) => onChange({ port: event.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${kind}-security`}>{t('accounts.serverField.security', { name })}</Label>
        <select id={`${kind}-security`} value={server.security} disabled={disabled} className={selectField}
          onChange={(event) => onChange({ security: event.target.value as Security })}>
          {SECURITY_CHOICES.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
        </select>
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${kind}-username`}>{t('accounts.serverField.username', { name })}</Label>
        <Input id={`${kind}-username`} value={server.username} disabled={disabled} className="font-mono"
          onChange={(event) => onChange({ username: event.target.value })} />
      </div>
    </div>
  )
}
