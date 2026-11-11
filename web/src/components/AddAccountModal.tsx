import type { Account, CreateAccountRequest, DiscoveryConfig, ProbeResult, UnifoldClient } from '@unifold/shared'
import { useState, type FormEvent } from 'react'
import { t, useLocale } from '../appI18n'
import {
  ACCOUNT_COLORS, SYNC_CHOICES, blankServer, describeError,
  fromServerInput, toServerInput, type ServerForm, type WizardForm,
} from './AddAccountModalForm'
import { ServerFields, input, label, primary, secondary } from './AddAccountModalServerFields'
import { AddAccountModalStep3 } from './AddAccountModalStep3'

export { ACCOUNT_COLORS } from './AddAccountModalForm'

const STEP_KEYS = ['accounts.wizard.stepEmail', 'accounts.wizard.stepServer', 'accounts.wizard.stepTest']

/** 授权码指南按界面语言取词：英文缺失时回退中文。 */
function guideText(guide: DiscoveryConfig['guide'], locale: string): { title: string; steps: string[] } {
  const english = locale === 'en-US'
  const title = (english ? guide.title_en : '') || guide.title_zh
  const steps = (english ? guide.steps_en : []) ?? []
  return { title, steps: steps.length > 0 ? steps : guide.steps_zh }
}

export interface AddAccountModalProps {
  client: UnifoldClient; open: boolean; onClose: () => void; onCreated?: (account: Account) => void
}

/**
 * 三步式「智能添加邮箱」向导：自动发现 → 校对服务器与高级选项 → 测试连接并加密保存。
 * 所有网络调用都由注入的 UnifoldClient 完成，组件测试可替换为假客户端。
 */
export function AddAccountModal({ client, open, onClose, onCreated }: AddAccountModalProps) {
  const locale = useLocale()
  const [step, setStep] = useState(1)
  const [email, setEmail] = useState('')
  const [discovery, setDiscovery] = useState<DiscoveryConfig | null>(null)
  const [busy, setBusy] = useState<'discover' | 'test' | 'save' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [probe, setProbe] = useState<ProbeResult | null>(null)
  const [form, setForm] = useState<WizardForm>({
    displayName: '', color: ACCOUNT_COLORS[0] ?? '#3B82F6', imap: blankServer(993),
    smtp: blankServer(465), sendImapId: false, receiveOnly: false, syncDays: 30, credential: '',
  })

  if (!open) return null

  const patch = (next: Partial<WizardForm>) => setForm((current) => ({ ...current, ...next }))
  function patchServer(kind: 'imap' | 'smtp', next: Partial<ServerForm>) {
    setForm((current) => {
      const server = { ...current[kind], ...next }
      return kind === 'imap' ? { ...current, imap: server } : { ...current, smtp: server }
    })
  }

  function request(): CreateAccountRequest {
    return {
      email_address: email.trim(), provider_code: discovery?.provider_code, credential: form.credential,
      imap: toServerInput(form.imap, 993),
      smtp: form.receiveOnly ? undefined : toServerInput(form.smtp, 465),
      send_imap_id: form.sendImapId, receive_only: form.receiveOnly,
    }
  }

  async function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy('discover')
    setError(null)
    try {
      const config = await client.autodiscover(email.trim())
      setDiscovery(config)
      setForm((current) => ({
        ...current, displayName: config.email_address, sendImapId: config.send_imap_id,
        imap: fromServerInput(config.imap, 993, config.email_address),
        smtp: fromServerInput(config.smtp, 465, config.email_address),
      }))
      setStep(2)
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setBusy(null)
    }
  }

  async function test() {
    if (!form.credential) return setError(t('accounts.credential.missing'))
    setBusy('test')
    setError(null)
    setProbe(null)
    try {
      setProbe(await client.testConnection(request()))
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    setBusy('save')
    setError(null)
    try {
      const account = await client.createAccount({
        ...request(), display_name: form.displayName.trim() || email.trim(),
        color: form.color, sync_days: form.syncDays,
      })
      onCreated?.(account)
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setBusy(null)
    }
  }

  const goBack = () => { setError(null); setProbe(null); setStep(step === 3 ? 2 : 1) }
  const smtpText = form.receiveOnly
    ? t('accounts.wizard.smtpDisabled')
    : `${form.smtp.host}:${form.smtp.port}`
  const guide = discovery ? guideText(discovery.guide, locale) : null

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="add-account-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl">
        <header className="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 id="add-account-title" className="text-lg font-semibold text-slate-900">
              {t('accounts.wizard.title')}
            </h2>
            <ol className="mt-2 flex flex-wrap items-center gap-2 text-xs" aria-label={t('accounts.wizard.stepsLabel')}>
              {STEP_KEYS.map((key, index) => (
                <li key={key} className={index + 1 === step
                  ? 'rounded-full bg-indigo-600 px-2.5 py-1 font-medium text-white'
                  : 'rounded-full bg-slate-100 px-2.5 py-1 text-slate-500'}>{index + 1}. {t(key)}</li>
              ))}
            </ol>
          </div>
          <button type="button" aria-label={t('accounts.wizard.close')} onClick={onClose}
            className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 transition hover:bg-slate-100 hover:text-slate-600">×</button>
        </header>

        <div className="space-y-4 px-5 py-5">
          {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

          {step === 1 ? (
            <form onSubmit={discover} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="account-email">
                  {t('accounts.wizard.emailLabel')}
                </label>
                <input id="account-email" type="email" required autoFocus value={email} className={input}
                  placeholder={t('accounts.wizard.emailPlaceholder')}
                  onChange={(event) => setEmail(event.target.value)} />
                <p className="mt-2 text-xs text-slate-500">{t('accounts.wizard.emailHint')}</p>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" className={secondary} onClick={onClose}>{t('accounts.wizard.cancel')}</button>
                <button type="submit" className={primary} disabled={busy === 'discover'}>
                  {busy === 'discover' ? t('accounts.wizard.discovering') : t('accounts.wizard.next')}
                </button>
              </div>
            </form>
          ) : null}

          {step === 2 && discovery ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
                <p className="text-sm font-semibold text-slate-900">{discovery.email_address}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {t('accounts.wizard.source', { source: t(`accounts.source.${discovery.source}`) })}
                  {discovery.send_imap_id ? t('accounts.wizard.imapIdSuffix') : ''}
                </p>
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <div className="rounded-lg bg-white/80 px-3 py-2">
                    <dt className="text-xs text-slate-500">{t('accounts.wizard.imapTitle')}</dt>
                    <dd className="mt-0.5 font-mono text-slate-800">{form.imap.host}:{form.imap.port}</dd>
                  </div>
                  <div className="rounded-lg bg-white/80 px-3 py-2">
                    <dt className="text-xs text-slate-500">{t('accounts.wizard.smtpTitle')}</dt>
                    <dd className="mt-0.5 font-mono text-slate-800">{smtpText}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-sm font-semibold text-amber-900">
                  {guide?.title || t('accounts.wizard.guideFallbackTitle')}
                </p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-amber-800">
                  {(guide?.steps ?? []).map((item) => <li key={item}>{item}</li>)}
                </ol>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={label} htmlFor="account-name">{t('accounts.wizard.displayName')}</label>
                  <input id="account-name" value={form.displayName} className={input}
                    onChange={(event) => patch({ displayName: event.target.value })} />
                </div>
                <div className="sm:col-span-2">
                  <span className={label}>{t('accounts.wizard.colorLabel')}</span>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {ACCOUNT_COLORS.map((color) => (
                      <button key={color} type="button" aria-pressed={form.color === color}
                        aria-label={t('accounts.wizard.colorOption', { color })}
                        onClick={() => patch({ color })} style={{ backgroundColor: color }}
                        className={form.color === color
                          ? 'h-7 w-7 rounded-full ring-2 ring-slate-900 ring-offset-2'
                          : 'h-7 w-7 rounded-full opacity-80'} />
                    ))}
                  </div>
                </div>
                <div>
                  <label className={label} htmlFor="account-sync-days">{t('accounts.wizard.syncDays')}</label>
                  <select id="account-sync-days" value={form.syncDays} className={input}
                    onChange={(event) => patch({ syncDays: Number(event.target.value) })}>
                    {SYNC_CHOICES.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2 sm:mt-5">
                  <input type="checkbox" checked={form.receiveOnly} className="mt-0.5 h-4 w-4"
                    onChange={(event) => patch({ receiveOnly: event.target.checked })} />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">{t('accounts.wizard.receiveOnly')}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">{t('accounts.wizard.receiveOnlyHint')}</span>
                  </span>
                </label>
              </div>

              <details className="rounded-xl border border-slate-200 bg-slate-50/60">
                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">
                  {t('accounts.wizard.advanced')}
                </summary>
                <div className="space-y-4 border-t border-slate-200 px-4 py-4">
                  <ServerFields kind="imap" title={t('accounts.wizard.imapTitle')} server={form.imap}
                    disabled={false} onChange={(next) => patchServer('imap', next)} />
                  <ServerFields kind="smtp" title={t('accounts.wizard.smtpTitle')} server={form.smtp}
                    disabled={form.receiveOnly} onChange={(next) => patchServer('smtp', next)} />
                </div>
              </details>

              <div className="flex justify-between gap-2">
                <button type="button" className={secondary} onClick={goBack}>{t('accounts.wizard.back')}</button>
                <button type="button" className={primary} disabled={!form.imap.host.trim()}
                  onClick={() => { setError(null); setStep(3) }}>{t('accounts.wizard.next')}</button>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <AddAccountModalStep3
              credential={form.credential}
              onCredentialChange={(value) => { setProbe(null); patch({ credential: value }) }}
              probe={probe} busy={busy} goBack={goBack}
              onTest={() => void test()} onSave={() => void save()} />
          ) : null}
        </div>
      </div>
    </div>
  )
}
