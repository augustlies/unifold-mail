import type { Preferences, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { t } from '../appI18n'

/** 按保存顺序重排：已保存的在前按顺序，未出现的新项按原默认顺序接在后面，已不存在的忽略。 */
export function applyOrder<T>(
  items: readonly T[],
  savedIds: readonly string[] | undefined,
  getId: (item: T) => string,
): T[] {
  if (!savedIds || savedIds.length === 0) return [...items]
  const byId = new Map<string, T>()
  for (const item of items) byId.set(getId(item), item)

  const result: T[] = []
  const seen = new Set<string>()
  for (const id of savedIds) {
    if (seen.has(id)) continue
    const item = byId.get(id)
    if (item !== undefined) {
      result.push(item)
      seen.add(id)
    }
  }
  for (const item of items) {
    const id = getId(item)
    if (!seen.has(id)) result.push(item)
  }
  return result
}

type OrderGroup = 'aggregate' | 'accounts'
type SidebarOrder = NonNullable<Preferences['sidebar_order']>

export function useSidebarOrder(client: UnifoldClient) {
  const queryClient = useQueryClient()
  const [aggregateError, setAggregateError] = useState<string | null>(null)
  const [accountsError, setAccountsError] = useState<string | null>(null)

  const prefs = useQuery<Preferences>({
    queryKey: ['preferences'],
    queryFn: () => client.getPreferences(),
    staleTime: 60_000,
  })

  const mutation = useMutation({
    mutationFn: ({ nextOrder }: { group: OrderGroup; nextOrder: SidebarOrder }) =>
      client.updatePreferences({ sidebar_order: nextOrder }),
    onMutate: async ({ group, nextOrder }) => {
      if (group === 'aggregate') setAggregateError(null)
      else setAccountsError(null)
      await queryClient.cancelQueries({ queryKey: ['preferences'] })
      const previous = queryClient.getQueryData<Preferences>(['preferences'])
      queryClient.setQueryData<Preferences>(['preferences'], (old) => ({
        locale: old?.locale ?? 'system',
        sidebar_order: {
          ...old?.sidebar_order,
          ...nextOrder,
        },
      }))
      return { previous }
    },
    onError: (_err, { group }, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(['preferences'], context.previous)
      } else {
        queryClient.removeQueries({ queryKey: ['preferences'], exact: true })
      }
      const msg = t('mail.sidebar.orderSaveFailed')
      if (group === 'aggregate') setAggregateError(msg)
      else setAccountsError(msg)
    },
  })

  const saveAggregate = useCallback(
    (ids: string[]) => {
      const current = queryClient.getQueryData<Preferences>(['preferences'])?.sidebar_order
      mutation.mutate({
        group: 'aggregate',
        nextOrder: {
          accounts: current?.accounts ?? [],
          aggregate: ids as SidebarOrder['aggregate'],
        },
      })
    },
    [mutation, queryClient],
  )

  const saveAccounts = useCallback(
    (ids: string[]) => {
      const current = queryClient.getQueryData<Preferences>(['preferences'])?.sidebar_order
      mutation.mutate({
        group: 'accounts',
        nextOrder: {
          aggregate: current?.aggregate ?? [],
          accounts: ids,
        },
      })
    },
    [mutation, queryClient],
  )

  return {
    aggregateIds: prefs.data?.sidebar_order?.aggregate,
    accountIds: prefs.data?.sidebar_order?.accounts,
    saveAggregate,
    saveAccounts,
    aggregateError,
    accountsError,
  }
}
