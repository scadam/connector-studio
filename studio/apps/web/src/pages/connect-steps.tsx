import {
  AppsListDetail20Regular,
  ArrowRight20Regular,
  ArrowUpload20Regular,
  CheckmarkCircle20Filled,
  Dismiss20Regular,
  ErrorCircle20Filled,
  Eye20Regular,
  Key20Regular,
  LockClosed24Regular,
  Open16Regular,
  People24Regular,
  Person24Regular,
} from '@fluentui/react-icons';
import {
  type Access,
  ACCESS_LABEL,
  asksOf,
  atSupplier,
  canVisit,
  type Check,
  CLASS_LABEL,
  type Connection,
  type ConnectionInput,
  type DataClass,
  GATEWAY_FACTS,
  gatewayKind,
  identityOf,
  isAgent365,
  isApi,
  isBuilt,
  isExampleOf,
  isInAgent365,
  isManaged,
  isOwnGateway,
  isPublished,
  isSimple,
  listOf,
  maySay,
  type Method,
  METHOD_FACTS,
  methodOf,
  METHODS_ON,
  needsView,
  OPTIONS,
  passesViews,
  PATH_FACTS,
  type PathAdvice,
  type PathId,
  PATHS,
  type Piece,
  PLAIN_KEY,
  PRODUCT_LABEL,
  PRODUCTS,
  type Protection,
  refusedElsewhere,
  registersApps,
  RETURN_ADDRESS,
  RETURN_PAGE,
  type Rules,
  type SecretHeader,
  SIGN_IN_WAYS,
  type SignInKind,
  statedAccess,
  suitTools,
  type SystemEntry,
  systemScope,
  type Tool,
  toolTitle,
} from '@studio/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AreaIcon } from '../components/area.tsx';
import { Apart } from '../components/apart.tsx';
import { CopyButton } from '../components/proof.tsx';
import { PathPicture } from '../components/paths.tsx';
import {
  Button,
  Dialog,
  Empty,
  Field,
  LevelIcon,
  Note,
  Paged,
  PathTile,
  Pill,
  StatusPill,
  Switch,
  Tabs,
  useSpare,
} from '../components/ui.tsx';
import { api, type DirectoryItem, type Etag, type Gateway } from '../lib/api.ts';
import { tokenForSystem } from '../lib/auth.ts';
import { askForConsent } from '../lib/consent.ts';
import { count, gatewayLabel, region } from '../lib/format.ts';
import { useAction, useQuery } from '../lib/query.ts';
import { MODULE_GUIDE, SETUP_GUIDE, useStudio } from '../lib/studio.ts';
import { PieceAccounts, ServerParts } from './connect-server.tsx';
import { atAgent365, type Change, type Draft, type Finding } from './connect.tsx';
import { ImportDialog } from './import.tsx';

export interface StepProps {
  draft: Draft;
  change: Change;
  rules: Rules;
  advice: PathAdvice[];
  checks: Check[];
  finding: Finding;
  saved: Etag<{ id: string }> | null;
  /** Every other connection there is. */
  others: Connection[];
  /** What the list of systems knows about it, if somebody picked it there. */
  entry: SystemEntry | null;
  /** Opens the supplier's own page to sign in once, and reads the tools afterwards. */
  onVisit: (secret?: string) => void;
  /** Stops waiting for somebody who is on that page. */
  onStay: () => void;
}

/** The same names as in the Guide, which explains each of them. */
const SIGN_IN_LABEL = {
  ...Object.fromEntries(SIGN_IN_WAYS.map((w) => [w.id, w.name])),
  unknown: 'Not known yet',
} as Record<SignInKind, string>;

// 1. System

export function SystemStep({
  draft,
  change,
  finding,
  others,
  entry,
  fixing,
  closed,
  first,
  onCheck,
  onApi,
  onOurs,
  onPrepare,
  onVisit,
  onStay,
}: StepProps & {
  /** The check that brought somebody back here. */
  fixing: string;
  /** Whether Agent 365 still has to get the server ready. */
  closed: boolean;
  /** The connector that somebody picked before they came here. */
  first: Piece | null;
  onPrepare: () => void;
  onCheck: (token?: string) => Promise<void>;
  onApi: (input: { url?: string; content?: string }) => Promise<void>;
  /** Reads the Studio's own description of an API from the list. */
  onOurs: () => Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const { config } = useStudio();
  const { system, signIn, business } = draft;
  const rest = system.kind === 'openapi';
  const parts = system.source === 'connectors';
  const picked = entry && system.entry === entry.id ? entry : null;
  const supplied = picked && isApi(picked) ? picked.spec : '';
  const [address, setAddress] = useState(rest ? supplied || system.specUrl : system.url);
  useEffect(() => {
    if (!rest) setAddress(system.url);
  }, [system.url, rest]);
  /** Whether somebody wants to use another description of the API than the Studio's, and has read one. */
  const [other, setOther] = useState<'' | 'wanted' | 'read'>('');
  const busy = finding.state === 'checking';

  return (
    <div className="step-grid system-step">
      <div className="row wrap">
        <h2 className="grow">Which system?</h2>
        <Tabs
          pick
          label="Kind of system"
          value={parts ? 'connectors' : system.kind}
          onChange={(kind) => {
            setAddress('');
            if (kind === 'connectors') return change(atAgent365(config.agentEnvironmentId));
            change((d) => ({
              system: { ...d.system, kind, url: '', specUrl: '', entry: '', source: 'url', builtFrom: [] },
              tools: [],
              ...(parts ? { signIn: { ...d.signIn, kind: 'unknown' as const, scopes: [], evidence: [] } } : {}),
            }));
          }}
          options={[
            { id: 'mcp' as const, label: 'MCP server' },
            { id: 'openapi' as const, label: 'REST API' },
            { id: 'connectors' as const, label: 'Connectors' },
          ]}
        />
      </div>
      {parts ? (
        <ServerParts draft={draft} change={change} others={others} first={first} />
      ) : picked && !other ? (
        <Picked
          entry={picked}
          url={system.url}
          {...(rest ? { onOther: () => setOther('wanted') } : isStuck(finding) ? { onAgain: onCheck } : {})}
        />
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (other) setOther('read');
            void (rest ? onApi({ url: address.trim() }) : onCheck());
          }}
        >
          <input
            className="input grow tall"
            aria-label={rest ? 'Address of the OpenAPI file' : 'Address of the MCP server'}
            placeholder={rest ? 'https://…/openapi.json' : 'https://…/mcp'}
            value={address}
            spellCheck={false}
            onChange={(e) => {
              setAddress(e.target.value);
              if (!rest) change((d) => ({ system: { ...d.system, url: e.target.value.trim() } }));
            }}
          />
          <Button type="submit" size="big" busy={busy} disabled={!URL.canParse(address.trim())}>
            {rest ? 'Read it' : 'Check'}
          </Button>
          {rest ? (
            <>
              <Button kind="ghost" size="big" icon={<ArrowUpload20Regular />} onClick={() => file.current?.click()}>
                Upload
              </Button>
              <input
                ref={file}
                type="file"
                hidden
                accept=".json,.yaml,.yml"
                onChange={(e) => {
                  if (other) setOther('read');
                  void e.target.files?.[0]?.text().then((content) => onApi({ content }));
                }}
              />
            </>
          ) : null}
          {picked ? (
            <Button
              kind="quiet"
              size="big"
              onClick={() => {
                setOther('');
                if (other === 'read') void onOurs();
              }}
            >
              Back
            </Button>
          ) : null}
        </form>
      )}

      {parts ? (
        <ServerState finding={finding} draft={draft} closed={closed} onPrepare={onPrepare} />
      ) : picked && other === 'wanted' ? (
        <div className="finding quiet">
          <p className="muted">
            {supplied
              ? `${picked.vendor} publishes this description of the whole API. It can hold hundreds of tools, so switch on only what people need.`
              : `We found no description from ${picked.vendor} that fits here. Whoever runs ${picked.name} for you may have an OpenAPI file.`}
          </p>
        </div>
      ) : (
        <Findings
          finding={finding}
          draft={draft}
          change={change}
          onCheck={onCheck}
          onVisit={onVisit}
          onStay={onStay}
          twin={others.find((c) => c.state !== 'retired' && plain(c.system.url) === plain(system.url))}
        />
      )}

      <div className="two">
        <Field label="Name">
          <input
            className="input"
            maxLength={60}
            value={draft.displayName}
            placeholder={parts ? 'What the server is for' : 'What people call it'}
            onChange={(e) => change({ displayName: e.target.value })}
          />
        </Field>
        {rest && !parts ? (
          <Field label="Where the API runs">
            <input
              className="input"
              value={system.url}
              placeholder="https://api.contoso.com"
              onChange={(e) => change((d) => ({ system: { ...d.system, url: e.target.value.trim() } }))}
            />
          </Field>
        ) : (
          <Field label="Supplier">
            <input
              className="input"
              maxLength={120}
              value={system.publisher}
              placeholder={parts ? 'Who made it' : 'Who runs it'}
              onChange={(e) => change((d) => ({ system: { ...d.system, publisher: e.target.value } }))}
            />
          </Field>
        )}
      </div>
      <div className="two">
        <Field label="What it holds" hint="Copilot reads this to decide when to use it.">
          <input
            className="input"
            maxLength={1000}
            autoFocus={fixing === 'description'}
            value={draft.description}
            placeholder="For example: open IT cases and their history"
            onChange={(e) => change({ description: e.target.value })}
          />
        </Field>
        <Field label="Why people need it" hint="The approver reads this first.">
          <input
            className="input"
            maxLength={1000}
            autoFocus={fixing === 'purpose'}
            value={business.purpose}
            placeholder="For example: raise a case without leaving Copilot"
            onChange={(e) => change((d) => ({ business: { ...d.business, purpose: e.target.value } }))}
          />
        </Field>
      </div>
      <div className="row wrap">
        <span className="legend">Most sensitive data it returns</span>
        <Tabs
          pick
          label="Most sensitive data it returns"
          value={business.dataClass}
          onChange={(dataClass) => change((d) => ({ business: { ...d.business, dataClass } }))}
          options={(Object.keys(CLASS_LABEL) as DataClass[]).map((id) => ({ id, label: CLASS_LABEL[id] }))}
        />
        {business.dataClass ? null : <span className="small muted">Choose one</span>}
      </div>
      <span className="sr" aria-live="polite">
        {finding.message} {signIn.evidence.at(-1)}
      </span>
    </div>
  );
}

/** Where a server in Agent 365 stands: still to be chosen, to be built, on its way, or ready. */
function ServerState({
  finding: { state, message },
  draft,
  closed,
  onPrepare,
}: {
  finding: Finding;
  draft: Draft;
  closed: boolean;
  onPrepare: () => void;
}) {
  const { config } = useStudio();
  const built = isBuilt(draft) || !draft.system.builtFrom.length;
  const chosen = draft.tools.filter((t) => t.enabled).length;
  if (!config.agent365) {
    return (
      <Note tone="warn">
        This Studio may not use Agent 365 yet.{' '}
        <a href={SETUP_GUIDE} target="_blank" rel="noreferrer">
          Setup can switch that on
        </a>
        .
      </Note>
    );
  }
  if (state === 'opening') {
    return (
      <div className="finding quiet">
        <span className="spin" />
        <p className="muted grow">
          {message}. {built ? 'Building a server takes about a minute.' : 'This takes about half a minute.'}
        </p>
      </div>
    );
  }
  if (!draft.system.builtFrom.length) {
    return (
      <div className="finding quiet">
        <p className="muted grow">
          Choose a connector, then a few things that it can do. Agent 365 makes one MCP server of all that you choose,
          and you write no code.
        </p>
      </div>
    );
  }
  const failed = state === 'failed';
  return (
    <div className={`finding rise ${failed ? 'bad' : closed ? 'quiet' : 'good'}`}>
      {failed ? (
        <ErrorCircle20Filled color="var(--stop)" />
      ) : closed ? null : (
        <CheckmarkCircle20Filled color="#1f8a4d" />
      )}
      <p className="grow">
        {failed ? (
          <b>{message}</b>
        ) : closed ? (
          built ? (
            <>
              <b>{count(chosen, 'tool')} chosen.</b> Agent 365 has to build the server next. Nobody can use it before
              you approve it.
            </>
          ) : (
            <>
              <b>It is there already.</b> Agent 365 has to let this Studio use it, so that you see its tools.
            </>
          )
        ) : (
          <b>{message || `Agent 365 has it, with ${count(draft.tools.length, 'tool')}.`}</b>
        )}
      </p>
      {closed || failed ? (
        <Button size="compact" disabled={!chosen && built} onClick={onPrepare}>
          {failed ? 'Try again' : built ? 'Build it' : 'Make it ready'}
        </Button>
      ) : (
        <Pill tone="ok">In Agent 365</Pill>
      )}
    </div>
  );
}

const isStuck = ({ state }: Finding) => state === 'failed' || state === 'unreachable' || state === 'not-mcp';

/** The system that somebody picked, in place of a field for an address that hardly anybody knows. */
function Picked({
  entry,
  url,
  onOther,
  onAgain,
}: {
  entry: SystemEntry;
  url: string;
  onOther?: () => void;
  onAgain?: () => Promise<void>;
}) {
  const navigate = useNavigate();
  return (
    <div className="row picked">
      <AreaIcon area={entry.area} />
      <span className="grow">
        <b className="clip">{entry.name}</b>
        <small className="muted clip" title={url}>
          {isApi(entry) ? 'REST API' : 'MCP server'} at {url.replace('https://', '')}
        </small>
      </span>
      {onOther ? (
        <Button
          kind="quiet"
          title="Reads the supplier's whole description instead, or one of your own"
          onClick={onOther}
        >
          Need other tools?
        </Button>
      ) : null}
      {onAgain ? (
        <Button kind="ghost" onClick={() => void onAgain()}>
          Check again
        </Button>
      ) : null}
      <Button
        kind="ghost"
        icon={<AppsListDetail20Regular />}
        onClick={() => void navigate(isApi(entry) ? '/systems?view=api' : '/systems')}
      >
        Pick another
      </Button>
    </div>
  );
}

/** An address without the differences that don't matter. */
const plain = (url: string) => (URL.canParse(url) ? new URL(url).href.replace(/\/+$/, '').toLowerCase() : url);

function Findings({
  finding,
  draft,
  change,
  onCheck,
  onVisit,
  onStay,
  twin,
}: {
  finding: Finding;
  draft: Draft;
  change: Change;
  onCheck: () => Promise<void>;
  onVisit: () => void;
  onStay: () => void;
  /** A connection that goes to the same address already. */
  twin: Connection | undefined;
}) {
  const { config } = useStudio();
  const navigate = useNavigate();
  const [importing, setImporting] = useState(false);
  const { state, message, warnings, needs = '', link = '' } = finding;
  const { system, signIn, tools } = draft;
  if (state === 'idle') {
    const rest = system.kind === 'openapi';
    return (
      <div className="finding quiet">
        <p className="muted grow">
          {rest
            ? 'Most business systems have a REST API. A gateway turns it into tools. For the ones in our list, you need no address.'
            : 'An MCP server is made for AI assistants and says what it can do. For the ones in our list, you need no address.'}
        </p>
        {rest ? null : (
          <Button
            kind="quiet"
            title="From a file with several servers, or with a plugin"
            onClick={() => setImporting(true)}
          >
            Import a list
          </Button>
        )}
        <Button
          kind="ghost"
          icon={<AppsListDetail20Regular />}
          onClick={() => void navigate(rest ? '/systems?view=api' : '/systems')}
        >
          Pick from the list
        </Button>
        {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
      </div>
    );
  }
  if (state === 'checking') {
    return (
      <div className="finding quiet">
        <span className="spin" />
        <p className="muted">Connecting, and reading how it signs in and what it can do…</p>
      </div>
    );
  }
  if (state === 'away') {
    return (
      <div className="finding quiet">
        <span className="spin" />
        <p className="muted grow">
          Use the other window to sign in. It closes by itself, and the Studio reads the tools.
        </p>
        <Button kind="ghost" size="compact" onClick={onStay}>
          Cancel
        </Button>
      </div>
    );
  }
  const good = state === 'ready' || state === 'sign-in';
  const facts = [
    good && isAgent365(system.url) ? 'In Agent 365' : state === 'ready' && system.kind === 'mcp' ? 'MCP server' : '',
    good ? SIGN_IN_LABEL[signIn.kind] : '',
    tools.length ? count(tools.length, 'tool') : '',
  ].filter(Boolean);
  return (
    <div className={`finding rise ${good ? 'good' : 'bad'}`}>
      {good ? <CheckmarkCircle20Filled color="#1f8a4d" /> : <ErrorCircle20Filled color="var(--stop)" />}
      <div className="grow">
        <p>
          <b>{message}</b>
        </p>
        {twin ? (
          <p className="small clip">
            You have it already: <Link to={`/connections/${twin.id}`}>{twin.displayName}</Link>. Add it again only for
            another path or other people.
          </p>
        ) : (
          <p className="small muted clip" title={warnings.join(' ') || signIn.evidence.join(' ')}>
            {warnings[0] ?? (good ? signIn.evidence.at(-1) : '')}
          </p>
        )}
      </div>
      {state === 'unreachable' ? (
        <label className="row small">
          <Switch
            label="It is on our private network"
            on={system.reachable === 'private'}
            onChange={(on) => change((d) => ({ system: { ...d.system, reachable: on ? 'private' : 'unknown' } }))}
          />
          It's on our private network
        </label>
      ) : null}
      {state === 'not-mcp' ? (
        <Button
          kind="ghost"
          size="compact"
          onClick={() => change((d) => ({ system: { ...d.system, kind: 'openapi', url: '' }, tools: [] }))}
        >
          It's a REST API
        </Button>
      ) : null}
      {needs === 'consent' ? (
        <Button
          kind="ghost"
          size="compact"
          onClick={() =>
            void askForConsent(config, [config.clientId, config.copilotClientId], systemScope(signIn)).then((ok) =>
              ok ? onCheck() : undefined,
            )
          }
        >
          Allow it for everyone
        </Button>
      ) : link ? (
        <a className="btn ghost compact" href={link} target="_blank" rel="noreferrer">
          Connect to it <Open16Regular />
        </a>
      ) : state === 'sign-in' && registersApps(signIn) && !tools.length ? (
        <Button kind="ghost" size="compact" onClick={() => onVisit()}>
          Sign in and read its tools
        </Button>
      ) : null}
      {facts.map((f) => (
        <Pill key={f} tone="ok">
          {f}
        </Pill>
      ))}
    </div>
  );
}

// 2. Path

const FIT = { best: 'Recommended', good: 'Works well', possible: 'Possible', no: '' };

export function PathStep({
  draft,
  change,
  advice,
  gateways,
  barred,
  older,
  registered,
  loadingGateways,
  onPath,
  onGateway,
}: StepProps & {
  /** The Azure gateways that the chosen path can use. */
  gateways: Gateway[];
  /** Why one that belongs on it can't carry this system. */
  barred: string;
  /** API Management in a tier that Agent 365 can't take in. */
  older: Draft['gateway'];
  /** Whether Agent 365 knows this organization's Azure gateways. */
  registered: boolean | null;
  loadingGateways: boolean;
  onPath: (p: PathId) => void;
  onGateway: (g: Gateway | (typeof PRODUCTS)[number]) => void;
}) {
  const { config } = useStudio();
  const about = (path: PathId) => advice.find((x) => x.path === path)!;
  // Only what this system can use gets a card. A path that was chosen earlier stays visible, even when rules changed.
  const fits = PATHS.filter((p) => about(p).fit !== 'no' || p === draft.path);
  const others = PATHS.filter((p) => !fits.includes(p));
  const chosen = about(draft.path);
  const { protection, ...rest } = draft;
  const cards = useSpare<HTMLDivElement>('.path-card');
  return (
    <div className="step-grid path-step">
      <div className="row wrap">
        <h2 className="grow">How should Copilot reach it?</h2>
        {/* In a new tab, so nobody loses what they entered. */}
        <a className="small" href="/guide?topic=options" target="_blank" rel="noreferrer">
          Every option in detail <Open16Regular />
        </a>
      </div>
      <div className={`paths fit-${fits.length}`} role="radiogroup" aria-label="Path" ref={cards}>
        {fits.map((path) => {
          const a = about(path);
          const facts = PATH_FACTS[path];
          const selected = draft.path === path;
          // Until one is chosen: an Azure AI Gateway, or another one where all of those are on the next path.
          const spare = older ?? ({ kind: 'other', product: 'another' } as const);
          const another = path === 'gateway' && registered ? spare : null;
          const gateway = selected && draft.gateway ? draft.gateway : another;
          const status = path === 'managed' ? METHOD_FACTS[methodOf(draft)].status : facts.status;
          return (
            <button
              key={path}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={a.fit === 'no'}
              className={`path-card ${path} ${a.fit}`}
              onClick={() => onPath(path)}
            >
              <span className="row">
                <PathTile path={path} />
                <span className="grow">
                  <b>{facts.title}</b>
                  <span className="path-fit">
                    <small className="muted">{a.fit === 'no' ? "Can't be used here" : FIT[a.fit]}</small>
                    <StatusPill status={status} />
                  </span>
                </span>
              </span>
              <span className="path-look" data-spare="4">
                <PathPicture
                  path={path}
                  inside={isOwnGateway(path) && draft.system.reachable === 'private'}
                  made={methodOf(draft) === 'connected'}
                />
              </span>
              <span className="clip-3" data-spare="5">
                {isManaged(path) ? METHOD_FACTS[methodOf(draft)].brief : facts.brief}
              </span>
              {a.fit === 'no' ? (
                <span className="small against">{a.reasons[0]}</span>
              ) : (
                <small className="muted clip-3 caution" data-spare="3">
                  {a.reasons[0]}
                </small>
              )}
              <span className="best-for" data-spare="1">
                <small className="muted">Best for</small>
                {facts.bestFor}
              </span>
              <small className="path-cost" data-spare="2">
                <span className="muted">Cost:</span> {facts.cost.toLowerCase()}
              </small>
              <span data-spare="6">
                <Apart of={{ ...rest, path, gateway, ...(selected ? { protection } : {}) }} />
              </span>
            </button>
          );
        })}
      </div>
      {others.length ? (
        <ul className="paths-off" aria-label="Paths that don't fit this system">
          {others.map((path) => (
            <li key={path} title={about(path).reasons[0]}>
              <PathTile path={path} size="xs" />
              <span className="clip">
                <b>{PATH_FACTS[path].title}</b> {about(path).reasons[0]}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {isOwnGateway(draft.path) ? (
        <GatewayRow
          draft={draft}
          change={change}
          gateways={gateways}
          barred={barred}
          loading={loadingGateways}
          onGateway={onGateway}
        />
      ) : draft.path === 'extended' && !isInAgent365(draft) && !config.extended ? (
        <Note tone="warn">
          Your network doesn't reach into Cowork's environment yet.{' '}
          <a href={MODULE_GUIDE} target="_blank" rel="noreferrer">
            Setup can change that
          </a>
          , and you can save this until then.
        </Note>
      ) : isManaged(draft.path) ? (
        <WayRow key={draft.path} draft={draft} />
      ) : chosen.cautions[0] ? (
        <Note tone="warn">{chosen.cautions[0]}</Note>
      ) : null}
    </div>
  );
}

/** How to take another way to Microsoft than the one that this system is on. */
const INSTEAD: Record<Method, string> = {
  connected: "Enter the system's own address in step 1.",
  registered: 'Register it with the Agent 365 CLI. Then enter its Agent 365 address in step 1.',
  composed: 'Choose “Connectors” in step 1, and build a server.',
  ready: 'Pick one in the list of systems, under Connectors.',
};

/** The ways to Microsoft next to each other, because they differ in what somebody can see and decide. */
function WayRow({ draft }: { draft: Draft }) {
  const path = draft.path === 'extended' ? 'extended' : 'managed';
  const mine = methodOf(draft);
  const [shown, setShown] = useState<Method>(mine);
  const { warning, brief, source } = METHOD_FACTS[shown];
  const guideId = OPTIONS.find((o) => isExampleOf(o, draft))?.id ?? '';
  return (
    <div className="way-row">
      <span className="legend">{METHODS_ON[path].length} ways to get there</span>
      <Tabs
        pick
        label="Way to Microsoft"
        value={shown}
        onChange={setShown}
        options={METHODS_ON[path].map((m) => ({ id: m, label: METHOD_FACTS[m].short }))}
      />
      <p className="small clip-2">
        {shown === mine ? (
          <>
            <b>This is yours.</b> {warning}
          </>
        ) : (
          <>
            {brief} <b>{INSTEAD[shown]}</b>
          </>
        )}{' '}
        <a href={shown === mine ? `/guide?topic=options&id=${guideId}` : source.url} target="_blank" rel="noreferrer">
          {shown === mine ? 'What it lets you do' : 'Read more'}
        </a>
      </p>
    </div>
  );
}

/** Which gateway stands in between. One in Azure is set up from here. One of another vendor only has to be named. */
function GatewayRow({
  draft,
  change,
  gateways,
  barred,
  loading,
  onGateway,
}: {
  draft: Draft;
  change: Change;
  gateways: Gateway[];
  barred: string;
  loading: boolean;
  onGateway: (g: Gateway | (typeof PRODUCTS)[number]) => void;
}) {
  const { path, gateway, system } = draft;
  const other = gateway?.kind === 'other';
  // Agent 365 takes in only some of them.
  const products = PRODUCTS.filter(
    (product) => path === 'gateway' || GATEWAY_FACTS[gatewayKind({ kind: 'other', product })].registers,
  );
  return (
    <div className="row gateway-row">
      <span className="legend">Gateway</span>
      {loading ? (
        <span className="spin" />
      ) : (
        <select
          className="input"
          aria-label="Gateway"
          value={!gateway ? '' : gateway.kind === 'other' ? gateway.product : gateway.id}
          onChange={(e) => {
            const g = gateways.find((x) => x.id === e.target.value) ?? PRODUCTS.find((p) => p === e.target.value);
            if (g) onGateway(g);
          }}
        >
          {gateway ? null : <option value="">Choose your gateway</option>}
          {gateways.length ? (
            <optgroup label="Yours in Azure">
              {gateways.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {gatewayLabel(g)} · {region(g.region)}
                </option>
              ))}
            </optgroup>
          ) : null}
          <optgroup label="Of another vendor">
            {products.map((p) => (
              <option key={p} value={p}>
                {PRODUCT_LABEL[p]}
              </option>
            ))}
          </optgroup>
        </select>
      )}
      {other ? (
        <>
          <span className="small muted grow clip-2">
            Step 1 needs the address that this gateway has for the system. The plugin calls that one.
          </span>
          <label className="row small">
            <Switch
              label="The system behind it is private"
              on={system.reachable === 'private'}
              onChange={(on) => change((d) => ({ system: { ...d.system, reachable: on ? 'private' : 'internet' } }))}
            />
            The system behind it is private
          </label>
        </>
      ) : gateways.length || loading ? null : (
        <span className="small muted grow clip-2">
          {barred ||
            (path === 'gateway'
              ? 'Every Azure gateway of yours is registered in Agent 365, which is the next path.'
              : 'You have no Azure gateway that fits. Run setup to create an Azure AI Gateway.')}
        </span>
      )}
    </div>
  );
}

// 3. Sign-in and people

/** How a key reaches the system, for one that nobody described. */
const KEY_FORMATS: Record<string, { label: string; asks: string[] }> = {
  'Bearer {}': { label: 'After the word Bearer', asks: ['API key'] },
  '{}': { label: 'By itself', asks: ['API key'] },
  'Basic {}:{}': { label: 'As a user name and a password', asks: ['User name', 'Password'] },
};

export function AccessStep({ draft, change, entry }: StepProps) {
  const { config, me } = useStudio();
  const { signIn, audience } = draft;
  const through = isPublished(draft);
  const who = identityOf(draft);
  const set = (patch: Partial<Draft['signIn']>) => change((d) => ({ signIn: { ...d.signIn, ...patch } }));
  const scope = signIn.scopes.filter((s) => systemScope({ scopes: [s] })).join(' ');
  const key = signIn.keys[0] ?? PLAIN_KEY;
  const setKey = (patch: Partial<SecretHeader>) => set({ keys: [{ ...key, ...patch }] });
  /** The list of systems knows how to sign in to its REST APIs. */
  const known = entry && isApi(entry) && signIn.keys.length > 0;
  const asks = asksOf(signIn);
  const [granted, setGranted] = useState(false);

  /** The apps that will call the system. The Studio calls one that Agent 365 knows as well, to test it. */
  const apps = through
    ? [config.exchangeClientId]
    : isInAgent365(draft)
      ? [config.copilotClientId, config.clientId]
      : [config.copilotClientId];
  const grant = () => void askForConsent(config, apps, scope).then(setGranted);

  const made = isInAgent365(draft) && draft.system.builtFrom.length > 0;

  return (
    <div className="step-grid access-step">
      <div className="row wrap">
        <h2 className="grow">Who can use it, and as whom?</h2>
        {/* In a new tab, so nobody loses what they entered. */}
        <a
          className="small out"
          href={`/guide?${new URLSearchParams({ topic: 'signin', ...(signIn.kind === 'unknown' ? {} : { way: signIn.kind }) })}`}
          target="_blank"
          rel="noreferrer"
        >
          What each sign-in means <Open16Regular />
        </a>
      </div>
      {made ? (
        <PieceAccounts pieces={draft.system.builtFrom} />
      ) : (
        <section className="panel">
          <div className="row">
            <span className={`tile s ${signIn.kind === 'none' ? 'plain' : 'gateway'}`}>
              {signIn.kind === 'api-key' ? <Key20Regular /> : <LockClosed24Regular style={{ width: 19, height: 19 }} />}
            </span>
            <div className="grow">
              <h3>The system sees: {who.label.toLowerCase()}</h3>
              <p className="small muted clip-2">{who.detail}</p>
            </div>
            <select
              className="input kind"
              aria-label="How the system signs people in"
              value={signIn.kind}
              onChange={(e) => set({ kind: e.target.value as SignInKind })}
            >
              {(['entra', 'oauth-dynamic', 'oauth', 'api-key', 'none'] as const).map((k) => (
                <option key={k} value={k}>
                  {SIGN_IN_LABEL[k]}
                </option>
              ))}
              {signIn.kind === 'unknown' ? <option value="unknown">{SIGN_IN_LABEL.unknown}</option> : null}
            </select>
          </div>
          {signIn.kind === 'entra' ? (
            <div className="row end-row">
              <Field
                label="Permission the system expects (scope)"
                hint={
                  config.mode === 'sample'
                    ? 'With made-up data there is nobody to consent.'
                    : 'An administrator allows it once, for everyone.'
                }
              >
                <Scopes
                  scopes={signIn.scopes}
                  placeholder="api://…/Tools.Access"
                  onChange={(scopes) => set({ scopes })}
                />
              </Field>
              <Button
                kind="ghost"
                disabled={!scope || config.mode === 'sample'}
                onClick={grant}
                title="Lets the app that calls this system do so for everyone, so nobody else is asked. Needs an administrator."
              >
                {granted ? 'Consent granted' : 'Grant admin consent'}
              </Button>
            </div>
          ) : null}
          {signIn.kind === 'api-key' && !known ? (
            <div className="two">
              <Field
                label="Header that carries the key"
                hint={
                  through
                    ? 'You enter the key itself when you publish. It goes straight to your gateway.'
                    : 'Your gateway has to add the key itself.'
                }
              >
                <input
                  className="input"
                  value={key.name}
                  placeholder="Authorization"
                  onChange={(e) => setKey({ name: e.target.value.trim() })}
                />
              </Field>
              <Field label="How it is sent">
                <select
                  className="input"
                  value={key.format}
                  onChange={(e) =>
                    setKey({ format: e.target.value, asks: KEY_FORMATS[e.target.value]?.asks ?? key.asks })
                  }
                >
                  {Object.entries(KEY_FORMATS).map(([format, { label }]) => (
                    <option key={format} value={format}>
                      {label}
                    </option>
                  ))}
                  {KEY_FORMATS[key.format] ? null : <option value={key.format}>As its description says</option>}
                </select>
              </Field>
            </div>
          ) : null}
          {signIn.kind === 'oauth' ? (
            <div className="three">
              <Field label="Client ID">
                <input
                  className="input"
                  value={signIn.clientId}
                  onChange={(e) => set({ clientId: e.target.value.trim() })}
                />
              </Field>
              {through ? null : (
                <Field label="Sign-in address">
                  <input
                    className="input"
                    value={signIn.authorizationEndpoint}
                    placeholder="https://…/authorize"
                    onChange={(e) => set({ authorizationEndpoint: e.target.value.trim() })}
                  />
                </Field>
              )}
              <Field label="Token address">
                <input
                  className="input"
                  value={signIn.tokenEndpoint}
                  placeholder="https://…/token"
                  onChange={(e) => set({ tokenEndpoint: e.target.value.trim() })}
                />
              </Field>
              {through ? (
                <Field label="Permission (scope)">
                  <Scopes
                    scopes={signIn.scopes}
                    placeholder="Its supplier names it"
                    onChange={(scopes) => set({ scopes })}
                  />
                </Field>
              ) : null}
            </div>
          ) : null}
          {signIn.kind === 'oauth' && !through ? (
            <p className="row small">
              <span className="muted">Return address for the app that you register there</span>
              <code className="mono clip" title={RETURN_ADDRESS}>
                {RETURN_ADDRESS}
              </code>
              <CopyButton text={RETURN_ADDRESS} label="Copy the return address" compact />
            </p>
          ) : null}
          {entry?.account && asks.length ? (
            <Note tone="info">
              <b>You need:</b> {entry.account}.{' '}
              {through
                ? `You enter the ${listOf(asks.map((a) => (/^[A-Z][a-z]/.test(a) ? a.charAt(0).toLowerCase() + a.slice(1) : a)))} when you publish, and ${asks.length > 1 ? 'they go' : 'it goes'} straight to your gateway.`
                : ''}{' '}
              {entry.docs ? (
                <a href={entry.docs} target="_blank" rel="noreferrer">
                  Its documentation
                </a>
              ) : null}
            </Note>
          ) : null}
          {signIn.kind === 'none' && signIn.offers ? (
            <Note tone="warn">
              {signIn.evidence.at(-1)} If it does, choose "{SIGN_IN_LABEL[signIn.offers]}" here. The details are filled
              in.
            </Note>
          ) : signIn.kind === 'oauth-dynamic' || signIn.kind === 'none' ? (
            <p className="small muted">Nothing to set up here.</p>
          ) : null}
        </section>
      )}
      <section className="panel">
        <div className="row">
          <span className="tile s direct">
            <People24Regular style={{ width: 19, height: 19 }} />
          </span>
          <div className="grow">
            <h3>People who can use it</h3>
            <p className="small muted">
              {audience.kind === 'me'
                ? `Only ${me.name}, while you try it out.`
                : 'You can change this later. A wider group needs a new approval.'}
            </p>
          </div>
          <Tabs
            pick
            label="People who can use it"
            value={audience.kind}
            onChange={(kind) => change((d) => ({ audience: { ...d.audience, kind } }))}
            options={[
              { id: 'me', label: 'Just me' },
              { id: 'groups', label: 'Groups' },
              { id: 'everyone', label: 'Everyone' },
            ]}
          />
        </div>
        {audience.kind === 'groups' ? (
          <GroupPicker
            chosen={audience.groups}
            onChange={(groups) => change({ audience: { kind: 'groups', groups } })}
          />
        ) : audience.kind === 'everyone' && through ? (
          <Note tone="warn">Your gateway gives access to groups. Choose Groups, then your all-employees group.</Note>
        ) : null}
      </section>
    </div>
  );
}

/** Permissions with a space between them. A space that somebody just typed stays, because another one may follow. */
function Scopes({
  scopes,
  placeholder,
  onChange,
}: {
  scopes: string[];
  placeholder: string;
  onChange: (scopes: string[]) => void;
}) {
  const split = (text: string) => text.split(/\s+/).filter(Boolean);
  const [text, setText] = useState(scopes.join(' '));
  return (
    <input
      className="input"
      value={split(text).join() === scopes.join() ? text : scopes.join(' ')}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value);
        onChange(split(e.target.value));
      }}
    />
  );
}

export function GroupPicker({
  chosen,
  onChange,
}: {
  chosen: { id: string; name: string }[];
  onChange: (g: { id: string; name: string }[]) => void;
}) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<DirectoryItem[]>([]);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api
        .groups(text)
        .then((list) => current && setFound(list))
        .catch(() => current && setFound([]));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [text]);
  const rest = found.filter((g) => !chosen.some((c) => c.id === g.id)).slice(0, 4);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <input
        className="input"
        aria-label="Find a group"
        placeholder="Find a group"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="chips">
        {chosen.map((g) => (
          <button
            key={g.id}
            type="button"
            className="chip on"
            onClick={() => onChange(chosen.filter((c) => c.id !== g.id))}
            aria-label={`Remove ${g.name}`}
          >
            {g.name} <Dismiss20Regular style={{ width: 14, height: 14 }} />
          </button>
        ))}
        {rest.map((g) => (
          <button
            key={g.id}
            type="button"
            className="chip"
            title={g.detail}
            onClick={() => onChange([...chosen, { id: g.id, name: g.name }])}
          >
            + {g.name}
          </button>
        ))}
      </div>
    </div>
  );
}

// 4. Tools and protection

export function ToolsStep({
  draft,
  change,
  finding,
  others,
  part,
  reading,
  onSignIn,
  onInspect,
  onVisit,
  onStay,
}: StepProps & {
  part: 'tools' | 'protection';
  reading: boolean;
  onSignIn: (token: string) => Promise<void>;
  onInspect: () => void;
}) {
  if (part === 'protection') return <ProtectionPanel draft={draft} change={change} />;
  return (
    <ToolPicker
      draft={draft}
      change={change}
      others={others}
      reading={reading}
      away={finding.state === 'away'}
      onSignIn={onSignIn}
      onInspect={onInspect}
      onVisit={onVisit}
      onStay={onStay}
    />
  );
}

function ToolPicker({
  draft,
  change,
  others,
  reading,
  away,
  onSignIn,
  onInspect,
  onVisit,
  onStay,
}: Pick<StepProps, 'draft' | 'change' | 'others' | 'onVisit' | 'onStay'> & {
  reading: boolean;
  /** Whether somebody is on the supplier's page to sign in. */
  away: boolean;
  onSignIn: (token: string) => Promise<void>;
  onInspect: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const { tools, signIn, system, path } = draft;
  // Cowork's environment will reach the system by itself. The Studio still needs the gateway to read its tools.
  const inside = path === 'extended' && !isInAgent365(draft);
  const through = (inside || isPublished(draft)) && draft.gateway?.kind === 'ai-gateway';
  const scope = systemScope(signIn);
  const [signInNow, signingIn] = useAction(async () => onSignIn(await tokenForSystem(scope)));
  const set = (name: string, patch: Partial<Tool>) =>
    change((d) => ({ tools: d.tools.map((t) => (t.name === name ? { ...t, ...patch } : t)) }));
  const on = tools.filter((t) => t.enabled).length;
  const refused = new Map(refusedElsewhere({ tools }, others).map(({ tool, on: at }) => [tool.name, at.displayName]));

  if (reading) {
    return (
      <Empty icon={<Eye20Regular />} title="Reading the tools through your gateway" action={<span className="spin" />}>
        Your gateway lists them but runs none. New access can take a minute or two to start working.
      </Empty>
    );
  }
  if (away) {
    return (
      <Empty
        icon={<Eye20Regular />}
        title="Use the other window to sign in"
        action={
          <Button kind="ghost" onClick={onStay}>
            Cancel
          </Button>
        }
      >
        It closes by itself. Then the Studio reads the tools once, and forgets your sign-in.
      </Empty>
    );
  }
  if (!tools.length) {
    const closed = inside || (through && system.reachable === 'private');
    const canSignIn = signIn.kind === 'entra' && scope && !closed && !isAgent365(system.url);
    const visitable = canVisit(signIn) && !closed;
    return (
      <>
        <Empty
          icon={<Eye20Regular />}
          title="The tools aren't visible yet"
          action={
            <div className="row">
              {canSignIn ? (
                <Button busy={signingIn} onClick={() => void signInNow()}>
                  Sign in and read them
                </Button>
              ) : null}
              {visitable ? (
                <Button onClick={() => (registersApps(signIn) && !signIn.clientId ? onVisit() : setAsking(true))}>
                  Sign in and read them
                </Button>
              ) : null}
              {through ? (
                <Button kind={canSignIn || visitable ? 'ghost' : ''} onClick={onInspect}>
                  Read them through your gateway
                </Button>
              ) : null}
            </div>
          }
        >
          {isAgent365(system.url)
            ? 'Agent 365 shows them once you may use the system. Go back to the first step and check it again.'
            : inside
              ? through
                ? 'The Studio opens an address on your gateway to read them, and closes it right away.'
                : 'Reading them once needs an Azure AI Gateway. Run setup to create one.'
              : system.reachable === 'private'
                ? 'Only your gateway can reach this system.'
                : 'This system lists its tools after a sign-in.'}{' '}
          Reading them runs nothing.
          {atSupplier(signIn) && !visitable && !through && !closed
            ? ' It wants an app of your own, whose client ID you enter one step earlier.'
            : ''}
          {atSupplier(signIn) && path === 'direct' ? ' You can also go on without the list.' : ''}
        </Empty>
        {asking ? (
          <AppDialog
            name={draft.displayName}
            onClose={() => setAsking(false)}
            onUse={(secret) => {
              setAsking(false);
              onVisit(secret);
            }}
          />
        ) : null}
      </>
    );
  }
  return (
    <div className="step-grid tools-step">
      <div className="row">
        <h2 className="grow">
          What can people do?{' '}
          <span className="muted count-text">
            {on} of {tools.length} {isPublished(draft) ? 'on' : 'approved'}
          </span>
        </h2>
        <Button
          kind="quiet"
          size="compact"
          onClick={() =>
            change((d) => ({
              tools: suitTools(
                d.tools.map((t) => ({ ...t, enabled: t.access === 'read' && !refused.has(t.name) })),
                d,
              ),
            }))
          }
        >
          Read-only
        </Button>
        <Button
          kind="quiet"
          size="compact"
          onClick={() => change((d) => ({ tools: d.tools.map((t) => ({ ...t, enabled: false })) }))}
        >
          None
        </Button>
      </div>
      <Paged
        label="Tools"
        items={tools}
        height={58}
        gap={8}
        keyOf={(t) => t.name}
        render={(t) => (
          <ToolRow tool={t} way={draft} onSet={(patch) => set(t.name, patch)} refusedOn={refused.get(t.name) ?? ''} />
        )}
      />
    </div>
  );
}

/** A supplier sends people back only to addresses that its app knows, so this one has to be added there first. */
function AppDialog({ name, onClose, onUse }: { name: string; onClose: () => void; onUse: (secret: string) => void }) {
  const [secret, setSecret] = useState('');
  return (
    <Dialog
      title={`Sign in to ${name} with your app`}
      onClose={onClose}
      foot={
        <span className="end">
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onUse(secret.trim())}>Sign in</Button>
        </span>
      }
    >
      <Field label="Return address (redirect URI)" hint="Add it to your app at the supplier first.">
        <input
          className="input"
          readOnly
          value={`${location.origin}${RETURN_PAGE}`}
          onFocus={(e) => e.target.select()}
        />
      </Field>
      <Field label="Client secret" hint="The Studio uses it once and doesn't store it. Some apps have none.">
        <input
          className="input"
          type="password"
          autoComplete="off"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
      </Field>
    </Dialog>
  );
}

/** The description of a tool from a REST API starts with its title, which stands above it already. */
const withoutTitle = ({ title, description }: Pick<Tool, 'title' | 'description'>) =>
  title && description.startsWith(`${title}. `) ? description.slice(title.length + 2) : description;

export function ToolRow({
  tool,
  way,
  onSet,
  refusedOn = '',
}: {
  tool: Tool;
  /** The connection that it belongs to. */
  way: Pick<ConnectionInput, 'path' | 'gateway' | 'system'>;
  onSet?: (patch: Partial<Tool>) => void;
  /** Another connection on which somebody refused this very tool. */
  refusedOn?: string;
}) {
  const stated = statedAccess(tool);
  return (
    <div className={`item tool ${tool.enabled ? '' : 'off'}`}>
      {onSet ? (
        <Switch label={`Allow ${toolTitle(tool)}`} on={tool.enabled} onChange={(enabled) => onSet({ enabled })} />
      ) : null}
      <span className="grow">
        <span className="row" style={{ gap: 8 }}>
          <b className="clip">{toolTitle(tool)}</b>
          {toolTitle(tool) === tool.name ? null : <code className="small muted clip">{tool.name}</code>}
          {tool.held ? (
            <Pill tone="warn">{isPublished(way) ? 'On hold' : 'Changed'}</Pill>
          ) : tool.mark === 'refused' || refusedOn ? (
            <Pill tone="stop" title={refusedOn ? `On ${refusedOn}` : 'Somebody refused it on this connection.'}>
              {tool.enabled || refusedOn ? 'Refused before' : 'Refused'}
            </Pill>
          ) : tool.mark === 'new' ? (
            <Pill tone="info" title="The supplier added it after the approval.">
              New
            </Pill>
          ) : null}
          {!tool.enabled && !tool.held && !isPublished(way) ? (
            <Pill
              tone="warn"
              title={
                isInAgent365(way)
                  ? 'Copilot sees this tool too, until an administrator blocks it in the admin center.'
                  : isOwnGateway(way.path)
                    ? 'Copilot sees this tool too, until somebody takes it off the list at your gateway.'
                    : "No gateway stands in between, so Copilot sees this tool too. Only the system's own permissions can stop someone from using it."
              }
            >
              Still reachable
            </Pill>
          ) : null}
          {needsView(tool) ? (
            <Pill
              tone={tool.enabled && !passesViews(way) ? 'warn' : ''}
              title={
                passesViews(way)
                  ? 'It opens inside Copilot.'
                  : 'This gateway passes on text only, so the view would not open.'
              }
            >
              {tool.view === 'opens' ? 'Interactive view' : 'Used inside a view'}
            </Pill>
          ) : null}
        </span>
        <span className="small muted clip" style={{ display: 'block' }} title={tool.description}>
          {withoutTitle(tool)}
        </span>
      </span>
      {onSet ? (
        <select
          className={`access ${tool.access} ${tool.accessFrom === 'studio' ? 'guess' : ''}`}
          aria-label={`What ${toolTitle(tool)} does`}
          title={
            stated
              ? 'Its server says so. You can only make it stricter.'
              : tool.accessFrom === 'studio'
                ? "The server doesn't say. The Studio judged by name, so please confirm."
                : 'Set by a person.'
          }
          value={tool.access}
          onChange={(e) => {
            const access = e.target.value as Access;
            onSet({ access, accessFrom: access === stated ? 'server' : 'person' });
          }}
        >
          {(Object.keys(ACCESS_LABEL) as Access[]).map((a) => (
            <option key={a} value={a} disabled={!maySay(tool, a)}>
              {ACCESS_LABEL[a]}
              {a === tool.access && tool.accessFrom === 'studio' ? '?' : ''}
            </option>
          ))}
        </select>
      ) : (
        <Pill tone={tool.access === 'read' ? '' : tool.access === 'write' ? 'info' : 'warn'}>
          {ACCESS_LABEL[tool.access]}
        </Pill>
      )}
    </div>
  );
}

export function ProtectionPanel({ draft, change }: { draft: Draft; change: Change }) {
  const { protection, path, gateway } = draft;
  const known = isInAgent365(draft);
  const labels = useQuery('labels', api.labels);
  const set = (patch: Partial<Protection>) => change((d) => ({ protection: { ...d.protection, ...patch } }));
  const through = isPublished(draft);
  const canCheck = through && gateway?.kind !== 'api-management';
  const canLimit = through && !(gateway && isSimple(gateway));
  return (
    <div className="step-grid protection">
      <h2>Protection</h2>
      <div className="stack" style={{ gap: 6 }}>
        <span className="legend">Purview and Defender check each call</span>
        {canCheck ? (
          <Tabs
            pick
            fit
            label="Purview and Defender check each call"
            value={protection.purview}
            onChange={(purview) => set({ purview })}
            options={[
              { id: 'both', label: 'Both ways' },
              { id: 'arguments', label: 'Sent' },
              { id: 'results', label: 'Returned' },
              { id: 'off', label: 'Off' },
            ]}
          />
        ) : (
          <p className="row">
            <LevelIcon level={known ? 'ok' : 'info'} />
            <b>{known ? 'Microsoft does this by itself' : 'Not on this path'}</b>
          </p>
        )}
        <p className="small muted">
          {known
            ? methodOf(draft) === 'ready'
              ? "Purview records each call. Microsoft doesn't say whether Defender reads the calls to its own connectors."
              : 'Defender reads each call, and Purview records it at the Agent 365 Gateway. There is nothing to switch on.'
            : !canCheck
              ? 'This needs an Azure AI Gateway. Here, Purview records which tools Copilot used, but not each call.'
              : protection.purview === 'off'
                ? 'Nothing checks these calls, and Purview keeps no record of them. Your gateway still logs who called what.'
                : 'They look for secrets, harmful content and disguised instructions. This preview needs Microsoft Agent 365, and a rule in Defender to stop a call.'}
        </p>
      </div>
      <Field
        label={
          <span className="row">
            <span className="grow">Requests per person, each minute</span>
            <b>
              {canLimit
                ? protection.callsPerMinute || 'No limit'
                : through
                  ? 'Not in this tier'
                  : isOwnGateway(path)
                    ? 'Set it at your gateway'
                    : 'Not on this path'}
            </b>
          </span>
        }
        hint={
          canLimit
            ? 'Connecting and listing tools count too.'
            : through
              ? "The Consumption tier of API Management can't count that. Its other tiers can."
              : null
        }
      >
        <input
          type="range"
          min={0}
          max={240}
          step={10}
          disabled={!canLimit}
          value={canLimit ? protection.callsPerMinute : 0}
          onChange={(e) => set({ callsPerMinute: Number(e.target.value) })}
        />
      </Field>
      <Field label="Sensitivity label" hint="Recorded for reviewers. Your Purview policies do the enforcing.">
        <select
          className="input"
          value={protection.label?.id ?? ''}
          onChange={(e) => {
            const l = labels.data?.find((x) => x.id === e.target.value);
            set({ label: l ? { id: l.id, name: l.name } : null });
          }}
        >
          <option value="">{labels.error ? 'Labels are not available' : 'None'}</option>
          {labels.data?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="stack" style={{ gap: 6 }}>
        <span className="legend">Review again after</span>
        <Tabs
          pick
          fit
          label="Review again after"
          value={String(protection.reviewDays) as '90' | '180' | '365'}
          onChange={(d) => set({ reviewDays: Number(d) as 90 | 180 | 365 })}
          options={[
            { id: '90', label: '3 months' },
            { id: '180', label: '6 months' },
            { id: '365', label: '1 year' },
          ]}
        />
      </div>
    </div>
  );
}

// 5. Review

export function ReviewStep({
  draft,
  change,
  checks,
  alone,
  onFix,
}: StepProps & {
  /** Whether this person may approve it as well. */
  alone: boolean;
  /** Leads to where somebody can put it right. */
  onFix: (check: Check) => void;
}) {
  const stops = checks.filter((c) => c.level === 'stop').length;
  const [choosing, setChoosing] = useState(false);
  const [telling, setTelling] = useState(false);
  const { owner, dataRegion, thirdParties } = draft.business;
  return (
    <div className="step-grid review-step">
      <div>
        <h2>{stops ? `${count(stops, 'thing')} to fix first` : 'Ready for approval'}</h2>
        {alone ? null : (
          <p className="small muted">
            Then somebody else says yes, under Connections, To decide: an approver or an administrator of this Studio.
          </p>
        )}
      </div>
      <Paged
        label="Checks"
        items={checks}
        height={72}
        gap={8}
        minWidth={330}
        maxColumns={2}
        keyOf={(c) => c.id}
        render={(c) => <CheckRow roomy check={c} {...(c.step ? { onFix: () => onFix(c) } : {})} />}
      />
      <div className="row">
        <Person24Regular />
        <span className="clip">
          <b>{owner?.name}</b> <span className="muted">answers for this connection</span>
        </span>
        <Button kind="quiet" size="compact" onClick={() => setChoosing(true)}>
          Change
        </Button>
        <Button kind="quiet" size="compact" className="push-right" onClick={() => setTelling(true)}>
          {dataRegion && thirdParties ? 'Where its data is' : 'Say where its data is'}
        </Button>
      </div>
      {telling ? <DataDialog draft={draft} change={change} onClose={() => setTelling(false)} /> : null}
      {choosing ? (
        <OwnerDialog
          onClose={() => setChoosing(false)}
          onPick={(owner) => {
            change((d) => ({ business: { ...d.business, owner } }));
            setChoosing(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** What a security team asks about every supplier. Only people know the answers, and the risk pack repeats them. */
function DataDialog({ draft, change, onClose }: { draft: Draft; change: Change; onClose: () => void }) {
  const { dataRegion, thirdParties } = draft.business;
  const set = (patch: Partial<Draft['business']>) => change((d) => ({ business: { ...d.business, ...patch } }));
  return (
    <Dialog
      title="Where is its data?"
      onClose={onClose}
      foot={
        <span className="end">
          <Button onClick={onClose}>Done</Button>
        </span>
      }
    >
      <p className="muted">
        Your security team asks this about every supplier. It goes into the risk pack, and doesn't change what is
        allowed.
      </p>
      <Field label="Where the system stores it">
        <input
          className="input"
          maxLength={200}
          value={dataRegion}
          placeholder="For example: European Union"
          onChange={(e) => set({ dataRegion: e.target.value })}
        />
      </Field>
      <Field label="Other companies that process it">
        <input
          className="input"
          maxLength={600}
          value={thirdParties}
          placeholder="For example: None, or the supplier's hosting company"
          onChange={(e) => set({ thirdParties: e.target.value })}
        />
      </Field>
    </Dialog>
  );
}

function OwnerDialog({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (p: { id: string; name: string; upn: string }) => void;
}) {
  const [text, setText] = useState('');
  const people = useQuery(text.trim().length > 1 ? `people-${text.trim()}` : null, () => api.people(text.trim()));
  return (
    <Dialog title="Who answers for this connection?" onClose={onClose}>
      <input
        className="input"
        aria-label="Find a person"
        placeholder="Find a person"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="stack" style={{ minHeight: 232, gap: 8 }}>
        {(people.data ?? []).slice(0, 4).map((p) => (
          <button
            key={p.id}
            type="button"
            className="item"
            style={{ height: 50 }}
            onClick={() => onPick({ id: p.id, name: p.name, upn: p.upn ?? '' })}
          >
            <span className="grow">
              <b className="clip" style={{ display: 'block' }}>
                {p.name}
              </b>
              <span className="small muted clip" style={{ display: 'block' }}>
                {p.detail || p.upn}
              </span>
            </span>
          </button>
        ))}
        {people.error ? <Note tone="warn">{people.error.message}</Note> : null}
      </div>
    </Dialog>
  );
}

/** `roomy` gives the explanation a second line. */
export function CheckRow({ check, onFix, roomy = false }: { check: Check; onFix?: () => void; roomy?: boolean }) {
  const content = (
    <>
      <LevelIcon level={check.level} />
      <span className="grow">
        <b className="clip" style={{ display: 'block' }}>
          {check.title}
        </b>
        {check.detail ? (
          <span className={`small muted ${roomy ? 'clip-2' : 'clip'}`} title={check.detail}>
            {check.detail}
          </span>
        ) : null}
      </span>
    </>
  );
  if (!onFix) return <div className="item">{content}</div>;
  return (
    <button type="button" className="item" onClick={onFix}>
      {content}
      {check.level === 'ok' ? null : <ArrowRight20Regular />}
    </button>
  );
}
