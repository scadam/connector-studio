import { ArrowLeft20Regular, ArrowRight20Regular, Checkmark20Regular, Dismiss20Regular } from '@fluentui/react-icons';
import {
  asksOf,
  azureGateway,
  blanksIn,
  builtName,
  builtUrl,
  checkConnection,
  type Connection,
  ConnectionInput,
  type ConnectorEntry,
  count,
  fillIn,
  fillInAll,
  gatewayKind,
  isAgent365,
  isApi,
  isBuilt,
  isClassic,
  isInAgent365,
  isOwnGateway,
  isPublished,
  isSimple,
  nameInAgent365,
  needsOpening,
  type OpenApiDiscovery,
  ownSpec,
  factsOf,
  type PathId,
  pieceFrom,
  protectionOn,
  READY_SERVERS_APP,
  readyPermission,
  recipeText,
  recommendPaths,
  registrationOf,
  Rules,
  selfApproval,
  serverOf,
  slugify,
  SPREADING,
  suitTools,
  type SystemEntry,
  unfitFor,
  UNNAMED,
  type Visit,
} from '@studio/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Flow } from '../components/flow.tsx';
import { toast } from '../components/toast.tsx';
import { Button, Dialog, Field, Loading, Name } from '../components/ui.tsx';
import { api, type Etag, type Gateway } from '../lib/api.ts';
import { choose } from '../lib/chosen.ts';
import { newest, onlyLooks } from '../lib/format.ts';
import { messageOf, setQuery, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { hold } from '../lib/version.ts';
import { signInAt } from '../lib/visit.ts';
import { AccessStep, PathStep, ReviewStep, SystemStep, ToolsStep } from './connect-steps.tsx';

const STEPS = [
  { id: 'system', label: 'System' },
  { id: 'path', label: 'Path' },
  { id: 'access', label: 'Sign-in and people' },
  { id: 'tools', label: 'Tools and protection' },
  { id: 'review', label: 'Review' },
] as const;
export type StepId = (typeof STEPS)[number]['id'];

export type Draft = ConnectionInput;
export type Change = (patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => void;

export interface Finding {
  /** "away" is while a person signs in on the supplier's own page, "opening" while Agent 365 gets a server ready. */
  state: 'idle' | 'checking' | 'opening' | 'away' | 'ready' | 'sign-in' | 'unreachable' | 'not-mcp' | 'failed';
  message: string;
  warnings: string[];
  /** What still stands in the way of a system that is registered in Agent 365, and where a person clears it. */
  needs?: string;
  link?: string;
}

/** What is known before anybody typed anything: an address, or a system that somebody picked from the list. */
interface Known {
  kind: 'mcp' | 'openapi';
  url: string;
  name: string;
  entry: SystemEntry | null;
  /** What only the customer knows about the system, such as a part of its address. */
  answers: Record<string, string>;
  /** A connector that somebody picked, and whether to use Microsoft's own server for it or to build a new one. */
  connector?: { entry: ConnectorEntry; ready: boolean } | null;
  /** Where the Studio builds servers. */
  environment: string;
}

/** A new server in Agent 365, or the ready-made one of a connector. */
export const atAgent365 = (environment: string, from: Known['connector'] = null): Partial<Draft> => {
  const entry = from?.entry;
  const url = from?.ready && entry ? serverOf(entry) : builtUrl(environment, UNNAMED);
  const parsed = ConnectionInput.parse({
    displayName: 'New',
    path: 'managed',
    system: {
      kind: 'mcp',
      url,
      source: 'connectors',
      reachable: 'internet',
      publisher: from?.ready ? (entry?.by ?? entry?.name ?? '') : '',
      builtFrom: from?.ready && entry ? [pieceFrom(entry)] : [],
    },
    signIn: {
      kind: 'entra',
      scopes: from?.ready && entry ? [`${READY_SERVERS_APP}/${entry.scope ?? readyPermission(url)}`] : [],
      evidence: ['Agent 365 wants to know who asks, so people use their work account.'],
    },
  });
  const { path, system, signIn, tools, protection } = parsed;
  return { path, system, signIn, tools, protection: { ...protection, ...protectionOn(null) } };
};

const blank = ({ kind, url, name, entry, connector, environment }: Known): Draft => {
  const draft = ConnectionInput.parse({
    displayName: 'New',
    description: entry?.does ?? '',
    system: {
      kind,
      url: 'https://placeholder.invalid',
      ...(entry ? { publisher: entry.vendor, source: 'catalog', entry: entry.id } : {}),
    },
    // Whoever may read it without a sign-in is everybody. For all other systems, a person has to say.
    ...(entry?.needs === 'nothing' ? { business: { dataClass: 'public' } } : {}),
  });
  if (connector) return { ...draft, ...atAgent365(environment, connector), displayName: name };
  return { ...draft, displayName: name, system: { ...draft.system, url } };
};

const namespaceFor = (name: string) =>
  (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .replace(/^[0-9]+/, '')
      .slice(0, 12) || 'tools'
  ).padEnd(2, 'x');

/** Whether an Azure gateway belongs on this path, which depends on Agent 365 knowing it. Nobody may be able to tell. */
const fitsPath = (path: PathId, g: Gateway) =>
  isClassic(g) ? path === 'gateway' : typeof g.registered !== 'boolean' || g.registered === (path === 'registered');

const targetFor = (g: Gateway, name: string): NonNullable<Draft['gateway']> => ({
  id: g.id,
  name: g.name,
  kind: g.kind,
  tier: g.tier,
  hostname: g.hostname,
  server: slugify(name || 'connection'),
  namespace: namespaceFor(name),
});

/** A gateway of another kind can do more, or less. So the protection starts again with everything that it can do. */
const through = (d: Draft, gateway: NonNullable<Draft['gateway']>): Partial<Draft> => {
  const like = (g: Draft['gateway']) => g && `${gatewayKind(g)} ${isSimple(g)}`;
  const same = like(d.gateway) === like(gateway);
  return { gateway, ...(same ? {} : { protection: { ...d.protection, ...protectionOn(gateway) } }) };
};

/** Five short steps that turn an address into a governed connection. */
export function Connect() {
  const [params, setParams] = useSearchParams();
  const editing = params.get('id');
  const existing = useQuery(editing ? `connection-${editing}` : null, () => api.connection(editing!));
  const start = existing.data ?? null;
  const picked = editing ? start?.system.entry : params.get('system');
  const lists = useQuery(picked ? 'systems' : null, () => import('../lib/systems.ts'));
  const wanted = editing ? null : params.get('connector');
  const connectors = useQuery(wanted ? 'connectors' : null, () => import('../lib/connectors.ts'));
  const { config } = useStudio();
  if ((editing && !start) || (picked && lists.loading && !lists.data) || (wanted && !connectors.data))
    return <Loading label="Opening the connection" />;
  const found = wanted ? connectors.data?.connectorOf(wanted) : undefined;
  const ready = params.get('use') === 'server';
  const kind = (start ? start.system.kind === 'openapi' : params.get('kind') === 'api') ? 'openapi' : 'mcp';
  const entry = (picked && lists.data?.entryOf(kind, picked)) || null;
  const answers = Object.fromEntries(
    [...params].flatMap(([key, value]) => (key.startsWith('in-') ? [[key.slice(3), value.slice(0, 300)]] : [])),
  );
  return (
    <Wizard
      key={`${editing ?? 'new'} ${entry?.id ?? ''} ${found?.id ?? ''}`}
      start={start}
      known={{
        kind,
        url: entry ? fillIn(entry.url, answers) : (params.get('url') ?? ''),
        name: (entry?.name ?? (ready ? found?.name : '') ?? params.get('name') ?? '').slice(0, 60),
        entry,
        answers,
        connector: found ? { entry: found, ready } : null,
        environment: config.agentEnvironmentId,
      }}
      step={(params.get('step') as StepId | null) ?? 'system'}
      onStep={(step) =>
        setParams(
          (p) => {
            p.set('step', step);
            return p;
          },
          { replace: true },
        )
      }
    />
  );
}

interface WizardProps {
  start: Etag<Connection> | null;
  known: Known;
  step: StepId;
  onStep: (step: StepId) => void;
}

function Wizard({ start, known, step, onStep }: WizardProps) {
  const { me, config } = useStudio();
  const { all: workspaces, now } = useWorkspace();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => (start ? ConnectionInput.parse(start) : blank(known)));
  const [saved, setSaved] = useState(start);
  const [spec, setSpec] = useState('');
  const [finding, setFinding] = useState<Finding>({ state: 'idle', message: '', warnings: [] });
  const [asking, setAsking] = useState<'publish' | 'inspect' | null>(null);
  const [touchedPath, setTouchedPath] = useState(Boolean(start || known.connector));
  /** What somebody wants to put right, after the last step named it. */
  const [fixing, setFixing] = useState('');
  const dirty = useRef(false);

  useEffect(hold, []);

  const rules = useQuery('rules', api.rules).data ?? Rules.parse({});
  const gateways = useQuery('gateways', api.gateways);
  const connections = useQuery('connections', api.connections).data;
  const others = useMemo(() => (connections ?? []).filter((c) => c.id !== saved?.id), [connections, saved?.id]);

  const change = useCallback<Change>((patch) => {
    dirty.current = true;
    setDraft((d) => ({ ...d, ...(typeof patch === 'function' ? patch(d) : patch) }));
  }, []);

  const complete = useMemo<Draft>(
    () => ({
      ...draft,
      business: { ...draft.business, owner: draft.business.owner ?? { id: me.id, name: me.name, upn: me.upn } },
    }),
    [draft, me],
  );
  /** Whether Agent 365 knows this organization's Azure gateways. One consent covers them all. */
  const registered = useMemo(() => {
    const known = (gateways.data ?? []).filter((g) => g.governable).map((g) => g.registered);
    return known.includes(true) ? true : known.includes(false) ? false : null;
  }, [gateways.data]);
  /** API Management in a tier that Agent 365 can't take in. It is what the second path is for, if it can carry this system. */
  const classic = useMemo(() => (gateways.data ?? []).filter((g) => g.hostname && isClassic(g)), [gateways.data]);
  const older = useMemo(() => {
    const g = classic.find((x) => !unfitFor(x, complete));
    return g ? targetFor(g, complete.displayName) : null;
  }, [classic, complete]);
  const advice = useMemo(
    () => recommendPaths(complete, rules, registered, older),
    [complete, rules, registered, older],
  );
  const checks = useMemo(() => checkConnection(complete, rules, others), [complete, rules, others]);

  // Follow the advice until the person picks a path themselves.
  const best = advice[0]?.path;
  useEffect(() => {
    if (!touchedPath && best && best !== draft.path) {
      setDraft((d) => ({ ...d, path: best, tools: suitTools(d.tools, { ...d, path: best }) }));
    }
  }, [best, touchedPath, draft.path]);

  // A gateway path needs a gateway, so start with the one that setup created. Where Microsoft's gateway reaches into the
  // network by itself, the Studio still reads the tools through one.
  const { path, gateway } = draft;
  const joined = path === 'extended' && !isInAgent365(draft);
  const usable = useMemo(
    () =>
      (gateways.data ?? []).filter(
        (g) => g.hostname && !unfitFor(g, draft) && (joined ? g.kind === 'ai-gateway' : fitsPath(path, g)),
      ),
    [gateways.data, draft, joined, path],
  );
  /** Why the gateway that belongs on this path can't carry this system. */
  const barred = (path === 'gateway' && classic.map((g) => unfitFor(g, draft)).find(Boolean)) || '';
  const loaded = gateways.data !== undefined;
  useEffect(() => {
    if (!loaded) return;
    // A gateway of another vendor stays, for as long as the path can have it.
    const named = gateway?.kind === 'other' && isOwnGateway(path);
    if (named && (path === 'gateway' || registrationOf(gateway).registers)) return;
    const needed = joined || isOwnGateway(path);
    const valid = usable.find((g) => g.id === azureGateway({ gateway })?.id);
    const pick =
      valid ??
      usable.find((g) => g.id === config.defaultGatewayId) ??
      usable.find((g) => g.kind === 'ai-gateway') ??
      usable[0];
    const before = saved && valid ? azureGateway(saved) : null;
    const target = needed && pick ? (before?.id === pick.id ? before : targetFor(pick, draft.displayName)) : null;
    if (JSON.stringify(target) === JSON.stringify(gateway)) return;
    setDraft((d) => ({ ...d, ...(target ? through(d, target) : { gateway: null }) }));
  }, [loaded, joined, usable, path, gateway, draft.displayName, saved, config.defaultGatewayId]);

  const check = useCallback(
    async (token = '', visit?: Visit) => {
      const address = draft.system.url.trim();
      const signedIn = Boolean(token || visit);
      setFinding({ state: 'checking', message: '', warnings: [] });
      try {
        const found = await api.discover(address, token, visit);
        const { offers } = found.signIn;
        // The list knows more than a server says: that it wants a key, or a sign-in only when a tool is used.
        const wants = address === known.url ? known.entry?.needs : undefined;
        const keyed = wants === 'key' && !signedIn && found.outcome !== 'unreachable';
        const asksLater = offers !== null && wants !== undefined && wants !== 'nothing';
        const signIn = keyed
          ? { ...found.signIn, kind: 'api-key' as const }
          : asksLater
            ? { ...found.signIn, kind: offers }
            : found.signIn;
        const { needs = '', link = '' } = found;
        const [state, message] = keyed
          ? (['sign-in', 'It wants a key before it lists its tools.'] as const)
          : ([found.outcome, found.message] as const);
        setFinding({ state, message, warnings: [], needs, link });
        change((d) => ({
          displayName: d.displayName || niceName(found.server?.name || nameInAgent365(address), address),
          description: d.description || firstSentence(found.server?.instructions ?? ''),
          system: {
            ...d.system,
            url: address,
            serverName: found.server?.name ?? d.system.serverName,
            serverVersion: found.server?.version ?? d.system.serverVersion,
            protocolVersion: found.server?.protocolVersion ?? d.system.protocolVersion,
            reachable:
              found.outcome === 'unreachable'
                ? 'private'
                : // Where these systems really are, only the people behind the gateway know.
                  isAgent365(address) || d.gateway?.kind === 'other'
                  ? d.system.reachable
                  : 'internet',
          },
          signIn: signedIn
            ? d.signIn
            : signIn.kind === 'unknown' && found.outcome === 'unreachable'
              ? { ...signIn, kind: 'entra' }
              : signIn,
          tools: found.tools.length ? suitTools(found.tools, d) : d.tools,
        }));
      } catch (error) {
        setFinding({ state: 'failed', message: messageOf(error), warnings: [] });
      }
    },
    [draft.system.url, change, known],
  );

  /** Ends the wait for somebody who signs in on another page. */
  const away = useRef<AbortController | null>(null);
  useEffect(() => () => away.current?.abort(), []);
  const [visit] = useAction(async (clientSecret: string = '') => {
    const before = finding;
    const giveUp = new AbortController();
    away.current = giveUp;
    setFinding({ state: 'away', message: '', warnings: [] });
    try {
      const { system, signIn } = draft;
      const back = await signInAt(system.url.trim(), { clientId: signIn.clientId, clientSecret }, giveUp.signal);
      if (back) await check('', back);
      else setFinding(before);
    } catch (error) {
      setFinding({ ...before, warnings: [messageOf(error)] });
      throw error;
    }
  });

  const { entry, answers, url: address } = known;
  const readApi = useCallback(
    async (input: { url?: string; content?: string }, ours = false) => {
      setFinding({ state: 'checking', message: '', warnings: [] });
      try {
        const found: OpenApiDiscovery & { content: string } = await api.readApi(input);
        const changing = found.tools.filter((t) => t.access !== 'read').length;
        setSpec(found.content);
        setFinding({
          state: 'ready',
          message: ours
            ? `${count(found.tools.length, 'tool')} for ${entry?.name}, made for Copilot.`
            : `Read ${count(found.tools.length, 'operation')} from OpenAPI ${found.format}.`,
          warnings: ours
            ? [
                changing
                  ? `${changing} can change data. ${changing === 1 ? 'It starts' : 'They start'} switched off.`
                  : onlyLooks(found.tools.length),
              ]
            : found.warnings,
        });
        change((d) => ({
          displayName: d.displayName || found.title.slice(0, 60),
          system: {
            ...d.system,
            kind: 'openapi',
            // The list knows the customer's own address. A supplier's description often names one for tests.
            url: (d.system.entry && d.system.url) || found.baseUrl || d.system.url,
            specUrl: input.url ?? '',
            reachable: d.system.reachable === 'private' ? 'private' : 'internet',
            serverVersion: found.version,
          },
          signIn: {
            ...d.signIn,
            ...(d.system.entry ? fillInAll(found.signIn, answers) : found.signIn),
            evidence: ['The API description says how it signs in.'],
          },
          tools: found.tools,
        }));
      } catch (error) {
        setFinding({ state: 'failed', message: messageOf(error), warnings: [] });
      }
    },
    [change, entry, answers],
  );
  /** Reads the Studio's own description of the API that somebody picked. */
  const readOurs = useCallback(async () => {
    if (!entry || !isApi(entry)) return;
    const file = new URL(ownSpec(entry), location.href).href;
    // On a PC, the Studio has an address that only this browser reaches.
    await readApi(file.startsWith('https:') ? { url: file } : { content: await (await fetch(file)).text() }, true);
  }, [entry, readApi]);

  // Arriving with an address means the person already pressed Connect.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || start || !(entry || address)) return;
    started.current = true;
    void (entry && isApi(entry) ? readOurs() : known.kind === 'mcp' ? check() : readApi({ url: address }));
  }, [check, readApi, readOurs, start, entry, address, known.kind]);

  const save = async (more: Partial<Draft> = {}): Promise<Etag<Connection>> => {
    const body = { ...ConnectionInput.parse({ ...complete, ...more }), ...(spec ? { spec } : {}) };
    const result = saved
      ? dirty.current || spec
        ? await api.updateConnection(saved.id, { ...body, ...(saved.etag ? { etag: saved.etag } : {}) })
        : saved
      : await api.createConnection(body);
    dirty.current = false;
    setSpec('');
    setSaved(result);
    setQuery(`connection-${result.id}`, result, 'overview', 'connections');
    return result;
  };

  const [saveDraft, saving] = useAction(async () => {
    const c = await save();
    void navigate(`/connections/${c.id}`);
  }, 'Saved as a draft.');

  const [send, sending] = useAction(async () => {
    const c = await save();
    setQuery(`connection-${c.id}`, await api.act(c.id, 'submit'), 'overview', 'connections');
    void navigate(`/connections/${c.id}`);
  }, 'Sent for approval.');

  const [publish, publishing] = useAction(
    async (secret: string) => {
      const c = await save();
      if (c.review.state !== 'waiting') await api.act(c.id, 'submit');
      await api.approve(c.id);
      const live = await api.publish(c.id, secret);
      setQuery(`connection-${c.id}`, live, 'overview', 'connections');
      setAsking(null);
      void navigate(`/connections/${c.id}?view=test`);
      return live;
    },
    (c) =>
      c.state === 'live'
        ? `${c.displayName} is live.${newest(c).endsWith(SPREADING) ? ` ${SPREADING}` : ''}`
        : `Approved. WIQD is creating it ${c.path === 'extended' ? "in Cowork's environment" : 'at Microsoft'}.`,
  );

  const [inspect, inspecting] = useAction(
    async (secret: string) => {
      const c = await save();
      setAsking(null);
      // Where no gateway of the customer's is on the path, reading opens an address on one by itself, and closes it again.
      const inside = c.path === 'extended' && !isInAgent365(c);
      if (!inside) await api.inspect(c.id, secret);
      // New access takes a moment to reach the gateway, so keep trying for a while.
      for (let attempt = 0; ; attempt++) {
        try {
          const scanned = await api.scan(c.id, inside ? { secret } : {});
          setSaved(scanned);
          setDraft((d) => ({ ...d, tools: scanned.tools }));
          setQuery(`connection-${c.id}`, scanned);
          return scanned.tools.length;
        } catch (error) {
          if (inside || attempt >= 18) throw error;
          await new Promise((r) => setTimeout(r, 8000));
        }
      }
    },
    (n) => `Read ${count(n, 'tool')} through your gateway. Nothing can run yet.`,
  );

  /** Has Agent 365 build the server, or let the Studio use a ready-made one. */
  const prepare = async () => {
    setFinding({ state: 'opening', message: 'Asking Agent 365', warnings: [] });
    try {
      const { system, displayName } = draft;
      let next: Partial<Draft> = {};
      // The first time, the server gets its name. After that, plugins may know its address.
      if (nameInAgent365(system.url) === UNNAMED) {
        const environment = known.environment || config.agentEnvironmentId;
        next = { system: { ...system, url: builtUrl(environment, builtName(slugify(displayName))) } };
        change(next);
      }
      const c = await save(next);
      const job = await api.openServer(c.id);
      for (;;) {
        await new Promise((r) => setTimeout(r, 2000));
        const now = (await api.jobs()).find((j) => j.id === job.id);
        if (!now || now.state === 'succeeded') break;
        if (now.state === 'failed' || now.state === 'cancelled') throw new Error(now.error || 'It stopped.');
        const doing = now.steps.find((s) => s.state === 'running')?.title ?? 'Asking Agent 365';
        setFinding((f) => (f.message === doing ? f : { state: 'opening', message: doing, warnings: [] }));
      }
      const fresh = await api.connection(c.id);
      dirty.current = false;
      setSaved(fresh);
      setDraft(ConnectionInput.parse(fresh));
      setQuery(`connection-${c.id}`, fresh, 'overview', 'connections');
      const tools = count(fresh.tools.length, 'tool');
      setFinding({
        state: 'ready',
        message: isBuilt(fresh)
          ? `Agent 365 built it, with ${tools}.`
          : `Agent 365 lets this Studio in. It has ${tools}.`,
        warnings: [],
      });
    } catch (error) {
      setFinding({ state: 'failed', message: messageOf(error), warnings: [] });
    }
  };
  /** Whether somebody has to build the server, or let the Studio in, before anything else makes sense. */
  const closed =
    draft.system.source === 'connectors' &&
    (!draft.system.builtFrom.length ||
      needsOpening({ ...draft, lastScan: saved?.lastScan ?? null }) ||
      (isBuilt(draft) && saved !== null && recipeText(draft) !== recipeText(saved)));

  const index = STEPS.findIndex((s) => s.id === step);
  /** What the first step still needs, because every later step builds on it. */
  const missing = closed
    ? !draft.system.builtFrom.length
      ? 'Choose a connector first.'
      : isBuilt(draft)
        ? 'Have Agent 365 build it first.'
        : 'Have Agent 365 make it ready first.'
    : !URL.canParse(draft.system.url)
      ? draft.system.kind === 'openapi'
        ? 'Say where the API runs first.'
        : 'Enter an address first.'
      : blanksIn(draft.system.url).length
        ? 'Fill in your part of the address first.'
        : draft.displayName.trim().length < 3
          ? 'Give the connection a name first.'
          : draft.business.dataClass
            ? ''
            : 'Choose how sensitive its data is first. The best path depends on it.';
  const go = (to: number) => {
    const next = STEPS[to];
    if (!next) return;
    if (to > 0 && missing) return toast('info', missing);
    onStep(next.id);
  };
  const canPublish = me.rights.includes('approve') && selfApproval(draft, rules);
  const secretive = asksOf(draft.signIn).length > 0;
  const needsSecret = isPublished(draft) && secretive;
  const stops = checks.filter((c) => c.level === 'stop').length;
  const shared = {
    draft: complete,
    change,
    rules,
    advice,
    checks,
    finding,
    saved,
    others,
    entry,
    onVisit: (secret?: string) => void visit(secret),
    onStay: () => away.current?.abort(),
  };

  return (
    <div className="screen wizard">
      <header className="head">
        <Button
          kind="quiet"
          size="icon"
          aria-label="Close"
          icon={<Dismiss20Regular />}
          onClick={() => void navigate(saved ? `/connections/${saved.id}` : '/')}
        />
        <h1 className="clip" title={draft.displayName}>
          <Name of={draft.displayName || 'New connection'} />
        </h1>
        <ol className="steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                aria-current={i === index ? 'step' : undefined}
                className={i < index ? 'done' : ''}
                onClick={() => go(i)}
              >
                <i>{i < index ? <Checkmark20Regular style={{ width: 14, height: 14 }} /> : i + 1}</i>
                <span>{s.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </header>

      <div className={`split ${step === 'tools' ? 'wide-side' : ''}`}>
        <section className="card pad fill wizard-main" key={step}>
          {step === 'system' ? (
            <SystemStep
              {...shared}
              fixing={fixing}
              closed={closed}
              first={known.connector && !known.connector.ready ? pieceFrom(known.connector.entry) : null}
              onCheck={check}
              onApi={readApi}
              onOurs={readOurs}
              onPrepare={() => void prepare()}
            />
          ) : null}
          {step === 'path' ? (
            <PathStep
              {...shared}
              gateways={usable}
              barred={barred}
              older={older}
              registered={registered}
              loadingGateways={gateways.loading && !gateways.data}
              onPath={(next) => {
                setTouchedPath(true);
                change((d) => ({ path: next, tools: suitTools(d.tools, { ...d, path: next }) }));
              }}
              onGateway={(g) =>
                change((d) =>
                  through(d, typeof g === 'string' ? { kind: 'other', product: g } : targetFor(g, d.displayName)),
                )
              }
            />
          ) : null}
          {step === 'access' ? <AccessStep {...shared} /> : null}
          {step === 'tools' ? (
            <ToolsStep
              {...shared}
              part="tools"
              reading={inspecting}
              onSignIn={check}
              onInspect={() => (needsSecret || (joined && secretive) ? setAsking('inspect') : void inspect(''))}
            />
          ) : null}
          {step === 'review' ? (
            <ReviewStep
              {...shared}
              alone={canPublish}
              onFix={(check) => {
                setFixing(check.id);
                if (check.step) onStep(check.step);
              }}
            />
          ) : null}
        </section>
        <aside className="fill wizard-side">
          {step === 'tools' ? (
            <div className="card pad fill">
              <ToolsStep {...shared} part="protection" reading={false} onSignIn={check} onInspect={() => undefined} />
            </div>
          ) : (
            <div className="glass pad fill side-flow">
              <p className="eyebrow">How a request travels</p>
              <Flow connection={complete} direction="down" />
              <p className="small muted side-line">
                {step === 'path' ? advice.find((a) => a.path === draft.path)?.reasons[0] : factsOf(draft).line}
              </p>
            </div>
          )}
        </aside>
      </div>

      <footer className="foot wizard-foot">
        {index > 0 ? (
          <Button kind="ghost" icon={<ArrowLeft20Regular />} onClick={() => go(index - 1)}>
            Back
          </Button>
        ) : null}
        {saved || !workspaces.length ? null : step === 'system' ? (
          <label className="row small goes-into">
            Goes into
            <select className="input" value={now?.id ?? ''} onChange={(e) => choose(e.target.value)}>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
              <option value="">No workspace</option>
            </select>
          </label>
        ) : now ? (
          <span className="small muted clip">Goes into “{now.name}”</span>
        ) : null}
        <span className="end">
          {step === 'review' ? (
            <>
              <Button kind="quiet" busy={saving} onClick={() => void saveDraft()}>
                Save as draft
              </Button>
              {canPublish ? (
                <>
                  <Button kind="ghost" busy={sending} disabled={stops > 0} onClick={() => void send()}>
                    Send for approval
                  </Button>
                  <Button
                    busy={publishing}
                    disabled={stops > 0}
                    onClick={() => (needsSecret ? setAsking('publish') : void publish(''))}
                  >
                    {publishing ? 'Opening the address' : 'Approve and publish'}
                  </Button>
                </>
              ) : (
                <Button busy={sending} disabled={stops > 0} onClick={() => void send()}>
                  Send for approval
                </Button>
              )}
            </>
          ) : (
            <>
              {step === 'system' && missing && finding.state !== 'idle' ? (
                <span className="small muted needed">{missing.replace(/ first\..*$/, '')} to go on</span>
              ) : null}
              <Button onClick={() => go(index + 1)}>
                Continue <ArrowRight20Regular />
              </Button>
            </>
          )}
        </span>
      </footer>

      {asking ? (
        <SecretDialog
          asks={asksOf(draft.signIn)}
          system={draft.displayName}
          busy={publishing || inspecting}
          onClose={() => setAsking(null)}
          onUse={(secret) => void (asking === 'publish' ? publish(secret) : inspect(secret))}
        />
      ) : null}
    </div>
  );
}

/** Asks for a key, or for a name and a password, in the supplier's words. Several answers are on a line each. */
export function SecretDialog({
  asks,
  system,
  busy,
  onClose,
  onUse,
}: {
  asks: string[];
  system: string;
  busy: boolean;
  onClose: () => void;
  onUse: (secret: string) => void;
}) {
  const [answers, setAnswers] = useState<string[]>([]);
  const all = asks.map((_, i) => answers[i]?.trim() ?? '');
  return (
    <Dialog
      title={asks.length > 1 ? `Sign-in for ${system}` : `${asks[0]} for ${system}`}
      onClose={onClose}
      foot={
        <span className="end">
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={busy} disabled={!all.every(Boolean)} onClick={() => onUse(all.join('\n'))}>
            Use it
          </Button>
        </span>
      }
    >
      {asks.map((ask, i) => (
        <Field key={ask} label={ask}>
          <input
            className="input"
            // The first of several answers is a name, which nobody has to hide.
            type={i === 0 && asks.length > 1 && !/key|token|secret/i.test(ask) ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            value={answers[i] ?? ''}
            onChange={(e) => setAnswers((a) => asks.map((_, at) => (at === i ? e.target.value : (a[at] ?? ''))))}
          />
        </Field>
      ))}
      <p className="small muted">
        {asks.length > 1 ? 'They go' : 'It goes'} straight to your gateway. The Studio doesn't store or show{' '}
        {asks.length > 1 ? 'them' : 'it'} again.
      </p>
    </Dialog>
  );
}

const CAPITALS = /\b(ai|api|bi|cms|crm|db|erp|eu|hcm|hr|id|it|itsm|ms|po|qa|sap|sql|uk|us)\b/gi;

/** "microsoft-learn_mcp-server" or "hr-crm.contoso.com" becomes something a person would write. */
export function niceName(server: string, url: string): string {
  const source =
    server || (URL.canParse(url) ? new URL(url).hostname.replace(/^(www|api|mcp)\./, '').split('.')[0]! : '');
  const words = source
    .replace(/[-_.]+/g, ' ')
    // Agent 365 puts "ext" in front of everything that isn't Microsoft's own.
    .replace(/\b(mcp|server|api|ext)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const name = words || source;
  const written = name.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(CAPITALS, (w) => w.toUpperCase());
  return (/[A-Z]/.test(name) ? name : written).slice(0, 60);
}

const firstSentence = (text: string) => (text.split(/(?<=[.!?])\s/)[0] ?? '').slice(0, 300);
