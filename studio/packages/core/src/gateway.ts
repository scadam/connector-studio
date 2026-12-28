import { type AzureGateway, azureGateway, type Connection } from './model.ts';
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

function authentication(c: Publishable, { exchange, secret }: PublishOptions): Record<string, unknown> | undefined {
  const { signIn } = c;
  switch (signIn.kind) {
    case 'none':
      return undefined;
    case 'entra': {
      if (!exchange)
        throw new NotReadyError('Setup has not created the app that passes identities through the gateway.');
      const scopes = signIn.scopes.filter((s) => !/^(openid|profile|email|offline_access)$|\/\.default$/.test(s));
      if (!scopes.length) throw new NotReadyError('Enter the permission (scope) that the system expects.');
      return {
        oauth2: {
          grantType: 'tokenExchange',
          tokenExchange: {
            profile: 'entraOnBehalfOf',
            federatedClientApplication: {
              applicationId: exchange.applicationId,
              appCredential: { type: 'userAssignedManagedIdentity', clientId: exchange.identityClientId },
            },
            scopes,
          },
        },
      };
    }
    case 'api-key':
      if (!secret) throw new NotReadyError("Enter the system's API key. It goes straight to the gateway.");
      return { headers: [{ name: signIn.headerName || 'Authorization', value: secret }] };
    case 'oauth':
    case 'oauth-dynamic':
      if (!signIn.clientId || !secret || !signIn.tokenEndpoint) {
        throw new NotReadyError("Enter the service account's client ID, secret and token address.");
      }
      return {
        oauth2: {
          grantType: 'clientCredentials',
          clientId: signIn.clientId,
          clientSecret: secret,
          tokenEndpoint: { url: signIn.tokenEndpoint },
          ...(signIn.scopes.length ? { scopes: signIn.scopes } : {}),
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
    const contentBase64 = btoa(String.fromCharCode(...new TextEncoder().encode(options.spec)));
    source = { kind: 'openApi', openApi: { specSource: { type: 'inline', contentBase64 } } };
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
        ? 'Lists every tool so that Connector Studio can spot changes. No tool can run here.'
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

/** How Microsoft's own gateway says that an administrator blocked a tool. */
export const readRefusal = (text: string): Denial | null =>
  /disabled by your organization's administrator/i.test(text)
    ? { code: 'BlockedInAgent365', message: 'An administrator blocked this tool in the admin center.' }
    : null;

/**
 * Azure AI Gateway answers HTTP 503 to everyone for a minute once three calls to a system have failed within about a
 * minute. A tool that reports a problem counts as a failure. Microsoft doesn't document this; it was measured on 27
 * December 2026.
 */
export const RESTING =
  'Your gateway stopped calling this system for about a minute, because several calls to it had failed.';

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
