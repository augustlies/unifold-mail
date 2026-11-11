// PWA「安装到桌面」能力探测：捕获 Chromium 的 beforeinstallprompt 事件，
// 并识别 iOS Safari（没有该事件，只能提示用户手动「分享 → 添加到主屏幕」）。
import { useCallback, useEffect, useState } from 'react'

/**
 * `beforeinstallprompt` 不在 lib.dom 里，这里只声明用到的最小形状
 * （浏览器事件类型，不是 API 数据类型）。
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  readonly userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

/** 已安装（独立窗口）时 `matchMedia('(display-mode: standalone)')` 为真。 */
const STANDALONE_QUERY = '(display-mode: standalone)'

export interface PWAInstallState {
  /** 浏览器已给出安装提示事件，可以调 `promptInstall()` 弹安装框。 */
  canInstall: boolean
  /** 弹出浏览器安装框；没有可用的安装事件时什么也不做。 */
  promptInstall: () => Promise<void>
  /** 当前已在独立窗口（已安装）中运行。 */
  isStandalone: boolean
  /** iOS / iPadOS 上的 Safari：没有安装事件，只能显示手动安装提示。 */
  isIOS: boolean
}

function isStandaloneNow(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.(STANDALONE_QUERY).matches) return true
  // iOS Safari 的旧写法：navigator.standalone 为真表示从主屏幕图标启动。
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

/** iOS 上所有浏览器都用 WebKit，安装只能走「分享 → 添加到主屏幕」。 */
export function isIOSSafari(userAgent: string): boolean {
  if (/iPad|iPhone|iPod/.test(userAgent)) return true
  // iPadOS 13+ 默认桌面版 UA，用触摸点数区分。
  return /Macintosh/.test(userAgent) && (navigator?.maxTouchPoints ?? 0) > 1
}

export function usePWAInstall(): PWAInstallState {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [isStandalone, setIsStandalone] = useState(isStandaloneNow)
  const [isIOS] = useState(() =>
    typeof navigator === 'undefined' ? false : isIOSSafari(navigator.userAgent),
  )

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      // 拦住浏览器自带的迷你提示条，改由界面按钮触发。
      event.preventDefault()
      setPromptEvent(event as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setPromptEvent(null)
      setIsStandalone(true)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const promptInstall = useCallback(async () => {
    if (!promptEvent) return
    // 安装框只能弹一次，用过即丢弃，避免重复点击报错。
    setPromptEvent(null)
    try {
      await promptEvent.prompt()
    } catch {
      // 用户取消或浏览器拒绝时静默处理，不影响页面使用。
    }
  }, [promptEvent])

  return { canInstall: promptEvent !== null, promptInstall, isStandalone, isIOS }
}
