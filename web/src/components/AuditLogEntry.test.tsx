// @vitest-environment jsdom
import type { AuditLogEntry as AuditLogEntryData } from '@unifold/shared'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AUDIT_DETAIL_MAX_CHARS, AuditLogEntry } from './AuditLogEntry'

const T1 = Date.UTC(2026, 0, 2, 3, 4, 5)

function makeEntry(overrides: Partial<AuditLogEntryData> = {}): AuditLogEntryData {
  return {
    id: 1,
    user_id: 'u1',
    actor_type: 'user',
    actor_id: 'user-123',
    actor_name: 'alice',
    action: 'auth.login',
    target_type: 'session',
    target_id: 'sess-1',
    ip_address: '203.0.113.7',
    detail_json: '{"reason":"ok"}',
    created_at: T1,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
})

describe('AuditLogEntry', () => {
  it('显示人类、AI 令牌与系统 Badge，名字为空时退回默认标签', () => {
    const { rerender } = render(<AuditLogEntry entry={makeEntry()} />)
    expect(screen.getByTestId('audit-actor').textContent).toBe('人类 · alice')

    rerender(<AuditLogEntry entry={makeEntry({ actor_name: '' })} />)
    expect(screen.getByTestId('audit-actor').textContent).toBe('人类')

    rerender(
      <AuditLogEntry
        entry={makeEntry({ actor_type: 'agent_token', actor_id: 'tok-1', actor_name: '收件箱助手' })}
      />,
    )
    expect(screen.getByTestId('audit-actor').textContent).toBe('AI 令牌 · 收件箱助手')

    rerender(<AuditLogEntry entry={makeEntry({ actor_type: 'agent_token', actor_name: '' })} />)
    expect(screen.getByTestId('audit-actor').textContent).toBe('AI 令牌')

    rerender(<AuditLogEntry entry={makeEntry({ actor_type: 'system', actor_name: '' })} />)
    expect(screen.getByTestId('audit-actor').textContent).toBe('系统')
  })

  it('动作中文名与原始 action 分开显示，未知动作不重复', () => {
    const { rerender } = render(<AuditLogEntry entry={makeEntry({ action: 'approval.approve' })} />)
    expect(screen.getByText('批准发信')).toBeTruthy()
    expect(screen.getByText('approval.approve')).toBeTruthy()

    rerender(<AuditLogEntry entry={makeEntry({ action: 'custom.unknown_action' })} />)
    expect(screen.getAllByText('custom.unknown_action')).toHaveLength(1)
  })

  it('detail 里 denied: true 时显示「已拦截」Badge', () => {
    render(
      <AuditLogEntry
        entry={makeEntry({
          actor_type: 'agent_token',
          actor_name: 'bot',
          action: 'approval.approve',
          detail_json: JSON.stringify({ denied: true, reason: 'agent_forbidden' }),
        })}
      />,
    )
    expect(screen.getByTestId('audit-denied').textContent).toBe('已拦截')
  })

  it('展开详情显示执行者 ID、目标「类型 · 短 ID」、IP 与截断 JSON', () => {
    const long = JSON.stringify({ note: 'x'.repeat(AUDIT_DETAIL_MAX_CHARS + 50) })
    render(
      <AuditLogEntry
        entry={makeEntry({
          target_type: 'message',
          target_id: 'msg_1234567890abcdef',
          detail_json: long,
        })}
      />,
    )

    expect(screen.queryByTestId('audit-detail')).toBeNull()
    fireEvent.click(screen.getByText('展开详情'))

    expect(screen.getByText('user-123')).toBeTruthy()
    expect(screen.getByText('message · msg_12345678…')).toBeTruthy()
    expect(screen.getByText('203.0.113.7')).toBeTruthy()
    const detail = screen.getByTestId('audit-detail')
    expect(detail.textContent?.startsWith('{\n  "note": "xxx')).toBe(true)
    expect(detail.textContent?.endsWith('…')).toBe(true)

    fireEvent.click(screen.getByText('收起详情'))
    expect(screen.queryByTestId('audit-detail')).toBeNull()
  })
})
