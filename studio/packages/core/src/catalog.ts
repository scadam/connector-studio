import { z } from 'zod';
import { closeTo, squash } from './words.ts';

/*
 * A list of systems that companies use, with what somebody needs before Copilot can use each one. The entries are in
 * `data/`. `npm run catalog` tests every address again.
 */

/** What stands between a customer and a working connection, from the least to the most. */
export const NEEDS = ['nothing', 'account', 'admin', 'key', 'closed', 'absent'] as const;
export type Need = (typeof NEEDS)[number];

export const NEED_TEXT: Record<Need, { label: string; detail: string }> = {
  nothing: { label: 'No sign-in', detail: 'It works without an account. Try it right away.' },
  account: { label: 'User account', detail: 'Each person signs in with their own account.' },
  admin: { label: 'Admin sets it up', detail: 'After that, each person signs in.' },
  key: { label: 'Shared key', detail: 'One key or password, which everyone shares.' },
  closed: { label: 'Approved apps only', detail: 'The supplier has to approve an app before it may connect.' },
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
  /** The demo system that stands in for it. */
  demo: z.string().optional(),
});

/** An MCP server that its supplier runs on the internet. */
export const McpEntry = Shared.extend({
  url: z.union([Blank, Address]),
  changes: z.boolean(),
  status: z.enum(['', 'preview', 'released']),
  /** What the server did when it was tested without a sign-in. */
  seen: z.enum(['open', 'sign-in', 'pattern', 'other', 'absent', 'unconfirmed']),
  /** Number of tools that it lists without a sign-in. */
  tools: z.number().int().optional(),
});
export type McpEntry = z.infer<typeof McpEntry>;

export const ApiEntry = Shared.extend({
  url: Address,
  style: z.string(),
  signIn: z.string().max(90),
  /** An OpenAPI description, and its size in megabytes. One that comes with the Studio starts with a slash. */
  spec: z.union([Blank, Https, z.string().regex(/^\/examples\/[a-z0-9-]+\.json$/)]),
  specMb: z.number().optional(),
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

/** The largest API description that the Studio reads, in megabytes. */
export const LARGEST_SPEC = 2;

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
    .replace(/(?<=\w)id$/, ' ID')
    .replace(/\s+/g, ' ')
    .replace(/\b(hostname|host|dns)\b/, 'address')
    .replace(/\bapi\b/, 'API')
    .replace(/\bokta\b/, 'Okta');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Puts the customer's own values into the blanks. People often paste a whole address, so its ends are cut off. */
export const fillIn = (url: string, values: Record<string, string>): string =>
  url.replace(BLANKS, (blank, name: string) => {
    const value = (values[name] ?? '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
    return value || blank;
  });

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
