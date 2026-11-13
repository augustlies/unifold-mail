// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCALE_STORAGE_KEY, getLocalePreference, setLocalePreference, t } from '../appI18n'
import { LanguageSwitcher } from './LanguageSwitcher'

type Reply = { status: number; body: unknown }

const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })
const fail = (status: number, code: string): Reply => ({
  status, body: { data: null, error: { code, message: code } },
})

const PREFERENCES = 'GET /api/v1/preferences'
const PATCH_PREFERENCES = 'PATCH /api/v1/preferences'

/** 按「方法 路径」排队回复；队里只剩一个时重复使用。 */
function setup(routes: Record<string, Reply[]>) {
  const calls: { key: string; body: unknown }[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}`
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const queue = routes[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    return new Response(JSON.stringify(reply.body), {
      status: reply.status, headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  return { client, calls }
}

function select(): HTMLSelectElement {
  return screen.getByLabelText(t('language.label')) as HTMLSelectElement
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
  localStorage.clear()
})

describe('LanguageSwitcher 选项', () => {
  it('三个选项按 system / zh-CN / en-US 排列，中文与英文两项显示原文', async () => {
    const { client } = setup({ [PREFERENCES]: [ok({ locale: 'system' })] })
    render(<LanguageSwitcher client={client} />)
    const options = Array.from(select().options).map((option) => [option.value, option.textContent])
    expect(options).toEqual([
      ['system', '跟随系统'],
      ['zh-CN', '简体中文'],
      ['en-US', 'English'],
    ])
    await waitFor(() => expect(select().value).toBe('system'))
  })

  it('英文界面下「简体中文」「English」仍是原文，只有 system 项翻译', async () => {
    setLocalePreference('en-US')
    const { client } = setup({ [PREFERENCES]: [ok({ locale: 'en-US' })] })
    render(<LanguageSwitcher client={client} />)
    const options = Array.from(select().options).map((option) => option.textContent)
    expect(options).toEqual(['Follow system', '简体中文', 'English'])
  })
})

describe('LanguageSwitcher 与服务端同步', () => {
  it('初始值来自服务端：服务端 en-US 时下拉框与界面都变英文', async () => {
    const { client } = setup({ [PREFERENCES]: [ok({ locale: 'en-US' })] })
    render(<LanguageSwitcher client={client} />)
    await waitFor(() => expect(select().value).toBe('en-US'))
    expect(getLocalePreference()).toBe('en-US')
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en-US')
    expect(t('nav.inbox')).toBe('Inbox')
  })

  it('服务端偏好与本地一致时不重复写本地偏好', async () => {
    setLocalePreference('zh-CN')
    const { client } = setup({ [PREFERENCES]: [ok({ locale: 'zh-CN' })] })
    render(<LanguageSwitcher client={client} />)
    await waitFor(() => expect(select().value).toBe('zh-CN'))
    expect(getLocalePreference()).toBe('zh-CN')
    expect(t('nav.inbox')).toBe('收件箱')
  })

  it('读取偏好失败时沿用本地值且不报错', async () => {
    setLocalePreference('zh-CN')
    const { client } = setup({ [PREFERENCES]: [fail(500, 'INTERNAL_ERROR')] })
    render(<LanguageSwitcher client={client} />)
    await waitFor(() => expect(client.getPreferences).toBeDefined())
    expect(select().value).toBe('zh-CN')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('切换后调用 updatePreferences 且界面变英文', async () => {
    const { client, calls } = setup({
      [PREFERENCES]: [ok({ locale: 'zh-CN' })],
      [PATCH_PREFERENCES]: [ok({ locale: 'en-US' })],
    })
    render(<LanguageSwitcher client={client} />)
    await waitFor(() => expect(select().value).toBe('zh-CN'))

    fireEvent.change(select(), { target: { value: 'en-US' } })

    expect(select().value).toBe('en-US')
    expect(t('nav.inbox')).toBe('Inbox')
    await waitFor(() => expect(calls.filter((call) => call.key === PATCH_PREFERENCES)).toHaveLength(1))
    expect(calls.find((call) => call.key === PATCH_PREFERENCES)?.body).toEqual({ locale: 'en-US' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('保存失败时提示 language.saveFailed，语言仍已切换', async () => {
    const { client } = setup({
      [PREFERENCES]: [ok({ locale: 'zh-CN' })],
      [PATCH_PREFERENCES]: [fail(500, 'INTERNAL_ERROR')],
    })
    render(<LanguageSwitcher client={client} />)
    await waitFor(() => expect(select().value).toBe('zh-CN'))

    fireEvent.change(select(), { target: { value: 'en-US' } })

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t('language.saveFailed')))
    expect(select().value).toBe('en-US')
    expect(getLocalePreference()).toBe('en-US')
    expect(t('nav.inbox')).toBe('Inbox')
  })

  it('切回跟随系统时按浏览器语言解析并写回服务端', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-GB'])
    const { client, calls } = setup({
      [PREFERENCES]: [ok({ locale: 'zh-CN' })],
      [PATCH_PREFERENCES]: [ok({ locale: 'system' })],
    })
    render(<LanguageSwitcher client={client} />)
    await waitFor(() => expect(select().value).toBe('zh-CN'))

    fireEvent.change(select(), { target: { value: 'system' } })

    expect(select().value).toBe('system')
    expect(getLocalePreference()).toBe('system')
    expect(t('nav.inbox')).toBe('Inbox')
    await waitFor(() => expect(calls.find((call) => call.key === PATCH_PREFERENCES)?.body).toEqual({ locale: 'system' }))
  })

  it('标签带 whitespace-nowrap 以避免窄顶栏折行', () => {
    render(<LanguageSwitcher authenticated={false} />)
    const label = screen.getByText(t('language.label'))
    expect(label.className).toContain('whitespace-nowrap')
  })
})
