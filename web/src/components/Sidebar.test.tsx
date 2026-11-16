// @vitest-environment jsdom
import type { Account, Folder, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_MAIL_SELECTION, setMailSelection, useMailSelection } from '../hooks/useMailSelection'
import { Sidebar } from './Sidebar'

const ACCOUNT = {
  id: 'acc-1',
  user_id: 'user-1',
  email_address: 'alice@gmail.com',
  display_name: 'Alice',
  color: '#3b82f6',
  status: 'active',
  auth_type: 'password',
} as unknown as Account

const FOLDERS = [
  {
    id: 'f-inbox',
    account_id: 'acc-1',
    remote_name: 'INBOX',
    display_name: '收件箱',
    role: 'inbox',
    sync_enabled: true,
    unread_count: 2,
    total_count: 10,
  },
  {
    id: 'f-all',
    account_id: 'acc-1',
    remote_name: '[Gmail]/All Mail',
    display_name: '所有邮件',
    role: 'all',
    sync_enabled: false,
    unread_count: 0,
    total_count: 0,
  },
  {
    id: 'f-important',
    account_id: 'acc-1',
    remote_name: '[Gmail]/Important',
    display_name: '重要',
    role: 'important',
    sync_enabled: false,
    unread_count: 0,
    total_count: 0,
  },
  {
    id: 'f-custom',
    account_id: 'acc-1',
    remote_name: 'ArchiveOld',
    display_name: '旧归档',
    role: 'custom',
    sync_enabled: false,
    unread_count: 0,
    total_count: 0,
  },
] as unknown as Folder[]

function renderSidebar(overrides: Partial<UnifoldClient> = {}, onSelect = vi.fn()) {
  const client = {
    listFolders: vi.fn().mockResolvedValue({ folders: FOLDERS }),
    syncAccount: vi.fn().mockResolvedValue({ status: 'ok', message: 'the mailbox is up to date' }),
    ...overrides,
  } as unknown as UnifoldClient

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <Sidebar
        client={client}
        accounts={[ACCOUNT]}
        selection={{ accountId: 'all', folderRole: 'inbox', folderId: '' }}
        onSelect={onSelect}
      />
    </QueryClientProvider>,
  )

  return { client }
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('Sidebar', () => {
  it('手动同步成功后固定显示中文「同步完成」，不再显示后端英文 message', async () => {
    renderSidebar()

    const refreshBtn = await screen.findByRole('button', { name: /刷新.*Alice/i })
    fireEvent.click(refreshBtn)

    await waitFor(() => {
      expect(screen.getByText('同步完成')).toBeTruthy()
    })
    expect(screen.queryByText(/the mailbox is up to date/i)).toBeNull()
  })

  it('每个邮箱只占一行且不渲染文件夹树与「不单独同步」徽章', async () => {
    const onSelect = vi.fn()
    const { client } = renderSidebar({}, onSelect)

    const accountBtn = await screen.findByRole('button', { name: 'alice@gmail.com' })
    await waitFor(() => expect(client.listFolders).toHaveBeenCalled())
    expect(screen.queryByText('不单独同步')).toBeNull()
    expect(screen.queryByText('未同步')).toBeNull()
    expect(screen.queryByText('收件箱')).toBeNull()

    fireEvent.click(accountBtn)
    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith({ accountId: 'acc-1', folderRole: 'inbox', folderId: 'f-inbox' })
    })
  })

  it('侧栏不再渲染独立「标签」板块', async () => {
    renderSidebar()
    await screen.findByText('alice@gmail.com')
    expect(screen.queryByRole('heading', { name: '标签' })).toBeNull()
  })

  it('点击「聚合视图」与「我的邮箱」收起/展开按钮可独立折叠并持久化到 localStorage', async () => {
    renderSidebar()
    expect(screen.getByRole('button', { name: '所有收件箱' })).toBeTruthy()
    expect(screen.getByText('alice@gmail.com')).toBeTruthy()

    const collapseAggregate = screen.getByRole('button', { name: '收起聚合视图' })
    expect(collapseAggregate.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(collapseAggregate)

    expect(screen.queryByRole('button', { name: '所有收件箱' })).toBeNull()
    expect(screen.getByText('alice@gmail.com')).toBeTruthy()
    const expandAggregate = screen.getByRole('button', { name: '展开聚合视图' })
    expect(expandAggregate.getAttribute('aria-expanded')).toBe('false')
    expect(window.localStorage.getItem('unifold.web.sidebar.collapsed')).toBe('{"aggregate":true}')

    // 重新挂载后仍保持收起
    cleanup()
    renderSidebar()
    expect(screen.queryByRole('button', { name: '所有收件箱' })).toBeNull()
    expect(screen.getByRole('button', { name: '展开聚合视图' }).getAttribute('aria-expanded')).toBe('false')

    // 点击标题文字也能恢复展开
    fireEvent.click(screen.getByRole('button', { name: '聚合视图' }))
    expect(screen.getByRole('button', { name: '所有收件箱' })).toBeTruthy()

    // 「我的邮箱」独立折叠
    fireEvent.click(screen.getByRole('button', { name: '收起我的邮箱' }))
    expect(screen.queryByText('alice@gmail.com')).toBeNull()
    expect(screen.getByRole('button', { name: '所有收件箱' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '展开我的邮箱' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('聚合视图不再含验证码；智能分类五项顺序与卡片菜单一致，验证码仍打开取码页', async () => {
    const onSelect = vi.fn()
    renderSidebar({}, onSelect)

    const aggregate = document.getElementById('sidebar-section-aggregate')!
    expect(within(aggregate).queryByRole('button', { name: '验证码' })).toBeNull()

    const smart = document.getElementById('sidebar-section-smart')!
    const labels = Array.from(smart.querySelectorAll('button')).map((b) => b.textContent?.trim())
    expect(labels).toEqual(['重要', '订阅推广', '账单订单', '验证码', '其他'])

    fireEvent.click(within(smart).getByRole('button', { name: '验证码' }))
    expect(onSelect).toHaveBeenCalledWith({ accountId: 'all', folderRole: 'codes', folderId: '' })

    fireEvent.click(within(smart).getByRole('button', { name: '重要' }))
    expect(onSelect).toHaveBeenCalledWith({ accountId: 'all', folderRole: '', folderId: '', category: 'important' })

    fireEvent.click(within(smart).getByRole('button', { name: '其他' }))
    expect(onSelect).toHaveBeenCalledWith({ accountId: 'all', folderRole: '', folderId: '', category: 'other' })
  })

  it('ScrollArea 强制块级布局防止横向溢出，三个分组收起按钮均存在且 aria-expanded 正确', () => {
    const { container } = (() => {
      const client = {
        listFolders: vi.fn().mockResolvedValue({ folders: FOLDERS }),
        syncAccount: vi.fn().mockResolvedValue({ status: 'ok' }),
      } as unknown as UnifoldClient
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      })
      return render(
        <QueryClientProvider client={queryClient}>
          <Sidebar
            client={client}
            accounts={[ACCOUNT]}
            selection={{ accountId: 'all', folderRole: 'inbox', folderId: '' }}
            onSelect={vi.fn()}
          />
        </QueryClientProvider>,
      )
    })()

    const scrollAreaRoot = container.querySelector('nav > div')
    expect(scrollAreaRoot?.className).toContain('[&_[data-radix-scroll-area-viewport]>div]:!block')

    for (const name of ['收起聚合视图', '收起智能分类', '收起我的邮箱']) {
      const btn = screen.getByRole('button', { name })
      expect(btn).toBeTruthy()
      expect(btn.getAttribute('aria-expanded')).toBe('true')
    }
  })

  it('配合真实 useMailSelection 依次点击智能分类，aria-pressed 跟随切换', () => {
    window.history.replaceState({}, '', '/')
    setMailSelection(DEFAULT_MAIL_SELECTION)

    const client = {
      listFolders: vi.fn().mockResolvedValue({ folders: FOLDERS }),
      syncAccount: vi.fn().mockResolvedValue({ status: 'ok' }),
    } as unknown as UnifoldClient
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    function Harness() {
      const [selection, setSelection] = useMailSelection()
      return (
        <QueryClientProvider client={queryClient}>
          <Sidebar client={client} accounts={[ACCOUNT]} selection={selection} onSelect={setSelection} />
        </QueryClientProvider>
      )
    }

    render(<Harness />)

    const importantBtn = screen.getByRole('button', { name: '重要' })
    const promoBtn = screen.getByRole('button', { name: '订阅推广' })
    const billingBtn = screen.getByRole('button', { name: '账单订单' })
    const otherBtn = screen.getByRole('button', { name: '其他' })

    fireEvent.click(importantBtn)
    expect(importantBtn.getAttribute('aria-pressed')).toBe('true')
    expect(promoBtn.getAttribute('aria-pressed')).toBe('false')
    expect(billingBtn.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(promoBtn)
    expect(importantBtn.getAttribute('aria-pressed')).toBe('false')
    expect(promoBtn.getAttribute('aria-pressed')).toBe('true')
    expect(billingBtn.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(billingBtn)
    expect(importantBtn.getAttribute('aria-pressed')).toBe('false')
    expect(promoBtn.getAttribute('aria-pressed')).toBe('false')
    expect(billingBtn.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(otherBtn)
    expect(billingBtn.getAttribute('aria-pressed')).toBe('false')
    expect(otherBtn.getAttribute('aria-pressed')).toBe('true')
  })

  it('按保存的 sidebar_order 顺序渲染聚合视图与我的邮箱', async () => {
    const getPreferences = vi.fn().mockResolvedValue({
      locale: 'zh-CN',
      sidebar_order: {
        aggregate: ['sent', 'inbox'],
        accounts: ['acc-2', 'acc-1'],
      },
    })
    renderSidebar({ getPreferences })

    await waitFor(() => {
      const aggSection = document.getElementById('sidebar-section-aggregate')!
      const aggButtons = Array.from(aggSection.querySelectorAll('button[aria-pressed]')).map((b) => b.textContent?.trim())
      expect(aggButtons.slice(0, 2)).toEqual(['已发送', '所有收件箱'])
    })
  })

  it('键盘拖动后调用 updatePreferences 保存新顺序', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.scrollBy = vi.fn()
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const row = this.classList?.contains('group/sortable') ? this : this.closest?.('.group\\/sortable')
      const parent = row?.parentElement
      const idx = row && parent ? Array.from(parent.children).indexOf(row) : 0
      const top = Math.max(0, idx) * 32
      return { top, bottom: top + 32, left: 0, right: 200, width: 200, height: 32, x: 0, y: top, toJSON: () => ({}) } as DOMRect
    })
    const getPreferences = vi.fn().mockResolvedValue({
      locale: 'zh-CN',
      sidebar_order: { aggregate: ['inbox', 'starred', 'sent', 'drafts', 'archive', 'junk', 'trash'], accounts: ['acc-1'] },
    })
    const updatePreferences = vi.fn().mockResolvedValue({
      locale: 'zh-CN',
      sidebar_order: { aggregate: ['starred', 'inbox', 'sent', 'drafts', 'archive', 'junk', 'trash'], accounts: ['acc-1'] },
    })
    renderSidebar({ getPreferences, updatePreferences })

    await waitFor(() => expect(getPreferences).toHaveBeenCalled())
    const handle = screen.getByRole('button', { name: '拖动排序：所有收件箱' })
    handle.focus()
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.keyDown(document, { key: 'ArrowDown', code: 'ArrowDown' })
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.keyDown(document, { key: ' ', code: 'Space' })

    await waitFor(() => {
      expect(updatePreferences).toHaveBeenCalledWith({
        sidebar_order: expect.objectContaining({
          aggregate: ['starred', 'inbox', 'sent', 'drafts', 'archive', 'junk', 'trash'],
        }),
      })
    })
    rectSpy.mockRestore()
  })
})
