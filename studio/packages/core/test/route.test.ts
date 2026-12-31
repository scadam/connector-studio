import { describe, expect, it } from 'vitest';
import {
  describeFlow,
  type Exchange,
  factsOf,
  hideSecrets,
  isWhole,
  POINTS_AT,
  pointsOf,
  recommendPaths,
  Rules,
  sortHeaders,
  type StopId,
  STOPS,
  stopsOf,
  tellStop,
} from '../src/index.ts';
import { apigee, azure, connection, EXPENSES, input, readTool } from './fixtures.ts';

describe('inspection points', () => {
  const at = (overrides: Parameters<typeof connection>[0]) => pointsOf(connection(overrides));

  it('are only where something really passes', () => {
    const protection = (purview: 'both' | 'results' | 'off') => ({ ...connection().protection, purview });
    expect(at({ protection: protection('both') })).toEqual(['in', 'before', 'system', 'after', 'out']);
    expect(at({ protection: protection('results') })).toEqual(['in', 'system', 'after', 'out']);
    expect(at({ protection: protection('off') })).toEqual(['in', 'system', 'out']);
    // API Management asks nobody about a call, whatever the setting says.
    const gateway = { ...azure, kind: 'api-management' as const };
    expect(at({ gateway, protection: protection('both') })).toEqual(['in', 'system', 'out']);
    expect(at({ path: 'direct' })).toEqual(['in', 'out']);
    expect(at({ path: 'managed' })).toEqual([]);
    expect(at({ path: 'extended' })).toEqual(['entry', 'system']);
    // What somebody else's gateway does with a call stays there.
    expect(at({ gateway: apigee })).toEqual(['in', 'out']);
    const known = { ...connection().system, url: EXPENSES };
    expect(at({ path: 'managed', system: known })).toEqual(['in', 'out']);
    expect(at({ path: 'extended', system: known })).toEqual(['in', 'out']);
  });
});

describe('the route in plain words', () => {
  const EXTENDED = { path: 'extended', displayName: 'SAP (demo, private, via Microsoft)' } as const;

  it('has one stop less where nobody stands in between', () => {
    expect(stopsOf(connection({ path: 'direct' }))).not.toContain('gateway');
    expect(stopsOf(connection())).toEqual([...STOPS]);
  });

  it('says who the system sees, and where the call comes from', () => {
    const told = (o: Parameters<typeof connection>[0], stop: StopId = 'system') =>
      tellStop(stop, connection(o), 'Adele Vance');
    expect(told(EXTENDED)).toEqual({
      title: 'SAP answers',
      text: 'It sees Adele Vance, and applies the same rights as always. The call comes from a private address in your network.',
    });
    expect(told(EXTENDED, 'gateway').text).toContain('subnet delegation');
    const open = { path: 'direct', signIn: { ...connection().signIn, kind: 'none' } } as const;
    expect(told(open).text).toMatch(/not told who asks.*address of Microsoft/);
    expect(told({ gateway: apigee }, 'gateway').title).toBe('Google Apigee decides');
    const off = { protection: { ...connection().protection, purview: 'off' as const } };
    expect(told(off, 'gateway').text).toContain('Nobody at Microsoft reads the call');
  });

  it('has a stop for every place where a request is written down', () => {
    const all = STOPS.flatMap((stop) => POINTS_AT[stop]);
    for (const c of [connection(), connection(EXTENDED), connection({ path: 'direct' })])
      for (const point of pointsOf(c)) expect(all).toContain(point);
  });
});

describe('a call in the log', () => {
  const points = pointsOf(connection());
  const x = (point: 'in' | 'before' | 'system' | 'after', more: Partial<Exchange> = {}): Exchange => ({
    id: point,
    point,
    method: 'POST',
    url: 'https://x.example/mcp',
    status: 200,
    at: 0,
    ms: 1,
    purpose: '',
    verdict: '',
    caller: null,
    capture: { by: 'receiver', from: '', request: [], response: [] },
    steps: [],
    ...more,
  });
  const whole = (exchanges: Exchange[], stoppedBy: '' | 'gateway' | 'checks' = '') =>
    isWhole(points, { found: true, exchanges }, stoppedBy);

  it('is whole only once every stop is there that it must have passed', () => {
    const opened = [x('in'), x('system', { purpose: 'initialize' }), x('system', { purpose: 'tools/list' })];
    expect(whole(opened)).toBe(false);
    expect(whole([...opened, x('before'), x('after')])).toBe(false);
    const ran = [...opened, x('before'), x('system', { purpose: 'tools/call' })];
    expect(whole(ran)).toBe(false);
    expect(whole([...ran, x('after')])).toBe(true);
    // The gateway's half of a request to the system can come before the system's own.
    expect(whole([...ran, x('system', { capture: null }), x('after')])).toBe(false);
  });

  it('ends where it was stopped', () => {
    expect(whole([], 'gateway')).toBe(false);
    expect(whole([x('in')], 'gateway')).toBe(true);
    expect(whole([x('in'), x('before')], 'checks')).toBe(false);
    expect(whole([x('in'), x('before', { verdict: 'stopped' })], 'checks')).toBe(true);
  });
});

describe('headers', () => {
  it('never show anything that could be used to sign in', () => {
    const shown = hideSecrets([
      ['Authorization', 'Bearer abc.def'],
      ['x-api-key', 'k-123'],
      ['Ocp-Apim-Subscription-Key', 's-123'],
      ['set-cookie', 'session=1'],
      ['mcp-session-id', 'live-session'],
      ['x-studio-trace', 'debug-token'],
      ['host', 'hr.contoso.com'],
    ]);
    const values = Object.fromEntries(shown.map((h) => [h.name, h.value]));
    expect(values.authorization).toBe('Bearer (14 characters, hidden)');
    expect(values.host).toBe('hr.contoso.com');
    expect(shown.filter((h) => h.name !== 'host').every((h) => h.value.endsWith('hidden)'))).toBe(true);
  });

  it('put who asked and from where first', () => {
    const names = ['x-request-id', 'host', 'x-forwarded-for', 'authorization'];
    const sorted = sortHeaders(names.map((name) => ({ name, value: '' })));
    expect(sorted.map((h) => h.name)).toEqual(['authorization', 'x-forwarded-for', 'host', 'x-request-id']);
  });
});

describe('the Agent 365 Gateway', () => {
  /** Everything that names who stands in between. The sentences about a connection may also say what it doesn't pass. */
  const said = (c: ReturnType<typeof connection>) =>
    JSON.stringify([
      factsOf(c).title,
      factsOf(c).short,
      describeFlow(c).nodes,
      tellStop('call', c),
      tellStop('gateway', c),
    ]);

  it('is named only where a call really passes it, and that is never so for what WIQD connected', () => {
    for (const path of ['managed', 'extended'] as const) {
      expect(said(connection({ path, gateway: null }))).not.toContain('Agent 365');
      const known = connection({ path, gateway: null, system: { ...connection().system, url: EXPENSES } });
      expect(factsOf(known).title).toContain('Microsoft Agent 365 Gateway');
      expect(said(known)).not.toContain('onnector service');
    }
  });
});

describe('the path through Microsoft into a private network', () => {
  const system = (more: object) =>
    input({
      tools: [readTool],
      business: { ...input().business, dataClass: 'general' },
      system: { ...input().system, ...more },
    } as Parameters<typeof input>[0]);
  const fit = (c: ReturnType<typeof input>, rules = {}) =>
    recommendPaths(c, Rules.parse(rules)).find((a) => a.path === 'extended')!.fit;

  it('is offered for private systems only, and never ahead of a gateway of yours that can check each call', () => {
    const [first] = recommendPaths(system({ reachable: 'private' }), Rules.parse({}));
    expect(first?.path).toBe('gateway');
    expect(fit(system({ reachable: 'private' }))).toBe('good');
    expect(fit(system({ reachable: 'internet' }))).toBe('no');
    expect(fit(system({ reachable: 'private', kind: 'openapi' }))).toBe('good');
    expect(fit(system({ reachable: 'private' }), { releasedOnly: true })).toBe('no');
  });

  it("draws Cowork's environment inside the customer's network", () => {
    const { nodes } = describeFlow(connection({ path: 'extended' }));
    expect(nodes.filter((n) => n.zone === 'network').map((n) => n.id)).toEqual(['environment', 'system']);
    expect(nodes.some((n) => n.id === 'gateway' || n.id === 'purview')).toBe(false);
    // Once an administrator approved the system there, the Agent 365 Gateway and Defender are part of the picture.
    const known = describeFlow(connection({ path: 'extended', system: { ...input().system, url: EXPENSES } }));
    expect(known.nodes.map((n) => n.id)).toEqual(['person', 'copilot', 'agent365', 'purview', 'environment', 'system']);
  });
});
