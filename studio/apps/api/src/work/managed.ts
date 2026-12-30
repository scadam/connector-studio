import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SignIn } from '@studio/core';
import { Fixable, messageOf, type Microsoft } from '@studio/microsoft';
import { newSecret, type Outcome, secretEnds } from './plugin.ts';
import { removeHalf } from './power.ts';
import type { Steps } from './steps.ts';
import type { RunWiqd } from './wiqd.ts';

export interface ManagedConnector {
  displayName: string;
  description: string;
  serverUrl: string;
  /** The approved operations of a REST API, in the form that Power Platform wants. Then there is no server. */
  apiDefinition?: object;
  signIn: SignIn & { headerName: string };
  copilotClientId: string;
  /** Cowork's environment, where setup knows it. */
  environmentId: string;
}

/** WIQD takes 40 characters. A longer name ends after a whole word, or after a whole part of what is in brackets. */
export function shortName(name: string, room = 40): string {
  if (name.length <= room) return name;
  const cut = name.slice(0, room).replace(/[\s,(]+\S*$/, '');
  if (!cut.includes('(') || cut.includes(')')) return cut;
  const comma = cut.lastIndexOf(',');
  const whole = comma < 0 || /^[,)]/.test(name.slice(cut.length)) ? cut : cut.slice(0, comma);
  return `${whole.slice(0, room - 1)})`;
}

/**
 * Microsoft keeps a name for good, so one of a connection that somebody removed can't be used again. While the old
 * connection is there, it says so. After it was deleted, it makes the new one and then fails with an error 500, so
 * `onHalf` clears that one away.
 */
export async function underFreeName<T>(
  full: string,
  create: (name: string) => Promise<T>,
  onHalf: (name: string) => Promise<void> = async () => undefined,
): Promise<T> {
  // Only administrators see this name. People see the connection's name inside the plugin.
  const name = shortName(full);
  try {
    return await create(name);
  } catch (error) {
    const half = /Connector API HTTP 5\d\d/.test(messageOf(error));
    if (!half && !messageOf(error).includes('ApiDisplayNameIsInUse')) throw error;
    const made = await create(`${name.slice(0, 34).trimEnd()} ${randomBytes(2).toString('hex')}`);
    if (half) await onHalf(name).catch(() => undefined);
    return made;
  }
}

/**
 * Creates a connection that Microsoft runs, and tells the tenant's Copilot app where people will return to. WIQD creates
 * it in Cowork's own environment. Once that is joined to a network, a system without a public address works too.
 */
export async function createManaged(
  microsoft: Microsoft,
  wiqd: RunWiqd,
  folder: string,
  c: ManagedConnector,
  steps: Steps,
): Promise<Outcome> {
  // It can hold a client secret. The whole folder goes when the work is done.
  const file = join(folder, 'connector.json');
  const add = ['connector', 'add', '--input-file', file];
  const save = await steps.run('prepare', 'wiqd connector add --dry-run', async () => {
    const { until, ...authentication } = await managedSignIn(microsoft, c);
    const { description, serverUrl, apiDefinition } = c;
    const what = apiDefinition ? { apiDefinition } : { serverUrl };
    const write = (displayName: string) =>
      writeFileSync(file, JSON.stringify({ displayName, description, ...what, authentication }), { mode: 0o600 });
    write(shortName(c.displayName));
    await wiqd(['config', 'flags', 'set', 'connector-add', 'true']);
    await wiqd([...add, '--dry-run']);
    return { write, until };
  });
  const began = Date.now();
  const made = await steps.run('create', 'wiqd connector add', () =>
    underFreeName(
      c.displayName,
      (displayName) => {
        save.write(displayName);
        return wiqd<{ connectorId?: string; redirectUris?: string[] }>(add);
      },
      (displayName) => removeHalf(microsoft, c.environmentId, displayName, began),
    ),
  );
  if (!made.connectorId) throw new Fixable("WIQD didn't return a connection ID.");
  const { redirectUris = [] } = made;
  await steps.run('return', redirectUris.length ? 'Microsoft Entra' : 'Not needed', async () => {
    if (!redirectUris.length || c.signIn.kind !== 'entra') return;
    const at = `/v1.0/applications(appId='${c.copilotClientId}')`;
    const { web } = await microsoft.graph<{ web: { redirectUris: string[] } }>('GET', `${at}?$select=web`);
    await microsoft.graph('PATCH', at, { web: { redirectUris: [...new Set([...web.redirectUris, ...redirectUris])] } });
  });
  return { connectorId: made.connectorId, detail: redirectUris.join(' '), until: save.until };
}

/** How people sign in to it, in WIQD's own form, and when that ends. Empty when it doesn't. */
async function managedSignIn(
  microsoft: Microsoft,
  { signIn, copilotClientId }: ManagedConnector,
): Promise<{ until: string } & Record<string, string>> {
  switch (signIn.kind) {
    case 'none':
      return { type: 'NoAuth', until: '' };
    case 'oauth-dynamic':
      return { type: 'DCR', until: '' };
    case 'api-key':
      return {
        type: 'APIKey',
        apiKeyName: signIn.headerName || 'Authorization',
        apiKeyLocation: 'header',
        until: '',
      };
    case 'entra': {
      const secret = await newSecret(microsoft, copilotClientId);
      if (!secret) throw new Fixable("This tenant doesn't allow client secrets, which Microsoft needs here.");
      return {
        type: 'EntraOAuth',
        clientAppId: copilotClientId,
        clientAppSecret: secret,
        scope: signIn.scopes.join(' '),
        ...(signIn.resource ? { resourceUri: signIn.resource } : {}),
        until: secretEnds(),
      };
    }
    default:
      throw new Fixable(
        "Microsoft needs this supplier's client secret, and the Studio never stores one.",
        'Create the connection in the Microsoft 365 admin center.',
      );
  }
}
