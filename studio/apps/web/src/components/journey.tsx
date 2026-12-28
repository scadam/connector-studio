import {
  ArrowLeft20Regular,
  Router20Regular,
  Server20Regular,
  ShieldCheckmark20Filled,
  ShieldCheckmark20Regular,
} from '@fluentui/react-icons';
import { Link } from 'react-router';
import type { CallStage, ToolCall } from '../lib/api.ts';
import { time } from '../lib/format.ts';
import { Button, Note, Pill, Tile, type Tone } from './ui.tsx';

export const OUTCOME: Record<ToolCall['outcome'], { label: string; tone: Tone }> = {
  ok: { label: 'Ran', tone: 'ok' },
  stopped: { label: 'Stopped', tone: 'warn' },
  failed: { label: 'Failed', tone: 'stop' },
};

const STAGE = {
  gateway: { icon: Router20Regular, tone: 'gateway', line: () => 'Your gateway checks access, limits and the tool' },
  before: { icon: ShieldCheckmark20Regular, tone: 'direct', line: () => 'Purview and Defender check what is sent' },
  system: { icon: Server20Regular, tone: 'private', line: (system: string) => `${system} does the work` },
  after: { icon: ShieldCheckmark20Regular, tone: 'direct', line: () => 'Purview and Defender check what returns' },
};

/** Who made a call: "Adele Vance, through Copilot". */
export function caller({ person, app }: ToolCall): string {
  const who = person.name || (person.id ? 'Unknown person' : 'A colleague');
  return app.name ? `${who}, through ${app.name}` : who;
}

const checksOf = (call: ToolCall) => call.stages.filter((s) => s.verdict);

/** A shield for a call that Purview and Defender looked at, colored by what they decided. */
export function CheckMark({ call }: { call: ToolCall }) {
  const checks = checksOf(call);
  if (!checks.length) return <span />;
  const stopped = checks.some((s) => s.verdict === 'stopped');
  const words = stopped
    ? 'A rule in Defender stopped it'
    : checks.length > 1
      ? 'Checked on the way in and on the way out'
      : 'Checked once';
  return (
    <span title={words} style={{ display: 'grid' }}>
      <ShieldCheckmark20Filled color={stopped ? '#b86e00' : 'var(--direct-b)'} aria-label={words} />
    </span>
  );
}

/** What happened to one call, stage by stage, with the time that each stage took. */
export function Journey({
  call,
  tool,
  system,
  route,
  onBack,
}: {
  call: ToolCall;
  tool: string;
  system: string;
  /** Where every request of this call can be read, if its connection still exists. */
  route?: string | undefined;
  onBack: () => void;
}) {
  const total = Math.max(call.ms, 1);
  const checking = checksOf(call).reduce((sum, s) => sum + s.ms, 0);
  const reached = call.stages.some((s) => s.id === 'system');
  const { label, tone } = OUTCOME[call.outcome];
  return (
    <div className="journey rise">
      <div className="row">
        <Button kind="quiet" size="icon" aria-label="All calls" icon={<ArrowLeft20Regular />} onClick={onBack} />
        <div className="grow">
          <h2 className="clip">{tool}</h2>
          <p className="small muted clip">
            {caller(call)}, {time(call.at)}
          </p>
        </div>
        <Pill tone={tone}>{label}</Pill>
        <b className="journey-total">{call.ms} ms</b>
      </div>
      <ol className="lanes">
        {call.stages.map((s) => (
          <Lane key={s.id} stage={s} system={system} total={total} />
        ))}
        {reached ? null : (
          <li className="never">
            <Tile tone="plain" size="s">
              <Server20Regular />
            </Tile>
            <span className="grow">{system} never saw this call</span>
          </li>
        )}
      </ol>
      <Note tone={call.outcome === 'ok' ? 'info' : tone}>
        {call.reason ||
          (checking
            ? `The checks took ${checking} of ${call.ms} milliseconds. The log keeps who, what and when, never the content.`
            : 'No check ran on this call. The log keeps who, what and when, never the content.')}{' '}
        {route ? <Link to={route}>See every request</Link> : null}
      </Note>
    </div>
  );
}

function Lane({ stage, system, total }: { stage: CallStage; system: string; total: number }) {
  const { icon: Icon, tone, line } = STAGE[stage.id];
  const from = Math.min(99, (stage.from / total) * 100);
  return (
    <li className={tone}>
      <Tile tone={tone} size="s">
        <Icon />
      </Tile>
      <span className="grow">
        <span className="row">
          <span className="grow clip">{line(system)}</span>
          {stage.verdict ? (
            <Pill tone={stage.verdict === 'allowed' ? 'ok' : 'warn'}>
              {stage.verdict === 'allowed' ? 'Allowed' : 'Stopped'}
            </Pill>
          ) : null}
          <span className="small muted lane-ms">{stage.ms} ms</span>
        </span>
        <span className="lane" aria-hidden="true">
          <i style={{ left: `${from}%`, width: `${Math.min(100 - from, (stage.ms / total) * 100)}%` }} />
        </span>
      </span>
    </li>
  );
}
