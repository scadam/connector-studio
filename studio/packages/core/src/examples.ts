import { asideOf } from './facts.ts';
import type { DataClass } from './model.ts';
import type { DemoWay } from './demos.ts';

/*
 * Three systems of the standard demo that aren't stand-ins for a product: Contoso's own HR and CRM system, which setup
 * runs, and two that Microsoft offers to everybody. Together they show every path, and what a gateway makes of an API.
 */

export interface Example {
  id: 'contoso' | 'learn' | 'prices';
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
  /** A harmless call that proves the whole route. */
  proof: { text: string; tool: string; args: Record<string, unknown> };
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
  },
];

/** Where the Studio itself keeps the description of the prices API, because Microsoft doesn't publish one. */
export const PRICES_SPEC = '/examples/azure-prices.json';

export const exampleOf = (id: string): Example | undefined => EXAMPLES.find((e) => e.id === id);

/** Which of the three an address leads to. Empty for every other one. */
export function exampleAt(url: string): Example['id'] | '' {
  if (!URL.canParse(url)) return '';
  const { hostname } = new URL(url);
  // The name that setup gives it, and the one in the made-up tenant.
  if (/^(ca-contoso-hr-and-crm(-private)?|hr-crm)\./.test(hostname)) return 'contoso';
  return EXAMPLES.find((e) => e.url && new URL(e.url).hostname === hostname)?.id ?? '';
}

export function exampleName({ name }: Pick<Example, 'name'>, way: DemoWay, apim = false): string {
  const aside = apim ? 'via API Management' : way.path === 'direct' ? '' : asideOf(way.path, way.inside ?? false);
  return aside ? `${name} (${aside})` : name;
}
