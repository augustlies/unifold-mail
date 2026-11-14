// @vitest-environment jsdom
import type { ProbeResult } from '@unifold/shared'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AddAccountModalStep3 } from './AddAccountModalStep3'

const failedProbe: ProbeResult = {
  ok: false,
  imap_ok: false,
  send_imap_id: false,
  detail: 'login: TIMEOUT',
  diagnosis: {
    code: 'TIMEOUT',
    message_zh: '登录步骤超时：服务器 20 秒内没有回应登录请求，请确认邮箱已开启 IMAP/SMTP 服务、授权码正确。',
    message_en: 'Timed out at the login step: the server did not answer within 20 seconds.',
  },
}

function renderStep(props: Partial<Parameters<typeof AddAccountModalStep3>[0]> = {}) {
  const onSave = vi.fn()
  render(
    <AddAccountModalStep3 credential="app-password" onCredentialChange={() => {}}
      probe={null} busy={null} goBack={() => {}} onTest={() => {}} onSave={onSave} {...props} />,
  )
  return { onSave, save: screen.getByRole('button', { name: '保存并加密' }) as HTMLButtonElement }
}

beforeEach(() => setLocalePreference('zh-CN'))
afterEach(cleanup)

describe('AddAccountModalStep3 保存按钮', () => {
  it('没测试过、有授权码时可以保存', () => {
    const { save, onSave } = renderStep()
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('测试失败仍可保存，并在红色提示里显示含失败步骤的诊断', () => {
    const { save } = renderStep({ probe: failedProbe })
    expect(save.disabled).toBe(false)
    expect(screen.getByText('连接失败')).toBeTruthy()
    expect(screen.getByText(failedProbe.diagnosis!.message_zh)).toBeTruthy()
  })

  it('没有授权码时不能保存', () => {
    const { save } = renderStep({ credential: '', probe: failedProbe })
    expect(save.disabled).toBe(true)
  })

  it('测试中不能保存', () => {
    const { save } = renderStep({ busy: 'test', probe: failedProbe })
    expect(save.disabled).toBe(true)
  })
})
