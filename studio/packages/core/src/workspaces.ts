import { exampleAt, exampleName, exampleOf } from './examples.ts';
import type { Connection, PathId, Plugin, Rules, Workspace } from './model.ts';
import { azureGateway, isInside, isManaged, isOwnGateway } from './paths.ts';
import { type Part, partKey } from './recipes.ts';

/*
 * A workspace is a selection, not a copy. Gateways, networks and demo systems are there once, for everybody. Whatever a
 * workspace needs is looked for first, and only made when it's missing.
 */

/** What setup created once, and what every workspace shares. */
export interface Shared {
  /** Whether there is an Azure AI Gateway, and whether Agent 365 knows it. Null when nobody can tell. */
  gateway: { registered: boolean | null } | null;
  /** Whether there is an API Management instance as well. */
  apim: boolean;
  /** Whether the demo systems run on the internet, and on the private network. */
  internet: boolean;
  network: boolean;
  /** Whether that network is joined to Cowork's own environment. */
  joined: boolean;
  /** Whether WIQD may create connections that go through Microsoft's gateway. */
  managed: boolean;
  /** Whether the rules allow previews. */
  previews: boolean;
}

/** Whether two things are in the same resource group. Setup puts everything that it makes into one. */
export const sameGroup = (a: string, b: string): boolean => {
  const group = (id: string) => /^(\/subscriptions\/[^/]+\/resourceGroups\/[^/]+)\//i.exec(id)?.[1]?.toLowerCase();
  return group(a) !== undefined && group(a) === group(b);
};

/** What there is for everybody, from what the Studio knows about itself and about Azure. */
export function sharedOf(
  settings: {
    defaultGatewayId: string;
    extended: boolean;
    managed: boolean;
    demos: { public: boolean; private: boolean };
  },
  gateways: { id: string; kind: string; hostname: string; governable: boolean; registered?: boolean | null }[],
  rules: Pick<Rules, 'releasedOnly'>,
): Shared {
  const usable = gateways.filter((g) => g.hostname);
  const ai = usable.filter((g) => g.kind === 'ai-gateway');
  const own = ai.find((g) => g.id === settings.defaultGatewayId) ?? ai[0];
  return {
    gateway: own ? { registered: own.registered ?? null } : null,
    apim: usable.some((g) => g.kind === 'api-management' && sameGroup(g.id, settings.defaultGatewayId)),
    internet: settings.demos.public,
    network: settings.demos.private,
    joined: settings.extended,
    managed: settings.managed,
    previews: !rules.releasedOnly,
  };
}

/** Which demo system, or which of the examples, a connection leads to. Empty for a customer's own system. */
export const systemOf = (c: Pick<Connection, 'demo' | 'system'>): string => c.demo || exampleAt(c.system.url);

/** Whether a part needs the private copy of its system. */
const wantsInside = ({ path, inside }: Part) => path === 'extended' || (isOwnGateway(path) && inside === true);

/** Why a part can't be made here. Empty when it can. */
export function whyNot(part: Part, shared: Shared): string {
  const { path, apim } = part;
  // These two are Microsoft's own, so they are always there, and nowhere else.
  const open = Boolean(exampleOf(part.system)?.url);
  const inside = wantsInside(part);
  if (inside && (open || !shared.network))
    return 'It needs the private copies of the demo systems. Setup can add them.';
  if (!inside && !open && !shared.internet) return 'It needs the demo systems. Setup can add them.';
  if (path === 'extended' && !shared.joined)
    return "It needs your network joined to Cowork's environment. Setup can do that.";
  if (path === 'managed' && !shared.managed) return "It needs Microsoft's gateway. Setup can switch that on.";
  if (isOwnGateway(path)) {
    if (apim && inside) return "The setup's API Management instance can't reach a private network.";
    if (apim && !shared.apim) return 'It needs API Management. Setup can add it.';
    if (!apim && !shared.gateway) return 'It needs an Azure AI Gateway. Setup can add one.';
  }
  if (!shared.previews && (isManaged(path) || inside)) return 'Your rules allow no previews.';
  return '';
}

const sameWay = (part: Part, c: Connection): boolean =>
  (isOwnGateway(part.path) ? isOwnGateway(c.path) && c.gateway?.kind !== 'other' : c.path === part.path) &&
  isInside(c) === wantsInside(part) &&
  (azureGateway(c)?.kind === 'api-management') === (part.apim === true);

/** The connection that already does what a part needs. One that is live comes first, then one on the same path. */
export function haveOf(part: Part, connections: Connection[]): Connection | null {
  const all = connections.filter((c) => c.state !== 'retired' && systemOf(c) === part.system);
  const same = all.filter((c) => sameWay(part, c));
  const others = part.exact ? [] : all;
  const live = (list: Connection[]) => list.find((c) => c.state === 'live');
  return live(same) ?? live(others) ?? same[0] ?? others[0] ?? null;
}

/** One system of a workspace: the connection that is there already, or the way to a new one. */
export interface PlanPart extends Part {
  key: string;
  /** What people call the system. */
  name: string;
  have: Connection | null;
  /** Why it can't be made. Empty when it can, or when it is there. */
  why: string;
}

/** Other ways to a system, for when the one that a demo prefers isn't possible here. */
const INSTEAD: Pick<Part, 'path' | 'inside'>[] = [
  { path: 'registered', inside: false },
  { path: 'direct', inside: false },
  { path: 'managed', inside: false },
];

/** What a demo needs, next to what is there. `names` has what each demo system is called. */
export function planOf(
  parts: Part[],
  { connections, shared, names }: { connections: Connection[]; shared: Shared; names: ReadonlyMap<string, string> },
): PlanPart[] {
  return parts.map((part) => {
    const named = { key: partKey(part), name: exampleOf(part.system)?.name ?? names.get(part.system) ?? part.system };
    const have = haveOf(part, connections);
    if (have) return { ...part, ...named, have, why: '' };
    const why = whyNot(part, shared);
    // The system matters more than the way to it, so another way will do.
    const other = why && !part.exact ? INSTEAD.map((w) => ({ ...part, ...w })).find((p) => !whyNot(p, shared)) : null;
    return { ...(other ?? part), ...named, have: null, why: other ? '' : why };
  });
}

/** What a part is called when nobody has connected it: "Contoso HR and CRM (private)". */
export function partName(part: Part, name: string): string {
  const example = exampleOf(part.system);
  return example ? exampleName(example, part) : name;
}

/** Every way to a demo system that is possible here, for a person to choose from. */
export function waysTo(system: string, shared: Shared): Part[] {
  const all: Part[] = [
    { system, path: 'direct' },
    { system, path: 'gateway', apim: true },
    { system, path: 'registered' },
    { system, path: 'registered', inside: true },
    { system, path: 'managed' },
    { system, path: 'extended' },
  ];
  return all.filter((p) => !whyNot(p, shared));
}

/** The path that a part ends up on. Whether Agent 365 knows the customer's gateway makes the difference. */
export const pathOf = ({ path }: Pick<Part, 'path'>, shared: Shared): PathId =>
  isOwnGateway(path) && shared.gateway?.registered === false ? 'gateway' : path;

/**
 * What can go together with a workspace: only what was made for it, and only what nothing else uses. So nobody loses a
 * system that another demo, or somebody's own plugin, still needs.
 */
export function leftoversOf(
  w: Workspace,
  all: { workspaces: Workspace[]; connections: Connection[]; plugins: Plugin[] },
): { connections: Connection[]; plugins: Plugin[] } {
  const elsewhere = new Set(
    all.workspaces.filter((x) => x.id !== w.id).flatMap((x) => [...x.connections, ...x.plugins]),
  );
  const goes = (item: { id: string }) => w.made.includes(item.id) && !elsewhere.has(item.id);
  const plugins = all.plugins.filter(goes);
  const kept = new Set(all.plugins.filter((p) => !plugins.includes(p)).flatMap((p) => p.connections));
  return { plugins, connections: all.connections.filter((c) => goes(c) && !kept.has(c.id)) };
}

/** The workspaces that show a connection or a plugin. */
export const workspacesOf = (id: string, workspaces: Workspace[]): Workspace[] =>
  workspaces.filter((w) => w.connections.includes(id) || w.plugins.includes(id));
