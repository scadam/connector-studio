import { toTool } from './fingerprint.ts';
import type { Access, ConnectionInput, Piece, Tool } from './model.ts';
import { AGENT365_HOST, nameInAgent365 } from './paths.ts';
import { callable, classify, type RawTool } from './tools.ts';
import { inWords, shorten } from './words.ts';

/*
 * Servers that are built in Agent 365 out of connectors, Microsoft Graph, Dataverse and REST APIs, without code. What
 * isn't in Microsoft's reference was measured on December 29, 2026:
 * - Every server gets an app of its own in Microsoft Entra. Until an administrator agrees to what that app may use, the
 *   server lists no tools.
 * - A tool's name counts for the whole environment, not only for its server, and has 30 characters at most.
 * - Labels that say whether a tool only reads are passed on to Copilot.
 * - After a server was deleted, a new one with the same name doesn't work for a while. Agent 365 still expects the app of
 *   the old one.
 */

/** Microsoft's app for its ready-made servers. */
export const READY_SERVERS_APP = '76a56a67-8006-4237-855e-b28669db3071';
/** What the Studio needs so that it may build servers as the person. */
export const BUILD_PERMISSION = 'McpServers.Management.All';
/** The server with which Microsoft lets people build others. Every environment has one. */
export const makerUrl = (environment: string) =>
  `https://${AGENT365_HOST}/mcp/environments/${environment}/servers/MCPManagement`;

/** What the Studio calls a server that it builds. Power Platform wants a prefix, and the end is new every time. */
export function builtName(slug: string, at = Date.now()): string {
  const words = slug
    .replace(/[^a-z0-9]+/gi, '_')
    .slice(0, 40)
    .replace(/_+$/, '');
  return `new_studio_${words}_${Math.floor(at / 1000)
    .toString(36)
    .slice(-5)}`;
}
export const builtUrl = (environment: string, name: string) =>
  `https://${AGENT365_HOST}/mcp/environments/${environment}/servers/${name}`;

/** What the name of a system starts with when the Studio registers it. A number follows, so it stays short. */
export const registeredName = (id: string) => `ext_${id.replace(/[^a-z0-9]+/gi, '_').slice(0, 11)}`;
/** Where Agent 365 answers for a registered system. The tenant is part of it, so that a program knows where to sign in. */
export const registeredUrl = (name: string, tenantId: string) =>
  `https://${AGENT365_HOST}/agents/servers/${name}/tenants/${tenantId}`;

/** What stands for the name of a server until somebody has it built. */
export const UNNAMED = 'new_studio_draft';
/** Whether the Studio itself gave a server its name. It only ever changes or deletes those. */
export const isOwnServer = (url: string) =>
  nameInAgent365(url).startsWith('new_studio_') && nameInAgent365(url) !== UNNAMED;

/** Where Microsoft runs the ready-made server of a connector. */
export const readyUrl = (server: string) => `https://${AGENT365_HOST}/agents/servers/${server}`;
/** The permission that stands for one of these servers: "Salesforce" for "mcp_SalesforceServer". */
export const readyPermission = (url: string) =>
  nameInAgent365(url)
    .replace(/^mcp_/i, '')
    .replace(/Server$/, '');

/** One thing that a connector or an API can do, to choose from. */
export interface Action {
  /** What Microsoft calls it. */
  id: string;
  title: string;
  description: string;
  access: Access;
}

/** What a server is made of. When that changes, somebody has to build it again. */
export const recipeText = (c: Pick<ConnectionInput, 'system' | 'tools'>): string =>
  JSON.stringify([c.system.builtFrom, callable(c.tools).map((t) => [t.name, t.operation?.path ?? '', t.access])]);

/** Splits "weather/CurrentWeather" into the piece that a tool comes from, and what it does there. */
export function pieceOf(
  { builtFrom }: Pick<ConnectionInput['system'], 'builtFrom'>,
  { operation }: Pick<Tool, 'operation'>,
): { piece: Piece; action: string } | null {
  const at = operation?.path.indexOf('/') ?? -1;
  const piece = at > 0 ? builtFrom.find((p) => p.id === operation!.path.slice(0, at)) : undefined;
  return piece ? { piece, action: operation!.path.slice(at + 1) } : null;
}

const snake = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

/** A name that no other server in the environment has: what the server is for, then what the tool does. */
export function builtToolName(server: string, action: string, taken: ReadonlySet<string> = new Set()): string {
  const [first = 'studio'] = snake(server).split('_').filter(Boolean);
  // Names such as "graph.mail.createDraftMessage" say what they do at the end.
  const does = snake(action.split('.').at(-1) ?? action);
  const base = `${first.slice(0, 10)}_${does}`.slice(0, 30).replace(/_+$/, '');
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 27)}_${n}`;
  return name;
}

/** How a tool is labeled, so that Copilot knows when to ask first. */
export const hintsFor = (access: Access): NonNullable<RawTool['annotations']> =>
  access === 'read' ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: access === 'destructive' };

/** An action as a tool of a server that isn't built yet. Its inputs are known once it is. */
export const plannedTool = (
  piece: Pick<Piece, 'id' | 'name'>,
  action: Action,
  name: string,
  description = action.description,
): Tool => ({
  ...toTool(
    {
      name,
      title: action.title,
      description: shorten(description || `${action.title}. From ${piece.name}.`, 1000),
      annotations: hintsFor(action.access),
    },
    { method: action.access === 'read' ? 'GET' : 'POST', path: `${piece.id}/${action.id}` },
  ),
  enabled: true,
});

/** What a connector's operation does, from the little that Power Platform says about it. */
export function actionFrom({
  id,
  name = id,
  description = '',
  method = '',
}: {
  id: string;
  name?: string;
  description?: string | null;
  method?: string;
}): Action {
  const { access } = classify({ name });
  const verb = method.toUpperCase();
  return {
    id,
    title: inWords(name),
    description: (description ?? '').replace(/\s+/g, ' ').trim(),
    access: verb === 'GET' ? 'read' : verb === 'DELETE' ? 'destructive' : access,
  };
}

/**
 * The tools of a server, once it can list them. What was chosen for it stays switched on. Power Platform adds helpers
 * for some connectors, such as one that lists the tables. They only read, so they stay on as well.
 */
export function openedTools(planned: Tool[], listed: Tool[]): Tool[] {
  const known = new Map(planned.map((t) => [t.name, t]));
  return listed.map((t) => {
    const was = known.get(t.name);
    if (!was) return { ...t, enabled: t.access === 'read' };
    return {
      ...t,
      title: was.title || t.title,
      access: was.access,
      accessFrom: was.accessFrom,
      stated: was.stated,
      operation: was.operation,
      enabled: was.enabled,
    };
  });
}
