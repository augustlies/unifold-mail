import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager } from '@tanstack/react-query';
import type { UnifoldClient } from '@unifold/shared';
import type { LocalePreference } from '@unifold/shared/i18n';
import { useSyncExternalStore } from 'react';

import { cacheScopeId, type MailCacheScope } from '../offline/queryPersistence';
import { setMobileLocale } from './mobileI18n';

let preference: LocalePreference = 'system';
const listeners = new Set<() => void>();
type LocaleSession = { client: UnifoldClient; key: string; revision: number };
let session: LocaleSession | null = null;
let stopWatchingNetwork: (() => void) | undefined;
const localWrites = new Map<string, Promise<void>>();
const serverWrites = new WeakMap<UnifoldClient, Promise<unknown>>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function apply(value: LocalePreference) {
  preference = value;
  setMobileLocale(value);
  listeners.forEach((listener) => listener());
}

function valid(value: unknown): value is LocalePreference {
  return value === 'system' || value === 'en-US' || value === 'zh-CN';
}

function saveLocal(key: string, value: LocalePreference) {
  const write = (localWrites.get(key) ?? Promise.resolve()).then(() => AsyncStorage.setItem(key, value)).catch(() => {});
  localWrites.set(key, write);
  void write.then(() => { if (localWrites.get(key) === write) localWrites.delete(key); });
}

/** Restore only this account's locale and reconcile in the background. */
export function restoreLocalePreference(client: UnifoldClient | null, scope?: MailCacheScope): void {
  const key = scope ? `unifold.mobile.locale:${cacheScopeId(scope)}` : null;
  if (session && session.client === client && session.key === key) return;
  stopWatchingNetwork?.();
  stopWatchingNetwork = undefined;
  session = null;
  apply('system');
  if (!client || !key) return;
  const next = { client, key, revision: 0 };
  session = next;
  const current = () => session === next && next.revision === 0;
  void (localWrites.get(key) ?? Promise.resolve()).then(() => AsyncStorage.getItem(key)).then((value) => {
    if (current() && valid(value)) apply(value);
  }).catch(() => {});

  let lookup = 0;
  const reconcile = () => {
    if (!current()) return;
    const request = ++lookup;
    void Promise.resolve().then(() => client.getPreferences()).then(({ locale }) => {
      if (!current() || request !== lookup || !valid(locale)) return;
      ++next.revision;
      stopWatchingNetwork?.();
      stopWatchingNetwork = undefined;
      apply(locale);
      saveLocal(key, locale);
    }).catch(() => {});
  };
  stopWatchingNetwork = onlineManager.subscribe((online) => { if (online) reconcile(); });
  if (onlineManager.isOnline()) reconcile();
}

/** Apply immediately and serialize outbound changes so the last choice wins. */
export async function chooseLocalePreference(client: UnifoldClient | null, value: LocalePreference): Promise<void> {
  const current = session?.client === client ? session : null;
  const revision = current ? ++current.revision : 0;
  if (current) {
    stopWatchingNetwork?.();
    stopWatchingNetwork = undefined;
  }
  apply(value);
  if (current) saveLocal(current.key, value);
  if (!client) return;
  const write = (serverWrites.get(client) ?? Promise.resolve()).catch(() => {}).then(() => {
    if (current && (session !== current || current.revision !== revision)) return;
    return client.updatePreferences({ locale: value });
  });
  serverWrites.set(client, write);
  await write.catch((error) => {
    if (!current || (session === current && current.revision === revision)) throw error;
  });
}

/** Observe the selected preference even when system and explicit locale resolve to the same language. */
export function useLocalePreference(): LocalePreference {
  return useSyncExternalStore(subscribe, () => preference);
}
