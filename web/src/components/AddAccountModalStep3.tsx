import type { ProbeResult } from '@unifold/shared'
import { Loader2 } from 'lucide-react'
import { t, useLocale } from '../appI18n'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'

interface Step3Props {
  credential: string
  onCredentialChange: (value: string) => void
  probe: ProbeResult | null
  busy: 'discover' | 'test' | 'save' | null
  goBack: () => void
  onTest: () => void
  onSave: () => void
}

/** 向导第三步：填写授权码、测试连接并加密保存。测试不是保存的前提：有授权码就能保存，测试失败只给诊断提示。 */
export function AddAccountModalStep3({ credential, onCredentialChange, probe, busy, goBack, onTest, onSave }: Step3Props) {
  const locale = useLocale()
  const smtpState = probe?.smtp_ok === null || probe?.smtp_ok === undefined
    ? t('accounts.probe.smtpUntested')
    : probe.smtp_ok ? t('accounts.probe.smtpOk') : t('accounts.probe.smtpFailed')
  const diagnosis = probe?.diagnosis
    ? (locale === 'en-US' ? probe.diagnosis.message_en || probe.diagnosis.message_zh : probe.diagnosis.message_zh)
    : ''

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="account-credential">{t('accounts.credential.label')}</Label>
        <Input id="account-credential" type="password" autoComplete="new-password"
          value={credential} className="font-mono" placeholder={t('accounts.credential.placeholder')}
          onChange={(event) => onCredentialChange(event.target.value)} />
        <p className="text-xs text-muted-foreground">{t('accounts.credential.hint')}</p>
      </div>

      {probe ? (
        <Alert role="status" className={probe.ok
          ? 'border-success/40 bg-success-soft text-success'
          : 'border-destructive/40 bg-destructive-soft text-destructive'}>
          <p className="font-medium">{probe.ok ? t('accounts.probe.ok') : t('accounts.probe.failed')}</p>
          <p className="mt-1 text-xs">
            {t('accounts.probe.summary', {
              imap: probe.imap_ok ? t('accounts.probe.imapOk') : t('accounts.probe.imapFailed'),
              smtp: smtpState,
            })}
            {probe.send_imap_id ? t('accounts.probe.imapIdSent') : ''}
          </p>
          {diagnosis ? <p className="mt-1 text-xs">{diagnosis}</p>
            : probe.detail ? <p className="mt-1 text-xs">{probe.detail}</p> : null}
        </Alert>
      ) : null}

      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="outline" onClick={goBack}>{t('accounts.wizard.back')}</Button>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={busy !== null || !credential} onClick={onTest}>
            {busy === 'test' ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
            {busy === 'test' ? t('accounts.probe.testing') : t('accounts.probe.test')}
          </Button>
          <Button type="button" disabled={busy !== null || !credential} onClick={onSave}>
            {busy === 'save' ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
            {busy === 'save' ? t('accounts.probe.saving') : t('accounts.probe.save')}
          </Button>
        </div>
      </div>
    </div>
  )
}
