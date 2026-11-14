import { useEffect, useState } from 'react'
import type { AIGroupName, AIProfile, UnifoldClient } from '@unifold/shared'
import { t, useLocale } from '../appI18n'
import { AI_PRESETS } from '../lib/aiPresets'
import { ModelPickerDialog } from './ModelPickerDialog'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Label } from './ui/label'

export interface AIProfileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  client: UnifoldClient
  group: AIGroupName
  profile?: AIProfile | null
  onSaved?: (profile: AIProfile) => void
}

export type Kind = 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'decision'

const CHAT_PRESETS = AI_PRESETS.filter((p) =>
  ['openai', 'deepseek', 'qwen', 'kimi', 'zhipu', 'mistral', 'openrouter'].includes(p.id),
)

export function kindFromProfile(p?: AIProfile | null): Kind {
  if (!p) return 'openai'
  if (p.provider === 'jev' || p.provider === 'bivia') return 'decision'
  if (p.provider === 'anthropic') return 'anthropic'
  if (p.provider === 'gemini') return 'gemini'
  if (p.preset === 'ollama' || p.base_url.includes('11434')) return 'ollama'
  return 'openai'
}

export function AIProfileDialog({
  open,
  onOpenChange,
  client,
  group,
  profile,
  onSaved,
}: AIProfileDialogProps) {
  useLocale()
  const isEdit = Boolean(profile)
  const [kind, setKind] = useState<Kind>('openai')
  const [decisionProvider, setDecisionProvider] = useState<'jev' | 'bivia'>('jev')
  const [preset, setPreset] = useState('')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [activate, setActivate] = useState(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    const k = kindFromProfile(profile)
    setKind(k)
    setDecisionProvider(profile?.provider === 'bivia' ? 'bivia' : 'jev')
    setPreset(profile?.preset ?? '')
    setName(profile?.name ?? '')
    setBaseUrl(profile?.base_url ?? '')
    setApiKey('')
    setModel(profile?.model ?? '')
    setActivate(true)
    setError(null)
    setTestMsg(null)
  }, [open, profile])

  const provider = kind === 'decision' ? decisionProvider : kind === 'ollama' ? 'openai' : kind
  const isDecision = kind === 'decision'
  const showModel = !(isDecision && decisionProvider === 'bivia')

  function selectKind(next: Kind) {
    setKind(next)
    setError(null)
    setTestMsg(null)
    if (next === 'ollama') {
      setPreset('ollama')
      if (!baseUrl.trim()) setBaseUrl('http://localhost:11434/v1')
    } else if (preset === 'ollama') {
      setPreset('')
    }
  }

  async function handleTest() {
    setError(null)
    setTestMsg(null)
    setTesting(true)
    try {
      if (profile) {
        const res = await client.testAIProfile(profile.id)
        setTestMsg({ ok: res.ok, text: res.message })
      } else {
        const res = await client.testAISettings({
          group,
          provider,
          base_url: isDecision ? undefined : baseUrl.trim() || undefined,
          model: showModel ? model.trim() || undefined : undefined,
          api_key: apiKey.trim() || undefined,
        })
        const failMsg =
          'message' in res && typeof (res as { message?: unknown }).message === 'string'
            ? (res as { message: string }).message
            : t('ai.profiles.dialog.testFail')
        setTestMsg({
          ok: res.ok,
          text: res.ok ? t('ai.profiles.dialog.testOk', { ms: res.latency_ms }) : failMsg,
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setTesting(false)
    }
  }

  async function handleSave() {
    setError(null)
    setSaving(true)
    try {
      let saved: AIProfile
      if (profile) {
        saved = await client.updateAIProfile(profile.id, {
          name: name.trim(),
          provider,
          preset: preset || undefined,
          base_url: isDecision ? '' : baseUrl.trim(),
          model: showModel ? model.trim() : '',
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        })
      } else {
        saved = await client.createAIProfile({
          group,
          name: name.trim() || undefined,
          provider,
          preset: preset || undefined,
          base_url: isDecision ? undefined : baseUrl.trim() || undefined,
          model: showModel ? model.trim() || undefined : undefined,
          api_key: apiKey.trim() || undefined,
          activate,
        })
      }
      onSaved?.(saved)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const kinds: { id: Kind; label: string }[] = [
    { id: 'openai', label: t('ai.profiles.kindOpenai') },
    { id: 'anthropic', label: t('ai.profiles.kindAnthropic') },
    { id: 'gemini', label: t('ai.profiles.kindGemini') },
    { id: 'ollama', label: t('ai.profiles.kindOllama') },
    ...(group === 'classify' ? [{ id: 'decision' as const, label: t('ai.profiles.dialog.kindDecision') }] : []),
  ]

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{isEdit ? t('ai.profiles.dialog.editTitle') : t('ai.profiles.dialog.addTitle')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t('ai.profiles.dialog.kind')}</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('ai.profiles.dialog.kind')}>
                {kinds.map((item) => {
                  const active = kind === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => selectKind(item.id)}
                      className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                        active
                          ? 'border-accent bg-selected text-foreground'
                          : 'border-border bg-card text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {isDecision && (
              <div className="flex items-center gap-2">
                {(['jev', 'bivia'] as const).map((dp) => (
                  <Button
                    key={dp}
                    type="button"
                    size="sm"
                    variant={decisionProvider === dp ? 'default' : 'outline'}
                    onClick={() => setDecisionProvider(dp)}
                  >
                    {dp === 'jev' ? 'TypeSafe Jev' : 'Articul8 Bivia'}
                  </Button>
                ))}
              </div>
            )}

            {!isDecision && (
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">{t('ai.profiles.dialog.presets')}</Label>
                <div className="flex flex-wrap gap-1.5">
                  {CHAT_PRESETS.map((p) => (
                    <Button
                      key={p.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setBaseUrl(p.baseUrl)
                        setName(p.label)
                        setPreset(p.id)
                      }}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="ai-profile-name">{t('ai.profiles.dialog.name')}</Label>
              <Input id="ai-profile-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('ai.profiles.dialog.namePlaceholder')} />
            </div>

            {!isDecision && (
              <div className="space-y-1.5">
                <Label htmlFor="ai-profile-url">{t('ai.profiles.dialog.baseUrl')}</Label>
                <Input id="ai-profile-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="ai-profile-key">{t('ai.profiles.dialog.apiKey')}{kind === 'ollama' ? t('ai.profiles.dialog.apiKeyOptional') : ''}</Label>
              <Input
                id="ai-profile-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={profile?.key_hint ? t('ai.profiles.dialog.apiKeySaved', { hint: profile.key_hint }) : kind === 'ollama' ? t('ai.profiles.dialog.apiKeyLocal') : t('ai.profiles.dialog.apiKeyPlaceholder')}
              />
            </div>

            {showModel && (
              <div className="space-y-1.5">
                <Label htmlFor="ai-profile-model">{t('ai.profiles.dialog.model')}</Label>
                <div className="flex gap-2">
                  <Input id="ai-profile-model" readOnly value={model} placeholder={t('ai.profiles.dialog.modelPlaceholder')} />
                  <Button type="button" variant="outline" onClick={() => setPickerOpen(true)}>{t('ai.profiles.dialog.chooseModel')}</Button>
                </div>
              </div>
            )}

            {!isEdit && (
              <div className="flex items-center gap-2">
                <Checkbox id="ai-profile-activate" checked={activate} onCheckedChange={(v) => setActivate(v === true)} />
                <Label htmlFor="ai-profile-activate" className="text-sm font-normal">{t('ai.profiles.dialog.activateAfterSave')}</Label>
              </div>
            )}

            {testMsg && (
              <Alert variant={testMsg.ok ? 'default' : 'destructive'}>
                <AlertDescription>{testMsg.text}</AlertDescription>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            <Button type="button" variant="outline" onClick={handleTest} disabled={testing || saving}>
              {testing ? t('ai.profiles.dialog.testing') : t('ai.profiles.dialog.test')}
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving || testing}>
              {saving ? t('ai.profiles.dialog.saving') : t('ai.profiles.dialog.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ModelPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        client={client}
        profileId={profile?.id}
        provider={provider}
        baseUrl={baseUrl}
        apiKey={apiKey}
        value={model}
        onSelect={setModel}
      />
    </>
  )
}
