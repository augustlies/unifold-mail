import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown } from 'lucide-react'
import type { AICatalogProvider, AIGroupName, UnifoldClient } from '@unifold/shared'
import { t, useLocale } from '../appI18n'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from './ui/command'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { containsFilter } from '../lib/commandFilter'

export interface AIProviderPickerProps {
  client: UnifoldClient
  group: AIGroupName
  value: string
  recentIds: string[]
  onChange: (p: AICatalogProvider | 'custom') => void
}

export function protocolLabel(protocol: string, classifyOnly?: boolean): string {
  if (classifyOnly) return t('ai.profiles.classifyOnly')
  const key = `ai.profiles.protocol.${protocol}`
  const translated = t(key)
  return translated === key ? protocol : translated
}

export function AIProviderPicker({
  client,
  group,
  value,
  recentIds,
  onChange,
}: AIProviderPickerProps) {
  useLocale()
  const [open, setOpen] = useState(false)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['ai-catalog', group],
    queryFn: () => client.getAICatalog(group),
  })

  const providers = data?.providers ?? []

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === value),
    [providers, value],
  )

  const recentProviders = useMemo(() => {
    const byId = new Map(providers.map((p) => [p.id, p]))
    const list: AICatalogProvider[] = []
    for (const id of recentIds) {
      const p = byId.get(id)
      if (p) list.push(p)
    }
    return list
  }, [providers, recentIds])

  const sortedProviders = useMemo(
    () => [...providers].sort((a, b) => a.name.localeCompare(b.name)),
    [providers],
  )

  const triggerLabel =
    value === 'custom'
      ? t('ai.profiles.dialog.custom')
      : selectedProvider
        ? selectedProvider.name
        : t('ai.profiles.dialog.providerPlaceholder')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command filter={containsFilter}>
          <CommandInput placeholder={t('ai.profiles.dialog.providerSearch')} />
          <CommandList>
            {isError ? (
              <div className="px-3 py-2 text-xs text-destructive">
                {t('ai.profiles.dialog.catalogError')}
              </div>
            ) : null}
            {!isLoading && !isError ? (
              <CommandEmpty>{t('ai.profiles.models.empty')}</CommandEmpty>
            ) : null}
            {recentProviders.length > 0 ? (
              <CommandGroup heading={t('ai.profiles.dialog.providerRecent')}>
                {recentProviders.map((p) => (
                  <CommandItem
                    key={`recent-${p.id}`}
                    value={`${p.name} ${p.id}`}
                    onSelect={() => {
                      onChange(p)
                      setOpen(false)
                    }}
                  >
                    <Check
                      className={cn(
                        'mr-2 h-4 w-4 shrink-0',
                        value === p.id ? 'opacity-100' : 'opacity-0',
                      )}
                    />
                    <span className="flex-1 truncate">{p.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {protocolLabel(p.protocol, p.classify_only)}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {sortedProviders.length > 0 ? (
              <CommandGroup heading={t('ai.profiles.dialog.providerAll')}>
                {sortedProviders.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={`${p.name} ${p.id}`}
                    onSelect={() => {
                      onChange(p)
                      setOpen(false)
                    }}
                  >
                    <Check
                      className={cn(
                        'mr-2 h-4 w-4 shrink-0',
                        value === p.id ? 'opacity-100' : 'opacity-0',
                      )}
                    />
                    <span className="flex-1 truncate">{p.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {protocolLabel(p.protocol, p.classify_only)}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            <CommandGroup>
              <CommandItem
                value={`custom ${t('ai.profiles.dialog.custom')}`}
                onSelect={() => {
                  onChange('custom')
                  setOpen(false)
                }}
              >
                <Check
                  className={cn(
                    'mr-2 h-4 w-4 shrink-0',
                    value === 'custom' ? 'opacity-100' : 'opacity-0',
                  )}
                />
                <span>{t('ai.profiles.dialog.custom')}</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
