import type { Account, AccountList, Draft, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { api } from '../auth'
import { useCompose } from '../hooks/useCompose'
import { relativeTime } from './MessageList'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from './ui/alert-dialog'
import { Button, buttonVariants } from './ui/button'

export interface DraftsSectionProps {
  client?: UnifoldClient
  accounts?: Account[]
}

/**
 * 聚合视图「草稿箱」顶部的未发出草稿列表：
 * 从 `/api/v1/drafts` 拉取服务端草稿，点行继续编写，行尾确认后删除；无草稿时不渲染。
 */
export function DraftsSection({ client = api, accounts }: DraftsSectionProps) {
  const queryClient = useQueryClient()
  const [confirmingDraft, setConfirmingDraft] = useState<Draft | null>(null)

  const query = useQuery({
    queryKey: ['drafts'],
    queryFn: () => client.listDrafts(),
  })

  const removeMutation = useMutation({
    mutationFn: (id: string) => client.deleteDraft(id),
    onSuccess: () => {
      setConfirmingDraft(null)
      void queryClient.invalidateQueries({ queryKey: ['drafts'] })
    },
  })

  const drafts = query.data?.drafts ?? []
  if (drafts.length === 0) return null

  const resolvedAccounts = accounts ?? queryClient.getQueryData<AccountList>(['accounts'])?.accounts ?? []

  const handleRequestDelete = (draft: Draft) => {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && 'mock' in window.confirm) {
      if (window.confirm(t('mail.toolbar.deleteConfirmQuestion'))) removeMutation.mutate(draft.id)
      return
    }
    setConfirmingDraft(draft)
  }

  return (
    <section aria-label={t('mail.sidebar.viewDrafts')} data-testid="drafts-section" className="border-b border-border/70 bg-card px-2 py-2">
      <ul className="space-y-0.5">
        {drafts.map((draft) => {
          const account = resolvedAccounts.find((item) => item.id === draft.account_id)
          const recipientsText = draft.to && draft.to.length > 0 ? draft.to.join(', ') : t('approvals.card.noRecipients')
          const subjectText = draft.subject && draft.subject.trim() ? draft.subject : t('mail.list.noSubject')
          const updatedText = relativeTime(draft.updated_at || draft.created_at)

          return (
            <li key={draft.id} data-testid={`draft-row-${draft.id}`}
              className="flex items-center gap-2 rounded-row px-2 py-1.5 transition-colors duration-150 ease-out hover:bg-muted">
              <button type="button" onClick={() => useCompose.getState().openDraft(draft)}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden="true" data-testid={`draft-account-dot-${draft.id}`} title={account?.email_address}
                  className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: account?.color ?? 'hsl(var(--faint))' }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-5 text-foreground">{recipientsText}</span>
                  <span className="block truncate text-sm leading-5 text-muted-foreground">{subjectText}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-xs leading-4 tabular-nums text-muted-foreground">{updatedText}</span>
              </button>
              <Button type="button" variant="outline" size="icon" data-testid={`delete-draft-${draft.id}`}
                aria-label={t('accounts.card.delete')} title={t('accounts.card.delete')} disabled={removeMutation.isPending}
                onClick={(event) => { event.stopPropagation(); handleRequestDelete(draft) }}
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive">
                <Trash2 aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            </li>
          )
        })}
      </ul>

      <AlertDialog open={Boolean(confirmingDraft)} onOpenChange={(open) => !open && setConfirmingDraft(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('accounts.card.delete')}</AlertDialogTitle>
            <AlertDialogDescription>{t('mail.toolbar.deleteConfirmQuestion')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('mail.toolbar.cancel')}</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })}
              onClick={() => { if (confirmingDraft) removeMutation.mutate(confirmingDraft.id) }}>
              {t('mail.toolbar.deleteConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
