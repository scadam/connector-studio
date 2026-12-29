import { COPILOT_PARTS, PATH_FACTS, PATHS } from '@studio/core';
import type { Right } from '../lib/api.ts';
import { initials } from '../lib/format.ts';
import { CODE, useStudio } from '../lib/studio.ts';
import { PartIcon } from './parts.tsx';
import { Dialog, Note, PathTile, StatusPill, Tile } from './ui.tsx';

const MAY: Record<Right, string> = {
  view: 'look around',
  build: 'connect systems and make plugins',
  approve: 'approve',
  admin: 'set the rules',
};

/** Who is signed in, what this app is and isn't, and what of it Microsoft hasn't released yet. */
export function About({ onClose }: { onClose: () => void }) {
  const { me, config } = useStudio();
  const may = me.rights.map((r) => MAY[r]);
  return (
    <Dialog wide title="About Copilot Connector Studio" onClose={onClose}>
      <div className="row">
        <span className="avatar">{initials(me.name)}</span>
        <span className="grow">
          <b>{me.name}</b> <span className="muted">{me.upn}</span>
          <small className="muted" style={{ display: 'block' }}>
            May {may.length > 1 ? `${may.slice(0, -1).join(', ')} and ${may.at(-1)}` : may[0]}
          </small>
        </span>
      </div>
      <Note tone="info">
        This is a working example, not a Microsoft product. It comes without support, and without a promise that it
        stays as it is.
      </Note>
      <h3>What Microsoft has released</h3>
      <div className="two about-lists">
        <ul className="about-paths" aria-label="Paths to a system">
          {PATHS.map((path) => (
            <li key={path}>
              <PathTile path={path} size="xs" />
              <span className="grow">{PATH_FACTS[path].title}</span>
              <StatusPill status={PATH_FACTS[path].status} />
            </li>
          ))}
        </ul>
        <ul className="about-paths" aria-label="Plugins in the parts of Copilot">
          {COPILOT_PARTS.map((p) => (
            <li key={p.id}>
              <Tile tone="direct" size="xs">
                <PartIcon part={p.id} />
              </Tile>
              <span className="grow">Plugins in {p.name}</span>
              <StatusPill status={p.status} />
            </li>
          ))}
        </ul>
      </div>
      <p className="small muted">
        {config.mode === 'sample'
          ? 'Everything here is made up. Nobody is signed in, and nothing leaves this PC.'
          : 'It runs in your own Azure subscription, and acts as the person who is signed in.'}{' '}
        Version {config.version}.{' '}
        <a href={CODE} target="_blank" rel="noreferrer">
          Get your own from GitHub
        </a>
      </p>
    </Dialog>
  );
}
