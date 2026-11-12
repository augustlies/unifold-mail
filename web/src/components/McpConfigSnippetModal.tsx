import type { CreateAgentTokenResult } from '@unifold/shared'
import { AlertTriangle, Check, Copy, X } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'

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
    const ok = window.confirm(t('tokens.mcp.closeConfirm'))
    if (ok) onClose()
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-snippet-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-border bg-card shadow-lg"
      >
        <header className="sticky top-0 flex items-start justify-between gap-4 border-b border-border bg-card px-5 py-4">
          <div>
            <h2 id="mcp-snippet-title" className="text-lg font-semibold text-foreground">
              {t('tokens.mcp.title')}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('tokens.mcp.subtitle')}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('tokens.mcp.close')}
            onClick={requestClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </header>

        <div className="space-y-5 px-5 py-5">
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{t('tokens.mcp.warningTitle')}</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{t('tokens.mcp.warningBody', { name: created.name })}</p>
              <p
                data-testid="mcp-token-plaintext"
                className="break-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm text-foreground"
              >
                {created.token}
              </p>
              <div className="flex items-center gap-3 pt-1">
                <Button type="button" size="sm" onClick={() => void copy('token', created.token)}>
                  {copied === 'token' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {t('tokens.mcp.copyToken')}
                </Button>
                {copied === 'token' ? (
                  <span role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {t('tokens.mcp.copied')}
                  </span>
                ) : null}
              </div>
            </AlertDescription>
          </Alert>

          <section>
            <div role="tablist" aria-label={t('tokens.mcp.tabsLabel')} className="flex flex-wrap gap-1 rounded-lg border border-border bg-muted p-1">
              {MCP_CLIENT_TABS.map(([id, title]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  className={
                    tab === id
                      ? 'rounded-md bg-card px-3 py-1.5 text-sm font-medium text-foreground shadow-sm'
                      : 'rounded-md px-3 py-1.5 text-sm text-muted-foreground transition hover:text-foreground'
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
              <p className="text-xs text-muted-foreground">{t('tokens.mcp.endpointsHint')}</p>
              {snippetValid ? (
                <pre
                  data-testid="mcp-config-snippet"
                  className="mt-2 max-h-64 overflow-auto rounded-lg border border-border bg-muted px-3 py-2 font-mono text-xs leading-relaxed text-foreground"
                >
                  {snippet}
                </pre>
              ) : (
                <Alert variant="destructive" role="alert" className="mt-2">
                  <AlertDescription>{t('tokens.mcp.snippetFailed')}</AlertDescription>
                </Alert>
              )}
              <div className="mt-2 flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!snippetValid}
                  onClick={() => void copy(tab, snippet)}
                >
                  {copied === tab ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {t('tokens.mcp.copyConfig', {
                    client: MCP_CLIENT_TABS.find(([id]) => id === tab)?.[1] ?? '',
                  })}
                </Button>
                {copied === tab ? (
                  <span role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {t('tokens.mcp.copied')}
                  </span>
                ) : null}
              </div>
            </div>
          </section>

          {copyError ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{t('tokens.mcp.copyFailed')}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex justify-end">
            <Button type="button" onClick={requestClose}>
              {t('tokens.mcp.saved')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
