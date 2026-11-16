// @vitest-environment jsdom
import type { CreateAgentTokenResult } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MCP_SSE_PATH,
  MCP_STREAMABLE_PATH,
  McpConfigSnippetModal,
  buildMcpInstructions,
} from './McpConfigSnippetModal'

const PLAINTEXT = 'gy_pat_ab12cdefghijklmnopqrstuvwxyz012345'

// 旧版前缀拆开书写：全仓检索该前缀必须零命中（M8-P18 已物理删除 desktop-v7.css）。
const LEGACY_V7 = 'v' + '7-'
const ORIGIN = 'https://mail.example.com'

function makeCreated(overrides: Partial<CreateAgentTokenResult> = {}): CreateAgentTokenResult {
  return {
    id: 'tok-new',
    user_id: 'u1',
    name: '收件箱助手',
    token_prefix: 'gy_pat_ab12c',
    permission_level: 'read',
    allowed_account_ids: ['*'],
    require_send_approval: true,
    daily_send_limit: 50,
    expires_at: 0,
    last_used_at: 0,
    revoked_at: 0,
    created_at: 0,
    token: PLAINTEXT,
    ...overrides,
  }
}

function renderModal(created: CreateAgentTokenResult | null = makeCreated()) {
  const onClose = vi.fn()
  render(<McpConfigSnippetModal created={created} onClose={onClose} />)
  return { onClose }
}

function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('McpConfigSnippetModal 一次性明文', () => {
  it('created 为 null 时不渲染弹窗', () => {
    renderModal(null)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('展示一次性明文与醒目「只显示一次」警示文案', () => {
    renderModal()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('只显示一次：关闭后无法再次查看，请立即复制保存')).toBeTruthy()
    expect(within(dialog).getByTestId('mcp-token-plaintext').textContent).toBe(PLAINTEXT)
    expect(within(dialog).getByText(/令牌「收件箱助手」的完整明文只显示这一次/)).toBeTruthy()
  })

  it('点击复制令牌写入剪贴板并给出成功反馈', async () => {
    const writeText = stubClipboard()
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: '复制令牌' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PLAINTEXT))
    // 白瓷复制按钮把成功文案同时放在可见标签与 aria-live 播报里。
    expect((await screen.findAllByText('已复制到剪贴板')).length).toBeGreaterThan(0)
  })

  it('剪贴板不可用时提示手动复制', async () => {
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: '复制令牌' }))
    expect((await screen.findAllByText('复制失败，请手动选中文本复制。')).length).toBeGreaterThan(0)
  })

  it('关闭需二次确认：取消时保持打开，确认后才回调 onClose', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { onClose } = renderModal()

    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0]?.[0]).toContain('只能重新创建')
    expect(onClose).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: '我已保存，关闭' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('McpConfigSnippetModal 通用接入说明', () => {
  it('无标签页，仅展示通用接入说明块与复制说明按钮', () => {
    renderModal()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryAllByRole('tab')).toHaveLength(0)

    const instructions = screen.getByTestId('mcp-setup-instructions').textContent ?? ''
    expect(instructions).toContain(MCP_STREAMABLE_PATH)
    expect(instructions).toContain(MCP_SSE_PATH)
    expect(instructions).toContain('Authorization: Bearer ${UNIFOLD_TOKEN}')
    expect(instructions).not.toContain(PLAINTEXT)
    expect(screen.getByRole('button', { name: '复制说明' })).toBeTruthy()
  })

  it('buildMcpInstructions 纯函数含端点、占位符、示例配置与安全提示，且不含令牌明文', () => {
    const text = buildMcpInstructions(ORIGIN)
    expect(text).toContain(`${ORIGIN}${MCP_STREAMABLE_PATH}`)
    expect(text).toContain(`${ORIGIN}${MCP_SSE_PATH}`)
    expect(text).toContain('Authorization: Bearer ${UNIFOLD_TOKEN}')
    expect(text).toContain('"mcpServers"')
    expect(text).toContain('不要把令牌贴进聊天或配置文件')
    expect(text).not.toContain(PLAINTEXT)
  })

  it('点击复制说明写入剪贴板并给出成功反馈', async () => {
    const writeText = stubClipboard()
    renderModal()

    const instructions = screen.getByTestId('mcp-setup-instructions').textContent ?? ''
    fireEvent.click(screen.getByRole('button', { name: '复制说明' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(instructions))
    expect((await screen.findAllByText('已复制到剪贴板')).length).toBeGreaterThan(0)
  })
})

describe('McpConfigSnippetModal 白瓷外观', () => {
  it('厚边白瓷弹窗 + 等宽内凹代码块，一次性密钥与配置块都用白瓷复制按钮', () => {
    const { container } = render(
      <McpConfigSnippetModal created={makeCreated()} onClose={() => {}} />,
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('rounded-slab')
    expect(dialog.className).toContain('shadow-porcelain-float')
    expect(dialog.className).toContain('max-h-[92vh]')
    expect(dialog.className).toContain('overflow-y-auto')
    expect(dialog.parentElement?.className).toContain('backdrop-blur-[3px]')

    const plaintext = screen.getByTestId('mcp-token-plaintext')
    expect(plaintext.className).toContain('font-mono')
    expect(plaintext.className).toContain('bg-muted/60')
    expect(screen.getByTestId('mcp-setup-instructions').className).toContain('whitespace-pre-wrap')

    for (const name of ['复制令牌', '复制说明']) {
      const button = screen.getByRole('button', { name })
      expect(button.className).toContain('shadow-porcelain-btn')
      expect(button.className).not.toContain('bg-primary')
    }
    expect(screen.getByRole('button', { name: '我已保存，关闭' }).className).toContain('bg-primary')
    expect(container.innerHTML).not.toMatch(new RegExp(`\\b${LEGACY_V7}`))
  })
})
