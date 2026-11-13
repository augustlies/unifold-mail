/* 归一 Unifold Service Worker（手写 ES2020，不经打包）。
 * 只缓存静态外壳：/assets/* 缓存优先，页面导航网络优先、断网回退缓存的 /。
 * /api/ 与 /mcp 一律直连网络、不进 CacheStorage（邮件内容不落缓存）。
 */
'use strict'

const CACHE_VERSION = 'v2'
const CACHE_PREFIX = 'unifold-shell-'
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION

const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/brand/favicon.svg',
  '/brand/icon-192.png',
  '/brand/icon-512.png',
  '/brand/apple-touch-icon-180.png',
  '/brand/mark-color.svg',
  '/brand/lockup-horizontal.svg',
  '/brand/lockup-horizontal-ondark.svg',
]

// 逐个预缓存：某个图标缺失（404）不应让整个 Service Worker 安装失败。
async function precache() {
  const cache = await caches.open(CACHE_NAME)
  await Promise.all(
    PRECACHE_URLS.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload', credentials: 'same-origin' })
        if (response.ok) await cache.put(url, response)
      } catch (_err) {
        // 离线安装或资源缺失：跳过，运行时再补。
      }
    }),
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

function isNeverCached(pathname) {
  return (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname === '/mcp' ||
    pathname.startsWith('/mcp/')
  )
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok && response.type === 'basic') {
    await cache.put(request, response.clone())
  }
  return response
}

async function networkFirstNavigation(request) {
  try {
    return await fetch(request)
  } catch (err) {
    const cache = await caches.open(CACHE_NAME)
    const shell = await cache.match('/')
    if (shell) return shell
    throw err
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (isNeverCached(url.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request))
    return
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request))
  }
})

// 只接受同源相对路径，防止通知 data 被用来跳到外站。
function safeTargetUrl(raw) {
  try {
    const target = new URL(typeof raw === 'string' && raw ? raw : '/', self.location.origin)
    if (target.origin !== self.location.origin) return '/'
    return target.pathname + target.search + target.hash
  } catch (_err) {
    return '/'
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const target = safeTargetUrl(data.url)

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const existing = windows.find((client) => new URL(client.url).origin === self.location.origin)
      if (existing) {
        const focused = await existing.focus()
        if (focused && 'navigate' in focused) return focused.navigate(target)
        return focused
      }
      return self.clients.openWindow(target)
    }),
  )
})
