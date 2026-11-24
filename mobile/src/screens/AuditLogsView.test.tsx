import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { UnifoldApiError, type AuditLogEntry, type UnifoldClient } from '@unifold/shared';

import { formatDateTime } from '../i18n/formatDateTime';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { AuditLogsView } from './AuditLogsView';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  ChevronDown: () => null,
  ChevronRight: () => null,
  FileText: () => null,
}));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };
const MINUTE_MS = 60 * 1000;

/** 时间戳的期望文案：直接复用共享格式化器（这里钉的是「渲染的是 created_at」，不是本地化细节）。 */
const expectedTime = (ms: number): string => formatDateTime(ms);

function makeEntry(overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id: 1,
    user_id: 'u1',
    actor_type: 'user',
    actor_id: 'u1',
    actor_name: 'ada',
    action: 'auth.login',
    target_type: 'session',
    target_id: 's1',
    ip_address: '203.0.113.7',
    detail_json: JSON.stringify({ user_agent: 'Chrome', ip: '203.0.113.7' }),
    created_at: Date.UTC(2025, 4, 6, 8, 30),
    ...overrides,
  };
}

/** 一页 20 条的假数据（`listAuditLogs` 按 offset 切片，模拟后端分页）。 */
function pagedEntries(total: number, overrides: (index: number) => Partial<AuditLogEntry> = () => ({})): AuditLogEntry[] {
  return Array.from({ length: total }, (_, index) =>
    makeEntry({ id: index + 1, created_at: Date.UTC(2025, 4, 6, 8, 30) - index * MINUTE_MS, ...overrides(index) }),
  );
}

interface FakeClient {
  client: UnifoldClient;
  listAuditLogs: jest.Mock;
}

function fakeClient(rows: AuditLogEntry[]): FakeClient {
  const listAuditLogs = jest.fn(async ({ limit = 20, offset = 0 }: { limit?: number; offset?: number } = {}) => ({
    audit_logs: rows.slice(offset, offset + limit),
    limit,
    offset,
  }));
  return { client: { listAuditLogs } as unknown as UnifoldClient, listAuditLogs };
}

type View = Awaited<ReturnType<typeof render>>;

async function renderView(fake: FakeClient): Promise<View> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <AuditLogsView client={fake.client} />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

afterEach(() => jest.restoreAllMocks());

describe('AuditLogsView 列表', () => {
  it('首屏按 20 条拉取，列出执行者、动作描述、等宽原始 action 与时间', async () => {
    const fake = fakeClient(pagedEntries(3));
    const view = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('audit-card-1')).toBeTruthy());
    expect(fake.listAuditLogs).toHaveBeenCalledWith({ limit: 20, offset: 0 });
    const card = within(view.getByTestId('audit-card-1'));
    expect(card.getByText('登录')).toBeTruthy();
    expect(card.getByText('auth.login')).toBeTruthy();
    expect(card.getByText('人类 · ada')).toBeTruthy();
    expect(card.getByText(expectedTime(Date.UTC(2025, 4, 6, 8, 30)))).toBeTruthy();
    expect(view.queryByTestId('audit-denied-1')).toBeNull();
  });

  it('AI 令牌记录显示令牌名与 token_prefix，系统记录显示系统徽章', async () => {
    const fake = fakeClient([
      makeEntry({
        id: 2,
        actor_type: 'agent_token',
        actor_id: 't1',
        actor_name: '收件箱助手',
        action: 'tools/call',
        detail_json: JSON.stringify({ tool: 'search_emails', token_name: '收件箱助手', token_prefix: 'gy_pat_abc12' }),
      }),
      makeEntry({ id: 3, actor_type: 'system', actor_id: '', actor_name: '', action: 'sync.finished', detail_json: '{}' }),
    ]);
    const view = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('audit-card-2')).toBeTruthy());
    expect(within(view.getByTestId('audit-actor-2')).getByText('AI 令牌 · 收件箱助手')).toBeTruthy();
    // 徽章已经写了「AI 令牌 · 收件箱助手」，下面只留令牌前缀，不再重复名字。
    expect(view.getByText('gy_pat_abc12…')).toBeTruthy();
    expect(view.queryByText(/^令牌 · /)).toBeNull();
    expect(within(view.getByTestId('audit-actor-3')).getByText('系统')).toBeTruthy();
    // 词典里没有的动作直接显示原始 action，不硬造中文。
    expect(view.getByText('sync.finished')).toBeTruthy();
  });

  it('denied 记录挂「已拦截」徽章', async () => {
    const fake = fakeClient([
      makeEntry({ id: 4, action: 'send_email', detail_json: JSON.stringify({ denied: true, reason: 'require_send_approval' }) }),
      makeEntry({ id: 5, action: 'send_email', detail_json: JSON.stringify({ denied: false }) }),
    ]);
    const view = await renderView(fake);

    await waitFor(() => expect(view.getByTestId('audit-card-4')).toBeTruthy());
    expect(within(view.getByTestId('audit-denied-4')).getByText('已拦截')).toBeTruthy();
    expect(view.queryByTestId('audit-denied-5')).toBeNull();
  });

  it('空列表显示空态标题与说明', async () => {
    const view = await renderView(fakeClient([]));

    await waitFor(() => expect(view.getByText('暂无审计记录')).toBeTruthy());
    expect(view.getByText(/登录、修改安全设置或 AI 调用/)).toBeTruthy();
  });

  it('加载失败显示无权查看文案，点重试后恢复', async () => {
    const fake = fakeClient(pagedEntries(1));
    fake.listAuditLogs.mockRejectedValueOnce(new UnifoldApiError('ERR_AGENT_FORBIDDEN_AUDIT_LOG', 'forbidden', 403));
    const view = await renderView(fake);

    await waitFor(() => expect(view.getByText('当前身份无权查看审计日志，请用管理员账号登录。')).toBeTruthy());
    await fireEvent.press(view.getByText('重试'));
    await waitFor(() => expect(view.getByTestId('audit-card-1')).toBeTruthy());
  });

  it('下拉刷新重新拉取第一页', async () => {
    const fake = fakeClient(pagedEntries(1));
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-1')).toBeTruthy());

    const list = view.getByTestId('audit-list');
    await act(async () => {
      list.props.refreshControl.props.onRefresh();
    });
    await waitFor(() => expect(fake.listAuditLogs).toHaveBeenCalledTimes(2));
    expect(fake.listAuditLogs).toHaveBeenLastCalledWith({ limit: 20, offset: 0 });
  });
});

describe('AuditLogsView 展开详情', () => {
  it('点开展示执行者 ID、目标、IP 与格式化后的脱敏 JSON，再点收起', async () => {
    const fake = fakeClient([
      makeEntry({ id: 6, action: 'agent_token.created', target_type: 'agent_token', target_id: 't1',
        detail_json: JSON.stringify({ token_name: '收件箱助手', permission_level: 'send', token_prefix: 'gy_pat_abc12' }) }),
    ]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-6')).toBeTruthy());

    const toggle = view.getByTestId('audit-toggle-6');
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    expect(view.queryByTestId('audit-detail-6')).toBeNull();

    await fireEvent.press(toggle);
    const detail = view.getByTestId('audit-detail-6');
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: true });
    expect(within(detail).getByText('u1')).toBeTruthy();
    expect(within(detail).getByText('agent_token · t1')).toBeTruthy();
    expect(within(detail).getByText('203.0.113.7')).toBeTruthy();
    // 三行标签统一带冒号，读屏念出来也是同一套说法。
    expect(within(detail).getByText('执行者 ID：')).toBeTruthy();
    expect(within(detail).getByText('目标：')).toBeTruthy();
    expect(within(detail).getByText('IP 地址：')).toBeTruthy();
    expect(within(detail).getByText(/"permission_level": "send"/)).toBeTruthy();

    await fireEvent.press(toggle);
    expect(view.queryByTestId('audit-detail-6')).toBeNull();
  });

  it('超过 1200 字的参数摘要截断并给出提示', async () => {
    const longJson = JSON.stringify({ blob: 'x'.repeat(2000) });
    const fake = fakeClient([makeEntry({ id: 7, detail_json: longJson })]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-7')).toBeTruthy());

    await fireEvent.press(view.getByTestId('audit-toggle-7'));
    const detail = view.getByTestId('audit-detail-7');
    expect(within(detail).getByText(/…$/)).toBeTruthy();
    expect(within(detail).getByText('参数摘要超过 1200 字，已截断')).toBeTruthy();
  });
});

describe('AuditLogsView 筛选与分页', () => {
  it('执行者芯片只显示对应类型，切回「全部」恢复', async () => {
    const fake = fakeClient([
      makeEntry({ id: 8, actor_type: 'user' }),
      makeEntry({ id: 9, actor_type: 'agent_token', actor_name: '助手', action: 'search_emails' }),
      makeEntry({ id: 10, actor_type: 'system', action: 'sync.finished' }),
    ]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-8')).toBeTruthy());

    await fireEvent.press(view.getByTestId('audit-filter-agent_token'));
    expect(view.queryByTestId('audit-card-8')).toBeNull();
    expect(view.getByTestId('audit-card-9')).toBeTruthy();
    expect(view.queryByTestId('audit-card-10')).toBeNull();

    await fireEvent.press(view.getByTestId('audit-filter-system'));
    expect(view.getByTestId('audit-card-10')).toBeTruthy();
    expect(view.queryByTestId('audit-card-9')).toBeNull();

    await fireEvent.press(view.getByTestId('audit-filter-all'));
    expect(view.getByTestId('audit-card-8')).toBeTruthy();
    expect(view.getByTestId('audit-card-9')).toBeTruthy();
    // 前端筛选不重新请求。
    expect(fake.listAuditLogs).toHaveBeenCalledTimes(1);
  });

  it('关键词只过滤已加载记录，无命中时说明筛选结果为空', async () => {
    const fake = fakeClient([
      makeEntry({ id: 11, action: 'send_email' }),
      makeEntry({ id: 12, action: 'search_emails' }),
    ]);
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-11')).toBeTruthy());

    await fireEvent.changeText(view.getByTestId('audit-keyword'), 'send');
    expect(view.getByTestId('audit-card-11')).toBeTruthy();
    expect(view.queryByTestId('audit-card-12')).toBeNull();

    await fireEvent.changeText(view.getByTestId('audit-keyword'), 'nope');
    expect(view.getByText('没有符合当前筛选条件的记录。')).toBeTruthy();

    await fireEvent.changeText(view.getByTestId('audit-keyword'), '');
    expect(view.getByTestId('audit-card-12')).toBeTruthy();
    expect(fake.listAuditLogs).toHaveBeenCalledTimes(1);
  });

  it('「加载更多」按原始页大小 20 推进 offset，取完显示已显示条数', async () => {
    const fake = fakeClient(pagedEntries(23));
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('audit-load-more'));
    await waitFor(() => expect(fake.listAuditLogs).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));

    // 第二页只有 3 条（< 20）：不再有「加载更多」，改为显示已加载条数。
    await waitFor(() => expect(view.queryByTestId('audit-load-more')).toBeNull());
    expect(view.getByText('已显示 23 条')).toBeTruthy();
  });

  it('筛选后仍按 20 推进 offset，不会因为可见条数变少而重复取页', async () => {
    const fake = fakeClient(pagedEntries(45, (index) => ({ actor_type: index % 2 === 0 ? 'user' : 'agent_token' })));
    const view = await renderView(fake);
    await waitFor(() => expect(view.getByTestId('audit-card-1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('audit-filter-agent_token'));
    await fireEvent.press(view.getByTestId('audit-load-more'));
    await waitFor(() => expect(fake.listAuditLogs).toHaveBeenLastCalledWith({ limit: 20, offset: 20 }));

    await fireEvent.press(view.getByTestId('audit-load-more'));
    await waitFor(() => expect(fake.listAuditLogs).toHaveBeenLastCalledWith({ limit: 20, offset: 40 }));
    // 末页为空：不再有「加载更多」。
    await waitFor(() => expect(view.queryByTestId('audit-load-more')).toBeNull());
  });
});
