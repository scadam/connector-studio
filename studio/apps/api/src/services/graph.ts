import { Problem } from '../problem.ts';

const GRAPH = 'https://graph.microsoft.com';
export const GRAPH_SCOPE = `${GRAPH}/.default`;

export interface DirectoryItem {
  id: string;
  name: string;
  detail: string;
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export interface AuditRecord {
  id: string;
  at: string;
  person: string;
  operation: string;
  app: string;
  plugins: string[];
  resources: { name: string; label: string }[];
  agent: string;
  /** Tools that Copilot used for an answer, or the one that a gateway ran, each with the name of its server. */
  tools: { server: string; tool: string }[];
  /** Tools that Cowork wanted permission for, and what the person said. */
  asked: { server: string; tool: string; answer: 'open' | 'once' | 'always' }[];
  /** Why a call failed. Empty when it didn't. */
  error: string;
  /** Copilot's own number of the conversation, and whether somebody tried to trick it there. */
  conversation: string;
  tricked: boolean;
  /** Everything Purview kept about the event, as names and values. */
  fields: { name: string; value: string }[];
}

/** One page of a finished search. Records come in no particular order, so only all pages together are complete. */
export interface AuditPage {
  state: 'running' | 'done' | 'failed';
  records: AuditRecord[];
  /** What to ask for next. Empty after the last page. */
  next: string;
}

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const MOST_PEOPLE = 200;

export class Graph {
  private readonly token: string;
  constructor(token: string) {
    this.token = token;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const url = path.startsWith('https://') ? path : `${GRAPH}${path}`;
    if (!url.startsWith(`${GRAPH}/`)) throw new Problem(502, 'graph', 'Microsoft Graph sent an unexpected address.');
    const response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const parsed = (await response.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
    if (!response.ok) {
      const denied = response.status === 401 || response.status === 403;
      throw new Problem(
        denied ? 403 : response.status === 429 ? 429 : 502,
        denied ? 'graph_access' : 'graph',
        denied
          ? 'Your account or the Studio is missing a permission for this in Microsoft 365.'
          : `Microsoft 365 didn't accept this. ${parsed.error?.message ?? `HTTP ${response.status}`}`,
        { graphCode: parsed.error?.code ?? '' },
      );
    }
    return parsed;
  }

  async groups(query: string): Promise<DirectoryItem[]> {
    const term = query.replace(/["\\]/g, '').slice(0, 60);
    const search = term ? `&$search="displayName:${encodeURIComponent(term)}"` : '&$orderby=displayName';
    const { value } = await this.request<{ value: Json[] }>(
      'GET',
      `/v1.0/groups?$select=id,displayName,description,securityEnabled&$top=20&$count=true${search}`,
      undefined,
      { consistencyLevel: 'eventual' },
    );
    return list(value)
      .filter((g) => g.securityEnabled === true)
      .map((g) => ({ id: text(g.id), name: text(g.displayName), detail: text(g.description) }));
  }

  async people(query: string): Promise<(DirectoryItem & { upn: string })[]> {
    const term = query.replace(/["\\]/g, '').slice(0, 60);
    if (!term) return [];
    const { value } = await this.request<{ value: Json[] }>(
      'GET',
      `/v1.0/users?$select=id,displayName,userPrincipalName,jobTitle&$top=10&$count=true&$search="displayName:${encodeURIComponent(term)}" OR "userPrincipalName:${encodeURIComponent(term)}"`,
      undefined,
      { consistencyLevel: 'eventual' },
    );
    return list(value).map((u) => ({
      id: text(u.id),
      name: text(u.displayName),
      detail: text(u.jobTitle),
      upn: text(u.userPrincipalName),
    }));
  }

  /** Names of the people behind object IDs. IDs that no longer belong to anyone are left out. */
  async names(ids: string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    for (let i = 0; i < valid.length; i += 15) {
      const some = valid.slice(i, i + 15).map((id) => `'${id}'`);
      const { value } = await this.request<{ value: Json[] }>(
        'GET',
        `/v1.0/users?$select=id,displayName&$filter=${encodeURIComponent(`id in (${some.join(',')})`)}`,
      );
      for (const u of list(value)) found.set(text(u.id), text(u.displayName));
    }
    return found;
  }

  /** Email addresses of everyone in the chosen groups. WIQD shares with people, not groups, and takes them all at once. */
  async memberEmails(groupIds: string[]): Promise<string[]> {
    const emails = new Set<string>();
    for (const id of groupIds) {
      let next = `/v1.0/groups/${id}/transitiveMembers/microsoft.graph.user?$select=userPrincipalName&$top=100`;
      while (next) {
        const page = await this.request<{ value: Json[]; '@odata.nextLink'?: string }>('GET', next);
        for (const u of list(page.value)) if (text(u.userPrincipalName)) emails.add(text(u.userPrincipalName));
        if (emails.size > MOST_PEOPLE) {
          throw new Problem(
            400,
            'audience',
            `WIQD shares a plugin with people one by one, up to ${MOST_PEOPLE}. These groups have more, so choose smaller groups or everyone.`,
          );
        }
        next = page['@odata.nextLink'] ?? '';
      }
    }
    if (!emails.size) throw new Problem(400, 'audience', 'These groups have no people in them yet.');
    return [...emails];
  }

  async labels(): Promise<Label[]> {
    const { value } = await this.request<{ value: Json[] }>(
      'GET',
      '/beta/me/security/informationProtection/sensitivityLabels',
    );
    const flat: Label[] = [];
    const add = (items: Json[], parent = '') => {
      for (const l of items) {
        if (l.isActive === false) continue;
        const name = parent ? `${parent} / ${text(l.name)}` : text(l.name);
        flat.push({ id: text(l.id), name, color: text(l.color) });
        add(list(l.sublabels), name);
      }
    };
    add(list(value));
    return flat;
  }

  /** Plugins and MCP servers registered in the tenant, as the admin center lists them. */
  async packages(): Promise<
    { id: string; title: string; description: string; publisher: string; type: string; status: string }[]
  > {
    const items: Json[] = [];
    let next = '/v1.0/copilot/admin/catalog/packages?$top=100';
    for (let page = 0; next && page < 10; page++) {
      const body = await this.request<{ value: Json[]; '@odata.nextLink'?: string }>('GET', next);
      items.push(...list(body.value));
      next = body['@odata.nextLink'] ?? '';
    }
    return items.map((p) => ({
      id: text(p.id),
      title: text(p.displayName),
      description: text(p.shortDescription) || text(p.longDescription),
      publisher: text(p.publisher),
      type: Array.isArray(p.elementTypes) ? (p.elementTypes as string[]).join(', ') : text(p.type),
      status: p.isBlocked === true ? 'blocked' : text(p.availableTo) || 'available',
    }));
  }

  /** Asks Defender's search a question, in its own language. */
  async hunt(query: string, days = 7): Promise<Json[]> {
    const { results } = await this.request<{ results: Json[] }>('POST', '/v1.0/security/runHuntingQuery', {
      Query: query,
      Timespan: `P${days}D`,
    });
    return list(results);
  }

  /** Whether this person may search the audit log. */
  async mayAudit(): Promise<void> {
    await this.request('GET', '/v1.0/security/auditLog/queries?$top=1');
  }

  /** Starts a search of the Purview audit log. Searches run in the background and can take a few minutes. */
  async startAudit(hours: number, person: string): Promise<string> {
    const end = new Date();
    const { id } = await this.request<{ id: string }>('POST', '/v1.0/security/auditLog/queries', {
      displayName: `Copilot Connector Studio ${end.toISOString().slice(0, 16)}`,
      filterStartDateTime: new Date(end.getTime() - hours * 3_600_000).toISOString(),
      filterEndDateTime: end.toISOString(),
      recordTypeFilters: ['copilotInteraction', 'connectedAIAppInteraction', 'aIExecuteTool'],
      ...(person ? { userPrincipalNameFilters: [person] } : {}),
    });
    return id;
  }

  /** Purview takes seconds for each page and ignores a request to sort, so whoever asks also asks for the next page. */
  async readAudit(id: string, next = ''): Promise<AuditPage> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Problem(400, 'invalid', "That isn't an audit search.");
    const search = `/v1.0/security/auditLog/queries/${id}`;
    if (!next) {
      const { status } = await this.request<{ status: string }>('GET', search);
      if (status === 'failed' || status === 'cancelled') return { state: 'failed', records: [], next: '' };
      if (status !== 'succeeded') return { state: 'running', records: [], next: '' };
    }
    const page = await this.request<{ value: Json[]; '@odata.nextLink'?: string }>(
      'GET',
      `${search}/records?${next || '$top=1000'}`,
    );
    const link = page['@odata.nextLink'];
    return {
      state: 'done',
      records: list(page.value).map(readRecord),
      next: link ? new URL(link).search.slice(1) : '',
    };
  }
}

/** Purview's records differ by app and version, so every field is optional. */
export function readRecord(record: Json): AuditRecord {
  const data = (record.auditData ?? {}) as Json;
  const event = (data.CopilotEventData ?? data.copilotEventData ?? {}) as Json;
  const plugins = list(event.AISystemPlugin);
  // Outside of Cowork, a plugin's name says that it is a connector, and its ID ends with the tool.
  const connectors = plugins.flatMap((p) => {
    const [, server] = CONNECTOR.exec(text(p.Name)) ?? [];
    return server ? [{ server, tool: text(p.Id).split('.').slice(1).join('.') }] : [];
  });
  const used = plugins
    .map((p) => text(p.Name) || text(p.Id))
    .filter((name) => name !== 'BuiltIn' && !CONNECTOR.test(name));
  const ran = text(data.ToolName);
  const touched = list(event.AccessedResources);
  // Cowork notes its questions to the person in the same list as the files that it opened.
  const asked = touched.filter((r) => ANSWER[text(r.Type)]);
  return {
    id: text(record.id),
    at: text(record.createdDateTime),
    person: text(record.userPrincipalName) || text(data.UserId),
    operation: text(record.operation) || text(data.Operation),
    app: text(event.AppHost) || text(record.service),
    plugins: [...new Set([...used.filter((name) => name && !TOOL.test(name)), ...connectors.map((c) => c.server)])],
    resources: touched
      .filter((r) => !asked.includes(r))
      .map((r) => ({
        name: text(r.Name) || text(r.SiteUrl) || text(r.Type) || 'Resource',
        label: text(r.SensitivityLabelId),
      })),
    agent: text(event.AgentName) || text(event.TargetAgentName),
    tools: [
      ...used.flatMap((name) => {
        const [, server, tool] = TOOL.exec(name) ?? [];
        return server && tool ? [{ server, tool }] : [];
      }),
      ...connectors.filter((c) => c.tool),
      ...(ran ? [{ server: text(data.ToolServerName), tool: ran }] : []),
    ],
    asked: asked.map((r) => {
      const [server = '', tool = ''] = text(r.Name).split('/');
      return { server, tool, answer: ANSWER[text(r.Type)]! };
    }),
    error: text(data.ErrorMessage),
    conversation: text(event.ConversationId),
    tricked: list(event.Messages).some((m) => m.JailbreakDetected === true),
    fields: flatten(data),
  };
}

/** How Copilot names a tool of a connection: the connection's own name in the plugin, then the tool. */
const TOOL = /^mcp__(.+?)__(.+)$/;
const CONNECTOR = /^FederatedConnector_(.+)$/;
/** Seen in the records of Cowork. */
const ANSWER: Record<string, AuditRecord['asked'][number]['answer']> = {
  approvalRequested: 'open',
  approvalGrantedOnce: 'once',
  approvalGrantedAlways: 'always',
};

/** Turns nested details, including JSON kept as text, into one list that a person can read. */
function flatten(value: unknown, path = '', found: AuditRecord['fields'] = []): AuditRecord['fields'] {
  if (found.length >= 60 || value === null || value === undefined || value === '') return found;
  if (typeof value === 'string' && /^\s*[[{]/.test(value)) {
    try {
      return flatten(JSON.parse(value), path, found);
    } catch {
      // It only looks like JSON, so it is shown as it is.
    }
  }
  if (typeof value !== 'object') {
    found.push({ name: path, value: String(value).slice(0, 500) });
    return found;
  }
  for (const [key, inner] of Object.entries(value)) {
    if (!key.includes('@odata')) flatten(inner, path ? `${path}.${key}` : key, found);
  }
  return found;
}
