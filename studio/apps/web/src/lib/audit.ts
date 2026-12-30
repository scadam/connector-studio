import { useSyncExternalStore } from 'react';
import { api, ApiError, type AuditRecord } from './api.ts';

/** How far back somebody can look, in hours. */
export const PERIODS = {
  '24': { label: 'Last day', text: 'the last day' },
  '168': { label: 'Last week', text: 'the last week' },
  '720': { label: 'Last month', text: 'the last month' },
  '4320': { label: '6 months', text: 'the last 6 months' },
} as const;
export type Period = keyof typeof PERIODS;

/** A search with more records than this belongs in Purview itself. */
const MOST_RECORDS = 5000;
const DAY = 86_400_000;

export interface AuditSearch {
  /** What Purview calls it. Empty until Purview has accepted it. */
  id: string;
  hours: Period;
  started: number;
  state: 'running' | 'done' | 'failed';
  /** How many records have arrived. */
  read: number;
  /** Newest first. While a search runs, they are those of the one before. */
  records: AuditRecord[];
  /** Whether Purview has more of them. */
  partial: boolean;
  error: string;
  /** Whether its owner knows how it ended. */
  seen: boolean;
}

// The search belongs to the whole app and not to one page, so it goes on wherever its owner goes.
let search: AuditSearch | null = null;
let owner = '';
/** Counts the searches, so an older one notices that it no longer matters. */
let turn = 0;
const listeners = new Set<() => void>();

const KEY = 'studio.audit';
/** What it takes to find a search again. The records themselves stay in Purview. */
type Kept = Pick<AuditSearch, 'id' | 'hours' | 'started' | 'seen'> & { owner: string };

function remember(): void {
  try {
    if (search?.id && search.state !== 'failed') {
      const { id, hours, started, seen } = search;
      localStorage.setItem(KEY, JSON.stringify({ id, hours, started, seen, owner } satisfies Kept));
    } else if (search?.state === 'failed') localStorage.removeItem(KEY);
  } catch {
    // A browser that keeps nothing can still finish the search while the app is open.
  }
}

function recall(): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null;
    return kept && kept.hours in PERIODS && kept.owner === owner && Date.now() - kept.started < DAY ? kept : null;
  } catch {
    return null;
  }
}

function change(next: Partial<AuditSearch>): void {
  search = { ...search!, ...next };
  remember();
  listeners.forEach((l) => l());
}

const begin = (known: Pick<AuditSearch, 'id' | 'hours' | 'started' | 'seen'>): number => {
  // What an earlier search found stays until the new one is done.
  change({ state: 'running', read: 0, records: search?.records ?? [], partial: false, error: '', ...known });
  return ++turn;
};
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Purview did not answer.');
/** A search takes minutes, so a network that is gone for a moment mustn't end it. */
const passes = (error: unknown) =>
  error instanceof ApiError && (error.status === 0 || error.status === 429 || error.status >= 500);

/** Waits for Purview, and collects the records. */
async function follow(mine: number): Promise<void> {
  const { id, started } = search!;
  const found = new Map<string, AuditRecord>();
  let next = '';
  let misses = 0;
  while (mine === turn) {
    try {
      const page = await api.readAudit(id, next);
      if (mine !== turn) return;
      misses = 0;
      if (page.state === 'failed')
        return change({ state: 'failed', error: 'Purview could not finish this search. Try a shorter period.' });
      if (page.state === 'done') {
        for (const r of page.records) found.set(r.id, r);
        next = page.next;
        if (next && found.size < MOST_RECORDS) {
          change({ read: found.size });
          continue;
        }
        // The pages come in no particular order, so the list only makes sense once they are all here.
        const records = [...found.values()].sort((a, b) => b.at.localeCompare(a.at));
        return change({ state: 'done', records, partial: Boolean(next) });
      }
    } catch (error) {
      if (mine !== turn) return;
      if (!passes(error) || ++misses > 10) return change({ state: 'failed', error: messageOf(error) });
    }
    await new Promise((r) => setTimeout(r, Date.now() - started < 60_000 ? 4000 : 8000));
  }
}

/** Starts a search. It replaces the one before. */
export async function searchAudit(hours: Period): Promise<void> {
  const mine = begin({ id: '', hours, started: Date.now(), seen: false });
  try {
    const { id } = await api.startAudit(Number(hours), '');
    if (mine !== turn) return;
    change({ id });
  } catch (error) {
    if (mine === turn) change({ state: 'failed', error: messageOf(error) });
    return;
  }
  await follow(mine);
}

/**
 * Carries on with a search from before this page was loaded. One whose outcome its owner has seen already only comes
 * back when they look for it.
 */
export function resumeAudit(person: string, looking = false): void {
  owner = person;
  const kept = search ? null : recall();
  if (kept && (looking || !kept.seen)) void follow(begin(kept));
}

/** Older than this, a search says too little about what somebody did just now. */
const STALE = 1_800_000;

/** Shows what Purview has: the last search if it is recent, or else a new one. It goes on when its owner moves on. */
export function lookAtAudit(person: string): void {
  resumeAudit(person, true);
  if (!search || (search.state !== 'running' && Date.now() - search.started > STALE))
    void searchAudit(search?.hours ?? '168');
}

/** Its owner has seen how it ended. */
export const noticeAudit = () => {
  if (search && !search.seen && search.state !== 'running') change({ seen: true });
};

export const useAudit = (): AuditSearch | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => search,
  );
