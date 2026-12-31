import {
  ArrowSync20Regular,
  Delete20Regular,
  DocumentArrowDown20Regular,
  Edit20Regular,
  Flash20Regular,
  FolderAdd20Regular,
  History20Regular,
  HourglassHalf20Regular,
  Key20Regular,
  NetworkCheck20Regular,
  Open16Regular,
  Pause20Regular,
  Play20Regular,
  PuzzlePiece20Regular,
  Shield20Regular,
  Sparkle20Regular,
} from '@fluentui/react-icons';
import {
  ACCESS_LABEL,
  approvalStatus,
  asksOf,
  audienceOf,
  awaitsAdmin,
  azureGateway,
  callable,
  calledByCopilot,
  classOf,
  type Connection,
  type Control,
  type ControlId,
  controlsOf,
  describeFlow,
  endsSoon,
  exampleIn,
  factsOf,
  type Has,
  isBuilt,
  isExact,
  isInAgent365,
  isMade,
  isManaged,
  isOwnGateway,
  isPublished,
  isReady,
  isSimple,
  listOf,
  methodOf,
  nameParts,
  newTools,
  onlyCowork,
  registersApps,
  RENEW,
  reportsItself,
  sightsOf,
  type Tool,
  toolTitle,
  unguarded,
  workspacesOf,
} from '@studio/core';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ApproveDialog, WaitLine } from '../components/admin-first.tsx';
import { Compare, type Input, inputsOf, neededBy } from '../components/compare.tsx';
import { Mark } from '../components/controls.tsx';
import { AddSystem } from '../components/find-system.tsx';
import { Flow } from '../components/flow.tsx';
import { Details } from '../components/inspector.tsx';
import {
  Button,
  Dialog,
  Empty,
  Field,
  LevelIcon,
  Loading,
  Menu,
  Name,
  Note,
  Paged,
  PathTile,
  Pill,
  Standing,
  StatusPill,
  Tabs,
} from '../components/ui.tsx';
import { api, ApiError, type CallOutcome, type Etag, openFile, readAgain } from '../lib/api.ts';
import { ago, count, day, newest, tally, time } from '../lib/format.ts';
import { setQuery, useAction, useQuery } from '../lib/query.ts';
import { useNetworkTest } from '../lib/network-test.ts';
import { useStudio } from '../lib/studio.ts';
import { tokenForSystem } from '../lib/auth.ts';
import { signInAt } from '../lib/visit.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { ToolRow } from './connect-steps.tsx';
import { SecretDialog } from './connect.tsx';

const VIEWS = ['overview', 'tools', 'test', 'history'] as const;
type View = (typeof VIEWS)[number];

/** What each view is for, in one line under the title. */
const purposeOf = (view: View, c: Connection): string =>
  ({
    overview: factsOf(c).line,
    tools: `A tool is one thing that the system can do. ${
      isExact(c)
        ? 'Copilot sees only the ones that are switched on here.'
        : isInAgent365(c) && methodOf(c) !== 'ready'
          ? 'Copilot sees every one that no administrator blocked.'
          : 'Here, Copilot sees all of them.'
    }`,
    test: 'Make sure that it works before people use it.',
    history: 'Everything that happened to this connection, and who did it.',
  })[view];

export function ConnectionPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v === params.get('view')) ?? 'overview';
  const query = useQuery(`connection-${id}`, () => api.connection(id), 15_000);
  const c = query.data;
  if (query.error && !c) {
    return (
      <div className="screen">
        <span />
        <Empty title={query.error.message} action={<Link to="/connections">See all connections</Link>} />
      </div>
    );
  }
  if (!c) return <Loading />;
  const { status, warning } = factsOf(c);
  return (
    <div className="screen explained">
      <header className="head">
        <div className="row">
          <PathTile path={c.path} />
          <h1 className="clip" title={c.displayName}>
            <Name of={c.displayName} />
          </h1>
          <Standing connection={c} />
        </div>
        <Tabs
          label="View"
          value={view}
          onChange={(v) => setParams(v === 'overview' ? {} : { view: v }, { replace: true })}
          options={[
            { id: 'overview', label: 'Overview' },
            { id: 'tools', label: 'Tools', count: c.pending.length + newTools(c).length },
            { id: 'test', label: 'Test' },
            { id: 'history', label: 'History' },
          ]}
        />
        <Actions c={c} />
        <p className="purpose muted">
          {purposeOf(view, c)}{' '}
          {status === 'released' ? null : (
            <span title={warning}>
              <StatusPill status={status} />
            </span>
          )}
        </p>
      </header>
      {view === 'overview' ? <Overview c={c} /> : null}
      {view === 'tools' ? <Tools c={c} /> : null}
      {view === 'test' ? <Test key={c.id} c={c} /> : null}
      {view === 'history' ? <History c={c} /> : null}
    </div>
  );
}

function Actions({ c }: { c: Etag<Connection> }) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const [confirm, setConfirm] = useState<'retire' | 'delete' | null>(null);
  const [approving, setApproving] = useState(false);
  const [adding, setAdding] = useState(false);
  const keep = (next: Etag<Connection>) => {
    setQuery(`connection-${c.id}`, next, 'overview', 'connections');
    return next;
  };
  /** The Studio's newest finding about the connection, such as whether the gateway has acted on a change yet. */
  const finding = (n: Connection) => `${newest(n).replace(/\.$/, '') || 'Done'}.`;
  const [act, busy] = useAction(
    async (action: 'submit' | 'pause' | 'resume' | 'retire') => keep(await api.act(c.id, action)),
    (n) => (n.state === 'retired' ? 'Retired.' : finding(n)),
  );
  const [publish, publishing] = useAction(
    async (secret: string) => {
      const next = keep(await api.publish(c.id, secret));
      setAsking(false);
      return next;
    },
    (n) =>
      n.state === 'live' && !isMade(n)
        ? finding(n)
        : `WIQD is creating it ${n.path === 'extended' ? "in Cowork's environment" : 'at Microsoft'}.`,
  );
  const [remove] = useAction(async () => {
    await api.deleteConnection(c.id);
    setQuery(`connection-${c.id}`, undefined, 'overview', 'connections');
    void navigate('/connections');
  }, 'Deleted.');

  const build = me.rights.includes('build');
  const plugins = useQuery('plugins', api.plugins).data?.filter((p) => p.connections.includes(c.id)) ?? [];
  const shown = plugins.find((p) => p.state === 'deployed');
  const approved = approvalStatus(c) === 'valid';
  const stale = c.state === 'live' && c.deployed && approved && c.approval?.hash !== c.deployed.hash;
  // WIQD can't renew the sign-in of a connection that Microsoft runs, so it makes the connection again.
  const ending = c.state === 'live' && isMade(c) && endsSoon(c);
  const through = isPublished(c);
  const needsSecret = through && asksOf(c.signIn).length > 0;
  const renewable = needsSecret && c.state === 'live' && approved;
  const signedOut = renewable && c.evidence.find((e) => e.kind === 'gateway')?.result === 'fail';
  const main = !build ? null : c.state === 'retired' ? null : c.review.state === 'waiting' ? (
    me.rights.includes('approve') && (
      <Button onClick={() => void navigate(`/connections?view=decide&id=${c.id}`)}>Review</Button>
    )
  ) : c.state === 'paused' ? (
    <Button busy={busy} icon={<Play20Regular />} onClick={() => void act('resume')}>
      Resume
    </Button>
  ) : approved && (c.state === 'approved' || stale || ending || signedOut) ? (
    <Button busy={publishing} onClick={() => (needsSecret ? setAsking(true) : void publish(''))}>
      {publishing && through
        ? 'Opening the address'
        : stale
          ? 'Publish changes'
          : ending || signedOut
            ? RENEW
            : 'Publish'}
    </Button>
  ) : !approved ? (
    <Button onClick={() => void navigate(`/connect?id=${c.id}&step=review`)}>
      {c.state === 'draft' ? 'Finish' : 'Get approval'}
    </Button>
  ) : awaitsAdmin(c) ? (
    <Button icon={<HourglassHalf20Regular />} onClick={() => setApproving(true)}>
      Get it approved
    </Button>
  ) : shown ? (
    <Button
      icon={<Sparkle20Regular />}
      onClick={() => void navigate(`/show?${new URLSearchParams({ with: shown.name })}`)}
    >
      Next: see it work
    </Button>
  ) : plugins[0] ? (
    <Button icon={<PuzzlePiece20Regular />} onClick={() => void navigate(`/plugins/${plugins[0]!.id}`)}>
      Next: deploy its plugin
    </Button>
  ) : (
    <Button icon={<PuzzlePiece20Regular />} onClick={() => void navigate(`/plugins/new?connection=${c.id}`)}>
      Next: put it in a plugin
    </Button>
  );

  return (
    <span className="end">
      {main}
      {build ? (
        <Menu label="More actions">
          {c.state !== 'retired' ? (
            <button type="button" onClick={() => void navigate(`/connect?id=${c.id}`)}>
              <Edit20Regular /> Edit
            </button>
          ) : null}
          {c.state !== 'retired' ? (
            <button type="button" onClick={() => setAdding(true)}>
              <FolderAdd20Regular /> Add to a workspace
            </button>
          ) : null}
          {renewable ? (
            <button type="button" onClick={() => setAsking(true)}>
              <Key20Regular /> {RENEW}
            </button>
          ) : null}
          {c.state === 'live' ? (
            <button type="button" onClick={() => void act('pause')}>
              <Pause20Regular /> Pause
            </button>
          ) : null}
          <button type="button" onClick={() => void openFile(`/connections/${c.id}/riskpack`)}>
            <DocumentArrowDown20Regular /> Open the risk pack
          </button>
          {c.state !== 'draft' && c.state !== 'retired' ? (
            <button type="button" onClick={() => setConfirm('retire')}>
              <Delete20Regular /> Retire
            </button>
          ) : (
            <button type="button" onClick={() => setConfirm('delete')}>
              <Delete20Regular /> Delete
            </button>
          )}
        </Menu>
      ) : null}
      {approving ? <ApproveDialog connection={c} onClose={() => setApproving(false)} /> : null}
      {adding ? (
        <AddSystem
          found={{
            key: c.id,
            name: nameParts(c.displayName).system,
            area: '',
            does: c.description,
            ways: [{ kind: 'connected', connection: c }],
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {asking ? (
        <SecretDialog
          asks={asksOf(c.signIn)}
          system={c.displayName}
          busy={publishing}
          onClose={() => setAsking(false)}
          onUse={(s) => void publish(s)}
        />
      ) : null}
      {confirm ? (
        <Dialog
          title={confirm === 'retire' ? `Retire ${c.displayName}?` : `Delete ${c.displayName}?`}
          onClose={() => setConfirm(null)}
          foot={
            <span className="end">
              <Button kind="quiet" onClick={() => setConfirm(null)}>
                Keep it
              </Button>
              <Button
                kind="danger"
                onClick={() => {
                  setConfirm(null);
                  void (confirm === 'retire' ? act('retire') : remove());
                }}
              >
                {confirm === 'retire' ? 'Retire' : 'Delete'}
              </Button>
            </span>
          }
        >
          <p>
            {confirm === 'delete'
              ? 'The connection and its settings are removed. This cannot be undone.'
              : through
                ? 'The address on your gateway is removed, so nothing can call it. The history stays.'
                : `New plugins can no longer use it. The history stays.${
                    isMade(c)
                      ? ` The connection itself stays ${c.path === 'extended' ? "in Cowork's environment" : 'at Microsoft'} with nothing using it, because WIQD has no way to delete one yet.`
                      : isBuilt(c)
                        ? ' The server in Agent 365 is deleted.'
                        : isInAgent365(c) && methodOf(c) !== 'ready'
                          ? ' The system stays registered in Agent 365, where an administrator can remove it.'
                          : ''
                  }`}
          </p>
        </Dialog>
      ) : null}
    </span>
  );
}

function Overview({ c }: { c: Connection }) {
  const flow = describeFlow(c);
  const through = isPublished(c);
  const controls = controlsOf(c);
  /** On a route where nobody else does it, a demo system tells Purview about each call by itself. */
  const byItself = controls.calls.has !== 'yes' && reportsItself(c) ? sightsOf(c).calls : null;
  const approved = approvalStatus(c) === 'valid';
  const open = unguarded(c);
  const plugins = useQuery('plugins', api.plugins).data?.filter((p) => p.connections.includes(c.id)) ?? [];
  const shown = plugins.some((p) => p.state === 'deployed');
  const shownIn = workspacesOf(c.id, useWorkspace().all);
  const today = useQuery('calls-24', () => api.calls(24)).data?.totals ?? [];
  const calls = tally(today.filter((t) => through && t.server === azureGateway(c)?.server));
  const label = c.protection.label?.name;
  const facts: [string, string][] = [
    ['Copilot calls', calledByCopilot(c)],
    [
      'System',
      c.system.builtFrom.length
        ? listOf(c.system.builtFrom.map((p) => p.name))
        : isInAgent365(c)
          ? 'Its address is in Agent 365'
          : isReady(c) && isOwnGateway(c.path)
            ? 'Its address is in your gateway'
            : c.system.url,
    ],
    ['Owner', c.business.owner?.name ?? 'None'],
    ['Data', label ? `${classOf(c)}, labeled ${label}` : classOf(c)],
    ['People', audienceOf(c, c.createdBy.name)],
    ['Approved', c.approval ? `${c.approval.by.name}, until ${day(c.approval.until)}` : 'Not yet'],
  ];
  return (
    <div className="overview fill">
      {c.review.state === 'returned' ? (
        <Note tone="warn">
          <b>{c.review.by?.name} asked for changes:</b> {c.review.comment}
        </Note>
      ) : null}
      <section className="glass pad overview-flow">
        <Flow connection={c} still={c.state !== 'live'} />
      </section>
      <div className="thirds fill">
        <section className="card pad fill">
          <p className="eyebrow">Identity</p>
          <h2>{flow.identity.label}</h2>
          <p className="muted small clip-3 roomy-only">{flow.identity.detail}</p>
          <dl className="facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className="clip" title={v}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
          <span className="push" />
          <div className="row roomy-only">
            <span className="small muted">Used in</span>
            {plugins.slice(0, 2).map((p) => (
              <Link key={p.id} className="chip" to={`/plugins/${p.id}`}>
                {p.name}
              </Link>
            ))}
            {plugins.length > 2 ? <span className="small muted">and {plugins.length - 2} more</span> : null}
            {!plugins.length ? <span className="small muted">no plugin yet</span> : null}
            {shownIn.length ? (
              <span className="small muted clip push" title={shownIn.map((w) => w.name).join('\n')}>
                {count(shownIn.length, 'workspace')}
              </span>
            ) : null}
          </div>
        </section>
        <section className="card pad fill">
          <p className="eyebrow">Protection</p>
          <h2>
            {c.tools.length
              ? `${count(callable(c.tools).length, approved ? 'approved tool' : 'tool')}${approved ? '' : ' switched on'}`
              : 'Tools not known'}
          </h2>
          <p className="muted small clip-3">
            {through
              ? approved
                ? 'Your gateway publishes these and nothing else.'
                : 'Once somebody approves them, your gateway publishes these and nothing else.'
              : isExact(c)
                ? isBuilt(c)
                  ? 'The server has these tools and nothing else.'
                  : 'The connection has these operations and nothing else.'
                : open.length
                  ? `Copilot can reach all ${c.tools.length}, because ${isInAgent365(c) && methodOf(c) !== 'ready' ? 'nobody blocked the others in the admin center' : isOwnGateway(c.path) ? 'your gateway offers the others too' : 'no gateway hides the others'}.`
                  : 'Copilot reads the tool list from the server each time, so a new tool works right away.'}
          </p>
          <ul className="ticks">
            {TICKS.map(({ id, say }) => (
              <Tick
                key={id}
                control={(id === 'calls' && byItself) || controls[id]}
                text={
                  id === 'calls' && byItself
                    ? 'The system tells Purview about each call'
                    : id === 'limit' && through && c.protection.callsPerMinute
                      ? `At most ${c.protection.callsPerMinute} calls a minute for each person`
                      : id === 'calls' && c.gateway && isSimple(c.gateway)
                        ? 'Your gateway keeps no log by itself'
                        : (isManaged(c.path) ? AT_MICROSOFT[id]?.[controls[id].has] : '') ||
                          say[controls[id].has] ||
                          controls[id].text
                }
              />
            ))}
          </ul>
          <span className="push" />
          {through && c.gateway?.kind === 'ai-gateway' ? (
            <p className="roomy-only small muted" title={calls.why}>
              {count(calls.all, 'call')} in the last day, {calls.stopped.toLocaleString()} stopped
            </p>
          ) : null}
          {shown ? (
            <Link className="small" to={`/show?tab=compare&id=${c.id}`}>
              What the admin center, Purview and Defender have
            </Link>
          ) : null}
        </section>
        <section className="card pad fill evidence">
          <p className="eyebrow">Evidence</p>
          {c.evidence.length ? (
            <Paged
              label="Evidence"
              items={c.evidence}
              height={44}
              gap={2}
              keyOf={(e) => e.at + e.title}
              render={(e) => (
                <div className="row plain-row" title={e.detail || e.title}>
                  <LevelIcon level={e.result === 'pass' ? 'ok' : e.result === 'fail' ? 'stop' : 'warn'} />
                  <span className="grow clip">{e.title}</span>
                  <small className="muted">{ago(e.at)}</small>
                </div>
              )}
            />
          ) : (
            <Empty title="No tests yet" action={<Link to="?view=test">Test it now</Link>} />
          )}
        </section>
      </div>
    </div>
  );
}

/** The four answers that people look for first. The rest are one press away. */
const TICKS: { id: ControlId; say: Partial<Record<Has, string>> }[] = [
  {
    id: 'calls',
    say: {
      yes: 'Purview records each call',
      partly: "Each call is in your gateway's log",
      no: 'Only the supplier sees each call',
      unknown: "A record of each call isn't proven",
    },
  },
  {
    id: 'threats',
    say: {
      yes: 'Defender checks each call',
      partly: 'Defender checks one direction only',
      no: 'Nothing checks the calls for threats',
      unknown: "A threat check isn't proven",
    },
  },
  {
    id: 'tool',
    say: {
      yes: 'Admins can block a single tool',
      partly: 'Your gateway can leave out a tool',
      no: 'Nobody can block a single tool',
    },
  },
  { id: 'limit', say: { yes: 'Your gateway can limit the calls', no: 'No limit on calls' } },
];
/** The same answers where Microsoft itself calls the system, and no gateway of the customer's has a part in it. */
const AT_MICROSOFT: Partial<Record<ControlId, Partial<Record<Has, string>>>> = {
  calls: { no: 'No record of the single calls' },
  threats: { unknown: 'Nobody says whether Defender reads the calls' },
  tool: {
    yes: 'A single tool can be blocked or taken out',
    partly: 'Only approved operations are in it',
    unknown: 'Nobody says whether a single tool can be blocked',
  },
};
const Tick = ({ text, control }: { text: string; control: Control }) => (
  <li title={control.note}>
    <Mark control={control} />
    <span className="clip">{text}</span>
  </li>
);

function Tools({ c }: { c: Etag<Connection> }) {
  const { me } = useStudio();
  const [picked, setPicked] = useState<string | null>(c.pending[0]?.name ?? null);
  const keep = (next: Etag<Connection>) => {
    setQuery(`connection-${c.id}`, next, 'overview', 'connections');
    return next;
  };
  /** Some systems list their tools only for people with an account there, who then sign in on the supplier's page. */
  const supplied = registersApps(c.signIn) && !isPublished(c) && !isInAgent365(c);
  const away = useRef<AbortController | null>(null);
  const [scan, scanning] = useAction(
    async () => {
      if (!supplied) return keep(await readAgain(c, false));
      away.current = new AbortController();
      const visit = await signInAt(c.system.url, { clientId: '', clientSecret: '' }, away.current.signal);
      return visit && keep(await api.scan(c.id, { visit }));
    },
    (n) => {
      if (!n) return '';
      const s = n.lastScan;
      const total = (s?.added.length ?? 0) + (s?.changed.length ?? 0) + (s?.removed.length ?? 0);
      return total ? `${count(total, 'tool')} changed. Nothing new was switched on.` : 'No tools have changed.';
    },
  );
  const tool = c.tools.find((t) => t.name === picked) ?? null;
  const pending = c.pending.find((t) => t.name === picked) ?? null;
  const sorted = [...c.tools].sort(
    (a, b) =>
      Number(b.held) - Number(a.held) ||
      Number(b.mark === 'new') - Number(a.mark === 'new') ||
      Number(b.enabled) - Number(a.enabled),
  );
  const decide = me.rights.includes('approve') ? (
    <Link className="btn" to={`/connections?view=decide&id=${c.id}`}>
      Decide about it
    </Link>
  ) : (
    <Note>An approver decides about it, under Connections, To decide.</Note>
  );
  return (
    <div className="split">
      <section className="card pad fill tools-view">
        <div className="row">
          <p className="grow muted">
            {scanning && supplied
              ? 'Use the other window to sign in. It closes by itself.'
              : c.lastScan
                ? `Checked for changes ${ago(c.lastScan.at)}`
                : 'Not checked since it was set up'}
          </p>
          {scanning && supplied ? (
            <Button kind="quiet" size="compact" onClick={() => away.current?.abort()}>
              Cancel
            </Button>
          ) : null}
          {me.rights.includes('build') && c.state !== 'retired' ? (
            <Button
              kind="ghost"
              size="compact"
              busy={scanning}
              icon={<ArrowSync20Regular />}
              onClick={() => void scan()}
            >
              Check now
            </Button>
          ) : null}
        </div>
        <Paged
          label="Tools"
          items={sorted}
          height={58}
          gap={8}
          keyOf={(t) => t.name}
          empty={<Empty title="No tools yet" action={<Link to={`/connect?id=${c.id}&step=tools`}>Read them</Link>} />}
          render={(t) => (
            <button type="button" className="bare" aria-pressed={picked === t.name} onClick={() => setPicked(t.name)}>
              <ToolRow tool={t} way={c} />
            </button>
          )}
        />
      </section>
      <aside className="card pad fill tool-detail">
        {pending && tool ? (
          <>
            <h2>The supplier changed this tool</h2>
            <p className="muted small">
              {isPublished(c)
                ? "It is on hold, so your gateway doesn't offer it."
                : 'Copilot already sees the new version, because nothing holds it back on this path.'}
            </p>
            <Compare title="Approved" tone="ok" tool={tool} other={pending} />
            <Compare title="Now" tone="warn" tool={pending} other={tool} />
            <span className="push" />
            {decide}
          </>
        ) : tool ? (
          <>
            <h2 className="clip">{toolTitle(tool)}</h2>
            <div className="row">
              <Pill tone={tool.access === 'read' ? '' : 'info'}>{ACCESS_LABEL[tool.access]}</Pill>
              {isExact(c) || tool.enabled ? (
                <Pill tone={tool.enabled ? 'ok' : ''}>{tool.enabled ? 'On' : 'Off'}</Pill>
              ) : (
                <Pill tone="warn">Not approved, still reachable</Pill>
              )}
              {tool.mark ? (
                <Pill tone={tool.mark === 'new' ? 'info' : 'stop'}>{tool.mark === 'new' ? 'New' : 'Refused'}</Pill>
              ) : null}
            </div>
            <p className="clip-6">{tool.description}</p>
            <Inputs tool={tool} />
            <span className="push" />
            {tool.mark === 'new' ? (
              decide
            ) : tool.mark === 'refused' ? (
              <p className="small muted">
                Somebody refused it. The history says who. To use it after all, switch it on under Edit, and have that
                approved.
              </p>
            ) : null}
          </>
        ) : (
          <Empty title="Choose a tool">See what it does and what it needs.</Empty>
        )}
      </aside>
    </div>
  );
}

function Inputs({ tool }: { tool: Tool }) {
  const inputs = inputsOf(tool);
  if (!inputs.length) return <p className="small muted">It needs no details.</p>;
  return (
    <dl className="facts">
      {inputs.slice(0, 7).map(([name, s]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className="clip" title={s.description}>
            {s.description || s.type || 'any'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What somebody typed, as the kind of value that the tool wants. */
function valueOf(name: string, text: string, { type }: Input): unknown {
  if (type === 'number' || type === 'integer') return Number(text);
  if (type === 'boolean') return text === 'true';
  if (type === 'string' || !/^[[{]/.test(text)) return type === 'array' ? text.split(/\s*,\s*/) : text;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${name} isn't complete. It starts like JSON, but it can't be read.`);
  }
}

/** The only values that an input takes, if there is a list of them. */
const choicesOf = (input: Input) => (input.type === 'boolean' ? ['true', 'false'] : (input.enum ?? []).map(String));

/** How many details of a tool fit above its answer. */
const FIELDS = 4;

/** Opens the steps that an administrator has to take. */
function WaitFor({ c }: { c: Connection }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <WaitLine connection={c} onOpen={() => setOpen(true)} />
      {open ? <ApproveDialog connection={c} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Cowork's own environment calls such a system, so the Studio can only test whether it gets there. */
function WayIn({ c }: { c: Connection }) {
  const { start, running } = useNetworkTest(c);
  const facts = useQuery(`facts-${c.id}`, () => api.facts(c.id)).data ?? null;
  return (
    <div className="split even">
      <section className="glass pad fill stack way-in">
        <h2>Does it get into your network?</h2>
        <p>
          Cowork's environment makes these calls, and the Studio can't make one for you. But Microsoft has a test that
          starts exactly where a call would. It shows which address the environment has in your network, and whether it
          reaches the system. No tool runs.
        </p>
        <div className="row">
          <Button busy={running} icon={<NetworkCheck20Regular />} onClick={start}>
            Test the way in
          </Button>
          {c.demo ? <Link to={`/systems/${c.demo}`}>Try its questions here</Link> : null}
        </div>
        <p className="small muted">
          {running
            ? 'Microsoft is testing it. After a quiet time this can take two minutes.'
            : 'To try a tool, ask Copilot under Show.'}
        </p>
        <span className="push" />
        <Flow connection={c} still={!running} />
      </section>
      <section className="card pad fill stop-panel">
        {c.networkTest ? (
          <Details title="The way into your network" points={['entry']} c={c} facts={facts} seen={null} />
        ) : (
          <Empty icon={<NetworkCheck20Regular />} title="Not tested yet">
            What the test finds appears here.
          </Empty>
        )}
      </section>
    </div>
  );
}

function Test({ c }: { c: Etag<Connection> }) {
  const { config } = useStudio();
  /** One of the demo systems, for which the Studio can use the person's own token. */
  const own = c.demo !== '' && c.signIn.scopes[0] === config.demos.scope;
  const [name, setName] = useState(callable(c.tools)[0]?.name ?? c.tools[0]?.name ?? '');
  const [values, setValues] = useState<Record<string, string>>({});
  const [from, setFrom] = useState(0);
  const [result, setResult] = useState<CallOutcome | null>(null);
  const tool = c.tools.find((t) => t.name === name);
  const through = isPublished(c);
  const allowed = tool ? tool.enabled && !tool.held : false;
  const changes = allowed && tool?.access !== 'read';
  const inputs = tool ? inputsOf(tool) : [];
  const more = inputs.length - from - FIELDS;
  const needed = tool ? neededBy(tool) : [];
  // A tool that only reads starts with the examples from its own description, so one press shows what it does.
  const given = (key: string, input: Input) => {
    if (values[key] !== undefined || tool?.access !== 'read' || !needed.includes(key)) return values[key] ?? '';
    const [only, ...others] = choicesOf(input);
    return only && !others.length ? only : exampleIn(input.description);
  };
  const missing = allowed
    ? inputs.filter(([key, input]) => needed.includes(key) && !given(key, input).trim()).map(([key]) => key)
    : [];
  const [confirming, setConfirming] = useState(false);
  const [reading, setReading] = useState(false);
  const [deep, setDeep] = useState(false);
  const facts = useQuery(deep ? `facts-${c.id}` : null, () => api.facts(c.id)).data ?? null;
  /** Where this person connects to a system, once, before Agent 365 calls it for them. */
  const [connect, setConnect] = useState('');
  const [run, busy] = useAction(async (confirmed: boolean) => {
    if (!tool) return;
    setConfirming(false);
    setResult(null);
    const args: Record<string, unknown> = {};
    for (const [key, input] of inputs) {
      const text = given(key, input).trim();
      if (text) args[key] = valueOf(key, text, input);
    }
    setConnect('');
    try {
      const token = own ? await tokenForSystem(config.demos.scope) : '';
      setResult(await api.call(c.id, tool.name, args, confirmed, token));
    } catch (error) {
      const link = error instanceof ApiError && error.code === 'connect_first' ? error.data.link : '';
      if (typeof link !== 'string' || !link) throw error;
      setConnect(link);
    }
    void api.connection(c.id).then((next) => setQuery(`connection-${c.id}`, next));
  });

  if (c.path === 'extended' && !isInAgent365(c)) return <WayIn c={c} />;
  if (awaitsAdmin(c))
    return (
      <Empty title="An administrator has to approve it first">
        <WaitFor c={c} />
      </Empty>
    );
  if (isMade(c) || (isReady(c) && !isInAgent365(c) && c.signIn.kind !== 'none' && !own)) {
    return (
      <Empty
        icon={<Flash20Regular />}
        title={`Test this one in ${onlyCowork(c) ? 'Cowork' : 'Copilot'}`}
        action={
          <div className="row">
            <Link to={`/plugins/new?connection=${c.id}`}>Put it in a plugin</Link>
            {c.demo ? <Link to={`/systems/${c.demo}`}>Try its questions here</Link> : null}
          </div>
        }
      >
        Each person signs in to this system themselves, so the Studio can't call it for you.
      </Empty>
    );
  }
  if (through && !c.deployed) {
    return (
      <Empty icon={<Flash20Regular />} title="Publish it first">
        Then you can call its tools here, as yourself.
      </Empty>
    );
  }
  const reached = result
    ? result.outcome === 'stopped'
      ? {
          node: result.code.startsWith('ToolEvaluation') ? 'purview' : isInAgent365(c) ? 'agent365' : 'gateway',
          stopped: true,
        }
      : { node: 'system', stopped: false }
    : null;
  return (
    <div className="split test">
      <section className="card pad fill test-form">
        <div className="row">
          <h2 className="grow">Call a tool as yourself</h2>
          {through || isInAgent365(c) ? (
            <span className="small muted">Goes through {azureGateway(c)?.name ?? 'the Agent 365 Gateway'}</span>
          ) : null}
        </div>
        <Field label="Tool">
          <select
            className="input"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setResult(null);
              setValues({});
              setFrom(0);
            }}
          >
            <optgroup label="Approved">
              {callable(c.tools).map((t) => (
                <option key={t.name} value={t.name}>
                  {toolTitle(t)}
                </option>
              ))}
            </optgroup>
            {through ? (
              <optgroup label="Not approved: your gateway should refuse these">
                {c.tools
                  .filter((t) => !t.enabled || t.held)
                  .map((t) => (
                    <option key={t.name} value={t.name}>
                      {toolTitle(t)}
                    </option>
                  ))}
              </optgroup>
            ) : null}
          </select>
        </Field>
        <div className="inputs">
          {inputs.slice(from, from + FIELDS).map(([key, input]) => {
            const choices = choicesOf(input);
            const field = {
              className: 'input',
              value: given(key, input),
              onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value })),
            };
            return (
              <Field
                key={key}
                label={key}
                hint={
                  <span className="clip" style={{ display: 'block' }} title={input.description}>
                    {needed.includes(key) ? '' : 'Optional. '}
                    {input.description}
                  </span>
                }
              >
                {choices.length ? (
                  <select {...field}>
                    <option value="" />
                    {choices.map((choice) => (
                      <option key={choice}>{choice}</option>
                    ))}
                  </select>
                ) : (
                  <input {...field} placeholder={exampleIn(input.description)} spellCheck={false} autoComplete="off" />
                )}
              </Field>
            );
          })}
        </div>
        <div className="row">
          <Button
            busy={busy}
            icon={<Flash20Regular />}
            disabled={!tool || missing.length > 0}
            onClick={() => (changes ? setConfirming(true) : void run(false))}
          >
            Run
          </Button>
          <span className="small muted grow">
            {missing.length
              ? `Fill in ${missing.join(' and ')} first.`
              : !allowed
                ? "This tool isn't approved. Run it to prove that it is refused."
                : changes
                  ? c.demo
                    ? 'This changes the demo, for everyone who uses it.'
                    : 'This can change real data.'
                  : 'Read-only.'}
          </span>
          {more > 0 || from ? (
            <Button kind="quiet" size="compact" onClick={() => setFrom(more > 0 ? from + FIELDS : 0)}>
              {more > 0 ? `${more} more to fill in` : 'Back to the first'}
            </Button>
          ) : null}
        </div>
        {result ? (
          <div className={`outcome ${result.outcome} rise`} role="status">
            <div className="row">
              <LevelIcon level={result.outcome === 'ok' ? 'ok' : result.outcome === 'stopped' ? 'warn' : 'stop'} />
              <b className="grow">{result.message}</b>
              <span className="small muted">{result.ms} ms</span>
              {c.demo && result.outcome === 'ok' ? (
                <Link className="small" to={`/systems/${c.demo}`}>
                  See its records
                </Link>
              ) : null}
              {result.sent ? (
                <Button kind="quiet" size="compact" onClick={() => setDeep(true)}>
                  Details
                </Button>
              ) : null}
              {result.text.length > 400 ? (
                <Button kind="quiet" size="compact" onClick={() => setReading(true)}>
                  See all of it
                </Button>
              ) : null}
            </div>
            {result.text ? <pre className="answer">{result.text}</pre> : null}
          </div>
        ) : connect ? (
          <div className="outcome stopped rise" role="status">
            <div className="row">
              <LevelIcon level="warn" />
              <b className="grow">You aren't connected to this system yet.</b>
              <a className="btn compact" href={connect} target="_blank" rel="noreferrer">
                Connect once <Open16Regular />
              </a>
            </div>
            <p className="small muted">
              Every person does this for themselves, in Power Platform. Then come back and run it again.
            </p>
          </div>
        ) : (
          <div className="outcome waiting">
            <p className="muted">
              {busy
                ? 'Calling the tool…'
                : 'The answer appears here and is never stored. Only the outcome is kept, as evidence.'}
            </p>
          </div>
        )}
      </section>
      <aside className="glass pad fill test-result">
        <Flow connection={c} direction="down" still={!busy} reached={reached} />
      </aside>
      {reading && result ? (
        <Dialog wide title={`Answer from ${tool ? toolTitle(tool) : 'the tool'}`} onClose={() => setReading(false)}>
          <pre className="code">{result.text}</pre>
        </Dialog>
      ) : null}
      {deep && result?.sent ? (
        <Dialog wide title="What was sent, and what came back" onClose={() => setDeep(false)}>
          <div className="both-ways">
            {(['in', 'out'] as const).map((point) => (
              <Details
                key={point}
                title={point === 'in' ? 'Sent' : 'Returned'}
                points={[point]}
                c={c}
                facts={facts}
                seen={result.route}
                own={{ ...result, tool: name }}
              />
            ))}
          </div>
        </Dialog>
      ) : null}
      {confirming ? (
        <Dialog
          title={c.demo ? 'This changes the demo' : 'This can change real data'}
          onClose={() => setConfirming(false)}
          foot={
            <span className="end">
              <Button kind="quiet" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button onClick={() => void run(true)}>Run it</Button>
            </span>
          }
        >
          <p>
            {tool ? toolTitle(tool) : 'It'} runs as you, in {c.displayName}.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

function History({ c }: { c: Connection }) {
  const { data } = useQuery(`history-${c.id}`, () => api.history(c.id));
  const published = c.gateway !== null && isPublished(c);
  const plan = useQuery(published ? `plan-${c.id}` : null, () => api.plan(c.id));
  const [showing, setShowing] = useState(false);
  return (
    <div className="split">
      <section className="card pad fill" style={{ display: 'grid' }}>
        {data ? (
          <Paged
            label="History"
            items={data}
            height={50}
            gap={2}
            keyOf={(e) => e.id}
            empty={<Empty icon={<History20Regular />} title="Nothing yet" />}
            render={(e) => (
              <div className="row plain-row">
                <span className="dotline" />
                <span className="grow">
                  <b>{e.action}</b> <span className="muted">by {e.who.name}</span>
                  {e.detail ? (
                    <span className="small muted clip" style={{ display: 'block' }} title={e.detail}>
                      {e.detail}
                    </span>
                  ) : null}
                </span>
                <small className="muted">{time(e.at)}</small>
              </div>
            )}
          />
        ) : (
          <Loading />
        )}
      </section>
      <aside className="card pad fill stack">
        <span className="tile s gateway">
          <Shield20Regular />
        </span>
        <h2>For your security team</h2>
        <p className="muted">
          The risk pack is one page with the route, the identity, the tools, the controls, the Purview coverage and what
          is still unknown.
        </p>
        <Button icon={<DocumentArrowDown20Regular />} onClick={() => void openFile(`/connections/${c.id}/riskpack`)}>
          Open the risk pack
        </Button>
        {published ? (
          <Button kind="ghost" onClick={() => setShowing(true)}>
            See what is created in Azure
          </Button>
        ) : null}
      </aside>
      {showing ? (
        <Dialog wide title="What publishing creates in Azure" onClose={() => setShowing(false)}>
          <pre className="code">
            {plan.data
              ? plan.data.resources
                  .map((r) => `// ${r.title}  ${r.path}\n${JSON.stringify(r.body, null, 2)}`)
                  .join('\n\n')
              : (plan.error?.message ?? 'Loading…')}
          </pre>
        </Dialog>
      ) : null}
    </div>
  );
}
