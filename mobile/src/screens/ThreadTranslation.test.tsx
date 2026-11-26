import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UnifoldApiError, type UnifoldClient } from '@unifold/shared';
import { ThemeContext } from '../theme/ThemeProvider';
import { ThreadDetailScreen } from './ThreadDetailScreen';
import { LIGHT, makeClient, makeDetail, renderThread as renderScreen, resetThreadFixtures } from './threadDetailTestFixtures';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('lucide-react-native', () => {
  const icons = ['Archive', 'ArrowLeft', 'CheckCircle2', 'ChevronDown', 'ChevronUp', 'Copy', 'Download', 'Forward', 'KeyRound', 'Languages', 'Mail', 'MoreHorizontal', 'Paperclip', 'Reply', 'ReplyAll', 'Star', 'Tag', 'Trash2'];
  return Object.fromEntries(icons.map((name) => [name, () => null]));
});
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const RN = jest.requireActual<typeof import('react-native')>('react-native');
  return { WebView: (props: Record<string, unknown>) => React.createElement(RN.View, props) };
});
const renderThread = (client: UnifoldClient, theme = LIGHT, props: Record<string, unknown> = {}, queryClient?: QueryClient) =>
  renderScreen(ThreadDetailScreen, client, theme, props, queryClient);

beforeEach(resetThreadFixtures);

describe('ThreadDetailScreen translation', () => {
  const translated = { message_id: 'latest', target_locale: 'zh-CN' as const, subject: '最新译题', text: '最新译文', html: '' };

  it('requests current locale, translates only latest mail, toggles original and reuses cache', async () => {
    const translateMessage = jest.fn(async () => translated);
    const view = await renderThread(makeClient([makeDetail('old', { body_plain: '历史原文' }), makeDetail('latest', { body_plain: '最新原文' })], { translateMessage } as Partial<UnifoldClient>));
    await fireEvent.press(await view.findByTestId('thread-translate'));
    await waitFor(() => expect(view.getByText('最新译文')).toBeTruthy());
    expect(translateMessage).toHaveBeenCalledWith('latest', 'zh-CN');
    expect(view.getByText('摘要 old')).toBeTruthy();
    expect(view.queryByTestId('thread-translated-old')).toBeNull();
    await fireEvent.press(view.getByTestId('thread-translate'));
    expect(view.getByText('最新原文')).toBeTruthy();
    await fireEvent.press(view.getByTestId('thread-translate'));
    await waitFor(() => expect(view.getByText('最新译文')).toBeTruthy());
    expect(translateMessage).toHaveBeenCalledTimes(1);
  });

  it('remounts the HTML WebView when toggling between original and translated content', async () => {
    const originalHtml = '<p>Hello from the original email.</p>';
    const translatedHtml = '<p>你好，这是邮件译文。</p>';
    const translateMessage = jest.fn(async () => ({ ...translated, html: translatedHtml }));
    const view = await renderThread(makeClient([makeDetail('latest', { body_html: originalHtml })], { translateMessage } as Partial<UnifoldClient>));
    const originalWebView = await view.findByTestId('safe-email-webview');
    expect(originalWebView.props.source.html).toContain('Hello from the original email.');

    await fireEvent.press(await view.findByTestId('thread-translate'));
    await waitFor(() => expect(view.getByTestId('safe-email-webview').props.source.html).toContain('你好，这是邮件译文。'));
    const translatedWebView = view.getByTestId('safe-email-webview');
    expect(translatedWebView).not.toBe(originalWebView);

    await fireEvent.press(view.getByTestId('thread-translate'));
    await waitFor(() => expect(view.getByTestId('safe-email-webview').props.source.html).toContain('Hello from the original email.'));
  });

  it.each([
    [409, '还没有配置翻译服务', false],
    [429, '今天的 AI 调用次数用完了', false],
    [502, '翻译失败，请重试', true],
  ])('safely handles HTTP %s and follows retry policy', async (status, message, retry) => {
    const translateMessage = jest.fn(async () => { throw new UnifoldApiError('AI_UPSTREAM', 'SENSITIVE UPSTREAM BODY', status as number); });
    const view = await renderThread(makeClient([makeDetail('latest')], { translateMessage } as Partial<UnifoldClient>));
    await fireEvent.press(await view.findByTestId('thread-translate'));
    expect(await view.findByText(message as string)).toBeTruthy();
    expect(view.queryByText(/SENSITIVE/)).toBeNull();
    if (retry) {
      await fireEvent.press(view.getByTestId('thread-translate-retry'));
      await waitFor(() => expect(translateMessage).toHaveBeenCalledTimes(2));
    } else expect(view.queryByTestId('thread-translate-retry')).toBeNull();
  });

  it('does not retain translated content after switching threads', async () => {
    const client = makeClient([makeDetail('latest')], { translateMessage: jest.fn(async () => translated) } as Partial<UnifoldClient>);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await renderThread(client, LIGHT, {}, queryClient);
    await fireEvent.press(await view.findByTestId('thread-translate'));
    await waitFor(() => expect(view.getByText('最新译文')).toBeTruthy());
    await view.rerender(<ThemeContext.Provider value={LIGHT}><QueryClientProvider client={queryClient}><ThreadDetailScreen threadId="other" client={client} /></QueryClientProvider></ThemeContext.Provider>);
    await waitFor(() => expect(view.queryByText('最新译文')).toBeNull());
  });

  it('writes a late response to its original key without exposing it in the new thread', async () => {
    let resolveOld!: (value: typeof translated) => void;
    const oldTranslation = new Promise<typeof translated>((resolve) => { resolveOld = resolve; });
    const client = makeClient([makeDetail('latest')], {
      translateMessage: jest.fn((id: string) => id === 'latest' ? oldTranslation : Promise.resolve({ ...translated, message_id: 'new-message', text: '新会话译文' })),
      getThread: jest.fn(async (threadId: string) => ({ messages: [makeDetail(threadId === 't1' ? 'latest' : 'new-message')] })),
    } as unknown as Partial<UnifoldClient>);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await renderThread(client, LIGHT, {}, queryClient);
    await fireEvent.press(await view.findByTestId('thread-translate'));
    await view.rerender(<ThemeContext.Provider value={LIGHT}><QueryClientProvider client={queryClient}><ThreadDetailScreen threadId="other" client={client} /></QueryClientProvider></ThemeContext.Provider>);
    await waitFor(() => expect(view.getByText('正文 new-message')).toBeTruthy());
    await act(async () => {
      resolveOld({ ...translated, text: '旧会话译文' });
      await oldTranslation;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.queryByText('旧会话译文')).toBeNull();
    expect(queryClient.getQueryData(['translate', 'new-message', 'zh-CN'])).toBeUndefined();
    expect(queryClient.getQueryData(['translate', 'latest', 'zh-CN'])).toEqual({ ...translated, text: '旧会话译文' });
  });
});
