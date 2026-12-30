import {
  Box20Regular,
  CheckmarkCircle20Filled,
  Circle20Regular,
  Clock20Regular,
  ErrorCircle20Filled,
  Search20Regular,
} from '@fluentui/react-icons';
import {
  type Connection,
  exampleOf,
  haveOf,
  isInside,
  isOwnGateway,
  leftoversOf,
  nameParts,
  numberOf,
  type Order,
  type Part,
  partKey,
  partName,
  PATH_FACTS,
  pathOf,
  planOf,
  type PlanPart,
  type Plugin,
  pluginFor,
  type Shared,
  takeDown,
  type Task,
  wayLabel,
  waysTo,
  type Workspace,
  WorkspaceInput,
} from '@studio/core';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, type Etag } from '../lib/api.ts';
import { tokenForSystem } from '../lib/auth.ts';
import { client, forgetBuilding, startBuilding, useBuilding, watch } from '../lib/building.ts';
import { choose, chosen } from '../lib/chosen.ts';
import { count } from '../lib/format.ts';
import { messageOf, reload, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useNames, useShared } from '../lib/workspace.ts';
import { AreaIcon } from './area.tsx';
import { isOpen, StartTip } from './start-tip.tsx';
import { Button, Dialog, Field, Loading, Name, Note, Paged, PathTile, Pill, Switch, Tabs } from './ui.tsx';

// ---- From a plan to a workspace -------------------------------------------------------------------------------------

/** Says what is there and what will be made, then shows how it comes together. */
export function BuildDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const building = useBuilding();
  const same = order.id !== undefined && building?.workspace?.id === order.id;
  const mine = building && (same || building.order.name === order.name);
  useEffect(() => watch(), []);
  const close = () => {
    forgetBuilding();
    onClose();
  };
  return mine ? <Progress onClose={close} /> : <Plan order={order} onClose={onClose} />;
}

function Plan({ order, onClose }: { order: Order; onClose: () => void }) {
  const shared = useShared();
  const building = useBuilding();
  const pc = useQuery('overview', api.overview, 15_000).data?.helper;
  const [parts, setParts] = useState(order.parts);
  if (!shared) return null;
  const possible = parts.filter((p) => p.have || !p.why);
  const fresh = possible.filter((p) => !p.have).length;
  const plugins = order.plugins.length + (order.each ? possible.filter((p) => !exampleOf(p.system)).length : 0);
  const busy = building?.state === 'running';
  const most = parts.length > 12;
  return (
    <Dialog
      {...(most ? { wider: true } : { wide: true })}
      title={`${order.id ? 'Complete' : 'Create'} “${order.name}”`}
      onClose={onClose}
      foot={
        <>
          <span className="small muted">
            {!fresh
              ? 'You have all of its systems already. Nothing is copied.'
              : fresh < possible.length
                ? `${count(fresh, 'system')} will be new. The others are used again, not copied.`
                : 'Everything here will be new. Your next workspaces can use it too.'}
          </span>
          <span className="end">
            <Button kind="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy || !possible.length} onClick={() => startBuilding({ ...order, parts })}>
              {order.id ? 'Add what is missing' : 'Create it'}
            </Button>
          </span>
        </>
      }
    >
      {order.about ? <p>{order.about}</p> : null}
      <ul className={`plan ${most ? 'most' : parts.length > 5 ? 'many' : ''}`} aria-label="Systems">
        {parts.map((p, i) => (
          <PlanRow
            key={p.key}
            part={p}
            shared={shared}
            onWay={(way) => setParts((all) => all.map((x, n) => (n === i ? { ...x, ...way } : x)))}
          />
        ))}
      </ul>
      {plugins ? (
        <p className="row small">
          <Box20Regular />
          <span>
            {plugins > 1
              ? `${plugins} plugins for Copilot, shared with you alone.`
              : `One plugin for Copilot, “${order.plugins[0]?.name}”, shared with you alone.`}{' '}
            <span className="muted">
              {isOpen(pc) ? `WIQD on ${pc!.machine} brings it there, in a few minutes.` : ''}
            </span>
          </span>
        </p>
      ) : null}
      {busy ? (
        <Note>“{building.order.name}” is being created. This one can follow after that.</Note>
      ) : plugins && !isOpen(pc) ? (
        <Note tone="warn">
          The Start-Studio window on your PC is closed. Until somebody opens it, whatever needs WIQD waits in line.{' '}
          <StartTip />
        </Note>
      ) : null}
    </Dialog>
  );
}

function PlanRow({ part: p, shared, onWay }: { part: PlanPart; shared: Shared; onWay: (way: Part) => void }) {
  const ways = p.have || p.exact || p.why ? [] : waysTo(p.system, shared);
  const keyOf = (w: Part) => `${w.path} ${partKey({ ...w, exact: true })}`;
  const at = ways.findIndex((w) => keyOf(w) === keyOf(p));
  const { system, note } = nameParts(p.have?.displayName ?? partName(p, p.name));
  return (
    <li className={p.why && !p.have ? 'off' : ''}>
      <PathTile path={p.have?.path ?? pathOf(p, shared)} size="s" />
      <span className="grow">
        <b className="clip">{system}</b>
        {p.why && !p.have ? (
          <small className="muted clip-2" title={p.why}>
            {p.why}
          </small>
        ) : note ? (
          <small className="muted clip">{note}</small>
        ) : null}
      </span>
      {ways.length > 1 ? (
        <select
          className="input way"
          aria-label={`Path to ${p.name}`}
          value={Math.max(at, 0)}
          onChange={(e) => {
            // What the way before had, such as another gateway, mustn't stay.
            const none = { inside: false, apim: false, vendor: undefined, registered: false };
            onWay({ ...none, ...ways[Number(e.target.value)]! });
          }}
        >
          {ways.map((w, i) => {
            const path = pathOf(w, shared);
            return (
              <option key={keyOf(w)} value={i}>
                {numberOf(path)}. {path === 'direct' ? PATH_FACTS[path].short : wayLabel(w)}
              </option>
            );
          })}
        </select>
      ) : null}
      {p.have ? <Pill tone="ok">You have it</Pill> : p.why ? <Pill>Left out</Pill> : <Pill tone="info">New</Pill>}
    </li>
  );
}

const STATE_ICON: Record<Task['state'], ReactNode> = {
  waiting: <Circle20Regular className="muted" />,
  running: <span className="spin" />,
  done: <CheckmarkCircle20Filled color="#1f8a4d" />,
  skipped: <Clock20Regular color="#b86e00" />,
  failed: <ErrorCircle20Filled color="var(--stop)" />,
};

function Progress({ onClose }: { onClose: () => void }) {
  const { order, tasks, workspace, state, error } = useBuilding()!;
  const navigate = useNavigate();
  const running = state === 'running';
  const open = tasks.filter((t) => t.state === 'failed' || t.state === 'skipped').length;
  const plugin = tasks.find((t) => t.kind === 'plugin' && t.state === 'done');
  const show = (page: string) => {
    if (workspace) choose(workspace.id);
    onClose();
    void navigate(page);
  };
  const many = tasks.length > 12;
  return (
    <Dialog
      {...(many ? { wider: true } : { wide: true })}
      title={running ? `Creating “${order.name}”` : state === 'failed' ? order.name : `“${order.name}” is ready`}
      onClose={onClose}
      foot={
        running ? (
          <span className="small muted">It goes on if you close this box, for as long as this window stays open.</span>
        ) : (
          <>
            <span className="small muted">
              {open
                ? `${count(open, 'thing')} still ${open > 1 ? 'need' : 'needs'} something. You can add what is missing at any time.`
                : plugin
                  ? 'Next, connect your account, so that Copilot can use it.'
                  : ''}
            </span>
            <span className="end">
              <Button kind="quiet" onClick={onClose}>
                Close
              </Button>
              {workspace ? (
                <Button kind={plugin ? 'ghost' : ''} onClick={() => show('/')}>
                  Look at it
                </Button>
              ) : null}
              {workspace && plugin ? <Button onClick={() => show('/show?view=ready')}>Get ready</Button> : null}
            </span>
          </>
        )
      }
    >
      {error ? <Note tone="stop">{error}</Note> : null}
      {tasks.length ? (
        <ol className={`tasks ${many ? 'many' : ''}`} aria-live="polite">
          {tasks.map((t) => (
            <li key={t.id} className={t.state}>
              {STATE_ICON[t.state]}
              <span className="grow">
                <b className="clip" title={t.name}>
                  {t.kind === 'plugin' ? `Plugin: ${t.name}` : <Name of={t.name} />}
                </b>
                <small className="muted clip" title={t.detail}>
                  {t.detail || (t.state === 'waiting' ? 'Waits its turn' : '')}
                </small>
              </span>
            </li>
          ))}
        </ol>
      ) : error ? null : (
        <Loading label="Looking at what is there" />
      )}
    </Dialog>
  );
}

// ---- A workspace of one's own ---------------------------------------------------------------------------------------

/** Something that a workspace can hold: a connection that exists, or a demo system that nobody has connected yet. */
interface Choice {
  id: string;
  name: string;
  sub: string;
  icon: ReactNode;
  connection?: Connection;
}

/**
 * Puts a workspace together, or changes one. What it holds is picked from one list, whether it exists already or not.
 * When something has to be made for it, the plan follows.
 */
export function EditDialog({
  workspace,
  onClose,
  onBuild,
}: {
  workspace?: Etag<Workspace>;
  onClose: () => void;
  /** Called with what is still to be made. */
  onBuild: (order: Order) => void;
}) {
  const overview = useQuery('overview', api.overview).data;
  const demos = useQuery('demos', api.demos).data;
  const shared = useShared();
  const names = useNames();
  const [name, setName] = useState(workspace?.name ?? '');
  const [about, setAbout] = useState(workspace?.about ?? '');
  const [asks, setAsks] = useState(workspace?.asks.map((a) => a.text).join('\n') ?? '');
  const [picked, setPicked] = useState(
    () => new Set([...(workspace?.connections ?? []), ...(workspace?.plugins ?? [])]),
  );
  const [bundle, setBundle] = useState(true);
  const [tab, setTab] = useState<'systems' | 'plugins'>('systems');
  const [find, setFind] = useState('');

  const connections = useMemo(
    () => (overview?.connections ?? []).filter((c) => c.state !== 'retired' || workspace?.connections.includes(c.id)),
    [overview, workspace],
  );
  const choices = useMemo<Choice[]>(() => {
    const missing = (demos ?? []).filter((d) => !haveOf({ system: d.id, path: 'registered' }, connections));
    return [
      ...connections.map((c) => ({
        id: c.id,
        name: c.displayName,
        sub: `${numberOf(c.path)}. ${PATH_FACTS[c.path].title}${isOwnGateway(c.path) && isInside(c) ? ', private' : ''}`,
        icon: <PathTile path={c.path} size="s" />,
        connection: c,
      })),
      ...missing.map((d) => ({
        id: d.id,
        name: d.product,
        sub: 'A demo system that you can add',
        icon: <AreaIcon area={d.area} />,
      })),
    ].sort((a, b) => Number(picked.has(b.id)) - Number(picked.has(a.id)) || a.name.localeCompare(b.name));
    // The order stays while somebody picks, so nothing jumps away under the pointer.
  }, [connections, demos]);
  const plugins = overview?.plugins ?? [];
  const term = find.trim().toLowerCase();
  const matches = (text: string) => !term || text.toLowerCase().includes(term);
  const chosenOnes = choices.filter((c) => picked.has(c.id));
  const fresh = chosenOnes.filter((c) => !c.connection);
  const toggle = (id: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const input = {
    name: name.trim(),
    about: about.trim(),
    recipe: workspace?.recipe ?? '',
    connections: chosenOnes.flatMap((c) => (c.connection ? [c.id] : [])),
    plugins: plugins.filter((p) => picked.has(p.id)).map((p) => p.id),
    asks: asks
      .split('\n')
      .map((text) => text.trim())
      .filter(Boolean)
      .slice(0, 8)
      .map((text) => workspace?.asks.find((a) => a.text === text) ?? { text, uses: [] }),
  };
  const problem = WorkspaceInput.safeParse(input).error?.issues[0]?.message ?? '';
  const makes = fresh.length > 0 || (!workspace && bundle && chosenOnes.length > 0);

  const [save, saving] = useAction(async () => {
    if (!workspace && makes) return next();
    const saved = workspace
      ? await api.updateWorkspace(workspace.id, { ...input, ...(workspace.etag ? { etag: workspace.etag } : {}) })
      : await api.createWorkspace(input);
    reload('overview');
    if (fresh.length) return next(saved.id);
    if (!workspace) choose(saved.id);
    onClose();
  });
  /** Hands over what has to be made. Connections that exist go along, so that the plugin can use them. */
  const next = (id?: string) => {
    if (!shared) return;
    const parts: PlanPart[] = [
      ...(id
        ? []
        : chosenOnes.flatMap(({ connection: c }) =>
            c ? [{ system: c.id, path: c.path, key: c.id, name: c.displayName, have: c, why: '' }] : [],
          )),
      ...planOf(
        fresh.map((f) => ({ system: f.id, path: 'registered' as const })),
        { connections, shared, names },
      ),
    ];
    onBuild({
      ...(id ? { id } : {}),
      ...input,
      parts,
      plugins: !id && bundle ? [pluginFor(input.name, input.about, parts)] : [],
      each: false,
    });
  };

  if (!overview || !demos || !shared) return null;
  return (
    <Dialog
      wider
      title={workspace ? `Change “${workspace.name}”` : 'New workspace'}
      onClose={onClose}
      foot={
        <>
          {workspace ? null : (
            <label className="row small">
              <Switch label="One plugin for all of it" on={bundle} onChange={setBundle} />
              Make one plugin for all of it
            </label>
          )}
          <span className="end">
            <Button kind="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button busy={saving} disabled={Boolean(problem) || chosenOnes.length > 10} onClick={() => void save()}>
              {makes ? 'Next' : workspace ? 'Save' : 'Create it'}
            </Button>
          </span>
        </>
      }
    >
      <div className="workspace-form">
        <div className="stack">
          <Field label="Name">
            <input
              className="input"
              maxLength={40}
              value={name}
              placeholder="For example: Month end in finance"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="What it shows">
            <textarea
              className="input"
              rows={3}
              maxLength={240}
              value={about}
              placeholder="One or two sentences for whoever gives the demo"
              onChange={(e) => setAbout(e.target.value)}
            />
          </Field>
          <Field label="What to ask Copilot" hint="One question on each line, in the order of the demo. At most eight.">
            <textarea
              className="input asks-input"
              value={asks}
              spellCheck={false}
              placeholder={'What is waiting for my approval?\nWhy is this order late?'}
              onChange={(e) => setAsks(e.target.value)}
            />
          </Field>
        </div>
        <div className="workspace-picks">
          <div className="row">
            {workspace ? (
              <Tabs
                label="What it holds"
                value={tab}
                onChange={setTab}
                options={[
                  { id: 'systems', label: 'Systems', count: chosenOnes.length },
                  { id: 'plugins', label: 'Plugins', count: input.plugins.length },
                ]}
              />
            ) : (
              <h3 className="grow">Systems{chosenOnes.length ? `: ${chosenOnes.length}` : ''}</h3>
            )}
            <span className="search">
              <Search20Regular />
              <input
                className="input"
                aria-label="Find one"
                placeholder="Find"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
            </span>
          </div>
          {tab === 'systems' ? (
            <Paged
              label="Systems"
              items={choices.filter((c) => matches(`${c.name} ${c.sub}`))}
              height={50}
              minWidth={270}
              maxColumns={2}
              gap={6}
              keyOf={(c) => c.id}
              empty={<p className="muted small">Nothing matches.</p>}
              render={(c) => (
                <Pick on={picked.has(c.id)} icon={c.icon} name={c.name} sub={c.sub} onToggle={() => toggle(c.id)} />
              )}
            />
          ) : (
            <Paged
              label="Plugins"
              items={plugins.filter((p) => matches(p.name))}
              height={50}
              minWidth={270}
              maxColumns={2}
              gap={6}
              keyOf={(p) => p.id}
              empty={<p className="muted small">Nothing matches.</p>}
              render={(p) => (
                <Pick
                  on={picked.has(p.id)}
                  icon={<Box20Regular />}
                  name={p.name}
                  sub={p.summary}
                  onToggle={() => toggle(p.id)}
                />
              )}
            />
          )}
          {chosenOnes.length > 10 ? <Note tone="warn">A plugin can hold 10 systems. Choose fewer.</Note> : null}
        </div>
      </div>
    </Dialog>
  );
}

const Pick = ({
  on,
  icon,
  name,
  sub,
  onToggle,
}: {
  on: boolean;
  icon: ReactNode;
  name: string;
  sub: string;
  onToggle: () => void;
}) => (
  <button type="button" role="checkbox" aria-checked={on} className="item pick" onClick={onToggle}>
    {icon}
    <span className="grow">
      <b className="clip">
        <Name of={name} />
      </b>
      <small className="muted clip">{sub}</small>
    </span>
    {on ? <CheckmarkCircle20Filled color="var(--link)" /> : <Circle20Regular className="muted" />}
  </button>
);

// ---- Before the next demo, and after the last one -------------------------------------------------------------------

/** Puts the records of all demo systems in a workspace back to the start. */
export function RestartDialog({
  workspace,
  connections,
  onClose,
}: {
  workspace: Workspace;
  connections: Connection[];
  onClose: () => void;
}) {
  const { config } = useStudio();
  const names = useNames();
  const systems = [...new Set(connections.flatMap((c) => (c.demo ? [c.demo] : [])))];
  const [restart, busy] = useAction(async () => {
    const token = await tokenForSystem(config.demos.scope);
    await Promise.all(systems.map((id) => api.resetDemo(id, token)));
    onClose();
  }, `“${workspace.name}” starts from the beginning.`);
  return (
    <Dialog
      title="Start the story again?"
      onClose={onClose}
      foot={
        <span className="end">
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={busy} onClick={() => void restart()}>
            Start again
          </Button>
        </span>
      }
    >
      <p>
        Every record in {systems.map((id) => names.get(id) ?? id).join(', ')} goes back to how it was, and the dates
        count from today. Do this before each demo.
      </p>
      <p className="small muted">The records are shared. So they start again in every workspace, and for everybody.</p>
    </Dialog>
  );
}

/** Takes a workspace away. What it brought can go too, as far as nothing else needs it. */
export function RemoveDialog({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const overview = useQuery('overview', api.overview).data;
  const [also, setAlso] = useState(false);
  const [detail, setDetail] = useState('');
  const [problem, setProblem] = useState('');
  const [remove, busy] = useAction(async () => {
    setProblem('');
    try {
      await takeDown(client, workspace, also ? goes : { connections: [], plugins: [] }, setDetail);
    } catch (error) {
      setProblem(messageOf(error));
      return;
    } finally {
      reload('overview', 'connections', 'plugins');
    }
    if (chosen() === workspace.id) choose('');
    onClose();
  });
  if (!overview) return null;
  const goes: { connections: Connection[]; plugins: Plugin[] } = leftoversOf(workspace, overview);
  const all = [...goes.plugins.map((p) => p.name), ...goes.connections.map((c) => c.displayName)];
  return (
    <Dialog
      title={`Remove “${workspace.name}”?`}
      onClose={onClose}
      foot={
        <>
          {busy && detail ? <span className="small muted clip">Removing {detail}</span> : null}
          <span className="end">
            <Button kind="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button kind="danger" busy={busy} onClick={() => void remove()}>
              {also ? 'Remove all of it' : 'Remove the workspace'}
            </Button>
          </span>
        </>
      }
    >
      <p>Only the workspace goes: its name, its story and its questions. The systems and plugins stay.</p>
      {all.length ? (
        <>
          <label className="row">
            <Switch label="Also remove what was made for it" on={also} onChange={setAlso} disabled={busy} />
            <span>
              Also remove {count(goes.connections.length, 'connection')} and {count(goes.plugins.length, 'plugin')} that
              were made for it
            </span>
          </label>
          <p className="small muted clip-4" title={all.join('\n')}>
            {all.join(', ')}. What another workspace or plugin uses isn't in this list, and stays.
          </p>
        </>
      ) : null}
      {problem ? <Note tone="stop">{problem}</Note> : null}
    </Dialog>
  );
}
