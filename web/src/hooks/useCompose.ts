import type { Draft, MessageDetail } from '@unifold/shared'
import { create } from 'zustand'
import type { ComposeMode } from '../lib/composeInit'

export interface ComposeStoreState {
  open: boolean
  seq: number
  mode: ComposeMode
  detail?: MessageDetail | null
  draft?: Draft | null
  openCompose: (mode: ComposeMode, detail?: MessageDetail | null) => void
  openDraft: (draft: Draft) => void
  close: () => void
}

export const useCompose = create<ComposeStoreState>((set) => ({
  open: false,
  seq: 0,
  mode: 'new',
  detail: null,
  draft: null,
  openCompose: (mode, detail = null) =>
    set((state) => ({
      open: true,
      seq: state.seq + 1,
      mode,
      detail,
      draft: null,
    })),
  openDraft: (draft) =>
    set((state) => ({
      open: true,
      seq: state.seq + 1,
      mode: 'new',
      detail: null,
      draft,
    })),
  close: () =>
    set({
      open: false,
      detail: null,
      draft: null,
    }),
}))
