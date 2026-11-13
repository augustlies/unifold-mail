// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import type { Account, BatchActionType, Folder, MessageList, MessageSummary, ParsedEvent, ThreadDetail, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActionToolbar } from './ActionToolbar'
import { MailNavPanel } from './MailNavPanel'
import { InboxPage } from '../pages/InboxPage'

const NOW = Math.floor(Date.now() / 1000)

function makeAccount(id: string, email: string): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: email, color: '#EA4335', provider_code: 'custom', auth_type: 'password',
    imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls', imap_username: email, send_imap_id: false, receive_only: false,
    smtp_host: '', smtp_port: 465, smtp_security: 'tls', smtp_username: '', key_version: 1, sync_days: 30, sync_enabled: true,
    status: 'active', last_error: '', last_synced_at: NOW, created_at: NOW, updated_at: NOW,
  }
}

function makeFolder(id: string, accountId: string, role: Folder['role'], name: string, unread: number): Folder {
  return {
    id, user_id: 'u1', account_id: accountId, remote_name: name, display_name: name, role,
    sync_enabled: true, uid_validity: 1, uid_next: 10, highest_modseq: 10,
    unread_count: unread, total_count: 10, created_at: NOW, updated_at: NOW,
  }
}

function makeMessage(id: string, subject: string, isRead = false, isStarred = false): MessageSummary {
  return {
    id, user_id: 'u1', account_id: 'acc-1', folder_id: 'f-inbox', remote_uid: 1, modseq: 1,
    message_id: `<${id}@example.test>`, x_gm_msgid: '', x_gm_thrid: '', thread_id: `thr-${id}`,
    in_reply_to: '', references_header: '', subject, from_name: '发件人',
    from_address: 'sender@example.test', to_json: '[]', cc_json: '[]', bcc_json: '[]',
    reply_to_json: '[]', snippet: `${subject} 摘要`, body_fetched: true, is_read: isRead,
    is_starred: isStarred, is_answered: false, is_draft: false, has_attachments: false,
    attachment_names: '', size_bytes: 512, sent_at: NOW - 60, received_at: NOW - 60,
    created_at: NOW, updated_at: NOW,
    locations: [{ account_id: 'acc-1', folder_id: 'f-inbox', folder_role: 'inbox' }],
    thread_count: 1,
  }
}

afterEach(cleanup)

describe('ActionToolbar 组件操作按钮、二次确认与键盘快捷键', () => {
  const messages = [
    makeMessage('m-1', '第一封未读', false, false),
    makeMessage('m-2', '第二封已读', true, false),
  ]
  const folders = [
    makeFolder('f-inbox', 'acc-1', 'inbox', '收件箱', 1),
    makeFolder('f-archive', 'acc-1', 'archive', '归档箱', 0),
  ]

  it('点击全选、标已读/未读、星标/取消星标、归档、移入废纸篓与移动文件夹触发对应动作', () => {
    const onToggleSelectAll = vi.fn()
    const onAction = vi.fn()

    render(
      <ActionToolbar
        messages={messages}
        selectedIds={['m-1', 'm-2']}
        folderRole="inbox"
        folders={folders}
        onToggleSelectAll={onToggleSelectAll}
        onAction={onAction}
      />,
    )

    expect(screen.getByTestId('selected-count').textContent).toContain('已选 2 封')
    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    expect(onToggleSelectAll).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '标为已读' }))
    expect(onAction).toHaveBeenLastCalledWith('mark_read', undefined, ['m-1', 'm-2'])

    fireEvent.click(screen.getByRole('button', { name: '标为未读' }))
    expect(onAction).toHaveBeenLastCalledWith('mark_unread', undefined, ['m-1', 'm-2'])

    fireEvent.click(screen.getByRole('button', { name: '加星标' }))
    expect(onAction).toHaveBeenLastCalledWith('star', undefined, ['m-1', 'm-2'])

    fireEvent.click(screen.getByRole('button', { name: '取消星标' }))
    expect(onAction).toHaveBeenLastCalledWith('unstar', undefined, ['m-1', 'm-2'])

    fireEvent.click(screen.getByRole('button', { name: '归档' }))
    expect(onAction).toHaveBeenLastCalledWith('archive', undefined, ['m-1', 'm-2'])

    fireEvent.click(screen.getByRole('button', { name: '移入废纸篓' }))
    expect(onAction).toHaveBeenLastCalledWith('trash', undefined, ['m-1', 'm-2'])

    fireEvent.keyDown(screen.getByRole('button', { name: '移动到文件夹' }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: '归档' }))
    expect(onAction).toHaveBeenLastCalledWith('move', 'f-archive', ['m-1', 'm-2'])

    // 收件箱视图下不显示「永久删除」
    expect(screen.queryByRole('button', { name: '永久删除' })).toBeNull()
  })

  it('仅在 trash 或 junk 视图下显示「永久删除」，且必须经过二次确认才执行', () => {
    const onAction = vi.fn()

    const { rerender } = render(
      <ActionToolbar
        messages={messages}
        selectedIds={['m-1']}
        folderRole="trash"
        onToggleSelectAll={() => {}}
        onAction={onAction}
      />,
    )

    const delBtn = screen.getByRole('button', { name: '永久删除' })
    fireEvent.click(delBtn)
    expect(onAction).not.toHaveBeenCalled()
    expect(screen.getByText('确认彻底删除且不可恢复？')).toBeTruthy()

    // 点击取消可撤回确认框
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('确认彻底删除且不可恢复？')).toBeNull()

    // 再次点击并确认永久删除
    fireEvent.click(screen.getByRole('button', { name: '永久删除' }))
    fireEvent.click(screen.getByRole('button', { name: '确认永久删除' }))
    expect(onAction).toHaveBeenCalledWith('delete_permanently', undefined, ['m-1'])

    // junk 视图同样支持永久删除
    rerender(
      <ActionToolbar
        messages={messages}
        selectedIds={['m-1']}
        folderRole="junk"
        onToggleSelectAll={() => {}}
        onAction={onAction}
      />,
    )
    expect(screen.getByRole('button', { name: '永久删除' })).toBeTruthy()
  })

  it('支持键盘快捷键 e / # / r / s，并在输入框聚焦时自动禁用', () => {
    const onAction = vi.fn()

    render(
      <div>
        <input aria-label="搜索输入框" />
        <ActionToolbar
          messages={messages}
          selectedIds={['m-1']}
          folderRole="inbox"
          onToggleSelectAll={() => {}}
          onAction={onAction}
        />
      </div>,
    )

    fireEvent.keyDown(window, { key: 'e' })
    expect(onAction).toHaveBeenLastCalledWith('archive', undefined, ['m-1'])

    fireEvent.keyDown(window, { key: '#' })
    expect(onAction).toHaveBeenLastCalledWith('trash', undefined, ['m-1'])

    fireEvent.keyDown(window, { key: 'r' })
    expect(onAction).toHaveBeenLastCalledWith('mark_read', undefined, ['m-1'])

    fireEvent.keyDown(window, { key: 's' })
    expect(onAction).toHaveBeenLastCalledWith('star', undefined, ['m-1'])

    // 在输入框中敲击快捷键不会触发整理操作
    onAction.mockClear()
    const input = screen.getByLabelText('搜索输入框')
    fireEvent.keyDown(input, { key: 'e' })
    fireEvent.keyDown(input, { key: '#' })
    fireEvent.keyDown(input, { key: 'r' })
    fireEvent.keyDown(input, { key: 's' })
    expect(onAction).not.toHaveBeenCalled()
  })
})

describe('InboxPage 乐观更新（Optimistic UI）、失败回滚与 SSE 实时同步', () => {
  function createHarness() {
    let sseCallback: ((event: ParsedEvent) => void) | null = null
    let resolveBatch: ((val: unknown) => void) | null = null
    let rejectBatch: ((err: Error) => void) | null = null

    const msg1 = makeMessage('m-1', '待整理发票通知', false, false)
    const msg2 = makeMessage('m-2', '周会纪要', false, false)

    const client = {
      listAccounts: vi.fn().mockResolvedValue({
        accounts: [makeAccount('acc-1', 'me@gmail.com')],
        total: 1,
      }),
      listFolders: vi.fn().mockResolvedValue({
        folders: [
          makeFolder('f-inbox', 'acc-1', 'inbox', '收件箱', 2),
          makeFolder('f-archive', 'acc-1', 'archive', '归档箱', 0),
        ],
        total: 2,
      }),
      listMessages: vi.fn().mockResolvedValue({
        messages: [msg1, msg2],
        next_cursor: '',
        total: 2,
      } satisfies MessageList),
      getThread: vi.fn().mockResolvedValue({
        thread_id: 'thr-m-1',
        messages: [{ message: msg1, body_plain: '正文', body_html: '<p>正文</p>', attachments: [] }],
      } satisfies ThreadDetail),
      attachmentDownloadUrl: vi.fn().mockReturnValue('/dl'),
      syncAccount: vi.fn(),
      batchAction: vi.fn().mockImplementation(
        (_ids: string[], _action: BatchActionType) =>
          new Promise((resolve, reject) => {
            resolveBatch = resolve
            rejectBatch = reject
          }),
      ),
      subscribeEvents: vi.fn().mockImplementation((onEvent: (event: ParsedEvent) => void) => {
        sseCallback = onEvent
        return { close: vi.fn(), active: true }
      }),
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MailNavPanel client={client as unknown as UnifoldClient} highlight />
        <InboxPage client={client as unknown as UnifoldClient} />
      </QueryClientProvider>,
    )

    return {
      client,
      queryClient,
      emitSSE: (event: ParsedEvent) => sseCallback?.(event),
      resolveBatch: (val: unknown) => resolveBatch?.(val),
      rejectBatch: (err: Error) => rejectBatch?.(err),
    }
  }

  it('乐观更新：点击归档瞬间从列表移除邮件并扣减未读数；请求失败时自动回滚快照并显示错误提示', async () => {
    const harness = createHarness()

    expect(await screen.findByText('待整理发票通知')).toBeTruthy()
    expect(await screen.findByText('2')).toBeTruthy() // 文件夹未读徽章 2

    // 全选 2 封未读邮件后点击「归档」
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(screen.getByTestId('selected-count').textContent).toContain('已选 2 封')

    // 侧栏聚合视图也有「归档」，限定在整理操作栏里点击
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: '归档' }))

    // 后端 Promise 尚未 resolve，UI 已乐观移除邮件并更新总数
    await waitFor(() => {
      expect(screen.queryByText('待整理发票通知')).toBeNull()
      expect(screen.queryByText('周会纪要')).toBeNull()
    })
    expect(screen.getByText('共 0 封')).toBeTruthy()

    // 模拟后端请求失败：自动回滚至原先 2 封邮件与未读数，并展示错误提示
    await act(async () => {
      harness.rejectBatch(new Error('IMAP 服务器连接超时'))
    })

    expect(await screen.findByText('待整理发票通知')).toBeTruthy()
    expect(screen.getByText('周会纪要')).toBeTruthy()
    expect(screen.getByText('共 2 封')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('IMAP 服务器连接超时')
  })

  it('SSE 实时事件：收到 message.updated 时实时增量更新已读状态与文件夹未读数', async () => {
    const harness = createHarness()

    const senderEl = await screen.findByText('待整理发票通知')
    expect(senderEl).toBeTruthy()
    expect(await screen.findByText('2')).toBeTruthy()

    // 模拟另一台设备通过 SSE 推送 message.updated 将 m-1 标为已读
    await act(async () => {
      harness.emitSSE({
        type: 'message.updated',
        data: {
          type: 'message.updated',
          at: new Date().toISOString(),
          data: { message_ids: ['m-1'], action: 'mark_read' },
        },
      })
    })

    // 缓存中 m-1 的 is_read 立即变为 true，未读数从 2 降为 1
    await waitFor(() => {
      expect(screen.getByText('1')).toBeTruthy()
    })

    // 收到 account.status 时更新账号状态，收到 message.new 与 resync_required 时触发刷新
    await act(async () => {
      harness.emitSSE({
        type: 'account.status',
        data: {
          type: 'account.status',
          account_id: 'acc-1',
          at: new Date().toISOString(),
          data: { status: 'syncing' },
        },
      })
      harness.emitSSE({
        type: 'message.new',
        data: {
          type: 'message.new',
          account_id: 'acc-1',
          thread_id: 'thr-m-1',
          at: new Date().toISOString(),
        },
      })
      harness.emitSSE({
        type: 'resync_required',
        data: {
          type: 'resync_required',
          at: new Date().toISOString(),
        },
      })
    })

    await waitFor(() => {
      expect(harness.client.listMessages.mock.calls.length).toBeGreaterThan(1)
    })
  })

  it('移动菜单按邮箱分组、去重并本地化系统文件夹，跨邮箱多选时禁用并提示原因', () => {
    const accounts = [makeAccount('acc-1', 'a@example.test'), makeAccount('acc-2', 'b@example.test')]
    const msgA = makeMessage('m-a', 'A'), msgB = { ...makeMessage('m-b', 'B'), account_id: 'acc-2' }
    const folders = [makeFolder('f-1-arch', 'acc-1', 'archive', 'Archive', 0), makeFolder('f-1-dup', 'acc-1', 'custom', '归档', 0), makeFolder('f-2-arch', 'acc-2', 'archive', 'Archive', 0)]
    const { rerender } = render(<ActionToolbar messages={[msgA, msgB]} selectedIds={['m-a']} folderRole="inbox" folders={folders} accounts={accounts} onToggleSelectAll={() => {}} onAction={vi.fn()} />)
    fireEvent.keyDown(screen.getByRole('button', { name: '移动到文件夹' }), { key: 'Enter' })
    expect(screen.getByText('a@example.test')).toBeTruthy(); expect(screen.queryByText('b@example.test')).toBeNull(); expect(screen.getAllByRole('menuitem', { name: '归档' })).toHaveLength(1)
    rerender(<ActionToolbar messages={[msgA, msgB]} selectedIds={['m-a', 'm-b']} folderRole="inbox" folders={folders} accounts={accounts} onToggleSelectAll={() => {}} onAction={vi.fn()} />)
    expect(screen.getByText('选中的邮件来自不同邮箱，不能一起移动')).toBeTruthy()
  })
})
