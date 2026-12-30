import {
  ArrowRight20Regular,
  Beaker20Regular,
  BoxMultipleSearch24Regular,
  Checkmark16Regular,
  Copy16Regular,
  Open16Regular,
  Search20Regular,
} from '@fluentui/react-icons';
import {
  type Account,
  ACCOUNTS,
  blankName,
  blanksIn,
  canConnect,
  closestDemo,
  fillIn,
  findDemos,
  findEntries,
  guessEntries,
  HttpsUrl,
  isApi,
  NEED_TEXT,
  type Need,
  NEEDS,
  needText,
  type SystemEntry,
  type Use,
  USES,
  WAY_TEXT,
} from '@studio/core';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AreaIcon, NeedIcon, NeedPill, needTone } from '../components/area.tsx';
import { Button, Dialog, Empty, Field, Paged, Tabs } from '../components/ui.tsx';
import { api as studio } from '../lib/api.ts';
import { count, day, onlyLooks } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { API, MCP } from '../lib/systems.ts';
import { ConnectorAnswer, ConnectorList, connectorsFor, Fact } from './connectors.tsx';
import { DemoList } from './demos.tsx';
import { YourGateways } from './gateways.tsx';

type View = 'mcp' | 'api' | 'connectors' | 'gateways' | 'demos';

/** Why each tab is there, in one line below the title. */
const PURPOSE: Record<View, ReactNode> = {
  mcp: 'Ready-made connections that suppliers run for AI assistants, called MCP servers. Pick one to see what you need first.',
  api: 'Systems with an ordinary REST API. A gateway, yours or that of Microsoft, turns the API into tools for Copilot.',
  connectors: <ConnectorAnswer />,
  gateways:
    'A gateway brings many systems at once. It is your own checkpoint: every call stops here first, and only approved tools get through.',
  demos: 'Stand-ins for well-known systems, filled with made-up data. Copilot can look things up and change them.',
};

export function Systems() {
  const [params, setParams] = useSearchParams();
  const view = (['api', 'connectors', 'gateways', 'demos'] as const).find((v) => v === params.get('view')) ?? 'mcp';
  const need = (NEEDS as readonly string[]).includes(params.get('need') ?? '') ? (params.get('need') as Need) : 'all';
  const area = params.get('area') ?? '';
  const how = USES.find((u) => u === params.get('how')) ?? 'all';
  const account = ACCOUNTS.find((a) => a === params.get('account')) ?? 'all';
  const [text, setText] = useState(params.get('q') ?? '');
  const [chosen, setChosen] = useState(params.get('id') ?? '');

  /** Keeps the choices in the address, so a list can be shared as a link. */
  const choose = (next: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [key, value] of Object.entries(next)) {
          if (value && value !== 'all') p.set(key, value);
          else p.delete(key);
        }
        return p;
      },
      { replace: true },
    );

  const { found, guessed } = useMemo(() => {
    const found = { mcp: findEntries(MCP.entries, { text }), api: findEntries(API.entries, { text }) };
    if (found.mcp.length || found.api.length) return { found, guessed: false };
    const close = { mcp: guessEntries(MCP.entries, text), api: guessEntries(API.entries, text) };
    return { found: close, guessed: close.mcp.length + close.api.length > 0 };
  }, [text]);
  const demos = findDemos(useQuery('demos', studio.demos).data ?? [], text);
  const connectors = useMemo(() => connectorsFor(text).length, [text]);
  const list = view === 'api' ? API : MCP;
  const areas = useMemo(() => [...new Set(list.entries.map((e) => e.area))].sort(), [list]);
  const inArea = found[view === 'api' ? 'api' : 'mcp'].filter((e: SystemEntry) => !area || e.area === area);
  const shown = need === 'all' ? inArea : inArea.filter((e) => e.needs === need);
  // Everybody knows the first one that opens, and it works without an account.
  const entry = shown.find((e) => e.id === chosen) ?? shown.find((e) => e.id === 'microsoft-learn') ?? shown[0];
  const other = view === 'mcp' ? 'api' : 'mcp';

  return (
    <div className="screen explained systems">
      <header className="head">
        <h1>Systems</h1>
        <Tabs
          label="List"
          value={view}
          onChange={(v) => {
            choose({ view: v === 'mcp' ? '' : v, need: '', area: '', how: '', account: '' });
            setChosen('');
          }}
          options={[
            { id: 'mcp', label: 'MCP servers', count: found.mcp.length },
            { id: 'api', label: 'REST APIs', count: found.api.length },
            { id: 'connectors', label: 'Connectors', count: connectors },
            { id: 'gateways', label: 'Gateways' },
            { id: 'demos', label: 'Demo systems', count: demos.length },
          ]}
        />
        <span className="end">
          {view === 'gateways' ? null : (
            <span className="search">
              <Search20Regular />
              <input
                className="input"
                aria-label="Find a system"
                placeholder="Find a system"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </span>
          )}
        </span>
        <p className="purpose muted">
          {guessed && view !== 'connectors' && view !== 'gateways'
            ? `Nothing is called “${text.trim()}”. Did you mean one of these?`
            : PURPOSE[view]}
        </p>
      </header>

      {view === 'demos' ? (
        <DemoList text={text} chosen={chosen} onChoose={setChosen} />
      ) : view === 'gateways' ? (
        <YourGateways />
      ) : view === 'connectors' ? (
        <ConnectorList
          text={text}
          chosen={chosen}
          onChoose={setChosen}
          how={how as Use | 'all'}
          account={account as Account | 'all'}
          onFilter={choose}
        />
      ) : (
        <div className="systems-body">
          <div className="row systems-filters">
            <Tabs
              pick
              label="What you need"
              value={need}
              onChange={(n) => choose({ need: n })}
              options={[
                { id: 'all' as const, label: 'All' },
                ...NEEDS.filter((n) => list.entries.some((e) => e.needs === n)).map((n) => ({
                  id: n,
                  label: NEED_TEXT[n].label,
                  count: inArea.filter((e) => e.needs === n).length,
                })),
              ]}
            />
            <select
              className="input area-pick"
              aria-label="Kind of work"
              value={area}
              onChange={(e) => choose({ area: e.target.value })}
            >
              <option value="">Every kind of work</option>
              {areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          {entry ? (
            <div className="split">
              <Paged
                label="Systems"
                items={shown}
                height={60}
                minWidth={250}
                maxColumns={5}
                gap={10}
                keyOf={(e) => e.id}
                show={chosen}
                render={(e) => (
                  <button
                    type="button"
                    className="item system"
                    aria-pressed={e.id === entry.id}
                    onClick={() => setChosen(e.id)}
                  >
                    <AreaIcon area={e.area} />
                    <span className="grow">
                      <b className="clip" title={e.name}>
                        {e.name}
                      </b>
                      <NeedPill entry={e} />
                    </span>
                  </button>
                )}
              />
              <Details
                key={entry.id}
                entry={entry}
                tested={list.tested}
                onOther={() => {
                  choose({ view: other === 'mcp' ? '' : other, need: '', area: '' });
                  setText(entry.name.split(/[\s(]/)[0] ?? '');
                  setChosen('');
                }}
              />
            </div>
          ) : (
            <Empty
              icon={<BoxMultipleSearch24Regular />}
              title="Nothing matches"
              action={
                found[other].length ? (
                  <Button
                    kind="ghost"
                    onClick={() => choose({ view: other === 'mcp' ? '' : other, need: '', area: '' })}
                  >
                    See {count(found[other].length, other === 'mcp' ? 'MCP server' : 'REST API')}
                  </Button>
                ) : (
                  <Button
                    kind="ghost"
                    onClick={() => {
                      setText('');
                      choose({ need: '', area: '' });
                    }}
                  >
                    Show all of them
                  </Button>
                )
              }
            >
              {found[other].length
                ? 'The other list has what you are looking for.'
                : "It isn't in our lists. If it has an MCP server or an API, you can still connect it by its address."}
            </Empty>
          )}
        </div>
      )}
    </div>
  );
}

function Details({ entry, tested, onOther }: { entry: SystemEntry; tested: string; onOther: () => void }) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const api = isApi(entry);
  const demo = closestDemo(entry);
  const { label, detail } = needText(entry);

  const connect = (answers: Record<string, string>) => {
    const given = Object.entries(answers).map(([ask, answer]) => [`in-${ask}`, answer]);
    const to = new URLSearchParams([...(api ? [['kind', 'api']] : []), ['system', entry.id], ...given]);
    void navigate(`/connect?${to}`);
  };

  return (
    <section className="card system-details" aria-label={entry.name}>
      <div className="row">
        <AreaIcon area={entry.area} size="big" />
        <span className="grow">
          <h2 className="clip" title={entry.name}>
            {entry.name}
          </h2>
          <span className="small muted clip" style={{ display: 'block' }}>
            {entry.vendor === entry.name ? entry.area : `${entry.vendor} · ${entry.area}`}
          </span>
        </span>
      </div>
      {entry.does ? <p className="system-does">{entry.does}.</p> : null}
      <div className={`need-box ${needTone(entry.needs)}`}>
        <NeedIcon need={entry.needs} />
        <p>
          <b>{label}.</b> {detail}
        </p>
        {entry.needs === 'later' ? <p className="need-more">{entry.note}</p> : null}
        {entry.account && entry.needs !== 'later' ? (
          <p className="need-more">
            <b>You need:</b> {entry.account}.
          </p>
        ) : null}
      </div>
      <dl className="system-facts">
        {entry.url ? (
          <Fact label="Address">
            <Address url={entry.url} />
          </Fact>
        ) : null}
        {api ? (
          <>
            {entry.signIn ? <Fact label="Signs in with">{entry.signIn}</Fact> : null}
            {entry.tools ? (
              <>
                <Fact label="Its tools">
                  {count(entry.tools, 'tool')}, made for Copilot.{' '}
                  {entry.changing ? `${entry.changing} can change data.` : onlyLooks(entry.tools)}
                </Fact>
                <Fact label="Our test" rare>
                  {testOf(entry, tested)}
                </Fact>
              </>
            ) : null}
          </>
        ) : entry.url ? (
          <>
            {!api && entry.way ? (
              <Fact label="Sign-in">
                {WAY_TEXT[entry.way].say}{' '}
                <Link
                  to={`/guide?${new URLSearchParams({ topic: 'signin', way: WAY_TEXT[entry.way].way, url: entry.url })}`}
                >
                  What that means
                </Link>
              </Fact>
            ) : null}
            <Fact label="Its tools">{entry.changes ? 'Can also change data.' : 'Only look things up.'}</Fact>
            <Fact label="Our test">{testOf(entry, tested)}</Fact>
          </>
        ) : null}
        {entry.note && entry.needs !== 'later' ? <Fact label="Good to know">{entry.note}</Fact> : null}
        {!api && entry.status === 'preview' ? <Fact label="Status">Its supplier still calls it a preview.</Fact> : null}
        {api && entry.server && canConnect(entry) ? (
          <Fact label="Easier">
            It has an MCP server too.{' '}
            <button type="button" className="textual" onClick={onOther}>
              Show it
            </button>
          </Fact>
        ) : null}
        {!api && entry.needs === 'absent' && API.entries.some((e) => e.name === entry.name) ? (
          <Fact label="Instead">
            It has a REST API.{' '}
            <button type="button" className="textual" onClick={onOther}>
              Show it
            </button>
          </Fact>
        ) : null}
      </dl>
      <div className="row wrap system-actions">
        {canConnect(entry) ? (
          <Button icon={<ArrowRight20Regular />} onClick={() => (entry.asks ? setAsking(true) : connect({}))}>
            Connect it
          </Button>
        ) : api && entry.server ? (
          <Button icon={<ArrowRight20Regular />} onClick={onOther}>
            Use its MCP server
          </Button>
        ) : null}
        {demo ? (
          <Button kind="ghost" icon={<Beaker20Regular />} onClick={() => void navigate(`/systems/${demo.id}`)}>
            {demo.same ? 'Try a demo of it' : 'Try a similar demo'}
          </Button>
        ) : null}
        <span className="row end">
          {entry.trial ? <Out to={entry.trial}>Free trial</Out> : null}
          {entry.docs ? <Out to={entry.docs}>Documentation</Out> : null}
        </span>
      </div>
      {asking ? (
        <AsksDialog
          entry={entry}
          asks={entry.asks ?? {}}
          demo={demo?.id}
          onClose={() => setAsking(false)}
          onUse={connect}
        />
      ) : null}
    </section>
  );
}

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a className="small out" href={to} target="_blank" rel="noreferrer">
    {children} <Open16Regular />
  </a>
);

const testOf = (e: SystemEntry, tested: string) =>
  ({
    open: `Answered${e.tools && !isApi(e) ? ` with ${count(e.tools, 'tool')}` : ''}, ${day(tested)}`,
    'sign-in': `Asked for a sign-in, ${day(tested)}`,
    pattern: 'None. It takes your own address.',
    other: `Answered in an unexpected way, ${day(tested)}`,
    absent: '',
    unconfirmed: '',
  })[e.seen ?? 'pattern'];

/** An address on one line, with the parts that differ for each customer marked. */
function Address({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="row address">
      <code className="clip" title={url}>
        {url.split(/(\{[^{}]+\})/).map((part, i) => (part.startsWith('{') ? <mark key={i}>{part}</mark> : part))}
      </code>
      <button
        type="button"
        className="copy"
        aria-label={copied ? 'Copied' : 'Copy the address'}
        onClick={() =>
          void navigator.clipboard.writeText(url).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <Checkmark16Regular /> : <Copy16Regular />}
      </button>
    </span>
  );
}

/** Asks for what only the customer knows, which is mostly a part of the address. */
function AsksDialog({
  entry,
  asks,
  demo,
  onClose,
  onUse,
}: {
  entry: SystemEntry;
  asks: Record<string, string>;
  /** The demo for people who don't have the system. */
  demo: string | undefined;
  onClose: () => void;
  onUse: (answers: Record<string, string>) => void;
}) {
  const navigate = useNavigate();
  const [values, setValues] = useState<Record<string, string>>({});
  const url = fillIn(entry.url, values);
  const own = blanksIn(entry.url).length > 0;
  const ready =
    Object.keys(asks).every((ask) => values[ask]?.trim()) && !blanksIn(url).length && HttpsUrl.safeParse(url).success;
  return (
    <Dialog
      title={own ? `Your address for ${entry.name}` : `Before you connect ${entry.name}`}
      onClose={onClose}
      foot={
        <>
          {demo ? (
            <Button kind="quiet" onClick={() => void navigate(`/systems/${demo}`)}>
              I don't have it. Show me a demo
            </Button>
          ) : null}
          <span className="end">
            <Button kind="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!ready} onClick={() => onUse(values)}>
              Connect it
            </Button>
          </span>
        </>
      }
    >
      <form
        className="asks"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onUse(values);
        }}
      >
        {own ? <p>Every customer of {entry.vendor} has an address of their own. Fill in your part.</p> : null}
        <div className={Object.keys(asks).length > 1 ? 'two' : ''}>
          {Object.entries(asks).map(([ask, hint]) => (
            <Field key={ask} label={blankName(ask)} hint={hint}>
              <input
                className="input"
                spellCheck={false}
                autoComplete="off"
                value={values[ask] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [ask]: e.target.value }))}
              />
            </Field>
          ))}
        </div>
        {own ? <Address url={url} /> : null}
        {/* Enter in a field sends a form only if it has a button. The visible one is outside of it. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
