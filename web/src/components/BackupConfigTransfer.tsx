import {
  UnifoldApiError, backupErrorKind, type BackupErrorKind, type BackupImportPayload,
  type BackupPackage, type UnifoldClient,
} from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { input, label, primary, secondary } from './AddAccountModalServerFields'

/** 备份密码最短长度，与后端 `ERR_BACKUP_PASSWORD_TOO_SHORT` 的判定一致。 */
export const BACKUP_PASSWORD_MIN_LENGTH = 8
/** 导入时接受的文件后缀：`.enc` 是导出建议名，`.json` 便于手工改名后仍可导入。 */
export const BACKUP_FILE_ACCEPT = '.enc,.json,application/json'
/** 导入成功后让邮箱列表重新拉取，恢复出来的账号立刻出现在侧栏。 */
const ACCOUNTS_KEY = ['accounts'] as const

/** 按 `backupErrorKind` 选文案；未识别的错误回退到后端 message 或通用提示。 */
const BACKUP_ERROR_MESSAGES: Record<BackupErrorKind, string> = {
  passwordTooShort: `备份密码至少 ${BACKUP_PASSWORD_MIN_LENGTH} 个字符。`,
  decryptFailed: '备份密码不正确，或备份包已损坏，无法解密。',
  formatInvalid: '文件不是有效的备份包。',
  busy: '另一个备份任务正在进行，请稍后再试。',
  invalidCredentials: '当前登录密码不正确。',
  forbidden: '只有管理员账号可以导出或导入备份。',
}

function describeError(error: unknown): string {
  const kind = backupErrorKind(error)
  if (kind) return BACKUP_ERROR_MESSAGES[kind]
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    if (error.status === 413) return '备份包过大，请检查文件是否选错。'
    if (error.status === 429) return '操作过于频繁，请稍后再试。'
    if (error.status === 503) return '服务正忙，请稍后再试。'
    return error.message
  }
  return '网络异常，请稍后重试。'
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
  const style = tone === 'ok' ? 'text-emerald-700' : 'text-red-600'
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
      setExportNotice(`已导出配置迁移包 ${payload.filename}，请与备份密码分开保管。`)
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
        setImportError('文件不是有效的备份包。')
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
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">导出配置迁移包</h3>
        <p className="mt-1 text-xs text-slate-500">
          把全部邮箱的服务器设置与授权码用「备份密码」重新加密后下载，可在另一台机器上用同一个备份密码恢复。
          备份密码不会保存在服务器上，忘记后只能重新导出。
        </p>
        <form className="mt-4 space-y-3" onSubmit={onExport}>
          <div>
            <label className={label} htmlFor="backup-current-password">当前登录密码</label>
            <input
              id="backup-current-password"
              className={input}
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              disabled={exporting}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div>
            <label className={label} htmlFor="backup-password">备份密码（导出用）</label>
            <input
              id="backup-password"
              className={input}
              type="password"
              autoComplete="new-password"
              value={backupPassword}
              disabled={exporting}
              onChange={(e) => setBackupPassword(e.target.value)}
            />
            {tooShort && <Notice tone="error">{`备份密码至少 ${BACKUP_PASSWORD_MIN_LENGTH} 个字符。`}</Notice>}
          </div>
          <div>
            <label className={label} htmlFor="backup-password-confirm">确认备份密码</label>
            <input
              id="backup-password-confirm"
              className={input}
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              disabled={exporting}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            {mismatch && <Notice tone="error">两次输入的备份密码不一致。</Notice>}
          </div>
          <button type="submit" className={primary} disabled={exportBlocked}>
            {exporting ? '正在导出…' : '导出配置迁移包'}
          </button>
          {exportError && <Notice tone="error">{exportError}</Notice>}
          {exportNotice && <Notice tone="ok">{exportNotice}</Notice>}
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">导入配置迁移包</h3>
        <p className="mt-1 text-xs text-slate-500">
          选择在旧机器导出的备份包并输入当时的备份密码。已存在的邮箱地址会被跳过，不会覆盖现有设置。
        </p>
        <form className="mt-4 space-y-3" onSubmit={onImport}>
          <div>
            <label className={label} htmlFor="backup-file">备份包文件</label>
            <input
              id="backup-file"
              ref={fileInput}
              className={input}
              type="file"
              accept={BACKUP_FILE_ACCEPT}
              disabled={importing}
              onChange={onPickFile}
            />
          </div>
          <div>
            <label className={label} htmlFor="backup-import-password">备份密码（导入用）</label>
            <input
              id="backup-import-password"
              className={input}
              type="password"
              autoComplete="off"
              value={importPassword}
              disabled={importing}
              onChange={(e) => setImportPassword(e.target.value)}
            />
          </div>
          <button type="submit" className={secondary} disabled={importBlocked}>
            {importing ? '正在导入…' : '导入并恢复邮箱'}
          </button>
          {importError && <Notice tone="error">{importError}</Notice>}
          {importResult && (
            <Notice tone="ok">
              {`已恢复 ${importResult.imported} 个邮箱，跳过 ${importResult.skipped.length} 个（已存在）。`}
            </Notice>
          )}
          {importResult && importResult.agent_tokens_not_restored > 0 && (
            <Notice tone="ok">
              {`备份包内有 ${importResult.agent_tokens_not_restored} 个 AI 令牌未恢复，AI 令牌需在新机器重新签发。`}
            </Notice>
          )}
        </form>
      </section>
    </div>
  )
}
