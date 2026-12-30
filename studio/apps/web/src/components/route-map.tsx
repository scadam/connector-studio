import {
  CloudCube24Regular,
  Dismiss16Filled,
  Globe20Regular,
  GlobeProhibited20Regular,
  LockClosed20Filled,
  Open16Regular,
  Person24Regular,
  PlugConnected24Regular,
  Router24Regular,
  Server24Regular,
  ShieldCheckmark24Regular,
  Sparkle24Regular,
} from '@fluentui/react-icons';
import {
  ACCOUNT_TEXT,
  type Connection,
  gatewayName,
  identityOf,
  isBuilt,
  isInAgent365,
  isInside,
  isOwnGateway,
  isPublished,
  methodOf,
  nameParts,
  onlyCowork,
  reportsItself,
  type RouteFacts,
  type StopId,
  stopsOf,
  tellStop,
} from '@studio/core';
import type { ReactNode } from 'react';
import { region } from '../lib/format.ts';
import { PieceIcon } from './area.tsx';
import { Tile } from './ui.tsx';

/** How it went at a stop: fine, stopped, waiting for somebody, or never reached. Empty before anybody asked. */
export type Mark = '' | 'ok' | 'stop' | 'wait' | 'off';
/** What a stop says about the last question. */
export interface Said {
  text: string;
  tone: Mark;
}

/** Who keeps the address of a system to itself, so that the Studio can't look it up. Empty when nobody does. */
const keeperOf = (c: Connection) =>
  isInAgent365(c) ? 'Agent 365' : isOwnGateway(c.path) && !isPublished(c) ? 'your gateway' : '';

interface MapProps {
  connection: Connection;
  facts: RouteFacts | null;
  /** The name of the person who asks. */
  person: string;
  /** Address that the system saw the call come from. Empty until it is known. */
  entry: string;
  said: Partial<Record<StopId, Said>>;
  /** Empty while nobody looks at a single stop. */
  picked: StopId | '';
  onPick: (stop: StopId) => void;
  /** True while a question is on its way. */
  moving: boolean;
}

/**
 * The way of a question as a map: who owns each part, where the private network begins, and a number wherever somebody
 * can look inside.
 */
export function RouteMap(props: MapProps) {
  const { connection: c, facts, person, entry, said, picked, onPick, moving } = props;
  const stops = stopsOf(c);
  const closed = isInside(c);
  const known = isInAgent365(c);
  /** The systems behind a server that Agent 365 built. The server itself runs at Microsoft. */
  const parts = isBuilt(c) && !closed ? c.system.builtFrom : [];
  const azure = isPublished(c);
  /** WIQD made it, and Microsoft shows nothing of what happens there. */
  const made = c.path === 'managed' && !known;
  const keeper = keeperOf(c);
  const { who } = identityOf(c);
  const { purview } = c.protection;
  /** What the last question never reached is grey. */
  const past = (id: StopId) => (said[id]?.tone === 'off' ? 'unreached' : '');
  const checked = azure && c.gateway?.kind === 'ai-gateway' && purview !== 'off';

  const stop = (id: StopId) => (
    <button
      type="button"
      className={`inspect ${said[id]?.tone ?? ''}`}
      aria-pressed={picked === id}
      aria-label={`Stop ${stops.indexOf(id) + 1}: ${tellStop(id, c).title}`}
      onClick={() => onPick(id)}
    >
      {stops.indexOf(id) + 1}
    </button>
  );
  /** A line that a call or its answer travels along. */
  const wire = (id: 'call' | 'answer', text: string) => (
    <div className={`wire ${id === 'call' ? 'right' : 'left'} ${said[id]?.tone ?? ''}`}>
      {stop(id)}
      <span className="wire-text clip">{said[id]?.text ?? text}</span>
    </div>
  );
  /** To whoever checks the call, and back. */
  const aside = (
    <div className={`hop ${past('gateway')}`} style={{ gridArea: 'ask' }}>
      <div className="wire right" />
      <div className="wire left" />
    </div>
  );
  const across = (
    <div className="hop" style={{ gridArea: 'in' }}>
      {wire('call', 'Asks')}
      {wire('answer', 'Answers')}
    </div>
  );

  const start = (
    <>
      <Place stop={stop('question')} tone="plain" icon={<Person24Regular />} name={person}>
        {said.question?.text ?? 'Asks a question'}
      </Place>
      <div className="wire down step" />
      <Place
        stop={stop('copilot')}
        tone="direct"
        icon={<Sparkle24Regular />}
        name={onlyCowork(c) ? 'Copilot Cowork' : 'Copilot'}
      >
        {said.copilot?.text ?? 'Chooses the tool'}
      </Place>
    </>
  );
  const seen = said.system;
  const system = (
    <Place
      stop={stop('system')}
      tone="private"
      icon={<Server24Regular />}
      name={nameParts(c.displayName).system}
      host={keeper ? '' : facts?.system.host}
      address={keeper ? '' : facts?.system.addresses[0]}
    >
      {seen?.text ??
        (keeper
          ? `Only ${keeper} has its address`
          : { person: `Sees ${person}`, shared: 'Sees one account for all', nobody: "Isn't told who asks" }[who])}
    </Place>
  );

  if (c.path === 'extended' && !known) {
    return (
      <JoinedMap
        c={c}
        facts={facts}
        entry={entry}
        moving={moving}
        start={start}
        across={across}
        stop={stop('gateway')}
        says={said.gateway?.text}
        past={past}
        system={system}
      />
    );
  }

  const between = c.path !== 'direct';
  return (
    <div
      className={`route-map ${made ? 'managed-route' : between ? '' : 'straight'} ${closed ? 'closed' : ''} ${moving ? 'moving' : ''}`}
    >
      <Zone area="caller" tone="m365" label="Microsoft 365">
        {start}
      </Zone>
      {across}
      {made ? (
        <>
          <Zone area="gateway" tone="m365" label="Microsoft 365" past={past('gateway')}>
            <Place stop={stop('gateway')} tone="managed" icon={<Router24Regular />} name="Connector service">
              {said.gateway?.text ?? 'Microsoft runs it. WIQD made this connection'}
            </Place>
          </Zone>
          {aside}
          <Aside title="No gateway of yours on this route">
            Microsoft passes the call on, and nobody records it on the way.{' '}
            {reportsItself(c)
              ? 'So this system tells Purview about each call by itself.'
              : 'A system of your own can tell Purview about each call by itself.'}
          </Aside>
        </>
      ) : between ? (
        <>
          <Zone
            area="gateway"
            tone={known ? 'm365' : azure ? 'azure' : 'own'}
            label={known ? 'Microsoft 365' : azure ? 'Your Azure' : 'Run by you'}
            past={past('gateway')}
          >
            <Place
              stop={stop('gateway')}
              tone={c.path}
              icon={<Router24Regular />}
              name={known ? "Microsoft's gateway" : gatewayName(c.gateway)}
              // The address of the connection is the one of the gateway, where the Studio doesn't publish it.
              host={(azure || known ? facts?.gateway : facts?.system)?.host}
              address={(azure || known ? facts?.gateway : facts?.system)?.addresses[0]}
              open
            >
              {said.gateway?.text ??
                (known ? 'Checks who asks' : azure ? 'Checks who asks, and which tool' : 'Decides by its own rules')}
            </Place>
          </Zone>
          {known || checked ? (
            <>
              {aside}
              <Zone area="checks" tone="m365" label="Microsoft 365" past={past('gateway')}>
                {known && methodOf(c) === 'ready' ? (
                  <Place tone="direct" icon={<ShieldCheckmark24Regular />} name="Purview">
                    Keeps a record of each call
                  </Place>
                ) : known ? (
                  <Place tone="direct" icon={<ShieldCheckmark24Regular />} name="Defender and Purview">
                    One reads each call, the other records it
                  </Place>
                ) : (
                  <Place tone="direct" icon={<ShieldCheckmark24Regular />} name="Purview and Defender">
                    {
                      {
                        both: 'Read what is sent and what returns',
                        arguments: 'Read what is sent',
                        results: 'Read what returns',
                        off: '',
                      }[purview]
                    }
                  </Place>
                )}
              </Zone>
            </>
          ) : (
            <section className="zone ghost" style={{ gridArea: 'checks' }}>
              <div className="row">
                <Tile size="s">
                  <ShieldCheckmark24Regular />
                </Tile>
                <h3>Microsoft doesn't read the call</h3>
              </div>
              <p className="small muted">
                {!azure
                  ? 'What this gateway reads or records stays there.'
                  : c.gateway?.kind === 'api-management'
                    ? 'API Management has no such check. An Azure AI Gateway has.'
                    : 'The check is switched off for this connection.'}
              </p>
            </section>
          )}
          <div className={`hop down ${past('system')}`} style={{ gridArea: 'down' }}>
            <div className="wire down">
              <span className="wire-text">
                {!closed
                  ? parts.length
                    ? 'Through its connectors'
                    : 'Over the internet'
                  : azure
                    ? 'The only way in'
                    : known
                      ? 'Subnet delegation'
                      : 'Into your network'}
              </span>
            </div>
          </div>
          <Everyone c={c} known={facts ? facts.onInternet : undefined} />
        </>
      ) : (
        <Aside title="Nothing stands in between">
          Nothing of yours can read a call or stop it on the way. You decide who gets the plugin, and the system decides
          who may sign in.
        </Aside>
      )}

      <section className={`zone network ${closed ? 'locked' : 'open'} ${past('system')}`} style={{ gridArea: 'net' }}>
        <header className="zone-label">
          {closed ? <LockClosed20Filled /> : <Globe20Regular />}
          <b>{closed ? 'Your private network' : parts.length ? 'What it was built from' : 'Open to the internet'}</b>
          {closed && facts?.network ? (
            <span className="mono clip">
              {facts.network.name} {facts.network.range}
            </span>
          ) : null}
        </header>
        {known && closed ? (
          <div className="subnets">
            <div className="subnet">
              <Range subnet={lentIn(facts)} />
              <Place tone="extended" icon={<PlugConnected24Regular />} name="Delegated subnet">
                You lend it to Microsoft
              </Place>
            </div>
            <div className="wire right short" />
            <div className="subnet">{system}</div>
          </div>
        ) : azure ? (
          <div className="subnets">
            <div className="subnet">
              <Range subnet={closed ? facts?.network?.entry : null} />
              <Place tone={c.path} icon={<Router24Regular />} name="Your gateway" address={entry}>
                {entry
                  ? 'Comes from this address'
                  : closed
                    ? 'Comes from an address in this range'
                    : 'Comes from its public address'}
              </Place>
            </div>
            <div className="wire right short" />
            <div className="subnet">
              <Range subnet={facts?.system.subnet} />
              {system}
            </div>
          </div>
        ) : parts.length ? (
          <>
            {system}
            <ul className="built-from">
              {parts.slice(0, 4).map((p) => (
                <li key={p.id}>
                  <PieceIcon kind={p.kind} />
                  <span>
                    <b className="clip">{p.name}</b>
                    <small className="muted clip">{p.accounts.map((a) => ACCOUNT_TEXT[a].label).join(' or ')}</small>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            {system}
            {entry ? (
              <p className="small muted arrived">
                It saw the call come from <b className="mono">{entry}</b>
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

/** The delegated subnet that calls come from: the one in the region of Microsoft's environment. */
const lentIn = (facts: RouteFacts | null) => {
  const { extension } = facts ?? {};
  return extension?.subnets.find((s) => s.region === extension.region) ?? extension?.subnets[0];
};

/**
 * A private path that WIQD made. Microsoft's zone is above and the customer's fence below, and the fence rises into
 * Microsoft's zone around Cowork's own environment. That is what delegating a subnet does, so that is what it shows.
 */
function JoinedMap({
  c,
  facts,
  entry,
  moving,
  start,
  across,
  stop,
  says,
  past,
  system,
}: {
  c: Connection;
  facts: RouteFacts | null;
  entry: string;
  moving: boolean;
  start: ReactNode;
  across: ReactNode;
  /** The number of the stop in Cowork's environment, and what it says about the last question. */
  stop: ReactNode;
  says: string | undefined;
  past: (id: StopId) => string;
  system: ReactNode;
}) {
  const { extension } = facts ?? {};
  const own = lentIn(facts);
  const standby = extension?.subnets.find((s) => s !== own);
  return (
    <div className={`route-map closed joined ${moving ? 'moving' : ''}`}>
      <div className="backdrop">
        <p className="zone-label">Microsoft 365</p>
      </div>
      <div className="tower" />
      <section className="zone clear" style={{ gridArea: 'caller' }}>
        {start}
      </section>
      {across}
      <section className={`zone clear inside ${past('gateway')}`} style={{ gridArea: 'gateway' }}>
        <header className="zone-label safe">
          <LockClosed20Filled />
          <b>Inside your network</b>
        </header>
        <Place stop={stop} tone="direct" icon={<CloudCube24Regular />} name="Cowork's environment">
          {says ?? 'Managed by Microsoft. It makes the call'}
        </Place>
      </section>
      <aside className="joined-why">
        <h3>Your network reaches in here</h3>
        <p className="small does">
          You lent Microsoft a small part of your network, a delegated subnet. Cowork's environment gets an address
          there, so its calls start inside your fence.
        </p>
        {extension ? (
          <p className="small clip" title={extension.policy}>
            Joined by <span className="mono">{extension.policy}</span>
          </p>
        ) : null}
      </aside>
      <div className={`hop down ${past('system')}`} style={{ gridArea: 'down' }}>
        <div className="wire down">
          <span className="wire-text">Subnet delegation</span>
        </div>
      </div>
      <Everyone c={c} known={facts ? facts.onInternet : undefined} />
      <section className={`zone network locked ${past('system')}`} style={{ gridArea: 'net' }}>
        <header className="zone-label">
          <LockClosed20Filled />
          <b>Your private network</b>
          {own ? <span className="mono clip">{own.network}</span> : null}
        </header>
        <div className="subnets">
          <div className="subnet">
            <Range subnet={own} />
            <Place tone="extended" icon={<PlugConnected24Regular />} name="Delegated subnet" address={entry}>
              {own ? `${region(own.region)}. ` : ''}
              {standby ? `Standby: ${standby.range} in ${region(standby.region)}` : null}
            </Place>
          </div>
          <div className="wire right short" />
          <div className="subnet">
            <Range subnet={facts?.system.subnet} />
            {system}
          </div>
        </div>
      </section>
    </div>
  );
}

const Zone = ({
  area,
  tone,
  label,
  past = '',
  children,
}: {
  area: string;
  tone: 'm365' | 'azure' | 'own';
  label: string;
  past?: string;
  children: ReactNode;
}) => (
  <section className={`zone ${tone} ${past}`} style={{ gridArea: area }}>
    <header className="zone-label">{label}</header>
    {children}
  </section>
);

/** Someone or something on the route: what it is called, where it is, and what it does with the call. */
const Place = ({
  stop,
  tone,
  icon,
  name,
  host = '',
  address = '',
  open = false,
  children,
}: {
  /** Its number, if somebody can look inside. Pressing anywhere on the place presses it. */
  stop?: ReactNode;
  tone: string;
  icon: ReactNode;
  name: string;
  host?: string | undefined;
  address?: string | undefined;
  /** Its address is on the internet, which needs saying next to a private network. */
  open?: boolean;
  children: ReactNode;
}) => (
  <div className={`place ${stop ? 'numbered' : ''}`}>
    <div className="row">
      {stop}
      <Tile tone={tone} size="s">
        {icon}
      </Tile>
      <h3 className="clip-2">{name}</h3>
    </div>
    {host ? (
      <p className="mono host clip-2" title={host}>
        {host}
      </p>
    ) : null}
    {address ? (
      <p>
        <b className="mono">{address}</b> {open ? <small className="muted">public</small> : null}
      </p>
    ) : null}
    <p className="does small muted clip-2">{children}</p>
  </div>
);

const Range = ({ subnet }: { subnet: { name: string; range: string } | null | undefined }) =>
  subnet ? (
    <p className="range mono clip">
      {subnet.name} {subnet.range}
    </p>
  ) : null;

/** What sets this route apart, where other routes have a gateway. */
const Aside = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="zone ghost" style={{ gridArea: 'web' }}>
    <h3>{title}</h3>
    <p className="small muted">{children}</p>
  </section>
);

/** What the rest of the internet can do. For a private system its line ends at the wall. */
function Everyone({ c, known }: { c: Connection; known: boolean | null | undefined }) {
  const closed = isInside(c);
  const keeper = keeperOf(c);
  /** Its owner says so, or the Studio looked. */
  const blocked = closed && (known === false || (known !== undefined && Boolean(keeper)));
  const parts = isBuilt(c) ? c.system.builtFrom : [];
  return (
    <>
      <section className="zone web" style={{ gridArea: 'web' }}>
        <header className="zone-label">
          {blocked ? <GlobeProhibited20Regular /> : <Globe20Regular />}
          Everyone else
        </header>
        <div className="place">
          <h3>
            {!closed
              ? `Can reach ${parts.length ? 'them' : 'it'} too`
              : known === undefined
                ? 'Looking it up…'
                : keeper
                  ? "Can't get in"
                  : known === null
                    ? "Couldn't be checked"
                    : known
                      ? 'Can find its name'
                      : "Can't even find it"}
          </h3>
          <p className="small muted">
            {!closed
              ? parts.length
                ? 'Each has a sign-in of its own, or answers anyone.'
                : c.signIn.kind === 'none'
                  ? 'It answers anyone who asks.'
                  : 'Its sign-in is what protects it.'
              : keeper
                ? 'So you said when you connected it. The Studio has no address to check.'
                : blocked
                  ? 'The internet has no such name.'
                  : known
                    ? 'Its firewall is what protects it.'
                    : null}
          </p>
          {closed && !keeper ? (
            <a className="small" href={c.system.url} target="_blank" rel="noreferrer">
              Try it yourself <Open16Regular />
            </a>
          ) : null}
        </div>
      </section>
      <div className={`hop wall ${blocked ? 'blocked' : ''}`} style={{ gridArea: 'wall' }} aria-hidden="true">
        {blocked ? (
          <i>
            <Dismiss16Filled />
          </i>
        ) : null}
      </div>
    </>
  );
}
