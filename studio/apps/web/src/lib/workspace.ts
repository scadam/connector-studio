import { type Shared, sharedOf, type Workspace } from '@studio/core';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { api, type Etag } from './api.ts';
import { chosen, onChosen } from './chosen.ts';
import { useQuery } from './query.ts';
import { useStudio } from './studio.ts';

export interface Look {
  all: Etag<Workspace>[];
  /** The workspace that this person looks at. Null while they look at everything. */
  now: Etag<Workspace> | null;
  /** Whether the pages show a connection or a plugin right now. */
  shows: (item: { id: string }) => boolean;
}

/** Which workspace somebody looks at. Pages use it to leave out what the others need. */
export function useWorkspace(): Look {
  const id = useSyncExternalStore(onChosen, chosen);
  const all = useQuery('overview', api.overview).data?.workspaces ?? NONE;
  const now = all.find((w) => w.id === id) ?? null;
  const shows = useCallback(
    (item: { id: string }) => !now || now.connections.includes(item.id) || now.plugins.includes(item.id),
    [now],
  );
  return { all, now, shows };
}

const NONE: Etag<Workspace>[] = [];

/** What is there once for every workspace. Null until the Studio knows. */
export function useShared(): Shared | null {
  const { config } = useStudio();
  const gateways = useQuery('gateways', api.gateways, 60_000);
  const rules = useQuery('rules', api.rules).data;
  // Somebody without access to Azure can still look at workspaces.
  const found = gateways.data ?? (gateways.error ? [] : undefined);
  return useMemo(() => (found && rules ? sharedOf(config, found, rules) : null), [config, found, rules]);
}

/** What each demo system is called, by its ID. */
export function useNames(): Map<string, string> {
  const demos = useQuery('demos', api.demos).data;
  return useMemo(() => new Map(demos?.map((d) => [d.id, d.product])), [demos]);
}
