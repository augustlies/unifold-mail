// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UnifoldApiError } from '@unifold/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { t } from '../appI18n'
import { api } from '../auth'
import { MasterKeyWarningBanner } from './MasterKeyWarningBanner'

const unbacked = {
  status: 'ok' as const,
  database: { status: 'ok' as const, journal_mode: 'wal' },
  alloc_mb: 10,
  sys_mb: 20,
  master_key_unbacked_up: true,
}

function renderBanner() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MasterKeyWarningBanner />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.spyOn(api, 'systemStatus').mockResolvedValue(unbacked)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('MasterKeyWarningBanner（M8-P05 从 App.tsx 拆出的置顶警示条）', () => {
  it('主密钥已备份时不渲染任何东西', async () => {
    vi.spyOn(api, 'systemStatus').mockResolvedValue({ ...unbacked, master_key_unbacked_up: false })
    const { container } = renderBanner()
    await waitFor(() => expect(api.systemStatus).toHaveBeenCalled())
    expect(container.firstChild).toBeNull()
  })

  it('未备份时以 alert 常驻，确认备份后立刻收起', async () => {
    const ack = vi.spyOn(api, 'ackMasterKeyBackup').mockResolvedValue({ acknowledged: true, master_key_unbacked_up: false })
    renderBanner()

    const banner = await screen.findByRole('alert')
    expect(banner.textContent).toContain(t('banner.title'))
    expect(banner.textContent).toContain(t('banner.body'))
    // 外观：钧红实底釉条 + 白瓷确认按钮（深色改浅釉底由 dark: 变体接管）。
    expect(banner.className).toContain('bg-destructive')
    expect(banner.className).toContain('dark:bg-destructive-soft')
    expect(banner.className).toContain('sticky')

    fireEvent.click(screen.getByRole('button', { name: t('banner.ack') }))
    await waitFor(() => expect(ack).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('确认失败时提示重试，403 时提示先登录管理员', async () => {
    vi.spyOn(api, 'ackMasterKeyBackup').mockRejectedValue(new UnifoldApiError('FORBIDDEN', 'forbidden', 403))
    renderBanner()

    fireEvent.click(await screen.findByRole('button', { name: t('banner.ack') }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(t('banner.ackNeedLogin')))
  })

  it('确认遇到网络错误时提示稍后重试', async () => {
    vi.spyOn(api, 'ackMasterKeyBackup').mockRejectedValue(new Error('offline'))
    renderBanner()

    fireEvent.click(await screen.findByRole('button', { name: t('banner.ack') }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(t('banner.ackFailed')))
  })
})
