import { Check, Copy, KeyRound } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { Button } from './ui/button'

export interface VerificationCodeBlockProps {
  /** 后端按规则识别出的验证码，空串时不渲染。 */
  code: string
  className?: string
}

type CopyStatus = 'idle' | 'copied' | 'failed'

const COPY_FEEDBACK_MS = 2000

/**
 * 阅读区验证码块：大号显示识别出的码，整块可点，点击即复制到剪贴板并给出反馈。
 * 外观沿用桌面 v7 的 `--accent` / `--accent-soft` 语义令牌与等宽数字。
 */
export function VerificationCodeBlock({ code, className }: VerificationCodeBlockProps) {
  const [status, setStatus] = useState<CopyStatus>('idle')
  const timerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code)
      setStatus('copied')
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setStatus('idle'), COPY_FEEDBACK_MS)
    } catch {
      setStatus('failed')
    }
  }

  if (!code) return null

  const hint = status === 'copied'
    ? t('mail.codes.copied')
    : status === 'failed'
      ? t('mail.codes.copyFailed')
      : t('mail.reader.copyCode')

  return (
    <Button
      type="button"
      variant="outline"
      data-testid="reader-verification-code"
      aria-label={t('mail.codes.copyCode', { code })}
      onClick={() => void handleCopy()}
      className={cn(
        'h-auto w-full justify-start gap-3 whitespace-normal rounded-lg border-accent/40 bg-accent-soft px-4 py-3 text-left hover:bg-accent-soft/80',
        className,
      )}
    >
      <KeyRound aria-hidden="true" className="h-5 w-5 shrink-0 text-accent" strokeWidth={1.75} />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-muted-foreground">
          {t('mail.reader.verificationCode')}
        </span>
        <span className="block font-mono text-3xl font-bold tracking-widest tabular-nums text-foreground">
          {code}
        </span>
      </span>
      <span
        role="status"
        className={cn(
          'flex shrink-0 items-center gap-1.5 text-xs font-medium',
          status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {status === 'copied'
          ? <Check aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
          : <Copy aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
        {hint}
      </span>
    </Button>
  )
}
