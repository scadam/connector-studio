import { ArrowLeft20Regular, ArrowRight20Regular, Checkmark20Regular, Dismiss20Regular } from '@fluentui/react-icons';
import {
  azureGateway,
  checkConnection,
  type Connection,
  ConnectionInput,
  count,
  GATEWAY_FACTS,
  gatewayKind,
  isAgent365,
  isOwnGateway,
  isPublished,
  nameInAgent365,
  type OpenApiDiscovery,
  PATH_FACTS,
  type PathId,
  recommendPaths,
  Rules,
  selfApproval,
  slugify,
  suitTools,
} from '@studio/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Flow } from '../components/flow.tsx';
import { toast } from '../components/toast.tsx';
import { Button, Dialog, Field, Loading, Name } from '../components/ui.tsx';
import { api, type Etag, type Gateway } from '../lib/api.ts';
import { messageOf, setQuery, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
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
  state: 'idle' | 'checking' | 'ready' | 'sign-in' | 'unreachable' | 'not-mcp' | 'failed';
  message: string;
  warnings: string[];
  /** What still stands in the way of a system that is registered in Agent 365, and where a person clears it. */
  needs?: string;
  link?: string;
}

/** What is known before anybody typed anything: an address, or a whole entry of the list of systems. */
interface Known {
  url: string;
  name: string;
  kind: 'mcp' | 'openapi';
  publisher: string;
  about: string;
  /** The list of systems says that people have to sign in, even if the server doesn't ask at first. */
  guarded: boolean;
}

const blank = ({ url, name, kind, publisher, about }: Known): Draft => {
  const draft = ConnectionInput.parse({
    displayName: 'New',
    description: about,
    system: { kind, url: 'https://placeholder.invalid', publisher, source: publisher ? 'catalog' : 'url' },
  });
  // The address of an API's description isn't where the API runs. Reading the description tells.
  return { ...draft, displayName: name, system: { ...draft.system, url: kind === 'mcp' ? url : '' } };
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
const fitsPath = (path: PathId, registered: boolean | null | undefined) =>
  typeof registered !== 'boolean' || registered === (path === 'registered');

const targetFor = (g: Gateway, name: string): Draft['gateway'] => ({
  id: g.id,
  name: g.name,
  kind: g.kind,
  hostname: g.hostname,
  server: slugify(name || 'connection'),
  namespace: namespaceFor(name),
});

/** Five short steps that turn an address into a governed connection. */
export function Connect() {
  const [params, setParams] = useSearchParams();
  const editing = params.get('id');
  const existing = useQuery(editing ? `connection-${editing}` : null, () => api.connection(editing!));
  if (editing && !existing.data) return <Loading label="Opening the connection" />;
  return (
    <Wizard
      key={editing ?? 'new'}
      start={existing.data ?? null}
      known={{
        url: params.get('url') ?? '',
        name: (params.get('name') ?? '').slice(0, 60),
        kind: params.get('kind') === 'api' ? 'openapi' : 'mcp',
        publisher: (params.get('publisher') ?? '').slice(0, 120),
        about: (params.get('about') ?? '').slice(0, 1000),
        guarded: params.has('guarded'),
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
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(() => (start ? ConnectionInput.parse(start) : blank(known)));
  const [saved, setSaved] = useState(start);
  const [spec, setSpec] = useState('');
  const [finding, setFinding] = useState<Finding>({ state: 'idle', message: '', warnings: [] });
  const [asking, setAsking] = useState<'publish' | 'inspect' | null>(null);
  const [touchedPath, setTouchedPath] = useState(Boolean(start));
  const dirty = useRef(false);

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
  const advice = useMemo(() => recommendPaths(complete, rules, registered), [complete, rules, registered]);
  const checks = useMemo(() => checkConnection(complete, rules, others), [complete, rules, others]);

  // Follow the advice until the person picks a path themselves.
  const best = advice[0]?.path;
  useEffect(() => {
    if (!touchedPath && best && best !== draft.path) {
      setDraft((d) => ({ ...d, path: best, tools: suitTools(d.tools, { ...d, path: best }) }));
    }
  }, [best, touchedPath, draft.path]);

  // A gateway path needs a gateway, so start with the one that setup created.
  const { path, gateway } = draft;
  const usable = useMemo(
    () =>
      (gateways.data ?? []).filter(
        (g) =>
          g.governable &&
          g.hostname &&
          (g.kind === 'ai-gateway' || draft.signIn.kind === 'none') &&
          fitsPath(path, g.registered),
      ),
    [gateways.data, draft.signIn.kind, path],
  );
  const loaded = gateways.data !== undefined;
  useEffect(() => {
    if (!loaded) return;
    // A gateway of another vendor stays, for as long as the path can have it.
    const named = gateway?.kind === 'other' && isOwnGateway(path);
    if (named && (path === 'gateway' || GATEWAY_FACTS[gatewayKind(gateway)].registers)) return;
    const valid = usable.find((g) => g.id === azureGateway({ gateway })?.id);
    const pick =
      valid ??
      usable.find((g) => g.id === config.defaultGatewayId) ??
      usable.find((g) => g.kind === 'ai-gateway') ??
      usable[0];
    const before = saved && valid ? azureGateway(saved) : null;
    const target =
      isOwnGateway(path) && pick ? (before?.id === pick.id ? before : targetFor(pick, draft.displayName)) : null;
    if (JSON.stringify(target) !== JSON.stringify(gateway)) setDraft((d) => ({ ...d, gateway: target }));
  }, [loaded, usable, path, gateway, draft.displayName, saved, config.defaultGatewayId]);

  const check = useCallback(
    async (token = '') => {
      const address = draft.system.url.trim();
      setFinding({ state: 'checking', message: '', warnings: [] });
      try {
        const found = await api.discover(address, token);
        const { offers } = found.signIn;
        const asksLater = offers !== null && known.guarded && address === known.url;
        const signIn = asksLater ? { ...found.signIn, kind: offers } : found.signIn;
        const { outcome: state, message, needs = '', link = '' } = found;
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
          signIn: token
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

  const readApi = useCallback(
    async (input: { url?: string; content?: string }) => {
      setFinding({ state: 'checking', message: '', warnings: [] });
      try {
        const found: OpenApiDiscovery & { content: string } = await api.readApi(input);
        setSpec(found.content);
        setFinding({
          state: 'ready',
          message: `Read ${count(found.tools.length, 'operation')} from OpenAPI ${found.format}.`,
          warnings: found.warnings,
        });
        change((d) => ({
          displayName: d.displayName || found.title.slice(0, 60),
          system: {
            ...d.system,
            kind: 'openapi',
            url: found.baseUrl || d.system.url,
            specUrl: input.url ?? '',
            reachable: 'internet',
            serverVersion: found.version,
          },
          signIn: { ...d.signIn, ...found.signIn, evidence: ['The API description says how it signs in.'] },
          tools: found.tools,
        }));
      } catch (error) {
        setFinding({ state: 'failed', message: messageOf(error), warnings: [] });
      }
    },
    [change],
  );

  // Arriving with an address means the person already pressed Connect.
  const started = useRef(false);
  const { url, kind } = known;
  useEffect(() => {
    if (started.current || start || !url) return;
    started.current = true;
    const open = async () => {
      if (kind === 'mcp') return check();
      // On a PC, the Studio's own examples have an address that only this browser reaches.
      const local = url.startsWith(location.origin) && !url.startsWith('https:');
      return readApi(local ? { content: await (await fetch(url)).text() } : { url });
    };
    void open();
  }, [check, readApi, start, url, kind]);

  const save = async (): Promise<Etag<Connection>> => {
    const body = { ...ConnectionInput.parse(complete), ...(spec ? { spec } : {}) };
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
    (c) => (c.state === 'live' ? `${c.displayName} is live.` : 'Approved. WIQD is creating it in Agent 365.'),
  );

  const [inspect, inspecting] = useAction(
    async (secret: string) => {
      const c = await save();
      setAsking(null);
      await api.inspect(c.id, secret);
      // New access takes a moment to reach the gateway, so keep trying for a while.
      for (let attempt = 0; ; attempt++) {
        try {
          const scanned = await api.scan(c.id);
          setSaved(scanned);
          setDraft((d) => ({ ...d, tools: scanned.tools }));
          setQuery(`connection-${c.id}`, scanned);
          return scanned.tools.length;
        } catch (error) {
          if (attempt >= 18) throw error;
          await new Promise((r) => setTimeout(r, 8000));
        }
      }
    },
    (n) => `Read ${count(n, 'tool')} through your gateway. Nothing can run yet.`,
  );

  const index = STEPS.findIndex((s) => s.id === step);
  /** What the first step still needs, because every later step builds on it. */
  const missing = !URL.canParse(draft.system.url)
    ? 'Enter an address first.'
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
  const needsSecret = isPublished(draft) && ['api-key', 'oauth', 'oauth-dynamic'].includes(draft.signIn.kind);
  const stops = checks.filter((c) => c.level === 'stop').length;
  const shared = { draft: complete, change, rules, advice, checks, finding, saved, others };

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
          {step === 'system' ? <SystemStep {...shared} onCheck={check} onApi={readApi} /> : null}
          {step === 'path' ? (
            <PathStep
              {...shared}
              gateways={usable}
              registered={registered}
              loadingGateways={gateways.loading && !gateways.data}
              onPath={(next) => {
                setTouchedPath(true);
                change((d) => ({ path: next, tools: suitTools(d.tools, { ...d, path: next }) }));
              }}
              onGateway={(g) =>
                change({
                  gateway: typeof g === 'string' ? { kind: 'other', product: g } : targetFor(g, draft.displayName),
                })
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
              onInspect={() => (needsSecret ? setAsking('inspect') : void inspect(''))}
            />
          ) : null}
          {step === 'review' ? <ReviewStep {...shared} alone={canPublish} onStep={onStep} /> : null}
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
                {step === 'path' ? advice.find((a) => a.path === draft.path)?.reasons[0] : PATH_FACTS[draft.path].line}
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
            <Button onClick={() => go(index + 1)}>
              Continue <ArrowRight20Regular />
            </Button>
          )}
        </span>
      </footer>

      {asking ? (
        <SecretDialog
          kind={draft.signIn.kind}
          system={draft.displayName}
          busy={publishing || inspecting}
          onClose={() => setAsking(null)}
          onUse={(secret) => void (asking === 'publish' ? publish(secret) : inspect(secret))}
        />
      ) : null}
    </div>
  );
}

export function SecretDialog({
  kind,
  system,
  busy,
  onClose,
  onUse,
}: {
  kind: string;
  system: string;
  busy: boolean;
  onClose: () => void;
  onUse: (secret: string) => void;
}) {
  const [secret, setSecret] = useState('');
  const word = kind === 'api-key' ? 'API key' : 'Client secret';
  return (
    <Dialog
      title={`${word} for ${system}`}
      onClose={onClose}
      foot={
        <span className="end">
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={busy} disabled={!secret.trim()} onClick={() => onUse(secret.trim())}>
            Use it
          </Button>
        </span>
      }
    >
      <Field label={word} hint="It goes straight to your gateway. The Studio doesn't store or show it again.">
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
