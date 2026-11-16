import type { AttachmentMeta, ComposeUpload, UploadProgressCallback } from '@unifold/shared'
import { Paperclip, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { api } from '../auth'
import { formatSize } from './ThreadReader'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
export const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024
export const MAX_ATTACHMENT_COUNT = 10

interface UploadItem {
  localId: string
  name: string
  size: number
  progress: number
  status: 'uploading' | 'done' | 'error'
  uploadId?: string
  error?: string
  controller?: AbortController
}

export interface ComposeAttachmentsState {
  attachmentIds: string[]
  forwardAttachmentIds: string[]
  uploadingCount: number
}

export interface ComposeAttachmentsProps {
  initialForwardAttachments?: AttachmentMeta[]
  disabled?: boolean
  droppedFiles?: { seq: number; files: File[] } | null
  uploadAttachment?: (
    file: File,
    onProgress?: UploadProgressCallback,
    signal?: AbortSignal,
  ) => Promise<ComposeUpload>
  deleteUpload?: (id: string) => Promise<void>
  onChange: (state: ComposeAttachmentsState) => void
}

export function ComposeAttachments({
  initialForwardAttachments = [],
  disabled = false,
  droppedFiles = null,
  uploadAttachment = (file, onProgress, signal) => api.uploadComposeAttachment(file, onProgress, signal),
  deleteUpload = (id) => api.deleteComposeUpload(id),
  onChange,
}: ComposeAttachmentsProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [uploads, setUploads] = useState<UploadItem[]>([])
  const [forwards, setForwards] = useState<AttachmentMeta[]>(initialForwardAttachments)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const seqRef = useRef(0)

  const stateRef = useRef({ uploads, forwards })
  stateRef.current = { uploads, forwards }

  useEffect(() => {
    onChange({
      attachmentIds: uploads.filter((u) => u.status === 'done' && u.uploadId).map((u) => u.uploadId as string),
      forwardAttachmentIds: forwards.map((f) => f.id),
      uploadingCount: uploads.filter((u) => u.status === 'uploading').length,
    })
  }, [uploads, forwards, onChange])

  const addFiles = useCallback((fileList: FileList | File[]) => {
    const files = Array.from(fileList)
    if (files.length === 0) return
    setErrorMessage(null)

    let currentCount = stateRef.current.uploads.filter((u) => u.status !== 'error').length + stateRef.current.forwards.length
    let currentBytes =
      stateRef.current.uploads.filter((u) => u.status !== 'error').reduce((sum, u) => sum + u.size, 0) +
      stateRef.current.forwards.reduce((sum, f) => sum + f.size_bytes, 0)

    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setErrorMessage(t('compose.attachmentTooLarge', { name: file.name }))
        continue
      }
      if (currentCount + 1 > MAX_ATTACHMENT_COUNT) {
        setErrorMessage(t('compose.attachmentTooMany'))
        break
      }
      if (currentBytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        setErrorMessage(t('compose.attachmentTotalTooLarge'))
        continue
      }

      currentCount += 1
      currentBytes += file.size
      const localId = `up-${++seqRef.current}`
      const controller = new AbortController()
      const item: UploadItem = {
        localId,
        name: file.name,
        size: file.size,
        progress: 0,
        status: 'uploading',
        controller,
      }
      setUploads((prev) => [...prev, item])

      void uploadAttachment(
        file,
        (loaded, total) => {
          const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0
          setUploads((prev) => prev.map((u) => (u.localId === localId ? { ...u, progress: pct } : u)))
        },
        controller.signal,
      ).then(
        (res) => {
          setUploads((prev) =>
            prev.map((u) =>
              u.localId === localId ? { ...u, status: 'done', progress: 100, uploadId: res.id, controller: undefined } : u,
            ),
          )
        },
        (err: unknown) => {
          if (controller.signal.aborted) return
          const msg = err instanceof Error ? err.message : t('compose.sendFailed')
          setUploads((prev) =>
            prev.map((u) => (u.localId === localId ? { ...u, status: 'error', error: msg, controller: undefined } : u)),
          )
        },
      )
    }
  }, [uploadAttachment])

  useEffect(() => {
    if (droppedFiles && droppedFiles.files.length > 0) {
      addFiles(droppedFiles.files)
    }
  }, [droppedFiles, addFiles])

  const removeUpload = (item: UploadItem) => {
    if (item.status === 'uploading' && item.controller) {
      item.controller.abort()
    } else if (item.status === 'done' && item.uploadId) {
      void deleteUpload(item.uploadId).catch(() => {})
    }
    setUploads((prev) => prev.filter((u) => u.localId !== item.localId))
  }

  const removeForward = (id: string) => {
    setForwards((prev) => prev.filter((f) => f.id !== id))
  }

  return (
    <div className="space-y-2 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
          <Paperclip aria-hidden="true" strokeWidth={1.75} className="mr-1.5 h-3.5 w-3.5" />
          {t('compose.addAttachment')}
        </Button>
        {uploads.length > 0 ? (
          <span className="text-[11px] text-muted-foreground">附件不随草稿保存，未发送将在 24 小时后清理</span>
        ) : null}
      </div>

      {errorMessage ? (
        <Alert variant="destructive" className="py-1.5">
          <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      {(forwards.length > 0 || uploads.length > 0) ? (
        <div className="flex flex-wrap gap-2">
          {forwards.map((att) => (
            <div key={`fwd-${att.id}`} className="flex items-center gap-2 rounded-md border border-input/60 bg-card px-2.5 py-1 text-xs shadow-porcelain-btn">
              <span className="max-w-[180px] truncate font-medium">{att.filename}</span>
              <span className="text-muted-foreground">{formatSize(att.size_bytes)}</span>
              <button
                type="button"
                aria-label={`${t('compose.close')} ${att.filename}`}
                disabled={disabled}
                onClick={() => removeForward(att.id)}
                className="text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {uploads.map((item) => (
            <div key={item.localId} className="flex flex-col gap-1 rounded-md border border-input/60 bg-card px-2.5 py-1 text-xs shadow-porcelain-btn">
              <div className="flex items-center gap-2">
                <span className="max-w-[180px] truncate font-medium">{item.name}</span>
                <span className="text-muted-foreground">{formatSize(item.size)}</span>
                <button
                  type="button"
                  aria-label={`${t('compose.close')} ${item.name}`}
                  disabled={disabled}
                  onClick={() => removeUpload(item)}
                  className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </div>
              {item.status === 'uploading' ? (
                <progress value={item.progress} max={100} className="h-1 w-full accent-accent" />
              ) : item.status === 'error' ? (
                <span className="text-[11px] text-destructive">{item.error}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
