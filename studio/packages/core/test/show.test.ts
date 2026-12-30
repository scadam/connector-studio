import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  askMessage,
  blocksOf,
  builtUrl,
  CONTROLS,
  evalDocument,
  gaveUp,
  GOALS,
  heldAt,
  heldBy,
  huntingLink,
  judgeRun,
  knew,
  missingOn,
  OPTIONS,
  pathsOf,
  PROOFS,
  proofOf,
  rankOptions,
  readRun,
  resumed,
  resumeMessage,
  ROLES,
  type RunPause,
  STOPS,
  WISHES,
} from '../src/index.ts';
import { connection } from './fixtures.ts';

const ASKED = { question: 'Which cases are open?', at: '2026-12-29T18:00:00Z', ms: 12_000 };
const MINE = 'T_mine';
const fits = (name: string, tool: string, source = 'MOS3') => ({
  plugin: { id: `id-${name}`, name, source },
  functionDisplayName: tool,
});
const call = (titleId: string, over: Record<string, unknown> = {}) => ({
  function: {
    plugin: { id: 'id-Contoso HR', titleId, agentConnectorId: 'contoso-hr' },
    functionDisplayName: 'list_cases',
  },
  executionStatus: { responseStatus: 200 },
  requestUri: 'https://gateway.contoso.com/hr/mcp',
  additionalRequestMetadata: {
    'MCP Server Url': 'https://gateway.contoso.com/hr/mcp',
    'Tool Arguments': { open: true },
  },
  responseContent: '{"isError":false,"content":[{"type":"text","text":"{\\"cases\\":[]}"}]}',
  invokeStart: '2026-12-29T18:00:03Z',
  latency: 240,
  ...over,
});
/** In the form that Work IQ really answers. */
const body = (answer: string, info: object = {}, status: object = { state: 'TASK_STATE_COMPLETED' }) => ({
  result: {
    task: {
      id: 'task',
      contextId: 'conversation',
      status,
      artifacts: [
        { name: 'Answer', parts: [{ text: answer }, { data: { displayName: 'General' } }] },
        { name: 'Developer Info', parts: [{ data: info }] },
      ],
    },
  },
});
const used = (titleId: string, over = {}) => ({
  plugins: {
    matchedFunctions: [
      fits('Contoso HR', 'list_cases'),
      fits('Contoso HR', 'raise_case'),
      fits('Move Emails <<email, move, folder>>', 'move', 'AugmentationLoop'),
      fits('Weather <<rain, sun>>', 'forecast'),
    ],
    executions: [call(titleId, over)],
  },
  skills: { matched: [{ name: 'case-triage', plugin: { id: titleId, name: 'Employee help' } }] },
});

describe('what Copilot says about its own answer', () => {
  it('tells what was considered, sent and returned', () => {
    const run = readRun(body('No open cases.', used(MINE)), ASKED);
    expect(run).toMatchObject({
      state: 'done',
      conversation: 'conversation',
      label: 'General',
      answer: 'No open cases.',
    });
    // Copilot's own tools fit nearly everything, so they are left out, and so are the search words in a name.
    expect(run.looked).toEqual([
      { name: 'Contoso HR', tools: 2 },
      { name: 'Weather', tools: 1 },
    ]);
    expect(run.calls).toEqual([
      {
        plugin: 'Employee help',
        titleId: MINE,
        connector: 'contoso-hr',
        system: 'Contoso HR',
        tool: 'list_cases',
        url: 'https://gateway.contoso.com/hr/mcp',
        sent: { open: true },
        returned: '{\n  "cases": []\n}',
        failed: false,
        status: 200,
        at: '2026-12-29T18:00:03Z',
        ms: 240,
      },
    ]);
    expect(judgeRun(run, MINE)).toBe('used');
    expect(judgeRun(run, 'T_other')).toBe('other');
    // Another plugin with the same system is as good, because the call went to the same place.
    expect(judgeRun(run, 'T_other', { urls: ['https://gateway.contoso.com/hr/mcp'] })).toBe('used');
    // One that nobody switched on is neither among the skills nor among the calls.
    expect([knew(run, MINE), knew(run, 'T_new')]).toEqual([true, false]);
  });

  it('notices when a rule stopped the question, before any tool', () => {
    const words =
      "⊝ This request couldn't be fully completed due to your organization's policies. [Learn more](https://learn.microsoft.com)";
    const run = readRun(body(words, { plugins: { matchedFunctions: [], executions: [] } }), ASKED);
    expect([run.state, heldAt(run), heldBy(run), judgeRun(run, MINE)]).toEqual([
      'stopped',
      'question',
      'rule',
      'stopped',
    ]);
    expect(run.answer).toMatch(/^This request/);
    expect(knew(run, MINE)).toBeNull();
  });

  it("doesn't blame a plugin when Copilot gave up without a word", () => {
    const failed = { ...readRun(body('', { plugins: {} }), ASKED), state: 'failed' as const, answer: '' };
    expect([gaveUp(failed), knew(failed, MINE), judgeRun(failed, MINE)]).toEqual([true, null, 'none']);
  });

  it('tells whether Copilot itself stopped before or after a call', () => {
    const words = "Sorry, it looks like I can't chat about this. Let's try a different topic.";
    // It has several ways to say so, and uses curly quotes in some of them.
    const other = 'Sorry, it looks like I can’t respond to this. Let’s try a different topic.';
    expect(readRun(body(other), ASKED).state).toBe('stopped');
    const after = readRun(body(words, used(MINE)), ASKED);
    expect([heldAt(after), heldBy(after)]).toEqual(['answer', 'copilot']);
    const { plugins } = used(MINE);
    const before = readRun(body(words, { plugins: { ...plugins, executions: [] } }), ASKED);
    expect(heldAt(before)).toBe('copilot');
    expect(heldAt(readRun(body('All fine.', used(MINE)), ASKED))).toBeNull();
  });

  it('sees a system that reported a problem, and a question without any tool', () => {
    const failed = used(MINE, { responseContent: '{"isError":true,"content":[{"text":"Not allowed"}]}' });
    expect(judgeRun(readRun(body('That failed.', failed), ASKED), MINE)).toBe('failed');
    expect(judgeRun(readRun(body('4'), ASKED), MINE)).toBe('none');
  });

  it('cuts an answer that nobody could read anyway', () => {
    const long = used(MINE, { responseContent: JSON.stringify({ content: [{ text: 'word '.repeat(20_000) }] }) });
    expect(readRun(body('Done.', long), ASKED).calls[0]!.returned.length).toBeLessThan(12_100);
  });

  it('waits for a sign-in or a yes, and goes on with the right answer', () => {
    const waiting = (data: object) =>
      readRun(
        body(
          '',
          {},
          {
            state: 'TASK_STATE_AUTH_REQUIRED',
            message: { parts: [{ mediaType: 'application/vnd.ms-workiq.interaction+json', data }] },
          },
        ),
        ASKED,
      );
    const ids = { sourceRequestId: 's', actionId: 'a' };
    const signIn = waiting({
      'auth-required': { ...ids, pluginName: 'Contoso HR', signInUrl: 'https://contoso.com/in' },
    });
    expect(signIn).toMatchObject({
      state: 'paused',
      pause: { kind: 'sign-in', name: 'Contoso HR', url: 'https://contoso.com/in' },
    });
    const planned = [
      { history_source_name: 'ContosoHR.raise_case', function: { arguments: '{"title":"Badge"}', name: 'x' } },
    ];
    const change = waiting({
      'input-required': {
        sourceRequestId: 's',
        requestId: 'r',
        actionId: JSON.stringify(planned),
        type: 'confirmation_required',
        prompt: 'Confirmation is required to proceed.',
        adaptiveCard: { body: [{ text: "I'll connect to Contoso HR to process your query. Raise a case." }] },
      },
    });
    // What Copilot plans to send is known before anybody says yes.
    expect(change.pause).toMatchObject({
      kind: 'confirm',
      name: 'Contoso HR',
      text: "I'll connect to Contoso HR to process your query. Raise a case.",
      plans: [{ tool: 'raise_case', sent: { title: 'Badge' } }],
    });
    const after = resumed(change, readRun(body('Done.'), ASKED), true);
    expect(after.calls).toMatchObject([{ system: 'Contoso HR', tool: 'raise_case', confirmed: true }]);
    expect(judgeRun(after, MINE, { systems: ['Contoso HR'] })).toBe('used');
    expect(judgeRun(after, MINE)).toBe('other');
    expect(resumed(change, readRun(body('All right.'), ASKED), false).calls).toEqual([]);
    const sent = (pause: RunPause | null, answer = {}) =>
      JSON.stringify(resumeMessage({ task: 't', conversation: 'c', pause: pause! }, 'm', answer));
    expect(sent(signIn.pause)).toContain('"auth-response":{"sourceRequestId":"s","actionId":"a","status":"Complete"}');
    expect(sent(change.pause, { allow: false })).toContain('"confirmationOption":"Deny"');
    // An address that isn't a web page never becomes a link.
    expect(waiting({ 'auth-required': { ...ids, signInUrl: 'javascript:alert(1)' } }).pause!.url).toBe('');
  });

  it('says when it is for the person who asks', () => {
    expect(JSON.stringify(askMessage('Hi', 'm', { offset: 60, zone: 'Europe/London' }))).toContain(
      '"timeZoneOffset":60',
    );
  });

  it('writes the same questions for WIQD, with the tools that were right', () => {
    const cases = [
      { question: 'Which cases are open?', tools: [{ connector: 'contoso-hr', tool: 'list_cases' }] },
      { question: 'What else?', tools: [] },
    ];
    const { items } = evalDocument({ name: 'Employee help', titleId: MINE }, cases) as {
      items: Record<string, unknown>[];
    };
    const tool = { plugin_id: MINE, toolset_id: 'contoso-hr', function_name: 'list_cases' };
    expect(items[0]).toMatchObject({
      prompt: 'Which cases are open?',
      evaluators: { ToolCallSelection: { calls: [{ tool }] } },
    });
    expect(items[1]).toEqual({ prompt: 'What else?' });
  });
});

describe('what somebody can show', () => {
  it('has something to observe, secure and govern at every stop', () => {
    for (const stop of STOPS) {
      const here = PROOFS.filter((p) => p.stop === stop);
      expect(new Set(here.map((p) => p.goal)).size, stop).toBe(Object.keys(GOALS).length);
      // More than three below each other don't fit on a small laptop.
      for (const goal of Object.keys(GOALS)) expect(here.filter((p) => p.goal === goal).length).toBeLessThan(4);
    }
  });

  it('only refers to questions and proofs that exist', () => {
    const controls = CONTROLS.map((c) => c.id);
    for (const p of PROOFS) if (p.control) expect(controls).toContain(p.control);
    for (const r of ROLES) for (const a of r.asks) expect(() => proofOf(a.proof)).not.toThrow();
  });

  it('knows on which paths a proof works', () => {
    expect(pathsOf(proofOf('audit'))).toBeNull();
    // Nobody but the supplier sees a call that goes straight to them.
    expect(pathsOf(proofOf('calls'))).toMatchObject({ direct: 'no', gateway: 'partly' });
    // The data policies of Power Platform only reach what somebody builds in an environment of their own.
    expect(pathsOf(proofOf('data-policy'))).toMatchObject({ direct: 'no', managed: 'partly' });
  });

  it('says what has nothing to show for a system, so that nobody opens an empty page', () => {
    const { system } = connection();
    const wiqd = connection({ path: 'managed', system: { ...system, url: 'https://ess.example.com/mcp' } });
    const built = connection({ path: 'managed', system: { ...system, url: builtUrl('Default-1', 'new_visit') } });
    expect(missingOn(proofOf('calls'), [wiqd])).toMatch(/not through the Agent 365 Tooling Gateway/);
    expect(missingOn(proofOf('data-policy'), [wiqd])).toMatch(/servers that you build/);
    expect(missingOn(proofOf('calls'), [built]) + missingOn(proofOf('data-policy'), [built])).toBe('');
    // One of several systems is enough, and so is a question that called nothing.
    expect(missingOn(proofOf('calls'), [wiqd, built]) + missingOn(proofOf('calls'), [])).toBe('');
    expect(missingOn(proofOf('audit'), [wiqd])).toBe('');
  });

  it('fills a search with the question that somebody follows', () => {
    const trace = {
      upn: "o'brien@contoso.com",
      at: '2026-12-29T18:00:00.000Z',
      conversation: 'abc',
      plugin: 'Say "hi"',
    };
    const all = PROOFS.flatMap((p) => p.code?.map((c) => c.text(trace)) ?? []).join('\n');
    expect(all).toContain('datetime(2026-12-29T17:58:00Z) .. datetime(2026-12-29T18:08:00Z)');
    expect(all).toContain("ConversationId -eq 'abc'");
    // A name with quotes can't end the text that it stands in.
    expect(all).toContain('Name has "Say hi"');
  });

  it('opens a search in Defender with the query in it', async () => {
    const query = 'AgentsInfo\n| take 5';
    const packed = new URL(await huntingLink(query)).searchParams.get('query')!;
    expect(packed).not.toMatch(/[+/=]/);
    expect(gunzipSync(Buffer.from(packed, 'base64url')).toString('utf16le')).toBe(query);
  });
});

describe('which way fits best', () => {
  it('starts with the simplest one, and puts the best one first', () => {
    expect(rankOptions([]).map((r) => r.option.id)).toEqual(OPTIONS.map((o) => o.id));
    const [first] = rankOptions(['private', 'approved', 'record']);
    expect(first).toMatchObject({ possible: true, option: { id: 'private-registered' } });
    expect(rankOptions(['nothing', 'released'])[0]!.option.id).toBe('direct');
  });

  it('never calls something possible that misses a wish', () => {
    for (const r of rankOptions(WISHES.map((w) => w.id))) {
      expect(r.possible).toBe(r.fits.every((f) => f.fit !== 'no'));
      expect(r.fits).toHaveLength(WISHES.length);
    }
  });

  it('knows for each wish at least one way that fits', () => {
    for (const w of WISHES) expect(rankOptions([w.id])[0]!.fits[0]!.fit, w.id).toBe('yes');
  });
});

describe("Copilot's Markdown", () => {
  it('reads headings, lists, tables and links', () => {
    const blocks = blocksOf(
      '## Cases\nYou have **two**.\nBoth are open.\n\n- One\n- Two\n\n| A | B |\n|---|:-:|\n| 1 | [x](https://contoso.com) |\n\n1. First',
    );
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'list', 'table', 'list']);
    expect(blocks[1]).toMatchObject({
      spans: [{ text: 'You have ' }, { text: 'two', as: 'strong' }, { text: '.' }, { text: ' ' }, {}],
    });
    expect(blocks[3]).toMatchObject({ rows: [[[{ text: '1' }], [{ as: 'link', url: 'https://contoso.com' }]]] });
    expect(blocks[4]).toMatchObject({ ordered: true });
  });

  it('never makes a link of anything but a web address, and shows no HTML', () => {
    const [block] = blocksOf('[x](javascript:alert(1)) <img src=x onerror=alert(1)>Hi<br>there');
    expect(block).toMatchObject({ kind: 'paragraph' });
    const text = JSON.stringify(block);
    expect(text).not.toContain('"link"');
    expect(text).not.toContain('<img');
  });
});
