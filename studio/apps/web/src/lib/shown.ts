import { type Plugin, type Trace } from '@studio/core';
import { api } from './api.ts';
import { useQuery } from './query.ts';
import { useAsked } from './runs.ts';
import { useStudio } from './studio.ts';
import { useWorkspace } from './workspace.ts';

/** The plugins that somebody can show: the deployed ones of the demo that they look at. */
export function useShown(): { plugins: Plugin[]; ready: boolean } {
  const { now } = useWorkspace();
  const everything = useQuery('overview', api.overview).data?.plugins;
  const deployed = (everything ?? []).filter((p) => p.state === 'deployed');
  const plugins = now ? deployed.filter((p) => now.plugins.includes(p.id)) : deployed;
  return { plugins, ready: everything !== undefined };
}

/** What a search needs to find the question that was asked last. */
export function useTrace(): Trace {
  const { me } = useStudio();
  const run = useAsked().find((a) => a.run)?.run;
  return { upn: me.upn, ...(run ? { at: run.at, conversation: run.conversation, plugin: run.calls[0]?.plugin } : {}) };
}
