import { UnifoldApiError, type Account, type CreateAccountRequest, type DiscoveryConfig, type ProbeResult, type UnifoldClient } from '@unifold/shared'
import { useState, type FormEvent } from 'react'

export interface AddAccountModalProps {
  client: UnifoldClient; open: boolean; onClose: () => void; onCreated?: (account: Account) => void
}

type Security = 'tls' | 'starttls' | 'none'
type ServerWire = { host: string; port?: number; security?: Security; username?: string }

interface ServerForm { host: string; port: string; security: Security; username: string }

interface WizardForm {
  displayName: string; color: string; imap: ServerForm; smtp: ServerForm
  sendImapId: boolean; receiveOnly: boolean; syncDays: number; credential: string
}

/** 与 database 的默认色标一致：供用户给每个邮箱挑一个专属颜色。 */
export const ACCOUNT_COLORS = [
  '#3B82F6', '#4F46E5', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6']

const SYNC_CHOICES: Array<[number, string]> = [[30, '最近 30 天'], [90, '最近 90 天'], [365, '最近 1 年'], [0, '全部邮件']]
const SECURITY_CHOICES: Array<[Security, string]> = [['tls', 'SSL/TLS（推荐）'], ['starttls', 'STARTTLS'], ['none', '不加密']]
const SOURCE_LABELS: Record<string, string> = { builtin: '内置服务商库', ispdb: 'Thunderbird 配置库', mx: 'DNS MX 推断' }

const input =
  'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100 disabled:text-slate-400'
const label = 'block text-xs font-medium text-slate-600'
const primary = 'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const secondary = 'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'

const blankServer = (fallbackPort: number): ServerForm => ({ host: '', port: String(fallbackPort), security: 'tls', username: '' })

function fromServerInput(server: ServerWire, fallbackPort: number, fallbackUser: string): ServerForm {
  const security: Security =
    server.security === 'starttls' || server.security === 'none' ? server.security : 'tls'
  return {
    host: server.host, security, username: server.username || fallbackUser,
    port: String(server.port && server.port > 0 ? server.port : fallbackPort),
  }
}

function toServerInput(server: ServerForm, fallbackPort: number): ServerWire {
  const port = Number(server.port) || fallbackPort
  return { host: server.host.trim(), port, security: server.security, username: server.username.trim() || undefined }
}

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.code === 'INVALID_EMAIL') return '邮箱地址格式不正确，请检查后重试。'
    if (error.code === 'DISCOVERY_FAILED') return '自动发现失败，请展开「高级设置」手动填写收发信服务器。'
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    if (error.status === 429) return '尝试次数过多，请稍后再试。'
    return error.message
  }
  return '网络异常，请确认服务已启动。'
}

interface ServerFieldsProps {
  kind: 'imap' | 'smtp'; title: string; server: ServerForm; disabled: boolean
  onChange: (next: Partial<ServerForm>) => void
}

/** 高级设置里一组共用布局的 IMAP/SMTP 字段。 */
function ServerFields({ kind, title, server, disabled, onChange }: ServerFieldsProps) {
  const name = kind.toUpperCase()
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-span-2">{title}</p>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={`${kind}-host`}>{name} 主机</label>
        <input id={`${kind}-host`} value={server.host} disabled={disabled} className={input}
          onChange={(event) => onChange({ host: event.target.value })} />
      </div>
      <div>
        <label className={label} htmlFor={`${kind}-port`}>{name} 端口</label>
        <input id={`${kind}-port`} inputMode="numeric" value={server.port} disabled={disabled}
          className={input} onChange={(event) => onChange({ port: event.target.value })} />
      </div>
      <div>
        <label className={label} htmlFor={`${kind}-security`}>{name} 加密方式</label>
        <select id={`${kind}-security`} value={server.security} disabled={disabled} className={input}
          onChange={(event) => onChange({ security: event.target.value as Security })}>
          {SECURITY_CHOICES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={label} htmlFor={`${kind}-username`}>{name} 用户名</label>
        <input id={`${kind}-username`} value={server.username} disabled={disabled}
          className={input} onChange={(event) => onChange({ username: event.target.value })} />
      </div>
    </div>
  )
}

/**
 * 三步式「智能添加邮箱」向导：自动发现 → 校对服务器与高级选项 → 测试连接并加密保存。
 * 所有网络调用都由注入的 UnifoldClient 完成，组件测试可替换为假客户端。
 */
export function AddAccountModal({ client, open, onClose, onCreated }: AddAccountModalProps) {
  const [step, setStep] = useState(1)
  const [email, setEmail] = useState('')
  const [discovery, setDiscovery] = useState<DiscoveryConfig | null>(null)
  const [busy, setBusy] = useState<'discover' | 'test' | 'save' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [probe, setProbe] = useState<ProbeResult | null>(null)
  const [form, setForm] = useState<WizardForm>({
    displayName: '', color: ACCOUNT_COLORS[0] ?? '#3B82F6', imap: blankServer(993),
    smtp: blankServer(465), sendImapId: false, receiveOnly: false, syncDays: 30, credential: '',
  })

  if (!open) return null

  const patch = (next: Partial<WizardForm>) => setForm((current) => ({ ...current, ...next }))
  function patchServer(kind: 'imap' | 'smtp', next: Partial<ServerForm>) {
    setForm((current) => {
      const server = { ...current[kind], ...next }
      return kind === 'imap' ? { ...current, imap: server } : { ...current, smtp: server }
    })
  }

  function request(): CreateAccountRequest {
    return {
      email_address: email.trim(), provider_code: discovery?.provider_code, credential: form.credential,
      imap: toServerInput(form.imap, 993),
      smtp: form.receiveOnly ? undefined : toServerInput(form.smtp, 465),
      send_imap_id: form.sendImapId, receive_only: form.receiveOnly,
    }
  }

  async function discover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy('discover')
    setError(null)
    try {
      const config = await client.autodiscover(email.trim())
      setDiscovery(config)
      setForm((current) => ({
        ...current, displayName: config.email_address, sendImapId: config.send_imap_id,
        imap: fromServerInput(config.imap, 993, config.email_address),
        smtp: fromServerInput(config.smtp, 465, config.email_address),
      }))
      setStep(2)
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setBusy(null)
    }
  }

  async function test() {
    if (!form.credential) return setError('请先填写授权码或应用专用密码。')
    setBusy('test')
    setError(null)
    setProbe(null)
    try {
      setProbe(await client.testConnection(request()))
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    setBusy('save')
    setError(null)
    try {
      const account = await client.createAccount({
        ...request(), display_name: form.displayName.trim() || email.trim(),
        color: form.color, sync_days: form.syncDays,
      })
      onCreated?.(account)
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setBusy(null)
    }
  }

  const goBack = () => { setError(null); setProbe(null); setStep(step === 3 ? 2 : 1) }
  const smtpText = form.receiveOnly ? '未启用（只收不发）' : `${form.smtp.host}:${form.smtp.port}`

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="add-account-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl">
        <header className="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 id="add-account-title" className="text-lg font-semibold text-slate-900">添加邮箱</h2>
            <ol className="mt-2 flex flex-wrap items-center gap-2 text-xs" aria-label="向导步骤">
              {['输入邮箱', '确认服务器', '测试并保存'].map((text, index) => (
                <li key={text} className={index + 1 === step
                  ? 'rounded-full bg-indigo-600 px-2.5 py-1 font-medium text-white'
                  : 'rounded-full bg-slate-100 px-2.5 py-1 text-slate-500'}>{index + 1}. {text}</li>
              ))}
            </ol>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose}
            className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 transition hover:bg-slate-100 hover:text-slate-600">×</button>
        </header>

        <div className="space-y-4 px-5 py-5">
          {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

          {step === 1 ? (
            <form onSubmit={discover} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="account-email">邮箱地址</label>
                <input id="account-email" type="email" required autoFocus value={email} className={input}
                  placeholder="you@163.com、you@qq.com 或 you@school.example.edu.cn"
                  onChange={(event) => setEmail(event.target.value)} />
                <p className="mt-2 text-xs text-slate-500">
                  输入完整邮箱地址，系统会自动识别服务商与收发信服务器，学校和企业邮箱同样适用。
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" className={secondary} onClick={onClose}>取消</button>
                <button type="submit" className={primary} disabled={busy === 'discover'}>
                  {busy === 'discover' ? '正在自动发现…' : '下一步'}
                </button>
              </div>
            </form>
          ) : null}

          {step === 2 && discovery ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
                <p className="text-sm font-semibold text-slate-900">{discovery.email_address}</p>
                <p className="mt-1 text-xs text-slate-500">
                  识别方式：{SOURCE_LABELS[discovery.source] ?? discovery.source}
                  {discovery.send_imap_id ? ' · 登录时自动发送 IMAP ID（网易邮箱必需）' : ''}
                </p>
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <div className="rounded-lg bg-white/80 px-3 py-2">
                    <dt className="text-xs text-slate-500">收信 IMAP</dt>
                    <dd className="mt-0.5 font-mono text-slate-800">{form.imap.host}:{form.imap.port}</dd>
                  </div>
                  <div className="rounded-lg bg-white/80 px-3 py-2">
                    <dt className="text-xs text-slate-500">发信 SMTP</dt>
                    <dd className="mt-0.5 font-mono text-slate-800">{smtpText}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-sm font-semibold text-amber-900">{discovery.guide.title_zh || '如何获取授权码'}</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-amber-800">
                  {discovery.guide.steps_zh.map((item) => <li key={item}>{item}</li>)}
                </ol>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={label} htmlFor="account-name">显示名称</label>
                  <input id="account-name" value={form.displayName} className={input}
                    onChange={(event) => patch({ displayName: event.target.value })} />
                </div>
                <div className="sm:col-span-2">
                  <span className={label}>颜色标签</span>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {ACCOUNT_COLORS.map((color) => (
                      <button key={color} type="button" aria-label={`颜色 ${color}`} aria-pressed={form.color === color}
                        onClick={() => patch({ color })} style={{ backgroundColor: color }}
                        className={form.color === color
                          ? 'h-7 w-7 rounded-full ring-2 ring-slate-900 ring-offset-2'
                          : 'h-7 w-7 rounded-full opacity-80'} />
                    ))}
                  </div>
                </div>
                <div>
                  <label className={label} htmlFor="account-sync-days">首次同步天数</label>
                  <select id="account-sync-days" value={form.syncDays} className={input}
                    onChange={(event) => patch({ syncDays: Number(event.target.value) })}>
                    {SYNC_CHOICES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2 sm:mt-5">
                  <input type="checkbox" checked={form.receiveOnly} className="mt-0.5 h-4 w-4"
                    onChange={(event) => patch({ receiveOnly: event.target.checked })} />
                  <span>
                    <span className="block text-sm font-medium text-slate-800">只收不发（Receive Only）</span>
                    <span className="mt-0.5 block text-xs text-slate-500">不配置发信服务器，仅同步收件。</span>
                  </span>
                </label>
              </div>

              <details className="rounded-xl border border-slate-200 bg-slate-50/60">
                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">高级设置</summary>
                <div className="space-y-4 border-t border-slate-200 px-4 py-4">
                  <ServerFields kind="imap" title="收信 IMAP" server={form.imap} disabled={false}
                    onChange={(next) => patchServer('imap', next)} />
                  <ServerFields kind="smtp" title="发信 SMTP" server={form.smtp} disabled={form.receiveOnly}
                    onChange={(next) => patchServer('smtp', next)} />
                </div>
              </details>

              <div className="flex justify-between gap-2">
                <button type="button" className={secondary} onClick={goBack}>上一步</button>
                <button type="button" className={primary} disabled={!form.imap.host.trim()}
                  onClick={() => { setError(null); setStep(3) }}>下一步</button>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="account-credential">
                  授权码 / 应用专用密码
                </label>
                <input id="account-credential" type="password" autoComplete="new-password"
                  value={form.credential} className={input} placeholder="不是邮箱登录密码"
                  onChange={(event) => { setProbe(null); patch({ credential: event.target.value }) }} />
                <p className="mt-2 text-xs text-slate-500">
                  授权码仅用于建立连接，并会以信封加密方式保存，服务端不会回传明文。
                </p>
              </div>

              {probe ? (
                <div role="status" className={probe.ok
                  ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800'
                  : 'rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700'}>
                  <p className="font-medium">{probe.ok ? '连接成功，可以保存了。' : '连接失败'}</p>
                  <p className="mt-1 text-xs">
                    收信 {probe.imap_ok ? '正常' : '失败'} · 发信{' '}
                    {probe.smtp_ok === null || probe.smtp_ok === undefined ? '未测试' : probe.smtp_ok ? '正常' : '失败'}
                    {probe.send_imap_id ? ' · 已发送 IMAP ID' : ''}
                  </p>
                  {probe.diagnosis ? <p className="mt-1 text-xs">{probe.diagnosis.message_zh}</p>
                    : probe.detail ? <p className="mt-1 text-xs">{probe.detail}</p> : null}
                </div>
              ) : null}

              <div className="flex flex-wrap justify-between gap-2">
                <button type="button" className={secondary} onClick={goBack}>上一步</button>
                <div className="flex gap-2">
                  <button type="button" className={secondary} disabled={busy !== null || !form.credential}
                    onClick={() => void test()}>{busy === 'test' ? '正在测试…' : '测试连接'}</button>
                  <button type="button" className={primary} disabled={busy !== null || !probe?.ok}
                    onClick={() => void save()}>{busy === 'save' ? '正在加密保存…' : '保存并加密'}</button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
