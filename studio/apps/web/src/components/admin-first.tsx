import { HourglassHalf20Regular, Open16Regular } from '@fluentui/react-icons';
import { type Connection, nameInAgent365, nameParts } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { reload, useAction, useQuery } from '../lib/query.ts';
import { CopyButton } from './proof.tsx';
import { Button, Dialog, Note } from './ui.tsx';

/** Where administrators decide about the tools of agents. */
export const TOOLS_PAGE = 'https://admin.cloud.microsoft/?#/agents/tools';
const ToAdmin = () => (
  <a href={TOOLS_PAGE} target="_blank" rel="noreferrer">
    Microsoft 365 admin center <Open16Regular />
  </a>
);

/** Says who has to do what, and looks whether it is done. */
export function ApproveDialog({ connection: c, onClose }: { connection: Connection; onClose: () => void }) {
  const [state, setState] = useState<{ text: string; link?: string; done?: boolean } | null>(null);
  const [look, looking] = useAction(async () => {
    try {
      const now = await api.approved(c.id);
      setState({ text: `It works. Agent 365 lists its ${now.tools.length} tools.`, done: true });
      reload('connections', 'overview', `connection-${c.id}`);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const waits = error.code === 'not_approved';
      const { link } = error.data;
      setState(
        typeof link === 'string' && link
          ? { text: 'An administrator approved it. Now connect to it once, as yourself.', link }
          : { text: waits ? 'Not approved yet, or Agent 365 needs a few more minutes.' : error.message },
      );
    }
  });
  return (
    <Dialog
      title="An administrator approves it first"
      onClose={onClose}
      foot={
        <span className="end">
          <Button kind={state?.done ? 'quiet' : 'ghost'} busy={looking} onClick={() => void look()}>
            Look now
          </Button>
          <Button onClick={onClose}>{state?.done ? 'Done' : 'Close'}</Button>
        </span>
      }
    >
      <p>
        <b>{nameParts(c.displayName).system}</b> is registered in Agent 365. Until an administrator approves it, nobody
        can use it. That is the point of this option.
      </p>
      <ol className="admin-steps">
        <li>
          Open the <ToAdmin />, then <b>Agents</b>, <b>Tools</b> and <b>Requests</b>.
        </li>
        <li>
          Choose <b>{nameInAgent365(c.system.url)}</b> and press <b>Approve</b>. Allow pop-ups for this page, because
          Microsoft may ask for your consent twice.
        </li>
        <li>Come back and look. It can take up to twelve minutes until it answers.</li>
      </ol>
      {state ? (
        <Note tone={state.done ? 'ok' : 'warn'}>
          {state.text}{' '}
          {state.link ? (
            <a href={state.link} target="_blank" rel="noreferrer">
              Connect <Open16Regular />
            </a>
          ) : null}
        </Note>
      ) : null}
    </Dialog>
  );
}

/** One line for a page that would otherwise look as if something were broken. */
export function WaitLine({ connection, onOpen }: { connection: Connection; onOpen: () => void }) {
  return (
    <div className="door-line wants">
      <HourglassHalf20Regular />
      <span className="grow">
        <b>An administrator has to approve it.</b> {nameParts(connection.displayName).system} waits in the admin center.
      </span>
      <Button size="compact" onClick={onOpen}>
        How to
      </Button>
    </div>
  );
}

const Value = ({ label, children, copy }: { label: string; children: ReactNode; copy: string }) => (
  <div>
    <dt>{label}</dt>
    <dd className="row">
      <code className="grow clip">{children}</code>
      <CopyButton text={copy} label={`Copy: ${label}`} compact />
    </dd>
  </div>
);

/** Agent 365 takes LiteLLM in once an administrator has entered its address and a key. */
export function LiteDialog({ onClose }: { onClose: () => void }) {
  const { data, error } = useQuery('litellm', api.litellm);
  return (
    <Dialog
      title="Add LiteLLM to Agent 365"
      onClose={onClose}
      foot={
        <span className="end">
          <Button onClick={onClose}>Close</Button>
        </span>
      }
    >
      <p>
        Copilot can use what is behind LiteLLM already. Once Agent 365 knows LiteLLM, administrators see its systems in
        the admin center, and can block them there. You do this once.
      </p>
      <ol className="admin-steps">
        <li>
          As a Global Administrator, open the <ToAdmin />, then <b>Agents</b>, <b>Tools</b> and{' '}
          <b>Manage connected tools</b>.
        </li>
        <li>
          Choose <b>Add connections</b>, <b>Gateway</b> and <b>LiteLLM Gateway</b>. Copy these three into it:
        </li>
      </ol>
      {error ? (
        <Note tone="warn">{error.message}</Note>
      ) : (
        <dl className="copy-values">
          <Value label="Connection name" copy="LiteLLM for the demos">
            LiteLLM for the demos
          </Value>
          <Value label="Gateway URL" copy={data?.url ?? ''}>
            {data?.url ?? 'One moment'}
          </Value>
          <Value label="API key" copy={data?.key ?? ''}>
            {data ? `${data.key.slice(0, 7)}…, only for administrators` : 'One moment'}
          </Value>
        </dl>
      )}
      <p className="small muted">
        Its systems appear under Agents, Tools, after a few minutes. This is a preview, in the Frontier program.
      </p>
    </Dialog>
  );
}
