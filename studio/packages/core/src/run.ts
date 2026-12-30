import { shorten } from './words.ts';

/*
 * A question for Copilot itself, sent through Microsoft's Work IQ service in the name of a person. Copilot answers as it
 * does in its own app, and says how it got there: which tools it looked at, what it sent to which one, and what came
 * back. WIQD's evaluations use the same service, and Purview's record has the same conversation ID.
 */

export const WORK_IQ = {
  app: 'fdcc1f02-fc51-4226-8753-f668596af7f7',
  permission: 'WorkIQAgent.Ask',
  url: 'https://workiq.svc.cloud.microsoft/a2a/',
  scope: 'api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask',
} as const;
const DEVELOPER_INFO = 'application/vnd.ms-workiq.developer-info';
const INTERACTION = 'application/vnd.ms-workiq.interaction+json';

export interface RunCall {
  /** The plugin, or the system in it if Copilot doesn't say more. */
  plugin: string;
  /** Microsoft 365's ID of the plugin. */
  titleId: string;
  /** The system within the plugin: its ID there, and its name. */
  connector: string;
  system: string;
  tool: string;
  url: string;
  sent: unknown;
  returned: string;
  /** Whether the system itself said that something went wrong. */
  failed: boolean;
  status: number;
  at: string;
  ms: number;
  /** Set for a call that the person allowed. Copilot doesn't say what came back for it. */
  confirmed?: boolean;
}

/** Copilot waits for the person: to sign in to a system, to allow a change, or to say more. */
export interface RunPause {
  kind: 'sign-in' | 'confirm' | 'input';
  /** The system that wants the sign-in. */
  name: string;
  text: string;
  /** What Copilot wants to send once the person has said yes. */
  plans: { tool: string; sent: unknown }[];
  /** Where the person signs in. */
  url: string;
  /** The plugin that waits for the sign-in, and its short name for the system. Empty when the address doesn't say. */
  plugin: string;
  connector: string;
  source: string;
  action: string;
  request: string;
}

export interface CopilotRun {
  task: string;
  conversation: string;
  question: string;
  at: string;
  ms: number;
  /** "Stopped" means that a check held back the question or the answer. */
  state: 'done' | 'paused' | 'stopped' | 'failed';
  answer: string;
  /** The sensitivity label of the answer. */
  label: string;
  /** The systems of plugins whose tools fitted the question, with the number of those tools. */
  looked: { name: string; tools: number }[];
  /** The skills of plugins that fitted, the best one first. */
  skills: { name: string; plugin: string; titleId: string }[];
  calls: RunCall[];
  pause: RunPause | null;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** What a new question looks like for Work IQ. It wants to know the local time, for words such as "today". */
export const askMessage = (question: string, id: string, place: { offset: number; zone: string }): Json => ({
  message: {
    role: 'ROLE_USER',
    messageId: id,
    parts: [{ text: question }],
    metadata: { Location: { timeZoneOffset: place.offset, timeZone: place.zone } },
  },
  configuration: { acceptedOutputModes: ['text/plain', DEVELOPER_INFO] },
});

/** A question that waits, with as much as it takes to go on with it. */
export type Waiting = Pick<CopilotRun, 'task' | 'conversation' | 'question'> & {
  pause: Pick<RunPause, 'kind' | 'source' | 'action' | 'request'>;
};

/** Goes on with a question that waits: after a sign-in, or once the person decided about a change. */
export function resumeMessage(
  run: Omit<Waiting, 'question'>,
  id: string,
  { allow = true, words = '' }: { allow?: boolean; words?: string } = {},
): Json {
  const { kind, source, action, request } = run.pause;
  const ids = { sourceRequestId: source, actionId: action };
  const data =
    kind === 'sign-in'
      ? { 'auth-response': { ...ids, status: 'Complete' } }
      : {
          'confirmation-response': {
            ...(request ? { requestId: request } : {}),
            ...ids,
            confirmationOption: allow ? 'Allow' : 'Deny',
          },
        };
  return {
    message: {
      role: 'ROLE_USER',
      messageId: id,
      taskId: run.task,
      contextId: run.conversation,
      parts: kind === 'input' ? [{ text: words }] : [{ mediaType: INTERACTION, data }],
    },
    configuration: { acceptedOutputModes: ['text/plain', DEVELOPER_INFO] },
  };
}

/** Nobody reads more than this on a screen, and some systems answer with everything that they have. */
const MUCH = 12_000;

/** What a tool answered, as people can read it. */
function returned(content: unknown): { returned: string; failed: boolean } {
  const raw = typeof content === 'string' ? content : content === undefined ? '' : JSON.stringify(content);
  let answer: Json;
  try {
    answer = object(JSON.parse(raw));
  } catch {
    return { returned: shorten(raw, MUCH), failed: false };
  }
  const texts = list(answer.content)
    .map((part) => text(part.text))
    .filter(Boolean);
  const plain = texts.join('\n') || (answer.structuredContent ? JSON.stringify(answer.structuredContent) : raw);
  let nice = plain;
  try {
    nice = JSON.stringify(JSON.parse(plain), null, 2);
  } catch {
    // Most tools answer with sentences.
  }
  return { returned: nice.length > MUCH ? `${nice.slice(0, MUCH)}\n…` : nice, failed: answer.isError === true };
}

/** Copilot says this when one of its own checks, or a rule of the organization, stops a question or an answer. */
const BY_RULE = /organization.{0,40}(polic|block)|sensitive info|blocked by/i;
const HELD_BACK = new RegExp(`can.t (chat about|respond to|talk about|help with) this|${BY_RULE.source}`, 'i');
/** Copilot's own tools for mail, files and meetings fit nearly every question, so they say nothing about it. */
const OWN_TOOLS = ['BuiltInPlugin', 'BuiltIn', 'AugmentationLoop', 'Unknown'];

/** Reads what Work IQ answered. */
export function readRun(body: unknown, asked: Pick<CopilotRun, 'question' | 'at' | 'ms'>): CopilotRun {
  const result = object(object(body).result);
  const task = object(result.task ?? result);
  const status = object(task.status);
  const artifacts = list(task.artifacts);
  const partsOf = (name: string) => artifacts.filter((a) => a.name === name).flatMap((a) => list(a.parts));
  const answer = partsOf('Answer')
    .map((p) => text(p.text))
    .filter(Boolean)
    .join('\n')
    .trim();
  const label = partsOf('Answer').map((p) => text(object(p.data).displayName));
  const info = object(partsOf('Developer Info').find((p) => p.data)?.data);
  const plugins = object(info.plugins);
  const skills = object(info.skills);

  const fitted = list(skills.matched).map((s) => {
    const plugin = object(s.plugin);
    return { name: text(s.name), plugin: text(plugin.name), titleId: text(plugin.id) };
  });
  const titles = new Map(
    [...list(skills.enabled), ...list(skills.matched)].map((s) => {
      const plugin = object(s.plugin);
      return [text(plugin.id), text(plugin.name)];
    }),
  );
  // The name of a system is only in the list of what fitted.
  const names = new Map<string, string>();
  const fits = new Map<string, number>();
  for (const f of list(plugins.matchedFunctions)) {
    const { id, name: full, source } = object(f.plugin);
    // Copilot adds search words to some names, between angle brackets.
    const name = text(full).replace(/\s*<<[\s\S]*$/, '');
    names.set(`${text(id)} ${text(f.functionDisplayName)}`, name);
    if (name && !OWN_TOOLS.includes(text(source))) fits.set(name, (fits.get(name) ?? 0) + 1);
  }
  const calls = list(plugins.executions).map((run): RunCall => {
    const fn = object(run.function);
    const plugin = object(fn.plugin);
    const more = object(run.additionalRequestMetadata);
    const tool = text(fn.functionDisplayName);
    const payload = run.requestPayload;
    const titleId = text(plugin.titleId);
    const system = names.get(`${text(plugin.id)} ${tool}`) || text(more['MCP Server Name']);
    return {
      plugin: titles.get(titleId) || system || 'A plugin',
      titleId,
      connector: text(plugin.agentConnectorId) || text(plugin.actionId),
      system,
      tool,
      url: text(more['MCP Server Url']) || text(run.requestUri),
      sent: more['Tool Arguments'] ?? run.requestArguments ?? payload ?? {},
      ...returned(run.responseContent),
      status: Number(object(run.executionStatus).responseStatus) || 0,
      at: text(run.invokeStart),
      ms: Number(run.latency) || 0,
    };
  });
  const state = text(status.state);
  const pause = readPause(object(status.message));
  return {
    ...asked,
    task: text(task.id),
    conversation: text(task.contextId),
    state: pause
      ? 'paused'
      : state !== 'TASK_STATE_COMPLETED'
        ? 'failed'
        : answer.length < 600 && HELD_BACK.test(answer)
          ? 'stopped'
          : 'done',
    answer: answer.replace(/^⊝\s*/, '') || text(object(object(body).error).message),
    label: label.find(Boolean) ?? '',
    looked: [...fits].map(([name, tools]) => ({ name, tools })),
    skills: fitted.filter((s) => s.titleId),
    calls,
    pause,
  };
}

function readPause(message: Json): RunPause | null {
  const parts = list(message.parts);
  const data = object(parts.find((p) => p.mediaType === INTERACTION)?.data);
  const said = parts
    .map((p) => text(p.text))
    .filter(Boolean)
    .join('\n');
  const signIn = data['auth-required'] ? object(data['auth-required']) : null;
  const wants = data['input-required'] ? object(data['input-required']) : null;
  const ask = signIn ?? wants;
  if (!ask) return null;
  // The card says it better than the message, which is always the same.
  const card = text(list(object(ask.adaptiveCard).body)[0]?.text)
    .replace(/\s+/g, ' ')
    .trim();
  return {
    kind: signIn ? 'sign-in' : ask.type === 'confirmation_required' ? 'confirm' : 'input',
    name: text(ask.pluginName) || (/^I'll connect to (.+?) to /.exec(card)?.[1] ?? ''),
    text: card || text(ask.prompt) || said,
    plans: plansOf(text(ask.actionId)),
    url: text(ask.signInUrl).startsWith('https://') ? text(ask.signInUrl) : '',
    ...whoseDoor(text(ask.signInUrl)),
    source: text(ask.sourceRequestId),
    action: text(ask.actionId),
    request: text(ask.requestId),
  };
}

/** The address of a sign-in names the plugin and the system that it is for. */
function whoseDoor(url: string): { plugin: string; connector: string } {
  try {
    const id = new URL(url).searchParams.get('connectorId') ?? '';
    const { p, c } = object(JSON.parse(atob(id.replace(/-/g, '+').replace(/_/g, '/'))));
    return { plugin: text(p), connector: text(c) };
  } catch {
    return { plugin: '', connector: '' };
  }
}

/**
 * Where a check held it back: the question before Copilot did anything, a call before it went out, or the answer
 * although a system had replied.
 */
export const heldAt = (
  run: Pick<CopilotRun, 'state' | 'calls' | 'looked'>,
): 'question' | 'copilot' | 'answer' | null =>
  run.state !== 'stopped' ? null : run.calls.length ? 'answer' : run.looked.length ? 'copilot' : 'question';

/** The calls that wait for a yes. Copilot writes them into the ID of the action. */
function plansOf(action: string): RunPause['plans'] {
  let calls: Json[];
  try {
    calls = list(JSON.parse(action));
  } catch {
    return [];
  }
  return calls.map((call) => {
    const fn = object(call.function);
    let sent: unknown = fn.arguments;
    try {
      sent = JSON.parse(text(fn.arguments));
    } catch {
      // Then it is shown the way it came.
    }
    return { tool: text(call.history_source_name).split('.').slice(1).join('.') || text(fn.name), sent: sent ?? {} };
  });
}

/**
 * A question after the person decided. Copilot says nothing about a call that waited for a yes, so what it had planned to
 * send stands in for it.
 */
export function resumed(before: CopilotRun, next: CopilotRun, allowed: boolean): CopilotRun {
  const { pause } = before;
  const said = next.calls.length > 0 || next.pause !== null || pause?.kind !== 'confirm' || !allowed;
  const planned = said
    ? []
    : pause.plans.map(({ tool, sent }): RunCall => ({
        plugin: pause.name || 'A plugin',
        titleId: '',
        connector: '',
        system: pause.name,
        tool,
        url: '',
        sent,
        returned: '',
        failed: false,
        status: 0,
        at: next.at,
        ms: 0,
        confirmed: true,
      }));
  return {
    ...next,
    at: before.at,
    ms: before.ms + next.ms,
    looked: next.looked.length ? next.looked : before.looked,
    skills: next.skills.length ? next.skills : before.skills,
    calls: [...before.calls, ...next.calls, ...planned],
  };
}
/** Who held it back: a rule of the organization, or Copilot by itself. */
export const heldBy = ({ answer }: Pick<CopilotRun, 'answer'>): 'rule' | 'copilot' =>
  BY_RULE.test(answer) ? 'rule' : 'copilot';

/**
 * Whether Copilot gave up without a word. That happens when several systems of one plugin still wait for the person's
 * account: nine of twelve such questions ended this way on December 30, 2026.
 */
export const gaveUp = (run: CopilotRun): boolean => run.state === 'failed' && !run.calls.length;

/**
 * Whether Copilot knew a plugin when it answered. One that is on shows up among the skills or the calls of a question that
 * names it. Null while nobody can tell, because the question stopped, waits or came to nothing.
 */
export const knew = (run: CopilotRun, titleId: string): boolean | null =>
  run.state === 'paused' || gaveUp(run) || heldAt(run) === 'question'
    ? null
    : run.skills.some((s) => s.titleId === titleId) ||
      run.calls.some((c) => c.titleId === titleId || c.confirmed === true);

/** Whether Copilot used a plugin for its answer. */
export type Verdict = 'used' | 'failed' | 'other' | 'none' | 'paused' | 'stopped';
export function judgeRun(
  run: CopilotRun,
  titleId: string,
  { systems = [], urls = [] }: { systems?: string[]; urls?: string[] } = {},
): Verdict {
  if (run.state === 'paused') return 'paused';
  if (run.state === 'stopped') return 'stopped';
  // Of a call that somebody allowed, only the name of the system is known. Two plugins can bring the same system, and
  // for the person it makes no difference through which one Copilot reached it.
  const mine = run.calls.filter((c) =>
    c.confirmed ? systems.includes(c.system) : c.titleId === titleId || (c.url !== '' && urls.includes(c.url)),
  );
  if (mine.some((c) => c.confirmed || (c.status >= 200 && c.status < 300 && !c.failed))) return 'used';
  if (mine.length) return 'failed';
  return run.calls.length ? 'other' : 'none';
}

/** A question that a plugin should be able to answer, and the tools that would be right for it. */
export interface TestCase {
  question: string;
  tools: { connector: string; tool: string }[];
}

/** The same questions as a file for WIQD, which asks them all and gives each answer a score. */
export function evalDocument(
  { name, titleId }: { name: string; titleId: string },
  cases: TestCase[],
  now = new Date(),
): Json {
  return {
    $schema:
      'https://raw.githubusercontent.com/microsoft/m365-copilot-eval/refs/heads/main/schema/v2/eval-document.schema.json',
    schemaVersion: '2.0.0',
    metadata: { name, description: `Questions for the plugin “${name}”.`, createdAt: now.toISOString() },
    default_evaluators: { Relevance: {}, Coherence: {} },
    items: cases.map(({ question, tools }) => {
      const calls = tools.map(({ connector, tool }) => ({
        tool: { plugin_id: titleId, toolset_id: connector, function_name: tool },
      }));
      return {
        prompt: question,
        // WIQD can only compare tools once the plugin has its ID in Microsoft 365.
        ...(titleId && calls.length
          ? { evaluators: { ToolCallSelection: { calls }, ToolCallExecution: { calls } } }
          : {}),
      };
    }),
  };
}
