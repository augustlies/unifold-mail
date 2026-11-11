import { UnifoldApiError, backupErrorKind, type UnifoldClient } from '@unifold/shared'
import { useState, type FormEvent } from 'react'
import { BackupConfigTransfer } from '../components/BackupConfigTransfer'
import { input, label, primary } from '../components/AddAccountModalServerFields'

/** 整库备份与主密钥分离保管的指引原文（测试与页面共用同一份文案）。 */
export const BACKUP_SEPARATION_GUIDE =
  '整库备份（unifold.db）与主密钥（UNIFOLD_MASTER_KEY 或 /etc/unifold/master.key）必须分开保管，'
  + '且恢复时两者缺一不可——只有数据库没有主密钥无法解开邮箱授权码；'
  + '只有配置备份包 + 备份密码则可以在任何新机器上独立恢复。'

export interface BackupRestorePageProps {
  client: UnifoldClient
}

/** 快照下载失败文案：先按 `backupErrorKind` 分类，再回退到状态码与通用提示。 */
function describeSnapshotError(error: unknown): string {
  const kind = backupErrorKind(error)
  if (kind === 'invalidCredentials') return '当前登录密码不正确。'
  if (kind === 'busy') return '正在备份，请稍后再试。'
  if (kind === 'forbidden') return '只有管理员账号可以下载整库快照。'
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    if (error.status === 429) return '操作过于频繁，请稍后再试。'
    if (error.status === 503) return '本机未启用整库快照，请改用配置迁移包。'
    return error.message
  }
  return '下载整库快照失败，请稍后重试。'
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
      setDone(`已开始下载 ${filename}，请与主密钥分开存放。`)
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
          跨机器配置迁移包（推荐）
        </h2>
        <p className="mt-2 text-sm text-slate-500">
          导出后用同一个备份密码即可在任何新机器上恢复全部邮箱，无需搬运数据库与主密钥。
        </p>
        <div className="mt-5">
          <BackupConfigTransfer client={client} />
        </div>
      </section>

      <section
        aria-labelledby="backup-snapshot-title"
        className="rounded-2xl border border-amber-300 bg-amber-50 p-6 shadow-sm sm:p-8"
      >
        <h2 id="backup-snapshot-title" className="text-base font-semibold text-amber-900">
          整库快照与主密钥分离备份说明
        </h2>
        <p role="note" className="mt-3 text-sm leading-relaxed text-amber-900">
          {BACKUP_SEPARATION_GUIDE}
        </p>
        <p className="mt-3 text-xs text-amber-800">
          快照是当前数据库的一致性副本，下载后请与主密钥分开存放，切勿放在同一个备份介质里。
        </p>
        <form className="mt-5 space-y-3" onSubmit={submit}>
          <div>
            <label htmlFor="snapshot-password" className={label}>
              登录密码（再次确认）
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
            <p className="mt-1 text-xs text-amber-800">
              整库快照等于全部数据，下载前需再输一次登录密码确认。
            </p>
          </div>
          <button
            type="submit"
            disabled={busy || password.length === 0}
            className={`${primary} border border-amber-400 bg-white text-amber-900 hover:bg-amber-100 disabled:opacity-60`}
          >
            {busy ? '正在生成快照…' : '下载整库快照'}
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
