import { isReady } from './flow.ts';
import { identityOf } from './identity.ts';
import { type Connection, isInAgent365, isInside, isOwnGateway, isSimple, methodOf } from './model.ts';
import { nameParts } from './words.ts';

/** One header. A value that could be used to sign in is hidden before it leaves the side that recorded it. */
export interface Header {
  name: string;
  value: string;
}

/** Who a request ran as, taken from its token. */
export interface Caller {
  person: { id: string; name: string };
  app: { id: string; name: string };
  permission: string;
}

/** What one side wrote down about a request: whoever sent it, or whoever received it. */
export interface Capture {
  by: 'sender' | 'receiver';
  /** Address that the request came from. Empty when this side doesn't know it. */
  from: string;
  request: Header[];
  response: Header[];
}

/** One rule that the gateway applied, by its own name, with its settings or its result. */
export interface Step {
  name: string;
  detail: string;
}

/** One HTTP request on the route of a tool call. */
export interface Exchange {
  id: string;
  /** The inspection point that it passes. */
  point: 'in' | 'before' | 'system' | 'after';
  method: string;
  url: string;
  /** 0 when there was no answer. */
  status: number;
  /** When it began, counted from the start of the call, and how long it took, in milliseconds. */
  at: number;
  ms: number;
  /** What it was for, such as tools/call. */
  purpose: string;
  verdict: 'allowed' | 'stopped' | '';
  caller: Caller | null;
  /** Null when neither side keeps a record of its headers that the Studio can read. */
  capture: Capture | null;
  steps: Step[];
}

/** Everything that was recorded about one call, by the gateway and by the system itself. */
export interface CallRoute {
  /** False until the log has it, which takes about ten seconds. */
  found: boolean;
  exchanges: Exchange[];
}

/** A request that the Studio sent itself, exactly as it left and with the answer as it came back. Never stored. */
export interface Sent {
  trace: string;
  url: string;
  /** Address behind the name, how the connection was protected, and who vouches for the server. */
  address: string;
  tls: string;
  certificate: string;
  request: Header[];
  body: string;
  status: number;
  response: Header[];
  answer: string;
  ms: number;
}

export interface Subnet {
  name: string;
  range: string;
}

/** How a customer's network reaches into Cowork's own environment. */
export interface Extension {
  /** The enterprise policy that joins the two. */
  policy: string;
  /** Azure region that Cowork's environment is in. */
  region: string;
  /** The subnets that the customer delegated to Microsoft: one in each region of the pair. */
  subnets: (Subnet & { network: string; region: string })[];
}

/** Names and addresses along the route, looked up just now. */
export interface RouteFacts {
  gateway: { host: string; addresses: string[] } | null;
  checks: { host: string; addresses: string[] } | null;
  system: { host: string; addresses: string[]; subnet: Subnet | null };
  /** The network that the gateway's calls leave through, and the subnet they come from. */
  network: { name: string; range: string; entry: Subnet } | null;
  /** Null when this tenant's network doesn't reach into Cowork's environment. */
  extension: Extension | null;
  /** Whether the internet knows the system's name. Null when that couldn't be checked. */
  onInternet: boolean | null;
}

export type PointId = 'in' | 'entry' | 'before' | 'system' | 'after' | 'out';

/** The inspection points of a connection, in the order in which a call passes them. */
export function pointsOf(c: Pick<Connection, 'path' | 'gateway' | 'protection' | 'system'>): PointId[] {
  // What somebody else's gateway does with a call stays there. The Studio sees what it sends and what comes back.
  if (isReady(c)) return ['in', 'out'];
  if (c.path === 'managed') return [];
  if (c.path === 'extended') return ['entry', 'system'];
  const { purview } = c.protection;
  const checked = c.gateway?.kind === 'ai-gateway';
  return [
    'in',
    ...(checked && (purview === 'both' || purview === 'arguments') ? (['before'] as const) : []),
    'system',
    ...(checked && (purview === 'both' || purview === 'results') ? (['after'] as const) : []),
    'out',
  ];
}

/** A call, or the next one, as far as its story needs it. */
export interface Travel {
  /** Who makes it: Copilot, this Studio, or another program. */
  app: string;
  /** Empty while nobody has called. */
  person: string;
  /** Where it was stopped, and why. Empty when it wasn't. */
  stoppedAt: PointId | '';
  reason: string;
}

/** What happens at one stop, in words that need no knowledge of networks: what is done, and what that means. */
export function tellStop(
  point: PointId,
  c: Pick<Connection, 'path' | 'displayName' | 'signIn' | 'system' | 'gateway'>,
  { app, person, stoppedAt, reason }: Travel,
): { does: string; means: string } {
  const asker = app === 'this Studio' ? 'This Studio' : app || 'Another program';
  const system = nameParts(c.displayName).system || 'the system';
  const sees = {
    person: `The system sees ${person || 'the person who asks'}.`,
    shared: 'The system sees one shared account, not the person.',
    nobody: "The system isn't told who asks.",
  }[identityOf(c).who];
  const over = isInside(c) ? 'Inside your own network, where nobody else gets in.' : 'Over the internet.';

  if (point === stoppedAt) {
    const does = {
      in: 'Your gateway says no',
      before: 'Purview and Defender say no',
      after: 'Purview and Defender keep the answer back',
    }[point as 'in' | 'before' | 'after'];
    return { does, means: point === 'after' ? `${system} had already done the work. ${reason}` : reason };
  }
  switch (point) {
    case 'in':
      if (c.path === 'direct') {
        return { does: `${asker} asks ${system} directly`, means: `${over} Nothing of yours is in between. ${sees}` };
      }
      if (isInAgent365(c)) {
        return {
          does: `${asker} asks Microsoft's gateway`,
          means: `It checks who asks${methodOf(c) === 'ready' ? '' : ', and Defender reads the call'}. Then it ${methodOf(c) === 'composed' ? 'uses the system that the tool was made from' : `asks ${system}`}${c.path === 'extended' ? ', inside your network' : ''}. ${sees}`,
        };
      }
      return {
        does: `${asker} asks your gateway`,
        means: isReady(c)
          ? `It decides by its own rules, then asks ${system}. This Studio can't look inside.`
          : c.gateway && isSimple(c.gateway)
            ? 'It checks who asks, and whether the tool is approved.'
            : 'It checks who asks, whether the tool is approved, and how often they call.',
      };
    case 'entry':
      return {
        does: 'The call starts inside your network',
        means: `You lent Microsoft a small part of it, for Cowork's environment. That is subnet delegation.`,
      };
    case 'before':
      return { does: 'Purview and Defender read what is sent', means: 'The call waits until they have decided.' };
    case 'system':
      return c.path === 'extended'
        ? { does: `It goes straight to ${system}`, means: `It never touches the internet. ${sees}` }
        : { does: `Your gateway asks ${system}`, means: `${over} ${sees}` };
    case 'after':
      return { does: 'Purview and Defender read the answer', means: 'It waits until they have decided, too.' };
    case 'out':
      return stoppedAt
        ? { does: `${asker} hears that it was stopped`, means: 'So it can tell the person why.' }
        : {
            does: `The answer goes ${c.path === 'direct' ? 'straight ' : ''}back`,
            means:
              isReady(c) && !isInAgent365(c)
                ? isOwnGateway(c.path)
                  ? "Your gateway's own log has the call. Purview only learns which tool Copilot used."
                  : 'Nothing of yours reads it. Purview only learns which tool Copilot used.'
                : isInAgent365(c)
                  ? `${methodOf(c) === 'ready' ? '' : 'Defender reads the answer too, and '}Purview keeps a record of the call.`
                  : app === 'Copilot'
                    ? 'Copilot puts it into plain words.'
                    : app === 'this Studio'
                      ? 'This Studio shows it to you and keeps no copy.'
                      : `${asker} gets it.`,
          };
  }
}

/**
 * Whether the log has all of a call. It gets the parts one after another, over some seconds, so a part that is missing
 * means nothing until every stop is there that the call must have passed. How it ended tells which ones those are.
 */
export function isWhole(points: PointId[], { exchanges }: CallRoute, stoppedBy: '' | 'gateway' | 'checks'): boolean {
  if (stoppedBy === 'gateway') return exchanges.length > 0;
  if (stoppedBy === 'checks') return exchanges.some((x) => x.verdict === 'stopped');
  const due = points.filter((p) => p !== 'entry' && p !== 'out');
  // Before the call itself, the gateway only opens a session with the system.
  const opens = (x: Exchange) => x.point === 'system' && x.purpose !== '' && x.purpose !== 'tools/call';
  return (
    due.every((p) => exchanges.some((x) => x.point === p && !opens(x))) &&
    exchanges.every((x) => x.point !== 'system' || x.capture !== null)
  );
}

/** Header in which the Studio asks the REST API behind an MCP server on API Management to record a call as well. */
export const INNER_TRACE_HEADER = 'x-studio-trace';

/**
 * Headers that API Management adds to a call for a system of the customer's own: the address that was called on the
 * gateway, and the program that called it. The system's record of the call then says both.
 */
export const CONNECTION_HEADER = 'x-gateway-connection';
export const PROGRAM_HEADER = 'x-gateway-program';

const SECRET =
  /authorization$|cookie|api-?key|(subscription|functions)-key|token|secret|password|session-id|^x-studio-trace$/i;

/** Hides what could be used to sign in. The kind and the length stay, because they help when a sign-in fails. */
export function hideSecrets(headers: Iterable<readonly [string, string]>): Header[] {
  return [...headers].map(([name, value]) => {
    const scheme = /^(Bearer|Basic|ApiKey|DPoP)\s/i.exec(value)?.[0] ?? '';
    return {
      name: name.toLowerCase(),
      value: SECRET.test(name)
        ? `${scheme}(${value.length.toLocaleString('en-US')} characters, hidden)`
        : value.slice(0, 2000),
    };
  });
}

/** One line each, because they stand under a list that has to fit. */
const MEANING: [RegExp, string][] = [
  [/^authorization$/, 'Proves who is asking. The token itself is never shown.'],
  [/^client-ip$/, 'The address that the request came from.'],
  [/^x-forwarded-for$/, 'Every address it came through. Only trust the last one.'],
  [/^x-ms-subnet-delegation-enabled$/, "Microsoft's own mark: it ran in the subnet you delegated."],
  [/^traceparent$/, 'Joins every record of this call together.'],
  [/^host$/, 'The name that the caller asked for.'],
  [/^user-agent$/, 'The program that sent the request.'],
  [/^x-forwarded-proto$/, 'How the request arrived. https means that it was encrypted.'],
  [/^x-forwarded-tlsversion$/, 'The version of TLS that protected the request.'],
  [/^x-arr-ssl$/, 'The certificate that protected the request, or true.'],
  [/^mcp-protocol-version$/, 'The version of the Model Context Protocol in use.'],
  [/^mcp-session-id$/, 'Keeps requests of one session together.'],
  [/^content-type$/, 'The format of the content.'],
  [/^content-length$/, 'The size of the content in bytes.'],
  [/^accept$/, 'The formats that the caller understands.'],
  [/^accept-encoding$/, 'The kinds of compression that the caller understands.'],
  [/^connection$/, 'What happens to the connection afterwards.'],
  [/^date$/, 'When the answer was sent.'],
  [/^www-authenticate$/, 'Tells the caller how to sign in.'],
  [/^retry-after$/, 'How many seconds to wait before trying again.'],
  [/^(apim-debug-authorization|x-studio-trace)$/, 'Asks API Management to record this one call.'],
  [/^apim-trace-id$/, 'Where API Management keeps its record of this call.'],
  [/^x-gateway-connection$/, 'Set by your gateway: the address that was called there.'],
  [/^x-gateway-program$/, 'Set by your gateway: the program that called, by the ID of its app.'],
  [/^x-ms-correlation-id$/, "Microsoft's number for this call. Quote it to support."],
  [/^(x-ms-(nexus-source-)?environment-id|environmentid)$/, "The environment that made the call, one of Microsoft's."],
  [/^(forwarded|x-forwarded-host)$/, 'How the request was addressed one hop earlier.'],
  [/^x-(ms-(apim|nexus|gateway)|donotuse)/, "Added by Power Platform, which runs Cowork's connections."],
  [/^x-envoy-external-address$/, "The caller's address, as Azure Container Apps saw it."],
  [/^x-(envoy|ms-containerapp|k8se)-|^x-request-id$|^x-forwarded-path$/, 'Added by Azure Container Apps.'],
  [
    /^(x-(appservice|arr|site|waws|original|azure)-|disguised-host$|was-default-hostname$|max-forwards$)/,
    'Added by API Management.',
  ],
];

/** What a header is for, in one sentence. Empty for one that the Studio doesn't know. */
export const headerMeaning = (name: string): string => MEANING.find(([pattern]) => pattern.test(name))?.[1] ?? '';

/** The headers that answer the usual questions come first: who, from where, and which call. */
export const sortHeaders = (headers: Header[]): Header[] => {
  const rank = ({ name }: Header) => {
    const at = MEANING.findIndex(([pattern]) => pattern.test(name));
    return at < 0 ? MEANING.length : at;
  };
  return headers.toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
};
