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
 * 外观（M8-P08）：36px 内凹温润白瓷搜索槽，占位符 `--faint`（对比度 ≥ 4.5:1），
 * 聚焦浮现 `--ring` 青花焦点环，清除按钮为柔和暖瓷小图标按钮。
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
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden="true" strokeWidth={1.75}
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
          <Input type="search" aria-label={t('mail.search.inputLabel')} placeholder={t('mail.search.placeholder')}
            value={draft} onChange={(event) => setDraft(event.target.value)}
            className="h-9 rounded-md pl-8 pr-8 text-[13px] placeholder:text-faint [&::-ms-clear]:hidden [&::-webkit-search-cancel-button]:appearance-none" />
          {draft ? (
            <button type="button" aria-label={t('mail.search.clear')}
              onClick={() => { setDraft(''); onQueryChange('') }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-faint transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <X aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
        <Button type="submit" variant="outline" size="sm" className="h-9 shrink-0 rounded-md px-3 text-[13px]">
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
