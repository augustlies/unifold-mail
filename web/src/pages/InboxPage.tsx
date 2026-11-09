import type { UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { MessageList } from '../components/MessageList'
import { SearchBar } from '../components/SearchBar'
import { Sidebar, type MailSelection } from '../components/Sidebar'

export interface InboxPageProps {
  client: UnifoldClient
}

const DEFAULT_SELECTION: MailSelection = { accountId: 'all', folderRole: 'inbox', folderId: '' }

/** 右侧详情区插槽：M2-T11 会在这里接入 ThreadReader。 */
function ThreadPlaceholder({ threadId }: { threadId: string | null }) {
  return (
    <aside aria-label="邮件详情" className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
      {threadId ? (
        <>
          <p className="font-medium text-slate-700">已选中会话</p>
          <p className="mt-1 break-all text-xs text-slate-500">{threadId}</p>
        </>
      ) : (
        <p>从左侧列表选择一封邮件，即可在这里阅读完整对话。</p>
      )}
    </aside>
  )
}

/** 统一收件箱：左侧导航 + 顶部搜索 + 去重会话列表 + 详情插槽。 */
export function InboxPage({ client }: InboxPageProps) {
  const [selection, setSelection] = useState<MailSelection>(DEFAULT_SELECTION)
  const [searchQuery, setSearchQuery] = useState('')
  const [remoteSearch, setRemoteSearch] = useState(false)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)

  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: () => client.listAccounts(),
    staleTime: 15_000,
  })

  const list = accounts.data?.accounts ?? []

  function select(next: MailSelection) {
    setSelection(next)
    setActiveThreadId(null)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]">
      <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
        {accounts.isError ? (
          <p role="alert" className="px-2 py-1 text-xs text-red-600">邮箱列表加载失败</p>
        ) : null}
        <Sidebar client={client} accounts={list} selection={selection} onSelect={select} />
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <SearchBar query={searchQuery} unreadOnly={unreadOnly} remoteSearch={remoteSearch}
          onQueryChange={(next) => { setSearchQuery(next); setRemoteSearch(false) }}
          onUnreadOnlyChange={setUnreadOnly}
          onRemoteSearch={() => setRemoteSearch(true)} />
        <MessageList client={client} accounts={list} selection={selection}
          searchQuery={searchQuery} remoteSearch={remoteSearch} unreadOnly={unreadOnly}
          activeThreadId={activeThreadId} onSelectThread={setActiveThreadId} />
      </div>

      <ThreadPlaceholder threadId={activeThreadId} />
    </div>
  )
}
