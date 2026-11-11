// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerServiceWorker, SERVICE_WORKER_URL, showSystemNotification } from './registerServiceWorker'

function installServiceWorker(container: Partial<ServiceWorkerContainer>) {
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container })
}

function removeServiceWorker() {
  Reflect.deleteProperty(navigator, 'serviceWorker')
}

function stubNotification(permission: NotificationPermission) {
  vi.stubGlobal('Notification', { permission })
}

afterEach(() => {
  removeServiceWorker()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('registerServiceWorker', () => {
  it('不支持 Service Worker 时返回 null 且不报错', async () => {
    removeServiceWorker()
    expect('serviceWorker' in navigator).toBe(false)
    await expect(registerServiceWorker(true)).resolves.toBeNull()
  })

  it('非生产构建（测试环境默认）不注册', async () => {
    const register = vi.fn()
    installServiceWorker({ register })
    await expect(registerServiceWorker()).resolves.toBeNull()
    expect(register).not.toHaveBeenCalled()
  })

  it('生产构建且支持时以根作用域注册 /sw.js', async () => {
    const registration = { scope: '/' } as ServiceWorkerRegistration
    const register = vi.fn().mockResolvedValue(registration)
    installServiceWorker({ register })
    await expect(registerServiceWorker(true)).resolves.toBe(registration)
    expect(register).toHaveBeenCalledWith(SERVICE_WORKER_URL, { scope: '/' })
    expect(SERVICE_WORKER_URL).toBe('/sw.js')
  })

  it('注册失败时返回 null，不向外抛错', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    installServiceWorker({ register: vi.fn().mockRejectedValue(new Error('boom')) })
    await expect(registerServiceWorker(true)).resolves.toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('boom')
  })
})

describe('showSystemNotification', () => {
  const input = { title: '新邮件', body: 'alice@example.com', url: '/?view=inbox&thread=t1', tag: 'mail-t1' }

  it('不支持 Notification 时什么也不做', async () => {
    vi.stubGlobal('Notification', undefined)
    const showNotification = vi.fn()
    installServiceWorker({ ready: Promise.resolve({ showNotification } as unknown as ServiceWorkerRegistration) })
    await expect(showSystemNotification(input)).resolves.toBe(false)
    expect(showNotification).not.toHaveBeenCalled()
  })

  it.each(['default', 'denied'] as const)('权限为 %s 时不弹通知', async (permission) => {
    stubNotification(permission)
    const showNotification = vi.fn()
    installServiceWorker({ ready: Promise.resolve({ showNotification } as unknown as ServiceWorkerRegistration) })
    await expect(showSystemNotification(input)).resolves.toBe(false)
    expect(showNotification).not.toHaveBeenCalled()
  })

  it('已授权但不支持 Service Worker 时不报错', async () => {
    stubNotification('granted')
    removeServiceWorker()
    await expect(showSystemNotification(input)).resolves.toBe(false)
  })

  it('已授权时经 registration.showNotification 弹出，data.url 正确', async () => {
    stubNotification('granted')
    const showNotification = vi.fn().mockResolvedValue(undefined)
    installServiceWorker({ ready: Promise.resolve({ showNotification } as unknown as ServiceWorkerRegistration) })
    await expect(showSystemNotification(input)).resolves.toBe(true)
    expect(showNotification).toHaveBeenCalledTimes(1)
    const [title, options] = showNotification.mock.calls[0] as [string, NotificationOptions]
    expect(title).toBe('新邮件')
    expect(options.body).toBe('alice@example.com')
    expect(options.tag).toBe('mail-t1')
    expect(options.data).toEqual({ url: '/?view=inbox&thread=t1' })
  })

  it('showNotification 抛错时返回 false', async () => {
    stubNotification('granted')
    const showNotification = vi.fn().mockRejectedValue(new Error('blocked'))
    installServiceWorker({ ready: Promise.resolve({ showNotification } as unknown as ServiceWorkerRegistration) })
    await expect(showSystemNotification(input)).resolves.toBe(false)
  })
})
