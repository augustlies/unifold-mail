import type { Folder } from '@unifold/shared'
import { ChevronDown } from 'lucide-react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import type { MailSelection } from './Sidebar'
import { Button } from './ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'

const PRIMARY_ROLE_ORDER = ['inbox', 'sent', 'drafts', 'junk', 'trash'] as const

const FOLDER_ROLE_KEYS: Record<string, string> = {
  inbox: 'mail.list.roleInbox',
  sent: 'mail.list.roleSent',
  drafts: 'mail.list.roleDrafts',
  trash: 'mail.list.roleTrash',
  junk: 'mail.list.roleJunk',
  archive: 'mail.list.roleArchive',
  all: 'mail.list.roleAll',
  important: 'mail.list.roleImportant',
  starred: 'mail.list.roleStarred',
}

/** 返回单个文件夹的本地化基础显示名（已知角色走词典，自定义走 display_name || remote_name）。 */
export function folderLabel(folder: Folder): string {
  const key = FOLDER_ROLE_KEYS[folder.role]
  return folder.role !== 'custom' && key ? t(key) : (folder.display_name || folder.remote_name)
}

/** 计算同一账户内各文件夹的显示名，保证返回 Map 的值两两不同。 */
export function folderDisplayNames(folders: Folder[]): Map<string, string> {
  const names = new Map<string, string>()
  const counts = new Map<string, number>()

  for (const folder of folders) {
    const base = folderLabel(folder)
    names.set(folder.id, base)
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }

  for (const folder of folders) {
    const current = names.get(folder.id)!
    if ((counts.get(current) ?? 0) > 1 && folder.role === 'custom') {
      names.set(folder.id, folder.remote_name)
    }
  }

  const finalCounts = new Map<string, number>()
  for (const name of names.values()) {
    finalCounts.set(name, (finalCounts.get(name) ?? 0) + 1)
  }

  const used = new Set<string>()
  for (const folder of folders) {
    let candidate = names.get(folder.id)!
    if ((finalCounts.get(candidate) ?? 0) > 1 || used.has(candidate)) {
      candidate = `${candidate}（${folder.remote_name}）`
    }
    used.add(candidate)
    names.set(folder.id, candidate)
  }

  return names
}

export interface SplitFolderTabsResult {
  primary: Folder[]
  moreNonEmpty: Folder[]
  moreEmpty: Folder[]
}

/** 将文件夹拆为主标签（inbox/sent/drafts/junk/trash）与「更多」（非空 / 空文件夹）。 */
export function splitFolderTabs(folders: Folder[]): SplitFolderTabsResult {
  const primary: Folder[] = []
  const primaryIds = new Set<string>()

  for (const role of PRIMARY_ROLE_ORDER) {
    const match = folders.find((f) => f.role === role)
    if (match) {
      primary.push(match)
      primaryIds.add(match.id)
    }
  }

  const moreNonEmpty: Folder[] = []
  const moreEmpty: Folder[] = []
  for (const folder of folders) {
    if (primaryIds.has(folder.id)) continue
    if (folder.total_count === 0 && folder.unread_count === 0) {
      moreEmpty.push(folder)
    } else {
      moreNonEmpty.push(folder)
    }
  }

  return { primary, moreNonEmpty, moreEmpty }
}

export interface FolderTabsProps {
  folders: Folder[]
  selection: MailSelection
  onSelect: (selection: MailSelection) => void
  accountLabel?: string
  className?: string
}

/** 单邮箱顶部的横向文件夹标签栏（主标签 + 「更多」下拉）。 */
export function FolderTabs({ folders, selection, onSelect, accountLabel, className }: FolderTabsProps) {
  if (folders.length === 0) return null

  const names = folderDisplayNames(folders)
  const { primary, moreNonEmpty, moreEmpty } = splitFolderTabs(folders)
  const moreFolders = [...moreNonEmpty, ...moreEmpty]
  const activeFolder = folders.find((f) => f.id === selection.folderId)
  const activeInMore = moreFolders.find((f) => f.id === selection.folderId)

  const selectFolder = (folder: Folder) => {
    onSelect({ accountId: folder.account_id, folderRole: folder.role, folderId: folder.id })
  }

  return (
    <div className={cn('flex items-center gap-1.5 border-b border-border/70 px-4 py-1.5', className)}>
      {/* 内凹暖釉瓷槽：主标签与「更多」共用一条槽，激活项在槽上凸起成白瓷片。 */}
      <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.08)]">
        <Tabs
          value={activeFolder?.id ?? ''}
          onValueChange={(id) => {
            const target = primary.find((f) => f.id === id)
            if (target) selectFolder(target)
          }}
          className="min-w-0 flex-1"
        >
          <TabsList
            aria-label={accountLabel ? t('mail.folderTabs.label', { name: accountLabel }) : undefined}
            className="h-auto w-full justify-start gap-0.5 overflow-x-auto bg-transparent p-0 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {primary.map((folder) => {
              const active = selection.folderId === folder.id
              const label = names.get(folder.id) ?? folder.remote_name
              return (
                <TabsTrigger
                  key={folder.id}
                  value={folder.id}
                  aria-current={active ? 'page' : undefined}
                  className="min-h-10 shrink-0 gap-1.5 rounded-md px-2.5 text-[13px] data-[state=active]:font-semibold"
                >
                  <span>{label}</span>
                  {folder.unread_count > 0 ? (
                    <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                      {folder.unread_count > 99 ? '99+' : folder.unread_count}
                    </span>
                  ) : null}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>

        {moreFolders.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={cn(
                  'min-h-10 shrink-0 gap-1 rounded-md px-2.5 text-[13px]',
                  activeInMore
                    ? 'bg-porcelain-raised font-semibold text-foreground shadow-porcelain-btn'
                    : 'text-muted-foreground hover:bg-card/70',
                )}
              >
                <span>
                  {activeInMore
                    ? `${t('mail.folderTabs.more')} · ${names.get(activeInMore.id) ?? activeInMore.remote_name}`
                    : t('mail.folderTabs.more')}
                </span>
                <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
              {moreNonEmpty.map((folder) => (
                <DropdownMenuItem
                  key={folder.id}
                  onSelect={() => selectFolder(folder)}
                  className={cn(selection.folderId === folder.id && 'bg-selected font-semibold')}
                >
                  <span className="flex-1 truncate">{names.get(folder.id) ?? folder.remote_name}</span>
                  {folder.unread_count > 0 ? (
                    <span className="ml-2 text-xs tabular-nums text-muted-foreground">
                      {folder.unread_count > 99 ? '99+' : folder.unread_count}
                    </span>
                  ) : null}
                </DropdownMenuItem>
              ))}
              {moreEmpty.length > 0 ? (
                <>
                  {moreNonEmpty.length > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                      {t('mail.folderTabs.emptyGroup')}
                    </DropdownMenuLabel>
                    {moreEmpty.map((folder) => (
                      <DropdownMenuItem
                        key={folder.id}
                        onSelect={() => selectFolder(folder)}
                        className={cn(
                          'text-muted-foreground',
                          selection.folderId === folder.id && 'bg-selected font-semibold text-foreground',
                        )}
                      >
                        <span className="flex-1 truncate">{names.get(folder.id) ?? folder.remote_name}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  )
}
