// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AICatalog, AICatalogProvider, UnifoldClient } from '@unifold/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AIProviderPicker } from './AIProviderPicker'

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

const CATALOG: AICatalog = {
  source: 'models.dev',
  generated_at: '2026-11-14T00:00:00Z',
  providers: [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      protocol: 'openai',
      base_url: 'https://api.deepseek.com/v1',
      doc: 'https://platform.deepseek.com',
      key_optional: false,
      model_optional: false,
      classify_only: false,
      model_count: 0,
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      protocol: 'anthropic',
      base_url: 'https://api.anthropic.com',
      doc: 'https://console.anthropic.com',
      key_optional: false,
      model_optional: false,
      classify_only: false,
      model_count: 0,
    },
    {
      id: 'jev',
      name: 'TypeSafe Jev',
      protocol: 'jev',
      base_url: '',
      doc: '',
      key_optional: false,
      model_optional: false,
      classify_only: true,
      model_count: 0,
    },
  ],
}

function renderPicker(
  client: Partial<UnifoldClient>,
  opts: { value?: string; recentIds?: string[]; onChange?: (p: AICatalogProvider | 'custom') => void } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AIProviderPicker
        client={client as UnifoldClient}
        group="classify"
        value={opts.value ?? ''}
        recentIds={opts.recentIds ?? []}
        onChange={opts.onChange ?? vi.fn()}
      />
    </QueryClientProvider>,
  )
}

describe('AIProviderPicker', () => {

  it('filters providers by search input and shows recent group', async () => {
    const onChange = vi.fn()
    renderPicker(
      { getAICatalog: vi.fn().mockResolvedValue(CATALOG) },
      { recentIds: ['anthropic'], onChange },
    )

    fireEvent.click(screen.getByRole('combobox'))
    await screen.findByText('最近用过')
    expect(screen.getByText('全部服务商')).toBeTruthy()

    const search = screen.getByPlaceholderText('搜索服务商…')
    fireEvent.change(search, { target: { value: 'deep' } })

    await waitFor(() => {
      expect(screen.getByText('DeepSeek')).toBeTruthy()
      expect(screen.queryByText('Anthropic')).toBeNull()
    })

    fireEvent.click(screen.getByText('DeepSeek'))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'deepseek' }))
  })

  it('allows selecting custom endpoint when catalog fails to load', async () => {
    const onChange = vi.fn()
    renderPicker(
      { getAICatalog: vi.fn().mockRejectedValue(new Error('network')) },
      { onChange },
    )

    fireEvent.click(screen.getByRole('combobox'))
    await screen.findByText('服务商目录加载失败，可直接选自定义接口')

    fireEvent.click(screen.getByText('自定义接口…'))
    expect(onChange).toHaveBeenCalledWith('custom')
  })
  it('search "deep" hides providers that only fuzzy-match (BytePlus, ModelScope)', async () => {
    const mk = (id: string, name: string): AICatalogProvider => ({
      id, name, protocol: 'openai', base_url: '', doc: '', key_optional: false,
      model_optional: false, classify_only: false, model_count: 0,
    })
    const catalog: AICatalog = {
      ...CATALOG,
      providers: [mk('deepseek', 'DeepSeek'), mk('deepinfra', 'Deep Infra'),
        mk('byteplus-modelark', 'BytePlus ModelArk'), mk('modelscope', 'ModelScope')],
    }
    renderPicker({ getAICatalog: vi.fn().mockResolvedValue(catalog) })
    fireEvent.click(screen.getByRole('combobox'))
    await screen.findByText('BytePlus ModelArk')
    fireEvent.change(screen.getByPlaceholderText('搜索服务商…'), { target: { value: 'deep' } })
    await waitFor(() => {
      const opts = screen.getAllByRole('option').map((o) => o.textContent ?? '')
      expect(opts.length).toBe(2)
      expect(opts.every((t) => /deep/i.test(t))).toBe(true)
    })
  })
})
