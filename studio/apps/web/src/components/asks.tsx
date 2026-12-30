import { Checkmark16Regular, Copy16Regular } from '@fluentui/react-icons';
import { blankName, blanksIn, fillIn, HttpsUrl, isApi, type SystemEntry } from '@studio/core';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Dialog, Field } from './ui.tsx';

/** The first step of connecting a system from one of the lists, with what somebody said about it. */
export function connectTo(entry: SystemEntry, answers: Record<string, string> = {}): string {
  const given = Object.entries(answers).map(([ask, answer]) => [`in-${ask}`, answer]);
  return `/connect?${new URLSearchParams([...(isApi(entry) ? [['kind', 'api']] : []), ['system', entry.id], ...given])}`;
}

/** An address on one line, with the parts that differ for each customer marked. */
export function Address({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="row address">
      <code className="clip" title={url}>
        {url.split(/(\{[^{}]+\})/).map((part, i) => (part.startsWith('{') ? <mark key={i}>{part}</mark> : part))}
      </code>
      <button
        type="button"
        className="copy"
        aria-label={copied ? 'Copied' : 'Copy the address'}
        onClick={() =>
          void navigator.clipboard.writeText(url).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? <Checkmark16Regular /> : <Copy16Regular />}
      </button>
    </span>
  );
}

/** Asks for what only the customer knows, which is mostly a part of the address. */
export function AsksDialog({
  entry,
  asks,
  demo,
  onClose,
  onUse,
}: {
  entry: SystemEntry;
  asks: Record<string, string>;
  /** The demo for people who don't have the system. */
  demo: string | undefined;
  onClose: () => void;
  onUse: (answers: Record<string, string>) => void;
}) {
  const navigate = useNavigate();
  const [values, setValues] = useState<Record<string, string>>({});
  const url = fillIn(entry.url, values);
  const own = blanksIn(entry.url).length > 0;
  const ready =
    Object.keys(asks).every((ask) => values[ask]?.trim()) && !blanksIn(url).length && HttpsUrl.safeParse(url).success;
  return (
    <Dialog
      title={own ? `Your address for ${entry.name}` : `Before you connect ${entry.name}`}
      onClose={onClose}
      foot={
        <>
          {demo ? (
            <Button kind="quiet" onClick={() => void navigate(`/systems/${demo}`)}>
              I don't have it. Show me a demo
            </Button>
          ) : null}
          <span className="end">
            <Button kind="quiet" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!ready} onClick={() => onUse(values)}>
              Connect it
            </Button>
          </span>
        </>
      }
    >
      <form
        className="asks"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onUse(values);
        }}
      >
        {own ? <p>Every customer of {entry.vendor} has an address of their own. Fill in your part.</p> : null}
        <div className={Object.keys(asks).length > 1 ? 'two' : ''}>
          {Object.entries(asks).map(([ask, hint]) => (
            <Field key={ask} label={blankName(ask)} hint={hint}>
              <input
                className="input"
                spellCheck={false}
                autoComplete="off"
                value={values[ask] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [ask]: e.target.value }))}
              />
            </Field>
          ))}
        </div>
        {own ? <Address url={url} /> : null}
        {/* Enter in a field sends a form only if it has a button. The visible one is outside of it. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
