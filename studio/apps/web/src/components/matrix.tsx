import {
  Alert20Filled,
  CheckmarkCircle20Filled,
  CircleHalfFill20Filled,
  DismissCircle20Regular,
  SubtractCircle20Regular,
} from '@fluentui/react-icons';
import { type Connection, PATH_FACTS } from '@studio/core';
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router';
import { Name, Paged, PathTile, Tile } from './ui.tsx';

/** One step of the story above the rows. */
export interface Step {
  id: string;
  icon: ReactNode;
  tone: string;
  title: string;
  text: string;
  more?: ReactNode;
  /** Left out where the window is too narrow for every column. */
  extra?: boolean;
}

/** What one connection has to say about one step. A plain fact, such as a count, has no mark. */
export interface Cell {
  mark?: 'yes' | 'partly' | 'no' | 'none' | 'act';
  text: ReactNode;
  note?: ReactNode;
  /** The whole sentence, for a note that is cut short. */
  full?: string;
}

const MARK = {
  yes: <CheckmarkCircle20Filled color="#1f8a4d" />,
  partly: <CircleHalfFill20Filled color="#b86e00" />,
  no: <DismissCircle20Regular color="#b3261e" />,
  none: <SubtractCircle20Regular color="#8a94a6" />,
  act: <Alert20Filled color="#c4500c" />,
};

/**
 * A story on top and the reader's own connections below it. The steps explain what a column means, and the rows show
 * what that is in practice, so neither needs a manual.
 */
export function Matrix<C extends Connection>({
  title,
  text,
  steps,
  items,
  cells,
  to,
  empty,
}: {
  title: string;
  text: ReactNode;
  steps: Step[];
  items: C[];
  cells: (c: C) => Cell[];
  to: (c: C) => string;
  empty: ReactNode;
}) {
  const essential = steps.filter((s) => !s.extra).length;
  const columns = { '--steps': steps.length, '--essential': essential } as CSSProperties;
  return (
    <section className="card matrix fill" style={columns}>
      <div className="matrix-head">
        <div className="matrix-lead">
          <h2>{title}</h2>
          <p className="small muted">{text}</p>
        </div>
        {steps.map((s) => (
          <div key={s.id} className={`matrix-step ${s.extra ? 'extra' : ''}`}>
            <Tile tone={s.tone} size="s">
              {s.icon}
            </Tile>
            <h3>{s.title}</h3>
            <p className="small muted">{s.text}</p>
            {s.more ? <div className="small matrix-more">{s.more}</div> : null}
          </div>
        ))}
      </div>
      <Paged
        label="Your connections"
        items={items}
        height={56}
        gap={0}
        keyOf={(c) => c.id}
        empty={empty}
        render={(c) => (
          <div className="matrix-row">
            <Link className="matrix-lead" to={to(c)}>
              <PathTile path={c.path} size="s" />
              <span className="grow">
                <b className="clip" title={c.displayName}>
                  <Name of={c.displayName} />
                </b>
                <small className="muted clip">{PATH_FACTS[c.path].title}</small>
              </span>
            </Link>
            {cells(c).map((cell, i) => (
              <div key={steps[i]!.id} className={`matrix-cell ${steps[i]!.extra ? 'extra' : ''}`}>
                {cell.mark ? (
                  <span className="matrix-mark" aria-hidden="true">
                    {MARK[cell.mark]}
                  </span>
                ) : null}
                <span className="grow">
                  <span className="sr">{steps[i]!.title}: </span>
                  <span className="clip" title={typeof cell.text === 'string' ? cell.text : undefined}>
                    {cell.text}
                  </span>
                  {cell.note ? (
                    <small className="muted clip" title={cell.full}>
                      {cell.note}
                    </small>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        )}
      />
    </section>
  );
}
