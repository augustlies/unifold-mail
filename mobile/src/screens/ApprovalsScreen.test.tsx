import { StyleSheet } from 'react-native';
import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import {
  UnifoldApiError, type ApprovalDetail, type ApprovalListItem, type UnifoldClient,
} from '@unifold/shared';

import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { ApprovalsScreen } from './ApprovalsScreen';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  Check: () => null,
  ChevronDown: () => null,
  ChevronUp: () => null,
  ClipboardCheck: () => null,
  ShieldAlert: () => null,
}));
// 审批全文用 WebView 渲染 HTML；jest 里没有原生模块，换成普通 View。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode: () => {} };

function makeApproval(overrides: Partial<ApprovalListItem> = {}): ApprovalListItem {
  return {
    id: 'ap1',
    status: 'pending',
    from_account_id: 'a1',
    from_account: { id: 'a1', email_address: 'ada@example.test', display_name: '工作邮箱' },
    to: ['boss@example.test'],
    cc: [],
    bcc: [],
    subject: '周报：本周进展',
    body_preview: '本周完成了审批中心',
    token_id: 't1',
    token_name: '助手令牌',
    token_prefix: 'gy_pat_abcd',
    created_at: Date.now() - 60_000,
    reviewed_at: 0,
    sent_at: 0,
    error_message: '',
    ...overrides,
  };
}

function makeDetail(item: ApprovalListItem, overrides: Partial<ApprovalDetail> = {}): ApprovalDetail {
  return {
    ...item,
    body_text: '本周完成了审批中心，下周接 SSE。',
    body_html: '<p>本周完成了审批中心，下周接 SSE。</p>',
    body_html_text: '本周完成了审批中心，下周接 SSE。',
    display_body: 'html',
    body_mismatch: false,
    ...overrides,
  };
}

interface FakeClient {
  client: UnifoldClient;
  listApprovals: jest.Mock;
  getApproval: jest.Mock;
  approveApproval: jest.Mock;
  rejectApproval: jest.Mock;
}

function fakeClient(rows: ApprovalListItem[], detail: Partial<ApprovalDetail> = {}): FakeClient {
  const listApprovals = jest.fn(async () => ({ approvals: rows }));
  const getApproval = jest.fn(async (id: string) =>
    makeDetail(rows.find((row) => row.id === id) ?? makeApproval(), detail));
  const approveApproval = jest.fn(async () => makeApproval({ status: 'approved_sent' }));
  const rejectApproval = jest.fn(async () => makeApproval({ status: 'rejected' }));
  const client = { listApprovals, getApproval, approveApproval, rejectApproval } as unknown as UnifoldClient;
  return { client, listApprovals, getApproval, approveApproval, rejectApproval };
}

type View = Awaited<ReturnType<typeof render>>;

async function renderApprovals(
  fake: FakeClient,
  props: { approvalId?: string; initialStatus?: ApprovalListItem['status'] | null } = {},
): Promise<View> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <ApprovalsScreen client={fake.client} {...props} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

/** 展开全文并等勾选框出现（详情接口已返回）。 */
async function expand(view: View) {
  await fireEvent.press(view.getByTestId('approval-expand'));
  await waitFor(() => expect(view.getByTestId('approval-read-confirm')).toBeTruthy());
}

beforeEach(() => clearSnackbars());
afterEach(() => jest.restoreAllMocks());

describe('ApprovalsScreen 列表', () => {
  it('默认按「待确认」拉第一页，卡片显示发件人、收件人、令牌前缀与状态', async () => {
    const fake = fakeClient([makeApproval()]);
    const view = await renderApprovals(fake);

    await waitFor(() => expect(view.getByText('周报：本周进展')).toBeTruthy());
    expect(fake.listApprovals).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', limit: 20, offset: 0 }));
    expect(view.getByText('ada@example.test')).toBeTruthy();
    expect(view.getByText('boss@example.test')).toBeTruthy();
    expect(view.getByText('gy_pat_abcd…')).toBeTruthy();
    expect(within(view.getByTestId('approval-status')).getByText('待确认')).toBeTruthy();
  });

  it('切到「全部」不再带 status，空列表给空态文案', async () => {
    const fake = fakeClient([]);
    const view = await renderApprovals(fake);

    await waitFor(() => expect(view.getByText('没有待确认的发信请求')).toBeTruthy());
    await fireEvent.press(view.getByTestId('approvals-filter-all'));

    await waitFor(() => expect(fake.listApprovals).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 20, offset: 0 })));
    expect(fake.listApprovals.mock.calls.at(-1)?.[0]).not.toHaveProperty('status');
    await waitFor(() => expect(view.getByText('暂无符合条件的发信记录')).toBeTruthy());
  });

  it('深链 approvalId 切回「待确认」并高亮目标卡', async () => {
    const rows = [makeApproval({ id: 'ap1' }), makeApproval({ id: 'ap2', subject: '第二条请求' })];
    const fake = fakeClient(rows);
    const view = await renderApprovals(fake, { approvalId: 'ap2', initialStatus: 'rejected' });

    await waitFor(() => expect(fake.listApprovals).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending' })));
    await waitFor(() => expect(view.getByTestId('approval-card-ap2')).toBeTruthy());
    const paint = StyleSheet.flatten(view.getByTestId('approval-card-ap2').props.style);
    expect(paint.borderWidth).toBe(2);
  });
});

describe('ApprovalsScreen 批准闸门', () => {
  it('未读就点批准：只展开全文并提示先读，不发任何请求', async () => {
    const fake = fakeClient([makeApproval()]);
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('approval-approve'));

    await waitFor(() => expect(view.getByTestId('approval-read-confirm')).toBeTruthy());
    expect(fake.getApproval).toHaveBeenCalledWith('ap1');
    expect(fake.approveApproval).not.toHaveBeenCalled();
    expect(view.queryByTestId('approval-confirm-dialog')).toBeNull();
    expect(view.getAllByText('批准前请先展开全文并勾选「我已阅读」').length).toBeGreaterThan(0);
  });

  it('勾选已读后点批准弹二次确认，确认才调接口并刷新列表', async () => {
    const fake = fakeClient([makeApproval()]);
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    await expand(view);

    await fireEvent.press(view.getByTestId('approval-read-confirm'));
    await fireEvent.press(view.getByTestId('approval-approve'));

    await waitFor(() => expect(view.getByTestId('approval-confirm-dialog')).toBeTruthy());
    expect(view.getByText(/ada@example\.test 发给 1 位收件人/)).toBeTruthy();
    expect(fake.approveApproval).not.toHaveBeenCalled();

    await fireEvent.press(view.getByTestId('approval-confirm-ok'));
    await waitFor(() => expect(fake.approveApproval).toHaveBeenCalledWith('ap1'));
    await waitFor(() => expect(fake.listApprovals.mock.calls.length).toBeGreaterThan(1));
  });

  it('取消二次确认不发请求', async () => {
    const fake = fakeClient([makeApproval()]);
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    await expand(view);
    await fireEvent.press(view.getByTestId('approval-read-confirm'));
    await fireEvent.press(view.getByTestId('approval-approve'));
    await waitFor(() => expect(view.getByTestId('approval-confirm-dialog')).toBeTruthy());

    await fireEvent.press(view.getByTestId('approval-confirm-cancel'));

    await waitFor(() => expect(view.queryByTestId('approval-confirm-dialog')).toBeNull());
    expect(fake.approveApproval).not.toHaveBeenCalled();
  });

  it('驳回也要二次确认，确认后调 rejectApproval', async () => {
    const fake = fakeClient([makeApproval()]);
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());

    await fireEvent.press(view.getByTestId('approval-reject'));
    await waitFor(() => expect(view.getByTestId('approval-confirm-dialog')).toBeTruthy());
    expect(view.getByText('驳回后 AI 不会发出这封信，此操作不能撤销。')).toBeTruthy();

    await fireEvent.press(view.getByTestId('approval-confirm-ok'));
    await waitFor(() => expect(fake.rejectApproval).toHaveBeenCalledWith('ap1'));
    expect(fake.approveApproval).not.toHaveBeenCalled();
  });
});

describe('ApprovalsScreen 全文与高危', () => {
  it('全文逐条列出 To / Cc / Bcc，密送不隐藏', async () => {
    const item = makeApproval({
      to: ['boss@example.test', 'team@example.test'],
      cc: ['cc@example.test'],
      bcc: ['secret@example.test'],
    });
    const fake = fakeClient([item]);
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    await expand(view);

    expect(within(view.getByTestId('approval-recipients-to')).getByText('team@example.test')).toBeTruthy();
    expect(within(view.getByTestId('approval-recipients-cc')).getByText('cc@example.test')).toBeTruthy();
    expect(within(view.getByTestId('approval-recipients-bcc')).getByText('secret@example.test')).toBeTruthy();
    expect(view.getByText(/密送（Bcc）收件人也会收到这封信/)).toBeTruthy();
    expect(view.getByTestId('approval-body-html')).toBeTruthy();
  });

  it('纯文本正文等宽全文展示，不截断', async () => {
    const fake = fakeClient([makeApproval()], { display_body: 'text', body_html: '', body_html_text: '' });
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    await expand(view);

    expect(view.getByTestId('approval-body-text')).toBeTruthy();
    expect(view.queryByTestId('approval-body-html')).toBeNull();
  });

  it('body_mismatch 永久禁用批准，勾选也不能发请求', async () => {
    const fake = fakeClient([makeApproval()], { body_mismatch: true });
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    await expand(view);

    await waitFor(() => expect(view.getByTestId('approval-body-mismatch')).toBeTruthy());
    // 警告只在详情顶部出现一次，卡片顶部不再重复。
    expect(view.getAllByTestId('approval-body-mismatch')).toHaveLength(1);
    expect(view.queryByTestId('approval-card-mismatch')).toBeNull();
    expect(view.getByTestId('approval-approve').props.accessibilityState).toMatchObject({ disabled: true });

    await fireEvent.press(view.getByTestId('approval-read-confirm'));
    await fireEvent.press(view.getByTestId('approval-approve'));
    expect(view.queryByTestId('approval-confirm-dialog')).toBeNull();
    expect(fake.approveApproval).not.toHaveBeenCalled();
  });
});

describe('ApprovalsScreen 失败反馈', () => {
  async function approveOnce(fake: FakeClient) {
    const view = await renderApprovals(fake);
    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    await expand(view);
    await fireEvent.press(view.getByTestId('approval-read-confirm'));
    await fireEvent.press(view.getByTestId('approval-approve'));
    await waitFor(() => expect(view.getByTestId('approval-confirm-dialog')).toBeTruthy());
    await fireEvent.press(view.getByTestId('approval-confirm-ok'));
    return view;
  }

  it('409 已被处理：提示并刷新列表', async () => {
    const fake = fakeClient([makeApproval()]);
    fake.approveApproval.mockRejectedValueOnce(new UnifoldApiError('ERR_APPROVAL_ALREADY_DECIDED', 'conflict', 409));
    const view = await approveOnce(fake);

    await waitFor(() => expect(view.getByText('该审批单已被处理，列表已刷新。')).toBeTruthy());
    await waitFor(() => expect(fake.listApprovals.mock.calls.length).toBeGreaterThan(1));
  });

  it('409 内容不一致：提示高危并永久禁用批准，且只留详情顶部一条警告', async () => {
    const fake = fakeClient([makeApproval()]);
    fake.approveApproval.mockRejectedValueOnce(new UnifoldApiError('ERR_APPROVAL_BODY_MISMATCH', 'mismatch', 409));
    const view = await approveOnce(fake);

    await waitFor(() => expect(view.getByText('纯文本与 HTML 内容不一致，已禁止批准。')).toBeTruthy());
    await waitFor(() => expect(view.getByTestId('approval-body-mismatch')).toBeTruthy());
    expect(view.getAllByTestId('approval-body-mismatch')).toHaveLength(1);
    expect(view.queryByTestId('approval-card-mismatch')).toBeNull();
    expect(view.getByTestId('approval-approve').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('502 发送失败：提示后刷新列表', async () => {
    const fake = fakeClient([makeApproval()]);
    fake.approveApproval.mockRejectedValueOnce(new UnifoldApiError('ERR_APPROVAL_SEND_FAILED', 'smtp down', 502));
    const view = await approveOnce(fake);

    await waitFor(() => expect(view.getByText('已批准，但邮件发送失败，请稍后在发信记录中查看原因。')).toBeTruthy());
    await waitFor(() => expect(fake.listApprovals.mock.calls.length).toBeGreaterThan(1));
  });

  it('429 限流：提示稍后再试，不刷新列表', async () => {
    const fake = fakeClient([makeApproval()]);
    fake.approveApproval.mockRejectedValueOnce(new UnifoldApiError('ERR_RATE_LIMITED', 'slow down', 429));
    const view = await approveOnce(fake);

    await waitFor(() => expect(view.getByText('操作过于频繁，请稍后再试。')).toBeTruthy());
    expect(fake.listApprovals).toHaveBeenCalledTimes(1);
  });
});
