import { UnifoldApiError, type Account, type PatchAccountRequest, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { ACCOUNT_COLORS, fromServerInput, toServerInput } from './AddAccountModalForm'
import { ServerFields } from './AddAccountModalServerFields'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Switch } from './ui/switch'

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('errors.invalidCredentials')
    return error.message
  }
  return t('errors.network')
}

interface EditFormProps {
  client: UnifoldClient
  account: Account
  onSaved: () => void
  onCancel: () => void
}

/** 账户编辑表单：显示设置、连接参数与可选的新凭据。 */
export function EditAccountForm({ client, account, onSaved, onCancel }: EditFormProps) {
  const [displayName, setDisplayName] = useState(account.display_name)
  const [color, setColor] = useState(account.color)
  const [receiveOnly, setReceiveOnly] = useState(account.receive_only)
  const [syncEnabled, setSyncEnabled] = useState(account.sync_enabled)
  const [imap, setImap] = useState(() => fromServerInput({ host: account.imap_host, port: account.imap_port, security: account.imap_security, username: account.imap_username }, 993, account.email_address))
  const [smtp, setSmtp] = useState(() => fromServerInput({ host: account.smtp_host, port: account.smtp_port, security: account.smtp_security, username: account.smtp_username }, 465, account.email_address))
  const [credential, setCredential] = useState('')
  const [error, setError] = useState<string | null>(null)

  const repairNetwork = account.status === 'network_error'
  const replaceCredential = account.status === 'auth_error' && account.auth_type === 'password'
  const credentialField = (
    <div className="space-y-1.5">
      <Label htmlFor={`credential-${account.id}`}>{t(replaceCredential ? 'accounts.recovery.newCredential' : 'accounts.credential.label')}</Label>
      <Input id={`credential-${account.id}`} type="password" autoComplete="new-password" value={credential}
        aria-describedby={`credential-hint-${account.id}`}
        onChange={(event) => setCredential(event.target.value)} />
      <p id={`credential-hint-${account.id}`} className="text-xs text-muted-foreground">{t(replaceCredential ? 'accounts.recovery.credentialHint' : 'accounts.edit.credentialHint')}</p>
    </div>
  )

  const serverSettings = (
    <details open={repairNetwork || undefined}>
      <summary className="cursor-pointer text-sm font-medium">{t(repairNetwork ? 'accounts.recovery.serverSettings' : 'accounts.wizard.advanced')}</summary>
      <div className="mt-4 space-y-4">
        <ServerFields kind="imap" title={t('accounts.wizard.imapTitle')} server={imap} disabled={false} onChange={(next) => setImap({ ...imap, ...next })} />
        <ServerFields kind="smtp" title={t('accounts.wizard.smtpTitle')} server={smtp} disabled={receiveOnly} onChange={(next) => setSmtp({ ...smtp, ...next })} />
      </div>
    </details>
  )

  const save = useMutation({
    mutationFn: (patch: PatchAccountRequest) => client.updateAccount(account.id, patch),
    onSuccess: () => onSaved(),
    onError: (cause) => setError(describeError(cause)),
  })

  return (
    <form className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (save.isPending) return
        if ([imap, ...(!receiveOnly ? [smtp] : [])].some((server) =>
          !server.host.trim() || !/^\d+$/.test(server.port) || Number(server.port) < 1 || Number(server.port) > 65535)) {
          setError(t('accounts.edit.invalidServer'))
          return
        }
        if ((imap.host.trim() !== account.imap_host || (!receiveOnly && smtp.host.trim() !== account.smtp_host)) && !credential) {
          setError(t('accounts.edit.hostCredentialRequired'))
          return
        }
        setError(null)
        save.mutate({
          display_name: displayName.trim() || account.email_address,
          color, receive_only: receiveOnly, sync_enabled: syncEnabled,
          ...(imap.host !== account.imap_host || Number(imap.port) !== account.imap_port ||
            imap.security !== account.imap_security || imap.username !== account.imap_username
            ? { imap: toServerInput(imap, 993) } : {}),
          ...(!receiveOnly && (smtp.host !== account.smtp_host || Number(smtp.port) !== account.smtp_port ||
            smtp.security !== account.smtp_security || smtp.username !== account.smtp_username)
            ? { smtp: toServerInput(smtp, 465) } : {}),
          ...(credential ? { credential } : {}),
        })
      }}>
      <div className="space-y-4">
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        {repairNetwork ? (
          <>
            <div className="space-y-1.5 text-sm">
              {account.last_error ? <p className="break-words text-destructive">{account.last_error}</p> : null}
              <p className="text-muted-foreground">{t('accounts.recovery.connectionHint')}</p>
            </div>
            {serverSettings}
          </>
        ) : null}
        {replaceCredential ? credentialField : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`name-${account.id}`}>{t('accounts.edit.displayName')}</Label>
            <Input id={`name-${account.id}`} value={displayName}
              onChange={(event) => setDisplayName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-medium leading-none">{t('accounts.edit.colorLabel')}</span>
            <div className="flex flex-wrap gap-2 pt-1.5">
              {ACCOUNT_COLORS.map((item) => (
                <button key={item} type="button" aria-pressed={color === item}
                  aria-label={t('accounts.edit.colorOption', { color: item })}
                  onClick={() => setColor(item)} style={{ backgroundColor: item }}
                  className={`h-6 w-6 rounded-full transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${color === item
                    ? 'ring-2 ring-foreground ring-offset-2 ring-offset-muted' : ''}`} />
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-6 text-sm">
          <div className="flex items-center gap-2">
            <Switch id={`receive-only-${account.id}`} checked={receiveOnly} onCheckedChange={setReceiveOnly} />
            <Label htmlFor={`receive-only-${account.id}`} className="font-normal">{t('accounts.edit.receiveOnly')}</Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id={`sync-enabled-${account.id}`} checked={syncEnabled} onCheckedChange={setSyncEnabled} />
            <Label htmlFor={`sync-enabled-${account.id}`} className="font-normal">{t('accounts.edit.syncEnabled')}</Label>
          </div>
        </div>
        {!repairNetwork ? serverSettings : null}
        {account.auth_type === 'password' && !replaceCredential ? credentialField : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>{t('accounts.edit.cancel')}</Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
            {save.isPending ? t('accounts.edit.saving') : t(repairNetwork ? 'accounts.recovery.saveAndRetry' : 'accounts.edit.save')}
          </Button>
        </div>
      </div>
    </form>
  )
}
