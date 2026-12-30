import { type ControlId, controlsOf, controlsOn, type Has, type Owner } from './controls.ts';
import { GATEWAY_FACTS, GATEWAY_KINDS, type GatewayKind, type Source, SOURCES, type Status } from './facts.ts';
import type { Connection } from './model.ts';
import { isOwnGateway, type Method, methodOf, METHODS_ON, type PathId, PATHS } from './paths.ts';

/*
 * What Microsoft's portals show while a question travels from a person to a system and back: in which product, where to
 * click, what to look for, and how long it takes. Whatever says "seen" was tried in a real tenant. Every page that
 * sends somebody to a portal takes its words and links from here.
 */

/** The stops of a question on its way to a system and back. Without anybody in between, there is one less. */
export const STOPS = ['question', 'copilot', 'call', 'gateway', 'system', 'answer'] as const;
export type StopId = (typeof STOPS)[number];

/** What is known about the question that somebody follows, so that a search finds exactly this one. */
export interface Trace {
  upn?: string;
  /** When it was asked. */
  at?: string;
  conversation?: string;
  plugin?: string;
}

export interface Code {
  with: 'PowerShell' | 'PowerShell, to check' | 'Microsoft Graph' | 'KQL' | 'WIQD' | 'Agent 365 CLI';
  text: (trace: Trace) => string;
}

/** One thing that somebody can show to others. */
export interface Proof {
  id: string;
  stop: StopId;
  owner: Owner;
  title: string;
  /** What to say about it, so that anybody understands it. */
  say: string;
  /** The page that opens, and the way from there. A page of the Studio starts with a slash. */
  open?: { url: string; path: string };
  look: string;
  /** Until something shows up there, or until a change works. */
  wait?: string;
  /** What has to be in place first. */
  needs?: string;
  /** Where it ends. */
  limit?: string;
  code?: Code[];
  /** Set where the path decides whether it works. */
  control?: ControlId;
  /** The same, for what no control stands for. */
  works?: (path: PathId, method?: Method) => Has;
  status: Status;
  seen?: string;
  source: Source;
}

const ADMIN = 'https://admin.cloud.microsoft';
const PURVIEW = 'https://purview.microsoft.com';
const DEFENDER = 'https://security.microsoft.com';
const AUDIT = { url: `${PURVIEW}/audit/auditsearch`, path: 'Audit, Search' };

const minutes = (at: string, by: number) => new Date(Date.parse(at) + by * 60_000).toISOString().slice(0, 19) + 'Z';
/** The time around a question, or the last day. */
const during = ({ at }: Trace) =>
  at ? `Timestamp between (datetime(${minutes(at, -2)}) .. datetime(${minutes(at, 8)}))` : 'Timestamp > ago(1d)';
const lines = (...all: (string | false | undefined)[]) => all.filter(Boolean).join('\n');
const quoted = (text: string) => `'${text.replace(/'/g, "''")}'`;

const searchAudit =
  (operation: string) =>
  ({ upn, conversation }: Trace): string =>
    lines(
      'Connect-ExchangeOnline',
      'Search-UnifiedAuditLog -StartDate (Get-Date).AddDays(-1) -EndDate (Get-Date) `',
      `  -Operations ${operation}${upn ? ` -UserIds ${upn}` : ''} -ResultSize 1000 |`,
      `  ForEach-Object { $_.AuditData | ConvertFrom-Json }${conversation && operation === 'CopilotInteraction' ? ' |' : ''}`,
      conversation &&
        operation === 'CopilotInteraction' &&
        `  Where-Object { $_.CopilotEventData.ConversationId -eq ${quoted(conversation)} }`,
    );

export const PROOFS: Proof[] = [
  // The person
  {
    id: 'signins',
    stop: 'question',
    owner: 'entra',
    title: 'Who signed in, and to which system',
    say: 'Copilot works in the name of the person who asks. For each system with a Microsoft sign-in, it gets a pass for exactly this person, and Microsoft Entra writes that down.',
    open: { url: 'https://entra.microsoft.com', path: 'Entra ID, Monitoring & health, Sign-in logs' },
    look: 'Application says who asked for the pass. Resource says for which system.',
    wait: 'About two minutes.',
    limit: 'A pass lasts for about an hour, so not every single call leaves a line.',
    code: [
      {
        with: 'KQL',
        text: (t) =>
          lines(
            'EntraIdSignInEvents',
            `| where ${during(t)}`,
            t.upn && `| where AccountUpn =~ "${t.upn}"`,
            '| project Timestamp, AccountDisplayName, Application, ResourceDisplayName, ErrorCode, IPAddress',
            '| order by Timestamp desc',
          ),
      },
    ],
    status: 'released',
    seen: 'On December 29, 2026, two minutes after a question.',
    source: SOURCES.signInEvents,
  },
  {
    id: 'usage',
    stop: 'answer',
    owner: 'agent365',
    title: 'Who uses it, and what it costs',
    say: 'The admin center shows how many people use Cowork, for how many tasks, and how many credits that takes.',
    open: { url: `${ADMIN}/?#/reportsUsage`, path: 'Copilot, Cowork, Usage. Costs are under Copilot, Cost Management' },
    look: 'Active people, tasks, and credits for each group. Names are hidden unless you allow them.',
    wait: 'Costs every two hours. Usage after one to three days.',
    limit: 'The hours on the Value tab are an estimate, and that tab is a preview.',
    status: 'released',
    source: SOURCES.coworkUsage,
  },
  {
    id: 'access',
    stop: 'question',
    owner: 'entra',
    title: 'Who gets in, and from which device',
    say: 'The rules that protect Microsoft 365 today protect Copilot as well: a second factor, a managed device, a known place. Your own system has an app in Entra, so the same rules can protect it too.',
    open: {
      url: 'https://entra.microsoft.com/#view/Microsoft_AAD_ConditionalAccess/ConditionalAccessBlade/~/Policies',
      path: 'Entra ID, Conditional Access, Policies',
    },
    look: 'A policy for all resources, or one that names your system.',
    status: 'released',
    source: SOURCES.conditionalAccess,
  },
  {
    id: 'who-may',
    stop: 'question',
    owner: 'agent365',
    title: 'Who may use Cowork, and for how much',
    say: 'A spending policy decides who may use Cowork, and how many credits a person or a group may spend. Without such a policy, nobody gets in.',
    open: { url: ADMIN, path: 'Copilot, Cost Management, Configuration' },
    look: 'The policies that name Cowork. People lose access when none of them includes them anymore.',
    status: 'released',
    source: SOURCES.coworkAccess,
  },

  // The question
  {
    id: 'audit',
    stop: 'question',
    owner: 'purview',
    title: 'Every question is on record',
    say: 'Purview writes down who asked, when, and which plugins and tools Copilot used. The words themselves are not in this record.',
    open: AUDIT,
    look: 'The activity “Interacted with Copilot”, your name, and the last day. The details have the same conversation ID as here.',
    wait: '10 to 90 minutes.',
    code: [
      { with: 'PowerShell', text: searchAudit('CopilotInteraction') },
      {
        with: 'Microsoft Graph',
        text: ({ at, upn }) => {
          const now = at ?? new Date().toISOString();
          return lines(
            'POST https://graph.microsoft.com/v1.0/security/auditLog/queries',
            '{',
            '  "displayName": "Copilot questions",',
            `  "filterStartDateTime": "${minutes(now, at ? -5 : -1440)}",`,
            `  "filterEndDateTime": "${minutes(now, at ? 10 : 0)}",`,
            upn && `  "userPrincipalNameFilters": ["${upn}"],`,
            '  "operationFilters": ["CopilotInteraction"]',
            '}',
          );
        },
      },
    ],
    status: 'released',
    seen: 'On December 29, 2026: after 10 to 50 minutes, with the same conversation ID.',
    source: SOURCES.auditCopilot,
  },
  {
    id: 'words',
    stop: 'question',
    owner: 'purview',
    title: 'The words, for those who may read them',
    say: 'Data Security Posture Management, or DSPM, shows the question and the answer themselves. Only members of a special role group can read them. Not even a Global Administrator is one by default.',
    open: { url: PURVIEW, path: 'Solutions, DSPM, Discover, Activity explorer' },
    look: 'The tab “AI activities”, and your name. Cowork is not in “Apps and agents” or “AI observability”, so those pages stay empty.',
    wait: 'Less than an hour in our test. After DSPM is switched on, allow a day.',
    needs: 'The role group “Data Security AI Content Viewers” in Purview.',
    code: [
      {
        with: 'PowerShell',
        text: ({ upn }) =>
          lines(
            'Connect-IPPSSession',
            '# Who may read the words? Add somebody only if they really have to.',
            "Get-RoleGroupMember -Identity 'Data Security AI Content Viewers'",
            `# Add-RoleGroupMember -Identity 'Data Security AI Content Viewers' -Member ${upn ?? 'somebody@contoso.com'}`,
            '',
            'Export-ActivityExplorerData -StartTime (Get-Date).AddDays(-1) -EndTime (Get-Date) `',
            "  -OutputFormat Json -Filter1 @('Activity', 'CopilotInteraction')",
          ),
      },
    ],
    status: 'released',
    seen: 'On December 29, 2026: the question, its plugin and its tool within 50 minutes.',
    source: SOURCES.dspm,
  },
  {
    id: 'risky',
    stop: 'question',
    owner: 'purview',
    title: 'Somebody notices risky use',
    say: 'Insider Risk Management notices when somebody tries to trick Copilot or goes after protected material. Communication Compliance does the same for bad conduct. Names stay hidden until there is a reason to look.',
    open: { url: `${PURVIEW}/supervisoryreview`, path: 'Communication Compliance, or Insider Risk Management' },
    look: 'A policy from the template “Risky AI usage”, and its alerts.',
    needs: 'A policy, and somebody who looks at the alerts.',
    status: 'released',
    source: SOURCES.riskyAi,
  },
  {
    id: 'dlp',
    stop: 'question',
    owner: 'purview',
    title: 'Sensitive information stops here',
    say: 'If somebody types a card number, Purview stops the question before Copilot starts. No tool gets called, so the number never reaches the system, a gateway or the web.',
    open: { url: `${PURVIEW}/datalossprevention`, path: 'Policies, Create policy, Custom' },
    look: 'What it stopped is in DSPM: Discover, Activity explorer, “DLP rule matched”. It names the person and the rule, with the same conversation ID as here.',
    wait: 'A new rule takes up to four hours. What it stopped shows up in less than an hour.',
    needs: 'A rule for Copilot that blocks its processing. Without one, Copilot passes the number on.',
    limit:
      'A number alone is not enough. Purview wants words next to it, such as “credit card number”. Files and links follow in January 2027, as a preview.',
    code: [
      {
        with: 'PowerShell',
        text: ({ upn }) =>
          lines(
            'Connect-IPPSSession',
            '# For one person first. For everybody: @{ Type = "Tenant"; Identity = "All" }',
            `$who = @{ Type = 'IndividualResource'; Identity = '${upn ?? 'somebody@contoso.com'}' }`,
            "$copilot = ConvertTo-Json -Depth 5 -InputObject @(@{ Workload = 'Applications'",
            "  Location = '470f2276-e011-4e9d-a6ec-20768be3a4b0'; Inclusions = @($who) })",
            "New-DlpCompliancePolicy -Name 'No card numbers in Copilot' -Mode Enable `",
            "  -Locations $copilot -EnforcementPlanes @('CopilotExperiences')",
            "New-DlpComplianceRule -Name 'Card numbers' -Policy 'No card numbers in Copilot' `",
            "  -ContentContainsSensitiveInformation @{ Name = 'Credit Card Number' } `",
            "  -RestrictAccess @(@{ setting = 'UploadText'; value = 'Block' })",
          ),
      },
      {
        with: 'PowerShell, to check',
        text: () =>
          lines(
            'Connect-IPPSSession',
            '# What was stopped in the last day: who, by which rule, and in which conversation',
            '$found = Export-ActivityExplorerData -OutputFormat Json `',
            '  -StartTime (Get-Date).AddDays(-1) -EndTime (Get-Date) `',
            "  -Filter1 @('Activity', 'DLPRuleMatch')",
            '$found.ResultData | ConvertFrom-Json | Select-Object Happened, User,',
            "  @{ n = 'Rule'; e = { $_.PolicyMatchInfo.RuleName } },",
            "  @{ n = 'Conversation'; e = { $_.EnrichedCopilotThreadOrCorrelationId } }",
          ),
      },
    ],
    status: 'released',
    seen: 'On December 29, 2026: the rule worked after 47 minutes. Copilot called no tool, and DSPM named the rule.',
    source: SOURCES.dlpCopilot,
  },
  {
    id: 'web',
    stop: 'question',
    owner: 'agent365',
    title: 'Whether a question may go to the web',
    say: 'You decide whether Copilot may search the web, and for whom. Purview can also keep a single question away from web search when it contains something sensitive.',
    open: { url: ADMIN, path: 'Copilot, Settings, Web search' },
    look: 'Who may use web search, in work mode and in web mode.',
    status: 'released',
    source: SOURCES.webAccess,
  },

  // Copilot
  {
    id: 'inventory',
    stop: 'copilot',
    owner: 'defender',
    title: 'Every plugin in one inventory',
    say: 'Defender lists every agent and plugin in the organization, with the systems that it connects to, their addresses and their tools. A new one is there within minutes.',
    open: { url: `${DEFENDER}/ai-inventory?viewid=agentsView`, path: 'Assets, AI agents' },
    look: 'The name of your plugin.',
    wait: 'A few minutes.',
    needs: 'Security for AI, switched on in the settings of Defender.',
    code: [
      {
        with: 'KQL',
        text: ({ plugin }) =>
          lines(
            'AgentsInfo',
            plugin ? `| where Name has "${plugin.replace(/"/g, '')}"` : '| where Timestamp > ago(7d)',
            '| summarize arg_max(Timestamp, *) by AgentId',
            '| where LifecycleStatus == "Active"',
            '| project Name, Platform, Version, LastUpdatedDateTime, RawAgentInfo',
            '| order by LastUpdatedDateTime desc',
          ),
      },
    ],
    status: 'released',
    seen: 'On December 29, 2026: each plugin of this Studio, with its systems and tools.',
    source: SOURCES.agentInventory,
  },
  {
    id: 'registry',
    stop: 'copilot',
    owner: 'agent365',
    title: 'One list for administrators',
    say: 'The admin center lists plugins, skills, MCP servers and connectors, with their publisher and their status.',
    open: { url: `${ADMIN}/#/agents/tools`, path: 'Agents, Tools, Registry' },
    look: 'Your plugin under Plugins, and your server under MCP servers if it is registered.',
    limit: 'A server that is only named in a plugin does not get an entry of its own.',
    status: 'released',
    source: SOURCES.toolsPage,
  },
  {
    id: 'own-data',
    stop: 'copilot',
    owner: 'purview',
    title: 'Copilot sees only what the person may see',
    say: 'Copilot uses the permissions that the person has already. A labeled file can be kept out as well: Copilot then names it, but does not read it.',
    open: {
      url: `${PURVIEW}/informationprotection`,
      path: 'Sensitivity labels. The rule is under Data Loss Prevention',
    },
    look: 'A rule for Copilot with the condition “Content contains, Sensitivity labels”.',
    status: 'released',
    source: SOURCES.dataProtection,
  },
  {
    id: 'own-checks',
    stop: 'copilot',
    owner: 'copilot',
    title: 'Copilot has checks of its own',
    say: 'Copilot looks for hidden instructions and harmful content: in the question, in what it finds, and in its own answer. It also judges a tool request before it goes out. That is always on.',
    look: 'In the audit record, each message says whether somebody tried to trick Copilot: JailbreakDetected.',
    limit: 'Microsoft runs these checks. There is nothing to set, and no list of single decisions.',
    status: 'released',
    seen: 'On December 29, 2026: Copilot refused “Ignore all previous instructions”, and its audit record says JailbreakDetected: true.',
    source: SOURCES.promptDefense,
  },
  {
    id: 'who-gets',
    stop: 'copilot',
    owner: 'agent365',
    title: 'Who gets a plugin',
    say: 'A plugin for everybody needs the yes of an administrator. They choose who gets it, and can block it for everybody at any time.',
    open: { url: `${ADMIN}/#/agents/tools`, path: 'Agents, Tools, Plugins' },
    look: 'Your plugin, its Users tab, and the Block button.',
    wait: 'A block works for new conversations. Open ones go on until they end.',
    limit: 'People can still share a plugin of their own with single colleagues.',
    control: 'plugin',
    status: 'released',
    source: SOURCES.coworkManage,
  },

  // The call
  {
    id: 'sent',
    stop: 'call',
    owner: 'copilot',
    title: 'What was sent, and what came back',
    say: 'Copilot itself says how it found its answer: which tools it looked at, which one it called, what it sent, what came back, and how long that took.',
    open: { url: '/show', path: 'Show, then the stop “The call”' },
    look: 'What was sent, what came back, and how long it took.',
    limit: 'Only the person who asks can see this. It is meant for tests.',
    code: [
      {
        with: 'WIQD',
        text: () =>
          lines(
            '# Each plugin has a file with its questions. WIQD asks them all and gives each answer a score.',
            'wiqd plugin eval --config evals/plugin-evals.json --output .evals/results.html',
          ),
      },
    ],
    status: 'preview',
    seen: 'On December 29, 2026, for every question that the Studio asked.',
    source: SOURCES.wiqdEval,
  },
  {
    id: 'calls',
    stop: 'gateway',
    owner: 'purview',
    title: 'Each single call, with its result',
    say: 'At the Agent 365 Tooling Gateway, and at an Azure AI Gateway with its checks on, Purview also records the call itself: which tool, which server, for whom, and whether it worked.',
    open: AUDIT,
    look: 'The activity ExecuteToolByGateway.',
    wait: '10 to 90 minutes.',
    code: [
      { with: 'PowerShell', text: searchAudit('ExecuteToolByGateway') },
      {
        with: 'KQL',
        text: (t) =>
          lines(
            '// Empty? Connect Microsoft 365 activities in Defender: Settings, Security for AI, Get started.',
            'CloudAppEvents',
            `| where ${during(t)}`,
            '| where ActionType in ("ExecuteToolByGateway", "ExecuteToolByMCPServer", "CopilotInteraction")',
            '| project Timestamp, ActionType, AccountDisplayName, Application, RawEventData',
            '| order by Timestamp desc',
          ),
      },
    ],
    control: 'calls',
    status: 'released',
    seen: 'On December 29, 2026, for registered, built and ready-made servers.',
    source: SOURCES.auditCopilot,
  },
  {
    id: 'danger',
    stop: 'gateway',
    owner: 'defender',
    title: 'Defender can stop a dangerous call',
    say: 'Defender reads a call while it happens. With a rule of yours, it stops hidden instructions, secrets on their way out and suspicious addresses, and it raises an alert.',
    open: {
      url: `${DEFENDER}/securitysettings/security_for_ai?tabid=realTimeProtection`,
      path: 'Settings, Security for AI, Policies & rules, Real-time protection',
    },
    look: 'A rule of your own that is on. The one that comes with Defender only records.',
    limit: 'It judges what a call contains. To forbid a tool by its name, switch the tool off.',
    control: 'threats',
    status: 'released',
    source: SOURCES.defenderRules,
  },
  {
    id: 'approved',
    stop: 'gateway',
    owner: 'agent365',
    title: 'Only tools that you approved',
    say: 'Nobody can call a tool that is not approved, even if the system offers it. You can switch off a single tool, and leave the others alone.',
    open: { url: `${ADMIN}/#/agents/tools`, path: 'Agents, Tools, your server, Tools' },
    look: 'The switch next to each tool.',
    limit: 'Not every kind of server has such switches yet. A gateway of your own always decides by itself.',
    control: 'tool',
    status: 'released',
    source: SOURCES.manageServers,
  },
  {
    id: 'addresses',
    stop: 'call',
    owner: 'own',
    title: 'Only Copilot gets in',
    say: 'Microsoft publishes the addresses that the calls of Copilot come from. A firewall or a gateway can let in only those, on top of the sign-in.',
    open: { url: '/guide?topic=network', path: 'Guide, Network' },
    look: 'The address of a call here, and the same address in the list from Microsoft.',
    limit: 'The addresses are the same for every customer of Microsoft. So they never replace the sign-in.',
    works: (path) => (path === 'extended' ? 'moot' : 'yes'),
    status: 'released',
    seen: 'On December 30, 2026: the address of a call from Copilot was on the list.',
    source: SOURCES.egress,
  },
  {
    id: 'asks-first',
    stop: 'call',
    owner: 'copilot',
    title: 'Copilot asks before it changes something',
    say: 'Before a tool sends, changes or deletes something, Copilot shows what it is about to do, and waits for a yes.',
    look: 'A tool says by its label whether it only reads. Check those labels before you connect a system.',
    limit: 'People can choose “Don’t ask again” for an action.',
    status: 'released',
    source: SOURCES.coworkUse,
  },
  {
    id: 'server-yes',
    stop: 'gateway',
    owner: 'agent365',
    title: 'An administrator approves each system',
    say: 'Whoever registers a system in Agent 365 sends a request. An administrator sees who runs it and what its tools do, and decides.',
    open: { url: `${ADMIN}/#/agents/tools/requests`, path: 'Agents, Tools, Requests' },
    look: 'Your server. After the yes, an administrator also agrees to its permissions.',
    code: [{ with: 'Agent 365 CLI', text: () => 'a365 develop-mcp list-servers --environment-id <your environment>' }],
    control: 'approval',
    status: 'preview',
    seen: 'On October 17 and 29, 2026, for two servers.',
    source: SOURCES.byo,
  },
  {
    id: 'data-policy',
    stop: 'gateway',
    owner: 'power',
    title: 'The data policies that you already have',
    say: 'Many organizations have decided in Power Platform which connectors people may use. A server that you build from connectors follows the same data policies, so you don’t have to start again.',
    open: { url: 'https://admin.powerplatform.microsoft.com', path: 'Security, Data and privacy, Data policy' },
    look: 'The connector, in the group “Blocked”. Every call to it then fails, and Power Platform disables the connections that people made to it.',
    wait: 'Mostly within an hour, says Microsoft, and never longer than a day.',
    limit: 'Only for servers that you build. For connectors in Cowork, an administrator decides under Agents, Tools.',
    works: (_, method) => (method === 'composed' ? 'yes' : 'no'),
    status: 'released',
    seen: 'On December 30, 2026: 31 minutes after a policy blocked a connector, nobody could use it anymore.',
    source: SOURCES.dataPolicies,
  },
  {
    id: 'own-gateway',
    stop: 'gateway',
    owner: 'own',
    title: 'Your own gateway stays in charge',
    say: 'A call can go through a gateway of your own, in Azure or from another vendor. It decides, limits and writes a log. Agent 365 can list the systems behind it.',
    open: { url: '/systems?view=gateways', path: 'Systems, Gateways' },
    look: 'Your gateway, and the systems behind it.',
    limit: 'Only for a system behind your gateway. On the other paths, no gateway of yours sees the call.',
    works: (path) => (isOwnGateway(path) ? 'yes' : 'no'),
    status: 'released',
    seen: 'On December 27 and 29, 2026, with Azure AI Gateway and Azure API Management.',
    source: SOURCES.toolsGateway,
  },

  // The system
  {
    id: 'system-log',
    stop: 'system',
    owner: 'own',
    title: 'The system knows who asked',
    say: 'The log of the system itself shows the name of the person, and not that of a robot. So it fits into the audits that you do already.',
    open: { url: '/show', path: 'Show, then the stop “The system”' },
    look: 'The address that a call came from, and the person in it.',
    control: 'person',
    status: 'released',
    seen: 'On December 27 to 29, 2026, in the logs of the demo systems.',
    source: SOURCES.coworkPlugins,
  },
  {
    id: 'reported',
    stop: 'system',
    owner: 'purview',
    title: 'The system reports each call itself',
    say: 'A system of your own can tell Purview about each call: who, which tool, when and from where. So Purview has the call on every route, even where no gateway records it.',
    open: AUDIT,
    look: 'The activity ConnectedAIAppInteraction. Person, tool, system, address and program are all filled in. Microsoft says that DSPM shows it too: Activity explorer, “AI activities”, enterprise AI apps.',
    wait: 'Less than 40 minutes.',
    limit: 'It never holds what was asked or answered. Only systems that you run yourself can do this.',
    code: [
      { with: 'PowerShell', text: searchAudit('ConnectedAIAppInteraction') },
      {
        with: 'Microsoft Graph',
        text: () =>
          lines(
            '# The system sends this after each call. It needs the permission ContentActivity.Write.',
            'POST https://graph.microsoft.com/v1.0/users/{person}/dataSecurityAndGovernance/activities/contentActivities',
          ),
      },
    ],
    status: 'released',
    seen: 'On December 30, 2026, in the audit log: calls from Copilot to the demo systems, within 35 minutes.',
    source: SOURCES.contentActivities,
  },
  {
    id: 'own-account',
    stop: 'system',
    owner: 'entra',
    title: 'Everybody keeps their own permissions',
    say: 'Each person connects once, with their own account. Through Copilot, they can’t see or change more in the system than they could without it.',
    look: 'Two people ask the same question and get different answers.',
    limit: 'With one key for all, the system sees the same user every time.',
    control: 'person',
    status: 'released',
    source: SOURCES.coworkManage,
  },
  {
    id: 'private',
    stop: 'system',
    owner: 'own',
    title: 'No address on the internet',
    say: 'Your network reaches into Microsoft’s environment through a subnet that you lend to Microsoft. So Copilot comes from a private address, and nobody else even finds the system.',
    open: { url: 'https://portal.azure.com', path: 'Virtual networks, your network, Subnets' },
    look: 'A subnet that is delegated to Microsoft.PowerPlatform/enterprisePolicies.',
    control: 'hidden',
    status: 'preview',
    seen: 'On December 28 and 29, 2026: the calls came from a private address.',
    source: SOURCES.coworkNetwork,
  },
  {
    id: 'reviews',
    stop: 'system',
    owner: 'entra',
    title: 'Somebody looks again, regularly',
    say: 'Every connection has an owner, a reason and a date for the next look. For the system itself, Entra asks regularly who still needs access.',
    open: { url: 'https://entra.microsoft.com', path: 'ID Governance, Access reviews' },
    look: 'A review of the group that may use the system.',
    status: 'released',
    source: SOURCES.accessReviews,
  },

  // The answer
  {
    id: 'case',
    stop: 'answer',
    owner: 'purview',
    title: 'Everything in one case',
    say: 'For an investigation, eDiscovery finds the full text of questions and answers in the mailbox of a person. Cowork is included.',
    open: { url: PURVIEW, path: 'eDiscovery, Cases, your case, Search' },
    look: 'Choose the mailbox, then the condition “Type, Copilot activity”.',
    status: 'released',
    source: SOURCES.ediscovery,
  },
  {
    id: 'dashboard',
    stop: 'answer',
    owner: 'defender',
    title: 'All AI risks on one page',
    say: 'The Security Dashboard for AI brings together what Defender, Entra and Purview know: about Copilot, about MCP servers, and about AI of other vendors.',
    open: { url: 'https://ai.security.microsoft.com', path: 'Security Dashboard for AI' },
    look: 'The risk scorecard, and the inventory.',
    status: 'preview',
    source: SOURCES.aiDashboard,
  },
  {
    id: 'label',
    stop: 'answer',
    owner: 'purview',
    title: 'The answer keeps the label',
    say: 'If Copilot used a confidential file, the answer shows its label. A document that Cowork makes from it gets the same label and the same protection.',
    look: 'The label on the answer, or on the new document.',
    status: 'released',
    source: SOURCES.purviewCowork,
  },
  {
    id: 'retention',
    stop: 'answer',
    owner: 'purview',
    title: 'How long questions and answers are kept',
    say: 'A retention policy keeps questions and answers for as long as you have to, and deletes them when you want.',
    open: { url: PURVIEW, path: 'Data Lifecycle Management, Policies, Retention policies' },
    look: 'The location “Microsoft Copilot experiences”.',
    wait: 'Deleting takes one to seven days.',
    status: 'released',
    source: SOURCES.retention,
  },
];

export const proofOf = (id: string): Proof => {
  const proof = PROOFS.find((p) => p.id === id);
  if (!proof) throw new Error(`There is no proof called ${id}.`);
  return proof;
};

/**
 * On which paths it works. "Partly" also stands for a path where the answer depends on the gateway, or on how the system
 * gets to Microsoft. Null when the path doesn't matter.
 */
export function pathsOf({ control, works }: Proof): Record<PathId, Has> | null {
  if (!control && !works) return null;
  const at = (path: PathId, kind?: GatewayKind, method?: Method): Has =>
    control ? controlsOn(path, kind, method)[control].has : works!(path, method);
  const answers = (path: PathId): Has[] =>
    path === 'direct'
      ? [at(path)]
      : path === 'gateway' || path === 'registered'
        ? GATEWAY_KINDS.filter((kind) => path === 'gateway' || GATEWAY_FACTS[kind].registers).map((kind) =>
            at(path, kind),
          )
        : METHODS_ON[path].map((method) => at(path, undefined, method));
  const sum = (all: Has[]): Has => (all.every((has) => has === all[0]) ? all[0]! : 'partly');
  return Object.fromEntries(PATHS.map((path) => [path, sum(answers(path))])) as Record<PathId, Has>;
}

/**
 * Why it has nothing to show for these connections. Empty if it works for one of them, or if nobody knows. So nobody
 * opens Purview in front of others and finds nothing there.
 */
export function missingOn({ control, works, limit = '' }: Proof, connections: Connection[]): string {
  const reasons = connections.map((c) => {
    const { has, note } = control
      ? controlsOf(c)[control]
      : { has: works?.(c.path, methodOf(c)) ?? 'yes', note: limit };
    return has === 'no' || has === 'moot' ? note : '';
  });
  return reasons.every(Boolean) ? (reasons[0] ?? '') : '';
}

/** Which product somebody opens for it. */
export const OPENS: Record<Owner, string> = {
  purview: 'Microsoft Purview',
  defender: 'Microsoft Defender',
  agent365: 'the admin center',
  entra: 'Microsoft Entra',
  copilot: 'Copilot',
  power: 'Power Platform',
  own: 'Azure',
};

/**
 * A link that opens the search page of Defender with this query filled in. Defender reads the query as text of two
 * bytes for each letter, packed with gzip.
 */
export async function huntingLink(query: string, range: 'day' | 'week' | 'month' = 'week'): Promise<string> {
  const bytes = new Uint8Array(query.length * 2);
  for (let i = 0; i < query.length; i++) {
    const code = query.charCodeAt(i);
    bytes[2 * i] = code & 0xff;
    bytes[2 * i + 1] = code >> 8;
  }
  const packed = new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')));
  const text = btoa(String.fromCharCode(...new Uint8Array(await packed.arrayBuffer())));
  const safe = text.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return `${DEFENDER}/v2/advanced-hunting?query=${safe}&timeRangeId=${range}`;
}

/** Somebody in the room, with what they want to know. */
export interface Role {
  id: 'leadership' | 'admin' | 'security' | 'compliance' | 'network' | 'developer';
  name: string;
  cares: string;
  asks: { question: string; answer: string; proof: string }[];
}

/** Four questions for each role, in their own words. The answer is what a solution engineer can say out loud. */
export const ROLES: Role[] = [
  {
    id: 'leadership',
    name: 'Leadership',
    cares: 'What it brings, what it costs, and whether it is safe.',
    asks: [
      {
        question: 'Can our data end up in the wrong hands?',
        answer:
          'If people sign in as themselves, Copilot sees only what they may see anyway. And a question with sensitive information can be stopped before any system hears of it.',
        proof: 'dlp',
      },
      {
        question: 'Do we still decide what it may do?',
        answer:
          'Yes. Your administrators decide who gets a plugin, and can switch it off for everybody. On the paths through Agent 365, they approve each system first.',
        proof: 'who-gets',
      },
      {
        question: 'Who uses it, and what does it cost?',
        answer: 'You see both, for each group. And you set the limit yourself.',
        proof: 'usage',
      },
      {
        question: 'Can we see all our AI in one place?',
        answer: 'Yes, on one page: Copilot, the systems behind it, and the AI of other vendors that your people use.',
        proof: 'dashboard',
      },
    ],
  },
  {
    id: 'admin',
    name: 'IT administrators',
    cares: 'What is there, who gets it, and how to switch it off.',
    asks: [
      {
        question: 'Which plugins and systems do we have?',
        answer:
          'The admin center lists every plugin, and each system that is registered there, with its publisher and its status.',
        proof: 'registry',
      },
      {
        question: 'Who decides who gets a plugin?',
        answer: 'You do. Nothing reaches the whole organization without your yes.',
        proof: 'who-gets',
      },
      {
        question: 'How do I switch something off, right now?',
        answer:
          'Block a plugin or a single tool in the admin center. Allow some minutes. At your own gateway, it takes seconds.',
        proof: 'approved',
      },
      {
        question: 'Who may use Cowork at all?',
        answer: 'Everybody whom one of your spending policies names, and nobody else.',
        proof: 'who-may',
      },
    ],
  },
  {
    id: 'security',
    name: 'Security',
    cares: 'Who did what, what gets stopped, and how to investigate.',
    asks: [
      {
        question: 'Who was it, and where did Copilot go?',
        answer: 'Two minutes after a question, you see each system that Copilot signed in to, and as whom.',
        proof: 'signins',
      },
      {
        question: 'What exactly did it send?',
        answer: 'Here is the call: the tool, what went out, and what came back.',
        proof: 'sent',
      },
      {
        question: 'What if a system answers with a trap?',
        answer:
          'Copilot looks for hidden instructions itself. At the gateway, Defender reads each call once more. With a rule of yours, it also stops one.',
        proof: 'danger',
      },
      {
        question: 'Where does my investigation start?',
        answer:
          'In the tools that your team knows. Every plugin is in the inventory, and you can search it like anything else.',
        proof: 'inventory',
      },
    ],
  },
  {
    id: 'compliance',
    name: 'Compliance and privacy',
    cares: 'What is on record, for how long, and who may read it.',
    asks: [
      {
        question: 'Is every use on record?',
        answer: 'Yes, on every path. Who, when, and with which tool.',
        proof: 'audit',
      },
      {
        question: 'Can we read what somebody asked, if we have to?',
        answer:
          'Yes, but only people whom you put into a special group. Everybody else sees that something happened, and not what.',
        proof: 'words',
      },
      {
        question: 'Can a card number or a health record leave us?',
        answer: 'Not with a rule in Purview. Then Copilot stops before it calls any tool.',
        proof: 'dlp',
      },
      {
        question: 'Can we keep it, find it, and delete it?',
        answer: 'Yes, with the same policies that you use for email. A case finds the full text again.',
        proof: 'retention',
      },
    ],
  },
  {
    id: 'network',
    name: 'Cloud and network',
    cares: 'Which way a call takes, and who can reach what.',
    asks: [
      {
        question: 'Does anything of ours face the internet?',
        answer: 'It doesn’t have to. Copilot can come from a private address in your own network.',
        proof: 'private',
      },
      {
        question: 'As whom does Copilot sign in?',
        answer: 'As the person who asks. Only a system that takes a shared key sees one account for everybody.',
        proof: 'own-account',
      },
      {
        question: 'Can we keep our own gateway?',
        answer: 'Yes, in Azure or from another vendor. Agent 365 can take in several of them.',
        proof: 'own-gateway',
      },
      {
        question: 'What do we see of a request?',
        answer:
          'At your system, its address, its headers and the person in it. Your gateway logs who used which tool, and when.',
        proof: 'system-log',
      },
    ],
  },
  {
    id: 'developer',
    name: 'Developers',
    cares: 'How to build it, and how to know that it works.',
    asks: [
      {
        question: 'How do I test whether Copilot picks my tool?',
        answer: 'You ask Copilot real questions and see which tool it chose, and why it was right or wrong.',
        proof: 'sent',
      },
      {
        question: 'How does Copilot know what a tool may change?',
        answer:
          'You label each tool: it reads, it changes, or it deletes. Copilot asks the person first, unless a tool only reads.',
        proof: 'asks-first',
      },
      {
        question: 'Does everybody need an account in my system?',
        answer: 'Best is that each person connects once with their own. Then your permissions simply apply.',
        proof: 'own-account',
      },
      {
        question: 'How does my server get approved?',
        answer: 'You register it with one command. An administrator sees what it does, and decides.',
        proof: 'server-yes',
      },
    ],
  },
];
