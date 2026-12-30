import { z } from 'zod';
import { readyUrl } from './agent365.ts';
import { type Account, ACCOUNTS, type Piece } from './model.ts';
import { closeTo, squash } from './words.ts';

/*
 * Every connector of Power Platform that Microsoft lists in public, with what Copilot can do with it and how people sign
 * in. The entries are in `data/connectors.json`. They were read from a tenant on the day that the file names.
 */

/** What Copilot can do with a connector, from the least work to the most. */
export const USES = ['plugin', 'server', 'compose', 'none'] as const;
export type Use = (typeof USES)[number];

export const USE_TEXT: Record<Use, { label: string; short: string; detail: string }> = {
  plugin: {
    label: 'Ready-made plugin',
    short: 'Plugin',
    detail: 'It is in the plugin catalog of Copilot. People add it themselves, unless an administrator blocks it.',
  },
  server: {
    label: 'Ready-made server',
    short: 'Server',
    detail: 'Microsoft runs an MCP server for it, but there is no plugin yet. Put it into a plugin of your own.',
  },
  compose: {
    label: 'Build a server with it',
    short: 'Build',
    detail: 'Choose a few of its actions, and Agent 365 makes an MCP server out of them. You write no code.',
  },
  none: {
    label: 'Not for Copilot yet',
    short: 'Not yet',
    detail: 'Microsoft offers it for Power Automate and Power Apps, but for no part of Copilot so far.',
  },
};

/** How people sign in to a connector, and what the system behind it then knows. */
export const ACCOUNT_TEXT: Record<Account, { label: string; does: string; sees: string; whom: string }> = {
  work: {
    label: 'Work account',
    whom: 'The person',
    does: 'Each person signs in once with their work account.',
    sees: 'The system sees the person, and their own permissions apply.',
  },
  own: {
    label: 'Own account there',
    whom: 'The person',
    does: "Each person signs in once with their account at the system's maker.",
    sees: 'The system sees the person, and their own permissions apply.',
  },
  key: {
    label: 'Key or password',
    whom: 'Whoever it belongs to',
    does: 'Each person enters a key or a password once.',
    sees: 'The system sees whoever that belongs to. With a shared key, nobody can tell people apart.',
  },
  app: {
    label: 'App or certificate',
    whom: 'The app, not the person',
    does: 'An administrator hands out the details of an app, and people enter them.',
    sees: 'The system sees the app, and never the person.',
  },
  none: {
    label: 'No sign-in',
    whom: 'Nobody. It answers anyone',
    does: 'It works right away.',
    sees: 'The system answers anyone, so it is not told who asks.',
  },
};

export const ConnectorEntry = z.object({
  /** What Power Platform calls it, without "shared_". */
  id: z.string().regex(/^[a-z0-9_-]+$/i),
  name: z.string().min(1).max(80),
  /** Who made it, where that isn't its name. */
  by: z.string().max(60).optional(),
  how: z.enum(USES),
  /** Where the plugin's calls go: to a server of Microsoft or of the maker, or to the connector itself. */
  at: z.enum(['microsoft', 'maker', 'connector']).optional(),
  /** Microsoft's own server for it, and the permission for that, where the server's name doesn't say it. */
  server: z.string().optional(),
  scope: z.string().optional(),
  /** Number of tools that it has there. */
  tools: z.number().int().optional(),
  accounts: z.array(z.enum(ACCOUNTS)).min(1),
  /** Whether it reaches into a private network through a data gateway, and whether it has to. */
  gateway: z.enum(['needed', 'possible']).optional(),
  premium: z.boolean().optional(),
  /** Set where it can also go into a server that somebody builds. */
  compose: z.boolean().optional(),
  /** Set for one that is in the plugin catalog only, and not in the reference of all connectors. */
  unlisted: z.boolean().optional(),
});
export type ConnectorEntry = z.infer<typeof ConnectorEntry>;

export const canUse = ({ how }: Pick<ConnectorEntry, 'how'>) => how !== 'none';
export const canBuildWith = ({ how, compose }: Pick<ConnectorEntry, 'how' | 'compose'>) =>
  how === 'compose' || compose === true;

/** Microsoft's page about a connector. */
export const connectorDocs = ({ id, unlisted }: Pick<ConnectorEntry, 'id' | 'unlisted'>): string =>
  unlisted
    ? 'https://www.microsoft.com/en-us/copilot/features/plugins/catalog'
    : `https://learn.microsoft.com/en-us/connectors/${id}/`;

/** The connector as a piece of a server. */
export const pieceFrom = ({ id, name, accounts }: Pick<ConnectorEntry, 'id' | 'name' | 'accounts'>): Piece => ({
  id:
    id
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+|-+$/g, '')
      .slice(0, 30) || 'connector',
  kind: 'connector',
  name,
  ref: `shared_${id}`,
  accounts,
});

/** Where Microsoft's own server for it is. Empty when there is none. */
export const serverOf = ({ server }: Pick<ConnectorEntry, 'server'>): string => (server ? readyUrl(server) : '');

export interface ConnectorFilter {
  text?: string;
  how?: Use | 'all';
  account?: Account | 'all';
}

/** Connectors that match. Names that start with the words come first, then the ones that are the least work. */
export function findConnectors(entries: readonly ConnectorEntry[], filter: ConnectorFilter): ConnectorEntry[] {
  const { how = 'all', account = 'all' } = filter;
  const words = (filter.text ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (e: ConnectorEntry) => {
    const all = `${e.name} ${e.by ?? ''}`.toLowerCase();
    return words.every((w) => all.includes(w) || squash(e.name).includes(squash(w)));
  };
  const rank = (e: ConnectorEntry) => {
    if (!words.length) return USES.indexOf(e.how);
    const at = squash(e.name).indexOf(squash(words[0]!));
    // Independent publishers often have a second one with the same name.
    return (at === 0 ? 0 : at > 0 ? 20 : 40) + (/independent publisher/i.test(e.name) ? 10 : 0) + USES.indexOf(e.how);
  };
  return entries
    .filter(
      (e) => (how === 'all' || e.how === how) && (account === 'all' || e.accounts.includes(account)) && matches(e),
    )
    .map((e) => ({ e, rank: rank(e) }))
    .sort((a, b) => a.rank - b.rank || a.e.name.localeCompare(b.e.name, 'en', { sensitivity: 'base' }))
    .map(({ e }) => e);
}

/** Connectors that somebody probably meant with a name that none has. */
export const guessConnectors = (entries: readonly ConnectorEntry[], text: string): ConnectorEntry[] =>
  closeTo(entries, (e) => e.name, text);

/** How many connectors Copilot can use, and in which way. */
export const countUses = (entries: readonly ConnectorEntry[]): Record<Use, number> =>
  Object.fromEntries(USES.map((u) => [u, entries.filter((e) => e.how === u).length])) as Record<Use, number>;
