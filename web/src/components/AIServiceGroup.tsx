import type { AIGroupName, AIGroupSettings, AISettings, UnifoldClient } from '@unifold/shared'
import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import { AI_PRESETS, findPreset, presetsFor, type AIPreset } from '../lib/aiPresets'
import { Alert, AlertDescription } from './ui/alert'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from './ui/alert-dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from './ui/select'

export interface AIServiceGroupProps {
  group: AIGroupName
  settings: AIGroupSettings
  client: UnifoldClient
  onChanged: (next?: AISettings) => void
}

function initialPreset(group: AIGroupName, settings: AIGroupSettings): string {
  if (settings.preset && findPreset(settings.preset)) return settings.preset
  if (settings.configured && settings.provider) {
    return AI_PRESETS.find((p) => p.provider === settings.provider)?.id ?? 'custom'
  }
  return group === 'classify' ? 'jev' : 'mistral'
}

export function AIServiceGroup({ group, settings, client, onChanged }: AIServiceGroupProps) {
  const [presetId, setPresetId] = useState(() => initialPreset(group, settings))
  const [provider, setProvider] = useState<AIPreset['provider']>(() =>
    (settings.provider as AIPreset['provider']) || findPreset(initialPreset(group, settings))?.provider || 'openai',
  )
  const [baseUrl, setBaseUrl] = useState(settings.base_url || findPreset(initialPreset(group, settings))?.baseUrl || '')
  const [model, setModel] = useState(settings.model ?? '')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    const nextPreset = initialPreset(group, settings)
    setPresetId(nextPreset)
    setProvider((settings.provider as AIPreset['provider']) || findPreset(nextPreset)?.provider || 'openai')
    setBaseUrl(settings.base_url || findPreset(nextPreset)?.baseUrl || '')
    setModel(settings.model ?? '')
    setApiKey('')
  }, [group, settings])

  const preset = findPreset(presetId)
  const isDecision = Boolean(preset?.decision)
  const keyOptional = Boolean(preset?.keyOptional)
  const providerChanged = settings.configured && provider !== settings.provider
  const keyRequired = !keyOptional && (!settings.configured || providerChanged)

  const handlePresetChange = (id: string) => {
    const next = findPreset(id)
    setPresetId(id)
    if (next) {
      setProvider(next.provider)
      setBaseUrl(next.baseUrl)
    }
    setStatusMsg(null)
    setErrorMsg(null)
  }

  const buildPayload = () => {
    const trimmedKey = apiKey.trim()
    if (isDecision) {
      return { provider, preset: presetId, ...(trimmedKey ? { api_key: trimmedKey } : {}) }
    }
    return {
      provider,
      preset: presetId,
      ...(baseUrl.trim() ? { base_url: baseUrl.trim() } : {}),
      ...(model.trim() ? { model: model.trim() } : {}),
      ...(trimmedKey ? { api_key: trimmedKey } : {}),
    }
  }

  const validateBeforeSubmit = (): boolean => {
    if (!isDecision && !model.trim()) {
      setErrorMsg(t('ai.settings.modelHint'))
      return false
    }
    if (keyRequired && !apiKey.trim()) {
      setErrorMsg(t('ai.settings.apiKey'))
      return false
    }
    return true
  }

  const handleSave = async () => {
    setStatusMsg(null)
    setErrorMsg(null)
    if (!validateBeforeSubmit()) return
    setBusy('save')
    try {
      const next = await client.updateAISettings({ [group]: buildPayload() })
      setApiKey('')
      setStatusMsg(t('ai.settings.saved'))
      onChanged(next)
    } catch (err) {
      const apiErr = err as { status?: number; message?: string }
      setErrorMsg(apiErr.status === 400 && apiErr.message ? apiErr.message : t('ai.settings.errorGeneric'))
    } finally {
      setBusy(null)
    }
  }

  const handleTest = async () => {
    setStatusMsg(null)
    setErrorMsg(null)
    if (!validateBeforeSubmit()) return
    setBusy('test')
    try {
      const res = await client.testAISettings({ group, ...buildPayload() })
      setStatusMsg(
        group === 'classify' && res.category
          ? t('ai.settings.testCategory', { category: res.category })
          : t('ai.settings.testOk', { ms: res.latency_ms }),
      )
    } catch (err) {
      const reason = (err as { message?: string }).message || t('ai.settings.errorGeneric')
      setErrorMsg(t('ai.settings.testFailed', { reason }))
    } finally {
      setBusy(null)
    }
  }

  const handleDelete = async () => {
    setStatusMsg(null)
    setErrorMsg(null)
    setBusy('delete')
    try {
      await client.deleteAISettings(group)
      setApiKey('')
      setStatusMsg(t('ai.settings.removed'))
      onChanged()
    } catch {
      setErrorMsg(t('ai.settings.errorGeneric'))
    } finally {
      setBusy(null)
    }
  }

  const available = presetsFor(group)
  const decisionPresets = available.filter((p) => p.decision)
  const chatPresets = available.filter((p) => !p.decision)
  const idPrefix = `ai-${group}`

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-preset`}>{t('ai.settings.preset')}</Label>
          <Select value={presetId} onValueChange={handlePresetChange}>
            <SelectTrigger id={`${idPrefix}-preset`} aria-label={t('ai.settings.preset')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {decisionPresets.length > 0 ? (
                <SelectGroup>
                  <SelectLabel>{t('ai.settings.kindDecision')}</SelectLabel>
                  {decisionPresets.map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
                </SelectGroup>
              ) : null}
              <SelectGroup>
                <SelectLabel>{t('ai.settings.kindChat')}</SelectLabel>
                {chatPresets.map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {presetId === 'custom' ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-provider`}>{t('ai.settings.provider')}</Label>
            <Select value={provider} onValueChange={(v) => setProvider(v as AIPreset['provider'])}>
              <SelectTrigger id={`${idPrefix}-provider`} aria-label={t('ai.settings.provider')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="openai">{t('ai.settings.providerOpenai')}</SelectItem>
                <SelectItem value="anthropic">{t('ai.settings.providerAnthropic')}</SelectItem>
                <SelectItem value="gemini">{t('ai.settings.providerGemini')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      {!isDecision ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-url`}>{t('ai.settings.baseUrl')}</Label>
            <Input id={`${idPrefix}-url`} type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={preset?.baseUrl || 'https://...'} />
            <p className="text-xs text-muted-foreground">{t('ai.settings.baseUrlHint')}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-model`}>{t('ai.settings.model')}</Label>
            <Input id={`${idPrefix}-model`} value={model} onChange={(e) => setModel(e.target.value)} placeholder={preset?.modelHint || t('ai.settings.modelHint')} />
          </div>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-key`}>{t('ai.settings.apiKey')}</Label>
        <Input
          id={`${idPrefix}-key`}
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={settings.configured && settings.key_hint ? t('ai.settings.apiKeyKeep', { hint: settings.key_hint }) : ''}
        />
        {isDecision ? <p className="text-xs text-muted-foreground">{t('ai.settings.decisionHint')}</p> : null}
        {keyOptional ? <p className="text-xs text-muted-foreground">{t('ai.settings.keyOptionalHint')}</p> : null}
      </div>

      {statusMsg ? <Alert role="status"><AlertDescription>{statusMsg}</AlertDescription></Alert> : null}
      {errorMsg ? <Alert variant="destructive"><AlertDescription>{errorMsg}</AlertDescription></Alert> : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Button type="button" variant="outline" className="min-h-10 w-full sm:w-auto" disabled={busy !== null} onClick={handleTest}>
          {busy === 'test' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          {busy === 'test' ? t('ai.settings.testing') : t('ai.settings.test')}
        </Button>
        <Button type="button" className="min-h-10 w-full sm:w-auto" disabled={busy !== null} onClick={handleSave}>
          {busy === 'save' ? t('ai.settings.saving') : t('ai.settings.save')}
        </Button>
        {settings.configured ? (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="ghost" className="min-h-10 w-full text-destructive hover:text-destructive sm:w-auto" disabled={busy !== null}>
                {t('ai.settings.remove')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('ai.settings.removeConfirmTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('ai.settings.removeConfirmBody')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('ai.settings.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={handleDelete}>{t('ai.settings.remove')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </div>
    </div>
  )
}
