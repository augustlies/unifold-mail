import { PanResponder, StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

jest.mock('lucide-react-native', () => ({
  Star: () => null,
  CheckCircle2: () => null,
  ChevronUp: () => null,
  ChevronDown: () => null,

  Archive: 'Archive',
  Mail: 'Mail',
  MailOpen: 'MailOpen',
  Paperclip: 'Paperclip',
}));

import type { MessageSummary } from '@unifold/shared';

import { ThemeProvider } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE } from '../theme/tokens';
import { MESSAGE_ROW_MIN_HEIGHT, MessageRow, swipeIntent } from './MessageRow';

function sampleMessage(overrides: Partial<MessageSummary> = {}): MessageSummary {
  return {
    id: 'm-1',
    user_id: 'u-1',
    account_id: 'a-1',
    folder_id: 'f-inbox',
    remote_uid: 1,
    modseq: 1,
    message_id: '<m-1@example.com>',
    x_gm_msgid: '',
    x_gm_thrid: '',
    thread_id: 't-1',
    in_reply_to: '',
    references_header: '',
    subject: '归一发布说明：紧凑列表上线',
    from_name: '林工',
    from_address: 'lin@example.com',
    to_json: '[]',
    cc_json: '[]',
    bcc_json: '[]',
    reply_to_json: '[]',
    snippet: '这是一段很长的邮件摘要，用来验证单行截断效果以及在紧凑布局下的展示表现。',
    received_at: Math.floor(Date.now() / 1000) - 120,
    sent_at: Math.floor(Date.now() / 1000) - 120,
    size_bytes: 1024,
    is_read: false,
    is_starred: false,
    is_answered: false,
    is_draft: false,
    has_attachments: true,
    attachment_names: '',
    body_fetched: false,
    created_at: 1,
    updated_at: 1,
    locations: [],
    thread_count: 1,
    ...overrides,
  };
}

async function renderRow(props: Partial<Parameters<typeof MessageRow>[0]> = {}) {
  const onPress = jest.fn();
  const onArchive = jest.fn();
  const onToggleRead = jest.fn();
  const message = sampleMessage();
  const view = await render(
    <ThemeProvider>
      <MessageRow
        message={message}
        onPress={onPress}
        onArchive={onArchive}
        onToggleRead={onToggleRead}
        {...props}
      />
    </ThemeProvider>,
  );
  return { ...view, onPress, onArchive, onToggleRead, message };
}

describe('MessageRow 宽松三层布局', () => {
  it('最小高度满足 ≥48dp 触控目标且为宽松 82dp', () => {
    expect(MESSAGE_ROW_MIN_HEIGHT).toBeGreaterThanOrEqual(MIN_TOUCH_SIZE);
    expect(MESSAGE_ROW_MIN_HEIGHT).toBe(82);
  });

  it('渲染发件人、时间、主题、双行摘要，且不锁死字号缩放', async () => {
    const view = await renderRow();
    const sender = view.getByText('林工');
    const subject = view.getByText('归一发布说明：紧凑列表上线');
    const snippet = view.getByText(/这是一段很长的邮件摘要/);

    expect(sender.props.numberOfLines).toBe(1);
    expect(subject.props.numberOfLines).toBe(1);
    expect(snippet.props.numberOfLines).toBe(2);
    expect(sender.props.allowFontScaling).not.toBe(false);
    expect(subject.props.allowFontScaling).not.toBe(false);
    expect(snippet.props.allowFontScaling).not.toBe(false);
  });

  it('移除卡片圆角/外边距/阴影，使用细分隔线', async () => {
    const view = await renderRow();
    const row = view.getByTestId('message-row-m-1');
    const flatPressable = StyleSheet.flatten(row.props.style);
    expect(flatPressable.minHeight).toBe(MESSAGE_ROW_MIN_HEIGHT);
    expect(flatPressable.borderRadius).toBeUndefined();
  });

  it('保留点击、无障碍归档/标已读、附件与分类标记', async () => {
    const view = await renderRow({ accountLabel: '工作邮箱', accountColor: '#1B3B8B', categoryLabel: '通知' });
    const row = view.getByTestId('message-row-m-1');

    await fireEvent.press(row);
    expect(view.onPress).toHaveBeenCalledWith(view.message);

    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'archive' } });
    expect(view.onArchive).toHaveBeenCalledWith(view.message);

    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'toggleRead' } });
    expect(view.onToggleRead).toHaveBeenCalledWith(view.message);

    expect(view.getByText('工作邮箱')).toBeTruthy();
    expect(view.getByTestId('message-row-category-m-1')).toBeTruthy();
  });
});

describe('矿物头像与独立星标', () => {
  it('头像首字母、未读点与 72dp 缩进分隔线', async () => {
    const view = await renderRow();
    expect(view.getByTestId('message-avatar-m-1')).toBeTruthy();
    expect(view.getByText('林')).toBeTruthy();
    expect(view.getByTestId('message-unread-m-1')).toBeTruthy();
    const line = StyleSheet.flatten(view.getByTestId('message-divider-m-1').props.style);
    expect(line.marginLeft).toBe(72);
    expect(line.borderBottomWidth).toBe(StyleSheet.hairlineWidth);
  });
  it('已读隐藏圆点，多选替换头像', async () => {
    const message = sampleMessage({ is_read: true });
    const view = await renderRow({ message, selectionMode: true, selected: true });
    expect(view.queryByTestId('message-avatar-m-1')).toBeNull();
    expect(view.queryByTestId('message-unread-m-1')).toBeNull();
  });
  it('星标点击阻止冒泡，仅回调当前邮件', async () => {
    const onToggleStar = jest.fn(); const stopPropagation = jest.fn();
    const view = await renderRow({ onToggleStar });
    await fireEvent.press(view.getByTestId('message-star-m-1'), { stopPropagation });
    expect(stopPropagation).toHaveBeenCalled();
    expect(onToggleStar).toHaveBeenCalledWith(view.message);
    expect(view.onPress).not.toHaveBeenCalled();
  });
  it('禁用时不切换星标', async () => {
    const onToggleStar = jest.fn();
    const view = await renderRow({ onToggleStar, actionsDisabled: true });
    await fireEvent.press(view.getByTestId('message-star-m-1'), { stopPropagation: jest.fn() });
    expect(onToggleStar).not.toHaveBeenCalled();
    expect(view.getByTestId('message-star-m-1').props.accessibilityState.disabled).toBe(true);
  });
});

it('88dp 边界与防误触横向判定', async () => {
  expect(swipeIntent(87)).toBeNull();
  expect(swipeIntent(-87)).toBeNull();
  expect(swipeIntent(88)).toBe('toggleRead');
  expect(swipeIntent(-88)).toBe('archive');
  const spy = jest.spyOn(PanResponder, 'create');
  const view = await renderRow();
  const config = spy.mock.calls[0]![0];
  type Move = NonNullable<typeof config.onMoveShouldSetPanResponder>;
  const event = {} as Parameters<Move>[0];
  const gesture = (dx: number, dy: number) => ({ dx, dy } as Parameters<Move>[1]);
  expect(config.onMoveShouldSetPanResponder?.(event, gesture(16, 0))).toBe(false);
  expect(config.onMoveShouldSetPanResponder?.(event, gesture(20, 12))).toBe(false);
  expect(config.onMoveShouldSetPanResponder?.(event, gesture(20, 10))).toBe(true);
  config.onPanResponderRelease?.(event, gesture(-87, 0));
  expect(view.onArchive).not.toHaveBeenCalled();
  config.onPanResponderRelease?.(event, gesture(-88, 0));
  expect(view.onArchive).toHaveBeenCalledWith(view.message);
  spy.mockRestore();
});
