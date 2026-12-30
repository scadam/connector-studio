import { type Account, ACCOUNTS, type ConnectionInput, isManaged, isOwnGateway, methodOf } from './model.ts';

/** Who the business system sees when a tool runs. */
export interface Identity {
  who: 'person' | 'shared' | 'nobody';
  label: string;
  detail: string;
}

const NOBODY: Identity = {
  who: 'nobody',
  label: 'No identity',
  detail: 'The system answers anyone, so it is not told who asked.',
};

/** Every kind of account that a server's connectors may use, from the best to the least. */
export const accountsOf = (builtFrom: ConnectionInput['system']['builtFrom']): Account[] => {
  const all = new Set(builtFrom.flatMap((p) => p.accounts));
  return ACCOUNTS.filter((a) => all.has(a));
};

type Subject = Pick<ConnectionInput, 'path' | 'signIn'> & Partial<Pick<ConnectionInput, 'system'>>;

export function identityOf({ path, signIn, system }: Subject): Identity {
  const accounts = accountsOf(system?.builtFrom ?? []);
  // Everybody signs in to such a server as themselves. What the systems behind it see depends on each connector.
  if (system && accounts.length && isManaged(path) && methodOf({ system }) !== 'connected') {
    if (accounts.every((a) => a === 'none')) return NOBODY;
    if (accounts.every((a) => a === 'key' || a === 'app' || a === 'none')) {
      return {
        who: 'shared',
        label: 'Whoever the key belongs to',
        detail: 'Each person enters a key once. The system sees the account behind that key.',
      };
    }
    return {
      who: 'person',
      label: 'The person who asked',
      detail:
        accounts.includes('key') || accounts.includes('app')
          ? 'Each person connects once. With an account of their own, the system sees them. With a key, it sees who that belongs to.'
          : 'Each person connects once, with their own account. Then their own permissions apply.',
    };
  }
  if (signIn.kind === 'none') return NOBODY;
  if (isOwnGateway(path) && signIn.kind !== 'entra') {
    return {
      who: 'shared',
      label: 'One shared account',
      detail: 'The gateway signs in for everyone. Its own log records who asked; the system only sees the gateway.',
    };
  }
  return {
    who: 'person',
    label: 'The person who asked',
    detail: "The system sees that person and applies that person's own permissions.",
  };
}
