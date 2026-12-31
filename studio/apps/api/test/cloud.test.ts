import { azureGateway, toTool, TOOLS_USER_ROLE } from '@studio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Auth, User } from '../src/auth.ts';
import { createCloud } from '../src/cloud.ts';
import { readConfig } from '../src/config.ts';
import { sampleConnections } from '../src/sample.ts';

const user = { id: 'u1', name: 'Adele', upn: '', rights: [], token: '', origin: '' } as User;
const auth = { tokenFor: async () => 'token' } as unknown as Auth;
const cloud = createCloud(readConfig({ STUDIO_MODE: 'sample' }), auth, fetch);
const hrCrm = {
  ...sampleConnections()[0]!,
  tools: [toTool({ name: 'find', annotations: { readOnlyHint: true } }), toTool({ name: 'book' })],
};

/**
 * Answers for the gateway. Greetings always work, so a test only says what the interesting request returns. Like the real
 * one, it answers nothing else before somebody has greeted it.
 */
function gateway(answer: (method: string, id: number) => Response, azure?: (url: URL, method: string) => Response) {
  const greetings: string[] = [];
  vi.stubGlobal('fetch', async (to: string | URL, init: RequestInit) => {
    const url = new URL(to);
    if (azure && url.hostname === 'management.azure.com') return azure(url, init.method ?? 'GET');
    const { id, method } = JSON.parse(String(init.body)) as { id: number; method: string };
    const session = new Headers(init.headers).get('mcp-session-id');
    if (method === 'initialize') {
      greetings.push(`s${greetings.length + 1}`);
      const headers = { 'mcp-session-id': greetings.at(-1)! };
      return Response.json({ jsonrpc: '2.0', id, result: {} }, { headers });
    }
    if (!session || !greetings.includes(session)) return Response.json({ message: 'Bad Request' }, { status: 400 });
    return method.startsWith('notifications/') ? new Response(null, { status: 202 }) : answer(method, id);
  });
  return greetings;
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
    const greetings = gateway((_, id) => Response.json({ jsonrpc: '2.0', id, result: listed(offers.shift()!) }));
    const done = cloud.settled(user, hrCrm, 'open');
    await vi.runAllTimersAsync();
    expect(await done).toBe('seen');
    expect(offers).toEqual([]);
    expect(greetings).toHaveLength(1);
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
    expect(await done).toBe('unseen');
    // A greeting takes two of the ten.
    expect(asked).toBe(8);
  });

  it('says right away that the gateway gets no token, because that never settles', async () => {
    vi.useFakeTimers();
    let asked = 0;
    // The gateway words it like this for a wrong secret, and also for a token address that doesn't exist.
    gateway(() => {
      asked++;
      const message = 'The tool server configuration is invalid. Contact the service administrator.';
      return Response.json({ statusCode: 500, message }, { status: 500 });
    });
    const done = cloud.settled(user, hrCrm, 'open');
    await vi.runAllTimersAsync();
    expect(await done).toBe('signed-out');
    expect(asked).toBe(5);
  });
});

describe('access to a published server', () => {
  const open = { ...hrCrm, signIn: { ...hrCrm.signIn, kind: 'none' as const } };
  const groups = open.audience.kind === 'groups' ? open.audience.groups.map((g) => g.id) : [];
  const tools = [{ name: 'contoso_find' }];

  /** Azure, where these groups hold the role on every server. Notes what changes there, and when the gateway is asked. */
  function scene(holders: string[]) {
    const changes: string[] = [];
    const asked: number[] = [];
    const start = Date.now();
    gateway(
      (_, id) => {
        asked.push(Date.now() - start);
        return Response.json({ jsonrpc: '2.0', id, result: { tools } });
      },
      (url, method) => {
        const [scope = '', role] = url.pathname.split('/providers/Microsoft.Authorization/roleAssignments');
        const properties = { scope, roleDefinitionId: TOOLS_USER_ROLE };
        const value = holders.map((principalId) => ({ id: url.pathname, properties: { ...properties, principalId } }));
        if (method !== 'GET')
          changes.push(`${method} ${role === undefined ? 'server' : 'role'} ${scope.split('/').pop()}`);
        return Response.json(role === '' ? { value } : {});
      },
    );
    return { changes, asked };
  }

  it.each([
    ['only after new access has reached every instance', [], 12_000, 14_000],
    ['right away when nobody is new', groups, 0, 2000],
  ])('is looked at %s', async (_, holders, from, to) => {
    vi.useFakeTimers();
    const { asked } = scene(holders);
    await cloud.publish(user, open, { mode: 'live' });
    const done = cloud.settled(user, open, 'open');
    await vi.runAllTimersAsync();
    expect(await done).toBe('seen');
    expect(asked[0]).toBeGreaterThanOrEqual(from);
    expect(asked[0]).toBeLessThan(to);
  });

  it('ends with the server, because Azure would keep it for the next one of that name', async () => {
    const { changes } = scene(groups.slice(0, 1));
    await cloud.unpublish(user, open);
    expect(changes).toEqual([
      'DELETE server contoso-hr-and-crm',
      'DELETE role contoso-hr-and-crm',
      'DELETE server contoso-hr-and-crm-inspect',
      'DELETE role contoso-hr-and-crm-inspect',
    ]);
  });
});

describe('API Management', () => {
  const at = '/subscriptions/30000000-0000-4000-8000-000000000001/resourceGroups/rg/providers/Microsoft.ApiManagement';
  const instance = {
    ...hrCrm,
    gateway: {
      ...azureGateway(hrCrm)!,
      id: `${at}/service/apim`,
      name: 'apim',
      kind: 'api-management' as const,
      tier: 'Premium',
      hostname: 'apim.azure-api.net',
    },
  };
  const known = createCloud(
    {
      ...readConfig({ STUDIO_MODE: 'sample' }),
      gatewayIdentityClientId: 'mine',
      defaultGatewayId: `${at}/aigateways/a`,
    },
    auth,
    fetch,
  );
  const identity = { userAssignedIdentities: { [`${at}/id-studio-gateway`]: { clientId: 'mine' } } };

  it('is watched for longer, until it lists exactly the approved tools', async () => {
    vi.useFakeTimers();
    const start = Date.now();
    // A large tier needs up to 48 seconds. Its tools have no namespace in front.
    const offered = () => (Date.now() - start < 48_000 ? ['find', 'book'] : ['find']);
    gateway((_, id) => Response.json({ jsonrpc: '2.0', id, result: { tools: offered().map((name) => ({ name })) } }));
    const done = cloud.settled(user, instance, 'open');
    await vi.runAllTimersAsync();
    expect(await done).toBe('seen');
  });

  it("asks for the Studio's identity before it signs in for people, and names it", async () => {
    const written: string[] = [];
    let given = false;
    gateway(
      () => new Response(null, { status: 500 }),
      (url, method) => {
        if (method === 'PUT') written.push(url.pathname.split('/').slice(-2).join('/'));
        const has = given || url.pathname.includes('/aigateways/');
        return Response.json(has ? { identity } : {});
      },
    );
    await expect(known.publish(user, instance, { mode: 'live' })).rejects.toThrow(
      /First give apim the managed identity id-studio-gateway/,
    );
    expect(written).toEqual([]);
    given = true;
    await known.publish(user, instance, { mode: 'live' });
    expect(written.at(-1)).toBe('policies/policy');
  });
});

describe('a call that the gateway refuses', () => {
  it.each([
    ['a tool nobody approved', 400, { error: { code: -32602, message: 'Unknown tool.' } }, 'not approved'],
    ['too many requests', 429, { statusCode: 429, message: 'Rate limit is exceeded.' }, 'Too many requests'],
    ['a system that keeps failing', 503, {}, 'several calls to it had failed'],
    ['a wrong secret', 500, { message: 'The tool server configuration is invalid.' }, "couldn't sign in"],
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

describe('a system that turns the gateway down', () => {
  it.each([
    ["Upstream authentication failed for tool 'x' (HTTP 401). Ask the service administrator.", 'refused the sign-in'],
    ["The upstream service rejected the request for tool 'x' (HTTP 404). Check the arguments.", 'found nothing'],
    ['Enter a date.', 'reported a problem'],
  ])('says why: %s', async (text, reason) => {
    gateway((_, id) =>
      Response.json({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } }),
    );
    expect(await cloud.call(user, hrCrm, 'find', {})).toMatchObject({
      outcome: 'failed',
      message: expect.stringContaining(reason),
    });
  });
});

describe('an API Management instance, once Agent 365 may read the gateways of the tenant', () => {
  it.each([
    ['is registered in a v2 tier', 'BasicV2', true],
    ["isn't in a tier that Agent 365 doesn't take in", 'Consumption', false],
  ])('%s', async (_, tier, registered) => {
    const id = `/subscriptions/${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}/resourceGroups/rg/providers/Microsoft.ApiManagement/service/apim-contoso`;
    const answers: Record<string, unknown> = {
      [id]: { id, name: 'apim-contoso', location: 'eastus2', sku: { name: tier }, properties: {} },
      roleDefinitions: {
        value: [{ name: 'its-role', properties: { roleName: 'A365 Tools Gateway Policy Operator' } }],
      },
      roleAssignments: { value: [{ properties: { roleDefinitionId: '/roles/its-role' } }] },
    };
    vi.stubGlobal('fetch', async (to: string | URL) => {
      const { pathname } = new URL(to);
      return Response.json(answers[pathname] ?? answers[pathname.split('/').pop()!] ?? { value: [] });
    });
    expect(await cloud.servers(user, id)).toMatchObject({ gateway: { tier }, connected: registered });
  });
});

describe('a system that is registered in Agent 365', () => {
  const expenses = sampleConnections().find((c) => c.slug === 'expenses')!;
  const offers = (names: string[]) => ({ tools: names.map((name) => ({ name })) });
  const says = (text: string, isError = true) => ({ content: [{ type: 'text', text }], isError });
  /** Answers like the Agent 365 Gateway. */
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
