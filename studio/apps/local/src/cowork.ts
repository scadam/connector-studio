import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ARM, type Azure, AzureError } from './azure.ts';
import { deploy, type Extension, groupId } from './deploy.ts';
import { type Choice, REPOSITORY, STUDIO } from './home.ts';
import { patiently, readJson, run, SetupError } from './shell.ts';
import { findPwsh } from './tools.ts';

/** Microsoft's admin module for Cowork's own environment. It isn't published, so this repository never holds it. */
const MODULE = join(REPOSITORY, 'vendor', 'M365CoworkAdmin.psm1');
const WRAPPER = join(STUDIO, 'infra', 'cowork-environment.ps1');
const POWER = 'https://service.powerapps.com';
const POLICIES = '2020-10-30-preview';
const NETWORKS = '2024-05-01';
const ZONES = '2020-06-01';

/** The subnet that holds the private system. See base.bicep. */
const SYSTEM_SUBNET = '10.50.1.0/26';

/** Azure regions in which a network can join an environment, by geography. From Microsoft's list of supported regions. */
const REGIONS: Record<string, string[]> = {
  asia: ['eastasia', 'southeastasia'],
  australia: ['australiaeast', 'australiasoutheast'],
  canada: ['canadacentral', 'canadaeast'],
  europe: ['westeurope', 'northeurope'],
  france: ['francecentral', 'francesouth'],
  germany: ['germanywestcentral', 'germanynorth'],
  india: ['centralindia', 'southindia'],
  italy: ['italynorth'],
  japan: ['japaneast', 'japanwest'],
  korea: ['koreacentral', 'koreasouth'],
  norway: ['norwayeast', 'norwaywest'],
  singapore: ['southeastasia'],
  southafrica: ['southafricanorth', 'southafricawest'],
  southamerica: ['brazilsouth', 'brazilsoutheast'],
  sweden: ['swedencentral'],
  switzerland: ['switzerlandnorth', 'switzerlandwest'],
  unitedarabemirates: ['uaenorth', 'uaecentral'],
  unitedkingdom: ['uksouth', 'ukwest'],
  unitedstates: ['eastus', 'westus'],
};
/** A policy calls these geographies by a shorter name than an environment does. */
const SHORT: Record<string, string> = { southamerica: 'brazil', unitedarabemirates: 'uae', unitedkingdom: 'uk' };

/** What this PC lacks to join Cowork's environment to a network. Empty when it can. vendor/README.md says how to get it. */
export function missingForExtended(): string {
  if (!existsSync(MODULE)) return 'a module from Microsoft';
  return findPwsh() ? '' : 'PowerShell 7 on this PC';
}

interface Environment {
  id: string;
  geo: string;
  /** Azure region that it runs in. */
  region: string;
  status: string;
  /** The network policy that it is joined to. Empty when there is none. */
  policyId: string;
}

interface Answer {
  error: string;
  environments: Environment[];
  outcome: { Action: string; Result: string; Detail: string | null; Hint: string | null }[];
}

/** Has Microsoft's module do one thing, with the sign-in that setup already has. */
async function cowork(
  azure: Azure,
  action: 'read' | 'join' | 'leave',
  more: { environmentId?: string; policyId?: string } = {},
): Promise<Environment> {
  const pwsh = findPwsh();
  const missing = missingForExtended();
  if (!pwsh || missing) throw new SetupError(`Joining Cowork's environment needs ${missing}.`, 'See vendor/README.md.');
  const args = ['-Action', action, '-TenantId', azure.tenantId, '-Module', MODULE];
  if (more.environmentId) args.push('-EnvironmentId', more.environmentId);
  if (more.policyId) args.push('-PolicyId', more.policyId);
  const { out, err } = await run(pwsh, ['-File', WRAPPER, ...args], {
    env: {
      STUDIO_POWER_TOKEN: await azure.token(`${POWER}/.default`),
      STUDIO_ARM_TOKEN: await azure.token(`${ARM}/.default`),
    },
    timeoutMs: 1_200_000,
  });
  const answer = readJson<Answer>(out);
  if (!answer) throw new SetupError(`Microsoft's admin module stopped. ${err.trim().slice(-300)}`);
  if (answer.error) throw new SetupError(answer.error.slice(0, 600));
  const failed = answer.outcome.find((o) => o.Action === 'Failed' || o.Action === 'Conflict');
  if (failed) throw new SetupError([failed.Result, failed.Detail, failed.Hint].filter(Boolean).join(' ').slice(0, 600));
  // A tenant with several has one for each geography. The one that is joined already comes first.
  const found = answer.environments.find((e) => e.policyId) ?? answer.environments[0];
  if (!found) {
    throw new SetupError('This tenant has no Cowork environment yet.', 'Open Cowork once as any user, then try again.');
  }
  return found;
}

const nameOf = (id: string) => id.split('/').at(-1) ?? '';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ownNetwork = (choice: Choice, suffix: string) =>
  `${groupId(choice)}/providers/Microsoft.Network/virtualNetworks/vnet-studio-${suffix}`;
const ownPolicy = (choice: Choice, suffix: string) =>
  `${groupId(choice)}/providers/Microsoft.PowerPlatform/enterprisePolicies/ep-studio-${suffix}`;

/**
 * Makes the network that holds the private system reach into Cowork's own environment. An environment can be joined to
 * one policy only. So when the tenant has one already, its networks are connected to the Studio's, and nothing that
 * exists is changed. Otherwise setup makes the networks and the policy.
 */
export async function extend(
  azure: Azure,
  choice: Choice,
  suffix: string,
  options: { tags: Record<string, string>; zone: string },
  say: (detail: string) => void,
): Promise<Extension> {
  say("Reading Cowork's environment");
  const environment = await cowork(azure, 'read');
  let { policyId } = environment;
  if (!policyId) {
    const regions = REGIONS[environment.geo];
    if (!regions) throw new SetupError(`Microsoft doesn't offer private networks for ${environment.geo} yet.`);
    say('Creating its networks');
    const { tags } = options;
    const parameters = { suffix, tags, regions, geography: SHORT[environment.geo] ?? environment.geo };
    ({ policyId } = await deploy<{ policyId: string }>(azure, choice, 'extension', parameters, () => undefined));
  }
  say('Connecting the networks');
  await connect(azure, choice, suffix, policyId, options.zone);
  if (environment.status !== 'Linked') {
    say('Joining it to your network');
    await cowork(azure, 'join', { environmentId: environment.id, policyId });
  }
  return { policyId, environmentId: environment.id, region: environment.region };
}

interface Network {
  properties: {
    provisioningState: string;
    addressSpace: { addressPrefixes: string[] };
    subnets: { name: string; properties: { addressPrefix?: string; addressPrefixes?: string[] } }[];
    virtualNetworkPeerings?: { name: string; properties: { remoteVirtualNetwork: { id: string } } }[];
  };
}

/** Connects the networks of a policy to the Studio's. What is in them, and the policy itself, stay as they are. */
export async function connect(
  azure: Azure,
  choice: Choice,
  suffix: string,
  policyId: string,
  zone: string,
): Promise<void> {
  type Policy = { properties: { networkInjection?: { virtualNetworks: { id: string; subnet: { name: string } }[] } } };
  const policy = await azure.arm<Policy>('GET', policyId, undefined, { api: POLICIES }).catch((error: unknown) => {
    if (!(error instanceof AzureError && (error.status === 403 || error.status === 404))) throw error;
    throw new SetupError(
      "Cowork's environment is already joined to a network that this account can't see.",
      'Ask its owner for the Network Contributor role on it.',
    );
  });
  const given = policy.properties.networkInjection?.virtualNetworks ?? [];
  const networks = await Promise.all(
    given.map(async ({ id, subnet }) => {
      const { properties } = await azure.arm<Network>('GET', id, undefined, { api: NETWORKS });
      const own = properties.subnets.find((s) => s.name === subnet.name)?.properties;
      return {
        id,
        ranges: properties.addressSpace.addressPrefixes,
        entry: own?.addressPrefix ?? own?.addressPrefixes?.[0],
      };
    }),
  );

  // The rules come before the connection they are about. Azure Container Apps answers on both of these ports.
  const inbound = { direction: 'Inbound', sourcePortRange: '*' };
  const entries = networks.flatMap((n) => n.entry ?? []);
  const rules = `${groupId(choice)}/providers/Microsoft.Network/networkSecurityGroups/nsg-studio-${suffix}/securityRules`;
  await finish(azure, `${rules}/cowork-to-the-private-system`, {
    ...inbound,
    access: 'Allow',
    priority: 200,
    protocol: 'Tcp',
    sourceAddressPrefixes: entries,
    destinationAddressPrefix: SYSTEM_SUBNET,
    destinationPortRanges: ['443', '31443'],
  });
  await finish(azure, `${rules}/cowork-to-nothing-else`, {
    ...inbound,
    access: 'Deny',
    priority: 210,
    protocol: '*',
    sourceAddressPrefixes: networks.flatMap((n) => n.ranges),
    destinationAddressPrefix: '*',
    destinationPortRange: '*',
  });

  const own = ownNetwork(choice, suffix);
  for (const { id } of networks) {
    // Azure changes a network one step at a time, so these can't run together.
    await finish(azure, `${own}/virtualNetworkPeerings/${nameOf(id)}`, peering(id));
    await finish(azure, `${id}/virtualNetworkPeerings/${nameOf(own)}`, peering(own));
    // Without this, the system's name would mean nothing in the other network.
    const link = `${groupId(choice)}/providers/Microsoft.Network/privateDnsZones/${zone}/virtualNetworkLinks/${nameOf(id)}`;
    const properties = { registrationEnabled: false, virtualNetwork: { id } };
    await azure.arm('PUT', link, { location: 'global', properties }, { api: ZONES });
  }
}

const peering = (id: string) => ({
  remoteVirtualNetwork: { id },
  allowVirtualNetworkAccess: true,
  allowForwardedTraffic: false,
  allowGatewayTransit: false,
  useRemoteGateways: false,
});

/** Creates or updates one part of a network, and waits until Azure has finished with it. */
async function finish(azure: Azure, id: string, properties: object): Promise<void> {
  type Part = { properties: { provisioningState: string } };
  const busy = (error: unknown) => error instanceof AzureError && (error.status === 409 || error.status === 429);
  await patiently(() => azure.arm('PUT', id, { properties }, { api: NETWORKS }), { minutes: 3, worth: busy });
  await patiently(
    async () => {
      const { provisioningState: state } = (await azure.arm<Part>('GET', id, undefined, { api: NETWORKS })).properties;
      if (state !== 'Succeeded') throw new Error(`Azure is still working on ${nameOf(id)}.`);
    },
    { minutes: 5, every: 3000 },
  );
}

/**
 * Undoes what lies outside the Studio's own resource group: the other side of each connection, and Cowork's use of a
 * policy that setup made. A policy that was there before stays joined.
 */
export async function retract(azure: Azure, choice: Choice, suffix: string, say: (detail: string) => void) {
  const own = ownNetwork(choice, suffix);
  const network = await azure.find(azure.arm<Network>('GET', own, undefined, { api: NETWORKS }));
  for (const { properties } of network?.properties.virtualNetworkPeerings ?? []) {
    const { id } = properties.remoteVirtualNetwork;
    if (id.toLowerCase().startsWith(`${groupId(choice)}/`.toLowerCase())) continue;
    say(`Disconnecting ${nameOf(id)}`);
    await azure.find(azure.arm('DELETE', `${id}/virtualNetworkPeerings/${nameOf(own)}`, undefined, { api: NETWORKS }));
  }
  const policy = ownPolicy(choice, suffix);
  if (!(await azure.find(azure.arm('GET', policy, undefined, { api: POLICIES })))) return;
  say("Taking Cowork's environment out of your network");
  const environment = await cowork(azure, 'read');
  if (same(environment.policyId, policy)) await cowork(azure, 'leave', { environmentId: environment.id });
}
