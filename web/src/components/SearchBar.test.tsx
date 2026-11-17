// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { SearchBar } from './SearchBar'

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

describe('SearchBar 清除与穿透按钮', () => {
  beforeEach(() => {
    setLocalePreference('zh-CN')
  })

  afterEach(() => {
    cleanup()
    setLocalePreference('system')
  })

  it('点击清除按钮清空输入并触发 onQueryChange("")', () => {
    const onQueryChange = vi.fn()
    render(
      <SearchBar query="发票" unreadOnly={false} remoteSearch={false}
        onQueryChange={onQueryChange} onUnreadOnlyChange={vi.fn()} onRemoteSearch={vi.fn()} />,
    )

    const clearBtn = screen.getByRole('button', { name: '清除搜索' })
    fireEvent.click(clearBtn)
    expect(onQueryChange).toHaveBeenCalledWith('')
    expect((screen.getByLabelText('搜索邮件') as HTMLInputElement).value).toBe('')
  })

  it('穿透按钮仅在本地搜索结果为 0 时出现', () => {
    render(
      <SearchBar query="发票" unreadOnly={false} remoteSearch={false}
        onQueryChange={vi.fn()} onUnreadOnlyChange={vi.fn()} onRemoteSearch={vi.fn()} />,
    )

    act(() => {
      window.dispatchEvent(new CustomEvent('unifold:search-empty', { detail: { empty: false } }))
    })
    expect(screen.queryByRole('button', { name: '未找到？点击穿透搜索远端服务器历史邮件' })).toBeNull()

    act(() => {
      window.dispatchEvent(new CustomEvent('unifold:search-empty', { detail: { empty: true } }))
    })
    expect(screen.getByRole('button', { name: '未找到？点击穿透搜索远端服务器历史邮件' })).toBeTruthy()
  })

  it('KW-04：隐藏浏览器原生的搜索清除叉，只留我们自己的清除按钮（所有皮肤）', () => {
    render(
      <SearchBar query="发票" unreadOnly={false} remoteSearch={false}
        onQueryChange={vi.fn()} onUnreadOnlyChange={vi.fn()} onRemoteSearch={vi.fn()} />,
    )
    const input = screen.getByLabelText('搜索邮件')
    expect(input.getAttribute('type')).toBe('search')
    expect(input.className).toContain('[&::-webkit-search-cancel-button]:appearance-none')
    expect(input.className).toContain('[&::-ms-clear]:hidden')
    expect(screen.getAllByRole('button', { name: '清除搜索' })).toHaveLength(1)
  })
})
