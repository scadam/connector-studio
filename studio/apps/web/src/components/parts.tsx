import { AutopilotFace20Regular, Chat20Regular, Code20Regular, Cowork20Regular } from '@fluentui/react-icons';
import { COPILOT_PARTS, type CopilotPart, PATH_FACTS, SOURCES } from '@studio/core';
import { Dialog, StatusPill, Tile } from './ui.tsx';

const ICON = {
  chat: Chat20Regular,
  cowork: Cowork20Regular,
  // The package also has an older one, called Autopilot.
  autopilot: AutopilotFace20Regular,
  code: Code20Regular,
};

export function PartIcon({ part }: { part: CopilotPart['id'] }) {
  const Icon = ICON[part];
  return <Icon />;
}

/** The four parts of Copilot, and what a plugin does in each. */
export function WherePluginsWork({ onClose }: { onClose: () => void }) {
  return (
    <Dialog wider title="One plugin, all of Copilot" onClose={onClose}>
      <p>
        You publish a plugin once. People then find it under Plugins, in each of these four parts of Copilot.{' '}
        <a href={SOURCES.pluginRegistry.url} target="_blank" rel="noreferrer">
          Microsoft's announcement
        </a>
      </p>
      <ul className="copilot-parts">
        {COPILOT_PARTS.map((p) => (
          <li key={p.id}>
            <span className="row">
              <Tile tone="direct" size="s">
                <PartIcon part={p.id} />
              </Tile>
              <span className="grow">
                <h3>{p.name}</h3>
                <small className="muted">“{p.ask}”</small>
              </span>
            </span>
            <p>{p.does}</p>
            <dl className="small">
              <dt>A plugin</dt>
              <dd>{p.plugins}</dd>
              <dt>People need</dt>
              <dd>{p.needs}</dd>
            </dl>
            <span className="row">
              <StatusPill status={p.status} />
              <a className="small" href={p.source.url} target="_blank" rel="noreferrer">
                Source
              </a>
            </span>
          </li>
        ))}
      </ul>
      <p className="small muted">
        Try a plugin in every part that your people use, because they don't all work the same. The path “
        {PATH_FACTS.extended.title}” is made for Cowork: it is Cowork's own environment that joins your network.
      </p>
    </Dialog>
  );
}
