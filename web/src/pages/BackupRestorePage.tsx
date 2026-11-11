import { UnifoldApiError, backupErrorKind, type UnifoldClient } from '@unifold/shared'
import { useState, type FormEvent } from 'react'
import { t } from '../appI18n'
import { BackupConfigTransfer } from '../components/BackupConfigTransfer'
import { input, label, primary } from '../components/AddAccountModalServerFields'

/** 整库备份与主密钥分离保管的指引词典 key（测试与页面共用同一份文案）。 */
export const BACKUP_SEPARATION_GUIDE_KEY = 'backup.page.separationGuide'

export interface BackupRestorePageProps {
  client: UnifoldClient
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
export function BackupRestorePage({ client }: BackupRestorePageProps) {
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

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="backup-transfer-title"
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
      >
        <h2 id="backup-transfer-title" className="text-base font-semibold text-slate-900">
          {t('backup.page.transferTitle')}
        </h2>
        <p className="mt-2 text-sm text-slate-500">{t('backup.page.transferHint')}</p>
        <div className="mt-5">
          <BackupConfigTransfer client={client} />
        </div>
      </section>

      <section
        aria-labelledby="backup-snapshot-title"
        className="rounded-2xl border border-amber-300 bg-amber-50 p-6 shadow-sm sm:p-8"
      >
        <h2 id="backup-snapshot-title" className="text-base font-semibold text-amber-900">
          {t('backup.page.snapshotTitle')}
        </h2>
        <p role="note" className="mt-3 text-sm leading-relaxed text-amber-900">
          {t(BACKUP_SEPARATION_GUIDE_KEY)}
        </p>
        <p className="mt-3 text-xs text-amber-800">{t('backup.page.snapshotHint')}</p>
        <form className="mt-5 space-y-3" onSubmit={submit}>
          <div>
            <label htmlFor="snapshot-password" className={label}>
              {t('backup.page.passwordLabel')}
            </label>
            <input
              id="snapshot-password"
              type="password"
              autoComplete="current-password"
              className={input}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <p className="mt-1 text-xs text-amber-800">{t('backup.page.passwordHint')}</p>
          </div>
          <button
            type="submit"
            disabled={busy || password.length === 0}
            className={`${primary} border border-amber-400 bg-white text-amber-900 hover:bg-amber-100 disabled:opacity-60`}
          >
            {busy ? t('backup.page.snapshotBusy') : t('backup.page.snapshotDownload')}
          </button>
          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
          {done ? (
            <p role="status" className="text-sm text-emerald-800">
              {done}
            </p>
          ) : null}
        </form>
      </section>
    </div>
  )
}
