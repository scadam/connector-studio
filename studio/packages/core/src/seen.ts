import { type Control, type Controls, controlsOf, type Has } from './controls.ts';
import { exampleAt } from './examples.ts';
import { identityOf } from './identity.ts';
import { type Connection, isInside, isManaged, isOwnGateway, methodOf } from './model.ts';
import { recordedAs, recordedTool } from './plugin.ts';

/*
 * What each of Microsoft's portals has about a connection: first what to expect on its route, then what is really
 * there. The screens put the two next to each other, so everybody sees the difference that a route makes.
 */

export const PORTALS = {
  admin: { name: 'Admin center', full: 'Microsoft 365 admin center' },
  purview: { name: 'Purview', full: 'Microsoft Purview' },
  defender: { name: 'Defender', full: 'Microsoft Defender' },
  access: { name: 'Access', full: 'Sign-in and network' },
} as const;
export type PortalId = keyof typeof PORTALS;

export const SIGHTS = ['plugin', 'system', 'questions', 'calls', 'inventory', 'checks', 'person', 'way'] as const;
export type SightId = (typeof SIGHTS)[number];

/** What two things each portal says about a connection. The short names stand above the columns of the table. */
export const SIGHT_TEXT: Record<SightId, { portal: PortalId; title: string; short: string; proof: string }> = {
  plugin: { portal: 'admin', title: 'The plugin', short: 'Plugin', proof: 'who-gets' },
  system: { portal: 'admin', title: 'The system', short: 'System', proof: 'registry' },
  questions: { portal: 'purview', title: 'Questions', short: 'Questions', proof: 'audit' },
  calls: { portal: 'purview', title: 'Each call', short: 'Calls', proof: 'calls' },
  inventory: { portal: 'defender', title: 'The plugin', short: 'Plugin', proof: 'inventory' },
  checks: { portal: 'defender', title: 'Each call', short: 'Calls', proof: 'danger' },
  person: { portal: 'access', title: 'Who the system sees', short: 'Who it sees', proof: 'own-account' },
  way: { portal: 'access', title: 'Where calls come from', short: 'From where', proof: 'addresses' },
};

export interface Sight {
  has: Has;
  /** A few words for the table. */
  text: string;
  /** What that means, and where it ends. */
  note: string;
}

/** Without its own settings, the answers say what the route can do at best. */
type Subject = Pick<Connection, 'path' | 'signIn' | 'gateway' | 'system' | 'demo'> &
  Partial<Pick<Connection, 'protection'>>;

/** The systems that setup runs report each call to Purview themselves, whatever stands in between. */
export const reportsItself = ({ demo, system }: Pick<Connection, 'demo' | 'system'>): boolean =>
  Boolean(demo) || exampleAt(system.url) === 'contoso';

const of = ({ has, note }: Control, text: string): Sight => ({ has, text, note });

/** What to expect in each portal for a connection. */
export function sightsOf(c: Subject): Record<SightId, Sight> {
  const controls: Controls = controlsOf(c);
  const { inventory, calls, threats, person } = controls;
  const byItself = calls.has !== 'yes' && reportsItself(c);
  return {
    plugin: of(controls.plugin, 'Listed, and can be blocked'),
    system: {
      has: inventory.has,
      text:
        inventory.has === 'yes' ? 'Listed by itself' : inventory.has === 'partly' ? 'Only in its plugin' : 'Not listed',
      note: `${inventory.note} ${controls.block.note}`,
    },
    questions: of(controls.answers, 'Recorded'),
    calls: byItself
      ? {
          has: 'yes',
          text: 'The system reports them',
          note: `${calls.note} This demo system tells Purview about each call by itself. A system of your own can do the same.`,
        }
      : of(
          calls,
          {
            yes: 'Recorded',
            partly: 'Only in your gateway',
            no: 'Not on this route',
            unknown: 'Nobody says',
            moot: '',
          }[calls.has],
        ),
    inventory: {
      has: 'yes',
      text: 'In the inventory',
      note: 'Defender lists every plugin, with its systems and tools. A new one is there within minutes.',
    },
    checks: of(
      threats,
      { yes: 'Reads each call', partly: threats.text, no: "Doesn't read them", unknown: 'Nobody says', moot: '' }[
        threats.has
      ],
    ),
    person: of(
      person,
      { person: 'The person who asks', shared: 'One account for all', nobody: 'Nobody signs in' }[identityOf(c).who],
    ),
    way: wayIn(c),
  };
}

/** The address that a system sees a call come from, and what that allows. */
function wayIn(c: Subject): Sight {
  if (c.path === 'extended') {
    return {
      has: 'yes',
      text: 'Your own subnet',
      note: 'A subnet that you lent to Microsoft. The system needs no public address.',
    };
  }
  if (isOwnGateway(c.path)) {
    return isInside(c)
      ? {
          has: 'yes',
          text: 'Your network',
          note: 'Only your gateway is on the internet. It reaches the system through your network.',
        }
      : {
          has: 'partly',
          text: 'Your gateway',
          note: 'Over the internet. The system can refuse everybody but your gateway, and your gateway everybody but Copilot.',
        };
  }
  if (isManaged(c.path) && methodOf(c) === 'ready') {
    return { has: 'partly', text: 'Microsoft', note: 'Microsoft calls the supplier over the internet.' };
  }
  return {
    has: 'partly',
    text: 'Published addresses',
    note: 'Over the internet, from addresses that Microsoft publishes. A firewall can let in only those.',
  };
}

/** As much of a record in Purview as it takes to tell what it is about. */
export interface PurviewRecord {
  id: string;
  at: string;
  person: string;
  operation: string;
  tools: { server: string; tool: string }[];
  /** Copilot's number of the conversation, or that of the trace if the system reported the call. */
  conversation: string;
  error: string;
}

/** The demo systems use this activity for their own reports. */
export const REPORTED = 'ConnectedAIAppInteraction';
const QUESTION = 'CopilotInteraction';

/** Where the system itself is, also when something else stands in front of it. */
const ownAddress = ({ system }: Pick<Connection, 'system'>): string =>
  system.builtFrom.find((p) => p.kind === 'mcp')?.ref || system.url;

/** Whether a record is about a connection. A report of a system names the address of the system. */
export function isAbout(c: Connection, r: Pick<PurviewRecord, 'operation' | 'tools'>): boolean {
  if (r.operation !== REPORTED) {
    const names = recordedAs(c);
    return r.tools.some((t) => names.includes(t.server));
  }
  const own = ownAddress(c);
  if (r.tools.some((t) => t.server === own)) return true;
  // The gateway of another vendor has an address of its own, and keeps the path of the system.
  if (c.gateway?.kind !== 'other' || !URL.canParse(own)) return false;
  const { pathname } = new URL(own);
  return r.tools.some((t) => URL.canParse(t.server) && new URL(t.server).pathname === pathname);
}

/** What Purview has about a connection, newest first: the questions, and the single calls. */
export function recordsAbout<R extends PurviewRecord>(c: Connection, all: R[]): { questions: R[]; calls: R[] } {
  const mine = all.filter((r) => isAbout(c, r));
  return {
    questions: mine.filter((r) => r.operation === QUESTION),
    calls: mine.filter((r) => r.operation !== QUESTION),
  };
}

/** Purview's names for what people ask about first, in the order in which they ask. */
const PLAIN: [RegExp, string][] = [
  [/^CreationTime$/, 'When'],
  [/^UserId$/, 'Who'],
  [/^(ApplicationName|ToolServerName)$/, 'Which system'],
  [/^(ToolName|CopilotEventData\.AISystemPlugin\.\d+\.(Name|Id))$/, 'Which tool'],
  [/^CopilotEventData\.AppHost$/, 'Where somebody asked'],
  [/^(CopilotEventData\.)?AgentName$/, 'Which program asked'],
  [/^ErrorMessage$/, 'What went wrong'],
  [/^CopilotEventData\.AccessedResources\.\d+\.Name$/, 'What it used'],
  [/^CopilotEventData\.AccessedResources\.\d+\.SiteUrl$/, 'At which address'],
  [/^CopilotEventData\.AccessedResources\.\d+\.Status$/, 'Did it work?'],
  [/^CopilotEventData\.(AccessedResources\.\d+\.)?SensitivityLabelId$/, 'Its label'],
  [/^ClientIP$/, 'From which address'],
  [/^CopilotEventData\.Messages\.\d+\.JailbreakDetected$/, 'A trick in the question?'],
  [/^CopilotEventData\.AccessedResources\.\d+\.XPIADetected$/, 'Hidden instructions?'],
  [/^CopilotEventData\.ModelTransparencyDetails\.\d+\.ModelName$/, 'Which AI model'],
  [/^(CopilotEventData\.)?(ConversationId|CorrelationId)$/, 'Number to search for'],
];
/** What some values stand for. The Studio asks through Work IQ, and that is what Purview calls it. */
const VALUES: Record<string, string> = {
  true: 'Yes',
  false: 'No',
  cowork: 'Copilot Cowork',
  bizchat: 'Copilot Chat',
  thirdpartycopilot: 'A program that asks Copilot, such as this Studio',
};

/**
 * What Purview keeps about a tool. Copilot writes the connector into one field and the tool into another, Cowork writes
 * both into one, and a system that reports itself writes only the tool.
 */
function toolOrSystem(value: string): { say: string; value: string } | null {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(value) ?? [];
  if (server && tool) return { say: 'Which tool', value: `${tool}, of ${server}` };
  const [, connector] = /^FederatedConnector_(.+)$/.exec(value) ?? [];
  if (connector) return { say: 'Which system', value: connector };
  const [, own] = /^[0-9a-f]{8}-[0-9a-f-]{27}\.(.+)$/i.exec(value) ?? [];
  if (own) return { say: 'Which tool', value: own };
  return value === 'BuiltIn' || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value) ? null : { say: 'Which tool', value };
}
/** Some things come many times, such as the pages that Copilot looked at. */
const MOST = 3;

/** A record of Purview in plain words, each with the name that it has there, so that somebody can search for it. */
export function inPlainWords(
  fields: { name: string; value: string }[],
): { say: string; value: string; name: string }[] {
  const found = PLAIN.flatMap(([is, say]) =>
    fields
      .filter((f) => is.test(f.name))
      .flatMap(({ name, value }) => {
        const told = /AISystemPlugin/.test(name) ? toolOrSystem(value) : { say, value };
        return told ? [{ ...told, value: VALUES[told.value.toLowerCase()] ?? told.value, name }] : [];
      }),
  );
  const order = PLAIN.map(([, say]) => say);
  const same = (value: string) => value.toLowerCase().replaceAll('_', ' ');
  return (
    found
      .sort((x, y) => order.indexOf(x.say) - order.indexOf(y.say))
      // The same thing often stands in several places. A system that reports itself is also the place that it names.
      .filter(
        (f, i) =>
          found.findIndex(
            (x) => same(x.value) === same(f.value) && (x.say === f.say || !/^(Yes|No)$/.test(f.value)),
          ) === i,
      )
      .filter((f, i, all) => all.slice(0, i).filter((x) => x.say === f.say).length < MOST)
  );
}

/** The number of a trace the way a report to Purview writes it. */
export const asGuid = (trace: string): string =>
  /^[0-9a-f]{32}$/.test(trace) ? trace.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : '';

/** The tool that a record names, as the system itself calls it. */
export const toolIn = (c: Connection, r: Pick<PurviewRecord, 'tools' | 'operation'>): string => {
  const names = r.operation === REPORTED ? null : recordedAs(c);
  const used = r.tools.find((t) => !names || names.includes(t.server));
  return used ? recordedTool(c, used.tool) : '';
};

/** What a portal has about a plugin right now. */
export interface Listed {
  /** The Studio's own ID of the plugin. */
  plugin: string;
  version: string;
  /** When it changed there last. */
  at: string;
  blocked: boolean;
  /** Who may use it, as far as the portal says. */
  people: 'everyone' | 'some' | 'nobody' | '';
}

/** Null where the portal couldn't be asked. Then the reason is in `problem`. */
export interface PortalNews {
  admin: { listed: Listed[] | null; problem: string };
  defender: { listed: Listed[] | null; problem: string };
}

/** What sets this route apart, in a few short sentences. Everything that is the same everywhere is left out. */
export function differencesOf(c: Subject): { portal: PortalId; good: boolean; text: string }[] {
  const { system, calls, checks, person, way } = sightsOf(c);
  const sure = (s: Sight) => s.has === 'yes';
  return [
    {
      portal: 'admin',
      good: sure(system),
      text: sure(system) ? 'Admins see it and can block it' : 'Admins can only block the plugin',
    },
    {
      portal: 'purview',
      good: sure(calls),
      text: sure(calls)
        ? reportsItself(c) && controlsOf(c).calls.has !== 'yes'
          ? 'Purview has each call, because the system reports it'
          : 'Purview has each call'
        : 'Purview has the question, not the call',
    },
    {
      portal: 'defender',
      good: sure(checks),
      text: sure(checks) ? 'Defender reads each call' : "Defender doesn't read the calls",
    },
    {
      portal: 'access',
      good: sure(way) && person.has !== 'no',
      text:
        c.path === 'extended' || (isOwnGateway(c.path) && isInside(c))
          ? 'Nothing of the system is public'
          : `Calls come from ${way.text === 'Your gateway' ? 'your gateway' : 'published addresses'}`,
    },
  ];
}
