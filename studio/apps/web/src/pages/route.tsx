import { NetworkCheck20Regular, Send20Regular } from '@fluentui/react-icons';
import {
  azureGateway,
  callable,
  type Connection,
  isPublished,
  isReady,
  isRegistered,
  isWhole,
  type PointId,
  pointsOf,
  tellStop,
  type Tool,
  toolTitle,
} from '@studio/core';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Inspector } from '../components/inspector.tsx';
import { OUTCOME } from '../components/journey.tsx';
import { type PointState, RouteMap } from '../components/route-map.tsx';
import { isOpen, StartTip } from '../components/start-tip.tsx';
import { Story } from '../components/story.tsx';
import { toast } from '../components/toast.tsx';
import { Button, Pill } from '../components/ui.tsx';
import { api, sentCalls, type ToolCall } from '../lib/api.ts';
import { ago } from '../lib/format.ts';
import { reload, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';

const keyOf = (x: Pick<ToolCall, 'trace' | 'request'>) => `${x.trace}.${x.request}`;

/** A tool that can be called without any details, so one press is enough to see the whole route. */
const isEasy = (t: Tool) => t.access === 'read' && !(t.inputSchema.required as string[] | undefined)?.length;

/** How long the Studio keeps looking for a new call in the log. It normally takes about ten seconds. */
const PATIENCE = 45_000;

/** Has the Start-Studio window run Microsoft's network test, and says when it is done. */
function useNetworkTest(c: Connection) {
  const [id, setId] = useState('');
  const pc = useQuery('overview', api.overview).data?.helper;
  const jobs = useQuery(id ? 'jobs' : null, api.jobs, 2500);
  const job = jobs.data?.find((j) => j.id === id);
  useEffect(() => {
    if (!job?.finishedAt) return;
    setId('');
    reload(`connection-${c.id}`, `facts-${c.id}`);
    if (job.state === 'succeeded') toast('ok', "Cowork's environment reached the system.");
    else toast('stop', job.error || 'The test stopped.');
  }, [job?.finishedAt, job?.state, job?.error, c.id]);
  const [start, starting] = useAction(async () => setId((await api.testNetwork(c.id)).id));
  return {
    start,
    running: starting || id !== '',
    waiting:
      job?.state === 'running' ? (
        'Microsoft is testing it. After a quiet time this can take two minutes.'
      ) : (
        <>Waiting for the Start-Studio window on your PC. {isOpen(pc) ? null : <StartTip />}</>
      ),
  };
}

/** Follows one call along its route. Every numbered stop shows what passed there, or says why nobody can see it. */
export function RouteView({ c }: { c: Connection }) {
  const { me } = useStudio();
  const [params, setParams] = useSearchParams();
  /** The stop that people look into. Empty while the route is told in plain words. */
  const [point, setPoint] = useState<PointId | ''>('');
  const published = isPublished(c);
  const joined = c.path === 'extended' && !isRegistered(c);
  const logged = published;
  /** The call that was just sent, here or on another page, and that may not be in the log yet. */
  const [awaited, setAwaited] = useState(() => {
    const [first = ''] = (params.get('call') ?? '').split('.');
    return logged && sentCalls.has(first) ? first : '';
  });
  const facts = useQuery(`facts-${c.id}`, () => api.facts(c.id)).data ?? null;
  const calls = useQuery(logged ? 'calls-24' : null, () => api.calls(24), 15_000);
  // No gateway sees these, so the system itself has to report them.
  const arrivals = useQuery(joined && c.deployed ? `arrivals-${c.id}` : null, () => api.arrivals(c.id), 15_000);
  const test = useNetworkTest(c);

  const recent = joined
    ? (arrivals.data ?? [])
    : (calls.data?.latest ?? []).filter((x) => x.server === azureGateway(c)?.server && x.tool).slice(0, 25);
  const [trace = '', request = ''] = (params.get('call') || (recent[0] ? keyOf(recent[0]) : '')).split('.');
  const entry = recent.find((x) => x.trace === trace && (!request || x.request === request));
  const own = sentCalls.get(trace);
  const waiting = trace !== '' && awaited === trace;
  const log = useQuery(
    (logged || joined) && trace ? `route-${trace}-${request}` : null,
    () => api.route(trace, request),
    waiting ? 2500 : 0,
  );
  const seen = [own?.route, log.data].find((r) => r?.found) ?? null;
  const outcome = (own ?? entry)?.outcome;
  const verdict = entry?.stages.find((s) => s.verdict === 'stopped')?.id;
  const byChecks = own ? own.code.startsWith('ToolEvaluation') : verdict !== undefined;
  const stoppedBy = outcome !== 'stopped' ? '' : byChecks ? 'checks' : 'gateway';
  const points = pointsOf(c);
  const complete = seen !== null && isWhole(points, seen, stoppedBy);
  useEffect(() => {
    if (!waiting) return;
    if (complete) return setAwaited('');
    const timer = setTimeout(() => setAwaited(''), PATIENCE);
    return () => clearTimeout(timer);
  }, [waiting, complete]);

  const easy = callable(c.tools).filter(isEasy);
  const refused = published ? c.tools.find((t) => !t.enabled || t.held) : undefined;
  const [tool, setTool] = useState(easy[0]?.name ?? '');
  const [send, sending] = useAction(async () => {
    const { sent } = await api.call(c.id, tool, {}, false);
    if (!sent) return;
    if (logged) setAwaited(sent.trace);
    setParams({ view: 'route', call: `${sent.trace}.` }, { replace: true });
    if (logged) setTimeout(() => reload('calls-24'), 12_000);
  });

  if (c.path === 'managed' && !isRegistered(c)) {
    return (
      <div className="route single">
        <section className="glass pad fill route-panel">
          <RouteMap
            connection={c}
            facts={facts}
            caller={{ app: 'Copilot', person: '' }}
            entry=""
            states={{}}
            times={{}}
            titles={{}}
            picked=""
            onPick={setPoint}
            moving={false}
            halted=""
          />
        </section>
      </div>
    );
  }

  const stateOf = (id: PointId): PointState => {
    if (id === 'entry') return test.running ? 'waiting' : c.networkTest ? 'seen' : 'idle';
    if (!trace) return 'idle';
    if (own && (id === 'in' || id === 'out')) return 'seen';
    if (seen && (id === 'out' || seen.exchanges.some((x) => x.point === id))) return 'seen';
    if (waiting || log.loading) return 'waiting';
    // Only a call that was stopped can have ended before this point. Otherwise the log misses a part.
    if (seen && stoppedBy) return 'never';
    // API Management keeps its own log. Of its calls, the Studio's log has only what the systems report themselves.
    return c.gateway?.kind === 'api-management' && own ? 'blind' : logged || joined ? 'missing' : 'blind';
  };
  const timeOf = (id: PointId) =>
    id === 'out'
      ? (own?.sent?.ms ?? seen?.exchanges[0]?.ms)
      : id === 'in'
        ? undefined
        : seen?.exchanges.findLast((x) => x.point === id)?.ms;
  const each = <T,>(read: (id: PointId) => T) =>
    Object.fromEntries(points.map((id) => [id, read(id)])) as Record<PointId, T>;
  const states = each(stateOf);

  const titleOf = (name: string) => toolTitle(c.tools.find((t) => t.name === name) ?? { title: '', name });
  const canBuild = me.rights.includes('build');
  // The Studio holds a sign-in for an Azure gateway and for Agent 365. Elsewhere it can only call what needs none.
  const callsAlone = isRegistered(c) || (isReady(c) && c.signIn.kind === 'none');
  const canSend = canBuild && (published ? Boolean(c.deployed) : callsAlone);
  const who = seen?.exchanges[0]?.caller ?? entry;
  const nothing = own
    ? `${titleOf(own.tool)}, sent from here just now`
    : trace
      ? 'An earlier call'
      : (calls.loading && logged) || (arrivals.loading && joined && c.deployed)
        ? 'Reading the log'
        : joined
          ? 'No call from Cowork yet'
          : 'No call to follow yet';
  const arrived = seen?.exchanges.findLast((x) => x.point === 'system')?.capture?.from ?? '';
  const caller = own
    ? { app: 'this Studio', person: me.name }
    : { app: who ? who.app.name : 'Copilot', person: who?.person.name ?? '' };
  // The checks can stop a call before the tool runs, or hold back what it answered.
  const checkedAt = seen?.exchanges.find((x) => x.verdict === 'stopped')?.point ?? verdict;
  const stoppedAt = !stoppedBy ? '' : stoppedBy === 'gateway' ? 'in' : checkedAt === 'after' ? 'after' : 'before';
  const reason = (own?.message || entry?.reason) ?? '';
  const told = each((id) => tellStop(id, c, { ...caller, stoppedAt, reason }));
  const times = each(timeOf);
  const about = own
    ? `${titleOf(own.tool)}, sent from here just now`
    : entry
      ? `${titleOf(entry.tool)}, ${ago(entry.at)}${entry.person.name ? `, for ${entry.person.name}` : ''}`
      : 'What happens each time somebody uses this connection';

  return (
    <div className="route">
      <section className="glass pad fill route-panel">
        <div className="row route-bar">
          <select
            className="input grow"
            aria-label="Call to follow"
            value={entry ? keyOf(entry) : ''}
            onChange={(e) => setParams({ view: 'route', call: e.target.value }, { replace: true })}
          >
            {entry ? null : <option value="">{nothing}</option>}
            {recent.map((x) => (
              <option key={keyOf(x)} value={keyOf(x)}>
                {x.app.name === 'this Studio' ? 'Studio' : x.app.name || 'Another program'}: {titleOf(x.tool)},{' '}
                {ago(x.at)}
                {x.person.name ? `, ${x.person.name}` : ''}
              </option>
            ))}
          </select>
          {outcome ? <Pill tone={OUTCOME[outcome].tone}>{OUTCOME[outcome].label}</Pill> : null}
          {canSend && easy.length ? (
            <>
              <select
                className="input"
                aria-label="Tool to call"
                value={tool}
                onChange={(e) => setTool(e.target.value)}
              >
                {easy.map((t) => (
                  <option key={t.name} value={t.name}>
                    {toolTitle(t)}
                  </option>
                ))}
                {refused ? <option value={refused.name}>Not approved: {titleOf(refused.name)}</option> : null}
              </select>
              <Button busy={sending} icon={<Send20Regular />} onClick={() => void send()}>
                Send a call
              </Button>
            </>
          ) : canSend ? (
            // Every tool here needs details. The test page asks for them, and its result leads back here.
            <Link className="btn" to="?view=test">
              <Send20Regular /> Send a call
            </Link>
          ) : null}
          {joined && canBuild ? (
            <Button
              busy={test.running}
              icon={<NetworkCheck20Regular />}
              onClick={() => {
                setPoint('entry');
                void test.start();
              }}
            >
              Test the way in
            </Button>
          ) : null}
        </div>
        <RouteMap
          connection={c}
          facts={facts}
          caller={caller}
          entry={arrived || (joined ? (c.networkTest?.from ?? '') : '')}
          states={states}
          times={times}
          titles={each((id) => told[id].does)}
          picked={point}
          onPick={setPoint}
          moving={sending || test.running}
          halted={stoppedBy}
        />
      </section>
      {point ? (
        <Inspector
          key={`${trace}-${point}`}
          c={c}
          point={point}
          title={told[point].does}
          state={states[point]}
          onPick={setPoint}
          onAgain={() => {
            setAwaited(trace);
            void log.refresh();
          }}
          canSend={canSend}
          waiting={point === 'entry' ? test.waiting : 'Waiting for the log. It has a new call after about ten seconds.'}
          facts={facts}
          seen={seen}
          own={own}
          call={entry}
          error={log.error && !seen ? log.error.message : ''}
        />
      ) : (
        <Story c={c} about={about} told={told} states={states} times={times} stoppedAt={stoppedAt} onPick={setPoint} />
      )}
    </div>
  );
}
