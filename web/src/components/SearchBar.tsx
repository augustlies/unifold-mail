import { useState } from 'react'

export interface SearchBarProps {
  query: string
  unreadOnly: boolean
  remoteSearch: boolean
  onQueryChange: (query: string) => void
  onUnreadOnlyChange: (unreadOnly: boolean) => void
  onRemoteSearch: () => void
}

/**
 * 顶部搜索栏：任意长度关键词（1–2 字走限定范围扫描，≥3 字走 FTS5 trigram）、
 * 未读筛选，以及「未找到？穿透搜索远端服务器」入口。
 */
export function SearchBar({
  query, unreadOnly, remoteSearch, onQueryChange, onUnreadOnlyChange, onRemoteSearch,
}: SearchBarProps) {
  const [draft, setDraft] = useState(query)
  const trimmed = draft.trim()

  return (
    <form role="search" className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
      onSubmit={(event) => {
        event.preventDefault()
        onQueryChange(trimmed)
      }}>
      <input type="search" aria-label="搜索邮件" placeholder="搜索主题、发件人或正文…"
        value={draft} onChange={(event) => setDraft(event.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20" />
      <button type="submit"
        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500">
        搜索
      </button>
      <label className="flex items-center gap-1.5 text-sm text-slate-600">
        <input type="checkbox" checked={unreadOnly} aria-label="只看未读"
          onChange={(event) => onUnreadOnlyChange(event.target.checked)} />
        只看未读
      </label>
      {trimmed ? (
        <button type="button" onClick={onRemoteSearch} disabled={remoteSearch}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-60">
          {remoteSearch ? '已穿透远端搜索' : '未找到？点击穿透搜索远端服务器历史邮件'}
        </button>
      ) : null}
    </form>
  )
}
