/**
 * 归一（Unifold）安卓登录凭据的安全存储。
 *
 * 只用 `expo-secure-store`（安卓走 Keystore 加密的 SharedPreferences）保存
 * `{ serverUrl, accessToken, refreshToken, username }` 四项。**绝不保存明文密码、
 * TOTP 动态码或恢复码，也绝不打日志输出令牌**（AGENTS.md 铁律 6）。
 */
import * as SecureStore from 'expo-secure-store';

/** 安全存储里的一条登录会话：令牌只留在本机 Keystore 加密区内。 */
export interface StoredSession {
  serverUrl: string;
  accessToken: string;
  refreshToken?: string;
  username: string;
}

/** 存储键：SecureStore 只接受字母、数字与 `._-`。 */
export const SESSION_STORAGE_KEY = 'unifold.session.v1';

const HTTP_URL = /^https?:\/\/[^\s/?#]+(\/[^\s]*)?$/i;

/** 规范化服务器地址：去首尾空格与末尾斜杠。 */
export function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/** 服务器地址必须是 http/https 的绝对地址（登录页与存储校验共用）。 */
export function isSupportedServerUrl(raw: string): boolean {
  return HTTP_URL.test(normalizeServerUrl(raw));
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 校验并收窄从存储读出的 JSON；任何字段不对都当作「没有会话」。 */
export function parseStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const serverUrl = asString(record.serverUrl);
  const accessToken = asString(record.accessToken);
  const username = asString(record.username);
  if (!serverUrl || !accessToken || !username || !isSupportedServerUrl(serverUrl)) return null;
  const refreshToken = asString(record.refreshToken);
  return refreshToken
    ? { serverUrl, accessToken, refreshToken, username }
    : { serverUrl, accessToken, username };
}

/** 读回上次登录的会话；读不到、坏了或 Keystore 不可用都回 `null`。 */
export async function loadStoredSession(): Promise<StoredSession | null> {
  try {
    return parseStoredSession(await SecureStore.getItemAsync(SESSION_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** 写入会话：只落这四个字段，多余的字段一律丢弃。 */
export async function saveStoredSession(session: StoredSession): Promise<void> {
  const payload: StoredSession = {
    serverUrl: session.serverUrl,
    accessToken: session.accessToken,
    username: session.username,
  };
  if (session.refreshToken) payload.refreshToken = session.refreshToken;
  await SecureStore.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(payload));
}

/** 彻底清空会话（登出、401/403 或服务端吊销后调用）。 */
export async function clearStoredSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
  } catch {
    // 键本来就不存在：已经是「清空」状态，无需报错。
  }
}
