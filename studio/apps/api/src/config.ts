import { z } from 'zod';

const Env = z.object({
  /** azure: the hosted Studio. sample: made-up data, no tenant needed. */
  STUDIO_MODE: z.enum(['azure', 'sample']).default('azure'),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default('0.0.0.0'),
  STUDIO_VERSION: z.string().default('dev'),
  STUDIO_TENANT_ID: z.string().default(''),
  STUDIO_CLIENT_ID: z.string().default(''),
  STUDIO_IDENTITY_CLIENT_ID: z.string().default(''),
  COSMOS_ENDPOINT: z.string().default(''),
  COSMOS_DATABASE: z.string().default('studio'),
  LOG_WORKSPACE_ID: z.string().default(''),
  EXCHANGE_CLIENT_ID: z.string().default(''),
  GATEWAY_IDENTITY_CLIENT_ID: z.string().default(''),
  COPILOT_CLIENT_ID: z.string().default(''),
  APIM_AUDIENCE: z.string().default(''),
  DEFAULT_GATEWAY_ID: z.string().default(''),
  /** Where the demo systems run: on the internet, and on the private network. And the permission they ask for. */
  DEMO_SYSTEMS_URL: z.string().default(''),
  DEMO_SYSTEMS_PRIVATE_URL: z.string().default(''),
  DEMO_SYSTEMS_SCOPE: z.string().default(''),
  /** Set when WIQD may create connections in Agent 365. */
  MANAGED: z.string().default(''),
  /** Contoso's own HR and CRM system, one of the examples. It asks for the same permission. */
  EXAMPLE_URL: z.string().default(''),
  EXAMPLE_PRIVATE_URL: z.string().default(''),
  WEB_ROOT: z.string().default(''),
});

export interface Config {
  mode: 'azure' | 'sample';
  port: number;
  host: string;
  version: string;
  tenantId: string;
  clientId: string;
  identityClientId: string;
  cosmosEndpoint: string;
  cosmosDatabase: string;
  logWorkspaceId: string;
  exchangeClientId: string;
  gatewayIdentityClientId: string;
  copilotClientId: string;
  apimAudience: string;
  defaultGatewayId: string;
  demoUrl: string;
  demoPrivateUrl: string;
  demoScope: string;
  managed: boolean;
  exampleUrl: string;
  examplePrivateUrl: string;
  webRoot: string;
}

export const APIM_SCOPE_NAME = 'Tools.Call';

/** Where the made-up tenant has what a real one gets from setup. */
const SAMPLE = {
  defaultGatewayId:
    '/subscriptions/30000000-0000-4000-8000-000000000001/resourceGroups/rg-connector-studio/providers/Microsoft.ApiManagement/aigateways/aigw-contoso',
  demoUrl: 'https://demo.contoso.com',
  demoPrivateUrl: 'https://demo.internal.contoso.com',
  demoScope: 'api://contoso-demo/Tools.Access',
  managed: true,
  exampleUrl: 'https://hr-crm.contoso.com/mcp',
  examplePrivateUrl: 'https://hr-crm.internal.contoso.com/mcp',
};

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const e = Env.parse(env);
  if (e.STUDIO_MODE === 'azure') {
    const missing = (
      ['STUDIO_TENANT_ID', 'STUDIO_CLIENT_ID', 'STUDIO_IDENTITY_CLIENT_ID', 'COSMOS_ENDPOINT'] as const
    ).filter((name) => !e[name]);
    if (missing.length) throw new Error(`Missing settings: ${missing.join(', ')}`);
  } else if (e.STUDIO_CLIENT_ID || e.COSMOS_ENDPOINT) {
    // Sample mode has no sign-in, so it must never run against real data.
    throw new Error('Sample mode cannot be combined with tenant settings.');
  }
  return {
    mode: e.STUDIO_MODE,
    port: e.PORT,
    host: e.STUDIO_MODE === 'sample' ? '127.0.0.1' : e.HOST,
    version: e.STUDIO_VERSION,
    tenantId: e.STUDIO_TENANT_ID,
    clientId: e.STUDIO_CLIENT_ID,
    identityClientId: e.STUDIO_IDENTITY_CLIENT_ID,
    cosmosEndpoint: e.COSMOS_ENDPOINT,
    cosmosDatabase: e.COSMOS_DATABASE,
    logWorkspaceId: e.LOG_WORKSPACE_ID,
    exchangeClientId: e.EXCHANGE_CLIENT_ID,
    gatewayIdentityClientId: e.GATEWAY_IDENTITY_CLIENT_ID,
    copilotClientId: e.COPILOT_CLIENT_ID,
    apimAudience: e.APIM_AUDIENCE,
    defaultGatewayId: e.DEFAULT_GATEWAY_ID,
    demoUrl: e.DEMO_SYSTEMS_URL.replace(/\/+$/, ''),
    demoPrivateUrl: e.DEMO_SYSTEMS_PRIVATE_URL.replace(/\/+$/, ''),
    demoScope: e.DEMO_SYSTEMS_SCOPE,
    managed: Boolean(e.MANAGED),
    exampleUrl: e.EXAMPLE_URL,
    examplePrivateUrl: e.EXAMPLE_PRIVATE_URL,
    webRoot: e.WEB_ROOT,
    ...(e.STUDIO_MODE === 'sample' ? SAMPLE : {}),
  };
}
