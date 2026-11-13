// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getLocalePreference, setLocalePreference, t } from '../appI18n'
import { LoginPage } from './LoginPage'

function renderLogin() {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ data: null, error: null }), { status: 200 }))
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <LoginPage
        client={client}
        phase="anonymous"
        totpTicket={null}
        beginTotp={vi.fn()}
        authenticate={vi.fn()}
        reset={vi.fn()}
      />
    </QueryClientProvider>,
  )
  return { fetch }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
  localStorage.clear()
})

describe('LoginPage 语言切换（M6-F18）', () => {
  it('登录页可切换语言且未登录时不调用偏好接口', () => {
    const { fetch } = renderLogin()
    expect(screen.getByRole('heading', { name: '登录' })).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()

    const select = screen.getByLabelText(t('language.label')) as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'en-US' } })

    expect(getLocalePreference()).toBe('en-US')
    expect(screen.getByRole('heading', { name: t('login.title') })).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })
})
