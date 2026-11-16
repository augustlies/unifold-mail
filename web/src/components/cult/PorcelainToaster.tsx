/**
 * 改编自 Cult UI `halo-toast`（https://github.com/nolly-studio/cult-ui）。
 * Copyright (c) 2024 Nolly Studio，MIT License（上游仓库 LICENSE.md）。
 * 本仓改写（M8-P03）：Tailwind v3 类名 + 白瓷厚边通知片，底层复用 ui/sonner（不另写通知原语）。
 * 上游的炫彩渐变光圈换成龙泉绿 / 琥珀 / 钧红三色温和釉边；磨砂模糊只挂在这层独立浮层容器上。
 */
import { useEffect, useState } from 'react'
import type { ToasterProps } from 'sonner'
import { cn } from '../../lib/utils'
import { Toaster } from '../ui/sonner'

// 通知片表面：sonner 自带的 [data-styled='true'] 规则是 0,2,0，故统一用 group-[.toaster]（0,3,0）覆盖，
// 这样既保留 sonner 的图标/内容/按钮布局与无障碍，又换成白瓷厚边磨砂浮层。
const TOAST_SURFACE = [
  'group-[.toaster]:rounded-card',
  'group-[.toaster]:border',
  'group-[.toaster]:border-[color:var(--toast-glaze,var(--glass-border))]',
  'group-[.toaster]:bg-[color:var(--glass-bg)]',
  'group-[.toaster]:px-4 group-[.toaster]:py-3.5',
  'group-[.toaster]:gap-2.5',
  'group-[.toaster]:text-foreground',
  'group-[.toaster]:shadow-porcelain-float',
  'group-[.toaster]:backdrop-blur-[16px] group-[.toaster]:backdrop-saturate-150',
].join(' ')

// 釉边色只经 --toast-glaze 传值，避免与基础釉边在同一元素上争 border-color。
const GLAZE_SUCCESS = '[--toast-glaze:hsl(var(--success)_/_0.55)]'
const GLAZE_WARNING = '[--toast-glaze:hsl(var(--warning)_/_0.55)]'
const GLAZE_ERROR = '[--toast-glaze:hsl(var(--destructive)_/_0.55)]'

const TOAST_CLASSNAMES = {
  toast: TOAST_SURFACE,
  title: 'text-[13px] font-medium leading-snug',
  // sonner 给描述写死了 #3f3f3f（0,3,0），墨釉下不可读，必须提权覆盖。
  description: 'group-[.toaster]:!text-muted-foreground',
  success: GLAZE_SUCCESS,
  warning: GLAZE_WARNING,
  error: GLAZE_ERROR,
  actionButton:
    'group-[.toaster]:!bg-card group-[.toaster]:!text-foreground group-[.toaster]:rounded-md group-[.toaster]:border group-[.toaster]:border-input group-[.toaster]:shadow-porcelain-btn',
  cancelButton: 'group-[.toaster]:!bg-muted group-[.toaster]:!text-muted-foreground group-[.toaster]:rounded-md',
}

/** 跟随 `<html>` 的 `.dark`（本仓深浅色由 App 外壳按系统偏好切换，没有 next-themes Provider）。 */
function usePorcelainTheme(): 'light' | 'dark' {
  const read = () =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  const [theme, setTheme] = useState<'light' | 'dark'>(read)

  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const sync = () => setTheme(root.classList.contains('dark') ? 'dark' : 'light')
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  return theme
}

export type PorcelainToasterProps = Omit<ToasterProps, 'theme'>

/** 全局白瓷通知器：右上/底部温润白瓷通知片，配龙泉绿 / 琥珀 / 钧红釉边。 */
export function PorcelainToaster({
  className,
  position = 'bottom-right',
  offset = 20,
  ...rest
}: PorcelainToasterProps) {
  const theme = usePorcelainTheme()

  return (
    <Toaster
      theme={theme}
      position={position}
      offset={offset}
      className={cn('toaster group', className)}
      toastOptions={{ classNames: TOAST_CLASSNAMES }}
      {...rest}
    />
  )
}
