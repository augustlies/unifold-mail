import AsyncStorage from '@react-native-async-storage/async-storage';
import type { UnifoldClient } from '@unifold/shared';
import { waitFor } from '@testing-library/react-native';

import { cacheScopeId } from '../offline/queryPersistence';
import { chooseLocalePreference, restoreLocalePreference } from './localePreferences';
import { currentMobileLocale, setMobileLocale } from './mobileI18n';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const scope = { serverUrl: 'https://example.test', username: 'a' };
const key = `unifold.mobile.locale:${cacheScopeId(scope)}`;
const system = setMobileLocale('system');
const manual = system === 'en-US' ? 'zh-CN' : 'en-US';

function fixture() {
  let resolve!: (prefs: { locale: string }) => void;
  const preferences = new Promise<{ locale: string }>((done) => { resolve = done; });
  const updatePreferences = jest.fn(async () => {});
  const client = { getPreferences: () => preferences, updatePreferences } as unknown as UnifoldClient;
  return { resolve, client, updatePreferences };
}

afterEach(async () => { restoreLocalePreference(null); await AsyncStorage.clear(); });

it('restores the cached account locale while the server is pending, then refreshes the cache', async () => {
  const { client, resolve } = fixture();
  await AsyncStorage.setItem(key, manual);
  restoreLocalePreference(client, scope);
  await waitFor(() => expect(currentMobileLocale()).toBe(manual));
  resolve({ locale: 'system' });
  await waitFor(async () => {
    expect(currentMobileLocale()).toBe(system);
    expect(await AsyncStorage.getItem(key)).toBe('system');
  });
});

it('does not overwrite a fresh selection with a startup response or leak it into the next account', async () => {
  const old = fixture();
  restoreLocalePreference(old.client, scope);
  await chooseLocalePreference(old.client, manual);
  old.resolve({ locale: 'system' });
  await waitFor(async () => expect(await AsyncStorage.getItem(key)).toBe(manual));
  expect(currentMobileLocale()).toBe(manual);
  expect(old.updatePreferences).toHaveBeenCalledWith({ locale: manual });
  const next = fixture();
  restoreLocalePreference(next.client, { ...scope, username: 'b' });
  expect(currentMobileLocale()).toBe(system);
  restoreLocalePreference(null);
  next.resolve({ locale: manual });
  await Promise.resolve();
  await Promise.resolve();
  expect(currentMobileLocale()).toBe(system);
});
