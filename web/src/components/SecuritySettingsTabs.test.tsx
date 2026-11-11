// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSecurityTab, SecuritySettingsTabs } from './SecuritySettingsTabs'

function setup() {
  const calls: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)
    return new Response(JSON.stringify({ data: { approvals: [] }, error: null }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <SecuritySettingsTabs client={client} totpPanel={<p>TOTP 面板</p>} />
    </QueryClientProvider>,
  )
  return { calls }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/security')
})

afterEach(() => {
  cleanup()
})

describe('openSecurityTab', () => {
  it('把默认 totp 标签切到未打开过的审批标签，并挂载审批面板、写入 ?tab=approvals', async () => {
    const t = setup()
    const approvalsTab = screen.getByRole('tab', { name: '发信待确认审批' })
    expect(screen.getByRole('tab', { name: '两步验证 (TOTP)' }).getAttribute('aria-selected')).toBe('true')
    expect(approvalsTab.getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByTestId('security-panel-approvals')).toBeNull()

    act(() => openSecurityTab('approvals'))

    expect(approvalsTab.getAttribute('aria-selected')).toBe('true')
    const panel = screen.getByTestId('security-panel-approvals')
    expect(panel.hidden).toBe(false)
    expect(screen.getByTestId('security-panel-totp').hidden).toBe(true)
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('approvals')
    expect(window.location.pathname).toBe('/security')
    await waitFor(() => expect(t.calls).toContain('GET /api/v1/approvals'))
  })

  it('切走后保留已挂载的面板', () => {
    setup()
    act(() => openSecurityTab('approvals'))
    act(() => openSecurityTab('totp'))
    expect(screen.getByRole('tab', { name: '两步验证 (TOTP)' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('security-panel-approvals').hidden).toBe(true)
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('totp')
  })
})
