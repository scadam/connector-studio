import { describe, expect, it } from 'vitest';
import {
  approvalStatus,
  builtUrl,
  calledByCopilot,
  checkConnection,
  compileApim,
  compileToolServer,
  type Connection,
  type ControlId,
  controlsOf,
  controlsOn,
  DATA_POLICY,
  describeFlow,
  editedParts,
  previewsOf,
  readDenial,
  readRefusal,
  readyUrl,
  recommendPaths,
  redact,
  Rules,
  securityHash,
  shorten,
  toolServerUrl,
  unfitFor,
  upgrade,
  watchOf,
} from '../src/index.ts';
import { apigee, azure, connection, EXPENSES, input, readTool, writeTool } from './fixtures.ts';

const rules = Rules.parse({});
const exchange = { applicationId: 'app', identityClientId: 'identity' };

describe('compileToolServer', () => {
  it('publishes exactly the approved tools, passes the person on and fails closed', () => {
    const { properties } = compileToolServer(connection(), { mode: 'live', exchange });
    expect(properties.allowList).toEqual(['contoso_find_records', 'contoso_update_record']);
    expect(properties.endpoints[0]).toMatchObject({
      mode: 'failClosed',
      authentication: { oauth2: { tokenExchange: { profile: 'entraOnBehalfOf', scopes: ['api://app/Tools.Access'] } } },
    });
    expect(properties.policies.map((p) => p.type)).toEqual(['requestRateLimit', 'toolThreatProtection']);
  });

  it('leaves out tools that are off or on hold, and never uses a wildcard', () => {
    const tools = [
      { ...readTool, held: true },
      { ...writeTool, enabled: false },
    ];
    expect(compileToolServer(connection({ tools }), { mode: 'live', exchange }).properties.allowList).toEqual([]);
  });

  it('lists everything and runs nothing in inspection mode', () => {
    const { properties } = compileToolServer(connection(), { mode: 'inspect', exchange });
    expect(properties.allowList).toEqual(['*']);
    expect(properties.blockList).toEqual(['*']);
  });

  it('refuses to publish without the identity app, and hides keys on screen', () => {
    expect(() => compileToolServer(connection(), { mode: 'live' })).toThrow(/identities/);
    const keyed = connection({
      signIn: { ...input().signIn, kind: 'api-key', keys: [{ name: 'x-api-key', format: '{}', asks: ['API key'] }] },
    });
    expect(() => compileToolServer(keyed, { mode: 'live' })).toThrow(/API key/);
    const body = compileToolServer(keyed, { mode: 'live', secret: 'p@ss' });
    expect(JSON.stringify(body)).toContain('p@ss');
    expect(JSON.stringify(redact(body))).not.toContain('p@ss');
  });
});

describe('a REST API behind a gateway', () => {
  const rest = (headers: { name: string; value: string }[]) =>
    connection({
      system: { ...input().system, kind: 'openapi' },
      signIn: { ...input().signIn, kind: 'none', headers },
    });
  const sent = (c: Connection) =>
    compileToolServer(c, { mode: 'live', spec: '{}' }).properties.endpoints[0]?.authentication as object | undefined;

  it('always hears who is calling, because some APIs turn away everybody who does not say', () => {
    expect(sent(rest([]))).toEqual({ headers: [{ name: 'User-Agent', value: 'Copilot-Connector-Studio/1.0' }] });
    const own = [{ name: 'user-agent', value: 'Contoso admin@contoso.com' }];
    expect(sent(rest(own))).toEqual({ headers: own });
    expect(sent(connection({ signIn: { ...input().signIn, kind: 'none' } }))).toBeUndefined();
  });

  it('gets no header that API Management would run as a program', () => {
    expect(() => rest([{ name: 'x', value: '@(context.Request.Url)' }])).toThrow(/can't contain/);
    expect(() => rest([{ name: 'x', value: '{{password}}' }])).toThrow(/can't contain/);
    expect(() => rest([{ name: '@(1)', value: 'x' }])).toThrow(/letters/);
  });
});

describe('API Management', () => {
  const service = {
    serviceId: '/subscriptions/s/resourceGroups/rg/providers/Microsoft.ApiManagement/service/apim',
    tenantId: 'tenant',
    audience: 'aud',
    scope: 'Tools.Call',
    identityClientId: 'identity',
    holders: ['group-1'],
  };
  const instance = (tier: string) => ({
    ...azure,
    kind: 'api-management' as const,
    tier,
    hostname: 'apim.azure-api.net',
    server: 'prices',
  });
  const open = (kind: 'openapi' | 'mcp', more: Parameters<typeof connection>[0] = {}) =>
    connection({
      signIn: { ...input().signIn, kind: 'none' },
      gateway: instance('StandardV2'),
      system: { ...input().system, kind, url: 'https://prices.example.com/mcp' },
      ...more,
    });
  const policyOf = (body: Record<string, unknown> = {}) => (body.properties as { value: string }).value;

  it('imports the REST API first, then exposes only the approved operations', () => {
    const resources = compileApim(open('openapi'), { ...service, spec: '{}' });
    expect(resources.map((r) => r.path)).toEqual([
      '/apis/prices-rest',
      '/apis/prices-rest/policies/policy',
      '/apis/prices',
      '/apis/prices/policies/policy',
    ]);
    expect(resources[2]?.body.properties).toMatchObject({
      mcpTools: [{ name: 'find_records' }, { name: 'update_record' }],
    });
    expect(toolServerUrl(open('openapi'))).toBe('https://apim.azure-api.net/prices/mcp');
  });

  it("checks the person's token at both hops, and the system never gets it", () => {
    const [, inner, , outer] = compileApim(open('openapi'), { ...service, spec: '{}' });
    expect(policyOf(inner?.body)).toMatch(/validate-azure-ad-token[\s\S]*name="Authorization" exists-action="delete"/);
    expect(policyOf(inner?.body)).toMatch(/name="User-Agent"[^>]*><value>Copilot-Connector-Studio/);
    expect(policyOf(outer?.body)).toContain('validate-azure-ad-token');
    // The inner API needs the token as well, so the outer one has to leave it in place.
    expect(policyOf(outer?.body)).not.toContain('name="Authorization"');
  });

  it('passes calls on to an MCP server, and refuses the tools that nobody approved', () => {
    const c = open('mcp', { tools: [readTool, { ...writeTool, enabled: false }] });
    const [backend, api, policy] = compileApim(c, service);
    expect(backend?.body.properties).toMatchObject({ url: 'https://prices.example.com/mcp' });
    expect(api?.body.properties).toMatchObject({ type: 'mcp', backendId: 'prices' });
    expect(policyOf(policy?.body)).toContain('new string[] { "find_records" }');
    expect(policyOf(policy?.body)).toContain('name="Authorization" exists-action="delete"');
    expect(toolServerUrl(c)).toBe('https://apim.azure-api.net/prices');
  });

  it("won't let a tool's name or a setting become part of the program in a policy", () => {
    expect(() => open('mcp', { tools: [{ ...readTool, name: 'x" }; return true; //' }] })).toThrow(/Tool names use/);
    const [, , policy] = compileApim(open('mcp'), { ...service, scope: '"><evil/>' });
    expect(policyOf(policy?.body)).not.toContain('<evil/>');
  });

  it('counts calls for each connection, because the same key would share its count with all others', () => {
    const [, , policy] = compileApim(open('mcp'), service);
    expect(policyOf(policy?.body)).toContain('counter-key="@("prices/" + ((Jwt)');
  });

  it('lets only the chosen people in, and takes tools that nobody approved off the list too', () => {
    const [, , policy] = compileApim(open('mcp'), service);
    const [inbound, outbound] = policyOf(policy?.body).split('<outbound>');
    expect(inbound).toMatch(/"groups"\)[\s\S]*new string\[\] \{ "group-1" \}[\s\S]*code="403"/);
    expect(outbound).toMatch(/"tools\/list"[\s\S]*new string\[\] \{ "find_records", "update_record" \}/);
  });

  it('signs in to a system as the person, without a stored secret, and says who called it', () => {
    const [, , policy] = compileApim(open('mcp', { signIn: input().signIn }), service);
    const rules = policyOf(policy?.body);
    expect(rules).toContain(
      '<authentication-managed-identity resource="api://AzureADTokenExchange" client-id="identity"',
    );
    expect(rules).toMatch(/requested_token_use=on_behalf_of&client_id=aud&.*scope=api%3A%2F%2Fapp%2FTools\.Access/);
    expect(rules).not.toContain('client_secret');
    expect(rules).toContain('<value>apim.azure-api.net/prices</value>');
    expect(rules).not.toContain('name="Authorization" exists-action="delete"');
  });

  it('is a plain way through on the Consumption tier, and never open without its rules', () => {
    const c = open('mcp', { gateway: instance('Consumption') });
    const resources = compileApim(c, service);
    expect(resources.map((r) => r.path)).toEqual([
      '/apis/prices',
      '/apis/prices/policies/policy',
      '/apis/prices/operations/post',
      '/apis/prices/operations/get',
      '/apis/prices/operations/delete',
    ]);
    expect(resources[0]?.body.properties).toMatchObject({ serviceUrl: 'https://prices.example.com/mcp' });
    expect(resources[0]?.body.properties).not.toHaveProperty('type');
    // That tier refuses a policy with a limit for each person.
    expect(policyOf(resources[1]?.body)).not.toContain('rate-limit');
    expect(toolServerUrl(c)).toBe('https://apim.azure-api.net/prices');
  });

  it("refuses what an instance can't do, before anything is made", () => {
    const keyed = { ...input().signIn, kind: 'api-key' as const };
    expect(() => compileApim(open('mcp', { signIn: keyed }), service)).toThrow(/without a sign-in/);
    const simple = instance('Consumption');
    expect(() => compileApim(open('openapi', { gateway: simple }), { ...service, spec: '{}' })).toThrow(/REST API/);
    const inside = { system: { ...input().system, reachable: 'private' as const }, signIn: input().signIn };
    expect(unfitFor(simple, inside)).toMatch(/private network/);
    expect(unfitFor(instance('Premium'), inside)).toBe('');
  });

  it("won't take a host name that API Management would run as a program", () => {
    expect(() => open('mcp', { gateway: { ...instance('Premium'), hostname: '@(1)' } })).toThrow(/host name/);
  });
});

describe('recommendPaths', () => {
  const best = (overrides: Parameters<typeof input>[0]) => recommendPaths(input(overrides), rules)[0]?.path;
  const system = input().system;
  const signIn = input().signIn;

  it.each([
    ['a work account system', {}, 'gateway'],
    [
      'a REST API',
      { system: { ...system, kind: 'openapi' as const }, signIn: { ...signIn, kind: 'none' as const } },
      'gateway',
    ],
    ['a private system', { system: { ...system, reachable: 'private' as const } }, 'gateway'],
    [
      'public read-only information',
      {
        signIn: { ...signIn, kind: 'none' as const },
        tools: [readTool],
        business: { ...input().business, dataClass: 'public' as const },
      },
      'direct',
    ],
    [
      "a supplier's own sign-in, read-only",
      {
        signIn: { ...signIn, kind: 'oauth-dynamic' as const },
        tools: [readTool],
        business: { ...input().business, dataClass: 'general' as const },
      },
      'direct',
    ],
  ])('%s', (_, overrides, expected) => expect(best(overrides)).toBe(expected));

  it('rules out every preview when an organization allows released features only', () => {
    const strict = { ...rules, releasedOnly: true };
    const fit = (path: string, overrides = {}) =>
      recommendPaths(input(overrides), strict).find((a) => a.path === path)?.fit;
    expect(fit('managed')).toBe('no');
    // An Azure gateway's way into a private network is a preview as well.
    expect(fit('gateway', { system: { ...system, reachable: 'private' as const } })).toBe('no');
    expect(fit('gateway')).toBe('best');
  });

  it('explains why a path is ruled out by policy', () => {
    const direct = recommendPaths(input(), rules).find((a) => a.path === 'direct');
    expect(direct).toMatchObject({ fit: 'no' });
    expect(direct?.reasons[0]).toContain('organization');
  });

  it.each([
    ['direct', 'internet'],
    ['managed', 'internet'],
    ['extended', 'private'],
  ] as const)('keeps tools that change data off the %s path, where nothing can stop one', (path, reachable) => {
    const business = { ...input().business, dataClass: 'general' as const };
    const fit = (tools: (typeof readTool)[], gatewayForChanges = true) =>
      recommendPaths(input({ tools, business, system: { ...system, reachable } }), {
        ...rules,
        gatewayForChanges,
      }).find((a) => a.path === path)?.fit;
    expect(fit([readTool])).not.toBe('no');
    expect(fit([readTool, writeTool])).toBe('no');
    expect(fit([readTool, writeTool], false)).not.toBe('no');
  });

  it('offers confidential data no path on which Purview cannot check the calls', () => {
    const usable = (purviewForConfidential: boolean) =>
      recommendPaths(input({ tools: [readTool] }), { ...rules, purviewForConfidential })
        .filter((a) => a.fit !== 'no')
        .map((a) => a.path);
    expect(usable(true)).toEqual(['gateway', 'registered']);
    expect(usable(false)).toContain('direct');
  });

  it("keeps a sign-in of each person at the supplier away from Azure's gateways, which can't pass it on", () => {
    const fits = (kind: 'oauth' | 'oauth-dynamic', registered: boolean) =>
      Object.fromEntries(
        recommendPaths(
          input({
            signIn: { ...signIn, kind },
            tools: [readTool],
            business: { ...input().business, dataClass: 'general' },
          }),
          rules,
          registered,
        ).map((a) => [a.path, a.fit]),
      );
    expect(fits('oauth-dynamic', true)).toMatchObject({ direct: 'best', registered: 'no', gateway: 'possible' });
    expect(fits('oauth-dynamic', false)).toMatchObject({ direct: 'best', registered: 'no', gateway: 'no' });
    // An app of the customer's own can sign in for everyone.
    expect(fits('oauth', true)).toMatchObject({ direct: 'best', registered: 'good' });
  });

  it('puts an Azure gateway on the path that it is really on', () => {
    const order = (registered: boolean | null) => recommendPaths(input(), rules, registered).map((a) => a.path);
    expect(order(true)[0]).toBe('registered');
    expect(order(false)[0]).toBe('gateway');
    // With all of them registered, the other path is for another vendor's gateway, which Purview can't read.
    const other = recommendPaths(input(), rules, true).find((a) => a.path === 'gateway');
    expect(other).toMatchObject({ fit: 'no', reasons: [expect.stringContaining('Azure AI Gateway')] });
  });

  it('uses API Management in an older tier for the second path, because Agent 365 takes in none of those', () => {
    const older = { ...azure, kind: 'api-management' as const, tier: 'Consumption' };
    const general = { ...input().business, dataClass: 'general' as const };
    const second = (o: Parameters<typeof input>[0], spare: typeof older | null) =>
      recommendPaths(input({ business: general, gateway: null, ...o }), rules, true, spare).find(
        (a) => a.path === 'gateway',
      )!;
    expect(second({}, older)).toMatchObject({
      reasons: [expect.stringContaining('tier'), expect.anything(), expect.anything()],
    });
    expect(second({}, null).reasons[0]).toContain('another vendor');
    // What was chosen counts, and it can't have what that tier doesn't do.
    expect(second({ gateway: older }, null).fit).not.toBe('no');
    expect(second({ gateway: older, system: { ...system, kind: 'openapi' } }, null)).toMatchObject({ fit: 'no' });
    const registered = recommendPaths(input({ business: general, gateway: older }), rules, true);
    expect(registered[0]?.path).toBe('registered');
  });

  it('offers only its own two paths for a system that Agent 365 knows, also when it changes data', () => {
    const known = { system: { ...system, url: EXPENSES, reachable: 'unknown' as const } };
    const usable = (dataClass: 'general' | 'confidential') =>
      recommendPaths(input({ ...known, business: { ...input().business, dataClass } }), rules)
        .filter((a) => a.fit !== 'no')
        .map((a) => a.path);
    expect(usable('general')).toEqual(['managed', 'extended']);
    expect(usable('confidential')).toEqual([]);
  });
});

describe('approval', () => {
  it('survives a rewording but not a new tool, a wider audience or a weaker check', () => {
    const c = connection();
    const at = new Date('2027-01-01');
    expect(approvalStatus(c, at)).toBe('valid');
    expect(approvalStatus({ ...c, description: 'Better words for the same thing.' }, at)).toBe('valid');
    expect(approvalStatus({ ...c, tools: [...c.tools, { ...writeTool, name: 'send_mail' }] }, at)).toBe('changed');
    expect(approvalStatus({ ...c, audience: { kind: 'everyone', groups: [] } }, at)).toBe('changed');
    expect(approvalStatus({ ...c, protection: { ...c.protection, purview: 'off' } }, at)).toBe('changed');
    expect(approvalStatus(c, new Date('2028-01-01'))).toBe('expired');
  });

  it('ignores the order of scopes and tools', () => {
    const c = input();
    expect(securityHash({ ...c, tools: [...c.tools].reverse() })).toBe(securityHash(c));
  });

  it('outlives the old names of the paths, and a gateway that gets registered later', () => {
    // What the Studio worked out for this very connection while "private" was a path of its own.
    const before = 'eb6aabd397045551b96c5ba2ede12eaf11177893364176337edf5823645d6c54';
    const stored = { ...input({ system: { ...input().system, reachable: 'private' } }), path: 'private' };
    const now = upgrade(stored) as unknown as Connection;
    expect(now).toMatchObject({ path: 'gateway', system: { reachable: 'private' } });
    expect(securityHash(now)).toBe(before);
    expect(securityHash({ ...now, path: 'registered' })).toBe(before);
    // A sign-in used to know only the name of its header.
    const keyed = upgrade({ signIn: { kind: 'api-key', headerName: 'x-key' } });
    expect(keyed).toMatchObject({ signIn: { keys: [{ name: 'x-key', format: '{}' }], headers: [] } });
    // A system that moves out of the private network is another matter.
    expect(securityHash({ ...now, system: { ...now.system, reachable: 'internet' } })).not.toBe(before);
  });
});

describe('checkConnection', () => {
  const stops = (overrides: Parameters<typeof input>[0], r = rules) =>
    checkConnection(input(overrides), r)
      .filter((c) => c.level === 'stop')
      .map((c) => c.id);

  it('passes a complete connection', () => expect(stops({})).toEqual([]));

  it('stops confidential data that Purview cannot check', () => {
    expect(stops({ protection: { ...input().protection, purview: 'off' } })).toContain('purview');
    expect(stops({ gateway: { ...azure, kind: 'api-management' } })).toContain('purview');
  });

  it('takes only gateways as registered that Agent 365 can take', () => {
    const open = { path: 'registered' as const, business: { ...input().business, dataClass: 'general' as const } };
    expect(stops({ ...open, gateway: apigee })).toEqual(['gateway']);
    expect(stops({ ...open, gateway: { kind: 'other', product: 'litellm' } })).toEqual([]);
    const apim = (tier: string) => ({ ...azure, kind: 'api-management' as const, tier });
    expect([stops({ ...open, gateway: apim('BasicV2') }), stops({ ...open, gateway: apim('Premium') })]).toEqual([
      [],
      ['gateway'],
    ]);
  });

  it("says that the Consumption tier can't limit what each person asks", () => {
    const business = { ...input().business, dataClass: 'general' as const };
    const limit = (tier: string, callsPerMinute: number) =>
      checkConnection(
        input({
          business,
          gateway: { ...azure, kind: 'api-management', tier },
          protection: { ...input().protection, purview: 'off', callsPerMinute },
        }),
        rules,
      ).find((c) => c.id === 'limit')?.title;
    expect([limit('Consumption', 0), limit('Premium', 0), limit('Premium', 60)]).toEqual([
      'No limit for each person',
      'No limit on requests',
      undefined,
    ]);
  });

  it('stops an unfinished connection and says which parts are missing', () => {
    expect(
      stops({
        tools: [],
        gateway: null,
        business: { ...input().business, owner: null, purpose: '', dataClass: null },
        audience: { kind: 'everyone', groups: [] },
      }),
    ).toEqual(expect.arrayContaining(['gateway', 'tools', 'owner', 'purpose', 'audience', 'data']));
  });

  it('lets a system pass whose tools nobody can see without its supplier, but says so', () => {
    const open = {
      path: 'direct' as const,
      tools: [],
      signIn: { ...input().signIn, kind: 'oauth-dynamic' as const },
      business: { ...input().business, dataClass: 'general' as const },
    };
    const about = (o: object, r = rules) => checkConnection(input({ ...open, ...o }), r).find((k) => k.id === 'tools');
    expect(about({})).toMatchObject({ level: 'warn', title: 'Nobody knows its tools' });
    // Once somebody has read them, or where a gateway offers only what is approved, people have to choose.
    expect(about({ tools: [{ ...readTool, enabled: false }] })?.level).toBe('stop');
    expect(about({ path: 'gateway' })?.level).toBe('stop');
    expect(about({}, { ...rules, approvedOnly: true })?.level).toBe('stop');
  });

  it('applies the rule against destructive tools', () => {
    const tools = [{ ...writeTool, access: 'destructive' as const }];
    expect(stops({ tools })).not.toContain('destructive');
    expect(stops({ tools }, { ...rules, noDestructive: true })).toContain('destructive');
  });

  it('says that tools stay reachable where no gateway hides them', () => {
    const tools = [readTool, { ...writeTool, enabled: false }];
    const open = (path: 'gateway' | 'extended') =>
      checkConnection(input({ path, tools }), rules).find((c) => c.id === 'open-tools');
    expect(open('gateway')).toBeUndefined();
    expect(open('extended')).toMatchObject({
      level: 'warn',
      title: 'Copilot can reach 1 unapproved tool',
      detail: 'No gateway hides tools on this path. 1 can change data.',
    });
  });

  it('can insist that nothing unapproved is within reach, except in a demo', () => {
    const strict = { ...rules, approvedOnly: true };
    const c = { path: 'direct' as const, tools: [readTool, { ...writeTool, enabled: false }], demo: '' };
    const business = { ...input().business, dataClass: 'general' as const };
    const direct = (o: object, r = strict) =>
      recommendPaths(input({ ...c, business, ...o }), r).find((a) => a.path === 'direct')?.fit;
    expect(stops({ ...c, business }, strict)).toEqual(['path', 'open-tools']);
    expect(direct({})).toBe('no');
    expect(direct({ tools: [readTool] })).not.toBe('no');
    expect(direct({}, rules)).not.toBe('no');
    expect(stops({ ...c, business, demo: 'workday' }, strict)).toEqual([]);
    expect(stops({ tools: c.tools }, strict)).toEqual([]);
  });

  it('never calls one shared account fine, nor a relabeled tool harmless', () => {
    const found = (o: Parameters<typeof input>[0], id: string) =>
      checkConnection(input(o), rules).find((k) => k.id === id);
    const signIn = (kind: 'api-key' | 'none') => ({ signIn: { ...input().signIn, kind } });
    const open = { business: { ...input().business, dataClass: 'public' as const } };
    expect(found({}, 'sign-in')?.level).toBe('ok');
    expect(found(signIn('api-key'), 'sign-in')?.level).toBe('warn');
    expect([found(signIn('none'), 'sign-in')?.level, found({ ...signIn('none'), ...open }, 'sign-in')?.level]).toEqual([
      'warn',
      'ok',
    ]);

    const relabeled = { ...writeTool, stated: '' as const, access: 'read' as const, accessFrom: 'person' as const };
    expect(found({ tools: [relabeled] }, 'relabeled')).toMatchObject({
      level: 'warn',
      title: 'Relabeled by its maker: Update record',
    });
    expect(found({}, 'relabeled')).toBeUndefined();
  });

  it('says when somebody refused the very same tool on another connection', () => {
    const other = (tool: object) =>
      connection({
        id: '40000000-0000-4000-8000-000000000099',
        displayName: 'Older one',
        tools: [{ ...readTool, enabled: false, ...tool }],
      });
    const warned = (o: Connection) => checkConnection(input(), rules, [o]).find((k) => k.id === 'refused');
    expect(warned(other({ mark: 'refused' }))).toMatchObject({
      level: 'warn',
      title: 'Somebody refused Find records',
      detail: expect.stringContaining('Older one'),
    });
    expect(warned(other({}))).toBeUndefined();
    // Another version of a tool is another tool.
    expect(warned(other({ mark: 'refused', fingerprint: 'other' }))).toBeUndefined();
  });
});

describe('describeFlow', () => {
  it('names the system at the end of the route, not the route again', () => {
    const last = (displayName: string) => describeFlow(input({ displayName })).nodes.at(-1)?.label;
    expect(last('Contoso HR and CRM (private)')).toBe('Contoso HR and CRM');
    expect(last('Payroll')).toBe('Payroll');
    expect(last('(odd)')).toBe('(odd)');
  });

  it('is honest about who the system sees', () => {
    expect(describeFlow(input()).identity.who).toBe('person');
    expect(describeFlow(input({ signIn: { ...input().signIn, kind: 'api-key' } })).identity.who).toBe('shared');
    expect(describeFlow(input({ signIn: { ...input().signIn, kind: 'none' } })).identity.who).toBe('nobody');
  });

  it('shows the Purview check only where one happens', () => {
    const has = (o: Parameters<typeof input>[0]) => describeFlow(input(o)).nodes.some((n) => n.id === 'purview');
    expect(has({})).toBe(true);
    expect(has({ path: 'direct' })).toBe(false);
    expect(has({ gateway: { ...azure, kind: 'api-management' } })).toBe(false);
    expect(has({ gateway: apigee })).toBe(false);
    // The Agent 365 Gateway asks Defender about a system that is registered there, and only about that.
    expect(has({ path: 'managed', system: { ...input().system, url: EXPENSES } })).toBe(true);
    expect(has({ path: 'managed' })).toBe(false);
  });

  it('agrees with what the page says Copilot calls', () => {
    expect(calledByCopilot(connection())).toContain('ai.gateway.azure.com');
    expect(calledByCopilot(connection({ path: 'managed' }))).toContain("Microsoft's connector service");
    expect(calledByCopilot(connection({ path: 'managed', deployed: null }))).toBe('Not published yet');
  });
});

describe('watchOf', () => {
  const { protection, system } = input();
  const watch = (o: Parameters<typeof input>[0]) => {
    const { calls, stops } = watchOf(input(o));
    return [calls.has, stops.has];
  };

  it('never calls a recorded finding a stopped one, and sees no single call where nobody keeps it', () => {
    expect(watch({})).toEqual(['yes', 'partly']);
    expect(watchOf(input()).stops.why).toContain('until you add a rule in Defender');
    expect(watch({ protection: { ...protection, purview: 'results' } })).toEqual(['partly', 'partly']);
    expect(watch({ protection: { ...protection, purview: 'off' } })).toEqual(['no', 'partly']);
    expect(watch({ gateway: { ...azure, kind: 'api-management' } })).toEqual(['no', 'partly']);
    expect(watch({ gateway: apigee })).toEqual(['partly', 'partly']);
    expect(watch({ path: 'managed', system: { ...system, url: EXPENSES } })).toEqual(['yes', 'partly']);
    // Purview still learns which tools Copilot used.
    for (const path of ['direct', 'managed', 'extended'] as const) expect(watch({ path })).toEqual(['partly', 'no']);
  });

  it('names the parts that are still a preview', () => {
    expect(previewsOf(input())).toEqual(['the Purview and Defender checks']);
    expect(previewsOf(input({ path: 'direct' }))).toEqual([]);
    expect(previewsOf(input({ path: 'registered', system: { ...system, reachable: 'private' } }))).toEqual([
      'what Agent 365 adds',
      "the gateway's way into your network",
      'the Purview and Defender checks',
    ]);
  });
});

it('shortens a text to whole words', () => {
  expect(shorten('Look after a team: time off, approvals and pay', 30)).toBe('Look after a team: time off…');
  expect(shorten('Short enough', 30)).toBe('Short enough');
  expect(shorten('Donaudampfschifffahrt', 10)).toBe('Donaudamp…');
});

it('says which parts of a connection somebody edited', () => {
  const before = input();
  expect(editedParts(before, before)).toBe('');
  const tools = before.tools.map((t) => ({ ...t, enabled: false }));
  expect(editedParts(before, { ...before, tools, audience: { kind: 'everyone', groups: [] } })).toBe(
    'tools and people',
  );
});

describe('controlsOf', () => {
  const has = (o: Parameters<typeof input>[0], id: ControlId) => controlsOf(input(o))[id].has;
  const signIn = (kind: 'api-key' | 'none') => ({ ...input().signIn, kind });
  const { protection } = input();

  it("doesn't promise an identity that the system never gets", () => {
    expect(has({}, 'person')).toBe('yes');
    expect(has({ signIn: signIn('api-key') }, 'person')).toBe('no');
    expect(has({ signIn: signIn('none') }, 'person')).toBe('moot');
  });

  it('says what is in place, not what the path could do', () => {
    expect([has({}, 'threats'), has({}, 'limit')]).toEqual(['yes', 'yes']);
    expect(has({ protection: { ...protection, purview: 'off' } }, 'threats')).toBe('no');
    expect(has({ protection: { ...protection, purview: 'arguments' } }, 'content')).toBe('partly');
    expect(has({ protection: { ...protection, callsPerMinute: 0 } }, 'limit')).toBe('no');
    expect(has({ gateway: { ...azure, kind: 'api-management' } }, 'threats')).toBe('no');
  });

  it("doesn't promise what the Consumption tier of API Management lacks", () => {
    const answer = (tier: string, id: ControlId) =>
      controlsOf(input({ gateway: { ...azure, kind: 'api-management', tier } }))[id];
    expect([answer('Consumption', 'limit').has, answer('Consumption', 'calls').text]).toEqual([
      'no',
      'If you add a log',
    ]);
    expect([answer('BasicV2', 'limit').has, answer('BasicV2', 'calls').text]).toEqual(['yes', "Gateway's log"]);
  });

  it('tells a system that an administrator approved from one that WIQD connected', () => {
    const answers = (url: string) =>
      (['approval', 'calls', 'tool', 'threats'] as const).map((id) =>
        has({ path: 'managed', system: { ...input().system, url } }, id),
      );
    expect(answers(EXPENSES)).toEqual(['yes', 'yes', 'yes', 'yes']);
    // The calls of a connection that WIQD made pass by the gateway that records and checks.
    expect(answers('https://ess.example.com/mcp')).toEqual(['no', 'no', 'no', 'no']);
    // Microsoft names servers of one's own for Defender's check, and not the ready-made ones.
    expect(answers(readyUrl('mcp_SalesforceServer'))).toEqual(['partly', 'yes', 'unknown', 'unknown']);
    expect(answers(builtUrl('Default-1', 'new_studio_visit'))).toEqual(['yes', 'yes', 'yes', 'yes']);
  });
});

describe('controlsOn', () => {
  /** The paths and gateways on which the answer is a full yes. */
  const full = (id: ControlId) => [
    ...(['direct', 'managed', 'extended'] as const).filter((p) => controlsOn(p)[id].has === 'yes'),
    ...(['gateway', 'registered'] as const).flatMap((p) =>
      (['ai-gateway', 'api-management', 'other'] as const)
        .filter((kind) => controlsOn(p, kind)[id].has === 'yes')
        .map((kind) => `${p} ${kind}`),
    ),
  ];

  it.each([
    ['calls', ['managed', 'extended', 'gateway ai-gateway', 'registered ai-gateway']],
    ['threats', ['managed', 'extended', 'gateway ai-gateway', 'registered ai-gateway']],
    ['content', ['gateway ai-gateway', 'registered ai-gateway']],
    ['tool', ['managed', 'extended', 'registered ai-gateway']],
    ['approval', ['managed', 'extended']],
  ] as const)('promises "%s" only where Microsoft documents it', (id, where) => expect(full(id)).toEqual(where));

  it('names a source for everything that Microsoft has to keep', () => {
    for (const path of ['direct', 'managed', 'extended'] as const) {
      const claims = Object.entries(controlsOn(path)).filter(([id, c]) => c.has === 'yes' && id !== 'person');
      expect(claims.filter(([, c]) => !c.source).map(([id]) => id)).toEqual([]);
    }
  });
});

it('explains why the gateway stopped a call', () => {
  const meta = { 'com.microsoft.azure.ai.gateway/denial': { code: 'ToolEvaluationDenied' } };
  expect(readDenial(meta)?.message).toContain('A rule in Defender');
  expect(readDenial({}, 'AccessBlockedByGateway')?.code).toBe('AccessBlockedByGateway');
  expect(readDenial({}, 'Unknown tool.')?.message).toContain('not approved');
  expect(readDenial({}, 'fine')).toBeNull();
  const blocked =
    'status code 442: Request blocked due to data loss prevention (DLP) or advanced connector policies (ACP).';
  expect(readRefusal(blocked)).toEqual({ code: DATA_POLICY, message: expect.stringContaining('A data policy') });
  expect(readRefusal('Nothing found.')).toBeNull();
});

it('points out tools that need a view which the chosen path cannot show', () => {
  const chart = { ...readTool, name: 'get_chart', view: 'opens' as const };
  const ids = (path: 'gateway' | 'direct') => checkConnection(input({ path, tools: [chart] }), rules).map((c) => c.id);
  expect(ids('gateway')).toContain('views');
  expect(ids('direct')).not.toContain('views');
  const advice = recommendPaths(input({ tools: [chart] }), rules);
  expect(advice.find((a) => a.path === 'gateway')?.cautions[0]).toContain("won't open here");
  expect(advice.find((a) => a.path === 'managed')?.cautions.join()).not.toContain('views');
});
