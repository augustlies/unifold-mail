import { describe, expect, it } from 'vitest';
import {
  LOCALE_PREFERENCES,
  SUPPORTED_LOCALES,
  enUS,
  isLocalePreference,
  resolveLocale,
  resources,
  zhCN,
} from './index';

/** Extracts unique sorted `{{var}}` placeholder names from a translation string. */
function extractPlaceholders(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
    const name = match[1]?.trim();
    if (name) names.add(name);
  }
  return [...names].sort();
}

/**
 * Walks a nested dictionary object into a flat `dot.path -> string` map.
 * Throws when an intermediate node is empty or not a plain object, or when a
 * leaf is not a string, so structural defects cannot hide behind empty groups.
 */
function flattenCatalog(
  node: unknown,
  prefix = '',
): Map<string, string> {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    throw new Error(`Expected plain object at "${prefix || '<root>'}"`);
  }
  const entries = Object.entries(node as Record<string, unknown>);
  if (entries.length === 0) {
    throw new Error(`Empty translation group at "${prefix || '<root>'}"`);
  }
  const out = new Map<string, string>();
  for (const [key, value] of entries) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      out.set(path, value);
      continue;
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      for (const [childPath, childVal] of flattenCatalog(value, path)) {
        out.set(childPath, childVal);
      }
      continue;
    }
    throw new Error(`Non-string leaf at "${path}": ${typeof value}`);
  }
  return out;
}

/** Validates key parity, non-empty string leaves and `{{var}}` placeholder parity. */
function validateCatalogPair(
  zhCatalog: unknown,
  enCatalog: unknown,
): { keys: string[] } {
  const flatZh = flattenCatalog(zhCatalog);
  const flatEn = flattenCatalog(enCatalog);
  const zhKeys = [...flatZh.keys()].sort();
  const enKeys = [...flatEn.keys()].sort();
  expect(zhKeys).toEqual(enKeys);

  for (const key of zhKeys) {
    const zhVal = flatZh.get(key)!;
    const enVal = flatEn.get(key)!;
    expect(zhVal.trim().length, `zh-CN "${key}" must not be empty`).toBeGreaterThan(0);
    expect(enVal.trim().length, `en-US "${key}" must not be empty`).toBeGreaterThan(0);
    expect(
      extractPlaceholders(zhVal),
      `placeholder mismatch at "${key}"`,
    ).toEqual(extractPlaceholders(enVal));
  }
  return { keys: zhKeys };
}

describe('@unifold/shared/i18n catalogs', () => {
  it('keeps zh-CN.json and en-US.json 100% symmetric with non-empty leaves and matching placeholders', () => {
    const { keys } = validateCatalogPair(zhCN, enUS);
    expect(keys.length).toBeGreaterThanOrEqual(74);
  });

  it('exposes i18next-compatible resources and required top-level groups', () => {
    expect(SUPPORTED_LOCALES).toEqual(['zh-CN', 'en-US']);
    expect(LOCALE_PREFERENCES).toEqual(['system', 'zh-CN', 'en-US']);
    expect(resources['zh-CN'].translation).toBe(zhCN);
    expect(resources['en-US'].translation).toBe(enUS);

    expect(Object.keys(zhCN)).toEqual(
      expect.arrayContaining(['app', 'login', 'security', 'banner', 'nav', 'language', 'pwa']),
    );
    expect(zhCN.app.brand).toBe('归一 Unifold');
    expect(enUS.app.brand).toBe('Unifold');
    expect(zhCN.nav).toEqual({
      inbox: '收件箱',
      approvals: '待审批',
      pendingCount: '{{count}} 条待审批',
      accounts: '邮箱账号',
      security: '设置',
      mainNav: '主导航',
      userMenu: '账户菜单',
      signOut: '退出登录',
      settings: '设置',
    });
    expect(zhCN.language.zhCN).toBe('简体中文');
    expect(enUS.language.zhCN).toBe('简体中文');
    expect(zhCN.language.enUS).toBe('English');
    expect(enUS.language.enUS).toBe('English');
    expect(zhCN.pwa.newMailTitle).toBeTruthy();
    expect(enUS.pwa.approvalTitle).toBeTruthy();
  });

  it('carries tokens / approvals / audit / securityTabs groups for the security center', () => {
    expect(Object.keys(zhCN)).toEqual(
      expect.arrayContaining(['tokens', 'approvals', 'audit', 'securityTabs']),
    );
    expect(Object.keys(zhCN.approvals.status).sort()).toEqual(
      ['approved_sent', 'auto_sent', 'failed', 'pending', 'rejected'],
    );
    expect(zhCN.approvals.status.pending).toBe('待确认');
    expect(Object.keys(zhCN.audit.actor).sort()).toEqual(['agent_token', 'all', 'system', 'user']);
    expect(Object.keys(zhCN.tokens.permission)).toEqual(
      expect.arrayContaining(['read', 'organize', 'send']),
    );
    expect(Object.keys(zhCN.securityTabs).sort()).toEqual(
      [
        'account',
        'accountIntro',
        'ai',
        'aiIntro',
        'approvals',
        'audit',
        'backup',
        'backupIntro',
        'label',
        'security',
        'securityIntro',
        'tokens',
        'totp',
      ],
    );
    expect(zhCN.securityTabs.backup).toBe('备份');
    // Action keys must not contain i18n key separators.
    for (const key of Object.keys(zhCN.audit.action)) expect(key).toMatch(/^[a-zA-Z]+$/);
    // MCP config JSON keys and endpoint paths are not UI text.
    expect(JSON.stringify(zhCN.tokens.mcp)).not.toContain('mcpServers');
  });

  it('validator catches missing keys, empty leaves and mismatched {{var}} placeholders', () => {
    expect(() =>
      validateCatalogPair(
        { mail: { selected: '已选 {{count}} 封（{{name}}）' } },
        { mail: { selected: '{{name}}: {{count}} selected' } },
      ),
    ).not.toThrow();

    expect(() =>
      validateCatalogPair({ a: { k1: '你好' } }, { a: { k2: 'Hi' } }),
    ).toThrow();

    expect(() =>
      validateCatalogPair({ a: { k1: '   ' } }, { a: { k1: 'Hi' } }),
    ).toThrow();

    expect(() =>
      validateCatalogPair(
        { a: { k1: '共 {{count}} 条' } },
        { a: { k1: '{{total}} items' } },
      ),
    ).toThrow();
  });
});

describe('resolveLocale & isLocalePreference', () => {
  it('honours explicit zh-CN and en-US preferences regardless of browser languages', () => {
    expect(resolveLocale('zh-CN', ['en-US', 'fr-FR'])).toBe('zh-CN');
    expect(resolveLocale('zh-CN', [])).toBe('zh-CN');
    expect(resolveLocale('en-US', ['zh-CN', 'zh'])).toBe('en-US');
    expect(resolveLocale('en-US', [])).toBe('en-US');
  });

  it('resolves system preference from browser language list', () => {
    expect(resolveLocale('system', [])).toBe('zh-CN');
    expect(resolveLocale('system', ['', '   '])).toBe('zh-CN');
    expect(resolveLocale('system', ['zh'])).toBe('zh-CN');
    expect(resolveLocale('system', ['zh-CN', 'en-US'])).toBe('zh-CN');
    expect(resolveLocale('system', ['zh-TW', 'en-US'])).toBe('zh-CN');
    expect(resolveLocale('system', ['zh-HK'])).toBe('zh-CN');
    expect(resolveLocale('system', ['ZH_Hans'])).toBe('zh-CN');
    expect(resolveLocale('system', ['', 'en-US', 'zh-CN'])).toBe('en-US');
    expect(resolveLocale('system', ['en-US', 'zh-CN'])).toBe('en-US');
    expect(resolveLocale('system', ['en-GB'])).toBe('en-US');
    expect(resolveLocale('system', ['ja-JP', 'zh-CN'])).toBe('en-US');
    expect(resolveLocale('system', ['fr-FR', 'de-DE'])).toBe('en-US');
  });

  it('checks valid locale preference values with isLocalePreference', () => {
    expect(isLocalePreference('system')).toBe(true);
    expect(isLocalePreference('zh-CN')).toBe(true);
    expect(isLocalePreference('en-US')).toBe(true);
    expect(isLocalePreference('zh')).toBe(false);
    expect(isLocalePreference('')).toBe(false);
    expect(isLocalePreference(null)).toBe(false);
  });
});
