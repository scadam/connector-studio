import {
  asGuid,
  type CallRoute,
  type Connection,
  type CopilotRun,
  isPublished,
  isWhole,
  nameParts,
  pointsOf,
  recordedTool,
  type RouteFacts,
  type RunCall,
} from '@studio/core';
import { api, type AuditRecord, type ToolCall } from './api.ts';
import { useQuery } from './query.ts';

/**
 * Which connection a call went to. A plugin names the address that the connection was published with. A call that
 * somebody allowed has only a name, and somebody may have changed what stands in brackets behind it.
 */
export const connectionOf = (call: Pick<RunCall, 'url' | 'system'>, all: Connection[]): Connection | undefined =>
  call.url
    ? (all.find((c) => c.deployed?.endpoint === call.url) ?? all.find((c) => c.system.url === call.url))
    : (all.find((c) => c.displayName === call.system) ??
      all.find((c) => nameParts(c.displayName).system === nameParts(call.system).system));

/** How long the logs may take. A call through a gateway mostly shows up after ten seconds. */
const PATIENCE = 150_000;
/** The clocks of two systems can differ, and a call that waited for a yes has no time of its own. */
const NEAR = 90_000;

/** A question on its way through one connection, as far as the logs know it. */
export interface Followed {
  facts: RouteFacts | null;
  /** The call in the log, and every request of it. Null until the log has them, and where nobody keeps one. */
  call: ToolCall | null;
  route: CallRoute | null;
  /** True while a call that just happened may still show up. */
  looking: boolean;
}

/**
 * Finds the call that Copilot made for a question: in the log of the gateway, or else in what the system itself reported.
 * Neither of them knows the question, so the tool and the time have to match.
 */
export function useFollowed(c: Connection | null, run: CopilotRun | null, all: Connection[]): Followed {
  const facts = useQuery(c ? `facts-${c.id}` : null, () => api.facts(c!.id)).data ?? null;
  const made = c && run ? run.calls.find((x) => connectionOf(x, all)?.id === c.id) : undefined;
  const at = made ? Date.parse(made.at || run!.at) : 0;
  const ended = run ? Date.parse(run.at) + run.ms : 0;
  const fresh = made !== undefined && Date.now() - ended < PATIENCE;
  const logged = c !== null && isPublished(c);
  const log = useQuery(made && logged ? 'calls-24' : null, () => api.calls(24), fresh ? 5000 : 0);
  const reported = useQuery(made && !logged ? `arrivals-${c!.id}` : null, () => api.arrivals(c!.id), fresh ? 5000 : 0);
  const tool = c && made ? recordedTool(c, made.tool) : '';
  const near = (logged ? (log.data?.latest ?? []) : (reported.data ?? []))
    .filter((x) => x.tool === tool && Math.abs(Date.parse(x.at) - at) < NEAR && x.app.name !== 'this Studio')
    .sort((a, b) => Math.abs(Date.parse(a.at) - at) - Math.abs(Date.parse(b.at) - at));
  const call = near[0] ?? null;
  const route = useQuery(
    call ? `route-${call.trace}-${call.request}` : null,
    () => api.route(call!.trace, call!.request),
    fresh ? 4000 : 0,
  ).data;
  const found = route?.found ? route : null;
  const whole = found !== null && (!logged || isWhole(pointsOf(c!), found, ''));
  return { facts, call, route: found, looking: fresh && !whole };
}

/** Purview's record of a call that the system reported by itself. It has the number of the trace. */
export const reportOf = (call: ToolCall | null, records: AuditRecord[]): AuditRecord | undefined =>
  call ? records.find((r) => r.conversation === asGuid(call.trace)) : undefined;
