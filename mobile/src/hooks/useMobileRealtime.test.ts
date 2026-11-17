import { act, renderHook } from '@testing-library/react-native';
import { QueryClient } from '@tanstack/react-query';
import type { AppStateStatus } from 'react-native';
import type { EventSubscription, ParsedEvent, UnifoldClient } from '@unifold/shared';

import { setMobileLocale } from '../i18n/mobileI18n';
import { useMobileRealtime, type AppStateSource } from './useMobileRealtime';

// 深链模块会加载 expo-notifications；本测试只校验跳转参数，不需要原生渠道。
jest.mock('expo-notifications', () => ({
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}));
// lucide 只发 ESM，jest 默认不转 node_modules；本测试不渲染图标，全部换成空组件。
jest.mock('lucide-react-native', () => ({
  ClipboardCheck: () => null,
  Inbox: () => null,
  LayoutDashboard: () => null,
  Settings: () => null,
}));

setMobileLocale('zh-CN');

function makeAppState(initial: AppStateStatus = 'active') {
  const listeners = new Set<(state: AppStateStatus) => void>();
  const source: AppStateSource = {
    currentState: initial,
    addEventListener: (_type, listener) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
  };
  return {
    source,
    emit: (state: AppStateStatus) => {
      source.currentState = state;
      for (const listener of listeners) listener(state);
    },
  };
}

function makeSubscription() {
  const close = jest.fn();
  let handler: ((event: ParsedEvent) => void) | null = null;
  const subscribe = jest.fn((onEvent: (event: ParsedEvent) => void): EventSubscription => {
    handler = onEvent;
    return { close, active: true };
  });
  return { subscribe, close, emit: (event: ParsedEvent) => handler?.(event) };
}

function frame(type: string, data: Record<string, unknown> = {}): ParsedEvent {
  return { type, data: { type, at: '2024-01-01T00:00:00Z', ...data } as ParsedEvent['data'] };
}

const client = {} as UnifoldClient;

async function setup(options: { client?: UnifoldClient | null; initial?: AppStateStatus } = {}) {
  const queryClient = new QueryClient();
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const notify = jest.fn();
  const openUrl = jest.fn();
  const appState = makeAppState(options.initial ?? 'active');
  const stream = makeSubscription();
  const hook = await renderHook(() =>
    useMobileRealtime({
      client: options.client === undefined ? client : options.client,
      queryClient,
      subscribe: stream.subscribe,
      notify,
      openUrl,
      appState: appState.source,
    }),
  );
  return { hook, queryClient, invalidate, notify, openUrl, appState, stream };
}

describe('useMobileRealtime', () => {
  it('前台启动时订阅一次，邮件事件失效列表缓存', async () => {
    const { stream, invalidate } = await setup();
    expect(stream.subscribe).toHaveBeenCalledTimes(1);
    await act(() => stream.emit(frame('message.new', { message_id: 'm1' })));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['messages'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['thread'] });
  });

  it('account.status 只刷账号与文件夹', async () => {
    const { stream, invalidate } = await setup();
    await act(() => stream.emit(frame('account.status', { account_id: 'a1' })));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['accounts'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders'] });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['messages'] });
  });

  it('新的待审批弹带「查看」的 Snackbar，点动作跳审批深链', async () => {
    const { stream, notify, openUrl } = await setup();
    await act(() => stream.emit(frame('approval.pending', { data: { approval_id: 'ap1' } })));
    expect(notify).toHaveBeenCalledTimes(1);
    const options = notify.mock.calls[0][0];
    expect(options.message).toBe('有 1 封 AI 待确认发信');
    expect(options.actionLabel).toBe('查看');
    await options.onAction();
    expect(openUrl).toHaveBeenCalledWith('unifold://approvals?approvalId=ap1');
  });

  it('同一审批 id 重复推送只提示一次', async () => {
    const { stream, notify } = await setup();
    await act(() => stream.emit(frame('approval.pending', { data: { approval_id: 'ap1' } })));
    await act(() => stream.emit(frame('approval.pending', { data: { approval_id: 'ap1' } })));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('退到后台断开，回前台重新订阅并补拉缓存', async () => {
    const { stream, appState, invalidate } = await setup();
    await act(() => appState.emit('background'));
    expect(stream.close).toHaveBeenCalledTimes(1);
    await act(() => appState.emit('active'));
    expect(stream.subscribe).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['messages'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['approvals'] });
  });

  it('resync_required 重读全部缓存', async () => {
    const { stream, invalidate } = await setup();
    await act(() => stream.emit(frame('resync_required')));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['messages'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['approvals'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders'] });
  });

  it('没有客户端或未启用时不订阅', async () => {
    const disabled = await setup({ client: null });
    expect(disabled.stream.subscribe).not.toHaveBeenCalled();
  });

  it('卸载时关闭订阅', async () => {
    const { hook, stream } = await setup();
    await hook.unmount();
    expect(stream.close).toHaveBeenCalledTimes(1);
  });
});
