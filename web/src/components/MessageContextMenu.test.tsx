// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { MessageContextMenu } from './MessageContextMenu'
import { MessageList } from './MessageList'

const ACCOUNT = {
  id: 'acc-1',
  email_address: 'me@example.com',
  display_name: 'Me',
  color: '#2f6fed',
} as unknown as Account

function makeMessage(role: string): MessageSummary {
  return {
    id: `msg-${role}`,
    account_id: 'acc-1',
    folder_id: `fld-${role}`,
    thread_id: `thr-${role}`,
    from_address: 'sender@example.com',
    from_name: 'Sender',
    subject: 'Test Subject',
    snippet: 'Snippet',
    received_at: 1_700_000_000_000,
    sent_at: 1_700_000_000_000,
    is_read: false,
    is_starred: false,
    has_attachments: false,
    thread_count: 1,
    locations: [{ account_id: 'acc-1', folder_id: `fld-${role}`, folder_role: role }],
  } as unknown as MessageSummary
}

function makeClient(recategorizeImpl = vi.fn().mockResolvedValue({ ok: true, target: 'junk', rule_saved: true })) {
  return {
    listMessages: vi.fn().mockImplementation(async () => ({
      messages: [makeMessage('inbox')],
      total: 1,
      next_cursor: '',
      engine: 'fts5',
    })),
    recategorizeMessage: recategorizeImpl,
  } as unknown as UnifoldClient
}

describe('MessageContextMenu 右键改分类与记住规则', () => {
  afterEach(() => {
    cleanup()
    setLocalePreference('system')
  })

  it('only offers 取消垃圾邮件 for junk and calls the dedicated action', async () => {
    setLocalePreference('zh-CN')
    const markMessageNotJunk = vi.fn().mockResolvedValue({ message_id: 'msg-junk', moved: true, rule_removed: true })
    const recategorizeMessage = vi.fn()
    const client = { markMessageNotJunk, recategorizeMessage } as unknown as UnifoldClient
    const qc = new QueryClient()
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    const onFeedback = vi.fn()
    const props = { client, point: { x: 100, y: 100 }, onClose: vi.fn(), onFeedback }
    const menu = (role: string) => (
      <QueryClientProvider client={qc}>
        <MessageContextMenu {...props} message={makeMessage(role)} />
      </QueryClientProvider>
    )
    const view = render(menu('inbox'))
    await screen.findByRole('menuitem', { name: '垃圾邮件' })
    expect(screen.queryByRole('menuitem', { name: '取消垃圾邮件' })).toBeNull()
    view.rerender(menu('junk'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '取消垃圾邮件' }))
    await waitFor(() => expect(onFeedback).toHaveBeenCalledWith({ kind: 'success', text: '已移回收件箱' }))
    expect(markMessageNotJunk).toHaveBeenCalledWith('msg-junk')
    expect(recategorizeMessage).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['sender-rules'] })
  })

  it('右键行弹出菜单、勾选框默认勾上并显示发件人地址；点「垃圾邮件」调 recategorizeMessage(id, {target: junk, remember: true})', async () => {
    setLocalePreference('zh-CN')
    const recategorize = vi.fn().mockResolvedValue({ ok: true, target: 'junk', rule_saved: true })
    const client = makeClient(recategorize)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <MessageList
          client={client}
          accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-inbox' }}
          searchQuery=""
          remoteSearch={false}
          unreadOnly={false}
          activeThreadId={null}
          onSelectThread={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const rowBtn = await screen.findByRole('button', { name: /Test Subject/ })
    fireEvent.contextMenu(rowBtn, { clientX: 120, clientY: 160 })

    expect(await screen.findByText('改分类')).toBeTruthy()
    expect(screen.getByText('移动到')).toBeTruthy()
    // 磨砂玻璃浮层 + 150ms 柔和缩放入场；危险项用钧红字色。
    const menu = screen.getByRole('menu')
    expect(menu.className).toContain('porcelain-glass')
    expect(menu.className).toContain('data-[state=open]:[animation-duration:150ms]')
    expect(screen.getByRole('menuitem', { name: '垃圾邮件' }).querySelector('span')?.className).toContain('text-destructive')
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent?.trim())
    expect(items).toEqual(['重要', '订阅推广', '账单订单', '验证码', '其他', '垃圾邮件'])
    const checkbox = screen.getByRole('menuitemcheckbox', { name: /sender@example\.com/ })
    expect(checkbox.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('menuitem', { name: '垃圾邮件' }))
    await waitFor(() => {
      expect(recategorize).toHaveBeenCalledWith('msg-inbox', { target: 'junk', remember: true })
    })
  })

  it('取消勾选后 remember 为 false', async () => {
    setLocalePreference('zh-CN')
    const recategorize = vi.fn().mockResolvedValue({ ok: true, target: 'promo', rule_saved: false })
    const client = makeClient(recategorize)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <MessageList
          client={client}
          accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-inbox' }}
          searchQuery=""
          remoteSearch={false}
          unreadOnly={false}
          activeThreadId={null}
          onSelectThread={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const rowBtn = await screen.findByRole('button', { name: /Test Subject/ })
    fireEvent.contextMenu(rowBtn, { clientX: 100, clientY: 100 })

    const checkbox = await screen.findByRole('menuitemcheckbox', { name: /sender@example\.com/ })
    fireEvent.click(checkbox)
    expect(checkbox.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('menuitem', { name: '订阅推广' }))
    await waitFor(() => {
      expect(recategorize).toHaveBeenCalledWith('msg-inbox', { target: 'promo', remember: false })
    })
  })

  it('409 NO_JUNK_FOLDER 显示无垃圾邮件文件夹提示', async () => {
    setLocalePreference('zh-CN')
    const err = Object.assign(new Error('no junk folder'), { code: 'NO_JUNK_FOLDER', status: 409 })
    const recategorize = vi.fn().mockRejectedValue(err)
    const client = makeClient(recategorize)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <MessageList
          client={client}
          accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: 'fld-inbox' }}
          searchQuery=""
          remoteSearch={false}
          unreadOnly={false}
          activeThreadId={null}
          onSelectThread={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const rowBtn = await screen.findByRole('button', { name: /Test Subject/ })
    fireEvent.contextMenu(rowBtn, { clientX: 100, clientY: 100 })
    fireEvent.click(await screen.findByRole('menuitem', { name: '垃圾邮件' }))

    expect(await screen.findByText('这个邮箱在服务器上没有垃圾邮件文件夹')).toBeTruthy()
  })

  it('sent 文件夹里的信右键不弹菜单', async () => {
    setLocalePreference('zh-CN')
    const client = {
      listMessages: vi.fn().mockResolvedValue({
        messages: [makeMessage('sent')],
        total: 1,
        next_cursor: '',
        engine: 'fts5',
      }),
      recategorizeMessage: vi.fn(),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <MessageList
          client={client}
          accounts={[ACCOUNT]}
          selection={{ accountId: 'acc-1', folderRole: 'sent', folderId: 'fld-sent' }}
          searchQuery=""
          remoteSearch={false}
          unreadOnly={false}
          activeThreadId={null}
          onSelectThread={vi.fn()}
        />
      </QueryClientProvider>,
    )

    const rowBtn = await screen.findByRole('button', { name: /Test Subject/ })
    fireEvent.contextMenu(rowBtn, { clientX: 100, clientY: 100 })
    expect(screen.queryByText('改分类')).toBeNull()
  })
})
