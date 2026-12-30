import { createHash } from 'node:crypto';
import { ManagedIdentityCredential } from '@azure/identity';
import type { Person } from '@studio/core';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Config } from './config.ts';
import { forbidden, Problem } from './problem.ts';

export const ROLES = ['Studio.Viewer', 'Studio.Builder', 'Studio.Approver', 'Studio.Admin'] as const;
export type Role = (typeof ROLES)[number];
export type Right = 'view' | 'build' | 'approve' | 'admin';

const RIGHTS: Record<Role, Right[]> = {
  'Studio.Viewer': ['view'],
  'Studio.Builder': ['view', 'build'],
  'Studio.Approver': ['view', 'approve'],
  'Studio.Admin': ['view', 'build', 'approve', 'admin'],
};

export interface User extends Person {
  rights: Right[];
  /** The caller's own token, exchanged when the Studio acts for them. */
  token: string;
  /** The address at which this person reached the Studio. */
  origin: string;
}

export interface Auth {
  verify(authorization: string | undefined): Promise<User>;
  /** A token for another service that names the same person. */
  tokenFor(user: User, scope: string): Promise<string>;
}

export function rightsOf(roles: unknown): Right[] {
  const granted = Array.isArray(roles) ? roles.filter((r): r is Role => ROLES.includes(r as Role)) : [];
  return [...new Set(granted.flatMap((r) => RIGHTS[r]))];
}

const signInAgain = (message: string, claims = '') => new Problem(401, 'sign_in', message, claims ? { claims } : {});

export function createEntraAuth(
  config: Config,
  options: { keys?: JWTVerifyGetKey; assertion?: () => Promise<string>; fetch?: typeof fetch } = {},
): Auth {
  const authority = `https://login.microsoftonline.com/${config.tenantId}`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${authority}/discovery/v2.0/keys`));
  const request = options.fetch ?? fetch;
  const identity = options.assertion ? null : new ManagedIdentityCredential({ clientId: config.identityClientId });
  // The managed identity vouches for the app, so there is no client secret to store or rotate.
  const assertion =
    options.assertion ?? (async () => (await identity!.getToken('api://AzureADTokenExchange/.default')).token);
  const cache = new Map<string, { token: string; until: number }>();

  return {
    async verify(authorization) {
      const token = /^Bearer (.+)$/i.exec(authorization ?? '')?.[1];
      if (!token) throw signInAgain('Sign in to continue.');
      let claims: Record<string, unknown>;
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer: `${authority}/v2.0`,
          audience: config.clientId,
          algorithms: ['RS256'],
          requiredClaims: ['oid', 'exp', 'scp'],
        });
        claims = payload;
      } catch {
        throw signInAgain('Your session has ended. Sign in again.');
      }
      if (!String(claims.scp).split(' ').includes('access_as_user'))
        throw forbidden("This token isn't for the Studio.");
      const rights = rightsOf(claims.roles);
      if (!rights.length) throw forbidden("You don't have access to the Studio yet. Ask an administrator to add you.");
      return {
        id: String(claims.oid),
        name: String(claims.name ?? claims.preferred_username ?? 'Unknown'),
        upn: String(claims.preferred_username ?? ''),
        rights,
        token,
        origin: '',
      };
    },

    async tokenFor(user, scope) {
      const key = `${user.id}|${scope}|${createHash('sha256').update(user.token).digest('base64url')}`;
      const hit = cache.get(key);
      if (hit && hit.until > Date.now()) return hit.token;
      const response = await request(`${authority}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          requested_token_use: 'on_behalf_of',
          client_id: config.clientId,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: await assertion(),
          assertion: user.token,
          scope,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await response.json().catch(() => ({}))) as {
        access_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
        claims?: string;
      };
      if (!response.ok || !body.access_token) {
        if (body.claims || body.error === 'interaction_required') {
          throw signInAgain('Your organization asks you to sign in again for this.', body.claims);
        }
        const reason = body.error_description?.split(/\r?\n/)[0] ?? body.error ?? `HTTP ${response.status}`;
        throw new Problem(
          502,
          'token_exchange',
          `Microsoft Entra didn't allow the Studio to act for you here. ${reason}`,
        );
      }
      if (cache.size > 2000) cache.clear();
      cache.set(key, { token: body.access_token, until: Date.now() + ((body.expires_in ?? 600) - 300) * 1000 });
      return body.access_token;
    },
  };
}
