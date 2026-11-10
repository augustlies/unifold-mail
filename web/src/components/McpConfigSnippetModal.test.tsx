// @vitest-environment jsdom
import type { CreateAgentTokenResult } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MCP_CLIENT_TABS, MCP_SSE_PATH, MCP_STREAMABLE_PATH, McpConfigSnippetModal, buildMcpConfig,
} from './McpConfigSnippetModal'

const PLAINTEXT = 'gy_pat_ab12cdefghijklmnopqrstuvwxyz012345'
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

  it('展示一次性明文与醒目警示文案', () => {
    renderModal()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('关闭后无法再次查看，请立即复制保存')).toBeTruthy()
    expect(within(dialog).getByTestId('mcp-token-plaintext').textContent).toBe(PLAINTEXT)
    expect(within(dialog).getByText(/令牌「收件箱助手」的完整明文只显示这一次/)).toBeTruthy()
  })

  it('点击复制钥匙写入剪贴板并给出成功反馈', async () => {
    const writeText = stubClipboard()
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: '复制钥匙' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(PLAINTEXT))
    expect(await screen.findByText('已复制到剪贴板')).toBeTruthy()
  })

  it('剪贴板不可用时提示手动复制', async () => {
    renderModal()
    fireEvent.click(screen.getByRole('button', { name: '复制钥匙' }))
    expect(await screen.findByText('复制失败，请手动选中文本复制。')).toBeTruthy()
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

describe('McpConfigSnippetModal 三种客户端片段', () => {
  it('每个 tab 的片段都是合法 JSON，含两种端点与 Bearer 头', () => {
    for (const [id] of MCP_CLIENT_TABS) {
      const text = buildMcpConfig(id, PLAINTEXT, ORIGIN)
      const parsed = JSON.parse(text) as { mcpServers: Record<string, unknown> }
      expect(Object.keys(parsed.mcpServers)).toEqual(['unifold'])
      expect(text).toContain(`${ORIGIN}${MCP_STREAMABLE_PATH}`)
      expect(text).toContain(`${ORIGIN}${MCP_SSE_PATH}`)
      expect(text).toContain(`Bearer ${PLAINTEXT}`)
      // 合法 JSON 不含注释：去掉 URL 里的协议双斜杠后不应再出现 //。
      expect(text.replace(/https?:\/\//g, '')).not.toContain('//')
    }
  })

  it('Claude Desktop 与 Cursor 用 mcpServers 外壳，Hark 用远端 MCP 结构', () => {
    const claude = JSON.parse(buildMcpConfig('claude', PLAINTEXT, ORIGIN)) as {
      mcpServers: { unifold: { url: string; headers: Record<string, string> } }
    }
    expect(claude.mcpServers.unifold.url).toBe(`${ORIGIN}/mcp`)
    expect(claude.mcpServers.unifold.headers.Authorization).toBe(`Bearer ${PLAINTEXT}`)

    const cursor = JSON.parse(buildMcpConfig('cursor', PLAINTEXT, ORIGIN)) as {
      mcpServers: { unifold: { type: string } }
    }
    expect(cursor.mcpServers.unifold.type).toBe('streamable-http')

    const hark = JSON.parse(buildMcpConfig('hark', PLAINTEXT, ORIGIN)) as {
      mcpServers: { unifold: { type: string; url: string; fallback: { url: string } } }
    }
    expect(hark.mcpServers.unifold.type).toBe('remote')
    expect(hark.mcpServers.unifold.url).toBe(`${ORIGIN}/mcp`)
    expect(hark.mcpServers.unifold.fallback.url).toBe(`${ORIGIN}/mcp/sse`)
  })

  it('切换 tab 展示对应片段，并可独立复制', async () => {
    const writeText = stubClipboard()
    renderModal()

    expect(screen.getByRole('tab', { name: 'Claude Desktop' }).getAttribute('aria-selected')).toBe('true')
    const first = screen.getByTestId('mcp-config-snippet').textContent ?? ''
    expect(() => JSON.parse(first)).not.toThrow()

    fireEvent.click(screen.getByRole('tab', { name: 'Hark' }))
    expect(screen.getByRole('tab', { name: 'Hark' }).getAttribute('aria-selected')).toBe('true')
    const hark = screen.getByTestId('mcp-config-snippet').textContent ?? ''
    expect(() => JSON.parse(hark)).not.toThrow()
    expect(hark).toContain('"remote"')

    fireEvent.click(screen.getByRole('button', { name: '复制 Hark 配置' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(hark))
    expect(await screen.findByText('已复制到剪贴板')).toBeTruthy()
  })
})
