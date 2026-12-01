import { UnifoldApiError, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import i18n from 'i18next'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { AuthPhase } from '../App'
import { useLocale } from '../appI18n'
import { BrandLogo } from '../components/BrandLogo'
import { LanguageSwitcher } from '../components/LanguageSwitcher'
import { GlassBackdrop } from '../components/glass/GlassBackdrop'
import { GlassChrome } from '../components/glass/GlassChrome'
import { KiroweenLoginScene } from '../components/kiroween/KiroweenDecor'
import { Alert } from '../components/ui/alert'
import { Button } from '../components/ui/button'
import { Card, CardContent } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'

const t = (key: string) => i18n.t(key)

export interface LoginPageProps {
  client: UnifoldClient
  phase: AuthPhase
  totpTicket: string | null
  beginTotp: (ticket: string, username: string) => void
  authenticate: (username: string) => void
  reset: () => void
}

/** 链接式按钮：暖赤 `--accent` 只用于链接（珊瑚留给主 CTA，链接用深一档的棕赤）。 */
const linkClass = 'h-auto p-0 text-accent'

const spinner = <Loader2 className="animate-spin" strokeWidth={1.75} aria-hidden="true" />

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
  useLocale()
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
    <div className="relative flex min-h-[100dvh] items-center justify-center bg-background px-5 py-12 sm:py-16">
      <KiroweenLoginScene />
      <GlassBackdrop placement="login" />
      <div className="relative z-10 w-full max-w-[26rem]">
        <div className="mb-7 flex flex-col items-center gap-3 text-center">
          <BrandLogo size={40} />
          <span className="text-[11px] font-medium uppercase tracking-[0.22em] text-faint">{t('app.brand')}</span>
        </div>
        {/* 登录主卡：上沿一块恒暗暗面（衬线标题 + 副标题），下方奶油表单区。
            Claude 语言里的「暗面产品块 + 奶卡」两段式，珊瑚只留给满宽主按钮。 */}
        <Card raised data-chrome="login" className="overflow-hidden rounded-slab shadow-porcelain-float">
          <GlassChrome shape="login" />
          <div className="bg-island px-7 py-7 text-island-fg">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-island-soft">{t('app.tagline')}</p>
            <h1 className="mt-2.5 font-serif text-[28px] font-normal leading-[1.15] tracking-display-sm">
              {phase === 'totp' ? t('login.totpTitle') : t('login.title')}
            </h1>
            <p className="mt-2 text-[13px] leading-relaxed text-island-soft">
              {phase === 'totp' ? t('login.totpHint') : t('login.subtitle')}
            </p>
          </div>

          <CardContent className="space-y-5 p-7">
            <form className="space-y-5" onSubmit={onSubmit} noValidate>
              {phase === 'totp' ? (
                <>
                  <div className="flex items-center justify-between gap-3 rounded-md border border-porcelain-rim/70 bg-muted px-3 py-2 text-sm [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]">
                    <span className="truncate font-mono text-muted-foreground">{username.trim()}</span>
                    <Button type="button" variant="link" className={linkClass} onClick={backToPassword}>
                      {t('login.back')}
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="totp-code">
                      {useRecovery ? t('login.recoveryCode') : t('login.code')}
                    </Label>
                    <Input
                      id="totp-code"
                      name="code"
                      autoFocus
                      autoComplete="one-time-code"
                      inputMode={useRecovery ? 'text' : 'numeric'}
                      maxLength={useRecovery ? 9 : 6}
                      placeholder={useRecovery ? 'A1B2-C3D4' : '000000'}
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                      className="h-11 text-center font-mono text-lg tabular-nums tracking-[0.35em] md:text-lg"
                    />
                    <p className="text-xs text-muted-foreground">
                      {useRecovery ? t('login.recoveryHint') : t('login.totpHint')}
                    </p>
                  </div>

                  <Button type="submit" className="h-10 w-full" disabled={busy || !canSubmit}>
                    {verify.isPending ? spinner : null}
                    {verify.isPending ? t('login.verifying') : t('login.verify')}
                  </Button>

                  <Button
                    type="button"
                    variant="link"
                    className={`${linkClass} w-full`}
                    onClick={() => {
                      setUseRecovery((current) => !current)
                      setCode('')
                      setError(null)
                    }}
                  >
                    {useRecovery ? t('login.useTotp') : t('login.useRecovery')}
                  </Button>
                </>
              ) : (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="username">{t('login.username')}</Label>
                    <Input
                      id="username"
                      name="username"
                      autoFocus
                      autoComplete="username"
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="password">{t('login.password')}</Label>
                    <Input
                      id="password"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </div>

                  <Button type="submit" className="h-10 w-full" disabled={busy || !canSubmit}>
                    {login.isPending ? spinner : null}
                    {login.isPending ? t('login.submitting') : t('login.submit')}
                  </Button>
                </>
              )}
            </form>

            {error ? <Alert variant="destructive">{error}</Alert> : null}
            <div className="flex justify-center pt-1">
              <LanguageSwitcher authenticated={false} />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
