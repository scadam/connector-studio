import { describe, expect, it } from 'vitest';
import {
  describeFlow,
  type Exchange,
  hideSecrets,
  isWhole,
  pointsOf,
  recommendPaths,
  Rules,
  sortHeaders,
  tellStop,
  type Travel,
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
    // What somebody else's gateway does with a call stays there.
    expect(at({ gateway: apigee })).toEqual(['in', 'out']);
    const known = { ...connection().system, url: EXPENSES };
    expect(at({ path: 'managed', system: known })).toEqual(['in', 'out']);
  });
});

describe('the route in plain words', () => {
  const story = (overrides: Parameters<typeof connection>[0], call: Partial<Travel> = {}) => {
    const c = connection(overrides);
    const travel = { app: 'Copilot', person: 'Adele Vance', stoppedAt: '' as const, reason: '', ...call };
    return pointsOf(c).map((p) => tellStop(p, c, travel));
  };

  it('says who the system sees, and where the call goes', () => {
    const inside = { ...connection().system, reachable: 'private' as const };
    expect(story({ displayName: 'SAP (demo, private)', system: inside })).toContainEqual({
      does: 'Your gateway asks SAP',
      means: 'Inside your own network, where nobody else gets in. The system sees Adele Vance.',
    });
    const direct = story({ path: 'direct', signIn: { ...connection().signIn, kind: 'none' } });
    expect(direct[0]!.means).toContain("isn't told who asks");
  });

  it('ends where a call was stopped, with the reason', () => {
    const told = story({}, { stoppedAt: 'before', reason: 'It contained a password.' });
    expect(told[1]).toEqual({ does: 'Purview and Defender say no', means: 'It contained a password.' });
    expect(told.at(-1)!.does).toBe('Copilot hears that it was stopped');
    // Held back on the way out, the system had done the work.
    expect(story({}, { stoppedAt: 'after' })[3]!.means).toContain('already done the work');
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

it("draws Microsoft's gateway and Defender once an administrator approved the system there", () => {
  const known = describeFlow(connection({ path: 'managed', system: { ...input().system, url: EXPENSES } }));
  expect(known.nodes.map((n) => n.id)).toEqual(['person', 'copilot', 'agent365', 'purview', 'system']);
  const made = describeFlow(connection({ path: 'managed' }));
  expect(made.nodes.map((n) => n.id)).toEqual(['person', 'copilot', 'agent365', 'system']);
});

it('sends a private system only through a gateway of its owner', () => {
  const inside = input({
    tools: [readTool],
    business: { ...input().business, dataClass: 'general' },
    system: { ...input().system, reachable: 'private' },
  } as Parameters<typeof input>[0]);
  const usable = recommendPaths(inside, Rules.parse({})).filter((a) => a.fit !== 'no');
  expect(usable.map((a) => a.path)).toEqual(['gateway', 'registered']);
});
