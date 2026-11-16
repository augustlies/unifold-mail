import type { AIGroupName, AIProfile, UnifoldClient } from '@unifold/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { t } from '../appI18n'
import { AIProfileDialog } from './AIProfileDialog'
import { protocolLabel } from './AIProviderPicker'
import { Alert, AlertDescription } from './ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

export interface AIProfileListProps {
  client: UnifoldClient
  group: AIGroupName
  onSettingsChanged?: () => void
}

export function aiProfilesQueryKey(group: AIGroupName) {
  return ['ai-profiles', group] as const
}

function formatProviderProtocol(
  profile: AIProfile,
  catalogProviders?: { id: string; name: string }[],
): string {
  const matched = profile.preset ? catalogProviders?.find((p) => p.id === profile.preset) : undefined
  const providerName = matched?.name || profile.preset || profile.name
  const proto = protocolLabel(profile.provider)
  return providerName ? `${providerName} · ${proto}` : proto
}

function formatTestTime(ts?: number): string {
  if (!ts) return ''
  try {
    return new Date(ts).toLocaleString([], {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export function AIProfileList({ client, group, onSettingsChanged }: AIProfileListProps) {
  const queryClient = useQueryClient()
  const { data, isLoading, isError } = useQuery({
    queryKey: aiProfilesQueryKey(group),
    queryFn: () => client.listAIProfiles(group),
  })

  const { data: catalog } = useQuery({
    queryKey: ['ai-catalog', group],
    queryFn: () => client.getAICatalog(group),
  })

  const recentPresetIds = useMemo(() => {
    const seen = new Set<string>()
    for (const p of data?.profiles ?? []) {
      if (p.preset) seen.add(p.preset)
    }
    return [...seen]
  }, [data?.profiles])

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<AIProfile | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AIProfile | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: aiProfilesQueryKey(group) })
    onSettingsChanged?.()
  }

  const handleOpenCreate = () => {
    setEditing(null)
    setDialogOpen(true)
  }

  const handleOpenEdit = (profile: AIProfile) => {
    setEditing(profile)
    setDialogOpen(true)
  }

  const handleActivate = async (profile: AIProfile) => {
    setErrorMsg(null)
    setBusyId(profile.id)
    try {
      const next = await client.activateAIProfile(profile.id)
      queryClient.setQueryData(aiProfilesQueryKey(group), next)
      onSettingsChanged?.()
    } catch {
      setErrorMsg(t('ai.profiles.errorGeneric'))
    } finally {
      setBusyId(null)
    }
  }

  const handleTest = async (profile: AIProfile) => {
    setErrorMsg(null)
    setTestingId(profile.id)
    try {
      await client.testAIProfile(profile.id)
    } catch {
      // Test result is persisted on profile when upstream fails; refresh to show it
    } finally {
      setTestingId(null)
      void queryClient.invalidateQueries({ queryKey: aiProfilesQueryKey(group) })
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setErrorMsg(null)
    setBusyId(deleteTarget.id)
    try {
      await client.deleteAIProfile(deleteTarget.id)
      setDeleteTarget(null)
      refresh()
    } catch {
      setErrorMsg(t('ai.profiles.errorGeneric'))
    } finally {
      setBusyId(null)
    }
  }

  const targetGroup: AIGroupName = group === 'classify' ? 'translate' : 'classify'

  const handleCopy = async (profile: AIProfile) => {
    setErrorMsg(null)
    setBusyId(profile.id)
    try {
      await client.copyAIProfile(profile.id, { group: targetGroup, activate: false })
      void queryClient.invalidateQueries({ queryKey: aiProfilesQueryKey(targetGroup) })
      const targetLabel = targetGroup === 'translate' ? t('ai.settings.translateGroup') : t('ai.settings.classifyGroup')
      toast.success(t('ai.profiles.copied', { target: targetLabel }))
    } catch (err) {
      setErrorMsg(err instanceof Error && err.message ? err.message : t('ai.profiles.errorGeneric'))
    } finally {
      setBusyId(null)
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-2" role="status" aria-label={t('ai.profiles.loading')}>
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t('ai.profiles.errorGeneric')}</AlertDescription>
      </Alert>
    )
  }

  const profiles = data.profiles ?? []
  const activeId = data.active_id

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" onClick={handleOpenCreate}>
          {t('ai.profiles.add')}
        </Button>
      </div>

      {profiles.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-porcelain-rim/70 bg-muted/35 p-4 text-sm text-muted-foreground [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)] sm:flex-row sm:items-center sm:justify-between">
          <span>{t('ai.profiles.empty')}</span>
          <Button type="button" size="sm" onClick={handleOpenCreate}>
            {t('ai.profiles.add')}
          </Button>
        </div>
      ) : (
        <ul className="space-y-2">
          {profiles.map((profile) => {
            const isActive = profile.id === activeId
            const isBusy = busyId === profile.id
            const isTesting = testingId === profile.id
            const lastTest = profile.last_test
            const timeStr = formatTestTime(lastTest?.at)
            const catalogEntry = profile.preset
              ? catalog?.providers.find((p) => p.id === profile.preset)
              : undefined
            const isClassifyOnly = Boolean(catalogEntry?.classify_only)

            return (
              <li
                key={profile.id}
                className={
                  isActive
                    ? 'flex flex-col gap-3 rounded-row bg-porcelain-raised p-3 shadow-porcelain-raised sm:flex-row sm:items-center sm:justify-between'
                    : 'flex flex-col gap-3 rounded-row bg-card p-3 shadow-porcelain transition-colors duration-150 ease-out hover:bg-porcelain-raised sm:flex-row sm:items-center sm:justify-between'
                }
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm">{profile.name}</span>
                    {isActive ? (
                      <Badge variant="success">{t('ai.profiles.active')}</Badge>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>{formatProviderProtocol(profile, catalog?.providers)}</span>
                    {profile.model ? <span className="font-mono">{profile.model}</span> : null}
                    {profile.key_hint ? <span className="font-mono">{profile.key_hint}</span> : null}
                    {!lastTest ? (
                      <span>{t('ai.profiles.testUntested')}</span>
                    ) : lastTest.ok ? (
                      <span className="inline-flex items-center rounded-sm bg-success-soft px-1.5 py-0.5 text-success">
                        {t('ai.profiles.testOk', { time: timeStr })}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-sm bg-destructive-soft px-1.5 py-0.5 text-destructive">
                        {t('ai.profiles.testFail', {
                          reason: lastTest.message || t('ai.profiles.errorGeneric'),
                          time: timeStr,
                        })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {!isActive ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleActivate(profile)}
                    >
                      {t('ai.profiles.activate')}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isTesting || isBusy}
                    onClick={() => void handleTest(profile)}
                  >
                    {isTesting ? t('ai.profiles.testing') : t('ai.profiles.test')}
                  </Button>
                  {!(group === 'classify' && isClassifyOnly) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => void handleCopy(profile)}
                    >
                      {group === 'classify'
                        ? t('ai.profiles.copyToTranslate')
                        : t('ai.profiles.copyToClassify')}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={() => handleOpenEdit(profile)}
                  >
                    {t('ai.profiles.edit')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={isBusy}
                    onClick={() => setDeleteTarget(profile)}
                  >
                    {t('ai.profiles.delete')}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {errorMsg ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      ) : null}

      <AIProfileDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        client={client}
        group={group}
        profile={editing}
        recentPresetIds={recentPresetIds}
        onSaved={() => refresh()}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ai.profiles.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? deleteTarget.id === activeId
                  ? t('ai.profiles.deleteActiveBody', { name: deleteTarget.name })
                  : t('ai.profiles.deleteBody', { name: deleteTarget.name })
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('ai.profiles.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmDelete()}>
              {t('ai.profiles.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
