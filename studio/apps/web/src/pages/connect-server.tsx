import {
  Add16Regular,
  AppsListDetail20Regular,
  Dismiss16Regular,
  Edit16Regular,
  PersonAccounts20Regular,
  PlugConnected20Regular,
  Search20Regular,
} from '@fluentui/react-icons';
import {
  type Account,
  ACCESS_LABEL,
  ACCOUNT_TEXT,
  type Action,
  blanksIn,
  builtToolName,
  canBuildWith,
  type Connection,
  type ConnectorEntry,
  findConnectors,
  HttpsUrl,
  isBuilt,
  ownSpec,
  type Piece,
  pieceFrom,
  pieceOf,
  plannedTool,
  type Tool,
} from '@studio/core';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { PieceIcon } from '../components/area.tsx';
import { Button, Dialog, Empty, Loading, Note, Paged, Pill } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { count } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';
import type { Change, Draft } from './connect.tsx';

const GRAPH: Piece = { id: 'graph', kind: 'graph', name: 'Microsoft Graph', ref: '', accounts: ['work'] };
const DATAVERSE: Piece = { id: 'dataverse', kind: 'dataverse', name: 'Dataverse', ref: '', accounts: ['work'] };

/** The tools that come from one piece of a server. */
const toolsOf = (draft: Pick<Draft, 'system' | 'tools'>, piece: Piece): Tool[] =>
  draft.tools.filter((t) => pieceOf(draft.system, t)?.piece.id === piece.id);

/** What a server is built from, with a way to add more. A ready-made one has one piece, and nothing to choose. */
export function ServerParts({
  draft,
  change,
  others,
  first,
}: {
  draft: Draft;
  change: Change;
  others: Connection[];
  /** The connector that somebody picked before they came here. */
  first: Piece | null;
}) {
  const navigate = useNavigate();
  const { builtFrom } = draft.system;
  const [asking, setAsking] = useState<'connector' | 'api' | null>(null);
  const [choosing, setChoosing] = useState<Piece | null>(() => (builtFrom.length ? null : first));
  if (!isBuilt(draft) && builtFrom[0]) {
    return (
      <div className="row picked">
        <span className="use-icon info">
          <PlugConnected20Regular />
        </span>
        <span className="grow">
          <b className="clip">{builtFrom[0].name}</b>
          <small className="muted clip">Microsoft already runs an MCP server for this connector</small>
        </span>
        <Button
          kind="ghost"
          icon={<AppsListDetail20Regular />}
          onClick={() => void navigate('/systems?view=connectors')}
        >
          Pick another
        </Button>
      </div>
    );
  }

  /** Puts a piece into the server with the chosen actions, or takes it out when none is left. */
  const use = (piece: Piece, actions: Action[]) => {
    setChoosing(null);
    change((d) => {
      const rest = d.tools.filter((t) => pieceOf(d.system, t)?.piece.id !== piece.id);
      const mine = new Map(toolsOf(d, piece).map((t) => [pieceOf(d.system, t)!.action, t]));
      const taken = new Set([...rest, ...others.filter(isBuilt).flatMap((c) => c.tools)].map((t) => t.name));
      const tools = actions.map((a) => {
        const was = mine.get(a.id);
        if (was) return { ...was, enabled: true };
        const name = builtToolName(d.displayName || piece.name, a.id, taken);
        taken.add(name);
        return plannedTool(piece, a, name);
      });
      const pieces = d.system.builtFrom.filter((p) => p.id !== piece.id);
      return {
        displayName: d.displayName || piece.name,
        system: { ...d.system, builtFrom: actions.length ? [...pieces, piece] : pieces },
        tools: [...rest, ...tools],
      };
    });
  };
  const has = (id: string) => builtFrom.find((p) => p.id === id);
  return (
    <>
      <div className="pieces">
        {builtFrom.map((p) => (
          <span key={p.id} className="piece">
            <button type="button" onClick={() => setChoosing(p)} title={`Choose what Copilot may do with ${p.name}`}>
              <PieceIcon kind={p.kind} />
              <span>
                <b className="clip">{p.name}</b>
                <small className="muted">
                  {count(toolsOf(draft, p).length, 'action')} <Edit16Regular />
                </small>
              </span>
            </button>
            <Button
              kind="quiet"
              size="icon"
              aria-label={`Take out ${p.name}`}
              icon={<Dismiss16Regular />}
              onClick={() => use(p, [])}
            />
          </span>
        ))}
        {builtFrom.length < 8 ? (
          <>
            <Button
              kind={builtFrom.length ? 'ghost' : ''}
              icon={<Add16Regular />}
              onClick={() => setAsking('connector')}
            >
              Connector
            </Button>
            {has('graph') ? null : (
              <Button kind="ghost" icon={<Add16Regular />} onClick={() => setChoosing(GRAPH)}>
                Microsoft Graph
              </Button>
            )}
            {has('dataverse') ? null : (
              <Button kind="ghost" icon={<Add16Regular />} onClick={() => setChoosing(DATAVERSE)}>
                Dataverse
              </Button>
            )}
            <Button kind="ghost" icon={<Add16Regular />} onClick={() => setAsking('api')}>
              REST API
            </Button>
          </>
        ) : null}
      </div>
      {asking === 'connector' ? (
        <PickConnector
          onClose={() => setAsking(null)}
          onPick={(e) => {
            setAsking(null);
            setChoosing(has(pieceFrom(e).id) ?? pieceFrom(e));
          }}
        />
      ) : asking === 'api' ? (
        <PickApi
          onClose={() => setAsking(null)}
          onPick={(p) => {
            setAsking(null);
            setChoosing(has(p.id) ?? p);
          }}
        />
      ) : null}
      {choosing ? (
        <PickActions
          key={choosing.id}
          piece={choosing}
          chosen={toolsOf(draft, choosing).flatMap((t) => pieceOf(draft.system, t)?.action ?? [])}
          onClose={() => setChoosing(null)}
          onUse={(actions) => use(choosing, actions)}
        />
      ) : null}
    </>
  );
}

/** A box to search with, above a list in a dialog. */
const Find = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <span className="search find">
    <Search20Regular />
    <input
      className="input"
      aria-label={label}
      placeholder={label}
      autoFocus
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </span>
);

function PickConnector({ onClose, onPick }: { onClose: () => void; onPick: (e: ConnectorEntry) => void }) {
  const [text, setText] = useState('');
  const { data } = useQuery('connectors', () => import('../lib/connectors.ts'));
  const all = (data?.CONNECTORS.entries ?? []).filter(canBuildWith);
  return (
    <Dialog wide title="Which connector?" onClose={onClose}>
      <Find label="Find a connector" value={text} onChange={setText} />
      <div className="dialog-list">
        {data ? (
          <Paged
            label="Connectors"
            items={findConnectors(all, { text })}
            height={54}
            minWidth={240}
            maxColumns={3}
            gap={8}
            keyOf={(e) => e.id}
            empty={
              <Empty title="Nothing matches">
                Agent 365 can't build a server with it, or it has another name. The list of systems says more.
              </Empty>
            }
            render={(e) => (
              <button type="button" className="item system" onClick={() => onPick(e)}>
                <span className="grow">
                  <b className="clip" title={e.name}>
                    {e.name}
                  </b>
                  <small className="muted clip">{e.accounts.map((a) => ACCOUNT_TEXT[a].label).join(', ')}</small>
                </span>
              </button>
            )}
          />
        ) : (
          <Loading />
        )}
      </div>
    </Dialog>
  );
}

/** A REST API from the Studio's own list, or any other one that has a description. */
function PickApi({ onClose, onPick }: { onClose: () => void; onPick: (p: Piece) => void }) {
  const [text, setText] = useState('');
  const { data } = useQuery('systems', () => import('../lib/systems.ts'));
  // Power Platform takes one key at most. An address with blanks would need answers first.
  const known = (data?.API.entries ?? []).filter(
    (e) =>
      e.tools &&
      (e.needs === 'nothing' || e.needs === 'key') &&
      !blanksIn(e.url).length &&
      !/basic|user/i.test(e.signIn),
  );
  const url = text.trim();
  const own = HttpsUrl.safeParse(url).success;
  const found = own ? [] : known.filter((e) => e.name.toLowerCase().includes(url.toLowerCase()));
  const piece = (name: string, ref: string, accounts: Account[]): Piece => ({
    id: `api-${name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+$/, '')
      .slice(0, 30),
    kind: 'api',
    name: name.slice(0, 80),
    ref,
    accounts,
  });
  return (
    <Dialog wide title="Which REST API?" onClose={onClose}>
      <Find label="Name an API, or paste the address of its OpenAPI file" value={text} onChange={setText} />
      <div className="dialog-list">
        {own ? (
          <Empty
            title="Use this description"
            action={
              <Button onClick={() => onPick(piece(new URL(url).hostname.replace(/^(api|www)\./, ''), url, ['none']))}>
                Read what it can do
              </Button>
            }
          >
            It has to say where the API runs. The API may ask for no sign-in, or for one key in a header.
          </Empty>
        ) : data ? (
          <Paged
            label="REST APIs"
            items={found}
            height={54}
            minWidth={240}
            maxColumns={3}
            gap={8}
            keyOf={(e) => e.id}
            empty={<Empty title="Nothing matches">Paste the address of its OpenAPI file instead.</Empty>}
            render={(e) => (
              <button
                type="button"
                className="item system"
                onClick={() => onPick(piece(e.name, ownSpec(e), [e.needs === 'key' ? 'key' : 'none']))}
              >
                <span className="grow">
                  <b className="clip" title={e.name}>
                    {e.name}
                  </b>
                  <small className="muted clip">{e.needs === 'key' ? 'Key or password' : 'No sign-in'}</small>
                </span>
              </button>
            )}
          />
        ) : (
          <Loading />
        )}
      </div>
    </Dialog>
  );
}

const MANY = 15;

function PickActions({
  piece,
  chosen,
  onClose,
  onUse,
}: {
  piece: Piece;
  chosen: string[];
  onClose: () => void;
  onUse: (actions: Action[]) => void;
}) {
  const [text, setText] = useState('');
  const [on, setOn] = useState(() => new Set(chosen));
  const { data, error } = useQuery(`actions ${piece.kind} ${piece.ref}`, () => api.actions(piece.kind, piece.ref));
  const wanted = text.trim().toLowerCase();
  const shown = (data ?? []).filter((a) => `${a.title} ${a.description} ${a.id}`.toLowerCase().includes(wanted));
  const picked = (data ?? []).filter((a) => on.has(a.id));
  return (
    <Dialog
      wide
      title={`What may Copilot do with ${piece.name}?`}
      onClose={onClose}
      foot={
        <>
          <span className="small muted">
            {picked.length > MANY
              ? 'That is a lot. Copilot is more accurate with a few.'
              : 'Choose a few. Copilot is more accurate with a short list.'}
          </span>
          <span className="end">
            <Button kind="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!picked.length} onClick={() => onUse(picked)}>
              {picked.length ? `Use ${count(picked.length, 'action')}` : 'Choose at least one'}
            </Button>
          </span>
        </>
      }
    >
      <Find label="Find an action" value={text} onChange={setText} />
      <div className="dialog-list">
        {error ? (
          <Note tone="stop">{error.message}</Note>
        ) : data ? (
          <Paged
            label="Actions"
            items={shown}
            height={54}
            minWidth={300}
            maxColumns={2}
            gap={8}
            keyOf={(a) => a.id}
            empty={<Empty title="Nothing matches">Try another word.</Empty>}
            render={(a) => (
              <label className="item action">
                <input
                  type="checkbox"
                  checked={on.has(a.id)}
                  onChange={() =>
                    setOn((now) => {
                      const next = new Set(now);
                      if (!next.delete(a.id)) next.add(a.id);
                      return next;
                    })
                  }
                />
                <span className="grow">
                  <b className="clip" title={a.id}>
                    {a.title}
                  </b>
                  <small className="muted clip" title={a.description}>
                    {a.description || a.id}
                  </small>
                </span>
                {a.access === 'read' ? null : (
                  <Pill tone={a.access === 'write' ? 'info' : 'warn'}>{ACCESS_LABEL[a.access]}</Pill>
                )}
              </label>
            )}
          />
        ) : (
          <Loading label="Asking Agent 365 what it can do" />
        )}
      </div>
    </Dialog>
  );
}

/** How people sign in to everything that a server is made of. */
export function PieceAccounts({ pieces }: { pieces: Piece[] }) {
  return (
    <section className="panel">
      <div className="row">
        <span className="tile s managed">
          <PersonAccounts20Regular />
        </span>
        <div className="grow">
          <h3>Each person connects once</h3>
          <p className="small muted clip-2">
            People sign in to the server with their work account. Behind it, every system has a sign-in of its own, and
            nobody can do that for others.
          </p>
        </div>
      </div>
      <ul className="piece-accounts">
        {pieces.map((p) => (
          <li key={p.id}>
            <PieceIcon kind={p.kind} />
            <b className="clip">{p.name}</b>
            <span className="clip" title={p.accounts.map((a) => ACCOUNT_TEXT[a].does).join('\n')}>
              {p.accounts.map((a) => ACCOUNT_TEXT[a].label).join(' or ') || 'Not known'}
            </span>
            <small className="muted clip-2">{p.accounts[0] ? ACCOUNT_TEXT[p.accounts[0]].sees : ''}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
