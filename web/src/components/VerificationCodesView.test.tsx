// @vitest-environment jsdom
import type { Account, UnifoldClient, VerificationCodeList } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VerificationCodesView } from './VerificationCodesView'

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

function makeClient(listVerificationCodes: UnifoldClient['listVerificationCodes']): UnifoldClient {
  return { listVerificationCodes } as unknown as UnifoldClient
}

describe('VerificationCodesView', () => {
  beforeEach(() => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
  })

  it('渲染大字验证码与来源，source=ai 显示徽章，点击复制与查看原信', async () => {
    const now = Date.now()
    const payload: VerificationCodeList = {
      codes: [
        {
          code: '849201',
          source: 'ai',
          message_id: 'm1',
          thread_id: 't1',
          account_id: 'a1',
          from_name: 'GitHub',
          from_address: 'noreply@github.com',
          subject: 'Your verification code',
          received_at: now - 60_000,
        },
      ],
    }
    const accounts = [{ id: 'a1', email_address: 'me@example.com' } as Account]
    const onOpenThread = vi.fn()
    const listVerificationCodes = vi.fn().mockResolvedValue(payload)

    renderWithQuery(
      <VerificationCodesView
        client={makeClient(listVerificationCodes)}
        accounts={accounts}
        onOpenThread={onOpenThread}
      />,
    )

    expect(await screen.findByText('849201')).toBeTruthy()
    expect(screen.getByText('AI 识别')).toBeTruthy()
    expect(screen.getByText(/来自 GitHub/)).toBeTruthy()
    expect(screen.getByText(/noreply@github\.com/)).toBeTruthy()
    expect(screen.getByText(/me@example\.com/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('849201'))
    expect(await screen.findByText('已复制')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '查看原信' }))
    expect(onOpenThread).toHaveBeenCalledWith('t1')
  })

  it('空状态显示近 24 小时无验证码提示', async () => {
    const listVerificationCodes = vi.fn().mockResolvedValue({ codes: [] })
    renderWithQuery(<VerificationCodesView client={makeClient(listVerificationCodes)} onOpenThread={vi.fn()} />)
    expect(await screen.findByText('最近 24 小时没有收到验证码')).toBeTruthy()
  })

  it('加载失败显示错误提示与重试按钮', async () => {
    const listVerificationCodes = vi.fn().mockRejectedValue(new Error('network'))
    renderWithQuery(<VerificationCodesView client={makeClient(listVerificationCodes)} onOpenThread={vi.fn()} />)
    expect(await screen.findByText('验证码加载失败')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy()
  })
})
