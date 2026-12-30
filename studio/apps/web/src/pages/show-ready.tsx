import {
  ArrowSync20Regular,
  CheckmarkCircle20Filled,
  ErrorCircle20Filled,
  Open16Regular,
  Play20Regular,
  PlugConnected20Regular,
  QuestionCircle20Regular,
  Warning20Filled,
} from '@fluentui/react-icons';
import {
  awaitsAdmin,
  type Connection,
  gaveUp,
  isRegistered,
  knew,
  listOf,
  nameParts,
  READY,
  type Readiness,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApproveDialog, LiteDialog } from '../components/admin-first.tsx';
import { ConnectDialog, ConnectTour, gapsOf } from '../components/connect-first.tsx';
import { Button, Empty, Loading, Note, Paged, Tabs, type Tone } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { type Asking, useAsker } from '../lib/asking.ts';
import { ago } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { type Asked, useAsked } from '../lib/runs.ts';
import { useShown } from '../lib/shown.ts';
import { useStudio } from '../lib/studio.ts';

const STATE = {
  on: { icon: <CheckmarkCircle20Filled color="#1f8a4d" />, label: 'In place' },
  off: { icon: <Warning20Filled color="#b86e00" />, label: 'Missing' },
  ask: { icon: <QuestionCircle20Regular color="#0067b8" />, label: 'Look yourself' },
} as const;
/** Nobody can look these up, so somebody has to try. */
const TRY: Partial<Record<Readiness['id'], { label: string; to: string }>> = {
  dlp: { label: 'Try it with a question', to: '/show?ask=card' },
  danger: { label: 'Try it with a call', to: '/show?ask=secret' },
};

/** Before others watch: every plugin answers once, and the tenant has what the proofs need. */
export function GetReady() {
  const [params, setParams] = useSearchParams();
  const of = params.get('of') === 'tenant' ? 'tenant' : 'plugins';
  return (
    <div className="stack fill get-ready">
      <Tabs
        pick
        label="What to get ready"
        value={of}
        onChange={(v) => setParams({ tab: 'ready', ...(v === 'tenant' ? { of: v } : {}) }, { replace: true })}
        options={[
          { id: 'plugins', label: 'Your plugins' },
          { id: 'tenant', label: 'Your tenant' },
        ]}
      />
      {of === 'tenant' ? <Tenant /> : <Rehearsal />}
    </div>
  );
}

/** Not more at once, so that Copilot doesn't have to hurry. */
const TOGETHER = 3;

/** Asks one question about each plugin, so that nobody finds out in the meeting what doesn't work. */
function Rehearsal() {
  const { plugins, ready } = useShown();
  const asker = useAsker();
  const asked = useAsked('rehearsal');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [touring, setTouring] = useState(false);
  const [approving, setApproving] = useState<Connection | null>(null);
  const rows = plugins.flatMap((p) => {
    const asking = asker(p);
    // One that somebody made for their own system has no questions until they add some.
    const question = asking.questions.find((q) => !q.changes)?.text ?? '';
    return [{ asking, question, last: asked.find((a) => a.plugin === p.name) }];
  });
  type Row = (typeof rows)[number];
  const run = ({ asking, question }: Row) => asking.send(question, 'rehearsal').done;
  const all = async () => {
    setBusy(true);
    const left = rows.filter((r) => r.question && !r.asking.waits.length);
    const work = async () => {
      for (let row = left.shift(); row; row = left.shift()) await run(row);
    };
    await Promise.all(Array.from({ length: TOGETHER }, work));
    setBusy(false);
  };
  const states = rows.map(standingOf);
  const good = states.filter((s) => s.tone === 'ok').length;
  const door = rows.find((r) => r.asking.plugin.id === connecting);
  // One can be connected in its own row. More of them would mean a lot of looking around.
  const several = rows.flatMap((r) => gapsOf(r.asking)).length > 1;
  if (!ready) return <Loading label="Looking at your plugins" />;
  if (!rows.length) {
    return (
      <Empty title="No plugins to try yet">
        Deploy one first, or choose a workspace at the top left that has some.
      </Empty>
    );
  }
  return (
    <>
      <div className="row">
        <h2 className="grow">
          {good === rows.length ? 'Everything works' : `${good} of ${rows.length} plugins work`}
          <small className="aside"> Each one gets a question. Do this shortly before others watch.</small>
        </h2>
        {several ? (
          <Button icon={<PlugConnected20Regular />} onClick={() => setTouring(true)}>
            Connect them all
          </Button>
        ) : null}
        <Button kind={several ? 'ghost' : ''} icon={<Play20Regular />} busy={busy} onClick={() => void all()}>
          Try them all
        </Button>
      </div>
      <Paged
        label="Plugins"
        items={rows}
        height={66}
        minWidth={500}
        maxColumns={2}
        gap={10}
        keyOf={(r) => r.asking.plugin.id}
        render={(row, i) => {
          const { asking, question, last } = row;
          const { tone, text } = states[i]!;
          const { plugin } = asking;
          const missing = question !== '' && asking.missing(question).length > 0;
          return (
            <section className="card rehearse">
              {last?.state === 'running' ? <span className="spin" /> : STANDING_ICON[tone]}
              <span className="grow">
                <b className="clip" title={plugin.name}>
                  {plugin.name}
                </b>
                <small className={`clip ${tone}`} title={text}>
                  {text}
                </small>
              </span>
              {asking.waits[0] ? null : missing ? (
                <Button size="compact" onClick={() => setConnecting(plugin.id)}>
                  Connect
                </Button>
              ) : null}
              {asking.waits[0] ? (
                <Button size="compact" onClick={() => setApproving(asking.waits[0]!)}>
                  How to
                </Button>
              ) : !question ? (
                <Link className="btn ghost compact" to={`/plugins/${plugin.id}?view=questions`}>
                  Add a question
                </Link>
              ) : tone === 'ok' ? (
                <Link
                  className="btn ghost compact"
                  to={`/show?${new URLSearchParams({ with: plugin.name, q: question })}`}
                >
                  Show it
                </Link>
              ) : (
                <Button
                  kind={missing ? 'quiet' : 'ghost'}
                  size="compact"
                  disabled={last?.state === 'running'}
                  onClick={() => void run(row)}
                >
                  Try it
                </Button>
              )}
            </section>
          );
        }}
      />
      {door ? (
        <ConnectDialog
          asking={door.asking}
          onGo={() => (setConnecting(null), void run(door))}
          onClose={() => setConnecting(null)}
        />
      ) : null}
      {touring ? (
        <ConnectTour
          askings={rows.map((r) => r.asking)}
          onDone={() => (setTouring(false), void all())}
          onClose={() => setTouring(false)}
        />
      ) : null}
      {approving ? <ApproveDialog connection={approving} onClose={() => setApproving(null)} /> : null}
    </>
  );
}

const STANDING_ICON: Record<Tone, ReactNode> = {
  ok: <CheckmarkCircle20Filled color="#1f8a4d" />,
  warn: <Warning20Filled color="#b86e00" />,
  stop: <ErrorCircle20Filled color="var(--stop)" />,
  info: <QuestionCircle20Regular color="#0067b8" />,
  '': <QuestionCircle20Regular color="#8a94a6" />,
};

/** How it stands with a plugin, from the last answer or from what this browser remembers. */
function standingOf({ asking, question, last }: { asking: Asking; question: string; last: Asked | undefined }): {
  tone: Tone;
  text: string;
} {
  if (asking.waits.length) return { tone: 'warn', text: 'An administrator has to approve it first' };
  if (!question) return { tone: '', text: 'It has no question yet' };
  if (last?.state === 'running') return { tone: '', text: last.again ? 'Asking again, in clearer words' : question };
  if (last?.state === 'failed') return { tone: 'stop', text: last.error };
  const unconnected = { tone: 'warn', text: "Your account isn't connected yet" } as const;
  if (last?.run) {
    const { run } = last;
    switch (asking.judge(run)) {
      case 'used':
        return { tone: 'ok', text: `Answered in ${Math.round(run.ms / 1000)} seconds: ${question}` };
      case 'failed':
        return { tone: 'stop', text: 'The system reported a problem. Try it again, or look at its connection.' };
      case 'stopped':
        return { tone: 'stop', text: 'One of Copilot’s checks held it back. Another question may work.' };
      case 'paused':
        return run.pause?.kind === 'sign-in' ? unconnected : { tone: 'info', text: 'Copilot asks you something first' };
      case 'none':
      case 'other':
        if (knew(run, asking.plugin.titleId) === false) return { tone: 'warn', text: 'Not switched on in Copilot yet' };
        if (asking.missing(question).length) return unconnected;
        if (gaveUp(run)) return { tone: 'warn', text: 'Copilot gave up without an answer. Try it again' };
        return { tone: 'warn', text: run.calls[0] ? `Copilot took “${run.calls[0].plugin}”` : 'Copilot used no tool' };
    }
  }
  const at = asking.worked(question);
  if (at) return { tone: 'ok', text: `Worked ${ago(new Date(at).toISOString())}: ${question}` };
  return asking.doors.some((d) => d.open === false) ? unconnected : { tone: '', text: 'Not tried yet' };
}

function Tenant() {
  const { config } = useStudio();
  const { data: looked, error, refresh } = useQuery('ready', api.ready);
  const connections = useQuery('connections', api.connections).data ?? [];
  const [approving, setApproving] = useState<Connection | null>(null);
  const [adding, setAdding] = useState(false);
  const registered = connections.filter((c) => c.state !== 'retired' && isRegistered(c));
  const waits = registered.filter(awaitsAdmin);
  const names = (list: Connection[]) => listOf(list.map((c) => nameParts(c.displayName).system));
  /** What the Studio knows without asking Microsoft. */
  const own: Readiness[] = registered.length
    ? [
        waits.length
          ? { id: 'approval', state: 'off', detail: '' }
          : { id: 'approval', state: 'on', detail: `Approved: ${names(registered)}.` },
      ]
    : [];
  const data = looked && [...looked, ...own];
  const items = READY.filter(
    (r) => (r.id !== 'approval' || registered.length) && (r.id !== 'litellm' || config.vendors.includes('litellm')),
  );
  if (error) return <Note tone="stop">{error.message}</Note>;
  if (!data) return <Loading label="Looking at your tenant" />;
  const stateOf = (id: Readiness['id']) => data.find((r) => r.id === id);
  const missing = data.filter((r) => r.state === 'off').length;
  return (
    <>
      <div className="row">
        <h2 className="grow">
          {missing
            ? `${data.length - missing} of ${data.length} things are in place`
            : 'All that the Studio can look up is in place'}
          <small className="aside"> Two or three more only you can see.</small>
        </h2>
        <Button kind="ghost" size="compact" icon={<ArrowSync20Regular />} onClick={() => void refresh()}>
          Look again
        </Button>
      </div>
      <Paged
        label="What has to be in place"
        items={items}
        height={140}
        stretch={190}
        minWidth={330}
        maxColumns={3}
        gap={12}
        keyOf={(r) => r.id}
        render={(r) => {
          const found = stateOf(r.id);
          const state = found?.state ?? 'ask';
          const test = TRY[r.id];
          return (
            <section className={`card tenant-check is-${state}`}>
              <div className="row">
                <span title={STATE[state].label} role="img" aria-label={STATE[state].label}>
                  {STATE[state].icon}
                </span>
                <h3 className="grow">{r.title}</h3>
              </div>
              <p className="small">{r.why}</p>
              <p className="small muted clip-3">
                {state === 'on'
                  ? found?.detail
                  : r.id === 'approval'
                    ? `${names(waits)} ${waits.length > 1 ? 'wait' : 'waits'} under Agents, Tools, Requests.`
                    : r.fix}
              </p>
              <span className="row push-down small">
                {test ? <Link to={test.to}>{test.label}</Link> : null}
                {r.id === 'approval' && waits[0] ? (
                  <button type="button" className="textual" onClick={() => setApproving(waits[0]!)}>
                    Show how
                  </button>
                ) : r.id === 'litellm' ? (
                  <button type="button" className="textual" onClick={() => setAdding(true)}>
                    Show how
                  </button>
                ) : null}
                {state === 'on' || !r.url ? null : r.url.startsWith('/') ? (
                  <Link to={r.url}>Do it now</Link>
                ) : (
                  <a href={r.url} target="_blank" rel="noreferrer">
                    Open it <Open16Regular />
                  </a>
                )}
              </span>
            </section>
          );
        }}
      />
      {approving ? <ApproveDialog connection={approving} onClose={() => setApproving(null)} /> : null}
      {adding ? <LiteDialog onClose={() => setAdding(false)} /> : null}
    </>
  );
}
