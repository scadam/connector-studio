import { type CallRoute, type Exchange, type Header, hideSecrets, INNER_TRACE_HEADER, type Step } from '@studio/core';

interface Message {
  method?: string;
  url?: string;
  status?: { code?: number | string };
  /** It writes some values as numbers. */
  headers?: { name: string; value: string | number }[];
}

interface Entry {
  source: string;
  /** Time since the request arrived, such as 00:00:00.0176150. */
  elapsed: string;
  data?: string | { message?: string | string[]; request?: Message; response?: Message };
}

/** What API Management recorded about one request, for the person who asked it to. */
export interface ApimTrace {
  traceEntries?: { inbound?: Entry[]; backend?: Entry[]; outbound?: Entry[] };
}

const parts = ({ data }: Entry) => (typeof data === 'object' ? data : {});
const timeOf = ({ elapsed }: Entry) => {
  const [hours = 0, minutes = 0, seconds = 0] = elapsed.split(':').map(Number);
  return (hours * 3600 + minutes * 60 + seconds) * 1000;
};
const headersOf = (m?: Message): Header[] =>
  hideSecrets((m?.headers ?? []).map(({ name, value }) => [name, String(value)] as const));

/** Housekeeping, and entries that would repeat a token. */
const NOISE = /^(api-inspector|request-payload-handler|response-variable-handler|graphql-|cors$|set-|choose)/;
const EMPTY = /^(Expression was|Specified value|Context variable|Request is being)/;
const TOKEN = /\beyJ[\w-]{10,}\./;

function stepsOf(entries: Entry[]): Step[] {
  return entries.flatMap((e) => {
    const { message = '' } = parts(e);
    const detail = typeof e.data === 'string' ? e.data : [message].flat().join('. ');
    const own = detail.includes(INNER_TRACE_HEADER);
    const said = !own && !NOISE.test(e.source) && detail !== '' && !EMPTY.test(detail) && !TOKEN.test(detail);
    return said ? [{ name: e.source, detail }] : [];
  });
}

/** The request that left for the system, and what came back. */
function toSystem(trace: ApimTrace): { sent: Entry; request: Message; back: Entry | undefined } | null {
  const entries = trace.traceEntries?.backend ?? [];
  const sent = entries.find((e) => parts(e).request?.headers);
  if (!sent) return null;
  // The entry after it is the system's answer. A later one is what API Management made of it.
  const back = entries.slice(entries.indexOf(sent) + 1).find((e) => parts(e).response);
  return { sent, request: parts(sent).request!, back };
}

/** Where the inner API keeps its own record, when it made one. */
export const innerTraceId = (trace: ApimTrace): string => {
  const back = toSystem(trace)?.back;
  const headers = (back && parts(back).response?.headers) ?? [];
  return String(headers.find((h) => h.name.toLowerCase() === 'apim-trace-id')?.value ?? '');
};

/**
 * Where a request came from. Behind the front door of some tiers, the first header has an address of Azure's own. Then
 * the other one ends with the address that the front door saw.
 */
function cameFrom(request: Header[]): string {
  const read = (name: string) => request.find((h) => h.name === name)?.value ?? '';
  const [direct, passed] = [read('client-ip'), read('x-forwarded-for').split(',').pop() ?? ''];
  return withoutPort((direct && !(passed && direct.startsWith('10.')) ? direct : passed).trim());
}

/** An address without its port. Only an address in brackets, or one with dots, can carry one. */
const withoutPort = (address: string) =>
  /^\[(.+)\]/.exec(address)?.[1] ?? address.replace(/^(\d+(?:\.\d+){3}):\d+$/, '$1');

/**
 * Turns API Management's own record of a call into the requests on its route. For a REST API there are two hops inside
 * it, so the second record holds what really left for the system.
 */
export function readApimTrace(outer: ApimTrace, inner: ApimTrace | null, status: number, ms: number): CallRoute {
  const inbound = outer.traceEntries?.inbound ?? [];
  const arrived = inbound.map((e) => parts(e).request).find(Boolean);
  if (!arrived?.url) return { found: false, exchanges: [] };
  const request = headersOf(arrived);
  const base = { purpose: 'tools/call', verdict: '' as const, caller: null };
  const exchanges: Exchange[] = [
    {
      ...base,
      id: 'in',
      point: 'in',
      method: arrived.method ?? 'POST',
      url: arrived.url,
      status,
      at: 0,
      ms,
      capture: { by: 'receiver', from: cameFrom(request), request, response: [] },
      steps: stepsOf(inbound),
    },
  ];
  const hop = toSystem(outer);
  const last = (inner && toSystem(inner)) ?? hop;
  if (hop && last?.request.url) {
    const { sent, back } = last;
    const answer = back && parts(back).response;
    exchanges.push({
      ...base,
      id: 'system',
      point: 'system',
      method: last.request.method ?? 'POST',
      url: last.request.url,
      status: Number(answer?.status?.code) || 0,
      at: Math.round(timeOf(hop.sent)),
      ms: back ? Math.max(1, Math.round(timeOf(back) - timeOf(sent))) : 0,
      capture: { by: 'sender', from: '', request: headersOf(last.request), response: headersOf(answer) },
      steps: inner ? stepsOf(inner.traceEntries?.inbound ?? []) : [],
    });
  }
  return { found: true, exchanges };
}
