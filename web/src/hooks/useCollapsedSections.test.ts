// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_COLLAPSED_STORAGE_KEY, useCollapsedSections } from './useCollapsedSections'

afterEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('useCollapsedSections', () => {
  it('默认全部展开，toggle 后写入 localStorage 并可恢复', () => {
    const { result, unmount } = renderHook(() => useCollapsedSections())
    expect(result.current.isCollapsed('aggregate')).toBe(false)
    expect(result.current.isCollapsed('accounts')).toBe(false)

    act(() => {
      result.current.toggle('aggregate')
    })
    expect(result.current.isCollapsed('aggregate')).toBe(true)
    expect(result.current.isCollapsed('accounts')).toBe(false)
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('{"aggregate":true}')

    unmount()
    const { result: reloaded } = renderHook(() => useCollapsedSections())
    expect(reloaded.current.isCollapsed('aggregate')).toBe(true)
    expect(reloaded.current.isCollapsed('accounts')).toBe(false)

    act(() => {
      reloaded.current.toggle('aggregate')
    })
    expect(reloaded.current.isCollapsed('aggregate')).toBe(false)
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('{}')
  })

  it('localStorage 读写抛异常时不崩溃并退回内存状态', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })

    const { result } = renderHook(() => useCollapsedSections())
    expect(result.current.isCollapsed('accounts')).toBe(false)

    act(() => {
      result.current.toggle('accounts')
    })
    expect(result.current.isCollapsed('accounts')).toBe(true)

    act(() => {
      result.current.toggle('accounts')
    })
    expect(result.current.isCollapsed('accounts')).toBe(false)
  })
})
