// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UnifoldApiError, type UnifoldClient } from '@unifold/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../appI18n'
import { useAuthStore } from '../auth'
import { UsernameChangePanel } from './UsernameChangePanel'

function renderPanel(client: UnifoldClient, username: string | null = 'alice') {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <UsernameChangePanel client={client} username={username} />
    </QueryClientProvider>,
  )
}

function fillAndSubmit(nextUsername: string, password: string) {
  fireEvent.change(screen.getByLabelText(t('security.username.new')), { target: { value: nextUsername } })
  fireEvent.change(screen.getByLabelText(t('security.username.password')), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: t('security.username.submit') }))
}

describe('UsernameChangePanel', () => {
  beforeEach(() => {
    useAuthStore.setState({ phase: 'authenticated', username: 'alice' })
  })

  afterEach(() => {
    cleanup()
    useAuthStore.getState().reset()
  })

  it('renders current username', () => {
    const client = { changeUsername: vi.fn() } as unknown as UnifoldClient
    renderPanel(client, 'alice')
    expect(screen.getByText('alice')).toBeTruthy()
  })

  it('validates length locally and does not call API for 2-char username', () => {
    const changeUsername = vi.fn()
    renderPanel({ changeUsername } as unknown as UnifoldClient, 'alice')
    fillAndSubmit('ab', 'secret-pass-123')
    expect(screen.getByText(t('security.username.invalid'))).toBeTruthy()
    expect(changeUsername).not.toHaveBeenCalled()
  })

  it('rejects unchanged username locally without calling API', () => {
    const changeUsername = vi.fn()
    renderPanel({ changeUsername } as unknown as UnifoldClient, 'alice')
    fillAndSubmit('  alice  ', 'secret-pass-123')
    expect(screen.getByText(t('security.username.unchanged'))).toBeTruthy()
    expect(changeUsername).not.toHaveBeenCalled()
  })

  it('trims, updates auth store username, keeps authenticated phase, and shows notice on success', async () => {
    const changeUsername = vi.fn().mockResolvedValue({ username: 'bob' })
    renderPanel({ changeUsername } as unknown as UnifoldClient, 'alice')
    fillAndSubmit('  bob  ', 'secret-pass-123')

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('bob')
    })
    expect(changeUsername).toHaveBeenCalledWith({
      current_password: 'secret-pass-123',
      new_username: 'bob',
    })
    expect(useAuthStore.getState().username).toBe('bob')
    expect(useAuthStore.getState().phase).toBe('authenticated')
  })

  for (const [status, code, key] of [
    [409, 'USERNAME_TAKEN', 'security.username.errorTaken'],
    [403, 'INVALID_CREDENTIALS', 'security.username.errorCurrent'],
    [400, 'INVALID_USERNAME', 'security.username.invalid'],
    [400, 'USERNAME_UNCHANGED', 'security.username.unchanged'],
    [429, 'RATE_LIMITED', 'security.username.errorRateLimited'],
    [429, 'USERNAME_TAKEN', 'security.username.errorRateLimited'],
    [500, 'USERNAME_TAKEN', 'security.username.errorGeneric'],
  ] as const) {
    it(`shows error for ${status} (${code}) without resetting auth state`, async () => {
      const changeUsername = vi.fn().mockRejectedValue(new UnifoldApiError(code, 'err', status))
      renderPanel({ changeUsername } as unknown as UnifoldClient, 'alice')
      fillAndSubmit('charlie', 'secret-pass-123')

      await waitFor(() => {
        expect(screen.getByText(t(key))).toBeTruthy()
      })
      expect(useAuthStore.getState().phase).toBe('authenticated')
      expect(useAuthStore.getState().username).toBe('alice')
    })
  }

  it('disables submit button while request is pending', async () => {
    let resolveReq!: (val: { username: string }) => void
    const changeUsername = vi.fn(
      () => new Promise<{ username: string }>((resolve) => { resolveReq = resolve }),
    )
    renderPanel({ changeUsername } as unknown as UnifoldClient, 'alice')
    fillAndSubmit('charlie', 'secret-pass-123')

    const btn = await screen.findByRole('button', { name: t('security.username.submitting') })
    expect((btn as HTMLButtonElement).disabled).toBe(true)

    resolveReq({ username: 'charlie' })
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('charlie')
    })
  })
})
