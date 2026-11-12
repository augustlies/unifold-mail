import {
  UnifoldApiError, backupErrorKind, type BackupErrorKind, type BackupImportPayload,
  type BackupPackage, type UnifoldClient,
} from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { t } from '../appI18n'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'

/** 备份密码最短长度，与后端 `ERR_BACKUP_PASSWORD_TOO_SHORT` 的判定一致。 */
export const BACKUP_PASSWORD_MIN_LENGTH = 8
/** 导入时接受的文件后缀：`.enc` 是导出建议名，`.json` 便于手工改名后仍可导入。 */
export const BACKUP_FILE_ACCEPT = '.enc,.json,application/json'
/** 导入成功后让邮箱列表重新拉取，恢复出来的账号立刻出现在侧栏。 */
const ACCOUNTS_KEY = ['accounts'] as const

/** 按 `backupErrorKind` 选词典 key；未识别的错误回退到状态码对应的 key 或通用提示。 */
const BACKUP_ERROR_KEYS: Record<BackupErrorKind, string> = {
  passwordTooShort: 'backup.error.passwordTooShort',
  decryptFailed: 'backup.error.decryptFailed',
  formatInvalid: 'backup.error.formatInvalid',
  busy: 'backup.error.busy',
  invalidCredentials: 'backup.error.invalidCredentials',
  forbidden: 'backup.error.forbidden',
}

function describeError(error: unknown): string {
  const kind = backupErrorKind(error)
  if (kind) return t(BACKUP_ERROR_KEYS[kind], { count: BACKUP_PASSWORD_MIN_LENGTH })
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('backup.error.sessionExpired')
    if (error.status === 413) return t('backup.error.tooLarge')
    if (error.status === 429) return t('backup.error.rateLimited')
    if (error.status === 503) return t('backup.error.serviceBusy')
    return error.message
  }
  return t('backup.error.network')
}

/** 把导出包序列化成文件并触发浏览器下载，返回建议文件名。 */
function downloadPackage(pkg: BackupPackage, filename: string): void {
  const blob = new Blob([JSON.stringify(pkg)], { type: 'application/json' })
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

/** 读文件文本；读失败（权限、编码）时抛错，由调用方就地提示。 */
function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsText(file)
  })
}

/** 只做结构校验：五个字段都在且为字符串，避免把任意 JSON 发给后端。 */
function parsePackage(text: string): BackupPackage | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const candidate = raw as Record<string, unknown>
  const fields = ['format', 'kdf', 'salt', 'nonce', 'ciphertext'] as const
  if (!fields.every((field) => typeof candidate[field] === 'string')) return null
  return raw as BackupPackage
}

function Notice({ tone, children }: { tone: 'ok' | 'error'; children: string }) {
  const style = tone === 'ok' ? 'text-success' : 'text-destructive'
  return (
    <p role={tone === 'ok' ? 'status' : 'alert'} className={`mt-2 text-xs ${style}`}>
      {children}
    </p>
  )
}

export interface BackupConfigTransferProps {
  client: UnifoldClient
}

/**
 * 跨机器配置迁移包：导出区把当前账号的服务器设置与授权码用「备份密码」重新加密后下载，
 * 导入区在新机器上用同一个备份密码恢复。备份密码只存在于输入框，绝不写入日志或存储。
 */
export function BackupConfigTransfer({ client }: BackupConfigTransferProps) {
  const queryClient = useQueryClient()
  const [currentPassword, setCurrentPassword] = useState('')
  const [backupPassword, setBackupPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState<string | null>(null)

  const [file, setFile] = useState<File | null>(null)
  const [importPassword, setImportPassword] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importResult, setImportResult] = useState<BackupImportPayload | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const tooShort = backupPassword.length > 0 && backupPassword.length < BACKUP_PASSWORD_MIN_LENGTH
  const mismatch = confirmPassword.length > 0 && confirmPassword !== backupPassword
  const exportBlocked = exporting || !currentPassword || backupPassword.length < BACKUP_PASSWORD_MIN_LENGTH
    || confirmPassword !== backupPassword
  const importBlocked = importing || !file || importPassword.length < BACKUP_PASSWORD_MIN_LENGTH

  async function onExport(event: FormEvent) {
    event.preventDefault()
    if (exportBlocked) return
    setExporting(true)
    setExportError(null)
    setExportNotice(null)
    try {
      const payload = await client.exportBackup({
        current_password: currentPassword,
        backup_password: backupPassword,
      })
      downloadPackage(payload.package, payload.filename)
      setCurrentPassword('')
      setBackupPassword('')
      setConfirmPassword('')
      setExportNotice(t('backup.transfer.exported', { filename: payload.filename }))
    } catch (error) {
      setExportError(describeError(error))
    } finally {
      setExporting(false)
    }
  }

  function onPickFile(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null)
    setImportError(null)
    setImportResult(null)
  }

  async function onImport(event: FormEvent) {
    event.preventDefault()
    if (importBlocked || !file) return
    setImporting(true)
    setImportError(null)
    setImportResult(null)
    try {
      const pkg = parsePackage(await readFileText(file))
      if (!pkg) {
        setImportError(t('backup.error.formatInvalid'))
        return
      }
      const result = await client.importBackup({ backup_password: importPassword, package: pkg })
      setImportResult(result)
      setImportPassword('')
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      await queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY })
    } catch (error) {
      setImportError(describeError(error))
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-md border border-border bg-card p-5">
        <h3 className="text-sm font-semibold text-foreground">{t('backup.transfer.exportTitle')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('backup.transfer.exportHint')}</p>
        <form className="mt-4 space-y-3" onSubmit={onExport}>
          <div className="space-y-1.5">
            <Label htmlFor="backup-current-password">{t('backup.transfer.currentPassword')}</Label>
            <Input
              id="backup-current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              disabled={exporting}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="backup-password">{t('backup.transfer.backupPassword')}</Label>
            <Input
              id="backup-password"
              type="password"
              autoComplete="new-password"
              value={backupPassword}
              disabled={exporting}
              onChange={(e) => setBackupPassword(e.target.value)}
            />
            {tooShort && (
              <Notice tone="error">
                {t('backup.error.passwordTooShort', { count: BACKUP_PASSWORD_MIN_LENGTH })}
              </Notice>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="backup-password-confirm">{t('backup.transfer.confirmPassword')}</Label>
            <Input
              id="backup-password-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              disabled={exporting}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            {mismatch && <Notice tone="error">{t('backup.transfer.passwordMismatch')}</Notice>}
          </div>
          <Button type="submit" disabled={exportBlocked}>
            {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {exporting ? t('backup.transfer.exporting') : t('backup.transfer.export')}
          </Button>
          {exportError && <Notice tone="error">{exportError}</Notice>}
          {exportNotice && <Notice tone="ok">{exportNotice}</Notice>}
        </form>
      </section>

      <section className="rounded-md border border-border bg-card p-5">
        <h3 className="text-sm font-semibold text-foreground">{t('backup.transfer.importTitle')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('backup.transfer.importHint')}</p>
        <form className="mt-4 space-y-3" onSubmit={onImport}>
          <div className="space-y-1.5">
            <Label htmlFor="backup-file">{t('backup.transfer.file')}</Label>
            <input
              id="backup-file"
              ref={fileInput}
              type="file"
              accept={BACKUP_FILE_ACCEPT}
              disabled={importing}
              onChange={onPickFile}
              className="sr-only"
            />
            <div className="flex items-center gap-3">
              <Button type="button" variant="outline" size="sm" disabled={importing}
                onClick={() => fileInput.current?.click()}>
                {t('backup.chooseFile')}
              </Button>
              <span className="truncate text-xs text-muted-foreground">
                {file ? file.name : t('backup.noFile')}
              </span>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="backup-import-password">{t('backup.transfer.importPassword')}</Label>
            <Input
              id="backup-import-password"
              type="password"
              autoComplete="off"
              value={importPassword}
              disabled={importing}
              onChange={(e) => setImportPassword(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" disabled={importBlocked}>
            {importing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {importing ? t('backup.transfer.importing') : t('backup.transfer.import')}
          </Button>
          {importError && <Notice tone="error">{importError}</Notice>}
          {importResult && (
            <Notice tone="ok">
              {t('backup.transfer.imported', {
                imported: importResult.imported,
                skipped: importResult.skipped.length,
              })}
            </Notice>
          )}
          {importResult && importResult.agent_tokens_not_restored > 0 && (
            <Notice tone="ok">
              {t('backup.transfer.tokensNotRestored', {
                count: importResult.agent_tokens_not_restored,
              })}
            </Notice>
          )}
        </form>
      </section>
    </div>
  )
}
