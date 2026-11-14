// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AIProfile, UnifoldClient } from '@unifold/shared'
import { setLocalePreference } from '../appI18n'
import { AIProfileDialog } from './AIProfileDialog'

afterEach(() => {
  setLocalePreference('zh-CN')
  cleanup()
})

function makeClient(overrides: Partial<UnifoldClient> = {}): UnifoldClient {
  return {
    createAIProfile: vi.fn().mockResolvedValue({
      id: 'p-new',
      name: 'DeepSeek',
      provider: 'openai',
      preset: 'deepseek',
      base_url: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      key_hint: '…1234',
      last_test: null,
      created_at: 1,
      updated_at: 1,
    }),
    updateAIProfile: vi.fn().mockResolvedValue({
      id: 'p-1',
      name: 'Updated',
      provider: 'openai',
      preset: 'openai',
      base_url: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      key_hint: '…9999',
      last_test: null,
      created_at: 1,
      updated_at: 2,
    }),
    testAISettings: vi.fn().mockResolvedValue({ ok: true, latency_ms: 120, message: '连接成功' }),
    testAIProfile: vi.fn().mockResolvedValue({ ok: true, latency_ms: 80, message: '连接成功' }),
    listAIModels: vi.fn().mockResolvedValue({ models: ['gpt-4o-mini'] }),
    ...overrides,
  } as unknown as UnifoldClient
}

describe('AIProfileDialog', () => {
  it('hides decision model for translate group', () => {
    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={makeClient()}
        group="translate"
      />,
    )

    expect(screen.queryByRole('radio', { name: '决策模型' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'OpenAI 兼容' })).toBeTruthy()
  })

  it('fills base_url on preset click and creates profile with activate=true', async () => {
    const client = makeClient()
    const onSaved = vi.fn()

    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={client}
        group="classify"
        onSaved={onSaved}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'DeepSeek' }))
    expect((screen.getByLabelText('接口地址') as HTMLInputElement).value).toBe(
      'https://api.deepseek.com/v1',
    )

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-1234' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(client.createAIProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          group: 'classify',
          provider: 'openai',
          preset: 'deepseek',
          base_url: 'https://api.deepseek.com/v1',
          api_key: 'sk-1234',
          activate: true,
        }),
      )
      expect(onSaved).toHaveBeenCalled()
    })
  })

  it('allows empty api_key for ollama', async () => {
    const client = makeClient()

    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={client}
        group="classify"
      />,
    )

    fireEvent.click(screen.getByRole('radio', { name: 'Ollama 本地' }))
    expect((screen.getByLabelText('接口地址') as HTMLInputElement).value).toBe(
      'http://localhost:11434/v1',
    )

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(client.createAIProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'openai',
          preset: 'ollama',
          base_url: 'http://localhost:11434/v1',
        }),
      )
    })
  })

  it('omits api_key on edit when left blank', async () => {
    const client = makeClient()
    const existing: AIProfile = {
      id: 'p-1',
      name: 'My OpenAI',
      provider: 'openai',
      preset: 'openai',
      base_url: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      key_hint: '…9999',
      last_test: null,
      created_at: 1,
      updated_at: 1,
    }

    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={client}
        group="classify"
        profile={existing}
      />,
    )

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'Updated' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(client.updateAIProfile).toHaveBeenCalledWith(
        'p-1',
        expect.not.objectContaining({ api_key: expect.anything() }),
      )
    })
  })

  it('uses testAIProfile when editing even if a new api_key is entered', async () => {
    const client = makeClient()
    const existing: AIProfile = {
      id: 'p-1',
      name: 'My OpenAI',
      provider: 'openai',
      preset: 'openai',
      base_url: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      key_hint: '…9999',
      last_test: null,
      created_at: 1,
      updated_at: 1,
    }

    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={client}
        group="classify"
        profile={existing}
      />,
    )

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-new-key' } })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))

    await waitFor(() => {
      expect(client.testAIProfile).toHaveBeenCalledWith('p-1')
      expect(client.testAISettings).not.toHaveBeenCalled()
    })
  })

  it('shows failure message instead of success when temporary test returns ok=false', async () => {
    const client = makeClient({
      testAISettings: vi.fn().mockResolvedValue({ ok: false, latency_ms: 50, message: '密钥无效' }),
    })

    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={client}
        group="classify"
      />,
    )

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-bad' } })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))

    await waitFor(() => {
      expect(screen.getByText('密钥无效')).toBeTruthy()
      expect(screen.queryByText(/连接成功/)).toBeNull()
    })
  })

  it('excludes decision and custom presets from quick presets', () => {
    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={makeClient()}
        group="classify"
      />,
    )

    expect(screen.queryByRole('button', { name: 'TypeSafe Jev' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Articul8 Bivia' })).toBeNull()
    expect(screen.queryByRole('button', { name: '自定义' })).toBeNull()
  })

  it('renders English title when locale is en-US', () => {
    setLocalePreference('en-US')
    render(
      <AIProfileDialog
        open
        onOpenChange={vi.fn()}
        client={makeClient()}
        group="classify"
      />,
    )

    expect(screen.getByRole('heading', { name: 'Add configuration' })).toBeTruthy()
  })
})
