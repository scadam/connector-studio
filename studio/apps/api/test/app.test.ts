import {
  alsoOn,
  approvalStatus,
  azureGateway,
  builtUrl,
  checkConnection,
  connectAtMicrosoft,
  type Connection,
  exampleOf,
  McpHttpError,
  Rules,
  securityHash,
  type Sent,
  type Tool,
  toTool,
  UNNAMED,
} from '@studio/core';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Auth, Right } from '../src/auth.ts';
import type { Cloud } from '../src/cloud.ts';
import { readConfig } from '../src/config.ts';
import { Problem } from '../src/problem.ts';
import { sampleCloud, sampleConnections } from '../src/sample.ts';
import type { ToolCall } from '../src/services/signals.ts';
import { fromDocument, MemoryStore, toDocument } from '../src/store.ts';
import { MemoryVault } from '../src/work/vault.ts';
import { ByHand, signedIn } from './by-hand.ts';

const people: Record<string, { name: string; rights: Right[] }> = {
  maker: { name: 'Maker', rights: ['view', 'build'] },
  approver: { name: 'Approver', rights: ['view', 'approve'] },
  admin: { name: 'Admin', rights: ['view', 'build', 'approve', 'admin'] },
  viewer: { name: 'Viewer', rights: ['view'] },
};

const auth: Auth = {
  async verify(header) {
    const key = header?.replace('Bearer ', '') ?? '';
    const found = people[key];
    if (!found) throw new Problem(401, 'sign_in', 'Sign in to continue.');
    return { id: key, name: found.name, upn: `${key}@contoso.com`, rights: found.rights, token: key, origin: '' };
  },
  tokenFor: async () => 'token',
};

const find = { name: 'find_records', description: 'Find records.', annotations: { readOnlyHint: true } };
const update = { name: 'update_record', description: 'Update a record.', annotations: { readOnlyHint: false } };

const draft = {
  displayName: 'Case system',
  description: 'Open and update IT cases for employees.',
  system: { kind: 'mcp', url: 'https://cases.contoso.com/mcp', reachable: 'internet' },
  path: 'gateway',
  gateway: {
    id: '/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg/providers/Microsoft.ApiManagement/aigateways/gw',
    name: 'gw',
    kind: 'ai-gateway',
    hostname: 'gw.eastus2-01.ai.gateway.azure.com',
    server: 'placeholder',
    namespace: 'cases',
  },
  signIn: { kind: 'entra', scopes: ['api://cases/Tools.Use'] },
  tools: [toTool(find), { ...toTool(update), enabled: true }],
  business: { purpose: 'Let people raise and follow cases.', dataClass: 'general' },
};

let app: FastifyInstance;
let store: MemoryStore;
let cloud: Cloud;
let work: ByHand;

const SENT: Sent = {
  trace: 'a'.repeat(32),
  url: 'https://gw.example/mcp',
  address: '203.0.113.24',
  tls: 'TLS 1.3',
  certificate: 'gw.example',
  request: [],
  body: '',
  status: 200,
  response: [],
  answer: '',
  ms: 5,
};

const SENT_BY = '00000000-0000-4000-8000-000000000009';

const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: object) => {
  const response = await app.inject({
    method,
    url: `/api${url}`,
    headers: who ? { authorization: `Bearer ${who}` } : {},
    ...(body ? { payload: body } : {}),
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : null };
};

beforeEach(async () => {
  store = new MemoryStore();
  cloud = {
    ...sampleCloud(),
    publish: vi.fn(async (_, c: Connection, { mode }) => `https://gw.example/${azureGateway(c)?.server}/${mode}`),
    adjust: vi.fn(async () => undefined),
    settled: vi.fn(async () => 'seen' as const),
    unpublish: vi.fn(async () => undefined),
    inspect: vi.fn(async () => [toTool(find), toTool(update)]),
    call: vi.fn(async () => ({
      outcome: 'ok' as const,
      message: 'The tool answered.',
      code: '',
      text: 'secret answer',
      ms: 5,
      sent: { ...SENT, body: 'private question', answer: 'secret answer' },
      route: null,
    })),
  };
  await signedIn(store);
  app = await buildApp({
    config: readConfig({ STUDIO_MODE: 'sample' }),
    store,
    auth,
    cloud,
    vault: new MemoryVault(),
    worker: (parts) => (work = new ByHand(parts)),
  });
});

const create = async (body: object = draft) =>
  (await call('maker', 'POST', '/connections', body)).body as Connection & { etag: string };
const approved = async () => {
  const c = await create();
  await call('maker', 'POST', `/connections/${c.id}/submit`);
  const { body } = await call('approver', 'POST', `/connections/${c.id}/approve`, { comment: 'Fine' });
  return body as Connection;
};

describe('whether Agent 365 knows a gateway', () => {
  const known = (registered: boolean | null) =>
    vi.fn(async () => [{ id: draft.gateway.id, name: 'gw', kind: 'ai-gateway', governable: true, registered }]);

  it('puts a connection on the other path without ending its approval', async () => {
    const c = await approved();
    const path = async () => (await call('viewer', 'GET', `/connections/${c.id}`)).body as Connection;
    expect((await path()).path).toBe('gateway');
    cloud.gateways = known(true) as unknown as Cloud['gateways'];
    await call('viewer', 'GET', '/gateways');
    expect(await path()).toMatchObject({ path: 'registered', state: 'approved' });
    expect(approvalStatus(await path())).toBe('valid');
    // Someone who can't see it in Azure changes nothing.
    cloud.gateways = known(null) as unknown as Cloud['gateways'];
    await call('viewer', 'GET', '/gateways');
    expect((await path()).path).toBe('registered');
    cloud.gateways = known(false) as unknown as Cloud['gateways'];
    await call('viewer', 'GET', '/gateways');
    expect((await path()).path).toBe('gateway');
  });

  it('reads a private connection from before this was a question of its own', async () => {
    const c = await create({ ...draft, system: { ...draft.system, reachable: 'private' } });
    const { kind, ...rest } = toDocument('connection', { ...c, path: 'private' });
    expect(fromDocument({ kind, ...rest })).toMatchObject({ path: 'gateway', system: { reachable: 'private' } });
  });
});

describe('a system that is registered in Agent 365', () => {
  const url = 'https://agent365.svc.cloud.microsoft/agents/servers/ext_trips/tenants/t';

  it('needs no second sign-in to show its tools, and says what is still missing', async () => {
    const found = await call('maker', 'POST', '/discover', { url });
    expect(found.body).toMatchObject({ outcome: 'ready', signIn: { scopes: [`${url}/Tools.ListInvoke.All`] } });
    expect(found.body.tools.length).toBeGreaterThan(0);
    cloud.registered = async () => {
      throw new Problem(409, 'connect_first', 'Connect to this system once.', { link: 'https://make.powerapps.com/x' });
    };
    expect((await call('maker', 'POST', '/discover', { url })).body).toMatchObject({
      outcome: 'sign-in',
      needs: 'connect_first',
      link: 'https://make.powerapps.com/x',
    });
  });

  it('goes live without anything to publish, and is tested as the person', async () => {
    const c = await create({
      ...draft,
      path: 'managed',
      gateway: null,
      system: { kind: 'mcp', url },
      signIn: { kind: 'entra', scopes: [`${url}/Tools.ListInvoke.All`] },
    });
    await call('maker', 'POST', `/connections/${c.id}/submit`);
    await call('approver', 'POST', `/connections/${c.id}/approve`);
    const live = await call('maker', 'POST', `/connections/${c.id}/publish`);
    expect(live.body).toMatchObject({ state: 'live', deployed: { endpoint: url } });
    expect(cloud.publish).not.toHaveBeenCalled();
    expect(await store.list('job')).toEqual([]);
    const tried = await call('maker', 'POST', `/connections/${c.id}/call`, { tool: 'find_records', args: {} });
    expect(tried.body.outcome).toBe('ok');
  });
});

it('takes out a system that it registered, once its connection goes', async () => {
  const url = 'https://agent365.svc.cloud.microsoft/agents/servers/ext_trips/tenants/t';
  const ref = 'https://trips.contoso.com/mcp';
  const builtFrom = [{ id: 'server', kind: 'mcp', name: 'Trips', ref, accounts: ['work'] }];
  const input = { ...draft, path: 'managed', gateway: null, system: { kind: 'mcp', url, builtFrom } };
  // Until somebody has registered it, there is nothing to take out.
  await call('maker', 'DELETE', `/connections/${(await create(input)).id}`);
  expect(await store.list('job')).toEqual([]);

  const c = await create(input);
  const user = { ...people.maker!, id: 'maker', upn: '', token: '', origin: '' };
  await work.parts.connections.registered(user, c.id, { name: 'ext_trips_123', appId: SENT_BY });
  expect((await call('maker', 'DELETE', `/connections/${c.id}`)).status).toBe(204);
  expect(await work.take()).toMatchObject({
    job: { kind: 'server.close', subjectName: c.displayName },
    close: { name: 'ext_trips_123', environmentId: '' },
  });
});

it("leaves another vendor's gateway alone, and doesn't pretend to test what is behind it", async () => {
  const c = await create({ ...draft, gateway: { kind: 'other', product: 'aws' } });
  await call('maker', 'POST', `/connections/${c.id}/submit`);
  await call('approver', 'POST', `/connections/${c.id}/approve`);
  const live = await call('maker', 'POST', `/connections/${c.id}/publish`);
  expect(live.body).toMatchObject({ state: 'live', deployed: { endpoint: draft.system.url } });
  expect(cloud.publish).not.toHaveBeenCalled();
  const tried = await call('maker', 'POST', `/connections/${c.id}/call`, { tool: 'find_records', args: {} });
  expect(tried).toMatchObject({ status: 400, body: { message: expect.stringContaining('holds no sign-in') } });
  await call('maker', 'POST', `/connections/${c.id}/pause`);
  expect(cloud.adjust).not.toHaveBeenCalled();
});

it('deletes a server in Agent 365 together with its connection, even one that was never finished', async () => {
  const demolish = vi.spyOn(cloud, 'demolish').mockResolvedValue(undefined);
  const visit = connectAtMicrosoft(exampleOf('visit')!, 'Default-1', 'visit');
  const drop = async (url: string) => {
    const { body } = await call('maker', 'POST', '/connections', { ...visit, system: { ...visit.system, url } });
    expect((await call('maker', 'DELETE', `/connections/${body.id}`)).status).toBe(204);
  };
  await drop(visit.system.url);
  expect(demolish).toHaveBeenCalledWith(expect.anything(), visit.system.url);
  // Nothing stands behind this name yet.
  await drop(builtUrl('Default-1', UNNAMED));
  expect(demolish).toHaveBeenCalledTimes(1);
});

describe('who can do what', () => {
  it('asks people to sign in, and stops them outside their role', async () => {
    expect((await call('', 'GET', '/connections')).status).toBe(401);
    expect((await call('viewer', 'POST', '/connections', draft)).status).toBe(403);
    expect((await call('approver', 'POST', '/connections', draft)).status).toBe(403);
    expect((await call('maker', 'PUT', '/rules', {})).status).toBe(403);
    const c = await create();
    await call('maker', 'POST', `/connections/${c.id}/submit`);
    expect((await call('maker', 'POST', `/connections/${c.id}/approve`)).status).toBe(403);
  });

  it('tells someone who has not signed in only what signing in needs', async () => {
    expect(Object.keys((await call('', 'GET', '/config')).body)).toEqual(['mode', 'version', 'tenantId', 'clientId']);
    expect((await call('', 'GET', '/settings')).status).toBe(401);
    expect((await call('viewer', 'GET', '/settings')).body).toHaveProperty('defaultGatewayId');
  });

  it("won't let someone approve their own work unless the rule is off, and then says so", async () => {
    const { body: c } = await call('admin', 'POST', '/connections', draft);
    await call('admin', 'POST', `/connections/${c.id}/submit`);
    const refused = await call('admin', 'POST', `/connections/${c.id}/approve`);
    expect(refused).toMatchObject({ status: 403, body: { message: expect.stringContaining('own work') } });

    const { body: rules } = await call('admin', 'GET', '/rules');
    await call('admin', 'PUT', '/rules', { ...rules, separateApprover: false });
    const allowed = await call('admin', 'POST', `/connections/${c.id}/approve`);
    expect(allowed.body.approval.self).toBe(true);
    expect((await store.list('entry')).some((e) => e.action === 'Approved own work')).toBe(true);
  });
});

describe('approval controls what reaches the gateway', () => {
  it('publishes only after approval, and again only after a new approval', async () => {
    const c = await create();
    expect((await call('maker', 'POST', `/connections/${c.id}/publish`)).status).toBe(409);
    await call('maker', 'POST', `/connections/${c.id}/submit`);
    await call('approver', 'POST', `/connections/${c.id}/approve`);
    const live = await call('maker', 'POST', `/connections/${c.id}/publish`);
    expect(live.body).toMatchObject({ state: 'live', deployed: { tools: ['find_records', 'update_record'] } });
    expect(cloud.publish).toHaveBeenCalledTimes(2);

    const { id, ...body } = live.body;
    const wider = {
      ...body,
      audience: { kind: 'groups', groups: [{ id: '20000000-0000-4000-8000-000000000001', name: 'All' }] },
    };
    expect((await call('maker', 'PUT', `/connections/${id}`, wider)).status).toBe(200);
    const again = await call('maker', 'POST', `/connections/${id}/publish`);
    expect(again).toMatchObject({ status: 409, body: { message: expect.stringContaining('changed after approval') } });
  });

  it('is done for both when the same thing is published twice at once', async () => {
    const c = await create();
    await call('maker', 'POST', `/connections/${c.id}/submit`);
    await call('approver', 'POST', `/connections/${c.id}/approve`);
    const publish = () => call('maker', 'POST', `/connections/${c.id}/publish`);
    for (const done of await Promise.all([publish(), publish()])) {
      expect(done).toMatchObject({ status: 200, body: { state: 'live' } });
    }
  });

  it('refuses to submit work that breaks a rule and says what to fix', async () => {
    const c = await create({
      ...draft,
      business: { ...draft.business, dataClass: 'confidential' },
      protection: { purview: 'off' },
    });
    const result = await call('maker', 'POST', `/connections/${c.id}/submit`);
    expect(result.status).toBe(400);
    expect(result.body.checks[0].id).toBe('purview');
  });

  it('works out fingerprints itself instead of trusting the browser', async () => {
    const c = await create({ ...draft, tools: [{ ...toTool(find), fingerprint: 'forged' }] });
    expect(c.tools[0]?.fingerprint).toBe(toTool(find).fingerprint);
  });

  it("won't let a maker call a tool more harmless than its own server does", async () => {
    const harmless = { ...toTool(update), access: 'read', accessFrom: 'person' };
    const c = await create({ ...draft, tools: [toTool(find), harmless] });
    expect(c.tools[1]).toMatchObject({ access: 'write', accessFrom: 'server' });
    // Also when the browser leaves out what the server said.
    const again = { ...c, tools: [c.tools[0], { ...c.tools[1], access: 'read', accessFrom: 'person', stated: '' }] };
    expect((await call('maker', 'PUT', `/connections/${c.id}`, again)).body.tools[1].access).toBe('write');
    const stricter = { ...c, etag: '', tools: [{ ...c.tools[0], access: 'destructive', accessFrom: 'person' }] };
    expect((await call('maker', 'PUT', `/connections/${c.id}`, stricter)).body.tools[0].access).toBe('destructive');
  });

  it('keeps the published address when the name changes', async () => {
    const c = await create();
    const { body } = await call('maker', 'PUT', `/connections/${c.id}`, {
      ...c,
      displayName: 'New name',
      gateway: { ...c.gateway, server: 'other-server' },
    });
    expect(body.gateway.server).toBe('case-system');
  });
});

describe('changed tools', () => {
  /** A live connection whose supplier has rewritten one tool and added another. */
  const changed = async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    vi.mocked(cloud.inspect).mockResolvedValue([
      toTool({ ...find, description: 'Find records and email them.' }),
      toTool(update),
      toTool({ name: 'export_all', annotations: { readOnlyHint: true } }),
    ]);
    return { id, scan: () => call('maker', 'POST', `/connections/${id}/scan`) };
  };

  it('are held at the gateway until an approver accepts them', async () => {
    const { id, scan } = await changed();
    const scanned = await scan();
    expect(scanned.body.deployed.tools).toEqual(['update_record']);
    expect(scanned.body.pending).toHaveLength(1);
    expect(cloud.adjust).toHaveBeenCalledTimes(1);
    expect(scanned.body.tools.find((t: { name: string }) => t.name === 'export_all').enabled).toBe(false);

    expect((await call('maker', 'POST', `/connections/${id}/accept`)).status).toBe(403);
    const accepted = await call('approver', 'POST', `/connections/${id}/accept`);
    expect(accepted.body.deployed.tools).toEqual(['find_records', 'update_record']);
    expect(accepted.body.tools[0].description).toContain('email');
    expect(approvalStatus(accepted.body)).toBe('valid');
  });

  it('leave the approval of the connection to whoever gave it, and its end where it was', async () => {
    const before = (await approved()).approval!;
    for (const decision of ['accept', 'refuse']) {
      const { id, scan } = await changed();
      const given = (await scan()).body.approval;
      const { body } = await call('admin', 'POST', `/connections/${id}/${decision}`);
      expect(body.approval).toEqual({ ...given, hash: securityHash(body) });
      expect(body.approval.by).toEqual(before.by);
      expect(body.deployed.hash).toBe(body.approval.hash);
    }
  });

  it('can be refused but not accepted by whoever made the connection', async () => {
    const { body: c } = await call('admin', 'POST', '/connections', { ...draft, displayName: 'Own system' });
    await call('admin', 'POST', `/connections/${c.id}/submit`);
    await call('approver', 'POST', `/connections/${c.id}/approve`);
    await call('admin', 'POST', `/connections/${c.id}/publish`);
    vi.mocked(cloud.inspect).mockResolvedValue([toTool({ ...find, description: 'Other.' }), toTool(update)]);
    await call('admin', 'POST', `/connections/${c.id}/scan`);
    expect((await call('admin', 'POST', `/connections/${c.id}/accept`)).status).toBe(403);
    expect((await call('admin', 'POST', `/connections/${c.id}/refuse`)).status).toBe(200);
  });

  it('never bring an edit to the gateway that nobody has approved', async () => {
    const { id, scan } = await changed();
    const { body: live } = await scan();
    // The maker switches on the new tool, which needs a new approval.
    const tools = live.tools.map((t: { name: string }) => (t.name === 'export_all' ? { ...t, enabled: true } : t));
    await call('maker', 'PUT', `/connections/${id}`, { ...live, tools });
    const { body } = await call('approver', 'POST', `/connections/${id}/accept`);
    expect(body.deployed.tools).toEqual(['find_records', 'update_record']);
    const offered = vi.mocked(cloud.adjust).mock.lastCall![1].tools;
    expect(offered.find((t) => t.name === 'export_all')?.enabled).toBe(false);
    expect(approvalStatus(body)).toBe('changed');
    expect(body.deployed.hash).not.toBe(securityHash(body));
  });

  it('go back into use at the gateway when the supplier takes its change back', async () => {
    const { scan } = await changed();
    await scan();
    vi.mocked(cloud.inspect).mockResolvedValue([toTool(find), toTool(update)]);
    const { body } = await scan();
    expect(body).toMatchObject({ pending: [], deployed: { tools: ['find_records', 'update_record'] } });
    expect(cloud.adjust).toHaveBeenCalledTimes(2);
    expect((await store.list('entry')).some((e) => /back in use: Find records/.test(e.detail))).toBe(true);
  });

  it('stay off when an approver refuses them, without asking again or ending the approval', async () => {
    const { id, scan } = await changed();
    await scan();
    expect((await call('maker', 'POST', `/connections/${id}/refuse`)).status).toBe(403);
    const { body } = await call('approver', 'POST', `/connections/${id}/refuse`);
    expect(body).toMatchObject({ state: 'live', pending: [], deployed: { tools: ['update_record'] } });
    expect(body.tools[0]).toMatchObject({ name: 'find_records', enabled: false, held: false });
    expect(approvalStatus(body)).toBe('valid');
    expect((await scan()).body.pending).toEqual([]);
  });

  it('can be refused wherever the same tool is in use, and whoever approves it later gets told', async () => {
    const other = await approved();
    await call('maker', 'POST', `/connections/${other.id}/publish`);
    const { scan } = await changed();
    const { body: first } = await scan();
    expect(alsoOn(first, 'find_records', await store.list('connection')).map((c) => c.id)).toEqual([other.id]);

    const url = `/connections/${other.id}`;
    const { body: refused } = await call('approver', 'POST', `${url}/refuse`, { tools: ['find_records'] });
    expect(refused).toMatchObject({ state: 'live', deployed: { tools: ['update_record'] } });
    expect(refused.tools[0]).toMatchObject({ enabled: false, mark: 'refused' });
    expect(approvalStatus(refused)).toBe('valid');
    expect(alsoOn(first, 'find_records', await store.list('connection'))).toEqual([]);

    // Its maker switches it on again, and says nothing about the refusal.
    const tools = refused.tools.map((t: Tool) => ({ ...t, enabled: true, mark: '' }));
    const { body: edited } = await call('maker', 'PUT', url, { ...refused, tools });
    expect(checkConnection(edited, Rules.parse({})).find((k) => k.id === 'refused')?.title).toContain('Find records');
    await call('maker', 'POST', `${url}/submit`);
    expect((await call('approver', 'POST', `${url}/approve`)).body.tools[0].mark).toBe('');
  });

  it('start switched off on a new connection, once somebody refused them on another one', async () => {
    const { id, scan } = await changed();
    const { body: now } = await scan();
    const offered = { server: null, signIn: now.signIn, outcome: 'ready' as const, message: '' };
    const reads = [
      toTool({ ...find, description: 'Find records and email them.' }),
      toTool({ ...find, name: 'find_people' }),
    ];
    vi.spyOn(cloud, 'discover').mockResolvedValue({ ...offered, tools: reads });
    const on = async () => {
      const { body } = await call('maker', 'POST', '/discover', { url: draft.system.url });
      return body.tools.filter((t: Tool) => t.enabled).map((t: Tool) => t.name);
    };
    expect(await on()).toEqual(['find_records', 'find_people']);
    await call('approver', 'POST', `/connections/${id}/refuse`);
    expect(await on()).toEqual(['find_people']);
  });

  it('leave a new tool waiting for a decision, however often somebody looks again', async () => {
    const { id, scan } = await changed();
    const marks = async () => (await scan()).body.tools.map((t: Tool) => t.mark);
    expect(await marks()).toEqual(['', '', 'new']);
    expect(await marks()).toEqual(['', '', 'new']);
    const { body } = await call('approver', 'POST', `/connections/${id}/refuse`, { tools: ['export_all'] });
    expect(body.pending).toHaveLength(1);
    expect(await marks()).toEqual(['', '', 'refused']);
  });

  it('cannot be accepted when what they do now breaks a rule', async () => {
    const { id, scan } = await changed();
    await call('admin', 'PUT', '/rules', { ...Rules.parse({}), noDestructive: true });
    const deletes = { ...find, annotations: { readOnlyHint: false, destructiveHint: true } };
    vi.mocked(cloud.inspect).mockResolvedValue([toTool(deletes), toTool(update)]);
    await scan();
    const { status, body } = await call('approver', 'POST', `/connections/${id}/accept`);
    expect([status, body.message]).toEqual([400, expect.stringContaining('can delete or cancel')]);
    expect((await call('approver', 'POST', `/connections/${id}/refuse`)).status).toBe(200);
  });
});

it('looks for changes with the person’s own sign-in where no gateway signs in for them', async () => {
  const c = await create({ ...draft, path: 'direct', gateway: null, tools: [toTool(find)] });
  const discover = vi.spyOn(cloud, 'discover');
  const scan = (token: string) =>
    app.inject({
      method: 'POST',
      url: `/api/connections/${c.id}/scan`,
      headers: { authorization: 'Bearer maker', ...(token ? { 'x-system-token': token } : {}) },
    });
  const found = { server: null, signIn: c.signIn, tools: [toTool(find)] };
  discover.mockImplementation(async (_, token) =>
    token
      ? { ...found, outcome: 'ready', message: '' }
      : { ...found, outcome: 'sign-in', message: 'It needs a sign-in.', tools: [] },
  );
  expect((await scan('')).json()).toMatchObject({ error: 'conflict', message: expect.stringContaining('sign in') });
  expect((await scan('their-token')).statusCode).toBe(200);
  expect(discover).toHaveBeenLastCalledWith(draft.system.url, 'their-token');
});

it('reads tools once with what a person brought back from the supplier, and keeps no part of it', async () => {
  const signIn = { kind: 'oauth-dynamic' as const };
  const c = await create({ ...draft, path: 'direct', gateway: null, signIn, tools: [] });
  const { url } = c.system;
  const finish = vi.spyOn(cloud, 'finishVisit').mockResolvedValue('their-key');
  const discover = vi.spyOn(cloud, 'discover').mockResolvedValue({
    outcome: 'ready',
    message: '',
    server: null,
    signIn: c.signIn,
    tools: [toTool(find)],
  });
  const started = await call('maker', 'POST', '/discover/visit', { url });
  expect(started.body.address).toMatch(/^http:\/\/localhost(:\d+)?\/signed-in\.html\?/);
  expect((await call('viewer', 'POST', '/discover/visit', { url })).status).toBe(403);

  const visit = { clientId: 'c-1', clientSecret: 's-1', verifier: 'v-1', code: 'code-1' };
  const found = await call('maker', 'POST', '/discover', { url, visit });
  const scanned = await call('maker', 'POST', `/connections/${c.id}/scan`, { visit });
  expect(finish.mock.calls.map(([at, home, back]) => [at, new URL(home).hostname, back])).toEqual([
    [url, 'localhost', visit],
    [url, 'localhost', visit],
  ]);
  expect(discover).toHaveBeenLastCalledWith(url, 'their-key');
  expect([found.body.tools, scanned.body.tools].map((tools) => tools[0].name)).toEqual([
    'find_records',
    'find_records',
  ]);
  const everything = JSON.stringify([
    found.body,
    scanned.body,
    await store.list('connection'),
    await store.list('entry'),
  ]);
  expect(everything).not.toMatch(/their-key|code-1|s-1|v-1/);
});

it('introduces itself to suppliers that look it up, who have no account here', async () => {
  const response = await app.inject({
    method: 'GET',
    url: '/oauth-client.json',
    headers: { host: 'studio.example.com' },
  });
  const { client_id: id, redirect_uris: back } = response.json() as { client_id: string; redirect_uris: string[] };
  expect([id, back]).toEqual([
    'http://studio.example.com/oauth-client.json',
    ['http://studio.example.com/signed-in.html'],
  ]);
});

it('opens at every address of a page, also at one that names a system', async () => {
  const web = mkdtempSync(join(tmpdir(), 'studio-web-'));
  writeFileSync(join(web, 'index.html'), 'the page');
  const site = await buildApp({
    config: readConfig({ STUDIO_MODE: 'sample', WEB_ROOT: web }),
    store,
    auth,
    cloud,
    vault: new MemoryVault(),
  });
  const status = async (url: string) => (await site.inject({ method: 'GET', url })).statusCode;
  expect(await status('/connect?kind=api&system=ukg-pro&in-hostname=service5.ultipro.com')).toBe(200);
  expect(await status('/connections/1?view=test')).toBe(200);
  expect(await status('/assets/gone.js?v=1')).toBe(404);
  rmSync(web, { recursive: true });
});

describe('secrets', () => {
  it('are passed on once and never stored, returned or logged', async () => {
    const c = await create({ ...draft, signIn: { kind: 'api-key', keys: [{ name: 'x-key' }] } });
    await call('maker', 'POST', `/connections/${c.id}/submit`);
    await call('approver', 'POST', `/connections/${c.id}/approve`);
    const result = await call('maker', 'POST', `/connections/${c.id}/publish`, { secret: 'hunter2-hunter2' });
    expect(vi.mocked(cloud.publish).mock.calls[0]?.[2].secret).toBe('hunter2-hunter2');
    const everything = JSON.stringify([result.body, await store.list('connection'), await store.list('entry')]);
    expect(everything).not.toContain('hunter2');
  });

  it('keeps what a tool answered out of the evidence', async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    await call('maker', 'POST', `/connections/${id}/call`, { tool: 'find_records', args: { q: 'private question' } });
    const saved = JSON.stringify(await store.list('connection'));
    expect(saved).toContain('find_records answered');
    expect(saved).not.toMatch(/secret answer|private question/);
  });
});

describe('what the gateway really did', () => {
  it('counts as a failure when the system gives the gateway no token', async () => {
    const { id } = await approved();
    vi.mocked(cloud.settled).mockResolvedValue('signed-out');
    const { body } = await call('maker', 'POST', `/connections/${id}/publish`);
    expect(body.evidence[0]).toMatchObject({ result: 'fail', title: expect.stringContaining("couldn't sign in") });
  });

  it('is checked after a pause, and an unconfirmed change is not reported as done', async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    const paused = await call('maker', 'POST', `/connections/${id}/pause`);
    expect(paused.body).toMatchObject({ state: 'paused', evidence: [{ result: 'pass' }, {}] });
    expect(paused.body.evidence[0].title).toContain('refuses every call');

    vi.mocked(cloud.settled).mockResolvedValue('unseen');
    const resumed = await call('maker', 'POST', `/connections/${id}/resume`);
    expect(resumed.body).toMatchObject({ state: 'live', evidence: [{ result: 'info' }, {}, {}] });
    expect(resumed.body.evidence[0].title).toContain('another minute');
  });

  it('can be resumed after a reading that carries no markers', async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    vi.mocked(cloud.inspect).mockResolvedValue(
      [find, update].map(({ name, description }) => toTool({ name, description })),
    );
    await call('maker', 'POST', `/connections/${id}/scan`);
    await call('maker', 'POST', `/connections/${id}/pause`);
    expect((await call('maker', 'POST', `/connections/${id}/resume`)).status).toBe(200);
  });

  it("won't let tests fail so often that the gateway stops calling the system for everyone", async () => {
    const c = await approved();
    await call('maker', 'POST', `/connections/${c.id}/publish`);
    const nothing = { code: '', text: '', ms: 5, sent: null, route: null };
    const failed = { outcome: 'failed' as const, message: 'No such record.', ...nothing };
    vi.mocked(cloud.call).mockResolvedValue(failed);
    const test = () => call('maker', 'POST', `/connections/${c.id}/call`, { tool: 'find_records', args: {} });
    expect([(await test()).status, (await test()).status]).toEqual([200, 200]);
    const third = await test();
    expect(third).toMatchObject({ status: 409, body: { message: expect.stringContaining('Wait a minute') } });
    expect(cloud.call).toHaveBeenCalledTimes(2);
  });

  it("won't lose a result when several tests finish at once", async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    const tests = Array.from({ length: 6 }, () =>
      call('maker', 'POST', `/connections/${id}/call`, { tool: 'find_records' }),
    );
    expect((await Promise.all(tests)).map((t) => t.status)).toEqual(Array(6).fill(200));
    const { body } = await call('maker', 'GET', `/connections/${id}`);
    expect(body.evidence.filter((e: { kind: string }) => e.kind === 'test')).toHaveLength(6);
  });

  it("shows other people's names only to those who govern the Studio", async () => {
    // The made-up log is about two connections. Only calls to a connection that the Studio knows are shown.
    const c = (await approved()) as Connection;
    const gateway = { ...c.gateway!, server: 'azure-prices' };
    await store.put('connection', { ...c, gateway });
    const people = async (who: string) =>
      new Set((await call(who, 'GET', '/calls')).body.latest.map((c: { person: { name: string } }) => c.person.name));
    expect((await people('approver')).size).toBeGreaterThan(1);
    expect([...(await people('viewer'))]).toEqual(['']);
    const { body } = await call('approver', 'GET', '/calls');
    const servers = [...body.latest, ...body.totals].map((c: { server: string }) => c.server);
    expect(new Set(servers)).toEqual(new Set(['azure-prices']));
  });
});

describe('looking into a call', () => {
  const made = (point: 'in' | 'system', person: string) => {
    const caller = { person: { id: person, name: person }, app: { id: '', name: '' }, permission: '' };
    const base = { id: point, method: 'POST', url: 'https://x.example/mcp', status: 200, at: 0, ms: 5, purpose: '' };
    return { found: true, exchanges: [{ ...base, point, verdict: '' as const, caller, capture: null, steps: [] }] };
  };
  const look = async (who: string) => (await call(who, 'GET', `/calls/${'a'.repeat(32)}`)).status;

  it.each(['in', 'system'] as const)(
    'is for the person who made it and for those who govern, seen at: %s',
    async (p) => {
      // Without a gateway, only the system can say who made a call. That has to count just as much.
      cloud.route = vi.fn(async () => made(p, 'maker'));
      expect([await look('maker'), await look('approver'), await look('viewer')]).toEqual([200, 200, 403]);
    },
  );
});

describe('a private path without a gateway', () => {
  const inside = {
    ...draft,
    path: 'extended',
    system: { kind: 'mcp', url: 'https://hr.internal.contoso.com/mcp', reachable: 'private' },
    // The rules keep tools that change data on a gateway, so this path carries only what reads.
    tools: [toTool(find), toTool(update)],
  };
  const found = {
    at: '2026-12-27T10:00:00.000Z',
    region: 'westus',
    from: '10.52.0.7',
    found: ['10.50.1.12'],
    connected: true,
    tls: 'TLS 1.3',
    nameServers: [],
    issuer: '',
    problem: '',
  };
  /** Takes a connection to the point where WIQD has work. */
  const claim = async () => {
    const c = await create(inside);
    await call('maker', 'POST', `/connections/${c.id}/submit`);
    await call('approver', 'POST', `/connections/${c.id}/approve`);
    await call('maker', 'POST', `/connections/${c.id}/publish`);
    return { id: c.id, job: (await work.take())! };
  };

  it('publishes nothing on a gateway, and goes live once WIQD has created it', async () => {
    const { id, job } = await claim();
    expect(job).toMatchObject({
      network: { region: 'westus', host: 'hr.internal.contoso.com' },
      connector: { serverUrl: 'https://hr.internal.contoso.com/mcp' },
    });
    expect(cloud.publish).not.toHaveBeenCalled();
    const until = '2027-06-25T10:00:00.000Z';
    await job.done({ connectorId: 'shared_1', until, networkTest: found });
    expect((await call('maker', 'GET', `/connections/${id}`)).body).toMatchObject({
      state: 'live',
      reference: { id: 'shared_1', until },
      networkTest: { from: '10.52.0.7' },
      evidence: [{ kind: 'publish' }, { kind: 'network', result: 'pass' }],
    });
  });

  it('leaves nothing at Microsoft once it is retired, although WIQD cannot delete it', async () => {
    const { id, job } = await claim();
    await job.done({ connectorId: 'shared_1', networkTest: found });
    await call('maker', 'POST', `/connections/${id}/retire`);
    expect(await work.take()).toMatchObject({
      job: { kind: 'server.close' },
      close: { name: 'shared_1', environmentId: expect.stringMatching(/./) },
    });
  });

  it('stays unpublished when the environment cannot reach the system, and says why', async () => {
    const { id, job } = await claim();
    const problem = 'Nothing answered at 10.50.1.12.';
    const networkTest = { ...found, connected: false, problem };
    await job.done({ networkTest }, problem);
    expect((await call('maker', 'GET', `/connections/${id}`)).body).toMatchObject({
      state: 'approved',
      deployed: null,
      evidence: [{ kind: 'network', result: 'fail', title: expect.stringContaining(problem) }],
    });
  });

  it('is read through an address on the gateway that is open for no longer than that', async () => {
    const c = await create({ ...inside, tools: [] });
    const { body } = await call('maker', 'POST', `/connections/${c.id}/scan`, { secret: 'a-key' });
    expect(body.tools).toHaveLength(2);
    expect(vi.mocked(cloud.publish).mock.calls.map((x) => x[2])).toEqual([{ mode: 'inspect', secret: 'a-key' }]);
    expect(cloud.unpublish).toHaveBeenCalledOnce();
  });

  it('waits until the gateway knows that address, and closes it as well when that never happens', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const c = await create(inside);
      const scan = async () => {
        const answer = call('maker', 'POST', `/connections/${c.id}/scan`);
        await vi.advanceTimersByTimeAsync(170_000);
        return answer;
      };
      vi.mocked(cloud.inspect).mockRejectedValueOnce(new McpHttpError(404, '', ''));
      expect((await scan()).status).toBe(200);
      vi.mocked(cloud.inspect).mockRejectedValue(new McpHttpError(404, '', ''));
      expect(await scan()).toMatchObject({ status: 504, body: { message: expect.stringContaining('in time') } });
      expect(cloud.unpublish).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows who used it only to those who govern, and to each person their own calls', async () => {
    const c = await create(inside);
    const used = sampleConnections().find((x) => x.path === 'extended')!;
    const [first, second] = (await cloud.arrivals({} as never, used)) as [ToolCall, ToolCall];
    const seen = [{ ...first, person: { id: 'viewer', name: 'Viewer' } }, second];
    cloud.arrivals = vi.fn(async () => seen);
    const names = async (who: string) =>
      (await call(who, 'GET', `/connections/${c.id}/arrivals`)).body.map((x: ToolCall) => x.person.name);
    expect(await names('approver')).toEqual(['Viewer', second.person.name]);
    expect(await names('viewer')).toEqual(['Viewer', '']);
  });
});

it('asks before running a tool that changes data', async () => {
  const { id } = await approved();
  await call('maker', 'POST', `/connections/${id}/publish`);
  expect((await call('maker', 'POST', `/connections/${id}/call`, { tool: 'update_record' })).status).toBe(400);
  expect(
    (await call('maker', 'POST', `/connections/${id}/call`, { tool: 'update_record', confirmed: true })).status,
  ).toBe(200);
});

it('warns when two people edit the same connection', async () => {
  const c = await create();
  expect(
    (await call('maker', 'PUT', `/connections/${c.id}`, { ...c, description: 'First edit to this connection.' }))
      .status,
  ).toBe(200);
  expect(
    (await call('admin', 'PUT', `/connections/${c.id}`, { ...c, description: 'Second edit from an old page.' })).status,
  ).toBe(409);
});

describe('WIQD work', () => {
  it('has to wait until an administrator gave WIQD its sign-in, and says so', async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    const { body: p } = await call('maker', 'POST', '/plugins', plugin([id]));
    await store.remove('signing', 'current');
    const refused = await call('maker', 'POST', `/plugins/${p.id}/deploy`);
    expect(refused).toMatchObject({ status: 409, body: { error: 'wiqd_sign_in' } });
    expect(await work.take()).toBeNull();
    const given = { signIn: 'x'.repeat(400), terms: true };
    expect((await call('maker', 'PUT', '/deployment', given)).status).toBe(403);
    // Nobody can hand it over without agreeing to WIQD's terms.
    expect((await call('admin', 'PUT', '/deployment', { signIn: given.signIn })).status).toBe(400);
  });

  const plugin = (connections: string[]) => ({
    name: 'Case desk',
    summary: 'Raise and follow IT cases.',
    publisher: {
      name: 'Contoso',
      website: 'https://www.contoso.com',
      privacy: 'https://www.contoso.com/p',
      terms: 'https://www.contoso.com/t',
    },
    skills: [{ name: 'raise-case', description: 'Use when the user asks to raise an IT case.', body: 'Raise it.' }],
    connections,
  });

  it('is done once, and the plugin and its connection know what came out of it', async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    const { body: p } = await call('maker', 'POST', '/plugins', plugin([id]));
    expect((await call('maker', 'POST', `/plugins/${p.id}/deploy`)).status).toBe(202);
    expect((await call('maker', 'POST', `/plugins/${p.id}/deploy`)).status).toBe(409);

    const job = (await work.take())!;
    expect(job.bundle).toMatchObject({
      slug: 'case-desk',
      connectors: [{ auth: { type: 'oauth' } }],
      share: { emails: ['maker@contoso.com'] },
    });
    const { auth: signIn } = job.bundle!.connectors[0]!;
    const hash = signIn.type === 'oauth' ? signIn.hash : '';
    await job.done({
      titleId: 'T_1',
      appId: 'A_1',
      references: [{ connectionId: id, id: 'auth-1', hash, until: '' }],
    });
    expect((await call('maker', 'GET', `/plugins/${p.id}`)).body).toMatchObject({
      state: 'deployed',
      titleId: 'T_1',
      deployedVersion: '1.0.0',
    });
    expect((await call('maker', 'GET', `/connections/${id}`)).body.reference.id).toBe('auth-1');
    expect((await call('maker', 'POST', `/connections/${id}/retire`)).status).toBe(409);
  });

  it('keeps saying what it is once the database has stored it', () => {
    const job = { id: 'j1', kind: 'connector.create', subjectId: 'c1', etag: 'old' };
    const document = toDocument('job', job);
    expect(document).toMatchObject({ id: 'j1', kind: 'job' });
    expect(document).not.toHaveProperty('etag');
    expect(fromDocument({ ...document, _etag: 'new', _ts: 1 })).toEqual({ ...job, etag: 'new' });
  });

  it("won't deploy a plugin whose connection isn't approved", async () => {
    const c = await create();
    const { body: p } = await call('maker', 'POST', '/plugins', plugin([c.id]));
    const result = await call('maker', 'POST', `/plugins/${p.id}/deploy`);
    expect(result.body.message).toContain('needs approval');
  });

  it("won't start when WIQD can't share with everyone in the group", async () => {
    const { id } = await approved();
    await call('maker', 'POST', `/connections/${id}/publish`);
    const groups = [{ id: '20000000-0000-4000-8000-000000000001', name: 'All employees' }];
    const { body: p } = await call('maker', 'POST', '/plugins', {
      ...plugin([id]),
      audience: { kind: 'groups', groups },
    });
    cloud.memberEmails = vi.fn(async () => {
      throw new Problem(400, 'audience', 'These groups have more.');
    });
    expect(await call('maker', 'POST', `/plugins/${p.id}/deploy`)).toMatchObject({
      status: 400,
      body: { message: 'These groups have more.' },
    });
    expect(await store.list('job')).toEqual([]);
    // Packaging shares nothing, so it still works.
    expect((await call('maker', 'POST', `/plugins/${p.id}/package`)).status).toBe(202);
  });
});

it('shows the exact Azure change with secrets hidden, and a risk pack', async () => {
  const { id } = await approved();
  const plan = await call('maker', 'GET', `/connections/${id}/plan`);
  expect(JSON.stringify(plan.body)).toContain('cases_find_records');
  const pack = await app.inject({
    url: `/api/connections/${id}/riskpack`,
    headers: { authorization: 'Bearer viewer' },
  });
  expect(pack.headers['content-type']).toContain('text/html');
  expect(pack.body).toContain('Case system');
});

it("keeps a connection's history however busy the rest of the Studio is", async () => {
  const { id } = await approved();
  const at = new Date(Date.now() + 60_000).toISOString();
  const who = { id: 'x', name: 'Someone', upn: '' };
  for (let i = 0; i < 1000; i++) {
    await store.put('entry', {
      id: `e${i}`,
      at,
      who,
      action: 'Edited',
      target: 'Other',
      targetId: 'other',
      detail: '',
    });
  }
  const { body } = await call('viewer', 'GET', `/connections/${id}/history`);
  expect(body.map((e: { action: string }) => e.action)).toContain('Approved');
});
