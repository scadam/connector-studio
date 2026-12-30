import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { liteName } from '../../../packages/core/src/demos.ts';
import { AzureError, explain, Fixable, patiently, pause } from '../../../packages/microsoft/src/index.ts';
import type { Azure } from './azure.ts';
import { type Choice, REPOSITORY, stableGuid, STUDIO, suffixFor } from './home.ts';
import { discard } from './shell.ts';

/** Marks the resource group as this Studio's own, so setup never touches a group that holds anything else. */
export const TAG = 'connector-studio';
const GROUPS = '2021-04-01';
const DEPLOYMENTS = '2024-07-01';
const REGISTRY = '2019-06-01-preview';
const AI_GATEWAY = '2026-11-01';
const API_MANAGEMENT = '2024-05-01';
const VAULTS = '2023-07-01';
const METRICS_PUBLISHER = '3913510d-42f4-4e42-8a64-420c390055eb';

const SERVICES = [
  'Microsoft.App',
  'Microsoft.ApiManagement',
  'Microsoft.ContainerRegistry',
  'Microsoft.DocumentDB',
  'Microsoft.Insights',
  'Microsoft.KeyVault',
  'Microsoft.ManagedIdentity',
  'Microsoft.Monitor',
  'Microsoft.Network',
  'Microsoft.OperationalInsights',
];
/** Holds the policy that joins a network to Cowork's environment. */
const NETWORK_POLICIES = 'Microsoft.PowerPlatform';

export const groupId = (c: Pick<Choice, 'subscriptionId' | 'resourceGroup'>) =>
  `/subscriptions/${c.subscriptionId}/resourceGroups/${c.resourceGroup}`;

interface Group {
  name: string;
  location: string;
  tags?: Record<string, string>;
  /** Set when the group belongs to another Azure resource, such as the one behind an app environment. */
  managedBy?: string | null;
  properties?: { provisioningState: string };
}

/** Azure copies tags to the groups that it manages itself, so the tag alone doesn't make one the Studio's own. */
const isStudio = (g: Group) => g.tags?.app === TAG && !g.managedBy;

const isGoing = (g: Group) => g.properties?.provisioningState === 'Deleting';

/** What setup can switch on, by the names that it writes on the resource group. */
const OPTIONS = ['private', 'extended', 'apim', 'managed', 'vendors', 'studio'];
const optionsOf = (g: Group) => g.tags?.options?.split(' ').filter(Boolean) ?? [];

/** Whether another copy of the code made this Studio, with options that this one doesn't have and would break. */
const isForeign = (g: Group) => isStudio(g) && optionsOf(g).some((o) => !OPTIONS.includes(o));

/** The same for the resource group that somebody chose. Asked before setup changes anything. */
export async function holdsForeignStudio(azure: Azure, choice: Choice): Promise<boolean> {
  const found = await azure.find(azure.arm<Group>('GET', groupId(choice), undefined, { api: GROUPS }));
  return found !== null && isForeign(found);
}

/**
 * What is chosen when setup opens for a Studio that exists. Two options can be wanted without being there: the gateways
 * of other vendors are newer than some Studios, and WIQD may have got its sign-in only afterwards. Both then come with
 * the next update, unless somebody doesn't want them.
 */
export function choicesOf(
  {
    subscriptionId,
    resourceGroup,
    region,
    options,
  }: Pick<Existing, 'subscriptionId' | 'resourceGroup' | 'region' | 'options'>,
  last: Pick<Choice, 'vendors' | 'managed'>,
): Partial<Choice> {
  const has = (option: string) => options.includes(option);
  return {
    subscriptionId,
    resourceGroup,
    region,
    ...(options.length
      ? {
          privateSystem: has('private'),
          extended: has('extended'),
          apiManagement: has('apim'),
          vendors: has('vendors') || last.vendors,
          managed: has('managed') || last.managed,
        }
      : {}),
  };
}

/** Creates the resource group, or checks that an existing one belongs to the Studio. */
export async function ensureGroup(
  azure: Azure,
  choice: Choice,
  suffix: string,
  onProgress: (detail: string) => void,
): Promise<void> {
  const id = groupId(choice);
  const read = () => azure.find(azure.arm<Group>('GET', id, undefined, { api: GROUPS }));
  let found = await read();
  while (found && isStudio(found) && isGoing(found)) {
    onProgress('Waiting for Azure to delete the old one');
    await pause(10_000);
    found = await read();
  }
  if (found) {
    if (isStudio(found)) return;
    const { value } = await azure.arm<{ value: unknown[] }>('GET', `${id}/resources?$top=1`, undefined, {
      api: GROUPS,
    });
    if (value.length || found.managedBy) {
      throw new Fixable(
        `The resource group ${choice.resourceGroup} already holds other things.`,
        'Go back and enter a different name.',
      );
    }
  }
  const body = { location: found?.location ?? choice.region, tags: { ...found?.tags, app: TAG, suffix } };
  await azure.arm('PUT', id, body, { api: GROUPS });
}

/** Switches on the Azure services that this subscription hasn't used before. */
export async function registerServices(
  azure: Azure,
  { subscriptionId, extended }: Pick<Choice, 'subscriptionId' | 'extended'>,
  onProgress: (detail: string) => void,
): Promise<void> {
  const at = `/subscriptions/${subscriptionId}/providers`;
  const wanted = extended ? [...SERVICES, NETWORK_POLICIES] : SERVICES;
  type Provider = { namespace: string; registrationState: string };
  const missing = async () => {
    const all = await azure.all<Provider>(at, GROUPS);
    const ready = new Set(
      all.filter((p) => p.registrationState === 'Registered').map((p) => p.namespace.toLowerCase()),
    );
    return wanted.filter((s) => !ready.has(s.toLowerCase()));
  };
  let waiting = await missing();
  for (const service of waiting) await azure.arm('POST', `${at}/${service}/register`, {}, { api: GROUPS });
  for (let i = 0; waiting.length; i++) {
    if (i > 90) throw new Fixable(`Azure is still switching on ${waiting.join(', ')}.`, 'Try again in a few minutes.');
    onProgress(`Switching on ${waiting[0]?.replace('Microsoft.', '')}`);
    await pause(8000);
    waiting = await missing();
  }
}

export interface Operation {
  type: string;
  name: string;
  state: string;
}

/** Compiles a Bicep file and deploys it, reporting each resource as Azure works on it. */
export async function deploy<T>(
  azure: Azure,
  choice: Choice,
  file: 'base' | 'apps' | 'extension',
  parameters: Record<string, unknown>,
  onProgress: (operations: Operation[]) => void,
): Promise<T> {
  const template = await azure.cli<object>(
    ['bicep', 'build', '--file', join(STUDIO, 'infra', `${file}.bicep`), '--stdout'],
    { timeoutMs: 300_000 },
  );
  const id = `${groupId(choice)}/providers/Microsoft.Resources/deployments/studio-${file}`;
  const wrapped = Object.fromEntries(Object.entries(parameters).map(([k, value]) => [k, { value }]));
  const properties = { mode: 'Incremental', template, parameters: wrapped };
  for (;;) {
    try {
      await azure.arm('PUT', id, { properties }, { api: DEPLOYMENTS });
      break;
    } catch (error) {
      if (!(error instanceof AzureError && error.code === 'DeploymentActive')) throw error;
      // An earlier attempt is still running, and Azure takes one at a time. Let it finish, then bring it up to date.
      await follow(azure, id, onProgress);
    }
  }
  const done = await follow(azure, id, onProgress);
  if (done.provisioningState !== 'Succeeded') {
    throw advise(explain(done.error) || 'Azure stopped the deployment.');
  }
  return Object.fromEntries(Object.entries(done.outputs ?? {}).map(([k, o]) => [k, o.value])) as T;
}

interface Deployment {
  provisioningState: string;
  error?: unknown;
  outputs?: Record<string, { value: unknown }>;
}

/** Watches a deployment until Azure has finished with it, whatever the result. */
async function follow(azure: Azure, id: string, onProgress: (operations: Operation[]) => void): Promise<Deployment> {
  type Step = {
    properties: { provisioningState: string; targetResource?: { resourceType: string; resourceName: string } };
  };
  for (;;) {
    await pause(4000);
    const now = await azure.arm<{ properties: Deployment }>('GET', id, undefined, { api: DEPLOYMENTS });
    const steps = await azure.all<Step>(`${id}/operations`, DEPLOYMENTS);
    onProgress(
      steps.flatMap(({ properties: p }) =>
        p.targetResource
          ? [{ type: p.targetResource.resourceType, name: p.targetResource.resourceName, state: p.provisioningState }]
          : [],
      ),
    );
    if (['Succeeded', 'Failed', 'Canceled'].includes(now.properties.provisioningState)) return now.properties;
  }
}

/** Adds what to do next to the failures that people are likely to meet. */
function advise(message: string): Fixable {
  const known: [RegExp, string][] = [
    [/quota|capacity|not available in (the )?(region|location)|SkuNotAvailable/i, 'Go back and choose another region.'],
    [/AuthorizationFailed|does not have authorization/i, 'Ask for the Owner role on this subscription.'],
    [/polic(y|ies)/i, 'A policy blocks this. Go back and choose another region or subscription.'],
  ];
  return new Fixable(
    message,
    known.find(([pattern]) => pattern.test(message))?.[1] ?? 'Try again. Setup continues where it stopped.',
  );
}

export interface Image {
  repository: string;
  /** What decides whether the image must be built again. */
  sources: string[];
  root: string;
  dockerfile: string;
}

export const IMAGES: Record<'studio' | 'demo', Image> = {
  studio: {
    repository: 'studio',
    root: STUDIO,
    sources: ['package.json', 'package-lock.json', '.npmrc', 'Dockerfile', 'packages', 'apps/api', 'apps/web'],
    dockerfile: 'Dockerfile',
  },
  // Contoso HR and CRM, and the stand-ins for well-known systems.
  demo: {
    repository: 'demo-systems',
    root: join(REPOSITORY, 'demo-systems'),
    sources: ['pyproject.toml', 'src', 'Dockerfile'],
    dockerfile: 'Dockerfile',
  },
};

const SKIP = new Set(['node_modules', 'dist', '__pycache__', 'test', 'tests']);

/** A tag made from the source files, so an unchanged image is never built twice and a change is never missed. */
export function imageTag({ root, sources }: Image): string {
  const hash = createHash('sha256');
  const add = (path: string) => {
    const full = join(root, path);
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full).sort()) if (!SKIP.has(name)) add(`${path}/${name}`);
    } else {
      // Git may change line endings, which must not count as a change.
      hash.update(path).update(readFileSync(full).toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    }
  };
  for (const source of sources) add(source);
  return hash.digest('hex').slice(0, 12);
}

/** Copies only what the image needs, so nothing else on the PC is ever sent. */
function stage({ root, sources }: Image): string {
  const folder = mkdtempSync(join(tmpdir(), 'connector-studio-build-'));
  for (const source of sources) {
    cpSync(join(root, source), join(folder, source), {
      recursive: true,
      filter: (path) => !SKIP.has(basename(path)),
    });
  }
  return folder;
}

/** Builds an image inside Azure, so the PC needs no Docker. Returns its full name. */
export async function build(
  azure: Azure,
  choice: Choice,
  registry: string,
  image: Image,
  onProgress: (detail: string) => void,
): Promise<string> {
  const id = `${groupId(choice)}/providers/Microsoft.ContainerRegistry/registries/${registry}`;
  const tag = imageTag(image);
  const name = `${image.repository}:${tag}`;
  const full = `${registry}.azurecr.io/${name}`;

  await patiently(
    async () => {
      type Registry = { properties: { provisioningState: string } };
      const { properties } = await azure.arm<Registry>('GET', id, undefined, { api: '2023-07-01' });
      if (properties.provisioningState !== 'Succeeded') throw new Error('The image store is still being created.');
    },
    { minutes: 15, onWait: () => onProgress('Waiting for the image store') },
  );

  type Run = {
    properties: { runId: string; status: string; outputImages?: { repository?: string; tag?: string }[] };
  };
  const runs = await azure.arm<{ value: Run[] }>('GET', `${id}/runs?$top=60`, undefined, { api: REGISTRY });
  const made = runs.value.some(
    ({ properties: p }) =>
      p.status === 'Succeeded' && p.outputImages?.some((o) => o.repository === image.repository && o.tag === tag),
  );
  if (made) return full;

  onProgress('Sending the code');
  const folder = stage(image);
  const target = ['--registry', registry, '--subscription', choice.subscriptionId, '--image', name];
  const { err } = await azure
    .run(['acr', 'build', ...target, '--file', image.dockerfile, '--no-wait', '.'], {
      cwd: folder,
      timeoutMs: 600_000,
    })
    .finally(() => discard(folder));
  // The CLI names the build it started only in a notice.
  const runId = /Queued a build with ID: (\w+)/.exec(err)?.[1];
  if (!runId) throw new Fixable("Azure didn't say which build it started.", 'Try again.');
  for (;;) {
    onProgress('Building in Azure');
    await pause(6000);
    const { properties } = await azure.arm<Run>('GET', `${id}/runs/${runId}`, undefined, { api: REGISTRY });
    if (properties.status === 'Succeeded') return full;
    if (!['Queued', 'Started', 'Running'].includes(properties.status)) {
      throw new Fixable(`The build ended as ${properties.status}. ${await buildLog(azure, `${id}/runs/${runId}`)}`);
    }
  }
}

async function buildLog(azure: Azure, run: string): Promise<string> {
  try {
    const { logLink } = await azure.arm<{ logLink: string }>('POST', `${run}/listLogSasUrl`, {}, { api: REGISTRY });
    const log = await (await fetch(logLink, { signal: AbortSignal.timeout(30_000) })).text();
    return log.trim().split(/\r?\n/).slice(-12).join('\n');
  } catch {
    return '';
  }
}

/**
 * Two gateways of other vendors. Both are open source, and need no database. Kong comes from a mirror of Docker Hub that
 * doesn't limit how often Azure may fetch it.
 */
const KONG = 'public.ecr.aws/docker/library/kong:3.9.5';
const LITELLM = 'ghcr.io/berriai/litellm:v1.115.1';

/** What Kong does with each call: it limits how often a person may call, and logs the name of the tool. */
const kongConfig = (host: string) => ({
  _format_version: '3.0',
  services: [
    {
      name: 'demo-systems',
      url: host,
      read_timeout: 120_000,
      routes: [
        {
          name: 'mcp',
          paths: ['~/[a-z0-9]+/mcp$'],
          strip_path: false,
          methods: ['GET', 'POST', 'DELETE'],
          // An answer can come in pieces, so nothing is held back.
          request_buffering: false,
          response_buffering: false,
        },
      ],
      plugins: [
        {
          name: 'rate-limiting',
          config: { minute: 60, policy: 'local', limit_by: 'header', header_name: 'authorization' },
        },
        {
          name: 'correlation-id',
          config: { header_name: 'x-correlation-id', generator: 'uuid', echo_downstream: true },
        },
        {
          name: 'post-function',
          config: {
            access: [
              "local b = kong.request.get_body('application/json') if type(b) == 'table' and b.method then kong.log.set_serialize_value('mcp.method', b.method) if type(b.params) == 'table' then kong.log.set_serialize_value('mcp.tool', b.params.name) end end",
            ],
          },
        },
        {
          name: 'file-log',
          config: {
            path: '/dev/stdout',
            // Headers hold the person's token, and the rest says nothing about a call.
            custom_fields_by_lua: Object.fromEntries(
              ['request.headers', 'response.headers', 'route', 'service', 'tries'].map((k) => [k, 'return nil']),
            ),
          },
        },
      ],
    },
  ],
});

/** Each demo system as a server of LiteLLM. "True passthrough" hands the person's own token on, untouched. */
const litellmConfig = (host: string, demos: { id: string; product: string }[]) => ({
  general_settings: { master_key: 'os.environ/LITELLM_MASTER_KEY' },
  litellm_settings: { telemetry: false },
  mcp_servers: Object.fromEntries(
    demos.map(({ id, product }) => [
      id,
      {
        url: `${host}/${id}/mcp`,
        transport: 'http',
        auth_type: 'true_passthrough',
        description: `${product} with made-up data`,
        ...(liteName(id) === id ? {} : { alias: liteName(id) }),
      },
    ]),
  ),
});

/** What the gateways of other vendors need. The key of LiteLLM stays the same, because Agent 365 may use it already. */
export async function vendorGateways(azure: Azure, choice: Choice, domain: string): Promise<Record<string, string>> {
  const host = `https://ca-demo-systems.${domain}`;
  const file = join(STUDIO, 'packages', 'core', 'data', 'demos.json');
  const demos = JSON.parse(readFileSync(file, 'utf8')) as { id: string; product: string }[];
  type Secrets = { value: { name: string; value: string }[] };
  const known = await azure.find(
    azure.arm<Secrets>(
      'POST',
      `${groupId(choice)}/providers/Microsoft.App/containerApps/ca-litellm/listSecrets`,
      {},
      {
        api: '2024-03-01',
      },
    ),
  );
  return {
    kongImage: KONG,
    kongConfig: JSON.stringify(kongConfig(host)),
    litellmImage: LITELLM,
    litellmConfig: JSON.stringify(litellmConfig(host, demos)),
    litellmKey: known?.value.find((s) => s.name === 'key')?.value ?? `sk-${randomBytes(24).toString('hex')}`,
  };
}

export interface CallLogTarget {
  metrics: string;
  logs: string;
  traces: string;
  rule: string;
}

/** Where the call log takes records. Azure adds these addresses a few minutes after the resource itself is ready. */
export function callLog(
  azure: Azure,
  insightsId: string,
  onProgress: (detail: string) => void,
): Promise<CallLogTarget> {
  type Insights = {
    properties: {
      OTLPMetricsEndpoint?: string;
      OTLPLogsEndpoint?: string;
      OTLPTracesEndpoint?: string;
      DataCollectionRuleResourceId?: string;
    };
  };
  return patiently(
    async () => {
      const { properties: p } = await azure.arm<Insights>('GET', insightsId, undefined, { api: '2020-02-02' });
      if (!p.OTLPTracesEndpoint || !p.DataCollectionRuleResourceId) throw new Error('Azure is preparing the call log.');
      return {
        metrics: p.OTLPMetricsEndpoint ?? '',
        logs: p.OTLPLogsEndpoint ?? '',
        traces: p.OTLPTracesEndpoint,
        rule: p.DataCollectionRuleResourceId,
      };
    },
    { minutes: 20, every: 15_000, onWait: () => onProgress('Preparing the call log') },
  );
}

/**
 * Has the gateway send one record per tool call, without its contents, to the logs. The demo systems may add their side
 * of a call to the same place.
 */
export async function connectTelemetry(
  azure: Azure,
  target: CallLogTarget,
  gatewayId: string,
  writers: string[],
  onProgress: (detail: string) => void,
): Promise<void> {
  const { rule } = target;
  const role = `/subscriptions/${rule.split('/')[2]}/providers/Microsoft.Authorization/roleDefinitions/${METRICS_PUBLISHER}`;
  for (const principalId of writers) {
    const name = stableGuid(`${rule.toLowerCase()}|${principalId}|${METRICS_PUBLISHER}`);
    await patiently(() =>
      azure.arm(
        'PUT',
        `${rule}/providers/Microsoft.Authorization/roleAssignments/${name}`,
        { properties: { roleDefinitionId: role, principalId, principalType: 'ServicePrincipal' } },
        { api: '2022-04-01' },
      ),
    );
  }

  const claim = (value: string, signals: string[]) => ({ source: { kind: 'claims', value }, signals });
  const everywhere = ['logs', 'traces', 'metrics'];
  const exporter = `${gatewayId}/workspaces/default/telemetryExporters/appinsights`;
  const properties = {
    telemetryExporterType: 'OpenTelemetry',
    payloadCapture: false,
    openTelemetry: {
      metricsEndpoint: { url: target.metrics },
      logsEndpoint: { url: target.logs },
      tracesEndpoint: { url: target.traces },
    },
    authentication: { managedIdentity: { resource: 'https://monitor.azure.com' } },
    telemetry: {
      attributes: [
        claim('tid', everywhere),
        claim('oid', everywhere),
        claim('appid', ['logs', 'traces']),
        claim('azp', ['logs', 'traces']),
      ],
    },
  };
  // The new permission takes a little while to reach every part of Azure.
  await patiently(() => azure.arm('PUT', exporter, { properties }, { api: AI_GATEWAY }), {
    minutes: 10,
    every: 15_000,
    onWait: () => onProgress('Connecting the gateway to the log'),
  });
}

export interface Existing {
  subscriptionId: string;
  resourceGroup: string;
  region: string;
  /** Empty until setup has finished once. */
  url: string;
  options: string[];
  /** True when setup, and not someone before it, let WIQD create connections in Agent 365. */
  allowedWiqd: boolean;
  /** How the network was joined to Cowork's environment, when it was. */
  extension: Extension | null;
}

/** Studios that were set up before, from this PC or any other. Their resource groups say what they are. */
export async function findStudios(azure: Azure, subscriptionIds: string[]): Promise<Existing[]> {
  const found = await Promise.all(
    subscriptionIds.map(async (subscriptionId) => {
      const filter = encodeURIComponent(`tagName eq 'app' and tagValue eq '${TAG}'`);
      const at = `/subscriptions/${subscriptionId}/resourcegroups?$filter=${filter}`;
      const groups = (await azure.all<Group>(at, GROUPS).catch(() => [])).filter(
        (g) => isStudio(g) && !isGoing(g) && !isForeign(g),
      );
      return groups.map((g) => ({
        subscriptionId,
        resourceGroup: g.name,
        region: g.location,
        url: g.tags?.url ?? '',
        options: optionsOf(g),
        allowedWiqd: g.tags?.wiqd === 'allowed',
        extension: readExtension(g.tags),
      }));
    }),
  );
  return found.flat();
}

/** The network that reaches into Cowork's own environment: its policy, that environment, and the region it runs in. */
export interface Extension {
  policyId: string;
  environmentId: string;
  region: string;
}

function readExtension(tags: Record<string, string> = {}): Extension | null {
  const [environmentId, region] = tags.cowork?.split(' ') ?? [];
  return tags.policy && environmentId && region ? { policyId: tags.policy, environmentId, region } : null;
}

export const noteExtension = (azure: Azure, choice: Choice, x: Extension): Promise<void> =>
  note(azure, choice, { policy: x.policyId, cowork: `${x.environmentId} ${x.region}` });

/** Writes facts about the Studio on its resource group, where any PC can find them. */
export async function note(azure: Azure, choice: Choice, tags: Record<string, string>): Promise<void> {
  const at = `${groupId(choice)}/providers/Microsoft.Resources/tags/default`;
  await azure.arm('PATCH', at, { operation: 'Merge', properties: { tags } }, { api: GROUPS });
}

/**
 * Deletes the resource group. Refuses unless setup created it. Azure can take half an hour, so `onAccepted` lets the rest
 * of the removal go ahead in the meantime.
 */
export async function removeGroup(
  azure: Azure,
  choice: Choice,
  onProgress: (detail: string) => void,
  onAccepted: () => void = () => undefined,
): Promise<void> {
  const id = groupId(choice);
  const read = () => azure.find(azure.arm<Group>('GET', id, undefined, { api: GROUPS }));
  const group = await read();
  if (group) {
    if (!isStudio(group) || isForeign(group)) {
      throw new Fixable(`Setup didn't create ${choice.resourceGroup}, so it won't delete it.`);
    }
    if (!isGoing(group)) {
      // Azure would keep the call log for two weeks, and give it back to a new Studio with the same name.
      const suffix = suffixFor(choice.subscriptionId, choice.resourceGroup);
      const log = `${id}/providers/Microsoft.OperationalInsights/workspaces/log-studio-${suffix}?force=true`;
      await azure.arm('DELETE', log, undefined, { api: '2023-09-01' }).catch(() => undefined);
      await azure.arm('DELETE', id, undefined, { api: GROUPS });
    }
  }
  onAccepted();
  // Microsoft can take a while to let go of a subnet that Cowork's environment used, and until then Azure keeps it.
  let refusals = 0;
  for (let found = await read(); found; found = await read()) {
    if (!isGoing(found)) {
      if (++refusals > 6) {
        throw new Fixable(
          `Azure didn't delete all of ${choice.resourceGroup}.`,
          'Something in it is still in use. Try again in an hour.',
        );
      }
      onProgress('Something is still in use. Trying again');
      await pause(60_000 * refusals);
      await azure.arm('DELETE', id, undefined, { api: GROUPS });
    }
    onProgress('Azure is deleting the resource group');
    await pause(10_000);
  }
  await releaseApiManagement(azure, choice, onProgress);
}

/** The first versions of setup made a larger instance, for about $150 a month. */
const formerName = (c: Choice) => `apim-studio-${suffixFor(c.subscriptionId, c.resourceGroup)}`;
export const formerId = (c: Choice) => `${groupId(c)}/providers/Microsoft.ApiManagement/service/${formerName(c)}`;

export const findFormer = (azure: Azure, choice: Choice) =>
  azure.find(azure.arm<{ id: string }>('GET', formerId(choice), undefined, { api: API_MANAGEMENT }));

export async function removeFormer(azure: Azure, choice: Choice, onProgress: (detail: string) => void): Promise<void> {
  if (await findFormer(azure, choice)) {
    await azure.arm('DELETE', formerId(choice), undefined, { api: API_MANAGEMENT });
    while (await findFormer(azure, choice)) {
      onProgress('Azure is deleting it');
      await pause(10_000);
    }
  }
  await releaseApiManagement(azure, choice, onProgress);
}

/** Azure keeps a deleted API Management instance for two days and refuses a new one with the same name until then. */
export async function releaseApiManagement(
  azure: Azure,
  choice: Choice,
  onProgress: (detail: string) => void,
): Promise<void> {
  const at = `/subscriptions/${choice.subscriptionId}/providers/Microsoft.ApiManagement/deletedservices`;
  const names = [`apim-classic-${suffixFor(choice.subscriptionId, choice.resourceGroup)}`, formerName(choice)];
  const kept = async () =>
    (await azure.all<{ id: string; name: string }>(at, API_MANAGEMENT)).filter((s) => names.includes(s.name));
  for (const { id } of await kept()) await azure.arm('DELETE', id, undefined, { api: API_MANAGEMENT });
  while ((await kept()).length) {
    onProgress('Azure is letting go of its name');
    await pause(10_000);
  }
}

/**
 * Azure keeps a deleted key vault for a week, and its name with it. This deletes it for good. Where a policy forbids that,
 * the answer is true, and the vault has to be brought back instead of being created.
 */
export async function retainedVault(azure: Azure, choice: Choice, suffix: string): Promise<boolean> {
  const { subscriptionId, region } = choice;
  const at = `/subscriptions/${subscriptionId}/providers/Microsoft.KeyVault/locations/${region}/deletedVaults/kv-studio-${suffix}`;
  const read = () => azure.find(azure.arm('GET', at, undefined, { api: VAULTS }));
  if (!(await read())) return false;
  await azure.arm('POST', `${at}/purge`, {}, { api: VAULTS }).catch(() => undefined);
  for (let i = 0; i < 20; i++) {
    if (!(await read())) return false;
    await pause(3000);
  }
  return true;
}
