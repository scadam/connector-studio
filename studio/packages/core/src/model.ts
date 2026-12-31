import { z } from 'zod';
import { PATHS } from './paths.ts';

export * from './paths.ts';

export const ACCESS = ['read', 'write', 'destructive'] as const;
export type Access = (typeof ACCESS)[number];

export const SIGN_IN = ['none', 'entra', 'oauth', 'oauth-dynamic', 'api-key', 'unknown'] as const;
export type SignInKind = (typeof SIGN_IN)[number];

export const DATA_CLASSES = ['public', 'general', 'confidential', 'highly-confidential'] as const;
export type DataClass = (typeof DATA_CLASSES)[number];

export const STATES = ['draft', 'approved', 'live', 'paused', 'retired'] as const;
export type ConnectionState = (typeof STATES)[number];

const text = (max: number) => z.string().trim().max(max);

/** An https address without embedded credentials. */
export const HttpsUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  }, 'Enter a full https:// address without a user name or password in it.');

const OptionalUrl = z.union([z.literal(''), HttpsUrl]).default('');

export const Slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,44}[a-z0-9]$/, 'Use 3 to 46 lowercase letters, numbers and hyphens.');

export const Person = z.object({ id: text(100), name: text(200), upn: text(320).default('') });
export type Person = z.infer<typeof Person>;

/** Who a connector of Power Platform signs in as, from the best to the least: the person first, nobody last. */
export const ACCOUNTS = ['work', 'own', 'key', 'app', 'none'] as const;
export type Account = (typeof ACCOUNTS)[number];

/** What a server in Agent 365 takes tools from. For a registered one, that is the MCP server itself. */
export const PIECES = ['connector', 'graph', 'dataverse', 'api', 'mcp'] as const;
export const Piece = z.object({
  /** A short name of its own. The operation of each tool that comes from it starts with this. */
  id: z.string().regex(/^[a-z][a-z0-9-]{0,29}$/),
  kind: z.enum(PIECES),
  name: text(80),
  /** What Power Platform calls a connector, such as "shared_salesforce". Or where a REST API is described, or an MCP server runs. */
  ref: text(500).default(''),
  /** The ways to sign in to it. A person picks one of them when they connect. */
  accounts: z.array(z.enum(ACCOUNTS)).max(5).default([]),
});
export type Piece = z.infer<typeof Piece>;

export const System = z.object({
  kind: z.enum(['mcp', 'openapi']),
  url: HttpsUrl,
  specUrl: OptionalUrl,
  publisher: text(120).default(''),
  source: z.enum(['url', 'registry', 'catalog', 'import', 'gateway', 'connectors']).default('url'),
  /** What it is called in the list of systems, if somebody picked it there. */
  entry: text(60).default(''),
  reachable: z.enum(['internet', 'private', 'unknown']).default('unknown'),
  /** What a server that was built in Agent 365 is made of, or the one connector behind a ready-made server. */
  builtFrom: z.array(Piece).max(8).default([]),
  serverName: text(200).default(''),
  serverVersion: text(100).default(''),
  protocolVersion: text(40).default(''),
});
export type System = z.infer<typeof System>;

const HeaderName = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'A header has a name of letters, numbers, _ and -');

/** A header that carries a secret, such as an API key. */
export const SecretHeader = z.object({
  name: HeaderName,
  /** How its value is put together. What people enter replaces each {}. A value that starts with "Basic " is encoded. */
  format: text(200).default('{}'),
  /** What people enter, in the supplier's words: "API token", or "Email address" and "API token". */
  asks: z.array(text(60)).min(1).max(4).default(['API key']),
});
export type SecretHeader = z.infer<typeof SecretHeader>;

const Setting = z.object({
  name: HeaderName,
  /** API Management would run some texts as a program, or replace them with its own secrets. */
  value: text(400).refine((v) => !/@[({]|\{\{/.test(v), "This value can't contain @( or @{ or {{"),
});

export const SignIn = z.object({
  kind: z.enum(SIGN_IN).default('unknown'),
  /** A sign-in that a server publishes but hasn't asked for. Some let anyone list their tools, and ask when one is used. */
  offers: z.enum(SIGN_IN).nullable().default(null),
  issuer: text(400).default(''),
  authorizationEndpoint: OptionalUrl,
  tokenEndpoint: OptionalUrl,
  registrationEndpoint: OptionalUrl,
  resource: text(400).default(''),
  scopes: z.array(text(400)).max(40).default([]),
  clientId: text(200).default(''),
  /** Where an API key goes. Most systems want one header, a few want two. */
  keys: z.array(SecretHeader).max(4).default([]),
  /** Headers without a secret that the system wants with every request, such as the version of its API. */
  headers: z.array(Setting).max(10).default([]),
  /** What the system wants to know besides the app and its secret, such as which customer it is for. */
  tokenParameters: z.array(Setting).max(10).default([]),
  pkce: z.boolean().default(true),
  evidence: z.array(text(500)).max(20).default([]),
});
export type SignIn = z.infer<typeof SignIn>;

export const Tool = z.object({
  name: z.string().regex(/^[A-Za-z0-9_./-]{1,128}$/, 'Tool names use letters, numbers and _ . / -'),
  title: text(200).default(''),
  description: text(8000).default(''),
  access: z.enum(ACCESS),
  /** Who decided the access level: the server's own annotation, the Studio's reading of it, or a person. */
  accessFrom: z.enum(['server', 'studio', 'person']),
  /** What the server itself says the tool does, whatever a person decided. Empty when it says nothing. */
  stated: z.union([z.literal(''), z.enum(ACCESS)]).default(''),
  enabled: z.boolean(),
  /** True when the tool changed after approval and waits for a new review. */
  held: z.boolean().default(false),
  /** What nobody may overlook: the supplier added it after the approval, or somebody refused it. An approval ends both. */
  mark: z.enum(['', 'new', 'refused']).default(''),
  fingerprint: text(64),
  inputSchema: z.record(z.string(), z.unknown()).default({}),
  /** Whether the tool opens an interactive view in Copilot, or only works inside one. */
  view: z.enum(['none', 'opens', 'inside']).default('none'),
  operation: z
    .object({ method: text(10), path: text(1000) })
    .nullable()
    .default(null),
});
export type Tool = z.infer<typeof Tool>;

export const Protection = z.object({
  /** Which half of each tool call Microsoft Purview and Defender evaluate at the gateway. */
  purview: z.enum(['off', 'arguments', 'results', 'both']).default('both'),
  /** Calls per person per minute; 0 means no limit. */
  callsPerMinute: z.number().int().min(0).max(6000).default(60),
  label: z
    .object({ id: text(100), name: text(200) })
    .nullable()
    .default(null),
  reviewDays: z.union([z.literal(90), z.literal(180), z.literal(365)]).default(180),
});
export type Protection = z.infer<typeof Protection>;

export const Group = z.object({ id: z.uuid(), name: text(256) });
export const Audience = z.object({
  kind: z.enum(['me', 'groups', 'everyone']).default('me'),
  groups: z.array(Group).max(50).default([]),
});
export type Audience = z.infer<typeof Audience>;

export const Business = z.object({
  purpose: text(1000).default(''),
  /** Null until somebody says. The Studio never guesses it, because the reviewer relies on it. */
  dataClass: z.enum(DATA_CLASSES).nullable().default(null),
  dataRegion: text(200).default(''),
  thirdParties: text(600).default(''),
  owner: Person.nullable().default(null),
});
export type Business = z.infer<typeof Business>;

/** A gateway in Azure. The Studio publishes to it, and reads its log. */
export const AzureGateway = z.object({
  id: text(600),
  name: text(120),
  kind: z.enum(['ai-gateway', 'api-management']),
  /** What Azure calls its size, such as Consumption. It decides what API Management can do. */
  tier: text(40).default(''),
  /** It ends up in a policy of the gateway, so it can't be just any text. */
  hostname: z.string().regex(/^[A-Za-z0-9.-]{0,255}$/, 'A host name uses letters, numbers, dots and hyphens.'),
  server: Slug,
  namespace: z
    .string()
    .regex(/^[a-z][a-z0-9]{1,19}$/, 'Use 2 to 20 lowercase letters and numbers, starting with a letter.'),
});
export type AzureGateway = z.infer<typeof AzureGateway>;

export const PRODUCTS = ['aws', 'apigee', 'kong', 'mulesoft', 'litellm', 'databricks', 'another'] as const;
export type Product = (typeof PRODUCTS)[number];

/** A gateway of another vendor. The Studio knows whose product it is. Its settings and its log stay where they are. */
export const OtherGateway = z.object({ kind: z.literal('other'), product: z.enum(PRODUCTS) });
export type OtherGateway = z.infer<typeof OtherGateway>;

export const GatewayTarget = z.union([AzureGateway, OtherGateway]);
export type GatewayTarget = z.infer<typeof GatewayTarget>;

/** Everything a person can change. Every field has a default, so an unfinished draft is still valid. */
export const ConnectionInput = z.object({
  displayName: text(60).min(3, 'Give the connection a name of at least 3 characters.'),
  description: text(1000).default(''),
  /** Which of the Studio's own demo systems it reaches. The API works this out from the address, whatever it is sent. */
  demo: text(40).default(''),
  system: System,
  path: z.enum(PATHS).default('direct'),
  /** The gateway on its path. Where Microsoft calls the system from inside a network, the Studio reads the tools through this one. */
  gateway: GatewayTarget.nullable().default(null),
  signIn: SignIn.prefault({}),
  tools: z.array(Tool).max(500).default([]),
  protection: Protection.prefault({}),
  audience: Audience.prefault({}),
  business: Business.prefault({}),
});
export type ConnectionInput = z.infer<typeof ConnectionInput>;

/**
 * Brings a stored connection up to date. A private system behind the customer's gateway used to be a path of its own.
 * Whether Agent 365 knows that gateway is found out later. A sign-in used to know only the name of its header, no server
 * used to be built from others, and nothing used to say that a system is a demo.
 */
export function upgrade<T>(stored: T): T {
  const old = stored as {
    path?: string;
    system?: { builtFrom?: Piece[] };
    signIn?: { headerName?: string };
    demo?: string;
  };
  const { headerName, ...signIn } = old.signIn ?? {};
  const keys: SecretHeader[] = headerName ? [{ name: headerName, format: '{}', asks: ['API key'] }] : [];
  const system = { builtFrom: [], ...old.system };
  return {
    ...stored,
    ...(old.system ? { system, demo: old.demo ?? '' } : {}),
    ...(old.path === 'private' ? { path: 'gateway', system: { ...system, reachable: 'private' } } : {}),
    ...(old.signIn ? { signIn: { keys, headers: [], tokenParameters: [], ...signIn } } : {}),
  };
}

export const Approval = z.object({
  hash: text(64),
  by: Person,
  at: z.iso.datetime(),
  until: z.iso.datetime(),
  comment: text(1000).default(''),
  self: z.boolean().default(false),
});
export type Approval = z.infer<typeof Approval>;

export const Evidence = z.object({
  at: z.iso.datetime(),
  by: text(200),
  kind: text(60),
  result: z.enum(['pass', 'fail', 'info']),
  title: text(300),
  detail: text(4000).default(''),
});
export type Evidence = z.infer<typeof Evidence>;

export const Deployed = z.object({
  hash: text(64),
  at: z.iso.datetime(),
  by: Person,
  endpoint: text(600),
  tools: z.array(text(200)).max(500).default([]),
});
export type Deployed = z.infer<typeof Deployed>;

export const Scan = z.object({
  at: z.iso.datetime(),
  via: z.enum(['server', 'gateway', 'document', 'file']),
  added: z.array(text(128)).default([]),
  removed: z.array(text(128)).default([]),
  changed: z.array(z.object({ name: text(128), fields: z.array(text(40)) })).default([]),
});
export type Scan = z.infer<typeof Scan>;

/** What Microsoft's own network test found. It runs in Cowork's environment, from inside the customer's network. */
export const NetworkTest = z.object({
  at: z.iso.datetime(),
  /** Azure region whose delegated subnet the test ran in. */
  region: text(40),
  /** Address that Cowork's environment had in the customer's network. */
  from: text(45).default(''),
  nameServers: z.array(text(45)).max(10).default([]),
  /** Addresses that the system's name led to. */
  found: z.array(text(45)).max(10).default([]),
  connected: z.boolean().default(false),
  tls: text(20).default(''),
  issuer: text(300).default(''),
  /** Why it got no further. Empty when everything worked. */
  problem: text(400).default(''),
});
export type NetworkTest = z.infer<typeof NetworkTest>;

export const Connection = ConnectionInput.extend({
  id: z.uuid(),
  slug: Slug,
  state: z.enum(STATES),
  /** Separate from the state, because a live connection can have changes waiting for approval. */
  review: z
    .object({
      state: z.enum(['none', 'waiting', 'returned']).default('none'),
      by: Person.nullable().default(null),
      at: z.iso.datetime().nullable().default(null),
      comment: text(1000).default(''),
    })
    .prefault({}),
  approval: Approval.nullable().default(null),
  deployed: Deployed.nullable().default(null),
  /** The stored sign-in that plugins reuse, a hash of the settings it was made from, and when its credential ends. */
  reference: z
    .object({ id: text(200), hash: text(64), until: z.union([z.literal(''), z.iso.datetime()]).default('') })
    .nullable()
    .default(null),
  lastScan: Scan.nullable().default(null),
  /** The newest network test. Only a connection that WIQD made inside a network has one. */
  networkTest: NetworkTest.nullable().default(null),
  /** New definitions of tools that changed after approval, waiting for a reviewer. */
  pending: z.array(Tool).max(500).default([]),
  evidence: z.array(Evidence).max(60).default([]),
  createdBy: Person,
  createdAt: z.iso.datetime(),
  updatedBy: Person,
  updatedAt: z.iso.datetime(),
});
export type Connection = z.infer<typeof Connection>;

export const Skill = z.object({
  name: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/, 'Use lowercase letters, numbers and hyphens.'),
  description: text(1024).min(20, 'Say when Copilot should use this skill, in at least 20 characters.'),
  body: text(60000).min(1, 'Add instructions for this skill.'),
});
export type Skill = z.infer<typeof Skill>;

export const PluginInput = z.object({
  name: text(30).min(3, 'Give the plugin a name of 3 to 30 characters.'),
  summary: text(80).min(10, 'Describe the plugin in 10 to 80 characters.'),
  description: text(4000).default(''),
  version: z
    .string()
    .regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/, 'Use three numbers, such as 1.0.0.')
    .default('1.0.0'),
  publisher: z
    .object({ name: text(32).default(''), website: OptionalUrl, privacy: OptionalUrl, terms: OptionalUrl })
    .prefault({}),
  skills: z.array(Skill).max(20, 'A plugin can hold 20 skills.').default([]),
  connections: z.array(z.uuid()).max(10, 'A plugin can hold 10 connections.').default([]),
  audience: Audience.prefault({}),
});
export type PluginInput = z.infer<typeof PluginInput>;

export const Plugin = PluginInput.extend({
  id: z.uuid(),
  slug: Slug,
  state: z.enum(['draft', 'packaged', 'deployed', 'withdrawn']),
  titleId: text(200).default(''),
  appId: text(200).default(''),
  /** What Copilot itself calls the plugin. The page where people connect their account wants to know it. */
  copilotId: text(200).default(''),
  shareLink: text(2000).default(''),
  deployedVersion: text(20).default(''),
  package: z
    .object({ sha256: text(64), bytes: z.number().int(), at: z.iso.datetime() })
    .nullable()
    .default(null),
  evidence: z.array(Evidence).max(60).default([]),
  createdBy: Person,
  createdAt: z.iso.datetime(),
  updatedBy: Person,
  updatedAt: z.iso.datetime(),
});
export type Plugin = z.infer<typeof Plugin>;

/** Something to ask Copilot in a demo, and the systems that the answer comes from. */
export const Ask = z.object({ text: text(300).min(3), uses: z.array(text(60)).max(8).default([]) });
export type Ask = z.infer<typeof Ask>;

/**
 * What one demo is about: its story, and the connections and plugins that tell it. They exist once in the Studio, and
 * several workspaces can use the same ones.
 */
export const WorkspaceInput = z.object({
  name: text(40).min(3, 'Give the workspace a name of 3 to 40 characters.'),
  about: text(240).default(''),
  /** The ready-made demo that it came from. Empty for one that somebody put together. */
  recipe: text(40).default(''),
  connections: z.array(z.uuid()).max(100).default([]),
  plugins: z.array(z.uuid()).max(50).default([]),
  asks: z.array(Ask).max(8).default([]),
});
export type WorkspaceInput = z.infer<typeof WorkspaceInput>;

export const Workspace = WorkspaceInput.extend({
  id: z.uuid(),
  /** What was made for it. This can go together with the workspace, unless something else uses it. */
  made: z.array(z.uuid()).max(150).default([]),
  createdBy: Person,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Workspace = z.infer<typeof Workspace>;

export const JOB_KINDS = [
  'plugin.package',
  'plugin.deploy',
  'plugin.withdraw',
  'connector.create',
  'server.open',
  'server.close',
  'network.test',
  'studio.clear',
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JobStep = z.object({
  id: text(60),
  title: text(200),
  state: z.enum(['waiting', 'running', 'done', 'failed', 'skipped']),
  command: text(600).default(''),
  detail: text(4000).default(''),
  at: z.iso.datetime().nullable().default(null),
});
export type JobStep = z.infer<typeof JobStep>;

export const Job = z.object({
  id: z.uuid(),
  kind: z.enum(JOB_KINDS),
  /** The ID of what it is about, or the name that it has at Microsoft. */
  subjectId: text(200),
  subjectName: text(200),
  state: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  requestedBy: Person,
  requestedAt: z.iso.datetime(),
  /** Which copy of the Studio does it, and when that one last showed a sign of life. */
  runner: text(200).default(''),
  seenAt: z.iso.datetime().nullable().default(null),
  startedAt: z.iso.datetime().nullable().default(null),
  finishedAt: z.iso.datetime().nullable().default(null),
  steps: z.array(JobStep).max(30).default([]),
  error: text(4000).default(''),
});
export type Job = z.infer<typeof Job>;

/** Organization-wide rules. Every connection is checked against them before it can be approved. */
export const Rules = z.object({
  separateApprover: z.boolean().default(true),
  releasedOnly: z.boolean().default(false),
  gatewayForChanges: z.boolean().default(true),
  approvedOnly: z.boolean().default(false),
  purviewForConfidential: z.boolean().default(true),
  noDestructive: z.boolean().default(false),
  requireLabel: z.boolean().default(false),
});
export type Rules = z.infer<typeof Rules>;

export const RULE_TEXT: { id: keyof Rules; title: string; detail: string }[] = [
  {
    id: 'separateApprover',
    title: 'Someone else approves',
    detail: 'Whoever sends a connection cannot approve it. Somebody else has to. Demos are exempt.',
  },
  {
    id: 'gatewayForChanges',
    title: 'Data changes need a gateway',
    detail: 'Only where a tool can be blocked: at your gateway, or registered in Agent 365.',
  },
  {
    id: 'approvedOnly',
    title: 'Only approved tools within reach',
    detail: 'If a system offers more than you approve, an Azure gateway has to hide the rest.',
  },
  {
    id: 'purviewForConfidential',
    title: 'Purview reads confidential data',
    detail: 'A system with confidential data needs an Azure AI Gateway with the checks on.',
  },
  {
    id: 'releasedOnly',
    title: 'Released paths only',
    detail: 'No previews. What Agent 365 and the checks add to your own gateway stays allowed.',
  },
  { id: 'noDestructive', title: 'No deleting or canceling', detail: 'Tools that delete or cancel stay off.' },
  {
    id: 'requireLabel',
    title: 'Every connection has a label',
    detail: 'Makers choose a Microsoft Purview sensitivity label.',
  },
];

export const AuditEntry = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  who: Person,
  action: text(80),
  target: text(300),
  targetId: text(100).default(''),
  detail: text(2000).default(''),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export function slugify(value: string, max = 40): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return slug.length >= 3 ? slug : `${slug || 'item'}-app`.slice(0, max);
}
