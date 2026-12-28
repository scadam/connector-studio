import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  checkPlugin,
  type Connection,
  connectorFor,
  connectorKeys,
  discoverOpenApi,
  draftSkill,
  listedTools,
  openPluginFiles,
  PluginInput,
  readImport,
  readSkill,
  recordedAs,
  recordedTool,
  renderSkill,
  riskPack,
  Rules,
  subsetSpec,
} from '../src/index.ts';
import { apigee, azure, connection, EXPENSES, input, readTool, writeTool } from './fixtures.ts';

const spec = JSON.stringify({
  openapi: '3.0.1',
  info: { title: 'Prices', version: '1' },
  servers: [{ url: 'https://prices.example.com' }],
  components: {
    securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'x-key' } },
    schemas: {
      Price: { type: 'object', properties: { unit: { $ref: '#/components/schemas/Unit' } } },
      Unit: { type: 'string' },
      Secret: { type: 'object' },
    },
  },
  paths: {
    '/prices': {
      get: {
        operationId: 'listPrices',
        summary: 'List prices',
        parameters: [{ name: '$filter', in: 'query', schema: { type: 'string' } }],
      },
      post: {
        operationId: 'addPrice',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Price' } } },
        },
      },
    },
    '/admin/{id}': {
      delete: {
        description: 'Remove everything',
        responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Secret' } } } } },
      },
    },
  },
});

const plugin = PluginInput.parse({
  name: 'Service desk',
  summary: 'Find and raise IT requests.',
  publisher: {
    name: 'Contoso',
    website: 'https://www.contoso.com',
    privacy: 'https://www.contoso.com/p',
    terms: 'https://www.contoso.com/t',
  },
  skills: [{ name: 'raise-request', description: 'Use when the user asks to raise an IT request.', body: 'Raise it.' }],
  connections: [connection().id],
});

describe('OpenAPI', () => {
  it('turns operations into tools and reads the sign-in', () => {
    const found = discoverOpenApi(spec);
    expect(found.tools.map((t) => [t.name, t.access, t.enabled])).toEqual([
      ['listPrices', 'read', true],
      ['addPrice', 'write', false],
      ['delete_admin_id', 'destructive', false],
    ]);
    expect(found).toMatchObject({
      baseUrl: 'https://prices.example.com',
      signIn: { kind: 'api-key', headerName: 'x-key' },
    });
    expect(found.warnings.join()).toContain('no operation ID');
  });

  it('hands over only the approved operations and what they need', () => {
    const subset = subsetSpec(spec, ['addPrice']) as { paths: Record<string, object>; components: { schemas: object } };
    expect(Object.keys(subset.paths)).toEqual(['/prices']);
    expect(Object.keys(subset.paths['/prices'] ?? {})).toEqual(['post']);
    expect(Object.keys(subset.components.schemas).sort()).toEqual(['Price', 'Unit']);
  });

  it('reads Swagger 2 and refuses other files', () => {
    const swagger =
      'swagger: "2.0"\nhost: api.example.com\nbasePath: /v1\npaths:\n  /a:\n    get:\n      operationId: getA\n';
    expect(discoverOpenApi(swagger)).toMatchObject({ baseUrl: 'https://api.example.com/v1', format: '2.0' });
    expect(() => discoverOpenApi('{"hello":1}')).toThrow(/OpenAPI/);
  });
});

describe('skills', () => {
  it('survives awkward text in the header', () => {
    const skill = {
      name: 'case-triage',
      description: 'Use when: the user says "help" # now\nor asks to triage.',
      body: 'Do it.',
    };
    const read = readSkill(renderSkill(skill), parse);
    expect(read?.name).toBe('case-triage');
    expect(read?.description).toBe('Use when: the user says "help" # now or asks to triage.');
  });

  it('drafts a skill that names the published tools and asks before changes', () => {
    const { body } = draftSkill([connection()], 'contoso-hr-and-crm');
    expect(body).toContain('`contoso_find_records`');
    expect(body).toMatch(/wait for the person to agree/);
  });
});

describe('connectorKeys', () => {
  it('leaves room for the longest tool within 64 characters, and never repeats itself', () => {
    const evidence = { ...readTool, name: 'get_connection_evidence' };
    const via = (displayName: string, namespace: string) =>
      connection({ displayName, gateway: { ...azure, namespace }, tools: [evidence] });
    const keys = connectorKeys([
      via('Contoso HR and CRM', 'contoso'),
      via('Contoso HR and CRM (private access)', 'private'),
      via('Contoso HR and CRM (private link)', 'private'),
    ]);
    expect(keys).toEqual(['contoso-hr-and-crm', 'contoso-hr-and-crm-private', 'contoso-hr-and-crm-priv-2']);
    expect(`mcp__${keys[1]}__private_get_connection_evidence`).toHaveLength(64);
  });
});

describe('what a package says about a connection', () => {
  it('lists the approved tools under the names that Copilot calls, for parts of it that never ask the server', () => {
    const c = connection({ tools: [readTool, { ...writeTool, enabled: false }] });
    expect(listedTools(c)).toEqual([
      expect.objectContaining({
        name: 'contoso_find_records',
        inputSchema: readTool.inputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false },
      }),
    ]);
  });

  it('says when it is made for Cowork', () => {
    const parts = (c: Connection) => checkPlugin(plugin, [c]).find((x) => x.id === 'parts')?.title;
    expect(parts(connection())).toBe('For Chat, Cowork, Autopilot and Code');
    const registers = { ...input().signIn, kind: 'oauth-dynamic' as const };
    expect(parts(connection({ path: 'direct', signIn: registers }))).toContain('For Cowork: ');
  });
});

describe('connectorFor', () => {
  const settings = { tenantId: 'tenant', copilotClientId: 'client', apimScope: '' };

  it('signs people in to the gateway with a work account', () => {
    expect(connectorFor(connection(), settings)).toMatchObject({
      url: expect.stringContaining('/toolservers/contoso-hr-and-crm/mcp'),
      auth: {
        type: 'oauth',
        clientId: 'client',
        scopes: ['https://ai.gateway.azure.com/Data.All', 'offline_access'],
        reference: '',
      },
    });
  });

  it('reuses a stored sign-in until its settings change or its credential is about to end', () => {
    const first = connectorFor(connection(), settings).auth;
    const reference = { id: 'ref-1', hash: first.type === 'oauth' ? first.hash : '', until: '' };
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    const reused = (until: string, s = settings) =>
      connectorFor(connection({ reference: { ...reference, until } }), s).auth;
    expect(reused('')).toMatchObject({ reference: 'ref-1' });
    expect(reused(inDays(90))).toMatchObject({ reference: 'ref-1' });
    expect(reused(inDays(10))).toMatchObject({ reference: '' });
    expect(reused('', { ...settings, copilotClientId: 'other' })).toMatchObject({ reference: '' });
  });

  it('has Copilot call the address of the connection where the Studio publishes nothing itself', () => {
    const scopes = [`${EXPENSES}/Tools.ListInvoke.All`];
    const known = connection({
      path: 'managed',
      system: { ...input().system, url: EXPENSES },
      signIn: { ...input().signIn, scopes },
    });
    expect(connectorFor(known, settings)).toMatchObject({
      url: EXPENSES,
      auth: { type: 'oauth', clientId: 'client', scopes: [...scopes, 'offline_access'] },
    });
    expect(connectorFor(connection({ gateway: apigee }), settings)).toMatchObject({
      url: 'https://ess.example.com/mcp',
      auth: { scopes: ['api://app/Tools.Access', 'offline_access'] },
    });
    // Without that address, WIQD has to make the connection first.
    expect(() => connectorFor(connection({ path: 'managed' }), settings)).toThrow(/with WIQD first/);
  });

  it('refuses a direct connection with an API key', () => {
    const c = connection({ path: 'direct', signIn: { ...input().signIn, kind: 'api-key' } });
    expect(() => connectorFor(c, settings)).toThrow(/can't sign in/);
  });
});

describe('checkPlugin', () => {
  it('needs every connection to be approved as it is now', () => {
    expect(checkPlugin(plugin, [connection()]).filter((c) => c.level === 'stop')).toEqual([]);
    const changed = connection({ tools: [readTool], approval: connection().approval });
    expect(checkPlugin(plugin, [changed])[0]).toMatchObject({ level: 'stop', detail: 'It changed after approval.' });
  });

  it('exports an open plugin without sign-in details', () => {
    const files = openPluginFiles({ ...plugin, slug: 'service-desk' }, [connection()]);
    expect(Object.keys(files).sort()).toEqual(['mcp.json', 'plugin.json', 'skills/raise-request/SKILL.md']);
    expect(JSON.stringify(files)).not.toMatch(/clientId|referenceId/);
  });
});

describe('readImport', () => {
  it('sorts servers by what they need and drops keys', () => {
    const result = readImport({
      '.mcp.json': `{
        // editor settings
        "mcpServers": {
          "docs": { "type": "http", "url": "https://learn.microsoft.com/api/mcp" },
          "keyed": { "url": "https://api.example.com/mcp", "headers": { "X-Api-Key": "abc123-real" } },
          "local": { "command": "npx", "args": ["x"], "env": { "TOKEN": "\${TOKEN}" } },
          "plain": { "url": "http://insecure.example.com/mcp" },
        }
      }`,
    });
    expect(result.servers.map((s) => [s.name, s.verdict])).toEqual([
      ['docs', 'ready'],
      ['keyed', 'attention'],
      ['local', 'unsupported'],
      ['plain', 'unsupported'],
    ]);
    expect(result.secretsDropped).toBe(true);
    expect(JSON.stringify(result)).not.toContain('abc123');
  });

  it('reads a plugin folder, a marketplace and a spreadsheet', () => {
    const plugin = readImport({
      'sales/.claude-plugin/plugin.json': '{"name":"sales"}',
      'sales/skills/brief/SKILL.md': '---\ndescription: Use when the user asks for a brief.\n---\nWrite it.',
      'sales/.mcp.json': '{"mcpServers":{"crm":{"url":"https://crm.example.com/mcp"}}}',
    });
    expect(plugin.skills[0]?.name).toBe('brief');
    expect(plugin.servers).toHaveLength(1);
    const market = readImport({
      'marketplace.json': '{"plugins":[{"name":"a","source":"./a"},{"name":"b","source":{"repo":"x/y"}}]}',
    });
    expect(market.references.map((r) => r.source)).toEqual(['./a', 'x/y']);
    const csv = readImport({
      'list.csv': 'Name,URL,Description\r\n"Cases, IT",https://it.example.com/mcp,"Say ""hi"""\r\n',
    });
    expect(csv.servers[0]).toMatchObject({ name: 'Cases, IT', description: 'Say "hi"', verdict: 'ready' });
  });
});

it('finds a connection under every name that a record in Purview has for it', () => {
  const c = connection();
  expect(recordedAs(c)).toEqual(['contoso-hr-and-crm', 'contoso-hr-and-crm']);
  expect(recordedTool(c, 'contoso_find_records')).toBe('find_records');
  const known = connection({
    path: 'managed',
    displayName: 'Expenses',
    gateway: null,
    system: { ...c.system, url: EXPENSES },
  });
  expect(recordedAs(known)).toEqual(['expenses', 'ext_expenses']);
  expect(recordedTool(known, 'contoso_find_records')).toBe('contoso_find_records');
});

it('writes a risk pack that escapes text and admits what is not known', () => {
  const page = riskPack(connection({ displayName: '<script>alert(1)</script>' }), Rules.parse({}), []);
  expect(page).not.toContain('<script>alert');
  expect(page).toContain('Where the system stores its data has not been recorded.');
});

it('names the tools in a risk pack that nobody approved but that stay reachable', () => {
  const tools = [readTool, { ...writeTool, enabled: false }];
  const page = (path: 'gateway' | 'managed') => riskPack(connection({ path, tools }), Rules.parse({}), []);
  expect(page('managed')).toContain('still reachable:</strong> update_record (changes data)');
  expect(page('gateway')).not.toContain('still reachable');
});

it('says in a risk pack in which parts of Copilot Purview is documented', () => {
  const page = (more: Parameters<typeof connection>[0]) => riskPack(connection(more), Rules.parse({}), []);
  expect(page({})).toContain('<th>Conversation in Cowork</th><th>Conversation in Chat</th>');
  expect(page({})).toContain('how Purview covers conversations in Autopilot and Code');
  // Made for Cowork, so the other parts don't matter.
  const registers = { ...input().signIn, kind: 'oauth-dynamic' as const };
  expect(page({ path: 'direct', signIn: registers })).not.toContain('Autopilot');
});

it("doesn't claim checks and records in a risk pack when they are switched off", () => {
  const page = (purview: 'both' | 'off') =>
    riskPack(connection({ protection: { ...connection().protection, purview } }), Rules.parse({}), []);
  const row = (html: string, name: string) => new RegExp(`<td>${name}</td>(<td>[^<]*</td>){3}`).exec(html)?.[1];
  expect(row(page('both'), 'Audit')).toBe('<td>Released</td>');
  expect(row(page('off'), 'Audit')).toBe('<td>Switched off</td>');
  expect(page('both')).toContain('<td>Threat check on each call</td><td>Defender</td><td>Yes: both ways</td>');
  expect(page('off')).toContain('<td>Threat check on each call</td><td>Defender</td><td>No: switched off</td>');
});
