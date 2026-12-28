import type { RawTool } from './tools.ts';

/** The part of fetch this client needs, so callers can supply a guarded one. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface McpOptions {
  token?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface ServerInfo {
  protocolVersion: string;
  name: string;
  version: string;
  instructions: string;
}

export interface ToolResult {
  isError: boolean;
  text: string;
  structured: unknown;
  meta: Record<string, unknown>;
}

interface RpcMessage {
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export class McpHttpError extends Error {
  readonly status: number;
  readonly authenticate: string;
  constructor(status: number, authenticate: string, detail: string) {
    super(`The server answered HTTP ${status}${detail ? `: ${detail}` : ''}`);
    this.name = 'McpHttpError';
    this.status = status;
    this.authenticate = authenticate;
  }
}

export class McpRpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data: unknown) {
    super(message);
    this.name = 'McpRpcError';
    this.code = code;
    this.data = data;
  }
}

const PROTOCOL = '2025-11-25';
const MAX_BODY = 4_000_000;

/** A small MCP client for the Streamable HTTP transport: initialize, list tools, call a tool. */
export class McpClient {
  private nextId = 1;
  private session = '';
  private version = '';
  private readonly url: string;
  private readonly fetch: Fetch;
  private readonly options: McpOptions;

  constructor(url: string, fetch: Fetch, options: McpOptions = {}) {
    this.url = url;
    this.fetch = fetch;
    this.options = options;
  }

  async connect(): Promise<ServerInfo> {
    const result = await this.request('initialize', {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'connector-studio', version: '1.0.0' },
    });
    this.version = String(result.protocolVersion ?? PROTOCOL);
    await this.send({ jsonrpc: '2.0', method: 'notifications/initialized' }).then((r) => r.body?.cancel());
    const info = (result.serverInfo ?? {}) as { name?: unknown; version?: unknown };
    return {
      protocolVersion: this.version,
      name: String(info.name ?? ''),
      version: String(info.version ?? ''),
      instructions: String(result.instructions ?? ''),
    };
  }

  async listTools(): Promise<RawTool[]> {
    const tools: RawTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {});
      if (Array.isArray(result.tools)) tools.push(...(result.tools as RawTool[]));
      cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return tools.filter((t) => typeof t?.name === 'string');
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const result = await this.request('tools/call', { name, arguments: args });
    const content = Array.isArray(result.content) ? (result.content as { type?: string; text?: string }[]) : [];
    return {
      isError: result.isError === true,
      text: content
        .filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('\n'),
      structured: result.structuredContent ?? null,
      meta: (result._meta as Record<string, unknown> | undefined) ?? {},
    };
  }

  private async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const response = await this.send({ jsonrpc: '2.0', id, method, params });
    const session = response.headers.get('mcp-session-id');
    if (session) this.session = session;
    const message = await readReply(response, id);
    if (message.error) throw new McpRpcError(message.error.code, message.error.message, message.error.data);
    return message.result ?? {};
  }

  private async send(message: object): Promise<Response> {
    const response = await this.fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
        ...(this.version ? { 'mcp-protocol-version': this.version } : {}),
        ...(this.session ? { 'mcp-session-id': this.session } : {}),
        ...this.options.headers,
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      // A gateway can refuse a call with an HTTP error that still holds a proper answer. A refused sign-in stays an HTTP
      // error, because its headers say where to sign in.
      const error = response.status === 401 || response.status === 403 ? undefined : rpcErrorIn(body);
      if (error) throw new McpRpcError(error.code, error.message, error.data);
      const detail = body.replace(/\s+/g, ' ').slice(0, 300);
      throw new McpHttpError(response.status, response.headers.get('www-authenticate') ?? '', detail);
    }
    return response;
  }
}

function rpcErrorIn(body: string): RpcMessage['error'] {
  try {
    const { error } = JSON.parse(body) as RpcMessage;
    return typeof error?.code === 'number' && typeof error.message === 'string' ? error : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a JSON reply or, for an event stream, stops at the message that answers this request. */
async function readReply(response: Response, id: number): Promise<RpcMessage> {
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/event-stream')) {
    const body = await response.text();
    try {
      const parsed = JSON.parse(body) as RpcMessage | RpcMessage[];
      const match = Array.isArray(parsed) ? parsed.find((m) => m.id === id) : parsed;
      if (match && typeof match === 'object') return match;
    } catch {
      // Falls through to the error below, which is clearer than a JSON parse message.
    }
    throw new Error('This address answered, but not with the Model Context Protocol. Check the URL.');
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('The server closed the connection without an answer.');
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done }).replace(/\r\n?/g, '\n');
      total += value?.length ?? 0;
      if (total > MAX_BODY) throw new Error('The server sent more data than the Studio accepts.');
      const events = buffer.split('\n\n');
      buffer = done ? '' : (events.pop() ?? '');
      for (const event of events) {
        const data = event
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        try {
          const message = JSON.parse(data) as RpcMessage;
          if (message.id === id) return message;
        } catch {
          continue;
        }
      }
      if (done) throw new Error('The server closed the connection without an answer.');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
