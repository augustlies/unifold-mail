import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UnifoldApiError, type AIProfileList, type AISettings, type SenderRule, type SystemStatusPayload, type UnifoldClient } from '@unifold/shared';
import { useAuthStore } from '../auth/authStore';
import { SnackbarHost, clearSnackbars } from '../components/SnackbarHost';
import { setMobileLocale } from '../i18n/mobileI18n';
import { purgeLocalMailCache, resetLocalMailCache } from '../offline/queryPersistence';
import { m3Light, m3Dark } from '../theme/m3Tokens';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { SettingsScreen, type SettingsSectionId } from './SettingsScreen';
import { SettingsDetailsScreen } from './settings/SettingsDetailsScreen';
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-status-bar', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { StatusBar: ({ style }: { style?: string }) => react.createElement(View, { testID: 'status-bar', accessibilityValue: { text: style } }) };
});
jest.mock('lucide-react-native', () => ({ X: () => null, Mail: () => null, Shield: () => null, Palette: () => null, Bell: () => null,
  Sparkles: () => null, KeyRound: () => null, FileText: () => null, Database: () => null, Info: () => null, ChevronRight: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));
jest.mock('expo-linking', () => ({ openURL: jest.fn(async () => undefined) }));
jest.mock('../notifications/mobileNotifications', () => ({
  currentMobileNotificationPermission: jest.fn(async () => 'undetermined'),
  requestMobileNotificationPermission: jest.fn(async () => true),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../offline/queryPersistence', () => ({ purgeLocalMailCache: jest.fn(async () => undefined), resetLocalMailCache: jest.fn(async () => undefined) }));
setMobileLocale('zh-CN');

const STATUS: SystemStatusPayload = {
  status: 'ok',
  database: { status: 'ok', journal_mode: 'wal' },
  alloc_mb: 12,
  sys_mb: 30,
  master_key_unbacked_up: true,
};

const AI_SETTINGS: AISettings = {
  classify: { configured: true, provider: 'openai', preset: '', base_url: '', model: 'gpt-4o-mini', key_hint: '…abcd' },
  translate: { configured: false, provider: '', preset: '', base_url: '', model: '', key_hint: '' },
  classify_enabled: true,
  daily_limit: 0,
  used_today: 7,
};

const PROFILES: AIProfileList = {
  group: 'classify',
  active_id: 'p1',
  profiles: [
    {
      id: 'p1', name: '工作', provider: 'openai', preset: '', base_url: '', model: 'gpt-4o-mini',
      key_hint: '…abcd', last_test: null, created_at: 0, updated_at: 0,
    },
    {
      id: 'p2', name: '省钱', provider: 'openai', preset: '', base_url: '', model: 'gpt-4o-mini',
      key_hint: '…abcd', last_test: null, created_at: 0, updated_at: 0,
    },
  ],
};

const RULES: SenderRule[] = [
  { id: 'r1', from_address: 'news@example.test', target: 'promo', created_at: 0, updated_at: 0 },
];

const RECOVERY_CODES = [
  '7F3K-9Q2M', 'B8XD-4LTP', 'M2RV-6HNC', 'Q9WA-1J5Z',
  'C4PN-8TKR', 'V6YB-3DQS', 'H5ZM-7XFG', 'K1LT-2WPE',
];

interface FakeClient {
  client: UnifoldClient;
  updatePreferences: jest.Mock;
  ackMasterKeyBackup: jest.Mock;
  setupTOTP: jest.Mock;
  enableTOTP: jest.Mock;
  changePassword: jest.Mock;
  deleteSenderRule: jest.Mock;
  activateAIProfile: jest.Mock;
}

function fakeClient(): FakeClient {
  const updatePreferences = jest.fn(async () => ({ locale: 'en-US', sidebar_order: [] }));
  const ackMasterKeyBackup = jest.fn(async () => ({ acknowledged: true }));
  const setupTOTP = jest.fn(async () => ({
    secret: 'JBSWY3DPEHPK3PXP',
    otpauth_uri: 'otpauth://totp/Unifold:ada?secret=JBSWY3DPEHPK3PXP&issuer=Unifold',
    setup_ticket: 'ticket',
  }));
  const changePassword = jest.fn(async () => ({ password_changed: true }));
  const deleteSenderRule = jest.fn(async (id: string) => ({ deleted: true as const, id }));
  const enableTOTP = jest.fn(async () => ({ totp_enabled: true, recovery_codes: RECOVERY_CODES }));
  const activateAIProfile = jest.fn(async (id: string) => ({ ...PROFILES, active_id: id }));
  const client = {
    getPreferences: jest.fn(async () => ({ locale: 'zh-CN', sidebar_order: [] })),
    updatePreferences,
    systemStatus: jest.fn(async () => STATUS),
    ackMasterKeyBackup,
    setupTOTP,
    enableTOTP,
    disableTOTP: jest.fn(),
    changeUsername: jest.fn(),
    changePassword,
    revokeAllSessions: jest.fn(),
    getAISettings: jest.fn(async () => AI_SETTINGS),
    listAIProfiles: jest.fn(async (group: 'classify' | 'translate') => group === 'classify' ? PROFILES : { group, active_id: '', profiles: [] }),
    activateAIProfile,
    listSenderRules: jest.fn(async () => RULES),
    deleteSenderRule,
  } as unknown as UnifoldClient;
  return { client, updatePreferences, ackMasterKeyBackup, setupTOTP, enableTOTP, changePassword, deleteSenderRule, activateAIProfile };
}

function makeTheme(setMode: (mode: 'system' | 'light' | 'cream' | 'dark') => void): ThemeContextValue {
  return { mode: 'light', scheme: 'light', colors: light, m3Colors: m3Light, reduceMotion: false, setMode };
}

async function renderSettings(fake: FakeClient, setMode = jest.fn(), section: SettingsSectionId = 'security') {
  // mutations.gcTime=0：否则 useMutation 会在缓存里挂 5 分钟定时器，jest 进程退不出去。
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const view = await render(
    <ThemeContext.Provider value={makeTheme(setMode)}>
      <QueryClientProvider client={queryClient}>
        <SettingsDetailsScreen section={section} client={fake.client} serverUrl="https://mail.example.test" username="ada" />
        <SnackbarHost />
      </QueryClientProvider>
    </ThemeContext.Provider>,
  );
  return { view, setMode };
}

beforeEach(() => {
  clearSnackbars();
  jest.restoreAllMocks();
  // 每个用例都从「清缓存成功」开始：调用记录与一次性实现不跨用例累积。
  (purgeLocalMailCache as jest.Mock).mockReset().mockImplementation(async () => undefined);
});
afterEach(() => setMobileLocale('zh-CN'));

describe('SettingsScreen 概览', () => {
  it('展示安全分组的主密钥警告与账户安全控件', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('master-key-warning')).toBeTruthy());
    expect(view.getByTestId('account-security-section')).toBeTruthy();
    expect(view.queryByTestId('theme-system')).toBeNull();
    expect(view.queryByTestId('ai-and-rules-section')).toBeNull();
    expect((fake.client.systemStatus as jest.Mock)).toHaveBeenCalledTimes(1);
  });

  it('切换外观立即调用 setMode', async () => {
    const fake = fakeClient();
    const { view, setMode } = await renderSettings(fake, jest.fn(), 'appearance');
    await waitFor(() => expect(view.getByTestId('theme-dark')).toBeTruthy());
    fireEvent.press(view.getByTestId('theme-dark'));
    expect(setMode).toHaveBeenCalledWith('dark');
  });

  it('切换语言立即改界面并同步 updatePreferences', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake, jest.fn(), 'appearance');
    fireEvent.press(view.getByTestId('locale-en-US'));
    await waitFor(() => expect(fake.updatePreferences).toHaveBeenCalledWith({ locale: 'en-US' }));
    await waitFor(() => expect(view.getByText('Appearance')).toBeTruthy());
  });

  it('主密钥未备份时确认按钮调用 ackMasterKeyBackup', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('master-key-ack')).toBeTruthy());
    fireEvent.press(view.getByTestId('master-key-ack'));
    await waitFor(() => expect(fake.ackMasterKeyBackup).toHaveBeenCalledTimes(1));
  });
});

describe('SettingsScreen 两步验证', () => {
  it('未启用时打开面板展示手动密钥，关闭后收起', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('totp-manage')).toBeTruthy());
    fireEvent.press(view.getByTestId('totp-manage'));
    await waitFor(() => expect(view.getByTestId('totp-sheet')).toBeTruthy());
    expect(fake.setupTOTP).toHaveBeenCalledTimes(1);
    expect(view.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
    fireEvent.press(view.getByTestId('totp-sheet-close'));
    await waitFor(() => expect(view.queryByTestId('totp-sheet')).toBeNull());
  });

  it('输入 6 位码启用后一次性展示 8 个恢复码', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('totp-manage')).toBeTruthy());
    await fireEvent.press(view.getByTestId('totp-manage'));
    await waitFor(() => expect(view.getByTestId('totp-code')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('totp-code'), '123456');
    await fireEvent.press(view.getByTestId('totp-enable'));
    await waitFor(() => expect(fake.enableTOTP).toHaveBeenCalledWith({ setup_ticket: 'ticket', code: '123456' }));
    const grid = await waitFor(() => view.getByTestId('totp-recovery-codes'));
    expect(within(grid).getAllByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)).toHaveLength(8);
  });
});

describe('SettingsScreen 危险操作', () => {
  it('登出所有设备先弹二次确认，取消后不调接口', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('revoke-all')).toBeTruthy());
    fireEvent.press(view.getByTestId('revoke-all'));
    await waitFor(() => expect(view.getByTestId('revoke-all-dialog')).toBeTruthy());
    fireEvent.press(view.getByTestId('revoke-all-cancel'));
    await waitFor(() => expect(view.queryByTestId('revoke-all-dialog')).toBeNull());
    expect(fake.client.revokeAllSessions).not.toHaveBeenCalled();
  });

  it('两次新密码不一致时本地拦截，不调 changePassword', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('password-submit')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('password-new'), 'a-long-new-password');
    await fireEvent.changeText(view.getByTestId('password-confirm'), 'another-password');
    await fireEvent.press(view.getByTestId('password-submit'));
    await waitFor(() => expect(view.getByText('两次输入的新密码不一致')).toBeTruthy());
    expect(fake.changePassword).not.toHaveBeenCalled();
  });

  it('登出所有设备确认成功后先清内存与磁盘缓存再登出', async () => {
    const fake = fakeClient();
    const order: string[] = [];
    (purgeLocalMailCache as jest.Mock).mockImplementationOnce(async () => { order.push('purge'); });
    const logout = jest.spyOn(useAuthStore.getState(), 'logout').mockImplementation(async () => { order.push('logout'); });
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('revoke-all')).toBeTruthy());
    await fireEvent.press(view.getByTestId('revoke-all'));
    await waitFor(() => expect(view.getByTestId('revoke-all-confirm')).toBeTruthy());
    await fireEvent.press(view.getByTestId('revoke-all-confirm'));
    await waitFor(() => expect(fake.client.revokeAllSessions).toHaveBeenCalledTimes(1));
    // 清缓存在前、logout 在后：反过来旧用户的内存缓存会被节流写入重新落盘。
    expect(order).toEqual(['purge', 'logout']);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('登出所有设备接口报错时不清缓存也不登出', async () => {
    const fake = fakeClient();
    (fake.client.revokeAllSessions as jest.Mock).mockRejectedValueOnce(new UnifoldApiError('INTERNAL', 'boom', 500));
    const logout = jest.spyOn(useAuthStore.getState(), 'logout').mockResolvedValue(undefined);
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('revoke-all')).toBeTruthy());
    await fireEvent.press(view.getByTestId('revoke-all'));
    await waitFor(() => expect(view.getByTestId('revoke-all-confirm')).toBeTruthy());
    await fireEvent.press(view.getByTestId('revoke-all-confirm'));
    await waitFor(() => expect(view.getByText('操作失败，请稍后再试')).toBeTruthy());
    expect(purgeLocalMailCache).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('改密码成功后先清内存与磁盘缓存再登出', async () => {
    const fake = fakeClient();
    const order: string[] = [];
    (purgeLocalMailCache as jest.Mock).mockImplementationOnce(async () => { order.push('purge'); });
    const logout = jest.spyOn(useAuthStore.getState(), 'logout').mockImplementation(async () => { order.push('logout'); });
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('password-submit')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('password-current'), 'old-password-123');
    await fireEvent.changeText(view.getByTestId('password-new'), 'a-long-new-password');
    await fireEvent.changeText(view.getByTestId('password-confirm'), 'a-long-new-password');
    await fireEvent.press(view.getByTestId('password-submit'));
    await waitFor(() => expect(fake.changePassword).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['purge', 'logout']);
  });

  it('改密码接口报错时不清缓存也不登出', async () => {
    const fake = fakeClient();
    fake.changePassword.mockRejectedValueOnce(new UnifoldApiError('INVALID_CREDENTIALS', 'bad', 403));
    const logout = jest.spyOn(useAuthStore.getState(), 'logout').mockResolvedValue(undefined);
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('password-submit')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('password-current'), 'wrong-password');
    await fireEvent.changeText(view.getByTestId('password-new'), 'a-long-new-password');
    await fireEvent.changeText(view.getByTestId('password-confirm'), 'a-long-new-password');
    await fireEvent.press(view.getByTestId('password-submit'));
    await waitFor(() => expect(view.getByText('当前密码不正确')).toBeTruthy());
    expect(purgeLocalMailCache).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('清除本机缓存走可恢复持久化的 resetLocalMailCache', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake, jest.fn(), 'storage');
    await waitFor(() => expect(view.getByTestId('cache-clear')).toBeTruthy());
    await fireEvent.press(view.getByTestId('cache-clear'));
    await waitFor(() => expect(resetLocalMailCache).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.getByText('本机邮件缓存已清除')).toBeTruthy());
  });

  it('新密码不足 12 位时本地拦截', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake);
    await waitFor(() => expect(view.getByTestId('password-submit')).toBeTruthy());
    await fireEvent.changeText(view.getByTestId('password-new'), 'short');
    await fireEvent.changeText(view.getByTestId('password-confirm'), 'short');
    await fireEvent.press(view.getByTestId('password-submit'));
    await waitFor(() => expect(view.getByText('新密码至少需要 12 个字符')).toBeTruthy());
    expect(fake.changePassword).not.toHaveBeenCalled();
  });

  it('切换 AI 配置调用 activateAIProfile', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake, jest.fn(), 'ai');
    await waitFor(() => expect(view.getByTestId('ai-profile-classify-p2')).toBeTruthy());
    await fireEvent.press(view.getByTestId('ai-profile-classify-p2'));
    await waitFor(() => expect(fake.activateAIProfile).toHaveBeenCalledWith('p2'));
  });

  it('删除发件人规则需要再确认一次', async () => {
    const fake = fakeClient();
    const { view } = await renderSettings(fake, jest.fn(), 'ai');
    await waitFor(() => expect(view.getByTestId('sender-rule-delete-r1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('sender-rule-delete-r1'));
    await waitFor(() => expect(view.getByTestId('sender-rule-confirm-r1')).toBeTruthy());
    await fireEvent.press(view.getByTestId('sender-rule-confirm-r1'));
    await waitFor(() => expect(fake.deleteSenderRule).toHaveBeenCalledWith('r1'));
    await waitFor(() => expect(view.getByText('规则已删除')).toBeTruthy());
  });
});

it('我的目录显示三组卡片和完整九项入口', async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = await render(<QueryClientProvider client={cache}><SettingsScreen client={null} onOpenSection={jest.fn()} /></QueryClientProvider>);
  for (const title of ['邮箱与 AI 网关', '外观与提醒', '安全与系统']) expect(view.getByText(title)).toBeTruthy();
  expect(within(view.getByTestId('settings-group-mail-ai')).getAllByRole('button')).toHaveLength(4);
  expect(within(view.getByTestId('settings-group-prefs')).getAllByRole('button')).toHaveLength(2);
  expect(within(view.getByTestId('settings-group-system')).getAllByRole('button')).toHaveLength(3);
});
