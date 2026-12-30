import { type CopilotRun, resumed } from '@studio/core';
import { useSyncExternalStore } from 'react';
import { api } from './api.ts';
import { messageOf } from './query.ts';

/**
 * Questions that somebody asked Copilot from the Studio. They hold what was sent and answered, so they stay in this
 * window and are gone when it closes. They belong to the app and not to a page, so an answer arrives wherever its owner
 * is by then.
 */
export interface Asked {
  id: string;
  /** What somebody typed, and the plugin that they named. */
  question: string;
  plugin: string;
  /** What Copilot got, word for word. */
  sent: string;
  /** Whether Copilot went another way at first, so that the Studio asked once more. */
  again: boolean;
  /** Which page wants to know: the ID of a plugin, or nothing for the page that shows it all. */
  about: string;
  since: number;
  state: 'running' | 'ended' | 'failed';
  run: CopilotRun | null;
  error: string;
}

/** Nobody looks further back in one demo. */
const MOST = 60;
let all: Asked[] = [];
const listeners = new Set<() => void>();
const set = (next: Asked[]) => {
  all = next.slice(0, MOST);
  listeners.forEach((l) => l());
};
const change = (id: string, next: Partial<Asked>) => set(all.map((a) => (a.id === id ? { ...a, ...next } : a)));
/** Who wants to learn from each answer. A question can have several, because it can wait for the person. */
const watching = new Map<string, (run: CopilotRun) => void>();

async function follow(id: string, work: () => Promise<CopilotRun>, allowed = true): Promise<CopilotRun | null> {
  try {
    const next = await work();
    // What happened before a sign-in or a yes belongs to the same question.
    const before = all.find((a) => a.id === id)?.run;
    const run = before ? resumed(before, next, allowed) : next;
    change(id, { state: 'ended', run });
    watching.get(id)?.(run);
    return run;
  } catch (error) {
    change(id, { state: 'failed', error: messageOf(error) });
    return null;
  }
}

/** Asks Copilot. The answer comes later, and everybody who looks at the list sees it. */
export function ask(
  question: string,
  {
    plugin = '',
    about = '',
    sent = question,
    instead,
    seen,
  }: {
    plugin?: string;
    about?: string;
    sent?: string;
    /** Clearer words for the same question, if an answer calls for them. */
    instead?: (run: CopilotRun) => string;
    seen?: (run: CopilotRun) => void;
  } = {},
): { id: string; done: Promise<CopilotRun | null> } {
  const id = crypto.randomUUID();
  const since = Date.now();
  set([{ id, question, plugin, sent, again: false, about, since, state: 'running', run: null, error: '' }, ...all]);
  if (seen) watching.set(id, seen);
  const work = async () => {
    const run = await api.ask(sent);
    const clearer = instead?.(run);
    if (!clearer) return run;
    change(id, { sent: clearer, again: true });
    return api.ask(clearer);
  };
  return { id, done: follow(id, work) };
}

/** Goes on after a sign-in, a yes or a no, or with more words. */
export function goOn(id: string, answer: { allow?: boolean; words?: string } = {}): void {
  const asked = all.find((a) => a.id === id);
  if (!asked?.run?.pause) return;
  change(id, { state: 'running', since: Date.now() });
  void follow(id, () => api.resume(asked.run!, answer), answer.allow !== false);
}

export const useAsked = (about = ''): Asked[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => all,
  ).filter((a) => a.about === about);
