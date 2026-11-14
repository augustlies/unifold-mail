import type { Draft, MessageDetail } from '@unifold/shared'
import { create } from 'zustand'
import type { ComposeInitialState, ComposeMode } from '../lib/composeInit'

export interface DraftComposeInitialState extends ComposeInitialState {
  draft_id: string
  draftId: string
  account_id: string
  in_reply_to_message_id: string | null
  body_html: string
  body_text: string
}

/** 把服务端草稿字段转为写信窗初始状态（保留 draft_id、in_reply_to_message_id 与发件邮箱）。 */
export function draftToComposeInitial(draft: Draft): DraftComposeInitialState {
  const replyId = draft.in_reply_to_message_id ? draft.in_reply_to_message_id : null
  const mode: ComposeMode = replyId ? 'reply' : 'new'
  return {
    mode,
    draft_id: draft.id,
    draftId: draft.id,
    account_id: draft.account_id,
    fromAccountId: draft.account_id,
    fromFallbackReason: null,
    fromDisabledReason: null,
    to: [...(draft.to ?? [])],
    cc: [...(draft.cc ?? [])],
    bcc: [...(draft.bcc ?? [])],
    subject: draft.subject ?? '',
    bodyHtml: draft.body_html ?? '',
    body_html: draft.body_html ?? '',
    bodyText: draft.body_text ?? '',
    body_text: draft.body_text ?? '',
    inReplyToMessageId: replyId,
    in_reply_to_message_id: replyId,
    forwardOfMessageId: null,
    forwardAttachments: [],
  }
}

export interface ComposeStoreState {
  open: boolean
  seq: number
  mode: ComposeMode
  detail?: MessageDetail | null
  draft?: Draft | null
  initial?: DraftComposeInitialState | null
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
  initial: null,
  openCompose: (mode, detail = null) =>
    set((state) => ({
      open: true,
      seq: state.seq + 1,
      mode,
      detail,
      draft: null,
      initial: null,
    })),
  openDraft: (draft) => {
    const initial = draftToComposeInitial(draft)
    set((state) => ({
      open: true,
      seq: state.seq + 1,
      mode: initial.mode,
      detail: null,
      draft,
      initial,
    }))
  },
  close: () =>
    set({
      open: false,
      detail: null,
      draft: null,
      initial: null,
    }),
}))
