import { AGENT365_HOST, AGENT_TOOLS_APP, USE_PERMISSION } from '@studio/core';
import {
  agree,
  AzureError,
  Fixable,
  type Microsoft,
  patiently,
  pause,
  POWER_ENVIRONMENTS,
  principalOf,
  readJson,
} from '@studio/microsoft';

/*
 * Registers an MCP server that runs somewhere in Agent 365, the way Microsoft's own command does it
 * (`a365 develop-mcp register-external-mcp-server`, github.com/microsoft/Agent365-devTools). Afterwards an administrator
 * approves it in the Microsoft 365 admin center. Until then, nobody can use it.
 *
 * Most attempts fail, also with Microsoft's command (issue 544 there). Agent 365 makes an app for the server, and right
 * after that can't find it yet. What a failed attempt leaves behind gets in the way of the next one with the same name.
 * So every attempt has a name of its own. On December 29, 2026, two of 23 got through, one of them after a minute.
 */

/** A server that somebody runs, and what administrators see when they decide about it. */
export interface Registration {
  /** What its name in Agent 365 starts with. A number follows, and all of it has 20 characters at most. */
  name: string;
  /** Where it runs. A private address is fine. */
  url: string;
  /** The permission that it asks for: "api://<app>/<name>". */
  scope: string;
  publisher: string;
  /** In 80 characters at most. */
  about: string;
  tools: { name: string; description: string }[];
}

/** The apps in Microsoft Entra behind a registered server. */
interface Apps {
  /** The one that Agent 365 signs people in with, the one that it calls the server with, and one for programs. */
  gateway: App;
  behind: App;
  programs: App;
}

interface App {
  id: string;
  appId: string;
}

interface Server {
  ppmiAppClientId: string;
  a365ProxyRedirectUri?: string;
  remoteMCPServerProxyRedirectUri?: string;
}

/** How long the secrets last with which Agent 365 signs people in. Half a year is what most policies allow. */
const SECRET_DAYS = 180;
/** Where programs such as Visual Studio Code get their answer from Entra. */
const PROGRAMS = ['http://localhost:8080/callback', 'https://vscode.dev/redirect', 'http://localhost'];
const ATTEMPTS = 60;
const ENDINGS = { gateway: '-A365Proxy', behind: '-RemoteProxy', programs: '-PublicClients' };
/** The same for the app that Agent 365 makes itself. */
const MADE_THERE = ' - BYO';

const APPS = '/v1.0/applications';
const PRINCIPALS = '/v1.0/servicePrincipals';
const DELETED = '/v1.0/directory/deletedItems';

/** What Agent 365 says when a new app isn't known everywhere yet, or when an earlier attempt left something behind. */
const WORTH_ANOTHER = /identity|dependency failed|already exists|Graph API returned|please retry/i;

/** Creates the three apps, or takes the ones that an earlier attempt left behind. */
export async function appsFor(microsoft: Microsoft, name: string): Promise<Apps> {
  const app = async (displayName: string): Promise<App> => {
    const filter = encodeURIComponent(`displayName eq '${displayName}'`);
    const known = await microsoft.graph<{ value: App[] }>('GET', `${APPS}?$filter=${filter}&$select=id,appId`);
    const found =
      known.value[0] ?? (await microsoft.graph<App>('POST', APPS, { displayName, signInAudience: 'AzureADMyOrg' }));
    await principalOf(microsoft, found.appId);
    return found;
  };
  const gateway = await app(name + ENDINGS.gateway);
  const behind = await app(name + ENDINGS.behind);
  const programs = await app(name + ENDINGS.programs);
  const redirectUris = [`ms-appx-web://Microsoft.AAD.BrokerPlugin/${programs.appId}`, ...PROGRAMS];
  await patiently(() => microsoft.graph('PATCH', `${APPS}/${programs.id}`, { publicClient: { redirectUris } }));
  return { gateway, behind, programs };
}

async function secretOf(microsoft: Microsoft, app: App): Promise<string> {
  const endDateTime = new Date(Date.now() + SECRET_DAYS * 86_400_000).toISOString();
  const passwordCredential = { displayName: 'Agent 365', endDateTime };
  try {
    const { secretText } = await patiently(() =>
      microsoft.graph<{ secretText: string }>('POST', `${APPS}/${app.id}/addPassword`, { passwordCredential }),
    );
    return secretText;
  } catch (error) {
    if (error instanceof AzureError && /policy|not allowed/i.test(`${error.code} ${error.message}`)) {
      throw new Fixable(
        'Your organization allows no secrets for apps, and Agent 365 needs two to sign people in.',
        'Ask for an exception for this tenant.',
      );
    }
    throw error;
  }
}

const headersFor = async (microsoft: Microsoft) => ({
  authorization: `Bearer ${await microsoft.token(`${AGENT_TOOLS_APP}/.default`)}`,
  'content-type': 'application/json',
});

/** Registers the server. Says what Agent 365 calls it, and what it answered. */
export async function register(
  microsoft: Microsoft,
  r: Registration,
  apps: Apps,
  say: (detail: string) => void = () => undefined,
): Promise<{ name: string; server: Server; failed: string[] }> {
  const authMetadata = {
    clientApp1Id: apps.gateway.appId,
    clientApp1Secret: await secretOf(microsoft, apps.gateway),
    clientApp2Id: apps.behind.appId,
    clientApp2Secret: await secretOf(microsoft, apps.behind),
  };
  const headers = await headersFor(microsoft);
  const failed: string[] = [];
  // Nobody else should have taken the name, and neither should an earlier run.
  const first = 100 + Math.floor(Math.random() * 800);
  for (let i = 0; ; i++) {
    const name = `${r.name.slice(0, 16)}_${first + i}`;
    const response = await fetch(`https://${AGENT365_HOST}/agents/externalMcpServers/add`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        serverName: name,
        serverUrl: r.url,
        toolList: r.tools.map((t) => t.name),
        toolDescriptions: Object.fromEntries(r.tools.map((t) => [t.name, t.description.slice(0, 500)])),
        authType: 'EntraOAuth',
        remoteServerScopes: r.scope,
        authMetadata,
        publisherName: r.publisher,
        description: r.about,
        copilotClientAppId: apps.programs.appId,
        force: false,
      }),
      signal: AbortSignal.timeout(240_000),
    });
    const text = await response.text();
    type Answer = { status?: string; message?: string; server?: Partial<Server> };
    const once = readJson<Answer | string>(text);
    const { status, message = '', server } = ((typeof once === 'string' ? readJson(once) : once) ?? {}) as Answer;
    if (response.ok && status === 'Success' && server?.ppmiAppClientId) {
      return { name, server: { ...server, ppmiAppClientId: server.ppmiAppClientId }, failed };
    }
    failed.push(name);
    if (!WORTH_ANOTHER.test(message)) {
      await clear(microsoft, failed);
      throw new Fixable(`Agent 365 didn't register it. ${(message || text).slice(0, 400)}`.trim());
    }
    if (i + 1 === ATTEMPTS) {
      await clear(microsoft, failed);
      throw new Fixable(
        `Agent 365 didn't register it in ${ATTEMPTS} attempts. Microsoft knows about this problem.`,
        'Try again in an hour. Everything else works without it.',
      );
    }
    say(`Attempt ${i + 2}. Agent 365 often needs several.`);
    await pause(3000);
  }
}

/** Power Platform answers at two addresses that differ in the start of their last part. */
export function bothAddresses(address: string): string[] {
  const at = address.lastIndexOf('/') + 1;
  const last = address.slice(at).replace(/^tc-/, '');
  return [`${address.slice(0, at)}${last}`, `${address.slice(0, at)}tc-${last}`];
}

/**
 * Finishes the apps of a server that is registered, agrees to what they may do, and lets the callers use the server. The
 * approval in the admin center asks for the same, and whoever may approve there may also do this.
 */
export async function connectApps(
  microsoft: Microsoft,
  { name, server }: { name: string; server: Server },
  apps: Apps,
  scope: string,
  callers: string[],
): Promise<void> {
  const [, system = '', permission = ''] = /^api:\/\/([^/]+)\/(.+)$/.exec(scope) ?? [];
  if (!system) throw new Fixable(`Agent 365 can't use the permission “${scope}”.`);
  const { ppmiAppClientId: appId } = server;
  const complete = async (app: App, ending: string, to: string, wanted: string, address?: string) => {
    await agree(microsoft, app.appId, to, [wanted]);
    const { oauth2PermissionScopes } = await principalOf(microsoft, to);
    const { id } = oauth2PermissionScopes.find((s) => s.value === wanted)!;
    await patiently(() =>
      microsoft.graph('PATCH', `${APPS}/${app.id}`, {
        // The next server of this kind gets apps of its own.
        displayName: name + ending,
        requiredResourceAccess: [{ resourceAppId: to, resourceAccess: [{ id, type: 'Scope' }] }],
        ...(address ? { web: { redirectUris: bothAddresses(address) } } : {}),
      }),
    );
  };
  await complete(apps.gateway, ENDINGS.gateway, appId, USE_PERMISSION, server.a365ProxyRedirectUri);
  await complete(apps.behind, ENDINGS.behind, system, permission, server.remoteMCPServerProxyRedirectUri);
  await complete(apps.programs, ENDINGS.programs, appId, USE_PERMISSION);
  for (const caller of callers) await agree(microsoft, caller, appId, [USE_PERMISSION]);
}

/**
 * Removes the apps that failed attempts left behind. Agent 365 says that it does this, but they stay, or they fill
 * Entra's recycle bin for a month.
 */
export async function clear(microsoft: Microsoft, failed: string[]): Promise<void> {
  const start = failed[0]?.replace(/\d+$/, '');
  if (start) await deleteApps(microsoft, start, new Set(failed.map((name) => name + MADE_THERE)));
}

/** Deletes apps with exactly these names, also from Entra's recycle bin, where they would keep the server's address. */
async function deleteApps(microsoft: Microsoft, start: string, names: ReadonlySet<string>): Promise<void> {
  const filter = encodeURIComponent(`startswith(displayName,'${start}')`);
  type Found = { value: { id: string; displayName: string }[] };
  for (const [list, one] of [
    [APPS, APPS],
    [PRINCIPALS, PRINCIPALS],
    [`${DELETED}/microsoft.graph.application`, DELETED],
    [`${DELETED}/microsoft.graph.servicePrincipal`, DELETED],
  ]) {
    const { value } = await microsoft.graph<Found>('GET', `${list}?$filter=${filter}&$select=id,displayName&$top=200`);
    for (const { id, displayName } of value) {
      // One may be gone already. Leftovers do no harm, so they never fail the work.
      if (names.has(displayName)) await microsoft.graph('DELETE', `${one}/${id}`).catch(() => undefined);
    }
  }
}

/** Takes a server out of Agent 365 again. The answer says that all its apps are gone, but only one of the four is. */
export async function unregister(microsoft: Microsoft, name: string): Promise<void> {
  const response = await fetch(`https://${AGENT365_HOST}/agents/externalMcpServers/${name}/delete?force=true`, {
    method: 'DELETE',
    headers: await headersFor(microsoft),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Agent 365 didn't remove ${name} (HTTP ${response.status}).`);
  }
  await deleteApps(microsoft, name, new Set([MADE_THERE, ...Object.values(ENDINGS)].map((ending) => name + ending)));
}

const ENVIRONMENTS = '/Microsoft.BusinessAppPlatform';

interface Environment {
  properties: {
    governanceConfiguration?: { protectionLevel?: string };
    enterprisePolicies?: { vNets?: { id?: string; linkStatus?: string } };
  };
}

/**
 * Joins the environment in which Agent 365 runs registered systems to the customer's network. Microsoft lists that
 * environment nowhere, but the addresses in the list of servers name it. It has to be a managed one to be joined.
 */
export async function joinNetwork(
  microsoft: Microsoft,
  policyId: string,
  say: (detail: string) => void,
): Promise<void> {
  const response = await fetch(`https://${AGENT365_HOST}/agents/v2/discoverMCPServers`, {
    headers: await headersFor(microsoft),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`Agent 365 didn't list its servers (HTTP ${response.status}).`);
  const id = /environmentName=([\w-]+)/.exec(await response.text())?.[1];
  if (!id) throw new Fixable("Agent 365 doesn't say where it runs registered systems in this tenant yet.");

  const read = async () => {
    const path = `${ENVIRONMENTS}/scopes/admin/environments/${id}?api-version=2021-04-01`;
    return (await microsoft.power<Environment>(POWER_ENVIRONMENTS, 'GET', path)).properties;
  };
  const same = (a = '') => a.toLowerCase() === policyId.toLowerCase();
  const { governanceConfiguration, enterprisePolicies } = await read();
  const { vNets } = enterprisePolicies ?? {};
  if (same(vNets?.id) && vNets?.linkStatus === 'Linked') return;
  if (vNets?.id && !same(vNets.id)) {
    throw new Fixable(
      `Agent 365 is joined to another network already, by the policy ${vNets.id.split('/').at(-1)}.`,
      'Only one is possible. Its owner decides whether that network may reach the demo systems.',
    );
  }
  if (governanceConfiguration?.protectionLevel !== 'Standard') {
    say('Making its environment a managed one');
    const path = `${ENVIRONMENTS}/environments/${id}/governanceConfiguration?api-version=2021-04-01`;
    await microsoft.power(POWER_ENVIRONMENTS, 'POST', path, { protectionLevel: 'Standard' });
    await patiently(
      async () => {
        if ((await read()).governanceConfiguration?.protectionLevel !== 'Standard') throw new Error('Not managed yet.');
      },
      { minutes: 5 },
    );
  }
  say('Joining it');
  type Policy = { properties: { systemId: string } };
  const { properties } = await microsoft.arm<Policy>('GET', policyId, undefined, { api: '2020-10-30-preview' });
  const path = `${ENVIRONMENTS}/environments/${id}/enterprisePolicies/NetworkInjection/link?api-version=2019-10-01`;
  await microsoft.power(POWER_ENVIRONMENTS, 'POST', path, { SystemId: properties.systemId });
  await patiently(
    async () => {
      const now = (await read()).enterprisePolicies?.vNets;
      if (!same(now?.id) || now?.linkStatus !== 'Linked') throw new Error('Power Platform is still joining it.');
    },
    { minutes: 10, every: 10_000 },
  );
}
