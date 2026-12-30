import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Azure } from '../src/azure.ts';
import { AzureError, explain } from '../src/azure.ts';
import {
  ensureGroup,
  findStudios,
  formerId,
  groupId,
  holdsForeignStudio,
  imageTag,
  removeFormer,
  removeGroup,
  TAG,
} from '../src/deploy.ts';
import { ensureApps, finishApps, removeFormerApp } from '../src/entra.ts';
import { StudioApi, welcome } from '../src/hosted.ts';
import { DEFAULT_CHOICE, STUDIO, suffixFor } from '../src/home.ts';
import { serve } from '../src/server.ts';
import type { Setup } from '../src/setup.ts';
import { isBusy, readWiqd } from '../src/tools.ts';
import { addActions, registration, underFreeName, writeEnv } from '../src/wiqd.ts';

const choice = { ...DEFAULT_CHOICE, subscriptionId: 's1' };

it('needs nothing but Node.js, so it opens straight after somebody got the code', () => {
  const seen = new Set<string>();
  const packages: string[] = [];
  const follow = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    // Node.js leaves out what is imported as a type, so that may come from anywhere.
    const loads = /^(?:import|export)\s(?!type\s)(?:[^;']*?\sfrom\s)?'([^']+)'|\bimport\('([^']+)'\)/gm;
    for (const [, from, later] of code.matchAll(loads)) {
      const name = from ?? later!;
      if (name.startsWith('.')) follow(join(dirname(file), name));
      else if (!name.startsWith('node:')) packages.push(`${name}, in ${relative(STUDIO, file)}`);
    }
  };
  follow(join(STUDIO, 'apps/local/src/main.ts'));
  expect(packages).toEqual([]);
  expect(seen).toContain(join(STUDIO, 'packages/core/src/build.ts'));
});

describe('the page on this PC', () => {
  const setup = { snapshot: () => ({ stage: 'ready' }), build: vi.fn(), choose: vi.fn() };
  let close = () => undefined as void;
  afterEach(() => close());

  async function start() {
    const { server, port, secret } = await serve(setup as unknown as Setup, 0);
    close = () => void server.close();
    const call = (method: string, path: string, headers: Record<string, string>, body = '') =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const r = request({ host: '127.0.0.1', port, method, path, headers }, (response) => {
          let text = '';
          response.setEncoding('utf8').on('data', (t: string) => (text += t));
          response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
        });
        r.on('error', reject).end(body);
      });
    return { call, good: { host: `127.0.0.1:${port}`, 'x-setup-secret': secret } };
  }

  it('obeys only the page that setup opened', async () => {
    const { call, good } = await start();
    const refused = [
      { ...good, 'x-setup-secret': 'guess' },
      // A website that points its own name at this PC.
      { ...good, host: 'attacker.example' },
      { ...good, origin: 'https://attacker.example' },
    ];
    for (const headers of refused) expect((await call('POST', '/api/build', headers)).status).toBeGreaterThan(400);
    expect(setup.build).not.toHaveBeenCalled();

    expect((await call('POST', '/api/build', { ...good, origin: `http://${good.host}` })).status).toBe(200);
    expect(setup.build).toHaveBeenCalledOnce();
  });

  it('takes every choice that the page offers, and nothing else', async () => {
    const { call, good } = await start();
    const { tenant, ...choices } = DEFAULT_CHOICE;
    const other = Object.fromEntries(
      Object.entries(choices).map(([key, value]) => [key, typeof value === 'boolean' ? !value : 'changed']),
    );
    const body = JSON.stringify({ ...other, tenant: 'somebody else', anything: true });
    await call(
      'POST',
      '/api/choose',
      { ...good, origin: `http://${good.host}`, 'content-type': 'application/json' },
      body,
    );
    expect(setup.choose).toHaveBeenCalledWith(other);
    expect(tenant).toBe('');
  });

  it('serves its own files and nothing else', async () => {
    const { call, good } = await start();
    expect((await call('GET', '/', good)).text).toContain('Copilot Connector Studio');
    for (const path of ['/../package.json', '/..%2fpackage.json', '/src/main.ts', '/api/constructor']) {
      expect((await call('GET', path, good)).status).toBe(404);
    }
  });
});

describe('the resource group', () => {
  const azure = (group: unknown, resources: unknown[] = []) => {
    const arm = vi.fn(async (method: string, path: string) =>
      method === 'GET' && path.includes('/resources') ? { value: resources } : group,
    );
    return { arm, find: async (work: Promise<unknown>) => work } as unknown as Azure & { arm: typeof arm };
  };
  const written = (a: { arm: { mock: { calls: unknown[][] } } }) => a.arm.mock.calls.filter(([m]) => m !== 'GET');

  it('is never taken over when it holds something else', async () => {
    const a = azure({ location: 'westus', tags: {} }, [{ id: 'vm' }]);
    await expect(ensureGroup(a, choice, 'abc123', () => undefined)).rejects.toThrow('already holds other things');
    expect(written(a)).toEqual([]);
  });

  it('is never deleted unless setup created it, and then its apps stay too', async () => {
    const a = azure({ tags: { app: 'payroll' }, properties: { provisioningState: 'Succeeded' } });
    const accepted = vi.fn();
    await expect(removeGroup(a, choice, () => undefined, accepted)).rejects.toThrow("didn't create");
    expect(written(a)).toEqual([]);
    expect(accepted).not.toHaveBeenCalled();
  });

  it('is left alone when another copy of the code made it, with more options than this one has', async () => {
    const tags = { app: TAG, url: 'https://studio.example', options: 'private teleport studio' };
    const a = azure({ tags, properties: { provisioningState: 'Succeeded' } });
    expect(await holdsForeignStudio(a, choice)).toBe(true);
    await expect(removeGroup(a, choice, () => undefined)).rejects.toThrow("didn't create");
    expect(written(a)).toEqual([]);
    const all = async () => [{ name: 'theirs', location: 'eastus2', tags }];
    expect(await findStudios({ all } as unknown as Azure, ['s1'])).toEqual([]);

    const ours = { app: TAG, options: 'private managed studio' };
    expect(await holdsForeignStudio(azure({ tags: ours }), choice)).toBe(false);
  });

  it("isn't one that Azure manages itself, although Azure copies the Studio's tag to it", async () => {
    const managed = { name: 'ME_env', location: 'eastus2', tags: { app: TAG }, managedBy: '/subscriptions/s1/env' };
    const a = azure({ ...managed, properties: { provisioningState: 'Succeeded' } });
    await expect(ensureGroup(a, choice, 'abc123', () => undefined)).rejects.toThrow('already holds other things');
    await expect(removeGroup(a, choice, () => undefined)).rejects.toThrow("didn't create");
    expect(written(a)).toEqual([]);
    // What is left of a Studio while Azure deletes it, so nobody may carry on in there.
    const all = async () => [managed];
    expect(await findStudios({ all } as unknown as Azure, ['s1'])).toEqual([]);
  });

  it('takes the call log with it for good, before anything else', async () => {
    let there = true;
    const deleted: string[] = [];
    const a = {
      find: async (work: Promise<unknown>) => work,
      all: async () => [],
      arm: async (method: string, path: string) => {
        if (method !== 'DELETE') return there ? { tags: { app: TAG } } : null;
        deleted.push(path);
        there = !path.endsWith(choice.resourceGroup);
        return {};
      },
    } as unknown as Azure;
    await removeGroup(a, choice, () => undefined);
    expect(deleted).toEqual([expect.stringMatching(/\/workspaces\/log-studio-\w+\?force=true$/), groupId(choice)]);
  });

  it('is asked for again when Azure keeps it because something is still in use', async () => {
    vi.useFakeTimers();
    const state = (provisioningState: string) => ({ tags: { app: TAG }, properties: { provisioningState } });
    // Azure starts, gives up because a subnet is in use, then succeeds.
    const answers = [state('Succeeded'), state('Deleting'), state('Succeeded'), state('Deleting'), null];
    let asked = 0;
    const a = {
      find: async (work: Promise<unknown>) => work,
      all: async () => [],
      arm: async (method: string, path: string) => {
        if (method !== 'DELETE') return answers.length > 1 ? answers.shift() : answers[0];
        if (path.endsWith(choice.resourceGroup)) asked++;
        return {};
      },
    } as unknown as Azure;
    try {
      const done = removeGroup(a, choice, () => undefined);
      await vi.runAllTimersAsync();
      await done;
      expect(asked).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no longer counts as a Studio while Azure is deleting it', async () => {
    const group = (name: string, provisioningState: string) => ({
      name,
      location: 'eastus2',
      tags: { app: TAG, url: 'https://studio.example' },
      properties: { provisioningState },
    });
    const all = async () => [group('going', 'Deleting'), group('here', 'Succeeded')];
    const studios = await findStudios({ all } as unknown as Azure, ['s1']);
    expect(studios.map((s) => s.resourceGroup)).toEqual(['here']);
  });
});

/** Just enough of Microsoft Graph to see what setup leaves behind. */
function fakeGraph() {
  type Item = Record<string, unknown> & { id: string };
  const apps = new Map<string, Item>();
  const principals = new Map<string, Item>();
  const grants: (Item & { clientId: string; resourceId: string; scope: string })[] = [];
  let next = 0;
  const id = () => `id-${++next}`;
  // Any permission can be found on Microsoft's own applications.
  const everything = new Proxy([] as { id: string; value: string }[], {
    get: (target, key) =>
      key === 'some' ? () => true : key === 'find' ? () => ({ id: 'permission', value: '' }) : Reflect.get(target, key),
  });
  const graph = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const key = /'([^']+)'/.exec(path)?.[1] ?? '';
    if (path.includes('/applications(uniqueName')) {
      if (method === 'PATCH') {
        const known = apps.get(key) ?? { id: id(), appId: id(), requiredResourceAccess: [] };
        apps.set(key, Object.assign(known, body));
      }
      return apps.get(key);
    }
    if (path.includes('/v1.0/applications/')) {
      const [name, app] = [...apps].find(([, a]) => path.includes(`/${a.id}`))!;
      if (method === 'DELETE') return apps.delete(name);
      return method === 'PATCH' ? Object.assign(app, body) : app;
    }
    if (path.startsWith('/v1.0/servicePrincipals(appId')) {
      const found = principals.get(key);
      if (!found) throw new AzureError(404, 'Request_ResourceNotFound', 'Not found');
      return found;
    }
    if (method === 'POST' && path === '/v1.0/servicePrincipals') {
      principals.set(String(body.appId), { id: id(), oauth2PermissionScopes: everything });
      return {};
    }
    if (method === 'POST') return grants.push({ id: id(), ...body } as (typeof grants)[number]);
    if (method === 'PATCH')
      return Object.assign(
        grants.find((g) => path.endsWith(g.id))!,
        body,
      );
    return { value: grants.filter((g) => g.clientId === key) };
  };
  const find = async (work: Promise<unknown>) => work.catch(() => null);
  return { azure: { graph, find, tenantId: 't1' } as unknown as Azure, apps, grants };
}

describe('app registrations', () => {
  it('stay the same when setup runs again, and keep permissions an administrator added', async () => {
    const { azure, apps, grants } = fakeGraph();
    const first = await ensureApps(azure, 'abc123', () => undefined);
    expect(apps.size).toBe(4);
    const before = grants.length;
    const own = grants.find((g) => g.clientId === first.studio.principalId)!;
    own.scope += ' Added.ByHand';

    expect(await ensureApps(azure, 'abc123', () => undefined)).toEqual(first);
    expect([apps.size, grants.length]).toEqual([4, before]);
    expect(own.scope).toContain('Added.ByHand');
  });

  it('give each program only the permission that it needs on the app of the gateway', async () => {
    const { azure, apps, grants } = fakeGraph();
    const { studio, copilot, exchange, system } = await ensureApps(azure, 'abc123', () => undefined);
    type Trust = { appId: string; delegatedPermissionIds: string[] }[];
    const api = apps.get('connector-plugin-studio-abc123-exchange')?.api as {
      oauth2PermissionScopes: { id: string; value: string }[];
      preAuthorizedApplications: Trust;
    };
    expect(api.oauth2PermissionScopes.map((s) => s.value)).toEqual(['FederationApp.Access', 'Tools.Call']);
    // The AI Gateway may exchange tokens. It gets no say about API Management.
    expect(api.preAuthorizedApplications.map((a) => a.delegatedPermissionIds)).toEqual([
      [api.oauth2PermissionScopes[0]!.id],
    ]);
    // API Management reads the groups of a person from their token.
    expect(apps.get('connector-plugin-studio-abc123-exchange')).toMatchObject({
      groupMembershipClaims: 'SecurityGroup',
    });
    const may = (from: string, scope: string) => grants.filter((g) => g.clientId === from && g.scope === scope).length;
    expect([may(studio.principalId, 'Tools.Call'), may(copilot.principalId, 'Tools.Call')]).toEqual([1, 1]);
    expect(may(exchange.principalId, 'Tools.Call')).toBe(0);
    expect(system.appId).not.toBe(exchange.appId);
  });

  it('keep the return addresses that connections run by Microsoft added since', async () => {
    const teams = 'https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect';
    const app = (redirectUris: string[], spa: string[] = []) => {
      const written: { redirectUris: string[] }[] = [];
      const graph = async (method: string, path: string, body: { web?: { redirectUris: string[] } } = {}) => {
        if (method === 'PATCH' && path.endsWith('/copilot') && body.web) written.push(body.web);
        if (path.includes('$select=web,spa')) return { web: { redirectUris }, spa: { redirectUris: spa } };
        return { id: 'me', value: [] };
      };
      return { azure: { graph, tenantId: 't1' } as unknown as Azure, written };
    };
    const one = (objectId: string) => ({ appId: objectId, objectId, principalId: objectId });
    const apps = { studio: one('studio'), system: one('system'), exchange: one('exchange'), copilot: one('copilot') };
    const places = { studioUrl: 'https://studio.example', studioIdentity: 'i1', gatewayIdentity: 'i2' };

    const added = 'https://global.consent.azure-apim.net/redirect/contoso';
    const first = app([teams, added]);
    await finishApps(first.azure, 'abc123', apps, places);
    expect(first.written).toEqual([{ redirectUris: [teams, added, 'https://studio.example/consent.html'] }]);

    // Entra accepts an address as one kind only.
    const secretless = app([added], [teams]);
    await finishApps(secretless.azure, 'abc123', apps, places);
    expect(secretless.written[0]?.redirectUris).not.toContain(teams);
  });

  it('lose the one that the first versions made for API Management, and no longer ask for it', async () => {
    const { azure, apps } = fakeGraph();
    await ensureApps(azure, 'abc123', () => undefined);
    const named = (key: string) => `connector-plugin-studio-abc123-${key}`;
    await azure.graph('PATCH', `/v1.0/applications(uniqueName='${named('tools')}')`, { displayName: 'Tools' });
    const { appId } = apps.get(named('tools')) as unknown as { appId: string };
    const asks = () => apps.get(named('copilot'))!.requiredResourceAccess as { resourceAppId: string }[];
    const before = asks().length;
    asks().push({ resourceAppId: appId });
    await removeFormerApp(azure, 'abc123');
    expect(apps.size).toBe(4);
    expect(asks()).toHaveLength(before);
    expect(asks().map((r) => r.resourceAppId)).not.toContain(appId);
  });
});

it('deletes the costly API Management of the first versions for good, and never somebody else’s', async () => {
  vi.useFakeTimers();
  const name = `apim-studio-${suffixFor(choice.subscriptionId, choice.resourceGroup)}`;
  const at = '/subscriptions/s1/providers/Microsoft.ApiManagement/locations/eastus2/deletedservices';
  const kept = [{ id: `${at}/payroll`, name: 'payroll' }];
  let running = true;
  const deleted: string[] = [];
  const azure = {
    find: async (work: Promise<unknown>) => work.catch(() => null),
    all: async () => [...kept],
    arm: async (method: string, path: string) => {
      if (method === 'GET' && !running) throw new AzureError(404, 'ResourceNotFound', 'Not found');
      if (method !== 'DELETE') return { id: path };
      deleted.push(path);
      if (running) kept.push({ id: `${at}/${name}`, name });
      else kept.pop();
      running = false;
      return {};
    },
  } as unknown as Azure;
  try {
    const done = removeFormer(azure, choice, () => undefined);
    await vi.runAllTimersAsync();
    await done;
    expect(deleted).toEqual([formerId(choice), `${at}/${name}`]);
    expect(kept.map((s) => s.name)).toEqual(['payroll']);
  } finally {
    vi.useRealTimers();
  }
});

describe('plugin projects', () => {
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
  const yaml = [
    'provision:',
    '  # Creates an app',
    '  - uses: teamsApp/create',
    '  # Build app package with latest env value',
    '  - uses: teamsApp/zipAppPackage',
    'publish:',
    '  # Build app package with latest env value',
    '  - uses: teamsApp/zipAppPackage',
    '',
  ].join('\n');

  it('set up sign-in once, after the app exists and before the package is built', () => {
    const text = addActions(yaml, registration('demo-oauth', 'https://gw.example/mcp', auth, 'MCP_AUTH_1', true));
    const order = [...text.matchAll(/uses: (\S+)|^(publish):/gm)].map((m) => m[1] ?? m[2]);
    expect(order).toEqual([
      'teamsApp/create',
      'oauth/register',
      'teamsApp/zipAppPackage',
      'publish',
      'teamsApp/zipAppPackage',
    ]);
    expect(text).toContain('scope: "api://x/Tools.Call,offline_access"');
    // The project folder must only ever hold the name of the secret.
    expect(text).toContain('clientSecret: "${{SECRET_COPILOT_CLIENT}}"');
    expect(text).toContain('isPKCEEnabled: false');
  });

  it('leave the secret out completely when the tenant forbids secrets', () => {
    const text = registration('demo-oauth', 'https://gw.example/mcp', auth, 'MCP_AUTH_1', false);
    expect(text).not.toContain('clientSecret');
    expect(text).toContain('isPKCEEnabled: true');
  });

  it('replace a setting where it is and add one that is missing', () => {
    const text = writeEnv('A=old\nB=2\n', { A: '$&new', C: '3' });
    expect(text).toBe('A=$&new\nB=2\nC=3\n');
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

it('lets one administrator approve their own work in a new Studio, and leaves the rules of an old one alone', async () => {
  const written = async (connections: object[]) => {
    const call = vi.fn(async (_method: string, path: string) =>
      path === '/rules' ? { separateApprover: true, requireLabel: true } : connections,
    );
    await welcome({ call } as unknown as StudioApi);
    return call.mock.calls.filter(([method]) => method === 'PUT');
  };
  expect(await written([])).toEqual([['PUT', '/rules', { separateApprover: false, requireLabel: true }]]);
  expect(await written([{ id: 'c1' }])).toEqual([]);
});

describe('problems', () => {
  it('reach the person in the words of the tool that failed', () => {
    const error = { status: 'error', error: { message: 'Name is too long', code: 'NAME' } };
    const out = `⚠ A notice first\n${JSON.stringify(error)}`;
    expect(() => readWiqd({ code: 1, out, err: '' })).toThrow('Name is too long (NAME)');

    const inner = JSON.stringify({ error: { code: 'X', message: 'The subnet is too small.' } });
    const nested = {
      message: 'At least one operation failed.',
      details: [{ message: 'See inner.', details: [{ message: inner }] }],
    };
    expect(explain(nested)).toBe('The subnet is too small.');
  });

  it('count as passing when Microsoft was only busy, and come without its error page', () => {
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

it('waits for the new version of the Studio to take over from the old one', async () => {
  vi.useFakeTimers();
  const versions = ['old', 'new', 'old', 'new', 'new', 'new'];
  vi.stubGlobal('fetch', async (url: string) =>
    Response.json(url.endsWith('/healthz') ? { version: versions.shift() } : { rights: ['admin'] }),
  );
  try {
    const azure = { token: async () => 't' } as unknown as Azure;
    const ready = new StudioApi(azure, 'https://studio.example', 'c').ready('new', () => undefined);
    await vi.runAllTimersAsync();
    await ready;
    expect(versions).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

describe('image tags', () => {
  it('change with the code but not with line endings', () => {
    const root = mkdtempSync(join(tmpdir(), 'connector-studio-test-'));
    const tag = (text: string) => {
      writeFileSync(join(root, 'a.txt'), text);
      return imageTag({ repository: 'studio', root, sources: ['a.txt'], dockerfile: '' });
    };
    try {
      expect(tag('one\r\ntwo\r\n')).toBe(tag('one\ntwo\n'));
      expect(tag('one\nthree\n')).not.toBe(tag('one\ntwo\n'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
