// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { UnifoldClient } from '@unifold/shared'
import { ModelPickerDialog } from './ModelPickerDialog'

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn()
  }
})

afterEach(cleanup)

function makeClient(overrides: Partial<UnifoldClient> = {}): UnifoldClient {
  return {
    listAIModels: vi.fn().mockResolvedValue({ models: ['gpt-4o-mini', 'gpt-4o', 'deepseek-chat'] }),
    ...overrides,
  } as unknown as UnifoldClient
}

describe('ModelPickerDialog', () => {
  it('fetches models on open, filters by search, and selects on click', async () => {
    const client = makeClient()
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()

    render(
      <ModelPickerDialog
        open
        onOpenChange={onOpenChange}
        client={client}
        provider="openai"
        apiKey="sk-test"
        value="gpt-4o-mini"
        onSelect={onSelect}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('deepseek-chat')).toBeTruthy()
    })

    const search = screen.getByPlaceholderText('搜索模型名称…')
    fireEvent.change(search, { target: { value: 'deep' } })

    expect(screen.getByText('deepseek-chat')).toBeTruthy()
    expect(screen.queryByText('gpt-4o')).toBeNull()

    fireEvent.click(screen.getByText('deepseek-chat'))
    expect(onSelect).toHaveBeenCalledWith('deepseek-chat')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('shows error reason when fetch fails and allows manual entry', async () => {
    const client = makeClient({
      listAIModels: vi.fn().mockRejectedValue(new Error('上游返回 401')),
    })
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()

    render(
      <ModelPickerDialog
        open
        onOpenChange={onOpenChange}
        client={client}
        provider="openai"
        apiKey="sk-bad"
        value=""
        onSelect={onSelect}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('拉取失败（上游返回 401）')).toBeTruthy()
    })

    const manual = screen.getByLabelText('手动填写模型名称')
    fireEvent.change(manual, { target: { value: 'custom-model-1' } })
    fireEvent.submit(manual.closest('form')!)

    expect(onSelect).toHaveBeenCalledWith('custom-model-1')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('supports keyboard arrow navigation and Enter to select', async () => {
    const client = makeClient()
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()

    render(
      <ModelPickerDialog
        open
        onOpenChange={onOpenChange}
        client={client}
        provider="openai"
        apiKey="sk-test"
        value=""
        onSelect={onSelect}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('gpt-4o-mini')).toBeTruthy()
    })

    const search = screen.getByPlaceholderText('搜索模型名称…')
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(onSelect).toHaveBeenCalledWith('gpt-4o')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('falls back to catalog models when listAIModels fails and catalogId is set', async () => {
    const client = makeClient({
      listAIModels: vi.fn().mockRejectedValue(new Error('上游返回 401')),
      getAICatalogModels: vi.fn().mockResolvedValue({
        id: 'deepseek',
        models: [
          { id: 'deepseek-chat', name: 'DeepSeek Chat', context: 65536 },
          { id: 'deepseek-reasoner', name: 'DeepSeek R1', context: 65536 },
        ],
      }),
    })
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()

    render(
      <ModelPickerDialog
        open
        onOpenChange={onOpenChange}
        client={client}
        provider="openai"
        apiKey="sk-bad"
        catalogId="deepseek"
        value=""
        onSelect={onSelect}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('deepseek-chat')).toBeTruthy()
      expect(screen.getByText('DeepSeek Chat')).toBeTruthy()
    })
    expect(screen.getByText(/公开目录里的模型/)).toBeTruthy()

    fireEvent.click(screen.getByText('deepseek-reasoner'))
    expect(onSelect).toHaveBeenCalledWith('deepseek-reasoner')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
