import type { MessageSummary, UnifoldClient } from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'

export type RecategorizeTarget = 'important' | 'promo' | 'billing' | 'otp' | 'other' | 'junk'

export interface MessageContextMenuFeedback {
  kind: 'success' | 'error'
  text: string
}

export interface MessageContextMenuProps {
  client: UnifoldClient
  message: MessageSummary | null
  point: { x: number; y: number } | null
  onClose: () => void
  onFeedback?: (feedback: MessageContextMenuFeedback) => void
}

const TARGET_OPTIONS: readonly RecategorizeTarget[] = ['important', 'promo', 'billing', 'otp', 'other', 'junk']
const DISALLOWED_ROLES = new Set(['sent', 'drafts', 'trash'])

export function messageFolderRole(message: MessageSummary | null): string | undefined {
  if (!message) return undefined
  return message.locations?.find((loc) => loc.folder_id === message.folder_id)?.folder_role
}

export function isContextMenuAllowed(message: MessageSummary | null): boolean {
  const role = messageFolderRole(message)
  return !role || !DISALLOWED_ROLES.has(role)
}

export function MessageContextMenu({
  client,
  message,
  point,
  onClose,
  onFeedback,
}: MessageContextMenuProps) {
  const queryClient = useQueryClient()
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (message && point) {
      setRemember(true)
    }
  }, [message?.id, point?.x, point?.y])

  const allowed = isContextMenuAllowed(message)
  const open = Boolean(message && point && allowed)
  const folderRole = messageFolderRole(message)
  const fromAddress = message?.from_address?.trim() ?? ''
  const hasAddress = fromAddress.length > 0

  const handleSelect = async (target: RecategorizeTarget) => {
    if (!message || busy) return
    const shouldRemember = hasAddress && remember
    setBusy(true)
    try {
      await client.recategorizeMessage(message.id, { target, remember: shouldRemember })
      const targetLabel = t(`mail.recategorize.${target}`)
      const text = shouldRemember
        ? t('mail.recategorize.doneWithRule', { target: targetLabel, address: fromAddress })
        : t('mail.recategorize.done', { target: targetLabel })
      onFeedback?.({ kind: 'success', text })
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
      void queryClient.invalidateQueries({ queryKey: ['thread'] })
      void queryClient.invalidateQueries({ queryKey: ['folders'] })
      if (shouldRemember) {
        void queryClient.invalidateQueries({ queryKey: ['sender-rules'] })
      }
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : ''
      const text =
        code === 'NO_JUNK_FOLDER'
          ? t('mail.recategorize.noJunkFolder')
          : t('mail.recategorize.failed', { reason: err instanceof Error ? err.message : String(err) })
      onFeedback?.({ kind: 'error', text })
    } finally {
      setBusy(false)
      onClose()
    }
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed h-0 w-0 overflow-hidden"
          style={point ? { left: point.x, top: point.y } : undefined}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>{t('mail.recategorize.menuLabel')}</DropdownMenuLabel>
        {TARGET_OPTIONS.map((target) => {
          const isCurrentJunk = target === 'junk' && folderRole === 'junk'
          return (
            <DropdownMenuItem
              key={target}
              disabled={busy}
              onSelect={() => {
                void handleSelect(target)
              }}
              className="flex items-center justify-between"
            >
              <span>{t(`mail.recategorize.${target}`)}</span>
              {isCurrentJunk ? <Check aria-hidden="true" className="h-4 w-4 text-accent" /> : null}
            </DropdownMenuItem>
          )
        })}
        {hasAddress ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={remember}
              disabled={busy}
              onCheckedChange={(checked) => setRemember(Boolean(checked))}
              onSelect={(event) => event.preventDefault()}
            >
              {t('mail.recategorize.remember', { address: fromAddress })}
            </DropdownMenuCheckboxItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
