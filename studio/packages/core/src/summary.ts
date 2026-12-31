import { asideOf, METHOD_FACTS } from './facts.ts';
import {
  type Access,
  type ConnectionInput,
  type DataClass,
  isInside,
  isManaged,
  isOwnGateway,
  isPublished,
  isInAgent365,
  isSimple,
  methodOf,
  type Tool,
} from './model.ts';
import { callable } from './tools.ts';
import { count, listOf, nameParts } from './words.ts';

// A connection in plain words. Every page, the approval and the risk pack take their sentences from here, so they always
// say the same.

export const CLASS_LABEL: Record<DataClass, string> = {
  public: 'Public',
  general: 'General',
  confidential: 'Confidential',
  'highly-confidential': 'Highly confidential',
};
export const classOf = ({ business }: Pick<ConnectionInput, 'business'>): string =>
  business.dataClass ? CLASS_LABEL[business.dataClass] : 'Not said yet';

export const ACCESS_LABEL: Record<Access, string> = {
  read: 'Looks up',
  write: 'Changes data',
  destructive: 'Deletes or cancels',
};

export interface Statement {
  has: 'yes' | 'partly' | 'no';
  /** A few words for a table, and a few more below them. */
  text: string;
  note: string;
  /** One or two sentences behind it. */
  why: string;
}

/** The approved tools, by what they can do. */
export function abilitiesOf(tools: Tool[]): { read: Tool[]; write: Tool[]; destructive: Tool[]; text: string } {
  const on = callable(tools);
  const by = (access: Tool['access']) => on.filter((t) => t.access === access);
  const [read, write, destructive] = [by('read'), by('write'), by('destructive')];
  const parts = [
    read.length ? `look things up with ${count(read.length, 'tool')}` : '',
    write.length ? `change data with ${count(write.length, 'tool')}` : '',
    destructive.length ? `delete or cancel with ${count(destructive.length, 'tool')}` : '',
  ].filter(Boolean);
  const text = listOf(parts);
  const none = tools.length ? 'No tool is switched on.' : 'Nobody knows its tools yet.';
  return { read, write, destructive, text: text ? `Copilot can ${text}.` : none };
}

export const audienceOf = ({ audience }: Pick<ConnectionInput, 'audience'>, maker = 'its maker'): string =>
  audience.kind === 'me'
    ? `Only ${maker}`
    : audience.kind === 'everyone'
      ? 'Everyone'
      : audience.groups.map((g) => g.name).join(', ') || 'Nobody yet';

type Watched = Pick<ConnectionInput, 'path' | 'gateway' | 'protection' | 'system'>;

/** Who sees the single calls of a connection, and what can stop one. */
export function watchOf(c: Watched): { calls: Statement; stops: Statement } {
  const { path, gateway, protection } = c;
  const names = "Purview's record of each answer names the tools that Copilot used.";
  if (isInAgent365(c) && methodOf(c) === 'ready') {
    return {
      calls: {
        has: 'yes',
        text: 'Recorded',
        note: 'At the Agent 365 Gateway',
        why: "Purview keeps a record of each call. Microsoft doesn't say whether Defender reads it too.",
      },
      stops: {
        has: 'partly',
        text: 'The whole connector',
        note: 'In the admin center',
        why: 'An administrator can block the connector for everybody. Whether that works for a single tool, nobody says.',
      },
    };
  }
  if (isInAgent365(c)) {
    const built = methodOf(c) === 'composed';
    const content = 'What a call contains is only recorded, until you add a rule in Defender.';
    return {
      calls: {
        has: 'yes',
        text: 'Read and recorded',
        note: 'At the Agent 365 Gateway',
        why: 'Defender reads what is sent and what comes back. Purview keeps a record of each call.',
      },
      stops: {
        has: 'partly',
        text: built ? 'Tools nobody chose' : 'Blocked tools',
        note: 'Content needs a rule',
        why: built
          ? `The server has only the tools that were chosen for it. ${content}`
          : `An administrator can block a tool in the admin center. ${content}`,
      },
    };
  }
  if (isOwnGateway(path) && !isPublished(c)) {
    return {
      calls: {
        has: 'partly',
        text: 'In your own log',
        note: 'At your gateway',
        why: `${names} The single calls are in the log of your gateway only.`,
      },
      stops: {
        has: 'partly',
        text: 'By your gateway',
        note: 'With its own rules',
        why: 'Your gateway stops what you set up there. This Studio can neither see nor change that.',
      },
    };
  }
  if (!isPublished(c)) {
    const only = 'You can switch off the whole plugin, but not a single tool or call.';
    return {
      calls: {
        has: 'partly',
        text: 'Tool names only',
        note: 'With each answer',
        why: `${names} ${isManaged(path) ? 'The single calls of a connection that WIQD made leave no record.' : 'Nobody but the supplier sees the single calls.'}`,
      },
      stops: { has: 'no', text: 'Nothing', note: 'Only the whole plugin', why: only },
    };
  }
  const refuses =
    gateway && isSimple(gateway)
      ? 'Your gateway refuses tools nobody approved, and people without access.'
      : 'Your gateway refuses tools nobody approved, people without access and too many calls.';
  const blind = `${refuses} It doesn't look at what a call contains.`;
  if (gateway?.kind === 'api-management') {
    const missing = 'Azure API Management has no such check. An Azure AI Gateway has.';
    return {
      calls: { has: 'no', text: 'Not read', note: 'API Management has no check', why: missing },
      stops: { has: 'partly', text: 'Unapproved tools', note: 'Never for the content', why: blind },
    };
  }
  const calls = {
    both: { has: 'yes', text: 'Read and recorded', note: 'Both ways', why: 'What Copilot sends, and what comes back.' },
    arguments: {
      has: 'partly',
      text: 'Only what is sent',
      note: 'Not what comes back',
      why: 'What comes back from the system is not read.',
    },
    results: {
      has: 'partly',
      text: 'Only what comes back',
      note: 'Not what is sent',
      why: 'What Copilot sends is not read.',
    },
    off: {
      has: 'no',
      text: 'Switched off',
      note: 'Nothing is recorded',
      why: 'Purview keeps no record of these calls.',
    },
  } satisfies Record<ConnectionInput['protection']['purview'], Statement>;
  const reads = protection.purview !== 'off';
  return {
    calls: calls[protection.purview],
    stops: {
      has: 'partly',
      text: 'Unapproved tools',
      note: reads ? 'Content needs a rule' : 'Never for the content',
      why: reads ? `${refuses} What a call contains is only recorded, until you add a rule in Defender.` : blind,
    },
  };
}

/**
 * What sets a connection apart on a page that shows its path already: how the system got to Microsoft, and what its name
 * says in brackets, without the path. What WIQD connected doesn't pass the Agent 365 Gateway, so that is said as well. A gateway of the customer's can lead to a private system or to a public one, so
 * that stays.
 */
export function noteOf(c: Pick<ConnectionInput, 'displayName' | 'path' | 'system'>): string {
  const { note } = nameParts(c.displayName);
  const aside = isOwnGateway(c.path) ? '' : asideOf({ path: c.path, inside: isInside(c) });
  const rest = aside && note.endsWith(aside) ? note.slice(0, -aside.length).replace(/,\s*$/, '') : note;
  const method = methodOf(c);
  const way = !isManaged(c.path)
    ? ''
    : method !== 'connected'
      ? METHOD_FACTS[method].short
      : c.system.kind === 'openapi'
        ? 'REST API, with WIQD'
        : 'With WIQD';
  // A name may say the same already: "Contoso HR and CRM (registered)".
  return [way, rest.toLowerCase().includes(way.toLowerCase()) && way ? '' : rest].filter(Boolean).join(', ');
}

/** Parts of a connection that Microsoft still calls a preview. */
export function previewsOf(c: Watched): string[] {
  const ai = isPublished(c) && c.gateway?.kind !== 'api-management';
  return [
    ...(c.path === 'registered' ? ['what Agent 365 adds'] : []),
    // Microsoft has released its own connectors.
    ...(isManaged(c.path) && !(c.path === 'managed' && methodOf(c) === 'ready') ? ['this path'] : []),
    ...(isInside(c) && ai ? ["the gateway's way into your network"] : []),
    ...(ai && c.protection.purview !== 'off' ? ['the Purview and Defender checks'] : []),
  ];
}

const PARTS: [string, (c: ConnectionInput) => unknown][] = [
  ['name', (c) => [c.displayName, c.description]],
  ['system', (c) => [c.system.url, c.system.kind]],
  ['path', (c) => [c.path, c.gateway?.kind === 'other' ? c.gateway.product : c.gateway?.id, c.system.reachable]],
  ['sign-in', (c) => [c.signIn.kind, c.signIn.issuer, c.signIn.clientId, c.signIn.tokenEndpoint, c.signIn.scopes]],
  ['tools', (c) => c.tools.map((t) => [t.name, t.enabled, t.access]).sort()],
  ['protection', (c) => c.protection],
  ['people', (c) => [c.audience.kind, c.audience.groups.map((g) => g.id).sort()]],
  ['business details', (c) => c.business],
];

/** What somebody edited, such as "tools and people", for the history. */
export function editedParts(before: ConnectionInput, after: ConnectionInput): string {
  const parts = PARTS.filter(([, of]) => JSON.stringify(of(before)) !== JSON.stringify(of(after)));
  return listOf(parts.map(([name]) => name));
}
