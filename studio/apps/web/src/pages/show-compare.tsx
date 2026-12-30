import {
  ArrowSync20Regular,
  Checkmark16Filled,
  CircleHalfFill16Regular,
  Clock16Regular,
  Open16Regular,
  Question16Regular,
  Subtract16Filled,
} from '@fluentui/react-icons';
import {
  type Connection,
  connectionsOf,
  type Has,
  inPlainWords,
  nameParts,
  numberOf,
  PATH_FACTS,
  type Plugin,
  type PortalId,
  type PortalNews,
  PORTALS,
  recordsAbout,
  reportsItself,
  SIGHT_TEXT,
  type SightId,
  SIGHTS,
  sightsOf,
  toolIn,
  toolTitle,
} from '@studio/core';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { OpenProof } from '../components/proof.tsx';
import { Button, Dialog, Empty, Loading, Name, Note, Paged, PathTile, Tabs } from '../components/ui.tsx';
import { api, type AuditRecord } from '../lib/api.ts';
import {
  type AuditSearch,
  lookAtAudit,
  noticeAudit,
  type Period,
  PERIODS,
  searchAudit,
  useAudit,
} from '../lib/audit.ts';
import { ago, count, time } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import { useShown } from '../lib/shown.ts';
import { useStudio } from '../lib/studio.ts';

const PORTAL_IDS = Object.keys(PORTALS) as PortalId[];
const sightsIn = (portal: PortalId) => SIGHTS.filter((id) => SIGHT_TEXT[id].portal === portal);
const PAGE: Partial<Record<PortalId, string>> = {
  admin: 'https://admin.cloud.microsoft/#/agents/tools',
  purview: 'https://purview.microsoft.com',
  defender: 'https://security.microsoft.com/ai-inventory?viewid=agentsView',
};
/** The periods that anybody needs here. A longer one takes Purview many minutes. */
const SPANS: Period[] = ['24', '168', '720'];

/** A connection with every plugin that brings it. */
interface Row {
  c: Connection;
  plugins: Plugin[];
}
/** Something that a portal has, or doesn't have, about a connection. "wait" means that it can still come. */
interface Fact {
  mark: Has | 'wait';
  text: string;
  /** When something was there last. */
  last?: string;
}

const MARK: Record<Fact['mark'], { icon: typeof Clock16Regular; label: string }> = {
  yes: { icon: Checkmark16Filled, label: 'Yes' },
  partly: { icon: CircleHalfFill16Regular, label: 'Partly' },
  no: { icon: Subtract16Filled, label: 'No' },
  unknown: { icon: Question16Regular, label: 'Nobody says' },
  moot: { icon: Subtract16Filled, label: 'Nothing to do' },
  wait: { icon: Clock16Regular, label: 'Not yet' },
};
const FactMark = ({ of }: { of: Fact['mark'] }) => {
  const { icon: Icon, label } = MARK[of];
  return <Icon className={`fact-mark ${of}`} aria-label={label} />;
};

/** What a portal really has about a connection, as far as it can be looked up. Otherwise what its route makes certain. */
function factOf(id: SightId, { c, plugins }: Row, news: PortalNews | undefined, audit: AuditSearch | null): Fact {
  const sight = sightsOf(c)[id];
  if (id === 'plugin' || id === 'inventory') {
    const { listed, problem } = (id === 'plugin' ? news?.admin : news?.defender) ?? { listed: null, problem: '' };
    if (problem) return { mark: 'unknown', text: 'Not for your account' };
    if (!listed) return { mark: 'wait', text: 'Looking' };
    const mine = listed.find((l) => plugins.some((p) => p.id === l.plugin));
    if (!mine) return { mark: 'wait', text: 'Not there yet' };
    return mine.blocked
      ? { mark: 'no', text: 'Blocked for everyone' }
      : { mark: 'yes', text: `Listed, version ${mine.version}`, last: mine.at };
  }
  if ((id === 'questions' || id === 'calls') && sight.has === 'yes') {
    const { questions, calls } = recordsAbout(c, audit?.records ?? []);
    const found = id === 'questions' ? questions : calls;
    if (found[0])
      return { mark: 'yes', text: count(found.length, id === 'questions' ? 'question' : 'call'), last: found[0].at };
    if (!audit || audit.state === 'running') return { mark: 'wait', text: 'Searching' };
    return { mark: 'wait', text: 'None yet' };
  }
  return { mark: sight.has, text: sight.text };
}

/** Every connection in the plugins of this demo, and what each portal has about it: the same everywhere, or not. */
export function Compare({ onProof }: { onProof: OpenProof }) {
  const [params, setParams] = useSearchParams();
  const { me } = useStudio();
  const { plugins, ready } = useShown();
  const connections = useQuery('connections', api.connections).data;
  const news = useQuery('portals', api.portals, 300_000);
  const audit = useAudit();
  const [portal, setPortal] = useState<PortalId>('purview');
  useEffect(() => lookAtAudit(me.id), [me.id]);
  useEffect(noticeAudit, [audit?.state]);
  const rows = useMemo(() => {
    const found = new Map<string, Row>();
    for (const p of plugins)
      for (const c of connectionsOf(p, connections ?? []))
        found.set(c.id, { c, plugins: [...(found.get(c.id)?.plugins ?? []), p] });
    return [...found.values()].sort(
      (a, b) => numberOf(a.c.path) - numberOf(b.c.path) || a.c.displayName.localeCompare(b.c.displayName),
    );
  }, [plugins.map((p) => p.id + p.updatedAt).join(), connections]);
  if (!ready || !connections) return <Loading label="Looking at your plugins" />;
  const row = rows.find((r) => r.c.id === params.get('id')) ?? rows[0];
  if (!row) {
    return (
      <Empty
        title="Nothing to compare yet"
        action={
          <Link className="btn" to="/systems">
            Choose a system
          </Link>
        }
      >
        Connect a system, put it in a plugin and deploy that. Then you see here what each portal has about it.
      </Empty>
    );
  }
  const has = (id: SightId) => rows.filter((r) => sightsOf(r.c)[id].has === 'yes').length;
  const hours = audit?.hours ?? '168';
  const running = audit?.state === 'running';
  const pick = (id: string, next: PortalId) => {
    setParams({ tab: 'compare', id }, { replace: true });
    setPortal(next);
  };
  return (
    <div className="compare fill">
      <div className="row compare-bar">
        <p className="grow">
          Purview has each call for{' '}
          <b>
            {has('calls')} of {rows.length}
          </b>{' '}
          connections, and Defender reads each call for <b>{has('checks')}</b>. The route decides that.
        </p>
        <Tabs
          pick
          label="How far back in Purview"
          value={hours}
          onChange={(h) => void searchAudit(h)}
          options={SPANS.map((id) => ({ id, label: PERIODS[id].label }))}
        />
        <Button
          kind="ghost"
          size="compact"
          busy={running}
          icon={<ArrowSync20Regular />}
          title={
            audit
              ? `As of ${time(new Date(audit.started).toISOString())}. It can take some minutes, and goes on without you.`
              : ''
          }
          onClick={() => {
            void searchAudit(hours);
            void news.refresh();
          }}
        >
          {running ? 'Searching Purview' : 'Look again'}
        </Button>
      </div>
      <div className="split compare-split">
        <section className="card compare-table" aria-label="What each portal has about each connection">
          <div className="compare-row compare-head">
            <span>System</span>
            {PORTAL_IDS.map((id) => (
              <span key={id}>
                {PORTALS[id].name}
                <small className="muted clip">
                  {sightsIn(id)
                    .map((s) => SIGHT_TEXT[s].short)
                    .join(' · ')}
                </small>
              </span>
            ))}
          </div>
          <Paged
            label="Connections"
            items={rows}
            height={58}
            gap={0}
            keyOf={(r) => r.c.id}
            show={params.get('id')}
            render={(r) => (
              <div className={`compare-row ${r === row ? 'on' : ''}`}>
                <button type="button" className="compare-name" onClick={() => pick(r.c.id, portal)}>
                  <PathTile path={r.c.path} size="s" />
                  <span className="grow">
                    <b className="clip" title={r.c.displayName}>
                      {nameParts(r.c.displayName).system}
                    </b>
                    <small className="muted clip">{PATH_FACTS[r.c.path].short}</small>
                  </span>
                </button>
                {PORTAL_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="compare-cell"
                    aria-pressed={r === row && portal === id}
                    onClick={() => pick(r.c.id, id)}
                  >
                    <span className="sr">
                      {nameParts(r.c.displayName).system}, {PORTALS[id].name}:
                    </span>
                    {sightsIn(id).map((s) => {
                      const { mark, text } = factOf(s, r, news.data, audit);
                      return (
                        <span key={s} className={`compare-fact ${mark}`} title={`${SIGHT_TEXT[s].title}: ${text}`}>
                          <FactMark of={mark} />
                          <span className="clip">{text}</span>
                        </span>
                      );
                    })}
                  </button>
                ))}
              </div>
            )}
          />
        </section>
        <Evidence
          key={row.c.id}
          row={row}
          portal={portal}
          onPortal={setPortal}
          news={news.data}
          audit={audit}
          onProof={onProof}
        />
      </div>
    </div>
  );
}

/** One connection in one portal: what is there, why, and how to find it. */
function Evidence({
  row,
  portal,
  onPortal,
  news,
  audit,
  onProof,
}: {
  row: Row;
  portal: PortalId;
  onPortal: (id: PortalId) => void;
  news: PortalNews | undefined;
  audit: AuditSearch | null;
  onProof: OpenProof;
}) {
  const { c, plugins } = row;
  const [opened, setOpened] = useState<AuditRecord | null>(null);
  const sights = sightsOf(c);
  const { questions, calls } = recordsAbout(c, audit?.records ?? []);
  const records = [...questions, ...calls].sort((a, b) => b.at.localeCompare(a.at));
  const page = PAGE[portal];
  const problem = portal === 'admin' ? news?.admin.problem : portal === 'defender' ? news?.defender.problem : '';
  return (
    <section
      className="card pad fill portal-view"
      aria-label={`${nameParts(c.displayName).system} in ${PORTALS[portal].name}`}
    >
      <div className="row">
        <PathTile path={c.path} size="s" />
        <span className="grow">
          <h2 className="clip" title={c.displayName}>
            <Name of={c.displayName} />
          </h2>
          <small className="muted clip" style={{ display: 'block' }} title={plugins.map((p) => p.name).join(', ')}>
            In {plugins.length > 1 ? count(plugins.length, 'plugin') : `the plugin “${plugins[0]!.name}”`}
          </small>
        </span>
        <Link className="btn ghost compact" to={`/show?${new URLSearchParams({ with: plugins[0]!.name })}`}>
          Follow a question
        </Link>
      </div>
      <Tabs
        fit
        pick
        label="Portal"
        value={portal}
        onChange={onPortal}
        options={PORTAL_IDS.map((id) => ({ id, label: PORTALS[id].name }))}
      />
      {sightsIn(portal).map((id) => {
        const { mark, text, last } = factOf(id, row, news, audit);
        const { title, proof } = SIGHT_TEXT[id];
        const own = id === 'calls' && reportsItself(c) && records.every((r) => r.operation !== 'ExecuteToolByGateway');
        return (
          <div key={id} className="fact-full">
            <h3>
              <FactMark of={mark} /> {title}: <span>{text.toLowerCase()}</span>
              {last ? <small className="muted"> {ago(last)}</small> : null}
            </h3>
            <button
              type="button"
              className="textual small"
              onClick={() => onProof(own ? 'reported' : proof, sights[id].has === 'no' ? sights[id].note : '')}
            >
              {sights[id].has === 'no' ? 'Where it works' : 'How to find it'}
            </button>
            <p className="small clip-3 fact-note" title={sights[id].note}>
              {sights[id].note}
            </p>
          </div>
        );
      })}
      {problem ? <Note tone="warn">{problem}</Note> : null}
      {portal === 'purview' && records.length ? (
        <Paged
          label="Records in Purview"
          items={records}
          height={36}
          gap={0}
          keyOf={(r) => r.id}
          render={(r) => {
            const name = toolIn(c, r);
            const tool = toolTitle(c.tools.find((t) => t.name === name) ?? { title: '', name });
            return (
              <button type="button" className="record-line" onClick={() => setOpened(r)} title="See the whole record">
                <small className="muted">{ago(r.at)}</small>
                <b className="clip">{r.operation === 'CopilotInteraction' ? 'Question' : 'Call'}</b>
                <span className="clip">{tool}</span>
                <small className={`clip ${r.error ? 'against' : 'muted'}`}>{r.error || r.person.split('@')[0]}</small>
              </button>
            );
          }}
        />
      ) : null}
      {page ? (
        <a className="small push" href={page} target="_blank" rel="noreferrer">
          Open {PORTALS[portal].full} <Open16Regular />
        </a>
      ) : null}
      {opened ? <RecordDialog record={opened} onClose={() => setOpened(null)} /> : null}
    </section>
  );
}

const KIND: Record<string, { title: string; note: string }> = {
  CopilotInteraction: {
    title: 'A question to Copilot',
    note: 'Copilot writes this record for each answer. It never holds the words.',
  },
  ExecuteToolByGateway: {
    title: 'A call at a gateway',
    note: "Microsoft's gateway leaves one record for each call. An Azure AI Gateway leaves one for each check, so usually two.",
  },
  ConnectedAIAppInteraction: {
    title: 'A call, reported by the system',
    note: 'The system tells Purview about each call by itself.',
  },
};

/** One event, first in plain words, and then exactly as Purview keeps it. */
function RecordDialog({ record, onClose }: { record: AuditRecord; onClose: () => void }) {
  const [raw, setRaw] = useState(false);
  const { title, note } = KIND[record.operation] ?? { title: record.operation, note: '' };
  const plain = inPlainWords(record.fields).map((f) => ({ ...f, value: f.say === 'When' ? time(f.value) : f.value }));
  const rows = raw || !plain.length ? record.fields.map((f) => ({ say: f.name, value: f.value, name: '' })) : plain;
  return (
    <Dialog
      wide
      title={title}
      onClose={onClose}
      foot={
        <>
          <span className="small muted grow">
            To find it in Purview, open Audit and search for the activity <b>{record.operation}</b>.
          </span>
          <a className="btn ghost compact" href="https://purview.microsoft.com/audit" target="_blank" rel="noreferrer">
            Open Audit <Open16Regular />
          </a>
        </>
      }
    >
      <div className="row">
        <p className="muted grow">{note}</p>
        <Tabs
          pick
          label="How to show it"
          value={raw ? 'raw' : 'plain'}
          onChange={(v) => setRaw(v === 'raw')}
          options={[
            { id: 'plain', label: 'In plain words' },
            { id: 'raw', label: 'As in Purview' },
          ]}
        />
      </div>
      <div className="record" style={{ height: `min(${rows.length * 30 + 12}px, 50vh)` }}>
        <Paged
          key={String(raw)}
          label="Fields"
          items={rows}
          height={30}
          gap={0}
          keyOf={(f) => f.say + f.name}
          empty={<Empty title="Purview kept no details" />}
          render={(f) => (
            <div className={`record-row ${f.name ? 'told' : ''}`}>
              <span className="muted clip" title={f.say}>
                {f.say}
              </span>
              <span className="clip" title={f.value}>
                {f.value}
              </span>
              {f.name ? (
                <small className="mono muted clip" title={f.name}>
                  {f.name}
                </small>
              ) : null}
            </div>
          )}
        />
      </div>
    </Dialog>
  );
}
