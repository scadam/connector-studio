import { Open16Regular } from '@fluentui/react-icons';
import { CALLS_FROM, letIn, PATH_FACTS, PATHS, PUBLISHED } from '@studio/core';
import { useState } from 'react';
import { CopyButton } from '../components/proof.tsx';
import { Loading, Note, PathTile, Tabs, useSize } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { count, day } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';

const PLACES = Object.keys(letIn) as (keyof typeof letIn)[];
type Place = keyof typeof letIn | 'Azure Firewall';
/** Where a rule can name the service tag itself, nobody has to keep a list up to date. */
const BY_TAG = `# A rule that names the service tag. Azure keeps its ranges up to date by itself.
az network nsg rule create -g <group> --nsg-name <security group> -n let-in-cowork \\
  --priority 200 --direction Inbound --access Allow --protocol Tcp \\
  --destination-port-ranges 443 --source-address-prefixes ${PUBLISHED.cowork.tag}`;

const LINE = 17;
/** As many lines as there is room for. The button copies all of them. */
function AsFits({ text }: { text: string }) {
  const [ref, { height }] = useSize<HTMLPreElement>();
  const lines = text.split('\n');
  const room = Math.max(3, Math.floor(height / LINE));
  const over = lines.length > room;
  return (
    <pre ref={ref}>
      {(over ? lines.slice(0, room - 1) : lines).join('\n')}
      {over ? `\n… and ${lines.length - room + 1} more lines` : ''}
    </pre>
  );
}

/** Where the calls of Copilot come from, and rules to paste that let in nobody else. */
export function Network() {
  const { data: lists, error } = useQuery('addresses', api.addresses, 0);
  const [place, setPlace] = useState<Place>('API Management');
  const [chat, setChat] = useState(true);
  const [europe, setEurope] = useState(false);
  const [cowork, setCowork] = useState(false);
  if (lists === undefined && !error) return <Loading label="Reading Microsoft's lists" />;
  const v4 = (ranges: string[]) => ranges.filter((r) => !r.includes(':'));
  const coworkRanges = v4(lists?.cowork?.ranges ?? []);
  const chosen = [
    ...(chat ? (europe ? (lists?.europe ?? []) : (lists?.copilot ?? [])) : []),
    ...(cowork ? coworkRanges : []),
  ];
  const rule = place === 'Azure Firewall' ? BY_TAG : letIn[place](chosen);
  return (
    <div className="addresses-page fill">
      <section className="card pad fill network-lists">
        <h2>Where calls come from</h2>
        <ul className="comes-from">
          {PATHS.map((path) => (
            <li key={path}>
              <PathTile path={path} size="s" />
              <span>
                <b>{PATH_FACTS[path].short}</b> <span className="small">{CALLS_FROM[path]}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="two">
          {(['copilot', 'cowork'] as const).map((id) => {
            const facts = PUBLISHED[id];
            return (
              <section key={id} className="panel">
                <h3>
                  {facts.name}
                  <small className="muted">
                    {' '}
                    {id === 'copilot'
                      ? lists
                        ? count(lists.copilot.length, 'address', 'addresses')
                        : ''
                      : lists?.cowork
                        ? count(lists.cowork.ranges.length, 'range')
                        : ''}
                  </small>
                </h3>
                <p className="small clip-3" title={facts.what}>
                  {facts.what}
                </p>
                <p className="small muted clip-2" title={facts.changes}>
                  {facts.changes}
                </p>
                <span className="row small">
                  <a href={facts.docs} target="_blank" rel="noreferrer">
                    Microsoft's page <Open16Regular />
                  </a>
                  {'list' in facts ? (
                    <a href={facts.list} target="_blank" rel="noreferrer">
                      The list <Open16Regular />
                    </a>
                  ) : (
                    <code className="mono">{facts.tag}</code>
                  )}
                </span>
              </section>
            );
          })}
        </div>
        {lists ? (
          <p className="small muted push">
            Read from Microsoft on {day(lists.at)}. The Studio marks these addresses under Show.
          </p>
        ) : (
          <Note tone="warn">Microsoft's lists couldn't be read just now.</Note>
        )}
      </section>
      <section className="card pad fill rule-maker">
        <h2>A rule that lets in only Copilot</h2>
        <Tabs
          pick
          label="Where the rule goes"
          value={place}
          onChange={setPlace}
          options={[...PLACES, 'Azure Firewall' as const].map((id) => ({
            id,
            label: id === 'Azure Container Apps' ? 'Container Apps' : id === 'Azure Firewall' ? 'Service tag' : id,
          }))}
        />
        {place === 'Azure Firewall' ? (
          <p className="small">
            For Azure Firewall and network security groups. They know the tag for Cowork by its name. For Copilot Chat
            there is no tag, so enter its addresses.
          </p>
        ) : (
          <div className="row wrap">
            <label className="row small">
              <input type="checkbox" checked={chat} onChange={(e) => setChat(e.target.checked)} /> Copilot Chat
            </label>
            <label className="row small">
              <input type="checkbox" checked={europe} disabled={!chat} onChange={(e) => setEurope(e.target.checked)} />{' '}
              Only its addresses in the European Union
            </label>
            <label className="row small">
              <input
                type="checkbox"
                checked={cowork}
                disabled={!coworkRanges.length}
                onChange={(e) => setCowork(e.target.checked)}
              />{' '}
              Cowork
            </label>
          </div>
        )}
        <div className="proof-code rule-text">
          <div className="row">
            <span className="small muted grow">
              {place === 'Azure Firewall' ? 'Azure CLI' : `${count(chosen.length, 'entry', 'entries')}, IPv4`}
            </span>
            <CopyButton text={rule} label="Copy the rule" />
          </div>
          <AsFits text={rule} />
        </div>
        <p className="small muted">
          Add the address of this Studio if it should still test the connection. These addresses are the same for every
          customer of Microsoft, so they never replace the sign-in.
        </p>
      </section>
    </div>
  );
}
