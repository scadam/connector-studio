import { ArrowRight16Regular, Open16Regular } from '@fluentui/react-icons';
import {
  answersOf,
  betweenOf,
  callsFrom,
  type Control,
  type ControlId,
  CONTROLS,
  FACTS_CHECKED,
  type Has,
  numberOf,
  type Option,
  OPTIONS,
  type Owner,
  OWNERS,
  PATH_FACTS,
  nameParts,
  type Source,
  worksIn,
} from '@studio/core';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Mark } from '../components/controls.tsx';
import { PathPicture } from '../components/paths.tsx';
import { Note, Paged, PathTile, StatusPill, Tabs, useSpare } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { aboutOption, bestOf, pluginOf, startOf } from '../lib/examples.ts';
import { day } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';

type View = 'short' | 'answers' | 'beside';
/** The products in the order in which people ask for them. */
const ORDER: Owner[] = ['agent365', 'purview', 'defender', 'entra', 'own'];
const ROWS = ORDER.flatMap((owner) => CONTROLS.filter((c) => c.owner === owner));
/** What an option offers comes first, and what it lacks last. */
const FIRST: Record<Has, number> = { yes: 0, moot: 0, partly: 1, unknown: 2, no: 3 };

/** Every way to connect a system. One is open, and everything that is known about it is on this page. */
export function Options() {
  const [params, setParams] = useSearchParams();
  const option = OPTIONS.find((o) => o.id === params.get('id')) ?? OPTIONS[0]!;
  const view = (['answers', 'beside'] as const).find((v) => v === params.get('view')) ?? 'short';
  const [other, setOther] = useState('');
  const [picked, setPicked] = useState<ControlId>(ROWS[0]!.id);
  const about = useSpare<HTMLElement>();
  const set = (next: { id?: string; view?: View }) => {
    const to = { id: option.id, view, ...next };
    setParams({ topic: 'options', id: to.id, ...(to.view === 'short' ? {} : { view: to.view }) }, { replace: true });
  };
  return (
    <div className="split options-split">
      <section className="card pad fill" style={{ display: 'grid' }}>
        <Paged
          label="Ways to connect a system"
          items={OPTIONS}
          height={42}
          stretch={62}
          minWidth={270}
          maxColumns={2}
          gap={4}
          keyOf={(o) => o.id}
          show={option.id}
          render={(o) => (
            <button type="button" className="item option" aria-current={o === option} onClick={() => set({ id: o.id })}>
              <PathTile path={o.path} size="s" />
              <span className="grow">
                <b className="clip" title={o.title}>
                  {o.title}
                </b>
                <small className="muted clip" title={o.text}>
                  {o.text}
                </small>
              </span>
            </button>
          )}
        />
      </section>
      <section className="card pad fill option-about" aria-live="polite" ref={about}>
        <div className="row">
          <PathTile path={option.path} />
          <span className="grow">
            <h2 className="clip" title={option.title}>
              {option.title}
            </h2>
            <span className="row small muted">
              Path {numberOf(option.path)}: {betweenOf(option.path, option.method).title}
              <StatusPill status={aboutOption(option).status} />
            </span>
          </span>
          <Tabs
            pick
            label="What to look at"
            value={view}
            onChange={(v) => set({ view: v })}
            options={[
              { id: 'short', label: 'In short' },
              { id: 'answers', label: 'See and decide' },
              { id: 'beside', label: 'Next to another' },
            ]}
          />
        </div>
        {view === 'short' ? (
          <InShort
            key={option.id}
            option={option}
            onAsk={(id) => {
              setPicked(id);
              set({ view: 'answers' });
            }}
          />
        ) : view === 'answers' ? (
          <Answers key={option.id} option={option} picked={picked} onPick={setPicked} />
        ) : (
          <Beside
            key={option.id}
            option={option}
            other={OPTIONS.find((o) => o.id === other && o !== option) ?? OPTIONS.find((o) => o !== option)!}
            onOther={setOther}
          />
        )}
      </section>
    </div>
  );
}

const SourceLink = ({ of }: { of: Source }) => (
  <span>
    <a href={of.url} target="_blank" rel="noreferrer">
      {of.label} <Open16Regular />
    </a>
    <span className="muted"> {day(of.updated)}</span>
  </span>
);

function InShort({ option, onAsk }: { option: Option; onAsk: (id: ControlId) => void }) {
  const { me } = useStudio();
  const { shows } = useWorkspace();
  const { connections: all = [], plugins = [] } = useQuery('overview', api.overview).data ?? {};
  const example = bestOf(option, all.filter(shows), plugins) ?? bestOf(option, all, plugins);
  const plugin = example?.state === 'live' ? pluginOf(example, plugins) : undefined;
  const { line, takes, bestFor, cost, warning } = aboutOption(option);
  const { extras, sources } = PATH_FACTS[option.path];
  const fits = extras.filter(
    (x) =>
      !x.only ||
      option.kind === x.only ||
      (x.only === 'azure' && /^(ai-gateway|api-management)$/.test(option.kind ?? '')),
  );
  const answers = answersOf(option);
  const rows = [...ROWS].sort((a, b) => FIRST[answers[a.id].has] - FIRST[answers[b.id].has]);
  return (
    <>
      <div className="option-picture" data-spare="2">
        <PathPicture path={option.path} made={option.method === 'connected'} />
      </div>
      <p>{line}</p>
      <dl className="option-facts">
        {(
          [
            ['You set up', takes],
            ['Sign-in', answers.person.note],
            ['Good for', bestFor],
            ['Calls come from', callsFrom(option)],
            ['Works in', worksIn(option)],
            ['Cost', cost],
          ] as const
        ).map(([name, value]) => (
          <div key={name} {...(/^(Good for|Works in)$/.test(name) ? { className: 'rare', 'data-spare': 3 } : {})}>
            <dt>{name}</dt>
            <dd className="clip-3" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {warning ? <Note tone="warn">{warning}</Note> : null}
      <section className="option-answers">
        <h3>What you can see and decide</h3>
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" title={answers[r.id].note} onClick={() => onAsk(r.id)}>
                <Mark control={answers[r.id]} />
                <span className="clip">{r.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {fits.length ? (
        <div className="good-to-know" data-spare="1">
          <h3>Good to know</h3>
          <ul className="extras">
            {fits.slice(0, 4).map((x) => (
              <li key={x.label} title={x.note}>
                <b>{x.label}</b> <StatusPill status={x.status} />
                <small className="muted clip-2">{x.note}</small>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="foot push-down">
        <span className="small clip">
          <SourceLink of={sources[0]!} />
        </span>
        <span className="end">
          {plugin ? (
            <Link className="btn ghost compact" to={`/show?${new URLSearchParams({ with: plugin.name })}`}>
              See it work: {nameParts(example!.displayName).system}
            </Link>
          ) : example ? (
            <Link className="btn ghost compact" to={`/connections/${example.id}`}>
              Look at {nameParts(example.displayName).system}
            </Link>
          ) : null}
          {me.rights.includes('build') ? (
            <Link className="btn compact" to={startOf(option)}>
              Connect a system <ArrowRight16Regular />
            </Link>
          ) : null}
        </span>
      </div>
    </>
  );
}

/** Fifteen questions about one option. The chosen one says what the answer means, where it ends, and who says so. */
function Answers({ option, picked, onPick }: { option: Option; picked: ControlId; onPick: (id: ControlId) => void }) {
  const answers = answersOf(option);
  const { title } = CONTROLS.find((c) => c.id === picked)!;
  return (
    <>
      <Paged
        label="What you can see and decide"
        items={ROWS}
        height={31}
        gap={0}
        keyOf={(r) => r.id}
        show={picked}
        render={(r) => (
          <button
            type="button"
            className={`answer-row ${answers[r.id].has}`}
            aria-pressed={r.id === picked}
            onClick={() => onPick(r.id)}
          >
            <small className={`owner ${r.owner}`}>{OWNERS[r.owner]}</small>
            <span className="clip">{r.title}</span>
            <span className="verdict">
              <Mark control={answers[r.id]} />
              <span className="clip">{answers[r.id].text}</span>
            </span>
          </button>
        )}
      />
      <Explained title={title} answer={answers[picked]} />
    </>
  );
}

const Explained = ({ title, answer }: { title: string; answer: Control }) => (
  <div className="answer-note" aria-live="polite">
    <p>
      <b>{title}.</b> {answer.note}
    </p>
    <p className="small muted clip">
      {answer.seen ? `Seen: ${answer.seen} ` : ''}
      {answer.source ? <SourceLink of={answer.source} /> : `Checked on ${day(FACTS_CHECKED)}.`}
    </p>
  </div>
);

/** Two options next to each other. What differs comes first, because that is what somebody decides about. */
function Beside({ option, other, onOther }: { option: Option; other: Option; onOther: (id: string) => void }) {
  const [here, there] = [answersOf(option), answersOf(other)];
  const differs = (id: ControlId) => here[id].has !== there[id].has || here[id].text !== there[id].text;
  const rows = [...ROWS].sort((a, b) => Number(differs(b.id)) - Number(differs(a.id)));
  const n = rows.filter((r) => differs(r.id)).length;
  const [picked, setPicked] = useState<ControlId>(rows[0]!.id);
  const chosen = CONTROLS.find((c) => c.id === picked)!;
  return (
    <>
      <div className="beside-head">
        <span>
          {n} of {rows.length} differ
        </span>
        <b className="clip" title={option.title}>
          {option.title}
        </b>
        <select className="input" aria-label="The other way" value={other.id} onChange={(e) => onOther(e.target.value)}>
          {OPTIONS.filter((o) => o !== option).map((o) => (
            <option key={o.id} value={o.id}>
              {numberOf(o.path)}. {o.title}
            </option>
          ))}
        </select>
      </div>
      <Paged
        label="Two ways next to each other"
        items={rows}
        height={31}
        gap={0}
        keyOf={(r) => r.id}
        render={(r) => (
          <button
            type="button"
            className={`beside-row ${differs(r.id) ? 'differs' : ''}`}
            aria-pressed={r.id === picked}
            onClick={() => setPicked(r.id)}
          >
            <span className="clip">{r.title}</span>
            {[here, there].map((answers, i) => (
              <span key={i} className="verdict">
                <Mark control={answers[r.id]} />
                <span className="clip">{answers[r.id].text}</span>
              </span>
            ))}
          </button>
        )}
      />
      <div className="answer-note" aria-live="polite">
        <h3>{chosen.title}</h3>
        {(
          [
            [option, here],
            [other, there],
          ] as const
        ).map(([o, answers]) => (
          <p key={o.id} className="small clip-2" title={answers[picked].note}>
            <b>{o.title}.</b> {answers[picked].note}
          </p>
        ))}
      </div>
    </>
  );
}
