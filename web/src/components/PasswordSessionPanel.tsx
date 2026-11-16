import { UnifoldApiError, type ChangePasswordRequest, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { t } from '../appI18n'
import { useAuthStore } from '../auth'
import { cn } from '../lib/utils'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Separator } from './ui/separator'

/** 与后端 `MinLoginPasswordLen` 一致：新登录密码至少 12 个字符（按 Unicode 字符计）。 */
export const MIN_LOGIN_PASSWORD_LENGTH = 12

export type PasswordSessionSection = 'password' | 'sessions' | 'all'

export interface PasswordSessionPanelProps {
  client: UnifoldClient
  section?: PasswordSessionSection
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
export function PasswordSessionPanel({ client, section = 'all' }: PasswordSessionPanelProps) {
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

  const field = (id: string, text: string, value: string, set: (v: string) => void, auto: string) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{text}</Label>
      <Input id={id} type="password" autoComplete={auto} value={value} onChange={(event) => set(event.target.value)} />
    </div>
  )

  const showPassword = section === 'all' || section === 'password'
  const showSessions = section === 'all' || section === 'sessions'

  return (
    <Card className="mt-6">
      <CardHeader className="pb-4">
        <CardTitle className="text-base">
          <h2>{showPassword ? t('security.password.title') : t('security.password.revokeTitle')}</h2>
        </CardTitle>
        <CardDescription>
          {showPassword ? t('security.password.intro') : t('security.password.revokeHint')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {showPassword ? (
          <form className="space-y-4" onSubmit={submit} noValidate>
            {field('password-current', t('security.password.current'), current, setCurrent, 'current-password')}
            {field('password-new', t('security.password.new'), next, setNext, 'new-password')}
            {field('password-confirm', t('security.password.confirm'), confirm, setConfirm, 'new-password')}
            <p className="text-xs text-muted-foreground">{t('security.password.hint')}</p>
            {/* 本表单唯一深钴蓝主按钮：改密是拍板动作。 */}
            <Button type="submit" className="w-full sm:w-auto" disabled={busy || !current || !next || !confirm}>
              {change.isPending ? <Loader2 className="animate-spin" strokeWidth={1.75} aria-hidden="true" /> : null}
              {change.isPending ? t('security.password.submitting') : t('security.password.submit')}
            </Button>
          </form>
        ) : null}

        {showPassword && showSessions ? <Separator className="bg-border/70" /> : null}

        {showSessions ? (
          // 会话吊销子分组：内凹暖釉底 + 钧红描边白瓷危险按钮，不另套白瓷卡。
          <div className="rounded-lg border border-porcelain-rim/70 bg-muted/35 p-4 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]">
            {showPassword ? (
              <>
                <h3 className="text-sm font-semibold">{t('security.password.revokeTitle')}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{t('security.password.revokeHint')}</p>
              </>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className={cn(
                'border-destructive/45 bg-card text-destructive shadow-porcelain-btn hover:border-destructive/60 hover:bg-destructive-soft hover:text-destructive',
                showPassword ? 'mt-3' : undefined,
              )}
              disabled={busy}
              onClick={revokeAll}
            >
              {revoke.isPending ? <Loader2 className="animate-spin" strokeWidth={1.75} aria-hidden="true" /> : null}
              {revoke.isPending ? t('security.password.revoking') : t('security.password.revoke')}
            </Button>
          </div>
        ) : null}

        {notice ? (
          <Alert role="status" className="border-success/40 bg-success-soft text-success">{notice}</Alert>
        ) : null}
        {error ? <Alert variant="destructive">{error}</Alert> : null}
      </CardContent>
    </Card>
  )
}
