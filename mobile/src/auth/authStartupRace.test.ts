import { createAuthStore } from './authStore';

const base = 'https://example.test';
const stored = { serverUrl: base, username: 'old', accessToken: 'fake-old', refreshToken: 'fake-refresh' };
const session = { username: 'old', role: 'owner' };
const newLogin = { serverUrl: base, username: 'new', password: 'synthetic' };
function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(status === 200 ? { data } : { error: { code: 'FORBIDDEN' } }), {
    status, headers: { 'Content-Type': 'application/json' },
  });
}
function defer<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const tick = () => new Promise<void>((done) => setTimeout(done, 0));

function fixture() {
  const checks: ReturnType<typeof defer<Response>>[] = [];
  const logout = defer<Response>();
  const clear = jest.fn(async () => {});
  const save = jest.fn(async () => {});
  const fetch = jest.fn((url: string) => {
    if (url.endsWith('/session')) {
      const reply = defer<Response>();
      checks.push(reply);
      return reply.promise;
    }
    if (url.endsWith('/logout')) return logout.promise;
    if (url.endsWith('/login')) return Promise.resolve(reply({ access_token: 'fake-new', refresh_token: 'fake-new-refresh' }));
    throw new Error('Unexpected fake path');
  }) as unknown as typeof globalThis.fetch;
  return { checks, logout, clear, save, store: createAuthStore({ fetch, load: async () => stored, clear, save, retryDelayMs: 0 }) };
}

it.each([200, 403])('ignores a late startup %i while the logout request is still pending', async (status) => {
  const { store, checks, logout, clear } = fixture();
  const checking = store.getState().checkSession();
  await tick();
  expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: true });
  const leaving = store.getState().logout();
  expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null });
  checks[0]!.resolve(reply(session, status));
  await checking;
  expect(store.getState()).toMatchObject({ phase: 'anonymous', client: null });
  logout.resolve(reply({ logged_out: true }));
  await leaving;
  expect(clear).toHaveBeenCalledTimes(1);
});

it('does not let an old check or the logout response clear a new login', async () => {
  const { store, checks, logout, clear, save } = fixture();
  const checking = store.getState().checkSession();
  await tick();
  const leaving = store.getState().logout();
  await store.getState().login(newLogin);
  const next = store.getState().client;
  expect(next).not.toBeNull();
  checks[0]!.resolve(reply(null, 403));
  logout.resolve(reply({ logged_out: true }));
  await Promise.all([checking, leaving]);
  expect(store.getState()).toMatchObject({ phase: 'authenticated', client: next, username: 'new' });
  expect(clear).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(1);
});

it('only lets the latest concurrent startup check alter the session', async () => {
  const { store, checks, clear } = fixture();
  const first = store.getState().checkSession();
  await tick();
  const second = store.getState().checkSession();
  await tick();
  checks[1]!.resolve(reply(session));
  await second;
  const client = store.getState().client;
  checks[0]!.resolve(reply(null, 403));
  await first;
  expect(store.getState()).toMatchObject({ phase: 'authenticated', offline: false, client });
  expect(clear).not.toHaveBeenCalled();
});
