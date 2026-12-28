import type { AzureGateway, ConnectionInput } from './model.ts';

/*
 * The ways to a system, and what follows from each. Setup uses this before anything is installed, so nothing in here may
 * need a package. The same goes for whatever else build.ts imports.
 */

/**
 * By who stands in between: nobody, a gateway of the customer's, the same one registered in Agent 365, and Microsoft's
 * own gateway. Every list keeps this order.
 */
export const PATHS = ['direct', 'gateway', 'registered', 'managed'] as const;
export type PathId = (typeof PATHS)[number];

/** The number that people know a path by. */
export const numberOf = (path: PathId) => PATHS.indexOf(path) + 1;

/** Paths through a gateway that the customer runs. */
export const isOwnGateway = (path: PathId) => path === 'gateway' || path === 'registered';

/** The path through the Agent 365 Tooling Gateway, which Microsoft runs. */
export const isManaged = (path: PathId) => path === 'managed';

/** What decides who stands between Copilot and a system. */
export type Way = Pick<ConnectionInput, 'path' | 'gateway'>;

/** The Azure gateway of a connection. Null for a gateway of another vendor, and where there is none. */
export const azureGateway = ({ gateway }: Pick<ConnectionInput, 'gateway'>): AzureGateway | null =>
  gateway && gateway.kind !== 'other' ? gateway : null;

/** Whether the Studio itself publishes the connection, on an Azure gateway. Then only its approved tools exist. */
export const isPublished = ({ path, gateway }: Way): boolean => isOwnGateway(path) && gateway?.kind !== 'other';

/** Whether the system has no public address. */
export const isInside = ({ path, system }: Pick<ConnectionInput, 'path' | 'system'>): boolean =>
  isOwnGateway(path) && system.reachable === 'private';

/** Where Microsoft runs the Agent 365 Tooling Gateway. */
export const AGENT365_HOST = 'agent365.svc.cloud.microsoft';

/** Whether an address belongs to a server that is registered in Agent 365. */
export const isAgent365 = (url: string): boolean => URL.canParse(url) && new URL(url).hostname === AGENT365_HOST;

/** What Agent 365 calls a system that is registered there. Purview's records name it like that. */
export const nameInAgent365 = (url: string): string =>
  isAgent365(url) ? (/\/servers\/([^/]+)/.exec(new URL(url).pathname)?.[1] ?? '') : '';

/** Whether an administrator approved the system in Agent 365. Otherwise WIQD made the connection, without asking anyone. */
export const isRegistered = ({ path, system }: Pick<ConnectionInput, 'path' | 'system'>): boolean =>
  isManaged(path) && isAgent365(system.url);
