import { ArrowRight16Regular, Play16Filled } from '@fluentui/react-icons';
import {
  awaitsAdmin,
  type Connection,
  type Control,
  type ControlId,
  controlsOn,
  isExampleOf,
  nameParts,
  type Option,
  OPTIONS,
  PATHS,
  type Plugin,
} from '@studio/core';
import { Link } from 'react-router';
import { HAS_LABEL, Mark } from '../components/controls.tsx';
import { Paged, PathTile, standing } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';

/** The questions whose answers differ most between the options. The rest are one press away. */
const COLUMNS: { id: ControlId; title: string; extra?: boolean }[] = [
  { id: 'calls', title: 'Purview: each call' },
  { id: 'threats', title: 'Defender reads it' },
  { id: 'approval', title: 'An admin approves' },
  { id: 'tool', title: 'Block one tool', extra: true },
  { id: 'person', title: 'It knows the person', extra: true },
];

/** The comparison with this option chosen. */
export const compareWith = ({ path, kind, method }: Option) => {
  const pick = method ?? kind;
  return `/paths?on=${path}${pick ? `&${path}=${pick}` : ''}`;
};

/** The smallest plugin in Copilot that uses a connection. One that is about nothing else shows it best. */
export const pluginOf = (c: Connection, plugins: Plugin[]): Plugin | undefined =>
  plugins
    .filter((p) => p.state === 'deployed' && p.connections.includes(c.id))
    .sort((a, b) => a.connections.length - b.connections.length)[0];

/** The connection that shows an option best: a live one with a plugin of its own, then one that was tried. */
export function bestOf(option: Option, all: Connection[], plugins: Plugin[]): Connection | null {
  const proven = (c: Connection) =>
    c.evidence.some((e) => (e.kind === 'test' || e.kind === 'network') && e.result === 'pass');
  const worth = (c: Connection) =>
    (c.state === 'live' ? 8 : 0) +
    (pluginOf(c, plugins)?.connections.length === 1 ? 4 : 0) +
    (awaitsAdmin(c) ? 0 : 2) +
    (proven(c) ? 1 : 0);
  const mine = all.filter((c) => c.state !== 'retired' && isExampleOf(option, c));
  return mine.sort((a, b) => worth(b) - worth(a))[0] ?? null;
}

/** Every option in one table: what it is, a live example of it, and what differs. */
export function EveryOption() {
  const { connections: all = [], plugins = [] } = useQuery('overview', api.overview).data ?? {};
  const { shows } = useWorkspace();
  const { me } = useStudio();
  const mine = all.filter(shows);
  const rows = OPTIONS.map((option) => {
    const example = bestOf(option, mine, plugins);
    const plugin = example?.state === 'live' ? pluginOf(example, plugins) : undefined;
    return { option, example, plugin, answers: controlsOn(option.path, option.kind, option.method, option.api) };
  });
  const shown = rows.filter((r) => r.example?.state === 'live').length;
  return (
    <section className="card options fill" aria-label="Every option">
      <div className="option-row option-head" aria-hidden="true">
        <b>Option</b>
        <b>
          Live here <small className="muted">{`${shown} of ${rows.length}`}</small>
        </b>
        {COLUMNS.map((c) => (
          <b key={c.id} className={c.extra ? 'extra' : ''}>
            {c.title}
          </b>
        ))}
      </div>
      <Paged
        label="Options"
        items={rows}
        height={46}
        stretch={80}
        gap={0}
        keyOf={(r) => r.option.id}
        render={({ option, example, plugin, answers }) => (
          <div className={`option-row ${option.path}`}>
            <Link className="option-what" to={compareWith(option)} title="See all fifteen answers">
              <PathTile path={option.path} size="s" />
              <span className="grow">
                <b className="clip" title={option.title}>
                  {PATHS.indexOf(option.path) + 1}. {option.title}
                </b>
                <small className="muted clip" title={option.text}>
                  {option.text}
                </small>
              </span>
            </Link>
            <span className="option-live">
              {example ? (
                <>
                  <Link className="grow" to={`/connections/${example.id}`} title={example.displayName}>
                    <i className={standing(example).tone} />
                    <span className="clip">{nameParts(example.displayName).system}</span>
                  </Link>
                  {plugin ? (
                    <Link
                      className="option-show"
                      to={`/show?${new URLSearchParams({ with: plugin.name })}`}
                      title={`Show it in Copilot, with “${plugin.name}”`}
                      aria-label={`Show “${option.title}” in Copilot`}
                    >
                      <Play16Filled />
                    </Link>
                  ) : null}
                </>
              ) : me.rights.includes('build') ? (
                <Link
                  className="muted"
                  to={
                    option.method === 'composed' || option.method === 'ready' ? '/systems?view=connectors' : '/connect'
                  }
                >
                  Not here yet <ArrowRight16Regular />
                </Link>
              ) : (
                <span className="muted">Not here yet</span>
              )}
            </span>
            {COLUMNS.map((c) => (
              <Answer key={c.id} title={c.title} answer={answers[c.id]} extra={c.extra === true} />
            ))}
          </div>
        )}
      />
    </section>
  );
}

const Answer = ({ title, answer, extra }: { title: string; answer: Control; extra: boolean }) => (
  <span className={`option-answer ${answer.has} ${extra ? 'extra' : ''}`} title={answer.note}>
    <span className="sr">
      {title}: {HAS_LABEL[answer.has]}
    </span>
    <Mark control={answer} />
    <span className="clip">{answer.text}</span>
  </span>
);
