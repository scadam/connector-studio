import { Connection, connectAtMicrosoft, exampleOf, openedTools, toTool } from '@studio/core';
import { expect, it } from 'vitest';
import { ServerMaker } from '../src/services/agent-tools.ts';
import { sampleConnections } from '../src/sample.ts';

type Args = Record<string, string>;

/** What every tool of a connector asks for. */
const INPUTS = JSON.stringify({
  type: 'object',
  properties: { connectionId: { type: 'string', description: '' }, Location: { type: 'string' } },
  required: ['connectionId', 'Location'],
});

/** Stands in for Agent 365. Like the real one, it doesn't know a new server for the first few calls about it. */
function agent365(late: number, elsewhere = '') {
  const tools = new Map<string, Args>();
  const calls: string[] = [];
  let made = false;
  let misses = late;
  const lost = "Error executing tool: MCP server with name 'x' not found";
  const answers: Record<string, (args: Args) => string> = {
    // This one says it in a way that looks like an answer.
    GetMCPServer: () => (made ? '{"server":{"clientAppId":"app-1"}}' : '{"Error":"MCP Server not found"}'),
    CreateMCPServer: () => ((made = true), 'Created.'),
    GetCustomAPIs: () => '{"customAPIs":[{"id":"api-1","uniqueName":"McpExecuteSqlQuery"}]}',
    GetTools: () => JSON.stringify({ tools: [...tools].map(([name, { inputSchema }]) => ({ name, inputSchema })) }),
    UpdateTool: ({ toolName, ...changes }) => {
      if (toolName === elsewhere) return 'Error executing tool: Tool does not belong to the specified MCP server';
      tools.set(toolName!, { ...tools.get(toolName!), ...changes });
      return 'Updated.';
    },
  };
  const create = ({ toolName, description, customAPIId, connectorId }: Args) => {
    if (misses-- > 0) return lost;
    // Without a word that says so, it takes this for a title.
    if (customAPIId && description!.length > 100) return '{"Error":"Failed to create tool with custom API"}';
    tools.set(toolName!, connectorId ? { inputSchema: INPUTS } : {});
    return 'Created.';
  };
  const fetch = async (_: string | URL | Request, init?: RequestInit) => {
    const { id, method, params } = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: never };
    if (id === undefined) return new Response(null, { status: 202 });
    let result: object = { protocolVersion: '2025-11-25', serverInfo: { name: 'maker', version: '1' } };
    if (method === 'tools/call') {
      const { name, arguments: args } = params as unknown as { name: string; arguments: Args };
      calls.push(name);
      result = { content: [{ type: 'text', text: (answers[name] ?? create)(args) }] };
    }
    return Response.json({ jsonrpc: '2.0', id, result });
  };
  return { fetch: fetch as typeof globalThis.fetch, tools, calls };
}

const visit = (): Connection => {
  const [first] = sampleConnections();
  return Connection.parse({ ...first, ...connectAtMicrosoft(exampleOf('visit')!, 'Default-1', 'visit') });
};

it('builds a server although Agent 365 needs a moment until it knows it', async () => {
  const { fetch, tools, calls } = agent365(2);
  const { appId } = await new ServerMaker('token', fetch, 'Default-1', 1).build(visit(), { prices: 'shared_prices' });
  expect(appId).toBe('app-1');
  expect([...tools.keys()]).toEqual(visit().tools.map((t) => t.name));
  expect(calls.filter((c) => c === 'CreateMCPServer')).toHaveLength(1);
  // Copilot asks first where a tool writes, so each one gets its label.
  expect(tools.get('visit_draft_email')!.annotations).toContain('"readOnlyHint":false');
  expect(tools.get('visit_weather_now')!.annotations).toContain('"readOnlyHint":true');
  // It starts with a short description, but Copilot reads all of it.
  expect(tools.get('visit_customers')!.description).toBe(
    visit().tools.find((t) => t.name === 'visit_customers')!.description,
  );
});

it('leaves the connection of a person to Agent 365, which only fills it in where the tool still has it', async () => {
  const { fetch, tools } = agent365(0);
  await new ServerMaker('token', fetch, 'Default-1', 1).build(visit(), { prices: 'shared_prices' });
  for (const name of ['visit_weather_now', 'visit_price_list']) {
    const { properties, required } = JSON.parse(tools.get(name)!.inputSchema!);
    expect(Object.keys(properties)).toEqual(['Location', 'connectionId']);
    expect(properties.connectionId.description).toContain('Leave this out');
    expect(required).toEqual(['Location']);
  }
});

it('says which name another server has already, because Agent 365 knows tools only by their name', async () => {
  const { fetch } = agent365(0, 'visit_customers');
  const work = new ServerMaker('token', fetch, 'Default-1', 1).build(visit(), { prices: 'shared_prices' });
  await expect(work).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('“visit_customers”') });
});

it('gives up when a server never appears, and says why', async () => {
  const { fetch } = agent365(1000);
  const work = new ServerMaker('token', fetch, 'Default-1', 0).build(visit(), { prices: 'shared_prices' });
  await expect(work).rejects.toMatchObject({ code: 'agent365', message: expect.stringContaining('not found') });
});

it('starts the calculators of the ready-made example switched on, because they change nothing', () => {
  const { tools } = connectAtMicrosoft(exampleOf('workdays')!, 'Default-1', 'x');
  // The connector says nothing about its tools, so each of them could be one that writes.
  const listed = ['DateInXWorkingDays', 'NextWorkingDay', 'Combined'].map((name) => toTool({ name }));
  const opened = openedTools(tools, listed).map((t) => [t.name, t.enabled, t.access]);
  expect(opened).toEqual([
    ['DateInXWorkingDays', true, 'read'],
    ['NextWorkingDay', true, 'read'],
    ['Combined', false, listed[2]!.access],
  ]);
});
