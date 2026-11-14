import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import type { UnifoldClient } from '@unifold/shared'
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
  value,
  onSelect,
}: ModelPickerDialogProps) {
  useLocale()
  const [models, setModels] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manual, setManual] = useState('')

  useEffect(() => {
    if (!open) return
    setManual('')
    setError(null)
    const hasKey = Boolean(apiKey?.trim())
    if (!profileId && !hasKey) {
      setModels([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    client
      .listAIModels({
        profile_id: profileId || undefined,
        provider: provider || undefined,
        base_url: baseUrl?.trim() || undefined,
        api_key: apiKey?.trim() || undefined,
      })
      .then((res) => {
        if (!cancelled) setModels(res.models ?? [])
      })
      .catch((err) => {
        if (!cancelled) {
          setModels([])
          setError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, client, profileId, provider, baseUrl, apiKey])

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

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{t('ai.profiles.models.fetchFailed', { reason: error })}</AlertDescription>
          </Alert>
        )}

        <Command className="rounded-md border border-border">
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
                    const active = m === value
                    return (
                      <CommandItem
                        key={m}
                        value={m}
                        onSelect={() => choose(m)}
                        className={active ? 'bg-selected font-medium' : undefined}
                      >
                        <Check
                          className={`mr-2 h-4 w-4 ${active ? 'opacity-100' : 'opacity-0'}`}
                        />
                        <span className="truncate font-mono text-xs">{m}</span>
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
