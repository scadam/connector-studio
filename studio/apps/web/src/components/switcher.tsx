import { Checkmark16Filled, ChevronDown16Regular, GridDots24Regular } from '@fluentui/react-icons';
import { recipeOf, type Workspace } from '@studio/core';
import { type ReactNode, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api.ts';
import { useBuilding } from '../lib/building.ts';
import { choose } from '../lib/chosen.ts';
import { count } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { AreaIcon } from './area.tsx';
import { useSheet } from './ui.tsx';

/** What people call the view without a workspace. */
export const EVERYTHING = 'All systems';

/** What a workspace is about, for its icon. */
export const areaOf = ({ recipe }: Pick<Workspace, 'recipe'>): string => recipeOf(recipe)?.area ?? 'Your own demo';

/** As many as fit into the list without scrolling. */
const MOST = 8;

/** Below the name of the app: which demo somebody looks at. Choosing another one changes every page. */
export function Switcher() {
  const { all, now } = useWorkspace();
  const overview = useQuery('overview', api.overview).data;
  const building = useBuilding();
  const button = useRef<HTMLButtonElement>(null);
  const [ref, open, setOpen] = useSheet<HTMLDivElement>();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pick = (id: string) => {
    choose(id);
    setOpen(false);
    button.current?.focus();
    // A workspace begins with its story. Whoever is on another page wants to see that page for the other one.
    if (pathname === '/workspaces') void navigate('/');
  };
  const systems = (overview?.connections ?? []).filter((c) => c.state !== 'retired').length;
  const busy = building?.state === 'running';
  const done = building?.tasks.filter((t) => t.state !== 'waiting' && t.state !== 'running').length ?? 0;
  return (
    <div className="switcher" ref={ref}>
      <button
        ref={button}
        type="button"
        className="switcher-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <small>Copilot Connector Studio</small>
        <b>
          <span className="clip">{now?.name ?? EVERYTHING}</span>
          {busy ? <span className="spin" /> : <ChevronDown16Regular />}
        </b>
        <span className="sr">Choose a workspace</span>
      </button>
      {open ? (
        <div className="sheet switcher-sheet">
          {all.slice(0, MOST).map((w) => (
            <Choice key={w.id} on={w.id === now?.id} icon={<AreaIcon area={areaOf(w)} />} onPick={() => pick(w.id)}>
              <b className="clip">{w.name}</b>
              <small className="muted">
                {busy && building?.workspace?.id === w.id
                  ? `Being created, ${done} of ${building.tasks.length}`
                  : `${count(w.connections.length, 'system')}, ${count(w.plugins.length, 'plugin')}`}
              </small>
            </Choice>
          ))}
          <Choice
            on={!now}
            icon={
              <span className="area-icon all">
                <GridDots24Regular style={{ width: 20, height: 20 }} />
              </span>
            }
            onPick={() => pick('')}
          >
            <b>{EVERYTHING}</b>
            <small className="muted">
              {count(systems, 'connection')}, {count(overview?.plugins.length ?? 0, 'plugin')}
            </small>
          </Choice>
          <Link to="/workspaces" className="switcher-more" onClick={() => setOpen(false)}>
            {all.length > MOST ? `All ${all.length} workspaces, or a new one` : 'Workspaces and ready-made demos'}
          </Link>
        </div>
      ) : null}
    </div>
  );
}

const Choice = ({
  on,
  icon,
  onPick,
  children,
}: {
  on: boolean;
  icon: ReactNode;
  onPick: () => void;
  children: ReactNode;
}) => (
  <button type="button" className="switcher-choice" aria-pressed={on} onClick={onPick}>
    {icon}
    <span className="grow">{children}</span>
    {on ? <Checkmark16Filled /> : null}
  </button>
);

/** On a page that leaves something out: which workspace it shows, and the way to see the rest. */
export function OnlyIn({ hidden, one }: { hidden: number; one: string }) {
  const { now } = useWorkspace();
  if (!now) return null;
  return (
    <>
      Only what “{now.name}” uses.{' '}
      {hidden ? (
        <button type="button" className="textual" onClick={() => choose('')}>
          Show {hidden} more {hidden > 1 ? `${one}s` : one}
        </button>
      ) : null}
    </>
  );
}
