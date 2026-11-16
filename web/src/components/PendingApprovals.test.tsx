// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { type UnifoldClient } from '@unifold/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PendingCountBadge,
  openApprovalsView,
  usePendingApprovalCount,
} from './PendingApprovals'

// 旧版前缀拆开书写：全仓检索该前缀必须零命中（M8-P18 已物理删除 desktop-v7.css）。
const LEGACY_V7 = 'v' + '7-'

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

function HookProbe({ client }: { client: UnifoldClient }) {
  const count = usePendingApprovalCount(client)
  return <PendingCountBadge count={count} />
}

describe('PendingCountBadge', () => {
  it('renders nothing for 0, exact number for 3, and 99+ above 99', () => {
    const { container, rerender } = render(<PendingCountBadge count={0} />)
    expect(container.firstChild).toBeNull()

    rerender(<PendingCountBadge count={3} />)
    expect(screen.getByText('3')).toBeTruthy()

    rerender(<PendingCountBadge count={150} />)
    expect(screen.getByText('99+')).toBeTruthy()
  })

  it('角标为琥珀浅釉胶囊 + 滚动数字（M8-P05），不再是旧版强调色块', () => {
    render(<PendingCountBadge count={3} />)
    const badge = screen.getByLabelText('3 条待审批')
    expect(badge.className).toContain('bg-warning-soft')
    expect(badge.className).toContain('text-warning')
    expect(badge.className).not.toContain(`${LEGACY_V7}approval-badge`)
    expect(badge.querySelector('.tabular-nums')).toBeTruthy()
  })
})

describe('usePendingApprovalCount', () => {
  it('fetches pending approvals and invalidates on approval.pending event', async () => {
    let onEvent: ((event: { type: string }) => void) | undefined
    const listApprovals = vi
      .fn()
      .mockResolvedValueOnce({ approvals: [{ id: 'a1' }, { id: 'a2' }] })
      .mockResolvedValueOnce({ approvals: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }] })
    const close = vi.fn()
    const client = {
      listApprovals,
      subscribeEvents: vi.fn((cb: (event: { type: string }) => void) => {
        onEvent = cb
        return { close }
      }),
    } as unknown as UnifoldClient

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <HookProbe client={client} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(screen.getByText('2')).toBeTruthy())
    expect(listApprovals).toHaveBeenCalledWith({ status: 'pending', limit: 200 })

    onEvent?.({ type: 'approval.pending' })
    await waitFor(() => expect(screen.getByText('3')).toBeTruthy())
    expect(listApprovals).toHaveBeenCalledTimes(2)
  })
})

describe('openApprovalsView', () => {
  it('updates history to /?view=approvals&approval=a1 and dispatches unifold:view', () => {
    const listener = vi.fn()
    window.addEventListener('unifold:view', listener)
    try {
      openApprovalsView('a1')
      expect(window.location.search).toBe('?view=approvals&approval=a1')
      expect(listener).toHaveBeenCalledTimes(1)
      const firstCall = listener.mock.calls[0]
      expect(firstCall).toBeDefined()
      const event = firstCall![0] as CustomEvent<{
        view: string
        approvalId?: string
      }>
      expect(event.detail).toEqual({ view: 'approvals', approvalId: 'a1' })
    } finally {
      window.removeEventListener('unifold:view', listener)
    }
  })
})
