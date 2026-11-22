/**
 * 写信页回归（M9-T08）：发件身份过滤、回复/转发的默认收件人与引用、草稿幂等自动保存、
 * 发信请求体与返回拦截。
 *
 * 全部走注入的内存假客户端：不连网、不碰 SMTP/IMAP，也不打印任何凭据。
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StyleSheet } from 'react-native';

import type { Account, MessageDetail, UnifoldClient } from '@unifold/shared';

import { clearSnackbars, SnackbarHost } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light, RADIUS, space } from '../theme/tokens';
import { ComposeScreen, type ComposeScreenProps } from './ComposeScreen';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useNavigation: () => ({ dispatch: jest.fn() }), usePreventRemove: jest.fn() }));
jest.mock('lucide-react-native', () => {
  const icons = ['Check', 'ChevronDown', 'FileText', 'Send', 'X'];
  return Object.fromEntries(icons.map((name) => [name, () => null]));
});

setMobileLocale('zh-CN');

const LIGHT: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

function makeAccount(id: string, email: string, receiveOnly = false): Account {
  return {
    id, user_id: 'u1', email_address: email, display_name: '', color: '#000', provider_code: 'custom',
    auth_type: 'password', imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls',
    imap_username: email, send_imap_id: false, receive_only: receiveOnly,
    smtp_host: 'smtp.example.test', smtp_port: 465, smtp_security: 'tls', smtp_username: email,
    key_version: 1, sync_days: 30, sync_enabled: true, status: 'active', last_error: '',
    last_synced_at: 0, created_at: 0, updated_at: 0,
  };
}

function makeMessage(overrides: Partial<MessageDetail['message']> = {}): MessageDetail {
  return {
    message: {
      id: 'm1', account_id: 'a2', thread_id: 't1', subject: '周报', from_name: 'Ada', from_address: 'ada@example.test',
      to_json: '[{"address":"team@example.test"}]', cc_json: '[{"address":"cc@example.test"}]', bcc_json: '',
      reply_to_json: '[]',
      sent_at: 1_700_000_000, received_at: 1_700_000_000, ...overrides,
    } as MessageDetail['message'],
    body_plain: '原始正文',
    body_html: '',
    attachments: [],
  };
}

function makeClient(accounts: Account[], detail: MessageDetail = makeMessage()): UnifoldClient {
  return {
    listAccounts: jest.fn(async () => ({ accounts, total: accounts.length })),
    getMessage: jest.fn(async () => detail),
    saveDraft: jest.fn(async (request: Record<string, unknown>) => ({
      id: 'd1', user_id: 'u1', account_id: request.account_id, in_reply_to_message_id: request.in_reply_to_message_id ?? '',
      to: request.to ?? [], cc: request.cc ?? [], bcc: request.bcc ?? [], subject: request.subject ?? '',
      body_text: request.body_text ?? '', body_html: '', created_at: 0, updated_at: 0,
    })),
    sendMessage: jest.fn(async () => ({ sent: true, message_id: '<sent@unifold>', answered_message_id: '', skipped_append: false })),
    deleteDraft: jest.fn(async () => ({ deleted: true as const, id: 'd1' })),
    suggestContacts: jest.fn(async () => [{ name: 'Ada', address: 'ada@example.test' }]),
  } as unknown as UnifoldClient;
}

async function renderCompose(client: UnifoldClient, props: Partial<ComposeScreenProps> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return await render(
    <ThemeContext.Provider value={LIGHT}>
      <QueryClientProvider client={queryClient}>
        <ComposeScreen mode="new" client={client} onClose={jest.fn()} {...props} />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
}

const SENDABLE = makeAccount('a1', 'me@example.test');
const RECEIVE_ONLY = makeAccount('a2', 'ro@example.test', true);

beforeEach(() => {
  clearSnackbars();
  jest.clearAllMocks();
});

afterEach(() => { jest.useRealTimers(); });

describe('ComposeScreen：发件身份', () => {
  it('只收不发的邮箱不出现在身份面板，默认选中可发信邮箱', async () => {
    const view = await renderCompose(makeClient([SENDABLE, RECEIVE_ONLY]));
    await waitFor(() => expect(view.getByText('me@example.test')).toBeTruthy());
    await fireEvent.press(view.getByTestId('compose-sender'));
    await waitFor(() => expect(view.getByTestId('sender-option-a1')).toBeTruthy());
    expect(view.queryByTestId('sender-option-a2')).toBeNull();
    expect(view.queryByText('ro@example.test')).toBeNull();
  });
});

describe('ComposeScreen：回复与转发', () => {
  it('回复默认用原信收信邮箱，带 Re: 主题、原发件人与纯文本引用', async () => {
    const client = makeClient([SENDABLE, makeAccount('a2', 'team@example.test')]);
    const view = await renderCompose(client, { mode: 'reply', messageId: 'm1' });
    await waitFor(() => expect(view.getByText('team@example.test')).toBeTruthy());
    expect(view.getByTestId('compose-subject').props.value).toBe('Re: 周报');
    expect(view.getByTestId('compose-body').props.value).toContain('—— 原始邮件 ——');
    expect(view.getByTestId('compose-body').props.value).toContain('原始正文');
    expect(view.getByTestId('compose-to-chip-ada@example.test')).toBeTruthy();
  });

  it('Reply-To 优先；全部回复合并 Reply-To/To/Cc 并排除所有自有邮箱', async () => {
    const client = makeClient([SENDABLE, makeAccount('a2', 'team@example.test')], makeMessage({
      reply_to_json: '[{"address":"support@example.test"}]',
      to_json: '[{"address":"ME@example.test"},{"address":"support@example.test"},{"address":"team@example.test"}]',
      cc_json: '[{"address":"copy@example.test"},{"address":"support@example.test"}]',
    }));
    const view = await renderCompose(client, { mode: 'replyAll', messageId: 'm1' });
    await waitFor(() => expect(view.getByTestId('compose-to-chip-support@example.test')).toBeTruthy());
    expect(view.queryByTestId('compose-to-chip-team@example.test')).toBeNull();
    expect(view.queryByTestId('compose-to-chip-ME@example.test')).toBeNull();
    expect(view.getByTestId('compose-cc-chip-copy@example.test')).toBeTruthy();
    expect(view.getByTestId('compose-bcc')).toBeTruthy();
    expect(view.queryByTestId('compose-cc-chip-support@example.test')).toBeNull();
  });

  it('HTML-only 原信引用会抽出可读纯文本', async () => {
    const client = makeClient([SENDABLE], makeMessage());
    (client.getMessage as jest.Mock).mockResolvedValue({ ...makeMessage(), body_plain: '', body_html: '<p>第一段</p><p>第二段 &amp; 说明</p>' });
    const view = await renderCompose(client, { mode: 'forward', messageId: 'm1' });
    await waitFor(() => expect(view.getByTestId('compose-body').props.value).toContain('第一段'));
    expect(view.getByTestId('compose-body').props.value).toContain('第二段');
  });

  it('原信邮箱只收不发时回退到可发信邮箱', async () => {
    const client = makeClient([SENDABLE, RECEIVE_ONLY], makeMessage({ account_id: 'a2' }));
    const view = await renderCompose(client, { mode: 'reply', messageId: 'm1' });
    await waitFor(() => expect(view.getByText('me@example.test')).toBeTruthy());
    expect(view.queryByText('ro@example.test')).toBeNull();
  });

  it('转发带 Fwd: 主题、空收件人与 forward_of_message_id', async () => {
    const client = makeClient([SENDABLE, makeAccount('a2', 'team@example.test')]);
    const view = await renderCompose(client, { mode: 'forward', messageId: 'm1' });
    await waitFor(() => expect(view.getByTestId('compose-subject').props.value).toBe('Fwd: 周报'));
    expect(view.queryByTestId('compose-to-chip-ada@example.test')).toBeNull();
    await fireEvent.changeText(view.getByTestId('compose-to'), 'ada@example.test');
    await fireEvent(view.getByTestId('compose-to'), 'submitEditing');
    await waitFor(() => expect(view.getByTestId('compose-to-chip-ada@example.test')).toBeTruthy());
    await fireEvent.press(view.getByTestId('compose-send'));
    await waitFor(() => expect(client.sendMessage).toHaveBeenCalledTimes(1));
    expect(client.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      account_id: 'a2', to: ['ada@example.test'], subject: 'Fwd: 周报', forward_of_message_id: 'm1',
    }));
    expect((client.sendMessage as jest.Mock).mock.calls[0][0]).not.toHaveProperty('in_reply_to_message_id');
  });
});

describe('ComposeScreen：草稿自动保存与发送', () => {
  it('停顿后幂等保存草稿，第二次带同一份草稿 id', async () => {
    jest.useFakeTimers();
    const client = makeClient([SENDABLE]);
    const view = await renderCompose(client);
    await waitFor(() => expect(view.getByTestId('compose-body')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('compose-body'), '第一版');
    await act(async () => { jest.advanceTimersByTime(1300); });
    await waitFor(() => expect(client.saveDraft).toHaveBeenCalledTimes(1));
    expect(client.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ account_id: 'a1', body_text: '第一版' }));
    expect((client.saveDraft as jest.Mock).mock.calls[0][0]).not.toHaveProperty('id');
    await fireEvent.changeText(view.getByTestId('compose-body'), '第二版');
    await act(async () => { jest.advanceTimersByTime(1300); });
    await waitFor(() => expect(client.saveDraft).toHaveBeenCalledTimes(2));
    expect((client.saveDraft as jest.Mock).mock.calls[1][0]).toEqual(expect.objectContaining({ id: 'd1', body_text: '第二版' }));
  });

  it('发送请求带上回复关系、收件人与正文，成功后提示并返回', async () => {
    const onClose = jest.fn();
    const client = makeClient([SENDABLE, makeAccount('a2', 'team@example.test')]);
    const view = await renderCompose(client, { mode: 'reply', messageId: 'm1', onClose });
    await waitFor(() => expect(view.getByTestId('compose-send')).toBeTruthy());
    await fireEvent.press(view.getByTestId('compose-send'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(client.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      account_id: 'a2', to: ['ada@example.test'], subject: 'Re: 周报', in_reply_to_message_id: 'm1',
    }));
    expect(view.getByText('已发送')).toBeTruthy();
  });

  it('没有收件人时不发信，只提示补收件人', async () => {
    const client = makeClient([SENDABLE]);
    const view = await renderCompose(client);
    await waitFor(() => expect(view.getByTestId('compose-send')).toBeTruthy());
    expect(view.getByTestId('compose-send').props.accessibilityState.disabled).toBe(true);
    expect(view.queryByTestId('compose-cc')).toBeNull();
    expect(view.queryByTestId('compose-bcc')).toBeNull();
    expect(client.sendMessage).not.toHaveBeenCalled();
  });

  it('带抄送的草稿自动展开，折叠后仍按原地址发送', async () => {
    const client = makeClient([SENDABLE]);
    const draft = await client.saveDraft({ account_id: 'a1', to: ['ada@example.test'], cc: ['copy@example.test'] });
    client.listDrafts = jest.fn(async () => ({ drafts: [draft], total: 1 }));
    const view = await renderCompose(client, { draftId: draft.id });
    await waitFor(() => expect(view.getByTestId('compose-cc-chip-copy@example.test')).toBeTruthy());
    expect(view.getByTestId('compose-bcc')).toBeTruthy();
    await fireEvent.press(view.getByTestId('compose-toggle-cc-bcc'));
    expect(view.queryByTestId('compose-cc')).toBeNull();
    expect(view.queryByTestId('compose-bcc')).toBeNull();
    await fireEvent.press(view.getByTestId('compose-send'));
    await waitFor(() => expect(client.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ cc: ['copy@example.test'], draft_id: draft.id })));
  });

  it('发送前提交未失焦的抄送输入；无效逗号项保留并阻止请求', async () => {
    const client = makeClient([SENDABLE, makeAccount('a2', 'team@example.test')]);
    const view = await renderCompose(client, { mode: 'reply', messageId: 'm1' });
    await waitFor(() => expect(view.getByTestId('compose-toggle-cc-bcc')).toBeTruthy());
    expect(view.queryByTestId('compose-cc')).toBeNull();
    expect(view.queryByTestId('compose-bcc')).toBeNull();
    await fireEvent.press(view.getByTestId('compose-toggle-cc-bcc'));
    await fireEvent.changeText(view.getByTestId('compose-cc'), 'bad-address,');
    await fireEvent.press(view.getByTestId('compose-send'));
    expect(client.sendMessage).not.toHaveBeenCalled();
    expect(view.getByTestId('compose-cc').props.value).toContain('bad-address');
    await fireEvent.changeText(view.getByTestId('compose-cc'), 'copy@example.test');
    await fireEvent.press(view.getByTestId('compose-send'));
    await waitFor(() => expect(client.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ cc: ['copy@example.test'] })));
  });
});

describe('ComposeScreen：收件人芯片与补全', () => {
  it('逗号落成芯片，非法地址就地提示', async () => {
    const view = await renderCompose(makeClient([SENDABLE]));
    await waitFor(() => expect(view.getByTestId('compose-to')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('compose-to'), 'ada@example.test,');
    await waitFor(() => expect(view.getByTestId('compose-to-chip-ada@example.test')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('compose-to'), 'not-an-address,');
    await waitFor(() => expect(view.getByText('「not-an-address」不是有效的邮箱地址')).toBeTruthy());
  });

  it('停顿后拉联系人建议，点建议落成芯片', async () => {
    jest.useFakeTimers();
    const client = makeClient([SENDABLE]);
    const view = await renderCompose(client);
    await waitFor(() => expect(view.getByTestId('compose-to')).toBeTruthy());
    await fireEvent(view.getByTestId('compose-to'), 'focus');
    await fireEvent.changeText(view.getByTestId('compose-to'), 'ad');
    await act(async () => { jest.advanceTimersByTime(400); });
    await waitFor(() => expect(client.suggestContacts).toHaveBeenCalledWith('ad', 5));
    await waitFor(() => expect(view.getByTestId('compose-to-suggestion-ada@example.test')).toBeTruthy());
    await fireEvent(view.getByTestId('compose-to-suggestion-ada@example.test'), 'pressIn');
    await waitFor(() => expect(view.getByTestId('compose-to-chip-ada@example.test')).toBeTruthy());
  });
});

describe('ComposeScreen：返回拦截', () => {
  it('没改动时直接放行，有改动时弹保存/放弃确认', async () => {
    const client = makeClient([SENDABLE]);
    const view = await renderCompose(client);
    await waitFor(() => expect(view.getByText('me@example.test')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('compose-body'), '改一下');
    const hook = jest.requireMock('@react-navigation/native').usePreventRemove as jest.Mock;
    const callback = hook.mock.calls.at(-1)?.[1] as ((event: { data: { action: { type: string } } }) => void);
    await act(async () => callback({ data: { action: { type: 'GO_BACK' } } }));
    await waitFor(() => expect(view.getByTestId('compose-exit-dialog')).toBeTruthy());
    await fireEvent.press(view.getByText('保存草稿'));
    await waitFor(() => expect(client.saveDraft).toHaveBeenCalledTimes(1));
  });
});

describe('ComposeScreen：顶栏', () => {
  it('发送按钮是品牌主色实心 M3 按钮，禁用态 38% 不透明度，右侧留白不贴边', async () => {
    const view = await renderCompose(makeClient([SENDABLE]));
    await waitFor(() => expect(view.getByTestId('compose-send')).toBeTruthy());

    const send = StyleSheet.flatten(view.getByTestId('compose-send').props.style) as Record<string, unknown>;
    expect(send.backgroundColor).toBe(light.primary);
    expect(send.opacity).toBe(0.38);
    expect(send.height).toBe(40);
    expect(send.borderRadius).toBe(RADIUS);

    const bar = StyleSheet.flatten(view.getByTestId('compose-appbar').props.style) as Record<string, unknown>;
    // 测试里的安全区是 0，右侧仍留 12dp，按钮不压到分隔线与屏幕边缘。
    expect(bar.paddingRight).toBe(space.md);
    expect(bar.minHeight).toBe(56);
  });
});
