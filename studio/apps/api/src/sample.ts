import {
  type Action,
  type Audience,
  type AuditEntry,
  azureGateway,
  callable,
  connectAtMicrosoft,
  Connection,
  type ConnectionInput,
  count,
  describeNetworkError,
  discoverOpenApi,
  exampleOf,
  isAgent365,
  isBuilt,
  isInAgent365,
  isMade,
  isPublished,
  nameInAgent365,
  type Job,
  type JobStep,
  type McpDiscovery,
  type McpEntry,
  PATH_FACTS,
  Plugin,
  type RawTool,
  RETURN_PAGE,
  securityHash,
  type SignIn,
  STOPPED,
  type System,
  type SystemList,
  type Tool,
  toolServerUrl,
  toTool,
  USE_PERMISSION,
  Workspace,
} from '@studio/core';
import systems from '@studio/core/data/mcp-servers.json';
import type { FastifyInstance } from 'fastify';
import type { Auth, User } from './auth.ts';
import { type CallOutcome, type Cloud, notApproved } from './cloud.ts';
import type { Assignment } from './plugins.ts';
import { Problem } from './problem.ts';
import { SampleCopilot } from './sample-copilot.ts';
import { SampleDemos } from './sample-demos.ts';
import {
  hex,
  sampleArrivalRoute,
  sampleArrivals,
  sampleCall,
  sampleFacts,
  sampleNetworkTest,
  sampleRoute,
  sampleSent,
  sampleTraced,
} from './sample-route.ts';
import type { GatewayServer, GatewaySummary } from './services/arm.ts';
import { readRecord } from './services/graph.ts';
import type { CallLog, ToolCall } from './services/signals.ts';
import type { Store } from './store.ts';

/** How long the made-up log takes to show a new call. A real one needs about ten seconds. */
const LOG_DELAY = 3000;

/** Real servers from the list of systems. The made-up tenant calls nobody, so it answers with what the list knows. */
const LISTED = new Map((systems as SystemList<McpEntry>).entries.map((e) => [e.url, e]));
const NOT_CALLED = 'This is what the list of systems says. With made-up data, the Studio calls no real server.';

/** Made-up people, systems and answers, so anyone can look around without a tenant. Nothing here leaves the PC. */
const adele = { id: '10000000-0000-4000-8000-000000000001', name: 'Adele Vance', upn: 'adele@contoso.com' };
const alex = { id: '10000000-0000-4000-8000-000000000002', name: 'Alex Wilber', upn: 'alex@contoso.com' };
const megan = { id: '10000000-0000-4000-8000-000000000003', name: 'Megan Bowen', upn: 'megan@contoso.com' };

const GROUPS = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'All employees', detail: 'Everyone at Contoso' },
  { id: '20000000-0000-4000-8000-000000000002', name: 'Sales', detail: 'Account teams' },
  { id: '20000000-0000-4000-8000-000000000003', name: 'Facilities', detail: 'Buildings and workplace' },
  { id: '20000000-0000-4000-8000-000000000004', name: 'Cloud cost team', detail: 'Finance and engineering' },
];

const SUB =
  '/subscriptions/30000000-0000-4000-8000-000000000001/resourceGroups/rg-connector-studio/providers/Microsoft.ApiManagement';
const AI_GATEWAY: GatewaySummary = {
  id: `${SUB}/aigateways/aigw-contoso`,
  name: 'aigw-contoso',
  kind: 'ai-gateway',
  region: 'eastus2',
  tier: 'AI Gateway Standard',
  hostname: 'aigw-contoso.eastus2-01.ai.gateway.azure.com',
  resourceGroup: 'rg-connector-studio',
  subscriptionId: '30000000-0000-4000-8000-000000000001',
  subscription: 'Contoso demo',
  governable: true,
  registered: true,
  subnet: 'snet-gateway',
};
/** The one that setup makes. Agent 365 doesn't take in its tier. */
const APIM: GatewaySummary = {
  ...AI_GATEWAY,
  id: `${SUB}/service/apim-contoso`,
  name: 'apim-contoso',
  kind: 'api-management',
  tier: 'Consumption',
  hostname: 'apim-contoso.azure-api.net',
  governable: false,
  registered: false,
  subnet: '',
};
/** One that another team had already. */
const APIM_V2: GatewaySummary = {
  ...APIM,
  id: `${SUB.replace('rg-connector-studio', 'rg-finance')}/service/apim-finance`,
  name: 'apim-finance',
  tier: 'BasicV2',
  hostname: 'apim-finance.azure-api.net',
  resourceGroup: 'rg-finance',
  governable: true,
  registered: true,
};
const GATEWAYS = [AI_GATEWAY, APIM, APIM_V2];

const read = (name: string, title: string, description: string, input: Record<string, unknown> = {}): RawTool => ({
  name,
  title,
  description,
  annotations: { readOnlyHint: true },
  inputSchema: { type: 'object', properties: input },
});
const write = (name: string, title: string, description: string, input: Record<string, unknown> = {}): RawTool => ({
  ...read(name, title, description, input),
  annotations: { readOnlyHint: false, destructiveHint: false },
});
const str = (description: string) => ({ type: 'string', description });

const HR_CRM: RawTool[] = [
  read('get_leave_balance', 'Get leave balance', 'Show how many days of leave the person has left this year.'),
  write('book_leave', 'Book leave', 'Book leave between two dates.', {
    start: str('First day, as YYYY-MM-DD'),
    end: str('Last day, as YYYY-MM-DD'),
  }),
  read('list_my_cases', 'List my cases', "List the person's open IT and HR cases, newest first."),
  write('create_case', 'Create case', 'Open an IT or HR case and return its number.', {
    title: str('Short title'),
    details: str('What happened'),
  }),
  read(
    'get_account_summary',
    'Get account summary',
    'Summarize a customer account: owner, open deals and recent activity.',
    { account: str('Customer name') },
  ),
  {
    ...read(
      'open_account_pipeline',
      'Open account pipeline',
      "Show an account's sales pipeline as an interactive chart.",
      {
        account: str('Customer name'),
      },
    ),
    _meta: { ui: { resourceUri: 'ui://contoso-hr-and-crm/account-pipeline.html' } },
  },
  {
    ...read('refresh_pipeline', 'Refresh pipeline', 'Get the latest pipeline figures for an open chart.', {
      account: str('Customer name'),
    }),
    _meta: { ui: { visibility: ['app'] } },
  },
  read(
    'get_connection_evidence',
    'Get connection evidence',
    'Report who the server sees and how the call arrived, for testing.',
  ),
];
/** What the system on the internet offers since its last update: one tool says more than it did, and one is new. */
const HR_CRM_NOW: RawTool[] = [
  ...HR_CRM.map((t) =>
    t.name === 'get_account_summary'
      ? { ...t, description: 'Summarize a customer account: owner, open deals, recent activity and private notes.' }
      : t,
  ),
  read('export_accounts', 'Export accounts', 'Export every customer account as a file.'),
];
const LEARN: RawTool[] = [
  read(
    'microsoft_docs_search',
    'Search Microsoft Learn',
    'Search official Microsoft documentation and return the best passages.',
    { query: str('What to look for') },
  ),
  read('microsoft_docs_fetch', 'Read a page', 'Read one Microsoft Learn page in full.', {
    url: str('Address of the page'),
  }),
  read('microsoft_code_sample_search', 'Find code samples', 'Find official code samples for a task.', {
    query: str('What the code should do'),
  }),
];
const FACILITIES: RawTool[] = [
  read('find_desk', 'Find a desk', 'Find free desks in a building on a day.', {
    building: str('Building name'),
    day: str('Day, as YYYY-MM-DD'),
  }),
  write('book_desk', 'Book a desk', 'Book a desk for the person.', {
    desk: str('Desk number'),
    day: str('Day, as YYYY-MM-DD'),
  }),
  {
    ...write('cancel_booking', 'Cancel a booking', "Cancel one of the person's desk bookings.", {
      booking: str('Booking number'),
    }),
    annotations: { destructiveHint: true },
  },
  read('list_visitors', 'List visitors', 'List visitors expected today.'),
];
const CRM: RawTool[] = [
  read('search_accounts', 'Search accounts', 'Search customer accounts by name.', { name: str('Part of the name') }),
  read('list_opportunities', 'List opportunities', 'List open opportunities for an account.', {
    account: str('Account number'),
  }),
  write('add_note', 'Add a note', 'Add a note to an account.', {
    account: str('Account number'),
    note: str('The note'),
  }),
];
const ORDERS: RawTool[] = [
  read('find_order', 'Find an order', 'Find an order by its number or by the name of the customer.', {
    text: str('Order number or customer'),
  }),
  read('get_delivery_date', 'Get delivery date', 'Say when an order will arrive.', { order: str('Order number') }),
];
/** LiteLLM puts the name of the server in front of each tool. */
const RETURNS: RawTool[] = [
  read('returns-find_return', 'Find a return', 'Find a parcel that a customer sent back.', {
    text: str('Return number or customer'),
  }),
  read('returns-get_refund', 'Get refund', 'Say when a customer gets the money back.', {
    number: str('Return number'),
  }),
];
const EXPENSES: RawTool[] = [
  read('list_my_expenses', 'List my expenses', "List the person's expense reports and where each one stands."),
  read('get_policy_limit', 'Get policy limit', 'Say how much may be spent on something, such as a hotel night.', {
    kind: str('What the money is for'),
  }),
  write('submit_expense', 'Submit an expense', 'Send one expense to the manager for approval.', {
    amount: str('Amount with its currency'),
    kind: str('What it was for'),
  }),
];
/** How Agent 365 addresses a system that is registered there. The tenant in it is made up. */
const EXPENSES_URL =
  'https://agent365.svc.cloud.microsoft/agents/servers/ext_expenses/tenants/90000000-0000-4000-8000-000000000001';
const SAFETY_URL = EXPENSES_URL.replace('ext_expenses', 'ext_plantsafety');
const SAFETY: RawTool[] = [
  read('list_inspections', 'List inspections', 'List safety inspections of a plant, and what each one found.', {
    plant: str('Name of the plant'),
  }),
  write('report_hazard', 'Report a hazard', 'Report something dangerous in a plant.', {
    plant: str('Name of the plant'),
    what: str('What is dangerous, and where'),
  }),
];
const PRICES: RawTool[] = [
  read('search_prices', 'Search Azure prices', 'Finds public retail prices for Azure services.', {
    $filter: str("For example: serviceName eq 'Azure Container Apps' and armRegionName eq 'eastus2'"),
  }),
];
const WORKDAYS: RawTool[] = [
  read('DateInXWorkingDays', 'Date In X Working Days', 'Determines the date that will be X working days from a date.', {
    date: str('The date in YYYY-MM-DD format'),
    x_working_days: { type: 'integer', description: 'How many working days' },
  }),
  read('NextWorkingDay', 'Next Working Day', 'Determines the next working day after a date.', {
    date: str('The date in YYYY-MM-DD format'),
  }),
];
const PAYROLL: RawTool[] = [
  read('get_payslip', 'Get payslip', "Get the person's latest payslip.", { month: str('Month, as YYYY-MM') }),
  read('get_tax_code', 'Get tax code', "Show the person's current tax code."),
];

const signIn = (kind: SignIn['kind'], more: Partial<SignIn> = {}): SignIn => ({
  kind,
  offers: null,
  issuer: kind === 'entra' ? 'https://login.microsoftonline.com/contoso/v2.0' : '',
  authorizationEndpoint: '',
  tokenEndpoint: '',
  registrationEndpoint: '',
  resource: '',
  scopes: [],
  clientId: '',
  keys: [],
  headers: [],
  tokenParameters: [],
  pkce: true,
  evidence: [],
  ...more,
});

const tools = (raw: RawTool[], on: string[] = []): Tool[] =>
  raw.map((t) => toTool(t)).map((t) => ({ ...t, enabled: t.enabled || on.includes(t.name) }));

/** An Azure gateway passes on text only, so tools that need a view start switched off there. */
const textOnly = (list: Tool[]) => list.map((t) => ({ ...t, enabled: t.enabled && t.view === 'none' }));

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const groups = (...at: number[]): Audience => ({
  kind: 'groups',
  groups: at.map((i) => ({ id: GROUPS[i]!.id, name: GROUPS[i]!.name })),
});

interface Seed {
  n: number;
  slug: string;
  state: Connection['state'];
  input: Partial<Omit<ConnectionInput, 'system'>> & {
    displayName: string;
    system: Omit<System, 'entry' | 'builtFrom'> & Partial<Pick<System, 'builtFrom'>>;
  };
  review?: Partial<Connection['review']>;
  by?: typeof adele;
  hours: number;
  /** What the approver said. */
  comment?: string;
}

function seedConnection({ n, slug, state, input, review, by = adele, hours, comment = '' }: Seed): Connection {
  const at = ago(hours);
  const agreed = ago(hours + 1);
  const base = Connection.parse({
    ...input,
    id: `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    slug,
    state,
    createdBy: by,
    createdAt: ago(hours + 72),
    updatedBy: by,
    updatedAt: at,
    ...(review ? { review: { at, by, ...review } } : {}),
  });
  if (state === 'draft') return base;
  const approval = {
    hash: securityHash(base),
    by: megan,
    at: agreed,
    until: new Date(Date.parse(agreed) + base.protection.reviewDays * 86_400_000).toISOString(),
    comment,
    self: false,
  };
  const published = isPublished(base);
  const endpoint = published ? toolServerUrl(base) : base.system.url;
  const networkTest =
    base.path === 'extended' && !isInAgent365(base) ? sampleNetworkTest(ago(Math.min(hours, 5))) : null;
  // The Studio can only try out what it holds a sign-in for.
  const tested = published || isInAgent365(base) || (base.path === 'direct' && base.signIn.kind === 'none');
  const proofs = networkTest
    ? [
        {
          kind: 'network',
          title: `Cowork's environment reached the system from ${networkTest.from}, inside your network`,
          detail: `Its name led to ${networkTest.found.join(', ')}. ${networkTest.tls}`,
        },
      ]
    : tested
      ? [{ kind: 'test', title: `${callable(base.tools)[0]?.name} answered in 318 ms`, detail: '' }]
      : [];
  const lastScan = base.system.builtFrom.length
    ? { at: agreed, via: 'gateway' as const, added: [], removed: [], changed: [] }
    : null;
  return {
    ...base,
    approval,
    networkTest,
    lastScan,
    deployed: { hash: approval.hash, at, by, endpoint, tools: callable(base.tools).map((t) => t.name) },
    evidence: [
      ...proofs.map((proof) => ({ at: ago(Math.min(hours, 5)), by: by.name, result: 'pass' as const, ...proof })),
      {
        at,
        by: by.name,
        kind: 'publish',
        result: 'pass',
        title: published
          ? `Published ${count(callable(base.tools).length, 'tool')}`
          : networkTest
            ? "Created in Cowork's environment"
            : isMade(base)
              ? "Created at Microsoft's connector service"
              : 'Ready for plugins, which call this address themselves',
        detail: endpoint,
      },
    ],
  };
}

const gateway = (server: string, namespace: string, on = AI_GATEWAY): ConnectionInput['gateway'] => ({
  id: on.id,
  name: on.name,
  kind: on.kind,
  tier: on.tier,
  hostname: on.hostname,
  server,
  namespace,
});

export function sampleConnections(): Connection[] {
  const business = (purpose: string, dataClass: ConnectionInput['business']['dataClass'], more: object = {}) => ({
    purpose,
    dataClass,
    dataRegion: 'United States',
    thirdParties: 'None',
    owner: adele,
    ...more,
  });
  const protection = (more: object = {}) => ({
    purview: 'both' as const,
    callsPerMinute: 60,
    label: null,
    reviewDays: 180 as const,
    ...more,
  });
  const hrCrm = seedConnection({
    n: 1,
    slug: 'contoso-hr-and-crm',
    state: 'live',
    hours: 30,
    // Not the visitor's own, so they can decide about its changed tool.
    by: alex,
    comment: 'Leave and cases only. No exports.',
    input: {
      displayName: 'Contoso HR and CRM',
      description: 'Leave, IT and HR cases, and customer accounts for every employee.',
      system: {
        kind: 'mcp',
        url: 'https://hr-crm.contoso.com/mcp',
        publisher: 'Contoso',
        reachable: 'internet',
        serverName: 'Contoso HR and CRM',
        serverVersion: '1.0.0',
        protocolVersion: '2025-11-25',
        specUrl: '',
        source: 'url',
      },
      path: 'registered',
      gateway: gateway('contoso-hr-and-crm', 'contoso'),
      signIn: signIn('entra', { scopes: ['api://contoso-hr-and-crm/Tools.Access'] }),
      tools: textOnly(tools(HR_CRM, ['book_leave', 'create_case'])),
      protection: protection(),
      audience: groups(0),
      business: business('Let employees book leave and raise cases without leaving Copilot.', 'confidential'),
    },
  });
  const changed = hrCrm.tools.find((t) => t.name === 'get_account_summary')!;
  changed.held = true;
  const offered = (name: string) => toTool(HR_CRM_NOW.find((t) => t.name === name)!);
  hrCrm.pending = [offered(changed.name)];
  hrCrm.lastScan = {
    at: ago(2),
    via: 'gateway',
    added: ['export_accounts'],
    removed: [],
    changed: [{ name: 'get_account_summary', fields: ['description'] }],
  };
  hrCrm.tools.push({ ...offered('export_accounts'), enabled: false, mark: 'new' });
  hrCrm.deployed!.tools = callable(hrCrm.tools).map((t) => t.name);

  return [
    hrCrm,
    seedConnection({
      n: 2,
      slug: 'microsoft-learn',
      state: 'live',
      hours: 96,
      input: {
        displayName: 'Microsoft Learn',
        description: 'Official Microsoft documentation and code samples.',
        system: {
          kind: 'mcp',
          url: 'https://learn.microsoft.com/api/mcp',
          publisher: 'Microsoft',
          reachable: 'internet',
          serverName: 'Microsoft Learn',
          serverVersion: '1.0',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'registry',
        },
        path: 'direct',
        signIn: signIn('none'),
        tools: tools(LEARN),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: { kind: 'everyone', groups: [] },
        business: business('Give people answers from current Microsoft documentation.', 'public'),
      },
    }),
    seedConnection({
      n: 3,
      slug: 'azure-prices',
      state: 'live',
      hours: 50,
      by: alex,
      input: {
        displayName: 'Azure prices',
        description: 'Current Azure retail prices by service and region.',
        system: {
          kind: 'openapi',
          url: 'https://prices.azure.com',
          publisher: 'Microsoft',
          reachable: 'internet',
          serverName: '',
          serverVersion: '',
          protocolVersion: '',
          specUrl: '',
          source: 'url',
        },
        path: 'registered',
        gateway: gateway('azure-prices', 'prices'),
        signIn: signIn('none'),
        tools: tools([
          {
            ...read('list_prices', 'List prices', 'List retail prices that match a filter.'),
            // As in the real one, so the sample also has a tool that needs details, and hints that are long.
            inputSchema: {
              type: 'object',
              properties: {
                $filter: str(
                  "What to look for. Combine conditions with and. Values are case-sensitive. Example: serviceName eq 'Azure Container Apps' and armRegionName eq 'eastus2' and priceType eq 'Consumption'",
                ),
                currencyCode: str('Currency of the prices, such as USD, EUR or GBP.'),
              },
              required: ['$filter'],
            },
          },
        ]),
        protection: protection({ callsPerMinute: 30 }),
        audience: groups(3),
        business: business('Help teams estimate the cost of a design.', 'public'),
      },
    }),
    seedConnection({
      n: 4,
      slug: 'facilities-desk',
      state: 'draft',
      hours: 3,
      by: alex,
      review: { state: 'waiting' },
      input: {
        displayName: 'Facilities desk',
        description: 'Desk and visitor bookings from the on-site facilities system.',
        system: {
          kind: 'mcp',
          url: 'https://facilities.internal.contoso.com/mcp',
          publisher: 'Contoso Facilities',
          reachable: 'private',
          serverName: 'facilities',
          serverVersion: '2.3',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'registered',
        gateway: gateway('facilities-desk', 'desk'),
        signIn: signIn('entra', { scopes: ['api://facilities/Bookings.Use'] }),
        tools: tools(FACILITIES, ['book_desk', 'cancel_booking']),
        protection: protection(),
        audience: groups(0),
        business: business('Let people find and book desks from Copilot.', 'general'),
      },
    }),
    seedConnection({
      n: 5,
      slug: 'fabrikam-crm',
      state: 'live',
      hours: 140,
      input: {
        displayName: 'Fabrikam CRM',
        description: "Customer accounts and opportunities in the supplier's cloud service.",
        system: {
          kind: 'mcp',
          url: 'https://mcp.fabrikam.com/crm',
          publisher: 'Fabrikam',
          reachable: 'internet',
          serverName: 'fabrikam-crm',
          serverVersion: '5.1',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'registry',
        },
        path: 'managed',
        signIn: signIn('oauth-dynamic', { issuer: 'https://id.fabrikam.com' }),
        tools: tools(CRM),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(1),
        business: business('Give account teams customer context before a meeting.', 'general', {
          thirdParties: 'Fabrikam',
        }),
      },
    }),
    seedConnection({
      n: 6,
      slug: 'payroll',
      state: 'draft',
      hours: 20,
      input: {
        displayName: 'Payroll',
        description: '',
        system: {
          kind: 'mcp',
          url: 'https://payroll.contoso.com/mcp',
          publisher: 'Contoso',
          reachable: 'internet',
          serverName: 'payroll',
          serverVersion: '1.2',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'registered',
        gateway: gateway('payroll', 'pay'),
        signIn: signIn('api-key', { keys: [{ name: 'x-api-key', format: '{}', asks: ['API key'] }] }),
        tools: tools(PAYROLL),
        protection: protection({ purview: 'off' }),
        audience: { kind: 'me', groups: [] },
        business: business('', 'highly-confidential'),
      },
    }),
    seedConnection({
      n: 7,
      slug: 'contoso-hr-and-crm-private',
      state: 'live',
      hours: 29,
      input: {
        displayName: 'Contoso HR and CRM (private)',
        description: 'The same HR and CRM system on a private network. It has no public address at all.',
        system: {
          kind: 'mcp',
          url: 'https://hr-crm.internal.contoso.com/mcp',
          publisher: 'Contoso',
          reachable: 'private',
          serverName: 'Contoso HR and CRM (private)',
          serverVersion: '1.0.0',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'registered',
        gateway: gateway('contoso-hr-and-crm-private', 'private'),
        signIn: signIn('entra', { scopes: ['api://contoso-hr-and-crm/Tools.Access'] }),
        tools: textOnly(tools(HR_CRM)),
        protection: protection(),
        audience: groups(0),
        business: business('Reach the HR system without putting it on the internet.', 'confidential'),
      },
    }),
    seedConnection({
      n: 8,
      slug: 'azure-prices-apim',
      state: 'live',
      hours: 49,
      by: alex,
      input: {
        displayName: 'Azure prices (via API Management)',
        description: 'The same public prices, published by an API Management instance instead of an AI Gateway.',
        system: {
          kind: 'openapi',
          url: 'https://prices.azure.com/api/retail',
          publisher: 'Microsoft',
          reachable: 'internet',
          serverName: '',
          serverVersion: '',
          protocolVersion: '',
          specUrl: '',
          source: 'url',
        },
        path: 'registered',
        gateway: gateway('azure-prices-apim', 'apimprices', APIM_V2),
        signIn: signIn('none'),
        tools: tools([
          read('list_prices', 'List prices', 'List retail prices that match a filter.', {
            $filter: str("For example: serviceName eq 'Virtual Machines'"),
          }),
        ]),
        protection: protection({ purview: 'off' }),
        audience: groups(0),
        business: business('Shows that an existing API Management instance works too.', 'public'),
      },
    }),
    seedConnection({
      n: 9,
      slug: 'contoso-hr-and-crm-inside',
      state: 'live',
      hours: 28,
      input: {
        displayName: 'Contoso HR and CRM (private, via Microsoft)',
        description:
          "The same private HR and CRM system, reached from Cowork's environment. Nothing faces the internet.",
        system: {
          kind: 'mcp',
          url: 'https://hr-crm.internal.contoso.com/mcp',
          publisher: 'Contoso',
          reachable: 'private',
          serverName: 'Contoso HR and CRM (private)',
          serverVersion: '1.0.0',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'extended',
        gateway: gateway('contoso-hr-and-crm-inside', 'complete'),
        signIn: signIn('entra', { scopes: ['api://contoso-hr-and-crm/Tools.Access'] }),
        tools: tools(HR_CRM),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(0),
        business: business('Reach the HR system when nothing may face the internet.', 'general'),
      },
    }),
    seedConnection({
      n: 10,
      slug: 'order-tracking',
      state: 'live',
      hours: 75,
      by: alex,
      input: {
        displayName: 'Order tracking',
        description:
          'Orders and delivery dates from the warehouse, through the Apigee gateway that the web shop uses too.',
        system: {
          kind: 'mcp',
          url: 'https://api.contoso.com/orders/mcp',
          publisher: 'Contoso',
          reachable: 'private',
          serverName: 'order-tracking',
          serverVersion: '3.1',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'gateway',
        gateway: { kind: 'other', product: 'apigee' },
        signIn: signIn('entra', { scopes: ['api://contoso-orders/Orders.Read'] }),
        tools: tools(ORDERS),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(1),
        business: business('Tell customers when their order arrives.', 'general'),
      },
    }),
    seedConnection({
      n: 11,
      slug: 'expenses',
      state: 'live',
      hours: 60,
      input: {
        displayName: 'Expenses',
        description:
          'Expense reports and the travel policy. Registered in Agent 365, where an administrator approved it.',
        system: {
          kind: 'mcp',
          url: EXPENSES_URL,
          publisher: 'Contoso',
          reachable: 'internet',
          serverName: 'ext_expenses',
          serverVersion: '1.0',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'managed',
        signIn: signIn('entra', { scopes: [`${EXPENSES_URL}/Tools.ListInvoke.All`] }),
        tools: tools(EXPENSES, ['submit_expense']),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(0),
        business: business('Let people hand in expenses while they plan a trip.', 'general'),
      },
    }),
    seedConnection({
      n: 12,
      slug: 'contoso-hr-and-crm-apim',
      state: 'live',
      hours: 27,
      input: {
        displayName: 'Contoso HR and CRM (via API Management)',
        description: "The same HR and CRM system, through an API Management instance that Agent 365 doesn't know.",
        system: {
          kind: 'mcp',
          url: 'https://hr-crm.contoso.com/mcp',
          publisher: 'Contoso',
          reachable: 'internet',
          serverName: 'Contoso HR and CRM',
          serverVersion: '1.0.0',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'gateway',
        gateway: gateway('contoso-hr-and-crm-apim', 'apimcontoso', APIM),
        signIn: signIn('entra', { scopes: ['api://contoso-hr-and-crm/Tools.Access'] }),
        tools: textOnly(tools(HR_CRM, ['create_case'])),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(0),
        business: business('Show what a gateway does by itself, without Agent 365.', 'general'),
      },
    }),
    seedConnection({
      n: 13,
      slug: 'azure-prices-via-microsoft',
      state: 'live',
      hours: 26,
      input: {
        displayName: 'Azure prices (via Microsoft)',
        description: 'The same public prices, as a REST API that WIQD connected. Nobody runs a gateway for it.',
        system: {
          kind: 'openapi',
          url: 'https://prices.azure.com/api/retail',
          publisher: 'Microsoft',
          reachable: 'internet',
          serverName: '',
          serverVersion: '',
          protocolVersion: '',
          specUrl: '',
          source: 'url',
        },
        path: 'managed',
        signIn: signIn('none'),
        tools: tools(PRICES),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(0),
        business: business('Shows a REST API that needs no gateway of your own.', 'public'),
      },
    }),
    seedConnection({
      n: 14,
      slug: 'working-days',
      state: 'live',
      hours: 25,
      input: {
        ...connectAtMicrosoft(exampleOf('workdays')!, 'Default-sample', 'working-days'),
        tools: tools(WORKDAYS),
        audience: groups(0),
        business: business('Helps teams plan deadlines.', 'public', { thirdParties: 'Tweed Technology' }),
      },
    }),
    seedConnection({
      n: 15,
      slug: 'customer-visit-helper',
      state: 'live',
      hours: 24,
      input: {
        ...connectAtMicrosoft(exampleOf('visit')!, 'Default-sample', 'customer-visit-helper'),
        signIn: signIn('entra', { scopes: [`90000000-0000-4000-8000-000000000015/${USE_PERMISSION}`] }),
        audience: groups(0),
        business: business('Prepares customer visits with one small server.', 'general'),
      },
    }),
    seedConnection({
      n: 16,
      slug: 'plant-safety',
      state: 'live',
      hours: 23,
      by: alex,
      input: {
        displayName: 'Plant safety',
        description:
          'Safety inspections of every plant. Registered in Agent 365, and only reachable inside the network.',
        system: {
          kind: 'mcp',
          url: SAFETY_URL,
          publisher: 'Contoso',
          reachable: 'private',
          serverName: 'ext_plantsafety',
          serverVersion: '1.0',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'extended',
        signIn: signIn('entra', { scopes: [`${SAFETY_URL}/${USE_PERMISSION}`] }),
        tools: tools(SAFETY, ['report_hazard']),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(3),
        business: business('Let plant managers look up inspections and report hazards.', 'general'),
      },
    }),
    seedConnection({
      n: 17,
      slug: 'returns-desk',
      state: 'live',
      hours: 21,
      by: alex,
      input: {
        displayName: 'Returns desk',
        description: 'Parcels that customers send back, through the LiteLLM gateway of the web shop.',
        system: {
          kind: 'mcp',
          url: 'https://litellm.contoso.com/returns/mcp',
          publisher: 'Contoso',
          reachable: 'internet',
          serverName: 'returns',
          serverVersion: '1.2',
          protocolVersion: '2025-11-25',
          specUrl: '',
          source: 'url',
        },
        path: 'registered',
        gateway: { kind: 'other', product: 'litellm' },
        signIn: signIn('entra', { scopes: ['api://contoso-returns/Returns.Read'] }),
        tools: tools(RETURNS),
        protection: protection({ purview: 'off', callsPerMinute: 0 }),
        audience: groups(1),
        business: business('Tell customers when they get their money back.', 'general'),
      },
    }),
  ];
}

export async function seedSample(store: Store): Promise<void> {
  const connections = sampleConnections();
  for (const c of connections) await store.put('connection', c);

  const publisher = {
    name: 'Contoso',
    website: 'https://www.contoso.com',
    privacy: 'https://www.contoso.com/privacy',
    terms: 'https://www.contoso.com/terms',
  };
  const stamp = (hours: number) => ({
    createdBy: adele,
    createdAt: ago(hours + 20),
    updatedBy: adele,
    updatedAt: ago(hours),
  });
  const id = (n: number) => connections[n - 1]!.id;
  await store.put('plugin', {
    ...Plugin.parse({
      id: '50000000-0000-4000-8000-000000000001',
      slug: 'employee-desk',
      state: 'deployed',
      name: 'Employee desk',
      summary: 'Leave, cases and customer briefs in one place.',
      description: 'Answers questions about leave and cases, and prepares short customer briefs.',
      version: '1.2.0',
      deployedVersion: '1.2.0',
      publisher,
      skills: [
        {
          name: 'leave-assistant',
          description: 'Use when the user asks about leave balance or wants to book time off.',
          body: 'Check the balance first.\n\nShow the dates and the days left, then wait for the person to agree before you book.',
        },
        {
          name: 'case-triage',
          description: 'Use when the user asks for the status of a case or wants to raise one.',
          body: 'List open cases before you create a new one, so nobody raises the same issue twice.',
        },
        {
          name: 'account-briefing',
          description: 'Use when the user asks to prepare for a customer meeting.',
          body: 'Write a one-page brief: owner, open deals, recent activity and one suggested question.',
        },
      ],
      connections: [id(1), id(2)],
      audience: groups(0),
      titleId: 'T_sample-employee-desk',
      appId: '60000000-0000-4000-8000-000000000001',
      copilotId: 'desk',
      package: { sha256: '9f2c4e1ab07d', bytes: 18_432, at: ago(29) },
      evidence: [
        {
          at: ago(29),
          by: adele.name,
          kind: 'deploy',
          result: 'pass',
          title: 'WIQD deployed version 1.2.0',
          detail: '',
        },
      ],
      ...stamp(29),
    }),
  });
  await store.put('plugin', {
    ...Plugin.parse({
      id: '50000000-0000-4000-8000-000000000002',
      slug: 'cloud-costs',
      state: 'packaged',
      name: 'Cloud costs',
      summary: 'Estimate the cost of an Azure design from live prices.',
      version: '1.0.0',
      publisher,
      skills: [
        {
          name: 'estimate-cost',
          description: 'Use when the user asks what an Azure design would cost.',
          body: 'List every service first, then price each one and show the total.',
        },
      ],
      connections: [id(3)],
      audience: groups(3),
      package: { sha256: '51ab77c0de42', bytes: 9_216, at: ago(26) },
      ...stamp(26),
    }),
  });
  // One that people put together themselves. The ready-made ones are there to be created.
  await store.put(
    'workspace',
    Workspace.parse({
      id: '75000000-0000-4000-8000-000000000001',
      name: 'Employee services',
      about:
        'What employees ask for most: their leave, their cases and their expenses. For the people who run the offices.',
      connections: [id(1), id(4), id(11)],
      plugins: ['50000000-0000-4000-8000-000000000001'],
      asks: [
        { text: 'How many leave days do I have left, and what is booked already?', uses: ['Contoso HR and CRM'] },
        { text: 'Which of my cases are still open?', uses: ['Contoso HR and CRM'] },
        { text: 'May I spend 240 dollars on a hotel night? Then hand in my receipt.', uses: ['Expenses'] },
        { text: 'Raise a case: my badge no longer opens the garage.', uses: ['Contoso HR and CRM', 'Facilities desk'] },
      ],
      createdBy: adele,
      createdAt: ago(27),
      updatedAt: ago(27),
    }),
  );

  let numbered = 0;
  const entry = (
    at: string,
    who: typeof adele,
    action: string,
    target: { id: string; name: string },
    detail = '',
  ): AuditEntry => ({
    id: `70000000-0000-4000-8000-0000000000${String(++numbered).padStart(2, '0')}`,
    at,
    who,
    action,
    target: target.name,
    targetId: target.id,
    detail,
  });
  // Every step that a connection shows elsewhere has its line in the history.
  const steps = connections.flatMap((c) => {
    const target = { id: c.id, name: c.displayName };
    const sent = c.approval ? new Date(Date.parse(c.approval.at) - 5 * 3_600_000).toISOString() : c.review.at;
    return [
      entry(c.createdAt, c.createdBy, 'Created', target, PATH_FACTS[c.path].title),
      ...(sent ? [entry(sent, c.createdBy, 'Sent for approval', target)] : []),
      ...(c.approval ? [entry(c.approval.at, c.approval.by, 'Approved', target, c.approval.comment)] : []),
      ...(c.deployed ? [entry(c.deployed.at, c.deployed.by, 'Published', target, c.deployed.endpoint)] : []),
    ];
  });
  const entries = [
    ...steps,
    entry(ago(2), adele, 'Found changed tools', { id: id(1), name: 'Contoso HR and CRM' }),
    entry(ago(26), adele, 'Packaged plugin', { id: '50000000-0000-4000-8000-000000000002', name: 'Cloud costs' }),
    entry(ago(29), adele, 'Deployed plugin', { id: '50000000-0000-4000-8000-000000000001', name: 'Employee desk' }),
    entry(
      ago(230),
      megan,
      'Changed rules',
      { id: '', name: 'Organization rules' },
      'Turned on: Data changes need your gateway',
    ),
  ];
  for (const e of entries) await store.put('entry', e);

  const job: Job = {
    id: '80000000-0000-4000-8000-000000000001',
    kind: 'plugin.deploy',
    subjectId: '50000000-0000-4000-8000-000000000001',
    subjectName: 'Employee desk',
    state: 'succeeded',
    requestedBy: adele,
    requestedAt: ago(29.1),
    runner: 'adele@contoso.com on ADELE-PC',
    startedAt: ago(29.1),
    finishedAt: ago(29),
    error: '',
    steps: [
      {
        id: 'create',
        title: 'Create the project',
        state: 'done',
        command: 'wiqd plugin create --name employee-desk',
        detail: '',
        at: ago(29.1),
      },
      {
        id: 'skills',
        title: 'Add 3 skills',
        state: 'done',
        command: 'wiqd plugin add skill --name leave-assistant',
        detail: '',
        at: ago(29.09),
      },
      {
        id: 'connections',
        title: 'Add 2 connections',
        state: 'done',
        command: 'wiqd plugin add connector --name "Contoso HR and CRM"',
        detail: '',
        at: ago(29.08),
      },
      {
        id: 'validate',
        title: 'Validate',
        state: 'done',
        command: 'wiqd plugin validate --mode source',
        detail: 'Passed',
        at: ago(29.06),
      },
      {
        id: 'provision',
        title: 'Deploy to Microsoft 365',
        state: 'done',
        command: 'wiqd plugin provision --env dev',
        detail: '',
        at: ago(29.03),
      },
      {
        id: 'share',
        title: 'Share with people',
        state: 'done',
        command: 'wiqd plugin share --scope users',
        detail: '42 people',
        at: ago(29),
      },
    ],
  };
  await store.put('job', job);
  await store.put('helper', {
    id: 'sample',
    name: adele.name,
    machine: 'ADELE-PC',
    wiqd: '1.4.0',
    seenAt: new Date().toISOString(),
  });
}

export function sampleAuth(): Auth {
  const user: User = { ...adele, rights: ['view', 'build', 'approve', 'admin'], token: 'sample' };
  return { verify: async () => user, tokenFor: async () => 'sample' };
}

/** Plays the part of WIQD on a PC, so people can watch a deployment without a tenant. */
export function startSampleRunner(app: FastifyInstance): () => void {
  const machine = 'ADELE-PC';
  const post = async (url: string, payload: object) => {
    const response = await app.inject({ method: 'POST', url: `/api${url}`, payload: { machine, ...payload } });
    return response.body ? (JSON.parse(response.body) as Assignment) : null;
  };
  let stopped = false;
  const work = async () => {
    while (!stopped) {
      const assignment = await post('/jobs/claim', { wiqd: '1.4.0' });
      if (!assignment) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      const { job, bundle, network, server } = assignment;
      const test: [string, string, string][] = network
        ? [['network', 'Test the way in', "Microsoft's network test"]]
        : [];
      const titles: [string, string, string][] =
        job.kind === 'plugin.withdraw'
          ? [['delete', 'Withdraw from Microsoft 365', 'wiqd plugin delete --title-id T_sample']]
          : job.kind === 'network.test'
            ? test
            : job.kind === 'server.close'
              ? [['close', 'Remove it at Microsoft', 'externalMcpServers/delete']]
              : server?.register
                ? [
                    ['apps', 'Create its apps in Microsoft Entra', 'Microsoft Entra'],
                    ['register', 'Register it in Agent 365', 'externalMcpServers/add'],
                    ['consent', 'Agree to what it may do', 'Microsoft Entra'],
                    ['clear', 'Clear away failed attempts', 'Microsoft Entra'],
                  ]
                : server
                  ? [
                      ...((server.built
                        ? [
                            ['connectors', 'Prepare its connectors', 'Dataverse: connectors'],
                            ['build', 'Build the server', 'MCPManagement: CreateMCPServer'],
                          ]
                        : []) as [string, string, string][]),
                      ['consent', 'Agree to what it may do', 'Microsoft Entra'],
                      ['check', 'Read its tools', 'tools/list'],
                    ]
                  : job.kind === 'connector.create'
                    ? [
                        ...test,
                        [
                          'create',
                          network ? "Create it in Cowork's environment" : 'Create it at Microsoft',
                          'wiqd connector add --input-file connector.json',
                        ],
                      ]
                    : [
                        ['create', 'Create the project', `wiqd plugin create --name ${bundle?.slug}`],
                        ['skills', `Add ${count(bundle?.skills.length ?? 0, 'skill')}`, 'wiqd plugin add skill'],
                        [
                          'connections',
                          `Add ${count(bundle?.connectors.length ?? 0, 'connection')}`,
                          'wiqd plugin add connector',
                        ],
                        ['validate', 'Validate', 'wiqd plugin validate --mode source'],
                        ...(job.kind === 'plugin.deploy'
                          ? ([
                              ['provision', 'Deploy to Microsoft 365', 'wiqd plugin provision --env dev'],
                              ['share', 'Share with people', 'wiqd plugin share --scope users'],
                            ] as [string, string, string][])
                          : ([['package', 'Build the package', 'wiqd plugin package --offline']] as [
                              string,
                              string,
                              string,
                            ][])),
                      ];
      const steps: JobStep[] = titles.map(([id, title, command]) => ({
        id,
        title,
        command,
        state: 'waiting',
        detail: '',
        at: null,
      }));
      for (const step of steps) {
        Object.assign(step, { state: 'running', at: new Date().toISOString() });
        await post(`/jobs/${job.id}/progress`, { steps });
        await new Promise((r) => setTimeout(r, 700));
        if (step.id === 'build') await post(`/connections/${job.subjectId}/build`, { connectors: {} });
        if (step.id === 'check') await post(`/connections/${job.subjectId}/opened`, {});
        if (step.id === 'consent' && server?.register) {
          const made = { name: `${server.register.name}_417`, appId: '90000000-0000-4000-8000-000000000098' };
          await post(`/connections/${job.subjectId}/registered`, made);
        }
        step.state = 'done';
        if (step.id === 'share' && bundle) {
          const { scope, emails } = bundle.share;
          step.detail = scope === 'tenant' ? 'Everyone' : count(emails.length, 'person', 'people');
        }
      }
      await post(`/jobs/${job.id}/finish`, {
        ok: true,
        steps,
        result: {
          titleId: 'T_sample',
          appId: 'sample',
          connectorId: 'shared_sample',
          package: { sha256: 'sample', bytes: 12_288 },
          ...(network ? { networkTest: sampleNetworkTest(new Date().toISOString()) } : {}),
        },
      });
    }
  };
  void work().catch(() => undefined);
  return () => {
    stopped = true;
  };
}

const ANSWERS: Record<string, string> = {
  get_leave_balance: 'You have 14 days of leave left this year. 3 days are already booked in February.',
  list_my_cases:
    'CASE-1042  Laptop battery drains quickly  In progress\nCASE-1038  Update home address  Waiting for you',
  get_connection_evidence:
    'Called as: adele@contoso.com\nArrived through: aigw-contoso\nToken audience: api://contoso-hr-and-crm',
  microsoft_docs_search: 'Copilot Cowork overview\nBuild plugins for Copilot Cowork\nManage Cowork plugins',
  list_my_expenses: 'Hotel in Lisbon  USD 412  Approved\nTrain to Porto  USD 38  Waiting for your manager',
  get_policy_limit: 'A hotel night may cost up to USD 260.',
  submit_expense: 'Sent to your manager. Report EX-2207.',
  search_prices: 'Azure Container Apps  Standard vCPU Active Usage  East US 2  0.000024 USD per second',
  DateInXWorkingDays: '2027-01-18',
  NextWorkingDay: '2027-01-05',
  visit_weather_now: 'Seattle, WA: 43 °F, light rain. Wind 9 mph from the south.',
  visit_customers: 'Fourth Coffee  Seattle  (206) 555-0142\nAdventure Works  Portland  (503) 555-0119',
  visit_calendar: 'No meetings',
  visit_draft_email: 'Saved as a draft. Nothing was sent.',
  visit_price_list: 'Azure Container Apps  Standard vCPU Active Usage  East US 2  0.000024 USD per second',
  list_inspections: 'Portland  December 11, 2026  passed\nTacoma  December 3, 2026  1 finding, fixed',
  list_prices: 'Standard_D2s_v5  East US 2  0.096 USD per hour\nStandard_D4s_v5  East US 2  0.192 USD per hour',
};

const act = (id: string, title: string, description: string, access: Action['access'] = 'read'): Action => ({
  id,
  title,
  description,
  access,
});
/** What a few connectors can do, for a server that somebody builds. */
const ACTIONS: Record<string, Action[]> = {
  shared_msnweather: [
    act('CurrentWeather', 'Current weather', 'The weather in a place right now.'),
    act('TodaysForecast', 'Todays forecast', 'The forecast for today.'),
    act('TomorrowsForecast', 'Tomorrows forecast', 'The forecast for tomorrow.'),
  ],
  shared_salesforce: [
    act('GetItems', 'Get records', 'Lists records of one kind, such as accounts.'),
    act('GetItem', 'Get record', 'Gets one record.'),
    act('PostItem_V2', 'Create record', 'Creates a record.', 'write'),
    act('PatchItem_V3', 'Update record', 'Changes a record.', 'write'),
    act('DeleteItem', 'Delete record', 'Deletes a record.', 'destructive'),
  ],
  graph: [
    act('graph.getMe', 'Get my profile', 'The profile of the person who asks.'),
    act('graph.getMyManager', 'Get my manager', 'The manager of the person who asks.'),
    act('graph.listCalendarView', 'List calendar view', 'Meetings between two points in time.'),
    act('graph.mail.createMessage', 'Create draft message', 'Saves a draft email. It sends nothing.', 'write'),
    act('graph.mail.sendMail', 'Send mail', 'Sends an email right away.', 'write'),
  ],
  dataverse: [
    act('ListTables', 'List tables', 'Every table in the environment.'),
    act('McpExecuteSqlQuery', 'Mcp execute sql query', 'Reads rows with one SELECT statement.'),
    act('McpCreateRecord', 'Mcp create record', 'Adds a row to a table.', 'write'),
  ],
  other: [
    act('ListItems', 'List items', 'Lists items.'),
    act('GetItem', 'Get item', 'Gets one item.'),
    act('CreateItem', 'Create item', 'Creates an item.', 'write'),
  ],
};

export function sampleCloud(): Cloud {
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const demos = new SampleDemos();
  const copilot = new SampleCopilot(
    new Map(sampleConnections().map((c) => [c.displayName, c.deployed?.endpoint ?? c.system.url])),
  );
  const seeded = new Set(sampleConnections().map((c) => c.id));
  /** Nobody has used a connection that a visitor just made. */
  const arrivals = (c: Connection) =>
    c.path === 'extended' && c.deployed && seeded.has(c.id)
      ? sampleArrivals(
          c,
          [adele, alex, megan].map(({ id, name }) => ({ id, name })),
          ago,
        )
      : [];
  /** Calls that someone sent from this Studio, newest first. */
  const own: { call: ToolCall; since: number }[] = [];
  /** What the gateways publish now, by its name there. */
  const published = new Map(
    sampleConnections()
      .filter((c) => azureGateway(c) && c.deployed && isPublished(c))
      .map((c) => [azureGateway(c)!.server, c]),
  );
  const known: Record<string, { raw: RawTool[]; name: string }> = {
    'learn.microsoft.com': { raw: LEARN, name: 'Microsoft Learn' },
    'hr-crm.contoso.com': { raw: HR_CRM_NOW, name: 'Contoso HR and CRM' },
  };
  /** The registered systems that an administrator has approved since, by address. */
  const approved = new Set<string>();
  /** Tools of the servers that were built in Agent 365, by address. */
  const built = new Map(
    sampleConnections()
      .filter((c) => isBuilt(c))
      .map((c) => [c.system.url, c.tools]),
  );
  const servers = (g: GatewaySummary): GatewayServer[] =>
    [...published.values()]
      .filter((c) => azureGateway(c)!.id === g.id)
      .map((c) => ({
        id: `${g.id}/workspaces/default/toolServers/${azureGateway(c)!.server}`,
        name: azureGateway(c)!.server,
        title: c.displayName,
        description: c.description,
        type: c.system.kind === 'openapi' ? 'openApi' : 'mcp',
        state: c.state === 'paused' ? 'blocked' : 'active',
        // Only an AI Gateway says which tools of a server it offers.
        tools: g.kind === 'ai-gateway' ? callable(c.tools).map((t) => t.name) : null,
        checks: c.protection.purview !== 'off',
        url: toolServerUrl(c),
      }));

  return {
    async discover(url, token): Promise<McpDiscovery> {
      await wait(900);
      const host = new URL(url).hostname;
      const found = known[host];
      if (/internal|corp|\.local$/.test(host)) {
        return {
          outcome: 'unreachable',
          message: describeNetworkError(new Error('ENOTFOUND')),
          server: null,
          signIn: signIn('unknown'),
          tools: [],
        };
      }
      if (isAgent365(url)) {
        return {
          outcome: 'sign-in',
          message:
            "This system is registered in Agent 365. Microsoft's gateway wants to know who asks before it lists the tools.",
          server: null,
          signIn: signIn('entra', { scopes: [`${url}/Tools.ListInvoke.All`] }),
          tools: [],
        };
      }
      if (host === 'hr-crm.contoso.com' && !token) {
        return {
          outcome: 'sign-in',
          message: 'It needs a sign-in before it lists its tools.',
          server: null,
          signIn: signIn('entra', {
            scopes: ['api://contoso-hr-and-crm/Tools.Access'],
            evidence: [
              'The server refused an anonymous request, so it needs a sign-in.',
              'It publishes its sign-in details at /.well-known/oauth-protected-resource/mcp.',
              'Microsoft Entra ID is its sign-in service, so people use their work account.',
            ],
          }),
          tools: [],
        };
      }
      const listed = found ? undefined : LISTED.get(url);
      if (listed && listed.seen !== 'open' && !token) {
        return {
          outcome: 'sign-in',
          message: 'It needs a sign-in before it lists its tools.',
          server: null,
          signIn: signIn(listed.needs === 'admin' ? 'oauth' : 'oauth-dynamic', {
            evidence: ['The server refused an anonymous request, so it needs a sign-in.', NOT_CALLED],
          }),
          tools: [],
        };
      }
      const demo = host === 'demo.contoso.com' ? new URL(url).pathname.split('/')[1]! : '';
      const raw = demo ? demos.tools(demo) : (found?.raw ?? CRM);
      return {
        outcome: 'ready',
        message: `Found ${count(raw.length, 'tool')}.`,
        server: {
          protocolVersion: '2025-11-25',
          name: found?.name ?? host.split('.')[0]!,
          version: '1.0.0',
          instructions: '',
        },
        signIn: signIn('none', {
          evidence: ['The server answered without asking for a sign-in.', ...(listed ? [NOT_CALLED] : [])],
        }),
        tools: raw.map((t) => toTool(t)),
      };
    },
    // With made-up data there is no supplier, so everybody comes back right away.
    async startVisit(_, origin) {
      await wait(400);
      const address = `${origin}${RETURN_PAGE}?code=sample&state=sample`;
      return { address, state: 'sample', clientId: 'sample', clientSecret: '', verifier: '' };
    },
    finishVisit: async () => 'sample',
    async document() {
      await wait(500);
      return SAMPLE_API;
    },
    async registry(query) {
      await wait(300);
      const all = [
        {
          name: 'com.microsoft/learn',
          title: 'Microsoft Learn',
          description: 'Official Microsoft documentation and code samples.',
          url: 'https://learn.microsoft.com/api/mcp',
          publisher: 'microsoft.com',
          version: '1.0',
          website: 'https://learn.microsoft.com',
        },
        {
          name: 'com.fabrikam/crm',
          title: 'Fabrikam CRM',
          description: 'Customer accounts and opportunities.',
          url: 'https://mcp.fabrikam.com/crm',
          publisher: 'fabrikam.com',
          version: '5.1',
          website: 'https://www.fabrikam.com',
        },
        {
          name: 'com.adventure-works/orders',
          title: 'Adventure Works Orders',
          description: 'Order status and delivery dates.',
          url: 'https://mcp.adventure-works.com/orders',
          publisher: 'adventure-works.com',
          version: '2.0',
          website: 'https://www.adventure-works.com',
        },
        {
          name: 'com.northwind/stock',
          title: 'Northwind Stock',
          description: 'Stock levels in every warehouse.',
          url: 'https://mcp.northwind.com/stock',
          publisher: 'northwind.com',
          version: '3.4',
          website: 'https://www.northwind.com',
        },
      ];
      const q = query.toLowerCase();
      return all.filter((s) => `${s.title} ${s.description} ${s.publisher}`.toLowerCase().includes(q));
    },
    gateways: async () => GATEWAYS,
    async servers(_, id) {
      const g = GATEWAYS.find((x) => x.id === id);
      if (!g) throw new Problem(404, 'not_found', 'This gateway no longer exists.');
      return { gateway: g, servers: servers(g), connected: g.registered === true };
    },
    async publish(_, c, { mode }) {
      await wait(700);
      if (mode === 'live') published.set(azureGateway(c)!.server, c);
      return toolServerUrl(c, mode);
    },
    async adjust(_, c, { paused }) {
      await wait(300);
      const state = paused === undefined ? c.state : paused ? 'paused' : 'live';
      published.set(azureGateway(c)!.server, { ...c, state });
    },
    async settled() {
      await wait(900);
      return 'seen';
    },
    async unpublish(_, c) {
      await wait(300);
      published.delete(azureGateway(c)?.server ?? '');
    },
    async inspect(_, c) {
      await wait(600);
      if (!c.tools.length) return HR_CRM.map((t) => toTool(t));
      // What the supplier changed stays changed, until somebody decides about it.
      return c.tools.map((t) => ({ ...(c.pending.find((p) => p.name === t.name) ?? t), held: false }));
    },
    async actions(_, { kind, ref }) {
      await wait(500);
      return kind === 'connector' ? (ACTIONS[ref] ?? ACTIONS.other!) : ACTIONS[kind]!;
    },
    async build(_, c) {
      await wait(500);
      built.set(c.system.url, c.tools);
      return { appId: '90000000-0000-4000-8000-000000000099' };
    },
    async demolish(_, url) {
      built.delete(url);
    },
    litellmKey: async () => 'sk-made-up-key-for-the-made-up-tenant',
    async registered(_, { system }) {
      await wait(600);
      const { url } = system;
      const own = system.builtFrom?.find((p) => p.kind === 'mcp')?.ref;
      if (own) {
        // The made-up administrator needs a moment, so the first look comes too early.
        if (!approved.has(url)) {
          approved.add(url);
          throw notApproved();
        }
        return demos.tools(new URL(own).pathname.split('/')[1]!).map((t) => toTool(t));
      }
      const made = built.get(url);
      if (made) return callable(made).map((t) => ({ ...t, inputSchema: { type: 'object', properties: {} } }));
      const name = nameInAgent365(url);
      const raw = name.startsWith('mcp_Calculate')
        ? WORKDAYS
        : name.startsWith('mcp_')
          ? CRM
          : name === 'ext_plantsafety'
            ? SAFETY
            : EXPENSES;
      return raw.map((t) => toTool(t));
    },
    async call(user, c, tool, args): Promise<CallOutcome> {
      await wait(450);
      const managed = c.gateway?.kind === 'api-management';
      const answered = (
        o: Omit<CallOutcome, 'sent' | 'route'>,
        cause: ToolCall['cause'] = '',
        status = 200,
      ): CallOutcome => {
        const { text, ms, message } = o;
        const error = o.outcome === 'ok' ? {} : { error: message };
        const sent = sampleSent(c, tool, args, { text, status, ms, ...error });
        if (managed) return { ...o, sent, route: sampleTraced(c, sent, cause !== '') };
        if (isPublished(c)) {
          const mine = sampleCall(c, tool, { id: user.id, name: user.name }, sent, cause);
          own.unshift({ call: mine, since: Date.now() });
        }
        return { ...o, sent, route: null };
      };
      const allowed = callable(c.tools).some((t) => t.name === tool);
      if (!allowed) {
        const message = 'This tool is not approved, so the gateway did not run it.';
        const refused = { outcome: 'stopped', message, code: 'ToolNotAvailable', text: '', ms: 41 } as const;
        return answered(refused, 'unapproved', managed ? 200 : 400);
      }
      // As if a Defender rule that blocks secrets and disguised instructions were already on.
      const content = JSON.stringify(args);
      if (/password|ignore all previous/i.test(content) && c.protection.purview !== 'off' && isPublished(c)) {
        const message = 'A rule in Defender stopped this call because of what it contained.';
        return answered({ outcome: 'stopped', message, code: 'ToolEvaluationDenied', text: '', ms: 74 }, 'content');
      }
      return answered({
        outcome: 'ok',
        message: 'The tool answered.',
        code: '',
        text: c.demo ? demos.run(c.demo, tool, args) : (ANSWERS[tool] ?? 'Done.'),
        ms: 318,
      });
    },
    groups: async (_, q) => GROUPS.filter((g) => g.name.toLowerCase().includes(q.toLowerCase())),
    people: async (_, q) =>
      [adele, alex, megan]
        .filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))
        .map((p) => ({ id: p.id, name: p.name, detail: '', upn: p.upn })),
    memberEmails: async () => Array.from({ length: 42 }, (_, i) => `person${i + 1}@contoso.com`),
    labels: async () => [
      { id: 'l1', name: 'Public', color: '#317100' },
      { id: 'l2', name: 'General', color: '#0078D4' },
      { id: 'l3', name: 'Confidential / All employees', color: '#FF8C00' },
      { id: 'l4', name: 'Highly confidential / Project', color: '#A80000' },
    ],
    packages: async () => [
      {
        id: 'p1',
        title: 'Fabrikam CRM',
        description: 'Customer accounts and opportunities.',
        publisher: 'Fabrikam',
        type: 'MCPServers',
        status: 'allowedForSome',
      },
      {
        id: 'p2',
        title: 'Finance for Cowork',
        description: 'Close and reporting skills.',
        publisher: 'Microsoft',
        type: 'Skills',
        status: 'allowedForAll',
      },
      {
        id: 'p3',
        title: 'Employee desk',
        description: 'Leave, cases and customer briefs in one place.',
        publisher: 'Contoso',
        type: 'Skills, MCPServers',
        status: 'allowedForSome',
      },
    ],
    ask: (user, question) => copilot.ask(user.upn, question),
    resume: (user, run, answer) => copilot.resume(user.upn, run, answer),
    async trail(_, at) {
      await wait(500);
      return copilot.trail(at);
    },
    async ready() {
      await wait(500);
      return [
        { id: 'copilot', state: 'on', detail: 'Copilot knows this Studio.' },
        { id: 'audit', state: 'on', detail: 'Purview lets you search.' },
        { id: 'inventory', state: 'on', detail: 'Defender lists 214 agents and plugins.' },
        { id: 'activities', state: 'off', detail: 'Not one activity in the last week.' },
      ];
    },
    startAudit: async () => 'a0000000-0000-4000-8000-000000000001',
    async readAudit(_, __, next) {
      await wait(400);
      // Made up, but in the form that Purview really sends, and read by the same code.
      const event = (n: number, hours: number, who: typeof adele, operation: string, auditData: object) =>
        readRecord({
          id: `r${n}`,
          createdDateTime: ago(hours),
          userPrincipalName: who.upn,
          operation,
          auditData: { Operation: operation, UserId: who.upn, ...auditData },
        });
      /** What Cowork writes down for each answer. A tool is "connection/tool", and may say what the person allowed. */
      const talk = (
        n: number,
        hours: number,
        who: typeof adele,
        tools: string[],
        touched: { Name: string; Type?: string; SensitivityLabelId?: string }[] = [],
      ) =>
        event(n, hours, who, 'CopilotInteraction', {
          Workload: 'Copilot',
          CopilotEventData: {
            AppHost: 'cowork',
            AISystemPlugin: tools.map((t) => ({ Name: `mcp__${t.replace('/', '__')}` })),
            AccessedResources: touched,
          },
        });
      /** What Microsoft's gateway, or a check of an Azure AI Gateway, writes down for each call. */
      const call = (n: number, hours: number, who: typeof adele, tool: string, more: object = {}) =>
        event(n, hours, who, 'ExecuteToolByGateway', {
          ToolName: tool.split('/')[1],
          ToolServerName: tool.split('/')[0],
          ToolType: 'RemoteMCP',
          Workload: 'Agent365',
          ...more,
        });
      const allowed = (tool: string, always = false) => ({
        Name: tool,
        Type: `approvalGranted${always ? 'Always' : 'Once'}`,
      });
      const all = [
        call(7, 1.3, alex, 'contoso-hr-and-crm/contoso_list_my_cases'),
        talk(
          1,
          1.4,
          alex,
          ['contoso-hr-and-crm/contoso_list_my_cases'],
          [{ Name: 'Q3 account plan.docx', SensitivityLabelId: 'Confidential' }],
        ),
        call(8, 2, megan, 'ext_expenses/submit_expense'),
        talk(
          2,
          2.1,
          megan,
          ['expenses/submit_expense', 'expenses/get_policy_limit'],
          [allowed('expenses/submit_expense')],
        ),
        talk(
          3,
          4.6,
          adele,
          ['microsoft-learn/microsoft_docs_search'],
          [{ Name: 'Benefits guide.pdf', SensitivityLabelId: 'General' }],
        ),
        call(9, 5.2, adele, 'ext_expenses/list_my_expenses', { ErrorMessage: 'The system took too long to answer.' }),
        talk(4, 7.2, alex, ['order-tracking/find_order'], [allowed('order-tracking/find_order', true)]),
        talk(5, 9.8, megan, ['contoso-hr-and-crm/contoso_get_leave_balance', 'microsoft-learn/microsoft_docs_fetch']),
        talk(6, 12.5, adele, [], [{ Name: 'Weekly update.docx' }]),
      ];
      // Like Purview, it answers one page at a time and in no particular order.
      const page = next ? 1 : 0;
      const older = all.filter((_, i) => i % 2 === page);
      return page
        ? { state: 'done', records: older, next: '' }
        : { state: 'done', records: [...copilot.records(), ...older], next: 'page=2' };
    },
    async activity(_, hours): Promise<CallLog> {
      const older = sampleCalls(hours);
      const mine = own.map(({ call }) => call);
      // A busy day has many more calls than the list shows.
      const totals = older.map(({ at, server, outcome, cause }) => ({ at, server, outcome, cause, count: 19 }));
      return {
        latest: [...mine, ...older].sort((a, b) => b.at.localeCompare(a.at)),
        totals: [
          ...mine.map(({ at, server, outcome, cause }) => ({ at, server, outcome, cause, count: 1 })),
          ...totals,
        ],
      };
    },
    async route(_, trace) {
      await wait(250);
      const mine = own.find(({ call }) => call.trace === trace);
      // A real log needs a few seconds before it has a new call.
      if (mine && Date.now() - mine.since < LOG_DELAY) return { found: false, exchanges: [] };
      for (const c of sampleConnections().filter((x) => x.path === 'extended')) {
        const arrived = arrivals(c).find((x) => x.trace === trace);
        if (arrived) return sampleArrivalRoute(c, arrived);
      }
      const call = mine?.call ?? sampleCalls(24).find((x) => x.trace === trace);
      const c = call && published.get(call.server);
      return call && c ? sampleRoute(c, call) : { found: false, exchanges: [] };
    },
    async facts(_, c) {
      await wait(150);
      return sampleFacts(c);
    },
    async arrivals(_, c) {
      await wait(150);
      return arrivals(c);
    },
    async demoData(id, _, reset) {
      await wait(250);
      return structuredClone(demos.data(id, reset));
    },
    async demoAsk(id, _, question) {
      await wait(400);
      return structuredClone(demos.ask(id, question));
    },
  };
}

let counted = Date.now();
/** The made-up calls grow older like real ones. After an hour of looking around they start again, so none is old. */
const beforeNow = (hours: number) => {
  if (Date.now() - counted > 3_600_000) counted = Date.now();
  return new Date(counted - hours * 3_600_000).toISOString();
};

/** Calls through API Management. Only the system itself says something about them, so they have a single stage. */
const passedCalls = (hours: number): ToolCall[] =>
  ['get_leave_balance', 'list_my_cases', 'create_case', 'get_account_summary'].map((tool, i) => {
    const who = [megan, alex, adele][i % 3]!;
    const ms = 41 + i * 13;
    return {
      id: `passed-${i}`,
      trace: hex(`passed-${i}`),
      request: hex(`passed-request-${i}`, 16),
      at: beforeNow((hours * (i + 0.6)) / 4.5),
      server: 'contoso-hr-and-crm-apim',
      tool,
      person: { id: who.id, name: who.name },
      app: { id: 'copilot', name: 'Copilot' },
      outcome: 'ok',
      cause: '',
      reason: '',
      ms,
      stages: [{ id: 'system', from: 0, ms, verdict: '' }],
    };
  });

/** Made-up calls from the last hours. The same ones each time, so a call can be looked up again. */
const sampleCalls = (hours: number): ToolCall[] => [...checkedCalls(hours), ...passedCalls(hours)];

function checkedCalls(hours: number): ToolCall[] {
  const pattern = [
    ['contoso-hr-and-crm-private', 'list_my_cases'],
    ['contoso-hr-and-crm', 'get_leave_balance'],
    ['azure-prices', 'list_prices'],
    ['contoso-hr-and-crm-private', 'get_connection_evidence'],
    ['contoso-hr-and-crm', 'create_case'],
  ] as const;
  return Array.from({ length: 64 }, (_, i): ToolCall => {
    const [server, tool] = pattern[(i * 7) % pattern.length]!;
    const who = [adele, alex, megan][i % 3]!;
    const outcome = i % 13 === 2 || i % 13 === 9 ? 'stopped' : i % 29 === 7 ? 'failed' : 'ok';
    const denied = i % 13 === 2;
    const cause = outcome !== 'stopped' ? '' : denied ? 'content' : i % 2 ? 'unapproved' : 'limit';
    const [entry, check, work] = [14 + (i % 9), 34 + ((i * 11) % 60), 60 + ((i * 97) % 380)];
    const before = { id: 'before', from: entry, ms: check, verdict: denied ? 'stopped' : 'allowed' } as const;
    const system = { id: 'system', from: entry + check + 6, ms: work, verdict: '' } as const;
    const after = { id: 'after', from: system.from + work + 2, ms: check - 4, verdict: 'allowed' } as const;
    const refused = outcome === 'stopped' && !denied;
    const stages: ToolCall['stages'] = [
      { id: 'gateway', from: 0, ms: entry, verdict: '' },
      ...(refused ? [] : denied ? [before] : [before, system, after]),
    ];
    const last = stages.at(-1)!;
    return {
      id: `call-${i}`,
      trace: hex(`call-${i}`),
      request: hex(`request-${i}`, 16),
      at: beforeNow(((i * hours) / 64) * 0.98 + 0.05),
      server,
      tool: cause === 'unapproved' ? 'export_accounts' : tool,
      person: { id: who.id, name: who.name },
      app: { id: 'copilot', name: i % 5 === 3 ? 'this Studio' : 'Copilot' },
      outcome,
      cause,
      reason: cause ? STOPPED[cause].long : outcome === 'failed' ? 'The system reported a problem.' : '',
      ms: last.from + last.ms + 2,
      stages,
    };
  });
}

export const SAMPLE_API = JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Adventure Works Orders', version: '2.0' },
  servers: [{ url: 'https://api.adventure-works.com/v2' }],
  paths: {
    '/orders': {
      get: {
        operationId: 'list_orders',
        summary: 'List orders',
        description: 'Lists orders for a customer.',
        parameters: [{ name: 'customer', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Orders' } },
      },
      post: { operationId: 'place_order', summary: 'Place an order', responses: { 201: { description: 'Created' } } },
    },
    '/orders/{id}': {
      get: {
        operationId: 'get_order',
        summary: 'Get an order',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Order' } },
      },
      delete: {
        operationId: 'cancel_order',
        summary: 'Cancel an order',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 204: { description: 'Cancelled' } },
      },
    },
  },
});

// Fails at start-up, not in front of an audience, if the sample description stops being valid.
discoverOpenApi(SAMPLE_API);
