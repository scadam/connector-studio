import {
  ArrowCounterclockwise20Regular,
  ArrowLeft20Regular,
  Checkmark16Regular,
  Copy16Regular,
  Edit16Regular,
  Eye16Regular,
  PlugConnected20Regular,
} from '@fluentui/react-icons';
import {
  answerLines,
  type Demo,
  type DemoData,
  type DemoStep,
  isInside,
  isOwnGateway,
  PATH_FACTS,
  Rules,
  stepsOf,
} from '@studio/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AreaIcon } from '../components/area.tsx';
import { DemoWindow, text } from '../components/demo-window.tsx';
import { WhatIsReal } from '../components/real.tsx';
import { toast } from '../components/toast.tsx';
import { Button, Dialog, Empty, Loading, Note, Paged, PathTile, standing } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { tokenForSystem } from '../lib/auth.ts';
import { ago } from '../lib/format.ts';
import { setQuery, useAction, useQuery } from '../lib/query.ts';
import { SETUP_GUIDE, useStudio } from '../lib/studio.ts';
import { CreateDemo } from './demos.tsx';

/** One demo system: its own screens on the left, and on the right what to ask and what Copilot changed. */
export function DemoPage() {
  const { id = '' } = useParams();
  const { me, config } = useStudio();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { scope, public: running } = config.demos;
  const demo = useQuery(`demo-${id}`, () => api.demo(id));
  // Looking again every few seconds makes a change show up while people watch. It never opens a sign-in window.
  const records = useQuery(
    running ? `demo-data-${id}` : null,
    async () => api.demoData(id, await tokenForSystem(scope, true)),
    4000,
  );
  const all = useQuery('connections', api.connections, 20_000);
  const rules = useQuery('rules', api.rules).data ?? Rules.parse({});
  const [explaining, setExplaining] = useState(false);
  const [at, setAt] = useState(0);
  const [record, setRecord] = useState('');
  const [resetting, setResetting] = useState(false);
  const creating = params.has('create');
  const setCreating = (on: boolean) => setParams(on ? { create: '' } : {}, { replace: true });
  const mine = (all.data ?? []).filter((c) => c.demo === id && c.state !== 'retired');
  const data = records.data;

  // While people watch, a change comes to them: the screen it belongs to opens, and the record lights up.
  const [flash, setFlash] = useState('');
  const seen = useRef('');
  const steps = useMemo(() => (demo.data && data ? stepsOf(demo.data, data) : []), [demo.data, data]);
  const newest = steps[0];
  useEffect(() => {
    if (!data) return;
    const now = newest ? `${newest.record} ${newest.title} ${newest.at}` : 'nothing';
    const before = seen.current;
    seen.current = now;
    if (!before || before === now || !newest?.record) return;
    setRecord('');
    setFlash(newest.record);
    turnTo(newest.record);
  }, [newest, data, demo.data]);

  /** Opens the page of the system that lists a record. */
  const turnTo = (id: string) => {
    const table = id.split('/')[0];
    const screens = demo.data?.screens ?? [];
    const other = screens.findIndex((s) => s.table === table);
    setAt((i) => (screens[i]?.table === table || other < 0 ? i : other));
  };

  const [asking, setAsking] = useState(-1);
  const [answer, setAnswer] = useState<{ question: string; answer: Record<string, unknown> } | null>(null);
  const [ask] = useAction(async (question: number, words: string) => {
    setAsking(question);
    try {
      const got = await api.askDemo(id, question, await tokenForSystem(scope));
      const changed = got.data.changes.at(-1)?.at !== data?.changes.at(-1)?.at;
      setQuery(`demo-data-${id}`, got.data);
      const { message, done, found } = got.answer;
      if (changed) toast('ok', text(message) || 'Done.');
      else if (done === false || found === false) toast('info', text(message));
      else setAnswer({ question: words, answer: got.answer });
    } finally {
      setAsking(-1);
    }
  });

  const [signIn, signingIn] = useAction(async () => {
    setQuery(`demo-data-${id}`, await api.demoData(id, await tokenForSystem(scope)));
  });
  const [reset, busy] = useAction(async () => {
    const fresh = await api.resetDemo(id, await tokenForSystem(scope));
    seen.current = '';
    setQuery(`demo-data-${id}`, fresh);
    setRecord('');
    setResetting(false);
  }, 'Every record is as it was at the start.');

  if (demo.error && !demo.data) {
    return (
      <Empty title="There is no such demo" action={<Link to="/systems?view=demos">See all demo systems</Link>}>
        {demo.error.message}
      </Empty>
    );
  }
  if (!demo.data) return <Loading />;
  const d = demo.data;
  return (
    <div className="screen explained demo-screen">
      <header className="head">
        <Button
          kind="quiet"
          size="icon"
          aria-label="All demo systems"
          icon={<ArrowLeft20Regular />}
          onClick={() => void navigate('/systems?view=demos')}
        />
        <AreaIcon area={d.area} />
        <h1>
          {d.product} <small className="aside">(demo)</small>
        </h1>
        <span className="end">
          {mine.map((c) => {
            const title = `${PATH_FACTS[c.path].title}${isOwnGateway(c.path) && isInside(c) ? ', private' : ''}`;
            const words = c.state === 'live' ? title : `${title}: ${standing(c).label.toLowerCase()}`;
            return (
              <Link key={c.id} className="demo-way" to={`/connections/${c.id}`} title={`Open the connection. ${words}`}>
                <PathTile path={c.path} size="xs" />
                <span className={mine.length > 2 ? 'sr' : ''}>{words}</span>
              </Link>
            );
          })}
          {data?.changed && me.rights.includes('build') ? (
            <Button kind="quiet" icon={<ArrowCounterclockwise20Regular />} onClick={() => setResetting(true)}>
              Start again
            </Button>
          ) : null}
          {me.rights.includes('build') ? (
            <Button icon={<PlugConnected20Regular />} onClick={() => setCreating(true)}>
              {mine.length ? 'Add another path' : 'Create this demo'}
            </Button>
          ) : null}
        </span>
        <p className="purpose muted">
          {d.about} All of it is made up, with no link to {d.vendor.replace(/\.$/, '')}.{' '}
          <button type="button" className="textual" onClick={() => setExplaining(true)}>
            What is real?
          </button>
        </p>
      </header>
      <div className="demo-split">
        {data ? (
          <DemoWindow
            demo={d}
            data={data}
            at={at}
            onScreen={(i) => {
              setAt(i);
              setRecord('');
              setFlash('');
            }}
            record={record}
            onRecord={setRecord}
            flash={flash}
          />
        ) : (
          <section className="card fill">
            {!running ? (
              <Empty title="The demo systems aren't running yet">
                Setup can add them in a few minutes.{' '}
                <a href={SETUP_GUIDE} target="_blank" rel="noreferrer">
                  How that works
                </a>
              </Empty>
            ) : records.error ? (
              <Empty
                title="Sign in to the demo system"
                action={
                  <Button busy={signingIn} onClick={() => void signIn()}>
                    Sign in
                  </Button>
                }
              >
                {records.error.message}
              </Empty>
            ) : (
              <Loading label="Opening the system" />
            )}
          </section>
        )}
        <Side
          demo={d}
          data={data}
          steps={steps}
          connected={mine.some((c) => c.state === 'live')}
          asking={asking}
          onAsk={data && me.rights.includes('build') ? (i, words) => void ask(i, words) : null}
          onOpen={(to) => {
            turnTo(to);
            setRecord(to);
          }}
        />
      </div>
      {answer ? (
        <Dialog wide title={answer.question} onClose={() => setAnswer(null)}>
          <p className="muted">This is what {d.product} sends back. Copilot turns it into plain words.</p>
          <Answer of={answer.answer} />
        </Dialog>
      ) : null}
      {creating ? <CreateDemo demo={d} taken={mine} onClose={() => setCreating(false)} /> : null}
      {explaining ? <WhatIsReal demo={d} rules={rules} onClose={() => setExplaining(false)} /> : null}
      {resetting ? (
        <Dialog
          title="Start again?"
          onClose={() => setResetting(false)}
          foot={
            <span className="end">
              <Button kind="quiet" onClick={() => setResetting(false)}>
                Cancel
              </Button>
              <Button busy={busy} onClick={() => void reset()}>
                Start again
              </Button>
            </span>
          }
        >
          <p>
            Every record goes back to how it was at the start, for everyone who uses this demo. The dates count from
            today again.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

/** An answer as people read it, on pages like every other list. */
function Answer({ of }: { of: Record<string, unknown> }) {
  const lines = answerLines(of);
  return (
    <div className="record" style={{ height: `min(${lines.length * 28 + 12}px, 52vh)` }}>
      <Paged
        label="Answer"
        items={lines}
        height={28}
        gap={0}
        keyOf={(l) => l.key}
        render={(l) => (
          <div className={`record-row answer-line ${l.first ? 'first' : ''} ${l.value === undefined ? 'heading' : ''}`}>
            <span className="muted clip" style={{ paddingLeft: l.depth * 14 }}>
              {l.label}
            </span>
            <span className="clip" title={text(l.value)}>
              {text(l.value)}
            </span>
          </div>
        )}
      />
    </div>
  );
}

function Side({
  demo,
  data,
  steps,
  connected,
  asking,
  onAsk,
  onOpen,
}: {
  demo: Demo;
  data: DemoData | undefined;
  steps: DemoStep[];
  connected: boolean;
  /** The question that is being asked right now, or -1. */
  asking: number;
  /** Null for people who may only look. They can still copy a question. */
  onAsk: ((question: number, words: string) => void) | null;
  onOpen: (record: string) => void;
}) {
  const looks = new Set(demo.tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));
  const all = demo.asks.map((a, number) => ({
    number,
    words: data?.asks?.[number] ?? a.text,
    reads: looks.has(a.tool),
  }));
  // One that changes something comes second, because watching that is the best part and a low window shows only two.
  const first = [...all.filter((a) => a.reads).slice(0, 1), ...all.filter((a) => !a.reads).slice(0, 1)];
  const questions = [...first, ...all.filter((a) => !first.includes(a))];
  const [copied, setCopied] = useState('');
  const copy = (words: string) =>
    void navigator.clipboard.writeText(words).then(() => {
      setCopied(words);
      setTimeout(() => setCopied((c) => (c === words ? '' : c)), 1800);
    });
  return (
    <aside className="demo-side">
      <section className="card">
        <h2>Ask Copilot</h2>
        <p className="small muted">
          {onAsk ? 'Press one to try it here' : 'Copy one'}
          {connected ? ', or copy it and ask in Copilot.' : '. For Copilot, create the demo first.'}{' '}
          {data?.job ? `You are the ${data.job}.` : ''}
        </p>
        <Paged
          label="Questions"
          items={questions}
          height={46}
          gap={6}
          keyOf={(a) => a.number}
          render={({ number, words, reads }) => (
            <div className="ask">
              <button
                type="button"
                disabled={asking >= 0}
                onClick={() => (onAsk ? onAsk(number, words) : copy(words))}
                title={`${onAsk ? 'Try it here' : 'Copy it'}: ${words}`}
              >
                {asking === number ? (
                  <span className="spin" />
                ) : reads ? (
                  <Eye16Regular aria-label="Looks something up" />
                ) : (
                  <Edit16Regular aria-label="Changes something" />
                )}
                <span className="grow clip-2">{words}</span>
              </button>
              <Button
                kind="quiet"
                size="icon"
                aria-label={`Copy: ${words}`}
                title={copied === words ? 'Copied' : 'Copy it, to ask in Copilot'}
                icon={copied === words ? <Checkmark16Regular /> : <Copy16Regular />}
                onClick={() => copy(words)}
              />
            </div>
          )}
        />
      </section>
      <section className="card">
        <h2>What changed</h2>
        <Paged
          label="Changes"
          items={steps}
          height={42}
          gap={5}
          keyOf={(s) => `${s.record} ${s.title} ${s.at}`}
          render={(s) => (
            <button
              type="button"
              className="demo-event"
              title={`${s.by}, ${ago(s.at)}`}
              disabled={!s.record}
              onClick={() => onOpen(s.record)}
            >
              <span className="row">
                <b className="clip grow">{s.title}</b>
                <small className="muted">{ago(s.at)}</small>
              </span>
              <small className="clip">{s.name}</small>
            </button>
          )}
          empty={
            <Note tone="info" style={{ alignSelf: 'start' }}>
              Nothing yet. Press a question with a pencil to change something.
            </Note>
          }
        />
      </section>
    </aside>
  );
}
