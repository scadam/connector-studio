import type {
  CopilotRun,
  Readiness,
  Action,
  AuditEntry,
  CallRoute,
  Cause,
  Connection,
  ConnectionInput,
  Demo,
  DemoAnswer,
  DemoData,
  DemoSummary,
  Job,
  McpDiscovery,
  OpenApiDiscovery,
  DemoWay,
  Piece,
  Plugin,
  PluginInput,
  PortalNews,
  PublishedAddresses,
  RouteFacts,
  Rules,
  Sent,
  Vendor,
  Visit,
  VisitStart,
  Workspace,
  WorkspaceInput,
} from '@studio/core';
import { isReady, isInAgent365, systemScope } from '@studio/core';
import { getToken, signInAgain, tokenForSystem } from './auth.ts';
import { chosen } from './chosen.ts';
import { answeredBy } from './version.ts';

export type Etag<T> = T & { etag?: string };
export type Right = 'view' | 'build' | 'approve' | 'admin';

export interface SignInConfig {
  mode: 'azure' | 'sample';
  version: string;
  tenantId: string;
  clientId: string;
}

export interface Settings {
  exchangeClientId: string;
  copilotClientId: string;
  defaultGatewayId: string;
  /** Whether this tenant's network reaches into Cowork's own environment. */
  extended: boolean;
  /** Whether WIQD may create connections that Microsoft runs. */
  managed: boolean;
  /** Whether the Studio may use and build servers in Agent 365, and in which environment of Power Platform. */
  agent365: boolean;
  agentEnvironmentId: string;
  /** Which gateways of other vendors setup runs in front of the demo systems. */
  vendors: Vendor[];
  /** Where demo systems run, if anywhere, and the permission that reading their records takes. */
  demos: { public: boolean; private: boolean; scope: string };
}

export type Config = SignInConfig & Settings;

export interface Me {
  id: string;
  name: string;
  upn: string;
  rights: Right[];
}

/** WIQD's own sign-in, which the Studio needs to deploy plugins: whether it has one, whose it is, and until when. */
export interface Deployment {
  ready: boolean;
  account: string;
  by: string;
  at: string;
  until: string;
  /** What a person runs to get one, one after the other. */
  commands: string[];
}

export interface Overview {
  connections: Etag<Connection>[];
  plugins: Etag<Plugin>[];
  workspaces: Etag<Workspace>[];
  jobs: Job[];
  recent: AuditEntry[];
  deployment: Deployment;
}

export interface Gateway {
  id: string;
  name: string;
  kind: 'ai-gateway' | 'api-management';
  region: string;
  tier: string;
  hostname: string;
  resourceGroup: string;
  subscription: string;
  /** Whether Agent 365 could take it in. */
  governable: boolean;
  /** Whether it has. Null when this person can't see that. */
  registered?: boolean | null;
  subnet: string;
}

export interface GatewayServer {
  id: string;
  name: string;
  title: string;
  description: string;
  type: string;
  state: 'active' | 'blocked';
  tools: string[] | null;
  checks: boolean;
  url: string;
}

export interface CallOutcome {
  outcome: 'ok' | 'stopped' | 'failed';
  message: string;
  code: string;
  text: string;
  ms: number;
  sent: Sent | null;
  /** What the gateway could tell about the rest of the route right away. */
  route: CallRoute | null;
}

export type SentCall = CallOutcome & { tool: string };

/**
 * Calls that were sent from this page, by trace ID. They hold what was asked and answered, so they stay in this window
 * and are gone when it closes.
 */
export const sentCalls = new Map<string, SentCall>();

export interface CallStage {
  id: 'gateway' | 'before' | 'system' | 'after';
  from: number;
  ms: number;
  verdict: 'allowed' | 'stopped' | '';
}

export interface ToolCall {
  id: string;
  /** Where the call is in the gateway's log. */
  trace: string;
  request: string;
  at: string;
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

export interface CallLog {
  latest: ToolCall[];
  totals: CallTotal[];
}

export interface AuditRecord {
  id: string;
  at: string;
  person: string;
  operation: string;
  app: string;
  plugins: string[];
  resources: { name: string; label: string }[];
  agent: string;
  tools: { server: string; tool: string }[];
  asked: { server: string; tool: string; answer: 'open' | 'once' | 'always' }[];
  error: string;
  conversation: string;
  /** The address that the call came from, if anybody wrote it down. */
  from: string;
  tricked: boolean;
  fields: { name: string; value: string }[];
}

/** One pass that Entra gave out in the name of the signed-in person. */
export interface Pass {
  at: string;
  app: string;
  system: string;
  ok: boolean;
}

export interface AuditPage {
  state: 'running' | 'done' | 'failed';
  records: AuditRecord[];
  next: string;
}

export interface RegistryServer {
  name: string;
  title: string;
  description: string;
  url: string;
  publisher: string;
}

export interface DirectoryItem {
  id: string;
  name: string;
  detail: string;
  upn?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly data: Record<string, unknown>;
  constructor(status: number, data: Record<string, unknown>) {
    super(
      typeof data.message === 'string'
        ? data.message
        : "The Studio didn't answer. Check your connection and try again.",
    );
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof data.error === 'string' ? data.error : '';
    this.data = data;
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        // What somebody makes goes into the workspace that they look at.
        ...(method === 'POST' && chosen() ? { 'x-workspace': chosen() } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, {});
  }
  answeredBy(response.headers.get('x-studio-version'));
  if (response.status === 204) return undefined as T;
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status === 401 && typeof data.claims === 'string') {
      await signInAgain(data.claims);
      return request(method, path, body, headers);
    }
    throw new ApiError(response.status, data);
  }
  return data as T;
}

const get = <T>(path: string) => request<T>('GET', path);
const post = <T>(path: string, body: unknown = {}, headers?: Record<string, string>) =>
  request<T>('POST', path, body, headers);
const q = (value: string) => encodeURIComponent(value);

/** What still stands between the Studio and the tools of a system that is registered in Agent 365. */
export interface Hurdle {
  needs?: 'consent' | 'connect_first' | string;
  /** Where a person connects to it, once. */
  link?: string;
}

export const api = {
  me: () => get<Me>('/me'),
  settings: () => get<Settings>('/settings'),
  overview: () => get<Overview>('/overview'),

  discover: (url: string, token = '', visit?: Visit) =>
    post<McpDiscovery & Hurdle>('/discover', { url, visit }, token ? { 'x-system-token': token } : {}),
  startVisit: (url: string, own: Pick<Visit, 'clientId' | 'clientSecret'>) =>
    post<VisitStart>('/discover/visit', { url, ...own }),
  readApi: (input: { url?: string; content?: string }) =>
    post<OpenApiDiscovery & { content: string }>('/discover/api', input),
  /** What a server in Agent 365 could do with a connector, Microsoft Graph, Dataverse or a REST API. */
  actions: (kind: Piece['kind'], ref: string) => post<Action[]>('/actions', { kind, ref }),
  registry: (text: string) => get<RegistryServer[]>(`/registry?q=${q(text)}`),
  /** What the admin center and Defender have about each plugin of this Studio. */
  portals: () => get<PortalNews>('/portals'),
  /** Where the calls of Copilot come from, as Microsoft publishes it. */
  addresses: () => get<PublishedAddresses | null>('/addresses'),

  demos: () => get<DemoSummary[]>('/demos'),
  demo: (id: string) => get<Demo>(`/demos/${q(id)}`),
  connectDemo: (id: string, way: DemoWay) => post<Etag<Connection>>(`/demos/${q(id)}/connect`, way),
  demoData: (id: string, token: string) =>
    request<DemoData>('GET', `/demos/${q(id)}/data`, undefined, { 'x-system-token': token }),
  askDemo: (id: string, question: number, token: string) =>
    post<DemoAnswer>(`/demos/${q(id)}/ask`, { question }, { 'x-system-token': token }),
  resetDemo: (id: string, token: string) => post<DemoData>(`/demos/${q(id)}/reset`, {}, { 'x-system-token': token }),

  /** Where the setup's LiteLLM runs, and the key with which Agent 365 may read what it has. */
  litellm: () => get<{ url: string; key: string }>('/litellm'),

  connections: () => get<Etag<Connection>[]>('/connections'),
  connection: (id: string) => get<Etag<Connection>>(`/connections/${id}`),
  createConnection: (input: ConnectionInput & { spec?: string }) => post<Etag<Connection>>('/connections', input),
  updateConnection: (id: string, input: ConnectionInput & { spec?: string; etag?: string }) =>
    request<Etag<Connection>>('PUT', `/connections/${id}`, input),
  deleteConnection: (id: string) => request<void>('DELETE', `/connections/${id}`),
  act: (id: string, action: 'submit' | 'pause' | 'resume' | 'retire') =>
    post<Etag<Connection>>(`/connections/${id}/${action}`),
  /** A reviewer's decision about some of a connection's tools. */
  settle: (id: string, decision: 'accept' | 'refuse', tools: string[]) =>
    post<Etag<Connection>>(`/connections/${id}/${decision}`, { tools }),
  /** Reads the tools again. Some systems first want to know who asks, or need a key. */
  scan: (id: string, { token = '', secret = '', visit }: { token?: string; secret?: string; visit?: Visit } = {}) =>
    post<Etag<Connection>>(`/connections/${id}/scan`, { secret, visit }, token ? { 'x-system-token': token } : {}),
  approve: (id: string, comment = '') => post<Etag<Connection>>(`/connections/${id}/approve`, { comment }),
  sendBack: (id: string, comment: string) => post<Etag<Connection>>(`/connections/${id}/return`, { comment }),
  publish: (id: string, secret = '') => post<Etag<Connection>>(`/connections/${id}/publish`, { secret }),
  /** Gets a server in Agent 365 ready: builds or registers it, and lets the Studio use it. */
  openServer: (id: string) => post<Job>(`/connections/${id}/open`),
  /** Looks whether an administrator has approved a registered system since. */
  approved: (id: string) => post<Etag<Connection>>(`/connections/${id}/opened`),
  inspect: (id: string, secret = '') => post<object>(`/connections/${id}/inspect`, { secret }),
  /** Calls a tool. A system that the Studio holds no sign-in for gets the person's own token, once. */
  async call(id: string, tool: string, args: Record<string, unknown>, confirmed: boolean, token = '') {
    const own = token ? { 'x-system-token': token } : undefined;
    const outcome = await post<CallOutcome>(`/connections/${id}/call`, { tool, args, confirmed }, own);
    if (outcome.sent) sentCalls.set(outcome.sent.trace, { ...outcome, tool });
    return outcome;
  },
  history: (id: string) => get<AuditEntry[]>(`/connections/${id}/history`),
  plan: (id: string) => get<{ resources: { title: string; path: string; body: unknown }[] }>(`/connections/${id}/plan`),

  plugins: () => get<Etag<Plugin>[]>('/plugins'),
  plugin: (id: string) => get<Etag<Plugin>>(`/plugins/${id}`),
  createPlugin: (input: PluginInput) => post<Etag<Plugin>>('/plugins', input),
  updatePlugin: (id: string, input: PluginInput & { etag?: string }) =>
    request<Etag<Plugin>>('PUT', `/plugins/${id}`, input),
  deletePlugin: (id: string) => request<void>('DELETE', `/plugins/${id}`),
  runPlugin: (id: string, action: 'package' | 'deploy' | 'withdraw') => post<Job>(`/plugins/${id}/${action}`),
  portable: (id: string) => get<Record<string, string>>(`/plugins/${id}/portable`),
  jobs: () => get<Job[]>('/jobs'),
  /** Gives WIQD its own sign-in. Whoever does that agrees to WIQD's terms. */
  signWiqdIn: (signIn: string) => request<Deployment>('PUT', '/deployment', { signIn, terms: true }),

  createWorkspace: (input: WorkspaceInput) => post<Etag<Workspace>>('/workspaces', input),
  updateWorkspace: (id: string, input: WorkspaceInput & { etag?: string }) =>
    request<Etag<Workspace>>('PUT', `/workspaces/${id}`, input),
  /** Puts connections that exist into a workspace. Nothing gets copied. */
  addToWorkspace: (id: string, connections: string[]) =>
    post<Etag<Workspace>>(`/workspaces/${id}/add`, { connections }),
  deleteWorkspace: (id: string) => request<void>('DELETE', `/workspaces/${id}`),
  /** For the builder, which makes requests of all kinds. */
  send: request,

  rules: () => get<Rules>('/rules'),
  setRules: (rules: Rules) => request<Rules>('PUT', '/rules', rules),
  activity: () => get<AuditEntry[]>('/activity'),
  calls: (hours: number) => get<CallLog>(`/calls?hours=${hours}`),
  route: (trace: string, request = '') => get<CallRoute>(`/calls/${q(trace)}?request=${q(request)}`),
  facts: (id: string) => get<RouteFacts>(`/connections/${id}/facts`),
  /** Calls that no gateway sees, as the system itself reported them. */
  arrivals: (id: string) => get<ToolCall[]>(`/connections/${id}/arrivals`),
  testNetwork: (id: string) => post<Job>(`/connections/${id}/network-test`),
  labels: () => get<{ id: string; name: string; color: string }[]>('/labels'),
  /** Asks Copilot itself, as the signed-in person. It takes from ten seconds to a minute. */
  ask: (question: string) =>
    post<CopilotRun>('/copilot/ask', {
      question,
      offset: -new Date().getTimezoneOffset(),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  /** Goes on with a question that waited for the person. */
  resume: ({ task, conversation, question, pause }: CopilotRun, answer: { allow?: boolean; words?: string }) => {
    const { kind, source, action, request: id } = pause!;
    return post<CopilotRun>('/copilot/resume', {
      task,
      conversation,
      question,
      pause: { kind, source, action, request: id },
      ...answer,
    });
  },
  /** Where Copilot signed in for this person around a time. */
  trail: (at: string) => get<Pass[]>(`/copilot/trail?at=${q(at)}`),
  /** What is in place for a demo. */
  ready: () => get<Readiness[]>('/ready'),
  startAudit: (hours: number, person: string) => post<{ id: string }>('/audit', { hours, person }),
  readAudit: (id: string, next: string) => get<AuditPage>(`/audit/${id}?next=${q(next)}`),

  gateways: () => get<Gateway[]>('/gateways'),
  servers: (id: string) =>
    get<{ gateway: Gateway; servers: GatewayServer[]; connected: boolean }>(`/gateways/servers?id=${q(id)}`),
  groups: (text: string) => get<DirectoryItem[]>(`/groups?q=${q(text)}`),
  people: (text: string) => get<DirectoryItem[]>(`/people?q=${q(text)}`),
};

/**
 * Looks whether the tools of a connection changed, as the signed-in person. Where no Azure gateway and no Agent 365 signs
 * in for them, their own token goes along. Quiet means that no sign-in window opens.
 */
export async function readAgain(c: Connection, quiet: boolean): Promise<Etag<Connection>> {
  const alone = c.signIn.kind === 'entra' && !isInAgent365(c) && (isReady(c) || c.path === 'managed');
  const scope = alone ? systemScope(c.signIn) : '';
  if (!scope) return api.scan(c.id);
  const token = await tokenForSystem(scope, quiet).catch((error) => {
    if (quiet) return '';
    throw error;
  });
  return api.scan(c.id, { token });
}

/** Fetches a file that needs the sign-in header, then opens or saves it. */
export async function openFile(path: string, saveAs?: string): Promise<void> {
  const token = await getToken();
  const response = await fetch(`/api${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!response.ok)
    throw new ApiError(response.status, (await response.json().catch(() => ({}))) as Record<string, unknown>);
  save(await response.blob(), saveAs);
}

export function save(blob: Blob, name?: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  if (name) link.download = name;
  else link.target = '_blank';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
