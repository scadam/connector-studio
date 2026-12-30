import {
  Certificate20Regular,
  CheckmarkCircle20Filled,
  Key20Regular,
  LockOpen20Regular,
  Open16Regular,
  PersonAccounts20Regular,
  PersonKey20Regular,
  Search20Regular,
  SubtractCircle20Regular,
} from '@fluentui/react-icons';
import {
  HttpsUrl,
  type McpEntry,
  RETURN_ADDRESS,
  SIGN_IN_WAYS,
  type SignIn,
  type SignInWayId,
  signInFacts,
  signInWay,
} from '@studio/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CopyButton } from '../components/proof.tsx';
import { Button, Note } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { day } from '../lib/format.ts';
import { messageOf, useQuery } from '../lib/query.ts';

const ICON: Record<SignInWayId, ReactNode> = {
  entra: <PersonAccounts20Regular />,
  oauth: <PersonKey20Regular />,
  'oauth-dynamic': <Certificate20Regular />,
  'api-key': <Key20Regular />,
  none: <LockOpen20Regular />,
};

/** What a server said when somebody asked it how people sign in. */
interface Checked {
  host: string;
  signIn: SignIn | null;
  message: string;
}

/** How common a way is among the servers on the Studio's list, which said so themselves. */
function howCommon(way: SignInWayId, servers: readonly McpEntry[]): string {
  if (way === 'none') return `${servers.filter((e) => e.needs === 'nothing').length} MCP servers want no sign-in.`;
  if (way === 'api-key') return `${servers.filter((e) => e.needs === 'key').length} MCP servers take a key.`;
  const said = servers.filter((e) => e.way);
  const silent = said.filter((e) => e.way === 'oauth-no-secret').length;
  const number = said.filter((e) => e.way === way).length + (way === 'oauth' ? silent : 0);
  return `${number} of the ${said.length} MCP servers that sign people in.${way === 'oauth' ? ` ${silent} of them register apps, but give them no secret.` : ''}`;
}

/** The five ways to sign in, what each one means for everybody, and which one a server wants. */
export function SignIns() {
  const [params] = useSearchParams();
  const [picked, setPicked] = useState(() => SIGN_IN_WAYS.find((w) => w.id === params.get('way'))?.id ?? 'entra');
  const [url, setUrl] = useState(params.get('url') ?? '');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const way = signInWay(picked);
  const address = /^https?:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
  const usable = url.trim() !== '' && HttpsUrl.safeParse(address).success;
  const check = async () => {
    setBusy(true);
    setChecked(null);
    const { hostname: host } = new URL(address);
    try {
      const found = await api.discover(address);
      const { kind, offers } = found.signIn;
      setChecked({ host, signIn: found.signIn, message: found.message });
      if (kind !== 'unknown') setPicked(offers && offers !== 'unknown' ? offers : kind);
    } catch (error) {
      setChecked({ host, signIn: null, message: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  // Whoever comes from a system on the list wants to know about that one.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !params.get('url') || !usable) return;
    asked.current = true;
    void check();
  });
  const lists = useQuery('systems', () => import('../lib/systems.ts'));
  const wants = checked?.signIn;
  const later = wants?.kind === 'none' && wants.offers && wants.offers !== 'unknown' ? wants.offers : null;
  const facts = wants ? signInFacts({ ...wants, kind: later ?? wants.kind }) : [];
  const rows: [string, string][] = [
    ['The system sees', way.sees],
    ['You set up', way.setup],
    ['Each person', way.people],
    ['You can control', way.control],
    ['Know this first', way.watch],
  ];
  return (
    <div className="signins fill">
      <section className="card pad fill signin-list">
        <h2>Which way?</h2>
        <div role="radiogroup" aria-label="Ways to sign in">
          {SIGN_IN_WAYS.map((w, i) => (
            <button
              key={w.id}
              type="button"
              role="radio"
              aria-checked={w.id === picked}
              className="item"
              onClick={() => setPicked(w.id)}
            >
              <span className={`tile s ${i < 3 ? 'private' : i === 3 ? 'managed' : 'plain'}`}>{ICON[w.id]}</span>
              <span className="grow">
                <b className="clip-2">{w.name}</b>
                <small className="muted clip">{w.short}</small>
              </span>
            </button>
          ))}
        </div>
        <p className="small muted">From the best to the least. The system decides which ones it takes.</p>
      </section>
      <section className="card pad fill signin-way" aria-live="polite">
        <h2>{way.name}</h2>
        <p>{way.line}</p>
        <dl className="facts">
          {rows.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {lists.data ? (
            <div className="rare">
              <dt>On our list</dt>
              <dd>{howCommon(picked, lists.data.MCP.entries)}</dd>
            </div>
          ) : null}
          {picked === 'oauth' ? (
            <div>
              <dt>Return address</dt>
              <dd className="row">
                <code className="mono clip" title={RETURN_ADDRESS}>
                  {RETURN_ADDRESS}
                </code>
                <CopyButton text={RETURN_ADDRESS} label="Copy the return address" compact />
              </dd>
            </div>
          ) : null}
        </dl>
        <a className="small push" href={way.source.url} target="_blank" rel="noreferrer">
          {way.source.label}, {day(way.source.updated)} <Open16Regular />
        </a>
      </section>
      <section className="glass pad fill signin-check">
        <h2>What does a server want?</h2>
        <p className="small">Enter the address of an MCP server. The Studio asks it, without signing in.</p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (usable && !busy) void check();
          }}
        >
          <input
            className="input"
            aria-label="Address of a server"
            placeholder="https://mcp.example.com/mcp"
            value={url}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" busy={busy} disabled={!usable} icon={<Search20Regular />}>
            Ask it
          </Button>
        </form>
        {checked ? (
          <div className="stack rise signin-answer" role="status">
            {!wants || wants.kind === 'unknown' ? (
              <Note tone="warn">{checked.message}</Note>
            ) : (
              <>
                <p>
                  <b>{checked.host}</b>:{' '}
                  {later
                    ? `it shows its tools to everybody, but may ask for a sign-in when one is used. ${signInWay(later).name}`
                    : wants.kind === 'none'
                      ? 'it answered without a sign-in.'
                      : signInWay(wants.kind).name}
                </p>
                <ul className="apart">
                  {facts.map((f) => (
                    <li key={f.question} className={f.yes ? 'good' : ''}>
                      {f.yes ? <CheckmarkCircle20Filled /> : <SubtractCircle20Regular />}
                      <span>
                        {f.question} <b>{f.yes ? 'Yes.' : 'No.'}</b> <small className="muted">{f.means}</small>
                      </span>
                    </li>
                  ))}
                </ul>
                <Link className="btn ghost compact" to={`/connect?url=${encodeURIComponent(address)}`}>
                  Connect it
                </Link>
              </>
            )}
          </div>
        ) : (
          <p className="small muted push">
            Try https://learn.microsoft.com/api/mcp. It answers everybody. Most suppliers want a sign-in.
          </p>
        )}
      </section>
    </div>
  );
}
