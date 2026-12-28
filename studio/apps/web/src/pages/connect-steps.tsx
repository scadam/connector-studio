import {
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
  type Check,
  CLASS_LABEL,
  type Connection,
  type ConnectionInput,
  controlsOf,
  type DataClass,
  GATEWAY_FACTS,
  gatewayKind,
  identityOf,
  isAgent365,
  isOwnGateway,
  isPublished,
  isRegistered,
  maySay,
  needsView,
  passesViews,
  type PathAdvice,
  PATH_FACTS,
  type PathId,
  PATHS,
  PRODUCT_LABEL,
  PRODUCTS,
  type Protection,
  refusedElsewhere,
  type Rules,
  type SignInKind,
  SOURCES,
  statedAccess,
  suitTools,
  systemScope,
  type Tool,
  toolTitle,
} from '@studio/core';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Meters, missesOf } from '../components/controls.tsx';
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
} from '../components/ui.tsx';
import { api, type DirectoryItem, type Etag, type Gateway } from '../lib/api.ts';
import { tokenForSystem } from '../lib/auth.ts';
import { askForConsent } from '../lib/consent.ts';
import { count, region } from '../lib/format.ts';
import { useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import type { Change, Draft, Finding, StepId } from './connect.tsx';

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
}

export const SIGN_IN_LABEL: Record<SignInKind, string> = {
  none: 'No sign-in',
  entra: 'Microsoft work account',
  oauth: "The supplier's own sign-in",
  'oauth-dynamic': "The supplier's own sign-in, set up automatically",
  'api-key': 'API key',
  unknown: 'Not known yet',
};

// 1. System

export function SystemStep({
  draft,
  change,
  finding,
  others,
  onCheck,
  onApi,
}: StepProps & {
  onCheck: (token?: string) => Promise<void>;
  onApi: (input: { url?: string; content?: string }) => Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const isApi = draft.system.kind === 'openapi';
  const [address, setAddress] = useState(isApi ? draft.system.specUrl : draft.system.url);
  useEffect(() => {
    if (!isApi) setAddress(draft.system.url);
  }, [draft.system.url, isApi]);
  const busy = finding.state === 'checking';
  const { system, signIn, business } = draft;

  return (
    <div className="step-grid system-step">
      <div className="row wrap">
        <h2 className="grow">Which system?</h2>
        <Tabs
          pick
          label="Kind of system"
          value={system.kind}
          onChange={(kind) => change((d) => ({ system: { ...d.system, kind, url: '' }, tools: [] }))}
          options={[
            { id: 'mcp', label: 'MCP server' },
            { id: 'openapi', label: 'REST API' },
          ]}
        />
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void (isApi ? onApi({ url: address.trim() }) : onCheck());
        }}
      >
        <input
          className="input grow tall"
          aria-label={isApi ? 'Address of the OpenAPI file' : 'Address of the MCP server'}
          placeholder={isApi ? 'https://…/openapi.json' : 'https://…/mcp'}
          value={address}
          spellCheck={false}
          onChange={(e) => {
            setAddress(e.target.value);
            if (!isApi) change((d) => ({ system: { ...d.system, url: e.target.value.trim() } }));
          }}
        />
        <Button type="submit" size="big" busy={busy} disabled={!URL.canParse(address.trim())}>
          {isApi ? 'Read it' : 'Check'}
        </Button>
        {isApi ? (
          <>
            <Button kind="ghost" size="big" icon={<ArrowUpload20Regular />} onClick={() => file.current?.click()}>
              Upload
            </Button>
            <input
              ref={file}
              type="file"
              hidden
              accept=".json,.yaml,.yml"
              onChange={(e) => void e.target.files?.[0]?.text().then((content) => onApi({ content }))}
            />
          </>
        ) : null}
      </form>

      <Findings
        finding={finding}
        draft={draft}
        change={change}
        onCheck={onCheck}
        twin={others.find((c) => c.state !== 'retired' && plain(c.system.url) === plain(system.url))}
      />

      <div className="two">
        <Field label="Name">
          <input
            className="input"
            maxLength={60}
            value={draft.displayName}
            placeholder="What people call it"
            onChange={(e) => change({ displayName: e.target.value })}
          />
        </Field>
        {isApi ? (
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
              placeholder="Who runs it"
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
            value={draft.description}
            placeholder="For example: open IT cases and their history"
            onChange={(e) => change({ description: e.target.value })}
          />
        </Field>
        <Field label="Why people need it" hint="The approver reads this first.">
          <input
            className="input"
            maxLength={1000}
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

/** An address without the differences that don't matter. */
const plain = (url: string) => (URL.canParse(url) ? new URL(url).href.replace(/\/+$/, '').toLowerCase() : url);

function Findings({
  finding,
  draft,
  change,
  onCheck,
  twin,
}: {
  finding: Finding;
  draft: Draft;
  change: Change;
  onCheck: () => Promise<void>;
  /** A connection that goes to the same address already. */
  twin: Connection | undefined;
}) {
  const { config } = useStudio();
  const { state, message, warnings, needs = '', link = '' } = finding;
  const { system, signIn, tools } = draft;
  if (state === 'idle') {
    return (
      <div className="finding quiet">
        <p className="muted">
          {system.kind === 'openapi'
            ? 'Most business systems have a REST API. Your gateway turns the operations you choose into tools, so there is no server to build. '
            : 'An MCP server is made for AI assistants and says what it can do. The Studio asks it, and fills in the rest for you. '}
          <Link to={system.kind === 'openapi' ? '/systems?view=api' : '/systems'}>Pick one from the list</Link>
        </p>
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
  const good = state === 'ready' || state === 'sign-in';
  const facts = [
    good && system.kind === 'mcp' ? (isAgent365(system.url) ? 'In Agent 365' : 'MCP server') : '',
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
  registered,
  loadingGateways,
  onPath,
  onGateway,
}: StepProps & {
  /** The Azure gateways that the chosen path can use. */
  gateways: Gateway[];
  /** Whether Agent 365 knows this organization's Azure gateways. */
  registered: boolean | null;
  loadingGateways: boolean;
  onPath: (p: PathId) => void;
  onGateway: (g: Gateway | (typeof PRODUCTS)[number]) => void;
}) {
  const about = (path: PathId) => advice.find((x) => x.path === path)!;
  // Only what this system can use gets a card. A path that was chosen earlier stays visible, even when rules changed.
  const fits = PATHS.filter((p) => about(p).fit !== 'no' || p === draft.path);
  const others = PATHS.filter((p) => !fits.includes(p));
  const chosen = about(draft.path);
  return (
    <div className="step-grid path-step">
      <div className="row wrap">
        <h2 className="grow">How should Copilot reach it?</h2>
        {/* In a new tab, so nobody loses what they entered. */}
        <a className="small" href="/paths" target="_blank" rel="noreferrer">
          What each of the four paths lets you do <Open16Regular />
        </a>
      </div>
      <div className={`paths fit-${fits.length}`} role="radiogroup" aria-label="Path">
        {fits.map((path) => {
          const a = about(path);
          const facts = PATH_FACTS[path];
          const selected = draft.path === path;
          // Until one is chosen: an Azure AI Gateway, or somebody else's where all of those are on the next path.
          const another = path === 'gateway' && registered ? ({ kind: 'other', product: 'another' } as const) : null;
          const gateway = selected && draft.gateway ? draft.gateway : another;
          const controls = controlsOf({ path, gateway, signIn: draft.signIn, system: draft.system });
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
                    <StatusPill status={facts.status} />
                  </span>
                </span>
              </span>
              <PathPicture path={path} inside={isOwnGateway(path) && draft.system.reachable === 'private'} />
              <span className="clip-3">{(isAgent365(draft.system.url) ? '' : facts.made) || facts.brief}</span>
              {a.fit === 'no' ? (
                <span className="small against">{a.reasons[0]}</span>
              ) : (
                <small className="muted clip-3 caution">{a.reasons[0]}</small>
              )}
              <span className="best-for">
                <small className="muted">Best for</small>
                {facts.bestFor}
              </span>
              <small className="path-cost">
                <span className="muted">Cost:</span> {facts.cost.toLowerCase()}
              </small>
              {missesOf(controls) ? (
                <small className="muted misses">
                  <span className="against">Not possible here:</span> {missesOf(controls)}
                </small>
              ) : null}
              <Meters controls={controls} />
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
        <GatewayRow draft={draft} change={change} gateways={gateways} loading={loadingGateways} onGateway={onGateway} />
      ) : chosen.cautions[0] ? (
        <Note tone="warn">
          {chosen.cautions[0]}{' '}
          {draft.path === 'managed' && !isRegistered(draft) ? (
            <a href={SOURCES.byo.url} target="_blank" rel="noreferrer">
              How to register it
            </a>
          ) : null}
        </Note>
      ) : null}
    </div>
  );
}

/** Which gateway stands in between. One in Azure is set up from here. One of another vendor only has to be named. */
function GatewayRow({
  draft,
  change,
  gateways,
  loading,
  onGateway,
}: {
  draft: Draft;
  change: Change;
  gateways: Gateway[];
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
                  {g.name} · {g.kind === 'ai-gateway' ? 'Azure AI Gateway' : 'API Management'} · {region(g.region)}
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
          {path === 'gateway'
            ? 'Every Azure gateway of yours is registered in Agent 365, which is the next path.'
            : 'You have no Azure gateway that fits. Run setup to create an Azure AI Gateway.'}
        </span>
      )}
    </div>
  );
}

// 3. Sign-in and people

export function AccessStep({ draft, change }: StepProps) {
  const { config, me } = useStudio();
  const { signIn, audience } = draft;
  const through = isPublished(draft);
  const who = identityOf(draft);
  const set = (patch: Partial<Draft['signIn']>) => change((d) => ({ signIn: { ...d.signIn, ...patch } }));
  const scope = systemScope(signIn);
  const [granted, setGranted] = useState(false);

  /** The apps that will call the system. The Studio calls one that Agent 365 knows as well, to test it. */
  const apps = through
    ? [config.exchangeClientId]
    : isRegistered(draft)
      ? [config.copilotClientId, config.clientId]
      : [config.copilotClientId];
  const grant = () => void askForConsent(config, apps, scope).then(setGranted);

  return (
    <div className="step-grid access-step">
      <h2>Who can use it, and as whom?</h2>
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
              hint={config.mode === 'sample' ? 'With made-up data there is nobody to consent.' : undefined}
            >
              <input
                className="input"
                value={scope}
                placeholder="api://…/Tools.Access"
                spellCheck={false}
                onChange={(e) => set({ scopes: e.target.value.trim() ? [e.target.value.trim()] : [] })}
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
        {signIn.kind === 'api-key' ? (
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
              value={signIn.headerName}
              placeholder="x-api-key"
              onChange={(e) => set({ headerName: e.target.value.trim() })}
            />
          </Field>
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
            <Field label="Sign-in address">
              <input
                className="input"
                value={signIn.authorizationEndpoint}
                placeholder="https://…/authorize"
                onChange={(e) => set({ authorizationEndpoint: e.target.value.trim() })}
              />
            </Field>
            <Field label="Token address">
              <input
                className="input"
                value={signIn.tokenEndpoint}
                placeholder="https://…/token"
                onChange={(e) => set({ tokenEndpoint: e.target.value.trim() })}
              />
            </Field>
          </div>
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
  others,
  part,
  reading,
  onSignIn,
  onInspect,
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
      onSignIn={onSignIn}
      onInspect={onInspect}
    />
  );
}

function ToolPicker({
  draft,
  change,
  others,
  reading,
  onSignIn,
  onInspect,
}: {
  draft: Draft;
  change: Change;
  others: Connection[];
  reading: boolean;
  onSignIn: (token: string) => Promise<void>;
  onInspect: () => void;
}) {
  const { tools, signIn, system } = draft;
  const through = isPublished(draft) && draft.gateway?.kind === 'ai-gateway';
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
  if (!tools.length) {
    const closed = through && system.reachable === 'private';
    const canSignIn = signIn.kind === 'entra' && scope && !closed && !isAgent365(system.url);
    return (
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
            {through ? (
              <Button kind={canSignIn ? 'ghost' : ''} onClick={onInspect}>
                Read them through your gateway
              </Button>
            ) : null}
          </div>
        }
      >
        {isAgent365(system.url)
          ? 'Agent 365 shows them once you may use the system. Go back to the first step and check it again.'
          : system.reachable === 'private'
            ? 'Only your gateway can reach this system.'
            : 'This system lists its tools after a sign-in.'}{' '}
        Reading them runs nothing.
      </Empty>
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
                isRegistered(way)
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
          {tool.description}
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
  const known = isRegistered(draft);
  const labels = useQuery('labels', api.labels);
  const set = (patch: Partial<Protection>) => change((d) => ({ protection: { ...d.protection, ...patch } }));
  const through = isPublished(draft);
  const canCheck = through && gateway?.kind !== 'api-management';
  return (
    <div className="step-grid protection">
      <h2>Protection</h2>
      <div className="stack" style={{ gap: 6 }}>
        <span className="legend">Purview and Defender check each call</span>
        <Tabs
          pick
          fit
          label="Purview and Defender check each call"
          value={canCheck ? protection.purview : 'off'}
          onChange={(purview) => canCheck && set({ purview })}
          options={[
            { id: 'both', label: 'Both ways' },
            { id: 'arguments', label: 'Sent' },
            { id: 'results', label: 'Returned' },
            { id: 'off', label: 'Off' },
          ]}
        />
        <p className="small muted">
          {known
            ? "Defender reads each call at Microsoft's gateway, and Purview records it. There is nothing to switch on."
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
              {through
                ? protection.callsPerMinute || 'No limit'
                : isOwnGateway(path)
                  ? 'Set it at your gateway'
                  : 'Not on this path'}
            </b>
          </span>
        }
        hint={through ? 'Connecting and listing tools count too.' : null}
      >
        <input
          type="range"
          min={0}
          max={240}
          step={10}
          disabled={!through}
          value={through ? protection.callsPerMinute : 0}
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
  onStep,
}: StepProps & {
  /** Whether this person may approve it as well. */
  alone: boolean;
  onStep: (step: StepId) => void;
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
            Then somebody else says yes, under Governance: an approver or an administrator of this Studio.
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
        render={(c) => <CheckRow roomy check={c} {...(c.step ? { onFix: () => onStep(c.step!) } : {})} />}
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
