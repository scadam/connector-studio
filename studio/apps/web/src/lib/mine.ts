import { useSyncExternalStore } from 'react';

/** Questions that somebody added to a plugin. They stay in their browser. */
const keyOf = (plugin: string) => `studio.questions.${plugin}`;

function read(plugin: string): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(plugin)) ?? '[]') as unknown;
    return Array.isArray(kept) ? kept.filter((q): q is string => typeof q === 'string') : [];
  } catch {
    return [];
  }
}

const NONE: string[] = [];
const lists = new Map<string, string[]>();
let version = 0;
const listeners = new Set<() => void>();

export function mineOf(plugin: string): string[] {
  if (!lists.has(plugin)) lists.set(plugin, read(plugin));
  return lists.get(plugin) ?? NONE;
}

export function keepMine(plugin: string, questions: string[]): void {
  lists.set(plugin, questions);
  version++;
  try {
    localStorage.setItem(keyOf(plugin), JSON.stringify(questions));
  } catch {
    // They stay until the page is closed.
  }
  listeners.forEach((l) => l());
}

/** Shows a page again when somebody adds or removes one. */
export const useMine = (): number =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => version,
  );
