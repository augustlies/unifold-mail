import { Search, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { t } from '../appI18n'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Label } from './ui/label'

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
 * 外观照 search-desktop 设计稿：32px 高、`--bg` 底的搜索框，前置 lucide `Search` 图标。
 */
export function SearchBar({
  query, unreadOnly, remoteSearch, onQueryChange, onUnreadOnlyChange, onRemoteSearch,
}: SearchBarProps) {
  const [draft, setDraft] = useState(query)
  const [searchEmpty, setSearchEmpty] = useState(true)
  const trimmed = draft.trim()
  const unreadId = `search-unread-${useId()}`

  useEffect(() => {
    setDraft(query)
  }, [query])

  useEffect(() => {
    const onClear = () => {
      setDraft('')
      onQueryChange('')
    }
    const onEmpty = (event: Event) => {
      const detail = (event as CustomEvent<{ empty: boolean }>).detail
      if (detail && typeof detail.empty === 'boolean') setSearchEmpty(detail.empty)
    }
    window.addEventListener('unifold:clear-search', onClear)
    window.addEventListener('unifold:search-empty', onEmpty)
    return () => {
      window.removeEventListener('unifold:clear-search', onClear)
      window.removeEventListener('unifold:search-empty', onEmpty)
    }
  }, [onQueryChange])

  return (
    <form role="search" className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        onQueryChange(trimmed)
      }}>
      <div className="flex items-center gap-2">
        <div className="v7-search-field relative min-w-0 flex-1 lg:flex lg:items-center">
          <Search aria-hidden="true" strokeWidth={1.75}
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={t('mail.search.inputLabel')} placeholder={t('mail.search.placeholder')}
            value={draft} onChange={(event) => setDraft(event.target.value)}
            className="h-8 border-transparent bg-background pl-8 pr-7 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-input lg:h-full lg:border-0 lg:bg-transparent lg:focus-visible:ring-0" />
          {draft ? (
            <button type="button" aria-label={t('mail.search.clear')}
              onClick={() => { setDraft(''); onQueryChange('') }}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <X aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
        <Button type="submit" variant="outline" size="sm" className="lg:h-[34px] lg:rounded-[10px] lg:px-3 lg:text-xs">
          {t('mail.search.submit')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1.5">
          <Checkbox id={unreadId} checked={unreadOnly} aria-label={t('mail.search.unreadOnly')}
            onCheckedChange={(checked) => onUnreadOnlyChange(checked === true)} />
          <Label htmlFor={unreadId} className="text-[13px] font-normal text-muted-foreground">
            {t('mail.search.unreadOnly')}
          </Label>
        </div>
        {trimmed && (searchEmpty || remoteSearch) ? (
          <Button type="button" variant="ghost" size="sm" onClick={onRemoteSearch} disabled={remoteSearch}
            className="ml-auto h-7 px-2 text-muted-foreground">
            {remoteSearch ? t('mail.search.remoteSearching') : t('mail.search.remoteSearch')}
          </Button>
        ) : null}
      </div>
    </form>
  )
}
