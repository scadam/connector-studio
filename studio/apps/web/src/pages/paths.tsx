import { Add20Regular, ArrowLeft20Regular, Open16Regular } from '@fluentui/react-icons';
import {
  AI_GATEWAY_COST,
  type Control,
  type ControlId,
  CONTROLS,
  controlsOn,
  FACTS_CHECKED,
  GATEWAY_FACTS,
  GATEWAY_KINDS,
  type GatewayKind,
  type Goal,
  GOALS,
  IN_SHORT,
  isOwnGateway,
  type Method,
  METHOD_FACTS,
  methodOf,
  METHODS_ON,
  numberOf,
  OPTIONS,
  type Owner,
  OWNERS,
  PATH_FACTS,
  type PathId,
  PATHS,
  type Source,
} from '@studio/core';
import { type KeyboardEvent, useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Mark, MarkKey } from '../components/controls.tsx';
import { PathPicture } from '../components/paths.tsx';
import { Button, PathTile, Pill, StatusPill, Tabs } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { count, day } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { YourGateways } from './gateways.tsx';
import { EveryOption } from './options.tsx';
import { Wishes } from './wishes.tsx';

type OwnPath = 'gateway' | 'registered';
type MicrosoftPath = 'managed' | 'extended';
/** What stands behind a path's column: a kind of gateway, or a way to Microsoft. */
type Pick = GatewayKind | Method;
const isMicrosoft = (path: PathId): path is MicrosoftPath => path === 'managed' || path === 'extended';
const KIND_LABEL: Record<GatewayKind, string> = {
  'ai-gateway': 'Azure AI Gateway',
  'api-management': 'Azure API Management',
  other: 'AWS, Apigee, Kong or another',
  litellm: 'LiteLLM',
  databricks: 'Databricks',
};
/** What a gateway may be on each of the two paths. Agent 365 doesn't take every kind. */
const KINDS: Record<OwnPath, GatewayKind[]> = {
  gateway: [...GATEWAY_KINDS],
  registered: GATEWAY_KINDS.filter((k) => GATEWAY_FACTS[k].registers),
};
/** What somebody can choose above each column. Nothing stands in between on the first path. */
const PICKS: Record<PathId, { id: Pick; label: string }[]> = {
  direct: [],
  gateway: KINDS.gateway.map((id) => ({ id, label: KIND_LABEL[id] })),
  registered: KINDS.registered.map((id) => ({ id, label: KIND_LABEL[id] })),
  managed: METHODS_ON.managed.map((id) => ({ id, label: METHOD_FACTS[id].title })),
  extended: METHODS_ON.extended.map((id) => ({ id, label: METHOD_FACTS[id].title })),
};
/** What each column starts with. Another vendor's gateway next to an Azure one shows best what that choice changes. */
const FIRST: Record<PathId, Pick | undefined> = {
  direct: undefined,
  gateway: 'other',
  registered: 'ai-gateway',
  managed: 'registered',
  extended: 'registered',
};
const labelOf = (path: PathId, pick: Pick | undefined) => PICKS[path].find((p) => p.id === pick)?.label ?? '';

/** What each path lets an organization do, and the customer's own gateways next to it. */
export function Paths() {
  const [params, setParams] = useSearchParams();
  const view =
    (['compare', 'options', 'gateways'] as const).find((v) => v === params.get('view')) ??
    // A link to one answer leads to the table, as it always did.
    (['on', 'ask', 'by'].some((key) => params.has(key)) ? 'compare' : 'wishes');
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Choose</h1>
        <Tabs
          label="View"
          value={view}
          onChange={(v) => setParams(v === 'wishes' ? {} : { view: v }, { replace: true })}
          options={[
            { id: 'wishes', label: 'What fits you?' },
            { id: 'compare', label: 'Compare the paths' },
            { id: 'options', label: 'Every option' },
            { id: 'gateways', label: 'Your gateways' },
          ]}
        />
        {view === 'wishes' ? (
          <p className="purpose muted">
            Say what matters to you, or to the people in the room. The way that fits best comes first.
          </p>
        ) : view === 'gateways' ? (
          <p className="purpose muted">
            A gateway is your own checkpoint. Every call to a system behind it stops here first, and only approved tools
            get through.
          </p>
        ) : view === 'options' ? (
          <p className="purpose muted">
            Five paths make {OPTIONS.length} options. Each one differs in what you can see, decide and check.
          </p>
        ) : (
          <div className="purpose muted row purpose-key">
            <span className="grow">Choose any answer to see what it means, where it ends, and who says so.</span>
            <MarkKey />
          </div>
        )}
      </header>
      {view === 'wishes' ? (
        <Wishes />
      ) : view === 'gateways' ? (
        <YourGateways />
      ) : view === 'options' ? (
        <EveryOption />
      ) : (
        <ControlTable />
      )}
    </div>
  );
}

/** Fifteen questions, five paths, and the answer that somebody chose. The address keeps the choice, so it can be shared. */
function ControlTable() {
  const [params, setParams] = useSearchParams();
  const table = useRef<HTMLElement>(null);
  const pickOn = (path: PathId) => PICKS[path].find((p) => p.id === params.get(path))?.id ?? FIRST[path];
  const [second, third, fourth, fifth] = (['gateway', 'registered', 'managed', 'extended'] as const).map(pickOn);
  const byProduct = params.get('by') === 'product';
  const on = PATHS.find((p) => p === params.get('on')) ?? null;
  const ask = CONTROLS.find((c) => c.id === params.get('ask'))?.id ?? null;
  const set = (change: Record<string, string | null>) =>
    setParams(
      (now) => {
        for (const [key, value] of Object.entries(change)) {
          if (value) now.set(key, value);
          else now.delete(key);
        }
        return now;
      },
      { replace: true },
    );
  const back = () => set({ on: null, ask: null });

  const answers = useMemo(
    () => ({
      direct: controlsOn('direct'),
      gateway: controlsOn('gateway', second as GatewayKind),
      registered: controlsOn('registered', third as GatewayKind),
      managed: controlsOn('managed', undefined, fourth as Method),
      extended: controlsOn('extended', undefined, fifth as Method),
    }),
    [second, third, fourth, fifth],
  );
  const groups = byProduct
    ? (Object.keys(OWNERS) as Owner[])
        .map((id) => ({ id, title: OWNERS[id], rows: CONTROLS.filter((c) => c.owner === id) }))
        // What Copilot does by itself is the same on every path.
        .filter((g) => g.rows.length)
    : (Object.keys(GOALS) as Goal[]).map((id) => ({
        id,
        title: GOALS[id].title,
        rows: CONTROLS.filter((c) => c.goal === id),
      }));

  /** The arrow keys walk through the table, and the focus follows once the new answer is on screen. */
  const walked = useRef(false);
  useEffect(() => {
    if (walked.current) table.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    walked.current = false;
  }, [on, ask]);
  const walk = (e: KeyboardEvent) => {
    const step = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[e.key];
    if (!step || !(e.target as HTMLElement).matches('button[aria-pressed]')) return;
    e.preventDefault();
    const order = groups.flatMap((g) => g.rows.map((r) => r.id));
    const row = Math.min(order.length - 1, (ask ? order.indexOf(ask) : -1) + step[0]!);
    const column = Math.min(PATHS.length - 1, Math.max(0, (on ? PATHS.indexOf(on) : 0) + step[1]!));
    walked.current = true;
    set({ on: PATHS[column]!, ask: order[row] ?? null });
  };

  return (
    <div className="controls-view">
      <section
        ref={table}
        className="card control-table fill"
        role="table"
        aria-label="What each path lets you do"
        onKeyDown={walk}
      >
        <div role="row" className="control-row control-head">
          <div role="columnheader" className="control-by">
            <Tabs
              pick
              label="Order of the questions"
              value={byProduct ? 'product' : 'goal'}
              onChange={(v) => set({ by: v === 'product' ? v : null })}
              options={[
                { id: 'goal', label: 'By goal' },
                { id: 'product', label: 'By product' },
              ]}
            />
          </div>
          {PATHS.map((path) => (
            <div key={path} role="columnheader" className={`control-path ${path} ${on === path ? 'on' : ''}`}>
              <button
                type="button"
                aria-pressed={on === path && !ask}
                tabIndex={on === path ? (ask ? -1 : 0) : on === null && path === 'direct' ? 0 : -1}
                title={PATH_FACTS[path].line}
                onClick={() => set({ on: path, ask: null })}
              >
                <PathTile path={path} size="s" />
                <b>{PATH_FACTS[path].short}</b>
              </button>
              {PICKS[path].length ? (
                <Picker path={path} value={pickOn(path)!} onChange={(k) => set({ [path]: k, on: path })} />
              ) : (
                <small className="muted clip">No gateway</small>
              )}
            </div>
          ))}
        </div>
        <div className="control-groups" style={{ gridTemplateRows: groups.map((g) => `${g.rows.length}fr`).join(' ') }}>
          {groups.map((g) => (
            <div key={g.id} role="rowgroup" aria-label={g.title} className="control-group">
              {/* A group of rows may hold nothing but rows, so its title is for the eye only. */}
              <b aria-hidden="true" className="group-title" style={{ gridRow: `1 / span ${g.rows.length}` }}>
                {g.title}
              </b>
              {g.rows.map((r) => (
                <div key={r.id} role="row" className={`control-row ${ask === r.id ? 'on' : ''}`}>
                  <span role="rowheader" className="control-ask">
                    <span className="clip" title={r.title}>
                      {r.title}
                    </span>
                    {byProduct ? (
                      <small className="muted">{GOALS[r.goal].title}</small>
                    ) : (
                      <small className={`owner ${r.owner}`}>{OWNERS[r.owner]}</small>
                    )}
                  </span>
                  {PATHS.map((path) => {
                    const answer = answers[path][r.id];
                    const picked = on === path && ask === r.id;
                    return (
                      <span key={path} role="cell" className={`control-cell ${path} ${on === path ? 'on' : ''}`}>
                        <button
                          type="button"
                          className={answer.has}
                          aria-pressed={picked}
                          tabIndex={picked ? 0 : -1}
                          title={answer.note}
                          onClick={() => set({ on: path, ask: r.id })}
                        >
                          <Mark control={answer} />
                          <span className="clip">{answer.text}</span>
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
        <div role="row" className="control-row control-total">
          <span role="rowheader">Answered with a full yes</span>
          {PATHS.map((path) => (
            <span key={path} role="cell" className={`control-cell ${path} ${on === path ? 'on' : ''}`}>
              <b>{CONTROLS.filter(({ id }) => answers[path][id].has === 'yes').length}</b>
              <small className="muted">of {CONTROLS.length}</small>
            </span>
          ))}
        </div>
      </section>
      <aside className="card pad fill control-side" aria-live="polite">
        {on && ask ? (
          <Answer id={ask} path={on} pick={pickOn(on)} answer={answers[on][ask]} onBack={back} />
        ) : on ? (
          <About path={on} pick={pickOn(on)} onPick={(k) => set({ [on]: k })} onBack={back} />
        ) : (
          <InShort />
        )}
      </aside>
    </div>
  );
}

const Picker = ({ path, value, onChange }: { path: PathId; value: Pick; onChange: (k: Pick) => void }) => (
  <select
    className="kind-picker"
    aria-label={`${isMicrosoft(path) ? 'Way there' : 'Gateway'} on path ${numberOf(path)}`}
    title={`${isMicrosoft(path) ? 'How does the system get there?' : 'Which gateway?'} ${labelOf(path, value)}`}
    value={value}
    onChange={(e) => onChange(e.target.value as Pick)}
  >
    {PICKS[path].map(({ id, label }) => (
      <option key={id} value={id}>
        {label}
      </option>
    ))}
  </select>
);

/** The whole table in a few sentences, until somebody chooses an answer. */
const InShort = () => (
  <>
    <h2>In short</h2>
    <ul className="in-short">
      {IN_SHORT.map(({ owner, text }) => (
        <li key={text}>
          <small className={`owner ${owner}`}>{OWNERS[owner]}</small> {text}
        </li>
      ))}
    </ul>
    <p className="small muted push-down">
      Compared with the makers' own pages on {day(FACTS_CHECKED)}. What says “seen” also worked in a real tenant.
    </p>
  </>
);

const Back = ({ onBack }: { onBack: () => void }) => (
  <Button kind="quiet" size="compact" className="push-right" icon={<ArrowLeft20Regular />} onClick={onBack}>
    In short
  </Button>
);

/** One answer: what it means, where it ends, where it was seen to work, and who says so. */
function Answer({
  id,
  path,
  pick,
  answer,
  onBack,
}: {
  id: ControlId;
  path: PathId;
  pick: Pick | undefined;
  answer: Control;
  onBack: () => void;
}) {
  const { title, owner } = CONTROLS.find((c) => c.id === id)!;
  return (
    <>
      <div className="row">
        <small className={`owner ${owner}`}>{OWNERS[owner]}</small>
        <Back onBack={onBack} />
      </div>
      <div>
        <h2>{title}</h2>
        <p className="small muted">
          {numberOf(path)}. {PATH_FACTS[path].title}
          {pick ? `: ${labelOf(path, pick)}` : ''}
        </p>
      </div>
      <p className="control-answer">
        <Mark control={answer} />
        <b>{answer.text}</b>
        {answer.status ? <StatusPill status={answer.status} /> : null}
      </p>
      <p>{answer.note}</p>
      <dl className="control-proof small">
        {answer.seen ? (
          <div>
            <dt>Seen</dt>
            <dd>{answer.seen}</dd>
          </div>
        ) : null}
        {answer.source ? (
          <div>
            <dt>Source</dt>
            <dd>
              <SourceLink of={answer.source} />
            </dd>
          </div>
        ) : null}
      </dl>
    </>
  );
}

const SourceLink = ({ of }: { of: Source }) => (
  <>
    <a href={of.url} target="_blank" rel="noreferrer">
      {of.label} <Open16Regular />
    </a>
    <span className="muted"> {day(of.updated)}</span>
  </>
);

/** A path as a whole: how it runs, what somebody sets up, and what it costs. */
function About({
  path,
  pick,
  onPick,
  onBack,
}: {
  path: PathId;
  pick: Pick | undefined;
  onPick: (k: Pick) => void;
  onBack: () => void;
}) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const facts = PATH_FACTS[path];
  const method = isMicrosoft(path) && pick ? METHOD_FACTS[pick as Method] : null;
  const kind = isOwnGateway(path) ? (pick as GatewayKind) : undefined;
  const all = useQuery('overview', api.overview).data?.connections ?? [];
  const { shows } = useWorkspace();
  const mine = all.filter(
    (c) => c.path === path && c.state !== 'retired' && shows(c) && (!method || methodOf(c) === pick),
  ).length;
  const status = method && path === 'managed' ? method.status : facts.status;
  const warning = method && path === 'managed' ? method.warning : facts.warning;
  return (
    <>
      <div className="row">
        <Pill>Path {numberOf(path)}</Pill>
        <StatusPill status={status} />
        <Back onBack={onBack} />
      </div>
      <div>
        <h2>{facts.title}</h2>
        {method ? <p className="small muted">{method.title}</p> : null}
      </div>
      <PathPicture path={path} inside={isOwnGateway(path)} />
      <p>{method && path === 'managed' ? method.line : facts.line}</p>
      <dl className="control-proof small">
        {pick ? (
          <div className="narrow-only">
            <dt>{method ? 'Way there' : 'Gateway'}</dt>
            <dd>
              <Picker path={path} value={pick} onChange={onPick} />
            </dd>
          </div>
        ) : null}
        <div>
          <dt>You set up</dt>
          <dd>
            {path === 'registered' && kind
              ? GATEWAY_FACTS[kind].how
              : method && path === 'managed'
                ? method.takes
                : facts.takes}
          </dd>
        </div>
        <div className="roomy-only">
          <dt>Good for</dt>
          <dd>{method && path === 'managed' ? method.bestFor : facts.bestFor}</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd>{kind === 'ai-gateway' ? AI_GATEWAY_COST.short : facts.cost}</dd>
        </div>
      </dl>
      {warning ? <p className="small against">{warning}</p> : null}
      {method ? (
        <p className="small">
          <a href={method.source.url} target="_blank" rel="noreferrer">
            {method.source.label} <Open16Regular />
          </a>
        </p>
      ) : null}
      <div className="foot push-down">
        {mine ? (
          <Link className="small" to={`/connections?path=${path}`}>
            {count(mine, 'connection')} of yours
          </Link>
        ) : (
          <span className="small muted">None of yours yet</span>
        )}
        {me.rights.includes('build') ? (
          <span className="end">
            <Button size="compact" icon={<Add20Regular />} onClick={() => void navigate('/connect')}>
              Connect
            </Button>
          </span>
        ) : null}
      </div>
    </>
  );
}
