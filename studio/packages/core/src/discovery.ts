import { PATH_FACTS } from './facts.ts';
import { type Fetch, McpClient, McpHttpError, McpRpcError, type ServerInfo } from './mcp.ts';
import { isAgent365, type SignIn, type SignInKind, type System, type Tool } from './model.ts';
import { toTool } from './fingerprint.ts';
import { count } from './words.ts';

export interface McpDiscovery {
  outcome: 'ready' | 'sign-in' | 'unreachable' | 'not-mcp';
  /** Plain-language summary of what happened. */
  message: string;
  server: ServerInfo | null;
  signIn: SignIn;
  tools: Tool[];
}

const blankSignIn = (kind: SignInKind, evidence: string[] = []): SignIn => ({
  kind,
  offers: null,
  issuer: '',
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
  evidence,
});

const ENTRA_HOSTS = /(^|\.)(login\.microsoftonline\.(com|us)|login\.partner\.microsoftonline\.cn|sts\.windows\.net)$/i;

const hostOf = (value: string) => (URL.canParse(value) ? new URL(value).hostname : '');
const isEntra = (issuer: string) => ENTRA_HOSTS.test(hostOf(issuer));
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
const https = (value: unknown): string =>
  typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:' ? value : '';

/** Reads one parameter from a WWW-Authenticate header. */
export function challengeParameter(header: string, name: string): string {
  const match = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*(?:"([^"]*)"|([^\\s,]+))`, 'i').exec(header);
  return match?.[1] ?? match?.[2] ?? '';
}

async function getJson(fetch: Fetch, url: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** RFC 9728 locations: next to the resource path first, then the root. */
export function resourceMetadataUrls(resource: string): string[] {
  const url = new URL(resource);
  const path = url.pathname.replace(/\/+$/, '');
  const root = `${url.origin}/.well-known/oauth-protected-resource`;
  return path ? [`${root}${path}`, root] : [root];
}

/** RFC 8414 and OpenID Connect locations for an issuer, with and without a path. */
export function issuerMetadataUrls(issuer: string): string[] {
  const url = new URL(issuer);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path) {
    return [`${url.origin}/.well-known/oauth-authorization-server`, `${url.origin}/.well-known/openid-configuration`];
  }
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

/** What a sign-in service says about itself. */
export async function readIssuer(issuer: string, fetch: Fetch): Promise<Record<string, unknown> | null> {
  for (const candidate of issuerMetadataUrls(issuer)) {
    const metadata = await getJson(fetch, candidate);
    if (metadata && https(metadata.token_endpoint)) return metadata;
  }
  return null;
}

/** Whether a sign-in service hands out secrets. One that says nothing about it does, by RFC 8414. */
const givesSecrets = (metadata: Record<string, unknown> | null) => {
  const methods = strings(metadata?.token_endpoint_auth_methods_supported);
  return !methods.length || methods.some((m) => m.startsWith('client_secret_'));
};

/** Works out how a protected server signs people in, following the MCP authorization specification. */
export async function discoverSignIn(url: string, challenge: string, fetch: Fetch): Promise<SignIn> {
  const evidence = ['The server refused an anonymous request, so it needs a sign-in.'];
  const hinted = https(challengeParameter(challenge, 'resource_metadata'));
  const candidates = [...new Set([...(hinted ? [hinted] : []), ...resourceMetadataUrls(url)])];

  let resource: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    resource = await getJson(fetch, candidate);
    if (resource && strings(resource.authorization_servers).length) {
      evidence.push(`It publishes its sign-in details at ${new URL(candidate).pathname}.`);
      break;
    }
    resource = null;
  }

  const challengeScopes = challengeParameter(challenge, 'scope').split(/\s+/).filter(Boolean);
  if (!resource) {
    const scheme = challenge.split(/[\s,]/)[0]?.toLowerCase() ?? '';
    if (scheme && scheme !== 'bearer') {
      return blankSignIn('api-key', [...evidence, `It asked for "${scheme}" credentials, not an OAuth token.`]);
    }
    evidence.push("It doesn't publish OAuth sign-in details, so the Studio can't fill them in.");
    return { ...blankSignIn('unknown', evidence), scopes: challengeScopes };
  }

  const issuer = https(strings(resource.authorization_servers)[0]);
  const resourceScopes = strings(resource.scopes_supported);
  const signIn: SignIn = {
    ...blankSignIn('oauth', evidence),
    issuer,
    resource: typeof resource.resource === 'string' ? resource.resource : '',
    scopes: challengeScopes.length ? challengeScopes : resourceScopes,
  };
  if (!issuer) return { ...signIn, kind: 'unknown' };

  const metadata = await readIssuer(issuer, fetch);
  if (metadata) {
    signIn.authorizationEndpoint = https(metadata.authorization_endpoint);
    signIn.tokenEndpoint = https(metadata.token_endpoint);
    signIn.registrationEndpoint = https(metadata.registration_endpoint);
    const methods = strings(metadata.code_challenge_methods_supported);
    signIn.pkce = isEntra(issuer) || methods.includes('S256');
  }

  if (isEntra(issuer)) {
    signIn.kind = 'entra';
    if (isAgent365(url)) signIn.scopes = [`${url}/${AGENT365_PERMISSION}`];
    evidence.push('Microsoft Entra ID is its sign-in service, so people use their work account.');
  } else if (signIn.registrationEndpoint && givesSecrets(metadata)) {
    // Copilot needs both: a place where it can register, and a secret from there. Being looked up at an address of its own,
    // which some services offer instead, isn't something that it can do.
    signIn.kind = 'oauth-dynamic';
    evidence.push(`${hostOf(issuer)} registers new apps automatically, so there is no client ID to set up.`);
  } else if (signIn.registrationEndpoint) {
    evidence.push(
      `${hostOf(issuer)} registers new apps automatically, but gives them no secret, and Copilot needs one. You need a client ID from the supplier.`,
    );
  } else {
    evidence.push(`${hostOf(issuer)} is its sign-in service. You need a client ID from the supplier.`);
  }
  return signIn;
}

/** The one permission that every system registered in Agent 365 asks for. */
const AGENT365_PERMISSION = 'Tools.ListInvoke.All';

/** The sign-in of a server that answered without one. If it publishes one as well, that is filled in and kept ready. */
async function openSignIn(url: string, fetch: Fetch): Promise<SignIn> {
  const answered = 'The server answered without asking for a sign-in.';
  const found = await discoverSignIn(url, '', fetch);
  if (!found.issuer || found.kind === 'unknown') return blankSignIn('none', [answered]);
  const offer = `It also offers a sign-in at ${hostOf(found.issuer)}, and may ask for it when a tool is used.`;
  return { ...found, kind: 'none', offers: found.kind, evidence: [answered, offer] };
}

export interface DiscoverOptions {
  token?: string;
}

/** Connects to an MCP server the way Copilot would and reports what it finds. */
export async function discoverMcp(url: string, fetch: Fetch, options: DiscoverOptions = {}): Promise<McpDiscovery> {
  const client = new McpClient(url, fetch, options.token ? { token: options.token } : {});
  try {
    const server = await client.connect();
    const tools = (await client.listTools()).map((t) => toTool(t));
    const signIn = options.token ? blankSignIn('unknown') : await openSignIn(url, fetch);
    return {
      outcome: 'ready',
      message: tools.length ? `Found ${count(tools.length, 'tool')}.` : 'Connected, but the server lists no tools.',
      server,
      signIn,
      tools,
    };
  } catch (error) {
    if (error instanceof McpHttpError && (error.status === 401 || error.status === 403)) {
      const signIn = await discoverSignIn(url, error.authenticate, fetch);
      const message = options.token
        ? 'The server refused this sign-in. Check that your account has access and the scope is right.'
        : isAgent365(url)
          ? "This system is registered in Agent 365. Microsoft's gateway wants to know who asks before it lists the tools."
          : 'It needs a sign-in before it lists its tools.';
      return { outcome: 'sign-in', message, server: null, signIn, tools: [] };
    }
    if (error instanceof McpHttpError || error instanceof McpRpcError || isProtocolError(error)) {
      const detail = error instanceof Error ? error.message : String(error);
      return { outcome: 'not-mcp', message: detail, server: null, signIn: blankSignIn('unknown'), tools: [] };
    }
    return {
      outcome: 'unreachable',
      message: describeNetworkError(error),
      server: null,
      signIn: blankSignIn('unknown'),
      tools: [],
    };
  }
}

const WAYS_IN = `only a gateway of yours or “${PATH_FACTS.extended.title}” can reach it.`;

const isProtocolError = (error: unknown) =>
  error instanceof Error && /Model Context Protocol|without an answer|more data than/.test(error.message);

/** Turns a network failure into a sentence that says what to do next. */
export function describeNetworkError(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error && parts.length < 4) {
    parts.push(`${(current as { code?: string }).code ?? ''} ${current.name} ${current.message}`);
    current = current.cause;
  }
  const all = parts.join(' ');
  if (/PRIVATE_ADDRESS/.test(all)) {
    return `This name points to a private network address, so ${WAYS_IN}`;
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(all)) {
    return `This name can't be found on the internet. If the system is on your private network, ${WAYS_IN}`;
  }
  if (/CERT|SSL|TLS/i.test(all)) return "The server's certificate isn't trusted, so Copilot would refuse it too.";
  if (/TimeoutError|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|aborted/.test(all)) return "The server didn't answer in time.";
  if (/ECONNREFUSED|ECONNRESET/.test(all)) return 'The server refused the connection.';
  return "The Studio couldn't reach this address.";
}

export const systemFromDiscovery = (system: System, found: McpDiscovery): System => ({
  ...system,
  serverName: found.server?.name.slice(0, 200) ?? system.serverName,
  serverVersion: found.server?.version.slice(0, 100) ?? system.serverVersion,
  protocolVersion: found.server?.protocolVersion.slice(0, 40) ?? system.protocolVersion,
  // Where a system registered in Agent 365 really is, only the people who registered it know.
  reachable: found.outcome === 'unreachable' || isAgent365(system.url) ? system.reachable : 'internet',
});
