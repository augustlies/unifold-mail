import { UnifoldApiError, type ChangeUsernameRequest, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { t } from '../appI18n'
import { useAuthStore } from '../auth'
import { Alert } from './ui/alert'
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Input } from './ui/input'
import { Label } from './ui/label'

const MIN_USERNAME_LENGTH = 3
const MAX_USERNAME_LENGTH = 64

export interface UsernameChangePanelProps {
  client: UnifoldClient
  username: string | null
}

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 429) return t('security.username.errorRateLimited')
    if (error.status === 403 && error.code === 'INVALID_CREDENTIALS') return t('security.username.errorCurrent')
    if (error.status === 409 && error.code === 'USERNAME_TAKEN') return t('security.username.errorTaken')
    if (error.status === 400 && error.code === 'INVALID_USERNAME') return t('security.username.invalid')
    if (error.status === 400 && error.code === 'USERNAME_UNCHANGED') return t('security.username.unchanged')
  }
  return t('security.username.errorGeneric')
}

export function UsernameChangePanel({ client, username }: UsernameChangePanelProps) {
  const [nextUsername, setNextUsername] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const change = useMutation({
    mutationFn: (body: ChangeUsernameRequest) => client.changeUsername(body),
    onSuccess: (data) => {
      useAuthStore.setState({ username: data.username })
      setNextUsername('')
      setPassword('')
      setError(null)
      setNotice(t('security.username.done', { username: data.username }))
    },
    onError: (cause) => setError(describeError(cause)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (change.isPending) return
    setNotice(null)
    const trimmed = nextUsername.trim()
    const len = Array.from(trimmed).length
    if (len < MIN_USERNAME_LENGTH || len > MAX_USERNAME_LENGTH) {
      setError(t('security.username.invalid'))
      return
    }
    if (username !== null && trimmed === username) {
      setError(t('security.username.unchanged'))
      return
    }
    setError(null)
    change.mutate({ current_password: password, new_username: trimmed })
  }

  return (
    <Card className="mt-6">
      <CardHeader className="pb-4">
        <CardTitle className="text-base"><h2>{t('security.username.title')}</h2></CardTitle>
        <CardDescription>{t('security.username.intro')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* 当前用户名放在内凹暖釉槽里：与下方可编辑瓷槽区分“只读事实 / 可改表单”。 */}
        {username ? (
          <div className="flex flex-wrap items-baseline gap-2 rounded-md border border-porcelain-rim/70 bg-muted/40 px-3 py-2 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]">
            <span className="text-xs text-muted-foreground">{t('security.username.current')}</span>
            <span className="font-mono text-sm text-foreground">{username}</span>
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={submit} noValidate>
          <div className="space-y-2">
            <Label htmlFor="username-new">{t('security.username.new')}</Label>
            <Input
              id="username-new"
              autoComplete="username"
              value={nextUsername}
              onChange={(event) => setNextUsername(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="username-password">{t('security.username.password')}</Label>
            <Input
              id="username-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('security.username.hint')}</p>
          {/* 本表单唯一深钴蓝主按钮：改名是这张白瓷卡的拍板动作。 */}
          <Button type="submit" className="w-full sm:w-auto" disabled={change.isPending || !nextUsername.trim() || !password}>
            {change.isPending ? <Loader2 className="animate-spin" strokeWidth={1.75} aria-hidden="true" /> : null}
            {change.isPending ? t('security.username.submitting') : t('security.username.submit')}
          </Button>
        </form>

        {notice ? (
          <Alert role="status" className="border-success/40 bg-success-soft text-success">{notice}</Alert>
        ) : null}
        {error ? <Alert variant="destructive">{error}</Alert> : null}
      </CardContent>
    </Card>
  )
}
