import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { z } from 'zod';
import { discoverMcp, readIssuer } from './discovery.ts';
import { NotReadyError } from './gateway.ts';
import type { Fetch } from './mcp.ts';
import type { SignIn } from './model.ts';

/*
 * Many systems list their tools only after a sign-in with the supplier. So a person signs in once, on the supplier's own
 * page, and the Studio reads the list. The supplier sends the person back with a code, which the Studio trades for a key.
 * It uses that key for this one list, and never stores it. This follows the authorization rules of the Model Context
 * Protocol.
 */

/** Where a supplier sends the person back to, and where the Studio introduces itself to suppliers that look it up. */
export const RETURN_PAGE = '/signed-in.html';
export const INTRODUCTION = '/oauth-client.json';

const text = (max: number) => z.string().max(max);

/** What the browser keeps while the person is away, and brings back. */
export const Visit = z.object({
  clientId: text(2000).min(1),
  clientSecret: text(4000).default(''),
  /** Proves that the code comes back to whoever asked for it. */
  verifier: text(200),
  code: text(8000).min(1),
});
export type Visit = z.infer<typeof Visit>;

export interface VisitStart extends Omit<Visit, 'code'> {
  /** The supplier's page. */
  address: string;
  /** Comes back unchanged, so an answer to somebody else's question doesn't count. */
  state: string;
}

type App = Pick<Visit, 'clientId' | 'clientSecret'>;
type Metadata = Record<string, unknown>;

/** Whether people sign in to a system at its supplier. */
export const atSupplier = ({ kind }: Pick<SignIn, 'kind'>) => kind === 'oauth' || kind === 'oauth-dynamic';

/** Whether the supplier registers apps by itself. Copilot can use that only if it also gets a secret. The Studio needs none. */
export const registersApps = ({ kind, registrationEndpoint }: Pick<SignIn, 'kind' | 'registrationEndpoint'>) =>
  kind === 'oauth-dynamic' || (kind === 'oauth' && registrationEndpoint !== '');

/** Whether a person can sign in to a system once, so that the Studio may read its tools. */
export const canVisit = (signIn: Pick<SignIn, 'kind' | 'clientId' | 'registrationEndpoint'>) =>
  registersApps(signIn) || (signIn.kind === 'oauth' && signIn.clientId !== '');

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const challengeOf = (verifier: string) => base64url(sha256(utf8ToBytes(verifier)));

const FORM = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
const JSON_BODY = { 'content-type': 'application/json', accept: 'application/json' };

/** How a program may prove who it is when it asks for a key. */
const methodsOf = ({ token_endpoint_auth_methods_supported: methods }: Metadata) =>
  Array.isArray(methods) ? methods.map(String) : [];

const answerOf = async (response: Response): Promise<Metadata> => {
  const body: unknown = await response.json().catch(() => null);
  return body && typeof body === 'object' ? (body as Metadata) : {};
};
const reasonIn = (answer: Metadata, status: number) =>
  String(answer.error_description ?? answer.error ?? `HTTP ${status}`).slice(0, 200);

/** What the Studio says about itself. A supplier may ask for it at an address, instead of being told. */
export const introduction = (origin: string) => ({
  client_name: 'Copilot Connector Studio',
  redirect_uris: [`${origin}${RETURN_PAGE}`],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
});

async function introduce(signIn: SignIn, metadata: Metadata, origin: string, fetch: Fetch): Promise<App> {
  const methods = methodsOf(metadata);
  const method =
    ['none', 'client_secret_post', 'client_secret_basic'].find((m) => methods.includes(m)) ?? methods[0] ?? 'none';
  let reason = '';
  if (signIn.registrationEndpoint) {
    const body = JSON.stringify({ ...introduction(origin), token_endpoint_auth_method: method });
    const response = await fetch(signIn.registrationEndpoint, {
      method: 'POST',
      headers: JSON_BODY,
      body,
      signal: AbortSignal.timeout(15_000),
    });
    const made = await answerOf(response);
    if (response.ok && typeof made.client_id === 'string') {
      const open = (made.token_endpoint_auth_method ?? method) === 'none';
      return { clientId: made.client_id, clientSecret: open ? '' : String(made.client_secret ?? '') };
    }
    reason = ` It said: ${reasonIn(made, response.status)}`;
  }
  // Suppliers that look a program up need an address that they can reach.
  if (metadata.client_id_metadata_document_supported === true && origin.startsWith('https:')) {
    return { clientId: `${origin}${INTRODUCTION}`, clientSecret: '' };
  }
  throw new NotReadyError(
    `This supplier lets only programs that it knows sign people in, and the Studio isn't one of them.${reason}`,
  );
}

const signInOf = async (url: string, fetch: Fetch) => {
  const { signIn } = await discoverMcp(url, fetch);
  const metadata = signIn.issuer ? await readIssuer(signIn.issuer, fetch) : null;
  if (!metadata || !signIn.authorizationEndpoint || !signIn.tokenEndpoint) {
    throw new NotReadyError("This system doesn't say where people sign in.");
  }
  return { signIn, metadata };
};

/** Prepares a sign-in. A supplier that wants an app of the customer's own needs its ID, and most of the time its secret. */
export async function startVisit(url: string, origin: string, fetch: Fetch, own?: App): Promise<VisitStart> {
  const { signIn, metadata } = await signInOf(url, fetch);
  const app = own?.clientId ? own : await introduce(signIn, metadata, origin, fetch);
  const [verifier, state] = [random(), random()];
  const address = new URL(signIn.authorizationEndpoint);
  const asked = {
    response_type: 'code',
    client_id: app.clientId,
    redirect_uri: `${origin}${RETURN_PAGE}`,
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: 'S256',
    resource: signIn.resource || url,
    ...(signIn.scopes.length ? { scope: signIn.scopes.join(' ') } : {}),
  };
  for (const [name, value] of Object.entries(asked)) address.searchParams.set(name, value);
  return { ...app, verifier, state, address: address.href };
}

/** Trades the code for a key. The addresses are looked up again, so nobody can name another one in between. */
export async function finishVisit(url: string, origin: string, visit: Visit, fetch: Fetch): Promise<string> {
  const { signIn, metadata } = await signInOf(url, fetch);
  const { clientId, clientSecret, verifier, code } = visit;
  const methods = methodsOf(metadata);
  const inHeader = clientSecret !== '' && methods.length > 0 && !methods.includes('client_secret_post');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: `${origin}${RETURN_PAGE}`,
    client_id: clientId,
    code_verifier: verifier,
    resource: signIn.resource || url,
    ...(clientSecret && !inHeader ? { client_secret: clientSecret } : {}),
  });
  const pair = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
  const response = await fetch(signIn.tokenEndpoint, {
    method: 'POST',
    headers: { ...FORM, ...(inHeader ? { authorization: `Basic ${btoa(pair)}` } : {}) },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await answerOf(response);
  if (typeof answer.access_token !== 'string') {
    throw new NotReadyError(`The supplier didn't accept this sign-in: ${reasonIn(answer, response.status)}`);
  }
  return answer.access_token;
}
