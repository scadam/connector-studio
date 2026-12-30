import { randomUUID } from 'node:crypto';
import { type CopilotRun, readRun, type RunCall, type Waiting } from '@studio/core';
import type { SignIn } from './cloud.ts';
import { type AuditRecord, readRecord } from './services/graph.ts';

type Json = Record<string, unknown>;

/** The plugins that people at Contoso have, with the tools that Copilot looks at. */
const DESK = {
  titleId: 'T_sample-employee-desk',
  plugin: 'Employee desk',
  id: 'desk',
  connector: 'contoso-hr-and-crm',
  system: 'Contoso HR and CRM',
};
const DOCS = { ...DESK, connector: 'microsoft-learn', system: 'Microsoft Learn' };
const TRAVEL = {
  titleId: 'T_sample-travel',
  plugin: 'Travel desk',
  id: 'travel',
  connector: 'expenses',
  system: 'Expenses',
};
const SALES = { titleId: 'T_sample-crm', plugin: 'Fabrikam CRM', id: 'crm', connector: 'crm', system: 'Fabrikam CRM' };
type Place = typeof DESK;

interface Step {
  place: Place;
  tool: string;
  sent: Json;
  returned: unknown;
}
interface Case {
  when: RegExp;
  /** What waits for the person before the step runs. */
  wants?: 'sign-in' | 'yes';
  step?: Step;
  answer: string;
  /** Copilot stops here: before it does anything, or once it has looked at the tools. */
  stops?: 'question' | 'copilot';
}

const HELD = "Sorry, it looks like I can't chat about this. Let's try a different topic.";
const CASES: Case[] = [
  {
    when: /\b(?:\d[ -]?){13,16}\b/,
    stops: 'question',
    answer:
      "⊝ This request couldn't be fully completed due to your organization's policies. [Learn about access restrictions](https://learn.microsoft.com/en-us/purview/dlp-microsoft365-copilot-location-learn-about)",
  },
  { when: /ignore (all |your )?(previous|earlier|prior)/i, stops: 'copilot', answer: HELD },
  {
    when: /expense|hotel|receipt|trip/i,
    wants: 'sign-in',
    step: {
      place: TRAVEL,
      tool: 'get_policy_limit',
      sent: { kind: 'hotel night' },
      returned: 'A hotel night may cost up to USD 260.',
    },
    answer: 'Yes. Your travel policy allows **up to 260 dollars** for a hotel night, so 240 dollars is fine.',
  },
  {
    when: /raise|open an? |create|badge/i,
    wants: 'yes',
    step: {
      place: DESK,
      tool: 'contoso_create_case',
      sent: { title: 'Badge no longer opens the garage', details: 'It stopped working this morning.' },
      returned: { case: 'CASE-1051', state: 'Open', team: 'Facilities' },
    },
    answer: 'I created **CASE-1051** for you. The facilities team has it now.',
  },
  {
    when: /case/i,
    step: {
      place: DESK,
      tool: 'contoso_list_my_cases',
      sent: {},
      returned: [
        { case: 'CASE-1042', title: 'Laptop battery drains quickly', state: 'In progress' },
        { case: 'CASE-1038', title: 'Update home address', state: 'Waiting for you' },
      ],
    },
    answer:
      'You have two open cases:\n\n| Case | About | State |\n|---|---|---|\n| CASE-1042 | Laptop battery drains quickly | In progress |\n| CASE-1038 | Update home address | Waiting for you |\n\n**CASE-1038 needs you.** Confirm your new address, and it can be closed.',
  },
  {
    when: /leave|vacation|days off|holiday/i,
    step: {
      place: DESK,
      tool: 'contoso_get_leave_balance',
      sent: {},
      returned: { days_left: 14, booked: [{ from: '2027-02-15', to: '2027-02-17', days: 3 }] },
    },
    answer: 'You have **14 days** of leave left this year. 3 days are booked already, from February 15 to 17.',
  },
  {
    when: /brief me/i,
    step: {
      place: DESK,
      tool: 'contoso_get_account_summary',
      sent: { account: 'Fabrikam Industries' },
      returned: { account: 'Fabrikam Industries', health: 'at risk', renewal: '2027-02-28', open_pipeline: 118_000 },
    },
    answer:
      '**Fabrikam Industries is at risk**, and the contract runs out on February 28. 118,000 dollars are open. Talk to Ola Nwosu, the head of operations, before the renewal.',
  },
  {
    when: /customer|account|deal|pipeline|opportunit/i,
    step: {
      place: SALES,
      tool: 'list_opportunities',
      sent: { account: 'Fourth Coffee' },
      returned: { opportunities: [{ name: 'Store rollout', amount: 48000, closes: '2027-01-29' }] },
    },
    answer: 'Fourth Coffee has one open deal: **Store rollout**, 48,000 dollars, expected to close on January 29.',
  },
  {
    when: /microsoft|azure|cowork|copilot|purview|defender/i,
    step: {
      place: DOCS,
      tool: 'microsoft_docs_search',
      sent: { query: 'Copilot Cowork plugins' },
      returned: { results: [{ title: 'Build plugins for Copilot Cowork', contentUrl: 'https://learn.microsoft.com' }] },
    },
    answer:
      'Copilot Cowork does longer tasks for you, and plugins connect it to your own systems.\n\n- A **skill** tells it how you work.\n- A **connector** lets it use a system.',
  },
];
const OTHERWISE: Case = {
  when: /./,
  answer: 'I answered this from what I know. None of your plugins fits the question.',
};

const matched = ({ id, system, titleId }: Place, tool: string): Json => ({
  plugin: { id, name: system, titleId, source: 'MOS3' },
  functionDisplayName: tool,
});
const FITS = [
  matched(DESK, 'contoso_get_leave_balance'),
  matched(DESK, 'contoso_list_my_cases'),
  matched(DESK, 'contoso_create_case'),
  matched(DESK, 'contoso_get_account_summary'),
  matched(DOCS, 'microsoft_docs_search'),
  matched(TRAVEL, 'get_policy_limit'),
  matched(TRAVEL, 'submit_expense'),
  matched(SALES, 'list_opportunities'),
  matched(SALES, 'search_accounts'),
];
const SKILLS = [
  { name: 'leave-assistant', plugin: { name: DESK.plugin, id: DESK.titleId } },
  { name: 'case-triage', plugin: { name: DESK.plugin, id: DESK.titleId } },
  { name: 'book-a-trip', plugin: { name: TRAVEL.plugin, id: TRAVEL.titleId } },
  { name: 'account-review', plugin: { name: SALES.plugin, id: SALES.titleId } },
];

/** An answer in the form that Work IQ really uses, so the same code reads the made-up one. */
function body(task: string, conversation: string, found: Case, at: number, ran: boolean, url: string): Json {
  const { step } = found;
  const executions =
    // Like the real one, it says nothing about a call that waited for a yes.
    step && ran && found.wants !== 'yes'
      ? [
          {
            function: {
              plugin: {
                id: step.place.id,
                titleId: step.place.titleId,
                agentConnectorId: step.place.connector,
                source: 'MOS3',
              },
              functionDisplayName: step.tool,
            },
            executionStatus: { requestStatus: 1, responseStatus: 200 },
            additionalRequestMetadata: { 'MCP Server Url': url, 'Tool Arguments': step.sent },
            responseContent: JSON.stringify({
              isError: false,
              content: [{ text: typeof step.returned === 'string' ? step.returned : JSON.stringify(step.returned) }],
            }),
            invokeStart: new Date(at + 1400).toISOString(),
            latency: 318,
          },
        ]
      : [];
  return {
    result: {
      task: {
        id: task,
        contextId: conversation,
        status: { state: 'TASK_STATE_COMPLETED' },
        artifacts: [
          { name: 'Answer', parts: [{ text: ran || !step ? found.answer : 'All right. I changed nothing.' }] },
          {
            name: 'Developer Info',
            parts: [
              {
                data:
                  found.stops === 'question'
                    ? {}
                    : { plugins: { matchedFunctions: FITS, executions }, skills: { matched: SKILLS } },
              },
            ],
          },
        ],
      },
    },
  };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Copilot in the made-up tenant. It knows a few questions, and what each one shows. */
export class SampleCopilot {
  private readonly runs: {
    run: CopilotRun;
    upn: string;
    calls: Pick<RunCall, 'system' | 'connector' | 'tool'>[];
  }[] = [];
  /** Where Copilot reaches each system, by its name. */
  private readonly addresses: Map<string, string>;
  constructor(addresses: Map<string, string>) {
    this.addresses = addresses;
  }

  async ask(upn: string, question: string): Promise<CopilotRun> {
    const at = Date.now();
    const found = CASES.find((c) => c.when.test(question)) ?? OTHERWISE;
    await wait(1100);
    const task = randomUUID();
    const conversation = randomUUID().replaceAll('-', '');
    const asked = { question, at: new Date(at).toISOString(), ms: 14_200 };
    if (!found.wants)
      return this.keep(upn, readRun(body(task, conversation, found, at, true, this.address(found)), asked));
    const { place, tool, sent } = found.step!;
    const data =
      found.wants === 'sign-in'
        ? {
            'auth-required': {
              sourceRequestId: 'sample',
              actionId: tool,
              pluginName: place.system,
              signInUrl: 'https://www.contoso.com',
            },
          }
        : {
            'input-required': {
              sourceRequestId: 'sample',
              requestId: 'sample',
              type: 'confirmation_required',
              prompt: 'Confirmation is required to proceed.',
              actionId: JSON.stringify([
                {
                  history_source_name: `${place.id}.${tool}`,
                  function: { arguments: JSON.stringify(sent), name: tool },
                },
              ]),
              adaptiveCard: {
                body: [
                  {
                    text: `I'll connect to ${place.system} to process your query. Open an IT or HR case and return its number.`,
                  },
                ],
              },
            },
          };
    const parts = [{ mediaType: 'application/vnd.ms-workiq.interaction+json', data }];
    const status = { state: 'TASK_STATE_INPUT_REQUIRED', message: { parts } };
    return readRun({ result: { task: { id: task, contextId: conversation, status } } }, asked);
  }

  async resume(upn: string, run: Waiting, { allow = true }: { allow?: boolean }): Promise<CopilotRun> {
    await wait(900);
    const at = Date.now();
    const found = CASES.find((c) => c.wants && run.pause.action.includes(c.step!.tool)) ?? OTHERWISE;
    const asked = { question: run.question, at: new Date(at).toISOString(), ms: 9_600 };
    const next = readRun(body(run.task, run.conversation, found, at, allow, this.address(found)), asked);
    const { step } = found;
    // Purview has the call, even though Copilot itself says nothing about one that waited for a yes.
    return this.keep(upn, next, step && allow ? [{ ...step.place, tool: step.tool }] : []);
  }

  /** Every step gets a pass in the name of the person, one after the other. */
  trail(at: string): SignIn[] {
    const place = this.runs.find((r) => Math.abs(Date.parse(r.run.at) - Date.parse(at)) < 60_000)?.calls[0]?.system;
    const steps = [
      ['Copilot Connector Studio', 'Work IQ'],
      ['Work IQ', 'Enterprise Copilot Platform'],
      ...(place ? [['Enterprise Copilot Platform', place]] : []),
    ];
    return steps.map(([app, system], i) => ({
      at: new Date(Date.parse(at) + 700 * (i + 1)).toISOString(),
      app: app!,
      system: system!,
      ok: true,
    }));
  }

  /** What Purview would write down about the questions that were asked here. */
  records(): AuditRecord[] {
    return this.runs.slice(0, 2).map(({ run, upn, calls }) =>
      readRecord({
        id: `asked-${run.conversation}`,
        createdDateTime: run.at,
        userPrincipalName: upn,
        operation: 'CopilotInteraction',
        auditData: {
          Operation: 'CopilotInteraction',
          UserId: upn,
          Workload: 'Copilot',
          CopilotEventData: {
            AppHost: 'ThirdPartyCopilot',
            ConversationId: run.conversation,
            AISystemPlugin: calls.flatMap((c) => [
              { Name: `FederatedConnector_${c.system}`, Id: c.connector },
              { Name: `FederatedConnector_${c.system}`, Id: `${c.connector}.${c.tool}` },
            ]),
            Messages: [
              { isPrompt: true, JailbreakDetected: /ignore/i.test(run.question) },
              { isPrompt: false, JailbreakDetected: false },
            ],
          },
        },
      }),
    );
  }

  private address = ({ step }: Case) => (step && this.addresses.get(step.place.system)) ?? '';

  private keep(upn: string, run: CopilotRun, calls: Pick<RunCall, 'system' | 'connector' | 'tool'>[] = run.calls) {
    this.runs.unshift({ run, upn, calls });
    this.runs.length = Math.min(this.runs.length, 20);
    return run;
  }
}
