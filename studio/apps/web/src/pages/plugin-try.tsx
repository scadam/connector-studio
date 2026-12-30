import {
  Add20Regular,
  ArrowDownload20Regular,
  CheckmarkCircle20Filled,
  Dismiss16Regular,
  ErrorCircle20Filled,
  PauseCircle20Filled,
  Play16Filled,
  Play20Regular,
  Warning20Filled,
} from '@fluentui/react-icons';
import { askAs, evalDocument, type Plugin, type PluginQuestion, type StopId, type Verdict } from '@studio/core';
import { type ReactNode, useState } from 'react';
import { ApproveDialog, WaitLine } from '../components/admin-first.tsx';
import { ConnectDialog, DoorLine, LeftOut } from '../components/connect-first.tsx';
import { Happened, telling } from '../components/happened.tsx';
import { CopyButton } from '../components/proof.tsx';
import { Button, Dialog, Empty, Note, Paged, Tabs, type Tone } from '../components/ui.tsx';
import { api, save } from '../lib/api.ts';
import { useAsker } from '../lib/asking.ts';
import { count } from '../lib/format.ts';
import { keepMine, mineOf } from '../lib/mine.ts';
import { useQuery } from '../lib/query.ts';
import { type Asked, useAsked } from '../lib/runs.ts';

/** How a question went, in a few words, and what to do about it. */
const SAID: Record<Verdict | 'error', { label: string; tone: Tone; hint: string }> = {
  used: { label: 'Used this plugin', tone: 'ok', hint: 'Copilot chose it, and the system answered.' },
  failed: {
    label: 'Used it, but with a problem',
    tone: 'warn',
    hint: 'Copilot chose it, but the system reported a problem. Look at the call.',
  },
  other: {
    label: 'Used another plugin',
    tone: 'warn',
    hint: 'Say more clearly in your skill when to use it, or switch the other plugin off.',
  },
  none: {
    label: 'Used no plugin',
    tone: 'warn',
    hint: 'Copilot answered by itself. Say more clearly in your skill when to use it.',
  },
  paused: { label: 'Waits for you', tone: 'info', hint: 'It goes on once you have answered.' },
  stopped: { label: 'Stopped by a check', tone: 'stop', hint: 'Copilot or a rule in Purview held it back.' },
  error: { label: 'No answer', tone: 'stop', hint: '' },
};
const ICON: Record<Tone, ReactNode> = {
  ok: <CheckmarkCircle20Filled color="#1f8a4d" />,
  warn: <Warning20Filled color="#b86e00" />,
  info: <PauseCircle20Filled color="#0067b8" />,
  stop: <ErrorCircle20Filled color="var(--stop)" />,
  '': null,
};

/** Not more at once, so that nobody waits long and Copilot doesn't have to hurry. */
const TOGETHER = 3;

/** Asks Copilot real questions about a plugin, and shows whether it chose the right tools. */
export function TryPlugin({ plugin }: { plugin: Plugin }) {
  const connections = useQuery('connections', api.connections).data ?? [];
  const asking = useAsker()(plugin);
  const { questions, doors, waits } = asking;
  const [approving, setApproving] = useState(false);
  const mine = mineOf(plugin.id);
  const asked = useAsked(plugin.id);
  const [text, setText] = useState('');
  const [named, setNamed] = useState(true);
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(false);
  const [stop, setStop] = useState<StopId | null>(null);
  const [connecting, setConnecting] = useState<{ go?: () => void } | null>(null);
  const lastOf = (question: string): Asked | undefined => asked.find((a) => a.question === question);
  const verdictOf = (a: Asked | undefined): Verdict | 'error' | null =>
    !a || a.state === 'running' ? null : a.run ? asking.judge(a.run) : 'error';

  const send = (question: string) => {
    setConnecting(null);
    setPicked(question);
    setStop(null);
    return asking.send(question, plugin.id, named).done;
  };
  /** Copilot leaves out a plugin that isn't connected, so that comes first. */
  const start = (question: string) => {
    if (waits.length) setApproving(true);
    else if (named && asking.missing(question).length) setConnecting({ go: () => void send(question) });
    else void send(question);
  };
  // A question that changes something waits for a yes, so nobody asks all of those at once.
  const reading = questions.filter((q) => !q.changes);
  const sendAll = async () => {
    setConnecting(null);
    setBusy(true);
    setStop(null);
    const left = [...reading];
    const work = async () => {
      for (let q = left.shift(); q; q = left.shift()) await asking.send(q.text, plugin.id, named).done;
    };
    await Promise.all(Array.from({ length: TOGETHER }, work));
    setBusy(false);
  };
  const askAll = () => {
    if (waits.length) setApproving(true);
    else if (named && doors.some((d) => d.open !== true)) setConnecting({ go: () => void sendAll() });
    else void sendAll();
  };
  const add = () => {
    const question = text.trim();
    if (question.length < 2) return;
    if (!questions.some((q) => q.text === question)) keepMine(plugin.id, [...mine, question]);
    setText('');
    setPicked(question);
  };

  const at = questions.find((q) => q.text === picked)?.text ?? questions.find((q) => lastOf(q.text))?.text;
  const one = at ? lastOf(at) : undefined;
  const verdict = verdictOf(one);
  const said = verdict ? SAID[verdict] : null;
  const good = questions.filter((q) => verdictOf(lastOf(q.text)) === 'used').length;
  const done = questions.filter((q) => verdictOf(lastOf(q.text))).length;
  const running = asked.some((a) => a.state === 'running');
  const shown = stop ?? (one?.run ? telling({ run: one.run, plugin: one.plugin }) : 'call');
  // Somebody named it, and Copilot went another way. Then the reason matters more than the skill.
  const leftOut = one?.sent !== one?.question && (verdict === 'none' || verdict === 'other');
  return (
    <div className="split even try">
      <section className="card pad fill try-list">
        <div className="row">
          <h2 className="grow">{done ? `${good} of ${done} used this plugin` : 'Questions for this plugin'}</h2>
          {reading.length ? (
            <Button size="compact" icon={<Play20Regular />} busy={busy || running} onClick={askAll}>
              {done ? 'Ask them again' : reading.length > 1 ? `Ask all ${reading.length}` : 'Ask it'}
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
          height={52}
          gap={8}
          keyOf={(q) => q.text}
          show={at ?? null}
          empty={
            <Empty title="No questions yet">
              Add a few that people would really ask. Copilot answers them, and you see which tools it chose.
            </Empty>
          }
          render={(q) => (
            <Row
              question={q}
              asked={lastOf(q.text)}
              verdict={verdictOf(lastOf(q.text))}
              worked={asking.worked(q.text) > 0}
              current={q.text === at}
              onAsk={() => start(q.text)}
              onLook={() => (setPicked(q.text), setStop(null))}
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
        <div className="row small">
          <label className="row grow">
            <input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} />
            <span className="clip" title="Switch it off to see whether Copilot finds this plugin by itself.">
              Name the plugin in each question
            </span>
          </label>
          <button type="button" className="textual" disabled={!questions.length} onClick={() => setFile(true)}>
            Use them in WIQD
          </button>
        </div>
      </section>
      <section className="card pad fill happened">
        {one ? (
          <>
            {leftOut ? (
              <LeftOut
                asked={one}
                asking={asking}
                onConnect={() => setConnecting({ go: () => void send(at!) })}
                onAgain={() => void send(at!)}
              />
            ) : said ? (
              <Note tone={said.tone}>
                <b>
                  {said.label}
                  {verdict === 'other' ? `: ${one.run?.calls[0]?.plugin}` : ''}.
                </b>{' '}
                {said.hint}
              </Note>
            ) : null}
            {one.run && one.state === 'ended' ? (
              <div className="row">
                <Tabs
                  pick
                  label="What to look at"
                  value={shown}
                  onChange={setStop}
                  options={[
                    { id: 'copilot', label: 'The choice' },
                    { id: 'call', label: 'The call' },
                    { id: 'system', label: 'The system' },
                    { id: 'answer', label: 'The answer' },
                  ]}
                />
                {leftOut ? null : (
                  <Button kind="quiet" size="compact" className="push-right" onClick={() => start(at!)}>
                    Ask again
                  </Button>
                )}
              </div>
            ) : null}
            <Happened key={`${one.id} ${shown}`} stop={shown} asked={one} connections={connections} />
          </>
        ) : (
          <Empty title="Press a question to ask it">
            Copilot answers as it does for you anywhere else. You see what it chose, what it sent and what came back.
          </Empty>
        )}
      </section>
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
                question: named ? askAs(q.text, plugin.name, q.skill) : q.text,
                tools: right.map(({ connector, tool }) => ({ connector, tool })),
              };
            }),
          )}
          proven={good}
          total={questions.length}
          onClose={() => setFile(false)}
        />
      ) : null}
    </div>
  );
}

/** One question. Pressing it asks it, or shows what came back when somebody asked it already. */
function Row({
  question: { text, changes },
  asked,
  verdict,
  worked,
  current,
  onAsk,
  onLook,
  onRemove,
}: {
  question: PluginQuestion;
  asked: Asked | undefined;
  verdict: Verdict | 'error' | null;
  worked: boolean;
  current: boolean;
  onAsk: () => void;
  onLook: () => void;
  onRemove?: () => void;
}) {
  const running = asked?.state === 'running';
  const before = changes ? 'Changes a record, so Copilot asks you first' : worked ? 'Worked before' : '';
  return (
    <div className="try-row">
      <button type="button" className="item" aria-current={current} onClick={asked ? onLook : onAsk}>
        {running ? <span className="spin" /> : verdict ? ICON[SAID[verdict].tone] : null}
        <span className="grow">
          <span className="clip" title={text}>
            {text}
          </span>
          {asked || before ? (
            <small className="muted clip">
              {running ? 'Copilot is working on it' : verdict ? SAID[verdict].label : before}
            </small>
          ) : null}
        </span>
        {asked ? null : (
          <span className="try-ask">
            Ask <Play16Filled />
          </span>
        )}
      </button>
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
      {proven
        ? `The file has ${count(total, 'question')}. For ${proven} of them it also says which tools are right, because you have just seen them work.`
        : `The file has ${count(total, 'question')}. Ask them here first, and it also says which tools are right.`}
    </p>
  </Dialog>
);
