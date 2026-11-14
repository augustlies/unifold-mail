// @vitest-environment jsdom
import { UnifoldApiError } from '@unifold/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, useAuthStore } from './auth'

type SessionPayload = Awaited<ReturnType<typeof api.getSession>>

const session: SessionPayload = { username: 'alice', role: 'admin', expires_at: 1_900_000_000_000 }

let getItem: { mock: { calls: unknown[] } }
let setItem: { mock: { calls: unknown[] } }

beforeEach(() => {
  useAuthStore.setState({ phase: 'checking', username: null, totpTicket: null })
  getItem = vi.spyOn(Storage.prototype, 'getItem')
  setItem = vi.spyOn(Storage.prototype, 'setItem')
})

afterEach(() => {
  expect(getItem.mock.calls).toHaveLength(0)
  expect(setItem.mock.calls).toHaveLength(0)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('checkSession 启动时向服务器确认登录态', () => {
  it('初始状态为 checking', () => {
    expect(useAuthStore.getInitialState().phase).toBe('checking')
  })

  it('200 → authenticated，用户名取服务端返回值', async () => {
    useAuthStore.setState({ totpTicket: 'old-ticket' })
    const spy = vi.spyOn(api, 'getSession').mockResolvedValue(session)
    await useAuthStore.getState().checkSession()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState()).toMatchObject({ phase: 'authenticated', username: 'alice', totpTicket: null })
  })

  it.each([401, 403])('%i → anonymous，且不重试', async (status) => {
    const spy = vi
      .spyOn(api, 'getSession')
      .mockRejectedValue(new UnifoldApiError('UNAUTHORIZED', 'no session', status))
    await useAuthStore.getState().checkSession()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState()).toMatchObject({ phase: 'anonymous', username: null })
  })

  it('网络错误两次 → 2 秒后重试一次仍失败则 anonymous', async () => {
    vi.useFakeTimers()
    const spy = vi.spyOn(api, 'getSession').mockRejectedValue(new TypeError('Failed to fetch'))
    const done = useAuthStore.getState().checkSession()
    await vi.advanceTimersByTimeAsync(1999)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().phase).toBe('checking')
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(spy).toHaveBeenCalledTimes(2)
    expect(useAuthStore.getState()).toMatchObject({ phase: 'anonymous', username: null })
  })

  it('5xx 后重试成功 → authenticated', async () => {
    vi.useFakeTimers()
    const spy = vi
      .spyOn(api, 'getSession')
      .mockRejectedValueOnce(new UnifoldApiError('INTERNAL', 'boom', 503))
      .mockResolvedValueOnce(session)
    const done = useAuthStore.getState().checkSession()
    await vi.advanceTimersByTimeAsync(2000)
    await done
    expect(spy).toHaveBeenCalledTimes(2)
    expect(useAuthStore.getState()).toMatchObject({ phase: 'authenticated', username: 'alice' })
  })

  it('同一时刻重复调用只请求一次，返回同一个 Promise', async () => {
    let resolve: (value: SessionPayload) => void = () => {}
    const spy = vi.spyOn(api, 'getSession').mockReturnValue(new Promise((r) => (resolve = r)))
    const first = useAuthStore.getState().checkSession()
    const second = useAuthStore.getState().checkSession()
    expect(second).toBe(first)
    resolve(session)
    await first
    expect(spy).toHaveBeenCalledTimes(1)
    // 上一次结束后可以再次检查。
    await useAuthStore.getState().checkSession()
    expect(spy).toHaveBeenCalledTimes(2)
  })
})

describe('登录态变化不写浏览器存储', () => {
  it('authenticate / reset / signOut 只改内存状态', async () => {
    vi.spyOn(api, 'logout').mockResolvedValue(undefined as never)
    useAuthStore.getState().authenticate('bob')
    expect(useAuthStore.getState()).toMatchObject({ phase: 'authenticated', username: 'bob' })
    useAuthStore.getState().reset()
    expect(useAuthStore.getState().phase).toBe('anonymous')
    useAuthStore.getState().authenticate('bob')
    await useAuthStore.getState().signOut()
    expect(useAuthStore.getState()).toMatchObject({ phase: 'anonymous', username: null })
  })

  it('仅在 authenticated 时 401 才回登录页', () => {
    const onUnauthorized = (api as unknown as { onUnauthorized: () => void }).onUnauthorized
    expect(onUnauthorized).toBeTypeOf('function')
    useAuthStore.setState({ phase: 'checking' })
    onUnauthorized()
    expect(useAuthStore.getState().phase).toBe('checking')
    useAuthStore.setState({ phase: 'authenticated', username: 'alice' })
    onUnauthorized()
    expect(useAuthStore.getState()).toMatchObject({ phase: 'anonymous', username: null })
  })
})
