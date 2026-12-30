import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Connector, JobStep, PluginBundle } from '@studio/core';
import { type Azure, AzureError } from './azure.ts';
import { icons } from './icons.ts';
import { removeHalf } from './power.ts';
import { discard, messageOf, patiently, SetupError } from './shell.ts';
import { isBusy, wiqd } from './tools.ts';

/** Name of the environment variable that carries a client secret to WIQD. It is never written to a file. */
const SECRET = 'SECRET_COPILOT_CLIENT';
const SECRET_DAYS = 180;
/** Stands in for a sign-in reference that only exists once the plugin has been deployed. */
const LATER = 'set-on-deployment';

/** The stages a person sees while WIQD works. Each one shows the command it runs. */
export class Steps {
  readonly list: JobStep[];
  private readonly send: (steps: JobStep[]) => Promise<void>;

  constructor(titles: [id: string, title: string][], send: (steps: JobStep[]) => Promise<void>) {
    this.list = titles.map(([id, title]) => ({ id, title, state: 'waiting', command: '', detail: '', at: null }));
    this.send = send;
  }

  /** Runs one stage, which can say how it goes. `done` is what a person should know once it has worked. */
  async run<T>(
    id: string,
    command: string,
    work: (say: (detail: string) => void) => Promise<T>,
    done = '',
  ): Promise<T> {
    const step = this.list.find((s) => s.id === id);
    if (!step) throw new Error(`Unknown step ${id}`);
    const set = async (state: JobStep['state'], detail = '') => {
      Object.assign(step, { state, command, detail: detail.slice(0, 4000), at: new Date().toISOString() });
      // Losing one progress report is harmless. The final result is what counts.
      await this.send(this.list).catch(() => undefined);
    };
    await set('running');
    try {
      const result = await work((detail) => void set('running', detail));
      await set('done', done);
      return result;
    } catch (error) {
      for (const later of this.list.slice(this.list.indexOf(step) + 1)) later.state = 'skipped';
      await set('failed', messageOf(error));
      throw error;
    }
  }
}

export interface Outcome {
  titleId?: string;
  appId?: string;
  /** What Copilot itself calls the plugin. */
  copilotId?: string;
  shareLink?: string;
  connectorId?: string;
  /** When the sign-in of a connection that Microsoft runs ends. */
  until?: string;
  detail?: string;
  references?: { connectionId: string; id: string; hash: string; until: string }[];
  package?: { sha256: string; bytes: number; base64?: string };
}

type OAuth = Extract<Connector['auth'], { type: 'oauth' }>;
const variable = (index: number) => `MCP_AUTH_${index + 1}`;

const sharedWith = ({ scope, emails }: PluginBundle['share']) =>
  scope === 'tenant' ? 'Everyone' : emails.length === 1 ? '1 person' : `${emails.length} people`;

export const readEnv = (text: string): Record<string, string> =>
  Object.fromEntries([...text.matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map((m) => [m[1]!, m[2]!.trim()]));

export function writeEnv(text: string, values: Record<string, string>): string {
  let next = text;
  for (const [key, value] of Object.entries(values)) {
    const line = new RegExp(`^${key}=.*$`, 'm');
    next = line.test(next) ? next.replace(line, () => `${key}=${value}`) : `${next.trimEnd()}\n${key}=${value}\n`;
  }
  return next;
}

/** The lifecycle action that stores how people sign in to a connection, in the form WIQD's own guide prescribes. */
export function registration(name: string, url: string, auth: OAuth, output: string, withSecret: boolean): string {
  const values: [string, string][] = [
    ['name', name],
    ['appId', '${{TEAMS_APP_ID}}'],
    // Cowork looks the registration up under a different app ID than the one above, so it must be open to any app.
    ['applicableToApps', 'AnyApp'],
    ['clientId', auth.clientId],
    ...(withSecret ? ([['clientSecret', `\${{${SECRET}}}`]] as [string, string][]) : []),
    ['authorizationUrl', auth.authorizationUrl],
    ['tokenUrl', auth.tokenUrl],
    ['refreshUrl', auth.tokenUrl],
    ['scope', auth.scopes.join(',')],
    ['flow', 'authorizationCode'],
    ['identityProvider', 'Custom'],
    ['tokenExchangeMethodType', 'PostRequestBody'],
    ['baseUrl', url],
  ];
  return [
    '  - uses: oauth/register',
    '    with:',
    ...values.map(([key, value]) => `      ${key}: ${JSON.stringify(value)}`),
    `      isPKCEEnabled: ${!withSecret}`,
    '    writeToEnvironmentFile:',
    `      configurationId: ${output}`,
    '',
  ].join('\n');
}

/** Puts actions between creating the app and building its package, which is the only order that works. */
export function addActions(yaml: string, actions: string): string {
  const at = yaml.search(/^ {2}(# .*\r?\n {2})?- uses: teamsApp\/zipAppPackage/m);
  if (at < 0) throw new SetupError("This version of WIQD creates a project that the Studio doesn't recognize.");
  return `${yaml.slice(0, at)}${actions}\n${yaml.slice(at)}`;
}

const secretEnds = () => new Date(Date.now() + SECRET_DAYS * 86_400_000).toISOString();

/** A credential for the tenant's own Copilot app. Returns an empty string when a policy forbids secrets. */
async function newSecret(azure: Azure, clientId: string): Promise<string> {
  try {
    const { secretText } = await azure.graph<{ secretText: string }>(
      'POST',
      `/v1.0/applications(appId='${clientId}')/addPassword`,
      { passwordCredential: { displayName: 'Copilot sign-in', endDateTime: secretEnds() } },
    );
    return secretText;
  } catch (error) {
    if (!(error instanceof AzureError)) throw error;
    if (/policy|not allowed/i.test(`${error.code} ${error.message}`)) return '';
    if (error.status === 403) {
      throw new SetupError(
        'Only an administrator can set up sign-in for a new connection.',
        'Ask one to deploy it once.',
      );
    }
    throw error;
  }
}

/** Without a secret, people sign in with PKCE, which Microsoft Entra allows only for a single-page app address. */
async function useSecretless(azure: Azure, clientId: string): Promise<void> {
  const at = `/v1.0/applications(appId='${clientId}')`;
  type Uris = { redirectUris: string[] };
  const { web, spa } = await azure.graph<{ web: Uris; spa: Uris }>('GET', `${at}?$select=web,spa`);
  const moving = web.redirectUris.filter((u) => u.startsWith('https://teams.microsoft.com/'));
  if (!moving.length) return;
  await azure.graph('PATCH', at, { web: { redirectUris: web.redirectUris.filter((u) => !moving.includes(u)) } });
  await azure.graph('PATCH', at, { spa: { redirectUris: [...spa.redirectUris, ...moving] } });
}

const readable = (args: string[]) => `wiqd ${args.map((a) => (/[\s$]/.test(a) ? `"${a}"` : a)).join(' ')}`;

/** Creates a plugin project with WIQD, then packages it or deploys it. */
export async function handlePlugin(
  azure: Azure,
  kind: 'plugin.package' | 'plugin.deploy',
  bundle: PluginBundle,
  steps: Steps,
): Promise<Outcome> {
  const folder = mkdtempSync(join(tmpdir(), 'connector-studio-plugin-'));
  try {
    const create = ['plugin', 'create', '--name', bundle.slug];
    const project = await steps.run('create', readable(create), async () => {
      await wiqd([...create, '--output', folder]);
      const made = readdirSync(folder)
        .map((name) => join(folder, name))
        .find((path) => existsSync(join(path, 'appPackage', 'manifest.json')));
      if (!made) throw new SetupError('WIQD reported success but created no project.');
      return made;
    });
    const at = (...parts: string[]) => join(project, ...parts);

    await steps.run('skills', 'wiqd plugin add skill', async () => {
      for (const skill of bundle.skills) {
        await wiqd(['plugin', 'add', 'skill', '--name', skill.name, '--folder', project]);
        const file = at('appPackage', 'skills', skill.name, 'SKILL.md');
        if (!existsSync(file)) throw new SetupError(`WIQD didn't create the skill ${skill.name}.`);
        writeFileSync(file, skill.markdown);
      }
    });

    await steps.run('connections', 'wiqd plugin add connector', async () => {
      for (const [index, c] of bundle.connectors.entries()) {
        const api = c.kind === 'openapi';
        const common = ['--name', c.name, '--description', c.description, '--folder', project];
        // Microsoft calls a REST API in a plugin a developer preview, so WIQD wants to hear that it is meant.
        common.push(...(api ? ['--kind', 'openapi', '--dev-preview'] : ['--url', c.url]));
        if (c.tools.length && !api) {
          const list = `tools/${c.key}.json`;
          mkdirSync(at('appPackage', 'tools'), { recursive: true });
          writeFileSync(at('appPackage', list), `${JSON.stringify({ tools: c.tools }, null, 2)}\n`);
          common.push('--tool-description', list);
        }
        // A package made without deploying can't use variables, so it holds the reference itself.
        const reference = kind === 'plugin.package' ? LATER : `\${{${variable(index)}}}`;
        await wiqd(['plugin', 'add', 'connector', ...common, ...authArguments(c.auth, reference)]);
      }
      const { color, outline, accent } = icons(bundle.name);
      writeFileSync(at('appPackage', 'color.png'), color);
      writeFileSync(at('appPackage', 'outline.png'), outline);
      const manifest = JSON.parse(readFileSync(at('appPackage', 'manifest.json'), 'utf8')) as Record<string, unknown>;
      writeFileSync(
        at('appPackage', 'manifest.json'),
        `${JSON.stringify(describe(manifest, bundle, accent), null, 2)}\n`,
      );
      const references = bundle.connectors.flatMap(({ auth }, i) =>
        auth.type === 'oauth' ? [[variable(i), auth.reference] as const] : [],
      );
      const env = readFileSync(at('env', '.env.dev'), 'utf8');
      writeFileSync(
        at('env', '.env.dev'),
        writeEnv(env, {
          APP_NAME_SUFFIX: '',
          AGENT_SCOPE: 'shared',
          TEAMS_APP_ID: bundle.known.appId,
          M365_TITLE_ID: bundle.known.titleId,
          ...Object.fromEntries(references),
        }),
      );
    });

    const validate = ['plugin', 'validate', '--mode', 'source', '--env', 'dev'];
    await steps.run('validate', readable(validate), () => wiqd([...validate, '--path', project]));

    if (kind === 'plugin.package') {
      const zip = at(`${bundle.slug}.zip`);
      const pack = ['plugin', 'package', '--offline', '--env', 'dev'];
      await steps.run('package', readable(pack), () => wiqd([...pack, '--path', project, '--output', zip]));
      const unsigned = bundle.connectors.some(({ auth }) => auth.type === 'oauth' && !auth.reference);
      return { package: read(zip), detail: unsigned ? 'Sign-in is added when you deploy it.' : '' };
    }
    return await deployPlugin(azure, bundle, project, steps);
  } finally {
    discard(folder);
  }
}

async function deployPlugin(azure: Azure, bundle: PluginBundle, project: string, steps: Steps): Promise<Outcome> {
  const envFile = join(project, 'env', '.env.dev');
  const waiting = bundle.connectors.flatMap((c, index) =>
    c.auth.type === 'oauth' && !c.auth.reference ? [{ ...c, auth: c.auth, index }] : [],
  );
  let secret = '';
  let until = '';
  await steps.run('sign-in', waiting.length ? 'oauth/register' : 'Already set up', async () => {
    if (!waiting.length) return;
    const own = waiting.find((c) => c.auth.ownClient);
    if (own) {
      secret = await newSecret(azure, own.auth.clientId);
      if (secret) until = secretEnds();
      else await useSecretless(azure, own.auth.clientId);
    }
    const actions = waiting
      .map((c) => {
        const name = `${bundle.slug}-${c.index + 1}-oauth`;
        return registration(name, c.url, c.auth, variable(c.index), c.auth.ownClient && Boolean(secret));
      })
      .join('\n');
    for (const file of ['m365agents.yml', 'm365agents.local.yml']) {
      const path = join(project, file);
      writeFileSync(path, addActions(readFileSync(path, 'utf8'), actions));
    }
  });

  const provision = ['plugin', 'provision', '--env', 'dev'];
  const made = await steps.run('deploy', readable(provision), (say) =>
    patiently(
      () =>
        wiqd<{ deepLink?: string }>([...provision, '--path', project], {
          timeoutMs: 900_000,
          ...(secret ? { env: { [SECRET]: secret } } : {}),
        }),
      { minutes: 4, every: 30_000, worth: isBusy, onWait: () => say('Microsoft is busy. Trying again') },
    ),
  );
  const env = readEnv(readFileSync(envFile, 'utf8'));
  const missing = waiting.filter((c) => !env[variable(c.index)]);
  if (!env.M365_TITLE_ID || missing.length) {
    throw new SetupError(
      missing.length
        ? `WIQD didn't set up sign-in for ${missing.map((c) => c.name).join(', ')}.`
        : 'WIQD deployed no plugin.',
    );
  }

  const { scope, emails } = bundle.share;
  const share = ['plugin', 'share', '--env', 'dev', '--scope', scope];
  const shared = await steps.run(
    'share',
    readable(share),
    () =>
      wiqd<{ deepLink?: string }>([
        ...share,
        '--path',
        project,
        ...(scope === 'users' ? ['--email', emails.join(',')] : []),
      ]),
    sharedWith(bundle.share),
  );

  const built = join(project, 'appPackage', 'build');
  const zip = existsSync(built) ? readdirSync(built).find((n) => /^appPackage.*\.zip$/.test(n)) : undefined;
  return {
    titleId: env.M365_TITLE_ID,
    appId: env.TEAMS_APP_ID ?? '',
    copilotId: env.M365_APP_ID ?? '',
    shareLink: made.deepLink ?? shared.deepLink ?? '',
    detail: until ? `People sign in with a credential that lasts until ${until.slice(0, 10)}.` : '',
    references: waiting.map((c) => ({
      connectionId: c.id,
      id: env[variable(c.index)]!,
      hash: c.auth.hash,
      until: c.auth.ownClient ? until : '',
    })),
    ...(zip ? { package: read(join(built, zip)) } : {}),
  };
}

function authArguments(auth: Connector['auth'], reference: string): string[] {
  switch (auth.type) {
    case 'none':
      return ['--auth-type', 'none'];
    case 'dcr':
      return ['--auth-type', 'dcr'];
    case 'vault':
      return ['--auth-reference-id', auth.reference];
    case 'oauth':
      return ['--auth-type', 'oauth', '--auth-reference-id', (reference === LATER && auth.reference) || reference];
  }
}

/** Fills in what people see in the store, and drops permissions from the template that a plugin doesn't use. */
export function describe(manifest: Record<string, unknown>, bundle: PluginBundle, accent: string) {
  const { permissions: _unused, ...rest } = manifest;
  // WIQD makes each connection's ID from its name, which can be too long for some AI models. See connectorKeys.
  const connectors = (rest.agentConnectors ?? []) as { id: string }[];
  for (const [i, c] of connectors.entries()) c.id = bundle.connectors[i]?.key ?? c.id;
  return {
    ...rest,
    version: bundle.version,
    developer: {
      name: bundle.publisher.name,
      websiteUrl: bundle.publisher.website,
      privacyUrl: bundle.publisher.privacy,
      termsOfUseUrl: bundle.publisher.terms,
    },
    name: { short: bundle.name, full: bundle.name },
    description: { short: bundle.summary, full: bundle.description },
    accentColor: accent,
  };
}

function read(path: string): NonNullable<Outcome['package']> {
  if (!existsSync(path)) throw new SetupError(`WIQD reported success but ${basename(path)} isn't there.`);
  const bytes = readFileSync(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  // The Studio keeps small packages for download. Larger ones stay with Microsoft 365 only.
  return { sha256, bytes: bytes.length, ...(bytes.length < 1_400_000 ? { base64: bytes.toString('base64') } : {}) };
}

export async function withdraw(titleId: string, steps: Steps): Promise<Outcome> {
  const args = ['plugin', 'delete', '--title-id', titleId, '--yes'];
  await steps.run('withdraw', readable(args), () => wiqd(args));
  return {};
}

export interface ManagedConnector {
  displayName: string;
  description: string;
  serverUrl: string;
  /** The approved operations of a REST API, in the form that Power Platform wants. Then there is no server. */
  apiDefinition?: object;
  signIn: {
    kind: string;
    clientId: string;
    scopes: string[];
    resource: string;
    headerName: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
  };
  copilotClientId: string;
  /** Cowork's environment, where setup knows it. */
  environmentId: string;
}

/** WIQD takes 40 characters. A longer name ends after a whole word, or after a whole part of what is in brackets. */
export function shortName(name: string, room = 40): string {
  if (name.length <= room) return name;
  const cut = name.slice(0, room).replace(/[\s,(]+\S*$/, '');
  if (!cut.includes('(') || cut.includes(')')) return cut;
  const comma = cut.lastIndexOf(',');
  const whole = comma < 0 || /^[,)]/.test(name.slice(cut.length)) ? cut : cut.slice(0, comma);
  return `${whole.slice(0, room - 1)})`;
}

/**
 * Microsoft keeps a name for good, so one of a connection that somebody removed can't be used again. While the old
 * connection is there, it says so. After it was deleted, it makes the new one and then fails with an error 500, so
 * `onHalf` clears that one away.
 */
export async function underFreeName<T>(
  full: string,
  create: (name: string) => Promise<T>,
  onHalf: (name: string) => Promise<void> = async () => undefined,
): Promise<T> {
  // Only administrators see this name. People see the connection's name inside the plugin.
  const name = shortName(full);
  try {
    return await create(name);
  } catch (error) {
    const half = /Connector API HTTP 5\d\d/.test(messageOf(error));
    if (!half && !messageOf(error).includes('ApiDisplayNameIsInUse')) throw error;
    const made = await create(`${name.slice(0, 34).trimEnd()} ${randomBytes(2).toString('hex')}`);
    if (half) await onHalf(name).catch(() => undefined);
    return made;
  }
}

/**
 * Creates a connection that Microsoft runs, and tells the tenant's Copilot app where people will return to. WIQD creates
 * it in Cowork's own environment. Once that is joined to a network, a system without a public address works too.
 */
export async function createManaged(azure: Azure, c: ManagedConnector, steps: Steps): Promise<Outcome> {
  const folder = mkdtempSync(join(tmpdir(), 'connector-studio-managed-'));
  const file = join(folder, 'connector.json');
  try {
    const add = ['connector', 'add', '--input-file', file];
    const save = await steps.run('prepare', 'wiqd connector add --dry-run', async () => {
      const { until, ...authentication } = await managedSignIn(azure, c);
      const { description, serverUrl, apiDefinition } = c;
      const what = apiDefinition ? { apiDefinition } : { serverUrl };
      const write = (displayName: string) =>
        writeFileSync(file, JSON.stringify({ displayName, description, ...what, authentication }), { mode: 0o600 });
      write(shortName(c.displayName));
      await wiqd(['config', 'flags', 'set', 'connector-add', 'true']);
      await wiqd([...add, '--dry-run']);
      return { write, until };
    });
    const began = Date.now();
    const made = await steps.run('create', 'wiqd connector add', () =>
      underFreeName(
        c.displayName,
        (displayName) => {
          save.write(displayName);
          return wiqd<{ connectorId?: string; redirectUris?: string[] }>(add);
        },
        (displayName) => removeHalf(azure, c.environmentId, displayName, began),
      ),
    );
    if (!made.connectorId) throw new SetupError("WIQD didn't return a connection ID.");
    const { redirectUris = [] } = made;
    await steps.run('return', redirectUris.length ? 'Microsoft Entra' : 'Not needed', async () => {
      if (!redirectUris.length || c.signIn.kind !== 'entra') return;
      const at = `/v1.0/applications(appId='${c.copilotClientId}')`;
      const { web } = await azure.graph<{ web: { redirectUris: string[] } }>('GET', `${at}?$select=web`);
      await azure.graph('PATCH', at, { web: { redirectUris: [...new Set([...web.redirectUris, ...redirectUris])] } });
    });
    return { connectorId: made.connectorId, detail: redirectUris.join(' '), until: save.until };
  } finally {
    // The file can hold a client secret, so it is emptied before the folder goes.
    if (existsSync(file)) writeFileSync(file, '');
    discard(folder);
  }
}

/** How people sign in to it, in WIQD's own form, and when that ends. Empty when it doesn't. */
async function managedSignIn(
  azure: Azure,
  { signIn, copilotClientId }: ManagedConnector,
): Promise<{ until: string } & Record<string, string>> {
  switch (signIn.kind) {
    case 'none':
      return { type: 'NoAuth', until: '' };
    case 'oauth-dynamic':
      return { type: 'DCR', until: '' };
    case 'api-key':
      return {
        type: 'APIKey',
        apiKeyName: signIn.headerName || 'Authorization',
        apiKeyLocation: 'header',
        until: '',
      };
    case 'entra': {
      const secret = await newSecret(azure, copilotClientId);
      if (!secret) throw new SetupError("This tenant doesn't allow client secrets, which Microsoft needs here.");
      return {
        type: 'EntraOAuth',
        clientAppId: copilotClientId,
        clientAppSecret: secret,
        scope: signIn.scopes.join(' '),
        ...(signIn.resource ? { resourceUri: signIn.resource } : {}),
        until: secretEnds(),
      };
    }
    default:
      throw new SetupError(
        "Microsoft needs this supplier's client secret, and the Studio never stores one.",
        'Create the connection in the Microsoft 365 admin center.',
      );
  }
}
