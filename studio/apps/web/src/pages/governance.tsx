import {
  ArrowSync20Regular,
  ClipboardTask20Regular,
  DocumentArrowDown20Regular,
  Eye20Regular,
  Gavel20Regular,
  People20Regular,
  PersonAvailable20Regular,
  PersonChat20Regular,
  ShieldCheckmark20Regular,
} from '@fluentui/react-icons';
import {
  abilitiesOf,
  ACCESS_LABEL,
  alsoOn,
  approvalStatus,
  asksOf,
  type AuditEntry,
  audienceOf,
  callable,
  canChange,
  checkConnection,
  classOf,
  type Connection,
  identityOf,
  isManaged,
  isOwnGateway,
  isPublished,
  isRegistered,
  listOf,
  nameParts,
  newTools,
  openDecisions,
  PATH_FACTS,
  type PathId,
  PATHS,
  previewsOf,
  RULE_TEXT,
  type Rules,
  selfApproval,
  softened,
  type Tool,
  toolTitle,
  unguarded,
  watchOf,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Compare } from '../components/compare.tsx';
import { Flow } from '../components/flow.tsx';
import { type Cell, Matrix, type Step } from '../components/matrix.tsx';
import { OnlyIn } from '../components/switcher.tsx';
import {
  Button,
  Dialog,
  Empty,
  Field,
  LevelIcon,
  Loading,
  Name,
  Note,
  Paged,
  PathTile,
  Switch,
  Tabs,
} from '../components/ui.tsx';
import { api, type Etag, openFile, readAgain } from '../lib/api.ts';
import { ago, count, day, ruleWorks, time } from '../lib/format.ts';
import { messageOf, setQuery, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { useWorkspace } from '../lib/workspace.ts';
import { ToolRow } from './connect-steps.tsx';

type View = 'overview' | 'approvals' | 'changes' | 'rules' | 'activity';
type Item = Etag<Connection>;
/** Why the last check for changes couldn't read a connection, by its ID. */
type Unread = Record<string, string>;

/** Why each tab is there, in one line below the title. */
const PURPOSE: Record<View, string> = {
  overview: 'Before people use a connection: who asked for it, who said yes, and what has changed since.',
  approvals: 'Say yes or no to connections that people want to use.',
  changes: 'A supplier changed or added a tool after your yes. See what is different, and decide.',
  rules: 'What every connection has to keep to. One that breaks a rule cannot be approved.',
  activity: 'Every decision and every change that anybody made in this Studio, newest first. Calls are under Purview.',
};

const keep = (next: Item) => {
  setQuery(`connection-${next.id}`, next, 'overview', 'connections');
  return next;
};

export function Governance() {
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View | null) ?? (params.has('id') ? 'approvals' : 'overview');
  const { data } = useQuery('connections', api.connections, 15_000);
  const rules = useQuery('rules', api.rules);
  const all = (data ?? []).filter((c) => c.state !== 'retired');
  const { now, shows } = useWorkspace();
  // Somebody who follows a link to one connection sees it, whichever workspace they are in.
  const mine = all.filter((c) => shows(c) || c.id === params.get('id'));
  const waits = (c: Item) => c.review.state === 'waiting';
  const waiting = mine.filter(waits);
  const decisionsIn = (list: Item[]) => list.reduce((n, c) => n + openDecisions(c), 0);
  const decisions = decisionsIn(mine);
  /** What this view leaves out, so that no decision is ever overlooked. */
  const hidden: Partial<Record<View, { n: number; one: string }>> = {
    overview: { n: all.length - mine.length, one: 'connection' },
    approvals: { n: all.filter(waits).length - waiting.length, one: 'request' },
    changes: { n: decisionsIn(all) - decisions, one: 'change' },
  };
  const left = now ? hidden[view] : undefined;
  const [unread, setUnread] = useState<Unread>({});
  const checkAll = <CheckAll all={mine} onUnread={setUnread} />;
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Governance</h1>
        <Tabs
          label="View"
          value={view}
          onChange={(v) => setParams(v === 'overview' ? {} : { view: v })}
          options={[
            { id: 'overview', label: 'Overview' },
            { id: 'approvals', label: 'Approvals', count: waiting.length },
            { id: 'changes', label: 'Changed tools', count: decisions },
            { id: 'rules', label: 'Rules' },
            { id: 'activity', label: 'History' },
          ]}
        />
        <p className="purpose muted">{left ? <OnlyIn hidden={left.n} one={left.one} /> : PURPOSE[view]}</p>
      </header>
      {!data || !rules.data ? (
        <Loading />
      ) : view === 'overview' ? (
        <Overview all={mine} rules={rules.data} unread={unread} checkAll={checkAll} />
      ) : view === 'approvals' ? (
        <Approvals waiting={waiting} all={all} rules={rules.data} first={params.get('id')} />
      ) : view === 'changes' ? (
        <Changes all={mine} rules={rules.data} first={params.get('id')} checkAll={checkAll} />
      ) : view === 'rules' ? (
        <RulesView rules={rules.data} all={all} />
      ) : (
        <Activity />
      )}
    </div>
  );
}

// Overview: the life of a connection, with every connection as a row

function Overview({
  all,
  rules,
  unread,
  checkAll,
}: {
  all: Item[];
  rules: Rules;
  unread: Unread;
  checkAll: ReactNode;
}) {
  const plugins = useQuery('plugins', api.plugins).data ?? [];
  const on = RULE_TEXT.filter((r) => rules[r.id]).length;
  const waiting = all.filter((c) => c.review.state === 'waiting').length;
  const steps: Step[] = [
    {
      id: 'asked',
      icon: <PersonChat20Regular />,
      tone: 'plain',
      title: 'Someone asks',
      text: 'They say which system, and why people need it.',
      more: <Link to="/connect">Connect a system</Link>,
      extra: true,
    },
    {
      id: 'rules',
      icon: <Gavel20Regular />,
      tone: 'gateway',
      title: 'Your rules check it',
      text: "What breaks a rule can't be approved.",
      more: (
        <Link to="?view=rules">
          {on} of {RULE_TEXT.length} rules are on
        </Link>
      ),
      extra: true,
    },
    {
      id: 'approved',
      icon: <PersonAvailable20Regular />,
      tone: 'direct',
      title: 'Someone says yes',
      text: 'For 3, 6 or 12 months. Then somebody has to look again.',
      more: <Link to="?view=approvals">{waiting ? `${waiting} waiting` : 'Nothing is waiting'}</Link>,
    },
    {
      id: 'used',
      icon: <People20Regular />,
      tone: 'private',
      title: 'People use it',
      text: 'Only those you chose, through a plugin in Copilot.',
      more: <Link to="/plugins">{count(plugins.length, 'plugin')}</Link>,
    },
    {
      id: 'watched',
      icon: <Eye20Regular />,
      tone: 'managed',
      title: 'You look for changes',
      text: 'A supplier can change a tool later. You decide when to look.',
      more: checkAll,
    },
  ];
  const cells = (c: Item): Cell[] => {
    const checks = checkConnection(c, rules, all);
    const stops = checks.filter((k) => k.level === 'stop');
    // The rule is kept, but it can't keep Copilot from what nobody approved here. That is the first thing to know.
    const gap = rules.gatewayForChanges && reachesMore(c);
    const notes = checks
      .filter((k) => k.level === 'warn')
      .sort((a, b) => (gap ? Number(b.id === 'open-tools') - Number(a.id === 'open-tools') : 0));
    const inside = plugins.filter((p) => p.connections.includes(c.id)).map((p) => p.name);
    return [
      {
        mark: 'yes',
        text: c.createdBy.name,
        note: c.business.purpose || 'No reason given yet',
        full: c.business.purpose,
      },
      stops.length && approvalStatus(c) === 'valid'
        ? {
            mark: 'partly',
            text: 'Approved before',
            note: `Now: ${stops[0]!.title}`,
            full: `${stops[0]!.title}. ${stops[0]!.detail} The next approval needs this.`,
          }
        : stops.length
          ? {
              mark: 'no',
              text: `${count(stops.length, 'thing')} to fix`,
              note: stops[0]!.title,
              full: stops[0]!.detail,
            }
          : {
              mark: gap ? 'partly' : 'yes',
              text: 'Fits your rules',
              note:
                notes.length > 1 ? `${notes[0]!.title} (+${notes.length - 1})` : (notes[0]?.title ?? 'Nothing to add'),
              full: notes.map((n) => `${n.title}. ${n.detail}`).join(' '),
            },
      approvedCell(c),
      c.state === 'live'
        ? {
            mark: inside.length ? 'yes' : 'partly',
            text: audienceOf(c, c.createdBy.name),
            note: inside.length ? `In ${inside.join(', ')}` : 'In no plugin yet, so nobody sees it',
          }
        : { mark: 'none', text: c.state === 'paused' ? 'Paused' : 'Not yet', note: 'It is not live' },
      changesCell(c, unread[c.id] ?? ''),
    ];
  };
  return (
    <Matrix
      title="The life of a connection"
      text="Every row is one of yours. Read it from left to right."
      steps={steps}
      items={all}
      cells={cells}
      to={(c) => `/connections/${c.id}`}
      empty={
        <Empty title="No connections yet" action={<Link to="/connect">Connect your first system</Link>}>
          Each one then has its own row here.
        </Empty>
      }
    />
  );
}

/** Whether Copilot can reach tools that change data, although nobody approved them. In a demo, none of them is real. */
const reachesMore = (c: Connection) => !c.demo && unguarded(c).some((t) => t.access !== 'read');

/** What the supplier did to the tools since the approval, and what somebody decided about it. */
function changesCell(c: Connection, problem: string): Cell {
  const held = isPublished(c);
  const fresh = newTools(c).length;
  if (openDecisions(c)) {
    const what = [c.pending.length ? `${c.pending.length} changed` : '', fresh ? `${fresh} new` : ''].filter(Boolean);
    return {
      mark: 'act',
      text: <Link to={`?view=changes&id=${c.id}`}>{what.join(', ')}</Link>,
      note: held ? 'Off until you decide' : 'Already in use',
    };
  }
  if (problem) return { mark: 'partly', text: "Couldn't be read", note: problem, full: problem };
  const refused = c.tools.filter((t) => t.mark === 'refused' && !t.enabled);
  if (refused.length) {
    return {
      mark: held ? 'yes' : 'partly',
      text: `${count(refused.length, 'tool')} refused`,
      note: held ? `${refused.length > 1 ? 'They stay' : 'It stays'} off` : 'Copilot can still reach it',
      full: `Refused: ${refused.map(toolTitle).join(', ')}.`,
    };
  }
  if (!canChange(c)) return { mark: 'yes', text: "Can't change", note: 'Its tools come from your file' };
  return c.lastScan
    ? { mark: 'yes', text: 'No change', note: `Looked ${ago(c.lastScan.at)}` }
    : { mark: 'none', text: 'Not checked yet', note: c.state === 'live' ? 'Since it went live' : '' };
}

function approvedCell(c: Connection): Cell {
  if (c.review.state === 'waiting') {
    return {
      mark: 'act',
      text: <Link to={`?view=approvals&id=${c.id}`}>Waiting for a yes</Link>,
      note: `Sent ${ago(c.review.at)}`,
    };
  }
  if (c.review.state === 'returned') return { mark: 'partly', text: 'Sent back', note: `By ${c.review.by?.name}` };
  const status = approvalStatus(c);
  if (status === 'none') return { mark: 'none', text: 'Not sent yet', note: 'Still a draft' };
  const until = day(c.approval!.until);
  return {
    valid: {
      mark: 'yes' as const,
      text: c.approval!.by.name,
      note: `${c.approval!.self ? 'Own work, until' : 'Until'} ${until}`,
    },
    changed: { mark: 'act' as const, text: 'Needs a new yes', note: 'It changed after the last one' },
    expired: { mark: 'act' as const, text: 'Needs a new yes', note: `The last one ended on ${until}` },
  }[status];
}

/** Reads every live connection's tools again, a few at a time, as the signed-in person. */
function CheckAll({ all, onUnread }: { all: Item[]; onUnread: (unread: Unread) => void }) {
  const { me } = useStudio();
  const [done, setDone] = useState(0);
  const live = all.filter((c) => c.state === 'live' && canChange(c));
  const [run, busy] = useAction(
    async () => {
      setDone(0);
      const unread: Unread = {};
      let changed = 0;
      let held = 0;
      const left = [...live];
      const work = async () => {
        for (let c = left.shift(); c; c = left.shift()) {
          let now = c;
          try {
            now = keep(await readAgain(c, true));
            if (openDecisions(now) > openDecisions(c) || now.lastScan?.added.length) changed++;
          } catch (error) {
            unread[c.id] = messageOf(error);
          }
          held += openDecisions(now);
          setDone((n) => n + 1);
        }
      };
      // One that only Cowork's environment reaches can take two minutes. The others needn't wait for it.
      await Promise.all([work(), work(), work(), work()]);
      onUnread(unread);
      return { changed, held, missed: live.filter((c) => unread[c.id]).map((c) => c.displayName) };
    },
    ({ changed, held, missed }) =>
      [
        changed ? `${count(changed, 'connection')} changed.` : held ? 'Nothing new.' : 'Nothing has changed.',
        held ? `${count(held, 'change waits', 'changes wait')} for your decision.` : '',
        missed.length > 2
          ? `${missed.length} connections couldn't be read. The overview says why.`
          : missed.length
            ? `${missed.join(' and ')} couldn't be read. The overview says why.`
            : '',
      ]
        .filter(Boolean)
        .join(' '),
  );
  if (!me.rights.includes('build') || !live.length) return null;
  return (
    <button type="button" className="textual" disabled={busy} onClick={() => void run()}>
      <ArrowSync20Regular className={busy ? 'turning' : ''} />
      {busy ? `${done} of ${live.length} checked` : 'Check all now'}
    </button>
  );
}

// Approvals: one decision at a time, with facts instead of ticks

function Approvals({
  waiting,
  all,
  rules,
  first,
}: {
  waiting: Item[];
  all: Item[];
  rules: Rules;
  first: string | null;
}) {
  const [picked, setPicked] = useState(first);
  const c = waiting.find((x) => x.id === picked) ?? waiting[0];
  if (!c) {
    return (
      <Empty
        icon={<ClipboardTask20Regular />}
        title="Nothing is waiting"
        action={<Link to="?">See who approved what</Link>}
      >
        When somebody sends a connection for approval, you decide here. You see what Copilot could do with it, who would
        get it, and what watches over it.
      </Empty>
    );
  }
  return (
    <div className={waiting.length > 1 ? 'review' : 'fill single'}>
      {waiting.length > 1 ? (
        <section className="card pad fill" style={{ display: 'grid' }}>
          <Paged
            label="Waiting for approval"
            items={waiting}
            height={64}
            gap={8}
            keyOf={(x) => x.id}
            show={c.id}
            render={(x) => (
              <button type="button" className="item" aria-current={x.id === c.id} onClick={() => setPicked(x.id)}>
                <PathTile path={x.path} size="s" />
                <span className="grow">
                  <b className="clip" style={{ display: 'block' }} title={x.displayName}>
                    <Name of={x.displayName} />
                  </b>
                  <span className="small muted clip" style={{ display: 'block' }}>
                    {x.review.by?.name}, {ago(x.review.at)}
                  </span>
                </span>
              </button>
            )}
          />
        </section>
      ) : null}
      <Decision key={c.id} c={c} all={all} rules={rules} />
    </div>
  );
}

function Decision({ c, all, rules }: { c: Item; all: Item[]; rules: Rules }) {
  const { me } = useStudio();
  const [returning, setReturning] = useState(false);
  const [comment, setComment] = useState('');
  const through = isPublished(c);
  const needsSecret = through && asksOf(c.signIn).length > 0;
  // WIQD makes some of them, which takes a while.
  const canPublish = me.rights.includes('build') && !needsSecret && (!isManaged(c.path) || isRegistered(c));
  const [live, setLive] = useState(true);
  const [approve, approving] = useAction(
    async () => {
      const next = keep(await api.approve(c.id));
      if (canPublish && live) keep(await api.publish(c.id));
      return next;
    },
    (n) => `${n.displayName} is approved${canPublish && live ? ' and live' : ''}.`,
  );
  const [sendBack, sending] = useAction(async () => {
    keep(await api.sendBack(c.id, comment));
    setReturning(false);
    setComment('');
  }, 'Sent back with your comment.');

  const own = c.review.by?.id === me.id;
  const blocked = own && !selfApproval(c, rules);
  const ruled = ruleWorks(useQuery('calls-24', () => api.calls(24)).data?.totals ?? []);
  const canApprove = me.rights.includes('approve') && !blocked;
  const attention = checkConnection(c, rules, all).filter((k) => k.level === 'warn' || k.level === 'stop');
  const { read, write, destructive } = abilitiesOf(c.tools);
  const effects = [...destructive, ...write];
  const who = audienceOf(c, c.createdBy.name);
  const identity = identityOf(c);
  const watch = watchOf(c);
  const previews = previewsOf(c);
  const until = new Date(Date.now() + c.protection.reviewDays * 86_400_000).toISOString();
  return (
    <section className="card pad fill decision">
      <div className="row">
        <PathTile path={c.path} />
        <div className="grow">
          <h2 className="clip" title={c.displayName}>
            <Name of={c.displayName} />
          </h2>
          <p className="clip" title={c.business.purpose}>
            <span className="muted">
              {c.review.by?.name} asked {ago(c.review.at)}:
            </span>{' '}
            {c.business.purpose}
          </p>
        </div>
        <Button
          kind="quiet"
          size="compact"
          icon={<DocumentArrowDown20Regular />}
          onClick={() => void openFile(`/connections/${c.id}/riskpack`)}
        >
          Risk pack for security
        </Button>
      </div>
      <div className="roomy-only">
        <Flow connection={c} still />
      </div>
      {attention.length ? (
        <Note tone={attention.some((k) => k.level === 'stop') ? 'stop' : 'warn'}>
          <span className="clip-2">
            <b>Look at this first.</b> {attention.map((k) => k.title).join('. ')}.
          </span>
        </Note>
      ) : null}
      <div className="thirds facts-row fill">
        <Facts title="What Copilot could do">
          <Fact icon="look">
            {read.length ? `Look things up with ${count(read.length, 'tool')}` : 'Nothing to look up'}
          </Fact>
          {effects.slice(0, effects.length > 3 ? 2 : 3).map((t) => (
            <Fact key={t.name} icon={t.access === 'destructive' ? 'warn' : 'info'}>
              {toolTitle(t)}: <span className="muted">{ACCESS_LABEL[t.access].toLowerCase()}</span>
            </Fact>
          ))}
          {effects.length > 3 ? <Fact icon="info">{effects.length - 2} more change data</Fact> : null}
          {effects.length ? null : softened(callable(c.tools)).length ? (
            <Fact icon="warn">Its maker says that it can't change anything</Fact>
          ) : (
            <Fact icon="ok">It can't change anything</Fact>
          )}
          <li>
            <Link className="small" to={`/connections/${c.id}?view=tools`}>
              See all {count(c.tools.length, 'tool')}
            </Link>
          </li>
        </Facts>
        <Facts title="Who would get it">
          <Fact icon="people">{who}</Fact>
          <Fact icon={identity.who === 'person' ? 'ok' : 'warn'}>The system sees {identity.label.toLowerCase()}</Fact>
          <Fact icon={/confidential/.test(c.business.dataClass ?? '') ? 'info' : 'look'}>
            {classOf(c)} data, <span className="muted">says its maker</span>
          </Fact>
          <Fact icon="people">{c.business.owner?.name} answers for it</Fact>
        </Facts>
        <Facts title="What watches over it">
          <Fact icon={watch.calls.has === 'yes' ? 'ok' : 'warn'}>
            Each call: {watch.calls.text.toLowerCase()}, <span className="muted">{watch.calls.note.toLowerCase()}</span>
          </Fact>
          <Fact icon={watch.stops.has === 'no' ? 'warn' : 'info'}>
            {watch.stops.has === 'no' || !(through || isRegistered(c))
              ? watch.stops.why
              : ruled
                ? 'Your Defender rule stops calls for their content'
                : 'No call is stopped for its content until Defender has a rule'}
          </Fact>
          {through && c.protection.callsPerMinute ? (
            <Fact icon="ok">At most {c.protection.callsPerMinute} calls a minute for each person</Fact>
          ) : null}
          {previews.length ? <Fact icon="info">Still a preview: {listOf(previews)}</Fact> : null}
        </Facts>
      </div>
      <div className="foot">
        <p className="small muted grow">
          {blocked
            ? 'You sent this yourself, so someone else has to approve it.'
            : `Your yes lasts until ${day(until)}. It lets any plugin use this connection, for ${who}.`}
        </p>
        <span className="end">
          <Button kind="ghost" disabled={!canApprove} onClick={() => setReturning(true)}>
            Send back
          </Button>
          {canPublish ? (
            <label className="row small">
              <input
                type="checkbox"
                checked={live}
                disabled={!canApprove}
                onChange={(e) => setLive(e.target.checked)}
              />
              Make it live now
            </label>
          ) : null}
          <Button busy={approving} disabled={!canApprove} onClick={() => void approve()}>
            Approve
          </Button>
        </span>
      </div>
      {returning ? (
        <Dialog
          title="Send it back"
          onClose={() => setReturning(false)}
          foot={
            <span className="end">
              <Button kind="quiet" onClick={() => setReturning(false)}>
                Cancel
              </Button>
              <Button busy={sending} disabled={!comment.trim()} onClick={() => void sendBack()}>
                Send back
              </Button>
            </span>
          }
        >
          <p className="muted">Nothing goes live. {c.review.by?.name} sees your comment and can try again.</p>
          <Field label="What has to change, or why not?">
            <textarea
              className="input"
              rows={4}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        </Dialog>
      ) : null}
    </section>
  );
}

const Facts = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="panel">
    <h3>{title}</h3>
    <ul className="ticks">{children}</ul>
  </section>
);

function Fact({ icon, children }: { icon: 'ok' | 'info' | 'warn' | 'look' | 'people'; children: ReactNode }) {
  return (
    <li>
      {icon === 'look' ? (
        <Eye20Regular aria-hidden="true" />
      ) : icon === 'people' ? (
        <People20Regular aria-hidden="true" />
      ) : (
        <LevelIcon level={icon} />
      )}
      <span className="clip-2">{children}</span>
    </li>
  );
}

// Changed tools: what is different, one decision at a time

/** One decision: about a tool that changed, or about all the new tools of a connection together. */
type Choice = { id: string; c: Item } & ({ kind: 'changed'; now: Tool; was: Tool } | { kind: 'new'; tools: Tool[] });

const choicesOf = (all: Item[]): Choice[] =>
  all.flatMap((c) => [
    ...c.pending.flatMap((now): Choice[] => {
      const was = c.tools.find((t) => t.name === now.name);
      return was ? [{ id: `${c.id}/${now.name}`, c, kind: 'changed', now, was }] : [];
    }),
    ...(newTools(c).length ? [{ id: `${c.id}/`, c, kind: 'new' as const, tools: newTools(c) }] : []),
  ]);

const titleOf = (x: Choice) => (x.kind === 'changed' ? toolTitle(x.now) : count(x.tools.length, 'new tool'));

function Changes({
  all,
  rules,
  first,
  checkAll,
}: {
  all: Item[];
  rules: Rules;
  first: string | null;
  checkAll: ReactNode;
}) {
  const list = choicesOf(all);
  const [picked, setPicked] = useState<string | null>(null);
  const at = list.find((x) => x.id === picked) ?? list.find((x) => x.c.id === first) ?? list[0];
  if (!at) {
    const looked = all.flatMap((c) => (c.lastScan ? [c.lastScan.at] : [])).sort();
    return (
      <Empty icon={<ShieldCheckmark20Regular />} title="No surprises" action={checkAll}>
        When a supplier changes a tool that you approved, or adds one, it appears here. Behind your own gateway it waits
        for your decision. {looked.length ? `The Studio last looked ${ago(looked.at(-1))}.` : ''}
      </Empty>
    );
  }
  return (
    <div className={list.length > 1 ? 'review' : 'fill single'}>
      {list.length > 1 ? (
        <section className="card pad fill" style={{ display: 'grid' }}>
          <Paged
            label="Changed tools"
            items={list}
            height={64}
            gap={8}
            keyOf={(x) => x.id}
            show={at.id}
            render={(x) => (
              <button type="button" className="item" aria-current={x.id === at.id} onClick={() => setPicked(x.id)}>
                <PathTile path={x.c.path} size="s" />
                <span className="grow">
                  <b className="clip" style={{ display: 'block' }}>
                    {titleOf(x)}
                  </b>
                  <span className="small muted clip" style={{ display: 'block' }}>
                    <Name of={x.c.displayName} />
                  </span>
                </span>
              </button>
            )}
          />
        </section>
      ) : null}
      <section key={at.id} className="card pad fill decision">
        <div className="row">
          <PathTile path={at.c.path} />
          <div className="grow">
            <h2 className="clip">
              {titleOf(at)}{' '}
              <span className="aside">
                on <Name of={at.c.displayName} />
              </span>
            </h2>
            <p className="muted">{stateOf(at)}</p>
          </div>
        </div>
        {at.kind === 'changed' ? <ChangedTool {...at} all={all} rules={rules} /> : <NewTools {...at} />}
      </section>
    </div>
  );
}

/** Where a change stands, before anybody decided about it. */
function stateOf(x: Choice): string {
  const held = isPublished(x.c);
  if (x.kind === 'changed') {
    return held
      ? 'On hold. Your gateway stopped offering it when the Studio saw the change.'
      : 'Copilot already uses the new version, because nothing holds it back on this path.';
  }
  const [them, are] = x.tools.length > 1 ? ['them', 'They are'] : ['it', 'It is'];
  return held
    ? `The supplier added ${them} after your yes. ${are} off, and Copilot doesn't see ${them}.`
    : `The supplier added ${them} after your yes. Copilot can already use ${them}, because nothing holds ${them} back on this path.`;
}

/** What takes a tool away from Copilot, where refusing it here doesn't. */
const howToStop = (c: Connection) =>
  isRegistered(c)
    ? 'To stop it, block the tool in the admin center.'
    : isOwnGateway(c.path)
      ? 'To stop it, take the tool off the list at your gateway.'
      : 'To stop it, withdraw the plugin.';

/** Names of connections in a sentence. Several to one system need its name only once: "HR (direct and private)". */
function listed(all: Item[]): string {
  const systems = new Map<string, string[]>();
  for (const { displayName } of all) {
    const { system, note } = nameParts(displayName);
    systems.set(system, [...(systems.get(system) ?? []), ...(note ? [note] : [])]);
  }
  const names = [...systems].map(([system, notes]) => (notes.length ? `${system} (${notes.join(' and ')})` : system));
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ');
}

function ChangedTool({ c, now, was, all, rules }: { c: Item; now: Tool; was: Tool; all: Item[]; rules: Rules }) {
  const { me } = useStudio();
  const held = isPublished(c);
  const others = alsoOn(c, now.name, all);
  const [everywhere, setEverywhere] = useState(true);
  const [settle, busy] = useAction(
    async (decision: 'accept' | 'refuse') => {
      const places = decision === 'refuse' && everywhere ? [c, ...others] : [c];
      await Promise.all(places.map(async (place) => keep(await api.settle(place.id, decision, [now.name]))));
      return { decision, places };
    },
    ({ decision, places }) => {
      if (decision === 'accept')
        return held ? 'Accepted. It is back in use.' : 'Accepted. This is the approved version.';
      const open = places.filter((p) => !isPublished(p));
      const where = places.length > 1 ? `Refused on ${places.length} connections.` : 'Refused.';
      return open.length
        ? `${where} Copilot can still use it on ${listed(open)}, because nothing holds it back there.`
        : `${where} It stays off.`;
    },
  );
  const mayDecide = me.rights.includes('approve');
  const own = c.createdBy.id === me.id && !selfApproval(c, rules);
  return (
    <>
      <div className="two fill versions">
        <Compare title="What you approved" tone="ok" tool={was} other={now} />
        <Compare title="What it says now" tone="warn" tool={now} other={was} />
      </div>
      <p className="small muted">
        Copilot decides by this text when to use a tool and what to send. New words are marked.
      </p>
      {others.length ? (
        <label className="row" title={others.map((o) => o.displayName).join(', ')}>
          <input
            type="checkbox"
            checked={everywhere}
            disabled={!mayDecide}
            onChange={(e) => setEverywhere(e.target.checked)}
          />
          <span className="clip">
            If I refuse it, refuse the same tool on <b>{listed(others)}</b> too.
          </span>
        </label>
      ) : null}
      <div className="foot">
        <span className="small muted grow">
          {own
            ? 'You made this connection, so somebody else has to accept a change.'
            : held
              ? 'Accept it, and people can use it again. Refuse it, and it stays off.'
              : `Refusing it here only puts that on record. ${howToStop(c)}`}
        </span>
        <span className="end">
          <Button kind="ghost" busy={busy} disabled={!mayDecide} onClick={() => void settle('refuse')}>
            Refuse it
          </Button>
          <Button busy={busy} disabled={!mayDecide || own} onClick={() => void settle('accept')}>
            Accept the change
          </Button>
        </span>
      </div>
    </>
  );
}

function NewTools({ c, tools }: { c: Item; tools: Tool[] }) {
  const { me } = useStudio();
  const navigate = useNavigate();
  const held = isPublished(c);
  const [refuse, busy] = useAction(
    async () => {
      const names = tools.map((t) => t.name);
      keep(await api.settle(c.id, 'refuse', names));
    },
    held
      ? 'Refused. Nothing changes for the people who use this connection.'
      : 'Refused. Copilot can still use it, because nothing holds it back on this path.',
  );
  return (
    <>
      <div className="fill">
        <Paged
          label="New tools"
          items={tools}
          height={58}
          gap={8}
          keyOf={(t) => t.name}
          render={(t) => <ToolRow tool={t} way={c} />}
        />
      </div>
      <div className="foot">
        <span className="small muted grow">
          {held
            ? 'To use one, switch it on. The connection then needs a new yes.'
            : `Refusing only puts that on record. ${howToStop(c)}`}
        </span>
        <span className="end">
          <Button
            kind="ghost"
            disabled={!me.rights.includes('build')}
            onClick={() => void navigate(`/connect?id=${c.id}&step=tools`)}
          >
            Choose what to switch on
          </Button>
          <Button busy={busy} disabled={!me.rights.includes('approve')} onClick={() => void refuse()}>
            {held ? (tools.length > 1 ? 'Keep them off' : 'Keep it off') : 'Refuse'}
          </Button>
        </span>
      </div>
    </>
  );
}

// Rules: what each one means for the connections there are

/** Connections that break a rule, or would if it were on. The rule for approvals says nothing about older ones. */
function breaking(id: keyof Rules, all: Item[], rules: Rules): Item[] {
  if (id === 'separateApprover') return all.filter((c) => c.approval?.self);
  const stops = (c: Item, on: boolean) =>
    checkConnection(c, { ...rules, [id]: on }).filter((k) => k.level === 'stop').length;
  return all.filter((c) => stops(c, true) > stops(c, false));
}

/** Rules that leave demos alone, because nothing in a demo is real. */
const SPARES_DEMOS: (keyof Rules)[] = [
  'separateApprover',
  'gatewayForChanges',
  'approvedOnly',
  'purviewForConfidential',
];

function RulesView({ rules, all }: { rules: Rules; all: Item[] }) {
  const { me } = useStudio();
  const [change] = useAction(async (next: Rules) => {
    setQuery('rules', next);
    setQuery('rules', await api.setRules(next), 'connections');
  }, 'Saved. New approvals follow these rules.');
  return (
    <div className="rules fill">
      <Paged
        label="Rules"
        items={RULE_TEXT}
        height={112}
        stretch={150}
        minWidth={360}
        maxColumns={3}
        gap={16}
        keyOf={(r) => r.id}
        render={(r) => {
          const against = breaking(r.id, all, rules).filter((c) => !c.demo);
          const names = against.map((c) => c.displayName).join(', ');
          // Some rules leave demos alone. Without that, these would break them.
          const strict = all.filter((c) => c.demo).map((c) => ({ ...c, demo: '' }));
          const exempt = SPARES_DEMOS.includes(r.id) ? breaking(r.id, strict, rules).length : 0;
          // This one decides what can be approved. Copilot reaches the rest all the same where no gateway hides it.
          const reached = r.id === 'gatewayForChanges' && rules[r.id] ? all.filter(reachesMore) : [];
          return (
            <div className="card rule">
              <span className="grow">
                <h2>{r.title}</h2>
                <p className="muted clip-2">{r.detail}</p>
                <small
                  className={`clip ${against.length || reached.length ? 'against' : 'muted'}`}
                  title={names || reached.map((c) => c.displayName).join(', ')}
                >
                  {!against.length
                    ? reached.length
                      ? `Kept, but Copilot reaches such tools on ${count(reached.length, 'connection')}.`
                      : exempt
                        ? `Every connection fits, apart from ${count(exempt, 'demo')}.`
                        : 'Every connection fits.'
                    : r.id === 'separateApprover'
                      ? `${against.length} approved by their own maker`
                      : `${rules[r.id] ? 'Breaks it' : 'Would break it'}: ${names}`}
                </small>
              </span>
              <Switch
                label={r.title}
                on={rules[r.id]}
                disabled={!me.rights.includes('admin')}
                onChange={(on) => void change({ ...rules, [r.id]: on })}
              />
            </div>
          );
        }}
      />
      <section className="glass pad">
        <p className="eyebrow">What can be approved on each path, except for demos</p>
        <div className="effects">
          {PATHS.map((path) => {
            const { ok, text } = effectOf(path, rules);
            return (
              <div key={path} className={ok ? '' : 'off'}>
                <PathTile path={path} size="s" />
                <span className="grow">
                  <b>{PATH_FACTS[path].title}</b>
                  <span className="small muted clip-2">{text}</span>
                </span>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/** Says in one line what the rules let somebody approve on a path. */
function effectOf(path: PathId, rules: Rules): { ok: boolean; text: string } {
  const own = isOwnGateway(path);
  if (rules.releasedOnly && isManaged(path)) return { ok: false, text: 'Nothing, because it is a preview' };
  const does =
    !rules.gatewayForChanges || own
      ? 'Reading and changing'
      : path === 'direct'
        ? 'Only reading'
        : 'Reading, changing if registered';
  const limit = !rules.purviewForConfidential ? '' : own ? ', confidential if checked' : ', nothing confidential';
  const rest = rules.approvedOnly && !own ? ', and only if nothing else is offered' : '';
  return { ok: true, text: `${does}${limit}${rules.noDestructive ? ', no deleting' : ''}${rest}` };
}

// History

function Activity() {
  const { data } = useQuery('activity', api.activity, 20_000);
  if (!data) return <Loading />;
  return (
    <section className="card pad fill" style={{ display: 'grid' }}>
      <Paged
        label="History"
        items={data}
        height={42}
        gap={0}
        keyOf={(e: AuditEntry) => e.id}
        empty={<Empty title="Nothing has happened yet" />}
        render={(e: AuditEntry) => (
          <div className="table">
            <div className="tr activity-row">
              <span className="muted">{time(e.at)}</span>
              <b className="clip">{e.who.name}</b>
              <span className="clip">{e.action}</span>
              <span className="clip" title={e.target}>
                <Name of={e.target} />
              </span>
              <span className="muted clip" title={e.detail}>
                {e.detail}
              </span>
            </div>
          </div>
        )}
      />
    </section>
  );
}
