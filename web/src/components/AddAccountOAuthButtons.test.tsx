// @vitest-environment jsdom
import type { UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AddAccountOAuthButtons } from './AddAccountOAuthButtons'

function makeClient(overrides: Partial<UnifoldClient> = {}): UnifoldClient {
  return {
    listOAuth2Providers: vi.fn().mockResolvedValue({ providers: ['google', 'microsoft'] }),
    startOAuth2Authorize: vi.fn().mockResolvedValue({ authorize_url: 'https://auth.example.com/start' }),
    ...overrides,
  } as unknown as UnifoldClient
}

describe('AddAccountOAuthButtons', () => {
  const originalLocation = window.location

  beforeEach(() => {
    setLocalePreference('zh-CN')
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, assign: vi.fn() },
    })
  })

  afterEach(() => {
    cleanup()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    })
  })

  it('后端未启用任何一家时不渲染', async () => {
    const client = makeClient({
      listOAuth2Providers: vi.fn().mockResolvedValue({ providers: [] }),
    })
    const { container } = render(<AddAccountOAuthButtons client={client} email="" />)
    await waitFor(() => expect(client.listOAuth2Providers).toHaveBeenCalledTimes(1))
    expect(container.innerHTML).toBe('')
  })

  it('输入 gmail.com 地址时将 Google 按钮放大置顶', async () => {
    const client = makeClient({
      listOAuth2Providers: vi.fn().mockResolvedValue({ providers: ['microsoft', 'google'] }),
    })
    render(<AddAccountOAuthButtons client={client} email="alice@gmail.com" />)

    const buttons = await screen.findAllByRole('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]?.textContent).toContain('使用 Google 账号授权')
    expect(buttons[0]?.className).toContain('h-10')
    expect(buttons[1]?.textContent).toContain('使用 Microsoft 账号授权')
    expect(buttons[1]?.className).not.toContain('h-10')
  })

  it('点击授权按钮调用 startOAuth2Authorize 并跳转到 authorize_url', async () => {
    const client = makeClient()
    render(<AddAccountOAuthButtons client={client} email="alice@gmail.com" />)

    const googleBtn = await screen.findByRole('button', { name: '使用 Google 账号授权' })
    fireEvent.click(googleBtn)

    await waitFor(() => {
      expect(client.startOAuth2Authorize).toHaveBeenCalledWith({
        provider: 'google',
        email_address: 'alice@gmail.com',
      })
      expect(window.location.assign).toHaveBeenCalledWith('https://auth.example.com/start')
    })
  })
})
