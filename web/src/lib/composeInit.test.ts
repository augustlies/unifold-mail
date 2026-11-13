// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { Account, AttachmentMeta, MessageDetail } from '@unifold/shared'
import { buildComposeInitialState, pickFromIdentity } from './composeInit'

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    user_id: 'u-1',
    email_address: 'me@example.com',
    display_name: 'Me',
    color: '#2563eb',
    provider_code: 'gmail',
    auth_type: 'password',
    imap_host: 'imap.example.com',
    imap_port: 993,
    imap_security: 'tls',
    imap_username: 'me@example.com',
    send_imap_id: false,
    receive_only: false,
    smtp_host: 'smtp.example.com',
    smtp_port: 465,
    smtp_security: 'tls',
    smtp_username: 'me@example.com',
    key_version: 1,
    sync_days: 30,
    sync_enabled: true,
    status: 'active',
    last_error: '',
    last_synced_at: 0,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  }
}

function makeAttachment(overrides: Partial<AttachmentMeta> = {}): AttachmentMeta {
  return {
    id: 'att-1',
    user_id: 'u-1',
    message_id: 'msg-1',
    imap_part_id: '2',
    filename: 'report.pdf',
    content_type: 'application/pdf',
    encoding: 'base64',
    size_bytes: 1024,
    content_id: '',
    is_inline: false,
    local_cache_path: '',
    last_accessed_at: null,
    created_at: 0,
    ...overrides,
  }
}

function makeDetail(overrides: Partial<MessageDetail> = {}): MessageDetail {
  return {
    message: {
      id: 'msg-1',
      user_id: 'u-1',
      account_id: 'acc-1',
      folder_id: 'fld-1',
      remote_uid: 10,
      modseq: 0,
      message_id: '<m1@example.com>',
      x_gm_msgid: '',
      x_gm_thrid: '',
      thread_id: 'thr-1',
      in_reply_to: '',
      references_header: '',
      is_draft: false,
      attachment_names: '',
      subject: '项目周报',
      from_name: 'Alice',
      from_address: 'alice@partner.com',
      to_json: JSON.stringify([
        { name: 'Me', address: 'ME@example.com' },
        { name: 'Bob', address: 'bob@partner.com' },
      ]),
      cc_json: JSON.stringify([
        { name: 'Second', address: 'second@example.com' },
        { name: 'Carol', address: 'carol@partner.com' },
        { name: 'Bob Dup', address: 'BOB@partner.com' },
      ]),
      bcc_json: '[]',
      reply_to_json: '[]',
      snippet: '请查收',
      body_fetched: true,
      sent_at: 1700000000,
      received_at: 1700000001,
      is_read: true,
      is_starred: false,
      is_answered: false,
      has_attachments: false,
      size_bytes: 512,
      created_at: 0,
      updated_at: 0,
    },
    body_plain: '第一行\n第二行',
    body_html: '<p>第一行</p><p>第二行<script>alert(1)</script></p>',
    attachments: [],
    ...overrides,
  }
}

describe('pickFromIdentity', () => {
  it('new 模式优先选中当前选中邮箱，all 时选第一个可发信邮箱', () => {
    const accounts = [
      makeAccount({ id: 'acc-1', email_address: 'a@example.com' }),
      makeAccount({ id: 'acc-2', email_address: 'b@example.com' }),
    ]
    const picked = pickFromIdentity('new', null, accounts, 'acc-2')
    expect(picked.accountId).toBe('acc-2')
    expect(picked.fallbackReason).toBeNull()

    const pickedAll = pickFromIdentity('new', null, accounts, 'all')
    expect(pickedAll.accountId).toBe('acc-1')
    expect(pickedAll.fallbackReason).toBeNull()
  })

  it('回复/转发默认选中收到原邮件的邮箱（忽略大小写）', () => {
    const accounts = [
      makeAccount({ id: 'acc-1', email_address: 'other@example.com' }),
      makeAccount({ id: 'acc-2', email_address: 'me@example.com' }),
    ]
    const picked = pickFromIdentity('reply', makeDetail(), accounts)
    expect(picked.accountId).toBe('acc-2')
    expect(picked.fallbackReason).toBeNull()
  })

  it('原收信邮箱为 receive_only 时回退到首个可发信邮箱并返回 fallbackReason', () => {
    const accounts = [
      makeAccount({ id: 'acc-1', email_address: 'me@example.com', receive_only: true }),
      makeAccount({ id: 'acc-2', email_address: 'send@example.com', receive_only: false }),
    ]
    const picked = pickFromIdentity('reply', makeDetail(), accounts)
    expect(picked.accountId).toBe('acc-2')
    expect(picked.fallbackReason).toBeTruthy()
  })

  it('无任何可用发信邮箱时返回空并附带 disabledReason', () => {
    const accounts = [makeAccount({ id: 'acc-1', receive_only: true })]
    const picked = pickFromIdentity('new', null, accounts)
    expect(picked.accountId).toBe('')
    expect(picked.account).toBeNull()
    expect(picked.disabledReason).toBeTruthy()
  })
})

describe('buildComposeInitialState', () => {
  it('reply 与 forward 前缀生成且不重复叠加（含 RE:/回复：/FW:/转发：）', () => {
    const accounts = [makeAccount()]
    expect(buildComposeInitialState('reply', makeDetail(), accounts).subject).toBe('Re: 项目周报')

    const reDetail = makeDetail()
    reDetail.message.subject = 'RE: 项目周报'
    expect(buildComposeInitialState('reply', reDetail, accounts).subject).toBe('RE: 项目周报')

    reDetail.message.subject = '回复：项目周报'
    expect(buildComposeInitialState('reply', reDetail, accounts).subject).toBe('回复：项目周报')

    expect(buildComposeInitialState('forward', makeDetail(), accounts).subject).toBe('Fwd: 项目周报')

    const fwdDetail = makeDetail()
    fwdDetail.message.subject = 'Fw: 项目周报'
    expect(buildComposeInitialState('forward', fwdDetail, accounts).subject).toBe('Fw: 项目周报')
  })

  it('reply / reply_all / forward 收件人回填与去重（忽略大小写并去掉自己所有邮箱）', () => {
    const accounts = [
      makeAccount({ id: 'acc-1', email_address: 'me@example.com' }),
      makeAccount({ id: 'acc-2', email_address: 'second@example.com' }),
    ]
    const detail = makeDetail()

    const reply = buildComposeInitialState('reply', detail, accounts)
    expect(reply.to).toEqual(['alice@partner.com'])
    expect(reply.cc).toEqual([])
    expect(reply.inReplyToMessageId).toBe('msg-1')

    const replyAll = buildComposeInitialState('reply_all', detail, accounts)
    expect(replyAll.to).toEqual(['alice@partner.com', 'bob@partner.com'])
    expect(replyAll.cc).toEqual(['carol@partner.com'])

    const fwd = buildComposeInitialState('forward', detail, accounts)
    expect(fwd.to).toEqual([])
    expect(fwd.cc).toEqual([])
    expect(fwd.bcc).toEqual([])
    expect(fwd.forwardOfMessageId).toBe('msg-1')
  })

  it('生成引用头、> 引用纯文本及清洗后的 HTML 引用块', () => {
    const accounts = [makeAccount()]
    const state = buildComposeInitialState('reply', makeDetail(), accounts)
    expect(state.bodyText).toContain('Alice <alice@partner.com> 写道：')
    expect(state.bodyText).toContain('> 第一行\n> 第二行')
    expect(state.bodyHtml).toContain('<blockquote>')
    expect(state.bodyHtml).not.toContain('<script>')
  })

  it('forward 过滤掉正文中 cid 引用的内嵌图，保留普通附件与未引用附件', () => {
    const accounts = [makeAccount()]
    const detail = makeDetail({
      body_html: '<p>看图 <img src="cid:logo123"></p>',
      attachments: [
        makeAttachment({ id: 'att-inline', filename: 'logo.png', content_id: '<logo123>', is_inline: true }),
        makeAttachment({ id: 'att-file', filename: 'doc.pdf', content_id: '', is_inline: false }),
        makeAttachment({ id: 'att-unreferenced', filename: 'extra.png', content_id: '<unused>', is_inline: true }),
      ],
    })
    const state = buildComposeInitialState('forward', detail, accounts)
    expect(state.bodyText).toContain('---------- 转发的邮件 ----------')
    expect(state.forwardAttachments.map((a) => a.id)).toEqual(['att-file', 'att-unreferenced'])
  })
})
