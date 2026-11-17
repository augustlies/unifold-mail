// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeServer as settingsServer, renderSettings } from '../testing/settingsPageKit'
import { t } from '../appI18n'
import { BACKUP_SEPARATION_GUIDE_KEY, BackupRestorePage } from './BackupRestorePage'

type Reply = { status: number; body: unknown; blob?: Blob; headers?: Record<string, string> }

const SNAPSHOT_PATH = '/api/v1/system/backup/snapshot'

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
    if (reply.blob) {
      return new Response(reply.blob, { status: reply.status, headers: reply.headers })
    }
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  return { client, calls }
}

function renderPage(client: UnifoldClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <BackupRestorePage client={client} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('BackupRestorePage 备份与恢复页', () => {
  it('渲染两张卡片标题与主密钥分离指引原文', () => {
    const server = fakeServer()
    renderPage(server.client)

    expect(screen.getByText('跨机器配置迁移包（推荐）')).toBeTruthy()
    expect(screen.getByText('整库快照与主密钥分离备份说明')).toBeTruthy()
    const guide = t(BACKUP_SEPARATION_GUIDE_KEY)
    expect(screen.getByText(guide)).toBeTruthy()
    // 指引必须同时点名数据库文件与两处主密钥来源。
    expect(guide).toContain('unifold.db')
    expect(guide).toContain('UNIFOLD_MASTER_KEY')
    expect(guide).toContain('/etc/unifold/master.key')
    expect(guide).toContain('缺一不可')
  })

  it('卡片一嵌入跨机器配置迁移包表单（导出与导入区都在）', () => {
    const server = fakeServer()
    renderPage(server.client)

    expect(screen.getByRole('heading', { name: '导出配置迁移包' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '导入配置迁移包' })).toBeTruthy()
    expect(screen.getByLabelText('登录密码（再次确认）')).toBeTruthy()
    expect(screen.getByLabelText('备份包文件')).toBeTruthy()
  })

  it('快照区是密码表单，不再有直接指向快照接口的链接', () => {
    const server = fakeServer()
    renderPage(server.client)

    expect(screen.queryByRole('link', { name: '下载整库快照' })).toBeNull()
    const password = screen.getByLabelText('登录密码（再次确认）') as HTMLInputElement
    expect(password.type).toBe('password')
    expect(password.getAttribute('autocomplete')).toBe('current-password')
    expect(screen.getByRole('button', { name: '下载整库快照' })).toBeTruthy()
  })

  it('提交密码后 POST 快照接口、带 CSRF 头并保存返回的 blob', async () => {
    const createObjectURL = vi.fn(() => 'blob:snapshot')
    const revokeObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const server = fakeServer({
      [`POST ${SNAPSHOT_PATH}`]: [{
        status: 200,
        body: null,
        blob: new Blob(['SQLite format 3'], { type: 'application/vnd.sqlite3' }),
        headers: {
          'Content-Type': 'application/vnd.sqlite3',
          'Content-Disposition': 'attachment; filename="unifold-snapshot-20261111-101500.db"',
        },
      }],
    })
    renderPage(server.client)

    const password = screen.getByLabelText('登录密码（再次确认）') as HTMLInputElement
    fireEvent.change(password, { target: { value: 'login-pw' } })
    fireEvent.click(screen.getByRole('button', { name: '下载整库快照' }))

    expect(await screen.findByText(/已开始下载 unifold-snapshot-20261111-101500\.db/)).toBeTruthy()
    expect(server.calls).toEqual([`POST ${SNAPSHOT_PATH}`])
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:snapshot')
    expect(click).toHaveBeenCalledTimes(1)
    // 密码提交后立刻清空，不留在界面上。
    expect(password.value).toBe('')
  })

  it('密码错误时提示「当前登录密码不正确」并清空输入', async () => {
    const server = fakeServer({
      [`POST ${SNAPSHOT_PATH}`]: [{
        status: 401,
        body: { data: null, error: { code: 'INVALID_CREDENTIALS', message: 'invalid password' } },
      }],
    })
    renderPage(server.client)

    const password = screen.getByLabelText('登录密码（再次确认）') as HTMLInputElement
    fireEvent.change(password, { target: { value: 'wrong-pw' } })
    fireEvent.click(screen.getByRole('button', { name: '下载整库快照' }))

    expect((await screen.findByRole('alert')).textContent).toBe('当前登录密码不正确。')
    expect(password.value).toBe('')
  })

  it('另一个备份任务进行中时提示「正在备份，请稍后再试」', async () => {
    const server = fakeServer({
      [`POST ${SNAPSHOT_PATH}`]: [{
        status: 429,
        body: { data: null, error: { code: 'ERR_BACKUP_BUSY', message: 'busy' } },
      }],
    })
    renderPage(server.client)

    fireEvent.change(screen.getByLabelText('登录密码（再次确认）'), { target: { value: 'login-pw' } })
    fireEvent.click(screen.getByRole('button', { name: '下载整库快照' }))

    expect((await screen.findByRole('alert')).textContent).toBe('正在备份，请稍后再试。')
  })
})

describe('设置页「数据与备份」分组', () => {
  it('分组里有配置迁移包与整库快照两行，默认不挂载备份表单', () => {
    renderSettings(settingsServer().client)

    const group = screen.getByTestId('settings-group-data')
    expect(within(group).getByRole('heading', { name: '数据与备份' })).toBeTruthy()
    expect(within(group).getByRole('button', { name: /配置迁移包/ })).toBeTruthy()
    expect(within(group).getByRole('button', { name: /整库快照/ })).toBeTruthy()
    expect(screen.queryByText('整库快照与主密钥分离备份说明')).toBeNull()
  })

  it('?tab=backup 直达定位并高亮「数据与备份」分组，URL 保持不变', () => {
    window.history.replaceState(null, '', '/?tab=backup')
    renderSettings(settingsServer().client)

    expect(screen.getByTestId('settings-group-data').dataset.highlighted).toBe('true')
    expect(window.location.search).toBe('?tab=backup')
  })

  it('点「整库快照」与「配置迁移包」行打开各自对话框并同步 URL', async () => {
    renderSettings(settingsServer().client)

    fireEvent.click(screen.getByRole('button', { name: /整库快照/ }))
    const snapshot = await screen.findByRole('dialog', { name: '整库快照' })
    expect(within(snapshot).getByText(/必须分开保管/)).toBeTruthy()
    expect(window.location.search).toBe('?tab=backupSnapshot')
    fireEvent.keyDown(snapshot, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(window.location.search).toBe('?tab=data')

    fireEvent.click(screen.getByRole('button', { name: /配置迁移包/ }))
    const transfer = await screen.findByRole('dialog', { name: '配置迁移包' })
    expect(within(transfer).getByRole('heading', { name: '导出配置迁移包' })).toBeTruthy()
    expect(within(transfer).getByRole('heading', { name: '导入配置迁移包' })).toBeTruthy()
  })
})
