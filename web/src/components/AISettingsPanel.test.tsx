// @vitest-environment jsdom
import type { AIProfile, AIProfileList, AISettings, UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AISettingsPanel } from './AISettingsPanel'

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
    fireEvent.click(within(dialog).getByRole('button', { name: 'DeepSeek' }))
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
})
