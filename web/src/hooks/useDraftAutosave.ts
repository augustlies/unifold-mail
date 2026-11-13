import type { Draft, DraftRequest } from '@unifold/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../auth'
import type { ComposeInitialState } from '../lib/composeInit'

export type AutosaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error'

export interface UseDraftAutosaveOptions {
  values: ComposeInitialState
  initialDraftId?: string | null
  debounceMs?: number
  saveDraft?: (draft: DraftRequest) => Promise<Draft>
}

export interface UseDraftAutosaveResult {
  draftId: string | null
  status: AutosaveStatus
  savedAt: number | null
  flush: () => Promise<string | null>
}

function serializeForDraft(values: ComposeInitialState): string {
  return JSON.stringify({
    fromAccountId: values.fromAccountId,
    to: values.to,
    cc: values.cc,
    bcc: values.bcc,
    subject: values.subject,
    bodyHtml: values.bodyHtml,
    bodyText: values.bodyText,
  })
}

function hasAnyContent(values: ComposeInitialState): boolean {
  return (
    values.to.length > 0 ||
    values.cc.length > 0 ||
    values.bcc.length > 0 ||
    values.subject.trim() !== '' ||
    values.bodyText.trim() !== ''
  )
}

export function useDraftAutosave({
  values,
  initialDraftId = null,
  debounceMs = 2000,
  saveDraft = (draft) => api.saveDraft(draft),
}: UseDraftAutosaveOptions): UseDraftAutosaveResult {
  const [draftId, setDraftId] = useState<string | null>(initialDraftId)
  const [status, setStatus] = useState<AutosaveStatus>('idle')
  const [savedAt, setSavedAt] = useState<number | null>(null)

  const draftIdRef = useRef<string | null>(initialDraftId)
  const valuesRef = useRef(values)
  const saveDraftRef = useRef(saveDraft)
  const lastSavedSnapshotRef = useRef<string>(serializeForDraft(values))
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef<Promise<string | null> | null>(null)

  valuesRef.current = values
  saveDraftRef.current = saveDraft

  const performSave = useCallback(async (): Promise<string | null> => {
    while (inFlightRef.current) {
      await inFlightRef.current
    }
    const current = valuesRef.current
    if (!current.fromAccountId || !hasAnyContent(current)) {
      return draftIdRef.current
    }
    const snapshot = serializeForDraft(current)
    if (snapshot === lastSavedSnapshotRef.current) {
      return draftIdRef.current
    }

    setStatus('saving')
    const promise = (async () => {
      try {
        const saved = await saveDraftRef.current({
          id: draftIdRef.current ?? undefined,
          account_id: current.fromAccountId,
          to: current.to,
          cc: current.cc,
          bcc: current.bcc,
          subject: current.subject,
          body_html: current.bodyHtml,
          body_text: current.bodyText,
          in_reply_to_message_id: current.inReplyToMessageId ?? undefined,
        })
        draftIdRef.current = saved.id
        lastSavedSnapshotRef.current = snapshot
        setDraftId(saved.id)
        setStatus('saved')
        setSavedAt(Date.now())
        return saved.id
      } catch {
        setStatus('error')
        return draftIdRef.current
      } finally {
        inFlightRef.current = null
        if (
          valuesRef.current.fromAccountId &&
          hasAnyContent(valuesRef.current) &&
          serializeForDraft(valuesRef.current) !== lastSavedSnapshotRef.current
        ) {
          setStatus('unsaved')
        }
      }
    })()

    inFlightRef.current = promise
    return promise
  }, [])

  const flush = useCallback(async (): Promise<string | null> => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    return performSave()
  }, [performSave])

  const snapshot = serializeForDraft(values)
  useEffect(() => {
    if (!values.fromAccountId || !hasAnyContent(values)) return
    if (snapshot === lastSavedSnapshotRef.current) return

    if (!inFlightRef.current) {
      setStatus('unsaved')
    }
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      void performSave()
    }, debounceMs)

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [snapshot, values.fromAccountId, debounceMs, performSave])

  return { draftId, status, savedAt, flush }
}
