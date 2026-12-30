import { Add16Regular, Add20Regular, ArrowRight16Regular } from '@fluentui/react-icons';
import { type Recipe, RECIPES, type Workspace } from '@studio/core';
import { Link } from 'react-router';
import { useBuilding } from '../lib/building.ts';
import { choose } from '../lib/chosen.ts';
import { count } from '../lib/format.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { AreaIcon } from './area.tsx';
import { areaOf } from './switcher.tsx';
import { Paged } from './ui.tsx';

const TILE = 56;
const GAP = 8;

type Item = { key: string; workspace: Workspace; recipe: null } | { key: string; workspace: null; recipe: Recipe };

/** Every workspace and every ready-made demo, where somebody starts. What has no room is one page further. */
export function WorkspaceTiles() {
  const { me } = useStudio();
  const { all } = useWorkspace();
  const building = useBuilding();
  const build = me.rights.includes('build');
  const items: Item[] = [
    ...all.map((workspace) => ({ key: workspace.id, workspace, recipe: null })),
    ...(build ? RECIPES : [])
      .filter((r) => !all.some((w) => w.recipe === r.id))
      .map((recipe) => ({ key: recipe.id, workspace: null, recipe })),
  ];
  const rows = Math.ceil(items.length / 2);
  const sayOf = (w: Workspace) =>
    building?.state === 'running' && building.workspace?.id === w.id
      ? 'Being created'
      : w.connections.length
        ? `${count(w.connections.length, 'system')}, ${count(w.plugins.length, 'plugin')}`
        : 'Still empty';
  return (
    <section className="home-spaces" aria-label="Workspaces" style={{ flexBasis: 42 + rows * (TILE + GAP) }}>
      <div className="row">
        <h2>Workspaces</h2>
        <small className="muted grow clip">One for each demo, with its own story</small>
        {build ? (
          <Link className="btn ghost compact" to="/workspaces?create=new">
            <Add20Regular /> New workspace
          </Link>
        ) : null}
      </div>
      <Paged
        label="Workspaces"
        items={items}
        height={TILE}
        gap={GAP}
        minWidth={190}
        maxColumns={2}
        keyOf={(i) => i.key}
        empty={<p className="muted small">Nobody has made one yet.</p>}
        render={({ workspace: w, recipe: r }) =>
          w ? (
            <button type="button" className="item space" onClick={() => choose(w.id)}>
              <AreaIcon area={areaOf(w)} />
              <span className="grow">
                <b className="clip-2" title={w.name}>
                  {w.name}
                </b>
                <small className="muted clip">{sayOf(w)}</small>
              </span>
              <ArrowRight16Regular aria-label="Open it" />
            </button>
          ) : (
            <Link className="item space offer" to={`/workspaces?create=${r.id}`} title={r.about}>
              <AreaIcon area={r.area} />
              <span className="grow">
                <b className="clip-2">{r.name}</b>
                <small className="muted clip">Ready-made, {count(r.parts.length, 'system')}</small>
              </span>
              <Add16Regular aria-label="Create it" />
            </Link>
          )
        }
      />
    </section>
  );
}
