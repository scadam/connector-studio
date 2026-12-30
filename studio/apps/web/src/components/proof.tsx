import { Checkmark16Regular, Copy16Regular, Open16Regular, Open20Regular } from '@fluentui/react-icons';
import {
  type Code,
  huntingLink,
  numberOf,
  OPENS,
  OWNERS,
  PATH_FACTS,
  PATHS,
  pathsOf,
  type Proof,
  proofOf,
  type Trace,
} from '@studio/core';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { day } from '../lib/format.ts';
import { HAS_LABEL } from './controls.tsx';
import { Button, Dialog, StatusPill, Tabs } from './ui.tsx';

/** The product that somebody opens for it. */
export const OwnerTag = ({ of }: { of: Pick<Proof, 'owner'> }) => (
  <small className={`owner ${of.owner}`}>{OWNERS[of.owner]}</small>
);

/** The five paths by their numbers: full where it works, half where that depends, and empty where it doesn't. */
export function PathMarks({ of }: { of: Proof }) {
  const on = pathsOf(of);
  if (!on) return <small className="muted path-marks-all">On every path</small>;
  const told = PATHS.map((p) => `${numberOf(p)}. ${PATH_FACTS[p].title}: ${HAS_LABEL[on[p]].toLowerCase()}`);
  return (
    <span className="path-marks" role="img" aria-label={told.join(', ')} title={told.join('\n')}>
      {PATHS.map((p) => (
        <i key={p} className={`${p} ${on[p]}`}>
          {numberOf(p)}
        </i>
      ))}
    </span>
  );
}

/** What somebody opens, and why it has nothing to show for the question that was just asked. */
export type OpenProof = (id: string, missing?: string) => void;

/** Copies something, and says so for a moment. */
export function CopyButton({ text, label, compact = false }: { text: string; label: string; compact?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1800);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <Button
      kind="quiet"
      size={compact ? 'icon' : 'compact'}
      aria-label={label}
      title={done ? 'Copied' : label}
      icon={done ? <Checkmark16Regular /> : <Copy16Regular />}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true))}
    >
      {compact ? null : done ? 'Copied' : 'Copy'}
    </Button>
  );
}

const EXPLORER = 'https://developer.microsoft.com/graph/graph-explorer';

/** The same with a script, for those who want it in their own tools. */
function CodeBox({ code, trace }: { code: Code[]; trace: Trace }) {
  const [at, setAt] = useState(code[0]!.with);
  const { text } = code.find((c) => c.with === at) ?? code[0]!;
  const script = text(trace);
  /** Some scripts look for one question, and others don't care about it. */
  const looks = text({ at: new Date(0).toISOString(), conversation: '?', plugin: '?' }) !== text({});
  const [link, setLink] = useState('');
  useEffect(() => {
    setLink('');
    if (at !== 'KQL') return;
    let current = true;
    void huntingLink(script, trace.at ? 'week' : 'day').then((url) => current && setLink(url));
    return () => {
      current = false;
    };
  }, [at, script, trace.at]);
  return (
    <section className="proof-code" aria-label="The same with a script">
      <div className="row">
        {code.length > 1 ? (
          <Tabs
            pick
            label="Tool"
            value={at}
            onChange={setAt}
            options={code.map((c) => ({ id: c.with, label: c.with }))}
          />
        ) : (
          <h3>{at}</h3>
        )}
        <span className="row push-right">
          {at === 'KQL' && link ? (
            <a className="small" href={link} target="_blank" rel="noreferrer">
              Run it in Defender <Open16Regular />
            </a>
          ) : at === 'Microsoft Graph' ? (
            <a className="small" href={EXPLORER} target="_blank" rel="noreferrer">
              Graph Explorer <Open16Regular />
            </a>
          ) : null}
          <CopyButton text={script} label="Copy the script" />
        </span>
      </div>
      <pre>{script}</pre>
      {looks ? (
        <p className="small muted">
          {trace.at
            ? 'Filled in for the question that you asked last.'
            : 'Ask Copilot something on “Show”, and this finds exactly that question.'}
        </p>
      ) : null}
    </section>
  );
}

/** Everything that somebody needs to show one thing to others: what to say, where to click, and what to look for. */
export function ProofDialog({
  id,
  missing = '',
  trace,
  onClose,
}: {
  id: string;
  /** Why it has nothing to show for the question that was just asked. */
  missing?: string;
  trace: Trace;
  onClose: () => void;
}) {
  const proof = proofOf(id);
  const { open, code } = proof;
  const outside = open && open.url.startsWith('https:');
  const facts: [string, ReactNode][] = missing
    ? [
        ['Not here', missing],
        ['Paths', <PathMarks key="paths" of={proof} />],
      ]
    : [
        ['Takes', proof.wait],
        ['Needs', proof.needs],
        ['Its limit', proof.limit],
        ['Paths', <PathMarks key="paths" of={proof} />],
        ['Tested', proof.seen],
      ];
  return (
    <Dialog
      wider={Boolean(code)}
      wide={!code}
      title={proof.title}
      onClose={onClose}
      foot={
        <>
          <a className="small clip" href={proof.source.url} target="_blank" rel="noreferrer">
            {proof.source.label}, {day(proof.source.updated)}
          </a>
          {open ? (
            <span className="end">
              {outside ? (
                <a className="btn" href={open.url} target="_blank" rel="noreferrer">
                  Open {OPENS[proof.owner]} <Open20Regular />
                </a>
              ) : (
                <Link className="btn" to={open.url} onClick={onClose}>
                  Open it
                </Link>
              )}
            </span>
          ) : null}
        </>
      }
    >
      <div className="row wrap proof-tags">
        <OwnerTag of={proof} />
        <StatusPill status={proof.status} />
      </div>
      <div className={`proof-body ${code ? 'coded' : ''}`}>
        <div className="stack">
          <blockquote>
            <small>You can say it like this</small>
            <p>{proof.say}</p>
          </blockquote>
          <ol className="guide">
            {open ? (
              <li>
                <i>1</i>
                <span>
                  {outside ? 'Click' : 'Open'} <b>{open.path}</b>
                </span>
              </li>
            ) : null}
            <li>
              <i>{open ? 2 : 1}</i>
              <span>{open ? `Look for: ${proof.look}` : proof.look}</span>
            </li>
          </ol>
          <dl className="control-proof small">
            {facts.map(([name, value]) =>
              value ? (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>
        {code ? <CodeBox code={code} trace={trace} /> : null}
      </div>
    </Dialog>
  );
}
