import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';

const writes = new Map<string, Promise<void>>();
const empty: string[] = [];

function save(key: string, ids: string[]) {
  const write = (writes.get(key) ?? Promise.resolve())
    .then(() => AsyncStorage.setItem(key, JSON.stringify(ids)))
    .catch(() => {});
  writes.set(key, write);
  void write.then(() => { if (writes.get(key) === write) writes.delete(key); });
}

function merge(saved: string[], ids: string[]) {
  const remaining = new Set(ids);
  return [...saved.filter((id) => remaining.delete(id)), ...remaining];
}

/** Keep the local directory order independent of query cache and server ordering. */
export function useMailboxAccountOrder(scope: string, ids: string[], fresh: boolean) {
  const key = `unifold.mobile.mailbox-order:${scope}`;
  const [stored, setStored] = useState<{ key: string; ids: string[]; readable: boolean }>();
  useEffect(() => {
    let active = true;
    void (writes.get(key) ?? Promise.resolve()).then(() => AsyncStorage.getItem(key)).then((raw) => {
      let value: unknown;
      try { value = raw === null ? [] : JSON.parse(raw); } catch { value = []; }
      if (active) setStored({ key, ids: Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [], readable: true });
    }).catch(() => { if (active) setStored({ key, ids: [], readable: false }); });
    return () => { active = false; };
  }, [key]);

  const ready = stored?.key === key;
  const saved = ready ? stored.ids : empty;
  const order = useMemo(() => merge(saved, ids), [saved, ids]);
  const update = useCallback((next: string[]) => {
    setStored({ key, ids: next, readable: true });
    save(key, next);
  }, [key]);

  useEffect(() => {
    // A cached/offline snapshot might omit IDs; only prune after a real refresh.
    if (!fresh || !ready || !stored.readable || saved.length === 0 || JSON.stringify(saved) === JSON.stringify(order)) return;
    update(order);
  }, [fresh, order, ready, saved, stored, update]);

  const move = (id: string, target: string) => {
    if (!ready || id === target) return false;
    const from = order.indexOf(id), to = order.indexOf(target);
    if (from < 0 || to < 0) return false;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, id);
    // Preserve preferences for IDs temporarily absent from an offline snapshot.
    update(fresh ? next : [...next, ...saved.filter((entry) => !order.includes(entry))]);
    return true;
  };

  return { order, ready, move };
}
