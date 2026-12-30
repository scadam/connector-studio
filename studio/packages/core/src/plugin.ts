import { stringify } from 'yaml';
import { endpointOf } from './flow.ts';
import { AI_GATEWAY_SCOPE, NotReadyError } from './gateway.ts';
import {
  azureGateway,
  type Connection,
  isInAgent365,
  isMade,
  isPublished,
  methodOf,
  nameInAgent365,
  type Plugin,
  type PluginInput,
  type Skill,
  slugify,
} from './model.ts';
import { hash } from './fingerprint.ts';
import { calledName } from './skill.ts';
import { callable, publishedName } from './tools.ts';

/** Tenant-wide values that setup creates and every plugin shares. */
export interface SignInSettings {
  tenantId: string;
  /** App registration that Copilot signs people in with. */
  copilotClientId: string;
  /** Full scope of the API Management tools app, when setup created one. */
  apimScope: string;
}

export type ConnectorAuth =
  | { type: 'none' }
  | { type: 'dcr' }
  | { type: 'vault'; reference: string }
  | {
      type: 'oauth';
      clientId: string;
      authorizationUrl: string;
      tokenUrl: string;
      scopes: string[];
      /** True when the client is the tenant's own Copilot app, so the runner can add a credential to it. */
      ownClient: boolean;
      reference: string;
      hash: string;
    };

export interface Connector {
  id: string;
  /** A REST API that WIQD connected is a connector of its own kind. Everything else is an MCP server. */
  kind: 'remote-mcp' | 'openapi';
  name: string;
  description: string;
  url: string;
  auth: ConnectorAuth;
}

/** An approved tool, as a package lists it. */
export interface ListedTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean };
}

export interface PluginBundle {
  pluginId: string;
  slug: string;
  name: string;
  summary: string;
  description: string;
  version: string;
  publisher: PluginInput['publisher'];
  skills: { name: string; markdown: string }[];
  /** The key is the short name that AI models see in front of each of its tools. */
  connectors: (Connector & { key: string; tools: ListedTool[] })[];
  share: { scope: 'users' | 'tenant'; emails: string[] };
  /** Identifiers from the last deployment, so an update changes the same plugin. */
  known: { appId: string; titleId: string };
}

const entraUrl = (tenantId: string, leaf: string) =>
  `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/${leaf}`;

const RENEW_DAYS = 30;

/** True once a stored sign-in is close enough to its end that the next deployment should replace it. */
export function endsSoon(c: Pick<Connection, 'reference'>, now = Date.now()): boolean {
  const until = c.reference?.until;
  return until ? Date.parse(until) - now < RENEW_DAYS * 86_400_000 : false;
}

/** How Copilot reaches a connection: the address it calls and how people sign in to it. */
export function connectorFor(c: Connection, settings: SignInSettings): Connector {
  const url = endpointOf(c);
  if (!url) throw new NotReadyError(`Publish ${c.displayName} first, so it has an address.`);
  const base = {
    id: c.id,
    kind: isMade(c) && c.system.kind === 'openapi' ? ('openapi' as const) : ('remote-mcp' as const),
    name: c.displayName,
    description: c.description || c.displayName,
    url,
  };

  const oauth = (
    clientId: string,
    authorizationUrl: string,
    tokenUrl: string,
    scopes: string[],
    ownClient: boolean,
  ) => {
    const key = hash({ url, clientId, authorizationUrl, tokenUrl, scopes });
    const reference = c.reference?.hash === key && !endsSoon(c) ? c.reference.id : '';
    return {
      ...base,
      auth: { type: 'oauth' as const, clientId, authorizationUrl, tokenUrl, scopes, ownClient, reference, hash: key },
    };
  };
  const work = (scope: string) =>
    oauth(
      settings.copilotClientId,
      entraUrl(settings.tenantId, 'authorize'),
      entraUrl(settings.tenantId, 'token'),
      [scope, 'offline_access'],
      true,
    );

  if (isMade(c)) {
    if (!c.reference) throw new NotReadyError(`Create ${c.displayName} with WIQD first.`);
    return { ...base, auth: { type: 'vault', reference: c.reference.id } };
  }
  const connector = c.system.builtFrom[0]?.ref;
  // People connect to one of Microsoft's own connectors in Copilot, which keeps that connection for them.
  if (isInAgent365(c) && methodOf(c) === 'ready' && connector) {
    return { ...base, auth: { type: 'vault', reference: connector } };
  }
  if (isPublished(c)) {
    if (c.gateway?.kind === 'api-management') {
      if (!settings.apimScope) throw new NotReadyError('Setup has not prepared sign-in for API Management.');
      return work(settings.apimScope);
    }
    return work(AI_GATEWAY_SCOPE);
  }
  switch (c.signIn.kind) {
    case 'none':
      return { ...base, auth: { type: 'none' } };
    case 'oauth-dynamic':
      return { ...base, auth: { type: 'dcr' } };
    case 'entra':
      if (!c.signIn.scopes[0]) throw new NotReadyError(`Enter the permission that ${c.displayName} expects.`);
      return work(c.signIn.scopes[0]);
    case 'oauth':
      return oauth(c.signIn.clientId, c.signIn.authorizationEndpoint, c.signIn.tokenEndpoint, c.signIn.scopes, false);
    default:
      throw new NotReadyError(`Copilot can't sign in to ${c.displayName} directly.`);
  }
}

/**
 * The approved tools of a connection, for the package. Cowork asks the server instead, but Microsoft doesn't promise that
 * every other part of Copilot does.
 */
export const listedTools = (c: Connection): ListedTool[] =>
  callable(c.tools).map((t) => ({
    name: calledName(c, t.name),
    ...(t.title ? { title: t.title } : {}),
    description: t.description || t.title || t.name,
    inputSchema: t.inputSchema,
    annotations: { readOnlyHint: t.access === 'read', destructiveHint: t.access === 'destructive' },
  }));

/**
 * Short names for a plugin's connections. AI models see each tool as mcp__<connection>__<tool>, and some accept no more
 * than 64 characters, so a long name is cut until its longest tool fits.
 */
export function connectorKeys(connections: Connection[]): string[] {
  const keys: string[] = [];
  for (const c of connections) {
    const longest = Math.max(0, ...callable(c.tools).map((t) => calledName(c, t.name).length));
    const room = Math.min(40, Math.max(8, 64 - 'mcp____'.length - longest));
    let key = slugify(c.displayName, room);
    for (let n = 2; keys.includes(key); n++) key = `${slugify(c.displayName, room - 3)}-${n}`;
    keys.push(key);
  }
  return keys;
}

/** What Purview's records may call a connection: Copilot's own names for it, and the ones that the gateways use. */
export const recordedAs = (c: Connection): string[] =>
  [...connectorKeys([c]), c.displayName, azureGateway(c)?.server ?? '', nameInAgent365(c.system.url)].filter(Boolean);

/** A recorded tool, as the system itself calls it. */
export function recordedTool(c: Connection, tool: string): string {
  const prefix = isPublished(c) && c.gateway?.kind === 'ai-gateway' ? publishedName(c.gateway.namespace, '') : '';
  return tool.startsWith(prefix) ? tool.slice(prefix.length) : tool;
}

export function renderSkill(skill: Skill): string {
  const header = stringify({ name: skill.name, description: skill.description }, { lineWidth: 0 });
  return `---\n${header}---\n\n${skill.body.trim()}\n`;
}

/** Reads a SKILL.md file. Returns null when it has no usable name or description. */
export function readSkill(markdown: string, parse: (yaml: string) => unknown, folder = ''): Skill | null {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(markdown);
  if (!match) return null;
  let header: unknown;
  try {
    header = parse(match[1] ?? '');
  } catch {
    return null;
  }
  const { name, description } = (header ?? {}) as { name?: unknown; description?: unknown };
  const body = (match[2] ?? '').trim();
  const id = (typeof name === 'string' && name ? name : folder)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!id || typeof description !== 'string' || !description.trim() || !body) return null;
  return { name: id, description: description.replace(/\s+/g, ' ').trim().slice(0, 1024), body: body.slice(0, 60000) };
}

export function buildBundle(
  plugin: Plugin,
  connections: Connection[],
  settings: SignInSettings,
  emails: string[],
): PluginBundle {
  const keys = connectorKeys(connections);
  return {
    pluginId: plugin.id,
    slug: plugin.slug,
    name: plugin.name,
    summary: plugin.summary,
    description: plugin.description || plugin.summary,
    version: plugin.version,
    publisher: plugin.publisher,
    skills: plugin.skills.map((s) => ({ name: s.name, markdown: renderSkill(s) })),
    connectors: connections.map((c, i) => ({ ...connectorFor(c, settings), key: keys[i]!, tools: listedTools(c) })),
    share: { scope: plugin.audience.kind === 'everyone' ? 'tenant' : 'users', emails },
    known: { appId: plugin.appId, titleId: plugin.titleId },
  };
}

/**
 * The same plugin in the open Agent Plugins layout that other AI tools read. Sign-in details are left out on purpose:
 * each tool registers its own.
 */
export function openPluginFiles(
  plugin: PluginInput & { slug: string },
  connections: Connection[],
): Record<string, string> {
  const files: Record<string, string> = {
    'plugin.json': `${JSON.stringify(
      {
        name: plugin.slug,
        version: plugin.version,
        description: plugin.summary,
        author: { name: plugin.publisher.name, url: plugin.publisher.website },
        homepage: plugin.publisher.website,
      },
      null,
      2,
    )}\n`,
  };
  for (const skill of plugin.skills) files[`skills/${skill.name}/SKILL.md`] = renderSkill(skill);
  const keys = connectorKeys(connections);
  const servers = connections
    .map((c, i) => [keys[i]!, endpointOf(c)] as const)
    .filter(([, url]) => url)
    .map(([key, url]) => [key, { type: 'http', url }]);
  if (servers.length) files['mcp.json'] = `${JSON.stringify({ mcpServers: Object.fromEntries(servers) }, null, 2)}\n`;
  return files;
}
