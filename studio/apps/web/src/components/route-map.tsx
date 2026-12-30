import {
  CloudCube24Regular,
  Dismiss16Filled,
  DocumentSearch24Regular,
  Flash24Regular,
  Globe20Regular,
  GlobeProhibited20Regular,
  LockClosed20Filled,
  Open16Regular,
  PlugConnected24Regular,
  Router24Regular,
  Server24Regular,
  ShieldCheckmark24Regular,
  Sparkle24Regular,
} from '@fluentui/react-icons';
import {
  ACCOUNT_TEXT,
  ANY_PART,
  type Connection,
  gatewayName,
  identityOf,
  isBuilt,
  isInAgent365,
  isInside,
  isOwnGateway,
  isPublished,
  isSimple,
  methodOf,
  nameParts,
  NOT_CERTAIN,
  onlyCowork,
  type PointId,
  pointsOf,
  type RouteFacts,
} from '@studio/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { region } from '../lib/format.ts';
import { PieceIcon } from './area.tsx';
import { Pill, Tile } from './ui.tsx';

/**
 * Seen: there is something to look at. Never: the call was stopped before it got here. Blind: nobody records it.
 * Missing: the log should have it and doesn't.
 */
export type PointState = 'idle' | 'waiting' | 'seen' | 'never' | 'blind' | 'missing';

/** Who keeps the address of a system to itself, so that the Studio can't look it up. Empty when nobody does. */
const keeperOf = (c: Connection) =>
  isInAgent365(c) ? 'Agent 365' : isOwnGateway(c.path) && !isPublished(c) ? 'your gateway' : '';

interface MapProps {
  connection: Connection;
  facts: RouteFacts | null;
  /** Who made the call. No app name means that it's a program that the Studio doesn't know. */
  caller: { app: string; person: string };
  /** Address that the system saw the call come from. Empty until it is known. */
  entry: string;
  states: Partial<Record<PointId, PointState>>;
  /** How long each stop took, in milliseconds. */
  times: Partial<Record<PointId, number>>;
  /** What happens at each stop. */
  titles: Partial<Record<PointId, string>>;
  /** Empty while the whole route is told. */
  picked: PointId | '';
  onPick: (point: PointId) => void;
  /** True while a call is on its way. */
  moving: boolean;
  /** Where the call was stopped, if it was. */
  halted: 'gateway' | 'checks' | '';
}

/** The route of one call as a map: who owns each part, where the private network begins, and where to look inside. */
export function RouteMap(props: MapProps) {
  const { connection: c, facts, caller, entry, states, times, titles, picked, onPick, moving, halted } = props;
  const points = pointsOf(c);
  const closed = isInside(c);
  const known = isInAgent365(c);
  /** The systems behind a server that Agent 365 built. The server itself runs at Microsoft. */
  const parts = isBuilt(c) && !closed ? c.system.builtFrom : [];
  const azure = isPublished(c);
  /** WIQD made it, and Microsoft shows nothing of what happens there. */
  const made = c.path === 'managed' && !known;
  /** Somebody stands in between, who passes the call on. */
  const through = isOwnGateway(c.path) || known;
  const keeper = keeperOf(c);
  const { app, person } = caller;
  const studio = app === 'this Studio';
  const copilot = app === 'Copilot';
  const only = onlyCowork(c);
  const { who } = identityOf(c);
  const { purview } = c.protection;

  const wire = (id: PointId, way: 'right' | 'left' | 'down' | 'right short', text = '') => {
    const n = points.indexOf(id) + 1;
    // Nobody keeps a record there, so the line has no stop. A check that is switched off has no line either.
    if (!n) {
      return azure ? null : (
        <div className={`wire ${way} bare`}>{text ? <span className="wire-text">{text}</span> : null}</div>
      );
    }
    const title = titles[id] ?? '';
    const time = times[id] === undefined ? null : <small>{times[id].toLocaleString()} ms</small>;
    return (
      <div className={`wire ${way} ${states[id] ?? 'idle'}`}>
        <button
          type="button"
          className="inspect"
          aria-pressed={picked === id}
          aria-label={`Stop ${n}: ${title}`}
          title={title}
          onClick={() => onPick(id)}
        >
          {n}
        </button>
        {text || time ? (
          <span className="wire-text">
            {text} {time}
          </span>
        ) : null}
      </div>
    );
  };

  const systemPlace = (
    <Place
      tone="private"
      icon={<Server24Regular />}
      name={nameParts(c.displayName).system}
      host={keeper ? '' : facts?.system.host}
      address={keeper ? '' : facts?.system.addresses[0]}
      note={keeper ? `Only ${keeper} has its address` : ''}
    >
      {states.system === 'never'
        ? 'Never saw this call'
        : who === 'person'
          ? `Sees ${person || 'the person who asks'}`
          : who === 'shared'
            ? 'Sees one shared account'
            : "Isn't told who asks"}
    </Place>
  );

  if (c.path === 'extended' && !known) {
    return (
      <JoinedMap
        c={c}
        facts={facts}
        app={copilot || !app ? 'Copilot Cowork' : app}
        does={person ? `Calls as ${person}` : 'Calls as the person who asks'}
        entry={entry}
        moving={moving}
        wire={wire}
        system={systemPlace}
      />
    );
  }

  return (
    <div
      className={`route-map ${made ? 'managed-route' : through ? '' : 'straight'} ${closed ? 'closed' : ''} ${moving ? 'moving' : ''}`}
    >
      <Zone
        area="caller"
        tone={copilot ? 'm365' : 'azure'}
        label={copilot ? 'Microsoft 365' : studio ? 'Your Azure' : 'Another program'}
      >
        <Place
          tone={copilot ? 'direct' : 'gateway'}
          icon={copilot ? <Sparkle24Regular /> : <Flash24Regular />}
          name={studio ? 'This Studio' : copilot && only ? 'Copilot Cowork' : app || 'Unknown'}
          note={!copilot ? '' : only ? NOT_CERTAIN : ANY_PART}
        >
          {!through && who === 'nobody'
            ? 'Calls without a sign-in'
            : person
              ? `Calls as ${person}`
              : 'Calls as the person who asks'}
        </Place>
      </Zone>
      <div className="hop" style={{ gridArea: 'in' }}>
        {wire('in', 'right')}
        {wire('out', 'left')}
      </div>
      {through ? (
        <>
          <Zone
            area="gateway"
            tone={known ? 'm365' : azure ? 'azure' : 'own'}
            label={known ? 'Microsoft 365' : azure ? 'Your Azure' : 'Run by you'}
            halted={halted === 'gateway'}
          >
            <Place
              tone={c.path}
              icon={<Router24Regular />}
              name={known ? "Microsoft's gateway" : gatewayName(c.gateway)}
              // The address of the connection is the one of the gateway, where the Studio doesn't publish it.
              host={(azure || known ? facts?.gateway : facts?.system)?.host}
              address={(azure || known ? facts?.gateway : facts?.system)?.addresses[0]}
              open
            >
              {known
                ? parts.length
                  ? `Runs ${nameParts(c.displayName).system}, and checks who asks`
                  : 'Checks who asks, and what is blocked'
                : azure
                  ? c.gateway && isSimple(c.gateway)
                    ? 'Checks the sign-in, the person and the tool'
                    : 'Checks the sign-in, the tool and the limit'
                  : 'Decides by its own rules'}
            </Place>
          </Zone>
          {known ? (
            <>
              <div className="hop" style={{ gridArea: 'ask' }}>
                <div className="wire right" />
                <div className="wire left" />
              </div>
              <Zone area="checks" tone="m365" label="Microsoft 365">
                {methodOf(c) === 'ready' ? (
                  <Place tone="direct" icon={<ShieldCheckmark24Regular />} name="Purview">
                    Keeps a record of each call
                  </Place>
                ) : (
                  <Place tone="direct" icon={<ShieldCheckmark24Regular />} name="Defender">
                    Reads what is sent and what returns
                  </Place>
                )}
              </Zone>
            </>
          ) : points.includes('before') || points.includes('after') ? (
            <>
              <div className="hop" style={{ gridArea: 'ask' }}>
                {wire('before', 'right')}
                {wire('after', 'left')}
              </div>
              <Zone area="checks" tone="m365" label="Microsoft 365" halted={halted === 'checks'}>
                <Place
                  tone="direct"
                  icon={<ShieldCheckmark24Regular />}
                  name="Purview and Defender"
                  host={facts?.checks?.host}
                  address={facts?.checks?.addresses[0]}
                >
                  {
                    {
                      both: 'Read what is sent and what returns',
                      arguments: 'Read what is sent',
                      results: 'Read what returns',
                      off: '',
                    }[purview]
                  }
                </Place>
              </Zone>
            </>
          ) : (
            <Ghost area="checks" icon={<ShieldCheckmark24Regular />} title="No check of each call">
              {!azure
                ? "What this gateway reads or records stays there. The Studio can't see it."
                : c.gateway?.kind === 'api-management'
                  ? 'API Management has no such check. An Azure AI Gateway has.'
                  : 'It is switched off for this connection.'}
            </Ghost>
          )}
          <div className="hop down" style={{ gridArea: 'down' }}>
            {wire(
              'system',
              'down',
              !closed
                ? parts.length
                  ? 'Through its connectors'
                  : 'Over the internet'
                : azure
                  ? 'The only way in'
                  : known
                    ? 'Subnet delegation'
                    : 'Into your network',
            )}
          </div>
          <Everyone c={c} known={facts ? facts.onInternet : undefined} />
        </>
      ) : made ? (
        <>
          <Zone area="gateway" tone="m365" label="Microsoft 365">
            <Place tone="managed" icon={<Router24Regular />} name="Connector service">
              Microsoft runs it. WIQD made this connection
            </Place>
          </Zone>
          <div className="hop" style={{ gridArea: 'ask' }}>
            <div className="wire right" />
            <div className="wire left" />
          </div>
          <Ghost area="web" icon={<DocumentSearch24Regular />} title="No stops to inspect on this route">
            {facts?.extension
              ? `Microsoft runs it in Cowork's environment, which is joined to your network. So calls leave through your subnet ${facts.extension.subnets[0]?.name ?? ''}. `
              : 'Microsoft runs it, and single calls leave no record that you could read. '}
            <Link to="/paths?on=managed&managed=connected">What this way lets you do</Link>
          </Ghost>
        </>
      ) : (
        <Ghost area="web" icon={<Router24Regular />} title="No gateway on this path">
          Nothing of yours can read a call or stop it. Purview records which tools Copilot used. Only the supplier sees
          the calls themselves. <Link to="/paths?on=direct">What this path lets you do</Link>
        </Ghost>
      )}

      <section className={`zone network ${closed ? 'locked' : 'open'}`} style={{ gridArea: 'net' }}>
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
            <div className="subnet">{systemPlace}</div>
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
            <div className={`wire right short ${states.system ?? 'idle'}`} />
            <div className="subnet">
              <Range subnet={facts?.system.subnet} />
              {systemPlace}
            </div>
          </div>
        ) : parts.length ? (
          <ul className="built-from">
            {parts.map((p) => (
              <li key={p.id}>
                <PieceIcon kind={p.kind} />
                <span>
                  <b className="clip">{p.name}</b>
                  <small className="muted clip">{p.accounts.map((a) => ACCOUNT_TEXT[a].label).join(' or ')}</small>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          systemPlace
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
  app,
  does,
  entry,
  moving,
  wire,
  system,
}: {
  c: Connection;
  facts: RouteFacts | null;
  app: string;
  does: string;
  entry: string;
  moving: boolean;
  wire: (id: PointId, way: 'down' | 'right short', text?: string) => ReactNode;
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
        <Place tone="direct" icon={<Sparkle24Regular />} name={app}>
          {does}
        </Place>
      </section>
      <div className="hop" style={{ gridArea: 'in' }}>
        <div className="wire right bare">
          <span className="wire-text">Asks</span>
        </div>
        <div className="wire left bare">
          <span className="wire-text">Answers</span>
        </div>
      </div>
      <section className="zone clear inside" style={{ gridArea: 'gateway' }}>
        <header className="zone-label safe">
          <LockClosed20Filled />
          <b>Inside your network</b>
        </header>
        <Place tone="direct" icon={<CloudCube24Regular />} name="Cowork's environment">
          Managed by Microsoft. It makes the call.
        </Place>
      </section>
      <aside className="joined-why">
        <h3>Your network reaches in here</h3>
        <p className="small does">
          You lent Microsoft a small part of your network, a delegated subnet. Cowork's environment gets an address
          there, so its calls start inside your fence. No gateway is needed.
        </p>
        {extension ? (
          <p className="small clip" title={extension.policy}>
            Joined by <span className="mono">{extension.policy}</span>
          </p>
        ) : null}
      </aside>
      <div className="hop down" style={{ gridArea: 'down' }}>
        {wire('entry', 'down', 'Subnet delegation')}
      </div>
      <Everyone c={c} known={facts ? facts.onInternet : undefined} />
      <section className="zone network locked" style={{ gridArea: 'net' }}>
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
          {wire('system', 'right short')}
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
  halted = false,
  children,
}: {
  area: string;
  tone: 'm365' | 'azure' | 'own';
  label: string;
  halted?: boolean;
  children: ReactNode;
}) => (
  <section className={`zone ${tone} ${halted ? 'halted' : ''}`} style={{ gridArea: area }}>
    <header className="zone-label">
      <span className="grow">{label}</span>
      {halted ? <Pill tone="stop">Stopped here</Pill> : null}
    </header>
    {children}
  </section>
);

/** Someone or something on the route: what it is called, where it is, and what it does with the call. */
const Place = ({
  tone,
  icon,
  name,
  host = '',
  address = '',
  open = false,
  note = '',
  children,
}: {
  tone: string;
  icon: ReactNode;
  name: string;
  /** What the name covers. */
  note?: string;
  host?: string | undefined;
  address?: string | undefined;
  /** Its address is on the internet, which needs saying next to a private network. */
  open?: boolean;
  children: ReactNode;
}) => (
  <div className="place">
    <div className="row">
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
    {note ? <p className="covers small clip-2">{note}</p> : null}
    <p className="does small muted clip-2">{children}</p>
  </div>
);

const Range = ({ subnet }: { subnet: { name: string; range: string } | null | undefined }) =>
  subnet ? (
    <p className="range mono clip">
      {subnet.name} {subnet.range}
    </p>
  ) : null;

/** A part that other paths have and this one doesn't. */
const Ghost = ({
  area,
  icon,
  title,
  children,
}: {
  area: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) => (
  <section className="zone ghost" style={{ gridArea: area }}>
    <div className="row">
      <Tile size="s">{icon}</Tile>
      <h3>{title}</h3>
    </div>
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
