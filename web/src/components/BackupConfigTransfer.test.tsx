// @vitest-environment jsdom
import { UnifoldClient, type BackupPackage } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackupConfigTransfer } from './BackupConfigTransfer'

type Reply = { status: number; body: unknown }

const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })
const fail = (status: number, code: string): Reply => ({
  status, body: { data: null, error: { code, message: code } },
})

const EXPORT = 'POST /api/v1/system/backup/export'
const IMPORT = 'POST /api/v1/system/backup/import'

const PACKAGE: BackupPackage = {
  format: 'unifold-backup-v1',
  kdf: 'argon2id',
  salt: 'c2FsdA==',
  nonce: 'bm9uY2U=',
  ciphertext: 'Y2lwaGVydGV4dA==',
}

const EXPORTED = { filename: 'unifold-config-20261111.unifold.enc', package: PACKAGE }

/** 按「方法 路径」排队回复；队里只剩一个时重复使用。 */
function setup(routes: Record<string, Reply[]>) {
  const calls: Array<{ key: string; body: unknown }> = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const queue = routes[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    return new Response(JSON.stringify(reply.body), {
      status: reply.status, headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <BackupConfigTransfer client={client} />
    </QueryClientProvider>,
  )
  return { calls, invalidate }
}

function typeExport(current: string, backup: string, confirm: string) {
  fireEvent.change(screen.getByLabelText('当前登录密码'), { target: { value: current } })
  fireEvent.change(screen.getByLabelText('备份密码（导出用）'), { target: { value: backup } })
  fireEvent.change(screen.getByLabelText('确认备份密码'), { target: { value: confirm } })
}

function exportButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /导出配置迁移包/ }) as HTMLButtonElement
}

function importButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /导入并恢复邮箱/ }) as HTMLButtonElement
}

function pickFile(content: string, name = 'backup.enc') {
  const file = new File([content], name, { type: 'application/json' })
  fireEvent.change(screen.getByLabelText('备份包文件'), { target: { files: [file] } })
}

let createdUrls: string[] = []
let revokedUrls: string[] = []
let clicked: Array<{ href: string; download: string }> = []

beforeEach(() => {
  createdUrls = []
  revokedUrls = []
  clicked = []
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:mock/${createdUrls.length}`
    createdUrls.push(url)
    return url
  })
  URL.revokeObjectURL = vi.fn((url: string) => { revokedUrls.push(url) })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.href, download: this.download })
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('BackupConfigTransfer 导出区', () => {
  it('备份密码不足 8 位时就地提示并禁用导出按钮', () => {
    setup({})
    typeExport('login-pass', 'short', 'short')
    expect(screen.getByRole('alert').textContent).toBe('备份密码至少 8 个字符。')
    expect(exportButton().disabled).toBe(true)
  })

  it('两次备份密码不一致时就地提示并禁用导出按钮', () => {
    setup({})
    typeExport('login-pass', 'longenough1', 'longenough2')
    expect(screen.getByRole('alert').textContent).toBe('两次输入的备份密码不一致。')
    expect(exportButton().disabled).toBe(true)
  })

  it('导出成功后按返回的 filename 触发下载并清空三个密码框', async () => {
    const t = setup({ [EXPORT]: [ok(EXPORTED)] })
    typeExport('login-pass', 'MySecretBackup#2026', 'MySecretBackup#2026')
    expect(exportButton().disabled).toBe(false)
    fireEvent.click(exportButton())

    await waitFor(() => expect(clicked).toHaveLength(1))
    expect(t.calls).toEqual([{
      key: EXPORT,
      body: { current_password: 'login-pass', backup_password: 'MySecretBackup#2026' },
    }])
    expect(createdUrls).toHaveLength(1)
    expect(clicked[0]).toEqual({ href: createdUrls[0], download: EXPORTED.filename })
    expect(revokedUrls).toEqual(createdUrls)
    expect((screen.getByLabelText('当前登录密码') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('备份密码（导出用）') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('确认备份密码') as HTMLInputElement).value).toBe('')
    expect(screen.getByRole('status').textContent).toContain(EXPORTED.filename)
  })

  it('当前登录密码错误时提示 INVALID_CREDENTIALS 文案且不下载', async () => {
    setup({ [EXPORT]: [fail(401, 'INVALID_CREDENTIALS')] })
    typeExport('wrong-pass', 'MySecretBackup#2026', 'MySecretBackup#2026')
    fireEvent.click(exportButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('当前登录密码不正确。'))
    expect(clicked).toHaveLength(0)
  })
})

describe('BackupConfigTransfer 导入区', () => {
  it('文件不是有效备份包时就地提示且不发请求', async () => {
    const t = setup({})
    pickFile('not json at all')
    fireEvent.change(screen.getByLabelText('备份密码（导入用）'), { target: { value: 'MySecretBackup#2026' } })
    fireEvent.click(importButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('文件不是有效的备份包。'))
    expect(t.calls).toHaveLength(0)
  })

  it('JSON 结构缺字段时同样视为无效备份包', async () => {
    const t = setup({})
    pickFile(JSON.stringify({ format: 'unifold-backup-v1' }))
    fireEvent.change(screen.getByLabelText('备份密码（导入用）'), { target: { value: 'MySecretBackup#2026' } })
    fireEvent.click(importButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('文件不是有效的备份包。'))
    expect(t.calls).toHaveLength(0)
  })

  it('导入成功显示恢复/跳过计数与 AI 令牌提示，并让 accounts 查询失效', async () => {
    const t = setup({
      [IMPORT]: [ok({ imported: 3, skipped: ['old@example.com'], agent_tokens_not_restored: 2 })],
    })
    pickFile(JSON.stringify(PACKAGE))
    fireEvent.change(screen.getByLabelText('备份密码（导入用）'), { target: { value: 'MySecretBackup#2026' } })
    fireEvent.click(importButton())

    await waitFor(() => expect(screen.getAllByRole('status')).toHaveLength(2))
    expect(t.calls).toEqual([{
      key: IMPORT,
      body: { backup_password: 'MySecretBackup#2026', package: PACKAGE },
    }])
    const notices = screen.getAllByRole('status').map((node) => node.textContent)
    expect(notices[0]).toBe('已恢复 3 个邮箱，跳过 1 个（已存在）。')
    expect(notices[1]).toBe('备份包内有 2 个 AI 令牌未恢复，AI 令牌需在新机器重新签发。')
    expect(t.invalidate).toHaveBeenCalledWith({ queryKey: ['accounts'] })
  })

  it('没有 AI 令牌时不显示重新签发提示', async () => {
    setup({ [IMPORT]: [ok({ imported: 1, skipped: [], agent_tokens_not_restored: 0 })] })
    pickFile(JSON.stringify(PACKAGE))
    fireEvent.change(screen.getByLabelText('备份密码（导入用）'), { target: { value: 'MySecretBackup#2026' } })
    fireEvent.click(importButton())
    await waitFor(() => expect(screen.getAllByRole('status')).toHaveLength(1))
    expect(screen.getByRole('status').textContent).toBe('已恢复 1 个邮箱，跳过 0 个（已存在）。')
  })

  it('ERR_BACKUP_DECRYPT_FAILED 时提示备份密码不正确', async () => {
    setup({ [IMPORT]: [fail(400, 'ERR_BACKUP_DECRYPT_FAILED')] })
    pickFile(JSON.stringify(PACKAGE))
    fireEvent.change(screen.getByLabelText('备份密码（导入用）'), { target: { value: 'WrongBackupPass' } })
    fireEvent.click(importButton())
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('备份密码不正确，或备份包已损坏，无法解密。'),
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('备份密码不足 8 位时禁用导入按钮', () => {
    setup({})
    pickFile(JSON.stringify(PACKAGE))
    fireEvent.change(screen.getByLabelText('备份密码（导入用）'), { target: { value: 'short' } })
    expect(importButton().disabled).toBe(true)
  })

  it('文件选择使用中文化按钮与状态文本，选择后显示文件名', () => {
    setup({})
    expect(screen.getByRole('button', { name: '选择文件' })).toBeTruthy()
    expect(screen.getByText('未选择文件')).toBeTruthy()
    expect(screen.queryByText(/No file chosen/i)).toBeNull()
    pickFile(JSON.stringify(PACKAGE), 'my-backup.enc')
    expect(screen.getByText('my-backup.enc')).toBeTruthy()
  })
})
