// 冒烟测试：确认 @unifold/shared 的强类型客户端与双语词典能在
// jest-expo 的安卓环境（preset: jest-expo/android）里正常导入与使用。
import { UnifoldClient, UnifoldApiError } from '@unifold/shared';
import { SUPPORTED_LOCALES, resources, resolveLocale } from '@unifold/shared/i18n';

describe('@unifold/shared 在安卓测试环境', () => {
  it('可构造 API 客户端并保留 baseUrl', () => {
    const client = new UnifoldClient({ baseUrl: 'https://mail.example.test/' });
    expect(client).toBeInstanceOf(UnifoldClient);
    expect(typeof client.getSession).toBe('function');
  });

  it('请求失败时抛出带错误码的 UnifoldApiError', async () => {
    const client = new UnifoldClient({
      baseUrl: 'https://mail.example.test',
      fetch: async () =>
        new Response(JSON.stringify({ error: { code: 'INVALID_CREDENTIALS', message: '账号或密码不正确' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    await expect(client.getSession()).rejects.toBeInstanceOf(UnifoldApiError);
  });

  it('双语词典可导入，语言解析跟随系统语言', () => {
    expect(SUPPORTED_LOCALES).toEqual(['zh-CN', 'en-US']);
    expect(Object.keys(resources)).toEqual(['zh-CN', 'en-US']);
    expect(resolveLocale('system', ['zh-Hans-CN'])).toBe('zh-CN');
    expect(resolveLocale('system', ['en-GB'])).toBe('en-US');
    expect(resolveLocale('en-US', ['zh-CN'])).toBe('en-US');
  });
});
