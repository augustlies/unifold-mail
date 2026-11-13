// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AISettings, UnifoldClient } from '@unifold/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AISettingsPanel } from './AISettingsPanel'

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn()
}

afterEach(() => {
  cleanup()
})

const emptySettings: AISettings = {
  classify: { configured: false, provider: '', base_url: '', model: '', preset: '', key_hint: '' },
  translate: { configured: false, provider: '', base_url: '', model: '', preset: '', key_hint: '' },
  classify_enabled: false,
  daily_limit: 200,
  used_today: 3,
}

const configuredSettings: AISettings = {
  classify: { configured: true, provider: 'openai', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', preset: 'deepseek', key_hint: '…1234' },
  translate: { configured: true, provider: 'anthropic', base_url: 'https://api.anthropic.com/v1', model: 'claude-3-5-haiku-latest', preset: 'anthropic', key_hint: '…5678' },
  classify_enabled: true,
  daily_limit: 300,
  used_today: 12,
}

function makeClient(initial: AISettings = emptySettings) {
  const client = {
    getAISettings: vi.fn().mockResolvedValue(initial),
    updateAISettings: vi.fn().mockResolvedValue(initial),
    deleteAISettings: vi.fn().mockResolvedValue(undefined),
    testAISettings: vi.fn().mockResolvedValue({ ok: true, latency_ms: 42, category: 'important' }),
  }
  return client as unknown as UnifoldClient & typeof client
}

function renderPanel(client: UnifoldClient) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AISettingsPanel client={client} />
    </QueryClientProvider>,
  )
}

async function selectOption(trigger: HTMLElement, optionText: string) {
  fireEvent.click(trigger)
  const option = await screen.findByRole('option', { name: optionText })
  fireEvent.click(option)
}

describe('AISettingsPanel', () => {
  it('renders both groups, disables classify switch when unconfigured, and filters decision presets from translate', async () => {
    const client = makeClient(emptySettings)
    renderPanel(client)

    await screen.findByText('今天已用 3 次')
    const toggle = screen.getByRole('switch', { name: '自动给新邮件分类' }) as HTMLButtonElement
    expect(toggle.disabled).toBe(true)

    const triggers = screen.getAllByRole('combobox', { name: '快速填写' })
    expect(triggers[0]!.textContent).toContain('TypeSafe Jev')
    fireEvent.click(triggers[0]!)
    expect(await screen.findByRole('option', { name: 'Articul8 Bivia' })).toBeTruthy()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    fireEvent.click(triggers[1]!)
    expect(screen.queryByRole('option', { name: 'TypeSafe Jev' })).toBeNull()
    expect(screen.queryByRole('option', { name: 'Articul8 Bivia' })).toBeNull()
  })

  it('fills DeepSeek url/provider, hides url/model for Bivia, and submits only classify bivia payload', async () => {
    const client = makeClient(emptySettings)
    renderPanel(client)
    await screen.findByText('今天已用 3 次')

    const triggers = screen.getAllByRole('combobox', { name: '快速填写' })
    await selectOption(triggers[1]!, 'DeepSeek')
    const urlInputs = screen.getAllByLabelText('接口地址') as HTMLInputElement[]
    expect(urlInputs[0]!.value).toBe('https://api.deepseek.com/v1')

    await selectOption(triggers[0]!, 'Articul8 Bivia')
    expect(screen.getAllByLabelText('接口地址')).toHaveLength(1)

    const keyInputs = screen.getAllByLabelText('API key')
    fireEvent.change(keyInputs[0]!, { target: { value: 'bivia-secret' } })
    const saveBtns = screen.getAllByRole('button', { name: '保存' })
    fireEvent.click(saveBtns[0]!)

    await waitFor(() => {
      expect(client.updateAISettings).toHaveBeenCalledWith({
        classify: { provider: 'bivia', preset: 'bivia', api_key: 'bivia-secret' },
      })
    })
  })

  it('allows saving Ollama without key, requires key when unconfigured, and tests classify category', async () => {
    const client = makeClient(emptySettings)
    renderPanel(client)
    await screen.findByText('今天已用 3 次')

    const saveBtns = screen.getAllByRole('button', { name: '保存' })
    fireEvent.click(saveBtns[0]!)
    expect(client.updateAISettings).not.toHaveBeenCalled()

    const triggers = screen.getAllByRole('combobox', { name: '快速填写' })
    await selectOption(triggers[1]!, 'Ollama 本地')
    const modelInputs = screen.getAllByLabelText('模型名')
    fireEvent.change(modelInputs[0]!, { target: { value: 'qwen2.5:7b' } })
    fireEvent.click(saveBtns[1]!)

    await waitFor(() => {
      expect(client.updateAISettings).toHaveBeenCalledWith({
        translate: { provider: 'openai', preset: 'ollama', base_url: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
      })
    })

    const keyInputs = screen.getAllByLabelText('API key')
    fireEvent.change(keyInputs[0]!, { target: { value: 'jev-key' } })
    const testBtns = screen.getAllByRole('button', { name: '测试连接' })
    fireEvent.click(testBtns[0]!)

    expect(await screen.findByText('连接成功（42 毫秒）')).toBeTruthy()
    expect(screen.queryByText(/样例被分到/)).toBeNull()
    expect(screen.getByText(/聚合视图/)).toBeTruthy()
    expect(screen.getByText(/验证码在/)).toBeTruthy()
    expect(client.testAISettings).toHaveBeenCalledWith({
      group: 'classify',
      provider: 'jev',
      preset: 'jev',
      api_key: 'jev-key',
    })
  })

  it('keeps existing key when blank, requires key after provider change, and handles 400 / test failure', async () => {
    const client = makeClient(configuredSettings)
    renderPanel(client)
    await screen.findByText('今天已用 12 次')

    const keyInputs = screen.getAllByLabelText('API key') as HTMLInputElement[]
    expect(keyInputs[0]!.placeholder).toContain('…1234')
    expect(keyInputs[1]!.placeholder).toContain('…5678')

    const saveBtns = screen.getAllByRole('button', { name: '保存' })
    fireEvent.click(saveBtns[0]!)
    await waitFor(() => {
      expect(client.updateAISettings).toHaveBeenCalledWith({
        classify: { provider: 'openai', preset: 'deepseek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
      })
    })

    const triggers = screen.getAllByRole('combobox', { name: '快速填写' })
    await selectOption(triggers[0]!, 'Anthropic')
    client.updateAISettings.mockClear()
    fireEvent.click(saveBtns[0]!)
    expect(client.updateAISettings).not.toHaveBeenCalled()

    client.testAISettings.mockRejectedValueOnce({ message: 'bad key' })
    fireEvent.click(screen.getAllByRole('button', { name: '测试连接' })[1]!)
    expect(await screen.findByText('连接失败：bad key')).toBeTruthy()

    client.updateAISettings.mockRejectedValueOnce({ status: 400, message: '模型名不合法' })
    fireEvent.click(saveBtns[1]!)
    expect(await screen.findByText('模型名不合法')).toBeTruthy()
  })

  it('confirms before deleting a group and submits daily_limit', async () => {
    const client = makeClient(configuredSettings)
    renderPanel(client)
    await screen.findByText('今天已用 12 次')

    const removeBtns = screen.getAllByRole('button', { name: '删除这组配置' })
    fireEvent.click(removeBtns[0]!)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(client.deleteAISettings).not.toHaveBeenCalled()

    fireEvent.click(removeBtns[0]!)
    const dialog2 = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog2).getByRole('button', { name: '删除这组配置' }))
    await waitFor(() => {
      expect(client.deleteAISettings).toHaveBeenCalledWith('classify')
    })

    const limitInput = screen.getByLabelText('每日最多调用次数')
    fireEvent.change(limitInput, { target: { value: '500' } })
    const saveBtns = screen.getAllByRole('button', { name: '保存' })
    fireEvent.click(saveBtns[2]!)
    await waitFor(() => {
      expect(client.updateAISettings).toHaveBeenCalledWith({ daily_limit: 500 })
    })
  })

  it('defaults unconfigured classify group to TypeSafe Jev and translate group to Mistral', async () => {
    const client = makeClient({
      classify: { configured: false, provider: 'jev', preset: '', base_url: undefined as unknown as string, model: '', key_hint: '' },
      translate: { configured: false, provider: 'openai', preset: '', base_url: undefined as unknown as string, model: '', key_hint: '' },
      classify_enabled: false,
      daily_limit: 200,
      used_today: 0,
    })
    renderPanel(client)
    const triggers = await screen.findAllByRole('combobox', { name: '快速填写' })
    expect(triggers[0]!.textContent).toContain('TypeSafe Jev')
    expect(triggers[1]!.textContent).toContain('Mistral')
    const urlInputs = screen.getAllByLabelText('接口地址') as HTMLInputElement[]
    expect(urlInputs[urlInputs.length - 1]!.value).toBe('https://api.mistral.ai/v1')
  })

  it('falls back to preset baseUrl when base_url is empty string and never renders common.* keys', async () => {
    const client = makeClient({
      classify: { configured: false, provider: '', preset: '', base_url: '', model: '', key_hint: '' },
      translate: { configured: false, provider: '', preset: '', base_url: '', model: '', key_hint: '' },
      classify_enabled: false,
      daily_limit: 200,
      used_today: 0,
    })
    const { container } = renderPanel(client)
    await screen.findAllByRole('combobox', { name: '快速填写' })
    const urlInputs = screen.getAllByLabelText('接口地址') as HTMLInputElement[]
    expect(urlInputs.every((el) => el.value !== '')).toBe(true)
    expect(urlInputs[urlInputs.length - 1]!.value).toBe('https://api.mistral.ai/v1')
    expect(container.textContent ?? '').not.toMatch(/common\./)
  })
})
