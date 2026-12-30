import { ArrowLeft16Regular, ChevronLeft20Regular, ChevronRight20Regular, Copy20Regular } from '@fluentui/react-icons';
import {
  type Caller,
  type CallRoute,
  type Connection,
  type Exchange,
  type Header,
  headerMeaning,
  isInside,
  isOwnGateway,
  isInAgent365,
  isSimple,
  type PointId,
  pointsOf,
  type RouteFacts,
  sortHeaders,
  type Step,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import type { SentCall, ToolCall } from '../lib/api.ts';
import { ago, region } from '../lib/format.ts';
import { OUTCOME } from './journey.tsx';
import type { PointState } from './route-map.tsx';
import { isInsideStop } from './story.tsx';
import { toast } from './toast.tsx';
import { Button, Dialog, Empty, Loading, Paged, Pill, Tabs, type Tone } from './ui.tsx';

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
  own: SentCall | undefined;
  call: ToolCall | undefined;
}

interface InspectorProps extends Known {
  point: PointId;
  /** What happens here, in plain words. */
  title: string;
  state: PointState;
  /** Empty leads back to the whole route. */
  onPick: (point: PointId | '') => void;
  onAgain: () => void;
  canSend: boolean;
  /** What the person is waiting for, when a stop has nothing to show yet. */
  waiting: ReactNode;
  error: string;
}

/** What passed one numbered stop: the request itself, both addresses, every header, and who it ran as. */
export function Inspector(props: InspectorProps) {
  const { point, title, state, onPick, onAgain, canSend, waiting, error, ...known } = props;
  const { c, seen } = known;
  const points = pointsOf(c);
  const at = points.indexOf(point);
  const [chosen, setChosen] = useState('');
  const [tab, setTab] = useState('');
  const [picked, setPicked] = useState('');
  const [reading, setReading] = useState(false);
  // The call itself comes last. The requests before it only open the session.
  const here = seen?.exchanges.filter((x) => x.point === point) ?? [];
  const exchange = here.find((x) => x.id === chosen) ?? here.at(-1) ?? null;
  const look = state === 'seen' ? lookAt(point, known, exchange) : null;
  const detail = look?.details.find((d) => d.id === tab) ?? look?.details[0];
  const headers = detail && 'headers' in detail ? sortHeaders(detail.headers) : [];
  const header =
    headers.find((h) => h.name === picked) ??
    headers.find((h) => /^(client-ip|x-forwarded-for)$/.test(h.name)) ??
    headers[0];
  const text = detail && 'text' in detail ? detail.text : '';
  const step = (by: number, label: string, icon: ReactNode) => (
    <Button
      kind="quiet"
      size="icon"
      aria-label={label}
      disabled={!points[at + by]}
      icon={icon}
      onClick={() => onPick(points[at + by]!)}
    />
  );

  return (
    <section className="card pad fill inspector" aria-label="What passed this stop">
      <div className="row">
        <span className={`stop-number ${isInsideStop(point, c) ? 'private' : ''}`}>{at + 1}</span>
        <div className="grow">
          <h2 className="clip" title={title}>
            {title}
          </h2>
          {look ? <p className="small muted clip">{detail?.source ?? look.source}</p> : null}
        </div>
        {look ? (
          <Button
            kind="quiet"
            size="icon"
            aria-label="Copy all of this"
            title="Copy all of this"
            icon={<Copy20Regular />}
            onClick={() =>
              void navigator.clipboard.writeText(asText(`${at + 1}. ${title}`, look)).then(() => toast('ok', 'Copied.'))
            }
          />
        ) : null}
      </div>
      {error ? (
        <Empty title="This call can't be shown">{error}</Empty>
      ) : !look ? (
        <Unseen point={point} state={state} waiting={waiting} canSend={canSend} onAgain={onAgain} />
      ) : (
        <>
          <div className="request-line">
            {here.length > 1 && exchange ? (
              <select
                className="input"
                aria-label="Request at this stop"
                value={exchange.id}
                onChange={(e) => setChosen(e.target.value)}
              >
                {here.map((x, i) => (
                  <option key={x.id} value={x.id}>
                    {x.method} {new URL(x.url).pathname} {x.purpose} ({i + 1} of {here.length})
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
          {look.note ? <p className="small muted">{look.note}</p> : null}
          {reading ? (
            <Dialog wide title={title} onClose={() => setReading(false)}>
              <pre className="code short">{text}</pre>
            </Dialog>
          ) : null}
        </>
      )}
      <div className="stop-foot">
        <Button kind="quiet" size="compact" icon={<ArrowLeft16Regular />} onClick={() => onPick('')}>
          In plain words
        </Button>
        {step(-1, 'Previous stop', <ChevronLeft20Regular />)}
        <span className="small muted">
          {at + 1} of {points.length}
        </span>
        {step(1, 'Next stop', <ChevronRight20Regular />)}
      </div>
    </section>
  );
}

function Unseen({
  point,
  state,
  waiting,
  canSend,
  onAgain,
}: {
  point: PointId;
  state: PointState;
  waiting: ReactNode;
  canSend: boolean;
  onAgain: () => void;
}) {
  if (state === 'waiting') return <Loading label={waiting} />;
  if (state === 'never') {
    return <Empty title="Nothing came through here">The call was stopped before it reached this point.</Empty>;
  }
  if (state === 'blind') {
    return (
      <Empty title="API Management didn't show this call">
        It shows a call only to people who may trace calls there, such as its contributors.
      </Empty>
    );
  }
  if (state === 'missing') {
    return (
      <Empty
        title="The log doesn't have this"
        action={
          <Button kind="ghost" size="compact" onClick={onAgain}>
            Look again
          </Button>
        }
      >
        New calls sometimes take a minute. Old ones disappear after a while.
      </Empty>
    );
  }
  if (point === 'entry') {
    return (
      <Empty title="Not tested yet">
        Test the way in to see the address that Cowork's environment has in your network, and whether it reaches the
        system.
      </Empty>
    );
  }
  return (
    <Empty title="Nothing to show yet">
      {canSend ? 'Send a call, and watch what passes each stop.' : 'Calls appear here once people use this connection.'}
    </Empty>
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
    source: `Found by Microsoft's own network test, ${ago(test.at)}`,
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
    note: 'The test starts where a tool call would. It runs no tool.',
  };
}

/** Everything that is known about one stop, from whoever wrote it down. */
function lookAt(point: PointId, { c, facts, seen, own, call }: Known, exchange: Exchange | null): Look | null {
  if (point === 'entry') return lookAtEntry(c, facts);
  const sent = own?.sent;
  const first = seen?.exchanges[0];
  const passed = c.gateway?.kind === 'api-management';
  const log = passed ? 'From what your gateway told the system' : "From your gateway's log";
  const caller = own ? 'This Studio' : first?.caller?.app.name || 'The caller';
  const front: Fact = {
    label: 'To',
    value: sent?.address || facts?.gateway?.addresses[0] || new URL(first?.url ?? c.system.url).hostname,
    note: `${isInAgent365(c) ? "Microsoft's gateway" : isOwnGateway(c.path) ? 'your gateway' : 'the system'}, on the internet`,
    code: true,
  };

  if (point === 'in') {
    const from = exchange?.capture?.from;
    const origin: Fact = from
      ? { label: 'From', value: from, note: caller, code: true }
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
        ? `${unread} To see every header, send a call from here.`
        : "Your gateway's log holds no headers and no address of the caller. To see those, send a call from here.",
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
      note: sent
        ? null
        : 'The log keeps the outcome and the time, never the headers or the answer. To see those, send a call from here.',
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
      note: (
        <>
          Your gateway asks Microsoft{' '}
          {point === 'before' ? 'before the call may go on' : 'before the answer may go back'}. The log doesn't hold
          what it sends. <Link to="/observe?view=audit">Purview's audit log</Link> keeps the event.
        </>
      ),
    };
  }

  const inside = c.path === 'extended';
  const near = inside
    ? facts?.extension?.subnets.find((s) => s.region === facts.extension?.region)
    : isInside(c)
      ? facts?.network?.entry
      : null;
  const sender = inside ? "Cowork's environment" : 'your gateway';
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
            note: near ? `${sender}, in ${near.name}` : inside ? sender : 'your gateway, over the internet',
            code: true,
          }
        : { label: 'From', value: inside ? sender : 'Your gateway' },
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
