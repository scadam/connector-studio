import { useSyncExternalStore } from 'react';

/*
 * What this browser learned from Copilot's answers: which connections of a person work, and which of the ready-made
 * questions did. It keeps no answer, and nothing that somebody typed.
 */

interface Known {
  /** By plugin and connection. */
  doors: Record<string, { open: boolean; at: number }>;
  /** By plugin and question. */
  asked: Record<string, { ok: boolean; at: number }>;
}

const KEY = 'studio.known';
const NOTHING: Known = { doors: {}, asked: {} };

function read(): Record<string, Known> {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return kept !== null && typeof kept === 'object' ? (kept as Record<string, Known>) : {};
  } catch {
    return {};
  }
}

let all = read();
const listeners = new Set<() => void>();

export function learn(person: string, { doors = {}, asked = {} }: Partial<Known>): void {
  const before = all[person] ?? NOTHING;
  all = { ...all, [person]: { doors: { ...before.doors, ...doors }, asked: { ...before.asked, ...asked } } };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Then it lasts as long as this window.
  }
  listeners.forEach((l) => l());
}

export const useKnown = (person: string): Known =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => all[person] ?? NOTHING,
  );
