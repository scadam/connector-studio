import {
  type Action,
  AGENT365_HOST,
  AGENT_TOOLS_APP,
  AI_GATEWAY_API,
  APIM_API,
  type ApimOptions,
  type AzureGateway,
  azureGateway,
  callable,
  type CallRoute,
  compileApim,
  compileToolServer,
  type Connection,
  type CopilotRun,
  type DemoAnswer,
  type DemoData,
  discoverMcp,
  type Fetch,
  finishVisit,
  INNER_TRACE_HEADER,
  isAgent365,
  isInAgent365,
  isInside,
  isManaged,
  isPublished,
  type Listed,
  type McpDiscovery,
  McpClient,
  McpHttpError,
  McpRpcError,
  lacksToken,
  nameInAgent365,
  NO_TOKEN,
  type Piece,
  type PortalNews,
  type PublishedAddresses,
  publishedName,
  type PublishOptions,
  type RawTool,
  readDenial,
  readRefusal,
  type Readiness,
  readRejection,
  RESTING,
  type RouteFacts,
  type Sent,
  startVisit,
  stripNamespace,
  systemScope,
  type Tool,
  toolServerId,
  toolServerUrl,
  TOOLS_USER_ROLE,
  toTool,
  type Visit,
  type VisitStart,
  type Waiting,
  whoseAddress,
  WORK_IQ,
} from '@studio/core';
import type { Auth, User } from './auth.ts';
import { APIM_SCOPE_NAME, apimScope, type Config } from './config.ts';
import { Problem } from './problem.ts';
import { Addresses } from './services/addresses.ts';
import { ServerMaker } from './services/agent-tools.ts';
import { innerTraceId, readApimTrace } from './services/apim-trace.ts';
import { Arm, ARM_SCOPE, type GatewayServer, type GatewaySummary } from './services/arm.ts';
import { type AuditPage, type DirectoryItem, Graph, GRAPH_SCOPE, type Label } from './services/graph.ts';
import { addressesOf, isOnInternet, subnetOf } from './services/network.ts';
import { type CallLog, type RegistryServer, searchRegistry, Telemetry, type ToolCall } from './services/signals.ts';
import { recorded } from './services/wire.ts';
import { WorkIq } from './services/work-iq.ts';

export interface CallOutcome {
  outcome: 'ok' | 'stopped' | 'failed';
  /** One sentence a person can act on. */
  message: string;
  code: string;
  text: string;
  ms: number;
  /** The request itself, for the person who sent it. It is never stored. */
  sent: Sent | null;
  /** The rest of its route, when the gateway can tell right away. Null when it has to come from the log later. */
  route: CallRoute | null;
}

/** One pass that Entra gave out in the name of a person. */
export interface SignIn {
  at: string;
  /** Who asked for it, and for which system. */
  app: string;
  system: string;
  ok: boolean;
}

/** "unseen" means that nobody saw the change happen in time, "signed-out" that the system gives the gateway no token. */
export type Settled = 'seen' | 'unseen' | 'signed-out';

/** Every call the Studio makes to the outside world. Sample mode swaps in a version with made-up answers. */
export interface Cloud {
  discover(url: string, token: string): Promise<McpDiscovery>;
  /** Prepares a sign-in with a supplier, after which the Studio may read once which tools a system has. */
  startVisit(url: string, origin: string, own: Pick<Visit, 'clientId' | 'clientSecret'>): Promise<VisitStart>;
  /** Trades what a person brought back from the supplier for a key. */
  finishVisit(url: string, origin: string, visit: Visit): Promise<string>;
  document(url: string): Promise<string>;
  registry(query: string): Promise<RegistryServer[]>;
  gateways(user: User): Promise<GatewaySummary[]>;
  servers(
    user: User,
    gatewayId: string,
  ): Promise<{ gateway: GatewaySummary; servers: GatewayServer[]; connected: boolean }>;
  publish(user: User, c: Connection, options: Pick<PublishOptions, 'mode' | 'secret' | 'spec'>): Promise<string>;
  /** Changes a published server in place: pauses or resumes it, or applies a new list of approved tools. */
  adjust(user: User, c: Connection, change: { paused?: boolean }): Promise<void>;
  /** Waits until the gateway acts on a change, which takes several seconds, and says what it saw. */
  settled(user: User, c: Connection, expected: 'open' | 'closed'): Promise<Settled>;
  unpublish(user: User, c: Connection): Promise<void>;
  /** Reads every tool of a published server without being able to run any. */
  inspect(user: User, c: Connection): Promise<Tool[]>;
  /** What a server in Agent 365 could take from a connector, Microsoft Graph or Dataverse. */
  actions(user: User, piece: Pick<Piece, 'kind' | 'ref'>): Promise<Action[]>;
  /** Builds a server in Agent 365, or changes it, and says which app it has in Microsoft Entra. */
  build(user: User, c: Connection, connectors: Record<string, string>): Promise<{ appId: string }>;
  /** Deletes a server that the Studio built. */
  demolish(user: User, url: string): Promise<void>;
  /** Reads the tools of a server that Agent 365 knows, as this person. */
  registered(
    user: User,
    c: { system: { url: string; builtFrom?: Piece[] }; signIn: Connection['signIn'] },
  ): Promise<Tool[]>;
  /** The key of the LiteLLM that setup made, as far as Azure lets this person see it. */
  litellmKey(user: User): Promise<string>;
  /** `own` is the person's own token for the system, for one that the Studio holds no sign-in for. */
  call(user: User, c: Connection, tool: string, args: Record<string, unknown>, own?: string): Promise<CallOutcome>;
  groups(user: User, query: string): Promise<DirectoryItem[]>;
  people(user: User, query: string): Promise<(DirectoryItem & { upn: string })[]>;
  memberEmails(user: User, groupIds: string[]): Promise<string[]>;
  labels(user: User): Promise<Label[]>;
  /** What the admin center and Defender have about these plugins right now. */
  portals(user: User, plugins: { id: string; titleId: string }[]): Promise<PortalNews>;
  /** The addresses that Microsoft publishes for the calls of Copilot. Null when nobody could read them. */
  addresses(user: User): Promise<PublishedAddresses | null>;
  startAudit(user: User, hours: number, person: string): Promise<string>;
  readAudit(user: User, id: string, next?: string): Promise<AuditPage>;
  /** Asks Copilot itself, as this person. */
  ask(user: User, question: string, place: { offset: number; zone: string }): Promise<CopilotRun>;
  /** Goes on with a question that waited for a sign-in, a yes or a word. */
  resume(user: User, run: Waiting, answer: { allow?: boolean; words?: string }): Promise<CopilotRun>;
  /** Where Copilot signed in for this person around a time. It takes about two minutes to show up. */
  trail(user: User, at: string): Promise<SignIn[]>;
  /** What is in place in this tenant, as far as anybody can look it up. */
  ready(user: User): Promise<Readiness[]>;
  /** Calls through the gateway: the latest ones, and how many there were. */
  activity(user: User, hours: number): Promise<CallLog>;
  /** One of those calls, request by request. */
  route(user: User, trace: string, request: string): Promise<CallRoute>;
  /** The newest calls that reached a connection's system without passing the gateway, as the system reported them. */
  arrivals(user: User, c: Connection): Promise<ToolCall[]>;
  /** The names, addresses and networks along a connection's route, looked up now. */
  facts(user: User, c: Connection): Promise<RouteFacts>;
  /** A demo system's records as this person sees them, after putting everything back if asked. */
  demoData(id: string, token: string, reset?: boolean): Promise<DemoData>;
  /** Asks a demo one of its suggested questions, with the call that Copilot would make. */
  demoAsk(id: string, token: string, question: number): Promise<DemoAnswer>;
}

const GATEWAY_HOST = /\.(ai\.gateway\.azure\.com|azure-api\.net)$/i;
/** Where an AI Gateway asks Microsoft Purview and Defender about a call. Its log names this address. */
const CHECKS_HOST = AGENT365_HOST;

const APIM_PAUSED = `<policies>
  <inbound>
    <return-response>
      <set-status code="403" reason="Paused" />
      <set-body>AccessBlockedByGateway: an administrator has paused this connection.</set-body>
    </return-response>
  </inbound>
  <backend><base /></backend>
  <outbound><base /></outbound>
  <on-error><base /></on-error>
</policies>`;

/**
 * Tokens for the gateway must only ever go to a gateway. Every request opens its own connection, because one that is
 * kept stays with the same instance of the gateway, and the instances take up a change one after another.
 */
const gatewayFetch: Fetch = (url, init) => {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !GATEWAY_HOST.test(target.hostname)) {
    throw new Problem(400, 'invalid', "That address isn't an Azure gateway.");
  }
  const headers = { ...(init.headers as Record<string, string>), connection: 'close' };
  return fetch(target, { ...init, headers, redirect: 'error' });
};

/** Tokens for a system that is registered in Agent 365 only ever go to the Agent 365 Gateway. */
const agent365Fetch: Fetch = (url, init) => {
  if (!isAgent365(String(url))) throw new Problem(400, 'invalid', "That address isn't the Agent 365 Gateway.");
  return fetch(url, { ...init, redirect: 'error' });
};

/** The tool that the Agent 365 Gateway adds to every system. It names the page where a person connects to it, once. */
const FIRST_STEP = 'initialize_server';
const connectPage = (text: string) => /https:\/\/[\w.-]+\.powerapps\.com\/[^\s"'<>\\)]+/.exec(text)?.[0] ?? '';
const connectFirst = (text: string) =>
  new Problem(409, 'connect_first', 'Connect to this system once, as yourself. Then try again.', {
    link: connectPage(text),
  });

/** How Agent 365 answers for a registered system before an administrator has approved it. */
const NOT_APPROVED = /not approved for use|"NotApproved"/i;
export const notApproved = () =>
  new Problem(
    409,
    'not_approved',
    'An administrator has to approve it in the Microsoft 365 admin center. After that, it takes some minutes.',
  );

/** What API Management needs to check callers by itself, and to sign in to a system as the person. */
export const apimOptions = (
  config: Config,
  { audience }: Pick<Connection, 'audience'>,
  gateway: AzureGateway,
  maker: string,
  spec = '',
): ApimOptions => ({
  serviceId: gateway.id,
  tenantId: config.tenantId,
  audience: config.exchangeClientId,
  scope: APIM_SCOPE_NAME,
  identityClientId: config.gatewayIdentityClientId,
  holders: audience.kind === 'groups' ? audience.groups.map((g) => g.id) : [maker],
  ...(spec ? { spec } : {}),
});

/** Microsoft's own clients that people may point at the same gateway. These IDs are the same in every tenant. */
const KNOWN_APPS: Record<string, string> = {
  '04b07795-8ddb-461a-bbee-02f9e1bf7b46': 'Azure CLI',
  'aebc6443-996d-45c2-90f0-388ff96faa56': 'Visual Studio Code',
};

/** Requests that it takes to greet a gateway. It lists nothing before that. */
const GREETING = 2;

/** How long new access takes to reach every instance of an AI Gateway. */
const ACCESS_SPREADS = 12_000;

/**
 * How long to look for a change, and how long to pause in between. Large tiers of API Management take their time: 28 to
 * 48 seconds, measured on 29 December 2026. Its Consumption tier and an AI Gateway need less than ten.
 */
const LOOKING = {
  'ai-gateway': { pause: 1000, limit: 60_000 },
  'api-management': { pause: 2500, limit: 90_000 },
};

/**
 * Says what a published address offers right now, as often as somebody asks. Nothing runs. The instances of a gateway
 * share a greeting, so one is enough for all looks.
 */
function watch(url: string, token: string) {
  let greeted: Promise<McpClient> | null = null;
  const greet = async () => {
    const client = new McpClient(url, gatewayFetch, { token, timeoutMs: 8000 });
    await client.connect();
    return client;
  };
  return async (): Promise<{ state: 'open' | 'closed' | 'refused' | 'signed-out' | 'missing'; tools: RawTool[] }> => {
    try {
      greeted ??= greet();
      return { state: 'open', tools: await (await greeted).listTools() };
    } catch (error) {
      greeted = null;
      const words = `${error} ${error instanceof McpRpcError ? JSON.stringify(error.data ?? '') : ''}`;
      const paused = readDenial({}, words)?.code === 'AccessBlockedByGateway';
      const { status = 0 } = error instanceof McpHttpError ? error : {};
      const refused = status === 401 || status === 403;
      const signedOut = lacksToken(status, words);
      return { state: paused ? 'closed' : refused ? 'refused' : signedOut ? 'signed-out' : 'missing', tools: [] };
    }
  };
}

/** Agent 365 holds its role on every gateway of the tenant, also on one in a tier that it doesn't take in. */
const knownToAgent365 = async (azure: Arm, { id, governable }: GatewaySummary): Promise<boolean> =>
  governable && azure.toolsGatewayConnected(id);

export function createCloud(config: Config, auth: Auth, safeFetch: Fetch): Cloud {
  const arm = async (user: User) => new Arm(await auth.tokenFor(user, ARM_SCOPE));
  const graph = async (user: User) => new Graph(await auth.tokenFor(user, GRAPH_SCOPE));
  const copilot = async (user: User) =>
    new WorkIq(
      await auth.tokenFor(user, WORK_IQ.scope).catch((error: unknown) => {
        if (!/AADSTS(65001|650057|500011)/.test(String(error))) throw error;
        throw new Problem(409, 'copilot_off', 'This Studio may not ask Copilot yet. Setup can switch that on.');
      }),
    );
  const telemetry = new Telemetry(config);
  const published = new Addresses();
  const [, subscription = ''] =
    /^\/subscriptions\/([^/]+)\//.exec(config.defaultGatewayId || config.extensionPolicyId) ?? [];
  const addresses = (user: User) => published.today(subscription, '', () => arm(user));
  const people = new Map<string, string>();
  const apps: Record<string, string> = {
    ...KNOWN_APPS,
    [config.clientId]: 'this Studio',
    [config.copilotClientId]: 'Copilot',
    [config.exchangeClientId]: 'your gateway',
  };

  /** When somebody last got new access to a published server. */
  const opened = new Map<string, number>();
  /**
   * An instance of an AI Gateway that is asked before it knows about new access keeps refusing that person for a minute.
   * So nobody asks too early. Microsoft doesn't document this. On 29 December 2026, 5 of 16 new servers still refused
   * somewhere after five seconds, none after seven, and after twelve every instance of all 16 answered.
   */
  async function accessArrived(server: string) {
    const left = (opened.get(server) ?? 0) + ACCESS_SPREADS - Date.now();
    opened.delete(server);
    if (left > 0) await new Promise((r) => setTimeout(r, left));
  }

  /** Turns the IDs in a log into names. The log is still useful without them, so a missing permission hides nothing. */
  async function naming(user: User, ids: string[]) {
    people.set(user.id, user.name);
    const unknown = [...new Set(ids)].filter((id) => id && !people.has(id));
    if (unknown.length) {
      const found = await graph(user)
        .then((g) => g.names(unknown))
        .catch(() => new Map<string, string>());
      for (const [id, name] of found) people.set(id, name);
    }
    return {
      person: (id: string) => ({ id, name: people.get(id) ?? '' }),
      app: (id: string) => ({ id, name: (id && apps[id]) || '' }),
    };
  }

  /** Someone who isn't allowed to use a registered system yet gets told who can change that. */
  const registeredToken = (user: User, c: Pick<Connection, 'signIn'>) =>
    auth.tokenFor(user, systemScope(c.signIn)).catch((error: unknown) => {
      if (!/AADSTS(65001|650057|500011)/.test(String(error))) throw error;
      throw new Problem(403, 'consent', 'An administrator has to let this Studio use the system first.');
    });

  /** Builds servers in Agent 365 as this person. */
  const maker = async (user: User) => {
    if (!config.agentEnvironmentId) {
      throw new Problem(
        409,
        'conflict',
        'This Studio may not build servers in Agent 365 yet. Setup can switch that on.',
      );
    }
    const token = await auth.tokenFor(user, `${AGENT_TOOLS_APP}/.default`);
    return new ServerMaker(token, agent365Fetch, config.agentEnvironmentId);
  };

  const gatewayToken = (user: User, c: Connection) =>
    auth.tokenFor(
      user,
      c.gateway?.kind === 'api-management' ? apimScope(config) : 'https://ai.gateway.azure.com/.default',
    );

  /**
   * API Management signs in to a system with the managed identity of the Studio's gateway. The setup gives it to the
   * instance that it makes. For any other one, its owner decides.
   */
  async function assertTrusted(azure: Arm, gateway: AzureGateway) {
    const wanted = config.gatewayIdentityClientId;
    if ((await azure.identities(gateway.id)).has(wanted)) return;
    const name = (await azure.identities(config.defaultGatewayId)).get(wanted) ?? wanted;
    throw new Problem(
      409,
      'conflict',
      `First give ${gateway.name} the managed identity ${name}, in the Azure portal under Managed identities. With it, the gateway signs in to the system as each person.`,
    );
  }

  async function putServer(user: User, c: Connection, options: Pick<PublishOptions, 'mode' | 'secret' | 'spec'>) {
    const gateway = azureGateway(c);
    if (!gateway) throw new Problem(400, 'invalid', 'Choose a gateway first.');
    const azure = await arm(user);
    if (gateway.kind === 'api-management') {
      const resources = compileApim(c, apimOptions(config, c, gateway, user.id, options.spec));
      if (c.signIn.kind === 'entra') await assertTrusted(azure, gateway);
      for (const r of resources) await azure.replace(`${gateway.id}${r.path}`, APIM_API, r.body);
      return toolServerUrl(c);
    }
    const exchange =
      config.exchangeClientId && config.gatewayIdentityClientId
        ? { applicationId: config.exchangeClientId, identityClientId: config.gatewayIdentityClientId }
        : undefined;
    const body = compileToolServer(c, { ...options, ...(exchange ? { exchange } : {}) });
    const id = toolServerId(gateway, options.mode);
    await azure.replace(id, AI_GATEWAY_API, body);
    const holders =
      options.mode === 'inspect' || c.audience.kind !== 'groups'
        ? [{ id: user.id, type: 'User' as const }]
        : c.audience.groups.map((g) => ({ id: g.id, type: 'Group' as const }));
    const { added } = await azure.setRoleHolders(id, TOOLS_USER_ROLE, holders);
    if (added) opened.set(id, Date.now());
    return toolServerUrl(c, options.mode);
  }

  /**
   * Has API Management record the calls that the Studio is about to send, so their whole route can be shown. Someone who
   * may not ask for that still gets an answer from the tool.
   */
  async function tracing(user: User, c: Connection) {
    const { system } = c;
    const gateway = azureGateway(c);
    if (gateway?.kind !== 'api-management') return null;
    try {
      const azure = await arm(user);
      const [outer, inner] = await Promise.all([
        azure.traceToken(gateway.id, gateway.server),
        system.kind === 'openapi' ? azure.traceToken(gateway.id, `${gateway.server}-rest`) : '',
      ]);
      return {
        headers: { 'apim-debug-authorization': outer, ...(inner ? { [INNER_TRACE_HEADER]: inner } : {}) },
        async read({ response, status, ms }: Sent) {
          const id = response.find((h) => h.name === 'apim-trace-id')?.value;
          if (!id) return null;
          const first = await azure.trace(gateway.id, id);
          const within = innerTraceId(first);
          const second = within ? await azure.trace(gateway.id, within).catch(() => null) : null;
          return readApimTrace(first, second, status, ms);
        },
      };
    } catch {
      return null;
    }
  }

  return {
    discover: (url, token) => discoverMcp(url, safeFetch, token ? { token } : {}),
    startVisit: (url, origin, own) => startVisit(url, origin, safeFetch, own),
    finishVisit: (url, origin, visit) => finishVisit(url, origin, visit, safeFetch),

    async document(url) {
      const response = await safeFetch(url, {
        method: 'GET',
        headers: { accept: 'application/json, application/yaml, text/yaml, */*' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Problem(502, 'document', `That address answered HTTP ${response.status}.`);
      return response.text();
    },

    registry: (query) => searchRegistry(safeFetch, query),
    async gateways(user) {
      const azure = await arm(user);
      return Promise.all(
        (await azure.gateways()).map(async (g) => ({
          ...g,
          registered: await knownToAgent365(azure, g).catch(() => null),
        })),
      );
    },

    async servers(user, id) {
      const azure = await arm(user);
      const gateway = await azure.gateway(id);
      const [servers, connected] = await Promise.all([
        azure.servers(gateway),
        knownToAgent365(azure, gateway).catch(() => false),
      ]);
      return { gateway, servers, connected };
    },

    publish: putServer,

    async adjust(user, c, { paused }) {
      const gateway = azureGateway(c);
      if (!gateway) throw new Problem(400, 'invalid', 'Choose a gateway first.');
      const azure = await arm(user);
      if (gateway.kind === 'api-management') {
        if (paused) {
          const policy = { properties: { format: 'rawxml', value: APIM_PAUSED } };
          await azure.replace(`${gateway.id}/apis/${gateway.server}/policies/policy`, APIM_API, policy);
          return;
        }
        const maker = c.deployed?.by.id ?? user.id;
        const resources = compileApim(c, apimOptions(config, c, gateway, maker, '{}'));
        // The rules say which tools of an MCP server get through. For a REST API, that is part of the server itself.
        const rules = c.system.kind === 'mcp' ? /\/policy$/ : /(?<!-rest)$/;
        for (const r of resources.filter((x) => rules.test(x.path))) {
          await azure.replace(`${gateway.id}${r.path}`, APIM_API, r.body);
        }
        return;
      }
      const { namespace } = gateway;
      const properties =
        paused === undefined
          ? { allowList: callable(c.tools).map((t) => publishedName(namespace, t.name)) }
          : { accessState: paused ? 'blocked' : 'active' };
      await azure.request('PATCH', toolServerId(gateway), AI_GATEWAY_API, { properties }, { 'if-match': '*' });
    },

    async settled(user, c, expected) {
      const gateway = azureGateway(c);
      if (!gateway) return 'seen';
      const { kind, namespace } = gateway;
      await accessArrived(toolServerId(gateway));
      const look = watch(toolServerUrl(c), await gatewayToken(user, c));
      const names = (tools: { name: string }[]) =>
        tools
          .map((t) => t.name)
          .sort()
          .join();
      const approved = names(callable(c.tools));
      let signedOut = 0;
      const seen = async () => {
        const { state, tools } = await look();
        signedOut = state === 'signed-out' ? signedOut + 1 : 0;
        if (expected === 'closed') return state === 'closed';
        // The old list stays in force for some seconds, so the new one has to be seen, not just an answer.
        if (state === 'open')
          return names(kind === 'ai-gateway' ? stripNamespace(namespace, tools) : tools) === approved;
        // Someone outside the chosen groups is refused, which still proves that the address is there.
        return state === 'refused' && c.audience.kind === 'groups';
      };
      // The gateway runs as several instances that take up a change one after another, over as much as ten seconds. Each
      // look reaches one of them and counts towards this person's own limit. So the Studio watches with single looks,
      // and once the change appears, five at a time have to agree twice. At least half of the limit stays free.
      let left = (c.protection.callsPerMinute ? Math.floor(c.protection.callsPerMinute / 2) : 60) - GREETING;
      const { pause, limit } = LOOKING[kind];
      const until = Date.now() + limit;
      for (let agreed = 0; left > 0 && Date.now() < until;) {
        await new Promise((r) => setTimeout(r, agreed ? 2500 : pause));
        const looks = agreed ? 5 : 1;
        left -= looks;
        const answers = await Promise.all(Array.from({ length: looks }, seen));
        agreed = answers.every(Boolean) ? agreed + 1 : 0;
        if (agreed === 3) return 'seen';
        // More patience wouldn't make a wrong secret right.
        if (signedOut === 5) return 'signed-out';
      }
      return 'unseen';
    },

    async unpublish(user, c) {
      const gateway = azureGateway(c);
      if (!gateway) return;
      const azure = await arm(user);
      if (gateway.kind === 'api-management') {
        await azure.remove(`${gateway.id}/apis/${gateway.server}`, APIM_API);
        const behind = c.system.kind === 'openapi' ? `apis/${gateway.server}-rest` : `backends/${gateway.server}`;
        await azure.remove(`${gateway.id}/${behind}`, APIM_API);
        return;
      }
      for (const server of [toolServerId(gateway), toolServerId(gateway, 'inspect')]) {
        await azure.remove(server, AI_GATEWAY_API);
        // Azure remembers who had access to a server that is gone. The next one of that name would start with these people.
        await azure.setRoleHolders(server, TOOLS_USER_ROLE, []).catch(() => undefined);
      }
    },

    async inspect(user, c) {
      if (c.gateway?.kind !== 'ai-gateway')
        throw new Problem(400, 'invalid', 'Only an Azure AI Gateway can inspect a system.');
      const token = await gatewayToken(user, c);
      await accessArrived(toolServerId(c.gateway, 'inspect'));
      const client = new McpClient(toolServerUrl(c, 'inspect'), gatewayFetch, { token });
      await client.connect();
      return stripNamespace(c.gateway.namespace, await client.listTools()).map((t) => toTool(t));
    },

    actions: async (user, piece) => (await maker(user)).actions(piece),
    build: async (user, c, connectors) => (await maker(user)).build(c, connectors),
    demolish: async (user, url) => (await maker(user)).remove(url),

    async litellmKey(user) {
      const group = config.defaultGatewayId.split('/providers/')[0];
      const at = `${group}/providers/Microsoft.App/containerApps/ca-litellm/listSecrets`;
      type Secrets = { value: { name: string; value: string }[] };
      const { body } = await (await arm(user)).request<Secrets>('POST', at, '2024-03-01', {});
      return body.value.find((s) => s.name === 'key')?.value ?? '';
    },

    async registered(user, c) {
      const token = await registeredToken(user, c);
      const client = new McpClient(c.system.url, agent365Fetch, { token, timeoutMs: 45_000 });
      await client.connect().catch((error: unknown) => {
        throw NOT_APPROVED.test(String(error)) ? notApproved() : error;
      });
      const found = (await client.listTools()).filter((t) => t.name !== FIRST_STEP);
      // How the gateway answers for a system that it can't reach.
      if (found.length === 1 && found[0]!.name === 'Error') {
        throw new Problem(502, 'scan', "The Agent 365 Gateway couldn't reach this system. Try again in two minutes.");
      }
      if (!found.length && /^ext_/i.test(nameInAgent365(c.system.url))) {
        throw connectFirst((await client.callTool(FIRST_STEP, {})).text);
      }
      // A server that somebody just built stays silent until an administrator has agreed to what it may do.
      if (!found.length) throw new Problem(502, 'scan', 'Agent 365 lists no tools for this server yet.');
      return found.map((t) => toTool(t));
    },

    async call(user, c, tool, args, own = '') {
      const throughGateway = isPublished(c) ? azureGateway(c) : null;
      const known = isInAgent365(c);
      const traced = throughGateway ? await tracing(user, c) : null;
      const started = Date.now();
      const wire = recorded(throughGateway ? gatewayFetch : known ? agent365Fetch : safeFetch, traced?.headers);
      const done = async (o: Omit<CallOutcome, 'ms' | 'sent' | 'route'>): Promise<CallOutcome> => {
        const ms = Date.now() - started;
        const sent = await wire.last();
        const route = (sent && (await traced?.read(sent).catch(() => null))) ?? null;
        // API Management reports success even when the REST API behind a tool turned the request down.
        const behind = route?.exchanges.find((x) => x.point === 'system')?.status ?? 0;
        const hidden = o.outcome === 'ok' && behind >= 400;
        const failure = {
          outcome: 'failed' as const,
          message: `Your gateway let it through. The system answered HTTP ${behind}.`,
        };
        return { ...o, ...(hidden ? failure : {}), ms, sent, route };
      };
      const url = throughGateway ? toolServerUrl(c) : c.system.url;
      const name = throughGateway?.kind === 'ai-gateway' ? `${throughGateway.namespace}_${tool}` : tool;
      try {
        const client = new McpClient(url, wire.fetch, {
          ...(throughGateway
            ? { token: await gatewayToken(user, c) }
            : known
              ? { token: await registeredToken(user, c) }
              : own
                ? { token: own }
                : {}),
          timeoutMs: 45_000,
        });
        await client.connect();
        const result = await client.callTool(name, args);
        const denial = throughGateway
          ? readDenial(result.meta, result.isError ? result.text : '')
          : known && result.isError
            ? readRefusal(result.text)
            : null;
        if (denial) return done({ outcome: 'stopped', message: denial.message, code: denial.code, text: result.text });
        if (known && result.isError && /not have a connection/i.test(result.text)) throw connectFirst(result.text);
        return done({
          outcome: result.isError ? 'failed' : 'ok',
          message: result.isError
            ? (throughGateway && readRejection(result.text)) || 'The tool ran and reported a problem.'
            : 'The tool answered.',
          code: '',
          text: (withoutNumber(result.text) || JSON.stringify(result.structured ?? '', null, 2)).slice(0, 20_000),
        });
      } catch (error) {
        if (error instanceof McpRpcError) {
          const words = `${error.message} ${JSON.stringify(error.data ?? '')}`;
          const denial = throughGateway ? readDenial({}, words) : null;
          return done({
            outcome: denial ? 'stopped' : 'failed',
            message: denial?.message ?? error.message,
            code: denial?.code ?? String(error.code),
            text: '',
          });
        }
        if (error instanceof McpHttpError) {
          if (known && NOT_APPROVED.test(error.message)) throw notApproved();
          const noAccess =
            "You don't have access to this connection yet. New access can take a few minutes to start working.";
          const approved = callable(c.tools).some((t) => t.name === tool);
          const refusal = {
            401: noAccess,
            403: noAccess,
            // How API Management answers for a tool of a REST API that it doesn't publish.
            404: throughGateway && !approved && 'This tool is not approved, so the gateway did not run it.',
            429: throughGateway && 'Too many requests in a minute, so your gateway asks this person to wait.',
            500: throughGateway && lacksToken(error.status, error.message) && NO_TOKEN,
            503: throughGateway?.kind === 'ai-gateway' && (c.signIn.kind === 'oauth' ? NO_TOKEN : RESTING),
          }[error.status];
          return done({
            outcome: refusal ? 'stopped' : 'failed',
            message: refusal || error.message,
            code: `HTTP ${error.status}`,
            text: '',
          });
        }
        throw error;
      }
    },

    groups: async (user, query) => (await graph(user)).groups(query),
    people: async (user, query) => (await graph(user)).people(query),
    memberEmails: async (user, ids) => (await graph(user)).memberEmails(ids),
    labels: async (user) => (await graph(user)).labels(),
    async portals(user, plugins) {
      const g = await graph(user);
      const wanted = plugins.filter((p) => p.titleId);
      const look = async (find: () => Promise<Map<string, Omit<Listed, 'plugin'>>>) => {
        try {
          const found = await find();
          return {
            listed: wanted.flatMap((p) => (found.has(p.titleId) ? [{ plugin: p.id, ...found.get(p.titleId)! }] : [])),
            problem: '',
          };
        } catch (error) {
          if (!(error instanceof Problem)) throw error;
          return { listed: null, problem: error.message };
        }
      };
      const [admin, defender] = await Promise.all([
        look(async () => {
          const all = await g.packages();
          return new Map(all.map(({ id, version, at, blocked, people }) => [id, { version, at, blocked, people }]));
        }),
        look(() => g.inventory(wanted.map((p) => p.titleId))),
      ]);
      return { admin, defender };
    },
    addresses,
    startAudit: async (user, hours, person) => (await graph(user)).startAudit(hours, person),
    readAudit: async (user, id, next) => (await graph(user)).readAudit(id, next),
    ask: async (user, question, place) => (await copilot(user)).ask(question, place),
    resume: async (user, run, answer) => (await copilot(user)).resume(run, answer),
    async trail(user, at) {
      const near = (by: number) => new Date(Date.parse(at) + by * 60_000).toISOString();
      const rows = await (
        await graph(user)
      ).hunt(
        [
          'EntraIdSignInEvents',
          `| where Timestamp between (datetime(${near(-2)}) .. datetime(${near(8)}))`,
          `| where AccountObjectId == "${user.id}"`,
          // Everything else is this person's other work.
          '| where Application has_any ("Copilot", "Work IQ", "Weave", "M365 Host", "ConnectorPlatform", "Agent Tools", "Gateway")',
          '| summarize Timestamp = min(Timestamp), Failed = countif(ErrorCode != 0) by Application, ResourceDisplayName',
          '| order by Timestamp asc',
          '| take 40',
        ].join('\n'),
      );
      return rows.map((r) => ({
        at: String(r.Timestamp ?? ''),
        app: String(r.Application ?? ''),
        system: String(r.ResourceDisplayName ?? ''),
        ok: Number(r.Failed ?? 0) === 0,
      }));
    },
    async ready(user) {
      const look = async (id: Readiness['id'], find: () => Promise<string>, off: string): Promise<Readiness> => {
        try {
          const found = await find();
          return { id, state: found ? 'on' : 'off', detail: found || off };
        } catch (error) {
          return { id, state: 'off', detail: error instanceof Problem ? error.message : off };
        }
      };
      const g = await graph(user);
      const rows = async (query: string) => Number((await g.hunt(`${query} | count`))[0]?.Count ?? 0);
      return Promise.all([
        look('copilot', async () => (await (await copilot(user)).greet(), 'Copilot knows this Studio.'), ''),
        look('audit', async () => (await g.mayAudit(), 'Purview lets you search.'), ''),
        look(
          'inventory',
          async () => {
            const n = await rows('AgentsInfo | summarize by AgentId');
            return n ? `Defender lists ${n.toLocaleString('en-US')} agents and plugins.` : '';
          },
          'The inventory is empty.',
        ),
        look(
          'activities',
          async () => {
            const n = await rows('CloudAppEvents');
            return n ? `${n.toLocaleString('en-US')} activities in the last week.` : '';
          },
          'Not one activity in the last week.',
        ),
      ]);
    },
    async activity(user, hours) {
      const { latest, totals } = await telemetry.calls(hours);
      const name = await naming(
        user,
        latest.map((c) => c.person.id),
      );
      return {
        latest: latest.map((c) => ({ ...c, person: name.person(c.person.id), app: name.app(c.app.id) })),
        totals,
      };
    },

    async route(user, trace, request) {
      const [route, lists] = await Promise.all([telemetry.route(trace, request), addresses(user).catch(() => null)]);
      const name = await naming(
        user,
        route.exchanges.flatMap((x) => x.caller?.person.id ?? []),
      );
      return {
        ...route,
        exchanges: route.exchanges.map((x) => ({
          ...x,
          capture: x.capture && { ...x.capture, whose: whoseAddress(x.capture.from, lists) },
          caller: x.caller && {
            ...x.caller,
            person: name.person(x.caller.person.id),
            app: name.app(x.caller.app.id),
          },
        })),
      };
    },

    async arrivals(user, c) {
      const own = c.system.builtFrom.find((p) => p.kind === 'mcp')?.ref || c.system.url;
      // Behind the gateway of another vendor, a demo system keeps its path and has an address of its own.
      const hidden = c.gateway?.kind === 'other' && c.demo !== '' && config.demoUrl !== '';
      const calls = await telemetry.arrivals(hidden ? new URL(new URL(own).pathname, config.demoUrl).href : own, 24);
      const name = await naming(
        user,
        calls.map((x) => x.person.id),
      );
      return calls.map((x) => ({ ...x, person: name.person(x.person.id), app: name.app(x.app.id) }));
    },

    async facts(user, c) {
      const through = isPublished(c) ? azureGateway(c) : null;
      const known = isInAgent365(c);
      const checked = through?.kind === 'ai-gateway' && c.protection.purview !== 'off';
      // Agent 365 keeps the address of a registered system to itself.
      const host = !known && URL.canParse(c.system.url) ? new URL(c.system.url).hostname : '';
      const inside = isInside(c);
      const [network, extension, gateway, checks, system, onInternet] = await Promise.all([
        // Someone who can't see the network in Azure still gets the rest.
        through?.kind === 'ai-gateway'
          ? arm(user)
              .then((azure) => azure.network(through.id))
              .catch(() => null)
          : null,
        isManaged(c.path) && config.extensionPolicyId
          ? arm(user)
              .then((azure) => azure.extension(config.extensionPolicyId))
              .catch(() => null)
          : null,
        through ? addressesOf(through.hostname) : known ? addressesOf(AGENT365_HOST) : [],
        checked ? addressesOf(CHECKS_HOST) : [],
        host ? addressesOf(host) : [],
        known ? null : inside ? isOnInternet(host) : true,
      ]);
      const subnets = network?.subnets ?? extension?.reachable ?? [];
      return {
        gateway: through
          ? { host: through.hostname, addresses: gateway }
          : known
            ? { host: AGENT365_HOST, addresses: gateway }
            : null,
        checks: checked ? { host: CHECKS_HOST, addresses: checks } : null,
        system: { host, addresses: system, subnet: subnetOf(system[0] ?? '', subnets) },
        network: network && { name: network.name, range: network.range, entry: network.entry },
        extension: extension && {
          policy: extension.name,
          region: config.coworkRegion,
          subnets: extension.joined,
        },
        onInternet,
      };
    },

    demoData: (id, token, reset = false) =>
      fromDemo<DemoData>(config, token, reset ? 'POST' : 'GET', `${id}/${reset ? 'reset' : 'data'}`),
    demoAsk: (id, token, question) => fromDemo<DemoAnswer>(config, token, 'POST', `${id}/ask/${question}`),
  };
}

/** The Agent 365 Gateway adds the number of the call to every answer. It says nothing about the answer itself. */
const withoutNumber = (text: string) => text.replace(/\s*CorrelationId: [^\n]*$/, '');

/** Speaks to the demo systems as the signed-in person. */
async function fromDemo<T>(config: Config, token: string, method: 'GET' | 'POST', path: string): Promise<T> {
  if (!config.demoUrl) throw new Problem(409, 'conflict', 'The demo systems are not set up yet.');
  let response: Response;
  try {
    response = await fetch(`${config.demoUrl}/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new Problem(502, 'demo', "The demo system didn't answer. Try again in a moment.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Problem(403, 'forbidden', 'The demo system refused your sign-in. Reload the page and try again.');
  }
  if (!response.ok) throw new Problem(502, 'demo', `The demo system answered HTTP ${response.status}.`);
  return (await response.json()) as T;
}
