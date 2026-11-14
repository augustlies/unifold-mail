// @vitest-environment jsdom
import type { AIProfile, AIProfileList, AISettings, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AISettingsPanel } from './AISettingsPanel'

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

afterEach(cleanup)

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

function makeSettings(overrides?: Partial<AISettings>): AISettings {
  return {
    classify: {
      configured: true,
      provider: 'bivia',
      preset: 'bivia',
      base_url: '',
      model: '',
      key_hint: '…9876',
    },
    translate: {
      configured: false,
      provider: 'openai',
      preset: '',
      base_url: '',
      model: '',
      key_hint: '',
    },
    classify_enabled: false,
    daily_limit: 200,
    used_today: 0,
    ...overrides,
  }
}

describe('AISettingsPanel', () => {
  it('renders profile lists for both groups, shows active Bivia with key hint, supports add, activate, delete, and has no long dropdown', async () => {
    const classifyProfiles: AIProfile[] = [
      {
        id: 'p-bivia',
        name: 'Articul8 Bivia',
        provider: 'bivia',
        preset: 'bivia',
        base_url: '',
        model: '',
        key_hint: '…9876',
        last_test: null,
        created_at: 1,
        updated_at: 1,
      },
    ]
    let classifyActiveId = 'p-bivia'

    const client = {
      getAISettings: vi.fn().mockResolvedValue(makeSettings()),
      updateAISettings: vi.fn().mockResolvedValue(makeSettings({ classify_enabled: true })),
      listAIProfiles: vi.fn().mockImplementation(async (group: 'classify' | 'translate'): Promise<AIProfileList> => {
        if (group === 'classify') {
          return { group: 'classify', active_id: classifyActiveId, profiles: [...classifyProfiles] }
        }
        return { group: 'translate', active_id: '', profiles: [] }
      }),
      createAIProfile: vi.fn().mockImplementation(async (input) => {
        const created: AIProfile = {
          id: 'p-deepseek',
          name: input.name || 'DeepSeek',
          provider: input.provider,
          preset: input.preset ?? '',
          base_url: input.base_url ?? '',
          model: input.model ?? '',
          key_hint: '…4321',
          last_test: null,
          created_at: 2,
          updated_at: 2,
        }
        classifyProfiles.push(created)
        return created
      }),
      activateAIProfile: vi.fn().mockImplementation(async (id: string): Promise<AIProfileList> => {
        classifyActiveId = id
        return { group: 'classify', active_id: classifyActiveId, profiles: [...classifyProfiles] }
      }),
      deleteAIProfile: vi.fn().mockImplementation(async (id: string) => {
        const idx = classifyProfiles.findIndex((p) => p.id === id)
        if (idx >= 0) classifyProfiles.splice(idx, 1)
        if (classifyActiveId === id) classifyActiveId = ''
      }),
      getAICatalog: vi.fn().mockResolvedValue({
        source: 'models.dev',
        license: 'MIT',
        generated_at: '2026-11-14T00:00:00Z',
        providers: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            protocol: 'openai',
            base_url: 'https://api.deepseek.com/v1',
            doc: '',
            key_optional: false,
            model_optional: false,
            classify_only: false,
            models: [],
          },
        ],
      }),
      listAIProviders: vi.fn().mockResolvedValue({
        providers: [{ name: 'openai', kind: 'chat' }],
      }),
    } as unknown as UnifoldClient

    renderWithQuery(<AISettingsPanel client={client} />)

    expect(await screen.findByText('Articul8 Bivia')).toBeTruthy()
    expect(screen.getByText('当前使用')).toBeTruthy()
    expect(screen.getByText('…9876')).toBeTruthy()
    expect(screen.getByText(/还没有保存的配置/)).toBeTruthy()

    // No long <select> dropdown on the page
    expect(document.querySelectorAll('select')).toHaveLength(0)

    // Add a new profile in classify group
    const addButtons = screen.getAllByRole('button', { name: '新增配置' })
    fireEvent.click(addButtons[0]!)

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('combobox'))
    fireEvent.click(await screen.findByText('DeepSeek'))
    fireEvent.change(within(dialog).getByLabelText('API key'), { target: { value: 'sk-test-4321' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(client.createAIProfile).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('DeepSeek')).toBeTruthy()
    expect(screen.getByText('Articul8 Bivia')).toBeTruthy()

    // Activate the newly added profile
    const activateBtns = screen.getAllByRole('button', { name: '设为当前使用' })
    fireEvent.click(activateBtns[0]!)
    await waitFor(() => expect(client.activateAIProfile).toHaveBeenCalledWith('p-deepseek'))

    // Delete active profile shows active warning in AlertDialog
    const deleteBtns = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(deleteBtns[1]!)
    const alertDialog = await screen.findByRole('alertdialog')
    expect(within(alertDialog).getByText(/后这一组将不能用，自动分类会关闭/)).toBeTruthy()
    fireEvent.click(within(alertDialog).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(client.deleteAIProfile).toHaveBeenCalledWith('p-deepseek'))
  })

  it('does not toggle switch when clicking title and confirms before disabling classify', async () => {
    const client = {
      getAISettings: vi.fn().mockResolvedValue(makeSettings({ classify_enabled: true, used_today: 7 })),
      updateAISettings: vi.fn().mockResolvedValue(makeSettings({ classify_enabled: false, used_today: 7 })),
      listAIProfiles: vi.fn().mockResolvedValue({ group: 'classify', active_id: '', profiles: [] }),
      getAIReclassify: vi.fn().mockResolvedValue({ status: 'none' }),
      estimateAIReclassify: vi.fn().mockResolvedValue({
        range: '7d',
        messages: 0,
        calls: 0,
        remaining_today: 193,
        daily_limit: 200,
        days_needed: 0,
      }),
    } as unknown as UnifoldClient

    renderWithQuery(<AISettingsPanel client={client} />)

    expect(await screen.findByText('已开启 · 今天已用 7 次')).toBeTruthy()
    fireEvent.click(screen.getByText('自动给新邮件分类'))
    expect(client.updateAISettings).not.toHaveBeenCalled()

    const sw = screen.getByRole('switch', { name: '自动给新邮件分类' })
    fireEvent.click(sw)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('关闭后新邮件不再自动分类，确定关闭吗？')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(client.updateAISettings).not.toHaveBeenCalled()

    fireEvent.click(sw)
    const dialog2 = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog2).getByRole('button', { name: '确认关闭' }))
    await waitFor(() => expect(client.updateAISettings).toHaveBeenCalledWith({ classify_enabled: false }))
  })

  it('shows used_today count only and has no daily limit number input', async () => {
    const client = {
      getAISettings: vi.fn().mockResolvedValue(makeSettings({ used_today: 42 })),
      listAIProfiles: vi.fn().mockResolvedValue({ group: 'classify', active_id: '', profiles: [] }),
      getAIReclassify: vi.fn().mockResolvedValue({ status: 'none' }),
      estimateAIReclassify: vi.fn().mockResolvedValue({
        range: '7d',
        messages: 0,
        calls: 0,
        remaining_today: 0,
        daily_limit: 0,
        days_needed: 1,
      }),
    } as unknown as UnifoldClient

    renderWithQuery(<AISettingsPanel client={client} />)

    expect(await screen.findByText('今天已用 42 次')).toBeTruthy()
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })
})
