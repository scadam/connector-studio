import { z } from 'zod';
import { PRICES_SPEC } from './examples.ts';
import type { SignInWayId } from './guide.ts';
import type { SignIn } from './model.ts';
import { closeTo, squash } from './words.ts';

/*
 * A list of systems that companies use, with what somebody needs before Copilot can use each one. The entries are in
 * `data/`. `npm run catalog` tests every address again.
 */

/** What stands between a customer and a working connection, from the least to the most. */
export const NEEDS = ['nothing', 'account', 'admin', 'key', 'closed', 'later', 'absent'] as const;
export type Need = (typeof NEEDS)[number];

export const NEED_TEXT: Record<Need, { label: string; detail: string }> = {
  nothing: { label: 'No sign-in', detail: 'It works without an account. Try it right away.' },
  account: { label: 'User account', detail: 'Each person signs in with their own account.' },
  admin: { label: 'Admin sets it up', detail: 'After that, each person signs in.' },
  key: { label: 'Shared key', detail: 'One key or password, which everyone shares.' },
  closed: { label: 'Approved apps only', detail: 'The supplier has to approve an app before it may connect.' },
  later: { label: 'Not yet possible', detail: 'We found no way for an Azure gateway to sign in to it today.' },
  absent: { label: 'No server found', detail: 'There is no address that we could confirm.' },
};

const Https = z.url({ protocol: /^https$/ });
/** An address, with the parts that differ for each customer in curly brackets. A port can be one of them. */
const Address = z.string().refine((v) => Https.safeParse(v.replace(/\{[^{}]+\}/g, '1')).success, 'Not an address');
const Blank = z.literal('');

const Shared = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(50),
  vendor: z.string().min(1).max(60),
  area: z.string().min(1),
  /** Who mostly buys it: large companies, small ones, or both. */
  size: z.enum(['any', 'large', 'small']),
  /** What Copilot could do with it, starting with a verb. */
  does: z.string().max(90),
  needs: z.enum(NEEDS),
  account: z.string().max(90),
  note: z.string().max(140),
  trial: z.string(),
  docs: z.union([Blank, Https]),
  /** What only the customer knows, such as a part of the address, with a hint where to find it. */
  asks: z.record(z.string(), z.string().max(130)).optional(),
  /** The demo system that stands in for it. */
  demo: z.string().optional(),
});

/** How people sign in to a server, as its own answers say. Empty when they say nothing about it. */
const SERVER_WAYS = ['', 'entra', 'oauth-dynamic', 'oauth-no-secret', 'oauth'] as const;
export type ServerWay = (typeof SERVER_WAYS)[number];

export function wayOf(signIn: Pick<SignIn, 'kind' | 'offers' | 'registrationEndpoint'>): ServerWay {
  const { kind, offers, registrationEndpoint } = signIn;
  const real = kind === 'none' ? offers : kind;
  if (real === 'entra' || real === 'oauth-dynamic') return real;
  return real === 'oauth' ? (registrationEndpoint ? 'oauth-no-secret' : 'oauth') : '';
}

/** The same in words, and the part of the Guide that explains it. */
export const WAY_TEXT: Record<Exclude<ServerWay, ''>, { say: string; way: SignInWayId }> = {
  entra: { say: 'Microsoft Entra ID.', way: 'entra' },
  'oauth-dynamic': { say: 'OAuth, with dynamic client registration.', way: 'oauth-dynamic' },
  'oauth-no-secret': {
    say: 'OAuth. Its dynamic client registration gives no secret, which Copilot needs.',
    way: 'oauth',
  },
  oauth: { say: 'OAuth, without dynamic client registration.', way: 'oauth' },
};

/** An MCP server that its supplier runs on the internet. */
export const McpEntry = Shared.extend({
  url: z.union([Blank, Address]),
  changes: z.boolean(),
  status: z.enum(['', 'preview', 'released']),
  /** What the server did when it was tested without a sign-in. */
  seen: z.enum(['open', 'sign-in', 'pattern', 'other', 'absent', 'unconfirmed']),
  /** What it said about its sign-in then. Missing where nobody could ask. */
  way: z.enum(SERVER_WAYS).optional(),
  /** Number of tools that it lists without a sign-in. */
  tools: z.number().int().optional(),
});
export type McpEntry = z.infer<typeof McpEntry>;

/** A REST API. The Studio has a short description of each one that can be connected, with what people need most. */
export const ApiEntry = Shared.extend({
  url: Address,
  style: z.string(),
  signIn: z.string().max(90),
  /** How many tools the Studio's description has, and how many of them change something. */
  tools: z.number().int().optional(),
  changing: z.number().int().optional(),
  /** What the API did when the first of these tools was tried without a sign-in. */
  seen: z.enum(['open', 'sign-in', 'pattern']).optional(),
  /** The supplier's own description, if it isn't too large for the Studio. It covers everything. */
  spec: z.union([Blank, Https]),
  /** Whether the supplier also runs an MCP server that is in the other list. */
  server: z.boolean(),
});
export type ApiEntry = z.infer<typeof ApiEntry>;

export type SystemEntry = McpEntry | ApiEntry;
export const isApi = (e: SystemEntry): e is ApiEntry => 'style' in e;

export interface SystemList<E> {
  /** The day on which every address was tested. */
  tested: string;
  entries: E[];
}

/** Where the Studio keeps its description of a REST API. */
export const ownSpec = ({ id }: Pick<ApiEntry, 'id'>): string =>
  id === 'azure-retail-prices' ? PRICES_SPEC : `/apis/${id.startsWith('sap-s4hana') ? 'sap-s4hana' : id}.yaml`;

/** What an entry needs, in words. A gateway signs in to an API for everyone, except with Microsoft Entra. */
export const needText = (e: SystemEntry): { label: string; detail: string } =>
  isApi(e) && e.needs === 'admin' && !/entra/i.test(e.signIn)
    ? { ...NEED_TEXT.admin, detail: 'After that, your gateway signs in for everyone.' }
    : !isApi(e) && e.needs === 'later'
      ? {
          ...NEED_TEXT.later,
          detail: "Apps register themselves here, but get no secret. Copilot needs one, so it can't sign in yet.",
        }
      : NEED_TEXT[e.needs];

/** Whether somebody can connect it at all. */
export const canConnect = ({ needs }: Pick<SystemEntry, 'needs'>) => !['closed', 'later', 'absent'].includes(needs);

// ---- Addresses with blanks ------------------------------------------------------------------------------------------

const BLANKS = /\{([^{}]+)\}/g;

/** The parts of an address that a customer has to fill in. */
export const blanksIn = (url: string): string[] => [...new Set([...url.matchAll(BLANKS)].map((m) => m[1]!))];

/** A blank's name in words: `workspace-hostname` becomes "Workspace address". */
export function blankName(blank: string): string {
  const words = blank
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .toLowerCase()
    .replace(/\bsid$/, 'SID')
    .replace(/(?<=\w)\s*id$/, ' ID')
    .replace(/\s+/g, ' ')
    .replace(/\b(hostname|host|dns)\b/, 'address')
    .replace(/\bapi\b/, 'API')
    .replace(/\bokta\b/, 'Okta');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Puts the customer's own values into the blanks. People often paste a whole address, so only what comes before the next
 * fixed part counts: "contoso" of "https://contoso.atlassian.net/jira" for "https://{site}.atlassian.net".
 */
export const fillIn = (text: string, values: Record<string, string>): string =>
  text.replace(BLANKS, (blank, name: string, at: number) => {
    const next = /^(\/|[^{}/]+)?/.exec(text.slice(at + blank.length))![0];
    const value = (values[name] ?? '').trim().replace(/^https?:\/\//i, '');
    return (next ? value.split(next)[0]! : value.replace(/\/+$/, '')).trim() || blank;
  });

/** The same for every text in a value, however deep it is. */
export function fillInAll<T>(value: T, values: Record<string, string>): T {
  if (typeof value === 'string') return fillIn(value, values) as T;
  if (!value || typeof value !== 'object') return value;
  const filled = Object.entries(value).map(([key, v]) => [key, fillInAll(v, values)] as const);
  return (Array.isArray(value) ? filled.map(([, v]) => v) : Object.fromEntries(filled)) as T;
}

// ---- Finding --------------------------------------------------------------------------------------------------------

export interface CatalogFilter {
  text?: string;
  needs?: Need | 'all';
  area?: string;
}

/** Whether an entry is the system that somebody named, however they spell it. */
export const isNamed = (e: SystemEntry, text: string) => squash(`${e.name} ${e.vendor}`).includes(squash(text));

/** Entries that match, the easiest to connect first. A search puts names that start with the words on top. */
export function findEntries<E extends SystemEntry>(entries: readonly E[], filter: CatalogFilter): E[] {
  const { needs = 'all', area = '' } = filter;
  const words = (filter.text ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (e: E) => {
    if (!words.length) return NEEDS.indexOf(e.needs);
    const at = squash(e.name).indexOf(squash(words[0]!));
    return at === 0 ? 0 : at > 0 ? 1 : 2;
  };
  const matches = (e: E) => {
    const all = `${e.name} ${e.vendor} ${e.area} ${e.does}`.toLowerCase();
    return words.every((w) => all.includes(w) || squash(e.name).includes(squash(w)));
  };
  return entries
    .filter((e) => (needs === 'all' || e.needs === needs) && (!area || e.area === area) && matches(e))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/** Systems that somebody probably meant with a name that none has. */
export const guessEntries = <E extends SystemEntry>(entries: readonly E[], text: string): E[] =>
  closeTo(entries, (e) => e.name, text);

/** The demo system for each kind of work, for systems that have none of their own. */
const STANDS_IN: Record<string, string> = {
  'People and HR': 'workday',
  'Finance and ERP': 's4hana',
  'Sales and marketing': 'salesforce',
  'Service and support': 'servicenow',
  'Projects and teamwork': 'monday',
  'Documents and agreements': 'docusign',
  'Commerce and logistics': 'shopify',
};

/** The demo that comes closest to a system: its own, or another one for the same kind of work. */
export function closestDemo(e: SystemEntry): { id: string; same: boolean } | null {
  if (e.demo) return { id: e.demo, same: true };
  const id = STANDS_IN[e.area];
  return id ? { id, same: false } : null;
}
