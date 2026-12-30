import {
  type Action,
  actionFrom,
  builtUrl,
  callable,
  type Connection,
  type Fetch,
  hintsFor,
  makerUrl,
  McpClient,
  nameInAgent365,
  type Piece,
  pieceOf,
  shorten,
} from '@studio/core';
import { Problem } from '../problem.ts';

type Json = Record<string, unknown>;

/** How many characters Microsoft allows for what a server is for. */
const ABOUT = 80;
/** What Microsoft calls the input for a person's connection. The gateway finds that by itself. */
const FOUND_ALONE = 'connectionId';

/** Agent 365 makes the title of a Dataverse tool out of its description, and allows no more than this. */
const TITLE = 100;
/** How often it asks again for something that Agent 365 has just made. */
const PATIENCE = 20;

/** A connector also has events that a flow can wait for. They aren't actions. */
const isEvent = (name: string) => /^(On|When)[A-Z]/.test(name);

/**
 * Builds MCP servers in Agent 365 without code, through the server that Microsoft offers for that. Everything happens as
 * the signed-in person, in one environment of Power Platform.
 */
export class ServerMaker {
  private readonly token: string;
  private readonly fetch: Fetch;
  private readonly environment: string;
  private client: Promise<McpClient> | null = null;

  private readonly pause: number;

  constructor(token: string, fetch: Fetch, environment: string, pause = 4000) {
    this.token = token;
    this.fetch = fetch;
    this.environment = environment;
    this.pause = pause;
  }

  private open(): Promise<McpClient> {
    this.client ??= (async () => {
      const client = new McpClient(makerUrl(this.environment), this.fetch, { token: this.token, timeoutMs: 60_000 });
      await client.connect();
      return client;
    })();
    return this.client;
  }

  private async ask(tool: string, args: Json): Promise<string> {
    const { text, isError } = await (await this.open()).callTool(tool, args);
    // Every answer ends with the number of the call.
    const answer = text.replace(/\s*CorrelationId: [\s\S]*$/, '').trim();
    // Some of its errors look like any other answer: {"Error":"MCP Server not found"}
    const hidden = /^\{\s*"Error"\s*:\s*"([^"]+)"/i.exec(answer)?.[1];
    if (isError || hidden || /^(Error|Failed)\b/i.test(answer)) {
      const reason = (hidden ?? answer).replace(/^(Error:?\s*)+(executing tool:\s*)?/i, '').slice(0, 400);
      if (/does not belong to the specified/i.test(reason)) {
        const taken = `Another server in this environment has a tool with the name “${String(args.toolName)}” too.`;
        throw new Problem(
          409,
          'conflict',
          `${taken} Agent 365 knows tools only by their name, so give yours another one.`,
        );
      }
      throw new Problem(502, 'agent365', `Agent 365 couldn't do that. ${reason}`);
    }
    return answer;
  }

  /** A new server isn't known everywhere right away, and the first calls about it may not find it. */
  private async patiently<T>(work: () => Promise<T>): Promise<T> {
    for (let left = PATIENCE; ; left--) {
      try {
        return await work();
      } catch (error) {
        if (!left || !(error instanceof Problem) || !/not found/i.test(error.message)) throw error;
        await new Promise((r) => setTimeout(r, this.pause));
      }
    }
  }

  private async read<T>(tool: string, args: Json = {}): Promise<T> {
    const text = await this.ask(tool, args);
    const at = text.search(/[[{]/);
    try {
      return JSON.parse(text.slice(at, Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')) + 1)) as T;
    } catch {
      throw new Problem(502, 'agent365', 'Agent 365 answered in a way that this Studio doesn’t know.');
    }
  }

  /** Everything that a connector, Microsoft Graph or Dataverse can do for a server. */
  async actions({ kind, ref }: Pick<Piece, 'kind' | 'ref'>): Promise<Action[]> {
    if (kind === 'connector') {
      type Operation = { name: string; operationId?: string; description?: string; operationHttpMethod?: string };
      const list = await this.read<Operation[]>('GetConnectorOperationsAsync', { connectorId: ref });
      return list
        .filter((o) => !isEvent(o.name))
        .map((o) =>
          actionFrom({
            id: o.operationId ?? o.name,
            name: o.name,
            description: o.description ?? '',
            method: o.operationHttpMethod ?? '',
          }),
        );
    }
    if (kind === 'graph') {
      type Call = { id: string; name: string; description?: string; method?: string };
      const { value } = await this.read<{ value: Call[] }>('GetGraphApisAsync');
      // Some are there twice. The second one is for Microsoft's own tests.
      return value.filter((g) => !/_canary$/i.test(g.name)).map((g) => actionFrom({ ...g, method: g.method ?? '' }));
    }
    const all = await this.custom();
    return all.map((c) =>
      actionFrom({
        id: c.uniqueName,
        name: c.uniqueName,
        description: c.description === c.uniqueName ? '' : (c.description ?? ''),
        method: c.isFunction ? 'GET' : '',
      }),
    );
  }

  private async custom() {
    type Custom = { id: string; uniqueName: string; description?: string; isFunction?: boolean };
    return (await this.read<{ customAPIs: Custom[] }>('GetCustomAPIs')).customAPIs;
  }

  /**
   * Builds the server of a connection, or brings it up to date, and says which app in Microsoft Entra it got. For every
   * REST API, `connectors` has the connector that was made of it.
   */
  async build(c: Connection, connectors: Readonly<Record<string, string>>): Promise<{ appId: string }> {
    const name = nameInAgent365(c.system.url);
    const wanted = callable(c.tools).flatMap((tool) => {
      const from = pieceOf(c.system, tool);
      return from ? [{ tool, ...from }] : [];
    });
    if (!wanted.length) throw new Problem(400, 'invalid', 'Choose at least one action for this server.');
    const about = shorten(c.description || c.displayName, ABOUT);
    type Server = { clientAppId?: string };
    const known = await this.read<{ server: Server }>('GetMCPServer', { mcpServerName: name }).catch(() => null);
    if (!known) await this.ask('CreateMCPServer', { serverName: name, displayName: c.displayName, description: about });

    type Listed = { name: string; inputSchema?: string };
    const listed = async () =>
      (await this.patiently(() => this.read<{ tools?: Listed[] }>('GetTools', { mcpServerName: name }))).tools ?? [];
    const before = new Set((known ? await listed() : []).map((t) => t.name));
    const keep = new Set(wanted.map((w) => w.tool.name));
    for (const tool of before) {
      if (!keep.has(tool)) await this.ask('DeleteTool', { mcpServerName: name, toolName: tool });
    }

    let custom: Awaited<ReturnType<ServerMaker['custom']>> | null = null;
    for (const { tool, piece, action } of wanted.filter((w) => !before.has(w.tool.name))) {
      const base = { mcpServerName: name, toolName: tool.name, description: tool.description };
      const create = (how: string, more: Json) => this.patiently(() => this.ask(how, { ...base, ...more }));
      if (piece.kind === 'graph') await create('CreateToolWithGraph', { toolId: action });
      else if (piece.kind === 'dataverse') {
        custom ??= await this.custom();
        const id = custom.find((x) => x.uniqueName === action)?.id;
        if (!id) throw new Problem(409, 'conflict', `Dataverse has no “${action}” in this environment.`);
        // The whole description follows below, together with the labels.
        await create('CreateToolWithCustomAPI', { customAPIId: id, description: shorten(tool.description, TITLE) });
      } else {
        const connectorId = piece.kind === 'api' ? connectors[piece.id] : piece.ref;
        if (!connectorId) throw new Problem(409, 'conflict', `${piece.name} isn't a connector yet.`);
        await create('CreateToolWithConnector', { connectorId, operationId: action });
      }
    }

    // Copilot asks before it changes something, if it knows that a tool does.
    const labels = new Map(wanted.map((w) => [w.tool.name, w.tool]));
    for (const { name: toolName, inputSchema = '' } of await listed()) {
      const tool = labels.get(toolName);
      const annotations = tool
        ? { title: tool.title || toolName, ...hintsFor(tool.access) }
        : // A helper of the connector, such as one that lists the tables.
          { readOnlyHint: true };
      const inputs = connectionOptional(inputSchema);
      await this.ask('UpdateTool', {
        mcpServerName: name,
        toolName,
        annotations: JSON.stringify(annotations),
        ...(tool ? { description: tool.description } : {}),
        ...(inputs ? { inputSchema: inputs } : {}),
      });
    }
    const { server } = await this.read<{ server: Server }>('GetMCPServer', { mcpServerName: name });
    if (!server.clientAppId)
      throw new Problem(502, 'agent365', 'Agent 365 made no app for this server yet. Try again.');
    return { appId: server.clientAppId };
  }

  /** Deletes a server, together with its tools and its app. */
  async remove(url: string): Promise<void> {
    const name = nameInAgent365(url);
    // An address in another environment isn't ours to delete.
    if (url !== builtUrl(this.environment, name)) return;
    await this.ask('DeleteMCPServer', { mcpServerName: name });
  }
}

/**
 * The inputs of a tool, where nobody has to fill in the connection. Copilot can't know that one. It must not disappear
 * though: the gateway only fills it in for a tool that had this input when it first saw the tool, and it remembers that
 * by the name. Empty when there is nothing to change.
 */
function connectionOptional(schema: string): string {
  try {
    const {
      properties = {},
      required = [],
      ...rest
    } = JSON.parse(schema) as { properties?: Record<string, Json>; required?: string[] };
    const { [FOUND_ALONE]: connection, ...others } = properties;
    if (!connection) return '';
    const description = 'Leave this out. Agent 365 fills in the connection of the person who asks.';
    return JSON.stringify({
      ...rest,
      properties: { ...others, [FOUND_ALONE]: { ...connection, description } },
      required: required.filter((r) => r !== FOUND_ALONE),
    });
  } catch {
    return '';
  }
}
