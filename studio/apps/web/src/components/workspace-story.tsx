import {
  Add20Regular,
  ArrowCounterclockwise20Regular,
  Checkmark16Regular,
  ChevronLeft16Regular,
  Copy16Regular,
  Edit20Regular,
  Open16Regular,
  PlugConnected20Regular,
  Sparkle16Regular,
} from '@fluentui/react-icons';
import { answererOf, type Connection, type Plugin, type Workspace } from '@studio/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, type Etag } from '../lib/api.ts';
import { useAsker } from '../lib/asking.ts';
import { startBuilding } from '../lib/building.ts';
import { choose } from '../lib/chosen.ts';
import { useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { AreaIcon } from './area.tsx';
import { gapsOf } from './connect-first.tsx';
import { AddSystem, FindBox, type Found } from './find-system.tsx';
import { areaOf } from './switcher.tsx';
import { Button } from './ui.tsx';
import { BuildDialog, EditDialog, RestartDialog } from './workspace-dialogs.tsx';

/** How many questions fit into the column, and where the next ones begin. Nothing ever scrolls, so this measures it. */
function useRoom(count: number) {
  const column = useRef<HTMLDivElement>(null);
  const [{ from, room }, set] = useState({ from: 0, room: count });
  const start = (at: number) => set({ from: at, room: count });
  // It tries with all of them, then takes away one at a time, before anybody sees it.
  useLayoutEffect(() => {
    const el = column.current;
    const tall = el && el.scrollHeight > el.clientHeight + 1;
    if (tall && room > 1) set({ from, room: Math.min(room, count - from) - 1 });
  });
  useEffect(() => {
    set({ from: 0, room: count });
    const around = column.current?.parentElement;
    if (!around) return;
    // A window tells about its new size before the page has it, so this watches the space around the column instead.
    const observer = new ResizeObserver(() => set((s) => ({ ...s, room: count })));
    observer.observe(around);
    return () => observer.disconnect();
  }, [count]);
  return { column, from, room, start };
}

/** The first thing about a workspace: what the demo shows, and what to ask Copilot, one after the other. */
export function WorkspaceStory({
  workspace: w,
  connections,
  plugins,
}: {
  workspace: Etag<Workspace>;
  connections: Connection[];
  plugins: Plugin[];
}) {
  const { me, config } = useStudio();
  const [asking, setAsking] = useState<'restart' | 'edit' | null>(null);
  /** A system that somebody picked, or "find" while they still look for one. */
  const [adding, setAdding] = useState<Found | 'find' | null>(null);
  const [order, setOrder] = useState<Parameters<typeof startBuilding>[0] | null>(null);
  const [copied, setCopied] = useState('');
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? '' : c)), 1800);
    });
  const { column, from, room, start } = useRoom(w.asks.length);
  const rest = w.asks.length - from - room;
  const build = me.rights.includes('build');
  const ready = plugins.filter((p) => p.state === 'deployed');
  const [plugin] = ready;
  const asker = useAsker();
  /** Until the person has connected their account, Copilot leaves the plugins out. */
  const unconnected = ready.some((p) => gapsOf(asker(p)).length);
  const demos = useQuery('demos', api.demos).data ?? [];
  /** The plugin that a question is for. Any other one would only confuse Copilot. */
  const answerer = (ask: Workspace['asks'][number]) =>
    answererOf(ask, ready, { connections, workspaces: [w], demos })?.name ?? '';
  return (
    <div className="stack home-copy story-copy" ref={column}>
      <div className="row">
        <AreaIcon area={areaOf(w)} size="big" />
        <div>
          <button type="button" className="textual small back-to-all" onClick={() => choose('')}>
            <ChevronLeft16Regular /> All workspaces
          </button>
          <h1>{w.name}</h1>
        </div>
      </div>
      {w.about ? <p className="lead">{w.about}</p> : null}
      {build && !connections.length ? (
        <section className="stack first-system" aria-label="The first system">
          <h2>Which systems does it need?</h2>
          <FindBox onPick={setAdding} />
        </section>
      ) : null}
      {w.asks.length ? (
        <section className="script" aria-label="What to ask Copilot">
          <div className="row">
            <h2 className="grow">
              Ask Copilot{' '}
              <small className="muted">
                {plugin ? (
                  <>
                    with{' '}
                    <Link to={`/plugins/${plugin.id}`}>
                      {ready.length > 1 ? `${ready.length} plugins` : plugin.name}
                    </Link>{' '}
                    switched on
                  </>
                ) : (
                  <>once a plugin is in Copilot</>
                )}
              </small>
            </h2>
            {from || rest > 0 ? (
              <button type="button" className="textual small" onClick={() => start(rest > 0 ? from + room : 0)}>
                {rest > 0 ? `${rest} more` : 'Back to the first'}
              </button>
            ) : null}
          </div>
          <ol style={{ counterReset: `ask ${from}` }}>
            {w.asks.slice(from, from + room).map((a) => (
              <li key={a.text}>
                <span className="grow">
                  <span className="clip-2" title={a.text}>
                    {a.text}
                  </span>
                  {a.uses.length ? <small className="muted clip">{a.uses.join(', ')}</small> : null}
                </span>
                {plugin ? (
                  <Link
                    className="btn quiet icon"
                    to={`/show?${new URLSearchParams({ q: a.text, with: answerer(a) })}`}
                    aria-label={`Ask it here: ${a.text}`}
                    title="Ask it here, and see what happens"
                  >
                    <Sparkle16Regular />
                  </Link>
                ) : null}
                <Button
                  kind="quiet"
                  size="icon"
                  aria-label={`Copy: ${a.text}`}
                  title={copied === a.text ? 'Copied' : 'Copy it, to ask in Copilot'}
                  icon={copied === a.text ? <Checkmark16Regular /> : <Copy16Regular />}
                  onClick={() => copy(a.text)}
                />
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <div className="row home-more">
        {plugin ? (
          <>
            <Link className={`chip ${unconnected ? 'on' : ''}`} to="/show?tab=ready">
              <PlugConnected20Regular /> Get ready
            </Link>
            <a
              className={`chip ${unconnected ? '' : 'on'}`}
              href={plugin.shareLink || 'https://m365.cloud.microsoft/cowork'}
              target="_blank"
              rel="noreferrer"
            >
              Open Copilot <Open16Regular />
            </a>
          </>
        ) : null}
        {build && config.demos.public && connections.some((c) => c.demo) ? (
          <button type="button" className="chip" onClick={() => setAsking('restart')}>
            <ArrowCounterclockwise20Regular /> Start again
          </button>
        ) : null}
        {build && connections.length ? (
          <button type="button" className="chip" onClick={() => setAdding('find')}>
            <Add20Regular /> Add a system
          </button>
        ) : null}
        {build ? (
          <button type="button" className="chip" onClick={() => setAsking('edit')}>
            <Edit20Regular /> {w.asks.length ? 'Change it' : 'Add questions'}
          </button>
        ) : null}
      </div>
      {adding ? <AddSystem found={adding === 'find' ? null : adding} onClose={() => setAdding(null)} /> : null}
      {asking === 'restart' ? (
        <RestartDialog workspace={w} connections={connections} onClose={() => setAsking(null)} />
      ) : null}
      {asking === 'edit' ? (
        <EditDialog
          workspace={w}
          onClose={() => setAsking(null)}
          onBuild={(o) => {
            setAsking(null);
            setOrder(o);
          }}
        />
      ) : null}
      {order ? <BuildDialog order={order} onClose={() => setOrder(null)} /> : null}
    </div>
  );
}
