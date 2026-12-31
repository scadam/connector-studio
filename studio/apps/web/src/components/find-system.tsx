import {
  ArrowLeft20Regular,
  Beaker20Regular,
  Checkmark16Filled,
  Code20Regular,
  Globe20Regular,
  Open16Regular,
  PlugConnected20Regular,
  Search20Regular,
  Search24Regular,
  Server20Regular,
} from '@fluentui/react-icons';
import {
  canTake,
  count,
  factsOf,
  findSystems,
  type FoundSystem,
  type FoundWay,
  nameParts,
  needText,
  numberOf,
  SOURCES,
  type SystemEntry,
  systemsOf,
  USE_TEXT,
  type Workspace,
  WorkspaceInput,
} from '@studio/core';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, type RegistryServer } from '../lib/api.ts';
import { choose } from '../lib/chosen.ts';
import { reload, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { AreaIcon, NeedPill } from './area.tsx';
import { AsksDialog, connectTo } from './asks.tsx';
import { Button, Dialog, Paged, PathTile, Pill, standing, Tile, useSheet } from './ui.tsx';

/** One more way than the Studio's own lists have: a server that only the public registry knows. */
type Way = FoundWay | { kind: 'registry'; server: RegistryServer };
export type Found = Omit<FoundSystem, 'ways'> & { ways: Way[] };

const NOTHING: { found: FoundSystem[]; guessed: boolean } = { found: [], guessed: false };
const isAddress = (text: string) => /^https?:\/\//i.test(text) || /^[\w-]+(\.[\w-]+)+(\/|:|$)/.test(text);

/**
 * What somebody may mean, while they type: everything that is connected or in one of the lists. Nobody has checked what
 * the public registry has, so it only helps out when the lists have nothing with that name. The lists are large, so they
 * load with the first letter, or right away with `eager`.
 */
function useFound(text: string, eager = false) {
  const term = text.trim();
  const on = eager || term !== '';
  const lists = useQuery(on ? 'systems' : null, () => import('../lib/systems.ts')).data;
  const more = useQuery(on ? 'connectors' : null, () => import('../lib/connectors.ts')).data;
  const demos = useQuery('demos', api.demos).data;
  const connections = useQuery('overview', api.overview).data?.connections;
  const all = useMemo(
    () =>
      lists && more && demos && connections
        ? systemsOf({
            mcp: lists.MCP.entries,
            api: lists.API.entries,
            connectors: more.CONNECTORS.entries,
            demos,
            connections,
          })
        : null,
    [lists, more, demos, connections],
  );
  const { found, guessed } = useMemo(() => (all && !isAddress(term) ? findSystems(all, term) : NOTHING), [all, term]);
  const [listed, setListed] = useState<{ term: string; servers: RegistryServer[] }>({ term: '', servers: [] });
  const asks = all !== null && term.length > 2 && !isAddress(term) && (guessed || !found.length);
  useEffect(() => {
    if (!asks) return;
    let current = true;
    const timer = setTimeout(() => {
      api
        .registry(term)
        .catch(() => [])
        .then((servers) => current && setListed({ term, servers }));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, asks]);
  const known = new Set(found.flatMap((s) => s.ways.map((w) => ('entry' in w && 'url' in w.entry ? w.entry.url : ''))));
  const others = (asks && listed.term === term ? listed.servers : [])
    .filter((server) => !known.has(server.url))
    .map((server): Found => ({
      key: `registry ${server.name}`,
      name: server.title,
      area: '',
      does: server.description,
      ways: [{ kind: 'registry', server }],
    }));
  return {
    /** Everything, to pick from without a search. Null until it's loaded. */
    all,
    found: found as Found[],
    guessed,
    others,
    busy: on && (!all || (asks && listed.term !== term)),
  };
}

/** How far a system is: in use already, or what the easiest way to it takes. */
function Stand({ of: { ways } }: { of: Found }) {
  const { now } = useWorkspace();
  if (ways.some((w) => w.kind === 'connected' && now?.connections.includes(w.connection.id)))
    return <Pill tone="ok">In this workspace</Pill>;
  const best = ways.find((w) => w.kind === 'registry' || canTake(w));
  switch (best?.kind) {
    case 'connected':
      return <Pill tone="ok">Connected</Pill>;
    case 'mcp':
    case 'api':
      return <NeedPill entry={best.entry} />;
    case 'connector':
      return <Pill tone={best.entry.how === 'compose' ? 'warn' : 'info'}>{USE_TEXT[best.entry.how].label}</Pill>;
    case 'demo':
      return <Pill tone="info">Demo</Pill>;
    case 'registry':
      return <small className="muted">{best.server.publisher}</small>;
    default:
      return <Pill>Not yet possible</Pill>;
  }
}

const FoundRow = ({ of: s, onPick }: { of: Found; onPick: () => void }) => (
  <button type="button" className="found-row" onClick={onPick}>
    <AreaIcon area={s.area || (s.ways[0]?.kind === 'registry' ? '' : 'Connector')} />
    <span className="grow">
      <b className="clip">{s.name}</b>
      <small className="muted clip">{s.does}</small>
    </span>
    <Stand of={s} />
  </button>
);

/** The arrow keys go from the box through its results, and back. */
const byArrows = (e: KeyboardEvent<HTMLFormElement>) => {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (!step) return;
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, .found-row')];
  const next = stops[stops.indexOf(document.activeElement as HTMLElement) + step];
  if (!next) return;
  e.preventDefault();
  next.focus();
};

const ByAddress = ({ term }: { term: string }) => (
  <Link to={`/connect${isAddress(term) ? `?url=${encodeURIComponent(term)}` : ''}`}>connect it by its address</Link>
);

/** The search on Home. A pick shows every way to that system, and which workspace it goes into. */
export function FindBox({ onPick }: { onPick: (found: Found) => void }) {
  const [text, setText] = useState('');
  const [box, open, setOpen] = useSheet<HTMLFormElement>();
  const { found, others, busy } = useFound(text);
  const term = text.trim();
  const [, again] = useState(0);
  useEffect(() => {
    const measure = () => again((n) => n + 1);
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, []);
  // As many rows as fit below the box, so the list never leaves the window.
  const below = window.innerHeight - (box.current?.getBoundingClientRect().bottom ?? 0);
  const room = Math.max(2, Math.min(6, Math.floor((below - 40) / 58)));
  const shown = found.length > room ? found.slice(0, room - 1) : [...found, ...others].slice(0, room);
  const pick = (s: Found) => {
    setOpen(false);
    onPick(s);
  };
  return (
    <form
      ref={box}
      className="connect-box"
      role="search"
      onKeyDown={byArrows}
      onSubmit={(e) => {
        e.preventDefault();
        if (shown[0]) pick(shown[0]);
      }}
    >
      <Search24Regular />
      <input
        aria-label="Find a system"
        placeholder="Find a system, such as Salesforce or SAP"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        autoComplete="off"
        spellCheck={false}
      />
      {term && busy ? <span className="spin" /> : null}
      <Link className="btn ghost" to={`/systems${term ? `?q=${encodeURIComponent(term)}` : ''}`}>
        Browse all
      </Link>
      {open && term && (shown.length || !busy) ? (
        <ul className="found" aria-label="Search results">
          {shown.map((s) => (
            <li key={s.key}>
              <FoundRow of={s} onPick={() => pick(s)} />
            </li>
          ))}
          {found.length > shown.length ? (
            <li className="none">
              <Link className="small" to={`/systems?q=${encodeURIComponent(term)}`}>
                See all {found.length}
              </Link>
            </li>
          ) : null}
          {shown.length ? null : (
            <li className="muted small none">
              {isAddress(term)
                ? 'That is an address, not a name. You can '
                : "We don't know a system with that name. If it has an address, "}
              <ByAddress term={term} />.
            </li>
          )}
        </ul>
      ) : null}
    </form>
  );
}

// ---- From a system to a workspace -----------------------------------------------------------------------------------

const WAY_ICON: Record<Exclude<Way['kind'], 'connected'>, ReactNode> = {
  mcp: <Server20Regular />,
  connector: <PlugConnected20Regular />,
  api: <Code20Regular />,
  demo: <Beaker20Regular />,
  registry: <Globe20Regular />,
};

/** What a way is called, as far as the name of the system doesn't say it already. */
function aside(full: string, name: string): string {
  if (full === name) return '';
  const { system, note } = nameParts(full);
  return system === nameParts(name).system ? note && `: ${note}` : `: ${full}`;
}

const page = (view: string, { name, id }: { name: string; id: string }) =>
  `/systems?${new URLSearchParams({ ...(view ? { view } : {}), q: nameParts(name).system, id })}`;

/** What a way is, what it takes, and where to read more. */
function tell(w: Way, name: string): { title: string; text: string; more: string } {
  switch (w.kind) {
    case 'connected': {
      const { displayName, path } = w.connection;
      return {
        title: `Connected${aside(displayName, name)}`,
        text: `${numberOf(path)}. ${factsOf(w.connection).title}. ${standing(w.connection).label}.`,
        more: `/connections/${w.connection.id}`,
      };
    }
    case 'mcp':
    case 'api': {
      const { label, detail } = needText(w.entry);
      return {
        title: `${w.kind === 'mcp' ? 'MCP server' : 'REST API'}${aside(w.entry.name, name)}`,
        text: `${label}. ${detail}`,
        more: page(w.kind === 'api' ? 'api' : '', w.entry),
      };
    }
    case 'connector':
      return {
        title: `Power Platform connector${aside(w.entry.name, name)}`,
        // The first sentence says what it is. The rest is on the page with the details.
        text: `${USE_TEXT[w.entry.how].label}. ${USE_TEXT[w.entry.how].detail.split(/(?<=\.) /)[0]}`,
        more: page('connectors', w.entry),
      };
    case 'demo':
      return {
        title: 'Demo with made-up data',
        text: `It looks and works like the real one, with ${count(w.demo.reads + w.demo.changes, 'tool')}. Copilot may change everything.`,
        more: `/systems/${w.demo.id}`,
      };
    case 'registry':
      return {
        title: 'MCP server from the public registry',
        text: `${w.server.publisher} listed it there. The Studio hasn't tested it.`,
        more: '',
      };
  }
}

const NEW = 'new';

/** A name for somebody's own workspace that no other one has. */
function freeName(taken: string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  for (let i = 1; ; i++) {
    const name = i > 1 ? `My workspace ${i}` : 'My workspace';
    if (!used.has(name.toLowerCase())) return name;
  }
}

/**
 * Every way to a system, and the workspace that it goes into. Without a system, somebody looks for one first. What is
 * connected goes in right away. Everything else goes in once it's connected.
 */
export function AddSystem({ found, onClose }: { found?: Found | null; onClose: () => void }) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const { all, now } = useWorkspace();
  const [system, setSystem] = useState<Found | null>(found ?? null);
  const [into, setInto] = useState(() => {
    // Systems of one's own don't belong into a ready-made demo, unless somebody is looking at it.
    const own = all.filter((w) => !w.recipe);
    const has = (w: Workspace) =>
      found?.ways.some((x) => x.kind === 'connected' && w.connections.includes(x.connection.id));
    return (now ?? own.findLast((w) => !has(w)) ?? own.at(-1))?.id ?? NEW;
  });
  const [name, setName] = useState(() => freeName(all.map((w) => w.name)));
  const [added, setAdded] = useState(false);
  const [asking, setAsking] = useState<SystemEntry | null>(null);
  const target = all.find((w) => w.id === into) ?? null;
  const build = me.rights.includes('build');
  const unnamed = into === NEW && name.trim().length < 3;

  /** The workspace that somebody picked. A new one is made for it. */
  const settle = async (): Promise<string> => {
    if (into !== NEW) return into;
    const made = await api.createWorkspace(WorkspaceInput.parse({ name }));
    setInto(made.id);
    return made.id;
  };
  const [add, adding] = useAction(async (connection: string) => {
    await api.addToWorkspace(await settle(), [connection]);
    reload('overview');
    setAdded(true);
  });
  const [go, going] = useAction(async (to: string) => {
    choose(await settle());
    reload('overview');
    onClose();
    void navigate(to);
  });

  if (!system) {
    return (
      <Finder
        onPick={(s) => {
          setAdded(false);
          setSystem(s);
        }}
        onClose={onClose}
      />
    );
  }

  const button = (w: Way): ReactNode => {
    const off = unnamed || adding || going;
    switch (w.kind) {
      case 'connected':
        return target?.connections.includes(w.connection.id) ? (
          <span className="row small in-it">
            <Checkmark16Filled /> In it
          </span>
        ) : (
          <Button
            size="compact"
            disabled={off || !into}
            title={into ? '' : 'Choose a workspace first'}
            onClick={() => void add(w.connection.id)}
          >
            Add
          </Button>
        );
      case 'mcp':
      case 'api':
        return canTake(w) ? (
          <Button
            size="compact"
            disabled={off}
            onClick={() => (w.entry.asks ? setAsking(w.entry) : void go(connectTo(w.entry)))}
          >
            Connect
          </Button>
        ) : null;
      case 'connector': {
        const { how, id, server } = w.entry;
        if (!canTake(w)) return null;
        return how === 'plugin' && !server ? (
          <a className="btn compact ghost" href={SOURCES.pluginCatalog.url} target="_blank" rel="noreferrer">
            Find it <Open16Regular />
          </a>
        ) : (
          <Button
            size="compact"
            disabled={off}
            onClick={() => void go(`/connect?connector=${id}&use=${server ? 'server' : 'build'}`)}
          >
            {server ? 'Connect' : 'Build'}
          </Button>
        );
      }
      case 'demo':
        return (
          <Button size="compact" disabled={off} onClick={() => void go(`/systems/${w.demo.id}?create`)}>
            Create
          </Button>
        );
      case 'registry':
        return (
          <Button
            size="compact"
            disabled={off}
            onClick={() => void go(`/connect?${new URLSearchParams({ url: w.server.url, name: w.server.title })}`)}
          >
            Connect
          </Button>
        );
    }
  };

  // Only the customer knows some parts of an address.
  if (asking) {
    return (
      <AsksDialog
        entry={asking}
        asks={asking.asks ?? {}}
        demo={asking.demo}
        onClose={() => setAsking(null)}
        onUse={(answers) => void go(connectTo(asking, answers))}
      />
    );
  }
  return (
    <Dialog
      wide
      title={system.name}
      onClose={onClose}
      foot={
        <>
          <Button kind="quiet" icon={<ArrowLeft20Regular />} onClick={() => setSystem(null)}>
            Another system
          </Button>
          <span className="end">
            {added && target ? (
              <Button
                onClick={() => {
                  choose(target.id);
                  onClose();
                  void navigate('/');
                }}
              >
                Open “{target.name}”
              </Button>
            ) : (
              <Button kind="quiet" onClick={onClose}>
                Close
              </Button>
            )}
          </span>
        </>
      }
    >
      {system.does ? <p className="clip-2">{system.does}</p> : null}
      <div className="ways" style={{ height: `min(${system.ways.length * 74 - 8}px, 100dvh - 330px)` }}>
        <Paged
          label="Ways to connect it"
          items={system.ways}
          height={66}
          gap={8}
          keyOf={(w) =>
            `${w.kind} ${w.kind === 'connected' ? w.connection.id : w.kind === 'demo' ? w.demo.id : w.kind === 'registry' ? w.server.name : w.entry.id}`
          }
          render={(w) => {
            const { title, text, more } = tell(w, system.name);
            return (
              <div className={`item way-to ${w.kind === 'registry' || canTake(w) ? '' : 'off'}`}>
                {w.kind === 'connected' ? (
                  <PathTile path={w.connection.path} size="s" />
                ) : (
                  <Tile size="s">{WAY_ICON[w.kind]}</Tile>
                )}
                <span className="grow">
                  <b className="clip">{title}</b>
                  <small className="muted clip-2">{text}</small>
                </span>
                {more ? (
                  <Link className="small" to={more} onClick={onClose}>
                    Details
                  </Link>
                ) : null}
                {build ? button(w) : null}
              </div>
            );
          }}
        />
      </div>
      {build ? (
        <div className="row into">
          <b>Goes into</b>
          <select className="input" aria-label="Workspace" value={into} onChange={(e) => setInto(e.target.value)}>
            {all.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
            <option value={NEW}>A new workspace</option>
            <option value="">No workspace</option>
          </select>
          {into === NEW ? (
            <input
              className="input"
              aria-label="Name of the new workspace"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          ) : (
            <span className="small muted">
              {added && target
                ? 'It is in there now. A plugin brings it to Copilot.'
                : target
                  ? `It has ${count(target.connections.length, 'system')}.`
                  : 'You find it under Connections.'}
            </span>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}

/**
 * Looks for a system in a box of its own. Before anybody types, it offers what is connected already, but isn't in the
 * workspace. Outside of a workspace, it offers systems that many people know.
 */
function Finder({ onPick, onClose }: { onPick: (found: Found) => void; onClose: () => void }) {
  const { now } = useWorkspace();
  const [text, setText] = useState('');
  const { all, found, others, guessed, busy } = useFound(text, true);
  const term = text.trim();
  const having = (has: (w: FoundWay) => boolean) => (all ?? []).filter((s) => s.ways.some(has)) as Found[];
  const spare = now
    ? having(
        (w) => w.kind === 'connected' && w.connection.state === 'live' && !now.connections.includes(w.connection.id),
      )
    : [];
  const shown = term ? [...found, ...others] : spare.length ? spare : having((w) => w.kind === 'demo');
  return (
    <Dialog
      wide
      title={now ? `Add a system to “${now.name}”` : 'Connect a system'}
      onClose={onClose}
      foot={
        <>
          <Link className="btn quiet" to="/connect" onClick={onClose}>
            I have its address
          </Link>
          <Link className="btn ghost end" to="/systems" onClick={onClose}>
            Browse all systems
          </Link>
        </>
      }
    >
      <form
        className="finder"
        role="search"
        onKeyDown={byArrows}
        onSubmit={(e) => {
          e.preventDefault();
          if (term && shown[0]) onPick(shown[0]);
        }}
      >
        <span className="search">
          <Search20Regular />
          <input
            className="input tall"
            aria-label="Find a system"
            placeholder="Find a system, such as Salesforce or SAP"
            value={text}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
          />
        </span>
        <p className="small muted" role="status">
          {busy && !shown.length ? (
            'Looking in every list'
          ) : !term ? (
            spare.length ? (
              'You have connected these already. Or look for another one.'
            ) : (
              'Some that many people know. Or look for another one.'
            )
          ) : shown.length ? (
            guessed && found.length ? (
              `Nothing is called “${term}”. Did you mean one of these?`
            ) : (
              count(shown.length, 'system')
            )
          ) : (
            <>
              {isAddress(term)
                ? 'That is an address, not a name. You can '
                : "We don't know a system with that name. If it has an address, "}
              <ByAddress term={term} />.
            </>
          )}
        </p>
        <Paged
          label="Systems"
          items={shown}
          height={54}
          gap={2}
          keyOf={(s) => s.key}
          render={(s) => <FoundRow of={s} onPick={() => onPick(s)} />}
          empty={<span />}
        />
      </form>
    </Dialog>
  );
}
