import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';

import { UnifoldApiError, type ApprovalListItem, type MessageSummary, type UnifoldClient } from '@unifold/shared';

import {
  approvalDeepLink, approvalNotificationText, mailNotificationText, redactOtp, threadDeepLink,
} from '../hooks/useMobileRealtime';
import { setMobileLocale } from '../i18n/mobileI18n';
import { isNotificationDeepLink } from '../navigation/types';
import {
  BACKGROUND_POLL_TASK, NOTIFICATION_ACCENT, currentMobileNotificationPermission, registerMobileBackgroundPoll,
  registerMobileNotificationChannels, requestMobileNotificationPermission, resetMobileNotifications, runBackgroundPoll,
  unregisterMobileBackgroundPoll,
} from './mobileNotifications';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 5, HIGH: 6 },
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(async () => 'n1'),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => true),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => false),
}));
jest.mock('expo-background-fetch', () => ({
  BackgroundFetchStatus: { Available: 3 },
  BackgroundFetchResult: { NoData: 1, NewData: 2, Failed: 3 },
  getStatusAsync: jest.fn(async () => 3),
  registerTaskAsync: jest.fn(async () => undefined),
  unregisterTaskAsync: jest.fn(async () => undefined),
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void store.delete(key)),
  };
});

// lucide 只发 ESM，jest 默认不转 node_modules；本测试不渲染图标，全部换成空组件。
jest.mock('lucide-react-native', () => ({
  ClipboardCheck: () => null,
  Inbox: () => null,
  LayoutDashboard: () => null,
  Settings: () => null,
}));

setMobileLocale('zh-CN');

const channelSpy = Notifications.setNotificationChannelAsync as jest.Mock;
const permissionsSpy = Notifications.getPermissionsAsync as jest.Mock;
const requestSpy = Notifications.requestPermissionsAsync as jest.Mock;
const dismissSpy = Notifications.dismissAllNotificationsAsync as jest.Mock;
const secureStore = (SecureStore as unknown as { __store: Map<string, string> }).__store;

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
    body_preview: 'BODY-SECRET-正文不该出现在通知里',
    token_id: 't1',
    token_name: '助手令牌',
    token_prefix: 'gy_pat_abcd',
    created_at: 1,
    reviewed_at: 0,
    sent_at: 0,
    error_message: '',
    ...overrides,
  };
}

function makeMessage(overrides: Partial<MessageSummary> = {}): MessageSummary {
  return {
    id: 'm1',
    user_id: 'u1',
    account_id: 'a1',
    folder_id: 'f1',
    remote_uid: 1,
    modseq: 1,
    message_id: '<m1@example.test>',
    x_gm_msgid: '',
    x_gm_thrid: '',
    thread_id: 'th1',
    in_reply_to: '',
    references_header: '',
    subject: '会议改到周四',
    from_name: 'Ada',
    from_address: 'ada@example.test',
    to_json: '[]',
    cc_json: '[]',
    bcc_json: '[]',
    reply_to_json: '[]',
    snippet: 'SNIPPET-SECRET-摘要不该出现在通知里',
    body_fetched: true,
    is_read: false,
    is_starred: false,
    is_answered: false,
    is_draft: false,
    has_attachments: false,
    attachment_names: '',
    size_bytes: 100,
    sent_at: 1,
    received_at: 1,
    created_at: 1,
    updated_at: 1,
    locations: [{ account_id: 'a1', folder_id: 'f1', folder_role: 'inbox' }],
    thread_count: 1,
    ...overrides,
  };
}

function makeClient(approvals: ApprovalListItem[], messages: MessageSummary[]): UnifoldClient {
  return {
    listApprovals: jest.fn(async () => ({ approvals })),
    listMessages: jest.fn(async () => ({ messages, next_cursor: '', total: messages.length })),
  } as unknown as UnifoldClient;
}

const session = { serverUrl: 'https://mail.example.test', accessToken: 'token', username: 'ada' };
const otherSession = { ...session, username: 'grace' };

beforeEach(() => {
  jest.clearAllMocks();
  secureStore.clear();
  channelSpy.mockResolvedValue(null);
  dismissSpy.mockResolvedValue(undefined);
});

describe('通知渠道与权限', () => {
  it('注册两条渠道：审批 HIGH、邮件 DEFAULT，强调色为钴蓝', async () => {
    await registerMobileNotificationChannels();
    expect(channelSpy).toHaveBeenCalledTimes(2);
    expect(channelSpy.mock.calls[0][0]).toBe('approvals_urgent');
    expect(channelSpy.mock.calls[0][1]).toMatchObject({ importance: 6, lightColor: NOTIFICATION_ACCENT });
    expect(channelSpy.mock.calls[1][0]).toBe('mail_new');
    expect(channelSpy.mock.calls[1][1]).toMatchObject({ importance: 5, lightColor: NOTIFICATION_ACCENT });
  });

  it('权限未决定时可询问，拒绝后不再询问', async () => {
    permissionsSpy.mockResolvedValueOnce({ granted: false, canAskAgain: true });
    await expect(currentMobileNotificationPermission()).resolves.toBe('undetermined');
    permissionsSpy.mockResolvedValueOnce({ granted: false, canAskAgain: false });
    await expect(currentMobileNotificationPermission()).resolves.toBe('denied');
  });

  it('用户授权后才注册后台轮询', async () => {
    requestSpy.mockResolvedValue({ granted: true, canAskAgain: true });
    await expect(requestMobileNotificationPermission()).resolves.toBe(true);
    const taskManager = jest.requireMock('expo-task-manager') as { isTaskRegisteredAsync: jest.Mock };
    expect(taskManager.isTaskRegisteredAsync).toHaveBeenCalledWith(BACKGROUND_POLL_TASK);
    const background = jest.requireMock('expo-background-fetch') as { registerTaskAsync: jest.Mock };
    expect(background.registerTaskAsync).toHaveBeenCalledWith(
      BACKGROUND_POLL_TASK,
      expect.objectContaining({ minimumInterval: 900, stopOnTerminate: false, startOnBoot: true }),
    );
  });

  it('后台调度不可用时不抛错', async () => {
    const background = jest.requireMock('expo-background-fetch') as { getStatusAsync: jest.Mock };
    background.getStatusAsync.mockResolvedValueOnce(1);
    await expect(registerMobileBackgroundPoll()).resolves.toBeUndefined();
    await expect(unregisterMobileBackgroundPoll()).resolves.toBeUndefined();
  });
});

describe('后台轮询去重', () => {
  it('首次只记基线，相同 id 不重复通知，新 id 才通知', async () => {
    const notify = jest.fn(async (..._args: unknown[]) => undefined);
    const first = makeClient([makeApproval()], [makeMessage()]);
    await expect(runBackgroundPoll({ loadSession: async () => session, createClient: () => first, notify })).resolves.toBe('baseline');
    expect(notify).not.toHaveBeenCalled();

    await expect(runBackgroundPoll({ loadSession: async () => session, createClient: () => first, notify })).resolves.toBe('none');
    expect(notify).not.toHaveBeenCalled();

    const next = makeClient([makeApproval({ id: 'ap2' })], [makeMessage()]);
    await expect(runBackgroundPoll({ loadSession: async () => session, createClient: () => next, notify })).resolves.toBe('new');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toMatchObject({ channelId: 'approvals_urgent', url: approvalDeepLink('ap2') });
  });

  it('去重表按服务器地址 + 用户名隔离，切换账号不串通知', async () => {
    const notify = jest.fn(async (..._args: unknown[]) => undefined);
    const client = makeClient([makeApproval()], [makeMessage()]);
    await expect(runBackgroundPoll({ loadSession: async () => session, createClient: () => client, notify })).resolves.toBe('baseline');
    await expect(runBackgroundPoll({ loadSession: async () => otherSession, createClient: () => client, notify })).resolves.toBe('baseline');
    expect(notify).not.toHaveBeenCalled();
    const next = makeClient([makeApproval({ id: 'ap2' })], [makeMessage()]);
    await expect(runBackgroundPoll({ loadSession: async () => otherSession, createClient: () => next, notify })).resolves.toBe('new');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('没有会话时不拉接口', async () => {
    const client = makeClient([], []);
    await expect(runBackgroundPoll({ loadSession: async () => null, createClient: () => client })).resolves.toBe('unauthenticated');
    expect(client.listApprovals).not.toHaveBeenCalled();
  });

  it('401 静默停跑，不弹通知', async () => {
    const client = makeClient([], []);
    (client.listApprovals as jest.Mock).mockRejectedValue(new UnifoldApiError('UNAUTHORIZED', 'no', 401));
    const notify = jest.fn(async (..._args: unknown[]) => undefined);
    await expect(runBackgroundPoll({ loadSession: async () => session, createClient: () => client, notify })).resolves.toBe('unauthenticated');
    expect(notify).not.toHaveBeenCalled();
  });

  it('网络失败返回 failed 交给系统重试', async () => {
    const client = makeClient([], []);
    (client.listMessages as jest.Mock).mockRejectedValue(new Error('offline'));
    await expect(runBackgroundPoll({ loadSession: async () => session, createClient: () => client })).resolves.toBe('failed');
  });

  it('拉取期间登出则不再发通知', async () => {
    const notify = jest.fn(async (..._args: unknown[]) => undefined);
    const client = makeClient([makeApproval()], [makeMessage()]);
    await runBackgroundPoll({ loadSession: async () => session, createClient: () => client, notify });
    const loadSession = jest.fn().mockResolvedValueOnce(session).mockResolvedValueOnce(null);
    const next = makeClient([makeApproval({ id: 'ap2' })], [makeMessage()]);
    await expect(runBackgroundPoll({ loadSession, createClient: () => next, notify })).resolves.toBe('unauthenticated');
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('登出清理', () => {
  it('注销任务、清去重表与提示标记、撤掉通知栏', async () => {
    await resetMobileNotifications();
    const secure = SecureStore as unknown as { deleteItemAsync: jest.Mock };
    expect(secure.deleteItemAsync).toHaveBeenCalledWith('unifold.notified.v1');
    expect(secure.deleteItemAsync).toHaveBeenCalledWith('unifold.notifications.prompted.v1');
    expect(dismissSpy).toHaveBeenCalled();
  });
});

describe('通知文案不含敏感内容', () => {
  it('新邮件只放发件人与主题', () => {
    const content = mailNotificationText(makeMessage());
    expect(content).toMatchObject({ title: 'Ada', body: '会议改到周四' });
    expect(JSON.stringify(content)).not.toContain('SNIPPET-SECRET');
  });

  it('待审批只放邮箱与主题，不含正文摘要与令牌', () => {
    const content = approvalNotificationText(makeApproval());
    expect(content.body).toContain('ada@example.test');
    expect(content.body).toContain('周报：本周进展');
    const text = JSON.stringify(content);
    expect(text).not.toContain('BODY-SECRET');
    expect(text).not.toContain('gy_pat_abcd');
  });

  it('缺主题与发件人时用词典兜底', () => {
    expect(mailNotificationText(makeMessage({ subject: '', from_name: '', from_address: '' })).body).toBe('（无主题）');
    expect(mailNotificationText(makeMessage({ subject: '', from_name: '', from_address: '' })).title).toBe('（未知发件人）');
  });

  it('主题里的验证码先脱敏', () => {
    expect(redactOtp('验证码 482913')).toBe('验证码 ••••');
    expect(redactOtp('Your code is AB12CD')).toBe('Your code is ••••');
    expect(redactOtp('订单 20418 已发货')).toBe('订单 •••• 已发货');
    expect(redactOtp('订单 123456789 已发货')).toBe('订单 123456789 已发货');
    expect(mailNotificationText(makeMessage({ subject: '验证码 482913' })).body).not.toContain('482913');
    expect(approvalNotificationText(makeApproval({ subject: 'code: 7788' })).body).not.toContain('7788');
  });
});

describe('深链解析', () => {
  it('生成审批与邮件深链并编码 id', () => {
    expect(approvalDeepLink('ap 1')).toBe('unifold://approvals?approvalId=ap%201');
    expect(threadDeepLink('th/1')).toBe('unifold://thread/th%2F1');
  });

  it('只放行审批卡与对话串两种白名单形态', () => {
    expect(isNotificationDeepLink('unifold://approvals?approvalId=ap1')).toBe(true);
    expect(isNotificationDeepLink('unifold://thread/th1')).toBe(true);
    expect(isNotificationDeepLink('unifold://approvals')).toBe(false);
    expect(isNotificationDeepLink('unifold://approvals?approvalId=ap1&next=evil')).toBe(false);
    expect(isNotificationDeepLink('unifold://thread/')).toBe(false);
    expect(isNotificationDeepLink('unifold://thread/th1/extra')).toBe(false);
    expect(isNotificationDeepLink('unifold://settings')).toBe(false);
    expect(isNotificationDeepLink('https://evil.test')).toBe(false);
    expect(isNotificationDeepLink('unifold://thread/th%2F1')).toBe(false);
    expect(isNotificationDeepLink(null)).toBe(false);
  });
});
