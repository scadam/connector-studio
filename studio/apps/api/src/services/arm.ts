import { createHash } from 'node:crypto';
import { AI_GATEWAY_API, APIM_API, APIM_MAKER, type Extension, markOf, type Subnet } from '@studio/core';
import { Problem } from '../problem.ts';
import type { ApimTrace } from './apim-trace.ts';

export const ARM_SCOPE = 'https://management.azure.com/.default';
const ARM = 'https://management.azure.com';

export interface GatewaySummary {
  id: string;
  name: string;
  kind: 'ai-gateway' | 'api-management';
  region: string;
  tier: string;
  hostname: string;
  resourceGroup: string;
  subscriptionId: string;
  subscription: string;
  /** Whether it can be registered in Agent 365. */
  governable: boolean;
  /** Whether it is. Null when Azure doesn't let this person see that. */
  registered?: boolean | null;
  /** Name of the subnet used to reach private systems, when there is one. */
  subnet: string;
}

export interface GatewayServer {
  id: string;
  name: string;
  title: string;
  description: string;
  type: string;
  state: 'active' | 'blocked';
  tools: string[] | null;
  checks: boolean;
  url: string;
}

interface ArmList<T> {
  value?: T[];
  nextLink?: string;
}

interface ArmResource {
  id: string;
  name: string;
  location?: string;
  etag?: string;
  sku?: { name?: string };
  identity?: { userAssignedIdentities?: Record<string, { clientId?: string }> };
  properties?: Record<string, unknown>;
}

const RESOURCE_ID =
  /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[\w.()-]{1,90}\/providers\/Microsoft\.ApiManagement\/(aigateways|service)\/[A-Za-z0-9-]{1,50}$/i;
const POLICY_ID =
  /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[\w.()-]{1,90}\/providers\/Microsoft\.PowerPlatform\/enterprisePolicies\/[\w-]{1,80}$/i;

/** Accepts only the ID of a gateway, so a request can't steer the Studio to another kind of resource. */
export function gatewayId(value: string): string {
  if (!RESOURCE_ID.test(value)) throw new Problem(400, 'invalid', "That isn't an Azure gateway.");
  return value;
}

export class Arm {
  private readonly token: string;
  constructor(token: string) {
    this.token = token;
  }

  async request<T>(
    method: string,
    path: string,
    api: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: T; etag: string; operation: string }> {
    const url = path.startsWith('https://') ? path : `${ARM}${path}${path.includes('?') ? '&' : '?'}api-version=${api}`;
    if (!url.startsWith(`${ARM}/`)) throw new Problem(502, 'azure', 'Azure sent an unexpected address.');
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await response.text();
      const parsed = (text ? safeJson(text) : {}) as T & { error?: { code?: string; message?: string } };
      if ((response.status === 429 || response.status >= 500) && attempt < 3 && method === 'GET') {
        await pause(Math.min(Number(response.headers.get('retry-after')) || 2 ** attempt, 10) * 1000);
        continue;
      }
      if (!response.ok) {
        const code = parsed?.error?.code ?? `HTTP ${response.status}`;
        throw new Problem(
          response.status === 403 ? 403 : response.status === 404 ? 404 : 502,
          response.status === 403 ? 'azure_access' : 'azure',
          response.status === 403
            ? "Your account doesn't have permission to do this in Azure."
            : `Azure didn't accept this (${code}). ${parsed?.error?.message ?? ''}`.trim(),
          { azureCode: code },
        );
      }
      return {
        status: response.status,
        body: parsed,
        etag: response.headers.get('etag') ?? '',
        operation: response.headers.get('azure-asyncoperation') ?? response.headers.get('location') ?? '',
      };
    }
  }

  async all<T>(path: string, api: string): Promise<T[]> {
    const items: T[] = [];
    let next = path;
    for (let page = 0; next && page < 20; page++) {
      const { body } = await this.request<ArmList<T>>('GET', next, api);
      items.push(...(body.value ?? []));
      next = body.nextLink ?? '';
    }
    return items;
  }

  /** Waits for a long-running change to finish and reports Azure's own reason when it doesn't. */
  async settle(operation: string, timeoutMs = 240_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (operation && Date.now() < until) {
      const { status, body } = await this.request<{ status?: string; error?: { message?: string } }>(
        'GET',
        operation,
        '',
      );
      if (body.status === 'Failed' || body.status === 'Canceled') {
        throw new Problem(502, 'azure', `Azure couldn't finish this. ${body.error?.message ?? ''}`.trim());
      }
      if (body.status === 'Succeeded' || (!body.status && status !== 202)) return;
      await pause(3000);
    }
  }

  async gateways(): Promise<GatewaySummary[]> {
    const subscriptions = await this.all<{ subscriptionId: string; displayName: string; state: string }>(
      '/subscriptions',
      '2022-12-01',
    );
    const found = await Promise.all(
      subscriptions
        .filter((s) => s.state === 'Enabled')
        .slice(0, 50)
        .flatMap((s) => {
          const root = `/subscriptions/${s.subscriptionId}/providers/Microsoft.ApiManagement`;
          return [
            this.all<ArmResource>(`${root}/aigateways`, AI_GATEWAY_API)
              .then((list) => list.map((g) => aiGateway(g, s)))
              .catch(() => []),
            this.all<ArmResource>(`${root}/service`, '2024-05-01')
              .then((list) => list.map((g) => apimService(g, s)))
              .catch(() => []),
          ];
        }),
    );
    return found.flat().sort((a, b) => Number(b.governable) - Number(a.governable) || a.name.localeCompare(b.name));
  }

  async gateway(id: string): Promise<GatewaySummary> {
    const ai = /\/aigateways\//i.test(id);
    const { body } = await this.request<ArmResource>('GET', gatewayId(id), ai ? AI_GATEWAY_API : '2024-05-01');
    const subscription = { subscriptionId: id.split('/')[2] ?? '', displayName: '' };
    return ai ? aiGateway(body, subscription) : apimService(body, subscription);
  }

  /** The ranges behind one of Azure's service tags. Every region gives the same answer. */
  async serviceTag(
    subscription: string,
    region: string,
    tag: string,
  ): Promise<{ ranges: string[]; version: string } | null> {
    type Tag = { name: string; serviceTagChangeNumber?: string; properties?: { addressPrefixes?: string[] } };
    const path = `/subscriptions/${subscription}/providers/Microsoft.Network/locations/${region}/serviceTagDetails?tagName=${tag}`;
    const found = (await this.all<Tag>(path, '2024-05-01')).find((t) => t.name === tag);
    return found
      ? { ranges: found.properties?.addressPrefixes ?? [], version: found.serviceTagChangeNumber ?? '' }
      : null;
  }

  /** The managed identities that a gateway has, with their names, by client ID. */
  async identities(id: string): Promise<Map<string, string>> {
    const api = /\/aigateways\//i.test(id) ? AI_GATEWAY_API : '2024-05-01';
    const { body } = await this.request<ArmResource>('GET', gatewayId(id), api);
    const all = Object.entries(body.identity?.userAssignedIdentities ?? {});
    return new Map(all.map(([at, { clientId = '' }]) => [clientId, at.split('/').pop() ?? '']));
  }

  /** The virtual network that an AI Gateway calls systems through. Null when it has none. */
  async network(id: string): Promise<{ name: string; range: string; entry: Subnet; subnets: Subnet[] } | null> {
    const { body } = await this.request<ArmResource>('GET', gatewayId(id), AI_GATEWAY_API);
    const [network, own] = backendSubnet(body).split(/\/subnets\//i);
    if (!network || !own) return null;
    const { name, range, subnets } = await this.virtualNetwork(network);
    const entry = subnets.find((s) => s.name.toLowerCase() === own.toLowerCase()) ?? { name: own, range: '' };
    return { name, range, entry, subnets };
  }

  private async virtualNetwork(id: string) {
    type Network = {
      name: string;
      location: string;
      properties?: {
        addressSpace?: { addressPrefixes?: string[] };
        subnets?: { name: string; properties?: { addressPrefix?: string; addressPrefixes?: string[] } }[];
        virtualNetworkPeerings?: { properties?: { peeringState?: string; remoteVirtualNetwork?: { id?: string } } }[];
      };
    };
    const { name, location, properties = {} } = (await this.request<Network>('GET', id, '2024-05-01')).body;
    return {
      name,
      region: location,
      range: properties.addressSpace?.addressPrefixes?.join(', ') ?? '',
      subnets: (properties.subnets ?? []).map((s) => ({
        name: s.name,
        range: s.properties?.addressPrefix ?? s.properties?.addressPrefixes?.[0] ?? '',
      })),
      peers: (properties.virtualNetworkPeerings ?? []).flatMap((p) =>
        p.properties?.peeringState === 'Connected' ? (p.properties.remoteVirtualNetwork?.id ?? []) : [],
      ),
    };
  }

  /**
   * How far this tenant's network reaches into Cowork's environment: the subnets that an enterprise policy gives it,
   * and every subnet that can be reached from there.
   */
  async extension(policy: string): Promise<{ name: string; joined: Extension['subnets']; reachable: Subnet[] }> {
    if (!POLICY_ID.test(policy)) throw new Problem(500, 'invalid', "The Studio's network policy isn't set up well.");
    type Policy = {
      name: string;
      properties?: { networkInjection?: { virtualNetworks?: { id: string; subnet?: { name?: string } }[] } };
    };
    const { body } = await this.request<Policy>('GET', policy, '2020-10-30-preview');
    const given = body.properties?.networkInjection?.virtualNetworks ?? [];
    const own = await Promise.all(
      given.map(async ({ id, subnet }) => ({ subnet, ...(await this.virtualNetwork(id)) })),
    );
    const known = new Set(given.map(({ id }) => id.toLowerCase()));
    const further = [...new Set(own.flatMap((n) => n.peers))].filter((id) => !known.has(id.toLowerCase()));
    const peers = await Promise.all(further.map((id) => this.virtualNetwork(id).catch(() => null)));
    return {
      name: body.name,
      joined: own.map(({ name, region, subnet, subnets }) => ({
        network: name,
        region,
        name: subnet?.name ?? '',
        range: subnets.find((s) => s.name === subnet?.name)?.range ?? '',
      })),
      reachable: [...own, ...peers].flatMap((n) => n?.subnets ?? []),
    };
  }

  async servers(gateway: GatewaySummary): Promise<GatewayServer[]> {
    if (gateway.kind === 'ai-gateway') {
      const list = await this.all<ArmResource>(`${gateway.id}/workspaces/default/toolServers`, AI_GATEWAY_API);
      return list.map((s) => {
        const p = s.properties ?? {};
        const allow = Array.isArray(p.allowList) ? (p.allowList as string[]) : null;
        const policies = Array.isArray(p.policies) ? (p.policies as { type?: string }[]) : [];
        return {
          id: s.id,
          name: s.name,
          title: String(p.displayName ?? s.name),
          description: String(p.description ?? ''),
          type: String(p.toolServerType ?? 'mcp'),
          state: p.accessState === 'blocked' ? 'blocked' : 'active',
          tools: allow && !allow.some((t) => /[*?]/.test(t)) ? allow : null,
          checks: policies.some((x) => x.type === 'toolThreatProtection'),
          url: `https://${gateway.hostname}/default/toolservers/${s.name}/mcp`,
        };
      });
    }
    const list = await this.all<ArmResource>(`${gateway.id}/apis?$filter=isCurrent eq true`, APIM_API);
    // On the Consumption tier, an MCP server is an API like any other. The Studio knows its own ones by their mark.
    const made = (p: ArmResource['properties']) => (p?.contact as { name?: string } | undefined)?.name === APIM_MAKER;
    return list
      .filter((a) => a.properties?.type === 'mcp' || made(a.properties))
      .map(({ id, name, properties: p = {} }) => ({
        id,
        name,
        title: String(p.displayName ?? name).replace(markOf(name), ''),
        description: String(p.description ?? ''),
        type: 'mcp',
        state: 'active',
        tools: null,
        checks: false,
        url: `https://${gateway.hostname}/${String(p.path ?? name)}${p.type === 'mcp' && !p.backendId ? '/mcp' : ''}`,
      }));
  }

  /** A token that makes API Management record this person's calls to one API, for five minutes. */
  async traceToken(service: string, api: string): Promise<string> {
    const { body } = await this.request<{ token?: string }>(
      'POST',
      `${gatewayId(service)}/gateways/managed/listDebugCredentials`,
      APIM_API,
      { credentialsExpireAfter: 'PT5M', apiId: `${service}/apis/${api}`, purposes: ['tracing'] },
    );
    return body.token ?? '';
  }

  /** What it recorded about one of those calls. The record appears a moment after the answer. */
  async trace(service: string, traceId: string): Promise<ApimTrace> {
    const path = `${gatewayId(service)}/gateways/managed/listTrace`;
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.request<ApimTrace>('POST', path, APIM_API, { traceId })).body;
      } catch (error) {
        if (!(error instanceof Problem && error.status === 404) || attempt === 4) throw error;
        await pause(500);
      }
    }
  }

  /** Creates or fully replaces a resource, guarding against overwriting a change made since it was read. */
  async replace(id: string, api: string, body: unknown): Promise<void> {
    let etag = '';
    try {
      const current = await this.request<ArmResource>('GET', id, api);
      etag = current.etag || current.body.etag || '*';
    } catch (error) {
      if (!(error instanceof Problem && error.status === 404)) throw error;
    }
    const result = await this.request('PUT', id, api, body, etag ? { 'if-match': etag } : {});
    await this.settle(result.status === 200 ? '' : result.operation);
  }

  async remove(id: string, api: string): Promise<void> {
    try {
      const { operation, status } = await this.request('DELETE', id, api, undefined, { 'if-match': '*' });
      await this.settle(status === 202 ? operation : '');
    } catch (error) {
      if (!(error instanceof Problem && error.status === 404)) throw error;
    }
  }

  /** Makes the holders of one role on one resource exactly this set, so removing a group takes its access away. */
  async setRoleHolders(
    scope: string,
    roleId: string,
    principals: { id: string; type: 'User' | 'Group' }[],
  ): Promise<{ added: number; removed: number }> {
    const api = '2022-04-01';
    const subscription = scope.split('/').slice(0, 3).join('/');
    const definition = `${subscription}/providers/Microsoft.Authorization/roleDefinitions/${roleId}`;
    const existing = await this.all<{
      id: string;
      properties: { principalId: string; roleDefinitionId: string; scope: string };
    }>(`${scope}/providers/Microsoft.Authorization/roleAssignments?$filter=atScope()`, api);
    const here = existing.filter(
      (a) =>
        a.properties.scope.toLowerCase() === scope.toLowerCase() &&
        a.properties.roleDefinitionId.toLowerCase().endsWith(roleId.toLowerCase()),
    );
    const wanted = new Set(principals.map((p) => p.id));
    let added = 0;
    for (const p of principals) {
      if (here.some((a) => a.properties.principalId === p.id)) continue;
      const name = stableGuid(`${scope.toLowerCase()}|${p.id}|${roleId}`);
      await this.request('PUT', `${scope}/providers/Microsoft.Authorization/roleAssignments/${name}`, api, {
        properties: { roleDefinitionId: definition, principalId: p.id, principalType: p.type },
      });
      added++;
    }
    const extra = here.filter((a) => !wanted.has(a.properties.principalId));
    for (const a of extra) await this.request('DELETE', a.id, api);
    return { added, removed: extra.length };
  }

  /** Looks for the role that Agent 365 holds once an administrator connects Tools Gateway. */
  async toolsGatewayConnected(id: string): Promise<boolean> {
    const api = '2022-04-01';
    const definitions = await this.all<{ id: string; name: string; properties: { roleName: string } }>(
      `${id}/providers/Microsoft.Authorization/roleDefinitions?$filter=type eq 'BuiltInRole'`,
      api,
    );
    const role = definitions.find((d) => /^A365 .*Gateway Policy Operator$/i.test(d.properties.roleName));
    if (!role) return false;
    const assignments = await this.all<{ properties: { roleDefinitionId: string } }>(
      `${id}/providers/Microsoft.Authorization/roleAssignments?$filter=atScope()`,
      api,
    );
    return assignments.some((a) => a.properties.roleDefinitionId.endsWith(role.name));
  }
}

type Subscription = { subscriptionId: string; displayName: string };

const backendSubnet = (g: ArmResource): string =>
  (g.properties as { backend?: { subnet?: { id?: string } } } | undefined)?.backend?.subnet?.id ?? '';

const aiGateway = (g: ArmResource, s: Subscription): GatewaySummary => {
  const p = (g.properties ?? {}) as { frontend?: { defaultHostname?: string } };
  return {
    ...common(g, s),
    kind: 'ai-gateway',
    tier: g.sku?.name ? `AI Gateway ${g.sku.name}` : 'AI Gateway',
    hostname: p.frontend?.defaultHostname ?? '',
    governable: true,
    subnet: backendSubnet(g).split('/').pop() ?? '',
  };
};

const apimService = (g: ArmResource, s: Subscription): GatewaySummary => {
  const p = (g.properties ?? {}) as {
    gatewayUrl?: string;
    virtualNetworkConfiguration?: { subnetResourceId?: string };
  };
  const tier = g.sku?.name ?? '';
  return {
    ...common(g, s),
    kind: 'api-management',
    tier,
    hostname: p.gatewayUrl && URL.canParse(p.gatewayUrl) ? new URL(p.gatewayUrl).hostname : '',
    governable: /v2$/i.test(tier),
    subnet: p.virtualNetworkConfiguration?.subnetResourceId?.split('/').pop() ?? '',
  };
};

const common = (g: ArmResource, s: Subscription) => ({
  id: g.id,
  name: g.name,
  region: g.location ?? '',
  resourceGroup: g.id.split('/')[4] ?? '',
  subscriptionId: s.subscriptionId,
  subscription: s.displayName,
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** The same input always gives the same GUID, so repeating a role assignment doesn't create a second one. */
export function stableGuid(value: string): string {
  const h = createHash('sha256').update(value).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
