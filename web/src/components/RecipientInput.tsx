import type { ContactSuggestion } from '@unifold/shared'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { t } from '../appI18n'
import { joinDisplayList } from '../lib/listText'
import { cn } from '../lib/utils'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { Label } from './ui/label'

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
  /** 可选：按输入内容拉联系人建议（如 `client.suggestContacts`）；不传时不显示建议下拉。 */
  suggest?: (q: string) => Promise<ContactSuggestion[]>
}

const SUGGEST_DEBOUNCE_MS = 200 // 输入停顿多久后才拉建议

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

/** 收件人片：shadcn `Badge`（secondary 暖釉底），圆润小瓷片 + 顶部釉光瓷边（`shadow-porcelain-btn`），
 * 地址用等宽字体（DESIGN.md：邮箱地址用 font-mono）。 */
const chipClass = 'max-w-full gap-1 rounded-full border-input/60 bg-muted px-2 py-0.5 font-mono text-xs font-normal shadow-porcelain-btn hover:bg-porcelain-raised'

/**
 * 收件人（To/Cc/Bcc）复用的多邮箱胶囊标签输入：
 * 回车 / 逗号 / 失焦生成标签，Backspace 删除最后一个标签，点击 × 删除指定标签；
 * 非法邮箱标红且不进入 value，重复邮箱自动去重并提示。组件本身不发请求，建议经可选的 `suggest` 拉取
 *（聚焦空输入框时拉最近联系人，输入后按关键词拉）。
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
  suggest,
}: RecipientInputProps) {
  const autoId = useId()
  const inputId = id ?? `recipient-${autoId}`
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [rejected, setRejected] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [options, setOptions] = useState<ContactSuggestion[]>([])
  const [active, setActive] = useState(-1)

  const known = new Set(value.map(normalize))
  const listId = `${inputId}-suggestions`
  const open = options.length > 0

  // 输入 ≥1 字符后防抖拉建议；输入变了就丢弃旧请求的结果。suggest 放 ref，父组件每次渲染传新函数也不重拉。
  const suggestRef = useRef(suggest)
  suggestRef.current = suggest
  // 每次输入变化、聚焦、失焦都换一个序号，聚焦时发出的「最近联系人」请求回来晚了就丢弃。
  const requestSeq = useRef(0)
  useEffect(() => {
    requestSeq.current += 1
    const query = draft.trim()
    const fetchSuggestions = suggestRef.current
    if (!fetchSuggestions || query.length === 0 || disabled) {
      setOptions([])
      return setActive(-1)
    }
    let stale = false
    const timer = setTimeout(() => {
      fetchSuggestions(query)
        .then((list) => {
          if (stale) return
          setOptions(list.filter((item) => !known.has(normalize(item.address))))
          setActive(-1)
        })
        .catch(() => !stale && setOptions([]))
    }, SUGGEST_DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- known 由 value 派生，value 变化时 draft 已清空
  }, [draft, disabled, Boolean(suggest)])

  /** 聚焦空输入框：立即拉一次最近联系人（`suggest('')`），已填的地址不再出现。 */
  function showRecentContacts() {
    const fetchSuggestions = suggestRef.current
    if (!fetchSuggestions || disabled || draft.trim() !== '') return
    const seq = ++requestSeq.current
    fetchSuggestions('')
      .then((list) => {
        if (seq !== requestSeq.current) return
        setOptions(list.filter((item) => !known.has(normalize(item.address))))
        setActive(-1)
      })
      .catch(() => seq === requestSeq.current && setOptions([]))
  }

  /** 选中一条建议：把它的地址变成标签。 */
  function choose(item: ContactSuggestion) {
    setOptions([])
    setActive(-1)
    commit(item.address)
  }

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
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1 // 未高亮时 ↓ 选第一项、↑ 选最后一项
      setActive((current) => (Math.max(current, step > 0 ? -1 : 0) + step + options.length) % options.length)
      return
    }
    const picked = open && active >= 0 ? options[active] : undefined
    if (picked && (event.key === 'Enter' || event.key === 'Tab')) {
      event.preventDefault()
      return choose(picked)
    }
    if (open && event.key === 'Escape') {
      event.preventDefault()
      setOptions([])
      return
    }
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

  const comboProps = suggest ? {
    role: 'combobox' as const, 'aria-autocomplete': 'list' as const, 'aria-expanded': open, 'aria-controls': listId,
    'aria-activedescendant': active >= 0 ? `${listId}-${active}` : undefined,
  } : {}

  return (
    <div className="relative text-xs">
      <Label htmlFor={inputId} className="block text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      <div
        data-testid={`recipient-field-${label}`}
        onClick={() => inputRef.current?.focus()}
        className={cn(
          'mt-1 flex min-h-9 flex-wrap items-center gap-1 rounded-md border bg-card px-2 py-1 transition-colors',
          '[box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.07)]',
          'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring',
          fieldInvalid ? 'border-destructive/60 bg-destructive-soft' : 'border-input',
          disabled && 'cursor-not-allowed opacity-50',
        )}
      >
        {value.map((email, index) => (
          <Badge key={`${email}-${index}`} data-testid="recipient-chip" variant="secondary" className={chipClass}>
            <span className="truncate">{email}</span>
            <button
              type="button"
              aria-label={t('mail.recipient.remove', { email })}
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation()
                removeAt(index)
              }}
              className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none"
            >
              <X aria-hidden="true" strokeWidth={1.75} className="h-3 w-3" />
            </button>
          </Badge>
        ))}
        <Input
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
          onFocus={showRecentContacts}
          onBlur={() => {
            requestSeq.current += 1
            setOptions([])
            commit(draft)
          }}
          onPaste={handlePaste}
          className="h-7 w-auto min-w-[8rem] flex-1 rounded-none border-0 bg-transparent px-1 py-0 text-sm text-foreground focus-visible:ring-0 disabled:opacity-100"
          {...comboProps}
        />
      </div>

      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('compose.suggestions')}
          className="absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto porcelain-glass p-1 text-sm text-popover-foreground"
        >
          {options.map((item, index) => (
            <li
              key={item.address}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // 先于输入框失焦触发，避免失焦把半截文字提交成标签。
              onMouseDown={(event) => {
                event.preventDefault()
                choose(item)
              }}
              onMouseEnter={() => setActive(index)}
              className={cn('cursor-pointer truncate rounded-sm px-2 py-1.5', index === active && 'bg-selected')}
            >
              {item.name ? `${item.name} <${item.address}>` : item.address}
            </li>
          ))}
        </ul>
      ) : null}

      {rejected.length > 0 ? (
        <p id={`${inputId}-error`} role="alert" className="mt-1 text-destructive">
          {t('mail.recipient.invalid', { emails: joinDisplayList(rejected) })}
        </p>
      ) : invalid && errorMessage ? (
        <p id={`${inputId}-error`} role="alert" className="mt-1 text-destructive">
          {errorMessage}
        </p>
      ) : null}

      {notice ? (
        <p role="status" className="mt-1 text-warning">
          {notice}
        </p>
      ) : null}
    </div>
  )
}
