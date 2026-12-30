import {
  ArrowRight20Regular,
  Certificate16Regular,
  Info16Regular,
  Key16Regular,
  LockOpen16Regular,
  Open16Regular,
  Person16Regular,
  PersonAccounts20Regular,
  PlugConnected20Regular,
  PlugConnectedSettings20Regular,
  PlugDisconnected20Regular,
  PuzzlePiece20Regular,
} from '@fluentui/react-icons';
import {
  type Account,
  ACCOUNT_TEXT,
  ACCOUNTS,
  canBuildWith,
  type ConnectorEntry,
  connectorDocs,
  countUses,
  findConnectors,
  guessConnectors,
  SOURCES,
  type Use,
  USE_TEXT,
  USES,
} from '@studio/core';
import { type ReactNode, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Dialog, Empty, Paged, Pill, Tabs, type Tone } from '../components/ui.tsx';
import { CONNECTORS } from '../lib/connectors.ts';
import { count, day } from '../lib/format.ts';

const USE: Record<Use, { icon: typeof Key16Regular; tone: Tone }> = {
  plugin: { icon: PuzzlePiece20Regular, tone: 'ok' },
  server: { icon: PlugConnected20Regular, tone: 'info' },
  compose: { icon: PlugConnectedSettings20Regular, tone: 'warn' },
  none: { icon: PlugDisconnected20Regular, tone: '' },
};
const ACCOUNT_ICON: Record<Account, typeof Key16Regular> = {
  work: Person16Regular,
  own: Person16Regular,
  key: Key16Regular,
  app: Certificate16Regular,
  none: LockOpen16Regular,
};

/** Who writes down the single calls, which depends on where they go. */
const recordOf = ({ how, at }: ConnectorEntry): string =>
  how === 'none'
    ? ''
    : at === 'maker' || at === 'connector'
      ? 'Purview knows which tools Copilot used, but has no record of each call.'
      : 'Purview records each call.';

/** Connectors that match a search, or the ones that somebody probably meant. */
export const connectorsFor = (text: string): ConnectorEntry[] => {
  const found = findConnectors(CONNECTORS.entries, { text });
  return found.length ? found : guessConnectors(CONNECTORS.entries, text);
};

/** Every connector of Power Platform, with what Copilot can do with it and how people sign in. */
export function ConnectorList({
  text,
  chosen,
  onChoose,
  how,
  account,
  onFilter,
}: {
  text: string;
  chosen: string;
  onChoose: (id: string) => void;
  how: Use | 'all';
  account: Account | 'all';
  onFilter: (next: Record<string, string>) => void;
}) {
  const named = useMemo(() => connectorsFor(text), [text]);
  const withAccount = named.filter((e) => account === 'all' || e.accounts.includes(account));
  const shown = how === 'all' ? withAccount : withAccount.filter((e) => e.how === how);
  const uses = countUses(withAccount);
  // Many people know this one, and it has every kind of sign-in.
  const entry = shown.find((e) => e.id === chosen) ?? shown.find((e) => e.id === 'service-now') ?? shown[0];
  return (
    <div className="systems-body">
      <div className="row systems-filters">
        <Tabs
          pick
          label="What Copilot can do with it"
          value={how}
          onChange={(h) => onFilter({ how: h })}
          options={[
            { id: 'all' as const, label: 'All' },
            ...USES.map((u) => ({ id: u, label: USE_TEXT[u].label, count: uses[u] })),
          ]}
        />
        <select
          className="input area-pick"
          aria-label="How people sign in"
          value={account}
          onChange={(e) => onFilter({ account: e.target.value })}
        >
          <option value="all">Every kind of sign-in</option>
          {ACCOUNTS.map((a) => (
            <option key={a} value={a}>
              {ACCOUNT_TEXT[a].label}
            </option>
          ))}
        </select>
      </div>
      {entry ? (
        <div className="split">
          <Paged
            label="Connectors"
            items={shown}
            height={60}
            minWidth={250}
            maxColumns={5}
            gap={10}
            keyOf={(e) => e.id}
            show={chosen}
            render={(e) => (
              <button
                type="button"
                className="item system"
                aria-pressed={e.id === entry.id}
                onClick={() => onChoose(e.id)}
              >
                <UseIcon how={e.how} />
                <span className="grow">
                  <b className="clip" title={e.name}>
                    {e.name}
                  </b>
                  <Accounts accounts={e.accounts} />
                </span>
              </button>
            )}
          />
          <Details key={entry.id} entry={entry} />
        </div>
      ) : (
        <Empty
          icon={<PlugDisconnected20Regular />}
          title="Nothing matches"
          action={
            <Button kind="ghost" onClick={() => onFilter({ how: 'all', account: 'all' })}>
              Show every kind
            </Button>
          }
        >
          Try a shorter name. A connector that only your organization has isn't in this list.
        </Empty>
      )}
    </div>
  );
}

function UseIcon({ how, big = false }: { how: Use; big?: boolean }) {
  const { icon: Icon, tone } = USE[how];
  return (
    <span className={`use-icon ${tone} ${big ? 'big' : ''}`} title={USE_TEXT[how].label}>
      <Icon />
    </span>
  );
}

/** How people sign in, as short as a list needs it. */
const Accounts = ({ accounts }: { accounts: Account[] }) => {
  const [first] = accounts;
  if (!first) return null;
  const Icon = ACCOUNT_ICON[first];
  const person = first === 'work' || first === 'own';
  const more = accounts.length - 1;
  return (
    <Pill
      tone={person ? 'info' : first === 'none' ? '' : 'warn'}
      title={accounts.map((a) => ACCOUNT_TEXT[a].label).join('\n')}
    >
      <Icon /> {ACCOUNT_TEXT[first].label}
      {more ? `, or ${more} more` : ''}
    </Pill>
  );
};

function Details({ entry }: { entry: ConnectorEntry }) {
  const navigate = useNavigate();
  const [explaining, setExplaining] = useState(false);
  const { label, detail } = USE_TEXT[entry.how];
  const tone = USE[entry.how].tone;
  const connect = (use: 'server' | 'build') => void navigate(`/connect?connector=${entry.id}&use=${use}`);
  const record = recordOf(entry);
  return (
    <section className="card system-details" aria-label={entry.name}>
      <div className="row">
        <UseIcon how={entry.how} big />
        <span className="grow">
          <h2 className="clip" title={entry.name}>
            {entry.name}
          </h2>
          <span className="small muted clip" style={{ display: 'block' }}>
            {entry.by ? `Connector by ${entry.by}` : 'Connector by its maker'}
          </span>
        </span>
      </div>
      <div className={`need-box ${tone}`}>
        <Info16Regular style={{ width: 20, height: 20 }} />
        <p>
          <b>{label}.</b> {detail}
        </p>
      </div>
      <div>
        <h3 className="accounts-head">
          <span>How people sign in</span> <span>The system sees</span>
        </h3>
        <ul className="accounts">
          {entry.accounts.map((a) => {
            const Icon = ACCOUNT_ICON[a];
            return (
              <li key={a} title={`${ACCOUNT_TEXT[a].does} ${ACCOUNT_TEXT[a].sees}`}>
                <Icon />
                <b>{ACCOUNT_TEXT[a].label}</b>
                <span className="muted clip">{ACCOUNT_TEXT[a].whom}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <dl className="system-facts">
        {entry.tools ? <Fact label="Its tools">{count(entry.tools, 'tool')}, ready to use.</Fact> : null}
        {record ? <Fact label="On record">{record}</Fact> : null}
        {entry.gateway ? (
          <Fact label="Network">
            {entry.gateway === 'needed'
              ? 'Needs a data gateway in your network. Not tried with Copilot yet.'
              : 'Can use a data gateway in your network. Not tried with Copilot yet.'}
          </Fact>
        ) : null}
        {entry.premium ? (
          <Fact label="License" rare>
            Premium in Power Platform. For Copilot, Microsoft doesn't say.
          </Fact>
        ) : null}
      </dl>
      <div className="row wrap system-actions">
        {entry.how === 'plugin' ? (
          <a className="btn" href={SOURCES.pluginCatalog.url} target="_blank" rel="noreferrer">
            Find its plugin <Open16Regular />
          </a>
        ) : null}
        {entry.server ? (
          <Button
            kind={entry.how === 'plugin' ? 'ghost' : ''}
            icon={<ArrowRight20Regular />}
            onClick={() => connect('server')}
          >
            {entry.how === 'plugin' ? 'Connect it here' : 'Connect it'}
          </Button>
        ) : null}
        {entry.how === 'compose' ? (
          <Button icon={<PlugConnectedSettings20Regular />} onClick={() => connect('build')}>
            Build a server with it
          </Button>
        ) : null}
        <span className="row end">
          {entry.how !== 'compose' && canBuildWith(entry) ? (
            <button
              type="button"
              className="textual small"
              title="Choose a few of its actions, and Agent 365 makes a server with nothing else in it"
              onClick={() => connect('build')}
            >
              Build your own
            </button>
          ) : null}
          <button type="button" className="textual small" onClick={() => setExplaining(true)}>
            Good to know
          </button>
          <a className="small out" href={connectorDocs(entry)} target="_blank" rel="noreferrer">
            {entry.unlisted ? 'Catalog' : 'Documentation'} <Open16Regular />
          </a>
        </span>
      </div>
      {explaining ? <AllConnectors onClose={() => setExplaining(false)} /> : null}
    </section>
  );
}

/** A rare one makes room where the window is short. */
export const Fact = ({ label, rare = false, children }: { label: string; rare?: boolean; children: ReactNode }) => (
  <div className={rare ? 'rare' : ''}>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/** The answer in one sentence, for the line below the title. */
export function ConnectorAnswer() {
  const [open, setOpen] = useState(false);
  const { plugin, server, compose, none } = countUses(CONNECTORS.entries);
  const all = plugin + server + compose + none;
  return (
    <>
      <b>Can Copilot use every connector of Power Platform? No, but {(all - none).toLocaleString()} of </b>
      <b>{all.toLocaleString()}.</b> And they don't all sign in the same way.{' '}
      <button type="button" className="textual" onClick={() => setOpen(true)}>
        The whole answer
      </button>
      {open ? <AllConnectors onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** What somebody has to know before they promise a connector to anybody. */
function AllConnectors({ onClose }: { onClose: () => void }) {
  const uses = countUses(CONNECTORS.entries);
  const usable = CONNECTORS.entries.filter((e) => e.how !== 'none');
  const persons = usable.filter((e) => e.accounts.includes('work') || e.accounts.includes('own')).length;
  const keys = usable.filter((e) => e.accounts.every((a) => a === 'key' || a === 'app')).length;
  const part = (n: number) => `${Math.round((n / usable.length) * 100)}%`;
  return (
    <Dialog wide title="Can Copilot use every connector of Power Platform?" onClose={onClose}>
      <p>
        Not all of them, and not all in the same way. Microsoft lists {CONNECTORS.entries.length.toLocaleString()} in
        public. Checked in a real tenant on {day(CONNECTORS.tested)}.
      </p>
      <ul className="use-list">
        {USES.map((u) => (
          <li key={u}>
            <UseIcon how={u} />
            <b className="use-count">{uses[u].toLocaleString()}</b>
            <span>
              <b>{USE_TEXT[u].label}</b>
              <small className="muted">{USE_TEXT[u].detail}</small>
            </span>
          </li>
        ))}
      </ul>
      <h3 className="row">
        <PersonAccounts20Regular /> Signing in differs, and that decides who the system sees
      </h3>
      <ul className="plain-list">
        <li>
          For {part(persons)} of the usable ones, people can use an account of their own. Then the system sees the
          person, with their own permissions.
        </li>
        <li>
          For {part(keys)}, people can only enter a key or an app. Then the system sees whoever that belongs to. If many
          people share one key, nobody can tell them apart.
        </li>
        <li>Every person connects once. An administrator can't do that for them.</li>
      </ul>
      <h3 className="row">
        <Info16Regular style={{ width: 20, height: 20 }} /> Before you rely on one
      </h3>
      <ul className="plain-list">
        <li>
          Data policies of Power Platform apply to a server that you build, but{' '}
          <a href={SOURCES.coworkConnectors.url} target="_blank" rel="noreferrer">
            not to Cowork
          </a>
          . There, administrators allow or block connectors in the Microsoft 365 admin center, under Agents, Tools.
        </li>
        <li>Most are Premium in Power Platform. Microsoft doesn't say whether Copilot needs that license as well.</li>
      </ul>
    </Dialog>
  );
}
