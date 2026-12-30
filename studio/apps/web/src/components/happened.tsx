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
  numberOf,
  PATH_FACTS,
  recordedTool,
  type RunCall,
  type RunPause,
  spansOf,
  type StopId,
  toolTitle,
} from '@studio/core';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, type Pass } from '../lib/api.ts';
import { searchAudit, useAudit } from '../lib/audit.ts';
import { count } from '../lib/format.ts';
import { messageOf, useQuery } from '../lib/query.ts';
import { type Asked, goOn } from '../lib/runs.ts';
import { useStudio } from '../lib/studio.ts';
import { Flowing, Prose, Words } from './flowing.tsx';
import { CopyButton } from './proof.tsx';
import { Button, Dialog, Name, Note, Pager, PathTile, Pill } from './ui.tsx';

/** Which connection a call went to. A plugin names the address that the connection was published with. */
export const connectionOf = (call: Pick<RunCall, 'url' | 'system'>, all: Connection[]): Connection | undefined =>
  call.url
    ? (all.find((c) => c.deployed?.endpoint === call.url) ?? all.find((c) => c.system.url === call.url))
    : all.find((c) => c.displayName === call.system);

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'medium' });

/** Counts the seconds since something started. */
export function useSeconds(since: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.round((now - since) / 1000));
}

/** What a stop says about the last question in a few words, and how it went there. */
export function gist(stop: StopId, asked: Asked | undefined, all: Connection[]): { text: string; tone: string } | null {
  if (!asked) return null;
  if (asked.state === 'failed')
    return stop === 'person' ? { text: 'Asked', tone: 'ok' } : { text: 'No answer', tone: 'off' };
  const { run } = asked;
  if (!run) return null;
  const held = heldAt(run);
  const stopped = { text: 'Stopped here', tone: 'stop' };
  const never = { text: 'Never got here', tone: 'off' };
  const { calls, pause } = run;
  switch (stop) {
    case 'person':
      return { text: `Asked at ${clock(run.at)}`, tone: 'ok' };
    case 'question':
      return held === 'question' ? stopped : { text: 'Went through', tone: 'ok' };
    case 'copilot':
      if (held === 'question') return never;
      if (held === 'copilot') return stopped;
      // Two plugins can bring the same system. Then the system says more than the plugin that Copilot went through.
      if (calls[0]) {
        const { plugin, system } = calls[0];
        return { text: `Chose ${asked.plugin && asked.plugin !== plugin ? system || plugin : plugin}`, tone: 'ok' };
      }
      if (pause) return { text: `Chose ${pause.name || 'a tool'}`, tone: 'ok' };
      if (gaveUp(run)) return { text: 'Gave up', tone: 'stop' };
      return asked.plugin ? { text: 'Left your plugin out', tone: 'wait' } : { text: 'Needed no tool', tone: 'ok' };
    case 'call':
      if (held === 'question' || held === 'copilot') return never;
      if (pause && pause.kind !== 'sign-in') return { text: 'Waits for your yes', tone: 'wait' };
      if (!calls.length) return { text: pause ? 'Waits' : 'No call', tone: 'off' };
      return calls.some((c) => c.failed || c.status >= 400)
        ? { text: `${count(calls.length, 'call')}, with an error`, tone: 'stop' }
        : calls.some((c) => c.confirmed)
          ? { text: `${count(calls.length, 'call')}, allowed by you`, tone: 'ok' }
          : { text: `${count(calls.length, 'call')} in ${seconds(calls.reduce((n, c) => n + c.ms, 0))}`, tone: 'ok' };
    case 'system': {
      if (pause?.kind === 'sign-in') return { text: 'Waits for your sign-in', tone: 'wait' };
      const [first] = calls;
      if (!first) return { text: 'Heard nothing', tone: 'off' };
      return { text: connectionOf(first, all)?.displayName ?? (first.system || first.plugin), tone: 'ok' };
    }
    case 'answer':
      if (held === 'answer') return { text: 'Held back', tone: 'stop' };
      if (held) return never;
      if (pause || gaveUp(run)) return { text: pause ? 'Not yet' : 'No answer', tone: 'off' };
      return { text: `After ${seconds(run.ms)}`, tone: 'ok' };
  }
}

/** Where the eye should go first, once something came back. */
export function telling({ run, plugin }: Pick<Asked, 'plugin'> & { run: CopilotRun }): StopId {
  if (run.pause) return run.pause.kind === 'sign-in' ? 'system' : 'call';
  return heldAt(run) ?? (run.calls.length ? 'call' : plugin ? 'copilot' : 'answer');
}

/** What passed one stop: what was asked, sent, and answered. */
export function Happened({ stop, asked, connections }: { stop: StopId; asked: Asked; connections: Connection[] }) {
  const { me } = useStudio();
  const { run, plugin } = asked;
  if (asked.state === 'failed') return <Note tone="stop">{asked.error}</Note>;
  if (!run || asked.state === 'running') return <Working asked={asked} />;
  const { pause } = run;
  if (pause && stop === telling({ run, plugin })) return <Waits asked={asked} pause={pause} />;
  const held = heldAt(run);
  switch (stop) {
    case 'person':
      return (
        <>
          <h2>{me.name} asks</h2>
          <p>
            Copilot works in the name of <b>{me.upn}</b>, and never gets more rights than that. For each system it asks
            Entra for a pass:
          </p>
          <Trail at={run.at} />
        </>
      );
    case 'question':
      return (
        <>
          <h2>{held === 'question' ? 'The question stopped here' : 'The question went through'}</h2>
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
            <p className="small muted">Neither Copilot nor a rule in Purview objected to it.</p>
          )}
          <OnRecord run={run} />
        </>
      );
    case 'copilot':
      return <Chosen asked={asked} run={run} />;
    case 'call':
      return run.calls.length ? (
        <Calls calls={run.calls} connections={connections} />
      ) : (
        <>
          <h2>No call</h2>
          <p>
            {held
              ? 'It stopped before Copilot could call anything. The system never heard of it.'
              : gaveUp(run)
                ? 'Copilot gave up before it called anything. The system never heard of it.'
                : 'Copilot answered from what it knows, or from your files and mail. No system was needed.'}
          </p>
        </>
      );
    case 'system':
      return <Reached calls={run.calls} connections={connections} />;
    case 'answer':
      return (
        <>
          <div className="row">
            <h2 className="grow">{held ? 'The answer was held back' : 'The answer'}</h2>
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

function Trail({ at }: { at: string }) {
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

/** The same question in Purview. A search goes on in the background, and finds it by Copilot's own number. */
function OnRecord({ run }: { run: CopilotRun }) {
  const audit = useAudit();
  const hit = audit?.state === 'done' ? audit.records.find((r) => r.conversation === run.conversation) : undefined;
  const searching = audit?.state === 'running';
  const past = useSeconds(Date.parse(run.at));
  return (
    <>
      <div className="row number-row">
        <span className="small grow clip">
          <span className="muted">Conversation</span> <code>{run.conversation}</code>
        </span>
        <CopyButton text={run.conversation} label="Copy the number of the conversation" compact />
      </div>
      {hit ? (
        <Note tone="ok">
          Purview has it: {hit.tools[0] ? `the tool ${hit.tools[0].tool} on ${hit.tools[0].server}` : 'no tool'}
          {hit.tricked ? ', and that somebody tried to trick Copilot' : ''}.{' '}
          <Link to="/observe?view=audit">See the record</Link>
        </Note>
      ) : (
        <div className="row">
          {searching ? <span className="spin" /> : null}
          <span className="small muted grow">
            {searching
              ? 'Purview is searching. You can go on, and the Studio tells you when it is done.'
              : audit?.state === 'done' && audit.started > Date.parse(run.at)
                ? 'Purview did not have it yet. Try again later.'
                : `Purview has it under the same number, 10 to 90 minutes after the question. That was ${past < 60 ? 'just now' : `${Math.floor(past / 60)} min ago`}.`}
          </span>
          {searching ? null : (
            <Button kind="ghost" size="compact" onClick={() => void searchAudit('24')}>
              Search Purview
            </Button>
          )}
        </div>
      )}
    </>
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
  const shown = looked.slice(0, 5);
  const [call] = run.calls;
  const foreign = call && !call.confirmed && plugins && !plugins.some((p) => p.titleId && p.titleId === call.titleId);
  // Through another plugin of the Studio, which has the same connection.
  const through = call && !call.confirmed && asked.plugin && call.plugin !== asked.plugin && !foreign;
  if (held === 'question') {
    return (
      <>
        <h2>Copilot never saw it</h2>
        <p>The question stopped before Copilot started, so it didn't look at a single tool.</p>
      </>
    );
  }
  if (gaveUp(run)) {
    return (
      <>
        <h2>Copilot gives no reason</h2>
        <p>Most often, a plugin has several systems, and more than one of them still waits for your account.</p>
      </>
    );
  }
  return (
    <>
      <h2>{looked.length ? `Copilot looked at ${count(looked.length, 'system')}` : 'Nothing fitted'}</h2>
      <ul className="looked">
        {shown.map((l) => (
          <li key={l.name} className={used.has(l.name) ? 'on' : ''}>
            {used.has(l.name) ? <CheckmarkCircle20Filled /> : <i />}
            <span className="grow clip">{l.name}</span>
            <small className="muted">{count(l.tools, 'tool')}</small>
          </li>
        ))}
      </ul>
      {held === 'copilot' ? (
        <StoppedBy run={run}>It called no tool.</StoppedBy>
      ) : foreign && !asked.plugin ? (
        <Note tone="warn">
          It chose “{call.plugin}”, which isn't a plugin of this Studio. Choose yours next to the question.
        </Note>
      ) : through ? (
        <p className="small muted">It went through “{call.plugin}”, which has the same connection.</p>
      ) : (
        <p className="small muted">
          {looked.length > shown.length ? `And ${looked.length - shown.length} more. ` : ''}
          {run.calls.length || run.pause
            ? 'It reads what each tool says about itself, and chooses the one that fits.'
            : asked.plugin
              ? 'It used none of them.'
              : 'It needed none of them.'}
        </p>
      )}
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

function Reached({ calls, connections }: { calls: RunCall[]; connections: Connection[] }) {
  const { me } = useStudio();
  const places = [...new Map(calls.map((c) => [c.url, c])).values()];
  if (!places.length) {
    return (
      <>
        <h2>The system heard nothing</h2>
        <p>No call went out, so there is no line about it in the log of any system.</p>
      </>
    );
  }
  return (
    <>
      <h2>It saw {me.name}</h2>
      <p>Not a robot, and not an account for everybody: the system can apply the same rights as always.</p>
      <ul className="reached">
        {places.slice(0, 3).map((call) => {
          const c = connectionOf(call, connections);
          return (
            <li key={call.url}>
              {c ? <PathTile path={c.path} size="s" /> : null}
              <span className="grow">
                <b className="clip">{c ? <Name of={c.displayName} /> : call.system || call.plugin}</b>
                <small className="muted clip" title={call.url}>
                  {c ? `Path ${numberOf(c.path)}: ${PATH_FACTS[c.path].title}` : call.url}
                </small>
              </span>
              {c ? (
                <Link className="small" to={`/connections/${c.id}?view=route`}>
                  See its route
                </Link>
              ) : (
                <Pill>Not from here</Pill>
              )}
            </li>
          );
        })}
      </ul>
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
