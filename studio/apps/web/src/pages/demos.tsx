import {
  ArrowRight20Regular,
  Beaker24Regular,
  CheckmarkCircle20Filled,
  Circle20Regular,
  ErrorCircle20Filled,
  Eye20Regular,
} from '@fluentui/react-icons';
import {
  type Connection,
  count,
  type Demo,
  demoPlugin,
  type DemoSummary,
  type DemoWay,
  everyWayTo,
  findDemos,
  firstLook,
  haveOf,
  isManaged,
  isOwnGateway,
  partKey,
  PATH_FACTS,
  type PathId,
  pathOf,
  PATHS,
  Rules,
  wayLabel,
  whyNot,
} from '@studio/core';
import { type KeyboardEvent, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AreaIcon } from '../components/area.tsx';
import { PathPicture } from '../components/paths.tsx';
import { isOpen, StartTip } from '../components/start-tip.tsx';
import { toast } from '../components/toast.tsx';
import {
  Button,
  Dialog,
  Empty,
  Loading,
  Name,
  Note,
  Paged,
  PathTile,
  Standing,
  StatusPill,
  Switch,
} from '../components/ui.tsx';
import { api, type Etag } from '../lib/api.ts';
import { messageOf, reload, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { hold } from '../lib/version.ts';
import { useShared, useWorkspace } from '../lib/workspace.ts';

const SEGMENT = { enterprise: 'Mostly large companies', smb: 'Mostly small companies', both: 'Companies of any size' };

/** Every demo system, and what the chosen one offers. */
export function DemoList({ text, chosen, onChoose }: { text: string; chosen: string; onChoose: (id: string) => void }) {
  const navigate = useNavigate();
  const { data, error } = useQuery('demos', api.demos);
  const all = useQuery('connections', api.connections, 20_000).data ?? [];
  if (error && !data) return <Note tone="stop">{error.message}</Note>;
  if (!data) return <Loading />;
  const shown = findDemos(data, text);
  const demo = shown.find((d) => d.id === chosen) ?? shown[0];
  if (!demo) {
    return (
      <Empty icon={<Beaker24Regular />} title="No demo matches">
        Try another word, or see what the other lists have.
      </Empty>
    );
  }
  const waysTo = (id: string) => all.filter((c) => c.demo === id && c.state !== 'retired');
  const ways = waysTo(demo.id);
  return (
    <div className="split">
      <Paged
        label="Demo systems"
        items={shown}
        height={92}
        minWidth={250}
        maxColumns={4}
        gap={12}
        keyOf={(d) => d.id}
        show={chosen}
        render={(d) => (
          <button
            type="button"
            className="item demo-item"
            aria-pressed={d.id === demo.id}
            onClick={() => onChoose(d.id)}
            onDoubleClick={() => void navigate(`/systems/${d.id}`)}
          >
            <AreaIcon area={d.area} size="big" />
            <span className="grow">
              <b className="clip">{d.product}</b>
              <small className="muted clip">{d.area}</small>
              <span className="row demo-ways">
                {waysTo(d.id).map((c) => (
                  <PathTile key={c.id} path={c.path} size="xs" />
                ))}
                {waysTo(d.id).length ? null : <small className="muted">{count(d.reads + d.changes, 'tool')}</small>}
              </span>
            </span>
          </button>
        )}
      />
      <DemoDetails key={demo.id} demo={demo} ways={ways} />
    </div>
  );
}

function DemoDetails({ demo, ways }: { demo: DemoSummary; ways: Etag<Connection>[] }) {
  const navigate = useNavigate();
  const { me } = useStudio();
  return (
    <section className="card system-details" aria-label={demo.product}>
      <div className="row">
        <AreaIcon area={demo.area} size="big" />
        <span className="grow">
          <h2 className="clip">{demo.product}</h2>
          <span className="small muted clip" style={{ display: 'block' }}>
            {demo.area} · {SEGMENT[demo.segment]}
          </span>
        </span>
      </div>
      <p className="system-does">{demo.about}</p>
      <dl className="system-facts">
        <div>
          <dt>What's in it</dt>
          <dd>{demo.screens.map((s) => `${s.title} (${s.count})`).join(', ')}</dd>
        </div>
        <div>
          <dt>Copilot can</dt>
          <dd>
            look things up with {count(demo.reads, 'tool')} and change data with {count(demo.changes, 'tool')}
          </dd>
        </div>
        <div>
          <dt>Ask it</dt>
          <dd>
            <ul className="demo-asks">
              {demo.asks.slice(0, 3).map((a) => (
                <li key={a.text}>“{a.text}”</li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt>Connected</dt>
          <dd>
            {ways.length ? (
              <ul className="demo-links">
                {ways.map((c) => (
                  <li key={c.id} className="row">
                    <PathTile path={c.path} size="xs" />
                    <Link className="clip" to={`/connections/${c.id}`}>
                      <Name of={c.displayName} />
                    </Link>
                    <Standing connection={c} />
                  </li>
                ))}
              </ul>
            ) : (
              'Not yet. Create it, and choose how Copilot should reach it.'
            )}
          </dd>
        </div>
      </dl>
      <div className="row wrap system-actions">
        <Button icon={<Eye20Regular />} onClick={() => void navigate(`/systems/${demo.id}`)}>
          Look inside
        </Button>
        {me.rights.includes('build') ? (
          <Button
            kind="ghost"
            icon={<ArrowRight20Regular />}
            onClick={() => void navigate(`/systems/${demo.id}?create`)}
          >
            {ways.length ? 'Add another path' : 'Create this demo'}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

// ---- Creating one ---------------------------------------------------------------------------------------------------

/** What a step says while it needs somebody's PC. */
const FOR_WINDOW = 'Waiting for the Start-Studio window on your PC';

type StepState = 'waiting' | 'running' | 'done' | 'failed';
interface Step {
  title: string;
  state: StepState;
  detail: string;
}

/** Connects a demo on one path, step by step: everything that somebody would otherwise do by hand. */
export function CreateDemo({ demo, taken, onClose }: { demo: Demo; taken: Connection[]; onClose: () => void }) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const rules = useQuery('rules', api.rules).data ?? Rules.parse({});
  const shared = useShared();
  const { now } = useWorkspace();
  const pc = useQuery('overview', api.overview, 15_000).data?.helper;
  /** Most paths have more than one way, such as another gateway. This is the one that somebody picked on each. */
  const [picks, setPicks] = useState<Partial<Record<PathId, number>>>({});
  const waysOn = (p: PathId) => (shared ? everyWayTo(demo.id).filter((w) => pathOf(w, shared) === p) : []);
  const possible = (p: PathId) => waysOn(p).filter((w) => shared && !whyNot(w, shared));
  const free = (p: PathId) => possible(p).filter((w) => !haveOf({ ...w, exact: true }, taken));
  const wayOn = (p: PathId): DemoWay => {
    const { system: _, ...w } = free(p)[picks[p] ?? 0] ?? free(p)[0] ?? waysOn(p)[0] ?? { system: '', path: p };
    return { ...w, inside: p === 'extended' || w.inside === true };
  };
  /** Why a path can't be chosen. Empty when it can. */
  const why = (p: PathId): string => {
    if (free(p).length) return '';
    if (possible(p).length) return 'You have this one';
    const [first] = waysOn(p);
    if (first && shared) return whyNot(first, shared);
    return shared ? "Your Azure gateway isn't registered yet" : 'One moment';
  };
  const [chosen, setChosen] = useState<PathId | null>(null);
  const path =
    chosen && !why(chosen)
      ? chosen
      : ((['registered', 'gateway', 'direct', 'managed', 'extended'] as const).find((p) => !why(p)) ?? 'registered');
  const way = wayOn(path);
  /** Whether WIQD makes the connection. A registered one needs an administrator's approval instead. */
  const made365 = isManaged(path) && !way.registered;
  /** Whether the Studio puts it on a gateway. One of another vendor has it already. */
  const published = isOwnGateway(path) && !way.vendor;
  const [bundle, setBundle] = useState(true);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [finished, setFinished] = useState(false);
  const made = useRef<{ connection: string; plugin: string }>({ connection: '', plugin: '' });
  /** Nothing in a demo is real, so whoever may approve needs nobody else for it. */
  const alone = me.rights.includes('approve');
  const look = firstLook(demo);
  const open = useRef(true);

  /** Waits until the window on somebody's PC has done its part. */
  const helped = async (done: (c: Connection) => boolean, say: (detail: string) => void, failed: string) => {
    say(FOR_WINDOW);
    for (;;) {
      await new Promise((r) => setTimeout(r, 2500));
      const [c, jobs] = await Promise.all([api.connection(made.current.connection), api.jobs()]);
      if (done(c)) return;
      const job = jobs.find((j) => j.subjectId === c.id);
      if (job?.state === 'failed') throw new Error(job.error || failed);
      const doing = job?.steps.find((s) => s.state === 'running');
      if (doing) say([doing.title, doing.detail].filter(Boolean).join('. '));
    }
  };

  const work: { title: string; run: (say: (detail: string) => void) => Promise<string>; last?: boolean }[] = [
    {
      title: 'Fill in the connection',
      run: async () => {
        const c = await api.connectDemo(demo.id, way);
        made.current.connection = c.id;
        return `${count(c.tools.length, 'tool')}, all switched on, because every record is made up`;
      },
    },
    ...(way.registered
      ? [
          {
            title: 'Register it in Agent 365',
            run: async (say: (detail: string) => void) => {
              await api.openServer(made.current.connection);
              await helped((c) => c.lastScan !== null, say, 'Agent 365 could not take it in.');
              return 'An administrator approves it in the Microsoft 365 admin center, under Agents, Tools, Requests';
            },
          },
        ]
      : []),
    alone
      ? {
          title: 'Check it against your rules, and approve it',
          run: async () => {
            await api.act(made.current.connection, 'submit');
            await api.approve(made.current.connection, 'A demo with made-up data.');
            return 'Approved by you';
          },
        }
      : {
          title: 'Send it for approval',
          run: async () => {
            await api.act(made.current.connection, 'submit');
            const then = bundle ? ' After that, open the connection and choose “Use in a plugin”.' : '';
            return `Somebody who approves connections has to say yes, under Govern.${then}`;
          },
          last: true,
        },
    {
      title: made365 ? 'Have WIQD create it' : published ? 'Publish it on your gateway' : 'Switch it on',
      run: async (say) => {
        if (published) say('This takes up to a minute');
        await api.publish(made.current.connection);
        if (!made365) return published ? 'Your gateway answers' : 'Copilot may use its address';
        await helped((c) => c.state === 'live', say, 'WIQD could not create it.');
        return 'Created';
      },
    },
    ...(look && published
      ? [
          {
            title: 'Ask it a first question',
            run: async () => {
              const answer = await api.call(made.current.connection, look.tool, look.args, false);
              if (answer.outcome !== 'ok') throw new Error(answer.message);
              return `“${look.text}” was answered in ${answer.ms} ms`;
            },
          },
        ]
      : []),
    ...(bundle
      ? [
          {
            title: 'Put it in a plugin, with instructions for Copilot',
            run: async () => {
              const plugin = await api.createPlugin(demoPlugin(demo, way, made.current.connection));
              made.current.plugin = plugin.id;
              return plugin.name;
            },
          },
        ]
      : []),
  ];

  /** Carries on from a step, so a failure never means starting over. */
  const run = async (from: number) => {
    const end = work.findIndex((w) => w.last);
    const plan = end < 0 ? work : work.slice(0, end + 1);
    const list: Step[] = plan.map((w, i) => ({
      title: w.title,
      state: i < from ? 'done' : 'waiting',
      detail: steps?.[i]?.state === 'done' ? steps[i]!.detail : '',
    }));
    const set = (i: number, state: StepState, detail = '') => {
      list[i] = { ...list[i]!, state, detail };
      setSteps([...list]);
    };
    // It goes on when somebody closes the box, for as long as this page stays.
    const release = hold();
    for (let i = from; i < plan.length; i++) {
      set(i, 'running');
      try {
        set(i, 'done', await plan[i]!.run((detail) => set(i, 'running', detail)));
      } catch (error) {
        set(i, 'failed', messageOf(error));
        if (!open.current) toast('stop', `${demo.product}: ${messageOf(error)}`);
        reload('connections', 'overview');
        release();
        return;
      }
    }
    release();
    setFinished(true);
    if (!open.current) toast('ok', `The demo of ${demo.product} is ready.`);
    reload('connections', 'overview', 'plugins');
  };

  /** Arrow keys move between the paths that can be chosen. */
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const usable = PATHS.filter((p) => !why(p));
    setChosen(usable[(usable.indexOf(path) + step + usable.length) % usable.length] ?? path);
    const list = e.currentTarget;
    requestAnimationFrame(() => list.querySelector<HTMLElement>('[tabindex="0"]')?.focus());
  };

  const failed = steps?.findIndex((s) => s.state === 'failed') ?? -1;
  const close = () => {
    open.current = false;
    onClose();
  };
  if (steps) {
    return (
      <Dialog
        title={
          !finished
            ? `Creating ${demo.product}`
            : alone
              ? `${demo.product} is ready`
              : `${demo.product} waits for approval`
        }
        onClose={close}
        foot={
          <span className="end">
            {failed >= 0 ? (
              <>
                <Button kind="quiet" onClick={() => void navigate(`/connections/${made.current.connection}`)}>
                  Open the connection
                </Button>
                <Button onClick={() => void run(failed)}>Try again</Button>
              </>
            ) : finished ? (
              <>
                <Button kind="quiet" onClick={close}>
                  Look at its records
                </Button>
                {!alone ? (
                  <Button onClick={() => void navigate(`/connections/${made.current.connection}`)}>
                    Open the connection
                  </Button>
                ) : made.current.plugin ? (
                  <Button onClick={() => void navigate(`/plugins/${made.current.plugin}?view=deploy`)}>
                    Deploy it to Copilot
                  </Button>
                ) : (
                  <Button onClick={() => void navigate(`/connections/${made.current.connection}`)}>
                    Open the connection
                  </Button>
                )}
              </>
            ) : (
              <span className="small muted">It goes on if you close this box.</span>
            )}
          </span>
        }
      >
        <ol className="progress">
          {steps.map((s) => (
            <li key={s.title} className={s.state}>
              {s.state === 'running' ? (
                <span className="spin" />
              ) : s.state === 'done' ? (
                <CheckmarkCircle20Filled color="#1f8a4d" />
              ) : s.state === 'failed' ? (
                <ErrorCircle20Filled color="var(--stop)" />
              ) : (
                <Circle20Regular className="muted" />
              )}
              <span className="grow">
                <b>{s.title}</b>
                {s.detail ? (
                  <small className="muted">
                    {s.detail} {s.detail === FOR_WINDOW && !isOpen(pc) ? <StartTip /> : null}
                  </small>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      </Dialog>
    );
  }
  return (
    <Dialog
      wide
      title={`Create a demo of ${demo.product}`}
      onClose={close}
      foot={
        <>
          <label className="row small">
            <Switch label="Make a plugin with it" on={bundle} onChange={setBundle} />
            Also make a plugin, so people can use it in Copilot
          </label>
          <span className="end">
            <Button kind="quiet" onClick={close}>
              Cancel
            </Button>
            <Button disabled={why(path) !== ''} onClick={() => void run(0)}>
              Create it
            </Button>
          </span>
        </>
      }
    >
      <p>
        How should Copilot reach it? The records are the same on every path.
        {now ? ` It becomes part of “${now.name}”.` : ''}
      </p>
      <div className="demo-paths" role="radiogroup" aria-label="Path" onKeyDown={move}>
        {PATHS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            className="item demo-path"
            aria-checked={path === p}
            tabIndex={path === p ? 0 : -1}
            disabled={why(p) !== ''}
            onClick={() => setChosen(p)}
          >
            <PathTile path={p} size="s" />
            <span className="grow">
              <b>{PATH_FACTS[p].title}</b>
              <small className="muted">{why(p) || PATH_FACTS[p].brief}</small>
            </span>
            <PathPicture path={p} inside={wayOn(p).inside === true} />
            <span className="demo-status">
              {PATH_FACTS[p].status === 'released' ? null : <StatusPill status={PATH_FACTS[p].status} />}
            </span>
          </button>
        ))}
      </div>
      {why(path) ? null : (
        <div className="how-line">
          {free(path).length < 2 ? null : (
            <label className="row small">
              <b>How</b>
              <select
                className="input"
                aria-label="How"
                value={picks[path] ?? 0}
                onChange={(e) => setPicks((all) => ({ ...all, [path]: Number(e.target.value) }))}
              >
                {free(path).map((w, i) => (
                  <option key={partKey({ ...w, exact: true })} value={i}>
                    {wayLabel(w)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isOwnGateway(path) ? null : (
            <Note tone="info">
              {rules.gatewayForChanges ? 'None of its records are real, so Copilot may change them here. ' : ''}
              {way.registered
                ? 'The Start-Studio window on your PC registers it. After that, an administrator approves it in the Microsoft 365 admin center. '
                : isManaged(path)
                  ? "The Start-Studio window on your PC creates it with WIQD, Microsoft's tool for plugins. "
                  : ''}
              {isManaged(path) && !isOpen(pc) ? <StartTip>It is closed. How to open it</StartTip> : null}
            </Note>
          )}
        </div>
      )}
    </Dialog>
  );
}
