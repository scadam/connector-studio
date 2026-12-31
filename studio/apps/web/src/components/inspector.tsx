import { Copy20Regular } from '@fluentui/react-icons';
import {
  type Caller,
  type CallRoute,
  type Connection,
  type Exchange,
  type Header,
  headerMeaning,
  isInAgent365,
  isInside,
  isOwnGateway,
  isSimple,
  type PointId,
  type RouteFacts,
  sortHeaders,
  type Step,
  WHOSE,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import type { SentCall, ToolCall } from '../lib/api.ts';
import { ago, region } from '../lib/format.ts';
import { toast } from './toast.tsx';
import { Button, Dialog, Paged, Pill, Tabs, type Tone } from './ui.tsx';

/** One line about a request. Code is shown in the font for addresses. */
interface Fact {
  label: string;
  value: string;
  note?: string;
  code?: boolean;
  /** More than fits on the line. It shows on hover, and when people copy the stop. */
  full?: string;
}

/** One part of a request that people can look into. It names its own source when that differs from the rest. */
type Detail = { id: string; label: string; source?: string } & (
  { headers: Header[] } | { rows: [string, string][] } | { text: string }
);

/** What is known about one stop, and who wrote it down. */
interface Look {
  source: string;
  line: string;
  /** 0 when it isn't an HTTP request. */
  status: number;
  ms: number;
  verdict?: { label: string; tone: Tone };
  facts: Fact[];
  details: Detail[];
  /** What can't be seen here, and why. */
  note?: ReactNode;
}

interface Known {
  c: Connection;
  facts: RouteFacts | null;
  /** What the logs hold about the call. Null until they have it. */
  seen: CallRoute | null;
  /** The call as this window sent it, if it did. */
  own?: SentCall | undefined;
  call?: ToolCall | null | undefined;
}

export const OUTCOME: Record<ToolCall['outcome'], { label: string; tone: Tone }> = {
  ok: { label: 'Allowed', tone: 'ok' },
  stopped: { label: 'Stopped', tone: 'stop' },
  failed: { label: 'Failed', tone: 'warn' },
};

/** The points of these that have something to look at. */
export function pointsSeen(points: PointId[], { c, seen, own }: Known): PointId[] {
  return points.filter((p) =>
    p === 'entry'
      ? c.networkTest !== null
      : (own && (p === 'in' || p === 'out')) || (p !== 'out' && seen?.exchanges.some((x) => x.point === p)),
  );
}

/** Everything that was written down about one stop: the request itself, both addresses, every header, and who it ran as. */
export function Details({ title, points, ...known }: Known & { title: string; points: PointId[] }) {
  const { seen } = known;
  const [chosen, setChosen] = useState('');
  const [tab, setTab] = useState('');
  const [picked, setPicked] = useState('');
  const [reading, setReading] = useState(false);
  const all = seen?.exchanges.filter((x) => points.includes(x.point)) ?? [];
  // The call itself comes last. The requests before it only open the session.
  const exchange = all.find((x) => x.id === chosen) ?? all.at(-1) ?? null;
  const look = lookAt(exchange?.point ?? points[0]!, known, exchange);
  if (!look) return <p className="small muted">Nobody wrote anything down here.</p>;
  const detail = look.details.find((d) => d.id === tab) ?? look.details[0];
  const headers = detail && 'headers' in detail ? sortHeaders(detail.headers) : [];
  const header =
    headers.find((h) => h.name === picked) ??
    headers.find((h) => /^(client-ip|x-forwarded-for)$/.test(h.name)) ??
    headers[0];
  const text = detail && 'text' in detail ? detail.text : '';
  return (
    <div className="details">
      <div className="request-line">
        {all.length > 1 && exchange ? (
          <select
            className="input"
            aria-label="Request at this stop"
            value={exchange.id}
            onChange={(e) => setChosen(e.target.value)}
          >
            {all.map((x, i) => (
              <option key={x.id} value={x.id}>
                {x.method} {new URL(x.url).pathname} {x.purpose} ({i + 1} of {all.length})
              </option>
            ))}
          </select>
        ) : (
          <span className="mono clip" title={look.line}>
            {look.line}
          </span>
        )}
        {look.status ? <Pill tone={toneOf(look.status)}>{look.status}</Pill> : null}
        {look.verdict ? <Pill tone={look.verdict.tone}>{look.verdict.label}</Pill> : null}
        {look.ms ? <b>{look.ms.toLocaleString()} ms</b> : null}
        <Button
          kind="quiet"
          size="icon"
          aria-label="Copy all of this"
          title="Copy all of this"
          icon={<Copy20Regular />}
          onClick={() => void navigator.clipboard.writeText(asText(title, look)).then(() => toast('ok', 'Copied.'))}
        />
      </div>
      <dl className="wire-facts">
        {look.facts.map(({ label, value, note = '', code, full }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="clip" title={full ?? `${value} ${note}`}>
              <span className={code ? 'mono' : ''}>{value}</span> <span className="muted">{note}</span>
            </dd>
          </div>
        ))}
      </dl>
      {look.details.length > 1 ? (
        <Tabs
          pick
          fit
          label="Part of the request"
          value={detail?.id ?? ''}
          onChange={(id) => {
            setTab(id);
            setPicked('');
          }}
          options={look.details.map((d) => ({
            id: d.id,
            label: d.label,
            ...('headers' in d ? { count: d.headers.length } : {}),
          }))}
        />
      ) : null}
      {headers.length ? (
        <Paged
          key={detail?.id}
          label="Headers"
          items={headers}
          height={26}
          gap={0}
          keyOf={(h) => h.name}
          render={(h) => (
            <button
              type="button"
              className="header-row mono"
              aria-pressed={h === header}
              onClick={() => setPicked(h.name)}
            >
              <span className="clip">{h.name}</span>
              <span className="clip">{h.value}</span>
            </button>
          )}
        />
      ) : detail && 'rows' in detail ? (
        <dl className={`facts ${detail.id === 'rules' ? 'rules-applied' : ''}`}>
          {detail.rows.map(([label, value], i) => (
            <div key={`${label}${i}`}>
              <dt>{label}</dt>
              <dd className="clip-3" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      ) : text ? (
        <pre className="answer">{text}</pre>
      ) : null}
      {header ? (
        <div className="header-full small">
          <p className="muted clip">{headerMeaning(header.name) || "The Studio doesn't know this one."}</p>
          <p className="mono clip-2" title={header.value}>
            <b>{header.name}:</b> {header.value}
          </p>
        </div>
      ) : text.length > 300 ? (
        <Button kind="quiet" size="compact" onClick={() => setReading(true)}>
          See all of it
        </Button>
      ) : null}
      <p className="small muted clip-2" title={look.source}>
        {look.note ?? detail?.source ?? look.source}
      </p>
      {reading ? (
        <Dialog wide title={title} onClose={() => setReading(false)}>
          <pre className="code short">{text}</pre>
        </Dialog>
      ) : null}
    </div>
  );
}

const toneOf = (status: number): Tone => (status < 300 ? 'ok' : status < 500 ? 'warn' : 'stop');

/** Tidies JSON for people, also when it arrived as an event stream. */
function pretty(text: string): string {
  const lines = text.split(/\r?\n/).filter((line) => line.startsWith('data:'));
  try {
    return JSON.stringify(JSON.parse(lines.length ? lines.map((line) => line.slice(5)).join('') : text), null, 2);
  } catch {
    return text;
  }
}

/** Everything about one stop as plain text, for an email or a support case. */
function asText(title: string, look: Look): string {
  const parts = look.details.map((d) => {
    const lines =
      'headers' in d
        ? d.headers.map((h) => `${h.name}: ${h.value}`)
        : 'rows' in d
          ? d.rows.map((r) => r.join(': '))
          : [d.text];
    return [[`[${d.label}]`, d.source ?? ''].join(' ').trim(), ...lines].join('\n');
  });
  const facts = look.facts.map((f) => `${f.label}: ${f.full ?? [f.value, f.note].filter(Boolean).join(', ')}`);
  const answer = look.status ? ` -> ${look.status}` : look.verdict ? ` -> ${look.verdict.label}` : '';
  const line = `${look.line}${answer}${look.ms ? ` (${look.ms} ms)` : ''}`;
  return [`${title}\n${look.source}`, [line, ...facts].join('\n'), ...parts].join('\n\n');
}

const identity = ({ person, app, permission }: Caller): Detail => ({
  id: 'identity',
  label: 'Identity',
  rows: [
    ['Person', person.name || person.id],
    ['App', app.name || app.id],
    ...(permission ? ([['Permission', permission]] as [string, string][]) : []),
  ],
});

const rules = (steps: Step[] = []): Detail[] => {
  const rows = steps.map(({ name, detail }): [string, string] => [name, detail || 'Applied']);
  return rows.length
    ? [{ id: 'rules', label: 'Rules', source: 'Recorded by your gateway, as it applied them', rows }]
    : [];
};

/**
 * Where Cowork's own environment enters the customer's network. No request can be recorded there, so this shows what
 * Microsoft's network test found, and how the two were joined.
 */
function lookAtEntry(c: Connection, facts: RouteFacts | null): Look | null {
  const { networkTest: test } = c;
  if (!test) return null;
  const { hostname } = new URL(c.system.url);
  const home = facts?.system.subnet;
  const extension = facts?.extension;
  const where = (s: { name: string; range: string; network: string; region: string }) =>
    `${s.name}, ${s.range}, in ${s.network} (${region(s.region)})`;
  const own = extension?.subnets.find((s) => s.region === test.region);
  const standby = extension?.subnets.find((s) => s !== own);
  const works = test.connected && !test.problem;
  return {
    source: `Found by Microsoft's own network test, ${ago(test.at)}. It starts where a tool call would, and runs no tool.`,
    line: `${hostname}:443`,
    status: 0,
    ms: 0,
    verdict: works ? { label: 'Reached', tone: 'ok' } : { label: 'Not reached', tone: 'stop' },
    facts: [
      {
        label: 'From',
        value: test.from || 'Unknown',
        note: `Cowork's environment, ${own ? `in ${own.name}` : 'in your network'}`,
        code: true,
      },
      ...(test.found[0]
        ? [
            {
              label: 'To',
              value: test.found[0],
              note: home ? `the system, in ${home.name}` : 'the system',
              code: true,
            },
          ]
        : []),
      ...(test.problem ? [{ label: 'Stopped', value: test.problem }] : []),
      ...(test.tls
        ? [
            {
              label: 'Protected by',
              value: test.tls,
              note: `certificate from ${/CN=([^,]+)/.exec(test.issuer)?.[1] ?? 'an unknown issuer'}`,
              full: `${test.tls}, certificate issued by ${test.issuer}`,
            },
          ]
        : []),
    ],
    details: [
      ...(extension
        ? [
            {
              id: 'join',
              label: 'How it got in',
              source: 'Read from Azure just now',
              rows: [
                ['Subnet', own ? where(own) : 'Not in this list'],
                ['Delegated to', 'Microsoft.PowerPlatform/enterprisePolicies'],
                ['Joined by', extension.policy],
                ...(standby ? [['Standby', where(standby)]] : []),
              ] as [string, string][],
            },
          ]
        : []),
      {
        id: 'names',
        label: 'Name',
        rows: [
          ['Asked for', hostname],
          ['Asked', test.nameServers.join(', ') || 'Unknown'],
          ['Leads to', test.found.join(', ') || 'Nothing'],
          ['On the internet', facts?.onInternet === false ? 'Nobody knows this name' : 'Not checked'],
        ],
      },
    ],
  };
}

/** Everything that is known about one stop, from whoever wrote it down. */
function lookAt(point: PointId, { c, facts, seen, own, call }: Known, exchange: Exchange | null): Look | null {
  if (point === 'entry') return lookAtEntry(c, facts);
  const sent = own?.sent;
  const first = seen?.exchanges[0];
  const passed = c.gateway?.kind === 'api-management';
  const log = passed ? 'From what your gateway told the system' : "From your gateway's log";
  /** Whose an address is, where Microsoft publishes it. */
  const known = (capture: Exchange['capture']) => (capture?.whose ? WHOSE[capture.whose].toLowerCase() : '');
  const caller = own ? 'This Studio' : first?.caller?.app.name || 'The caller';
  const front: Fact = {
    label: 'To',
    value: sent?.address || facts?.gateway?.addresses[0] || new URL(first?.url ?? c.system.url).hostname,
    note: `${isInAgent365(c) ? 'the Agent 365 Gateway' : isOwnGateway(c.path) ? 'your gateway' : 'the system'}, on the internet`,
    code: true,
  };

  if (point === 'in') {
    const from = exchange?.capture?.from;
    const origin: Fact = from
      ? { label: 'From', value: from, note: known(exchange?.capture ?? null) || caller, code: true }
      : { label: 'From', value: caller };
    const byChecks = own?.code.startsWith('ToolEvaluation') || call?.stages.some((s) => s.verdict === 'stopped');
    const reason = (own ?? call)?.outcome === 'stopped' && !byChecks ? (own?.message ?? call?.reason) : '';
    const why: Fact[] = reason ? [{ label: 'Stopped', value: reason }] : [];
    if (sent) {
      const arrived = exchange?.capture;
      return {
        source: 'Recorded by this Studio, exactly as it left',
        line: `POST ${sent.url}`,
        status: sent.status,
        ms: sent.ms,
        facts: [
          origin,
          front,
          {
            label: 'Protected by',
            value: sent.tls || 'Unknown',
            note: `certificate ${sent.certificate.split(', ')[0]}`,
            full: `${sent.tls}, certificate ${sent.certificate}`,
          },
          ...why,
        ],
        details: [
          { id: 'headers', label: arrived ? 'Sent' : 'Headers', headers: sent.request },
          ...(arrived
            ? [
                {
                  id: 'arrived',
                  label: 'Arrived',
                  source: 'Recorded by your gateway, exactly as it arrived',
                  headers: arrived.request,
                },
              ]
            : []),
          { id: 'content', label: 'Content', text: pretty(sent.body) },
          ...rules(exchange?.steps),
        ],
      };
    }
    if (!exchange) return null;
    const unread =
      c.gateway && isSimple(c.gateway)
        ? 'This tier of API Management keeps no log by itself.'
        : "API Management keeps a log of its own, which the Studio doesn't read.";
    return {
      source: log,
      line: `${exchange.method} ${exchange.url}`,
      status: exchange.status,
      ms: exchange.ms,
      facts: [origin, front, ...why],
      details: [...(exchange.caller ? [identity(exchange.caller)] : []), ...rules(exchange.steps)],
      note: passed
        ? `${unread} The next stop has every header, as the system got it.`
        : "Your gateway's log holds no headers. The system has them, at the next stop.",
    };
  }

  if (point === 'out') {
    const url = sent?.url ?? first?.url;
    if (!url) return null;
    const reason = own?.message ?? call?.reason;
    return {
      source: sent ? 'Recorded by this Studio, as it came back' : log,
      line: `Answer from ${new URL(url).hostname}`,
      status: sent?.status ?? first?.status ?? 0,
      ms: sent?.ms ?? first?.ms ?? 0,
      facts: [
        { ...front, label: 'From' },
        { label: 'To', value: caller },
        { label: 'Outcome', value: reason || (call ? OUTCOME[call.outcome].label : 'Answered') },
      ],
      details: sent
        ? [
            { id: 'headers', label: 'Headers', headers: sent.response },
            { id: 'content', label: 'Content', text: pretty(sent.answer) },
          ]
        : [],
      note: sent ? null : 'The log keeps the outcome and the time, never the headers or the answer.',
    };
  }

  if (!exchange) return null;
  const { method, url, status, ms, capture } = exchange;
  const { hostname } = new URL(url);
  if (point !== 'system') {
    return {
      source: log,
      line: `${method} ${url}`,
      status,
      ms,
      facts: [
        { label: 'From', value: 'Your gateway' },
        {
          label: 'To',
          value: facts?.checks?.addresses[0] ?? hostname,
          note: "Microsoft's checking service",
          code: true,
        },
        { label: 'Verdict', value: exchange.verdict === 'stopped' ? 'Stopped' : 'Allowed' },
      ],
      details: [],
      note: `Your gateway asks Microsoft ${point === 'before' ? 'before the call may go on' : 'before the answer may go back'}. The log doesn't hold what it sends. Purview keeps the event.`,
    };
  }

  const inside = c.path === 'extended';
  const near = inside
    ? facts?.extension?.subnets.find((s) => s.region === facts.extension?.region)
    : isInside(c)
      ? facts?.network?.entry
      : null;
  const sender = inside
    ? "Cowork's environment"
    : isOwnGateway(c.path)
      ? 'your gateway'
      : c.path === 'direct'
        ? 'Copilot'
        : 'Microsoft';
  const home = facts?.system.subnet;
  const arrived = capture?.by === 'receiver';
  const opened =
    c.system.kind === 'mcp' && !seen?.exchanges.some((x) => x.point === 'system' && x.purpose === 'tools/call');
  return {
    source: !capture
      ? log
      : arrived
        ? 'Recorded by the system, exactly as it arrived'
        : 'Recorded by your gateway, exactly as it left',
    line: `${method} ${url}`,
    status,
    ms,
    facts: [
      capture?.from
        ? {
            label: 'From',
            value: capture.from,
            note: near
              ? `${sender}, in ${near.name}`
              : known(capture) || (inside ? sender : `${sender}, over the internet`),
            code: true,
          }
        : { label: 'From', value: sender[0]!.toUpperCase() + sender.slice(1) },
      {
        label: 'To',
        value: facts?.system.addresses[0] ?? hostname,
        note: home ? `the system, in ${home.name}` : 'the system, on the internet',
        code: true,
      },
      { label: 'Name', value: hostname, code: true },
    ],
    details: capture
      ? [
          { id: 'request', label: arrived ? 'Arrived' : 'Sent', headers: capture.request },
          { id: 'returned', label: 'Returned', headers: capture.response },
          ...(exchange.caller ? [identity(exchange.caller)] : []),
          ...rules(exchange.steps),
        ]
      : [],
    note: opened
      ? 'The call itself never came here. These requests only opened the session.'
      : capture
        ? null
        : "This system doesn't report what arrives, so its headers can't be shown. A system that sends OpenTelemetry traces to the same log appears here by itself.",
  };
}
