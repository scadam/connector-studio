import {
  Braces24Regular,
  CloudCube24Regular,
  LockClosed16Filled,
  Person24Regular,
  Router24Regular,
  Server24Regular,
  ShieldCheckmark24Regular,
  Sparkle24Regular,
} from '@fluentui/react-icons';
import { ANY_PART, COPILOT_PARTS, describeFlow, type FlowNode, ZONE_LABEL } from '@studio/core';
import { Fragment } from 'react';
import { PartIcon } from './parts.tsx';
import { Tile } from './ui.tsx';

const ICON = {
  person: Person24Regular,
  copilot: Sparkle24Regular,
  gateway: Router24Regular,
  agent365: Router24Regular,
  environment: CloudCube24Regular,
  shield: ShieldCheckmark24Regular,
  server: Server24Regular,
  api: Braces24Regular,
};
const TONE: Record<FlowNode['icon'], string> = {
  person: 'plain',
  copilot: 'direct',
  gateway: 'gateway',
  agent365: 'managed',
  environment: 'direct',
  shield: 'direct',
  server: 'private',
  api: 'private',
};

type Subject = Parameters<typeof describeFlow>[0];

interface FlowProps {
  connection: Subject;
  direction?: 'across' | 'down';
  /** Where a test call got to: the node it reached last, and whether it was stopped there. */
  reached?: { node: string; stopped: boolean } | null;
  still?: boolean;
}

/** The four parts of Copilot: their names where there is room, and otherwise their signs. */
const Parts = () => (
  <div className="small muted flow-parts" title={ANY_PART}>
    <p>{ANY_PART}</p>
    <div>
      {COPILOT_PARTS.map((p) => (
        <PartIcon key={p.id} part={p.id} />
      ))}
    </div>
  </div>
);

/** The route of a tool call, from the person who asks to the system that answers. */
export function Flow({ connection, direction = 'across', reached, still }: FlowProps) {
  const { nodes, links } = describeFlow(connection);
  const at = reached ? nodes.findIndex((n) => n.id === reached.node) : -1;
  // What lies in the customer's own network comes last on every route, and gets a fence around it.
  const inside = nodes.findIndex((n) => n.zone === 'network');
  const cut = inside < 0 ? nodes.length : inside;

  const markOf = (i: number) => (at < 0 ? '' : i === at && reached?.stopped ? 'halt' : i <= at ? 'pass' : 'skip');
  /** The fence already says where its contents are, so their second line can say something else. */
  const detailOf = (node: FlowNode, i: number) =>
    direction === 'down' || node.id === 'copilot'
      ? node.detail || ZONE_LABEL[node.zone]
      : i < cut
        ? (node.place ?? ZONE_LABEL[node.zone])
        : node.id === 'system'
          ? 'No public address'
          : node.detail;
  const link = (i: number) => (
    <div className="link" style={markOf(i) === 'skip' ? { opacity: 0.25 } : undefined}>
      {direction === 'down' ? <span>{links.find((l) => l.to === nodes[i]?.id)?.label}</span> : null}
    </div>
  );
  const stop = (i: number) => {
    const node = nodes[i]!;
    const Icon = ICON[node.icon];
    return (
      <div className={`stop-point ${markOf(i)}`}>
        {/* A gateway has the color of its path. */}
        <Tile tone={/^(gateway|agent365)$/.test(node.icon) ? connection.path : TONE[node.icon]} size="s">
          <Icon style={{ width: 19, height: 19 }} />
        </Tile>
        <div style={{ minWidth: 0 }}>
          <h3 className={direction === 'across' ? 'clip-3' : 'clip'}>{node.label}</h3>
          {direction === 'across' && node.detail === ANY_PART ? (
            <Parts />
          ) : (
            <p className={`small muted ${direction === 'across' ? 'clip-2' : 'clip'}`} title={node.detail}>
              {detailOf(node, i)}
            </p>
          )}
        </div>
      </div>
    );
  };
  const steps = (from: number, to: number) =>
    nodes.slice(from, to).map((node, n) => (
      <Fragment key={node.id}>
        {n > 0 ? link(from + n) : null}
        {stop(from + n)}
      </Fragment>
    ));

  return (
    <div
      className={`flow ${direction} ${still ? 'still' : ''}`}
      role="img"
      aria-label={`Route: ${nodes.map((n) => n.label).join(', then ')}${inside < 0 ? '' : `. Your private network begins at ${nodes[inside]!.label}`}`}
    >
      {steps(0, cut)}
      {inside < 0 ? null : (
        <>
          {link(cut)}
          <div className="fence" style={direction === 'across' ? { flex: `${nodes.length - cut} 1 0` } : undefined}>
            <span className="fence-label">
              <LockClosed16Filled />
              <span className="long">{ZONE_LABEL.network}</span>
              <span className="short">Private</span>
            </span>
            <div className="fence-stops">{steps(cut, nodes.length)}</div>
          </div>
        </>
      )}
    </div>
  );
}
