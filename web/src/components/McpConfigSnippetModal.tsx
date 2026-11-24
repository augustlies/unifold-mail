import type { CreateAgentTokenResult } from '@unifold/shared'
import { AlertTriangle, X } from 'lucide-react'
import { motion } from 'motion/react'
import { t } from '../appI18n'
import { usePorcelainMotion } from '../lib/motion'
import { PorcelainCopyButton } from './cult/PorcelainCopyButton'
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

/** 单行路径/令牌：奶卡内凹小槽（等宽、可断行）。 */
const codeBlock =
  'break-all rounded-md border border-porcelain-rim/70 bg-muted/60 px-3 py-2 font-mono text-foreground [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]'

/** 多行配置窗：恒暗暗面代码窗（Claude 的 code-window-card），不随深浅主题反转。 */
const codeWindow =
  'break-all whitespace-pre-wrap rounded-card bg-island px-4 py-3.5 font-mono text-[12.5px] leading-relaxed text-island-fg ring-1 ring-inset ring-island-rim'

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
  const { panel, reduced } = usePorcelainMotion()

  if (!created) return null

  const instructions = buildMcpInstructions()

  function requestClose() {
    const ok = window.confirm(t('tokens.mcp.closeConfirm'))
    if (ok) onClose()
  }

  return (
    // 暖墨磨砂遮罩 + 厚边白瓷弹窗：代码块完整展开，滚动交给弹窗整体。
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#1C1A17]/45 p-4 backdrop-blur-[3px] dark:bg-[#0A0908]/60">
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-snippet-title"
        initial={{ opacity: 0, y: reduced ? 0 : 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={panel}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-slab border border-[color:var(--glass-border)] bg-card text-card-foreground shadow-porcelain-float"
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border/70 bg-card px-5 py-4">
          <div>
            <h2 id="mcp-snippet-title" className="font-serif text-[20px] font-normal leading-tight tracking-display-sm text-foreground">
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
          <Alert className="border-warning/35 bg-warning-soft">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle className="text-warning">{t('tokens.mcp.warningTitle')}</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{t('tokens.mcp.warningBody', { name: created.name })}</p>
              <p
                data-testid="mcp-token-plaintext"
                className={`${codeBlock} text-sm`}
              >
                {created.token}
              </p>
              <div className="pt-1">
                <PorcelainCopyButton
                  value={created.token}
                  label={t('tokens.mcp.copyToken')}
                  copiedLabel={t('tokens.mcp.copied')}
                  failedLabel={t('tokens.mcp.copyFailed')}
                  size="sm"
                />
              </div>
            </AlertDescription>
          </Alert>

          <section className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">{t('tokens.mcp.instructionsLabel')}</h3>
            <pre
              data-testid="mcp-setup-instructions"
              className={`${codeWindow} whitespace-pre-wrap text-xs leading-relaxed`}
            >
              {instructions}
            </pre>
            <PorcelainCopyButton
              value={instructions}
              label={t('tokens.mcp.copyInstructions')}
              copiedLabel={t('tokens.mcp.copied')}
              failedLabel={t('tokens.mcp.copyFailed')}
              size="sm"
            />
          </section>

          <div className="flex justify-end">
            <Button type="button" onClick={requestClose}>
              {t('tokens.mcp.saved')}
            </Button>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
