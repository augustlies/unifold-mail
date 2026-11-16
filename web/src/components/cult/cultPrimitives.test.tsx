// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApprovalSealButton } from './ApprovalSealButton'
import { PorcelainCopyButton } from './PorcelainCopyButton'
import { RollingNumber } from './RollingNumber'

const writeText = vi.fn<(text: string) => Promise<void>>()

/** jsdom 没有剪贴板，按用例替换 navigator.clipboard。 */
function stubClipboard() {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
}

/** 模拟系统「减少动效」偏好（本仓媒体查询兜底会读到）。 */
function stubReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

beforeEach(() => {
  writeText.mockReset()
  stubClipboard()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('PorcelainCopyButton', () => {
  it('复制成功后切换为已复制并回调 true', async () => {
    writeText.mockResolvedValue(undefined)
    const onCopied = vi.fn()
    render(<PorcelainCopyButton value="492452" onCopied={onCopied} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith(true))
    expect(writeText).toHaveBeenCalledWith('492452')
    expect(screen.getByRole('button').textContent).toContain('已复制')
    expect(screen.getByRole('status').textContent).toContain('已复制')
  })

  it('剪贴板失败时提示失败并回调 false', async () => {
    writeText.mockRejectedValue(new Error('denied'))
    const onCopied = vi.fn()
    render(<PorcelainCopyButton value="abc" onCopied={onCopied} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith(false))
    expect(screen.getByRole('button').textContent).toContain('复制失败')
  })

  it('仅图标时用 label 作为无障碍名', () => {
    render(<PorcelainCopyButton value="x" label="复制验证码" iconOnly />)
    expect(screen.getByRole('button', { name: '复制验证码' })).toBeTruthy()
  })
})

describe('RollingNumber', () => {
  it('上限内原样显示数字', () => {
    const { container } = render(<RollingNumber value={7} />)
    expect(container.textContent).toBe('7')
  })

  it('恰好等于上限仍显示原数字', () => {
    const { container } = render(<RollingNumber value={99} />)
    expect(container.textContent).toBe('99')
  })

  it('超过上限显示 99+', () => {
    const { container } = render(<RollingNumber value={120} />)
    expect(container.textContent).toBe('99+')
  })

  it('支持自定义上限', () => {
    const { container } = render(<RollingNumber value={10} max={9} />)
    expect(container.textContent).toBe('9+')
  })

  it('减少动效时静态直出并保留读屏描述', () => {
    stubReducedMotion(true)
    const { container } = render(<RollingNumber value={12} ariaLabel="12 封未读" />)
    expect(container.textContent).toContain('12')
    expect(container.textContent).toContain('12 封未读')
  })
})

describe('ApprovalSealButton', () => {
  it('点击触发落款釉光并回调 onClick', () => {
    const onClick = vi.fn()
    render(<ApprovalSealButton onClick={onClick}>批准</ApprovalSealButton>)
    fireEvent.click(screen.getByRole('button', { name: '批准' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('approval-seal-sweep')).toBeTruthy()
  })

  it('禁用时拦截点击且不触发釉光', () => {
    const onClick = vi.fn()
    render(<ApprovalSealButton disabled onClick={onClick}>批准</ApprovalSealButton>)
    fireEvent.click(screen.getByRole('button', { name: '批准' }))
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.queryByTestId('approval-seal-sweep')).toBeNull()
  })

  it('减少动效时关闭流光但保留点击行为', () => {
    stubReducedMotion(true)
    const onClick = vi.fn()
    render(<ApprovalSealButton onClick={onClick}>批准</ApprovalSealButton>)
    fireEvent.click(screen.getByRole('button', { name: '批准' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('approval-seal-sweep')).toBeNull()
  })

  it('sealOnClick=false 时只执行点击回调', () => {
    const onClick = vi.fn()
    render(<ApprovalSealButton sealOnClick={false} onClick={onClick}>批准</ApprovalSealButton>)
    fireEvent.click(screen.getByRole('button', { name: '批准' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('approval-seal-sweep')).toBeNull()
  })
})
