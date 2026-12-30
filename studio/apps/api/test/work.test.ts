import type { JobStep, PluginBundle } from '@studio/core';
import type { Microsoft } from '@studio/microsoft';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Parts } from '../src/app.ts';
import type { User } from '../src/auth.ts';
import { readConfig } from '../src/config.ts';
import type { Connections } from '../src/connections.ts';
import { Problem } from '../src/problem.ts';
import { MemoryStore, type Stored } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { closeAll, someCustomers } from '../src/work/agent365.ts';
import type { AsPerson } from '../src/work/as-person.ts';
import { underFreeName } from '../src/work/managed.ts';
import { testNetwork } from '../src/work/network-test.ts';
import { handlePlugin, lifecycle, registration } from '../src/work/plugin.ts';
import { Signing } from '../src/work/signing.ts';
import { Steps } from '../src/work/steps.ts';
import { MemoryVault } from '../src/work/vault.ts';
import { isBusy, readWiqd, withWiqd } from '../src/work/wiqd.ts';
import { Worker } from '../src/work/worker.ts';
import { signedIn } from './by-hand.ts';

const FAKE = resolve(import.meta.dirname, 'fake/wiqd.mjs');
const user: User = { id: 'u1', name: 'Admin', upn: 'admin@contoso.com', rights: [], token: 't', origin: '' };
const log = mkdtempSync(join(tmpdir(), 'studio-test-'));
const seen = join(log, 'seen.jsonl');
/** A sign-in that tells the stand-in where to write down what it was asked. */
const signIn = JSON.stringify({ file: seen, filler: 'x'.repeat(200) });
type Asked = { command: string; args: string[]; env: Record<string, string>; cwd: string };
const asked = (): Asked[] =>
  existsSync(seen)
    ? readFileSync(seen, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Asked)
    : [];

beforeEach(() => rmSync(seen, { force: true }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('WIQD', () => {
  const settings = { script: FAKE, tenantId: 't1', signIn };

  it('gets its own sign-in and an empty home, and nothing that belongs to the Studio', async () => {
    vi.stubEnv('IDENTITY_HEADER', 'the key to the managed identity');
    const place = await withWiqd(settings, async (wiqd, folder) => {
      await wiqd(['auth', 'status']);
      expect(existsSync(folder)).toBe(true);
      return folder;
    });
    const last = asked().at(-1)!;
    expect(last.env).toMatchObject({ CI_ENABLED: 'true', M365_TENANT_ID: 't1' });
    expect(last.env).not.toHaveProperty('IDENTITY_HEADER');
    expect(last.env.HOME).not.toBe(process.env.HOME ?? '');
    // Nothing of it stays, neither its files nor its home.
    expect([existsSync(place), existsSync(last.env.HOME!)]).toEqual([false, false]);
  });

  it('says in plain words that its sign-in has ended', async () => {
    const work = withWiqd({ ...settings, signIn: 'ended' }, (wiqd) => wiqd(['auth', 'status']));
    await expect(work).rejects.toThrow("WIQD's sign-in has ended.");
  });

  it('speaks for itself when something fails', () => {
    const error = { status: 'error', error: { message: 'Name is too long', code: 'NAME' } };
    const out = `⚠ A notice first\n${JSON.stringify(error)}`;
    expect(() => readWiqd({ code: 1, out, err: '' })).toThrow('Name is too long (NAME)');
  });

  it('counts as passing when Microsoft was only busy, and come without its error page', () => {
    const fail = (message: string) => {
      const out = JSON.stringify({ status: 'error', error: { message, code: 'failed' } });
      try {
        return readWiqd({ code: 1, out, err: '' });
      } catch (error) {
        return error;
      }
    };
    const busy = fail('Request failed with status code 503. Try again later. data: "<!DOCTYPE html PUBLIC><html>');
    expect(busy).toMatchObject({ message: 'Request failed with status code 503. Try again later. (failed)' });
    expect(isBusy(busy)).toBe(true);
    expect(isBusy(fail('Request failed with status code 400. The version must be higher.'))).toBe(false);
  });
});

describe("WIQD's sign-in", () => {
  const config = { ...readConfig({ STUDIO_MODE: 'sample' }), wiqdPath: FAKE, tenantId: 't1' };

  it('is tried before it is kept, and goes to the vault only', async () => {
    const store = new MemoryStore();
    const vault = new MemoryVault();
    const signing = new Signing(config, store, vault);
    expect((await signing.state()).ready).toBe(false);
    await expect(signing.take(user, 'too short')).rejects.toThrow('much longer');
    // A window broke the text into lines.
    const state = await signing.take(user, `${signIn.trimEnd().slice(0, 20)}\n${signIn.trimEnd().slice(20)}`);
    expect(state).toMatchObject({ ready: true, account: 'admin@contoso.com', by: 'Admin' });
    expect(await vault.read()).toContain('seen.jsonl');
    expect(JSON.stringify([state, await store.list('signing')])).not.toContain('seen.jsonl');
  });
});

describe('a plugin', () => {
  const auth = {
    type: 'oauth' as const,
    clientId: 'c1',
    authorizationUrl: 'https://login.example/authorize',
    tokenUrl: 'https://login.example/token',
    scopes: ['api://x/Tools.Call', 'offline_access'],
    ownClient: true,
    reference: '',
    hash: 'h',
  };

  it('sets up sign-in once, after the app exists and before the package is built', () => {
    const text = lifecycle('demo', [registration('demo-oauth', 'https://gw.example/mcp', auth, 'MCP_AUTH_1', true)]);
    expect([...text.matchAll(/uses: (\S+)/g)].map((m) => m[1])).toEqual([
      'teamsApp/create',
      'oauth/register',
      'teamsApp/zipAppPackage',
      'teamsApp/validateAppPackage',
      'teamsApp/update',
      'copilotAgent/publish',
    ]);
    expect(text).toContain('scope: "api://x/Tools.Call,offline_access"');
    // The project folder must only ever hold the name of the secret.
    expect(text).toContain('clientSecret: "${{SECRET_COPILOT_CLIENT}}"');
    expect(text).toContain('isPKCEEnabled: false');
  });

  it('leaves the secret out completely when the tenant forbids secrets', () => {
    const text = registration('demo-oauth', 'https://gw.example/mcp', auth, 'MCP_AUTH_1', false);
    expect(text).not.toContain('clientSecret');
    expect(text).toContain('isPKCEEnabled: true');
  });

  it('is filled, deployed and shared by WIQD, which gets the client secret only for the deployment', async () => {
    const bundle = {
      slug: 'case-desk',
      name: 'Case desk',
      summary: 'Cases.',
      description: 'All cases.',
      version: '1.2.0',
      publisher: {
        name: 'Contoso',
        website: 'https://c.example',
        privacy: 'https://c.example/p',
        terms: 'https://c.example/t',
      },
      skills: [{ name: 'raise-case', markdown: '# Raise a case' }],
      connectors: [
        {
          id: 'c1',
          key: 'cases',
          kind: 'mcp',
          name: 'Cases',
          description: 'Cases.',
          url: 'https://gw.example/mcp',
          tools: [],
          auth,
        },
      ],
      share: { scope: 'users', emails: ['adele@contoso.com'] },
      known: { appId: '', titleId: '' },
    } as unknown as PluginBundle;
    const microsoft = { graph: vi.fn(async () => ({ secretText: 'the-secret' })) } as unknown as Microsoft;
    const list: JobStep[] = [];
    const titles = ['skills', 'connections', 'validate', 'sign-in', 'deploy', 'share'].map(
      (id) => [id, id] as [string, string],
    );
    const steps = new Steps(titles, async (now) => void list.splice(0, 9, ...structuredClone(now)));
    const made = await withWiqd({ script: FAKE, tenantId: 't1', signIn }, (wiqd, folder) =>
      handlePlugin(microsoft, wiqd, folder, 'plugin.deploy', bundle, steps),
    );
    expect(made).toMatchObject({
      titleId: 'T_new',
      copilotId: 'A_new',
      references: [{ connectionId: 'c1', id: 'auth-1' }],
    });
    expect(list.map((s) => s.state)).toEqual(Array(6).fill('done'));
    const manifest = JSON.parse(decodeURIComponent(made.shareLink!.split('/').at(-1)!)) as Record<string, unknown>;
    // The name that WIQD gives a connection can be too long for some models, so it gets the Studio's.
    expect(manifest).toMatchObject({ version: '1.2.0', agentConnectors: [{ id: 'cases', auth: '${{MCP_AUTH_1}}' }] });
    const secrets = asked().filter((a) => JSON.stringify(a).includes('the-secret'));
    expect(secrets.map((a) => a.command)).toEqual(['plugin provision dev']);
    expect(asked().at(-1)!.args).toEqual(expect.arrayContaining(['--scope', 'users', '--email', 'adele@contoso.com']));
  });
});

describe('the worker', () => {
  const config = { ...readConfig({ STUDIO_MODE: 'sample' }), wiqdPath: FAKE };

  /** A worker whose jobs only wait until the test lets them go on. */
  function start(more: Partial<Parts['plugins']> = {}) {
    const store = new MemoryStore();
    const bench = new Workbench(store);
    const order: string[] = [];
    const held = new Map<string, () => void>();
    const plugins = {
      assignment: async (_: User, job: Stored<'job'>) => {
        order.push(job.subjectId);
        await new Promise<void>((go) => held.set(job.subjectId, go));
        throw new Problem(409, 'conflict', 'Over.');
      },
      finish: async () => undefined,
      ...more,
    } as unknown as Parts['plugins'];
    const auth = { verify: async () => user, tokenFor: vi.fn(async () => 'token') };
    const signing = new Signing(config, store, new MemoryVault());
    const connections = {} as Connections;
    const worker = new Worker({ config, store, auth, bench, plugins, connections, signing });
    const release = (id: string) =>
      vi.waitFor(() => (held.get(id) ?? (Promise.reject(new Error('not yet')) as never))());
    return { store, bench, worker, order, release, auth };
  }

  it('does one WIQD job at a time, and lets Agent 365 work next to it', async () => {
    const { bench, worker, order, release, auth, store } = start();
    await bench.queue(user, 'plugin.package', 'p1', 'One');
    await bench.queue(user, 'plugin.package', 'p2', 'Two');
    await bench.queue(user, 'server.open', 's1', 'Server');
    await vi.waitFor(() => expect(order.sort()).toEqual(['p1', 's1']));
    // The tokens were asked for right away, while the person's sign-in was fresh.
    expect(auth.tokenFor).toHaveBeenCalledWith(user, 'https://graph.microsoft.com/.default');
    await release('p1');
    await vi.waitFor(() => expect(order).toContain('p2'));
    await release('p2');
    await release('s1');
    await worker.settled();
    expect((await store.list('job')).map((j) => [j.state, j.error])).toEqual(Array(3).fill(['failed', 'Over.']));
  });

  it('ends what another copy of the Studio left unfinished, and leaves its own work alone', async () => {
    const { store, bench, worker, release } = start();
    const mine = await bench.queue(user, 'plugin.package', 'p1', 'Mine');
    const long = new Date(Date.now() - 10 * 60_000).toISOString();
    const lost = { ...mine, etag: undefined, id: 'lost', state: 'running' as const, seenAt: long };
    await store.put('job', lost);
    await worker.sweep();
    expect(await store.get('job', 'lost')).toMatchObject({ state: 'failed', error: expect.stringMatching(/updated/) });
    expect((await store.get('job', mine.id))?.state).not.toBe('failed');
    // Before it stops, it says the same about its own.
    await worker.stop();
    expect((await store.get('job', mine.id))?.state).toBe('failed');
    await release('p1');
    await worker.settled();
  });

  it('makes a package as soon as somebody has agreed to the terms, also when the sign-in has ended', async () => {
    const { store } = start();
    const signing = new Signing(config, store, new MemoryVault());
    await expect(signing.assertReady(false)).rejects.toThrow('once, under Settings');
    await store.put('signing', { ...(await signedIn(store)), etag: undefined, until: '2026-01-01T00:00:00.000Z' });
    await expect(signing.assertReady(false)).resolves.toBeUndefined();
    await expect(signing.assertReady()).rejects.toThrow('has ended');
  });
});

describe('a connection in Agent 365', () => {
  const name = 'Microsoft Learn (via Microsoft)';

  it('takes a free name when an earlier one still holds its own', async () => {
    const tried: string[] = [];
    const made = await underFreeName(name, async (n) => {
      tried.push(n);
      if (tried.length === 1) throw new Error('HTTP 409. ApiDisplayNameIsInUse: A connector with this name exists.');
      return 'shared_1';
    });
    expect(made).toBe('shared_1');
    expect(tried[1]).toMatch(/^Microsoft Learn \(via Microsoft\) [0-9a-f]{4}$/);
    // WIQD accepts 40 characters.
    await expect(
      underFreeName('x'.repeat(40), async (n) =>
        n.length > 39 ? Promise.reject(new Error('ApiDisplayNameIsInUse')) : n.length,
      ),
    ).resolves.toBe(39);
  });

  it('gets a name that WIQD accepts, whatever people call it', async () => {
    const asIs = async (n: string) => n;
    expect(await underFreeName('Workday (demo, private, via Microsoft)', asIs)).toBe(
      'Workday (demo, private, via Microsoft)',
    );
    expect(await underFreeName('SAP SuccessFactors (demo, private, via Microsoft)', asIs)).toBe(
      'SAP SuccessFactors (demo, private)',
    );
    expect(await underFreeName('Employee records for all offices in Europe and Asia', asIs)).toBe(
      'Employee records for all offices in',
    );
  });

  it('gets another name when Microsoft makes it but fails to finish, and leaves no half behind', async () => {
    const half = vi.fn(async () => undefined);
    const create = vi.fn(async (n: string) => {
      if (n === name)
        throw new Error('Creation may have taken effect. Connector API HTTP 500. (CONNECTOR_ADD_HTTP_FAILED)');
      return n;
    });
    expect(await underFreeName(name, create, half)).toMatch(/^Microsoft Learn \(via Microsoft\) [0-9a-f]{4}$/);
    expect(half.mock.calls).toEqual([[name]]);
  });

  it('is never created twice when the outcome of the first attempt is unknown', async () => {
    const create = vi.fn(async () => Promise.reject(new Error('The service timed out.')));
    await expect(underFreeName(name, create)).rejects.toThrow('timed out');
    expect(create).toHaveBeenCalledOnce();
  });
});

describe("Microsoft's network test", () => {
  const microsoft = { token: async () => 'token' } as unknown as Microsoft;
  const target = {
    environmentId: '00000000-1111-2222-3333-4444555566cc',
    region: 'westus',
    host: 'hr.internal.contoso.com',
  };
  const names = {
    success: true,
    ipAddresses: ['10.50.1.12'],
    dnsServers: ['"168.63.129.16"'],
    containerIpAddress: '10.52.0.6',
  };
  const connects = { tcpSuccess: true, containerIpAddress: '10.52.0.7' };
  const protects = {
    certificate: { issuer: 'CN=Contoso CA' },
    sslWithCRL: { protocols: 'Tls13', success: true, sslErrors: 'None' },
  };
  const unknown = () => new Response('Subnet information not found.', { status: 404 });

  /** Runs the test against a list of answers, without the waiting. */
  async function run(answers: (object | (() => Response))[]) {
    vi.useFakeTimers();
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      const next = answers.shift() ?? unknown;
      return typeof next === 'function' ? next() : Response.json(next);
    });
    const done = testNetwork(microsoft, target).catch((error: Error) => error.message);
    await vi.runAllTimersAsync();
    return { result: await done, asked };
  }

  it('starts in the environment itself, and reports the address it had in the network', async () => {
    const { result, asked } = await run([names, connects, protects]);
    expect(result).toMatchObject({
      from: '10.52.0.7',
      found: ['10.50.1.12'],
      nameServers: ['168.63.129.16'],
      connected: true,
      tls: 'TLS 1.3',
      problem: '',
    });
    expect(asked[0]).toBe(
      'https://000000001111222233334444555566.cc.environment.api.powerplatform.com/plex/resolveDns?api-version=2026-02-01&region=westus',
    );
  });

  it("doesn't believe a single false alarm, or a container that is still starting", async () => {
    const starting = () => new Response('Container Allocation Successful. Please re-try.', { status: 503 });
    const { result } = await run([starting, unknown, unknown, names, unknown, connects, protects]);
    expect(result).toMatchObject({ connected: true, problem: '' });
  });

  it('concludes that the environment is outside only after six refusals in a row', async () => {
    const { result, asked } = await run([]);
    expect(result).toContain("isn't in your network yet");
    expect(asked).toHaveLength(6);
  });

  it('says which step failed', async () => {
    const lost = await run([{ ...names, success: false, ipAddresses: null }]);
    expect(lost.result).toMatchObject({ connected: false, problem: expect.stringContaining("doesn't know the name") });
    const blocked = await run([names, { ...connects, tcpSuccess: false }]);
    expect(blocked.result).toMatchObject({ connected: false, problem: expect.stringContaining('Nothing answered') });
  });

  it('never sends its token to an address made from something other than an environment', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const wrong = { ...target, environmentId: 'evil.example/#' };
    await expect(testNetwork(microsoft, wrong)).rejects.toThrow("doesn't know Cowork's environment");
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('adds made-up customers to an empty table, and never next to real ones', async () => {
  const added: object[] = [];
  const withRows = (rows: object[]) =>
    ({
      power: async () => ({
        properties: { linkedEnvironmentMetadata: { instanceUrl: 'https://org.crm.dynamics.com' } },
      }),
      dataverse: async (_: string, method: string, __: string, body: object) =>
        method === 'GET' ? { value: rows } : void added.push(body),
    }) as unknown as Microsoft;
  await someCustomers(withRows([{ accountid: '1' }]), 'Default-t1');
  expect(added).toEqual([]);
  await someCustomers(withRows([]), 'Default-t1');
  expect(added).toHaveLength(3);
  expect(added[0]).toMatchObject({
    name: 'Fourth Coffee',
    emailaddress1: 'hello@fourthcoffee.com',
    description: expect.stringContaining('Made up'),
  });
});

it('takes all that the Studio put there out of Agent 365, and one that fails keeps none of the others', async () => {
  const item = (id: string, path: string, more: object = {}) => ({
    id,
    displayName: id,
    path: 'managed',
    state: 'live',
    lastScan: {},
    signIn: { scopes: [`app-of-${id}/Tools`] },
    system: { url: `https://agent365.svc.cloud.microsoft${path}`, builtFrom: [{}] },
    ...more,
  });
  const connections = [
    item('jira', '/agents/servers/ext_jira_591/tenants/t'),
    item('netsuite', '/agents/servers/ext_netsuite_444/tenants/t'),
    item('visit', '/mcp/environments/Default-1/servers/new_studio_visit_abcde'),
    // WIQD made this one.
    item('learn', '', {
      system: { url: 'https://learn.microsoft.com/api/mcp', builtFrom: [] },
      reference: { id: 'shared_learn' },
    }),
    // Nobody has registered this one yet, and that one only has an address in Agent 365.
    item('later', '/agents/servers/ext_later/tenants/t', { lastScan: null }),
    item('theirs', '', {
      system: { url: 'https://agent365.svc.cloud.microsoft/agents/servers/ext_theirs', builtFrom: [] },
    }),
  ];
  const done: string[] = [];
  vi.stubGlobal('fetch', async (url: string, { method }: RequestInit) => {
    done.push(`${method} ${url.split('/').at(-2)}`);
    return new Response('{}', { status: url.includes('ext_jira') ? 500 : 200 });
  });
  const microsoft = {
    user,
    token: async () => 'token',
    graph: async () => ({ value: [] }),
    find: (work: Promise<unknown>) => work,
    power: async (_: string, method: string, path: string) => {
      if (method === 'DELETE') done.push(`DELETE ${path.split(/[/?]/).find((p) => /^(app-of-|shared_)/.test(p))}`);
      const properties = { linkedEnvironmentMetadata: { instanceUrl: 'https://org.crm.dynamics.com' } };
      return { value: [], properties };
    },
    dataverse: async () => ({ value: [] }),
  } as unknown as AsPerson;
  const those = {
    all: async () => connections,
    retire: async (_: User, id: string) => done.push(`retire ${id}`),
  } as unknown as Connections;
  await expect(closeAll(microsoft, those, 'cowork', () => undefined)).rejects.toThrow('ext_jira_591');
  expect(done).toEqual([
    'DELETE ext_jira_591',
    'DELETE ext_netsuite_444',
    'retire visit',
    'DELETE app-of-visit',
    'DELETE shared_learn',
  ]);
});
