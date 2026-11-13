// @vitest-environment jsdom
import type { Account, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCompose } from '../hooks/useCompose'
import { buildComposeInitialState } from '../lib/composeInit'
import { MobileMailNav } from './MobileMailNav'
import { Sidebar } from './Sidebar'

const accounts: Account[] = [
  {
    id: 'acc-1',
    user_id: 'u1',
    email_address: 'me@example.com',
    display_name: 'Me',
    color: '#3b82f6',
    provider_code: 'generic',
    auth_type: 'password',
    imap_host: 'imap.example.com',
    imap_port: 993,
    imap_security: 'tls',
    smtp_host: 'smtp.example.com',
    smtp_port: 465,
    smtp_security: 'tls',
    receive_only: false,
    status: 'active',
    last_error: '',
    last_synced_at: 0,
    created_at: 1,
    updated_at: 1,
  },
] as unknown as Account[]

function fakeClient(): UnifoldClient {
  return {
    getPreferences: vi.fn().mockResolvedValue({ locale: 'zh-CN', sidebar_order: { aggregate: [], accounts: [] } }),
    listFolders: vi.fn().mockResolvedValue({ folders: [] }),
    listMessages: vi.fn().mockResolvedValue({ messages: [], next_cursor: '', total: 0 }),
  } as unknown as UnifoldClient
}

describe('ComposeEntry 写邮件入口', () => {
  afterEach(() => {
    cleanup()
    useCompose.getState().close()
  })

  it('侧栏写邮件按钮打开 new 模式', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <Sidebar
          client={fakeClient()}
          accounts={accounts}
          selection={{ accountId: 'acc-1', folderRole: 'inbox', folderId: '' }}
          onSelect={vi.fn()}
        />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '写邮件' }))
    const state = useCompose.getState()
    expect(state.open).toBe(true)
    expect(state.mode).toBe('new')
    expect(state.seq).toBeGreaterThan(0)
    const twoAccounts = [
      ...accounts,
      { ...accounts[0], id: 'acc-2', email_address: 'second@example.com', display_name: 'Second' },
    ] as unknown as Account[]
    expect(buildComposeInitialState(state.mode, state.detail, twoAccounts, 'acc-2').fromAccountId).toBe('acc-2')
  })

  it('手机邮件列表页右下角浮动写邮件按钮存在且可打开 new 模式', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MobileMailNav
          client={fakeClient()}
          accounts={accounts}
          selection={{ accountId: 'all', folderRole: 'inbox', folderId: '' }}
          onSelect={vi.fn()}
          activeThreadId=""
          onSelectThread={vi.fn()}
          searchQuery=""
          remoteSearch={false}
          unreadOnly={false}
        />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '所有收件箱' }))
    const btn = screen.getByRole('button', { name: '写邮件' })
    expect(btn).toBeTruthy()
    fireEvent.click(btn)
    expect(useCompose.getState().open).toBe(true)
    expect(useCompose.getState().mode).toBe('new')
  })
})
