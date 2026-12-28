import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from '../components/toast.tsx';
import { ApiError } from './api.ts';

interface Entry {
  data?: unknown;
  error?: Error;
  at: number;
  loading: boolean;
}

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
const loaders = new Map<string, () => Promise<unknown>>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const blank: Entry = { at: 0, loading: true };

async function load(key: string): Promise<void> {
  const loader = loaders.get(key);
  const current = cache.get(key);
  if (!loader || current?.loading) return;
  cache.set(key, { ...current, at: current?.at ?? 0, loading: true });
  emit();
  let entry: Entry;
  try {
    entry = { data: await loader(), at: Date.now(), loading: false };
  } catch (error) {
    entry = { ...current, error: error as Error, at: Date.now(), loading: false };
  }
  // A change that was made here in the meantime is newer than this answer.
  if (cache.get(key)?.loading) cache.set(key, entry);
  emit();
}

export interface Query<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** Shows what is already known right away and brings it up to date in the background. */
export function useQuery<T>(key: string | null, loader: () => Promise<T>, every = 0): Query<T> {
  const entry = useSyncExternalStore(subscribe, () => (key ? (cache.get(key) ?? blank) : blank));
  if (key) loaders.set(key, loader);
  useEffect(() => {
    if (!key) return;
    const known = cache.get(key);
    if (!known || Date.now() - known.at > 3000) void load(key);
    if (!every) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(key), every);
    return () => clearInterval(timer);
  }, [key, every]);
  const refresh = useCallback(async () => {
    if (key) await load(key);
  }, [key]);
  return { data: entry.data as T | undefined, error: entry.error, loading: entry.loading, refresh };
}

/** Puts a fresh copy into the cache after a change, and reloads anything else that may show it. */
export function setQuery(key: string, data: unknown, ...alsoReload: string[]): void {
  cache.set(key, { data, at: Date.now(), loading: false });
  emit();
  for (const other of alsoReload) if (loaders.has(other)) void load(other);
}

export function reload(...keys: string[]): void {
  for (const key of keys) {
    const known = cache.get(key);
    if (known) cache.set(key, { ...known, at: 0 });
    void load(key);
  }
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';

/** Runs a change, shows progress while it runs and explains any failure. */
export function useAction<A extends unknown[], R>(
  work: (...args: A) => Promise<R>,
  done?: string | ((r: R) => string),
) {
  const [busy, setBusy] = useState(false);
  const run = async (...args: A): Promise<R | undefined> => {
    if (busy) return undefined;
    setBusy(true);
    try {
      const result = await work(...args);
      const message = typeof done === 'function' ? done(result) : done;
      if (message) toast('ok', message);
      return result;
    } catch (error) {
      toast(error instanceof ApiError && error.status === 409 ? 'info' : 'stop', messageOf(error));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return [run, busy] as const;
}
