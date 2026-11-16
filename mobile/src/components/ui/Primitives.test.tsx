import { fireEvent, render } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { ProviderAvatar, providerForEmail } from '../BrandMark';
import { AppBadge, AppButton, AppInput, FilterChip } from './Primitives';
import { ThemeContext, type ThemeContextValue } from '../../theme/ThemeProvider';
import { light } from '../../theme/tokens';

// 直接用固定主题值包一层：不走 ThemeProvider 的 SystemUI / 无障碍副作用，测试稳定。
const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };

function renderThemed(ui: ReactElement) {
  return render(<ThemeContext.Provider value={theme}>{ui}</ThemeContext.Provider>);
}

describe('AppButton', () => {
  it('禁用时不触发 onPress，并声明 disabled 无障碍状态', async () => {
    const onPress = jest.fn();
    const { getByRole } = await renderThemed(<AppButton label="保存" onPress={onPress} disabled />);
    const button = getByRole('button', { name: '保存' });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: false });
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('加载中保留文字、声明 busy，且不能重复提交', async () => {
    const onPress = jest.fn();
    const { getByRole, getByText } = await renderThemed(<AppButton label="批准并发送" onPress={onPress} loading />);
    expect(getByText('批准并发送')).toBeTruthy();
    const button = getByRole('button', { name: '批准并发送' });
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('可用时点按会回调，五种变体都能渲染', async () => {
    const onPress = jest.fn();
    const { getByRole } = await renderThemed(<AppButton label="写邮件" onPress={onPress} variant="outlined" />);
    await fireEvent.press(getByRole('button', { name: '写邮件' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    for (const variant of ['filled', 'outlined', 'tonal', 'text', 'destructive'] as const) {
      const view = await renderThemed(<AppButton label={`按钮-${variant}`} variant={variant} />);
      expect(view.getByText(`按钮-${variant}`)).toBeTruthy();
      await view.unmount();
    }
  });
});

describe('FilterChip', () => {
  it('选中态写进 accessibilityState.selected', async () => {
    const { getByRole } = await renderThemed(<FilterChip label="待审批" selected />);
    expect(getByRole('button', { name: '待审批' }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it('未选中且可点按时回调一次', async () => {
    const onPress = jest.fn();
    const { getByRole } = await renderThemed(<FilterChip label="全部" onPress={onPress} />);
    const chip = getByRole('button', { name: '全部' });
    expect(chip.props.accessibilityState).toMatchObject({ selected: false, disabled: false });
    await fireEvent.press(chip);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('AppBadge 与 AppInput', () => {
  it('徽章展示文案', async () => {
    const { getByText } = await renderThemed(<AppBadge label="可疑" variant="warning" />);
    expect(getByText('可疑')).toBeTruthy();
  });

  it('输入框 Label 在上、错误文案在下并作为无障碍提示', async () => {
    const { getByText, getByLabelText } = await renderThemed(
      <AppInput label="邮箱授权码" value="" onChangeText={() => {}} error="授权码不正确，请重新输入" />,
    );
    expect(getByText('邮箱授权码')).toBeTruthy();
    expect(getByText('授权码不正确，请重新输入')).toBeTruthy();
    expect(getByLabelText('邮箱授权码').props.accessibilityHint).toBe('授权码不正确，请重新输入');
  });
});

describe('ProviderAvatar 服务商识别', () => {
  it('按域名识别 Gmail / QQ / 163 / 126 / yeah / 校园邮箱', () => {
    expect(providerForEmail('lin.xiao@gmail.com')).toBe('gmail');
    expect(providerForEmail('lin@googlemail.com')).toBe('gmail');
    expect(providerForEmail('lin@qq.com')).toBe('qq');
    expect(providerForEmail('lin@vip.qq.com')).toBe('qq');
    expect(providerForEmail('lin@foxmail.com')).toBe('qq');
    expect(providerForEmail('lin@163.com')).toBe('163');
    expect(providerForEmail('lin@vip.163.com')).toBe('163');
    expect(providerForEmail('lin@126.com')).toBe('126');
    expect(providerForEmail('lin@yeah.net')).toBe('yeah');
    expect(providerForEmail('lin@seu.edu.cn')).toBe('edu');
    expect(providerForEmail('lin@mit.edu')).toBe('edu');
  });

  it('不区分大小写，未知域名与空串回 null', () => {
    expect(providerForEmail('LIN@GMAIL.COM')).toBe('gmail');
    expect(providerForEmail('lin@example.com')).toBeNull();
    expect(providerForEmail('')).toBeNull();
    expect(providerForEmail('gmail.com')).toBeNull();
    expect(providerForEmail('lin@')).toBeNull();
  });

  it('服务商图标带品牌无障碍标签，未知域名回退首字母头像', async () => {
    const gmail = await renderThemed(<ProviderAvatar email="lin.xiao@gmail.com" />);
    expect(gmail.getByLabelText('Gmail')).toBeTruthy();
    const unknown = await renderThemed(<ProviderAvatar email="lin@example.com" />);
    expect(unknown.getByLabelText('example.com')).toBeTruthy();
    expect(unknown.getByText('L')).toBeTruthy();
  });
});
