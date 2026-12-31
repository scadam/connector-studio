import { Box24Regular, Sparkle24Filled } from '@fluentui/react-icons';
import {
  type Connection,
  COPILOT_PARTS,
  isManaged,
  nameParts,
  noteOf,
  OPTIONS,
  PATH_FACTS,
  type PathId,
  PATHS,
} from '@studio/core';
import { useState } from 'react';
import { Link } from 'react-router';
import { PartIcon, WherePluginsWork } from './parts.tsx';
import { PathTile, standing, Tile, useSize } from './ui.tsx';

const PILL = 48;
const GAP = 10;
const PLUG = 40;
/** Room for the headings above the paths and the systems. */
const HEAD = 30;
const PART_GAP = 4;
/** Copilot's own name, above its four parts. */
const NAME = 46;
const TONE_COLOR = { ok: '#2a9d5c', warn: '#d08300', stop: '#c62828', info: '#1b7fd6', '': '#97a3b6' };

const between = (least: number, value: number, most: number) => Math.min(most, Math.max(least, value));
const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const bend = (x2 - x1) * 0.55;
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
};

/** When there isn't room for every system, each path keeps at least one, so that none of the lines is missing. */
function choose(groups: Connection[][], room: number): Connection[] {
  const chosen = new Set<string>();
  const longest = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < longest && chosen.size < room; i++) {
    for (const g of groups) if (g[i] && chosen.size < room) chosen.add(g[i]!.id);
  }
  return groups.flat().filter((c) => chosen.has(c.id));
}

/**
 * The whole story in one picture, from left to right: the four parts of Copilot, the plugin that works in all of them,
 * the five paths, and the systems that each one leads to.
 */
export function ConnectionMap({ connections }: { connections: Connection[] }) {
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const [asked, setAsked] = useState(false);
  /** The path that somebody points at. The rest of the picture steps back. */
  const [over, setOver] = useState<PathId | null>(null);

  // Across. In a narrow window, the plugin sits on the edge of Copilot's card, so the paths keep their room.
  const tight = width < 600;
  const roomy = width > 740 && height > 640;
  const card = between(106, width * 0.185, 156);
  const lead = tight ? -12 : between(16, width * 0.035, 36);
  const hubWidth = between(212, width * 0.368, 300);
  const systemWidth = between(172, width * 0.268, 300);
  const free = width - card - lead - PLUG - hubWidth - systemWidth;
  const plugX = card + lead;
  const hubX = plugX + PLUG + free * 0.55;
  const systemX = width - systemWidth;

  // Down. In a tall window everything stays together around the middle.
  const room = height - HEAD;
  const fits = Math.max(1, Math.floor((room + GAP) / (PILL + GAP)));
  const groups = PATHS.map((path) => connections.filter((c) => c.path === path));
  const shown = choose(groups, connections.length > fits ? fits - 1 : fits);
  const more = connections.length - shown.length;
  const slots = Math.max(1, shown.length + (more ? 1 : 0));
  const hubPitch = Math.min(room / PATHS.length, 136);
  /** Whether the whole name of each path has room, and the longest one a second line. Otherwise, it is the short one. */
  const whole = hubWidth > 262 && hubPitch > 91;
  /** How many lines the longest words below a name take, and whether there is room for them. */
  const lines = hubWidth < 240 ? 4 : hubWidth < 290 ? 3 : 2;
  const low = hubPitch < 32 + lines * 15;
  const hubHeight = Math.min(hubPitch - 8, roomy ? 76 : 68);
  const systemPitch = Math.min(room / slots, 78);
  const partHeight = roomy ? 38 : 32;
  const middle = HEAD + room / 2;
  const hubY = (i: number) => middle + (i - (PATHS.length - 1) / 2) * hubPitch;
  const systemY = (i: number) => middle + (i - (slots - 1) / 2) * systemPitch;
  const partY = (i: number) => middle + (i - (COPILOT_PARTS.length - 1) / 2) * (partHeight + PART_GAP);
  const used = new Set(connections.map((c) => c.path));
  const faint = (path: PathId) => (over && over !== path ? 'faint' : '');

  return (
    <div className={`map ${tight ? 'tight' : roomy ? 'roomy' : ''} ${low ? 'low' : ''}`} ref={ref}>
      {width > 0 ? (
        <>
          <svg width={width} height={height} aria-hidden="true">
            <defs>
              {/* In pixels, not relative to each line. A flat line has no height, and browsers don't paint that. */}
              <linearGradient id="g-parts" gradientUnits="userSpaceOnUse" x1={card} x2={plugX}>
                <stop offset="0" stopColor="var(--direct-b)" stopOpacity="0.45" />
                <stop offset="1" stopColor="var(--navy)" stopOpacity="0.8" />
              </linearGradient>
              {PATHS.flatMap((path) =>
                [
                  { side: 'in', from: plugX + PLUG, to: hubX },
                  { side: 'out', from: hubX + hubWidth, to: systemX },
                ].map(({ side, from, to }) => (
                  <linearGradient
                    key={`${path}-${side}`}
                    id={`g-${path}-${side}`}
                    className={path}
                    gradientUnits="userSpaceOnUse"
                    x1={from}
                    x2={to}
                  >
                    <stop offset="0" stopColor={`var(--${path}-b)`} stopOpacity="0.3" />
                    <stop offset="1" stopColor={`var(--${path}-b)`} stopOpacity="0.75" />
                  </linearGradient>
                )),
              )}
            </defs>
            {tight
              ? null
              : COPILOT_PARTS.map((p, i) => {
                  const d = curve(card - 8, partY(i), plugX + 4, middle);
                  return (
                    <g key={p.id} className={unsure(p.id, over) ? 'faint' : ''}>
                      <path d={d} stroke="url(#g-parts)" />
                      <Pulse along={d} color="var(--direct-b)" seconds={2.4} head={i * 0.6} />
                    </g>
                  );
                })}
            {PATHS.map((path, i) => (
              <path
                key={path}
                d={curve(plugX + PLUG - 4, middle, hubX, hubY(i))}
                className={`${used.has(path) ? '' : 'off'} ${faint(path)}`}
                stroke={`url(#g-${path}-in)`}
              />
            ))}
            {shown.map((c, i) => {
              const live = c.state === 'live';
              const d = curve(hubX + hubWidth, hubY(PATHS.indexOf(c.path)), systemX, systemY(i));
              return (
                <g key={c.id} className={faint(c.path)}>
                  <path d={d} className={live ? '' : 'off'} stroke={`url(#g-${c.path}-out)`} />
                  {live ? (
                    <Pulse along={d} color={`var(--${c.path}-b)`} seconds={2.6 + (i % 3) * 0.7} head={i * 0.45} />
                  ) : null}
                </g>
              );
            })}
          </svg>
          <button
            type="button"
            className="map-copilot"
            style={{ top: partY(0) - partHeight / 2 - NAME, width: card }}
            onClick={() => setAsked(true)}
          >
            <span className="map-name" style={{ height: NAME }}>
              <Tile tone="direct" size="xs">
                <Sparkle24Filled />
              </Tile>
              Copilot
            </span>
            {COPILOT_PARTS.map((p) => (
              <span
                key={p.id}
                className={`map-part ${unsure(p.id, over) ? 'faint' : ''}`}
                style={{ height: partHeight, marginBottom: PART_GAP }}
                title={`“${p.ask}”: ${p.does}`}
              >
                <PartIcon part={p.id} />
                {p.name}
              </span>
            ))}
            <span className="map-note">One plugin works in all four</span>
          </button>
          <Link
            to="/plugins"
            className="map-plug"
            style={{ left: plugX, top: middle }}
            title="A plugin holds connections, and skills that tell Copilot how to use them."
          >
            <Tile>
              <Box24Regular />
            </Tile>
            <b>Plugin</b>
          </Link>
          <p className="map-head" style={{ left: hubX, top: hubY(0) - hubHeight / 2 - HEAD + 4 }}>
            <b>Five paths</b>
            <Link to="/guide?topic=options">What each lets you do</Link>
          </p>
          {PATHS.map((path, i) => (
            <Link
              key={path}
              to={
                used.has(path)
                  ? `/connections?path=${path}`
                  : `/guide?topic=options&id=${OPTIONS.find((o) => o.path === path)!.id}`
              }
              className={`map-hub ${used.has(path) ? '' : 'idle'} ${faint(path)}`}
              style={{ left: hubX, top: hubY(i), width: hubWidth, minHeight: hubHeight }}
              title={PATH_FACTS[path].line}
              onPointerEnter={() => setOver(path)}
              onPointerLeave={() => setOver(null)}
              onFocus={() => setOver(path)}
              onBlur={() => setOver(null)}
            >
              <PathTile path={path} size="s" />
              <span>
                <b>{whole || !isManaged(path) ? PATH_FACTS[path].title : PATH_FACTS[path].short}</b>
                <small>{PATH_FACTS[path].brief}</small>
              </span>
            </Link>
          ))}
          <p className="map-head" style={{ left: systemX, top: systemY(0) - PILL / 2 - HEAD + 4 }}>
            <b>Your systems</b>
          </p>
          {shown.map((c, i) => {
            const { label, tone } = standing(c);
            const note = noteOf(c);
            return (
              <Link
                key={c.id}
                to={`/connections/${c.id}`}
                className={`map-system rise ${faint(c.path)}`}
                style={{ left: systemX, top: systemY(i), animationDelay: `${i * 50}ms` }}
                title={c.displayName}
              >
                <i style={{ background: TONE_COLOR[tone] }} />
                <span className="clip">
                  <b>{nameParts(c.displayName).system}</b>
                  <small>{note ? `${label} · ${note}` : label}</small>
                </span>
              </Link>
            );
          })}
          {more ? (
            <Link to="/connections" className="map-system" style={{ left: systemX, top: systemY(shown.length) }}>
              <span>
                <b>{more} more</b>
              </span>
            </Link>
          ) : null}
          {!connections.length ? (
            <p className="map-empty muted" style={{ left: systemX, top: systemY(0) - PILL / 2 }}>
              They appear here as you connect them.
            </p>
          ) : null}
        </>
      ) : null}
      {asked ? <WherePluginsWork onClose={() => setAsked(false)} /> : null}
    </div>
  );
}

/** It is Cowork's own environment that joins the network, so there the other parts may not reach the system. */
const unsure = (part: string, path: PathId | null) => part !== 'cowork' && path === 'extended';

/** A dot that travels along a line. It starts part-way: one that waits for its turn would sit in the corner. */
const Pulse = ({ along, color, seconds, head }: { along: string; color: string; seconds: number; head: number }) => (
  <circle r="4" fill={color} className="pulse">
    <animateMotion dur={`${seconds}s`} begin={`${-head}s`} repeatCount="indefinite" path={along} />
  </circle>
);
