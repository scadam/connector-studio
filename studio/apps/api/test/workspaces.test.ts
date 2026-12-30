import {
  approvalStatus,
  buildWorkspace,
  type Client,
  type Connection,
  isExampleOf,
  type Job,
  leftoversOf,
  OPTIONS,
  type Plugin,
  readOrder,
  recipeOf,
  takeDown,
  type Task,
  toTool,
  type Workspace,
} from '@studio/core';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Auth, Right } from '../src/auth.ts';
import { type Config, readConfig } from '../src/config.ts';
import { sampleCloud } from '../src/sample.ts';
import { MemoryStore } from '../src/store.ts';

const RIGHTS: Record<string, Right[]> = {
  admin: ['view', 'build', 'approve', 'admin'],
  maker: ['view', 'build'],
  viewer: ['view'],
};
const auth: Auth = {
  async verify(header) {
    const id = header?.replace('Bearer ', '') ?? '';
    return { id, name: id, upn: `${id}@contoso.com`, rights: RIGHTS[id] ?? [], token: id };
  },
  tokenFor: async () => 'token',
};
const TOOLS = ['get_leave_balance', 'get_connection_evidence', 'microsoft_docs_search'].map((name) =>
  toTool({ name, description: `Runs ${name}.`, annotations: { readOnlyHint: true } }),
);

let app: FastifyInstance;
let store: MemoryStore;
/** The same Studio after setup ran again, perhaps with another option. */
let update: (change?: Partial<Config>) => Promise<void>;

const send = async <T>(who: string, method: string, path: string, body?: unknown, headers = {}): Promise<T> => {
  const response = await app.inject({
    method: method as 'GET',
    url: `/api${path}`,
    headers: { authorization: `Bearer ${who}`, ...headers },
    ...(body === undefined ? {} : { payload: body as object }),
  });
  const answer = response.body ? JSON.parse(response.body) : null;
  if (response.statusCode >= 400) throw Object.assign(new Error(answer.message), { status: response.statusCode });
  return answer as T;
};
/** Does one piece of WIQD's work, as the window on somebody's PC would. */
const wiqd = async () => {
  type Work = { job: Job; server?: { built: boolean; register?: { name: string } } };
  const work = await send<Work | null>('admin', 'POST', '/jobs/claim', { machine: 'PC' });
  if (!work) return;
  // A server in Agent 365 gets built first, and then the Studio reads its tools.
  const server = `/connections/${work.job.subjectId}`;
  if (work.server?.built) await send('admin', 'POST', `${server}/build`, { machine: 'PC', connectors: {} });
  if (work.server?.register) {
    const made = { name: `${work.server.register.name}_1`, appId: '90000000-0000-4000-8000-000000000001' };
    await send('admin', 'POST', `${server}/registered`, made);
  } else if (work.server) await send('admin', 'POST', `${server}/opened`, { machine: 'PC' });
  const result = { titleId: 'T_1', connectorId: 'shared_1', package: { sha256: 'x', bytes: 1 } };
  await send('admin', 'POST', `/jobs/${work.job.id}/finish`, { machine: 'PC', ok: true, steps: [], result });
};
/** The Studio as the builder sees it. Whenever the builder waits, WIQD does something, if its window is open. */
const client = (who = 'admin', open = true): Client => ({
  call: (...request) => send(who, ...request),
  tokenFor: async () => 'token',
  pause: async () => (open ? wiqd() : undefined),
});
const create = async (recipe: string, by = client()) =>
  buildWorkspace(by, { ...(await readOrder(by, recipeOf(recipe)!)), patience: 0 });
const everything = async () => {
  const get = <T>(path: string) => send<T>('admin', 'GET', path);
  const [connections, plugins, workspaces] = await Promise.all([
    get<Connection[]>('/connections'),
    get<Plugin[]>('/plugins'),
    get<Workspace[]>('/workspaces'),
  ]);
  return { connections, plugins, workspaces };
};
const states = (tasks: Task[]) => Object.fromEntries(tasks.map((t) => [t.name, t.state]));

beforeEach(async () => {
  store = new MemoryStore();
  const cloud = {
    ...sampleCloud(),
    discover: vi.fn(async () => ({
      outcome: 'ready' as const,
      message: '',
      server: null,
      signIn: { kind: 'none' },
      tools: TOOLS,
    })),
    document: vi.fn(async () =>
      JSON.stringify({
        openapi: '3.0.1',
        info: { title: 'Prices', version: '1' },
        servers: [{ url: 'https://prices.azure.com/api/retail' }],
        paths: { '/prices': { get: { operationId: 'search_prices', summary: 'Find prices.', responses: {} } } },
      }),
    ),
    publish: vi.fn(async (_: unknown, c: Connection) => `https://gw.example/${c.slug}`),
    settled: vi.fn(async () => 'seen' as const),
    unpublish: vi.fn(async () => undefined),
    call: vi.fn(async () => ({ outcome: 'ok', message: '', code: '', text: '', ms: 5, sent: null, route: null })),
  };
  update = async (change = {}) => {
    const config = { ...readConfig({ STUDIO_MODE: 'sample' }), ...change };
    app = await buildApp({ config, store, auth, cloud: cloud as never });
  };
  await update();
  // As in a demo tenant after setup: one person who also approves.
  await send('admin', 'PUT', '/rules', { separateApprover: false });
  // The window has asked for work at least once.
  await wiqd();
});

// The made-up tenant takes a moment for each answer, and the standard demo asks for a lot.
describe('a ready-made demo', { timeout: 30_000 }, () => {
  it('turns an empty Studio into the standard demo, and does nothing twice', async () => {
    const { workspace, tasks } = await create('standard');
    // Two systems wait for an administrator's approval. Their plugins are there already, so nobody has to come back.
    const waits = tasks.filter((t) => t.state !== 'done');
    expect(waits.map((t) => [t.name, t.state])).toEqual([
      ['Jira (demo, registered)', 'skipped'],
      ['Oracle NetSuite (demo, private, registered)', 'skipped'],
    ]);
    expect(waits[0]!.detail).toMatch(/Microsoft 365 admin center/);
    const first = await everything();
    expect(first.connections.map((c) => [c.displayName, c.path, c.state])).toEqual(
      expect.arrayContaining([
        ['Microsoft Learn', 'direct', 'live'],
        ['monday.com (demo, direct)', 'direct', 'live'],
        ['Contoso HR and CRM', 'registered', 'live'],
        ['Contoso HR and CRM (via API Management)', 'gateway', 'live'],
        ['Salesforce (demo, via API Management)', 'gateway', 'live'],
        ['Contoso HR and CRM (private)', 'registered', 'live'],
        ['Microsoft Learn (via Microsoft)', 'managed', 'live'],
        ['Contoso HR and CRM (private, via Microsoft)', 'extended', 'live'],
        ['HubSpot (demo, via Kong)', 'gateway', 'live'],
        ['Zendesk (demo, via LiteLLM)', 'registered', 'live'],
      ]),
    );
    // Where the Studio holds no sign-in, it asks with the person's own.
    for (const name of ['monday.com (demo, direct)', 'HubSpot (demo, via Kong)', 'Zendesk (demo, via LiteLLM)']) {
      expect(tasks.find((t) => t.name === name)!.detail).toMatch(/^Answered a question/);
    }
    expect(first.connections).toHaveLength(20);
    expect(first.plugins).toHaveLength(15);
    expect(first.plugins.every((p) => p.state === 'deployed')).toBe(true);
    expect(workspace.connections).toHaveLength(20);
    expect(workspace.made).toHaveLength(35);
    for (const option of OPTIONS) {
      expect([option.id, first.connections.some((c) => isExampleOf(option, c))]).toEqual([option.id, true]);
    }
    const lab = first.plugins.find((p) => p.name === 'Contoso Connection Lab')!;
    expect(lab.connections).toHaveLength(6);
    // The instructions name each connection as people know it.
    expect(lab.skills[0]!.body).toContain('on Contoso HR and CRM (private, via Microsoft)'.slice(3));
    expect(lab.skills[0]!.body).not.toMatch(/\{\w/);

    // Meanwhile, the administrator has approved the two.
    await update();
    const again = await create('standard');
    expect(new Set(again.tasks.map((t) => t.state))).toEqual(new Set(['done']));
    const jira = (await everything()).connections.find((c) => c.demo === 'jira')!;
    expect(jira).toMatchObject({ state: 'live', lastScan: { via: 'gateway' } });
    expect(approvalStatus(jira)).toBe('valid');
    const second = await everything();
    expect(second.connections.map((c) => c.id).sort()).toEqual(first.connections.map((c) => c.id).sort());
    expect(second.plugins.map((p) => [p.id, p.version]).sort()).toEqual(
      first.plugins.map((p) => [p.id, p.version]).sort(),
    );
    expect(second.workspaces).toHaveLength(1);
  });

  it('takes over what another demo connected, and leaves that behind when the other one goes', async () => {
    await create('standard');
    await update();
    const { workspace: invoice, tasks } = await create('stuck-invoice');
    // SAP is there already, on a private network. Only the other two are new.
    expect(tasks.find((t) => t.name === 'SAP S/4HANA (demo, private)')?.detail).toBe('You had it already');
    expect((await everything()).connections).toHaveLength(22);
    expect(invoice.connections).toHaveLength(3);
    expect(invoice.made).toHaveLength(3);
    const all = await everything();
    const plugin = all.plugins.find((p) => p.name === 'Stuck invoice (demo)')!;
    expect(plugin.connections).toHaveLength(3);
    expect(plugin.skills[0]!.body).toContain('SAP S/4HANA (demo, private): call `get_supplier_invoice`');

    const standard = all.workspaces.find((w) => w.recipe === 'standard')!;
    const goes = leftoversOf(standard, all);
    expect(goes.plugins).toHaveLength(15);
    expect(goes.connections.map((c) => c.displayName)).not.toContain('SAP S/4HANA (demo, private)');
    await takeDown(client(), standard, goes);
    const left = await everything();
    expect(left.connections.map((c) => c.displayName).sort()).toEqual([
      'Coupa (demo)',
      'Docusign (demo)',
      'SAP S/4HANA (demo, private)',
    ]);
    expect(left.plugins.map((p) => p.name)).toEqual(['Stuck invoice (demo)']);
    // Now nothing else uses SAP, so it goes with the last demo that does.
    const [last] = left.workspaces;
    expect(leftoversOf(last!, left).connections).toHaveLength(3);
  });

  it('puts work for WIQD in line while its window is closed, and carries on later', async () => {
    const closed = client('admin', false);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000);
    const { tasks } = await create('stuck-invoice', closed);
    vi.restoreAllMocks();
    expect(states(tasks)).toMatchObject({ 'Coupa (demo)': 'done', 'Stuck invoice (demo)': 'skipped' });
    expect(tasks.at(-1)?.detail).toMatch(/Start-Studio window/);
    await wiqd();
    const { tasks: later } = await create('stuck-invoice');
    expect(later.at(-1)).toMatchObject({ state: 'done', detail: 'You had it already' });
    expect((await everything()).plugins).toHaveLength(1);
  });

  it('looks again when an earlier run was still busy, and makes nothing twice', async () => {
    const by = client();
    let late = true;
    const { tasks } = await create('stuck-invoice', {
      ...by,
      call: async <T>(...request: Parameters<Client['call']>): Promise<T> => {
        const answer = await by.call<T>(...request);
        if (!late || !request[1].endsWith('/publish')) return answer;
        late = false;
        throw Object.assign(new Error('Someone else changed this.'), { status: 409 });
      },
    });
    expect(new Set(tasks.map((t) => t.state))).toEqual(new Set(['done']));
    expect((await everything()).connections).toHaveLength(3);
  });

  it('adds what setup made possible later, and leaves out what a person took out', async () => {
    await update({ coworkEnvironmentId: '' });
    const { workspace } = await create('standard');
    expect(workspace.connections).toHaveLength(17);
    const get = async (name: string) => (await everything()).plugins.find((p) => p.name === name)!;
    const lab = await get('Contoso Connection Lab');
    const learn = (await everything()).connections.find((c) => c.displayName === 'Microsoft Learn (via Microsoft)')!;
    const without = lab.connections.filter((id) => id !== learn.id);
    await send('admin', 'PUT', `/plugins/${lab.id}`, { ...lab, connections: without });
    const help = await get('Contoso Employee Help');
    await send('admin', 'POST', `/plugins/${help.id}/withdraw`, {});
    await wiqd();

    await update();
    const { tasks } = await create('standard');
    expect((await everything()).connections).toHaveLength(20);
    const inside = (await everything()).connections.find((c) => c.path === 'extended' && !c.demo)!;
    expect(await get('Contoso Connection Lab')).toMatchObject({
      connections: [...without, inside.id],
      version: '1.0.1',
      state: 'deployed',
    });
    expect((await get('Contoso Employee Help')).state).toBe('withdrawn');
    expect(tasks.find((t) => t.name === 'Contoso Employee Help')?.detail).toMatch(/stays out/);
  });

  it('stops where somebody else has to approve', async () => {
    const { tasks } = await create('small-company', client('maker'));
    expect(new Set(tasks.map((t) => t.state))).toEqual(new Set(['skipped']));
    const { connections } = await everything();
    expect(connections.every((c) => c.review.state === 'waiting')).toBe(true);
  });
});

describe('a workspace', () => {
  const wanted = { name: 'Leave requests', about: '', connections: [] as string[] };
  const demo = (headers = {}) =>
    send<Connection>('admin', 'POST', '/demos/workday/connect', { path: 'direct' }, headers);

  it('gets what somebody makes while they look at it, and forgets what is deleted', async () => {
    const w = await send<Workspace>('admin', 'POST', '/workspaces', wanted);
    const c = await demo({ 'x-workspace': w.id });
    const now = () => send<Workspace>('admin', 'GET', `/workspaces/${w.id}`);
    expect(await now()).toMatchObject({ connections: [c.id], made: [c.id] });
    await send('admin', 'DELETE', `/connections/${c.id}`);
    expect(await now()).toMatchObject({ connections: [], made: [] });
    // One that is gone in the meantime doesn't get in the way.
    await send('admin', 'DELETE', `/workspaces/${w.id}`);
    expect((await demo({ 'x-workspace': w.id })).displayName).toBe('Workday (demo, direct)');
  });

  it('has a name of its own, and holds only what exists', async () => {
    const w = await send<Workspace>('admin', 'POST', '/workspaces', {
      ...wanted,
      connections: ['00000000-0000-4000-8000-000000000009'],
    });
    expect(w.connections).toEqual([]);
    await expect(send('admin', 'POST', '/workspaces', { ...wanted, name: 'leave REQUESTS' })).rejects.toThrow(
      /already/,
    );
    await expect(send('viewer', 'POST', '/workspaces', { ...wanted, name: 'Other' })).rejects.toThrow(/role/);
  });

  it('takes several things at once without losing any', async () => {
    const w = await send<Workspace>('admin', 'POST', '/workspaces', wanted);
    const ids = [(await demo()).id];
    for (const system of ['jira', 'asana', 'coupa', 'monday']) {
      ids.push((await send<Connection>('admin', 'POST', `/demos/${system}/connect`, { path: 'direct' })).id);
    }
    await Promise.all(ids.map((id) => send('admin', 'POST', `/workspaces/${w.id}/add`, { connections: [id] })));
    const { connections } = await send<Workspace>('admin', 'GET', `/workspaces/${w.id}`);
    expect(connections.sort()).toEqual(ids.sort());
  });
});
