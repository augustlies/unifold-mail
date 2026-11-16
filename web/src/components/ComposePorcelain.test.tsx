// @vitest-environment jsdom
// 白瓷改版 M8-P10 外观守卫：写信窗 / 收件人胶囊 / 富文本工具栏 / 附件芯片 / 草稿行。
// 只断言外观类名与结构，功能行为仍由各组件自己的测试覆盖。
import '../testing/resizeObserverStub'
import type { Account, AttachmentMeta, ComposeUpload, Draft, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import type { ComposeInitialState } from '../lib/composeInit'
import { ComposeAttachments } from './ComposeAttachments'
import { ComposeWindow } from './ComposeWindow'
import { DraftsSection } from './DraftsSection'
import { DESKTOP_MEDIA_QUERY } from './MobileMailNav'
import { RecipientInput } from './RecipientInput'
import { RichTextEditor } from './RichTextEditor'

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1', user_id: 'u-1', email_address: 'me@example.com', display_name: 'Work', color: '#2563eb',
    provider_code: 'gmail', auth_type: 'password', imap_host: 'imap.example.com', imap_port: 993,
    imap_security: 'tls', imap_username: 'me@example.com', send_imap_id: false, receive_only: false,
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', smtp_username: 'me@example.com',
    key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '', last_synced_at: 0,
    created_at: 0, updated_at: 0, ...overrides,
  }
}

function makeInitial(overrides: Partial<ComposeInitialState> = {}): ComposeInitialState {
  return {
    mode: 'new', fromAccountId: 'acc-1', fromFallbackReason: null, fromDisabledReason: null,
    to: ['bob@example.com'], cc: [], bcc: [], subject: '白瓷信笺', bodyHtml: '<p>正文</p>', bodyText: '正文',
    inReplyToMessageId: null, forwardOfMessageId: null, forwardAttachments: [], ...overrides,
  }
}

function mockDesktop() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query === DESKTOP_MEDIA_QUERY,
      media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
      dispatchEvent: () => false,
    })),
  })
}

beforeEach(() => {
  setLocalePreference('zh-CN')
  mockDesktop()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ComposeWindow 白瓷信笺浮窗', () => {
  it('外框是 rounded-slab 厚边浮窗，顶栏轻暖瓷底，发件邮箱带白瓷圆底', () => {
    render(<ComposeWindow initial={makeInitial()} accounts={[makeAccount()]} onClose={() => {}} />)
    const win = screen.getByTestId('compose-window')
    expect(win.className).toContain('rounded-slab')
    expect(win.className).toContain('bg-card')
    expect(win.className).toContain('shadow-porcelain-float')
    expect(win.className).not.toContain('border-border')

    const header = win.firstElementChild as HTMLElement
    expect(header.className).toContain('bg-muted/60')
    expect(screen.getByTestId('compose-from-tile').className).toContain('bg-logo-tile')
  })

  it('唯一主动作「发送」是深钴蓝釉主按钮，最小化/展开/关闭走白瓷幽灵按钮', () => {
    render(<ComposeWindow initial={makeInitial()} accounts={[makeAccount()]} onClose={() => {}} />)
    const send = screen.getByRole('button', { name: '发送' })
    expect(send.className).toContain('bg-primary')
    expect(send.className).toContain('shadow-cobalt')

    for (const name of ['最小化', '展开', '关闭']) {
      const button = screen.getByRole('button', { name })
      expect(button.className).not.toContain('bg-primary')
      expect(button.className).toContain('hover:bg-muted')
    }
    expect(screen.getByRole('button', { name: '抄送/密送' }).className).not.toContain('bg-primary')
  })
})

describe('RecipientInput 暖釉瓷片与磨砂补全', () => {
  it('收件人瓷片是圆润暖釉小瓷片，外框是内凹白瓷槽', () => {
    render(<RecipientInput label="收件人" value={['a@x.com']} onChange={() => {}} />)
    const chip = screen.getByTestId('recipient-chip')
    expect(chip.className).toContain('rounded-full')
    expect(chip.className).toContain('bg-muted')
    expect(chip.className).toContain('shadow-porcelain-btn')

    const field = screen.getByTestId('recipient-field-收件人')
    expect(field.className).toContain('border-input')
    expect(field.className).toContain('bg-card')
    expect(field.className).not.toContain('bg-transparent')
  })

  it('无效地址用钧红浅釉边提示', () => {
    render(<RecipientInput label="收件人" value={[]} onChange={() => {}} />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'bad@' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const field = screen.getByTestId('recipient-field-收件人')
    expect(field.className).toContain('border-destructive/60')
    expect(field.className).toContain('bg-destructive-soft')
    expect(screen.getByRole('alert').textContent).toContain('bad@')
  })

  it('联系人自动补全下拉是 .porcelain-glass 磨砂浮层', async () => {
    const suggest = vi.fn().mockResolvedValue([{ name: 'Alice', address: 'alice@x.com' }])
    render(<RecipientInput label="收件人" value={[]} onChange={() => {}} suggest={suggest} />)
    fireEvent.focus(screen.getByRole('combobox'))
    const list = await screen.findByRole('listbox')
    expect(list.className).toContain('porcelain-glass')
    expect(list.className).not.toContain('bg-popover')
  })
})

describe('RichTextEditor 白瓷工具栏与纯实底正文', () => {
  it('工具栏是轻暖瓷底小图标按钮组，正文区固定 --porcelain-reading 纯实底', () => {
    render(<RichTextEditor label="正文" />)
    const toolbar = screen.getByRole('toolbar')
    expect(toolbar.className).toContain('bg-muted/40')
    expect(toolbar.className).not.toContain('backdrop')

    const bold = screen.getByRole('button', { name: '加粗' })
    expect(bold.className).toContain('aria-pressed:bg-porcelain-raised')
    expect(bold.className).toContain('aria-pressed:shadow-porcelain-btn')

    const editor = screen.getByRole('textbox', { name: '正文' })
    expect(editor.className).toContain('bg-porcelain-reading')
    expect(editor.className).not.toContain('backdrop')
  })
})

describe('ComposeAttachments 白瓷芯片与青花蓝进度', () => {
  const forward: AttachmentMeta = {
    id: 'att-1', user_id: 'u-1', message_id: 'msg-1', imap_part_id: '2', filename: '季度报告.pdf',
    content_type: 'application/pdf', encoding: 'base64', size_bytes: 2048, content_id: '', is_inline: false,
    local_cache_path: '', last_accessed_at: 0, created_at: 0,
  }

  it('转发附件与上传附件都是白瓷厚边芯片', () => {
    render(<ComposeAttachments initialForwardAttachments={[forward]} onChange={() => {}} />)
    const chip = screen.getByText('季度报告.pdf').parentElement as HTMLElement
    expect(chip.className).toContain('bg-card')
    expect(chip.className).toContain('border-input/60')
    expect(chip.className).toContain('shadow-porcelain-btn')
  })

  it('上传进度条用青花蓝 --accent', async () => {
    const uploadAttachment = vi.fn(() => new Promise<ComposeUpload>(() => {}))
    render(
      <ComposeAttachments
        droppedFiles={{ seq: 1, files: [new File(['x'], 'draft.pdf')] }}
        uploadAttachment={uploadAttachment}
        onChange={() => {}}
      />,
    )
    const progress = await screen.findByRole('progressbar')
    expect(progress.className).toContain('accent-accent')
    expect(progress.className).not.toContain('accent-primary')
  })
})

describe('DraftsSection 白瓷草稿行', () => {
  const draft: Draft = {
    id: 'draft-1', user_id: 'u-1', account_id: 'acc-1', to: ['alice@example.com'], cc: [], bcc: [],
    subject: '草稿', body_html: '<p>草稿</p>', body_text: '草稿', in_reply_to_message_id: '',
    created_at: 0, updated_at: 0,
  }

  it('草稿条目是白瓷行，删除按钮是次级描边按钮', async () => {
    const client = { listDrafts: vi.fn().mockResolvedValue({ drafts: [draft], total: 1 }) }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <DraftsSection client={client as unknown as UnifoldClient} accounts={[makeAccount()]} />
      </QueryClientProvider>,
    )
    const row = await screen.findByTestId('draft-row-draft-1')
    expect(row.className).toContain('rounded-row')
    expect(row.className).toContain('hover:bg-muted')
    expect(screen.getByTestId('drafts-section').className).toContain('bg-card')

    const remove = screen.getByTestId('delete-draft-draft-1')
    expect(remove.className).toContain('border-input')
    expect(remove.className).toContain('shadow-porcelain-btn')
    expect(remove.className).not.toContain('bg-primary')
    await waitFor(() => expect(screen.getByTestId('drafts-section')).toBeTruthy())
  })
})
