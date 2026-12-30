import {
  Apps24Regular,
  ArrowRight16Regular,
  ArrowRight20Regular,
  ArrowUpload20Regular,
  Globe24Regular,
  Search24Regular,
  Wand24Regular,
} from '@fluentui/react-icons';
import { HttpsUrl, needsUpdate } from '@studio/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { About } from '../components/about.tsx';
import { AreaIcon, NeedPill } from '../components/area.tsx';
import { ConnectionMap } from '../components/map.tsx';
import { Button, Loading, Note } from '../components/ui.tsx';
import { useWiqd, WiqdLine } from '../components/wiqd.tsx';
import { WorkspaceStory } from '../components/workspace-story.tsx';
import { api, type Overview, type RegistryServer } from '../lib/api.ts';
import { ago, count } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useAsked } from '../lib/runs.ts';
import { useStudio } from '../lib/studio.ts';
import type { Known, lookUp } from '../lib/systems.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { waitingIn } from './decide.tsx';
import { ImportDialog } from './import.tsx';

export function Home() {
  const overview = useQuery('overview', api.overview, 20_000);
  const [importing, setImporting] = useState(false);
  const [about, setAbout] = useState(false);
  const { me } = useStudio();
  const { deployment, ready: deploys, soon } = useWiqd();
  const ready = !deployment || deploys;
  const { all: workspaces, now, shows } = useWorkspace();
  const connections = (overview.data?.connections ?? []).filter((c) => c.state !== 'retired' && shows(c));
  const plugins = (overview.data?.plugins ?? []).filter(shows);
  return (
    <div className="screen home">
      <section className="home-start">
        {now ? (
          <WorkspaceStory key={now.id} workspace={now} connections={connections} plugins={plugins} />
        ) : (
          <div className="stack home-copy">
            <h1>
              Connect Copilot to the systems you <em>run on</em>
            </h1>
            <p className="lead">
              Choose a system, connect it, and see what happens when people ask Copilot about it: what it may do, where
              the data goes, and what your administrators see.
            </p>
            <ConnectBox />
            <div className="row home-more">
              <Link className="chip" to="/systems">
                <Apps24Regular /> Browse systems
              </Link>
              {me.rights.includes('build') ? (
                <Link className="chip" to={workspaces.length ? '/workspaces' : '/workspaces?create=standard'}>
                  <Wand24Regular /> {workspaces.length ? 'Choose a demo' : 'Create the standard demo'}
                </Link>
              ) : null}
              <button type="button" className="chip" onClick={() => setImporting(true)}>
                <ArrowUpload20Regular /> Import a list
              </button>
            </div>
            {ready && !soon ? (
              <p className="small muted">
                A working example, not a Microsoft product.{' '}
                <button type="button" className="textual" onClick={() => setAbout(true)}>
                  What Microsoft has released
                </button>
              </p>
            ) : (
              <WiqdLine quiet />
            )}
          </div>
        )}
      </section>
      <section className="glass home-map" aria-label="How Copilot reaches your systems">
        {overview.error && !overview.data ? <Note tone="stop">{overview.error.message}</Note> : null}
        {overview.data ? <ConnectionMap connections={connections} /> : overview.error ? null : <Loading />}
      </section>
      {overview.data ? <Way connections={connections} plugins={plugins} /> : <div className="home-steps" />}
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
      {about ? <About onClose={() => setAbout(false)} /> : null}
    </div>
  );
}

/** The four steps with what is there already. The next one stands out, so nobody has to look for it. */
function Way({ connections, plugins }: Pick<Overview, 'connections' | 'plugins'>) {
  const [last] = useAsked();
  const live = connections.filter((c) => c.state === 'live');
  const waiting = waitingIn(connections);
  const deployed = plugins.filter((p) => p.state === 'deployed');
  const stale = plugins.filter((p) => p.state !== 'deployed' || needsUpdate(p)).length;
  const loose = live.filter((c) => !plugins.some((p) => p.connections.includes(c.id))).length;
  const steps = [
    { to: '/systems', title: 'Choose a system', text: 'MCP servers, REST APIs, connectors and gateways' },
    {
      to: waiting ? '/connections?view=decide' : '/connections',
      title: 'Connect it',
      text: waiting
        ? `${count(waiting, 'decision waits', 'decisions wait')} for you`
        : live.length
          ? `${count(live.length, 'connection')} live`
          : 'Nothing is connected yet',
    },
    {
      to: '/plugins',
      title: 'Put it in a plugin',
      text: loose
        ? `${count(loose, 'connection is', 'connections are')} in no plugin yet`
        : stale
          ? `${count(stale, 'plugin')} to deploy`
          : deployed.length
            ? `${count(deployed.length, 'plugin')} in Copilot`
            : 'People switch it on in Copilot',
    },
    {
      to: '/show',
      title: 'See it work',
      text: last
        ? `Last question ${ago(new Date(last.since).toISOString())}`
        : 'Ask, and follow the question all the way',
    },
  ];
  const next = !connections.length ? 0 : waiting || !live.length ? 1 : !deployed.length ? 2 : 3;
  return (
    <ol className="home-steps" aria-label="From a system to an answer">
      {steps.map((s, i) => (
        <li key={s.to}>
          <Link to={s.to} className={`card ${i === next ? 'next' : ''}`}>
            <i>{i + 1}</i>
            <span className="grow">
              <b>{s.title}</b>
              <small className="clip-2">{s.text}</small>
            </span>
            <ArrowRight16Regular />
          </Link>
        </li>
      ))}
    </ol>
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
                <NeedPill entry={k.entry} />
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
