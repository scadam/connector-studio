import {
  ArrowSync20Regular,
  ClipboardTask20Regular,
  DocumentArrowDown20Regular,
  Eye20Regular,
  People20Regular,
} from '@fluentui/react-icons';
import {
  abilitiesOf,
  ACCESS_LABEL,
  alsoOn,
  asksOf,
  audienceOf,
  callable,
  canChange,
  checkConnection,
  classOf,
  type Connection,
  identityOf,
  isInAgent365,
  isManaged,
  isOwnGateway,
  isPublished,
  listOf,
  nameParts,
  newTools,
  openDecisions,
  previewsOf,
  type Rules,
  selfApproval,
  softened,
  type Tool,
  toolTitle,
  watchOf,
} from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Compare } from '../components/compare.tsx';
import { Flow } from '../components/flow.tsx';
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
  Pill,
} from '../components/ui.tsx';
import { api, type Etag, openFile, readAgain } from '../lib/api.ts';
import { ago, count, day, ruleWorks } from '../lib/format.ts';
import { messageOf, setQuery, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';
import { ToolRow } from './connect-steps.tsx';

type Item = Etag<Connection>;

const keep = (next: Item) => {
  setQuery(`connection-${next.id}`, next, 'overview', 'connections');
  return next;
};

/** How many decisions wait: requests for approval, and what suppliers changed since. */
export const waitingIn = (all: Connection[]): number =>
  all.reduce((n, c) => n + (c.review.state === 'waiting' ? 1 : 0) + choicesOf([c]).length, 0);

/** Everything that waits for somebody's decision, in one list: requests first, then what suppliers changed. */
export function Decide({ all, shown, first }: { all: Item[]; shown: Item[]; first: string | null }) {
  const rules = useQuery('rules', api.rules).data;
  const [picked, setPicked] = useState<string | null>(null);
  if (!rules) return <Loading />;
  const list: Choice[] = [
    ...shown.filter((c) => c.review.state === 'waiting').map((c) => ({ id: `${c.id}/ask`, c, kind: 'ask' as const })),
    ...choicesOf(shown),
  ];
  const at = list.find((x) => x.id === picked) ?? list.find((x) => x.c.id === first) ?? list[0];
  if (!at) {
    const looked = shown.flatMap((c) => (c.lastScan ? [c.lastScan.at] : [])).sort();
    return (
      <Empty icon={<ClipboardTask20Regular />} title="Nothing waits for you" action={<CheckAll all={shown} />}>
        Two things appear here: a connection that somebody wants to use, and a tool that a supplier changed after your
        yes. {looked.length ? `The Studio last looked for changes ${ago(looked.at(-1))}.` : ''}
      </Empty>
    );
  }
  return (
    <div className={list.length > 1 ? 'review' : 'fill single'}>
      {list.length > 1 ? (
        <section className="card pad fill decide-list">
          <Paged
            label="Waiting for a decision"
            items={list}
            height={64}
            gap={8}
            keyOf={(x) => x.id}
            show={at.id}
            render={(x) => (
              <button type="button" className="item" aria-current={x.id === at.id} onClick={() => setPicked(x.id)}>
                <PathTile path={x.c.path} size="s" />
                <span className="grow">
                  <b className="clip" style={{ display: 'block' }} title={x.c.displayName}>
                    <Name of={x.c.displayName} />
                  </b>
                  <span className="small muted clip" style={{ display: 'block' }}>
                    {x.kind === 'ask' ? `${x.c.review.by?.name}, ${ago(x.c.review.at)}` : titleOf(x)}
                  </span>
                </span>
                <Pill tone={x.kind === 'ask' ? 'info' : 'warn'}>
                  {x.kind === 'ask' ? 'Request' : x.kind === 'new' ? 'New' : 'Changed'}
                </Pill>
              </button>
            )}
          />
          <CheckAll all={shown} />
        </section>
      ) : null}
      {at.kind === 'ask' ? (
        <Decision key={at.id} c={at.c} all={all} rules={rules} />
      ) : (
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
      )}
    </div>
  );
}

/** Reads every live connection's tools again, a few at a time, as the signed-in person. */
export function CheckAll({ all }: { all: Item[] }) {
  const { me } = useStudio();
  const [done, setDone] = useState(0);
  const live = all.filter((c) => c.state === 'live' && canChange(c));
  const [run, busy] = useAction(
    async () => {
      setDone(0);
      const unread: Record<string, string> = {};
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
      const failed = live.filter((c) => unread[c.id]);
      return { changed, held, missed: failed.map((c) => c.displayName), reasons: failed.map((c) => unread[c.id]) };
    },
    ({ changed, held, missed, reasons }) =>
      [
        changed ? `${count(changed, 'connection')} changed.` : held ? 'Nothing new.' : 'Nothing has changed.',
        held ? `${count(held, 'change waits', 'changes wait')} for your decision.` : '',
        missed.length > 2
          ? `${missed.length} connections couldn't be read.`
          : missed.length
            ? `${missed.join(' and ')} couldn't be read: ${reasons[0]}`
            : '',
      ]
        .filter(Boolean)
        .join(' '),
  );
  if (!me.rights.includes('build') || !live.length) return null;
  return (
    <button type="button" className="textual" disabled={busy} onClick={() => void run()}>
      <ArrowSync20Regular className={busy ? 'turning' : ''} />
      {busy ? `${done} of ${live.length} checked` : 'Look for changes now'}
    </button>
  );
}

function Decision({ c, all, rules }: { c: Item; all: Item[]; rules: Rules }) {
  const { me } = useStudio();
  const [returning, setReturning] = useState(false);
  const [comment, setComment] = useState('');
  const through = isPublished(c);
  const needsSecret = through && asksOf(c.signIn).length > 0;
  // WIQD makes some of them, which takes a while.
  const canPublish = me.rights.includes('build') && !needsSecret && (!isManaged(c.path) || isInAgent365(c));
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
            {watch.stops.has === 'no' || !(through || isInAgent365(c))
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

/** One decision: about a request, a tool that changed, or all the new tools of a connection together. */
type Choice = { id: string; c: Item } & (
  { kind: 'ask' } | { kind: 'changed'; now: Tool; was: Tool } | { kind: 'new'; tools: Tool[] }
);
type Change = Exclude<Choice, { kind: 'ask' }>;

const choicesOf = (all: Item[]): Change[] =>
  all.flatMap((c) => [
    ...c.pending.flatMap((now): Change[] => {
      const was = c.tools.find((t) => t.name === now.name);
      return was ? [{ id: `${c.id}/${now.name}`, c, kind: 'changed', now, was }] : [];
    }),
    ...(newTools(c).length ? [{ id: `${c.id}/`, c, kind: 'new' as const, tools: newTools(c) }] : []),
  ]);

const titleOf = (x: Change) => (x.kind === 'changed' ? toolTitle(x.now) : count(x.tools.length, 'new tool'));

/** Where a change stands, before anybody decided about it. */
function stateOf(x: Change): string {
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
  isInAgent365(c)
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
