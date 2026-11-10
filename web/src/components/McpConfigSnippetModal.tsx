import type { CreateAgentTokenResult } from '@unifold/shared'
import { useState } from 'react'
import { primary, secondary } from './AddAccountModalServerFields'

/** 三种 AI 客户端的配置外壳；每种一个 tab 与独立「复制」按钮。 */
export type McpClientId = 'claude' | 'cursor' | 'hark'

export const MCP_CLIENT_TABS: Array<[McpClientId, string]> = [
  ['claude', 'Claude Desktop'],
  ['cursor', 'Cursor'],
  ['hark', 'Hark'],
]

/** 后端 mcpserver 的两个端点（backend/internal/mcpserver/server.go 的 PathStreamable / PathSSE）。 */
export const MCP_STREAMABLE_PATH = '/mcp'
export const MCP_SSE_PATH = '/mcp/sse'

const SERVER_NAME = 'unifold'

/** 站点根地址：去掉末尾斜杠，空串（同源部署）时用当前页面 origin。 */
export function mcpBaseUrl(origin?: string): string {
  const raw = origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
  return raw.replace(/\/+$/, '')
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

/**
 * 生成可直接粘贴的 mcpServers JSON：Claude Desktop 与 Cursor 用 mcpServers 外壳，
 * Hark 用远端 MCP 的 mcpServers 外壳（url + headers）。全部由对象序列化而来，
 * 因此一定是合法 JSON，不含注释。
 */
export function buildMcpConfig(client: McpClientId, token: string, origin?: string): string {
  const base = mcpBaseUrl(origin)
  const streamable = `${base}${MCP_STREAMABLE_PATH}`
  const sse = `${base}${MCP_SSE_PATH}`
  const headers = authHeaders(token)
  const config =
    client === 'hark'
      ? {
          mcpServers: {
            [SERVER_NAME]: {
              type: 'remote',
              transport: 'streamable-http',
              url: streamable,
              headers,
              fallback: { transport: 'sse', url: sse, headers },
            },
          },
        }
      : {
          mcpServers: {
            [SERVER_NAME]: {
              type: client === 'cursor' ? 'streamable-http' : 'http',
              url: streamable,
              headers,
              fallback: { type: 'sse', url: sse, headers },
            },
          },
        }
  return JSON.stringify(config, null, 2)
}

/** 生成结果自检：解析失败说明模板被改坏，宁可显示错误也不输出伪 JSON。 */
export function isParsableJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export interface McpConfigSnippetModalProps {
  /** 创建接口返回的一次性明文令牌；null 表示弹窗关闭。 */
  created: CreateAgentTokenResult | null
  onClose: () => void
}

/**
 * 创建成功后的接入弹窗：一次性明文 gy_pat_ 钥匙 + 三种客户端的 mcpServers 片段。
 * 明文只在这里显示一次，关闭需二次确认（关闭后只能重新创建）。
 */
export function McpConfigSnippetModal({ created, onClose }: McpConfigSnippetModalProps) {
  const [tab, setTab] = useState<McpClientId>('claude')
  const [copied, setCopied] = useState<'token' | McpClientId | null>(null)
  const [copyError, setCopyError] = useState(false)

  if (!created) return null

  const snippet = buildMcpConfig(tab, created.token)
  const snippetValid = isParsableJson(snippet)

  async function copy(kind: 'token' | McpClientId, text: string) {
    const ok = await copyText(text)
    setCopyError(!ok)
    setCopied(ok ? kind : null)
  }

  function requestClose() {
    const ok = window.confirm(
      '关闭后无法再次查看这把钥匙的明文，只能重新创建一把新令牌。确定关闭吗？',
    )
    if (ok) onClose()
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-snippet-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl"
      >
        <header className="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 id="mcp-snippet-title" className="text-lg font-semibold text-slate-900">
              接入 AI 助手
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              把下面的钥匙与配置片段填进 Claude Desktop、Cursor 或 Hark，即可让 AI 安全地读写你的邮箱。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={requestClose}
            className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            ×
          </button>
        </header>

        <div className="space-y-5 px-5 py-5">
          <section className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
            <p className="text-sm font-semibold text-amber-900">
              关闭后无法再次查看，请立即复制保存
            </p>
            <p className="mt-1 text-xs text-amber-800">
              令牌「{created.name}」的完整明文只显示这一次，服务端只保存哈希。
            </p>
            <p
              data-testid="mcp-token-plaintext"
              className="mt-2 break-all rounded-lg bg-white px-3 py-2 font-mono text-sm text-amber-900 ring-1 ring-inset ring-amber-200"
            >
              {created.token}
            </p>
            <div className="mt-2 flex items-center gap-3">
              <button type="button" className={primary} onClick={() => void copy('token', created.token)}>
                复制钥匙
              </button>
              {copied === 'token' ? (
                <span role="status" className="text-xs font-medium text-emerald-700">
                  已复制到剪贴板
                </span>
              ) : null}
            </div>
          </section>

          <section>
            <div role="tablist" aria-label="客户端配置" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
              {MCP_CLIENT_TABS.map(([id, title]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  className={
                    tab === id
                      ? 'rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-indigo-700 shadow-sm'
                      : 'rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-white/70'
                  }
                  onClick={() => {
                    setTab(id)
                    setCopied(null)
                    setCopyError(false)
                  }}
                >
                  {title}
                </button>
              ))}
            </div>

            <div role="tabpanel" aria-label={tab} className="mt-3">
              <p className="text-xs text-slate-500">
                含 /mcp（Streamable HTTP）与 /mcp/sse 两种端点写法，请求头带 Authorization: Bearer 令牌。
              </p>
              {snippetValid ? (
                <pre
                  data-testid="mcp-config-snippet"
                  className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-900 px-3 py-2 font-mono text-xs leading-relaxed text-slate-100"
                >
                  {snippet}
                </pre>
              ) : (
                <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  配置片段生成失败，请刷新页面后重试。
                </p>
              )}
              <div className="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  className={secondary}
                  disabled={!snippetValid}
                  onClick={() => void copy(tab, snippet)}
                >
                  复制 {MCP_CLIENT_TABS.find(([id]) => id === tab)?.[1] ?? ''} 配置
                </button>
                {copied === tab ? (
                  <span role="status" className="text-xs font-medium text-emerald-700">
                    已复制到剪贴板
                  </span>
                ) : null}
              </div>
            </div>
          </section>

          {copyError ? (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              复制失败，请手动选中文本复制。
            </p>
          ) : null}

          <div className="flex justify-end">
            <button type="button" className={primary} onClick={requestClose}>
              我已保存，关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
