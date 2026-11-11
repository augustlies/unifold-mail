import { t } from '../appI18n'
import { input, label } from './AddAccountModalServerFields'

/** 免确认直发时的每日上限默认封数（与后端默认值一致）。 */
export const DEFAULT_DAILY_SEND_LIMIT = 20

/** 发信确认区块的表单值：require_send_approval 为 true 时忽略 dailyLimit。 */
export interface SendApprovalValue {
  requireApproval: boolean
  /** 每日上限封数的原始输入，提交前用 parseDailySendLimit 校验。 */
  dailyLimit: string
}

export interface SendApprovalFieldsProps {
  value: SendApprovalValue
  /** 仅 send 档位可编辑；read/organize 档位置灰并说明原因。 */
  editable: boolean
  onChange: (next: SendApprovalValue) => void
  error?: string
}

/**
 * 解析每日上限封数：必须是正整数（0、负数、空、小数、非数字一律返回 null）。
 * 免确认直发时上限必须 > 0，否则等于关掉超额拦截。
 */
export function parseDailySendLimit(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d+$/.test(text)) return null
  const limit = Number(text)
  return limit > 0 ? limit : null
}

/**
 * 每日上限提示里的封数：词典用 `{{count}}` 插值（i18next 要求数字），
 * 输入框还没填或填了非数字时回退 0，由界面显示占位符。
 */
function dailyLimitHintCount(raw: string): number {
  const limit = parseDailySendLimit(raw)
  return limit ?? 0
}

/**
 * 「AI 发信需人工确认（默认开启）」/「免确认直发 + 每日上限封数」区块。
 * 关闭人工确认属于高风险设置，勾选时先弹一次风险二次确认。
 */
export function SendApprovalFields({ value, editable, onChange, error }: SendApprovalFieldsProps) {
  function toggleApproval(checked: boolean) {
    if (!checked) {
      const ok = window.confirm(t('tokens.sendApproval.disableConfirm'))
      if (!ok) return
    }
    onChange({ ...value, requireApproval: checked })
  }

  return (
    <fieldset className="rounded-lg border border-slate-200 px-3 py-3">
      <legend className={label}>{t('tokens.sendApproval.legend')}</legend>
      <label className="mt-1 flex items-start gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={value.requireApproval}
          disabled={!editable}
          className="mt-0.5 h-4 w-4 disabled:cursor-not-allowed"
          onChange={(event) => toggleApproval(event.target.checked)}
        />
        <span>
          <span className="block font-medium text-slate-800">{t('tokens.sendApproval.require')}</span>
          <span className="mt-0.5 block text-xs text-slate-500">{t('tokens.sendApproval.requireHint')}</span>
        </span>
      </label>

      {!value.requireApproval ? (
        <div className="mt-3">
          <label className={label} htmlFor="daily-send-limit">{t('tokens.sendApproval.dailyLimit')}</label>
          <input
            id="daily-send-limit"
            inputMode="numeric"
            value={value.dailyLimit}
            disabled={!editable}
            className={input}
            onChange={(event) => onChange({ ...value, dailyLimit: event.target.value })}
          />
          <p className="mt-1 text-xs text-slate-500">
            {t('tokens.sendApproval.dailyLimitHint', { count: dailyLimitHintCount(value.dailyLimit) })}
          </p>
          {error ? (
            <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>
          ) : null}
        </div>
      ) : null}

      {!editable ? (
        <p className="mt-2 text-xs text-slate-500">{t('tokens.sendApproval.notEditable')}</p>
      ) : null}
    </fieldset>
  )
}
