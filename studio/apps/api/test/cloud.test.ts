import { toTool } from '@studio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Auth, User } from '../src/auth.ts';
import { createCloud } from '../src/cloud.ts';
import { readConfig } from '../src/config.ts';
import { sampleConnections } from '../src/sample.ts';

const user = { id: 'u1', name: 'Adele', upn: '', rights: [], token: '' } as User;
const auth = { tokenFor: async () => 'token' } as unknown as Auth;
const cloud = createCloud(readConfig({ STUDIO_MODE: 'sample' }), auth, fetch);
const hrCrm = {
  ...sampleConnections()[0]!,
  tools: [toTool({ name: 'find', annotations: { readOnlyHint: true } }), toTool({ name: 'book' })],
};

/** Answers for the gateway. Greetings always work, so a test only says what the interesting request returns. */
function gateway(answer: (method: string, id: number) => Response) {
  vi.stubGlobal('fetch', async (_: URL, init: RequestInit) => {
    const { id, method } = JSON.parse(String(init.body)) as { id: number; method: string };
    return method === 'initialize' || method.startsWith('notifications/')
      ? Response.json({ jsonrpc: '2.0', id, result: {} })
      : answer(method, id);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('waiting for a change to reach the gateway', () => {
  const old = ['contoso_find', 'contoso_book'];
  const now = ['contoso_find'];
  const listed = (names: string[]) => ({ tools: names.map((name) => ({ name })) });

  it('waits until every instance offers exactly the approved tools', async () => {
    vi.useFakeTimers();
    // One instance answers with the new list first, while others still offer the old one.
    const offers = [old, now, now, now, old, now, now, ...Array.from({ length: 11 }, () => now)];
    gateway((_, id) => Response.json({ jsonrpc: '2.0', id, result: listed(offers.shift()!) }));
    const done = cloud.settled(user, hrCrm, 'open');
    await vi.runAllTimersAsync();
    expect(await done).toBe(true);
    expect(offers).toEqual([]);
  });

  it('gives up before it uses more than half of what the person may ask in a minute', async () => {
    vi.useFakeTimers();
    let asked = 0;
    gateway((_, id) => {
      asked++;
      return Response.json({ jsonrpc: '2.0', id, result: listed(old) });
    });
    const limited = { ...hrCrm, protection: { ...hrCrm.protection, callsPerMinute: 20 } };
    const done = cloud.settled(user, limited, 'open');
    await vi.runAllTimersAsync();
    expect(await done).toBe(false);
    expect(asked).toBe(10);
  });
});

describe('a call that the gateway refuses', () => {
  it.each([
    ['a tool nobody approved', 400, { error: { code: -32602, message: 'Unknown tool.' } }, 'not approved'],
    ['too many requests', 429, { statusCode: 429, message: 'Rate limit is exceeded.' }, 'Too many requests'],
    ['a system that keeps failing', 503, {}, 'several calls to it had failed'],
    [
      'a paused connection',
      200,
      { error: { code: -32000, message: 'Blocked.', data: { code: 'AccessBlockedByGateway' } } },
      'paused',
    ],
  ])('says why: %s', async (_, status, body, reason) => {
    gateway((__, id) => Response.json({ jsonrpc: '2.0', id, ...body }, { status }));
    expect(await cloud.call(user, hrCrm, 'book', {})).toMatchObject({
      outcome: 'stopped',
      message: expect.stringContaining(reason),
    });
  });
});

describe('a system that is registered in Agent 365', () => {
  const expenses = sampleConnections().find((c) => c.slug === 'expenses')!;
  const offers = (names: string[]) => ({ tools: names.map((name) => ({ name })) });
  const says = (text: string, isError = true) => ({ content: [{ type: 'text', text }], isError });
  /** Answers like Microsoft's gateway. */
  const answering = (tools: string[], said: object) =>
    gateway((method, id) =>
      Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list' ? offers(tools) : said }),
    );

  it('shows its own tools, without the one that the gateway adds', async () => {
    answering(['initialize_server', 'list_my_expenses'], {});
    expect((await cloud.registered(user, expenses)).map((t) => t.name)).toEqual(['list_my_expenses']);
  });

  it('says where a person connects to it first', async () => {
    const link = 'https://make.powerapps.com/connect?id=1';
    answering(['initialize_server'], says(`Open "${link}" to connect.`, false));
    await expect(cloud.registered(user, expenses)).rejects.toMatchObject({ code: 'connect_first', extra: { link } });
  });

  it('tells a tool that an administrator blocked from one that failed', async () => {
    answering([], says("This tool is disabled by your organization's administrator. CorrelationId: 1"));
    expect(await cloud.call(user, expenses, 'submit_expense', {})).toMatchObject({
      outcome: 'stopped',
      message: expect.stringContaining('administrator blocked'),
    });
    answering([], says('Enter an amount.\nCorrelationId: 0a1b'));
    expect(await cloud.call(user, expenses, 'submit_expense', {})).toMatchObject({
      outcome: 'failed',
      text: 'Enter an amount.',
    });
  });

  it('never sends the sign-in of a person anywhere else', async () => {
    const elsewhere = { ...expenses, system: { ...expenses.system, url: 'https://agent365.example.com/mcp' } };
    const asked = vi.fn();
    vi.stubGlobal('fetch', asked);
    await expect(cloud.registered(user, elsewhere)).rejects.toMatchObject({ status: 400 });
    expect(asked).not.toHaveBeenCalled();
  });
});

describe('sharing with a group', () => {
  /** A directory whose group has this many people, a hundred to a page. */
  const directory = (people: number) =>
    vi.stubGlobal('fetch', async (url: string) => {
      const from = Number(new URL(url).searchParams.get('from') ?? 0);
      const some = Array.from({ length: Math.min(100, people - from) }, (_, i) => ({
        userPrincipalName: `p${from + i}@contoso.com`,
      }));
      const more =
        from + 100 < people ? { '@odata.nextLink': `https://graph.microsoft.com/v1.0/x?from=${from + 100}` } : {};
      return Response.json({ value: some, ...more });
    });

  it('reaches everyone in it, or nobody', async () => {
    directory(200);
    expect(await cloud.memberEmails(user, ['g1'])).toHaveLength(200);
    directory(201);
    await expect(cloud.memberEmails(user, ['g1'])).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('up to 200'),
    });
    directory(0);
    await expect(cloud.memberEmails(user, ['g1'])).rejects.toMatchObject({ status: 400 });
  });
});

it('hands over an audit search page by page, until there is nothing left', async () => {
  const id = '30000000-0000-4000-8000-000000000001';
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url.replace(/^.*queries\//, ''));
    if (!url.includes('/records')) return Response.json({ status: 'succeeded' });
    const last = url.includes('skiptoken');
    return Response.json({
      value: [{ id: last ? 'r2' : 'r1' }],
      ...(last
        ? {}
        : { '@odata.nextLink': `https://graph.microsoft.com/v1.0/other(${id})?$skiptoken=a%2Bb&$top=1000` }),
    });
  });
  const first = await cloud.readAudit(user, id);
  const second = await cloud.readAudit(user, id, first.next);
  expect([...first.records, ...second.records].map((r) => r.id)).toEqual(['r1', 'r2']);
  expect(second.next).toBe('');
  expect(asked).toEqual([id, `${id}/records?$top=1000`, `${id}/records?$skiptoken=a%2Bb&$top=1000`]);
});
