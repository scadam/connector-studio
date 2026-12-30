import {
  Add20Regular,
  ArrowCounterclockwise20Regular,
  Checkmark16Filled,
  Delete20Regular,
  Edit20Regular,
  Link20Regular,
  Subtract16Regular,
} from '@fluentui/react-icons';
import {
  type Connection,
  nameParts,
  type Order,
  orderFor,
  PATHS,
  planOf,
  type Recipe,
  recipeOf,
  RECIPES,
  type Shared,
  type Workspace,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AreaIcon } from '../components/area.tsx';
import { areaOf } from '../components/switcher.tsx';
import { toast } from '../components/toast.tsx';
import { Button, Empty, Loading, Menu, Note, Paged, PathTile, Pill, Tabs, type Tone } from '../components/ui.tsx';
import { BuildDialog, EditDialog, RemoveDialog, RestartDialog } from '../components/workspace-dialogs.tsx';
import { api, type Etag } from '../lib/api.ts';
import { useBuilding } from '../lib/building.ts';
import { choose } from '../lib/chosen.ts';
import { count } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useWiqd } from '../components/wiqd.tsx';
import { useStudio } from '../lib/studio.ts';
import { useNames, useShared, useWorkspace } from '../lib/workspace.ts';

type Item = Etag<Workspace>;
type Asking =
  | { kind: 'build'; order: Order }
  | { kind: 'edit'; workspace?: Item }
  | { kind: 'restart' | 'remove'; workspace: Item };

/** One card: a workspace that exists, or a ready-made demo that nobody has created yet. */
type Card =
  { key: string; workspace: Item; recipe: Recipe | undefined } | { key: string; workspace: null; recipe: Recipe };

/** Every workspace, the ready-made demos that somebody can still create, and what all of them share. */
export function Workspaces() {
  const { me } = useStudio();
  const { all, now } = useWorkspace();
  const overview = useQuery('overview', api.overview, 15_000);
  const shared = useShared();
  const names = useNames();
  const [params, setParams] = useSearchParams();
  const [asked, setAsking] = useState<Asking | null>(null);
  const view = (['ready', 'own'] as const).find((v) => v === params.get('view')) ?? 'all';
  const turnTo = (key: string, value: string) =>
    setParams(
      (was) => {
        if (value) was.set(key, value);
        else was.delete(key);
        return was;
      },
      { replace: true },
    );
  const build = me.rights.includes('build');
  if (overview.error && !overview.data) return <Note tone="stop">{overview.error.message}</Note>;
  if (!overview.data || !shared || !names.size) return <Loading />;
  const { connections } = overview.data;
  const orderOf = (recipe: Recipe, workspace: Item | null): Order => ({
    ...(workspace ? { id: workspace.id } : {}),
    ...orderFor(recipe, planOf(recipe.parts, { connections, shared, names }), names),
    ...(workspace ? { name: workspace.name } : {}),
  });
  const cards: Card[] = [
    ...all.map((w) => ({ key: w.id, workspace: w, recipe: recipeOf(w.recipe) })),
    ...RECIPES.filter((r) => !all.some((w) => w.recipe === r.id)).map((r) => ({
      key: r.id,
      workspace: null,
      recipe: r,
    })),
  ];
  const ready = cards.filter((c) => c.recipe);
  const own = cards.filter((c) => !c.recipe);
  // A link can ask for one of the ready-made demos, or for a new workspace.
  const create = build ? (params.get('create') ?? '') : '';
  const link = recipeOf(create);
  const asking: Asking | null =
    asked ??
    (link
      ? { kind: 'build', order: orderOf(link, all.find((w) => w.recipe === link.id) ?? null) }
      : create === 'new'
        ? { kind: 'edit' }
        : null);
  const close = () => {
    setAsking(null);
    if (create) turnTo('create', '');
  };
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Workspaces</h1>
        <Tabs
          label="Which ones"
          value={view}
          onChange={(v) => turnTo('view', v === 'all' ? '' : v)}
          options={[
            { id: 'all', label: 'All' },
            { id: 'ready', label: 'Ready-made demos', count: ready.length },
            { id: 'own', label: 'Your own', count: own.length },
          ]}
        />
        <span className="end">
          {build ? (
            <Button icon={<Add20Regular />} onClick={() => setAsking({ kind: 'edit' })}>
              New workspace
            </Button>
          ) : null}
        </span>
        <p className="purpose muted">
          One for each demo, with its own systems, plugins and questions. Create a ready-made one, or put your own
          together. Nothing in it is a copy, so several can use the same system.
        </p>
      </header>
      <div className="workspaces">
        <Paged
          key={view}
          label="Workspaces"
          items={view === 'own' ? own : view === 'ready' ? ready : cards}
          empty={
            <Empty
              title="None of your own yet"
              action={build ? <Button onClick={() => setAsking({ kind: 'edit' })}>New workspace</Button> : undefined}
            >
              Put one together from the systems that you need.
            </Empty>
          }
          height={172}
          minWidth={330}
          maxColumns={4}
          gap={14}
          stretch={268}
          keyOf={(c) => c.key}
          render={({ workspace, recipe }) =>
            workspace ? (
              <Mine
                workspace={workspace}
                order={recipe ? orderOf(recipe, workspace) : null}
                connections={connections.filter((c) => workspace.connections.includes(c.id))}
                chosen={workspace.id === now?.id}
                onAsk={setAsking}
              />
            ) : (
              <Ready order={orderOf(recipe, null)} area={recipe.area} onAsk={build ? setAsking : null} />
            )
          }
        />
        <SharedRow shared={shared} />
      </div>
      {asking?.kind === 'build' ? <BuildDialog order={asking.order} onClose={close} /> : null}
      {asking?.kind === 'edit' ? (
        <EditDialog
          {...(asking.workspace ? { workspace: asking.workspace } : {})}
          onClose={close}
          onBuild={(order) => setAsking({ kind: 'build', order })}
        />
      ) : null}
      {asking?.kind === 'restart' ? (
        <RestartDialog
          workspace={asking.workspace}
          connections={connections.filter((c) => asking.workspace.connections.includes(c.id))}
          onClose={close}
        />
      ) : null}
      {asking?.kind === 'remove' ? <RemoveDialog workspace={asking.workspace} onClose={close} /> : null}
    </div>
  );
}

/** The systems of a card as one line of names, without what only sets two connections apart. */
const namesOf = (all: string[]) => [...new Set(all.map((n) => nameParts(n).system))].join(', ');

/** What a demo is about. A card with room to spare also has its first question. */
const Words = ({ about, ask }: { about: string; ask: string | undefined }) => (
  <div className="card-words">
    <p className="clip-2 card-text">{about}</p>
    {ask ? <p className="clip-2 card-ask">“{ask}”</p> : null}
  </div>
);

function Mine({
  workspace: w,
  order,
  connections,
  chosen,
  onAsk,
}: {
  workspace: Item;
  /** What its ready-made demo still needs. Null for one that somebody put together. */
  order: Order | null;
  connections: Connection[];
  chosen: boolean;
  onAsk: (a: Asking) => void;
}) {
  const { me, config } = useStudio();
  const building = useBuilding();
  const navigate = useNavigate();
  const live = connections.filter((c) => c.state === 'live').length;
  const missing = order?.parts.filter((p) => !p.why && !(p.have && w.connections.includes(p.have.id))).length ?? 0;
  const busy = building?.state === 'running' && building.workspace?.id === w.id;
  const [text, tone]: [string, Tone] = busy
    ? ['Being created', 'info']
    : missing
      ? [`${count(missing, 'system')} missing`, 'warn']
      : live < connections.length
        ? [`${live} of ${connections.length} live`, 'warn']
        : connections.length
          ? ['Ready', 'ok']
          : ['Empty', ''];
  const open = () => {
    choose(w.id);
    void navigate('/');
  };
  const share = () =>
    void navigator.clipboard
      .writeText(`${location.origin}/?workspace=${w.id}`)
      .then(() => toast('ok', 'Link copied. It opens the Studio with this workspace.'));
  return (
    <article className={`card workspace-card ${chosen ? 'on' : ''}`} aria-label={w.name}>
      <div className="row">
        <AreaIcon area={areaOf(w)} />
        <h2 className="clip grow" title={w.name}>
          {w.name}
        </h2>
        <Menu label={`More for ${w.name}`}>
          <button type="button" onClick={share}>
            <Link20Regular /> Copy a link to it
          </button>
          {me.rights.includes('build') ? (
            <>
              {config.demos.public && connections.some((c) => c.demo) ? (
                <button type="button" onClick={() => onAsk({ kind: 'restart', workspace: w })}>
                  <ArrowCounterclockwise20Regular /> Start the story again
                </button>
              ) : null}
              <button type="button" onClick={() => onAsk({ kind: 'edit', workspace: w })}>
                <Edit20Regular /> Change it
              </button>
              <button type="button" onClick={() => onAsk({ kind: 'remove', workspace: w })}>
                <Delete20Regular /> Remove it
              </button>
            </>
          ) : null}
        </Menu>
      </div>
      <Words about={w.about || 'No description yet.'} ask={w.asks[0]?.text} />
      <div className="uses">
        {PATHS.filter((p) => connections.some((c) => c.path === p)).map((p) => (
          <PathTile key={p} path={p} size="xs" />
        ))}
        <span className="small muted clip" title={connections.map((c) => c.displayName).join('\n')}>
          {namesOf(connections.map((c) => c.displayName)) || 'No systems yet'}
        </span>
      </div>
      <div className="row card-foot">
        <Pill tone={tone}>{text}</Pill>
        {(missing || busy) && order && me.rights.includes('build') ? (
          <Button size="compact" kind="ghost" onClick={() => onAsk({ kind: 'build', order })}>
            {busy ? 'See how far' : 'Complete it'}
          </Button>
        ) : (
          <Button size="compact" kind={chosen ? 'quiet' : ''} onClick={open}>
            {chosen ? 'Back to it' : 'Open'}
          </Button>
        )}
      </div>
    </article>
  );
}

function Ready({ order, area, onAsk }: { order: Order; area: string; onAsk: ((a: Asking) => void) | null }) {
  const building = useBuilding();
  const possible = order.parts.filter((p) => !p.why);
  const have = possible.filter((p) => p.have).length;
  const busy = building?.state === 'running' && building.order.name === order.name;
  return (
    <article className="card workspace-card ready" aria-label={order.name}>
      <div className="row">
        <AreaIcon area={area} />
        <h2 className="clip grow" title={order.name}>
          {order.name}
        </h2>
      </div>
      <Words about={order.about} ask={order.asks[0]?.text} />
      <div className="uses">
        <span className="small muted clip" title={order.parts.map((p) => p.name).join('\n')}>
          {namesOf(order.parts.map((p) => p.name))}
        </span>
      </div>
      <div className="row card-foot">
        <span className="small muted clip">
          {!possible.length
            ? order.parts[0]!.why
            : have
              ? `You have ${have} of ${count(possible.length, 'system')}`
              : `Ready-made, ${count(possible.length, 'system')}`}
        </span>
        {onAsk ? (
          <Button size="compact" disabled={!possible.length} onClick={() => onAsk({ kind: 'build', order })}>
            {busy ? 'See how far' : 'Create'}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

/** What is there once for everybody. Setup makes these, never a workspace. */
function SharedRow({ shared }: { shared: Shared }) {
  const { deployment, ready } = useWiqd();
  const things: { on: boolean; label: ReactNode; title: string }[] = [
    {
      on: shared.gateway !== null,
      label: 'Azure AI Gateway',
      title: !shared.gateway
        ? 'Setup can create one.'
        : shared.gateway.registered
          ? 'Registered in Agent 365.'
          : 'Not registered in Agent 365.',
    },
    {
      on: shared.apim,
      label: 'API Management',
      title: shared.apim ? "A second gateway, which Agent 365 doesn't know." : 'Setup can add it.',
    },
    {
      on: shared.managed || shared.agent365,
      label: "Microsoft's gateway",
      title:
        [shared.managed ? 'WIQD can connect systems to it.' : '', shared.agent365 ? 'Agent 365 can build servers.' : '']
          .filter(Boolean)
          .join(' ') || 'Setup can switch it on.',
    },
    {
      on: shared.internet,
      label: 'Demo systems',
      title: shared.internet ? '17 systems with made-up data.' : 'Setup can add them.',
    },
    {
      on: shared.network,
      label: 'Private network',
      title: shared.network ? 'With a private copy of each demo system.' : 'Setup can add it.',
    },
    {
      on: shared.joined,
      label: 'Joined to Cowork',
      title: shared.joined ? "Cowork's environment reaches into your network." : 'Setup can do that.',
    },
    {
      on: ready,
      label: ready ? 'WIQD' : <Link to="/settings">Give WIQD its sign-in</Link>,
      title: ready
        ? `Deploys plugins as ${deployment?.account}.`
        : 'It deploys the plugins, and needs a sign-in of its own.',
    },
  ];
  return (
    <section className="card shared-row" aria-label="What all workspaces share">
      <b>There once, for all of them:</b>
      {things.map((t, i) => (
        <span key={i} className={t.on ? 'on' : 'off'} title={t.title}>
          {t.on ? <Checkmark16Filled aria-label="Yes" /> : <Subtract16Regular aria-label="Not yet" />}
          {t.label}
        </span>
      ))}
    </section>
  );
}
