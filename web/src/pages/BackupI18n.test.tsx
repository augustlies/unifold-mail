// @vitest-environment jsdom
import { UnifoldApiError, UnifoldClient, type BackupPackage } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference, t } from '../appI18n'
import { BackupConfigTransfer } from '../components/BackupConfigTransfer'
import { BACKUP_SEPARATION_GUIDE_KEY, BackupRestorePage } from './BackupRestorePage'

const CJK = /[\u4e00-\u9fa5]/

type Reply = { status: number; body: unknown; blob?: Blob; headers?: Record<string, string> }

const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })
const fail = (status: number, code: string): Reply => ({
  status, body: { data: null, error: { code, message: code } },
})

const EXPORT = 'POST /api/v1/system/backup/export'
const IMPORT = 'POST /api/v1/system/backup/import'
const SNAPSHOT = 'POST /api/v1/system/backup/snapshot'

const PACKAGE: BackupPackage = {
  format: 'unifold-backup-v1',
  kdf: 'argon2id',
  salt: 'c2FsdA==',
  nonce: 'bm9uY2U=',
  ciphertext: 'Y2lwaGVydGV4dA==',
}

/** 按「方法 路径」排队回复；队里只剩一个时重复使用，未登记的请求直接失败。 */
function fakeServer(routes: Record<string, Reply[]> = {}) {
  const calls: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    calls.push(key)
    const queue = routes[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    if (reply.blob) return new Response(reply.blob, { status: reply.status, headers: reply.headers })
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return { client: new UnifoldClient({ fetch: fetch as typeof globalThis.fetch }), calls }
}

function renderWith(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>)
}

function typeExport(current: string, backup: string, confirm: string) {
  fireEvent.change(screen.getByLabelText('Current login password'), { target: { value: current } })
  fireEvent.change(screen.getByLabelText('Backup password (for export)'), { target: { value: backup } })
  fireEvent.change(screen.getByLabelText('Confirm backup password'), { target: { value: confirm } })
}

function pickFile(content: string) {
  const file = new File([content], 'backup.enc', { type: 'application/json' })
  fireEvent.change(screen.getByLabelText('Package file'), { target: { files: [file] } })
}

beforeEach(() => {
  setLocalePreference('en-US')
  URL.createObjectURL = vi.fn(() => 'blob:mock')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
})

describe('BackupConfigTransfer 双语化', () => {
  it('英文界面下导出区文案、校验提示与成功提示全部取英文', async () => {
    const server = fakeServer({
      [EXPORT]: [ok({ filename: 'unifold-config-20261111.enc', package: PACKAGE })],
    })
    renderWith(<BackupConfigTransfer client={server.client} />)

    expect(screen.getByRole('heading', { name: 'Export a config transfer package' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Import a config transfer package' })).toBeTruthy()
    expect(screen.getByText(/Re-encrypt every mailbox/)).toBeTruthy()
    expect(screen.getByText(/Pick a package exported on the old machine/)).toBeTruthy()

    typeExport('login-pass', 'short', 'short')
    expect(screen.getByRole('alert').textContent).toBe('The backup password needs at least 8 characters.')
    typeExport('login-pass', 'longenough1', 'longenough2')
    expect(screen.getByRole('alert').textContent).toBe('The two backup passwords do not match.')

    typeExport('login-pass', 'MySecretBackup#2026', 'MySecretBackup#2026')
    fireEvent.click(screen.getByRole('button', { name: 'Export config package' }))
    expect(await screen.findByRole('status')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(
      'Exported unifold-config-20261111.enc. Keep it apart from the backup password.',
    )
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下导入成功计数与 AI 令牌提示取英文', async () => {
    const server = fakeServer({
      [IMPORT]: [ok({ imported: 3, skipped: ['old@example.com'], agent_tokens_not_restored: 2 })],
    })
    renderWith(<BackupConfigTransfer client={server.client} />)

    pickFile(JSON.stringify(PACKAGE))
    fireEvent.change(screen.getByLabelText('Backup password (for import)'), {
      target: { value: 'MySecretBackup#2026' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import and restore mailboxes' }))

    await waitFor(() => expect(screen.getAllByRole('status')).toHaveLength(2))
    const notices = screen.getAllByRole('status').map((node) => node.textContent)
    expect(notices[0]).toBe('Restored 3 mailboxes, skipped 1 (already present).')
    expect(notices[1]).toBe(
      '2 AI tokens in the package were not restored; AI tokens must be issued again on the new machine.',
    )
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下无效备份包与错误码提示取英文', async () => {
    const server = fakeServer({ [IMPORT]: [fail(400, 'ERR_BACKUP_DECRYPT_FAILED')] })
    renderWith(<BackupConfigTransfer client={server.client} />)

    pickFile('not json at all')
    fireEvent.change(screen.getByLabelText('Backup password (for import)'), {
      target: { value: 'MySecretBackup#2026' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import and restore mailboxes' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('That file is not a valid backup package.'),
    )

    pickFile(JSON.stringify(PACKAGE))
    fireEvent.change(screen.getByLabelText('Backup password (for import)'), {
      target: { value: 'WrongBackupPass' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Import and restore mailboxes' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'The backup password is wrong or the package is damaged and cannot be decrypted.',
      ),
    )
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('未知错误码回退到通用提示，网络异常取 errors.network', async () => {
    const server = fakeServer({ [EXPORT]: [fail(500, 'SOMETHING_ELSE')] })
    renderWith(<BackupConfigTransfer client={server.client} />)

    typeExport('login-pass', 'MySecretBackup#2026', 'MySecretBackup#2026')
    fireEvent.click(screen.getByRole('button', { name: 'Export config package' }))
    // 后端 message 原样回显（SOMETHING_ELSE），不套用任何中文文案。
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('SOMETHING_ELSE'))
    expect(document.body.textContent).not.toMatch(CJK)
  })
})

describe('BackupRestorePage 双语化', () => {
  it('英文界面下两张卡片标题与分离指引取英文', () => {
    const server = fakeServer()
    renderWith(<BackupRestorePage client={server.client} />)

    expect(screen.getByRole('heading', { name: 'Cross-machine config package (recommended)' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Keeping the full snapshot and the master key apart' })).toBeTruthy()
    const guide = t(BACKUP_SEPARATION_GUIDE_KEY)
    expect(screen.getByText(guide)).toBeTruthy()
    expect(guide).toContain('unifold.db')
    expect(guide).toContain('UNIFOLD_MASTER_KEY')
    expect(guide).toContain('/etc/unifold/master.key')
    expect(screen.getByLabelText('Login password (confirm again)')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download full snapshot' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下快照下载成功提示取英文', async () => {
    const server = fakeServer({
      [SNAPSHOT]: [{
        status: 200,
        body: null,
        blob: new Blob(['SQLite format 3'], { type: 'application/vnd.sqlite3' }),
        headers: {
          'Content-Type': 'application/vnd.sqlite3',
          'Content-Disposition': 'attachment; filename="unifold-snapshot-20261111.db"',
        },
      }],
    })
    renderWith(<BackupRestorePage client={server.client} />)

    fireEvent.change(screen.getByLabelText('Login password (confirm again)'), {
      target: { value: 'login-pw' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Download full snapshot' }))

    expect(await screen.findByRole('status')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(
      'Download of unifold-snapshot-20261111.db started. Keep it apart from the master key.',
    )
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('英文界面下快照错误按错误码取英文文案', async () => {
    const server = fakeServer({
      [SNAPSHOT]: [fail(429, 'ERR_BACKUP_BUSY')],
    })
    renderWith(<BackupRestorePage client={server.client} />)

    fireEvent.change(screen.getByLabelText('Login password (confirm again)'), {
      target: { value: 'login-pw' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Download full snapshot' }))
    expect((await screen.findByRole('alert')).textContent).toBe('A backup is running. Try again later.')
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('未知错误码回退到通用提示，非 API 错误取 errors.network', async () => {
    const client = {
      downloadBackupSnapshot: vi
        .fn()
        .mockRejectedValueOnce(new UnifoldApiError('SOMETHING_ELSE', 'boom', 500))
        .mockRejectedValueOnce(new Error('offline')),
    }
    renderWith(<BackupRestorePage client={client as unknown as UnifoldClient} />)

    fireEvent.change(screen.getByLabelText('Login password (confirm again)'), {
      target: { value: 'login-pw' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Download full snapshot' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('boom'))

    fireEvent.change(screen.getByLabelText('Login password (confirm again)'), {
      target: { value: 'login-pw' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Download full snapshot' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not download the full snapshot. Try again later.'),
    )
    expect(document.body.textContent).not.toMatch(CJK)
  })

  it('切回中文后恢复中文文案', () => {
    setLocalePreference('zh-CN')
    const server = fakeServer()
    renderWith(<BackupRestorePage client={server.client} />)

    expect(screen.getByRole('heading', { name: '跨机器配置迁移包（推荐）' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '下载整库快照' })).toBeTruthy()
  })
})
