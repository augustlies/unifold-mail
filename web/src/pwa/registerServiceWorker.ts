// PWA Service Worker 注册与系统通知（经 registration.showNotification 发出，
// 页面或已安装的 PWA 在后台时也能弹出）。sw.js 本体在 web/public/sw.js。

export const SERVICE_WORKER_URL = '/sw.js'

/** 一条系统通知；`url` 是点击后要打开的站内路径，由 sw.js 的 notificationclick 读取。 */
export interface SystemNotificationInput {
  title: string
  body: string
  url: string
  tag?: string
}

function serviceWorkerContainer(): ServiceWorkerContainer | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  return navigator.serviceWorker ?? null
}

/**
 * 只在生产构建且浏览器支持时注册 /sw.js（开发服下注册会缓存 Vite 模块，干扰热更新）。
 * 失败只记一条不含任何用户数据的告警，不影响页面使用。
 */
export async function registerServiceWorker(
  enabled: boolean = import.meta.env.PROD,
): Promise<ServiceWorkerRegistration | null> {
  if (!enabled) return null
  const container = serviceWorkerContainer()
  if (!container) return null
  try {
    return await container.register(SERVICE_WORKER_URL, { scope: '/' })
  } catch {
    console.warn('Unifold: Service Worker 注册失败')
    return null
  }
}

/** 已授权通知时经 Service Worker 弹系统通知；未授权、不支持或出错时什么也不做。 */
export async function showSystemNotification(input: SystemNotificationInput): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
  const container = serviceWorkerContainer()
  if (!container) return false
  try {
    const registration = await container.ready
    await registration.showNotification(input.title, {
      body: input.body,
      tag: input.tag,
      icon: '/icons/icon-192.png',
      data: { url: input.url },
    })
    return true
  } catch {
    return false
  }
}
