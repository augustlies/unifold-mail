import type { Account, AgentPermissionLevel, CreateAgentTokenInput } from '@unifold/shared'
import { useState, type FormEvent } from 'react'
import { input, label, primary, secondary } from './AddAccountModalServerFields'
import {
  DEFAULT_DAILY_SEND_LIMIT, SendApprovalFields, parseDailySendLimit, type SendApprovalValue,
} from './SendApprovalFields'

/** 三档权限的说明文案：让用户在签发前就知道这把钥匙能做什么。 */
export const PERMISSION_CHOICES: Array<[AgentPermissionLevel, string, string]> = [
  ['read', '只读', '只能读取邮件与搜索，不能改动任何邮件。'],
  ['organize', '允许整理', '可读取，并可归档、移动、标记已读，不能发信。'],
  ['send', '允许发信', '可读取、整理，并可代你发信（发信确认策略见下方）。'],
]

/** 过期时间预设：0 表示永不过期，其余为天数。 */
export const EXPIRY_CHOICES: Array<[number, string]> = [
  [7, '7 天后过期'],
  [30, '30 天后过期'],
  [90, '90 天后过期'],
  [0, '永不过期'],
]

const DAY_MS = 24 * 60 * 60 * 1000

/** 邮箱范围两选一：true 为「全部邮箱」(["*"])，false 为指定邮箱多选。 */
const SCOPE_CHOICES: Array<[boolean, string, string]> = [
  [true, '全部邮箱', '包括以后新添加的邮箱（allowed_account_ids 为 ["*"]）。'],
  [false, '指定邮箱', '只允许访问下面勾选的邮箱。'],
]

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs text-red-600">
      {message}
    </p>
  )
}

/** 带标题与说明的单选卡片，权限档位与邮箱范围共用。 */
function ChoiceCard(props: { name: string; title: string; hint: string; checked: boolean; onPick: () => void }) {
  const tone = props.checked ? 'border-indigo-300 bg-indigo-50/60' : 'border-slate-200'
  return (
    <label className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${tone}`}>
      <input type="radio" name={props.name} checked={props.checked} className="mt-0.5 h-4 w-4" onChange={props.onPick} />
      <span>
        <span className="block text-sm font-medium text-slate-800">{props.title}</span>
        <span className="mt-0.5 block text-xs text-slate-500">{props.hint}</span>
      </span>
    </label>
  )
}

export interface CreateTokenModalProps {
  open: boolean
  /** 当前用户的邮箱，用于「指定邮箱」多选；加载失败时只保留「全部邮箱」。 */
  accounts: Account[]
  onClose: () => void
  /** 提交中（父组件正在调 createAgentToken），期间禁用按钮防重复提交。 */
  submitting?: boolean
  /** 提交失败的后端错误文案；保留已填内容，由用户改后重试。 */
  submitError?: string | null
  /** 校验通过后回调完整请求体，由父组件调用 createAgentToken。 */
  onSubmit: (values: CreateAgentTokenInput) => void
}

interface FormErrors {
  name?: string
  permission?: string
  accounts?: string
  expiry?: string
  dailyLimit?: string
}

/**
 * 「创建 AI 钥匙」表单弹窗：名称、三档权限、邮箱范围、过期时间与发信确认策略。
 * 校验通过后把请求体交给 onSubmit，由父组件调 createAgentToken 并接收一次性明文。
 */
export function CreateTokenModal({
  open, accounts, onClose, submitting = false, submitError, onSubmit,
}: CreateTokenModalProps) {
  const [name, setName] = useState('')
  const [permission, setPermission] = useState<AgentPermissionLevel | null>(null)
  const [allAccounts, setAllAccounts] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  const [expiryDays, setExpiryDays] = useState('30')
  const [approval, setApproval] = useState<SendApprovalValue>({
    requireApproval: true,
    dailyLimit: String(DEFAULT_DAILY_SEND_LIMIT),
  })
  const [errors, setErrors] = useState<FormErrors>({})

  if (!open) return null

  function toggleAccount(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  function validate(): FormErrors {
    const next: FormErrors = {}
    if (!name.trim()) next.name = '请填写令牌名称，便于日后辨认。'
    if (!permission) next.permission = '请选择一档权限。'
    if (!allAccounts && selected.length === 0) next.accounts = '请至少勾选一个邮箱，或改为「全部邮箱」。'
    // 只认预设值：空串、负数等非预设值（含任何过去时间）一律拒绝。
    if (!EXPIRY_CHOICES.some(([days]) => String(days) === expiryDays)) {
      next.expiry = '请选择有效的过期时间。'
    }
    // 免确认直发必须给出 > 0 的每日上限，否则等于关掉超额拦截。
    if (permission === 'send' && !approval.requireApproval && parseDailySendLimit(approval.dailyLimit) === null) {
      next.dailyLimit = '每日上限必须是大于 0 的整数。'
    }
    return next
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length > 0 || !permission) return
    const days = Number(expiryDays)
    const limit = parseDailySendLimit(approval.dailyLimit)
    onSubmit({
      name: name.trim(),
      permission_level: permission,
      allowed_account_ids: allAccounts ? ['*'] : selected,
      require_send_approval: approval.requireApproval,
      // 人工确认档位不需要上限，交给后端默认值。
      daily_send_limit: !approval.requireApproval && limit !== null ? limit : undefined,
      expires_at: days > 0 ? Date.now() + days * DAY_MS : 0,
    })
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-token-title"
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-xl"
      >
        <header className="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 id="create-token-title" className="text-lg font-semibold text-slate-900">
              创建 AI 钥匙
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              钥匙（gy_pat_）只在创建成功时显示一次，请按最小权限签发。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-lg leading-none text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            ×
          </button>
        </header>

        <form className="space-y-5 px-5 py-5" onSubmit={submit} noValidate>
          <div>
            <label className={label} htmlFor="token-name">令牌名称</label>
            <input
              id="token-name"
              value={name}
              className={input}
              placeholder="例如：收件箱摘要助手"
              onChange={(event) => setName(event.target.value)}
            />
            <FieldError message={errors.name} />
          </div>

          <fieldset>
            <legend className={label}>权限档位</legend>
            <div className="mt-1.5 space-y-2">
              {PERMISSION_CHOICES.map(([value, title, hint]) => (
                <ChoiceCard key={value} name="permission_level" title={title} hint={hint}
                  checked={permission === value} onPick={() => setPermission(value)} />
              ))}
            </div>
            <FieldError message={errors.permission} />
          </fieldset>

          <fieldset>
            <legend className={label}>允许访问的邮箱</legend>
            <div className="mt-1.5 space-y-2">
              {SCOPE_CHOICES.map(([value, title, hint]) => (
                <ChoiceCard key={title} name="account_scope" title={title} hint={hint}
                  checked={allAccounts === value} onPick={() => setAllAccounts(value)} />
              ))}
            </div>
            {!allAccounts ? (
              accounts.length > 0 ? (
                <ul className="mt-2 space-y-1 rounded-lg border border-slate-200 px-3 py-2">
                  {accounts.map((account) => (
                    <li key={account.id}>
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          value={account.id}
                          checked={selected.includes(account.id)}
                          className="h-4 w-4"
                          onChange={() => toggleAccount(account.id)}
                        />
                        <span className="truncate">{account.email_address}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-slate-500">还没有邮箱账号，只能先选「全部邮箱」。</p>
              )
            ) : null}
            <FieldError message={errors.accounts} />
          </fieldset>

          <div>
            <label className={label} htmlFor="token-expiry">过期时间</label>
            <select
              id="token-expiry"
              value={expiryDays}
              className={input}
              onChange={(event) => setExpiryDays(event.target.value)}
            >
              {EXPIRY_CHOICES.map(([days, text]) => (
                <option key={days} value={days}>{text}</option>
              ))}
            </select>
            <FieldError message={errors.expiry} />
          </div>

          <SendApprovalFields
            value={approval}
            editable={permission === 'send'}
            onChange={setApproval}
            error={errors.dailyLimit}
          />

          {submitError ? (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {submitError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button type="button" className={secondary} onClick={onClose} disabled={submitting}>取消</button>
            <button type="submit" className={primary} disabled={submitting}>
              {submitting ? '正在创建…' : '创建'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
