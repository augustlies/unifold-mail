// @vitest-environment jsdom
import type { AIReclassifyEstimate, AIReclassifyJob, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AIReclassifyPanel } from './AIReclassifyPanel'

afterEach(cleanup)

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

function makeClient(overrides?: Partial<UnifoldClient>): UnifoldClient {
  return {
    getAIReclassify: vi.fn().mockResolvedValue({ status: 'none' } satisfies AIReclassifyJob),
    estimateAIReclassify: vi.fn().mockImplementation(async (range): Promise<AIReclassifyEstimate> => ({
      range,
      messages: range === '7d' ? 12 : 45,
      calls: range === '7d' ? 12 : 45,
      remaining_today: 20,
      daily_limit: 200,
      days_needed: range === '7d' ? 1 : 3,
    })),
    startAIReclassify: vi.fn().mockResolvedValue({
      status: 'running',
      range: '30d',
      total: 45,
      done: 5,
    } satisfies AIReclassifyJob),
    stopAIReclassify: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as UnifoldClient
}

describe('AIReclassifyPanel', () => {
  it('shows estimate when selecting range and starts after confirmation', async () => {
    const client = makeClient()
    renderWithQuery(<AIReclassifyPanel client={client} configured />)

    expect(await screen.findByText(/约 12 封，约用 12 次额度/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '最近 30 天' }))
    expect(await screen.findByText(/约 45 封，约用 45 次额度；今天还剩 20 次，预计 3 天跑完/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '开始重新分类' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '确认开始' }))

    await waitFor(() => expect(client.startAIReclassify).toHaveBeenCalledWith('30d'))
    expect(await screen.findByText('进行中（5 / 45）')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    await waitFor(() => expect(client.stopAIReclassify).toHaveBeenCalledTimes(1))
  })

  it('shows waiting_quota status text', async () => {
    const client = makeClient({
      getAIReclassify: vi.fn().mockResolvedValue({
        status: 'waiting_quota',
        range: 'all',
        total: 100,
        done: 40,
      } satisfies AIReclassifyJob),
    })
    renderWithQuery(<AIReclassifyPanel client={client} configured />)

    expect(await screen.findByText('今日额度用完，明天继续（40 / 100）')).toBeTruthy()
    expect(screen.getByRole('button', { name: '停止' })).toBeTruthy()
  })

  it('disables controls when classify is not configured', () => {
    const client = makeClient()
    renderWithQuery(<AIReclassifyPanel client={client} configured={false} />)

    expect(screen.getByText('先配置并保存「分类」才能使用')).toBeTruthy()
    expect((screen.getByRole('button', { name: '开始重新分类' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '最近 7 天' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
