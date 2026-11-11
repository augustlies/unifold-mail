import { UnifoldApiError, type ChangePasswordRequest, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { t } from '../appI18n'
import { useAuthStore } from '../auth'
import { input, label, primary, secondary } from './AddAccountModalServerFields'

/** 与后端 `MinLoginPasswordLen` 一致：新登录密码至少 12 个字符（按 Unicode 字符计）。 */
export const MIN_LOGIN_PASSWORD_LENGTH = 12

export interface PasswordSessionPanelProps {
  client: UnifoldClient
}

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.code === 'INVALID_CREDENTIALS') return t('security.password.errorCurrent')
    if (error.code === 'PASSWORD_TOO_WEAK') return t('security.password.errorWeak')
    if (error.status === 429) return t('security.password.errorRateLimited')
  }
  return t('security.password.errorGeneric')
}

/** 按字符而非 UTF-16 单元计长度，与后端按 rune 计数保持一致。 */
function charCount(value: string): number {
  return Array.from(value).length
}

/**
 * 「修改登录密码」表单与「登出所有设备」按钮。两者成功后服务端吊销全部会话
 * （含本机），这里提示后把本地登录状态清空，回到登录页。
 */
export function PasswordSessionPanel({ client }: PasswordSessionPanelProps) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const finish = () => {
    setCurrent('')
    setNext('')
    setConfirm('')
    setError(null)
    setNotice(t('security.password.done'))
    useAuthStore.getState().reset()
  }

  const change = useMutation({
    mutationFn: (body: ChangePasswordRequest) => client.changePassword(body),
    onSuccess: finish,
    onError: (cause) => setError(describeError(cause)),
  })

  const revoke = useMutation({
    mutationFn: () => client.revokeAllSessions(),
    onSuccess: finish,
    onError: (cause) => setError(describeError(cause)),
  })

  const busy = change.isPending || revoke.isPending

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setNotice(null)
    if (charCount(next) < MIN_LOGIN_PASSWORD_LENGTH) {
      setError(t('security.password.tooShort'))
      return
    }
    if (next !== confirm) {
      setError(t('security.password.mismatch'))
      return
    }
    setError(null)
    change.mutate({ current_password: current, new_password: next })
  }

  function revokeAll() {
    if (busy) return
    if (!window.confirm(t('security.password.revokeConfirm'))) return
    setNotice(null)
    setError(null)
    revoke.mutate()
  }

  return (
    <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <h2 className="text-base font-semibold text-slate-900">{t('security.password.title')}</h2>
      <p className="mt-2 text-sm text-slate-600">{t('security.password.intro')}</p>

      <form className="mt-5 space-y-4" onSubmit={submit} noValidate>
        <div>
          <label htmlFor="password-current" className={label}>{t('security.password.current')}</label>
          <input
            id="password-current"
            type="password"
            autoComplete="current-password"
            className={input}
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="password-new" className={label}>{t('security.password.new')}</label>
          <input
            id="password-new"
            type="password"
            autoComplete="new-password"
            className={input}
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="password-confirm" className={label}>{t('security.password.confirm')}</label>
          <input
            id="password-confirm"
            type="password"
            autoComplete="new-password"
            className={input}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </div>
        <p className="text-xs text-slate-500">{t('security.password.hint')}</p>
        <button type="submit" className={primary} disabled={busy || !current || !next || !confirm}>
          {change.isPending ? t('security.password.submitting') : t('security.password.submit')}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-200 pt-5">
        <h3 className="text-sm font-semibold text-slate-900">{t('security.password.revokeTitle')}</h3>
        <p className="mt-1 text-sm text-slate-600">{t('security.password.revokeHint')}</p>
        <button type="button" className={`${secondary} mt-3`} disabled={busy} onClick={revokeAll}>
          {revoke.isPending ? t('security.password.revoking') : t('security.password.revoke')}
        </button>
      </div>

      {notice ? (
        <p role="status" className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  )
}
