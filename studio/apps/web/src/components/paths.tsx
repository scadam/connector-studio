import {
  CheckmarkCircle16Filled,
  LockClosed16Filled,
  Router24Regular,
  Server24Regular,
  Sparkle24Regular,
} from '@fluentui/react-icons';
import { isManaged, isOwnGateway, type PathId } from '@studio/core';
import type { ReactNode } from 'react';
import { Tile } from './ui.tsx';

/** A path in small: who is between Copilot and the system, and what the customer's own network holds. The words stand next to it. */
export function PathPicture({
  path,
  inside = false,
  made = false,
}: {
  path: PathId;
  inside?: boolean;
  /** Whether WIQD makes the connection. Then it is another service of Microsoft's that stands in between. */
  made?: boolean;
}) {
  const between = isOwnGateway(path) ? 'Your gateway' : !isManaged(path) ? '' : made ? 'Microsoft' : 'Agent 365';
  const gateway = between ? (
    <Stop tone={path} name={between} known={path === 'registered'}>
      <Router24Regular />
    </Stop>
  ) : null;
  const system = (
    <Stop tone="private" name="System">
      <Server24Regular />
    </Stop>
  );
  return (
    <span className={`path-picture ${path}`} aria-hidden="true">
      <Stop tone="direct" name="Copilot">
        <Sparkle24Regular />
      </Stop>
      <i className="way" />
      {path === 'extended' ? (
        <Fence>
          {gateway}
          <i className="way" />
          {system}
        </Fence>
      ) : (
        <>
          {gateway}
          {gateway ? <i className="way" /> : null}
          {inside ? <Fence>{system}</Fence> : system}
        </>
      )}
    </span>
  );
}

const Stop = ({
  tone,
  name,
  known = false,
  children,
}: {
  tone: string;
  name: string;
  /** Registered in Agent 365. */
  known?: boolean;
  children: ReactNode;
}) => (
  <span className="path-stop">
    <Tile tone={tone} size="xs">
      {children}
      {known ? <CheckmarkCircle16Filled className="known" /> : null}
    </Tile>
    <small>{name}</small>
  </span>
);

/** The customer's own network, with the same fence as on the big route map. */
const Fence = ({ children }: { children: ReactNode }) => (
  <span className="path-fence">
    <LockClosed16Filled />
    {children}
  </span>
);
