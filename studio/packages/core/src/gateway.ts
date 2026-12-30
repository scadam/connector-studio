import { type AzureGateway, azureGateway, type Connection, type SecretHeader, type SignIn } from './model.ts';
import { DATA_POLICY } from './paths.ts';
import { callable, publishedName } from './tools.ts';

export const AI_GATEWAY_API = '2026-11-01';
export const APIM_API = '2025-09-01-preview';
export const AI_GATEWAY_APP_ID = '18550318-e177-4205-a743-6816d6fcdc3f';
export const AI_GATEWAY_SCOPE = 'https://ai.gateway.azure.com/Data.All';

/** Built-in Azure role that lets a person or group call the tools of one tool server. */
export const TOOLS_USER_ROLE = 'dce03f8d-857f-4e40-a90d-67770fa6ecd2';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];

/** What the gateway needs to pass the caller's identity on: one app registration and one managed identity. */
export interface ExchangeApp {
  applicationId: string;
  identityClientId: string;
}

export interface PublishOptions {
  /**
   * live: the approved tools can be called.
   * inspect: every tool is listed and none can be called, which is how the Studio reads protected and private servers.
   * paused: nothing answers.
   */
  mode: 'live' | 'inspect' | 'paused';
  exchange?: ExchangeApp;
  /** Used once and passed straight to Azure. The Studio never stores it. */
  secret?: string;
  /** OpenAPI document that holds only the approved operations. */
  spec?: string;
}

type Publishable = Pick<
  Connection,
  'displayName' | 'description' | 'system' | 'path' | 'gateway' | 'signIn' | 'tools' | 'protection'
>;

export class NotReadyError extends Error {
  override readonly name = 'NotReadyError';
}

export const inspectName = (server: string) => `${server}-inspect`;

export function toolServerId(gateway: AzureGateway, mode: PublishOptions['mode'] = 'live'): string {
  const name = mode === 'inspect' ? inspectName(gateway.server) : gateway.server;
  return `${gateway.id}/workspaces/default/toolServers/${name}`;
}

/** Where a connection's tools are called. API Management serves a REST API's tools at /mcp, and passes the rest on. */
export function toolServerUrl(
  c: Pick<Connection, 'gateway' | 'system'>,
  mode: PublishOptions['mode'] = 'live',
): string {
  const { system } = c;
  const gateway = azureGateway(c);
  if (!gateway) throw new NotReadyError('Choose a gateway.');
  const name = mode === 'inspect' ? inspectName(gateway.server) : gateway.server;
  return gateway.kind === 'api-management'
    ? `https://${gateway.hostname}/${gateway.server}${system.kind === 'openapi' ? '/mcp' : ''}`
    : `https://${gateway.hostname}/default/toolservers/${name}/mcp`;
}

/** Where the key of a system goes that nobody described. Most want it this way. */
export const PLAIN_KEY: SecretHeader = { name: 'Authorization', format: 'Bearer {}', asks: ['API key'] };

const keysOf = ({ keys }: Pick<SignIn, 'keys'>) => (keys.length ? keys : [PLAIN_KEY]);

/** What somebody has to enter when this connection is published, in the supplier's words. */
export const asksOf = (signIn: Pick<SignIn, 'kind' | 'keys'>): string[] =>
  signIn.kind === 'api-key'
    ? keysOf(signIn).flatMap((k) => k.asks)
    : signIn.kind === 'oauth' || signIn.kind === 'oauth-dynamic'
      ? ['Client secret']
      : [];

/** The headers that carry what somebody entered. Each answer is on a line of its own. */
export function secretHeaders(signIn: Pick<SignIn, 'keys'>, secret: string): { name: string; value: string }[] {
  const answers = secret.split('\n');
  return keysOf(signIn).map(({ name, format }) => {
    const lead = format.split('{}')[0]!.trim().toLowerCase();
    const value = format.replace(/\{\}/g, () => {
      const answer = answers.shift()?.trim() ?? '';
      // People often copy the word in front of a key as well.
      return lead && answer.toLowerCase().startsWith(`${lead} `) ? answer.slice(lead.length).trim() : answer;
    });
    return { name, value: value.replace(/^(Basic )(.+)$/, (_, word: string, pair: string) => word + base64(pair)) };
  });
}

const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

/**
 * What every request to a system says besides the call itself. Azure's gateways don't name themselves to a REST API, and
 * a few APIs turn such callers away: GitHub, the SEC and the U.S. Treasury.
 */
export const headersFor = ({ system, signIn }: Pick<Publishable, 'system' | 'signIn'>) =>
  system.kind === 'mcp' || signIn.headers.some((h) => /^user-agent$/i.test(h.name))
    ? signIn.headers
    : [{ name: 'User-Agent', value: 'Copilot-Connector-Studio/1.0' }, ...signIn.headers];

/** The permissions that a gateway asks for when it signs in to a system as the person. */
export function permissionsOf({ scopes }: Pick<SignIn, 'scopes'>): string[] {
  const found = scopes.filter((s) => !/^(openid|profile|email|offline_access)$|\/\.default$/.test(s));
  if (!found.length) throw new NotReadyError('Enter the permission (scope) that the system expects.');
  return found;
}

function authentication(c: Publishable, { exchange, secret }: PublishOptions): Record<string, unknown> | undefined {
  const { signIn } = c;
  const headers = headersFor(c);
  switch (signIn.kind) {
    case 'none':
      return headers.length ? { headers } : undefined;
    case 'entra': {
      if (!exchange)
        throw new NotReadyError('Setup has not created the app that passes identities through the gateway.');
      return {
        oauth2: {
          grantType: 'tokenExchange',
          tokenExchange: {
            profile: 'entraOnBehalfOf',
            federatedClientApplication: {
              applicationId: exchange.applicationId,
              appCredential: { type: 'userAssignedManagedIdentity', clientId: exchange.identityClientId },
            },
            scopes: permissionsOf(signIn),
          },
        },
      };
    }
    case 'api-key':
      if (!secret)
        throw new NotReadyError(`Enter the ${asksOf(signIn).join(' and the ')}. It goes straight to the gateway.`);
      return { headers: [...secretHeaders(signIn, secret), ...headers] };
    case 'oauth':
    case 'oauth-dynamic':
      if (!signIn.clientId || !secret || !signIn.tokenEndpoint || !signIn.scopes.length) {
        throw new NotReadyError("Enter the app's client ID, secret, token address and permission.");
      }
      return {
        oauth2: {
          grantType: 'clientCredentials',
          clientId: signIn.clientId,
          clientSecret: secret,
          tokenEndpoint: { url: signIn.tokenEndpoint },
          scopes: signIn.scopes,
          ...(signIn.tokenParameters.length ? { tokenParameters: signIn.tokenParameters } : {}),
        },
      };
    default:
      throw new NotReadyError('Choose how the system signs people in.');
  }
}

/** The body of a tool server on Azure AI Gateway. A PUT replaces the whole server, so this is always complete. */
export function compileToolServer(c: Publishable, options: PublishOptions) {
  const gateway = azureGateway(c);
  if (!gateway) throw new NotReadyError('Choose a gateway.');
  const { namespace } = gateway;
  const auth = authentication(c, options);
  const inspect = options.mode === 'inspect';
  const names = callable(c.tools).map((t) => publishedName(namespace, t.name));

  let source: Record<string, unknown>;
  if (c.system.kind === 'openapi') {
    if (!options.spec) throw new NotReadyError('The API description is missing. Upload it again.');
    source = { kind: 'openApi', openApi: { specSource: { type: 'inline', contentBase64: base64(options.spec) } } };
  } else {
    source = { kind: 'mcp', mcp: { endpoint: { url: c.system.url }, transport: 'streamableHttp' } };
  }

  const policies: Record<string, unknown>[] = [];
  const { callsPerMinute, purview } = c.protection;
  if (callsPerMinute > 0) {
    policies.push({ type: 'requestRateLimit', count: callsPerMinute, period: 'PT60S', counterKey: ['identity'] });
  }
  if (!inspect && purview !== 'off') {
    policies.push({
      type: 'toolThreatProtection',
      preInvocation: purview !== 'results',
      postInvocation: purview !== 'arguments',
    });
  }

  return {
    properties: {
      displayName: inspect ? `${c.displayName} (inspection)` : c.displayName,
      description: inspect
        ? 'Lists every tool so that Copilot Connector Studio can spot changes. No tool can run here.'
        : c.description || c.displayName,
      toolServerType: c.system.kind === 'openapi' ? 'openApi' : 'mcp',
      accessState: options.mode === 'paused' ? 'blocked' : 'active',
      versions: PROTOCOLS,
      allowList: inspect ? ['*'] : names,
      blockList: inspect ? ['*'] : [],
      endpoints: [{ namespace, mode: 'failClosed', ...source, ...(auth ? { authentication: auth } : {}) }],
      policies,
    },
  };
}

/** Removes keys and secrets, so a compiled body can be shown on screen. */
export function redact<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, v: unknown) => {
      if (key === 'clientSecret') return '(hidden)';
      if (key === 'contentBase64' && typeof v === 'string') return `(API description, ${v.length} characters)`;
      if (key === 'headers' && Array.isArray(v)) return v.map((h) => ({ ...(h as object), value: '(hidden)' }));
      return v;
    }),
  ) as T;
}

/** Codes the gateway returns when it stops a call, in words a person can act on. */
const DENIALS: Record<string, string> = {
  ToolNotAvailable: 'This tool is not approved, so the gateway did not run it.',
  ToolEvaluationDenied: 'A rule in Defender stopped this call because of what it contained.',
  ToolEvaluationIdentityRequired: 'The checks need to know who is asking. Sign in with a work account.',
  ToolEvaluationInvalidRequest: 'Purview or Defender could not read this call, so the gateway stopped it.',
  ToolEvaluationRequestTooLarge: 'The call is too large for Purview and Defender to check, so the gateway stopped it.',
  ToolEvaluationUnavailable: 'Purview and Defender did not answer, so the gateway stopped the call to be safe.',
  AccessBlockedByGateway: 'An administrator has paused this connection.',
};

export interface Denial {
  code: string;
  message: string;
}

/** How Microsoft's own gateway says that an administrator blocked a tool, or the connector behind it. */
export function readRefusal(text: string): Denial | null {
  if (/disabled by your organization's administrator/i.test(text)) {
    return { code: 'BlockedInAgent365', message: 'An administrator blocked this tool in the admin center.' };
  }
  if (/data loss prevention|advanced connector polic/i.test(text)) {
    const message =
      'A data policy of Power Platform blocks this connector. An administrator can allow it in the Power Platform admin center.';
    return { code: DATA_POLICY, message };
  }
  return null;
}

/**
 * Azure AI Gateway answers HTTP 503 to everyone for a minute once three calls to a system have failed within about a
 * minute. A tool that reports a problem counts as a failure. Microsoft doesn't document this; it was measured on 27
 * December 2026.
 */
export const RESTING =
  'Your gateway stopped calling this system for about a minute, because several calls to it had failed.';

/** What people should know when nobody saw a change arrive at every instance of the gateway. */
export const SPREADING = 'It can take another minute to reach every call.';

/** What people press to enter a key or a secret again. */
export const RENEW = 'Renew its sign-in';

/** What an AI Gateway answers when it gets no token for a system. It blames its own settings, whatever the reason. */
export const NO_TOKEN =
  "Your gateway couldn't sign in to this system. Check the client ID and the token address, or enter the secret again.";
export const lacksToken = (status: number, text: string) => status === 500 && /configuration is invalid/i.test(text);

/** Why the system behind a gateway turned a call down. The gateway passes on only the number of its answer. */
export function readRejection(text: string): string {
  const status = Number(/\(HTTP (\d{3})\)/.exec(text)?.[1] ?? 0);
  if (!status) return '';
  const why: Record<number, string> = {
    400: "The system didn't accept the inputs",
    401: `The system refused the sign-in. Enter it again under “${RENEW}”`,
    403: 'The system refused. Enter the sign-in again, or check what that account may do',
    404: 'The system found nothing under these inputs',
    422: "The system didn't accept the inputs",
    429: 'The system got too many calls and asks to wait',
  };
  return `${why[status] ?? 'The system reported a problem'} (HTTP ${status}).`;
}

/** Why a call was stopped: a few words for lists, and a sentence for the call itself. */
export const STOPPED = {
  unapproved: { short: 'not approved', long: 'Nobody approved this tool, so your gateway refused it.' },
  content: { short: 'forbidden content', long: 'A rule in Defender stopped it because of what it contained.' },
  limit: { short: 'too many calls', long: 'Too many calls in a minute, so your gateway refused it.' },
  access: { short: 'no access', long: 'The connection was paused, or this person has no access.' },
  resting: { short: 'system failing', long: RESTING },
} as const;
export type Cause = keyof typeof STOPPED;

/** Finds the gateway's reason for stopping a call, wherever it put it. */
export function readDenial(meta: Record<string, unknown>, text = ''): Denial | null {
  const details = meta['com.microsoft.azure.ai.gateway/denial'];
  const all = `${details ? JSON.stringify(details) : ''} ${text}`;
  // The gateway answers as if a tool that isn't on the approved list didn't exist.
  const code = /\bunknown tool\b/i.test(text) ? 'ToolNotAvailable' : Object.keys(DENIALS).find((c) => all.includes(c));
  return code ? { code, message: DENIALS[code] ?? '' } : null;
}
