import type { DemoWay } from './demos.ts';
import type { GatewayTarget, PathId, Product } from './model.ts';
import { isClassic } from './paths.ts';

/** Date these facts were last checked against Microsoft's own pages. Shown next to every one of them. */
export const FACTS_CHECKED = '2026-12-29';

export type Status = 'released' | 'preview' | 'private-preview' | 'not-available' | 'not-documented';

export interface Source {
  label: string;
  url: string;
  updated: string;
}

export const SOURCES = {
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
    label: 'Bring your own MCP server in the Microsoft 365 admin center',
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
  virtualServers: {
    label: 'Make an MCP server from a connector or an API, without code',
    url: 'https://learn.microsoft.com/en-us/microsoft-copilot-studio/mcp-management',
    updated: '2026-12-17',
  },
  coworkConnectors: {
    label: 'Message center: Cowork obeys the connector settings of the admin center',
    url: 'https://mc.merill.net/message/MC1542062',
    updated: '2026-11-06',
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
  /** The same where WIQD makes the connection, which asks nobody. Only Microsoft's own paths have that. */
  made?: string;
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
    title: "Microsoft's gateway",
    short: "Microsoft's",
    brief: 'The Agent 365 Tooling Gateway. Admins approve, each call is recorded.',
    made: 'The Agent 365 Tooling Gateway. WIQD connects it, and nobody is asked.',
    line: "Microsoft's own gateway calls the system for Copilot. Its full name is Agent 365 Tooling Gateway, and you run nothing yourself.",
    bestFor: 'MCP servers, REST APIs and Power Platform connectors, with nothing of your own to run.',
    takes: 'Nothing in Azure. You register the system in Agent 365, and an administrator approves it.',
    cost: 'Nothing for the gateway',
    status: 'preview',
    warning: 'Systems of your own are a preview here, so Microsoft advises against production use.',
    extras: [
      { label: 'Copilot as a program that may use it', status: 'not-documented', note: COPILOT_UNLISTED },
      NO_VIEWS,
    ],
    sources: [SOURCES.byo, SOURCES.virtualServers, SOURCES.wiqdConnector, SOURCES.defenderRules, SOURCES.toolsPage],
  },
  extended: {
    title: "Microsoft's gateway, private",
    short: 'Private',
    brief: 'The same gateway, inside your network. Nothing faces the internet.',
    made: 'The same gateway, inside your network. WIQD connects it, and nobody is asked.',
    line: "Microsoft's gateway gets an address in your own network, through a subnet that you lend to Microsoft. Nothing of yours faces the internet.",
    bestFor: 'Internal systems that may not have a public front door at all, not even a gateway.',
    takes: 'Two subnets that you lend to Microsoft, and an administrator who joins its environment to them.',
    cost: 'Only your network',
    status: 'private-preview',
    warning:
      "Joining Microsoft's environment to your network is a private preview. It needs a module from Microsoft that isn't public.",
    extras: [
      { label: 'Copilot as a program that may use it', status: 'not-documented', note: COPILOT_UNLISTED },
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

/** What a connection's name says in brackets, when two of them lead to the same system. */
export const asideOf = ({ path, inside, other, apim }: DemoWay): string => {
  if (path === 'direct') return 'direct';
  if (path === 'managed') return 'via Microsoft';
  if (path === 'extended') return 'private, via Microsoft';
  return [inside ? 'private' : '', other ? 'other gateway' : apim ? 'via API Management' : '']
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
    does: "Records who asked, which tools Copilot used, and each call at Microsoft's gateway or an Azure AI Gateway.",
    cowork: 'released',
    chat: 'released',
    gateway: 'released',
    note: "Conversations arrive within about 60 to 90 minutes. A call at Microsoft's gateway leaves one record. An Azure AI Gateway leaves one for each check, and none while the checks are off.",
    source: SOURCES.auditSearch,
  },
  {
    id: 'tool-check',
    name: 'Tool call checks',
    does: 'Defender reads what is sent to a tool and what comes back. At an Azure AI Gateway, Purview does too. A Defender rule can stop the call.',
    cowork: 'not-available',
    chat: 'not-available',
    gateway: 'preview',
    note: "Released for Defender at Microsoft's gateway, and a preview at an Azure AI Gateway. Findings are recorded until you add a rule that blocks.",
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
  'private-preview': 'Private preview',
  'not-available': 'Not available',
  'not-documented': 'Not documented',
};
