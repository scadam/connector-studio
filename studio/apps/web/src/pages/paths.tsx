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
  isManaged,
  isOwnGateway,
  numberOf,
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

type OwnPath = 'gateway' | 'registered';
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
/** What to say where nobody has to choose a gateway. */
const BETWEEN: Partial<Record<PathId, string>> = {
  direct: 'No gateway',
  managed: 'Agent 365',
  extended: 'In your network',
};

/** What each path lets an organization do, and the customer's own gateways next to it. */
export function Paths() {
  const [params, setParams] = useSearchParams();
  const gateways = params.get('view') === 'gateways';
  return (
    <div className="screen explained">
      <header className="head">
        <h1>What each path lets you do</h1>
        <Tabs
          label="View"
          value={gateways ? 'gateways' : 'compare'}
          onChange={(v) => setParams(v === 'gateways' ? { view: v } : {}, { replace: true })}
          options={[
            { id: 'compare', label: 'Compare' },
            { id: 'gateways', label: 'Your gateways' },
          ]}
        />
        {gateways ? (
          <p className="purpose muted">
            A gateway is your own checkpoint. Every call to a system behind it stops here first, and only approved tools
            get through.
          </p>
        ) : (
          <div className="purpose muted row purpose-key">
            <span className="grow">Choose any answer to see what it means, where it ends, and who says so.</span>
            <MarkKey />
          </div>
        )}
      </header>
      {gateways ? <YourGateways /> : <ControlTable />}
    </div>
  );
}

/** Fifteen questions, five paths, and the answer that somebody chose. The address keeps the choice, so it can be shared. */
function ControlTable() {
  const [params, setParams] = useSearchParams();
  const table = useRef<HTMLElement>(null);
  const kindOn = (path: OwnPath, first: GatewayKind) => KINDS[path].find((k) => k === params.get(path)) ?? first;
  // Another vendor's gateway next to an Azure one shows best what the choice of gateway changes.
  const second = kindOn('gateway', 'other');
  const third = kindOn('registered', 'ai-gateway');
  const kindOf = (path: PathId) => (path === 'gateway' ? second : path === 'registered' ? third : undefined);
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
      gateway: controlsOn('gateway', second),
      registered: controlsOn('registered', third),
      managed: controlsOn('managed'),
      extended: controlsOn('extended'),
    }),
    [second, third],
  );
  const groups = byProduct
    ? (Object.keys(OWNERS) as Owner[]).map((id) => ({
        id,
        title: OWNERS[id],
        rows: CONTROLS.filter((c) => c.owner === id),
      }))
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
              {path === 'gateway' || path === 'registered' ? (
                <KindPicker path={path} value={kindOf(path)!} onChange={(k) => set({ [path]: k, on: path })} />
              ) : (
                <small className="muted clip">{BETWEEN[path]}</small>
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
          <Answer id={ask} path={on} kind={kindOf(on)} answer={answers[on][ask]} onBack={back} />
        ) : on ? (
          <About path={on} kind={kindOf(on)} onKind={(k) => set({ [on]: k })} onBack={back} />
        ) : (
          <InShort />
        )}
      </aside>
    </div>
  );
}

const KindPicker = ({
  path,
  value,
  onChange,
}: {
  path: OwnPath;
  value: GatewayKind;
  onChange: (k: GatewayKind) => void;
}) => (
  <select
    className="kind-picker"
    aria-label={`Gateway on path ${numberOf(path)}`}
    title={`Which gateway? ${KIND_LABEL[value]}`}
    value={value}
    onChange={(e) => onChange(e.target.value as GatewayKind)}
  >
    {KINDS[path].map((k) => (
      <option key={k} value={k}>
        {KIND_LABEL[k]}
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
  kind,
  answer,
  onBack,
}: {
  id: ControlId;
  path: PathId;
  kind: GatewayKind | undefined;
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
          {kind ? `: ${KIND_LABEL[kind]}` : ''}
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
  kind,
  onKind,
  onBack,
}: {
  path: PathId;
  kind: GatewayKind | undefined;
  onKind: (k: GatewayKind) => void;
  onBack: () => void;
}) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const facts = PATH_FACTS[path];
  const all = useQuery('overview', api.overview).data?.connections ?? [];
  const { shows } = useWorkspace();
  const mine = all.filter((c) => c.path === path && c.state !== 'retired' && shows(c)).length;
  return (
    <>
      <div className="row">
        <Pill>Path {numberOf(path)}</Pill>
        <StatusPill status={facts.status} />
        <Back onBack={onBack} />
      </div>
      <h2>{facts.title}</h2>
      <PathPicture path={path} inside={isOwnGateway(path)} />
      <p>{facts.line}</p>
      <dl className="control-proof small">
        {path === 'gateway' || path === 'registered' ? (
          <div className="narrow-only">
            <dt>Gateway</dt>
            <dd>
              <KindPicker path={path} value={kind ?? 'ai-gateway'} onChange={onKind} />
            </dd>
          </div>
        ) : null}
        <div>
          <dt>You set up</dt>
          <dd>{path === 'registered' && kind ? GATEWAY_FACTS[kind].how : facts.takes}</dd>
        </div>
        <div className="roomy-only">
          <dt>Good for</dt>
          <dd>{facts.bestFor}</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd>{kind === 'ai-gateway' ? AI_GATEWAY_COST.short : facts.cost}</dd>
        </div>
      </dl>
      {facts.warning ? <p className="small against">{facts.warning}</p> : null}
      {isManaged(path) ? (
        <p className="small muted">WIQD can also connect it right away. Most answers aren't proven for that.</p>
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
