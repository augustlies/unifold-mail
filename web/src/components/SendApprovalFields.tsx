import { useId } from 'react'
import { t } from '../appI18n'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Label } from './ui/label'

/** 免确认直发时的每日上限默认封数（与后端默认值一致）。 */
export const DEFAULT_DAILY_SEND_LIMIT = 20
export const MAX_DAILY_SEND_LIMIT = 500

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
  return limit >= 1 && limit <= MAX_DAILY_SEND_LIMIT ? limit : null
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
 * 外观（M8-P13）：内凹暖釉槽承载青花蓝勾选；免确认风险配置整体换琥珀浅釉框提醒。
 */
export function SendApprovalFields({ value, editable, onChange, error }: SendApprovalFieldsProps) {
  const baseId = useId()
  const requireId = `require-send-approval-${baseId}`
  const requireHintId = `${requireId}-hint`

  function toggleApproval(checked: boolean) {
    if (!checked) {
      const ok = window.confirm(t('tokens.sendApproval.disableConfirm'))
      if (!ok) return
    }
    onChange({ ...value, requireApproval: checked })
  }

  return (
    <fieldset className="rounded-md border border-porcelain-rim/70 bg-muted/40 px-3.5 py-3 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.05)]">
      <legend className="px-1 text-xs font-medium text-muted-foreground">{t('tokens.sendApproval.legend')}</legend>
      <div className="mt-1 flex items-start gap-2">
        <Checkbox
          id={requireId}
          checked={value.requireApproval}
          disabled={!editable}
          aria-describedby={requireHintId}
          className="mt-0.5"
          onCheckedChange={(checked) => toggleApproval(checked === true)}
        />
        <div className="min-w-0">
          <Label htmlFor={requireId} className="block leading-5 text-foreground">
            {t('tokens.sendApproval.require')}
          </Label>
          <p id={requireHintId} className="mt-0.5 text-xs text-muted-foreground">
            {t('tokens.sendApproval.requireHint')}
          </p>
        </div>
      </div>

      {!value.requireApproval ? (
        // 免确认直发是高风险档位：整块换琥珀浅釉框，边框与警示文字同色。
        <div className="mt-3 space-y-1.5 rounded-md border border-warning/35 bg-warning-soft px-3 py-2.5">
          <Label htmlFor="daily-send-limit" className="block text-xs font-medium text-warning">
            {t('tokens.sendApproval.dailyLimitLabel')}
          </Label>
          <Input
            id="daily-send-limit"
            type="number"
            min={1}
            max={MAX_DAILY_SEND_LIMIT}
            inputMode="numeric"
            value={value.dailyLimit}
            disabled={!editable}
            aria-invalid={error ? true : undefined}
            className="tabular-nums"
            onChange={(event) => onChange({ ...value, dailyLimit: event.target.value })}
          />
          <p className="text-xs font-medium text-warning">
            {t('tokens.sendApproval.noApprovalWarning')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('tokens.sendApproval.dailyLimitHint', { count: dailyLimitHintCount(value.dailyLimit) })}
          </p>
          {error ? (
            <p role="alert" className="text-xs font-medium text-destructive">{error}</p>
          ) : null}
        </div>
      ) : null}

      {!editable ? (
        <p className="mt-2 text-xs text-muted-foreground">{t('tokens.sendApproval.notEditable')}</p>
      ) : null}
    </fieldset>
  )
}
