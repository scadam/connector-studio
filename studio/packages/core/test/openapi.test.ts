import { describe, expect, it } from 'vitest';
import { discoverOpenApi, secretHeaders, subsetSpec, swaggerOf } from '../src/index.ts';

type Schema = { type?: string; description?: string; properties?: Record<string, Schema>; required?: string[] };
const describeApi = (paths: object, more: object = {}) =>
  JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'Lab', version: '1' },
    servers: [{ url: 'https://api.example.com' }],
    paths,
    ...more,
  });
const inputsOf = (source: string, name: string) =>
  discoverOpenApi(source).tools.find((t) => t.name === name)!.inputSchema as Schema;
const json = (schema: object) => ({ requestBody: { required: true, content: { 'application/json': { schema } } } });

const prices = describeApi(
  {
    '/prices': {
      get: {
        operationId: 'listPrices',
        summary: 'List prices',
        parameters: [{ name: '$filter', in: 'query', schema: { type: 'string' } }],
      },
      post: { operationId: 'addPrice', ...json({ $ref: '#/components/schemas/Price' }) },
    },
    '/admin/{id}': {
      delete: {
        description: 'Remove everything',
        responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Secret' } } } } },
      },
    },
  },
  {
    components: {
      securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'x-key' } },
      schemas: {
        Price: { type: 'object', properties: { unit: { $ref: '#/components/schemas/Unit' } } },
        Unit: { type: 'string' },
        Secret: { type: 'object', properties: { password: { type: 'string' } } },
      },
    },
  },
);

describe('the description of a REST API', () => {
  it('becomes tools, with where it runs and how it signs in', () => {
    const found = discoverOpenApi(prices);
    expect(found.tools.map((t) => [t.name, t.access, t.enabled])).toEqual([
      ['listPrices', 'read', true],
      ['addPrice', 'write', false],
      ['delete_admin_id', 'destructive', false],
    ]);
    expect(found).toMatchObject({
      baseUrl: 'https://api.example.com',
      signIn: { kind: 'api-key', keys: [{ name: 'x-key', format: '{}' }] },
    });
    expect(found.warnings.join()).toContain('no operation ID');
  });

  it('is cut down to the approved operations before a gateway gets it', () => {
    const subset = subsetSpec(prices, ['addPrice'], 'https://eu.example.com');
    expect(subset).toMatchObject({
      servers: [{ url: 'https://eu.example.com' }],
      paths: {
        '/prices': {
          post: {
            requestBody: { content: { 'application/json': { schema: { properties: { unit: { type: 'string' } } } } } },
          },
        },
      },
    });
    // It refers to nothing outside itself, and says nothing about the rest of the API.
    expect(JSON.stringify(subset)).not.toMatch(/\$ref|password|listPrices|admin/);
  });

  it('becomes a connector for Power Platform, with the approved operations and one key at most', () => {
    const made = swaggerOf(prices, ['listPrices', 'addPrice'], 'https://api.example.com/v2/', 'x-key') as {
      host: string;
      basePath: string;
      paths: Record<string, Record<string, { parameters: { name: string; in: string; type?: string }[] }>>;
      securityDefinitions: object;
    };
    expect([made.host, made.basePath]).toEqual(['api.example.com', '/v2']);
    expect(Object.keys(made.paths)).toEqual(['/prices']);
    expect(made.paths['/prices']!.get!.parameters).toEqual([
      expect.objectContaining({ name: '$filter', in: 'query', type: 'string' }),
    ]);
    // The older form has no body of its own, so it is one more input.
    expect(made.paths['/prices']!.post!.parameters.at(-1)).toMatchObject({ name: 'body', in: 'body' });
    expect(made.securityDefinitions).toEqual({ api_key: { type: 'apiKey', in: 'header', name: 'x-key' } });
    expect(JSON.stringify(made)).not.toMatch(/\$ref|password/);
  });

  it('can be Swagger 2, but no other kind of file', () => {
    const swagger = `swagger: "2.0"
host: api.example.com
basePath: /v1
paths:
  /a:
    get: { operationId: getA, parameters: [{ name: ids, in: query, type: array, items: { type: string } }] }
    post: { operationId: addA, parameters: [{ name: a, in: body, required: true, schema: { type: object, properties: { n: { type: integer } } } }] }
`;
    expect(discoverOpenApi(swagger)).toMatchObject({ baseUrl: 'https://api.example.com/v1', format: '2.0' });
    expect(inputsOf(swagger, 'getA').properties).toEqual({
      ids: { type: 'string', description: 'Separate several with commas.' },
    });
    expect(inputsOf(swagger, 'addA').properties).toEqual({ n: { type: 'integer' } });
    expect(() => discoverOpenApi('{"hello":1}')).toThrow(/OpenAPI/);
  });
});

/* What an Azure AI Gateway makes of a description was measured. These are the cases where it needs help. */
describe('what a gateway would lose or get wrong', () => {
  it('is written out: shared inputs, allowed values, lists and yes-or-no values', () => {
    const source = describeApi({
      '/items/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        get: {
          operationId: 'getItem',
          summary: 'Get an item',
          parameters: [
            {
              name: 'state',
              in: 'query',
              description: 'Its state',
              schema: { type: 'string', enum: ['open', 'done'] },
            },
            { name: 'fields', in: 'query', schema: { type: 'array', items: { type: 'string' } } },
            { name: 'full', in: 'query', description: 'Everything.', schema: { type: 'boolean' } },
            { name: 'X-Trace', in: 'header', schema: { type: 'string' } },
            { name: 'X-Tenant', in: 'header', required: true, schema: { type: 'string' } },
          ],
        },
      },
    });
    expect(inputsOf(source, 'getItem')).toMatchObject({
      required: ['id', 'X-Tenant'],
      properties: {
        id: { type: 'string' },
        state: { description: 'Its state. One of: open, done.' },
        fields: { type: 'string', description: 'Separate several with commas.' },
        full: { type: 'string', description: 'Everything. Write true or false.' },
        'X-Tenant': { type: 'string' },
      },
    });
    expect(inputsOf(source, 'getItem').properties).not.toHaveProperty('X-Trace');
    const { paths } = subsetSpec(source, ['getItem']) as {
      paths: Record<string, { get: { parameters: { name: string }[] } }>;
    };
    expect(paths['/items/{id}']!.get.parameters.map((p) => p.name)).toEqual([
      'id',
      'state',
      'fields',
      'full',
      'X-Tenant',
    ]);
  });

  it('is asked for next to the other inputs, when it belongs in the body', () => {
    const source = describeApi(
      {
        '/items/{id}': {
          put: {
            operationId: 'putItem',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            ...json({
              allOf: [
                { $ref: '#/components/schemas/Base' },
                {
                  type: 'object',
                  required: ['name'],
                  properties: { name: { type: 'string' }, made: { type: 'string', readOnly: true } },
                },
              ],
            }),
          },
        },
      },
      {
        components: {
          schemas: {
            Base: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                kind: { type: 'string', enum: ['a', 'b'] },
                more: { type: 'object', additionalProperties: true },
              },
            },
          },
        },
      },
    );
    // What the address asks for already, what only the system sets and what nobody described are left out.
    expect(inputsOf(source, 'putItem')).toEqual({
      type: 'object',
      required: ['id', 'name'],
      properties: {
        id: { type: 'string' },
        kind: { type: 'string', enum: ['a', 'b'], description: 'One of: a, b.' },
        name: { type: 'string' },
      },
    });
  });

  it('goes through as text, when the description leaves open which fields there are', () => {
    const open = json({
      type: 'object',
      required: ['fields'],
      properties: { fields: { type: 'object', additionalProperties: true } },
    });
    const source = describeApi({ '/items': { post: { operationId: 'addItem', ...open } } });
    expect(inputsOf(source, 'addItem')).toEqual({
      type: 'object',
      required: ['body'],
      properties: { body: { type: 'string', description: 'JSON text. Its fields: fields.' } },
    });
    // The gateway passes on a body as it is only if its description has no type.
    expect(JSON.stringify(subsetSpec(source, ['addItem']))).toContain(
      '"schema":{"description":"JSON text. Its fields: fields."}',
    );
  });

  it('is left out, when it can only be sent as a form', () => {
    const form = { requestBody: { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object' } } } } };
    const found = discoverOpenApi(
      describeApi({ '/a': { get: { operationId: 'getA' }, post: { operationId: 'postA', ...form } } }),
    );
    expect(found.tools.map((t) => t.name)).toEqual(['getA']);
    expect(found.warnings.join()).toContain("can't send forms or files: 1 operation");
  });

  it('comes to an end, even if a record contains itself', () => {
    const Node = {
      type: 'object',
      properties: { name: { type: 'string' }, parts: { type: 'array', items: { $ref: '#/components/schemas/Node' } } },
    };
    const source = describeApi(
      { '/a': { post: { operationId: 'postA', ...json({ $ref: '#/components/schemas/Node' }) } } },
      { components: { schemas: { Node } } },
    );
    expect(inputsOf(source, 'postA').properties).toEqual({ name: { type: 'string' } });
  });
});

describe('how an API signs in', () => {
  const token = 'https://login.example.com/token';
  const entra = 'https://login.microsoftonline.com/t/oauth2/v2.0/token';
  const flow = (tokenUrl: string) => ({
    type: 'oauth2',
    flows: { clientCredentials: { tokenUrl, scopes: { read: '' } } },
  });
  const bearer = { type: 'http', scheme: 'bearer' };
  it.each([
    ['nothing', {}, { kind: 'none' }],
    [
      'a token',
      { a: bearer },
      { kind: 'api-key', keys: [{ name: 'Authorization', format: 'Bearer {}', asks: ['API key'] }] },
    ],
    [
      'a name and a password',
      { a: { type: 'basic' } },
      { kind: 'api-key', keys: [{ format: 'Basic {}:{}', asks: ['User name', 'Password'] }] },
    ],
    ['an app', { a: flow(token) }, { kind: 'oauth', tokenEndpoint: token, scopes: ['read'] }],
    ['an app or a token, which is less work', { a: flow(token), b: bearer }, { kind: 'api-key' }],
    ['a work account, which keeps the person', { a: bearer, b: flow(entra) }, { kind: 'entra' }],
    [
      'a key in the address, which a gateway never sends',
      { a: { type: 'apiKey', in: 'query', name: 'k' } },
      { kind: 'unknown' },
    ],
  ])('with %s', (_, securitySchemes, expected) => {
    expect(discoverOpenApi(describeApi({}, { components: { securitySchemes } })).signIn).toMatchObject(expected);
  });

  it('may need two keys at once and a header that never changes', () => {
    const securitySchemes = {
      a: { type: 'apiKey', in: 'header', name: 'x-a' },
      b: { type: 'apiKey', in: 'header', name: 'x-b' },
    };
    const { signIn } = discoverOpenApi(
      describeApi({}, { components: { securitySchemes }, security: [{ a: [], b: [] }], 'x-headers': { Version: '2' } }),
    );
    expect(signIn.keys.map((k) => k.name)).toEqual(['x-a', 'x-b']);
    expect(signIn.headers).toEqual([{ name: 'Version', value: '2' }]);
  });

  it('turns what people enter into the header that the system expects', () => {
    const headers = (format: string, secret: string) =>
      secretHeaders({ keys: [{ name: 'h', format, asks: ['x'] }] }, secret)[0]!.value;
    const basic = (pair: string) => `Basic ${Buffer.from(pair).toString('base64')}`;
    expect(headers('Bearer {}', 'abc')).toBe('Bearer abc');
    expect(headers('Bearer {}', ' bearer abc ')).toBe('Bearer abc');
    expect(headers('Token token={}', 'abc')).toBe('Token token=abc');
    expect(headers('Basic {}:{}', 'megan@contoso.com\nzö:x')).toBe(basic('megan@contoso.com:zö:x'));
    expect(headers('Basic {}:x', 'abc')).toBe(basic('abc:x'));
    expect(headers('Basic {"UserName": "{}", "CompanyDB": "{}"}:{}', 'm\nDB\np')).toBe(
      basic('{"UserName": "m", "CompanyDB": "DB"}:p'),
    );
    // Whoever connects an MCP server with a key mostly needs this.
    expect(secretHeaders({ keys: [] }, 'abc')).toEqual([{ name: 'Authorization', value: 'Bearer abc' }]);
  });
});
