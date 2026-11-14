// @vitest-environment jsdom
import type { AIProfile, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AIProfileList } from './AIProfileList'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
  },
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

describe('AIProfileList', () => {
  it('displays ok, failed, and untested last_test states', async () => {
    const profiles: AIProfile[] = [
      {
        id: 'p-ok',
        name: 'OpenAI OK',
        provider: 'openai',
        preset: 'openai',
        base_url: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        key_hint: '…1111',
        last_test: { ok: true, at: 1700000000000, message: '' },
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 'p-fail',
        name: 'Anthropic Fail',
        provider: 'anthropic',
        preset: 'anthropic',
        base_url: 'https://api.anthropic.com/v1',
        model: 'claude-3-5-haiku-latest',
        key_hint: '…2222',
        last_test: { ok: false, at: 1700000000000, message: '无效的 API key' },
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 'p-untested',
        name: 'Gemini Untested',
        provider: 'gemini',
        preset: 'gemini',
        base_url: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.0-flash',
        key_hint: '…3333',
        last_test: null,
        created_at: 1,
        updated_at: 1,
      },
    ]

    const client = {
      listAIProfiles: vi.fn().mockResolvedValue({
        group: 'classify',
        active_id: 'p-ok',
        profiles,
      }),
    } as unknown as UnifoldClient

    renderWithQuery(<AIProfileList client={client} group="classify" />)

    expect(await screen.findByText('OpenAI OK')).toBeTruthy()
    expect(screen.getByText(/连接成功/)).toBeTruthy()
    expect(screen.getByText(/无效的 API key/)).toBeTruthy()
    expect(screen.getByText('未测试')).toBeTruthy()
  })

  it('copies non-classify-only profile to translate and hides copy button for classify_only', async () => {
    const profiles: AIProfile[] = [
      {
        id: 'p-openai',
        name: 'OpenAI',
        provider: 'openai',
        preset: 'openai',
        base_url: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        key_hint: '…1111',
        last_test: null,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 'p-classify-only',
        name: 'Classify Only',
        provider: 'openai',
        preset: 'classify-only-preset',
        base_url: 'https://api.example.com/v1',
        model: 'classify-1',
        key_hint: '…2222',
        last_test: null,
        created_at: 1,
        updated_at: 1,
      },
    ]

    const copyAIProfile = vi.fn().mockResolvedValue({ group: 'translate', active_id: '', profiles: [] })
    const client = {
      listAIProfiles: vi.fn().mockResolvedValue({
        group: 'classify',
        active_id: 'p-openai',
        profiles,
      }),
      getAICatalog: vi.fn().mockResolvedValue({
        source: 'models.dev',
        license: 'MIT',
        generated_at: '2026-01-01',
        providers: [
          { id: 'openai', name: 'OpenAI', protocol: 'openai', base_url: '', doc: '', key_optional: false, model_optional: false, classify_only: false, models: [] },
          { id: 'classify-only-preset', name: 'Classify Only', protocol: 'openai', base_url: '', doc: '', key_optional: false, model_optional: true, classify_only: true, models: [] },
        ],
      }),
      copyAIProfile,
    } as unknown as UnifoldClient

    renderWithQuery(<AIProfileList client={client} group="classify" />)

    const copyBtns = await screen.findAllByRole('button', { name: '同时用于翻译' })
    expect(copyBtns).toHaveLength(1)

    fireEvent.click(copyBtns[0]!)
    await waitFor(() => {
      expect(copyAIProfile).toHaveBeenCalledWith('p-openai', { group: 'translate', activate: false })
    })
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('已复制到翻译'))
    })
  })
})
