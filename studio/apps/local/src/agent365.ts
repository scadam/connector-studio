import { randomUUID } from 'node:crypto';
import type { Connection, Piece } from '@studio/core';
import { isBuilt, isMade, isRegistered, nameInAgent365, needsOpening } from '../../../packages/core/src/paths.ts';
import { type Azure, AzureError, POWER_APPS, POWER_ENVIRONMENTS } from './azure.ts';
import { agree, principalOf } from './entra.ts';
import { appsFor, clear, connectApps, joinNetwork, register, type Registration, unregister } from './register.ts';
import { type StudioApi, StudioError } from './hosted.ts';
import { disconnect, removeConnector } from './power.ts';
import { messageOf, patiently, pause, SetupError } from './shell.ts';
import type { Outcome, Steps } from './wiqd.ts';

/*
 * Makes a server in Agent 365 usable. An administrator has to agree to what it may do, and a new server also has to be
 * built or registered. The Studio builds it as the person, through Microsoft's own server for that. Everything that
 * takes an administrator happens here.
 */

/** A server that the Studio wants to use, with everything that this takes. */
export interface ServerTarget {
  connectionId: string;
  displayName: string;
  /** Whether it has to be built, or is one of Microsoft's own. */
  built: boolean;
  /** The app in Microsoft Entra that the server has, and its permission. Empty until a new server is built. */
  appId: string;
  permission: string;
  /** Where a new server lives in Power Platform. */
  environmentId: string;
  pieces: (Piece & {
    /** The chosen operations of a REST API, in the form that Power Platform wants. */
    definition?: object;
    /** Header that a REST API wants its key in. Empty when it takes none. */
    keyHeader?: string;
  })[];
  /** The apps that call it: the Studio, and Copilot. */
  callers: string[];
  /** A harmless call that shows whether the person is connected. */
  proof: { tool: string; args: Record<string, unknown> } | null;
  /** Set for a system that runs somewhere and has to be registered. */
  register?: Registration & {
    /** The network policy that Agent 365's own environment has to follow, so that it reaches a private system. */
    policyId: string;
  };
}

const BUILD_STEPS: [string, string][] = [
  ['connectors', 'Prepare its connectors'],
  ['build', 'Build the server'],
  ['consent', 'Agree to what it may do'],
  ['allow', 'Put it on the allow list'],
  ['connect', 'Connect what needs no sign-in'],
  ['check', 'Read its tools'],
];
const READY_STEPS: [string, string][] = [
  ['consent', 'Let the Studio use it'],
  ['check', 'Read its tools'],
  ['connect', 'Connect what needs no sign-in'],
];
const REGISTER_STEPS: [string, string][] = [
  ['network', 'Join Agent 365 to your network'],
  ['apps', 'Create its apps in Microsoft Entra'],
  ['register', 'Register it in Agent 365'],
  ['consent', 'Agree to what it may do'],
  ['clear', 'Clear away failed attempts'],
];

export const stepsFor = ({ built, register: r }: Pick<ServerTarget, 'built' | 'register'>): [string, string][] =>
  r ? REGISTER_STEPS.filter(([id]) => id !== 'network' || r.policyId) : built ? BUILD_STEPS : READY_STEPS;

/** What the Studio calls itself on everything that it makes in Power Platform, so that it can find that again. */
const STUDIO = 'Copilot Connector Studio';
const MADE_WITH = `Made with ${STUDIO}`;
const MADE_UP = `Made up, for ${STUDIO}`;

export async function openServer(azure: Azure, api: StudioApi, t: ServerTarget, steps: Steps): Promise<Outcome> {
  const at = `/connections/${t.connectionId}`;
  if (t.register) return registerServer(azure, api, at, t.register, t.callers, steps);
  let { appId } = t;
  /** The connector that was made of each REST API. */
  const made: Record<string, string> = {};
  if (t.built) {
    await steps.run('connectors', 'Dataverse: connectors', async () => {
      for (const p of t.pieces.filter((x) => x.kind === 'api')) made[p.id] = await connectorOf(azure, t, p);
    });
    ({ appId } = await steps.run('build', 'MCPManagement: CreateMCPServer', () =>
      api.call<{ appId: string }>('POST', `${at}/build`, { connectors: made }),
    ));
  }
  await steps.run('consent', 'Microsoft Entra', async () => {
    if (t.built) await agreeToAll(azure, appId);
    for (const caller of t.callers) await agree(azure, caller, appId, [t.permission]);
  });
  if (t.built) {
    await steps.run('allow', 'Add-AdminAllowedThirdPartyApps', async () => {
      // Only connectors ask for this. Microsoft Graph and Dataverse don't.
      if (!t.pieces.some((p) => p.kind === 'connector' || p.kind === 'api')) return;
      const path = `/Microsoft.PowerApps/scopes/admin/allowedThirdPartyApps/${appId}?api-version=2021-02-01`;
      await azure.power(POWER_APPS, 'PUT', path);
    });
    await steps.run('connect', 'Power Platform: connections', async () => {
      for (const p of t.pieces.filter((x) => isOpen(x))) {
        await connectTo(azure, t.environmentId, made[p.id] ?? p.ref);
      }
      // Only the Studio's own example has a call that proves it. It asks for customers, and a new tenant has none.
      if (t.proof && t.pieces.some((p) => p.kind === 'dataverse')) await someCustomers(azure, t.environmentId);
      // What the last tools need can reach Microsoft Entra some seconds after Agent 365 has made them.
      await agreeToAll(azure, appId);
    });
  }
  // New permissions take some seconds to arrive, and until then a server lists nothing.
  await steps.run('check', 'tools/list', () =>
    patiently(() => api.call('POST', `${at}/opened`, {}), {
      minutes: 4,
      every: 8000,
      worth: (error) => error instanceof StudioError && ['scan', 'consent', 'token_exchange'].includes(error.code),
    }),
  );
  if (!t.built) {
    await steps.run('connect', 'Power Platform: connections', async () => {
      const [piece] = t.pieces;
      if (piece && isOpen(piece) && t.proof) await connectReady(azure, api, at, piece.ref, t.proof);
    });
  }
  return { detail: t.built ? `Its app in Microsoft Entra: ${appId}` : '' };
}

/** Afterwards, an administrator has to approve it. Nobody can do that here, and nobody should. */
async function registerServer(
  azure: Azure,
  api: StudioApi,
  at: string,
  r: NonNullable<ServerTarget['register']>,
  callers: string[],
  steps: Steps,
): Promise<Outcome> {
  // This comes first. One that was registered before never reaches the network.
  if (r.policyId) {
    await steps.run('network', 'Power Platform: NetworkInjection', (say) => joinNetwork(azure, r.policyId, say));
  }
  const apps = await steps.run('apps', 'Microsoft Entra', () => appsFor(azure, r.name));
  const made = await steps.run('register', 'externalMcpServers/add', (say) => register(azure, r, apps, say));
  await steps.run('consent', 'Microsoft Entra', async () => {
    try {
      await connectApps(azure, made, apps, r.scope, callers);
      await api.call('POST', `${at}/registered`, { name: made.name, appId: made.server.ppmiAppClientId });
    } catch (error) {
      // Nobody should be asked to approve something that can't work.
      await unregister(azure, made.name).catch(() => undefined);
      throw error;
    }
  });
  await steps.run('clear', 'Microsoft Entra', () => clear(azure, made.failed));
  return { detail: `Agent 365 calls it ${made.name}` };
}

/** The name, the city, the state, the phone number and the domain. */
const CUSTOMERS = [
  ['Fourth Coffee', 'Seattle', 'WA', '(206) 555-0142', 'fourthcoffee.com'],
  ['Adventure Works', 'Portland', 'OR', '(503) 555-0119', 'adventure-works.com'],
  ['Northwind Traders', 'Boston', 'MA', '(617) 555-0188', 'northwindtraders.com'],
];

/** Adds a few made-up customers, but never next to real ones. */
export async function someCustomers(azure: Azure, environmentId: string): Promise<void> {
  const database = await databaseOf(azure, environmentId);
  type Rows = { value: unknown[] };
  const { value } = await azure.dataverse<Rows>(database, 'GET', 'accounts?$select=accountid&$top=1');
  if (value.length) return;
  for (const [name, city, state, phone, domain] of CUSTOMERS) {
    await azure.dataverse(database, 'POST', 'accounts', {
      name,
      address1_city: city,
      address1_stateorprovince: state,
      telephone1: phone,
      emailaddress1: `hello@${domain}`,
      description: `${MADE_UP}.`,
    });
  }
}

/** Whether nobody has to sign in to it. */
const isOpen = ({ kind, accounts }: Piece) =>
  (kind === 'connector' || kind === 'api') && accounts.length > 0 && accounts.every((a) => a === 'none');

/** Agrees, for everyone, to everything that a new server says it needs. */
async function agreeToAll(azure: Azure, appId: string): Promise<void> {
  type Needs = { requiredResourceAccess: { resourceAppId: string; resourceAccess: { id: string; type: string }[] }[] };
  const { requiredResourceAccess } = await patiently(() =>
    azure.graph<Needs>('GET', `/v1.0/applications(appId='${appId}')?$select=requiredResourceAccess`),
  );
  for (const { resourceAppId, resourceAccess } of requiredResourceAccess) {
    const { oauth2PermissionScopes } = await principalOf(azure, resourceAppId);
    const wanted = resourceAccess
      .filter((a) => a.type === 'Scope')
      .flatMap((a) => oauth2PermissionScopes.find((s) => s.id === a.id)?.value ?? []);
    if (wanted.length) await agree(azure, appId, resourceAppId, wanted);
  }
}

/** Where the database of an environment is. Connectors of one's own are kept there. */
async function databaseOf(azure: Azure, environmentId: string): Promise<string> {
  type Environment = { properties: { linkedEnvironmentMetadata?: { instanceUrl?: string } } };
  const path = `/Microsoft.BusinessAppPlatform/scopes/admin/environments/${environmentId}?api-version=2021-04-01`;
  const { properties } = await azure.power<Environment>(POWER_ENVIRONMENTS, 'GET', path);
  const address = properties.linkedEnvironmentMetadata?.instanceUrl;
  if (!address) throw new SetupError('This environment of Power Platform has no Dataverse, which connectors need.');
  return address;
}

/** Makes a REST API a connector of Power Platform, or brings the one that is there up to date. */
async function connectorOf(azure: Azure, t: ServerTarget, piece: ServerTarget['pieces'][number]): Promise<string> {
  const database = await databaseOf(azure, t.environmentId);
  // Its name may only have letters, digits, spaces, "-" and "_".
  const displayname = `${piece.name} (Studio)`
    .replace(/[^\w -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  type Row = { connectorid: string; connectorinternalid?: string };
  const filter = encodeURIComponent(`displayname eq '${displayname}'`);
  const { value } = await azure.dataverse<{ value: Row[] }>(
    database,
    'GET',
    `connectors?$filter=${filter}&$select=connectorid,connectorinternalid`,
  );
  const key = {
    api_key: {
      type: 'securestring',
      uiDefinition: {
        displayName: 'API key',
        description: 'The key that its supplier gave you.',
        tooltip: 'The key that its supplier gave you.',
        constraints: { clearText: false, required: 'true' },
      },
    },
  };
  const body = {
    displayname,
    description: `${MADE_WITH}, for “${t.displayName}”.`,
    connectortype: 1,
    openapidefinition: JSON.stringify(piece.definition),
    connectionparameters: JSON.stringify(piece.keyHeader ? key : {}),
    policytemplateinstances: '[]',
    iconbrandcolor: '#0F6CBD',
  };
  const [known] = value;
  const row = known
    ? await azure.dataverse<Row>(database, 'PATCH', `connectors(${known.connectorid})`, body)
    : await azure.dataverse<Row>(database, 'POST', 'connectors', {
        ...body,
        name: `new_${displayname.toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
      });
  const id = known?.connectorid ?? row.connectorid;
  return patiently(
    async () => {
      const now = await azure.dataverse<Row>(database, 'GET', `connectors(${id})?$select=connectorinternalid`);
      if (!now.connectorinternalid) throw new Error(`Power Platform is still creating ${displayname}.`);
      return now.connectorinternalid;
    },
    { minutes: 2, every: 3000 },
  );
}

/** Connects the signed-in person to a connector that asks for nothing, unless they are connected already. */
async function connectTo(azure: Azure, environmentId: string, connector: string): Promise<void> {
  type Known = { value: { properties: { apiId: string; statuses?: { status: string }[] } }[] };
  const where = `$filter=environment eq '${environmentId}'`;
  const { value } = await azure.power<Known>(
    POWER_APPS,
    'GET',
    `/Microsoft.PowerApps/connections?api-version=2016-11-01&${where}`,
  );
  const connected = ({ properties: { apiId, statuses } }: Known['value'][number]) =>
    apiId.toLowerCase().endsWith(`/${connector.toLowerCase()}`) && statuses?.some((s) => s.status === 'Connected');
  if (value.some(connected)) return;
  const id = randomUUID().replaceAll('-', '');
  const environment = { id: `/providers/Microsoft.PowerApps/environments/${environmentId}`, name: environmentId };
  // A connector that was made a moment ago isn't known everywhere yet.
  await patiently(
    () =>
      azure.power(
        POWER_APPS,
        'PUT',
        `/Microsoft.PowerApps/apis/${connector}/connections/${id}?api-version=2020-06-01&${where}`,
        { properties: { environment, displayName: STUDIO, connectionParameters: {} } },
      ),
    { minutes: 2, every: 5000, worth: (error) => error instanceof AzureError && error.status === 404 },
  );
}

/**
 * The same for one of Microsoft's own servers. Its connections are in an environment of Microsoft's, which only the
 * answer to a call names.
 */
async function connectReady(
  azure: Azure,
  api: StudioApi,
  at: string,
  connector: string,
  proof: NonNullable<ServerTarget['proof']>,
): Promise<void> {
  const attempt = () => api.call('POST', `${at}/call`, { ...proof, confirmed: false });
  try {
    await attempt();
  } catch (error) {
    if (!(error instanceof StudioError) || error.code !== 'connect_first' || !URL.canParse(error.link)) throw error;
    const environment = new URL(error.link).searchParams.get('environmentName');
    if (!environment) throw error;
    await connectTo(azure, environment, connector);
    await pause(3000);
    await attempt();
  }
}

/** Something that the Studio has made at Microsoft, and that has to go again. */
export interface Closing {
  name: string;
  /** The environment in which WIQD made a connection. Empty for a system that was registered in Agent 365. */
  environmentId: string;
}

export async function closeServer(azure: Azure, { name, environmentId }: Closing, steps: Steps): Promise<Outcome> {
  if (environmentId) {
    await steps.run('close', 'Power Platform: connectors', () => removeConnector(azure, environmentId, name));
  } else await steps.run('close', 'externalMcpServers/delete', () => unregister(azure, name));
  return {};
}

/**
 * Takes out of Agent 365 and Power Platform what the Studio has put there, because nothing in Azure takes it along. A
 * problem with one of them doesn't keep the others. `cowork` is the environment of WIQD's connections, where it's known.
 */
export async function closeAll(
  azure: Azure,
  api: StudioApi,
  cowork: string,
  say: (detail: string) => void,
): Promise<void> {
  const problems: string[] = [];
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      problems.push(messageOf(error));
    }
  };
  const environments = new Set<string>();
  for (const c of await api.call<Connection[]>('GET', '/connections')) {
    const { url } = c.system;
    if (isRegistered(c) && !needsOpening(c)) {
      say(c.displayName);
      await attempt(() => unregister(azure, nameInAgent365(url)));
    }
    const made = isMade(c) && cowork ? c.reference?.id : '';
    if (made) {
      say(c.displayName);
      await attempt(() => removeConnector(azure, cowork, made));
    }
    const environment = isBuilt(c) ? /\/environments\/([^/]+)/.exec(url)?.[1] : '';
    if (!environment) continue;
    say(c.displayName);
    environments.add(environment);
    // The Studio deletes a server as the person who uses it.
    const done = c.state === 'draft' || c.state === 'retired';
    const at = `/connections/${c.id}`;
    await attempt(() => (done ? api.call('DELETE', at) : api.call('POST', `${at}/retire`, {})));
    const [appId] = c.signIn.scopes[0]?.split('/') ?? [];
    if (appId) {
      const path = `/Microsoft.PowerApps/scopes/admin/allowedThirdPartyApps/${appId}?api-version=2021-02-01`;
      await attempt(() => azure.find(azure.power(POWER_APPS, 'DELETE', path)));
    }
  }
  if (environments.size) say('Connectors and made-up customers');
  for (const id of environments) await attempt(() => tidy(azure, id));
  if (problems.length) throw new SetupError(problems[0]!);
}

/** Removes the connections, the connectors and the made-up customers of the Studio from an environment. */
export async function tidy(azure: Azure, environmentId: string): Promise<void> {
  await disconnect(azure, environmentId, (c) => c.properties.displayName === STUDIO);
  const database = await databaseOf(azure, environmentId);
  for (const [table, key, words] of [
    ['connectors', 'connectorid', MADE_WITH],
    ['accounts', 'accountid', MADE_UP],
  ] as const) {
    const filter = encodeURIComponent(`startswith(description,'${words}')`);
    type Rows = { value: Record<string, string>[] };
    const { value } = await azure.dataverse<Rows>(database, 'GET', `${table}?$select=${key}&$filter=${filter}`);
    for (const row of value) await azure.dataverse(database, 'DELETE', `${table}(${row[key]})`);
  }
}
