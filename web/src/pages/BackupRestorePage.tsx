import type { UnifoldClient } from '@unifold/shared'
import { BackupConfigTransfer } from '../components/BackupConfigTransfer'

/** 整库备份与主密钥分离保管的指引原文（测试与页面共用同一份文案）。 */
export const BACKUP_SEPARATION_GUIDE =
  '整库备份（unifold.db）与主密钥（UNIFOLD_MASTER_KEY 或 /etc/unifold/master.key）必须分开保管，'
  + '且恢复时两者缺一不可——只有数据库没有主密钥无法解开邮箱授权码；'
  + '只有配置备份包 + 备份密码则可以在任何新机器上独立恢复。'

export interface BackupRestorePageProps {
  client: UnifoldClient
}

/**
 * 备份与恢复页：卡片一是跨机器配置迁移包（推荐，自带备份密码即可在新机器恢复），
 * 卡片二说明整库快照与主密钥必须分开保管，并提供整库快照下载链接。
 */
export function BackupRestorePage({ client }: BackupRestorePageProps) {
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
        <a
          href={client.backupSnapshotUrl()}
          download
          className="mt-5 inline-flex items-center justify-center rounded-lg border border-amber-400 bg-white px-4 py-2.5 text-sm font-medium text-amber-900 shadow-sm transition hover:bg-amber-100"
        >
          下载整库快照
        </a>
      </section>
    </div>
  )
}
