import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AICatalogProvider, AIGroupName, AIProfile, UnifoldClient } from '@unifold/shared'
import { t, useLocale } from '../appI18n'
import { AIProviderPicker, protocolLabel } from './AIProviderPicker'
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
  recentPresetIds?: string[]
  onSaved?: (profile: AIProfile) => void
}

export function AIProfileDialog({
  open,
  onOpenChange,
  client,
  group,
  profile,
  recentPresetIds,
  onSaved,
}: AIProfileDialogProps) {
  useLocale()
  const isEdit = Boolean(profile)
  const [pickerValue, setPickerValue] = useState('')
  const [provider, setProvider] = useState('openai')
  const [preset, setPreset] = useState('')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [activate, setActivate] = useState(true)
  const [keyOptional, setKeyOptional] = useState(false)
  const [modelOptional, setModelOptional] = useState(false)
  const [docUrl, setDocUrl] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const { data: catalog } = useQuery({
    queryKey: ['ai-catalog', group],
    queryFn: () => client.getAICatalog(group),
    enabled: open,
  })

  const { data: providersData } = useQuery({
    queryKey: ['ai-providers'],
    queryFn: () => client.listAIProviders(),
    enabled: open,
  })

  const chatProtocols = useMemo(() => {
    const list = (providersData?.providers ?? []).filter((p) => p.kind === 'chat')
    if (list.length > 0) return list
    return [
      { name: 'openai', kind: 'chat' },
      { name: 'anthropic', kind: 'chat' },
      { name: 'gemini', kind: 'chat' },
    ]
  }, [providersData])

  useEffect(() => {
    if (!open) return
    if (profile) {
      setProvider(profile.provider)
      setPreset(profile.preset ?? '')
      setName(profile.name ?? '')
      setBaseUrl(profile.base_url ?? '')
      setModel(profile.model ?? '')
    } else {
      setPickerValue('')
      setProvider('openai')
      setPreset('')
      setName('')
      setBaseUrl('')
      setModel('')
      setKeyOptional(false)
      setModelOptional(false)
      setDocUrl('')
    }
    setApiKey('')
    setActivate(true)
    setError(null)
    setTestMsg(null)
  }, [open, profile])

  useEffect(() => {
    if (!open || !profile) return
    const matched = catalog?.providers.find((p) => p.id === profile.preset)
    setPickerValue(matched ? matched.id : 'custom')
    setKeyOptional(matched?.key_optional ?? false)
    setModelOptional(matched?.model_optional ?? false)
    setDocUrl(matched?.doc ?? '')
  }, [open, profile, catalog])

  function handleProviderChange(next: AICatalogProvider | 'custom') {
    setError(null)
    setTestMsg(null)
    if (next === 'custom') {
      setPickerValue('custom')
      setPreset('')
      setKeyOptional(false)
      setModelOptional(false)
      setDocUrl('')
      if (!chatProtocols.some((p) => p.name === provider)) {
        setProvider(chatProtocols[0]?.name ?? 'openai')
      }
      return
    }
    setPickerValue(next.id)
    setPreset(next.id)
    setProvider(next.protocol)
    setBaseUrl(next.base_url ?? '')
    if (!name.trim()) setName(next.name)
    setKeyOptional(Boolean(next.key_optional))
    setModelOptional(Boolean(next.model_optional))
    setDocUrl(next.doc ?? '')
  }

  const showModel = !modelOptional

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
          base_url: baseUrl.trim() || undefined,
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
          base_url: baseUrl.trim(),
          model: showModel ? model.trim() : '',
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        })
      } else {
        saved = await client.createAIProfile({
          group,
          name: name.trim() || undefined,
          provider,
          preset: preset || undefined,
          base_url: baseUrl.trim() || undefined,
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

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{isEdit ? t('ai.profiles.dialog.editTitle') : t('ai.profiles.dialog.addTitle')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>{t('ai.profiles.dialog.provider')}</Label>
              <AIProviderPicker
                client={client}
                group={group}
                value={pickerValue}
                recentIds={recentPresetIds ?? []}
                onChange={handleProviderChange}
              />
              {docUrl ? (
                <a
                  href={docUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-block text-xs text-primary underline"
                >
                  {t('ai.profiles.dialog.docLink')}
                </a>
              ) : null}
            </div>

            {pickerValue === 'custom' ? (
              <div className="space-y-1.5">
                <Label htmlFor="ai-profile-protocol">{t('ai.profiles.dialog.protocol')}</Label>
                <select
                  id="ai-profile-protocol"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {chatProtocols.map((p) => (
                    <option key={p.name} value={p.name}>
                      {protocolLabel(p.name)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="ai-profile-name">{t('ai.profiles.dialog.name')}</Label>
              <Input
                id="ai-profile-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('ai.profiles.dialog.namePlaceholder')}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-profile-url">{t('ai.profiles.dialog.baseUrl')}</Label>
              <Input
                id="ai-profile-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ai-profile-key">
                {t('ai.profiles.dialog.apiKey')}
                {keyOptional ? t('ai.profiles.dialog.apiKeyOptional') : ''}
              </Label>
              <Input
                id="ai-profile-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  profile?.key_hint
                    ? t('ai.profiles.dialog.apiKeySaved', { hint: profile.key_hint })
                    : keyOptional
                      ? t('ai.profiles.dialog.apiKeyLocal')
                      : t('ai.profiles.dialog.apiKeyPlaceholder')
                }
              />
            </div>

            {showModel && (
              <div className="space-y-1.5">
                <Label htmlFor="ai-profile-model">{t('ai.profiles.dialog.model')}</Label>
                <div className="flex gap-2">
                  <Input
                    id="ai-profile-model"
                    readOnly
                    value={model}
                    placeholder={t('ai.profiles.dialog.modelPlaceholder')}
                  />
                  <Button type="button" variant="outline" onClick={() => setPickerOpen(true)}>
                    {t('ai.profiles.dialog.chooseModel')}
                  </Button>
                </div>
              </div>
            )}

            {!isEdit && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="ai-profile-activate"
                  checked={activate}
                  onCheckedChange={(v) => setActivate(v === true)}
                />
                <Label htmlFor="ai-profile-activate" className="text-sm font-normal">
                  {t('ai.profiles.dialog.activateAfterSave')}
                </Label>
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
