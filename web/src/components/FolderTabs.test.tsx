// @vitest-environment jsdom
import type { Folder } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FolderTabs, folderDisplayNames, folderLabel, splitFolderTabs } from './FolderTabs'
import type { MailSelection } from './Sidebar'

function makeFolder(overrides: Partial<Folder> & { id: string; role: Folder['role']; remote_name: string }): Folder {
  return {
    user_id: 'u-1',
    account_id: 'acc-1',
    display_name: overrides.remote_name,
    unread_count: 0,
    total_count: 10,
    sync_enabled: true,
    uid_validity: 1,
    uid_next: 1,
    highest_modseq: 0,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  }
}

const GMAIL_FOLDERS: Folder[] = [
  makeFolder({ id: 'f-trash', role: 'trash', remote_name: '[Gmail]/已删除邮件' }),
  makeFolder({ id: 'f-inbox', role: 'inbox', remote_name: 'INBOX', unread_count: 3 }),
  makeFolder({ id: 'f-sent', role: 'sent', remote_name: '[Gmail]/已发邮件' }),
  makeFolder({ id: 'f-custom-sent', role: 'custom', remote_name: 'Sent', display_name: '已发送' }),
  makeFolder({ id: 'f-drafts', role: 'drafts', remote_name: '[Gmail]/草稿' }),
  makeFolder({ id: 'f-junk', role: 'junk', remote_name: '[Gmail]/垃圾邮件' }),
  makeFolder({ id: 'f-all', role: 'all', remote_name: '[Gmail]/所有邮件', sync_enabled: false }),
  makeFolder({ id: 'f-imp', role: 'important', remote_name: '[Gmail]/重要', sync_enabled: false }),
  makeFolder({ id: 'f-starred', role: 'custom', remote_name: '已加星标', display_name: '已加星标' }),
  makeFolder({ id: 'f-user', role: 'custom', remote_name: 'someone@example.com', display_name: 'someone@example.com' }),
]

const NETEASE_FOLDERS: Folder[] = [
  makeFolder({ id: 'n-inbox', role: 'inbox', remote_name: 'INBOX', unread_count: 2 }),
  makeFolder({ id: 'n-junk1', role: 'junk', remote_name: '垃圾邮件' }),
  makeFolder({ id: 'n-junk2', role: 'custom', remote_name: 'Junk', display_name: '垃圾邮件' }),
  makeFolder({ id: 'n-virus', role: 'custom', remote_name: '病毒文件夹', display_name: '病毒文件夹', total_count: 0, unread_count: 0 }),
]

function renderTabs(folders: Folder[], selection: MailSelection, onSelect = vi.fn()) {
  const qc = new QueryClient()
  return render(
    <QueryClientProvider client={qc}>
      <FolderTabs folders={folders} selection={selection} onSelect={onSelect} accountLabel="test@example.com" />
    </QueryClientProvider>,
  )
}

afterEach(cleanup)

describe('FolderTabs', () => {
  it('deduplicates display names within the same account', () => {
    const gmailNames = folderDisplayNames(GMAIL_FOLDERS)
    expect(gmailNames.get('f-sent')).toBe('已发送')
    expect(gmailNames.get('f-custom-sent')).toBe('Sent')
    expect(new Set(gmailNames.values()).size).toBe(GMAIL_FOLDERS.length)

    const neteaseNames = folderDisplayNames(NETEASE_FOLDERS)
    expect(neteaseNames.get('n-junk1')).toBe('垃圾邮件')
    expect(neteaseNames.get('n-junk2')).toBe('Junk')
    expect(new Set(neteaseNames.values()).size).toBe(NETEASE_FOLDERS.length)
  })

  it('splits primary tabs in fixed order and puts empty folders in moreEmpty', () => {
    const { primary, moreNonEmpty, moreEmpty } = splitFolderTabs(GMAIL_FOLDERS)
    expect(primary.map((f) => f.role)).toEqual(['inbox', 'sent', 'drafts', 'junk', 'trash'])
    expect(moreNonEmpty.map((f) => f.id)).toEqual(['f-custom-sent', 'f-all', 'f-imp', 'f-starred', 'f-user'])
    expect(moreEmpty).toEqual([])

    const neteaseSplit = splitFolderTabs(NETEASE_FOLDERS)
    expect(neteaseSplit.moreEmpty.map((f) => f.id)).toEqual(['n-virus'])
  })

  it('renders Gmail primary tabs without unsynced badges and handles tab selection', () => {
    const onSelect = vi.fn()
    renderTabs(GMAIL_FOLDERS, { accountId: 'acc-1', folderRole: 'inbox', folderId: 'f-inbox' }, onSelect)

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((el) => el.textContent)).toEqual(['收件箱3', '已发送', '草稿箱', '垃圾邮件', '废纸篓'])
    expect(screen.queryByText(/不单独同步|未同步/)).toBeNull()

    fireEvent.mouseDown(screen.getByRole('tab', { name: '已发送' }), { button: 0 })
    expect(onSelect).toHaveBeenCalledWith({ accountId: 'acc-1', folderRole: 'sent', folderId: 'f-sent' })
  })

  it('shows empty folder group in More dropdown and updates button label when selected', () => {
    const onSelect = vi.fn()
    const { rerender } = renderTabs(
      NETEASE_FOLDERS,
      { accountId: 'acc-1', folderRole: 'inbox', folderId: 'n-inbox' },
      onSelect,
    )

    fireEvent.keyDown(screen.getByRole('button', { name: '更多' }), { key: 'Enter' })
    expect(screen.getByText('空文件夹')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '病毒文件夹' }))
    expect(onSelect).toHaveBeenCalledWith({ accountId: 'acc-1', folderRole: 'custom', folderId: 'n-virus' })

    const qc = new QueryClient()
    rerender(
      <QueryClientProvider client={qc}>
        <FolderTabs
          folders={NETEASE_FOLDERS}
          selection={{ accountId: 'acc-1', folderRole: 'custom', folderId: 'n-virus' }}
          onSelect={onSelect}
          accountLabel="test@163.com"
        />
      </QueryClientProvider>,
    )
    expect(screen.getByRole('button', { name: '更多 · 病毒文件夹' })).toBeTruthy()
  })

  it('folderLabel translates known roles and falls back to display_name/remote_name for custom', () => {
    expect(folderLabel(makeFolder({ id: 'f-1', role: 'inbox', remote_name: 'INBOX', display_name: '' }))).toBe('收件箱')
    expect(folderLabel(makeFolder({ id: 'f-2', role: 'custom', remote_name: 'ArchiveOld', display_name: '旧归档' }))).toBe('旧归档')
    expect(folderLabel(makeFolder({ id: 'f-3', role: 'custom', remote_name: 'ArchiveOld', display_name: '' }))).toBe('ArchiveOld')
  })
})
