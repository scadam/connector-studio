import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createEntraAuth } from '../src/auth.ts';
import { readConfig } from '../src/config.ts';
import { isPublicAddress, safeFetch } from '../src/safe-fetch.ts';
import { gatewayId, stableGuid } from '../src/services/arm.ts';
import { readRecord } from '../src/services/graph.ts';
import { readCall, readCalls } from '../src/services/signals.ts';

const config = readConfig({
  STUDIO_TENANT_ID: 'tenant',
  STUDIO_CLIENT_ID: 'studio',
  STUDIO_IDENTITY_CLIENT_ID: 'identity',
  COSMOS_ENDPOINT: 'https://example.documents.azure.com',
});
const issuer = 'https://login.microsoftonline.com/tenant/v2.0';

describe('sign-in', () => {
  let sign: (claims?: Record<string, unknown>, options?: { issuer?: string; audience?: string }) => Promise<string>;
  let auth: ReturnType<typeof createEntraAuth>;
  const request = vi.fn();

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    expect(jwk.kty).toBe('RSA');
    auth = createEntraAuth(config, {
      keys: async () => publicKey,
      assertion: async () => 'identity-proof',
      fetch: request,
    });
    sign = (claims = {}, options = {}) =>
      new SignJWT({
        oid: 'user-1',
        name: 'Adele',
        preferred_username: 'adele@contoso.com',
        scp: 'access_as_user',
        roles: ['Studio.Builder'],
        ...claims,
      })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuer(options.issuer ?? issuer)
        .setAudience(options.audience ?? 'studio')
        .setExpirationTime('5m')
        .sign(privateKey);
  });

  it('accepts a Studio token and turns roles into rights', async () => {
    const user = await auth.verify(`Bearer ${await sign()}`);
    expect(user).toMatchObject({ id: 'user-1', upn: 'adele@contoso.com', rights: ['view', 'build'] });
  });

  it('refuses tokens for other apps or tenants, other permissions, and people without a role', async () => {
    const attempt = async (claims?: object, options?: object) =>
      auth.verify(`Bearer ${await sign(claims as never, options)}`);
    await expect(attempt({}, { audience: 'other' })).rejects.toMatchObject({ status: 401 });
    await expect(attempt({}, { issuer: 'https://login.microsoftonline.com/other/v2.0' })).rejects.toMatchObject({
      status: 401,
    });
    await expect(attempt({ scp: 'something_else' })).rejects.toMatchObject({ status: 403 });
    await expect(attempt({ roles: [] })).rejects.toMatchObject({ status: 403 });
    await expect(auth.verify('Bearer not-a-token')).rejects.toMatchObject({ status: 401 });
  });

  it('acts for the person without a client secret, and reuses the token', async () => {
    request.mockResolvedValue(Response.json({ access_token: 'azure-token', expires_in: 3600 }));
    const user = await auth.verify(`Bearer ${await sign()}`);
    expect(await auth.tokenFor(user, 'https://management.azure.com/.default')).toBe('azure-token');
    await auth.tokenFor(user, 'https://management.azure.com/.default');
    expect(request).toHaveBeenCalledTimes(1);
    const sent = request.mock.calls[0]?.[1].body as URLSearchParams;
    expect(sent.get('requested_token_use')).toBe('on_behalf_of');
    expect(sent.get('client_assertion')).toBe('identity-proof');
    expect(sent.has('client_secret')).toBe(false);
  });

  it('passes a request for stronger sign-in back to the browser', async () => {
    request.mockResolvedValue(Response.json({ error: 'interaction_required', claims: '{"x":1}' }, { status: 400 }));
    const user = await auth.verify(`Bearer ${await sign({ oid: 'user-2' })}`);
    await expect(auth.tokenFor(user, 'https://graph.microsoft.com/.default')).rejects.toMatchObject({
      status: 401,
      extra: { claims: '{"x":1}' },
    });
  });
});

describe('addresses people type in', () => {
  it.each([
    ['8.8.8.8', true],
    ['10.0.0.4', false],
    ['172.16.1.1', false],
    ['192.168.1.1', false],
    ['127.0.0.1', false],
    ['169.254.169.254', false],
    ['168.63.129.16', false],
    ['100.64.0.1', false],
    ['0.0.0.0', false],
    ['::1', false],
    ['fd00::1', false],
    ['fe80::1', false],
    ['::ffff:10.0.0.4', false],
    ['2606:4700::1111', true],
    ['not-an-address', false],
  ])('%s is public: %s', (address, expected) => expect(isPublicAddress(address)).toBe(expected));

  it.each([
    'http://example.com',
    'https://127.0.0.1/mcp',
    'https://[::1]/mcp',
    'https://169.254.169.254/metadata',
    'https://0x7f000001/',
    'https://localhost/',
  ])('never connects to %s', async (url) => {
    const error = await safeFetch(url, { method: 'GET' }).catch((e: Error & { cause?: { code?: string } }) => e);
    expect(error).toBeInstanceOf(Error);
    expect(
      JSON.stringify([(error as { code?: string }).code, (error as { cause?: { code?: string } }).cause?.code]),
    ).toContain('PRIVATE_ADDRESS');
  });
});

it('only accepts the ID of a gateway', () => {
  const base = '/subscriptions/00000000-0000-4000-8000-000000000001/resourceGroups/rg/providers';
  expect(gatewayId(`${base}/Microsoft.ApiManagement/aigateways/gw`)).toContain('gw');
  expect(() => gatewayId(`${base}/Microsoft.KeyVault/vaults/kv`)).toThrow();
  expect(() => gatewayId(`${base}/Microsoft.ApiManagement/aigateways/gw/../../x`)).toThrow();
});

it('gives a role assignment the same name every time', () => {
  expect(stableGuid('a')).toBe(stableGuid('a'));
  expect(stableGuid('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

it("won't run sample data next to a real tenant", () => {
  expect(() => readConfig({ STUDIO_MODE: 'sample', STUDIO_CLIENT_ID: 'x' })).toThrow(/cannot be combined/);
  expect(() => readConfig({})).toThrow(/Missing settings/);
});

describe('one call in the gateway log', () => {
  const row = {
    Id: 't1',
    At: '2026-12-27T00:37:03.1253228Z',
    Ms: 113.4,
    Route: '/default/toolservers/contoso-hr-and-crm/mcp',
    Http: 200,
    Person: 'p1',
    App: 'a1',
    Tool: 'create_case',
    Error: '',
  };
  const checks = {
    BeforeAt: '2026-12-27T00:37:03.1456554Z',
    BeforeMs: 35.6,
    Before: 'Allowed',
    SystemAt: '2026-12-27T00:37:03.1912948Z',
    SystemMs: 9.6,
    AfterAt: '2026-12-27T00:37:03.2008958Z',
    AfterMs: 36.4,
    After: 'Allowed',
  };

  it('becomes stages with the verdict and the time of each', () => {
    const call = readCall({ ...row, ...checks });
    const about = { server: 'contoso-hr-and-crm', tool: 'create_case', outcome: 'ok', person: { id: 'p1' } };
    expect(call).toMatchObject(about);
    expect(call.stages.map((s) => [s.id, s.from, s.ms, s.verdict])).toEqual([
      ['gateway', 0, 20, ''],
      ['before', 20, 36, 'allowed'],
      ['system', 66, 10, ''],
      ['after', 75, 36, 'allowed'],
    ]);
  });

  it.each([
    ['a tool nobody approved', { Http: 400, Tool: 'hr_book_leave', Error: 'x.McpUnknownToolException' }, 'approved'],
    ['a paused connection', { Http: 403, Tool: '' }, 'paused'],
    ['too many calls', { Http: 429, Tool: '', Named: 'hr_book_leave' }, 'Too many'],
    ['a system that keeps failing', { Http: 503, Tool: 'hr_book_leave', Error: 'x.McpEndpointException' }, 'failed'],
    ['a verdict against it', { ...checks, Before: 'Denied' }, 'A rule in Defender'],
  ])('says that %s was stopped, and why', (_, change, reason) => {
    const call = readCall({ ...row, ...change });
    expect(call.outcome).toBe('stopped');
    expect(call.reason).toContain(reason);
    expect(call.tool).not.toContain('hr_');
  });

  it('separates a system that failed from a call that was stopped', () => {
    expect(readCall({ ...row, ...checks, Error: 'tool_error' }).outcome).toBe('failed');
  });

  it('is one of many: the totals count every call, also those that are not listed', () => {
    const counted = { Route: row.Route, At: '2026-12-27T00:00:00Z', Http: 200, Error: '', Before: '', After: '' };
    const log = readCalls([
      { ...row, ...checks, Count: null },
      { ...counted, Before: 'Allowed', After: 'Allowed', Count: 900 },
      { ...counted, Http: 400, Error: 'x.McpUnknownToolException', Count: 80 },
      { ...counted, Before: 'Denied', Count: 7 },
      { ...counted, Error: 'tool_error', Count: 3 },
    ]);
    expect(log.latest.map((c) => c.id)).toEqual(['t1']);
    expect(log.totals.map((t) => [t.server, t.outcome, t.count])).toEqual([
      ['contoso-hr-and-crm', 'ok', 900],
      ['contoso-hr-and-crm', 'stopped', 80],
      ['contoso-hr-and-crm', 'stopped', 7],
      ['contoso-hr-and-crm', 'failed', 3],
    ]);
  });
});

it('reads an audit record whatever fields it has', () => {
  const full = readRecord({
    id: '1',
    createdDateTime: '2026-12-26T10:00:00Z',
    userPrincipalName: 'adele@contoso.com',
    operation: 'CopilotInteraction',
    auditData: {
      CopilotEventData: {
        AppHost: 'Cowork',
        AISystemPlugin: [
          { Id: 'p1', Name: 'Employee desk' },
          { Id: 'p1', Name: 'Employee desk' },
        ],
        AccessedResources: [{ Name: 'Plan.docx', SensitivityLabelId: 'l' }],
      },
    },
  });
  expect(full).toMatchObject({
    app: 'Cowork',
    plugins: ['Employee desk'],
    resources: [{ name: 'Plan.docx', label: 'l' }],
  });
  expect(readRecord({})).toMatchObject({ plugins: [], resources: [], tools: [], asked: [], person: '', error: '' });
});

it('reads from an audit record which tools ran, what the person allowed, and why a call failed', () => {
  // Shaped like the records of Cowork and of the Agent 365 Gateway in a real tenant.
  const answer = readRecord({
    operation: 'CopilotInteraction',
    auditData: {
      CopilotEventData: {
        AISystemPlugin: [{ Name: 'mcp__hr-and-crm__book_leave' }, { Name: 'BingWebSearch' }],
        AccessedResources: [
          { Name: 'hr-and-crm/book_leave', Type: 'approvalRequested' },
          { Name: 'hr-and-crm/book_leave', Type: 'approvalGrantedOnce' },
          { Name: 'Plan.docx', Type: 'File' },
        ],
      },
    },
  });
  const tool = { server: 'hr-and-crm', tool: 'book_leave' };
  expect(answer).toMatchObject({ tools: [tool], plugins: ['BingWebSearch'], error: '' });
  expect(answer.resources.map((r) => r.name)).toEqual(['Plan.docx']);
  expect(answer.asked).toEqual([
    { ...tool, answer: 'open' },
    { ...tool, answer: 'once' },
  ]);

  // Outside of Cowork, a tool is the end of an ID, and the name says that it is a connector.
  const chat = readRecord({
    operation: 'CopilotInteraction',
    auditData: {
      CopilotEventData: {
        AppHost: 'ThirdPartyCopilot',
        ConversationId: '9dc8817b',
        AISystemPlugin: [
          { Name: 'BuiltIn', Id: 'BingWebSearch' },
          { Name: 'FederatedConnector_Contoso HR and CRM', Id: 'b829' },
          { Name: 'FederatedConnector_Contoso HR and CRM', Id: 'b829.contoso_list_my_cases' },
        ],
        Messages: [{ isPrompt: true, JailbreakDetected: true }, { isPrompt: false }],
      },
    },
  });
  expect(chat).toMatchObject({
    plugins: ['Contoso HR and CRM'],
    tools: [{ server: 'Contoso HR and CRM', tool: 'contoso_list_my_cases' }],
    conversation: '9dc8817b',
    tricked: true,
  });
  expect(answer).toMatchObject({ conversation: '', tricked: false });

  const call = readRecord({
    operation: 'ExecuteToolByGateway',
    auditData: { ToolServerName: 'ext_hr', ToolName: 'book_leave', ErrorMessage: 'No such day.' },
  });
  expect(call).toMatchObject({ tools: [{ server: 'ext_hr', tool: 'book_leave' }], error: 'No such day.' });
});
