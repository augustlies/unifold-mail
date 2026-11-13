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

    expect(screen.queryByRole('button', { name: '查看原信' })).toBeNull()
    expect(screen.queryByRole('button', { name: '复制' })).toBeNull()

    const copyButtons = screen.getAllByRole('button', { name: '复制验证码 849201' })
    expect(copyButtons).toHaveLength(2)

    fireEvent.click(copyButtons[0]!)
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('849201'))
    expect(await screen.findByText('已复制')).toBeTruthy()

    fireEvent.click(copyButtons[1]!)
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2))

    fireEvent.click(screen.getByRole('button', { name: '打开原信' }))
    expect(onOpenThread).toHaveBeenCalledWith('t1')
  })

  it('剪贴板不可用时显示复制失败提示', async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    const payload: VerificationCodeList = {
      codes: [
        {
          code: '123456',
          source: 'rule',
          message_id: 'm2',
          thread_id: 't2',
          account_id: 'a1',
          from_name: 'Acme',
          from_address: 'no-reply@acme.test',
          subject: 'Code',
          received_at: Date.now() - 10_000,
        },
      ],
    }
    renderWithQuery(
      <VerificationCodesView client={makeClient(vi.fn().mockResolvedValue(payload))} onOpenThread={vi.fn()} />,
    )
    const [digitBtn] = await screen.findAllByRole('button', { name: '复制验证码 123456' })
    fireEvent.click(digitBtn!)
    expect(await screen.findByText('复制失败，请手动选中')).toBeTruthy()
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
