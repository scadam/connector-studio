import {
  Apps24Regular,
  ArrowRight20Regular,
  ArrowUpload20Regular,
  Book24Regular,
  ClipboardTask20Regular,
  Globe24Regular,
  PlugConnected20Regular,
  Search24Regular,
  ShieldCheckmark20Regular,
  Wand24Regular,
  Warning20Regular,
} from '@fluentui/react-icons';
import { azureGateway, HttpsUrl, openDecisions } from '@studio/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { About } from '../components/about.tsx';
import { AreaIcon, NeedPill } from '../components/area.tsx';
import { ConnectionMap } from '../components/map.tsx';
import { WorkspaceStory } from '../components/workspace-story.tsx';
import { Button, Loading, Note } from '../components/ui.tsx';
import { api, type CallTotal, type RegistryServer } from '../lib/api.ts';
import { tally } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import type { Known, lookUp } from '../lib/systems.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { ImportDialog } from './import.tsx';

export function Home() {
  const overview = useQuery('overview', api.overview, 20_000);
  const calls = useQuery('calls-24', () => api.calls(24), 60_000);
  const [importing, setImporting] = useState(false);
  const [about, setAbout] = useState(false);
  const { me } = useStudio();
  const { all: workspaces, now, shows } = useWorkspace();
  /** Somebody just set the Studio up, and nothing is connected yet. */
  const empty = overview.data?.connections.length === 0 && me.rights.includes('build');
  const connections = (overview.data?.connections ?? []).filter((c) => c.state !== 'retired' && shows(c));
  const live = connections.filter((c) => c.state === 'live').length;
  const waiting = connections.filter((c) => c.review.state === 'waiting').length;
  const changed = connections.reduce((n, c) => n + openDecisions(c), 0);
  const servers = new Set(connections.map((c) => azureGateway(c)?.server));
  const totals = (calls.data?.totals ?? []).filter((t) => !now || servers.has(t.server));
  const { all, stopped, why } = tally(totals);

  return (
    <div className="screen home">
      <section className="home-start">
        {now ? (
          <WorkspaceStory
            key={now.id}
            workspace={now}
            connections={connections}
            plugins={(overview.data?.plugins ?? []).filter(shows)}
          />
        ) : (
          <div className="stack home-copy">
            <h1>
              Connect Copilot to the systems you <em>run on</em>
            </h1>
            <p className="lead">
              One way for IT teams to connect HR, sales and finance systems. People ask in plain words, and you decide
              what Copilot may do.
            </p>
            <ConnectBox />
            <div className="row home-more">
              {empty ? (
                <Link className="chip on" to="/workspaces?create=standard">
                  <Wand24Regular /> Create the standard demo
                </Link>
              ) : null}
              <Link className="chip" to="/systems">
                <Apps24Regular /> Browse systems
              </Link>
              {empty ? null : (
                <>
                  <Link className="chip" to="/workspaces">
                    <Wand24Regular /> {workspaces.length ? 'Choose a demo' : 'Create a demo'}
                  </Link>
                  <Link className="chip" to="/connect?url=https%3A%2F%2Flearn.microsoft.com%2Fapi%2Fmcp">
                    <Book24Regular /> Try an example
                  </Link>
                </>
              )}
              <button type="button" className="chip" onClick={() => setImporting(true)}>
                <ArrowUpload20Regular /> Import a list
              </button>
            </div>
            <ol className="how" aria-label="How it works">
              <li>
                <b>Connect</b>
                <small>a system</small>
              </li>
              <li>
                <b>Approve</b>
                <small>what it may do</small>
              </li>
              <li>
                <b>Bundle</b>
                <small>it in a plugin</small>
              </li>
              <li>
                <b>Ask</b>
                <small>in plain words</small>
              </li>
            </ol>
            <p className="small muted">
              A working example, not a Microsoft product.{' '}
              <button type="button" className="textual" onClick={() => setAbout(true)}>
                What Microsoft has released
              </button>
            </p>
          </div>
        )}
      </section>
      <section className="glass home-map" aria-label="How Copilot reaches your systems">
        {overview.error && !overview.data ? <Note tone="stop">{overview.error.message}</Note> : null}
        {overview.data ? <ConnectionMap connections={connections} /> : overview.error ? null : <Loading />}
      </section>
      <section className="home-stats">
        <Stat
          icon={<PlugConnected20Regular />}
          to="/connections"
          value={live}
          label={live === 1 ? 'live connection' : 'live connections'}
          note={connections.length > live ? `${connections.length - live} not live yet` : 'All of them'}
        />
        <Stat
          icon={<ClipboardTask20Regular />}
          to="/governance?view=approvals"
          value={waiting}
          label="waiting for approval"
          note={waiting ? 'Review now' : 'All clear'}
          alert={waiting > 0}
        />
        <Stat
          icon={<Warning20Regular />}
          to="/governance?view=changes"
          value={changed}
          label={changed === 1 ? 'supplier change' : 'supplier changes'}
          note={changed ? 'Accept or refuse' : 'No surprises'}
          alert={changed > 0}
        />
        <Stat
          icon={<ShieldCheckmark20Regular />}
          to="/purview"
          value={all}
          label="calls to systems"
          note={stopped ? `${stopped.toLocaleString()} stopped in 24 h` : 'In 24 h, none stopped'}
          title={why}
        >
          <span className="spark-room">
            <Spark totals={totals} />
          </span>
        </Stat>
      </section>
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
      {about ? <About onClose={() => setAbout(false)} /> : null}
    </div>
  );
}

function Stat({
  icon,
  to,
  value,
  label,
  note,
  title,
  alert,
  children,
}: {
  icon: ReactNode;
  to: string;
  value: number;
  label: string;
  note: string;
  title?: string;
  alert?: boolean;
  children?: ReactNode;
}) {
  return (
    <Link to={to} className={`card stat ${alert ? 'alert' : ''}`} title={title}>
      <span className="stat-icon">{icon}</span>
      <b>{value.toLocaleString()}</b>
      <span className="stat-text">
        <span>{label}</span>
        <small className="muted">{note}</small>
      </span>
      {children}
    </Link>
  );
}

/** Calls in each of the last 24 hours. */
function Spark({ totals }: { totals: CallTotal[] }) {
  const hours = Array.from({ length: 24 }, () => 0);
  const hourOf = (ms: number) => Math.floor(ms / 3_600_000);
  for (const t of totals) {
    // The window starts part-way through an hour, so that one joins the first bar.
    const h = Math.max(0, 23 - hourOf(Date.now()) + hourOf(Date.parse(t.at)));
    if (h < 24) hours[h] = (hours[h] ?? 0) + t.count;
  }
  const top = Math.max(1, ...hours);
  return (
    <svg className="spark" viewBox="0 0 96 32" preserveAspectRatio="none" aria-hidden="true">
      {hours.map((n, i) => (
        <rect
          key={i}
          x={i * 4}
          width="3"
          rx="1"
          y={32 - Math.max(2, (n / top) * 32)}
          height={Math.max(2, (n / top) * 32)}
        />
      ))}
    </svg>
  );
}

/**
 * One box for everything. An address goes straight to the next step. Words search the Studio's own list of systems
 * first, then the public registry.
 */
function ConnectBox() {
  const [text, setText] = useState('');
  const [find, setFind] = useState<typeof lookUp | null>(null);
  const [found, setFound] = useState<RegistryServer[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [hidden, setHidden] = useState(false);
  const navigate = useNavigate();
  const term = text.trim();
  const isAddress = /^https?:\/\//i.test(term) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(term);
  const words = !isAddress && term.length > 1;
  const box = useRef<HTMLFormElement>(null);
  // As many rows as fit below the box, so the list never leaves the window.
  const below = window.innerHeight - (box.current?.getBoundingClientRect().bottom ?? 0);
  const room = Math.max(2, Math.min(5, Math.floor((below - 40) / 60)));
  const all = words && find ? find(term) : [];
  const known = all.length > room ? all.slice(0, room - 1) : all;

  useEffect(() => {
    if (words && !find) void import('../lib/systems.ts').then((m) => setFind(() => m.lookUp));
  }, [words, find]);

  useEffect(() => {
    setFound(null);
    if (isAddress || term.length < 3) return;
    setSearching(true);
    let current = true;
    const timer = setTimeout(() => {
      api
        .registry(term)
        .then((list) => current && setFound(list))
        .catch(() => current && setFound([]))
        .finally(() => current && setSearching(false));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
      setSearching(false);
    };
  }, [term, isAddress]);

  const open = (url: string, name = '') =>
    navigate(`/connect?url=${encodeURIComponent(url)}${name ? `&name=${encodeURIComponent(name)}` : ''}`);
  const see = ({ entry, view }: Known) =>
    navigate(`/systems?${new URLSearchParams({ ...(view === 'api' ? { view } : {}), q: entry.name, id: entry.id })}`);
  const submit = () => {
    if (!term) return navigate('/connect');
    if (isAddress) {
      const url = /^https?:/i.test(term) ? term : `https://${term}`;
      if (HttpsUrl.safeParse(url).success) return open(url);
    }
    if (known[0]) see(known[0]);
    else if (found?.[0]) open(found[0].url, found[0].title);
  };
  // The registry fills what the list leaves free, and never repeats it.
  const more =
    all.length > known.length
      ? []
      : (found ?? []).filter((s) => !known.some((k) => k.entry.url === s.url)).slice(0, room - known.length);

  return (
    <form
      ref={box}
      className="connect-box"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => e.key === 'Escape' && setHidden(true)}
    >
      <Search24Regular />
      <input
        aria-label="Server address or system name"
        placeholder="Name a system, or paste its address"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setHidden(false);
        }}
        autoComplete="off"
        spellCheck={false}
      />
      <Button type="submit" size="big" busy={searching} icon={<ArrowRight20Regular />}>
        Connect
      </Button>
      {words && !hidden && (known.length || found) ? (
        <ul className="found" aria-label="Search results">
          {known.map((k) => (
            <li key={`${k.view} ${k.entry.id}`}>
              <button type="button" onClick={() => see(k)}>
                <AreaIcon area={k.entry.area} />
                <span className="grow">
                  <b className="clip">{k.entry.name}</b>
                  <small className="muted clip">{k.entry.does || k.entry.vendor}</small>
                </span>
                <NeedPill need={k.entry.needs} />
              </button>
            </li>
          ))}
          {all.length > known.length ? (
            <li className="none">
              <Link className="small" to={`/systems?q=${encodeURIComponent(term)}`}>
                See all {all.length} in the list of systems
              </Link>
            </li>
          ) : null}
          {more.map((s) => (
            <li key={s.name}>
              <button type="button" onClick={() => open(s.url, s.title)}>
                <Globe24Regular />
                <span className="grow">
                  <b className="clip">{s.title}</b>
                  <small className="muted clip">{s.description || s.url}</small>
                </span>
                <small className="muted">{s.publisher}</small>
              </button>
            </li>
          ))}
          {known.length || more.length ? null : (
            <li className="muted small none">
              We don't know a system with that name. Paste its address, or <Link to="/systems">browse the list</Link>.
            </li>
          )}
        </ul>
      ) : null}
    </form>
  );
}
