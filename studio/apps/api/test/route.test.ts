import { isWhole } from '@studio/core';
import { describe, expect, it } from 'vitest';
import { type ApimTrace, innerTraceId, readApimTrace } from '../src/services/apim-trace.ts';
import { subnetOf } from '../src/services/network.ts';
import { readRoute } from '../src/services/signals.ts';

const span = (id: string, parent: string, more: Record<string, unknown>, attributes: Record<string, unknown> = {}) => ({
  Id: id,
  In: parent,
  At: '2026-12-27T10:00:00.000Z',
  Name: '',
  Kind: 'Internal',
  Ms: 5,
  Service: 'apim-gateway',
  ...more,
  Attributes: JSON.stringify(attributes),
});

const arrived = {
  'server.address': 'hr.internal.contoso.com',
  'url.scheme': 'https',
  'url.path': '/mcp',
  'http.request.method': 'POST',
  'http.response.status_code': 200,
  'mcp.method.name': 'tools/call',
  'enduser.id': 'adele',
  // As Azure Monitor gives it back: lists as text, and no client.address, which it removes for privacy.
  'http.request.header.x-forwarded-for': '["203.0.113.9,10.52.0.7"]',
  'http.response.header.content-type': '["application/json"]',
};

describe('one call in the log', () => {
  it('joins what the gateway sent with what the system received', () => {
    const check = 'azure.ai_gateway.tool_threat_protection.decision';
    const http = { 'http.request.method': 'POST', 'url.scheme': 'https', 'url.path': '/mcp' };
    const { exchanges } = readRoute([
      span(
        'in',
        '',
        { Kind: 'Server' },
        { ...http, 'http.route': '/default/toolservers/hr/mcp', 'server.address': 'gw' },
      ),
      span('rule', 'in', { Name: 'policy requestRateLimit' }, { 'error.type': 'TooMany' }),
      span('pre', 'in', { Name: 'tool threat protection pre' }, { [check]: 'Allowed' }),
      span('ask', 'pre', { Kind: 'Client' }, { ...http, 'server.address': 'checks.example' }),
      span('out', 'in', { Kind: 'Client' }, { ...http, 'server.address': 'hr.internal.contoso.com' }),
      span('there', 'out', { Kind: 'Server', Service: 'hr' }, arrived),
    ]);
    expect(exchanges.map((x) => x.point)).toEqual(['in', 'before', 'system']);
    expect(exchanges[0]?.steps).toEqual([{ name: 'requestRateLimit', detail: 'Stopped the call: TooMany' }]);
    expect(exchanges[1]).toMatchObject({ verdict: 'allowed', capture: null });
    expect(exchanges[2]).toMatchObject({
      caller: { person: { id: 'adele' } },
      capture: { by: 'receiver', from: '10.52.0.7' },
    });
  });

  it('is still shown when no gateway saw it, from what the system reported', () => {
    const { found, exchanges } = readRoute([span('there', 'unknown', { Kind: 'Server', Service: 'hr' }, arrived)]);
    expect(found).toBe(true);
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0]).toMatchObject({
      point: 'system',
      url: 'https://hr.internal.contoso.com/mcp',
      caller: { person: { id: 'adele' } },
      capture: {
        from: '10.52.0.7',
        request: [{ name: 'x-forwarded-for', value: '203.0.113.9,10.52.0.7' }],
        response: [{ name: 'content-type', value: 'application/json' }],
      },
    });
    expect(readRoute([]).found).toBe(false);
  });

  it('has both sides when it came through API Management, from what the gateway told the system', () => {
    const passed = {
      ...arrived,
      'oauth.client_id': 'exchange',
      'http.request.header.x-gateway-connection': '["apim.azure-api.net/hr"]',
      'http.request.header.x-gateway-program': '["copilot"]',
    };
    const route = readRoute([span('there', '', { Kind: 'Server', Service: 'hr' }, passed)], 'there');
    expect(route.exchanges.map((x) => [x.point, x.url, x.caller?.app.id])).toEqual([
      ['in', 'https://apim.azure-api.net/hr', 'copilot'],
      ['system', 'https://hr.internal.contoso.com/mcp', 'exchange'],
    ]);
    // So the page knows that it has all of the call, and doesn't wait for more.
    expect(isWhole(['in', 'system', 'out'], route, '')).toBe(true);
  });
});

describe("API Management's own record", () => {
  const at = (ms: number) => `00:00:00.${String(ms).padStart(3, '0')}0000`;
  const headers = (more: Record<string, string>) => Object.entries(more).map(([name, value]) => ({ name, value }));
  const left = (url: string, status: number, answer: Record<string, string>) => [
    {
      source: 'request-forwarder',
      elapsed: at(20),
      data: { request: { method: 'GET', url, headers: headers({ A: '1' }) } },
    },
    {
      source: 'forward-request',
      elapsed: at(90),
      data: { response: { status: { code: status }, headers: headers(answer) } },
    },
  ];
  const outer: ApimTrace = {
    traceEntries: {
      inbound: [
        {
          source: 'api-inspector',
          elapsed: at(0),
          data: {
            request: {
              method: 'POST',
              url: 'https://x.azure-api.net/mcp',
              headers: headers({ 'CLIENT-IP': '192.0.2.44:60807', Authorization: 'Bearer secret' }),
            },
          },
        },
        { source: 'validate-azure-ad-token', elapsed: at(2), data: { message: 'JWT validation succeeded' } },
        { source: 'set-header', elapsed: at(3), data: { message: 'x-studio-trace was set' } },
      ],
      backend: left('https://x.azure-api.net/rest', 200, { 'Apim-Trace-Id': 'inner' }),
    },
  };
  const inner: ApimTrace = { traceEntries: { inbound: [], backend: left('https://prices.example/api', 401, {}) } };

  it('shows the request that really left, and its real status, not what the first hop made of it', () => {
    expect(innerTraceId(outer)).toBe('inner');
    const { exchanges } = readApimTrace(outer, inner, 200, 120);
    expect(exchanges[1]).toMatchObject({ url: 'https://prices.example/api', status: 401, at: 20, ms: 70 });
  });

  it('never shows a token of the sign-in swap, and reads the address behind the front door', () => {
    const swapped = {
      traceEntries: {
        inbound: [
          {
            source: 'api-inspector',
            elapsed: at(0),
            data: {
              request: {
                method: 'POST',
                url: 'https://x.azure-api.net/hr',
                headers: [
                  { name: 'CLIENT-IP', value: '10.0.32.22:58936' },
                  { name: 'X-Forwarded-For', value: '192.0.2.44:49858' },
                  // It writes this one as a number.
                  { name: 'Content-Length', value: 105 },
                ],
              },
            },
          },
          { source: 'send-request', elapsed: at(9), data: { message: 'Request is being forwarded.' } },
          { source: 'send-request', elapsed: at(90), data: { message: 'POST request has been sent.' } },
          { source: 'other', elapsed: at(91), data: { message: 'Bearer eyJ0eXAiOiJKV1Qi.eyJhdWQi.x' } },
          { source: 'set-header', elapsed: at(92), data: { message: 'Authorization was set' } },
        ],
      },
    };
    const [first] = readApimTrace(swapped, null, 200, 120).exchanges;
    expect(first?.capture?.from).toBe('192.0.2.44');
    expect(first?.capture?.request).toContainEqual({ name: 'content-length', value: '105' });
    expect(first?.steps).toEqual([{ name: 'send-request', detail: 'POST request has been sent.' }]);
  });

  it("gives the caller's address without its port, and never the token or the Studio's own marks", () => {
    const [first] = readApimTrace(outer, null, 200, 120).exchanges;
    expect(first?.capture?.from).toBe('192.0.2.44');
    expect(first?.steps).toEqual([{ name: 'validate-azure-ad-token', detail: 'JWT validation succeeded' }]);
    expect(JSON.stringify(first)).not.toMatch(/secret|studio-trace/);
  });
});

it('finds the subnet that an address is in', () => {
  const subnets = [
    { name: 'gateway', range: '10.50.2.0/24' },
    { name: 'private', range: '10.50.1.0/26' },
  ];
  expect(subnetOf('10.50.1.12', subnets)?.name).toBe('private');
  expect(subnetOf('10.50.1.200', subnets)).toBeNull();
  expect(subnetOf('not an address', subnets)).toBeNull();
});
