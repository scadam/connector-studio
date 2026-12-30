import { CheckmarkCircle20Filled, Open16Regular, PlugDisconnected20Regular } from '@fluentui/react-icons';
import { gaveUp, knew, type Plugin } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { api } from '../lib/api.ts';
import type { Asking, KnownDoor } from '../lib/asking.ts';
import { useQuery } from '../lib/query.ts';
import type { Asked } from '../lib/runs.ts';
import { Button, Dialog, Name, Note, PathTile } from './ui.tsx';

/** Leads to Microsoft's own page, where a person connects their account to one system of one plugin. */
const ToDoor = ({ door, quiet, onOpen }: { door: KnownDoor; quiet: boolean; onOpen: () => void }) => (
  <a
    className={`btn compact ${quiet ? 'quiet' : ''}`}
    href={door.url}
    target="_blank"
    rel="noreferrer"
    onClick={onOpen}
  >
    {quiet ? 'Open again' : 'Connect'} <Open16Regular />
  </a>
);

/**
 * People connect their account once for each plugin. Copilot asks for it only now and then. Otherwise it leaves the plugin
 * out, which looks as if the plugin didn't work.
 */
export function ConnectDialog({
  asking: { plugin, doors, trust },
  onGo,
  onClose,
}: {
  asking: Asking;
  /** What comes next, once the person is done. */
  onGo?: () => void;
  onClose: () => void;
}) {
  const connections = useQuery('connections', api.connections).data ?? [];
  const [visited, setVisited] = useState<string[]>([]);
  const several = doors.length > 1;
  const many = doors.length > 4;
  const done = () => {
    trust(onGo ? doors : doors.filter((d) => visited.includes(d.key)));
    (onGo ?? onClose)();
  };
  return (
    <Dialog
      title="Connect your account first"
      wide={many}
      onClose={onClose}
      foot={
        <span className="end">
          <Button kind={visited.length ? '' : 'ghost'} onClick={done}>
            {onGo ? "I'm connected, ask now" : 'Done'}
          </Button>
        </span>
      }
    >
      <p>
        Copilot uses your own account for each system. You connect it once for <b>{plugin.name}</b>. Until then, Copilot
        leaves this plugin out: it takes another one, or answers by itself.
      </p>
      <ul className={`doors ${many ? 'many' : ''}`}>
        {doors.map((d) => {
          const path = connections.find((c) => c.id === d.connection)?.path;
          return (
            <li key={d.key}>
              {path ? <PathTile path={path} size="s" /> : null}
              <span className="grow">
                <b className="clip" title={d.name}>
                  <Name of={d.name} />
                </b>
                {d.open === true ? <small className="connected">Connected</small> : null}
              </span>
              <ToDoor
                door={d}
                quiet={d.open === true || visited.includes(d.key)}
                onOpen={() => setVisited([...visited, d.key])}
              />
            </li>
          );
        })}
      </ul>
      <p className="small muted">
        {several ? 'Each one opens' : 'It opens'} a page of Microsoft in a new tab. Press Connect there, and come back
        once it says Connected.
      </p>
    </Dialog>
  );
}

/** What a person still has to connect for a plugin. A system that waits for an administrator comes later. */
export const gapsOf = ({ waits, doors }: Asking): KnownDoor[] =>
  waits.length ? [] : doors.filter((d) => d.open !== true);

/** Leads through all that a person still has to connect. One button, always in the same place, opens the next page. */
export function ConnectTour({
  askings,
  onDone,
  onClose,
}: {
  askings: Asking[];
  /** What comes next, once everything is connected. */
  onDone: () => void;
  onClose: () => void;
}) {
  const connections = useQuery('connections', api.connections).data ?? [];
  // What was missing at the start. Otherwise the list would get shorter while the person goes through it.
  const [gaps] = useState(() => askings.flatMap((asking) => gapsOf(asking).map((door) => ({ asking, door }))));
  const [at, setAt] = useState(0);
  const [opened, setOpened] = useState(false);
  const { asking, door } = gaps[at]!;
  const next = gaps[at + 1];
  const path = connections.find((c) => c.id === door.connection)?.path;
  const works = () => asking.trust([door]);
  const move = (open: boolean) => {
    setAt(at + 1);
    setOpened(open);
  };
  const page = (url: string, text: string, onOpen?: () => void, kind = '') => (
    <a className={`btn ${kind}`} href={url} target="_blank" rel="noreferrer" onClick={onOpen}>
      {text} <Open16Regular />
    </a>
  );
  return (
    <Dialog
      title="Connect your account"
      onClose={onClose}
      foot={
        <>
          <Button kind="quiet" onClick={() => (next ? move(false) : onClose())}>
            {next ? 'Skip' : 'Not now'}
          </Button>
          <span className="row end">
            {opened ? page(door.url, 'Open again', undefined, 'quiet') : null}
            {!opened ? (
              page(door.url, 'Connect', () => setOpened(true))
            ) : next ? (
              page(next.door.url, "It's connected, next", () => (works(), move(true)))
            ) : (
              <Button onClick={() => (works(), onDone())}>It's connected, try them all</Button>
            )}
          </span>
        </>
      }
    >
      <p>Copilot wants your account once for every plugin, also where two of them use the same system.</p>
      <ul className="doors">
        <li>
          {path ? <PathTile path={path} size="s" /> : null}
          <span className="grow">
            <b className="clip" title={asking.plugin.name}>
              {asking.plugin.name}
            </b>
            <small className="clip muted">{door.name}</small>
          </span>
          <span className="small muted tour-count">
            {at + 1} of {gaps.length}
          </span>
        </li>
      </ul>
      <span className="tour-bar">
        <i style={{ width: `${((at + (opened ? 0.5 : 0)) / gaps.length) * 100}%` }} />
      </span>
      <p className="small muted">
        {opened
          ? "Press Connect on Microsoft's page. Once it says Connected, come back here."
          : "It opens Microsoft's page in a new tab. That takes a few seconds for each one."}
      </p>
    </Dialog>
  );
}

/** Whether a person's account is connected to a plugin, in one line. */
export function DoorLine({ asking, onConnect }: { asking: Asking; onConnect: () => void }) {
  const { doors } = asking;
  if (!doors.length) return null;
  const missing = doors.filter((d) => d.open !== true);
  if (!missing.length) {
    return (
      <p className="door-line small">
        <CheckmarkCircle20Filled /> Your account is connected.
      </p>
    );
  }
  const [first] = missing;
  return (
    <div className="door-line wants">
      <PlugDisconnected20Regular />
      <span className="grow">
        <b>Connect your account first.</b> You do this once for each plugin.
      </span>
      {doors.length === 1 ? (
        <ToDoor door={first!} quiet={false} onOpen={onConnect} />
      ) : (
        <Button size="compact" onClick={onConnect}>
          Connect
        </Button>
      )}
    </div>
  );
}

/** A plugin that was just deployed is off until each person switches it on. */
export const SwitchOn = ({ plugin }: { plugin: Pick<Plugin, 'name' | 'shareLink'> }) => (
  <Note tone="warn">
    <b>Copilot doesn't know “{plugin.name}” yet.</b> Switch it on in{' '}
    <a href={plugin.shareLink || 'https://m365.cloud.microsoft/cowork'} target="_blank" rel="noreferrer">
      Copilot
    </a>
    , under Plugins. A new one can take a few minutes.
  </Note>
);

/** Copilot went another way than the plugin that somebody named. Says why, and what to do about it. */
export function LeftOut({
  asked,
  asking,
  onConnect,
  onAgain,
}: {
  asked: Asked;
  asking: Asking;
  onConnect: () => void;
  onAgain: () => void;
}) {
  const { run } = asked;
  const { plugin } = asking;
  const verdict = run && asked.state === 'ended' ? asking.judge(run) : '';
  if (!run || (verdict !== 'none' && verdict !== 'other')) return null;
  if (knew(run, plugin.titleId) === false) return <SwitchOn plugin={plugin} />;
  const other = verdict === 'other' ? run.calls[0]?.plugin : '';
  const gone = gaveUp(run);
  const instead = other ? `It took “${other}” instead.` : gone ? '' : 'It answered by itself.';
  const say = (why: ReactNode, connect: boolean) => (
    <Note tone="warn">
      <b>{gone ? 'Copilot gave up without an answer.' : `Copilot left “${plugin.name}” out.`}</b> {instead} {why}
      <span className="row note-actions">
        {connect ? (
          <Button size="compact" onClick={onConnect}>
            Connect
          </Button>
        ) : null}
        <Button kind={connect ? 'quiet' : 'ghost'} size="compact" onClick={onAgain}>
          Ask again
        </Button>
        {!connect && asking.doors.length ? (
          <Button kind="quiet" size="compact" onClick={onConnect}>
            Look at your connection
          </Button>
        ) : null}
      </span>
    </Note>
  );
  if (asking.missing(asked.question).length) {
    return say("Nearly always, that means that your account isn't connected to this plugin yet.", true);
  }
  if (gone) return say('That can pass.', false);
  return say(
    other
      ? `Switch that one off in Copilot, under Plugins, while you show yours.`
      : "Take one of the plugin's own questions instead.",
    false,
  );
}
