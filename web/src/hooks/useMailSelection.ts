import { useSyncExternalStore } from 'react'
import type { MailSelection, SmartCategory } from '../components/Sidebar'

const VALID_CATEGORIES = new Set<SmartCategory>(['important', 'promo', 'billing', 'otp', 'other'])

function parseCategory(raw: string | null): SmartCategory | undefined {
  return raw && VALID_CATEGORIES.has(raw as SmartCategory) ? (raw as SmartCategory) : undefined
}

export const DEFAULT_MAIL_SELECTION: MailSelection = {
  accountId: 'all',
  folderRole: 'inbox',
  folderId: '',
}

const listeners = new Set<() => void>()
let cachedSearch: string | null = null
let cachedSelection: MailSelection = DEFAULT_MAIL_SELECTION

/** 从 URL 查询串恢复邮箱与文件夹选中状态；缺省回落到全部收件箱。 */
export function readMailSelectionFromUrl(search: string): MailSelection {
  const params = new URLSearchParams(search)
  const accountId = params.get('box') || 'all'
  const category = parseCategory(params.get('cat'))
  const rawRole = params.get('role')
  const folderRole = rawRole !== null ? rawRole : category ? '' : 'inbox'
  const folderId = params.get('fid') || ''
  return category ? { accountId, folderRole, folderId, category } : { accountId, folderRole, folderId }
}

function sameSelection(a: MailSelection, b: MailSelection): boolean {
  return (
    a.accountId === b.accountId &&
    a.folderRole === b.folderRole &&
    a.folderId === b.folderId &&
    (a.category ?? '') === (b.category ?? '')
  )
}

function writeMailSelectionToUrl(next: MailSelection) {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  const isDefault =
    next.accountId === 'all' &&
    next.folderRole === 'inbox' &&
    next.folderId === '' &&
    !next.category
  if (isDefault) {
    url.searchParams.delete('box')
    url.searchParams.delete('role')
    url.searchParams.delete('fid')
    url.searchParams.delete('cat')
  } else {
    url.searchParams.set('box', next.accountId)
    url.searchParams.set('role', next.folderRole)
    if (next.folderId) {
      url.searchParams.set('fid', next.folderId)
    } else {
      url.searchParams.delete('fid')
    }
    if (next.category) {
      url.searchParams.set('cat', next.category)
    } else {
      url.searchParams.delete('cat')
    }
  }
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

function getSnapshot(): MailSelection {
  const search = typeof window !== 'undefined' ? window.location.search : ''
  if (cachedSearch !== search) {
    cachedSearch = search
    const parsed = readMailSelectionFromUrl(search)
    if (!sameSelection(cachedSelection, parsed)) {
      cachedSelection = parsed
    }
  }
  return cachedSelection
}

function getServerSnapshot(): MailSelection {
  return DEFAULT_MAIL_SELECTION
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onPopState = () => {
    cachedSearch = null
    getSnapshot()
    for (const cb of listeners) cb()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('popstate', onPopState)
  }
  return () => {
    listeners.delete(listener)
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', onPopState)
    }
  }
}

export function setMailSelection(next: MailSelection): void {
  writeMailSelectionToUrl(next)
  cachedSearch = typeof window !== 'undefined' ? window.location.search : ''
  if (!sameSelection(cachedSelection, next)) {
    cachedSelection = next
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useMailSelection(): [MailSelection, (next: MailSelection) => void] {
  const selection = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  return [selection, setMailSelection]
}
