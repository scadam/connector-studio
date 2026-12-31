import type { DemoWay } from './demos.ts';
import type { ConnectionInput, GatewayTarget, PathId, Product } from './model.ts';
import { isClassic, isManaged, type Method, methodOf } from './paths.ts';

/** Date these facts were last checked against Microsoft's own pages. Shown next to every one of them. */
export const FACTS_CHECKED = '2026-12-29';

export type Status = 'released' | 'preview' | 'not-available' | 'not-documented';

export interface Source {
  label: string;
  url: string;
  updated: string;
}

export const SOURCES = {
  privacy: {
    label: 'Data, privacy and security for Microsoft Copilot',
    url: 'https://learn.microsoft.com/en-us/copilot/plan/microsoft-365-copilot-privacy',
    updated: '2026-12-09',
  },
  egress: {
    label: 'Addresses that Copilot calls MCP servers from',
    url: 'https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors/federated-connectors-network-requirements',
    updated: '2026-10-28',
  },
  coworkEgress: {
    label: 'Network endpoints of Copilot Cowork',
    url: 'https://learn.microsoft.com/en-us/copilot/cowork/cowork-network-endpoints',
    updated: '2026-12-18',
  },
  contentActivities: {
    label: 'Report what an AI app does to Purview',
    url: 'https://learn.microsoft.com/en-us/graph/api/activitiescontainer-post-contentactivities',
    updated: '2026-02-10',
  },
  pluginSignIn: {
    label: 'How a plugin signs in to a system',
    url: 'https://learn.microsoft.com/en-us/plugins/plugin-authentication',
    updated: '2026-11-16',
  },
  dynamicRegistration: {
    label: 'Dynamic client registration for plugins',
    url: 'https://learn.microsoft.com/en-us/plugins/plugin-authentication-dynamic-client-registration',
    updated: '2026-11-16',
  },
  signInEvents: {
    label: 'Sign-ins in advanced hunting',
    url: 'https://learn.microsoft.com/en-us/defender-xdr/advanced-hunting-entraidsigninevents-table',
    updated: '2026-12-05',
  },
  conditionalAccess: {
    label: 'Plan Conditional Access',
    url: 'https://learn.microsoft.com/en-us/entra/identity/conditional-access/plan-conditional-access',
    updated: '2026-12-07',
  },
  dataProtection: {
    label: 'Data protection and auditing for Copilot',
    url: 'https://learn.microsoft.com/en-us/copilot/plan/architecture-data-protection-auditing',
    updated: '2026-11-19',
  },
  promptDefense: {
    label: 'Copilot’s own protections, step by step',
    url: 'https://learn.microsoft.com/en-us/copilot/plan/copilot-prompt-defense-in-depth',
    updated: '2026-11-03',
  },
  dspm: {
    label: 'Data Security Posture Management',
    url: 'https://learn.microsoft.com/en-us/purview/data-security-posture-management-learn-about',
    updated: '2026-12-10',
  },
  dspmRoles: {
    label: 'Who may see what in DSPM',
    url: 'https://learn.microsoft.com/en-us/purview/data-security-posture-management-permissions',
    updated: '2026-12-08',
  },
  agentInventory: {
    label: 'AI agents in Microsoft Defender',
    url: 'https://learn.microsoft.com/en-us/defender-xdr/security-for-ai/ai-agent-inventory',
    updated: '2026-12-10',
  },
  ediscovery: {
    label: 'Copilot data in eDiscovery',
    url: 'https://learn.microsoft.com/en-us/purview/edisc-search-copilot-data',
    updated: '2026-12-08',
  },
  retention: {
    label: 'Retention for Copilot',
    url: 'https://learn.microsoft.com/en-us/purview/retention-policies-copilot',
    updated: '2026-12-08',
  },
  riskyAi: {
    label: 'Policy templates of Insider Risk Management',
    url: 'https://learn.microsoft.com/en-us/purview/insider-risk-management-policy-templates',
    updated: '2026-12-08',
  },
  coworkAccess: {
    label: 'Who has access to Cowork',
    url: 'https://learn.microsoft.com/en-us/copilot/cowork/cowork-access',
    updated: '2026-12-18',
  },
  coworkUsage: {
    label: 'Usage report for Cowork',
    url: 'https://learn.microsoft.com/en-us/microsoft-365/admin/activity-reports/cowork-usage-report',
    updated: '2026-12-15',
  },
  coworkUse: {
    label: 'Use Copilot Cowork: approve actions',
    url: 'https://learn.microsoft.com/en-us/copilot/cowork/use-cowork',
    updated: '2026-12-18',
  },
  aiDashboard: {
    label: 'Security Dashboard for AI',
    url: 'https://learn.microsoft.com/en-us/security/security-for-ai/security-dashboard-for-ai',
    updated: '2026-09-11',
  },
  webAccess: {
    label: 'Data, privacy and security for web search',
    url: 'https://learn.microsoft.com/en-us/copilot/plan/manage-public-web-access',
    updated: '2026-12-15',
  },
  accessReviews: {
    label: 'Access reviews in Microsoft Entra',
    url: 'https://learn.microsoft.com/en-us/entra/id-governance/access-reviews-overview',
    updated: '2026-12-08',
  },
  workIq: {
    label: 'Ask Copilot through Work IQ',
    url: 'https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/a2a/overview',
    updated: '2026-12-16',
  },
  wiqdEval: {
    label: 'Evaluate a plugin with WIQD',
    url: 'https://microsoft.github.io/wiqd/extensions/provided/eval/cli/',
    updated: '2026-12-26',
  },
  coworkOverview: {
    label: 'Copilot Cowork overview',
    url: 'https://learn.microsoft.com/en-us/copilot/cowork/',
    updated: '2026-12-18',
  },
  coworkPlugins: {
    label: 'Build plugins for Copilot Cowork',
    url: 'https://learn.microsoft.com/en-us/copilot/cowork/cowork-plugin-development',
    updated: '2026-11-17',
  },
  coworkManage: {
    label: 'Manage Cowork plugins',
    url: 'https://learn.microsoft.com/en-us/copilot/cowork/cowork-manage-plugins',
    updated: '2026-12-09',
  },
  chatSkills: {
    label: 'Build skills for Microsoft 365 Copilot Chat',
    url: 'https://learn.microsoft.com/en-us/plugins/build-copilot-chat-skills',
    updated: '2026-12-15',
  },
  wiqdConnector: {
    label: 'Create a connector with WIQD',
    url: 'https://microsoft.github.io/wiqd/cli/connector/',
    updated: '2026-12-10',
  },
  byo: {
    label: 'Bring your own MCP server to the Agent 365 Tooling Gateway',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/manage-byo-mcp-server',
    updated: '2026-11-16',
  },
  toolsGateway: {
    label: 'Tools Gateway: connect your own gateway to Agent 365',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/manage-tools-gateway',
    updated: '2026-12-11',
  },
  azureInAgent365: {
    label: 'Connect Azure AI Gateway to Agent 365',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/connect-azure-ai-gateway',
    updated: '2026-12-11',
  },
  litellm: {
    label: 'Connect LiteLLM Gateway to Agent 365',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/connect-lite-gateway',
    updated: '2026-12-11',
  },
  litellmGuardrail: {
    label: "LiteLLM's guardrail for Agent 365",
    url: 'https://docs.litellm.ai/docs/proxy/guardrails/microsoft_agent_365',
    updated: '2026-12-26',
  },
  databricks: {
    label: 'Connect Databricks Unity Gateway to Agent 365',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/connected-platforms-databricks-unity-gateway',
    updated: '2026-12-17',
  },
  apigee: {
    label: 'Apigee: manage access to MCP tools',
    url: 'https://docs.cloud.google.com/apigee/docs/api-platform/apigee-mcp/manage-mcp-tool-access',
    updated: '2026-12-19',
  },
  toolsPage: {
    label: 'The Tools page of the Microsoft 365 admin center',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/agent-tools-overview',
    updated: '2026-12-11',
  },
  manageServers: {
    label: 'Manage plugins, skills and MCP servers in the admin center',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/admin/manage-plugins-skills-mcp-servers',
    updated: '2026-11-25',
  },
  serverOptions: {
    label: 'Understand MCP server options in Agent 365',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/tooling-servers-overview',
    updated: '2026-11-19',
  },
  buildServer: {
    label: 'Build a scenario-focused MCP server',
    url: 'https://learn.microsoft.com/en-us/microsoft-agent-365/add-mcp-tools-developer-experiences#build-a-scenario-focused-mcp-server',
    updated: '2026-10-23',
  },
  virtualServers: {
    label: 'Microsoft MCP management MCP server (preview)',
    url: 'https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-management',
    updated: '2026-12-17',
  },
  coworkConnectors: {
    label: 'Message center: Power Platform connectors in Cowork',
    url: 'https://mc.merill.net/message/MC1542062',
    updated: '2026-11-06',
  },
  dataPolicies: {
    label: 'Data policies of Power Platform',
    url: 'https://learn.microsoft.com/en-us/power-platform/admin/wp-data-loss-prevention',
    updated: '2026-10-16',
  },
  pluginCatalog: {
    label: 'Every ready-made plugin for Copilot',
    url: 'https://www.microsoft.com/en-us/copilot/features/plugins/catalog',
    updated: '2026-12-29',
  },
  connectors: {
    label: 'Every connector of Power Platform',
    url: 'https://learn.microsoft.com/en-us/connectors/connector-reference/',
    updated: '2026-12-29',
  },
  auditCopilot: {
    label: 'Audit records for Copilot and AI applications',
    url: 'https://learn.microsoft.com/en-us/purview/audit-copilot',
    updated: '2026-12-08',
  },
  defenderConnector: {
    label: 'Switch on security for AI in Microsoft Defender',
    url: 'https://learn.microsoft.com/en-us/defender-xdr/security-for-ai/get-started-defender-security-for-ai',
    updated: '2026-12-05',
  },
  apimAgent365: {
    label: 'Govern tools with Agent 365 and Azure API Management',
    url: 'https://learn.microsoft.com/en-us/azure/api-management/agent-365',
    updated: '2026-10-28',
  },
  apimTiers: {
    label: 'What each tier of API Management can do',
    url: 'https://learn.microsoft.com/en-us/azure/api-management/api-management-features',
    updated: '2026-06-25',
  },
  apimLimit: {
    label: 'Limit calls by key in API Management',
    url: 'https://learn.microsoft.com/en-us/azure/api-management/rate-limit-by-key-policy',
    updated: '2026-06-26',
  },
  aiGateway: {
    label: 'What is AI Gateway?',
    url: 'https://learn.microsoft.com/en-us/azure/ai-gateway/overview',
    updated: '2026-11-18',
  },
  aiGatewayRelease: {
    label: 'Azure AI Gateway is now generally available',
    url: 'https://techcommunity.microsoft.com/blog/IntegrationsonAzureBlog/azure-ai-gateway-is-now-generally-available-ship-faster-stay-in-control/4572644',
    updated: '2026-12-04',
  },
  aiGatewayNetwork: {
    label: 'Connect AI Gateway to a virtual network',
    url: 'https://ai.gateway.azure.com/docs/networking/vnet',
    updated: '2026-12-25',
  },
  coworkNetwork: {
    label: 'Virtual Network support for Power Platform',
    url: 'https://learn.microsoft.com/en-us/power-platform/admin/vnet-support-overview',
    updated: '2026-11-18',
  },
  subnetDelegation: {
    label: 'What is subnet delegation?',
    url: 'https://learn.microsoft.com/en-us/azure/virtual-network/subnet-delegation-overview',
    updated: '2025-07-29',
  },
  toolThreat: {
    label: 'Protect tool calls with Defender and Purview in AI Gateway',
    url: 'https://learn.microsoft.com/en-us/azure/ai-gateway/policy-tool-threat',
    updated: '2026-11-18',
  },
  defenderRules: {
    label: 'Protect AI agents in real time using Microsoft Defender',
    url: 'https://learn.microsoft.com/en-us/defender-xdr/security-for-ai/ai-agent-real-time-protection',
    updated: '2026-12-20',
  },
  purviewCowork: {
    label: 'Microsoft Purview for Copilot Cowork',
    url: 'https://learn.microsoft.com/en-us/purview/ai-copilot-cowork',
    updated: '2026-12-08',
  },
  purviewChat: {
    label: 'Microsoft Purview for Microsoft 365 Copilot',
    url: 'https://learn.microsoft.com/en-us/purview/ai-m365-copilot',
    updated: '2026-12-08',
  },
  purviewAgent365: {
    label: 'Microsoft Purview for Agent 365',
    url: 'https://learn.microsoft.com/en-us/purview/ai-agent-365',
    updated: '2026-12-08',
  },
  dlpCopilot: {
    label: 'Data loss prevention for Microsoft 365 Copilot',
    url: 'https://learn.microsoft.com/en-us/purview/dlp-microsoft365-copilot-location-learn-about',
    updated: '2026-12-09',
  },
  auditSearch: {
    label: 'Search the audit log',
    url: 'https://learn.microsoft.com/en-us/purview/audit-search',
    updated: '2026-12-08',
  },
  pluginRegistry: {
    label: 'Introducing the plugin registry',
    url: 'https://techcommunity.microsoft.com/blog/microsoft-copilot-blog/introducing-the-plugin-registry---one-place-to-discover-and-govern-plugins-for-m/4559682',
    updated: '2026-09-30',
  },
  autopilotPlugins: {
    label: 'Customize and extend what Autopilot can do',
    url: 'https://learn.microsoft.com/en-us/copilot/autopilot/plugins',
    updated: '2026-11-20',
  },
  codePlugins: {
    label: 'Use Copilot Code',
    url: 'https://learn.microsoft.com/en-us/copilot/code/use-code',
    updated: '2026-12-15',
  },
} satisfies Record<string, Source>;

/** What Azure AI Gateway costs. The free requests are shared by every AI Gateway in a subscription. */
export const AI_GATEWAY_COST = {
  short: 'Free up to 10,000 requests a month, then $500 a month',
  full: 'The first 10,000 requests a month are free, shared by every AI Gateway in the subscription. Above that, each gateway costs $500 a month for up to 10 million requests. Billing starts on January 1, 2027.',
  source: SOURCES.aiGatewayRelease,
};

/**
 * What makes the gateway's checks stop a call instead of only recording it. Microsoft documents this for Defender. It
 * documents no Purview policy that stops a call at the gateway.
 */
export const BLOCKING = {
  always: [
    'A tool that nobody approved',
    'A person without access',
    'A paused connection',
    'Too many requests in a minute',
    'A system that failed three times in a minute',
  ],
  stops: ['Keys, passwords and tokens', 'Malicious content', 'Disguised instructions', 'Email to an unsafe domain'],
  now: 'Until you add a rule, Defender records what it finds and lets the call through.',
  steps: [
    'In the Defender portal, open Settings, then Security for AI. Turn it on if it is off.',
    'Under Policies & rules, open Real-time protection and choose Create rule.',
    'Set the scope to all agents, choose what the rule stops, and create it.',
  ],
  reach: 'The rule covers every AI agent that Defender protects in your tenant, not only this gateway.',
  purview:
    'Purview takes part in each check. To stop sensitive data in the conversation itself, use a data loss prevention policy for Copilot.',
  portal: 'https://security.microsoft.com',
  source: SOURCES.defenderRules,
};

/** Kinds of gateway that a customer may run. What Microsoft can see and do depends on the kind. */
export const GATEWAY_KINDS = ['ai-gateway', 'api-management', 'litellm', 'databricks', 'other'] as const;
export type GatewayKind = (typeof GATEWAY_KINDS)[number];

export interface GatewayFacts {
  name: string;
  /** Whether Agent 365 can take it in, on its Tools Gateway page. */
  registers: boolean;
  /** How that is done, or why not. */
  how: string;
  source: Source;
}

export const GATEWAY_FACTS: Record<GatewayKind, GatewayFacts> = {
  'ai-gateway': {
    name: 'Azure AI Gateway',
    registers: true,
    how: 'A Global Administrator gives one consent. It covers every Azure gateway in the tenant, also later ones.',
    source: SOURCES.azureInAgent365,
  },
  'api-management': {
    name: 'Azure API Management',
    registers: true,
    how: 'It takes a v2 tier, and the same consent as for Azure AI Gateway.',
    source: SOURCES.apimAgent365,
  },
  litellm: {
    name: 'LiteLLM',
    registers: true,
    how: 'A Global Administrator enters its address and an API key.',
    source: SOURCES.litellm,
  },
  databricks: {
    name: 'Databricks Unity Gateway',
    registers: true,
    how: 'An administrator connects the Databricks workspace.',
    source: SOURCES.databricks,
  },
  other: {
    name: 'AWS, Apigee, Kong or another',
    registers: false,
    how: 'Agent 365 takes Azure, LiteLLM and Databricks gateways so far.',
    source: SOURCES.apigee,
  },
};

/** Gateways of other vendors, by the names that people know them by. */
export const PRODUCT_LABEL: Record<Product, string> = {
  aws: 'AWS',
  apigee: 'Google Apigee',
  kong: 'Kong',
  mulesoft: 'MuleSoft',
  litellm: 'LiteLLM',
  databricks: 'Databricks Unity Gateway',
  another: 'Another gateway',
};

/** The kind of a connection's gateway. Until one is chosen, an Azure AI Gateway stands for it. */
export const gatewayKind = (gateway: GatewayTarget | null): GatewayKind =>
  !gateway
    ? 'ai-gateway'
    : gateway.kind !== 'other'
      ? gateway.kind
      : gateway.product === 'litellm' || gateway.product === 'databricks'
        ? gateway.product
        : 'other';

export const gatewayName = (gateway: GatewayTarget | null): string =>
  gateway?.kind === 'other' ? PRODUCT_LABEL[gateway.product] : GATEWAY_FACTS[gatewayKind(gateway)].name;

/** Whether Agent 365 can take in a connection's gateway, and how that is done or why not. */
export const registrationOf = (gateway: GatewayTarget | null): Pick<GatewayFacts, 'registers' | 'how'> =>
  gateway?.kind === 'api-management' && isClassic(gateway)
    ? { registers: false, how: `Agent 365 takes in only the v2 tiers of API Management. Yours is ${gateway.tier}.` }
    : GATEWAY_FACTS[gatewayKind(gateway)];

export interface PathFacts {
  /** Says who stands between Copilot and the system. */
  title: string;
  /** The same in a word or two, for filters. */
  short: string;
  /** What happens on this path, in one short sentence for the map. */
  brief: string;
  line: string;
  bestFor: string;
  /** What somebody has to set up before the first connection can use it. */
  takes: string;
  /** What somebody pays for it, on top of the system itself. */
  cost: string;
  status: Status;
  /** What a preview means for this path. Empty for released paths. */
  warning: string;
  /** Parts of this path whose status differs from the path itself. */
  extras: { label: string; status: Status; note: string; only?: 'ai-gateway' | 'azure' }[];
  sources: Source[];
}

const NO_VIEWS: PathFacts['extras'][number] = {
  label: 'Interactive views',
  status: 'not-available',
  note: 'This gateway passes on text only, so a view would not open.',
};

/** The same whether Agent 365 knows the gateway or not. */
const GATEWAY_EXTRAS: PathFacts['extras'] = [
  {
    label: 'Purview and Defender checks on each call',
    status: 'preview',
    note: 'They need an Azure AI Gateway, a Microsoft Agent 365 license and a signed-in person. Findings are recorded; stopping a call needs a rule in Defender.',
    only: 'ai-gateway',
  },
  {
    label: "The gateway's way into a private network",
    status: 'preview',
    note: "Azure AI Gateway's link to a virtual network has no service level agreement yet.",
    only: 'ai-gateway',
  },
  {
    label: 'What happens when calls fail',
    status: 'not-documented',
    note: 'After three failed calls to an MCP server in about a minute, Azure AI Gateway refuses every call on that connection for a minute. A tool that reports a problem counts as a failure. Measured on December 27, 2026.',
    only: 'ai-gateway',
  },
  { ...NO_VIEWS, only: 'azure' },
];

const COPILOT_UNLISTED =
  "Microsoft's list of programs that may use a registered system has Copilot Studio, Visual Studio Code, Claude Code and GitHub Copilot CLI, but not Copilot itself. It worked in Cowork all the same, on October 20 and November 21, 2026.";

export const PATH_FACTS: Record<PathId, PathFacts> = {
  direct: {
    title: 'Direct to the MCP server',
    short: 'Direct',
    brief: 'Copilot calls it over the internet. Nothing stands in between.',
    line: 'Copilot calls the MCP server over the internet. No gateway stands in between.',
    bestFor: "Trusted suppliers' own servers, and public information.",
    takes: "Nothing. The server's address is enough.",
    cost: 'Nothing',
    status: 'released',
    warning: '',
    extras: [],
    sources: [SOURCES.coworkPlugins, SOURCES.manageServers, SOURCES.auditCopilot],
  },
  gateway: {
    title: 'Your API gateway',
    short: 'Your gateway',
    brief: "Azure, AWS, Apigee or any other. Agent 365 doesn't know it.",
    line: "Every call stops at a gateway that you run. Agent 365 doesn't know it, so only you see and decide what passes.",
    bestFor: 'Companies that already run a gateway, on Azure or elsewhere.',
    takes: 'A gateway that lets MCP through, such as Azure API Management, AWS AgentCore Gateway, Apigee or Kong.',
    cost: "Your gateway's own price",
    status: 'released',
    warning: '',
    extras: GATEWAY_EXTRAS,
    sources: [SOURCES.aiGateway, SOURCES.apimTiers, SOURCES.apigee, SOURCES.toolThreat, SOURCES.defenderRules],
  },
  registered: {
    title: 'Your API gateway, registered',
    short: 'Registered',
    brief: 'The same, registered in Agent 365. Admins see and block its tools.',
    line: 'Every call stops at your own gateway, and Agent 365 knows it. So administrators see its systems in the admin center, and can block them there.',
    bestFor: 'Business systems, REST APIs, and anything that changes data.',
    takes:
      'The same gateway, and one consent by a Global Administrator. It has to be an Azure, LiteLLM or Databricks gateway.',
    cost: "Your gateway's own price",
    status: 'preview',
    warning: 'What Agent 365 adds is a preview, in the Frontier program. Your gateway works without it.',
    extras: [
      {
        label: 'Seeing and blocking its tools in the admin center',
        status: 'preview',
        note: 'It needs the Frontier program. Single tools can be blocked for an Azure AI Gateway only.',
      },
      ...GATEWAY_EXTRAS,
    ],
    sources: [
      SOURCES.toolsGateway,
      SOURCES.apimAgent365,
      SOURCES.toolThreat,
      SOURCES.defenderRules,
      SOURCES.aiGatewayNetwork,
    ],
  },
  managed: {
    title: 'Microsoft Agent 365 Gateway',
    short: 'Agent 365 Gateway',
    brief: 'For MCP servers, REST APIs and Power Platform connectors. Four ways to get there.',
    line: "Microsoft calls the system for Copilot, so you run nothing yourself. Three of the four ways there lead through the gateway, which records each call. What WIQD connects goes through Microsoft's connector service instead.",
    bestFor: 'MCP servers, REST APIs and Power Platform connectors, with nothing of your own to run.',
    takes: 'Nothing in Azure. What else it takes depends on the way there.',
    cost: 'Nothing for the gateway',
    status: 'preview',
    warning: 'Systems of your own are a preview here, so Microsoft advises against production use.',
    extras: [NO_VIEWS],
    sources: [
      SOURCES.serverOptions,
      SOURCES.byo,
      SOURCES.virtualServers,
      SOURCES.coworkConnectors,
      SOURCES.wiqdConnector,
      SOURCES.defenderRules,
      SOURCES.toolsPage,
    ],
  },
  extended: {
    title: 'Microsoft Agent 365 Gateway, private',
    short: 'Agent 365 Gateway, private',
    brief: 'The same gateway, inside your network. Nothing faces the internet.',
    line: 'Microsoft calls the system from an address in your own network, through a subnet that you lend to Microsoft. Nothing of yours faces the internet.',
    bestFor: 'Internal systems that may not have a public front door at all, not even a gateway.',
    takes: 'Two subnets that you lend to Microsoft, and an administrator who joins its environment to them.',
    cost: 'Only your network',
    status: 'preview',
    warning: 'A private connection from Copilot to Azure is a preview, so try it before anything depends on it.',
    extras: [
      {
        label: 'The first call after a quiet time',
        status: 'not-documented',
        note: 'Microsoft starts its containers in your network when they are needed. Until they run, for up to two minutes, calls can fail. Measured on December 27, 2026.',
      },
      {
        label: 'Systems that were registered earlier',
        status: 'not-documented',
        note: 'Join the environment first, then register the system. One that was registered before never reached the network. Measured on October 20, 2026.',
      },
      {
        label: "Microsoft's other connections",
        status: 'not-documented',
        note: 'They run in the same environment. Expect them to leave through your network too, and give its subnets a way out to the internet.',
      },
      NO_VIEWS,
    ],
    sources: [SOURCES.coworkNetwork, SOURCES.subnetDelegation, SOURCES.byo, SOURCES.defenderRules],
  },
};

export interface MethodFacts {
  /** What somebody does, for a list to choose from. */
  title: string;
  /** The same in a word or two. */
  short: string;
  /** What it is, in one short sentence. */
  brief: string;
  line: string;
  /** What somebody has to do before the first connection works. */
  takes: string;
  bestFor: string;
  status: Status;
  /** What to know before choosing it. */
  warning: string;
  extras: PathFacts['extras'];
  source: Source;
}

/** The four ways to one of Microsoft's own paths. Every list keeps the order of `METHODS`. */
export const METHOD_FACTS: Record<Method, MethodFacts> = {
  connected: {
    title: 'Connected with WIQD',
    short: 'With WIQD',
    brief: "WIQD connects it through Microsoft's connector service. Nobody is asked.",
    line: "WIQD connects an MCP server or a REST API right away. The calls go through Microsoft's connector service, not through the Agent 365 Gateway. So no single call is recorded or checked.",
    takes: 'Nothing. WIQD makes the connection in about a minute, and nobody is asked.',
    bestFor: 'Trying something out, and systems with little to protect.',
    status: 'preview',
    warning: 'No administrator approves it, and no single call is recorded. Register the system when that matters.',
    extras: [
      {
        label: 'A REST API in a plugin',
        status: 'preview',
        note: 'Microsoft calls it a developer preview. The plugin deploys, and the connection answered on December 29, 2026.',
      },
    ],
    source: SOURCES.wiqdConnector,
  },
  registered: {
    title: 'Registered in Agent 365',
    short: 'Registered',
    brief: 'Your own MCP server. An administrator approves it, and each call is recorded.',
    line: 'You register an MCP server that runs somewhere, and an administrator approves it. From then on the Agent 365 Gateway records each call, and Defender reads it.',
    takes: 'One command of the Agent 365 CLI, and an approval in the Microsoft 365 admin center.',
    bestFor: 'MCP servers of your own that administrators should approve and watch.',
    status: 'preview',
    warning: 'Registering your own server is a preview, so Microsoft advises against production use.',
    extras: [{ label: 'Copilot as a program that may use it', status: 'not-documented', note: COPILOT_UNLISTED }],
    source: SOURCES.byo,
  },
  composed: {
    title: 'Built from connectors',
    short: 'Built',
    brief: 'A new MCP server without code, from connectors, Microsoft Graph, Dataverse and REST APIs.',
    line: 'You choose a few actions of Power Platform connectors, Microsoft Graph, Dataverse or REST APIs. Microsoft runs them as one MCP server.',
    takes: 'The actions that you want, and an administrator who allows the new server.',
    bestFor: 'One small server for one job, with a few actions of several systems.',
    status: 'preview',
    warning: 'The tool that builds these servers is a preview. Each person connects to its connectors once.',
    extras: [
      {
        label: 'Copilot as a program that may use it',
        status: 'not-documented',
        note: "Microsoft doesn't say yet which parts of Copilot may use a server that was built this way.",
      },
    ],
    source: SOURCES.virtualServers,
  },
  ready: {
    title: 'Ready-made connector',
    short: 'Ready-made',
    brief: 'Microsoft already runs an MCP server for it, as for Salesforce, ServiceNow and SAP.',
    line: 'Microsoft runs an MCP server for many Power Platform connectors, such as Salesforce, ServiceNow and SAP. Nothing has to be built. Administrators allow or block each one.',
    takes: 'Nothing. Each person signs in to the system once.',
    bestFor: 'Well-known products, without building or running anything.',
    status: 'released',
    warning:
      "The plugins in Copilot's own catalog are released. Putting such a connector into a plugin of your own isn't documented yet.",
    extras: [],
    source: SOURCES.coworkConnectors,
  },
};

/** One way to connect a system, with everything that makes it differ from the others. */
export interface Option {
  id: string;
  path: PathId;
  title: string;
  text: string;
  /** The kind of gateway, on the customer's own paths. */
  kind?: GatewayKind;
  /** The way to Microsoft, on Microsoft's own paths. */
  method?: Method;
  /** Set where it is about a REST API. */
  api?: boolean;
}

/** Every option there is, in the order of the paths. A demo tenant can have a live example of each one. */
export const OPTIONS: Option[] = [
  {
    id: 'direct',
    path: 'direct',
    title: 'Straight to an MCP server',
    text: 'On the internet, with nothing in between.',
  },
  {
    id: 'own-azure',
    path: 'gateway',
    kind: 'api-management',
    title: 'Your Azure gateway, by itself',
    text: 'API Management or AI Gateway, not in Agent 365.',
  },
  {
    id: 'own-other',
    path: 'gateway',
    kind: 'other',
    title: "Another vendor's gateway",
    text: 'AWS, Apigee, Kong, MuleSoft and others.',
  },
  {
    id: 'registered-azure',
    path: 'registered',
    kind: 'ai-gateway',
    title: 'Your Azure gateway, registered',
    text: 'Agent 365 lists its systems, and can block them.',
  },
  {
    id: 'registered-other',
    path: 'registered',
    kind: 'litellm',
    title: 'LiteLLM or Databricks, registered',
    text: 'The other two gateways that Agent 365 takes in.',
  },
  {
    id: 'connected-mcp',
    path: 'managed',
    method: 'connected',
    title: 'An MCP server, connected with WIQD',
    text: 'Connected in a minute. Nobody is asked.',
  },
  {
    id: 'connected-api',
    path: 'managed',
    method: 'connected',
    api: true,
    title: 'A REST API, connected with WIQD',
    text: 'The operations that you choose become tools.',
  },
  {
    id: 'registered-mcp',
    path: 'managed',
    method: 'registered',
    title: 'Your MCP server, registered',
    text: 'An administrator approves it in Agent 365.',
  },
  {
    id: 'composed',
    path: 'managed',
    method: 'composed',
    title: 'A server built from connectors',
    text: 'Also from Microsoft Graph, Dataverse and REST APIs.',
  },
  {
    id: 'ready',
    path: 'managed',
    method: 'ready',
    title: 'A ready-made connector',
    text: 'Salesforce, ServiceNow, SAP and about 220 more.',
  },
  {
    id: 'private-connected',
    path: 'extended',
    method: 'connected',
    title: 'A private system, with WIQD',
    text: "Cowork's environment is joined to your network.",
  },
  {
    id: 'private-registered',
    path: 'extended',
    method: 'registered',
    title: 'A private MCP server, registered',
    text: 'The same, with an approval and a record.',
  },
];

/** Whether a connection is an example of an option. */
export const isExampleOf = (
  { path, kind, method, api = false }: Option,
  c: Pick<ConnectionInput, 'path' | 'gateway' | 'system'>,
): boolean => {
  if (c.path !== path) return false;
  if (method) return methodOf(c) === method && (method !== 'connected' || (c.system.kind === 'openapi') === api);
  // Both Azure gateways stand for one option, and so do all the others.
  return !kind || (c.gateway?.kind === 'other') === (kind === 'other' || kind === 'litellm');
};

const INSIDE: Record<Method, string> = {
  connected:
    "Cowork's own environment joins your network through a subnet that you lend to Microsoft. Nothing of yours faces the internet, and nobody records the single calls.",
  registered:
    'The Agent 365 Gateway joins your network through a subnet that you lend to Microsoft. An administrator approves the system, and each call is recorded.',
  composed:
    'Agent 365 joins your network through a subnet that you lend to Microsoft. The server that it runs reaches your systems from there.',
  ready: '',
};

/**
 * Who stands in between. What WIQD connects has the same number as what passes the Agent 365 Gateway, because Microsoft
 * calls the system in both cases. But it doesn't pass that gateway, and must not look as if it did.
 */
export function betweenOf(path: PathId, method?: Method): Pick<PathFacts, 'title' | 'short'> {
  const { title, short } = PATH_FACTS[path];
  if (!isManaged(path) || method !== 'connected') return { title, short };
  const inside = path === 'extended' ? ', private' : '';
  return { title: `Microsoft's connector service${inside}`, short: `Connector service${inside}` };
}

/** What a path is for one connection. On Microsoft's own paths, the way there decides most of it. */
export function factsOf(c: Pick<ConnectionInput, 'path' | 'system'>): PathFacts & { method?: MethodFacts } {
  const facts = PATH_FACTS[c.path];
  if (!isManaged(c.path)) return facts;
  const method = METHOD_FACTS[methodOf(c)];
  const inside = c.path === 'extended';
  return {
    ...facts,
    ...betweenOf(c.path, methodOf(c)),
    method,
    brief: method.brief,
    line: inside ? INSIDE[methodOf(c)] : method.line,
    takes: inside ? `${facts.takes} ${method.takes}` : method.takes,
    status: inside ? facts.status : method.status,
    warning: inside ? facts.warning : method.warning,
    extras: [...method.extras, ...facts.extras],
    sources: [method.source, ...facts.sources.filter((s) => s !== method.source)],
  };
}

/** What sets a way apart from the others on the same path. */
export const wayLabel = ({ path, inside, apim, vendor, registered }: DemoWay): string => {
  if (path === 'direct') return 'Nothing in between';
  if (isManaged(path)) return METHOD_FACTS[registered ? 'registered' : 'connected'].title;
  const gateway = vendor ? PRODUCT_LABEL[vendor] : GATEWAY_FACTS[apim ? 'api-management' : 'ai-gateway'].name;
  return inside ? `${gateway}, to a private system` : gateway;
};

/** What a connection's name says in brackets, when two of them lead to the same system. */
export const asideOf = ({ path, inside, apim, vendor, registered }: DemoWay): string => {
  if (path === 'direct') return 'direct';
  if (path === 'managed') return registered ? 'registered' : 'via Microsoft';
  if (path === 'extended') return registered ? 'private, registered' : 'private, via Microsoft';
  return [inside ? 'private' : '', vendor ? `via ${PRODUCT_LABEL[vendor]}` : apim ? 'via API Management' : '']
    .filter(Boolean)
    .join(', ');
};

/** A part of Copilot. A plugin that is published once works in all of them. */
export interface CopilotPart {
  id: 'chat' | 'cowork' | 'autopilot' | 'code';
  name: string;
  /** What people would say to it. */
  ask: string;
  does: string;
  /** What a plugin does there. */
  plugins: string;
  /** What people need before they can use a plugin there. */
  needs: string;
  status: Status;
  source: Source;
}

export const COPILOT_PARTS: CopilotPart[] = [
  {
    id: 'chat',
    name: 'Chat',
    ask: 'Answer this for me',
    does: 'Quick questions, lookups and first drafts.',
    plugins: 'Brings skills and connections.',
    needs: "A Copilot license. Basic Chat isn't enough.",
    status: 'released',
    source: SOURCES.chatSkills,
  },
  {
    id: 'cowork',
    name: 'Cowork',
    ask: 'Do this for me',
    does: 'Whole tasks, from the request to the result.',
    plugins: 'Brings skills and connections, on web and desktop.',
    needs: 'A Copilot license, and usage-based billing.',
    status: 'released',
    source: SOURCES.coworkPlugins,
  },
  {
    id: 'autopilot',
    name: 'Autopilot',
    ask: 'Keep this moving for me',
    does: 'Ongoing work towards an outcome, also while people are away.',
    plugins: 'Brings skills and connections. People sign in once, when it first needs them.',
    needs: 'The Frontier program, and usage-based billing. For now, only in the United States.',
    status: 'preview',
    source: SOURCES.autopilotPlugins,
  },
  {
    id: 'code',
    name: 'Code',
    ask: 'Build this for me',
    does: 'Apps, dashboards and scripts from a description.',
    plugins: 'Takes the plugins of Chat and Cowork, in sessions that run in the cloud.',
    needs: 'A Copilot license, and usage-based billing. It is still rolling out.',
    status: 'released',
    source: SOURCES.codePlugins,
  },
];

export interface PurviewCapability {
  id: string;
  name: string;
  does: string;
  cowork: Status;
  chat: Status;
  gateway: Status;
  note: string;
  source: Source;
}

export const PURVIEW_CAPABILITIES: PurviewCapability[] = [
  {
    id: 'audit',
    name: 'Audit',
    does: 'Records who asked, which tools Copilot used, and each call at the Agent 365 Gateway or an Azure AI Gateway.',
    cowork: 'released',
    chat: 'released',
    gateway: 'released',
    note: 'Conversations arrive within 10 to 90 minutes. A call at the Agent 365 Gateway leaves one record. An Azure AI Gateway leaves one for each check, and none while the checks are off.',
    source: SOURCES.auditSearch,
  },
  {
    id: 'tool-check',
    name: 'Tool call checks',
    does: 'Defender reads what is sent to a tool and what comes back. At an Azure AI Gateway, Purview does too. A Defender rule can stop the call.',
    cowork: 'not-available',
    chat: 'not-available',
    gateway: 'preview',
    note: 'Released for Defender at the Agent 365 Gateway, and a preview at an Azure AI Gateway. Findings are recorded until you add a rule that blocks.',
    source: SOURCES.toolThreat,
  },
  {
    id: 'dlp',
    name: 'Data loss prevention',
    does: 'Stops Copilot from using labeled files, or prompts that contain sensitive information.',
    cowork: 'released',
    chat: 'released',
    gateway: 'not-documented',
    note: 'Blocking on prompt content is in preview. Files attached to a prompt are not scanned.',
    source: SOURCES.dlpCopilot,
  },
  {
    id: 'labels',
    name: 'Sensitivity labels',
    does: 'Honors the encryption and access rights on labeled content.',
    cowork: 'released',
    chat: 'released',
    gateway: 'not-documented',
    note: 'Answers from outside Microsoft 365 carry no label of their own.',
    source: SOURCES.purviewCowork,
  },
  {
    id: 'insider',
    name: 'Insider Risk Management',
    does: 'Spots risky patterns of AI use across people.',
    cowork: 'released',
    chat: 'released',
    gateway: 'not-documented',
    note: '',
    source: SOURCES.purviewCowork,
  },
  {
    id: 'communication',
    name: 'Communication Compliance',
    does: 'Reviews prompts and answers for conduct and regulatory concerns.',
    cowork: 'released',
    chat: 'released',
    gateway: 'not-documented',
    note: '',
    source: SOURCES.purviewCowork,
  },
  {
    id: 'ediscovery',
    name: 'eDiscovery and retention',
    does: 'Keeps, finds and exports conversations for legal and records needs.',
    cowork: 'released',
    chat: 'released',
    gateway: 'not-documented',
    note: '',
    source: SOURCES.purviewCowork,
  },
  {
    id: 'compliance-manager',
    name: 'Compliance Manager',
    does: 'Scores your setup against AI regulations.',
    cowork: 'not-available',
    chat: 'released',
    gateway: 'not-documented',
    note: 'Microsoft lists this as not supported for Cowork.',
    source: SOURCES.purviewCowork,
  },
];

export const STATUS_LABEL: Record<Status, string> = {
  released: 'Released',
  preview: 'Preview',
  'not-available': 'Not available',
  'not-documented': 'Not documented',
};
