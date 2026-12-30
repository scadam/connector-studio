import type { Vendor } from '@studio/core';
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
  /** Keeps WIQD's sign-in, the only secret that the Studio has. */
  VAULT_URL: z.string().default(''),
  /** WIQD itself, which is part of the image, and its version. */
  WIQD_PATH: z.string().default('/app/wiqd/node_modules/@microsoft/wiqd/bin/wiqd.js'),
  WIQD_VERSION: z.string().default('1.4.0'),
  LOG_WORKSPACE_ID: z.string().default(''),
  EXCHANGE_CLIENT_ID: z.string().default(''),
  GATEWAY_IDENTITY_CLIENT_ID: z.string().default(''),
  COPILOT_CLIENT_ID: z.string().default(''),
  DEFAULT_GATEWAY_ID: z.string().default(''),
  /** The enterprise policy that joins this tenant's network to Cowork's environment, and that environment. */
  EXTENSION_POLICY_ID: z.string().default(''),
  COWORK_ENVIRONMENT_ID: z.string().default(''),
  COWORK_REGION: z.string().default(''),
  /** Where the demo systems run: on the internet, and on the private network. And the permission they ask for. */
  DEMO_SYSTEMS_URL: z.string().default(''),
  DEMO_SYSTEMS_PRIVATE_URL: z.string().default(''),
  DEMO_SYSTEMS_SCOPE: z.string().default(''),
  /** Two gateways of other vendors in front of the demo systems. */
  KONG_URL: z.string().default(''),
  LITELLM_URL: z.string().default(''),
  /** Set when WIQD may create connections that Microsoft runs. */
  MANAGED: z.string().default(''),
  /** The environment of Power Platform in which the Studio builds servers. Empty when it may not use Agent 365. */
  AGENT_ENVIRONMENT_ID: z.string().default(''),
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
  vaultUrl: string;
  wiqdPath: string;
  wiqdVersion: string;
  logWorkspaceId: string;
  exchangeClientId: string;
  gatewayIdentityClientId: string;
  copilotClientId: string;
  defaultGatewayId: string;
  extensionPolicyId: string;
  coworkEnvironmentId: string;
  coworkRegion: string;
  demoUrl: string;
  demoPrivateUrl: string;
  demoScope: string;
  /** Where the gateways of other vendors run that setup put in front of the demo systems. */
  vendorUrls: Partial<Record<Vendor, string>>;
  managed: boolean;
  agentEnvironmentId: string;
  exampleUrl: string;
  examplePrivateUrl: string;
  webRoot: string;
}

/** The permission to call tools on API Management. Copilot and the Studio ask for it at the app of the gateway. */
export const APIM_SCOPE_NAME = 'Tools.Call';
export const apimScope = ({ exchangeClientId }: Pick<Config, 'exchangeClientId'>) =>
  exchangeClientId ? `api://${exchangeClientId}/${APIM_SCOPE_NAME}` : '';

/** Where the made-up tenant has what a real one gets from setup. */
const SAMPLE = {
  defaultGatewayId:
    '/subscriptions/30000000-0000-4000-8000-000000000001/resourceGroups/rg-connector-studio/providers/Microsoft.ApiManagement/aigateways/aigw-contoso',
  exchangeClientId: '30000000-0000-4000-8000-00000000000b',
  coworkEnvironmentId: 'sample',
  coworkRegion: 'westus',
  demoUrl: 'https://demo.contoso.com',
  demoPrivateUrl: 'https://demo.internal.contoso.com',
  demoScope: 'api://contoso-demo/Tools.Access',
  vendorUrls: { kong: 'https://kong.contoso.com', litellm: 'https://litellm.contoso.com' },
  managed: true,
  agentEnvironmentId: 'Default-sample',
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
    vaultUrl: e.VAULT_URL.replace(/\/+$/, ''),
    wiqdPath: e.WIQD_PATH,
    wiqdVersion: e.WIQD_VERSION,
    logWorkspaceId: e.LOG_WORKSPACE_ID,
    exchangeClientId: e.EXCHANGE_CLIENT_ID,
    gatewayIdentityClientId: e.GATEWAY_IDENTITY_CLIENT_ID,
    copilotClientId: e.COPILOT_CLIENT_ID,
    defaultGatewayId: e.DEFAULT_GATEWAY_ID,
    extensionPolicyId: e.EXTENSION_POLICY_ID,
    coworkEnvironmentId: e.COWORK_ENVIRONMENT_ID,
    coworkRegion: e.COWORK_REGION,
    demoUrl: e.DEMO_SYSTEMS_URL.replace(/\/+$/, ''),
    demoPrivateUrl: e.DEMO_SYSTEMS_PRIVATE_URL.replace(/\/+$/, ''),
    demoScope: e.DEMO_SYSTEMS_SCOPE,
    vendorUrls: {
      ...(e.KONG_URL ? { kong: e.KONG_URL.replace(/\/+$/, '') } : {}),
      ...(e.LITELLM_URL ? { litellm: e.LITELLM_URL.replace(/\/+$/, '') } : {}),
    },
    managed: Boolean(e.MANAGED),
    agentEnvironmentId: e.AGENT_ENVIRONMENT_ID,
    exampleUrl: e.EXAMPLE_URL,
    examplePrivateUrl: e.EXAMPLE_PRIVATE_URL,
    webRoot: e.WEB_ROOT,
    ...(e.STUDIO_MODE === 'sample' ? SAMPLE : {}),
  };
}
