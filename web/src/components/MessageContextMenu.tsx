import type { MessageSummary, RecategorizeTarget, UnifoldClient } from '@unifold/shared'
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

const TARGET_OPTIONS: readonly RecategorizeTarget[] = ['important', 'promo', 'billing', 'otp', 'other']
const JUNK_TARGET: RecategorizeTarget = 'junk'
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

  const handleSelect = async (target: RecategorizeTarget | 'notJunk') => {
    if (!message || busy) return
    const shouldRemember = target !== 'notJunk' && hasAddress && remember
    setBusy(true)
    try {
      let text: string
      let rulesChanged: boolean
      if (target === 'notJunk') {
        const result = await client.markMessageNotJunk(message.id)
        rulesChanged = result.rule_removed
        text = t('mail.recategorize.notJunkDone')
      } else {
        await client.recategorizeMessage(message.id, { target, remember: shouldRemember })
        const targetLabel = t(`mail.recategorize.${target}`)
        rulesChanged = shouldRemember
        text = shouldRemember
          ? t('mail.recategorize.doneWithRule', { target: targetLabel, address: fromAddress })
          : t('mail.recategorize.done', { target: targetLabel })
      }
      onFeedback?.({ kind: 'success', text })
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
      void queryClient.invalidateQueries({ queryKey: ['thread'] })
      void queryClient.invalidateQueries({ queryKey: ['folders'] })
      if (rulesChanged) {
        void queryClient.invalidateQueries({ queryKey: ['sender-rules'] })
      }
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : ''
      const text =
        code === 'NO_JUNK_FOLDER'
          ? t('mail.recategorize.noJunkFolder')
          : code === 'NO_INBOX_FOLDER'
            ? t('mail.recategorize.noInboxFolder')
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
      {/* 磨砂玻璃浮层（.porcelain-glass 来自 ui/dropdown-menu）+ 150ms 柔和缩放入场。 */}
      <DropdownMenuContent align="start" className="w-60 data-[state=open]:[animation-duration:150ms]">
        <DropdownMenuLabel>{t('mail.recategorize.menuLabel')}</DropdownMenuLabel>
        {TARGET_OPTIONS.map((target) => (
          <DropdownMenuItem
            key={target}
            disabled={busy}
            onSelect={() => {
              void handleSelect(target)
            }}
          >
            <span>{t(`mail.recategorize.${target}`)}</span>
          </DropdownMenuItem>
        ))}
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
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('mail.recategorize.moveTo')}</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={busy}
          onSelect={() => {
            void handleSelect(JUNK_TARGET)
          }}
          className="flex items-center justify-between"
        >
          <span className="text-destructive">{t('mail.recategorize.junk')}</span>
          {folderRole === 'junk' ? <Check aria-hidden="true" className="h-4 w-4 text-accent" /> : null}
        </DropdownMenuItem>
        {folderRole === 'junk' ? (
          <DropdownMenuItem disabled={busy} onSelect={() => { void handleSelect('notJunk') }}>
            {t('mail.recategorize.notJunk')}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
