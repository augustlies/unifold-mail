import type { FolderList, MessageList, MessageSummary } from '@unifold/shared'
import { QueryClient, type InfiniteData } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { applyBatchActionToCache } from './batchCache'

function makeMessage(overrides: Partial<MessageSummary> = {}): MessageSummary {
  return {
    id: 'msg-1',
    account_id: 'acc-1',
    folder_id: 'fld-inbox',
    thread_id: 'thr-1',
    subject: '测试主题',
    from_name: '发件人',
    from_address: 'sender@example.com',
    snippet: '摘要',
    is_read: false,
    is_starred: true,
    has_attachments: false,
    sent_at: 1_700_000_000,
    received_at: 1_700_000_000,
    ...overrides,
  } as MessageSummary
}

describe('applyBatchActionToCache', () => {
  it('取消星标后已加星标列表立刻少一封且 flagged 文件夹计数减 1', () => {
    const qc = new QueryClient()
    const msg = makeMessage({ id: 'msg-1', is_starred: true, is_read: false })
    const starredData: InfiniteData<MessageList> = {
      pageParams: [undefined],
      pages: [{ messages: [msg], total: 1, next_cursor: '' }],
    }
    const folders: FolderList = {
      total: 1,
      folders: [
        {
          id: 'fld-flagged',
          account_id: 'acc-1',
          name: '已加星标',
          role: 'flagged' as FolderList['folders'][number]['role'],
          unread_count: 1,
          total_count: 1,
          sync_enabled: true,
          sync_days: 30,
        } as unknown as FolderList['folders'][number],
      ],
    }

    qc.setQueryData(['messages', { starred: true }], starredData)
    qc.setQueryData(['folders'], folders)

    applyBatchActionToCache(qc, ['msg-1'], 'unstar')

    const updatedList = qc.getQueryData<InfiniteData<MessageList>>(['messages', { starred: true }])
    expect(updatedList?.pages[0]?.messages).toHaveLength(0)
    expect(updatedList?.pages[0]?.total).toBe(0)

    const updatedFolders = qc.getQueryData<FolderList>(['folders'])
    expect(updatedFolders?.folders[0]?.total_count).toBe(0)
    expect(updatedFolders?.folders[0]?.unread_count).toBe(0)
  })

  it('混入非分页缓存时跳过，不崩且正常分页缓存仍更新', () => {
    const qc = new QueryClient()
    const msg = makeMessage({ id: 'msg-1', is_read: false })
    qc.setQueryData(['messages', { folderRole: 'inbox' }], {
      pages: [{ messages: [msg], total: 1, next_cursor: '' }],
      pageParams: [''],
    })
    qc.setQueryData(['messages', 'verification-codes'], { codes: [{ code: '934509' }] })
    qc.setQueryData(['messages', 'malformed-pages'], { pages: { 0: { messages: [] } } })
    qc.setQueryData(['messages', 'malformed-messages'], { pages: [{ messages: undefined }] })

    expect(() => applyBatchActionToCache(qc, ['msg-1'], 'mark_read')).not.toThrow()

    const updated = qc.getQueryData<InfiniteData<MessageList>>(['messages', { folderRole: 'inbox' }])
    expect(updated?.pages[0]?.messages[0]?.is_read).toBe(true)
    expect(qc.getQueryData(['messages', 'verification-codes'])).toEqual({ codes: [{ code: '934509' }] })
  })
})
