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

/** 登出标记：覆盖会话键后即使删不掉，也解析不出任何会话（防残留复活）。 */
export const SIGNED_OUT_MARKER = '{"signedOut":true}';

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

/** 校验并收窄从存储读出的 JSON；字段不对或是登出标记，都当作「没有会话」。 */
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

/** 读原始字符串；Keystore 不可用按「没有会话」处理。 */
async function readRaw(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** 读回上次登录的会话；读不到、坏了或是登出标记都回 `null`。 */
export async function loadStoredSession(): Promise<StoredSession | null> {
  return parseStoredSession(await readRaw());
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

/** 读回确认：读取失败必须抛错，不能和「键不存在（null）」混为一谈。 */
async function readForVerify(): Promise<string | null> {
  return SecureStore.getItemAsync(SESSION_STORAGE_KEY);
}

/** 用登出标记覆盖会话键；覆盖失败也不抛，交给读回确认兜底。 */
async function overwriteWithMarker(): Promise<void> {
  try {
    await SecureStore.setItemAsync(SESSION_STORAGE_KEY, SIGNED_OUT_MARKER);
  } catch {
    // 覆盖失败也继续尝试删除。
  }
}

/**
 * 彻底清空会话（登出、401/403 或服务端吊销后调用）。
 *
 * 先用登出标记覆盖（删不掉也不会被当成有效会话），再删除并读回确认；仍能读出
 * 有效会话、或读回本身失败，都按「删不掉」处理：覆盖后再删一次，最后仍确认不了
 * 就抛错——绝不静默「清空成功」。键本来不存在（读回 null）不算错。
 */
export async function clearStoredSession(): Promise<void> {
  await overwriteWithMarker();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
    } catch {
      // 删除失败：靠下面的读回确认决定要不要重试。
    }
    let cleared = false;
    try {
      cleared = !parseStoredSession(await readForVerify());
    } catch {
      cleared = false; // 读回也失败：没有确认到「已清空」，继续重试。
    }
    if (cleared) return;
    await overwriteWithMarker();
  }
  throw new Error('SESSION_CLEAR_FAILED');
}
