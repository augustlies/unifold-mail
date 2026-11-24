import type { Account, AgentPermissionLevel, CreateAgentTokenInput } from '@unifold/shared'
import { X } from 'lucide-react'
import { motion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { t } from '../appI18n'
import { usePorcelainMotion } from '../lib/motion'
import {
  DEFAULT_DAILY_SEND_LIMIT, SendApprovalFields, parseDailySendLimit, type SendApprovalValue,
} from './SendApprovalFields'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'

/** 三档权限的标题与说明 key：让用户在签发前就知道这把钥匙能做什么。 */
export const PERMISSION_CHOICES: Array<[AgentPermissionLevel, string, string]> = [
  ['read', 'tokens.permission.read', 'tokens.create.readHint'],
  ['organize', 'tokens.permission.organize', 'tokens.create.organizeHint'],
  ['send', 'tokens.permission.send', 'tokens.create.sendHint'],
]

/** 过期时间预设：0 表示永不过期，其余为天数；标签存词典 key。 */
export const EXPIRY_CHOICES: Array<[number, string]> = [
  [7, 'tokens.create.expiry7'],
  [30, 'tokens.create.expiry30'],
  [90, 'tokens.create.expiry90'],
  [0, 'tokens.create.expiryNever'],
]

const DAY_MS = 24 * 60 * 60 * 1000

/** 邮箱范围两选一：true 为「全部邮箱」(["*"])，false 为指定邮箱多选。 */
const SCOPE_CHOICES: Array<[boolean, string, string]> = [
  [true, 'tokens.create.scopeAll', 'tokens.create.scopeAllHint'],
  [false, 'tokens.create.scopeSelected', 'tokens.create.scopeSelectedHint'],
]

function FieldError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="mt-1 text-xs text-destructive">
      {message}
    </p>
  )
}

/** 原生下拉的内凹白瓷槽：与 ui/input 同一套槽边、内凹釉影与青花焦点环。 */
const selectSlot =
  'flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm text-foreground transition-colors [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.07)] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** 带标题与说明的白瓷可选片，权限档位与邮箱范围共用；选中后抬升为凸起瓷面。 */
function ChoiceCard(props: { name: string; title: string; hint: string; checked: boolean; onPick: () => void }) {
  const tone = props.checked
    ? 'border-primary/40 bg-porcelain-raised shadow-porcelain-btn'
    : 'border-porcelain-rim/70 bg-muted/35 hover:bg-muted/60'
  return (
    <label
      className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition-[background-color,border-color,box-shadow] duration-100 ease-out motion-reduce:transition-none ${tone}`}
    >
      <input type="radio" name={props.name} checked={props.checked} className="mt-0.5 h-4 w-4 accent-primary" onChange={props.onPick} />
      <span>
        <span className="block text-sm font-medium text-foreground">{props.title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{props.hint}</span>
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
  const { panel, reduced } = usePorcelainMotion()

  if (!open) return null

  function toggleAccount(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  function validate(): FormErrors {
    const next: FormErrors = {}
    if (!name.trim()) next.name = t('tokens.create.errorName')
    if (!permission) next.permission = t('tokens.create.errorPermission')
    if (!allAccounts && selected.length === 0) next.accounts = t('tokens.create.errorAccounts')
    // 只认预设值：空串、负数等非预设值（含任何过去时间）一律拒绝。
    if (!EXPIRY_CHOICES.some(([days]) => String(days) === expiryDays)) {
      next.expiry = t('tokens.create.errorExpiry')
    }
    // 免确认直发必须给出 > 0 的每日上限，否则等于关掉超额拦截。
    if (permission === 'send' && !approval.requireApproval && parseDailySendLimit(approval.dailyLimit) === null) {
      next.dailyLimit = t('tokens.create.errorDailyLimit')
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
    // 暖墨磨砂遮罩：模糊只落在这层浮层容器上，与 ui/dialog 同一套釉边语言。
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#1C1A17]/45 p-4 backdrop-blur-[3px] dark:bg-[#0A0908]/60">
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-token-title"
        initial={{ opacity: 0, y: reduced ? 0 : 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={panel}
        className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-slab border border-[color:var(--glass-border)] bg-card text-card-foreground shadow-porcelain-float"
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border/70 bg-card px-5 py-4">
          <div>
            <h2 id="create-token-title" className="font-serif text-[20px] font-normal leading-tight tracking-display-sm text-foreground">
              {t('tokens.create.title')}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('tokens.create.subtitle')}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('tokens.create.close')}
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </header>

        <form className="space-y-5 px-5 py-5" onSubmit={submit} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="token-name">{t('tokens.create.name')}</Label>
            <Input
              id="token-name"
              value={name}
              placeholder={t('tokens.create.namePlaceholder')}
              onChange={(event) => setName(event.target.value)}
            />
            <FieldError message={errors.name} />
          </div>

          <fieldset>
            <legend className="text-sm font-medium text-foreground">{t('tokens.create.permission')}</legend>
            <div className="mt-1.5 space-y-2">
              {PERMISSION_CHOICES.map(([value, titleKey, hintKey]) => (
                <ChoiceCard key={value} name="permission_level" title={t(titleKey)} hint={t(hintKey)}
                  checked={permission === value} onPick={() => setPermission(value)} />
              ))}
            </div>
            <FieldError message={errors.permission} />
          </fieldset>

          <fieldset>
            <legend className="text-sm font-medium text-foreground">{t('tokens.create.scope')}</legend>
            <div className="mt-1.5 space-y-2">
              {SCOPE_CHOICES.map(([value, titleKey, hintKey]) => (
                <ChoiceCard key={titleKey} name="account_scope" title={t(titleKey)} hint={t(hintKey)}
                  checked={allAccounts === value} onPick={() => setAllAccounts(value)} />
              ))}
            </div>
            {!allAccounts ? (
              accounts.length > 0 ? (
                <ul className="mt-2 space-y-1 rounded-md border border-porcelain-rim/70 bg-muted/35 px-3 py-2">
                  {accounts.map((account) => (
                    <li key={account.id}>
                      <label className="flex items-center gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          value={account.id}
                          checked={selected.includes(account.id)}
                          className="h-4 w-4 accent-primary"
                          onChange={() => toggleAccount(account.id)}
                        />
                        <span className="truncate">{account.email_address}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">{t('tokens.create.noAccounts')}</p>
              )
            ) : null}
            <FieldError message={errors.accounts} />
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="token-expiry">{t('tokens.create.expiry')}</Label>
            <select
              id="token-expiry"
              value={expiryDays}
              className={selectSlot}
              onChange={(event) => setExpiryDays(event.target.value)}
            >
              {EXPIRY_CHOICES.map(([days, labelKey]) => (
                <option key={days} value={days}>{t(labelKey)}</option>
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
            <Alert variant="destructive" role="alert">
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              {t('tokens.create.cancel')}
            </Button>
            {/* 表单唯一确认动作：深钴蓝釉主按钮。 */}
            <Button type="submit" disabled={submitting}>
              {submitting ? t('tokens.create.submitting') : t('tokens.create.submit')}
            </Button>
          </div>
        </form>
      </motion.div>
    </div>
  )
}
