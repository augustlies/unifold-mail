import type { AttachmentMeta } from '@unifold/shared'
import DOMPurify from 'dompurify'
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../appI18n'

export interface EmailSandboxFrameProps {
  /** 邮件 HTML 正文（未经信任，必须清洗后再渲染）。 */
  html: string
  /** 该邮件的附件列表，用于把 `cid:xxx` 内嵌图映射为流式下载地址。 */
  attachments?: AttachmentMeta[]
  /** 由 `client.attachmentDownloadUrl(id, { inline: true })` 生成的地址。 */
  attachmentUrl?: (attachment: AttachmentMeta) => string
  /** 无 HTML 正文时展示的纯文本。 */
  plainText?: string
  title?: string
}

/** 邮件正文 iframe 的沙箱能力：只允许弹窗，严禁脚本与同源访问。 */
export const SANDBOX_ATTRS = 'allow-popups allow-popups-to-escape-sandbox'

const BLOCKED_TAGS = [
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'base', 'link', 'meta',
  'svg', 'math', 'video', 'audio',
]

const PURIFY_CONFIG = {
  FORBID_TAGS: BLOCKED_TAGS,
  FORBID_ATTR: ['srcset', 'formaction', 'ping'],
  ALLOW_DATA_ATTR: true,
  ADD_ATTR: ['target', 'rel'],
}

/** 去掉 `cid:` 前缀与尖括号，得到可比较的 Content-ID。 */
export function normalizeContentId(value: string): string {
  return value.trim().replace(/^cid:/i, '').replace(/^<|>$/g, '').toLowerCase()
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function plainTextToHtml(text: string): string {
  return `<pre style="white-space:pre-wrap;word-break:break-word;font:inherit;margin:0">${escapeHtml(text)}</pre>`
}

export interface SanitizedEmail {
  /** 可直接放进 `srcDoc` 的完整 HTML 文档。 */
  html: string
}

/**
 * 清洗邮件 HTML：移除脚本/样式/表单等危险节点与 `on*` 事件属性，`cid:` 内嵌图
 * 映射为附件流式下载地址，所有链接强制新窗口打开。
 */
export function sanitizeEmailHtml(
  rawHtml: string,
  options: {
    attachments?: AttachmentMeta[]
    attachmentUrl?: (attachment: AttachmentMeta) => string
  } = {},
): SanitizedEmail {
  const { attachments = [], attachmentUrl } = options
  const byContentId = new Map<string, AttachmentMeta>()
  for (const attachment of attachments) {
    if (attachment.content_id) byContentId.set(normalizeContentId(attachment.content_id), attachment)
  }

  // 单次清洗直接拿到惰性 DOM 节点，避免「序列化再解析」引入的 mXSS 面。
  const clean = DOMPurify.sanitize(rawHtml, { ...PURIFY_CONFIG, RETURN_DOM: true })
  const doc = clean.ownerDocument ?? document

  for (const image of Array.from(doc.querySelectorAll('img'))) {
    const src = image.getAttribute('src') ?? ''
    if (/^cid:/i.test(src)) {
      const attachment = byContentId.get(normalizeContentId(src))
      const url = attachment && attachmentUrl ? attachmentUrl(attachment) : ''
      if (url) image.setAttribute('src', url)
      else image.removeAttribute('src')
    }
  }

  for (const link of Array.from(doc.querySelectorAll('a'))) {
    link.setAttribute('target', '_blank')
    link.setAttribute('rel', 'noopener noreferrer')
  }

  const body = doc.body.innerHTML
  // 正文底色用暖奶白（不是纯白），正文颜色是暖墨；链接用深赤 --accent 同色，和外壳一致。
  const defaultStyle = '<style>html,body{margin:0;max-width:100%;background:#fffdf9}body{box-sizing:border-box;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;font-size:14.5px;line-height:1.65;color:#141413;overflow-wrap:break-word}a{color:#a2533a}table,div{box-sizing:border-box;max-width:100%!important}td,th{overflow-wrap:normal}td,th{box-sizing:border-box;max-width:100%}img{box-sizing:border-box;max-width:100%!important;height:auto}pre{white-space:pre-wrap}</style>'
  const html = `<!doctype html><html><head><meta charset="utf-8">${defaultStyle}<meta name="referrer" content="no-referrer"><base target="_blank"></head><body>${body}</body></html>`
  return { html }
}

const DEFAULT_FRAME_HEIGHT = 288

/** 安全 HTML 邮件渲染器：DOMPurify 清洗 + 沙箱 iframe。 */
export function EmailSandboxFrame({
  html, attachments = [], attachmentUrl, plainText = '', title,
}: EmailSandboxFrameProps) {
  const [frameHeight, setFrameHeight] = useState(DEFAULT_FRAME_HEIGHT)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const sanitized = useMemo(
    () => sanitizeEmailHtml(html || plainTextToHtml(plainText), { attachments, attachmentUrl }),
    [html, plainText, attachments, attachmentUrl],
  )

  useEffect(() => {
    const host = containerRef.current
    if (!host || typeof document === 'undefined') return
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;pointer-events:none;padding:16px;box-sizing:border-box;'
    probe.style.width = `${host.clientWidth || 640}px`
    probe.innerHTML = sanitized.html
    document.body.appendChild(probe)
    const measured = probe.scrollHeight
    document.body.removeChild(probe)
    if (measured > 0) {
      setFrameHeight(Math.max(DEFAULT_FRAME_HEIGHT, measured + 24))
    }
  }, [sanitized.html])

  return (
    <div ref={containerRef} className="flex min-h-0 flex-col gap-2">
      <iframe
        title={title ?? t('mail.reader.bodyTitle')}
        data-testid="email-sandbox"
        sandbox={SANDBOX_ATTRS}
        referrerPolicy="no-referrer"
        srcDoc={sanitized.html}
        style={{ height: `${frameHeight}px` }}
        className="min-h-[18rem] w-full rounded-md border border-border bg-card"
      />
    </div>
  )
}
