import { asideOf } from './facts.ts';
import type { Access, DataClass, Piece } from './model.ts';
import type { DemoWay } from './demos.ts';
import { nameInAgent365 } from './paths.ts';

/*
 * Systems of the standard demo that aren't stand-ins for a product: Contoso's own HR and CRM system, which setup runs,
 * two that Microsoft offers to everybody, and two that only exist at Microsoft's own gateway. Together they show every
 * path, and every way to it.
 */

/** A tool of a server that is built in Agent 365: what it is for, and the action of a piece behind it. */
export interface Chosen {
  name: string;
  title: string;
  description: string;
  access: Access;
  /** The piece, then what Microsoft calls the action: "weather/CurrentWeather". */
  from: string;
}

export interface Example {
  id: 'contoso' | 'learn' | 'prices' | 'workdays' | 'visit';
  name: string;
  publisher: string;
  kind: 'mcp' | 'openapi';
  /** Where it is. Empty for the one that setup runs, because every tenant has its own. */
  url: string;
  signIn: 'none' | 'entra';
  dataClass: DataClass;
  about: string;
  purpose: string;
  /** What the gateway puts in front of each tool's name. */
  namespace: string;
  /** Tools to switch on besides the ones that only read. */
  also: string[];
  /** The connector behind a ready-made server, or everything that a server is built from. */
  builtFrom?: Piece[];
  /** The tools of a server that has to be built first. */
  tools?: Chosen[];
  /** A harmless call that proves the whole route. */
  proof: { text: string; tool: string; args: Record<string, unknown> };
  /** What else people can ask it. */
  more: { text: string; tool: string }[];
}

export const EXAMPLES: Example[] = [
  {
    id: 'contoso',
    name: 'Contoso HR and CRM',
    publisher: 'Contoso',
    kind: 'mcp',
    url: '',
    signIn: 'entra',
    dataClass: 'confidential',
    about: "Looks up and changes an employee's leave, cases and customer accounts. A demo with made-up data.",
    purpose: 'Lets people check leave, raise cases and prepare for customer meetings.',
    namespace: 'contoso',
    // Booking leave stays off, so there is something for the gateway to refuse in a demo.
    also: ['create_case'],
    proof: { text: 'How many leave days do I have left?', tool: 'get_leave_balance', args: {} },
    more: [
      { text: 'Which of my cases are still open?', tool: 'list_my_cases' },
      { text: 'Brief me on Fabrikam Industries before my meeting.', tool: 'get_account_summary' },
      { text: 'Raise a case: a supplier sent me a gift worth 80 dollars.', tool: 'create_case' },
    ],
  },
  {
    id: 'learn',
    name: 'Microsoft Learn',
    publisher: 'Microsoft',
    kind: 'mcp',
    url: 'https://learn.microsoft.com/api/mcp',
    signIn: 'none',
    dataClass: 'public',
    about: 'Searches official Microsoft documentation and returns the passages that answer a question.',
    purpose: 'Gives people answers from official Microsoft documentation.',
    namespace: 'learn',
    also: [],
    proof: {
      text: 'What is Copilot Cowork?',
      tool: 'microsoft_docs_search',
      args: { query: 'What is Copilot Cowork?' },
    },
    more: [{ text: 'How do I add a custom domain to Azure Container Apps?', tool: 'microsoft_docs_search' }],
  },
  {
    id: 'prices',
    name: 'Azure prices',
    publisher: 'Microsoft',
    kind: 'openapi',
    url: 'https://prices.azure.com/api/retail',
    signIn: 'none',
    dataClass: 'public',
    about: 'Finds public retail prices for Azure services in any region and currency.',
    purpose: 'Helps teams estimate what an Azure service costs.',
    namespace: 'prices',
    also: [],
    proof: {
      text: 'What does Azure Container Apps cost in East US 2?',
      tool: 'search_prices',
      args: {
        $filter: "serviceName eq 'Azure Container Apps' and armRegionName eq 'eastus2' and priceType eq 'Consumption'",
      },
    },
    more: [
      { text: 'What do the first million requests to Azure Functions cost in West Europe?', tool: 'search_prices' },
    ],
  },
  {
    id: 'workdays',
    name: 'Working days',
    publisher: 'Tweed Technology',
    kind: 'mcp',
    url: 'https://agent365.svc.cloud.microsoft/agents/servers/mcp_CalculateWorkingDayServer',
    signIn: 'entra',
    dataClass: 'public',
    about: 'Counts working days, and finds the one that a deadline falls on. A ready-made connector of Power Platform.',
    purpose: 'Helps teams plan deadlines.',
    namespace: 'workdays',
    also: [],
    builtFrom: [
      {
        id: 'workdays',
        kind: 'connector',
        name: 'Calculate Working Day',
        ref: 'shared_calculateworkingday',
        accounts: ['none'],
      },
    ],
    // They only calculate, but the connector doesn't say so. Without this, they would all start switched off.
    tools: [
      {
        name: 'DateInXWorkingDays',
        title: 'Date in X working days',
        description: 'Finds the date that is some working days after another one.',
        access: 'read',
        from: 'workdays/DateInXWorkingDays',
      },
      {
        name: 'NextWorkingDay',
        title: 'Next working day',
        description: 'Finds the next working day after a date.',
        access: 'read',
        from: 'workdays/NextWorkingDay',
      },
      {
        name: 'DateDifferenceCalculator',
        title: 'Working days between two dates',
        description: 'Counts the working days between two dates.',
        access: 'read',
        from: 'workdays/DateDifferenceCalculator',
      },
      {
        name: 'IsTodayAWorkingDay',
        title: 'Is today a working day?',
        description: 'Says whether today is a working day.',
        access: 'read',
        from: 'workdays/IsTodayAWorkingDay',
      },
    ],
    proof: {
      text: 'Which date is ten working days after January 4, 2027?',
      tool: 'DateInXWorkingDays',
      args: { cf: 'sk', date: '2027-01-04', working_days: '1,2,3,4,5', x_working_days: 10 },
    },
    more: [
      {
        text: 'How many working days are there between January 4 and January 29, 2027?',
        tool: 'DateDifferenceCalculator',
      },
    ],
  },
  {
    id: 'visit',
    name: 'Customer visit helper',
    publisher: 'Contoso',
    kind: 'mcp',
    // Every tenant builds its own.
    url: '',
    signIn: 'entra',
    dataClass: 'general',
    about:
      'Prepares a visit: the customers in Dataverse, your calendar, the weather there, a draft email and Azure prices. One small server, built from four systems without code.',
    purpose: 'Shows one server that was built from four systems without code.',
    namespace: 'visit',
    also: [],
    builtFrom: [
      { id: 'weather', kind: 'connector', name: 'MSN Weather', ref: 'shared_msnweather', accounts: ['none'] },
      { id: 'graph', kind: 'graph', name: 'Microsoft Graph', ref: '', accounts: ['work'] },
      { id: 'dataverse', kind: 'dataverse', name: 'Dataverse', ref: '', accounts: ['work'] },
      { id: 'prices', kind: 'api', name: 'Azure prices', ref: '/examples/azure-prices.json', accounts: ['none'] },
    ],
    tools: [
      {
        name: 'visit_weather_now',
        title: 'Weather at the customer',
        description:
          'Gets the current weather for a place, such as "Seattle, WA". Set units to Imperial for Fahrenheit, or to Metric for Celsius.',
        access: 'read',
        from: 'weather/CurrentWeather',
      },
      {
        name: 'visit_customers',
        title: 'Find customers',
        description:
          "Reads customers from Dataverse with one SELECT statement. Example: SELECT TOP 5 name, address1_city, telephone1, emailaddress1 FROM account WHERE address1_city = 'Seattle'",
        access: 'read',
        from: 'dataverse/McpExecuteSqlQuery',
      },
      {
        name: 'visit_calendar',
        title: 'My calendar',
        description:
          'Lists the meetings of the person who asks, between two times. Write both with the time zone, such as 2027-01-05T00:00:00-08:00. An empty list means that the person is free.',
        access: 'read',
        from: 'graph/graph.listCalendarView',
      },
      {
        name: 'visit_draft_email',
        title: 'Draft an email',
        description: 'Saves a draft email in the mailbox of the person who asks. It sends nothing.',
        access: 'write',
        from: 'graph/graph.mail.createMessage',
      },
      {
        name: 'visit_price_list',
        title: 'Azure prices',
        description:
          "Finds public retail prices of Azure services. Example filter: serviceName eq 'Azure Container Apps' and armRegionName eq 'eastus2'",
        access: 'read',
        from: 'prices/search_prices',
      },
    ],
    proof: {
      text: 'What is the weather in Seattle right now?',
      tool: 'visit_weather_now',
      args: { Location: 'Seattle, WA', units: 'Imperial' },
    },
    more: [
      { text: 'Which customers do we have in Dataverse, and where are they?', tool: 'visit_customers' },
      { text: 'Am I free next Tuesday for a visit to Fourth Coffee?', tool: 'visit_calendar' },
      { text: 'Draft an email to Fourth Coffee: I would like to visit them next Tuesday.', tool: 'visit_draft_email' },
    ],
  },
];

/** The examples that exist at Microsoft's own gateway only, so no other path leads to them. */
export const onlyAtMicrosoft = (id: string): boolean => Boolean(exampleOf(id)?.builtFrom);

/** Where the Studio itself keeps the description of the prices API, because Microsoft doesn't publish one. */
export const PRICES_SPEC = '/examples/azure-prices.json';

export const exampleOf = (id: string): Example | undefined => EXAMPLES.find((e) => e.id === id);

/** Which of them an address leads to. Empty for every other one. */
export function exampleAt(url: string): Example['id'] | '' {
  if (!URL.canParse(url)) return '';
  const server = nameInAgent365(url);
  if (server) {
    if (server.startsWith('new_studio_customer_visit_helper')) return 'visit';
    return EXAMPLES.find((e) => e.url && nameInAgent365(e.url) === server)?.id ?? '';
  }
  const { hostname } = new URL(url);
  // The name that setup gives it, and the one in the made-up tenant.
  if (/^(ca-contoso-hr-and-crm(-private)?|hr-crm)\./.test(hostname)) return 'contoso';
  return EXAMPLES.find((e) => e.url && new URL(e.url).hostname === hostname)?.id ?? '';
}

export function exampleName({ name, builtFrom }: Pick<Example, 'name' | 'builtFrom'>, way: DemoWay): string {
  // Where only one path leads to it, the path is no news.
  const aside = way.path === 'direct' || builtFrom ? '' : asideOf(way);
  return aside ? `${name} (${aside})` : name;
}
