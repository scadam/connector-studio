import type { AzureGateway, Connection, ConnectionInput } from './model.ts';

/*
 * The ways to a system, and what follows from each. Setup uses this before anything is installed, so nothing in here may
 * need a package. The same goes for whatever else build.ts imports.
 */

/**
 * By who stands in between: nobody, a gateway of the customer's, the same one registered in Agent 365, Microsoft with a
 * gateway of its own, and Microsoft inside the customer's network. Every list keeps this order.
 */
export const PATHS = ['direct', 'gateway', 'registered', 'managed', 'extended'] as const;
export type PathId = (typeof PATHS)[number];

/** The number that people know a path by. */
export const numberOf = (path: PathId) => PATHS.indexOf(path) + 1;

/** Paths through a gateway that the customer runs. */
export const isOwnGateway = (path: PathId) => path === 'gateway' || path === 'registered';

/** Paths on which Microsoft itself calls the system. */
export const isManaged = (path: PathId) => path === 'managed' || path === 'extended';

/** What decides who stands between Copilot and a system. */
export type Way = Pick<ConnectionInput, 'path' | 'gateway'>;

/** The Azure gateway of a connection. Null for a gateway of another vendor, and where there is none. */
export const azureGateway = ({ gateway }: Pick<ConnectionInput, 'gateway'>): AzureGateway | null =>
  gateway && gateway.kind !== 'other' ? gateway : null;

/** Gateways of other vendors that setup can run in Azure, so that every option has something to show. */
export const VENDORS = ['kong', 'litellm'] as const;
export type Vendor = (typeof VENDORS)[number];

/** Whose product a gateway is when it isn't Azure's. Empty for Azure, and where there is none. */
export const vendorOf = ({ gateway }: { gateway: { kind: string; product?: string } | null }): string =>
  gateway?.kind === 'other' ? (gateway.product ?? '') : '';

type Tiered = { kind: string; tier?: string };

/** API Management in one of its first tiers. Agent 365 takes in only the later ones, whose names end in "v2". */
export const isClassic = ({ kind, tier = '' }: Tiered): boolean =>
  kind === 'api-management' && tier !== '' && !/v2$/i.test(tier);

/**
 * The tier of API Management that costs nothing at first. It passes requests on without knowing what MCP is. So it can't
 * turn a REST API into tools, and it can't count the calls of each person.
 */
export const isSimple = ({ kind, tier }: Tiered): boolean => kind === 'api-management' && tier === 'Consumption';

/** Whether the Studio itself publishes the connection, on an Azure gateway. Then only its approved tools exist. */
export const isPublished = ({ path, gateway }: Way): boolean => isOwnGateway(path) && gateway?.kind !== 'other';

/**
 * Whether only the approved tools exist: the Studio publishes them, builds a server of nothing else, or has WIQD connect
 * just these operations of a REST API.
 */
export const isExact = (c: Way & Pick<ConnectionInput, 'system'>): boolean =>
  isPublished(c) || isBuilt(c) || (isMade(c) && c.system.kind === 'openapi');

/** Whether the system has no public address. */
export const isInside = ({ path, system }: Pick<ConnectionInput, 'path' | 'system'>): boolean =>
  path === 'extended' || (isOwnGateway(path) && system.reachable === 'private');

/** Where Microsoft runs the Agent 365 Gateway. Its documentation calls it the Agent 365 Tooling Gateway. */
export const AGENT365_HOST = 'agent365.svc.cloud.microsoft';
/** Microsoft's app for the servers that people build or register there, and the one permission that each of them has. */
export const AGENT_TOOLS_APP = 'ea9ffc3e-8a23-4a7d-836d-234d7c7565c1';
export const USE_PERMISSION = 'Tools.ListInvoke.All';

/** Whether an address belongs to a server that Agent 365 knows. */
export const isAgent365 = (url: string): boolean => URL.canParse(url) && new URL(url).hostname === AGENT365_HOST;

/** What Agent 365 calls a server. Purview's records name it like that. */
export const nameInAgent365 = (url: string): string =>
  isAgent365(url) ? (/\/servers\/([^/]+)/.exec(new URL(url).pathname)?.[1] ?? '') : '';

/** The code for a connector that a data policy of Power Platform blocks. No waiting helps against that. */
export const DATA_POLICY = 'BlockedByDataPolicy';

/** Whether Copilot calls the system at an address of the Agent 365 Gateway. */
export const isInAgent365 = ({ path, system }: Pick<ConnectionInput, 'path' | 'system'>): boolean =>
  isManaged(path) && isAgent365(system.url);

/**
 * How a system gets to Microsoft: WIQD connects it, somebody registers it in Agent 365, somebody builds a new server
 * from several sources there, or Microsoft has a ready-made server for it.
 */
export const METHODS = ['connected', 'registered', 'composed', 'ready'] as const;
export type Method = (typeof METHODS)[number];

/** The ways that each of Microsoft's two paths has. A ready-made server never leads into a customer's network. */
export const METHODS_ON: Record<'managed' | 'extended', Method[]> = {
  managed: [...METHODS],
  extended: METHODS.filter((m) => m !== 'ready'),
};

/** Agent 365 puts "ext_" before the name of a registered server, and "mcp_" before the ones of Microsoft. */
export function methodOf({ system }: Pick<ConnectionInput, 'system'>): Method {
  const name = nameInAgent365(system.url);
  if (!name) return 'connected';
  if (/^ext_/i.test(name)) return 'registered';
  return /^mcp_/i.test(name) ? 'ready' : 'composed';
}

/** Whether the Studio builds the server in Agent 365. One that somebody built elsewhere only has an address. */
export const isBuilt = (c: Pick<ConnectionInput, 'path' | 'system'>): boolean =>
  isManaged(c.path) && c.system.builtFrom.length > 0 && methodOf(c) === 'composed';

/** Whether the Studio registers the system in Agent 365. One that somebody registered elsewhere only has an address. */
export const isRegistered = (c: Pick<ConnectionInput, 'path' | 'system'>): boolean =>
  isManaged(c.path) && c.system.builtFrom.length > 0 && methodOf(c) === 'registered';

/**
 * Whether a server in Agent 365 still waits for somebody to build it, to register it, or to let the Studio in. After that,
 * its tools are known.
 */
export const needsOpening = (c: Pick<Connection, 'path' | 'system' | 'lastScan'>): boolean =>
  isInAgent365(c) && c.system.builtFrom.length > 0 && c.lastScan === null;

/**
 * Whether an administrator still has to approve a registered system in the Microsoft 365 admin center. Until then, its
 * tools are known from the system itself. Once the Studio has read them at Agent 365, it was approved.
 */
export const awaitsAdmin = (c: Pick<Connection, 'path' | 'system' | 'lastScan'>): boolean =>
  isRegistered(c) && c.lastScan?.via === 'server';

/** Whether WIQD makes the connection. It asks nobody, and the calls don't pass the Agent 365 Gateway. */
export const isMade = (c: Pick<ConnectionInput, 'path' | 'system'>): boolean => isManaged(c.path) && !isInAgent365(c);
