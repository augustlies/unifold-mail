// @vitest-environment jsdom
import type { ApprovalDetail, ApprovalListItem, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalCard, type ApprovalDecision } from './ApprovalCard'

function makeItem(overrides: Partial<ApprovalListItem> = {}): ApprovalListItem {
  return {
    id: 'apr-1', status: 'pending', from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'], cc: [], bcc: [], subject: '周报', body_preview: '本周摘要',
    token_id: 'tok-1', token_name: '写信助手', token_prefix: 'gy_pat_ab12c',
    created_at: 1, reviewed_at: 0, sent_at: 0, error_message: '',
    ...overrides,
  }
}

function makeDetail(overrides: Partial<ApprovalDetail> = {}): ApprovalDetail {
  return {
    ...makeItem(), body_text: '本周完成了三件事', body_html: '', body_html_text: '',
    display_body: 'text', body_mismatch: false, ...overrides,
  }
}

/** mock client：getApproval 回详情，approve/reject 永不返回（保持处理中）。 */
function mockClient(detail: ApprovalDetail = makeDetail()) {
  const pending = (_id: string) => new Promise<never>(() => {})
  return {
    getApproval: vi.fn(async (_id: string) => detail),
    approveApproval: vi.fn(pending),
    rejectApproval: vi.fn(pending),
  }
}

type MockClient = ReturnType<typeof mockClient>

/** 宿主：模拟 ApprovalsPage 的 busy/locked 管理，决定后调用 client 对应方法。 */
function Host({ client, mismatched = false, locked = false }: { client: MockClient; mismatched?: boolean; locked?: boolean }) {
  const [busy, setBusy] = useState<ApprovalDecision | null>(null)
  const item = makeItem()
  return (
    <ul>
      <ApprovalCard
        client={client as unknown as UnifoldClient}
        item={item}
        busy={busy}
        locked={locked || busy !== null}
        mismatched={mismatched}
        onDecide={(target, decision) => {
          setBusy(decision)
          void (decision === 'approve' ? client.approveApproval(target.id) : client.rejectApproval(target.id))
        }}
      />
    </ul>
  )
}

function setup(props: { mismatched?: boolean; locked?: boolean; detail?: ApprovalDetail } = {}) {
  const client = mockClient(props.detail)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <Host client={client} mismatched={props.mismatched} locked={props.locked} />
    </QueryClientProvider>,
  )
  const card = screen.getByTestId('approval-card')
  const approveButton = () => within(card).getByRole('button', { name: /批准/ }) as HTMLButtonElement
  return { client, card, approveButton }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ApprovalCard 批准与驳回交互', () => {
  it('未勾选点批准：不调 approveApproval，自动展开全文、聚焦勾选框并提示先阅读', async () => {
    const { client, card, approveButton } = setup()
    expect(approveButton().disabled).toBe(false)
    fireEvent.click(approveButton())

    const box = (await within(card).findByTestId('approval-read-confirm')) as HTMLInputElement
    expect(within(card).getByRole('button', { name: '收起全文' }).getAttribute('aria-expanded')).toBe('true')
    const hint = within(card).getByTestId('approval-decision-hint')
    expect(hint.textContent).toBe('批准前请先展开全文并勾选「我已阅读」')
    expect(approveButton().getAttribute('aria-describedby')).toBe(hint.id)
    await waitFor(() => expect(document.activeElement).toBe(box))
    expect(client.approveApproval).not.toHaveBeenCalled()
  })

  it('勾选框在正文上方，整行 label 可点且高度类 ≥ 40px', async () => {
    const { card, approveButton } = setup()
    fireEvent.click(approveButton())
    const box = await within(card).findByTestId('approval-read-confirm')
    const body = within(card).getByTestId('approval-body-text')
    expect(box.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const label = box.closest('label') as HTMLLabelElement
    expect(label.className).toContain('min-h-10')
    expect(label.textContent).toContain('我已阅读将要发出的全文')
  })

  it('勾选后点批准：调用一次 approveApproval 并显示处理中', async () => {
    const { client, card, approveButton } = setup()
    fireEvent.click(within(card).getByRole('button', { name: '查看全文' }))
    fireEvent.click(await within(card).findByTestId('approval-read-confirm'))
    await waitFor(() => expect(within(card).queryByTestId('approval-decision-hint')).toBeNull())
    fireEvent.click(approveButton())

    const busy = (await within(card).findByRole('button', { name: '正在批准…' })) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    fireEvent.click(busy)
    expect(client.approveApproval).toHaveBeenCalledTimes(1)
    expect(client.approveApproval).toHaveBeenCalledWith('apr-1')
  })

  it('mismatched 时批准禁用并显示 mismatchReason（destructive 色）', () => {
    const { client, card, approveButton } = setup({ mismatched: true })
    expect(approveButton().disabled).toBe(true)
    const hint = within(card).getByTestId('approval-decision-hint')
    expect(hint.textContent).toBe('纯文本与 HTML 内容不一致，为安全起见禁止批准')
    expect(hint.className).toContain('text-destructive')
    expect(approveButton().getAttribute('aria-describedby')).toBe(hint.id)
    fireEvent.click(approveButton())
    expect(client.approveApproval).not.toHaveBeenCalled()
  })

  it('另一条处理中（locked）时批准禁用并显示 busyReason', () => {
    const { card, approveButton } = setup({ locked: true })
    expect(approveButton().disabled).toBe(true)
    const hint = within(card).getByTestId('approval-decision-hint')
    expect(hint.textContent).toBe('另一条正在处理，请稍候')
    expect(hint.className).toContain('text-muted-foreground')
  })

  it('点驳回先弹确认框：取消不调用，确认「驳回」才调用一次', async () => {
    const { client, card } = setup()
    const reject = within(card).getByRole('button', { name: '驳回' })
    fireEvent.click(reject)
    let dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('确定驳回这封邮件？')).toBeTruthy()
    expect(within(dialog).getByText('驳回后 AI 不会发出这封信，此操作不能撤销。')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(client.rejectApproval).not.toHaveBeenCalled()

    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    dialog = await screen.findByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: '驳回' })
    expect(confirm.className).toContain('bg-destructive')
    fireEvent.click(confirm)
    await waitFor(() => expect(client.rejectApproval).toHaveBeenCalledTimes(1))
    expect(client.rejectApproval).toHaveBeenCalledWith('apr-1')
    expect(await within(card).findByRole('button', { name: '正在驳回…' })).toBeTruthy()
  })

  it('驳回在左、批准在右，按钮间距 gap-3、手机高度 h-10', () => {
    const { card, approveButton } = setup()
    const reject = within(card).getByRole('button', { name: '驳回' })
    expect(reject.compareDocumentPosition(approveButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(approveButton().className).toContain('h-10')
    expect(reject.className).toContain('h-10')
    expect((reject.parentElement as HTMLElement).className).toContain('gap-3')
  })
})
