import { describe, expect, it } from 'vitest';
import { challengeParameter, describeNetworkError, discoverMcp, McpClient } from '../src/index.ts';
import { fakeFetch, json, mcpServer } from './fixtures.ts';

const URL_MCP = 'https://ess.example.com/mcp';

describe('discoverMcp', () => {
  it('reads an open server and switches on only the read-only tools', async () => {
    const { fetch } = fakeFetch({
      [URL_MCP]: mcpServer([
        { name: 'list_cases', annotations: { readOnlyHint: true } },
        { name: 'close_case', annotations: { readOnlyHint: false } },
      ]),
    });
    const found = await discoverMcp(URL_MCP, fetch);
    expect(found.outcome).toBe('ready');
    expect(found.signIn.kind).toBe('none');
    expect(found.tools.map((t) => [t.name, t.enabled])).toEqual([
      ['list_cases', true],
      ['close_case', false],
    ]);
  });

  it('notices a sign-in that an open server may only ask for when a tool is used', async () => {
    const { fetch } = fakeFetch({
      [URL_MCP]: mcpServer([{ name: 'run_query' }]),
      'https://ess.example.com/.well-known/oauth-protected-resource/mcp': () =>
        json({ authorization_servers: ['https://id.example.com'], scopes_supported: ['query'] }),
      'https://id.example.com/.well-known/oauth-authorization-server': () =>
        json({ token_endpoint: 'https://id.example.com/token' }),
    });
    const { outcome, signIn } = await discoverMcp(URL_MCP, fetch);
    expect(outcome).toBe('ready');
    expect(signIn).toMatchObject({ kind: 'none', offers: 'oauth', scopes: ['query'] });
    expect(signIn.evidence.at(-1)).toContain('id.example.com');
  });

  it('stops reading an event stream that the server leaves open', async () => {
    let cancelled = false;
    const stream = (message: unknown) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(': keep-alive\r\n\r\nevent: message\r\n'));
            c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(message)}\r\n\r\n`));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    const { fetch } = fakeFetch({ [URL_MCP]: mcpServer([{ name: 'get_policy' }], stream) });
    const found = await discoverMcp(URL_MCP, fetch);
    expect(found.tools).toHaveLength(1);
    expect(cancelled).toBe(true);
  });

  it('fills in Microsoft Entra sign-in from the published metadata', async () => {
    const issuer = 'https://login.microsoftonline.com/tenant/v2.0';
    const { fetch } = fakeFetch({
      [URL_MCP]: () =>
        new Response('', {
          status: 401,
          headers: {
            'www-authenticate':
              'Bearer resource_metadata="https://ess.example.com/.well-known/oauth-protected-resource/mcp", scope="api://app/Tools.Access"',
          },
        }),
      'https://ess.example.com/.well-known/oauth-protected-resource/mcp': () =>
        json({ resource: URL_MCP, authorization_servers: [issuer], scopes_supported: ['api://app/Tools.Access'] }),
      [`${issuer}/.well-known/openid-configuration`]: () =>
        json({
          authorization_endpoint: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize',
          token_endpoint: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/token',
        }),
    });
    const { outcome, signIn } = await discoverMcp(URL_MCP, fetch);
    expect(outcome).toBe('sign-in');
    expect(signIn).toMatchObject({ kind: 'entra', scopes: ['api://app/Tools.Access'], pkce: true });
    expect(signIn.tokenEndpoint).toContain('/oauth2/v2.0/token');
  });

  // Copilot can register itself only where it also gets a secret: https://learn.microsoft.com/plugins/plugin-authentication-dynamic-client-registration
  it.each([
    ['hands out secrets', { registration_endpoint: 'https://id.example.com/register' }, 'oauth-dynamic'],
    [
      'also takes secrets',
      {
        registration_endpoint: 'https://id.example.com/register',
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
      },
      'oauth-dynamic',
    ],
    [
      'gives no secret',
      {
        registration_endpoint: 'https://id.example.com/register',
        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      },
      'oauth',
    ],
    ['only looks an app up at its own address', { client_id_metadata_document_supported: true }, 'oauth'],
  ])('knows what to do with a supplier that %s', async (_, metadata, kind) => {
    const { fetch } = fakeFetch({
      [URL_MCP]: () => new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer' } }),
      'https://ess.example.com/.well-known/oauth-protected-resource': () =>
        json({ authorization_servers: ['https://id.example.com'] }),
      'https://id.example.com/.well-known/oauth-authorization-server': () =>
        json({ token_endpoint: 'https://id.example.com/token', ...metadata }),
    });
    const { signIn } = await discoverMcp(URL_MCP, fetch);
    expect(signIn.kind).toBe(kind);
    expect(/secret/.test(signIn.evidence.join(' '))).toBe(
      'token_endpoint_auth_methods_supported' in metadata && kind === 'oauth',
    );
  });

  it('ignores sign-in addresses that are not https', async () => {
    const { fetch } = fakeFetch({
      [URL_MCP]: () => new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer' } }),
      'https://ess.example.com/.well-known/oauth-protected-resource': () =>
        json({ authorization_servers: ['http://id.example.com'] }),
    });
    expect((await discoverMcp(URL_MCP, fetch)).signIn.kind).toBe('unknown');
  });

  it('still finds the sign-in when the refusal is written as an MCP answer', async () => {
    const refusal = { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } };
    const { fetch } = fakeFetch({ [URL_MCP]: () => json(refusal, { status: 401 }) });
    expect((await discoverMcp(URL_MCP, fetch)).outcome).toBe('sign-in');
  });

  it('says so when the address is a web page', async () => {
    const { fetch } = fakeFetch({
      [URL_MCP]: () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    });
    const found = await discoverMcp(URL_MCP, fetch);
    expect(found.outcome).toBe('not-mcp');
    expect(found.message).toContain('Model Context Protocol');
  });

  it('points private names to the paths that reach them', async () => {
    const cause = Object.assign(new Error('blocked'), { code: 'PRIVATE_ADDRESS' });
    const fetch = () => Promise.reject(new TypeError('fetch failed', { cause }));
    const found = await discoverMcp(URL_MCP, fetch);
    expect(found.outcome).toBe('unreachable');
    expect(found.message).toContain('a gateway of yours or “Microsoft Agent 365 Gateway, private”');
  });
});

describe('helpers', () => {
  it('reads the reason for a refused call out of an HTTP error', async () => {
    const refusal = { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Unknown tool.' } };
    const { fetch } = fakeFetch({ [URL_MCP]: () => json(refusal, { status: 400 }) });
    await expect(new McpClient(URL_MCP, fetch).callTool('x', {})).rejects.toMatchObject({
      name: 'McpRpcError',
      message: 'Unknown tool.',
    });
  });

  it('reads quoted and bare challenge parameters', () => {
    expect(challengeParameter('Bearer realm="x", scope="a b"', 'scope')).toBe('a b');
    expect(challengeParameter('Bearer error=invalid_token', 'error')).toBe('invalid_token');
    expect(challengeParameter('Bearer', 'scope')).toBe('');
  });

  it('explains an unknown host', () => {
    const cause = Object.assign(new Error('getaddrinfo ENOTFOUND x'), { code: 'ENOTFOUND' });
    expect(describeNetworkError(new TypeError('fetch failed', { cause }))).toContain("can't be found");
  });
});
