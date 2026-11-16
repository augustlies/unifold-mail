/**
 * 改编自 Cult UI `neumorph-button`（https://github.com/nolly-studio/cult-ui）。
 * Copyright (c) 2024 Nolly Studio，MIT License（上游仓库 LICENSE.md）。
 *
 * 本仓改写（M8-P01）：新拟态冷灰阴影换成深钴蓝釉顶光厚边（--shadow-cobalt），
 * 承载全场唯一主角时刻「批准 · 青花落款釉光」：单次 420ms 斜向釉光掠过，
 * 只驱动 transform 与 opacity，可随时中断；减少动效时关闭流光扫描。
 * 底层复用 web/src/components/ui/button，不另写按钮原语。
 */
import { motion } from 'motion/react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { SEAL_SWEEP_DURATION, SEAL_SWEEP_TRAVEL, usePorcelainMotion } from '../../lib/motion'
import { cn } from '../../lib/utils'
import { Button, type ButtonProps } from '../ui/button'

export interface ApprovalSealHandle {
  /** 手动触发一次青花落款釉光；重复调用会中断当前流光并从左侧重新掠过。 */
  triggerSeal: () => void
}

export interface ApprovalSealButtonProps extends Omit<ButtonProps, 'variant'> {
  /** 点击时是否自动触发落款釉光，默认触发。 */
  sealOnClick?: boolean
}

/** 深钴蓝釉「批准」主按钮（胶囊），点击时掠过一道青花柔光。 */
export const ApprovalSealButton = forwardRef<ApprovalSealHandle, ApprovalSealButtonProps>(
  function ApprovalSealButton(
    { className, children, onClick, disabled, sealOnClick = true, ...rest },
    ref,
  ) {
    const { reduced, sealSweep } = usePorcelainMotion()
    const [sweep, setSweep] = useState(0)
    const timer = useRef<number | null>(null)

    const clearTimer = useCallback(() => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
    }, [])

    useEffect(() => clearTimer, [clearTimer])

    const triggerSeal = useCallback(() => {
      if (reduced) return
      clearTimer()
      setSweep((n) => n + 1)
      timer.current = window.setTimeout(() => setSweep(0), SEAL_SWEEP_DURATION * 1000)
    }, [clearTimer, reduced])

    useImperativeHandle(ref, () => ({ triggerSeal }), [triggerSeal])

    return (
      <Button
        type="button"
        disabled={disabled}
        onClick={(event) => {
          if (disabled) return
          if (sealOnClick) triggerSeal()
          onClick?.(event)
        }}
        className={cn(
          'relative overflow-hidden rounded-full bg-primary px-5 text-primary-foreground [box-shadow:var(--shadow-cobalt)]',
          'transition-[transform,background-color] duration-100 [transition-timing-function:cubic-bezier(0.2,0,0,1)]',
          'hover:bg-primary-hover active:bg-primary-active active:scale-[0.985] motion-reduce:active:scale-100',
          className,
        )}
        {...rest}
      >
        {sweep > 0 && sealSweep ? (
          <motion.span
            key={sweep}
            data-testid="approval-seal-sweep"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(105deg,transparent_35%,rgba(255,255,255,0.38)_50%,transparent_65%)]"
            initial={{ x: '-120%', opacity: 0 }}
            animate={{ x: `${SEAL_SWEEP_TRAVEL}%`, opacity: [0, 1, 1, 0] }}
            transition={{
              duration: sealSweep.duration,
              ease: sealSweep.ease,
              // 光带扫过全程保持亮度，末尾溶散，不在开头就闪完。
              times: [0, 0.12, 0.7, 1],
            }}
          />
        ) : null}
        <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
      </Button>
    )
  },
)
ApprovalSealButton.displayName = 'ApprovalSealButton'
