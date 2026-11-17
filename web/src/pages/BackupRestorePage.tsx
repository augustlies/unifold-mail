import { UnifoldApiError, backupErrorKind, type UnifoldClient } from '@unifold/shared'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { t } from '../appI18n'
import { BackupConfigTransfer } from '../components/BackupConfigTransfer'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'

/** 整库备份与主密钥分离保管的指引词典 key（测试与页面共用同一份文案）。 */
export const BACKUP_SEPARATION_GUIDE_KEY = 'backup.page.separationGuide'

export interface BackupRestorePageProps {
  client: UnifoldClient
  /** 设置页对话框里只显示一块（不带卡片）：配置迁移包或整库快照。缺省两块都显示。 */
  section?: 'all' | 'transfer' | 'snapshot'
}

/** 快照下载失败文案：先按 `backupErrorKind` 分类，再回退到状态码与通用提示。 */
function describeSnapshotError(error: unknown): string {
  const kind = backupErrorKind(error)
  if (kind === 'invalidCredentials') return t('backup.error.invalidCredentials')
  if (kind === 'busy') return t('backup.error.snapshotBusy')
  if (kind === 'forbidden') return t('backup.error.snapshotForbidden')
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('backup.error.sessionExpired')
    if (error.status === 429) return t('backup.error.rateLimited')
    if (error.status === 503) return t('backup.error.snapshotDisabled')
    return error.message
  }
  return t('backup.error.snapshotFailed')
}

/** 把快照二进制交给浏览器保存，用完立刻释放对象 URL。 */
function saveSnapshot(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

/**
 * 备份与恢复页：卡片一是跨机器配置迁移包（推荐，自带备份密码即可在新机器恢复），
 * 卡片二说明整库快照与主密钥必须分开保管，并提供整库快照下载链接。
 */
export function BackupRestorePage({ client, section = 'all' }: BackupRestorePageProps) {
  // 密码只放在组件 state，提交后立刻清空，绝不落盘或写日志。
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      const { blob, filename } = await client.downloadBackupSnapshot(password)
      saveSnapshot(blob, filename)
      setDone(t('backup.page.snapshotStarted', { filename }))
    } catch (err) {
      setError(describeSnapshotError(err))
    } finally {
      setPassword('')
      setBusy(false)
    }
  }

  const snapshot = (
    <div className="space-y-5">
      {/* 整库快照与主密钥必须分开保管：琥珀浅釉厚边框保持醒目高对比。 */}
      <Alert
        role="note"
        className="border-2 border-warning/45 bg-warning-soft text-warning [&>svg]:text-warning"
      >
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="leading-relaxed">
          {t(BACKUP_SEPARATION_GUIDE_KEY)}
        </AlertDescription>
      </Alert>

      <form className="space-y-3" onSubmit={submit}>
        <div className="space-y-1.5">
          <Label htmlFor="snapshot-password">{t('backup.page.passwordLabel')}</Label>
          <Input
            id="snapshot-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          <p className="text-xs text-muted-foreground">{t('backup.page.passwordHint')}</p>
        </div>
        <Button type="submit" disabled={busy || password.length === 0}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {busy ? t('backup.page.snapshotBusy') : t('backup.page.snapshotDownload')}
        </Button>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-success">
            {done}
          </p>
        ) : null}
      </form>
    </div>
  )

  if (section === 'transfer') return <BackupConfigTransfer client={client} />
  if (section === 'snapshot') return snapshot

  return (
    <div className="space-y-6">
      <Card aria-labelledby="backup-transfer-title">
        <CardHeader>
          <CardTitle className="text-base font-semibold">
            <h2 id="backup-transfer-title">{t('backup.page.transferTitle')}</h2>
          </CardTitle>
          <CardDescription>{t('backup.page.transferHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <BackupConfigTransfer client={client} />
        </CardContent>
      </Card>

      <Card aria-labelledby="backup-snapshot-title">
        <CardHeader>
          <CardTitle className="text-base font-semibold">
            <h2 id="backup-snapshot-title">{t('backup.page.snapshotTitle')}</h2>
          </CardTitle>
          <CardDescription>{t('backup.page.snapshotHint')}</CardDescription>
        </CardHeader>
        <CardContent>{snapshot}</CardContent>
      </Card>
    </div>
  )
}
