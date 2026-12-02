import type { ApprovalListItem, UnifoldClient } from '@unifold/shared'
import { Loader2 } from 'lucide-react'
import { motion, useAnimationControls } from 'motion/react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { t } from '../appI18n'
import { joinDisplayList } from '../lib/listText'
import { ApprovalFullBody } from '../components/ApprovalFullBody'
import { ApprovalSealButton } from '../components/cult/ApprovalSealButton'
import { Alert, AlertDescription } from '../components/ui/alert'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '../components/ui/alert-dialog'
import { Badge, type BadgeProps } from '../components/ui/badge'
import { Button, buttonVariants } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { usePorcelainMotion } from '../lib/motion'
import { approvalStatusLabel } from './ApprovalStatusFilter'

export type ApprovalDecision = 'approve' | 'reject'

/** 状态徽章配色：待确认赭黄、已发出鼠尾草、失败赭红、已驳回中性。 */
const STATUS_BADGE: Record<ApprovalListItem['status'], NonNullable<BadgeProps['variant']>> = {
  pending: 'warning',
  approved_sent: 'success',
  auto_sent: 'success',
  rejected: 'secondary',
  failed: 'destructive',
}

function formatApprovalTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function recipients(item: ApprovalListItem): string {
  return joinDisplayList([...item.to, ...item.cc, ...item.bcc]) || t('approvals.card.noRecipients')
}

export interface ApprovalCardProps {
  client: UnifoldClient
  item: ApprovalListItem
  /** 本卡正在进行的操作（显示进度文案）。 */
  busy: ApprovalDecision | null
  /** 任意审批单处理中时锁住全部按钮，防止重复提交。 */
  locked: boolean
  /** 后端已回 409 ERR_APPROVAL_BODY_MISMATCH：该项永久禁批。 */
  mismatched: boolean
  highlighted?: boolean
  onDecide: (item: ApprovalListItem, decision: ApprovalDecision) => void
}

function MetaRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-1">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all text-foreground">{children}</dd>
    </div>
  )
}

/** 「驳回」按钮：先弹 AlertDialog 二次确认，点确认里的「驳回」才回调。 */
function RejectConfirmButton({ busy, disabled, onConfirm }: { busy: boolean; disabled: boolean; onConfirm: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" shape="pill" className="h-10 sm:h-9" disabled={disabled}>
          {busy ? <Loader2 strokeWidth={1.75} className="animate-spin" aria-hidden="true" /> : null}
          {busy ? t('approvals.card.rejecting') : t('approvals.card.reject')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('approvals.card.rejectConfirmTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('approvals.card.rejectConfirmBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-3 sm:space-x-0">
          <AlertDialogCancel className="mt-0 h-10 sm:h-9">{t('approvals.card.cancel')}</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant: 'destructive', className: 'h-10 sm:h-9' })} onClick={onConfirm}>
            {t('approvals.card.rejectConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 按钮下方的一行说明：内容不一致 > 另一条处理中 > 未读完全文。 */
function decisionHint(mismatched: boolean, waiting: boolean, needRead: boolean) {
  if (mismatched) return { text: t('approvals.card.mismatchReason'), destructive: true }
  if (waiting) return { text: t('approvals.card.busyReason'), destructive: false }
  if (needRead) return { text: t('approvals.card.readFirst'), destructive: false }
  return null
}

/**
 * 审批列表里的一张卡片：完整收件人、主题与正文。pending 时「批准」只在处理中或内容不一致时禁用；
 * 未读完全文点批准会展开全文并聚焦「我已阅读」勾选框，不发请求；「驳回」先经 AlertDialog 二次确认。
 * 外观：pending 卡是凸起白瓷砖，鼠标移入只轻晃一次（峰值 0.45deg）；「批准」是深钴蓝釉胶囊，
 * 只有真正发起批准（已读全文且未锁、未内容不一致）时掠过 420ms 青花落款釉光。
 */
export function ApprovalCard({ client, item, busy, locked, mismatched, highlighted, onDecide }: ApprovalCardProps) {
  const [expanded, setExpanded] = useState(false)
  const wobbleControls = useAnimationControls()
  const { wobble } = usePorcelainMotion()
  const pending = item.status === 'pending'
  // 只有展开全文、勾选已读且内容一致后点批准才发请求；驳回不受已读限制。
  const [ready, setReady] = useState(false)
  const [needRead, setNeedRead] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)
  // 详情接口判定 body_mismatch 也禁批（与后端 409 的 mismatched 同等对待）。
  const [bodyMismatch, setBodyMismatch] = useState(false)
  const blocked = mismatched || bodyMismatch
  const onReadChange = useCallback((next: boolean) => setReady(next), [])
  useEffect(() => {
    if (mismatched) setReady(false)
  }, [mismatched])
  const approve = () => {
    if (!ready) {
      setExpanded(true)
      setNeedRead(true)
      setFocusRequest((n) => n + 1)
      return
    }
    onDecide(item, 'approve')
  }
  const hint = decisionHint(blocked, locked && busy === null, needRead && !ready)
  const hintId = `approval-${item.id}-hint`
  // 悬停轻晃：单次、不循环；减少动效时完全不旋转（只靠 CSS 的阴影微提）。
  const wobbleOnHover = () => {
    if (!pending || !wobble) return
    void wobbleControls.start({ rotate: wobble.rotate, transition: wobble.transition })
  }
  // 落款釉光只在真正发起批准时播放：未读全文点「批准」只展开全文，绝不误触发完成态。
  const sealOnApprove = ready && !locked && !blocked
  const sender = item.from_account.display_name
    ? `${item.from_account.display_name} <${item.from_account.email_address}>`
    : item.from_account.email_address
  return (
    <motion.li
      data-approval-id={item.id}
      data-highlighted={highlighted ? 'true' : undefined}
      animate={wobbleControls}
      onPointerEnter={wobbleOnHover}
      className={`rounded-card transition-shadow duration-500 ${highlighted ? 'ring-2 ring-accent' : ''}`}
    >
      <Card
        data-testid="approval-card"
        raised={pending}
        className="p-4 motion-reduce:hover:shadow-porcelain-float"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Badge data-testid="approval-status" variant={STATUS_BADGE[item.status]} className="shrink-0">
              {approvalStatusLabel(item.status)}
            </Badge>
            <p className="min-w-0 truncate text-sm font-semibold text-foreground">
              {item.subject || t('approvals.card.noSubject')}
            </p>
          </div>
          {item.status === 'pending' ? (
            <div className="flex flex-col items-end gap-1">
              <div className="flex flex-wrap justify-end gap-3">
                <Button type="button" variant="ghost" className="h-10 sm:h-9" aria-expanded={expanded} onClick={() => {
                  if (expanded) setFocusRequest(0)
                  setExpanded((v) => !v)
                }}>
                  {expanded ? t('approvals.card.collapse') : t('approvals.card.expand')}
                </Button>
                <RejectConfirmButton busy={busy === 'reject'} disabled={locked} onConfirm={() => onDecide(item, 'reject')} />
                <ApprovalSealButton
                  className="h-10 sm:h-9"
                  disabled={locked || blocked}
                  sealOnClick={sealOnApprove}
                  aria-describedby={hint ? hintId : undefined}
                  onClick={approve}
                >
                  {busy === 'approve' ? <Loader2 strokeWidth={1.75} className="animate-spin" aria-hidden="true" /> : null}
                  {busy === 'approve' ? t('approvals.card.approving') : t('approvals.card.approve')}
                </ApprovalSealButton>
              </div>
              {hint ? (
                <p
                  id={hintId}
                  data-testid="approval-decision-hint"
                  className={`text-xs ${hint.destructive ? 'text-destructive' : 'text-muted-foreground'}`}
                >
                  {hint.text}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        {mismatched ? (
          <Alert
            variant="destructive"
            role="note"
            data-testid="approval-card-mismatch"
            className="mt-2 border-destructive bg-destructive-soft px-3 py-2 text-xs font-medium"
          >
            <AlertDescription className="text-xs">{t('approvals.card.mismatch')}</AlertDescription>
          </Alert>
        ) : null}
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          <MetaRow label={t('approvals.card.from')}>
            <span className="font-mono">{sender}</span>
          </MetaRow>
          <MetaRow label={t('approvals.card.recipients')}>{recipients(item)}</MetaRow>
          <MetaRow label={t('approvals.card.token')}>
            {item.token_name} <span className="font-mono">{`${item.token_prefix}…`}</span>
          </MetaRow>
          <MetaRow label={t('approvals.card.createdAt')}>
            <span className="tabular-nums">{formatApprovalTime(item.created_at)}</span>
          </MetaRow>
          {item.sent_at > 0 ? (
            <MetaRow label={t('approvals.card.sentAt')}>
              <span className="tabular-nums">{formatApprovalTime(item.sent_at)}</span>
            </MetaRow>
          ) : null}
        </dl>
        {/* auto_sent：令牌开启了免确认直发；列表接口不返回当日额度，故只标注方式与令牌前缀。 */}
        {item.status === 'auto_sent' ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {t('approvals.card.autoSent', { prefix: item.token_prefix })}
          </p>
        ) : null}
        {/* failed：error_message 由后端脱敏（不含凭据与 SMTP 原始细节），前端原样展示。 */}
        {item.status === 'failed' && item.error_message ? (
          <p data-testid="approval-error" className="mt-2 break-all rounded-md bg-destructive-soft px-3 py-2 text-xs text-destructive">
            {t('approvals.card.failureReason', { message: item.error_message })}
          </p>
        ) : null}
        {expanded && item.status === 'pending' ? (
          <div className="mt-3">
            <ApprovalFullBody
              client={client} id={item.id} onReadChange={onReadChange}
              focusRequest={focusRequest} onMismatchChange={setBodyMismatch}
            />
          </div>
        ) : (
          <p className="mt-3 line-clamp-3 whitespace-pre-line rounded-md bg-muted/70 px-3 py-2 text-sm text-muted-foreground">
            {item.body_preview || t('approvals.card.noBody')}
          </p>
        )}
      </Card>
    </motion.li>
  )
}
