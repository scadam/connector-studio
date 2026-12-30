import type { Connection, Demo, DemoData, DemoSummary } from '@studio/core';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Auth } from '../src/auth.ts';
import type { Cloud } from '../src/cloud.ts';
import { readConfig } from '../src/config.ts';
import { SampleDemos } from '../src/sample-demos.ts';
import { sampleCloud } from '../src/sample.ts';
import { MemoryStore } from '../src/store.ts';
import { MemoryVault } from '../src/work/vault.ts';
import { ByHand } from './by-hand.ts';

const auth: Auth = {
  verify: async () => ({
    id: 'admin',
    name: 'Admin',
    upn: 'admin@contoso.com',
    rights: ['view', 'build', 'approve', 'admin'],
    token: 'admin',
    origin: '',
  }),
  tokenFor: async () => 'token',
};
const records: DemoData = {
  system: 'workday',
  start: '2027-01-04',
  today: '2027-01-04',
  me: 'Admin',
  job: 'Director of Workplace Products',
  asks: [],
  changed: false,
  changes: [],
  tables: {},
};

let app: FastifyInstance;
let cloud: Cloud;

const start = (settings: Partial<ReturnType<typeof readConfig>> = {}) =>
  buildApp({
    config: { ...readConfig({ STUDIO_MODE: 'sample' }), ...settings },
    store: new MemoryStore(),
    auth,
    cloud,
    vault: new MemoryVault(),
    worker: (parts) => new ByHand(parts),
  });

const call = async (
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  body?: object,
  headers: Record<string, string> = {},
) => {
  const response = await app.inject({ method, url: `/api${url}`, headers, ...(body ? { payload: body } : {}) });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : null };
};
const connect = (path: string, id = 'workday', inside = false, apim = false) =>
  call('POST', `/demos/${id}/connect`, { path, inside, apim });

beforeEach(async () => {
  cloud = { ...sampleCloud(), publish: vi.fn(async () => 'https://gw.example/x/mcp'), settled: async () => 'seen' };
  cloud.demoData = vi.fn(async () => records);
  app = await start();
  await call('PUT', '/rules', { separateApprover: false });
});

describe('demo systems', () => {
  it('go live with their changing tools on a path without a gateway', async () => {
    const made = (await connect('direct')).body as Connection;
    expect(made).toMatchObject({ demo: 'workday', slug: 'workday-demo-direct', state: 'draft', gateway: null });
    await call('POST', `/connections/${made.id}/submit`);
    await call('POST', `/connections/${made.id}/approve`);
    const live = (await call('POST', `/connections/${made.id}/publish`)).body as Connection;
    expect(live.state).toBe('live');
    expect(live.deployed?.tools).toContain('create_worker_time_off_request');
  });

  it('may be approved by whoever made them, because nothing in them is real', async () => {
    await call('PUT', '/rules', { separateApprover: true });
    const made = (await connect('direct')).body as Connection;
    await call('POST', `/connections/${made.id}/submit`);
    expect((await call('POST', `/connections/${made.id}/approve`)).body.approval.self).toBe(true);
  });

  it('reach the private copy from inside the network, whichever gateway leads there', async () => {
    const [near, inside] = [await connect('registered', 'workday', true), await connect('extended')];
    expect(near.body.system.url).toBe('https://demo.internal.contoso.com/workday/mcp');
    expect(inside.body.system.url).toBe(near.body.system.url);
    expect(near.body.gateway).toMatchObject({ server: 'workday-demo-vnet', namespace: 'demo' });
  });

  it('exist once on each path, and once more in the private network', async () => {
    // The sample's gateway is registered in Agent 365, which decides the path whatever somebody asks for.
    expect((await connect('gateway')).body).toMatchObject({ path: 'registered', displayName: 'Workday (demo)' });
    expect((await connect('registered')).body.message).toBe('Workday (demo) exists already.');
    expect((await connect('registered', 'workday', true)).body.displayName).toBe('Workday (demo, private)');
    expect((await connect('gateway', 'monday')).status).toBe(201);
    expect((await connect('gateway', 'nothing')).status).toBe(404);
  });

  it('take the second path through API Management, which Agent 365 does not know', async () => {
    const made = (await connect('gateway', 'workday', false, true)).body;
    expect(made).toMatchObject({
      path: 'gateway',
      displayName: 'Workday (demo, via API Management)',
      slug: 'workday-demo-apim',
      gateway: { name: 'apim-contoso', tier: 'Consumption', server: 'workday-demo-apim' },
    });
    expect((await connect('gateway', 'workday', false, true)).body.message).toContain('exists already');
    // The same system can be on the third path at the same time.
    expect((await connect('registered')).body.path).toBe('registered');
    expect((await connect('gateway', 'monday', true, true)).body.message).toContain("can't reach a private network");
  });

  it('say what is missing when setup did not make them', async () => {
    app = await start({ demoPrivateUrl: '' });
    expect((await connect('registered', 'workday', true)).body.message).toContain('private copies');
    app = await start({ coworkEnvironmentId: '' });
    expect((await connect('extended')).body.message).toContain("isn't joined");
  });

  it('are known by their address, whatever a browser claims', async () => {
    const c = (await connect('direct')).body as Connection & { etag: string };
    const claimed = { ...c, demo: 'workday', system: { ...c.system, url: 'https://hr.example.com/mcp' } };
    const other = await call('POST', '/connections', { ...claimed, displayName: 'Real HR' });
    expect(other.body.demo).toBe('');
    expect((await call('POST', `/connections/${other.body.id}/submit`)).body.message).toContain(
      "“Direct to the MCP server” can't be used",
    );
    // Pointing a demo at another system takes the exception away as well.
    expect((await call('PUT', `/connections/${c.id}`, claimed)).body.demo).toBe('');
  });

  it('show each person their own records, with that person’s own sign-in', async () => {
    const signedIn = { 'x-system-token': 'their-token' };
    expect((await call('GET', '/demos/workday/data', undefined, signedIn)).body).toEqual(records);
    expect(cloud.demoData).toHaveBeenCalledWith('workday', 'their-token');
    await call('POST', '/demos/workday/reset', {}, signedIn);
    expect(cloud.demoData).toHaveBeenLastCalledWith('workday', 'their-token', true);
    expect((await call('GET', '/activity')).body[0]).toMatchObject({ action: 'Reset a demo', target: 'Workday' });
  });
});

describe('demo systems without a tenant', () => {
  it('answer every suggested question in any order, and really change', async () => {
    for (const { id } of (await call('GET', '/demos')).body as DemoSummary[]) {
      const sample = new SampleDemos();
      const { asks, tools } = (await call('GET', `/demos/${id}`)).body as Demo;
      expect(sample.data(id)).toMatchObject({ changed: false, changes: [], me: 'Adele Vance' });
      for (const [question, { tool, text }] of [...asks.entries()].reverse()) {
        const before = structuredClone(sample.data(id));
        const { answer, data } = sample.ask(id, question);
        const reads = tools.find((t) => t.name === tool)!.annotations?.readOnlyHint === true;
        expect([text, answer.done === false, answer.found === false]).toEqual([text, false, false]);
        if (reads) expect(data).toEqual(before);
        else expect(data.tables, text).not.toEqual(before.tables);
      }
      expect(sample.data(id, true)).toMatchObject({ changed: false, changes: [] });
    }
  });

  it('answer after a change what the screen shows', () => {
    const sample = new SampleDemos();
    const waiting = () => {
      const { total, tasks } = JSON.parse(sample.run('workday', 'find_business_process_tasks', {}));
      expect(tasks).toHaveLength(total);
      return total as number;
    };
    const before = waiting();
    expect(sample.ask('workday', 3).answer.message).toContain('Approved: Time Off Request: Lidia Holloway');
    expect(waiting()).toBe(before - 1);
    expect(sample.ask('workday', 2).answer.message).toContain('Sent Back');
    expect(waiting()).toBe(before - 2);
    sample.data('workday', true);
    expect(waiting()).toBe(before);
  });

  it('add up what several changes do to one amount, in any order', () => {
    const pending = (...order: number[]) => {
      const sample = new SampleDemos();
      for (const question of order) sample.ask('coupa', question);
      return Object.values(sample.data('coupa').tables.budgets!)[0]!.pending;
    };
    expect(pending(1, 3, 6)).toBe(pending(6, 1, 3));
    expect(new Set([pending(), pending(1), pending(1, 3), pending(1, 3, 6)]).size).toBe(4);
  });

  it('do something once until they start again', () => {
    const sample = new SampleDemos();
    const release = { purchase_order: '4500001287' };
    const orders = () => sample.data('s4hana').tables.purchase_orders!['4500001287'];
    const before = structuredClone(orders());
    expect(sample.run('s4hana', 'release_purchase_order', release)).toContain('Released 4500001287');
    expect(orders()).not.toEqual(before);
    expect(sample.run('s4hana', 'release_purchase_order', release)).toContain('done already');
    expect(sample.data('s4hana').changes.every((c) => c.tool === 'release_purchase_order')).toBe(true);
    // Anything else would need the real demo system.
    expect(sample.run('s4hana', 'release_purchase_order', { purchase_order: '1' })).toContain('only the suggested');
  });
});
