import { ManagedIdentityCredential } from '@azure/identity';
import {
  type CallRoute,
  type Cause,
  CONNECTION_HEADER,
  type Exchange,
  type Fetch,
  type Header,
  PROGRAM_HEADER,
  type Step,
  STOPPED,
} from '@studio/core';
import type { Config } from '../config.ts';
import { Problem } from '../problem.ts';

/** One stage of a call: when it began, counted from the start of the call, and how long it took. */
export interface CallStage {
  id: 'gateway' | 'before' | 'system' | 'after';
  from: number;
  ms: number;
  verdict: 'allowed' | 'stopped' | '';
}

export interface ToolCall {
  id: string;
  /** Where the call is in the gateway's log: its trace, and its own request in it. */
  trace: string;
  request: string;
  at: string;
  /** Name of the tool server on the gateway. */
  server: string;
  tool: string;
  person: { id: string; name: string };
  app: { id: string; name: string };
  outcome: 'ok' | 'stopped' | 'failed';
  /** Why it was stopped. Empty for every other call. */
  cause: Cause | '';
  reason: string;
  ms: number;
  stages: CallStage[];
}

/** How many calls one tool server had in one hour, for each outcome. */
export interface CallTotal {
  at: string;
  server: string;
  outcome: ToolCall['outcome'];
  cause: Cause | '';
  count: number;
}

/** The latest calls one by one, and a count of every call. */
export interface CallLog {
  latest: ToolCall[];
  totals: CallTotal[];
}

/**
 * The gateway logs a call as a tree: the request, its steps, the run of the tool, and the checks around it. This
 * gathers each tree into one row. It starts from the request, because the gateway takes over the caller's trace ID, so
 * one trace can hold several calls. What the gateway sends out after the first check is the system's part.
 *
 * A program that is refused while it connects tries again and again without naming a tool, so those attempts count once
 * a minute. The answer holds the latest calls, and rows that only count.
 */
const CALLS = `let Spans = materialize(OTelSpans
| where TimeGenerated > ago(HOURSh)
| project Id = SpanId, In = ParentSpanId, Trace = TraceId, At = TimeGenerated, Name, Kind, Ms = DurationMs, Route = tostring(Attributes["http.route"]),
    Http = toint(Attributes["http.response.status_code"]), Method = tostring(Attributes["mcp.method.name"]),
    Tool = tostring(Attributes["gen_ai.tool.name"]), Error = tostring(Attributes["error.type"]),
    Person = tostring(Attributes["azure.ai_gateway.identity.claims.oid"]), App = tostring(Attributes["azure.ai_gateway.identity.claims.azp"]),
    Verdict = tostring(Attributes["azure.ai_gateway.tool_threat_protection.decision"]));
let Asked = Spans | where Route has "/toolservers/" and Route !has "-inspect/" | project Request = Id, Trace, At, Ms, Route, Http, Person, App;
let Steps = Spans | where Name in ("inbound", "backend") | project Step = Id, Request = In;
let Ran = Spans | where Kind == "Server" and Method == "tools/call" | project Run = Id, Step = In, Tool, Error | join kind=inner Steps on Step | project Request, Run, Tool, Error;
let Named = Spans | where Name startswith "policy " and isnotempty(Tool) | project Step = In, Tool | join kind=inner Steps on Step | summarize Named = take_any(Tool) by Request;
let Before = Spans | where Name == "tool threat protection pre" | summarize BeforeAt = min(At), BeforeMs = sum(Ms), Before = take_any(Verdict) by Run = In;
let After = Spans | where Name == "tool threat protection post" | summarize AfterAt = min(At), AfterMs = sum(Ms), After = take_any(Verdict) by Run = In;
let System = Spans | where Kind == "Client" | project Run = In, At, Ms | join kind=leftouter Before on Run | where isnull(BeforeAt) or At > BeforeAt | summarize SystemAt = min(At), SystemMs = sum(Ms) by Run;
let Calls = materialize(Asked
| join kind=leftouter Ran on Request
| where isnotempty(Tool) or Http in (403, 429, 503)
| join kind=leftouter Named on Request
| join kind=leftouter Before on Run
| join kind=leftouter System on Run
| join kind=leftouter After on Run
| extend Id = iff(isempty(Run), Request, Run)
| extend Once = iff(isempty(Tool) and isempty(Named), strcat(Route, Person, App, Http, bin(At, 1m)), Id)
| summarize arg_min(At, *) by Once);
union
    (Calls | top 200 by At desc
    | project Id, Trace, Request, At, Ms, Route, Http, Person, App, Tool, Named, Error, SystemAt, SystemMs, BeforeAt, BeforeMs, Before, AfterAt, AfterMs, After),
    (Calls | summarize Count = count() by Route, At = bin(At, 1h), Http, Error, Before, After)
| order by At desc`;

/**
 * Calls through API Management, which keeps its own log. So they come from the systems that send their traces here. The
 * gateway names its own address and the program in two headers. A call that it refused never got that far.
 */
const PASSED = `let Calls = materialize(OTelSpans
| where TimeGenerated > ago(HOURSh) and Kind == "Server" and tostring(Attributes["mcp.method.name"]) == "tools/call"
| extend Server = extract("/([a-z0-9-]+)", 1, tostring(Attributes["http.request.header.${CONNECTION_HEADER}"]))
| where isnotempty(Server)
| project Id = SpanId, Trace = TraceId, Request = SpanId, At = TimeGenerated, Ms = DurationMs, Route = strcat("/toolservers/", Server, "/"),
    Http = toint(Attributes["http.response.status_code"]), Tool = tostring(Attributes["gen_ai.tool.name"]), Person = tostring(Attributes["enduser.id"]),
    App = extract("[0-9a-f-]{36}", 0, tostring(Attributes["http.request.header.${PROGRAM_HEADER}"]))
| extend SystemAt = At, SystemMs = Ms);
union (Calls | top 200 by At desc), (Calls | summarize Count = count() by Route, At = bin(At, 1h), Http)
| order by At desc`;

/**
 * Tool calls that reached a system without passing the customer's gateway. The system reports them itself, so this
 * covers any system that sends its OpenTelemetry traces to the same log.
 */
const ARRIVALS = `let Gateway = OTelSpans | where TimeGenerated > ago(HOURSh) and ServiceName == "apim-gateway" | distinct TraceId;
OTelSpans
| where TimeGenerated > ago(HOURSh) and Kind == "Server" and ServiceName != "apim-gateway"
| where tostring(Attributes["server.address"]) == "HOST" and tostring(Attributes["url.path"]) == "PATH"
| where tostring(Attributes["mcp.method.name"]) == "tools/call"
| where isempty(tostring(Attributes["http.request.header.${CONNECTION_HEADER}"]))
| join kind=leftanti Gateway on TraceId
| top 25 by TimeGenerated desc
| project Id = SpanId, Trace = TraceId, At = TimeGenerated, Ms = DurationMs, Http = toint(Attributes["http.response.status_code"]),
    Tool = tostring(Attributes["gen_ai.tool.name"]), Person = tostring(Attributes["enduser.id"]), App = tostring(Attributes["oauth.client_id"])`;

const text = (row: Record<string, unknown>, name: string) => String(row[name] ?? '');
const serverOf = (row: Record<string, unknown>) => /\/toolservers\/([^/]+)/i.exec(text(row, 'Route'))?.[1] ?? '';
const unapproved = (row: Record<string, unknown>) => /UnknownTool/i.test(text(row, 'Error'));
const against = (verdict: string) => verdict !== '' && verdict !== 'Allowed';

function causeOf(row: Record<string, unknown>): Cause | '' {
  if (against(text(row, 'Before')) || against(text(row, 'After'))) return 'content';
  if (unapproved(row)) return 'unapproved';
  return ({ 403: 'access', 429: 'limit', 503: 'resting' } as const)[Number(row.Http ?? 200)] ?? '';
}

function outcomeOf(row: Record<string, unknown>): ToolCall['outcome'] {
  if (causeOf(row)) return 'stopped';
  return text(row, 'Error') || Number(row.Http ?? 200) >= 400 ? 'failed' : 'ok';
}

/** Splits the log's answer into calls and counts. */
export function readCalls(rows: Record<string, unknown>[]): CallLog {
  const counts = (row: Record<string, unknown>) => Number(row.Count ?? 0) > 0;
  return {
    latest: rows.filter((row) => !counts(row)).map(readCall),
    totals: rows.filter(counts).map((row) => ({
      at: text(row, 'At'),
      server: serverOf(row),
      outcome: outcomeOf(row),
      cause: causeOf(row),
      count: Number(row.Count),
    })),
  };
}

export function readCall(row: Record<string, unknown>): ToolCall {
  const start = Date.parse(text(row, 'At'));
  const ms = Math.round(Number(row.Ms ?? 0));
  const stage = (id: CallStage['id'], name: string, verdict = ''): CallStage[] => {
    const at = Date.parse(text(row, `${name}At`));
    if (Number.isNaN(at)) return [];
    return [
      {
        id,
        from: Math.max(0, at - start),
        ms: Math.round(Number(row[`${name}Ms`] ?? 0)),
        verdict: !verdict ? '' : against(verdict) ? 'stopped' : 'allowed',
      },
    ];
  };
  const later = [
    ...stage('before', 'Before', text(row, 'Before')),
    ...stage('system', 'System'),
    ...stage('after', 'After', text(row, 'After')),
  ];

  const outcome = outcomeOf(row);
  const cause = causeOf(row);
  const reason = cause ? STOPPED[cause].long : outcome === 'failed' ? 'The system reported a problem.' : '';
  // A tool that never ran is recorded under its published name, which starts with the connection's namespace.
  const refused = cause === 'unapproved' || cause === 'resting';
  const published = text(row, 'Named') || (refused ? text(row, 'Tool') : '');
  const ran = text(row, 'Tool') && !refused;
  return {
    id: text(row, 'Id'),
    trace: text(row, 'Trace'),
    request: text(row, 'Request'),
    at: text(row, 'At'),
    server: serverOf(row),
    tool: ran ? text(row, 'Tool') : published.replace(/^[a-z][a-z0-9]{1,19}_/, ''),
    person: { id: text(row, 'Person'), name: '' },
    app: { id: text(row, 'App'), name: '' },
    outcome,
    cause,
    reason,
    ms,
    // Where only the system says something about a call, nobody knows how long the gateway took.
    stages:
      later[0]?.from === 0
        ? later
        : [{ id: 'gateway', from: 0, ms: Math.min(ms, later[0]?.from ?? ms), verdict: '' }, ...later],
  };
}

interface Span {
  id: string;
  parent: string;
  at: number;
  name: string;
  kind: string;
  ms: number;
  service: string;
  read: (name: string) => string;
  headers: (kind: 'request' | 'response') => Header[];
}

/** An attribute as people would write it. Azure Monitor hands back a list of values as text, such as ["a","b"]. */
function plain(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ');
  const written = String(value ?? '');
  if (!/^\[".*"\]$/s.test(written)) return written;
  try {
    return (JSON.parse(written) as string[]).join(', ');
  } catch {
    return written;
  }
}

function readSpan(row: Record<string, unknown>): Span {
  const raw = row.Attributes;
  const attributes = (typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw ?? {})) as Record<string, unknown>;
  const read = (name: string) => plain(attributes[name]);
  return {
    id: text(row, 'Id'),
    parent: text(row, 'In'),
    at: Date.parse(text(row, 'At')),
    name: text(row, 'Name'),
    kind: text(row, 'Kind'),
    ms: Math.max(1, Math.round(Number(row.Ms ?? 0))),
    service: text(row, 'Service'),
    read,
    headers(kind) {
      const prefix = `http.${kind}.header.`;
      const names = Object.keys(attributes).filter((name) => name.startsWith(prefix));
      return names.map((name) => ({ name: name.slice(prefix.length), value: read(name) }));
    },
  };
}

const callerOf = (s: Span, person: string, app: string, permission: string) =>
  s.read(person)
    ? {
        person: { id: s.read(person), name: '' },
        app: { id: s.read(app), name: '' },
        permission: s.read(permission),
      }
    : null;

const urlOf = (s: Span, path: string) => {
  const port = s.read('server.port');
  return `${s.read('url.scheme')}://${s.read('server.address')}${port && port !== '443' ? `:${port}` : ''}${path}`;
};

/**
 * The address that a request came from. Azure Monitor empties its own field for it, for privacy, but keeps the header.
 * Its last entry is the one that the system's front door added. A caller can make up the ones before it.
 */
const cameFrom = (s: Span) =>
  s.read('client.address') || (s.read('http.request.header.x-forwarded-for').split(',').pop() ?? '').trim();

/** What a system wrote down about a request that reached it. */
const receivedBy = (s: Span): Pick<Exchange, 'caller' | 'capture'> => ({
  caller: callerOf(s, 'enduser.id', 'oauth.client_id', 'enduser.scope'),
  capture: {
    by: 'receiver',
    from: cameFrom(s),
    request: s.headers('request'),
    response: s.headers('response'),
  },
});

/**
 * Finds every HTTP request of one call in its trace. The gateway records what it sends. A system that adds its own side
 * to the trace, under OpenTelemetry's names, records what arrived: its entry hangs under the gateway's request. A call
 * that never passed the gateway has the system's entry only.
 */
export function readRoute(rows: Record<string, unknown>[], wanted = ''): CallRoute {
  const spans = rows.map(readSpan);
  const byId = new Map(spans.map((s) => [s.id, s]));
  const asked = spans.filter((s) => s.kind === 'Server' && s.read('http.route').includes('/toolservers/'));
  const request = asked.find((s) => s.id === wanted) ?? asked.at(-1);
  if (!request) {
    const arrived = spans.filter((s) => s.kind === 'Server' && s.read('server.address'));
    const call = arrived.find((s) => s.id === wanted) ?? arrived.at(-1);
    if (!call) return { found: false, exchanges: [] };
    const system: Exchange = {
      id: call.id,
      point: 'system',
      method: call.read('http.request.method'),
      url: urlOf(call, call.read('url.path')),
      status: Number(call.read('http.response.status_code')) || 0,
      at: 0,
      ms: call.ms,
      purpose: call.read('mcp.method.name'),
      verdict: '',
      ...receivedBy(call),
      steps: [],
    };
    const header = (name: string) => call.read(`http.request.header.${name}`);
    if (!header(CONNECTION_HEADER)) return { found: true, exchanges: [system] };
    // API Management let it through. What it said about the call on the way is all that anybody here knows of that.
    const front = {
      ...system,
      id: `${call.id}-in`,
      point: 'in' as const,
      url: `https://${header(CONNECTION_HEADER)}`,
      caller: callerOf(call, 'enduser.id', `http.request.header.${PROGRAM_HEADER}`, ''),
      capture: null,
    };
    return { found: true, exchanges: [front, system] };
  }

  const above = (s: Span): Span[] => {
    const parent = byId.get(s.parent);
    return parent ? [parent, ...above(parent)] : [];
  };
  const own = spans.filter((s) => above(s).includes(request));
  const sent = own.filter((s) => s.kind === 'Client' && s.service === request.service && s.read('http.request.method'));
  const exchanges = sent.map((s): Exchange => {
    const parents = above(s);
    const check = parents.find((p) => p.name.startsWith('tool threat protection'));
    const decision = check?.read('azure.ai_gateway.tool_threat_protection.decision') ?? '';
    const arrival = own.find((o) => o.parent === s.id && o.service !== request.service);
    const runs = parents[0]?.kind === 'Client' && parents[0].name.startsWith('tools/call');
    return {
      id: s.id,
      point: !check ? 'system' : check.name.endsWith('pre') ? 'before' : 'after',
      method: s.read('http.request.method'),
      url: urlOf(s, s.read('url.path')),
      status: Number(s.read('http.response.status_code')) || 0,
      at: s.at - request.at,
      ms: s.ms,
      purpose: check ? 'Safety check' : arrival?.read('mcp.method.name') || (runs ? 'tools/call' : ''),
      verdict: !decision ? '' : against(decision) ? 'stopped' : 'allowed',
      ...(arrival ? receivedBy(arrival) : { caller: null, capture: null }),
      steps: [],
    };
  });
  const claim = 'azure.ai_gateway.identity.claims.';
  return {
    found: true,
    exchanges: [
      {
        id: request.id,
        point: 'in',
        method: request.read('http.request.method'),
        url: urlOf(request, request.read('http.route')),
        status: Number(request.read('http.response.status_code')) || 0,
        at: 0,
        ms: request.ms,
        purpose: 'tools/call',
        verdict: '',
        caller: callerOf(request, `${claim}oid`, `${claim}azp`, ''),
        capture: null,
        steps: own.filter((s) => s.name.startsWith('policy ')).map(ruleOf),
      },
      ...exchanges.toSorted((a, b) => a.at - b.at),
    ],
  };
}

/** A policy as the gateway applied it: its settings, or the reason why it stopped the call. */
function ruleOf(s: Span): Step {
  const reason = s.read('error.type');
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(s.read('azure.ai_gateway.policy.configuration')) as Record<string, unknown>;
  } catch {
    // A policy without settings that can be read still counts.
  }
  const words = Object.entries(settings).filter(([name]) => name !== 'type' && name !== 'scope');
  return {
    name: s.name.slice('policy '.length),
    detail: reason
      ? `Stopped the call: ${reason}`
      : words.map(([name, value]) => `${name}: ${String(value)}`).join(', '),
  };
}

export class Telemetry {
  private readonly config: Config;
  private readonly credential: ManagedIdentityCredential;

  constructor(config: Config) {
    this.config = config;
    this.credential = new ManagedIdentityCredential({ clientId: config.identityClientId });
  }

  /** Tool calls that passed through a gateway. Holds who, what and when, never the values that were sent. */
  async calls(hours: number): Promise<CallLog> {
    const span = String(Math.trunc(hours));
    const logs = await Promise.all([CALLS, PASSED].map((query) => this.ask(query.replace('HOURS', span))));
    const [own, passed] = logs.map(readCalls) as [CallLog, CallLog];
    return {
      latest: [...own.latest, ...passed.latest].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200),
      totals: [...own.totals, ...passed.totals],
    };
  }

  /** Tool calls that reached a system without passing the gateway, as the system itself reported them. */
  async arrivals(system: string, hours: number): Promise<ToolCall[]> {
    if (!URL.canParse(system)) return [];
    const { hostname, pathname } = new URL(system);
    // Both go into a query, so only plain characters may pass.
    if (!/^[a-z0-9.-]+$/i.test(hostname) || !/^[a-z0-9/._~-]*$/i.test(pathname)) return [];
    const query = ARRIVALS.replaceAll('HOURS', String(Math.trunc(hours)))
      .replace('HOST', hostname)
      .replace('PATH', pathname);
    return (await this.ask(query)).map((row) => {
      const failed = Number(row.Http ?? 200) >= 400;
      const ms = Math.max(1, Math.round(Number(row.Ms ?? 0)));
      return {
        id: text(row, 'Id'),
        trace: text(row, 'Trace'),
        request: text(row, 'Id'),
        at: text(row, 'At'),
        server: '',
        tool: text(row, 'Tool'),
        person: { id: text(row, 'Person'), name: '' },
        app: { id: text(row, 'App'), name: '' },
        outcome: failed ? 'failed' : 'ok',
        cause: '',
        reason: failed ? 'The system reported a problem.' : '',
        ms,
        stages: [{ id: 'system', from: 0, ms, verdict: '' }],
      };
    });
  }

  /** One call, request by request. */
  async route(trace: string, request: string): Promise<CallRoute> {
    if (!/^[0-9a-f]{32}$/.test(trace)) throw new Problem(400, 'invalid', "That isn't the ID of a call.");
    const rows = await this.ask(`OTelSpans
| where TraceId == "${trace}"
| project Id = SpanId, In = ParentSpanId, At = TimeGenerated, Name, Kind, Ms = DurationMs, Service = ServiceName, Attributes
| order by At asc
| take 500`);
    return readRoute(rows, request);
  }

  private async ask(query: string): Promise<Record<string, unknown>[]> {
    if (!this.config.logWorkspaceId) return [];
    const { token } = await this.credential.getToken('https://api.loganalytics.io/.default');
    const response = await fetch(
      `https://api.loganalytics.azure.com/v1/workspaces/${this.config.logWorkspaceId}/query`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          // Without this, the service repeats an earlier answer for two minutes. A call is in the log after ten seconds.
          'cache-control': 'max-age=3',
        },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    const body = (await response.json().catch(() => ({}))) as {
      tables?: { columns: { name: string }[]; rows: unknown[][] }[];
      error?: { message?: string; innererror?: { message?: string } };
    };
    if (!response.ok) {
      // The table appears with the first call, so a new gateway simply has nothing to show yet.
      if (/OTelSpans|SEM0100|Failed to resolve table/i.test(JSON.stringify(body.error ?? ''))) return [];
      throw new Problem(502, 'logs', "The gateway's activity log didn't answer. Try again in a minute.");
    }
    const table = body.tables?.[0];
    return (table?.rows ?? []).map((row) =>
      Object.fromEntries(table!.columns.map((column, i) => [column.name, row[i]])),
    );
  }
}

export interface RegistryServer {
  name: string;
  title: string;
  description: string;
  url: string;
  publisher: string;
  version: string;
  website: string;
}

interface RegistryEntry {
  server?: {
    name?: string;
    title?: string;
    description?: string;
    version?: string;
    websiteUrl?: string;
    remotes?: { type?: string; url?: string }[];
  };
}

/** Searches the public MCP registry for servers that Copilot can reach over the internet. */
export async function searchRegistry(fetch: Fetch, query: string): Promise<RegistryServer[]> {
  const term = query.trim().slice(0, 80);
  if (term.length < 3) return [];
  const url = `https://registry.modelcontextprotocol.io/v0.1/servers?search=${encodeURIComponent(term)}&version=latest&limit=50`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok)
    throw new Problem(502, 'registry', "The public MCP registry didn't answer. Try again, or paste the address.");
  const { servers = [] } = (await response.json()) as { servers?: RegistryEntry[] };
  return servers.flatMap(({ server }) => {
    const remote = server?.remotes?.find(
      (r) => r.type === 'streamable-http' && r.url?.startsWith('https://') && !r.url.includes('{'),
    );
    if (!server?.name || !remote?.url) return [];
    return [
      {
        name: server.name,
        title: server.title || (server.name.split('/').pop() ?? server.name),
        description: server.description ?? '',
        url: remote.url,
        publisher: server.name.split('/')[0]?.split('.').reverse().join('.') ?? '',
        version: server.version ?? '',
        website: server.websiteUrl ?? '',
      },
    ];
  });
}
