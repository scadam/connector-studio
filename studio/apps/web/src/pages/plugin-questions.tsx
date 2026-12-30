import {
  Add20Regular,
  ArrowDownload20Regular,
  CheckmarkCircle20Filled,
  Dismiss16Regular,
  ErrorCircle20Filled,
  PauseCircle20Filled,
  Play20Regular,
  QuestionCircle20Regular,
  Warning20Filled,
} from '@fluentui/react-icons';
import { askAs, evalDocument, type Plugin, type PluginQuestion, type Verdict } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { ApproveDialog, WaitLine } from '../components/admin-first.tsx';
import { ConnectDialog, DoorLine } from '../components/connect-first.tsx';
import { CopyButton } from '../components/proof.tsx';
import { Button, Dialog, Empty, Paged, type Tone } from '../components/ui.tsx';
import { save } from '../lib/api.ts';
import { useAsker } from '../lib/asking.ts';
import { count } from '../lib/format.ts';
import { keepMine, mineOf } from '../lib/mine.ts';
import { type Asked, useAsked } from '../lib/runs.ts';

/** How a question went, in a few words. */
const SAID: Record<Verdict | 'error', { label: string; tone: Tone }> = {
  used: { label: 'Copilot used this plugin, and the system answered', tone: 'ok' },
  failed: { label: 'Copilot used it, but the system reported a problem', tone: 'warn' },
  other: { label: 'Copilot used another plugin', tone: 'warn' },
  none: { label: 'Copilot answered by itself', tone: 'warn' },
  paused: { label: 'Waits for you', tone: 'info' },
  stopped: { label: 'Stopped by a check', tone: 'stop' },
  error: { label: 'No answer', tone: 'stop' },
};
const ICON: Record<Tone, ReactNode> = {
  ok: <CheckmarkCircle20Filled color="#1f8a4d" />,
  warn: <Warning20Filled color="#b86e00" />,
  info: <PauseCircle20Filled color="#0067b8" />,
  stop: <ErrorCircle20Filled color="var(--stop)" />,
  '': <QuestionCircle20Regular color="#8a94a6" />,
};
/** Not more at once, so that nobody waits long and Copilot doesn't have to hurry. */
const TOGETHER = 3;

/** The questions that a plugin should be able to answer. Each one can be followed on the page that shows it all. */
export function PluginQuestions({ plugin }: { plugin: Plugin }) {
  const asking = useAsker()(plugin);
  const { questions, doors, waits } = asking;
  const asked = useAsked().filter((a) => a.plugin === plugin.name);
  const mine = mineOf(plugin.id);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(false);
  const [approving, setApproving] = useState(false);
  const [connecting, setConnecting] = useState<{ go?: () => void } | null>(null);
  const lastOf = (question: string): Asked | undefined => asked.find((a) => a.question === question);
  const verdictOf = (a: Asked | undefined): Verdict | 'error' | null =>
    !a || a.state === 'running' ? null : a.run ? asking.judge(a.run) : 'error';
  // A question that changes something waits for a yes, so nobody asks all of those at once.
  const reading = questions.filter((q) => !q.changes);
  const askAll = async () => {
    setConnecting(null);
    setBusy(true);
    const left = [...reading];
    const work = async () => {
      for (let q = left.shift(); q; q = left.shift()) await asking.send(q.text).done;
    };
    await Promise.all(Array.from({ length: TOGETHER }, work));
    setBusy(false);
  };
  const start = () => {
    if (waits.length) setApproving(true);
    else if (doors.some((d) => d.open !== true)) setConnecting({ go: () => void askAll() });
    else void askAll();
  };
  const add = () => {
    const question = text.trim();
    if (question.length < 2) return;
    if (!questions.some((q) => q.text === question)) keepMine(plugin.id, [...mine, question]);
    setText('');
  };
  const good = questions.filter((q) => verdictOf(lastOf(q.text)) === 'used').length;
  const done = questions.filter((q) => verdictOf(lastOf(q.text))).length;
  return (
    <section className="card pad fill question-list">
      <div className="row">
        <h2 className="grow">
          {done ? `${good} of ${done} answers came through this plugin` : 'Questions for this plugin'}
        </h2>
        <Button kind="quiet" size="compact" disabled={!questions.length} onClick={() => setFile(true)}>
          Use them in WIQD
        </Button>
        {reading.length ? (
          <Button size="compact" icon={<Play20Regular />} busy={busy} onClick={start}>
            {reading.length > 1 ? `Ask all ${reading.length}` : 'Ask it'}
          </Button>
        ) : null}
      </div>
      {waits[0] ? (
        <WaitLine connection={waits[0]} onOpen={() => setApproving(true)} />
      ) : (
        <DoorLine asking={asking} onConnect={() => setConnecting({})} />
      )}
      <Paged
        label="Questions"
        items={questions}
        height={56}
        minWidth={460}
        maxColumns={2}
        gap={8}
        keyOf={(q) => q.text}
        empty={
          <Empty title="No questions yet">
            Add a few that people would really ask. Then you see whether Copilot takes this plugin for them.
          </Empty>
        }
        render={(q) => (
          <Row
            question={q}
            plugin={plugin}
            asked={lastOf(q.text)}
            verdict={verdictOf(lastOf(q.text))}
            worked={asking.worked(q.text) > 0}
            {...(mine.includes(q.text)
              ? {
                  onRemove: () =>
                    keepMine(
                      plugin.id,
                      mine.filter((m) => m !== q.text),
                    ),
                }
              : {})}
          />
        )}
      />
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          className="input grow"
          aria-label="Another question"
          placeholder="Add a question that people would ask"
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" kind="ghost" icon={<Add20Regular />} disabled={text.trim().length < 2}>
          Add
        </Button>
      </form>
      {connecting ? (
        <ConnectDialog
          asking={asking}
          {...(connecting.go ? { onGo: connecting.go } : {})}
          onClose={() => setConnecting(null)}
        />
      ) : null}
      {approving && waits[0] ? <ApproveDialog connection={waits[0]} onClose={() => setApproving(false)} /> : null}
      {file ? (
        <ForWiqd
          plugin={plugin}
          document={evalDocument(
            plugin,
            questions.map((q) => {
              const run = lastOf(q.text)?.run;
              const right = run && asking.judge(run) === 'used' ? run.calls.filter((c) => c.connector) : [];
              return {
                question: askAs(q.text, plugin.name, q.skill),
                tools: right.map(({ connector, tool }) => ({ connector, tool })),
              };
            }),
          )}
          proven={good}
          total={questions.length}
          onClose={() => setFile(false)}
        />
      ) : null}
    </section>
  );
}

function Row({
  question: { text, changes },
  plugin,
  asked,
  verdict,
  worked,
  onRemove,
}: {
  question: PluginQuestion;
  plugin: Plugin;
  asked: Asked | undefined;
  verdict: Verdict | 'error' | null;
  worked: boolean;
  onRemove?: () => void;
}) {
  const running = asked?.state === 'running';
  const before = changes ? 'Changes a record, so Copilot asks you first' : worked ? 'Worked before' : 'Not asked yet';
  return (
    <div className="item question">
      {running ? <span className="spin" /> : ICON[verdict ? SAID[verdict].tone : worked ? 'ok' : '']}
      <span className="grow">
        <span className="clip" title={text}>
          {text}
        </span>
        <small className="muted clip">
          {running ? 'Copilot is working on it' : verdict ? SAID[verdict].label : before}
        </small>
      </span>
      {onRemove ? (
        <Button
          kind="quiet"
          size="icon"
          aria-label={`Remove: ${text}`}
          title="Remove it"
          icon={<Dismiss16Regular />}
          onClick={onRemove}
        />
      ) : null}
      <Link
        className="btn ghost compact"
        to={`/show?${new URLSearchParams({ with: plugin.name, q: text, ...(asked ? { asked: asked.id } : {}) })}`}
      >
        {asked ? 'Follow it' : 'Show it'}
      </Link>
    </div>
  );
}

const COMMAND = 'wiqd plugin eval --config plugin-evals.json --output results.html';

/** WIQD asks the same questions with every new version, and gives each answer a score. */
const ForWiqd = ({
  plugin,
  document,
  proven,
  total,
  onClose,
}: {
  plugin: Plugin;
  document: unknown;
  proven: number;
  total: number;
  onClose: () => void;
}) => (
  <Dialog
    title="The same questions in WIQD"
    onClose={onClose}
    foot={
      <span className="end">
        <Button
          icon={<ArrowDownload20Regular />}
          onClick={() => {
            const text = `${JSON.stringify(document, null, 2)}\n`;
            save(new Blob([text], { type: 'application/json' }), `${plugin.slug}-evals.json`);
          }}
        >
          Download the file
        </Button>
      </span>
    }
  >
    <p>
      WIQD can ask them again with every new version of your plugin. It gives each answer a score for relevance and
      coherence, checks the tools, and writes a report. That fits into a build pipeline, too.
    </p>
    <div className="row tip-command">
      <code className="clip">{COMMAND}</code>
      <CopyButton text={COMMAND} label="Copy the command" compact />
    </div>
    <p className="small muted">
      The file has {count(total, 'question')}.{' '}
      {proven
        ? `For ${proven} of them it also says which tools are right, because you have just seen them work.`
        : 'Ask them here first, and it also says which tools are right.'}
    </p>
  </Dialog>
);
