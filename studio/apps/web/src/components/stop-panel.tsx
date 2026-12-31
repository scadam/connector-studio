import { Checkmark16Filled, ChevronLeft20Regular, ChevronRight20Regular } from '@fluentui/react-icons';
import {
  type Connection,
  type CopilotRun,
  factsOf,
  isAbout,
  missingOn,
  nameParts,
  numberOf,
  onlyCowork,
  POINTS_AT,
  proofOf,
  type StopId,
  stopsOf,
  tellStop,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { searchAudit, useAudit } from '../lib/audit.ts';
import { type Followed, reportOf } from '../lib/follow.ts';
import type { Asked } from '../lib/runs.ts';
import { useStudio } from '../lib/studio.ts';
import { Apart } from './apart.tsx';
import { Happened, telling, Trail } from './happened.tsx';
import { Details, pointsSeen } from './inspector.tsx';
import { CopyButton, type OpenProof, OwnerTag } from './proof.tsx';
import type { Said } from './route-map.tsx';
import { Button, PathTile, Tabs } from './ui.tsx';

/** What to look at in Microsoft's portals at each stop, the most telling first. */
const LOOK_AT: Record<StopId, string[]> = {
  question: ['audit', 'signins', 'dlp', 'words'],
  copilot: ['who-gets', 'inventory', 'own-checks', 'own-data'],
  call: ['addresses', 'asks-first'],
  gateway: ['calls', 'danger', 'approved', 'own-gateway', 'server-yes', 'data-policy'],
  system: ['reported', 'own-account', 'private'],
  answer: ['case', 'retention', 'label'],
};
/** How long it takes, short enough for a list. */
const SOON: Record<string, string> = {
  audit: '10 to 90 min',
  signins: '2 min',
  words: 'Up to 1 hour',
  calls: '10 to 90 min',
  reported: 'Up to 40 min',
};
const MOST = 4;
/** A record of the same call carries nearly the same time. */
const NEAR = 120_000;

/** What a portal shows at this stop, whether it is there already, and what this route doesn't have. */
function SeenHere({
  stop,
  c,
  run,
  followed,
  onProof,
}: {
  stop: StopId;
  c: Connection;
  run: CopilotRun | null;
  followed: Followed;
  onProof: OpenProof;
}) {
  const audit = useAudit();
  const records = audit?.state === 'done' ? audit.records : [];
  const near = (at: string) => run !== null && Math.abs(Date.parse(at) - Date.parse(run.at)) < NEAR + run.ms;
  const found: Record<string, boolean> = run
    ? {
        audit: records.some((r) => r.conversation === run.conversation),
        calls: records.some((r) => r.operation === 'ExecuteToolByGateway' && near(r.at) && isAbout(c, r)),
        reported: reportOf(followed.call, records) !== undefined,
      }
    : {};
  const rows = LOOK_AT[stop]
    .map(proofOf)
    .map((proof) => ({ proof, missing: missingOn(proof, [c]) }))
    .sort((a, b) => Number(a.missing !== '') - Number(b.missing !== ''))
    .slice(0, MOST);
  const searches = run !== null && rows.some(({ proof: { id }, missing }) => id in found && !missing && !found[id]);
  const searching = audit?.state === 'running';
  return (
    <section className="seen-here" aria-label="Where you see this">
      <div className="row">
        <h3 className="grow">Where you see this</h3>
        {searches ? (
          <Button kind="quiet" size="compact" busy={searching} onClick={() => void searchAudit('24')}>
            {searching ? 'Searching Purview' : 'Is it in Purview yet?'}
          </Button>
        ) : null}
      </div>
      <ul>
        {rows.map(({ proof, missing }) => (
          <li key={proof.id}>
            <button
              type="button"
              className={missing ? 'missing' : ''}
              title={missing || proof.say}
              onClick={() => onProof(proof.id, missing)}
            >
              <OwnerTag of={proof} />
              <span className="grow clip">{proof.title}</span>
              {missing ? (
                <small>Not on this route</small>
              ) : found[proof.id] ? (
                <small className="there">
                  <Checkmark16Filled /> Found
                </small>
              ) : (
                <small>{SOON[proof.id] ?? ''}</small>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Who asked, as Entra and Purview know it. */
const Origin = ({ run }: { run: CopilotRun }) => (
  <>
    <div className="row number-row">
      <span className="small grow clip">
        <span className="muted">Conversation</span> <code>{run.conversation}</code>
      </span>
      <CopyButton text={run.conversation} label="Copy the number of the conversation" compact />
    </div>
    <p className="small muted">
      Purview has the question under the same number. And for each system that wants to know who asks, Copilot gets a
      pass from Entra in the name of the person:
    </p>
    <Trail at={run.at} />
  </>
);

/** Everything about one stop: what happened there, where Microsoft's portals show it, and the details for experts. */
export function StopPanel({
  stop,
  c,
  asked,
  said,
  connections,
  followed,
  notice,
  onPick,
  onProof,
}: {
  stop: StopId;
  c: Connection;
  asked: Asked | undefined;
  said: Said | undefined;
  connections: Connection[];
  followed: Followed;
  /** Why Copilot went another way, if it did. */
  notice: ReactNode;
  /** Empty leads back to the whole route. */
  onPick: (stop: StopId | '') => void;
  onProof: OpenProof;
}) {
  const { me } = useStudio();
  const [deep, setDeep] = useState(false);
  const stops = stopsOf(c);
  const at = stops.indexOf(stop);
  const { title, text } = tellStop(stop, c, me.name);
  const run = asked?.state === 'ended' ? asked.run : null;
  const waits = Boolean(run?.pause) && stop === telling({ run: run!, plugin: asked!.plugin });
  const seen = pointsSeen(POINTS_AT[stop], { c, facts: followed.facts, seen: followed.route });
  const more = stop === 'question' ? run !== null : seen.length > 0;
  const step = (by: number, label: string, icon: ReactNode) => (
    <Button
      kind="quiet"
      size="icon"
      aria-label={label}
      disabled={!stops[at + by]}
      icon={icon}
      onClick={() => onPick(stops[at + by]!)}
    />
  );
  return (
    <section className="card pad fill stop-panel" aria-label="What happens at this stop">
      <div className="row">
        <span className={`stop-number ${said?.tone ?? ''}`}>{at + 1}</span>
        <h2 className="grow clip" title={title}>
          {title}
        </h2>
        {more ? (
          <Tabs
            pick
            label="How much"
            value={deep ? 'deep' : 'short'}
            onChange={(v) => setDeep(v === 'deep')}
            options={[
              { id: 'short', label: 'In short' },
              { id: 'deep', label: 'Details' },
            ]}
          />
        ) : null}
      </div>
      {notice}
      {deep && more ? (
        <div className="stop-body" key={`${stop} deep`}>
          {stop === 'question' ? (
            <Origin run={run!} />
          ) : (
            <Details
              title={title}
              points={seen}
              c={c}
              facts={followed.facts}
              seen={followed.route}
              call={followed.call}
            />
          )}
        </div>
      ) : (
        <>
          <div className="stop-body" key={`${asked?.id} ${stop}`} aria-live="polite">
            {asked ? (
              <Happened stop={stop} asked={asked} c={c} connections={connections} followed={followed} />
            ) : (
              <>
                <p>{text}</p>
                {stop === 'copilot' && onlyCowork(c) ? <p className="small muted">{onlyCowork(c)}</p> : null}
              </>
            )}
          </div>
          {/* While something waits for the person, that is all there is to see. */}
          {asked?.state === 'running' || notice || waits ? null : (
            <SeenHere stop={stop} c={c} run={run} followed={followed} onProof={onProof} />
          )}
        </>
      )}
      <div className="stop-foot">
        <Button kind="quiet" size="compact" onClick={() => onPick('')}>
          The whole route
        </Button>
        {step(-1, 'Previous stop', <ChevronLeft20Regular />)}
        <span className="small muted">
          {at + 1} of {stops.length}
        </span>
        {step(1, 'Next stop', <ChevronRight20Regular />)}
      </div>
    </section>
  );
}

/** The whole route in a few sentences: what it is, and what sets it apart from the others. */
export function RouteInShort({ c, onPick }: { c: Connection; onPick: (stop: StopId) => void }) {
  const { line, title, method } = factsOf(c);
  return (
    <section className="card pad fill stop-panel" aria-label="This route in short">
      <div className="row">
        <PathTile path={c.path} />
        <span className="grow">
          <h2 className="clip">{nameParts(c.displayName).system}</h2>
          <span className="small muted clip" style={{ display: 'block' }}>
            {numberOf(c.path)}. {title}
            {method ? `, ${method.short.charAt(0).toLowerCase()}${method.short.slice(1)}` : ''}
          </span>
        </span>
      </div>
      <p>{line}</p>
      <h3>What sets this route apart</h3>
      <Apart of={c} />
      <div className="stop-foot">
        <Link className="btn quiet compact" to={`?tab=compare&id=${c.id}`}>
          Compare it with the others
        </Link>
        <Button kind="ghost" size="compact" icon={<ChevronRight20Regular />} onClick={() => onPick('question')}>
          Step by step
        </Button>
      </div>
    </section>
  );
}
