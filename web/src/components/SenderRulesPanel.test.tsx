// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { SenderRule, UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { SenderRulesPanel } from './SenderRulesPanel'

const RULES: SenderRule[] = [
  { id: 'r-1', from_address: 'news@example.com', target: 'promo', created_at: 1_700_000_000, updated_at: 1_700_000_000 },
  { id: 'r-2', from_address: 'spam@example.com', target: 'junk', created_at: 1_700_000_001, updated_at: 1_700_000_001 },
]

describe('SenderRulesPanel', () => {
  afterEach(() => {
    cleanup()
    setLocalePreference('system')
  })

  it('列出规则，确认后删除调用 deleteSenderRule', async () => {
    setLocalePreference('zh-CN')
    const listSenderRules = vi.fn().mockResolvedValue(RULES)
    const deleteSenderRule = vi.fn().mockResolvedValue({ deleted: true, id: 'r-1' })
    const client = { listSenderRules, deleteSenderRule } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <SenderRulesPanel client={client} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('news@example.com')).toBeTruthy()
    expect(screen.getByText('订阅推广')).toBeTruthy()
    expect(screen.getByText('spam@example.com')).toBeTruthy()
    expect(screen.getByText('垃圾邮件')).toBeTruthy()

    const deleteButtons = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(deleteButtons[0]!)

    expect(await screen.findByText('删除后这个发件人的新信重新交给 AI 分类，已分好的信不变。')).toBeTruthy()
    const confirmBtns = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(confirmBtns[confirmBtns.length - 1]!)

    await waitFor(() => {
      expect(deleteSenderRule).toHaveBeenCalledWith('r-1')
    })
  })

  it('空列表显示空状态文案', async () => {
    setLocalePreference('zh-CN')
    const client = {
      listSenderRules: vi.fn().mockResolvedValue([]),
      deleteSenderRule: vi.fn(),
    } as unknown as UnifoldClient
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <SenderRulesPanel client={client} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('还没有规则')).toBeTruthy()
  })
})
