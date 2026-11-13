// @vitest-environment jsdom
import type { Preferences, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { applyOrder, useSidebarOrder } from './useSidebarOrder'

describe('applyOrder', () => {
  const items = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
  ]

  it('无保存顺序时返回原顺序', () => {
    expect(applyOrder(items, undefined, (x) => x.id).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(applyOrder(items, [], (x) => x.id).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('已保存的在前按保存顺序，新项接在后面，已不存在的忽略', () => {
    const ordered = applyOrder(items, ['c', 'missing', 'a', 'c'], (x) => x.id)
    expect(ordered.map((x) => x.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('useSidebarOrder', () => {
  it('乐观更新并在保存失败时回滚缓存与提示错误', async () => {
    const initial: Preferences = {
      locale: 'zh-CN',
      sidebar_order: { aggregate: ['inbox', 'sent'], accounts: ['acc-1', 'acc-2'] },
    }
    const client = {
      getPreferences: vi.fn().mockResolvedValue(initial),
      updatePreferences: vi.fn().mockRejectedValue(new Error('network error')),
    } as unknown as UnifoldClient

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: qc }, children)

    const { result } = renderHook(() => useSidebarOrder(client), { wrapper })
    await waitFor(() => expect(result.current.aggregateIds).toEqual(['inbox', 'sent']))

    act(() => {
      result.current.saveAccounts(['acc-2', 'acc-1'])
    })

    await waitFor(() => expect(result.current.accountsError).toBeTruthy())
    expect(qc.getQueryData<Preferences>(['preferences'])?.sidebar_order?.accounts).toEqual(['acc-1', 'acc-2'])
  })
})
