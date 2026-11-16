import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import type { AICatalogModel, UnifoldClient } from '@unifold/shared'
import { t, useLocale } from '../appI18n'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from './ui/command'
import { containsFilter } from '../lib/commandFilter'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Skeleton } from './ui/skeleton'

export interface ModelPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  client: UnifoldClient
  profileId?: string
  provider?: string
  baseUrl?: string
  apiKey?: string
  catalogId?: string
  value: string
  onSelect: (model: string) => void
}

export function ModelPickerDialog({
  open,
  onOpenChange,
  client,
  profileId,
  provider,
  baseUrl,
  apiKey,
  catalogId,
  value,
  onSelect,
}: ModelPickerDialogProps) {
  useLocale()
  const [models, setModels] = useState<AICatalogModel[]>([])
  const [usingCatalog, setUsingCatalog] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manual, setManual] = useState('')

  useEffect(() => {
    if (!open) return
    setManual('')
    setError(null)
    setUsingCatalog(false)
    const hasKey = Boolean(apiKey?.trim())
    let cancelled = false

    const loadCatalogFallback = async (fetchErr: string | null) => {
      if (!catalogId) {
        if (!cancelled) {
          setModels([])
          if (fetchErr) setError(fetchErr)
          setLoading(false)
        }
        return
      }
      try {
        const res = await client.getAICatalogModels(catalogId)
        if (!cancelled) {
          setModels(res.models ?? [])
          setUsingCatalog(true)
          if (fetchErr) setError(fetchErr)
        }
      } catch {
        if (!cancelled) {
          setModels([])
          if (fetchErr) setError(fetchErr)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    if (!profileId && !hasKey) {
      if (!catalogId) {
        setModels([])
        setLoading(false)
        return
      }
      setLoading(true)
      void loadCatalogFallback(null)
      return () => {
        cancelled = true
      }
    }

    setLoading(true)
    client
      .listAIModels({
        profile_id: profileId || undefined,
        provider: provider || undefined,
        base_url: baseUrl?.trim() || undefined,
        api_key: apiKey?.trim() || undefined,
      })
      .then((res) => {
        if (!cancelled) {
          setModels((res.models ?? []).map((id) => ({ id, name: id })))
          setUsingCatalog(false)
          setLoading(false)
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        void loadCatalogFallback(msg)
      })
    return () => {
      cancelled = true
    }
  }, [open, client, profileId, provider, baseUrl, apiKey, catalogId])

  function choose(model: string) {
    const trimmed = model.trim()
    if (!trimmed) return
    onSelect(trimmed)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('ai.profiles.models.title')}</DialogTitle>
        </DialogHeader>

        {usingCatalog ? (
          <Alert>
            <AlertDescription>
              {t('ai.profiles.models.catalogFallback')}
              {error ? ` (${error})` : ''}
            </AlertDescription>
          </Alert>
        ) : error ? (
          <Alert variant="destructive">
            <AlertDescription>{t('ai.profiles.models.fetchFailed', { reason: error })}</AlertDescription>
          </Alert>
        ) : null}

        <Command
          className="rounded-lg border border-porcelain-rim/70 bg-muted/35 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]"
          filter={containsFilter}
        >
          <CommandInput placeholder={t('ai.profiles.models.searchPlaceholder')} />
          <CommandList className="max-h-60">
            {loading ? (
              <div className="space-y-2 p-2" role="status" aria-label={t('ai.profiles.models.loading')}>
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-3/4" />
              </div>
            ) : (
              <>
                <CommandEmpty>{t('ai.profiles.models.empty')}</CommandEmpty>
                <CommandGroup>
                  {models.map((m) => {
                    const active = m.id === value
                    const showName = m.name && m.name !== m.id
                    return (
                      <CommandItem
                        key={m.id}
                        value={showName ? `${m.name} ${m.id}` : m.id}
                        onSelect={() => choose(m.id)}
                        className={active ? 'bg-selected font-medium shadow-porcelain-btn' : undefined}
                      >
                        <Check
                          className={`mr-2 h-4 w-4 shrink-0 ${active ? 'opacity-100' : 'opacity-0'}`}
                        />
                        <span className="truncate font-mono text-xs">{m.id}</span>
                        {showName ? (
                          <span className="ml-2 truncate text-xs text-muted-foreground">{m.name}</span>
                        ) : null}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>

        <form
          className="flex items-center gap-2 pt-1"
          onSubmit={(e) => {
            e.preventDefault()
            choose(manual)
          }}
        >
          <Input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder={t('ai.profiles.models.manualPlaceholder')}
            aria-label={t('ai.profiles.models.manualPlaceholder')}
          />
          <Button type="submit" variant="outline" disabled={!manual.trim()}>
            {t('ai.profiles.models.confirm')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
