import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { ApprovalDetail, ApprovalListItem, UnifoldClient } from '@unifold/shared';

import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { ApprovalItemCard, type ApprovalItemCardProps } from './ApprovalItemCard';
import { SnackbarHost, clearSnackbars } from './SnackbarHost';

// SafeAreaProvider 依赖原生模块，测试里用官方 jest mock 提供固定的 insets / frame。
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({
  Check: () => null,
  ChevronDown: () => null,
  ChevronUp: () => null,
  ShieldAlert: () => null,
}));
// 审批全文用 WebView 渲染 HTML；jest 里没有原生模块，换成普通 View。
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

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

function fakeClient(item: ApprovalListItem, detail: Partial<ApprovalDetail> = {}) {
  const getApproval = jest.fn(async () => makeDetail(item, detail));
  const onDecide = jest.fn();
  return { client: { getApproval } as unknown as UnifoldClient, getApproval, onDecide };
}

async function renderCard(props: Partial<ApprovalItemCardProps> & { item: ApprovalListItem }, extra: Record<string, unknown> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const base = {
    busy: null, locked: false, mismatched: false, onDecide: jest.fn(), ...props,
  } as ApprovalItemCardProps;
  return await render(
    <ThemeContext.Provider value={theme}>
      <QueryClientProvider client={queryClient}>
        <ApprovalItemCard {...base} {...extra} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

beforeEach(() => clearSnackbars());

describe('ApprovalItemCard 批准闸门', () => {
  it('未读时没有任何 prop 能预弹二次确认，批准按钮保持可用但点了只展开全文', async () => {
    const item = makeApproval();
    const fake = fakeClient(item);
    // 旧版 initialConfirm 旁路已删除：硬塞这个 prop 也不会先弹确认框。
    const view = await renderCard({ item, client: fake.client }, { initialConfirm: 'approve' });

    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    expect(view.queryByTestId('approval-confirm-dialog')).toBeNull();
    expect(view.getByTestId('approval-approve').props.accessibilityState).toMatchObject({ disabled: false });

    await fireEvent.press(view.getByTestId('approval-approve'));

    await waitFor(() => expect(view.getByTestId('approval-read-confirm')).toBeTruthy());
    expect(view.queryByTestId('approval-confirm-dialog')).toBeNull();
    expect(fake.onDecide).not.toHaveBeenCalled();
  });
});

describe('ApprovalItemCard 内容不一致', () => {
  it('卡片顶部不再重复警告，只在详情顶部留一条', async () => {
    const item = makeApproval();
    const fake = fakeClient(item, { body_mismatch: true });
    const view = await renderCard({ item, client: fake.client, initialExpanded: true });

    await waitFor(() => expect(view.getByTestId('approval-body-mismatch')).toBeTruthy());
    expect(view.queryByTestId('approval-card-mismatch')).toBeNull();
    expect(view.getAllByTestId('approval-body-mismatch')).toHaveLength(1);
    expect(view.getAllByText(/内容不一致/)).toHaveLength(1);
    expect(view.getByTestId('approval-approve').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('收起时用一句短说明代替警告条，不重复警告原文', async () => {
    const item = makeApproval();
    const fake = fakeClient(item);
    const view = await renderCard({ item, client: fake.client, mismatched: true });

    await waitFor(() => expect(view.getByTestId('approval-card-ap1')).toBeTruthy());
    expect(view.queryByTestId('approval-body-mismatch')).toBeNull();
    expect(view.getByTestId('approval-hint').props.children).toBe('内容不一致，无法批准');
    expect(view.getByTestId('approval-approve').props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe('ApprovalItemCard 收件人地址', () => {
  it('每个地址单独成块、禁止断行，并给读屏完整地址', async () => {
    const item = makeApproval({
      to: ['team@example.test', 'boss@example.test'],
      cc: ['cc@example.test'],
      bcc: ['secret@example.test'],
    });
    const fake = fakeClient(item);
    const view = await renderCard({ item, client: fake.client });

    await waitFor(() => expect(view.getByTestId('approval-card-recipients')).toBeTruthy());
    const list = view.getByTestId('approval-card-recipients');
    expect(list.props.children).toHaveLength(4);
    for (const address of ['team@example.test', 'boss@example.test', 'cc@example.test', 'secret@example.test']) {
      const node = view.getByText(address, { exact: true });
      expect(node.props.numberOfLines).toBe(1);
      expect(node.props.ellipsizeMode).toBe('middle');
      expect(node.props.accessibilityLabel).toBe(address);
      // M9-FIX3b：安卓 TextView 可选中时不画省略号，地址行一律不可选中。
      expect(node.props.selectable).not.toBe(true);
    }
  });

  it('长地址（1.3 倍字号）单行中间省略，读屏念全址，绝不硬截尾', async () => {
    const long = 'team-engineering-all-hands@example.test';
    const item = makeApproval({ to: [long], cc: [], bcc: [] });
    const fake = fakeClient(item);
    const view = await renderCard({ item, client: fake.client });

    await waitFor(() => expect(view.getByTestId('approval-card-recipients')).toBeTruthy());
    const node = view.getByText(long, { exact: true });
    expect(node.props.numberOfLines).toBe(1);
    expect(node.props.ellipsizeMode).toBe('middle');
    expect(node.props.accessibilityLabel).toBe(long);
    // 由父容器约束宽度、自己算省略，而不是溢出后被父级硬裁成「…all-hands@example」。
    expect(StyleSheet.flatten(node.props.style)).toMatchObject({ flexShrink: 1 });

    // 发件邮箱行同样中间省略 + 全址读屏。
    const from = view.getByText('ada@example.test', { exact: true });
    expect(from.props.ellipsizeMode).toBe('middle');
    expect(from.props.accessibilityLabel).toBe('ada@example.test');
    expect(from.props.selectable).not.toBe(true);
  });

  it('展开全文后的收件人地址同样不可选中（否则省略号失效）', async () => {
    const long = 'team-engineering-all-hands@example.test';
    const item = makeApproval({ to: [long], cc: ['ops-weekly-digest@example.test'], bcc: [] });
    const fake = fakeClient(item);
    const view = await renderCard({ item, client: fake.client, initialExpanded: true });

    await waitFor(() => expect(view.getByTestId('approval-recipients-to')).toBeTruthy());
    for (const [group, address] of [
      ['approval-recipients-to', long],
      ['approval-recipients-cc', 'ops-weekly-digest@example.test'],
    ] as const) {
      const node = within(view.getByTestId(group)).getByText(address, { exact: true });
      expect(node.props.numberOfLines).toBe(1);
      expect(node.props.ellipsizeMode).toBe('middle');
      expect(node.props.accessibilityLabel).toBe(address);
      expect(node.props.selectable).not.toBe(true);
    }
  });
});
