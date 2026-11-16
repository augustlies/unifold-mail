import type { UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { t } from '../appI18n'
import { useMailSelection } from '../hooks/useMailSelection'
import { Sidebar, type MailSelection } from './Sidebar'
import { Skeleton } from './ui/skeleton'

export interface MailNavPanelProps {
  client: UnifoldClient
  highlight: boolean
  hideCompose?: boolean
  inlineScroll?: boolean
  onPicked?: () => void
}

const INACTIVE_SELECTION: MailSelection = {
  accountId: '__inactive__',
  folderRole: '__inactive__',
  folderId: '',
}

/** 邮箱列表加载中：与侧栏邮箱瓷行同高（44px）的 Skeleton，圆片与服务商图标同尺寸。 */
function SidebarSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-0.5 px-2 py-1">
      {[0, 1].map((key) => (
        <div key={key} className="flex h-11 items-center gap-2.5">
          <Skeleton className="h-7 w-7 shrink-0 rounded-full" />
          <Skeleton className="h-3.5 flex-1 rounded-sm" />
        </div>
      ))}
    </div>
  )
}

/** 桌面左栏常驻的邮箱导航块（聚合视图 + 我的邮箱）。 */
export function MailNavPanel({ client, highlight, hideCompose = false, inlineScroll = false, onPicked }: MailNavPanelProps) {
  const [selection, setSelection] = useMailSelection()
  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: () => client.listAccounts(),
    staleTime: 15_000,
  })

  const handleSelect = (next: MailSelection) => {
    setSelection(next)
    onPicked?.()
  }

  return (
    <div className={inlineScroll ? 'flex min-w-0 flex-col' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>
      {accounts.isError ? (
        <p role="alert" className="px-2 pb-1 pt-0.5 text-xs text-destructive">
          {t('mail.inbox.accountsLoadFailed')}
        </p>
      ) : null}
      {accounts.isLoading ? <SidebarSkeleton /> : null}
      <Sidebar
        client={client}
        accounts={accounts.data?.accounts ?? []}
        selection={highlight ? selection : INACTIVE_SELECTION}
        hideCompose={hideCompose}
        inlineScroll={inlineScroll}
        onSelect={handleSelect}
      />
    </div>
  )
}
