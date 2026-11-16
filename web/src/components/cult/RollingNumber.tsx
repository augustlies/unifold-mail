/**
 * 改编自 Cult UI `rolling-number`（https://github.com/nolly-studio/cult-ui）。
 * Copyright (c) 2024 Nolly Studio，MIT License（上游仓库 LICENSE.md）。
 *
 * 本仓改写（M8-P01）：Tailwind v3 类名 + 白瓷等宽数字；位变化时 160ms 垂直微滚，
 * 超过上限显示 `99+`，减少动效时静态直出（默认态内容始终可见）。
 */
import { motion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { EASE_OUT_EXPO, usePorcelainMotion } from '../../lib/motion'
import { cn } from '../../lib/utils'

export interface RollingNumberProps {
  value: number
  /** 显示上限，超过显示 `<max>+`，默认 99。 */
  max?: number
  className?: string
  /** 读屏用的整句描述（如「3 封未读」）；给出时数字本身对读屏隐藏。 */
  ariaLabel?: string
}

/** 白瓷数字：tabular-nums + 短促垂直微滚，减少动效时纯文本。 */
export function RollingNumber({ value, max = 99, className, ariaLabel }: RollingNumberProps) {
  const { reduced } = usePorcelainMotion()
  const display = value > max ? `${max}+` : String(value)
  const previous = useRef(value)
  const changed = previous.current !== value
  const direction = value > previous.current ? 1 : -1

  useEffect(() => {
    previous.current = value
  }, [value])

  if (reduced) {
    return (
      <span className={cn('tabular-nums', className)}>
        <span aria-hidden={ariaLabel ? true : undefined}>{display}</span>
        {ariaLabel ? <span className="sr-only">{ariaLabel}</span> : null}
      </span>
    )
  }

  return (
    <span className={cn('relative inline-flex overflow-hidden tabular-nums', className)}>
      <motion.span
        key={display}
        className="inline-block"
        aria-hidden={ariaLabel ? true : undefined}
        initial={changed ? { y: direction * 6, opacity: 0 } : false}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
      >
        {display}
      </motion.span>
      {ariaLabel ? <span className="sr-only">{ariaLabel}</span> : null}
    </span>
  )
}
