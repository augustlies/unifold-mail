// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { OAuth2ReturnNotice } from './OAuth2ReturnNotice'

function renderNotice(search: string) {
  window.history.replaceState(null, '', `/${search}`)
  const queryClient = new QueryClient()
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
  const view = render(
    <QueryClientProvider client={queryClient}>
      <OAuth2ReturnNotice />
    </QueryClientProvider>,
  )
  return { ...view, invalidateSpy }
}

describe('OAuth2ReturnNotice', () => {
  beforeEach(() => {
    setLocalePreference('zh-CN')
  })

  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
  })

  it('oauth2=success 时显示成功提示、失效 accounts 查询并清理参数', async () => {
    const { invalidateSpy } = renderNotice('?view=accounts&oauth2=success&account=acc_1')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('邮箱已授权绑定')
    expect(alert.className).toContain('bg-success-soft')

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['accounts'] })
    })
    expect(window.location.search).toBe('?view=accounts')
  })

  it('oauth2=error&reason=state 时显示过期提示并清理参数', () => {
    renderNotice('?view=accounts&oauth2=error&reason=state')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('授权链接已过期，请重新发起')
    expect(alert.className).toContain('bg-destructive-soft')
    expect(window.location.search).toBe('?view=accounts')
  })

  it('oauth2=error&reason=exchange 时显示通用失败提示并清理参数', () => {
    renderNotice('?view=accounts&oauth2=error&reason=exchange')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('授权没有完成，请重试')
    expect(window.location.search).toBe('?view=accounts')
  })
})
