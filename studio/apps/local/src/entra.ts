import { WORK_IQ } from '../../../packages/core/src/run.ts';
import type { Azure } from './azure.ts';
import { AzureError } from './azure.ts';
import { DEMO } from './hosted.ts';
import { stableGuid } from './home.ts';
import { patiently } from './shell.ts';

/** Microsoft's own applications. These IDs are the same in every tenant. */
const AZURE_CLI = '04b07795-8ddb-461a-bbee-02f9e1bf7b46';
const AZURE_MANAGEMENT = '797f4846-ba00-4fd7-ba43-dac1f8f63013';
const MICROSOFT_GRAPH = '00000003-0000-0000-c000-000000000000';
const AI_GATEWAY = '18550318-e177-4205-a743-6816d6fcdc3f';
const AGENT_TOOLS = 'ea9ffc3e-8a23-4a7d-836d-234d7c7565c1';
const WIQD = '7ea7c24c-b1f6-4a20-9d11-9ae12e9e7ac0';

/** Where Microsoft 365 returns after a person signs in to a plugin's connection. */
const TEAMS_REDIRECT = 'https://teams.microsoft.com/api/platform/v1.0/oAuthRedirect';

const KEYS = ['studio', 'system', 'exchange', 'copilot'] as const;
export type AppKey = (typeof KEYS)[number];
/** An app that the first versions of setup made for API Management. The app of the gateway does its work now. */
const FORMER = 'tools';

export interface App {
  appId: string;
  objectId: string;
  /** The app's service principal in this tenant. */
  principalId: string;
}

export type Apps = Record<AppKey, App>;

interface Exposed {
  value: string;
  name: string;
  detail: string;
  /** Apps that may ask for it without a consent prompt. */
  trusted?: string[];
}

interface Definition {
  key: AppKey;
  name: string;
  notes: string;
  exposes?: Exposed[];
  /** Whether a token for this app says which groups the person is in. */
  groups?: boolean;
  roles?: { value: string; name: string; detail: string }[];
}

const ROLES = [
  { value: 'Studio.Viewer', name: 'Viewer', detail: 'Sees connections, plugins and activity.' },
  { value: 'Studio.Builder', name: 'Builder', detail: 'Creates and publishes connections and plugins.' },
  { value: 'Studio.Approver', name: 'Approver', detail: 'Approves connections and changed tools.' },
  { value: 'Studio.Admin', name: 'Administrator', detail: 'Does everything, and sets the rules.' },
];

const DEFINITIONS: Definition[] = [
  {
    key: 'studio',
    name: 'Copilot Connector Studio',
    notes: 'Signs people in to the Studio, which then acts in Azure and Microsoft 365 as them.',
    exposes: [
      {
        value: 'access_as_user',
        name: 'Use the Studio',
        detail: 'Lets the Studio act for the person.',
        trusted: [AZURE_CLI],
      },
    ],
    roles: ROLES,
  },
  {
    key: 'system',
    name: `${DEMO.name} (demo system)`,
    notes: 'A demo business system with made-up HR, case and customer records.',
    exposes: [
      {
        value: 'Tools.Access',
        name: `Use ${DEMO.name}`,
        detail: `Lets an app call ${DEMO.name} as the person.`,
        trusted: [AZURE_CLI],
      },
    ],
  },
  {
    key: 'exchange',
    name: 'Copilot Connector Studio gateway',
    notes: 'Stands for your gateways in Azure. They pass the person who asked on to business systems.',
    exposes: [
      {
        value: 'FederationApp.Access',
        name: 'Exchange tokens',
        detail: 'Lets Azure AI Gateway exchange a token for one that a business system accepts.',
        trusted: [AI_GATEWAY],
      },
      {
        value: 'Tools.Call',
        name: 'Call tools',
        detail: 'Lets an app call the tools that Azure API Management publishes, as the person.',
      },
    ],
    // API Management has no roles of its own, so it compares the groups that a connection is for.
    groups: true,
  },
  {
    key: 'copilot',
    name: 'Copilot Connector Studio connections',
    notes: 'Signs people in when Copilot first uses a connection in a plugin.',
  },
];

/** A key that nobody sees. Entra never lets it change, so it has the name that the Studio had at first. */
const uniqueName = (suffix: string, key: AppKey | typeof FORMER) => `connector-plugin-studio-${suffix}-${key}`;
export const roleId = (suffix: string, value: string) => stableGuid(`${suffix}|role|${value}`);
const scopeId = (suffix: string, value: string) => stableGuid(`${suffix}|scope|${value}`);

/** Creates or updates one app registration and its service principal. */
async function ensureApp(azure: Azure, suffix: string, d: Definition): Promise<App> {
  const at = `/v1.0/applications(uniqueName='${uniqueName(suffix, d.key)}')`;
  const { exposes = [] } = d;
  const scopes = exposes.map(({ value, name, detail }) => ({
    id: scopeId(suffix, value),
    value,
    type: 'User',
    isEnabled: true,
    adminConsentDisplayName: name,
    adminConsentDescription: detail,
    userConsentDisplayName: name,
    userConsentDescription: detail,
  }));
  const api = { requestedAccessTokenVersion: 2, oauth2PermissionScopes: scopes };
  const body = {
    displayName: d.name,
    notes: d.notes,
    signInAudience: 'AzureADMyOrg',
    api,
    ...(d.groups ? { groupMembershipClaims: 'SecurityGroup' } : {}),
    ...(d.roles
      ? {
          appRoles: d.roles.map((r) => ({
            id: roleId(suffix, r.value),
            value: r.value,
            displayName: r.name,
            description: r.detail,
            allowedMemberTypes: ['User'],
            isEnabled: true,
          })),
        }
      : {}),
  };
  await azure.graph('PATCH', at, body, { prefer: 'create-if-missing' });
  const app = await patiently(() => azure.graph<{ id: string; appId: string }>('GET', `${at}?$select=id,appId`));

  if (scopes.length) {
    // These two refer to what the first request created, so they need a request of their own.
    const preAuthorizedApplications = exposes.flatMap(({ value, trusted = [] }) =>
      trusted.map((appId) => ({ appId, delegatedPermissionIds: [scopeId(suffix, value)] })),
    );
    await patiently(() =>
      azure.graph('PATCH', `/v1.0/applications/${app.id}`, {
        identifierUris: [`api://${app.appId}`],
        api: { ...api, preAuthorizedApplications },
      }),
    );
  }
  return { appId: app.appId, objectId: app.id, principalId: (await ensurePrincipal(azure, app.appId)).id };
}

export interface Principal {
  id: string;
  oauth2PermissionScopes: { id: string; value: string }[];
}

/** What an application offers in this tenant. */
export const principalOf = (azure: Azure, appId: string): Promise<Principal> => ensurePrincipal(azure, appId);

/** Agrees, for everyone, that one app may use another one, which can be new. Returns false when that was so already. */
export async function agree(azure: Azure, caller: string, resource: string, wanted: string[]): Promise<boolean> {
  const { id } = await ensurePrincipal(azure, caller);
  return grant(azure, id, (await offering(azure, resource, wanted)).id, wanted);
}

/** Makes sure an application exists in this tenant. Some of Microsoft's own appear only when first needed. */
async function ensurePrincipal(azure: Azure, appId: string): Promise<Principal> {
  const read = () =>
    azure.find(
      azure.graph<Principal>('GET', `/v1.0/servicePrincipals(appId='${appId}')?$select=id,oauth2PermissionScopes`),
    );
  const found = await read();
  if (found) return found;
  await patiently(() => azure.graph('POST', '/v1.0/servicePrincipals', { appId }), {
    // A second attempt may find that the first one worked.
    worth: (error) =>
      !(error instanceof AzureError && /already in use|conflict/i.test(`${error.code} ${error.message}`)),
  }).catch((error: unknown) => {
    if (!/already in use/i.test(String(error))) throw error;
  });
  return patiently(async () => {
    const created = await read();
    if (!created) throw new Error('Microsoft Entra is still creating an application.');
    return created;
  });
}

/** Agrees, for everyone in the tenant, that one app may use another as the signed-in person. */
async function allow(azure: Azure, app: App, resourceAppId: string, wanted: string[]): Promise<void> {
  const resource = await offering(azure, resourceAppId, wanted);

  // Listed on the app too, so an administrator can see in the portal what it asks for and why.
  type Listed = { resourceAppId: string; resourceAccess: { id: string; type: string }[] }[];
  const { requiredResourceAccess: listed } = await azure.graph<{ requiredResourceAccess: Listed }>(
    'GET',
    `/v1.0/applications/${app.objectId}?$select=requiredResourceAccess`,
  );
  const access = wanted.map((value) => ({
    id: resource.oauth2PermissionScopes.find((s) => s.value === value)!.id,
    type: 'Scope',
  }));
  await azure.graph('PATCH', `/v1.0/applications/${app.objectId}`, {
    requiredResourceAccess: [
      ...listed.filter((r) => r.resourceAppId !== resourceAppId),
      { resourceAppId, resourceAccess: access },
    ],
  });
  await grant(azure, app.principalId, resource.id, wanted);
}

/** Finds an application in the tenant and waits until it offers the permissions that are needed. */
const offering = (azure: Azure, appId: string, wanted: string[]): Promise<Principal> =>
  patiently(async () => {
    const principal = await ensurePrincipal(azure, appId);
    const missing = wanted.filter((v) => !principal.oauth2PermissionScopes.some((s) => s.value === v));
    if (missing.length) throw new Error(`This tenant doesn't offer the permission ${missing.join(', ')} yet.`);
    return principal;
  });

/** Records the agreement. Returns false when it was there already. */
const grant = (azure: Azure, clientId: string, resourceId: string, wanted: string[]): Promise<boolean> =>
  patiently(async () => {
    type Grant = { id: string; resourceId: string; consentType: string; scope: string };
    const { value } = await azure.graph<{ value: Grant[] }>(
      'GET',
      `/v1.0/oauth2PermissionGrants?$filter=clientId eq '${clientId}'`,
    );
    const known = value.find((g) => g.resourceId === resourceId && g.consentType === 'AllPrincipals');
    const held = known?.scope.split(' ').filter(Boolean) ?? [];
    if (wanted.every((s) => held.includes(s))) return false;
    const scope = [...new Set([...held, ...wanted])].join(' ');
    if (known) await azure.graph('PATCH', `/v1.0/oauth2PermissionGrants/${known.id}`, { scope });
    else {
      const body = { clientId, consentType: 'AllPrincipals', resourceId, scope };
      await azure.graph('POST', '/v1.0/oauth2PermissionGrants', body);
    }
    return true;
  });

const PUBLISH = 'AgentTools.PublishMCPServer.All';
/** Lets the Studio build servers in Agent 365 as the person who uses it. */
const BUILD = 'McpServers.Management.All';

/** Lets WIQD create connections in Agent 365 as the signed-in person. Returns false when it already could. */
export async function allowManaged(azure: Azure): Promise<boolean> {
  const client = await ensurePrincipal(azure, WIQD);
  const agentTools = await offering(azure, AGENT_TOOLS, [PUBLISH]);
  return grant(azure, client.id, agentTools.id, [PUBLISH]);
}

/** Takes that permission away again. */
export async function disallowManaged(azure: Azure): Promise<void> {
  type Principal = { id: string };
  const client = await azure.find(azure.graph<Principal>('GET', `/v1.0/servicePrincipals(appId='${WIQD}')?$select=id`));
  if (!client) return;
  type Grant = { id: string; scope: string };
  const { value } = await azure.graph<{ value: Grant[] }>(
    'GET',
    `/v1.0/oauth2PermissionGrants?$filter=clientId eq '${client.id}'`,
  );
  for (const g of value.filter((x) => x.scope.split(' ').includes(PUBLISH))) {
    const scope = g.scope.split(' ').filter((s) => s && s !== PUBLISH);
    if (scope.length) await azure.graph('PATCH', `/v1.0/oauth2PermissionGrants/${g.id}`, { scope: scope.join(' ') });
    else await azure.graph('DELETE', `/v1.0/oauth2PermissionGrants/${g.id}`);
  }
}

export async function ensureApps(azure: Azure, suffix: string, onProgress: (detail: string) => void): Promise<Apps> {
  const apps: Partial<Apps> = {};
  for (const d of DEFINITIONS) {
    onProgress(d.name);
    apps[d.key] = await ensureApp(azure, suffix, d);
  }
  const { studio, system, exchange, copilot } = apps as Apps;

  onProgress('Agreeing permissions');
  await ensurePrincipal(azure, AI_GATEWAY);
  await allow(azure, studio, AZURE_MANAGEMENT, ['user_impersonation']);
  await allow(azure, studio, MICROSOFT_GRAPH, [
    'User.Read',
    'User.ReadBasic.All',
    'GroupMember.Read.All',
    'AuditLogsQuery.Read.All',
    'ThreatHunting.Read.All',
    'InformationProtectionPolicy.Read',
    'CopilotPackages.Read.All',
  ]);
  await allow(azure, studio, AI_GATEWAY, ['Data.All']);
  await allow(azure, studio, system.appId, ['Tools.Access']);
  await allow(azure, studio, AGENT_TOOLS, [BUILD]);
  // Asks Copilot in the name of the person. A tenant without Copilot may not have it, and needs it for nothing else.
  await allow(azure, studio, WORK_IQ.app, [WORK_IQ.permission]).catch(() => undefined);
  await allow(azure, exchange, system.appId, ['Tools.Access']);
  await allow(azure, copilot, MICROSOFT_GRAPH, ['openid', 'profile', 'offline_access']);
  await allow(azure, copilot, AI_GATEWAY, ['Data.All']);
  await allow(azure, copilot, system.appId, ['Tools.Access']);
  await allow(azure, studio, exchange.appId, ['Tools.Call']);
  await allow(azure, copilot, exchange.appId, ['Tools.Call']);
  return apps as Apps;
}

/** Lets a managed identity vouch for an app, so the app needs no secret. */
async function trust(azure: Azure, app: App, name: string, principalId: string, description: string): Promise<void> {
  const at = `/v1.0/applications/${app.objectId}/federatedIdentityCredentials`;
  const { value } = await azure.graph<{ value: { id: string; name: string; subject: string }[] }>('GET', at);
  const known = value.find((c) => c.name === name);
  if (known?.subject === principalId) return;
  const body = {
    issuer: `https://login.microsoftonline.com/${azure.tenantId}/v2.0`,
    subject: principalId,
    audiences: ['api://AzureADTokenExchange'],
    description,
  };
  if (known) await azure.graph('PATCH', `${at}/${known.id}`, body);
  else await azure.graph('POST', at, { name, ...body });
}

export interface Addresses {
  studioUrl: string;
  /** The managed identities that the Studio and the gateway run as. */
  studioIdentity: string;
  gatewayIdentity: string;
}

/** The last step: return addresses, trust in the managed identities, and the first administrator. */
export async function finishApps(azure: Azure, suffix: string, apps: Apps, a: Addresses): Promise<void> {
  const consent = `${a.studioUrl}/consent.html`;
  await azure.graph('PATCH', `/v1.0/applications/${apps.studio.objectId}`, {
    spa: { redirectUris: [`${a.studioUrl}/`] },
  });
  await azure.graph('PATCH', `/v1.0/applications/${apps.exchange.objectId}`, { web: { redirectUris: [consent] } });
  // Connections that Microsoft runs have added return addresses of their own, and people can't sign in without them.
  const copilot = `/v1.0/applications/${apps.copilot.objectId}`;
  type Uris = { redirectUris: string[] };
  const { web, spa } = await azure.graph<{ web?: Uris; spa?: Uris }>('GET', `${copilot}?$select=web,spa`);
  const known = web?.redirectUris ?? [];
  // A tenant without client secrets has it as a single-page app address, and Entra accepts it in one place only.
  const teams = spa?.redirectUris.includes(TEAMS_REDIRECT) ? [] : [TEAMS_REDIRECT];
  await azure.graph('PATCH', copilot, { web: { redirectUris: [...new Set([...known, ...teams, consent])] } });
  await trust(azure, apps.studio, 'studio', a.studioIdentity, 'The Studio signs in as this managed identity.');
  await trust(
    azure,
    apps.exchange,
    'gateway',
    a.gatewayIdentity,
    'Your gateways in Azure sign in as this managed identity.',
  );

  const me = await azure.graph<{ id: string }>('GET', '/v1.0/me?$select=id');
  const role = roleId(suffix, 'Studio.Admin');
  const { value } = await azure.graph<{ value: { resourceId: string; appRoleId: string }[] }>(
    'GET',
    `/v1.0/users/${me.id}/appRoleAssignments`,
  );
  if (!value.some((r) => r.resourceId === apps.studio.principalId && r.appRoleId === role)) {
    await patiently(() =>
      azure.graph('POST', `/v1.0/users/${me.id}/appRoleAssignments`, {
        principalId: me.id,
        resourceId: apps.studio.principalId,
        appRoleId: role,
      }),
    );
  }
}

/** Deletes the app that used to stand for API Management, and takes it off the lists of the apps that used it. */
export async function removeFormerApp(azure: Azure, suffix: string): Promise<void> {
  const app = (key: AppKey | typeof FORMER) => `/v1.0/applications(uniqueName='${uniqueName(suffix, key)}')`;
  const tools = await azure.find(azure.graph<{ appId: string }>('GET', `${app(FORMER)}?$select=appId`));
  if (!tools) return;
  for (const key of ['studio', 'copilot'] as const) {
    // An app that still asks for something that no longer exists can't be agreed to again.
    const { requiredResourceAccess } = await azure.graph<{ requiredResourceAccess: { resourceAppId: string }[] }>(
      'GET',
      `${app(key)}?$select=requiredResourceAccess`,
    );
    const rest = requiredResourceAccess.filter((r) => r.resourceAppId !== tools.appId);
    await azure.graph('PATCH', app(key), { requiredResourceAccess: rest });
  }
  await removeApps(azure, suffix, [FORMER]);
}

/** Whether the signed-in person can do what setup needs in Microsoft Entra. */
export async function isGlobalAdministrator(azure: Azure): Promise<boolean> {
  type Role = { roleTemplateId?: string };
  const { value } = await azure.graph<{ value: Role[] }>(
    'GET',
    '/v1.0/me/transitiveMemberOf/microsoft.graph.directoryRole?$select=roleTemplateId',
  );
  return value.some((r) => r.roleTemplateId === '62e90394-69f5-4237-9190-012177145e10');
}

/** Deletes the app registrations that setup made, for good, so setup can start clean later. */
export async function removeApps(
  azure: Azure,
  suffix: string,
  keys: readonly (AppKey | typeof FORMER)[] = [...KEYS, FORMER],
): Promise<number> {
  let removed = 0;
  for (const key of keys) {
    const at = `/v1.0/applications(uniqueName='${uniqueName(suffix, key)}')`;
    const app = await azure.find(azure.graph<{ id: string }>('GET', `${at}?$select=id`));
    if (!app) continue;
    await azure.graph('DELETE', `/v1.0/applications/${app.id}`);
    await patiently(() => azure.graph('DELETE', `/v1.0/directory/deletedItems/${app.id}`), { minutes: 1 }).catch(
      () => undefined,
    );
    removed++;
  }
  return removed;
}
