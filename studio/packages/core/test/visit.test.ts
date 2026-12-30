import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { canVisit, discoverMcp, finishVisit, startVisit } from '../src/index.ts';
import { fakeFetch, json, mcpServer } from './fixtures.ts';

const SYSTEM = 'https://notes.example.com/mcp';
const HOME = 'https://studio.example.com';
const BACK = `${HOME}/signed-in.html`;

type Answer = (init: RequestInit) => Response;

/** A supplier that lists its tools only after a sign-in, like most of them. */
function supplier(says: Record<string, unknown> = {}, routes: Record<string, Answer> = {}) {
  const server = mcpServer([{ name: 'search_notes', annotations: { readOnlyHint: true } }]);
  return fakeFetch({
    [SYSTEM]: (init) =>
      new Headers(init.headers).get('authorization') === 'Bearer key-1'
        ? server(init)
        : new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer' } }),
    'https://notes.example.com/.well-known/oauth-protected-resource/mcp': () =>
      json({ resource: SYSTEM, authorization_servers: ['https://id.example.com'], scopes_supported: ['read'] }),
    'https://id.example.com/.well-known/oauth-authorization-server': () =>
      json({
        authorization_endpoint: 'https://id.example.com/authorize?theme=dark',
        token_endpoint: 'https://id.example.com/token',
        registration_endpoint: 'https://id.example.com/register',
        code_challenge_methods_supported: ['S256'],
        ...says,
      }),
    'https://id.example.com/register': () => json({ client_id: 'c-1', client_secret: 's-1' }, { status: 201 }),
    'https://id.example.com/token': () => json({ access_token: 'key-1' }),
    ...routes,
  });
}
const sentTo = (calls: { url: string; init: RequestInit }[], path: string) =>
  calls.find((c) => c.url === `https://id.example.com/${path}`)!.init;

describe('a one-time sign-in with a supplier', () => {
  it('introduces the Studio, sends the person to the supplier, and reads the tools with what comes back', async () => {
    const { fetch, calls } = supplier();
    const { address, state, ...visit } = await startVisit(SYSTEM, HOME, fetch);
    expect(JSON.parse(String(sentTo(calls, 'register').body))).toMatchObject({
      redirect_uris: [BACK],
      token_endpoint_auth_method: 'none',
    });

    const page = new URL(address);
    expect(page.origin + page.pathname).toBe('https://id.example.com/authorize');
    const challenge = Buffer.from(sha256(utf8ToBytes(visit.verifier))).toString('base64url');
    expect(Object.fromEntries(page.searchParams)).toEqual({
      theme: 'dark',
      response_type: 'code',
      client_id: 'c-1',
      redirect_uri: BACK,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: SYSTEM,
      scope: 'read',
    });
    expect([state.length, visit.verifier.length]).toEqual([43, 43]);

    const key = await finishVisit(SYSTEM, HOME, { ...visit, code: 'code-1' }, fetch);
    expect(Object.fromEntries(new URLSearchParams(String(sentTo(calls, 'token').body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: BACK,
      client_id: 'c-1',
      code_verifier: visit.verifier,
      resource: SYSTEM,
    });
    expect((await discoverMcp(SYSTEM, fetch, { token: key })).tools.map((t) => t.name)).toEqual(['search_notes']);
  });

  it.each([
    [['client_secret_basic', 'client_secret_post'], 's-1', null],
    [['client_secret_basic'], null, `Basic ${btoa('c-1:s-1')}`],
  ])('proves itself with its secret where the supplier wants one: %j', async (methods, inBody, inHeader) => {
    const { fetch, calls } = supplier({ token_endpoint_auth_methods_supported: methods });
    const visit = await startVisit(SYSTEM, HOME, fetch);
    await finishVisit(SYSTEM, HOME, { ...visit, code: 'x' }, fetch);
    const { body, headers } = sentTo(calls, 'token');
    expect(new URLSearchParams(String(body)).get('client_secret')).toBe(inBody);
    expect(new Headers(headers).get('authorization')).toBe(inHeader);
  });

  it('gives its own address to a supplier that looks programs up, but only where one can reach it', async () => {
    const says = { registration_endpoint: undefined, client_id_metadata_document_supported: true };
    const { address } = await startVisit(SYSTEM, HOME, supplier(says).fetch);
    expect(new URL(address).searchParams.get('client_id')).toBe(`${HOME}/oauth-client.json`);
    await expect(startVisit(SYSTEM, 'http://localhost:4175', supplier(says).fetch)).rejects.toThrow(/that it knows/);
  });

  it("uses the customer's own app where a supplier registers nobody", async () => {
    const { fetch, calls } = supplier({ registration_endpoint: undefined });
    await expect(startVisit(SYSTEM, HOME, fetch)).rejects.toThrow(/that it knows/);
    const visit = await startVisit(SYSTEM, HOME, fetch, { clientId: 'mine', clientSecret: 'hidden' });
    expect(new URL(visit.address).searchParams.get('client_id')).toBe('mine');
    expect(visit.address).not.toContain('hidden');
    await finishVisit(SYSTEM, HOME, { ...visit, code: 'x' }, fetch);
    expect(String(sentTo(calls, 'token').body)).toContain('client_secret=hidden');
  });

  it('repeats why a supplier says no', async () => {
    const no = (text: string) => () => json({ error: 'invalid', error_description: text }, { status: 400 });
    const closed = supplier({}, { 'https://id.example.com/register': no('Ask us for access.') });
    await expect(startVisit(SYSTEM, HOME, closed.fetch)).rejects.toThrow(/Ask us for access/);
    const late = supplier({}, { 'https://id.example.com/token': no('The code has expired.') });
    const visit = { clientId: 'c', clientSecret: '', verifier: 'v', code: 'x' };
    await expect(finishVisit(SYSTEM, HOME, visit, late.fetch)).rejects.toThrow(/has expired/);
  });

  it('is offered only where it can work', () => {
    const at = 'https://id.example.com/register';
    const can = (kind: 'oauth' | 'oauth-dynamic' | 'entra' | 'none', clientId = '', registrationEndpoint = '') =>
      canVisit({ kind, clientId, registrationEndpoint });
    expect([can('oauth-dynamic', '', at), can('oauth', 'mine'), can('oauth', '', at)]).toEqual([true, true, true]);
    expect([can('oauth'), can('entra'), can('none')]).toEqual([false, false, false]);
  });
});
