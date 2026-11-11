import { useState } from 'react'
import { t } from '../appI18n'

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
      <input type="search" aria-label={t('mail.search.inputLabel')} placeholder={t('mail.search.placeholder')}
        value={draft} onChange={(event) => setDraft(event.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20" />
      <button type="submit"
        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500">
        {t('mail.search.submit')}
      </button>
      <label className="flex items-center gap-1.5 text-sm text-slate-600">
        <input type="checkbox" checked={unreadOnly} aria-label={t('mail.search.unreadOnly')}
          onChange={(event) => onUnreadOnlyChange(event.target.checked)} />
        {t('mail.search.unreadOnly')}
      </label>
      {trimmed ? (
        <button type="button" onClick={onRemoteSearch} disabled={remoteSearch}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-60">
          {remoteSearch ? t('mail.search.remoteSearching') : t('mail.search.remoteSearch')}
        </button>
      ) : null}
    </form>
  )
}
