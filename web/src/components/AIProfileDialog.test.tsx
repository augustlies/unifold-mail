// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AICatalog, AIProfile, UnifoldClient } from '@unifold/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { AIProfileDialog } from './AIProfileDialog'

afterEach(cleanup)

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

const MOCK_CATALOG: AICatalog = {
  source: 'models.dev',
  generated_at: '2026-11-14T00:00:00Z',
  providers: [
    {
      id: 'acme-chat',
      name: 'Acme Chat',
      protocol: 'openai',
      base_url: 'https://api.acme.example/v1',
      doc: 'https://acme.example/docs',
      key_optional: false,
      model_optional: false,
      classify_only: false,
      model_count: 0,
    },
    {
      id: 'local-llm',
      name: 'Local LLM',
      protocol: 'openai',
      base_url: 'http://localhost:11434/v1',
      doc: '',
      key_optional: true,
      model_optional: true,
      classify_only: false,
      model_count: 0,
    },
    {
      id: 'classifier-x',
      name: 'Classifier X',
      protocol: 'jev',
      base_url: 'https://clf.example/v1',
      doc: '',
      key_optional: false,
      model_optional: true,
      classify_only: true,
      model_count: 0,
    },
  ],
}

function makeClient(overrides: Partial<UnifoldClient> = {}): UnifoldClient {
  return {
    getAICatalog: vi.fn().mockResolvedValue(MOCK_CATALOG),
    listAIProviders: vi.fn().mockResolvedValue({
      providers: [
        { name: 'openai', kind: 'chat' },
        { name: 'anthropic', kind: 'chat' },
        { name: 'gemini', kind: 'chat' },
        { name: 'jev', kind: 'decision' },
      ],
    }),
    createAIProfile: vi.fn().mockResolvedValue({
      id: 'p-new',
      name: 'Acme Chat',
      provider: 'openai',
      preset: 'acme-chat',
      base_url: 'https://api.acme.example/v1',
      model: 'gpt-4o-mini',
      key_hint: '…1234',
      last_test: null,
      created_at: 1,
      updated_at: 1,
    } satisfies AIProfile),
    updateAIProfile: vi.fn(),
    testAIProfile: vi.fn(),
    testAISettings: vi.fn(),
    listAIModels: vi.fn().mockResolvedValue({ models: [] }),
    ...overrides,
  } as unknown as UnifoldClient
}

function renderDialog(
  client: UnifoldClient,
  group: 'classify' | 'translate' = 'classify',
  profile?: AIProfile | null,
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AIProfileDialog open onOpenChange={vi.fn()} client={client} group={group} profile={profile} />
    </QueryClientProvider>,
  )
}

describe('AIProfileDialog', () => {

  it('has no hardcoded decision model or Jev/Bivia buttons', () => {
    renderDialog(makeClient())
    expect(screen.queryByRole('radio', { name: '决策模型' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'TypeSafe Jev' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Articul8 Bivia' })).toBeNull()
  })

  it('fills base_url and submits matching body when selecting a catalog provider', async () => {
    const client = makeClient()
    renderDialog(client)

    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByText('Acme Chat'))

    expect((screen.getByLabelText('接口地址') as HTMLInputElement).value).toBe('https://api.acme.example/v1')
    expect(screen.getByRole('link', { name: '获取 key / 文档' }).getAttribute('href')).toBe(
      'https://acme.example/docs',
    )

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-test-1234' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(client.createAIProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          group: 'classify',
          provider: 'openai',
          preset: 'acme-chat',
          base_url: 'https://api.acme.example/v1',
          api_key: 'sk-test-1234',
          activate: true,
        }),
      )
    })
  })

  it('shows protocol dropdown from listAIProviders when custom endpoint is selected', async () => {
    const client = makeClient()
    renderDialog(client)

    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByText('自定义接口…'))

    const select = await screen.findByLabelText('接口协议')
    expect(select).toBeTruthy()
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.getAttribute('value'))
    expect(options).toEqual(['openai', 'anthropic', 'gemini'])

    fireEvent.change(select, { target: { value: 'anthropic' } })
    fireEvent.change(screen.getByLabelText('接口地址'), { target: { value: 'https://custom.example' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(client.createAIProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'anthropic',
          base_url: 'https://custom.example',
        }),
      )
    })
  })

  it('hides model row and marks API key optional for model_optional and key_optional provider', async () => {
    renderDialog(makeClient())

    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByText('Local LLM'))

    expect(screen.queryByLabelText('模型')).toBeNull()
    expect(screen.getByLabelText('API key（可选）')).toBeTruthy()
  })

  it('omits api_key on edit when left blank', async () => {
    const client = makeClient({ updateAIProfile: vi.fn().mockResolvedValue({}) })
    const existing: AIProfile = {
      id: 'p-1',
      name: 'My OpenAI',
      provider: 'openai',
      preset: 'acme-chat',
      base_url: 'https://api.acme.example/v1',
      model: 'gpt-4o-mini',
      key_hint: '…9999',
      last_test: null,
      created_at: 1,
      updated_at: 1,
    }

    renderDialog(client, 'classify', existing)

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
    const client = makeClient({
      testAIProfile: vi.fn().mockResolvedValue({ ok: true, latency_ms: 42, message: 'ok' }),
    })
    const existing: AIProfile = {
      id: 'p-1',
      name: 'My OpenAI',
      provider: 'openai',
      preset: 'acme-chat',
      base_url: 'https://api.acme.example/v1',
      model: 'gpt-4o-mini',
      key_hint: '…9999',
      last_test: null,
      created_at: 1,
      updated_at: 1,
    }

    renderDialog(client, 'classify', existing)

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

    renderDialog(client)

    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-bad' } })
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))

    await waitFor(() => {
      expect(screen.getByText('密钥无效')).toBeTruthy()
      expect(screen.queryByText(/连接成功/)).toBeNull()
    })
  })

  it('renders English title when locale is en-US', () => {
    setLocalePreference('en-US')
    try {
      renderDialog(makeClient())
      expect(screen.getByRole('heading', { name: 'Add configuration' })).toBeTruthy()
    } finally {
      setLocalePreference('zh-CN')
    }
  })
})
