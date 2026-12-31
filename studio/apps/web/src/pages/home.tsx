import { ArrowRight16Regular } from '@fluentui/react-icons';
import { needsUpdate } from '@studio/core';
import { useState } from 'react';
import { Link } from 'react-router';
import { About } from '../components/about.tsx';
import { AddSystem, FindBox, type Found } from '../components/find-system.tsx';
import { ConnectionMap } from '../components/map.tsx';
import { Loading, Note } from '../components/ui.tsx';
import { WiqdLine } from '../components/wiqd.tsx';
import { WorkspaceStory } from '../components/workspace-story.tsx';
import { WorkspaceTiles } from '../components/workspace-tiles.tsx';
import { api, type Overview } from '../lib/api.ts';
import { ago, count } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useAsked } from '../lib/runs.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { waitingIn } from './decide.tsx';

export function Home() {
  const overview = useQuery('overview', api.overview, 20_000);
  const { now, shows } = useWorkspace();
  const [about, setAbout] = useState(false);
  const connections = (overview.data?.connections ?? []).filter((c) => c.state !== 'retired' && shows(c));
  const plugins = (overview.data?.plugins ?? []).filter(shows);
  return (
    <div className="screen home">
      <section className="home-start">
        {now ? (
          <WorkspaceStory key={now.id} workspace={now} connections={connections} plugins={plugins} />
        ) : // Until the workspaces are known, nobody can say whether somebody is in one.
        overview.data || overview.error ? (
          <Start />
        ) : null}
      </section>
      <section className="glass home-map" aria-label="How Copilot reaches your systems">
        <p className="fine-print muted">
          A working example, not a Microsoft product.{' '}
          <button type="button" className="textual" onClick={() => setAbout(true)}>
            What Microsoft has released
          </button>
        </p>
        {overview.error && !overview.data ? <Note tone="stop">{overview.error.message}</Note> : null}
        {overview.data ? <ConnectionMap connections={connections} /> : overview.error ? null : <Loading />}
      </section>
      {overview.data ? <Way connections={connections} plugins={plugins} /> : <div className="home-steps" />}
      {about ? <About onClose={() => setAbout(false)} /> : null}
    </div>
  );
}

/** Where somebody starts who isn't in a workspace: find a system, or open a demo. */
function Start() {
  const [adding, setAdding] = useState<Found | null>(null);
  return (
    <div className="home-copy home-hero">
      <h1>
        Connect Copilot to the systems you <em>run on</em>
      </h1>
      <p className="lead">
        Find a system, connect it, and see what Copilot may do with it, where the data goes, and what your
        administrators see.
      </p>
      <FindBox onPick={setAdding} />
      <WiqdLine quiet />
      <WorkspaceTiles />
      {adding ? <AddSystem found={adding} onClose={() => setAdding(null)} /> : null}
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
