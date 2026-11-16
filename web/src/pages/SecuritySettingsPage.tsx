import { UnifoldApiError, type TotpSetupPayload, type UnifoldClient } from '@unifold/shared'
import { useMutation } from '@tanstack/react-query'
import i18n from 'i18next'
import { QRCodeSVG } from 'qrcode.react'
import { Loader2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { PasswordSessionPanel } from '../components/PasswordSessionPanel'
import { ThemePicker } from '../components/ThemePicker'
import { UsernameChangePanel } from '../components/UsernameChangePanel'
import {
  readSecurityTab,
  SECURITY_TABS,
  SecuritySettingsTabs,
  type SecurityTabId,
} from '../components/SecuritySettingsTabs'
import { Alert } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'

const t = (key: string) => i18n.t(key)

export interface SecuritySettingsPageProps {
  client: UnifoldClient
  username: string | null
  onSignOut: () => Promise<void>
  deviceSettings?: ReactNode
}

const spinner = <Loader2 className="animate-spin" strokeWidth={1.75} aria-hidden="true" />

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
  deviceSettings,
}: SecuritySettingsPageProps) {
  const [setup, setSetup] = useState<TotpSetupPayload | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<SecurityTabId>(() =>
    readSecurityTab(typeof window === 'undefined' ? '' : window.location.search),
  )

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
    <div className="max-w-[640px]">
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <CardTitle className="text-base"><h2>{t('security.totpName')}</h2></CardTitle>
          {enabled ? <Badge variant="success">{t('security.enabled')}</Badge> : null}
        </CardHeader>
        <CardContent className="space-y-5">
          {enabled ? (
            <Alert className="border-success/40 bg-success-soft text-success" role="note">
              <p>{t('security.enabledHint')}</p>
              {codes ? (
                <Button type="button" variant="outline" className="mt-3" onClick={() => setModalOpen(true)}>
                  {t('security.viewCodes')}
                </Button>
              ) : null}
            </Alert>
          ) : setup ? (
            <div className="grid gap-6 sm:grid-cols-[auto_1fr] sm:items-start">
              {/* 二维码是独立纯白瓷片：深浅色下都固定纯白底 #FFFFFF + 深墨码 #1A1816，
                  瓷片自带一层釉光边，手机相机在任何主题下都能秒扫。 */}
              <div className="mx-auto rounded-lg bg-white p-3 shadow-porcelain-btn">
                <QRCodeSVG
                  value={setup.otpauth_uri}
                  size={168}
                  level="M"
                  marginSize={2}
                  fgColor="#1A1816"
                  bgColor="#FFFFFF"
                />
              </div>

              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">{t('security.scan')}</p>

                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t('security.manual')}</p>
                  <code className="mt-1 block break-all rounded-md border border-porcelain-rim/70 bg-muted px-3 py-2 font-mono text-xs [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]">
                    {setup.secret}
                  </code>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="enable-code">{t('security.codeLabel')}</Label>
                  <Input
                    id="enable-code"
                    name="code"
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    className="h-11 text-center font-mono text-lg tabular-nums tracking-[0.35em] md:text-lg"
                  />
                </div>

                <Button
                  type="button"
                  disabled={enable.isPending || digits.length !== 6}
                  onClick={() => enable.mutate()}
                >
                  {enable.isPending ? spinner : null}
                  {enable.isPending ? t('security.activating') : t('security.activate')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t('security.intro')}</p>
              <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
                {start.isPending ? spinner : null}
                {start.isPending ? t('security.starting') : t('security.start')}
              </Button>
            </div>
          )}

          {error ? <Alert variant="destructive" className="bg-destructive-soft">{error}</Alert> : null}
        </CardContent>
      </Card>
      <PasswordSessionPanel client={client} section="sessions" />
    </div>
  )

  const accountPanel = (
    <div className="max-w-[640px]">
      {deviceSettings}
      <UsernameChangePanel client={client} username={username} />
      <PasswordSessionPanel client={client} section="password" />
      <ThemePicker />
      <div className="mt-6">
        <Button type="button" variant="outline" onClick={() => void onSignOut()}>
          {t('app.logout')}
        </Button>
      </div>
    </div>
  )

  const activeIntroKey =
    SECURITY_TABS.find((item) => item.id === activeTab)?.introKey ?? 'securityTabs.accountIntro'

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-serif text-xl font-bold leading-tight tracking-[.01em] text-foreground">
            {t('securityTabs.label')}
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{t(activeIntroKey)}</p>
        </div>
        {username ? (
          <span className="hidden font-mono text-sm text-muted-foreground sm:inline">{username}</span>
        ) : null}
      </header>

      <SecuritySettingsTabs
        client={client}
        accountPanel={accountPanel}
        totpPanel={totpPanel}
        onTabChange={setActiveTab}
      />

      <Dialog open={modalOpen && codes !== null} onOpenChange={setModalOpen}>
        {codes ? (
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>{t('security.recoveryTitle')}</DialogTitle>
              <DialogDescription>{t('security.recoveryHint')}</DialogDescription>
            </DialogHeader>

            <ul className="grid grid-cols-2 gap-2">
              {codes.map((item) => (
                <li
                  key={item}
                  className="rounded-sm bg-porcelain-raised px-3 py-2 text-center font-mono text-sm tracking-wider shadow-porcelain-btn"
                >
                  {item}
                </li>
              ))}
            </ul>

            <DialogFooter className="flex-wrap gap-2 sm:justify-start sm:space-x-0">
              <Button type="button" variant="outline" onClick={() => void copyCodes(codes)}>
                {copied ? t('security.copied') : t('security.copy')}
              </Button>
              <Button type="button" variant="outline" onClick={() => downloadCodes(codes)}>
                {t('security.download')}
              </Button>
              <Button type="button" className="sm:ml-auto" onClick={() => setModalOpen(false)}>
                {t('security.saved')}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  )
}
