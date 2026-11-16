import type { CreateAgentTokenResult } from '@unifold/shared'
import { AlertTriangle, Check, Copy, X } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import { Button } from './ui/button'

/** 后端 mcpserver 的两个端点（backend/internal/mcpserver/server.go 的 PathStreamable / PathSSE）。 */
export const MCP_STREAMABLE_PATH = '/mcp'
export const MCP_SSE_PATH = '/mcp/sse'

const SERVER_NAME = 'unifold'
const TOKEN_PLACEHOLDER = '${UNIFOLD_TOKEN}'

/** 站点根地址：去掉末尾斜杠，空串（同源部署）时用当前页面 origin。 */
export function mcpBaseUrl(origin?: string): string {
  const raw = origin ?? (typeof window === 'undefined' ? '' : window.location.origin)
  return raw.replace(/\/+$/, '')
}

/**
 * 生成通用 MCP 接入说明（纯函数，不接收 token 明文）。
 * 令牌占位符统一使用字面量 `${UNIFOLD_TOKEN}`，由 Agent 通过安全输入方式向用户索取。
 */
export function buildMcpInstructions(origin?: string): string {
  const base = mcpBaseUrl(origin)
  const streamable = `${base}${MCP_STREAMABLE_PATH}`
  const sse = `${base}${MCP_SSE_PATH}`
  const example = JSON.stringify(
    {
      mcpServers: {
        [SERVER_NAME]: {
          type: 'streamable-http',
          url: streamable,
          headers: {
            Authorization: `Bearer ${TOKEN_PLACEHOLDER}`,
          },
          fallback: {
            type: 'sse',
            url: sse,
            headers: {
              Authorization: `Bearer ${TOKEN_PLACEHOLDER}`,
            },
          },
        },
      },
    },
    null,
    2,
  )

  return [
    t('tokens.mcp.instructionsNote'),
    '',
    `Streamable HTTP: ${streamable}`,
    `SSE (fallback): ${sse}`,
    `Header: Authorization: Bearer ${TOKEN_PLACEHOLDER}`,
    '',
    example,
  ].join('\n')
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
 * 创建成功后的接入弹窗：一次性明文 gy_pat_ 令牌 + 通用 MCP 接入说明。
 * 明文只在这里显示一次，关闭需二次确认（关闭后只能重新创建）。
 */
export function McpConfigSnippetModal({ created, onClose }: McpConfigSnippetModalProps) {
  const [copied, setCopied] = useState<'token' | 'instructions' | null>(null)
  const [copyError, setCopyError] = useState(false)

  if (!created) return null

  const instructions = buildMcpInstructions()

  async function copy(kind: 'token' | 'instructions', text: string) {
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
        className="v7-dialog max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-border bg-card shadow-lg"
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

          <section className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">{t('tokens.mcp.instructionsLabel')}</h3>
            <pre
              data-testid="mcp-setup-instructions"
              className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-border bg-muted px-3 py-2 font-mono text-xs leading-relaxed text-foreground"
            >
              {instructions}
            </pre>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copy('instructions', instructions)}
              >
                {copied === 'instructions' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {t('tokens.mcp.copyInstructions')}
              </Button>
              {copied === 'instructions' ? (
                <span role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {t('tokens.mcp.copied')}
                </span>
              ) : null}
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
