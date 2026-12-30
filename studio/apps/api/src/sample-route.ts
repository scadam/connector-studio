import { createHash } from 'node:crypto';
import {
  AGENT365_HOST,
  azureGateway,
  type Caller,
  type CallRoute,
  type Capture,
  type Connection,
  type Exchange,
  hideSecrets,
  isInside,
  isManaged,
  isOwnGateway,
  isPublished,
  isInAgent365,
  type NetworkTest,
  type PublishedAddresses,
  type RouteFacts,
  type Sent,
  STOPPED,
  toolServerUrl,
  whoseAddress,
} from '@studio/core';
import { type ApimTrace, readApimTrace } from './services/apim-trace.ts';
import type { ToolCall } from './services/signals.ts';

/** Public addresses from ranges that are reserved for examples, and private ones from the range that setup uses. */
const ADDRESS = {
  studio: '192.0.2.44',
  gateway: '203.0.113.24',
  wayOut: '203.0.113.80',
  checks: '198.51.100.17',
  system: '198.51.100.90',
  entry: '10.50.2.122',
  private: '10.50.1.12',
  cowork: '10.52.0.7',
  microsoft: '203.0.113.198',
};
/** As if Microsoft published these. The address that its calls come from in the made-up tenant is one of them. */
export const SAMPLE_ADDRESSES: Omit<PublishedAddresses, 'at'> = {
  copilot: ['203.0.113.196', '203.0.113.197', ADDRESS.microsoft, '203.0.113.199', '192.0.2.160', '192.0.2.161'],
  europe: ['192.0.2.160', '192.0.2.161'],
  cowork: { ranges: ['198.51.100.128/27', '198.51.100.192/28', '192.0.2.192/26'], version: '240' },
};
const CHECKS = AGENT365_HOST;
const TOKEN = `Bearer ${'x'.repeat(1874)}`;

export const hex = (seed: string, length = 32) => createHash('sha256').update(seed).digest('hex').slice(0, length);
const hostOf = (c: Connection) => new URL(c.system.url).hostname;

export function sampleFacts(c: Connection): RouteFacts {
  const known = isInAgent365(c);
  // What is behind the gateway of another vendor stays unknown, so only the address of that gateway counts.
  const closed = isInside(c) && !known && c.gateway?.kind !== 'other';
  const gateway = isPublished(c) ? azureGateway(c) : null;
  const governed = gateway?.kind === 'ai-gateway';
  return {
    gateway: gateway
      ? { host: gateway.hostname, addresses: [ADDRESS.gateway] }
      : known
        ? { host: AGENT365_HOST, addresses: [ADDRESS.checks] }
        : null,
    checks: governed && c.protection.purview !== 'off' ? { host: CHECKS, addresses: [ADDRESS.checks] } : null,
    system: {
      host: known ? '' : hostOf(c),
      addresses: known ? [] : [closed ? ADDRESS.private : ADDRESS.system],
      subnet: closed ? { name: 'snet-private', range: '10.50.1.0/26' } : null,
    },
    network: governed
      ? { name: 'vnet-contoso', range: '10.50.0.0/16', entry: { name: 'snet-gateway', range: '10.50.2.0/24' } }
      : null,
    extension: isManaged(c.path)
      ? {
          policy: 'ep-contoso-unitedstates',
          region: 'westus',
          subnets: [
            { network: 'vnet-cowork-eastus', region: 'eastus', name: 'snet-cowork', range: '10.51.0.0/24' },
            { network: 'vnet-cowork-westus', region: 'westus', name: 'snet-cowork', range: '10.52.0.0/24' },
          ],
        }
      : null,
    onInternet: known ? null : !closed,
  };
}

/** What Microsoft's network test would find on a private path without a gateway. */
export const sampleNetworkTest = (at: string): NetworkTest => ({
  at,
  region: 'westus',
  from: ADDRESS.cowork,
  nameServers: ['168.63.129.16'],
  found: [ADDRESS.private],
  connected: true,
  tls: 'TLS 1.3',
  issuer: 'CN=Microsoft TLS G2 RSA CA OCSP 02, O=Microsoft Corporation, C=US',
  problem: '',
});

/** What Power Platform adds to a call that it makes from a delegated subnet. The names are those of a real call. */
function added(span: string): [string, string][] {
  const environment = '70000000-0000-4000-8000-000000000001';
  const hop = 'gateway.prod.island.powerapps.com';
  return [
    ['environmentid', environment],
    ['forwarded', `by=_gb0000000;for="[::ffff:${ADDRESS.microsoft}]";host=${hop};proto=https`],
    ['x-forwarded-host', hop],
    ['x-ms-correlation-id', `${hex(`${span}c`, 8)}-1a2b-4c3d-8e4f-${hex(`${span}d`, 12)}`],
    ['x-ms-environment-id', environment],
    ['x-ms-nexus', '1'],
    ['x-ms-subnet-delegation-enabled', 'true'],
  ];
}

/** What a system behind Azure Container Apps finds on a request, from a gateway or from Cowork's own environment. */
function arrival(c: Connection, trace: string, span: string, length: number): Capture {
  const joined = c.path === 'extended';
  const from = joined
    ? ADDRESS.cowork
    : isInside(c)
      ? ADDRESS.entry
      : isOwnGateway(c.path)
        ? ADDRESS.wayOut
        : ADDRESS.microsoft;
  const app = c.slug.slice(0, 28);
  return {
    by: 'receiver',
    from,
    whose: whoseAddress(from, { ...SAMPLE_ADDRESSES, at: '' }),
    request: hideSecrets([
      ['host', hostOf(c)],
      ['accept', 'application/json, text/event-stream'],
      ['authorization', TOKEN],
      ['content-length', String(length)],
      ['content-type', joined ? 'application/json' : 'application/json; charset=utf-8'],
      ['mcp-protocol-version', '2025-11-25'],
      // Power Platform asks nobody to record its calls, which the last two digits say.
      ['traceparent', `00-${trace}-${span}-${joined ? '00' : '01'}`],
      ...(joined ? added(span) : []),
      ['x-arr-ssl', 'true'],
      ['x-envoy-expected-rq-timeout-ms', '240000'],
      ['x-envoy-external-address', from],
      ['x-forwarded-for', joined ? `::ffff:${ADDRESS.microsoft},${from}` : from],
      ['x-forwarded-path', '/mcp'],
      ['x-forwarded-proto', 'https'],
      ['x-ms-containerapp-name', app],
      ['x-ms-containerapp-revision-name', `${app}--0000001`],
      ['x-request-id', `${hex(span, 8)}-1a2b-4c3d-8e4f-${hex(`${span}r`, 12)}`],
    ]),
    response: hideSecrets([
      ['content-type', 'application/json'],
      ['content-length', '412'],
    ]),
  };
}

/** The requests of a made-up call, in the order in which a real gateway sends them. */
export function sampleRoute(c: Connection, call: ToolCall): CallRoute {
  const { trace } = call;
  const stage = (id: ToolCall['stages'][number]['id']) => call.stages.find((s) => s.id === id);
  const checks = c.protection.purview === 'off' ? [] : (['before', 'after'] as const);
  const system = stage('system');
  const rest = c.system.kind === 'openapi';
  const caller = (app: Caller['app'], permission: string): Caller => ({ person: call.person, app, permission });
  const base = { method: 'POST', verdict: '' as const, caller: null, capture: null, steps: [] };

  const toSystem = (purpose: string, at: number, ms: number, status = 200): Exchange => {
    const id = hex(`${call.id}${purpose}${at}`, 16);
    return {
      ...base,
      id,
      point: 'system',
      method: rest ? 'GET' : 'POST',
      url: rest ? `${c.system.url}/api/retail/prices` : c.system.url,
      status,
      at,
      ms,
      purpose: rest ? '' : purpose,
      caller: rest ? null : caller({ id: 'exchange', name: 'your gateway' }, 'Tools.Access'),
      capture: rest ? null : arrival(c, trace, id, 96 + purpose.length),
    };
  };
  const check = (id: 'before' | 'after'): Exchange[] => {
    const s = stage(id);
    if (!s) return [];
    const url = `https://${CHECKS}/agents/tool-evaluation/evaluate`;
    const purpose = 'Safety check';
    const { from: at, ms, verdict } = s;
    return [{ ...base, id: hex(`${call.id}${id}`, 16), point: id, url, status: 200, at, ms, purpose, verdict }];
  };
  if (azureGateway(c)?.kind === 'api-management') {
    const url = toolServerUrl(c);
    const front = { ...base, id: `${call.request}-in`, point: 'in' as const, url, status: 200, at: 0, ms: call.ms };
    return {
      found: true,
      exchanges: [
        { ...front, purpose: 'tools/call', caller: caller(call.app, '') },
        toSystem('tools/call', 0, call.ms),
      ],
    };
  }
  const refused = call.outcome === 'stopped' && !stage('before');
  const { callsPerMinute } = c.protection;
  return {
    found: true,
    exchanges: [
      {
        ...base,
        id: call.request,
        point: 'in',
        url: toolServerUrl(c),
        status: refused ? 400 : 200,
        at: 0,
        ms: call.ms,
        purpose: 'tools/call',
        caller: caller(call.app, ''),
        steps: [
          {
            name: 'requestRateLimit',
            detail: `callsPerPeriod: ${callsPerMinute}, periodSeconds: 60, counterKey: identity`,
          },
          ...(checks.length
            ? [{ name: 'toolThreatProtection', detail: 'preInvocation: true, postInvocation: true' }]
            : []),
        ],
      },
      ...(system && !rest ? [toSystem('initialize', 4, 9), toSystem('tools/list', 14, 6)] : []),
      ...checks.slice(0, 1).flatMap(check),
      ...(system && !rest ? [toSystem('notifications/initialized', system.from - 3, 3, 202)] : []),
      ...(system ? [toSystem('tools/call', system.from, system.ms)] : []),
      ...checks.slice(1).flatMap(check),
    ],
  };
}

/** Calls that came from Cowork's own environment. No gateway sees them, so only the system can report them. */
export function sampleArrivals(
  c: Connection,
  people: ToolCall['person'][],
  ago: (hours: number) => string,
): ToolCall[] {
  const calls = [
    ['get_connection_evidence', 0.6],
    ['get_leave_balance', 2.4],
    ['list_my_cases', 5.1],
    ['get_connection_evidence', 21],
  ] as const;
  return calls.map(([tool, hours], i) => {
    const trace = hex(`${c.id}arrival${i}`);
    const ms = 24 + i * 7;
    const request = hex(trace, 16);
    return {
      id: request,
      trace,
      request,
      at: ago(hours),
      server: '',
      tool,
      person: people[i % people.length]!,
      app: { id: 'copilot', name: 'Copilot' },
      outcome: 'ok',
      cause: '',
      reason: '',
      ms,
      stages: [{ id: 'system', from: 0, ms, verdict: '' }],
    };
  });
}

/** One of those calls, as the system would describe it. */
export const sampleArrivalRoute = (c: Connection, call: ToolCall): CallRoute => ({
  found: true,
  exchanges: [
    {
      id: call.request,
      point: 'system',
      method: 'POST',
      url: c.system.url,
      status: 200,
      at: 0,
      ms: call.ms,
      purpose: 'tools/call',
      verdict: '',
      caller: { person: call.person, app: call.app, permission: 'Tools.Access' },
      capture: arrival(c, call.trace, call.request, 131),
      steps: [],
    },
  ],
});

/** The request that the Studio would have sent, and the answer. */
export function sampleSent(
  c: Connection,
  tool: string,
  args: Record<string, unknown>,
  answer: { text: string; status: number; ms: number; error?: string },
): Sent {
  const trace = hex(`${c.id}${tool}${Date.now()}`);
  const gateway = isPublished(c) ? azureGateway(c) : null;
  const url = gateway ? toolServerUrl(c) : c.system.url;
  const managed = gateway?.kind === 'api-management';
  const name = gateway && !managed ? `${gateway.namespace}_${tool}` : tool;
  const body = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
  const result = answer.error
    ? { jsonrpc: '2.0', id: 2, error: { code: -32602, message: answer.error } }
    : { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: answer.text }], isError: false } };
  const reply = JSON.stringify(result);
  const front = managed ? '*.azure-api.net' : '*.ai.gateway.azure.com';
  return {
    trace,
    url,
    address: gateway ? ADDRESS.gateway : isInAgent365(c) ? ADDRESS.checks : ADDRESS.system,
    tls: 'TLS 1.3',
    certificate: `${gateway ? front : hostOf(c)}, issued by Microsoft Corporation`,
    request: hideSecrets([
      ['host', new URL(url).hostname],
      ['connection', 'close'],
      ['content-type', 'application/json'],
      ['accept', 'application/json, text/event-stream'],
      ...(gateway || isInAgent365(c) ? ([['authorization', TOKEN]] as const) : []),
      ['mcp-protocol-version', '2025-11-25'],
      ...(managed ? ([['apim-debug-authorization', 'x'.repeat(202)]] as const) : []),
      ['user-agent', 'connector-studio'],
      ['traceparent', `00-${trace}-${hex(trace, 16)}-01`],
      ['accept-encoding', 'gzip, deflate'],
      ['content-length', String(body.length)],
    ]),
    body,
    status: answer.status,
    response: hideSecrets([
      ['content-type', 'application/json'],
      ['content-length', String(reply.length)],
      ['date', new Date().toUTCString()],
      ...(managed ? ([['apim-trace-id', hex(`${trace}t`)]] as const) : []),
    ]),
    answer: reply,
    ms: answer.ms,
  };
}

/** A call that the Studio sent itself, as it would appear in the log. The gateway or the checks may have stopped it. */
export function sampleCall(
  c: Connection,
  tool: string,
  person: ToolCall['person'],
  sent: Sent,
  cause: ToolCall['cause'],
): ToolCall {
  const before = { id: 'before', from: 22, ms: 48, verdict: cause ? 'stopped' : 'allowed' } as const;
  const stages: ToolCall['stages'] = [
    { id: 'gateway', from: 0, ms: 16, verdict: '' },
    ...(cause === '' || cause === 'content' ? [before] : []),
    ...(cause
      ? []
      : ([
          { id: 'system', from: 76, ms: 31, verdict: '' },
          { id: 'after', from: 110, ms: 44, verdict: 'allowed' },
        ] as const)),
  ];
  return {
    id: sent.trace,
    trace: sent.trace,
    request: hex(sent.trace, 16),
    at: new Date().toISOString(),
    server: azureGateway(c)?.server ?? '',
    tool,
    person,
    app: { id: 'studio', name: 'this Studio' },
    outcome: cause ? 'stopped' : 'ok',
    cause,
    reason: cause ? STOPPED[cause].long : '',
    ms: sent.ms,
    stages: c.protection.purview === 'off' ? stages.filter((s) => !s.verdict) : stages,
  };
}

/** What API Management would record about a call. It is made up in that service's own format, and read like a real one. */
export function sampleTraced(c: Connection, sent: Sent, stopped = false): CallRoute {
  const { hostname } = new URL(sent.url);
  const { server } = azureGateway(c)!;
  const rest = `/${server}-rest/prices`;
  const header = (name: string, value: string) => ({ name, value });
  const added = [
    header('CLIENT-IP', `${ADDRESS.studio}:60807`),
    header('X-Forwarded-For', `${ADDRESS.studio}:60807`),
    header('X-Forwarded-Proto', 'https'),
    header('X-Forwarded-TlsVersion', '1.3'),
    header('X-ARR-SSL', '2048|256|CN=Microsoft TLS G2 RSA CA OCSP 02,O=Microsoft Corporation,C=US|CN=*.azure-api.net'),
    header('Max-Forwards', '10'),
  ];
  const passed = [
    header('Accept', 'application/json,text/event-stream'),
    header('User-Agent', 'connector-studio'),
    header('traceparent', `00-${sent.trace}-${hex(sent.trace, 16)}-01`),
    header('mcp-protocol-version', '2025-11-25'),
  ];
  const token = header('Authorization', TOKEN);
  const at = (ms: number) => `00:00:00.${String(ms * 1000).padStart(6, '0')}0`;
  const checked = {
    source: 'validate-azure-ad-token',
    elapsed: at(2),
    data: { message: 'Azure AD JWT validation succeeded' },
  };
  const arrived = [header('Host', hostname), token, ...passed, header('Content-Type', 'application/json'), ...added];
  const inspected = {
    source: 'api-inspector',
    elapsed: at(0),
    data: { request: { method: 'POST', url: sent.url, headers: arrived } },
  };
  if (c.system.kind === 'mcp') {
    const login = 'https://login.microsoftonline.com/contoso/oauth2/v2.0/token';
    const swap = [
      {
        source: 'authentication-managed-identity',
        elapsed: at(4),
        data: { message: 'Obtaining managed identity token for api://AzureADTokenExchange audience succeeded.' },
      },
      {
        source: 'send-request',
        elapsed: at(168),
        data: { message: `POST request to '${login}' has been sent, result stored in 'swap' variable.` },
      },
    ];
    const sentOn = [
      header('Host', hostOf(c)),
      token,
      ...passed,
      ...added,
      header('x-gateway-connection', `${hostname}/${server}`),
      header('x-gateway-program', '30000000-0000-4000-8000-00000000000a'),
    ];
    const request = { method: 'POST', url: c.system.url, headers: sentOn };
    const headers = [header('content-type', 'application/json'), header('content-length', '412')];
    const backend = [
      { source: 'forward-request', elapsed: at(171), data: { request } },
      { source: 'forward-request', elapsed: at(183), data: { response: { status: { code: 200 }, headers } } },
    ];
    const inbound = [inspected, checked, ...(c.signIn.kind === 'entra' && !stopped ? swap : [])];
    const traceEntries = { inbound, backend: stopped ? [] : backend };
    return readApimTrace({ traceEntries }, null, sent.status, sent.ms);
  }
  const outer: ApimTrace = {
    traceEntries: {
      inbound: [
        inspected,
        checked,
        {
          source: 'rate-limit-by-key',
          elapsed: at(3),
          data: { message: 'RateLimit counter by key 7149909210104285526 is incremented by 1 to 3' },
        },
      ],
      backend: [
        {
          source: 'request-forwarder',
          elapsed: at(27),
          data: { request: { method: 'GET', url: `https://${hostname}${rest}`, headers: [token, ...passed] } },
        },
        { source: 'tools/call', elapsed: at(131), data: { response: { status: { code: 200 }, headers: [] } } },
      ],
    },
  };
  const out = [header('Host', hostOf(c)), ...passed, ...added, header('X-Original-URL', rest)];
  const inner: ApimTrace = {
    traceEntries: {
      inbound: [checked, { source: 'set-header', elapsed: at(3), data: 'Header `Authorization` was removed.' }],
      backend: [
        {
          source: 'request-forwarder',
          elapsed: at(4),
          data: { request: { method: 'GET', url: `${c.system.url}/prices`, headers: out } },
        },
        {
          source: 'forward-request',
          elapsed: at(104),
          data: {
            response: {
              status: { code: 200 },
              headers: [
                header('content-type', 'application/json; charset=utf-8'),
                header('content-length', '10311'),
                header('date', new Date().toUTCString()),
                header('cache-control', 'no-cache'),
                header('set-cookie', 'x'.repeat(269)),
                header('x-ms-ratelimit-remaining-retailprices-requests', '9'),
              ],
            },
          },
        },
      ],
    },
  };
  return readApimTrace(outer, inner, sent.status, sent.ms);
}
