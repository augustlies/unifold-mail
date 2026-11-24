import type { Account, CreateAccountRequest, DiscoveryConfig, ProbeResult, UnifoldClient } from '@unifold/shared'
import { Loader2, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { t, useLocale } from '../appI18n'
import { usePorcelainMotion } from '../lib/motion'
import {
  ACCOUNT_COLORS, SYNC_CHOICES, blankServer, describeError,
  fromServerInput, toServerInput, type ServerForm, type WizardForm,
} from './AddAccountModalForm'
import { ServerFields, selectField } from './AddAccountModalServerFields'
import { AddAccountModalStep3 } from './AddAccountModalStep3'
import { AddAccountOAuthButtons } from './AddAccountOAuthButtons'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Label } from './ui/label'

export { ACCOUNT_COLORS } from './AddAccountModalForm'

const STEP_KEYS = ['accounts.wizard.stepEmail', 'accounts.wizard.stepServer', 'accounts.wizard.stepTest']

/** 弹窗内的内凹暖釉槽（自动发现摘要）：只用内凹底与瓷边分层，不套带阴影的子卡片。 */
const insetSlot =
  'rounded-md border border-porcelain-rim/70 bg-muted/55 p-4 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]'
/** 当前步的凸起小瓷块：白瓷顶光 + 瓷厚描边，未激活步只留暖石细字。 */
const stepChipActive =
  'rounded-sm bg-porcelain-raised px-2.5 py-1 font-medium text-foreground shadow-porcelain-btn tabular-nums'
const stepChipIdle = 'rounded-sm px-2.5 py-1 text-faint tabular-nums'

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
  const { panel, reduced } = usePorcelainMotion()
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
    // 暖墨磨砂遮罩：只压暗层次，模糊限定在这层浮层容器上（与 ui/dialog 同一套釉边语言）。
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#1C1A17]/45 p-4 backdrop-blur-[3px] dark:bg-[#0A0908]/60">
      <motion.div role="dialog" aria-modal="true" aria-labelledby="add-account-title"
        initial={{ opacity: 0, y: reduced ? 0 : 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={panel}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-slab border border-[color:var(--glass-border)] bg-card text-card-foreground shadow-porcelain-float">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border/70 bg-card px-6 py-4">
          <div>
            <h2 id="add-account-title" className="font-serif text-[20px] font-normal leading-tight tracking-display-sm text-foreground">
              {t('accounts.wizard.title')}
            </h2>
            <ol className="mt-3 flex flex-wrap items-center gap-1 text-xs" aria-label={t('accounts.wizard.stepsLabel')}>
              {STEP_KEYS.map((key, index) => (
                <li key={key} aria-current={index + 1 === step ? 'step' : undefined}
                  className={index + 1 === step ? stepChipActive : stepChipIdle}>{index + 1}. {t(key)}</li>
              ))}
            </ol>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label={t('accounts.wizard.close')} onClick={onClose}>
            <X aria-hidden="true" strokeWidth={1.75} />
          </Button>
        </header>

        <div className="space-y-4 px-6 py-5">
          {error ? <Alert variant="destructive">{error}</Alert> : null}

          {step === 1 ? (
            <div className="space-y-4">
              <AddAccountOAuthButtons client={client} email={email} onError={setError} />
              <form onSubmit={discover} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="account-email">{t('accounts.wizard.emailLabel')}</Label>
                <Input id="account-email" type="email" required autoFocus value={email} className="font-mono"
                  placeholder={t('accounts.wizard.emailPlaceholder')}
                  onChange={(event) => setEmail(event.target.value)} />
                <p className="text-xs text-muted-foreground">{t('accounts.wizard.emailHint')}</p>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={onClose}>{t('accounts.wizard.cancel')}</Button>
                <Button type="submit" disabled={busy === 'discover'}>
                  {busy === 'discover' ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
                  {busy === 'discover' ? t('accounts.wizard.discovering') : t('accounts.wizard.next')}
                </Button>
              </div>
              </form>
            </div>
          ) : null}

          {step === 2 && discovery ? (
            <div className="space-y-4">
              <div className={insetSlot}>
                <p className="font-mono text-sm font-medium text-foreground">{discovery.email_address}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('accounts.wizard.source', { source: t(`accounts.source.${discovery.source}`) })}
                  {discovery.send_imap_id ? t('accounts.wizard.imapIdSuffix') : ''}
                </p>
                <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('accounts.wizard.imapTitle')}</dt>
                    <dd className="mt-0.5 font-mono text-foreground">{form.imap.host}:{form.imap.port}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('accounts.wizard.smtpTitle')}</dt>
                    <dd className="mt-0.5 font-mono text-foreground">{smtpText}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-md border border-warning/30 bg-warning-soft p-4">
                <p className="text-sm font-medium text-warning">
                  {guide?.title || t('accounts.wizard.guideFallbackTitle')}
                </p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-foreground">
                  {(guide?.steps ?? []).map((item) => <li key={item}>{item}</li>)}
                </ol>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="account-name">{t('accounts.wizard.displayName')}</Label>
                  <Input id="account-name" value={form.displayName}
                    onChange={(event) => patch({ displayName: event.target.value })} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <span className="text-sm font-medium leading-none">{t('accounts.wizard.colorLabel')}</span>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {ACCOUNT_COLORS.map((color) => (
                      <button key={color} type="button" aria-pressed={form.color === color}
                        aria-label={t('accounts.wizard.colorOption', { color })}
                        onClick={() => patch({ color })} style={{ backgroundColor: color }}
                        className={`h-6 w-6 rounded-full transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${form.color === color
                          ? 'ring-2 ring-foreground ring-offset-2 ring-offset-card' : ''}`} />
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="account-sync-days">{t('accounts.wizard.syncDays')}</Label>
                  <select id="account-sync-days" value={form.syncDays} className={selectField}
                    onChange={(event) => patch({ syncDays: Number(event.target.value) })}>
                    {SYNC_CHOICES.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
                  </select>
                </div>
                <div className="flex items-start gap-3 rounded-md border border-porcelain-rim/70 bg-muted/45 px-3 py-2.5 sm:mt-5">
                  <Checkbox id="account-receive-only" checked={form.receiveOnly} className="mt-0.5"
                    onCheckedChange={(checked) => patch({ receiveOnly: checked === true })} />
                  <Label htmlFor="account-receive-only" className="font-normal">
                    <span className="block text-sm font-medium text-foreground">{t('accounts.wizard.receiveOnly')}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{t('accounts.wizard.receiveOnlyHint')}</span>
                  </Label>
                </div>
              </div>

              <details className="rounded-md border border-porcelain-rim/70">
                <summary className="cursor-pointer rounded-md px-4 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted">
                  {t('accounts.wizard.advanced')}
                </summary>
                <div className="space-y-5 border-t border-border/70 px-4 py-4">
                  <ServerFields kind="imap" title={t('accounts.wizard.imapTitle')} server={form.imap}
                    disabled={false} onChange={(next) => patchServer('imap', next)} />
                  <ServerFields kind="smtp" title={t('accounts.wizard.smtpTitle')} server={form.smtp}
                    disabled={form.receiveOnly} onChange={(next) => patchServer('smtp', next)} />
                </div>
              </details>

              <div className="flex justify-between gap-2">
                <Button type="button" variant="outline" onClick={goBack}>{t('accounts.wizard.back')}</Button>
                <Button type="button" disabled={!form.imap.host.trim()}
                  onClick={() => { setError(null); setStep(3) }}>{t('accounts.wizard.next')}</Button>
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
      </motion.div>
    </div>
  )
}
