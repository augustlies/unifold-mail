import { UnifoldApiError, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import i18n from 'i18next'
import { useState, type FormEvent } from 'react'
import type { AuthPhase } from '../App'

const t = (key: string) => i18n.t(key)

export interface LoginPageProps {
  client: UnifoldClient
  phase: AuthPhase
  totpTicket: string | null
  beginTotp: (ticket: string, username: string) => void
  authenticate: (username: string) => void
  reset: () => void
}

const inputClass =
  'mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20'
const primaryClass =
  'inline-flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const linkClass =
  'text-sm font-medium text-indigo-600 underline-offset-4 transition hover:text-indigo-500 hover:underline'

function describeError(error: unknown, step: 'login' | 'totp'): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 429) return t('login.rateLimited')
    if (error.code === 'TOTP_TICKET_INVALID') return t('login.ticketExpired')
    if (step === 'totp' && error.code === 'INVALID_TOTP') return t('login.invalidCode')
    if (step === 'login' && error.status === 401) return t('login.invalidCredentials')
    return error.message
  }
  return t('login.networkError')
}

/** First step collects the password, the second one the TOTP or recovery code. */
export function LoginPage({
  client,
  phase,
  totpTicket,
  beginTotp,
  authenticate,
  reset,
}: LoginPageProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const login = useMutation({
    mutationFn: () => client.login({ username: username.trim(), password, client: 'web' }),
    onSuccess: (payload) => {
      setError(null)
      if (payload.require_totp && payload.totp_ticket) {
        beginTotp(payload.totp_ticket, username.trim())
        setCode('')
        return
      }
      if (payload.require_totp) {
        setError(t('login.errorGeneric'))
        return
      }
      authenticate(username.trim())
    },
    onError: (cause) => setError(describeError(cause, 'login')),
  })

  const verify = useMutation({
    mutationFn: () =>
      client.verifyTOTP({
        totp_ticket: totpTicket ?? '',
        code: useRecovery ? code.trim().toUpperCase() : code.replace(/\D/g, ''),
        client: 'web',
      }),
    onSuccess: () => authenticate(username.trim()),
    onError: (cause) => setError(describeError(cause, 'totp')),
  })

  const busy = login.isPending || verify.isPending
  const codeDigits = code.replace(/\D/g, '')
  const recoveryDigits = code.replace(/[^a-zA-Z0-9]/g, '')
  const canSubmit =
    phase === 'totp'
      ? useRecovery
        ? recoveryDigits.length === 8
        : codeDigits.length === 6
      : username.trim().length > 0 && password.length > 0

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !canSubmit) return
    setError(null)
    if (phase === 'totp') verify.mutate()
    else login.mutate()
  }

  function backToPassword() {
    reset()
    setCode('')
    setError(null)
    setUseRecovery(false)
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-xl font-semibold text-white shadow-lg shadow-indigo-600/20">
            归
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {phase === 'totp' ? t('login.totpTitle') : t('login.title')}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {phase === 'totp' ? t('login.totpHint') : t('login.subtitle')}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <form className="space-y-5" onSubmit={onSubmit} noValidate>
            {phase === 'totp' ? (
              <>
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  <span className="truncate">{username.trim()}</span>
                  <button type="button" className={linkClass} onClick={backToPassword}>
                    {t('login.back')}
                  </button>
                </div>

                <div>
                  <label htmlFor="totp-code" className="block text-sm font-medium text-slate-700">
                    {useRecovery ? t('login.recoveryCode') : t('login.code')}
                  </label>
                  <input
                    id="totp-code"
                    name="code"
                    autoFocus
                    autoComplete="one-time-code"
                    inputMode={useRecovery ? 'text' : 'numeric'}
                    maxLength={useRecovery ? 9 : 6}
                    placeholder={useRecovery ? 'A1B2-C3D4' : '000000'}
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    className={`${inputClass} text-center font-mono text-lg tracking-[0.35em]`}
                  />
                  <p className="mt-2 text-xs text-slate-500">
                    {useRecovery ? t('login.recoveryHint') : t('login.totpHint')}
                  </p>
                </div>

                <button type="submit" className={primaryClass} disabled={busy || !canSubmit}>
                  {verify.isPending ? t('login.verifying') : t('login.verify')}
                </button>

                <button
                  type="button"
                  className={`${linkClass} block w-full text-center`}
                  onClick={() => {
                    setUseRecovery((current) => !current)
                    setCode('')
                    setError(null)
                  }}
                >
                  {useRecovery ? t('login.useTotp') : t('login.useRecovery')}
                </button>
              </>
            ) : (
              <>
                <div>
                  <label htmlFor="username" className="block text-sm font-medium text-slate-700">
                    {t('login.username')}
                  </label>
                  <input
                    id="username"
                    name="username"
                    autoFocus
                    autoComplete="username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                    {t('login.password')}
                  </label>
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className={inputClass}
                  />
                </div>

                <button type="submit" className={primaryClass} disabled={busy || !canSubmit}>
                  {login.isPending ? t('login.submitting') : t('login.submit')}
                </button>
              </>
            )}
          </form>

          {error ? (
            <p
              role="alert"
              className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
            >
              {error}
            </p>
          ) : null}
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          {t('app.tagline')}
        </p>
      </div>
    </div>
  )
}
