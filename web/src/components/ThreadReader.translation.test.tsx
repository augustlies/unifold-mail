// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ThreadDetail, TranslateMessagePayload, UnifoldClient } from '@unifold/shared'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference, t } from '../appI18n'
import { ThreadReader } from './ThreadReader'

afterEach(() => {
  cleanup()
  setLocalePreference('zh-CN')
})

function thread(id: string): ThreadDetail {
  return {
    thread_id: id,
    messages: [{
      message: {
        id, thread_id: id, subject: `Subject ${id}`, from_address: 'sender@example.test',
        from_name: 'Sender', to_json: '[]', cc_json: '[]', is_read: true,
      } as ThreadDetail['messages'][number]['message'],
      body_plain: `Original ${id}`, body_html: '', attachments: [],
    }],
  }
}

function translated(id: string, locale = 'zh-CN'): TranslateMessagePayload {
  return {
    message_id: id, target_locale: locale as TranslateMessagePayload['target_locale'],
    subject: `Translated ${id} ${locale}`, text: `Translation body ${id}`, html: '',
  }
}

function setup(translateMessage = vi.fn().mockImplementation(async (id: string) => translated(id))) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const client = {
    getThread: vi.fn().mockImplementation(async (id: string) => thread(id)),
    translateMessage,
  } as unknown as UnifoldClient
  const reader = (id: string) => (
    <QueryClientProvider client={qc}><ThreadReader client={client} threadId={id} /></QueryClientProvider>
  )
  const view = render(reader('first'))
  return { qc, translateMessage, select: (id: string) => view.rerender(reader(id)) }
}

async function start() {
  fireEvent.click(await screen.findByRole('button', { name: t('mail.translate.action') }))
}

function expectOriginal(id: string) {
  expect(screen.getByText(`Original ${id}`)).toBeTruthy()
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.getByRole('button', { name: t('mail.translate.action') }).hasAttribute('disabled')).toBe(false)
}

describe('ThreadReader translation selection', () => {
  it('switches threads without carrying the translated pane and reuses cached translations', async () => {
    const { select, translateMessage } = setup()
    await start()
    await screen.findByText('Translated first zh-CN')

    select('second')
    await screen.findByText('Original second')
    expectOriginal('second')
    expect(screen.queryByText('Translated first zh-CN')).toBeNull()
    await start()
    await screen.findByText('Translated second zh-CN')
    expect(translateMessage).toHaveBeenNthCalledWith(2, 'second', 'zh-CN')

    select('first')
    await screen.findByText('Original first')
    expectOriginal('first')
    await start()
    await screen.findByText('Translated first zh-CN')
    expect(translateMessage).toHaveBeenCalledTimes(2)
  })

  it('caches late results for their original message without opening the selected message', async () => {
    let finish!: (data: TranslateMessagePayload) => void
    const request = new Promise<TranslateMessagePayload>((resolve) => { finish = resolve })
    const translateMessage = vi.fn().mockReturnValueOnce(request).mockResolvedValueOnce(translated('second'))
    const { select, qc } = setup(translateMessage)
    await start()
    await screen.findByRole('button', { name: t('mail.translate.loading') })
    select('second')
    await screen.findByText('Original second')
    expectOriginal('second')
    await act(async () => { finish(translated('first')) })
    await waitFor(() => expect(qc.getQueryData(['translate', 'first', 'zh-CN'])).toEqual(translated('first')))
    expectOriginal('second')
    expect(qc.getQueryData(['translate', 'second', 'zh-CN'])).toBeUndefined()
    await start()
    await screen.findByText('Translated second zh-CN')
    expect(translateMessage).toHaveBeenNthCalledWith(2, 'second', 'zh-CN')
  })

  it('isolates errors across threads and permits an independent translation', async () => {
    const translateMessage = vi.fn().mockRejectedValueOnce(new Error('first request failed'))
      .mockResolvedValueOnce(translated('second'))
    const { select } = setup(translateMessage)
    await start()
    await screen.findByText('翻译失败：first request failed')
    select('second')
    await screen.findByText('Original second')
    expectOriginal('second')
    expect(screen.queryByRole('alert')).toBeNull()
    await start()
    await screen.findByText('Translated second zh-CN')
  })

  it('keeps a late failure off the newly selected thread', async () => {
    let fail!: (error: Error) => void
    const translateMessage = vi.fn().mockReturnValueOnce(new Promise<TranslateMessagePayload>((_, reject) => { fail = reject }))
      .mockResolvedValueOnce(translated('second'))
    const { select, qc } = setup(translateMessage)
    await start()
    select('second')
    await screen.findByText('Original second')
    await act(async () => { fail(new Error('old request failed')) })
    await waitFor(() => expect(qc.getQueryState(['translate', 'first', 'zh-CN'])?.status).toBe('error'))
    expectOriginal('second')
    expect(screen.queryByRole('alert')).toBeNull()
    await start()
    await screen.findByText('Translated second zh-CN')
  })

  it('isolates pane state and late requests by target locale', async () => {
    let finish!: (data: TranslateMessagePayload) => void
    const translateMessage = vi.fn().mockReturnValueOnce(new Promise<TranslateMessagePayload>((resolve) => { finish = resolve }))
      .mockResolvedValueOnce(translated('first', 'en-US'))
    const { qc } = setup(translateMessage)
    await start()
    act(() => { setLocalePreference('en-US') })
    expectOriginal('first')
    await act(async () => { finish(translated('first')) })
    await waitFor(() => expect(qc.getQueryData(['translate', 'first', 'zh-CN'])).toEqual(translated('first')))
    expectOriginal('first')
    await start()
    await screen.findByText('Translated first en-US')
    expect(translateMessage).toHaveBeenNthCalledWith(2, 'first', 'en-US')
    act(() => { setLocalePreference('zh-CN') })
    expectOriginal('first')
    await start()
    await screen.findByText('Translated first zh-CN')
    expect(translateMessage).toHaveBeenCalledTimes(2)
  })
})
