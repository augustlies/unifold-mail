import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import type { UnifoldClient } from '@unifold/shared'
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
          <DialogTitle>选择模型</DialogTitle>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Command className="rounded-md border border-border">
          <CommandInput placeholder="搜索模型名称…" />
          <CommandList className="max-h-60">
            {loading ? (
              <div className="space-y-2 p-2" role="status" aria-label="加载模型列表">
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-3/4" />
              </div>
            ) : (
              <>
                <CommandEmpty>没有匹配的模型</CommandEmpty>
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
            placeholder="手动填写模型名称"
            aria-label="手动填写模型名称"
          />
          <Button type="submit" variant="outline" disabled={!manual.trim()}>
            确定
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
