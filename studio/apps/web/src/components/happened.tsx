import {
  ArrowExpand20Regular,
  ArrowRight16Regular,
  CheckmarkCircle20Filled,
  Open20Regular,
} from '@fluentui/react-icons';
import {
  type Connection,
  type CopilotRun,
  gaveUp,
  heldAt,
  heldBy,
  isInAgent365,
  isInside,
  isOwnGateway,
  isPublished,
  recordedTool,
  reportsItself,
  type RunCall,
  type RunPause,
  spansOf,
  type StopId,
  tellStop,
  toolTitle,
  WHOSE,
} from '@studio/core';
import { type ReactNode, useEffect, useState } from 'react';
import { api, type Pass, type ToolCall } from '../lib/api.ts';
import { connectionOf, type Followed } from '../lib/follow.ts';
import { count } from '../lib/format.ts';
import { messageOf, useQuery } from '../lib/query.ts';
import { type Asked, goOn } from '../lib/runs.ts';
import { useStudio } from '../lib/studio.ts';
import { Flowing, Prose, Words } from './flowing.tsx';
import type { Said } from './route-map.tsx';
import { Button, Dialog, Loading, Note, Paged, Pager, Pill } from './ui.tsx';

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'medium' });

/** Counts the seconds since something started. */
export function useSeconds(since: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.round((now - since) / 1000));
}

/** What a stop says about the last question in a few words, and how it went there. Null before anybody asked. */
export function gist(
  stop: StopId,
  asked: Asked | undefined,
  c: Connection,
  all: Connection[],
  log?: ToolCall | null,
): Said | null {
  if (!asked) return null;
  if (asked.state === 'failed')
    return stop === 'question' ? { text: 'Asked', tone: 'ok' } : { text: 'No answer', tone: 'off' };
  const { run } = asked;
  if (!run) return null;
  const held = heldAt(run);
  const stopped: Said = { text: 'Stopped here', tone: 'stop' };
  const never: Said = { text: 'Never got here', tone: 'off' };
  const { pause } = run;
  const calls = run.calls.filter((x) => connectionOf(x, all)?.id === c.id);
  const elsewhere = !calls.length && run.calls.length > 0;
  switch (stop) {
    case 'question':
      return held === 'question' ? stopped : { text: `Asked at ${clock(run.at)}`, tone: 'ok' };
    case 'copilot':
      if (held === 'question') return never;
      if (held === 'copilot') return stopped;
      if (elsewhere) return { text: `Chose ${run.calls[0]!.system || run.calls[0]!.plugin}`, tone: 'wait' };
      if (calls[0]) return { text: `Chose ${titleOf(calls[0], all)}`, tone: 'ok' };
      if (pause) return { text: `Chose ${pause.name || 'a tool'}`, tone: 'ok' };
      if (gaveUp(run)) return { text: 'Gave up', tone: 'stop' };
      return asked.plugin ? { text: 'Left this plugin out', tone: 'wait' } : { text: 'Needed no tool', tone: 'ok' };
    case 'call':
      if (held === 'question' || held === 'copilot') return { text: 'Not sent', tone: 'off' };
      if (pause && pause.kind !== 'sign-in') return { text: 'Needs your yes', tone: 'wait' };
      if (!calls.length) return { text: pause ? 'Waits' : 'No call', tone: 'off' };
      return { text: count(calls.length, 'call'), tone: 'ok' };
    case 'gateway':
      if (!calls.length) return pause ? { text: 'Waits', tone: 'off' } : never;
      if (log?.outcome === 'stopped') return stopped;
      return {
        text:
          c.path === 'extended' && !isInAgent365(c)
            ? 'Called from in here'
            : isPublished(c) || isInAgent365(c)
              ? 'Let it through'
              : 'Passed it on',
        tone: 'ok',
      };
    case 'system': {
      if (pause?.kind === 'sign-in') return { text: 'Wants your sign-in', tone: 'wait' };
      if (!calls.length || log?.outcome === 'stopped') return { text: 'Heard nothing', tone: 'off' };
      if (calls.some((x) => x.failed || x.status >= 400)) return { text: 'Reported a problem', tone: 'stop' };
      if (calls[0]!.confirmed) return { text: 'Did what you allowed', tone: 'ok' };
      // Copilot only knows how long the whole call took. The log has the system's own part of that.
      const own = log?.stages.find((s) => s.id === 'system')?.ms;
      return { text: own === undefined ? 'Answered' : `Answered in ${seconds(own)}`, tone: 'ok' };
    }
    case 'answer':
      if (held === 'answer') return { text: 'Held back', tone: 'stop' };
      if (held || pause || gaveUp(run)) return { text: pause ? 'Not yet' : 'No answer', tone: 'off' };
      return { text: `After ${seconds(run.ms)}`, tone: 'ok' };
  }
}

/** Where the eye should go first, once something came back. */
export function telling({ run, plugin }: Pick<Asked, 'plugin'> & { run: CopilotRun }): StopId {
  if (run.pause) return run.pause.kind === 'sign-in' ? 'system' : 'call';
  return heldAt(run) ?? (run.calls.length ? 'call' : plugin ? 'copilot' : 'answer');
}

/** What passed one stop: what was asked, sent, and answered. */
export function Happened({
  stop,
  asked,
  c,
  connections,
  followed,
}: {
  stop: StopId;
  asked: Asked;
  c: Connection;
  connections: Connection[];
  followed: Followed;
}) {
  const { me } = useStudio();
  const { run, plugin } = asked;
  if (asked.state === 'failed') return <Note tone="stop">{asked.error}</Note>;
  if (!run || asked.state === 'running') return <Working asked={asked} />;
  const { pause } = run;
  if (pause && stop === telling({ run, plugin })) return <Waits asked={asked} pause={pause} />;
  const held = heldAt(run);
  const calls = run.calls.filter((x) => connectionOf(x, connections)?.id === c.id);
  switch (stop) {
    case 'question':
      return (
        <>
          <blockquote>
            <span className="clip-3" title={asked.sent}>
              {asked.sent}
            </span>
          </blockquote>
          {asked.again ? (
            <p className="small muted">
              Copilot went another way at first. So the Studio asked again, and named the tool.
            </p>
          ) : null}
          {held === 'question' ? (
            <StoppedBy run={run}>No tool was called, so no system ever heard of it.</StoppedBy>
          ) : (
            <p>
              Neither Copilot nor a rule in Purview objected to it. From here on, everything happens in the name of{' '}
              <b>{me.upn}</b>, and with no more rights than that.
            </p>
          )}
        </>
      );
    case 'copilot':
      return <Chosen asked={asked} run={run} />;
    case 'call':
      return run.calls.length ? (
        <Calls calls={calls.length ? calls : run.calls} connections={connections} />
      ) : (
        <p>
          {held
            ? 'It stopped before Copilot could call anything. The system never heard of it.'
            : gaveUp(run)
              ? 'Copilot gave up before it called anything. The system never heard of it.'
              : 'Copilot answered from what it knows, or from your files and mail. No system was needed.'}
        </p>
      );
    case 'gateway':
      return calls.length ? <Passed c={c} followed={followed} /> : <p>No call came by here.</p>;
    case 'system':
      return calls.length ? (
        <Reached c={c} followed={followed} />
      ) : (
        <p>No call went out to it, so there is no line about this question in its log.</p>
      );
    case 'answer':
      return (
        <>
          <div className="row">
            <span className="grow small muted">
              {held ? 'It was held back.' : `It took ${seconds(run.ms)}, from the question to the answer.`}
            </span>
            {run.label ? <Pill tone="info">{run.label}</Pill> : null}
            <Whole title="The answer">
              <div className="prose">
                <Prose text={run.answer} />
              </div>
            </Whole>
          </div>
          {held === 'answer' ? (
            <Note tone="stop">
              The system had replied, but one of Copilot's own checks kept the answer to itself. That can happen with
              harmless questions, too. Ask in other words, or ask another system.
            </Note>
          ) : null}
          <Flowing key={run.answer} label="The answer" className="prose">
            <Prose text={run.answer || 'Copilot said nothing.'} />
          </Flowing>
        </>
      );
  }
}

const STAGE: Record<ToolCall['stages'][number]['id'], string> = {
  gateway: 'It checked who asks, and which tool',
  before: 'Purview and Defender read what was sent',
  system: 'The system worked',
  after: 'Purview and Defender read the answer',
};

/** What whoever stands in between did with the call. */
function Passed({ c, followed: { call, looking } }: { c: Connection; followed: Followed }) {
  const { text } = tellStop('gateway', c);
  if (!isPublished(c)) return <p>{text}</p>;
  if (!call)
    return looking ? (
      <Loading label="Waiting for the log of your gateway. That takes about ten seconds." />
    ) : (
      <p>{text}</p>
    );
  if (c.gateway?.kind === 'api-management') {
    return (
      <>
        <p>{text}</p>
        <p className="small muted">
          API Management keeps a log of its own. What you see here comes from the system, which got the call from your
          gateway.
        </p>
      </>
    );
  }
  return (
    <>
      <ul className="stages">
        {call.stages.map((s) => (
          <li key={s.id} className={s.verdict === 'stopped' ? 'against' : ''}>
            <CheckmarkCircle20Filled />
            <span className="grow">{STAGE[s.id]}</span>
            {s.verdict ? (
              <Pill tone={s.verdict === 'stopped' ? 'stop' : 'ok'}>
                {s.verdict === 'stopped' ? 'Stopped' : 'Allowed'}
              </Pill>
            ) : null}
            <small className="muted">{s.ms.toLocaleString()} ms</small>
          </li>
        ))}
      </ul>
      {call.reason ? <Note tone="stop">{call.reason}</Note> : null}
    </>
  );
}

/** Who the system saw, and where the call came from. */
function Reached({ c, followed: { route, looking } }: { c: Connection; followed: Followed }) {
  const { me } = useStudio();
  const { text } = tellStop('system', c, me.name);
  const arrived = route?.exchanges.findLast((x) => x.point === 'system')?.capture;
  const { from = '', whose = '' } = arrived ?? {};
  return (
    <>
      <p>{text}</p>
      {from ? (
        <p className="came-from">
          <b className="mono">{from}</b>
          <span className="small">
            {whose
              ? `${WHOSE[whose]}, so a firewall can let in only that.`
              : isInside(c)
                ? 'A private address. Nobody reaches it from the internet.'
                : isOwnGateway(c.path)
                  ? 'Your gateway. The system can refuse everybody else.'
                  : 'The address that the call came from.'}
          </span>
        </p>
      ) : looking ? (
        <p className="row small muted" role="status">
          <span className="spin" /> The system is about to say where the call came from.
        </p>
      ) : null}
      {reportsItself(c) ? (
        <p className="small muted">
          It told Purview about this call by itself: who, which tool, when and from where. Never what was asked.
        </p>
      ) : null}
    </>
  );
}

function Working({ asked }: { asked: Asked }) {
  const past = useSeconds(asked.since);
  return (
    <div className="empty" role="status">
      <span className="spin" />
      <h2>Copilot is working on it</h2>
      <p className="muted">
        {asked.again
          ? `It went another way at first. So the Studio asks again, in clearer words. ${past} seconds so far.`
          : `${past} seconds so far. Most questions take 10 to 40. You can look at the stops in the meantime.`}
      </p>
    </div>
  );
}

/** Copilot can't go on without the person. */
function Waits({ asked: { id }, pause }: { asked: Asked; pause: RunPause }) {
  const [words, setWords] = useState('');
  const [opened, setOpened] = useState(false);
  if (pause.kind === 'sign-in') {
    return (
      <>
        <h2>{pause.name || 'The system'} wants to know who you are</h2>
        <p>
          You do this once. From then on, Copilot reaches the system with your own account and your own rights, and not
          with an account for everybody.
        </p>
        <div className="row">
          <a
            className={`btn ${opened ? 'ghost' : ''}`}
            href={pause.url}
            target="_blank"
            rel="noreferrer"
            onClick={() => setOpened(true)}
          >
            Connect <Open20Regular />
          </a>
          <Button kind={opened ? '' : 'quiet'} onClick={() => goOn(id)}>
            I'm done, go on
          </Button>
        </div>
      </>
    );
  }
  if (pause.kind === 'confirm') {
    return (
      <>
        <h2>Copilot asks you first</h2>
        <blockquote>
          <span className="clip-3">{pause.text}</span>
        </blockquote>
        {pause.plans.length ? (
          <figure className="planned">
            <figcaption>
              It wants to send this to <b>{toolTitle({ title: '', name: pause.plans[0]!.tool })}</b>
            </figcaption>
            <Flowing label="What it wants to send" className="payload">
              <pre>{pretty(pause.plans[0]!.sent)}</pre>
            </Flowing>
          </figure>
        ) : (
          <p className="small muted">Nothing has happened yet. Only you can say yes.</p>
        )}
        <div className="row">
          <Button onClick={() => goOn(id, { allow: true })}>Allow it</Button>
          <Button kind="ghost" onClick={() => goOn(id, { allow: false })}>
            Don't
          </Button>
        </div>
      </>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (words.trim()) goOn(id, { words: words.trim() });
      }}
    >
      <h2>Copilot wants to know more</h2>
      <blockquote>{pause.text}</blockquote>
      <div className="row">
        <input
          className="input grow"
          aria-label="Your answer"
          value={words}
          maxLength={2000}
          onChange={(e) => setWords(e.target.value)}
        />
        <Button type="submit" disabled={!words.trim()}>
          Answer
        </Button>
      </div>
    </form>
  );
}

/** Entra's own words for the services that Copilot consists of say little to most people. */
const KNOWN: [RegExp, string][] = [
  [/work ?iq/i, 'Work IQ, the door to Copilot'],
  [/enterprise copilot platform|weave|m365 host/i, 'Copilot'],
];
const called = (name: string) => KNOWN.find(([is]) => is.test(name))?.[1] ?? name;

/** What Entra has written down is kept, because it doesn't change. */
const trails = new Map<string, Pass[]>();
/** So long does Entra need until Defender has a sign-in. */
const DELAY = 130;

export function Trail({ at }: { at: string }) {
  const [found, setFound] = useState(trails.get(at) ?? null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const past = useSeconds(Date.parse(at));
  const look = async () => {
    setBusy(true);
    setProblem('');
    try {
      const list = await api.trail(at);
      if (list.length) trails.set(at, list);
      setFound(list);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const due = past >= DELAY;
  useEffect(() => {
    if (due && !trails.has(at)) void look();
  }, [at, due]);
  if (found?.length) {
    return (
      <ol className="trail">
        {found.slice(0, 6).map((p) => (
          <li key={`${p.app} ${p.system}`}>
            <small className="muted">{clock(p.at)}</small>
            <span className="clip" title={`${p.app} > ${p.system}`}>
              {called(p.app)} <ArrowRight16Regular /> <b>{called(p.system)}</b>
            </span>
            {p.ok ? null : <Pill tone="stop">Refused</Pill>}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <div className="row wrap" role="status">
      {busy ? <span className="spin" /> : null}
      <span className="small muted grow">
        {problem ||
          (busy
            ? 'Asking Defender for the sign-ins.'
            : found
              ? 'Nothing yet. A pass that is still good leaves no new line, so this can stay empty.'
              : `Defender has them about two minutes after the question. ${Math.max(0, DELAY - past)} seconds to go.`)}
      </span>
      <Button kind="ghost" size="compact" disabled={busy} onClick={() => void look()}>
        Look now
      </Button>
    </div>
  );
}

/** Who stopped it, what that means, and Copilot's own words for it. */
const StoppedBy = ({ run, children }: { run: CopilotRun; children: ReactNode }) => (
  <Note tone="stop">
    <b>{heldBy(run) === 'rule' ? 'A rule in Purview stopped it.' : "Copilot's own check stopped it."}</b> {children}{' '}
    Copilot said: “
    <Words of={spansOf(run.answer)} />”
  </Note>
);

function Chosen({ asked, run }: { asked: Asked; run: CopilotRun }) {
  const plugins = useQuery('plugins', api.plugins).data;
  const held = heldAt(run);
  const used = new Set(run.calls.map((c) => c.system || c.plugin));
  const looked = [...run.looked].sort(
    (a, b) => Number(used.has(b.name)) - Number(used.has(a.name)) || b.tools - a.tools,
  );
  const [call] = run.calls;
  const foreign = call && !call.confirmed && plugins && !plugins.some((p) => p.titleId && p.titleId === call.titleId);
  // Through another plugin of the Studio, which has the same connection.
  const through = call && !call.confirmed && asked.plugin && call.plugin !== asked.plugin && !foreign;
  if (held === 'question') {
    return (
      <>
        <p>The question stopped before Copilot started, so it didn't look at a single tool.</p>
      </>
    );
  }
  if (gaveUp(run)) {
    return (
      <>
        <p>
          <b>Copilot gives no reason.</b> Most often, a plugin has several systems, and more than one of them still
          waits for your account.
        </p>
      </>
    );
  }
  return (
    <>
      {held === 'copilot' ? (
        <StoppedBy run={run}>It called no tool.</StoppedBy>
      ) : foreign && !asked.plugin ? (
        <Note tone="warn">
          It chose “{call.plugin}”, which isn't a plugin of this Studio. Choose yours next to the question.
        </Note>
      ) : through ? (
        <p className="small muted">It went through “{call.plugin}”, which has the same connection.</p>
      ) : (
        <p>
          <b>{looked.length ? `It looked at ${count(looked.length, 'system')}.` : 'Nothing fitted.'}</b>{' '}
          {run.calls.length || run.pause
            ? 'It reads what each tool says about itself, and chooses the one that fits.'
            : asked.plugin
              ? 'It used none of them.'
              : 'It needed none of them.'}
        </p>
      )}
      <Paged
        className="looked"
        label="What Copilot looked at"
        items={looked}
        height={24}
        gap={4}
        keyOf={(l) => l.name}
        render={(l) => (
          <p className={used.has(l.name) ? 'on' : ''}>
            {used.has(l.name) ? <CheckmarkCircle20Filled /> : <i />}
            <span className="grow clip">{l.name}</span>
            <small className="muted">{count(l.tools, 'tool')}</small>
          </p>
        )}
      />
    </>
  );
}

const pretty = (value: unknown) => {
  const text = JSON.stringify(value ?? {}, null, 2);
  return text === '{}' ? 'Nothing but the name of the tool' : text;
};

/** A tool as its maker calls it, if the Studio knows the system. */
function titleOf(call: RunCall, all: Connection[]): string {
  const c = connectionOf(call, all);
  const name = c ? recordedTool(c, call.tool) : call.tool;
  return toolTitle(c?.tools.find((t) => t.name === name) ?? { title: '', name });
}

function Calls({ calls, connections }: { calls: RunCall[]; connections: Connection[] }) {
  const [page, setPage] = useState(0);
  const call = calls[Math.min(page, calls.length - 1)]!;
  const title = titleOf(call, connections);
  const both = (
    <>
      <figure>
        <figcaption>Copilot sent</figcaption>
        <Flowing key={`sent-${page}`} label="What was sent" className="payload">
          <pre>{pretty(call.sent)}</pre>
        </Flowing>
      </figure>
      <figure>
        <figcaption>The system answered</figcaption>
        <Flowing key={`answer-${page}`} label="What came back" className="payload">
          <pre>
            {call.returned ||
              (call.confirmed
                ? "You allowed this call. For those, Copilot doesn't tell what came back. Its answer says what it made of it."
                : 'Nothing')}
          </pre>
        </Flowing>
      </figure>
    </>
  );
  return (
    <>
      <div className="row">
        <span className="grow">
          <h2 className="clip" title={call.tool}>
            {title}
          </h2>
          <small className="muted clip">
            {call.system || call.plugin}, {call.confirmed ? 'allowed by you' : seconds(call.ms)}
            {call.status ? `, HTTP ${call.status}` : ''}
            {call.failed ? ', the system reported a problem' : ''}
          </small>
        </span>
        {calls.length > 1 ? <Pager page={page} pages={calls.length} go={setPage} label="Calls" /> : null}
        <Whole title={title}>
          <div className="payloads">{both}</div>
        </Whole>
      </div>
      <div className="payloads">{both}</div>
    </>
  );
}

/** The same in a large window, for the back row of the room. */
function Whole({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        kind="quiet"
        size="icon"
        aria-label="Show it large"
        title="Show it large"
        icon={<ArrowExpand20Regular />}
        onClick={() => setOpen(true)}
      />
      {open ? (
        <Dialog wider title={title} onClose={() => setOpen(false)}>
          <div className="whole">{children}</div>
        </Dialog>
      ) : null}
    </>
  );
}
