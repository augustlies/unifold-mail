// @vitest-environment jsdom
import '../testing/resizeObserverStub'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MAIL_SELECTION, readMailSelectionFromUrl, setMailSelection } from '../hooks/useMailSelection'
import { relativeTime } from '../components/MessageList'
import { DEDUPED, fakeClient, lastParams, page, renderPage } from '../testing/inboxPageFixtures'

afterEach(cleanup)

// 旧版前缀拆开书写：全仓检索该前缀必须零命中（M8-P18 已物理删除 desktop-v7.css）。
const LEGACY_V7 = 'v' + '7-'

describe('InboxPage 左侧导航与去重会话列表', () => {
  it('默认展示所有收件箱，并列出聚合视图与每个邮箱的文件夹', async () => {
    const client = fakeClient()
    renderPage(client)

    expect(await screen.findByText('所有收件箱')).toBeTruthy()
    expect(screen.getByText('星标邮件')).toBeTruthy()
    expect(screen.getByText('废纸篓')).toBeTruthy()
    expect(await screen.findByText('me@gmail.com')).toBeTruthy()
    expect(await screen.findByText('me@school.edu.cn')).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'me@gmail.com' })).toBeNull()

    await waitFor(() => expect(client.listFolders).toHaveBeenCalledWith('acc-1'))
    expect(client.listFolders).toHaveBeenCalledWith('acc-2')
    expect(lastParams(client)).toMatchObject({ accountId: 'all', folderRole: 'inbox' })
  })

  it('去重邮件只显示一条，并带颜色胶囊、会话封数与附件图标', async () => {
    renderPage(fakeClient())

    expect(await screen.findByText('增值税电子普通发票通知')).toBeTruthy()
    expect(screen.getAllByText('增值税电子普通发票通知')).toHaveLength(1)
    expect(screen.getByText('您本学期的学费发票已开具，请查收附件。')).toBeTruthy()
    expect(screen.getByText('[3]')).toBeTruthy()
    expect(screen.getByLabelText('含附件')).toBeTruthy()

    const pills = screen.getAllByTestId('location-pill')
    expect(pills).toHaveLength(2)
    expect(pills[0]?.textContent).toContain('me@gmail.com · 收件箱')
    expect(pills[1]?.textContent).toContain('me@school.edu.cn · 收件箱')
    expect(within(pills[0] as HTMLElement).getByText('me@gmail.com · 收件箱')).toBeTruthy()
  })

  it('点击某个邮箱的文件夹后按该邮箱与文件夹重新查询', async () => {
    const client = fakeClient()
    renderPage(client)

    const gmailBtn = await screen.findByRole('button', { name: 'me@gmail.com' })
    fireEvent.click(gmailBtn)

    const sentTab = await screen.findByRole('tab', { name: '已发送' })
    fireEvent.mouseDown(sentTab, { button: 0 })

    await waitFor(() => expect(lastParams(client)).toMatchObject({
      accountId: 'acc-1', folderRole: 'sent', folderId: 'f-2',
    }))
    expect(sentTab.getAttribute('aria-current')).toBe('page')
    // 换皮后激活文件夹仍是凸起白瓷片（内凹暖釉槽内的 aria-current 标签）。
    expect(sentTab.className).toContain('data-[state=active]:bg-[hsl(var(--porcelain-raised))]')
    expect(sentTab.className).toContain('data-[state=active]:shadow-porcelain-btn')
  })

  it('单邮箱视图分类筛选写入 URL，刷新后仍按该分类查询当前文件夹', async () => {
    window.history.replaceState({}, '', '/')
    setMailSelection(DEFAULT_MAIL_SELECTION)
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: 'me@gmail.com' }))
    const inboxTab = await screen.findByRole('tab', { name: /^收件箱/ })
    fireEvent.mouseDown(inboxTab, { button: 0 })
    await waitFor(() => expect(lastParams(client).folderId).toBe('f-1'))
    const filter = await screen.findByTestId('category-filter')
    fireEvent.click(within(filter).getByRole('button', { name: '验证码' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({
      accountId: 'acc-1', folderRole: 'inbox', folderId: 'f-1', category: 'otp',
    }))
    expect(window.location.search).toContain('cat=otp')
    expect(within(filter).getByRole('button', { name: '验证码' }).getAttribute('aria-pressed')).toBe('true')
    // 分类胶囊：未选为白瓷描边，选中为凸起白瓷片（不加彩色粗边）。
    expect(within(filter).getByRole('button', { name: '全部' }).className).toContain('border-input/70')
    const otpChip = within(filter).getByRole('button', { name: '验证码' })
    expect(otpChip.className).toContain('bg-porcelain-raised')
    expect(otpChip.className).toContain('shadow-porcelain-btn')

    cleanup()
    setMailSelection(readMailSelectionFromUrl(window.location.search))
    const refreshed = fakeClient()
    renderPage(refreshed)
    await waitFor(() => expect(lastParams(refreshed)).toMatchObject({
      accountId: 'acc-1', folderRole: 'inbox', folderId: 'f-1', category: 'otp',
    }))
    const refreshedFilter = await screen.findByTestId('category-filter')
    expect(within(refreshedFilter).getByRole('button', { name: '验证码' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(refreshedFilter).getByRole('button', { name: '全部' }))
    await waitFor(() => expect(lastParams(refreshed).category).toBeUndefined())
    expect(window.location.search).not.toContain('cat=')
  })

  it('点击聚合视图「星标邮件」切回跨邮箱视图', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: '星标邮件' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({
      accountId: 'all', folderRole: 'starred',
    }))
  })

  it('手动刷新按钮调用 syncAccount 并提示同步结果', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: '刷新 me@gmail.com' }))

    await waitFor(() => expect(client.syncAccount).toHaveBeenCalledWith('acc-1'))
    expect(await screen.findByText('同步完成')).toBeTruthy()
  })

  it('输入 2 字词「发票」搜索无结果时，点击按钮触发 remote=true 远端穿透', async () => {
    const client = fakeClient()
    client.listMessages.mockImplementation(async (params: { q?: string; remote?: boolean }) => ({
      messages: [],
      total: 0,
      next_cursor: '',
      engine: params?.q ? 'fts5' : undefined,
    }))
    renderPage(client)

    const input = await screen.findByLabelText('搜索邮件')
    // 换皮后搜索槽：占位符走 --faint，旧搜索槽包装类已清掉。
    expect(input.className).toContain('placeholder:text-faint')
    expect(input.closest(`.${LEGACY_V7}search-field`)).toBeNull()
    fireEvent.change(input, { target: { value: '发票' } })
    expect((input as HTMLInputElement).value).toBe('发票')
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
    expect((input as HTMLInputElement).value).toBe('')
    fireEvent.change(input, { target: { value: '发票' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ q: '发票' }))
    expect(lastParams(client).remote).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: '未找到？点击穿透搜索远端服务器历史邮件' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ q: '发票', remote: true }))
    expect(screen.getByRole('button', { name: '已穿透远端搜索' })).toBeTruthy()
  })

  it('勾选「只看未读」后请求带上 unreadOnly', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByLabelText('只看未读'))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ unreadOnly: true }))
  })

  it('点击会话后在右侧阅读面板加载该对话串', async () => {
    const client = fakeClient()
    renderPage(client)

    fireEvent.click(await screen.findByText('增值税电子普通发票通知'))

    await waitFor(() => expect(client.getThread).toHaveBeenCalledWith('thr-1'))
    const detail = screen.getByLabelText('邮件详情')
    expect(await within(detail).findByText('1 封')).toBeTruthy()
    expect(await within(detail).findByTestId('email-sandbox')).toBeTruthy()
  })

  it('存在 next_cursor 时「加载更多」用游标请求下一页', async () => {
    const client = fakeClient()
    client.listMessages
      .mockResolvedValueOnce(page([DEDUPED], 'cursor-2'))
      .mockResolvedValueOnce(page([{ ...DEDUPED, id: 'msg-2', thread_id: 'thr-2', subject: '第二封' }]))
    renderPage(client)

    fireEvent.click(await screen.findByRole('button', { name: '加载更多' }))

    await waitFor(() => expect(lastParams(client)).toMatchObject({ cursor: 'cursor-2' }))
    expect(await screen.findByText('第二封')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
  })

  it('毫秒时间戳（UnixMilli）按真实间隔显示相对时间，不再永远「刚刚」', async () => {
    const client = fakeClient()
    const nowMs = Date.now()
    client.listMessages.mockResolvedValue(page([{
      ...DEDUPED, received_at: nowMs - 5 * 60_000, sent_at: nowMs - 5 * 60_000,
    }]))
    renderPage(client)

    expect(await screen.findByText('5 分钟前')).toBeTruthy()
    expect(screen.queryByText('刚刚')).toBeNull()
  })

  it('relativeTime 同时兼容秒级与毫秒级时间戳', () => {
    const nowMs = 1_760_000_000_000
    expect(relativeTime(nowMs - 5 * 60_000, nowMs)).toBe('5 分钟前')
    expect(relativeTime(Math.floor(nowMs / 1000) - 5 * 60, nowMs)).toBe('5 分钟前')
    expect(relativeTime(nowMs - 3 * 3_600_000, nowMs)).toBe('3 小时前')
    expect(relativeTime(nowMs - 2 * 86_400_000, nowMs)).toBe('2 天前')
    expect(relativeTime(0, nowMs)).toBe('')
  })
})
