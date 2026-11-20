/**
 * 邮件缓存持久化测试：白名单、分页裁剪、对话串上限与有效期、按账号分键、登出清库。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient } from '@tanstack/react-query';
import type { DehydratedState } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';

import {
  MAIL_CACHE_KEY_PREFIX,
  MAIL_CACHE_MAX_AGE_MS,
  MAX_PERSISTED_THREADS,
  activateMailCache,
  cacheScopeId,
  clearPersistedMailCache,
  createMailCache,
  purgeLocalMailCache,
  resetLocalMailCache,
  shouldPersistQueryKey,
  trimPersistedClient,
  type MailCacheStorage,
} from './queryPersistence';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const NOW = 1_700_000_000_000;
const scope = { serverUrl: 'https://mail.example.com', username: 'ada@example.com' };

type Query = DehydratedState['queries'][number];

function query(queryKey: unknown[], data: unknown, dataUpdatedAt: number): Query {
  return { queryKey, queryHash: JSON.stringify(queryKey), state: { data, dataUpdatedAt, status: 'success' } } as unknown as Query;
}

function persisted(queries: Query[]): PersistedClient {
  return { buster: 'test', timestamp: NOW, clientState: { mutations: [], queries } };
}

function memoryStorage(initial: Record<string, string> = {}): MailCacheStorage & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => void map.set(key, value),
    removeItem: async (key) => void map.delete(key),
    getAllKeys: async () => [...map.keys()],
    multiRemove: async (keys) => keys.forEach((key) => map.delete(key)),
  };
}

describe('cacheScopeId', () => {
  it('同账号稳定、换号换服务器都不同，且不含用户名明文', () => {
    const id = cacheScopeId(scope);
    expect(id).toBe(cacheScopeId({ ...scope }));
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(id).not.toContain('ada');
    expect(cacheScopeId({ ...scope, username: 'bob@example.com' })).not.toBe(id);
    expect(cacheScopeId({ ...scope, serverUrl: 'https://other.example.com' })).not.toBe(id);
  });
});

describe('shouldPersistQueryKey', () => {
  it('只放行账号、文件夹、信件首屏与对话串', () => {
    expect(shouldPersistQueryKey(['accounts'])).toBe(true);
    expect(shouldPersistQueryKey(['folders', 'a1'])).toBe(true);
    expect(shouldPersistQueryKey(['messages', { limit: 30 }])).toBe(true);
    expect(shouldPersistQueryKey(['thread', 't1'])).toBe(true);
    expect(shouldPersistQueryKey(['agent-tokens'])).toBe(false);
    expect(shouldPersistQueryKey(['verification-codes', 5, 20])).toBe(false);
    expect(shouldPersistQueryKey(['approvals', 'list', 'pending'])).toBe(false);
    expect(shouldPersistQueryKey(['search', 'invoice', null, false])).toBe(false);
    expect(shouldPersistQueryKey([])).toBe(false);
  });
});

describe('trimPersistedClient', () => {
  it('无限查询只留第一页', () => {
    const client = persisted([
      query(['messages', { limit: 30 }], { pages: [{ messages: [1] }, { messages: [2] }], pageParams: ['', 'c1'] }, NOW),
    ]);
    const data = trimPersistedClient(client, NOW).clientState.queries[0]!.state.data as { pages: unknown[]; pageParams: unknown[] };
    expect(data.pages).toHaveLength(1);
    expect(data.pageParams).toEqual(['']);
  });

  it('对话串只留最近 50 条，7 天前的一律丢掉', () => {
    const fresh = Array.from({ length: 60 }, (_, index) => query(['thread', `t${index}`], { id: index }, NOW - index * 1000));
    const stale = query(['thread', 'old'], { id: 'old' }, NOW - MAIL_CACHE_MAX_AGE_MS - 1);
    const kept = trimPersistedClient(persisted([...fresh, stale]), NOW).clientState.queries;
    expect(kept).toHaveLength(MAX_PERSISTED_THREADS);
    const ids = kept.map((entry) => entry.queryKey[1]);
    expect(ids[0]).toBe('t0');
    expect(ids).not.toContain('old');
    expect(ids).not.toContain('t59');
  });

  it('白名单外的查询与 mutation 不落盘（令牌不进磁盘）', () => {
    const trimmed = trimPersistedClient(
      {
        buster: 'test',
        timestamp: NOW,
        clientState: {
          mutations: [{ mutationKey: ['send'] } as never],
          queries: [query(['accounts'], [{ id: 'a1' }], NOW), query(['agent-tokens'], [{ token: 'gy_pat_secret' }], NOW)],
        },
      },
      NOW,
    );
    expect(trimmed.clientState.queries.map((entry) => entry.queryKey[0])).toEqual(['accounts']);
    expect(trimmed.clientState.mutations).toEqual([]);
    expect(JSON.stringify(trimmed)).not.toContain('gy_pat_secret');
  });
});

describe('createMailCache', () => {
  it('按账号分键：换号读不到别人的缓存', async () => {
    const storage = memoryStorage();
    const ada = createMailCache(scope, storage);
    await ada.persister.persistClient(persisted([query(['accounts'], [{ id: 'a1' }], NOW)]));
    expect(await storage.getItem(`${MAIL_CACHE_KEY_PREFIX}:${ada.scopeId}`)).toBeTruthy();

    const bob = createMailCache({ ...scope, username: 'bob@example.com' }, storage);
    expect(await bob.persister.restoreClient()).toBeUndefined();
    expect(await ada.persister.restoreClient()).toMatchObject({ clientState: { queries: [{ queryKey: ['accounts'] }] } });
  });

  it('落盘前裁剪分页与白名单', async () => {
    const storage = memoryStorage();
    const cache = createMailCache(scope, storage);
    await cache.persister.persistClient(
      persisted([
        query(['messages', { limit: 30 }], { pages: [{ messages: [1] }, { messages: [2] }], pageParams: ['', 'c1'] }, NOW),
        query(['agent-tokens'], [{ token: 'gy_pat_secret' }], NOW),
      ]),
    );
    const raw = await storage.getItem(`${MAIL_CACHE_KEY_PREFIX}:${cache.scopeId}`);
    expect(raw).not.toContain('gy_pat_secret');
    const parsed = JSON.parse(raw ?? '{}') as PersistedClient;
    expect(parsed.clientState.queries).toHaveLength(1);
    expect((parsed.clientState.queries[0]!.state.data as { pages: unknown[] }).pages).toHaveLength(1);
  });

  it('关写闸后不再写盘，clear 删掉所有账号的缓存键', async () => {
    const storage = memoryStorage({ 'unrelated.key': 'keep' });
    const cache = createMailCache(scope, storage);
    await cache.persister.persistClient(persisted([query(['accounts'], [], NOW)]));
    expect(storage.map.size).toBe(2);

    await cache.clear();
    expect([...storage.map.keys()]).toEqual(['unrelated.key']);
    expect(await cache.persister.restoreClient()).toBeUndefined();
  });

  it('清库后在途的节流写入不会把旧数据写回来', async () => {
    const storage = memoryStorage();
    const cache = createMailCache(scope, storage);
    await cache.persister.persistClient(persisted([query(['accounts'], [], NOW)]));
    await cache.clear();
    await cache.persister.persistClient(persisted([query(['accounts'], [{ id: 'late' }], NOW)]));
    expect([...storage.map.keys()]).toEqual([]);
  });
});

describe('登出清库', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('clearPersistedMailCache 删掉本机所有账号的缓存键，不碰别的键', async () => {
    await AsyncStorage.setItem(`${MAIL_CACHE_KEY_PREFIX}:aaaaaaaaaaaaaaaa`, '{}');
    await AsyncStorage.setItem(`${MAIL_CACHE_KEY_PREFIX}:bbbbbbbbbbbbbbbb`, '{}');
    await AsyncStorage.setItem('unrelated.key', 'keep');
    const cache = activateMailCache(scope);
    await cache.persister.persistClient(persisted([query(['accounts'], [], NOW)]));

    await clearPersistedMailCache();
    expect(await AsyncStorage.getAllKeys()).toEqual(['unrelated.key']);
  });

  it('purgeLocalMailCache 先清内存再清磁盘', async () => {
    const client = new QueryClient();
    client.setQueryData(['accounts'], [{ id: 'a1' }]);
    const cache = activateMailCache(scope);
    await cache.persister.persistClient(persisted([query(['accounts'], [], NOW)]));

    await purgeLocalMailCache(client);
    expect(client.getQueryData(['accounts'])).toBeUndefined();
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });
});

it('settings reset drains native writes, drops old throttled snapshots, and resumes the same scoped writer', async () => {
  const otherKey = `${MAIL_CACHE_KEY_PREFIX}:other`;
  await AsyncStorage.setItem(otherKey, 'other account');
  const client = new QueryClient();
  const cache = activateMailCache(scope);
  const key = `${MAIL_CACHE_KEY_PREFIX}:${cache.scopeId}`;
  const originalSet = AsyncStorage.setItem.bind(AsyncStorage);
  let entered!: () => void;
  const writing = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const pause = new Promise<void>((resolve) => { release = resolve; });
  const nativeWrite = jest.spyOn(AsyncStorage, 'setItem').mockImplementationOnce(async (k, value) => {
    entered();
    await pause;
    await originalSet(k, value);
  });
  try {
    const old = persisted([query(['accounts'], ['old'], NOW)]);
    client.setQueryData(['accounts'], ['old in memory']);
    const inFlight = cache.persister.persistClient(old);
    await writing;
    const throttled = cache.persister.persistClient(old);
    const resetting = resetLocalMailCache(client);
    release();
    await Promise.all([inFlight, throttled, resetting]);
    expect(client.getQueryData(['accounts'])).toBeUndefined();
    await cache.persister.persistClient(persisted([query(['accounts'], ['fresh'], NOW)]));
    const raw = await AsyncStorage.getItem(key);
    expect(raw).toContain('fresh');
    expect(raw).not.toContain('old');
    expect(await AsyncStorage.getItem(otherKey)).toBe('other account');
  } finally {
    nativeWrite.mockRestore();
    await purgeLocalMailCache(client);
  }
});
