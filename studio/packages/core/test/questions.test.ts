import { describe, expect, it } from 'vitest';
import {
  answererOf,
  askAgainAs,
  askAs,
  Connection,
  connectDemo,
  connectExample,
  type Demo,
  type DemoSummary,
  type DemoWay,
  doorsOf,
  doorsSeen,
  exampleOf,
  Plugin,
  questionsOf,
  readRun,
  type RawTool,
  recipeOf,
  summarize,
  toTool,
  Workspace,
} from '../src/index.ts';

const person = { id: 'u1', name: 'Adele Vance' };
const at = '2026-12-29T18:00:00.000Z';
const stamp = { createdBy: person, createdAt: at, updatedBy: person, updatedAt: at };
const uuid = (n: number) => `10000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const tool = (name: string, readOnlyHint = true): RawTool => ({ name, annotations: { readOnlyHint } });

const demo = (id: string, product: string, asks: [string, string][]): Demo => ({
  id,
  product,
  vendor: '',
  area: '',
  segment: 'both',
  about: `${product} with made-up data.`,
  tools: asks.map(([, name]) => tool(name, !name.startsWith('approve'))),
  asks: asks.map(([text, name]) => ({ text, tool: name, args: {} })),
  skill: { name: `${id}-tasks`, description: 'Use when somebody asks about it.', body: 'Help.' },
  screens: [],
  tones: {},
});
const WORKDAY = demo('workday', 'Workday', [
  ['What is waiting for me?', 'find_tasks'],
  ['Who is away next week?', 'find_absences'],
  ['How is hiring going?', 'find_requisitions'],
  ['Help me prepare my check-in.', 'list_check_ins'],
  ["Approve Lidia's time off.", 'approve_step'],
]);
const COUPA = demo('coupa', 'Coupa', [['What can I still spend?', 'get_budget']]);
const gateway = { id: '/g', name: 'g', kind: 'ai-gateway' as const, tier: '', hostname: 'g.example.com' };
const connect = (n: number, d: Demo, way: DemoWay) =>
  Connection.parse({
    ...connectDemo(d, way, { host: 'https://demos.example.com', scope: 'api://demo/Tools.Access', gateway }),
    id: uuid(n),
    slug: `demo-${n}`,
    state: 'live',
    ...stamp,
  });
const workday = connect(1, WORKDAY, { path: 'registered' });
const coupa = connect(2, COUPA, { path: 'registered' });
const contoso = Connection.parse({
  ...connectExample(
    exampleOf('contoso')!,
    { path: 'registered' },
    {
      url: 'https://ca-contoso-hr-and-crm.example.com/mcp',
      specUrl: '',
      scope: 'api://demo/Tools.Access',
      gateway,
      tools: [tool('get_leave_balance'), tool('create_case', false), tool('get_connection_evidence')].map((t) =>
        toTool(t),
      ),
    },
  ),
  id: uuid(3),
  slug: 'contoso',
  state: 'live',
  ...stamp,
});
const plugin = (n: number, name: string, connections: string[], skills: string[], more: object = {}) =>
  Plugin.parse({
    id: uuid(n),
    slug: `plugin-${n}`,
    state: 'deployed',
    name,
    summary: 'A plugin for a test.',
    skills: skills.map((s) => ({ name: s, description: 'Use when somebody asks about it.', body: 'Help.' })),
    connections,
    titleId: `T_${n}`,
    copilotId: `C_${n}`,
    ...stamp,
    ...more,
  });
const alone = plugin(11, 'Workday (demo)', [workday.id], ['workday-tasks']);
const story = plugin(12, 'My story', [workday.id, coupa.id], ['story', 'workday-tasks', 'coupa-tasks']);
const help = plugin(13, 'Contoso Employee Help', [contoso.id], ['employee-help', 'microsoft-answers']);
const lab = plugin(14, 'Contoso Connection Lab', [contoso.id, workday.id], ['compare-connections']);
const workspace = Workspace.parse({
  id: uuid(20),
  name: 'A story',
  plugins: [alone.id, story.id],
  asks: [
    { text: 'Can she start on Monday?', uses: ['Workday', 'Coupa'] },
    { text: "Approve Lidia's time off.", uses: ['Workday'] },
  ],
  createdBy: person,
  createdAt: at,
  updatedAt: at,
});
const around = {
  connections: [workday, coupa, contoso],
  workspaces: [workspace],
  demos: [WORKDAY, COUPA].map((d): DemoSummary => summarize(d)),
};
const texts = (p: Plugin) => questionsOf(p, around).map((q) => q.text);

describe('what to ask a plugin', () => {
  it('has the questions of its own systems, and of no other', () => {
    expect(texts(alone)).toEqual([
      "Approve Lidia's time off.",
      'What is waiting for me?',
      'Who is away next week?',
      'How is hiring going?',
      'Help me prepare my check-in.',
    ]);
    // A question that is in the story and in the system knows its tool, and that it changes something.
    expect(questionsOf(alone, around)[0]).toEqual({
      text: "Approve Lidia's time off.",
      skill: 'workday-tasks',
      tool: 'demo_approve_step',
      system: 'Workday (demo)',
      changes: true,
    });
  });

  it('starts with the story, and adds a few for each system', () => {
    expect(texts(story)).toEqual([
      'Can she start on Monday?',
      "Approve Lidia's time off.",
      'What is waiting for me?',
      'Who is away next week?',
      'How is hiring going?',
      'What can I still spend?',
    ]);
    expect(questionsOf(story, around)[0]).toMatchObject({ skill: 'story', tool: '' });
  });

  it('leaves out what a plugin has no instructions for, and what is switched off', () => {
    // Creating a case is on, but reading somebody's cases isn't a tool of this connection.
    expect(texts(help)).toEqual([
      'How many leave days do I have left?',
      'Raise a case: a supplier sent me a gift worth 80 dollars.',
    ]);
    expect(texts(lab)).toEqual([recipeOf('standard')!.asks[0]!.text]);
    const off = { ...contoso, tools: contoso.tools.map((t) => ({ ...t, enabled: false })) };
    expect(questionsOf(help, { ...around, connections: [off] })).toEqual([]);
  });

  it('knows the plugin that a question of a story is for', () => {
    const all = [lab, story, help, alone];
    const of = (text: string, uses: string[] = []) => answererOf({ text, uses }, all, around)?.name;
    expect(of('Can she start on Monday?', ['Workday', 'Coupa'])).toBe('My story');
    expect(of("Approve Lidia's time off.", ['Workday'])).toBe('Workday (demo)');
    expect(of('How many leave days do I have left?', ['Contoso HR and CRM'])).toBe('Contoso Employee Help');
    expect(of(recipeOf('standard')!.asks[0]!.text, ['Contoso HR and CRM'])).toBe('Contoso Connection Lab');
    expect(of('Something else?')).toBeUndefined();
  });

  it('names the skill and the plugin, and the tool the second time', () => {
    expect(askAs('Who is away?', '')).toBe('Who is away?');
    expect(askAs('Who is away?', 'Workday (demo)')).toBe('Use the Workday (demo) plugin. Who is away?');
    expect(askAs('Who is away?', 'Workday (demo)', 'workday-tasks')).toBe(
      'Use the workday-tasks skill of the Workday (demo) plugin. Who is away?',
    );
    expect(askAgainAs('Who is away?', 'Workday (demo)', questionsOf(alone, around)[1]!)).toContain(
      'the tool "demo_find_tasks" of "Workday (demo)" from the plugin "Workday (demo)" (skill "workday-tasks")',
    );
  });
});

describe('where people connect their account', () => {
  const me = { id: 'person', tenantId: 'tenant' };

  it('leads to the page of Microsoft for this plugin and this system', () => {
    const [door] = doorsOf(alone, around.connections, me);
    const url = new URL(door!.url);
    expect(url.origin + url.pathname).toBe('https://substrate.office.com/copilotconnectors/person@tenant/auth/');
    const id = url.searchParams.get('connectorId')!;
    expect(JSON.parse(Buffer.from(id, 'base64url').toString())).toEqual({ p: 'C_11', c: 'workday-demo' });
    // An older plugin has the same button on its page in Copilot.
    const old = plugin(15, 'Old one', [workday.id], ['x'], { copilotId: '', shareLink: 'https://m365.example.com/p' });
    expect(doorsOf(old, around.connections, me)[0]!.url).toBe('https://m365.example.com/p');
  });

  it('asks for no account where the system wants none', () => {
    const open = Connection.parse({ ...workday, path: 'direct', gateway: null, signIn: { kind: 'none' } });
    expect(doorsOf(alone, [open], me)).toEqual([]);
  });

  it('learns from each answer who is connected', () => {
    const doors = doorsOf(alone, around.connections, me);
    const asked = { question: '', at, ms: 1 };
    const waits = (signInUrl: string, pluginName = 'Workday (demo)') =>
      readRun(
        {
          result: {
            status: {
              state: 'TASK_STATE_AUTH_REQUIRED',
              message: {
                parts: [
                  {
                    mediaType: 'application/vnd.ms-workiq.interaction+json',
                    data: { 'auth-required': { sourceRequestId: 's', actionId: 'a', pluginName, signInUrl } },
                  },
                ],
              },
            },
          },
        },
        asked,
      );
    expect(waits(doors[0]!.url).pause).toMatchObject({ plugin: 'C_11', connector: 'workday-demo' });
    expect(doorsSeen(waits(doors[0]!.url), alone, doors)).toEqual({ 'workday-demo': false });
    // The same system in another plugin has a connection of its own.
    expect(doorsSeen(waits(doorsOf(story, around.connections, me)[0]!.url), alone, doors)).toEqual({});
    expect(doorsSeen(waits('https://contoso.com/in'), alone, doors)).toEqual({ 'workday-demo': false });
    const call = (titleId: string, responseStatus = 200) =>
      readRun(
        {
          result: {
            status: { state: 'TASK_STATE_COMPLETED' },
            artifacts: [
              { name: 'Answer', parts: [{ text: 'Two tasks.' }] },
              {
                name: 'Developer Info',
                parts: [
                  {
                    data: {
                      plugins: {
                        executions: [
                          {
                            function: { plugin: { titleId, agentConnectorId: 'workday-demo' } },
                            executionStatus: { responseStatus },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
        asked,
      );
    expect(doorsSeen(call('T_11'), alone, doors)).toEqual({ 'workday-demo': true });
    expect(doorsSeen(call('T_12'), alone, doors)).toEqual({});
    expect(doorsSeen(call('T_11', 401), alone, doors)).toEqual({});
  });
});
