import { ChevronRight20Regular } from '@fluentui/react-icons';
import { type Connection, controlsOf, isInside, type PointId, pointsOf } from '@studio/core';
import { Link } from 'react-router';
import { answersFor, Meters } from './controls.tsx';
import type { PointState } from './route-map.tsx';

/** Stops inside the customer's own network, which are green everywhere on this page. */
export const isInsideStop = (point: PointId, c: Connection) => point === 'entry' || (point === 'system' && isInside(c));

/**
 * The route in plain words, one sentence for each numbered stop. People who want to see the request itself choose a
 * step. Everybody else is done after reading this.
 */
export function Story({
  c,
  about,
  told,
  states,
  times,
  stoppedAt,
  onPick,
}: {
  c: Connection;
  /** Which call this is about. */
  about: string;
  told: Record<PointId, { does: string; means: string }>;
  states: Record<PointId, PointState>;
  times: Record<PointId, number | undefined>;
  stoppedAt: PointId | '';
  onPick: (point: PointId) => void;
}) {
  // Two stops leave room for more, also in a low window.
  const few = pointsOf(c).length < 3;
  return (
    <section className={`card pad fill story ${few ? 'few' : ''}`} aria-label="The route in plain words">
      <div>
        <h2>In plain words</h2>
        <p className="small muted clip" title={about}>
          {about}
        </p>
      </div>
      <ol>
        {pointsOf(c).map((id, i) => {
          const { does, means } = told[id];
          const never = states[id] === 'never';
          const ms = times[id];
          return (
            <li key={id} className={never ? 'never' : id === stoppedAt ? 'halted' : ''}>
              <button type="button" className="told" title="Look inside this step" onClick={() => onPick(id)}>
                <span className={`stop-number ${isInsideStop(id, c) ? 'private' : ''}`}>{i + 1}</span>
                <span className="grow">
                  <b>{does}</b>
                  <small>{never ? "This didn't happen." : means}</small>
                </span>
                {states[id] === 'waiting' ? <span className="spin" /> : null}
                {ms === undefined ? null : <small className="muted told-ms">{ms.toLocaleString()} ms</small>}
                <ChevronRight20Regular className="muted" />
              </button>
            </li>
          );
        })}
      </ol>
      <div className="story-gives">
        <div className="row">
          <h3 className="grow">What you can do here</h3>
          <Link className="small" to={answersFor(c)}>
            All the answers
          </Link>
        </div>
        <Meters controls={controlsOf(c)} />
      </div>
      <p className="small muted story-hint">
        Choose a step to see the request itself: the addresses, the headers that were kept, and who kept them.
      </p>
    </section>
  );
}
