import type { ProbeResult } from '@unifold/shared'
import { t, useLocale } from '../appI18n'
import { input, primary, secondary } from './AddAccountModalServerFields'

interface Step3Props {
  credential: string
  onCredentialChange: (value: string) => void
  probe: ProbeResult | null
  busy: 'discover' | 'test' | 'save' | null
  goBack: () => void
  onTest: () => void
  onSave: () => void
}

/** 向导第三步：填写授权码、测试连接并加密保存。 */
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
      <div>
        <label className="block text-sm font-medium text-slate-700" htmlFor="account-credential">
          {t('accounts.credential.label')}
        </label>
        <input id="account-credential" type="password" autoComplete="new-password"
          value={credential} className={input} placeholder={t('accounts.credential.placeholder')}
          onChange={(event) => onCredentialChange(event.target.value)} />
        <p className="mt-2 text-xs text-slate-500">{t('accounts.credential.hint')}</p>
      </div>

      {probe ? (
        <div role="status" className={probe.ok
          ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800'
          : 'rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700'}>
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
        </div>
      ) : null}

      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className={secondary} onClick={goBack}>{t('accounts.wizard.back')}</button>
        <div className="flex gap-2">
          <button type="button" className={secondary} disabled={busy !== null || !credential}
            onClick={onTest}>{busy === 'test' ? t('accounts.probe.testing') : t('accounts.probe.test')}</button>
          <button type="button" className={primary} disabled={busy !== null || !probe?.ok}
            onClick={onSave}>{busy === 'save' ? t('accounts.probe.saving') : t('accounts.probe.save')}</button>
        </div>
      </div>
    </div>
  )
}
