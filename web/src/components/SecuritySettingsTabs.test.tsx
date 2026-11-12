// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSecurityTab, readSecurityTab, SecuritySettingsTabs } from './SecuritySettingsTabs'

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
      <SecuritySettingsTabs client={client} accountPanel={<p>账户面板</p>} totpPanel={<p>TOTP 面板</p>} />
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
  it('把默认账户标签切到 AI 与审批标签，并挂载面板、写入 ?tab=ai', async () => {
    const t = setup()
    const aiTab = screen.getByRole('tab', { name: 'AI 与审批' })
    expect(screen.getByRole('tab', { name: '账户' }).getAttribute('aria-selected')).toBe('true')
    expect(aiTab.getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByTestId('security-panel-ai')).toBeNull()

    act(() => openSecurityTab('approvals'))

    expect(aiTab.getAttribute('aria-selected')).toBe('true')
    const panel = screen.getByTestId('security-panel-ai')
    expect(panel.hidden).toBe(false)
    expect(screen.getByTestId('security-panel-account').hidden).toBe(true)
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('ai')
    expect(window.location.pathname).toBe('/security')
    await waitFor(() => expect(t.calls).toContain('GET /api/v1/approvals'))
  })

  it('切走后保留已挂载的面板', () => {
    setup()
    act(() => openSecurityTab('ai'))
    act(() => openSecurityTab('account'))
    expect(screen.getByRole('tab', { name: '账户' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('security-panel-ai').hidden).toBe(true)
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('account')
  })

  it('兼容旧 ?tab= 参数映射', () => {
    expect(readSecurityTab('?tab=totp')).toBe('security')
    expect(readSecurityTab('?tab=audit')).toBe('security')
    expect(readSecurityTab('?tab=tokens')).toBe('ai')
    expect(readSecurityTab('?tab=approvals')).toBe('ai')
    expect(readSecurityTab('?tab=backup')).toBe('backup')
  })
})
