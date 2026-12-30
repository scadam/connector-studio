import { Add20Regular, Copy20Regular, Open20Regular, Router24Regular } from '@fluentui/react-icons';
import { AI_GATEWAY_COST, GATEWAY_FACTS, isSimple } from '@studio/core';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { TOOLS_PAGE } from '../components/admin-first.tsx';
import { toast } from '../components/toast.tsx';
import { Button, Dialog, Empty, LevelIcon, Loading, Note, Paged, PathTile, Pill } from '../components/ui.tsx';
import { api, type Gateway } from '../lib/api.ts';
import { count, gatewayLabel, region } from '../lib/format.ts';
import { useQuery } from '../lib/query.ts';

/** The gateways in this person's Azure subscriptions, and whether Agent 365 knows them. */
export function YourGateways() {
  const { data, error } = useQuery('gateways', api.gateways, 60_000);
  const [picked, setPicked] = useState<string | null>(null);
  if (error && !data) {
    return (
      <Note tone="stop" style={{ alignSelf: 'start' }}>
        {error.message}
      </Note>
    );
  }
  if (!data) return <Loading label="Looking for gateways in your subscriptions" />;
  const g = data.find((x) => x.id === picked) ?? data[0];
  if (!g) {
    return (
      <Empty icon={<Router24Regular />} title="No gateways in Azure found">
        Run setup to create an Azure AI Gateway, or ask for access to the subscription that holds yours. You choose a
        gateway of another vendor when you connect a system.
      </Empty>
    );
  }
  return (
    <div className="review">
      <section className="card pad fill gateway-list">
        <Paged
          label="Gateways"
          items={data}
          height={68}
          gap={8}
          keyOf={(x) => x.id}
          render={(x) => (
            <button type="button" className="item" aria-current={x.id === g.id} onClick={() => setPicked(x.id)}>
              <PathTile path={x.registered ? 'registered' : 'gateway'} size="s" />
              <span className="grow">
                <b className="clip" style={{ display: 'block' }}>
                  {x.name}
                </b>
                <span className="small muted clip" style={{ display: 'block' }}>
                  {GATEWAY_FACTS[x.kind].name.replace(/^Azure /, '')}
                </span>
              </span>
              {x.registered ? <Pill tone="ok">Registered</Pill> : null}
            </button>
          )}
        />
        <p className="small muted">
          These are in Azure. You choose a gateway of another vendor when you{' '}
          <Link to="/connections?connect">connect a system</Link>.
        </p>
      </section>
      <Detail key={g.id} gateway={g} />
    </div>
  );
}

function Detail({ gateway: g }: { gateway: Gateway }) {
  const { data, error } = useQuery(`servers-${g.id}`, () => api.servers(g.id), 30_000);
  const [guide, setGuide] = useState(false);
  const navigate = useNavigate();
  const ai = g.kind === 'ai-gateway';
  const servers = (data?.servers ?? []).filter((s) => !s.name.endsWith('-inspect'));
  return (
    <section className="card pad fill gateway-body">
      <div className="row">
        <h2 className="clip">{g.name}</h2>
        <span className="grow small muted">
          {ai ? '' : `${gatewayLabel(g)}, `}
          {region(g.region)}
        </span>
        {ai ? (
          <a
            className="small muted clip"
            href={AI_GATEWAY_COST.source.url}
            target="_blank"
            rel="noreferrer"
            title={AI_GATEWAY_COST.full}
          >
            {AI_GATEWAY_COST.short}
          </a>
        ) : null}
        <a
          className="btn quiet compact"
          href={`https://portal.azure.com/#@/resource${g.id}`}
          target="_blank"
          rel="noreferrer"
        >
          Azure portal <Open20Regular />
        </a>
      </div>
      <ul className="gateway-facts">
        <Fact
          on={ai}
          title={ai ? 'Purview can read its calls' : 'Purview cannot read its calls'}
          detail={
            ai ? 'And Defender. You switch it on for each connection.' : 'Only an Azure AI Gateway has that check.'
          }
        />
        <Fact
          on={Boolean(data?.connected)}
          title={
            !data
              ? 'Asking the admin center'
              : data.connected
                ? 'Registered in Agent 365'
                : 'Not registered in Agent 365'
          }
          detail={
            !g.governable
              ? "Agent 365 doesn't take in this tier. Only you can block its tools."
              : !data?.connected
                ? 'So nobody can block its tools in the admin center. An administrator registers it once.'
                : ai
                  ? 'Admins see its systems in the admin center, and can block single tools.'
                  : 'Admins see its systems in the admin center. They can block a system, not a tool.'
          }
        />
        <Fact
          on={Boolean(g.subnet)}
          title={g.subnet ? 'Reaches your private network' : 'Internet only'}
          detail={
            g.subnet
              ? `Through ${g.subnet}.`
              : isSimple(g)
                ? "This tier can't join a network."
                : 'Add a subnet to reach private systems.'
          }
        />
      </ul>
      {error && !data ? (
        <Note tone="stop">{error.message}</Note>
      ) : !data ? (
        <Loading />
      ) : (
        <Paged
          label="Servers on this gateway"
          items={servers}
          height={56}
          gap={8}
          keyOf={(s) => s.id}
          empty={
            <Empty
              title="No tools on this gateway yet"
              action={<Link to="/connections?connect">Connect a system</Link>}
            >
              Connections that use this gateway appear here.
            </Empty>
          }
          render={(s) => (
            <div className="item">
              <span className="grow">
                <b className="clip" style={{ display: 'block' }}>
                  {s.title}
                </b>
                <span className="small muted clip" style={{ display: 'block' }}>
                  {s.tools ? count(s.tools.length, 'approved tool') : ai ? 'Every tool is allowed' : 'MCP server'}
                </span>
              </span>
              {s.checks ? <Pill tone="info">Checked by Purview</Pill> : null}
              <Pill tone={s.state === 'active' ? 'ok' : 'warn'}>{s.state === 'active' ? 'Active' : 'Blocked'}</Pill>
              <Button
                kind="quiet"
                size="icon"
                aria-label={`Copy the address of ${s.title}`}
                icon={<Copy20Regular />}
                onClick={() =>
                  void navigator.clipboard
                    .writeText(s.url)
                    .then(() => toast('ok', 'Address copied. Any MCP client you allow can use it.'))
                }
              />
            </div>
          )}
        />
      )}
      <div className="foot">
        <Button kind="ghost" disabled={!g.governable} onClick={() => setGuide(true)}>
          {data?.connected ? `How to block a ${ai ? 'tool' : 'system'}` : 'Register it in Agent 365'}
        </Button>
        <span className="end">
          <Button icon={<Add20Regular />} onClick={() => void navigate('/connections?connect')}>
            Add a system
          </Button>
        </span>
      </div>
      {guide ? (
        <Dialog
          title={data?.connected ? `Block a ${ai ? 'tool' : 'system'} for everyone` : 'Register it in Agent 365'}
          onClose={() => setGuide(false)}
          foot={
            <span className="end">
              <Button kind="quiet" onClick={() => setGuide(false)}>
                Close
              </Button>
              <a className="btn" href={TOOLS_PAGE} target="_blank" rel="noreferrer">
                Open the admin center <Open20Regular />
              </a>
            </span>
          }
        >
          <p>
            Only a Global Administrator can do this, in the Microsoft 365 admin center. Microsoft calls that page Tools
            Gateway.
          </p>
          <ol className="guide">
            {(data?.connected
              ? [
                  'Open Agents, then Tools.',
                  'Choose Sync to bring in new tool servers.',
                  ai ? 'Choose a server to block it, or to block one of its tools.' : 'Choose a server and block it.',
                ]
              : [
                  'Open Agents, then Tools, then Manage connected tools.',
                  'Choose Add connections, then Gateway, then Azure AI Gateway.',
                  'Accept the permission and choose Connect. Then choose Sync.',
                ]
            ).map((t, i) => (
              <li key={t}>
                <i>{i + 1}</i>
                {t}
              </li>
            ))}
          </ol>
          <Note tone="warn">
            One consent covers every API Management and AI Gateway in your tenant, not only this one.
          </Note>
        </Dialog>
      ) : null}
    </section>
  );
}

const Fact = ({ on, title, detail }: { on: boolean; title: string; detail: string }) => (
  <li>
    <LevelIcon level={on ? 'ok' : 'warn'} />
    <span style={{ minWidth: 0 }}>
      <b className="clip" style={{ display: 'block' }}>
        {title}
      </b>
      <small className="muted clip-2">{detail}</small>
    </span>
  </li>
);
