import { fireEvent, render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet } from 'react-native';

import { ProviderAvatar, providerForEmail } from '../BrandMark';
import { AppBadge, AppButton, AppCard, AppInput, FilterChip } from './Primitives';
import { ThemeContext, type ThemeContextValue } from '../../theme/ThemeProvider';
import { dark, light } from '../../theme/tokens';

// 直接用固定主题值包一层：不走 ThemeProvider 的 SystemUI / 无障碍副作用，测试稳定。
const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };
const darkTheme: ThemeContextValue = { mode: 'dark', scheme: 'dark', colors: dark, reduceMotion: false, setMode: () => {} };

function renderThemed(ui: ReactElement, value: ThemeContextValue = theme) {
  return render(<ThemeContext.Provider value={value}>{ui}</ThemeContext.Provider>);
}

/** 取渲染后节点的扁平样式（Pressable 的 style 函数已被 RN 解析成数组）。 */
function paintOf(node: { props: { style?: unknown } }) {
  return StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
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

describe('白瓷 / 墨釉外观', () => {
  it('filled 是钴蓝主按钮：钴蓝底 + 反白字，禁用换成低饱和瓷色', async () => {
    const view = await renderThemed(<AppButton label="批准" testID="primary-action" />);
    const paint = paintOf(view.getByTestId('primary-action'));
    expect(paint.backgroundColor).toBe(light.primary);
    expect(paint.borderRadius).toBe(10);
    expect(paint.boxShadow).toBeTruthy();
    expect(paintOf(view.getByText('批准')).color).toBe(light.onPrimary);

    const disabled = await renderThemed(<AppButton label="批准" testID="primary-action" disabled />);
    const disabledPaint = paintOf(disabled.getByTestId('primary-action'));
    expect(disabledPaint.backgroundColor).toBe(light.primaryDisabled);
    expect(disabledPaint.boxShadow).toBeUndefined();
    expect(paintOf(disabled.getByText('批准')).color).toBe(light.onPrimaryDisabled);
  });

  it('outlined 是白瓷次级按钮：浅瓷底 + 瓷边', async () => {
    const view = await renderThemed(<AppButton label="驳回" variant="outlined" testID="secondary-action" />);
    const paint = paintOf(view.getByTestId('secondary-action'));
    expect(paint.backgroundColor).toBe(light.secondaryButton);
    expect(paint.borderColor).toBe(light.inputBorder);
  });

  it('destructive 浅色用钧红实底，墨釉改用软底 + 钧红字（实底反白字只有 2.39:1）', async () => {
    const lightView = await renderThemed(<AppButton label="删除" variant="destructive" testID="danger-action" />);
    expect(paintOf(lightView.getByTestId('danger-action')).backgroundColor).toBe(light.destructive);

    const darkView = await renderThemed(<AppButton label="删除" variant="destructive" testID="danger-action" />, darkTheme);
    expect(paintOf(darkView.getByTestId('danger-action')).backgroundColor).toBe(dark.destructiveSoft);
    expect(paintOf(darkView.getByText('删除')).color).toBe(dark.destructive);
  });

  it('AppCard 默认是静止瓷卡，raised 是凸起瓷砖', async () => {
    const view = await renderThemed(
      <>
        <AppCard testID="card-flat">{null}</AppCard>
        <AppCard testID="card-raised" raised>{null}</AppCard>
      </>,
    );
    const flat = paintOf(view.getByTestId('card-flat'));
    const raised = paintOf(view.getByTestId('card-raised'));
    expect(flat.backgroundColor).toBe(light.surface);
    expect(flat.borderRadius).toBe(16);
    expect(flat.boxShadow).toContain('inset');
    expect(raised.backgroundColor).toBe(light.raised);
    expect(raised.boxShadow).not.toBe(flat.boxShadow);
  });

  it('徽章用 7dp 小圆角；destructive 走软底 + 钧红字', async () => {
    const view = await renderThemed(<AppBadge label="可疑" variant="destructive" testID="badge" />);
    const paint = paintOf(view.getByTestId('badge'));
    expect(paint.borderRadius).toBe(7);
    expect(paint.backgroundColor).toBe(light.destructiveSoft);
    expect(paintOf(view.getByText('可疑')).color).toBe(light.destructive);
  });

  it('筛选芯片未选是内凹槽，选中是凸起小瓷片', async () => {
    const view = await renderThemed(
      <>
        <FilterChip label="全部" testID="chip-off" />
        <FilterChip label="验证码" selected testID="chip-on" />
      </>,
    );
    const off = paintOf(view.getByTestId('chip-off'));
    const on = paintOf(view.getByTestId('chip-on'));
    expect(off.backgroundColor).toBe('transparent');
    expect(off.boxShadow).toBeUndefined();
    expect(on.backgroundColor).toBe(light.raised);
    expect(on.boxShadow).toContain('inset');
  });

  it('输入框是内凹瓷槽，聚焦换成青花蓝焦点环', async () => {
    const view = await renderThemed(<AppInput label="服务器地址" testID="server-input" value="" onChangeText={() => {}} />);
    const slot = paintOf(view.getByTestId('server-input').parent!);
    expect(slot.backgroundColor).toBe(light.surfaceVariant);
    expect(slot.borderColor).toBe(light.inputBorder);
    await fireEvent(view.getByTestId('server-input'), 'focus');
    expect(paintOf(view.getByTestId('server-input').parent!).borderColor).toBe(light.ring);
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
