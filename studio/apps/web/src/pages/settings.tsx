import { Checkmark20Filled, CheckmarkCircle24Filled, Key24Regular, Open16Regular } from '@fluentui/react-icons';
import {
  type AuditEntry,
  checkConnection,
  type Connection,
  isManaged,
  isOwnGateway,
  PATH_FACTS,
  type PathId,
  PATHS,
  RULE_TEXT,
  type Rules,
  unguarded,
} from '@studio/core';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CopyButton } from '../components/proof.tsx';
import { Button, Empty, Field, Loading, Name, Note, Paged, PathTile, Switch, Tabs } from '../components/ui.tsx';
import { useWiqd } from '../components/wiqd.tsx';
import { api, type Etag } from '../lib/api.ts';
import { count, day, time } from '../lib/format.ts';
import { reload, setQuery, useAction, useQuery } from '../lib/query.ts';
import { useStudio } from '../lib/studio.ts';

type Item = Etag<Connection>;
const VIEWS = ['wiqd', 'rules', 'history'] as const;
type View = (typeof VIEWS)[number];
const PURPOSE: Record<View, string> = {
  wiqd: "WIQD, Microsoft's tool for plugins, does all the deploying. For that it needs a sign-in of its own.",
  rules: 'What every connection has to keep to. One that breaks a rule cannot be approved.',
  history: 'Every decision and every change that anybody made in this Studio, newest first.',
};

export function Settings() {
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v === params.get('view')) ?? 'wiqd';
  const connections = useQuery(view === 'rules' ? 'connections' : null, api.connections).data;
  const rules = useQuery(view === 'rules' ? 'rules' : null, api.rules).data;
  return (
    <div className="screen explained">
      <header className="head">
        <h1>Settings</h1>
        <Tabs
          label="View"
          value={view}
          onChange={(v) => setParams(v === 'wiqd' ? {} : { view: v })}
          options={[
            { id: 'wiqd', label: 'Deployment' },
            { id: 'rules', label: 'Rules' },
            { id: 'history', label: 'History' },
          ]}
        />
        <p className="purpose muted">{PURPOSE[view]}</p>
      </header>
      {view === 'wiqd' ? (
        <WiqdSignIn />
      ) : view === 'history' ? (
        <Activity />
      ) : connections && rules ? (
        <RulesView rules={rules} all={connections.filter((c) => c.state !== 'retired')} />
      ) : (
        <Loading />
      )}
    </div>
  );
}

const TERMS = 'https://aka.ms/wiqd/eula';

/**
 * A person makes WIQD's sign-in in a terminal of their own, because Microsoft shows it only there. The Studio tries it,
 * and keeps it where nobody can read it again.
 */
function WiqdSignIn() {
  const { me } = useStudio();
  const { deployment, ready, soon } = useWiqd();
  const [signIn, setSignIn] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [give, giving] = useAction(async () => {
    await api.signWiqdIn(signIn.trim());
    setSignIn('');
    setRenewing(false);
    reload('overview');
  }, 'It works. The Studio can deploy plugins now.');
  if (!deployment) return <Loading />;
  if (ready && !renewing) {
    return (
      <div className="wiqd fill">
        <section className="card pad wiqd-ready">
          <CheckmarkCircle24Filled />
          <h2>The Studio can deploy plugins</h2>
          <p>
            WIQD works as <b>{deployment.account}</b> until {day(deployment.until)}. {deployment.by} gave it this
            sign-in on {day(deployment.at)}.
          </p>
          {soon ? <Note tone="warn">It ends soon. Give it a new one before that.</Note> : null}
          <p className="small muted">
            It ends earlier when this person gets a new password. It is in your Key Vault. Only the Studio itself can
            read it there, and nobody can see it here.
          </p>
          {me.rights.includes('admin') ? (
            <Button kind="ghost" onClick={() => setRenewing(true)}>
              Give it a new one
            </Button>
          ) : null}
        </section>
      </div>
    );
  }
  if (!me.rights.includes('admin')) {
    return (
      <Empty icon={<Key24Regular />} title="WIQD can't deploy yet">
        An administrator of the Studio has to give WIQD a sign-in. It takes two minutes, about every three months.
      </Empty>
    );
  }
  const [terms = '', token = ''] = deployment.commands;
  return (
    <div className="split even">
      <section className="card pad fill stack wiqd-steps">
        <h2>Get a sign-in</h2>
        <p>
          In a terminal on your own PC, where Node.js is installed. It takes two minutes, and is good for about three
          months.
        </p>
        <ol className="guide">
          <li>
            <i>1</i>
            <span>
              Read{' '}
              <a href={TERMS} target="_blank" rel="noreferrer">
                WIQD's terms <Open16Regular />
              </a>
              , and agree to them with this command. They allow tests and demos, and no live environment.
              <Command text={terms} />
            </span>
          </li>
          <li>
            <i>2</i>
            <span>
              Sign in as an administrator of Microsoft 365. Answer y, and choose your account in the window that opens.
              <Command text={token} />
            </span>
          </li>
          <li>
            <i>3</i>
            <span>Copy the long text that appears. It is shown only once.</span>
          </li>
        </ol>
      </section>
      <section className="glass pad fill stack">
        <h2>Give it to the Studio</h2>
        <Field label="The long text from step 3" hint="The Studio tries it first. Then it goes into your Key Vault.">
          <textarea
            className="input mono"
            rows={5}
            value={signIn}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setSignIn(e.target.value)}
          />
        </Field>
        <label className="row">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>I agree to WIQD's terms, also for what the Studio does with it.</span>
        </label>
        <div className="row">
          <Button busy={giving} disabled={!agreed || signIn.trim().length < 100} onClick={() => void give()}>
            Try it and keep it
          </Button>
          {renewing ? (
            <Button kind="quiet" onClick={() => setRenewing(false)}>
              Cancel
            </Button>
          ) : null}
        </div>
        <Note>
          Whoever has this text can deploy plugins as you. So send it to nobody, and close the terminal afterwards. To
          take it back, change your password or end your sessions in Microsoft Entra.
        </Note>
        <ul className="ticks roomy-only">
          {[
            'Only the Studio reads it from there',
            'It is kept only in your Azure subscription',
            'It can only do what WIQD does',
          ].map((t) => (
            <li key={t}>
              <Checkmark20Filled color="#1f8a4d" /> {t}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const Command = ({ text }: { text: string }) => (
  <span className="row tip-command">
    <code className="clip" title={text}>
      {text}
    </code>
    <CopyButton text={text} label="Copy the command" compact />
  </span>
);

/** Whether Copilot can reach tools that change data, although nobody approved them. In a demo, none of them is real. */
const reachesMore = (c: Connection) => !c.demo && unguarded(c).some((t) => t.access !== 'read');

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
