import { fireEvent, render, waitFor } from '@testing-library/react-native';

import type { ProbeResult } from '@unifold/shared';

import { setMobileLocale } from '../i18n/mobileI18n';
import { ThemeContext, type ThemeContextValue } from '../theme/ThemeProvider';
import { light } from '../theme/tokens';
import { AddAccountStep3 } from './AddAccountStep3';

// lucide 只发 ESM，jest 默认不转 node_modules；图标不参与断言，全部替换成空组件。
jest.mock('lucide-react-native', () => ({ ShieldAlert: () => null, ShieldCheck: () => null }));

setMobileLocale('zh-CN');

const theme: ThemeContextValue = { mode: 'light', scheme: 'light', colors: light, reduceMotion: false, setMode: () => {} };
const GUIDE = { title: '网易邮箱授权码', steps: ['登录网页版邮箱', '开启 IMAP', '生成授权码'] };

function makeProbe(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return { ok: true, imap_ok: true, smtp_ok: true, send_imap_id: false, detail: '', ...overrides };
}

async function renderStep(props: Partial<React.ComponentProps<typeof AddAccountStep3>> = {}) {
  const onChangeCredential = jest.fn();
  const view = await render(
    <ThemeContext.Provider value={theme}>
      <AddAccountStep3 guide={GUIDE} credential="" onChangeCredential={onChangeCredential}
        probe={null} probeFresh={false} diagnosis="" smtpState="未测试" {...props} />
    </ThemeContext.Provider>,
  );
  return { view, onChangeCredential };
}

describe('AddAccountStep3 授权码与测试结果', () => {
  it('还没测过：只显示「请先测试连接」，没有探针卡', async () => {
    const { view } = await renderStep();

    expect(view.getByText('请先测试连接，测试成功后才能保存。')).toBeTruthy();
    expect(view.queryByTestId('add-account-probe')).toBeNull();
    // 授权码获取步骤按当前语言逐条列出。
    expect(view.getByText('网易邮箱授权码')).toBeTruthy();
    expect(view.getByText('2. 开启 IMAP')).toBeTruthy();
  });

  it('测通后显示成功卡与 IMAP ID 提示，提示文案消失', async () => {
    const { view } = await renderStep({ probe: makeProbe({ send_imap_id: true }), probeFresh: true });

    const probe = view.getByTestId('add-account-probe');
    expect(probe).toBeTruthy();
    expect(view.getByText('连接成功，可以保存了。')).toBeTruthy();
    expect(view.getByText(/已发送 IMAP ID/)).toBeTruthy();
    expect(view.queryByTestId('add-account-save-hint')).toBeNull();
  });

  it('测失败时显示失败卡与诊断', async () => {
    const { view } = await renderStep({
      probe: makeProbe({ ok: false, imap_ok: false, smtp_ok: null }), probeFresh: true, diagnosis: 'AUTHENTICATIONFAILED',
    });

    expect(view.getByText('连接失败')).toBeTruthy();
    expect(view.getByText(/AUTHENTICATIONFAILED/)).toBeTruthy();
    expect(view.queryByTestId('add-account-save-hint')).toBeNull();
  });

  it('测试后改过参数（probeFresh=false）→ 旧结果不再显示，提示重测', async () => {
    const { view } = await renderStep({ probe: makeProbe(), probeFresh: false });

    expect(view.queryByTestId('add-account-probe')).toBeNull();
    expect(view.getByText('服务器或授权码已改动，请重新测试连接。')).toBeTruthy();
  });

  it('输入授权码时把值抛给上层，不在组件里留副本', async () => {
    const { view, onChangeCredential } = await renderStep();

    await fireEvent.changeText(view.getByTestId('add-account-credential'), 'app-password-123');
    await waitFor(() => expect(onChangeCredential).toHaveBeenCalledWith('app-password-123'));
  });
});
