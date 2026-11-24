import type { Account, Draft, DraftRequest, SendMessageRequest, SendResultPayload } from '@unifold/shared'
import { QueryClientContext } from '@tanstack/react-query'
import { Maximize2, Minimize2, Minus, Send, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useCallback, useContext, useId, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { t } from '../appI18n'
import { api } from '../auth'
import { useDraftAutosave } from '../hooks/useDraftAutosave'
import type { ComposeInitialState } from '../lib/composeInit'
import { usePorcelainMotion } from '../lib/motion'
import { cn } from '../lib/utils'
import { ComposeAttachments, type ComposeAttachmentsProps, type ComposeAttachmentsState } from './ComposeAttachments'
import { useIsDesktop } from './MobileMailNav'
import { RecipientInput, isValidEmail, type RecipientInputProps } from './RecipientInput'
import { RichTextEditor } from './RichTextEditor'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Sheet, SheetContent, SheetTitle } from './ui/sheet'

export interface ComposeWindowProps {
  /** 初始内容，来自 `buildComposeInitialState`。 */
  initial: ComposeInitialState
  /** 全部邮箱；发件下拉只列其中可发信（非 receive_only）的。 */
  accounts: Account[]
  onClose: () => void
  /** 点「发送」时回调当前内容；不传则走默认 `sendMessage`。 */
  onSend?: (values: ComposeInitialState) => void
  /** 发送成功提示回调（如 toast）。 */
  onSentToast?: (message: string) => void
  /** 可选注入，方便测试。 */
  saveDraft?: (draft: DraftRequest) => Promise<Draft>
  sendMessage?: (req: SendMessageRequest) => Promise<SendResultPayload>
  uploadAttachment?: ComposeAttachmentsProps['uploadAttachment']
  deleteUpload?: ComposeAttachmentsProps['deleteUpload']
  /** 收件人补全，如 `client.suggestContacts`。 */
  suggest?: RecipientInputProps['suggest']
  /** 附件区插槽（传了则覆盖默认 ComposeAttachments）。 */
  attachments?: ReactNode
  /** 底部保存状态插槽（传了则覆盖默认草稿状态）。 */
  status?: ReactNode
  /** 发送中：禁用发送按钮与输入。 */
  sending?: boolean
}

type WindowMode = 'normal' | 'minimized' | 'expanded'

/** 发送按钮可用：发件邮箱已选、至少一个收件人、所有地址合法。 */
export function canSendCompose(values: ComposeInitialState, accounts: Account[]): boolean {
  const from = accounts.find((account) => account.id === values.fromAccountId)
  if (!from || from.receive_only) return false
  if (values.to.length === 0) return false
  return [...values.to, ...values.cc, ...values.bcc].every(isValidEmail)
}

/**
 * 写信窗：宽屏右下角浮动（可最小化成标题条、可展开成右侧整栏），手机从下方全屏 sheet。
 * 外观（M8-P10）：`rounded-slab` 厚边白瓷信笺浮窗 + `SPRING_PANEL` 弹簧展开，顶栏轻暖瓷底，
 * 正文区纯实底（见 RichTextEditor），唯一主动作「发送」是深钴蓝釉主按钮，其余一律白瓷次级/幽灵按钮。
 * 本卡只管表单与禁用规则，草稿保存、附件上传与真正发送由 H09c 接入。
 */
export function ComposeWindow({
  initial, accounts, onClose, onSend, onSentToast, saveDraft, sendMessage, uploadAttachment, deleteUpload,
  suggest, attachments, status, sending = false,
}: ComposeWindowProps) {
  const isDesktop = useIsDesktop()
  const { panel } = usePorcelainMotion()
  const queryClient = useContext(QueryClientContext)
  const fromId = useId()
  const subjectId = useId()
  const [values, setValues] = useState<ComposeInitialState>(initial)
  const [showCcBcc, setShowCcBcc] = useState(initial.cc.length > 0 || initial.bcc.length > 0)
  const [mode, setMode] = useState<WindowMode>('normal')
  const [internalSending, setInternalSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [attState, setAttState] = useState<ComposeAttachmentsState>({
    attachmentIds: [],
    forwardAttachmentIds: initial.forwardAttachments.map((f) => f.id),
    uploadingCount: 0,
  })
  const dropSeqRef = useRef(0)
  const [droppedFiles, setDroppedFiles] = useState<{ seq: number; files: File[] } | null>(null)

  const autosave = useDraftAutosave({ values, saveDraft })
  const effectiveSending = sending || internalSending
  const sendable = accounts.filter((account) => !account.receive_only)
  const noSendable = sendable.length === 0
  const title = t(`compose.title.${initial.mode}`)
  const sendDisabled = effectiveSending || attState.uploadingCount > 0 || !canSendCompose(values, accounts)
  const update = (patch: Partial<ComposeInitialState>) => setValues((current) => ({ ...current, ...patch }))
  const fromAccount = sendable.find((account) => account.id === values.fromAccountId)

  const handleAttachmentsChange = useCallback((next: ComposeAttachmentsState) => {
    setAttState(next)
  }, [])

  const handleClose = () => {
    void autosave.flush()
    onClose()
  }

  const handleToggleMinimize = () => {
    if (mode !== 'minimized') {
      void autosave.flush()
      setMode('minimized')
    } else {
      setMode('normal')
    }
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
      event.preventDefault()
      setDroppedFiles({ seq: ++dropSeqRef.current, files: Array.from(event.dataTransfer.files) })
    }
  }

  const handleSend = async () => {
    if (onSend) {
      onSend(values)
      return
    }
    if (effectiveSending || attState.uploadingCount > 0 || !canSendCompose(values, accounts)) return
    setInternalSending(true)
    setSendError(null)
    try {
      const doSend = sendMessage ?? ((req: SendMessageRequest) => api.sendMessage(req))
      await doSend({
        account_id: values.fromAccountId,
        to: values.to,
        cc: values.cc,
        bcc: values.bcc,
        subject: values.subject,
        body_html: values.bodyHtml,
        body_text: values.bodyText,
        in_reply_to_message_id: values.inReplyToMessageId ?? undefined,
        draft_id: autosave.draftId ?? undefined,
        attachment_ids: attState.attachmentIds.length > 0 ? attState.attachmentIds : undefined,
        forward_attachment_ids: attState.forwardAttachmentIds.length > 0 ? attState.forwardAttachmentIds : undefined,
        forward_of_message_id: values.forwardOfMessageId ?? undefined,
      })
      onSentToast?.(t('compose.sent'))
      if (queryClient) {
        void queryClient.invalidateQueries({ queryKey: ['messages'] })
        void queryClient.invalidateQueries({ queryKey: ['folders'] })
        void queryClient.invalidateQueries({ queryKey: ['drafts'] })
      }
      onClose()
    } catch (err: unknown) {
      setSendError(err instanceof Error && err.message ? err.message : t('compose.sendFailed'))
    } finally {
      setInternalSending(false)
    }
  }

  const unsavedText = t('compose.saving') === 'Saving' ? 'Unsaved' : '未保存'
  const autosaveStatusNode = status !== undefined ? status : (
    autosave.status === 'unsaved' ? unsavedText :
    autosave.status === 'saving' ? t('compose.saving') :
    autosave.status === 'saved' && autosave.savedAt ? t('compose.draftSavedAt', {
      time: new Date(autosave.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }) : null
  )

  const form = (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
      <div className="flex items-center gap-3 border-b border-border/70 py-1">
        <Label htmlFor={fromId} className="w-14 shrink-0 text-[13px] font-normal text-muted-foreground">{t('compose.from')}</Label>
        {fromAccount ? (
          <span aria-hidden="true" data-testid="compose-from-tile"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-logo-tile shadow-porcelain-btn">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: fromAccount.color || undefined }} />
          </span>
        ) : null}
        <select
          id={fromId}
          value={noSendable ? '' : values.fromAccountId}
          disabled={noSendable || sending}
          onChange={(event) => update({ fromAccountId: event.target.value, fromFallbackReason: null })}
          className="h-8 min-w-0 flex-1 rounded-md border-0 bg-transparent text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          {noSendable ? <option value="">—</option> : null}
          {sendable.map((account) => (
            <option key={account.id} value={account.id}>
              {account.display_name ? `${account.display_name} <${account.email_address}>` : account.email_address}
            </option>
          ))}
        </select>
      </div>
      {noSendable ? (
        <Alert variant="destructive" className="mt-2 py-2"><AlertDescription>{t('compose.noSendable')}</AlertDescription></Alert>
      ) : values.fromFallbackReason ? (
        <Alert role="status" className="mt-2 py-2"><AlertDescription>{t('compose.fromFallback')}</AlertDescription></Alert>
      ) : null}

      <div className="flex items-start gap-2 border-b border-border/70 py-2">
        <div className="min-w-0 flex-1">
          <RecipientInput label={t('compose.to')} placeholder={t('compose.toPlaceholder')} value={values.to}
            onChange={(to) => update({ to })} suggest={suggest} disabled={sending} />
        </div>
        {showCcBcc ? null : (
          <Button type="button" variant="ghost" size="sm" className="mt-5 shrink-0" aria-expanded={false}
            onClick={() => setShowCcBcc(true)}>
            {t('compose.showCcBcc')}
          </Button>
        )}
      </div>
      {showCcBcc ? (
        <div className="space-y-2 border-b border-border/70 py-2">
          <RecipientInput label={t('compose.cc')} value={values.cc} onChange={(cc) => update({ cc })} suggest={suggest} disabled={sending} />
          <RecipientInput label={t('compose.bcc')} value={values.bcc} onChange={(bcc) => update({ bcc })} suggest={suggest} disabled={sending} />
        </div>
      ) : null}

      <div className="flex items-center gap-3 border-b border-border/70 py-1">
        <Label htmlFor={subjectId} className="w-14 shrink-0 text-[13px] font-normal text-muted-foreground">{t('compose.subject')}</Label>
        <Input id={subjectId} value={values.subject} disabled={sending}
          onChange={(event) => update({ subject: event.target.value })}
          className="h-8 flex-1 border-0 px-0 shadow-none focus-visible:ring-0" />
      </div>

      <RichTextEditor label={t('compose.body')} initialHtml={initial.bodyHtml} disabled={sending}
        onChange={({ html, text }) => update({ bodyHtml: html, bodyText: text })} />

      {attachments !== undefined ? (
        <div data-testid="compose-attachments">{attachments}</div>
      ) : (
        <div data-testid="compose-attachments">
          <ComposeAttachments
            initialForwardAttachments={initial.forwardAttachments}
            disabled={effectiveSending}
            droppedFiles={droppedFiles}
            uploadAttachment={uploadAttachment}
            deleteUpload={deleteUpload}
            onChange={handleAttachmentsChange}
          />
        </div>
      )}

      {sendError ? (
        <Alert variant="destructive" className="mt-2 py-2"><AlertDescription>{sendError}</AlertDescription></Alert>
      ) : null}

      <div className="mt-2 flex items-center gap-2 border-t border-border/70 pt-3">
        <div className="min-w-0 flex-1 truncate text-xs text-muted-foreground" role="status">{autosaveStatusNode}</div>
        <Button type="button" disabled={sendDisabled} onClick={() => void handleSend()} className="shadow-cobalt">
          <Send aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
          {effectiveSending ? t('compose.sending') : t('compose.send')}
        </Button>
      </div>
    </div>
  )

  const closeButton = (
    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={t('compose.close')} title={t('compose.close')} onClick={handleClose}>
      <X aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
    </Button>
  )

  if (!isDesktop) {
    return (
      <Sheet open onOpenChange={(next) => !next && handleClose()}>
        <SheetContent side="bottom" aria-describedby={undefined} data-testid="compose-sheet"
          onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}
          className="flex h-[100dvh] flex-col gap-0 p-0 [&>button:first-child]:hidden">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 bg-muted/60 px-4">
            <SheetTitle className="min-w-0 flex-1 truncate font-serif text-[17px] font-normal">{title}</SheetTitle>
            {closeButton}
          </div>
          {form}
        </SheetContent>
      </Sheet>
    )
  }

  const minimized = mode === 'minimized'
  const expanded = mode === 'expanded'
  return (
    <motion.section
      role="dialog"
      aria-label={title}
      data-testid="compose-window"
      data-mode={mode}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={panel}
      style={minimized || expanded ? undefined : { height: 'min(80vh, 680px)' }}
      className={cn(
        'fixed z-40 flex flex-col overflow-hidden rounded-slab border border-[color:var(--glass-border)] bg-card text-card-foreground shadow-porcelain-float',
        expanded ? 'inset-y-4 right-4 w-[min(800px,60vw)]' : 'bottom-4 right-4',
        minimized ? 'w-80' : !expanded && 'w-[560px]',
      )}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border/70 bg-muted/60 pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate font-serif text-[16px] font-normal">
          {minimized ? (
            <button type="button" className="w-full truncate text-left" onClick={() => setMode('normal')}>{title}</button>
          ) : title}
        </h2>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8"
          aria-label={minimized ? t('compose.restore') : t('compose.minimize')} title={minimized ? t('compose.restore') : t('compose.minimize')}
          onClick={handleToggleMinimize}>
          <Minus aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8"
          aria-label={expanded ? t('compose.restore') : t('compose.expand')} title={expanded ? t('compose.restore') : t('compose.expand')}
          onClick={() => setMode(expanded ? 'normal' : 'expanded')}>
          {expanded
            ? <Minimize2 aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />
            : <Maximize2 aria-hidden="true" strokeWidth={1.75} className="h-4 w-4" />}
        </Button>
        {closeButton}
      </div>
      {/* 最小化时表单只隐藏不卸载，编辑区内容不丢。 */}
      <div hidden={minimized} className={cn('min-h-0 flex-1 flex-col', minimized ? 'hidden' : 'flex')}>{form}</div>
    </motion.section>
  )
}
