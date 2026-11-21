import { UnifoldApiError, type Account, type OAuth2Provider, type UnifoldClient } from '@unifold/shared'
import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import { describeError } from './AddAccountModalForm'
import { Alert } from './ui/alert'
import { Button } from './ui/button'

const GOOGLE_DOMAINS = new Set(['gmail.com', 'googlemail.com'])
const MICROSOFT_DOMAINS = new Set(['outlook.com', 'hotmail.com', 'live.com', 'msn.com'])

function detectProvider(email: string): OAuth2Provider | null {
  const at = email.trim().toLowerCase().lastIndexOf('@')
  if (at < 0) return null
  const domain = email.trim().toLowerCase().slice(at + 1)
  if (GOOGLE_DOMAINS.has(domain)) return 'google'
  if (MICROSOFT_DOMAINS.has(domain)) return 'microsoft'
  return null
}

async function authorize(client: UnifoldClient, provider: OAuth2Provider, email: string) {
  const res = await client.startOAuth2Authorize({ provider, email_address: email.trim() })
  window.location.assign(res.authorize_url)
}

export function ReauthorizeAccountButton({ client, account }: { client: UnifoldClient; account: Account }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function reauthorize() {
    const provider = detectProvider(account.email_address) ??
      (account.provider_code === 'gmail' ? 'google' : account.provider_code === 'outlook' ? 'microsoft' : null)
    if (!provider) {
      setError(t('accounts.recovery.providerUnknown'))
      return
    }

    setBusy(true)
    setError(null)
    try {
      await authorize(client, provider, account.email_address)
    } catch (cause) {
      setError(t(cause instanceof UnifoldApiError && cause.code === 'ERR_OAUTH2_PROVIDER_DISABLED'
        ? 'accounts.recovery.providerDisabled' : 'accounts.recovery.authorizeFailed'))
      setBusy(false)
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void reauthorize()}>
        {busy ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
        {t(busy ? 'accounts.recovery.authorizing' : 'accounts.recovery.reauthorize')}
      </Button>
      {error ? <Alert variant="destructive" className="basis-full">{error}</Alert> : null}
    </>
  )
}

function labelFor(provider: OAuth2Provider): string {
  return provider === 'google' ? t('accounts.oauth2.google') : t('accounts.oauth2.microsoft')
}

export interface AddAccountOAuthButtonsProps {
  client: UnifoldClient
  email: string
  onError?: (message: string) => void
}

/**
 * 邮箱一键 OAuth2 授权按钮组：按域名置顶放大匹配的服务商，企业域名显示全部已启用入口。
 */
export function AddAccountOAuthButtons({ client, email, onError }: AddAccountOAuthButtonsProps) {
  const [providers, setProviders] = useState<OAuth2Provider[]>([])
  const [busy, setBusy] = useState<OAuth2Provider | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    if (typeof client.listOAuth2Providers !== 'function') return
    client.listOAuth2Providers()
      .then((res) => { if (!cancelled) setProviders(res.providers ?? []) })
      .catch(() => { if (!cancelled) setProviders([]) })
    return () => { cancelled = true }
  }, [client])

  if (providers.length === 0) return null

  const matched = detectProvider(email)
  const ordered = matched && providers.includes(matched)
    ? [matched, ...providers.filter((p) => p !== matched)]
    : providers

  async function handleAuthorize(provider: OAuth2Provider) {
    setBusy(provider)
    setError(null)
    try {
      await authorize(client, provider, email)
    } catch (cause) {
      const msg = describeError(cause)
      setError(msg)
      onError?.(msg)
      setBusy(null)
    }
  }

  return (
    <div className="space-y-3" data-testid="oauth2-buttons">
      {error && !onError ? <Alert variant="destructive">{error}</Alert> : null}
      <div className="flex flex-col gap-2">
        {ordered.map((provider) => {
          // 白瓷厚边浮雕按钮（M8-P12）：深钴蓝留给「保存/发送」等唯一确认动作，
          // 匹配到的服务商抬高一层凸起瓷面，其余保持次级白瓷。
          const primary = provider === matched
          return (
            <Button
              key={provider}
              type="button"
              size={primary ? 'lg' : 'default'}
              variant="outline"
              className={primary
                ? 'w-full bg-porcelain-raised font-semibold shadow-porcelain-raised hover:bg-card'
                : 'w-full text-muted-foreground hover:text-foreground'}
              disabled={busy !== null}
              onClick={() => void handleAuthorize(provider)}
            >
              {busy === provider ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
              {labelFor(provider)}
            </Button>
          )
        })}
      </div>
      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-border" />
        <span className="mx-3 shrink-0 text-xs text-muted-foreground">{t('accounts.oauth2.or')}</span>
        <div className="flex-grow border-t border-border" />
      </div>
    </div>
  )
}
