/**
 * 改编自 Cult UI `copy-button`（https://github.com/nolly-studio/cult-ui）。
 * Copyright (c) 2024 Nolly Studio，MIT License（上游仓库 LICENSE.md）。
 * 本仓改写（M8-P01）：Tailwind v3 类名 + 白瓷次级描边按钮，底层复用 ui/button。
 */
import { Check, Copy, TriangleAlert } from 'lucide-react'
import { motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../../appI18n'
import { EASE_OUT_EXPO, usePorcelainMotion } from '../../lib/motion'
import { cn } from '../../lib/utils'
import { Button, type ButtonProps } from '../ui/button'

type CopyStatus = 'idle' | 'copied' | 'failed'

const COPIED_FEEDBACK_MS = 1500
const FAILED_FEEDBACK_MS = 2200

export interface PorcelainCopyButtonProps extends Omit<ButtonProps, 'onClick' | 'children'> {
  /** 要写入剪贴板的文本。 */
  value: string
  /** 默认「复制」；复制中/失败文案可用下面两个覆盖。 */
  label?: string
  copiedLabel?: string
  failedLabel?: string
  /** 只显示图标（图标按钮），无障碍名仍取 label。 */
  iconOnly?: boolean
  /** 复制结束回调：true 成功、false 失败。 */
  onCopied?: (ok: boolean) => void
}

/** 白瓷复制按钮：图标与文案 150ms 切换，状态经 aria-live 播报。 */
export function PorcelainCopyButton({
  value,
  label,
  copiedLabel,
  failedLabel,
  iconOnly = false,
  onCopied,
  className,
  variant = 'outline',
  disabled,
  ...rest
}: PorcelainCopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>('idle')
  const timer = useRef<number | null>(null)
  const { reduced } = usePorcelainMotion()

  const clearTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }, [])

  useEffect(() => clearTimer, [clearTimer])

  const copy = async () => {
    clearTimer()
    let ok = false
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable')
      }
      await navigator.clipboard.writeText(value)
      ok = true
    } catch {
      ok = false
    }
    setStatus(ok ? 'copied' : 'failed')
    onCopied?.(ok)
    timer.current = window.setTimeout(() => setStatus('idle'), ok ? COPIED_FEEDBACK_MS : FAILED_FEEDBACK_MS)
  }

  const idleLabel = label ?? t('mail.reader.copyCode')
  const text = status === 'copied' ? (copiedLabel ?? t('mail.codes.copied'))
    : status === 'failed' ? (failedLabel ?? t('mail.codes.copyFailed')) : idleLabel
  const Icon = status === 'copied' ? Check : status === 'failed' ? TriangleAlert : Copy

  return (
    <Button
      type="button"
      variant={variant}
      disabled={disabled}
      aria-label={iconOnly ? text : undefined}
      onClick={() => void copy()}
      className={cn(
        'border-input bg-card text-foreground [box-shadow:var(--shadow-porcelain-btn)] hover:bg-muted',
        iconOnly && 'w-9 px-0',
        className,
      )}
      {...rest}
    >
      <motion.span
        key={status}
        aria-hidden="true"
        className="inline-flex items-center"
        initial={status === 'idle' ? false : { opacity: 0, scale: reduced ? 1 : 0.7 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.15, ease: EASE_OUT_EXPO }}
      >
        <Icon strokeWidth={1.75} />
      </motion.span>
      {iconOnly ? null : <span>{text}</span>}
      <span role="status" aria-live="polite" className="sr-only">
        {status === 'idle' ? '' : text}
      </span>
    </Button>
  )
}
