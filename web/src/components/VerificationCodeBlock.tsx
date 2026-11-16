import { KeyRound } from 'lucide-react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { PorcelainCopyButton } from './cult/PorcelainCopyButton'

export interface VerificationCodeBlockProps {
  /** 后端按规则识别出的验证码，空串时不渲染。 */
  code: string
  className?: string
}

/**
 * 阅读区验证码铭牌（M8-P09）：温润青花细边白瓷牌，大号等宽数字 + 右侧白瓷复制按钮。
 * 复制反馈（已复制 / 复制失败）交给 PorcelainCopyButton 的对勾切换与 aria-live 播报。
 */
export function VerificationCodeBlock({ code, className }: VerificationCodeBlockProps) {
  if (!code) return null

  return (
    <div
      data-testid="reader-verification-code"
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-lg border border-accent/35 bg-porcelain-raised px-4 py-3 [box-shadow:inset_0_1px_0_0_var(--porcelain-highlight)]',
        className,
      )}
    >
      <KeyRound aria-hidden="true" className="h-5 w-5 shrink-0 text-accent" strokeWidth={1.75} />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-muted-foreground">{t('mail.reader.verificationCode')}</span>
        <span className="block font-mono text-3xl font-bold leading-tight tracking-[0.16em] tabular-nums text-foreground">
          {code}
        </span>
      </span>
      <PorcelainCopyButton
        value={code}
        label={t('mail.reader.copyCode')}
        aria-label={t('mail.codes.copyCode', { code })}
        className="shrink-0"
      />
    </div>
  )
}
