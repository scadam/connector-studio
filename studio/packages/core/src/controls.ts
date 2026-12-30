import { GATEWAY_FACTS, type GatewayKind, gatewayKind, type Source, SOURCES, type Status } from './facts.ts';
import { accountsOf, identityOf } from './identity.ts';
import {
  type ConnectionInput,
  isInside,
  isSimple,
  isManaged,
  isOwnGateway,
  type Method,
  methodOf,
  type PathId,
  type Protection,
} from './model.ts';
import { count } from './words.ts';

// What each path lets an organization observe, secure and govern, and with which Microsoft product. Every page, the
// checks and the risk pack take their answers from here.

export const GOALS = {
  observe: { title: 'Observe', asks: 'What can you see?' },
  secure: { title: 'Secure', asks: 'What can you protect?' },
  govern: { title: 'Govern', asks: 'What can you decide?' },
} as const;
export type Goal = keyof typeof GOALS;

export const OWNERS = {
  purview: 'Purview',
  defender: 'Defender',
  agent365: 'Agent 365',
  entra: 'Entra',
  copilot: 'Copilot',
  power: 'Power Platform',
  own: 'Your own',
} as const;
export type Owner = keyof typeof OWNERS;

export type ControlId =
  | 'answers'
  | 'calls'
  | 'activity'
  | 'hunting'
  | 'requests'
  | 'plugin'
  | 'approval'
  | 'inventory'
  | 'block'
  | 'tool'
  | 'person'
  | 'threats'
  | 'content'
  | 'limit'
  | 'hidden';

export const CONTROLS: { id: ControlId; goal: Goal; owner: Owner; title: string }[] = [
  { id: 'answers', goal: 'observe', owner: 'purview', title: 'Who used which tool' },
  { id: 'calls', goal: 'observe', owner: 'purview', title: 'Each call and its result' },
  { id: 'hunting', goal: 'observe', owner: 'defender', title: 'Search for suspicious use' },
  { id: 'activity', goal: 'observe', owner: 'agent365', title: 'Use of each system' },
  { id: 'requests', goal: 'observe', owner: 'own', title: 'Addresses and headers' },
  { id: 'plugin', goal: 'govern', owner: 'agent365', title: 'Who gets the plugin' },
  { id: 'approval', goal: 'govern', owner: 'agent365', title: 'Approval before first use' },
  { id: 'inventory', goal: 'govern', owner: 'agent365', title: 'One list of all systems' },
  { id: 'block', goal: 'govern', owner: 'agent365', title: 'Block a system' },
  { id: 'tool', goal: 'govern', owner: 'agent365', title: 'Block a single tool' },
  { id: 'person', goal: 'secure', owner: 'entra', title: 'The system knows who asks' },
  { id: 'threats', goal: 'secure', owner: 'defender', title: 'Threat check on each call' },
  { id: 'content', goal: 'secure', owner: 'purview', title: 'Sensitive data check' },
  { id: 'limit', goal: 'secure', owner: 'own', title: 'Limit the number of calls' },
  { id: 'hidden', goal: 'secure', owner: 'own', title: 'System off the internet' },
];

/** The whole table in a few sentences, each with the product that it is about. */
export const IN_SHORT: { owner: Owner; text: string }[] = [
  { owner: 'purview', text: 'Records who asked and which tools Copilot used, on every path.' },
  {
    owner: 'purview',
    text: 'Records each single call at the Agent 365 Tooling Gateway and at an Azure AI Gateway. Elsewhere, only the gateway or the supplier has it.',
  },
  { owner: 'defender', text: 'Reads calls at the same two gateways. It stops one once you add a rule.' },
  {
    owner: 'agent365',
    text: 'Lists the systems of a gateway that you register, and lets administrators block them. The route stays the same.',
  },
  {
    owner: 'agent365',
    text: "On Microsoft's own paths, the way there decides. A registered or built server is recorded and checked. One that WIQD connects is not.",
  },
  {
    owner: 'own',
    text: 'AWS, Apigee and Kong filter, limit and log calls well. None of that reaches Purview, Defender or Agent 365.',
  },
];

/** "moot" when the system gives this control nothing to do, and "unknown" when neither Microsoft nor a test says. */
export type Has = 'yes' | 'partly' | 'no' | 'unknown' | 'moot';

export interface Control {
  has: Has;
  /** A few words for a table. */
  text: string;
  /** What it means, and where it ends. */
  note: string;
  /** Set where it isn't released. */
  status?: Status;
  /** Where and when this was seen to work, in a real tenant. */
  seen?: string;
  /** Where Microsoft, or the gateway's vendor, says so. */
  source?: Source;
}
export type Controls = Record<ControlId, Control>;

/** Everything that an answer depends on. What comes after the first three is known for a single connection only. */
export interface Setting {
  path: PathId;
  /** The kind of gateway. It matters on the customer's own paths only. */
  kind: GatewayKind;
  /** How the system got to Microsoft. It matters on Microsoft's own paths only. */
  method: Method;
  /** Set for a REST API. */
  api?: boolean;
  /** What a server is built from, or the connector behind a ready-made one. */
  builtFrom?: ConnectionInput['system']['builtFrom'];
  /** Set for the Consumption tier of API Management, which can do less than its other tiers. */
  simple?: boolean;
  inside?: boolean;
  protection?: Protection;
  signIn?: ConnectionInput['signIn'];
}

const say =
  (has: Has) =>
  (text: string, note: string, more: Pick<Control, 'status' | 'seen' | 'source'> = {}): Control => ({
    has,
    text,
    note,
    ...more,
  });
const [yes, partly, no, unknown] = [say('yes'), say('partly'), say('no'), say('unknown')];

const PREVIEW = { status: 'preview' } as const;
/** The checks that an Azure AI Gateway has done by Defender and Purview. */
const CHECKS = { ...PREVIEW, seen: 'On December 27, 2026.', source: SOURCES.toolThreat };
/** Why the controls of the Agent 365 Tooling Gateway don't reach what WIQD connects. */
const PASSES_BY =
  "The calls of a connection that WIQD made go through Microsoft's connector service, not through the Agent 365 Tooling Gateway.";
const TESTED = 'On December 29, 2026, with test calls to an MCP server and to a REST API.';
const RULE = 'By default it only records what it finds. A rule of yours in Defender makes it stop the call.';

const JUDGE: Record<ControlId, (s: Setting) => Control> = {
  answers: ({ path, method }) => {
    const seen = path === 'direct' || (isManaged(path) && method === 'registered');
    return yes(
      'Recorded',
      "Purview's audit log has a record of each answer: who asked, when, and the name of every tool that Copilot used. In Cowork it also has each permission that Copilot asked for, and what the person chose. It doesn't have what was sent or what came back.",
      {
        seen: seen
          ? 'In Cowork, between October 17 and November 21, 2026.'
          : 'In Cowork on other paths. Copilot writes this record itself, whatever stands in between.',
        source: SOURCES.auditCopilot,
      },
    );
  },

  calls: ({ path, kind, method, protection, simple }) => {
    if (path === 'direct')
      return no('Supplier only', "Only the system's own log has each call. Ask its supplier what they keep.");
    if (isManaged(path)) {
      if (method === 'connected') {
        return no('Not recorded', `${PASSES_BY} We looked for records of single calls, and found none.`, {
          seen: TESTED,
          source: SOURCES.wiqdConnector,
        });
      }
      const record =
        "Purview's audit log has a record of each call, with nothing to switch on: person, program, tool, start and end, and the reason when it fails. It doesn't have what was sent or what came back.";
      return {
        registered: yes('Recorded', record, {
          seen: 'For calls from Cowork, on October 20 and November 21, 2026. On December 28, a test call was on record after 18 minutes.',
          source: SOURCES.byo,
        }),
        composed: yes('Recorded', `${record} Who built or changed the server is on record too.`, {
          seen: 'On December 29, 2026, within 25 minutes.',
          source: SOURCES.byo,
        }),
        ready: yes('Recorded', record, {
          seen: 'On December 29, 2026, for seven connectors, within 40 minutes.',
          source: SOURCES.byo,
        }),
      }[method];
    }
    if (kind === 'ai-gateway' && protection?.purview !== 'off') {
      return yes(
        'Recorded',
        "Your gateway's log has each call: person, tool, time and result. While the checks are on, Purview's audit log has it too, though it names the gateway as the program.",
        { ...PREVIEW, seen: 'On December 27, 2026: 205 records for 218 checks.', source: SOURCES.toolThreat },
      );
    }
    if (simple) {
      return partly(
        'If you add a log',
        'This tier of API Management keeps no log of single requests, unless you add one in Application Insights. The demo systems record each call that reaches them, and this Studio shows that. Purview has nothing about single calls.',
        { source: SOURCES.apimTiers },
      );
    }
    const why = {
      'ai-gateway': 'The checks are off for this connection, so Purview has nothing about single calls.',
      'api-management': 'Purview has nothing about single calls.',
      litellm: 'With its guardrail for Agent 365, Microsoft records each call as well.',
      databricks: 'It is a table in Unity Catalog. Purview has nothing about single calls.',
      other: 'AWS, Apigee and Kong can all log tool calls. Purview has nothing about single calls.',
    }[kind];
    return partly("Gateway's log", `Your gateway's own log has each call. ${why}`, {
      source: GATEWAY_FACTS[kind].source,
    });
  },

  hunting: (s) => {
    const calls = JUDGE.calls(s).has === 'yes';
    return (calls ? yes : partly)(
      calls ? 'Each call' : 'Answers only',
      `Defender can search the same records as Purview${calls ? '' : ', so single calls are missing there too'}. An administrator switches on its Microsoft 365 connector first.`,
      { source: isManaged(s.path) && s.method !== 'connected' ? SOURCES.byo : SOURCES.defenderConnector },
    );
  },

  activity: ({ path, kind, method }) => {
    const counts =
      'Calls, programs and errors of the last 30 days, on the Activity tab of the system in the admin center.';
    if (path === 'direct') {
      return unknown(
        'Nobody says',
        "Microsoft doesn't say whether the admin center counts calls that go straight to a server.",
      );
    }
    if (path === 'gateway') return no('No', "Agent 365 doesn't know your gateway, so it can't count its calls.");
    if (isManaged(path)) {
      if (method === 'connected') {
        return unknown(
          'Nobody says',
          `${PASSES_BY} Microsoft doesn't say whether the admin center counts them all the same.`,
        );
      }
      return method === 'composed'
        ? partly('Once published', `${counts} That takes a server which was published to the whole organization.`, {
            ...PREVIEW,
            source: SOURCES.toolsPage,
          })
        : yes('Last 30 days', counts, { ...PREVIEW, source: SOURCES.toolsPage });
    }
    if (kind === 'ai-gateway') return yes('Last 30 days', counts, { ...PREVIEW, source: SOURCES.apimAgent365 });
    if (kind === 'api-management') {
      return no('No', 'Agent 365 has this for Azure AI Gateway, but not for API Management.', {
        source: SOURCES.apimAgent365,
      });
    }
    return unknown('Nobody says', "Microsoft doesn't say whether this works with this gateway.", {
      source: GATEWAY_FACTS[kind].source,
    });
  },

  requests: ({ path, kind, method }) => {
    if (path === 'direct') return no('Supplier only', 'Nobody but the supplier sees the request arrive.');
    if (path === 'managed' && method === 'ready')
      return no('Supplier only', "Microsoft's gateway shows you nothing of this. Ask the supplier what they log.");
    if (path === 'managed')
      return partly(
        'At your system',
        "Microsoft's gateway shows you nothing of this. A system of your own sees the request arrive, with every header.",
      );
    if (path === 'extended')
      return partly(
        'Your network',
        "Microsoft's gateway shows you nothing of this. Your system, your network logs and your firewall see the request arrive from a subnet of yours.",
        { seen: 'On October 20 and December 28, 2026.' },
      );
    return kind === 'ai-gateway'
      ? partly(
          'At your system',
          'Azure AI Gateway logs neither headers nor the address of the caller. Your own system can. This Studio shows both for calls that it sends itself.',
          { seen: 'On December 27, 2026.' },
        )
      : yes('Your gateway', 'Your gateway and your own system both see every request, with every header.');
  },

  plugin: () =>
    yes(
      'Admin center',
      'An administrator chooses the people and groups who get a plugin, or blocks it for everybody.',
      { source: SOURCES.manageServers },
    ),

  approval: ({ path, method }) => {
    if (path === 'direct') {
      return partly(
        'Only the plugin',
        "Publishing a plugin to everybody needs an administrator. Sharing it with a few people doesn't, and nobody approves the server itself.",
        { source: SOURCES.coworkManage },
      );
    }
    if (isOwnGateway(path)) {
      return partly(
        'Your gateway',
        `Whoever runs your gateway decides what it offers. Agent 365 ${path === 'registered' ? 'lists it after a sync, and asks nobody first' : 'has no part in it'}.`,
        path === 'registered' ? { source: SOURCES.toolsGateway } : {},
      );
    }
    return {
      connected: no(
        'Nobody is asked',
        'WIQD makes the connection right away. Only this Studio asks somebody to approve it first.',
        { source: SOURCES.wiqdConnector },
      ),
      registered: yes(
        'By an admin',
        'The system waits under Requests in the admin center until an administrator has seen its tools, approved it and given consent.',
        { ...PREVIEW, seen: 'On October 18 and 20, 2026.', source: SOURCES.byo },
      ),
      composed: yes(
        'By consent',
        'Nobody can use the server until an administrator agrees to what it may do, and puts it on the allow list of Power Platform. Publishing it to the whole organization takes an approval in the admin center too.',
        { ...PREVIEW, seen: 'On December 29, 2026.', source: SOURCES.virtualServers },
      ),
      ready: partly(
        'Allowed or blocked',
        'Administrators allow or block each connector under Agents, Tools. Nobody approves a single connection.',
        { source: SOURCES.coworkConnectors },
      ),
    }[method];
  },

  inventory: ({ path, method }) => {
    if (path === 'direct') {
      return partly(
        'Via its plugins',
        'The admin center lists the servers that plugins bring, and which plugins use each one.',
        { source: SOURCES.manageServers },
      );
    }
    if (path === 'gateway') {
      return partly(
        'Address only',
        "The admin center lists the address that a plugin brings. It doesn't show that a gateway is behind it, or what else that offers.",
        { source: SOURCES.manageServers },
      );
    }
    if (path === 'registered') {
      return yes(
        'After each sync',
        'Every MCP server on your gateway appears under Agents, Tools. An administrator starts each sync by hand.',
        { ...PREVIEW, source: SOURCES.toolsGateway },
      );
    }
    return {
      connected: partly(
        'Via its plugins',
        'The admin center lists it once a plugin brings it, within seconds, together with the plugins that use it.',
        { seen: 'On December 29, 2026.', source: SOURCES.manageServers },
      ),
      registered: yes('Admin center', 'Every registered system is under Agents, Tools, with its tools.', {
        ...PREVIEW,
        source: SOURCES.toolsPage,
      }),
      composed: yes(
        'Admin center',
        'It is under Agents, Tools, once a plugin brings it or it is published to the whole organization. Its maker finds it in Power Platform.',
        { ...PREVIEW, seen: 'On December 29, 2026.', source: SOURCES.toolsPage },
      ),
      ready: yes('Admin center', 'Every connector that Copilot may use is under Agents, Tools.', {
        source: SOURCES.coworkConnectors,
      }),
    }[method];
  },

  block: ({ path, method }) => {
    if (path === 'direct') {
      return partly(
        'Plugins too',
        'Blocking the server in the admin center also blocks every plugin that uses it. Other programs can still call it.',
        { source: SOURCES.manageServers },
      );
    }
    if (path === 'gateway') {
      return partly(
        'Your gateway',
        'Take it off your gateway. In the admin center you can only block the plugins that use it.',
      );
    }
    if (path === 'registered') {
      return yes('Admin center', 'Agent 365 tells your gateway, which then refuses every call.', {
        ...PREVIEW,
        source: SOURCES.apimAgent365,
      });
    }
    return {
      connected: partly(
        'Its plugins',
        'Block the plugins that use it. Cowork also obeys what is blocked for Power Platform connectors, but nobody has tested that for one that WIQD made.',
        { source: SOURCES.coworkConnectors },
      ),
      registered: partly(
        'Not at once',
        "Microsoft's gateway should then refuse every call. In our one test, in October 2026, calls still got through 20 minutes later. Blocking its tools one by one was quicker.",
        { ...PREVIEW, source: SOURCES.byo },
      ),
      composed: partly(
        'Take it back',
        'An administrator takes the server off the allow list of Power Platform, or withdraws the consent. A data policy of Power Platform blocks single connectors in it, mostly within an hour. Once the server is published, the admin center can block it too.',
        {
          ...PREVIEW,
          seen: 'On December 30, 2026: a data policy stopped every call after 31 minutes. The day before, it had taken longer than 35.',
          source: SOURCES.dataPolicies,
        },
      ),
      ready: yes(
        'Admin center',
        "Cowork obeys what is blocked there, also for connections that people made before. The data policies of Power Platform don't apply to Cowork.",
        { source: SOURCES.coworkConnectors },
      ),
    }[method];
  },

  tool: ({ path, kind, method, api }) => {
    if (path === 'direct') return no('All or nothing', 'Copilot can use every tool that the server offers.');
    if (path === 'registered' && kind === 'ai-gateway') {
      return yes('Admin center', 'One by one, in the admin center or in this Studio. Your gateway enforces it.', {
        ...PREVIEW,
        source: SOURCES.apimAgent365,
      });
    }
    if (isOwnGateway(path)) {
      const mine = 'This Studio does that for you.';
      const depends = 'Whether the admin center can do it depends on the server.';
      const [here, there] = {
        'ai-gateway': [mine, ''],
        'api-management': [mine, 'From the admin center, only a whole system can be blocked.'],
        litellm: ['', depends],
        databricks: ['', depends],
        other: ['AWS, Apigee and Kong can all do that.', ''],
      }[kind];
      const more = [here, path === 'registered' ? there : ''].filter(Boolean).join(' ');
      return partly('Your gateway', `Let your gateway offer only the tools that you approve. ${more}`.trim(), {
        source: GATEWAY_FACTS[kind].source,
      });
    }
    return {
      connected: api
        ? partly(
            'Chosen first',
            'Only the operations that you approve are in the connection. Later changes take a new one.',
            {
              source: SOURCES.wiqdConnector,
            },
          )
        : no('All or nothing', 'Copilot can use every tool that the server offers.'),
      registered: yes(
        'Admin center',
        'One by one. It took about eight minutes when we tried it. Microsoft says that this works for some kinds of servers so far.',
        { ...PREVIEW, seen: 'On October 18, 2026.', source: SOURCES.manageServers },
      ),
      composed: yes(
        'Take it out',
        'The server has only the tools that you chose. One that you take out is gone from its list within seconds. Whoever still knew its name could call it for ten more minutes.',
        { ...PREVIEW, seen: 'On December 29, 2026.', source: SOURCES.virtualServers },
      ),
      ready: unknown(
        'Nobody says',
        'Microsoft says that single tools can be blocked for some kinds of servers, but not whether these are among them.',
        { source: SOURCES.manageServers },
      ),
    }[method];
  },

  person: ({ path, kind, method, builtFrom, signIn }) => {
    if (isManaged(path) && (method === 'composed' || method === 'ready')) {
      const accounts = accountsOf(builtFrom ?? []);
      const each = 'Each person connects once, and nobody can do that for them.';
      const depends = `Each connector signs in its own way. With a work account, or an own account at the supplier, the system sees the person. With a key or an app, it sees whoever that belongs to. ${each}`;
      const more = { seen: 'On December 29, 2026.', source: SOURCES.connectors };
      if (!accounts.length) return partly('Depends on it', depends, more);
      if (accounts.every((a) => a === 'none'))
        return say('moot')('No sign-in', 'The system answers anyone, so it is not told who asks.');
      if (accounts.every((a) => a === 'key' || a === 'app' || a === 'none'))
        return no('A key or an app', `The system sees whoever the key or the app belongs to. ${each}`, more);
      return accounts.some((a) => a === 'key' || a === 'app')
        ? partly('Depends on it', depends, more)
        : yes('Yes', `People use their own accounts, so their own permissions apply. ${each}`, more);
    }
    const who = signIn && signIn.kind !== 'unknown' ? identityOf({ path, signIn }).who : 'person';
    if (who === 'nobody') return say('moot')('No sign-in', 'The system answers anyone, so it is not told who asks.');
    if (who === 'shared') {
      return no(
        'Shared account',
        "The gateway signs in for everyone. Its own log has who asked, and the system can't tell people apart.",
      );
    }
    if (path === 'direct')
      return yes('Yes', 'People sign in to the system themselves, so their own permissions apply.');
    if (isManaged(path)) {
      return yes(
        'Yes',
        'Each person connects once. After that the system sees that person, with their own permissions.',
        {
          seen: 'On October 20 and December 28, 2026.',
        },
      );
    }
    return kind === 'ai-gateway' || kind === 'api-management'
      ? yes('Yes', 'Your gateway exchanges the Microsoft Entra sign-in for one that names the same person.', {
          seen: kind === 'ai-gateway' ? 'On December 27, 2026.' : 'On December 29, 2026.',
        })
      : partly('Not always', 'Your gateway has to pass the person on. Many sign in with one account for everybody.');
  },

  threats: ({ path, kind, method, protection }) => {
    if (path === 'direct') return no('No', 'Defender only checks calls that pass a gateway which asks it to.');
    if (isManaged(path)) {
      if (method === 'connected')
        return no('No', `${PASSES_BY} Only there does Defender read them.`, { source: SOURCES.defenderRules });
      if (method === 'ready') {
        return unknown(
          'Nobody says',
          'Microsoft names Work IQ and servers of your own for this check, but not the ready-made connectors.',
          { source: SOURCES.defenderRules },
        );
      }
      return yes('Both ways', `Defender reads what is sent and what comes back. ${RULE}`, {
        status: 'released',
        source: SOURCES.defenderRules,
      });
    }
    if (kind === 'ai-gateway') {
      const part = checkedPart(protection, 'Defender', RULE);
      return part ?? yes('Both ways', `Defender reads what is sent and what comes back. ${RULE}`, CHECKS);
    }
    if (kind === 'api-management')
      return no('No', 'Azure API Management has no such check. An Azure AI Gateway has.', {
        source: SOURCES.apimAgent365,
      });
    if (kind === 'litellm') {
      return partly(
        'Requests only',
        "LiteLLM's guardrail for Agent 365 asks Defender before each call. Microsoft has to switch it on for your tenant first.",
        { ...PREVIEW, source: SOURCES.litellmGuardrail },
      );
    }
    return no('No', "Neither Microsoft nor the gateway's vendor documents a link to Defender.", {
      source: GATEWAY_FACTS[kind].source,
    });
  },

  content: ({ path, kind, method, protection }) => {
    const blind = 'Purview sees the conversation, but not what goes to the server.';
    if (path === 'direct') return no('No', blind);
    if (isManaged(path) && method === 'connected') return no('No', blind);
    if (isManaged(path)) {
      return unknown(
        'Nobody says',
        'Microsoft names only Defender for checks at its own gateway. Purview keeps a record that each call took place.',
        { source: SOURCES.defenderRules },
      );
    }
    if (kind === 'ai-gateway') {
      const does = 'Purview takes part in the same check, and looks for sensitive information.';
      return checkedPart(protection, 'Purview', does) ?? yes('Both ways', does, CHECKS);
    }
    return no(
      'No',
      kind === 'api-management'
        ? 'Azure API Management has no such check. An Azure AI Gateway has.'
        : kind === 'litellm'
          ? "LiteLLM's guardrail for Purview reads what goes to AI models, not what goes to tools."
          : "Neither Microsoft nor the gateway's vendor documents a link to Purview for tool calls.",
      { source: GATEWAY_FACTS[kind].source },
    );
  },

  limit: ({ path, kind, protection, simple }) => {
    if (path === 'direct') return no('No', "Only the supplier's own limits apply.");
    if (isManaged(path)) return no('No', "You can't set one at Microsoft's gateway. Your own system or firewall can.");
    if (kind !== 'ai-gateway' && kind !== 'api-management') {
      return yes('Your gateway', "Set it there. This Studio can't see or change it.", {
        source: GATEWAY_FACTS[kind].source,
      });
    }
    const lacks = "The Consumption tier of API Management can't count the calls of each person.";
    if (simple) return no('Not here', `${lacks} Its other tiers can.`, { source: SOURCES.apimLimit });
    if (protection && !protection.callsPerMinute) return no('Not set', 'No limit is set for this connection.');
    const many = protection
      ? `${count(protection.callsPerMinute, 'request')} a minute for each person.`
      : 'As many a minute as you choose, for each person.';
    return yes(
      protection ? `${protection.callsPerMinute} a minute` : 'Per person',
      `${many} ${kind === 'api-management' && !protection ? lacks : 'Connecting and listing tools count too.'}`,
      kind === 'api-management' ? { source: SOURCES.apimLimit } : {},
    );
  },

  hidden: ({ path, kind, method, inside, simple }) => {
    if (path === 'extended') {
      return yes(
        'Yes, all of it',
        "Microsoft's gateway gets an address in your network. Nothing of yours faces the internet.",
        { ...PREVIEW, seen: 'On October 20 and December 28, 2026.', source: SOURCES.coworkNetwork },
      );
    }
    if (path === 'managed' && method === 'ready') {
      return partly(
        'With a data gateway',
        'A few connectors, such as SAP ERP and Oracle, reach into your network through a data gateway that you install there. Nobody has tried that with Copilot yet.',
        { source: SOURCES.connectors },
      );
    }
    if (isOwnGateway(path)) {
      if (inside === false) {
        const could = simple
          ? "This tier of API Management can't reach a private one."
          : 'Your gateway could also reach one that has none.';
        return no('Not here', `This system has a public address. ${could}`);
      }
      const reach = 'Then only the gateway has a public address, and the system has none.';
      return kind === 'api-management'
        ? yes('Possible', `Some of its tiers can reach into your network. ${reach}`, { source: SOURCES.apimTiers })
        : yes('Possible', `Your gateway can reach into your network. ${reach}`, {
            ...PREVIEW,
            seen: 'On December 27, 2026.',
            source: SOURCES.aiGatewayNetwork,
          });
    }
    return no(
      'No',
      path === 'direct' ? 'The server must be on the internet.' : "Microsoft's gateway needs a public address to call.",
    );
  },
};

/** What the checks of one connection cover, when that isn't everything. */
function checkedPart(protection: Protection | undefined, who: string, does: string): Control | null {
  switch (protection?.purview) {
    case 'arguments':
      return partly('Requests only', `${who} doesn't read what comes back. ${does}`, CHECKS);
    case 'results':
      return partly('Answers only', `${who} doesn't read what is sent. ${does}`, CHECKS);
    case 'off':
      return no('Switched off', `The checks are off for this connection, so ${who} reads none of its calls.`);
    default:
      return null;
  }
}

/** What a path offers in general, for a gateway of this kind, and for this way to Microsoft. */
export const controlOf = (
  id: ControlId,
  path: PathId,
  kind: GatewayKind = 'ai-gateway',
  method: Method = 'registered',
  api = false,
): Control => JUDGE[id]({ path, kind, method, api });

/** Everything that a path offers in general, for an MCP server or a REST API. */
export const controlsOn = (path: PathId, kind?: GatewayKind, method?: Method, api = false): Controls =>
  Object.fromEntries(CONTROLS.map(({ id }) => [id, controlOf(id, path, kind, method, api)])) as Controls;

/** What one connection has in place, with its own settings. */
export function controlsOf(
  c: Pick<ConnectionInput, 'path' | 'signIn' | 'gateway' | 'system'> & Partial<Pick<ConnectionInput, 'protection'>>,
): Controls {
  const setting: Setting = {
    path: c.path,
    kind: gatewayKind(c.gateway),
    method: methodOf(c),
    api: c.system.kind === 'openapi',
    builtFrom: c.system.builtFrom,
    signIn: c.signIn,
    ...(c.gateway && isSimple(c.gateway) ? { simple: true } : {}),
    ...(c.system.reachable === 'unknown' ? {} : { inside: isInside(c) }),
    ...(c.protection ? { protection: c.protection } : {}),
  };
  return Object.fromEntries(CONTROLS.map(({ id }) => [id, JUDGE[id](setting)])) as Controls;
}

/** How much of a goal a path covers, from 0 to 5. Half a point for what only works in part. */
export const scoreOf = (goal: Goal, controls: Controls): number =>
  CONTROLS.filter((c) => c.goal === goal).reduce(
    (sum, { id }) => sum + ({ yes: 1, moot: 1, partly: 0.5, no: 0, unknown: 0 } as const)[controls[id].has],
    0,
  );
