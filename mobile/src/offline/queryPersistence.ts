/**
 * 归一（Unifold）安卓邮件缓存持久化（M9-T14）。
 *
 * 冷启动与飞行模式先用磁盘里的上一份缓存渲染，再静默刷新。落盘是**严格白名单**：只存
 * `['accounts']`、`['folders', id]`、`['messages', params]`（只留首屏一页）与最近打开的
 * 50 条 `['thread', id]`（7 天内）；会话、AI 令牌、验证码、审批明细、搜索一律不落盘。
 * 键名与 buster 都带「服务器地址 + 用户名」的短哈希，换号不串数据也不暴露用户名；
 * 登出 / 401 走 `purgeLocalMailCache()`：先停写闸，再清内存与磁盘。
 */
import AsyncStorage, { type AsyncStorageStatic } from '@react-native-async-storage/async-storage';
import type { DehydratedState, QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { PersistedClient, Persister, PersistQueryClientOptions } from '@tanstack/react-query-persist-client';

/** 缓存键前缀（真实键为 `<前缀>:<scope>`，一个账号一把键）。 */
export const MAIL_CACHE_KEY_PREFIX = 'unifold.mailCache.v1';
/** 缓存有效期：7 天。 */
export const MAIL_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** 最多保留最近打开的对话串条数。 */
export const MAX_PERSISTED_THREADS = 50;
/** 允许落盘的查询根键（白名单，其余一律不写）。 */
export const PERSISTED_QUERY_ROOTS = ['accounts', 'folders', 'messages', 'thread'] as const;

/** 存储适配器（`AsyncStorage` 的子集，测试注入内存实现）。 */
export type MailCacheStorage = Pick<AsyncStorageStatic, 'getItem' | 'setItem' | 'removeItem' | 'getAllKeys' | 'multiRemove'>;

/** 缓存作用域：服务器地址 + 用户名。 */
export interface MailCacheScope {
  serverUrl: string;
  username: string;
}

type PersistedQuery = DehydratedState['queries'][number];

/** 作用域短哈希（双 FNV-1a → 16 位 hex）：不把用户名明文写进键名。 */
export function cacheScopeId(scope: MailCacheScope): string {
  const input = `${scope.serverUrl.trim().toLowerCase()}\u0000${scope.username.trim()}`;
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}

/** 查询键是否在白名单内（只认根键，其余查询不落盘）。 */
export function shouldPersistQueryKey(queryKey: readonly unknown[]): boolean {
  const root = queryKey[0];
  return typeof root === 'string' && (PERSISTED_QUERY_ROOTS as readonly string[]).includes(root);
}

/** 无限查询只留第一页：翻过的分页不进磁盘。 */
function trimMessagesPage(query: PersistedQuery): PersistedQuery {
  const data = query.state.data as { pages?: unknown[]; pageParams?: unknown[] } | undefined;
  if (!data || !Array.isArray(data.pages) || data.pages.length <= 1) return query;
  const pageParams = Array.isArray(data.pageParams) ? data.pageParams.slice(0, 1) : data.pageParams;
  return { ...query, state: { ...query.state, data: { ...data, pages: data.pages.slice(0, 1), pageParams } } };
}

/** 落盘前裁剪：分页只留首屏、对话串只留最近 50 条且不超过 7 天、mutation 一律不存。 */
export function trimPersistedClient(client: PersistedClient, now: number = Date.now()): PersistedClient {
  const cutoff = now - MAIL_CACHE_MAX_AGE_MS;
  const kept: PersistedQuery[] = [];
  const threads: PersistedQuery[] = [];
  for (const query of client.clientState.queries) {
    if (!shouldPersistQueryKey(query.queryKey)) continue;
    const root = query.queryKey[0];
    if (root === 'thread') {
      if (query.state.dataUpdatedAt >= cutoff) threads.push(query);
    } else {
      kept.push(root === 'messages' ? trimMessagesPage(query) : query);
    }
  }
  threads.sort((left, right) => right.state.dataUpdatedAt - left.state.dataUpdatedAt);
  return {
    ...client,
    clientState: { ...client.clientState, queries: [...kept, ...threads.slice(0, MAX_PERSISTED_THREADS)], mutations: [] },
  };
}

/** 删掉本机所有账号的缓存键（按前缀，不碰 AsyncStorage 里别的东西）。 */
async function removeMailCacheKeys(storage: MailCacheStorage): Promise<void> {
  const keys = await storage.getAllKeys();
  const mine = keys.filter((key) => key.startsWith(`${MAIL_CACHE_KEY_PREFIX}:`));
  if (mine.length > 0) await storage.multiRemove(mine);
}

/** 一个账号的缓存句柄。 */
export interface MailCache {
  persister: Persister;
  /** 作用域短哈希，同时用作 `buster`。 */
  scopeId: string;
  /** 关写闸：之后任何在途的节流写入都被丢弃。 */
  close(): void;
  /** 关写闸并删掉本机所有账号的缓存。 */
  clear(): Promise<void>;
}

/** 建一个绑定作用域的缓存（键与 buster 都带 scopeId，换号不串数据）。 */
export function createMailCache(
  scope: MailCacheScope,
  storage: MailCacheStorage = AsyncStorage,
  now: () => number = Date.now,
): MailCache {
  const scopeId = cacheScopeId(scope);
  let closed = false;
  const persister = createAsyncStoragePersister({
    storage: {
      getItem: (key) => (closed ? Promise.resolve(null) : storage.getItem(key)),
      setItem: (key, value) => (closed ? Promise.resolve() : storage.setItem(key, value)),
      removeItem: (key) => (closed ? Promise.resolve() : storage.removeItem(key)),
    },
    key: `${MAIL_CACHE_KEY_PREFIX}:${scopeId}`,
    serialize: (client) => JSON.stringify(trimPersistedClient(client, now())),
  });
  return {
    persister,
    scopeId,
    close: () => {
      closed = true;
    },
    clear: async () => {
      closed = true;
      await removeMailCacheKeys(storage);
    },
  };
}

/** `PersistQueryClientProvider` 的持久化选项：7 天有效期、按作用域 bust、只脱水白名单查询。 */
export function mailCachePersistOptions(cache: MailCache): Omit<PersistQueryClientOptions, 'queryClient'> {
  return {
    persister: cache.persister,
    maxAge: MAIL_CACHE_MAX_AGE_MS,
    buster: cache.scopeId,
    dehydrateOptions: {
      shouldDehydrateQuery: (query) => query.state.status === 'success' && shouldPersistQueryKey(query.queryKey),
      shouldDehydrateMutation: () => false,
    },
  };
}

let activeCache: MailCache | null = null;

/** 登录确认后激活本账号的缓存；同一时刻只有一个作用域可写。 */
export function activateMailCache(scope: MailCacheScope): MailCache {
  activeCache?.close();
  activeCache = createMailCache(scope);
  return activeCache;
}

/** 登出 / 401 清磁盘缓存：先停写闸，再删掉本机所有账号的缓存键。 */
export async function clearPersistedMailCache(): Promise<void> {
  const cache = activeCache;
  activeCache = null;
  cache?.close();
  await removeMailCacheKeys(AsyncStorage);
}

/** 登出 / 401 全量清退：先停持久化与在途查询，再清内存与磁盘（顺序不能反，防止旧数据被写回）。 */
export async function purgeLocalMailCache(queryClient: QueryClient): Promise<void> {
  activeCache?.close();
  await queryClient.cancelQueries();
  queryClient.clear();
  await clearPersistedMailCache();
}
