import type { ProbeResult } from '@unifold/shared'
import { input, primary, secondary } from './AddAccountModalServerFields'

interface Step3Props {
  credential: string
  onCredentialChange: (value: string) => void
  probe: ProbeResult | null
  busy: 'discover' | 'test' | 'save' | null
  goBack: () => void
  onTest: () => void
  onSave: () => void
}

/** 向导第三步：填写授权码、测试连接并加密保存。 */
export function AddAccountModalStep3({ credential, onCredentialChange, probe, busy, goBack, onTest, onSave }: Step3Props) {
  return (
    <div className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-slate-700" htmlFor="account-credential">
          授权码 / 应用专用密码
        </label>
        <input id="account-credential" type="password" autoComplete="new-password"
          value={credential} className={input} placeholder="不是邮箱登录密码"
          onChange={(event) => onCredentialChange(event.target.value)} />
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
          <button type="button" className={secondary} disabled={busy !== null || !credential}
            onClick={onTest}>{busy === 'test' ? '正在测试…' : '测试连接'}</button>
          <button type="button" className={primary} disabled={busy !== null || !probe?.ok}
            onClick={onSave}>{busy === 'save' ? '正在加密保存…' : '保存并加密'}</button>
        </div>
      </div>
    </div>
  )
}
