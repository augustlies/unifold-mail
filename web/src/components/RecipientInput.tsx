import { useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { t } from '../appI18n'

export interface RecipientInputProps {
  /** 已确认的收件人邮箱列表（受控）。 */
  value: string[]
  /** 标签增删时回调新的完整列表（受控）。 */
  onChange: (next: string[]) => void
  /** 字段名，如「收件人」「抄送」「密送」。 */
  label: string
  /** 输入框占位提示。 */
  placeholder?: string
  /** 外部校验失败（如发送时收件人为空）时把整个字段标红。 */
  invalid?: boolean
  /** 外部校验失败的原因文案。 */
  errorMessage?: string
  /** 禁用整个输入（如发送中）。 */
  disabled?: boolean
  /** 供外部 label 关联的输入框 id。 */
  id?: string
}

/** 基础邮箱格式校验：本地部分@域名，域名至少含一个点且顶级域不少于 2 个字母。 */
export function isValidEmail(raw: string): boolean {
  const value = raw.trim()
  if (!value || /\s/.test(value)) return false
  return /^[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}$/.test(value)
}

/** 把一段自由文本按逗号、分号、空白与换行拆成候选邮箱（粘贴多个地址时使用）。 */
export function splitRecipientText(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

/** 去重比较用的归一化形式：忽略大小写与首尾空白。 */
function normalize(email: string): string {
  return email.trim().toLowerCase()
}

const chipClass =
  'inline-flex max-w-full items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200'

/**
 * 收件人（To/Cc/Bcc）复用的多邮箱胶囊标签输入：
 * 回车 / 逗号 / 失焦生成标签，Backspace 删除最后一个标签，点击 × 删除指定标签；
 * 非法邮箱标红且不进入 value，重复邮箱自动去重并提示。组件本身不发任何请求。
 */
export function RecipientInput({
  value,
  onChange,
  label,
  placeholder,
  invalid = false,
  errorMessage,
  disabled = false,
  id,
}: RecipientInputProps) {
  const autoId = useId()
  const inputId = id ?? `recipient-${autoId}`
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [rejected, setRejected] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  const known = new Set(value.map(normalize))

  /** 把输入框内容（可能含多个地址）转成标签；非法项标红，重复项去重提示。 */
  function commit(raw: string) {
    const candidates = splitRecipientText(raw)
    if (candidates.length === 0) return
    const next = [...value]
    const seen = new Set(known)
    const bad: string[] = []
    let duplicated = 0
    for (const candidate of candidates) {
      if (!isValidEmail(candidate)) {
        bad.push(candidate)
        continue
      }
      const key = normalize(candidate)
      if (seen.has(key)) {
        duplicated += 1
        continue
      }
      seen.add(key)
      next.push(candidate)
    }
    setDraft('')
    setRejected(bad)
    setNotice(duplicated > 0 ? t('mail.recipient.duplicatesIgnored', { count: duplicated }) : null)
    if (next.length !== value.length) onChange(next)
  }

  function removeAt(index: number) {
    onChange(value.filter((_, position) => position !== index))
    setNotice(null)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault()
      commit(draft)
      return
    }
    if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      event.preventDefault()
      removeAt(value.length - 1)
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData('text')
    if (!/[,;\s]/.test(text.trim())) return
    event.preventDefault()
    commit(`${draft}${text}`)
  }

  const fieldInvalid = invalid || rejected.length > 0
  const describedBy = fieldInvalid ? `${inputId}-error` : undefined

  return (
    <div className="text-xs">
      <label htmlFor={inputId} className="block font-medium text-slate-600">
        {label}
      </label>
      <div
        data-testid={`recipient-field-${label}`}
        onClick={() => inputRef.current?.focus()}
        className={`mt-1 flex flex-wrap items-center gap-1 rounded-lg border bg-white px-2 py-1.5 shadow-sm transition focus-within:ring-2 focus-within:ring-indigo-500/20 ${
          fieldInvalid ? 'border-red-400' : 'border-slate-300 focus-within:border-indigo-500'
        } ${disabled ? 'bg-slate-100' : ''}`}
      >
        {value.map((email, index) => (
          <span key={`${email}-${index}`} data-testid="recipient-chip" className={chipClass}>
            <span className="truncate">{email}</span>
            <button
              type="button"
              aria-label={t('mail.recipient.remove', { email })}
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation()
                removeAt(index)
              }}
              className="shrink-0 rounded-full px-0.5 leading-none text-indigo-500 transition hover:text-indigo-800 disabled:opacity-50"
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          inputMode="email"
          autoComplete="off"
          value={draft}
          disabled={disabled}
          placeholder={value.length === 0 ? placeholder : ''}
          aria-invalid={fieldInvalid}
          aria-describedby={describedBy}
          onChange={(event) => {
            setDraft(event.target.value)
            setRejected([])
            setNotice(null)
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => commit(draft)}
          onPaste={handlePaste}
          className="min-w-[8rem] flex-1 border-0 bg-transparent px-1 py-0.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:cursor-not-allowed"
        />
      </div>

      {rejected.length > 0 ? (
        <p id={`${inputId}-error`} role="alert" className="mt-1 text-red-600">
          {t('mail.recipient.invalid', { emails: rejected.join('、') })}
        </p>
      ) : invalid && errorMessage ? (
        <p id={`${inputId}-error`} role="alert" className="mt-1 text-red-600">
          {errorMessage}
        </p>
      ) : null}

      {notice ? (
        <p role="status" className="mt-1 text-amber-600">
          {notice}
        </p>
      ) : null}
    </div>
  )
}
