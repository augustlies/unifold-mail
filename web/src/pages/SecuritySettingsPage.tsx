import { UnifoldApiError, type TotpSetupPayload, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import i18n from 'i18next'
import { QRCodeSVG } from 'qrcode.react'
import { useState } from 'react'
import { ApprovalToastBanner } from '../components/ApprovalToastBanner'
import { PasswordSessionPanel } from '../components/PasswordSessionPanel'
import { SecuritySettingsTabs } from '../components/SecuritySettingsTabs'

const t = (key: string) => i18n.t(key)

export interface SecuritySettingsPageProps {
  client: UnifoldClient
  username: string | null
  onSignOut: () => Promise<void>
}

const inputClass =
  'mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20'
const primaryClass =
  'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const secondaryClass =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.code === 'TOTP_ALREADY_ENABLED') return t('security.errorEnabled')
    if (error.code === 'TOTP_TICKET_INVALID') return t('security.errorTicket')
    if (error.code === 'INVALID_TOTP') return t('security.errorCode')
    if (error.status === 401) return t('security.errorExpired')
    if (error.status === 429) return t('login.rateLimited')
    return error.message
  }
  return t('security.errorGeneric')
}

function downloadCodes(codes: string[]): void {
  const body = [
    'Unifold recovery codes',
    `Generated: ${new Date().toISOString()}`,
    '',
    ...codes,
    '',
  ].join('\n')
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'unifold-recovery-codes.txt'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** TOTP enrolment: scan the QR, prove one code, then store the recovery codes. */
export function SecuritySettingsPage({
  client,
  username,
  onSignOut,
}: SecuritySettingsPageProps) {
  const [setup, setSetup] = useState<TotpSetupPayload | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const start = useMutation({
    mutationFn: () => client.setupTOTP(),
    onSuccess: (payload) => {
      setSetup(payload)
      setError(null)
    },
    onError: (cause) => setError(describeError(cause)),
  })

  const enable = useMutation({
    mutationFn: () =>
      client.enableTOTP({
        setup_ticket: setup?.setup_ticket ?? '',
        code: code.replace(/\D/g, ''),
      }),
    onSuccess: (payload) => {
      setCodes(payload.recovery_codes)
      setEnabled(true)
      setModalOpen(true)
      setError(null)
    },
    onError: (cause) => setError(describeError(cause)),
  })

  const digits = code.replace(/\D/g, '')

  async function copyCodes(list: string[]) {
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(list.join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError(t('security.copyFailed'))
    }
  }

  const totpPanel = (
    <>
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">{t('security.totpName')}</h2>
        {enabled ? (
          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
            {t('security.enabled')}
          </span>
        ) : null}
      </div>

      {enabled ? (
        <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
          <p className="text-sm text-emerald-800">{t('security.enabledHint')}</p>
          {codes ? (
            <button
              type="button"
              className={`${secondaryClass} mt-4`}
              onClick={() => setModalOpen(true)}
            >
              {t('security.viewCodes')}
            </button>
          ) : null}
        </div>
      ) : setup ? (
        <div className="mt-6 grid gap-6 sm:grid-cols-[auto_1fr] sm:items-start">
          <div className="mx-auto rounded-xl border border-slate-200 bg-white p-3">
            <QRCodeSVG
              value={setup.otpauth_uri}
              size={168}
              level="M"
              marginSize={2}
              fgColor="#0f172a"
              bgColor="#ffffff"
            />
          </div>

          <div className="space-y-4">
            <p className="text-sm text-slate-600">{t('security.scan')}</p>

            <div>
              <p className="text-xs font-medium text-slate-500">{t('security.manual')}</p>
              <code className="mt-1 block break-all rounded-lg bg-slate-100 px-3 py-2 font-mono text-xs text-slate-700">
                {setup.secret}
              </code>
            </div>

            <div>
              <label htmlFor="enable-code" className="block text-sm font-medium text-slate-700">
                {t('security.codeLabel')}
              </label>
              <input
                id="enable-code"
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className={`${inputClass} text-center font-mono text-lg tracking-[0.35em]`}
              />
            </div>

            <button
              type="button"
              className={primaryClass}
              disabled={enable.isPending || digits.length !== 6}
              onClick={() => enable.mutate()}
            >
              {enable.isPending ? t('security.activating') : t('security.activate')}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          <p className="text-sm text-slate-600">{t('security.intro')}</p>
          <button
            type="button"
            className={primaryClass}
            disabled={start.isPending}
            onClick={() => start.mutate()}
          >
            {start.isPending ? t('security.starting') : t('security.start')}
          </button>
        </div>
      )}

      {error ? (
        <p
          role="alert"
          className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
        >
          {error}
        </p>
      ) : null}
    </div>
    <PasswordSessionPanel client={client} />
    </>
  )

  return (
    <section className="space-y-6">
      <ApprovalToastBanner client={client} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {t('security.title')}
          </h1>
          <p className="mt-2 text-sm text-slate-500">{t('security.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          {username ? (
            <span className="hidden text-sm text-slate-500 sm:inline">{username}</span>
          ) : null}
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            {t('app.logout')}
          </button>
        </div>
      </header>

      <SecuritySettingsTabs client={client} totpPanel={totpPanel} />

      {modalOpen && codes ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recovery-title"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="recovery-title" className="text-lg font-semibold text-slate-900">
              {t('security.recoveryTitle')}
            </h2>
            <p className="mt-2 text-sm text-slate-600">{t('security.recoveryHint')}</p>

            <ul className="mt-5 grid grid-cols-2 gap-2">
              {codes.map((item) => (
                <li
                  key={item}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center font-mono text-sm tracking-wider text-slate-800"
                >
                  {item}
                </li>
              ))}
            </ul>

            <div className="mt-6 flex flex-wrap gap-2">
              <button
                type="button"
                className={secondaryClass}
                onClick={() => void copyCodes(codes)}
              >
                {copied ? t('security.copied') : t('security.copy')}
              </button>
              <button
                type="button"
                className={secondaryClass}
                onClick={() => downloadCodes(codes)}
              >
                {t('security.download')}
              </button>
              <button
                type="button"
                className={`${primaryClass} ml-auto`}
                onClick={() => setModalOpen(false)}
              >
                {t('security.saved')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
