import { Add20Regular, PlugConnected24Regular, Search20Regular } from '@fluentui/react-icons';
import { callable, type Connection, factsOf, PATH_FACTS, PATHS } from '@studio/core';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AddSystem } from '../components/find-system.tsx';
import { OnlyIn } from '../components/switcher.tsx';
import { Button, Empty, Loading, Name, Note, Paged, PathTile, Standing, Tabs } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { ago, count } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { CheckAll, Decide, waitingIn } from './decide.tsx';

export function Connections() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'decide' ? 'decide' : 'all';
  const path = PATHS.find((p) => p === params.get('path')) ?? 'all';
  const [text, setText] = useState('');
  const { data, error } = useQuery('connections', api.connections, 20_000);
  const { now, shows } = useWorkspace();
  const all = (data ?? [])
    .filter(shows)
    .sort(
      (a, b) => Number(a.state === 'retired') - Number(b.state === 'retired') || b.updatedAt.localeCompare(a.updatedAt),
    );
  const live = all.filter((c) => c.state !== 'retired');
  const term = text.trim().toLowerCase();
  const shown = all.filter(
    (c) =>
      (path === 'all' || c.path === path) &&
      (!term || `${c.displayName} ${c.description} ${c.system.publisher} ${c.system.url}`.toLowerCase().includes(term)),
  );
  // It begins with a search, because few people know the address of a system. Other pages link to it.
  const connecting = (on: boolean) =>
    setParams(
      (was) => {
        if (on) was.set('connect', '');
        else was.delete('connect');
        return was;
      },
      { replace: !on },
    );
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Connections</h1>
        <Tabs
          label="View"
          value={view}
          onChange={(v) => setParams(v === 'all' ? {} : { view: v })}
          options={[
            { id: 'all', label: 'All' },
            { id: 'decide', label: 'To decide', count: waitingIn(live) },
          ]}
        />
        <span className="end">
          {view === 'all' ? (
            <>
              <span className="search">
                <Search20Regular />
                <input
                  className="input"
                  aria-label="Find a connection"
                  placeholder="Find"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </span>
              <select
                className="input path-pick"
                aria-label="Path"
                value={path}
                onChange={(e) => setParams(e.target.value === 'all' ? {} : { path: e.target.value })}
              >
                <option value="all">Every path</option>
                {PATHS.map((p, i) => (
                  <option key={p} value={p}>
                    {i + 1}. {PATH_FACTS[p].title} ({all.filter((c) => c.path === p).length})
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <Button icon={<Add20Regular />} onClick={() => connecting(true)}>
            Connect a system
          </Button>
        </span>
        <p className="purpose muted">
          {now ? (
            <OnlyIn hidden={(data?.length ?? 0) - all.length} one="connection" />
          ) : view === 'decide' ? (
            'Requests from people who want to use a system, and tools that a supplier changed after your yes.'
          ) : (
            'A connection lets Copilot use one system. The next step is to put it in a plugin.'
          )}{' '}
          {view === 'all' && live.length ? <CheckAll all={live} /> : null}
        </p>
      </header>
      {error && !data ? (
        <Note tone="stop">{error.message}</Note>
      ) : !data ? (
        <Loading />
      ) : view === 'decide' ? (
        // Somebody who follows a link to one connection sees it, whichever demo they are in.
        <Decide
          all={data.filter((c) => c.state !== 'retired')}
          shown={data.filter((c) => c.state !== 'retired' && (shows(c) || c.id === params.get('id')))}
          first={params.get('id')}
        />
      ) : (
        <Paged
          label="Connections"
          items={shown}
          height={158}
          minWidth={360}
          maxColumns={4}
          gap={16}
          keyOf={(c) => c.id}
          render={(c) => <ConnectionCard connection={c} />}
          empty={
            <Empty
              icon={<PlugConnected24Regular />}
              title={all.length ? 'Nothing matches' : 'No connections yet'}
              action={all.length ? undefined : <Button onClick={() => connecting(true)}>Connect a system</Button>}
            >
              {all.length ? 'Try another path or a different word.' : 'Say which system, and see every way to it.'}
            </Empty>
          }
        />
      )}
      {params.has('connect') ? <AddSystem onClose={() => connecting(false)} /> : null}
    </div>
  );
}

function ConnectionCard({ connection: c }: { connection: Connection }) {
  return (
    <Link to={`/connections/${c.id}`} className="card tap connection-card">
      <span className="row">
        <PathTile path={c.path} />
        <span className="grow">
          <h2 className="clip" title={c.displayName}>
            <Name of={c.displayName} />
          </h2>
          <span className="small muted clip" style={{ display: 'block' }}>
            {factsOf(c).title}
            {c.system.publisher ? ` · ${c.system.publisher}` : ''}
          </span>
        </span>
      </span>
      <span className="clip-2 card-text">{c.description || 'No description yet.'}</span>
      <span className="row card-foot">
        <Standing connection={c} />
        <span className="small muted clip">
          {c.tools.length ? count(callable(c.tools).length, 'tool') : 'Tools not known'} · {ago(c.updatedAt)}
        </span>
      </span>
    </Link>
  );
}
