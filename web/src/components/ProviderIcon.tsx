import { cn } from '@/lib/utils'

/** 邮箱服务商标识；`null` 表示未知域名，回退首字母头像。 */
export type MailProvider = 'gmail' | 'qq' | '163' | '126' | 'yeah' | 'edu'

/** 图标外框尺寸（px）；图形分别是 16 / 18 / 20（TOKENS.md「邮箱服务商小图标」）。 */
export type ProviderIconSize = 24 | 28 | 32

// 用 Map 而非普通对象：`constructor`、`__proto__` 等域名不会读到原型链上的继承属性。
const PROVIDER_BY_DOMAIN: ReadonlyMap<string, MailProvider> = new Map([
  ['gmail.com', 'gmail'],
  ['googlemail.com', 'gmail'],
  ['qq.com', 'qq'],
  ['vip.qq.com', 'qq'],
  ['foxmail.com', 'qq'],
  ['163.com', '163'],
  ['vip.163.com', '163'],
  ['126.com', '126'],
  ['yeah.net', 'yeah'],
])

const PROVIDER_NAMES: Record<MailProvider, string> = {
  gmail: 'Gmail',
  qq: 'QQ 邮箱',
  '163': '163 邮箱',
  '126': '126 邮箱',
  yeah: 'yeah.net 邮箱',
  edu: '校园邮箱',
}

const GLYPH_SIZE: Record<ProviderIconSize, number> = { 24: 16, 28: 18, 32: 20 }

/** 按邮箱地址的域名（不区分大小写）判定服务商；未知域名回 `null`。 */
export function providerForEmail(email: string): MailProvider | null {
  const at = email.lastIndexOf('@')
  if (at < 0) return null
  const domain = email.slice(at + 1).trim().toLowerCase()
  if (!domain) return null
  const known = PROVIDER_BY_DOMAIN.get(domain)
  if (known) return known
  if (domain.endsWith('.edu.cn') || domain.endsWith('.edu')) return 'edu'
  return null
}

/** 首字母头像用的字：取地址首字符，大写。 */
function initialOf(email: string): string {
  const local = email.split('@')[0] ?? ''
  const first = Array.from(local.trim())[0] ?? '?'
  return first.toUpperCase()
}

function domainOf(email: string): string {
  const at = email.lastIndexOf('@')
  return at < 0 ? email.trim() : email.slice(at + 1).trim()
}

// 以下图形照搬 docs/design/web/html/web_kit.py 的 provider_logo()：自己画的简化标识，内联 SVG。
function GmailGlyph() {
  return (
    <>
      <path d="M4 8.3v9.2a1 1 0 0 0 1 1h2.6v-8.1z" fill="#4285F4" />
      <path d="M16.4 10.4v8.1H19a1 1 0 0 0 1-1V8.3z" fill="#34A853" />
      <path d="M7.6 10.4 12 13.7l4.4-3.3V7.5L12 10.8 7.6 7.5z" fill="#EA4335" />
      <path d="M4 8.3c0-1.5 1.7-2.3 2.9-1.4l.7.6v2.9z" fill="#C5221F" />
      <path d="m16.4 7.5.7-.6c1.2-.9 2.9-.1 2.9 1.4l-3.6 2.1z" fill="#FBBC04" />
    </>
  )
}

function QQGlyph() {
  return (
    <>
      <ellipse cx="12" cy="12.6" rx="6" ry="7.6" fill="#1A1816" />
      <ellipse cx="12" cy="15" rx="3.9" ry="4.9" fill="#FFFFFF" />
      <path d="M7.4 12.6c3 1.4 6.2 1.4 9.2 0l-.5 1.8c-2.7 1.1-5.5 1.1-8.2 0z" fill="#E8382F" />
      <circle cx="10.3" cy="9.3" r="1.15" fill="#FFFFFF" />
      <circle cx="13.7" cy="9.3" r="1.15" fill="#FFFFFF" />
      <circle cx="10.5" cy="9.4" r=".55" fill="#1A1816" />
      <circle cx="13.5" cy="9.4" r=".55" fill="#1A1816" />
      <ellipse cx="12" cy="11.3" rx="1.5" ry=".85" fill="#F5B000" />
      <ellipse cx="9.2" cy="20.4" rx="2.2" ry=".95" fill="#F5B000" />
      <ellipse cx="14.8" cy="20.4" rx="2.2" ry=".95" fill="#F5B000" />
    </>
  )
}

function NeteaseGlyph({ label }: { label: string }) {
  return (
    <>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.6" fill="#D7282F" />
      <text
        x="12"
        y="14.75"
        textAnchor="middle"
        fontFamily="Geist, Arial, sans-serif"
        fontSize={label.length <= 3 ? 7.6 : 6}
        fontWeight="700"
        fill="#FFFFFF"
        letterSpacing=".2"
      >
        {label}
      </text>
    </>
  )
}

function EduGlyph() {
  return (
    <>
      <path d="M12 2.8 19.2 5.4v5.8c0 4.7-3.1 8-7.2 9.8-4.1-1.8-7.2-5.1-7.2-9.8V5.4z" fill="#5B7757" />
      <path d="M12 7.6 17 9.9l-5 2.3-5-2.3z" fill="#FFFCF8" />
      <path
        d="M9.2 11.2v2.6c1.8 1.1 3.8 1.1 5.6 0v-2.6"
        fill="none"
        stroke="#FFFCF8"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path d="M16.4 10.2v3.4" stroke="#E7AE62" strokeWidth="1" strokeLinecap="round" />
    </>
  )
}

function ProviderGlyph({ provider }: { provider: MailProvider }) {
  switch (provider) {
    case 'gmail':
      return <GmailGlyph />
    case 'qq':
      return <QQGlyph />
    case '163':
      return <NeteaseGlyph label="163" />
    case '126':
      return <NeteaseGlyph label="126" />
    case 'yeah':
      return <NeteaseGlyph label="yeah" />
    case 'edu':
      return <EduGlyph />
  }
}

export interface ProviderIconProps {
  /** 邮箱地址，按域名挂图标。 */
  email: string
  /** 外框尺寸：24（图形 16）/ 28（18）/ 32（20）。 */
  size?: ProviderIconSize
  className?: string
}

/**
 * 自己的邮箱的服务商小图标：`--logo-tile` 白瓷圆底 + 1px `--border` 暖石细描边，
 * 顶部柔和釉光、底沿一道暖灰瓷厚（inset 阴影，不叠第二层边框）；
 * 未知域名回退首字母圆形头像（带 `data-avatar="initial"`，皮肤可单独换它的圆底令牌）。只用于「我的邮箱」，发件人头像仍用字母头像。
 */
export function ProviderIcon({ email, size = 28, className }: ProviderIconProps) {
  const provider = providerForEmail(email)
  const glyph = GLYPH_SIZE[size]
  const title = provider ? PROVIDER_NAMES[provider] : domainOf(email)

  return (
    <span
      title={title}
      data-avatar={provider ? undefined : 'initial'}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-logo-tile ring-1 ring-inset ring-border',
        'shadow-[inset_0_1px_0_0_var(--porcelain-highlight),inset_0_-1px_0_0_var(--porcelain-bevel)]',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {provider ? (
        <svg width={glyph} height={glyph} viewBox="0 0 24 24" aria-hidden="true" className="block">
          <ProviderGlyph provider={provider} />
        </svg>
      ) : (
        <span
          aria-hidden="true"
          className="font-bold leading-none text-foreground"
          style={{ fontSize: Math.round(glyph * 0.72) }}
        >
          {initialOf(email)}
        </span>
      )}
    </span>
  )
}
