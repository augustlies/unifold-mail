import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

jest.mock('lucide-react-native', () => ({
  Archive: 'Archive',
  Mail: 'Mail',
  MailOpen: 'MailOpen',
  Paperclip: 'Paperclip',
}));

import type { MessageSummary } from '@unifold/shared';

import { ThemeProvider } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE } from '../theme/tokens';
import { MESSAGE_ROW_MIN_HEIGHT, MessageRow } from './MessageRow';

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

describe('MessageRow 紧凑三行布局', () => {
  it('最小高度满足 ≥48dp 触控目标且为紧凑 56dp', () => {
    expect(MESSAGE_ROW_MIN_HEIGHT).toBeGreaterThanOrEqual(MIN_TOUCH_SIZE);
    expect(MESSAGE_ROW_MIN_HEIGHT).toBe(56);
  });

  it('渲染发件人、时间、主题、单行摘要，且不锁死字号缩放', async () => {
    const view = await renderRow();
    const sender = view.getByText('林工');
    const subject = view.getByText('归一发布说明：紧凑列表上线');
    const snippet = view.getByText(/这是一段很长的邮件摘要/);

    expect(sender.props.numberOfLines).toBe(1);
    expect(subject.props.numberOfLines).toBe(1);
    expect(snippet.props.numberOfLines).toBe(1);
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

    fireEvent.press(row);
    expect(view.onPress).toHaveBeenCalledWith(view.message);

    fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'archive' } });
    expect(view.onArchive).toHaveBeenCalledWith(view.message);

    fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'toggleRead' } });
    expect(view.onToggleRead).toHaveBeenCalledWith(view.message);

    expect(view.getByText('工作邮箱')).toBeTruthy();
    expect(view.getByTestId('message-row-category-m-1')).toBeTruthy();
  });
});
