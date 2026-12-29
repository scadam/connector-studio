import {
  type AzureGateway,
  ConnectionInput,
  type Connection,
  type ConnectionInput as Input,
  hash,
  securityHash,
  toTool,
} from '../src/index.ts';

export const person = { id: '11111111-1111-4111-8111-111111111111', name: 'Adele Vance', upn: 'adele@contoso.com' };
export const now = '2026-12-26T12:00:00.000Z';

export const readTool = toTool({
  name: 'find_records',
  description: 'Find records by name.',
  annotations: { readOnlyHint: true },
  inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
});
export const writeTool = {
  ...toTool({ name: 'update_record', description: 'Update a record.', annotations: { readOnlyHint: false } }),
  enabled: true,
};

export const azure: AzureGateway = {
  id: '/subscriptions/s/resourceGroups/rg/providers/Microsoft.ApiManagement/aigateways/gw',
  name: 'gw',
  kind: 'ai-gateway',
  tier: 'AI Gateway',
  hostname: 'gw.example.ai.gateway.azure.com',
  server: 'contoso-hr-and-crm',
  namespace: 'contoso',
};
export const apigee = { kind: 'other', product: 'apigee' } as const;
/** A system that an administrator approved in Agent 365. */
export const EXPENSES = 'https://agent365.svc.cloud.microsoft/agents/servers/ext_expenses/tenants/t';

export function input(overrides: Partial<Input> = {}): Input {
  return ConnectionInput.parse({
    displayName: 'Contoso HR and CRM',
    description: 'HR, IT and customer records for employees.',
    system: { kind: 'mcp', url: 'https://ess.example.com/mcp', reachable: 'internet', publisher: 'Contoso' },
    path: 'gateway',
    gateway: azure,
    signIn: { kind: 'entra', scopes: ['api://app/Tools.Access'], issuer: 'https://login.microsoftonline.com/t/v2.0' },
    tools: [readTool, writeTool],
    business: { purpose: 'Let employees book leave and raise cases.', dataClass: 'confidential', owner: person },
    ...overrides,
  });
}

export function connection(overrides: Partial<Connection> = {}): Connection {
  const base = input(overrides as Partial<Input>);
  return {
    ...base,
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'contoso-hr-and-crm',
    state: 'live',
    approval: {
      hash: securityHash(base),
      by: person,
      at: now,
      until: '2027-06-26T12:00:00.000Z',
      comment: '',
      self: false,
    },
    deployed: {
      hash: hash('x'),
      at: now,
      by: person,
      endpoint: 'https://gw.example.ai.gateway.azure.com/default/toolservers/contoso-hr-and-crm/mcp',
      tools: [],
    },
    reference: null,
    review: { state: 'none', by: null, at: null, comment: '' },
    lastScan: null,
    networkTest: null,
    pending: [],
    evidence: [],
    createdBy: person,
    createdAt: now,
    updatedBy: person,
    updatedAt: now,
    ...overrides,
  };
}

/** A fetch stand-in that answers from a table of URL to response. */
export function fakeFetch(routes: Record<string, (init: RequestInit) => Response | Promise<Response>>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const route = routes[url];
    return route ? route(init) : new Response('not found', { status: 404 });
  };
  return { fetch, calls };
}

export const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...init.headers } });

/** Answers MCP requests the way a small server would. */
export function mcpServer(tools: object[], wrap: (message: unknown, id: number) => Response = (m) => json(m)) {
  return (init: RequestInit): Response => {
    const { id, method } = JSON.parse(String(init.body)) as { id: number; method: string };
    if (method === 'initialize') {
      return wrap(
        { jsonrpc: '2.0', id, result: { protocolVersion: '2025-11-25', serverInfo: { name: 'demo', version: '1' } } },
        id,
      );
    }
    if (method === 'tools/list') return wrap({ jsonrpc: '2.0', id, result: { tools } }, id);
    return new Response(null, { status: 202 });
  };
}
