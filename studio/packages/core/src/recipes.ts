import type { PathId, Skill } from './model.ts';
import type { Vendor } from './paths.ts';

/*
 * Ready-made demos. Each one is a story that runs through several systems of the same made-up company, so its systems
 * agree with each other. What the questions and skills rely on is in demo-systems/src/demo_systems/world.py.
 */

/** One system of a demo, and how Copilot should reach it when nobody has connected it yet. */
export interface Part {
  /** A demo system such as "workday", or one of the examples. */
  system: string;
  /** "registered" stands for the AI Gateway, whether Agent 365 knows it already or not. */
  path: PathId;
  inside?: boolean;
  /** Set for API Management, instead of the AI Gateway. */
  apim?: boolean;
  /** Set for a gateway of another vendor, instead of the AI Gateway. */
  vendor?: Vendor | undefined;
  /** Set for a system that an administrator approves in Agent 365, instead of one that WIQD connects. */
  registered?: boolean;
  /** Set where the path is the point. Everywhere else, a connection on another path does as well. */
  exact?: boolean;
}

/** What tells one part from another in the same demo. Where the path is the point, that is "contoso/private". */
export function partKey({ system, path, inside, apim, vendor, registered, exact }: Part): string {
  if (!exact) return system;
  const microsoft = path === 'managed' || path === 'extended';
  const way = microsoft ? path : (vendor ?? (apim ? 'apim' : inside ? 'private' : ''));
  return [system, way, microsoft && registered ? 'registered' : ''].filter(Boolean).join('/');
}

export interface RecipePlugin {
  /** Microsoft 365 allows 30 characters. */
  name: string;
  summary: string;
  description: string;
  /** Parts that it can't do without, and those that it also uses when they are there. */
  needs: string[];
  likes: string[];
  /** Instructions for the whole story. "{workday}" stands for the name of that connection. */
  skills: Skill[];
  /** Whether it also brings the instructions that each system has of its own. */
  own: boolean;
  /** Questions about the plugin as a whole. */
  asks?: string[];
  /** The skill that takes the questions about a system, for each one that people can ask this plugin about. */
  handles?: Record<string, string>;
}

export interface Recipe {
  id: string;
  name: string;
  about: string;
  /** What it is about, for its icon. */
  area: string;
  parts: Part[];
  plugins: RecipePlugin[];
  /** Whether every demo system also gets a plugin of its own. */
  each: boolean;
  /** Things to ask, in the order of the demo, and the systems that the answer comes from. */
  asks: { text: string; uses: string[] }[];
}

const through = (...systems: string[]): Part[] => systems.map((system) => ({ system, path: 'registered' }));

/** A story with one plugin for all of its systems. */
const story = (
  r: Omit<Recipe, 'plugins' | 'each'> & { plugin: Pick<RecipePlugin, 'name' | 'summary'>; skill: Skill },
): Recipe => {
  const { plugin, skill, ...rest } = r;
  return {
    ...rest,
    each: false,
    plugins: [
      {
        ...plugin,
        description: `${r.about} A demo from Copilot Connector Studio. Every record in it is made up, and it has no link to the makers of these systems.`,
        needs: r.parts.map(partKey),
        likes: [],
        skills: [skill],
        own: true,
      },
    ],
  };
};

const STANDARD: Recipe = {
  id: 'standard',
  name: 'Standard demo',
  about: 'Every path from Copilot to a system, side by side: direct, through your gateway, through Microsoft, private.',
  area: 'Every path',
  parts: [
    { system: 'learn', path: 'direct', exact: true },
    { system: 'monday', path: 'direct', exact: true },
    { system: 'contoso', path: 'gateway', apim: true, exact: true },
    { system: 'salesforce', path: 'gateway', apim: true, exact: true },
    { system: 'hubspot', path: 'gateway', vendor: 'kong', exact: true },
    { system: 'contoso', path: 'registered', exact: true },
    { system: 'prices', path: 'registered', exact: true },
    { system: 'workday', path: 'registered', exact: true },
    { system: 'zendesk', path: 'registered', vendor: 'litellm', exact: true },
    { system: 'contoso', path: 'registered', inside: true, exact: true },
    { system: 's4hana', path: 'registered', inside: true, exact: true },
    { system: 'learn', path: 'managed', exact: true },
    { system: 'servicenow', path: 'managed', exact: true },
    { system: 'prices', path: 'managed', exact: true },
    { system: 'jira', path: 'managed', registered: true, exact: true },
    { system: 'workdays', path: 'managed', exact: true },
    { system: 'visit', path: 'managed', exact: true },
    { system: 'contoso', path: 'extended', exact: true },
    { system: 'successfactors', path: 'extended', exact: true },
    { system: 'netsuite', path: 'extended', registered: true, exact: true },
  ],
  asks: [
    { text: 'Compare the connections. Who did each system see, and where did the call come from?', uses: ['contoso'] },
    { text: 'How many leave days do I have left?', uses: ['contoso'] },
    { text: "What's waiting for me in Workday, and what should I look at first?", uses: ['workday'] },
    { text: 'When can we ship the Desk Dock again?', uses: ['s4hana'] },
    {
      text: 'Can I visit our customer in Seattle next Tuesday? Check my calendar and the weather there.',
      uses: ['visit'],
    },
    { text: "What's on my plate this week?", uses: ['monday'] },
  ],
  each: true,
  plugins: [
    {
      name: 'Contoso Employee Help',
      summary: 'Leave, cases, customers and Microsoft answers in one place.',
      description:
        'A sample plugin from Copilot Connector Studio. It looks up leave, raises cases, summarizes customer accounts and answers questions from Microsoft documentation. The business data is made up.',
      needs: ['learn', 'contoso'],
      likes: [],
      own: false,
      asks: [],
      handles: { contoso: 'employee-help', learn: 'microsoft-answers' },
      skills: [
        {
          name: 'employee-help',
          description:
            'Use when the user asks about their leave or holiday balance, their compliance cases, raising a case such as a gift or conflict of interest, or a customer account and its pipeline.',
          body: `Help the person with their own HR and compliance records, and with the customer accounts they look after. Everything comes from {contoso}.

## Leave

- Get the balance first. State the days remaining, then what is already booked.
- The person can't book leave through this plugin. If they ask, give them the balance and tell them to book it in the HR system.

## Cases

- List their open cases with the case number, title and status.
- Before you create a case, show the title, category, severity and description that you will send. Wait for the person to agree.
- After you create one, give them its number.

## Customer accounts

- Start with the account's health and renewal date, then the open pipeline, then recent activity.
- Accept a name or an account ID. If a name matches nothing, say so and ask for the ID.

## How to answer

- Lead with the answer, then the detail that supports it.
- Include record numbers, so the person can check them.
- If a tool finds nothing, say so. Don't fill the gap with a guess.
- If a tool is refused, explain that the organization controls access to it, and stop.`,
        },
        {
          name: 'microsoft-answers',
          description:
            'Use when the user asks how a Microsoft product, service or API works and wants an answer from official documentation.',
          body: `Answer from official Microsoft documentation, not from memory.

1. Search Microsoft Learn with the product name and the task, not the whole question.
2. If the passages don't settle it, fetch the most relevant page and read it.
3. Answer in a few sentences, then link to the page that you used.

If the documentation doesn't cover the question, say so and suggest what to search for next.`,
        },
      ],
    },
    {
      name: 'Contoso Connection Lab',
      summary: 'Compare every way to connect, side by side.',
      description:
        'A sample plugin from Copilot Connector Studio. It runs one harmless call on each path, and shows who each system saw and how the call arrived.',
      needs: ['learn', 'contoso'],
      likes: ['contoso/apim', 'contoso/private', 'contoso/extended', 'learn/managed'],
      own: false,
      asks: ['Compare the connections. Who did each system see, and where did the call come from?'],
      skills: [
        {
          name: 'compare-connections',
          description:
            'Use when the user asks to compare the connections, test every path, or show how Copilot reaches each system.',
          body: `Show the person how each connection reaches its system, using one harmless call for each.

## Run it

1. Call \`get_connection_evidence\` on {contoso}. This call goes through the organization's own Azure AI Gateway.
2. If {contoso/apim} is available, call \`get_connection_evidence\` there too. It goes through another gateway of the organization, Azure API Management, which Agent 365 doesn't know.
3. If {contoso/private} is available, call \`get_connection_evidence\` there as well. It goes through the AI Gateway to a system with no public address.
4. If {contoso/extended} is available, call \`get_connection_evidence\` there too. It reaches that private system from Cowork's environment, which is joined to the organization's network, so nothing faces the internet. If the first try fails, wait a minute and try once more, because Microsoft may still be starting it.
5. Search {learn} for "Copilot Cowork" with the direct connection.
6. If {learn/managed} is available, run the same search with it. Microsoft runs that connection.

Run them all, even if one fails.

## Show the result

Give one table with a row for each call: the connection, whether it worked, who the system saw, and the address that called it. For the Microsoft Learn searches, write "No sign-in" as the person.

Then say in one sentence what differs between the calls to {contoso}. An address that starts with 10. is a private one. Don't show IDs, tokens or full headers.`,
        },
      ],
    },
    {
      name: 'Azure prices (demo)',
      summary: 'Public prices of Azure, straight from a REST API.',
      description:
        'A sample plugin from Copilot Connector Studio. It looks up public retail prices of Azure services in a REST API that WIQD connected. Nobody had to build an MCP server for it.',
      needs: ['prices/managed'],
      likes: [],
      own: false,
      asks: [],
      handles: { prices: 'azure-prices' },
      skills: [
        {
          name: 'azure-prices',
          description:
            'Use when the user asks what an Azure service or a virtual machine costs, or wants to compare Azure prices between regions.',
          body: `Find public retail prices of Azure services. Everything comes from {prices/managed}.

1. Call \`search_prices\` with a filter on the service, the region and the kind of price. Example: serviceName eq 'Azure Container Apps' and armRegionName eq 'eastus2' and priceType eq 'Consumption'.
2. If it finds nothing, check how the service is spelled, because capital letters matter. Then try once more with \`contains(productName, '...')\`.

## How to answer

- Say the price, its unit, the region and the currency.
- If there are several prices, show them in a table, the cheapest first.
- Say that these are public prices, without anybody's own discounts.
- If nothing fits, say so. Don't answer from memory.`,
        },
      ],
    },
    {
      name: 'Working days (demo)',
      summary: 'Deadlines in working days, with a ready-made connector.',
      description:
        'A sample plugin from Copilot Connector Studio. It counts working days with a ready-made connector of Power Platform, which Microsoft runs in Agent 365. Nothing had to be built for it.',
      needs: ['workdays/managed'],
      likes: [],
      own: false,
      asks: [],
      handles: { workdays: 'count-working-days' },
      skills: [
        {
          name: 'count-working-days',
          description:
            'Use when the user asks which date is some working days away, how many working days lie between two dates, or whether a date is a working day.',
          body: `Count working days. Everything comes from {workdays/managed}.

## Choose the tool

- A date that is some working days after another one: \`DateInXWorkingDays\`, with the number as \`x_working_days\`.
- The working days between two dates: \`DateDifferenceCalculator\`, with \`start_date\` and \`end_date\`.
- The next working day after a date: \`NextWorkingDay\`, with 1 as \`x_working_days\`.
- Whether a date is a working day: \`IsTodayAWorkingDay\`.

## What every call needs

- Send "sk" as \`cf\`. The service wants this with every call.
- Send "1,2,3,4,5" as \`working_days\`. That means Monday to Friday. Change it when the person works on other days.
- Write dates like 2027-01-04.

## How to answer

- Lead with the date or the number, and name the day of the week.
- The service doesn't know public holidays. Say so when a deadline depends on it.`,
        },
      ],
    },
    {
      name: 'Contoso Visit Planner',
      summary: 'One small server, built from four systems without code.',
      description:
        'A sample plugin from Copilot Connector Studio. It prepares a customer visit with a server that was built in Agent 365 from MSN Weather, Microsoft Graph, Dataverse and the public price list of Azure.',
      needs: ['visit/managed'],
      likes: [],
      own: false,
      asks: ['Can I visit our customer in Seattle next Tuesday? Check my calendar and the weather there.'],
      handles: { visit: 'plan-a-visit' },
      skills: [
        {
          name: 'plan-a-visit',
          description:
            'Use when the user prepares a visit to a customer, asks whether they are free for it or what the weather is there, looks for a customer in Dataverse, or wants an email or an Azure price for it.',
          body: `Help the person prepare a visit to a customer. Everything comes from {visit/managed}.

## Prepare the visit

1. Find the customer with \`visit_customers\`. Send one SELECT statement on the table \`account\`, such as SELECT TOP 5 name, address1_city, telephone1, emailaddress1 FROM account WHERE address1_city = 'Seattle'.
2. See with \`visit_calendar\` whether the person is free. Ask for the whole day, with the time zone in both times. An empty list means that the day is free.
3. Get the weather for the customer's city with \`visit_weather_now\`. It knows how the weather is right now, not on another day. Say so.

## Write to somebody

- Show the recipient, the subject and the text first. Wait for the person to agree.
- Then save it with \`visit_draft_email\`. Say that it is a draft, and that nothing was sent.

## Answer questions about costs

- For the price of an Azure service, use \`visit_price_list\` with a filter on the service and the region.

## How to answer

- Lead with the answer, then the detail that supports it.
- If a tool finds nothing, say so. Don't fill the gap with a guess.
- If a tool says that there is no connection yet, give the person the link from its answer. They connect once.`,
        },
      ],
    },
  ],
};

const NEW_COLLEAGUE = story({
  id: 'new-colleague',
  name: 'A new colleague starts',
  about: 'Maya Fischer starts in Munich in two weeks. Four systems each know a part of what is still missing.',
  area: 'People and HR',
  parts: through('workday', 'servicenow', 'docusign', 'coupa'),
  asks: [
    {
      text: "Is everything ready for Maya Fischer's first day? Check every system.",
      uses: ['workday', 'servicenow', 'docusign', 'coupa'],
    },
    {
      text: 'What do I have to decide or sign today, so that she can start on time?',
      uses: ['workday', 'servicenow', 'docusign'],
    },
    { text: "Approve Maya's laptop, so that it arrives in time.", uses: ['servicenow'] },
    { text: 'Henrietta asked for a week off. Does anything speak against it?', uses: ['workday'] },
    { text: 'Order a phone with a plan for Maya. It has to be in Munich before she starts.', uses: ['coupa'] },
  ],
  plugin: {
    name: 'New colleague (demo)',
    summary: 'See what a new colleague still needs, in every system, and get it done.',
  },
  skill: {
    name: 'first-day-check',
    description:
      "Use when the user asks whether everything is ready for a new colleague, what a new hire still needs, or what they have to decide, sign or order before somebody's first day.",
    body: `Find out what a new colleague still needs, in every system that helps them start. Then help the person get it done.

## Look everywhere before you answer

Each system knows only its own part.

1. {workday}: call \`list_onboarding_tasks\`. It has the first day, what is still open, who has it, and whether that person is away.
2. {servicenow}: call \`get_request_details\` with the name of the new colleague. An item that waits for approval isn't on its way yet, so count its delivery time from today.
3. {docusign}: call \`get_action_required\`. Something may wait for the person's own signature.
4. {coupa}: call \`search_requisitions\` with the name of the new colleague. It shows what somebody asked for already.

## What to watch for

- A delivery that takes longer than the days that are left.
- Who is there on the first day? \`find_team_absence_calendar\` in {workday} shows it. A good buddy isn't on vacation that week.

## How to answer

- Start with one sentence: whether the colleague can start on time, and what decides it.
- Then one list, sorted by the day by which something has to happen. For each: what, who has it, by when, and in which system.
- Put what waits for the person themselves first, and offer to do it now.
- Before you approve, order or send anything, say exactly what will happen and wait for a yes.
- Nobody can sign through you. For a signature, ask the person to open the envelope in Docusign.`,
  },
});

const STUCK_INVOICE = story({
  id: 'stuck-invoice',
  name: 'An invoice is stuck',
  about: 'Litware wants its money, and SAP blocks the payment. Find out why, check the contract, and decide.',
  area: 'Finance and ERP',
  parts: [{ system: 's4hana', path: 'registered', inside: true }, ...through('coupa', 'docusign')],
  asks: [
    {
      text: "Litware's invoice LW-88213 isn't paid. Why, and should we pay it?",
      uses: ['s4hana', 'coupa', 'docusign'],
    },
    {
      text: 'What does our contract with Litware say about price increases and late deliveries?',
      uses: ['docusign'],
    },
    {
      text: 'What else waits for my approval, in SAP and in Coupa? Start with the most urgent.',
      uses: ['s4hana', 'coupa'],
    },
    {
      text: 'Which supplier contracts run out in the next 90 days, and by when do we have to decide?',
      uses: ['coupa', 'docusign'],
    },
    { text: 'Release the purchase order for the Room Bar 2 housings.', uses: ['s4hana'] },
  ],
  plugin: {
    name: 'Stuck invoice (demo)',
    summary: 'Find out why a supplier is not paid, check the contract, and decide.',
  },
  skill: {
    name: 'invoice-check',
    description:
      'Use when the user asks why a supplier or an invoice is not paid, whether a price increase is justified, or what waits for their approval in SAP and Coupa.',
    body: `Find out why an invoice isn't paid, and whether it should be. Then help the person decide.

## Look in all three systems

1. {s4hana}: call \`get_supplier_invoice\`. It compares the order, the goods receipt and the invoice, and says why the payment is blocked.
2. {coupa}: call \`get_invoice\`. Its comments say whether anybody agreed to the difference.
3. {docusign}: call \`get_agreement_details\` for the supplier. It has the terms about price increases, notice and late deliveries, and says which orders it covers.

## Help with the decision

- Compare the increase with what the contract allows, in percent and in money.
- Name both ways out: the supplier sends a credit, or the person accepts the price for this delivery.
- If they accept it, \`release_supplier_invoice\` in {s4hana} needs the reason in their own words. Never make one up.
- The same invoice waits in {coupa}. Once the person has decided, offer to do the same there, so that both systems agree.

## What waits for approval

Call \`get_my_inbox\` in {s4hana} and \`search_pending_approvals\` in {coupa}. A document can be in both. Count it once, and say so.

## How to answer

- Lead with the answer: pay it, or don't pay it yet, and the one reason that decides it.
- Then the facts in a short table: what was ordered, what was charged, what the contract allows. Name the system that each fact comes from.
- Keep every amount in its own currency.
- Before you release, approve or reject anything, name its number and amount and wait for a yes.`,
  },
});

const CUSTOMER_CALL = story({
  id: 'customer-call',
  name: 'Before the customer call',
  about: 'Graham Holt of City Power & Light expects a call. Sales, support, engineering and legal each know a part.',
  area: 'Sales and marketing',
  parts: through('salesforce', 'zendesk', 'jira', 'docusign'),
  asks: [
    {
      text: "I'm about to call Graham Holt at City Power & Light. What do I need to know?",
      uses: ['salesforce', 'zendesk', 'jira', 'docusign'],
    },
    {
      text: 'They still wait for our penetration test. What holds it up, and who can change that?',
      uses: ['jira', 'docusign', 'salesforce'],
    },
    { text: 'Remind Graham to sign the confidentiality agreement.', uses: ['docusign'] },
    { text: 'Answer his question about the ports of the Room Bar. Look in our help center first.', uses: ['zendesk'] },
    { text: 'Log my call with Graham: he can wait one more week for the report.', uses: ['salesforce'] },
  ],
  plugin: {
    name: 'Customer call (demo)',
    summary: 'Everything that you need to know before you talk to a customer.',
  },
  skill: {
    name: 'customer-briefing',
    description:
      'Use when the user is about to call, meet or write to a customer and wants to know what is going on, what the customer waits for, or what holds up a deal.',
    body: `Prepare the person for a conversation with a customer. Sales, support, engineering and legal each see only a part, so collect all of them.

## Collect

1. {salesforce}: call \`get_account_briefing\`. It has the next meeting, the open deal, tasks and cases.
2. {zendesk}: call \`list_organization_tickets\`. Look for answers that are late.
3. {jira}: call \`search_jira_issues\` with the customer's name, then \`get_jira_issue\` for whatever blocks it.
4. {docusign}: call \`get_envelopes\` with the customer's name, then \`get_envelope\` for what isn't signed yet.

## Find the knot

Often one thing holds up all the others. Follow what waits for what, from system to system, until you reach a person. Say who that is. If two people have to act, name both.

## How to answer

- First the situation in two sentences: what the customer wants, and what is in the way.
- Then at most five points for the conversation, the most important first. Say it openly when we are late with something.
- End with what the person can do before the call, and offer to do it.
- What {jira} says is for colleagues. Mark what the customer shouldn't hear.
- Before you answer a ticket, send a reminder or log a call, show the words and wait for a yes.`,
  },
});

const PRODUCT_LAUNCH = story({
  id: 'product-launch',
  name: 'A product goes on sale',
  about:
    'The Room Bar 2 has a date. The plan, the software, the parts and a small courier bill decide whether it holds.',
  area: 'Projects and teamwork',
  parts: [...through('monday', 'jira', 'coupa'), { system: 's4hana', path: 'registered', inside: true }],
  asks: [
    {
      text: 'Can the Room Bar 2 still go on sale on time? Check the plan, the software and the parts.',
      uses: ['monday', 'jira', 's4hana'],
    },
    { text: 'What can I approve today to keep the launch on track?', uses: ['coupa', 's4hana'] },
    {
      text: 'Approve the courier for the certification samples, and tell the team on the launch board.',
      uses: ['coupa', 'monday'],
    },
    { text: 'What still blocks the release candidate, and who works on it?', uses: ['jira'] },
    { text: 'We are 48 speaker drivers short. Ask for 100 more, here in four weeks.', uses: ['s4hana'] },
  ],
  plugin: {
    name: 'Product launch (demo)',
    summary: 'See whether a launch is on track, and what you can do about it today.',
  },
  skill: {
    name: 'launch-check',
    description:
      'Use when the user asks whether a product launch is on track, what is stuck or late, whether software and parts are ready, or what they can approve to keep the date.',
    body: `Say whether a product can go on sale on time, and what somebody has to do today to keep the date.

## Look at the plan, the software, the parts and the money

1. {monday}: call \`get_board_summary\` for the launch board, then \`get_item\` for everything that is stuck. The updates say why.
2. {jira}: call \`get_jira_project_versions\` for the firmware, then \`get_jira_issue\` for what blocks the release candidate.
3. {s4hana}: call \`get_material_stock\` with the name of the product. While an order isn't released, its parts aren't on their way.
4. {coupa}: call \`search_pending_approvals\`. A small request that nobody approved can hold up a whole launch.

## Connect the dots

What is stuck in one system often waits for a decision in another one. Look for the same supplier, parcel or part in both, and say so.

## How to answer

- Lead with the date, and whether it holds.
- Then what endangers it, the most urgent first: what, why, who decides, and by when.
- Put what waits for the person themselves at the top, and offer to do it now.
- Before you approve or release something, name its number and amount and wait for a yes.
- Afterwards, offer to tell the team with \`create_update\` on the item that was stuck.`,
  },
});

const OFFICE_MOVE = story({
  id: 'office-move',
  name: 'An office moves',
  about:
    'The London office moves over one weekend. One system calls the date confirmed. Others still wait for a signature and for insurance.',
  area: 'Service and support',
  parts: through('asana', 'servicenow', 'coupa', 'docusign'),
  asks: [
    {
      text: 'Is the London move on track? Check the plan, the network, the movers and the contract.',
      uses: ['asana', 'servicenow', 'coupa', 'docusign'],
    },
    { text: 'Is the network change for the move safe to approve?', uses: ['servicenow'] },
    { text: 'Are our movers insured on that weekend, and who still has to sign?', uses: ['coupa', 'docusign'] },
    { text: 'What does the move cost, and does that fit the budget?', uses: ['coupa'] },
    { text: 'What is late or blocked, and who has it?', uses: ['asana'] },
  ],
  plugin: {
    name: 'Office move (demo)',
    summary: 'See whether an office move is planned, booked, insured and approved.',
  },
  skill: {
    name: 'move-check',
    description:
      'Use when the user asks whether an office move is on track, whether movers, network and insurance are ready, what is late or blocked, or what they should approve for the move.',
    body: `Say whether an office move is on track, and what still has to be booked, insured, signed or approved.

## Look at the plan, the network, the movers and the contract

1. {asana}: call \`search_tasks\` with the place as the project and \`stuck_only\`. It has what is late and what waits for something else.
2. {servicenow}: call \`query_change_requests\`. Read the work notes, because one change can wait for another.
3. {coupa}: call \`search_requisitions\` for the movers, then \`get_requisition\`. Its warnings name the risks with the supplier and what it does to the budget.
4. {docusign}: call \`get_envelopes\` for the moving contract, then \`get_envelope\`. It says who has it now, and since when.

## Connect the dots

- What one system calls confirmed may still wait for a signature or an approval in another one.
- Insurance has to last until after the move. Compare the dates.
- Say where two systems disagree, and which one is newer.

## How to answer

- Lead with the date of the move, and whether it holds.
- Then what endangers it, the most urgent first: what, who has it, and by when.
- Before the person approves something, name the risks. Then wait for a yes.
- Keep every amount in its own currency.`,
  },
});

const SMALL_COMPANY = story({
  id: 'small-company',
  name: "A small company's day",
  about: 'A web shop, its books, its customers and its team. For companies that have no large systems at all.',
  area: 'Commerce and logistics',
  parts: through('shopify', 'quickbooks', 'hubspot', 'bamboohr'),
  asks: [
    {
      text: 'What needs my attention today, in the shop, the books and the team?',
      uses: ['shopify', 'quickbooks', 'bamboohr'],
    },
    {
      text: 'We have only 38 Desk Docks left. Who should get them, and who still owes us money?',
      uses: ['shopify', 'quickbooks'],
    },
    { text: 'Send Fourth Coffee their order. The tracking number is CM4471093218.', uses: ['shopify'] },
    { text: "Send Margie's Travel a friendly reminder for their invoice.", uses: ['quickbooks'] },
    { text: 'Which new leads has nobody called yet?', uses: ['hubspot'] },
  ],
  plugin: {
    name: 'Small company (demo)',
    summary: 'Sell, ship, get paid and look after the team, all in one conversation.',
  },
  skill: {
    name: 'shop-day',
    description:
      'Use when the user asks what needs their attention today, which orders or customers come first, who owes money, or how the shop, the books and the team are doing.',
    body: `Help the person run a small company: sell, ship, get paid, and look after the team.

## Start of the day

1. {shopify}: call \`get_store_overview\`. It has questions from colleagues, and which orders can and can't ship.
2. {quickbooks}: call \`get_business_overview\`. It has the money in the bank, overdue invoices and bills that are due.
3. {bamboohr}: call \`get_whats_happening\`. It says who is out, and what waits for the person.
4. {hubspot}: call \`get_user_details\` for tasks and deals, when they ask about customers or leads.

## When there isn't enough for everybody

Compare the orders in {shopify} with what the same customer still owes in {quickbooks}. Suggest an order: first whoever has paid and waited longest. Say who has to wait, and until when. The person decides.

## How to answer

- Lead with the one thing that can't wait, then at most five more, each with a name and an amount or a date.
- Add up money only within one system, and only in one currency.
- Before you ship, refund, remind or write to anybody, say exactly what will happen and wait for a yes.`,
  },
});

/** In the order in which people should see them. */
export const RECIPES: Recipe[] = [
  STANDARD,
  NEW_COLLEAGUE,
  STUCK_INVOICE,
  CUSTOMER_CALL,
  PRODUCT_LAUNCH,
  OFFICE_MOVE,
  SMALL_COMPANY,
];

export const recipeOf = (id: string): Recipe | undefined => RECIPES.find((r) => r.id === id);
