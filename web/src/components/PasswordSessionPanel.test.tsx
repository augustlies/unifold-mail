// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '../auth'
import { PasswordSessionPanel } from './PasswordSessionPanel'

type Reply = { status: number; body: unknown }

const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })
const fail = (status: number, code: string): Reply => ({
  status, body: { data: null, error: { code, message: code } },
})

const CHANGE = 'POST /api/v1/auth/password'
const REVOKE = 'POST /api/v1/auth/sessions/revoke-all'

const OLD = 'old-password-1'
const NEW = 'new-password-123'

const realReset = useAuthStore.getState().reset
let reset: ReturnType<typeof vi.fn>

function setup(routes: Record<string, Reply>) {
  const calls: Array<{ key: string; body: unknown }> = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}`
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const reply = routes[key]
    if (!reply) throw new Error(`unexpected request ${key}`)
    return new Response(JSON.stringify(reply.body), {
      status: reply.status, headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const changePassword = vi.spyOn(client, 'changePassword')
  const revokeAllSessions = vi.spyOn(client, 'revokeAllSessions')
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <PasswordSessionPanel client={client} />
    </QueryClientProvider>,
  )
  return { calls, changePassword, revokeAllSessions }
}

function fill(current: string, next: string, confirm: string) {
  fireEvent.change(screen.getByLabelText('当前登录密码'), { target: { value: current } })
  fireEvent.change(screen.getByLabelText('新登录密码'), { target: { value: next } })
  fireEvent.change(screen.getByLabelText('再输一次新密码'), { target: { value: confirm } })
}

function submitButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: '修改登录密码' }) as HTMLButtonElement
}

function revokeButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: '登出所有设备' }) as HTMLButtonElement
}

beforeEach(() => {
  reset = vi.fn()
  useAuthStore.setState({ phase: 'authenticated', username: 'admin', reset })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.setState({ phase: 'anonymous', username: null, totpTicket: null, reset: realReset })
})

describe('PasswordSessionPanel: change password', () => {
  it('does not call changePassword when the two new passwords differ', () => {
    const { calls, changePassword } = setup({})
    fill(OLD, NEW, `${NEW}x`)
    fireEvent.click(submitButton())

    expect(screen.getByRole('alert').textContent).toBe('两次输入的新密码不一致')
    expect(changePassword).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
    expect(reset).not.toHaveBeenCalled()
  })

  it('does not send a request when the new password is shorter than 12 characters', () => {
    const { changePassword } = setup({})
    fill(OLD, 'short-pw', 'short-pw')
    fireEvent.click(submitButton())

    expect(screen.getByRole('alert').textContent).toBe('新密码至少需要 12 个字符')
    expect(changePassword).not.toHaveBeenCalled()
  })

  it('counts characters, not UTF-16 units, toward the minimum length', () => {
    const { changePassword } = setup({})
    const emoji = '😀'.repeat(6) // 6 个字符、12 个 UTF-16 单元
    fill(OLD, emoji, emoji)
    fireEvent.click(submitButton())

    expect(screen.getByRole('alert').textContent).toBe('新密码至少需要 12 个字符')
    expect(changePassword).not.toHaveBeenCalled()
  })

  it('keeps the submit button disabled until every field is filled', () => {
    setup({})
    expect(submitButton().disabled).toBe(true)
    fill(OLD, NEW, '')
    expect(submitButton().disabled).toBe(true)
    fill(OLD, NEW, NEW)
    expect(submitButton().disabled).toBe(false)
  })

  it('sends both passwords, shows the notice and resets the session on success', async () => {
    const { calls, changePassword } = setup({ [CHANGE]: ok({ password_changed: true, sessions_revoked: 2 }) })
    fill(OLD, NEW, NEW)
    fireEvent.click(submitButton())

    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
    expect(changePassword).toHaveBeenCalledWith({ current_password: OLD, new_password: NEW })
    expect(calls).toEqual([{ key: CHANGE, body: { current_password: OLD, new_password: NEW } }])
    expect(screen.getByRole('status').textContent).toBe('已完成，所有设备已登出，请重新登录')
    expect((screen.getByLabelText('当前登录密码') as HTMLInputElement).value).toBe('')
  })

  it('disables the button while the request is in flight', async () => {
    let release: () => void = () => {}
    const { changePassword } = setup({})
    changePassword.mockImplementation(
      () => new Promise((resolve) => { release = () => resolve({ password_changed: true, sessions_revoked: 1 }) }),
    )
    fill(OLD, NEW, NEW)
    fireEvent.click(submitButton())

    await waitFor(() => expect(screen.getByRole('button', { name: '正在修改…' })).toBeTruthy())
    expect((screen.getByRole('button', { name: '正在修改…' }) as HTMLButtonElement).disabled).toBe(true)
    expect(revokeButton().disabled).toBe(true)
    release()
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
  })

  it('shows "当前密码不正确" on 403 INVALID_CREDENTIALS and keeps the session', async () => {
    setup({ [CHANGE]: fail(403, 'INVALID_CREDENTIALS') })
    fill('wrong-password', NEW, NEW)
    fireEvent.click(submitButton())

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('当前密码不正确'))
    expect(reset).not.toHaveBeenCalled()
    expect(useAuthStore.getState().phase).toBe('authenticated')
  })

  it('maps 400 PASSWORD_TOO_WEAK and 429 to their own messages', async () => {
    setup({ [CHANGE]: fail(400, 'PASSWORD_TOO_WEAK') })
    fill(OLD, OLD + 'x', OLD + 'x')
    fireEvent.click(submitButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('新密码至少 12 个字符且不能与旧密码相同'))
    cleanup()

    setup({ [CHANGE]: fail(429, 'RATE_LIMITED') })
    fill(OLD, NEW, NEW)
    fireEvent.click(submitButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('尝试太频繁，请稍后再试'))
    expect(reset).not.toHaveBeenCalled()
  })
})

describe('PasswordSessionPanel: sign out of all devices', () => {
  it('asks for confirmation, then revokes every session and resets', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { calls, revokeAllSessions } = setup({ [REVOKE]: ok({ sessions_revoked: 3 }) })
    fireEvent.click(revokeButton())

    expect(confirm).toHaveBeenCalledWith('确定要登出所有设备（包括本机）吗？')
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
    expect(revokeAllSessions).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([{ key: REVOKE, body: undefined }])
    expect(screen.getByRole('status').textContent).toBe('已完成，所有设备已登出，请重新登录')
  })

  it('does nothing when the confirmation is cancelled', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { calls, revokeAllSessions } = setup({})
    fireEvent.click(revokeButton())

    expect(revokeAllSessions).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
    expect(reset).not.toHaveBeenCalled()
  })

  it('shows a generic error and keeps the session when revoke fails', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    setup({ [REVOKE]: fail(500, 'INTERNAL') })
    fireEvent.click(revokeButton())

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('操作失败，请稍后再试'))
    expect(reset).not.toHaveBeenCalled()
  })
})

describe('PasswordSessionPanel: section prop', () => {
  it('renders only password form when section="password" and only revoke button when section="sessions"', () => {
    const client = new UnifoldClient({ fetch: vi.fn() as typeof globalThis.fetch })
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <PasswordSessionPanel client={client} section="password" />
      </QueryClientProvider>,
    )
    expect(screen.getByRole('button', { name: '修改登录密码' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '登出所有设备' })).toBeNull()

    rerender(
      <QueryClientProvider client={queryClient}>
        <PasswordSessionPanel client={client} section="sessions" />
      </QueryClientProvider>,
    )
    expect(screen.queryByRole('button', { name: '修改登录密码' })).toBeNull()
    expect(screen.getByRole('button', { name: '登出所有设备' })).toBeTruthy()
  })
})
