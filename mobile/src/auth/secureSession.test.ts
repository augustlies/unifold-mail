import * as SecureStore from 'expo-secure-store';

import {
  SIGNED_OUT_MARKER,
  clearStoredSession,
  loadStoredSession,
  parseStoredSession,
  saveStoredSession,
} from './secureSession';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const keystore = SecureStore as unknown as {
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

const SESSION = {
  serverUrl: 'https://mail.example.test',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  username: 'ada',
};

interface FakeOptions {
  setFails?: () => boolean;
  deleteFails?: () => boolean;
}

/** 用内存变量模拟 Keystore；`setFails`/`deleteFails` 每次调用都会问一次。 */
function fakeKeystore(initial: string | null, options: FakeOptions = {}) {
  let value = initial;
  keystore.getItemAsync.mockImplementation(async () => value);
  keystore.setItemAsync.mockImplementation(async (_key: string, next: string) => {
    if (options.setFails?.()) throw new Error('keystore set failed');
    value = next;
  });
  keystore.deleteItemAsync.mockImplementation(async () => {
    if (options.deleteFails?.()) throw new Error('keystore delete failed');
    value = null;
  });
  return { read: () => value };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('secureSession 读写', () => {
  it('保存后能读回，且只落四个字段', async () => {
    const store = fakeKeystore(null);
    await saveStoredSession({ ...SESSION, extra: 'drop-me' } as never);

    expect(JSON.parse(store.read() ?? '{}')).toEqual(SESSION);
    expect(await loadStoredSession()).toEqual(SESSION);
  });

  it('登出标记与坏数据都解析成「没有会话」', () => {
    expect(parseStoredSession(SIGNED_OUT_MARKER)).toBeNull();
    expect(parseStoredSession('not-json')).toBeNull();
    expect(parseStoredSession(JSON.stringify({ ...SESSION, serverUrl: 'mail.example.test' }))).toBeNull();
  });
});

describe('clearStoredSession 清空与确认', () => {
  it('键本来不存在也算清空成功', async () => {
    fakeKeystore(null);
    await expect(clearStoredSession()).resolves.toBeUndefined();
    expect(await loadStoredSession()).toBeNull();
  });

  it('删除失败但覆盖成功时不抛错，读回也没有会话', async () => {
    const store = fakeKeystore(JSON.stringify(SESSION), { deleteFails: () => true });
    await expect(clearStoredSession()).resolves.toBeUndefined();
    expect(store.read()).toBe(SIGNED_OUT_MARKER);
    expect(await loadStoredSession()).toBeNull();
  });

  it('删除与首次覆盖都失败时，再覆盖并重删一次', async () => {
    let setCalls = 0;
    let deleteCalls = 0;
    const store = fakeKeystore(JSON.stringify(SESSION), {
      setFails: () => {
        setCalls += 1;
        return setCalls === 1;
      },
      deleteFails: () => {
        deleteCalls += 1;
        return deleteCalls === 1;
      },
    });

    await expect(clearStoredSession()).resolves.toBeUndefined();
    expect(deleteCalls).toBe(2);
    expect(store.read()).toBeNull();
    expect(await loadStoredSession()).toBeNull();
  });

  it('删除与覆盖都失败、残留有效会话时抛错，绝不静默成功', async () => {
    fakeKeystore(JSON.stringify(SESSION), { setFails: () => true, deleteFails: () => true });
    await expect(clearStoredSession()).rejects.toThrow('SESSION_CLEAR_FAILED');
  });
});

describe('clearStoredSession 读回确认', () => {
  it('覆盖、删除与读回都抛错时抛 SESSION_CLEAR_FAILED', async () => {
    fakeKeystore(JSON.stringify(SESSION), { setFails: () => true, deleteFails: () => true });
    keystore.getItemAsync.mockImplementation(async () => {
      throw new Error('keystore read failed');
    });

    await expect(clearStoredSession()).rejects.toThrow('SESSION_CLEAR_FAILED');
  });

  it('读回抛错时即使删除成功也按未清空处理，不静默成功', async () => {
    fakeKeystore(JSON.stringify(SESSION));
    keystore.getItemAsync.mockImplementation(async () => {
      throw new Error('keystore read failed');
    });

    await expect(clearStoredSession()).rejects.toThrow('SESSION_CLEAR_FAILED');
    // 启动读取仍然把读失败当「没有会话」，不受影响。
    await expect(loadStoredSession()).resolves.toBeNull();
  });
});
